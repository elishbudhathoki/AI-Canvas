"""Prompt writing with the user's own Claude Code CLI (their Claude Pro/Max subscription).

AI Canvas never handles a Claude login. It runs the `claude` command the user installed and
signed in to themselves, in headless print mode, the same way they could from a terminal:

    claude -p --output-format json --allowedTools Read

Reference images are written to a private temporary folder and Claude is allowed only the
Read tool, so it can look at them but cannot run commands or change files. Any
ANTHROPIC_API_KEY in the environment is removed for the child process so the request uses
the subscription login rather than API billing.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

MODELS = [
    {"id": "default", "name": "Your plan's default", "note": "Recommended"},
    {"id": "opus", "name": "Claude Opus (latest)", "note": "Best"},
    {"id": "sonnet", "name": "Claude Sonnet (latest)", "note": "Faster"},
    {"id": "haiku", "name": "Claude Haiku (latest)", "note": "Fastest, lightest on limits"},
]
TIMEOUT_SECONDS = 240


class DraftCancelled(RuntimeError):
    """Raised when the user stops an in-flight prompt writer call."""


_DRAFT_LOCK = threading.Lock()
_ACTIVE_DRAFTS: dict[str, dict[str, Any]] = {}


def register_draft(draft_id: str) -> threading.Event:
    event = threading.Event()
    with _DRAFT_LOCK:
        existing = _ACTIVE_DRAFTS.get(draft_id)
        if existing and existing.get("event") and existing["event"].is_set():
            event.set()
        _ACTIVE_DRAFTS[draft_id] = {"event": event, "proc": None}
    return event


def cancel_draft(draft_id: str) -> bool:
    with _DRAFT_LOCK:
        entry = _ACTIVE_DRAFTS.get(draft_id)
        if not entry:
            # Record an early cancellation in case /cancel arrives just ahead of register_draft.
            ev = threading.Event()
            ev.set()
            _ACTIVE_DRAFTS[draft_id] = {"event": ev, "proc": None}
            return False
        entry["event"].set()
        proc = entry.get("proc")
    if proc is not None:
        try:
            proc.terminate()
        except OSError:
            pass
    return True


def release_draft(draft_id: str) -> None:
    if not draft_id:
        return
    with _DRAFT_LOCK:
        _ACTIVE_DRAFTS.pop(draft_id, None)


def run_cancellable(command: list[str], input_text: str | None, cwd: str | Path, timeout: float,
                    env: dict[str, str] | None, draft_id: str = "") -> subprocess.CompletedProcess[str]:
    if not draft_id:
        return subprocess.run(command, input=input_text, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", cwd=str(cwd), timeout=timeout, env=env)
    with _DRAFT_LOCK:
        entry = _ACTIVE_DRAFTS.get(draft_id)
        if not entry:
            entry = {"event": threading.Event(), "proc": None}
            _ACTIVE_DRAFTS[draft_id] = entry
        event: threading.Event = entry["event"]
    if event.is_set():
        raise DraftCancelled("Prompt writing stopped.")
    proc = subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding="utf-8", errors="replace", cwd=str(cwd), env=env,
    )
    with _DRAFT_LOCK:
        if draft_id in _ACTIVE_DRAFTS:
            _ACTIVE_DRAFTS[draft_id]["proc"] = proc
    result_box: dict[str, Any] = {"stdout": "", "stderr": "", "err": None}
    done = threading.Event()

    def _communicate() -> None:
        try:
            out, err = proc.communicate(input=input_text)
            result_box["stdout"] = out or ""
            result_box["stderr"] = err or ""
        except BaseException as exc:  # noqa: BLE001
            result_box["err"] = exc
        finally:
            done.set()

    worker = threading.Thread(target=_communicate, daemon=True)
    worker.start()
    deadline = time.monotonic() + float(timeout)
    while not done.wait(0.08):
        if event.is_set():
            try:
                proc.terminate()
                proc.wait(timeout=0.5)
            except (OSError, subprocess.SubprocessError):
                try:
                    proc.kill()
                except OSError:
                    pass
            done.wait(0.5)
            raise DraftCancelled("Prompt writing stopped.")
        if time.monotonic() >= deadline:
            try:
                proc.kill()
            except OSError:
                pass
            done.wait(0.5)
            raise subprocess.TimeoutExpired(command, timeout)
    if event.is_set():
        raise DraftCancelled("Prompt writing stopped.")
    if result_box["err"] is not None:
        raise result_box["err"]
    return subprocess.CompletedProcess(command, proc.returncode or 0, result_box["stdout"], result_box["stderr"])


def candidates() -> list[Path]:
    home = Path.home()
    paths = []
    configured = os.environ.get("AI_CANVAS_CLAUDE_PATH")
    if configured:
        paths.append(Path(configured))
    found = shutil.which("claude")
    if found:
        paths.append(Path(found))
    if sys.platform == "win32":
        appdata = Path(os.environ.get("APPDATA", home / "AppData" / "Roaming"))
        paths += [appdata / "npm" / "claude.cmd", home / ".local" / "bin" / "claude.exe", home / ".claude" / "local" / "claude.exe"]
    else:
        paths += [home / ".local" / "bin" / "claude", home / ".claude" / "local" / "claude", Path("/usr/local/bin/claude"), Path("/opt/homebrew/bin/claude")]
    return paths


def find_cli() -> Path | None:
    return next((path for path in candidates() if path.is_file()), None)


def child_env() -> dict[str, str]:
    env = dict(os.environ)
    for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"):
        env.pop(name, None)
    return env


def status() -> dict[str, Any]:
    path = find_cli()
    if not path:
        return {"installed": False}
    try:
        result = subprocess.run([str(path), "--version"], capture_output=True, text=True, encoding="utf-8",
                                errors="replace", timeout=20, env=child_env())
        version = (result.stdout or result.stderr).strip().splitlines()[0] if (result.stdout or result.stderr) else ""
    except (OSError, subprocess.SubprocessError):
        version = ""
    return {"installed": True, "path": str(path), "version": version}


class SessionExpired(RuntimeError):
    """A --resume / exec resume session no longer exists (pruned, or from another machine)."""


_SESSION_GONE_HINTS = ("no conversation found", "no session found", "session not found", "session expired",
                       "could not find session", "unknown session", "no rollout found", "thread not found",
                       "session id", "conversation not found")


def looks_like_missing_session(text: str) -> bool:
    lowered = str(text or "").lower()
    if any(hint in lowered for hint in _SESSION_GONE_HINTS):
        return True
    return "session" in lowered and ("not found" in lowered or "no such" in lowered or "invalid" in lowered)


def friendly_error(text: str) -> str:
    lowered = text.lower()
    if any(hint in lowered for hint in ("login", "log in", "invalid api key", "not authenticated", "/login", "oauth")):
        return "Claude Code isn't signed in. Open a terminal, run `claude`, and sign in with your Claude account."
    if any(hint in lowered for hint in ("usage limit", "rate limit", "limit reached", "too many requests")):
        return "Your Claude plan's usage limit was reached. Try again later or pick another prompt writer in Settings."
    if "overloaded" in lowered:
        return "Claude is busy right now. Try again in a moment."
    return text.strip().splitlines()[0][:300] if text.strip() else "Claude Code returned no answer."


_PROMPT_KEYS = ("finalPrompt", "final_prompt", "prompt", "revisedPrompt", "revised_prompt")
_SUMMARY_KEYS = ("summary", "notes", "explanation", "message")


def _coerce_text(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts = [item.strip() for item in value if isinstance(item, str) and item.strip()]
        return "\n".join(parts).strip()
    return ""


def _normalize_payload(value: Any) -> tuple[dict[str, Any] | None, bool]:
    if not isinstance(value, dict):
        return None, False
    has_schema_key = any(key in value for key in (*_PROMPT_KEYS, *_SUMMARY_KEYS))
    final_prompt = next((text for key in _PROMPT_KEYS if (text := _coerce_text(value.get(key)))), "")
    summary = next((text for key in _SUMMARY_KEYS if (text := _coerce_text(value.get(key)))), "")
    if not final_prompt and summary:
        heading = re.search(
            r"(?im)^(?:#{1,4}\s*|\*\*)?(?:final\s+prompt|updated\s+prompt|prompt)(?:\*\*)?\s*:?\s*$",
            summary,
        )
        if heading:
            after = summary[heading.end():].strip()
            fenced = re.fullmatch(r"```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)```", after)
            extracted = (fenced.group(1) if fenced else after).strip()
            if extracted:
                final_prompt = extracted
                summary = summary[:heading.start()].strip()
    if not final_prompt and not summary:
        return None, has_schema_key
    normalized = dict(value)
    normalized["finalPrompt"] = final_prompt
    normalized["summary"] = summary
    if not isinstance(normalized.get("references"), list):
        normalized["references"] = []
    return normalized, has_schema_key


_JSON_ESCAPES = {
    '"': '"',
    "\\": "\\",
    "/": "/",
    "b": "\b",
    "f": "\f",
    "n": "\n",
    "r": "\r",
    "t": "\t",
}


def _unescape_json_string(raw: str) -> str:
    def replace(match: re.Match[str]) -> str:
        token = match.group(1)
        if token.startswith("u"):
            try:
                return chr(int(token[1:], 16))
            except ValueError:
                return match.group(0)
        return _JSON_ESCAPES.get(token, token)

    return re.sub(r'\\(u[0-9a-fA-F]{4}|["\\/bfnrt])', replace, raw)


def _recover_broken_json_fields(text: str) -> dict[str, Any] | None:
    """Recover prompt/summary strings when unescaped quotes or raw newlines break JSON syntax."""
    pattern = re.compile(r'"(summary|finalPrompt|final_prompt|prompt|revisedPrompt|revised_prompt|references|notes|explanation|message)"\s*:')
    matches = list(pattern.finditer(text))
    if not matches:
        return None
    recovered: dict[str, Any] = {}
    closing_brace = text.rfind("}")
    for index, match in enumerate(matches):
        key = match.group(1)
        pos = match.end()
        while pos < len(text) and text[pos].isspace():
            pos += 1
        if pos >= len(text) or text[pos] != '"':
            continue
        next_limit = matches[index + 1].start() if index + 1 < len(matches) else (closing_brace if closing_brace > pos else len(text))
        slice_after = text[pos + 1:next_limit].rstrip()
        if slice_after.endswith(","):
            slice_after = slice_after[:-1].rstrip()
        end_quote = slice_after.rfind('"')
        raw_val = slice_after[:end_quote] if end_quote >= 0 else slice_after
        recovered[key] = _unescape_json_string(raw_val).strip()
    normalized, _ = _normalize_payload(recovered)
    return normalized


def _fallback_markdown_prompt(text: str) -> dict[str, Any] | None:
    stripped = text.strip()
    if not stripped:
        return None
    heading = re.search(
        r"(?im)^(?:#{1,4}\s*|\*\*)?(?:final\s+prompt|prompt)(?:\*\*)?\s*:?\s*$",
        stripped,
    )
    if heading:
        before = stripped[:heading.start()].strip()
        after = stripped[heading.end():].strip()
        fenced = re.fullmatch(r"```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)```", after)
        if fenced:
            after = fenced.group(1).strip()
        if after or before:
            return {"summary": before, "finalPrompt": after, "references": []}
    return {"summary": "", "finalPrompt": stripped, "references": []}


def extract_json(text: str) -> dict[str, Any]:
    raw = str(text or "").lstrip("\ufeff").strip()
    if not raw:
        raise ValueError("Claude's answer had no final prompt. Try again.")

    saw_empty_schema = False
    candidates: list[str] = []
    fenced_blocks = re.findall(r"```(?:json)?\s*([\s\S]*?)```", raw, flags=re.IGNORECASE)
    for block in reversed(fenced_blocks):
        if block.strip():
            candidates.append(block.strip())
    stripped_fences = re.sub(r"^```(?:json)?|```$", "", raw, flags=re.MULTILINE).strip()
    if stripped_fences:
        candidates.append(stripped_fences)

    for candidate in candidates:
        try:
            parsed = json.loads(candidate, strict=False)
        except json.JSONDecodeError:
            continue
        normalized, has_schema = _normalize_payload(parsed)
        if normalized:
            return normalized
        if has_schema:
            saw_empty_schema = True

    decoder = json.JSONDecoder(strict=False)
    fallback_dict: dict[str, Any] | None = None
    for index, ch in enumerate(raw):
        if ch != "{":
            continue
        try:
            obj, _ = decoder.raw_decode(raw, index)
        except json.JSONDecodeError:
            continue
        normalized, has_schema = _normalize_payload(obj)
        if normalized and has_schema:
            return normalized
        if normalized and fallback_dict is None:
            fallback_dict = normalized
        if has_schema and not normalized:
            saw_empty_schema = True
    if fallback_dict:
        return fallback_dict

    recovered = _recover_broken_json_fields(raw)
    if recovered:
        return recovered

    if saw_empty_schema:
        raise ValueError("Claude's answer had no final prompt. Try again.")

    markdown = _fallback_markdown_prompt(raw)
    if markdown:
        return markdown
    raise ValueError("Claude's answer had no final prompt. Try again.")


SESSION_PATTERN = re.compile(r"[0-9a-fA-F-]{8,64}")


def workspace() -> Path:
    """A stable folder for Claude runs: Claude Code keeps sessions per folder, so follow-ups can resume."""
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "AI Canvas" / "claude-writer"
    base.mkdir(parents=True, exist_ok=True)
    return base


def write_prompt(payload: dict[str, Any], system_instructions: str, schema: dict[str, Any],
                 draft_id: str = "") -> dict[str, Any]:
    path = find_cli()
    if not path:
        raise RuntimeError("Claude Code isn't installed. See Settings → Use with Claude for the one-time setup.")
    model = str(payload.get("model") or "default")
    session = str(payload.get("sessionId") or "")
    with tempfile.TemporaryDirectory(prefix="refs-", dir=workspace()) as work:
        listing = []
        for index, reference in enumerate(payload.get("references") or []):
            match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,(.+)", str(reference.get("imageDataUrl") or ""), re.DOTALL)
            if not match:
                continue
            extension = "jpg" if match.group(1) == "jpeg" else match.group(1)
            filename = re.sub(r"[^A-Za-z0-9_.-]", "_", str(reference.get("filename") or f"ref{index + 1}"))
            filename = f"{Path(filename).stem}.{extension}"
            (Path(work) / filename).write_bytes(base64.b64decode(match.group(2)))
            listing.append(f"- {Path(work).name}/{filename} (cite as {reference.get('filename')}): {reference.get('instruction')}")
        prompt = "\n\n".join(part for part in (
            system_instructions.strip(),
            "Before writing, use the Read tool to look at every image file listed below (paths are relative to your current folder).",
            "REFERENCE FILES\n" + ("\n".join(listing) if listing else "(no reference images)"),
            f"CREATIVE OBJECTIVE\n{payload.get('objective') or '[No objective supplied]'}",
            f"DRAFTING FORMAT INSTRUCTIONS\n{payload.get('draftingInstructions') or '[Use a clear production-ready structure]'}",
            "Answer with only one valid JSON object matching this schema (escape any double quotes inside strings as \\\"), no prose, no code fences:\n" + json.dumps(schema),
        ) if part)
        command = [str(path), "-p", "--output-format", "json", "--allowedTools", "Read", "--max-turns", "12"]
        if model != "default":
            command += ["--model", model]
        if SESSION_PATTERN.fullmatch(session):
            command += ["--resume", session]  # same conversation as the earlier prompt
        try:
            completed = run_cancellable(command, prompt, workspace(), TIMEOUT_SECONDS, child_env(), draft_id=draft_id)
        except subprocess.TimeoutExpired as error:
            raise RuntimeError("Claude took too long to answer. Try again with fewer references.") from error
        except OSError as error:
            raise RuntimeError(f"Couldn't start Claude Code: {error}") from error
    resumed = bool(SESSION_PATTERN.fullmatch(session))
    try:
        envelope = json.loads(completed.stdout)
    except json.JSONDecodeError:
        if resumed and completed.returncode != 0 and looks_like_missing_session(completed.stderr or completed.stdout):
            raise SessionExpired("SESSION_EXPIRED: " + friendly_error(completed.stderr or completed.stdout))
        raise RuntimeError(friendly_error(completed.stderr or completed.stdout))
    if envelope.get("is_error") or completed.returncode != 0:
        detail = str(envelope.get("result") or completed.stderr or "")
        if resumed and looks_like_missing_session(detail + " " + str(completed.stderr or "")):
            raise SessionExpired("SESSION_EXPIRED: " + friendly_error(detail))
        raise RuntimeError(friendly_error(detail))
    if envelope.get("subtype") == "error_max_turns" and not str(envelope.get("result") or "").strip():
        raise RuntimeError("Claude hit its turn limit reading references. Try again or use fewer references.")
    structured, _ = _normalize_payload(envelope.get("structured_output"))
    parsed = structured or extract_json(str(envelope.get("result") or ""))
    parsed.setdefault("references", [])
    parsed["model"] = f"Claude ({'subscription' if model == 'default' else model})"
    parsed["usage"] = envelope.get("usage")
    parsed["responseId"] = envelope.get("session_id")
    return parsed

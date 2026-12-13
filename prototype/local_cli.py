"""Prompt writing with AI apps already installed on this computer (no API key needed).

Each app runs in its own non-interactive mode, the same way the user could run it in a
terminal, signed in with the user's own subscription. AI Canvas never handles those logins.

    Claude Code   claude -p --output-format json --allowedTools Read [--resume <id>]
    Codex         codex exec --json --sandbox read-only --skip-git-repo-check -i <image>... -
                  codex exec resume <id> ...                       (follow-ups, same thread)
    Gemini CLI    gemini -p <prompt> --output-format json --approval-mode plan
    Custom        any command you choose: prompt on stdin, answer on stdout

Every app is limited to reading: Claude may only use Read, Codex runs in a read-only sandbox,
Gemini runs in plan (read-only) mode. Reference images are written to a private folder.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import claude_cli

TIMEOUT_SECONDS = 240
SESSION_PATTERN = re.compile(r"[0-9a-zA-Z-]{8,64}")

APPS: dict[str, dict[str, Any]] = {
    "claude_cli": {
        "name": "Claude Code", "binary": "claude", "env": "AI_CANVAS_CLAUDE_PATH", "glyph": "✳", "color": "#d97757",
        "plan": "Claude Pro or Max", "install": "npm install -g @anthropic-ai/claude-code", "signIn": "claude",
        "models": claude_cli.MODELS, "images": True, "resume": True,
    },
    "codex_cli": {
        "name": "Codex", "binary": "codex", "env": "AI_CANVAS_CODEX_PATH", "glyph": "◎", "color": "#10a37f",
        "plan": "ChatGPT Plus or Pro", "install": "npm install -g @openai/codex", "signIn": "codex login",
        "models": [{"id": "default", "name": "Your Codex default", "note": "Recommended"}], "images": True, "resume": True,
    },
    "gemini_cli": {
        "name": "Gemini CLI", "binary": "gemini", "env": "AI_CANVAS_GEMINI_CLI_PATH", "glyph": "✦", "color": "#4f8df5",
        "plan": "Google account", "install": "npm install -g @google/gemini-cli", "signIn": "gemini",
        "models": [{"id": "default", "name": "Your Gemini CLI default", "note": "Recommended"},
                   {"id": "pro", "name": "Gemini Pro (latest)", "note": "Best"},
                   {"id": "flash", "name": "Gemini Flash (latest)", "note": "Faster"}],
        "images": False, "resume": False,
    },
    "local_cmd": {
        "name": "Custom local command", "binary": "", "env": "AI_CANVAS_LOCAL_COMMAND", "glyph": ">_", "color": "#6b7280",
        "plan": "Anything that reads a prompt and prints an answer", "install": "", "signIn": "",
        "models": [{"id": "default", "name": "As configured"}], "images": False, "resume": False,
    },
}


def candidates(binary: str, env_name: str) -> list[Path]:
    home = Path.home()
    paths: list[Path] = []
    if os.environ.get(env_name):
        paths.append(Path(os.environ[env_name]))
    for name in ([f"{binary}.cmd", f"{binary}.exe", binary] if sys.platform == "win32" else [binary]):
        found = shutil.which(name)
        if found:
            paths.append(Path(found))
    if sys.platform == "win32":
        appdata = Path(os.environ.get("APPDATA", home / "AppData" / "Roaming"))
        paths += [appdata / "npm" / f"{binary}.cmd", home / ".local" / "bin" / f"{binary}.exe"]
    else:
        paths += [home / ".local" / "bin" / binary, Path("/usr/local/bin") / binary, Path("/opt/homebrew/bin") / binary]
    return paths


def find(app_id: str, custom_command: str = "") -> Path | None:
    if app_id == "claude_cli":
        return claude_cli.find_cli()
    if app_id == "local_cmd":
        parts = split_command(custom_command)
        if not parts:
            return None
        located = shutil.which(parts[0]) or (parts[0] if Path(parts[0]).is_file() else None)
        return Path(located) if located else None
    app = APPS[app_id]
    return next((path for path in candidates(app["binary"], app["env"]) if path.is_file()), None)


def split_command(command: str) -> list[str]:
    command = (command or "").strip()
    if not command:
        return []
    try:
        return [part.strip('"') for part in shlex.split(command, posix=sys.platform != "win32")]
    except ValueError:
        return []


def status(app_id: str, custom_command: str = "") -> dict[str, Any]:
    app = APPS[app_id]
    base = {"id": app_id, "name": app["name"], "glyph": app["glyph"], "color": app["color"], "plan": app["plan"],
            "install": app["install"], "signIn": app["signIn"], "images": app["images"], "resume": app["resume"]}
    path = find(app_id, custom_command)
    if app_id == "local_cmd":
        return {**base, "installed": bool(path), "command": custom_command, "version": ""}
    if not path:
        return {**base, "installed": False}
    try:
        result = subprocess.run([str(path), "--version"], capture_output=True, text=True, encoding="utf-8",
                                errors="replace", timeout=20, env=claude_cli.child_env())
        text = (result.stdout or result.stderr).strip()
        version = text.splitlines()[0][:80] if text else ""
    except (OSError, subprocess.SubprocessError):
        version = ""
    return {**base, "installed": True, "path": str(path), "version": version}


def workspace() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / ".local" / "share") / "AI Canvas" / "local-writer"
    base.mkdir(parents=True, exist_ok=True)
    return base


def save_references(payload: dict[str, Any], folder: Path) -> list[tuple[Path, str]]:
    saved = []
    for index, reference in enumerate(payload.get("references") or []):
        match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,(.+)", str(reference.get("imageDataUrl") or ""), re.DOTALL)
        if not match:
            continue
        extension = "jpg" if match.group(1) == "jpeg" else match.group(1)
        stem = re.sub(r"[^A-Za-z0-9_.-]", "_", str(reference.get("filename") or f"ref{index + 1}"))
        path = folder / f"{Path(stem).stem}.{extension}"
        path.write_bytes(base64.b64decode(match.group(2)))
        saved.append((path, f"{reference.get('filename')}: {reference.get('instruction')}"))
    return saved


def build_prompt(payload: dict[str, Any], system_instructions: str, schema: dict[str, Any], listing: list[str], how: str) -> str:
    return "\n\n".join(part for part in (
        system_instructions.strip(),
        how,
        "REFERENCES\n" + ("\n".join(listing) if listing else "(no reference images)"),
        f"CREATIVE OBJECTIVE\n{payload.get('objective') or '[No objective supplied]'}",
        f"DRAFTING FORMAT INSTRUCTIONS\n{payload.get('draftingInstructions') or '[Use a clear production-ready structure]'}",
        "Answer with only one JSON object matching this schema, no prose, no code fences:\n" + json.dumps(schema),
    ) if part)


def run(command: list[str], prompt: str | None, cwd: Path, name: str, draft_id: str = "") -> subprocess.CompletedProcess:
    try:
        return claude_cli.run_cancellable(command, prompt, str(cwd), TIMEOUT_SECONDS, claude_cli.child_env(), draft_id=draft_id)
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(f"{name} took too long to answer. Try again with fewer references.") from error
    except OSError as error:
        raise RuntimeError(f"Couldn't start {name}: {error}") from error


def friendly_error(name: str, text: str, sign_in: str) -> str:
    lowered = text.lower()
    if any(hint in lowered for hint in ("login", "log in", "not authenticated", "unauthorized", "auth", "credential")):
        return f"{name} isn't signed in. Open a terminal, run `{sign_in}`, and sign in." if sign_in else f"{name} isn't signed in."
    if any(hint in lowered for hint in ("usage limit", "rate limit", "quota", "limit reached", "too many requests")):
        return f"Your {name} plan's usage limit was reached. Try again later or pick another prompt writer in Settings."
    return text.strip().splitlines()[-1][:300] if text.strip() else f"{name} returned no answer."


def finish(parsed: dict[str, Any], name: str, model: str, session: str | None) -> dict[str, Any]:
    parsed.setdefault("references", [])
    parsed["model"] = name if model in ("", "default") else f"{name} ({model})"
    parsed["responseId"] = session
    return parsed


def write_prompt(app_id: str, payload: dict[str, Any], system_instructions: str, schema: dict[str, Any],
                 custom_command: str = "", draft_id: str = "") -> dict[str, Any]:
    if app_id == "claude_cli":
        return claude_cli.write_prompt(payload, system_instructions, schema, draft_id=draft_id)
    app = APPS[app_id]
    path = find(app_id, custom_command)
    if not path:
        raise RuntimeError(f"{app['name']} isn't set up. See Settings → Connections → Local AI apps.")
    model = str(payload.get("model") or "default")
    session = str(payload.get("sessionId") or "")
    with tempfile.TemporaryDirectory(prefix="refs-", dir=workspace()) as work:
        folder = Path(work)
        saved = save_references(payload, folder) if app["images"] else []
        notes = [f"- {name}" for name in (f"{p.name} ({text})" for p, text in saved)] or \
            [f"- {ref.get('filename')}: {ref.get('instruction')}" for ref in payload.get("references") or []]

        if app_id == "codex_cli":
            prompt = build_prompt(payload, system_instructions, schema, notes,
                                  "The reference images are attached to this message, in the order listed below.")
            options = ["--json", "--skip-git-repo-check", "--sandbox", "read-only", "-C", str(workspace())]
            if model != "default":
                options += ["-m", model]
            for image, _ in saved:
                options += ["-i", str(image)]
            command = [str(path), "exec", *options]
            if SESSION_PATTERN.fullmatch(session):
                command += ["resume", session]
            completed = run(command + ["-"], prompt, workspace(), app["name"], draft_id=draft_id)
            thread, answer = None, ""
            for line in completed.stdout.splitlines():
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if event.get("type") == "thread.started":
                    thread = event.get("thread_id")
                item = event.get("item") or {}
                if item.get("type") in ("agent_message", "assistant_message") and item.get("text"):
                    answer = item["text"]
            if completed.returncode != 0 and not answer:
                if SESSION_PATTERN.fullmatch(session) and claude_cli.looks_like_missing_session(completed.stderr or completed.stdout):
                    raise claude_cli.SessionExpired("SESSION_EXPIRED: " + friendly_error(app["name"], completed.stderr or completed.stdout, app["signIn"]))
                raise RuntimeError(friendly_error(app["name"], completed.stderr or completed.stdout, app["signIn"]))
            return finish(claude_cli.extract_json(answer), app["name"], model, thread or session or None)

        if app_id == "gemini_cli":
            prompt = build_prompt(payload, system_instructions, schema, notes,
                                  "Reference images can't be shown to you here; follow the user's note for each one.")
            command = [str(path), "--output-format", "json", "--approval-mode", "plan"]
            if model != "default":
                command += ["-m", model]
            completed = run(command + ["-p", " "], prompt, workspace(), app["name"], draft_id=draft_id)
            try:
                envelope = json.loads(completed.stdout)
            except json.JSONDecodeError:
                raise RuntimeError(friendly_error(app["name"], completed.stderr or completed.stdout, app["signIn"]))
            if envelope.get("error") or completed.returncode != 0:
                raise RuntimeError(friendly_error(app["name"], json.dumps(envelope.get("error") or "") + completed.stderr, app["signIn"]))
            return finish(claude_cli.extract_json(str(envelope.get("response") or "")), app["name"], model, None)

        # Custom command: the whole prompt on stdin, the answer (JSON or plain text) on stdout.
        prompt = build_prompt(payload, system_instructions, schema, notes, "")
        completed = run(split_command(custom_command), prompt, workspace(), app["name"], draft_id=draft_id)
        if completed.returncode != 0 and not completed.stdout.strip():
            raise RuntimeError(friendly_error("Your command", completed.stderr, ""))
        text = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", completed.stdout)
        try:
            parsed = claude_cli.extract_json(text)
        except (ValueError, json.JSONDecodeError):
            if not text.strip():
                raise RuntimeError("Your command printed nothing.")
            parsed = {"summary": "", "finalPrompt": text.strip()}
        return finish(parsed, "Local command", model, None)

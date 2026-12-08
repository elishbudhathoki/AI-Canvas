"""Local skills from Claude Code, Codex, Gemini and AI Canvas, readable and editable in one place.

A skill is a Markdown file (usually ``<name>/SKILL.md`` with a small YAML front matter holding
``name`` and ``description``). AI Canvas only ever reads or writes files it found itself under the
known skill folders, never an arbitrary path from the browser, and it keeps a backup copy of a file
before saving over it.
"""

from __future__ import annotations

import hashlib
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

MAX_SKILL_BYTES = 256 * 1024
MAX_SKILLS_PER_ROOT = 400
_LOCK = threading.Lock()

# (source id, label, folder relative to home, layout) — "dir" means <folder>/<name>/SKILL.md,
# "flat" means <folder>/<name>.md (slash commands / prompts).
HOME_ROOTS: list[tuple[str, str, str, str]] = [
    ("claude", "Claude", ".claude/skills", "dir"),
    ("claude", "Claude", ".claude/commands", "flat"),
    ("codex", "Codex", ".codex/skills", "dir"),
    ("codex", "Codex", ".codex/prompts", "flat"),
    ("gemini", "Gemini", ".gemini/skills", "dir"),
    ("gemini", "Gemini", ".gemini/antigravity/skills", "dir"),
    ("shared", "Agents", ".agents/skills", "dir"),
]


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:60] or "skill"


def parse_front_matter(text: str) -> tuple[dict[str, str], str]:
    """Return the simple ``key: value`` pairs of a leading ``---`` block and the body after it."""
    match = re.match(r"\A\ufeff?---\s*\r?\n(.*?)\r?\n---\s*(?:\r?\n|\Z)", text, re.S)
    if not match:
        return {}, text
    meta: dict[str, str] = {}
    for line in match.group(1).splitlines():
        pair = re.match(r"^([A-Za-z0-9_-]+)\s*:\s*(.*)$", line)
        if pair:
            meta[pair.group(1).lower()] = pair.group(2).strip().strip("\"'")
    return meta, text[match.end():]


def _first_line(body: str) -> str:
    for line in body.splitlines():
        line = line.strip().lstrip("#").strip()
        if line:
            return line[:200]
    return ""


class SkillLibrary:
    def __init__(
        self,
        own_dir: Path,
        backup_dir: Path,
        home: Path | None = None,
        extra_dirs: list[Path] | Callable[[], list[Path]] | None = None,
    ) -> None:
        self.own_dir = Path(own_dir)
        self.backup_dir = Path(backup_dir)
        self.home = Path(home) if home else Path.home()
        self._extra_dirs = extra_dirs

    def custom_dirs(self) -> list[Path]:
        raw = self._extra_dirs() if callable(self._extra_dirs) else (self._extra_dirs or [])
        result: list[Path] = []
        seen: set[str] = set()
        for item in raw:
            text = str(item or "").strip()
            if not text:
                continue
            path = Path(text).expanduser()
            key = os.path.normcase(str(path))
            if key in seen:
                continue
            seen.add(key)
            result.append(path)
        return result

    # ------------------------------------------------------------------ discovery
    def roots(self) -> list[tuple[str, str, Path, str]]:
        found = [(source, label, self.home / folder, layout) for source, label, folder, layout in HOME_ROOTS]
        found.append(("canvas", "AI Canvas", self.own_dir, "dir"))
        for custom in self.custom_dirs():
            found.append(("custom", "Custom", custom, "both"))
        return found

    def _scan_root(self, root: Path, layout: str) -> list[tuple[Path, str]]:
        if not root.is_dir():
            return []
        if layout == "dir":
            return [(child / "SKILL.md", "dir") for child in sorted(root.iterdir()) if child.is_dir()]
        if layout == "flat":
            return [(path, "flat") for path in sorted(root.glob("*.md"))]
        # "both": custom folder can hold a direct SKILL.md, <name>/SKILL.md folders, and/or flat *.md files
        items: list[tuple[Path, str]] = []
        direct = root / "SKILL.md"
        if direct.is_file():
            items.append((direct, "dir"))
        for child in sorted(root.iterdir()):
            if child.is_dir():
                items.append((child / "SKILL.md", "dir"))
        for path in sorted(root.glob("*.md")):
            if path.name.lower() == "skill.md":
                continue
            items.append((path, "flat"))
        return items

    def _files(self) -> list[tuple[str, str, Path, str]]:
        files: list[tuple[str, str, Path, str]] = []
        seen: set[str] = set()
        for source, label, root, layout in self.roots():
            try:
                candidates = self._scan_root(root, layout)
            except OSError:
                continue
            for path, item_layout in candidates[:MAX_SKILLS_PER_ROOT]:
                try:
                    if not path.is_file():
                        continue
                    key = os.path.normcase(str(path.resolve()))
                except OSError:
                    continue
                if key in seen:
                    continue
                seen.add(key)
                files.append((source, label, path, item_layout))
        return files

    def custom_folder_status(self) -> list[dict[str, Any]]:
        status: list[dict[str, Any]] = []
        for path in self.custom_dirs():
            exists = path.is_dir()
            count = 0
            if exists:
                try:
                    count = sum(1 for candidate, _ in self._scan_root(path, "both")[:MAX_SKILLS_PER_ROOT] if candidate.is_file())
                except OSError:
                    count = 0
            status.append({
                "path": str(path),
                "exists": exists,
                "count": count,
            })
        return status

    @staticmethod
    def skill_id(path: Path) -> str:
        return hashlib.sha1(os.path.normcase(str(path.resolve())).encode("utf-8")).hexdigest()[:16]

    def _summary(self, source: str, label: str, path: Path, layout: str) -> dict[str, Any]:
        stat = path.stat()
        text = ""
        try:
            with path.open("r", encoding="utf-8", errors="replace") as handle:
                text = handle.read(16 * 1024)
        except OSError:
            pass
        meta, body = parse_front_matter(text)
        fallback = path.parent.name if layout == "dir" else path.stem
        return {
            "id": self.skill_id(path),
            "name": meta.get("name") or fallback,
            "slug": _slug(meta.get("name") or fallback),
            "description": meta.get("description") or _first_line(body),
            "source": source,
            "sourceLabel": label,
            "kind": "skill" if layout == "dir" else "command",
            "path": str(path),
            "size": stat.st_size,
            "modified": stat.st_mtime,
            "editable": os.access(path, os.W_OK) and stat.st_size <= MAX_SKILL_BYTES,
        }

    def list(self) -> list[dict[str, Any]]:
        skills = []
        for source, label, path, layout in self._files():
            try:
                skills.append(self._summary(source, label, path, layout))
            except OSError:
                continue
        return skills

    def _find(self, skill_id: str) -> tuple[str, str, Path, str]:
        if not re.fullmatch(r"[a-f0-9]{16}", skill_id or ""):
            raise FileNotFoundError("Skill not found.")
        for entry in self._files():
            if self.skill_id(entry[2]) == skill_id:
                return entry
        raise FileNotFoundError("Skill not found. It may have been moved or deleted; press Rescan.")

    # ------------------------------------------------------------------ read / write
    def read(self, skill_id: str) -> dict[str, Any]:
        source, label, path, layout = self._find(skill_id)
        if path.stat().st_size > MAX_SKILL_BYTES:
            raise ValueError("This skill file is too large to open here.")
        summary = self._summary(source, label, path, layout)
        summary["content"] = path.read_text(encoding="utf-8", errors="replace")
        return summary

    def _backup(self, source: str, path: Path) -> Path:
        self.backup_dir.mkdir(parents=True, exist_ok=True)
        name = path.parent.name if path.name == "SKILL.md" else path.stem
        stamp = time.strftime("%Y%m%d-%H%M%S")
        target = self.backup_dir / f"{source}-{_slug(name)}-{stamp}.md"
        counter = 1
        while target.exists():
            counter += 1
            target = self.backup_dir / f"{source}-{_slug(name)}-{stamp}-{counter}.md"
        target.write_bytes(path.read_bytes())
        return target

    @staticmethod
    def _atomic_write(path: Path, content: str) -> None:
        handle, temporary = tempfile.mkstemp(prefix=".skill-", suffix=".tmp", dir=str(path.parent))
        try:
            with os.fdopen(handle, "w", encoding="utf-8", newline="") as stream:
                stream.write(content)
            os.replace(temporary, path)
        except BaseException:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise

    def save(self, skill_id: str, content: str, expected_modified: float | None = None) -> dict[str, Any]:
        if not isinstance(content, str) or not content.strip():
            raise ValueError("A skill can't be empty.")
        if len(content.encode("utf-8")) > MAX_SKILL_BYTES:
            raise ValueError("That skill is larger than 256 KB.")
        with _LOCK:
            source, label, path, layout = self._find(skill_id)
            if expected_modified is not None and abs(path.stat().st_mtime - float(expected_modified)) > 0.001:
                raise RuntimeError("This skill changed on disk since you opened it. Reload it, then make your edit again.")
            backup = self._backup(source, path)
            self._atomic_write(path, content)
            summary = self._summary(source, label, path, layout)
        summary["content"] = content
        summary["backup"] = str(backup)
        return summary

    def create(self, name: str, description: str = "", body: str = "", target_dir: str | None = None) -> dict[str, Any]:
        name = re.sub(r"\s+", " ", str(name or "")).strip()[:80]
        if not name:
            raise ValueError("Give the skill a name.")
        slug = _slug(name)
        base_dir = self.own_dir
        if target_dir:
            try:
                requested_key = os.path.normcase(str(Path(target_dir).expanduser().resolve()))
                for custom in self.custom_dirs():
                    if os.path.normcase(str(custom.resolve())) == requested_key:
                        base_dir = custom
                        break
            except OSError:
                pass
        with _LOCK:
            folder = base_dir / slug
            counter = 1
            while folder.exists():
                counter += 1
                folder = base_dir / f"{slug}-{counter}"
            folder.mkdir(parents=True)
            safe_description = re.sub(r"\s+", " ", str(description or "")).strip()[:300].replace('"', "'")
            content = (f"---\nname: {name}\ndescription: \"{safe_description}\"\n---\n\n"
                       f"{(body or '').strip() or '# ' + name + chr(10) + chr(10) + 'Write the rules the prompt writer should follow.'}\n")
            self._atomic_write(folder / "SKILL.md", content)
        return self.read(self.skill_id(folder / "SKILL.md"))

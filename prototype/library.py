"""Content-addressed media library: every file is stored once, named by its SHA-256.

Layout (inside the projects root, so everything lives in one place and on one drive):

    .library/objects/ab/<sha256>.<ext>   media, stored once however many projects use it
    .library/cache/proxies/...           regenerable video scrub proxies (safe to clear)
    .library/trash/<YYYY-MM-DD>/...      unused objects, kept 30 days before deletion
    .library/migrations.log              what "Optimize storage" moved, for auditing

Projects reference objects as ``lib/<sha256>.<ext>``. Export folders contain hard links
to objects, so they look like normal files to Explorer and Finder but take no extra space
on the same drive.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterable

KEY_PATTERN = re.compile(r"[0-9a-f]{64}\.[a-z0-9]{1,5}")
TRASH_DAYS = 30
_lock = threading.RLock()


def is_library_ref(relative: str) -> bool:
    parts = Path(str(relative or "")).parts
    return len(parts) == 2 and parts[0] == "lib" and bool(KEY_PATTERN.fullmatch(parts[1]))


def extension_for(name: str, fallback: str = ".bin") -> str:
    suffix = Path(name).suffix.lower()
    return suffix if re.fullmatch(r"\.[a-z0-9]{1,5}", suffix or "") else fallback


class MediaLibrary:
    def __init__(self, projects_root: Path) -> None:
        self.root = Path(projects_root) / ".library"
        self.objects = self.root / "objects"
        self.cache = self.root / "cache"
        self.trash = self.root / "trash"

    # ---------------------------------------------------------------- objects
    def path(self, key: str) -> Path:
        if not KEY_PATTERN.fullmatch(key or ""):
            raise ValueError("Invalid library key.")
        return self.objects / key[:2] / key

    def exists(self, key: str) -> bool:
        try:
            return self.path(key).is_file()
        except ValueError:
            return False

    def put_bytes(self, data: bytes, extension: str) -> str:
        key = hashlib.sha256(data).hexdigest() + extension_for("x" + extension)
        target = self.path(key)
        with _lock:
            if not target.is_file():
                target.parent.mkdir(parents=True, exist_ok=True)
                temporary = target.with_name(f".{target.name}.{os.getpid()}.tmp")
                temporary.write_bytes(data)
                temporary.replace(target)
        return key

    @staticmethod
    def hash_file(path: Path) -> str:
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(4 * 1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()

    def adopt_file(self, source: Path, extension: str | None = None) -> str:
        """Add an existing file without copying when possible (hard link on the same drive).

        The original file is left in place; callers remove it once references are updated.
        """
        key = self.hash_file(source) + extension_for("x" + (extension or source.suffix))
        target = self.path(key)
        with _lock:
            if not target.is_file():
                target.parent.mkdir(parents=True, exist_ok=True)
                temporary = target.with_name(f".{target.name}.{os.getpid()}.tmp")
                try:
                    os.link(source, temporary)
                except OSError:
                    shutil.copy2(source, temporary)
                temporary.replace(target)
        return key

    def link_into(self, key: str, destination: Path) -> str:
        """Place an object at destination as a hard link (no extra space). Returns 'link' or 'copy'."""
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(self.path(key), destination)
            return "link"
        except OSError:
            shutil.copy2(self.path(key), destination)
            return "copy"

    # ---------------------------------------------------------------- proxies (regenerable cache)
    def proxy_path(self, key: str) -> Path:
        self.path(key)  # validates
        return self.cache / "proxies" / f"{key.split('.')[0]}.scrub.mp4"

    # ---------------------------------------------------------------- accounting
    @staticmethod
    def folder_bytes(folder: Path, unique: set[tuple[int, int]] | None = None) -> int:
        """Bytes on disk. Hard-linked files are counted once when `unique` is shared."""
        total = 0
        if not folder.exists():
            return 0
        for path in folder.rglob("*"):
            if not path.is_file():
                continue
            stat = path.stat()
            identity = (stat.st_dev, stat.st_ino)
            if unique is not None:
                if identity in unique:
                    continue
                unique.add(identity)
            total += stat.st_size
        return total

    def object_keys(self) -> list[str]:
        if not self.objects.exists():
            return []
        return [path.name for path in self.objects.glob("*/*") if KEY_PATTERN.fullmatch(path.name)]

    # ---------------------------------------------------------------- trash & garbage collection
    def move_to_trash(self, keys: Iterable[str]) -> int:
        day = self.trash / datetime.now().strftime("%Y-%m-%d")
        moved = 0
        with _lock:
            for key in keys:
                source = self.path(key)
                if not source.is_file():
                    continue
                day.mkdir(parents=True, exist_ok=True)
                size = source.stat().st_size
                source.replace(day / key)
                moved += size
        return moved

    def restore_from_trash(self, key: str) -> bool:
        for candidate in sorted(self.trash.glob(f"*/{key}"), reverse=True):
            target = self.path(key)
            target.parent.mkdir(parents=True, exist_ok=True)
            candidate.replace(target)
            return True
        return False

    def purge_trash(self, older_than_days: int = TRASH_DAYS) -> int:
        if not self.trash.exists():
            return 0
        cutoff = datetime.now() - timedelta(days=older_than_days)
        freed = 0
        for day in self.trash.iterdir():
            try:
                stamp = datetime.strptime(day.name, "%Y-%m-%d")
            except ValueError:
                continue
            if older_than_days <= 0 or stamp < cutoff:
                freed += self.folder_bytes(day)
                shutil.rmtree(day, ignore_errors=True)
        return freed

    def clear_cache(self) -> int:
        freed = self.folder_bytes(self.cache)
        shutil.rmtree(self.cache, ignore_errors=True)
        return freed

    def log(self, event: dict[str, Any]) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / "migrations.log").open("a", encoding="utf-8") as handle:
            handle.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), **event}) + "\n")

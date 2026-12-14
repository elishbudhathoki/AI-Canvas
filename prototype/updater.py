"""In-app GitHub release & repository updater for AI Canvas."""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any

USER_AGENT = "AI-Canvas-Updater/2.0"
CACHE_TTL_SECONDS = 900  # 15 minutes
_CHECK_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_LOCK = threading.Lock()


def parse_github_repo(remote_url: str) -> tuple[str, str] | None:
    """Extract (owner, repo) from HTTPS or SSH GitHub remote URLs."""
    raw = str(remote_url or "").strip()
    if not raw:
        return None
    patterns = (
        r"^https?://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$",
        r"^git@github\.com:([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$",
        r"^ssh://git@github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$",
    )
    for pattern in patterns:
        match = re.match(pattern, raw)
        if match:
            return match.group(1), match.group(2)
    return None


def _run_git(repo_dir: Path, *args: str, timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
    kwargs: dict[str, Any] = {
        "cwd": str(repo_dir),
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "timeout": timeout,
        "check": False,
    }
    if sys.platform == "win32":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        kwargs["startupinfo"] = si
    command = ["git"]
    if sys.platform == "win32":
        # Use the Windows certificate store so networks that inspect TLS with a
        # company root certificate (for example Cloudflare WARP) do not break
        # fetch/pull with "SSL peer certificate ... was not OK". Verification stays on.
        command += ["-c", "http.sslBackend=schannel"]
    return subprocess.run([*command, *args], **kwargs)


def current_version_info(repo_dir: Path) -> dict[str, Any]:
    """Read local git revision, branch, closest/exact tag, and origin remote."""
    git_dir = repo_dir / ".git"
    if not git_dir.exists():
        return {
            "isGit": False,
            "branch": "",
            "sha": "",
            "shortSha": "",
            "tag": "",
            "version": "local",
            "remoteUrl": "",
            "repo": None,
        }

    def git_out(*args: str) -> str:
        try:
            proc = _run_git(repo_dir, *args, timeout=8.0)
            return proc.stdout.strip() if proc.returncode == 0 else ""
        except (OSError, subprocess.SubprocessError):
            return ""

    sha = git_out("rev-parse", "HEAD")
    short_sha = git_out("rev-parse", "--short", "HEAD")
    branch = git_out("rev-parse", "--abbrev-ref", "HEAD")
    if branch == "HEAD":
        branch = ""
    exact_tag = git_out("describe", "--tags", "--exact-match", "HEAD")
    describe_tag = exact_tag or git_out("describe", "--tags", "--always")
    remote_url = git_out("remote", "get-url", "origin")
    parsed = parse_github_repo(remote_url)
    repo_slug = f"{parsed[0]}/{parsed[1]}" if parsed else None
    version_label = exact_tag or describe_tag or (short_sha if short_sha else "local")
    return {
        "isGit": True,
        "branch": branch,
        "sha": sha,
        "shortSha": short_sha,
        "tag": exact_tag,
        "describe": describe_tag,
        "version": version_label,
        "remoteUrl": remote_url,
        "repo": repo_slug,
    }


def _semver_tuple(value: str) -> tuple[int, ...] | None:
    clean = str(value or "").strip()
    if not clean:
        return None
    match = re.match(r"^[vV]?(\d+(?:\.\d+){1,3})(?:[-+].*)?$", clean)
    if not match:
        return None
    return tuple(int(part) for part in match.group(1).split("."))


def compare_versions(local_tag: str, remote_tag: str, local_sha: str = "", remote_sha: str = "") -> bool:
    """Return True when the remote release/commit is newer than the local checkout."""
    l_sha = str(local_sha or "").strip().lower()
    r_sha = str(remote_sha or "").strip().lower()
    if l_sha and r_sha and (l_sha == r_sha or l_sha.startswith(r_sha) or r_sha.startswith(l_sha)):
        return False
    l_ver = _semver_tuple(local_tag)
    r_ver = _semver_tuple(remote_tag)
    if l_ver is not None and r_ver is not None:
        max_len = max(len(l_ver), len(r_ver))
        l_pad = l_ver + (0,) * (max_len - len(l_ver))
        r_pad = r_ver + (0,) * (max_len - len(r_ver))
        return r_pad > l_pad
    if remote_tag and local_tag and remote_tag.strip() != local_tag.strip():
        return True
    if r_sha and l_sha and r_sha != l_sha:
        return True
    if remote_tag and not local_tag:
        return True
    return False


def _fetch_json(url: str, timeout: float = 5.0, opener: Any = urllib.request.urlopen) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": USER_AGENT,
        },
    )
    with opener(req, timeout=timeout) as resp:
        return json.loads(resp.read(1024 * 1024).decode("utf-8"))


def check_for_update(repo_dir: Path, force: bool = False, opener: Any = urllib.request.urlopen) -> dict[str, Any]:
    """Check GitHub Releases (or latest branch commit fallback) for newer code."""
    key = str(repo_dir.resolve())
    if not force:
        with _CACHE_LOCK:
            cached = _CHECK_CACHE.get(key)
            if cached and (time.monotonic() - cached[0]) < CACHE_TTL_SECONDS:
                return dict(cached[1])

    local = current_version_info(repo_dir)
    base_result: dict[str, Any] = {
        "ok": True,
        "repo": local.get("repo"),
        "branch": local.get("branch") or "main",
        "currentVersion": local.get("version") or "local",
        "currentSha": local.get("shortSha") or "",
        "latestVersion": "",
        "latestSha": "",
        "updateAvailable": False,
        "releaseName": "",
        "releaseNotes": "",
        "releaseUrl": "",
        "publishedAt": "",
        "canAutoUpdate": bool(local.get("isGit") and local.get("repo")),
        "source": "none",
        "reason": "",
    }

    parsed = parse_github_repo(str(local.get("remoteUrl") or ""))
    if not parsed:
        base_result["ok"] = False
        base_result["canAutoUpdate"] = False
        base_result["reason"] = "No GitHub origin remote configured."
        return base_result

    owner, repo = parsed
    release_data: dict[str, Any] | None = None
    try:
        release_data = _fetch_json(f"https://api.github.com/repos/{owner}/{repo}/releases/latest", timeout=5.0, opener=opener)
    except urllib.error.HTTPError as err:
        if err.code != 404:
            base_result["ok"] = False
            base_result["reason"] = f"GitHub check failed (HTTP {err.code})."
            return base_result
    except (urllib.error.URLError, OSError, ValueError, TimeoutError) as err:
        base_result["ok"] = False
        base_result["reason"] = f"Couldn't reach GitHub: {err}"
        return base_result

    if isinstance(release_data, dict) and release_data.get("tag_name"):
        tag_name = str(release_data.get("tag_name") or "").strip()
        target_sha = str(release_data.get("target_commitish") or "") if re.fullmatch(r"[0-9a-f]{7,40}", str(release_data.get("target_commitish") or ""), re.I) else ""
        # Check whether the exact release tag already points at our local HEAD commit when non-semver tags are used.
        if not target_sha and local.get("isGit"):
            tag_sha_proc = _run_git(repo_dir, "rev-parse", f"{tag_name}^{{commit}}", timeout=4.0)
            if tag_sha_proc.returncode == 0:
                target_sha = tag_sha_proc.stdout.strip()
        update_available = compare_versions(
            str(local.get("tag") or ""),
            tag_name,
            str(local.get("sha") or ""),
            target_sha,
        )
        notes = str(release_data.get("body") or "").strip()
        if len(notes) > 1200:
            notes = notes[:1197] + "..."
        base_result.update({
            "latestVersion": tag_name,
            "latestSha": target_sha[:7] if target_sha else "",
            "updateAvailable": update_available,
            "releaseName": str(release_data.get("name") or tag_name),
            "releaseNotes": notes,
            "releaseUrl": str(release_data.get("html_url") or f"https://github.com/{owner}/{repo}/releases/latest"),
            "publishedAt": str(release_data.get("published_at") or ""),
            "source": "release",
        })
    else:
        branch = local.get("branch") or "main"
        try:
            commit_data = _fetch_json(f"https://api.github.com/repos/{owner}/{repo}/commits/{branch}", timeout=5.0, opener=opener)
        except (urllib.error.HTTPError, urllib.error.URLError, OSError, ValueError, TimeoutError) as err:
            base_result["ok"] = False
            base_result["reason"] = f"No releases found and couldn't check {branch}: {err}"
            return base_result
        remote_sha = str((commit_data or {}).get("sha") or "").strip()
        commit_msg = str(((commit_data or {}).get("commit") or {}).get("message") or "").splitlines()[0]
        commit_date = str((((commit_data or {}).get("commit") or {}).get("committer") or {}).get("date") or "")
        update_available = compare_versions("", "", str(local.get("sha") or ""), remote_sha)
        base_result.update({
            "latestVersion": remote_sha[:7] if remote_sha else "",
            "latestSha": remote_sha[:7],
            "updateAvailable": update_available,
            "releaseName": f"{branch} · {remote_sha[:7]}" if remote_sha else branch,
            "releaseNotes": commit_msg,
            "releaseUrl": str((commit_data or {}).get("html_url") or f"https://github.com/{owner}/{repo}"),
            "publishedAt": commit_date,
            "source": "commit",
        })

    if base_result["ok"]:
        with _CACHE_LOCK:
            _CHECK_CACHE[key] = (time.monotonic(), dict(base_result))
    return base_result


def _file_sha256(path: Path) -> str:
    if not path.is_file():
        return ""
    return hashlib.sha256(path.read_bytes()).hexdigest()


class UpdateJobManager:
    """Runs safe in-app git fast-forward updates + conditional dependency install."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, dict[str, Any]] = {}

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def _update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            if job_id in self._jobs:
                self._jobs[job_id].update(fields)

    def _append_log(self, job_id: str, line: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                prev = str(job.get("log") or "")
                job["log"] = (prev + ("\n" if prev else "") + line)[-8000:]

    def start(self, repo_dir: Path) -> dict[str, Any]:
        with self._lock:
            for existing in self._jobs.values():
                if existing.get("status") == "running":
                    return dict(existing)
            job_id = "update-" + uuid.uuid4().hex[:8]
            job = {
                "id": job_id,
                "status": "running",
                "step": "Checking repository state…",
                "log": "Checking local repository…",
                "updated": False,
                "depsUpdated": False,
                "needsRestart": False,
                "error": "",
            }
            self._jobs[job_id] = job
        thread = threading.Thread(target=self._run, args=(job_id, repo_dir.resolve()), daemon=True)
        thread.start()
        return dict(job)

    def _run(self, job_id: str, repo_dir: Path) -> None:
        try:
            if not (repo_dir / ".git").exists():
                raise RuntimeError("This folder is not a git checkout. Download the latest release from GitHub.")
            status_proc = _run_git(repo_dir, "status", "--porcelain", "--untracked-files=no", timeout=10.0)
            if status_proc.returncode != 0:
                raise RuntimeError(status_proc.stderr.strip() or "Couldn't inspect git working tree.")
            if status_proc.stdout.strip():
                raise RuntimeError("Local code edits detected in tracked files. Commit or stash your edits before updating in-app.")

            before_sha = _run_git(repo_dir, "rev-parse", "HEAD", timeout=8.0).stdout.strip()
            branch = _run_git(repo_dir, "rev-parse", "--abbrev-ref", "HEAD", timeout=8.0).stdout.strip()
            if not branch or branch == "HEAD":
                raise RuntimeError("Detached HEAD checkout cannot fast-forward automatically. Check out main first.")

            req_file = repo_dir / "requirements-core.txt"
            before_req_hash = _file_sha256(req_file)

            self._update(job_id, step="Fetching latest release from GitHub…")
            self._append_log(job_id, f"$ git fetch --tags origin {branch}")
            fetch_proc = _run_git(repo_dir, "fetch", "--tags", "origin", branch, timeout=60.0)
            if fetch_proc.returncode != 0:
                raise RuntimeError(fetch_proc.stderr.strip() or "git fetch failed.")

            self._update(job_id, step="Applying update…")
            self._append_log(job_id, f"$ git pull --ff-only origin {branch}")
            pull_proc = _run_git(repo_dir, "pull", "--ff-only", "origin", branch, timeout=60.0)
            if pull_proc.stdout.strip():
                self._append_log(job_id, pull_proc.stdout.strip())
            if pull_proc.returncode != 0:
                raise RuntimeError(pull_proc.stderr.strip() or "Fast-forward update failed (local history diverges).")

            after_sha = _run_git(repo_dir, "rev-parse", "HEAD", timeout=8.0).stdout.strip()
            changed = bool(before_sha and after_sha and before_sha != after_sha)

            deps_updated = False
            after_req_hash = _file_sha256(req_file)
            if req_file.is_file() and after_req_hash != before_req_hash:
                self._update(job_id, step="Updating Python dependencies…")
                self._append_log(job_id, f"$ {sys.executable} -m pip install -r requirements-core.txt")
                kwargs: dict[str, Any] = {
                    "cwd": str(repo_dir),
                    "capture_output": True,
                    "text": True,
                    "encoding": "utf-8",
                    "errors": "replace",
                    "timeout": 180.0,
                    "check": False,
                }
                if sys.platform == "win32":
                    si = subprocess.STARTUPINFO()
                    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                    si.wShowWindow = 0
                    kwargs["startupinfo"] = si
                pip_proc = subprocess.run([sys.executable, "-m", "pip", "install", "-r", str(req_file)], **kwargs)
                if pip_proc.returncode != 0:
                    raise RuntimeError((pip_proc.stderr or pip_proc.stdout or "pip install failed.")[-500:])
                deps_updated = True

            with _CACHE_LOCK:
                _CHECK_CACHE.clear()
            self._append_log(job_id, "Update complete." if changed else "Already up to date.")
            self._update(
                job_id,
                status="done",
                step="Update ready — restart to apply" if changed else "Already up to date",
                updated=changed,
                depsUpdated=deps_updated,
                needsRestart=changed,
            )
        except Exception as exc:  # noqa: BLE001
            self._append_log(job_id, f"Error: {exc}")
            self._update(job_id, status="error", step="Update failed", error=str(exc))

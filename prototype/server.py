"""Local AI Canvas development server.

Serves the dependency-free prototype and provides a same-origin drafting API.
API keys are read from environment variables or the operating system credential
store. Preferences live outside project folders and are never exported.
"""

from __future__ import annotations

import argparse
import atexit
import base64
import hashlib
import importlib.util
import ipaddress
import io
import json
import mimetypes
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import html
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import claude_cli
import comfy_maps
import comfy_runner
import local_cli
import mcp_client
import hub
import updater
import skills as skill_store
import library as medialib
from library import MediaLibrary, is_library_ref

# Trust the operating system's certificate store (Windows store, macOS
# Keychain, Linux system CAs) so networks that inspect TLS with a company root
# certificate (for example Cloudflare WARP) do not break downloads. Certificate
# and hostname verification stay on; only the list of trusted roots changes.
try:
    import truststore

    truststore.inject_into_ssl()
    SYSTEM_TRUST_STORE = True
except Exception:  # noqa: BLE001 - optional dependency; fall back to Python's defaults
    SYSTEM_TRUST_STORE = False

mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("image/svg+xml", ".svg")
MAX_MODEL_BYTES = 120 * 1024 * 1024
ASSET_INDEX_LOCK = threading.RLock()
PROJECT_SAVE_LOCK = threading.RLock()
PROJECT_HISTORY_LIMIT = 30


class SaveConflict(Exception):
    """Another window saved this project after the snapshot this save was based on."""

    def __init__(self, revision: int) -> None:
        super().__init__("This project was changed in another window.")
        self.revision = revision


STATIC_DIR = Path(__file__).resolve().parent
REPO_ROOT = STATIC_DIR.parent
UPDATE_MANAGER = updater.UpdateJobManager()
ALLOW_RESTART = True
DEFAULT_MODEL = "gemini-3.6-flash"
MAX_BODY_BYTES = 320 * 1024 * 1024
MAX_VIDEO_BYTES = 240 * 1024 * 1024
MAX_IMAGE_BYTES = 24 * 1024 * 1024
MAX_REFERENCES = 30


def find_ffmpeg() -> str | None:
    path, _ = ffmpeg_source()
    return path


def ffmpeg_source() -> tuple[str | None, str]:
    configured = os.environ.get("FFMPEG_BINARY") or shutil.which("ffmpeg")
    if configured:
        return configured, "system"
    try:
        import imageio_ffmpeg  # type: ignore[import-not-found]

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe:
            return exe, "imageio-ffmpeg"
    except (ImportError, OSError):
        pass
    return None, ""


ROOT_DIR = STATIC_DIR.parent
INSTALL_TARGETS: dict[str, dict[str, Any]] = {
    "ffmpeg": {
        "name": "FFmpeg (Video & Audio Engine)",
        "args": ["imageio-ffmpeg>=0.6,<1"],
        "required": True,
    },
    "yt-dlp": {
        "name": "yt-dlp (Link Downloader)",
        "args": ["yt-dlp>=2026.7,<2027"],
        "required": True,
    },
    "core": {
        "name": "Core Media Packages",
        "args": ["-r", str(ROOT_DIR / "requirements-core.txt")],
        "required": True,
    },
    "maps": {
        "name": "Learned Map Models (Depth / Pose / Edge)",
        "args": ["-r", str(ROOT_DIR / "requirements-maps.txt")],
        "required": False,
    },
}


class DependencyInstaller:
    """Allowlisted background pip installer for missing AI Canvas dependencies."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._jobs: dict[str, dict[str, Any]] = {}

    def start(self, target: str) -> dict[str, Any]:
        clean = str(target or "").strip().lower()
        spec = INSTALL_TARGETS.get(clean)
        if spec is None:
            raise ValueError(f"Unknown install target: {target}")
        with self._lock:
            for existing in self._jobs.values():
                if existing["target"] == clean and existing["state"] == "installing":
                    return dict(existing)
            job_id = f"install-{secrets.token_hex(6)}"
            job = {
                "id": job_id,
                "target": clean,
                "name": spec["name"],
                "state": "installing",
                "output": f"Installing {spec['name']}...",
                "error": "",
                "startedAt": utc_now(),
                "finishedAt": None,
            }
            self._jobs[job_id] = job
        thread = threading.Thread(target=self._run, args=(job_id, list(spec["args"])), daemon=True)
        thread.start()
        return dict(job)

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return dict(job) if job else None

    def _run(self, job_id: str, pip_args: list[str]) -> None:
        try:
            cmd = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *pip_args]
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=1800, check=False)
            combined = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
            tail = "\n".join(combined.splitlines()[-12:])[-1600:]
            if proc.returncode != 0:
                raise RuntimeError(tail or f"pip exited with code {proc.returncode}")
            importlib.invalidate_caches()
            with self._lock:
                self._jobs[job_id].update(
                    state="ready",
                    output=tail or "Installed successfully.",
                    finishedAt=utc_now(),
                )
        except Exception as error:  # noqa: BLE001
            with self._lock:
                self._jobs[job_id].update(
                    state="error",
                    error=str(error)[:800] or "Installation failed.",
                    finishedAt=utc_now(),
                )


DEPENDENCY_INSTALLER = DependencyInstaller()


def _detect_missing_service(text: str) -> str:
    lowered = str(text or "").lower()
    if "no module named 'yt_dlp'" in lowered or "yt-dlp is required" in lowered:
        return "yt-dlp"
    if ("yt_dlp" in lowered or "yt-dlp" in lowered) and importlib.util.find_spec("yt_dlp") is None:
        return "yt-dlp"
    if any(hint in lowered for hint in ("ffmpeg is not installed", "ffmpeg is required", "ffmpeg was not found", "no module named 'imageio_ffmpeg'")):
        return "ffmpeg"
    if "ffmpeg" in lowered and find_ffmpeg() is None:
        return "ffmpeg"
    if "requirements-maps.txt" in lowered or "controlnet_aux" in lowered or "no module named 'torch'" in lowered:
        return "maps"
    return ""


def _atempo_chain(speed: float) -> list[str]:
    """Chain FFmpeg atempo filters (each step supports 0.5..2.0) to hit any 0.25..4.0 speed."""
    filters: list[str] = []
    remaining = speed
    while remaining > 2.0 + 1e-6:
        filters.append("atempo=2.0")
        remaining /= 2.0
    while remaining < 0.5 - 1e-6:
        filters.append("atempo=0.5")
        remaining /= 0.5
    if abs(remaining - 1.0) > 1e-4:
        filters.append(f"atempo={remaining:.4f}")
    return filters


def build_video_edit_ffmpeg_cmd(ffmpeg: str, source: Path, output: Path, options: dict[str, Any]) -> list[str]:
    """Build a native FFmpeg CLI command for non-destructive trim, crop, scale, FPS, rotate, speed, and mute."""
    trim_start = float(options.get("trimStart") or 0.0)
    trim_end_raw = options.get("trimEnd")
    trim_end = float(trim_end_raw) if trim_end_raw is not None and trim_end_raw != "" else None
    if trim_start < 0:
        trim_start = 0.0
    if trim_end is not None and trim_end <= trim_start + 0.02:
        raise ValueError("End trim time must be after start trim time.")

    vf: list[str] = []
    crop = options.get("crop")
    if isinstance(crop, dict):
        cx = max(0.0, min(0.98, float(crop.get("x") or 0.0)))
        cy = max(0.0, min(0.98, float(crop.get("y") or 0.0)))
        cw = max(0.02, min(1.0 - cx, float(crop.get("width") or 1.0)))
        ch = max(0.02, min(1.0 - cy, float(crop.get("height") or 1.0)))
        if cx > 0.002 or cy > 0.002 or cw < 0.998 or ch < 0.998:
            vf.append(
                f"crop=max(2\\,trunc(iw*{cw:.6f}/2)*2):max(2\\,trunc(ih*{ch:.6f}/2)*2):"
                f"trunc(iw*{cx:.6f}/2)*2:trunc(ih*{cy:.6f}/2)*2"
            )

    rotate = int(options.get("rotate") or 0) % 360
    if rotate == 90:
        vf.append("transpose=1")
    elif rotate == 180:
        vf.append("transpose=1,transpose=1")
    elif rotate == 270:
        vf.append("transpose=2")

    resolution = options.get("resolution")
    if isinstance(resolution, dict):
        rw = max(64, min(3840, (int(resolution.get("width") or 0) // 2) * 2))
        rh = max(64, min(3840, (int(resolution.get("height") or 0) // 2) * 2))
        if rw >= 64 and rh >= 64:
            vf.append(f"scale={rw}:{rh}")
    elif isinstance(resolution, str) and resolution and resolution != "original":
        presets = {"1080p": "1920:1080", "720p": "1280:720", "480p": "854:480"}
        if resolution in presets:
            vf.append(f"scale={presets[resolution]}:force_original_aspect_ratio=decrease:force_divisible_by=2")
        else:
            custom_match = re.fullmatch(r"(\d{2,4})[xX×](\d{2,4})", resolution.strip())
            if custom_match:
                rw = max(64, min(3840, (int(custom_match.group(1)) // 2) * 2))
                rh = max(64, min(3840, (int(custom_match.group(2)) // 2) * 2))
                vf.append(f"scale={rw}:{rh}")

    speed = float(options.get("speed") or 1.0)
    speed = max(0.25, min(4.0, speed))
    if abs(speed - 1.0) > 1e-3:
        vf.append(f"setpts=PTS/{speed:.4f}")

    fps_raw = options.get("fps")
    fps_val = float(fps_raw) if fps_raw not in (None, "", "original", 0) else None
    if fps_val is not None:
        fps_val = max(1.0, min(120.0, fps_val))
        vf.append(f"fps={fps_val:g}")

    # Guarantee even dimensions for yuv420p libx264 even if source has odd height/width
    vf.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")

    mute = bool(options.get("mute", False))
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y"]
    if trim_start > 0.0:
        command += ["-ss", f"{trim_start:.3f}"]
    command += ["-i", str(source)]
    if trim_end is not None:
        command += ["-t", f"{max(0.05, trim_end - trim_start):.3f}"]
    command += ["-map", "0:v:0"]
    if not mute:
        command += ["-map", "0:a?"]
    if vf:
        command += ["-vf", ",".join(vf)]
    command += [
        "-c:v", "libx264", "-preset", "fast", "-crf", "20",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    ]
    if mute:
        command.append("-an")
    else:
        af = _atempo_chain(speed) if abs(speed - 1.0) > 1e-3 else []
        if af:
            command += ["-af", ",".join(af)]
        command += ["-c:a", "aac", "-b:a", "192k"]
    command.append(str(output))
    return command


def probe_video_info(ffmpeg: str, path: Path) -> dict[str, Any]:
    """Read width, height, duration, and fps using OpenCV or FFmpeg banner output."""
    info: dict[str, Any] = {"width": 0, "height": 0, "duration": 0.0, "fps": None}
    try:
        import cv2
        cap = cv2.VideoCapture(str(path))
        try:
            if cap.isOpened():
                w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
                fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
                count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
                info["width"] = w
                info["height"] = h
                if 1 <= fps <= 240:
                    info["fps"] = round(fps, 3)
                if fps > 0 and count > 0:
                    info["duration"] = round(count / fps, 3)
        finally:
            cap.release()
    except ImportError:
        pass
    if info["width"] > 0 and info["height"] > 0 and info["duration"] > 0:
        return info
    try:
        res = subprocess.run([ffmpeg, "-hide_banner", "-i", str(path)], capture_output=True, text=True, timeout=20, check=False)
        text = (res.stderr or "") + "\n" + (res.stdout or "")
        dur_match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", text)
        if dur_match and not info["duration"]:
            hrs, mins, secs = int(dur_match.group(1)), int(dur_match.group(2)), float(dur_match.group(3))
            info["duration"] = round(hrs * 3600 + mins * 60 + secs, 3)
        dim_match = re.search(r"Video:.*?,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)", text)
        if dim_match and not info["width"]:
            info["width"] = int(dim_match.group(1))
            info["height"] = int(dim_match.group(2))
        fps_match = re.search(r"(\d+(?:\.\d+)?)\s*fps", text)
        if fps_match and info["fps"] is None:
            info["fps"] = round(float(fps_match.group(1)), 3)
    except OSError:
        pass
    return info


def default_data_dir() -> Path:
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "AI Canvas"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "AI Canvas"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "ai-canvas"


def default_projects_dir() -> Path:
    configured = os.environ.get("AI_CANVAS_PROJECTS_DIR")
    if configured:
        return Path(configured).expanduser()
    documents = Path.home() / "Documents"
    if sys.platform == "win32" or documents.is_dir():
        return documents / "AI Canvas Projects"
    return default_data_dir() / "projects"


PROVIDERS: dict[str, dict[str, Any]] = {
    "claude_cli": {
        "id": "claude_cli", "name": "Claude (your subscription)", "environmentVariable": "AI_CANVAS_CLAUDE_PATH",
        "defaultModel": "default", "models": claude_cli.MODELS, "local": True,
    },
    **{app_id: {"id": app_id, "name": f"{app['name']} (on this computer)", "environmentVariable": app["env"],
                "defaultModel": "default", "models": app["models"], "local": True}
       for app_id, app in local_cli.APPS.items() if app_id != "claude_cli"},
    "vidlab": {
        "id": "vidlab", "name": "VidLab", "environmentVariable": "VIDLAB_API_KEY",
        "defaultModel": "claude-opus-5.5",
        "models": [
            {"id": "claude-opus-5.5", "name": "Claude Opus 5.5", "note": "Best prompts"},
            {"id": "claude-fable-5.2", "name": "Claude Fable 5.2", "note": "Most capable"},
            {"id": "gemini-4-neon", "name": "Gemini 4 Neon", "note": "Fast"},
        ],
        "apiBase": "https://vidlab.ai/v1",
    },
    "gemini": {
        "id": "gemini", "name": "Google Gemini", "environmentVariable": "GEMINI_API_KEY",
        "defaultModel": "gemini-3.6-flash",
        "models": [
            {"id": "gemini-3.6-flash", "name": "Gemini 3.6 Flash", "note": "Balanced"},
            {"id": "gemini-3.1-pro-preview", "name": "Gemini 3.1 Pro Preview", "note": "Quality"},
            {"id": "gemini-3.5-flash-lite", "name": "Gemini 3.5 Flash-Lite", "note": "Economical"},
        ],
    },
    "openai": {
        "id": "openai",
        "name": "OpenAI",
        "environmentVariable": "OPENAI_API_KEY",
        "defaultModel": "gpt-5.6-terra",
        "models": [
            {"id": "gpt-5.6-terra", "name": "GPT-5.6 Terra", "note": "Balanced"},
            {"id": "gpt-5.6-sol", "name": "GPT-5.6 Sol", "note": "Highest quality"},
            {"id": "gpt-5.6-luna", "name": "GPT-5.6 Luna", "note": "Economical"},
        ],
    },
    "groq": {
        "id": "groq", "name": "Groq", "environmentVariable": "GROQ_API_KEY",
        "defaultModel": "qwen/qwen3.6-27b",
        "models": [{"id": "qwen/qwen3.6-27b", "name": "Qwen 3.6 27B", "note": "Fast vision"}],
        "apiBase": "https://api.groq.com/openai/v1",
    },
    "openrouter": {
        "id": "openrouter", "name": "OpenRouter", "environmentVariable": "OPENROUTER_API_KEY",
        "defaultModel": "google/gemini-3.8-flash",
        "models": [
            {"id": "google/gemini-3.8-flash", "name": "Gemini 3.8 Flash", "note": "Vision"},
            {"id": "openai/gpt-5.6-luna", "name": "GPT-5.6 Luna", "note": "Vision"},
        ],
        "apiBase": "https://openrouter.ai/api/v1",
    },
    "anthropic": {
        "id": "anthropic", "name": "Anthropic Claude", "environmentVariable": "ANTHROPIC_API_KEY",
        "defaultModel": "claude-opus-5-5",
        "models": [
            {"id": "claude-opus-5-5", "name": "Claude Opus 5.5", "note": "Best"},
            {"id": "claude-sonnet-5-5", "name": "Claude Sonnet 5.5", "note": "Balanced"},
            {"id": "claude-haiku-5-5", "name": "Claude Haiku 5.5", "note": "Economical"},
        ],
    },
    "xai": {
        "id": "xai", "name": "xAI Grok", "environmentVariable": "XAI_API_KEY",
        "defaultModel": "grok-4.7",
        "models": [{"id": "grok-4.7", "name": "Grok 4.7", "note": "Vision"}],
        "apiBase": "https://api.x.ai/v1",
    },
    "mistral": {
        "id": "mistral", "name": "Mistral", "environmentVariable": "MISTRAL_API_KEY",
        "defaultModel": "mistral-small-latest",
        "models": [{"id": "mistral-small-latest", "name": "Mistral Small", "note": "Vision"}],
        "apiBase": "https://api.mistral.ai/v1",
    },
    "custom": {
        "id": "custom", "name": "Custom API", "environmentVariable": "AI_CANVAS_CUSTOM_API_KEY",
        "defaultModel": "vision-model",
        "models": [{"id": "vision-model", "name": "Enter model ID below", "note": ""}],
        "apiBase": "http://127.0.0.1:1234/v1",
    },
}

IMAGE_PROVIDERS = {
    "huggingface": {"name": "Hugging Face", "environmentVariable": "HF_TOKEN"},
    "openai": {"name": "OpenAI GPT Image", "environmentVariable": "OPENAI_API_KEY"},
    "recraft": {"name": "Recraft", "environmentVariable": "RECRAFT_API_TOKEN"},
    "replicate": {"name": "Replicate", "environmentVariable": "REPLICATE_API_TOKEN"},
    "custom": {"name": "Custom image API", "environmentVariable": "AI_CANVAS_CUSTOM_IMAGE_API_KEY"},
}

VIDEO_PROVIDERS = {
    "huggingface": IMAGE_PROVIDERS["huggingface"],
    "replicate": IMAGE_PROVIDERS["replicate"],
    "custom_video": {"name": "Custom video API", "environmentVariable": "AI_CANVAS_CUSTOM_VIDEO_API_KEY"},
}


def image_provider_key(store: MemoryCredentialStore | JsonCredentialStore, provider_id: str) -> str:
    """Keys stay in the device credential store or process environment."""
    try:
        stored = store.get(provider_id)
    except OSError:
        stored = None
    provider = IMAGE_PROVIDERS.get(provider_id) or VIDEO_PROVIDERS[provider_id]
    return str(os.environ.get(provider["environmentVariable"]) or stored or "").strip()


def decode_image_reference(data_url: str) -> tuple[str, bytes]:
    match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", data_url)
    if not match:
        raise ValueError("References must be PNG, JPEG, or WebP images from this canvas.")
    raw = base64.b64decode(match.group(2), validate=True)
    if not raw or len(raw) > 10 * 1024 * 1024:
        raise ValueError("Each reference must be smaller than 10 MB.")
    return match.group(1), raw


def replicate_prediction(model: str, prompt: str, references: list[dict[str, Any]], api_key: str,
                         reference_field: str = "image") -> str:
    """Run any Replicate image/video model with its prompt and optional file field."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?::[A-Za-z0-9]{8,128})?", model):
        raise ValueError("Enter an official model as owner/model or a community model as owner/model:version.")
    if len(references) > 1:
        raise ValueError("Replicate accepts one guide image here. Select one image or use prompt only.")
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", reference_field):
        raise ValueError("Enter a valid reference input field name.")
    inputs = {"prompt": prompt}
    if references:
        _, raw = decode_image_reference(str(references[0]["imageDataUrl"]))
        if len(raw) > 1_000_000:
            raise ValueError("Replicate guide images must be under 1 MB. Use a smaller crop.")
        inputs[reference_field] = references[0]["imageDataUrl"]
    owner, name_and_version = model.split("/", 1)
    name, _, version = name_and_version.partition(":")
    endpoint = ("https://api.replicate.com/v1/predictions" if version
                else f"https://api.replicate.com/v1/models/{owner}/{name}/predictions")
    request_body = {"input": inputs, **({"version": version} if version else {})}
    request = urllib.request.Request(
        endpoint,
        data=json_bytes(request_body),
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json", "Prefer": "wait=60"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=75) as response:
            prediction = json.loads(response.read().decode("utf-8"))
        deadline = time.monotonic() + 600
        while prediction.get("status") in {"starting", "processing"} and time.monotonic() < deadline:
            poll_url = str((prediction.get("urls") or {}).get("get") or "")
            parsed = urllib.parse.urlparse(poll_url)
            if parsed.scheme != "https" or parsed.hostname != "api.replicate.com" or not re.fullmatch(r"/v1/predictions/[A-Za-z0-9_-]+", parsed.path):
                raise RuntimeError("Replicate returned an invalid prediction status URL.")
            time.sleep(2)
            poll = urllib.request.Request(poll_url, headers={"Authorization": f"Bearer {api_key}"})
            with urllib.request.urlopen(poll, timeout=45) as response:
                prediction = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"Replicate rejected the request ({error.code}). Check the model ID, input field, and API credits.") from error
    except urllib.error.URLError as error:
        raise provider_network_error("Replicate", error) from error
    if prediction.get("status") not in {"succeeded", "successful"}:
        raise RuntimeError(str(prediction.get("error") or "Replicate generation timed out or failed.")[:600])
    output = prediction.get("output")
    if isinstance(output, list):
        output = next((item for item in output if isinstance(item, (str, dict))), None)
    if isinstance(output, dict):
        output = output.get("url") or output.get("video") or output.get("image")
    if not isinstance(output, str) or not output.startswith("https://"):
        raise RuntimeError("The selected Replicate model did not return a downloadable media URL.")
    return output


def validate_generated_url(url: str, local_origin: str = "") -> None:
    parsed = urllib.parse.urlparse(url)
    base = urllib.parse.urlparse(local_origin) if local_origin else None
    if (base and base.hostname in {"localhost", "127.0.0.1", "::1"}
            and (parsed.scheme, parsed.hostname, parsed.port) == (base.scheme, base.hostname, base.port)):
        return
    ProjectRepository.validate_public_url(url)


def download_generated_media(url: str, kind: str, local_origin: str = "") -> tuple[bytes, str]:
    """Fetch provider output with the same public-URL and size rules as imports."""
    validate_generated_url(url, local_origin)
    limit = MAX_IMAGE_BYTES if kind == "image" else MAX_MODEL_BYTES if kind == "3d" else MAX_VIDEO_BYTES
    request = urllib.request.Request(url, headers={"User-Agent": "AI Canvas/0.4"})
    class CheckedRedirect(urllib.request.HTTPRedirectHandler):
        max_redirections = 4

        def redirect_request(self, request, fp, code, msg, headers, newurl):
            validate_generated_url(newurl, local_origin)  # every hop must stay public (no SSRF)
            return super().redirect_request(request, fp, code, msg, headers, newurl)
    try:
        with urllib.request.build_opener(CheckedRedirect()).open(request, timeout=180) as response:
            validate_generated_url(response.geturl(), local_origin)
            if int(response.headers.get("Content-Length") or 0) > limit:
                raise ValueError("Generated media exceeds the local size limit.")
            mime = response.headers.get_content_type().lower()
            raw = response.read(limit + 1)
    except urllib.error.URLError as error:
        raise provider_network_error("Generated media", error) from error
    if not raw or len(raw) > limit:
        raise ValueError("Generated media is empty or exceeds the local size limit.")
    if kind == "image":
        head = raw.lstrip()[:400].lower()
        if mime == "image/svg+xml" or urllib.parse.urlparse(url).path.lower().endswith(".svg") or (
            head.startswith((b"<svg", b"<?xml")) and b"<svg" in head
        ):
            return raw, "image/svg+xml"
        from PIL import Image
        try:
            output = io.BytesIO()
            with Image.open(io.BytesIO(raw)) as image:
                image.load()
                if image.width * image.height > 32_000_000:
                    raise ValueError("Generated image exceeds 32 megapixels.")
                image.convert("RGBA" if image.mode in {"RGBA", "LA", "P"} else "RGB").save(output, format="PNG")
            raw, mime = output.getvalue(), "image/png"
        except OSError as error:
            raise ValueError("The image provider returned an unreadable image.") from error
    elif kind == "3d":
        if not hub.is_glb(raw):
            raise ValueError("The 3D provider did not return a GLB model.")
        mime = "model/gltf-binary"
    elif not (mime.startswith("video/") or urllib.parse.urlparse(url).path.lower().endswith((".mp4", ".webm"))):
        raise ValueError("The video provider did not return an MP4 or WebM file.")
    elif not mime.startswith("video/"):
        mime = "video/webm" if urllib.parse.urlparse(url).path.lower().endswith(".webm") else "video/mp4"
    return raw, mime


def multipart_image_edit(prompt: str, model: str, references: list[dict[str, Any]]) -> tuple[str, bytes]:
    boundary = "ai-canvas-" + secrets.token_hex(16)
    parts: list[bytes] = []
    for name, value in (("model", model), ("prompt", prompt), ("quality", "high"), ("output_format", "png")):
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode())
    for index, reference in enumerate(references):
        mime, raw = decode_image_reference(str(reference["imageDataUrl"]))
        extension = "jpg" if mime == "jpeg" else mime
        parts.append((f"--{boundary}\r\nContent-Disposition: form-data; name=\"image[]\"; "
                      f"filename=\"reference-{index + 1}.{extension}\"\r\n"
                      f"Content-Type: image/{mime}\r\n\r\n").encode() + raw + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    return f"multipart/form-data; boundary={boundary}", b"".join(parts)


def call_image_provider(provider_id: str, prompt: str, references: list[dict[str, Any]], api_key: str,
                        model_override: str = "", reference_field: str = "image", api_base: str = "") -> tuple[str, bytes, str]:
    if provider_id == "replicate":
        model = model_override.strip()
        if not model:
            raise ValueError("Enter a Replicate image model ID (owner/model).")
        url = replicate_prediction(model, prompt, references, api_key, reference_field)
        raw, mime = download_generated_media(url, "image")
        return model, raw, mime
    if provider_id == "huggingface":
        if len(references) > 1:
            raise ValueError("Hugging Face free-credit generation accepts one selected image at a time. Select one image or use another provider.")
        try:
            from huggingface_hub import InferenceClient

            client = InferenceClient(provider="auto", api_key=api_key, timeout=240)
            if references:
                model = "black-forest-labs/FLUX.2-klein-4B"
                _, source = decode_image_reference(str(references[0]["imageDataUrl"]))
                image = client.image_to_image(source, prompt=prompt, model=model)
            else:
                model = "black-forest-labs/FLUX.1-schnell"
                image = client.text_to_image(prompt, model=model)
            output = io.BytesIO()
            image.save(output, format="PNG")
            raw = output.getvalue()
            if not raw or len(raw) > MAX_IMAGE_BYTES:
                raise RuntimeError("The generated image is empty or too large to save.")
            return model, raw, "image/png"
        except ImportError as error:
            raise RuntimeError("Hugging Face image generation needs the core dependencies. Run setup.py and restart AI Canvas.") from error
        except Exception as error:
            raise RuntimeError(str(error)[:600]) from error
    if provider_id == "openai":
        model = model_override.strip() or "gpt-image-2.5-sunburst"
        if references:
            content_type, body = multipart_image_edit(prompt, model, references)
            endpoint = "https://api.openai.com/v1/images/edits"
        else:
            content_type, body = "application/json", json_bytes({"model": model, "prompt": prompt, "quality": "high", "output_format": "png"})
            endpoint = "https://api.openai.com/v1/images/generations"
    elif provider_id == "custom":
        model = model_override.strip()
        if not model or len(model) > 200:
            raise ValueError("Enter the custom image model ID.")
        base = validate_custom_api_base(api_base)
        if references:
            content_type, body = multipart_image_edit(prompt, model, references)
            endpoint = base + "/images/edits"
        else:
            content_type, body = "application/json", json_bytes({"model": model, "prompt": prompt, "response_format": "b64_json"})
            endpoint = base + "/images/generations"
    elif provider_id == "recraft":
        if len(references) == 1:
            model = "recraftv4_1"
            request_body = {"model": model, "prompt": prompt, "strength": 0.5,
                            "image_url": references[0]["imageDataUrl"]}
            endpoint = "https://external.api.recraft.ai/v1/images/imageToImage"
        else:
            model = "recraftv4_styles" if references else "recraftv4_1"
            request_body = {"model": model, "prompt": prompt}
            if references:
                request_body["style_reference_urls"] = [item["imageDataUrl"] for item in references]
            endpoint = "https://external.api.recraft.ai/v1/images/generations"
        request_body.update({"response_format": "b64_json", "image_format": "png"})
        content_type, body = "application/json", json_bytes(request_body)
    else:
        raise ValueError("Unsupported image generator.")
    headers = {"Content-Type": content_type}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    request = urllib.request.Request(endpoint, data=body,
                                     headers=headers,
                                     method="POST")
    try:
        if provider_id == "custom":
            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, request, fp, code, msg, headers, newurl):
                    raise RuntimeError("The custom image API redirected the request. Enter its final base URL.")
            response_context = urllib.request.build_opener(NoRedirect()).open(request, timeout=240)
        else:
            response_context = urllib.request.urlopen(request, timeout=240)
        with response_context as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            message = detail.get("error", {}).get("message") or detail.get("message") or str(error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = str(error)
        raise RuntimeError(str(message)[:600]) from error
    except urllib.error.URLError as error:
        raise provider_network_error(IMAGE_PROVIDERS[provider_id]["name"], error) from error
    images = result.get("data") or []
    encoded = images[0].get("b64_json") if images and isinstance(images[0], dict) else None
    if not encoded and provider_id == "custom" and images and isinstance(images[0], dict) and images[0].get("url"):
        raw, mime = download_generated_media(str(images[0]["url"]), "image")
        return model, raw, mime
    if not encoded:
        raise RuntimeError("The generator returned no image data.")
    raw = base64.b64decode(encoded, validate=True)
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise RuntimeError("The generated image is empty or too large to save.")
    return model, raw, "image/png"


def call_video_provider(provider_id: str, prompt: str, references: list[dict[str, Any]], api_key: str,
                        model_override: str = "", reference_field: str = "image", api_base: str = "") -> tuple[str, bytes, str]:
    if len(references) > 1:
        raise ValueError("Video generation uses one guide image. Select one image or use prompt only.")
    if provider_id == "custom_video":
        endpoint = validate_custom_api_base(api_base)
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", reference_field):
            raise ValueError("Enter a valid guide image input name.")
        payload: dict[str, Any] = {"prompt": prompt}
        if model_override.strip():
            payload["model"] = model_override.strip()
        if references:
            payload[reference_field] = references[0]["imageDataUrl"]
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, request, fp, code, msg, headers, newurl):
                raise RuntimeError("The custom video API redirected the request. Enter its final URL.")
        opener = urllib.request.build_opener(NoRedirect())
        try:
            request = urllib.request.Request(endpoint, data=json_bytes(payload), headers=headers, method="POST")
            with opener.open(request, timeout=120) as response:
                mime = response.headers.get_content_type().lower()
                if mime.startswith("video/"):
                    raw = response.read(MAX_VIDEO_BYTES + 1)
                    if not raw or len(raw) > MAX_VIDEO_BYTES:
                        raise ValueError("Generated video is empty or exceeds 240 MB.")
                    return model_override.strip() or "custom", raw, mime
                result = json.loads(response.read(2 * 1024 * 1024).decode("utf-8"))
            deadline = time.monotonic() + 600
            while result.get("status") in {"queued", "pending", "processing", "running", "in_progress"} and time.monotonic() < deadline:
                status_url = str(result.get("status_url") or (result.get("urls") or {}).get("get") or "")
                initial = urllib.parse.urlparse(endpoint)
                status = urllib.parse.urlparse(status_url)
                if not status_url or (status.scheme, status.hostname, status.port) != (initial.scheme, initial.hostname, initial.port):
                    raise RuntimeError("The custom video API returned a status URL outside its configured origin.")
                time.sleep(2)
                with opener.open(urllib.request.Request(status_url, headers=headers), timeout=45) as response:
                    result = json.loads(response.read(2 * 1024 * 1024).decode("utf-8"))
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Custom video API request failed ({error.code}). Check the URL, key, and model.") from error
        except urllib.error.URLError as error:
            raise provider_network_error("Custom video API", error) from error
        if result.get("status") in {"failed", "canceled", "cancelled"}:
            raise RuntimeError(str(result.get("error") or "Video generation failed.")[:600])
        if result.get("status") in {"queued", "pending", "processing", "running", "in_progress"}:
            raise RuntimeError("Video generation did not finish within 10 minutes.")
        encoded = result.get("video_base64")
        if isinstance(encoded, str):
            raw = base64.b64decode(encoded, validate=True)
            if not raw or len(raw) > MAX_VIDEO_BYTES:
                raise ValueError("Generated video is empty or exceeds 240 MB.")
            return model_override.strip() or "custom", raw, "video/mp4"
        output = result.get("video_url") or result.get("output_url") or result.get("url") or result.get("output")
        if not output and isinstance(result.get("data"), list) and result["data"]:
            output = result["data"][0]
        if isinstance(output, list):
            output = output[0] if output else None
        if isinstance(output, dict):
            output = output.get("url") or output.get("video_url")
        if not isinstance(output, str):
            raise RuntimeError("The custom video API returned no video URL or base64 data.")
        raw, mime = download_generated_media(output, "video", endpoint)
        return model_override.strip() or "custom", raw, mime
    if provider_id == "replicate":
        model = model_override.strip()
        if not model:
            raise ValueError("Enter a Replicate video model ID (owner/model).")
        url = replicate_prediction(model, prompt, references, api_key, reference_field)
        raw, mime = download_generated_media(url, "video")
        return model, raw, mime
    if provider_id != "huggingface":
        raise ValueError("Choose a video API provider.")
    try:
        from huggingface_hub import InferenceClient
        client = InferenceClient(provider="auto", api_key=api_key, timeout=600)
        model = model_override.strip() or ("Wan-AI/Wan2.2-I2V-A14B" if references else "Wan-AI/Wan2.1-T2V-1.3B")
        if references:
            _, source = decode_image_reference(str(references[0]["imageDataUrl"]))
            raw = client.image_to_video(source, prompt=prompt, model=model)
        else:
            raw = client.text_to_video(prompt, model=model)
    except ImportError as error:
        raise RuntimeError("Run setup.py to install the core Hugging Face client.") from error
    except Exception as error:
        raise RuntimeError(str(error)[:600]) from error
    if not isinstance(raw, bytes) or not raw or len(raw) > MAX_VIDEO_BYTES:
        raise RuntimeError("The video provider returned an empty or oversized file.")
    return model, raw, "video/mp4"


def is_loopback_url(value: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(str(value or "").strip())
        return parsed.scheme in {"http", "https"} and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    except ValueError:
        return False


def call_custom_image_api(
    endpoint_url: str,
    prompt: str,
    references: list[dict[str, Any]],
    api_key: str,
    model_override: str = "",
    protocol: str = "openai",
    reference_field: str = "image",
) -> tuple[str, bytes, str]:
    base = validate_custom_api_base(endpoint_url)
    model = model_override.strip() or "custom-image"
    if protocol == "generic_json":
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", reference_field):
            reference_field = "image"
        payload: dict[str, Any] = {"prompt": prompt, "model": model}
        if len(references) == 1:
            payload[reference_field] = references[0]["imageDataUrl"]
        elif references:
            payload["references"] = [r["imageDataUrl"] for r in references]
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, request, fp, code, msg, headers, newurl):
                raise RuntimeError("The custom image API redirected the request. Enter its final URL.")
        req = urllib.request.Request(base, data=json_bytes(payload), headers=headers, method="POST")
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=240) as resp:
            ctype = resp.headers.get_content_type().lower()
            if ctype.startswith("image/"):
                raw = resp.read(MAX_IMAGE_BYTES + 1)
                if not raw or len(raw) > MAX_IMAGE_BYTES:
                    raise ValueError("Generated image is empty or exceeds size limit.")
                return model, raw, ctype
            result = json.loads(resp.read(8 * 1024 * 1024).decode("utf-8"))
        data_list = result.get("data") if isinstance(result.get("data"), list) else []
        encoded = result.get("b64_json") or result.get("image_base64") or (data_list[0].get("b64_json") if data_list and isinstance(data_list[0], dict) else None)
        if isinstance(encoded, str) and encoded:
            return model, base64.b64decode(encoded, validate=True), "image/png"
        out_url = result.get("image_url") or result.get("url") or result.get("output") or (data_list[0].get("url") if data_list and isinstance(data_list[0], dict) else None)
        if isinstance(out_url, str) and out_url:
            raw, mime = download_generated_media(out_url, "image", base)
            return model, raw, mime
        raise RuntimeError("The custom image API did not return an image URL or base64 payload.")
    return call_image_provider("custom", prompt, references, api_key, model, reference_field, base)


def validate_custom_api_base(value: str) -> str:
    parsed = urllib.parse.urlparse(value.strip())
    if not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Enter an API base URL without credentials, query, or fragment.")
    if parsed.scheme == "https":
        return value.rstrip("/")
    if parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
        return value.rstrip("/")
    raise ValueError("Custom API URLs must use HTTPS, or HTTP on this device only.")


_SECRET_PATTERNS = re.compile(
    r"(sk-[A-Za-z0-9_\-]{16,}|AIza[0-9A-Za-z_\-]{20,}|hf_[A-Za-z0-9]{20,}|r8_[A-Za-z0-9]{20,}"
    r"|(?i:bearer)\s+[A-Za-z0-9._~+/\-]{16,}|(?i:key|token|secret)=[A-Za-z0-9._~+/\-]{12,})")


def redact_secrets(text: str) -> str:
    """Strip anything that looks like an API key from text bound for the browser or a log."""
    return _SECRET_PATTERNS.sub("[redacted]", text)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


UI_SETTING_KEY = re.compile(r"^(aiCanvas|ai-canvas-)[A-Za-z0-9:_.-]{1,100}$")
UI_SETTINGS_LIMIT = 40_000_000  # settings plus each project's takes and chat


def merge_ui_settings(current: dict[str, str], changes: Any) -> dict[str, str]:
    """Apply {key: value | None} from the browser. Only AI Canvas keys, strings, bounded size."""
    if not isinstance(changes, dict):
        raise ValueError("Settings must be an object.")
    merged = dict(current)
    for key, value in changes.items():
        if not isinstance(key, str) or not UI_SETTING_KEY.match(key):
            continue
        if value is None:
            merged.pop(key, None)
        elif isinstance(value, str):
            merged[key] = value
    if sum(len(key) + len(value) for key, value in merged.items()) > UI_SETTINGS_LIMIT:
        raise ValueError("Settings are too large to save.")
    return merged


class MemoryCredentialStore:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}
        self.ui: dict[str, str] = {}
        self.preferences: dict[str, Any] = {}

    def get(self, provider_id: str) -> str | None:
        return self.values.get(provider_id)

    def set(self, provider_id: str, secret: str) -> None:
        self.values[provider_id] = secret

    def delete(self, provider_id: str) -> None:
        self.values.pop(provider_id, None)

    def get_preferences(self) -> dict[str, Any]:
        return {
            "customApiBase": str(self.preferences.get("customApiBase") or PROVIDERS["custom"]["apiBase"]),
            "customSkillFolders": list(self.preferences.get("customSkillFolders", [])),
            "customApis": list(self.preferences.get("customApis", [])),
        }

    def set_preferences(self, preferences: dict[str, Any]) -> dict[str, Any]:
        if "customApiBase" in preferences:
            self.preferences["customApiBase"] = validate_custom_api_base(str(preferences["customApiBase"]))
        if "customApis" in preferences:
            items = preferences.get("customApis")
            if isinstance(items, list):
                self.preferences["customApis"] = items[:30]
        if "customSkillFolders" in preferences:
            values = preferences.get("customSkillFolders")
            if not isinstance(values, list):
                raise ValueError("Custom skill folders must be a list.")
            cleaned: list[str] = []
            seen: set[str] = set()
            for value in values:
                if not isinstance(value, str):
                    continue
                folder = value.strip()
                if not folder:
                    continue
                key = os.path.normcase(str(Path(folder).expanduser()))
                if key in seen:
                    continue
                seen.add(key)
                cleaned.append(folder)
            self.preferences["customSkillFolders"] = cleaned[:20]
        return self.get_preferences()


class JsonCredentialStore:
    """JSON preferences with provider secrets held by the OS credential store."""

    def __init__(self, settings_file: Path) -> None:
        self.path = settings_file.resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def read(self) -> dict[str, Any]:
        if not self.path.exists():
            return {"schemaVersion": 1, "providers": {}}
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise OSError(f"Could not read AI Canvas settings: {error}") from error
        if not isinstance(data, dict) or not isinstance(data.get("providers", {}), dict):
            raise OSError("AI Canvas settings file has an invalid format.")
        return data

    def write(self, data: dict[str, Any]) -> None:
        data["schemaVersion"] = 1
        data["updatedAt"] = utc_now()
        temporary = self.path.with_suffix(self.path.suffix + ".tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(self.path)

    def get(self, provider_id: str) -> str | None:
        try:
            import keyring
            secret = keyring.get_password("AI Canvas", provider_id)
            legacy = self.read().get("providers", {}).get(provider_id, {})
            if isinstance(legacy, dict) and legacy.get("apiKey"):
                if not secret:
                    secret = str(legacy["apiKey"])
                    keyring.set_password("AI Canvas", provider_id, secret)
                data = self.read()
                data["providers"].pop(provider_id, None)
                self.write(data)
            return secret or None
        except Exception as error:
            raise OSError(f"Device credential store unavailable: {error}") from error

    def set(self, provider_id: str, secret: str) -> None:
        try:
            import keyring
            keyring.set_password("AI Canvas", provider_id, secret)
            data = self.read()
            data.setdefault("providers", {}).pop(provider_id, None)
            self.write(data)
        except Exception as error:
            raise OSError(f"Could not save key in the device credential store: {error}") from error

    def delete(self, provider_id: str) -> None:
        try:
            import keyring
            if keyring.get_password("AI Canvas", provider_id):
                keyring.delete_password("AI Canvas", provider_id)
            data = self.read()
            data.setdefault("providers", {}).pop(provider_id, None)
            self.write(data)
        except Exception as error:
            raise OSError(f"Could not remove key from the device credential store: {error}") from error

    def get_preferences(self) -> dict[str, Any]:
        preferences = self.read().get("preferences", {})
        return {
            "copyPromptOnExport": bool(preferences.get("copyPromptOnExport", True)),
            "openFolderOnExport": bool(preferences.get("openFolderOnExport", True)),
            "highestQualityMedia": True,
            "lastActiveProjectId": str(preferences.get("lastActiveProjectId") or "") or None,
            "providerId": str(preferences.get("providerId") or "gemini"),
            "customApiBase": str(preferences.get("customApiBase") or PROVIDERS["custom"]["apiBase"]),
            "openProjectIds": [str(value) for value in preferences.get("openProjectIds", []) if isinstance(value, str)],
            "customSkillFolders": [
                str(value).strip()
                for value in preferences.get("customSkillFolders", [])
                if isinstance(value, str) and str(value).strip()
            ][:20],
            "customApis": [
                dict(item)
                for item in preferences.get("customApis", [])
                if isinstance(item, dict) and item.get("id") and item.get("apiBase")
            ][:30],
            "ui": self.read_ui(preferences),
        }

    @property
    def ui_path(self) -> Path:
        return self.path.with_name("ui-state.json")

    def read_ui(self, preferences: dict[str, Any] | None = None) -> dict[str, str]:
        try:
            if self.ui_path.exists():
                value = json.loads(self.ui_path.read_text(encoding="utf-8"))
                return {key: item for key, item in value.items() if isinstance(item, str)} if isinstance(value, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}
        legacy = (preferences if preferences is not None else self.read().get("preferences", {})).get("ui") or {}
        return {key: item for key, item in legacy.items() if isinstance(item, str)}

    def write_ui(self, values: dict[str, str]) -> None:
        temporary = self.ui_path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")
        temporary.replace(self.ui_path)

    def set_preferences(self, preferences: dict[str, Any]) -> dict[str, Any]:
        data = self.read()
        current = data.setdefault("preferences", {})
        for key in ("copyPromptOnExport", "openFolderOnExport", "highestQualityMedia"):
            if key in preferences:
                current[key] = bool(preferences[key])
        if "lastActiveProjectId" in preferences:
            value = preferences.get("lastActiveProjectId")
            current["lastActiveProjectId"] = str(value) if value else None
        if "providerId" in preferences:
            provider_id = str(preferences["providerId"])
            if provider_id not in PROVIDERS:
                raise ValueError("Unsupported provider.")
            current["providerId"] = provider_id
        if "customApiBase" in preferences:
            current["customApiBase"] = validate_custom_api_base(str(preferences["customApiBase"]))
        if "openProjectIds" in preferences:
            values = preferences.get("openProjectIds")
            if not isinstance(values, list):
                raise ValueError("Open project ids must be a list.")
            current["openProjectIds"] = [str(value) for value in values if isinstance(value, str)][:50]
        if "customSkillFolders" in preferences:
            values = preferences.get("customSkillFolders")
            if not isinstance(values, list):
                raise ValueError("Custom skill folders must be a list.")
            cleaned: list[str] = []
            seen: set[str] = set()
            for value in values:
                if not isinstance(value, str):
                    continue
                folder = value.strip()
                if not folder:
                    continue
                key = os.path.normcase(str(Path(folder).expanduser()))
                if key in seen:
                    continue
                seen.add(key)
                cleaned.append(folder)
            current["customSkillFolders"] = cleaned[:20]
        if "customApis" in preferences:
            items = preferences.get("customApis")
            if not isinstance(items, list):
                raise ValueError("Custom APIs must be a list.")
            cleaned_apis: list[dict[str, Any]] = []
            for item in items[:30]:
                if not isinstance(item, dict):
                    continue
                cid = str(item.get("id") or "").strip()
                if not re.fullmatch(r"custom-[a-f0-9]{4,20}", cid):
                    continue
                kind = str(item.get("kind") or "").strip().lower()
                if kind not in {"writer", "image", "video"}:
                    continue
                name = re.sub(r"\s+", " ", str(item.get("name") or "")).strip()[:60] or "Custom API"
                api_base = validate_custom_api_base(str(item.get("apiBase") or ""))
                model = str(item.get("model") or "").strip()[:160]
                protocol = str(item.get("protocol") or "openai").strip().lower()
                if protocol not in {"openai", "generic_json"}:
                    protocol = "openai"
                ref_field = str(item.get("referenceField") or "image").strip()[:40] or "image"
                cleaned_apis.append({
                    "id": cid, "kind": kind, "name": name, "apiBase": api_base,
                    "model": model, "protocol": protocol, "referenceField": ref_field,
                })
            current["customApis"] = cleaned_apis
        if "ui" in preferences:
            self.write_ui(merge_ui_settings(self.read_ui(current), preferences["ui"]))
            current.pop("ui", None)
        self.write(data)
        return self.get_preferences()


# ---- per-project data files (chats.json, runs.json, graph.json): the project folder owns them
PROJECT_DATA_FILES = {"chats": "chats.json", "runs": "runs.json", "graph": "graph.json"}
PROJECT_DATA_LIMIT = 8 * 1024 * 1024
PROJECT_DATA_LOCK = threading.RLock()


def _ui_values(store: Any) -> dict[str, str]:
    if isinstance(store, JsonCredentialStore):
        return store.read_ui()
    return dict(getattr(store, "ui", {}) or {})


def _ui_drop(store: Any, keys: list[str]) -> None:
    values = _ui_values(store)
    remaining = {key: value for key, value in values.items() if key not in keys}
    if len(remaining) == len(values):
        return
    if isinstance(store, JsonCredentialStore):
        store.write_ui(remaining)
    elif hasattr(store, "ui"):
        store.ui = remaining


def _ui_json(values: dict[str, str], key: str) -> Any:
    raw = values.get(key)
    if not isinstance(raw, str):
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def _legacy_project_data(store: Any, project_id: str, kind: str) -> tuple[dict[str, Any] | None, list[str]]:
    """Old browser-side copies of a project's data from ui-state.json, as the new file's content."""
    values = _ui_values(store)
    if kind == "chats":
        keys = [f"aiCanvasChats:{project_id}", f"aiCanvasChat:{project_id}"]
        current, legacy = _ui_json(values, keys[0]), _ui_json(values, keys[1])
        found = [key for key in keys if key in values]
        if isinstance(current, dict) and isinstance(current.get("threads"), list) and current["threads"]:
            return current, found
        if isinstance(legacy, dict) and (legacy.get("messages") or legacy.get("session")):
            messages = [m for m in legacy.get("messages") or [] if isinstance(m, dict)]
            first = next((str(m.get("text") or "") for m in messages if m.get("role") == "user"), "")
            now = int(time.time() * 1000)
            thread_id = f"thread-{secrets.token_hex(6)}"
            thread = {"id": thread_id, "title": first[:48].strip() or "Previous chat",
                      "session": legacy.get("session") or None, "refs": legacy.get("refs") or "",
                      "messages": messages, "createdAt": now, "updatedAt": now}
            return {"activeId": thread_id, "threads": [thread]}, found
        return None, found
    if kind == "runs":
        key = f"aiCanvasTakes:{project_id}"
        value = _ui_json(values, key)
        if isinstance(value, list):
            return {"runs": value}, [key]
        if isinstance(value, dict):
            return value, [key]
        return None, [key] if key in values else []
    key = f"aiCanvasNodes:{project_id}"
    value = _ui_json(values, key)
    if isinstance(value, dict):
        return value, [key]
    return None, [key] if key in values else []


def write_project_data(folder: Path, kind: str, data: dict[str, Any]) -> None:
    payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
    if len(payload) > PROJECT_DATA_LIMIT:
        raise ValueError("This project's data is too large to save (limit 8 MB).")
    target = folder / PROJECT_DATA_FILES[kind]
    temporary = folder / f".{target.name}.{secrets.token_hex(4)}.tmp"
    try:
        temporary.write_bytes(payload)
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def read_project_data(projects: "ProjectRepository", store: Any, project_id: str, kind: str) -> dict[str, Any]:
    folder = projects.folder(project_id)
    path = folder / PROJECT_DATA_FILES[kind]
    with PROJECT_DATA_LOCK:
        if path.is_file():
            try:
                value = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                return {}
            return value if isinstance(value, dict) else {}
        data, keys = _legacy_project_data(store, project_id, kind)
        if data is not None:
            write_project_data(folder, kind, data)
        if keys:
            _ui_drop(store, keys)
        return data or {}


# ---- runs ledger: the server records every generation in runs.json as it happens
RUN_ID = re.compile(r"[A-Za-z0-9_-]{4,80}")
RUNS_MAX = 300
RUN_PARAM_KEYS = ("aspectRatio", "duration", "resolution", "generateAudio", "seed", "n", "quality", "imageMode", "negativePrompt")


def clean_run_id(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return f"run-{secrets.token_hex(8)}"
    if not RUN_ID.fullmatch(text):
        raise ValueError("Invalid run id.")
    return text


def clean_run_refs(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item)[:80] for item in value if isinstance(item, str) and item][:16]


def run_params(options: dict[str, Any]) -> dict[str, Any]:
    return {key: options[key] for key in RUN_PARAM_KEYS if options.get(key) not in (None, "")}


def _read_runs(folder: Path) -> list[dict[str, Any]]:
    try:
        value = json.loads((folder / PROJECT_DATA_FILES["runs"]).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    runs = value.get("runs") if isinstance(value, dict) else None
    return [run for run in runs if isinstance(run, dict)] if isinstance(runs, list) else []


def run_record_start(folder: Path, record: dict[str, Any]) -> None:
    """Append (newest first) a running record; keeps the newest RUNS_MAX."""
    try:
        with PROJECT_DATA_LOCK:
            runs = [run for run in _read_runs(folder) if run.get("id") != record["id"]]
            write_project_data(folder, "runs", {"runs": ([record] + runs)[:RUNS_MAX]})
    except (OSError, ValueError):
        pass


def run_record_finish(folder: Path, run_id: str, **fields: Any) -> None:
    try:
        with PROJECT_DATA_LOCK:
            runs = _read_runs(folder)
            for run in runs:
                if run.get("id") == run_id:
                    run.update(fields)
                    break
            else:
                return
            write_project_data(folder, "runs", {"runs": runs[:RUNS_MAX]})
    except (OSError, ValueError):
        pass


def run_record_merge(folder: Path, incoming: dict[str, Any]) -> dict[str, Any]:
    """Backward-compatible client write: server records win, unknown ones are kept."""
    existing = _read_runs(folder)
    known = {run.get("id") for run in existing}
    extra = [run for run in incoming.get("runs") or [] if isinstance(run, dict) and run.get("id") not in known]
    return {"runs": (existing + extra)[:RUNS_MAX]}


class ProjectRepository:
    PROJECT_ID = re.compile(r"^[a-z0-9][a-z0-9-]{2,80}$")
    WINDOWS_RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.library = MediaLibrary(self.root)

    # ---- media references: "lib/<sha256>.<ext>" (library) or legacy "assets/<file>" / "media/<file>"
    @staticmethod
    def migration_map(folder: Path) -> dict[str, str]:
        try:
            return json.loads((folder / ".library-map.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}

    def canonical_ref(self, folder: Path, relative: str) -> str:
        """Follow the migration map so stale windows and old templates keep working."""
        relative = str(relative or "")
        if relative and not is_library_ref(relative):
            mapped = self.migration_map(folder).get(relative)
            if mapped and is_library_ref(mapped):
                return mapped
        return relative

    def resolve_ref(self, folder: Path, relative: str) -> Path | None:
        relative = self.canonical_ref(folder, relative)
        if is_library_ref(relative):
            path = self.library.path(Path(relative).parts[1])
            return path if path.is_file() else None
        parts = Path(relative).parts
        if len(parts) != 2 or parts[0] not in {"assets", "media"}:
            return None
        path = (folder / parts[0] / parts[1]).resolve()
        if path.parent != (folder / parts[0]).resolve() or not path.is_file():
            return None
        return path

    @staticmethod
    def ref_url(project_id: str, relative: str) -> str:
        bucket, name = Path(relative).parts
        return f"/api/projects/{project_id}/{bucket}/{urllib.parse.quote(name)}"

    @staticmethod
    def _project_asset_filename(name: str, digest: str, extension: str) -> str:
        ext = extension.strip().lower()
        if ext and not ext.startswith("."):
            ext = f".{ext}"
        ext = ext or ".bin"
        raw_stem = Path(name).stem if name else "media"
        stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", raw_stem).strip("-_")[:40] or "media"
        return f"{stem}-{digest[:12]}{ext}"

    @staticmethod
    def _sha256_file(path: Path) -> str:
        hasher = hashlib.sha256()
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                hasher.update(chunk)
        return hasher.hexdigest()

    @classmethod
    def _find_duplicate_asset(cls, assets_dir: Path, digest: str, ext: str, expected_size: int | None = None) -> Path | None:
        if not assets_dir.is_dir():
            return None
        short = digest[:12]
        suffix = f"-{short}{ext}"
        exact = f"{short}{ext}"
        for candidate in assets_dir.iterdir():
            if not candidate.is_file() or candidate.name.startswith("."):
                continue
            if not (candidate.name.endswith(suffix) or candidate.name == exact):
                continue
            try:
                if expected_size is not None and candidate.stat().st_size != expected_size:
                    continue
                if cls._sha256_file(candidate) == digest:
                    return candidate
            except OSError:
                continue
        return None

    def store_bytes(self, folder: Path, data: bytes, extension: str, name: str = "") -> str:
        assets_dir = folder / "assets"
        assets_dir.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(data).hexdigest()
        ext = extension.strip().lower()
        if ext and not ext.startswith("."):
            ext = f".{ext}"
        ext = ext or ".bin"
        existing = self._find_duplicate_asset(assets_dir, digest, ext, len(data))
        if existing is not None:
            relative = f"assets/{existing.name}"
        else:
            filename = self._project_asset_filename(name, digest, ext)
            target = assets_dir / filename
            temporary = assets_dir / f".{filename}.{secrets.token_hex(4)}.tmp"
            temporary.write_bytes(data)
            temporary.replace(target)
            relative = f"assets/{filename}"
        if name:
            self.remember_assets(folder, {relative: name})
        return relative

    def store_file(self, folder: Path, source: Path, name: str = "", remove_source: bool = True) -> str:
        assets_dir = folder / "assets"
        assets_dir.mkdir(parents=True, exist_ok=True)
        digest = self._sha256_file(source)
        ext = (source.suffix or "").strip().lower() or ".bin"
        size = source.stat().st_size
        existing = self._find_duplicate_asset(assets_dir, digest, ext, size)
        if existing is not None:
            if remove_source:
                source.unlink(missing_ok=True)
            relative = f"assets/{existing.name}"
        else:
            filename = self._project_asset_filename(name or source.name, digest, ext)
            target = assets_dir / filename
            temporary = assets_dir / f".{filename}.{secrets.token_hex(4)}.tmp"
            shutil.copy2(source, temporary)
            temporary.replace(target)
            if remove_source:
                source.unlink(missing_ok=True)
            relative = f"assets/{filename}"
        if name:
            self.remember_assets(folder, {relative: name})
        return relative

    @staticmethod
    def slug(value: str) -> str:
        slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")[:48]
        return slug or "untitled-project"

    @classmethod
    def clean_name(cls, value: str) -> str:
        name = re.sub(r"\s+", " ", value).strip()
        name = re.sub(r'[<>:"/\\|?*]', "-", name).strip(" .")[:80] or "Untitled project"
        if name.lower() in cls.WINDOWS_RESERVED:
            name = f"{name} project"
        return name

    def available_folder(self, name: str, current: Path | None = None) -> Path:
        base = self.clean_name(name)
        candidate = (self.root / base).resolve()
        index = 2
        while candidate.exists() and (current is None or candidate != current.resolve()):
            candidate = (self.root / f"{base} {index}").resolve()
            index += 1
        if self.root not in candidate.parents:
            raise ValueError("Project path escapes the project root.")
        return candidate

    def folder(self, project_id: str) -> Path:
        if not self.PROJECT_ID.fullmatch(project_id):
            raise ValueError("Invalid project id.")
        legacy = (self.root / project_id).resolve()
        if legacy.exists() and (legacy / "project.json").exists():
            return legacy
        for record_file in self.root.glob("*/project.json"):
            try:
                record = json.loads(record_file.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if record.get("id") == project_id:
                return record_file.parent.resolve()
        raise FileNotFoundError("Project not found.")

    def create(self, name: str) -> dict[str, Any]:
        folder = self.available_folder(name)
        clean_name = folder.name
        project_id = f"project-{secrets.token_hex(6)}"
        folder.mkdir(parents=True)
        (folder / "assets").mkdir()
        (folder / "exports").mkdir()
        record = {
            "schemaVersion": 1,
            "id": project_id,
            "name": clean_name,
            "createdAt": utc_now(),
            "updatedAt": utc_now(),
            "snapshot": None,
        }
        self.write_record(folder, record)
        return self.summary(record, folder)

    @staticmethod
    def write_record(folder: Path, record: dict[str, Any]) -> None:
        temporary = folder / "project.json.tmp"
        temporary.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(folder / "project.json")

    @staticmethod
    def remember_assets(folder: Path, names: dict[str, str]) -> None:
        with ASSET_INDEX_LOCK:  # parallel generations write the same index
            ProjectRepository._remember_assets_locked(folder, names)

    @staticmethod
    def _remember_assets_locked(folder: Path, names: dict[str, str]) -> None:
        index_file = folder / "assets.json"
        try:
            index = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
        except (OSError, json.JSONDecodeError):
            index = {}
        index.update({key: value for key, value in names.items() if key and value})
        temporary = folder / "assets.json.tmp"
        temporary.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(index_file)

    @staticmethod
    def summary(record: dict[str, Any], folder: Path) -> dict[str, Any]:
        snapshot = record.get("snapshot") or {}
        return {
            "id": record["id"],
            "name": record["name"],
            "createdAt": record.get("createdAt"),
            "updatedAt": record.get("updatedAt"),
            "assetCount": len(snapshot.get("assets") or []),
            "folder": str(folder),
            "revision": int(record.get("snapshotRevision") or 0),
        }

    def list(self) -> list[dict[str, Any]]:
        projects = []
        for file in self.root.glob("*/project.json"):
            try:
                record = json.loads(file.read_text(encoding="utf-8"))
                projects.append(self.summary(record, file.parent))
            except (OSError, json.JSONDecodeError, KeyError):
                continue
        return sorted(projects, key=lambda item: item.get("updatedAt") or "", reverse=True)

    @staticmethod
    def parse_data_url(value: str) -> tuple[str, bytes]:
        match = re.fullmatch(r"data:([^;,]+);base64,(.+)", value, re.DOTALL)
        if not match:
            raise ValueError("Only base64 media data URLs can be saved in a project.")
        return match.group(1), base64.b64decode(match.group(2), validate=True)

    @staticmethod
    def keep_history(folder: Path, record_file: Path, revision: int) -> None:
        """Keep recent project.json versions so an accidental overwrite can be undone."""
        history = folder / ".history"
        history.mkdir(exist_ok=True)
        shutil.copy2(record_file, history / f"project-{revision or int(time.time() * 1000)}.json")
        versions = sorted(history.glob("project-*.json"), key=lambda path: path.stat().st_mtime)
        for old in versions[:-PROJECT_HISTORY_LIMIT]:
            old.unlink(missing_ok=True)

    def save(self, project_id: str, snapshot: dict[str, Any], snapshot_revision: int | None = None,
             base_revision: int | None = None, force: bool = False) -> dict[str, Any]:
        with PROJECT_SAVE_LOCK:
            return self._save_locked(project_id, snapshot, snapshot_revision, base_revision, force)

    def _save_locked(self, project_id: str, snapshot: dict[str, Any], snapshot_revision: int | None,
                     base_revision: int | None, force: bool) -> dict[str, Any]:
        folder = self.folder(project_id)
        record_file = folder / "project.json"
        if not record_file.exists():
            raise FileNotFoundError("Project not found.")
        record = json.loads(record_file.read_text(encoding="utf-8"))
        saved_revision = int(record.get("snapshotRevision") or 0)
        if base_revision is not None and not force and saved_revision and base_revision != saved_revision:
            raise SaveConflict(saved_revision)
        if base_revision is None and snapshot_revision is not None and snapshot_revision < saved_revision:
            return self.summary(record, folder)
        if record.get("snapshot"):
            self.keep_history(folder, record_file, saved_revision)
        stored_snapshot = json.loads(json.dumps(snapshot))
        for asset in stored_snapshot.get("assets") or []:
            asset.pop("scrubProxySrc", None)
            asset.pop("modelSrc", None)
            for key in ("sourceFile", "modelFile"):
                if asset.get(key):
                    asset[key] = self.canonical_ref(folder, str(asset[key]))
            source = str(asset.get("src") or "")
            if not source.startswith("data:"):
                if asset.get("sourceFile") and self.resolve_ref(folder, str(asset["sourceFile"])):
                    asset.pop("src", None)
                continue
            existing = str(asset.get("sourceFile") or "")
            if existing and self.resolve_ref(folder, existing):
                asset.pop("src", None)
                continue
            mime_type, data = self.parse_data_url(source)
            extension = ".jpg" if mime_type == "image/jpeg" else (mimetypes.guess_extension(mime_type) or ".bin")
            asset["sourceFile"] = self.store_bytes(folder, data, extension)
            asset.pop("src", None)
        self.remember_assets(folder, {str(asset.get("sourceFile") or ""): str(asset.get("name") or "")
                                      for asset in stored_snapshot.get("assets") or []})
        record["snapshot"] = stored_snapshot
        if snapshot_revision is not None:
            record["snapshotRevision"] = snapshot_revision
        record["updatedAt"] = utc_now()
        self.write_record(folder, record)
        return self.summary(record, folder)

    def save_generated_image(self, project_id: str, raw: bytes, provider_id: str) -> dict[str, str]:
        folder = self.folder(project_id)
        name = f"Generated with {IMAGE_PROVIDERS[provider_id]['name']}"
        relative = self.store_bytes(folder, raw, ".png", name)
        return {"name": name, "sourceFile": relative, "src": self.ref_url(project_id, relative)}

    def save_generated_media(self, project_id: str, raw: bytes, kind: str, label: str, mime_type: str = "") -> dict[str, str]:
        folder = self.folder(project_id)
        if kind == "image" and mime_type == "image/svg+xml":
            relative = self.store_bytes(folder, raw, ".svg", label)
            return {"name": label, "sourceFile": relative, "mimeType": "image/svg+xml",
                    "src": self.ref_url(project_id, relative)}
        extension = {"image": ".png", "3d": ".glb"}.get(kind) or (".webm" if mime_type == "video/webm" else ".mp4")
        relative = self.store_bytes(folder, raw, extension, label)
        return {"name": label, "sourceFile": relative,
                "mimeType": {"image": "image/png", "3d": "model/gltf-binary"}.get(kind) or mime_type or "video/mp4",
                "src": self.ref_url(project_id, relative)}

    def save_generated_video(self, project_id: str, raw: bytes, provider_id: str, mime_type: str) -> dict[str, str]:
        folder = self.folder(project_id)
        extension = ".webm" if mime_type == "video/webm" else ".mp4"
        name = f"Generated with {VIDEO_PROVIDERS[provider_id]['name']}{extension}"
        relative = self.store_bytes(folder, raw, extension, name)
        return {"name": name, "mimeType": mime_type, "sourceFile": relative, "src": self.ref_url(project_id, relative)}

    def rename(self, project_id: str, name: str) -> dict[str, Any]:
        folder = self.folder(project_id)
        record_file = folder / "project.json"
        if not record_file.exists():
            raise FileNotFoundError("Project not found.")
        if not name.strip():
            raise ValueError("Project name cannot be empty.")
        target = self.available_folder(name, current=folder)
        clean_name = target.name
        record = json.loads(record_file.read_text(encoding="utf-8"))
        record["name"] = clean_name
        record["updatedAt"] = utc_now()
        self.write_record(folder, record)
        if target != folder:
            folder.rename(target)
            folder = target
        return self.summary(record, folder)

    def duplicate(self, project_id: str) -> dict[str, Any]:
        source_folder = self.folder(project_id)
        source_record = json.loads((source_folder / "project.json").read_text(encoding="utf-8"))
        duplicate = self.create(f"{source_record.get('name') or 'Untitled project'} copy")
        target_folder = self.folder(str(duplicate["id"]))
        for bucket in ("assets", "media"):
            source_media = source_folder / bucket
            target_media = target_folder / bucket
            if source_media.exists():
                target_media.mkdir(exist_ok=True)
                for source_file in source_media.iterdir():
                    if source_file.is_file():
                        shutil.copy2(source_file, target_media / source_file.name)
        source_index = source_folder / "assets.json"
        if source_index.is_file():
            shutil.copy2(source_index, target_folder / "assets.json")
        for data_name in PROJECT_DATA_FILES.values():  # chats, runs and graph travel with a duplicate
            if (source_folder / data_name).is_file():
                shutil.copy2(source_folder / data_name, target_folder / data_name)
        target_record = json.loads((target_folder / "project.json").read_text(encoding="utf-8"))
        target_record["snapshot"] = json.loads(json.dumps(source_record.get("snapshot") or {}))
        target_record["updatedAt"] = utc_now()
        self.write_record(target_folder, target_record)
        return self.summary(target_record, target_folder)

    def delete(self, project_id: str) -> str:
        folder = self.folder(project_id).resolve()
        if self.root not in folder.parents or folder == self.root:
            raise ValueError("Project deletion target is outside the project root.")
        shutil.rmtree(folder)
        return str(folder)

    @staticmethod
    def validate_public_url(value: str) -> urllib.parse.ParseResult:
        parsed = urllib.parse.urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("Paste a valid http or https URL.")
        try:
            addresses = {item[4][0] for item in socket.getaddrinfo(parsed.hostname, parsed.port or 443)}
        except socket.gaierror as error:
            raise ValueError(f"Link host could not be resolved: {error}") from error
        for address in addresses:
            ip = ipaddress.ip_address(address)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                raise ValueError("Local or private-network URLs are not allowed.")
        return parsed

    def import_video_url(self, project_id: str, url: str) -> dict[str, Any]:
        folder = self.folder(project_id)
        (folder / "assets").mkdir(exist_ok=True)
        parsed = self.validate_public_url(url)
        request = urllib.request.Request(url, headers={"User-Agent": "AI Canvas/0.4"})

        class PublicRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, request, fp, code, msg, headers, newurl):
                ProjectRepository.validate_public_url(newurl)  # every hop must stay public (no SSRF)
                return super().redirect_request(request, fp, code, msg, headers, newurl)

        try:
            with urllib.request.build_opener(PublicRedirect()).open(request, timeout=60) as response:
                final_url = response.geturl()
                self.validate_public_url(final_url)
                mime_type = response.headers.get_content_type().lower()
                content_length = int(response.headers.get("Content-Length") or 0)
                extension = Path(urllib.parse.urlparse(final_url).path).suffix.lower()
                allowed_extensions = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}
                if not mime_type.startswith("video/") and extension not in allowed_extensions:
                    raise ValueError("This URL is not a direct video file. Paste a direct .mp4, .webm, .mov, or .mkv link.")
                if content_length > MAX_VIDEO_BYTES:
                    raise ValueError(f"Video is larger than the {MAX_VIDEO_BYTES // (1024 * 1024)} MB local import limit.")
                chunks = []
                total = 0
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_VIDEO_BYTES:
                        raise ValueError(f"Video exceeded the {MAX_VIDEO_BYTES // (1024 * 1024)} MB local import limit.")
                    chunks.append(chunk)
        except urllib.error.HTTPError as error:
            raise ValueError(f"Video download failed ({error.code} {error.reason}).") from error
        except urllib.error.URLError as error:
            raise ValueError(f"Video download failed: {error.reason}") from error
        extension = extension if extension in allowed_extensions else (mimetypes.guess_extension(mime_type) or ".mp4")
        raw_name = Path(urllib.parse.unquote(parsed.path)).stem or "Downloaded video"
        display_name = self.clean_name(raw_name) + extension
        relative = self.store_bytes(folder, b"".join(chunks), extension, display_name)
        return {
            "name": display_name,
            "mimeType": mime_type if mime_type.startswith("video/") else (mimetypes.guess_type("x" + extension)[0] or "video/mp4"),
            "sourceFile": relative,
            "src": self.ref_url(project_id, relative),
            "size": total,
        }

    def import_image_url(self, project_id: str, url: str) -> dict[str, Any]:
        from PIL import Image, UnidentifiedImageError

        folder = self.folder(project_id)
        (folder / "assets").mkdir(exist_ok=True)
        parsed = self.validate_public_url(url)
        request = urllib.request.Request(url, headers={"User-Agent": "AI Canvas/0.4"})

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, request, fp, code, msg, headers, newurl):
                raise ValueError("Use the direct public image URL, without a redirect.")

        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=45) as response:
                if int(response.headers.get("Content-Length") or 0) > MAX_IMAGE_BYTES:
                    raise ValueError("Image exceeds the 24 MB import limit.")
                data = response.read(MAX_IMAGE_BYTES + 1)
        except urllib.error.HTTPError as error:
            raise ValueError(f"Image download failed ({error.code}).") from error
        except urllib.error.URLError as error:
            raise ValueError(f"Image download failed: {error.reason}") from error
        if len(data) > MAX_IMAGE_BYTES:
            raise ValueError("Image exceeds the 24 MB import limit.")
        try:
            with Image.open(io.BytesIO(data)) as image:
                image.load()
                if image.width * image.height > 32_000_000:
                    raise ValueError("Image exceeds the 32 megapixel limit.")
                extension = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp"}.get(image.format)
                if not extension:
                    raise ValueError("Use a direct PNG, JPEG, or WebP image URL.")
                width, height = image.size
        except (OSError, UnidentifiedImageError) as error:
            raise ValueError("The URL did not return a readable image.") from error
        raw_name = Path(urllib.parse.unquote(parsed.path)).stem or "Downloaded image"
        display_name = self.clean_name(raw_name) + extension
        relative = self.store_bytes(folder, data, extension, display_name)
        return {"name": display_name, "sourceFile": relative, "src": self.ref_url(project_id, relative),
                "width": width, "height": height, "size": len(data)}

    def import_page_image(self, project_id: str, url: str) -> dict[str, Any]:
        """Fetch an image directly or extract the primary og:image / Pinterest original from a webpage."""
        from PIL import Image, UnidentifiedImageError

        folder = self.folder(project_id)
        (folder / "assets").mkdir(exist_ok=True)
        self.validate_public_url(url)
        repo = self

        class PublicRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, request, fp, code, msg, headers, newurl):
                repo.validate_public_url(newurl)
                return super().redirect_request(request, fp, code, msg, headers, newurl)

        opener = urllib.request.build_opener(PublicRedirect())
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8",
        }

        def fetch_bytes(target_url: str, max_bytes: int, timeout: float = 30.0) -> tuple[bytes, str, str]:
            repo.validate_public_url(target_url)
            req = urllib.request.Request(target_url, headers=headers)
            with opener.open(req, timeout=timeout) as resp:
                final = resp.geturl()
                repo.validate_public_url(final)
                ctype = str(resp.headers.get_content_type() or "").lower()
                if int(resp.headers.get("Content-Length") or 0) > max_bytes:
                    raise ValueError("Remote resource exceeds size limit.")
                blob = resp.read(max_bytes + 1)
            if len(blob) > max_bytes:
                raise ValueError("Remote resource exceeds size limit.")
            return blob, ctype, final

        def parse_image(blob: bytes) -> tuple[str, int, int] | None:
            try:
                with Image.open(io.BytesIO(blob)) as img:
                    img.load()
                    if img.width * img.height > 32_000_000:
                        return None
                    ext = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp"}.get(img.format or "")
                    if not ext:
                        return None
                    return ext, img.size[0], img.size[1]
            except (OSError, UnidentifiedImageError):
                return None

        raw, ctype, final_url = fetch_bytes(url, MAX_IMAGE_BYTES)
        parsed_direct = parse_image(raw) if ctype.startswith("image/") or parse_image(raw) is not None else None
        if parsed_direct is not None:
            ext, width, height = parsed_direct
            raw_name = Path(urllib.parse.unquote(urllib.parse.urlparse(final_url).path)).stem or "Downloaded image"
            display_name = self.clean_name(raw_name) + ext
            relative = self.store_bytes(folder, raw, ext, display_name)
            return {
                "kind": "image",
                "name": display_name,
                "mimeType": mimetypes.guess_type("x" + ext)[0] or "image/png",
                "sourceFile": relative,
                "src": self.ref_url(project_id, relative),
                "width": width,
                "height": height,
                "size": len(raw),
                "title": Path(display_name).stem,
                "sourceUrl": url,
                "retrievedAt": utc_now(),
            }

        page_text = raw[:2 * 1024 * 1024].decode("utf-8", errors="ignore")
        title_match = re.search(r"<title[^>]*>(.*?)</title>", page_text, re.I | re.S)
        page_title = re.sub(r"\s+", " ", html.unescape(title_match.group(1))).strip()[:80] if title_match else ""

        candidates: list[str] = []
        for match in re.findall(r"https://i\.pinimg\.com/originals/[^\s\"'<>\\)]+", page_text, re.I):
            candidates.append(html.unescape(match))
        for tag in re.findall(r"<meta\b[^>]+>", page_text, re.I):
            key_m = re.search(r'\b(?:property|name)\s*=\s*["\'](og:image(?::secure_url|:url)?|twitter:image(?::src)?)["\']', tag, re.I)
            val_m = re.search(r'\bcontent\s*=\s*["\']([^"\']+)["\']', tag, re.I)
            if key_m and val_m:
                candidates.append(html.unescape(val_m.group(1).strip()))
        for tag in re.findall(r"<link\b[^>]+>", page_text, re.I):
            rel_m = re.search(r'\brel\s*=\s*["\']image_src["\']', tag, re.I)
            href_m = re.search(r'\bhref\s*=\s*["\']([^"\']+)["\']', tag, re.I)
            if rel_m and href_m:
                candidates.append(html.unescape(href_m.group(1).strip()))

        expanded: list[str] = []
        seen: set[str] = set()
        for raw_cand in candidates:
            resolved = urllib.parse.urljoin(final_url, raw_cand)
            if re.search(r"^https?://i\.pinimg\.com/(?:236x|474x|564x|736x|1200x)/", resolved, re.I):
                orig = re.sub(r"^(https?://i\.pinimg\.com/)(?:236x|474x|564x|736x|1200x)/", r"\1originals/", resolved, flags=re.I)
                if orig not in seen:
                    seen.add(orig)
                    expanded.append(orig)
            if resolved not in seen:
                seen.add(resolved)
                expanded.append(resolved)

        def save_result(img_bytes: bytes, ext: str, width: int, height: int, cand_final: str) -> dict[str, Any]:
            raw_name = page_title or Path(urllib.parse.unquote(urllib.parse.urlparse(cand_final).path)).stem or "Downloaded image"
            display_name = self.clean_name(raw_name) + ext
            relative = self.store_bytes(folder, img_bytes, ext, display_name)
            return {
                "kind": "image",
                "name": display_name,
                "mimeType": mimetypes.guess_type("x" + ext)[0] or "image/png",
                "sourceFile": relative,
                "src": self.ref_url(project_id, relative),
                "width": width,
                "height": height,
                "size": len(img_bytes),
                "title": page_title or Path(display_name).stem,
                "sourceUrl": url,
                "retrievedAt": utc_now(),
            }

        small_fallback: tuple[bytes, str, int, int, str] | None = None
        for cand_url in expanded[:6]:
            try:
                img_bytes, _, cand_final = fetch_bytes(cand_url, MAX_IMAGE_BYTES, timeout=25.0)
            except Exception:  # noqa: BLE001
                continue
            parsed_img = parse_image(img_bytes)
            if parsed_img is None:
                continue
            ext, width, height = parsed_img
            if width < 64 or height < 64:
                if small_fallback is None:
                    small_fallback = (img_bytes, ext, width, height, cand_final)
                continue
            return save_result(img_bytes, ext, width, height, cand_final)

        if small_fallback is not None:
            return save_result(*small_fallback)

        raise ValueError("No downloadable image found on this page.")

    def media_file(self, project_id: str, filename: str, bucket: str = "assets") -> Path:
        folder = self.folder(project_id)
        if bucket == "lib":
            path = self.library.path(filename)
            if not path.is_file():
                raise FileNotFoundError("Library media file not found.")
            return path
        if bucket == "proxy":
            if not re.fullmatch(r"[0-9a-f]{64}\.scrub\.mp4", filename):
                raise ValueError("Invalid proxy name.")
            path = self.library.cache / "proxies" / filename
            if not path.is_file():
                raise FileNotFoundError("Proxy not found.")
            return path
        if bucket not in {"assets", "media"}:
            raise ValueError("Invalid asset folder.")
        moved = self.resolve_ref(folder, f"{bucket}/{filename}")
        if moved is not None and is_library_ref(self.canonical_ref(folder, f"{bucket}/{filename}")):
            return moved
        media_folder = (folder / bucket).resolve()
        path = (media_folder / filename).resolve()
        if media_folder not in path.parents or path.parent != media_folder:
            raise ValueError("Invalid media filename.")
        if not path.exists() or not path.is_file():
            raise FileNotFoundError("Project media file not found.")
        return path

    def list_assets(self, project_id: str) -> list[dict[str, Any]]:
        folder = self.folder(project_id)
        if not (folder / "project.json").is_file():
            raise FileNotFoundError("Project not found.")
        record = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        index_file = folder / "assets.json"
        try:
            names = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
        except (OSError, json.JSONDecodeError):
            names = {}
        names.update({str(asset.get("sourceFile")): str(asset.get("name") or "")
                      for asset in (record.get("snapshot") or {}).get("assets") or []})
        entries = []
        for relative, display in names.items():
            if not is_library_ref(relative):
                continue
            path = self.resolve_ref(folder, relative)
            if path is None:
                continue
            mime_type = mimetypes.guess_type(path.name)[0] or ""
            entries.append({"name": display or path.name, "sourceFile": relative, "src": self.ref_url(project_id, relative),
                            "type": "model" if path.suffix.lower() == ".glb" else "video" if mime_type.startswith("video/") else "image",
                            "size": path.stat().st_size, "modifiedAt": path.stat().st_mtime})
        for bucket in ("assets", "media"):
            media_folder = folder / bucket
            if not media_folder.is_dir():
                continue
            for path in media_folder.iterdir():
                if not path.is_file() or path.name.startswith(".") or ".scrub." in path.name:
                    continue
                mime_type = mimetypes.guess_type(path.name)[0] or ""
                if not (mime_type.startswith("image/") or mime_type.startswith("video/") or path.suffix.lower() == ".glb"):
                    continue
                relative = f"{bucket}/{path.name}"
                entries.append({"name": names.get(relative) or path.name, "sourceFile": relative,
                                "src": f"/api/projects/{project_id}/{bucket}/{urllib.parse.quote(path.name)}",
                                "type": "model" if path.suffix.lower() == ".glb" else "video" if mime_type.startswith("video/") else "image",
                                "size": path.stat().st_size, "modifiedAt": path.stat().st_mtime})
        return sorted(entries, key=lambda item: item["modifiedAt"], reverse=True)

    def unused_assets(self, project_id: str, protected: list[str] | None = None) -> list[Path]:
        folder = self.folder(project_id)
        record = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        snapshot_assets = (record.get("snapshot") or {}).get("assets") or []
        used = {str(asset.get("sourceFile") or "") for asset in snapshot_assets}
        used.update(str(asset.get("modelFile") or "") for asset in snapshot_assets)
        for value in protected or []:
            if not isinstance(value, str):
                continue
            match = re.search(rf"/api/projects/{re.escape(project_id)}/(assets|media)/([^/?#]+)", value)
            if match:
                used.add(f"{match.group(1)}/{urllib.parse.unquote(match.group(2))}")
                continue
            if len(Path(value).parts) == 2 and Path(value).parts[0] in {"assets", "media"}:
                used.add(value)
        candidates = []
        for bucket in ("assets", "media"):
            media_folder = folder / bucket
            if not media_folder.is_dir():
                continue
            for path in media_folder.iterdir():
                if not path.is_file() or path.is_symlink() or path.name.startswith("."):
                    continue
                relative = f"{bucket}/{path.name}"
                if relative in used:
                    continue
                if ".scrub." in path.name:
                    stem = path.name.split(".scrub.", 1)[0]
                    if any(Path(source).parent.name == bucket and Path(source).stem == stem for source in used):
                        continue
                candidates.append(path)
        return candidates

    def unused_library_entries(self, project_id: str, protected: list[str] | None = None) -> list[str]:
        folder = self.folder(project_id)
        record = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        used = {str(asset.get(key) or "") for asset in (record.get("snapshot") or {}).get("assets") or [] for key in ("sourceFile", "modelFile")}
        used.update(self.canonical_ref(folder, value) for value in (protected or []) if isinstance(value, str))
        try:
            index = json.loads((folder / "assets.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            index = {}
        return [relative for relative in index if is_library_ref(relative) and relative not in used]

    def unused_assets_preview(self, project_id: str, protected: list[str] | None = None) -> dict[str, int]:
        candidates = self.unused_assets(project_id, protected)
        return {"count": len(candidates), "bytes": sum(path.stat().st_size for path in candidates)}

    def cleanup_unused_assets(self, project_id: str, protected: list[str] | None = None) -> dict[str, int]:
        folder = self.folder(project_id)
        candidates = self.unused_assets(project_id, protected)
        reclaimed = sum(path.stat().st_size for path in candidates)
        for path in candidates:
            path.unlink()
        library_entries = self.unused_library_entries(project_id, protected)
        if library_entries:
            index_file = folder / "assets.json"
            try:
                index = json.loads(index_file.read_text(encoding="utf-8")) if index_file.exists() else {}
            except (OSError, json.JSONDecodeError):
                index = {}
            for relative in library_entries:
                index.pop(relative, None)
            with ASSET_INDEX_LOCK:
                temporary = folder / "assets.json.tmp"
                temporary.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
                temporary.replace(index_file)
        index_file = folder / "assets.json"
        if index_file.exists():
            try:
                names = json.loads(index_file.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                names = {}
            for path in candidates:
                names.pop(f"{path.parent.name}/{path.name}", None)
            temporary = folder / "assets.json.tmp"
            temporary.write_text(json.dumps(names, ensure_ascii=False, indent=2), encoding="utf-8")
            temporary.replace(index_file)
        return {"count": len(candidates), "bytes": reclaimed}

    def copy_asset(self, project_id: str, source_project_id: str, source_file: str, name: str) -> dict[str, str]:
        source_folder = self.folder(source_project_id)
        source_ref = self.canonical_ref(source_folder, source_file)
        source = self.resolve_ref(source_folder, source_ref)
        if source is None:
            raise FileNotFoundError("Template media file not found.")
        folder = self.folder(project_id)
        relative = self.store_file(folder, source, name=name or source.name, remove_source=False)
        return {"sourceFile": relative, "src": self.ref_url(project_id, relative)}

    def create_scrub_proxy(self, project_id: str, source_file: str) -> dict[str, Any]:
        folder = self.folder(project_id)
        reference = self.canonical_ref(folder, str(source_file))
        source = self.resolve_ref(folder, reference)
        if source is None:
            raise FileNotFoundError("Source video was not found.")
        if is_library_ref(reference):
            proxy = self.library.proxy_path(Path(reference).parts[1])
            proxy.parent.mkdir(parents=True, exist_ok=True)
            proxy_url = f"/api/projects/{project_id}/proxy/{proxy.name}"
        else:
            proxy = source.parent / f"{source.stem}.scrub.mp4"
            proxy_url = f"/api/projects/{project_id}/{source.parent.name}/{urllib.parse.quote(proxy.name)}"
        media_folder = proxy.parent
        if proxy.exists() and proxy.stat().st_size > 0 and proxy.stat().st_mtime >= source.stat().st_mtime:
            return {"sourceFile": f"proxy/{proxy.name}", "src": proxy_url, "cached": True}
        ffmpeg = find_ffmpeg()
        if not ffmpeg:
            raise RuntimeError("FFmpeg is required to create the fast local scrub proxy.")
        temporary = media_folder / f".{proxy.name}.{secrets.token_hex(4)}.tmp.mp4"
        command = [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
            "-map", "0:v:0", "-an",
            "-vf", "scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "28",
            "-g", "12", "-keyint_min", "12", "-sc_threshold", "0",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(temporary),
        ]
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
            if result.returncode != 0 or not temporary.exists() or temporary.stat().st_size == 0:
                detail = (result.stderr or result.stdout or "FFmpeg could not create the proxy.").strip()
                raise RuntimeError(detail[-800:])
            temporary.replace(proxy)
        finally:
            temporary.unlink(missing_ok=True)
        return {"sourceFile": f"proxy/{proxy.name}", "src": proxy_url, "cached": False}

    def video_metadata(self, project_id: str, source_file: str) -> dict[str, Any]:
        folder = self.folder(project_id)
        source = self.resolve_ref(folder, str(source_file))
        if source is None:
            raise FileNotFoundError("Source video was not found.")
        try:
            import cv2
        except ImportError:
            return {"frameRate": None, "frameCount": None}
        capture = cv2.VideoCapture(str(source))
        try:
            fps = float(capture.get(cv2.CAP_PROP_FPS)) if capture.isOpened() else 0
            count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT)) if capture.isOpened() else 0
        finally:
            capture.release()
        return {
            "frameRate": round(fps, 3) if 1 <= fps <= 240 else None,
            "frameCount": count if count > 0 else None,
        }

    def edit_video(self, project_id: str, body: dict[str, Any]) -> dict[str, Any]:
        folder = self.folder(project_id)
        raw_source = str(body.get("sourceFile") or "").strip()
        if not raw_source and body.get("src"):
            src_url = str(body.get("src") or "")
            src_match = re.search(r"/api/projects/[^/]+/((?:lib|assets|media|exports)/[^?#]+)", src_url)
            if src_match:
                raw_source = urllib.parse.unquote(src_match.group(1))
        if not raw_source:
            raise ValueError("Source video reference is missing.")
        reference = self.canonical_ref(folder, raw_source)
        source = self.resolve_ref(folder, reference)
        if source is None:
            raise FileNotFoundError("Source video was not found.")
        ffmpeg = find_ffmpeg()
        if not ffmpeg:
            raise RuntimeError("FFmpeg is required to edit videos.")
        base_name = Path(str(body.get("name") or source.stem)).stem
        output_name = f"{re.sub(r'[^a-zA-Z0-9._ -]+', '-', base_name).strip(' .')[:48] or 'clip'} (edited).mp4"
        temporary = folder / f".edit-{secrets.token_hex(6)}.mp4"
        command = build_video_edit_ffmpeg_cmd(ffmpeg, source, temporary, body)
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
            if result.returncode != 0 or not temporary.exists() or temporary.stat().st_size == 0:
                detail = (result.stderr or result.stdout or "FFmpeg could not edit this video.").strip()
                raise RuntimeError(detail[-800:])
            meta = probe_video_info(ffmpeg, temporary)
            size_bytes = temporary.stat().st_size
            relative = self.store_file(folder, temporary, name=output_name, remove_source=True)
        finally:
            temporary.unlink(missing_ok=True)
        return {
            "sourceFile": relative,
            "src": self.ref_url(project_id, relative),
            "name": output_name,
            "width": meta["width"],
            "height": meta["height"],
            "duration": meta["duration"],
            "fps": meta["fps"],
            "bytes": size_bytes,
        }

    def export_maps(self, project_id: str, source_name: str, source_asset_id: str, maps: list[dict[str, Any]]) -> str:
        folder = self.folder(project_id)
        stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
        output = folder / "exports" / f"maps_{stamp}"
        suffix = 2
        while output.exists():
            output = folder / "exports" / f"maps_{stamp}_{suffix}"
            suffix += 1
        output.mkdir(parents=True)
        stem = re.sub(r"[^a-zA-Z0-9_-]+", "-", Path(source_name).stem).strip("-")[:48] or "reference"
        records = []
        for item in maps:
            kind = item["type"]
            filename = f"{stem}_{kind}.png"
            _, data = self.parse_data_url(item["dataUrl"])
            (output / filename).write_bytes(data)
            record = {"type": kind, "filename": filename, "width": item["width"], "height": item["height"],
                      "engine": item.get("engine", "built-in"), "workflowName": item.get("workflowName")}
            if item.get("rawDataUrl"):
                raw_name = f"{stem}_{kind}_raw16.png"
                _, raw_data = self.parse_data_url(item["rawDataUrl"])
                (output / raw_name).write_bytes(raw_data)
                record["rawFilename"] = raw_name
            records.append(record)
        (output / "manifest.json").write_text(json.dumps({
            "schemaVersion": 1, "sourceAssetId": source_asset_id, "sourceName": source_name,
            "createdAt": utc_now(), "maps": records,
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        return str(output)

    def map_workflow(self, project_id: str, kind: str) -> dict[str, Any]:
        if kind not in {"canny", "lineart", "depth", "pose", "softedge", "normal", "scribble", "animal_pose"}:
            raise ValueError("Unsupported map type.")
        path = self.folder(project_id) / "map_workflows" / f"{kind}.json"
        if not path.is_file():
            raise FileNotFoundError(f"Add a ComfyUI workflow for {kind} first.")
        return json.loads(path.read_text(encoding="utf-8"))

    def list_map_workflows(self, project_id: str) -> dict[str, Any]:
        self.folder(project_id)
        result = {}
        for kind in ("canny", "lineart", "depth", "pose", "softedge", "normal", "scribble", "animal_pose"):
            try:
                saved = self.map_workflow(project_id, kind)
                result[kind] = {"name": saved.get("name"), "serverUrl": saved.get("serverUrl"),
                                "inputNodeId": saved.get("inputNodeId"), "outputNodeId": saved.get("outputNodeId")}
            except FileNotFoundError:
                pass
        return result

    def list_map_exports(self, project_id: str) -> list[dict[str, Any]]:
        exports = self.folder(project_id) / "exports"
        batches = []
        for folder in exports.glob("maps_*"):
            if not folder.is_dir() or not re.fullmatch(r"maps_[0-9_-]+", folder.name):
                continue
            try:
                manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            batches.append({
                "name": folder.name,
                "sourceAssetId": manifest.get("sourceAssetId"),
                "createdAt": manifest.get("createdAt"),
                "mapCount": len(manifest.get("maps") or []),
                "downloadUrl": f"/api/projects/{project_id}/maps/{folder.name}.zip",
            })
        return sorted(batches, key=lambda batch: batch["name"], reverse=True)

    def save_map_workflow(self, project_id: str, config: dict[str, Any]) -> dict[str, Any]:
        from comfy_maps import MAP_TYPES, server_url, validate_workflow

        kind = str(config.get("type") or "")
        if kind not in MAP_TYPES:
            raise ValueError("Choose a supported map type.")
        normalized = {
            "type": kind,
            "name": str(config.get("name") or f"{kind} workflow")[:120],
            "serverUrl": server_url(str(config.get("serverUrl") or "")),
            "inputNodeId": str(config.get("inputNodeId") or ""),
            "outputNodeId": str(config.get("outputNodeId") or ""),
            "workflow": validate_workflow(config.get("workflow"), str(config.get("inputNodeId") or ""),
                                          str(config.get("outputNodeId") or "")),
        }
        folder = self.folder(project_id) / "map_workflows"
        folder.mkdir(exist_ok=True)
        path = folder / f"{kind}.json"
        temporary = path.with_suffix(".json.tmp")
        try:
            temporary.write_text(json.dumps(normalized, ensure_ascii=False), encoding="utf-8")
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
        return {key: normalized[key] for key in ("type", "name", "serverUrl", "inputNodeId", "outputNodeId")}

    @staticmethod
    def _reference_is_cited(name: str, prompt: str) -> bool:
        if name in prompt:
            return True
        match = re.fullmatch(r"(image|video)(\d+)\.[a-z0-9]+", name, re.IGNORECASE)
        if match:
            kind, num = match.group(1), match.group(2)
            return bool(re.search(rf"(?:@\s*{kind}\s*{num}\b|\b{kind}\s*{num}\b)", prompt, re.IGNORECASE))
        return False

    def export(self, project_id: str, files: list[dict[str, Any]], open_folder: bool = False) -> dict[str, Any]:
        folder = self.folder(project_id)
        stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
        export_folder = folder / "exports" / stamp
        suffix = 2
        while export_folder.exists():
            export_folder = folder / "exports" / f"{stamp}_{suffix}"
            suffix += 1
        decoded: dict[str, bytes] = {}
        for item in files:
            name = str(item.get("name") or "")
            if not name or Path(name).name != name or name in {".", ".."}:
                raise ValueError("Export contains an invalid filename.")
            if name in decoded:
                raise ValueError(f"Export contains duplicate filename: {name}")
            encoded = str(item.get("base64") or "")
            decoded[name] = base64.b64decode(encoded, validate=True)
        if "prompt.md" not in decoded or "manifest.json" not in decoded:
            raise ValueError("Export must contain prompt.md and manifest.json.")
        try:
            manifest = json.loads(decoded["manifest.json"].decode("utf-8"))
            prompt = decoded["prompt.md"].decode("utf-8")
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValueError(f"Export prompt or manifest is invalid: {error}") from error
        references = manifest.get("references")
        if not isinstance(references, list) or not references:
            raise ValueError("Export manifest must contain at least one reference.")
        reference_names = [str(reference.get("filename") or "") for reference in references if isinstance(reference, dict)]
        if len(reference_names) != len(references) or len(set(reference_names)) != len(reference_names):
            raise ValueError("Export manifest contains invalid or duplicate reference filenames.")
        expected_names = {"prompt.md", "manifest.json", *reference_names}
        if set(decoded) != expected_names:
            missing = sorted(expected_names - set(decoded))
            extra = sorted(set(decoded) - expected_names)
            raise ValueError(f"Export file set does not match its manifest. Missing: {missing or 'none'}; extra: {extra or 'none'}.")
        missing_citations = [name for name in reference_names if not self._reference_is_cited(name, prompt)]
        if missing_citations:
            raise ValueError(f"Export prompt does not cite: {', '.join(missing_citations)}")
        expected_stems = {Path(name).stem.lower() for name in reference_names}
        unknown_compact = set(re.findall(r"\b(?:R\d{2,}[A-Z]+\.png|V\d{2,}\.(?:mp4|webm|mov|mkv))\b", prompt)) - set(reference_names)
        unknown_handles = {
            m.group(0).replace(" ", "")
            for m in re.finditer(r"@\s*(image|video)\s*(\d+)\b", prompt, re.IGNORECASE)
            if f"{m.group(1).lower()}{m.group(2)}" not in expected_stems
        }
        unknown_citations = sorted(unknown_compact | unknown_handles)
        if unknown_citations:
            raise ValueError(f"Export prompt cites unknown references: {', '.join(unknown_citations)}")
        if bool((manifest.get("draft") or {}).get("stale")):
            raise ValueError("Export prompt is stale. Regenerate it before exporting.")
        temporary_folder = export_folder.parent / f".{export_folder.name}.tmp-{secrets.token_hex(4)}"
        temporary_folder.mkdir(parents=True)
        linked = copied = 0
        try:
            for name, data in decoded.items():
                (temporary_folder / name).write_bytes(data)
                if name not in {"prompt.md", "manifest.json"}:
                    copied += 1
            temporary_folder.replace(export_folder)
        except Exception:
            shutil.rmtree(temporary_folder, ignore_errors=True)
            raise
        folder_opened = False
        open_error = None
        if open_folder:
            try:
                open_in_file_manager(export_folder)
                folder_opened = True
            except OSError as error:
                open_error = str(error)
        return {
            "folder": str(export_folder),
            "fileCount": len(files),
            "linkedFiles": linked,
            "copiedFiles": copied,
            "folderOpened": folder_opened,
            "openError": open_error,
        }

    def load(self, project_id: str) -> dict[str, Any]:
        folder = self.folder(project_id)
        record_file = folder / "project.json"
        if not record_file.exists():
            raise FileNotFoundError("Project not found.")
        record = json.loads(record_file.read_text(encoding="utf-8"))
        snapshot = json.loads(json.dumps(record.get("snapshot") or {}))
        for asset in snapshot.get("assets") or []:
            model_file = self.canonical_ref(folder, str(asset.get("modelFile") or ""))
            if model_file and self.resolve_ref(folder, model_file):
                asset["modelFile"] = model_file
                asset["modelSrc"] = self.ref_url(project_id, model_file)
            relative = self.canonical_ref(folder, str(asset.get("sourceFile") or ""))
            if not relative:
                continue
            asset["sourceFile"] = relative
            if is_library_ref(relative):
                path = self.resolve_ref(folder, relative)
                if path is None:
                    asset["src"] = ""
                    asset["mediaError"] = "This media is missing from the library. Check Settings → Storage → Trash."
                    continue
                mime_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
                asset["src"] = self.ref_url(project_id, relative)
                if str(asset.get("type") or "image") == "video" or mime_type.startswith("video/"):
                    asset["mimeType"] = mime_type
                    proxy = self.library.proxy_path(Path(relative).parts[1])
                    if proxy.is_file() and proxy.stat().st_size > 0:
                        asset["scrubProxySrc"] = f"/api/projects/{project_id}/proxy/{proxy.name}"
                asset.pop("mediaError", None)
                continue
            source_file = (folder / relative).resolve()
            if folder not in source_file.parents:
                asset["src"] = ""
                asset["mediaError"] = f"Invalid media path: {relative}"
                continue
            if not source_file.exists():
                asset["src"] = ""
                asset["mediaError"] = f"Missing media file: {relative}"
                continue
            try:
                mime_type = mimetypes.guess_type(source_file.name)[0] or "application/octet-stream"
                filename = urllib.parse.quote(source_file.name)
                bucket = source_file.parent.name
                asset["src"] = f"/api/projects/{project_id}/{bucket}/{filename}"
                if str(asset.get("type") or "image") == "video" or mime_type.startswith("video/"):
                    asset["mimeType"] = mime_type
                    proxy = source_file.parent / f"{source_file.stem}.scrub.mp4"
                    if proxy.exists() and proxy.stat().st_size > 0:
                        asset["scrubProxySrc"] = f"/api/projects/{project_id}/{bucket}/{urllib.parse.quote(proxy.name)}"
                asset.pop("mediaError", None)
            except OSError as error:
                asset["src"] = ""
                asset["mediaError"] = f"Could not read {relative}: {error}"
        return {**self.summary(record, folder), "snapshot": snapshot}



MEDIA_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm", ".mov", ".m4v", ".mkv", ".glb"}


class StorageService:
    """Usage report and clean-up organized per project folder (with legacy shared-library migration)."""

    def __init__(self, projects: "ProjectRepository") -> None:
        self.projects = projects
        self.library = projects.library

    def project_folders(self) -> list[Path]:
        return sorted(file.parent for file in self.projects.root.glob("*/project.json"))

    @staticmethod
    def read_json(path: Path, fallback: Any) -> Any:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return fallback

    def _project_used_refs(self, folder: Path, project_id: str, protected: list[str] | None = None) -> set[str]:
        used: set[str] = set()
        record = self.read_json(folder / "project.json", {})
        for asset in (record.get("snapshot") or {}).get("assets") or []:
            for key in ("sourceFile", "modelFile"):
                val = str(asset.get(key) or "")
                if val:
                    used.add(val)
                    canonical = self.projects.canonical_ref(folder, val)
                    if canonical:
                        used.add(canonical)
        for value in protected or []:
            if not isinstance(value, str):
                continue
            match = re.search(rf"/api/projects/{re.escape(project_id)}/(lib|assets|media)/([^/?#]+)", value)
            if match:
                ref = f"{match.group(1)}/{urllib.parse.unquote(match.group(2))}"
                used.add(ref)
                used.add(self.projects.canonical_ref(folder, ref))
            elif len(Path(value).parts) == 2 and Path(value).parts[0] in {"assets", "media"}:
                used.add(value)
                used.add(self.projects.canonical_ref(folder, value))
        return {r for r in used if r}

    def used_keys(self, protected: list[str] | None = None) -> set[str]:
        """Legacy library objects still referenced by any canvas, saved version, video job, or template."""
        used: set[str] = set()

        def collect(folder: Path, snapshot: dict[str, Any] | None) -> None:
            for asset in (snapshot or {}).get("assets") or []:
                for key in ("sourceFile", "modelFile"):
                    reference = self.projects.canonical_ref(folder, str(asset.get(key) or ""))
                    if is_library_ref(reference):
                        used.add(Path(reference).parts[1])

        for folder in self.project_folders():
            collect(folder, self.read_json(folder / "project.json", {}).get("snapshot"))
            for version in (folder / ".history").glob("project-*.json"):
                collect(folder, self.read_json(version, {}).get("snapshot"))
            for job in self.read_json(folder / "video-jobs.json", []):
                reference = self.projects.canonical_ref(folder, str((job.get("result") or {}).get("sourceFile") or ""))
                if is_library_ref(reference):
                    used.add(Path(reference).parts[1])
            for value in protected or []:
                match = re.search(r"/api/projects/([a-z0-9-]+)/(lib|assets|media)/([^/?#]+)", str(value))
                reference = f"{match.group(2)}/{urllib.parse.unquote(match.group(3))}" if match else str(value)
                reference = self.projects.canonical_ref(folder, reference)
                if is_library_ref(reference):
                    used.add(Path(reference).parts[1])
        return used

    def report(self, protected: list[str] | None = None) -> dict[str, Any]:
        projects = []
        assets_bytes_total = unused_files_total = unused_bytes_total = cache_bytes_total = export_bytes_total = 0
        for folder in self.project_folders():
            record = self.read_json(folder / "project.json", {})
            project_id = str(record.get("id") or "")
            used_refs = self._project_used_refs(folder, project_id, protected)
            folder_assets_files = folder_assets_bytes = folder_unused_files = folder_unused_bytes = folder_cache = 0
            for bucket in ("assets", "media"):
                bucket_dir = folder / bucket
                if not bucket_dir.is_dir():
                    continue
                for path in bucket_dir.iterdir():
                    if not path.is_file() or path.is_symlink() or path.name.startswith("."):
                        continue
                    size = path.stat().st_size
                    if ".scrub." in path.name:
                        folder_cache += size
                        continue
                    folder_assets_files += 1
                    folder_assets_bytes += size
                    if f"{bucket}/{path.name}" not in used_refs:
                        folder_unused_files += 1
                        folder_unused_bytes += size
            folder_exports = MediaLibrary.folder_bytes(folder / "exports")
            legacy_refs = sum(1 for ref in used_refs if is_library_ref(ref))
            project_total = folder_assets_bytes + folder_cache + folder_exports
            assets_bytes_total += folder_assets_bytes
            unused_files_total += folder_unused_files
            unused_bytes_total += folder_unused_bytes
            cache_bytes_total += folder_cache
            export_bytes_total += folder_exports
            projects.append({
                "id": project_id,
                "name": record.get("name") or folder.name,
                "folder": str(folder),
                "canvasItems": len((record.get("snapshot") or {}).get("assets") or []),
                "assetsFiles": folder_assets_files,
                "assetsBytes": folder_assets_bytes,
                "unusedFiles": folder_unused_files,
                "unusedBytes": folder_unused_bytes,
                "cacheBytes": folder_cache,
                "exportBytes": folder_exports,
                "legacyLibraryRefs": legacy_refs,
                "totalBytes": project_total,
            })

        legacy_keys = self.library.object_keys()
        legacy_library_bytes = MediaLibrary.folder_bytes(self.library.objects)
        legacy_cache_bytes = MediaLibrary.folder_bytes(self.library.cache)
        legacy_trash_bytes = MediaLibrary.folder_bytes(self.library.trash)
        cache_bytes_total += legacy_cache_bytes
        projects_bytes = assets_bytes_total + (cache_bytes_total - legacy_cache_bytes) + export_bytes_total
        total_bytes = projects_bytes + legacy_library_bytes + legacy_cache_bytes + legacy_trash_bytes
        needs_localize = len(legacy_keys) > 0 or any(p["legacyLibraryRefs"] > 0 for p in projects)
        return {
            "root": str(self.projects.root),
            "mode": "project",
            "totalBytes": total_bytes,
            "projectsBytes": projects_bytes,
            "assetsBytes": assets_bytes_total,
            "unusedFiles": unused_files_total,
            "unusedBytes": unused_bytes_total,
            "cacheBytes": cache_bytes_total,
            "exportBytes": export_bytes_total,
            "legacyLibraryBytes": legacy_library_bytes,
            "legacyLibraryObjects": len(legacy_keys),
            "legacyCacheBytes": legacy_cache_bytes,
            "legacyTrashBytes": legacy_trash_bytes,
            "trashBytes": legacy_trash_bytes,
            "needsLocalize": needs_localize,
            "projects": projects,
        }

    def localize_library(self) -> dict[str, Any]:
        """Copy any legacy shared `.library/` media into each referencing project's `assets/` folder."""
        before = self.report()["totalBytes"]
        migrated = localized_projects = 0
        for folder in self.project_folders():
            with PROJECT_SAVE_LOCK, ASSET_INDEX_LOCK:
                lib_refs: set[str] = set()
                index = self.read_json(folder / "assets.json", {})
                if isinstance(index, dict):
                    lib_refs.update(k for k in index if is_library_ref(k))
                for ref in self.projects.migration_map(folder).values():
                    if is_library_ref(ref):
                        lib_refs.add(ref)
                record = self.read_json(folder / "project.json", {})
                for asset in (record.get("snapshot") or {}).get("assets") or []:
                    for key in ("sourceFile", "modelFile"):
                        ref = self.projects.canonical_ref(folder, str(asset.get(key) or ""))
                        if is_library_ref(ref):
                            lib_refs.add(ref)
                for version in (folder / ".history").glob("project-*.json"):
                    old = self.read_json(version, {})
                    for asset in (old.get("snapshot") or {}).get("assets") or []:
                        for key in ("sourceFile", "modelFile"):
                            ref = self.projects.canonical_ref(folder, str(asset.get(key) or ""))
                            if is_library_ref(ref):
                                lib_refs.add(ref)
                for job in self.read_json(folder / "video-jobs.json", []):
                    ref = self.projects.canonical_ref(folder, str((job.get("result") or {}).get("sourceFile") or ""))
                    if is_library_ref(ref):
                        lib_refs.add(ref)

                mapping: dict[str, str] = {}
                for old_key, mapped_val in self.projects.migration_map(folder).items():
                    if is_library_ref(mapped_val):
                        lib_refs.add(mapped_val)
                for lib_ref in sorted(lib_refs):
                    key = Path(lib_ref).parts[1]
                    src = self.library.path(key)
                    if not src.is_file():
                        continue
                    display = index.get(lib_ref, "") if isinstance(index, dict) else ""
                    new_ref = self.projects.store_file(folder, src, name=display, remove_source=False)
                    mapping[lib_ref] = new_ref
                    migrated += 1
                for old_key, mapped_val in self.projects.migration_map(folder).items():
                    if mapped_val in mapping:
                        mapping[old_key] = mapping[mapped_val]
                if mapping:
                    self.rewrite_references(folder, mapping)
                    localized_projects += 1
                map_file = folder / ".library-map.json"
                if map_file.exists():
                    map_file.unlink(missing_ok=True)

        remaining_used = self.used_keys()
        unused_keys = [key for key in self.library.object_keys() if key not in remaining_used]
        if unused_keys:
            self.library.move_to_trash(unused_keys)
        after = self.report()["totalBytes"]
        return {
            "migratedFiles": migrated,
            "localizedProjects": localized_projects,
            "trashedLibraryObjects": len(unused_keys),
            "bytesBefore": before,
            "bytesAfter": after,
            "bytesSaved": max(0, before - after),
        }

    optimize = localize_library

    @staticmethod
    def write_json(path: Path, value: Any) -> None:
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(path)

    def rewrite_references(self, folder: Path, mapping: dict[str, str]) -> None:
        def remap(snapshot: dict[str, Any] | None) -> bool:
            changed = False
            for asset in (snapshot or {}).get("assets") or []:
                for key in ("sourceFile", "modelFile"):
                    value = str(asset.get(key) or "")
                    if value in mapping:
                        asset[key] = mapping[value]
                        changed = True
            return changed

        record = self.read_json(folder / "project.json", None)
        if record and remap(record.get("snapshot")):
            self.write_json(folder / "project.json", record)
        for version in (folder / ".history").glob("project-*.json"):
            old = self.read_json(version, None)
            if old and remap(old.get("snapshot")):
                self.write_json(version, old)
        index = self.read_json(folder / "assets.json", None)
        if isinstance(index, dict):
            self.write_json(folder / "assets.json", {mapping.get(key, key): value for key, value in index.items()})
        jobs = self.read_json(folder / "video-jobs.json", None)
        if isinstance(jobs, list):
            for job in jobs:
                result = job.get("result") or {}
                if result.get("sourceFile") in mapping:
                    result["sourceFile"] = mapping[result["sourceFile"]]
                    result["src"] = self.projects.ref_url(str(job.get("projectId") or (record or {}).get("id") or ""), result["sourceFile"])
            self.write_json(folder / "video-jobs.json", jobs)

    def clean_project(self, project_id: str, protected: list[str] | None = None) -> dict[str, int]:
        return self.projects.cleanup_unused_assets(project_id, protected)

    def clear_project_cache(self, project_id: str) -> dict[str, int]:
        folder = self.projects.folder(project_id)
        freed = 0
        for bucket in ("assets", "media"):
            for proxy in (folder / bucket).glob("*.scrub.mp4") if (folder / bucket).is_dir() else []:
                freed += proxy.stat().st_size
                proxy.unlink(missing_ok=True)
        return {"bytes": freed}

    def clean_unused(self, protected: list[str] | None = None) -> dict[str, Any]:
        total_files = total_bytes = 0
        for folder in self.project_folders():
            record = self.read_json(folder / "project.json", {})
            project_id = str(record.get("id") or "")
            if not project_id:
                continue
            res = self.projects.cleanup_unused_assets(project_id, protected)
            total_files += int(res.get("count") or 0)
            total_bytes += int(res.get("bytes") or 0)
        used = self.used_keys(protected)
        unused = [key for key in self.library.object_keys() if key not in used]
        moved = self.library.move_to_trash(unused) if unused else 0
        if unused:
            self.library.log({"event": "trash-unused", "objects": len(unused), "bytes": moved})
        return {"files": total_files, "objects": len(unused), "bytes": total_bytes + moved}

    def clear_cache(self) -> dict[str, Any]:
        freed = self.library.clear_cache()
        for folder in self.project_folders():
            for bucket in ("assets", "media"):
                for proxy in (folder / bucket).glob("*.scrub.mp4") if (folder / bucket).is_dir() else []:
                    freed += proxy.stat().st_size
                    proxy.unlink(missing_ok=True)
        return {"bytes": freed}

    def empty_trash(self) -> dict[str, Any]:
        return {"bytes": self.library.purge_trash(0)}


OUTPUT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "finalPrompt": {"type": "string"},
        "references": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "filename": {"type": "string"},
                    "description": {"type": "string"},
                    "use": {"type": "string"},
                    "avoid": {"type": "string"},
                    "observations": {
                        "type": "array",
                        "items": {"type": "string"},
                    },
                },
                "required": [
                    "filename",
                    "description",
                    "use",
                    "avoid",
                    "observations",
                ],
                "additionalProperties": False,
            },
        },
    },
    "required": ["summary", "finalPrompt", "references"],
    "additionalProperties": False,
}


SYSTEM_INSTRUCTIONS = """You are the visual-reference compiler inside AI Canvas.
Analyze every attached image crop or sampled-video contact sheet and draft one detailed generation prompt.

Hard requirements:
- Treat each attachment as authoritative only for the user's instruction paired with its exact filename.
- The user's note for each reference is a strict contract, whatever it says. Take from that image only what the note asks
  for. Do not borrow anything the note does not ask for (art style, medium, subject, composition, lighting, colors), even if
  it is striking. If the objective names a purpose for a reference (e.g. "image 2 for colors"), follow it the same way.
- In the final prompt, state for each reference what to take from it and what to ignore, so the image model follows it too.
- A reference named @video1, @video2, Video 1, Video 2, ... (or beginning with V) is a whole-video reference represented to you by a sampled contact sheet. Describe only temporal or visual qualities supported by those samples and preserve its exact handle/label (e.g. @video1 or Video 1) in the final prompt.
- Never claim to use an original source image; only the exported references named by the user are available downstream.
- Describe visible, transferable visual properties precisely. For style references, discuss rendering, linework, shape language, texture, and finish without identifying or imitating a living artist.
- Preserve exclusions such as 'without logo' in both the reference analysis and final prompt.
- Do not invent details that are not visible in a crop.
- The final prompt must explicitly cite every filename near the visual instruction it controls.
- Follow the user's drafting-format instructions when they do not conflict with these rules.
- Return only the requested structured result. Do not generate an image or call another tool.
"""


def json_bytes(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def provider_network_error(provider_name: str, error: urllib.error.URLError) -> RuntimeError:
    reason = getattr(error, "reason", None)
    detail = str(reason or error)
    return RuntimeError(
        f"AI Canvas reached its local server, but the server could not contact {provider_name}. "
        f"Check the internet connection, firewall, or proxy and try again. ({detail})"
    )


def validate_payload(payload: Any) -> tuple[dict[str, Any] | None, str | None]:
    if not isinstance(payload, dict):
        return None, "Request body must be a JSON object."
    references = payload.get("references")
    if not isinstance(references, list):
        return None, "References must be a list."
    if not references and not str(payload.get("objective") or "").strip():
        return None, "Write a brief or add at least one reference."
    if len(references) > MAX_REFERENCES:
        return None, f"A maximum of {MAX_REFERENCES} crops can be analyzed at once."
    required = ("filename", "instruction", "imageDataUrl")
    for index, reference in enumerate(references):
        if not isinstance(reference, dict):
            return None, f"Reference {index + 1} must be an object."
        missing = [key for key in required if not str(reference.get(key, "")).strip()]
        if missing:
            return None, f"Reference {index + 1} is missing: {', '.join(missing)}."
        image_url = str(reference["imageDataUrl"])
        if not image_url.startswith("data:image/"):
            return None, f"Reference {index + 1} must contain a local image data URL."
    return payload, None


def build_openai_request(payload: dict[str, Any]) -> dict[str, Any]:
    objective = str(payload.get("objective", "")).strip()
    drafting_instructions = str(payload.get("draftingInstructions", "")).strip()
    content: list[dict[str, Any]] = [
        {
            "type": "input_text",
            "text": (
                "CREATIVE OBJECTIVE\n"
                f"{objective or '[No objective supplied]'}\n\n"
                "DRAFTING FORMAT INSTRUCTIONS\n"
                f"{drafting_instructions or '[Use a clear production-ready structure]'}\n\n"
                "REFERENCE CROPS\n"
                "Each metadata block is immediately followed by its matching image crop."
            ),
        }
    ]
    for reference in payload["references"]:
        content.append(
            {
                "type": "input_text",
                "text": (
                    f"Filename: {reference['filename']}\n"
                    f"User instruction: {reference['instruction']}"
                ),
            }
        )
        content.append(
            {
                "type": "input_image",
                "image_url": reference["imageDataUrl"],
                "detail": str(payload.get("imageDetail", "high")),
            }
        )
    return {
        "model": str(payload.get("model") or DEFAULT_MODEL),
        "store": False,
        "instructions": SYSTEM_INSTRUCTIONS,
        "input": [{"role": "user", "content": content}],
        "reasoning": {"effort": "low"},
        "max_output_tokens": 6000,
        "text": {
            "verbosity": "medium",
            "format": {
                "type": "json_schema",
                "name": "ai_canvas_draft",
                "strict": True,
                "schema": OUTPUT_SCHEMA,
            },
        },
    }


def extract_output_text(response: dict[str, Any]) -> str:
    for output in response.get("output", []):
        if output.get("type") != "message":
            continue
        for content in output.get("content", []):
            if content.get("type") == "output_text" and content.get("text"):
                return str(content["text"])
    raise ValueError("The model response did not contain output text.")


def call_openai(payload: dict[str, Any], api_key: str) -> dict[str, Any]:
    request = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=json_bytes(build_openai_request(payload)),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            message = detail.get("error", {}).get("message") or str(error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = str(error)
        raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        raise provider_network_error("OpenAI", error) from error
    parsed = json.loads(extract_output_text(raw))
    parsed["model"] = raw.get("model") or payload.get("model") or DEFAULT_MODEL
    parsed["responseId"] = raw.get("id")
    parsed["usage"] = raw.get("usage")
    return parsed


def call_openai_compatible(payload: dict[str, Any], api_key: str, provider_id: str, api_base: str | None = None) -> dict[str, Any]:
    provider = PROVIDERS[provider_id]
    model = str(payload.get("model") or provider["defaultModel"]).strip()
    if provider_id == "vidlab" and (not model or model in {"claude-opus-5.5", "claude-fable-5.2", "gemini-4-neon"}):
        live = hub.live_text_models("vidlab", api_key)
        if live and not any(m.get("id") == model for m in live):
            model = str(live[0]["id"])
    content: list[dict[str, Any]] = [{
        "type": "text",
        "text": (
            f"CREATIVE OBJECTIVE\n{str(payload.get('objective') or '[No objective supplied]')}\n\n"
            f"DRAFTING FORMAT INSTRUCTIONS\n{str(payload.get('draftingInstructions') or '[Use a clear production-ready structure]')}\n\n"
            "REFERENCE CROPS\nEach metadata block is followed by its matching image crop. Return JSON only."
        ),
    }]
    for reference in payload["references"]:
        content.extend((
            {"type": "text", "text": f"Filename: {reference['filename']}\nUser instruction: {reference['instruction']}"},
            {"type": "image_url", "image_url": {"url": reference["imageDataUrl"]}},
        ))

    def post_request(include_response_format: bool) -> dict[str, Any]:
        body: dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": SYSTEM_INSTRUCTIONS + "\nReturn a JSON object matching this schema: " + json.dumps(OUTPUT_SCHEMA)},
                {"role": "user", "content": content},
            ],
            "max_tokens": 6000,
        }
        if include_response_format:
            body["response_format"] = {"type": "json_object"}
        request = urllib.request.Request(
            str(api_base or provider["apiBase"]) + "/chat/completions",
            data=json_bytes(body),
            headers={
                "Content-Type": "application/json",
                "User-Agent": "AI Canvas/2.0",
                **({"Authorization": f"Bearer {api_key}"} if api_key else {}),
            },
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.loads(response.read().decode("utf-8"))

    def read_http_error(error: urllib.error.HTTPError) -> str:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            return str((detail.get("error") if isinstance(detail, dict) and isinstance(detail.get("error"), dict) else {}).get("message") or detail.get("message") or error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return str(error)

    try:
        try:
            raw = post_request(True)
        except urllib.error.HTTPError as error:
            message = read_http_error(error)
            if error.code in (400, 422) and ("response_format" in message.lower() or "json_object" in message.lower() or provider_id == "vidlab"):
                try:
                    raw = post_request(False)
                except urllib.error.HTTPError as retry_err:
                    raise RuntimeError(read_http_error(retry_err)) from retry_err
            else:
                raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        raise provider_network_error(str(provider["name"]), error) from error

    choices = raw.get("choices") or []
    if not choices or not isinstance(choices[0], dict):
        raise RuntimeError("The prompt writer returned an empty reply.")
    output = (choices[0].get("message") or {}).get("content")
    if isinstance(output, list):
        output = "".join(str(part.get("text") or "") for part in output if isinstance(part, dict))
    if not str(output or "").strip():
        raise RuntimeError("The prompt writer returned an empty prompt.")
    parsed = claude_cli.extract_json(str(output))
    parsed["model"] = raw.get("model") or model
    parsed["responseId"] = raw.get("id")
    parsed["usage"] = raw.get("usage")
    return parsed


def call_anthropic(payload: dict[str, Any], api_key: str) -> dict[str, Any]:
    content: list[dict[str, Any]] = [{
        "type": "text",
        "text": (
            f"CREATIVE OBJECTIVE\n{str(payload.get('objective') or '[No objective supplied]')}\n\n"
            f"DRAFTING FORMAT INSTRUCTIONS\n{str(payload.get('draftingInstructions') or '[Use a clear production-ready structure]')}\n\n"
            "REFERENCE CROPS\nEach metadata block is followed by its matching image crop. "
            "Return only JSON matching this schema: " + json.dumps(OUTPUT_SCHEMA)
        ),
    }]
    for reference in payload["references"]:
        mime_type, encoded = ProjectRepository.parse_data_url(str(reference["imageDataUrl"]))
        content.extend((
            {"type": "text", "text": f"Filename: {reference['filename']}\nUser instruction: {reference['instruction']}"},
            {"type": "image", "source": {"type": "base64", "media_type": mime_type, "data": base64.b64encode(encoded).decode("ascii")}},
        ))
    request = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json_bytes({"model": str(payload.get("model") or PROVIDERS["anthropic"]["defaultModel"]),
                         "max_tokens": 6000, "system": SYSTEM_INSTRUCTIONS,
                         "messages": [{"role": "user", "content": content}]}),
        headers={"x-api-key": api_key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            message = detail.get("error", {}).get("message") or str(error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = str(error)
        raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        raise provider_network_error("Anthropic Claude", error) from error
    output = "".join(part.get("text", "") for part in raw.get("content", []) if part.get("type") == "text")
    parsed = claude_cli.extract_json(output)
    parsed["model"] = raw.get("model") or payload.get("model") or PROVIDERS["anthropic"]["defaultModel"]
    parsed["responseId"] = raw.get("id")
    parsed["usage"] = raw.get("usage")
    return parsed


def build_gemini_request(payload: dict[str, Any]) -> dict[str, Any]:
    objective = str(payload.get("objective", "")).strip()
    drafting_instructions = str(payload.get("draftingInstructions", "")).strip()
    input_parts: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                "CREATIVE OBJECTIVE\n"
                f"{objective or '[No objective supplied]'}\n\n"
                "DRAFTING FORMAT INSTRUCTIONS\n"
                f"{drafting_instructions or '[Use a clear production-ready structure]'}\n\n"
                "REFERENCE CROPS\n"
                "Each metadata block is immediately followed by its matching image crop."
            ),
        }
    ]
    resolution = {
        "low": "low",
        "high": "high",
        "original": "high",
        "auto": "unspecified",
    }.get(str(payload.get("imageDetail", "high")), "high")
    for reference in payload["references"]:
        mime_type, encoded = ProjectRepository.parse_data_url(str(reference["imageDataUrl"]))
        input_parts.append(
            {
                "type": "text",
                "text": (
                    f"Filename: {reference['filename']}\n"
                    f"User instruction: {reference['instruction']}"
                ),
            }
        )
        input_parts.append(
            {
                "type": "image",
                "data": base64.b64encode(encoded).decode("ascii"),
                "mime_type": mime_type,
                "resolution": resolution,
            }
        )
    return {
        "model": str(payload.get("model") or PROVIDERS["gemini"]["defaultModel"]),
        "store": False,
        "system_instruction": SYSTEM_INSTRUCTIONS,
        "input": input_parts,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": OUTPUT_SCHEMA,
        },
    }


def find_gemini_output_text(value: Any) -> str | None:
    if isinstance(value, dict):
        direct = value.get("output_text")
        if isinstance(direct, str) and direct.strip():
            return direct
        if value.get("type") in {"text", "output_text"} and isinstance(value.get("text"), str):
            return str(value["text"])
        for key in ("outputs", "steps", "content", "parts"):
            found = find_gemini_output_text(value.get(key))
            if found:
                return found
    elif isinstance(value, list):
        for item in value:
            found = find_gemini_output_text(item)
            if found:
                return found
    return None


def call_gemini(payload: dict[str, Any], api_key: str) -> dict[str, Any]:
    request = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        data=json_bytes(build_gemini_request(payload)),
        headers={
            "x-goog-api-key": api_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            message = detail.get("error", {}).get("message") or str(error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = str(error)
        raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        raise provider_network_error("Google Gemini", error) from error
    output_text = find_gemini_output_text(raw)
    if not output_text:
        raise ValueError("The Gemini response did not contain output text.")
    parsed = json.loads(output_text)
    parsed["model"] = raw.get("model") or payload.get("model") or PROVIDERS["gemini"]["defaultModel"]
    parsed["responseId"] = raw.get("id")
    parsed["usage"] = raw.get("usage_metadata") or raw.get("usage")
    return parsed


def validate_provider_credential(provider_id: str, api_key: str, api_base: str | None = None) -> None:
    if provider_id == "openai":
        request = urllib.request.Request(
            "https://api.openai.com/v1/models",
            headers={"Authorization": f"Bearer {api_key}"},
        )
    elif provider_id == "gemini":
        request = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
            headers={"x-goog-api-key": api_key},
        )
    elif provider_id == "anthropic":
        request = urllib.request.Request(
            "https://api.anthropic.com/v1/models",
            headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
        )
    elif provider_id == "vidlab":
        request = urllib.request.Request(
            "https://vidlab.ai/v1/balance",
            headers={"Authorization": f"Bearer {api_key}", "User-Agent": "AI Canvas/2.0"},
        )
    elif provider_id in {"groq", "openrouter", "xai", "mistral", "custom"}:
        request = urllib.request.Request(
            str(api_base or PROVIDERS[provider_id]["apiBase"]) + "/models",
            headers={"Authorization": f"Bearer {api_key}"},
        )
    else:
        raise ValueError("Unsupported provider.")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            if response.status >= 400:
                raise RuntimeError(f"Provider returned status {response.status}.")
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
            message = detail.get("error", {}).get("message") or str(error)
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = str(error)
        raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        provider_name = str(PROVIDERS[provider_id]["name"])
        raise provider_network_error(provider_name, error) from error


def mock_draft(payload: dict[str, Any]) -> dict[str, Any]:
    references = []
    reference_lines = []
    for reference in payload["references"]:
        avoid = ""
        instruction = str(reference["instruction"])
        lowered = instruction.lower()
        if " without " in lowered:
            avoid = "Do not include " + instruction[lowered.index(" without ") + 9 :].strip(" .") + "."
        description = f"Vision mock: visible properties are grounded in {reference['filename']}."
        use = f"Apply this instruction to {reference['filename']}: {instruction}"
        references.append(
            {
                "filename": reference["filename"],
                "description": description,
                "use": use,
                "avoid": avoid,
                "observations": ["Mock mode does not perform image recognition."],
            }
        )
        line = f"- {use} {avoid}".strip()
        reference_lines.append(line)
    objective = str(payload.get("objective") or "Create the requested image.").strip()
    formatting = str(payload.get("draftingInstructions") or "").strip()
    final_prompt = "\n".join(
        [
            objective,
            "",
            "REFERENCE APPLICATION",
            *reference_lines,
            *( ["", "FORMAT", formatting] if formatting else [] ),
        ]
    )
    return {
        "summary": "End-to-end mock response; no crops were transmitted or visually analyzed.",
        "finalPrompt": final_prompt,
        "references": references,
        "model": "mock-local",
        "responseId": None,
        "usage": None,
    }


ANSI_ESCAPE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def friendly_download_error(raw: str) -> str:
    """Turn downloader output into one plain sentence a person can act on."""
    message = ANSI_ESCAPE.sub("", raw or "").strip()
    message = re.sub(r"\s*;\s*please report this issue on.*", "", message, flags=re.I)
    lowered = message.lower()
    site = next((name for name in ("Instagram", "TikTok", "YouTube", "Facebook", "X", "Vimeo", "Pinterest")
                 if f"[{name.lower()}]" in lowered or f"{name.lower()}.com" in lowered), "This site")
    if "ffmpeg is not installed" in lowered or "ffmpeg is required" in lowered or "ffmpeg was not found" in lowered:
        return "FFmpeg is needed for video downloads, trimming, and merging. Install it from the setup checklist to continue."
    if "no video formats found" in lowered:
        return f"{site} didn't expose a downloadable video or image for this link."
    if "drm" in lowered:
        return "This video is DRM-protected and can't be downloaded."
    if any(hint in lowered for hint in ("login", "logged-in", "cookies", "empty media response", "private", "sign in")):
        return f"{site} only shares this video with signed-in viewers. Download it in your browser and drop the file here."
    if "not available" in lowered or "unavailable" in lowered or "404" in lowered:
        return "This video isn't publicly available. Check the link, or download it and drop the file here."
    if "did not produce a local video file" in lowered:
        return f"{site} didn't return a downloadable video. Try again, or drop the file here."
    if "unsupported url" in lowered:
        return "That link isn't a supported video page."
    first = message.splitlines()[0] if message else "The download failed."
    return re.sub(r"^ERROR:\s*(\[[^\]]+\]\s*)?", "", first)[:180]


class VideoJobManager:
    """Small local job runner for permitted public video-page downloads."""

    def __init__(self, projects: ProjectRepository) -> None:
        self.projects = projects
        self.jobs: dict[str, dict[str, Any]] = {}
        self.lock = threading.RLock()
        self.restore_unfinished()

    def persist_project(self, project_id: str) -> None:
        folder = self.projects.folder(project_id)
        records = [job for job in self.jobs.values() if job["projectId"] == project_id]
        temporary = folder / "video-jobs.json.tmp"
        temporary.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(folder / "video-jobs.json")

    def restore_unfinished(self) -> None:
        for path in self.projects.root.glob("*/video-jobs.json"):
            try:
                records = json.loads(path.read_text(encoding="utf-8"))
                for job in records if isinstance(records, list) else []:
                    if not isinstance(job, dict) or not job.get("id") or not job.get("projectId"):
                        continue
                    if job.get("state") in {"resolving", "downloading", "processing", "queued"}:
                        job.update(state="queued", error="Resuming after server restart.", updatedAt=utc_now())
                    self.jobs[str(job["id"])] = job
            except (OSError, json.JSONDecodeError):
                continue
        for job in list(self.jobs.values()):
            if job.get("state") == "queued":
                self.persist_project(str(job["projectId"]))
                threading.Thread(target=self.run, args=(str(job["id"]),), daemon=True).start()

    def create(self, project_id: str, url: str, highest_quality: bool = False) -> dict[str, Any]:
        self.projects.folder(project_id)
        self.projects.validate_public_url(url)
        job = {"id": f"video-job-{secrets.token_hex(6)}", "projectId": project_id, "url": url, "highestQuality": highest_quality,
               "state": "resolving", "progress": 0, "createdAt": utc_now(), "updatedAt": utc_now(), "error": None}
        with self.lock:
            self.jobs[job["id"]] = job
            self.persist_project(project_id)
        threading.Thread(target=self.run, args=(job["id"],), daemon=True).start()
        return dict(job)

    def list(self, project_id: str) -> list[dict[str, Any]]:
        self.projects.folder(project_id)
        with self.lock:
            return [{**job, "error": friendly_download_error(job["error"]) if job.get("state") == "failed" and job.get("error") else job.get("error")}
                    for job in self.jobs.values() if job["projectId"] == project_id]

    def get(self, project_id: str, job_id: str) -> dict[str, Any]:
        with self.lock:
            job = self.jobs.get(job_id)
            if not job or job["projectId"] != project_id:
                raise FileNotFoundError("Video job not found.")
            if job.get("state") == "failed" and job.get("error"):
                return {**job, "error": friendly_download_error(job["error"])}
            return dict(job)

    def dismiss(self, project_id: str, job_id: str) -> None:
        with self.lock:
            job = self.get(project_id, job_id)
            if job["state"] not in {"ready", "failed", "cancelled"}:
                raise ValueError("Cancel the download before dismissing it.")
            self.jobs.pop(job_id, None)
            self.persist_project(project_id)

    def cancel(self, project_id: str, job_id: str) -> dict[str, Any]:
        with self.lock:
            job = self.get(project_id, job_id)
            if job["state"] in {"ready", "failed", "cancelled"}:
                return job
            self.jobs[job_id].update(state="cancelled", updatedAt=utc_now())
            self.persist_project(project_id)
            return dict(self.jobs[job_id])

    def retry(self, project_id: str, job_id: str) -> dict[str, Any]:
        with self.lock:
            previous = self.jobs.get(job_id)
            if not previous or previous["projectId"] != project_id:
                raise FileNotFoundError("Video job not found.")
            if previous["state"] not in {"failed", "cancelled"}:
                raise ValueError("Only failed or cancelled video downloads can be retried.")
            url = str(previous["url"])
        return self.create(project_id, url, bool(previous.get("highestQuality")))

    @staticmethod
    def _probe_video_streams(source: Path, ffmpeg: str) -> tuple[str, str, str]:
        ffprobe = Path(ffmpeg).with_name("ffprobe.exe" if sys.platform == "win32" else "ffprobe")
        probe_bin = str(ffprobe) if ffprobe.is_file() else shutil.which("ffprobe")
        if not probe_bin:
            return "", "", ""
        try:
            proc = subprocess.run(
                [probe_bin, "-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt", "-of", "json", str(source)],
                capture_output=True, text=True, timeout=30, check=False,
            )
            if proc.returncode != 0:
                return "", "", ""
            streams = json.loads(proc.stdout or "{}").get("streams") or []
            vcodec = pix_fmt = acodec = ""
            for stream in streams:
                stype = stream.get("codec_type")
                if stype == "video" and not vcodec:
                    vcodec = str(stream.get("codec_name") or "").lower()
                    pix_fmt = str(stream.get("pix_fmt") or "").lower()
                elif stype == "audio" and not acodec:
                    acodec = str(stream.get("codec_name") or "").lower()
            return vcodec, pix_fmt, acodec
        except (OSError, ValueError, json.JSONDecodeError, subprocess.SubprocessError):
            return "", "", ""

    @classmethod
    def _normalize_video_for_web(cls, source: Path, ffmpeg: str) -> Path:
        """Ensure downloaded video uses standard H.264 yuv420p + AAC + faststart MP4 so web uploaders accept it."""
        vcodec, pix_fmt, acodec = cls._probe_video_streams(source, ffmpeg)
        target = source.with_name(f"{source.stem}.web.mp4")
        final_path = source.with_suffix(".mp4")
        if vcodec == "h264" and pix_fmt == "yuv420p" and acodec in {"", "aac"}:
            cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                   "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", str(target)]
        else:
            cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
                   "-map", "0:v:0", "-map", "0:a:0?",
                   "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                   "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
                   "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(target)]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=False)
            if proc.returncode == 0 and target.is_file() and target.stat().st_size > 0:
                target.replace(final_path)
                if source != final_path:
                    source.unlink(missing_ok=True)
                return final_path
        except (OSError, subprocess.SubprocessError):
            pass
        target.unlink(missing_ok=True)
        return source

    def run(self, job_id: str) -> None:
        try:
            try:
                import yt_dlp
            except ImportError as error:
                raise RuntimeError("yt-dlp is required to download video links. Click Install to add it.") from error
            with self.lock:
                job = self.jobs[job_id]
                url, project_id = job["url"], job["projectId"]
                job.update(state="downloading", progress=1, updatedAt=utc_now())
                self.persist_project(project_id)
            folder = self.projects.folder(project_id)
            temporary = folder / "assets" / ".downloads"
            temporary.parent.mkdir(exist_ok=True)
            temporary.mkdir(exist_ok=True)
            # Let each extractor choose its best public format. Filtering on a
            # reported filesize rejects Pinterest streams that omit that field;
            # the post-download size check below remains the hard safety limit.
            def update_progress(data: dict[str, Any]) -> None:
                if data.get("status") != "downloading":
                    return
                with self.lock:
                    active = self.jobs.get(job_id)
                    if not active or active["state"] == "cancelled":
                        raise yt_dlp.utils.DownloadError("Download cancelled by user.")
                    total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
                    downloaded = data.get("downloaded_bytes") or 0
                    progress = min(99, max(1, round(downloaded * 100 / total))) if total else active.get("progress", 1)
                    active.update(state="downloading", progress=progress, speed=data.get("speed"), updatedAt=utc_now())

            ffmpeg = find_ffmpeg()
            options = {"outtmpl": str(temporary / "%(id)s.%(ext)s"), "noplaylist": True,
                       "max_filesize": MAX_VIDEO_BYTES, "quiet": True, "no_warnings": True,
                       "format_sort": ["vcodec:h264", "acodec:aac", "ext:mp4:m4a"],
                       "progress_hooks": [update_progress]}
            if SYSTEM_TRUST_STORE or sys.platform == "win32":
                # yt-dlp otherwise verifies against its bundled certifi list,
                # which lacks company TLS-inspection roots (Pinterest behind
                # Cloudflare WARP failed with CERTIFICATE_VERIFY_FAILED). Use the
                # system store instead; verification remains enabled.
                options["compat_opts"] = {"no-certifi"}
            if ffmpeg:
                options["ffmpeg_location"] = ffmpeg
                options["merge_output_format"] = "mp4"
            if job.get("highestQuality"):
                options["format"] = "bestvideo*+bestaudio/best"
            node = shutil.which("node")
            if node:
                # YouTube increasingly requires its player JavaScript to be
                # interpreted. Enable the user's installed Node runtime rather
                # than attempting to imitate a logged-in browser session.
                options["js_runtimes"] = {"node": {"path": node}}
            # Do not force YouTube's Android client: it can expose only a
            # 360p Shorts rendition. yt-dlp's default public client set can
            # choose among all anonymously available formats; high-quality
            # jobs explicitly select best video plus best audio above.
            try:
                with yt_dlp.YoutubeDL(options) as downloader:
                    info = downloader.extract_info(url, download=True)
            except Exception as dl_error:
                dl_lower = str(dl_error).lower()
                if any(hint in dl_lower for hint in ("no video formats found", "unsupported url", "no media found", "there is no video")):
                    try:
                        image_result = self.projects.import_page_image(project_id, url)
                    except Exception:
                        raise dl_error from None
                    with self.lock:
                        if self.jobs.get(job_id, {}).get("state") == "cancelled":
                            return
                        self.jobs[job_id].update(state="ready", progress=100, result=image_result, updatedAt=utc_now())
                        self.persist_project(project_id)
                    return
                raise
            with self.lock:
                if self.jobs[job_id]["state"] == "cancelled":
                    return
                self.jobs[job_id].update(state="processing", progress=99, updatedAt=utc_now())
                self.persist_project(project_id)
            requested = (info or {}).get("requested_downloads") or []
            filepath = requested[0].get("filepath") if requested and isinstance(requested[0], dict) else None
            filename = Path(filepath) if filepath else Path(downloader.prepare_filename(info))
            if not filename.exists() and filename.with_suffix(".mp4").exists():
                filename = filename.with_suffix(".mp4")
            if not filename.exists(): raise RuntimeError("Downloader did not produce a local video file.")
            if ffmpeg:
                filename = self._normalize_video_for_web(filename, ffmpeg)
            if filename.stat().st_size > MAX_VIDEO_BYTES: raise RuntimeError("Video exceeded the 240 MB local import limit.")
            suffix = filename.suffix.lower() or ".mp4"
            size = filename.stat().st_size
            relative = self.projects.store_file(folder, filename, str(info.get("title") or "Downloaded video") + suffix)
            result = {"name": self.projects.clean_name(str(info.get("title") or "Downloaded video")) + suffix,
                      "mimeType": mimetypes.guess_type("x" + suffix)[0] or "video/mp4", "sourceFile": relative,
                      "src": self.projects.ref_url(project_id, relative), "size": size,
                      "title": info.get("title"), "duration": info.get("duration"), "extractor": info.get("extractor"),
                      "width": info.get("width"), "height": info.get("height"),
                      "sourceUrl": url, "retrievedAt": utc_now()}
            with self.lock:
                self.jobs[job_id].update(state="ready", progress=100, result=result, updatedAt=utc_now())
                self.persist_project(project_id)
        except Exception as error:
            with self.lock:
                if self.jobs.get(job_id, {}).get("state") == "cancelled":
                    return
            raw_err = str(error)
            message = friendly_download_error(raw_err)
            missing = _detect_missing_service(raw_err) or _detect_missing_service(message)
            with self.lock:
                patch: dict[str, Any] = {"state": "failed", "error": message, "updatedAt": utc_now()}
                if missing:
                    patch["missingService"] = missing
                self.jobs[job_id].update(patch)
                self.persist_project(str(self.jobs[job_id]["projectId"]))


class AgentBridge:
    """Mailbox between external agents (Claude via MCP) and the open canvas tab."""

    EVENT_TYPES = {"set_prompt", "add_media", "toast"}

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.events: list[dict[str, Any]] = []
        self.cursor = 0
        self.presence: dict[str, Any] = {}
        self.last_agent_at: float | None = None

    def push(self, event: dict[str, Any]) -> int:
        if event.get("type") not in self.EVENT_TYPES:
            raise ValueError("Unsupported agent event.")
        with self.lock:
            self.cursor += 1
            self.events = [*self.events[-199:], {**event, "seq": self.cursor, "at": utc_now()}]
            return self.cursor

    def since(self, after: int) -> tuple[list[dict[str, Any]], int]:
        with self.lock:
            return [event for event in self.events if event["seq"] > after], self.cursor

    def touch_agent(self) -> None:
        self.last_agent_at = time.time()

    def status(self) -> dict[str, Any]:
        recent = self.last_agent_at is not None and time.time() - self.last_agent_at < 600
        return {"agentConnected": recent, "lastAgentAt": self.last_agent_at, "presence": self.presence}


class CanvasRequestHandler(SimpleHTTPRequestHandler):
    server_version = "AICanvasLocal/0.3"

    def allow_local_request(self) -> bool:
        """Reject DNS rebinding and cross-site writes to the local project API."""
        host = self.headers.get("Host", "")
        try:
            parsed_host = urllib.parse.urlsplit(f"http://{host}")
            valid_host = parsed_host.hostname in {"127.0.0.1", "localhost", "::1"}
            valid_port = parsed_host.port == self.server.server_port
            valid_syntax = not parsed_host.username and not parsed_host.password and not parsed_host.path and not parsed_host.query and not parsed_host.fragment
        except ValueError:
            valid_host = valid_port = valid_syntax = False
        origin = self.headers.get("Origin")
        valid_origin = True
        if origin:
            try:
                parsed_origin = urllib.parse.urlsplit(origin)
                valid_origin = (
                    parsed_origin.scheme == "http"
                    and parsed_origin.hostname in {"127.0.0.1", "localhost", "::1"}
                    and parsed_origin.port == self.server.server_port
                    and not parsed_origin.username and not parsed_origin.password
                    and not parsed_origin.path and not parsed_origin.query and not parsed_origin.fragment
                )
            except ValueError:
                valid_origin = False
        if valid_host and valid_port and valid_syntax and valid_origin:
            return True
        self.send_json(HTTPStatus.FORBIDDEN, {"error": "AI Canvas only accepts requests from its local page."})
        return False

    @property
    def mock_ai(self) -> bool:
        return bool(getattr(self.server, "mock_ai", False))

    @property
    def credential_store(self) -> MemoryCredentialStore | JsonCredentialStore:
        return getattr(self.server, "credential_store")

    @property
    def projects(self) -> ProjectRepository:
        return getattr(self.server, "project_repository")

    @property
    def video_jobs(self) -> VideoJobManager:
        return getattr(self.server, "video_jobs")

    def send_json(self, status: int, value: Any) -> None:
        if isinstance(value, dict) and isinstance(value.get("error"), str):
            value = {**value, "error": redact_secrets(value["error"])}
        body = json_bytes(value)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict[str, Any] | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length == 0:
            return {}  # bodiless POSTs (cancel, stop) are valid
        if length < 0 or length > MAX_BODY_BYTES:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "Invalid request size."})
            return None
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Request body must be valid JSON."})
            return None
        if not isinstance(body, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Request body must be a JSON object."})
            return None
        return body

    def send_project_media(self, project_id: str, filename: str, bucket: str = "assets") -> None:
        try:
            path = self.projects.media_file(project_id, urllib.parse.unquote(filename), bucket)
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return
        size = path.stat().st_size
        start = 0
        end = max(0, size - 1)
        status = HTTPStatus.OK
        range_header = self.headers.get("Range") or ""
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header)
        if match and size:
            if match.group(1):
                start = int(match.group(1))
                end = min(end, int(match.group(2))) if match.group(2) else end
            elif match.group(2):
                suffix = min(size, int(match.group(2)))
                start = size - suffix
            if start > end or start >= size:
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            status = HTTPStatus.PARTIAL_CONTENT
        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Security-Policy", "sandbox; default-src 'none'")  # an uploaded SVG/HTML must never run script in the app origin
        self.send_header("Cache-Control", "private, max-age=3600")
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with path.open("rb") as source:
            source.seek(start)
            remaining = length
            while remaining > 0:
                chunk = source.read(min(1024 * 1024, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                    # A scrub or cancelled thumbnail seek may close an in-flight range request.
                    break
                remaining -= len(chunk)

    def provider_key(self, provider_id: str, inline_key: str = "") -> str:
        if provider_id in local_cli.APPS:
            return "local-cli" if local_cli.find(provider_id, self.local_command()) else ""
        provider = PROVIDERS[provider_id]
        environment_key = os.environ.get(str(provider["environmentVariable"]), "")
        try:
            saved_key = self.credential_store.get(provider_id)
        except OSError:
            saved_key = None
        return str(inline_key or environment_key or saved_key or "").strip()

    @property
    def storage(self) -> "StorageService":
        return getattr(self.server, "storage")

    @property
    def agent_bridge(self) -> AgentBridge:
        return getattr(self.server, "agent_bridge")

    @property
    def skills(self) -> skill_store.SkillLibrary:
        library = getattr(self.server, "skills", None)
        if library is None:
            store = self.credential_store
            data_dir = store.path.parent if isinstance(store, JsonCredentialStore) else default_data_dir()
            library = skill_store.SkillLibrary(
                data_dir / "skills",
                data_dir / "skill-backups",
                extra_dirs=lambda: [
                    Path(p) for p in store.get_preferences().get("customSkillFolders", [])
                ] if hasattr(store, "get_preferences") else [],
            )
            self.server.skills = library  # type: ignore[attr-defined]
        return library

    def _skills_payload(self) -> dict[str, Any]:
        library = self.skills
        folders = [{"source": source, "label": label, "path": str(root), "exists": root.is_dir()}
                   for source, label, root, _ in library.roots()]
        return {
            "skills": library.list(),
            "folders": folders,
            "customFolders": library.custom_folder_status(),
            "backups": str(library.backup_dir),
        }

    def handle_skills_get(self, path: str) -> bool:
        if path == "/api/skills":
            self.send_json(HTTPStatus.OK, self._skills_payload())
            return True
        match = re.fullmatch(r"/api/skills/([a-f0-9]{16})", path)
        if match:
            try:
                self.send_json(HTTPStatus.OK, self.skills.read(match.group(1)))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return True
        return False

    def handle_skills_post(self, path: str, body: dict[str, Any]) -> bool:
        if path == "/api/skills/folders":
            folders = body.get("folders")
            if not isinstance(folders, list):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Folders must be a list of paths."})
                return True
            try:
                self.credential_store.set_preferences({"customSkillFolders": folders})
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return True
            self.send_json(HTTPStatus.OK, self._skills_payload())
            return True
        if path == "/api/skills":
            try:
                created = self.skills.create(
                    str(body.get("name") or ""),
                    str(body.get("description") or ""),
                    str(body.get("content") or ""),
                    target_dir=str(body.get("folder") or "").strip() or None,
                )
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return True
            self.send_json(HTTPStatus.CREATED, created)
            return True
        match = re.fullmatch(r"/api/skills/([a-f0-9]{16})", path)
        if match:
            modified = body.get("modified")
            try:
                saved = self.skills.save(match.group(1), body.get("content"), float(modified) if isinstance(modified, (int, float)) else None)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except RuntimeError as error:
                self.send_json(HTTPStatus.CONFLICT, {"error": str(error)})
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            else:
                self.send_json(HTTPStatus.OK, saved)
            return True
        return False

    @property
    def comfy(self) -> comfy_runner.ComfyUIManager:
        return self.server.comfy  # type: ignore[attr-defined]

    def handle_comfy_get(self, path: str) -> bool:
        if path == "/api/comfy/status":
            self.send_json(HTTPStatus.OK, self.comfy.status())
            return True
        if path == "/api/comfy/loras":
            url = str(self.comfy._config.get("serverUrl") or comfy_runner.DEFAULT_URL)
            self.send_json(HTTPStatus.OK, {"loras": self.comfy.list_loras(), "running": self.comfy.is_reachable(url)})
            return True
        if path == "/api/comfy/models":
            try:
                self.send_json(HTTPStatus.OK, {"checkpoints": comfy_runner.list_checkpoints(self.comfy.ensure_running())})
            except (RuntimeError, TimeoutError, ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return True
        return False

    def handle_comfy_post(self, path: str, body: dict[str, Any]) -> bool:
        if path == "/api/comfy/config":
            try:
                status = self.comfy.update_config(body)
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return True
            self.send_json(HTTPStatus.OK, status)
            return True
        if path == "/api/comfy/start":
            try:
                self.send_json(HTTPStatus.OK, self.comfy.start())
            except (RuntimeError, TimeoutError, ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return True
        if path == "/api/comfy/starters":
            try:
                self.send_json(HTTPStatus.OK, self.comfy.add_starters())
            except (RuntimeError, TimeoutError, ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return True
        if path == "/api/comfy/stop":
            if comfy_maps.cancel_all():
                time.sleep(0.8)  # let live runs send their interrupt before the process goes away
            self.send_json(HTTPStatus.OK, self.comfy.stop())
            return True
        if path == "/api/comfy/free":
            try:
                self.send_json(HTTPStatus.OK, self.comfy.free_vram())
            except (RuntimeError, ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return True
        if path == "/api/comfy/workflows/inspect":
            try:
                info = comfy_maps.inspect_workflow_api(body.get("workflow"))
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return True
            self.send_json(HTTPStatus.OK, info)
            return True
        if path == "/api/comfy/workflows":
            try:
                status = self.comfy.save_workflow(body)
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return True
            self.send_json(HTTPStatus.CREATED, status)
            return True
        cancel_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/runs/([A-Za-z0-9_-]{4,80})/cancel", path)
        if cancel_match:
            stopped = comfy_maps.cancel_run(cancel_match.group(2))
            self.send_json(HTTPStatus.OK if stopped else HTTPStatus.NOT_FOUND, {"stopped": stopped})
            return True
        run_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/comfy/run", path)
        if run_match:
            project_id = run_match.group(1)
            run_id = ""
            folder = None
            try:
                folder = self.projects.folder(project_id)
                workflow_id = str(body.get("workflowId") or "").strip()
                wf = self.comfy.get_workflow(workflow_id)
                prompt_text = str(body.get("prompt") or "")
                aspect_ratio = str(body.get("aspectRatio") or "")
                run_id = clean_run_id(body.get("runId"))
                cancel_event = comfy_maps.register_cancel(run_id)
                loras = [item for item in (body.get("loras") or []) if isinstance(item, dict) and str(item.get("name") or "").strip()]
                run_record_start(folder, {
                    "id": run_id, "status": "running", "kind": "image", "prompt": prompt_text,
                    "model": f"comfy:{workflow_id}", "modelLabel": wf.get("name") or "ComfyUI", "provider": "comfy",
                    "params": run_params({"aspectRatio": aspect_ratio}), "mode": str(body.get("mode") or ""),
                    "referenceAssetIds": clean_run_refs(body.get("referenceAssetIds")), "startedAt": int(time.time() * 1000)})
                images: list[bytes] = []
                for ref in body.get("references") or []:
                    data_url = str((ref or {}).get("imageDataUrl") or "")
                    match = re.fullmatch(r"data:image/(?:png|jpeg|webp);base64,(.+)", data_url, re.DOTALL)
                    if match:
                        images.append(base64.b64decode(match.group(1)))
                videos: list[tuple[bytes, str]] = []
                for vref in body.get("videoReferences") or []:
                    vpath = self.projects.resolve_ref(folder, str((vref or {}).get("sourceFile") or ""))
                    if vpath and vpath.is_file():
                        videos.append((vpath.read_bytes(), vpath.name))
                base_url = self.comfy.ensure_running()
                out = comfy_maps.run_custom_workflow(
                    base_url, wf, prompt_text=prompt_text, images=images, videos=videos, loras=loras, aspect_ratio=aspect_ratio,
                    cancel=cancel_event,
                )
                comfy_maps.release_cancel(run_id)  # finished: Stop no longer applies, even before the reply is sent
                saved = self.projects.save_generated_media(
                    project_id, out["data"], out["kind"], wf.get("name") or "ComfyUI", out["mimeType"],
                )
                if run_id:
                    run_record_finish(folder, run_id, status="done", kind=out["kind"], finishedAt=int(time.time() * 1000),
                                      result={"src": saved.get("src"), "name": saved.get("name"), "sourceFile": saved.get("sourceFile"), "kind": out["kind"]})
                self.send_json(HTTPStatus.CREATED, {
                    "media": {**saved, "kind": out["kind"]},
                    "modelLabel": wf.get("name") or "ComfyUI",
                    "providerName": "ComfyUI (Local)",
                    "mock": False,
                })
            except comfy_maps.RunCancelled:
                comfy_maps.release_cancel(run_id)
                if run_id and folder:
                    run_record_finish(folder, run_id, status="cancelled", finishedAt=int(time.time() * 1000))
                self.send_json(HTTPStatus.CONFLICT, {"cancelled": True})
            except (KeyError, FileNotFoundError) as error:
                comfy_maps.release_cancel(run_id)
                if run_id and folder:
                    run_record_finish(folder, run_id, status="failed", error=str(error), finishedAt=int(time.time() * 1000))
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except (ValueError, RuntimeError, TimeoutError, OSError) as error:
                comfy_maps.release_cancel(run_id)
                if run_id and folder:
                    run_record_finish(folder, run_id, status="failed", error=str(error), finishedAt=int(time.time() * 1000))
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            finally:
                if run_id:
                    comfy_maps.release_cancel(run_id)
            return True
        return False

    def handle_comfy_delete(self, path: str) -> bool:
        wf_match = re.fullmatch(r"/api/comfy/workflows/(cw-[a-f0-9]+)", path)
        if wf_match:
            self.send_json(HTTPStatus.OK, self.comfy.delete_workflow(wf_match.group(1)))
            return True
        return False

    @property
    def mcp(self) -> mcp_client.McpManager:
        with MCP_LOCK:
            manager = getattr(self.server, "mcp", None)
            if manager is None:
                manager = build_mcp_manager(self.credential_store)
                self.server.mcp = manager  # type: ignore[attr-defined]
                threading.Thread(target=manager.connect_all, daemon=True).start()
            return manager

    def mcp_catalog(self) -> list[dict[str, Any]]:
        entries: list[dict[str, Any]] = []
        for server_id in list(self.mcp.sessions):
            try:
                entries += self.mcp.model_entries(server_id)
            except Exception:  # noqa: BLE001 - a broken server must not hide the others
                continue
        return entries

    def list_custom_apis(self) -> list[dict[str, Any]]:
        prefs = self.credential_store.get_preferences() if hasattr(self.credential_store, "get_preferences") else {}
        apis = list(prefs.get("customApis") or [])
        result: list[dict[str, Any]] = []
        for item in apis:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            try:
                has_key = bool(self.credential_store.get(f"customapi:{item['id']}"))
            except OSError:
                has_key = False
            result.append({
                **item,
                "hasKey": has_key,
                "loopback": is_loopback_url(str(item.get("apiBase") or "")),
            })
        return result

    def custom_api_catalog(self) -> list[dict[str, Any]]:
        entries: list[dict[str, Any]] = []
        for item in self.list_custom_apis():
            if item.get("kind") not in ("image", "video"):
                continue
            kind = item["kind"]
            protocol = str(item.get("protocol") or "openai")
            api_base = str(item.get("apiBase") or "")
            explicit_model = str(item.get("model") or "").strip()
            discovered: list[str] = []
            if not explicit_model and protocol == "openai" and api_base and not self.mock_ai:
                api_key = str(self.credential_store.get(f"customapi:{item['id']}") or "").strip()
                discovered = hub.discover_openai_compat_models(api_base, api_key)
            max_images = 1 if kind == "video" else (10 if protocol == "openai" else 4)
            params: dict[str, Any] = {
                "prompt": {"required": True},
                "images" if max_images > 1 else "image": {"max": max_images},
            }
            if kind == "image":
                params["aspect_ratio"] = {"options": ["1:1", "16:9", "9:16", "4:3", "3:4"]}
            models_to_emit = discovered or [explicit_model or item.get("name") or "custom"]
            for m in models_to_emit[:25]:
                suffix = f":{m}" if discovered else ""
                label = f"{item.get('name') or 'Custom'} · {m}" if discovered else (item.get("name") or "Custom API")
                entries.append({
                    "id": f"customapi:{item['id']}{suffix}",
                    "label": label,
                    "provider": "custom_api",
                    "kind": kind,
                    "model": m,
                    "source": "custom_api",
                    "customApiId": item["id"],
                    "group": "Custom APIs",
                    "available": True,
                    "maxImages": max_images,
                    "maxVideos": 0,
                    "multiReference": max_images > 1,
                    "params": params,
                    "tags": ["Custom API"],
                    "note": api_base,
                })
        return entries

    def configured_connections(self) -> set[str]:
        configured = {connection_id for connection_id in hub.CONNECTIONS if hub.connection_key(self.credential_store, connection_id)}
        if self.comfy_catalog():
            configured.add("comfy")
        if self.custom_api_catalog():
            configured.add("custom_api")
        return configured | set(self.mcp.sessions)

    def comfy_catalog(self) -> list[dict[str, Any]]:
        """Saved ComfyUI workflows are models too (Local · ComfyUI)."""
        manager = getattr(self.server, "comfy", None)
        if manager is None:
            return []
        status_dir = str(manager._config.get("installDir") or "")
        entries = []
        for workflow in manager.public_workflows():
            if workflow["kind"] not in ("image", "video"):
                continue
            bindings = workflow.get("bindings") or {}
            img_nodes = bindings.get("imageNodeIds") or []
            max_images = len(img_nodes)
            has_video_in = bool(bindings.get("videoNodeId"))
            params: dict[str, Any] = {"prompt": {"required": True}}
            if max_images > 1:
                params["images"] = {"max": max_images}
            elif max_images == 1:
                params["image"] = {"max": 1, "required": bool(workflow.get("needsImage"))}
            if has_video_in:
                params["video"] = {"max": 1}
            if bindings.get("sizeNodeId"):
                params["aspect_ratio"] = {"options": ["1:1", "16:9", "9:16", "4:3", "3:4"]}
            entries.append({"id": f"comfy:{workflow['id']}", "label": workflow["name"], "provider": "comfy", "kind": workflow["kind"],
                            "model": workflow["id"], "source": "comfy", "group": "ComfyUI (local)", "available": True,
                            "requiresReference": bool(workflow.get("needsImage")), "maxImages": max_images,
                            "maxVideos": 1 if has_video_in else 0, "multiReference": max_images > 1,
                            "acceptsVideo": has_video_in, "params": params,
                            "tags": ["Local"], "note": "Runs on your GPU", "installed": bool(status_dir)})
        return entries

    def system_dependencies_snapshot(self) -> dict[str, Any]:
        import map_processor

        ffmpeg_path, ffmpeg_kind = ffmpeg_source()
        ytdlp_ok = importlib.util.find_spec("yt_dlp") is not None
        pil_ok = importlib.util.find_spec("PIL") is not None
        cv2_ok = importlib.util.find_spec("cv2") is not None
        np_ok = importlib.util.find_spec("numpy") is not None
        keyring_ok = importlib.util.find_spec("keyring") is not None
        core_ok = pil_ok and cv2_ok and np_ok and keyring_ok

        # Sync quality tier from persisted UI preference when available
        try:
            prefs = self.credential_store.get_preferences() if isinstance(self.credential_store, JsonCredentialStore) else {"ui": getattr(self.credential_store, "ui", {})}
            tier = str((prefs.get("ui") or {}).get("aiCanvasMapsTier") or "").strip().lower()
            if tier in map_processor.QUALITY_TIERS:
                map_processor.set_quality_tier(tier)
        except Exception:  # noqa: BLE001
            pass

        comfy_url = ""
        try:
            comfy_status = self.comfy.status()
            if comfy_status.get("running") and comfy_status.get("url"):
                comfy_url = str(comfy_status["url"])
        except Exception:  # noqa: BLE001
            comfy_url = ""

        map_models = map_processor.get_map_models_status(comfy_url)
        services = [
            {
                "id": "ffmpeg",
                "name": "FFmpeg",
                "desc": "Required for pasting video links, trimming, 4K proxy scrubbing, and merging audio.",
                "required": True,
                "installed": bool(ffmpeg_path),
                "detail": f"Ready via {ffmpeg_kind}" if ffmpeg_path else "Not installed",
                "installTarget": "ffmpeg",
            },
            {
                "id": "yt-dlp",
                "name": "Link Downloader (yt-dlp)",
                "desc": "Required to import videos from Instagram, Pinterest, TikTok, YouTube & 1,000+ sites.",
                "required": True,
                "installed": ytdlp_ok,
                "detail": "Installed" if ytdlp_ok else "Not installed",
                "installTarget": "yt-dlp",
            },
            {
                "id": "core",
                "name": "Media Core (Pillow · OpenCV · NumPy · Keyring)",
                "desc": "Required for image cropping, Canny maps, video frame probing, and OS Keychain storage.",
                "required": True,
                "installed": core_ok,
                "detail": "All core packages ready" if core_ok else "Some core Python packages are missing",
                "installTarget": "core",
            },
            {
                "id": "maps",
                "name": "Learned Map Models (Depth / Pose / Lineart / Soft Edge)",
                "desc": "Optional local PyTorch & ControlNet weights for detailed Depth, Pose, and Edge maps.",
                "required": False,
                "installed": bool(map_models.get("learnedInstalled")),
                "detail": f"Ready on {str(map_models.get('device') or 'cpu').upper()}" if map_models.get("learnedInstalled") else "Optional (~1.5 GB download)",
                "installTarget": "maps",
            },
        ]

        summary = self.hub_summary()
        connections = summary.get("connections") or []
        has_writer = any(
            local_cli.find(app_id, self.local_command()) is not None
            for app_id in ("claude_cli", "codex_cli", "gemini_cli")
        ) or any(c.get("configured") and "text" in (c.get("caps") or []) for c in connections)

        catalog = summary.get("catalog") or []
        mcp_items = self.mcp_catalog() if getattr(self.server, "mcp", None) is not None else []
        has_image_gen = any(
            c.get("configured") and "image" in (c.get("caps") or [])
            for c in connections
        ) or bool(self.comfy_catalog()) or any(
            item.get("kind") == "image" for item in mcp_items
        ) or any(item.get("kind") == "image" and item.get("available") for item in catalog)

        missing_required = [s["id"] for s in services if s["required"] and not s["installed"]]
        return {
            "services": services,
            "readiness": {
                "hasPromptWriter": bool(has_writer),
                "hasImageGenerator": bool(has_image_gen),
                "missingRequired": missing_required,
                "needsSetup": bool(missing_required) or not has_writer or not has_image_gen,
            },
            "mapModels": map_models,
        }

    def hub_summary(self) -> dict[str, Any]:
        configured = self.configured_connections()
        connections = []
        for connection_id, info in hub.CONNECTIONS.items():
            connections.append({
                "id": connection_id, **{key: info[key] for key in ("name", "tier", "caps", "keyUrl", "blurb")},
                "configured": connection_id in configured,
                "fromEnvironment": bool(os.environ.get(info["env"])),
                "draftModels": PROVIDERS[connection_id]["models"] if connection_id in PROVIDERS else [],
            })
        return {
            "connections": connections,
            "customApis": self.list_custom_apis(),
            "catalog": hub.full_catalog(configured, include_live=not self.mock_ai,
                                        keys={key: hub.connection_key(self.credential_store, key) for key in ("gemini", "openai", "replicate") if key in configured})
                       + [{**entry, "available": True} for entry in self.mcp_catalog()] + self.comfy_catalog() + self.custom_api_catalog(),
            "mcpServers": self.mcp.status(),
            "mockMode": self.mock_ai,
            "storage": "temporary" if isinstance(self.credential_store, MemoryCredentialStore) else "device-keychain",
            "mcp": hub.mcp_setup(STATIC_DIR / "mcp_server.py", self.server.server_port),
            "agent": self.agent_bridge.status(),
            "claudeCli": {"installed": claude_cli.find_cli() is not None},
            "localApps": [{"id": app_id, "name": app["name"], "glyph": app["glyph"], "color": app["color"],
                           "installed": bool(local_cli.find(app_id, self.local_command()))} for app_id, app in local_cli.APPS.items()],
        }

    def mcp_connect(self, server_id: str) -> dict[str, Any]:
        """Connect (or reconnect) and report; a sign-in link is returned when the server asks for one."""
        result: dict[str, Any] = {"id": server_id}
        try:
            self.mcp.session(server_id, reconnect=True)
        except mcp_client.AuthRequired:
            try:
                result["authorizeUrl"] = self.mcp.begin_sign_in(server_id, f"http://localhost:{self.server.server_port}/api/mcp/oauth/callback")
            except (mcp_client.McpError, urllib.error.URLError, OSError, ValueError, KeyError) as error:
                result["error"] = f"This server needs a sign-in AI Canvas can't start ({error}). Paste an access token instead."
        except Exception as error:  # noqa: BLE001 - shown in Settings
            result["error"] = str(error)[:300]
        result["servers"] = self.mcp.status()
        return result

    def local_command(self) -> str:
        if isinstance(self.credential_store, JsonCredentialStore):
            return str(self.credential_store.read().get("preferences", {}).get("localCommand") or "")
        return str(getattr(self.credential_store, "local_command", "") or os.environ.get("AI_CANVAS_LOCAL_COMMAND", ""))

    def set_local_command(self, command: str) -> None:
        command = command.strip()[:500]
        if command and not local_cli.split_command(command):
            raise ValueError("That command couldn't be read. Check the quotes.")
        if isinstance(self.credential_store, JsonCredentialStore):
            data = self.credential_store.read()
            data.setdefault("preferences", {})["localCommand"] = command
            self.credential_store.write(data)
        else:
            self.credential_store.local_command = command

    def provider_summaries(self) -> list[dict[str, Any]]:
        prefs = self.credential_store.get_preferences() if hasattr(self.credential_store, "get_preferences") else {}
        custom_base = str(prefs.get("customApiBase") or "")
        summaries = []
        for provider_id, provider in PROVIDERS.items():
            configured = bool(self.provider_key(provider_id))
            if not configured and provider_id == "custom" and custom_base and is_loopback_url(custom_base):
                has_writer_custom = any(a.get("kind") == "writer" for a in (prefs.get("customApis") or []))
                if has_writer_custom:
                    configured = True
            summaries.append(
                {
                    "id": provider_id,
                    "name": provider["name"],
                    "defaultModel": provider["defaultModel"],
                    "models": provider["models"],
                    "configured": configured,
                    "credentialStorage": "temporary" if isinstance(self.credential_store, MemoryCredentialStore) else "device-keychain",
                }
            )
        return summaries

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Successful background polls would bury useful lines in the server window.
        if len(args) >= 2 and "/api/agent/" in str(args[0]) and str(args[1]) == "200":
            return
        # Query strings can carry OAuth codes or tokens; never write them to the log.
        args = tuple(re.sub(r"\?\S*", "?...", a, count=1) if isinstance(a, str) and "?" in a else a for a in args)
        super().log_message(format, *args)

    def end_headers(self) -> None:
        if self.path.startswith("/api/"):
            self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if not self.path.startswith("/api/"):
            # App files always revalidate so an update never runs against a stale cached script.
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def allow_local_request_and_track(self) -> bool:
        allowed = self.allow_local_request()
        if allowed and self.headers.get("X-AI-Canvas-Client") == "mcp":
            self.agent_bridge.touch_agent()
        return allowed

    def do_GET(self) -> None:  # noqa: N802
        if not self.allow_local_request_and_track():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/hub":
            self.send_json(HTTPStatus.OK, self.hub_summary())
            return
        if path == "/api/storage":
            protected = urllib.parse.parse_qs(parsed.query).get("protected", [])
            self.send_json(HTTPStatus.OK, self.storage.report(protected))
            return
        if path == "/api/agent/events":
            try:
                after = int(urllib.parse.parse_qs(parsed.query).get("after", ["0"])[0])
            except ValueError:
                after = 0
            events, cursor = self.agent_bridge.since(after)
            self.send_json(HTTPStatus.OK, {"events": events, "cursor": cursor, **self.agent_bridge.status()})
            return
        if path == "/api/agent/presence":
            self.send_json(HTTPStatus.OK, self.agent_bridge.status())
            return
        live_match = re.fullmatch(r"/api/providers/([a-z0-9_-]+)/models", path)
        if live_match:
            provider_id = live_match.group(1)
            if provider_id not in PROVIDERS:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown provider."})
                return
            if provider_id in local_cli.APPS:
                # Local apps take aliases that always resolve to their newest models.
                self.send_json(HTTPStatus.OK, {"models": local_cli.APPS[provider_id]["models"], "live": False})
                return
            key = self.provider_key(provider_id)
            base = str(PROVIDERS[provider_id].get("apiBase") or "")
            if provider_id == "custom" and isinstance(self.credential_store, JsonCredentialStore):
                base = str(self.credential_store.get_preferences().get("customApiBase") or base)
            models = hub.live_text_models(provider_id, key, base) if (key or provider_id == "vidlab" or (provider_id == "custom" and is_loopback_url(base))) and not self.mock_ai else []
            self.send_json(HTTPStatus.OK, {"models": models or PROVIDERS[provider_id]["models"], "live": bool(models)})
            return
        if path == "/api/claude-cli":
            self.send_json(HTTPStatus.OK, claude_cli.status())
            return
        if path == "/api/mcp":
            self.send_json(HTTPStatus.OK, {"servers": self.mcp.status()})
            return
        if path == "/api/mcp/oauth/callback":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                if query.get("error"):
                    raise mcp_client.McpError(query.get("error_description", query["error"])[0])
                server_id = self.mcp.complete_sign_in(query.get("state", [""])[0], query.get("code", [""])[0])
                title, text = "Connected", f"{self.mcp.config(server_id)['name']} is connected to AI Canvas. You can close this tab."
            except Exception as error:  # noqa: BLE001 - shown to the user
                title, text = "Sign-in didn't finish", str(error)[:300]
            page = f"""<!doctype html><meta charset="utf-8"><title>{html.escape(title)}</title>
<body style="font:15px system-ui;background:#0b0b10;color:#eee;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h2>{html.escape(title)}</h2><p>{html.escape(text)}</p></div>
<script>try{{new BroadcastChannel("ai-canvas-mcp").postMessage("changed")}}catch(e){{}};setTimeout(()=>window.close(),1800)</script>"""
            data = page.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if path == "/api/local-apps":
            self.send_json(HTTPStatus.OK, {"apps": [local_cli.status(app_id, self.local_command()) for app_id in local_cli.APPS]})
            return
        if path == "/api/health":
            self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "mockMode": self.mock_ai,
                    "providers": self.provider_summaries(),
                    "projectsFolder": str(self.projects.root),
                },
            )
            return
        if path == "/api/system/dependencies":
            self.send_json(HTTPStatus.OK, self.system_dependencies_snapshot())
            return
        install_match = re.fullmatch(r"/api/system/install/(install-[a-f0-9]+)", path)
        if install_match:
            job = DEPENDENCY_INSTALLER.get(install_match.group(1))
            if not job:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Install job not found."})
                return
            self.send_json(HTTPStatus.OK, {"job": job})
            return
        if path == "/api/system/update-check":
            qs = urllib.parse.parse_qs(parsed.query)
            force = qs.get("force", ["0"])[0] in {"1", "true", "yes"}
            self.send_json(HTTPStatus.OK, updater.check_for_update(REPO_ROOT, force=force))
            return
        update_job_match = re.fullmatch(r"/api/system/update-apply/(update-[a-f0-9]+)", path)
        if update_job_match:
            job = UPDATE_MANAGER.get(update_job_match.group(1))
            if not job:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "Update job not found."})
                return
            self.send_json(HTTPStatus.OK, {"job": job})
            return
        if path == "/api/custom-apis":
            self.send_json(HTTPStatus.OK, {"customApis": self.list_custom_apis()})
            return
        if path == "/api/providers":
            self.send_json(HTTPStatus.OK, {"providers": self.provider_summaries(), "mockMode": self.mock_ai})
            return
        if path == "/api/providers/replicate/schema":
            query = urllib.parse.parse_qs(parsed.query)
            model = str((query.get("model") or [""])[0] or "").strip()
            api_key = hub.connection_key(self.credential_store, "replicate")
            schema = hub.replicate_model_schema(api_key, model) if (api_key and model) else {}
            self.send_json(HTTPStatus.OK, schema)
            return
        if path == "/api/image-providers":
            self.send_json(HTTPStatus.OK, {"providers": [
                {"id": provider_id, "name": provider["name"],
                 "configured": bool(image_provider_key(self.credential_store, provider_id))}
                for provider_id, provider in IMAGE_PROVIDERS.items()]})
            return
        if path == "/api/video-providers":
            self.send_json(HTTPStatus.OK, {"providers": [
                {"id": provider_id, "name": provider["name"],
                 "configured": bool(image_provider_key(self.credential_store, provider_id))}
                for provider_id, provider in VIDEO_PROVIDERS.items()]})
            return
        if path == "/api/preferences":
            preferences = self.credential_store.get_preferences() if isinstance(self.credential_store, JsonCredentialStore) else {
                "copyPromptOnExport": True,
                "openFolderOnExport": True,
                "highestQualityMedia": True,
                "ui": dict(getattr(self.credential_store, "ui", {})),
            }
            self.send_json(HTTPStatus.OK, {"preferences": preferences})
            return
        if path == "/api/projects":
            self.send_json(HTTPStatus.OK, {"projects": self.projects.list(), "folder": str(self.projects.root)})
            return
        if self.handle_skills_get(path) or self.handle_comfy_get(path):
            return
        if path == "/api/system/list-dirs":
            qs = urllib.parse.parse_qs(parsed.query)
            req_path = str(qs.get("path", [""])[0] or "")
            include_files = qs.get("includeFiles", ["0"])[0] in {"1", "true", "yes"}
            quick_links = [
                {"label": "Home", "path": str(Path.home())},
                {"label": "Documents", "path": str(Path.home() / "Documents")},
                {"label": "Desktop", "path": str(Path.home() / "Desktop")},
                {"label": "Projects", "path": str(self.projects.root)},
                {"label": "AI Canvas skills", "path": str(self.skills.own_dir)},
                {"label": "Claude skills", "path": str(Path.home() / ".claude" / "skills")},
                {"label": "Codex skills", "path": str(Path.home() / ".codex" / "skills")},
                {"label": "Gemini skills", "path": str(Path.home() / ".gemini" / "skills")},
            ]
            try:
                listing = list_local_directories(req_path, quick_links=quick_links, include_files=include_files)
                self.send_json(HTTPStatus.OK, listing)
            except OSError as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        workflow_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/map-workflows", path)
        if workflow_match:
            try: self.send_json(HTTPStatus.OK, {"workflows": self.projects.list_map_workflows(workflow_match.group(1))})
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        map_list_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/maps", path)
        if map_list_match:
            try: self.send_json(HTTPStatus.OK, {"exports": self.projects.list_map_exports(map_list_match.group(1))})
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        maps_zip_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/maps/(maps_[0-9_-]+)\.zip", path)
        if maps_zip_match:
            try:
                project_id, batch_name = maps_zip_match.groups()
                export_folder = self.projects.folder(project_id) / "exports" / batch_name
                if not export_folder.is_dir():
                    raise FileNotFoundError("Map export not found.")
                archive = io.BytesIO()
                with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zip_output:
                    for file in export_folder.iterdir():
                        if file.is_file() and (file.suffix.lower() == ".png" or file.name == "manifest.json"):
                            zip_output.write(file, file.name)
                payload = archive.getvalue()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", f'attachment; filename="{batch_name}.zip"')
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "private, no-store")
                self.end_headers()
                self.wfile.write(payload)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        assets_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/assets", path)
        if assets_match:
            try: self.send_json(HTTPStatus.OK, {"assets": self.projects.list_assets(assets_match.group(1))})
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        media_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/(assets|media|lib|proxy)/([^/]+)", path)
        if media_match:
            self.send_project_media(media_match.group(1), media_match.group(3), media_match.group(2))
            return
        jobs_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/video-jobs", path)
        if jobs_match:
            try: self.send_json(HTTPStatus.OK, {"jobs": self.video_jobs.list(jobs_match.group(1))})
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        job_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/video-jobs/(video-job-[a-f0-9]+)", path)
        if job_match:
            try: self.send_json(HTTPStatus.OK, self.video_jobs.get(*job_match.groups()))
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        data_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/data/([A-Za-z0-9_-]+)", path)
        if data_match:
            self.handle_project_data("GET", data_match.group(1), data_match.group(2))
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)", path)
        if match:
            try:
                project = self.projects.load(match.group(1))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, project)
            return
        if not self.static_allowed(path):
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return
        super().do_GET()

    STATIC_SUFFIXES = {".html", ".js", ".css", ".svg", ".json", ".png", ".jpg", ".jpeg", ".ico", ".webp", ".woff", ".woff2", ".map", ".txt"}

    @classmethod
    def static_allowed(cls, path: str) -> bool:
        """Only the web app's own files are served; never Python source, logs, caches or dotfiles."""
        clean = urllib.parse.unquote(path).replace("\\", "/")
        parts = [part for part in clean.split("/") if part]
        if not parts:
            return True
        if any(part.startswith(".") or part == "__pycache__" for part in parts):
            return False
        if clean.endswith("/"):
            return False  # no directory listings (only "/" itself, handled above)
        return Path(parts[-1]).suffix.lower() in cls.STATIC_SUFFIXES

    def do_HEAD(self) -> None:  # noqa: N802
        if not self.allow_local_request():
            return
        if not self.path.startswith("/api/") and not self.static_allowed(urllib.parse.urlparse(self.path).path):
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return
        super().do_HEAD()

    def do_POST(self) -> None:  # noqa: N802
        if not self.allow_local_request_and_track():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        body = self.read_json_body()
        if body is None:
            return
        if path == "/api/hub/refresh":
            hub.clear_catalog_cache()
            self.mcp.refresh_all()
            self.send_json(HTTPStatus.OK, self.hub_summary())
            return
        if path == "/api/system/install":
            target = str(body.get("target") or "").strip().lower()
            try:
                job = DEPENDENCY_INSTALLER.start(target)
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.ACCEPTED, {"job": job})
            return
        if path == "/api/system/maps-tier":
            import map_processor

            tier = str(body.get("tier") or "auto").strip().lower()
            try:
                chosen = map_processor.set_quality_tier(tier)
                if isinstance(self.credential_store, JsonCredentialStore):
                    self.credential_store.set_preferences({"ui": {"aiCanvasMapsTier": chosen}})
                elif hasattr(self.credential_store, "ui"):
                    self.credential_store.ui = merge_ui_settings(self.credential_store.ui, {"aiCanvasMapsTier": chosen})
            except (ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"tier": chosen, "mapModels": self.system_dependencies_snapshot()["mapModels"]})
            return
        if path == "/api/system/update-apply":
            job = UPDATE_MANAGER.start(REPO_ROOT)
            self.send_json(HTTPStatus.ACCEPTED, {"job": job})
            return
        if path == "/api/system/restart":
            if not getattr(self.server, "allow_restart", ALLOW_RESTART):
                self.send_json(HTTPStatus.OK, {"ok": True, "restarting": False, "testMode": True})
                return
            port = self.server.server_port
            self.send_json(HTTPStatus.OK, {"ok": True, "restarting": True})
            def _do_restart() -> None:
                time.sleep(0.35)
                try:
                    self.comfy.stop()
                except Exception:
                    pass
                cmd = [sys.executable, str(STATIC_DIR / "server.py"), "--port", str(port)]
                if self.mock_ai:
                    cmd.append("--mock-ai")
                kwargs: dict[str, Any] = {"cwd": str(REPO_ROOT), "close_fds": True}
                if sys.platform == "win32":
                    si = subprocess.STARTUPINFO()
                    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                    si.wShowWindow = 0
                    kwargs["startupinfo"] = si
                    kwargs["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
                subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kwargs)
                os._exit(0)
            threading.Thread(target=_do_restart, daemon=True).start()
            return
        if path == "/api/custom-apis":
            try:
                kind = str(body.get("kind") or "image").strip().lower()
                if kind not in {"writer", "image", "video"}:
                    raise ValueError("Custom API role must be writer, image, or video.")
                name = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:60]
                api_base = validate_custom_api_base(str(body.get("apiBase") or body.get("endpoint") or ""))
                model = str(body.get("model") or "").strip()[:160]
                api_key = str(body.get("apiKey") or "").strip()
                protocol = str(body.get("protocol") or "openai").strip().lower()
                if protocol not in {"openai", "generic_json"}:
                    protocol = "openai"
                ref_field = str(body.get("referenceField") or "image").strip()[:40] or "image"
                if not api_key and not is_loopback_url(api_base):
                    raise ValueError("Enter an API key for non-local HTTPS endpoints.")
                cid = str(body.get("id") or "").strip()
                if not re.fullmatch(r"custom-[a-f0-9]{4,20}", cid):
                    cid = "custom-" + secrets.token_hex(4)
                entry = {
                    "id": cid, "kind": kind, "name": name or (urllib.parse.urlparse(api_base).netloc or "Custom API"),
                    "apiBase": api_base, "model": model, "protocol": protocol, "referenceField": ref_field,
                }
                existing = [item for item in self.list_custom_apis() if item.get("id") != cid]
                self.credential_store.set_preferences({"customApis": [entry, *existing]})
                if api_key:
                    self.credential_store.set(f"customapi:{cid}", api_key)
                elif body.get("clearKey"):
                    self.credential_store.delete(f"customapi:{cid}")
                if kind == "writer":
                    if api_key:
                        self.credential_store.set("custom", api_key)
                    else:
                        self.credential_store.delete("custom")
                    self.credential_store.set_preferences({"customApiBase": api_base})
            except (ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, {"ok": True, "id": cid, "customApis": self.list_custom_apis(), "hub": self.hub_summary()})
            return
        match = re.fullmatch(r"/api/hub/([a-z0-9_-]+)/credential", path)
        if match:
            self.handle_hub_credential(match.group(1), body)
            return
        storage_match = re.fullmatch(r"/api/storage/(localize|optimize|clean|clean-project|clear-cache|clear-project-cache|empty-trash)", path)
        if storage_match:
            action = storage_match.group(1)
            protected = [str(item) for item in body.get("protected") or [] if isinstance(item, str)]
            project_id = str(body.get("projectId") or "").strip()
            try:
                if action in {"clean-project", "clear-project-cache"}:
                    if not project_id:
                        self.send_json(HTTPStatus.BAD_REQUEST, {"error": "projectId is required."})
                        return
                    result = (self.storage.clean_project(project_id, protected)
                              if action == "clean-project"
                              else self.storage.clear_project_cache(project_id))
                elif action in {"localize", "optimize"}:
                    result = self.storage.localize_library()
                elif action == "clean":
                    result = self.storage.clean_unused(protected)
                elif action == "clear-cache":
                    result = self.storage.clear_cache()
                else:
                    result = self.storage.empty_trash()
            except (FileNotFoundError, ValueError) as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {**result, "report": self.storage.report(protected)})
            return
        data_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/data/([A-Za-z0-9_-]+)", path)
        if data_match:
            self.handle_project_data("POST", data_match.group(1), data_match.group(2), body)
            return
        if path == "/api/estimate":
            self.send_json(HTTPStatus.OK, self.estimate_cost(body))
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/generate", path)
        if match:
            self.handle_generate(match.group(1), body)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/media/import-data", path)
        if match:
            self.handle_import_data(match.group(1), body)
            return
        if path == "/api/mcp":
            try:
                raw_input = str(body.get("raw") or body.get("json") or "").strip()
                if not raw_input:
                    raw_input = str(body.get("url") or body.get("command") or "").strip()
                parsed_entries = mcp_client.parse_mcp_input(
                    raw_input,
                    name=str(body.get("name") or ""),
                    token=str(body.get("token") or ""),
                )
                added_ids: list[str] = []
                last_res: dict[str, Any] = {}
                for item in parsed_entries:
                    cfg = self.mcp.add(
                        item.get("name") or "",
                        item.get("url") or "",
                        item.get("command") or "",
                        item.get("token") or "",
                        env=item.get("env") or None,
                    )
                    added_ids.append(cfg["id"])
                    last_res = self.mcp_connect(cfg["id"])
                last_res["id"] = added_ids[0] if added_ids else ""
                last_res["addedIds"] = added_ids
                last_res["servers"] = self.mcp.status()
            except (ValueError, OSError) as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, last_res)
            return
        match = re.fullmatch(r"/api/mcp/(mcp-[a-z0-9-]+)/(connect|remove|signin|kind|token)", path)
        if match:
            server_id, action = match.groups()
            try:
                if action == "remove":
                    self.mcp.remove(server_id)
                    self.send_json(HTTPStatus.OK, {"servers": self.mcp.status()})
                    return
                if action == "kind":
                    self.mcp.set_kind(server_id, str(body.get("tool") or ""), body.get("kind"))
                    self.send_json(HTTPStatus.OK, {"servers": self.mcp.status()})
                    return
                if action == "token":
                    self.mcp.set_secret(f"mcp:{server_id}", json.dumps({"access_token": str(body.get("token") or "").strip()}))
                if action == "signin":
                    url = self.mcp.begin_sign_in(server_id, f"http://localhost:{self.server.server_port}/api/mcp/oauth/callback")
                    self.send_json(HTTPStatus.OK, {"authorizeUrl": url})
                    return
            except (mcp_client.McpError, ValueError, OSError, urllib.error.URLError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, self.mcp_connect(server_id))
            return
        if path == "/api/local-apps/local_cmd":
            try:
                self.set_local_command(str(body.get("command") or ""))
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, local_cli.status("local_cmd", self.local_command()))
            return
        match = re.fullmatch(r"/api/local-apps/([a-z_]+)/test", path)
        if match and match.group(1) in local_cli.APPS:
            try:
                result = local_cli.write_prompt(match.group(1), {"objective": "Test: a single red apple on a white table.", "references": []},
                                                "You write short image prompts.", {"type": "object", "properties": {"finalPrompt": {"type": "string"}}},
                                                self.local_command())
                self.send_json(HTTPStatus.OK, {"ok": True, "sample": result.get("finalPrompt", "")[:200]})
            except (RuntimeError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": str(error)})
            return
        if path == "/api/claude-cli/test":
            try:
                result = claude_cli.write_prompt({"objective": "Test: a single red apple on a white table.", "references": []},
                                                 "You write short image prompts.", {"type": "object", "properties": {"finalPrompt": {"type": "string"}}})
                self.send_json(HTTPStatus.OK, {"ok": True, "sample": result.get("finalPrompt", "")[:200]})
            except (RuntimeError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"ok": False, "error": str(error)})
            return
        if path == "/api/agent/events":
            try:
                seq = self.agent_bridge.push({key: body.get(key) for key in ("type", "prompt", "objective", "media", "message", "projectId") if key in body})
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, {"ok": True, "seq": seq})
            return
        if path == "/api/agent/presence":
            self.agent_bridge.presence = {key: body.get(key) for key in ("projectId", "projectName", "objective", "prompt", "selectedAssetIds") if key in body}
            self.agent_bridge.presence["updatedAt"] = utc_now()
            self.send_json(HTTPStatus.OK, {"ok": True, **self.agent_bridge.status()})
            return
        if path == "/api/draft":
            self.handle_draft(body)
            return
        cancel_draft_match = re.fullmatch(r"/api/draft/([A-Za-z0-9_-]{4,80})/cancel", path)
        if cancel_draft_match:
            did = cancel_draft_match.group(1)
            stopped = claude_cli.cancel_draft(did)
            self.send_json(HTTPStatus.OK, {"stopped": True, "active": stopped, "draftId": did})
            return
        if self.handle_skills_post(path, body) or self.handle_comfy_post(path, body):
            return
        if path == "/api/system/pick-folder":
            if not is_interactive_desktop():
                self.send_json(HTTPStatus.OK, {
                    "path": None,
                    "cancelled": False,
                    "desktopIsolated": True,
                    "desktop": current_windows_desktop(),
                })
                return
            try:
                chosen = pick_folder_dialog(
                    str(body.get("initialDir") or ""),
                    title=str(body.get("title") or "Select folder"),
                )
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"path": chosen, "cancelled": not bool(chosen)})
            return
        if path == "/api/system/open-folder":
            raw_path = str(body.get("path") or "").strip()
            if not raw_path:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Folder path is required."})
                return
            try:
                candidate = Path(raw_path).expanduser().resolve()
                allowed_roots = [root.resolve() for _, _, root, _ in self.skills.roots()]
                allowed_roots.append(self.projects.root.resolve())
                if not any(os.path.normcase(str(candidate)) == os.path.normcase(str(r)) or r in candidate.parents for r in allowed_roots):
                    self.send_json(HTTPStatus.FORBIDDEN, {"error": "Folder is outside AI Canvas skill and project directories."})
                    return
                if not candidate.is_dir():
                    candidate.mkdir(parents=True, exist_ok=True)
                open_in_file_manager(candidate)
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"Couldn't open the folder: {error}"})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "folder": str(candidate)})
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/open-folder", path)
        if match:
            folder: Path | None = None
            try:
                folder = self.projects.folder(match.group(1))
                if not folder.is_dir():
                    raise FileNotFoundError("Project folder not found.")
                open_in_file_manager(folder)
            except (FileNotFoundError, ValueError) as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"Couldn't open the folder: {error}", "folder": str(folder)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "folder": str(folder)})
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/images/generate", path)
        if match:
            self.handle_image_generation(match.group(1), body)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/videos/generate", path)
        if match:
            self.handle_video_generation(match.group(1), body)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/videos/edit", path)
        if match:
            try:
                edited = self.projects.edit_video(match.group(1), body)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
                payload: dict[str, Any] = {"error": str(error)}
                missing = _detect_missing_service(str(error))
                if missing:
                    payload["missingService"] = missing
                    payload["canInstall"] = True
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, payload)
                return
            self.send_json(HTTPStatus.OK, edited)
            return
        image_key_match = re.fullmatch(r"/api/image-providers/(huggingface|recraft|replicate|custom)/credential", path)
        if image_key_match:
            provider_id = image_key_match.group(1)
            key = str(body.get("apiKey") or "").strip()
            if len(key) < 8:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": f"Enter a {IMAGE_PROVIDERS[provider_id]['name']} API key."})
                return
            try:
                self.credential_store.set(provider_id, key)
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "configured": True})
            return
        if path == "/api/video-providers/custom_video/credential":
            key = str(body.get("apiKey") or "").strip()
            if len(key) < 8:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Enter a custom video API key of at least 8 characters."})
                return
            try:
                self.credential_store.set("custom_video", key)
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "configured": True})
            return
        if path == "/api/projects":
            try:
                project = self.projects.create(str(body.get("name") or "Untitled project"))
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, project)
            return
        preview_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/assets/cleanup-preview", path)
        if preview_match:
            try:
                result = self.projects.unused_assets_preview(preview_match.group(1), body.get("protectedSourceFiles") or [])
                self.send_json(HTTPStatus.OK, result)
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        cleanup_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/assets/cleanup", path)
        if cleanup_match:
            try:
                result = self.projects.cleanup_unused_assets(cleanup_match.group(1), body.get("protectedSourceFiles") or [])
                self.send_json(HTTPStatus.OK, result)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        copy_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/assets/copy", path)
        if copy_match:
            try:
                copied = self.projects.copy_asset(copy_match.group(1), str(body.get("sourceProjectId") or ""),
                                                  str(body.get("sourceFile") or ""), str(body.get("name") or ""))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, copied)
            return
        if path == "/api/preferences":
            if isinstance(self.credential_store, JsonCredentialStore):
                try:
                    preferences = self.credential_store.set_preferences(body)
                except (OSError, ValueError) as error:
                    self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                    return
            else:
                try:
                    if "ui" in body and hasattr(self.credential_store, "ui"):
                        self.credential_store.ui = merge_ui_settings(self.credential_store.ui, body["ui"])
                except ValueError as error:
                    self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                    return
                preferences = {
                    "copyPromptOnExport": bool(body.get("copyPromptOnExport", True)),
                    "openFolderOnExport": bool(body.get("openFolderOnExport", True)),
                    "highestQualityMedia": bool(body.get("highestQualityMedia", True)),
                    "ui": dict(getattr(self.credential_store, "ui", {})),
                }
            self.send_json(HTTPStatus.OK, {"preferences": preferences})
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/images/import-url", path)
        if match:
            try:
                result = self.projects.import_image_url(match.group(1), str(body.get("url") or "").strip())
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/videos/import-url", path)
        if match:
            try:
                result = self.projects.import_video_url(match.group(1), str(body.get("url") or "").strip())
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/maps", path)
        if match:
            try:
                self.projects.folder(match.group(1))
                encoded = str(body.get("imageBase64") or "")
                if len(encoded) > 34 * 1024 * 1024:
                    raise ValueError("Image is too large for map generation.")
                source_bytes = base64.b64decode(encoded, validate=True)
                requested = body.get("types")
                if not isinstance(requested, list):
                    raise ValueError("Choose at least one map type.")
                if body.get("engine") == "comfyui":
                    from comfy_maps import MAP_TYPES, generate_map

                    if not requested or any(kind not in MAP_TYPES for kind in requested):
                        raise ValueError("Choose one or more supported map types.")
                    result = {"maps": [], "errors": {}, "fallbacks": []}
                    for kind in dict.fromkeys(requested):
                        try:
                            config = self.projects.map_workflow(match.group(1), kind)
                        except FileNotFoundError:
                            if kind == "animal_pose":
                                result["errors"][kind] = "Add a ComfyUI AnimalPosePreprocessor workflow for Animal pose first."
                                continue
                            from map_processor import generate_maps

                            fallback = generate_maps(source_bytes, [kind])
                            result["maps"].extend(fallback["maps"])
                            result["errors"].update(fallback["errors"])
                            result["fallbacks"].append(kind)
                            continue
                        try:
                            result["maps"].append(generate_map(source_bytes, config))
                        except Exception as error:
                            result["errors"][kind] = str(error)[:400] or "ComfyUI map generation failed."
                else:
                    from map_processor import generate_maps

                    result = generate_maps(source_bytes, requested)
                if result["maps"]:
                    result["exportFolder"] = self.projects.export_maps(
                        match.group(1), str(body.get("sourceName") or "reference"),
                        str(body.get("sourceAssetId") or ""), result["maps"]
                    )
                    result["downloadUrl"] = (f"/api/projects/{match.group(1)}/maps/"
                                             f"{Path(result['exportFolder']).name}.zip")
                    for map_item in result["maps"]:
                        map_item.pop("rawDataUrl", None)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, RuntimeError, ValueError, base64.binascii.Error) as error:
                payload: dict[str, Any] = {"error": str(error)}
                missing = _detect_missing_service(str(error))
                if missing:
                    payload["missingService"] = missing
                    payload["canInstall"] = True
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, payload)
                return
            self.send_json(HTTPStatus.OK, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/map-workflows", path)
        if match:
            try:
                saved = self.projects.save_map_workflow(match.group(1), body)
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"workflow": saved})
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/videos/scrub-proxy", path)
        if match:
            try:
                result = self.projects.create_scrub_proxy(match.group(1), str(body.get("sourceFile") or ""))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, RuntimeError, ValueError) as error:
                payload: dict[str, Any] = {"error": str(error)}
                missing = _detect_missing_service(str(error))
                if missing:
                    payload["missingService"] = missing
                    payload["canInstall"] = True
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, payload)
                return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/videos/metadata", path)
        if match:
            try:
                result = self.projects.video_metadata(match.group(1), str(body.get("sourceFile") or ""))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/video-jobs", path)
        if match:
            try: result = self.video_jobs.create(match.group(1), str(body.get("url") or "").strip(), bool(body.get("highestQuality", False)))
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)}); return
            except ValueError as error: self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)}); return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/video-jobs/(video-job-[a-f0-9]+)/retry", path)
        if match:
            try: result = self.video_jobs.retry(*match.groups())
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)}); return
            except ValueError as error: self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)}); return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/export", path)
        if match:
            files = body.get("files")
            if not isinstance(files, list) or not files or len(files) > 100:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Export files are missing or invalid."})
                return
            try:
                result = self.projects.export(match.group(1), files, bool(body.get("openFolder")))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, result)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/duplicate", path)
        if match:
            try:
                project = self.projects.duplicate(match.group(1))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.CREATED, project)
            return
        match = re.fullmatch(r"/api/providers/([a-z0-9-]+)/credential", path)
        if match:
            self.handle_credential_save(match.group(1), body)
            return
        self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

    def do_PUT(self) -> None:  # noqa: N802
        if not self.allow_local_request():
            return
        path = urllib.parse.urlparse(self.path).path
        data_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/data/([A-Za-z0-9_-]+)", path)
        if data_match:
            data_body = self.read_json_body()
            if data_body is not None:
                self.handle_project_data("PUT", data_match.group(1), data_match.group(2), data_body)
            return
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)", path)
        if not match:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return
        body = self.read_json_body()
        if body is None:
            return
        snapshot = body.get("snapshot")
        if not isinstance(snapshot, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "A project snapshot is required."})
            return
        snapshot_revision = body.get("snapshotRevision")
        if snapshot_revision is not None and (not isinstance(snapshot_revision, int) or isinstance(snapshot_revision, bool) or snapshot_revision < 0):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Project snapshot revision is invalid."})
            return
        base_revision = body.get("baseRevision")
        if base_revision is not None and (not isinstance(base_revision, int) or isinstance(base_revision, bool) or base_revision < 0):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Project base revision is invalid."})
            return
        try:
            project = self.projects.save(match.group(1), snapshot, snapshot_revision, base_revision, bool(body.get("force")))
        except SaveConflict as conflict:
            self.send_json(HTTPStatus.CONFLICT, {"error": str(conflict), "conflict": True, "revision": conflict.revision})
            return
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except (OSError, ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.OK, project)

    def do_PATCH(self) -> None:  # noqa: N802
        if not self.allow_local_request():
            return
        path = urllib.parse.urlparse(self.path).path
        match = re.fullmatch(r"/api/projects/([a-z0-9-]+)", path)
        if not match:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return
        body = self.read_json_body()
        if body is None:
            return
        try:
            project = self.projects.rename(match.group(1), str(body.get("name") or ""))
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except (OSError, ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.OK, project)

    def do_DELETE(self) -> None:  # noqa: N802
        if not self.allow_local_request_and_track():
            return
        path = urllib.parse.urlparse(self.path).path
        if self.handle_comfy_delete(path):
            return
        custom_api_del = re.fullmatch(r"/api/custom-apis/(custom-[a-f0-9]{4,20})", path)
        if custom_api_del:
            cid = custom_api_del.group(1)
            remaining = [item for item in self.list_custom_apis() if item.get("id") != cid]
            try:
                self.credential_store.set_preferences({"customApis": remaining})
                self.credential_store.delete(f"customapi:{cid}")
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "customApis": self.list_custom_apis()})
            return
        match = re.fullmatch(r"/api/hub/([a-z0-9_-]+)/credential", path)
        if match and match.group(1) in hub.CONNECTIONS:
            try:
                self.credential_store.delete(match.group(1))
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "connection": match.group(1)})
            return
        job_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)/video-jobs/(video-job-[a-f0-9]+)", path)
        if job_match and "dismiss=1" in urllib.parse.urlparse(self.path).query:
            try:
                self.video_jobs.dismiss(*job_match.groups())
                self.send_json(HTTPStatus.OK, {"ok": True})
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            except ValueError as error: self.send_json(HTTPStatus.CONFLICT, {"error": str(error)})
            return
        if job_match:
            try: self.send_json(HTTPStatus.OK, self.video_jobs.cancel(*job_match.groups()))
            except FileNotFoundError as error: self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        project_match = re.fullmatch(r"/api/projects/([a-z0-9-]+)", path)
        if project_match:
            try:
                deleted_folder = self.projects.delete(project_match.group(1))
            except FileNotFoundError as error:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
                return
            except (OSError, ValueError) as error:
                self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "folder": deleted_folder})
            return
        image_key_match = re.fullmatch(r"/api/image-providers/(huggingface|recraft|replicate|custom)/credential", path)
        if image_key_match:
            provider_id = image_key_match.group(1)
            try:
                self.credential_store.delete(provider_id)
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "provider": provider_id})
            return
        if path == "/api/video-providers/custom_video/credential":
            try:
                self.credential_store.delete("custom_video")
            except OSError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            self.send_json(HTTPStatus.OK, {"ok": True, "provider": "custom_video"})
            return
        match = re.fullmatch(r"/api/providers/([a-z0-9-]+)/credential", path)
        if not match or match.group(1) not in PROVIDERS:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
            return
        try:
            self.credential_store.delete(match.group(1))
        except OSError as error:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
            return
        self.send_json(HTTPStatus.OK, {"ok": True, "provider": match.group(1)})

    def handle_credential_save(self, provider_id: str, body: dict[str, Any]) -> None:
        if provider_id not in PROVIDERS:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Unsupported provider."})
            return
        api_key = str(body.get("apiKey") or "").strip()
        if len(api_key) < 8:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Enter a valid API key."})
            return
        try:
            custom_base = None
            if provider_id == "custom":
                custom_base = validate_custom_api_base(str(body.get("apiBase") or PROVIDERS["custom"]["apiBase"]))
            if not self.mock_ai:
                validate_provider_credential(provider_id, api_key, custom_base)
            self.credential_store.set(provider_id, api_key)
            if custom_base and isinstance(self.credential_store, JsonCredentialStore):
                self.credential_store.set_preferences({"customApiBase": custom_base})
        except (OSError, RuntimeError, ValueError) as error:
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return
        self.send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "provider": provider_id,
                "configured": True,
                "validated": not self.mock_ai,
                "storage": "temporary" if isinstance(self.credential_store, MemoryCredentialStore) else "device-keychain",
            },
        )

    def handle_hub_credential(self, connection_id: str, body: dict[str, Any]) -> None:
        if connection_id not in hub.CONNECTIONS:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown connection."})
            return
        api_key = str(body.get("apiKey") or "").strip()
        if len(api_key) < 8 or len(api_key) > 400 or any(character.isspace() for character in api_key):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "That doesn't look like an API key."})
            return
        try:
            if connection_id in PROVIDERS and not self.mock_ai:
                validate_provider_credential(connection_id, api_key)
            self.credential_store.set(connection_id, api_key)
        except (OSError, RuntimeError, ValueError) as error:
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.OK, {"ok": True, "connection": connection_id, "configured": True,
                                       "validated": connection_id in PROVIDERS and not self.mock_ai})

    def handle_import_data(self, project_id: str, body: dict[str, Any]) -> None:
        try:
            mime_type, raw = ProjectRepository.parse_data_url(str(body.get("dataUrl") or ""))
            kind = ("3d" if hub.is_glb(raw) else "image" if mime_type.startswith("image/")
                    else "video" if mime_type.startswith("video/") else "")
            if not kind:
                raise ValueError("Only images, videos and GLB models can be imported.")
            if kind == "image":
                from PIL import Image
                output = io.BytesIO()
                with Image.open(io.BytesIO(raw)) as image:
                    image.load()
                    image.convert("RGBA" if image.mode in {"RGBA", "LA", "P"} else "RGB").save(output, format="PNG")
                raw = output.getvalue()
            name = re.sub(r"[^\w .,()+-]+", " ", str(body.get("name") or "Imported"))[:80].strip() or "Imported"
            saved = self.projects.save_generated_media(project_id, raw, kind, name, mime_type)
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except (OSError, ValueError) as error:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        if body.get("announce"):
            self.agent_bridge.push({"type": "add_media", "projectId": project_id, "media": {**saved, "kind": kind}})
        self.send_json(HTTPStatus.CREATED, {"media": {**saved, "kind": kind}, "kind": kind})

    def estimate_cost(self, body: dict[str, Any]) -> dict[str, Any]:
        """POST /api/estimate -> {price, reserved?, estimatedSeconds?, enoughCredit?, availableUsd?} | {local: true} | {}."""
        try:
            model = str(body.get("model") or "")
            kind = str(body.get("kind") or "image")
            if model.startswith("comfy:"):
                return {"local": True}
            if not model.startswith("vidlab:"):
                return {}
            extra = body.get("options") if isinstance(body.get("options"), dict) else {}
            options: dict[str, Any] = {k: v for k, v in extra.items() if k != "maxCostUsd"}
            if re.fullmatch(r"\d{1,3}:\d{1,3}", str(body.get("aspectRatio") or "")) and not options.get("aspectRatio"):
                options["aspectRatio"] = str(body["aspectRatio"])
            count = int(body.get("referenceCount") or 0)
            refs = ["https://example.com/reference.png"] * max(0, min(count, 16))
            video_count = max(0, min(int(body.get("videoReferenceCount") or 0), 3))
            if video_count:
                options["videos"] = ["https://example.com/reference.mp4"] * video_count
            if body.get("hasEndImage"):
                options["endImage"] = "https://example.com/end.png"
            prompt = str(body.get("prompt") or "") or "estimate"
            model_id = model.split(":", 1)[1]
            key = hub.connection_key(self.credential_store, "vidlab")
            result = hub.vidlab_estimate(key, model_id, prompt, refs, options) if key else {}
            if not result:
                result = hub.vidlab_estimate("", model_id, prompt, refs, options)
            return result
        except Exception:  # noqa: BLE001 - never fail the UI over a price
            return {}

    def handle_generate(self, project_id: str, body: dict[str, Any]) -> None:
        """One endpoint for image, video and 3D across every connected provider."""
        run_id = ""
        folder = None
        try:
            folder = self.projects.folder(project_id)
            kind = str(body.get("kind") or "image")
            if kind not in hub.KINDS:
                raise ValueError("Choose image, video or 3D.")
            prompt = str(body.get("prompt") or "").strip()
            if len(prompt) > 16000:
                raise ValueError("Write a prompt under 16,000 characters.")
            references = body.get("references") or []
            if not isinstance(references, list) or len(references) > 16:
                raise ValueError("Use up to 16 reference images.")
            for reference in references:
                if not isinstance(reference, dict):
                    raise ValueError("Reference format is invalid.")
                decode_image_reference(str(reference.get("imageDataUrl") or ""))
            videos = self.video_references(project_id, body.get("videoReferences"))
            options: dict[str, Any] = {"aspectRatio": str(body.get("aspectRatio") or ""), "videos": videos,
                                       "negativePrompt": str(body.get("negativePrompt") or "")}
            if isinstance(body.get("duration"), (int, float)) and 1 <= body["duration"] <= 30:
                options["duration"] = body["duration"]
            extra = body.get("options")
            if extra is not None and not isinstance(extra, dict):
                raise ValueError("Options format is invalid.")
            extra = extra or {}
            if re.fullmatch(r"\d{1,3}:\d{1,3}", str(extra.get("aspectRatio") or "")):
                options["aspectRatio"] = str(extra["aspectRatio"])
            if isinstance(extra.get("duration"), (int, float)) and not isinstance(extra["duration"], bool) and 1 <= extra["duration"] <= 120:
                options["duration"] = extra["duration"]
            if re.fullmatch(r"[A-Za-z0-9_.\-:]{1,24}", str(extra.get("resolution") or "")):
                options["resolution"] = str(extra["resolution"])
            if isinstance(extra.get("generateAudio"), bool):
                options["generateAudio"] = extra["generateAudio"]
            if isinstance(extra.get("seed"), int) and not isinstance(extra["seed"], bool) and 0 <= extra["seed"] <= 2**53:
                options["seed"] = extra["seed"]
            if extra.get("negativePrompt"):
                options["negativePrompt"] = str(extra["negativePrompt"])[:5000]
            if isinstance(extra.get("n"), int) and not isinstance(extra["n"], bool) and 1 <= extra["n"] <= 16:
                options["n"] = extra["n"]
            if re.fullmatch(r"[A-Za-z0-9_.\-]{1,24}", str(extra.get("quality") or "")):
                options["quality"] = str(extra["quality"])
            if extra.get("imageMode") in {"first_frame", "reference"}:
                options["imageMode"] = extra["imageMode"]
            if isinstance(extra.get("maxCostUsd"), (int, float)) and not isinstance(extra["maxCostUsd"], bool) and 0 < extra["maxCostUsd"] < 10000:
                options["maxCostUsd"] = round(float(extra["maxCostUsd"]), 4)
            end_image = str(body.get("endImage") or extra.get("endImage") or "")
            if end_image:
                decode_image_reference(end_image)
                options["endImage"] = end_image
            configured =(set(hub.CONNECTIONS) | set(self.mcp.sessions)) if self.mock_ai else self.configured_connections()
            choice = str(body.get("model") or "auto")
            if videos and kind == "video" and choice == "auto" and "vidlab" in configured:
                # Auto with a whole-video reference: the best VidLab model that takes video input.
                takers = [item for item in hub.vidlab_live_models() if item["kind"] == "video" and item.get("acceptsVideo")]
                takers.sort(key=lambda item: (item.get("needsVideo", False), "seedance" not in item["model"], item["model"]))
                if takers:
                    choice = takers[0]["id"]
            live_catalog = hub.full_catalog(configured, include_live=not self.mock_ai,
                                            keys={key: hub.connection_key(self.credential_store, key) for key in ("gemini", "openai", "replicate") if key in configured})
            entry = hub.resolve_model(kind, choice, configured, bool(references),
                                      live_catalog + self.mcp_catalog() + self.comfy_catalog() + self.custom_api_catalog())
            if kind != "3d" and not prompt and not entry.get("promptOptional"):
                raise ValueError("Connect or write a prompt first.")
            if entry.get("promptOptional") and not prompt and not references and not videos:
                raise ValueError("Attach an image or video first.")
            provider = entry["provider"]
            model_id = str(body.get("modelId") or entry.get("model") or "").strip()
            if entry.get("needsModelId") and not model_id:
                raise ValueError(f"Enter a {hub.CONNECTIONS[provider]['name']} model ID for {entry['label']}.")
            run_id = clean_run_id(body.get("runId"))
            run_record_start(folder, {
                "id": run_id, "status": "running", "kind": kind, "prompt": prompt, "model": entry["id"], "modelLabel": entry["label"],
                "provider": provider, "params": run_params(options), "mode": str(body.get("mode") or options.get("imageMode") or ""),
                "referenceAssetIds": clean_run_refs(body.get("referenceAssetIds")), "startedAt": int(time.time() * 1000)})
            cancel_event = comfy_maps.register_cancel(run_id) if entry.get("source") == "comfy" else None
            if entry.get("source") == "comfy":
                workflow = self.comfy.get_workflow(str(entry["model"]))
                images = [decode_image_reference(str(item["imageDataUrl"]))[1] for item in references]
                loras = [item for item in (body.get("loras") or []) if isinstance(item, dict) and str(item.get("name") or "").strip()]
                folder = self.projects.folder(project_id)
                clips = []
                for item in body.get("videoReferences") or []:
                    video_path = self.projects.resolve_ref(folder, str((item or {}).get("sourceFile") or ""))
                    if video_path and video_path.is_file():
                        clips.append((video_path.read_bytes(), video_path.name))
                out = comfy_maps.run_custom_workflow(self.comfy.ensure_running(), workflow, prompt_text=prompt, images=images,
                                                     videos=clips, loras=loras, aspect_ratio=options["aspectRatio"], cancel=cancel_event)
                raw, mime = out["data"], out["mimeType"]
                kind = out["kind"]
            elif entry.get("source") == "custom_api":
                cid = str(entry.get("customApiId") or "")
                cfg = next((item for item in self.list_custom_apis() if item.get("id") == cid), None)
                if not cfg:
                    raise ValueError("This custom API configuration was removed.")
                api_key = str(self.credential_store.get(f"customapi:{cid}") or "").strip()
                c_model = str(body.get("modelId") or entry.get("model") or cfg.get("model") or "").strip()
                if cfg.get("kind") == "video":
                    _, raw, mime = call_video_provider("custom_video", prompt, references[:1], api_key, c_model, str(cfg.get("referenceField") or "image"), str(cfg["apiBase"]))
                else:
                    _, raw, mime = call_custom_image_api(str(cfg["apiBase"]), prompt, references, api_key, c_model, str(cfg.get("protocol") or "openai"), str(cfg.get("referenceField") or "image"))
            elif entry.get("source") == "mcp":
                output = self.mcp.run(provider, str(entry["tool"]), kind, prompt, str(entry.get("model") or "default"),
                                      options["aspectRatio"], [str(item["imageDataUrl"]) for item in references], options=options)
                raw, mime = output if isinstance(output, tuple) else download_generated_media(output, kind)
            elif self.mock_ai:
                aspect = options["aspectRatio"] or ("16:9" if kind == "video" else "1:1")
                if kind == "image":
                    raw, mime = hub.mock_image(prompt, aspect), "image/png"
                elif kind == "3d":
                    raw, mime = hub.mock_glb(), "model/gltf-binary"
                else:
                    raw, mime = hub.mock_video(find_ffmpeg(), aspect), "video/mp4"
            else:
                key = hub.connection_key(self.credential_store, provider)
                urls = [str(item["imageDataUrl"]) for item in references]
                if videos and provider != "vidlab":
                    raise ValueError(f"{entry['label']} can't take a whole video as a reference. Pick a model marked "
                                     "'video in' (for example Seedance or Kling on VidLab).")
                if provider == "vidlab":
                    output = hub.run_vidlab(key, model_id, prompt, urls, options)
                    raw, mime = download_generated_media(output, kind)
                elif provider == "gemini":
                    raw, mime = hub.run_gemini_image(key, model_id, prompt, urls, options)
                    if not mime.startswith("image/png"):
                        from PIL import Image
                        converted = io.BytesIO()
                        with Image.open(io.BytesIO(raw)) as image:
                            image.convert("RGB").save(converted, format="PNG")
                        raw, mime = converted.getvalue(), "image/png"
                elif provider == "fal":
                    output = hub.run_fal(key, model_id, prompt, urls, str(entry.get("referenceField") or "image_url"), kind)
                    raw, mime = download_generated_media(output, kind)
                elif provider == "replicate":
                    output = replicate_prediction(model_id, prompt, references[:1], key, str(entry.get("referenceField") or "image"))
                    raw, mime = download_generated_media(output, kind)
                elif kind == "image" and provider in {"openai", "recraft", "huggingface"}:
                    _, raw, mime = call_image_provider(provider, prompt, references, key, model_id if provider == "openai" else "")
                elif kind == "video" and provider == "huggingface":
                    _, raw, mime = call_video_provider("huggingface", prompt, references[:1], key)
                else:
                    raise ValueError(f"{entry['label']} cannot make {kind}.")
            label = f"{entry['label']} · {prompt[:48]}" if prompt else entry["label"]
            saved = self.projects.save_generated_media(project_id, raw, kind, label, mime)
            run_record_finish(folder, run_id, status="done", kind=kind, finishedAt=int(time.time() * 1000),
                              result={"src": saved.get("src"), "name": saved.get("name"), "sourceFile": saved.get("sourceFile"), "kind": kind})
        except FileNotFoundError as error:
            self._fail_run(folder, run_id, error)
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except hub.NeedsConnection as error:
            self._fail_run(folder, run_id, error)
            self.send_json(HTTPStatus.PRECONDITION_REQUIRED, {"error": str(error), "needsConnection": True})
            return
        except mcp_client.AuthRequired:
            self._fail_run(folder, run_id, "Sign in to this MCP connection in Settings.")
            self.send_json(HTTPStatus.PRECONDITION_REQUIRED, {"error": "Sign in to this MCP connection in Settings.", "needsConnection": True})
            return
        except comfy_maps.RunCancelled:
            comfy_maps.release_cancel(run_id)
            if folder and run_id:
                run_record_finish(folder, run_id, status="cancelled", finishedAt=int(time.time() * 1000))
            self.send_json(HTTPStatus.CONFLICT, {"cancelled": True})
            return
        except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError, base64.binascii.Error) as error:
            self._fail_run(folder, run_id, error)
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        finally:
            if run_id:
                comfy_maps.release_cancel(run_id)
        result = {"media": {**saved, "kind": kind}, "kind": kind, "provider": provider,
                  "providerName": hub.CONNECTIONS.get(provider, {}).get("name") or entry.get("group") or provider, "modelLabel": entry["label"],
                  "local": entry.get("source") == "comfy",
                  "modelChoice": entry["id"], "mock": self.mock_ai}
        if body.get("announce"):
            self.agent_bridge.push({"type": "add_media", "projectId": project_id, "media": result["media"]})
        self.send_json(HTTPStatus.CREATED, result)

    @staticmethod
    def _fail_run(folder: Path | None, run_id: str, error: Any) -> None:
        if folder and run_id:
            run_record_finish(folder, run_id, status="failed", error=str(error)[:600], finishedAt=int(time.time() * 1000))

    def video_references(self, project_id: str, value: Any) -> list[str]:
        """Whole videos from this project, as data URLs for generators that accept video input."""
        if not value:
            return []
        if not isinstance(value, list) or len(value) > 3:
            raise ValueError("Use up to 3 reference videos.")
        folder = self.projects.folder(project_id)
        videos = []
        for item in value:
            path = self.projects.resolve_ref(folder, str((item or {}).get("sourceFile") or ""))
            if not path:
                raise ValueError("A reference video's file is missing. Re-import it and try again.")
            if path.stat().st_size > 100 * 1024 * 1024:
                raise ValueError("Reference videos must be under 100 MB.")
            mime = "video/quicktime" if path.suffix.lower() == ".mov" else "video/webm" if path.suffix.lower() == ".webm" else "video/mp4"
            videos.append(f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}")
        return videos

    def handle_project_data(self, method: str, project_id: str, kind: str, body: dict[str, Any] | None = None) -> None:
        if kind not in PROJECT_DATA_FILES:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Unknown project data kind."})
            return
        try:
            if method == "GET":
                self.send_json(HTTPStatus.OK, read_project_data(self.projects, self.credential_store, project_id, kind))
                return
            folder = self.projects.folder(project_id)
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length > PROJECT_DATA_LIMIT or not isinstance(body, dict):
                self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE if length > PROJECT_DATA_LIMIT else HTTPStatus.BAD_REQUEST,
                               {"error": "Project data must be a JSON object under 8 MB."})
                return
            with PROJECT_DATA_LOCK:
                write_project_data(folder, kind, run_record_merge(folder, body) if kind == "runs" and isinstance(body.get("runs"), list) else body)
            self.send_json(HTTPStatus.OK, {"ok": True})
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
        except ValueError as error:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE if "too large" in str(error) else HTTPStatus.BAD_REQUEST,
                           {"error": str(error)})
        except OSError as error:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})

    def handle_draft(self, body: dict[str, Any]) -> None:
        raw_draft_id = str(body.get("draftId") or "").strip()
        draft_id = raw_draft_id if re.fullmatch(r"[A-Za-z0-9_-]{4,80}", raw_draft_id) else ""
        payload, validation_error = validate_payload(body)
        if validation_error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": validation_error})
            return
        assert payload is not None
        provider_id = str(payload.get("provider") or "gemini")
        if provider_id not in PROVIDERS:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Unsupported drafting provider."})
            return
        if self.mock_ai:
            result = mock_draft(payload)
            result["provider"] = provider_id
            self.send_json(HTTPStatus.OK, result)
            return
        if provider_id in local_cli.APPS:
            if draft_id:
                claude_cli.register_draft(draft_id)
            try:
                args = (SYSTEM_INSTRUCTIONS, OUTPUT_SCHEMA, self.local_command(), draft_id) if draft_id else (SYSTEM_INSTRUCTIONS, OUTPUT_SCHEMA, self.local_command())
                try:
                    result = local_cli.write_prompt(provider_id, payload, *args)
                    result["sessionReset"] = False
                except claude_cli.SessionExpired:
                    # The saved session is gone (pruned or moved machines): start fresh, seeded with the transcript.
                    transcript = str(payload.get("transcript") or "").strip()[:24000]
                    retry = {**payload, "sessionId": ""}
                    if transcript:
                        retry["objective"] = ("CONVERSATION SO FAR (a previous session expired; continue from here)\n"
                                              f"{transcript}\n\n{payload.get('objective') or ''}")
                    result = local_cli.write_prompt(provider_id, retry, *args)
                    result["sessionReset"] = True
                result["provider"] = provider_id
            except claude_cli.DraftCancelled:
                self.send_json(HTTPStatus.CONFLICT, {"cancelled": True})
                return
            except (RuntimeError, ValueError, json.JSONDecodeError) as error:
                self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
                return
            finally:
                if draft_id:
                    claude_cli.release_draft(draft_id)
            self.send_json(HTTPStatus.OK, result)
            return
        api_key = self.provider_key(provider_id, str(payload.pop("apiKey", "") or ""))
        custom_base = None
        if provider_id == "custom" and hasattr(self.credential_store, "get_preferences"):
            prefs = self.credential_store.get_preferences()
            if prefs.get("customApiBase"):
                custom_base = validate_custom_api_base(str(prefs["customApiBase"]))
        if not api_key and not (provider_id == "custom" and custom_base and is_loopback_url(custom_base)):
            self.send_json(
                HTTPStatus.UNAUTHORIZED,
                {"error": f"Add and save a {PROVIDERS[provider_id]['name']} API key in AI settings."},
            )
            return
        try:
            result = (call_openai(payload, api_key) if provider_id == "openai"
                      else call_gemini(payload, api_key) if provider_id == "gemini"
                      else call_anthropic(payload, api_key) if provider_id == "anthropic"
                      else call_openai_compatible(payload, api_key, provider_id, custom_base))
            result["provider"] = provider_id
        except (RuntimeError, ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.OK, result)

    def handle_image_generation(self, project_id: str, body: dict[str, Any]) -> None:
        try:
            self.projects.folder(project_id)
            provider_id = str(body.get("provider") or "")
            if provider_id not in IMAGE_PROVIDERS:
                raise ValueError("Choose an image generator.")
            prompt = str(body.get("prompt") or "").strip()
            if not prompt or len(prompt) > 16000:
                raise ValueError("Enter a prompt under 16,000 characters.")
            references = body.get("references") or []
            if not isinstance(references, list) or len(references) > 10:
                raise ValueError("Choose up to 10 reference images.")
            for reference in references:
                if not isinstance(reference, dict):
                    raise ValueError("Reference format is invalid.")
                decode_image_reference(str(reference.get("imageDataUrl") or ""))
            if self.mock_ai:
                # A tiny valid PNG keeps the full save/import flow testable without a paid request.
                raw = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGOsKXrHwMDAxAAGABYIAeD02isnAAAAAElFTkSuQmCC")
                model = "mock-image"
            else:
                key = image_provider_key(self.credential_store, provider_id)
                custom_base = str(body.get("apiBase") or "") if provider_id == "custom" else ""
                if not key and not (provider_id == "custom" and urllib.parse.urlparse(validate_custom_api_base(custom_base)).hostname in {"localhost", "127.0.0.1", "::1"}):
                    self.send_json(HTTPStatus.UNAUTHORIZED, {"error": f"Connect {IMAGE_PROVIDERS[provider_id]['name']} in Generate image."})
                    return
                model, raw, _ = call_image_provider(provider_id, prompt, references, key,
                                                    str(body.get("model") or ""), str(body.get("referenceField") or "image"), custom_base)
            saved = self.projects.save_generated_image(project_id, raw, provider_id)
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except (OSError, ValueError, RuntimeError, base64.binascii.Error) as error:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.CREATED, {"image": saved, "model": model, "provider": provider_id})

    def handle_video_generation(self, project_id: str, body: dict[str, Any]) -> None:
        try:
            self.projects.folder(project_id)
            provider_id = str(body.get("provider") or "")
            if provider_id not in VIDEO_PROVIDERS:
                raise ValueError("Choose a video API provider.")
            prompt = str(body.get("prompt") or "").strip()
            if not prompt or len(prompt) > 16000:
                raise ValueError("Enter a video prompt under 16,000 characters.")
            references = body.get("references") or []
            if not isinstance(references, list) or len(references) > 1:
                raise ValueError("Select at most one image for video guidance.")
            for reference in references:
                if not isinstance(reference, dict):
                    raise ValueError("Reference format is invalid.")
                decode_image_reference(str(reference.get("imageDataUrl") or ""))
            if self.mock_ai:
                raise ValueError("Mock mode cannot render video. Connect a video API to test rendering.")
            key = image_provider_key(self.credential_store, provider_id)
            custom_endpoint = str(body.get("apiBase") or "") if provider_id == "custom_video" else ""
            if not key and not (provider_id == "custom_video" and urllib.parse.urlparse(validate_custom_api_base(custom_endpoint)).hostname in {"localhost", "127.0.0.1", "::1"}):
                self.send_json(HTTPStatus.UNAUTHORIZED, {"error": f"Connect {VIDEO_PROVIDERS[provider_id]['name']} in Generate video."})
                return
            model, raw, mime = call_video_provider(provider_id, prompt, references, key,
                                                   str(body.get("model") or ""), str(body.get("referenceField") or "image"), custom_endpoint)
            saved = self.projects.save_generated_video(project_id, raw, provider_id, mime)
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return
        except (OSError, ValueError, RuntimeError, base64.binascii.Error) as error:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": str(error)})
            return
        self.send_json(HTTPStatus.CREATED, {"video": saved, "model": model, "provider": provider_id})


MCP_LOCK = threading.Lock()
SECRET_CHUNK = 1000


def build_mcp_manager(store: Any) -> mcp_client.McpManager:
    def load() -> list[dict[str, Any]]:
        if isinstance(store, JsonCredentialStore):
            value = store.read().get("preferences", {}).get("mcpServers")
        else:
            value = getattr(store, "mcp_servers", [])
        return [item for item in value or [] if isinstance(item, dict)]

    def save(configs: list[dict[str, Any]]) -> None:
        if isinstance(store, JsonCredentialStore):
            data = store.read()
            data.setdefault("preferences", {})["mcpServers"] = configs
            store.write(data)
        else:
            store.mcp_servers = configs

    def get_secret(name: str) -> str | None:
        head = store.get(name)
        if head and head.startswith("chunks:"):
            return "".join(store.get(f"{name}#{index}") or "" for index in range(int(head.split(":", 1)[1])))
        return head

    def set_secret(name: str, value: str) -> None:
        delete_secret(name)
        if len(value) <= SECRET_CHUNK:
            store.set(name, value)
            return
        parts = [value[index:index + SECRET_CHUNK] for index in range(0, len(value), SECRET_CHUNK)]
        for index, part in enumerate(parts):
            store.set(f"{name}#{index}", part)
        store.set(name, f"chunks:{len(parts)}")

    def delete_secret(name: str) -> None:
        try:
            head = store.get(name)
        except OSError:
            head = None
        if head and head.startswith("chunks:"):
            for index in range(int(head.split(":", 1)[1])):
                store.delete(f"{name}#{index}")
        if head:
            store.delete(name)

    return mcp_client.McpManager(load, save, get_secret, set_secret, delete_secret)


def current_windows_desktop() -> str:
    """Return the active Win32 desktop name for this thread (e.g. 'Default' on user desktop)."""
    if sys.platform != "win32":
        return "default"
    try:
        import ctypes

        k32 = ctypes.windll.kernel32
        u32 = ctypes.windll.user32
        hd = u32.GetThreadDesktop(k32.GetCurrentThreadId())
        if not hd:
            return "unknown"
        buf = ctypes.create_unicode_buffer(256)
        needed = ctypes.c_ulong()
        if u32.GetUserObjectInformationW(hd, 2, buf, 512, ctypes.byref(needed)):
            return str(buf.value or "unknown")
    except Exception:
        pass
    return "unknown"


def is_interactive_desktop() -> bool:
    """Return True if Explorer/Tk dialogs opened by this process will be visible to the desktop user."""
    if sys.platform != "win32":
        return True
    return current_windows_desktop().strip().lower() == "default"


def _quick_skill_count(folder: Path) -> int:
    try:
        if (folder / "SKILL.md").is_file():
            return 1
        count = 0
        for item in folder.iterdir():
            if count >= 50:
                break
            if item.is_dir() and (item / "SKILL.md").is_file():
                count += 1
            elif item.is_file() and item.suffix.lower() == ".md":
                count += 1
        return count
    except OSError:
        return 0


def list_local_directories(
    requested_path: str = "",
    quick_links: list[dict[str, str]] | None = None,
    include_files: bool = False,
) -> dict[str, Any]:
    """List subdirectories (and optionally files) on the local machine for the in-app browser."""
    candidate = Path(requested_path).expanduser() if requested_path.strip() else Path.home()
    try:
        target = candidate.resolve()
    except OSError:
        target = Path.home().resolve()
    while not target.is_dir():
        if target.parent == target:
            target = Path.home().resolve()
            break
        target = target.parent

    parent = str(target.parent) if target.parent != target else None
    dirs: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []
    try:
        entries = sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
    except OSError as error:
        raise OSError(f"Cannot read {target}: {error}") from error

    for entry in entries:
        if entry.name.startswith(".") and entry.name not in {".claude", ".codex", ".gemini", ".agents"}:
            continue
        try:
            if entry.is_dir():
                dirs.append({
                    "name": entry.name,
                    "path": str(entry),
                    "skillCount": _quick_skill_count(entry),
                })
                if len(dirs) >= 300:
                    break
            elif include_files and entry.is_file() and len(files) < 200:
                files.append({"name": entry.name, "size": entry.stat().st_size})
        except OSError:
            continue

    drives: list[str] = []
    if sys.platform == "win32":
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZAB":
            drive = Path(f"{letter}:\\")
            try:
                if drive.exists():
                    drives.append(str(drive))
            except OSError:
                continue

    filtered_links: list[dict[str, str]] = []
    for item in (quick_links or []):
        p = Path(item["path"])
        try:
            if p.is_dir():
                filtered_links.append({"label": item["label"], "path": str(p.resolve())})
        except OSError:
            continue

    return {
        "path": str(target),
        "parent": parent,
        "dirs": dirs,
        "files": files if include_files else [],
        "drives": drives,
        "quickLinks": filtered_links,
        "desktopInteractive": is_interactive_desktop(),
        "skillCount": _quick_skill_count(target),
    }


def _bring_explorer_to_front(folder_name: str, timeout: float = 1.8) -> None:
    """Bring the matching Windows Explorer folder window above the browser."""
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    target_lower = folder_name.lower()
    deadline = time.monotonic() + timeout

    while time.monotonic() < deadline:
        matched: list[int] = []

        def callback(hwnd: int, _lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            if cls.value != "CabinetWClass":
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                user32.GetWindowTextW(hwnd, buf, length + 1)
                if not target_lower or target_lower in buf.value.lower():
                    matched.append(hwnd)
            return True

        user32.EnumWindows(EnumWindowsProc(callback), 0)
        if matched:
            hwnd = matched[0]
            try:
                user32.AllowSetForegroundWindow(0xFFFFFFFF)
                user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                fg = user32.GetForegroundWindow()
                cur_tid = kernel32.GetCurrentThreadId()
                fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
                attached = bool(fg_tid and fg_tid != cur_tid and user32.AttachThreadInput(cur_tid, fg_tid, True))
                try:
                    user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x0003)  # HWND_TOPMOST
                    user32.SetWindowPos(hwnd, -2, 0, 0, 0, 0, 0x0003)  # HWND_NOTOPMOST
                    user32.BringWindowToTop(hwnd)
                    user32.SetForegroundWindow(hwnd)
                finally:
                    if attached:
                        user32.AttachThreadInput(cur_tid, fg_tid, False)
            except Exception:
                pass
            return
        time.sleep(0.08)


def open_in_file_manager(folder: Path) -> None:
    """Show a folder in Explorer, Finder or the desktop's file manager."""
    resolved = Path(folder).resolve()
    if sys.platform == "win32":
        import ctypes

        try:
            ctypes.windll.user32.AllowSetForegroundWindow(0xFFFFFFFF)
        except Exception:
            pass
        opened = False
        try:
            ret = ctypes.windll.shell32.ShellExecuteW(None, "open", str(resolved), None, None, 1)
            opened = int(ret) > 32
        except Exception:
            opened = False
        if not opened:
            try:
                si = subprocess.STARTUPINFO()
                si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                si.wShowWindow = 1
                subprocess.Popen(
                    ["explorer.exe", str(resolved)],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    close_fds=True,
                    startupinfo=si,
                    creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
                )  # noqa: S603, S607 - local folder we own
            except OSError:
                os.startfile(str(resolved))  # type: ignore[attr-defined]  # noqa: S606 - fallback
        threading.Thread(target=_bring_explorer_to_front, args=(resolved.name, 2.5), daemon=True).start()
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(resolved)])
    else:
        subprocess.Popen(["xdg-open", str(resolved)])


def pick_folder_dialog(initial_dir: str = "", title: str = "Select folder") -> str | None:
    """Open a native OS folder selection dialog on top and return the chosen path or None."""
    script = (
        "import ctypes, sys, tkinter as tk\n"
        "from tkinter import filedialog\n"
        "try:\n"
        "    ctypes.windll.user32.AllowSetForegroundWindow(0xFFFFFFFF)\n"
        "except Exception:\n"
        "    pass\n"
        "root = tk.Tk()\n"
        "root.withdraw()\n"
        "root.attributes('-topmost', True)\n"
        "root.lift()\n"
        "root.update_idletasks()\n"
        "try:\n"
        "    root.focus_force()\n"
        "    ctypes.windll.user32.SetForegroundWindow(root.winfo_id())\n"
        "except Exception:\n"
        "    pass\n"
        "chosen = filedialog.askdirectory(parent=root, title=(sys.argv[2] if len(sys.argv) > 2 else 'Select folder'), mustexist=True, "
        "initialdir=(sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else None))\n"
        "root.destroy()\n"
        "if chosen:\n"
        "    print(chosen)\n"
    )
    kwargs: dict[str, Any] = {"capture_output": True, "text": True, "timeout": 300, "check": False}
    if sys.platform == "win32":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 0
        kwargs["startupinfo"] = si
    result = subprocess.run([sys.executable, "-c", script, initial_dir or str(Path.home()), title], **kwargs)
    chosen = (result.stdout or "").strip()
    return chosen or None


class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self) -> None:
        if sys.platform == "win32" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main() -> None:
    default_settings_file = default_data_dir() / "settings.json"
    parser = argparse.ArgumentParser(description="Run the local AI Canvas prototype server.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--mock-ai", action="store_true", help="Return structured mock drafts without network access.")
    parser.add_argument("--volatile-credentials", action="store_true", help="Keep provider keys in memory for this run.")
    parser.add_argument(
        "--settings-file",
        type=Path,
        default=default_settings_file,
        help="App preferences file; provider keys use the device credential store.",
    )
    parser.add_argument(
        "--projects-dir",
        type=Path,
        default=default_projects_dir(),
        help="Root folder containing one directory per project.",
    )
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"}:
        parser.error("The desktop source server only binds to loopback. Use 127.0.0.1 or localhost.")
    handler = partial(CanvasRequestHandler, directory=str(STATIC_DIR))
    server = ExclusiveThreadingHTTPServer((args.host, args.port), handler)
    server.mock_ai = args.mock_ai  # type: ignore[attr-defined]
    if args.volatile_credentials:
        server.credential_store = MemoryCredentialStore()  # type: ignore[attr-defined]
    else:
        server.credential_store = JsonCredentialStore(args.settings_file)  # type: ignore[attr-defined]
    server.project_repository = ProjectRepository(args.projects_dir)  # type: ignore[attr-defined]
    server.video_jobs = VideoJobManager(server.project_repository)  # type: ignore[attr-defined]
    server.agent_bridge = AgentBridge()  # type: ignore[attr-defined]
    server.storage = StorageService(server.project_repository)  # type: ignore[attr-defined]
    server.comfy = comfy_runner.ComfyUIManager(default_data_dir() / "comfy_config.json")  # type: ignore[attr-defined]
    atexit.register(server.comfy.stop)
    mode = "mock AI" if args.mock_ai else "provider APIs"
    print(f"AI Canvas running at http://{args.host}:{args.port} ({mode})")
    print(f"Projects folder: {server.project_repository.root}")  # type: ignore[attr-defined]
    if isinstance(server.credential_store, JsonCredentialStore):  # type: ignore[attr-defined]
        print(f"Settings file: {server.credential_store.path}")  # type: ignore[attr-defined]
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

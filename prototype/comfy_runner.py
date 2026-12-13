"""Manage a local ComfyUI background server and saved custom API workflows."""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import comfy_maps

DEFAULT_URL = "http://127.0.0.1:8188"


class ComfyUIManager:
    def __init__(self, config_path: Path) -> None:
        self.config_path = Path(config_path)
        self.log_path = self.config_path.with_name("comfyui.log")
        self._lock = threading.RLock()
        self._proc: subprocess.Popen[bytes] | None = None
        self._log_handle: Any = None
        self._config = self._load()

    def _default_config(self) -> dict[str, Any]:
        return {
            "serverUrl": DEFAULT_URL,
            "installDir": "",
            "pythonPath": "",
            "extraArgs": "",
            "autoStart": True,
            "workflows": [],
        }

    def _load(self) -> dict[str, Any]:
        base = self._default_config()
        if not self.config_path.is_file():
            return base
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8"))
        except (OSError, ValueError, json.JSONDecodeError):
            return base
        if not isinstance(raw, dict):
            return base
        for key in ("serverUrl", "installDir", "pythonPath", "extraArgs"):
            if isinstance(raw.get(key), str):
                base[key] = raw[key]
        if isinstance(raw.get("autoStart"), bool):
            base["autoStart"] = raw["autoStart"]
        if isinstance(raw.get("workflows"), list):
            base["workflows"] = [w for w in raw["workflows"] if isinstance(w, dict) and w.get("id")]
        return base

    def _save(self) -> None:
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.config_path.with_name(f".{self.config_path.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(self._config, indent=2), encoding="utf-8")
        tmp.replace(self.config_path)

    @staticmethod
    def auto_detect_install(folder: str | Path) -> dict[str, str]:
        root = Path(folder).expanduser()
        if not root.exists():
            return {"mainPy": "", "installDir": str(root), "pythonPath": ""}
        if root.is_file() and root.name == "main.py":
            root = root.parent
        main_candidates = [root / "main.py", root / "ComfyUI" / "main.py"]
        main_py = next((c for c in main_candidates if c.is_file()), None)
        comfy_dir = main_py.parent if main_py else root
        py_candidates = [
            root / "python_embeded" / "python.exe",
            root.parent / "python_embeded" / "python.exe",
            comfy_dir / ".venv" / "Scripts" / "python.exe",
            comfy_dir / "venv" / "Scripts" / "python.exe",
            root / ".venv" / "Scripts" / "python.exe",
            root / "venv" / "Scripts" / "python.exe",
            comfy_dir / ".venv" / "bin" / "python",
            comfy_dir / "venv" / "bin" / "python",
        ]
        py_path = next((p for p in py_candidates if p.is_file()), None)
        return {
            "mainPy": str(main_py) if main_py else "",
            "installDir": str(comfy_dir),
            "pythonPath": str(py_path) if py_path else "",
        }

    def is_reachable(self, url: str | None = None, fresh: bool = False) -> bool:
        target = url or self._config.get("serverUrl") or DEFAULT_URL
        cache = getattr(self, "_reach_cache", {})
        hit = cache.get(target)
        if hit and not fresh and time.monotonic() - hit[1] < 3:
            return hit[0]
        try:
            clean = comfy_maps.server_url(target)
            comfy_maps._request(clean, "/system_stats", timeout=0.8, limit=128 * 1024)
            alive = True
        except (ValueError, RuntimeError, OSError):
            alive = False
        cache[target] = (alive, time.monotonic())
        self._reach_cache = cache
        return alive

    def _managed_alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def public_workflows(self) -> list[dict[str, Any]]:
        out = []
        for w in self._config.get("workflows") or []:
            out.append({
                "id": w.get("id"),
                "name": w.get("name") or "Custom workflow",
                "kind": w.get("kind") or "image",
                "bindings": w.get("bindings") or {},
                "nodeCount": len(w.get("workflow") or {}),
                "needsImage": bool(w.get("needsImage")) or bool((w.get("bindings") or {}).get("imageNodeIds")),
                "starter": bool(w.get("starter")),
                "updatedAt": w.get("updatedAt") or "",
            })
        return out

    def status(self) -> dict[str, Any]:
        with self._lock:
            url = self._config.get("serverUrl") or DEFAULT_URL
            install_dir = self._config.get("installDir") or ""
            detected = self.auto_detect_install(install_dir) if install_dir else {"mainPy": "", "pythonPath": ""}
            python_path = self._config.get("pythonPath") or detected.get("pythonPath") or ""
            running = self.is_reachable(url)
            return {
                "running": running,
                "managed": self._managed_alive(),
                "managedPid": self._proc.pid if self._managed_alive() and self._proc else None,
                "serverUrl": url,
                "installDir": install_dir,
                "pythonPath": python_path,
                "extraArgs": self._config.get("extraArgs") or "",
                "autoStart": bool(self._config.get("autoStart", True)),
                "detectedMainPy": detected.get("mainPy") or "",
                "found": [] if install_dir else discover_installs(),
                "workflows": self.public_workflows(),
            }

    def update_config(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if "serverUrl" in payload and str(payload["serverUrl"]).strip():
                self._config["serverUrl"] = comfy_maps.server_url(str(payload["serverUrl"]))
            if "installDir" in payload:
                raw_dir = str(payload["installDir"] or "").strip()
                if raw_dir:
                    detected = self.auto_detect_install(raw_dir)
                    self._config["installDir"] = detected["installDir"]
                    if not str(payload.get("pythonPath") or "").strip() and detected["pythonPath"]:
                        self._config["pythonPath"] = detected["pythonPath"]
                else:
                    self._config["installDir"] = ""
            if "pythonPath" in payload and str(payload["pythonPath"] or "").strip():
                self._config["pythonPath"] = str(payload["pythonPath"]).strip()
            if "extraArgs" in payload:
                self._config["extraArgs"] = str(payload["extraArgs"] or "").strip()
            if "autoStart" in payload:
                self._config["autoStart"] = bool(payload["autoStart"])
            self._save()
            return self.status()

    def start(self, wait_seconds: float = 150.0) -> dict[str, Any]:
        with self._lock:
            url = comfy_maps.server_url(str(self._config.get("serverUrl") or DEFAULT_URL))
            if self.is_reachable(url, fresh=True):
                return self.status()
            install_dir = str(self._config.get("installDir") or "").strip()
            if not install_dir:
                raise RuntimeError("Choose your ComfyUI folder in Settings → Local ComfyUI first.")
            detected = self.auto_detect_install(install_dir)
            main_py = Path(detected["mainPy"]) if detected["mainPy"] else (Path(install_dir) / "main.py")
            if not main_py.is_file():
                raise RuntimeError(f"Could not find main.py inside {install_dir}.")
            python_exe = str(self._config.get("pythonPath") or detected["pythonPath"] or sys.executable).strip()
            if not Path(python_exe).is_file():
                raise RuntimeError(f"Python executable not found: {python_exe}")

            parsed = __import__("urllib.parse").parse.urlparse(url)
            port = parsed.port or 8188
            host = parsed.hostname or "127.0.0.1"
            cmd = [python_exe, "-s", str(main_py), "--listen", host, "--port", str(port), "--disable-auto-launch"]
            extra = str(self._config.get("extraArgs") or "").strip()
            if extra:
                cmd.extend(shlex.split(extra, posix=sys.platform != "win32"))

            self.log_path.parent.mkdir(parents=True, exist_ok=True)
            if self._log_handle:
                try:
                    self._log_handle.close()
                except OSError:
                    pass
            self._log_handle = self.log_path.open("ab")
            kwargs: dict[str, Any] = {
                "cwd": str(main_py.parent),
                "stdin": subprocess.DEVNULL,
                "stdout": self._log_handle,
                "stderr": subprocess.STDOUT,
            }
            if sys.platform == "win32":
                kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            self._proc = subprocess.Popen(cmd, **kwargs)  # noqa: S603 - configured local install

        deadline = time.monotonic() + wait_seconds
        while time.monotonic() < deadline:
            if self.is_reachable(url, fresh=True):
                return self.status()
            if self._proc and self._proc.poll() is not None:
                tail = ""
                try:
                    tail = self.log_path.read_text(encoding="utf-8", errors="replace")[-500:].strip()
                except OSError:
                    pass
                raise RuntimeError(f"ComfyUI exited early: {tail or f'code {self._proc.returncode}'}")
            time.sleep(0.5)
        raise TimeoutError("Timed out waiting for background ComfyUI to start. Check Settings → Local ComfyUI.")

    def ensure_running(self) -> str:
        url = comfy_maps.server_url(str(self._config.get("serverUrl") or DEFAULT_URL))
        if self.is_reachable(url, fresh=True):
            return url
        if self._config.get("installDir") and self._config.get("autoStart", True):
            self.start()
            return url
        raise RuntimeError("Local ComfyUI is not running. Start it or configure your folder in Settings → Local ComfyUI.")

    def stop(self) -> dict[str, Any]:
        with self._lock:
            if self._proc and self._proc.poll() is None:
                self._proc.terminate()
                try:
                    self._proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    self._proc.kill()
            self._proc = None
            if self._log_handle:
                try:
                    self._log_handle.close()
                except OSError:
                    pass
                self._log_handle = None
        return self.status()

    def list_loras(self) -> list[str]:
        with self._lock:
            url = str(self._config.get("serverUrl") or DEFAULT_URL)
            install_dir = str(self._config.get("installDir") or "")
        return list_loras(url, install_dir)

    def free_vram(self) -> dict[str, Any]:
        url = comfy_maps.server_url(str(self._config.get("serverUrl") or DEFAULT_URL))
        comfy_maps._request(
            url,
            "/free",
            json.dumps({"unload_models": True, "free_memory": True}).encode("utf-8"),
            "application/json",
            timeout=5,
        )
        return self.status()

    def save_workflow(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        if not name:
            raise ValueError("Give this workflow shortcut a name.")
        kind = str(payload.get("kind") or "image").strip().lower()
        if kind not in {"image", "video", "tool"}:
            raise ValueError("Workflow kind must be image, video, or tool.")
        workflow = payload.get("workflow")
        info = comfy_maps.inspect_workflow_api(workflow)
        bindings = payload.get("bindings") or info["suggestedBindings"]
        output_id = str(bindings.get("outputNodeId") or "")
        if not output_id or output_id not in workflow:
            raise ValueError("Choose a valid SaveImage, PreviewImage, or Video output node.")
        wf_id = str(payload.get("id") or "").strip()
        if not re.fullmatch(r"cw-[a-f0-9]+", wf_id):
            wf_id = "cw-" + uuid.uuid4().hex[:10]
        entry = {
            "id": wf_id,
            "name": name[:80],
            "kind": kind,
            "workflow": workflow,
            "bindings": {
                "promptNodeId": str(bindings.get("promptNodeId") or ""),
                "imageNodeIds": [str(x) for x in (bindings.get("imageNodeIds") or []) if str(x) in workflow],
                "videoNodeId": str(bindings.get("videoNodeId") or ""),
                "sizeNodeId": str(bindings.get("sizeNodeId") or ""),
                "seedNodeIds": [str(x) for x in (bindings.get("seedNodeIds") or []) if str(x) in workflow],
                "outputNodeId": output_id,
                "randomizeSeed": bool(bindings.get("randomizeSeed", True)),
            },
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "needsImage": bool(payload.get("needsImage")),
            "starter": bool(payload.get("starter")),
        }
        with self._lock:
            existing = [w for w in (self._config.get("workflows") or []) if w.get("id") != wf_id]
            existing.insert(0, entry)
            self._config["workflows"] = existing
            self._save()
        return self.status()

    def add_starters(self) -> dict[str, Any]:
        """Build working workflows from the models ComfyUI has installed (first checkpoint)."""
        url = self.ensure_running()
        checkpoints = list_checkpoints(url)
        if not checkpoints:
            raise RuntimeError("ComfyUI has no checkpoint models yet. Put a .safetensors model in ComfyUI/models/checkpoints and try again.")
        with self._lock:
            existing = {w.get("name") for w in self._config.get("workflows") or []}
        added = 0
        for graph in starter_graphs(checkpoints[0]):
            if graph["name"] in existing:
                continue
            self.save_workflow({**graph, "starter": True})
            added += 1
        status = self.status()
        status["added"] = added
        status["checkpoints"] = checkpoints
        return status

    def delete_workflow(self, workflow_id: str) -> dict[str, Any]:
        with self._lock:
            self._config["workflows"] = [w for w in (self._config.get("workflows") or []) if w.get("id") != workflow_id]
            self._save()
        return self.status()

    def get_workflow(self, workflow_id: str) -> dict[str, Any]:
        with self._lock:
            for w in self._config.get("workflows") or []:
                if w.get("id") == workflow_id:
                    return w
        raise KeyError("Workflow shortcut not found.")


# ---------------------------------------------------------------- finding ComfyUI and starter workflows
def discover_installs() -> list[dict[str, str]]:
    """Common places people keep ComfyUI (git clone, portable build, ComfyUI Desktop)."""
    home = Path.home()
    candidates = [home / "ComfyUI", home / "Documents" / "ComfyUI", home / "Desktop" / "ComfyUI",
                  home / "Downloads" / "ComfyUI_windows_portable", home / "ComfyUI_windows_portable",
                  Path("C:/ComfyUI"), Path("C:/ComfyUI_windows_portable"), Path("D:/ComfyUI"), Path("D:/ComfyUI_windows_portable")]
    found, seen = [], set()
    for candidate in candidates:
        try:
            if not candidate.exists():
                continue
        except OSError:
            continue
        info = ComfyUIManager.auto_detect_install(candidate)
        if info["mainPy"] and info["installDir"] not in seen:
            seen.add(info["installDir"])
            found.append(info)
    return found


def list_checkpoints(base_url: str) -> list[str]:
    try:
        info = json.loads(comfy_maps._request(comfy_maps.server_url(base_url), "/object_info/CheckpointLoaderSimple", timeout=8, limit=4 * 1024 * 1024))
        options = info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
        return [str(name) for name in options if isinstance(name, str)]
    except (KeyError, IndexError, TypeError, ValueError, RuntimeError, OSError):
        return []


LORA_SUFFIXES = {".safetensors", ".pt", ".ckpt", ".bin"}


def list_loras(base_url: str, install_dir: str = "") -> list[str]:
    """Discover local ComfyUI LoRAs from the running server or <install_dir>/models/loras."""
    seen: dict[str, str] = {}
    if base_url:
        try:
            info = json.loads(comfy_maps._request(comfy_maps.server_url(base_url), "/object_info/LoraLoader", timeout=4, limit=4 * 1024 * 1024))
            options = info["LoraLoader"]["input"]["required"]["lora_name"][0]
            for item in options:
                if isinstance(item, str) and item.strip():
                    clean = item.strip()
                    seen.setdefault(clean.lower(), clean)
        except (KeyError, IndexError, TypeError, ValueError, RuntimeError, OSError):
            pass

    if not seen and install_dir:
        loras_root = Path(install_dir) / "models" / "loras"
        try:
            if loras_root.is_dir():
                root_resolved = loras_root.resolve()
                for entry in loras_root.rglob("*"):
                    if not entry.is_file() or entry.suffix.lower() not in LORA_SUFFIXES:
                        continue
                    try:
                        rel = entry.resolve().relative_to(root_resolved)
                    except (OSError, ValueError):
                        continue
                    if len(rel.parts) > 4:
                        continue
                    posix = rel.as_posix()
                    seen.setdefault(posix.lower(), posix)
                    if len(seen) >= 300:
                        break
        except OSError:
            pass

    return sorted(seen.values(), key=str.casefold)[:300]


def _native_size(checkpoint: str) -> int:
    lowered = checkpoint.lower()
    return 1024 if any(word in lowered for word in ("xl", "sd3", "flux", "1024", "pony", "illustrious")) else 512


def starter_graphs(checkpoint: str) -> list[dict[str, Any]]:
    """Ready-to-run API-format graphs: text to image, and image to image (variations)."""
    size = _native_size(checkpoint)
    base = {
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": checkpoint}, "_meta": {"title": "Model"}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "a photo", "clip": ["4", 1]}, "_meta": {"title": "Positive Prompt"}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry, low quality, watermark, text, deformed", "clip": ["4", 1]}, "_meta": {"title": "Negative Prompt"}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "AICanvas", "images": ["8", 0]}, "_meta": {"title": "Output"}},
    }
    text = json.loads(json.dumps(base))
    text["5"] = {"class_type": "EmptyLatentImage", "inputs": {"width": size, "height": size, "batch_size": 1}, "_meta": {"title": "Size"}}
    text["3"] = {"class_type": "KSampler", "inputs": {"seed": 1, "steps": 24, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras",
                                                      "denoise": 1.0, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}}
    image = json.loads(json.dumps(base))
    image["10"] = {"class_type": "LoadImage", "inputs": {"image": "example.png"}, "_meta": {"title": "Reference image"}}
    image["12"] = {"class_type": "ImageScaleToTotalPixels", "inputs": {"upscale_method": "lanczos", "megapixels": round(size * size / 1_000_000, 2), "resolution_steps": 8, "image": ["10", 0]}}
    image["11"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["12", 0], "vae": ["4", 2]}}
    image["3"] = {"class_type": "KSampler", "inputs": {"seed": 1, "steps": 24, "cfg": 7.0, "sampler_name": "dpmpp_2m", "scheduler": "karras",
                                                       "denoise": 0.7, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["11", 0]}}
    label = Path(checkpoint).stem.replace("-pruned-emaonly", "").replace("-fp16", "")[:40]
    return [{"name": f"{label} · Text to image", "kind": "image", "workflow": text},
            {"name": f"{label} · Image to image", "kind": "image", "workflow": image, "needsImage": True}]

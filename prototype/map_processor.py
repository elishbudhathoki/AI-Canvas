"""Local derived-reference maps using OpenCV, Depth Anything, and ControlNet Aux.

The source image never leaves the local server. Learned detectors download their
published weights on first use and then use the local Hugging Face cache.
"""

from __future__ import annotations

import base64
import importlib.util
import io
import json
import threading
from pathlib import Path
from typing import Any

MAP_TYPES = ("canny", "lineart", "depth", "pose", "softedge", "normal", "scribble", "animal_pose")
MODEL_REPOSITORY = "lllyasviel/Annotators"
DEPTH_MODEL = "depth-anything/Depth-Anything-V2-Small-hf"
REGISTRY_FILE = Path(__file__).resolve().with_name("map_models.json")
QUALITY_TIERS = ("auto", "gpu", "cpu")
_detectors: dict[str, Any] = {}
_model_lock = threading.RLock()
_quality_tier = "auto"
_cached_device: str | None = None


def load_map_registry() -> dict[str, Any]:
    if REGISTRY_FILE.is_file():
        try:
            data = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("maps"), dict):
                return data
        except (OSError, ValueError):
            pass
    return {"version": "fallback", "tiers": {"auto": "Auto", "gpu": "Studio GPU", "cpu": "Fast CPU"}, "maps": {}}


def detect_device() -> str:
    global _cached_device
    if _cached_device is not None:
        return _cached_device
    if importlib.util.find_spec("torch") is None:
        _cached_device = "cpu"
        return _cached_device
    try:
        import torch

        if torch.cuda.is_available():
            _cached_device = "cuda"
        elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            _cached_device = "mps"
        else:
            _cached_device = "cpu"
    except Exception:  # noqa: BLE001 - optional torch dependency
        _cached_device = "cpu"
    return _cached_device


def get_quality_tier() -> str:
    return _quality_tier


def set_quality_tier(tier: str) -> str:
    global _quality_tier
    cleaned = str(tier or "auto").strip().lower()
    if cleaned not in QUALITY_TIERS:
        raise ValueError("Choose Auto, Studio GPU, or Fast CPU for map quality.")
    _quality_tier = cleaned
    return _quality_tier


def _effective_tier(quality: str | None = None) -> tuple[str, str]:
    configured = str(quality or _quality_tier or "auto").strip().lower()
    if configured not in QUALITY_TIERS:
        configured = "auto"
    device = detect_device()
    if configured == "gpu":
        return "gpu", device
    if configured == "cpu":
        return "cpu", "cpu"
    return ("gpu" if device in {"cuda", "mps"} else "cpu"), device


def _depth_repo_for_tier(effective: str) -> str:
    registry = load_map_registry().get("maps") or {}
    entry = registry.get("depth") if isinstance(registry, dict) else None
    if isinstance(entry, dict):
        spec = entry.get(effective)
        if isinstance(spec, dict) and isinstance(spec.get("repo"), str) and spec["repo"]:
            return spec["repo"]
    return "depth-anything/Depth-Anything-V2-Large-hf" if effective == "gpu" else DEPTH_MODEL


def _detector(kind: str) -> Any:
    with _model_lock:
        if kind not in _detectors:
            try:
                from controlnet_aux import HEDdetector, LineartDetector, NormalBaeDetector, OpenposeDetector
            except ImportError as error:
                raise RuntimeError(
                    "Learned map types need the optional map models. "
                    "Install requirements-maps.txt, then retry."
                ) from error
            classes = {
                "lineart": LineartDetector,
                "pose": OpenposeDetector,
                "softedge": HEDdetector,
                "scribble": HEDdetector,
                "normal": NormalBaeDetector,
            }
            if kind == "animal_pose":
                raise RuntimeError("Animal pose needs a ComfyUI AnimalPosePreprocessor workflow. Select My ComfyUI models and import its API workflow.")
            cache_key = "hed" if kind in {"softedge", "scribble"} else kind
            if cache_key not in _detectors:
                _detectors[cache_key] = classes[kind].from_pretrained(MODEL_REPOSITORY)
            return _detectors[cache_key]
        return _detectors[kind]


def _depth_map(source: Any, quality: str | None = None) -> Any:
    try:
        import numpy as np
        import torch
        from PIL import Image
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation
    except ImportError as error:
        raise RuntimeError("Install requirements-maps.txt to enable detailed depth maps.") from error
    effective, device = _effective_tier(quality)
    repo = _depth_repo_for_tier(effective)
    run_device = device if effective == "gpu" and device in {"cuda", "mps"} else "cpu"
    cache_key = f"depth:{repo}:{run_device}"
    with _model_lock:
        if cache_key not in _detectors:
            try:
                processor = AutoImageProcessor.from_pretrained(repo, local_files_only=True)
                model = AutoModelForDepthEstimation.from_pretrained(repo, local_files_only=True).eval()
            except OSError:
                processor = AutoImageProcessor.from_pretrained(repo)
                model = AutoModelForDepthEstimation.from_pretrained(repo).eval()
            if run_device != "cpu":
                try:
                    model = model.to(run_device)
                except Exception:  # noqa: BLE001 - safe CPU fallback
                    run_device = "cpu"
            _detectors[cache_key] = (processor, model, run_device)
        processor, model, actual_device = _detectors[cache_key]
        working = source.copy()
        working.thumbnail((1280 if effective == "gpu" else 1024, 1280 if effective == "gpu" else 1024), Image.Resampling.LANCZOS)
        infer_size = 784 if effective == "gpu" else 644
        inputs = processor(images=working, size={"height": infer_size, "width": infer_size}, return_tensors="pt")
        if actual_device != "cpu":
            inputs = {k: (v.to(actual_device) if hasattr(v, "to") else v) for k, v in inputs.items()}
        with torch.inference_mode():
            outputs = model(**inputs)
            depth = processor.post_process_depth_estimation(
                outputs, target_sizes=[(source.height, source.width)]
            )[0]["predicted_depth"]
        depth = depth.detach().float().cpu().numpy()
        depth = (depth - depth.min()) / max(float(depth.max() - depth.min()), 1e-6)
        preview = Image.fromarray((depth * 255).clip(0, 255).astype(np.uint8)).convert("RGB")
        raw = Image.fromarray((depth * 65535).clip(0, 65535).astype(np.uint16))
        return preview, raw


def _is_repo_cached(repo_id: str) -> bool:
    if not repo_id or repo_id.startswith(("builtin/", "comfyui/")):
        return repo_id.startswith("builtin/")
    try:
        from huggingface_hub import try_to_load_from_cache

        for fname in ("config.json", "model.safetensors", "pytorch_model.bin", "ControlNet/annotator/ckpts"):
            if try_to_load_from_cache(repo_id, fname):
                return True
    except Exception:  # noqa: BLE001
        pass
    hf_home = Path.home() / ".cache" / "huggingface" / "hub" / f"models--{repo_id.replace('/', '--')}"
    return hf_home.is_dir() and any(hf_home.rglob("*.bin") or []) or (hf_home / "snapshots").is_dir()


def get_map_models_status(comfy_url: str = "") -> dict[str, Any]:
    registry = load_map_registry()
    effective, device = _effective_tier(_quality_tier)
    deps = {
        name: importlib.util.find_spec(mod) is not None
        for name, mod in (("cv2", "cv2"), ("torch", "torch"), ("transformers", "transformers"), ("controlnet_aux", "controlnet_aux"))
    }
    comfy_aux: list[str] = []
    if comfy_url:
        try:
            import comfy_maps

            comfy_aux = comfy_maps.detect_aux_preprocessors(comfy_url)
        except Exception:  # noqa: BLE001
            comfy_aux = []
    comfy_set = set(comfy_aux)
    maps_meta: dict[str, Any] = {}
    for kind in MAP_TYPES:
        entry = (registry.get("maps") or {}).get(kind) or {}
        spec = entry.get(effective) or entry.get("cpu") or {}
        repo = str(spec.get("repo") or "")
        aux_candidates = [str(x) for x in (entry.get("comfyAux") or [])]
        matched_aux = [c for c in aux_candidates if c in comfy_set]
        maps_meta[kind] = {
            "id": kind,
            "label": entry.get("label") or kind,
            "activeLabel": spec.get("label") or kind,
            "repo": repo,
            "sizeMb": spec.get("sizeMb", 0),
            "cached": bool(_is_repo_cached(repo)),
            "comfyAuxRecommended": aux_candidates,
            "comfyAuxInstalled": matched_aux,
        }
    return {
        "version": registry.get("version") or "2026.12",
        "device": device,
        "configuredTier": _quality_tier,
        "effectiveTier": effective,
        "tiers": registry.get("tiers") or {},
        "learnedInstalled": bool(deps["torch"] and deps["transformers"] and deps["controlnet_aux"]),
        "deps": deps,
        "comfyAuxDetected": comfy_aux,
        "maps": maps_meta,
    }


def generate_maps(source_bytes: bytes, requested: list[str], quality: str | None = None) -> dict[str, Any]:
    if not source_bytes or len(source_bytes) > 24 * 1024 * 1024:
        raise ValueError("Choose an image smaller than 24 MB.")
    kinds = list(dict.fromkeys(requested))
    if not kinds or any(kind not in MAP_TYPES for kind in kinds):
        raise ValueError("Choose one or more supported map types.")
    try:
        from PIL import Image, ImageOps
    except ImportError as error:
        raise RuntimeError("Install requirements-maps.txt to enable image maps.") from error
    try:
        with Image.open(io.BytesIO(source_bytes)) as source:
            source = ImageOps.exif_transpose(source)
            source.load()
            if source.width * source.height > 32_000_000:
                raise ValueError("This image exceeds the 32 megapixel map limit.")
            original = source.convert("RGB")
    except (OSError, ValueError) as error:
        if isinstance(error, ValueError):
            raise
        raise ValueError("The source is not a readable image.") from error

    results: list[dict[str, Any]] = []
    errors: dict[str, str] = {}
    for kind in kinds:
        try:
            raw_depth = None
            if kind == "canny":
                try:
                    import cv2
                    import numpy as np
                except ImportError as error:
                    raise RuntimeError("Install requirements-maps.txt to enable Canny maps.") from error
                gray = cv2.cvtColor(np.asarray(original), cv2.COLOR_RGB2GRAY)
                # Gradient-based thresholds retain low-contrast edges that a
                # pixel-intensity median misses in bright product photographs.
                sx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
                sy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
                gradients = cv2.magnitude(sx, sy)
                nonzero = gradients[gradients > 0]
                upper = max(20.0, min(200.0, float(np.percentile(nonzero, 70)) * 0.45)) if nonzero.size else 60.0
                lower = max(5.0, upper * 0.38)
                image = Image.fromarray(cv2.Canny(gray, lower, upper, L2gradient=True)).convert("RGB")
            elif kind == "depth":
                image, raw_depth = _depth_map(original, quality=quality)
            else:
                # Keep inference bounded on CPU; the exported PNG still uses the
                # source dimensions. The annotators scale by their shorter side.
                working = original.copy()
                working.thumbnail((768, 768), Image.Resampling.LANCZOS)
                detector = _detector(kind)
                with _model_lock:
                    resolution = min(working.size)
                    options = {"include_body": True, "include_hand": True, "include_face": True} if kind == "pose" else {}
                    if kind == "scribble":
                        options["scribble"] = True
                    image = detector(working, detect_resolution=resolution, image_resolution=resolution, **options)
                if not isinstance(image, Image.Image):
                    image = Image.fromarray(image)
                image = image.convert("RGB")
                if kind == "pose" and image.getbbox() is None:
                    raise ValueError("No person was detected in this image.")
                if image.size != original.size:
                    image = image.resize(original.size, Image.Resampling.LANCZOS)
            output = io.BytesIO()
            image.save(output, format="PNG", optimize=True)
            result = {
                "type": kind,
                "dataUrl": "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii"),
                "width": image.width,
                "height": image.height,
            }
            if raw_depth is not None:
                raw_output = io.BytesIO()
                raw_depth.save(raw_output, format="PNG")
                result["rawDataUrl"] = "data:image/png;base64," + base64.b64encode(raw_output.getvalue()).decode("ascii")
            results.append(result)
        except Exception as error:  # Each selected map has independent feedback.
            errors[kind] = str(error)[:400] or "Map generation failed."
    return {"maps": results, "errors": errors}

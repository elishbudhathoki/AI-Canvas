"""AI Hub: connection registry, model catalog and media adapters.

VidLab (https://vidlab.ai/v1) is the universal key: one key for chat (including
Claude models), image and video. Personal keys (Gemini, OpenAI, Anthropic, ...)
remain optional. fal.ai or Replicate add image-to-3D, which VidLab does not offer.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable

CATALOG_FILE = Path(__file__).resolve().parent / "model_catalog.json"
VIDLAB_BASE = "https://vidlab.ai/v1"
USER_AGENT = "AI Canvas/2.0"
KINDS = ("image", "video", "3d")


class NeedsConnection(Exception):
    """The request needs an API key the user has not added yet."""

# Display order is the order shown in Settings.
CONNECTIONS: dict[str, dict[str, Any]] = {
    "vidlab": {
        "name": "VidLab", "tier": "universal", "caps": ["text", "image", "video"],
        "env": "VIDLAB_API_KEY", "keyUrl": "https://vidlab.ai/api-keys", "keyPrefix": "vidlab_sk_",
        "blurb": "One key for every top image and video model, plus Claude and Gemini for writing prompts.",
    },
    "gemini": {"name": "Google Gemini", "tier": "personal", "caps": ["text", "image"], "env": "GEMINI_API_KEY",
               "keyUrl": "https://aistudio.google.com/apikey", "keyPrefix": "AIza", "blurb": "One key for prompt writing and Gemini image models."},
    "openai": {"name": "OpenAI", "tier": "personal", "caps": ["text", "image"], "env": "OPENAI_API_KEY",
               "keyUrl": "https://platform.openai.com/api-keys", "keyPrefix": "sk-", "blurb": "GPT for prompts, GPT Image for pictures."},
    "anthropic": {"name": "Anthropic Claude", "tier": "personal", "caps": ["text"], "env": "ANTHROPIC_API_KEY",
                  "keyUrl": "https://console.anthropic.com/settings/keys", "keyPrefix": "sk-ant-", "blurb": "Claude API key for prompt writing."},
    "openrouter": {"name": "OpenRouter", "tier": "personal", "caps": ["text"], "env": "OPENROUTER_API_KEY",
                   "keyUrl": "https://openrouter.ai/keys", "keyPrefix": "sk-or-", "blurb": "Hundreds of language models, one key."},
    "groq": {"name": "Groq", "tier": "personal", "caps": ["text"], "env": "GROQ_API_KEY",
             "keyUrl": "https://console.groq.com/keys", "keyPrefix": "gsk_", "blurb": "Very fast, generous free tier."},
    "xai": {"name": "xAI Grok", "tier": "personal", "caps": ["text"], "env": "XAI_API_KEY",
            "keyUrl": "https://console.x.ai", "keyPrefix": "xai-", "blurb": "Grok vision models."},
    "mistral": {"name": "Mistral", "tier": "personal", "caps": ["text"], "env": "MISTRAL_API_KEY",
                "keyUrl": "https://console.mistral.ai/api-keys", "keyPrefix": "", "blurb": "Free experiment tier."},
    "huggingface": {"name": "Hugging Face", "tier": "personal", "caps": ["image", "video"], "env": "HF_TOKEN",
                    "keyUrl": "https://huggingface.co/settings/tokens", "keyPrefix": "hf_", "blurb": "Free monthly credits for open models."},
    "fal": {"name": "fal.ai", "tier": "addon", "caps": ["3d"], "env": "FAL_KEY",
            "keyUrl": "https://fal.ai/dashboard/keys", "keyPrefix": "", "blurb": "Adds image→3D (GLB) models."},
    "replicate": {"name": "Replicate", "tier": "addon", "caps": ["image", "video", "3d"], "env": "REPLICATE_API_TOKEN",
                  "keyUrl": "https://replicate.com/account/api-tokens", "keyPrefix": "r8_", "blurb": "Run any public model by ID."},
    "recraft": {"name": "Recraft", "tier": "addon", "caps": ["image"], "env": "RECRAFT_API_TOKEN",
                "keyUrl": "https://www.recraft.ai/profile/api", "keyPrefix": "", "blurb": "Design, vector and brand styles."},
}

# Auto mode prefers the universal key, then free/personal keys, then add-ons.
AUTO_PRIORITY = ["vidlab", "gemini", "fal", "replicate", "openai", "recraft", "huggingface"]
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


def connection_key(store: Any, connection_id: str) -> str:
    env = os.environ.get(str(CONNECTIONS.get(connection_id, {}).get("env") or ""), "")
    if env:
        return env.strip()
    try:
        return str(store.get(connection_id) or "").strip()
    except OSError:
        return ""


def detect_connection(api_key: str) -> str | None:
    key = api_key.strip()
    for connection_id in ("vidlab", "anthropic", "openrouter", "gemini", "groq", "xai", "huggingface", "replicate"):
        prefix = CONNECTIONS[connection_id]["keyPrefix"]
        if prefix and key.startswith(prefix):
            return connection_id
    if key.startswith("sk-"):
        return "openai"
    return None


def _open_json(request: urllib.request.Request, timeout: float = 60) -> Any:
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read(8 * 1024 * 1024).decode("utf-8"))


def _http_error_message(error: urllib.error.HTTPError, provider: str) -> str:
    try:
        detail = json.loads(error.read().decode("utf-8"))
        inner = detail.get("error") if isinstance(detail, dict) else None
        message = (inner.get("message") if isinstance(inner, dict) else inner) or detail.get("detail") or detail.get("message")
    except (json.JSONDecodeError, UnicodeDecodeError, AttributeError):
        message = ""
    hint = {401: "The key was rejected. Check it in Settings.", 402: "Not enough credit on this account.",
            429: "Rate limited. Wait a moment and try again."}.get(error.code, "")
    return f"{provider}: {message or hint or f'request failed ({error.code})'}"[:600]


# ---------------------------------------------------------------- catalog

_catalog_lock = threading.Lock()
_vidlab_cache: dict[str, Any] = {"at": 0.0, "models": [], "params": {}}


def static_catalog() -> list[dict[str, Any]]:
    try:
        data = json.loads(CATALOG_FILE.read_text(encoding="utf-8"))
        return [dict(item) for item in data.get("models", []) if item.get("kind") in KINDS]
    except (OSError, json.JSONDecodeError):
        return []


def clear_catalog_cache() -> None:
    """Drop cached live provider catalogs so the next fetch pulls fresh models and schemas."""
    with _catalog_lock:
        _vidlab_cache.clear()
        _vidlab_cache.update({"at": 0.0, "models": [], "params": {}})


def _derive_schema_caps(params: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(params, dict) or not params:
        return {
            "imagesMax": 16,
            "videosMax": 0,
            "multiReference": True,
            "requiresReference": False,
            "acceptsVideo": False,
            "needsVideo": False,
            "supportsEndImage": False,
        }
    if "images" in params:
        img_cfg = params.get("images") if isinstance(params.get("images"), dict) else {}
        images_max = int(img_cfg.get("max") or 16)
        req_img = bool(img_cfg.get("required") or int(img_cfg.get("min") or 0) > 0)
    elif "image" in params:
        img_cfg = params.get("image") if isinstance(params.get("image"), dict) else {}
        images_max = 1
        req_img = bool(img_cfg.get("required"))
    else:
        images_max = 0
        req_img = False

    if "videos" in params:
        vid_cfg = params.get("videos") if isinstance(params.get("videos"), dict) else {}
        videos_max = int(vid_cfg.get("max") or 3)
        req_vid = bool(vid_cfg.get("required") or int(vid_cfg.get("min") or 0) > 0)
    elif "video" in params:
        vid_cfg = params.get("video") if isinstance(params.get("video"), dict) else {}
        videos_max = 1
        req_vid = bool(vid_cfg.get("required"))
    else:
        videos_max = 0
        req_vid = False

    return {
        "imagesMax": max(0, images_max),
        "videosMax": max(0, videos_max),
        "multiReference": images_max > 1,
        "requiresReference": req_img,
        "acceptsVideo": videos_max > 0,
        "needsVideo": req_vid,
        "supportsEndImage": "end_image" in params,
    }


def vidlab_live_models(timeout: float = 8, force: bool = False) -> list[dict[str, Any]]:
    """Public VidLab catalog (no key needed), cached for an hour unless force=True."""
    if not force:
        with _catalog_lock:
            if time.monotonic() - _vidlab_cache.get("at", 0.0) < 3600 and _vidlab_cache.get("models"):
                return list(_vidlab_cache["models"])
    try:
        request = urllib.request.Request(f"{VIDLAB_BASE}/models", headers={"User-Agent": USER_AGENT})
        raw = _open_json(request, timeout)
    except (OSError, ValueError, urllib.error.URLError):
        return []
    models = []
    for item in raw.get("data", []) if isinstance(raw, dict) else []:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        kind = str(item.get("kind") or item.get("type") or "")
        if kind not in {"image", "video"}:
            continue
        label = str(item.get("name") or item.get("display_name") or item["id"])
        maker = str(item.get("maker") or "")
        params = item.get("params") if isinstance(item.get("params"), dict) else {}
        caps = _derive_schema_caps(params)
        models.append({
            "id": f"vidlab:{item['id']}", "label": label, "provider": "vidlab", "kind": kind,
            "model": str(item["id"]), "tags": [maker] if maker else [], "live": True,
            "thumbnail": str(item.get("thumbnail") or item.get("icon") or item.get("logo") or item.get("cover_image_url") or ""),
            "maxImages": caps["imagesMax"], "maxVideos": caps["videosMax"],
            "multiReference": caps["multiReference"], "requiresReference": caps["requiresReference"],
            "acceptsVideo": caps["acceptsVideo"], "needsVideo": caps["needsVideo"],
            "supportsEndImage": caps["supportsEndImage"],
            "params": params, "prices": item.get("prices") if isinstance(item.get("prices"), dict) else None,
            "priceUnit": str(item.get("unit") or ""),
        })
    with _catalog_lock:
        _vidlab_cache.update(at=time.monotonic(), models=models)
    return models


def gemini_live_models(api_key: str, timeout: float = 8, force: bool = False) -> list[dict[str, Any]]:
    """Image-capable Gemini models available to this key, cached for an hour."""
    if not force:
        with _catalog_lock:
            cached = _vidlab_cache.get("gemini")
            if cached and time.monotonic() - cached[0] < 3600:
                return list(cached[1])
    try:
        raw = _open_json(urllib.request.Request(f"{GEMINI_BASE}/models?pageSize=200",
                                                headers={"x-goog-api-key": api_key, "User-Agent": USER_AGENT}), timeout)
    except (OSError, ValueError, urllib.error.URLError):
        return []
    params = {"prompt": {}, "images": {"max": 14}, "aspect_ratio": {"values": ["1:1", "16:9", "9:16", "4:3", "3:4"]}, "n": {"max": 4}}
    caps = _derive_schema_caps(params)
    models = []
    for item in raw.get("models", []) if isinstance(raw, dict) else []:
        name = str(item.get("name") or "").removeprefix("models/")
        methods = item.get("supportedGenerationMethods") or []
        if "image" not in name or "generateContent" not in methods or "imagen" in name:
            continue
        models.append({
            "id": f"gemini:{name}", "label": str(item.get("displayName") or name), "provider": "gemini",
            "kind": "image", "model": name, "tags": ["Gemini key"], "live": True,
            "maxImages": caps["imagesMax"], "maxVideos": caps["videosMax"],
            "multiReference": caps["multiReference"], "requiresReference": caps["requiresReference"],
            "acceptsVideo": caps["acceptsVideo"], "needsVideo": caps["needsVideo"],
            "supportsEndImage": caps["supportsEndImage"], "params": params,
        })
    with _catalog_lock:
        _vidlab_cache["gemini"] = (time.monotonic(), models)
    return models


# ---------------------------------------------------------------- live model lists (nothing hardcoded)
TEXT_SKIP = ("embed", "tts", "audio", "realtime", "transcribe", "whisper", "moderation", "image", "dall-e",
             "search", "instruct", "davinci", "babbage", "guard", "rerank", "ocr", "aqa", "veo", "imagen", "live")


def _cached(key: str, loader, ttl: float = 3600) -> list[dict[str, Any]]:
    with _catalog_lock:
        hit = _vidlab_cache.get(key)
        if hit and time.monotonic() - hit[0] < ttl:
            return list(hit[1])
    value = loader()
    if value:  # a failed lookup is retried next time instead of being remembered
        with _catalog_lock:
            _vidlab_cache[key] = (time.monotonic(), value)
    return value


def live_text_models(provider_id: str, api_key: str, api_base: str = "") -> list[dict[str, Any]]:
    """Ask the provider which models this key can use for prompt writing. Returns [] on any failure."""
    def get(url: str, headers: dict[str, str]) -> Any:
        return _open_json(urllib.request.Request(url, headers={**headers, "User-Agent": USER_AGENT}), 10)

    def load() -> list[dict[str, Any]]:
        bearer = {"Authorization": f"Bearer {api_key}"}
        models: list[dict[str, Any]] = []
        try:
            if provider_id == "vidlab":
                for item in get(f"{VIDLAB_BASE}/models?kind=text", {}).get("data", []):
                    models.append({"id": item["id"], "name": str(item.get("name") or item["id"]), "note": str(item.get("maker") or "")})
            elif provider_id == "gemini":
                for item in get(f"{GEMINI_BASE}/models?pageSize=200", {"x-goog-api-key": api_key}).get("models", []):
                    name = str(item.get("name") or "").removeprefix("models/")
                    if "generateContent" in (item.get("supportedGenerationMethods") or []) and "gemini" in name and not any(s in name for s in TEXT_SKIP):
                        models.append({"id": name, "name": str(item.get("displayName") or name), "note": ""})
            elif provider_id == "anthropic":
                raw = get("https://api.anthropic.com/v1/models?limit=100", {"x-api-key": api_key, "anthropic-version": "2023-06-01"})
                for item in raw.get("data", []):
                    models.append({"id": item["id"], "name": str(item.get("display_name") or item["id"]), "note": ""})
            elif provider_id == "openai":
                items = sorted(get("https://api.openai.com/v1/models", bearer).get("data", []), key=lambda m: m.get("created") or 0, reverse=True)
                for item in items:
                    name = str(item.get("id"))
                    if name.startswith(("gpt-", "o1", "o3", "o4", "o5", "chatgpt")) and not any(s in name for s in TEXT_SKIP):
                        models.append({"id": name, "name": name, "note": ""})
            elif provider_id == "openrouter":
                for item in get("https://openrouter.ai/api/v1/models", bearer).get("data", []):
                    modalities = (item.get("architecture") or {}).get("input_modalities") or []
                    if "image" in modalities:  # prompt writing needs to see the references
                        models.append({"id": item["id"], "name": str(item.get("name") or item["id"]), "note": "Vision"})
            elif provider_id in {"groq", "xai", "mistral", "custom"} and api_base:
                for item in get(f"{api_base.rstrip('/')}/models", bearer).get("data", []):
                    name = str(item.get("id") or "")
                    capabilities = item.get("capabilities") or {}
                    if name and not any(s in name.lower() for s in TEXT_SKIP) and capabilities.get("vision", True) is not False:
                        models.append({"id": name, "name": name, "note": "Vision" if capabilities.get("vision") else ""})
        except (OSError, ValueError, KeyError, urllib.error.URLError):
            return []
        return models[:300]

    return _cached(f"text:{provider_id}:{hash(api_key)}:{api_base}", load)


def openai_image_models(api_key: str, force: bool = False) -> list[dict[str, Any]]:
    cache_key = f"openai-image:{hash(api_key)}"
    if force:
        with _catalog_lock:
            _vidlab_cache.pop(cache_key, None)

    def load() -> list[dict[str, Any]]:
        try:
            raw = _open_json(urllib.request.Request("https://api.openai.com/v1/models",
                                                    headers={"Authorization": f"Bearer {api_key}", "User-Agent": USER_AGENT}), 10)
        except (OSError, ValueError, urllib.error.URLError):
            return []
        entries: list[dict[str, Any]] = []
        for item in raw.get("data", []):
            mid = str(item.get("id", ""))
            if not mid.startswith(("gpt-image", "dall-e")):
                continue
            if mid.startswith("dall-e-3"):
                params: dict[str, Any] = {"prompt": {}, "aspect_ratio": {"values": ["1:1", "16:9", "9:16"]},
                                          "quality": {"values": ["standard", "hd"]}, "n": {"max": 1}}
            elif mid.startswith("dall-e-2"):
                params = {"prompt": {}, "image": {}, "n": {"max": 4}}
            else:
                params = {"prompt": {}, "images": {"max": 10}, "aspect_ratio": {"values": ["1:1", "3:2", "2:3"]},
                          "quality": {"values": ["low", "medium", "high"]}, "n": {"max": 4}}
            caps = _derive_schema_caps(params)
            entries.append({
                "id": f"openai:{mid}", "label": mid, "provider": "openai", "kind": "image", "model": mid,
                "legacy": "openai", "tags": ["OpenAI key"], "live": True,
                "maxImages": caps["imagesMax"], "maxVideos": caps["videosMax"],
                "multiReference": caps["multiReference"], "requiresReference": caps["requiresReference"],
                "acceptsVideo": caps["acceptsVideo"], "needsVideo": caps["needsVideo"],
                "supportsEndImage": caps["supportsEndImage"], "params": params,
            })
        return entries

    return _cached(cache_key, load)


def _openapi_input_to_params(schema: dict[str, Any], kind: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """Translate a Replicate/OpenAPI Input schema object into normalized params & caps."""
    props = schema.get("properties") if isinstance(schema.get("properties"), dict) else {}
    required = set(schema.get("required") or [])
    params: dict[str, Any] = {"prompt": {}}
    ref_field = next((k for k in ("image_input", "input_images", "images", "image_urls", "reference_images",
                                  "image", "input_image", "start_image", "first_frame_image", "control_image") if k in props), None)
    if ref_field:
        spec = props[ref_field] if isinstance(props[ref_field], dict) else {}
        if spec.get("type") == "array" or ref_field.endswith("s"):
            params["images"] = {"max": int(spec.get("maxItems") or 16), "min": int(spec.get("minItems") or (1 if ref_field in required else 0)), "required": ref_field in required}
        else:
            params["image"] = {"required": ref_field in required}
    if any(k in props for k in ("end_image", "last_frame", "last_frame_image")):
        params["end_image"] = {}
    vid_field = next((k for k in ("video", "videos", "input_video") if k in props), None)
    if vid_field:
        spec = props[vid_field] if isinstance(props[vid_field], dict) else {}
        if spec.get("type") == "array" or vid_field.endswith("s"):
            params["videos"] = {"max": int(spec.get("maxItems") or 3), "min": 0, "required": vid_field in required}
        else:
            params["video"] = {"required": vid_field in required}
    for k in ("aspect_ratio", "aspectRatio"):
        if k in props:
            vals = props[k].get("enum") if isinstance(props[k], dict) else None
            params["aspect_ratio"] = {"values": [str(v) for v in vals]} if isinstance(vals, list) and vals else {}
            break
    for k in ("resolution",):
        if k in props and isinstance(props[k], dict) and isinstance(props[k].get("enum"), list):
            params["resolution"] = {"values": [str(v) for v in props[k]["enum"]]}
    for k in ("duration",):
        if k in props and isinstance(props[k], dict):
            if isinstance(props[k].get("enum"), list):
                params["duration"] = {"values": [v for v in props[k]["enum"] if isinstance(v, (int, float))]}
            elif "minimum" in props[k] or "maximum" in props[k]:
                params["duration"] = {"min": props[k].get("minimum", 1), "max": props[k].get("maximum", 10), "integer": props[k].get("type") == "integer"}
    if "seed" in props:
        params["seed"] = {"integer": True}
    if "negative_prompt" in props:
        params["negative_prompt"] = {}
    if kind == "image" and ("num_outputs" in props or "n" in props):
        s = props.get("num_outputs") or props.get("n") or {}
        params["n"] = {"max": max(1, min(4, int((s.get("maximum") if isinstance(s, dict) else 4) or 4)))}
    return params, _derive_schema_caps(params)


def replicate_model_schema(api_key: str, model: str, timeout: float = 8) -> dict[str, Any]:
    """Fetch and parse live OpenAPI Input schema for an arbitrary Replicate owner/model."""
    clean = re.sub(r":.*$", "", str(model or "").strip())
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", clean):
        return {}
    cache_key = f"rep-schema:{clean}"
    with _catalog_lock:
        hit = _vidlab_cache.get(cache_key)
        if hit and time.monotonic() - hit[0] < 3600:
            return dict(hit[1])
    headers = {"User-Agent": USER_AGENT, **({"Authorization": f"Bearer {api_key}"} if api_key else {})}
    try:
        raw = _open_json(urllib.request.Request(f"https://api.replicate.com/v1/models/{clean}", headers=headers), timeout)
        input_schema = (((raw.get("latest_version") or {}).get("openapi_schema") or {}).get("components") or {}).get("schemas", {}).get("Input") or {}
    except (OSError, ValueError, urllib.error.URLError, AttributeError):
        return {}
    props = input_schema.get("properties") if isinstance(input_schema.get("properties"), dict) else {}
    kind = "video" if any(w in (raw.get("description") or "").lower() + clean.lower() for w in ("video", "kling", "veo", "wan", "sora", "runway")) and "num_outputs" not in props else "image"
    params, caps = _openapi_input_to_params(input_schema, kind)
    out = {"model": clean, "params": params, "caps": caps}
    with _catalog_lock:
        _vidlab_cache[cache_key] = (time.monotonic(), out)
    return out


def replicate_live_models(api_key: str, timeout: float = 6, force: bool = False) -> list[dict[str, Any]]:
    """Fetch live featured official Replicate image & video collections (falls back to [] on error)."""
    if not api_key:
        return []
    cache_key = f"replicate-live:{hash(api_key)}"
    if force:
        with _catalog_lock:
            _vidlab_cache.pop(cache_key, None)

    def load() -> list[dict[str, Any]]:
        headers = {"Authorization": f"Bearer {api_key}", "User-Agent": USER_AGENT}
        out: list[dict[str, Any]] = []
        seen: set[str] = set()
        for slug, kind in (("text-to-image", "image"), ("text-to-video", "video")):
            try:
                raw = _open_json(urllib.request.Request(f"https://api.replicate.com/v1/collections/{slug}", headers=headers), timeout)
            except (OSError, ValueError, urllib.error.URLError):
                continue
            for m in (raw.get("models") or [])[:15]:
                owner, name = m.get("owner"), m.get("name")
                if not owner or not name:
                    continue
                full_id = f"{owner}/{name}"
                if full_id in seen:
                    continue
                seen.add(full_id)
                input_schema = (((m.get("latest_version") or {}).get("openapi_schema") or {}).get("components") or {}).get("schemas", {}).get("Input") or {}
                params, caps = _openapi_input_to_params(input_schema, kind) if input_schema else ({"prompt": {}, "image": {}}, _derive_schema_caps({"prompt": {}, "image": {}}))
                out.append({
                    "id": f"replicate:{full_id}", "label": str(m.get("name") or full_id), "provider": "replicate",
                    "kind": kind, "model": full_id, "tags": [owner], "live": True,
                    "thumbnail": str(m.get("cover_image_url") or ""),
                    "maxImages": caps["imagesMax"], "maxVideos": caps["videosMax"],
                    "multiReference": caps["multiReference"], "requiresReference": caps["requiresReference"],
                    "acceptsVideo": caps["acceptsVideo"], "needsVideo": caps["needsVideo"],
                    "supportsEndImage": caps["supportsEndImage"], "params": params,
                })
        return out

    return _cached(cache_key, load)


def discover_openai_compat_models(api_base: str, api_key: str = "", timeout: float = 4, force: bool = False) -> list[str]:
    """Query GET <api_base>/models for unlisted OpenAI-compatible image/video endpoints."""
    base = str(api_base or "").rstrip("/")
    if not base:
        return []
    cache_key = f"compat-models:{base}:{hash(api_key)}"
    if force:
        with _catalog_lock:
            _vidlab_cache.pop(cache_key, None)

    def load() -> list[str]:
        headers = {"User-Agent": USER_AGENT, **({"Authorization": f"Bearer {api_key}"} if api_key else {})}
        try:
            raw = _open_json(urllib.request.Request(f"{base}/models", headers=headers), timeout)
            items = raw.get("data") if isinstance(raw, dict) else raw if isinstance(raw, list) else []
            return [str(i.get("id")) for i in items if isinstance(i, dict) and i.get("id")][:40]
        except (OSError, ValueError, urllib.error.URLError):
            return []

    return [str(m) for m in _cached(cache_key, load)]


def _attach_provider_defaults(catalog: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Ensure every provider entry (cloud keys, add-ons, offline fallbacks) carries accurate reference limits."""
    defaults_by_provider = {
        "huggingface": lambda kind: {"prompt": {}, "image": {}},
        "recraft": lambda kind: {"prompt": {}, "images": {"max": 5}},
        "fal": lambda kind: {"prompt": {}, "image": {"required": True}},
        "replicate": lambda kind: {"prompt": {}, "image": {"required": kind == "3d"}},
        "gemini": lambda kind: {"prompt": {}, "images": {"max": 14}, "aspect_ratio": {"values": ["1:1", "16:9", "9:16", "4:3", "3:4"]}, "n": {"max": 4}},
        "openai": lambda kind: {"prompt": {}, "images": {"max": 10}, "quality": {"values": ["low", "medium", "high"]}, "n": {"max": 4}},
    }
    for item in catalog:
        if item.get("params"):
            caps = _derive_schema_caps(item["params"])
            item.setdefault("maxImages", caps["imagesMax"])
            item.setdefault("maxVideos", caps["videosMax"])
            item.setdefault("multiReference", caps["multiReference"])
            item.setdefault("acceptsVideo", caps["acceptsVideo"])
            continue
        maker = defaults_by_provider.get(item.get("provider"))
        if maker:
            p = maker(item.get("kind") or "image")
            caps = _derive_schema_caps(p)
            item["params"] = p
            item["maxImages"] = caps["imagesMax"]
            item["maxVideos"] = caps["videosMax"]
            item["multiReference"] = caps["multiReference"]
            if item.get("requiresReference") is None:
                item["requiresReference"] = caps["requiresReference"]
    return catalog


def full_catalog(configured: set[str], include_live: bool = True, keys: dict[str, str] | None = None,
                 force_refresh: bool = False) -> list[dict[str, Any]]:
    catalog = static_catalog()
    if include_live and "vidlab" in configured:
        live_models = vidlab_live_models(force=force_refresh)
        if live_models:
            # Prefer the live VidLab API catalog so additions/removals/schema limits stay automatically synced;
            # borrow curated ordering/tags only for IDs still present in live_models.
            curated_vidlab = {item["id"]: item for item in catalog if item.get("provider") == "vidlab"}
            live_by_id = {item["id"]: item for item in live_models}
            merged_vidlab: list[dict[str, Any]] = []
            seen_vidlab: set[str] = set()
            for cid, c_item in curated_vidlab.items():
                if cid in live_by_id:
                    entry = dict(live_by_id[cid])
                    if c_item.get("tags") and not entry.get("tags"):
                        entry["tags"] = list(c_item["tags"])
                    merged_vidlab.append(entry)
                    seen_vidlab.add(cid)
            for item in live_models:
                if item["id"] not in seen_vidlab:
                    merged_vidlab.append(dict(item))
            catalog = merged_vidlab + [item for item in catalog if item.get("provider") != "vidlab"]
    if include_live and "gemini" in configured and (keys or {}).get("gemini"):
        live_gem = gemini_live_models(keys["gemini"], force=force_refresh)
        if live_gem:
            catalog = [item for item in catalog if item.get("provider") != "gemini"] + live_gem
    if include_live and "openai" in configured and (keys or {}).get("openai"):
        live = openai_image_models(keys["openai"], force=force_refresh)
        if live:  # the live list replaces the offline placeholder
            catalog = [item for item in catalog if item["id"] != "openai:gpt-image"]
            known = {item["id"] for item in catalog}
            catalog += [item for item in live if item["id"] not in known]
    if include_live and "replicate" in configured and (keys or {}).get("replicate"):
        live_rep = replicate_live_models(keys["replicate"], force=force_refresh)
        if live_rep:
            known = {item["id"] for item in catalog}
            catalog += [item for item in live_rep if item["id"] not in known]
    catalog = _attach_provider_defaults(catalog)
    for item in catalog:
        item["available"] = item["provider"] in configured
    return catalog


def resolve_model(kind: str, choice: str, configured: set[str], has_reference: bool,
                  catalog: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Map 'auto', a catalog id, or 'provider:model-id' to a runnable entry."""
    catalog = catalog if catalog is not None else full_catalog(configured, include_live=False)
    choice = (choice or "auto").strip()
    if choice != "auto":
        entry = next((item for item in catalog if item["id"] == choice), None)
        if not entry and ":" in choice:
            provider, model = choice.split(":", 1)
            if provider in CONNECTIONS:
                template = next((item for item in catalog if item["provider"] == provider and item["kind"] == kind), {})
                entry = {**template, "id": choice, "label": model, "provider": provider, "kind": kind, "model": model,
                         "needsModelId": False}
        if not entry:
            raise ValueError("That model is not in the catalog. Pick another or use Auto.")
        if entry["provider"] not in configured:
            name = CONNECTIONS.get(entry["provider"], {}).get("name") or entry.get("group") or "that service"
            raise NeedsConnection(f"Connect {name} in Settings to use {entry['label']}.")
        if entry.get("requiresReference") and not has_reference:
            raise ValueError(f"{entry['label']} needs a reference image. Select an image on the canvas first.")
        return entry
    for provider in AUTO_PRIORITY:
        if provider not in configured:
            continue
        for item in catalog:
            if (item["provider"] == provider and item["kind"] == kind and not item.get("needsModelId")
                    and (has_reference or not item.get("requiresReference"))):
                return item
    for item in catalog:  # MCP connections and anything else connected
        if (item["provider"] in configured and item["provider"] not in CONNECTIONS and item["kind"] == kind
                and (has_reference or not item.get("requiresReference"))):
            return item
    names = sorted({CONNECTIONS[p]["name"] for p in AUTO_PRIORITY if kind in CONNECTIONS[p]["caps"]})
    need = "a reference image and " if kind == "3d" and not has_reference else ""
    raise NeedsConnection(f"To make {kind if kind != '3d' else '3D'} you need {need}one of: {', '.join(names)}. Add a key in Settings.")


# ---------------------------------------------------------------- adapters

def _aspect_ok(value: str) -> str:
    return value if re.fullmatch(r"\d{1,2}:\d{1,2}", value or "") else ""


def vidlab_model_params(model: str) -> dict[str, Any] | None:
    with _catalog_lock:
        if model in _vidlab_cache.setdefault("params", {}):
            return _vidlab_cache["params"][model]
    try:
        raw = _open_json(urllib.request.Request(f"{VIDLAB_BASE}/models/{urllib.parse.quote(model)}",
                                                headers={"User-Agent": USER_AGENT}), 10)
        data = raw.get("data", raw) if isinstance(raw, dict) else {}
        params = data.get("params") if isinstance(data, dict) else None
        params = params if isinstance(params, dict) else None
    except (OSError, ValueError, urllib.error.URLError):
        params = None
    with _catalog_lock:
        _vidlab_cache.setdefault("params", {})[model] = params
    return params


def vidlab_input(model: str, prompt: str, references: list[str], options: dict[str, Any]) -> dict[str, Any]:
    """The VidLab `input` object for a request (shared by run_vidlab and price estimates)."""
    params = vidlab_model_params(model)
    input_fields: dict[str, Any] = {"prompt": prompt}
    if references:
        if params and "images" in params:
            input_fields["images"] = references[:int((params["images"] or {}).get("max") or 16)]
        elif params and "image" in params:
            input_fields["image"] = references[0]
        elif not params:
            input_fields["images"] = references[:16]
    videos = list(options.get("videos") or [])
    aspect = _aspect_ok(str(options.get("aspectRatio") or ""))
    if aspect:
        input_fields["aspect_ratio"] = aspect
    if options.get("resolution"):
        input_fields["resolution"] = str(options["resolution"])
    if options.get("duration"):
        input_fields["duration"] = options["duration"]
    if isinstance(options.get("generateAudio"), bool):
        input_fields["generate_audio"] = options["generateAudio"]
    if isinstance(options.get("seed"), int) and not isinstance(options.get("seed"), bool):
        input_fields["seed"] = options["seed"]
    if options.get("negativePrompt"):
        input_fields["negative_prompt"] = str(options["negativePrompt"])[:5000]
    if isinstance(options.get("n"), int) and not isinstance(options.get("n"), bool) and options["n"] > 0:
        input_fields["n"] = options["n"]
    if options.get("quality"):
        input_fields["quality"] = str(options["quality"])
    if options.get("imageMode"):
        input_fields["image_mode"] = str(options["imageMode"])
    if options.get("endImage"):
        input_fields["end_image"] = str(options["endImage"])
    if videos:
        if params and "videos" in params:
            input_fields["videos"] = videos[:int((params["videos"] or {}).get("max") or 10)]
        elif not params or "video" in params:
            input_fields["video"] = videos[0]
        else:
            raise ValueError(f"{model} can't take a whole video as a reference. Pick a model marked 'video in'.")
    if params:  # VidLab rejects fields a model does not list.
        input_fields = {key: value for key, value in input_fields.items() if key == "prompt" or key in params}
    return input_fields


def run_vidlab(api_key: str, model: str, prompt: str, references: list[str], options: dict[str, Any],
               on_progress: Callable[[str], None] | None = None) -> str:
    """Submit to VidLab, poll until done, and return the output URL."""
    input_fields = vidlab_input(model, prompt, references, options)
    body: dict[str, Any] = {"model": model, "input": input_fields}
    if options.get("maxCostUsd"):
        body["max_cost_usd"] = float(options["maxCostUsd"])
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json",
               "Idempotency-Key": f"aicanvas-{uuid.uuid4()}", "User-Agent": USER_AGENT}
    try:
        submitted = _open_json(urllib.request.Request(f"{VIDLAB_BASE}/generations", data=json.dumps(body).encode(),
                                                      headers=headers, method="POST"), 60)
        generation = submitted.get("data") or {}
        generation_id = str(generation.get("id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{4,120}", generation_id):
            raise RuntimeError("VidLab did not return a generation id.")
        deadline = time.monotonic() + 20 * 60
        while generation.get("status") in {"queued", "running", None} and time.monotonic() < deadline:
            if on_progress:
                on_progress(str(generation.get("status") or "queued"))
            generation = _open_json(urllib.request.Request(
                f"{VIDLAB_BASE}/generations/{generation_id}?wait=60",
                headers={"Authorization": f"Bearer {api_key}", "User-Agent": USER_AGENT}), 90).get("data") or {}
    except urllib.error.HTTPError as error:
        raise RuntimeError(_http_error_message(error, "VidLab")) from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Could not reach VidLab: {error.reason}") from error
    if generation.get("status") == "failed":
        detail = generation.get("error") or {}
        raise RuntimeError(f"VidLab: {detail.get('message') or 'generation failed'} (not charged)"[:600])
    if generation.get("status") != "succeeded":
        raise RuntimeError("VidLab generation did not finish within 20 minutes.")
    outputs = generation.get("outputs") or []
    url = next((str(item.get("url")) for item in outputs if isinstance(item, dict) and item.get("url")), "")
    if not url.startswith("https://"):
        raise RuntimeError("VidLab returned no downloadable output.")
    return url


def find_output_url(value: Any, kind: str) -> str | None:
    """Search a provider response for the most likely media URL of this kind."""
    preferred = {"image": (".png", ".jpg", ".jpeg", ".webp"), "video": (".mp4", ".webm", ".mov"),
                 "3d": (".glb", ".gltf")}[kind]
    found: list[str] = []

    def walk(item: Any) -> None:
        if isinstance(item, str) and item.startswith("https://"):
            found.append(item)
        elif isinstance(item, dict):
            for key in ("model_glb", "model_mesh", "glb", "mesh", "video", "image", "images", "output", "url"):
                if key in item:
                    walk(item[key])
            for key, child in item.items():
                if key not in {"model_glb", "model_mesh", "glb", "mesh", "video", "image", "images", "output", "url"}:
                    walk(child)
        elif isinstance(item, list):
            for child in item:
                walk(child)

    walk(value)
    for url in found:
        if urllib.parse.urlparse(url).path.lower().endswith(preferred):
            return url
    return found[0] if found else None


def run_gemini_image(api_key: str, model: str, prompt: str, references: list[str], options: dict[str, Any]) -> tuple[bytes, str]:
    """Generate an image with a Gemini image model on the same key used for prompt writing."""
    import base64

    if not re.fullmatch(r"[a-z0-9][a-z0-9.\-]{2,80}", model or ""):
        raise ValueError("Enter a Gemini image model id, for example gemini-2.5-flash-image.")
    parts: list[dict[str, Any]] = [{"text": prompt}]
    for reference in references[:14]:
        match = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64,(.+)", reference, re.DOTALL)
        if match:
            parts.append({"inline_data": {"mime_type": match.group(1), "data": match.group(2)}})
    config: dict[str, Any] = {"responseModalities": ["TEXT", "IMAGE"]}
    aspect = _aspect_ok(str(options.get("aspectRatio") or ""))
    if aspect:
        config["imageConfig"] = {"aspectRatio": aspect}
    body = {"contents": [{"role": "user", "parts": parts}], "generationConfig": config}
    request = urllib.request.Request(f"{GEMINI_BASE}/models/{model}:generateContent", data=json.dumps(body).encode(),
                                     headers={"x-goog-api-key": api_key, "Content-Type": "application/json", "User-Agent": USER_AGENT},
                                     method="POST")
    try:
        result = _open_json(request, 240)
    except urllib.error.HTTPError as error:
        message = _http_error_message(error, "Gemini")
        if error.code == 404:
            message = f"Gemini: the model '{model}' isn't available to this key. Pick another Gemini image model."
        raise RuntimeError(message) from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Could not reach Gemini: {error.reason}") from error
    blocked = (result.get("promptFeedback") or {}).get("blockReason")
    if blocked:
        raise RuntimeError(f"Gemini declined this request ({str(blocked).lower().replace('_', ' ')}).")
    notes = []
    for candidate in result.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts") or []:
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and str(inline.get("mimeType") or inline.get("mime_type") or "").startswith("image/"):
                return base64.b64decode(inline["data"]), str(inline.get("mimeType") or inline.get("mime_type"))
            if part.get("text"):
                notes.append(str(part["text"]))
    reason = " ".join(notes).strip()[:240]
    raise RuntimeError(f"Gemini returned no image{': ' + reason if reason else '. Try rephrasing or another model.'}")


def run_fal(api_key: str, model: str, prompt: str, references: list[str], reference_field: str, kind: str) -> str:
    if not re.fullmatch(r"[a-z0-9_.-]+(/[A-Za-z0-9_.-]+){1,5}", model):
        raise ValueError("Enter a fal model id like fal-ai/trellis.")
    payload: dict[str, Any] = {}
    if prompt and kind != "3d":
        payload["prompt"] = prompt
    if references:
        payload[reference_field or "image_url"] = references[0]
    headers = {"Authorization": f"Key {api_key}", "Content-Type": "application/json", "User-Agent": USER_AGENT}
    try:
        job = _open_json(urllib.request.Request(f"https://queue.fal.run/{model}", data=json.dumps(payload).encode(),
                                                headers=headers, method="POST"), 60)
        status_url, response_url = str(job.get("status_url") or ""), str(job.get("response_url") or "")
        for url in (status_url, response_url):
            parsed = urllib.parse.urlparse(url)
            if parsed.scheme != "https" or not (parsed.hostname or "").endswith("fal.run"):
                raise RuntimeError("fal returned an unexpected status URL.")
        deadline = time.monotonic() + 15 * 60
        status = job
        while str(status.get("status")) in {"IN_QUEUE", "IN_PROGRESS"} and time.monotonic() < deadline:
            time.sleep(2)
            status = _open_json(urllib.request.Request(status_url, headers=headers), 45)
        if str(status.get("status")) != "COMPLETED":
            raise RuntimeError(f"fal job ended as {status.get('status') or 'unknown'}.")
        result = _open_json(urllib.request.Request(response_url, headers=headers), 60)
    except urllib.error.HTTPError as error:
        raise RuntimeError(_http_error_message(error, "fal.ai")) from error
    except urllib.error.URLError as error:
        raise RuntimeError(f"Could not reach fal.ai: {error.reason}") from error
    url = find_output_url(result, kind)
    if not url:
        raise RuntimeError("fal.ai returned no downloadable output.")
    return url


# ---------------------------------------------------------------- mock media (offline demos and tests)

def mock_image(prompt: str, aspect: str = "1:1") -> bytes:
    from PIL import Image, ImageDraw
    width, height = {"16:9": (1280, 720), "9:16": (720, 1280), "4:3": (1024, 768), "3:4": (768, 1024),
                     "21:9": (1344, 576)}.get(aspect, (1024, 1024))
    seed = sum(map(ord, prompt)) or 7
    top = ((seed * 37) % 200 + 30, (seed * 61) % 200 + 30, (seed * 89) % 200 + 30)
    bottom = tuple(255 - channel // 2 for channel in top)
    image = Image.new("RGB", (width, height))
    draw = ImageDraw.Draw(image)
    for y in range(height):
        t = y / max(1, height - 1)
        draw.line([(0, y), (width, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)))
    radius = min(width, height) // 4
    draw.ellipse([width // 2 - radius, height // 2 - radius, width // 2 + radius, height // 2 + radius],
                 outline=(255, 255, 255), width=6)
    draw.text((32, height - 48), ("MOCK · " + prompt)[:90], fill=(255, 255, 255))
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def mock_video(ffmpeg: str | None, aspect: str = "16:9") -> bytes:
    if not ffmpeg:
        raise RuntimeError("Mock video needs FFmpeg. Run setup.py.")
    size = {"9:16": "360x640", "1:1": "480x480"}.get(aspect, "640x360")
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / "mock.mp4"
        subprocess.run([ffmpeg, "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
                        f"testsrc2=duration=2:size={size}:rate=24", "-pix_fmt", "yuv420p", "-y", str(target)],
                       check=True, timeout=60)
        return target.read_bytes()


def mock_glb() -> bytes:
    """A small, valid GLB cube with normals."""
    faces = [((1, 0, 0), [(1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)]),
             ((-1, 0, 0), [(-1, -1, 1), (-1, 1, 1), (-1, 1, -1), (-1, -1, -1)]),
             ((0, 1, 0), [(-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)]),
             ((0, -1, 0), [(-1, -1, 1), (-1, -1, -1), (1, -1, -1), (1, -1, 1)]),
             ((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
             ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)])]
    positions, normals, indices = b"", b"", b""
    for face_index, (normal, corners) in enumerate(faces):
        for corner in corners:
            positions += struct.pack("<3f", *(value * 0.5 for value in corner))
            normals += struct.pack("<3f", *normal)
        base = face_index * 4
        indices += struct.pack("<6H", base, base + 1, base + 2, base, base + 2, base + 3)
    binary = positions + normals + indices
    binary += b"\0" * ((4 - len(binary) % 4) % 4)
    gltf = {
        "asset": {"version": "2.0", "generator": "AI Canvas mock"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "rotation": [0.2, 0.35, 0, 0.91]}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [0.42, 0.36, 0.95, 1], "metallicFactor": 0.1,
                                                 "roughnessFactor": 0.45}}],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 288, "target": 34962},
                        {"buffer": 0, "byteOffset": 288, "byteLength": 288, "target": 34962},
                        {"buffer": 0, "byteOffset": 576, "byteLength": 72, "target": 34963}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 24, "type": "VEC3",
                       "min": [-0.5, -0.5, -0.5], "max": [0.5, 0.5, 0.5]},
                      {"bufferView": 1, "componentType": 5126, "count": 24, "type": "VEC3"},
                      {"bufferView": 2, "componentType": 5123, "count": 36, "type": "SCALAR"}],
    }
    json_chunk = json.dumps(gltf, separators=(",", ":")).encode()
    json_chunk += b" " * ((4 - len(json_chunk) % 4) % 4)
    total = 12 + 8 + len(json_chunk) + 8 + len(binary)
    return (struct.pack("<4sII", b"glTF", 2, total) + struct.pack("<I4s", len(json_chunk), b"JSON") + json_chunk
            + struct.pack("<I4s", len(binary), b"BIN\0") + binary)


def is_glb(raw: bytes) -> bool:
    return len(raw) > 20 and raw[:4] == b"glTF"


def mcp_setup(server_script: Path, port: int) -> dict[str, Any]:
    python = shutil.which("python") or "python"
    venv_python = server_script.parent.parent / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if venv_python.is_file():
        python = str(venv_python)
    args = [str(server_script), "--port", str(port)]
    return {
        "claudeCode": "claude mcp add ai-canvas -- " + " ".join(f'"{part}"' if " " in part else part for part in [python, *args]),
        "claudeDesktop": {"mcpServers": {"ai-canvas": {"command": python, "args": args}}},
    }


_estimate_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def vidlab_estimate(api_key: str, model: str, prompt: str, references: list[str], options: dict[str, Any]) -> dict[str, Any]:
    """Price a VidLab run. With a key: /generations/quote (price, reserve, ETA, balance); without: public /estimate.
    Cached 60s per identical request. Never raises: returns {} when unknown."""
    try:
        fields = vidlab_input(model, prompt, references, options)
        body = json.dumps({"model": model, "input": fields}, sort_keys=True)
        cache_key = f"{'k' if api_key else 'n'}:{body}"
        now = time.monotonic()
        hit = _estimate_cache.get(cache_key)
        if hit and now - hit[0] < 60:
            return dict(hit[1])
        headers = {"Content-Type": "application/json", "User-Agent": USER_AGENT}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        url = f"{VIDLAB_BASE}/generations/quote" if api_key else f"{VIDLAB_BASE}/estimate"
        data = (_open_json(urllib.request.Request(url, data=body.encode(), headers=headers, method="POST"), 15) or {}).get("data") or {}
        result: dict[str, Any] = {}
        if api_key:
            if data.get("quoted_usd") is not None:
                result = {"price": float(data["quoted_usd"]), "reserved": data.get("reserved_usd"),
                          "estimatedSeconds": data.get("estimated_seconds"), "enoughCredit": data.get("enough_credit"),
                          "availableUsd": data.get("available_usd"), "note": data.get("price_note")}
        elif data.get("price_usd") is not None:
            result = {"price": float(data["price_usd"])}
        result = {k: v for k, v in result.items() if v is not None}
        if len(_estimate_cache) > 200:
            _estimate_cache.clear()
        _estimate_cache[cache_key] = (now, result)
        return dict(result)
    except Exception:  # noqa: BLE001 - estimates are best-effort
        return {}

"""Run user-selected ComfyUI API workflows for reference maps.

Only loopback ComfyUI servers are accepted. A workflow supplies its own model,
preprocessor, and settings; AI Canvas replaces one LoadImage input and reads one
image output without interpreting the rest of the graph.
"""

from __future__ import annotations

import base64
import copy
import io
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any


MAP_TYPES = ("canny", "lineart", "depth", "pose", "softedge", "normal", "scribble", "animal_pose")
MODEL_OUTPUTS = {"SaveImage", "PreviewImage"}
MAX_WORKFLOW_BYTES = 2 * 1024 * 1024
MAX_OUTPUT_BYTES = 32 * 1024 * 1024


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        raise ValueError("ComfyUI redirected to another server.")


def server_url(value: str) -> str:
    parsed = urllib.parse.urlparse(value.strip().rstrip("/"))
    if (parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}
            or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment
            or not parsed.port):
        raise ValueError("Use a local ComfyUI address such as http://127.0.0.1:8188.")
    return parsed.geturl().rstrip("/")


def validate_workflow(workflow: Any, input_node_id: str, output_node_id: str) -> dict[str, Any]:
    if not isinstance(workflow, dict) or not workflow or len(workflow) > 500:
        raise ValueError("Choose a ComfyUI workflow exported in API format.")
    if len(json.dumps(workflow)) > MAX_WORKFLOW_BYTES:
        raise ValueError("The workflow is larger than 2 MB.")
    if any(not isinstance(node, dict) or not isinstance(node.get("class_type"), str)
           or not isinstance(node.get("inputs"), dict) for node in workflow.values()):
        raise ValueError("The workflow must contain API-format nodes with class_type and inputs.")
    source = workflow.get(input_node_id)
    output = workflow.get(output_node_id)
    if not source or source.get("class_type") != "LoadImage" or "image" not in source["inputs"]:
        raise ValueError("Select a LoadImage input node from the workflow.")
    if not output or output.get("class_type") not in MODEL_OUTPUTS:
        raise ValueError("Select a SaveImage or PreviewImage output node.")
    return workflow


def _request(base: str, route: str, data: bytes | None = None, content_type: str | None = None,
             timeout: float = 15, limit: int = MAX_OUTPUT_BYTES) -> bytes:
    headers = {"Accept": "application/json"}
    if content_type:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(base + route, data=data, headers=headers)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            content = response.read(limit + 1)
    except urllib.error.HTTPError as error:
        raw = error.read(64 * 1024).decode("utf-8", errors="replace")
        raise RuntimeError(f"ComfyUI rejected the workflow: {_explain_rejection(raw)}") from error
    except urllib.error.URLError as error:
        raise RuntimeError("Cannot reach local ComfyUI. Start it and check its address.") from error
    if len(content) > limit:
        raise ValueError("ComfyUI returned an image larger than 32 MB.")
    return content


_OBJECT_INFO: dict[str, dict[str, Any]] = {}


def _fill_missing_defaults(base: str, workflow: dict[str, Any]) -> None:
    for node in workflow.values():
        cls = node.get("class_type")
        if not isinstance(cls, str):
            continue
        if cls not in _OBJECT_INFO:
            try:
                _OBJECT_INFO[cls] = json.loads(_request(base, "/object_info/" + urllib.parse.quote(cls), timeout=8, limit=4 * 1024 * 1024)).get(cls) or {}
            except Exception:  # noqa: BLE001 - best effort; the run itself reports real problems
                _OBJECT_INFO[cls] = {}
        required = ((_OBJECT_INFO[cls].get("input") or {}).get("required") or {})
        for name, spec in required.items():
            if name in node["inputs"] or not isinstance(spec, list) or len(spec) < 2 or not isinstance(spec[1], dict):
                continue
            if "default" in spec[1]:
                node["inputs"][name] = spec[1]["default"]


def _explain_rejection(raw: str) -> str:
    """Turn ComfyUI's validation JSON into one readable line (which node, which input, why)."""
    try:
        body = json.loads(raw)
    except ValueError:
        return raw[:300] or "unknown error"
    reasons = []
    for node_id, info in (body.get("node_errors") or {}).items():
        if not isinstance(info, dict):
            continue
        for item in info.get("errors") or []:
            if isinstance(item, dict):
                extra = item.get("extra_info") or {}
                field = extra.get("input_name") if isinstance(extra, dict) else ""
                reasons.append(f"{info.get('class_type') or 'node ' + node_id}"
                               f"{' · ' + field if field else ''}: {item.get('message') or ''} {item.get('details') or ''}".strip())
    if reasons:
        return "; ".join(reasons[:3])[:400]
    error = body.get("error")
    return str(error.get("message") if isinstance(error, dict) else error or raw)[:300]


def check_connection(base: str) -> None:
    _request(server_url(base), "/system_stats", timeout=3, limit=128 * 1024)


AUX_PREPROCESSOR_PREFIXES = (
    "DepthAnything",
    "Metric3D",
    "Zoe",
    "DWPreprocessor",
    "OpenposePreprocessor",
    "AnylineArt",
    "LineArt",
    "Lineart",
    "TEED",
    "PiDiNet",
    "HED",
    "DSINE",
    "BAE-NormalMap",
    "CannyEdge",
    "Scribble",
    "FakeScribble",
    "AnimalPose",
)


def detect_aux_preprocessors(base_url: str) -> list[str]:
    """Return installed ComfyUI ControlNet Aux preprocessor nodes on a local server (best-effort)."""
    if not str(base_url or "").strip():
        return []
    base = server_url(str(base_url))
    try:
        raw = _request(base, "/object_info", timeout=3, limit=16 * 1024 * 1024)
        catalog = json.loads(raw)
    except Exception:  # noqa: BLE001 - discovery is best-effort
        return []
    if not isinstance(catalog, dict):
        return []
    found = [
        name for name in catalog
        if isinstance(name, str) and (name in AUX_PREPROCESSOR_PREFIXES or name.startswith(AUX_PREPROCESSOR_PREFIXES))
    ]
    return sorted(found)


def generate_map(source_bytes: bytes, config: dict[str, Any]) -> dict[str, Any]:
    from PIL import Image, ImageOps

    base = server_url(str(config.get("serverUrl") or ""))
    workflow = validate_workflow(config.get("workflow"), str(config.get("inputNodeId") or ""),
                                 str(config.get("outputNodeId") or ""))
    with Image.open(io.BytesIO(source_bytes)) as source:
        source = ImageOps.exif_transpose(source).convert("RGB")
        if source.width * source.height > 32_000_000:
            raise ValueError("This image exceeds the 32 megapixel map limit.")
        source_file = io.BytesIO()
        source.save(source_file, format="PNG")
    boundary = "ai-canvas-" + uuid.uuid4().hex
    filename = "ai-canvas-" + uuid.uuid4().hex + ".png"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{filename}\"\r\n"
            "Content-Type: image/png\r\n\r\n").encode() + source_file.getvalue() + (
            f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"type\"\r\n\r\ninput\r\n--{boundary}--\r\n").encode()
    uploaded = json.loads(_request(base, "/upload/image", body, f"multipart/form-data; boundary={boundary}"))
    saved_name = uploaded.get("name")
    if not isinstance(saved_name, str) or not saved_name:
        raise RuntimeError("ComfyUI did not accept the source image.")

    prompt = copy.deepcopy(workflow)
    prompt[str(config["inputNodeId"])]["inputs"]["image"] = saved_name
    queued = json.loads(_request(base, "/prompt", json.dumps({"prompt": prompt, "client_id": uuid.uuid4().hex}).encode(),
                                 "application/json"))
    prompt_id = queued.get("prompt_id")
    if not isinstance(prompt_id, str) or not prompt_id:
        raise RuntimeError(f"ComfyUI did not queue the workflow: {str(queued.get('error') or queued)[:400]}")
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        history = json.loads(_request(base, "/history/" + urllib.parse.quote(prompt_id), timeout=10, limit=2 * 1024 * 1024))
        result = history.get(prompt_id)
        if result:
            status = result.get("status") or {}
            if status.get("status_str") == "error":
                raise RuntimeError("ComfyUI workflow failed. Check its queue and node errors.")
            images = (result.get("outputs") or {}).get(str(config["outputNodeId"]), {}).get("images") or []
            if not images:
                raise RuntimeError("The selected ComfyUI output node produced no image.")
            image_info = images[0]
            query = urllib.parse.urlencode({
                "filename": image_info.get("filename", ""),
                "subfolder": image_info.get("subfolder", ""),
                "type": image_info.get("type", "output"),
            })
            output = _request(base, "/view?" + query)
            with Image.open(io.BytesIO(output)) as image:
                image.load()
                if image.width * image.height > 32_000_000:
                    raise ValueError("ComfyUI output exceeds the 32 megapixel map limit.")
                raw_data_url = None
                if image.mode == "I;16":
                    import numpy as np

                    raw_png = io.BytesIO()
                    image.save(raw_png, format="PNG")
                    raw_data_url = "data:image/png;base64," + base64.b64encode(raw_png.getvalue()).decode("ascii")
                    gray = np.asarray(image, dtype=np.float32)
                    gray = (gray - gray.min()) / max(float(gray.max() - gray.min()), 1e-6)
                    image = Image.fromarray((gray * 255).astype(np.uint8)).convert("RGB")
                else:
                    image = image.convert("RGB")
                width, height = image.size
                encoded = io.BytesIO()
                image.save(encoded, format="PNG")
            result = {"type": config["type"], "dataUrl": "data:image/png;base64," +
                      base64.b64encode(encoded.getvalue()).decode("ascii"), "width": width, "height": height,
                      "engine": "comfyui", "workflowName": config.get("name") or "ComfyUI workflow"}
            if raw_data_url:
                result["rawDataUrl"] = raw_data_url
            return result
        time.sleep(0.5)
    raise TimeoutError("ComfyUI did not finish within five minutes. Check its queue.")


CUSTOM_IMAGE_OUTPUTS = {"SaveImage", "PreviewImage"}
CUSTOM_VIDEO_OUTPUTS = {"VHS_VideoCombine", "SaveAnimatedWEBP", "SaveWEBM", "SaveVideo"}
CUSTOM_PROMPT_NODES = {"CLIPTextEncode", "CLIPTextEncodeFlux", "CLIPTextEncodeSDXL", "PrimitiveString", "PrimitiveStringMultiline", "ShowText"}


def _node_title(node: dict[str, Any], node_id: str) -> str:
    meta = node.get("_meta")
    title = meta.get("title") if isinstance(meta, dict) else ""
    return str(title or node.get("class_type") or f"Node {node_id}").strip()


def inspect_workflow_api(workflow: Any) -> dict[str, Any]:
    """Validate an API-format ComfyUI JSON graph and extract bindable input/output slots."""
    if isinstance(workflow, dict) and isinstance(workflow.get("nodes"), list) and "links" in workflow:
        raise ValueError("This looks like a ComfyUI UI workflow file. In ComfyUI use Workflow → Export (API Format) and import that JSON.")
    if not isinstance(workflow, dict) or not workflow or len(workflow) > 500:
        raise ValueError("Choose a ComfyUI workflow exported in API format.")
    if len(json.dumps(workflow)) > MAX_WORKFLOW_BYTES:
        raise ValueError("The workflow is larger than 2 MB.")
    if any(not isinstance(node, dict) or not isinstance(node.get("class_type"), str)
           or not isinstance(node.get("inputs"), dict) for node in workflow.values()):
        raise ValueError("The workflow must contain API-format nodes with class_type and inputs.")

    image_inputs: list[dict[str, str]] = []
    video_inputs: list[dict[str, str]] = []
    prompt_inputs: list[dict[str, str]] = []
    size_inputs: list[dict[str, str]] = []
    seed_inputs: list[dict[str, str]] = []
    outputs: list[dict[str, str]] = []

    for node_id, node in workflow.items():
        cls = node["class_type"]
        inputs = node["inputs"]
        title = _node_title(node, str(node_id))

        if cls == "LoadImage" and "image" in inputs:
            image_inputs.append({"id": str(node_id), "title": title, "classType": cls})
        elif cls in {"VHS_LoadVideo", "VHS_LoadVideoPath", "LoadVideo"}:
            video_inputs.append({"id": str(node_id), "title": title, "classType": cls})

        if cls in CUSTOM_PROMPT_NODES or (isinstance(inputs.get("text"), str) and "clip" in inputs):
            field = next((f for f in ("text", "string", "prompt", "value") if isinstance(inputs.get(f), str)), "text")
            if isinstance(inputs.get(field), str):
                prompt_inputs.append({"id": str(node_id), "title": title, "classType": cls, "field": field})

        if isinstance(inputs.get("width"), (int, float)) and isinstance(inputs.get("height"), (int, float)):
            size_inputs.append({"id": str(node_id), "title": title, "classType": cls})

        for seed_key in ("seed", "noise_seed"):
            if isinstance(inputs.get(seed_key), int) and not isinstance(inputs.get(seed_key), bool):
                seed_inputs.append({"id": str(node_id), "title": title, "classType": cls, "field": seed_key})
                break

        if cls in CUSTOM_IMAGE_OUTPUTS:
            outputs.append({"id": str(node_id), "title": title, "classType": cls, "mediaType": "image"})
        elif cls in CUSTOM_VIDEO_OUTPUTS:
            outputs.append({"id": str(node_id), "title": title, "classType": cls, "mediaType": "video"})

    positive_prompt = next(
        (p for p in prompt_inputs if "neg" not in p["title"].lower() and "negative" not in p["title"].lower()),
        prompt_inputs[0] if prompt_inputs else None,
    )
    preferred_output = next((o for o in outputs if o["mediaType"] == "video"), outputs[0] if outputs else None)
    return {
        "nodeCount": len(workflow),
        "imageInputs": image_inputs,
        "videoInputs": video_inputs,
        "promptInputs": prompt_inputs,
        "sizeInputs": size_inputs,
        "seedInputs": seed_inputs,
        "outputs": outputs,
        "suggestedBindings": {
            "promptNodeId": positive_prompt["id"] if positive_prompt else "",
            "imageNodeIds": [item["id"] for item in image_inputs],
            "videoNodeId": video_inputs[0]["id"] if video_inputs else "",
            "sizeNodeId": size_inputs[0]["id"] if size_inputs else "",
            "seedNodeIds": [item["id"] for item in seed_inputs],
            "outputNodeId": preferred_output["id"] if preferred_output else "",
            "randomizeSeed": True,
        },
    }


def _upload_bytes_to_comfy(base: str, raw_bytes: bytes, filename: str, mime: str = "image/png") -> str:
    boundary = "ai-canvas-" + uuid.uuid4().hex
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{filename}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode() + raw_bytes + (
        f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n--{boundary}--\r\n'
    ).encode()
    uploaded = json.loads(_request(base, "/upload/image", body, f"multipart/form-data; boundary={boundary}"))
    saved_name = uploaded.get("name")
    if not isinstance(saved_name, str) or not saved_name:
        raise RuntimeError("ComfyUI did not accept the uploaded input file.")
    return saved_name


def _aspect_dims(aspect_ratio: str, cur_w: int, cur_h: int) -> tuple[int, int]:
    """Change the shape, keep the workflow's pixel budget, round to multiples of 64."""
    try:
        ratio_w, ratio_h = (float(part) for part in str(aspect_ratio).split(":", 1))
    except ValueError:
        return cur_w, cur_h
    if ratio_w <= 0 or ratio_h <= 0 or cur_w <= 0 or cur_h <= 0:
        return cur_w, cur_h
    area = cur_w * cur_h
    height = (area * ratio_h / ratio_w) ** 0.5
    width = height * ratio_w / ratio_h
    snap = lambda value: max(64, int(round(value / 64)) * 64)  # noqa: E731
    return snap(width), snap(height)


class RunCancelled(Exception):
    """The user stopped this local run."""


_CANCELS: dict[str, threading.Event] = {}
_CANCELS_LOCK = threading.Lock()


def register_cancel(run_id: str) -> threading.Event:
    event = threading.Event()
    with _CANCELS_LOCK:
        _CANCELS[run_id] = event
    return event


def release_cancel(run_id: str) -> None:
    with _CANCELS_LOCK:
        _CANCELS.pop(run_id, None)


def cancel_run(run_id: str) -> bool:
    """Signal a live run to stop. False when the run is unknown or already finished."""
    with _CANCELS_LOCK:
        event = _CANCELS.get(run_id)
    if event is None:
        return False
    event.set()
    return True


def cancel_all() -> int:
    """Signal every live run to stop (used before ComfyUI itself is stopped)."""
    with _CANCELS_LOCK:
        events = list(_CANCELS.values())
    for event in events:
        event.set()
    return len(events)


def _cancel_prompt(base: str, prompt_id: str) -> None:
    """Stop this prompt: interrupt it if it is the one executing, and drop it from the queue if waiting."""
    interrupt = True
    try:
        queue = json.loads(_request(base, "/queue", timeout=5, limit=2 * 1024 * 1024))
        running = [item for item in (queue.get("queue_running") or []) if isinstance(item, (list, tuple)) and len(item) > 1]
        if running and not any(item[1] == prompt_id for item in running):
            interrupt = False  # another prompt is executing; do not kill it
    except Exception:  # noqa: BLE001 - best effort; fall back to interrupting
        pass
    if interrupt:
        try:
            _request(base, "/interrupt", b"{}", "application/json", timeout=5)
        except Exception:  # noqa: BLE001
            pass
    try:
        _request(base, "/queue", json.dumps({"delete": [prompt_id]}).encode(), "application/json", timeout=5)
    except Exception:  # noqa: BLE001
        pass


def inject_loras(graph: dict[str, Any], loras: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Chain LoraLoader (or LoraLoaderModelOnly) nodes after the base model loader and rewire downstream edges."""
    if not loras or not isinstance(loras, list):
        return graph
    cleaned: list[tuple[str, float, float]] = []
    for item in loras[:8]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("lora_name") or "").strip()
        if not name:
            continue
        try:
            sm = float(item.get("strength", item.get("strength_model", 0.8)))
        except (TypeError, ValueError):
            sm = 0.8
        sm = max(-3.0, min(3.0, sm))
        try:
            sc = float(item.get("strengthClip", item.get("strength_clip", sm)))
        except (TypeError, ValueError):
            sc = sm
        sc = max(-3.0, min(3.0, sc))
        cleaned.append((name, sm, sc))
    if not cleaned:
        return graph

    loader_id = ""
    has_clip = False
    for preferred in ("CheckpointLoaderSimple", "CheckpointLoader"):
        for nid, node in graph.items():
            if isinstance(node, dict) and node.get("class_type") == preferred:
                loader_id = str(nid)
                has_clip = True
                break
        if loader_id:
            break
    if not loader_id:
        for nid, node in graph.items():
            if isinstance(node, dict) and node.get("class_type") in {"UNETLoader", "DiffusionModelLoader"}:
                loader_id = str(nid)
                has_clip = False
                break
    if not loader_id:
        return graph

    prev_model_ref: list[Any] = [loader_id, 0]
    prev_clip_ref: list[Any] = [loader_id, 1]
    injected_ids: set[str] = set()
    next_idx = 1

    for lora_name, sm, sc in cleaned:
        while True:
            new_id = f"ai_lora_{next_idx}"
            next_idx += 1
            if new_id not in graph:
                break
        if has_clip:
            graph[new_id] = {
                "class_type": "LoraLoader",
                "inputs": {
                    "lora_name": lora_name,
                    "strength_model": sm,
                    "strength_clip": sc,
                    "model": list(prev_model_ref),
                    "clip": list(prev_clip_ref),
                },
                "_meta": {"title": f"LoRA: {Path(lora_name).stem[:32]}"},
            }
            prev_model_ref = [new_id, 0]
            prev_clip_ref = [new_id, 1]
        else:
            graph[new_id] = {
                "class_type": "LoraLoaderModelOnly",
                "inputs": {
                    "lora_name": lora_name,
                    "strength_model": sm,
                    "model": list(prev_model_ref),
                },
                "_meta": {"title": f"LoRA: {Path(lora_name).stem[:32]}"},
            }
            prev_model_ref = [new_id, 0]
        injected_ids.add(new_id)

    for nid, node in graph.items():
        if str(nid) in injected_ids or not isinstance(node, dict):
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            continue
        for key, val in list(inputs.items()):
            if isinstance(val, list) and len(val) == 2 and str(val[0]) == loader_id:
                if val[1] == 0:
                    inputs[key] = list(prev_model_ref)
                elif has_clip and val[1] == 1:
                    inputs[key] = list(prev_clip_ref)
    return graph


def run_custom_workflow(
    base_url: str,
    workflow_def: dict[str, Any],
    *,
    prompt_text: str = "",
    images: list[bytes] | None = None,
    videos: list[tuple[bytes, str]] | None = None,
    loras: list[dict[str, Any]] | None = None,
    aspect_ratio: str = "",
    timeout_seconds: float = 600.0,
    cancel: threading.Event | None = None,
) -> dict[str, Any]:
    """Execute a saved API-format ComfyUI workflow against a running local ComfyUI server."""
    import random

    base = server_url(base_url)
    if cancel is not None and cancel.is_set():
        raise RunCancelled("Stopped")
    workflow = copy.deepcopy(workflow_def.get("workflow") or {})
    bindings = workflow_def.get("bindings") or {}
    if not workflow:
        raise ValueError("Workflow graph is empty.")
    if loras:
        inject_loras(workflow, loras)

    # 1. Inject bound reference images
    for index, node_id in enumerate(bindings.get("imageNodeIds") or []):
        node = workflow.get(str(node_id))
        if not node or not images or index >= len(images):
            continue
        uploaded = _upload_bytes_to_comfy(base, images[index], f"aicanvas-{uuid.uuid4().hex}.png", "image/png")
        node["inputs"]["image"] = uploaded

    # 2. Inject bound reference video
    video_node_id = str(bindings.get("videoNodeId") or "")
    if video_node_id and videos and video_node_id in workflow:
        vid_bytes, vid_name = videos[0]
        uploaded = _upload_bytes_to_comfy(base, vid_bytes, f"aicanvas-{uuid.uuid4().hex}-{vid_name}", "video/mp4")
        v_inputs = workflow[video_node_id]["inputs"]
        for key in ("video", "file"):
            if key in v_inputs:
                v_inputs[key] = uploaded
                break

    # 3. Inject prompt text
    prompt_node_id = str(bindings.get("promptNodeId") or "")
    if prompt_node_id and prompt_text.strip() and prompt_node_id in workflow:
        p_inputs = workflow[prompt_node_id]["inputs"]
        for key in ("text", "string", "prompt", "value"):
            if isinstance(p_inputs.get(key), str):
                p_inputs[key] = prompt_text.strip()
                break

    # 4. Sync aspect ratio if bound
    size_node_id = str(bindings.get("sizeNodeId") or "")
    if size_node_id and aspect_ratio and size_node_id in workflow:
        s_inputs = workflow[size_node_id]["inputs"]
        if isinstance(s_inputs.get("width"), int) and isinstance(s_inputs.get("height"), int):
            w, h = _aspect_dims(aspect_ratio, s_inputs["width"], s_inputs["height"])
            s_inputs["width"] = w
            s_inputs["height"] = h

    # 5. Randomize seeds
    if bindings.get("randomizeSeed", True):
        for seed_id in bindings.get("seedNodeIds") or []:
            node = workflow.get(str(seed_id))
            if not node:
                continue
            for key in ("seed", "noise_seed"):
                if key in node["inputs"]:
                    node["inputs"][key] = random.randint(1, 2**31 - 1)
                    break

    # 6. Fill required inputs this ComfyUI version expects but the workflow (made elsewhere) lacks
    _fill_missing_defaults(base, workflow)

    # 7. Queue prompt and poll history
    queued = json.loads(_request(
        base,
        "/prompt",
        json.dumps({"prompt": workflow, "client_id": uuid.uuid4().hex}).encode(),
        "application/json",
    ))
    prompt_id = queued.get("prompt_id")
    if isinstance(prompt_id, str) and prompt_id and cancel is not None and cancel.is_set():
        _cancel_prompt(base, prompt_id)
        raise RunCancelled("Stopped")
    if not isinstance(prompt_id, str) or not prompt_id:
        error = queued.get("error") if isinstance(queued.get("error"), dict) else {}
        nodes = queued.get("node_errors") or {}
        first = next(iter(nodes.values()), {}) if isinstance(nodes, dict) else {}
        reason = "; ".join(str(item.get("message") or "") + (f" ({item.get('details')})" if item.get("details") else "")
                           for item in (first.get("errors") or [])[:2] if isinstance(item, dict))
        raise RuntimeError(f"ComfyUI rejected the workflow: {reason or error.get('message') or str(queued)[:300]}")

    out_node_id = str(bindings.get("outputNodeId") or "")
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        history = json.loads(_request(base, "/history/" + urllib.parse.quote(prompt_id), timeout=10, limit=2 * 1024 * 1024))
        result = history.get(prompt_id)
        if result:
            status = result.get("status") or {}
            if status.get("status_str") == "error":
                detail = ""
                for message in status.get("messages") or []:
                    if isinstance(message, list) and len(message) == 2 and message[0] == "execution_error" and isinstance(message[1], dict):
                        info = message[1]
                        detail = f"{info.get('node_type') or 'A node'}: {str(info.get('exception_message') or '').strip()}"
                raise RuntimeError(f"ComfyUI couldn't finish the workflow. {detail}".strip()[:500])
            node_out = (result.get("outputs") or {}).get(out_node_id) or {}
            files = node_out.get("videos") or node_out.get("gifs") or node_out.get("images") or []
            if not files:
                # Fall back to any output node with media files
                for candidate in (result.get("outputs") or {}).values():
                    files = candidate.get("videos") or candidate.get("gifs") or candidate.get("images") or []
                    if files:
                        break
            if not files:
                raise RuntimeError("The selected ComfyUI output node produced no image or video.")
            info = files[0]
            fname = str(info.get("filename") or "output.png")
            query = urllib.parse.urlencode({
                "filename": fname,
                "subfolder": info.get("subfolder", ""),
                "type": info.get("type", "output"),
            })
            raw_out = _request(base, "/view?" + query, timeout=30, limit=120 * 1024 * 1024)
            ext = Path(fname).suffix.lower() or ".png"
            is_video = ext in {".mp4", ".webm", ".mov", ".mkv"}
            mime = "video/webm" if ext == ".webm" else "video/mp4" if is_video else "image/webp" if ext == ".webp" else "image/png"
            return {
                "kind": "video" if is_video else "image",
                "data": raw_out,
                "mimeType": mime,
                "extension": ext,
                "filename": fname,
            }
        if cancel is not None:
            if cancel.wait(0.5):
                _cancel_prompt(base, prompt_id)
                raise RunCancelled("Stopped")
        else:
            time.sleep(0.5)
    raise TimeoutError("ComfyUI workflow timed out before finishing.")

"""AI Canvas MCP server: lets Claude Desktop or Claude Code work on your open canvas.

Claude runs inside Anthropic's own apps on your own plan. This server is a local
stdio tool provider: it never sees your Claude login, and it only talks to the
AI Canvas server on 127.0.0.1.

Claude Code:     claude mcp add ai-canvas -- <python> <path>/mcp_server.py --port 4173
Claude Desktop:  add the same command to claude_desktop_config.json (Settings → Claude shows it).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

PROTOCOL_FALLBACK = "2025-06-18"
BASE = "http://127.0.0.1:4173"

TOOLS = [
    {
        "name": "canvas_overview",
        "description": "Describe the AI Canvas project open in the browser: its brief, current prompt, selected items, and every reference on the board with the user's region notes. Call this first.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "view_references",
        "description": "Return the actual reference images from the canvas so you can see them. Defaults to the user's current selection, otherwise the first images on the board.",
        "inputSchema": {"type": "object", "properties": {
            "asset_ids": {"type": "array", "items": {"type": "string"}, "description": "Asset ids from canvas_overview."},
            "max_images": {"type": "integer", "minimum": 1, "maximum": 8, "default": 4},
        }, "additionalProperties": False},
    },
    {
        "name": "set_prompt",
        "description": "Write a production-ready prompt into the AI Canvas Studio so the user can generate with one click. Optionally also update the creative brief.",
        "inputSchema": {"type": "object", "properties": {
            "prompt": {"type": "string", "description": "The full generation prompt."},
            "brief": {"type": "string", "description": "Optional short creative brief / objective."},
        }, "required": ["prompt"], "additionalProperties": False},
    },
    {
        "name": "generate",
        "description": "Generate an image, video or 3D model with the user's connected AI keys (VidLab and others) and place the result on the canvas. Uses the user's credits.",
        "inputSchema": {"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["image", "video", "3d"]},
            "prompt": {"type": "string"},
            "model": {"type": "string", "default": "auto", "description": "'auto' or a model id from list_models."},
            "aspect_ratio": {"type": "string", "enum": ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"]},
            "use_selection_as_reference": {"type": "boolean", "default": True},
        }, "required": ["kind"], "additionalProperties": False},
    },
    {
        "name": "list_models",
        "description": "List generation models available through the user's connections, with which ones are ready to use.",
        "inputSchema": {"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["image", "video", "3d"]},
        }, "additionalProperties": False},
    },
    {
        "name": "add_file_to_canvas",
        "description": "Copy a local image, video or .glb file into the open project and place it on the canvas.",
        "inputSchema": {"type": "object", "properties": {
            "path": {"type": "string"}, "name": {"type": "string"},
        }, "required": ["path"], "additionalProperties": False},
    },
]


class CanvasError(Exception):
    pass


def api(method: str, path: str, body: dict[str, Any] | None = None, timeout: float = 30) -> Any:
    request = urllib.request.Request(
        BASE + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json", "X-AI-Canvas-Client": "mcp"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        try:
            message = json.loads(error.read().decode("utf-8")).get("error")
        except (json.JSONDecodeError, UnicodeDecodeError):
            message = None
        raise CanvasError(message or f"AI Canvas returned {error.code}.") from error
    except urllib.error.URLError as error:
        raise CanvasError(f"AI Canvas is not running at {BASE}. Start it with 'python start.py'.") from error


def current_project() -> tuple[str, dict[str, Any], dict[str, Any]]:
    presence = api("GET", "/api/agent/presence").get("presence") or {}
    project_id = str(presence.get("projectId") or "")
    if not project_id:
        raise CanvasError("No canvas is open. Open AI Canvas in the browser first.")
    project = api("GET", f"/api/projects/{project_id}", timeout=60)
    return project_id, project, presence


def text(value: str) -> dict[str, Any]:
    return {"type": "text", "text": value}


def image_block(data_url: str, max_side: int = 1024) -> dict[str, Any] | None:
    if not data_url.startswith("data:image/"):
        return None
    header, encoded = data_url.split(",", 1)
    raw = base64.b64decode(encoded)
    try:
        from PIL import Image
        with Image.open(io.BytesIO(raw)) as image:
            image = image.convert("RGB")
            image.thumbnail((max_side, max_side))
            output = io.BytesIO()
            image.save(output, format="JPEG", quality=85)
            return {"type": "image", "data": base64.b64encode(output.getvalue()).decode(), "mimeType": "image/jpeg"}
    except Exception:  # Pillow missing or unusual format: send as-is
        return {"type": "image", "data": encoded, "mimeType": header[5:].split(";")[0]}


def tool_canvas_overview(_: dict[str, Any]) -> list[dict[str, Any]]:
    project_id, project, presence = current_project()
    snapshot = project.get("snapshot") or {}
    lines = [f"Project: {project.get('name')} ({project_id})",
             f"Brief: {presence.get('objective') or snapshot.get('objective') or '(empty)'}",
             f"Current prompt: {presence.get('prompt') or (snapshot.get('aiDraft') or {}).get('finalPrompt') or '(none yet)'}",
             f"Selected asset ids: {', '.join(presence.get('selectedAssetIds') or []) or '(nothing selected)'}", "", "Board:"]
    for asset in snapshot.get("assets") or []:
        kind = "3D model" if asset.get("modelFile") else asset.get("type", "image")
        lines.append(f"- [{asset.get('id')}] {kind}: {asset.get('name')}")
        for annotation in asset.get("annotations") or []:
            lines.append(f"    region {annotation.get('letter')}: {annotation.get('rawInstruction') or '(no note)'}")
        if asset.get("videoInstruction"):
            lines.append(f"    clip note: {asset['videoInstruction']}")
    return [text("\n".join(lines))]


def tool_view_references(arguments: dict[str, Any]) -> list[dict[str, Any]]:
    _, project, presence = current_project()
    assets = [asset for asset in (project.get("snapshot") or {}).get("assets") or [] if asset.get("type") == "image"]
    wanted = arguments.get("asset_ids") or presence.get("selectedAssetIds") or []
    chosen = [asset for asset in assets if asset.get("id") in wanted] or assets
    blocks: list[dict[str, Any]] = []
    for asset in chosen[: int(arguments.get("max_images") or 4)]:
        block = image_block(str(asset.get("src") or ""))
        if block:
            notes = "; ".join(str(item.get("rawInstruction")) for item in asset.get("annotations") or [] if item.get("rawInstruction"))
            blocks += [text(f"{asset.get('name')} [{asset.get('id')}]" + (f": notes: {notes}" if notes else "")), block]
    return blocks or [text("No image references found on the canvas.")]


def tool_set_prompt(arguments: dict[str, Any]) -> list[dict[str, Any]]:
    project_id, _, _ = current_project()
    api("POST", "/api/agent/events", {"type": "set_prompt", "projectId": project_id,
                                       "prompt": str(arguments["prompt"]), "objective": arguments.get("brief")})
    return [text("Prompt placed in the AI Canvas Studio. The user can press Create.")]


def tool_generate(arguments: dict[str, Any]) -> list[dict[str, Any]]:
    project_id, project, presence = current_project()
    references = []
    if arguments.get("use_selection_as_reference", True):
        selected = set(presence.get("selectedAssetIds") or [])
        for asset in (project.get("snapshot") or {}).get("assets") or []:
            if asset.get("id") in selected and str(asset.get("src") or "").startswith("data:image/"):
                block = image_block(str(asset["src"]), 2048)
                if block:
                    references.append({"name": asset.get("name"), "imageDataUrl": f"data:{block['mimeType']};base64,{block['data']}"})
    result = api("POST", f"/api/projects/{project_id}/generate", {
        "kind": arguments["kind"], "prompt": arguments.get("prompt") or presence.get("prompt") or "",
        "model": arguments.get("model") or "auto", "aspectRatio": arguments.get("aspect_ratio") or "",
        "references": references[:16], "announce": True}, timeout=1500)
    return [text(f"Created {result['kind']} with {result['modelLabel']} ({result['providerName']}). It is now on the canvas as '{result['media']['name']}'.")]


def tool_list_models(arguments: dict[str, Any]) -> list[dict[str, Any]]:
    catalog = api("GET", "/api/hub").get("catalog") or []
    kind = arguments.get("kind")
    rows = [f"{'ready' if item.get('available') else 'needs key'} | {item['id']} | {item['kind']} | {item['label']}"
            for item in catalog if not kind or item["kind"] == kind]
    return [text("\n".join(rows) or "No models listed.")]


def tool_add_file(arguments: dict[str, Any]) -> list[dict[str, Any]]:
    project_id, _, _ = current_project()
    path = Path(str(arguments["path"])).expanduser()
    if not path.is_file() or path.stat().st_size > 200 * 1024 * 1024:
        raise CanvasError("File not found or larger than 200 MB.")
    mime = "model/gltf-binary" if path.suffix.lower() == ".glb" else (mimetypes.guess_type(path.name)[0] or "")
    if not (mime.startswith(("image/", "video/")) or mime == "model/gltf-binary"):
        raise CanvasError("Only images, videos and .glb files can be added.")
    data_url = f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"
    api("POST", f"/api/projects/{project_id}/media/import-data",
        {"dataUrl": data_url, "name": arguments.get("name") or path.stem, "announce": True}, timeout=120)
    return [text(f"Added {path.name} to the canvas.")]


HANDLERS = {"canvas_overview": tool_canvas_overview, "view_references": tool_view_references, "set_prompt": tool_set_prompt,
            "generate": tool_generate, "list_models": tool_list_models, "add_file_to_canvas": tool_add_file}


def handle(message: dict[str, Any]) -> dict[str, Any] | None:
    method, message_id = message.get("method"), message.get("id")
    if message_id is None:  # notification
        return None
    if method == "initialize":
        version = (message.get("params") or {}).get("protocolVersion") or PROTOCOL_FALLBACK
        result: Any = {"protocolVersion": version, "capabilities": {"tools": {}},
                       "serverInfo": {"name": "ai-canvas", "version": "2.0.0"},
                       "instructions": "Use canvas_overview first, then view_references to see the board. Use set_prompt to hand the user a prompt, or generate to create media directly."}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        params = message.get("params") or {}
        handler = HANDLERS.get(str(params.get("name")))
        if not handler:
            return {"jsonrpc": "2.0", "id": message_id, "error": {"code": -32602, "message": "Unknown tool."}}
        try:
            result = {"content": handler(params.get("arguments") or {})}
        except (CanvasError, KeyError, ValueError, OSError) as error:
            result = {"content": [text(f"Error: {error}")], "isError": True}
    else:
        return {"jsonrpc": "2.0", "id": message_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    return {"jsonrpc": "2.0", "id": message_id, "result": result}


def main() -> None:
    global BASE
    parser = argparse.ArgumentParser(description="AI Canvas MCP server (stdio)")
    parser.add_argument("--port", type=int, default=4173)
    BASE = f"http://127.0.0.1:{parser.parse_args().port}"
    # MCP is UTF-8 JSON lines; Windows consoles default to a legacy code page.
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            response: dict[str, Any] | None = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        else:
            response = handle(message) if isinstance(message, dict) else None
        if response is not None:
            sys.stdout.write(json.dumps(response) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()

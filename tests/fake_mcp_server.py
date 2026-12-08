"""A tiny stdio MCP server for tests and demos: instant images, an async job, and a model list."""

import base64
import json
import sys

PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=="
TOOLS = [
    {"name": "generate_image", "description": "Generate an image from a text prompt.",
     "inputSchema": {"type": "object", "required": ["prompt"], "properties": {
         "prompt": {"type": "string"}, "model": {"type": "string", "enum": ["fast-v2", "best-v3"]},
         "aspect_ratio": {"type": "string", "enum": ["1:1", "16:9"]}}}},
    {"name": "create_poster", "description": "Create a poster image (async job).",
     "inputSchema": {"type": "object", "required": ["prompt"], "properties": {"prompt": {"type": "string"}}}},
    {"name": "wait_job", "description": "Wait for a job to finish.",
     "inputSchema": {"type": "object", "required": ["job_id"], "properties": {"job_id": {"type": "string"}}}},
    {"name": "get_account", "description": "Your account balance.", "inputSchema": {"type": "object", "properties": {}}},
]
calls = []


def reply(message_id, result):
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": message_id, "result": result}) + "\n")
    sys.stdout.flush()


for line in sys.stdin:
    message = json.loads(line)
    method, message_id = message.get("method"), message.get("id")
    if message_id is None:
        continue
    if method == "initialize":
        reply(message_id, {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake-studio"}})
    elif method == "tools/list":
        reply(message_id, {"tools": TOOLS})
    elif method == "tools/call":
        name, args = message["params"]["name"], message["params"].get("arguments") or {}
        calls.append([name, args])
        if name == "generate_image":
            reply(message_id, {"content": [{"type": "text", "text": json.dumps(args)}, {"type": "image", "data": PNG, "mimeType": "image/png"}]})
        elif name == "create_poster":
            reply(message_id, {"content": [{"type": "text", "text": json.dumps({"job_id": "job-123", "status": "queued"})}]})
        elif name == "wait_job":
            reply(message_id, {"content": [{"type": "image", "data": PNG, "mimeType": "image/png"}]})
        else:
            reply(message_id, {"content": [{"type": "text", "text": json.dumps({"calls": calls})}]})
    else:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": message_id, "error": {"code": -32601, "message": "unknown"}}) + "\n")
        sys.stdout.flush()

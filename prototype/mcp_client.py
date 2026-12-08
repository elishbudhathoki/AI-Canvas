"""Use any MCP server as a generator: OpenArt, Higgsfield, ComfyUI bridges, your own tools.

Many creative services don't hand out API keys but do offer an MCP server. AI Canvas
connects to it the same way Claude does:

  * Remote servers (a URL): Streamable HTTP. Sign-in uses the server's own OAuth page
    (discovery + dynamic client registration + PKCE); a pasted token also works.
  * Local servers (a command): stdio, the process stays running while AI Canvas is open.

After connecting, tools that create images, video or 3D are found automatically from their
names, descriptions and input schemas, and each becomes a model in the prompt bar. A tool's
`model` enum, or the server's own "list models" tool, becomes the model list. Results may be
inline images, links, or a job id that is polled with the server's own status tool.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import shlex
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

PROTOCOL_VERSION = "2025-06-18"
USER_AGENT = "AI Canvas/2.0 (MCP client)"
CALL_TIMEOUT = 600
POLL_SECONDS = 5
POLL_LIMIT = 900
KINDS = ("image", "video", "3d")
SERVER_ID = re.compile(r"^mcp-[a-z0-9-]{1,40}$")


class AuthRequired(Exception):
    def __init__(self, message: str, www_authenticate: str = "") -> None:
        super().__init__(message)
        self.www_authenticate = www_authenticate


class McpError(RuntimeError):
    pass


# ---------------------------------------------------------------- transports
class HttpTransport:
    def __init__(self, url: str, token_provider: Callable[[], str]) -> None:
        self.url = url
        self.token_provider = token_provider
        self.session_id = ""

    def _post(self, message: dict[str, Any], timeout: float) -> Any:
        headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                   "MCP-Protocol-Version": PROTOCOL_VERSION, "User-Agent": USER_AGENT}
        token = self.token_provider()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        request = urllib.request.Request(self.url, data=json.dumps(message).encode(), headers=headers, method="POST")
        try:
            response = urllib.request.urlopen(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            if error.code == 401:
                raise AuthRequired("Sign in to this MCP server.", error.headers.get("WWW-Authenticate", "")) from error
            if error.code == 404 and self.session_id:
                self.session_id = ""
                raise McpError("The MCP session expired. Try again.") from error
            body = error.read().decode("utf-8", "replace")[:300]
            raise McpError(f"MCP server error {error.code}: {body or error.reason}") from error
        except urllib.error.URLError as error:
            raise McpError(f"Couldn't reach the MCP server: {error.reason}") from error
        with response:
            if response.headers.get("Mcp-Session-Id"):
                self.session_id = response.headers["Mcp-Session-Id"]
            if "id" not in message:
                return None
            content_type = response.headers.get("Content-Type", "")
            if "text/event-stream" in content_type:
                return self._read_sse(response, message["id"])
            raw = response.read().decode("utf-8", "replace")
            if not raw.strip():
                return None
            data = json.loads(raw)
            if isinstance(data, list):
                data = next((item for item in data if item.get("id") == message["id"]), {})
            return data

    @staticmethod
    def _read_sse(response: Any, wanted: Any) -> Any:
        buffer: list[str] = []
        for raw_line in response:
            line = raw_line.decode("utf-8", "replace").rstrip("\r\n")
            if line.startswith("data:"):
                buffer.append(line[5:].lstrip())
            elif not line and buffer:
                try:
                    event = json.loads("\n".join(buffer))
                except json.JSONDecodeError:
                    event = None
                buffer = []
                if isinstance(event, dict) and event.get("id") == wanted and ("result" in event or "error" in event):
                    return event
        raise McpError("The MCP server closed the stream without an answer.")

    def request(self, message: dict[str, Any], timeout: float) -> Any:
        return self._post(message, timeout)

    def close(self) -> None:
        self.session_id = ""


class StdioTransport:
    def __init__(self, command: list[str], env: dict[str, str] | None = None) -> None:
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        try:
            self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                            env={**os.environ, **(env or {})}, creationflags=flags, bufsize=0)
        except OSError as error:
            raise McpError(f"Couldn't start the MCP command: {error}") from error
        self.lock = threading.Lock()
        self.stderr: list[str] = []
        threading.Thread(target=self._drain_stderr, daemon=True).start()

    def _drain_stderr(self) -> None:
        for line in self.process.stderr:  # type: ignore[union-attr]
            self.stderr = (self.stderr + [line.decode("utf-8", "replace").strip()])[-20:]

    def request(self, message: dict[str, Any], timeout: float) -> Any:
        with self.lock:
            if self.process.poll() is not None:
                raise McpError("The MCP command stopped. " + (self.stderr[-1] if self.stderr else ""))
            self.process.stdin.write((json.dumps(message) + "\n").encode())  # type: ignore[union-attr]
            self.process.stdin.flush()  # type: ignore[union-attr]
            if "id" not in message:
                return None
            deadline = time.time() + timeout
            result: dict[str, Any] = {}
            reader = threading.Thread(target=self._read_until, args=(message["id"], result), daemon=True)
            reader.start()
            reader.join(max(1, deadline - time.time()))
            if reader.is_alive():
                self.close()
                raise McpError("The MCP command didn't answer in time.")
            if "error" in result and "jsonrpc" not in result:
                raise McpError(result["error"])
            return result

    def _read_until(self, wanted: Any, out: dict[str, Any]) -> None:
        while True:
            line = self.process.stdout.readline()  # type: ignore[union-attr]
            if not line:
                out["error"] = "The MCP command stopped. " + (self.stderr[-1] if self.stderr else "")
                return
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(event, dict) and event.get("id") == wanted and ("result" in event or "error" in event):
                out.update(event)
                return

    def close(self) -> None:
        if self.process.poll() is None:
            self.process.kill()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                pass
        for stream in (self.process.stdin, self.process.stdout):
            try:
                stream.close()  # type: ignore[union-attr]
            except OSError:
                pass


# ---------------------------------------------------------------- a connected server
class McpSession:
    def __init__(self, transport: Any) -> None:
        self.transport = transport
        self.counter = 0
        self.tools: list[dict[str, Any]] = []
        self.info: dict[str, Any] = {}

    def rpc(self, method: str, params: dict[str, Any] | None = None, timeout: float = 60) -> Any:
        self.counter += 1
        reply = self.transport.request({"jsonrpc": "2.0", "id": self.counter, "method": method, "params": params or {}}, timeout)
        if not isinstance(reply, dict):
            raise McpError("The MCP server sent no answer.")
        if reply.get("error"):
            error = reply["error"]
            raise McpError(str(error.get("message") if isinstance(error, dict) else error))
        return reply.get("result") or {}

    def start(self) -> None:
        result = self.rpc("initialize", {"protocolVersion": PROTOCOL_VERSION, "capabilities": {},
                                         "clientInfo": {"name": "AI Canvas", "version": "2.0"}}, timeout=30)
        self.info = result.get("serverInfo") or {}
        self.transport.request({"jsonrpc": "2.0", "method": "notifications/initialized"}, 15)
        tools: list[dict[str, Any]] = []
        cursor = None
        for _ in range(20):
            page = self.rpc("tools/list", {"cursor": cursor} if cursor else {}, timeout=30)
            tools += page.get("tools") or []
            cursor = page.get("nextCursor")
            if not cursor:
                break
        self.tools = tools

    def call(self, name: str, arguments: dict[str, Any], timeout: float = CALL_TIMEOUT) -> dict[str, Any]:
        result = self.rpc("tools/call", {"name": name, "arguments": arguments}, timeout=timeout)
        if result.get("isError"):
            raise McpError(text_of(result)[:400] or f"{name} failed.")
        return result

    def close(self) -> None:
        self.transport.close()


def text_of(result: dict[str, Any]) -> str:
    return "\n".join(str(block.get("text") or "") for block in result.get("content") or [] if block.get("type") == "text").strip()


# ---------------------------------------------------------------- what each tool can do
GENERATE_WORDS = re.compile(r"generat|create|make|render|text[ _-]?to|txt2|synthes|imagine|draw", re.I)
SKIP_WORDS = re.compile(r"batch|list|cost|estimate|price|quote|status|wait|cancel|delete|remove|upscale|describe|search|"
                        r"analy|inspect|get_|_get|upload|import|publish|share|preference|account|balance|folder|project|voice|"
                        r"audio|music|speech|sound|sfx|lip|transcri|caption", re.I)
PROMPT_FIELDS = ("prompt", "text", "description", "positive_prompt", "input", "query", "instruction", "instructions")
MODEL_FIELDS = ("model", "model_id", "modelId", "model_name", "modelName", "engine")
ASPECT_FIELDS = ("aspect_ratio", "aspectRatio", "ratio", "aspect")
REFERENCE_FIELDS = ("image_urls", "reference_images", "reference_image_urls", "images", "image_url", "image", "input_image",
                    "reference_image", "init_image", "start_image", "first_frame")
MODEL_LIST = re.compile(r"(list|explore|get|search)[ _-]?models?|models?[ _-]?(list|explore|catalog)", re.I)
POLL_TOOL = re.compile(r"wait|get[ _-]?job|job[ _-]?(status|get)|get[ _-]?status|status|creation[ _-]?get|get[ _-]?(generation|creation|result|task)", re.I)


def properties(tool: dict[str, Any]) -> dict[str, Any]:
    return (tool.get("inputSchema") or {}).get("properties") or {}


def first_field(tool: dict[str, Any], names: tuple[str, ...]) -> str | None:
    props = properties(tool)
    return next((name for name in names if name in props), None)


def classify(tool: dict[str, Any]) -> str | None:
    """Return 'image', 'video' or '3d' when the tool looks like a generator, else None."""
    name = str(tool.get("name") or "")
    text = f"{name} {tool.get('title') or ''} {(tool.get('description') or '')[:400]}"
    if SKIP_WORDS.search(name) or not first_field(tool, PROMPT_FIELDS):
        return None
    if not GENERATE_WORDS.search(text):
        return None
    lowered = f"{name} {(tool.get('description') or '')[:200]}".lower()
    if re.search(r"\b3d\b|_3d|3d_|mesh|glb|gltf", lowered):
        return "3d"
    if re.search(r"video|animat|clip|movie|motion", lowered):
        return "video"
    if re.search(r"image|picture|photo|img|illustrat|art|poster", lowered):
        return "image"
    return None


def models_from_schema(tool: dict[str, Any]) -> list[dict[str, str]]:
    field = first_field(tool, MODEL_FIELDS)
    if not field:
        return []
    spec = properties(tool)[field]
    values = spec.get("enum") or [option.get("const") for option in spec.get("oneOf") or [] if isinstance(option, dict)]
    return [{"id": str(value), "label": str(value)} for value in values if value][:80]


def models_from_listing(result: dict[str, Any], kind: str) -> list[dict[str, str]]:
    """Pull model ids out of whatever a server's 'list models' tool returned."""
    data: Any = result.get("structuredContent")
    if data is None:
        for block in result.get("content") or []:
            if block.get("type") == "text":
                try:
                    data = json.loads(block.get("text") or "")
                    break
                except json.JSONDecodeError:
                    continue
    found: list[dict[str, str]] = []

    def walk(item: Any) -> None:
        if len(found) >= 120:
            return
        if isinstance(item, dict):
            identifier = next((item.get(key) for key in ("id", "model", "model_id", "modelId", "slug", "key") if isinstance(item.get(key), str)), None)
            label = next((item.get(key) for key in ("name", "label", "title", "display_name") if isinstance(item.get(key), str)), None)
            blob = json.dumps(item).lower()
            if identifier and (label or len(item) > 1):
                relevant = kind in blob or ("3d" in blob if kind == "3d" else False) or not any(k in blob for k in KINDS if k != kind)
                if relevant:
                    found.append({"id": identifier, "label": label or identifier})
                    return
            for child in item.values():
                walk(child)
        elif isinstance(item, list):
            for child in item:
                walk(child)

    walk(data)
    unique = {item["id"]: item for item in found}
    return list(unique.values())


def build_arguments(tool: dict[str, Any], prompt: str, model: str, aspect: str, references: list[str]) -> dict[str, Any]:
    props = properties(tool)
    required = set((tool.get("inputSchema") or {}).get("required") or [])
    arguments: dict[str, Any] = {first_field(tool, PROMPT_FIELDS) or "prompt": prompt}
    model_field = first_field(tool, MODEL_FIELDS)
    if model_field and model and model != "default":
        arguments[model_field] = model
    aspect_field = first_field(tool, ASPECT_FIELDS)
    if aspect_field and aspect:
        allowed = props[aspect_field].get("enum")
        if not allowed or aspect in allowed:
            arguments[aspect_field] = aspect
    reference_field = first_field(tool, REFERENCE_FIELDS)
    if reference_field and references:
        arguments[reference_field] = references if props[reference_field].get("type") == "array" else references[0]
    for name in required - set(arguments):
        spec = props.get(name) or {}
        if "default" in spec:
            arguments[name] = spec["default"]
        elif spec.get("enum"):
            arguments[name] = spec["enum"][0]
    return arguments


MEDIA_EXT = {"image": (".png", ".jpg", ".jpeg", ".webp", ".gif"), "video": (".mp4", ".webm", ".mov"), "3d": (".glb", ".gltf")}
URL_PATTERN = re.compile(r"https://[^\s\"'<>)\]]+")
JOB_KEYS = ("job_id", "jobId", "generation_id", "generationId", "task_id", "taskId", "creation_id", "creationId", "request_id", "id")
FAILED = re.compile(r"\b(failed|error|cancel+ed|rejected|nsfw)\b", re.I)


def extract_media(result: dict[str, Any], kind: str) -> tuple[bytes, str] | str | None:
    """Inline bytes (data, mime), a URL to download, or None."""
    for block in result.get("content") or []:
        if block.get("type") == "image" and kind == "image" and block.get("data"):
            return base64.b64decode(block["data"]), str(block.get("mimeType") or "image/png")
        resource = block.get("resource") or {}
        if resource.get("blob") and str(resource.get("mimeType") or "").startswith(("image/" if kind == "image" else "video/" if kind == "video" else "model/")):
            return base64.b64decode(resource["blob"]), str(resource["mimeType"])
    urls: list[str] = []
    for block in result.get("content") or []:
        for key in ("uri", "url"):
            if str(block.get(key) or "").startswith("https://"):
                urls.append(block[key])
        if (block.get("resource") or {}).get("uri", "").startswith("https://"):
            urls.append(block["resource"]["uri"])
        urls += URL_PATTERN.findall(str(block.get("text") or ""))
    urls += URL_PATTERN.findall(json.dumps(result.get("structuredContent") or {}))
    urls = [url.rstrip(".,;") for url in urls]
    preferred = [url for url in urls if urllib.parse.urlparse(url).path.lower().endswith(MEDIA_EXT[kind])]
    return (preferred or [None])[0]


def find_job_id(result: dict[str, Any]) -> str | None:
    data: Any = result.get("structuredContent")
    if data is None:
        try:
            data = json.loads(text_of(result))
        except json.JSONDecodeError:
            match = re.search(r"\b(?:job|generation|task|creation|request)[ _-]?id\W{1,4}([A-Za-z0-9_-]{6,80})", text_of(result), re.I)
            return match.group(1) if match else None

    def walk(item: Any) -> str | None:
        if isinstance(item, dict):
            for key in JOB_KEYS:
                if isinstance(item.get(key), (str, int)) and str(item[key]):
                    return str(item[key])
            for child in item.values():
                found = walk(child)
                if found:
                    return found
        elif isinstance(item, list):
            for child in item:
                found = walk(child)
                if found:
                    return found
        return None

    return walk(data)


def poll_tool(tools: list[dict[str, Any]]) -> tuple[dict[str, Any], str] | None:
    """The server's own 'wait/get job' tool and the name of its id argument."""
    ranked = sorted((tool for tool in tools if POLL_TOOL.search(str(tool.get("name") or ""))),
                    key=lambda tool: 0 if re.search("wait", tool["name"], re.I) else 1)
    for tool in ranked:
        props = properties(tool)
        field = next((name for name in JOB_KEYS + ("ids", "job_ids", "media_id") if name in props), None)
        if field:
            return tool, field
    return None


def generate(session: McpSession, tool_name: str, kind: str, prompt: str, model: str, aspect: str,
             references: list[str]) -> tuple[bytes, str] | str:
    tool = next((item for item in session.tools if item.get("name") == tool_name), None)
    if not tool:
        raise McpError(f"The MCP server no longer offers {tool_name}. Refresh it in Settings.")
    result = session.call(tool_name, build_arguments(tool, prompt, model, aspect, references))
    media = extract_media(result, kind)
    if media:
        return media
    job = find_job_id(result)
    poller = poll_tool(session.tools)
    if not job or not poller:
        raise McpError("The MCP tool finished but returned no media. " + text_of(result)[:200])
    tool, field = poller
    deadline = time.time() + POLL_LIMIT
    while time.time() < deadline:
        value: Any = [job] if properties(tool)[field].get("type") == "array" else job
        status = session.call(tool["name"], {field: value}, timeout=CALL_TIMEOUT)
        media = extract_media(status, kind)
        if media:
            return media
        text = text_of(status)
        if FAILED.search(text) and not re.search(r"\b(pending|running|queued|processing|in[_ ]progress)\b", text, re.I):
            raise McpError(text[:300])
        time.sleep(POLL_SECONDS)
    raise McpError("The MCP job is taking too long. It may still finish in the service's own app.")


# ---------------------------------------------------------------- OAuth (MCP authorization spec)
def _json(url: str, data: bytes | None = None, headers: dict[str, str] | None = None, timeout: float = 20) -> Any:
    request = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT, "Accept": "application/json", **(headers or {})})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def _first_json(urls: list[str]) -> dict[str, Any]:
    for url in urls:
        try:
            value = _json(url)
            if isinstance(value, dict):
                return value
        except (urllib.error.URLError, json.JSONDecodeError, TimeoutError, ValueError):
            continue
    return {}


def discover_oauth(server_url: str, www_authenticate: str) -> dict[str, Any]:
    parts = urllib.parse.urlparse(server_url)
    origin = f"{parts.scheme}://{parts.netloc}"
    match = re.search(r'resource_metadata="([^"]+)"', www_authenticate or "")
    resource = _first_json(([match.group(1)] if match else []) + [
        f"{origin}/.well-known/oauth-protected-resource{parts.path.rstrip('/')}", f"{origin}/.well-known/oauth-protected-resource"])
    issuer = (resource.get("authorization_servers") or [origin])[0].rstrip("/")
    issuer_parts = urllib.parse.urlparse(issuer)
    issuer_origin, issuer_path = f"{issuer_parts.scheme}://{issuer_parts.netloc}", issuer_parts.path.rstrip("/")
    metadata = _first_json([f"{issuer_origin}/.well-known/oauth-authorization-server{issuer_path}",
                            f"{issuer_origin}/.well-known/openid-configuration{issuer_path}",
                            f"{issuer}/.well-known/openid-configuration", f"{issuer_origin}/.well-known/oauth-authorization-server"])
    if not metadata.get("authorization_endpoint") or not metadata.get("token_endpoint"):
        raise McpError("This MCP server asks you to sign in but doesn't publish how. Paste an access token instead.")
    return {"resource": resource.get("resource") or server_url, "scopes": resource.get("scopes_supported") or metadata.get("scopes_supported") or [],
            "authorization_endpoint": metadata["authorization_endpoint"], "token_endpoint": metadata["token_endpoint"],
            "registration_endpoint": metadata.get("registration_endpoint")}


def start_oauth(server_url: str, www_authenticate: str, redirect_uri: str, saved: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Return (authorize URL, pending state to keep until the callback)."""
    oauth = discover_oauth(server_url, www_authenticate)
    client = saved.get("client") if saved.get("client", {}).get("redirect_uri") == redirect_uri else None
    if not client:
        if not oauth.get("registration_endpoint"):
            raise McpError("This MCP server needs a pre-registered app. Paste an access token instead.")
        registration = _json(oauth["registration_endpoint"], json.dumps({
            "client_name": "AI Canvas", "redirect_uris": [redirect_uri], "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"], "token_endpoint_auth_method": "none"}).encode(), {"Content-Type": "application/json"})
        client = {"client_id": registration["client_id"], "client_secret": registration.get("client_secret"), "redirect_uri": redirect_uri}
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(24)
    query = {"response_type": "code", "client_id": client["client_id"], "redirect_uri": redirect_uri, "state": state,
             "code_challenge": challenge, "code_challenge_method": "S256", "resource": oauth["resource"]}
    if oauth["scopes"]:
        query["scope"] = " ".join(oauth["scopes"])
    separator = "&" if "?" in oauth["authorization_endpoint"] else "?"
    return oauth["authorization_endpoint"] + separator + urllib.parse.urlencode(query), {
        "state": state, "verifier": verifier, "client": client, "oauth": oauth, "created": time.time()}


def _token_request(oauth: dict[str, Any], client: dict[str, Any], fields: dict[str, str]) -> dict[str, Any]:
    form = {**fields, "client_id": client["client_id"], "resource": oauth["resource"]}
    if client.get("client_secret"):
        form["client_secret"] = client["client_secret"]
    try:
        token = _json(oauth["token_endpoint"], urllib.parse.urlencode(form).encode(), {"Content-Type": "application/x-www-form-urlencoded"})
    except urllib.error.HTTPError as error:
        raise McpError(f"Sign-in failed: {error.read().decode('utf-8', 'replace')[:200]}") from error
    if not token.get("access_token"):
        raise McpError("Sign-in returned no access token.")
    return {"access_token": token["access_token"], "refresh_token": token.get("refresh_token"),
            "expires_at": time.time() + float(token.get("expires_in") or 3600) - 60}


def finish_oauth(pending: dict[str, Any], code: str) -> dict[str, Any]:
    tokens = _token_request(pending["oauth"], pending["client"], {
        "grant_type": "authorization_code", "code": code, "redirect_uri": pending["client"]["redirect_uri"], "code_verifier": pending["verifier"]})
    return {"client": pending["client"], "oauth": pending["oauth"], **tokens}


def refresh_oauth(saved: dict[str, Any]) -> dict[str, Any] | None:
    if not saved.get("refresh_token") or not saved.get("oauth"):
        return None
    tokens = _token_request(saved["oauth"], saved["client"], {"grant_type": "refresh_token", "refresh_token": saved["refresh_token"]})
    return {**saved, **{key: value for key, value in tokens.items() if value}}


# ---------------------------------------------------------------- all connected servers
def slug(name: str) -> str:
    return "mcp-" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32] or secrets.token_hex(3))


def split_command(command: str) -> list[str]:
    try:
        return [part.strip('"') for part in shlex.split(command.strip(), posix=sys.platform != "win32")]
    except ValueError:
        return []


class McpManager:
    """Keeps connections open, the tool lists cached, and secrets in the credential store."""

    def __init__(self, load_configs: Callable[[], list[dict[str, Any]]], save_configs: Callable[[list[dict[str, Any]]], None],
                 get_secret: Callable[[str], str | None], set_secret: Callable[[str, str], None], delete_secret: Callable[[str], None]) -> None:
        self.load_configs, self.save_configs = load_configs, save_configs
        self.get_secret, self.set_secret, self.delete_secret = get_secret, set_secret, delete_secret
        self.sessions: dict[str, McpSession] = {}
        self.errors: dict[str, str] = {}
        self.auth_hints: dict[str, str] = {}
        self.pending: dict[str, dict[str, Any]] = {}
        self.models: dict[str, list[dict[str, str]]] = {}
        self.lock = threading.RLock()

    # -- config
    def configs(self) -> list[dict[str, Any]]:
        return [config for config in self.load_configs() if SERVER_ID.match(str(config.get("id") or ""))]

    def config(self, server_id: str) -> dict[str, Any]:
        found = next((config for config in self.configs() if config["id"] == server_id), None)
        if not found:
            raise McpError("That MCP connection no longer exists.")
        return found

    def secret(self, server_id: str) -> dict[str, Any]:
        try:
            return json.loads(self.get_secret(f"mcp:{server_id}") or "{}")
        except json.JSONDecodeError:
            return {}

    def add(self, name: str, url: str = "", command: str = "", token: str = "") -> dict[str, Any]:
        name = name.strip()[:60] or (urllib.parse.urlparse(url).netloc if url else split_command(command)[:1] or ["MCP"])[0]
        url, command = url.strip(), command.strip()
        if url and not re.match(r"^https://[^\s]+$|^http://(localhost|127\.0\.0\.1)(:\d+)?/[^\s]*$", url):
            raise ValueError("Use an https:// MCP address (or http://localhost for a local server).")
        if not url and not split_command(command):
            raise ValueError("Paste the MCP server's address, or the command that starts it.")
        configs = self.configs()
        server_id = slug(name)
        while any(config["id"] == server_id for config in configs):
            server_id = f"{server_id[:36]}-{secrets.token_hex(2)}"
        config = {"id": server_id, "name": name, "url": url, "command": command if not url else "", "enabled": True, "kinds": {}}
        self.save_configs(configs + [config])
        if token.strip():
            self.set_secret(f"mcp:{server_id}", json.dumps({"access_token": token.strip()}))
        return config

    def remove(self, server_id: str) -> None:
        with self.lock:
            session = self.sessions.pop(server_id, None)
            if session:
                session.close()
        self.save_configs([config for config in self.configs() if config["id"] != server_id])
        try:
            self.delete_secret(f"mcp:{server_id}")
        except Exception:  # noqa: BLE001 - nothing saved is fine
            pass

    def set_kind(self, server_id: str, tool: str, kind: str | None) -> None:
        configs = self.configs()
        for config in configs:
            if config["id"] == server_id:
                config.setdefault("kinds", {})[tool] = kind if kind in KINDS else "none"
        self.save_configs(configs)
        self.models.pop(server_id, None)

    # -- connection
    def token(self, server_id: str) -> str:
        saved = self.secret(server_id)
        if saved.get("expires_at") and saved["expires_at"] < time.time():
            refreshed = refresh_oauth(saved)
            if refreshed:
                self.set_secret(f"mcp:{server_id}", json.dumps(refreshed))
                saved = refreshed
        return str(saved.get("access_token") or "")

    def session(self, server_id: str, reconnect: bool = False) -> McpSession:
        with self.lock:
            if not reconnect and server_id in self.sessions:
                return self.sessions[server_id]
            old = self.sessions.pop(server_id, None)
            if old:
                old.close()
            config = self.config(server_id)
            transport = HttpTransport(config["url"], lambda: self.token(server_id)) if config.get("url") \
                else StdioTransport(split_command(config["command"]))
            session = McpSession(transport)
            try:
                session.start()
            except AuthRequired as error:
                transport.close()
                self.auth_hints[server_id] = error.www_authenticate
                self.errors[server_id] = "Sign in to use this connection."
                raise
            except Exception as error:
                transport.close()
                self.errors[server_id] = str(error)[:300]
                raise
            self.sessions[server_id] = session
            self.errors.pop(server_id, None)
            self.models.pop(server_id, None)
            return session

    def begin_sign_in(self, server_id: str, redirect_uri: str) -> str:
        config = self.config(server_id)
        if not config.get("url"):
            raise McpError("Local MCP commands don't need a sign-in.")
        url, pending = start_oauth(config["url"], self.auth_hints.get(server_id, ""), redirect_uri, self.secret(server_id))
        pending["server_id"] = server_id
        self.pending = {state: item for state, item in self.pending.items() if time.time() - item["created"] < 900}
        self.pending[pending["state"]] = pending
        return url

    def complete_sign_in(self, state: str, code: str) -> str:
        pending = self.pending.pop(state, None)
        if not pending:
            raise McpError("This sign-in link expired. Start again from Settings.")
        self.set_secret(f"mcp:{pending['server_id']}", json.dumps(finish_oauth(pending, code)))
        self.session(pending["server_id"], reconnect=True)
        return pending["server_id"]

    # -- what it offers
    def generators(self, server_id: str) -> list[dict[str, Any]]:
        session = self.sessions.get(server_id)
        if not session:
            return []
        overrides = self.config(server_id).get("kinds") or {}
        found = []
        for tool in session.tools:
            kind = overrides.get(tool["name"]) or classify(tool)
            if kind in KINDS:
                found.append({"tool": tool["name"], "kind": kind, "title": tool.get("title") or tool["name"],
                              "references": bool(first_field(tool, REFERENCE_FIELDS))})
        return found

    def model_entries(self, server_id: str) -> list[dict[str, Any]]:
        with self.lock:
            if server_id in self.models:
                return self.models[server_id]
        session = self.sessions.get(server_id)
        config = self.config(server_id)
        if not session:
            return []
        lister = next((tool for tool in session.tools if MODEL_LIST.search(str(tool.get("name") or ""))), None)
        entries: list[dict[str, Any]] = []
        for generator in self.generators(server_id):
            tool = next(item for item in session.tools if item["name"] == generator["tool"])
            models = models_from_schema(tool)
            if not models and lister and first_field(tool, MODEL_FIELDS):
                for arguments in ({"type": generator["kind"]}, {"kind": generator["kind"]}, {"media_type": generator["kind"]}, {}):
                    try:
                        models = models_from_listing(session.call(lister["name"], arguments, timeout=30), generator["kind"])
                    except (McpError, AuthRequired):
                        continue
                    if models:
                        break
            for model in models or [{"id": "default", "label": generator["title"]}]:
                entries.append({"id": f"{server_id}:{generator['tool']}:{model['id']}", "label": model["label"], "provider": server_id,
                                "kind": generator["kind"], "model": model["id"], "tool": generator["tool"], "source": "mcp",
                                "group": config["name"], "note": f"via MCP · {config['name']}", "supportsReference": generator["references"]})
        with self.lock:
            self.models[server_id] = entries
        return entries

    def status(self) -> list[dict[str, Any]]:
        listing = []
        for config in self.configs():
            server_id = config["id"]
            session = self.sessions.get(server_id)
            listing.append({**{key: config.get(key) for key in ("id", "name", "url", "command", "enabled", "kinds")},
                            "connected": bool(session), "error": self.errors.get(server_id, ""),
                            "needsSignIn": self.errors.get(server_id) == "Sign in to use this connection.",
                            "server": (session.info.get("name") if session else "") or "",
                            "tools": [{"name": tool["name"], "title": tool.get("title") or "", "kind": (config.get("kinds") or {}).get(tool["name"]) or classify(tool) or "none"}
                                      for tool in (session.tools if session else [])],
                            "generators": self.generators(server_id)})
        return listing

    def connect_all(self) -> None:
        for config in self.configs():
            if config.get("enabled") and config["id"] not in self.sessions:
                try:
                    self.session(config["id"])
                except Exception:  # noqa: BLE001 - shown in Settings
                    continue

    def run(self, server_id: str, tool: str, kind: str, prompt: str, model: str, aspect: str, references: list[str]) -> tuple[bytes, str] | str:
        try:
            return generate(self.session(server_id), tool, kind, prompt, model, aspect, references)
        except McpError as error:
            if "session expired" in str(error) or "stopped" in str(error):
                return generate(self.session(server_id, reconnect=True), tool, kind, prompt, model, aspect, references)
            raise

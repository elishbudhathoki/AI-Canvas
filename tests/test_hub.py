"""AI Hub: routing, the VidLab adapter, 3D output, the unified endpoint, the agent bridge and MCP."""

import base64
import json
import struct
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import hub  # noqa: E402
import mcp_server  # noqa: E402
import server  # noqa: E402

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==")
REFERENCE = {"name": "reference", "imageDataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()}


class RoutingTests(unittest.TestCase):
    def test_detects_keys_by_prefix(self):
        self.assertEqual(hub.detect_connection("vidlab_sk_abc123456"), "vidlab")
        self.assertEqual(hub.detect_connection("sk-ant-api03-xyz"), "anthropic")
        self.assertEqual(hub.detect_connection("sk-or-v1-xyz"), "openrouter")
        self.assertEqual(hub.detect_connection("sk-proj-xyz"), "openai")
        self.assertEqual(hub.detect_connection("AIzaSyXYZ"), "gemini")
        self.assertIsNone(hub.detect_connection("mystery-key"))

    def test_auto_prefers_the_universal_key(self):
        entry = hub.resolve_model("image", "auto", {"vidlab", "openai", "huggingface"}, False)
        self.assertEqual(entry["provider"], "vidlab")
        video = hub.resolve_model("video", "auto", {"huggingface"}, False)
        self.assertEqual(video["provider"], "huggingface")

    def test_3d_needs_a_reference_and_a_3d_connection(self):
        with self.assertRaises(hub.NeedsConnection):
            hub.resolve_model("3d", "auto", {"vidlab"}, True)
        with self.assertRaises(hub.NeedsConnection):
            hub.resolve_model("3d", "auto", {"fal"}, False)
        self.assertEqual(hub.resolve_model("3d", "auto", {"fal"}, True)["id"], "fal:trellis")

    def test_locked_model_asks_for_its_key(self):
        with self.assertRaisesRegex(hub.NeedsConnection, "VidLab"):
            hub.resolve_model("video", "vidlab:veo-3.1", {"huggingface"}, False)

    def test_any_provider_model_id_is_accepted(self):
        entry = hub.resolve_model("video", "vidlab:brand-new-model-9", {"vidlab"}, False)
        self.assertEqual((entry["provider"], entry["model"]), ("vidlab", "brand-new-model-9"))

    def test_missing_connection_is_not_confused_with_os_errors(self):
        self.assertFalse(issubclass(hub.NeedsConnection, OSError))


class MediaTests(unittest.TestCase):
    def test_mock_glb_is_a_valid_binary_gltf(self):
        raw = hub.mock_glb()
        magic, version, length = struct.unpack("<4sII", raw[:12])
        self.assertEqual((magic, version, length), (b"glTF", 2, len(raw)))
        json_length, chunk_type = struct.unpack("<I4s", raw[12:20])
        self.assertEqual(chunk_type, b"JSON")
        gltf = json.loads(raw[20:20 + json_length])
        self.assertEqual(gltf["asset"]["version"], "2.0")
        self.assertTrue(hub.is_glb(raw))

    def test_output_url_prefers_the_requested_kind(self):
        result = {"thumbnail": {"url": "https://cdn.example/preview.png"}, "model_mesh": {"url": "https://cdn.example/mesh.glb"}}
        self.assertEqual(hub.find_output_url(result, "3d"), "https://cdn.example/mesh.glb")
        self.assertEqual(hub.find_output_url({"video": {"url": "https://cdn.example/a.mp4"}}, "video"), "https://cdn.example/a.mp4")


class VidLabAdapterTests(unittest.TestCase):
    def test_submits_polls_and_returns_output_url(self):
        calls = []
        responses = [
            {"data": {"id": "gen_abc123", "status": "queued"}},
            {"data": {"id": "gen_abc123", "status": "running"}},
            {"data": {"id": "gen_abc123", "status": "succeeded", "outputs": [{"url": "https://files.vidlab.ai/out.mp4"}]}},
        ]

        def fake_open(request, timeout=60):
            calls.append(request)
            return responses[len(calls) - 1]

        with patch.object(hub, "_open_json", side_effect=fake_open), \
                patch.object(hub, "vidlab_model_params", return_value={"prompt": {}, "images": {}, "duration": {}}):
            url = hub.run_vidlab("vidlab_sk_test", "seedance-2.5", "slow push-in", [REFERENCE["imageDataUrl"]],
                                 {"aspectRatio": "9:16", "duration": 5})
        self.assertEqual(url, "https://files.vidlab.ai/out.mp4")
        submit = calls[0]
        self.assertEqual(submit.full_url, "https://vidlab.ai/v1/generations")
        self.assertEqual(submit.get_header("Authorization"), "Bearer vidlab_sk_test")
        self.assertTrue(submit.get_header("Idempotency-key").startswith("aicanvas-"))
        body = json.loads(submit.data)
        # aspect_ratio is dropped because this model's params do not list it (VidLab rejects unknown fields).
        self.assertEqual(body, {"model": "seedance-2.5", "input": {"prompt": "slow push-in", "images": [REFERENCE["imageDataUrl"]], "duration": 5}})
        self.assertIn("/v1/generations/gen_abc123?wait=60", calls[1].full_url)

    def test_failed_generation_reports_reason(self):
        responses = [{"data": {"id": "gen_x1y2", "status": "queued"}},
                     {"data": {"id": "gen_x1y2", "status": "failed", "error": {"message": "content policy"}}}]
        with patch.object(hub, "_open_json", side_effect=lambda request, timeout=60: responses.pop(0)), \
                patch.object(hub, "vidlab_model_params", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "content policy"):
                hub.run_vidlab("vidlab_sk_test", "gpt-image-2", "a sneaker", [], {})


class LiveModelListTests(unittest.TestCase):
    def setUp(self):
        hub._vidlab_cache.clear()

    def test_each_provider_lists_its_own_models(self):
        responses = {
            "anthropic": {"data": [{"id": "claude-haiku-5-5", "display_name": "Claude Haiku 5.5"}]},
            "gemini": {"models": [{"name": "models/gemini-4-flash", "displayName": "Gemini 4 Flash", "supportedGenerationMethods": ["generateContent"]},
                                  {"name": "models/gemini-embedding-2", "supportedGenerationMethods": ["embedContent"]},
                                  {"name": "models/gemini-2.5-flash-image", "supportedGenerationMethods": ["generateContent"]}]},
            "openrouter": {"data": [{"id": "x/vision", "name": "Vision", "architecture": {"input_modalities": ["text", "image"]}},
                                    {"id": "x/text-only", "architecture": {"input_modalities": ["text"]}}]},
            "openai": {"data": [{"id": "gpt-6", "created": 2}, {"id": "gpt-6-audio", "created": 3}, {"id": "text-embedding-4", "created": 1}]},
        }
        for provider, response in responses.items():
            with patch.object(hub, "_open_json", return_value=response):
                ids = [model["id"] for model in hub.live_text_models(provider, "key", "")]
            expected = {"anthropic": ["claude-haiku-5-5"], "gemini": ["gemini-4-flash"], "openrouter": ["x/vision"], "openai": ["gpt-6"]}[provider]
            self.assertEqual(ids, expected, provider)

    def test_failures_fall_back_and_are_retried(self):
        with patch.object(hub, "_open_json", side_effect=OSError("offline")):
            self.assertEqual(hub.live_text_models("anthropic", "key", ""), [])
        with patch.object(hub, "_open_json", return_value={"data": [{"id": "claude-opus-5-5"}]}):
            self.assertEqual([m["id"] for m in hub.live_text_models("anthropic", "key", "")], ["claude-opus-5-5"])

    def test_openai_image_models_replace_the_placeholder(self):
        with patch.object(hub, "_open_json", return_value={"data": [{"id": "gpt-image-3"}, {"id": "gpt-6"}]}):
            catalog = hub.full_catalog({"openai"}, include_live=True, keys={"openai": "key"})
        ids = [item["id"] for item in catalog if item["provider"] == "openai"]
        self.assertEqual(ids, ["openai:gpt-image-3"])

    def test_subscription_writer_offers_haiku(self):
        import claude_cli
        self.assertIn("haiku", [model["id"] for model in claude_cli.MODELS])


class GeminiImageTests(unittest.TestCase):
    def test_same_gemini_key_generates_images(self):
        captured = {}

        def fake_open(request, timeout=60):
            captured["url"] = request.full_url
            captured["key"] = request.get_header("X-goog-api-key")
            captured["body"] = json.loads(request.data)
            return {"candidates": [{"content": {"parts": [{"text": "here you go"},
                                                          {"inlineData": {"mimeType": "image/png", "data": base64.b64encode(PNG).decode()}}]}}]}

        with patch.object(hub, "_open_json", side_effect=fake_open):
            raw, mime = hub.run_gemini_image("AIza-test", "gemini-2.5-flash-image", "a red chair", [REFERENCE["imageDataUrl"]], {"aspectRatio": "16:9"})
        self.assertEqual((raw, mime), (PNG, "image/png"))
        self.assertTrue(captured["url"].endswith("/models/gemini-2.5-flash-image:generateContent"))
        self.assertEqual(captured["key"], "AIza-test")
        parts = captured["body"]["contents"][0]["parts"]
        self.assertEqual(parts[0], {"text": "a red chair"})
        self.assertEqual(parts[1]["inline_data"]["mime_type"], "image/png")
        self.assertEqual(captured["body"]["generationConfig"]["imageConfig"], {"aspectRatio": "16:9"})

    def test_declined_or_text_only_answers_are_explained(self):
        with patch.object(hub, "_open_json", return_value={"promptFeedback": {"blockReason": "SAFETY"}}):
            with self.assertRaisesRegex(RuntimeError, "declined"):
                hub.run_gemini_image("k", "gemini-2.5-flash-image", "x", [], {})
        with patch.object(hub, "_open_json", return_value={"candidates": [{"content": {"parts": [{"text": "I can't draw that"}]}}]}):
            with self.assertRaisesRegex(RuntimeError, "I can't draw that"):
                hub.run_gemini_image("k", "gemini-2.5-flash-image", "x", [], {})

    def test_auto_uses_gemini_when_it_is_the_only_image_key(self):
        self.assertEqual(hub.resolve_model("image", "auto", {"gemini"}, False)["provider"], "gemini")
        self.assertEqual(hub.resolve_model("image", "auto", {"gemini", "vidlab"}, False)["provider"], "vidlab")


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        handler = partial(server.CanvasRequestHandler, directory=str(server.STATIC_DIR))
        self.httpd = server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = False
        self.httpd.credential_store = server.MemoryCredentialStore()
        self.httpd.project_repository = server.ProjectRepository(Path(self.temp.name))
        self.httpd.video_jobs = server.VideoJobManager(self.httpd.project_repository)
        self.httpd.agent_bridge = server.AgentBridge()
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"
        self.project = self.httpd.project_repository.create("Test")

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.temp.cleanup()

    def call(self, method, path, body=None):
        request = urllib.request.Request(self.base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_generate_without_a_key_asks_for_a_connection(self):
        status, result = self.call("POST", f"/api/projects/{self.project['id']}/generate", {"kind": "image", "prompt": "a red sneaker"})
        self.assertEqual(status, 428)
        self.assertTrue(result["needsConnection"])

    def test_mock_mode_saves_images_and_glb_models(self):
        self.httpd.mock_ai = True
        status, image = self.call("POST", f"/api/projects/{self.project['id']}/generate", {"kind": "image", "prompt": "a red sneaker", "aspectRatio": "16:9"})
        self.assertEqual(status, 201, image)
        self.assertEqual(image["media"]["kind"], "image")
        status, model = self.call("POST", f"/api/projects/{self.project['id']}/generate", {"kind": "3d", "references": [REFERENCE]})
        self.assertEqual(status, 201, model)
        repository = self.httpd.project_repository
        saved = repository.resolve_ref(repository.folder(self.project["id"]), model["media"]["sourceFile"])
        self.assertTrue(hub.is_glb(saved.read_bytes()))
        status, assets = self.call("GET", f"/api/projects/{self.project['id']}/assets")
        self.assertIn("model", {item["type"] for item in assets["assets"]})

    def test_hub_lists_connections_and_saves_keys(self):
        status, summary = self.call("GET", "/api/hub")
        self.assertEqual(status, 200)
        self.assertEqual(summary["connections"][0]["id"], "vidlab")
        self.assertIn("claude mcp add ai-canvas", summary["mcp"]["claudeCode"])
        self.httpd.mock_ai = True  # skip live key validation
        status, _ = self.call("POST", "/api/hub/vidlab/credential", {"apiKey": "vidlab_sk_test_1234"})
        self.assertEqual(status, 200)
        _, summary = self.call("GET", "/api/hub")
        self.assertTrue(next(c for c in summary["connections"] if c["id"] == "vidlab")["configured"])
        status, _ = self.call("POST", "/api/hub/vidlab/credential", {"apiKey": "has spaces in it"})
        self.assertEqual(status, 400)

    def test_stale_window_cannot_overwrite_newer_work(self):
        path = f"/api/projects/{self.project['id']}"
        status, first = self.call("PUT", path, {"snapshot": {"assets": [{"id": "a", "type": "image"}]}, "snapshotRevision": 100, "baseRevision": 0})
        self.assertEqual((status, first["revision"]), (200, 100))
        # A second window still based on revision 0 tries to save an empty canvas.
        status, conflict = self.call("PUT", path, {"snapshot": {"assets": []}, "snapshotRevision": 200, "baseRevision": 0})
        self.assertEqual(status, 409)
        self.assertEqual(conflict["revision"], 100)
        _, project = self.call("GET", path)
        self.assertEqual(len(project["snapshot"]["assets"]), 1)
        # The up-to-date window saves normally, and an explicit "keep mine" can force.
        status, _ = self.call("PUT", path, {"snapshot": {"assets": []}, "snapshotRevision": 300, "baseRevision": 100})
        self.assertEqual(status, 200)
        status, _ = self.call("PUT", path, {"snapshot": {"assets": [{"id": "b"}]}, "snapshotRevision": 400, "baseRevision": 1, "force": True})
        self.assertEqual(status, 200)
        history = list(Path(self.project["folder"]).joinpath(".history").glob("project-*.json"))
        self.assertGreaterEqual(len(history), 2)

    def test_agent_events_round_trip(self):
        status, _ = self.call("POST", "/api/agent/events", {"type": "set_prompt", "prompt": "hello"})
        self.assertEqual(status, 201)
        status, _ = self.call("POST", "/api/agent/events", {"type": "run_shell"})
        self.assertEqual(status, 400)
        _, events = self.call("GET", "/api/agent/events?after=0")
        self.assertEqual([event["type"] for event in events["events"]], ["set_prompt"])

    def test_brief_only_drafting_is_allowed(self):
        payload, error = server.validate_payload({"objective": "a moody perfume shot", "references": []})
        self.assertIsNone(error)
        _, error = server.validate_payload({"objective": "", "references": []})
        self.assertIsNotNone(error)


class DownloadErrorTests(unittest.TestCase):
    def test_raw_downloader_output_becomes_one_plain_sentence(self):
        raw = ("\x1b[0;31mERROR:\x1b[0m [Instagram] DcavQ-WNq04: Instagram sent an empty media response. "
               "Check if this post is accessible in your browser without being logged-in. Use --cookies-from-browser")
        message = server.friendly_download_error(raw)
        self.assertNotIn("\x1b", message)
        self.assertNotIn("cookies", message)
        self.assertTrue(message.startswith("Instagram only shares this video with signed-in viewers"))

    def test_unknown_errors_keep_only_the_first_clean_line(self):
        message = server.friendly_download_error("ERROR: [generic] something odd happened\nTraceback ...")
        self.assertEqual(message, "something odd happened")

    def test_finished_jobs_can_be_dismissed_but_active_ones_cannot(self):
        with tempfile.TemporaryDirectory() as folder:
            repository = server.ProjectRepository(Path(folder))
            project = repository.create("Jobs")
            manager = server.VideoJobManager(repository)
            manager.jobs = {
                "video-job-aa": {"id": "video-job-aa", "projectId": project["id"], "state": "failed", "error": "x"},
                "video-job-bb": {"id": "video-job-bb", "projectId": project["id"], "state": "downloading", "error": None},
            }
            manager.dismiss(project["id"], "video-job-aa")
            self.assertNotIn("video-job-aa", manager.jobs)
            with self.assertRaises(ValueError):
                manager.dismiss(project["id"], "video-job-bb")


class McpProtocolTests(unittest.TestCase):
    def test_initialize_and_list_tools(self):
        init = mcp_server.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
        self.assertEqual(init["result"]["protocolVersion"], "2025-06-18")
        tools = mcp_server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = {tool["name"] for tool in tools["result"]["tools"]}
        self.assertTrue({"canvas_overview", "view_references", "set_prompt", "generate"} <= names)
        self.assertIsNone(mcp_server.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.assertEqual(mcp_server.handle({"jsonrpc": "2.0", "id": 3, "method": "nope"})["error"]["code"], -32601)

    def test_tool_errors_are_reported_not_raised(self):
        with patch.object(mcp_server, "BASE", "http://127.0.0.1:9"):
            result = mcp_server.handle({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "canvas_overview", "arguments": {}}})
        self.assertTrue(result["result"]["isError"])
        self.assertIn("not running", result["result"]["content"][0]["text"])


if __name__ == "__main__":
    unittest.main()

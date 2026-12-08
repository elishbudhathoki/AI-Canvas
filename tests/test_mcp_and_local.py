"""MCP connections as generators, local AI apps as writers, and settings that sync to the server."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.request
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import local_cli  # noqa: E402
import mcp_client  # noqa: E402
import server  # noqa: E402

FAKE = Path(__file__).resolve().parent / "fake_mcp_server.py"
FAKE_COMMAND = f'"{sys.executable}" "{FAKE}"'


class ClassifyTests(unittest.TestCase):
    def tool(self, name, description="", props=("prompt",)):
        return {"name": name, "description": description, "inputSchema": {"properties": {p: {"type": "string"} for p in props}}}

    def test_generators_are_found_and_others_ignored(self):
        self.assertEqual(mcp_client.classify(self.tool("openart_generate_image")), "image")
        self.assertEqual(mcp_client.classify(self.tool("generate_video", "Make a video clip")), "video")
        self.assertEqual(mcp_client.classify(self.tool("generate_3d", "mesh from image")), "3d")
        self.assertIsNone(mcp_client.classify(self.tool("openart_generate_image_batch")))
        self.assertIsNone(mcp_client.classify(self.tool("estimate_image_cost")))
        self.assertIsNone(mcp_client.classify(self.tool("generate_image", props=("size",))))  # no prompt field

    def test_models_from_a_listing_tool(self):
        result = {"content": [{"type": "text", "text": json.dumps({"models": [
            {"id": "flux-pro", "name": "Flux Pro", "type": "image"}, {"id": "kling-3", "name": "Kling 3", "type": "video"}]})}]}
        self.assertEqual([m["id"] for m in mcp_client.models_from_listing(result, "image")], ["flux-pro"])


class FakeServerTests(unittest.TestCase):
    def setUp(self):
        self.configs = []
        self.secrets = {}
        self.manager = mcp_client.McpManager(lambda: self.configs, lambda value: setattr(self, "configs", value),
                                             self.secrets.get, self.secrets.__setitem__, lambda key: self.secrets.pop(key, None))
        self.config = self.manager.add("Fake studio", command=FAKE_COMMAND)
        self.addCleanup(lambda: [session.close() for session in self.manager.sessions.values()])

    def test_tools_become_models_and_generate(self):
        self.manager.session(self.config["id"])
        entries = self.manager.model_entries(self.config["id"])
        self.assertEqual(sorted(entry["model"] for entry in entries), ["best-v3", "default", "fast-v2"])
        raw, mime = self.manager.run(self.config["id"], "generate_image", "image", "a pear", "best-v3", "16:9", [])
        self.assertEqual(mime, "image/png")
        self.assertTrue(raw.startswith(b"\x89PNG"))

    def test_async_job_is_polled_with_the_servers_wait_tool(self):
        raw, mime = self.manager.run(self.config["id"], "create_poster", "image", "a poster", "default", "", [])
        self.assertTrue(raw.startswith(b"\x89PNG"))

    def test_user_can_turn_a_tool_off(self):
        self.manager.session(self.config["id"])
        self.manager.set_kind(self.config["id"], "create_poster", None)
        self.assertNotIn("create_poster", [g["tool"] for g in self.manager.generators(self.config["id"])])


class EndpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        handler = partial(server.CanvasRequestHandler, directory=str(server.STATIC_DIR))
        self.httpd = server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = True
        self.httpd.credential_store = server.MemoryCredentialStore()
        self.httpd.project_repository = server.ProjectRepository(Path(self.temp.name))
        self.httpd.video_jobs = server.VideoJobManager(self.httpd.project_repository)
        self.httpd.agent_bridge = server.AgentBridge()
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"
        self.project = self.httpd.project_repository.create("Test")

    def tearDown(self):
        manager = getattr(self.httpd, "mcp", None)
        if manager:
            for session in manager.sessions.values():
                session.close()
        self.httpd.shutdown()
        self.httpd.server_close()
        self.temp.cleanup()

    def call(self, path, body=None):
        request = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"}, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_mcp_connection_appears_in_catalog_and_generates(self):
        status, added = self.call("/api/mcp", {"name": "Fake studio", "command": FAKE_COMMAND})
        self.assertEqual(status, 201, added)
        server_id = added["id"]
        self.assertTrue(added["servers"][0]["connected"])
        _, hub = self.call("/api/hub")
        mine = [entry for entry in hub["catalog"] if entry["provider"] == server_id]
        self.assertTrue(mine and all(entry["available"] for entry in mine))
        status, result = self.call(f"/api/projects/{self.project['id']}/generate",
                                   {"kind": "image", "prompt": "a pear", "model": f"{server_id}:generate_image:fast-v2"})
        self.assertEqual(status, 201, result)
        self.assertEqual(result["providerName"], "Fake studio")
        self.assertEqual(self.call(f"/api/mcp/{server_id}/remove", {})[0], 200)
        self.assertEqual(self.call("/api/mcp")[1]["servers"], [])

    def test_ui_settings_sync_through_the_server(self):
        self.call("/api/preferences", {"ui": {"aiCanvasDefaultWriter": '"claude_cli"', "notOurs": "x", "aiCanvasKind": '"video"'}})
        self.call("/api/preferences", {"ui": {"aiCanvasKind": None}})
        ui = self.call("/api/preferences")[1]["preferences"]["ui"]
        self.assertEqual(ui, {"aiCanvasDefaultWriter": '"claude_cli"'})

    def test_local_apps_are_listed(self):
        apps = {app["id"]: app for app in self.call("/api/local-apps")[1]["apps"]}
        self.assertEqual(set(apps), {"claude_cli", "codex_cli", "gemini_cli", "local_cmd"})


class LocalAppTests(unittest.TestCase):
    def test_custom_command_reads_stdin_and_accepts_plain_text(self):
        command = f'"{sys.executable}" -c "import sys; sys.stdin.read(); print(\'a moody pear, candle light\')"'
        with patch.dict(os.environ, {"LOCALAPPDATA": tempfile.mkdtemp()}):
            result = local_cli.write_prompt("local_cmd", {"objective": "pear", "references": []}, "sys", {}, command)
        self.assertEqual(result["finalPrompt"], "a moody pear, candle light")

    def test_codex_uses_read_only_sandbox_images_and_resume(self):
        captured = {}

        def fake_run(command, **kwargs):
            captured["command"] = command
            events = [{"type": "thread.started", "thread_id": "th-12345678"},
                      {"type": "item.completed", "item": {"type": "agent_message", "text": '{"finalPrompt": "pear"}'}}]
            return subprocess.CompletedProcess(command, 0, stdout="\n".join(json.dumps(e) for e in events), stderr="")

        payload = {"objective": "pear", "sessionId": "th-12345678", "references": [
            {"filename": "Image 1", "instruction": "color only", "imageDataUrl": "data:image/png;base64,iVBORw0KGgo="}]}
        with patch.object(local_cli, "find", return_value=Path("codex")), patch.object(local_cli.subprocess, "run", side_effect=fake_run), \
                patch.dict(os.environ, {"LOCALAPPDATA": tempfile.mkdtemp()}):
            result = local_cli.write_prompt("codex_cli", payload, "sys", {})
        command = captured["command"]
        self.assertEqual(command[command.index("--sandbox") + 1], "read-only")
        self.assertIn("-i", command)
        self.assertEqual(command[command.index("resume") + 1], "th-12345678")
        self.assertEqual((result["finalPrompt"], result["responseId"]), ("pear", "th-12345678"))


class VideoReferenceAndSettingsTests(unittest.TestCase):
    def test_whole_video_goes_to_vidlab_video_field(self):
        sent = {}

        def fake_open(request, timeout=60):
            if request.get_method() == "POST":
                sent["body"] = json.loads(request.data)
                return {"data": {"id": "gen-1234", "status": "succeeded", "outputs": [{"url": "https://cdn.example/out.mp4"}]}}
            return {"data": {"status": "succeeded", "outputs": [{"url": "https://cdn.example/out.mp4"}]}}

        import hub
        with patch.object(hub, "_open_json", side_effect=fake_open), \
                patch.object(hub, "vidlab_model_params", return_value={"prompt": {}, "videos": {"max": 2}, "images": {}}):
            hub.run_vidlab("key", "seedance-2.5", "dance", [], {"videos": ["data:video/mp4;base64,AAA", "data:video/mp4;base64,BBB", "data:video/mp4;base64,CCC"]})
        self.assertEqual(sent["body"]["input"]["videos"], ["data:video/mp4;base64,AAA", "data:video/mp4;base64,BBB"])
        with patch.object(hub, "_open_json", side_effect=fake_open), \
                patch.object(hub, "vidlab_model_params", return_value={"prompt": {}, "images": {}}):
            with self.assertRaisesRegex(ValueError, "video in"):
                hub.run_vidlab("key", "image-only", "x", [], {"videos": ["data:video/mp4;base64,AAA"]})

    def test_vidlab_respects_image_max_and_singular_image_param(self):
        sent = {}

        def fake_open(request, timeout=60):
            if request.get_method() == "POST":
                sent["body"] = json.loads(request.data)
                return {"data": {"id": "gen-5678", "status": "succeeded", "outputs": [{"url": "https://cdn.example/out.mp4"}]}}
            return {"data": {"status": "succeeded", "outputs": [{"url": "https://cdn.example/out.mp4"}]}}

        import hub
        imgs = ["data:image/png;base64,I1", "data:image/png;base64,I2", "data:image/png;base64,I3", "data:image/png;base64,I4"]
        with patch.object(hub, "_open_json", side_effect=fake_open), \
                patch.object(hub, "vidlab_model_params", return_value={"prompt": {}, "images": {"max": 3}, "videos": {"max": 2}}):
            hub.run_vidlab("key", "seedance-2.5", "scene", imgs, {"videos": ["data:video/mp4;base64,V1"]})
        self.assertEqual(sent["body"]["input"]["images"], imgs[:3])
        self.assertEqual(sent["body"]["input"]["videos"], ["data:video/mp4;base64,V1"])

        with patch.object(hub, "_open_json", side_effect=fake_open), \
                patch.object(hub, "vidlab_model_params", return_value={"prompt": {}, "image": {}}):
            hub.run_vidlab("key", "single-img", "scene", imgs, {})
        self.assertEqual(sent["body"]["input"]["image"], "data:image/png;base64,I1")
        self.assertNotIn("images", sent["body"]["input"])

    def test_ui_settings_live_in_their_own_file_and_can_be_large(self):
        folder = Path(tempfile.mkdtemp())
        store = server.JsonCredentialStore(folder / "settings.json")
        big = "x" * 2_000_000
        store.set_preferences({"ui": {"aiCanvasTakes:p1": big, "aiCanvasWriterModels": '{"claude_cli":"haiku"}'}})
        self.assertTrue((folder / "ui-state.json").exists())
        self.assertNotIn("ui", json.loads((folder / "settings.json").read_text(encoding="utf-8")).get("preferences", {}))
        ui = store.get_preferences()["ui"]
        self.assertEqual(ui["aiCanvasWriterModels"], '{"claude_cli":"haiku"}')
        self.assertEqual(len(ui["aiCanvasTakes:p1"]), 2_000_000)


if __name__ == "__main__":
    unittest.main()

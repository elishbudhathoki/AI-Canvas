import json
import shutil
import subprocess
import sys
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

PROTOTYPE = Path(__file__).resolve().parents[1] / "prototype"
if str(PROTOTYPE) not in sys.path:
    sys.path.insert(0, str(PROTOTYPE))

import comfy_maps
import comfy_runner
import hub
import mcp_client
import server as canvas_server
import updater


class LoraSupportTests(unittest.TestCase):
    def test_list_loras_scans_install_dir_when_server_offline(self) -> None:
        tmp = Path(__file__).resolve().parent / "_tmp_lora_scan"
        try:
            loras_dir = tmp / "models" / "loras"
            (loras_dir / "flux").mkdir(parents=True, exist_ok=True)
            (loras_dir / "detail_v2.safetensors").write_bytes(b"0")
            (loras_dir / "flux" / "cinematic.pt").write_bytes(b"0")
            (loras_dir / "readme.txt").write_text("ignore", encoding="utf-8")

            found = comfy_runner.list_loras("", str(tmp))
            self.assertEqual(found, ["detail_v2.safetensors", "flux/cinematic.pt"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_inject_loras_chains_and_rewires_checkpoint_and_unet(self) -> None:
        ckpt_graph = {
            "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": "sdxl.safetensors"}},
            "6": {"class_type": "CLIPTextEncode", "inputs": {"text": "cat", "clip": ["4", 1]}},
            "3": {"class_type": "KSampler", "inputs": {"model": ["4", 0], "positive": ["6", 0]}},
        }
        res = comfy_maps.inject_loras(ckpt_graph, [
            {"name": "style.safetensors", "strength": 0.75},
            {"name": "lighting.safetensors", "strength": 1.1},
        ])
        self.assertIn("ai_lora_1", res)
        self.assertIn("ai_lora_2", res)
        self.assertEqual(res["ai_lora_1"]["class_type"], "LoraLoader")
        self.assertEqual(res["ai_lora_1"]["inputs"]["model"], ["4", 0])
        self.assertEqual(res["ai_lora_2"]["inputs"]["model"], ["ai_lora_1", 0])
        self.assertEqual(res["ai_lora_2"]["inputs"]["clip"], ["ai_lora_1", 1])
        self.assertEqual(res["3"]["inputs"]["model"], ["ai_lora_2", 0])
        self.assertEqual(res["6"]["inputs"]["clip"], ["ai_lora_2", 1])

        unet_graph = {
            "10": {"class_type": "UNETLoader", "inputs": {"unet_name": "flux.safetensors"}},
            "11": {"class_type": "KSampler", "inputs": {"model": ["10", 0]}},
        }
        res_u = comfy_maps.inject_loras(unet_graph, [{"name": "flux_realism.safetensors", "strength": 0.6}])
        self.assertEqual(res_u["ai_lora_1"]["class_type"], "LoraLoaderModelOnly")
        self.assertEqual(res_u["11"]["inputs"]["model"], ["ai_lora_1", 0])


class McpSnippetParserTests(unittest.TestCase):
    def test_parse_url_stdio_single_and_multi_mcp_servers_json(self) -> None:
        by_url = mcp_client.parse_mcp_input("https://mcp.example.com/sse", name="Example", token="tok")
        self.assertEqual(by_url, [{"name": "Example", "url": "https://mcp.example.com/sse", "command": "", "token": "tok", "env": {}}])

        by_cmd = mcp_client.parse_mcp_input("npx -y @foo/media-mcp")
        self.assertEqual(by_cmd[0]["command"], "npx -y @foo/media-mcp")
        self.assertEqual(by_cmd[0]["url"], "")

        snippet = json.dumps({
            "mcpServers": {
                "higgs": {"command": "npx", "args": ["-y", "@higgs/mcp"], "env": {"API_KEY": "secret123"}},
                "remote": {"url": "https://api.remote.dev/mcp", "headers": {"Authorization": "Bearer hdr-tok"}},
            }
        })
        multi = mcp_client.parse_mcp_input(snippet)
        self.assertEqual(len(multi), 2)
        self.assertEqual(multi[0]["name"], "higgs")
        self.assertIn("npx", multi[0]["command"])
        self.assertEqual(multi[0]["env"], {"API_KEY": "secret123"})
        self.assertEqual(multi[1]["name"], "remote")
        self.assertEqual(multi[1]["url"], "https://api.remote.dev/mcp")
        self.assertEqual(multi[1]["token"], "hdr-tok")


class UpdaterTests(unittest.TestCase):
    def test_parse_github_repo_and_compare_versions(self) -> None:
        self.assertEqual(updater.parse_github_repo("https://github.com/owner/repo.git"), ("owner", "repo"))
        self.assertEqual(updater.parse_github_repo("git@github.com:owner/repo.git"), ("owner", "repo"))
        self.assertIsNone(updater.parse_github_repo("https://gitlab.com/owner/repo.git"))

        self.assertTrue(updater.compare_versions("v1.0.0", "v1.1.0"))
        self.assertFalse(updater.compare_versions("v1.2.0", "v1.2.0"))
        self.assertFalse(updater.compare_versions("v1.2.0", "v1.1.9"))
        self.assertFalse(updater.compare_versions("v1-snapshot", "v1.0.0", local_sha="abc1234", remote_sha="abc1234"))
        self.assertTrue(updater.compare_versions("", "", local_sha="1111111", remote_sha="2222222"))

    def test_update_job_refuses_dirty_tracked_files(self) -> None:
        tmp = Path(__file__).resolve().parent / "_tmp_git_dirty"
        try:
            tmp.mkdir(parents=True, exist_ok=True)
            subprocess.run(["git", "init"], cwd=tmp, capture_output=True, check=True)
            subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=tmp, capture_output=True, check=True)
            subprocess.run(["git", "config", "user.name", "Tester"], cwd=tmp, capture_output=True, check=True)
            f = tmp / "tracked.txt"
            f.write_text("v1\n", encoding="utf-8")
            subprocess.run(["git", "add", "tracked.txt"], cwd=tmp, capture_output=True, check=True)
            subprocess.run(["git", "commit", "-m", "init"], cwd=tmp, capture_output=True, check=True)
            f.write_text("modified locally\n", encoding="utf-8")

            mgr = updater.UpdateJobManager()
            job = mgr.start(tmp)
            for _ in range(40):
                cur = mgr.get(job["id"])
                if cur and cur["status"] != "running":
                    break
                time.sleep(0.05)
            cur = mgr.get(job["id"])
            self.assertIsNotNone(cur)
            self.assertEqual(cur["status"], "error")
            self.assertIn("Local code edits", cur["error"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class ApiRoutesAndEndpointsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(__file__).resolve().parent / "_tmp_api_routes"
        self.tmp.mkdir(parents=True, exist_ok=True)
        (self.tmp / "comfy" / "models" / "loras").mkdir(parents=True, exist_ok=True)
        (self.tmp / "comfy" / "models" / "loras" / "film_grain.safetensors").write_bytes(b"0")
        handler = lambda *a, **kw: canvas_server.CanvasRequestHandler(*a, directory=str(PROTOTYPE), **kw)
        self.httpd = canvas_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = True  # type: ignore[attr-defined]
        self.httpd.allow_restart = False  # type: ignore[attr-defined]
        self.httpd.credential_store = canvas_server.MemoryCredentialStore()  # type: ignore[attr-defined]
        self.httpd.project_repository = canvas_server.ProjectRepository(self.tmp / "projects")  # type: ignore[attr-defined]
        self.httpd.video_jobs = canvas_server.VideoJobManager(self.httpd.project_repository)  # type: ignore[attr-defined]
        self.httpd.storage = canvas_server.StorageService(self.httpd.project_repository)  # type: ignore[attr-defined]
        self.httpd.agent_bridge = canvas_server.AgentBridge()  # type: ignore[attr-defined]
        self.httpd.comfy = canvas_server.comfy_runner.ComfyUIManager(self.tmp / "comfy_config.json")  # type: ignore[attr-defined]
        self.httpd.comfy._config["installDir"] = str(self.tmp / "comfy")  # type: ignore[attr-defined]
        self.port = self.httpd.server_port
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _req(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_loras_custom_apis_and_updater_endpoints(self) -> None:
        status, loras_data = self._req("GET", "/api/comfy/loras")
        self.assertEqual(status, 200)
        self.assertEqual(loras_data["loras"], ["film_grain.safetensors"])

        status, c_writer = self._req("POST", "/api/custom-apis", {
            "kind": "writer",
            "name": "Local Ollama",
            "apiBase": "http://127.0.0.1:11434/v1",
            "model": "llama3.2-vision",
        })
        self.assertEqual(status, 201)
        self.assertEqual(c_writer["customApis"][0]["name"], "Local Ollama")

        status, c_img = self._req("POST", "/api/custom-apis", {
            "kind": "image",
            "name": "Custom Flux Endpoint",
            "apiBase": "https://img.example.com/v1",
            "model": "flux-custom",
            "apiKey": "secret-custom-key",
        })
        self.assertEqual(status, 201)
        cid = c_img["id"]

        status, hub_data = self._req("GET", "/api/hub")
        self.assertEqual(status, 200)
        self.assertTrue(any(e.get("id") == f"customapi:{cid}" for e in hub_data["catalog"]))

        status, del_resp = self._req("DELETE", f"/api/custom-apis/{cid}")
        self.assertEqual(status, 200)
        self.assertFalse(any(item["id"] == cid for item in del_resp["customApis"]))

        fake_update = {
            "ok": True, "repo": "elishbudhathoki/Quick-AI-Workflow-Director",
            "currentVersion": "v1.0.0", "latestVersion": "v1.2.0", "updateAvailable": True, "canAutoUpdate": True,
        }
        with mock.patch.object(updater, "check_for_update", return_value=fake_update):
            status, upd = self._req("GET", "/api/system/update-check")
        self.assertEqual(status, 200)
        self.assertTrue(upd["updateAvailable"])
        self.assertEqual(upd["latestVersion"], "v1.2.0")

        status, restart_resp = self._req("POST", "/api/system/restart", {})
        self.assertEqual(status, 200)
        self.assertTrue(restart_resp["testMode"])

        status, refresh_resp = self._req("POST", "/api/hub/refresh", {})
        self.assertEqual(status, 200)
        self.assertIn("catalog", refresh_resp)


class LiveCatalogAndNodeTypingTests(unittest.TestCase):
    def tearDown(self) -> None:
        hub.clear_catalog_cache()

    def test_vidlab_live_models_derives_schema_limits_and_replaces_stale_entries(self) -> None:
        fake_raw = {
            "data": [
                {"id": "brand-new-text-only", "kind": "image", "name": "New Text Only", "params": {"prompt": {}}},
                {"id": "brand-new-single-ref", "kind": "image", "name": "Single Ref", "params": {"prompt": {}, "image": {"required": True}}},
                {"id": "brand-new-vid", "kind": "video", "name": "Brand New Vid", "params": {"prompt": {}, "images": {"max": 3}, "videos": {"max": 2}, "end_image": {}}},
            ]
        }
        with mock.patch.object(hub, "_open_json", return_value=fake_raw):
            hub.clear_catalog_cache()
            cat = hub.full_catalog({"vidlab"}, include_live=True, force_refresh=True)

        vidlab_ids = [m["id"] for m in cat if m["provider"] == "vidlab"]
        self.assertEqual(set(vidlab_ids), {"vidlab:brand-new-text-only", "vidlab:brand-new-single-ref", "vidlab:brand-new-vid"})
        by_id = {m["id"]: m for m in cat}

        self.assertEqual(by_id["vidlab:brand-new-text-only"]["maxImages"], 0)
        self.assertFalse(by_id["vidlab:brand-new-text-only"]["multiReference"])

        self.assertEqual(by_id["vidlab:brand-new-single-ref"]["maxImages"], 1)
        self.assertTrue(by_id["vidlab:brand-new-single-ref"]["requiresReference"])

        v = by_id["vidlab:brand-new-vid"]
        self.assertEqual(v["maxImages"], 3)
        self.assertEqual(v["maxVideos"], 2)
        self.assertTrue(v["acceptsVideo"])
        self.assertTrue(v["supportsEndImage"])

        with mock.patch.object(hub, "vidlab_model_params", return_value={"prompt": {}}):
            sent_inputs = hub.vidlab_input("brand-new-text-only", "hello", ["data:image/png;base64,AAA"], {})
        self.assertNotIn("images", sent_inputs)
        self.assertNotIn("image", sent_inputs)

    def test_nodes_css_scopes_pointer_events_none_to_standalone_prompt_and_note_nodes(self) -> None:
        css = (PROTOTYPE / "nodes.css").read_text(encoding="utf-8")
        self.assertIn(".node.node-prompt:not(.solo) textarea, .node.node-note:not(.solo) textarea { pointer-events: none; }", css)
        self.assertNotIn("\n.node-prompt:not(.solo) textarea", css)

    def test_mcp_schema_to_params_and_build_arguments(self) -> None:
        text_tool = {
            "name": "generate_image",
            "inputSchema": {"type": "object", "required": ["prompt"], "properties": {"prompt": {"type": "string"}}},
        }
        p0, c0 = mcp_client.schema_to_params(text_tool, "image")
        self.assertEqual(c0["maxImages"], 0)
        self.assertFalse(c0["multiReference"])

        rich_tool = {
            "name": "generate_video",
            "inputSchema": {
                "type": "object",
                "required": ["prompt"],
                "properties": {
                    "prompt": {"type": "string"},
                    "images": {"type": "array", "maxItems": 2},
                    "end_image": {"type": "string"},
                    "video_url": {"type": "string"},
                    "aspect_ratio": {"type": "string", "enum": ["16:9", "9:16"]},
                    "resolution": {"type": "string", "enum": ["720p", "1080p"]},
                    "duration": {"type": "integer", "enum": [5, 10]},
                    "seed": {"type": "integer"},
                    "negative_prompt": {"type": "string"},
                },
            },
        }
        p1, c1 = mcp_client.schema_to_params(rich_tool, "video")
        self.assertEqual(c1["maxImages"], 2)
        self.assertTrue(c1["multiReference"])
        self.assertEqual(c1["maxVideos"], 1)
        self.assertTrue(c1["acceptsVideo"])
        self.assertTrue(c1["supportsEndImage"])
        self.assertEqual(p1["resolution"]["values"], ["720p", "1080p"])

        args = mcp_client.build_arguments(
            rich_tool,
            "make video",
            "kling-v2",
            "16:9",
            ["img1", "img2", "img3"],
            options={"resolution": "1080p", "duration": 10, "seed": 42, "negativePrompt": "blur", "endImage": "end_img", "videos": ["vid1"]},
        )
        self.assertEqual(args["images"], ["img1", "img2"])
        self.assertEqual(args["end_image"], "end_img")
        self.assertEqual(args["video_url"], "vid1")
        self.assertEqual(args["resolution"], "1080p")
        self.assertEqual(args["duration"], 10)
        self.assertEqual(args["seed"], 42)
        self.assertEqual(args["negative_prompt"], "blur")

    def test_hub_live_providers_and_replicate_schema(self) -> None:
        fake_gemini = {
            "models": [
                {
                    "name": "models/gemini-2.5-flash-image-preview",
                    "displayName": "Gemini 2.5 Flash Image",
                    "supportedGenerationMethods": ["generateContent"],
                },
                {
                    "name": "models/gemini-1.5-pro",
                    "displayName": "Gemini 1.5 Pro",
                    "supportedGenerationMethods": ["generateContent"],
                },
            ]
        }
        fake_openai = {
            "data": [
                {"id": "dall-e-3", "created": 100},
                {"id": "gpt-image-1", "created": 200},
            ]
        }

        def fake_open(req, timeout=8):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "generativelanguage" in url:
                return fake_gemini
            if "api.openai.com" in url:
                return fake_openai
            return {}

        with mock.patch.object(hub, "_open_json", side_effect=fake_open):
            hub.clear_catalog_cache()
            cat = hub.full_catalog(
                {"gemini", "openai", "huggingface", "recraft", "fal"},
                include_live=True,
                keys={"gemini": "g-key", "openai": "o-key"},
                force_refresh=True,
            )

        by_id = {m["id"]: m for m in cat}
        self.assertIn("gemini:gemini-2.5-flash-image-preview", by_id)
        self.assertNotIn("gemini:gemini-1.5-pro", by_id)
        self.assertEqual(by_id["gemini:gemini-2.5-flash-image-preview"]["maxImages"], 14)
        self.assertEqual(by_id["openai:dall-e-3"]["maxImages"], 0)
        self.assertEqual(by_id["openai:gpt-image-1"]["maxImages"], 10)
        self.assertEqual(by_id["huggingface:flux"]["maxImages"], 1)
        self.assertEqual(by_id["recraft:v4"]["maxImages"], 5)
        self.assertTrue(by_id["fal:trellis"]["requiresReference"])

        fake_rep = {
            "latest_version": {
                "openapi_schema": {
                    "components": {
                        "schemas": {
                            "Input": {
                                "required": ["prompt"],
                                "properties": {
                                    "prompt": {"type": "string"},
                                    "image": {"type": "string"},
                                    "aspect_ratio": {"type": "string", "enum": ["1:1", "16:9"]},
                                    "seed": {"type": "integer"},
                                },
                            }
                        }
                    }
                }
            }
        }
        with mock.patch.object(hub, "_open_json", return_value=fake_rep):
            rep_schema = hub.replicate_model_schema("r8_key", "black-forest-labs/flux-1.1-pro")
        self.assertEqual(rep_schema["model"], "black-forest-labs/flux-1.1-pro")
        self.assertEqual(rep_schema["caps"]["imagesMax"], 1)
        self.assertIn("aspect_ratio", rep_schema["params"])


class LiveRefreshAndComfyCapTests(unittest.TestCase):
    def test_refresh_calls_mcp_refresh_and_comfy_derives_multi_ref_caps(self) -> None:
        tmp = Path(__file__).resolve().parent / "_tmp_refresh_caps"
        if tmp.exists():
            shutil.rmtree(tmp)
        tmp.mkdir(parents=True, exist_ok=True)
        handler = lambda *a, **kw: canvas_server.CanvasRequestHandler(*a, directory=str(PROTOTYPE), **kw)
        httpd = canvas_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        httpd.mock_ai = True  # type: ignore[attr-defined]
        httpd.allow_restart = False  # type: ignore[attr-defined]
        httpd.credential_store = canvas_server.MemoryCredentialStore()  # type: ignore[attr-defined]
        httpd.project_repository = canvas_server.ProjectRepository(tmp / "projects")  # type: ignore[attr-defined]
        httpd.video_jobs = canvas_server.VideoJobManager(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.storage = canvas_server.StorageService(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.agent_bridge = canvas_server.AgentBridge()  # type: ignore[attr-defined]
        httpd.comfy = canvas_server.comfy_runner.ComfyUIManager(tmp / "comfy_config.json")  # type: ignore[attr-defined]
        httpd.comfy.save_workflow({  # type: ignore[attr-defined]
            "id": "cw-a1b2c3d401",
            "name": "Dual Image Style Transfer",
            "kind": "image",
            "bindings": {"promptNodeId": "1", "imageNodeIds": ["2", "3"], "outputNodeId": "4"},
            "workflow": {
                "1": {"class_type": "CLIPTextEncode", "inputs": {"text": ""}},
                "2": {"class_type": "LoadImage", "inputs": {"image": "a.png"}},
                "3": {"class_type": "LoadImage", "inputs": {"image": "b.png"}},
                "4": {"class_type": "SaveImage", "inputs": {"images": ["1", 0]}},
            },
        })
        port = httpd.server_port
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            with mock.patch.object(mcp_client.McpManager, "refresh_all") as refresh_mock:
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/hub/refresh",
                    data=b"{}",
                    method="POST",
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                refresh_mock.assert_called_once()
            comfy_entries = [m for m in data["catalog"] if m.get("source") == "comfy"]
            multi_entry = next(m for m in comfy_entries if m["model"] == "cw-a1b2c3d401")
            self.assertEqual(multi_entry["maxImages"], 2)
            self.assertTrue(multi_entry["multiReference"])
        finally:
            httpd.shutdown()
            httpd.server_close()
            shutil.rmtree(tmp, ignore_errors=True)


class WriterPreservationAndExplicitModelTests(unittest.TestCase):
    def test_vidlab_openai_compat_sends_user_agent_parses_fenced_json_and_resolves_placeholder_model(self) -> None:
        import io
        seen_requests: list[tuple[dict, dict]] = []

        class _Resp:
            def __init__(self, body: bytes) -> None:
                self._body = body

            def read(self) -> bytes:
                return self._body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=120):
            hdrs = {k.lower(): v for k, v in req.header_items()}
            payload = json.loads(req.data.decode("utf-8"))
            seen_requests.append((hdrs, payload))
            if len(seen_requests) == 1:
                raise urllib.error.HTTPError(
                    req.full_url, 400, "Bad Request", {},
                    io.BytesIO(b'{"error":{"message":"Unsupported parameter: response_format"}}'),
                )
            return _Resp(json.dumps({
                "id": "resp-vid-1",
                "model": payload["model"],
                "choices": [{
                    "message": {
                        "content": '```json\n{"prompt": "A dramatic studio shot using @image1", "summary": "Drafted shot"}\n```'
                    }
                }],
            }).encode("utf-8"))

        payload = {"objective": "studio shot", "model": "claude-opus-5.5", "references": []}
        with mock.patch.object(hub, "live_text_models", return_value=[{"id": "live-vidlab-writer"}]), \
             mock.patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
            result = canvas_server.call_openai_compatible(payload, "vidlab_sk_test", "vidlab")

        self.assertEqual(len(seen_requests), 2)
        self.assertEqual(seen_requests[0][0].get("user-agent"), "AI Canvas/2.0")
        self.assertIn("response_format", seen_requests[0][1])
        self.assertNotIn("response_format", seen_requests[1][1])
        self.assertEqual(seen_requests[0][1]["model"], "live-vidlab-writer")
        self.assertEqual(result["finalPrompt"], "A dramatic studio shot using @image1")
        self.assertEqual(result["summary"], "Drafted shot")

    def test_no_silent_writer_switch_and_no_auto_model_generation(self) -> None:
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        nodes = (PROTOTYPE / "nodes.js").read_text(encoding="utf-8")
        self.assertNotIn("autoPickDraftProvider", studio)
        self.assertNotIn("ui.draftAutoSwitched = false", studio)
        self.assertIn('toast("Select a model first"', studio)
        self.assertIn('defaults: { model: "", aspect: "", count: 1 }', nodes)
        self.assertIn('defaults: { model: "", aspect: "16:9", mode: "" }', nodes)
        self.assertIn('throw new Error("Select a model on this node before running.")', nodes)

    def test_canvas_generated_assets_auto_build_connected_node_pipelines(self) -> None:
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        nodes = (PROTOTYPE / "nodes.js").read_text(encoding="utf-8")
        self.assertIn("referenceAssetIds: take.referenceAssetIds || []", studio)
        self.assertIn("referenceAssetIds: run.referenceAssetIds || []", studio)
        self.assertIn("const gen = asset.generation || null;", studio)
        self.assertIn("function buildGeneratedPipeline(asset, existingNode, bound)", nodes)
        self.assertIn('wire(promptNode, "text", gen, "prompt")', nodes)
        self.assertIn("outNode.data.pipelineBuilt = true", nodes)
        self.assertIn("if (!refs.length) refs.push(assetId);", nodes)

    def test_draft_cancel_endpoint_and_cancellable_runner(self) -> None:
        import claude_cli

        tmp = Path(__file__).resolve().parent / "_tmp_draft_cancel"
        if tmp.exists():
            shutil.rmtree(tmp)
        tmp.mkdir(parents=True, exist_ok=True)
        handler = lambda *a, **kw: canvas_server.CanvasRequestHandler(*a, directory=str(PROTOTYPE), **kw)
        httpd = canvas_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        httpd.mock_ai = True  # type: ignore[attr-defined]
        httpd.allow_restart = False  # type: ignore[attr-defined]
        httpd.credential_store = canvas_server.MemoryCredentialStore()  # type: ignore[attr-defined]
        httpd.project_repository = canvas_server.ProjectRepository(tmp / "projects")  # type: ignore[attr-defined]
        httpd.video_jobs = canvas_server.VideoJobManager(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.storage = canvas_server.StorageService(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.agent_bridge = canvas_server.AgentBridge()  # type: ignore[attr-defined]
        httpd.comfy = canvas_server.comfy_runner.ComfyUIManager(tmp / "comfy_config.json")  # type: ignore[attr-defined]
        port = httpd.server_port
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/draft/draft-abc123/cancel",
                data=b"{}",
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                self.assertEqual(resp.status, 200)
                cancel_res = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(cancel_res["stopped"])
            self.assertEqual(cancel_res["draftId"], "draft-abc123")
            claude_cli.release_draft("draft-abc123")

            did = "draft-proc-kill-1"
            claude_cli.register_draft(did)
            timer = threading.Timer(0.25, lambda: claude_cli.cancel_draft(did))
            timer.start()
            try:
                with self.assertRaises(claude_cli.DraftCancelled):
                    claude_cli.run_cancellable(
                        [sys.executable, "-c", "import time; time.sleep(10)"],
                        None,
                        tmp,
                        15,
                        None,
                        draft_id=did,
                    )
            finally:
                timer.cancel()
                claude_cli.release_draft(did)
        finally:
            httpd.shutdown()
            httpd.server_close()
            shutil.rmtree(tmp, ignore_errors=True)

    def test_prompt_writer_stop_and_multi_node_batch_connect(self) -> None:
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        nodes = (PROTOTYPE / "nodes.js").read_text(encoding="utf-8")
        self.assertIn("function syncWriterStopUI()", studio)
        self.assertIn("async function stopWriter()", studio)
        self.assertIn('btn.classList.toggle("is-stop", running)', studio)
        self.assertIn('send.classList.toggle("is-stop", running)', studio)
        self.assertNotIn("button.disabled = true;\n    ui.chatBusy = true;", studio)
        self.assertIn("const nodeDrafts = new Map();", nodes)
        self.assertIn("function connectBatchToTarget(sourceIds, targetId, primaryEdge = null)", nodes)
        self.assertIn("connectBatchToTarget(ordered, c.target", nodes)
        self.assertIn("connectBatchToTarget(ordered, targetId)", nodes)
        self.assertIn("w.selected = selected.has(w.node) && selected.size > 1 ? [...selected] : [];", nodes)

    def test_empty_state_clicks_not_captured_by_workspace_marquee(self) -> None:
        app_js = (PROTOTYPE / "app.js").read_text(encoding="utf-8")
        self.assertIn('if (event.target.closest?.(".active-scope-canvas-badge, .empty-state, .selection-bar, .mode-hint")) return;', app_js)

    def test_model_picker_displays_prices_before_selection(self) -> None:
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        nodes = (PROTOTYPE / "nodes.js").read_text(encoding="utf-8")
        self.assertIn("function pickerPriceInfo(entry)", studio)
        self.assertIn('class="mp-meta"', studio)
        self.assertIn("credits per generation", studio)
        self.assertIn("pickerPrice: (entry) => pickerPriceInfo(entry).text", studio)
        self.assertIn("window.AICanvasRuns?.pickerPrice?.(entry)", nodes)

    def test_model_picker_two_pane_provider_sidebar_and_no_crop_css(self) -> None:
        css = (PROTOTYPE / "studio.css").read_text(encoding="utf-8")
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        nodes = (PROTOTYPE / "nodes.js").read_text(encoding="utf-8")
        self.assertIn(".mp-search-wrap { flex: none;", css)
        self.assertIn(".mp-list { flex: 1; min-height: 0;", css)
        self.assertIn(".mp-flyout { position: absolute;", css)
        self.assertIn(".mp-flyout[hidden] { display: none !important; }", css)
        self.assertIn("function prettyModelName(entry)", studio)
        self.assertIn("function modelFamilyInfo(entry)", studio)
        self.assertIn('p.classList.add("is-model-picker");', studio)
        self.assertNotIn('pop.classList.add("is-model-picker");', studio)
        self.assertIn("M22.28", studio)
        self.assertIn('class="mp-card"', studio)
        self.assertIn('class="mp-flyout"', studio)
        self.assertIn('class="mp-family-row', studio)
        self.assertIn('class="mp-model-row', studio)
        self.assertIn("S?.prettyModelName?.(", nodes)

    def test_mcp_reference_detection_handles_camelcase_uri_and_edit_tools(self) -> None:
        uri_tool = {
            "name": "image_edit",
            "inputSchema": {
                "type": "object",
                "required": ["prompt", "imageURI"],
                "properties": {
                    "prompt": {"type": "string"},
                    "imageURI": {"type": "string"},
                },
            },
        }
        _, caps1 = mcp_client.schema_to_params(uri_tool, "image")
        self.assertEqual(caps1["maxImages"], 1)
        self.assertTrue(caps1["requiresReference"])
        args1 = mcp_client.build_arguments(uri_tool, "make brighter", "flux3_image", "1:1", ["data:image/png;base64,AAA"])
        self.assertEqual(args1["imageURI"], "data:image/png;base64,AAA")

        anyof_arr_tool = {
            "name": "flux_edit",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string"},
                    "imageURIs": {
                        "anyOf": [
                            {"type": "array", "maxItems": 4, "items": {"type": "string"}},
                            {"type": "null"},
                        ]
                    },
                },
            },
        }
        _, caps2 = mcp_client.schema_to_params(anyof_arr_tool, "image")
        self.assertEqual(caps2["maxImages"], 4)
        self.assertTrue(caps2["multiReference"])
        args2 = mcp_client.build_arguments(anyof_arr_tool, "merge", "seedream", "1:1", ["a", "b", "c", "d", "e"])
        self.assertEqual(args2["imageURIs"], ["a", "b", "c", "d"])

        custom_edit_tool = {
            "name": "image_edit",
            "description": "Edit an input picture with natural language",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string"},
                    "source": {"type": "object"},
                },
            },
        }
        _, caps3 = mcp_client.schema_to_params(custom_edit_tool, "image")
        self.assertEqual(caps3["maxImages"], 1)

    def test_mcp_flexible_video_discovery_anyof_and_listing_pricing(self) -> None:
        i2v_tool = {
            "name": "image_to_video",
            "description": "Animate an image into a motion clip",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "imageURI": {"type": "string"},
                    "duration": {"type": "integer"},
                },
            },
        }
        self.assertEqual(mcp_client.classify(i2v_tool), "video")

        audio_vid_tool = {
            "name": "generate_video_with_audio",
            "description": "Create synchronized video and sound",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string"},
                    "model": {
                        "anyOf": [
                            {"type": "string", "enum": ["kling_v2_pro", "seedance_1_5"]},
                            {"type": "null"},
                        ]
                    },
                },
            },
        }
        self.assertEqual(mcp_client.classify(audio_vid_tool), "video")
        self.assertEqual(
            [m["id"] for m in mcp_client.models_from_schema(audio_vid_tool)],
            ["kling_v2_pro", "seedance_1_5"],
        )

        listing_res = {
            "structuredContent": {
                "models": [
                    {
                        "id": "kling_v2_pro",
                        "name": "Kling v2 Pro",
                        "kind": "video",
                        "min_credits": 16,
                        "max_credits": 52,
                        "unit": "per_second",
                        "description": "Cinematic motion",
                        "maker": "Kuaishou",
                        "thumbnail": "https://example.com/kling.png",
                    },
                    {
                        "id": "recraftv4_1_pro",
                        "name": "Recraft v4.1 Pro",
                        "kind": "image",
                        "price": 0.08,
                        "description": "High detail",
                    },
                ]
            }
        }
        vid_models = mcp_client.models_from_listing(listing_res, "video")
        self.assertEqual(len(vid_models), 1)
        self.assertEqual(vid_models[0]["credits"], "16-52")
        self.assertEqual(vid_models[0]["priceUnit"], "per_second")
        self.assertEqual(vid_models[0]["maker"], "Kuaishou")
        self.assertEqual(vid_models[0]["thumbnail"], "https://example.com/kling.png")

        img_models = mcp_client.models_from_listing(listing_res, "image")
        self.assertEqual(img_models[0]["prices"], {"*": 0.08})

    def test_mcp_upscale_bg_vectorize_ratio_sizes_and_svg_rgba(self) -> None:
        import base64
        import io
        from PIL import Image

        upscale_tool = {
            "name": "crisp_upscale",
            "title": "Crisp Upscale",
            "description": "Upscale image sharpness without regenerating details",
            "inputSchema": {
                "type": "object",
                "required": ["image_url"],
                "properties": {"image_url": {"type": "string"}},
            },
        }
        creative_tool = {
            "name": "creative_upscale",
            "title": "Creative Upscale",
            "inputSchema": {"type": "object", "properties": {"image_url": {"type": "string"}}},
        }
        bg_tool = {
            "name": "remove_background",
            "title": "Remove Background",
            "inputSchema": {"type": "object", "properties": {"image_uri": {"type": "string"}}},
        }
        vec_tool = {
            "name": "vectorize_image",
            "title": "Vectorize Image",
            "inputSchema": {"type": "object", "properties": {"image": {"type": "string"}}},
        }
        replace_bg_tool = {
            "name": "replace_background",
            "title": "Replace Background",
            "inputSchema": {"type": "object", "properties": {"prompt": {"type": "string"}, "image_url": {"type": "string"}}},
        }
        erase_tool = {
            "name": "erase_region",
            "title": "Erase Region",
            "description": "Inpaint and erase unwanted areas of an image",
            "inputSchema": {"type": "object", "properties": {"image": {"type": "string"}, "mask": {"type": "string"}}},
        }
        vid_upscale_tool = {
            "name": "upscale_video",
            "title": "Upscale Video",
            "inputSchema": {"type": "object", "properties": {"video_url": {"type": "string"}}},
        }
        self.assertEqual(mcp_client.classify(upscale_tool), "image")
        self.assertEqual(mcp_client.classify(creative_tool), "image")
        self.assertEqual(mcp_client.classify(bg_tool), "image")
        self.assertEqual(mcp_client.classify(vec_tool), "image")
        self.assertEqual(mcp_client.classify(replace_bg_tool), "image")
        self.assertEqual(mcp_client.classify(erase_tool), "image")
        self.assertEqual(mcp_client.classify(vid_upscale_tool), "video")

        for non_gen in ("remove_style", "delete_style", "estimate_image_cost", "openart_generate_image_batch"):
            self.assertIsNone(
                mcp_client.classify({"name": non_gen, "inputSchema": {"properties": {"prompt": {"type": "string"}}}})
            )

        up_params, up_caps = mcp_client.schema_to_params(upscale_tool, "image")
        self.assertNotIn("prompt", up_params)
        self.assertTrue(up_caps["promptOptional"])
        self.assertTrue(up_caps["requiresReference"])
        _, bg_caps = mcp_client.schema_to_params(bg_tool, "image")
        self.assertTrue(bg_caps["promptOptional"])
        self.assertTrue(bg_caps["requiresReference"])

        up_args = mcp_client.build_arguments(upscale_tool, "", "default", "16:9", ["data:image/png;base64,abc"])
        self.assertNotIn("prompt", up_args)
        self.assertEqual(up_args["image_url"], "data:image/png;base64,abc")

        ratio_size_tool = {
            "name": "generate_image",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string"},
                    "image_size": {"type": "string", "enum": ["1:1", "4:5", "10:14", "16:9"]},
                },
            },
        }
        r_params, _ = mcp_client.schema_to_params(ratio_size_tool, "image")
        self.assertIn("aspect_ratio", r_params)
        self.assertNotIn("resolution", r_params)
        self.assertEqual(r_params["aspect_ratio"]["values"], ["1:1", "4:5", "10:14", "16:9"])
        r_args = mcp_client.build_arguments(ratio_size_tool, "hello", "default", "10:14", [])
        self.assertEqual(r_args["image_size"], "10:14")

        self.assertEqual(
            mcp_client.extract_media({"content": [{"type": "text", "text": "Saved https://cdn.example.com/out.svg"}]}, "image"),
            "https://cdn.example.com/out.svg",
        )
        svg_res = mcp_client.extract_media(
            {"content": [{"type": "resource", "resource": {"mimeType": "image/svg+xml", "text": "<svg></svg>"}}]},
            "image",
        )
        self.assertEqual(svg_res, (b"<svg></svg>", "image/svg+xml"))
        self.assertEqual(
            mcp_client.extract_media({"structuredContent": {"result": {"image_url": "https://img.recraft.ai/abc123"}}}, "image"),
            "https://img.recraft.ai/abc123",
        )

        # Preserve RGBA transparency & support SVG in download_generated_media
        rgba_buf = io.BytesIO()
        Image.new("RGBA", (8, 8), (255, 0, 0, 0)).save(rgba_buf, format="PNG")
        png_bytes = rgba_buf.getvalue()

        class _FakeUrlResp:
            def __init__(self, body: bytes, content_type: str, final_url: str) -> None:
                self._body = body
                self._final = final_url
                self.headers = mock.MagicMock()
                self.headers.get.return_value = str(len(body))
                self.headers.get_content_type.return_value = content_type

            def geturl(self) -> str:
                return self._final

            def read(self, _n: int = -1) -> bytes:
                return self._body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        class _FakeOpener:
            def __init__(self, resp):
                self._resp = resp

            def open(self, _req, timeout=180):
                return self._resp

        with mock.patch("server.validate_generated_url"), \
                mock.patch("urllib.request.build_opener", return_value=_FakeOpener(_FakeUrlResp(png_bytes, "image/png", "https://cdn.example.com/cutout.png"))):
            out_bytes, out_mime = canvas_server.download_generated_media("https://cdn.example.com/cutout.png", "image")
        self.assertEqual(out_mime, "image/png")
        with Image.open(io.BytesIO(out_bytes)) as parsed:
            self.assertEqual(parsed.mode, "RGBA")
            self.assertEqual(parsed.getpixel((0, 0))[3], 0)

        svg_bytes = b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'
        with mock.patch("server.validate_generated_url"), \
                mock.patch("urllib.request.build_opener", return_value=_FakeOpener(_FakeUrlResp(svg_bytes, "image/svg+xml", "https://cdn.example.com/vector"))):
            out_svg, svg_mime = canvas_server.download_generated_media("https://cdn.example.com/vector", "image")
        self.assertEqual(svg_mime, "image/svg+xml")
        self.assertEqual(out_svg, svg_bytes)

        # Endpoint /generate: promptOptional MCP tool accepts empty prompt + ref, rejects empty prompt + no refs, accepts 10:14
        tmp = Path(__file__).resolve().parent / "_tmp_mcp_promptopt_srv"
        shutil.rmtree(tmp, ignore_errors=True)
        tmp.mkdir(parents=True, exist_ok=True)
        handler = lambda *a, **kw: canvas_server.CanvasRequestHandler(*a, directory=str(PROTOTYPE), **kw)
        httpd = canvas_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        httpd.mock_ai = False  # type: ignore[attr-defined]
        httpd.allow_restart = False  # type: ignore[attr-defined]
        httpd.credential_store = canvas_server.MemoryCredentialStore()  # type: ignore[attr-defined]
        httpd.project_repository = canvas_server.ProjectRepository(tmp / "projects")  # type: ignore[attr-defined]
        httpd.video_jobs = canvas_server.VideoJobManager(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.storage = canvas_server.StorageService(httpd.project_repository)  # type: ignore[attr-defined]
        httpd.agent_bridge = canvas_server.AgentBridge()  # type: ignore[attr-defined]
        httpd.comfy = canvas_server.comfy_runner.ComfyUIManager(tmp / "comfy_config.json")  # type: ignore[attr-defined]
        configs = [{"id": "mcp-recraft", "name": "Recraft", "url": "https://mcp.recraft.ai/mcp", "command": "", "enabled": True, "kinds": {}}]
        httpd.mcp = mcp_client.McpManager(lambda: configs, lambda v: None, lambda k: None, lambda k, v: None, lambda k: None)  # type: ignore[attr-defined]
        fake_session = mock.MagicMock()
        fake_session.tools = [upscale_tool]
        fake_session.info = {"name": "recraft"}
        httpd.mcp.sessions["mcp-recraft"] = fake_session  # type: ignore[attr-defined]
        project = httpd.project_repository.create("MCP PromptOpt Test")
        port = httpd.server_port
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            ref_b64 = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")
            base_url = f"http://127.0.0.1:{port}/api/projects/{project['id']}/generate"

            # Empty prompt + no references -> rejected
            req_err = urllib.request.Request(
                base_url,
                data=json.dumps({"kind": "image", "prompt": "", "model": "mcp-recraft:crisp_upscale:default"}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json"},
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx_err:
                urllib.request.urlopen(req_err, timeout=15)
            self.assertEqual(ctx_err.exception.code, 422)

            # Empty prompt + reference image + wide aspect ratio 10:14 -> accepted
            with mock.patch.object(httpd.mcp, "run", return_value=(png_bytes, "image/png")) as run_mock:
                req_ok = urllib.request.Request(
                    base_url,
                    data=json.dumps({
                        "kind": "image",
                        "prompt": "",
                        "model": "mcp-recraft:crisp_upscale:default",
                        "references": [{"name": "@image1", "imageDataUrl": ref_b64}],
                        "options": {"aspectRatio": "10:14", "resolution": "4:5"},
                    }).encode("utf-8"),
                    method="POST",
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req_ok, timeout=15) as resp:
                    self.assertIn(resp.status, (200, 201))
                    body = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(body["media"]["mimeType"], "image/png")
                run_mock.assert_called_once()
                self.assertEqual(run_mock.call_args.kwargs["options"]["aspectRatio"], "10:14")
                self.assertEqual(run_mock.call_args.kwargs["options"]["resolution"], "4:5")
        finally:
            httpd.shutdown()
            httpd.server_close()
            shutil.rmtree(tmp, ignore_errors=True)

    def test_model_picker_search_matches_families_tokens_cross_provider_and_keyboard(self) -> None:
        studio = (PROTOTYPE / "studio.js").read_text(encoding="utf-8")
        css = (PROTOTYPE / "studio.css").read_text(encoding="utf-8")
        self.assertIn("const normSearch = (s)", studio)
        self.assertIn("const scoreModelMatch = (entry, qNorm, tokens, activeSource)", studio)
        self.assertIn("modelFamilyInfo(entry).name", studio)
        self.assertIn("connectionName(entry.provider)", studio)
        self.assertIn("tokens.every(", studio)
        # Search spans all ready + locked providers, not trapped inside sourceFilter
        self.assertIn("const ranked = [...ready, ...locked]", studio)
        self.assertIn('search.addEventListener("search", onSearchUpdate);', studio)
        self.assertIn('ev.key === "ArrowDown" || ev.key === "ArrowUp"', studio)
        self.assertIn('ev.key === "Enter"', studio)
        self.assertIn("min-height: min(320px, calc(100vh - 180px));", css)
        self.assertIn(".mp-model-row.kb-active", css)

    def test_gen_params_clears_stale_aspect_when_schema_only_has_ratio_resolution(self) -> None:
        node = shutil.which("node")
        self.assertTrue(node, "node must be available on PATH")
        script = r"""
const fs = require("fs");
global.window = global;
global.document = { getElementById: () => null, createElement: () => ({}), head: { append: () => {} } };
eval(fs.readFileSync("prototype/gen-params.js", "utf8"));
const GP = global.window.GenParams;
const entry = {
  id: "mcp-recraft:image_edit:nano_banana_3",
  label: "nano_banana_3",
  kind: "image",
  provider: "mcp-recraft",
  params: { resolution: { values: ["1:1", "4:5", "14:10", "16:9"] } }
};
const staleSaved = { aspect: "9:16", resolution: "14:10", count: 2 };
const norm = GP.normalize(entry, staleSaved, "image", { auto: false });
const opts = GP.toOptions(entry, staleSaved, "", "image", { auto: false });
const sum = GP.summary(entry, staleSaved, "image", { auto: false });
const ctrls = GP.controls(entry, "image", { auto: false });
console.log(JSON.stringify({ norm, opts, sum, ctrls }));
"""
        proc = subprocess.run([node, "-e", script], cwd=str(PROTOTYPE.parent), capture_output=True, text=True, check=True)
        out = json.loads(proc.stdout.strip())
        self.assertEqual(out["norm"]["aspect"], "")
        self.assertEqual(out["opts"], {"resolution": "14:10"})
        self.assertEqual(out["sum"], "14:10 · ×2")
        res_ctrl = next(c for c in out["ctrls"] if c["id"] == "resolution")
        self.assertEqual(res_ctrl["type"], "aspect")
        self.assertEqual(res_ctrl["label"], "Aspect ratio")


if __name__ == "__main__":
    unittest.main()

import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

PROTOTYPE = Path(__file__).resolve().parents[1] / "prototype"
if str(PROTOTYPE) not in sys.path:
    sys.path.insert(0, str(PROTOTYPE))

import comfy_maps
import map_processor
import server as canvas_server


class MapRegistryTests(unittest.TestCase):
    def tearDown(self) -> None:
        map_processor.set_quality_tier("auto")

    def test_registry_defines_all_map_types_and_sota_repos(self) -> None:
        registry = map_processor.load_map_registry()
        maps = registry.get("maps") or {}
        for kind in map_processor.MAP_TYPES:
            self.assertIn(kind, maps)
            self.assertIn("cpu", maps[kind])
            self.assertIn("gpu", maps[kind])
        self.assertEqual(maps["depth"]["cpu"]["repo"], "depth-anything/Depth-Anything-V2-Small-hf")
        self.assertEqual(maps["depth"]["gpu"]["repo"], "depth-anything/Depth-Anything-V2-Large-hf")

    def test_quality_tier_selects_gpu_vs_cpu_depth_repo(self) -> None:
        map_processor.set_quality_tier("gpu")
        with mock.patch.object(map_processor, "detect_device", return_value="cuda"):
            gpu_status = map_processor.get_map_models_status()
        self.assertEqual(gpu_status["effectiveTier"], "gpu")
        self.assertEqual(gpu_status["maps"]["depth"]["repo"], "depth-anything/Depth-Anything-V2-Large-hf")

        map_processor.set_quality_tier("cpu")
        with mock.patch.object(map_processor, "detect_device", return_value="cuda"):
            cpu_status = map_processor.get_map_models_status()
        self.assertEqual(cpu_status["effectiveTier"], "cpu")
        self.assertEqual(cpu_status["maps"]["depth"]["repo"], "depth-anything/Depth-Anything-V2-Small-hf")

        with self.assertRaises(ValueError):
            map_processor.set_quality_tier("invalid-tier")

    def test_comfy_aux_detection_validates_loopback_and_filters_nodes(self) -> None:
        with self.assertRaises(ValueError):
            comfy_maps.detect_aux_preprocessors("https://evil.example.com:8188")

        fake_catalog = json.dumps({
            "DepthAnythingV2Preprocessor": {},
            "DWPreprocessor": {},
            "KSampler": {},
            "TEEDPreprocessor": {},
        }).encode("utf-8")
        with mock.patch.object(comfy_maps, "_request", return_value=fake_catalog):
            found = comfy_maps.detect_aux_preprocessors("http://127.0.0.1:8188")
        self.assertEqual(found, ["DWPreprocessor", "DepthAnythingV2Preprocessor", "TEEDPreprocessor"])


class SystemEndpointsAndFfmpegTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(__file__).resolve().parent / "_tmp_sys_test"
        self.tmp.mkdir(parents=True, exist_ok=True)
        handler = lambda *a, **kw: canvas_server.CanvasRequestHandler(*a, directory=str(PROTOTYPE), **kw)
        self.httpd = canvas_server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = True  # type: ignore[attr-defined]
        self.httpd.credential_store = canvas_server.MemoryCredentialStore()  # type: ignore[attr-defined]
        self.httpd.project_repository = canvas_server.ProjectRepository(self.tmp / "projects")  # type: ignore[attr-defined]
        self.httpd.video_jobs = canvas_server.VideoJobManager(self.httpd.project_repository)  # type: ignore[attr-defined]
        self.httpd.storage = canvas_server.StorageService(self.httpd.project_repository)  # type: ignore[attr-defined]
        self.httpd.agent_bridge = canvas_server.AgentBridge()  # type: ignore[attr-defined]
        self.port = self.httpd.server_port
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        map_processor.set_quality_tier("auto")
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _req(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8"))

    def test_dependencies_and_maps_tier_endpoints(self) -> None:
        status, data = self._req("GET", "/api/system/dependencies")
        self.assertEqual(status, 200)
        ids = [s["id"] for s in data["services"]]
        self.assertEqual(ids, ["ffmpeg", "yt-dlp", "core", "maps"])
        self.assertIn("readiness", data)
        self.assertIn("mapModels", data)

        code, bad_install = self._req("POST", "/api/system/install", {"target": "rm -rf /"})
        self.assertEqual(code, 400)
        self.assertIn("Unknown install target", bad_install["error"])

        code, tier_resp = self._req("POST", "/api/system/maps-tier", {"tier": "gpu"})
        self.assertEqual(code, 200)
        self.assertEqual(tier_resp["tier"], "gpu")
        self.assertEqual(self.httpd.credential_store.ui.get("aiCanvasMapsTier"), "gpu")

    def test_ytdlp_passes_full_ffmpeg_executable_path(self) -> None:
        text = (PROTOTYPE / "server.py").read_text(encoding="utf-8")
        self.assertIn('options["ffmpeg_location"] = ffmpeg', text)
        self.assertNotIn('options["ffmpeg_location"] = str(Path(ffmpeg).parent)', text)

    def test_missing_service_does_not_misclassify_ytdlp_error_url_and_fallbacks_to_page_image(self) -> None:
        import io
        import urllib.parse
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from PIL import Image

        ytdlp_err = "ERROR: [Pinterest] 1023724559064259634: No video formats found!; please report this issue on https://github.com/yt-dlp/yt-dlp/issues"
        self.assertEqual(canvas_server._detect_missing_service(ytdlp_err), "")
        friendly = canvas_server.friendly_download_error(ytdlp_err)
        self.assertNotIn("yt-dlp/issues", friendly)
        self.assertIn("Pinterest didn't expose a downloadable video or image", friendly)

        buf = io.BytesIO()
        Image.new("RGB", (120, 160), (20, 40, 80)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        class _PinPageHandler(BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                if self.path == "/pin/1023724559064259634/":
                    html_body = (
                        '<html><head><title>Pin Idea</title>'
                        '<meta property="og:image" content="/thumb/pin.png" />'
                        '</head><body></body></html>'
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.end_headers()
                    self.wfile.write(html_body)
                elif self.path == "/thumb/pin.png":
                    self.send_response(200)
                    self.send_header("Content-Type", "image/png")
                    self.end_headers()
                    self.wfile.write(png_bytes)
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, *_args):
                return

        pin_srv = ThreadingHTTPServer(("127.0.0.1", 0), _PinPageHandler)
        threading.Thread(target=pin_srv.serve_forever, daemon=True).start()
        try:
            repo = self.httpd.project_repository  # type: ignore[attr-defined]
            jobs = self.httpd.video_jobs  # type: ignore[attr-defined]
            proj = repo.create("Pin Fallback")
            pin_url = f"http://127.0.0.1:{pin_srv.server_port}/pin/1023724559064259634/"

            class _FailingYdl:
                def __init__(self, *_args, **_kwargs):
                    pass

                def __enter__(self):
                    return self

                def __exit__(self, *_args):
                    return False

                def extract_info(self, *_args, **_kwargs):
                    raise RuntimeError(ytdlp_err)

            import yt_dlp
            with mock.patch.object(repo, "validate_public_url", side_effect=urllib.parse.urlparse), \
                    mock.patch.object(yt_dlp, "YoutubeDL", _FailingYdl):
                job = jobs.create(proj["id"], pin_url)
                for _ in range(40):
                    cur = jobs.get(proj["id"], job["id"])
                    if cur["state"] in {"ready", "failed"}:
                        break
                    import time
                    time.sleep(0.05)
                final = jobs.get(proj["id"], job["id"])
                self.assertEqual(final["state"], "ready", final)
                self.assertEqual(final["result"]["kind"], "image")
                self.assertEqual((final["result"]["width"], final["result"]["height"]), (120, 160))
        finally:
            pin_srv.shutdown()
            pin_srv.server_close()


if __name__ == "__main__":
    unittest.main()

"""Stopping local ComfyUI runs: cancel registry, run_custom_workflow cancel, cancel route, ledger."""

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import comfy_maps  # noqa: E402
import server  # noqa: E402

WORKFLOW = {"name": "Fake", "workflow": {"1": {"class_type": "SaveImage", "inputs": {}}}, "bindings": {"outputNodeId": "1"}}


class FakeComfy:
    """Records calls; /history stays empty until the run is cancelled."""

    def __init__(self, running=True):
        self.calls = []
        self.running = running

    def __call__(self, base, route, data=None, content_type=None, timeout=15, limit=0):
        self.calls.append((route, json.loads(data) if data and route != "/prompt" else None))
        if route == "/prompt":
            return json.dumps({"prompt_id": "pid-1"}).encode()
        if route == "/queue" and data is None:
            return json.dumps({"queue_running": [[0, "pid-1"]] if self.running else [[0, "other"]], "queue_pending": []}).encode()
        if route.startswith("/history/"):
            return b"{}"
        return b"{}"


class CancelRegistryTests(unittest.TestCase):
    def test_registry(self):
        event = comfy_maps.register_cancel("run-reg1")
        self.assertTrue(comfy_maps.cancel_run("run-reg1"))
        self.assertTrue(event.is_set())
        comfy_maps.release_cancel("run-reg1")
        self.assertFalse(comfy_maps.cancel_run("run-reg1"))
        self.assertFalse(comfy_maps.cancel_run("never-seen"))

    def test_cancel_interrupts_and_removes_from_queue(self):
        fake = FakeComfy()
        event = threading.Event()
        threading.Timer(0.3, event.set).start()
        with patch.object(comfy_maps, "_request", fake), patch.object(comfy_maps, "_fill_missing_defaults"):
            with self.assertRaises(comfy_maps.RunCancelled):
                comfy_maps.run_custom_workflow("http://127.0.0.1:8188", WORKFLOW, cancel=event, timeout_seconds=10)
        routes = [(route, body) for route, body in fake.calls]
        self.assertIn(("/interrupt", {}), routes)
        self.assertIn(("/queue", {"delete": ["pid-1"]}), routes)

    def test_does_not_interrupt_someone_elses_prompt(self):
        fake = FakeComfy(running=False)
        event = threading.Event()
        event.set()
        # set before queueing -> raises without touching ComfyUI at all
        with patch.object(comfy_maps, "_request", fake), patch.object(comfy_maps, "_fill_missing_defaults"):
            with self.assertRaises(comfy_maps.RunCancelled):
                comfy_maps.run_custom_workflow("http://127.0.0.1:8188", WORKFLOW, cancel=event)
        self.assertEqual(fake.calls, [])
        event2 = threading.Event()
        threading.Timer(0.2, event2.set).start()
        with patch.object(comfy_maps, "_request", fake), patch.object(comfy_maps, "_fill_missing_defaults"):
            with self.assertRaises(comfy_maps.RunCancelled):
                comfy_maps.run_custom_workflow("http://127.0.0.1:8188", WORKFLOW, cancel=event2, timeout_seconds=10)
        routes = [route for route, _ in fake.calls]
        self.assertNotIn("/interrupt", routes)
        self.assertIn(("/queue", {"delete": ["pid-1"]}), fake.calls)


class CancelRouteTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        handler = partial(server.CanvasRequestHandler, directory=str(server.STATIC_DIR))
        self.httpd = server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = True
        self.httpd.credential_store = server.MemoryCredentialStore()
        self.httpd.project_repository = server.ProjectRepository(Path(self.temp.name))
        self.httpd.video_jobs = server.VideoJobManager(self.httpd.project_repository)
        self.httpd.agent_bridge = server.AgentBridge()

        class Manager:
            def get_workflow(self, _id):
                return WORKFLOW

            def ensure_running(self):
                return "http://127.0.0.1:8188"

        self.httpd.comfy = Manager()
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"
        self.pid = self.httpd.project_repository.create("Test")["id"]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.temp.cleanup()

    def call(self, path, body):
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_unknown_run_is_404(self):
        status, body = self.call(f"/api/projects/{self.pid}/runs/run-nope1/cancel", {})
        self.assertEqual((status, body), (404, {"stopped": False}))

    def test_cancel_running_run_marks_ledger_cancelled(self):
        fake = FakeComfy()
        result = {}

        def run():
            result["r"] = self.call(f"/api/projects/{self.pid}/comfy/run", {"workflowId": "cw-1", "runId": "run-live1", "prompt": "x"})

        with patch.object(comfy_maps, "_request", fake), patch.object(comfy_maps, "_fill_missing_defaults"):
            thread = threading.Thread(target=run)
            thread.start()
            for _ in range(50):
                if comfy_maps.cancel_run("run-live1"):
                    break
                time.sleep(0.05)
            thread.join(10)
        self.assertEqual(result["r"], (409, {"cancelled": True}))
        folder = self.httpd.project_repository.folder(self.pid)
        runs = server._read_runs(folder)
        self.assertEqual(runs[0]["id"], "run-live1")
        self.assertEqual(runs[0]["status"], "cancelled")
        self.assertFalse(comfy_maps.cancel_run("run-live1"))
        self.assertIn("/interrupt", [route for route, _ in fake.calls])

    def test_cancel_route_returns_stopped_true(self):
        comfy_maps.register_cancel("run-reg2x")
        try:
            status, body = self.call(f"/api/projects/{self.pid}/runs/run-reg2x/cancel", {})
            self.assertEqual((status, body), (200, {"stopped": True}))
        finally:
            comfy_maps.release_cancel("run-reg2x")


if __name__ == "__main__":
    unittest.main()

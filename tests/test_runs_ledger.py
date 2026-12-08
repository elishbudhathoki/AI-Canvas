"""The server owns runs.json: every generation is recorded running -> done/failed."""

import json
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
import server  # noqa: E402


class RunsLedgerTests(unittest.TestCase):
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
        self.pid = self.project["id"]
        self.folder = self.httpd.project_repository.folder(self.pid)

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.temp.cleanup()

    def call(self, path, body=None, method=None):
        request = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"},
                                         method=method or ("GET" if body is None else "POST"))
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def runs(self):
        return self.call(f"/api/projects/{self.pid}/data/runs")[1].get("runs", [])

    def test_run_is_recorded_running_then_done(self):
        seen = {}
        real = hub.mock_image

        def spy(prompt, aspect):
            seen["during"] = [dict(run) for run in self.runs()]
            return real(prompt, aspect)

        with patch.object(hub, "mock_image", spy):
            status, result = self.call(f"/api/projects/{self.pid}/generate", {
                "kind": "image", "prompt": "a pear", "runId": "run-abc123", "referenceAssetIds": ["a1", "a2"],
                "options": {"aspectRatio": "16:9"}})
        self.assertEqual(status, 201, result)
        self.assertEqual(seen["during"][0]["status"], "running")
        self.assertEqual(seen["during"][0]["id"], "run-abc123")
        run = self.runs()[0]
        self.assertEqual(run["status"], "done")
        self.assertEqual(run["prompt"], "a pear")
        self.assertEqual(run["referenceAssetIds"], ["a1", "a2"])
        self.assertEqual(run["params"]["aspectRatio"], "16:9")
        self.assertEqual(run["result"]["sourceFile"], result["media"]["sourceFile"])
        self.assertEqual(run["result"]["kind"], "image")
        self.assertIn("finishedAt", run)

    def test_failed_run_keeps_the_error(self):
        with patch.object(hub, "mock_image", side_effect=RuntimeError("boom")):
            status, _ = self.call(f"/api/projects/{self.pid}/generate", {"kind": "image", "prompt": "x", "runId": "run-fail1"})
        self.assertEqual(status, 422)
        run = self.runs()[0]
        self.assertEqual((run["id"], run["status"], run["error"]), ("run-fail1", "failed", "boom"))

    def test_run_id_is_validated_and_generated_when_missing(self):
        status, _ = self.call(f"/api/projects/{self.pid}/generate", {"kind": "image", "prompt": "x", "runId": "bad id!"})
        self.assertEqual(status, 422)
        self.assertEqual(self.runs(), [])
        status, _ = self.call(f"/api/projects/{self.pid}/generate", {"kind": "image", "prompt": "x"})
        self.assertEqual(status, 201)
        self.assertRegex(self.runs()[0]["id"], r"^[A-Za-z0-9_-]{4,80}$")

    def test_concurrent_appends_are_all_kept(self):
        threads = [threading.Thread(target=lambda i=i: server.run_record_start(self.folder, {"id": f"run-{i:03d}", "status": "running"}))
                   for i in range(30)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(self.runs()), 30)
        threads = [threading.Thread(target=lambda i=i: server.run_record_finish(self.folder, f"run-{i:03d}", status="done"))
                   for i in range(30)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertTrue(all(run["status"] == "done" for run in self.runs()))

    def test_ledger_is_capped(self):
        for i in range(server.RUNS_MAX + 5):
            server.run_record_start(self.folder, {"id": f"run-{i:04d}", "status": "done"})
        runs = self.runs()
        self.assertEqual(len(runs), server.RUNS_MAX)
        self.assertEqual(runs[0]["id"], f"run-{server.RUNS_MAX + 4:04d}")

    def test_client_put_cannot_overwrite_server_records(self):
        server.run_record_start(self.folder, {"id": "run-keep1", "status": "done"})
        self.call(f"/api/projects/{self.pid}/data/runs", {"runs": [{"id": "run-other", "status": "done"}]}, method="PUT")
        self.assertEqual({run["id"] for run in self.runs()}, {"run-keep1", "run-other"})


if __name__ == "__main__":
    unittest.main()

"""Per-project data files (chats, runs, graph), migration from ui-state, and the resume fallback."""

import http.client
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import claude_cli  # noqa: E402
import local_cli  # noqa: E402
import server  # noqa: E402


class ProjectDataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        handler = partial(server.CanvasRequestHandler, directory=str(server.STATIC_DIR))
        self.httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = False
        self.httpd.credential_store = server.MemoryCredentialStore()
        self.httpd.project_repository = server.ProjectRepository(Path(self.tmp.name))
        self.httpd.video_jobs = server.VideoJobManager(self.httpd.project_repository)
        self.httpd.agent_bridge = server.AgentBridge()
        self.httpd.storage = server.StorageService(self.httpd.project_repository)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.repo = self.httpd.project_repository
        self.pid = self.repo.create("Data test")["id"]

    def call(self, method, path, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=10)
        payload = body if isinstance(body, (bytes, str)) else (json.dumps(body) if body is not None else None)
        conn.request(method, path, body=payload, headers={"Content-Type": "application/json"})
        response = conn.getresponse()
        raw = response.read()
        conn.close()
        return response.status, (json.loads(raw) if raw else {})

    def url(self, kind, pid=None):
        return f"/api/projects/{pid or self.pid}/data/{kind}"

    def test_round_trip_each_kind(self):
        for kind in ("chats", "runs", "graph"):
            self.assertEqual(self.call("GET", self.url(kind)), (200, {}))
            self.assertEqual(self.call("PUT", self.url(kind), {"x": [1, kind]})[0], 200)
            self.assertEqual(self.call("GET", self.url(kind)), (200, {"x": [1, kind]}))
            self.assertEqual(self.call("POST", self.url(kind), {"y": kind})[0], 200)  # sendBeacon path
            self.assertEqual(self.call("GET", self.url(kind))[1], {"y": kind})
            self.assertTrue((self.repo.folder(self.pid) / f"{kind}.json").is_file())

    def test_errors(self):
        self.assertEqual(self.call("GET", self.url("nope"))[0], 400)
        self.assertEqual(self.call("GET", self.url("chats", "project-missing"))[0], 404)
        self.assertEqual(self.call("PUT", self.url("chats", "project-missing"), {"a": 1})[0], 404)
        self.assertEqual(self.call("PUT", self.url("chats"), "[1, 2]")[0], 400)

    def test_size_cap(self):
        big = {"blob": "x" * (server.PROJECT_DATA_LIMIT + 10)}
        self.assertEqual(self.call("PUT", self.url("runs"), big)[0], 413)
        self.assertFalse((self.repo.folder(self.pid) / "runs.json").exists())

    def test_migration_from_ui_state(self):
        ui = self.httpd.credential_store.ui
        pid = self.pid
        ui[f"aiCanvasChats:{pid}"] = json.dumps({"activeId": "t1", "threads": [{"id": "t1", "messages": []}]})
        ui[f"aiCanvasTakes:{pid}"] = json.dumps([{"id": "take-1", "status": "done"}])
        ui[f"aiCanvasNodes:{pid}"] = json.dumps({"nodes": [{"id": "n1"}], "wires": []})
        ui["aiCanvasKind"] = json.dumps("image")
        self.assertEqual(self.call("GET", self.url("chats"))[1]["threads"][0]["id"], "t1")
        self.assertEqual(self.call("GET", self.url("runs"))[1], {"runs": [{"id": "take-1", "status": "done"}]})
        self.assertEqual(self.call("GET", self.url("graph"))[1]["nodes"], [{"id": "n1"}])
        self.assertEqual(list(self.httpd.credential_store.ui), ["aiCanvasKind"])
        self.assertTrue((self.repo.folder(pid) / "graph.json").is_file())

    def test_migration_of_legacy_single_chat(self):
        self.httpd.credential_store.ui[f"aiCanvasChat:{self.pid}"] = json.dumps(
            {"messages": [{"role": "user", "text": "make it red"}], "session": "abc"})
        data = self.call("GET", self.url("chats"))[1]
        self.assertEqual(data["activeId"], data["threads"][0]["id"])
        self.assertEqual(data["threads"][0]["session"], "abc")
        self.assertEqual(data["threads"][0]["title"], "make it red")
        self.assertEqual(self.httpd.credential_store.ui, {})

    def test_duplicate_copies_data(self):
        self.call("PUT", self.url("chats"), {"threads": []})
        copy = self.repo.duplicate(self.pid)
        self.assertEqual(self.call("GET", self.url("chats", copy["id"]))[1], {"threads": []})

    # ---- resume fallback
    def test_cli_raises_session_expired(self):
        def fake_run(command, **kwargs):
            return subprocess.CompletedProcess(command, 1, stdout="", stderr="No conversation found with session ID: abc")

        payload = {"objective": "x", "references": [], "sessionId": "12345678-aaaa"}
        with patch.object(claude_cli, "find_cli", return_value=Path("claude")), \
                patch.object(claude_cli.subprocess, "run", side_effect=fake_run), \
                patch.dict(os.environ, {"LOCALAPPDATA": self.tmp.name}):
            with self.assertRaises(claude_cli.SessionExpired):
                claude_cli.write_prompt(payload, "sys", {})
            payload["sessionId"] = ""  # a fresh run with the same failure is an ordinary error
            with self.assertRaises(RuntimeError) as ctx:
                claude_cli.write_prompt(payload, "sys", {})
            self.assertNotIsInstance(ctx.exception, claude_cli.SessionExpired)

    def test_draft_retries_once_without_session(self):
        calls = []

        def fake_write(app_id, payload, *_args):
            calls.append(dict(payload))
            if payload.get("sessionId"):
                raise claude_cli.SessionExpired("SESSION_EXPIRED: gone")
            return {"summary": "s", "finalPrompt": "p", "references": [], "responseId": "new-session-1"}

        body = {"provider": "claude_cli", "objective": "Make it warmer", "references": [],
                "sessionId": "12345678-aaaa", "transcript": "USER: hello\n\nYOU: hi"}
        with patch.object(local_cli, "write_prompt", side_effect=fake_write):
            status, result = self.call("POST", "/api/draft", body)
        self.assertEqual(status, 200)
        self.assertTrue(result["sessionReset"])
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[1]["sessionId"], "")
        self.assertIn("USER: hello", calls[1]["objective"])
        self.assertIn("Make it warmer", calls[1]["objective"])

        calls.clear()
        body["sessionId"] = ""
        with patch.object(local_cli, "write_prompt", side_effect=fake_write):
            status, result = self.call("POST", "/api/draft", body)
        self.assertFalse(result["sessionReset"])


if __name__ == "__main__":
    unittest.main()

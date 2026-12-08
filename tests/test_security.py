"""Local-origin guard, path traversal, secret redaction and static-file allowlist."""

import http.client
import json
import socket
import sys
import tempfile
import threading
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import server  # noqa: E402


class SecurityTests(unittest.TestCase):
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
        self.port = self.httpd.server_port
        self.pid = self.httpd.project_repository.create("Sec")["id"]

    def raw(self, method, path, headers=None, body=None):
        """Send a request with exact control of the path and headers."""
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        merged = {"Host": f"127.0.0.1:{self.port}", **(headers or {})}
        for key, value in merged.items():
            if value is not None:
                conn.putheader(key, value)
        payload = json.dumps(body).encode() if body is not None else b""
        conn.putheader("Content-Length", str(len(payload)))
        conn.endheaders(payload)
        response = conn.getresponse()
        data = response.read()
        conn.close()
        return response.status, dict(response.getheaders()), data

    # ---- origin / host
    def test_binds_loopback_only(self):
        self.assertEqual(self.httpd.server_address[0], "127.0.0.1")
        parser_source = (Path(server.__file__)).read_text(encoding="utf-8")
        self.assertIn('parser.error("The desktop source server only binds to loopback', parser_source)

    def test_foreign_host_rejected_for_get_and_post(self):
        for method in ("GET", "POST", "PUT", "DELETE", "HEAD"):
            status, _, _ = self.raw(method, "/api/projects", {"Host": "evil.example.com"})
            self.assertEqual(status, 403, method)
            status, _, _ = self.raw(method, "/api/projects", {"Host": f"127.0.0.1.evil.com:{self.port}"})
            self.assertEqual(status, 403, method)
            status, _, _ = self.raw(method, "/api/projects", {"Host": "127.0.0.1:1"})
            self.assertEqual(status, 403, method)

    def test_foreign_origin_rejected(self):
        for origin in ("https://evil.example.com", f"http://evil.example.com:{self.port}", "null",
                       f"http://127.0.0.1:{self.port}.evil.com"):
            status, _, _ = self.raw("POST", "/api/preferences", {"Origin": origin}, {"copyPromptOnExport": False})
            self.assertEqual(status, 403, origin)
        status, _, _ = self.raw("POST", "/api/preferences", {"Origin": f"http://127.0.0.1:{self.port}"}, {})
        self.assertEqual(status, 200)

    def test_no_permissive_cors(self):
        status, headers, _ = self.raw("GET", "/api/health", {"Origin": "https://evil.example.com"})
        self.assertEqual(status, 403)
        status, headers, _ = self.raw("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertFalse([k for k in headers if k.lower().startswith("access-control-")])
        status, _, _ = self.raw("OPTIONS", "/api/preferences")
        self.assertNotEqual(status, 200)

    # ---- static allowlist
    def test_source_and_dotfiles_are_not_served(self):
        for path in ("/server.py", "/hub.py", "/__pycache__/server.cpython-312.pyc", "/%2e%2e/start.py",
                     "/..%2fstart.py", "/..%5cstart.py", "/.env", "/../server-4173.log", "/mcp_client.py", "/brand/", "/vendor/"):
            status, _, body = self.raw("GET", path)
            self.assertIn(status, (400, 403, 404), path)
            self.assertNotIn(b"import ", body[:2000], path)
        status, _, _ = self.raw("HEAD", "/server.py")
        self.assertEqual(status, 404)
        self.assertEqual(self.raw("GET", "/")[0], 200)
        self.assertEqual(self.raw("GET", "/app.js")[0], 200)

    # ---- path traversal on media routes
    def test_media_traversal(self):
        base = f"/api/projects/{self.pid}"
        for bucket in ("assets", "media", "lib", "proxy"):
            for name in ("..%2fproject.json", "%2e%2e%2fproject.json", "..%5cproject.json",
                         "C%3A%5CWindows%5Cwin.ini", "%2fetc%2fpasswd", "..", "%2e%2e", "x%00.png"):
                status, _, body = self.raw("GET", f"{base}/{bucket}/{name}")
                self.assertIn(status, (400, 404), f"{bucket}/{name}")
                self.assertNotIn(b'"schemaVersion"', body)
        for path in (f"{base}/assets/../project.json", f"/api/projects/..%2f..%2fx/assets/a.png",
                     "/api/projects/C%3A%5Cx/assets/a.png"):
            self.assertIn(self.raw("GET", path)[0], (400, 404))

    def test_open_folder_refuses_outside_roots(self):
        with patch.object(server, "open_in_file_manager") as opener:
            for target in ("C:\\Windows", "/etc", str(Path(self.tmp.name).parent), self.tmp.name + "/../.."):
                status, _, _ = self.raw("POST", "/api/system/open-folder", None, {"path": target})
                self.assertEqual(status, 403, target)
            opener.assert_not_called()

    # ---- secrets
    def test_redact_secrets(self):
        samples = ["sk-proj-abcdefghijklmnopqrstuv", "AIzaSyA1234567890abcdefghijklmnop", "hf_abcdefghijklmnopqrstuvwx",
                   "Bearer abcdefghijklmnopqrstuvwxyz", "https://x.test/v1?key=abcdefghijklmnop1234"]
        for sample in samples:
            self.assertNotIn(sample.split()[-1], server.redact_secrets(f"failed: {sample} bad"))
        self.assertEqual(server.redact_secrets("Provider returned status 401."), "Provider returned status 401.")

    def test_error_responses_never_echo_keys(self):
        secret = "sk-proj-abcdefghijklmnopqrstuv"
        with patch.object(server.ProjectRepository, "import_image_url", side_effect=ValueError(f"upstream said {secret}")):
            status, _, body = self.raw("POST", f"/api/projects/{self.pid}/images/import-url", None, {"url": "https://x.test/a.png"})
        self.assertNotIn(secret.encode(), body)

    def test_credential_endpoints_do_not_return_key(self):
        secret = "sk-test-0123456789abcdefghij"
        self.httpd.mock_ai = True  # keeps /api/hub from fetching the live model catalog
        for path in ("/api/image-providers/replicate/credential", "/api/hub/vidlab/credential"):
            with patch.object(server, "validate_provider_credential", lambda *a, **k: None):
                status, _, body = self.raw("POST", path, None, {"apiKey": secret})
            self.assertNotIn(secret.encode(), body, path)
        for path in ("/api/providers", "/api/image-providers", "/api/video-providers", "/api/hub", "/api/preferences", "/api/health"):
            self.assertNotIn(secret.encode(), self.raw("GET", path)[2], path)

    def test_log_lines_drop_query_strings(self):
        lines = []
        with patch("http.server.BaseHTTPRequestHandler.log_message", lambda self, fmt, *a: lines.append(fmt % a)):
            self.raw("GET", "/api/health?code=SECRETCODE123&state=abc")
        self.assertTrue(lines)
        self.assertFalse(any("SECRETCODE123" in line for line in lines))

    # ---- SSRF
    def test_custom_api_base_requires_https_or_loopback(self):
        for bad in ("http://example.com/v1", "http://192.168.1.5/v1", "ftp://example.com", "https://user:pw@example.com/v1",
                    "https://example.com/v1?key=abc", "http://localhost.evil.com/v1", "file:///etc/passwd"):
            with self.assertRaises(ValueError, msg=bad):
                server.validate_custom_api_base(bad)
        for good in ("https://api.example.com/v1", "http://localhost:1234/v1", "http://127.0.0.1:1234/v1"):
            self.assertEqual(server.validate_custom_api_base(good), good)

    def test_public_url_blocks_private_hosts(self):
        for url in ("http://127.0.0.1/a.mp4", "http://localhost/a.mp4", "http://169.254.169.254/latest", "http://10.0.0.1/a",
                    "http://[::1]/a", "file:///etc/passwd", "gopher://x"):
            with self.assertRaises(ValueError, msg=url):
                server.ProjectRepository.validate_public_url(url)

    def test_video_import_checks_redirect_hops(self):
        calls = []
        real = server.ProjectRepository.validate_public_url

        def fake(value):
            calls.append(value)
            if "internal" in value:
                raise ValueError("Local or private-network URLs are not allowed.")
            return server.urllib.parse.urlparse(value)

        class Redirector(socket.socket):
            pass

        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        port = listener.getsockname()[1]

        def serve():
            conn, _ = listener.accept()
            conn.recv(4096)
            conn.sendall(b"HTTP/1.1 302 Found\r\nLocation: http://internal.test/secret\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            conn.close()

        threading.Thread(target=serve, daemon=True).start()
        self.addCleanup(listener.close)
        with patch.object(server.ProjectRepository, "validate_public_url", staticmethod(fake)):
            with self.assertRaises(ValueError):
                self.httpd.project_repository.import_video_url(self.pid, f"http://127.0.0.1:{port}/v.mp4")
        self.assertIn("http://internal.test/secret", calls)

    def test_body_size_limit_constant(self):
        self.assertLessEqual(server.MAX_BODY_BYTES, 512 * 1024 * 1024)
        status, _, _ = self.raw("POST", "/api/preferences", {"Content-Type": "application/json"}, None)
        self.assertEqual(status, 200)
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.putrequest("POST", "/api/preferences", skip_host=True)
        conn.putheader("Host", f"127.0.0.1:{self.port}")
        conn.putheader("Content-Length", str(server.MAX_BODY_BYTES + 1))
        conn.endheaders()
        self.assertEqual(conn.getresponse().status, 413)
        conn.close()

    def test_settings_whitelist_blocks_command_keys(self):
        status, _, _ = self.raw("POST", "/api/preferences", None, {"localCommand": "calc.exe", "extraArgs": "--x"})
        self.assertEqual(status, 200)
        self.assertFalse(getattr(self.httpd.credential_store, "local_command", ""))


if __name__ == "__main__":
    unittest.main()

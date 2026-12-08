"""Unit and endpoint tests for local FFmpeg video editing."""

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from functools import partial
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import hub  # noqa: E402
import server  # noqa: E402
import skills  # noqa: E402


class VideoEditCommandTests(unittest.TestCase):
    def test_command_builder_includes_trim_crop_scale_fps_rotate_speed_mute(self):
        cmd = server.build_video_edit_ffmpeg_cmd(
            "ffmpeg",
            Path("in.mp4"),
            Path("out.mp4"),
            {
                "trimStart": 1.25,
                "trimEnd": 4.75,
                "crop": {"x": 0.1, "y": 0.2, "width": 0.5, "height": 0.5},
                "rotate": 90,
                "resolution": "720p",
                "fps": 24,
                "speed": 2.0,
                "mute": True,
            },
        )
        joined = " ".join(cmd)
        self.assertIn("-ss 1.250", joined)
        self.assertIn("-t 3.500", joined)
        self.assertIn("crop=", joined)
        self.assertIn("transpose=1", joined)
        self.assertIn("scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2", joined)
        self.assertIn("setpts=PTS/2.0000", joined)
        self.assertIn("fps=24", joined)
        self.assertIn("-an", cmd)

    def test_command_builder_chains_atempo_for_extreme_speeds(self):
        cmd_fast = server.build_video_edit_ffmpeg_cmd("ffmpeg", Path("in.mp4"), Path("out.mp4"), {"speed": 4.0})
        cmd_slow = server.build_video_edit_ffmpeg_cmd("ffmpeg", Path("in.mp4"), Path("out.mp4"), {"speed": 0.25})
        self.assertIn("atempo=2.0,atempo=2.0", " ".join(cmd_fast))
        self.assertIn("atempo=0.5,atempo=0.5", " ".join(cmd_slow))


class VideoEditEndpointTests(unittest.TestCase):
    def setUp(self):
        self.ffmpeg = server.find_ffmpeg()
        if not self.ffmpeg:
            self.skipTest("FFmpeg is not installed in this test environment.")
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        handler = partial(server.CanvasRequestHandler, directory=str(server.STATIC_DIR))
        self.httpd = server.ExclusiveThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.mock_ai = True
        self.httpd.credential_store = server.MemoryCredentialStore()
        self.httpd.project_repository = server.ProjectRepository(root / "projects")
        self.httpd.video_jobs = server.VideoJobManager(self.httpd.project_repository)
        self.httpd.agent_bridge = server.AgentBridge()
        self.httpd.skills = skills.SkillLibrary(root / "own", root / "backups", home=root / "home")
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_port}"
        self.project = self.httpd.project_repository.create("Video Edit Test")

    def tearDown(self):
        if hasattr(self, "httpd"):
            self.httpd.shutdown()
            self.httpd.server_close()
            time.sleep(0.05)
        if hasattr(self, "temp"):
            self.temp.cleanup()

    def call(self, path, body):
        request = urllib.request.Request(
            self.base + path,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_video_edit_endpoint_trims_crops_resizes_and_changes_fps(self):
        raw = hub.mock_video(self.ffmpeg, "16:9")
        folder = self.httpd.project_repository.folder(self.project["id"])
        source_file = self.httpd.project_repository.store_bytes(folder, raw, ".mp4", "sample.mp4")

        status, result = self.call(
            f"/api/projects/{self.project['id']}/videos/edit",
            {
                "sourceFile": source_file,
                "name": "sample.mp4",
                "trimStart": 0.2,
                "trimEnd": 1.2,
                "crop": {"x": 0.1, "y": 0.1, "width": 0.8, "height": 0.8},
                "resolution": {"width": 480, "height": 270},
                "fps": 12,
                "mute": True,
            },
        )
        self.assertEqual(status, 200, result)
        self.assertTrue(result["sourceFile"].startswith("assets/"))
        self.assertEqual(result["width"], 480)
        self.assertEqual(result["height"], 270)
        self.assertEqual(result["fps"], 12.0)
        self.assertGreater(result["bytes"], 500)

    def test_normalize_video_for_web_converts_non_h264_to_h264_yuv420p_mp4(self):
        import subprocess

        root = Path(self.temp.name)
        mkv = root / "sample.mkv"
        proc = subprocess.run(
            [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
             "-f", "lavfi", "-i", "color=c=blue:s=321x241:d=0.6",
             "-f", "lavfi", "-i", "sine=frequency=440:duration=0.6",
             "-c:v", "mpeg4", "-c:a", "libvorbis", str(mkv)],
            capture_output=True, text=True, timeout=30, check=False,
        )
        if proc.returncode != 0:
            proc = subprocess.run(
                [self.ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                 "-f", "lavfi", "-i", "color=c=blue:s=321x241:d=0.6",
                 "-c:v", "mpeg4", str(mkv)],
                capture_output=True, text=True, timeout=30, check=False,
            )
        self.assertEqual(proc.returncode, 0, proc.stderr)

        out = server.VideoJobManager._normalize_video_for_web(mkv, self.ffmpeg)
        self.assertEqual(out.suffix.lower(), ".mp4")
        self.assertTrue(out.is_file())
        self.assertFalse(mkv.exists())
        vcodec, pix_fmt, _acodec = server.VideoJobManager._probe_video_streams(out, self.ffmpeg)
        if vcodec:
            self.assertEqual(vcodec, "h264")
            self.assertEqual(pix_fmt, "yuv420p")

        remuxed = server.VideoJobManager._normalize_video_for_web(out, self.ffmpeg)
        self.assertEqual(remuxed, out)
        self.assertTrue(remuxed.is_file())


if __name__ == "__main__":
    unittest.main()

"""/api/estimate: VidLab quote (keyed) and estimate (keyless), 60s cache, non-VidLab models."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import hub  # noqa: E402
import server  # noqa: E402

PARAMS = {"duration": {"min": 3, "max": 15, "integer": True}, "resolution": {"values": ["720p", "1080p"]},
          "aspect_ratio": {"values": ["16:9", "9:16"]}, "generate_audio": {}, "image": {}, "end_image": {}, "prompt": {}}
BODY = {"model": "vidlab:seedance-2.5", "kind": "video", "referenceCount": 1, "hasEndImage": True,
        "options": {"aspectRatio": "16:9", "resolution": "1080p", "duration": 8, "generateAudio": True, "imageMode": "first_frame"}}


def handler_cls():
    for name in dir(server):
        obj = getattr(server, name)
        if isinstance(obj, type) and hasattr(obj, "estimate_cost"):
            return obj
    raise AssertionError("no handler with estimate_cost")


class EstimateTests(unittest.TestCase):
    def setUp(self):
        hub._estimate_cache.clear()
        cls = handler_cls()
        self.cls = cls

    def run_estimate(self, body, key):
        holder = type("H", (), {"credential_store": None})()
        with patch.object(hub, "connection_key", return_value=key), patch.object(hub, "vidlab_model_params", return_value=PARAMS):
            return self.cls.estimate_cost(holder, body)

    def test_keyless_estimate_price_only(self):
        calls = []

        def fake(request, timeout=60):
            calls.append((request.full_url, request.data))
            return {"data": {"model": "seedance-2.5", "unit": "s", "units": 8, "price_usd": 4.16}}

        with patch.object(hub, "_open_json", side_effect=fake):
            result = self.run_estimate(BODY, "")
        self.assertEqual(result, {"price": 4.16})
        self.assertTrue(calls[0][0].endswith("/estimate"))
        sent = __import__("json").loads(calls[0][1])
        self.assertEqual(sent["model"], "seedance-2.5")
        self.assertEqual(sent["input"]["resolution"], "1080p")
        self.assertTrue(sent["input"]["generate_audio"])
        self.assertIn("end_image", sent["input"])

    def test_keyed_quote_and_cache(self):
        calls = []

        def fake(request, timeout=60):
            calls.append(request.full_url)
            self.assertEqual(request.get_header("Authorization"), "Bearer k")
            return {"data": {"quoted_usd": 4.16, "reserved_usd": 4.5, "estimated_seconds": 90, "available_usd": 2.0, "enough_credit": False}}

        with patch.object(hub, "_open_json", side_effect=fake):
            first = self.run_estimate(BODY, "k")
            second = self.run_estimate(BODY, "k")
        self.assertEqual(first, {"price": 4.16, "reserved": 4.5, "estimatedSeconds": 90, "enoughCredit": False, "availableUsd": 2.0})
        self.assertEqual(first, second)
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0].endswith("/generations/quote"))

    def test_non_vidlab_and_errors(self):
        self.assertEqual(self.run_estimate({"model": "comfy:abc", "kind": "image"}, ""), {"local": True})
        self.assertEqual(self.run_estimate({"model": "gemini:imagen", "kind": "image"}, ""), {})
        with patch.object(hub, "_open_json", side_effect=OSError("down")):
            self.assertEqual(self.run_estimate(BODY, ""), {})


if __name__ == "__main__":
    unittest.main()

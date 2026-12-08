"""Image generation uses official endpoints and saves results locally."""

import base64
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import server  # noqa: E402


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==")
REFERENCE = {"name": "reference", "imageDataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()}


class ImageGenerationTests(unittest.TestCase):
    def test_custom_video_api_accepts_direct_video_bytes(self):
        captured = {}

        class VideoResponse(io.BytesIO):
            class Headers:
                def get_content_type(self):
                    return "video/mp4"
            headers = Headers()

        class FakeOpener:
            def open(self, request, timeout):
                captured["request"] = request
                return VideoResponse(b"mp4-test")

        with patch.object(server.urllib.request, "build_opener", return_value=FakeOpener()):
            model, raw, mime = server.call_video_provider("custom_video", "Move slowly", [], "private-key",
                                                           "studio-model", api_base="http://127.0.0.1:8899/render")
        self.assertEqual(captured["request"].full_url, "http://127.0.0.1:8899/render")
        self.assertEqual(json.loads(captured["request"].data), {"prompt": "Move slowly", "model": "studio-model"})
        self.assertEqual((model, raw, mime), ("studio-model", b"mp4-test", "video/mp4"))

    def test_custom_video_api_polls_same_origin_job(self):
        requests = []

        class JsonResponse(io.BytesIO):
            class Headers:
                def get_content_type(self):
                    return "application/json"
            headers = Headers()

        class FakeOpener:
            def open(self, request, timeout):
                requests.append(request.full_url)
                payload = ({"status": "queued", "status_url": "http://127.0.0.1:8899/jobs/one"}
                           if len(requests) == 1 else
                           {"status": "completed", "video_base64": base64.b64encode(b"video-bytes").decode()})
                return JsonResponse(json.dumps(payload).encode())

        with patch.object(server.urllib.request, "build_opener", return_value=FakeOpener()), patch.object(server.time, "sleep"):
            _, raw, mime = server.call_video_provider("custom_video", "Pan left", [], "private-key",
                                                      api_base="http://127.0.0.1:8899/render")
        self.assertEqual(requests, ["http://127.0.0.1:8899/render", "http://127.0.0.1:8899/jobs/one"])
        self.assertEqual((raw, mime), (b"video-bytes", "video/mp4"))

    def test_custom_image_api_uses_user_base_and_model_without_bundled_weights(self):
        captured = {}

        class FakeOpener:
            def open(self, request, timeout):
                captured["request"] = request
                return io.BytesIO(json.dumps({"data": [{"b64_json": base64.b64encode(PNG).decode()}]}).encode())

        with patch.object(server.urllib.request, "build_opener", return_value=FakeOpener()):
            model, raw, mime = server.call_image_provider("custom", "A clean scene", [], "private-key",
                                                          "my-image-model", api_base="https://images.example/v1")
        self.assertEqual(captured["request"].full_url, "https://images.example/v1/images/generations")
        self.assertEqual(json.loads(captured["request"].data)["model"], "my-image-model")
        self.assertEqual(model, "my-image-model")
        self.assertEqual(raw, PNG)
        self.assertEqual(mime, "image/png")

    def test_replicate_accepts_a_model_id_and_named_guide_field(self):
        captured = {}

        def fake_open(request, timeout):
            captured["request"] = request
            return io.BytesIO(json.dumps({"status": "succeeded", "output": ["https://replicate.delivery/result.png"]}).encode())

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_open):
            url = server.replicate_prediction("owner/model", "A clear scene", [REFERENCE], "token", "input_image")
        self.assertEqual(url, "https://replicate.delivery/result.png")
        self.assertEqual(captured["request"].full_url, "https://api.replicate.com/v1/models/owner/model/predictions")
        body = json.loads(captured["request"].data)
        self.assertEqual(body["input"]["input_image"], REFERENCE["imageDataUrl"])
        self.assertEqual(body["input"]["prompt"], "A clear scene")

    def test_replicate_community_model_uses_versioned_predictions(self):
        captured = {}

        def fake_open(request, timeout):
            captured["request"] = request
            return io.BytesIO(json.dumps({"status": "succeeded", "output": "https://replicate.delivery/result.mp4"}).encode())

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_open):
            server.replicate_prediction("owner/model:12345678abcdef", "Animate", [], "token")
        self.assertEqual(captured["request"].full_url, "https://api.replicate.com/v1/predictions")
        self.assertEqual(json.loads(captured["request"].data)["version"], "12345678abcdef")

    def test_hugging_face_video_can_use_prompt_or_one_image(self):
        calls = []

        class FakeClient:
            def __init__(self, **kwargs):
                pass

            def text_to_video(self, prompt, model):
                calls.append(("text", prompt, model))
                return b"video-bytes"

            def image_to_video(self, source, prompt, model):
                calls.append(("image", source, prompt, model))
                return b"video-bytes"

        with patch("huggingface_hub.InferenceClient", FakeClient):
            model, raw, mime = server.call_video_provider("huggingface", "A moving scene", [], "hf_test")
            image_model, _, _ = server.call_video_provider("huggingface", "Move this", [REFERENCE], "hf_test")
        self.assertEqual(model, "Wan-AI/Wan2.1-T2V-1.3B")
        self.assertEqual(image_model, "Wan-AI/Wan2.2-I2V-A14B")
        self.assertEqual(calls[1][1], PNG)
        self.assertEqual(raw, b"video-bytes")
        self.assertEqual(mime, "video/mp4")

    def test_generated_video_is_saved_in_project_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            repository = server.ProjectRepository(Path(temporary))
            project_id = repository.create("Motion")['id']
            result = repository.save_generated_video(project_id, b"video", "huggingface", "video/mp4")
            self.assertEqual(repository.media_file(project_id, Path(result["sourceFile"]).name, Path(result["sourceFile"]).parts[0]).read_bytes(), b"video")
            self.assertIn(result["sourceFile"], {asset["sourceFile"] for asset in repository.list_assets(project_id)})

    def test_hugging_face_uses_text_and_single_reference_models(self):
        calls = []

        class FakeClient:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

            def text_to_image(self, prompt, model):
                calls.append(("text", prompt, model))
                return Image.new("RGB", (2, 2), "red")

            def image_to_image(self, source, prompt, model):
                calls.append(("reference", source, prompt, model))
                return Image.new("RGB", (2, 2), "blue")

        with patch("huggingface_hub.InferenceClient", FakeClient):
            text_model, text_png, mime = server.call_image_provider("huggingface", "Red studio", [], "hf_test")
            guide_model, guide_png, _ = server.call_image_provider("huggingface", "Blue studio", [REFERENCE], "hf_test")
        self.assertEqual(text_model, "black-forest-labs/FLUX.1-schnell")
        self.assertEqual(guide_model, "black-forest-labs/FLUX.2-klein-4B")
        self.assertEqual(calls[1][1], PNG)
        self.assertEqual(mime, "image/png")
        self.assertTrue(text_png.startswith(b"\x89PNG"))
        self.assertTrue(guide_png.startswith(b"\x89PNG"))
        with self.assertRaisesRegex(ValueError, "one selected image"):
            server.call_image_provider("huggingface", "Two refs", [REFERENCE, REFERENCE], "hf_test")

    def test_openai_uses_edit_endpoint_and_uploaded_reference(self):
        captured = {}

        def fake_open(request, timeout):
            captured["request"] = request
            return io.BytesIO(json.dumps({"data": [{"b64_json": base64.b64encode(PNG).decode()}]}).encode())

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_open):
            model, image, mime = server.call_image_provider("openai", "A clean composition", [REFERENCE], "test-key")
        self.assertEqual(model, "gpt-image-2.5-sunburst")
        self.assertEqual(image, PNG)
        self.assertEqual(mime, "image/png")
        self.assertEqual(captured["request"].full_url, "https://api.openai.com/v1/images/edits")
        self.assertIn(b'name="image[]"', captured["request"].data)
        self.assertIn(PNG, captured["request"].data)

    def test_recraft_uses_image_to_image_for_one_reference(self):
        captured = {}

        def fake_open(request, timeout):
            captured["request"] = request
            return io.BytesIO(json.dumps({"data": [{"b64_json": base64.b64encode(PNG).decode()}]}).encode())

        with patch.object(server.urllib.request, "urlopen", side_effect=fake_open):
            server.call_image_provider("recraft", "A clean composition", [REFERENCE], "test-key")
        self.assertTrue(captured["request"].full_url.endswith("/images/imageToImage"))
        body = json.loads(captured["request"].data)
        self.assertEqual(body["image_url"], REFERENCE["imageDataUrl"])
        self.assertEqual(body["response_format"], "b64_json")

    def test_generated_image_is_saved_in_project_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            repository = server.ProjectRepository(Path(temporary))
            project_id = repository.create("Output")['id']
            result = repository.save_generated_image(project_id, PNG, "openai")
            self.assertEqual(repository.media_file(project_id, Path(result["sourceFile"]).name, Path(result["sourceFile"]).parts[0]).read_bytes(), PNG)
            self.assertIn(result["sourceFile"], {asset["sourceFile"] for asset in repository.list_assets(project_id)})


if __name__ == "__main__":
    unittest.main()

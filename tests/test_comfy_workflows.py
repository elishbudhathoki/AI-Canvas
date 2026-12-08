"""Unit tests for ComfyUI API workflow inspection, execution, and manager auto-detection."""

import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import comfy_maps  # noqa: E402
import comfy_runner  # noqa: E402


SAMPLE_API_WORKFLOW = {
    "1": {"class_type": "LoadImage", "inputs": {"image": "input.png"}, "_meta": {"title": "Subject Image"}},
    "2": {"class_type": "CLIPTextEncode", "inputs": {"text": "old prompt", "clip": ["4", 1]}, "_meta": {"title": "Positive Prompt"}},
    "3": {"class_type": "CLIPTextEncode", "inputs": {"text": "blurry", "clip": ["4", 1]}, "_meta": {"title": "Negative Prompt"}},
    "5": {"class_type": "EmptyLatentImage", "inputs": {"width": 1024, "height": 1024, "batch_size": 1}},
    "6": {"class_type": "KSampler", "inputs": {"seed": 42, "steps": 20}},
    "7": {"class_type": "SaveImage", "inputs": {"images": ["8", 0], "filename_prefix": "ComfyUI"}},
}


class ComfyWorkflowTests(unittest.TestCase):
    def test_inspect_api_workflow_extracts_bindings_and_rejects_ui_json(self):
        info = comfy_maps.inspect_workflow_api(SAMPLE_API_WORKFLOW)
        self.assertEqual(info["nodeCount"], 6)
        self.assertEqual(info["suggestedBindings"]["promptNodeId"], "2")
        self.assertEqual(info["suggestedBindings"]["imageNodeIds"], ["1"])
        self.assertEqual(info["suggestedBindings"]["sizeNodeId"], "5")
        self.assertEqual(info["suggestedBindings"]["seedNodeIds"], ["6"])
        self.assertEqual(info["suggestedBindings"]["outputNodeId"], "7")

        with self.assertRaisesRegex(ValueError, "Export \\(API Format\\)"):
            comfy_maps.inspect_workflow_api({"nodes": [{"id": 1}], "links": []})

    def test_run_custom_workflow_uploads_image_injects_prompt_and_fetches_output(self):
        src_buf = io.BytesIO()
        Image.new("RGB", (8, 8), (20, 40, 60)).save(src_buf, format="PNG")
        out_buf = io.BytesIO()
        Image.new("RGB", (16, 9), (200, 100, 50)).save(out_buf, format="PNG")

        captured = {}

        def fake_request(base, route, data=None, content_type=None, timeout=15, limit=0):
            if route == "/upload/image":
                return json.dumps({"name": "uploaded_ref.png"}).encode()
            if route == "/prompt":
                captured["queued"] = json.loads(data.decode())["prompt"]
                return json.dumps({"prompt_id": "p-123"}).encode()
            if route == "/history/p-123":
                return json.dumps({"p-123": {"status": {"status_str": "success"},
                    "outputs": {"7": {"images": [{"filename": "res.png", "subfolder": "", "type": "output"}]}}}}).encode()
            if route.startswith("/view?"):
                return out_buf.getvalue()
            raise AssertionError(f"Unexpected route {route}")

        info = comfy_maps.inspect_workflow_api(SAMPLE_API_WORKFLOW)
        wf_def = {"workflow": SAMPLE_API_WORKFLOW, "bindings": info["suggestedBindings"]}
        with patch.object(comfy_maps, "_request", side_effect=fake_request):
            result = comfy_maps.run_custom_workflow(
                "http://127.0.0.1:8188", wf_def, prompt_text="Neon rain portrait",
                images=[src_buf.getvalue()], aspect_ratio="16:9",
            )
        self.assertEqual(result["kind"], "image")
        self.assertEqual(result["data"], out_buf.getvalue())
        self.assertEqual(captured["queued"]["1"]["inputs"]["image"], "uploaded_ref.png")
        self.assertEqual(captured["queued"]["2"]["inputs"]["text"], "Neon rain portrait")
        # 16:9 keeps the workflow's own pixel budget (1024x1024 here), snapped to multiples of 64
        self.assertEqual(captured["queued"]["5"]["inputs"]["width"], 1344)
        self.assertEqual(captured["queued"]["5"]["inputs"]["height"], 768)

    def test_missing_required_inputs_get_comfyui_defaults(self):
        comfy_maps._OBJECT_INFO.clear()
        workflow = {"12": {"class_type": "ImageScaleToTotalPixels", "inputs": {"upscale_method": "lanczos", "megapixels": 0.26, "image": ["10", 0]}}}
        spec = {"ImageScaleToTotalPixels": {"input": {"required": {
            "image": ["IMAGE", {}], "megapixels": ["FLOAT", {"default": 1.0}], "resolution_steps": ["INT", {"default": 1, "min": 1}]}}}}
        with patch.object(comfy_maps, "_request", return_value=json.dumps(spec).encode()):
            comfy_maps._fill_missing_defaults("http://127.0.0.1:8188", workflow)
        self.assertEqual(workflow["12"]["inputs"]["resolution_steps"], 1)
        self.assertEqual(workflow["12"]["inputs"]["megapixels"], 0.26)  # existing values are kept
        comfy_maps._OBJECT_INFO.clear()

    def test_rejections_name_the_node_and_input(self):
        raw = json.dumps({"error": {"message": "Prompt outputs failed validation"}, "node_errors": {"12": {"class_type": "ImageScaleToTotalPixels",
              "errors": [{"message": "Required input is missing", "details": "resolution_steps", "extra_info": {"input_name": "resolution_steps"}}]}}})
        self.assertIn("ImageScaleToTotalPixels · resolution_steps: Required input is missing", comfy_maps._explain_rejection(raw))

    def test_aspect_ratio_keeps_small_models_small(self):
        self.assertEqual(comfy_maps._aspect_dims("16:9", 512, 512), (704, 384))
        self.assertEqual(comfy_maps._aspect_dims("1:1", 832, 1216), (1024, 1024))
        self.assertEqual(comfy_maps._aspect_dims("bad", 512, 512), (512, 512))

    def test_starter_graphs_are_valid_api_workflows(self):
        import comfy_runner
        for graph in comfy_runner.starter_graphs("v1-5-pruned-emaonly-fp16.safetensors"):
            info = comfy_maps.inspect_workflow_api(graph["workflow"])
            self.assertEqual(info["suggestedBindings"]["promptNodeId"], "6")  # the positive prompt, not the negative
            self.assertTrue(info["suggestedBindings"]["outputNodeId"])
            self.assertEqual(graph["workflow"]["5"]["inputs"]["width"] if "5" in graph["workflow"] else 512, 512)

    def test_auto_detect_install_finds_portable_and_venv_layouts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "ComfyUI").mkdir()
            (root / "ComfyUI" / "main.py").write_text("# comfy", encoding="utf-8")
            (root / "python_embeded").mkdir()
            (root / "python_embeded" / "python.exe").write_text("", encoding="utf-8")
            detected = comfy_runner.ComfyUIManager.auto_detect_install(root)
            self.assertTrue(detected["mainPy"].endswith("main.py"))
            self.assertTrue(detected["pythonPath"].endswith("python.exe"))


if __name__ == "__main__":
    unittest.main()

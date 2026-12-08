"""Project assets stay reusable even after removal from the canvas."""

import base64
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
from server import ProjectRepository  # noqa: E402


class AssetLibraryTests(unittest.TestCase):
    def test_saved_assets_legacy_media_and_template_copy(self):
        with tempfile.TemporaryDirectory() as temporary:
            repository = ProjectRepository(Path(temporary))
            source_id = repository.create("Source")["id"]
            target_id = repository.create("Target")["id"]
            png = base64.b64encode(b"small image").decode("ascii")
            repository.save(source_id, {"assets": [{"id": "image-1", "type": "image",
                "name": "A useful reference.png", "src": f"data:image/png;base64,{png}"}]})
            loaded = repository.load(source_id)
            with patch.object(repository, "parse_data_url", side_effect=AssertionError("Existing media must not be rewritten")):
                repository.save(source_id, loaded["snapshot"])
            repository.save(source_id, {"assets": []})
            source_assets = repository.list_assets(source_id)
            self.assertEqual(len(source_assets), 1)
            self.assertEqual(source_assets[0]["name"], "A useful reference.png")
            self.assertTrue(source_assets[0]["sourceFile"].startswith("assets/"))
            self.assertTrue((repository.folder(source_id) / source_assets[0]["sourceFile"]).is_file())

            copied = repository.copy_asset(target_id, source_id, source_assets[0]["sourceFile"], "Copy.png")
            self.assertEqual(repository.list_assets(target_id)[0]["name"], "Copy.png")
            self.assertTrue(copied["sourceFile"].startswith("assets/"))
            self.assertTrue((repository.folder(target_id) / copied["sourceFile"]).is_file())
            self.assertEqual(repository.media_file(target_id, Path(copied["sourceFile"]).name, "assets").read_bytes(), b"small image")

            legacy = repository.folder(source_id) / "media"
            legacy.mkdir()
            (legacy / "old.mp4").write_bytes(b"legacy video")
            self.assertIn("media/old.mp4", {entry["sourceFile"] for entry in repository.list_assets(source_id)})
            self.assertEqual(repository.media_file(source_id, "old.mp4", "media").read_bytes(), b"legacy video")

    def test_cleanup_removes_only_unused_media_and_keeps_template_sources(self):
        with tempfile.TemporaryDirectory() as temporary:
            repository = ProjectRepository(Path(temporary))
            project_id = repository.create("Cleanup")['id']
            folder = repository.folder(project_id) / "assets"
            (folder / "on-canvas.png").write_bytes(b"canvas")
            (folder / "template.png").write_bytes(b"template")
            (folder / "unused.png").write_bytes(b"unused")
            (folder / "on-canvas.scrub.mp4").write_bytes(b"proxy")
            repository.save(project_id, {"assets": [{"id": "a", "type": "image", "sourceFile": "assets/on-canvas.png"}]})
            protected = ["assets/template.png"]
            self.assertEqual(repository.unused_assets_preview(project_id, protected), {"count": 1, "bytes": 6})
            self.assertEqual(repository.cleanup_unused_assets(project_id, protected), {"count": 1, "bytes": 6})
            self.assertFalse((folder / "unused.png").exists())
            self.assertTrue((folder / "on-canvas.png").exists())
            self.assertTrue((folder / "template.png").exists())
            self.assertTrue((folder / "on-canvas.scrub.mp4").exists())


if __name__ == "__main__":
    unittest.main()

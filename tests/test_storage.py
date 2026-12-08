"""Project-wise media storage: independent project folders, per-project cleanup, direct exports, and legacy migration."""

import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import server  # noqa: E402
from library import is_library_ref  # noqa: E402

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==")


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.repository = server.ProjectRepository(Path(self.temporary.name))
        self.storage = server.StorageService(self.repository)

    def tearDown(self):
        self.temporary.cleanup()

    def seed_project(self, name: str) -> tuple[str, Path]:
        project_id = self.repository.create(name)["id"]
        folder = self.repository.folder(project_id)
        (folder / "assets").mkdir(exist_ok=True)
        (folder / "media").mkdir(exist_ok=True)
        (folder / "assets" / "hero.png").write_bytes(PNG)
        (folder / "media" / "clip.mp4").write_bytes(b"video bytes")
        (folder / "media" / "clip.scrub.mp4").write_bytes(b"proxy bytes")
        (folder / "assets" / "orphan.png").write_bytes(PNG + b"orphan")
        export = folder / "exports" / "2026-01-01_00-00-00"
        export.mkdir(parents=True)
        (export / "R01A.png").write_bytes(PNG)
        (export / "prompt.md").write_text("R01A.png", encoding="utf-8")
        record = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        record["snapshot"] = {"assets": [{"id": "a", "type": "image", "sourceFile": "assets/hero.png"},
                                         {"id": "b", "type": "video", "sourceFile": "media/clip.mp4"}]}
        (folder / "project.json").write_text(json.dumps(record), encoding="utf-8")
        return project_id, folder

    def test_new_media_is_stored_per_project_and_deduped_within_project(self):
        first = self.repository.create("One")["id"]
        second = self.repository.create("Two")["id"]
        a1 = self.repository.save_generated_media(first, PNG, "image", "Take 1")
        a2 = self.repository.save_generated_media(first, PNG, "image", "Take 2")
        b1 = self.repository.save_generated_media(second, PNG, "image", "Other project")
        self.assertTrue(a1["sourceFile"].startswith("assets/"))
        self.assertEqual(a1["sourceFile"], a2["sourceFile"])  # same bytes inside one project reuse one file
        self.assertTrue((self.repository.folder(first) / a1["sourceFile"]).is_file())
        self.assertTrue((self.repository.folder(second) / b1["sourceFile"]).is_file())
        self.assertEqual(len(self.repository.library.object_keys()), 0)  # global .library is not populated

    def test_report_and_per_project_cleanup_only_touch_target_project(self):
        one, folder_one = self.seed_project("Project One")
        two, folder_two = self.seed_project("Project Two")
        report = self.storage.report()
        self.assertEqual(report["mode"], "project")
        self.assertEqual(report["unusedFiles"], 2)  # orphan.png in each project

        cleaned = self.storage.clean_project(one)
        self.assertEqual(cleaned["count"], 1)
        self.assertFalse((folder_one / "assets" / "orphan.png").exists())
        self.assertTrue((folder_two / "assets" / "orphan.png").exists())
        self.assertTrue((folder_one / "assets" / "hero.png").exists())

        cleared = self.storage.clear_project_cache(one)
        self.assertGreater(cleared["bytes"], 0)
        self.assertFalse((folder_one / "media" / "clip.scrub.mp4").exists())
        self.assertTrue((folder_two / "media" / "clip.scrub.mp4").exists())

    def test_template_protection_keeps_project_assets(self):
        project_id, folder = self.seed_project("Templates")
        protected = [f"/api/projects/{project_id}/assets/orphan.png"]
        self.assertEqual(self.storage.report(protected)["unusedFiles"], 0)
        self.assertEqual(self.storage.clean_project(project_id, protected)["count"], 0)
        self.assertTrue((folder / "assets" / "orphan.png").exists())

    def test_exports_are_stored_directly_inside_project_folder(self):
        project_id = self.repository.create("Exports")["id"]
        encoded = base64.b64encode(PNG).decode()
        files = [{"name": "R01A.png", "base64": encoded},
                 {"name": "prompt.md", "base64": base64.b64encode(b"Use R01A.png").decode()},
                 {"name": "manifest.json", "base64": base64.b64encode(json.dumps({"references": [{"filename": "R01A.png"}]}).encode()).decode()}]
        result = self.repository.export(project_id, files)
        self.assertEqual(result["linkedFiles"], 0)
        self.assertEqual(result["copiedFiles"], 1)
        exported = Path(result["folder"]) / "R01A.png"
        self.assertEqual(exported.read_bytes(), PNG)
        self.assertEqual(len(self.repository.library.object_keys()), 0)

    def test_export_accepts_at_image_and_video_citations_and_rejects_unknown(self):
        project_id = self.repository.create("At Handle Export")["id"]
        img_b64 = base64.b64encode(PNG).decode()
        vid_b64 = base64.b64encode(b"fake video bytes").decode()
        refs = [{"filename": "image1.png"}, {"filename": "image2.png"}, {"filename": "video1.mp4"}]
        manifest_b64 = base64.b64encode(json.dumps({"references": refs}).encode()).decode()
        good_prompt = base64.b64encode(b"Hero from @image1 wearing coat from @image2 matching camera motion of @video1.").decode()
        files = [
            {"name": "image1.png", "base64": img_b64},
            {"name": "image2.png", "base64": img_b64},
            {"name": "video1.mp4", "base64": vid_b64},
            {"name": "prompt.md", "base64": good_prompt},
            {"name": "manifest.json", "base64": manifest_b64},
        ]
        result = self.repository.export(project_id, files)
        self.assertEqual(result["copiedFiles"], 3)
        self.assertTrue((Path(result["folder"]) / "image1.png").is_file())
        self.assertTrue((Path(result["folder"]) / "image2.png").is_file())
        self.assertTrue((Path(result["folder"]) / "video1.mp4").is_file())
        self.assertEqual((Path(result["folder"]) / "prompt.md").read_text(encoding="utf-8"),
                         "Hero from @image1 wearing coat from @image2 matching camera motion of @video1.")

        missing_video_prompt = base64.b64encode(b"Use @image1 and @image2 only.").decode()
        files_missing = [*files[:3], {"name": "prompt.md", "base64": missing_video_prompt}, files[4]]
        with self.assertRaises(ValueError):
            self.repository.export(project_id, files_missing)

        unknown_handle_prompt = base64.b64encode(b"Use @image1, @image2, @video1 and @image3.").decode()
        files_unknown = [*files[:3], {"name": "prompt.md", "base64": unknown_handle_prompt}, files[4]]
        with self.assertRaises(ValueError):
            self.repository.export(project_id, files_unknown)

    def test_export_allows_non_contiguous_handles_when_followup_drops_one(self):
        project_id = self.repository.create("Followup Export")["id"]
        img_b64 = base64.b64encode(PNG).decode()
        vid_b64 = base64.b64encode(b"fake video bytes").decode()
        refs = [{"filename": "image1.png"}, {"filename": "image3.png"}, {"filename": "video1.mp4"}]
        manifest_b64 = base64.b64encode(json.dumps({"references": refs}).encode()).decode()
        prompt = base64.b64encode(b"Use subject from @image1, lighting from @image3, and motion from @video1.").decode()
        result = self.repository.export(project_id, [
            {"name": "image1.png", "base64": img_b64},
            {"name": "image3.png", "base64": img_b64},
            {"name": "video1.mp4", "base64": vid_b64},
            {"name": "prompt.md", "base64": prompt},
            {"name": "manifest.json", "base64": manifest_b64},
        ])
        self.assertEqual(result["copiedFiles"], 3)
        self.assertTrue((Path(result["folder"]) / "image3.png").is_file())
        self.assertFalse((Path(result["folder"]) / "image2.png").exists())

    def test_legacy_library_refs_remain_readable_and_localize_into_projects(self):
        project_id = self.repository.create("Legacy Lib")["id"]
        folder = self.repository.folder(project_id)
        key = self.repository.library.put_bytes(PNG, ".png")
        lib_ref = f"lib/{key}"
        self.assertTrue(is_library_ref(lib_ref))
        self.repository.remember_assets(folder, {lib_ref: "Hero.png"})
        record = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        record["snapshot"] = {"assets": [{"id": "a", "type": "image", "sourceFile": lib_ref, "name": "Hero.png"}]}
        (folder / "project.json").write_text(json.dumps(record), encoding="utf-8")

        self.assertEqual(self.repository.resolve_ref(folder, lib_ref).read_bytes(), PNG)
        self.assertTrue(self.storage.report()["needsLocalize"])

        migrated = self.storage.localize_library()
        self.assertEqual(migrated["migratedFiles"], 1)
        snapshot_asset = self.repository.load(project_id)["snapshot"]["assets"][0]
        self.assertTrue(snapshot_asset["sourceFile"].startswith("assets/"))
        self.assertTrue((folder / snapshot_asset["sourceFile"]).is_file())
        self.assertFalse(self.storage.report()["needsLocalize"])


if __name__ == "__main__":
    unittest.main()

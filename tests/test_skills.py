"""Local skills (Claude, Codex, Gemini, AI Canvas) and opening a project folder."""

import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from functools import partial
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import server  # noqa: E402
import skills  # noqa: E402


class SkillLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.home = root / "home"
        claude = self.home / ".claude" / "skills" / "cinematic-prompts"
        claude.mkdir(parents=True)
        (claude / "SKILL.md").write_text('---\nname: Cinematic prompts\ndescription: "Film language for prompts"\n---\n\n# Rules\nUse lens and light.\n', encoding="utf-8")
        commands = self.home / ".claude" / "commands"
        commands.mkdir(parents=True)
        (commands / "shot-list.md").write_text("# Make a shot list\nNumbered shots.\n", encoding="utf-8")
        codex = self.home / ".codex" / "skills" / "no-front-matter"
        codex.mkdir(parents=True)
        (codex / "SKILL.md").write_text("Plain body first line\nmore\n", encoding="utf-8")
        (self.home / ".claude" / "skills" / "empty-folder").mkdir()
        self.library = skills.SkillLibrary(root / "data" / "skills", root / "data" / "skill-backups", home=self.home)

    def tearDown(self):
        self.temp.cleanup()

    def test_lists_skills_and_commands_from_every_app(self):
        found = {item["name"]: item for item in self.library.list()}
        self.assertEqual(set(found), {"Cinematic prompts", "shot-list", "no-front-matter"})
        self.assertEqual(found["Cinematic prompts"]["description"], "Film language for prompts")
        self.assertEqual(found["Cinematic prompts"]["source"], "claude")
        self.assertEqual(found["shot-list"]["kind"], "command")
        self.assertEqual(found["shot-list"]["description"], "Make a shot list")
        self.assertEqual(found["no-front-matter"]["sourceLabel"], "Codex")

    def test_save_writes_the_original_and_keeps_a_backup(self):
        skill = next(item for item in self.library.list() if item["name"] == "Cinematic prompts")
        opened = self.library.read(skill["id"])
        saved = self.library.save(skill["id"], opened["content"] + "Always name the lens.\n", opened["modified"])
        original = self.home / ".claude" / "skills" / "cinematic-prompts" / "SKILL.md"
        self.assertIn("Always name the lens.", original.read_text(encoding="utf-8"))
        backup = Path(saved["backup"])
        self.assertTrue(backup.is_file())
        self.assertNotIn("Always name the lens.", backup.read_text(encoding="utf-8"))

    def test_stale_save_is_refused(self):
        skill = next(item for item in self.library.list() if item["name"] == "Cinematic prompts")
        opened = self.library.read(skill["id"])
        with self.assertRaises(RuntimeError):
            self.library.save(skill["id"], "changed", opened["modified"] - 60)

    def test_unknown_ids_and_empty_content_are_rejected(self):
        with self.assertRaises(FileNotFoundError):
            self.library.read("../../etc/passwd")
        with self.assertRaises(FileNotFoundError):
            self.library.read("0" * 16)
        skill = self.library.list()[0]
        with self.assertRaises(ValueError):
            self.library.save(skill["id"], "   ")

    def test_create_makes_an_ai_canvas_skill(self):
        created = self.library.create("Product packshots", "Clean studio rules", "Use a seamless backdrop.")
        self.assertEqual(created["source"], "canvas")
        self.assertEqual(created["name"], "Product packshots")
        self.assertIn("Use a seamless backdrop.", created["content"])
        again = self.library.create("Product packshots")
        self.assertNotEqual(again["path"], created["path"])

    def test_custom_skill_folders_load_nested_and_flat_skills(self):
        custom = Path(self.temp.name) / "my-custom-skills"
        nested = custom / "director-notes"
        nested.mkdir(parents=True)
        (nested / "SKILL.md").write_text("---\nname: Director notes\ndescription: Camera grammar\n---\n\nAlways specify lens.\n", encoding="utf-8")
        (custom / "lighting.md").write_text("# Studio lighting\nSoft key light.\n", encoding="utf-8")
        lib = skills.SkillLibrary(
            Path(self.temp.name) / "data" / "skills",
            Path(self.temp.name) / "data" / "skill-backups",
            home=self.home,
            extra_dirs=[custom],
        )
        found = {item["name"]: item for item in lib.list()}
        self.assertIn("Director notes", found)
        self.assertEqual(found["Director notes"]["source"], "custom")
        self.assertIn("lighting", found)
        self.assertEqual(found["lighting"]["source"], "custom")
        status = lib.custom_folder_status()
        self.assertEqual(len(status), 1)
        self.assertTrue(status[0]["exists"])
        self.assertEqual(status[0]["count"], 2)
        created_in_custom = lib.create("Lens grammar", "Custom lens rule", "Use 35mm anamorphic.", target_dir=str(custom))
        self.assertEqual(created_in_custom["source"], "custom")
        self.assertTrue(Path(created_in_custom["path"]).is_relative_to(custom))


class EndpointTests(unittest.TestCase):
    def setUp(self):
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
        self.project = self.httpd.project_repository.create("Test")

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        time.sleep(0.05)
        self.temp.cleanup()

    def call(self, path, body=None):
        request = urllib.request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"}, method="GET" if body is None else "POST")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_skill_round_trip(self):
        status, created = self.call("/api/skills", {"name": "Moody light", "content": "Low key."})
        self.assertEqual(status, 201, created)
        listed = self.call("/api/skills")[1]
        self.assertEqual([item["name"] for item in listed["skills"]], ["Moody light"])
        status, saved = self.call(f"/api/skills/{created['id']}", {"content": created["content"] + "\nRim light.", "modified": created["modified"]})
        self.assertEqual(status, 200, saved)
        self.assertIn("Rim light.", self.call(f"/api/skills/{created['id']}")[1]["content"])
        status, _ = self.call(f"/api/skills/{created['id']}", {"content": "x", "modified": created["modified"]})
        self.assertEqual(status, 409)

    def test_open_folder(self):
        with patch.object(server, "is_interactive_desktop", return_value=True), \
             patch.object(server, "open_in_file_manager") as opener:
            status, result = self.call(f"/api/projects/{self.project['id']}/open-folder", {})
        self.assertEqual(status, 200, result)
        self.assertTrue(result["ok"])
        opener.assert_called_once()
        self.assertTrue(Path(result["folder"]).is_dir())
        self.assertEqual(self.call("/api/projects/project-000000000000/open-folder", {})[0], 404)

    def test_open_folder_opens_directly_even_when_non_interactive(self):
        with patch.object(server, "is_interactive_desktop", return_value=False), \
             patch.object(server, "current_windows_desktop", return_value="exebox-test"), \
             patch.object(server, "open_in_file_manager") as opener:
            status, result = self.call(f"/api/projects/{self.project['id']}/open-folder", {})
        self.assertEqual(status, 200, result)
        self.assertTrue(result["ok"])
        self.assertFalse(result.get("desktopIsolated", False))
        self.assertTrue(Path(result["folder"]).is_dir())
        opener.assert_called_once()

    def test_list_dirs_endpoint(self):
        browse_root = Path(self.temp.name) / "browse-test"
        skill_sub = browse_root / "my-skills"
        (skill_sub / "portrait").mkdir(parents=True)
        (skill_sub / "portrait" / "SKILL.md").write_text("# Portrait\n", encoding="utf-8")
        (browse_root / "notes.txt").write_text("hello", encoding="utf-8")
        query = urllib.parse.urlencode({"path": str(browse_root), "includeFiles": "1"})
        status, result = self.call(f"/api/system/list-dirs?{query}")
        self.assertEqual(status, 200, result)
        self.assertEqual(Path(result["path"]), browse_root.resolve())
        self.assertEqual(result["dirs"][0]["name"], "my-skills")
        self.assertEqual(result["dirs"][0]["skillCount"], 1)
        self.assertEqual([f["name"] for f in result["files"]], ["notes.txt"])

    def test_custom_skill_folders_endpoint(self):
        self.httpd.skills = skills.SkillLibrary(
            Path(self.temp.name) / "own",
            Path(self.temp.name) / "backups",
            home=Path(self.temp.name) / "home",
            extra_dirs=lambda: [Path(p) for p in self.httpd.credential_store.get_preferences().get("customSkillFolders", [])],
        )
        custom = Path(self.temp.name) / "extra-skills"
        custom.mkdir()
        (custom / "camera.md").write_text("# Camera moves\nDolly in.\n", encoding="utf-8")
        status, result = self.call("/api/skills/folders", {"folders": [str(custom)]})
        self.assertEqual(status, 200, result)
        self.assertEqual([item["name"] for item in result["skills"]], ["camera"])
        self.assertEqual(result["customFolders"][0]["count"], 1)


if __name__ == "__main__":
    unittest.main()

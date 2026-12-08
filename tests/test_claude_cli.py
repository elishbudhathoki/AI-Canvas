"""Claude (your subscription) prompt writer: runs the user's own Claude Code CLI safely."""

import base64
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import claude_cli  # noqa: E402
import server  # noqa: E402

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==")


class ClaudeCliTests(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.TemporaryDirectory()
        self.addCleanup(self.home.cleanup)

    def run_writer(self, envelope, returncode=0, session=None):
        captured = {}

        def fake_run(command, **kwargs):
            captured["command"] = command
            captured["env"] = kwargs["env"]
            captured["input"] = kwargs["input"]
            captured["cwd"] = kwargs["cwd"]
            captured["files"] = sorted(path.name for path in Path(kwargs["cwd"]).rglob("*.png"))
            return subprocess.CompletedProcess(command, returncode, stdout=json.dumps(envelope), stderr="")

        payload = {"model": "default", "objective": "Hero shot", "draftingInstructions": "",
                   "references": [{"filename": "Image 1", "instruction": "use the jacket, not the logo",
                                   "imageDataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()}]}
        if session:
            payload["sessionId"] = session
        with patch.object(claude_cli, "find_cli", return_value=Path("claude")), \
                patch.object(claude_cli.subprocess, "run", side_effect=fake_run), \
                patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-should-not-leak", "LOCALAPPDATA": self.home.name}):
            result = claude_cli.write_prompt(payload, server.SYSTEM_INSTRUCTIONS, server.OUTPUT_SCHEMA)
        return result, captured

    def test_runs_headless_read_only_on_the_subscription(self):
        envelope = {"type": "result", "is_error": False, "session_id": "s1",
                    "result": '```json\n{"summary": "s", "finalPrompt": "Image 1 jacket, no logo, rim light", "references": []}\n```'}
        result, captured = self.run_writer(envelope)
        self.assertEqual(result["finalPrompt"], "Image 1 jacket, no logo, rim light")
        self.assertIn("-p", captured["command"])
        self.assertEqual(captured["command"][captured["command"].index("--allowedTools") + 1], "Read")
        self.assertNotIn("--model", captured["command"])  # plan default
        self.assertNotIn("ANTHROPIC_API_KEY", captured["env"])  # subscription, not API billing
        self.assertEqual(captured["files"], ["Image_1.png"])  # references are real files Claude can Read
        self.assertIn("use the jacket, not the logo", captured["input"])

    def test_follow_ups_resume_the_same_claude_session(self):
        envelope = {"is_error": False, "session_id": "0f3c9a2e-1111-4222-8333-944455556666",
                    "result": '{"summary": "s", "finalPrompt": "more cinematic", "references": []}'}
        first, captured = self.run_writer(envelope)
        self.assertNotIn("--resume", captured["command"])
        self.assertEqual(first["responseId"], envelope["session_id"])
        stable = captured["cwd"]
        _, captured = self.run_writer(envelope, session=first["responseId"])
        self.assertEqual(captured["command"][captured["command"].index("--resume") + 1], envelope["session_id"])
        self.assertEqual(captured["cwd"], stable)  # Claude keeps sessions per folder
        _, captured = self.run_writer(envelope, session="x; rm -rf /")
        self.assertNotIn("--resume", captured["command"])  # only real session ids are passed on

    def test_sign_in_and_limit_errors_are_explained(self):
        with self.assertRaisesRegex(RuntimeError, "isn't signed in"):
            self.run_writer({"is_error": True, "result": "Invalid API key · Please run /login"}, returncode=1)
        with self.assertRaisesRegex(RuntimeError, "usage limit"):
            self.run_writer({"is_error": True, "result": "Claude AI usage limit reached"}, returncode=1)

    def test_missing_cli_is_reported(self):
        with patch.object(claude_cli, "find_cli", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "isn't installed"):
                claude_cli.write_prompt({"references": []}, "", {})

    def test_summary_only_chat_reply_is_accepted(self):
        parsed = claude_cli.extract_json('{"summary": "Here are 3 lighting ideas.", "finalPrompt": ""}')
        self.assertEqual(parsed["summary"], "Here are 3 lighting ideas.")
        self.assertEqual(parsed["finalPrompt"], "")
        with self.assertRaises(ValueError):
            claude_cli.extract_json('{"summary": "  ", "finalPrompt": ""}')

    def test_unescaped_quotes_and_newlines_are_recovered(self):
        broken = '{"summary": "Used "cinematic" lighting.", "finalPrompt": "Line 1\nMan from Image 1 beside Yamuna River in Image 2, wearing a "golden" cloak."}'
        parsed = claude_cli.extract_json(broken)
        self.assertIn('Used "cinematic" lighting.', parsed["summary"])
        self.assertIn('wearing a "golden" cloak.', parsed["finalPrompt"])

    def test_prose_with_curly_braces_and_alias_keys_are_handled(self):
        messy = 'Note {ignore me} here is the JSON:\n{"summary": "Ready.", "final_prompt": "Wide shot at dusk"}\nDone.'
        parsed = claude_cli.extract_json(messy)
        self.assertEqual(parsed["summary"], "Ready.")
        self.assertEqual(parsed["finalPrompt"], "Wide shot at dusk")

    def test_markdown_fallback_without_json_extracts_prompt(self):
        md = "I combined Image 1's portrait with Image 2's riverbank.\n\n**Prompt**\nPortrait from Image 1 standing by the glowing river bank of Image 2 at golden hour."
        parsed = claude_cli.extract_json(md)
        self.assertIn("combined Image 1", parsed["summary"])
        self.assertEqual(parsed["finalPrompt"], "Portrait from Image 1 standing by the glowing river bank of Image 2 at golden hour.")

    def test_max_turns_empty_result_reports_clear_error(self):
        with self.assertRaisesRegex(RuntimeError, "turn limit"):
            self.run_writer({"is_error": False, "subtype": "error_max_turns", "result": ""})


if __name__ == "__main__":
    unittest.main()

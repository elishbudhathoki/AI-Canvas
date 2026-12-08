import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototype"))
import hub  # noqa: E402


def run(params, options, references=()):
    sent = {}

    def fake_open(request, timeout=60):
        if request.get_method() == "POST":
            sent["body"] = json.loads(request.data)
        return {"data": {"id": "gen-1234", "status": "succeeded", "outputs": [{"url": "https://cdn.example/out.mp4"}]}}

    with patch.object(hub, "_open_json", side_effect=fake_open), patch.object(hub, "vidlab_model_params", return_value=params):
        hub.run_vidlab("key", "m", "a prompt", list(references), options)
    return sent["body"]["input"]


FULL = {"prompt": {}, "aspect_ratio": {"values": ["16:9"]}, "resolution": {"values": ["720p"]}, "duration": {"min": 3, "max": 10},
        "generate_audio": {"values": [True, False]}, "seed": {"integer": True}, "negative_prompt": {}, "n": {"max": 4},
        "quality": {"values": ["high"]}, "image_mode": {"values": ["first_frame", "reference"]}, "end_image": {}, "images": {"max": 4}}


class OptionMappingTests(unittest.TestCase):
    def test_every_option_maps_to_its_input_key(self):
        fields = run(FULL, {"aspectRatio": "16:9", "resolution": "720p", "duration": 8, "generateAudio": False, "seed": 42,
                            "negativePrompt": "blur", "n": 2, "quality": "high", "imageMode": "first_frame",
                            "endImage": "data:image/png;base64,END"}, ["data:image/png;base64,S"])
        self.assertEqual(fields, {"prompt": "a prompt", "aspect_ratio": "16:9", "resolution": "720p", "duration": 8, "generate_audio": False,
                                  "seed": 42, "negative_prompt": "blur", "n": 2, "quality": "high", "image_mode": "first_frame",
                                  "end_image": "data:image/png;base64,END", "images": ["data:image/png;base64,S"]})

    def test_keys_the_model_does_not_list_are_dropped(self):
        fields = run({"prompt": {}, "aspect_ratio": {}}, {"aspectRatio": "9:16", "resolution": "1080p", "generateAudio": True, "seed": 1, "endImage": "x"})
        self.assertEqual(fields, {"prompt": "a prompt", "aspect_ratio": "9:16"})

    def test_unset_options_are_not_sent(self):
        self.assertEqual(run(FULL, {}), {"prompt": "a prompt"})

    def test_false_audio_and_zero_seed_survive(self):
        fields = run(FULL, {"generateAudio": False, "seed": 0})
        self.assertIs(fields["generate_audio"], False)
        self.assertEqual(fields["seed"], 0)

    def test_catalog_entries_carry_params(self):
        raw = {"data": [{"id": "vid-1", "kind": "video", "name": "Vid", "params": {"prompt": {}, "duration": {"min": 2, "max": 6}}}]}
        with patch.object(hub, "_open_json", return_value=raw), patch.dict(hub._vidlab_cache, {"at": 0.0, "models": []}):
            models = hub.vidlab_live_models()
        self.assertEqual(models[0]["params"]["duration"], {"min": 2, "max": 6})


if __name__ == "__main__":
    unittest.main()

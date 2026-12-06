import array
import json
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import local_worker as worker


class FakeEngine:
    def __init__(self, fail_language=None):
        self.fail_language = fail_language
        self.translation_targets = []
        self.synthesis_targets = []
        self.released_translation = False
        self.released_tts = False

    def transcribe(self, audio_path):
        self.audio_path = audio_path
        return [
            {"start": 0.1, "end": 0.7, "text": "Hello there."},
            {"start": 0.8, "end": 1.4, "text": "How are you?"},
        ], "en"

    def translate(self, segments, target_code, source_code):
        self.translation_targets.append((target_code, source_code))
        return [f"{target_code}:{segment['text']}" for segment in segments]

    def release_translation(self):
        self.released_translation = True

    def synthesize(self, segments, translated_texts, target_code, source_code, audio_path, duration):
        self.synthesis_targets.append(target_code)
        if target_code == self.fail_language:
            raise worker.LocalPipelineError("test failure")
        return array.array("f", [0.05] * 1600), worker.OUTPUT_SAMPLE_RATE

    def release_tts(self):
        self.released_tts = True


def make_cache(root):
    specs = {
        "Systran/faster-whisper-small": ["model.bin"],
        "google/madlad400-3b-mt": ["config.json", "spiece.model", "model.safetensors"],
        "Qwen/Qwen3-TTS-12Hz-0.6B-Base": ["config.json", "model.safetensors"],
    }
    for repo_id, files in specs.items():
        encoded = "models--" + repo_id.replace("/", "--")
        snapshot = root / encoded / "snapshots" / "test-revision"
        snapshot.mkdir(parents=True)
        for name in files:
            (snapshot / name).write_bytes(b"cached-test-marker")
        refs = root / encoded / "refs"
        refs.mkdir()
        (refs / "main").write_text("test-revision", encoding="utf-8")


def write_test_wav(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(worker.OUTPUT_SAMPLE_RATE)
        wav.writeframes(array.array("h", [0] * 24_000).tobytes())


class CachedModelTests(unittest.TestCase):
    def test_resolves_complete_snapshots_only_from_disk(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            make_cache(cache)
            paths = worker.resolve_model_paths(cache)
            self.assertTrue(paths.asr.joinpath("model.bin").is_file())
            self.assertTrue(paths.translation.joinpath("model.safetensors").is_file())
            self.assertTrue(paths.tts.joinpath("model.safetensors").is_file())

    def test_missing_model_fails_without_attempting_download(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(worker.LocalPipelineError, "no se descargará"):
                worker.resolve_cached_snapshot(Path(directory), worker.MODEL_REPOS["asr"])

    def test_language_validation_rejects_duplicates_and_unknown_codes(self):
        with self.assertRaisesRegex(worker.LocalPipelineError, "duplicados"):
            worker._validate_languages(["es", "es"])
        with self.assertRaisesRegex(worker.LocalPipelineError, "no admitidos"):
            worker._validate_languages(["es", "de"])


class LocalJobTests(unittest.TestCase):
    def test_local_job_writes_five_tracks_and_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            cache = root / "hub"
            make_cache(cache)
            video = root / "input.mp4"
            video.write_bytes(b"test video placeholder")
            output = root / "output"
            engine = FakeEngine()

            def fake_extract(source, audio_path):
                write_test_wav(audio_path)

            with patch.object(worker, "_extract_audio", side_effect=fake_extract):
                result = worker.run_local_job(video, output, cache, engine=engine)

            self.assertEqual(result, output.resolve())
            manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["status"], "local_ready")
            self.assertEqual(manifest["mode"], "offline_local_only")
            self.assertFalse(manifest["production"])
            self.assertFalse(manifest["aws_used"])
            self.assertEqual(manifest["target_languages"], ["en", "es", "pt", "zh", "fr"])
            self.assertEqual(set(manifest["tracks"]), {"en", "es", "pt", "zh", "fr"})
            self.assertEqual(engine.synthesis_targets, ["en", "es", "pt", "zh", "fr"])
            self.assertTrue(engine.released_translation)
            self.assertTrue(engine.released_tts)
            for code in worker.DEFAULT_LANGUAGES:
                track = output / "tracks" / f"{code}.wav"
                self.assertTrue(track.is_file())
                with wave.open(str(track), "rb") as wav:
                    self.assertEqual(wav.getframerate(), worker.OUTPUT_SAMPLE_RATE)
                    self.assertEqual(wav.getnchannels(), 1)
                    self.assertEqual(wav.getsampwidth(), 2)

    def test_failure_removes_staging_and_never_marks_job_ready(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            cache = root / "hub"
            make_cache(cache)
            video = root / "input.mp4"
            video.write_bytes(b"test video placeholder")
            output = root / "output"
            engine = FakeEngine(fail_language="pt")

            def fake_extract(source, audio_path):
                write_test_wav(audio_path)

            with patch.object(worker, "_extract_audio", side_effect=fake_extract):
                with self.assertRaisesRegex(worker.LocalPipelineError, "test failure"):
                    worker.run_local_job(video, output, cache, languages=["es", "pt"], engine=engine)

            self.assertFalse(output.exists())
            self.assertEqual(list(root.glob(".output.staging-*")), [])

    def test_existing_output_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            video = root / "input.mp4"
            video.write_bytes(b"test video placeholder")
            output = root / "output"
            output.mkdir()
            with self.assertRaisesRegex(worker.LocalPipelineError, "ya existe"):
                worker.run_local_job(video, output, root / "hub")


if __name__ == "__main__":
    unittest.main()

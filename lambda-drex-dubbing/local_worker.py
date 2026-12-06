#!/usr/bin/env python3
"""Offline-only local dubbing runner for Drex experiments.

This tool accepts a local video file and writes one WAV per target language plus
an audit manifest. It deliberately has no AWS, HTTP, queue, or Drex UI client.
All model loading uses explicit local snapshot paths and local_files_only=True.
"""
from __future__ import annotations

import argparse
import array
import gc
import json
import math
import os
import shutil
import subprocess
import sys
import uuid
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

LANGUAGE_NAMES = {
    "en": "English",
    "es": "Spanish",
    "pt": "Portuguese",
    "zh": "Chinese",
    "fr": "French",
}
DEFAULT_LANGUAGES = ("en", "es", "pt", "zh", "fr")
MODEL_REPOS = {
    "asr": "Systran/faster-whisper-small",
    "translation": "google/madlad400-3b-mt",
    "tts": "Qwen/Qwen3-TTS-12Hz-0.6B-Base",
}
OUTPUT_SAMPLE_RATE = 16_000


class LocalPipelineError(RuntimeError):
    """A local prerequisite or processing stage failed safely."""


@dataclass(frozen=True)
class ModelPaths:
    asr: Path
    translation: Path
    tts: Path


def default_cache_root() -> Path:
    """Return the existing HF hub cache location without creating/downloading it."""
    explicit = os.environ.get("HF_HUB_CACHE")
    if explicit:
        return Path(explicit).expanduser()
    hf_home = os.environ.get("HF_HOME")
    if hf_home:
        return Path(hf_home).expanduser() / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def _snapshot_has_files(snapshot: Path, repo_id: str) -> bool:
    if not snapshot.is_dir():
        return False
    if repo_id == MODEL_REPOS["asr"]:
        return (snapshot / "model.bin").is_file()
    if not (snapshot / "config.json").is_file():
        return False
    has_weights = any(snapshot.glob("*.safetensors")) or any(snapshot.glob("*.bin"))
    if repo_id == MODEL_REPOS["translation"]:
        return has_weights and (snapshot / "spiece.model").is_file()
    return has_weights


def resolve_cached_snapshot(cache_root: Path | str, repo_id: str) -> Path:
    """Resolve only an existing, complete local HF snapshot; never call the hub."""
    root = Path(cache_root).expanduser()
    encoded = "models--" + repo_id.replace("/", "--")
    repo_dir = root / encoded
    snapshots_dir = repo_dir / "snapshots"
    if not snapshots_dir.is_dir():
        raise LocalPipelineError(
            f"No encuentro el modelo cacheado {repo_id} en {root}; no se descargará."
        )

    candidates: list[Path] = []
    ref = repo_dir / "refs" / "main"
    if ref.is_file():
        revision = ref.read_text(encoding="utf-8").strip()
        if revision:
            candidates.append(snapshots_dir / revision)
    candidates.extend(
        sorted(
            (path for path in snapshots_dir.iterdir() if path.is_dir()),
            key=lambda path: path.stat().st_mtime,
            reverse=True,
        )
    )
    seen: set[Path] = set()
    for candidate in candidates:
        resolved = candidate.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        if _snapshot_has_files(candidate, repo_id):
            return candidate
    raise LocalPipelineError(
        f"El caché de {repo_id} está incompleto en {repo_dir}; no se descargarán pesos."
    )


def resolve_model_paths(cache_root: Path | str) -> ModelPaths:
    root = Path(cache_root)
    return ModelPaths(
        asr=resolve_cached_snapshot(root, MODEL_REPOS["asr"]),
        translation=resolve_cached_snapshot(root, MODEL_REPOS["translation"]),
        tts=resolve_cached_snapshot(root, MODEL_REPOS["tts"]),
    )


def _validate_languages(languages: Sequence[str]) -> tuple[str, ...]:
    normalized = tuple(str(code).strip().lower() for code in languages)
    if not normalized:
        raise LocalPipelineError("Indica al menos un idioma de destino.")
    if len(set(normalized)) != len(normalized):
        raise LocalPipelineError("La lista de idiomas contiene duplicados.")
    unknown = [code for code in normalized if code not in LANGUAGE_NAMES]
    if unknown:
        raise LocalPipelineError(
            "Idiomas no admitidos: " + ", ".join(unknown) + ". Usa en, es, pt, zh o fr."
        )
    return normalized


def _extract_audio(video_path: Path, audio_path: Path) -> None:
    """Extract mono 16 kHz PCM locally. ffmpeg is invoked with no network inputs."""
    command = [
        "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(video_path),
        "-vn", "-ac", "1", "-ar", str(OUTPUT_SAMPLE_RATE),
        "-c:a", "pcm_s16le", str(audio_path),
    ]
    try:
        subprocess.run(command, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=3600)
    except FileNotFoundError as exc:
        raise LocalPipelineError("No encuentro ffmpeg en este equipo.") from exc
    except subprocess.TimeoutExpired as exc:
        raise LocalPipelineError("La extracción de audio superó una hora.") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or b"").decode("utf-8", "ignore")[-500:]
        raise LocalPipelineError(f"ffmpeg no pudo extraer el audio: {detail}") from exc
    if not audio_path.is_file() or audio_path.stat().st_size <= 44:
        raise LocalPipelineError("El vídeo no produjo una pista de audio utilizable.")


def _wav_duration(path: Path) -> float:
    try:
        with wave.open(str(path), "rb") as wav:
            rate = wav.getframerate()
            frames = wav.getnframes()
            if rate <= 0 or frames <= 0:
                raise LocalPipelineError("La pista de audio está vacía.")
            return frames / rate
    except (wave.Error, OSError) as exc:
        raise LocalPipelineError("No pude leer la pista WAV extraída.") from exc


def _write_pcm16_mono(path: Path, samples: Iterable[float], sample_rate: int) -> None:
    """Write a mono PCM16 WAV using stdlib wave; normalize only if it would clip."""
    if sample_rate <= 0:
        raise LocalPipelineError("La síntesis devolvió una frecuencia de muestreo inválida.")
    values = array.array("f", (float(value) for value in samples))
    if not values:
        raise LocalPipelineError("La síntesis no produjo muestras de audio.")
    peak = max(abs(value) for value in values)
    scale = (0.98 / peak) if peak > 0.98 else 1.0
    pcm = array.array(
        "h",
        (max(-32768, min(32767, int(round(value * scale * 32767)))) for value in values),
    )
    if sys.byteorder != "little":
        pcm.byteswap()
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(int(sample_rate))
        wav.writeframes(pcm.tobytes())


class LocalModelEngine:
    """CPU-only Faster-Whisper, MADLAD-400 and Qwen-TTS adapters."""

    def __init__(self, paths: ModelPaths, cpu_threads: int = 4) -> None:
        self.paths = paths
        self.cpu_threads = max(1, int(cpu_threads))
        self._translation_model: Any = None
        self._translation_tokenizer: Any = None
        self._tts_model: Any = None
        self._tts_prompt: Any = None

    def transcribe(self, audio_path: Path) -> tuple[list[dict[str, Any]], str]:
        try:
            from faster_whisper import WhisperModel
            import numpy as np
        except ImportError as exc:
            raise LocalPipelineError("Falta faster-whisper en el entorno Python local ya instalado.") from exc
        model = None
        try:
            model = WhisperModel(
                str(self.paths.asr),
                device="cpu",
                compute_type="int8",
                cpu_threads=self.cpu_threads,
                local_files_only=True,
            )
            with wave.open(str(audio_path), "rb") as wav:
                if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getframerate() != OUTPUT_SAMPLE_RATE:
                    raise LocalPipelineError("El audio para Whisper debe ser PCM mono de 16 kHz.")
                pcm = wav.readframes(wav.getnframes())
            audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
            iterator, info = model.transcribe(
                audio,
                beam_size=5,
            )
            segments = [
                {
                    "start": max(0.0, float(segment.start)),
                    "end": max(0.0, float(segment.end)),
                    "text": str(segment.text).strip(),
                }
                for segment in iterator
                if str(segment.text).strip()
            ]
            if not segments:
                raise LocalPipelineError("Whisper no detectó voz reconocible en el clip.")
            return segments, str(getattr(info, "language", "") or "und").lower()
        except LocalPipelineError:
            raise
        except Exception as exc:
            raise LocalPipelineError(f"Falló Faster-Whisper local: {exc}") from exc
        finally:
            if model is not None:
                del model
            gc.collect()

    def _load_translation(self) -> tuple[Any, Any, Any]:
        if self._translation_model is not None:
            import torch
            return self._translation_tokenizer, self._translation_model, torch
        try:
            import torch
            from transformers import AutoModelForSeq2SeqLM, AutoTokenizer
        except ImportError as exc:
            raise LocalPipelineError("Faltan Transformers/PyTorch en el entorno local ya instalado.") from exc
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        try:
            tokenizer = AutoTokenizer.from_pretrained(
                str(self.paths.translation), local_files_only=True
            )
            model = AutoModelForSeq2SeqLM.from_pretrained(
                str(self.paths.translation),
                local_files_only=True,
                torch_dtype=torch.float16,
                low_cpu_mem_usage=True,
            )
            model.eval()
        except Exception as exc:
            raise LocalPipelineError(f"No pude abrir MADLAD-400 desde el caché local: {exc}") from exc
        self._translation_tokenizer = tokenizer
        self._translation_model = model
        return tokenizer, model, torch

    def translate(
        self, segments: Sequence[dict[str, Any]], target_code: str, source_code: str
    ) -> list[str]:
        texts = [str(segment.get("text", "")).strip() for segment in segments]
        if source_code == target_code:
            return texts
        tokenizer, model, torch = self._load_translation()
        translated: list[str] = []
        try:
            with torch.inference_mode():
                for text in texts:
                    prompt = f"<2{target_code}> {text}"
                    inputs = tokenizer(prompt, return_tensors="pt", truncation=True, max_length=512)
                    outputs = model.generate(
                        **inputs,
                        max_new_tokens=256,
                        num_beams=4,
                    )
                    result = tokenizer.decode(outputs[0], skip_special_tokens=True).strip()
                    if not result:
                        raise LocalPipelineError(
                            f"MADLAD devolvió una traducción vacía para {target_code}."
                        )
                    translated.append(result)
        except LocalPipelineError:
            raise
        except Exception as exc:
            raise LocalPipelineError(f"Falló la traducción local a {target_code}: {exc}") from exc
        return translated

    def release_translation(self) -> None:
        if self._translation_model is not None:
            del self._translation_model
            self._translation_model = None
        if self._translation_tokenizer is not None:
            del self._translation_tokenizer
            self._translation_tokenizer = None
        gc.collect()

    def _load_tts(self) -> tuple[Any, Any, Any, Any]:
        if self._tts_model is not None:
            import numpy as np
            import torch
            import soundfile as sf
            from scipy.signal import resample_poly
            return self._tts_model, np, torch, (sf, resample_poly)
        try:
            import numpy as np
            import soundfile as sf
            import torch
            from qwen_tts import Qwen3TTSModel
            from scipy.signal import resample_poly
        except ImportError as exc:
            raise LocalPipelineError("Faltan Qwen3-TTS, NumPy, SciPy o SoundFile en el entorno local ya instalado.") from exc
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        try:
            model = Qwen3TTSModel.from_pretrained(
                str(self.paths.tts),
                device_map="cpu",
                dtype=torch.float32,
                attn_implementation="eager",
                local_files_only=True,
            )
            self._tts_model = model
        except Exception as exc:
            raise LocalPipelineError(f"No pude abrir Qwen3-TTS Base desde el caché local: {exc}") from exc
        return self._tts_model, np, torch, (sf, resample_poly)

    @staticmethod
    def _make_reference(
        audio_path: Path, segments: Sequence[dict[str, Any]], sf: Any, np: Any
    ) -> tuple[tuple[Any, int], str | None]:
        with sf.SoundFile(str(audio_path)) as source:
            sample_rate = int(source.samplerate)
            audio = source.read(dtype="float32", always_2d=False)
        if getattr(audio, "ndim", 1) > 1:
            audio = audio.mean(axis=1)
        candidates = []
        for segment in segments:
            start = max(0.0, float(segment.get("start", 0.0)))
            end = max(start, float(segment.get("end", start)))
            duration = min(8.0, end - start)
            text = str(segment.get("text", "")).strip()
            if duration > 0.25:
                candidates.append((duration, start, end, text))
        if not candidates:
            raise LocalPipelineError("No hay una frase adecuada como referencia de voz para Qwen.")
        duration, start, end, text = max(candidates, key=lambda item: item[0])
        start_sample = min(len(audio), int(start * sample_rate))
        end_sample = min(len(audio), int(min(end, start + 8.0) * sample_rate))
        reference = np.asarray(audio[start_sample:end_sample], dtype=np.float32)
        if reference.size == 0:
            raise LocalPipelineError("La referencia de voz quedó vacía.")
        # Pass transcript only if its full utterance fits in the selected reference window.
        reference_text = text if end - start <= 8.0 else None
        return (reference, sample_rate), reference_text

    def synthesize(
        self,
        segments: Sequence[dict[str, Any]],
        translated_texts: Sequence[str],
        target_code: str,
        source_code: str,
        audio_path: Path,
        duration: float,
    ) -> tuple[Any, int]:
        model, np, torch, audio_libs = self._load_tts()
        sf, resample_poly = audio_libs
        if self._tts_prompt is None:
            reference_audio, reference_text = self._make_reference(audio_path, segments, sf, np)
            try:
                self._tts_prompt = model.create_voice_clone_prompt(
                    ref_audio=reference_audio,
                    ref_text=reference_text,
                    x_vector_only_mode=not bool(reference_text),
                )
            except Exception as exc:
                raise LocalPipelineError(f"No pude preparar la referencia de voz Qwen: {exc}") from exc
        track_length = max(1, int(math.ceil(duration * OUTPUT_SAMPLE_RATE)))
        track = np.zeros(track_length, dtype=np.float32)
        try:
            with torch.inference_mode():
                for index, (segment, text) in enumerate(zip(segments, translated_texts), start=1):
                    text = str(text).strip()
                    if not text:
                        continue
                    try:
                        wavs, sample_rate = model.generate_voice_clone(
                            text=text,
                            language=LANGUAGE_NAMES[target_code],
                            voice_clone_prompt=self._tts_prompt,
                            non_streaming_mode=True,
                        )
                    except Exception as exc:
                        raise LocalPipelineError(
                            f"Falló Qwen al sintetizar el segmento {index} en {target_code}: {exc}"
                        ) from exc
                    generated = np.asarray(wavs[0], dtype=np.float32).squeeze()
                    if generated.ndim > 1:
                        generated = generated.mean(axis=0)
                    if int(sample_rate) != OUTPUT_SAMPLE_RATE:
                        divisor = math.gcd(int(sample_rate), OUTPUT_SAMPLE_RATE)
                        generated = resample_poly(
                            generated,
                            OUTPUT_SAMPLE_RATE // divisor,
                            int(sample_rate) // divisor,
                        ).astype(np.float32, copy=False)
                    start = max(0.0, float(segment.get("start", 0.0)))
                    offset = int(start * OUTPUT_SAMPLE_RATE)
                    if offset >= track_length:
                        continue
                    count = min(len(generated), track_length - offset)
                    if count > 0:
                        track[offset : offset + count] += generated[:count]
                    del wavs, generated
        except LocalPipelineError:
            raise
        except Exception as exc:
            raise LocalPipelineError(f"Falló la síntesis local a {target_code}: {exc}") from exc
        return track, OUTPUT_SAMPLE_RATE

    def release_tts(self) -> None:
        if self._tts_model is not None:
            del self._tts_model
            self._tts_model = None
        self._tts_prompt = None
        gc.collect()


def run_local_job(
    input_video: Path | str,
    output_dir: Path | str,
    cache_root: Path | str | None = None,
    languages: Sequence[str] = DEFAULT_LANGUAGES,
    *,
    engine: Any = None,
    progress: Callable[[str, str], None] | None = None,
) -> Path:
    """Run a complete local-only job and atomically publish its local artifact folder."""
    source = Path(input_video).expanduser().resolve()
    final_dir = Path(output_dir).expanduser().resolve()
    if not source.is_file():
        raise LocalPipelineError(f"No existe el vídeo de entrada: {source}")
    targets = _validate_languages(languages)
    if final_dir.exists():
        raise LocalPipelineError(f"La carpeta de salida ya existe; no la sobrescribiré: {final_dir}")
    final_dir.parent.mkdir(parents=True, exist_ok=True)

    paths = resolve_model_paths(cache_root or default_cache_root())
    worker = engine if engine is not None else LocalModelEngine(paths)
    stage_dir = final_dir.parent / f".{final_dir.name}.staging-{uuid.uuid4().hex}"
    stage_dir.mkdir(parents=False, exist_ok=False)
    audio_path = stage_dir / "source_mono_16k.wav"

    def report(stage: str, detail: str) -> None:
        if progress is not None:
            progress(stage, detail)

    try:
        # Fail closed: all model loaders below receive local snapshot paths and
        # local_files_only=True; the worker has no AWS or HTTP code path.
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        report("extracting_audio", "Extrayendo y normalizando audio localmente.")
        _extract_audio(source, audio_path)
        duration = _wav_duration(audio_path)
        report("transcribing", "Transcribiendo con Faster-Whisper small en CPU.")
        segments, source_language = worker.transcribe(audio_path)
        if not segments:
            raise LocalPipelineError("No se generaron segmentos de voz.")

        translations: dict[str, list[str]] = {}
        for target in targets:
            report("translating", f"Traduciendo a {LANGUAGE_NAMES[target]} con MADLAD-400.")
            translations[target] = worker.translate(segments, target, source_language)
            if len(translations[target]) != len(segments):
                raise LocalPipelineError(f"MADLAD devolvió un número incorrecto de segmentos para {target}.")
        if hasattr(worker, "release_translation"):
            worker.release_translation()

        tracks_dir = stage_dir / "tracks"
        tracks_dir.mkdir()
        track_files: dict[str, str] = {}
        for target in targets:
            report("synthesizing", f"Generando la pista {LANGUAGE_NAMES[target]} con Qwen3-TTS Base.")
            samples, sample_rate = worker.synthesize(
                segments, translations[target], target, source_language, audio_path, duration
            )
            filename = f"{target}.wav"
            _write_pcm16_mono(tracks_dir / filename, samples, int(sample_rate))
            track_files[target] = f"tracks/{filename}"
        if hasattr(worker, "release_tts"):
            worker.release_tts()

        manifest = {
            "status": "local_ready",
            "mode": "offline_local_only",
            "production": False,
            "aws_used": False,
            "input_name": source.name,
            "duration_seconds": round(duration, 3),
            "source_language": source_language,
            "target_languages": list(targets),
            "models": MODEL_REPOS,
            "asr_compute": "cpu-int8",
            "translation_compute": "cpu-fp16",
            "tts_compute": "cpu-fp32",
            "segment_count": len(segments),
            "segments": [
                {
                    "start": round(max(0.0, float(segment.get("start", 0.0))), 3),
                    "end": round(max(0.0, float(segment.get("end", 0.0))), 3),
                    "source_text": str(segment.get("text", "")),
                    "translations": {
                        target: translations[target][index]
                        for target in targets
                    },
                }
                for index, segment in enumerate(segments)
            ],
            "tracks": track_files,
            "limitations": [
                "Este runner recibe archivos locales; no consume la cola ni actualiza Drex.",
                "No publica las pistas ni envía notificaciones a otros usuarios.",
                "La diarización de hablantes y el ajuste de duración por frase no están habilitados.",
                "La salida solo prueba el flujo local; no certifica calidad ni funcionamiento de producción.",
            ],
        }
        (stage_dir / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        stage_dir.rename(final_dir)
        report("local_ready", f"Pistas locales creadas en {final_dir}.")
        return final_dir
    except Exception:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Doblaje offline de un archivo local; no conecta con Drex ni AWS."
    )
    parser.add_argument("video", type=Path, help="Archivo de vídeo ya disponible localmente")
    parser.add_argument(
        "--output-dir", type=Path,
        help="Carpeta nueva de salida; por defecto ./local-dubbing-output/<nombre>-<epoch>",
    )
    parser.add_argument(
        "--cache-dir", type=Path, default=default_cache_root(),
        help="Raíz existente de Hugging Face hub cache; nunca se descargan modelos",
    )
    parser.add_argument(
        "--languages", nargs="+", choices=tuple(LANGUAGE_NAMES), default=list(DEFAULT_LANGUAGES),
        help="Idiomas de salida (por defecto: en es pt zh fr)",
    )
    parser.add_argument(
        "--cpu-threads", type=int, default=min(4, os.cpu_count() or 1),
        help="Hilos para Faster-Whisper CPU",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    output_dir = args.output_dir
    if output_dir is None:
        stamp = __import__("time").strftime("%Y%m%d-%H%M%S")
        output_dir = Path.cwd() / "local-dubbing-output" / f"{args.video.stem}-{stamp}"
    paths = resolve_model_paths(args.cache_dir)
    engine = LocalModelEngine(paths, cpu_threads=args.cpu_threads)

    def progress(stage: str, detail: str) -> None:
        print(json.dumps({"stage": stage, "detail": detail}, ensure_ascii=False), flush=True)

    try:
        result = run_local_job(
            args.video,
            output_dir,
            args.cache_dir,
            args.languages,
            engine=engine,
            progress=progress,
        )
    except LocalPipelineError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:
        print(f"ERROR inesperado en el worker local: {exc}", file=sys.stderr)
        return 2
    print(f"Listo (solo local, no producción): {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

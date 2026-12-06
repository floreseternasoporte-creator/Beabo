#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Backend de doblaje privado para Drex. Solo boto3 y biblioteca estándar."""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
import tempfile
import time
import uuid
import urllib.request
import wave
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    import boto3
except Exception:  # tests locales pueden inyectar los clientes
    boto3 = None

REGION = os.environ.get("AWS_REGION", "us-east-1")
TABLE_NAME = os.environ.get("DREX_TABLE", "drex-kv")
BUCKET = os.environ.get("DREX_BUCKET", "")
POOL_ID = os.environ.get("COGNITO_USER_POOL_ID", "")
STATE_MACHINE_ARN = os.environ.get("STATE_MACHINE_ARN", "")
PRESIGNED_TTL = int(os.environ.get("PRESIGNED_TTL", "900"))
MAX_SOURCE_BYTES = int(os.environ.get("MAX_SOURCE_BYTES", str(256 * 1024 * 1024)))
MAX_TRANSCRIPT_CHARS = int(os.environ.get("MAX_TRANSCRIPT_CHARS", "60000"))
LANGUAGE_ORDER = ["es", "pt", "zh", "fr", "en"]
ALLOWED_LANGUAGES = set(LANGUAGE_ORDER)
LANGUAGE_CODES = {"es": "es", "pt": "pt", "zh": "zh", "fr": "fr", "en": "en"}
TRANSCRIBE_CODES = ["en-US", "es-ES", "pt-BR", "zh-CN", "fr-FR"]
POLLY_VOICES = {"es": "Lucia", "pt": "Camila", "zh": "Zhiyu", "fr": "Lea", "en": "Joanna"}
ORIGINS = {
    value.strip()
    for value in os.environ.get(
        "CORS_ORIGINS",
        "https://getdrex.com,https://www.getdrex.com,https://floreseternasoporte-creator.github.io",
    ).split(",")
    if value.strip()
}

_TEST_CLIENTS: Dict[str, Any] = {}
logger = logging.getLogger(__name__)

_DIAGNOSTIC_STAGES = {
    "parse_request", "authenticate", "dispatch", "request_dubbing", "track_url",
}
_DIAGNOSTIC_CATEGORIES = {
    400: "invalid_request",
    401: "authentication",
    404: "resource_not_found",
    409: "conflict",
    502: "downstream_start",
    500: "internal",
}
_DIAGNOSTIC_CODES = {
    "invalid_action", "invalid_job", "invalid_json", "invalid_languages",
    "invalid_note_id", "unexpected_language", "unsupported_language", "invalid_token",
    "not_found", "track_not_ready", "video_not_found", "another_job_active",
    "job_conflict", "stale_job", "job_start_failed", "internal_error",
}


def set_test_clients(**clients: Any) -> None:
    """Inyección de clientes para pruebas, no usada por la configuración de AWS."""
    _TEST_CLIENTS.update(clients)


def reset_test_clients() -> None:
    _TEST_CLIENTS.clear()


def _client(name: str) -> Any:
    if name in _TEST_CLIENTS:
        return _TEST_CLIENTS[name]
    if boto3 is None:
        raise RuntimeError("boto3 no está disponible; inyecta clientes en pruebas")
    return boto3.client(name, region_name=REGION)


def _now_ms() -> int:
    return int(time.time() * 1000)


class ApiError(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


def _error_code(exc: Exception) -> str:
    try:
        return str(exc.response.get("Error", {}).get("Code", ""))
    except Exception:
        return ""


def _json_bytes(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def decode_v(item: Optional[dict]) -> Any:
    """Decodifica el campo `v`, que la fachada guarda como JSON serializado."""
    if not item or "v" not in item:
        return None
    raw = item["v"]
    if isinstance(raw, dict) and "S" in raw:
        raw = raw["S"]
    if not isinstance(raw, str):
        raise ValueError("DynamoDB v no es un string JSON")
    return json.loads(raw)


def _av_s(value: str) -> dict:
    return {"S": value}


def _get_item(collection: str, path: str, consistent: bool = True) -> Any:
    db = _client("dynamodb")
    result = db.get_item(
        TableName=TABLE_NAME,
        Key={"pk": _av_s(collection), "sk": _av_s(path)},
        ConsistentRead=consistent,
    )
    if result.get("Item"):
        return decode_v(result["Item"])
    # DrexCloud flattens objects into child keys. Rebuild the subtree so backend
    # authorization sees the same post that the client sees.
    prefix = path + "/"
    kwargs = {
        "TableName": TABLE_NAME,
        "KeyConditionExpression": "#pk = :pk AND begins_with(#sk, :prefix)",
        "ExpressionAttributeNames": {"#pk": "pk", "#sk": "sk"},
        "ExpressionAttributeValues": {":pk": _av_s(collection), ":prefix": _av_s(prefix)},
        "ConsistentRead": consistent,
    }
    tree: dict = {}
    found = False
    while True:
        page = db.query(**kwargs)
        for item in page.get("Items", []):
            sk = item.get("sk", {}).get("S", "")
            if not sk.startswith(prefix):
                continue
            found = True
            parts = sk[len(prefix):].split("/")
            node = tree
            for part in parts[:-1]:
                child = node.get(part)
                if not isinstance(child, dict):
                    child = {}
                    node[part] = child
                node = child
            node[parts[-1]] = decode_v(item)
        if not page.get("LastEvaluatedKey"):
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    return tree if found else None

def _put_item(collection: str, path: str, value: Any, **kwargs: Any) -> dict:
    return _client("dynamodb").put_item(
        TableName=TABLE_NAME,
        Item={"pk": _av_s(collection), "sk": _av_s(path), "v": _av_s(_json_bytes(value))},
        **kwargs,
    )


def _query_video_chunks(note_id: str, limit: Optional[int] = None) -> List[dict]:
    kwargs = {
        "TableName": TABLE_NAME,
        "KeyConditionExpression": "#pk = :pk AND begins_with(#sk, :prefix)",
        "ExpressionAttributeNames": {"#pk": "pk", "#sk": "sk"},
        "ExpressionAttributeValues": {":pk": _av_s("noteVideos"), ":prefix": _av_s(note_id + "/chunk_")},
        "ScanIndexForward": True,
        "ConsistentRead": True,
    }
    if limit:
        kwargs["Limit"] = limit
    found: List[dict] = []
    while True:
        result = _client("dynamodb").query(**kwargs)
        found.extend(result.get("Items", []))
        if limit or not result.get("LastEvaluatedKey"):
            break
        kwargs["ExclusiveStartKey"] = result["LastEvaluatedKey"]
    found = [
        item for item in found
        if re.fullmatch(re.escape(note_id) + r"/chunk_[0-9]{5,}", item.get("sk", {}).get("S", ""))
    ]
    found.sort(key=lambda item: item["sk"]["S"])
    return found


def verify_access_token(token: str) -> Tuple[str, dict]:
    """Valida via Cognito GetUser; `sub` vem exclusivamente de UserAttributes."""
    if not token:
        raise ApiError(401, "invalid_token")
    try:
        response = _client("cognito-idp").get_user(AccessToken=token)
    except Exception:
        raise ApiError(401, "invalid_token")
    attributes = {
        str(item.get("Name")): item.get("Value")
        for item in response.get("UserAttributes", [])
        if item.get("Name")
    }
    subject = attributes.get("sub")
    if not subject or not isinstance(subject, str) or len(subject) > 128:
        raise ApiError(401, "invalid_token")
    return subject, attributes


def _validate_note_id(note_id: Any) -> str:
    if not isinstance(note_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", note_id):
        raise ApiError(400, "invalid_note_id")
    return note_id


def _validate_language(language: Any) -> str:
    if not isinstance(language, str) or language not in ALLOWED_LANGUAGES:
        raise ApiError(400, "unsupported_language")
    return language


def _validate_languages(languages: Any) -> List[str]:
    if isinstance(languages, str):
        languages = [languages]
    if not isinstance(languages, list) or not languages or len(languages) > len(LANGUAGE_ORDER):
        raise ApiError(400, "invalid_languages")
    validated = [_validate_language(language) for language in languages]
    if len(set(validated)) != len(validated):
        raise ApiError(400, "invalid_languages")
    return [language for language in LANGUAGE_ORDER if language in validated]


def _job_languages(job: dict) -> List[str]:
    return _validate_languages(job.get("languages") or job.get("language"))


def _batch_status(document: dict, languages: List[str]) -> str:
    jobs = document.get("jobs") or {}
    tracks = document.get("tracks") or {}
    statuses = []
    for language in languages:
        track = tracks.get(language) or {}
        record = jobs.get(language) or {}
        statuses.append("ready" if track.get("status") == "ready" else str(record.get("status") or track.get("status") or "queued"))
    if statuses and all(status == "ready" for status in statuses):
        return "ready"
    active = {"queued", "preparing", "transcribing", "generating", "publishing"}
    if any(status in active for status in statuses):
        return "queued" if all(status == "queued" for status in statuses) else "processing"
    if any(status == "ready" for status in statuses):
        return "partial"
    return "failed"


def _post(note_id: str) -> dict:
    post = _get_item("communityNotes", note_id)
    if not isinstance(post, dict):
        raise ApiError(404, "not_found")
    return post


def _assert_author(note_id: str, owner_id: str) -> dict:
    post = _post(note_id)
    if post.get("authorId") != owner_id:
        raise ApiError(404, "not_found")
    return post


def _dubbing_doc(note_id: str) -> Tuple[dict, Optional[str]]:
    raw_item = _client("dynamodb").get_item(
        TableName=TABLE_NAME,
        Key={"pk": _av_s("communityNotes"), "sk": _av_s(note_id + "/video/dubbing")},
        ConsistentRead=True,
    ).get("Item")
    if not raw_item:
        return {}, None
    raw_v = raw_item.get("v", {}).get("S")
    if not isinstance(raw_v, str):
        raise ValueError("Estado de doblaje con formato inválido")
    value = json.loads(raw_v)
    if not isinstance(value, dict):
        raise ValueError("Estado de doblaje con formato inválido")
    return value, raw_v


def _save_dubbing(note_id: str, document: dict, expected_v: Optional[str]) -> bool:
    condition = "attribute_not_exists(#pk)" if expected_v is None else "#v = :expected"
    values = None if expected_v is None else {":expected": _av_s(expected_v)}
    kwargs: dict = {
        "ConditionExpression": condition,
        "ExpressionAttributeNames": {"#pk": "pk"} if expected_v is None else {"#v": "v"},
    }
    if values:
        kwargs["ExpressionAttributeValues"] = values
    try:
        _put_item("communityNotes", note_id + "/video/dubbing", document, **kwargs)
        return True
    except Exception as exc:
        if _error_code(exc) in {"ConditionalCheckFailedException", "ConditionalCheckFailed"}:
            return False
        raise


def _start_execution(job: dict) -> None:
    if not STATE_MACHINE_ARN:
        raise RuntimeError("STATE_MACHINE_ARN no está configurado")
    _client("stepfunctions").start_execution(
        stateMachineArn=STATE_MACHINE_ARN,
        name=job["jobId"],
        input=_json_bytes(job),
    )


def request_dubbing(owner_id: str, note_id: str, languages: Any) -> dict:
    languages = _validate_languages(languages)
    _assert_author(note_id, owner_id)
    chunks = _query_video_chunks(note_id, limit=1)
    if not chunks:
        raise ApiError(404, "video_not_found")

    for _ in range(4):
        document, expected = _dubbing_doc(note_id)
        active = {"queued", "preparing", "transcribing", "generating", "publishing"}
        if document.get("status") in active:
            if document.get("languages") == languages:
                return {"jobId": document.get("jobId"), "status": document["status"], "languages": languages}
            raise ApiError(409, "another_job_active")

        tracks = document.get("tracks") or {}
        pending = [code for code in languages if (tracks.get(code) or {}).get("status") != "ready"]
        if not pending:
            return {"jobId": max((tracks[code].get("jobId", "") for code in languages), default=""),
                    "status": "ready", "languages": languages}

        job_id = uuid.uuid4().hex
        now = _now_ms()
        job = {"noteId": note_id, "ownerId": owner_id, "languages": pending,
               "requestedLanguages": languages, "jobId": job_id}
        jobs = document.setdefault("jobs", {})
        for code in pending:
            jobs[code] = {"jobId": job_id, "status": "queued", "createdAt": now}
            tracks.setdefault(code, {}).update({"jobId": job_id, "status": "queued"})
        document["tracks"] = tracks
        document.update({"noteId": note_id, "ownerId": owner_id, "languages": languages,
                         "jobId": job_id, "status": _batch_status(document, languages), "updatedAt": now})
        if not _save_dubbing(note_id, document, expected):
            continue
        try:
            _start_execution(job)
        except Exception:
            _mark_failed(job, {"code": "start_failed"})
            raise ApiError(502, "job_start_failed")
        return {"jobId": job_id, "status": "queued", "languages": languages}
    raise ApiError(409, "job_conflict")

def _change_job(job: dict, status: str, updates: Optional[dict] = None) -> dict:
    return _change_job_language(job, status, updates)


def _change_job_language(job: dict, status: str, updates: Optional[dict] = None,
                         language: Optional[str] = None) -> dict:
    note_id = _validate_note_id(job.get("noteId"))
    job_id = job.get("jobId")
    selected = _job_languages(job)
    targets = [_validate_language(language)] if language else selected
    for _ in range(5):
        doc, expected = _dubbing_doc(note_id)
        if doc.get("jobId") != job_id or doc.get("ownerId") != job.get("ownerId"):
            raise ApiError(409, "stale_job")
        now = _now_ms()
        jobs = doc.setdefault("jobs", {})
        tracks = doc.setdefault("tracks", {})
        for code in targets:
            record = jobs.setdefault(code, {})
            record.update({"jobId": job_id, "status": status, "updatedAt": now})
            if updates:
                record.update(updates)
            tracks.setdefault(code, {}).update({"jobId": job_id, "status": status, "updatedAt": now})
        if updates and not language:
            doc.update(updates)
        overall_languages = doc.get("languages") or job.get("requestedLanguages") or selected
        doc.update({"noteId": note_id, "ownerId": job.get("ownerId"), "jobId": job_id,
                    "languages": overall_languages, "status": _batch_status(doc, overall_languages), "updatedAt": now})
        if _save_dubbing(note_id, doc, expected):
            return doc
    raise ApiError(409, "job_conflict")

def _source_value(encoded: Any) -> Any:
    """Desenvuelve el valor JSON/base64 que guarda la fachada."""
    value = encoded
    if isinstance(value, dict):
        for name in ("base64", "data", "chunk", "body", "value"):
            if name in value:
                value = value[name]
                break
    if isinstance(value, (bytes, bytearray)):
        return bytes(value)
    if not isinstance(value, str):
        raise ValueError("Chunk de vídeo no es base64")
    # Si un cliente serializó un string JSON que a su vez contiene JSON.
    if value[:1] in {'"', "{"}:
        try:
            nested = json.loads(value)
            if nested != value:
                return _source_value(nested)
        except (json.JSONDecodeError, RecursionError):
            pass
    return value


def _source_bytes(encoded: Any) -> bytes:
    """Acepta base64 JSON serializado o chunks {data|base64|chunk} de la fachada."""
    value = _source_value(encoded)
    if isinstance(value, (bytes, bytearray)):
        return bytes(value)
    if not isinstance(value, str):
        raise ValueError("Chunk de vídeo no es base64")
    if value.startswith("data:") and "," in value:
        value = value.split(",", 1)[1]
    try:
        return base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Chunk de vídeo mal codificado") from exc


def _source_key(note_id: str, job_id: str) -> str:
    return f"source/{note_id}/{job_id}.mp4"


def prepare(job: dict) -> dict:
    note_id = _validate_note_id(job.get("noteId"))
    languages = _job_languages(job)
    owner_id = job.get("ownerId")
    if not isinstance(owner_id, str) or not owner_id:
        raise ApiError(400, "invalid_job")
    post = _assert_author(note_id, owner_id)
    _change_job(job, "preparing")
    chunks = _query_video_chunks(note_id)
    if not chunks:
        raise ApiError(404, "video_not_found")

    transcribe_name = "drex-dub-" + job["jobId"]
    key = _source_key(note_id, job["jobId"])
    total = 0
    first_value = _source_value(decode_v(chunks[0]))
    joined_data_url = isinstance(first_value, str) and first_value.startswith("data:")
    header_buffer = ""
    header_done = not joined_data_url
    base64_carry = ""
    with tempfile.TemporaryFile() as video:
        expected_index = 0
        for chunk_position, item in enumerate(chunks):
            path = item.get("sk", {}).get("S", "")
            match = re.fullmatch(re.escape(note_id) + r"/chunk_([0-9]{5,})", path)
            if not match:
                continue
            index = int(match.group(1))
            if index != expected_index:
                raise ValueError("Secuencia de chunks incompleta")
            if joined_data_url:
                encoded = _source_value(decode_v(item))
                if not isinstance(encoded, str):
                    raise ValueError("Chunk de vídeo no es base64")
                if not header_done:
                    header_buffer += encoded
                    comma = header_buffer.find(",")
                    if comma < 0:
                        if len(header_buffer) > 1024:
                            raise ValueError("Encabezado de vídeo mal codificado")
                        expected_index += 1
                        continue
                    header = header_buffer[:comma]
                    if not header.startswith("data:") or ";base64" not in header:
                        raise ValueError("Encabezado de vídeo mal codificado")
                    encoded = header_buffer[comma + 1:]
                    header_buffer = ""
                    header_done = True
                combined = base64_carry + encoded
                is_last = chunk_position == len(chunks) - 1
                take = len(combined) if is_last else (len(combined) // 4) * 4
                encoded_part, base64_carry = combined[:take], combined[take:]
                try:
                    chunk = base64.b64decode(encoded_part, validate=True) if encoded_part else b""
                except (binascii.Error, ValueError) as exc:
                    raise ValueError("Chunk de vídeo mal codificado") from exc
                if is_last and (not header_done or base64_carry):
                    raise ValueError("Chunk de vídeo mal codificado")
            else:
                chunk = _source_bytes(decode_v(item))
            if total + len(chunk) > MAX_SOURCE_BYTES:
                raise ValueError("Video excede el límite configurado")
            total += len(chunk)
            if chunk:
                video.write(chunk)
            expected_index += 1
        if total <= 0:
            raise ValueError("Video vacío")
        video.seek(0)
        _client("s3").upload_fileobj(
            video, BUCKET, key,
            ExtraArgs={"ServerSideEncryption": "AES256", "ContentType": "video/mp4"},
        )

    _client("transcribe").start_transcription_job(
        TranscriptionJobName=transcribe_name,
        Media={"MediaFileUri": f"s3://{BUCKET}/{key}"},
        MediaFormat="mp4",
        IdentifyLanguage=True,
        LanguageOptions=TRANSCRIBE_CODES,
        OutputBucketName=BUCKET,
        OutputKey=f"transcripts/{job['jobId']}.json",
    )
    _change_job(job, "transcribing", {"sourceKey": key, "transcribeJobName": transcribe_name,
                                      "sourceBytes": total, "authorName": post.get("authorName", "")})
    return {"transcribeJobName": transcribe_name, "sourceKey": key, "languages": languages}


def check_transcription(job: dict, transcribe_job_name: str) -> dict:
    result = _client("transcribe").get_transcription_job(TranscriptionJobName=transcribe_job_name)
    transcription = result.get("TranscriptionJob", {})
    status = transcription.get("TranscriptionJobStatus", "IN_PROGRESS")
    if status == "FAILED":
        return {"status": "FAILED", "failure": {"code": "transcription_failed"}}
    if status != "COMPLETED":
        return {"status": "IN_PROGRESS"}
    uri = transcription.get("Transcript", {}).get("TranscriptFileUri")
    if not uri:
        return {"status": "FAILED", "failure": {"code": "transcript_missing"}}
    _change_job(job, "generating", {"transcriptUri": uri})
    return {"status": "COMPLETED", "transcriptUri": uri,
            "languageCode": transcription.get("LanguageCode") or transcription.get("IdentifiedLanguageScore")}


def _fetch_transcript(uri: str) -> dict:
    # Transcribe provides a short-lived signed S3 URL; no credentials or third-party package needed.
    request = urllib.request.Request(uri, headers={"User-Agent": "drex-dubbing/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        payload = response.read(10 * 1024 * 1024 + 1)
    if len(payload) > 10 * 1024 * 1024:
        raise ValueError("Transcripción excede el límite")
    value = json.loads(payload.decode("utf-8"))
    transcript = value.get("results", {}).get("transcripts", [{}])[0].get("transcript", "")
    if not transcript or len(transcript) > MAX_TRANSCRIPT_CHARS:
        raise ValueError("Transcripción vacía o demasiado larga")
    items = value.get("results", {}).get("items", [])
    return {"text": transcript, "items": items}


def _language_for_translate(code: Optional[str], target: str) -> str:
    if not code:
        return "auto"
    code = str(code).lower()
    for key in ALLOWED_LANGUAGES:
        if code == key or code.startswith(key + "-") or (key == "zh" and code.startswith("cmn")):
            return LANGUAGE_CODES[key]
    return "auto"


def _text_groups(transcript: dict) -> List[Tuple[float, str]]:
    """Agrupa palabras por pausa/puntuación para preservar pausas aproximadas del original."""
    items = transcript.get("items") or []
    groups: List[Tuple[float, str]] = []
    words: List[str] = []
    start: Optional[float] = None
    last_end: Optional[float] = None
    for item in items:
        content = str(item.get("alternatives", [{}])[0].get("content", ""))
        if not content:
            continue
        begin = item.get("start_time")
        end = item.get("end_time")
        try:
            begin_f = float(begin) if begin is not None else (last_end or 0.0)
            end_f = float(end) if end is not None else begin_f
        except (TypeError, ValueError):
            begin_f = end_f = last_end or 0.0
        if start is not None and (begin_f - (last_end or begin_f) > 1.2 or sum(map(len, words)) > 260):
            groups.append((start, " ".join(words).strip()))
            words, start = [], None
        if start is None:
            start = begin_f
        if item.get("type") == "punctuation":
            if words:
                words[-1] += content
            else:
                words.append(content)
            if content.endswith((".", "!", "?", "…", "。", "！", "？")):
                groups.append((start, " ".join(words).strip()))
                words, start = [], None
        else:
            words.append(content)
        last_end = end_f
    if words and start is not None:
        groups.append((start, " ".join(words).strip()))
    if not groups and transcript.get("text"):
        groups = [(0.0, transcript["text"])]
    return [(when, text) for when, text in groups if text]


def _translate(text: str, source_code: str, target: str) -> str:
    source = _language_for_translate(source_code, target)
    if source == target:
        return text
    # AWS Translate accepts at most 10,000 UTF-8 bytes. Speech groups are capped below that.
    response = _client("translate").translate_text(
        Text=text, SourceLanguageCode=source, TargetLanguageCode=target,
    )
    return str(response.get("TranslatedText", "")).strip()


def _synthesize(text: str, language: str) -> bytes:
    response = _client("polly").synthesize_speech(
        Text=text, VoiceId=POLLY_VOICES[language], OutputFormat="pcm", SampleRate="16000",
    )
    stream = response.get("AudioStream")
    return stream.read() if hasattr(stream, "read") else bytes(stream or b"")


def make_wav(groups: Iterable[Tuple[float, bytes]], max_seconds: int = 3600) -> bytes:
    """Alinea cada segmento a sus tiempos originales y devuelve WAV PCM mono/16 kHz."""
    sample_rate = 16000
    data = bytearray()
    for start_seconds, pcm in groups:
        if not pcm:
            continue
        target_offset = max(0, int(float(start_seconds) * sample_rate) * 2)
        target_offset = min(target_offset, max_seconds * sample_rate * 2)
        if target_offset > len(data):
            data.extend(b"\x00" * (target_offset - len(data)))
        # Solapamientos se serializan: no se corta la locución ya generada.
        data.extend(pcm[: max(0, max_seconds * sample_rate * 2 - len(data))])
        if len(data) >= max_seconds * sample_rate * 2:
            break
    if len(data) % 2:
        data.pop()
    output = tempfile.SpooledTemporaryFile(max_size=4 * 1024 * 1024)
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(bytes(data))
    output.seek(0)
    try:
        return output.read()
    finally:
        output.close()


def generate(job: dict, transcribe_job_name: str, transcript_uri: str, language_code: str = "") -> dict:
    language = _validate_language(job.get("language"))
    transcript = _fetch_transcript(transcript_uri)
    source_code = language_code or ""
    audio_groups: List[Tuple[float, bytes]] = []
    for start, text in _text_groups(transcript):
        if len(text) > 2500:
            # Respaldo por palabras en caso de un proveedor que devuelva un único segmento enorme.
            pieces, current = [], ""
            for word in text.split():
                if len(current) + len(word) + 1 > 2400 and current:
                    pieces.append(current)
                    current = ""
                current = (current + " " + word).strip()
            if current:
                pieces.append(current)
        else:
            pieces = [text]
        for index, part in enumerate(pieces):
            translated = _translate(part, source_code, language)
            if not translated:
                continue
            pcm = _synthesize(translated, language)
            audio_groups.append((start if index == 0 else start + sum(len(x[1]) for x in audio_groups) / 32000,
                                 pcm))
    wav_bytes = make_wav(audio_groups)
    if len(wav_bytes) <= 44:
        raise ValueError("No se pudo generar voz para la transcripción")
    note_id = _validate_note_id(job.get("noteId"))
    key = f"tracks/{note_id}/{language}/{job['jobId']}.wav"
    _client("s3").put_object(
        Bucket=BUCKET, Key=key, Body=wav_bytes, ContentType="audio/wav",
        ServerSideEncryption="AES256", Metadata={"job-id": job["jobId"], "language": language},
    )
    duration = max(0.0, (len(wav_bytes) - 44) / 32000.0)
    return {"objectKey": key, "contentType": "audio/wav", "sampleRate": 16000,
            "channels": 1, "encoding": "PCM_S16LE", "durationSeconds": round(duration, 3),
            "transcriptLanguage": source_code}


def _write_notification(job: dict, status: str) -> None:
    owner_id = job["ownerId"]
    note_id = job["noteId"]
    notification_id = "dub_" + job["jobId"][:32]
    if status == "failed":
        title, message = "El doblaje de tu video falló", "No pudimos completar el doblaje. Puedes volver a solicitarlo."
    elif status == "partial":
        title, message = "Algunas pistas de tu video están listas", "Una o más pistas de audio están listas; revisa los idiomas disponibles en tu video."
    else:
        title, message = "El doblaje de tu video está listo", "Tus pistas de audio están listas para reproducirse."
    value = {
        "type": "video_dubbing", "title": title, "message": message,
        "timestamp": _now_ms(), "read": False, "notificationId": notification_id,
        "actorId": owner_id, "actorName": "Drex", "actionType": "open_post", "actionId": note_id,
        "jobId": job["jobId"], "languages": job.get("requestedLanguages") or _job_languages(job), "status": status,
    }
    _put_item("notifications", owner_id + "/" + notification_id, value)

def publish(job: dict, generated: dict) -> dict:
    note_id = _validate_note_id(job.get("noteId"))
    owner_id = job.get("ownerId")
    _assert_author(note_id, owner_id)
    language = _validate_language(generated.get("language") or job.get("language"))
    if language not in _job_languages(job):
        raise ApiError(400, "unexpected_language")
    _client("s3").head_object(Bucket=BUCKET, Key=generated["objectKey"])
    track = {
        **generated, "status": "ready", "language": language, "jobId": job["jobId"],
        "readyAt": _now_ms(), "ownerId": owner_id,
    }
    for _ in range(5):
        current, expected = _dubbing_doc(note_id)
        if current.get("jobId") != job["jobId"] or current.get("ownerId") != owner_id:
            raise ApiError(409, "stale_job")
        current.setdefault("tracks", {})[language] = track
        current.setdefault("jobs", {}).setdefault(language, {}).update({
            "status": "ready", "jobId": job["jobId"], "objectKey": generated["objectKey"], "readyAt": track["readyAt"]
        })
        current.update({"status": _batch_status(current, current.get("languages") or _job_languages(job)),
                        "updatedAt": track["readyAt"]})
        if _save_dubbing(note_id, current, expected):
            source_key = current.get("sourceKey")
            if source_key:
                try:
                    _client("s3").delete_object(Bucket=BUCKET, Key=source_key)
                except Exception:
                    pass
            break
    else:
        raise ApiError(409, "job_conflict")
    return {"status": "ready", "language": language, "objectKey": generated["objectKey"]}

def _mark_failed(job: dict, failure: Optional[dict]) -> dict:
    _validate_note_id(job.get("noteId"))
    language = job.get("language")
    try:
        if language:
            language = _validate_language(language)
            doc = _change_job_language(job, "failed", {"error": (failure or {}).get("code", "processing_failed")}, language)
        else:
            doc = _change_job_language(job, "failed", {"error": (failure or {}).get("code", "processing_failed")})
            _write_notification(job, doc.get("status", "failed"))
        source_key = doc.get("sourceKey")
        if source_key and BUCKET:
            try:
                _client("s3").delete_object(Bucket=BUCKET, Key=source_key)
            except Exception:
                pass
        return {"status": "failed", "language": language}
    except ApiError:
        return {"status": "ignored"}


def complete_batch(job: dict) -> dict:
    note_id = _validate_note_id(job.get("noteId"))
    languages = job.get("requestedLanguages") or _job_languages(job)
    for _ in range(5):
        doc, expected = _dubbing_doc(note_id)
        if doc.get("jobId") != job.get("jobId") or doc.get("ownerId") != job.get("ownerId"):
            raise ApiError(409, "stale_job")
        status = _batch_status(doc, languages)
        now = _now_ms()
        doc.update({"status": status, "updatedAt": now})
        if _save_dubbing(note_id, doc, expected):
            _write_notification(job, status)
            return {"status": status, "languages": languages}
    raise ApiError(409, "job_conflict")

def _authorize_audience(post: dict, viewer_id: str, note_id: str) -> None:
    if post.get("authorId") == viewer_id:
        return
    audience = post.get("audience") if isinstance(post.get("audience"), dict) else {}
    audience_id = str(audience.get("id", "")).lower()
    visibility = str(post.get("visibility", "")).lower()
    if post.get("isPrivate") is True or audience_id in {"private", "only_me", "only-me"} or visibility == "private":
        raise ApiError(404, "not_found")
    if audience_id in {"followers", "followers_only", "followers-only"} or visibility in {"followers", "followers_only"}:
        # Data model: followers/<authorId>/<followerId>. Fail closed if unverifiable.
        try:
            relation = _get_item("followers", post["authorId"] + "/" + viewer_id)
        except Exception:
            raise ApiError(404, "not_found")
        if relation is None or relation is False:
            raise ApiError(404, "not_found")
        return
    is_public = audience_id == "public" or visibility == "public" or post.get("isPublic") is True
    if not is_public:
        raise ApiError(404, "not_found")


def track_url(viewer_id: str, note_id: str, language: str) -> dict:
    _assert_note_for_viewer(note_id, viewer_id)
    post = _post(note_id)
    _authorize_audience(post, viewer_id, note_id)
    document, _ = _dubbing_doc(note_id)
    track = (document.get("tracks") or {}).get(language)
    if not isinstance(track, dict) or track.get("status") != "ready" or not track.get("objectKey"):
        raise ApiError(404, "track_not_ready")
    try:
        _client("s3").head_object(Bucket=BUCKET, Key=track["objectKey"])
        url = _client("s3").generate_presigned_url(
            "get_object", Params={"Bucket": BUCKET, "Key": track["objectKey"]}, ExpiresIn=PRESIGNED_TTL,
        )
    except Exception:
        raise ApiError(404, "track_not_ready")
    return {"url": url, "expiresIn": PRESIGNED_TTL, "language": language,
            "contentType": track.get("contentType", "audio/wav"), "durationSeconds": track.get("durationSeconds")}


def _assert_note_for_viewer(note_id: str, viewer_id: str) -> None:
    # Performs strict noteId validation even before DynamoDB key construction.
    _validate_note_id(note_id)
    _post(note_id)


def _header(event: dict, name: str) -> str:
    for key, value in (event.get("headers") or {}).items():
        if str(key).lower() == name.lower():
            return str(value)
    return ""


def _origin(event: dict) -> str:
    return _header(event, "origin")


def _response(status: int, value: dict, origin: str) -> dict:
    headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}
    return {"statusCode": status, "headers": headers, "body": _json_bytes(value)}


def _record_request_diagnostic(stage: str, status: int, code: str, context: Any) -> None:
    """Registra solo valores controlados; nunca incluye la excepción ni datos del evento."""
    fields = {
        "event": "dubbing_request_failure",
        "stage": stage if stage in _DIAGNOSTIC_STAGES else "dispatch",
        "category": _DIAGNOSTIC_CATEGORIES.get(status, "internal"),
        "status": status if status in _DIAGNOSTIC_CATEGORIES else 500,
        "code": code if code in _DIAGNOSTIC_CODES else "internal_error",
    }
    request_id = getattr(context, "aws_request_id", None)
    if isinstance(request_id, str) and re.fullmatch(
        r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}",
        request_id,
    ):
        fields["aws_request_id"] = request_id.lower()
    try:
        logger.warning("dubbing_request_diagnostic %s", _json_bytes(fields))
    except Exception:
        # La instrumentación no debe alterar el resultado funcional.
        pass


def _body(event: dict) -> dict:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except Exception:
            raise ApiError(400, "invalid_json")
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except Exception:
        raise ApiError(400, "invalid_json")
    if not isinstance(parsed, dict):
        raise ApiError(400, "invalid_json")
    return parsed


def _handler_internal(event: dict) -> dict:
    operation = event.get("operation")
    job = event.get("job") or {}
    if operation == "prepare":
        return prepare(job)
    if operation == "check":
        return check_transcription(job, event["transcribeJobName"])
    if operation == "generate":
        language = _validate_language(event.get("language"))
        result = generate({**job, "language": language}, event["transcribeJobName"], event["transcriptUri"], event.get("languageCode", ""))
        result["language"] = language
        _change_job_language(job, "publishing", {"generatedObjectKey": result["objectKey"]}, language)
        return result
    if operation == "publish":
        generated = {**event["generated"], "language": event.get("language") or event["generated"].get("language")}
        return publish(job, generated)
    if operation == "fail":
        failed_job = {**job, **({"language": event["language"]} if event.get("language") else {})}
        return _mark_failed(failed_job, event.get("failure"))
    if operation == "complete":
        return complete_batch(job)
    raise ValueError("Operación interna desconocida")

def lambda_handler(event: dict, context: Any = None) -> dict:
    """Entrada Function URL y proxy de operaciones privadas invocadas por Step Functions."""
    if event.get("operation"):
        return _handler_internal(event)
    origin = _origin(event)
    method = ((event.get("requestContext") or {}).get("http") or {}).get("method", "POST").upper()
    if method == "OPTIONS":
        return {"statusCode": 204, "headers": _response(204, {}, origin)["headers"], "body": ""}
    if method != "POST":
        return _response(405, {"error": "method_not_allowed"}, origin)
    stage = "parse_request"
    try:
        body = _body(event)
        stage = "authenticate"
        token_match = re.fullmatch(r"(?i)\s*Bearer\s+(.+?)\s*", _header(event, "authorization"))
        if not token_match:
            raise ApiError(401, "invalid_token")
        subject, _attributes = verify_access_token(token_match.group(1))
        stage = "dispatch"
        action = body.get("action")
        if action == "request":
            stage = "request_dubbing"
            languages = body.get("languages") if "languages" in body else body.get("language")
            result = request_dubbing(subject, _validate_note_id(body.get("noteId")), _validate_languages(languages))
            return _response(200, result, origin)
        if action == "track-url":
            stage = "track_url"
            note_id = _validate_note_id(body.get("noteId"))
            language = _validate_language(body.get("language"))
            return _response(200, track_url(subject, note_id, language), origin)
        raise ApiError(400, "invalid_action")
    except ApiError as exc:
        _record_request_diagnostic(stage, exc.status, exc.code, context)
        return _response(exc.status, {"error": exc.code}, origin)
    except Exception:
        # Nunca registrar tokens, sub, contenido, URL prefirmadas ni datos del post.
        _record_request_diagnostic(stage, 500, "internal_error", context)
        return _response(500, {"error": "internal_error"}, origin)


handler = lambda_handler

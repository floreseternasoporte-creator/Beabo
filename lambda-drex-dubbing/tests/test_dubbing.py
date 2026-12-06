import base64
import io
import json
import unittest
import wave
from types import SimpleNamespace
from unittest.mock import patch

import lambda_function as app


class FakeDdb:
    def __init__(self):
        self.rows = {}
        self.puts = []

    def get_item(self, TableName, Key, **kwargs):
        key = (Key["pk"]["S"], Key["sk"]["S"])
        return {"Item": self.rows[key]} if key in self.rows else {}

    def put_item(self, TableName, Item, **kwargs):
        key = (Item["pk"]["S"], Item["sk"]["S"])
        condition = kwargs.get("ConditionExpression")
        names = kwargs.get("ExpressionAttributeNames", {})
        if any(alias not in condition for alias in names):
            raise ValidationFailure()
        if condition == "attribute_not_exists(#pk)" and key in self.rows:
            raise ConditionalFailure()
        if condition == "#v = :expected":
            expected = kwargs["ExpressionAttributeValues"][":expected"]["S"]
            if key not in self.rows or self.rows[key]["v"]["S"] != expected:
                raise ConditionalFailure()
        self.rows[key] = Item
        self.puts.append((key, json.loads(Item["v"]["S"])))
        return {}

    def query(self, TableName, KeyConditionExpression, ExpressionAttributeValues, **kwargs):
        pk = ExpressionAttributeValues[":pk"]["S"]
        prefix = ExpressionAttributeValues[":prefix"]["S"]
        items = [value for (row_pk, sk), value in self.rows.items() if row_pk == pk and sk.startswith(prefix)]
        items.sort(key=lambda item: item["sk"]["S"])
        if kwargs.get("Limit"):
            items = items[:kwargs["Limit"]]
        return {"Items": items}


class ConditionalFailure(Exception):
    response = {"Error": {"Code": "ConditionalCheckFailedException"}}


class ValidationFailure(Exception):
    response = {"Error": {"Code": "ValidationException"}}


class FakeIdp:
    def __init__(self, attrs=None, fail=False):
        self.attrs = attrs or [{"Name": "sub", "Value": "cognito-sub"}]
        self.fail = fail

    def get_user(self, **kwargs):
        if self.fail:
            raise RuntimeError("bad token")
        assert kwargs["AccessToken"] == "access-token"
        return {"Username": "untrusted-username", "UserAttributes": self.attrs}


class FakeStep:
    def __init__(self):
        self.started = []

    def start_execution(self, **kwargs):
        self.started.append(kwargs)
        return {"executionArn": "arn:test"}


class FakeS3:
    def __init__(self):
        self.objects = {}
        self.presigned = []

    def upload_fileobj(self, fileobj, bucket, key, ExtraArgs=None):
        self.objects[key] = fileobj.read()

    def put_object(self, Bucket, Key, Body, **kwargs):
        self.objects[Key] = Body

    def head_object(self, Bucket, Key):
        if Key not in self.objects:
            raise RuntimeError("missing")
        return {"ContentLength": len(self.objects[Key])}

    def generate_presigned_url(self, operation, Params, ExpiresIn):
        self.presigned.append((operation, Params, ExpiresIn))
        return "https://private.example/signed"

    def delete_object(self, **kwargs):
        self.objects.pop(kwargs["Key"], None)


class FakeTranscribe:
    def __init__(self):
        self.calls = []

    def start_transcription_job(self, **kwargs):
        self.request = kwargs
        self.calls.append(kwargs)
        return {}

    def get_transcription_job(self, **kwargs):
        return {"TranscriptionJob": {"TranscriptionJobStatus": "COMPLETED", "LanguageCode": "es-ES",
                                      "Transcript": {"TranscriptFileUri": "https://example.test/transcript"}}}


class DubbingTests(unittest.TestCase):
    def setUp(self):
        self.original_max_source_bytes = app.MAX_SOURCE_BYTES
        self.ddb = FakeDdb()
        self.step = FakeStep()
        self.s3 = FakeS3()
        self.idp = FakeIdp()
        self.transcribe = FakeTranscribe()
        app.reset_test_clients()
        app.set_test_clients(**{
            "dynamodb": self.ddb, "stepfunctions": self.step, "s3": self.s3,
            "cognito-idp": self.idp, "transcribe": self.transcribe,
        })
        app.BUCKET = "unit-test-bucket"
        app.STATE_MACHINE_ARN = "arn:test:state-machine"
        self.owner = "cognito-sub"
        self.note_id = "note_123-abc"
        self._put("communityNotes", self.note_id, {"authorId": self.owner, "audience": {"id": "public"}, "authorName": "Ana"})
        self._put("noteVideos", self.note_id + "/chunk_00000", base64.b64encode(b"fake-mp4").decode())

    def tearDown(self):
        app.MAX_SOURCE_BYTES = self.original_max_source_bytes
        app.reset_test_clients()

    def _put(self, collection, path, value):
        self.ddb.rows[(collection, path)] = {"pk": {"S": collection}, "sk": {"S": path}, "v": {"S": json.dumps(value)}}

    def test_get_user_sub_is_from_user_attributes_not_username(self):
        sub, _attrs = app.verify_access_token("access-token")
        self.assertEqual(sub, "cognito-sub")
        self.assertNotEqual(sub, "untrusted-username")

    def test_invalid_token_is_401(self):
        app.set_test_clients(**{"cognito-idp": FakeIdp(fail=True)})
        with self.assertRaises(app.ApiError) as caught:
            app.verify_access_token("access-token")
        self.assertEqual(caught.exception.status, 401)

    def test_language_allowlist_and_strict_note_id(self):
        for language in ("es", "pt", "zh", "fr", "en"):
            self.assertEqual(app._validate_language(language), language)
        for language in ("de", "ES", "es-MX", "", None):
            with self.assertRaises(app.ApiError):
                app._validate_language(language)
        self.assertEqual(app._validate_languages(["zh", "es", "pt"]), ["es", "pt", "zh"])
        for bad_languages in ([], ["es", "es"], ["de"], None):
            with self.assertRaises(app.ApiError):
                app._validate_languages(bad_languages)
        for bad_id in ("a/b", "../x", "", "x" * 81, "a.b"):
            with self.assertRaises(app.ApiError):
                app._validate_note_id(bad_id)

    def test_v_is_decoded_as_serialized_json(self):
        self.assertEqual(app.decode_v({"v": {"S": '{"chunk":"YWJj"}'}}), {"chunk": "YWJj"})
        self.assertEqual(app._source_bytes(app.decode_v({"v": {"S": '"YWJj"'}})), b"abc")

    def test_flattened_post_fields_are_reconstructed_for_authorization(self):
        del self.ddb.rows[("communityNotes", self.note_id)]
        self._put("communityNotes", self.note_id + "/authorId", self.owner)
        self._put("communityNotes", self.note_id + "/audience/id", "public")
        post = app._post(self.note_id)
        self.assertEqual(post["authorId"], self.owner)
        self.assertEqual(post["audience"]["id"], "public")

    def test_request_is_idempotent_and_never_accepts_body_uid(self):
        first = app.request_dubbing(self.owner, self.note_id, "fr")
        second = app.request_dubbing(self.owner, self.note_id, "fr")
        self.assertEqual(first, second)
        self.assertEqual(first["status"], "queued")
        self.assertEqual(len(self.step.started), 1)
        state = json.loads(self.step.started[0]["input"])
        self.assertEqual(state["ownerId"], self.owner)
        with self.assertRaises(app.ApiError):
            app.request_dubbing("body-supplied-uid", self.note_id, "fr")

    def test_save_dubbing_uses_only_condition_aliases_for_create_and_update(self):
        self.assertTrue(app._save_dubbing(self.note_id, {"status": "queued"}, None))
        _document, previous_value = app._dubbing_doc(self.note_id)
        self.assertTrue(app._save_dubbing(self.note_id, {"status": "processing"}, previous_value))
        document, _current_value = app._dubbing_doc(self.note_id)
        self.assertEqual(document["status"], "processing")

    def test_multiple_languages_share_one_idempotent_execution(self):
        first = app.request_dubbing(self.owner, self.note_id, ["es", "pt", "zh"])
        second = app.request_dubbing(self.owner, self.note_id, ["zh", "es", "pt"])
        self.assertEqual(first["jobId"], second["jobId"])
        self.assertEqual(first["languages"], ["es", "pt", "zh"])
        self.assertEqual(len(self.step.started), 1)
        job = json.loads(self.step.started[0]["input"])
        self.assertEqual(job["languages"], ["es", "pt", "zh"])
        self.assertEqual(len(self.transcribe.calls), 0)

    def test_wrong_author_cannot_request_or_publish(self):
        with self.assertRaises(app.ApiError) as caught:
            app.request_dubbing("attacker", self.note_id, "es")
        self.assertEqual(caught.exception.status, 404)

    def test_prepare_reconstructs_chunks_and_starts_transcribe(self):
        app.request_dubbing(self.owner, self.note_id, ["en", "fr", "es"])
        internal = json.loads(self.step.started[-1]["input"])
        result = app.prepare(internal)
        self.assertEqual(result["languages"], ["es", "fr", "en"])
        source_key = result["sourceKey"]
        self.assertEqual(self.s3.objects[source_key], b"fake-mp4")
        self.assertTrue(self.transcribe.request["IdentifyLanguage"])
        self.assertEqual(self.transcribe.request["OutputBucketName"], app.BUCKET)
        self.assertEqual(len(self.transcribe.calls), 1)

    def test_prepare_reassembles_data_url_chunks_split_at_arbitrary_offsets(self):
        payload = bytes(range(256)) * 1200
        data_url = "data:video/mp4;base64," + base64.b64encode(payload).decode()
        cuts = [10, 17, 307200]
        parts = [data_url[:cuts[0]], data_url[cuts[0]:cuts[1]], data_url[cuts[1]:cuts[2]], data_url[cuts[2]:]]
        self.ddb.rows.pop(("noteVideos", self.note_id + "/chunk_00000"))
        for index, part in enumerate(parts):
            self._put("noteVideos", f"{self.note_id}/chunk_{index:05d}", part)

        app.request_dubbing(self.owner, self.note_id, "es")
        internal = json.loads(self.step.started[-1]["input"])
        result = app.prepare(internal)

        self.assertEqual(self.s3.objects[result["sourceKey"]], payload)
        self.assertEqual(self.transcribe.request["Media"]["MediaFileUri"], f"s3://{app.BUCKET}/{result['sourceKey']}")
        self.assertEqual(len(self.transcribe.calls), 1)

    def test_prepare_reassembles_original_client_chunk_format(self):
        payload = bytes(range(256)) * 1800
        data_url = "data:video/mp4;base64," + base64.b64encode(payload).decode()
        parts = [data_url[i:i + 300 * 1024] for i in range(0, len(data_url), 300 * 1024)]
        self.assertGreater(len(parts), 1)
        self.assertEqual((len(parts[0]) - len("data:video/mp4;base64,")) % 4, 2)
        self.ddb.rows.pop(("noteVideos", self.note_id + "/chunk_00000"))
        for index, part in enumerate(parts):
            self._put("noteVideos", f"{self.note_id}/chunk_{index:05d}", part)

        app.request_dubbing(self.owner, self.note_id, "es")
        internal = json.loads(self.step.started[-1]["input"])
        result = app.prepare(internal)

        self.assertEqual(self.s3.objects[result["sourceKey"]], payload)
        self.assertEqual(len(self.transcribe.calls), 1)

    def test_prepare_enforces_decoded_source_byte_limit_at_boundary(self):
        app.MAX_SOURCE_BYTES = 8
        self.ddb.rows[("noteVideos", self.note_id + "/chunk_00000")]["v"]["S"] = json.dumps(
            base64.b64encode(b"12345678").decode()
        )
        app.request_dubbing(self.owner, self.note_id, "es")
        accepted_job = json.loads(self.step.started[-1]["input"])
        accepted = app.prepare(accepted_job)
        self.assertEqual(self.s3.objects[accepted["sourceKey"]], b"12345678")

        too_large_id = "note_limit"
        self._put("communityNotes", too_large_id, {"authorId": self.owner, "audience": {"id": "public"}})
        self._put("noteVideos", too_large_id + "/chunk_00000", base64.b64encode(b"123456789").decode())
        app.request_dubbing(self.owner, too_large_id, "fr")
        rejected_job = json.loads(self.step.started[-1]["input"])
        rejected_key = app._source_key(too_large_id, rejected_job["jobId"])
        with self.assertRaisesRegex(ValueError, "Video excede el límite configurado"):
            app.prepare(rejected_job)
        self.assertNotIn(rejected_key, self.s3.objects)
        self.assertEqual(len(self.transcribe.calls), 1)

    def test_track_url_only_for_visible_ready_track(self):
        key = "tracks/note_123-abc/es/job.wav"
        self.s3.objects[key] = b"RIFF"
        self._put("communityNotes", self.note_id + "/video/dubbing", {
            "tracks": {"es": {"status": "ready", "objectKey": key, "contentType": "audio/wav"}}
        })
        response = app.track_url("viewer-1", self.note_id, "es")
        self.assertEqual(response["url"], "https://private.example/signed")
        self.assertEqual(self.s3.presigned[-1][2], 900)

        self._put("communityNotes", self.note_id, {"authorId": self.owner, "isPrivate": True})
        with self.assertRaises(app.ApiError) as caught:
            app.track_url("viewer-1", self.note_id, "es")
        self.assertEqual(caught.exception.status, 404)
        self.assertEqual(len(self.s3.presigned), 1)

    def test_followers_visibility_is_verified_and_fails_closed(self):
        self._put("communityNotes", self.note_id, {"authorId": self.owner, "audience": {"id": "followers"}})
        with self.assertRaises(app.ApiError):
            app._authorize_audience(app._post(self.note_id), "viewer-2", self.note_id)
        self._put("followers", self.owner + "/viewer-2", {"followedAt": 1})
        app._authorize_audience(app._post(self.note_id), "viewer-2", self.note_id)

    def test_notifications_use_compatible_path_and_shape(self):
        job = {"ownerId": self.owner, "noteId": self.note_id, "language": "es", "jobId": "a" * 32}
        app._write_notification(job, "ready")
        value = app.decode_v(self.ddb.rows[("notifications", self.owner + "/dub_" + "a" * 32)])
        self.assertEqual(value["type"], "video_dubbing")
        self.assertFalse(value["read"])
        self.assertEqual(value["actionId"], self.note_id)

    def test_wav_is_valid_pcm_mono_16khz(self):
        payload = app.make_wav([(0.1, b"\x01\x00" * 100)])
        with wave.open(io.BytesIO(payload), "rb") as wav:
            self.assertEqual(wav.getnchannels(), 1)
            self.assertEqual(wav.getsampwidth(), 2)
            self.assertEqual(wav.getframerate(), 16000)
            self.assertEqual(wav.getnframes(), 1700)

    def test_check_transcription_returns_completion_without_waiting(self):
        requested = app.request_dubbing(self.owner, self.note_id, "es")
        job = {"noteId": self.note_id, "ownerId": self.owner, "language": "es", "jobId": requested["jobId"]}
        result = app.check_transcription(job, "transcribe-job")
        self.assertEqual(result["status"], "COMPLETED")
        self.assertEqual(result["transcriptUri"], "https://example.test/transcript")

    def test_publish_marks_track_ready_and_notifies_owner(self):
        requested = app.request_dubbing(self.owner, self.note_id, "es")
        job = {"noteId": self.note_id, "ownerId": self.owner, "language": "es", "jobId": requested["jobId"]}
        app.prepare(job)
        key = f"tracks/{self.note_id}/es/{job['jobId']}.wav"
        self.s3.objects[key] = b"wav-data"
        result = app.publish(job, {"objectKey": key, "contentType": "audio/wav", "durationSeconds": 1.0})
        completed = app.complete_batch(job)
        state = json.loads(self.ddb.rows[("communityNotes", self.note_id + "/video/dubbing")]["v"]["S"])
        self.assertEqual(result["status"], "ready")
        self.assertEqual(completed["status"], "ready")
        self.assertEqual(state["tracks"]["es"]["status"], "ready")
        self.assertEqual(state["jobs"]["es"]["status"], "ready")
        self.assertEqual(app.track_url("viewer", self.note_id, "es")["url"], "https://private.example/signed")
        notif_path = self.owner + "/dub_" + job["jobId"]
        self.assertEqual(app.decode_v(self.ddb.rows[("notifications", notif_path)])["status"], "ready")
        self.assertNotIn(state["sourceKey"], self.s3.objects)

    def test_fail_persists_failed_state_and_sends_notification(self):
        app.request_dubbing(self.owner, self.note_id, ["fr", "pt"])
        job = json.loads(self.step.started[-1]["input"])
        result = app._mark_failed(job, {"code": "transcription_failed"})
        state = json.loads(self.ddb.rows[("communityNotes", self.note_id + "/video/dubbing")]["v"]["S"])
        self.assertEqual(result["status"], "failed")
        self.assertEqual(state["status"], "failed")
        notif_path = self.owner + "/dub_" + job["jobId"]
        self.assertEqual(app.decode_v(self.ddb.rows[("notifications", notif_path)])["status"], "failed")

    def test_http_request_uses_authenticated_sub_without_duplicate_cors(self):
        event = {
            "headers": {"Authorization": "Bearer access-token", "Origin": "https://getdrex.com"},
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps({"action": "request", "noteId": self.note_id, "languages": ["es", "pt"], "uid": "attacker"}),
        }
        response = app.lambda_handler(event)
        self.assertEqual(response["statusCode"], 200)
        self.assertNotIn("Access-Control-Allow-Origin", response["headers"])
        state = json.loads(self.step.started[-1]["input"])
        self.assertEqual(state["ownerId"], self.owner)
        self.assertEqual(state["languages"], ["es", "pt"])

    def _request_event(self, body_extra=None):
        body = {"action": "request", "noteId": self.note_id, "languages": ["es"]}
        body.update(body_extra or {})
        return {
            "headers": {"Authorization": "Bearer access-token"},
            "requestContext": {"http": {"method": "POST"}},
            "body": json.dumps(body),
        }

    def _assert_diagnostic(self, log, stage, category, status, code, request_id=None):
        log.assert_called_once()
        rendered = " ".join(str(value) for value in log.call_args.args)
        self.assertEqual(log.call_args.args[0], "dubbing_request_diagnostic %s")
        fields = json.loads(log.call_args.args[1])
        expected = {
            "event": "dubbing_request_failure", "stage": stage,
            "category": category, "status": status, "code": code,
        }
        if request_id:
            expected["aws_request_id"] = request_id.lower()
        self.assertEqual(fields, expected)
        forbidden = (
            "access-token", "cognito-sub", self.note_id, "private-user-content",
            "Exception message", "Traceback", "X-Amz-Signature", "https://private.example",
        )
        for value in forbidden:
            self.assertNotIn(value, rendered)
        return fields

    def test_http_request_diagnostic_401_is_allowlisted_and_private(self):
        app.set_test_clients(**{"cognito-idp": FakeIdp(fail=True)})
        context = SimpleNamespace(aws_request_id="12345678-1234-5678-9abc-1234567890ab")
        with patch.object(app.logger, "warning") as log:
            response = app.lambda_handler(self._request_event(), context)
        self.assertEqual(response["statusCode"], 401)
        self.assertEqual(json.loads(response["body"]), {"error": "invalid_token"})
        self._assert_diagnostic(log, "authenticate", "authentication", 401, "invalid_token",
                                context.aws_request_id)

    def test_http_request_diagnostic_404_for_missing_video(self):
        self.ddb.rows.pop(("noteVideos", self.note_id + "/chunk_00000"))
        with patch.object(app.logger, "warning") as log:
            response = app.lambda_handler(self._request_event())
        self.assertEqual(response["statusCode"], 404)
        self.assertEqual(json.loads(response["body"]), {"error": "video_not_found"})
        self._assert_diagnostic(log, "request_dubbing", "resource_not_found", 404, "video_not_found")

    def test_http_request_diagnostic_502_does_not_log_downstream_exception(self):
        def fail_start(**kwargs):
            raise RuntimeError("Exception message contains access-token and X-Amz-Signature")

        self.step.start_execution = fail_start
        with patch.object(app.logger, "warning") as log:
            response = app.lambda_handler(self._request_event())
        self.assertEqual(response["statusCode"], 502)
        self.assertEqual(json.loads(response["body"]), {"error": "job_start_failed"})
        self._assert_diagnostic(log, "request_dubbing", "downstream_start", 502, "job_start_failed")

    def test_http_request_diagnostic_500_omits_user_content_message_and_traceback(self):
        def fail_request(*args, **kwargs):
            raise RuntimeError("Exception message private-user-content https://private.example/?X-Amz-Signature=secret")

        context = SimpleNamespace(aws_request_id="abcdefab-cdef-abcd-efab-cdefabcdefab")
        event = self._request_event({"userText": "private-user-content"})
        with patch.object(app, "request_dubbing", side_effect=fail_request), \
             patch.object(app.logger, "warning") as log:
            response = app.lambda_handler(event, context)
        self.assertEqual(response["statusCode"], 500)
        self.assertEqual(json.loads(response["body"]), {"error": "internal_error"})
        self._assert_diagnostic(log, "request_dubbing", "internal", 500, "internal_error",
                                context.aws_request_id)

    def test_http_request_success_has_no_failure_diagnostic(self):
        with patch.object(app.logger, "warning") as log:
            response = app.lambda_handler(self._request_event())
        self.assertEqual(response["statusCode"], 200)
        self.assertEqual(json.loads(response["body"])["status"], "queued")
        log.assert_not_called()

    def test_diagnostic_omits_non_uuid_request_id(self):
        with patch.object(app.logger, "warning") as log:
            app._record_request_diagnostic(
                "request_dubbing", 500, "internal_error",
                SimpleNamespace(aws_request_id="Bearer private-request-id"),
            )
        self.assertNotIn("aws_request_id", json.loads(log.call_args.args[1]))
        self.assertNotIn("private-request-id", " ".join(map(str, log.call_args.args)))


if __name__ == "__main__":
    unittest.main()

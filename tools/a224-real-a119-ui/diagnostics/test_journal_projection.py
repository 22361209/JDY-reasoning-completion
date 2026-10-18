"""Fake journal gate only. Never open the actual frozen run journal."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import types
import unittest
from unittest import mock

SOURCE = Path(__file__).with_name("journal-projection.py")
spec = importlib.util.spec_from_file_location("journal_projection", SOURCE)
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
ACTUAL_DIRECTORY = helper.JOURNAL_DIRECTORY
EVIDENCE = Path("/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-ui-20261019-0308/evidence")
CANARY = "CANARY_SECRET_NEVER_PUBLIC_09c460_credential_cookie_sql_env"
IDS = {"pg": "1" * 64, "redis": "2" * 64, "network": "3" * 64, "backend": "4" * 64}


def runtime(**extra):
    return {"pending": [], "containers": [], "network": None, "unknown": False,
            "volumes": [], "createReceipts": [], "verificationFailure": None,
            "backend": None, "clientsDrained": False, "cleanupComplete": False,
            "cleanupReceipt": None, **extra}


def private_resource(role, started=False):
    return {"id": IDS[role], "role": role, "running": started, "paused": False,
            "startedAt": "2026-10-18T20:00:00.123456789Z" if started else "0001-01-01T00:00:00Z",
            "name": CANARY, "image": CANARY, "Env": [CANARY],
            "securityConfig": {"cmd": [CANARY]}, "mounts": [{"source": CANARY}],
            "labels": {CANARY: CANARY}, "sessionToken": CANARY}


@contextlib.contextmanager
def fake_journal(rows=None):
    # The sole allowed diagnostic-helper-* fake directory is deleted afterwards.
    with tempfile.TemporaryDirectory(prefix="diagnostic-helper-fake-", dir=EVIDENCE) as temporary:
        directory = Path(temporary) / "journal"
        directory.mkdir(mode=0o700)
        os.chmod(temporary, 0o700)
        rows = [runtime() for _ in range(30)] if rows is None else rows
        for name, row in zip(helper.FILENAMES, rows, strict=True):
            target = directory / name
            target.write_text(json.dumps(row) + "\n")
            target.chmod(0o600)
        with mock.patch.object(helper, "JOURNAL_DIRECTORY", str(directory)):
            yield directory


class ProjectionContracts(unittest.TestCase):
    def test_canary_filtered_and_exact_file_pins_and_full_ids(self):
        rows = [runtime() for _ in range(30)]
        rows[0] = runtime(pending=[{"kind": "container", "spec": {"role": "pg", "Env": [CANARY]},
                                   "creationAttempted": True, "verificationFailure": CANARY,
                                   "createReceipt": {"closed": True, "code": 0, "returnedID": IDS["pg"],
                                                     "requestDigest": CANARY, "rawError": CANARY}}],
                          unknown=True, Env=[CANARY], rawSql=CANARY)
        rows[1] = runtime(containers=[private_resource("pg"), private_resource("redis")],
                          network={"id": IDS["network"], "Labels": {CANARY: CANARY}, "Options": {"secret": CANARY}})
        rows[2] = runtime(containers=[private_resource("pg", True), private_resource("redis", True)])
        rows[3] = {"kind": "backend-created", "phase": "a119-ui", "identity": private_resource("backend"),
                   "id": IDS["backend"], "allocationPending": True}
        rows[4] = {"kind": "backend-started", "identity": private_resource("backend", True)}
        rows[5] = {"kind": "ASSEMBLY_SUBSTRATE_READY", "role": "pg", "state": "READY", "cid": IDS["pg"],
                   "startedAt": "2026-10-18T20:00:00Z", "databaseProof": {"password": CANARY}, "daemonId": CANARY}
        rows[6] = {"kind": "backend-verification-failure", "verificationFailure": CANARY,
                   "pending": True, "unknown": True, "creationAttempted": True, "current": private_resource("backend")}
        rows[7] = {"kind": CANARY, "unknown": True, CANARY: CANARY}
        rows[29] = {"kind": "A119_SUBSTRATE_RETAINED", "runId": CANARY,
                    "reason": "BUSINESS_OR_CLOSURE_NOT_PROVEN", "actualAcceptance": False}
        with fake_journal(rows) as directory:
            before = {name: (directory / name).read_bytes() for name in helper.FILENAMES}
            projected = helper.project_journal()
            serialized = json.dumps(projected)
            self.assertNotIn(CANARY, serialized)
            for forbidden in ("Env", "rawSql", "securityConfig", "mounts", "sessionToken", "databaseProof", "daemonId"):
                self.assertNotIn('"' + forbidden + '"', serialized)
            self.assertEqual(projected["fileCount"], 30)
            for index, record in enumerate(projected["records"]):
                self.assertEqual(record["sequence"], index)
                self.assertEqual(record["bytes"], len(before[record["file"]]))
                self.assertEqual(record["sha256"], hashlib.sha256(before[record["file"]]).hexdigest())
                self.assertEqual((directory / record["file"]).read_bytes(), before[record["file"]])
            for identifier in IDS.values():
                self.assertIn(identifier, serialized)
            self.assertTrue(projected["recordedUnknownEver"])
            self.assertTrue(projected["pendingEverObserved"])
            self.assertTrue(projected["creationAttemptedEverObserved"])
            self.assertFalse(projected["cleanupAuthorized"])
            self.assertFalse(projected["retryAuthorized"])
            self.assertFalse(projected["originalFailureReclassified"])

    def test_path_constant_and_wrong_path_before_io(self):
        self.assertEqual(ACTUAL_DIRECTORY, "/private/tmp/a224-a119_ui-02a626b321de4470bc8be14029a14be3/journal")
        with mock.patch.object(helper.os, "open", side_effect=AssertionError("must not open")) as opened:
            with self.assertRaisesRegex(helper.ProjectionRefused, "PATH_REFUSED"):
                helper.project_journal("/different/" + CANARY)
            opened.assert_not_called()

    def test_symlink_file_directory_and_ancestor_refused(self):
        for target_kind in ("file", "directory", "ancestor"):
            with self.subTest(target_kind=target_kind), fake_journal() as directory:
                if target_kind == "file":
                    target = directory / helper.FILENAMES[0]
                    target.unlink()
                    target.symlink_to(directory / helper.FILENAMES[1])
                    candidate = str(directory)
                elif target_kind == "directory":
                    link = directory.parent / "link"
                    link.symlink_to(directory, target_is_directory=True)
                    candidate = str(link)
                else:
                    actual = directory.parent / "actual"
                    actual.mkdir(mode=0o700)
                    directory.rename(actual / "journal")
                    link = directory.parent / "link"
                    link.symlink_to(actual, target_is_directory=True)
                    candidate = str(link / "journal")
                with mock.patch.object(helper, "JOURNAL_DIRECTORY", candidate):
                    with self.assertRaises((helper.ProjectionRefused, OSError)):
                        helper.project_journal()

    def test_mode_uid_and_hardlink_refused(self):
        for tamper in ("file-mode", "directory-mode", "parent-mode", "file-uid", "directory-uid", "hardlink"):
            with self.subTest(tamper=tamper), fake_journal() as directory:
                target = directory / helper.FILENAMES[0]
                if tamper == "file-mode":
                    target.chmod(0o644)
                elif tamper == "directory-mode":
                    directory.chmod(0o755)
                elif tamper == "parent-mode":
                    directory.parent.chmod(0o755)
                elif tamper == "hardlink":
                    second = directory / helper.FILENAMES[1]
                    second.unlink()
                    os.link(target, second)
                if tamper == "file-uid":
                    original_stat = helper.os.stat
                    def wrong_uid(*args, **kwargs):
                        result = original_stat(*args, **kwargs)
                        if stat.S_ISREG(result.st_mode):
                            return types.SimpleNamespace(**{key: getattr(result, key) for key in
                                ("st_dev", "st_ino", "st_mode", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")},
                                st_uid=result.st_uid + 1)
                        return result
                    guard = mock.patch.object(helper.os, "stat", side_effect=wrong_uid)
                elif tamper == "directory-uid":
                    guard = mock.patch.object(helper.os, "getuid", return_value=os.getuid() + 1)
                else:
                    guard = contextlib.nullcontext()
                with guard, self.assertRaises(helper.ProjectionRefused):
                    helper.project_journal()

    def test_exact_thirty_files_and_size_limit(self):
        for tamper in ("missing", "extra", "empty", "large"):
            with self.subTest(tamper=tamper), fake_journal() as directory:
                target = directory / helper.FILENAMES[0]
                if tamper == "missing":
                    target.unlink()
                elif tamper == "extra":
                    (directory / ".pending").write_text(CANARY)
                elif tamper == "empty":
                    target.write_bytes(b"")
                else:
                    target.write_bytes(b"x" * (helper.MAX_FILE_BYTES + 1))
                with self.assertRaises(helper.ProjectionRefused):
                    helper.project_journal()

    def test_json_rejects_duplicates_nonfinite_invalid_and_nonobject(self):
        for raw in (b'{"unknown":true,"unknown":false}', b'{"x":NaN}', b'[]', b'\xff', b'{'):
            with self.subTest(raw_kind=str(type(raw))), fake_journal() as directory:
                (directory / helper.FILENAMES[0]).write_bytes(raw)
                with self.assertRaisesRegex(helper.ProjectionRefused, "JSON_REFUSED"):
                    helper.project_journal()

    def test_error_allowlist_and_sticky_unknown_pending(self):
        rows = [runtime() for _ in range(30)]
        rows[0] = {"kind": "pending-backend-container", "phase": "a119-ui", "creationAttempted": True}
        rows[1] = {"kind": "backend-verification-failure", "verificationFailure": "BACKEND_START_UNKNOWN",
                   "pending": True, "unknown": True, "createReceipt": {"returnedID": CANARY, "closed": True, "code": 0}}
        rows[2] = {"kind": "backend-verification-failure", "verificationFailure": "BACKEND_START_UNKNOWN:" + CANARY,
                   "pending": False, "unknown": False}
        rows[3] = {"kind": "backend-removed"}
        with fake_journal(rows):
            result = helper.project_journal()
        self.assertEqual(result["records"][1]["verificationFailure"], "BACKEND_START_UNKNOWN")
        self.assertEqual(result["records"][2]["verificationFailure"], helper.OTHER)
        self.assertEqual(result["records"][1]["createReceipt"]["returnedID"], helper.OTHER)
        self.assertTrue(result["recordedUnknownEver"])
        self.assertTrue(result["pendingEverObserved"])
        self.assertTrue(result["historicalUnknownPreserved"])
        self.assertNotIn(CANARY, json.dumps(result))
        rows = [runtime() for _ in range(30)]
        rows[0] = {"kind": CANARY, "unknown": True}
        with fake_journal(rows):
            unknown_kind_result = helper.project_journal()
        self.assertTrue(unknown_kind_result["recordedUnknownEver"])
        self.assertEqual(unknown_kind_result["records"][0]["kind"], helper.OTHER)

    def test_read_only_flags_and_mid_read_change_refused(self):
        with fake_journal():
            original_open = helper.os.open
            opened = []
            def observe_open(name, flags, *args, **kwargs):
                opened.append(flags)
                return original_open(name, flags, *args, **kwargs)
            with mock.patch.object(helper.os, "open", side_effect=observe_open):
                helper.project_journal()
            self.assertTrue(opened)
            for flags in opened:
                self.assertEqual(flags & os.O_ACCMODE, os.O_RDONLY)
                self.assertTrue(flags & os.O_NOFOLLOW)
                self.assertFalse(flags & (os.O_CREAT | os.O_TRUNC | os.O_APPEND))
        with fake_journal() as directory:
            original_read = helper.os.read
            changed = False
            def changing_read(*args):
                nonlocal changed
                result = original_read(*args)
                if result and not changed:
                    changed = True
                    (directory / helper.FILENAMES[-1]).chmod(0o644)
                return result
            with mock.patch.object(helper.os, "read", side_effect=changing_read):
                with self.assertRaises(helper.ProjectionRefused):
                    helper.project_journal()

    def test_cli_never_exposes_raw_error_or_argument(self):
        for args, exception in ((["--unknown", CANARY], None), (["--project-frozen-journal"], RuntimeError(CANARY))):
            sink = io.StringIO()
            with contextlib.redirect_stdout(sink), mock.patch.object(helper, "project_journal", side_effect=exception) as project:
                code = helper.main(args)
            self.assertEqual(code, 1)
            result = json.loads(sink.getvalue())
            self.assertIn(result["code"], helper.REFUSAL_CODES)
            self.assertNotIn(CANARY, sink.getvalue())
            self.assertFalse(result["cleanupAuthorized"])
            if exception is None:
                project.assert_not_called()


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""Small additive diagnostic; v1 and its first result remain immutable.

Only root may use --project-fixed-run after review. --fake-contracts exercises
the new classifiers and directory metadata against temporary fake files only.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import types

BASE_SHA = "a2222daf3c829ee0ff1cbd6c927d34bf37028a4fbf42ff69e8dff6d2e3adce64"
_BASE = None
FIXED_MARKERS = (
    ("CONNECTION_REFUSED", r"\bConnection refused\b|\bECONNREFUSED\b"),
    ("POSTGRESQL", r"\bPostgreSQL\b|\borg\.postgresql\b|\bPSQLException\b|jdbc:postgresql:"),
    ("REDIS", r"\bRedis\b|\bRedisConnectionFailureException\b|\bRedisConnectionException\b|\bio\.lettuce\b|\bJedisConnectionException\b"),
    ("AUTH_FAILED", r"password authentication failed|\bWRONGPASS\b|\bNOAUTH\b|\bauthentication failed\b|invalid username-password pair|\b28P01\b"),
    ("CONTEXT_THRESHOLD", r"ApplicationContext failure threshold|context failure threshold"),
)
# Endpoint strings are public fixed constants, never captured from private text.
# 127.0.0.1 is in the pinned public application.properties (bfc4688b...fc7).
# Ports below are the approved two host ports and the two default ports
# explicitly requested for this diagnostic. No other endpoint is projected.
FIXED_ENDPOINTS = (
    ("HOST_LOOPBACK_IPV4", r"(?<![A-Za-z0-9_.])127\.0\.0\.1(?![A-Za-z0-9_.])"),
    ("HOST_LOCALHOST", r"(?<![A-Za-z0-9_.])localhost(?![A-Za-z0-9_.])"),
    ("POSTGRESQL_APPROVED_54278", r"(?<![A-Za-z0-9_])54278(?![A-Za-z0-9_])"),
    ("REDIS_APPROVED_63278", r"(?<![A-Za-z0-9_])63278(?![A-Za-z0-9_])"),
    ("POSTGRESQL_DEFAULT_5432", r"(?<![A-Za-z0-9_])5432(?![A-Za-z0-9_])"),
    ("REDIS_DEFAULT_6379", r"(?<![A-Za-z0-9_])6379(?![A-Za-z0-9_])"),
)
SUMMARY = re.compile(r"^\[(?:ERROR|INFO)\][ \t]+Tests run:[ \t]*([0-9]{1,6}),[ \t]*Failures:[ \t]*([0-9]{1,6}),[ \t]*Errors:[ \t]*([0-9]{1,6}),[ \t]*Skipped:[ \t]*([0-9]{1,6})[ \t]*\r?$", re.MULTILINE)


def _base_module():
    global _BASE
    if _BASE is None:
        path = Path(__file__).with_name("project-java-failure.py")
        if path.resolve(strict=True) != path:
            raise ValueError("A119_FAILURE_DIAGNOSTIC_V2_REFUSED")
        before = os.lstat(path)
        if not stat.S_ISREG(before.st_mode) or before.st_uid != os.getuid() or before.st_mode & 0o022:
            raise ValueError("A119_FAILURE_DIAGNOSTIC_V2_REFUSED")
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as handle:
            opened = os.fstat(handle.fileno())
            data = handle.read(65537)
            after = os.fstat(handle.fileno())
        keys = ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns", "st_mode", "st_uid")
        if len(data) > 65536 or any(getattr(before, k) != getattr(opened, k) or getattr(before, k) != getattr(after, k) or getattr(before, k) != getattr(os.lstat(path), k) for k in keys) or hashlib.sha256(data).hexdigest() != BASE_SHA:
            raise ValueError("A119_FAILURE_DIAGNOSTIC_V2_REFUSED")
        module = types.ModuleType("reviewed_java_failure_v1")
        module.__file__ = str(path)
        exec(compile(data, str(path), "exec"), module.__dict__)
        _BASE = module
    return _BASE


def _additional_markers(text):
    numbers = sorted({tuple(map(int, match.groups())) for match in SUMMARY.finditer(text)})
    return {
        "fixedMarkers": {key: bool(re.search(pattern, text, re.IGNORECASE)) for key, pattern in FIXED_MARKERS},
        "fixedEndpointMentions": {key: bool(re.search(pattern, text, re.IGNORECASE)) for key, pattern in FIXED_ENDPOINTS},
        "anchoredMavenSummaries": [dict(zip(("tests", "failures", "errors", "skipped"), row)) for row in numbers],
        "summaryIsUnverifiedLogText": True,
        "methodExecutionCountInferred": False,
    }


def _report_metadata(base, methods, location):
    base._check(location in ("CUSTOM", "DEFAULT"))
    suffix = "a119-surefire-reports" if location == "CUSTOM" else "surefire-reports"
    directory = base.OWNED / "backend/target" / suffix
    present = base._directory_present(directory)
    before = base._private_directory(directory) if present else None
    names = set(os.listdir(directory)) if present else set()
    expected = {"TEST-" + name + ".xml" for name in methods}
    reports = []
    for name in methods:
        file = directory / ("TEST-" + name + ".xml")
        exists = file.name in names
        row = {"className": name, "present": exists}
        if exists:
            info = os.lstat(file)
            base._check(stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode)
                        and info.st_uid == os.getuid() and info.st_nlink == 1
                        and stat.S_IMODE(info.st_mode) == 0o600)
            row.update({"bytes": info.st_size, "mode": 0o600, "ownerMatches": True,
                        "mtimeNs": info.st_mtime_ns})
            base._check(base._identity(info) == base._identity(os.lstat(file)))
        reports.append(row)
    if present:
        base._check(before == base._private_directory(directory))
    return {"location": location, "directoryPresent": present, "expectedReports": reports,
            "unknownEntryCount": len(names - expected), "xmlContentRead": False}


def project_fixed_run_v2():
    try:
        base = _base_module()
        result = base._project()  # Same reviewed exact exit binding/private guards.
        before = base._private_directory(base.OWNED)
        _, methods, _ = base._allowlists()
        logs = [base._read(base.OWNED / name, private=True, maximum=base.MAX_LOG_BYTES) for name in base.LOG_NAMES]
        base._check([pin for _, _, pin in logs] == result["logPins"])
        additional = _additional_markers("\n".join(data.decode("utf-8", errors="replace") for data, _, _ in logs))
        report_metadata = [_report_metadata(base, methods, kind) for kind in ("CUSTOM", "DEFAULT")]
        for name, (_, identity, pin) in zip(base.LOG_NAMES, logs):
            _, final_identity, final_pin = base._read(base.OWNED / name, private=True, maximum=base.MAX_LOG_BYTES)
            base._check(identity == final_identity and pin == final_pin)
        base._check(before == base._private_directory(base.OWNED))
        base._check(base._public_json(base.EXIT_PROJECTION, base.EXIT_PROJECTION_SHA)[1][1] == result["exitProjection"])
        result.update({"version": 2, "additionalDiagnostic": additional,
                       "reportDirectoryMetadata": report_metadata, "testsPassedInferred": False})
        return result
    except Exception:
        pass
    raise ValueError("A119_FAILURE_DIAGNOSTIC_V2_REFUSED") from None


def _fake_contracts():
    import tempfile
    import unittest
    from unittest import mock
    secret = "PRIVATE_PASSWORD_SENTINEL_UNKNOWN_ENDPOINT"

    class NewContracts(unittest.TestCase):
        def test_added_markers_and_fixed_endpoints_only(self):
            text = ("org.postgresql.util.PSQLException Connection refused 127.0.0.1:54278 "
                    "Redis io.lettuce 127.0.0.1:63278 localhost:5432 localhost:6379 "
                    "password authentication failed WRONGPASS ApplicationContext failure threshold " + secret)
            result = _additional_markers(text)
            self.assertTrue(all(result["fixedMarkers"].values()))
            self.assertTrue(all(result["fixedEndpointMentions"].values()))
            self.assertNotIn(secret, json.dumps(result))
            self.assertTrue(all(type(x) is bool for x in result["fixedMarkers"].values()))

        def test_unknown_endpoint_numbers_do_not_escape_or_match_substrings(self):
            result = _additional_markers(secret + ":99999 154278 a63278z 54321 16379 127.0.0.10 localhost.private")
            self.assertFalse(any(result["fixedEndpointMentions"].values()))
            self.assertNotIn(secret, json.dumps(result))
            self.assertEqual(result["anchoredMavenSummaries"], [])

        def test_only_anchored_numeric_summary_not_method_execution_proof(self):
            text = ("[ERROR] Tests run: 34, Failures: 0, Errors: 34, Skipped: 0\n"
                    "[INFO] Tests run: 6, Failures: 0, Errors: 0, Skipped: 1\n"
                    "prefix [ERROR] Tests run: 99, Failures: 0, Errors: 0, Skipped: 0\n"
                    "[ERROR] Tests run: 88, Failures: 0, Errors: 0, Skipped: 0 -- " + secret + "\n"
                    "[ERROR] Tests run: 9999999999999999, Failures: 0, Errors: 0, Skipped: 0\n")
            result = _additional_markers(text)
            self.assertEqual(result["anchoredMavenSummaries"], [dict(tests=6, failures=0, errors=0, skipped=1), dict(tests=34, failures=0, errors=34, skipped=0)])
            self.assertFalse(result["methodExecutionCountInferred"])
            self.assertTrue(result["summaryIsUnverifiedLogText"])
            self.assertNotIn(secret, json.dumps(result))

        def test_default_and_custom_fixed_metadata_never_read_xml(self):
            base = _base_module()
            _, methods, _ = base._allowlists()
            with tempfile.TemporaryDirectory(prefix="a119-v2-fake-") as temporary:
                owned = Path(temporary).resolve()
                target = owned / "backend/target"
                target.mkdir(parents=True, mode=0o700)
                (owned / "backend").chmod(0o700)
                default = target / "surefire-reports"
                default.mkdir(mode=0o700)
                for name in methods:
                    file = default / ("TEST-" + name + ".xml")
                    file.write_text(secret)
                    file.chmod(0o600)
                (default / secret).write_text(secret)
                with mock.patch.object(base, "OWNED", owned), mock.patch.object(base, "_read", side_effect=AssertionError("XML read forbidden")):
                    custom = _report_metadata(base, methods, "CUSTOM")
                    report = _report_metadata(base, methods, "DEFAULT")
                self.assertFalse(custom["directoryPresent"])
                self.assertTrue(report["directoryPresent"])
                self.assertEqual(sum(x["present"] for x in report["expectedReports"]), 8)
                self.assertEqual(report["unknownEntryCount"], 1)
                self.assertFalse(report["xmlContentRead"])
                self.assertNotIn(secret, json.dumps(report))
                self.assertNotIn(str(owned), json.dumps(report))

        def test_default_metadata_symlink_or_nonprivate_file_refuses(self):
            base = _base_module()
            _, methods, _ = base._allowlists()
            with tempfile.TemporaryDirectory(prefix="a119-v2-refuse-fake-") as temporary:
                owned = Path(temporary).resolve()
                directory = owned / "backend/target/surefire-reports"
                directory.mkdir(parents=True, mode=0o700)
                (owned / "backend").chmod(0o700)
                (owned / "backend/target").chmod(0o700)
                file = directory / ("TEST-" + next(iter(methods)) + ".xml")
                file.write_text(secret)
                file.chmod(0o644)
                with mock.patch.object(base, "OWNED", owned):
                    with self.assertRaises(base._Refused):
                        _report_metadata(base, methods, "DEFAULT")
                    file.unlink()
                    file.symlink_to(owned / "absent")
                    with self.assertRaises(base._Refused):
                        _report_metadata(base, methods, "DEFAULT")

    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(NewContracts))
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    if sys.argv[1:] == ["--fake-contracts"]:
        raise SystemExit(_fake_contracts())
    if sys.argv[1:] != ["--project-fixed-run"]:
        raise SystemExit("A119_EXPLICIT_FIXED_DIAGNOSTIC_V2_MODE_REQUIRED")
    try:
        print(json.dumps(project_fixed_run_v2(), sort_keys=True))
    except Exception:
        print(json.dumps({"kind": "A119_FAILURE_DIAGNOSTIC_V2_REFUSED"}))
        raise SystemExit(1)

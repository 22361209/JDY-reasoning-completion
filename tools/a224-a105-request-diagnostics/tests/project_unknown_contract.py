"""Synthetic-only contracts: never dispatch the fixed production entry.

All fixture writes stay under this package's explicitly assigned evidence prefix.
No actual retained private-directory operation is available to SyntheticFS.
"""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.dont_write_bytecode = True
SOURCE = Path(__file__).resolve().parents[1] / "project-unknown.py"
EVIDENCE = Path("/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-request-diagnostics-20261019-1029/evidence")
spec = importlib.util.spec_from_file_location("a105_unknown_projector", SOURCE)
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class SyntheticFS(p.NativeFS):
    def __init__(self, directory):
        self.directory = str(directory.resolve())
        self.opened = []
        self.statted = []
        self.live = set()
        self.list_calls = 0
        self.on_read = None
        self.on_stat = None
        self.on_open = None
        self.on_names = None

    def open_directory(self):
        fd, identity = p._open_directory(self.directory)
        self.live.add(fd)
        return fd, identity

    def verify_directory(self, fd, identity):
        p._verify_directory(self.directory, fd, identity)

    def names(self, fd):
        self.list_calls += 1
        if self.on_names:
            self.on_names(self.list_calls)
        return super().names(fd)

    def stat_at(self, directory_fd, name):
        self.statted.append(name)
        result = super().stat_at(directory_fd, name)
        return self.on_stat(name, result) if self.on_stat else result

    def open_at(self, directory_fd, name):
        if self.on_open:
            self.on_open(name)
        fd = super().open_at(directory_fd, name)
        self.opened.append(name)
        self.live.add(fd)
        return fd

    def read(self, fd, limit):
        result = super().read(fd, limit)
        if self.on_read:
            hook, self.on_read = self.on_read, None
            hook()
        return result

    def close(self, fd):
        super().close(fd)
        self.live.remove(fd)


class UnknownProjectionContract(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(
            prefix="projection-implementation-synthetic-", dir=EVIDENCE)
        self.directory = Path(self.temp.name).resolve()
        self.fs = SyntheticFS(self.directory)

    def tearDown(self):
        self.assertEqual(self.fs.live, set(), "all synthetic descriptors must close")
        self.temp.cleanup()

    def write(self, name, value=None, raw=None):
        path = self.directory / name
        payload = raw if raw is not None else json.dumps(value).encode()
        with path.open("xb") as stream:
            stream.write(payload)
        path.chmod(0o600)
        return path

    def record(self, ordinal, code="A105_TRANSPORT_INCOMPLETE", receipt=None):
        return self.write(f"{ordinal:06d}-request-unknown.json",
                          {"receiptId": receipt, "code": code})

    def project(self, **kwargs):
        result = p.project_unknown(fs=self.fs, **kwargs)
        self.assertEqual(p.validate_public_projection(result), result)
        self.assertLessEqual(len(json.dumps(result).encode()), 8192)
        self.assertEqual(self.fs.live, set())
        return result

    def refused(self, result, code):
        self.assertEqual(result["status"], "REFUSED")
        self.assertEqual(result["code"], code)
        self.assertEqual(result["unknownFileCount"], 0)
        self.assertEqual(result["unknownsOmittedByOutputBound"], 0)
        self.assertEqual(result["unknowns"], [])
        self.assertIsNone(result["earliestPersistedUnknownOrdinal"])
        self.assertIs(result["stableInputsVerified"], False)

    def test_first_four_sorted_unknown_only_and_nonclaims(self):
        for ordinal in [10, 2, 7, 5, 4]:
            self.record(ordinal, receipt=f"{p.RUN_ID}:a105:{ordinal}")
        for name in ["000001-request-started.json", "000003-request-completed.json",
                     "config.json", "000006-request-unknown.json.extra",
                     "12345-request-unknown.json", "secret.txt"]:
            self.write(name, raw=b"SYNTHETIC_FORBIDDEN_CONTENT")
        result = self.project()
        self.assertEqual(result["status"], "PROJECTED_METADATA_ONLY")
        self.assertEqual(result["unknownFileCount"], 5)
        self.assertEqual(result["unknownsOmittedByOutputBound"], 1)
        self.assertEqual([r["ordinal"] for r in result["unknowns"]], [2, 4, 5, 7])
        expected = [f"{n:06d}-request-unknown.json" for n in [2, 4, 5, 7]]
        self.assertEqual(self.fs.opened, expected)
        self.assertEqual(set(self.fs.statted), set(expected))
        self.assertEqual(result["earliestPersistedUnknownOrdinal"], 2)
        for key in ["rootCauseProven", "firstActualUnknownProven",
                    "publicLogoutCausallyLinked", "cleanupAuthorized", "retryAuthorized"]:
            self.assertIs(result[key], False)
        self.assertIs(result["journalOrderOnly"], True)

    def test_empty_selection_never_stats_unrelated_children(self):
        self.write("000001-request-started.json", raw=b"SYNTHETIC_SNAPSHOT")
        (self.directory / "ignored-link").symlink_to("unavailable-target")
        result = self.project()
        self.assertEqual(result["status"], "NO_DURABLE_UNKNOWN")
        self.assertEqual(self.fs.statted, [])
        self.assertEqual(self.fs.opened, [])

    def test_unknown_code_cannot_escape_finite_mapping(self):
        sentinel = "A105_SYNTHETIC_SECRET_VALUE"
        for candidate in [sentinel, {"secret": sentinel}, [sentinel], 7, None, True]:
            with self.subTest(candidateType=type(candidate).__name__):
                data = json.dumps({"receiptId": None, "code": candidate}).encode()
                row = p._decode_record(data, 1)
                self.assertEqual(row, {"ordinal": 1, "receiptId": None,
                                       "code": "UNCLASSIFIED_CODE"})
                self.assertNotIn(sentinel, json.dumps(row))
        self.record(1, code={"secret": sentinel})
        self.assertEqual(self.project()["unknowns"][0]["code"], "UNCLASSIFIED_CODE")

    def test_duplicate_key_refuses_without_prior_partial_projection(self):
        self.record(1)
        self.write("000002-request-unknown.json",
                   raw=b'{"receiptId":null,"code":"ERR_ASSERTION","code":"SYNTHETIC_SECRET"}')
        result = self.project()
        self.refused(result, "DUPLICATE_METADATA_KEY")
        self.assertNotIn("SYNTHETIC_SECRET", json.dumps(result))

    def test_exact_schema_and_same_run_receipt(self):
        bad = [b'{"receiptId":null}', b'{"receiptId":null,"code":"ERR_ASSERTION","body":{}}',
               b'{"receiptId":null,"code":NaN}', b'[]', b'\xff', b'{}{}',
               json.dumps({"receiptId": "another-run:a105:1", "code": "ERR_ASSERTION"}).encode(),
               json.dumps({"receiptId": p.RUN_ID + ":a105:01", "code": "ERR_ASSERTION"}).encode(),
               json.dumps({"receiptId": p.RUN_ID + ":a105:1000000", "code": "ERR_ASSERTION"}).encode()]
        for data in bad:
            with self.subTest(case=bad.index(data)):
                with self.assertRaises(p._Refused) as caught:
                    p._decode_record(data, 1)
                self.assertEqual(caught.exception.safe_code, "INPUT_SCHEMA_REFUSED")
        self.record(1, receipt=p.RUN_ID + ":a105:0")
        self.record(2, receipt=None)
        self.assertEqual(len(self.project()["unknowns"]), 2)

    def test_symlink_and_noncanonical_path_are_refused(self):
        target = self.write("unread-target", {"receiptId": None, "code": "ERR_ASSERTION"})
        link = self.directory / "000001-request-unknown.json"
        link.symlink_to(target)
        self.refused(self.project(), "INPUT_PERMISSION_REFUSED")
        self.assertEqual(self.fs.opened, [])
        # A spelling alias is rejected before directory open; it is synthetic.
        with self.assertRaises(p._Refused) as caught:
            p._open_directory(str(self.directory) + "/.")
        self.assertEqual(caught.exception.safe_code, "INPUT_SCOPE_REFUSED")
        with mock.patch.object(self.fs, "stat_at", side_effect=AssertionError("must not stat")):
            with self.assertRaises(p._Refused):
                p._read_record(self.fs, -1, "../000001-request-unknown.json", p.Control())

    def test_hardlink_permissions_uid_and_directory_mode(self):
        path = self.record(1)
        os.link(path, self.directory / "ignored-hardlink")
        self.refused(self.project(), "INPUT_PERMISSION_REFUSED")
        (self.directory / "ignored-hardlink").unlink()
        path.chmod(0o644)
        self.refused(self.project(), "INPUT_PERMISSION_REFUSED")
        path.chmod(0o600)
        def other_uid(_name, info):
            values = {key: getattr(info, key) for key in p.IDENTITY_FIELDS}
            values["st_uid"] = 502
            return types.SimpleNamespace(**values)
        self.fs.on_stat = other_uid
        self.refused(self.project(), "INPUT_PERMISSION_REFUSED")
        self.fs.on_stat = None
        self.directory.chmod(0o755)
        try:
            self.refused(self.project(), "INPUT_PERMISSION_REFUSED")
        finally:
            self.directory.chmod(0o700)
        self.assertEqual(self.fs.opened, [])

    def test_identity_replacement_before_open_is_refused(self):
        path = self.record(1)
        def replace(_):
            path.unlink()
            self.record(1, code="ERR_ASSERTION")
        self.fs.on_open = replace
        self.refused(self.project(), "INPUT_IDENTITY_CHANGED")

    def test_file_identity_drift_after_read_is_refused(self):
        path = self.record(1)
        before = path.stat()
        self.fs.on_read = lambda: os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns + 1000000))
        self.refused(self.project(), "INPUT_IDENTITY_CHANGED")

    def test_directory_listing_or_identity_drift_is_refused(self):
        self.record(1)
        self.fs.on_read = lambda: self.write("unrelated-added", raw=b"SYNTHETIC")
        self.refused(self.project(), "INPUT_IDENTITY_CHANGED")
        self.assertNotIn("unrelated-added", self.fs.statted)
        before = self.directory.stat()
        self.fs.on_read = lambda: os.utime(self.directory,
            ns=(before.st_atime_ns, before.st_mtime_ns + 1000000))
        self.refused(self.project(), "INPUT_IDENTITY_CHANGED")

    def test_byte_limit_and_exact_boundary(self):
        raw = b'{"receiptId":null,"code":"ERR_ASSERTION"}'
        path = self.write("000001-request-unknown.json", raw=raw + b" " * (4096-len(raw)))
        self.assertEqual(self.project()["status"], "PROJECTED_METADATA_ONLY")
        path.unlink()
        self.write("000001-request-unknown.json", raw=raw + b" " * (4097-len(raw)))
        self.fs.opened.clear()
        self.refused(self.project(), "INPUT_LIMIT_EXCEEDED")
        self.assertEqual(self.fs.opened, [])

    def test_growth_and_stale_metadata_never_read_beyond_declared_cap(self):
        raw = b'{"receiptId":null,"code":"ERR_ASSERTION"}'
        for declared_size, stale_metadata in [(len(raw), False), (4096, False), (4096, True)]:
            with self.subTest(declaredSize=declared_size, staleMetadata=stale_metadata):
                name = "000001-request-unknown.json"
                path = self.directory / name
                if path.exists():
                    path.unlink()
                self.write(name, raw=raw + b" " * (declared_size - len(raw))
                           + (b" " * 4096 if stale_metadata else b""))
                requested, returned = [], []
                native_read, native_fstat = self.fs.read, self.fs.fstat
                fstat_calls = [0]

                def declared(info):
                    values = {key: getattr(info, key) for key in p.IDENTITY_FIELDS}
                    values["st_size"] = declared_size
                    return types.SimpleNamespace(**values)

                def bounded_read(fd, limit):
                    self.assertLessEqual(limit, declared_size - sum(returned))
                    self.assertLessEqual(limit, 4096 - sum(returned))
                    if not requested and not stale_metadata:
                        # Growth after the initial stat/fstat, before actual read.
                        with path.open("ab") as stream:
                            stream.write(b" " * 4096)
                    requested.append(limit)
                    piece = native_read(fd, limit)
                    returned.append(len(piece))
                    self.assertLessEqual(sum(returned), 4096)
                    return piece

                def stale_first_fstat(fd):
                    fstat_calls[0] += 1
                    actual = native_fstat(fd)
                    return declared(actual) if stale_metadata and fstat_calls[0] == 1 else actual

                self.fs.on_stat = (lambda _name, info: declared(info)) if stale_metadata else None
                try:
                    with mock.patch.object(self.fs, "read", side_effect=bounded_read):
                        with mock.patch.object(self.fs, "fstat", side_effect=stale_first_fstat):
                            self.refused(self.project(), "INPUT_IDENTITY_CHANGED")
                finally:
                    self.fs.on_stat = None
                self.assertEqual(requested, [declared_size])
                self.assertEqual(sum(returned), declared_size)

    def test_unknown_count_and_directory_count_refuse_before_open(self):
        for ordinal in range(17):
            self.record(ordinal)
        self.refused(self.project(), "INPUT_LIMIT_EXCEEDED")
        self.assertEqual(self.fs.opened, [])
        self.assertEqual(self.fs.statted, [])
        for ordinal in range(17, 513):
            self.write(f"ignored-{ordinal}", raw=b"x")
        self.refused(self.project(), "INPUT_LIMIT_EXCEEDED")
        self.assertEqual(self.fs.statted, [])

    def test_cancellation_and_deadline_clear_partial_projection(self):
        self.record(1)
        control = p.Control()
        self.fs.on_read = control.cancel
        self.refused(self.project(control=control), "PROJECTION_INTERRUPTED")
        clock = [0.0]
        deadline = p.Control(clock=lambda: clock[0])
        self.fs.on_read = lambda: clock.__setitem__(0, 30.0)
        self.refused(self.project(control=deadline), "PROJECTION_INTERRUPTED")
        cancelled = p.Control()
        cancelled.cancel()
        with mock.patch.object(self.fs, "open_directory", side_effect=AssertionError("must not open")):
            self.refused(self.project(control=cancelled), "PROJECTION_INTERRUPTED")

    def test_arbitrary_exception_never_formats_or_projects_exception(self):
        class HostileError(Exception):
            @property
            def code(self):
                raise AssertionError("must not access arbitrary code")
            def __str__(self):
                raise AssertionError("must not format arbitrary error")
        with mock.patch.object(self.fs, "open_directory", side_effect=HostileError()):
            result = self.project()
        self.refused(result, "PROJECTION_UNCLASSIFIED_FAILURE")

    def test_cli_argument_refusal_never_dispatches_or_uses_env_path(self):
        with mock.patch.object(p, "project_unknown", side_effect=AssertionError("no dispatch")):
            with mock.patch.dict(os.environ, {"A105_PRIVATE_DIRECTORY": "SYNTHETIC_OVERRIDE"}):
                with contextlib.redirect_stdout(io.StringIO()) as stream:
                    exit_code = p.main(["project-unknown.py", "SYNTHETIC_OVERRIDE"])
        self.assertEqual(exit_code, 1)
        self.refused(json.loads(stream.getvalue()), "CLI_ARGUMENT_REFUSED")
        self.assertNotIn("SYNTHETIC_OVERRIDE", stream.getvalue())

    def test_cli_uses_fixed_adapter_and_signal_cancellation(self):
        handlers = {}
        def install(signum, handler):
            previous = handlers.get(signum)
            handlers[signum] = handler
            return previous
        def synthetic_projection(*, control):
            control.cancel()
            return p._envelope("NO_DURABLE_UNKNOWN", "NO_DURABLE_UNKNOWN")
        with mock.patch.object(p, "project_unknown", side_effect=synthetic_projection) as operation:
            with mock.patch.object(p.signal, "signal", side_effect=install):
                with contextlib.redirect_stdout(io.StringIO()) as stream:
                    exit_code = p.main(["project-unknown.py"])
        self.assertEqual(exit_code, 1)
        self.refused(json.loads(stream.getvalue()), "PROJECTION_INTERRUPTED")
        self.assertEqual(set(operation.call_args.kwargs), {"control"})


if __name__ == "__main__":
    unittest.main(verbosity=2)

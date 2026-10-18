"""Offline fake-only diagnostic tests. Never invoke the actual CLI."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).with_name("project-java-failure.py")
spec = importlib.util.spec_from_file_location("java_failure_projection", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
SECRET = "PRIVATE_SENTINEL_PASSWORD_TOKEN_JDBC_SECRET"


class FakeDiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="a119-fake-diagnostic-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.owned = self.root / "owned"
        self.owned.mkdir(mode=0o700)
        self.proof = self.root / "closed.json"
        self.record = {"runId": module.RUN_ID, "metadataProjectionComplete": True,
                       "exit": {"exitCode": 1, "signal": None, "childWaitCompleted": True,
                                "processGroupEmpty": True, "outputDescriptorsClosed": True,
                                "originalBatchInvoked": True, "cancelledOrTimedOut": False,
                                "all34Executed": False},
                       "exitReceiptPin": {"path": str(self.owned / "exit.json"), "sha256": module.RAW_EXIT_SHA, "size": 292}}
        self.write_proof()
        for name in module.LOG_NAMES:
            path = self.owned / name
            path.write_text("")
            path.chmod(0o600)
        self.patches = [mock.patch.object(module, "OWNED", self.owned),
                        mock.patch.object(module, "EXIT_PROJECTION", self.proof),
                        mock.patch.object(module, "EXIT_PROJECTION_SHA", hashlib.sha256(self.proof.read_bytes()).hexdigest())]
        for patch in self.patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.sources, self.methods, self.coordinates = module._allowlists()

    def write_proof(self):
        self.proof.write_text(json.dumps(self.record))
        self.proof.chmod(0o600)

    def log(self, text):
        (self.owned / module.LOG_NAMES[0]).write_text(text)

    def refused(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            with self.assertRaisesRegex(ValueError, "^A119_FAILURE_DIAGNOSTIC_REFUSED$") as raised:
                module.project_fixed_run()
        self.assertIsNone(raised.exception.__context__)
        self.assertEqual(out.getvalue() + err.getvalue(), "")

    def test_fixed_categories_known_coordinate_only_no_secret_line(self):
        known = "org.apache.maven.plugins:maven-surefire-plugin:3.5.6"
        self.log("[ERROR] Failed to execute goal " + known + ":test\nCould not find artifact "
                 + SECRET + ":unknown:jar:9.9\nCannot access https://" + SECRET + " in offline mode\nBUILD FAILURE\n")
        result = module.project_fixed_run()
        self.assertEqual(result["diagnostic"]["knownCoordinates"], [known])
        self.assertTrue(result["diagnostic"]["unknownCoordinateObserved"])
        self.assertIn("DEPENDENCY_RESOLUTION", result["diagnostic"]["markers"])
        self.assertIn("PLUGIN_EXECUTION", result["diagnostic"]["markers"])
        self.assertIn("BUILD_FAILURE", result["diagnostic"]["markers"])
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertNotIn("https://", json.dumps(result))
        self.assertFalse(result["methodExecutionCountInferred"])

    def test_source_and_method_exact_allowlist_not_unknowns(self):
        source = sorted(self.sources)[0]
        name = next(iter(self.methods))
        method = self.methods[name][0]
        self.log("[ERROR] " + str(self.owned / "backend" / source) + ":[17,3] " + SECRET
                 + "\n[ERROR] src/main/java/" + SECRET + ".java:[19,2]\n"
                 + name + "#" + method + "\n" + name + "#" + SECRET)
        result = module.project_fixed_run()["diagnostic"]
        self.assertEqual(result["sourceLocations"], [{"path": source, "line": 17}])
        self.assertEqual(result["mentionedMethods"], [{"className": name, "methodName": method}])
        self.assertNotIn(SECRET, json.dumps(result))

    def test_metadata_fixed_eight_xml_not_read_unknown_names_counted(self):
        reports = self.owned / "backend/target/a119-surefire-reports"
        reports.mkdir(parents=True, mode=0o700)
        for directory in (self.owned / "backend", self.owned / "backend/target"):
            directory.chmod(0o700)
        classes = reports.parent / "classes"
        classes.mkdir(mode=0o700)
        name = next(iter(self.methods))
        report = reports / ("TEST-" + name + ".xml")
        report.write_text(SECRET)
        report.chmod(0o600)
        (reports / SECRET).write_text(SECRET)
        original_read = module._read

        def no_xml(path, **kwargs):
            self.assertNotEqual(path.suffix, ".xml")
            return original_read(path, **kwargs)

        with mock.patch.object(module, "_read", side_effect=no_xml):
            result = module.project_fixed_run()
        meta = result["metadata"]
        self.assertTrue(meta["classesDirectoryPresent"])
        self.assertFalse(meta["testClassesDirectoryPresent"])
        self.assertEqual(sum(row["present"] for row in meta["expectedReports"]), 1)
        self.assertEqual(len(meta["expectedReports"]), 8)
        self.assertEqual(meta["unknownReportDirectoryEntryCount"], 1)
        self.assertNotIn(SECRET, json.dumps(result))

    def test_absent_reports_not_inferred_as_zero_methods(self):
        self.log("COMPILATION ERROR Connection refused\n" + SECRET)
        result = module.project_fixed_run()
        self.assertIn("COMPILATION_FAILURE", result["diagnostic"]["markers"])
        self.assertIn("CONNECTION_FAILURE", result["diagnostic"]["markers"])
        self.assertFalse(any(row["present"] for row in result["metadata"]["expectedReports"]))
        self.assertFalse(result["methodExecutionCountInferred"])
        self.assertNotIn("testsExecuted", result)

    def test_exit_pin_and_closed_proof_required_before_private_read(self):
        original_read = module._read
        reads = []

        def record(path, **kwargs):
            reads.append(path)
            return original_read(path, **kwargs)

        self.record["exit"]["processGroupEmpty"] = False
        self.write_proof()
        for pin in (module.EXIT_PROJECTION_SHA, hashlib.sha256(self.proof.read_bytes()).hexdigest()):
            reads.clear()
            with mock.patch.object(module, "EXIT_PROJECTION_SHA", pin), mock.patch.object(module, "_read", side_effect=record):
                self.refused()
            self.assertEqual(reads, [self.proof])

    def test_private_log_modes_symlink_size_and_owner_refused(self):
        path = self.owned / module.LOG_NAMES[0]
        path.chmod(0o644)
        self.refused()
        path.chmod(0o600)
        with mock.patch.object(module.os, "getuid", return_value=os.getuid() + 1):
            self.refused()
        with path.open("wb") as handle:
            handle.truncate(module.MAX_LOG_BYTES + 1)
        self.refused()
        path.unlink()
        path.symlink_to(self.owned / module.LOG_NAMES[1])
        self.refused()

    def test_log_changes_during_classification_refuse_without_raw_error(self):
        original = module._classify

        def changing(*args):
            result = original(*args)
            self.log(SECRET)
            return result

        with mock.patch.object(module, "_classify", side_effect=changing):
            self.refused()
        with mock.patch.object(module, "_classify", side_effect=ValueError(SECRET)):
            self.refused()

    def test_provider_fork_test_markers_and_unknown_only(self):
        self.log("JUnitPlatformProvider SurefireBooterForkException There are test failures\n" + SECRET)
        result = module.project_fixed_run()["diagnostic"]
        for marker in ("PROVIDER_MARKER", "FORK_FAILURE", "TEST_FAILURE"):
            self.assertIn(marker, result["markers"])
        self.assertEqual(result["knownCoordinates"], [])
        self.assertNotIn(SECRET, json.dumps(result))


if __name__ == "__main__":
    unittest.main()

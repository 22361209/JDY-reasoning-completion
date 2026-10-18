"""New projection contracts; every XML file is a private temporary fake report."""

import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time
import traceback
import unittest
from unittest import mock
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import public_projection as projection

MANIFEST_BYTES = (ROOT / "inputs/ORIGINAL-SOURCES.json").read_bytes()
METHODS = json.loads(MANIFEST_BYTES)["methods"]
RUN_ID = "ce81d7bc90e54ab387bb1dfa79ffeb67"
PROPOSAL_SHA = "a" * 64
SECRET = "PRIVATE_SENTINEL_PASSWORD_COOKIE_JDBC_DO_NOT_PROJECT"


class ProjectionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="a119-projection-fake-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.reports = self.root / "reports"
        self.reports.mkdir(mode=0o700)
        self.manifest = self.root / "ORIGINAL-SOURCES.json"
        self.manifest.write_bytes(MANIFEST_BYTES)
        self.manifest.chmod(0o600)
        self.started = time.time_ns() - 1_000_000_000
        self.write_reports()

    def write_reports(self):
        for name, methods in METHODS.items():
            suite = ET.Element("testsuite", name=name, tests=str(len(methods)),
                               failures="0", errors="0", skipped="0")
            for method in methods:
                ET.SubElement(suite, "testcase", classname=name, name=method)
            self.write_suite(name, suite)

    def file(self, name=None):
        return self.reports / ("TEST-" + (name or next(iter(METHODS))) + ".xml")

    def write_suite(self, name, suite):
        path = self.file(name)
        path.write_bytes(ET.tostring(suite, encoding="utf-8", xml_declaration=True))
        path.chmod(0o600)

    def call(self, **overrides):
        args = dict(reports=self.reports, started_ns=self.started,
                    original_manifest_path=self.manifest, run_id=RUN_ID,
                    proposal_sha256=PROPOSAL_SHA)
        args.update(overrides)
        return projection.validated_projection(**args)

    def refused(self, **overrides):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            with self.assertRaises(ValueError) as raised:
                self.call(**overrides)
        error = raised.exception
        self.assertRegex(str(error), r"^A119_[A-Z_]+$")
        self.assertIsNone(error.__context__)
        self.assertIsNone(error.__cause__)
        self.assertNotIn(SECRET, "".join(traceback.format_exception(error)))
        self.assertEqual(out.getvalue(), "")
        self.assertEqual(err.getvalue(), "")
        return str(error)

    def test_real_manifest_34_methods_and_exact_eight_report_pins(self):
        strict = projection.surefire_reports.validate
        with mock.patch.object(projection.surefire_reports, "validate", wraps=strict) as oracle:
            result = self.call()
        oracle.assert_called_once()
        self.assertEqual(result["counts"], {"suites": 8, "tests": 34, "failures": 0, "errors": 0, "skipped": 0})
        self.assertEqual(result["runId"], RUN_ID)
        self.assertEqual(result["proposalSha256"], PROPOSAL_SHA)
        self.assertEqual(result["cases"], [dict(className=name, methodName=method, status="passed")
                                          for name, methods in METHODS.items() for method in methods])
        self.assertEqual(len(result["cases"]), 34)
        self.assertEqual(len(result["privateReports"]), 8)
        for pin in [result["sourceManifest"], *result["privateReports"]]:
            self.assertEqual(set(pin), {"path", "sha256", "bytes"})
            data = Path(pin["path"]).read_bytes()
            self.assertEqual(pin["bytes"], len(data))
            self.assertEqual(pin["sha256"], hashlib.sha256(data).hexdigest())

    def test_properties_outputs_unknown_attributes_never_project(self):
        name = next(iter(METHODS))
        suite = ET.parse(self.file()).getroot()
        suite.set("hostname", SECRET)
        ET.SubElement(ET.SubElement(suite, "properties"), "property", name=SECRET, value=SECRET)
        for parent in (suite, suite.find("testcase")):
            ET.SubElement(parent, "system-out").text = SECRET
            ET.SubElement(parent, "system-err").text = SECRET
        self.write_suite(name, suite)
        result = self.call()
        public = json.dumps(result)
        self.assertNotIn(SECRET, public)
        self.assertNotIn("properties", public)
        self.assertNotIn("system-out", public)
        self.assertEqual(set(result), {"runId", "proposalSha256", "counts", "cases", "sourceManifest", "privateReports"})

    def test_stale_oversize_empty_and_nonprivate_reports_refused(self):
        path = self.file()
        original = path.read_bytes()
        for mode in ("stale", "oversize", "empty", "public", "hardlink"):
            with self.subTest(mode=mode):
                path.write_bytes(original)
                path.chmod(0o600)
                if mode == "stale":
                    os.utime(path, ns=(self.started - 1, self.started - 1))
                elif mode == "oversize":
                    with path.open("wb") as handle:
                        handle.truncate(projection.MAX_REPORT_BYTES + 1)
                elif mode == "empty":
                    path.write_bytes(b"")
                elif mode == "public":
                    path.chmod(0o644)
                else:
                    os.link(path, self.root / "second-link")
                self.refused()
                if mode == "hardlink":
                    (self.root / "second-link").unlink()

    def test_failure_error_skipped_and_private_failure_text_refused(self):
        name = next(iter(METHODS))
        original = self.file().read_bytes()
        for tag, attr in (("failure", "failures"), ("error", "errors"), ("skipped", "skipped")):
            for aggregate_only in (False, True):
                with self.subTest(tag=tag, aggregate_only=aggregate_only):
                    suite = ET.fromstring(original)
                    if aggregate_only:
                        suite.set(attr, "1")
                    else:
                        ET.SubElement(suite.find("testcase"), tag, message=SECRET).text = SECRET
                    self.write_suite(name, suite)
                    self.refused()

    def test_missing_extra_and_unexpected_xml_report_refused(self):
        path = self.file()
        original = path.read_bytes()
        path.unlink()
        self.assertEqual(self.refused(), "A119_EXACT_EIGHT_REPORTS_REQUIRED")
        path.write_bytes(original)
        path.chmod(0o600)
        for name in ("TEST-unknown.xml", "unexpected.xml"):
            extra = self.reports / name
            extra.write_text(SECRET)
            extra.chmod(0o600)
            self.assertEqual(self.refused(), "A119_EXACT_EIGHT_REPORTS_REQUIRED")
            extra.unlink()

    def test_unknown_class_method_duplicate_and_malformed_values_do_not_leak(self):
        name = next(iter(METHODS))
        original = self.file().read_bytes()
        for change in ("class", "method", "duplicate", "invalid_integer", "unsafe_xml", "bad_utf8"):
            with self.subTest(change=change):
                suite = ET.fromstring(original)
                if change == "class":
                    suite.set("name", SECRET)
                elif change == "method":
                    suite.find("testcase").set("name", SECRET)
                elif change == "duplicate":
                    cases = suite.findall("testcase")
                    cases[1].set("name", cases[0].get("name"))
                elif change == "invalid_integer":
                    suite.set("tests", SECRET)
                self.write_suite(name, suite)
                if change == "unsafe_xml":
                    self.file().write_bytes(("<!DOCTYPE " + SECRET + ">").encode() + original)
                elif change == "bad_utf8":
                    self.file().write_bytes(SECRET.encode() + b"\xff")
                self.refused()

    def test_symlink_file_directory_ancestor_and_manifest_refused(self):
        path = self.file()
        other = self.root / "saved.xml"
        path.rename(other)
        path.symlink_to(other)
        self.refused()
        path.unlink()
        other.rename(path)
        link = self.root / "linked-reports"
        link.symlink_to(self.reports, target_is_directory=True)
        self.refused(reports=link)
        ancestor = self.root / "linked-parent"
        ancestor.symlink_to(self.root, target_is_directory=True)
        self.refused(reports=ancestor / "reports")
        manifest_link = self.root / "linked-manifest.json"
        manifest_link.symlink_to(self.manifest)
        self.refused(original_manifest_path=manifest_link)

    def test_directory_permissions_owner_and_nonregular_input_refused(self):
        self.reports.chmod(0o755)
        self.refused()
        self.reports.chmod(0o700)
        with mock.patch.object(projection.os, "getuid", return_value=os.getuid() + 1):
            self.refused()
        self.file().unlink()
        os.mkfifo(self.file(), mode=0o600)
        self.refused()

    def test_manifest_pin_is_required_before_strict_validator(self):
        altered = json.loads(MANIFEST_BYTES)
        altered["methods"][next(iter(METHODS))][0] = SECRET
        self.manifest.write_text(json.dumps(altered))
        with mock.patch.object(projection.surefire_reports, "validate") as oracle:
            self.assertEqual(self.refused(), "A119_ORIGINAL_MANIFEST_PIN_CHANGED")
        oracle.assert_not_called()

    def test_replacement_between_lstat_and_open_is_refused(self):
        path = sorted(self.reports.glob("TEST-*.xml"))[0]
        original_open = os.open
        replaced = False

        def replace_before_open(candidate, flags, *args, **kwargs):
            nonlocal replaced
            if Path(candidate) == path and not replaced:
                replaced = True
                replacement = self.root / "replacement"
                replacement.write_bytes(path.read_bytes())
                replacement.chmod(0o600)
                os.replace(replacement, path)
            return original_open(candidate, flags, *args, **kwargs)

        with mock.patch.object(projection.os, "open", side_effect=replace_before_open):
            self.refused()
        self.assertTrue(replaced)

    def test_report_replacement_or_content_change_during_validation_refused(self):
        strict = projection.surefire_reports.validate
        for change in ("same_bytes_new_inode", "same_inode_new_bytes"):
            with self.subTest(change=change):
                self.write_reports()

                def validate_then_change(*args):
                    result = strict(*args)
                    path = self.file()
                    if change == "same_bytes_new_inode":
                        replacement = self.root / "replacement"
                        replacement.write_bytes(path.read_bytes())
                        replacement.chmod(0o600)
                        os.replace(replacement, path)
                    else:
                        before = path.stat()
                        data = path.read_bytes().replace(b"tests=", b"Tests=", 1)
                        path.write_bytes(data)
                        os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
                    return result

                with mock.patch.object(projection.surefire_reports, "validate", side_effect=validate_then_change):
                    self.refused()

    def test_manifest_and_directory_changes_during_validation_refused(self):
        strict = projection.surefire_reports.validate
        for change in ("manifest", "directory"):
            with self.subTest(change=change):
                self.manifest.write_bytes(MANIFEST_BYTES)

                def validate_then_change(*args):
                    result = strict(*args)
                    if change == "manifest":
                        self.manifest.write_bytes(MANIFEST_BYTES + b" ")
                    else:
                        old = self.root / "old-reports"
                        self.reports.rename(old)
                        shutil.copytree(old, self.reports)
                    return result

                with mock.patch.object(projection.surefire_reports, "validate", side_effect=validate_then_change):
                    self.refused()

    def test_binding_refused_without_reading_reports(self):
        for overrides in ({"run_id": "a" * 12}, {"run_id": SECRET},
                          {"proposal_sha256": SECRET}, {"started_ns": True},
                          {"started_ns": time.time_ns() + 10**15}):
            with self.subTest(fields=list(overrides)):
                with mock.patch.object(projection, "_canonical") as read:
                    self.refused(**overrides)
                read.assert_not_called()

    def test_private_validator_exception_and_unexpected_result_cannot_escape(self):
        with mock.patch.object(projection.surefire_reports, "validate", side_effect=ValueError(SECRET)):
            self.assertEqual(self.refused(), "A119_PRIVATE_REPORT_VALIDATION_FAILED")
        with mock.patch.object(projection.surefire_reports, "validate", return_value={**projection.COUNTS, "private": SECRET}):
            self.assertEqual(self.refused(), "A119_STRICT_RESULT_REFUSED")


if __name__ == "__main__":
    unittest.main()

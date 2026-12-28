import contextlib
import importlib.util
import io
import os
import tempfile
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts import test_filter as gate_filter
from scripts.tests import test_catalog

scripts = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("gates", scripts/"project-gates.py")
gates = importlib.util.module_from_spec(spec)
# Discovery also loads scripts/tests/test_filter.py under the bare module name.
with patch.object(sys, "path", [str(scripts), *sys.path]), patch.dict(sys.modules, test_filter=gate_filter):
    spec.loader.exec_module(gates)


class ProjectGates(unittest.TestCase):
    def test_independent_migration_gate(self):
        self.assertEqual(gates.arguments(["slice1"]).command,"slice1")

    def setUp(self):
        self.launch = self.enterContext(patch.object(gates.sp, "Popen"))
        self.addCleanup(self.launch.assert_not_called)

    def test_runtime_drift(self):
        valid = dict(gates.CFG, vendor="Temurin", runner="ubuntu-24.04")
        gates.versions(valid, True)
        for key in ("node", "npm", "maven", "jdk", "playwright", "chromium", "python", "vendor", "runner"):
            bad = dict(valid)
            bad[key] = [3, 10] if key == "python" else "wrong"
            with self.subTest(key=key), self.assertRaisesRegex(RuntimeError, "drift"):
                gates.versions(bad, True)

    def test_capacity(self):
        for i in range(4):
            values = [16384]*4
            values[i] = 0
            with self.subTest(i=i), self.assertRaisesRegex(RuntimeError, "Insufficient"):
                gates.resources(*values)

    def test_capacity_by_command(self):
        for command, host, docker in (("preflight", 6016, 1664), ("all", 6016, 1664),
                                      ("backend", 6016, 896), ("module", 6016, 896),
                                      ("chrome", 3968, 896)):
            with self.subTest(command=command):
                gates.resources(6144, 3072, host, docker, command)
                for ram, container in ((host - 1, docker), (host, docker - 1)):
                    with self.assertRaisesRegex(RuntimeError, "Insufficient memory"):
                        gates.resources(6144, 3072, ram, container, command)

    def test_missing_secrets(self):
        for key in gates.credentials():
            values = gates.credentials()
            del values[key]
            with self.subTest(key=key), self.assertRaisesRegex(RuntimeError, "Invalid|Missing"):
                gates.chrome({}, None, values)

    def test_ci_and_filter_mixing(self):
        for key in gates.test_filter.CI:
            for value in ("", "true"):
                with self.subTest(key=key, value=value), self.assertRaisesRegex(RuntimeError, "CI forbids"):
                    gates.selection_args("backend", ["testbase"], {key: value})
        for command in ("preflight", "frontend", "chrome", "all", "--drill"):
            with self.assertRaisesRegex(RuntimeError, "Local backend"):
                gates.selection_args(command, ["testbase"], {})
        with self.assertRaisesRegex(RuntimeError, "Local backend"):
            gates.selection_args("backend", ["testbase", "testbase"], {})

    def test_checkout_changed(self):
        with patch.object(gates, "head", return_value="a"*40), self.assertRaisesRegex(RuntimeError, "Checkout"):
            gates.checkout("b"*40)

    def test_surefire_contract(self):
        for kind, message in (("missing", "Missing"), ("extra", "extra"), ("tests", "Wrong case"),
                              ("skipped", "Unclean"), ("reruns", "Unclean")):
            with self.subTest(kind=kind):
                fixture = test_catalog.CatalogTest("test_catalog")
                fixture.setUp()
                try:
                    if kind == "missing":
                        fixture.xml.unlink()
                    elif kind == "extra":
                        (fixture.directory/"other.xml").write_text("<testsuite/>")
                    else:
                        fixture.suite.set(kind, "1")
                        fixture.save()
                    with self.assertRaisesRegex(RuntimeError, message):
                        fixture.verify()
                finally:
                    fixture.doCleanups()

    def test_chrome_nonzero(self):
        child = Mock(returncode=3)
        child.communicate.return_value = (json.dumps({"ok": True}), None)
        with self.assertRaisesRegex(RuntimeError, "Chrome write failed"):
            gates.chrome_result(child, "a"*40)

    def test_drill_cannot_overlap(self):
        a, b, x, y = (c*64 for c in "abcd")
        log = "PG16 SHOW " + str(gates.CFG["postgres"]) + "\n"
        log = log*2 + f"Created pg {a}\nVolume {x}\nCreated pg {b}\nVolume {y}\nRemoved {a} {x}\nRemoved {b} {y}\n"
        with self.assertRaisesRegex(RuntimeError, "Parallel drill"):
            gates.receipts(log, ["pg", "pg"])

    def test_node_suite_subjects(self):
        root = scripts.parent
        catalog = json.loads((root/"config/test-catalog.json").read_text())
        for file, suite in catalog["nodeSuites"].items():
            source = (root/file).read_text()
            self.assertEqual(sum(line.startswith("test(") for line in source.splitlines()), suite["expectedTests"])
            for subject in suite["subjects"]:
                self.assertTrue((root/subject).is_file(), subject)

    def test_node_reports(self):
        total = gates.EXPECTED["nodeTests"]
        files = [Path(gates.HEALTH), *(Path(f"{i}.test.mjs") for i in range(gates.EXPECTED["nodeFiles"] - 1))]
        tap = (f"TAP version 13\nok 1 - example\n1..{len(files)}\n# tests {total}\n# suites 0\n# pass {total}\n"
               "# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1.2\n")
        rows = [dict(file=gates.HEALTH, success=True, scriptChecks=17)]
        for i, file in enumerate(files[1:]):
            n = total - (len(files) - 1) if not i else 1
            rows.append(dict(file=str(file), success=True, counts=dict(
                tests=n, passed=n, topLevel=1, failed=0, cancelled=0, skipped=0, todo=0)))

        def parse(report=tap, entries=rows):
            return gates.node_result(report, "\n".join(map(json.dumps, entries)), files)

        self.assertEqual(parse()["passed"], total)
        for field in ("fail", "skipped", "cancelled", "todo"):
            with self.subTest(field=field), self.assertRaisesRegex(RuntimeError, "TAP summary"):
                parse(tap.replace(field+" 0", field+" 1"))
        for forged in (f"# tests {total}\n", tap+f"# tests {total}\n", tap.replace("ok 1", f"# tests {total}\nok 1"),
                       tap.replace("ok 1", "not ok 1"), tap.replace("TAP version 13", "stdout")):
            with self.assertRaisesRegex(RuntimeError, "TAP summary"):
                parse(forged)
        with self.assertRaisesRegex(RuntimeError, "file accounting"):
            parse(entries=rows[:-1])
        with self.assertRaisesRegex(RuntimeError, "file result"):
            parse(entries=rows+[rows[-1]])
        with self.assertRaisesRegex(RuntimeError, "file result"):
            parse(entries=[dict(rows[0], success=False), *rows[1:]])
        with self.assertRaisesRegex(RuntimeError, "Health script"):
            parse(entries=[dict(rows[0], scriptChecks=0), *rows[1:]])
        rows[-1]["counts"].update(tests=0, passed=0)
        with self.assertRaisesRegex(RuntimeError, "Node cases"):
            parse()

    def test_platform_vendor(self):
        for platform, ci in (("linux", True), ("darwin", False), ("linux", False)):
            for vendor in ("Temurin", "Homebrew", "unknown"):
                with self.subTest(platform=platform, ci=ci, vendor=vendor), patch.object(sys, "platform", platform):
                    valid = dict(gates.CFG, vendor=vendor)
                    if vendor == "Temurin" or (platform == "darwin" and vendor == "Homebrew"):
                        gates.versions(valid, ci)
                    else:
                        with self.assertRaisesRegex(RuntimeError, "distribution drift"):
                            gates.versions(valid, ci)

    def test_stage_identity(self):
        for bad in ("HEAD", "A"*40, "a"*39):
            with self.subTest(sha=bad), self.assertRaisesRegex(RuntimeError, "Checkout drift"):
                gates.checkout(bad)
        sha = "a"*40
        with patch.object(gates, "head", return_value=sha), patch.object(gates, "output", return_value="?? x"):
            with self.assertRaisesRegex(RuntimeError, "Checkout drift"):
                gates.checkout(sha)
        with patch.object(gates, "checkout"), patch.dict(os.environ, {"GITHUB_SHA":"b"*40}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "CI SHA drift"):
                gates.run(gates.arguments(["preflight"]), {"sha":sha})
        log = "Verified 69 suites, 616 cases, zero failures/errors/skips/reruns\nDBPT "+"0"*32+" "+"b"*40+" "
        with self.assertRaisesRegex(RuntimeError, "Suite drift"):
            gates.verify_suites(log, 69, 616, sha)
        child = Mock(returncode=0)
        child.communicate.return_value = (json.dumps({"sha":"b"*40}), None)
        with self.assertRaisesRegex(RuntimeError, "Chrome SHA drift"):
            gates.chrome_result(child, sha)
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder).resolve()
            (work/"dist").mkdir()
            index = work/"dist/index.html"
            index.write_text("first")
            summary = dict(dist=gates.digest(work))
            index.write_text("second")
            with self.assertRaisesRegex(RuntimeError, "Asset drift"):
                gates.verify_dist(summary, work)

    def test_summary_and_path(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(gates, "head", return_value="a"*40), \
                patch.object(gates, "run", side_effect=RuntimeError("Arbitrary Secret Text")) as run, \
                contextlib.redirect_stdout(io.StringIO()) as stream:
            root = Path(folder).resolve()
            target = root/"summary"
            (root/"leaf").symlink_to(target)
            (root/"parent").symlink_to(root)
            for path in (root/"leaf", root/"parent/summary"):
                self.assertEqual(gates.main(["preflight", "--summary-out", str(path)]), 2)
                run.assert_not_called()
            self.assertEqual(gates.main(["preflight", "--summary-out", str(target)]), 2)
            self.assertEqual(json.loads(target.read_text())["error"], "RuntimeError")
            self.assertNotIn("Secret", target.read_text()+stream.getvalue())
            self.assertEqual(gates.main(["preflight", "--summary-out", str(target)]), 2)
            run.assert_called_once()
            with patch.object(Path, "open", side_effect=OSError):
                self.assertEqual(gates.main(["preflight", "--summary-out", str(root/"another")]), 2)

    def test_real_parser_and_environment(self):
        mixed = ["--drill", "--test-filter", "testbase"]
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
            gates.arguments(["backend", *mixed])
        self.assertEqual(error.exception.code, 2)
        with self.assertRaisesRegex(RuntimeError, "No test arguments"):
            gates.test_filter.arguments(mixed, {}, drill=True)
        for key in ("BLD_TEST_FILTER", "JDY_TEST_FILTER", "TEST_FILTER"):
            for value in ("", "testbase"):
                with self.assertRaisesRegex(RuntimeError, "environment injection"):
                    gates.selection_args("all", None, {key:value})

    def test_python_zero_or_skip(self):
        for text in ("Ran 0 tests in 0.01s\n\nOK", "Ran 4 tests in 1.0s\n\nOK (skipped=1)"):
            with self.assertRaisesRegex(RuntimeError, "Python tests failed"):
                gates.python_result(Mock(returncode=0, stderr=text))

    def test_group_waits_for_descendants(self):
        proc = Mock(pid=999999)
        proc.poll.return_value = 0
        calls = []

        def send(pgid, sig):
            calls.append(sig)
            if not sig and gates.signal.SIGKILL in calls:
                raise ProcessLookupError

        with patch.object(gates.os, "killpg", side_effect=send), \
                patch.object(gates.time, "monotonic", side_effect=[0, 16, 17]):
            gates.stop_group(proc)
        self.assertEqual(calls, [0, gates.signal.SIGTERM, 0, 0, gates.signal.SIGKILL, 0])

    def test_disk_probe_defers_interrupt(self):
        before = gates.signal.getsignal(gates.signal.SIGTERM)

        def docker(command, *args):
            if command == "create":
                gates.signal.raise_signal(gates.signal.SIGTERM)
                return "a"*64
            return "disk 1 2 32768\nMemAvailable: 65536 kB"

        with patch.object(gates.db, "docker", side_effect=docker), \
                patch.object(gates.db, "inspect_owned", return_value=({}, "v")), \
                patch.object(gates.db, "remove") as remove:
            with self.assertRaises(SystemExit) as interrupted:
                gates.disk_probe({})
            self.assertEqual(interrupted.exception.code, 143)
            remove.assert_called_once()
            self.assertIs(gates.signal.getsignal(gates.signal.SIGTERM), before)

    def test_node_failure_reports(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            files = sorted(Path("scripts/tests").glob("*.test.mjs"))
            first, second = map(str, files[:2])
            secret = "SECRET_MARKER"
            event = dict(type="test:fail", file=str(gates.ROOT/first), line=33, code="ENOENT",
                         name=secret, stack=secret)
            rows = [event, event, dict(event, file="../"+second), dict(event, file="/tmp/"+secret),
                    dict(event, file="scripts/tests/"+secret+".test.mjs"), dict(event, file=[secret]),
                    dict(event, line=40, code=secret)]
            (work/"node.jsonl").write_text("invalid\n" + "\n".join(map(json.dumps, rows)) + "\n{")
            (work/"node.tap").write_text(f"not ok 1 - {secret}\n  location: '{second}:8:1'\n  ...\n")
            summary = {}
            with patch.object(gates.sp, "run", return_value=Mock(returncode=1)), \
                    self.assertRaises(gates.sp.CalledProcessError) as error:
                gates.node_tests(summary, work, files)
            self.assertEqual(error.exception.returncode, 1)
            self.assertEqual(summary["failure"], dict(stage="node", exitCode=1, failedFiles=[first, second],
                             failedTests=[dict(file=first, line=33, code="ENOENT"),
                                          dict(file=first, line=40, code="UNKNOWN"),
                                          dict(file=second, line=8, code="UNKNOWN")]))
            self.assertNotIn(secret, json.dumps(summary))

    def test_node_failure_bounds(self):
        files = sorted(Path("scripts/tests").glob("*.test.mjs"))
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            def event(n):
                return json.dumps(dict(type="test:fail", file=str(files[n]), line=n+1, code="ERR_ASSERTION"))+"\n"
            report = work/"node.jsonl"
            report.write_text(" "*8192 + event(0) + "".join(event(n) for n in range(1, len(files))))
            result = gates.node_failure(work, files, None)
            self.assertEqual(result["failedFiles"], list(map(str, files[1:21])))
            self.assertEqual(len(result["failedTests"]), 20)
            self.assertLessEqual(len(json.dumps(result)), 32768)
            self.assertTrue(all(len(name) <= 96 for name in result["failedFiles"]))
            report.write_text("\n"*32768 + event(0))
            self.assertEqual(gates.node_failure(work, files, 1)["failedTests"], [])

    def test_node_missing_reports_and_false_success(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            files = sorted(Path("scripts/tests").glob("*.test.mjs"))
            for status in (7, 3, 0):
                summary = {}
                if status != 7:
                    (work/"node.tap").write_text("")
                    (work/"node.jsonl").write_text("")
                error = gates.sp.CalledProcessError if status else RuntimeError
                with patch.object(gates.sp, "run", return_value=Mock(returncode=status)), self.assertRaises(error):
                    gates.node_tests(summary, work, files)
                self.assertEqual(summary["failure"], gates.failure("node", status))

    def test_other_failure_receipts(self):
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder)/"log"
            log.write_text("[ERROR] BomQuantityPolicyTest.exactEdges: SECRET\n[ERROR] SecretTest.secret\n")
            detail = gates.backend_failure("slice3a", 2, log)
            self.assertEqual(detail["failedTests"], ["BomQuantityPolicyTest.exactEdges"])
            self.assertNotIn("SECRET", json.dumps(detail))
        child = Mock(returncode=1)
        child.communicate.return_value = ("SECRET", "Chrome failure lock SECRET")
        summary = {}
        with self.assertRaisesRegex(RuntimeError, "Chrome write failed"):
            gates.chrome_result(child, "a"*40, summary)
        self.assertEqual(summary["failure"], dict(gates.failure("chrome", 1), step="lock"))

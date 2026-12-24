import importlib.util
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.tests import test_catalog

scripts = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("gates", scripts/"project-gates.py")
gates = importlib.util.module_from_spec(spec)
with patch.object(sys, "path", [str(scripts), *sys.path]):
    spec.loader.exec_module(gates)


class ProjectGates(unittest.TestCase):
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

import json
import os
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET

from scripts import test_catalog as catalog


class CatalogTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.directory = self.root / "reports"
        self.run = "a" * 32
        self.sha = "b" * 40
        self.identity = catalog.create_reports(self.directory, self.run, self.sha)
        self.classes = {"ExampleTest": {"prices": 2}}
        self.xml = self.directory / "TEST-ExampleTest.xml"
        self.suite = ET.Element("testsuite", name="ExampleTest", tests="2",
                                failures="0", errors="0", skipped="0")
        props = ET.SubElement(self.suite, "properties")
        for key, value in [("dbpt.run", self.run), ("dbpt.sha", self.sha)]:
            ET.SubElement(props, "property", name=key, value=value)
        for i in (1, 2):
            ET.SubElement(self.suite, "testcase", name=f"prices(String)[{i}]", classname="ExampleTest")
        self.save()

    def save(self):
        ET.ElementTree(self.suite).write(self.xml)

    def verify(self, status=0):
        catalog.verify_reports(self.directory, self.identity, self.run, self.sha, self.classes, status)

    def test_catalog(self):
        self.assertEqual(len(catalog.load_catalog()), 23)
        path = self.root / "catalog"
        for mutation in ("empty", "duplicate class", "duplicate ID", "wrong count"):
            data = json.loads(catalog.CATALOG.read_text())
            classes = data["classes"]
            if mutation == "empty":
                classes.clear()
            elif mutation == "duplicate class":
                classes[1]["fqcn"] = classes[0]["fqcn"]
            elif mutation == "duplicate ID":
                classes[1]["cases"][0]["caseId"] = classes[0]["cases"][0]["caseId"]
            else:
                classes[0]["expectedTests"] += 1
            path.write_text(json.dumps(data))
            with self.subTest(mutation=mutation), self.assertRaises(RuntimeError):
                catalog.load_catalog(path)

    def test_discovery(self):
        catalog.check_discovery(self.classes, {"ExampleTest": ["prices"]})
        for found in ({}, {"ExampleTest": ["prices"], "ExtraIT": ["other"]},
                      {"ExampleTest": ["prices", "inherited"]}):
            with self.assertRaises(RuntimeError):
                catalog.check_discovery(self.classes, found)

    def test_maven_status_independent(self):
        self.verify()
        with self.assertRaises(RuntimeError):
            self.verify(1)

    def test_extra_and_missing(self):
        extra = self.directory / "other.xml"
        extra.touch()
        with self.assertRaises(RuntimeError):
            self.verify()
        extra.unlink()
        self.xml.unlink()
        with self.assertRaises(RuntimeError):
            self.verify()

    def test_stale(self):
        os.utime(self.xml, (1, 1))
        with self.assertRaises(RuntimeError):
            self.verify()
        for prop in self.suite.findall("properties/property"):
            value = prop.get("value")
            prop.set("value", "old")
            self.save()
            with self.assertRaises(RuntimeError):
                self.verify()
            prop.set("value", value)

    def test_symlink_and_reuse(self):
        with self.assertRaises(FileExistsError):
            catalog.create_reports(self.directory, self.run, self.sha)
        moved = self.root / "moved"
        self.directory.rename(moved)
        self.directory.symlink_to(moved)
        with self.assertRaises(RuntimeError):
            self.verify()
        with self.assertRaises(RuntimeError):
            catalog.create_reports(self.directory, self.run, self.sha)

    def test_parameter_expansion(self):
        second = self.suite.findall("testcase")[1]
        second.set("name", "prices(String)[1]")
        self.save()
        with self.assertRaises(RuntimeError):
            self.verify()
        self.suite.remove(second)
        self.save()
        with self.assertRaises(RuntimeError):
            self.verify()

    def test_skips_failures_reruns(self):
        case = self.suite.find("testcase")
        for tag in ("skipped", "failure", "error", "rerunFailure", "flakyError"):
            child = ET.SubElement(case, tag)
            self.save()
            with self.subTest(tag=tag), self.assertRaises(RuntimeError):
                self.verify()
            case.remove(child)

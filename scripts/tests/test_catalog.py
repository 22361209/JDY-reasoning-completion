import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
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
        fresh = self.identity[1] + 1_000_000_000
        os.utime(self.xml, ns=(fresh, fresh))

    def verify(self, status=0):
        catalog.verify_reports(self.directory, self.identity, self.run, self.sha, self.classes, status)

    def test_moved_cases_retain_original_id(self):
        data = json.loads(catalog.CATALOG.read_text())
        checked = set()
        for entry in data["classes"]:
            name = entry["fqcn"]
            if name not in catalog.CASE_ORIGIN:
                continue
            item = entry["cases"][0]
            original = item["caseId"]
            item["caseId"] = name.split(".")[-1] + "." + original.split(".", 1)[1]
            path = self.root / "catalog"
            path.write_text(json.dumps(data))
            with self.subTest(suite=name), self.assertRaisesRegex(RuntimeError, "Inconsistent caseId"):
                catalog.load_catalog(path)
            item["caseId"] = original
            checked.add(name)
        self.assertEqual(checked, set(catalog.CASE_ORIGIN))

    def test_catalog(self):
        expected = catalog.runtime.runtime()["expected"]
        self.assertEqual(len(catalog.load_catalog()), expected["classes"])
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
            message = {"empty": "Expected the complete",
                       "duplicate class": "Invalid or duplicate FQCN",
                       "duplicate ID": "Invalid or duplicate caseId", "wrong count": "Wrong class count"}
            with self.subTest(mutation=mutation), self.assertRaisesRegex(RuntimeError, message[mutation]):
                catalog.load_catalog(path)

    def test_discovery(self):
        catalog.check_discovery(self.classes, {"ExampleTest": ["prices"]})
        for found in ({}, {"ExampleTest": ["prices"], "ExtraIT": ["other"]},
                      {"ExampleTest": ["prices", "inherited"]}):
            error = "Compiled class drift" if set(found) != set(self.classes) else "Method drift"
            with self.assertRaisesRegex(RuntimeError, error):
                catalog.check_discovery(self.classes, found)

    def test_maven_status_independent(self):
        self.verify()
        with self.assertRaisesRegex(RuntimeError, "Maven failed [(]1[)]"):
            self.verify(1)

    def test_extra_and_missing(self):
        extra = self.directory / "other.xml"
        extra.touch()
        with self.assertRaisesRegex(RuntimeError, "Missing or extra Surefire XML"):
            self.verify()
        extra.unlink()
        self.xml.unlink()
        with self.assertRaisesRegex(RuntimeError, "Missing or extra Surefire XML"):
            self.verify()

    def test_stale(self):
        os.utime(self.xml, (1, 1))
        with self.assertRaisesRegex(RuntimeError, "Stale XML"):
            self.verify()
        for prop in self.suite.findall("properties/property"):
            value = prop.get("value")
            prop.set("value", "old")
            self.save()
            with self.assertRaisesRegex(RuntimeError, "Foreign Surefire XML"):
                self.verify()
            prop.set("value", value)
            properties = self.suite.find("properties")
            properties.remove(prop)
            self.save()
            with self.assertRaisesRegex(RuntimeError, "Foreign Surefire XML"):
                self.verify()
            properties.extend([prop, prop])
            self.save()
            with self.assertRaisesRegex(RuntimeError, "Foreign Surefire XML"):
                self.verify()
            properties.remove(prop)

    def test_symlink_and_reuse(self):
        with self.assertRaises(FileExistsError):
            catalog.create_reports(self.directory, self.run, self.sha)
        moved = self.root / "moved"
        self.directory.rename(moved)
        self.directory.symlink_to(moved)
        with self.assertRaisesRegex(RuntimeError, "Report identity changed"):
            self.verify()
        with self.assertRaisesRegex(RuntimeError, "Unsafe reports path"):
            catalog.create_reports(self.directory, self.run, self.sha)

    def test_parameter_expansion(self):
        second = self.suite.findall("testcase")[1]
        second.set("name", "prices(String)[1]")
        self.save()
        with self.assertRaisesRegex(RuntimeError, "Wrong case expansion: ExampleTest"):
            self.verify()
        self.suite.remove(second)
        self.save()
        with self.assertRaisesRegex(RuntimeError, "Wrong case expansion: ExampleTest"):
            self.verify()

    def test_skips_failures_reruns(self):
        case = self.suite.find("testcase")
        for tag in ("skipped", "failure", "error", "rerunFailure", "flakyError"):
            child = ET.SubElement(case, tag)
            self.save()
            with self.subTest(tag=tag), self.assertRaisesRegex(RuntimeError, "Unclean result: ExampleTest"):
                self.verify()
            case.remove(child)

    def test_catalog_structure(self):
        path = self.root / "catalog"
        path.write_text("{")
        with self.assertRaisesRegex(RuntimeError, "Invalid catalog JSON"):
            catalog.load_catalog(path)
        for value, message in [([], "Invalid catalog structure"), ({"classes": {}}, "Invalid catalog structure"),
                               ({"classes": [None], "expectedClasses": 69, "expectedTests": 619},
                                "Invalid class entry")]:
            path.write_text(json.dumps(value))
            with self.assertRaisesRegex(RuntimeError, message):
                catalog.load_catalog(path)

    def test_invalid_counts_and_cases(self):
        path = self.root / "catalog"
        for location, field, values, message in [
            ("root", "expectedClasses", [True, 69.0], "Invalid catalog counts"),
            ("root", "expectedTests", [False, 619.0], "Invalid catalog counts"),
            ("class", "expectedTests", [True, 5.0], "Invalid class count"),
            ("class", "cases", [None], "Invalid class entry"),
            ("class", "cases", [[]], "Wrong class count"),
            ("class", "cases", [[None]], "Invalid case entry"),
            ("case", "invocation", [True, 1.0, 0, -1], "Invalid method or expansion"),
            ("case", "caseId", ["", None], "Invalid or duplicate caseId"),
            ("case", "caseId", ["wrong.method", "Class.foo[9]"], "Inconsistent caseId"),
        ]:
            for value in values:
                data = json.loads(catalog.CATALOG.read_text())
                first = data["classes"][0]
                obj = {"root": data, "class": first, "case": first["cases"][0]}[location]
                obj[field] = value
                path.write_text(json.dumps(data))
                with self.subTest(field=field, value=value), self.assertRaisesRegex(RuntimeError, message):
                    catalog.load_catalog(path)

    def test_links_and_subdirectory(self):
        original = self.root / "original"
        self.xml.rename(original)
        for link in (self.xml.symlink_to, self.xml.hardlink_to):
            link(original)
            with self.assertRaisesRegex(RuntimeError, "Unexpected directory, link or non-file"):
                self.verify()
            self.xml.unlink()
        original.rename(self.xml)
        (self.directory / "subdir").mkdir()
        with self.assertRaisesRegex(RuntimeError, "Unexpected directory, link or non-file"):
            self.verify()
        parent = self.root / "alias"
        parent.symlink_to(self.root)
        with self.assertRaisesRegex(RuntimeError, "Unsafe reports path"):
            catalog.create_reports(parent / "new", self.run, self.sha)
        self.directory = parent / "reports"
        with self.assertRaisesRegex(RuntimeError, "Report identity changed"):
            self.verify()

    def test_suite_counts(self):
        for key in ("skipped", "errors", "failures", "reruns", "flakes"):
            self.suite.set(key, "1")
            self.save()
            with self.subTest(key=key), self.assertRaisesRegex(RuntimeError, "Unclean result: ExampleTest"):
                self.verify()
            self.suite.set(key, "0")

    def test_disabled_class(self):
        for case in self.suite.findall("testcase"):
            self.suite.remove(case)
        self.suite.set("tests", "0")
        self.save()
        with self.assertRaisesRegex(RuntimeError, "Wrong case expansion: ExampleTest"):
            self.verify()

    def test_cross_method_substitution(self):
        self.classes["ExampleTest"]["other"] = 2
        self.suite.set("tests", "4")
        for name in ("prices(String)[3]", "other(String)[1]"):
            ET.SubElement(self.suite, "testcase", name=name, classname="ExampleTest")
        self.save()
        with self.assertRaisesRegex(RuntimeError, "Wrong case expansion: ExampleTest"):
            self.verify()

    def test_wrong_classname(self):
        self.suite.find("testcase").set("classname", "OtherTest")
        self.save()
        with self.assertRaisesRegex(RuntimeError, "Unexpected case identity"):
            self.verify()

    def test_classpath_link(self):
        (self.root / "classpath").symlink_to(self.xml)
        with self.assertRaisesRegex(RuntimeError, "Unsafe classpath"):
            catalog.discover(self.root, self.root / "target", self.classes)

    def test_classpath_parent_link(self):
        real = self.root / "real"
        real.mkdir()
        (real / "classpath").touch()
        alias = self.root / "alias"
        alias.symlink_to(real)
        with self.assertRaisesRegex(RuntimeError, "Unsafe classpath"):
            catalog.discover(alias, alias / "target", self.classes)

    def test_reject_cli(self):
        with patch.object(catalog.sys, "argv", ["runner", "-Dtest=Foo"]), \
                patch.object(catalog.subprocess, "run") as run, \
                self.assertRaisesRegex(SystemExit, "2"):
            catalog.main()
        run.assert_not_called()

    def invoke_main(self, work, selected=None):
        backend = self.root / "backend"
        env = dict(DBPT_WORK=str(work), DBPT_RUN_ID=self.run, GITHUB_ACTIONS="true")

        def maven(args, **kwargs):
            self.assertIn(f"-Dbld.build.directory={work / 'target'}", args)
            if args[-1] == "test":
                self.assertIn("-Dspring.test.context.cache.maxSize=2", args)
                reports = work / ("reports-" + self.run)
                self.assertIn(f"-Dbld.reports.directory={reports}", args)
                self.suite.set("private", "never-export")
                ET.SubElement(self.suite, "system-out").text = "never-export"
                ET.ElementTree(self.suite).write(reports / self.xml.name)
            return catalog.subprocess.CompletedProcess(args, 0)

        with patch.dict(os.environ, env), patch.object(catalog.sys, "argv", ["runner"]), \
                patch.object(catalog, "ROOT", self.root), patch.object(catalog, "BACKEND", backend), \
                patch.object(catalog.test_filter, "guard", return_value=(selected, None)), \
                patch.object(catalog.runtime, "verify_environment"), \
                patch.object(catalog, "load_catalog", return_value=self.classes), \
                patch.object(catalog.subprocess, "check_output", return_value=self.sha), \
                patch.object(catalog.subprocess, "run", side_effect=maven) as run, \
                patch.object(catalog, "discover") as discover:
            catalog.main()
            discover.assert_called_once_with(work, work / "target", self.classes)
            self.assertEqual(run.call_count, 2)

    def test_work_boundary(self):
        with self.assertRaisesRegex(RuntimeError, "Unexpected DBPT workspace"):
            self.invoke_main(self.root)
        self.assertFalse((self.root / "target").exists())

    def test_subset_never_exports_summary(self):
        # Even if a CI flag appears after argument validation, a subset cannot
        # be exported as the CI result.
        work = self.root / "verification/runs/dbpt/s3a/run"
        work.mkdir(parents=True)
        self.invoke_main(work, {"ExampleTest"})
        self.assertFalse((self.root / "backend/target/surefire-reports").exists())

    def test_ci_summary(self):
        summary = self.root / "backend/target/surefire-reports"
        summary.mkdir(parents=True)
        (summary / "TEST-stale.xml").write_text("old")
        (summary / self.xml.name).write_text("old")
        (summary / "keep").touch()
        work = self.root / "verification/runs/dbpt/s3a/run"
        work.mkdir(parents=True)
        self.invoke_main(work)
        self.assertEqual({p.name for p in summary.iterdir()}, {"keep", self.xml.name})
        suite = ET.parse(summary / self.xml.name).getroot()
        self.assertEqual(suite.attrib, dict(name="ExampleTest", tests="2", errors="0", failures="0", skipped="0"))
        self.assertEqual(len(suite), 0)
        self.assertIn("never-export", (work / ("reports-" + self.run) / self.xml.name).read_text())

    def test_ci_link(self):
        summary = self.root / "backend/target/surefire-reports"
        summary.parent.mkdir(parents=True)
        summary.symlink_to(self.directory)
        work = self.root / "verification/runs/dbpt/s3a/run"
        work.mkdir(parents=True)
        with self.assertRaisesRegex(RuntimeError, "Unsafe CI output"):
            self.invoke_main(work)
        self.assertTrue(self.xml.exists())


class FourDimensionsTest(unittest.TestCase):
    def test_required_tags(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.json"
            for field, value, reason in [
                ("capability", "F032", "Unknown capability"),
                ("capability", "infra.fake", "Unknown capability"),
                ("layer", None, "Invalid layer"), ("layer", "db", "Invalid layer"),
                ("risk", ["lock", "lock"], "Invalid risk"), ("risk", [], "Invalid risk"), ("risk", ["basic"], "Invalid risk"),
                ("risk", ["unknown"], "Invalid risk"), ("edges", ["missing"], "Unknown edge"),
                ("edges", None, "Unknown edge"), ("edges", [], "Missing leafReason")]:
                with self.subTest(field=field, value=value):
                    data = json.loads(catalog.CATALOG.read_text())
                    item = data["classes"][0]["cases"][0]
                    if value is None:
                        del item[field]
                    else:
                        item[field] = value
                    path.write_text(json.dumps(data))
                    with self.assertRaisesRegex(RuntimeError, reason):
                        catalog.load_catalog(path)

    def test_leaf_and_duplicate_edges(self):
        for mutation, reason in (("unexpected", "Unexpected leafReason"), ("blank", "Missing leafReason"),
                                 ("duplicate", "Unknown edge")):
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as tmp:
                data = json.loads(catalog.CATALOG.read_text())
                item = next(c for _, c in catalog.test_filter.cases(data) if c["edges"])
                if mutation == "duplicate":
                    item["edges"].append(item["edges"][0])
                elif mutation == "blank":
                    item.update(edges=[], leafReason="  ")
                else:
                    item["leafReason"] = "not a leaf"
                path = Path(tmp) / "catalog.json"
                path.write_text(json.dumps(data))
                with self.assertRaisesRegex(RuntimeError, reason):
                    catalog.load_catalog(path)

    def test_basic_must_be_exclusive_even_for_pure(self):
        data = json.loads(catalog.CATALOG.read_text())
        item = next(c for _, c in catalog.test_filter.cases(data) if c["layer"] == "pure")
        item["risk"] = ["basic", "acl"]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.json"
            path.write_text(json.dumps(data))
            with self.assertRaisesRegex(RuntimeError, "Invalid risk"):
                catalog.load_catalog(path)

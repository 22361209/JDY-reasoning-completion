"""Offline-only tests. All subprocess and Docker boundaries here are mocks."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import threading
import subprocess
from unittest.mock import Mock, patch

from scripts import dbpt_runtime, test_catalog, test_filter
from scripts.tests.test_project_gates import gates


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parents[1] / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, dbpt_runtime=dbpt_runtime, test_catalog=test_catalog, test_filter=test_filter):
        spec.loader.exec_module(module)
    return module


runner = load("verify-db-per-tenant-slice3a")
sync = load("sync-test-metadata")


class TemplateTests(unittest.TestCase):
    def test_switch_and_drill(self):
        with patch.dict(sys.modules, test_filter=test_filter):
            self.assertEqual(runner.execution_options([], {}), ([], True, True))
            self.assertEqual(runner.execution_options(["--no-template", "--serial"], {}), ([], False, False))
            self.assertEqual(runner.execution_options(["--drill"], {}), (["--drill"], False, False))
            with self.assertRaises(RuntimeError):
                runner.execution_options(["--serial"], {"CI": ""})

    def test_template_must_be_clean_and_sealed(self):
        with patch.object(runner.s, "query", return_value="t") as query, \
                patch.object(runner.s, "migrate") as migrate, patch.object(runner.s, "check") as check:
            name = runner.prepare_template()
            self.assertRegex(name, "^bld_tenant_template_[a-f0-9]{32}$")
            migrate.assert_called_once_with(name, runner.s.MAINT, "tenant/migration")
            check.assert_called_once_with("tenant", name)
            sql = [call.args[1] for call in query.call_args_list]
            self.assertIn("REVOKE ALL", sql[1])
            self.assertIn("tenant_runtime_state", sql[2])
            self.assertIn("ALLOW_CONNECTIONS false", sql[-2])
            self.assertIn("pg_stat_activity", sql[-1])
            query.side_effect = ["", "", "t", "", "f"]
            with self.assertRaisesRegex(RuntimeError, "still active"):
                runner.prepare_template()

    def test_shards_and_full_migration_exclusions(self):
        classes = test_catalog.load_catalog()
        self.assertFalse(test_catalog.shardable({"com.bld.erp.BomConcurrencyTest"}))
        self.assertTrue(test_catalog.shardable(set(classes)))
        groups = test_catalog.partition(classes, True)
        self.assertEqual(len(groups), 3)
        self.assertIn("com.bld.erp.BomUpgradeTest", groups[1])
        self.assertIn("com.bld.erp.WeldLossTest", groups[2])
        for suite in ("OutsourcingBaselineIT", "ImportHttpTest", "AccountSetModernizationTest",
                      "SalesCatalogAndInquiryTest", "SalesLeanThreeDocTest", "DbPerTenantIsolationTest"):
            name = "com.bld.erp." + suite
            self.assertIn(name, groups[0])
            self.assertNotIn(name, test_catalog.CLONABLE)
        for bad in (groups[:-1], [*groups, groups[-1]], [{**groups[0], next(iter(groups[0])): {}}, *groups[1:]]):
            with self.assertRaisesRegex(RuntimeError, "shard cases"):
                test_catalog.check_partition(classes, bad)

    def test_concurrent_reports_are_bound_to_each_process(self):
        work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        target = work / "target"
        for subdir in ("classes", "test-classes"):
            (target / subdir).mkdir(parents=True)
        run, sha = "a"*32, "b"*40
        groups = ({"A"}, {"B"})
        rendezvous = threading.Barrier(2)
        seen = {}

        def launch(cmd, cwd, env):
            name = next(arg.split("=")[1] for arg in cmd if arg.startswith("-Dtest="))
            reports = Path(next(arg.split("=")[1] for arg in cmd if arg.startswith("-Dbld.reports.directory=")))
            if name == "Serial":
                self.assertNotIn("DBPT_SHARD_PLATFORM", env)
            else:
                self.assertIn("Serial", seen)
                self.assertEqual(cmd[-1], "surefire:test")
                rendezvous.wait(5)
            seen[name] = env.get("DBPT_SHARD_PLATFORM")
            xml = reports / f"TEST-{name}.xml"
            xml.write_text(f'<testsuite name="{name}" tests="1" errors="0" skipped="0" failures="0">'
                           f'<properties><property name="dbpt.run" value="{run}"/>'
                           f'<property name="dbpt.sha" value="{sha}"/></properties>'
                           f'<testcase name="check" classname="{name}"/></testsuite>')
            return subprocess.CompletedProcess(cmd, 0)

        classes = {n: {"check": 1} for n in ("Serial", "A", "B")}
        with patch.object(test_catalog, "PARALLEL", groups), patch.object(dbpt_runtime, "verify_environment"), \
                patch.object(test_catalog.subprocess, "run", side_effect=launch):
            folders = test_catalog.run_groups(work, target, classes, run, sha, True)
        self.assertEqual(len(set(folders)), 3)
        self.assertEqual(seen, {"Serial": None, "A": f"bld_platform_{run}_1", "B": f"bld_platform_{run}_2"})

    def test_platform_physical_isolation(self):
        with patch.object(runner.s, "query") as query:
            runner.prepare_shards("a"*32)
            for i in (1, 2):
                sql = query.call_args_list[2*i-2].args[1]
                self.assertIn("bld_platform_"+"a"*32+"_"+str(i)+" TEMPLATE erp_platform", sql)
                self.assertIn("ALLOW_CONNECTIONS false", sql)


class TierTests(unittest.TestCase):
    def test_local_only(self):
        args = gates.arguments(["--tier", "module", "--test-filter", "bom"])
        self.assertEqual((args.command, args.test_filter), ("module", ["bom"]))
        for argv in (["all", "--resume"], ["--tier", "frontend"], ["--tier", "module", "--test-filter", "bom"]):
            with patch.dict(os.environ, {"CI": "true"}), self.assertRaisesRegex(RuntimeError, "CI forbids"):
                gates.run(gates.arguments(argv), {})
        for argv in ([], ["--tier", "module"], ["all", "--test-filter", "bom"],
                     ["frontend", "--resume"], ["--tier", "frontend", "all"]):
            with self.subTest(argv=argv), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                gates.arguments(argv)

    def test_frontend_never_enters_container_preflight(self):
        def version(name, flag):
            self.assertIn(name, ("node", "npm"))
            return gates.CFG[name]

        with tempfile.TemporaryDirectory() as folder, patch.object(gates, "ROOT", Path(folder)), \
                patch.dict(os.environ, {}, clear=True), patch.object(gates, "checkout"), \
                patch.object(gates, "output", side_effect=version), patch.object(gates, "frontend") as frontend, \
                patch.object(gates.db, "docker", side_effect=AssertionError), \
                patch.object(gates, "preflight", side_effect=AssertionError), \
                patch.object(gates, "backend", side_effect=AssertionError), \
                patch.object(gates, "chrome", side_effect=AssertionError):
            gates.run(gates.arguments(["--tier", "frontend"]), dict(sha="a"*40, seconds={}))
            frontend.assert_called_once()


class ResumeTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.identity = {"head": "a"*40, "base": "b"*40, "lock": "c"*64}

    def create(self):
        prefix = gates.gate_receipts.Prefix(self.root, self.identity, False)
        prefix.passed("frontend", {"dist": "f"*64})
        prefix.passed("slice1", {"slice1": [dict(service="pg")]})
        prefix.save()
        return prefix.path

    def test_head_base_tools_and_tampering_invalidate(self):
        for field in self.identity:
            self.create()
            changed = {**self.identity, field: "0"+self.identity[field][1:]}
            self.assertFalse(gates.gate_receipts.Prefix(self.root, changed, True).skip("frontend", {}))
        path = self.create()
        record = json.loads(path.read_text())
        record["payload"]["cleanPass"].append("slice3a")
        path.write_text(json.dumps(record))
        self.assertFalse(gates.gate_receipts.Prefix(self.root, self.identity, True).skip("frontend", {}))

    def test_failed_backend_resumes_without_replaying_verified_prefix(self):
        def frontend(summary, work):
            summary["dist"] = "a"*64

        def backend(summary, work, selection, prefix):
            if not prefix.skip("slice1", summary):
                summary["slice1"] = [dict(service="pg")]
                prefix.passed("slice1", summary)
                raise RuntimeError("slice3a failed")
            self.assertFalse(prefix.skip("slice3a", summary))
            for stage in ("slice3a", "drill"):
                summary[stage] = [dict(service="pg")]
                prefix.passed(stage, summary)

        with patch.dict(os.environ, {"PATH": ""}, clear=True), patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", return_value=str(self.root)), patch.object(gates, "checkout"), \
                patch.object(gates, "preflight", side_effect=lambda s: s.update(versions={})), \
                patch.object(gates.gate_receipts, "binding", return_value=self.identity), \
                patch.object(gates, "verify_dist"), patch.object(gates, "backend", side_effect=backend), \
                patch.object(gates, "build", side_effect=frontend), patch.object(gates, "chrome") as chrome, \
                patch.object(gates, "frontend", side_effect=frontend) as full:
            with self.assertRaisesRegex(RuntimeError, "slice3a failed"):
                gates.run(gates.arguments(["all"]), dict(sha="a"*40, seconds={}))
            summary = dict(sha="a"*40, seconds={})
            gates.run(gates.arguments(["all", "--resume"]), summary)
            full.assert_called_once()
            chrome.assert_called_once()
            self.assertEqual(summary["resumed"], ["frontend", "slice1"])
            self.assertFalse((self.root / "bld-gates/prefix.json").exists())

    def test_chrome_success_is_verified_and_never_cached(self):
        sha = self.identity["head"]
        self.assertNotIn("chrome", gates.gate_receipts.STAGES)
        states = [dict(status=status, version=i, txns=i, net=qty, reversals=int(i == 2), balance=qty)
                  for i, (status, qty) in enumerate((("DRAFT", 0), ("AUDITED", 2), ("DRAFT", 0)))]
        receipt = dict(sha=sha, login=True, account="FIRST", reload=True, lock=True, states=states,
                       denied=403, writeDenied=403, stale=409, consoleErrors=0, pageErrors=0,
                       serverErrors=0, requestFailed=0)
        node = Mock(returncode=0)
        node.communicate.return_value = (json.dumps(receipt), "")
        summary = {}
        self.assertEqual(gates.chrome_result(node, sha, summary), receipt)
        self.assertNotIn("failure", summary)

    def test_only_contiguous_clean_successes(self):
        self.create()
        prefix = gates.gate_receipts.Prefix(self.root, self.identity, True)
        summary = {}
        self.assertTrue(prefix.skip("frontend", summary))
        self.assertTrue(prefix.skip("slice1", summary))
        self.assertFalse(prefix.skip("slice3a", summary))
        self.assertEqual(summary["resumed"], ["frontend", "slice1"])
        for invalid in ({"slice3a": []}, {"failure": {}, "slice3a": [{}]}):
            with self.assertRaises(RuntimeError):
                prefix.passed("slice3a", invalid)
        self.assertFalse(prefix.path.exists())


class SyncTests(unittest.TestCase):
    def test_cases_and_literal_expansion(self):
        data = dict(classes=[dict(fqcn="pkg.Suite", cases=[dict(caseId="Suite.old", method="old",
                    invocation=1, capability="F010", layer="pg", risk=["acl"])])])
        sync.refresh_cases(data, {"pkg.Suite": '@Test void old() {} @ParameterizedTest '
                            '@CsvSource({"a,b", "c,d"}) void added(String a,String b) {}'}, {})
        self.assertEqual(data["expectedTests"], 3)
        self.assertEqual(data["classes"][0]["cases"][-1]["caseId"], "Suite.added[2]")
        with self.assertRaisesRegex(RuntimeError, "Review removed"):
            sync.refresh_cases(data, {"pkg.Suite": "@Test void old() {}"}, {})

    def test_migration_gaps_block(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for kind in ("platform", "tenant"):
                path = root / "backend/src/main/resources/db" / kind / "migration"
                path.mkdir(parents=True)
                (path/"V1__first.sql").touch()
            self.assertEqual(sync.migrations(root)["tenant"], dict(count=1, latest=1))
            (path/"V3__next.sql").touch()
            with self.assertRaisesRegex(RuntimeError, "gap"):
                sync.migrations(root)

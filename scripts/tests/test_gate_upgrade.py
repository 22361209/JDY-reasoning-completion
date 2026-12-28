"""Offline-only tests. Uses temporary Git repos and local process groups. Docker is mocked."""
import contextlib
import fcntl
import importlib.util
import io
import json
import os
import signal
import time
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
GATE_SCRIPT = Path(gates.__file__)


def setUpModule():
    # The real gate holds this lock while running the entire unittest child.
    # Reproduce that constraint during standalone discovery as well.
    outer = unittest.enterModuleContext(GATE_SCRIPT.open())
    try:
        fcntl.flock(outer, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        pass  # Already held by the parent. Never release another process's lock.
    nested = unittest.enterModuleContext(tempfile.NamedTemporaryFile())
    unittest.enterModuleContext(patch.object(gates, "__file__", nested.name))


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
            self.assertIn("REVOKE ALL ON SCHEMA public", sql[2])
            self.assertIn("tenant_runtime_state", sql[3])
            self.assertIn("NOT IN ('postgres','erp_maintenance')", sql[3])
            self.assertEqual(sql[4], "VACUUM (FREEZE, ANALYZE)")
            self.assertIn("ALLOW_CONNECTIONS false", sql[-2])
            self.assertIn("pg_stat_activity", sql[-1])
            query.side_effect = ["", "", "", "t", "", "", "f", "t"]
            with patch.object(runner.time, "sleep") as sleep:
                self.assertEqual(runner.prepare_template(), name)
                sleep.assert_called_once()
            query.side_effect = ["", "", "", "t", "", "", "f"]
            with patch.object(runner.time, "monotonic", side_effect=[10, 13]), \
                    self.assertRaisesRegex(RuntimeError, "still active"):
                runner.prepare_template()
            query.side_effect = ["", "", "", "f"]
            with self.assertRaisesRegex(RuntimeError, "Dirty tenant"):
                runner.prepare_template()

    def test_each_physical_platform_is_audited(self):
        run = "a"*32
        with patch.object(runner.s, "query", return_value="1") as query:
            runner.audit_platforms(run, True)
            self.assertEqual(query.call_count, 6)
            for i, name in enumerate(["erp_platform", *runner.shard_names(run)]):
                audit, ready = query.call_args_list[i*2:i*2+2]
                self.assertEqual(audit.args[0], name)
                self.assertIn(f"current_database()='{name}'", audit.args[1])
                self.assertIn("enabled V20 accounts", audit.args[1])
                self.assertEqual(ready.args[0], name)
                self.assertIn("status='READY'", ready.args[1])
            query.side_effect = ["", "1", "", "1", "", "0"]
            with self.assertRaisesRegex(RuntimeError, "FIRST not READY"):
                runner.audit_platforms(run, True)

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

        def spawn(cmd, cwd, env, start_new_session):
            self.assertTrue(start_new_session)
            child = Mock()
            child.wait.side_effect = lambda timeout: launch(cmd, cwd, env).returncode
            return child

        classes = {n: {"check": 1} for n in ("Serial", "A", "B")}
        with patch.object(test_catalog, "PARALLEL", groups), patch.object(dbpt_runtime, "verify_environment"), \
                patch.object(test_catalog.subprocess, "Popen", side_effect=spawn), \
                patch.object(dbpt_runtime, "stop_group"), \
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


class ShardFailureTests(unittest.TestCase):
    def test_sibling_group_reaped_on_error_timeout_and_signals(self):
        real_spawn = subprocess.Popen
        sleepy = "import time; time.sleep(20)"
        ready = Path(self.enterContext(tempfile.TemporaryDirectory())) / "sibling-ready"
        stubborn = ("import signal, time, pathlib; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
                    f"pathlib.Path({str(ready)!r}).touch(); time.sleep(20)")
        fail = ("import time, pathlib\n"
                f"while not pathlib.Path({str(ready)!r}).exists(): time.sleep(.01)\n"
                "raise SystemExit(7)")

        def verify(status):
            dbpt_runtime.require(status == 0, "Shard failed")

        for mode, error in (("failed", RuntimeError), ("timeout", subprocess.TimeoutExpired),
                            (signal.SIGINT, SystemExit), (signal.SIGTERM, SystemExit)):
            with self.subTest(mode=mode), contextlib.ExitStack() as safety:
                children = []
                handlers = {sig: signal.getsignal(sig) for sig in (signal.SIGINT, signal.SIGTERM)}

                def spawn(*args, **kwargs):
                    proc = real_spawn(*args, **kwargs)
                    children.append(proc)
                    safety.callback(dbpt_runtime.stop_group, proc, .2, 1)
                    if len(children) == 2 and mode in handlers:
                        signal.raise_signal(mode)
                    return proc

                first = fail if mode == "failed" else sleepy
                jobs = [([sys.executable, "-B", "-c", code], os.environ.copy(), verify)
                        for code in (first, stubborn if mode == "failed" else sleepy)]
                start = time.monotonic()
                with patch.object(subprocess, "Popen", side_effect=spawn), self.assertRaises(error) as caught:
                    test_catalog.supervise_shards(jobs, timeout=.5 if mode == "timeout" else 10)
                self.assertLess(time.monotonic() - start, 8)
                self.assertEqual(len(children), 2)
                if mode in handlers:
                    self.assertEqual(caught.exception.code, 128 + mode)
                elif mode == "failed":
                    self.assertEqual(children[1].returncode, -signal.SIGKILL)
                for sig, handler in handlers.items():
                    self.assertEqual(signal.getsignal(sig), handler)
                for child in children:
                    self.assertIsNotNone(child.returncode)
                    with self.assertRaises(ProcessLookupError):
                        os.killpg(child.pid, 0)
                safety.pop_all()

    def test_missing_duplicate_xml_and_repeated_invocation(self):
        from scripts.tests.test_catalog import CatalogTest
        sample = CatalogTest("test_catalog")
        self.addCleanup(sample.doCleanups)
        sample.setUp()
        sample.xml.unlink()
        with self.assertRaisesRegex(RuntimeError, "Missing or extra"):
            sample.verify()
        sample.save()
        duplicate = sample.directory / "TEST-copy.xml"
        duplicate.write_bytes(sample.xml.read_bytes())
        with self.assertRaisesRegex(RuntimeError, "Missing or extra"):
            sample.verify()
        duplicate.unlink()
        first, second = sample.suite.findall("testcase")
        second.set("name", first.get("name"))
        sample.save()
        with self.assertRaisesRegex(RuntimeError, "Wrong case expansion"):
            sample.verify()


class TierTests(unittest.TestCase):
    def test_nested_lock_is_independent_of_locked_gate_script(self):
        with GATE_SCRIPT.open() as real, Path(gates.__file__).open() as nested:
            with self.assertRaises(BlockingIOError):
                fcntl.flock(real, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(nested, fcntl.LOCK_EX | fcntl.LOCK_NB)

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
        prefix = gates.gate_receipts.Prefix(self.root, lambda: self.identity, False)
        prefix.passed("frontend", {"dist": "f"*64})
        prefix.passed("slice1", {"slice1": [dict(service="pg")]})
        prefix.save()
        return prefix.path

    def repository(self):
        def git(*args):
            return subprocess.check_output(["git", "-c", "core.hooksPath=/dev/null", *args],
                                           cwd=self.root, text=True).strip()

        git("init", "-q")
        (self.root / ".gitattributes").write_bytes(b"*.txt text\n")
        for file in ("config/test-runtime.json", "package-lock.json", "frontend/package-lock.json",
                     "backend/pom.xml", "backend/.mvn/wrapper/maven-wrapper.properties", "source.txt"):
            path = self.root / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"test\n")
        git("add", ".")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
            "commit", "--no-gpg-sign", "-qm", "offline fixture")
        return git

    def test_dirty_states_block_all_resume_before_receipts(self):
        git = self.repository()
        head = git("rev-parse", "HEAD")
        with patch.dict(os.environ, {"PATH": os.environ["PATH"]}, clear=True), \
                patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", side_effect=lambda tool, *args: git(*args)), \
                patch.object(gates, "preflight", side_effect=AssertionError):
            for state in ("unstaged", "staged", "untracked"):
                with self.subTest(state=state):
                    git("restore", "--source=HEAD", "--staged", "--worktree", "source.txt")
                    (self.root / ("new" if state == "untracked" else "source.txt")).write_bytes(b"changed\n")
                    if state == "staged":
                        git("add", "source.txt")
                    with self.assertRaisesRegex(RuntimeError, "Checkout drift"):
                        gates.run(gates.arguments(["all", "--resume"]), dict(sha=head, seconds={}))
                    self.assertFalse((self.root / ".git/bld-gates").exists())

    def test_actual_bytes_renderer_and_selection_invalidate_clean_head(self):
        git = self.repository()
        head = git("rev-parse", "HEAD")

        def bind(selected="one"):
            return gates.gate_receipts.binding(self.root, head, head, {}, [selected])

        with patch.dict(os.environ, {"BLD_QUALITY_PYTHON": sys.executable}):
            self.identity = bind()
            alternative = self.root / ".git/python"
            alternative.symlink_to(sys.executable)
            with patch.dict(os.environ, {"BLD_QUALITY_PYTHON": str(alternative)}):
                switched = bind()
            changed = bind("two")
            (self.root / "source.txt").write_bytes(b"test\r\n")
            git("-c", "core.safecrlf=false", "add", "source.txt")  # Refresh the index with normalized bytes.
            self.assertEqual(git("status", "--porcelain"), "")
            for key, identity in (("inputs", bind()), ("renderer", switched), ("selection", changed)):
                self.assertNotEqual(identity[key], self.identity[key])
                self.create()
                self.assertFalse(gates.gate_receipts.Prefix(self.root, lambda: identity, True).skip("frontend", {}))

    def test_renderer_reported_version_alone_invalidates_receipt(self):
        git = self.repository()
        head = git("rev-parse", "HEAD")
        launcher = self.root / ".git/renderer"
        launcher.write_bytes(b'#!/bin/sh\n/bin/cat "$0.version"\n')
        launcher.chmod(0o700)
        version = launcher.with_suffix(".version")

        def bind():
            return gates.gate_receipts.binding(self.root, head, head, {})

        with patch.dict(os.environ, {"BLD_QUALITY_PYTHON": str(launcher)}):
            version.write_bytes(b"3.12.1\n")
            self.identity = bind()
            self.create()
            version.write_bytes(b"3.12.2\n")
            current = bind()
            self.assertEqual(current, {**self.identity, "renderer": [*self.identity["renderer"][:-1], "3.12.2"]})
            self.assertFalse(gates.gate_receipts.Prefix(self.root, bind, True).skip("frontend", {}))

    def test_normalized_byte_drift_at_slice_boundary_invalidates_entire_prefix(self):
        git = self.repository()
        head = git("rev-parse", "HEAD")
        source = self.root / "source.txt"
        real_binding = gates.gate_receipts.binding

        def change(raw):
            source.write_bytes(raw)
            git("-c", "core.safecrlf=false", "add", "source.txt")
            self.assertEqual(git("status", "--porcelain"), "")

        def receipts(*args):
            change(b"test\r\n")
            return [dict(service="pg")]

        def sample(*args):
            snapshot = real_binding(*args)
            if source.read_bytes() == b"test\r\n":
                change(b"test\n")  # Already restored by the time final cleanup checks the tree.
            return snapshot

        def output(tool, *args):
            return git(*args) if tool == "git" else str(self.root)

        env = dict(PATH=os.environ["PATH"], BLD_QUALITY_PYTHON=sys.executable, BASE_SHA=head)
        process = Mock()
        process.wait.return_value = 0
        summary = dict(sha=head, seconds={})
        with patch.dict(os.environ, env, clear=True), patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", side_effect=output), patch.object(gates, "verify_dist"), \
                patch.object(gates, "preflight", side_effect=lambda s: s.update(versions={})), \
                patch.object(gates, "frontend", side_effect=lambda s, _: s.update(dist="a"*64)), \
                patch.object(gates, "child", return_value=contextlib.nullcontext(process)) as child, \
                patch.object(gates, "receipts", side_effect=receipts), \
                patch.object(gates.gate_receipts, "binding", side_effect=sample), \
                patch.object(gates, "chrome", side_effect=AssertionError), \
                self.assertRaisesRegex(RuntimeError, "Gate inputs changed"):
            gates.run(gates.arguments(["all", "--resume"]), summary)
        child.assert_called_once()
        self.assertEqual(summary["failure"]["stage"], "slice1")
        self.assertEqual(source.read_bytes(), b"test\n")
        self.assertFalse((self.root / ".git/bld-gates/prefix.json").exists())

    def test_malformed_symlink_and_open_permissions_rejected(self):
        path = self.create()
        path.write_bytes(b'{"payload":')
        self.assertFalse(gates.gate_receipts.Prefix(self.root, lambda: self.identity, True).skip("frontend", {}))
        self.create()
        path.chmod(0o644)
        with self.assertRaisesRegex(RuntimeError, "Unsafe local receipt"):
            gates.gate_receipts.Prefix(self.root, lambda: self.identity, True)
        path.chmod(0o600)
        original = path.rename(path.with_suffix(".old"))
        path.symlink_to(original)
        with self.assertRaisesRegex(RuntimeError, "Unsafe local receipt"):
            gates.gate_receipts.Prefix(self.root, lambda: self.identity, True)

    def test_resumed_asset_drift_consumes_prefix_permanently(self):
        path = self.create()
        with patch.dict(os.environ, {"PATH": ""}, clear=True), patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", return_value=str(self.root)), patch.object(gates, "checkout"), \
                patch.object(gates, "preflight", side_effect=lambda s: s.update(versions={})), \
                patch.object(gates.gate_receipts, "binding", return_value=self.identity), \
                patch.object(gates, "backend"), patch.object(gates, "frontend", side_effect=AssertionError), \
                patch.object(gates, "build", side_effect=lambda s, _: s.update(dist="d"*64)), \
                patch.object(gates, "chrome", side_effect=AssertionError):
            with self.assertRaisesRegex(RuntimeError, "Resumed asset drift"):
                gates.run(gates.arguments(["all", "--resume"]), dict(sha="a"*40, seconds={}))
        self.assertFalse(path.exists())

    def test_head_base_tools_and_tampering_invalidate(self):
        for field in self.identity:
            self.create()
            changed = {**self.identity, field: "0"+self.identity[field][1:]}
            self.assertFalse(gates.gate_receipts.Prefix(self.root, lambda: changed, True).skip("frontend", {}))
        path = self.create()
        record = json.loads(path.read_text())
        record["payload"]["cleanPass"].append("slice3a")
        path.write_text(json.dumps(record))
        self.assertFalse(gates.gate_receipts.Prefix(self.root, lambda: self.identity, True).skip("frontend", {}))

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
        prefix = gates.gate_receipts.Prefix(self.root, lambda: self.identity, True)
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

    def test_removed_classes_and_reduced_parameters(self):
        data = dict(classes=[dict(fqcn="pkg.Suite", cases=[
            dict(caseId=f"Suite.run[{i}]", method="run", invocation=i) for i in (1, 2, 3)])])
        with self.assertRaisesRegex(RuntimeError, "removed suites"):
            sync.refresh_cases(data, {}, {})
        source = ("class Suite { abstract class Inner {} @ParameterizedTest "
                  "@ValueSource(ints={1,2}) void run(int value) {} }")
        with self.assertRaisesRegex(RuntimeError, "changed case IDs"):
            sync.refresh_cases(data, {"pkg.Suite": source}, {})

    def test_dynamic_sites_and_static_contracts_require_review(self):
        graph = dict(dynamicSites=[], edges=[dict(edgeId="a-to-b", contractFields=[["p", "old"]])])
        for sites, refs, reason in ((["unknown"], {}, "dynamic fingerprints"),
                                   ([], {("A", "B"): {("p", "new")}}, "allow-edge-changes"),
                                   ([], {("A", "C"): {("p", "new")}}, "allow-edge-changes")):
            with self.subTest(refs=refs), contextlib.redirect_stdout(io.StringIO()) as output, \
                    patch.object(sync.f, "extract", return_value=({}, refs, sites, {}, {}, {})), \
                    self.assertRaisesRegex(RuntimeError, reason):
                sync.refresh_graph(None, {}, graph, {}, write=True, allow_edge_changes=bool(sites))
            if not sites:
                diff = json.loads(output.getvalue())
                self.assertTrue(diff["addedContracts"] and diff["removedContracts"])
                if ("A", "C") in refs:
                    self.assertEqual(diff["addedEdges"], ["a-to-c"])
                    self.assertEqual(diff["removedEdges"], ["a-to-b"])

    def test_node_counts_cannot_be_shifted_between_files_or_suites(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        a, b = ("scripts/tests/" + name + ".test.mjs" for name in ("a", "b"))
        (root / a).parent.mkdir(parents=True)
        for name in (a, b):
            (root / name).write_bytes(b"test('x')\ntest('y')\n")
        data = dict(nodeSuites={a: dict(expectedTests=2)},
                    nodeFileTests={name: dict(count=2, sha256="x") for name in (a, b)})
        expected = dict(nodeFiles=2, nodeTests=4)
        for reduced in (0, 1):
            result = dict(files=2, tests=4, perFile={a: 4-reduced, b: reduced})
            with self.assertRaisesRegex(RuntimeError, "reduced Node file"):
                sync.refresh_node(root, data, expected, result)
        for reduced in (1, 0):
            (root / a).write_bytes(b"test('x')\n"*reduced)
            with self.assertRaisesRegex(RuntimeError, "reduced nodeSuites"):
                sync.refresh_node(root, data, expected, dict(files=2, tests=4, perFile={a: 2, b: 2}))

    def test_gate_rejects_shifted_node_counts(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for name in ("node.tap", "node.jsonl"):
            (root / name).touch()
        catalog = dict(nodeFileTests={"a": dict(count=2), "b": dict(count=2)})
        with patch.object(gates, "run_node", return_value=0), \
                patch.object(gates, "node_result", return_value=dict(perFile={"a": 1, "b": 3})), \
                patch.object(gates.test_filter, "read", return_value=catalog), \
                self.assertRaisesRegex(RuntimeError, "per-file count drift"):
            gates.node_tests({}, root, ["a", "b"])

    def test_node_failure_removes_created_workspace_parents(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        (root / "config").mkdir()
        for key in sync.FILES:
            (root / "config" / (key + ".json")).write_bytes(b"{}")
        with patch.object(sync, "ROOT", root), patch.object(sync, "migrations", return_value={}), \
                patch.object(sync, "node_counts", side_effect=RuntimeError("node failed")), \
                self.assertRaisesRegex(RuntimeError, "node failed"):
            sync.main(["--node"])
        self.assertFalse((root / "verification").exists())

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

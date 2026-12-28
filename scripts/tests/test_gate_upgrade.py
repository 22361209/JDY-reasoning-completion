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

from scripts import dbpt_runtime, test_catalog, test_filter, tests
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
            self.assertEqual(query.call_count, 8)
            for i, name in enumerate(["erp_platform", *runner.shard_names(run)]):
                audit, ready = query.call_args_list[i*2:i*2+2]
                self.assertEqual(audit.args[0], name)
                self.assertIn(f"current_database()='{name}'", audit.args[1])
                self.assertIn("enabled V20 accounts", audit.args[1])
                self.assertEqual(ready.args[0], name)
                self.assertIn("status='READY'", ready.args[1])
            query.side_effect = ["", "1", "", "1", "", "1", "", "0"]
            with self.assertRaisesRegex(RuntimeError, "FIRST not READY"):
                runner.audit_platforms(run, True)

    def test_shards_and_full_migration_exclusions(self):
        classes = test_catalog.load_catalog()
        self.assertFalse(test_catalog.shardable({"com.bld.erp.BomConcurrencyTest"}))
        self.assertTrue(test_catalog.shardable(set(classes)))
        groups = test_catalog.partition(classes, True)
        self.assertEqual(len(groups), 4)
        merged = {}
        total = 0
        for group in groups:
            self.assertTrue(group)
            self.assertTrue(merged.keys().isdisjoint(group))
            merged.update(group)
            total += sum(sum(methods.values()) for methods in group.values())
        self.assertEqual(merged, classes)
        self.assertEqual(total, sum(sum(methods.values()) for methods in classes.values()))
        self.assertEqual(set().union(*test_catalog.PARALLEL), set(classes))
        for index, name in ((0, "com.bld.erp.workbench.WorkbenchTest"), (3, "com.bld.erp.WorkbenchHttpTest"), (3, "com.bld.erp.RoutingHttpTest")):
            self.assertIn(name, groups[index])
            self.assertNotIn(name, test_catalog.CLONABLE)
        with self.assertRaisesRegex(RuntimeError, "shard cases"):
            test_catalog.partition({**classes, "unreviewed": {"run": 1}}, True)
        self.assertFalse(test_catalog.shardable(set(classes) - groups[0].keys()))
        self.assertIn("com.bld.erp.BomUpgradeTest", groups[1])
        self.assertIn("com.bld.erp.WeldLossTest", groups[2])
        for suite in ("OutsourcingBaselineIT", "ImportHttpTest", "AccountSetModernizationTest",
                      "SalesCatalogAndInquiryTest", "SalesLeanThreeDocTest", "DbPerTenantIsolationTest"):
            name = "com.bld.erp." + suite
            index = {"SalesLeanThreeDocTest": 2, "SalesCatalogAndInquiryTest": 3}.get(suite, 0)
            self.assertIn(name, groups[index])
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
        groups = ({"Base"}, {"A"}, {"B"}, {"C"})
        rendezvous = threading.Barrier(4)
        seen = {}

        def launch(cmd, cwd, env):
            name = next(arg.split("=")[1] for arg in cmd if arg.startswith("-Dtest="))
            reports = Path(next(arg.split("=")[1] for arg in cmd if arg.startswith("-Dbld.reports.directory=")))
            index = ("Base", "A", "B", "C").index(name)
            self.assertEqual(env["DBPT_SHARD_INDEX"], str(index))
            for key in ("DBPT_A", "DBPT_B", "DBPT_OUTSOURCING_URL"):
                self.assertEqual(key in env, index == 0)
            private = work / f"shard-{index}"
            self.assertEqual(env["DBPT_WORK"], str(private))
            self.assertEqual(env["BLD_PRIVATE_ROOT"], str(private / "media"))
            self.assertEqual(env["TMPDIR"], str(private / "tmp"))
            self.assertIn(f'-DargLine=-Xmx1024m "-Djava.io.tmpdir={private / "tmp"}"', cmd)
            self.assertEqual(cmd[-1], "surefire:test" if index else "test")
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

        classes = {n: {"check": 1} for n in ("Base", "A", "B", "C")}
        with patch.object(test_catalog, "PARALLEL", groups), patch.object(dbpt_runtime, "verify_environment"), \
                patch.object(test_catalog.subprocess, "Popen", side_effect=spawn), \
                patch.object(dbpt_runtime, "reap_registered"), \
                patch.dict(os.environ, DBPT_A="a", DBPT_B="b", DBPT_OUTSOURCING_URL="baseline"):
            folders = test_catalog.run_groups(work, target, classes, run, sha, True)
        self.assertEqual(len(set(folders)), 4)
        self.assertEqual(seen, {"Base": None, "A": f"bld_platform_{run}_1",
                                "B": f"bld_platform_{run}_2", "C": f"bld_platform_{run}_3"})

    def test_platform_physical_isolation(self):
        with patch.object(runner.s, "query") as query:
            runner.prepare_shards("a"*32)
            for i in (1, 2, 3):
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
                    if len(children) == 4 and mode in handlers:
                        signal.raise_signal(mode)
                    return proc

                first = fail if mode == "failed" else sleepy
                jobs = [([sys.executable, "-B", "-c", code], os.environ.copy(), verify)
                        for code in (first, stubborn if mode == "failed" else sleepy, sleepy, sleepy)]
                start = time.monotonic()
                with patch.object(subprocess, "Popen", side_effect=spawn), \
                        patch.object(dbpt_runtime, "_owner_fd", getattr(tests, "group_fd", None)), \
                        self.assertRaises(error) as caught:
                    test_catalog.supervise_shards(jobs, timeout=.5 if mode == "timeout" else 10)
                self.assertLess(time.monotonic() - start, 8)
                self.assertEqual(len(children), 4)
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


class PairTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(gates.db, "_owner_fd", getattr(tests, "group_fd", None)))

    def test_both_directions_reap_private_process_groups(self):
        for names in (("frontend", "slice1"), ("chrome", "drill")):
            for bad in names:
                with self.subTest(failure=bad), tempfile.TemporaryDirectory() as folder:
                    work = Path(folder).resolve()
                    marker = work / "marker"
                    slow = ("import os,pathlib,time\n"
                            f"pathlib.Path({str(marker)!r}).write_text(str(os.getpgrp())+'|'+os.environ['TMPDIR'])\n"
                            "time.sleep(15)")
                    fail = ("import os,pathlib,time\n"
                            f"p=pathlib.Path({str(marker)!r})\n"
                            "while not p.exists() or '|' not in p.read_text(): time.sleep(.01)\n"
                            "pid,tmp=p.read_text().split('|')\n"
                            "assert int(pid)!=os.getpgrp() and os.environ['TMPDIR']!=tmp\n"
                            "raise SystemExit(7)")
                    commands = {name: [sys.executable, "-B", "-c", fail if name == bad else slow] for name in names}

                    def verify(stage, status, seconds):
                        self.assertEqual((stage, status), (bad, 7))
                        raise RuntimeError("pair failed")

                    reports = {}
                    with patch.object(gates.db, "event", wraps=gates.db.event) as record, \
                            self.assertRaisesRegex(RuntimeError, "pair failed"):
                        gates.supervise_pair(commands, work, verify, reports=reports)
                    self.assertEqual([call.args for call in record.call_args_list],
                                     [(action, reports[name]["pid"]) for action in ("group", "gone") for name in names])
                    with self.assertRaises(ProcessLookupError):
                        os.killpg(int(marker.read_text().split("|")[0]), 0)

    def test_pair_rejects_foreign_sha_and_failed_sibling(self):
        work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        sha = "a"*40
        for wrong in (True, False):
            prefix = gates.gate_receipts.Prefix(work, lambda: {"head": sha}, False)

            def finish(commands, path, verify, *, reports):
                reports.update({name: dict(clean=True) for name in commands})
                data = dict(sha="f"*40 if wrong else sha, ok=True, seconds={}, dist="d"*64,
                            pythonTests=150, node={}, static={})
                (path / "frontend.log").write_text(json.dumps(data))
                verify("frontend", 0, .1)
                (path / "slice1.log").touch()
                verify("slice1", 7, .2)

            with patch.object(gates, "supervise_pair", side_effect=finish), patch.object(gates, "verify_dist"), \
                    self.assertRaisesRegex(RuntimeError, "UI SHA drift" if wrong else "Backend command failed"):
                gates.pair(dict(sha=sha, seconds={}), work, prefix, "frontend", "slice1")
            self.assertEqual(prefix.done, [])
            prefix.save()
            self.assertFalse(prefix.path.exists())

    def test_mutation_partition_and_partial_counts(self):
        from scripts.tests import test_edge_mutations
        plan = gates.python_plan()
        groups = [args for args, expected in plan]
        self.assertEqual(set(groups[0]), set(gates.PY_TESTS) - {"scripts/tests/test_edge_mutations.py"})
        wanted = unittest.defaultTestLoader.loadTestsFromModule(test_edge_mutations)
        self.assertCountEqual([case.id() for suite in wanted for case in suite],
                              [name for group in groups[1:] for name in group])
        for _, names in plan:
            with self.subTest(module=names[0]):
                for bad in (names[:-1], [*names[:-1], names[0]], [*names[:-1], "other.case"]):
                    stderr = "".join(f"PASS {name}\n" for name in bad) + f"Ran {len(bad)} tests in 1.0s\n\nOK"
                    with self.assertRaisesRegex(RuntimeError, "lane identity drift"):
                        gates.python_receipt(Mock(returncode=0, stderr=stderr), names)
        single = Mock(returncode=0, stderr="PASS one\nRan 1 test in 0.01s\n\nOK")
        self.assertEqual(gates.python_receipt(single, ["one"]), ["one"])


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.sha = "a"*40
        # Only real nested sessions use the fixture ledger. The runner closes
        # inheritance before unittest discovery, including mocked Docker tests.
        self.enterContext(patch.object(gates.db, "_owner_fd", getattr(tests, "group_fd", None)))

    def prefix(self):
        prefix = gates.gate_receipts.Prefix(self.work, lambda: {"head": self.sha}, False)
        prefix.passed_pair(dict(sha=self.sha, dist="d"*64, slice1=[{}]))
        prefix.passed("slice3a", {"slice3a": [{}]})
        return prefix

    def gone(self, pid):
        with self.assertRaises(ProcessLookupError):
            os.killpg(pid, 0)

    @contextlib.contextmanager
    def term_during_stop(self, runtime):
        killpg = os.killpg

        def inject(pid, sig):
            signal.raise_signal(signal.SIGTERM)
            return killpg(pid, sig)

        with patch.object(os, "killpg", inject), patch.object(runtime, "event", wraps=runtime.event) as record, \
                self.assertRaises(SystemExit) as caught:
            yield
        self.assertEqual(caught.exception.code, 143)
        pid = record.call_args_list[0].args[1]
        self.assertEqual([call.args for call in record.call_args_list], [("group", pid), ("gone", pid)])
        self.assertEqual(runtime._defer_pending, [])
        self.gone(pid)

    def test_child_finishes_receipt_before_term(self):
        receipt = []
        with self.term_during_stop(gates.db), gates.child([sys.executable, "-B", "-c", "pass"], receipt=receipt) as proc:
            self.assertEqual(proc.wait(timeout=5), 0)
        self.assertEqual(receipt, [True])

    def test_backend_finishes_receipt_before_term(self):
        with patch.object(dbpt_runtime, "_owner_fd", getattr(tests, "group_fd", None)), \
                self.term_during_stop(dbpt_runtime):
            runner.wait_backend(command=[sys.executable, "-B", "-c", "pass"], env=os.environ.copy(), timeout=5)

    def test_python_failure_and_timeout_stop_stubborn_lanes(self):
        for mode, error in (("fail", RuntimeError), ("timeout", subprocess.TimeoutExpired)):
            with self.subTest(mode=mode):
                root = self.work / mode
                root.mkdir()
                plan = [([str(root), str(i)], ["expected"]) for i in range(4)]
                code = """
import os, pathlib, signal, sys, time
root, lane = pathlib.Path(sys.argv[1]), sys.argv[2]
signal.signal(signal.SIGTERM, signal.SIG_IGN)
(root / lane).write_text(str(os.getpid()))
if lane == "0" and root.name == "fail":
    while len(list(root.iterdir())) < 4: time.sleep(.01)
    raise SystemExit(7)
time.sleep(20)
"""
                start = time.monotonic()
                with patch.object(gates, "python_plan", return_value=plan), \
                        patch.object(gates, "PYTHON_RUNNER", code), self.assertRaises(error):
                    gates.python_tests(dict(seconds={}), timeout=.7 if mode == "timeout" else 12, term_timeout=1)
                self.assertLess(time.monotonic()-start, 7)
                self.assertEqual(len(list(root.iterdir())), 4)
                for path in root.iterdir():
                    self.gone(int(path.read_text()))

    def test_sibling_failure_during_stubborn_fixture_reaps_nested_sessions(self):
        case = "scripts.tests.test_gate_upgrade.LifecycleTests.test_python_failure_and_timeout_stop_stubborn_lanes"
        plan = [([case], [case]), (["fail-peer"], ["peer"])]
        code = """
import os, pathlib, sys, time
if sys.argv[1] == 'fail-peer':
    root = pathlib.Path(os.environ["TMPDIR"])
    while len(list(root.glob("*/fail/[0-3]"))) < 4:
        time.sleep(.01)
    raise SystemExit(7)
""" + gates.PYTHON_RUNNER
        audit = gates.db.audit_owner
        records = []

        def inspect(stream, pid, report, **kwargs):
            audit(stream, pid, report, **kwargs)
            records.append(report)

        with patch.dict(os.environ, TMPDIR=str(self.work)), patch.object(gates, "python_plan", return_value=plan), \
                patch.object(gates, "PYTHON_RUNNER", code), patch.object(gates.db, "audit_owner", inspect), \
                self.assertRaises(RuntimeError):
            gates.python_tests(dict(seconds={}), timeout=12, term_timeout=8)
        row, = records
        self.assertTrue(row["clean"], row)
        self.assertGreaterEqual(len(row["groups"]), 4)
        for pid in row["groups"]:
            self.gone(pid)

    def test_fixture_orphan_recovery_rejects_receipt_and_preserves_primary(self):
        code = """
from scripts import dbpt_runtime as db
import os, signal, subprocess, sys
with db.deferred_signals():
    child = subprocess.Popen([sys.executable, "-c", "import signal,time;"
        "signal.signal(signal.SIGTERM, signal.SIG_IGN);print('ready',flush=True);time.sleep(20)"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)
    db.write_record(int(os.environ["DBPT_TEST_GROUP_FD"]), "group", child.pid)
child.stdout.readline()
os._exit(7)
"""
        audit = gates.db.audit_owner
        groups = []

        def inspect(stream, pid, report, **kwargs):
            audit(stream, pid, report, **kwargs)
            if kwargs.get("groups_only"):
                groups.extend(report["unconfirmedGroups"])

        with patch.object(gates.db, "audit_owner", inspect), \
                patch.object(gates, "python_plan", return_value=[([], ["case"])]), \
                patch.object(gates, "PYTHON_RUNNER", code), patch.object(gates.db, "docker") as docker, \
                tempfile.TemporaryFile() as owner, patch.object(gates.db, "_owner_fd", owner.fileno()):
            gates.db.event("begin", 42)
            with self.assertRaises(RuntimeError) as caught:
                gates.python_tests(dict(seconds={}), timeout=8, term_timeout=1)
            gates.db.event("end", 42)
            row = {}
            gates.db.audit_owner(owner, 42, row)
            self.assertFalse(row["clean"])
            self.assertTrue(row["fixtureCleanupFailed"])
            self.assertEqual(len(groups), 1)
            self.gone(groups[0])
            self.assertEqual(len(row["groups"]), 1)
            self.gone(row["groups"][0])
            self.assertIn("Unconfirmed Python fixture groups", caught.exception.__notes__[0])
            docker.assert_not_called()

    def test_term_in_nested_stop_waits_for_both_audits(self):
        commands = {name: [sys.executable, "-B", "-c", "pass"] for name in ("frontend", "slice1")}
        killpg = os.killpg
        audited = []
        sent = False

        def inject(pid, sig):
            nonlocal sent
            if not sent:
                sent = True
                signal.raise_signal(signal.SIGTERM)
            return killpg(pid, sig)

        reports = {}
        with patch.object(os, "killpg", inject), \
                patch.object(gates.db, "audit_owner", side_effect=lambda _, pid, row: audited.append(pid)), \
                self.assertRaises(SystemExit) as caught:
            gates.supervise_pair(commands, self.work, lambda *args: None, reports=reports)
        self.assertEqual(caught.exception.code, 143)
        self.assertEqual(audited, [reports[name]["pid"] for name in commands])
        for pid in audited:
            self.gone(pid)

    def test_term_during_reap_records_gone_and_preserves_primary(self):
        def interrupt(*args):
            signal.raise_signal(signal.SIGTERM)

        with patch.object(gates.db, "stop_groups", interrupt), patch.object(gates.db, "event") as record, \
                self.assertRaisesRegex(RuntimeError, "primary"):
            try:
                raise RuntimeError("primary")
            finally:
                gates.db.reap_registered([Mock(pid=42)])
        record.assert_called_once_with("gone", 42)

    def test_shard_termination_is_broadcast_before_waiting(self):
        children = [Mock(pid=os.getpgrp()+100+i) for i in range(4)]
        for proc in children:
            proc.poll.return_value = 0
        signals = []
        killed = set()

        def send(pid, sig):
            if sig:
                signals.append((pid, sig))
            if sig == signal.SIGKILL:
                killed.add(pid)
            if not sig and pid in killed:
                raise ProcessLookupError

        with patch.object(os, "killpg", side_effect=send), patch.object(time, "sleep") as pause:
            dbpt_runtime.stop_groups(children, 0, 0)
        self.assertEqual(signals, [(proc.pid, sig) for sig in (signal.SIGTERM, signal.SIGKILL) for proc in children])
        pause.assert_not_called()

    def test_interrupt_between_launch_and_registration(self):
        launch = subprocess.Popen
        started = []

        def interrupt(*args, **kwargs):
            proc = launch(*args, **kwargs)
            started.append(proc)
            signal.raise_signal(signal.SIGTERM)
            return proc

        with patch.object(subprocess, "Popen", side_effect=interrupt), self.assertRaises(SystemExit) as caught:
            runner.wait_backend(command=[sys.executable, "-B", "-c", "import time;time.sleep(20)"],
                                env=os.environ.copy())
        self.assertEqual(caught.exception.code, 143)
        self.gone(started[0].pid)

    def test_independent_owner_receipts_reject_residual_and_missing_evidence(self):
        run, cid, volume = "a"*32, "b"*64, "c"*64
        events = (f"begin 42\nintent pg {run}\ncreated pg {run} {cid}\nvolume pg {run} {volume}\n"
                  f"removed pg {run} {cid}\nend 42\n")
        for source, ps, volumes, clean in ((events, "", "", True), (events, cid, "", False),
                                           (events, "", volume, False), (events[:-7], "", "", False),
                                           (events[:-1], "", "", False)):
            row = {}
            with patch.object(gates.db, "docker", side_effect=[ps, volumes]):
                gates.db.audit_owner(io.BytesIO(source.encode()), 42, row)
            self.assertIs(row["clean"], clean)
            self.assertEqual(row["services"][0]["id"], cid)

    def test_denied_group_cleanup_still_checks_container_and_volume(self):
        run, cid, volume = "a"*32, "b"*64, "c"*64
        events = (f"begin 42\ngroup 43\ngroup 44\ngone 44\nintent pg {run}\ncreated pg {run} {cid}\n"
                  f"volume pg {run} {volume}\nremoved pg {run} {cid}\nend 42\n")
        row = {}
        with patch.object(gates.db, "stop_groups", side_effect=PermissionError), \
                patch.object(os, "killpg", side_effect=PermissionError), \
                patch.object(gates.db, "docker", side_effect=["", ""]):
            gates.db.audit_owner(io.BytesIO(events.encode()), 42, row)
        self.assertFalse(row["clean"])
        self.assertTrue(row["services"][0]["absent"])
        self.assertEqual(row["orphanError"], "PermissionError")
        self.assertEqual(row["probeErrors"], {"44": "PermissionError"})

    def test_shared_grace_never_hides_primary(self):
        owners = {name: (Mock(pid=i), None) for i, name in enumerate(("chrome", "drill"), 100)}
        for proc, _ in owners.values():
            proc.poll.return_value = None
            proc.wait.side_effect = subprocess.TimeoutExpired("owner", 60)
        with patch.object(gates.db, "stop_groups"), patch.object(gates.db, "audit_owner"), \
                patch.object(gates.time, "monotonic", side_effect=[10, 11, 71]), \
                self.assertRaisesRegex(RuntimeError, "first failure"):
            try:
                raise RuntimeError("first failure")
            finally:
                gates.finish_owners(owners, {name: {} for name in owners})
        for (proc, _), timeout in zip(owners.values(), (59, 0)):
            proc.terminate.assert_called_once()
            proc.wait.assert_called_once_with(timeout=timeout)

    def test_hanging_stage_after_peer_passed(self):
        done = []
        reports = {}
        commands = {"frontend": [sys.executable, "-c", "pass"],
                    "slice1": [sys.executable, "-c", "import signal,time; "
                               "signal.signal(signal.SIGTERM,signal.SIG_IGN); time.sleep(20)"]}
        with patch.dict(gates.STAGE_TIMEOUT, slice1=.6), self.assertRaises(subprocess.TimeoutExpired) as caught:
            gates.supervise_pair(commands, self.work, lambda *args: done.append(args[0]), reports=reports, grace=.15)
        self.assertEqual(caught.exception.cmd, "slice1")
        self.assertEqual(done, ["frontend"])
        self.assertTrue(reports["slice1"]["timedOut"])
        for report in reports.values():
            self.gone(report["pid"])

    def test_nested_launcher_shares_only_the_private_receipt_channel(self):
        code = """
from scripts import dbpt_runtime as db
import os, subprocess, sys
with db.resource_owner():
    assert 'DBPT_OWNER_FD' not in os.environ
    env = os.environ.copy()
    fds = db.inherit_owner(env)
    script = 'from scripts import dbpt_runtime as db; import os\\nwith db.resource_owner(): assert "DBPT_OWNER_FD" not in os.environ'
    child = subprocess.Popen(['bash', '-c', 'exec "$@"', 'launch', sys.executable, '-B', '-c', script],
                             start_new_session=True, pass_fds=fds, env=env)
    db.event('group', child.pid)
    try:
        assert child.wait(timeout=5) == 0
    finally:
        db.reap_registered([child])
"""
        summary = {}
        gates.supervised(summary, None, {"slice3a": [sys.executable, "-B", "-c", code]}, self.work,
                         lambda _, status, elapsed: self.assertEqual(status, 0))
        row = summary["cleanup"]["slice3a"]
        self.assertTrue(row["clean"])
        self.assertEqual(len(row["groups"]), 1)
        self.gone(row["groups"][0])

    def test_lost_owner_recovers_separate_descendant(self):
        code = """
from scripts import dbpt_runtime as db
import os, signal, subprocess, sys
signal.signal(signal.SIGTERM, signal.default_int_handler)
with db.resource_owner():
    with db.deferred_signals():
        child = subprocess.Popen([sys.executable, "-c", "import signal,time; "
            "signal.signal(signal.SIGTERM, signal.SIG_IGN); print('ready',flush=True); time.sleep(20)"],
            stdout=subprocess.PIPE, start_new_session=True)
        db.event("group", child.pid)
        if "FIXTURE_FD" in os.environ:
            db.write_record(int(os.environ["FIXTURE_FD"]), "group", child.pid)
    child.stdout.readline()
    os._exit(7)
"""
        launch = subprocess.Popen

        def register(*args, **kwargs):
            kwargs["env"].pop("FIXTURE_FD", None)
            if hasattr(tests, "group_fd"):
                kwargs["pass_fds"] += (tests.group_fd,)
                kwargs["env"]["FIXTURE_FD"] = str(tests.group_fd)
            return launch(*args, **kwargs)

        reports = {}
        try:
            with patch.object(subprocess, "Popen", register), self.assertRaisesRegex(RuntimeError, "original"):
                gates.supervise_pair({"chrome": [sys.executable, "-B", "-c", code]}, self.work,
                                     Mock(side_effect=RuntimeError("original")), reports=reports, grace=.5)
        finally:
            with gates.deferred_signals():
                for pid in reports.get("chrome", {}).get("groups", []):
                    self.gone(pid)
                    gates.db.event("gone", pid)
        row = reports["chrome"]
        self.assertFalse(row["clean"])
        self.assertEqual(len(row["groups"]), 1)
        self.gone(row["groups"][0])

    def test_cancelled_service_failure_invalidates_prior_prefix(self):
        marker = self.work / "ready"
        code = """
from scripts import dbpt_runtime as db
import signal, sys, time, pathlib
signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
with db.resource_owner():
    db.event("intent", "pg", "a"*32)
    db.event("created", "pg", "a"*32, "b"*64)
    db.event("volume", "pg", "a"*32, "c"*64)
    pathlib.Path(sys.argv[1]).touch()
    time.sleep(20)
"""
        fail = ("import pathlib,sys,time\nwhile not pathlib.Path(sys.argv[1]).exists(): time.sleep(.01)\n"
                "raise SystemExit(7)")
        commands = {stage: [sys.executable, "-B", "-c", script, str(marker)]
                    for stage, script in (("drill", fail), ("chrome", code))}
        prefix = self.prefix()
        summary = dict(sha=self.sha, seconds={})
        with patch.object(gates, "peer_commands", return_value=commands), \
                patch.object(gates.db, "docker", side_effect=["b"*64, "c"*64]), \
                self.assertRaisesRegex(RuntimeError, "Backend command failed"):
            gates.pair(summary, self.work, prefix, "chrome", "drill")
        row = summary["cleanup"]["chrome"]
        self.assertEqual(row["services"][0]["volume"], "c"*64)
        self.assertFalse(row["clean"])
        self.assertFalse(summary["cleanup"]["drill"]["clean"])
        prefix.save()
        self.assertFalse(prefix.path.exists())
        self.assertFalse(prefix.done)

    def test_drill_pass_chrome_fail_caches_only_old_prefix(self):
        prefix = self.prefix()
        summary = dict(sha=self.sha, seconds={})

        def finish(commands, work, verify, *, reports):
            reports.update({stage: dict(clean=True) for stage in commands})
            (work / "chrome.log").write_text(json.dumps(dict(sha=self.sha, failure={"stage": "chrome"})))
            verify("drill", 0, .2)
            verify("chrome", 1, .3)

        with patch.object(gates, "supervise_pair", side_effect=finish), \
                patch.object(gates, "verify_backend", side_effect=lambda s, *_: s.update(drill=[{}])), \
                self.assertRaisesRegex(RuntimeError, "UI stage failed"):
            gates.pair(summary, self.work, prefix, "chrome", "drill")
        self.assertTrue(summary["drill"])
        prefix.save()
        resumed = gates.gate_receipts.Prefix(self.work, prefix.current_binding, True)
        self.assertEqual(resumed.pending, ["frontend", "slice1", "slice3a"])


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
        self.tools = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        for name in ("java", "node"):
            self.tool(self.tools / name, "21.0.1")
        self.enterContext(patch.dict(os.environ, PATH=str(self.tools) + os.pathsep + os.environ["PATH"]))

    def tool(self, path, version):
        path.write_text("#!/bin/sh\necho " + version + "\n")
        path.chmod(0o700)

    def create(self):
        prefix = gates.gate_receipts.Prefix(self.root, lambda: self.identity, False)
        prefix.passed_pair(dict(sha=self.identity["head"], dist="f"*64, slice1=[dict(service="pg")]))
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

    def test_node_and_java_patch_or_path_change_invalidates_receipt(self):
        git = self.repository()
        head = git("rev-parse", "HEAD")

        def bind():
            return gates.gate_receipts.binding(self.root, head, head, {})

        for name in ("node", "java"):
            for change in ("version", "path"):
                with self.subTest(name=name, change=change), patch.dict(os.environ):
                    self.identity = bind()
                    self.create()
                    prefix = gates.gate_receipts.Prefix(self.root, bind, True)
                    if change == "version":
                        self.tool(self.tools / name, "21.0.2")
                    else:
                        alt = self.tools / "alternate"
                        alt.mkdir(exist_ok=True)
                        self.tool(alt / name, "21.0.1")
                        os.environ["PATH"] = str(alt) + os.pathsep + os.environ["PATH"]
                    with self.assertRaisesRegex(RuntimeError, "Gate inputs changed"):
                        prefix.verify_inputs()
                    self.assertFalse(prefix.pending)
                    self.create()
                    self.assertFalse(gates.gate_receipts.Prefix(self.root, bind, True).pending)
                    self.tool(self.tools / name, "21.0.1")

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

        def complete_slice(commands, work, verify, *, reports):
            reports.update({name: dict(clean=True) for name in commands})
            (work / "slice1.log").touch()
            verify("slice1", 0, 1.0)

        summary = dict(sha=head, seconds={})
        with patch.dict(os.environ, env, clear=True), patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", side_effect=output), patch.object(gates, "verify_dist"), \
                patch.object(gates, "preflight", side_effect=lambda s: s.update(versions={})), \
                patch.object(gates, "frontend", side_effect=lambda s, _: s.update(dist="a"*64)), \
                patch.object(gates, "supervise_pair", side_effect=complete_slice) as child, \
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

        def backend(summary, work, selection, prefix, stages):
            self.assertEqual(stages, ["slice3a"])
            self.assertEqual(prefix.done, ["frontend", "slice1"])
            if not summary.get("resumed"):
                raise RuntimeError("slice3a failed")
            self.assertFalse(prefix.skip("slice3a", summary))
            summary["slice3a"] = [dict(service="pg")]
            prefix.passed("slice3a", summary)

        def complete(commands, work, verify, *, reports):
            reports.update({name: dict(clean=True) for name in commands})
            ui, database = commands
            data = dict(ok=True, sha=self.identity["head"], seconds={})
            if ui == "frontend":
                data.update(dist="a"*64, node={}, pythonTests=150, static={})
            else:
                data.update(chrome={}, chromeResources=[], processesReaped=True, javaPid=1, nodePid=2)
            (work / (ui + ".log")).write_text(json.dumps(data))
            (work / (database + ".log")).write_text('{"ok":true,"restoreSeconds":1,"tables":21}\n'*2 +
                                                   '{"ok":true}\n'*2)
            verify(database, 0, .5)
            verify(ui, 0, 1)

        with patch.dict(os.environ, {"PATH": ""}, clear=True), patch.object(gates, "ROOT", self.root), \
                patch.object(gates, "output", return_value=str(self.root)), patch.object(gates, "checkout"), \
                patch.object(gates, "preflight", side_effect=lambda s: s.update(versions={})), \
                patch.object(gates.gate_receipts, "binding", return_value=self.identity), \
                patch.object(gates, "verify_dist"), patch.object(gates, "backend", side_effect=backend), \
                patch.object(gates, "build", side_effect=frontend), \
                patch.object(gates, "receipts", return_value=[dict(service="pg")]), \
                patch.object(gates, "supervise_pair", side_effect=complete) as pairs:
            with self.assertRaisesRegex(RuntimeError, "slice3a failed"):
                gates.run(gates.arguments(["all"]), dict(sha="a"*40, seconds={}))
            summary = dict(sha="a"*40, seconds={})
            gates.run(gates.arguments(["all", "--resume"]), summary)
            self.assertEqual([list(call.args[0]) for call in pairs.call_args_list],
                             [["frontend", "slice1"], ["chrome", "drill"]])
            self.assertEqual(summary["resumed"], ["frontend", "slice1"])
            self.assertFalse((self.root / "bld-gates/prefix.json").exists())

    def test_legacy_half_prefix_is_consumed_without_reuse(self):
        path = self.create()
        record = json.loads(path.read_text())
        record["payload"]["cleanPass"] = ["frontend"]
        prefix = gates.gate_receipts.Prefix(self.root, lambda: self.identity, False)
        record["signature"] = prefix.sign(record["payload"])
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
            json.dump(record, out)
        resumed = gates.gate_receipts.Prefix(self.root, lambda: self.identity, True)
        self.assertFalse(resumed.skip("frontend", {}))
        self.assertFalse(path.exists())

    def test_partial_pair_never_published(self):
        prefix = gates.gate_receipts.Prefix(self.root, lambda: self.identity, False)
        for summary in ({"dist": "f"*64}, {"slice1": [{}]}, {"dist": "f"*64, "slice1": [{}], "failure": {}}):
            with self.assertRaisesRegex(RuntimeError, "Incomplete opening"):
                prefix.passed_pair(dict(sha=self.identity["head"], **summary))
            prefix.save()
            self.assertEqual(prefix.done, [])
            self.assertFalse(prefix.path.exists())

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

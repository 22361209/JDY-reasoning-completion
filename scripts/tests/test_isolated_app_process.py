"""A207 application ownership tests; all process launches and signals are fake."""
import copy
from contextlib import redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import shutil
import signal
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "isolated-app-process.py"
SPEC = importlib.util.spec_from_file_location("isolated_app_process", SCRIPT)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)
RUN_ID = "a" * 32


class FakeInput:
    def __init__(self, owner, pid):
        self.owner, self.pid = owner, pid
        self.closed = False

    def write(self, value):
        assert value == b"launch\n"
        state = json.loads(self.owner.marker.read_text())
        record = next(item for item in state["applications"].values() if item["identity"]["pid"] == self.pid)
        assert record["identity"] == self.owner.identity(self.pid)
        assert state["checksum"] == module.digest(state)
        self.owner.launched.append(self.pid)

    def flush(self):
        pass

    def close(self):
        self.closed = True


class FakeProcesses:
    def __init__(self, marker):
        self.marker = marker
        self.identities = {}
        self.groups = {}
        self.ports = {8080: set(), 5173: set()}
        self.signals = []
        self.launched = []
        self.inputs = []
        self.count = 1000
        self.term_stops = True
        self.kill_stops = True
        self.fail_spawn = False
        self.inspection_error = False
        self.time = 0

    def identity(self, pid):
        if self.inspection_error:
            raise module.Refused("inspection failed")
        return copy.deepcopy(self.identities.get(pid))

    def members(self, pgid):
        return sorted(self.groups.get(pgid, set()))

    def listeners(self, port):
        return set(self.ports[port])

    def spawn(self, role, nonce, root, environment, log):
        assert self.marker.exists(), "marker must precede process creation"
        state = json.loads(self.marker.read_text())
        assert state["applications"][role]["identity"] is None
        if self.fail_spawn:
            raise OSError("fake interrupted spawn")
        self.count += 10
        pid = self.count
        self.identities[pid] = {"pid": pid, "pgid": pid, "startedAt": "Sat Oct  3 11:22:33 2026",
                                "cwd": str(root / role), "command": f"python3 {module.SCRIPT} _supervise {role} {nonce}"}
        self.groups[pid] = {pid, pid + 1, pid + 2}  # supervisor, launcher, startup grandchild
        handle = type("FakeChild", (), {})()
        handle.pid, handle.stdin = pid, FakeInput(self, pid)
        self.inputs.append(handle.stdin)
        return handle

    def signal_group(self, pgid, sig):
        self.signals.append((pgid, sig))
        if (sig == signal.SIGTERM and self.term_stops) or (sig == signal.SIGKILL and self.kill_stops):
            members = self.groups.pop(pgid, set())
            for pid in members:
                self.identities.pop(pid, None)
            for values in self.ports.values():
                values.difference_update(members)

    def sleep(self, duration):
        self.time += duration


class ApplicationProcessTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        for name in ("backend", "frontend", "verification/a207", "verification/logs"):
            (self.root / name).mkdir(parents=True, exist_ok=True)
        self.path = self.root / "verification/a207/application-state.json"
        self.processes = FakeProcesses(self.path)
        self.app = module.Applications(self.root, self.processes, lambda: self.processes.time, self.processes.sleep)

    def start(self, role="backend"):
        return self.app.start(role, RUN_ID, {"FAKE": "test-only"})

    def test_unbound_startup_chain_is_registered_before_exec_and_stopped(self):
        result = self.start()
        self.assertEqual(self.processes.launched, [result["pid"]])
        self.assertTrue(self.processes.inputs[0].closed)
        self.assertFalse(self.processes.listeners(8080))
        self.app.stop(RUN_ID)
        self.assertEqual(self.processes.signals, [(result["pgid"], signal.SIGTERM)])
        self.assertFalse(self.processes.members(result["pgid"]))
        self.assertFalse(self.path.exists())

    def test_interrupted_spawn_retains_marker_and_never_signals_unknown_group(self):
        self.processes.fail_spawn = True
        with self.assertRaises(OSError):
            self.start()
        self.assertTrue(self.path.exists())
        self.assertFalse(self.processes.launched)
        with self.assertRaisesRegex(module.Refused, "unconfirmed ownership"):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_failed_identity_persistence_never_releases_child(self):
        original_save = self.app.save
        calls = 0

        def save():
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError("disk failure")
            original_save()

        with patch.object(self.app, "save", side_effect=save):
            with self.assertRaises(OSError):
                self.start()
        self.assertTrue(self.path.exists())
        self.assertFalse(self.processes.launched)
        self.assertTrue(self.processes.inputs[0].closed)

    def test_pid_reuse_fails_before_any_signal(self):
        result = self.start()
        self.processes.identities[result["pid"]]["startedAt"] = "different process start"
        with self.assertRaisesRegex(module.Refused, "identity changed"):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_other_working_directory_fails_closed(self):
        result = self.start()
        self.processes.identities[result["pid"]]["cwd"] = "/another/workspace"
        with self.assertRaises(module.Refused):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_all_roles_checked_before_signaling(self):
        self.start()
        frontend = self.start("frontend")
        self.processes.identities[frontend["pid"]]["startedAt"] = "reused"
        with self.assertRaises(module.Refused):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)

    def test_unknown_listener_refused_before_killing_owned_startup(self):
        self.start()
        self.processes.ports[5173] = {9999}
        with self.assertRaisesRegex(module.Refused, "Unregistered listener"):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_term_timeout_escalates_only_verified_group_then_removes_marker(self):
        result = self.start()
        self.processes.term_stops = False
        self.app.stop(RUN_ID, term_timeout=0.2, kill_timeout=0.2)
        self.assertEqual(self.processes.signals, [(result["pgid"], signal.SIGTERM), (result["pgid"], signal.SIGKILL)])
        self.assertFalse(self.path.exists())

    def test_graceful_only_retains_marker_without_force_when_term_times_out(self):
        result = self.start()
        self.processes.term_stops = False
        with self.assertRaisesRegex(module.Refused, "without forced termination"):
            self.app.stop(RUN_ID, term_timeout=0.2, graceful_only=True)
        self.assertEqual(self.processes.signals, [(result["pgid"], signal.SIGTERM)])
        self.assertTrue(self.path.exists())
        self.assertEqual(json.loads(self.path.read_text())["phase"], "stopping")

    def test_failed_shutdown_retains_stopping_marker(self):
        self.start()
        self.processes.term_stops = self.processes.kill_stops = False
        with self.assertRaisesRegex(module.Refused, "did not stop"):
            self.app.stop(RUN_ID, term_timeout=0.2, kill_timeout=0.2)
        self.assertTrue(self.path.exists())
        self.assertEqual(json.loads(self.path.read_text())["phase"], "stopping")

    def test_dead_supervisor_with_live_grandchildren_retains_marker(self):
        result = self.start()
        self.processes.identities.pop(result["pid"])
        self.processes.groups[result["pid"]].remove(result["pid"])
        with self.assertRaisesRegex(module.Refused, "identity changed"):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_already_exited_group_can_be_cleared_without_signaling(self):
        result = self.start()
        self.processes.identities.clear()
        self.processes.groups.clear()
        self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertFalse(self.path.exists())

    def test_other_run_cannot_clear_or_signal_application_marker(self):
        self.start()
        with self.assertRaisesRegex(module.Refused, "ownership mismatch"):
            self.app.stop("b" * 32)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_duplicate_start_is_rejected(self):
        self.start()
        with self.assertRaisesRegex(module.Refused, "before restarting"):
            self.start()
        self.assertEqual(len(self.processes.launched), 1)

    def test_malformed_marker_is_not_deleted(self):
        self.start()
        self.path.write_text("{}")
        with self.assertRaises(module.Refused):
            self.app.stop(RUN_ID)
        self.assertFalse(self.processes.signals)
        self.assertTrue(self.path.exists())

    def test_symlink_marker_is_rejected(self):
        other = self.root / "other.json"
        other.write_text("{}")
        self.path.symlink_to(other)
        with self.assertRaisesRegex(module.Refused, "Unsafe"):
            self.app.stop(RUN_ID)
        self.assertTrue(self.path.is_symlink())
        self.assertEqual(other.read_text(), "{}")

    def test_readiness_requires_listener_in_registered_group_and_workspace(self):
        result = self.start()
        with self.assertRaisesRegex(module.Refused, "not listening"):
            self.app.verify("backend", RUN_ID)
        pid = result["pid"] + 2
        self.processes.ports[8080] = {pid}
        self.processes.identities[pid] = {"pid": pid, "pgid": result["pgid"], "cwd": str(self.root / "backend")}
        self.assertEqual(self.app.verify("backend", RUN_ID)["phase"], "ready")

    def test_unregistered_port_prevents_even_first_marker_and_spawn(self):
        self.processes.ports[8080] = {99}
        with self.assertRaises(module.Refused):
            self.start()
        self.assertFalse(self.path.exists())
        self.assertFalse(self.processes.launched)

    def test_poison_environment_is_removed_and_connections_are_fixed(self):
        source = {"HOME": "/home/test", "PATH": "/usr/bin:/bin", "JAVA_HOME": "/jdk",
                  "BLD_DEV_BUILD_FINGERPRINT": "c" * 64, "BLD_DB_URL": "poison",
                  "SPRING_DATASOURCE_URL": "poison", "SPRING_APPLICATION_JSON": "poison",
                  "JAVA_TOOL_OPTIONS": "poison", "JDK_JAVA_OPTIONS": "poison", "MAVEN_OPTS": "poison",
                  "NODE_OPTIONS": "poison", "BASH_ENV": "poison", "SPRING_DATA_REDIS_URL": "poison"}
        with self.assertRaises(module.Refused):
            module.clean_environment(source)
        source["BLD_DB_PASSWORD"] = "memory-only-test"
        self.assertNotIn("BLD_DB_PASSWORD", module.clean_environment(source, "frontend"))
        environment = module.clean_environment(source)
        self.assertEqual(environment["SPRING_DATASOURCE_PASSWORD"], source["BLD_DB_PASSWORD"])
        self.assertNotIn("poison", environment.values())
        self.assertEqual(environment["SPRING_DATASOURCE_URL"], "jdbc:postgresql://127.0.0.1:5432/erp_platform")
        self.assertEqual(environment["SPRING_DATA_REDIS_HOST"], "127.0.0.1")
        self.assertEqual(environment["BLD_API_BASE"], "http://127.0.0.1:8080")
        self.assertEqual(environment["MAVEN_SKIP_RC"], "true")
        for key in ("SPRING_APPLICATION_JSON", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "MAVEN_OPTS",
                    "NODE_OPTIONS", "BASH_ENV", "SPRING_DATA_REDIS_URL"):
            self.assertNotIn(key, environment)

    def test_macos_identity_preserves_chinese_paths_and_full_command(self):
        cwd = "/Users/test/Projects/JDY 推理补完/backend"
        command = "/usr/local/bin/python3 /Users/test/Projects/JDY 推理补完/scripts/isolated-app-process.py _supervise backend " + "f" * 32
        outputs = ["1000 Ss Sat Oct  3 02:09:50 2026\n", "p1000\nfcwd\nn" + cwd + "\n", command + "\n"]
        completed = [type("Result", (), {"returncode": 0, "stdout": output}) for output in outputs]
        with patch.object(module.subprocess, "run", side_effect=completed) as run:
            identity = module.Processes().identity(1000)
        self.assertEqual(identity["cwd"], cwd)
        self.assertEqual(identity["command"], command)
        self.assertEqual(identity["startedAt"], "Sat Oct  3 02:09:50 2026")
        for call in run.call_args_list:
            self.assertEqual(call.kwargs["env"]["LC_ALL"], "en_US.UTF-8")
        self.assertIn("-ww", run.call_args_list[-1].args[0])

    def runtime_fixture(self):
        scripts = self.root / "scripts"
        scripts.mkdir(exist_ok=True)
        source = SCRIPT.parent / "erp-isolated-runtime.py"
        shutil.copyfile(source, scripts / source.name)
        specification = importlib.util.spec_from_file_location("runtime_fixture", source)
        runtime_module = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(runtime_module)
        state = {"version": 1, "workspace": str(self.root), "runId": RUN_ID, "phase": "ready", "pending": None,
                 "originals": {role: None for role in ("postgres", "redis")},
                 "containers": {role: {"name": f"jdy-erp-{role}", "id": None} for role in ("postgres", "redis")},
                 "volumes": {role: {"name": f"jdy-a207-{RUN_ID}-{role}"} for role in ("postgres", "redis")},
                 "network": {"name": f"jdy-a207-{RUN_ID}", "id": None}}
        state["checksum"] = runtime_module.checksum(state)
        path = self.root / "verification/a207/isolated-runtime-state.json"
        path.write_text(json.dumps(state))
        path.chmod(0o600)
        return path, runtime_module

    def test_static_runtime_state_reuses_checksum_and_workspace_validation(self):
        path, runtime_module = self.runtime_fixture()
        self.assertEqual(module.trusted_runtime_run_id(self.root), RUN_ID)
        state = json.loads(path.read_text())
        state["workspace"] = "/another/workspace"
        state["checksum"] = runtime_module.checksum(state)
        path.write_text(json.dumps(state))
        with self.assertRaisesRegex(module.Refused, "not trusted"):
            module.trusted_runtime_run_id(self.root)
        state["workspace"] = str(self.root)
        path.write_text(json.dumps(state))  # Deliberately leave the old checksum.
        with self.assertRaisesRegex(module.Refused, "not trusted"):
            module.trusted_runtime_run_id(self.root)

    def test_cli_stop_works_without_any_docker_health_request(self):
        self.runtime_fixture()
        self.start()
        with patch.object(module, "ROOT", self.root), patch.object(module, "Applications", return_value=self.app), \
                patch.object(module.sys, "argv", [str(SCRIPT), "stop"]), \
                patch.object(module.subprocess, "run", side_effect=AssertionError("Docker/health subprocess must not run")), \
                redirect_stdout(io.StringIO()) as output:
            module.main()
        self.assertEqual(json.loads(output.getvalue())["phase"], "stopped")
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main()

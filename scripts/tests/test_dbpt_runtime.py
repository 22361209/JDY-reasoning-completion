import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import signal
import unittest
from unittest.mock import Mock, patch

from scripts import dbpt_runtime as runtime, tests


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        self.run = "a" * 32
        self.cid = "b" * 64
        self.volume = "c" * 64
        self.info = {
            "Id": self.cid,
            "State": {"Running": True},
            "Config": {"Image": runtime.service_spec("pg")[0], "Labels": {runtime.LABEL: self.run}},
            "HostConfig": {"Memory": 768 * 1024**2},
            "Mounts": [{"Type": "volume", "Destination": "/var/lib/postgresql/data",
                        "RW": True, "Name": self.volume}],
            "NetworkSettings": {"Ports": {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": "52001"}]}},
        }
        self.removed = []

    def docker(self, *args, **kwargs):
        if args[0] == "create":
            self.assertIn("127.0.0.1:0:5432", args)
            return self.cid
        if args[0] == "inspect":
            return json.dumps([self.info])
        if args[0] == "rm":
            self.removed.append(args)
        return ""

    def test_pinned_services(self):
        for kind, memory in (("pg", 768), ("redis", 128)):
            image, _, limit, _ = runtime.service_spec(kind)
            self.assertRegex(image, r"@sha256:[a-f0-9]{64}$")
            self.assertEqual(limit, memory)
            with self.subTest(kind=kind), patch.object(runtime, "docker", side_effect=RuntimeError("stop at create")) as docker:
                with self.assertRaisesRegex(RuntimeError, "^stop at create$"):
                    with runtime.service(kind, self.run, "fixture"):
                        self.fail("Unexpected service")
                docker.assert_called_once()
                args = docker.call_args.args
                self.assertEqual(args[0], "create")
                options = args[1:args.index(image)]
                self.assertEqual(options[options.index("--memory") + 1], f"{memory}m")
                self.assertEqual([arg for arg in options if arg.startswith("--shm-size")],
                                 ["--shm-size=256m"] if kind == "pg" else [])

    def test_schema_before_create(self):
        changes = [("extra", 1), ("pg.extra", 1), ("expected.cases", True), ("limitsMiB.jvm", 1.0),
                   ("pg.image", "postgres:16"), ("redis.image", runtime.runtime()["pg"]["image"]),
                   ("pg.memoryMiB", True), ("redis.memoryMiB", 129), ("pg.memoryMiB", 769),
                   ("postgres.extra", "on"), ("postgres.max_connections", 200), ("node", 26),
                   ("platforms", ["linux/amd64"]), ("platforms", ["linux/amd64"]*2),
                   ("platforms", runtime.runtime()["platforms"] + ["linux/arm64"])]
        changes += [("postgres."+key, "off") for key in ("fsync", "full_page_writes", "synchronous_commit")]
        for path, value in changes:
            data = runtime.runtime()
            parts = path.split(".")
            (data if len(parts) == 1 else data[parts[0]])[parts[-1]] = value
            with self.subTest(path=path), patch.object(Path, "read_text", return_value=json.dumps(data)), \
                    patch.object(runtime, "docker") as docker:
                with self.assertRaisesRegex(RuntimeError, "Runtime"):
                    with runtime.service("redis", self.run):
                        self.fail("launched")
                docker.assert_not_called()

        def reject(case, raw, reason, kind="redis"):
            with self.subTest(case=case), patch.object(Path, "read_text", return_value=raw), \
                    patch.object(runtime, "docker") as docker:
                with self.assertRaisesRegex(RuntimeError, "^" + reason + "$"):
                    with runtime.service(kind, self.run, password=self.run):
                        self.fail("launched")
                docker.assert_not_called()

        valid = runtime.runtime()
        raw = json.dumps(valid)
        groups = {None: "Runtime keys", "vendors": "Runtime toolchain", "pg": "Runtime keys",
                  "redis": "Runtime keys", "postgres": "Runtime postgres",
                  "limitsMiB": "Runtime keys", "expected": "Runtime keys"}
        for group, reason in groups.items():
            obj = valid[group] if group else valid
            for key, value in obj.items():
                name = f"{group}.{key}" if group else key
                # Duplicate the raw member with the same value so last-key-wins would pass.
                member = json.dumps(key) + ": " + json.dumps(value)
                self.assertEqual(raw.count(member), 1, name)
                reject("duplicate " + name, raw.replace(member, member + ", " + member),
                       "Duplicate runtime key")
                data = json.loads(raw)
                target = data[group] if group else data
                del target[key]
                reject("missing " + name, json.dumps(data), reason)

        for kind in ("pg", "redis"):
            prefix, digest = valid[kind]["image"].rsplit(":", 1)
            for invalid in (digest[:-1], digest + "0", "g" + digest[1:], "A" + digest[1:]):
                data = json.loads(raw)
                data[kind]["image"] = prefix + ":" + invalid
                reject((kind, invalid), json.dumps(data), "Runtime image", kind)

        for unknown in ("linux/386", "darwin/arm64"):
            data = json.loads(raw)
            data["platforms"] = ["linux/amd64", unknown]
            reject(unknown, json.dumps(data), "Runtime platforms")

    def test_url(self):
        for host in ("127.0.0.1", "localhost"):
            runtime.check_url(f"jdbc:postgresql://{host}:52001/erp_platform", "erp_platform", "52001")
        for server in ("other:52001", "127.0.0.1:5432", "localhost:70000", "localhost:0",
                       "localhost:05432", "localhost:abcde", "localhost:52002",
                       "localhost:52001/other?", "localhost:52001@other:52001"):
            with self.subTest(server=server), self.assertRaises(RuntimeError):
                runtime.check_url("jdbc:postgresql://" + server + "/erp_platform", "erp_platform", "52001")
        for port in ("5432", "65536", "00001", "1234", "100000"):
            with self.assertRaises(RuntimeError):
                runtime.port_number(port)

    def test_drift_blocks_removal(self):
        with patch.object(runtime, "docker", self.docker):
            for cid, run, volume in [(self.cid[:32], self.run, self.volume),
                                     (self.cid, "d" * 32, self.volume), (self.cid, self.run, "e" * 64)]:
                with self.assertRaises(RuntimeError):
                    runtime.remove(cid, run, "pg", volume)
            self.info["Mounts"][0]["Type"] = "tmpfs"
            with self.assertRaises(RuntimeError):
                runtime.inspect_owned(self.cid, self.run, "pg")
            self.assertEqual(self.removed, [])

    def test_ports(self):
        ports = self.info["NetworkSettings"]["Ports"]["5432/tcp"]
        ports.append(ports[0])
        with self.assertRaises(RuntimeError):
            runtime.mapped_port(self.info, "pg")
        ports.pop()
        ports[0]["HostIp"] = "0.0.0.0"
        with self.assertRaises(RuntimeError):
            runtime.mapped_port(self.info, "pg")

    def test_mapping_publication(self):
        for ports in ({}, None, {"5432/tcp": None}):
            initial = dict(self.info, NetworkSettings={"Ports": ports})
            with patch.object(runtime, "inspect_owned", return_value=(self.info, self.volume)) as inspect, \
                    patch.object(runtime.time, "sleep"):
                self.assertEqual(runtime.wait_mapping(self.cid, self.run, "pg", self.volume, initial), "52001")
                inspect.assert_called_once_with(self.cid, self.run, "pg")

    def test_starting_zero_exit_is_transient(self):
        initial = dict(self.info, State={"Running": False, "ExitCode": 0})
        with patch.object(runtime, "inspect_owned", return_value=(self.info, self.volume)) as inspect, \
                patch.object(runtime.time, "sleep") as sleep:
            self.assertEqual(runtime.wait_mapping(self.cid, self.run, "pg", self.volume, initial), "52001")
            sleep.assert_called_once()
            inspect.assert_called_once()

    def test_terminal_state_immediate(self):
        for state in ({"Running": False, "ExitCode": 1}, {"Status": "exited"}, {"Status": "dead"}, {"Status": "removing"}, {"OOMKilled": True}):
            with patch.object(runtime.time, "sleep") as sleep, self.assertRaisesRegex(RuntimeError, "Docker mapping"):
                runtime.wait_mapping(self.cid, self.run, "pg", self.volume, dict(self.info, State=state))
            sleep.assert_not_called()

    def test_mapping_timeout_redacted(self):
        self.info["Config"]["Env"] = ["PASSWORD=forbidden-value"]
        self.info["State"]["Error"] = "forbidden-value"
        for ports in ({"5432/tcp": 42}, {"5432/tcp": [{"HostIp": "0.0.0.0", "HostPort": "52001"}]},
                      {**self.info["NetworkSettings"]["Ports"], "80/tcp": None}):
            info = dict(self.info, NetworkSettings={"Ports": ports})
            with patch.object(runtime, "inspect_owned", return_value=(info, self.volume)), \
                    patch.object(runtime.time, "monotonic", side_effect=[0, .1, 5]), \
                    patch.object(runtime.time, "sleep") as sleep, self.assertRaisesRegex(RuntimeError, "Ports") as caught:
                runtime.wait_mapping(self.cid, self.run, "pg", self.volume, info)
            sleep.assert_called_once()
            self.assertNotRegex(str(caught.exception), "Config|Env|PASSWORD|forbidden-value")

    def test_null_network_and_volume_drift(self):
        info = dict(self.info, NetworkSettings=None)
        with patch.object(runtime.time, "sleep"), patch.object(runtime, "inspect_owned",
                return_value=(self.info, "f" * 64)), self.assertRaisesRegex(RuntimeError, "Volume drift at startup"):
            runtime.wait_mapping(self.cid, self.run, "pg", self.volume, info)

    def test_mapping_failure_removes_owned_volume(self):
        self.info["State"] = {"Status": "removing"}
        with patch.object(runtime, "docker", self.docker), self.assertRaisesRegex(RuntimeError, "Docker mapping"):
            with runtime.service("pg", self.run, "fixture"):
                self.fail("Invalid mapping started service")
        self.assertEqual(self.removed, [("rm", "-fv", self.cid)])

    def test_conflict(self):
        env = dict(DBPT_RUN_ID=self.run, BLD_REDIS_HOST="127.0.0.1", BLD_REDIS_PORT="52001",
                   BLD_DB_URL="jdbc:postgresql://127.0.0.1:52001/erp_platform",
                   DBPT_OUTSOURCING_URL="jdbc:postgresql://127.0.0.1:52001/outsourcing_baseline")
        for prefix in ("DBPT_PG", "DBPT_REDIS"):
            env.update({prefix + "_ID": self.cid, prefix + "_VOLUME": self.volume,
                        prefix + "_PORT": "52001"})
        with patch.object(runtime, "inspect_owned", return_value=(self.info, self.volume)), \
                patch.object(runtime, "mapped_port", return_value="52001"), self.assertRaises(RuntimeError):
            runtime.verify_environment(env)

    def test_normal_and_signal_cleanup(self):
        with patch.object(runtime, "docker", self.docker), patch.object(runtime, "ready", return_value=True):
            for sig in (None, signal.SIGINT, signal.SIGTERM):
                self.removed.clear()
                try:
                    with runtime.service("pg", self.run, "fixture"):
                        if sig:
                            signal.raise_signal(sig)
                            self.fail("Signal was ignored")
                except SystemExit as error:
                    self.assertEqual(error.code, 128 + sig)
                self.assertEqual(self.removed, [("rm", "-fv", self.cid)])

    def test_log_failure_cleanup(self):
        for stage in ("Created", "Volume"):
            self.removed.clear()

            def log(label, *args, **kwargs):
                if label == stage:
                    raise BrokenPipeError(stage)

            with self.subTest(stage=stage), patch.object(runtime, "docker", self.docker), \
                    patch("builtins.print", side_effect=log), self.assertRaisesRegex(BrokenPipeError, stage):
                with runtime.service("pg", self.run, "fixture"):
                    self.fail("Unexpected service")
            self.assertEqual(self.removed, [("rm", "-fv", self.cid)])

    def test_clean_options(self):
        names = ("SPRING_DATA_REDIS_PORT", "SPRING_APPLICATION_JSON", "MAVEN_CUSTOM", "MVNW_REPOURL",
                 "BLD_SECURITY_PASSWORD_RESET_REDIS_HOST", "JDY_SECURITY_PASSWORD_RESET_REDIS_HOST", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS",
                 "_JAVA_OPTIONS", "MAVEN_SKIP_RC")
        with patch.dict(runtime.os.environ, {**dict.fromkeys(names, "6379"), "DBPT_RUN_ID": self.run},
                        clear=True):
            runtime.clean_options()
            self.assertEqual(dict(runtime.os.environ), {"DBPT_RUN_ID": self.run, "MAVEN_SKIP_RC": "true"})

    def test_persistent_broken_pipe_preserves_primary(self):
        with patch.object(runtime, "docker", side_effect=self.docker) as docker, \
                patch.object(runtime, "ready", return_value=True):
            with self.assertRaisesRegex(ValueError, "^original failure$"):
                with patch("builtins.print") as log:
                    with runtime.service("pg", self.run, "fixture"):
                        log.side_effect = BrokenPipeError("closed")
                        raise ValueError("original failure")
            log.assert_called_with("Removed", self.cid, self.volume, flush=True)
            self.assertEqual(self.removed, [("rm", "-fv", self.cid)])
            docker.assert_any_call("ps", "-a", "--no-trunc", "--format", "{{.ID}}")
            docker.assert_any_call("volume", "ls", "--format", "{{.Name}}")


class StopGroupTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = Path(runtime.__file__).with_name("verify-db-per-tenant-slice3a.py")
        spec = importlib.util.spec_from_file_location("slice3a", path)
        cls.runner = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, dbpt_runtime=runtime):
            spec.loader.exec_module(cls.runner)

    def launch(self, script):
        fd = getattr(tests, "group_fd", None)

        def finish():
            with runtime.deferred_signals():
                self.runner.stop_group(child, .2, 1.0)
                runtime.write_record(fd, "gone", child.pid)

        with runtime.deferred_signals():
            child = subprocess.Popen([sys.executable, "-c", script], start_new_session=True,
                                     stdout=subprocess.PIPE, text=True)
            self.addCleanup(child.stdout.close)
            self.addCleanup(finish)
            runtime.write_record(fd, "group", child.pid)
        return child

    def stubborn(self):
        child = self.launch("""
import signal, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print("ready", flush=True)
time.sleep(30)
""")
        self.assertEqual(child.stdout.readline().strip(), "ready")
        return child

    def assert_gone(self, child):
        self.assertIsNotNone(child.poll())
        with self.assertRaises(ProcessLookupError):
            os.killpg(child.pid, 0)

    def test_nonzero_launcher_leaves_grandchild(self):
        child = self.launch("""
import subprocess, sys
subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
sys.exit(7)
""")
        self.assertEqual(child.wait(timeout=5), 7)
        os.killpg(child.pid, 0)
        with self.assertRaisesRegex(RuntimeError, r"^Backend verification failed \(7\)$"):
            self.runner.wait_backend(child)
        self.assert_gone(child)

    def test_term_escalation(self):
        child = self.stubborn()
        started = time.monotonic()
        self.runner.stop_group(child, .2, 1.0)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(child.returncode, -signal.SIGKILL)
        self.assert_gone(child)

    def test_deferred_signal(self):
        child = self.stubborn()
        sleep = time.sleep
        original = {sig: signal.getsignal(sig) for sig in (signal.SIGINT, signal.SIGTERM)}

        def interrupt(seconds):
            signal.raise_signal(signal.SIGINT)
            signal.raise_signal(signal.SIGTERM)
            sleep(seconds)

        with patch.object(self.runner.time, "sleep", interrupt), self.assertRaises(SystemExit) as raised:
            self.runner.stop_group(child, .2, 1.0)
        self.assertEqual(raised.exception.code, 128 + signal.SIGINT)
        self.assert_gone(child)
        for sig, handler in original.items():
            self.assertIs(signal.getsignal(sig), handler)

    def test_interrupted_wait_preserves_first_exit(self):
        child = self.stubborn()
        killpg = os.killpg

        def interrupt(pgid, sig):
            if sig == signal.SIGTERM:
                signal.raise_signal(signal.SIGINT)
            return killpg(pgid, sig)

        stop = self.runner.stop_group
        with patch.object(child, "wait", side_effect=SystemExit(143)), \
                patch.object(self.runner, "stop_group", lambda c: stop(c, .2, 1.0)), \
                patch.object(os, "killpg", interrupt), self.assertRaises(SystemExit) as raised:
            self.runner.wait_backend(child)
        self.assertEqual(raised.exception.code, 143)
        self.assert_gone(child)

    def test_invalid_group(self):
        for pid in (None, -1, 0, os.getpgrp()):
            with self.subTest(pid=pid), patch.object(os, "killpg") as send:
                with self.assertRaisesRegex(RuntimeError, f"^Unsafe DBPT pgid={pid}$"):
                    self.runner.stop_group(Mock(pid=pid))
                send.assert_not_called()

    def test_permission_timeout(self):
        child = Mock(pid=os.getpgrp() + 1)
        child.poll.return_value = None
        with patch.object(os, "killpg", side_effect=PermissionError) as send:
            with self.assertRaisesRegex(RuntimeError, f"pgid={child.pid} timed out .*SIGKILL"):
                self.runner.stop_group(child, 0, 0)
            self.assertEqual([c.args[1] for c in send.call_args_list if c.args[1]],
                             [signal.SIGTERM, signal.SIGKILL])

    def test_successful_launcher_fast_exit(self):
        child = self.launch("pass")
        self.assertEqual(child.wait(timeout=5), 0)
        with patch.object(os, "killpg", wraps=os.killpg) as send:
            self.runner.wait_backend(child)
            send.assert_called_once_with(child.pid, 0)
        self.assert_gone(child)

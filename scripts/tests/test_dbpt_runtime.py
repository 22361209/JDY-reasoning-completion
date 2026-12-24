import json
import signal
import unittest
from unittest.mock import patch

from scripts import dbpt_runtime as runtime


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        self.run = "a" * 32
        self.cid = "b" * 64
        self.volume = "c" * 64
        self.info = {
            "Id": self.cid,
            "State": {"Running": True},
            "Config": {"Image": "postgres:16", "Labels": {runtime.LABEL: self.run}},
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

    def test_conflict(self):
        env = dict(DBPT_RUN_ID=self.run, JDY_REDIS_HOST="127.0.0.1", JDY_REDIS_PORT="52001",
                   JDY_DB_URL="jdbc:postgresql://127.0.0.1:52001/erp_platform",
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
                 "JDY_SECURITY_PASSWORD_RESET_REDIS_HOST", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS",
                 "_JAVA_OPTIONS", "MAVEN_SKIP_RC")
        with patch.dict(runtime.os.environ, {**dict.fromkeys(names, "6379"), "DBPT_RUN_ID": self.run},
                        clear=True):
            runtime.clean_options()
            self.assertEqual(dict(runtime.os.environ), {"DBPT_RUN_ID": self.run, "MAVEN_SKIP_RC": "true"})

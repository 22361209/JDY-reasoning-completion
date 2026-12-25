"""Safety tests use an in-memory Docker engine; no real daemon or database is touched."""
import copy
import secrets
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "erp-isolated-runtime.py"
SPEC = importlib.util.spec_from_file_location("isolated_runtime", SCRIPT)
runtime_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime_module)


class FakeDocker:
    def __init__(self):
        self.data = {"container": {}, "volume": {}, "network": {}}
        self.calls = []
        self.counter = 100
        self.engine = {"daemonId": "d" * 32, "socket": [1, 2], "executable": [3, 4, 5, "digest"]}
        self.fail_after = None
        for service, spec in runtime_module.SPECS.items():
            volume = f"original-{service}-data"
            self.data["volume"][volume] = self.make_volume(volume, {})
            identifier = self.identifier()
            self.data["container"][identifier] = {
                "id": identifier, "name": spec["name"], "state": self.state("exited"),
                "mounts": [{"Type": "volume", "Name": volume, "Destination": spec["destination"], "RW": True}],
                "labels": {"com.docker.compose.project": "infra", "com.docker.compose.service": service},
                "image": spec["image"], "imageId": "sha256:" + "a" * 64,
                "privileged": False, "pidMode": "", "ports": {}, "networks": {}, "networkMode": "original_network",
            }

    def identifier(self):
        self.counter += 1
        return f"{self.counter:064x}"

    @staticmethod
    def state(status):
        return {"Status": status, "Running": status == "running", "Paused": False, "Restarting": False, "Dead": False,
                "StartedAt": "2026-10-03T01:02:03.000000000Z" if status != "created" else "0001-01-01T00:00:00Z",
                "Health": {"Status": "healthy" if status == "running" else "starting"}}

    def identity(self):
        return copy.deepcopy(self.engine)

    def objects(self, kind):
        return list(self.data[kind])

    def inspect(self, kind, target):
        value = self.find(kind, target)
        if value is None:
            raise runtime_module.Refused("Fake inspect object absent")
        return value

    def find(self, kind, name):
        for item in self.data[kind].values():
            if item["name"] == name or item.get("id") == name:
                return copy.deepcopy(item)
        return None

    def make_volume(self, name, labels):
        return {"name": name, "createdAt": f"created-{self.identifier()}", "labels": labels,
                "driver": "local", "mountpoint": f"/volumes/{name}/_data"}

    @staticmethod
    def options(args, flag):
        return [args[i + 1] for i in range(len(args) - 1) if args[i] == flag]

    def command(self, args, env_extra=None):
        self.calls.append(tuple(args))
        action = args[0]
        if action == "rename":
            identifier, name = args[1:]
            if self.find("container", name):
                raise runtime_module.Refused("Name conflict")
            self.data["container"][identifier]["name"] = name
        elif args[:2] == ["volume", "create"]:
            labels = dict(x.split("=", 1) for x in self.options(args, "--label"))
            self.data["volume"][args[-1]] = self.make_volume(args[-1], labels)
        elif args[:2] == ["network", "create"]:
            labels = dict(x.split("=", 1) for x in self.options(args, "--label"))
            identifier = self.identifier()
            self.data["network"][identifier] = {"id": identifier, "name": args[-1], "labels": labels,
                                                 "driver": "bridge", "containers": {}}
        elif action == "create":
            name = self.options(args, "--name")[0]
            labels = dict(x.split("=", 1) for x in self.options(args, "--label"))
            service = labels["com.docker.compose.service"]
            spec = runtime_module.SPECS[service]
            network_id = self.options(args, "--network")[0]
            network = self.data["network"][network_id]
            mount = dict(x.split("=", 1) for x in self.options(args, "--mount")[0].split(","))
            identifier = self.identifier()
            self.data["container"][identifier] = {
                "id": identifier, "name": name, "state": self.state("created"), "labels": labels,
                "image": spec["image"], "imageId": "sha256:" + "b" * 64,
                "privileged": False, "pidMode": "", "networkMode": network_id,
                "ports": {f"{spec['port']}/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(spec["port"])}]},
                "mounts": [{"Type": "volume", "Name": mount["source"], "Destination": mount["target"], "RW": True}] + [
                    {"Type": "bind", "Source": entry["source"], "Destination": entry["target"], "RW": False}
                    for entry in (dict(x.split("=", 1) for x in arg.split(",") if "=" in x)
                                  for arg in self.options(args, "--mount")[1:])],
                "networks": {network["name"]: {"NetworkID": ""}},
            }
        elif action == "start":
            item = self.data["container"][args[1]]
            item["state"] = self.state("running")
            network = self.data["network"][item["networkMode"]]
            item["networks"][network["name"]]["NetworkID"] = network["id"]
            network["containers"][item["id"]] = {"Name": item["name"]}
        elif action == "stop":
            item = self.data["container"][args[-1]]
            item["state"]["Status"] = "exited"
            item["state"]["Running"] = False
        elif action == "rm":
            item = self.data["container"].pop(args[1])
            self.data["network"][item["networkMode"]]["containers"].pop(item["id"], None)
        elif args[:2] == ["network", "rm"]:
            assert not self.data["network"][args[2]]["containers"]
            del self.data["network"][args[2]]
        elif args[:2] == ["volume", "rm"]:
            del self.data["volume"][args[2]]
        else:
            raise AssertionError(f"Unexpected mutation {args}")
        if self.fail_after and self.fail_after(args):
            self.fail_after = None
            raise runtime_module.Refused("Simulated interruption after Docker mutation")
        return ""


class RuntimeSafetyTests(unittest.TestCase):
    def setUp(self):
        credentials = patch.dict("os.environ", BLD_DB_PASSWORD=secrets.token_hex(32),
                                 BLD_INIT_DB_PASSWORD=secrets.token_hex(32),
                                 BLD_MAINTENANCE_DB_PASSWORD=secrets.token_hex(32))
        credentials.start()
        self.addCleanup(credentials.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / "verification/a207").mkdir(parents=True)
        self.docker = FakeDocker()
        self.originals = copy.deepcopy(self.docker.data)
        self.listeners = set()
        self.runtime = runtime_module.Runtime(self.root, self.docker, lambda p: p in self.listeners)

    def prepared(self):
        result = self.runtime.prepare()
        self.assertEqual(result["phase"], "ready")
        self.assertTrue(result["verified"])
        return self.runtime.state

    def assert_no_new_mutations(self, function):
        before = len(self.docker.calls)
        with self.assertRaises(runtime_module.Refused):
            function()
        self.assertEqual(len(self.docker.calls), before)

    def test_prepare_preserves_original_ids_and_only_mounts_new_volumes(self):
        state = self.prepared()
        for service, original in state["originals"].items():
            live = self.docker.inspect("container", original["snapshot"]["id"])
            self.assertEqual(live["name"], original["backupName"])
            self.assertEqual(live["mounts"], original["snapshot"]["mounts"])
            current = self.docker.inspect("container", state["containers"][service]["id"])
            self.assertNotIn(current["mounts"][0]["Name"], self.originals["volume"])
        self.assertFalse(any("compose" in args for args in self.docker.calls))
        self.assertNotIn("memory-only-test", json.dumps(self.docker.calls))
        self.assertNotIn("Env", self.runtime.path.read_text())
        self.assertEqual(self.runtime.path.stat().st_mode & 0o777, 0o600)

    def test_ready_reentry_is_read_only(self):
        self.prepared()
        before = len(self.docker.calls)
        self.assertEqual(self.runtime.prepare()["phase"], "ready")
        self.assertEqual(self.runtime.verify()["phase"], "ready")
        self.assertEqual(len(self.docker.calls), before)

    def test_restore_refuses_registered_starting_app_even_without_listeners(self):
        self.prepared()
        marker = self.root / "verification/a207/application-state.json"
        marker.write_text('{"phase":"starting"}')
        self.assert_no_new_mutations(self.runtime.restore)
        self.assertEqual(self.runtime.state["phase"], "ready")

    def test_running_original_refused_before_state_or_mutation(self):
        item = next(iter(self.docker.data["container"].values()))
        item["state"] = self.docker.state("running")
        self.assert_no_new_mutations(self.runtime.prepare)
        self.assertFalse(self.runtime.path.exists())

    def test_all_four_reserved_ports_refused_before_mutation(self):
        for port in (5432, 6379, 8080, 5173):
            with self.subTest(port=port):
                self.listeners = {port}
                self.assert_no_new_mutations(self.runtime.prepare)
                self.assertFalse(self.runtime.path.exists())

    def test_restore_preserves_new_volumes_and_original_state(self):
        state = self.prepared()
        result = self.runtime.restore()
        self.assertEqual(result["phase"], "restored")
        self.assertEqual(self.docker.data["container"], self.originals["container"])
        self.assertEqual(len(self.docker.data["volume"]), 4)
        self.assertEqual(self.docker.data["network"], {})
        self.assertTrue(self.runtime.path.exists())
        self.assertEqual(self.runtime.status()["phase"], "restored")
        self.assert_no_new_mutations(self.runtime.prepare)
        self.assert_no_new_mutations(self.runtime.verify)
        # The explicit later purge only removes this run's volumes.
        self.runtime.restore(purge_volumes=True)
        self.assertEqual(self.docker.data["volume"], self.originals["volume"])
        self.assertEqual(state["runId"], self.runtime.state["runId"])

    def test_restore_refuses_application_listener(self):
        self.prepared()
        for port in (8080, 5173):
            self.listeners = {port}
            self.assert_no_new_mutations(self.runtime.restore)

    def test_daemon_change_refuses_all_resource_mutations(self):
        self.prepared()
        self.docker.engine["daemonId"] = "replacement"
        self.assert_no_new_mutations(self.runtime.restore)
        self.assert_no_new_mutations(self.runtime.verify)

    def test_modified_state_and_symlink_refused(self):
        self.prepared()
        original = self.runtime.path.read_text()
        self.runtime.path.write_text(original.replace('"ready"', '"restored"'))
        self.assert_no_new_mutations(self.runtime.restore)
        target = self.root / "external-state.json"
        target.write_text(original)
        self.runtime.path.unlink()
        self.runtime.path.symlink_to(target)
        self.assert_no_new_mutations(self.runtime.restore)

    def test_unknown_standard_name_refused_before_any_restore_mutation(self):
        self.prepared()
        identifier = self.runtime.state["containers"]["postgres"]["id"]
        item = self.docker.data["container"].pop(identifier)
        item["id"] = self.docker.identifier()
        self.docker.data["container"][item["id"]] = item
        self.assert_no_new_mutations(self.runtime.restore)

    def test_mount_label_image_port_network_and_restart_drift_refused(self):
        state = self.prepared()
        identifier = state["containers"]["postgres"]["id"]
        baseline = copy.deepcopy(self.docker.data["container"][identifier])
        changes = [lambda x: x["mounts"][0].update(Name="original-postgres-data"),
                   lambda x: x["labels"].update({runtime_module.RUN_LABEL: "foreign"}),
                   lambda x: x.update(image="postgres:17"),
                   lambda x: x["ports"]["5432/tcp"][0].update(HostIp="0.0.0.0"),
                   lambda x: x.update(networkMode="other"),
                   lambda x: x["state"].update(StartedAt="different")]
        for change in changes:
            self.docker.data["container"][identifier] = copy.deepcopy(baseline)
            change(self.docker.data["container"][identifier])
            self.assert_no_new_mutations(self.runtime.restore)

    def test_foreign_network_attachment_and_replaced_volume_refused(self):
        state = self.prepared()
        network = self.docker.data["network"][state["network"]["id"]]
        network["containers"]["foreign"] = {}
        self.assert_no_new_mutations(self.runtime.restore)
        del network["containers"]["foreign"]
        name = state["volumes"]["postgres"]["name"]
        self.docker.data["volume"][name]["createdAt"] = "replacement"
        self.assert_no_new_mutations(self.runtime.restore)

    def test_original_restart_or_disappearance_refused(self):
        state = self.prepared()
        identifier = state["originals"]["postgres"]["snapshot"]["id"]
        original = copy.deepcopy(self.docker.data["container"][identifier])
        self.docker.data["container"][identifier]["state"] = self.docker.state("running")
        self.assert_no_new_mutations(self.runtime.restore)
        self.docker.data["container"][identifier] = original
        del self.docker.data["container"][identifier]
        self.assert_no_new_mutations(self.runtime.restore)

    def test_interrupted_prepare_requires_explicit_recovery(self):
        # Every type of mutation can finish in Docker before Python receives its result.
        for prefix in (("rename",), ("volume", "create"), ("network", "create"), ("create",), ("start",)):
            with self.subTest(prefix=prefix), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                (root / "verification/a207").mkdir(parents=True)
                docker = FakeDocker()
                originals = copy.deepcopy(docker.data)
                runtime = runtime_module.Runtime(root, docker, lambda p: False)
                docker.fail_after = lambda args: tuple(args[:len(prefix)]) == prefix
                with self.assertRaises(runtime_module.Refused):
                    runtime.prepare()
                self.assertIsNotNone(json.loads(runtime.path.read_text())["pending"])
                before = len(docker.calls)
                with self.assertRaises(runtime_module.Refused):
                    runtime.prepare()
                with self.assertRaises(runtime_module.Refused):
                    runtime.restore()
                self.assertEqual(len(docker.calls), before)
                self.assertEqual(runtime.restore(purge_volumes=True, recover_pending=True)["phase"], "restored")
                self.assertEqual(docker.data, originals)

    def test_interrupted_restore_recovers_removal_and_rename(self):
        for prefix in (("stop",), ("rm",), ("network", "rm"), ("volume", "rm"), ("rename",)):
            with self.subTest(prefix=prefix), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                (root / "verification/a207").mkdir(parents=True)
                docker = FakeDocker()
                originals = copy.deepcopy(docker.data)
                runtime = runtime_module.Runtime(root, docker, lambda p: False)
                runtime.prepare()
                docker.fail_after = lambda args: tuple(args[:len(prefix)]) == prefix
                with self.assertRaises(runtime_module.Refused):
                    runtime.restore(purge_volumes=True)
                self.assertEqual(runtime.restore(purge_volumes=True, recover_pending=True)["phase"], "restored")
                self.assertEqual(docker.data, originals)

    def test_pending_create_does_not_adopt_foreign_object(self):
        self.docker.fail_after = lambda args: args[:2] == ["volume", "create"]
        with self.assertRaises(runtime_module.Refused):
            self.runtime.prepare()
        name = self.runtime.state["volumes"]["postgres"]["name"]
        self.docker.data["volume"][name]["labels"][runtime_module.RUN_LABEL] = "foreign"
        self.assert_no_new_mutations(lambda: self.runtime.restore(recover_pending=True))

    def test_status_reports_interrupted_phase_without_claiming_verification(self):
        self.docker.fail_after = lambda args: args[:2] == ["volume", "create"]
        with self.assertRaises(runtime_module.Refused):
            self.runtime.prepare()
        before = len(self.docker.calls)
        result = self.runtime.status()
        self.assertEqual(result["phase"], "preparing")
        self.assertFalse(result["verified"])
        self.assertIsNotNone(result["pending"])
        self.assertEqual(len(self.docker.calls), before)


if __name__ == "__main__":
    unittest.main()

"""A227-03 supervisor contracts: only in-memory files/processes, no real spawn."""
import copy
from contextlib import ExitStack
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import signal
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


SCRIPT = Path(__file__).resolve().parents[1] / "isolated-app-process.py"
SPEC = importlib.util.spec_from_file_location("owned_app_supervisor", SCRIPT)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)
RUN_ID = "b4a51d02-2a55-4f07-9b31-f83fa662aa99"
NONCE = "a" * 32
ROOT = module.ROOT
RUN_ROOT = ROOT / "verification/runs/A227-03" / RUN_ID
PARENT_PID, PID = 401, 502


def encode(value):
    return json.dumps(value, separators=(",", ":")).encode()


def payload(role="backend"):
    value = {"version": 1, "taskId": "A227-03", "runId": RUN_ID, "role": role, "nonce": NONCE,
             "descriptor": {"version": 1, "kind": "jdy-regression-owned-http-ui", "taskId": "A227-03", "runId": RUN_ID,
                            "ports": {"api": 18081, "frontend": 15174, "postgres": 15433, "redis": 16380},
                            "containers": {"postgres": "b" * 64, "redis": "c" * 64}},
             "toolchain": {"home": "/Users/fixture", "javaHome": "/Library/Java/jdk/Contents/Home",
                           "cachedMaven": "/Users/fixture/.m2/wrapper/dists/apache-maven/bin/mvn",
                           "nodeExecutable": "/opt/local/bin/node"}, "backendFingerprint": "d" * 64}
    if role == "backend":
        value["password"] = "e" * 48
    return value


def metadata(inode=10, kind="directory", mode=None):
    mode = mode or ((stat.S_IFDIR | 0o700) if kind == "directory" else (stat.S_IFREG | 0o600))
    return SimpleNamespace(st_dev=1, st_ino=inode, st_uid=501, st_mode=mode, st_nlink=1,
                           st_size=0, st_mtime_ns=1000000, st_ctime_ns=1000000)


def identity(inode=10, kind="directory"):
    return {"device": 1, "inode": inode, "uid": 501, "kind": kind}


class Fixture:
    def __init__(self, role="backend"):
        self.value = payload(role)
        self.raw = encode(self.value)
        self.parent = {"pid": PARENT_PID, "parentPid": 1, "pgid": PARENT_PID,
                       "lstart": "Mon Oct 26 10:00:00 2026", "commandFingerprint": "f" * 64}
        self.current = {"pid": PID, "parentPid": PARENT_PID, "pgid": PID,
                        "lstart": "Mon Oct 26 10:01:00 2026", "commandFingerprint": "1" * 64}
        self.lease = {"token": "0ca11160-e14b-4d30-b6c3-284a95827af3", "scope": "A227-03", "runId": RUN_ID,
                      "owner": self.parent, "status": "CREATED", "identity": identity(20, "file"),
                      "rootIdentity": identity(9), "journalIdentity": identity(21, "file")}
        self.resource = {"kind": "process", "relative": f"application-{role}", "role": role, "scope": "A227-03",
                         "owner": RUN_ID, "status": "CREATED", "groupId": PID, "nonce": NONCE, "launchIntent": True,
                         "launchPayloadSha256": hashlib.sha256(self.raw).hexdigest(),
                         "ledger": [{"pid": PID, "parentPidAtProof": PARENT_PID, "pgidAtProof": PID, "proof": "root",
                                     "lstart": self.current["lstart"], "commandFingerprint": self.current["commandFingerprint"]}],
                         "log": {"relative": f"private/{role}.log", "device": 1, "inode": 30, "uid": 501, "nlink": 1}}
        self.sources = {str(ROOT / path): path.encode() for path in module.OWNED_SOURCES}
        self.state = {"version": 1, "scope": "A227-03", "owner": "A227-03", "runId": RUN_ID,
                      "root": str(RUN_ROOT), "rootIdentity": identity(), "parent": self.parent, "lease": self.lease,
                      "ownedApplications": {"version": 1, "scope": "A227-03", "runId": RUN_ID,
                          **{key: self.value[key] for key in ("descriptor", "toolchain", "backendFingerprint")},
                          "sourceBinding": [{"path": path, "sha256": hashlib.sha256(path.encode()).hexdigest()}
                                            for path in module.OWNED_SOURCES]},
                      "ownedRuntimeServices": {"scope": "A227-03", "runId": RUN_ID, "phase": "READY"},
                      "resources": [{"kind": "tree", "relative": name, "scope": "A227-03", "owner": RUN_ID,
                                     "status": "CREATED", "identity": identity(11 + index)}
                                    for index, name in enumerate(("private", "tmp", "build", "vite-cache"))] + [self.resource]}
        for service in ("postgres", "redis"):
            self.state["resources"].append({"kind": "container", "role": service, "owner": RUN_ID,
                "scope": "A227-03", "status": "CREATED", "pending": None,
                "id": self.value["descriptor"]["containers"][service], "port": self.value["descriptor"]["ports"][service]})
        self.live = {key: copy.deepcopy(self.lease[key]) for key in ("token", "scope", "runId", "owner", "journalIdentity")}
        self.entries = [{"event": "lease-created", **{key: copy.deepcopy(value) for key, value in self.lease.items() if key != "status"}},
                        {"event": "created", "scope": "A227-03", "runId": RUN_ID, "rootIdentity": identity()}]

    def read(self, path, *_args):
        path = str(path)
        if path == str(RUN_ROOT / "resources.json"):
            return encode(self.state)
        if path.endswith("/active-run.json"):
            return encode(self.live)
        if path.endswith("/run-intents.ndjson"):
            return b"\n".join(encode(entry) for entry in self.entries) + b"\n"
        return self.sources[path]

    def enter(self, stack):
        for name, return_value in (("getpid", PID), ("getpgrp", PID), ("getppid", PARENT_PID), ("getuid", 501)):
            stack.enter_context(patch.object(module.os, name, return_value=return_value))
        stack.enter_context(patch.object(module, "owned_read", side_effect=self.read))
        stack.enter_context(patch.object(module, "owned_directory"))
        stack.enter_context(patch.object(module, "owned_process_snapshot", side_effect=lambda: copy.deepcopy([self.parent, self.current])))
        stack.enter_context(patch.object(module.Processes, "identity", return_value={"pid": PID, "pgid": PID,
            "cwd": str(ROOT / self.value["role"]), "startedAt": self.current["lstart"],
            "command": f"/usr/bin/python3 -B {module.SCRIPT} _owned-supervise {self.value['role']} {RUN_ID} {NONCE}"}))
        stack.enter_context(patch.object(module.Path, "lstat", return_value=metadata(30, "file")))
        stack.enter_context(patch.object(module.os, "fstat", return_value=metadata(30, "file")))
        return self


class OwnedSupervisorTests(unittest.TestCase):
    def assert_refused(self, fixture, message):
        with ExitStack() as stack:
            fixture.enter(stack)
            spawn = stack.enter_context(patch.object(module.subprocess, "Popen"))
            with self.assertRaisesRegex(module.Refused, message):
                module.authorize_owned_launch(fixture.value, fixture.raw)
            spawn.assert_not_called()

    def test_exact_payload_and_both_fixed_commands(self):
        backend = payload()
        self.assertEqual(module.owned_payload(encode(backend), "backend", RUN_ID, NONCE), backend)
        command, environment = module.owned_command_environment(backend, RUN_ROOT)
        self.assertEqual(command, [backend["toolchain"]["cachedMaven"], "-Powned-regression-runtime", "-o", "--no-transfer-progress",
            "-Dmaven.test.skip=true", f"-Dbld.build.directory={RUN_ROOT}/build",
            f"-Dspring-boot.run.jvmArguments=-Djava.io.tmpdir=../verification/runs/A227-03/{RUN_ID}/tmp", "spring-boot:run"])
        self.assertEqual(environment["SERVER_ADDRESS"], "127.0.0.1")
        self.assertEqual(environment["BLD_DB_URL"], "jdbc:postgresql://127.0.0.1:15433/erp_platform")
        self.assertEqual(environment["BLD_REDIS_PORT"], "16380")
        self.assertEqual(environment["SPRING_DATA_REDIS_DATABASE"], "0")
        self.assertEqual(environment["TMPDIR"], str(RUN_ROOT / "tmp"))
        self.assertNotIn(str(ROOT), environment["MAVEN_OPTS"])
        self.assertEqual(environment["BLD_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS"], "BLD-TEST")
        with patch.dict(module.os.environ, {"JAVA_TOOL_OPTIONS": "bad", "NODE_OPTIONS": "bad", "SPRING_CONFIG_LOCATION": "bad"}):
            self.assertEqual(module.owned_command_environment(backend, RUN_ROOT)[1], environment)
        front = payload("frontend")
        command, environment = module.owned_command_environment(front, RUN_ROOT)
        self.assertEqual(command, [front["toolchain"]["nodeExecutable"], str(ROOT / "scripts/helpers/regression-owned-vite.mjs")])
        self.assertEqual(set(environment), {"HOME", "PATH", "LANG", "LC_ALL", "TMPDIR", "BLD_WEB_PORT", "BLD_API_BASE"})
        self.assertEqual(environment["LANG"], "en_US.UTF-8")
        self.assertEqual(environment["LC_ALL"], "en_US.UTF-8")
        self.assertNotIn(backend["password"], str(environment))

    def test_payload_rejects_extra_fields_password_leak_and_unsafe_values(self):
        cases = []
        for key, value in (("taskId", "A226"), ("runId", RUN_ID + "\n"), ("role", "frontend"),
                           ("nonce", "bad"), ("version", True), ("command", ["sh"]), ("password", "secret")):
            item = payload(); item[key] = value; cases.append(item)
        item = payload(); item["descriptor"]["ports"]["api"] = 8080; cases.append(item)
        item = payload(); item["descriptor"]["ports"]["api"] = True; cases.append(item)
        item = payload(); item["descriptor"]["ports"]["api"] = item["descriptor"]["ports"]["redis"]; cases.append(item)
        item = payload(); item["toolchain"]["cachedMaven"] = "/unsafe/../mvn"; cases.append(item)
        item = payload(); item["toolchain"]["env"] = {}; cases.append(item)
        for item in cases:
            with self.subTest(item=list(item)), self.assertRaises(module.Refused):
                module.owned_payload(encode(item), "backend", RUN_ID, NONCE)
        item = payload("frontend"); item["password"] = "e" * 48
        with self.assertRaises(module.Refused):
            module.owned_payload(encode(item), "frontend", RUN_ID, NONCE)
        for raw in (b'{"version":1,"version":1}', b"NaN", b"x" * (module.OWNED_LINE_LIMIT + 1), b"{}\n"):
            with self.assertRaises(module.Refused):
                module.owned_payload(raw, "backend", RUN_ID, NONCE)

    def test_registered_parent_lease_sources_directories_and_role_authorize(self):
        for role in ("backend", "frontend"):
            with self.subTest(role=role), ExitStack() as stack:
                fixture = Fixture(role).enter(stack)
                self.assertEqual(module.authorize_owned_launch(fixture.value, fixture.raw), RUN_ROOT)

    def test_parent_and_live_lease_are_required(self):
        fixture = Fixture(); fixture.state["parent"] = {**fixture.parent, "pid": 999}
        fixture.state["lease"]["owner"] = fixture.state["parent"]
        self.assert_refused(fixture, "OWNED_PARENT_CHANGED")
        fixture = Fixture(); fixture.lease["status"] = "RELEASED"
        self.assert_refused(fixture, "OWNED_LEASE_UNPROVEN")
        fixture = Fixture(); fixture.live["token"] = "wrong"
        self.assert_refused(fixture, "OWNED_LEASE_CHANGED")
        fixture = Fixture(); fixture.entries[0]["owner"]["lstart"] = "changed"
        self.assert_refused(fixture, "OWNED_LEASE_CHANGED")
        fixture = Fixture(); fixture.entries.append({"event": "lease-release-intent", "token": fixture.lease["token"]})
        self.assert_refused(fixture, "OWNED_LEASE_CHANGED")

    def test_intent_only_wrong_group_nonce_hash_and_pid_reuse_refuse(self):
        for key, value in (("status", "INTENT"), ("groupId", PID + 1), ("nonce", "b" * 32),
                           ("launchIntent", False), ("launchPayloadSha256", "0" * 64)):
            fixture = Fixture(); fixture.resource[key] = value
            with self.subTest(key=key):
                self.assert_refused(fixture, "OWNED_PROCESS_UNREGISTERED")
        fixture = Fixture(); fixture.resource["ledger"][0]["lstart"] = "prior PID owner"
        self.assert_refused(fixture, "OWNED_PROCESS_UNPROVEN")
        fixture = Fixture(); fixture.resource["ledger"][0]["parentPidAtProof"] = 999
        self.assert_refused(fixture, "OWNED_PROCESS_UNPROVEN")

    def test_data_source_and_services_do_not_grant_permission(self):
        fixture = Fixture(); fixture.state["ownedApplications"]["toolchain"] = {**fixture.value["toolchain"], "nodeExecutable": "/bin/sh"}
        self.assert_refused(fixture, "OWNED_INPUT_UNREGISTERED")
        fixture = Fixture(); fixture.sources[str(module.SCRIPT)] = b"changed"
        self.assert_refused(fixture, "OWNED_SOURCE_CHANGED")
        fixture = Fixture(); fixture.state["resources"][0]["status"] = "SEALED"
        self.assert_refused(fixture, "OWNED_DIRECTORY_UNREGISTERED")
        fixture = Fixture(); fixture.state["ownedRuntimeServices"]["phase"] = "CLOSED"
        self.assert_refused(fixture, "OWNED_SERVICES_UNPROVEN")
        fixture = Fixture(); fixture.state["resources"][-1]["port"] += 1
        self.assert_refused(fixture, "OWNED_SERVICES_UNPROVEN")

    def test_log_fd_and_cwd_must_match_registered_role(self):
        fixture = Fixture(); fixture.resource["log"]["inode"] = 40
        self.assert_refused(fixture, "OWNED_LOG_CHANGED")
        with ExitStack() as stack:
            fixture = Fixture().enter(stack)
            stack.enter_context(patch.object(module.Processes, "identity", return_value={"pgid": PID, "cwd": "/tmp", "command": "x"}))
            with self.assertRaisesRegex(module.Refused, "OWNED_PROCESS_UNPROVEN"):
                module.authorize_owned_launch(fixture.value, fixture.raw)

    def supervisor(self, content, role="backend", authorize=None):
        stack = ExitStack(); self.addCleanup(stack.close)
        stack.enter_context(patch.object(module.sys, "stdin", SimpleNamespace(buffer=io.BytesIO(content))))
        stack.enter_context(patch.object(module.os, "getpid", return_value=PID))
        stack.enter_context(patch.object(module.os, "getpgrp", return_value=PID))
        stack.enter_context(patch.object(module.os, "fstat", return_value=metadata(mode=stat.S_IFIFO | 0o600)))
        handlers = {}
        stack.enter_context(patch.object(module.signal, "signal", side_effect=lambda number, fn: handlers.update({number: fn})))
        gate = stack.enter_context(patch.object(module, "authorize_owned_launch", side_effect=authorize or (lambda *_: RUN_ROOT)))
        child = Mock(); child.stdin = Mock(); child.returncode = 0
        child.wait.side_effect = lambda timeout=None: child.returncode
        spawn = stack.enter_context(patch.object(module.subprocess, "Popen", return_value=child))
        members = Mock(side_effect=[[PID], [PID, PID + 1], [PID]])
        factory = stack.enter_context(patch.object(module, "create_owned_group_reader", return_value=members))
        inspect = stack.enter_context(patch.object(module.subprocess, "run", side_effect=AssertionError("no inspector subprocess")))
        stack.enter_context(patch.object(module.Processes, "members", side_effect=AssertionError("no legacy group inspection")))
        sleep = stack.enter_context(patch.object(module.time, "sleep"))
        kill = stack.enter_context(patch.object(module.os, "kill"))
        killpg = stack.enter_context(patch.object(module.os, "killpg"))
        return SimpleNamespace(gate=gate, spawn=spawn, child=child, sleep=sleep, handlers=handlers,
                               kill=kill, killpg=killpg, members=members, factory=factory, inspect=inspect)

    def test_eof_bad_marker_and_bad_payload_never_spawn(self):
        for content in (b"", encode(payload()) + b"\n", encode(payload()) + b"\nwrong\n", b"{}\nlaunch\n"):
            with self.subTest(length=len(content)):
                fake = self.supervisor(content)
                try:
                    module.owned_supervise("backend", RUN_ID, NONCE)
                except module.Refused:
                    pass
                fake.spawn.assert_not_called()

    def test_gate_failure_and_term_before_release_never_spawn(self):
        raw = encode(payload())
        fake = self.supervisor(raw + b"\nlaunch\n", authorize=Mock(side_effect=module.Refused("OWNED_PARENT_CHANGED")))
        with self.assertRaises(module.Refused):
            module.owned_supervise("backend", RUN_ID, NONCE)
        fake.spawn.assert_not_called()
        fake = self.supervisor(raw + b"\nlaunch\n")
        fake.gate.side_effect = lambda *_: (fake.handlers[signal.SIGTERM](signal.SIGTERM, None), RUN_ROOT)[1]
        module.owned_supervise("backend", RUN_ID, NONCE)
        fake.spawn.assert_not_called()

    def test_launch_is_after_gate_and_supervisor_waits_for_descendants_without_signals(self):
        for role in ("backend", "frontend"):
            raw = encode(payload(role)); fake = self.supervisor(raw + b"\nlaunch\n", role)
            fake.spawn.side_effect = lambda *_args, **_kwargs: (self.assertEqual(fake.gate.call_count, 1), fake.child)[1]
            module.owned_supervise(role, RUN_ID, NONCE)
            fake.gate.assert_called_once_with(payload(role), raw)
            self.assertEqual(fake.child.poll.call_count, 2)
            fake.sleep.assert_called_once_with(0.1)
            fake.kill.assert_not_called(); fake.killpg.assert_not_called()
            fake.inspect.assert_not_called()
            self.assertEqual(fake.members.call_count, 3)  # Capability before spawn, then two observations.
            self.assertNotIn("start_new_session", fake.spawn.call_args.kwargs)
            self.assertEqual(fake.spawn.call_args.kwargs["cwd"], ROOT / role)
            if role == "frontend":
                fake.child.stdin.write.assert_called_once_with(raw + b"\n")
                fake.child.stdin.close.assert_called_once()
            else:
                self.assertEqual(fake.spawn.call_args.kwargs["stdin"], module.subprocess.DEVNULL)

    def test_frontend_pipe_failures_retain_supervisor_until_all_descendants_exit(self):
        for operation in ("write", "flush", "close"):
            with self.subTest(operation=operation):
                raw = encode(payload("frontend"))
                fake = self.supervisor(raw + b"\nlaunch\n", "frontend")
                getattr(fake.child.stdin, operation).side_effect = BrokenPipeError("private input failed")
                fake.members.side_effect = [[PID], [PID, PID + 1], [PID, PID + 2], [PID]]
                with self.assertRaisesRegex(module.Refused, "OWNED_FRONTEND_INPUT_FAILED"):
                    module.owned_supervise("frontend", RUN_ID, NONCE)
                self.assertEqual(fake.child.poll.call_count, 3)
                self.assertEqual(fake.sleep.call_count, 2)
                fake.child.stdin.close.assert_called_once()
                fake.kill.assert_not_called()
                fake.killpg.assert_not_called()

    def test_group_inspection_failure_retains_anchor_until_positive_absence(self):
        for first in (module.Refused("native query unavailable"), ValueError("invalid row"), [], [PID + 1]):
            with self.subTest(first=type(first).__name__):
                raw = encode(payload())
                fake = self.supervisor(raw + b"\nlaunch\n")
                fake.members.side_effect = [[PID], first, [PID, PID + 1], [PID]]
                with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
                    module.owned_supervise("backend", RUN_ID, NONCE)
                self.assertEqual(fake.child.poll.call_count, 3)
                self.assertEqual(fake.sleep.call_count, 2)
                fake.kill.assert_not_called()
                fake.killpg.assert_not_called()

    def native_reader(self, reply):
        stack = ExitStack(); self.addCleanup(stack.close)
        stack.enter_context(patch.object(module.sys, "platform", "darwin"))
        stack.enter_context(patch.object(module.os, "getpid", return_value=PID))
        stack.enter_context(patch.object(module.os, "getpgrp", return_value=PID))
        native = Mock(side_effect=reply)
        loader = stack.enter_context(patch.object(module.ctypes, "CDLL", return_value=SimpleNamespace(proc_listpgrppids=native)))
        inspect = stack.enter_context(patch.object(module.subprocess, "run", side_effect=AssertionError("no native-query subprocess")))
        spawn = stack.enter_context(patch.object(module.subprocess, "Popen", side_effect=AssertionError("no native-query spawn")))
        return SimpleNamespace(reader=module.create_owned_group_reader(), native=native, loader=loader, inspect=inspect, spawn=spawn)

    def test_native_group_reader_uses_pid_counts_and_byte_capacity_without_subprocess(self):
        calls = []

        def reply(group, buffer, size):
            calls.append((group, buffer is None, size))
            if buffer is None:
                return 4
            buffer[0], buffer[1] = PID, PID + 1
            return 2

        fake = self.native_reader(reply)
        self.assertEqual(fake.reader(), {PID, PID + 1})
        self.assertEqual(calls, [(PID, True, 0), (PID, False, 64 * 4)])
        self.assertEqual(fake.native.argtypes, (module.ctypes.c_int32, module.ctypes.c_void_p, module.ctypes.c_int))
        self.assertIs(fake.native.restype, module.ctypes.c_int)
        fake.loader.assert_called_once_with("/usr/lib/libproc.dylib", use_errno=True)
        fake.inspect.assert_not_called(); fake.spawn.assert_not_called()

    def test_native_group_reader_retries_full_buffers_but_never_exceeds_4096_pids(self):
        capacities = []

        def growing(_group, buffer, size):
            if buffer is None:
                return 1
            capacity = size // 4; capacities.append(capacity)
            if len(capacities) == 1:
                return capacity  # Full means potentially truncated, even without an errno.
            buffer[0], buffer[1] = PID, PID + 1
            return 2

        fake = self.native_reader(growing)
        self.assertEqual(fake.reader(), {PID, PID + 1})
        self.assertEqual(capacities, [64, 128])
        capacities.clear()

        def always_full(_group, buffer, size):
            if buffer is None:
                return 4096
            capacities.append(size // 4)
            return size // 4

        fake = self.native_reader(always_full)
        with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
            fake.reader()
        self.assertEqual(capacities, [4096])
        fake.inspect.assert_not_called(); fake.spawn.assert_not_called()

    def test_native_group_reader_rejects_errors_missing_self_and_invalid_results(self):
        for count, values in ((-1, []), (0, []), (65, []), (1, [PID + 1]), (2, [PID, PID]), (2, [PID, 0])):
            with self.subTest(count=count, values=values):
                def reply(_group, buffer, _size):
                    if buffer is None:
                        return 1
                    for index, value in enumerate(values):
                        buffer[index] = value
                    return count
                fake = self.native_reader(reply)
                with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
                    fake.reader()
                fake.inspect.assert_not_called(); fake.spawn.assert_not_called()
        fake = self.native_reader(lambda *_: 0)
        with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
            fake.reader()
        with patch.object(module.sys, "platform", "linux"), patch.object(module.ctypes, "CDLL") as loader:
            with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
                module.create_owned_group_reader()
            loader.assert_not_called()
        with patch.object(module.sys, "platform", "darwin"), patch.object(module.ctypes, "CDLL", side_effect=OSError("unavailable")):
            with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
                module.create_owned_group_reader()

    def test_native_capability_failure_is_before_application_spawn(self):
        for fail_loading in (True, False):
            with self.subTest(fail_loading=fail_loading):
                fake = self.supervisor(encode(payload()) + b"\nlaunch\n")
                if fail_loading:
                    fake.factory.side_effect = module.Refused("OWNED_GROUP_INSPECTION_FAILED")
                else:
                    fake.members.side_effect = module.Refused("OWNED_GROUP_INSPECTION_FAILED")
                with self.assertRaisesRegex(module.Refused, "OWNED_GROUP_INSPECTION_FAILED"):
                    module.owned_supervise("backend", RUN_ID, NONCE)
                fake.spawn.assert_not_called(); fake.inspect.assert_not_called()

    def test_child_failure_is_reported_but_requested_stop_preserves_graceful_shutdown(self):
        for stopping, code in ((False, 1), (True, -15), (True, 143), (True, 1), (True, -11)):
            with self.subTest(stopping=stopping, code=code):
                raw = encode(payload())
                fake = self.supervisor(raw + b"\nlaunch\n")
                fake.child.returncode = code
                if stopping:
                    fake.child.poll.side_effect = lambda: fake.handlers[signal.SIGTERM](signal.SIGTERM, None)
                with patch.object(module, "print", create=True) as output:
                    if stopping and code in (-15, 143):
                        module.owned_supervise("backend", RUN_ID, NONCE)
                    else:
                        with self.assertRaisesRegex(module.Refused, "OWNED_APPLICATION_CHILD_FAILED"):
                            module.owned_supervise("backend", RUN_ID, NONCE)
                    self.assertEqual(json.loads(output.call_args.args[0]), {"ownedChildOutcome": {"code": fake.child.returncode, "stopping": stopping}})
                fake.kill.assert_not_called()
                fake.killpg.assert_not_called()

    def test_child_reaped_after_snapshot_resolves_stale_poll_result(self):
        raw = encode(payload())
        fake = self.supervisor(raw + b"\nlaunch\n")
        fake.child.returncode = None
        fake.child.wait.side_effect = None
        fake.child.wait.return_value = 0
        with patch.object(module, "print", create=True) as output:
            module.owned_supervise("backend", RUN_ID, NONCE)
            self.assertEqual(json.loads(output.call_args.args[0])["ownedChildOutcome"]["code"], 0)
        fake.child.wait.assert_called_once_with(timeout=1)

    def test_owned_cli_dispatch_has_no_legacy_directory_creation(self):
        with patch.object(module.sys, "argv", [str(SCRIPT), "_owned-supervise", "backend", RUN_ID, NONCE]), \
             patch.object(module, "owned_supervise") as owned, patch.object(module.Path, "mkdir") as mkdir:
            module.main()
            owned.assert_called_once_with("backend", RUN_ID, NONCE)
            mkdir.assert_not_called()

    def test_safe_file_reader_rejects_links_replacement_and_wrong_identity(self):
        for changed in (metadata(10, "file", stat.S_IFLNK | 0o777), metadata(10, "file"), metadata(11, "file")):
            # The middle case is a hard link; the last changes the pathname inode.
            if changed.st_ino == 10 and stat.S_ISREG(changed.st_mode):
                changed.st_nlink = 2
            before = metadata(10, "file")
            with patch.object(module, "owned_directory"), patch.object(module.os, "open", return_value=99), \
                 patch.object(module.os, "close") as close, patch.object(module.os, "getuid", return_value=501), \
                 patch.object(module.os, "fstat", return_value=before), patch.object(module.Path, "lstat", return_value=changed), \
                 patch.object(module.os, "fdopen", return_value=io.BytesIO()):
                with self.assertRaises(module.Refused):
                    module.owned_read(RUN_ROOT / "resources.json", identity(10, "file"))
                close.assert_called_once_with(99)

    def test_registered_directory_rejects_symlink_identity_change_and_public_mode(self):
        for observed, expected in ((metadata(mode=stat.S_IFLNK | 0o700), None),
                                   (metadata(inode=15), identity(16)),
                                   (metadata(mode=stat.S_IFDIR | 0o755), identity())):
            with patch.object(module.Path, "resolve", return_value=ROOT), \
                 patch.object(module.Path, "lstat", return_value=observed), \
                 patch.object(module.os, "getuid", return_value=501):
                with self.assertRaises(module.Refused):
                    module.owned_directory(RUN_ROOT / "private", expected, private=True)


if __name__ == "__main__":
    unittest.main()

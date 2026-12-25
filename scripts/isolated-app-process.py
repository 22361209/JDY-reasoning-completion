#!/usr/bin/env python3
"""Track only A207's two local application process groups, including startup."""
import argparse
from contextlib import contextmanager
import ctypes
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = Path(__file__).resolve()
ROLES = {"backend": 8080, "frontend": 5173}


class Refused(RuntimeError):
    pass


def require(value, message):
    if not value:
        raise Refused(message)


def digest(state):
    value = {key: item for key, item in state.items() if key != "checksum"}
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def clean_environment(source, role="backend"):
    """No caller Spring/JVM/Node/shell injection reaches the applications."""
    require(source.get("HOME") and source.get("PATH") and source.get("JAVA_HOME"), "HOME/PATH/JAVA_HOME are required")
    fingerprint = source.get("BLD_DEV_BUILD_FINGERPRINT", "")
    require(re.fullmatch(r"[0-9a-f]{64}", fingerprint), "Missing build identity")
    secrets = {}
    if role == "backend":
        password = source.get("BLD_DB_PASSWORD", "")
        require(password.strip(), "Set BLD_DB_PASSWORD before backend startup (see README.md)")
        secrets = {"BLD_DB_PASSWORD": password, "SPRING_DATASOURCE_PASSWORD": password}
        secrets.update({key: source[key] for key in ("BLD_MAINTENANCE_DB_PASSWORD","BLD_TENANT_CREDENTIAL_KEY","BLD_PRODUCTION_PREVIEW_KEY",
                        "BLD_BOOTSTRAP_ADMIN","BLD_BOOTSTRAP_PASSWORD") if key in source})
        secrets["BLD_MAINTENANCE_DB_USERNAME"] = "erp_maintenance"
    return {
        **secrets,
        "HOME": source["HOME"], "PATH": source["PATH"], "JAVA_HOME": source["JAVA_HOME"],
        "LANG": "C", "LC_ALL": "C", "MAVEN_SKIP_RC": "true",
        "BLD_DB_URL": "jdbc:postgresql://127.0.0.1:5432/erp_platform", "BLD_DB_USERNAME": "erp_platform_runtime",
        "SPRING_DATASOURCE_URL": "jdbc:postgresql://127.0.0.1:5432/erp_platform", "SPRING_DATASOURCE_USERNAME": "erp_platform_runtime",
        "BLD_REDIS_HOST": "127.0.0.1", "BLD_REDIS_PORT": "6379",
        "SPRING_DATA_REDIS_HOST": "127.0.0.1", "SPRING_DATA_REDIS_PORT": "6379", "SERVER_PORT": "8080",
        "BLD_SERVER_PORT": "8080", "BLD_WEB_PORT": "5173", "BLD_API_BASE": "http://127.0.0.1:8080",
        "SPRING_PROFILES_ACTIVE": "local", "BLD_DEV_BUILD_FINGERPRINT": fingerprint,
        "BLD_TEST_INVENTORY_ADJUSTMENT_API_ENABLED": "true",
        "BLD_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS": "BLD-TEST",
    }


class Processes:
    def output(self, arguments):
        result = subprocess.run(arguments, capture_output=True, text=True, check=False,
                                start_new_session=True,
                                # macOS escapes non-ASCII cwd/argv under the C
                                # locale. Keep English dates and literal UTF-8.
                                env={"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LC_ALL": "en_US.UTF-8"})
        require(result.returncode in (0, 1), "Cannot inspect application processes")
        return result.stdout.strip()

    def identity(self, pid):
        details = self.output(["/bin/ps", "-p", str(pid), "-o", "pgid=,stat=,lstart="])
        if not details:
            return None
        fields = details.split(None, 2)
        require(len(fields) == 3 and fields[0].isdigit(), "Unrecognized process identity")
        if fields[1].startswith("Z"):
            return None
        cwd = self.output(["/usr/sbin/lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"])
        paths = [line[1:] for line in cwd.splitlines() if line.startswith("n")]
        require(len(paths) == 1, "Cannot establish application working directory")
        command = self.output(["/bin/ps", "-ww", "-p", str(pid), "-o", "command="])
        return {"pid": pid, "pgid": int(fields[0]), "startedAt": fields[2],
                "cwd": str(Path(paths[0]).resolve()), "command": command}

    def members(self, pgid):
        rows = self.output(["/bin/ps", "-axo", "pid=,pgid=,stat="])
        require(bool(rows), "Cannot enumerate application process groups")
        members = []
        for row in rows.splitlines():
            pid, group, status = row.split(None, 2)
            if int(group) == pgid and not status.startswith("Z"):
                members.append(int(pid))
        return members

    def listeners(self, port):
        value = self.output(["/usr/sbin/lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-t"])
        return set(int(pid) for pid in value.splitlines())

    def signal_group(self, pgid, sig):
        os.killpg(pgid, sig)

    def spawn(self, role, nonce, root, environment, log):
        return subprocess.Popen([sys.executable, str(SCRIPT), "_supervise", role, nonce],
                                cwd=root / role, env=environment, stdin=subprocess.PIPE,
                                stdout=log, stderr=log, start_new_session=True, close_fds=True)


class Applications:
    def __init__(self, root, processes=None, clock=time.monotonic, sleep=time.sleep):
        self.root = Path(root).resolve()
        self.directory = self.root / "verification/a207"
        self.path = self.directory / "application-state.json"
        self.processes = processes or Processes()
        self.clock, self.sleep = clock, sleep
        self.state = None

    def save(self):
        self.state["checksum"] = digest(self.state)
        temporary = self.path.with_name(self.path.name + ".tmp")
        require(not temporary.exists() and not temporary.is_symlink(), "Pending application state; marker retained")
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "w") as stream:
            json.dump(self.state, stream, sort_keys=True)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, self.path)
        self.sync_directory()

    def sync_directory(self):
        descriptor = os.open(self.directory, os.O_RDONLY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)

    def load(self, run_id):
        if not self.path.exists() and not self.path.is_symlink():
            return False
        metadata = self.path.lstat()
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == os.getuid()
                and metadata.st_nlink == 1 and metadata.st_mode & 0o077 == 0, "Unsafe application marker; retained")
        try:
            state = json.loads(self.path.read_text())
            require(state.get("checksum") == digest(state), "Application marker checksum mismatch; retained")
            require(state["version"] == 1 and state["workspace"] == str(self.root)
                    and state["runId"] == run_id, "Application marker ownership mismatch; retained")
            require(state["phase"] in {"active", "stopping"} and isinstance(state["applications"], dict), "Invalid application phase")
            require(set(state["applications"]) <= set(ROLES), "Unknown application role")
            for role, record in state["applications"].items():
                require(re.fullmatch(r"[0-9a-f]{32}", record["nonce"]), "Invalid application nonce")
                identity = record["identity"]
                if identity is not None:
                    require(type(identity["pid"]) is int and identity["pid"] > 1
                            and identity["pgid"] == identity["pid"]
                            and identity["cwd"] == str(self.root / role)
                            and isinstance(identity["startedAt"], str) and bool(identity["startedAt"])
                            and record["nonce"] in identity["command"]
                            and str(SCRIPT) in identity["command"], "Invalid application identity")
        except (KeyError, ValueError, TypeError, AttributeError) as error:
            raise Refused("Invalid application marker; retained") from error
        self.state = state
        return True

    def owned_group(self, record):
        identity = record["identity"]
        require(identity is not None, "Interrupted launch has unconfirmed ownership; marker retained")
        current = self.processes.identity(identity["pid"])
        members = self.processes.members(identity["pgid"])
        if current is None and not members:
            return []
        require(current == identity, "Application process identity changed; marker retained")
        require(identity["pid"] in members, "Application supervisor is not in its owned group")
        return members

    def validate_all(self):
        groups = {role: set(self.owned_group(record)) for role, record in self.state["applications"].items()}
        for role, port in ROLES.items():
            require(self.processes.listeners(port) <= groups.get(role, set()),
                    f"Unregistered listener on {port}; marker retained")
        return groups

    def start(self, role, run_id, environment):
        require(role in ROLES, "Unknown application role")
        require(re.fullmatch(r"[0-9a-f]{32}", run_id), "Invalid runtime identity")
        if self.load(run_id):
            require(self.state["phase"] == "active" and role not in self.state["applications"],
                    "Stop recorded applications before restarting")
            self.validate_all()
        else:
            require(not any(self.processes.listeners(port) for port in ROLES.values()), "Application ports must be free")
            self.state = {"version": 1, "workspace": str(self.root), "runId": run_id,
                          "phase": "active", "applications": {}}
        require(not self.processes.listeners(ROLES[role]), "Refusing to reuse an existing application")
        nonce = uuid.uuid4().hex
        record = {"nonce": nonce, "identity": None}
        self.state["applications"][role] = record
        # Block restore before creating any process. The child waits on stdin and
        # cannot exec Maven/npm until its exact group identity is fsynced below.
        self.save()
        log_path = self.root / f"verification/logs/{role}-dev-live.log"
        descriptor = os.open(log_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "wb") as log:
            child = self.processes.spawn(role, nonce, self.root, environment, log)
        try:
            identity = self.processes.identity(child.pid)
            require(identity and identity["pgid"] == child.pid and identity["cwd"] == str(self.root / role)
                    and nonce in identity["command"], "Cannot register isolated supervisor; marker retained")
            record["identity"] = identity
            self.save()
            child.stdin.write(b"launch\n")
            child.stdin.flush()
        finally:
            child.stdin.close()
        return {"phase": "started", "role": role, "pid": identity["pid"], "pgid": identity["pgid"], "runId": run_id}

    def verify(self, role, run_id):
        require(self.load(run_id), "No registered applications")
        require(self.state["phase"] == "active", "Application shutdown is incomplete")
        groups = self.validate_all()
        require(role in groups and bool(groups[role]), "Application group is no longer running")
        listeners = self.processes.listeners(ROLES[role])
        require(bool(listeners), "Registered application is not listening yet")
        for pid in listeners:
            identity = self.processes.identity(pid)
            require(identity and identity["cwd"] == str(self.root / role), "Application listener cwd mismatch")
        return {"phase": "ready", "role": role, "runId": run_id}

    def stop(self, run_id, term_timeout=15, kill_timeout=5, graceful_only=False):
        if not self.load(run_id):
            require(not any(self.processes.listeners(port) for port in ROLES.values()), "Unregistered application listener")
            return {"phase": "stopped", "runId": run_id}
        self.validate_all()  # Validate every role before the first signal.
        self.state["phase"] = "stopping"
        self.save()
        records = list(self.state["applications"].values())
        for record in records:
            if self.owned_group(record):
                self.processes.signal_group(record["identity"]["pgid"], signal.SIGTERM)
        deadline = self.clock() + term_timeout
        while any(self.processes.members(record["identity"]["pgid"]) for record in records):
            if self.clock() >= deadline:
                break
            self.sleep(0.1)
        require(not graceful_only or not any(self.processes.members(record["identity"]["pgid"]) for record in records),
                "Graceful stop incomplete; application marker retained without forced termination")
        for record in records:
            if self.owned_group(record):
                self.processes.signal_group(record["identity"]["pgid"], signal.SIGKILL)
        deadline = self.clock() + kill_timeout
        while any(self.processes.members(record["identity"]["pgid"]) for record in records):
            require(self.clock() < deadline, "Application group did not stop; marker retained")
            self.sleep(0.1)
        require(not any(self.processes.listeners(port) for port in ROLES.values()), "Application listener remains; marker retained")
        self.path.unlink()
        self.sync_directory()
        return {"phase": "stopped", "runId": run_id}


def supervise(role, nonce):
    """Remain the group leader while Maven/npm or any descendants are alive."""
    require(role in ROLES and re.fullmatch(r"[0-9a-f]{32}", nonce), "Invalid supervisor request")
    require(os.getpid() == os.getpgrp(), "Supervisor must own a new process group")
    stopping = False

    def requested_stop(_signal, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, requested_stop)
    signal.signal(signal.SIGINT, requested_stop)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    # EOF (including parent interruption) never starts an application.
    if sys.stdin.buffer.readline() != b"launch\n" or stopping:
        return
    command = ["./mvnw", "spring-boot:run"] if role == "backend" else ["npm", "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173"]
    child = subprocess.Popen(command, cwd=ROOT / role, env=dict(os.environ), stdin=subprocess.DEVNULL)
    processes = Processes()
    while True:
        child.poll()  # Reap the direct child, but retain ownership of grandchildren.
        if not set(processes.members(os.getpgrp())) - {os.getpid()}:
            return
        time.sleep(0.1)


# This fixed A227-03 entry point is a child of the JS resource owner. It never
# creates a second application state file or acquires a separate runtime lock.
OWNED_SCOPE = "A227-03"
OWNED_LINE_LIMIT = 32768
OWNED_SOURCES = (
    "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
    "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
    "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
    "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts",
    "frontend/package-lock.json", "frontend/node_modules/vite/package.json",
    "frontend/node_modules/vite/dist/node/index.js",
)


def owned_record(value, keys):
    require(type(value) is dict and set(value) == set(keys), "OWNED_INPUT_INVALID")
    return value


def owned_json(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "OWNED_INPUT_INVALID")
            result[key] = value
        return result
    try:
        return json.loads(raw, object_pairs_hook=unique,
                          parse_constant=lambda _value: (_ for _ in ()).throw(Refused("OWNED_INPUT_INVALID")))
    except (ValueError, UnicodeError) as error:
        raise Refused("OWNED_INPUT_INVALID") from error


def owned_payload(raw, role, run_id, nonce):
    require(role in ROLES and type(run_id) is str and
            re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", run_id)
            and type(nonce) is str and re.fullmatch(r"[0-9a-f]{32}", nonce), "OWNED_IDENTITY_INVALID")
    require(type(raw) is bytes and 0 < len(raw) <= OWNED_LINE_LIMIT and b"\n" not in raw and b"\r" not in raw,
            "OWNED_INPUT_INVALID")
    keys = ("version", "taskId", "runId", "role", "nonce", "descriptor", "toolchain", "backendFingerprint")
    value = owned_record(owned_json(raw), keys + (("password",) if role == "backend" else ()))
    require(type(value["version"]) is int and value["version"] == 1 and value["taskId"] == OWNED_SCOPE
            and value["runId"] == run_id and value["role"] == role and value["nonce"] == nonce,
            "OWNED_IDENTITY_INVALID")
    descriptor = owned_record(value["descriptor"], ("version", "kind", "taskId", "runId", "ports", "containers"))
    require(type(descriptor["version"]) is int and descriptor["version"] == 1
            and descriptor["kind"] == "jdy-regression-owned-http-ui" and descriptor["taskId"] == OWNED_SCOPE
            and descriptor["runId"] == run_id, "OWNED_DESCRIPTOR_INVALID")
    ports = owned_record(descriptor["ports"], ("api", "frontend", "postgres", "redis"))
    require(all(type(port) is int and 1024 <= port <= 65535 and port not in (8080, 5173, 5432, 6379)
                for port in ports.values()) and len(set(ports.values())) == 4, "OWNED_DESCRIPTOR_INVALID")
    containers = owned_record(descriptor["containers"], ("postgres", "redis"))
    require(all(type(item) is str and re.fullmatch(r"[0-9a-f]{64}", item) for item in containers.values())
            and containers["postgres"] != containers["redis"], "OWNED_DESCRIPTOR_INVALID")
    toolchain = owned_record(value["toolchain"], ("home", "javaHome", "cachedMaven", "nodeExecutable"))
    require(all(type(item) is str and item.startswith("/") and not re.search(r"[\x00-\x1f\x7f]", item)
                and str(Path(item)) == item and ".." not in Path(item).parts for item in toolchain.values()),
            "OWNED_TOOLCHAIN_INVALID")
    require(type(value["backendFingerprint"]) is str and re.fullmatch(r"[0-9a-f]{64}", value["backendFingerprint"]),
            "OWNED_FINGERPRINT_INVALID")
    if role == "backend":
        require(type(value["password"]) is str and re.fullmatch(r"[0-9a-f]{48}", value["password"]),
                "OWNED_CREDENTIAL_INVALID")
    return value


def owned_identity(metadata, kind):
    return {"device": metadata.st_dev, "inode": metadata.st_ino, "uid": metadata.st_uid, "kind": kind}


def owned_same_identity(metadata, expected, kind):
    return type(expected) is dict and all(expected.get(key) == value
                                         for key, value in owned_identity(metadata, kind).items())


def owned_directory(path, expected=None, private=False):
    require(path.is_relative_to(ROOT) and path != ROOT and ROOT.resolve() == ROOT, "OWNED_PATH_UNSAFE")
    current = ROOT
    for part in path.relative_to(ROOT).parts:
        current = current / part
        metadata = current.lstat()
        require(stat.S_ISDIR(metadata.st_mode) and metadata.st_uid == os.getuid(), "OWNED_PATH_UNSAFE")
    require(not private or metadata.st_mode & 0o077 == 0, "OWNED_PATH_UNSAFE")
    require(expected is None or owned_same_identity(metadata, expected, "directory"), "OWNED_DIRECTORY_CHANGED")
    return metadata


def owned_read(path, expected=None, limit=4 * 1024 * 1024):
    owned_directory(path.parent)
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(descriptor)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and before.st_nlink == 1
                and before.st_size <= limit, "OWNED_FILE_UNSAFE")
        with os.fdopen(descriptor, "rb", closefd=False) as stream:
            raw = stream.read(limit + 1)
        after = os.fstat(descriptor)
        current = path.lstat()
        fields = ("st_dev", "st_ino", "st_uid", "st_mode", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
        require(len(raw) <= limit and all(getattr(before, field) == getattr(after, field) == getattr(current, field)
                                         for field in fields), "OWNED_FILE_CHANGED")
        if expected is not None:
            require(owned_same_identity(before, expected, "file"), "OWNED_FILE_CHANGED")
            if "sha256" in expected:
                require(expected["sha256"] == hashlib.sha256(raw).hexdigest() and expected.get("nlink") == 1
                        and expected.get("size") == len(raw), "OWNED_FILE_CHANGED")
        return raw
    finally:
        os.close(descriptor)


def owned_process_snapshot():
    output = Processes().output(["/bin/ps", "-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="])
    rows = []
    for line in output.splitlines():
        match = re.fullmatch(r"\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)", line)
        if match and not match[4].startswith("Z"):
            rows.append({"pid": int(match[1]), "parentPid": int(match[2]), "pgid": int(match[3]),
                         "lstart": " ".join(match[5].split()),
                         "commandFingerprint": hashlib.sha256(match[6].encode()).hexdigest()})
    require(rows, "OWNED_PROCESS_UNPROVEN")
    return rows


def authorize_owned_launch(value, raw):
    """Recheck the JS owner's durable proof; input data alone grants no launch."""
    run_id, role = value["runId"], value["role"]
    scope_root = ROOT / "verification/runs" / OWNED_SCOPE
    run_root = scope_root / run_id
    owned_directory(run_root, private=True)
    state = owned_json(owned_read(run_root / "resources.json"))
    require(type(state) is dict and state.get("version") == 1 and state.get("owner") == OWNED_SCOPE
            and state.get("scope") == OWNED_SCOPE and state.get("runId") == run_id
            and state.get("root") == str(run_root) and type(state.get("rootIdentity")) is dict, "OWNED_RUN_UNPROVEN")
    owned_directory(run_root, state.get("rootIdentity"), private=True)
    rows = owned_process_snapshot()
    parent = next((row for row in rows if row["pid"] == os.getppid()), None)
    current = next((row for row in rows if row["pid"] == os.getpid()), None)
    require(parent is not None and parent == state.get("parent") and current is not None
            and current["parentPid"] == parent["pid"] and current["pgid"] == os.getpid(), "OWNED_PARENT_CHANGED")
    lease = state.get("lease")
    require(type(lease) is dict and lease.get("status") == "CREATED" and lease.get("scope") == OWNED_SCOPE
            and lease.get("runId") == run_id and lease.get("owner") == parent
            and type(lease.get("token")) is str
            and re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", lease["token"])
            and all(type(lease.get(key)) is dict for key in ("identity", "rootIdentity", "journalIdentity")),
            "OWNED_LEASE_UNPROVEN")
    owned_directory(scope_root, lease.get("rootIdentity"))
    live = owned_json(owned_read(scope_root / "active-run.json", lease.get("identity")))
    require(live == {"token": lease.get("token"), "runId": run_id, "owner": parent, "scope": OWNED_SCOPE,
                     "journalIdentity": lease.get("journalIdentity")}, "OWNED_LEASE_CHANGED")
    journal = owned_read(scope_root / "run-intents.ndjson", lease.get("journalIdentity"), 8 * 1024 * 1024)
    entries = [owned_json(line) for line in journal.splitlines() if line]
    require(all(type(entry) is dict for entry in entries), "OWNED_LEASE_CHANGED")
    registrations = [entry for entry in entries if entry.get("event") == "lease-created" and entry.get("runId") == run_id]
    require(len(registrations) == 1 and all(registrations[0].get(key) == lease.get(key)
            for key in ("token", "runId", "owner", "scope", "identity", "rootIdentity", "journalIdentity"))
            and not any(entry.get("event") in ("lease-release-intent", "lease-released")
                        and entry.get("token") == lease.get("token") for entry in entries), "OWNED_LEASE_CHANGED")
    created = [entry for entry in entries if entry.get("event") == "created" and entry.get("runId") == run_id]
    require(len(created) == 1 and created[0].get("scope") == OWNED_SCOPE
            and created[0].get("rootIdentity") == state["rootIdentity"], "OWNED_RUN_UNPROVEN")
    applications = state.get("ownedApplications")
    require(type(applications) is dict and applications.get("version") == 1 and applications.get("scope") == OWNED_SCOPE
            and applications.get("runId") == run_id and all(applications.get(key) == value[key]
                for key in ("descriptor", "toolchain", "backendFingerprint")), "OWNED_INPUT_UNREGISTERED")
    bindings = applications.get("sourceBinding")
    require(type(bindings) is list and len(bindings) == len(OWNED_SOURCES)
            and all(type(item) is dict and set(item) == {"path", "sha256"} for item in bindings)
            and tuple(item["path"] for item in bindings) == OWNED_SOURCES, "OWNED_SOURCE_UNPROVEN")
    for item in bindings:
        require(hashlib.sha256(owned_read(ROOT / item["path"])).hexdigest() == item["sha256"], "OWNED_SOURCE_CHANGED")
    resources = state.get("resources")
    require(type(resources) is list and all(type(item) is dict for item in resources), "OWNED_RESOURCE_UNPROVEN")
    for name in ("private", "tmp", "build", "vite-cache"):
        matches = [item for item in resources if item.get("relative") == name]
        require(len(matches) == 1 and matches[0].get("kind") == "tree" and matches[0].get("status") == "CREATED"
                and matches[0].get("scope") == OWNED_SCOPE and matches[0].get("owner") == run_id
                and type(matches[0].get("identity")) is dict, "OWNED_DIRECTORY_UNREGISTERED")
        owned_directory(run_root / name, matches[0].get("identity"), private=True)
    matches = [item for item in resources if item.get("relative") == f"application-{role}"]
    require(len(matches) == 1, "OWNED_PROCESS_UNREGISTERED")
    resource = matches[0]
    require(resource.get("kind") == "process" and resource.get("role") == role and resource.get("scope") == OWNED_SCOPE
            and resource.get("owner") == run_id and resource.get("status") == "CREATED" and resource.get("groupId") == os.getpid()
            and resource.get("nonce") == value["nonce"] and resource.get("launchIntent") is True
            and resource.get("launchPayloadSha256") == hashlib.sha256(raw).hexdigest(), "OWNED_PROCESS_UNREGISTERED")
    ledger = resource.get("ledger")
    require(type(ledger) is list and all(type(item) is dict for item in ledger), "OWNED_PROCESS_UNPROVEN")
    supervisors = [item for item in ledger if item.get("pid") == os.getpid()]
    require(len(supervisors) == 1 and supervisors[0].get("proof") == "root"
            and supervisors[0].get("parentPidAtProof") == parent["pid"] and supervisors[0].get("pgidAtProof") == os.getpid()
            and all(supervisors[0].get(key) == current[key] for key in ("lstart", "commandFingerprint")), "OWNED_PROCESS_UNPROVEN")
    identity = Processes().identity(os.getpid())
    require(identity and identity["pgid"] == os.getpid() and identity["cwd"] == str(ROOT / role)
            and str(SCRIPT) in identity["command"] and identity["command"].endswith(
                f" _owned-supervise {role} {run_id} {value['nonce']}"), "OWNED_PROCESS_UNPROVEN")
    log = resource.get("log")
    require(type(log) is dict and log.get("relative") == f"private/{role}.log", "OWNED_LOG_UNPROVEN")
    log_metadata = (run_root / log["relative"]).lstat()
    for observed in (log_metadata, os.fstat(1), os.fstat(2)):
        require(stat.S_ISREG(observed.st_mode) and observed.st_mode & 0o077 == 0 and observed.st_nlink == 1
                and observed.st_uid == os.getuid()
                and owned_same_identity(observed, {**log, "kind": "file"}, "file"), "OWNED_LOG_CHANGED")
    services = state.get("ownedRuntimeServices", {})
    require(type(services) is dict and services.get("scope") == OWNED_SCOPE and services.get("runId") == run_id and services.get("phase") == "READY",
            "OWNED_SERVICES_UNPROVEN")
    for service in ("postgres", "redis"):
        items = [item for item in resources if item.get("kind") == "container" and item.get("role") == service]
        require(len(items) == 1 and items[0].get("owner") == run_id and items[0].get("scope") == OWNED_SCOPE
                and items[0].get("status") == "CREATED" and items[0].get("pending") is None
                and items[0].get("id") == value["descriptor"]["containers"][service]
                and items[0].get("port") == value["descriptor"]["ports"][service], "OWNED_SERVICES_UNPROVEN")
    # Parent exit or lease release during the source checks cannot release a child.
    require(os.getppid() == parent["pid"] and next((row for row in owned_process_snapshot()
            if row["pid"] == parent["pid"]), None) == parent, "OWNED_PARENT_CHANGED")
    require(owned_json(owned_read(scope_root / "active-run.json", lease["identity"])) == live, "OWNED_LEASE_CHANGED")
    return run_root


def owned_command_environment(value, run_root):
    tools, ports = value["toolchain"], value["descriptor"]["ports"]
    environment = {"HOME": tools["home"], "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "C", "LC_ALL": "C",
                   "TMPDIR": str(run_root / "tmp"), "BLD_WEB_PORT": str(ports["frontend"]),
                   "BLD_API_BASE": f"http://127.0.0.1:{ports['api']}"}
    if value["role"] == "frontend":
        environment["LANG"] = "en_US.UTF-8"
        environment["LC_ALL"] = "en_US.UTF-8"
        return [tools["nodeExecutable"], str(ROOT / "scripts/helpers/regression-owned-vite.mjs")], environment
    temporary = f"../verification/runs/{OWNED_SCOPE}/{value['runId']}/tmp"
    environment.update({"JAVA_HOME": tools["javaHome"], "MAVEN_SKIP_RC": "true", "MAVEN_OPTS": f"-Djava.io.tmpdir={temporary}",
        "BLD_DB_URL": f"jdbc:postgresql://127.0.0.1:{ports['postgres']}/erp_platform", "BLD_DB_USERNAME": "erp_platform_runtime",
        "BLD_DB_PASSWORD": value["password"], "BLD_REDIS_HOST": "127.0.0.1", "BLD_REDIS_PORT": str(ports["redis"]),
        "SPRING_DATA_REDIS_DATABASE": "0",
        "BLD_SERVER_PORT": str(ports["api"]), "SERVER_PORT": str(ports["api"]), "SERVER_ADDRESS": "127.0.0.1",
        "SPRING_PROFILES_ACTIVE": "local", "BLD_DEV_BUILD_FINGERPRINT": value["backendFingerprint"],
        "BLD_TEST_INVENTORY_ADJUSTMENT_API_ENABLED": "true", "BLD_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS": "BLD-TEST"})
    return [tools["cachedMaven"], "-Powned-regression-runtime", "-o", "--no-transfer-progress", "-Dmaven.test.skip=true",
            f"-Dbld.build.directory={run_root / 'build'}", f"-Dspring-boot.run.jvmArguments=-Djava.io.tmpdir={temporary}",
            "spring-boot:run"], environment


def create_owned_group_reader():
    """Query this Darwin group in-process; never create an untracked ps child."""
    require(sys.platform == "darwin", "OWNED_GROUP_INSPECTION_FAILED")
    try:
        library = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True)
        list_group = library.proc_listpgrppids
        list_group.argtypes = (ctypes.c_int32, ctypes.c_void_p, ctypes.c_int)
        list_group.restype = ctypes.c_int
    except (OSError, AttributeError) as error:
        raise Refused("OWNED_GROUP_INSPECTION_FAILED") from error

    def members():
        pid, group = os.getpid(), os.getpgrp()
        require(pid > 1 and group == pid, "OWNED_GROUP_INSPECTION_FAILED")
        ctypes.set_errno(0)
        estimate = list_group(group, None, 0)
        require(type(estimate) is int and estimate > 0, "OWNED_GROUP_INSPECTION_FAILED")
        # The NULL query is only a capacity hint, potentially for all processes.
        # This wrapper returns PID counts, while its buffer size is in bytes.
        capacity = min(4096, max(64, estimate + 16))
        while True:
            buffer = (ctypes.c_int32 * capacity)()
            ctypes.set_errno(0)
            count = list_group(group, buffer, ctypes.sizeof(buffer))
            require(type(count) is int and 0 < count <= capacity, "OWNED_GROUP_INSPECTION_FAILED")
            if count == capacity:
                require(capacity < 4096, "OWNED_GROUP_INSPECTION_FAILED")
                capacity = min(4096, capacity * 2)
                continue
            observed = set(buffer[:count])
            require(len(observed) == count and all(item > 1 for item in observed) and pid in observed,
                    "OWNED_GROUP_INSPECTION_FAILED")
            # Do not discard zombies or uncertain identities. The owner still
            # reaps its direct child; other members must actually disappear.
            return observed

    return members


def owned_supervise(role, run_id, nonce):
    require(os.getpid() == os.getpgrp(), "OWNED_GROUP_UNPROVEN")
    channel = os.fstat(0)
    require(stat.S_ISFIFO(channel.st_mode) or stat.S_ISSOCK(channel.st_mode), "OWNED_INPUT_CHANNEL_UNPROVEN")
    stopping = False

    def requested_stop(_signal, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, requested_stop)
    signal.signal(signal.SIGINT, requested_stop)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    raw = sys.stdin.buffer.readline(OWNED_LINE_LIMIT + 2)
    if not raw or stopping:
        return
    require(raw.endswith(b"\n") and len(raw) <= OWNED_LINE_LIMIT + 1, "OWNED_INPUT_INVALID")
    value = owned_payload(raw[:-1], role, run_id, nonce)
    marker = sys.stdin.buffer.readline(8)
    if not marker or stopping:
        return
    require(marker == b"launch\n", "OWNED_LAUNCH_REFUSED")
    run_root = authorize_owned_launch(value, raw[:-1])
    if stopping:
        return
    command, environment = owned_command_environment(value, run_root)
    group_members = create_owned_group_reader()
    require(os.getpid() in group_members(), "OWNED_GROUP_INSPECTION_FAILED")
    if stopping:
        return
    child = subprocess.Popen(command, cwd=ROOT / role, env=environment, close_fds=True,
                             stdin=subprocess.PIPE if role == "frontend" else subprocess.DEVNULL)
    deferred_input_error = False
    deferred_inspection_error = False
    if role == "frontend":
        try:
            child.stdin.write(raw)  # Same bytes and digest, without a second protocol.
            child.stdin.flush()
        except (OSError, ValueError):
            deferred_input_error = True
        finally:
            try:
                child.stdin.close()
            except (OSError, ValueError):
                deferred_input_error = True
    while True:
        child.poll()
        try:
            members = set(group_members())
            require(os.getpid() in members, "OWNED_GROUP_INSPECTION_FAILED")
        except (Refused, OSError, ValueError, subprocess.SubprocessError):
            deferred_inspection_error = True
            time.sleep(0.1)
            continue
        if not members - {os.getpid()}:
            exit_code = child.wait(timeout=1)
            print(json.dumps({"ownedChildOutcome": {"code": exit_code, "stopping": stopping}}), flush=True)
            require(not deferred_input_error, "OWNED_FRONTEND_INPUT_FAILED")
            require(not deferred_inspection_error, "OWNED_GROUP_INSPECTION_FAILED")
            require(type(exit_code) is int and (exit_code == 0 or stopping and exit_code in (-signal.SIGTERM, 128 + signal.SIGTERM)),
                    "OWNED_APPLICATION_CHILD_FAILED")
            return
        time.sleep(0.1)


@contextmanager
def lock_file(path):
    descriptor = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "w") as stream:
        metadata = os.fstat(stream.fileno())
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == os.getuid()
                and metadata.st_nlink == 1 and metadata.st_mode & 0o077 == 0, "Unsafe application lock")
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def trusted_runtime_run_id(root):
    """Reuse the runtime's static ownership/checksum/schema checks, never Docker."""
    specification = importlib.util.spec_from_file_location("a207_runtime_state", root / "scripts/erp-isolated-runtime.py")
    runtime_module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(runtime_module)
    runtime = runtime_module.Runtime(root, None)
    try:
        require(runtime.load(), "No recorded isolated runtime")
    except runtime_module.Refused as error:
        raise Refused("Runtime state is not trusted; application marker retained") from error
    return runtime.state["runId"]


def main():
    if len(sys.argv) == 5 and sys.argv[1] == "_owned-supervise":
        owned_supervise(sys.argv[2], sys.argv[3], sys.argv[4])
        return
    if len(sys.argv) == 4 and sys.argv[1] == "_supervise":
        supervise(sys.argv[2], sys.argv[3])
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("start", "verify", "stop"))
    parser.add_argument("role", nargs="?", choices=tuple(ROLES))
    parser.add_argument("--graceful-only", action="store_true")
    arguments = parser.parse_args()
    require((arguments.action == "stop") == (arguments.role is None), "start/verify require a role; stop does not")
    require(not arguments.graceful_only or arguments.action == "stop", "graceful-only requires stop")
    applications = Applications(ROOT)
    for directory in (ROOT / "verification", applications.directory, ROOT / "verification/logs"):
        require(not directory.is_symlink(), "Refusing symlink artifact directory")
        directory.mkdir(mode=0o700, exist_ok=True)
        require(directory.is_dir() and directory.stat().st_uid == os.getuid(), "Unsafe application artifact directory")
    # Stopping owned applications must also work when PG/Docker is unhealthy.
    # Static runtime ownership is still validated under the same resource lock.
    if arguments.action == "stop":
        with lock_file(applications.directory / "isolated-runtime.lock"):
            with lock_file(applications.directory / "application-state.lock"):
                result = applications.stop(trusted_runtime_run_id(ROOT), graceful_only=arguments.graceful_only)
                print(json.dumps(result))
        return
    # The runtime manager takes the same lock. Verify before acquiring it, then
    # require the exact verified state to be unchanged while publishing a marker.
    runtime_path = applications.directory / "isolated-runtime-state.json"
    before = runtime_path.read_bytes()
    verification = subprocess.run([sys.executable, str(ROOT / "scripts/erp-isolated-runtime.py"), "verify"],
                                  capture_output=True, text=True, check=False)
    require(verification.returncode == 0, "Isolated runtime verification failed; application marker retained")
    runtime_state = json.loads(before)
    with lock_file(applications.directory / "isolated-runtime.lock"):
        require(runtime_path.read_bytes() == before, "Runtime changed after verification")
        with lock_file(applications.directory / "application-state.lock"):
            if arguments.action == "start":
                result = applications.start(arguments.role, runtime_state["runId"], clean_environment(os.environ, arguments.role))
            elif arguments.action == "verify":
                result = applications.verify(arguments.role, runtime_state["runId"])
            print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(json.dumps({"phase": "unknown", "error": str(error), "applicationMarkerRetained": True}), file=sys.stderr)
        sys.exit(1)

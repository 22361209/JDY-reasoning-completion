#!/usr/bin/env python3
"""Track only A207's two local application process groups, including startup."""
import argparse
from contextlib import contextmanager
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


def clean_environment(source):
    """No caller Spring/JVM/Node/shell injection reaches the applications."""
    require(source.get("HOME") and source.get("PATH") and source.get("JAVA_HOME"), "HOME/PATH/JAVA_HOME are required")
    fingerprint = source.get("JDY_DEV_BUILD_FINGERPRINT", "")
    require(re.fullmatch(r"[0-9a-f]{64}", fingerprint), "Missing build identity")
    return {
        "HOME": source["HOME"], "PATH": source["PATH"], "JAVA_HOME": source["JAVA_HOME"],
        "LANG": "C", "LC_ALL": "C", "MAVEN_SKIP_RC": "true",
        "JDY_DB_URL": "jdbc:postgresql://127.0.0.1:5432/jdy_erp", "JDY_DB_USERNAME": "jdy", "JDY_DB_PASSWORD": "jdy_dev",
        "SPRING_DATASOURCE_URL": "jdbc:postgresql://127.0.0.1:5432/jdy_erp", "SPRING_DATASOURCE_USERNAME": "jdy",
        "SPRING_DATASOURCE_PASSWORD": "jdy_dev", "JDY_REDIS_HOST": "127.0.0.1", "JDY_REDIS_PORT": "6379",
        "SPRING_DATA_REDIS_HOST": "127.0.0.1", "SPRING_DATA_REDIS_PORT": "6379", "SERVER_PORT": "8080",
        "JDY_SERVER_PORT": "8080", "JDY_WEB_PORT": "5173", "JDY_API_BASE": "http://127.0.0.1:8080",
        "SPRING_PROFILES_ACTIVE": "local", "JDY_DEV_BUILD_FINGERPRINT": fingerprint,
        "JDY_TEST_INVENTORY_ADJUSTMENT_API_ENABLED": "true",
        "JDY_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS": "BLD-TEST",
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
                result = applications.start(arguments.role, runtime_state["runId"], clean_environment(os.environ))
            elif arguments.action == "verify":
                result = applications.verify(arguments.role, runtime_state["runId"])
            print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(json.dumps({"phase": "unknown", "error": str(error), "applicationMarkerRetained": True}), file=sys.stderr)
        sys.exit(1)

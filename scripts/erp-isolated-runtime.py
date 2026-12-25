#!/usr/bin/env python3
"""A207's fixed local regression runtime; never reconciles Docker Compose services."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import uuid

# Each checked-out copy owns its state; a managed worktree must never consume
# the primary checkout's historical A207 state.
WORKSPACE = Path(__file__).resolve().parent.parent
DOCKER = Path("/Applications/Docker.app/Contents/Resources/bin/docker")
SOCKET = Path.home() / ".docker/run/docker.sock"
RUN_LABEL = "jdy.erp.isolated.run"
OWNER_LABEL = "jdy.erp.isolated.owner"
SPECS = {
    "postgres": {"name": "jdy-erp-postgres", "image": "postgres:16", "port": 5432,
                 "destination": "/var/lib/postgresql/data"},
    "redis": {"name": "jdy-erp-redis", "image": "redis:7", "port": 6379,
              "destination": "/data"},
}


class Refused(RuntimeError):
    pass


def require(condition, message):
    if not condition:
        raise Refused(message)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def checksum(state):
    return hashlib.sha256(canonical({k: v for k, v in state.items() if k != "checksum"})).hexdigest()


def port_open(port):
    # lsof also detects IPv6 and non-loopback listeners before any mutation.
    result = subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-t"],
                            capture_output=True, text=True, check=False)
    require(result.returncode in (0, 1), "Cannot establish listener ownership")
    return result.returncode == 0


class Docker:
    def command(self, args, env_extra=None):
        environment = os.environ.copy()
        for key in tuple(environment):
            if key.startswith("DOCKER_"):
                del environment[key]
        environment.update(env_extra or {})
        result = subprocess.run([str(DOCKER), "--host", f"unix://{SOCKET}", *args],
                                capture_output=True, text=True, env=environment,
                                timeout=90, check=False)
        # Do not echo argv, environment, or daemon error output containing supplied data.
        require(result.returncode == 0, f"Docker {args[0]} failed (exit {result.returncode}); state retained")
        return result.stdout.strip()

    def identity(self):
        exe, sock = DOCKER.lstat(), SOCKET.lstat()
        require(stat.S_ISREG(exe.st_mode) and exe.st_nlink == 1 and exe.st_uid == os.getuid(),
                "Docker Desktop executable is not the canonical owned regular file")
        require(stat.S_ISSOCK(sock.st_mode) and sock.st_nlink == 1 and sock.st_uid == os.getuid(),
                "Docker Desktop socket is not the canonical owned socket")
        daemon = json.loads(self.command(["info", "--format", "{{json .ID}} "]))
        require(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", daemon or ""),
                "Unexpected Docker daemon identity")
        return {"daemonId": daemon, "socket": [sock.st_dev, sock.st_ino],
                "executable": [exe.st_dev, exe.st_ino, exe.st_size,
                               hashlib.sha256(DOCKER.read_bytes()).hexdigest()]}

    def objects(self, kind):
        args = {"container": ["ps", "-aq", "--no-trunc"],
                "volume": ["volume", "ls", "-q"], "network": ["network", "ls", "-q", "--no-trunc"]}[kind]
        return self.command(args).splitlines()

    def inspect(self, kind, target):
        # Select safe fields in the Docker CLI itself: Config.Env is never read.
        fields = {
            "container": {"id": ".Id", "name": ".Name", "state": ".State", "mounts": ".Mounts",
                          "labels": ".Config.Labels", "image": ".Config.Image", "imageId": ".Image",
                          "privileged": ".HostConfig.Privileged", "pidMode": ".HostConfig.PidMode",
                          "ports": ".HostConfig.PortBindings", "networks": ".NetworkSettings.Networks",
                          "networkMode": ".HostConfig.NetworkMode"},
            "volume": {"name": ".Name", "createdAt": ".CreatedAt", "labels": ".Labels",
                       "driver": ".Driver", "mountpoint": ".Mountpoint"},
            "network": {"id": ".Id", "name": ".Name", "labels": ".Labels", "driver": ".Driver",
                        "containers": ".Containers"},
        }[kind]
        template = "{" + ",".join(json.dumps(k) + ":{{json " + v + "}}" for k, v in fields.items()) + "}"
        prefix = [] if kind == "container" else [kind]
        value = json.loads(self.command([*prefix, "inspect", "--format", template, target]))
        if kind == "container":
            value["name"] = value["name"].lstrip("/")
        value["labels"] = value.get("labels") or {}
        return value

    def find(self, kind, name):
        # Listing failure is not equivalent to object absence.
        for identifier in self.objects(kind):
            item = self.inspect(kind, identifier)
            if item["name"] == name or item.get("id") == name:
                return item
        return None


class Runtime:
    def __init__(self, root, docker, listener=port_open):
        self.root = Path(root).resolve()
        self.directory = self.root / "verification/a207"
        self.path = self.directory / "isolated-runtime-state.json"
        self.docker = docker
        self.listener = listener
        self.state = None

    def save(self):
        self.state["checksum"] = checksum(self.state)
        temporary = self.path.with_name(self.path.name + ".tmp")
        require(not temporary.exists() and not temporary.is_symlink(), "Unknown pending state file; recover manually")
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(canonical(self.state) + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, self.path)
        descriptor = os.open(self.directory, os.O_RDONLY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)

    def load(self):
        if not self.path.exists() and not self.path.is_symlink():
            return False
        metadata = self.path.lstat()
        require(stat.S_ISREG(metadata.st_mode) and metadata.st_uid == os.getuid()
                and metadata.st_nlink == 1 and metadata.st_mode & 0o077 == 0, "Unsafe state file")
        try:
            state = json.loads(self.path.read_text())
            require(isinstance(state, dict) and state.get("checksum") == checksum(state), "State checksum mismatch")
            require(state["version"] == 1 and state["workspace"] == str(self.root), "State belongs to another workspace/version")
            require(re.fullmatch(r"[0-9a-f]{32}", state["runId"]) is not None, "Invalid run identity")
            require(state["phase"] in {"preparing", "ready", "restoring", "restored"}, "Invalid runtime phase")
            require(set(state["originals"]) == set(SPECS) and set(state["containers"]) == set(SPECS)
                    and set(state["volumes"]) == set(SPECS), "Incomplete ownership state")
            for service, spec in SPECS.items():
                resource = state["containers"][service]
                require(resource["name"] == spec["name"], "Unexpected container target")
                require(resource["id"] is None or re.fullmatch(r"[0-9a-f]{64}", resource["id"]), "Invalid container ID")
                require(state["volumes"][service]["name"] == f"jdy-a207-{state['runId']}-{service}", "Unexpected volume target")
                original = state["originals"][service]
                if original:
                    require(original["snapshot"]["name"] == spec["name"]
                            and re.fullmatch(r"[0-9a-f]{64}", original["snapshot"]["id"])
                            and original["backupName"] == f"{spec['name']}-a207-preserved-{state['runId']}",
                            "Invalid original ownership")
                    require(original["snapshot"]["state"]["Status"] in {"created", "exited"}
                            and original["snapshot"]["state"]["Running"] is False, "Invalid original stopped state")
            require(state["network"]["name"] == f"jdy-a207-{state['runId']}", "Unexpected network target")
            require(state["network"]["id"] is None or re.fullmatch(r"[0-9a-f]{64}", state["network"]["id"]), "Invalid network ID")
        except (ValueError, KeyError, TypeError) as error:
            raise Refused("Invalid or incomplete state; no resources changed") from error
        self.state = state
        return True

    def identity(self):
        require(self.docker.identity() == self.state["docker"], "Docker endpoint/daemon changed; refusing resource operations")

    def labels(self):
        return {RUN_LABEL: self.state["runId"], OWNER_LABEL: "A207"}

    def owned(self, item):
        require(all(item["labels"].get(k) == v for k, v in self.labels().items()), "Resource does not belong to this run")

    def volume(self, service, allow_missing=False):
        record = self.state["volumes"][service]
        actual = self.docker.find("volume", record["name"])
        if record.get("removed"):
            require(actual is None, "Removed volume name was reused")
            return None
        if not record["snapshot"]:
            require(actual is None, "Unrecorded volume exists; explicit pending recovery required")
            return None
        require(actual is not None or allow_missing, "Recorded volume disappeared")
        if actual:
            self.owned(actual)
            require(actual == record["snapshot"], "Volume identity changed")
        return actual

    def network(self):
        record = self.state["network"]
        actual = self.docker.find("network", record["name"])
        if record.get("removed"):
            require(actual is None, "Removed network name was reused")
            return None
        if not record["id"]:
            require(actual is None, "Unrecorded network exists; explicit pending recovery required")
            return None
        require(actual is not None and actual["id"] == record["id"], "Network identity changed")
        self.owned(actual)
        require(actual["driver"] == "bridge", "Network driver changed")
        owned_ids = {v["id"] for v in self.state["containers"].values() if v["id"] and not v["removed"]}
        require(set(actual.get("containers") or {}) <= owned_ids, "Foreign container attached to owned network")
        return actual

    def original(self, service):
        record = self.state["originals"][service]
        if not record:
            return None
        expected = record["snapshot"]
        actual = self.docker.find("container", expected["id"])
        require(actual is not None and actual["id"] == expected["id"], "Preserved original disappeared")
        require(actual["name"] in {expected["name"], record["backupName"]}, "Original name changed unexpectedly")
        for key in ("mounts", "labels", "image", "imageId", "ports", "privileged", "pidMode", "networkMode"):
            require(actual[key] == expected[key], "Preserved original identity changed")
        require(actual["state"] == expected["state"], "Preserved original runtime state changed")
        return actual

    def container(self, service):
        record, spec = self.state["containers"][service], SPECS[service]
        actual = self.docker.find("container", record["id"] or record["name"])
        if record["removed"]:
            require(actual is None, "Removed container ID unexpectedly exists")
            return None
        if not record["id"]:
            original = self.state["originals"][service]
            require(actual is None or (original and actual["id"] == original["snapshot"]["id"]),
                    "Unrecorded standard container exists; explicit pending recovery required")
            return None
        require(actual is not None and actual["id"] == record["id"] and actual["name"] == spec["name"],
                "Owned container was replaced or renamed")
        self.owned(actual)
        for key, value in {"com.docker.compose.project": "infra", "com.docker.compose.service": service,
                           "com.docker.compose.oneoff": "False"}.items():
            require(actual["labels"].get(key) == value, "Standard regression labels changed")
        require(actual["image"] == spec["image"] and actual["imageId"] == record["imageId"], "Container image changed")
        require(not actual["privileged"] and actual["pidMode"] == "", "Unsafe container process configuration")
        require(actual["ports"] == {f"{spec['port']}/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(spec["port"])}]},
                "Container port bindings changed")
        mounts = actual["mounts"]
        if service == "postgres":
            binds = [m for m in mounts if m["Type"] == "bind"]
            expected = {(str(self.root / "scripts/dbpt"), "/docker-entrypoint-initdb.d/dbpt", False),
                        (str(self.root / "scripts/dbpt/init.sh"), "/docker-entrypoint-initdb.d/01-init.sh", False)}
            require(len(binds) == 2 and {(m["Source"], m["Destination"], m["RW"]) for m in binds} == expected,
                    "Unexpected init scripts")
            mounts = [m for m in mounts if m["Type"] != "bind"]
        require(len(mounts) == 1 and mounts[0].get("Type") == "volume"
                and mounts[0].get("Name") == self.state["volumes"][service]["name"]
                and mounts[0].get("Destination") == spec["destination"] and mounts[0].get("RW") is True,
                "Container mounts are not the recorded new volume")
        networks = actual["networks"]
        expected_network = self.state["network"]
        network_ids = {expected_network["id"]}
        if actual["state"]["Status"] == "created":
            network_ids.add("")  # Docker has not allocated the endpoint until start.
        require(actual["networkMode"] == expected_network["id"]
                and set(networks) == {expected_network["name"]}
                and networks[expected_network["name"]]["NetworkID"] in network_ids,
                "Container network changed")
        require(actual["state"]["Status"] in {"created", "running", "exited"}
                and not any(actual["state"].get(k) for k in ("Paused", "Restarting", "Dead")), "Unknown container state")
        if record.get("startedAt"):
            require(actual["state"]["StartedAt"] == record["startedAt"], "Container restarted since capture")
        return actual

    def validate(self):
        self.identity()
        # Read and validate every resource before the first restore mutation.
        for service in SPECS:
            self.original(service)
            self.volume(service)
            self.container(service)
        self.network()
        for service, spec in SPECS.items():
            occupant = self.docker.find("container", spec["name"])
            permitted = {self.state["containers"][service]["id"]}
            original = self.state["originals"][service]
            if original:
                permitted.add(original["snapshot"]["id"])
            require(occupant is None or occupant["id"] in permitted, "Unknown container occupies standard name")

    def mutate(self, action, kind, key, arguments, update, env_extra=None):
        self.identity()
        require(self.state["pending"] is None, "Pending mutation requires explicit recovery")
        self.state["pending"] = {"action": action, "kind": kind, "key": key}
        self.save()  # Write-ahead intent is durable before invoking Docker.
        self.docker.command(arguments, env_extra)
        update()
        self.state["pending"] = None
        self.save()

    def prepare(self):
        password = os.environ.get("BLD_DB_PASSWORD", "")
        require(all(os.environ.get(k,"").strip() for k in ("BLD_INIT_DB_PASSWORD","BLD_MAINTENANCE_DB_PASSWORD")), "Missing database credentials")
        require(password.strip(), "Set BLD_DB_PASSWORD before prepare (see README.md)")
        if self.load():
            require(self.state["phase"] == "ready" and self.state["pending"] is None,
                    "Existing run is not ready; use restore (with --recover-pending after interruption)")
            return self.verify()
        identity = self.docker.identity()
        require(not any(self.listener(p) for p in (5432, 6379, 8080, 5173)), "Required port is already occupied")
        all_containers = [self.docker.inspect("container", x) for x in self.docker.objects("container")]
        all_volumes = [self.docker.inspect("volume", x) for x in self.docker.objects("volume")]
        run_id = uuid.uuid4().hex
        originals = {}
        for service, spec in SPECS.items():
            matches = [c for c in all_containers if c["name"] == spec["name"]]
            require(len(matches) <= 1, "Ambiguous original container")
            original = matches[0] if matches else None
            if original:
                require(original["state"].get("Status") in {"created", "exited"}
                        and original["state"].get("Running") is False
                        and not any(original["state"].get(k) for k in ("Paused", "Restarting", "Dead")),
                        "Original standard container must be stopped with a known state")
            originals[service] = {"snapshot": original, "backupName": f"{spec['name']}-a207-preserved-{run_id}"} if original else None
        self.state = {"version": 1, "workspace": str(self.root), "runId": run_id, "phase": "preparing",
                      "docker": identity, "pending": None, "originals": originals,
                      "inventory": {"containers": all_containers, "volumes": all_volumes},
                      "volumes": {s: {"name": f"jdy-a207-{run_id}-{s}", "snapshot": None, "removed": False} for s in SPECS},
                      "network": {"name": f"jdy-a207-{run_id}", "id": None, "removed": False},
                      "containers": {s: {"name": v["name"], "id": None, "imageId": None, "startedAt": None, "removed": False} for s, v in SPECS.items()}}
        self.save()
        for service, record in originals.items():
            if record:
                self.original(service)
                require(self.docker.find("container", record["backupName"]) is None, "Preservation name already exists")
                self.mutate("rename", "original", service,
                            ["rename", record["snapshot"]["id"], record["backupName"]], lambda: None)
        label_args = [piece for k, v in self.labels().items() for piece in ("--label", f"{k}={v}")]
        for service, record in self.state["volumes"].items():
            require(self.docker.find("volume", record["name"]) is None, "New volume name already exists")
            self.mutate("create", "volume", service, ["volume", "create", *label_args, record["name"]],
                        lambda r=record: r.update(snapshot=self.docker.inspect("volume", r["name"])))
        network = self.state["network"]
        require(self.docker.find("network", network["name"]) is None, "New network name already exists")
        self.mutate("create", "network", "network", ["network", "create", "--driver", "bridge", *label_args, network["name"]],
                    lambda: network.update(id=self.docker.inspect("network", network["name"])["id"]))
        for service, spec in SPECS.items():
            record = self.state["containers"][service]
            require(self.docker.find("container", spec["name"]) is None, "Standard container name was taken")
            arguments = ["create", "--name", spec["name"], *label_args,
                         "--label", "com.docker.compose.project=infra", "--label", f"com.docker.compose.service={service}",
                         "--label", "com.docker.compose.oneoff=False", "--network", network["id"],
                         "--mount", f"type=volume,source={self.state['volumes'][service]['name']},target={spec['destination']}",
                         "--publish", f"127.0.0.1:{spec['port']}:{spec['port']}",
                         "--health-interval", "2s", "--health-timeout", "5s", "--health-retries", "30"]
            env_extra = None
            if service == "postgres":
                arguments += ["--env", "POSTGRES_USER=postgres", "--env", "POSTGRES_DB=postgres",
                              "--env", "BLD_DB_PASSWORD", "--env", "BLD_MAINTENANCE_DB_PASSWORD",
                              "--mount", f"type=bind,source={self.root}/scripts/dbpt,target=/docker-entrypoint-initdb.d/dbpt,readonly",
                              "--mount", f"type=bind,source={self.root}/scripts/dbpt/init.sh,target=/docker-entrypoint-initdb.d/01-init.sh,readonly", "--env", "POSTGRES_PASSWORD",
                              "--health-cmd", "pg_isready -h 127.0.0.1 -U postgres -d postgres", spec["image"]]
                env_extra = {"POSTGRES_PASSWORD": os.environ["BLD_INIT_DB_PASSWORD"], "BLD_DB_PASSWORD": password,
                             "BLD_MAINTENANCE_DB_PASSWORD": os.environ["BLD_MAINTENANCE_DB_PASSWORD"]}
            else:
                arguments += ["--health-cmd", "redis-cli ping", spec["image"], "redis-server", "--save", "", "--appendonly", "no"]
            def capture(r=record):
                item = self.docker.inspect("container", r["name"])
                r.update(id=item["id"], imageId=item["imageId"])
            self.mutate("create", "container", service, arguments, capture, env_extra)
            self.container(service)
            self.mutate("start", "container", service, ["start", record["id"]],
                        lambda r=record: r.update(startedAt=self.docker.inspect("container", r["id"])["state"]["StartedAt"]))
            deadline = time.monotonic() + 75
            while True:
                current = self.container(service)
                if current["state"].get("Health", {}).get("Status") == "healthy":
                    break
                require(time.monotonic() < deadline and current["state"]["Running"], "Owned service failed health readiness; state retained")
                time.sleep(0.5)
        self.state["phase"] = "ready"
        self.save()
        return self.verify()

    def verify(self):
        require(self.load() and self.state["phase"] == "ready" and self.state["pending"] is None, "Runtime is not ready")
        self.validate()
        for service in SPECS:
            item = self.container(service)
            require(item and item["state"]["Running"] and item["state"].get("Health", {}).get("Status") == "healthy",
                    "Owned service is not healthy and running")
        return self.summary(True)

    def recover_pending(self):
        pending = self.state["pending"]
        if not pending:
            return
        self.identity()
        action, kind, key = pending["action"], pending["kind"], pending["key"]
        require(action in {"create", "rename", "start", "stop", "remove"}
                and kind in {"volume", "network", "container", "original"}, "Unknown pending operation")
        if action == "create":
            record = self.state["network"] if kind == "network" else self.state[kind + "s"][key]
            actual = self.docker.find(kind, record["name"])
            if actual:
                self.owned(actual)
                if kind == "volume":
                    record["snapshot"] = actual
                elif kind == "network":
                    record["id"] = actual["id"]
                else:
                    record.update(id=actual["id"], imageId=actual["imageId"])
        elif action == "start":
            record = self.state["containers"][key]
            actual = self.docker.find("container", record["id"])
            require(actual is not None, "Pending start target disappeared")
            record["startedAt"] = actual["state"]["StartedAt"] if actual["state"]["Running"] else None
        elif action == "remove":
            record = self.state["network"] if kind == "network" else self.state[kind + "s"][key]
            if self.docker.find(kind, record.get("id") or record["name"]) is None:
                record["removed"] = True
        self.state["pending"] = None
        self.validate()  # Explicit recovery never adopts an object with mismatched shape.
        self.save()

    def restore(self, purge_volumes=False, recover_pending=False):
        require(self.load(), "No recorded run to restore")
        self.identity()
        application_state = self.directory / "application-state.json"
        require(not application_state.exists() and not application_state.is_symlink(),
                "Stop the registered application launchers and descendants before restoring containers")
        require(not any(self.listener(p) for p in (8080, 5173)), "Stop owned application listeners before restore")
        require(self.state["pending"] is None or recover_pending, "Pending operation: rerun restore --recover-pending")
        if recover_pending:
            self.recover_pending()
        self.validate()
        self.state["phase"] = "restoring"
        self.save()
        for service, record in self.state["containers"].items():
            actual = self.container(service)
            if actual:
                if actual["state"]["Running"]:
                    self.mutate("stop", "container", service, ["stop", "--time", "-1", record["id"]], lambda: None)
                self.container(service)
                self.mutate("remove", "container", service, ["rm", record["id"]], lambda r=record: r.update(removed=True))
        network = self.state["network"]
        if self.network():
            self.mutate("remove", "network", "network", ["network", "rm", network["id"]], lambda: network.update(removed=True))
        if purge_volumes:
            for service, record in self.state["volumes"].items():
                if self.volume(service):
                    self.mutate("remove", "volume", service, ["volume", "rm", record["name"]], lambda r=record: r.update(removed=True))
        for service, record in self.state["originals"].items():
            if record:
                actual = self.original(service)
                if actual["name"] != record["snapshot"]["name"]:
                    require(self.docker.find("container", record["snapshot"]["name"]) is None, "Cannot overwrite standard-name occupant")
                    self.mutate("rename", "original", service,
                                ["rename", actual["id"], record["snapshot"]["name"]], lambda: None)
        self.validate()
        self.state["phase"] = "restored"
        self.save()
        return self.summary(True)

    def summary(self, verified=False):
        return {"phase": self.state["phase"] if self.state else "absent", "runId": self.state["runId"] if self.state else None,
                "statePath": str(self.path), "verified": verified,
                "pending": self.state["pending"] if self.state else None}

    def status(self):
        if not self.load():
            return self.summary()
        if self.state["pending"]:
            self.identity()
            return self.summary(False)
        self.validate()
        return self.summary(True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "verify", "status", "restore"))
    parser.add_argument("--purge-volumes", action="store_true", help="restore only: delete this run's new volumes")
    parser.add_argument("--recover-pending", action="store_true", help="restore only: reconcile a recorded interrupted operation")
    args = parser.parse_args()
    require(args.action == "restore" or not (args.purge_volumes or args.recover_pending), "Recovery flags require restore")
    require(Path(__file__).resolve().parent.parent == WORKSPACE and WORKSPACE.resolve() == WORKSPACE,
            "This runtime manager is restricted to the recorded project workspace")
    runtime = Runtime(WORKSPACE, Docker())
    for directory in (WORKSPACE / "verification", runtime.directory):
        require(not directory.is_symlink(), "Refusing symlink artifact directory")
        directory.mkdir(mode=0o700, exist_ok=True)
        require(directory.is_dir() and directory.stat().st_uid == os.getuid(), "Unsafe artifact directory")
    descriptor = os.open(runtime.directory / "isolated-runtime.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = runtime.restore(args.purge_volumes, args.recover_pending) if args.action == "restore" else getattr(runtime, args.action)()
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (Refused, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(json.dumps({"phase": "unknown", "error": str(error), "changedStateMayRequireRecovery": True}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)

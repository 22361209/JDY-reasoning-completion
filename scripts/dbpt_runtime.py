"""Disposable DBPT services. Trust only an exact Docker ID with this run's label."""
import base64
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
LABEL = "com.bld.dbpt.run"
SERVICES = {"pg": (5432, "/var/lib/postgresql/data"), "redis": (6379, "/data")}


_defer_depth = 0
_defer_pending = []


@contextmanager
def deferred_signals():
    """Only the outermost main-thread cleanup may deliver a deferred signal."""
    global _defer_depth
    if _defer_depth:
        _defer_depth += 1
        try:
            yield
        finally:
            _defer_depth -= 1
        return

    handlers = {}
    try:
        for sig in (signal.SIGINT, signal.SIGTERM):
            handlers[sig] = signal.signal(sig, lambda num, _: _defer_pending.append(num))
        _defer_depth = 1
        yield
    finally:
        _defer_depth = 0
        for sig, handler in handlers.items():
            signal.signal(sig, handler)
        pending = _defer_pending[0] if _defer_pending else None
        _defer_pending.clear()
    if pending is not None:
        raise SystemExit(128 + pending)


def stop_group(child, term_timeout=10.0, kill_timeout=5.0):
    stop_groups([child], term_timeout, kill_timeout)


def stop_groups(children, term_timeout=1.0, kill_timeout=2.0, *, orphans=()):
    """Broadcast first. Each escalation has one deadline across all groups."""
    pending = {child.pid: child for child in children}
    pending.update(dict.fromkeys(orphans))
    for pgid in pending:
        if not pgid or pgid <= 1 or pgid == os.getpgrp():
            raise RuntimeError(f"Unsafe DBPT pgid={pgid}")

    def send(pgid, sig):
        try:
            os.killpg(pgid, sig)
        except ProcessLookupError:
            return False
        except PermissionError:
            pass  # No permission is not proof of exit.
        return True

    def active():
        for pgid, child in list(pending.items()):
            exited = child is None or child.poll() is not None
            if not send(pgid, 0) and exited:
                del pending[pgid]
        return bool(pending)

    primary = sys.exc_info()[1]
    try:
        with deferred_signals():
            for sig, timeout in ((signal.SIGTERM, term_timeout), (signal.SIGKILL, kill_timeout)):
                if not active():
                    break
                deadline = time.monotonic() + timeout
                for pgid in pending:
                    send(pgid, sig)
                while active():
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    time.sleep(min(.05, remaining))
                else:
                    break
            if pending:
                raise RuntimeError(f"DBPT pgid={','.join(map(str, pending))} timed out after SIGTERM and SIGKILL")
    except SystemExit:
        if primary is None:
            raise


# An unlinked file inherited only by trusted launchers. Do not parse group
# identities from subprocess logs or pass the descriptor to application code.
_owner_fd = None


@contextmanager
def resource_owner():
    global _owner_fd
    raw = os.environ.pop("DBPT_OWNER_FD", None)
    if raw is None:
        yield
        return
    fd = int(raw)
    require(fd > 2 and _owner_fd is None, "Invalid owner channel")
    os.set_inheritable(fd, False)
    _owner_fd = fd
    try:
        event("begin", os.getpid())
        try:
            yield
        finally:
            event("end", os.getpid())
    finally:
        _owner_fd = None
        os.close(fd)


def inherit_owner(env):
    if _owner_fd is None:
        return ()
    env["DBPT_OWNER_FD"] = str(_owner_fd)
    return (_owner_fd,)


def event(*fields):
    write_record(_owner_fd, *fields)


def write_record(fd, *fields):
    if fd is not None:
        line = (" ".join(map(str, fields)) + "\n").encode("ascii")
        require(os.write(fd, line) == len(line), "Incomplete resource record")


def reap_registered(children, term_timeout=1.0, kill_timeout=2.0):
    primary = sys.exc_info()[1]
    try:
        with deferred_signals():
            stop_groups(children, term_timeout, kill_timeout)
            for proc in children:
                event("gone", proc.pid)
    except BaseException as error:
        if primary is None:
            raise
        primary.add_note("Group cleanup: " + type(error).__name__)


def audit_owner(stream, pid, report, *, groups_only=False):
    """Recover registered descendant groups even after an uncatchable owner exit."""
    stream.seek(0)
    owners, groups, resources = set(), set(), {}
    report.update(clean=False, groups=[], services=[])
    valid = groups_only
    data = stream.read()
    if not data.endswith(b"\n") and (data or not groups_only):
        report["incomplete"] = True
    for line in data.decode("ascii", errors="replace").split("\n")[:-1]:
        match = re.fullmatch(r"(begin|end|group|gone) ([1-9][0-9]{0,9})", line)
        if match:
            action, number = match[1], int(match[2])
            if groups_only and action not in ("group", "gone"):
                report["incomplete"] = True
                continue
            current = owners if action in ("begin", "end") else groups
            if action in ("begin", "group"):
                if number in current:
                    report["incomplete"] = True
                if action == "begin" and number == pid:
                    valid = True
                current.add(number)
                if action == "group":
                    report["groups"].append(number)
            else:
                if number not in current:
                    report["incomplete"] = True
                current.discard(number)
            continue
        if not groups_only and line == "fixture-cleanup-failed":
            report.update(incomplete=True, fixtureCleanupFailed=True)
            continue
        if groups_only:
            report["incomplete"] = True
            continue  # A fixture ledger cannot initiate Docker probes.
        match = re.fullmatch(r"(intent|created|volume|removed) (pg|redis) ([a-f0-9]{32})(?: ([a-f0-9]{64}))?", line)
        if not match:
            report["incomplete"] = True
            continue
        action, kind, run, value = match.groups()
        key = (kind, run)
        if action == "intent":
            if value or key in resources:
                report["incomplete"] = True
            resources[key] = dict(service=kind, run=run)
            report["services"].append(resources[key])
        elif key not in resources or not value:
            report["incomplete"] = True
        elif action == "created" and "id" not in resources[key]:
            resources[key]["id"] = value
        elif action == "volume" and "id" in resources[key] and "volume" not in resources[key]:
            resources[key]["volume"] = value
        elif (action == "removed" and resources[key].get("id") == value and "volume" in resources[key]
              and not resources[key].get("removed")):
            resources[key]["removed"] = True
        else:
            report["incomplete"] = True
    if groups:
        report["unconfirmedGroups"] = sorted(groups)
        try:
            stop_groups([], orphans=groups)
        except (OSError, RuntimeError) as error:
            report.update(incomplete=True, orphanError=type(error).__name__)
    for pgid in set(report["groups"]) - groups:
        try:
            os.killpg(pgid, 0)
        except ProcessLookupError:
            continue
        except PermissionError as error:
            report.setdefault("probeErrors", {})[str(pgid)] = type(error).__name__
        report["incomplete"] = True  # Never signal an already released identity.
    # Independently verify absence after launcher and descendant teardown.
    if resources:
        containers = set(docker("ps", "-a", "--no-trunc", "--format", "{{.ID}}", timeout=10).splitlines())
        volumes = set(docker("volume", "ls", "--format", "{{.Name}}", timeout=10).splitlines())
        for row in report["services"]:
            row["absent"] = bool(row.get("removed") and row.get("volume")
                                 and row["id"] not in containers and row["volume"] not in volumes)
    report["clean"] = bool(valid and not owners and not groups and not report.get("incomplete")
                           and all(row["absent"] for row in report["services"]))


def runtime():
    # Mutation harness copies import this module without provisioning Docker.
    def unique(pairs):
        require(len(dict(pairs)) == len(pairs), "Duplicate runtime key")
        return dict(pairs)

    def keys(obj, names):
        require(type(obj) is dict and set(obj) == set(names.split()), "Runtime keys")

    cfg = json.loads((ROOT / "config/test-runtime.json").read_text(), object_pairs_hook=unique)
    keys(cfg, "runner node npm jdk vendors maven python playwright chromium platforms pg redis postgres limitsMiB expected")
    for name in ("node", "npm", "maven", "playwright"):
        require(type(cfg[name]) is str and re.fullmatch(r"\d+\.\d+\.\d+", cfg[name]), "Runtime version")
    require(cfg["runner"] == "ubuntu-24.04" and type(cfg["jdk"]) is int and cfg["jdk"] == 21
            and type(cfg["chromium"]) is str and cfg["chromium"].isdecimal()
            and cfg["vendors"] == {"ci": ["Temurin"], "macOS": ["Homebrew", "Temurin"]}
            and cfg["python"] == [3, 11] and all(type(n) is int for n in cfg["python"]), "Runtime toolchain")
    require(cfg["platforms"] == ["linux/amd64", "linux/arm64"], "Runtime platforms")
    for kind, tag, limit in (("pg", "postgres:16", 768), ("redis", "redis:7", 128)):
        spec = cfg[kind]
        keys(spec, "image memoryMiB")
        require(type(spec["image"]) is str and re.fullmatch(tag + r"@sha256:[a-f0-9]{64}", spec["image"]),
                "Runtime image")
        require(type(spec["memoryMiB"]) is int and spec["memoryMiB"] == limit, "Runtime memory")
    require(cfg["postgres"] == dict(shared_buffers="48MB", work_mem="2MB", max_connections="200",
            max_wal_size="512MB", fsync="on", full_page_writes="on", synchronous_commit="on"), "Runtime postgres")
    keys(cfg["limitsMiB"], "hostDisk dockerDisk jvm node chrome")
    keys(cfg["expected"], "classes cases nodeFiles nodeTests")
    for group in ("limitsMiB", "expected"):
        require(all(type(n) is int and n > 0 for n in cfg[group].values()), "Runtime counts")
    return cfg


def service_spec(kind):
    config = runtime()[kind]
    port, path = SERVICES[kind]
    return config["image"], port, config["memoryMiB"], path


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def clean_options():
    prefixes = ("SPRING_", "MAVEN_", "MVNW_", "JDY_SECURITY_PASSWORD_RESET_REDIS_", "BLD_SECURITY_PASSWORD_RESET_REDIS_")
    for name in tuple(os.environ):
        if name.startswith(prefixes) or name in ("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS"):
            del os.environ[name]
    os.environ["MAVEN_SKIP_RC"] = "true"


def docker(*args, env=None, timeout=None):
    result = subprocess.run(["docker", *args], env=env, capture_output=True, text=True, timeout=timeout)
    require(result.returncode == 0, f"Docker {args[0]} failed")
    return result.stdout.strip()


def port_number(port):
    require(re.fullmatch("[1-9][0-9]{4}", port) and int(port) <= 65535,
            "Expected five-digit dynamic port")
    return port


def check_url(url, database, port):
    require(database in ("erp_platform", "outsourcing_baseline"), "Unexpected database")
    require(url in {f"jdbc:postgresql://{host}:{port_number(port)}/{database}"
                    for host in ("127.0.0.1", "localhost")}, "Wrong isolated database URL")


def inspect_owned(cid, run_id, kind):
    require(re.fullmatch("[a-f0-9]{64}", cid) and re.fullmatch("[a-f0-9]{32}", run_id),
            "Missing exact DBPT identity")
    image, _, memory, path = service_spec(kind)
    info, = json.loads(docker("inspect", "--type", "container", cid))
    host = info["HostConfig"]
    require(info["Id"] == cid and info["Config"]["Labels"].get(LABEL) == run_id
            and info["Config"]["Image"] == image and host["Memory"] == memory * 1024**2
            and not host.get("Tmpfs"), "Container identity or budget drift")
    mounts = [m for m in info["Mounts"] if m["Destination"] == path]
    require(len(mounts) == 1 and mounts[0]["Type"] == "volume"
            and mounts[0]["RW"] and re.fullmatch("[a-f0-9]{64}", mounts[0]["Name"]),
            "Expected anonymous disk volume")
    return info, mounts[0]["Name"]


def mapped_port(info, kind):
    ports = (info.get("NetworkSettings") or {}).get("Ports") or {}
    key = f"{SERVICES[kind][0]}/tcp"
    bindings = ports.get(key) if isinstance(ports, dict) else None
    require(info["State"].get("Running") is True and isinstance(bindings, list)
            and set(ports) == {key} and len(bindings) == 1 and isinstance(bindings[0], dict)
            and bindings[0].get("HostIp") == "127.0.0.1"
            and isinstance(bindings[0].get("HostPort"), str), "Unexpected Docker mapping")
    return port_number(bindings[0]["HostPort"])


def wait_mapping(cid, run_id, kind, volume, info, timeout=5.0):
    deadline = time.monotonic() + timeout
    while True:
        state = info["State"]
        if (state.get("Status") in ("exited", "dead", "removing") or state.get("OOMKilled")
                or (state.get("Running") is False and state.get("ExitCode") not in (None, 0))):
            break
        try:
            return mapped_port(info, kind)
        except RuntimeError:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            time.sleep(min(.1, remaining))
        info, current = inspect_owned(cid, run_id, kind)
        require(volume == current, "Volume drift at startup")
    # Never serialize an inspect response or exception carrying Config.Env.
    safe = {key: state.get(key) for key in ("Status", "Running", "ExitCode", "OOMKilled")}
    ports = (info.get("NetworkSettings") or {}).get("Ports") or {}
    bindings = {key: [{k: item.get(k) for k in ("HostIp", "HostPort")}
                      for item in (values if isinstance(values, list) else []) if isinstance(item, dict)]
                for key, values in ports.items()} if isinstance(ports, dict) else {}
    raise RuntimeError("Unexpected Docker mapping " + json.dumps({"State": safe, "Ports": bindings}))


def verify_environment(env):
    run_id = env["DBPT_RUN_ID"]
    for kind in SERVICES:
        prefix = "DBPT_" + kind.upper()
        info, volume = inspect_owned(env[prefix + "_ID"], run_id, kind)
        require(volume == env[prefix + "_VOLUME"] and
                mapped_port(info, kind) == env[prefix + "_PORT"], "Mapping drift")
    check_url(env["BLD_DB_URL"], "erp_platform", env["DBPT_PG_PORT"])
    check_url(env["DBPT_OUTSOURCING_URL"], "outsourcing_baseline", env["DBPT_PG_PORT"])
    require(env["BLD_REDIS_HOST"] == "127.0.0.1" and
            env["BLD_REDIS_PORT"] == env["DBPT_REDIS_PORT"] != env["DBPT_PG_PORT"],
            "Wrong Redis endpoint")


def ready(cid, kind, password):
    if kind == "redis":
        return docker("exec", cid, "redis-cli", "ping") == "PONG"
    settings = runtime()["postgres"]
    sql = "SHOW server_version_num;" + "".join(f"SHOW {key};" for key in settings)
    output = docker("exec", "-e", "PGPASSWORD", cid, "psql", "-XwqAt", "-h", "127.0.0.1",
                    "-U", "postgres", "-c", sql, env=dict(os.environ, PGPASSWORD=password))
    version, *values = output.splitlines()
    require(version.startswith("16") and values == list(settings.values()), "PG settings drift")
    print("PG16 SHOW", settings, flush=True)
    return True


def remove(cid, run_id, kind, volume):
    _, current = inspect_owned(cid, run_id, kind)
    require(volume == current, "Volume drift before cleanup")
    docker("rm", "-fv", cid)
    require(cid not in docker("ps", "-a", "--no-trunc", "--format", "{{.ID}}").splitlines()
            and volume not in docker("volume", "ls", "--format", "{{.Name}}").splitlines(),
            "DBPT cleanup incomplete")
    try:
        print("Removed", cid, volume, flush=True)
    except OSError:
        pass


@contextmanager
def service(kind, run_id, password=None, bootstrap=None):
    require(re.fullmatch("[a-f0-9]{32}", run_id), "Invalid DBPT run ID")
    image, internal, memory, _ = service_spec(kind)
    opts = ["create", "--label", LABEL + "=" + run_id, "--memory", f"{memory}m",
            "-p", f"127.0.0.1:0:{internal}"]
    env = os.environ.copy()
    if kind == "pg":
        require(password, "Missing PG bootstrap secret")
        # Allow PostgreSQL dynamic shared memory to grow within the existing memory limit.
        opts.append("--shm-size=256m")
        env["POSTGRES_PASSWORD"] = password
        opts += ["-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256"]
        if bootstrap:
            ops = ROOT / "scripts/dbpt"
            env.update(bootstrap)
            opts += ["-v", f"{ops}:/docker-entrypoint-initdb.d/dbpt:ro",
                     "-v", f"{ops}/init.sh:/docker-entrypoint-initdb.d/01-init.sh:ro",
                     "-e", "BLD_DB_PASSWORD", "-e", "BLD_MAINTENANCE_DB_PASSWORD"]
        opts += [image]
        for key, value in runtime()["postgres"].items():
            opts += ["-c", f"{key}={value}"]
    else:
        opts += [image, "redis-server", "--save", "", "--appendonly", "no"]

    signals = (signal.SIGINT, signal.SIGTERM)
    pending = []
    handlers = {sig: signal.getsignal(sig) for sig in signals}

    def defer(sig, frame):
        pending.append(sig)

    def interrupt(sig, frame):
        raise SystemExit(128 + sig)

    for sig in signals:
        signal.signal(sig, defer)
    try:
        print("Creating DBPT", kind, run_id, flush=True)
        volume = None
        event("intent", kind, run_id)
        cid = docker(*opts, env=env)
        try:
            require(re.fullmatch("[a-f0-9]{64}", cid), "Invalid create receipt")
            event("created", kind, run_id, cid)
            print("Created", kind, cid, flush=True)
            docker("start", cid)
            info, volume = inspect_owned(cid, run_id, kind)
            event("volume", kind, run_id, volume)
            print("Volume", volume, flush=True)
            for sig in signals:
                signal.signal(sig, interrupt)
            if pending:
                raise SystemExit(128 + pending[0])
            port = wait_mapping(cid, run_id, kind, volume, info)
            print("Loopback", kind, port, flush=True)
            for _ in range(90):
                try:
                    if ready(cid, kind, password):
                        break
                except RuntimeError as error:
                    if str(error) != "Docker exec failed":
                        raise
                time.sleep(.5)
            else:
                raise RuntimeError("DBPT service unavailable")
            yield cid, port, volume
        finally:
            for sig in signals:
                signal.signal(sig, defer)
            if volume is not None:
                remove(cid, run_id, kind, volume)
                event("removed", kind, run_id, cid)
            elif re.fullmatch("[a-f0-9]{64}", cid):
                # An unsuccessful start may have no data mount yet.
                info, = json.loads(docker("inspect", "--type", "container", cid))
                require(info["Id"] == cid and info["Config"]["Labels"].get(LABEL) == run_id,
                        "Unowned failed start")
                volumes = {m["Name"] for m in info["Mounts"] if m["Type"] == "volume"}
                docker("rm", "-fv", cid)
                require(not docker("ps", "-aq", "--filter", "id=" + cid)
                        and volumes.isdisjoint(docker("volume", "ls", "--format", "{{.Name}}").splitlines()),
                        "Failed start remains")
    finally:
        for sig, handler in handlers.items():
            signal.signal(sig, handler)
    if pending:
        raise SystemExit(128 + pending[0])


@contextmanager
def postgres(password, bootstrap=None):
    clean_options()
    run_id = secrets.token_hex(16)
    with service("pg", run_id, password, bootstrap) as (cid, port, volume):
        values = dict(DBPT_RUN_ID=run_id, DBPT_PG_ID=cid, DBPT_PG_PORT=port,
                      DBPT_PG_VOLUME=volume, BLD_DB_URL=f"jdbc:postgresql://127.0.0.1:{port}/erp_platform",
                      BLD_PRODUCTION_PREVIEW_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
        previous = {k: os.environ.get(k) for k in values}
        os.environ.update(values)
        try:
            yield cid
        finally:
            for key, value in previous.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value

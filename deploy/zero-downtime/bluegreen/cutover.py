"""Run on the Linux nginx host. Keep the previous JVM warm for fast rollback."""
import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from http.client import HTTPConnection, HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import durable

ROOT = Path("/etc/nginx/bld")
COMPOSE = ["docker", "compose", "-p", "bld-bluegreen", "-f", "docker-compose.bluegreen.yml"]
PORTS = {"blue": 18081, "green": 18082}


def run(*cmd):
    return subprocess.run(cmd, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True).stdout


def ready(color, via_gateway=False, route_only=False):
    port = PORTS[color]
    conn = HTTPConnection("127.0.0.1", 18089 if via_gateway else port, timeout=3)
    try:
        conn.request("GET", "/ready" if via_gateway else "/actuator/health")
        r = conn.getresponse()
        if via_gateway and r.getheader("X-Bld-Upstream") != f"127.0.0.1:{port}":
            return False
        return route_only or (r.status == 200 and json.loads(r.read()).get("status") == "UP")
    except (OSError, ValueError, HTTPException):
        return False
    finally:
        conn.close()


def config(color):
    template = Path("nginx-bluegreen-upstream.conf").read_text()
    return template.replace("18081", str(PORTS[color]))


def await_ready(color, seconds, via_gateway=False):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if ready(color, via_gateway):
            return
        time.sleep(1)
    raise RuntimeError("health timeout " + color)


def drained(port):
    # A previous nginx generation may still hold SSE or buffered requests.
    workers = run("ps", "-eo", "args=")
    sockets = run("ss", "-Hnt", "state", "established", "dst", f"127.0.0.1:{port}")
    return "nginx: worker process is shutting down" not in workers and not sockets.strip()


def clean_logs(service, start_ts=None):
    logs = run(*COMPOSE, "logs", "--no-color", "--since", start_ts or "5m",
               "--tail", "5000" if start_ts else "2000", service)
    # Quiet warm standbys are normal. A failed logs command still raises.
    if (start_ts and not logs.strip()) or re.search(r"(?m)(?:^|\s)ERROR(?:\s|$)", logs):
        raise RuntimeError("missing logs or ERROR from " + service)


def recover(pending):
    """Retry even when the on-disk include and the live nginx generation differ."""
    action = json.loads(pending.read_text())
    old, new = action["from"], action["to"]
    active = ROOT / "active.conf"
    if {old, new} != set(PORTS) or active.read_text() not in (config(old), config(new)):
        raise RuntimeError("unexpected route during recovery")
    if action["rollback"]:
        # An interrupted rollback may have started on an unhealthy color.
        # Retry the originally confirmed warm target, never the failed one.
        old, new = new, old
        await_ready(old, 5)
        clean_logs("backend-" + old)
        durable.store(ROOT / "previous", new)
    durable.store(active, config(old), mode=0o644)
    run("nginx", "-t")
    run("nginx", "-s", "reload")
    await_ready(old, 15, True)
    # A failed rollback can be retried. A failed deploy must not mark the
    # unproven candidate as a working rollback target.
    durable.store(ROOT / "previous", new if action["rollback"] else old)
    durable.forget(pending)
    return old


def change(rollback):
    active = ROOT / "active.conf"
    if active.is_symlink():
        raise RuntimeError("active.conf must be a regular include")
    pending = ROOT / "cutover.pending"
    if pending.exists():
        if not rollback:
            raise RuntimeError("unfinished cutover: use --rollback before deploying")
        print(json.dumps({"restored": recover(pending)}))
        return
    current = active.read_text()
    old = next((c for c in PORTS if current == config(c)), None)
    if not old or not ready(old, True, route_only=rollback):
        raise RuntimeError("cannot verify live route")
    new = "green" if old == "blue" else "blue"
    service = "backend-" + new
    previous = ROOT / "previous"
    start_ts = None
    if rollback:
        marker = previous.read_text() if previous.exists() else None
        if marker == old and ready(old, True):
            print(json.dumps({"already_restored": old}))
            return
        if marker != new:
            raise RuntimeError("no confirmed rollback target")
    else:
        if not drained(PORTS[new]):
            raise RuntimeError("idle slot still draining")
        run(*COMPOSE, "build", service)
        if previous.exists():
            durable.forget(previous)
        start_ts = datetime.now(timezone.utc).isoformat(timespec="seconds")
        run(*COMPOSE, "up", "-d", "--no-deps", "--force-recreate", "--no-build", service)
    await_ready(new, 5 if rollback else 180)
    clean_logs(service, start_ts)
    candidate = ROOT / "candidate"
    durable.store(candidate, config(new), mode=0o644)
    test = ROOT / "candidate.nginx"
    try:
        durable.store(test, f"events {{}} http {{ include {candidate}; }}\n")
        run("nginx", "-t", "-c", str(test))
    finally:
        test.unlink(missing_ok=True)
    if active.read_text() != current or not ready(old, True, route_only=rollback):
        raise RuntimeError("route changed during build")
    action = {"from": old, "to": new, "rollback": rollback}
    prepared = False
    reloaded = False
    try:
        durable.store(pending, json.dumps(action))
        durable.store(previous, old)
        prepared = True
        os.replace(candidate, active)
        durable.sync_dir(ROOT)
        run("nginx", "-t")
        clean_logs(service, start_ts)
        run("nginx", "-s", "reload")
        reloaded = True
        await_ready(new, 15, True)
        clean_logs(service, start_ts)
        result = {"live": new, "warm": old, "draining": not drained(PORTS[old])}
    except BaseException:
        if rollback and reloaded:
            raise RuntimeError("rollback target retained; verify route and retry --rollback")
        if rollback and prepared:
            # The live source may already be down. Restore files only.
            durable.store(active, current, mode=0o644)
            durable.store(previous, new)
            durable.forget(pending)
        elif prepared:
            recover(pending)
        elif pending.exists():
            # No include or traffic change. Reinstate any prior rollback
            # marker without signaling nginx on a preparation failure.
            if rollback:
                durable.store(previous, new)
            durable.forget(pending)
        raise
    durable.forget(pending)
    print(json.dumps(result))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--rollback", action="store_true")
    parser.add_argument("--workers", action="store_true", help="preserve the optional worker network")
    args = parser.parse_args()
    if args.workers:
        COMPOSE.extend(["-f", "docker-compose.workers.yml"])
    with (ROOT / "cutover.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        change(args.rollback)

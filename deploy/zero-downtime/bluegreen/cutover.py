"""Run on the Linux nginx host. Keep the previous JVM warm for fast rollback."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time
from http.client import HTTPConnection, HTTPException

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


def clean_logs(service):
    logs = run(*COMPOSE, "logs", "--no-color", service)
    if not logs.strip() or re.search(r"\bERROR\b", logs, re.I):
        raise RuntimeError("missing logs or ERROR from " + service)


def change(rollback):
    active = ROOT / "active.conf"
    if active.is_symlink():
        raise RuntimeError("active.conf must be a regular include")
    current = active.read_text()
    old = next((c for c in PORTS if current == config(c)), None)
    if not old or not ready(old, True, route_only=rollback):
        raise RuntimeError("cannot verify live route")
    new = "green" if old == "blue" else "blue"
    service = "backend-" + new
    previous = ROOT / "previous"
    if rollback:
        if not previous.exists() or previous.read_text() != new:
            raise RuntimeError("no confirmed rollback target")
    else:
        if not drained(PORTS[new]):
            raise RuntimeError("idle slot still draining")
        run(*COMPOSE, "build", service)
        previous.unlink(missing_ok=True)
        run(*COMPOSE, "up", "-d", "--no-deps", "--force-recreate", "--no-build", service)
    await_ready(new, 5 if rollback else 180)
    clean_logs(service)
    candidate = ROOT / "candidate"
    candidate.write_text(config(new))
    test = ROOT / "candidate.nginx"
    test.write_text(f"events {{}} http {{ include {candidate}; }}\n")
    run("nginx", "-t", "-c", str(test))
    if active.read_text() != current or not ready(old, True, route_only=rollback):
        raise RuntimeError("route changed during build")
    try:
        os.replace(candidate, active)
        run("nginx", "-t")
        clean_logs(service)
        run("nginx", "-s", "reload")
        await_ready(new, 15, True)
        clean_logs(service)
    except BaseException:
        candidate.write_text(current)
        os.replace(candidate, active)
        run("nginx", "-t")
        run("nginx", "-s", "reload")
        await_ready(old, 15, True)
        raise
    previous.write_text(old)
    print(json.dumps({"live": new, "warm": old, "draining": not drained(PORTS[old])}))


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

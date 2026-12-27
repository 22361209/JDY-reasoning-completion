"""Bounded single-instance export spool. Status and artifacts are ephemeral."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
from threading import Event, Lock, Thread
from time import monotonic

from worker_http import serve
from worker_process import ProcessGroups

MAX_BYTES = 8 * 1024**2
RUNNER = [sys.executable, "-IB", str(Path(__file__).with_name("render.py"))]


@dataclass
class Task:
    tenant: str
    state: str = "queued"
    data: bytes = b""
    expires: float = float("inf")


class Queue:
    def __init__(self, workers=2, waiting=4, capacity=16, budget=MAX_BYTES,
                 seconds=60, ttl=600, memory=256 * 1024**2, runner=RUNNER):
        if min(workers, capacity, budget, seconds, ttl, memory) <= 0 or waiting < 0:
            raise ValueError("invalid limits")
        self.pool = ThreadPoolExecutor(max_workers=workers)
        self.groups = ProcessGroups()
        self.lock = Lock()
        self.tasks = {}
        self.slots = workers + waiting
        self.capacity, self.budget, self.memory = capacity, budget, memory
        self.seconds, self.ttl, self.runner = seconds, ttl, runner
        self.stop = Event()
        self.sweeper = Thread(target=self.collect, daemon=True)
        self.sweeper.start()

    def collect(self):
        while not self.stop.wait(min(self.ttl, 5)):
            with self.lock:
                self.purge()

    def purge(self):
        now = monotonic()
        self.tasks = {k: v for k, v in self.tasks.items() if v.expires > now}

    def close(self):
        with self.lock:
            self.stop.set()
        self.groups.close()
        self.sweeper.join()
        self.pool.shutdown(wait=True, cancel_futures=True)
        with self.lock:
            self.tasks.clear()

    def submit(self, tenant, body):
        raw = json.dumps(body, separators=(",", ":")).encode()
        if len(raw) > self.budget:
            return 413, {}
        with self.lock:
            if self.stop.is_set():
                return 503, {}
            self.purge()
            busy = sum(t.state in ("queued", "running") for t in self.tasks.values())
            if busy >= self.slots or len(self.tasks) >= self.capacity:
                return 429, {}
            key = secrets.token_hex(16)
            task = self.tasks[key] = Task(tenant)
            self.pool.submit(self.work, task, raw)
            return 202, {"id": key}

    def work(self, task, raw):
        with self.lock:
            task.state = "running"
        state, data = "failed", b""
        try:
            # No shell, user commands, inherited secrets or persistent temp files.
            result = self.groups.run([*self.runner, str(self.memory), str(self.budget)],
                                     raw, self.seconds, self.budget)
            if result.returncode == 0 and 0 < len(result.stdout) <= self.budget:
                state, data = "done", bytes(result.stdout)
        except subprocess.TimeoutExpired:
            state = "timeout"
        except OSError:
            pass
        finally:
            with self.lock:
                task.state, task.data, task.expires = state, data, monotonic() + self.ttl

    def dispatch(self, method, path, body):
        match = re.fullmatch(r"/v1/([A-Za-z0-9_-]{1,80})/jobs(?:/([a-f0-9]{32})(/artifact)?)?", path)
        if not match:
            return 404, {}
        tenant, key, artifact = match.groups()
        if method == "POST" and not key:
            if body.get("kind") in ("ci-pl", "catalog-xlsx", "photos-pdf"):
                return 501, {}
            if body.get("kind") != "photos-zip" or not isinstance(body.get("files"), list):
                return 400, {}
            return self.submit(tenant, body)
        if method == "GET" and key:
            with self.lock:
                self.purge()
                task = self.tasks.get(key)
                if not task or task.tenant != tenant:
                    return 404, {}
                if artifact:
                    return (200, task.data) if task.state == "done" else (409, {})
                return 200, {"state": task.state, "bytes": len(task.data)}
        return 404, {}


if __name__ == "__main__":
    queue = Queue()
    try:
        serve("export", MAX_BYTES, queue.dispatch, concurrent=True)
    finally:
        queue.close()

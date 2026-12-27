"""Worker lifecycle and HTTP wire tests, with no external listener."""
from concurrent.futures import ThreadPoolExecutor
import io
import json
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from worker_http import Auth, BoundedHTTP, handler, serve
from worker_process import ProcessGroups


class Wire:
    def __init__(self, request):
        self.stream = io.BytesIO(request)
        self.stream.read = Mock(wraps=self.stream.read)
        self.stream.read1 = Mock(wraps=self.stream.read1)
        self.response = bytearray()

    def settimeout(self, timeout):
        self.timeout = timeout

    def makefile(self, mode, size):
        return self.stream

    def sendall(self, data):
        self.response.extend(data)


class HTTP(unittest.TestCase):
    def setUp(self):
        self.auth = Auth("media", os.urandom(32), lambda: 1800000000)
        self.dispatch = Mock(return_value=(200, {}))

    def request(self, code, headers="", body=b"{}", path="/v1/images", method="POST",
                signed=True, before_body=False, ts="1800000000", raw_paths=()):
        if signed:
            nonce = secrets.token_hex(16)
            signature = self.auth.sign(method, path, ts, nonce, body)
            headers += f"X-Time: {ts}\r\nX-Nonce: {nonce}\r\nX-Signature: {signature}\r\n"
        wire = Wire(f"{method} {path} HTTP/1.0\r\n{headers}\r\n".encode() + body)
        handler(self.auth, 128, self.dispatch, raw_paths)(wire, ("offline", 0), None)
        self.assertTrue(wire.response.startswith(f"HTTP/1.0 {code} ".encode()), wire.response)
        if before_body:
            wire.stream.read.assert_not_called()
            wire.stream.read1.assert_not_called()
            self.dispatch.assert_not_called()
        return wire.response.split(b"\r\n\r\n", 1)[1]

    def test_reject_before_body(self):
        self.request(413, "Content-Length: 129\r\n", before_body=True)
        self.request(411, before_body=True)
        for value in ("-1", "+2", "2.0", "1e2", "", "2 ", "2\r\nContent-Length: 2"):
            self.request(400, f"Content-Length: {value}\r\n", before_body=True)
        for value in ("chunked", "", "identity"):
            self.request(400, f"Transfer-Encoding: {value}\r\nContent-Length: 2\r\n", before_body=True)
        self.request(401, "Content-Length: 2\r\n", signed=False, before_body=True)
        self.request(401, "Content-Length: 2\r\n", ts="1799999900", before_body=True)
        self.request(401, "Content-Length: 2\r\nX-Time: 1800000000\r\nX-Nonce: x\r\nX-Signature: x\r\n",
                     signed=False, before_body=True)

    def test_total_read_deadline(self):
        with patch("worker_http.time.monotonic", side_effect=[1, 2, 17]):
            self.request(408, "Content-Length: 2\r\n")
        self.dispatch.assert_not_called()

    def test_health_error_redaction_and_raw_input(self):
        response = self.request(200, path="/healthz", method="GET", signed=False, body=b"", before_body=True)
        self.assertEqual(json.loads(response), {"ok": True})
        self.dispatch.side_effect = RuntimeError("private diagnostic")
        self.assertEqual(self.request(500, "Content-Length: 2\r\n"), b"{}")
        self.dispatch.side_effect = None
        body = b'{ "files": [] }'
        with patch("worker_http.json.loads", side_effect=AssertionError):
            self.request(200, f"Content-Length: {len(body)}\r\n", body, raw_paths={"/v1/images"})
        self.assertEqual(self.dispatch.call_args.args[2], body)

    def test_signal_shutdown_and_loopback_default(self):
        for sig in (signal.SIGTERM, signal.SIGINT):
            old = signal.getsignal(sig)
            with patch.dict(os.environ, {"WORKER_HMAC_KEY": secrets.token_hex(32)}, clear=True), \
                    patch("worker_http.BoundedHTTP") as server:
                http = server.return_value.__enter__.return_value
                http.handle_request.side_effect = lambda: signal.getsignal(sig)(sig, None)
                serve("export", 128, self.dispatch, concurrent=True)
                http.handle_request.assert_called_once()
                self.assertEqual(server.call_args.args[0], ("127.0.0.1", 8080))
                server.return_value.__exit__.assert_called_once()
            self.assertIs(signal.getsignal(sig), old)

    def test_busy_disconnect(self):
        server = object.__new__(BoundedHTTP)
        server.slots = Mock()
        server.slots.acquire.return_value = False
        server.shutdown_request = Mock()
        request = Mock()
        request.sendall.side_effect = BrokenPipeError()
        server.process_request(request, ("offline", 0))
        server.shutdown_request.assert_called_once_with(request)


class Groups(unittest.TestCase):
    def setUp(self):
        self.groups = ProcessGroups()
        self.addCleanup(self.groups.close)

    def test_timeout_reaps_entire_group(self):
        with tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"]) as folder:
            receipt = Path(folder) / "pids"
            child = """
import os, subprocess, sys, time
grandchild = subprocess.Popen([sys.executable, "-IBc", "import time; time.sleep(15)"])
with open(sys.argv[1], "x") as out:
    print(os.getpid(), grandchild.pid, os.getpgid(grandchild.pid), file=out)
time.sleep(15)
"""
            with self.assertRaises(subprocess.TimeoutExpired):
                self.groups.run([sys.executable, "-IBc", child, str(receipt)], b"", 1, 128)
            leader, grandchild, group = map(int, receipt.read_text().split())
            self.assertEqual(leader, group)
            self.assertNotEqual(group, os.getpgrp())
            for pid in (leader, grandchild):
                deadline = time.monotonic() + 3
                while True:
                    try:
                        os.kill(pid, 0)
                    except ProcessLookupError:
                        break
                    if time.monotonic() > deadline:
                        self.fail(f"pid {pid} not reaped")
                    time.sleep(0.02)
            with self.assertRaises(ProcessLookupError):
                os.killpg(group, 0)
            self.assertFalse(self.groups.active)

    def test_output_limit_and_duplex(self):
        cmd = [sys.executable, "-IBc", "import os,time;os.write(1,b'x'*129);time.sleep(15)"]
        with patch("worker_process.os.killpg", wraps=os.killpg) as kill:
            with self.assertRaisesRegex(OSError, "output exceeds"):
                self.groups.run(cmd, b"a"*200000, 4, 128)
            self.assertEqual(kill.call_args.args[1], signal.SIGKILL)
        cmd = [sys.executable, "-IBc",
               "import sys;sys.stdout.buffer.write(b'x'*200000);sys.stdin.buffer.read()"]
        self.assertEqual(len(self.groups.run(cmd, b"a"*200000, 4, 200000).stdout), 200000)

    def test_close_cancels_active_group(self):
        with ThreadPoolExecutor(1) as pool:
            task = pool.submit(self.groups.run, [sys.executable, "-IBc", "import time;time.sleep(15)"],
                               b"", 10, 64)
            deadline = time.monotonic() + 2
            while not self.groups.active and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(self.groups.active)
            self.groups.close()
            with self.assertRaises(OSError):
                task.result(timeout=1)
        self.assertFalse(self.groups.active)

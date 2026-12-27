"""One private HTTP listener per worker. No direct browser access."""
import hashlib
import hmac
import json
import os
import re
import signal
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from threading import BoundedSemaphore, Lock


class Auth:
    def __init__(self, service, secret, clock=time.time):
        if len(secret) < 32:
            raise ValueError("at least 32 secret bytes required")
        self.service, self.secret, self.clock = service, secret, clock
        self.used = {}
        self.lock = Lock()

    def sign(self, method, path, timestamp, nonce, data):
        fields = [self.service, method, path, timestamp, nonce, hashlib.sha256(data).hexdigest()]
        return hmac.digest(self.secret, "\n".join(fields).encode(), "sha256").hex()

    def valid_headers(self, headers):
        ts, nonce, mac = [headers.get("X-" + k, "") for k in ("Time", "Nonce", "Signature")]
        now = int(self.clock())
        if (not re.fullmatch(r"[0-9]{10}", ts) or abs(now - int(ts)) > 60
                or not re.fullmatch("[a-f0-9]{32}", nonce) or not re.fullmatch("[a-f0-9]{64}", mac)):
            return False
        return True

    def verify(self, method, path, headers, data):
        if not self.valid_headers(headers):
            return False
        ts, nonce, mac = [headers["X-" + k] for k in ("Time", "Nonce", "Signature")]
        if not hmac.compare_digest(self.sign(method, path, ts, nonce, data), mac):
            return False
        now = int(self.clock())
        with self.lock:
            self.used = {k: exp for k, exp in self.used.items() if exp >= now}
            if nonce in self.used or len(self.used) >= 8192:
                return False
            self.used[nonce] = int(ts) + 60
        return True


def handler(auth, limit, dispatch, raw_paths=()):
    class Request(BaseHTTPRequestHandler):
        timeout = 15

        def log_message(self, *args):
            pass

        def reply(self, code, result):
            binary = isinstance(result, bytes)
            body = result if binary else json.dumps(result, separators=(",", ":")).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/octet-stream" if binary else "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def read_body(self, length):
            deadline = time.monotonic() + self.timeout
            data = bytearray()
            while len(data) < length:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError()
                self.connection.settimeout(remaining)
                chunk = self.rfile.read1(min(65536, length - len(data)))
                if time.monotonic() > deadline:
                    raise TimeoutError()
                if not chunk:
                    raise ValueError()
                data.extend(chunk)
            self.connection.settimeout(self.timeout)
            return data

        def execute(self):
            try:
                lengths = self.headers.get_all("Content-Length", [])
                if "Transfer-Encoding" in self.headers or len(lengths) > 1:
                    raise ValueError()
                if not lengths and self.command == "POST":
                    return self.reply(411, {})
                size = lengths[0] if lengths else "0"
                if not re.fullmatch(r"[0-9]+", size):
                    raise ValueError()
                size = size.lstrip("0") or "0"
                if len(size) > len(str(limit)) or int(size) > limit:
                    return self.reply(413, {})
                length = int(size)
                if self.command == "GET" and length:
                    raise ValueError()
                if self.command == "GET" and self.path == "/healthz":
                    return self.reply(200, {"ok": True})
                if (any(len(self.headers.get_all(k, [])) != 1 for k in ("X-Time", "X-Nonce", "X-Signature"))
                        or not auth.valid_headers(self.headers)):
                    return self.reply(401, {})
                raw = self.read_body(length)
                if not auth.verify(self.command, self.path, self.headers, raw):
                    return self.reply(401, {})
                if self.path in raw_paths:
                    payload = raw
                else:
                    payload = json.loads(raw) if raw else {}
                    if not isinstance(payload, dict):
                        raise ValueError()
            except TimeoutError:
                self.connection.settimeout(self.timeout)
                return self.reply(408, {})
            except (KeyError, ValueError, TypeError, OverflowError, RecursionError):
                return self.reply(400, {})
            try:
                status, result = dispatch(self.command, self.path, payload)
            except Exception:
                return self.reply(500, {})
            self.reply(status, result)

        do_GET = do_POST = execute

    return Request


class BoundedHTTP(ThreadingMixIn, HTTPServer):
    """Reserve capacity before starting a thread or reading a large body."""
    daemon_threads = True

    def __init__(self, address, request_handler):
        self.slots = BoundedSemaphore(2)
        super().__init__(address, request_handler)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            try:
                request.settimeout(1)
                request.sendall(b"HTTP/1.0 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n")
            except OSError:
                pass
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


def serve(service, limit, dispatch, *, concurrent=False, raw_paths=()):
    auth = Auth(service, os.environ["WORKER_HMAC_KEY"].encode())
    server = BoundedHTTP if concurrent else HTTPServer
    stopping = False

    def stop(*_):
        nonlocal stopping
        stopping = True

    host = os.environ.get("WORKER_BIND_HOST", "127.0.0.1")
    with server((host, 8080), handler(auth, limit, dispatch, raw_paths)) as http:
        http.timeout = 0.2
        previous = {sig: signal.signal(sig, stop) for sig in (signal.SIGTERM, signal.SIGINT)}
        try:
            while not stopping:
                http.handle_request()
        finally:
            for sig, old in previous.items():
                signal.signal(sig, old)

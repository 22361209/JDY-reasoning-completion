"""One private HTTP listener per worker. No direct browser access."""
import hashlib
import hmac
import json
import os
import re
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

    def verify(self, method, path, headers, data):
        ts, nonce, mac = [headers.get("X-" + k, "") for k in ("Time", "Nonce", "Signature")]
        now = int(self.clock())
        if (not re.fullmatch(r"[0-9]{10}", ts) or abs(now - int(ts)) > 60
                or not re.fullmatch("[a-f0-9]{32}", nonce) or not re.fullmatch("[a-f0-9]{64}", mac)):
            return False
        if not hmac.compare_digest(self.sign(method, path, ts, nonce, data), mac):
            return False
        with self.lock:
            self.used = {k: exp for k, exp in self.used.items() if exp >= now}
            if nonce in self.used or len(self.used) >= 8192:
                return False
            self.used[nonce] = int(ts) + 60
        return True


def handler(auth, limit, dispatch):
    class Request(BaseHTTPRequestHandler):
        timeout = 15

        def log_message(self, *args):
            pass

        def reply(self, code, result):
            binary = isinstance(result, bytes)
            body = result if binary else json.dumps(result).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/octet-stream" if binary else "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def execute(self):
            try:
                if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length", [])) > 1:
                    raise ValueError()
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 <= length <= limit:
                    return self.reply(413, {})
                raw = self.rfile.read(length)
                if len(raw) != length or not auth.verify(self.command, self.path, self.headers, raw):
                    return self.reply(401, {})
                payload = json.loads(raw) if raw else {}
                if not isinstance(payload, dict):
                    raise ValueError()
                status, result = dispatch(self.command, self.path, payload)
            except (KeyError, ValueError, TypeError, OverflowError, RecursionError):
                return self.reply(400, {})
            except Exception:
                return self.reply(500, {})
            self.reply(status, result)

        do_GET = do_POST = execute

    return Request


class BoundedHTTP(ThreadingMixIn, HTTPServer):
    """Reserve capacity before starting a thread or reading a large body."""
    def __init__(self, address, request_handler):
        self.slots = BoundedSemaphore(2)
        super().__init__(address, request_handler)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            try:
                request.settimeout(1)
                request.sendall(b"HTTP/1.0 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n")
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


def serve(service, limit, dispatch, *, concurrent=False):
    auth = Auth(service, os.environ["WORKER_HMAC_KEY"].encode())
    server = BoundedHTTP if concurrent else HTTPServer
    with server(("", 8080), handler(auth, limit, dispatch)) as http:
        http.serve_forever()

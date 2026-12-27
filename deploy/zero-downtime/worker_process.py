"""Bounded, full-duplex transport for the two private POSIX workers."""
import os
import selectors
import signal
import subprocess
import threading
import time


class ProcessGroups:
    def __init__(self):
        self.condition = threading.Condition()
        self.closing = threading.Event()
        self.active = set()

    def close(self):
        # Only the owning thread signals and reaps its child. No stale PID list.
        with self.condition:
            self.closing.set()
            self.condition.wait_for(lambda: not self.active)

    def run(self, argv, data, timeout, limit):
        with self.condition:
            if self.closing.is_set():
                raise OSError("worker closing")
            proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, bufsize=0, env={},
                                    start_new_session=True)
            self.active.add(proc)
        try:
            return self._exchange(proc, data, timeout, limit)
        except BaseException:
            if proc.returncode is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                finally:
                    proc.wait()
            raise
        finally:
            proc.stdin.close()
            proc.stdout.close()
            with self.condition:
                self.active.remove(proc)
                self.condition.notify_all()

    def _exchange(self, proc, data, timeout, limit):
        deadline = time.monotonic() + timeout
        pending, output = memoryview(data), bytearray()

        def interval():
            if self.closing.is_set():
                raise OSError("worker closing")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise subprocess.TimeoutExpired(proc.args, timeout)
            return min(remaining, 0.1)

        with selectors.DefaultSelector() as poll:
            for pipe in (proc.stdin, proc.stdout):
                os.set_blocking(pipe.fileno(), False)
            poll.register(proc.stdout, selectors.EVENT_READ)
            if pending:
                poll.register(proc.stdin, selectors.EVENT_WRITE)
            else:
                proc.stdin.close()
            while poll.get_map():
                for key, _ in poll.select(interval()):
                    try:
                        if key.fileobj is proc.stdin:
                            try:
                                pending = pending[os.write(key.fd, pending[:65536]):]
                            except BrokenPipeError:
                                pending = pending[:0]
                            if not pending:
                                poll.unregister(proc.stdin)
                                proc.stdin.close()
                        else:
                            chunk = os.read(key.fd, min(65536, limit + 1 - len(output)))
                            if not chunk:
                                poll.unregister(proc.stdout)
                            output.extend(chunk)
                            if len(output) > limit:
                                raise OSError("child output exceeds budget")
                    except BlockingIOError:
                        continue
        while True:
            try:
                code = proc.wait(timeout=interval())
                return subprocess.CompletedProcess(proc.args, code, output)
            except subprocess.TimeoutExpired:
                if time.monotonic() >= deadline:
                    raise

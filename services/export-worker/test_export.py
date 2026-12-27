import base64
from io import BytesIO
import sys
from time import monotonic, sleep
import unittest
from zipfile import ZipFile

from engine import Queue
from render import render

PATH = "/v1/site/jobs"
DATA = b"\xff\xd8\xffpayload\xff\xd9"
FILE = {"name": "photo.jpg", "jpeg": base64.b64encode(DATA).decode()}
BODY = {"kind": "photos-zip", "files": [FILE]}


class Export(unittest.TestCase):
    def queue(self, **kwargs):
        q = Queue(**kwargs)
        self.addCleanup(q.close)
        return q

    def start(self, q):
        status, result = q.dispatch("POST", PATH, BODY)
        self.assertEqual(status, 202)
        return PATH + "/" + result["id"]

    def wait(self, q, path, state):
        end = monotonic() + 4
        while monotonic() < end:
            result = q.dispatch("GET", path, {})[1]
            if result.get("state") == state:
                return
            sleep(0.01)
        self.fail(result)

    def test_zip_and_expiry(self):
        q = self.queue(ttl=0.2)
        path = self.start(q)
        self.wait(q, path, "done")
        self.assertEqual(q.dispatch("GET", path.replace("site", "other"), {})[0], 404)
        with ZipFile(BytesIO(q.dispatch("GET", path + "/artifact", {})[1])) as z:
            self.assertEqual(z.read("photo.jpg"), DATA)
        sleep(0.5)
        with q.lock:
            self.assertFalse(q.tasks)
        self.assertEqual(q.dispatch("GET", path, {})[0], 404)

    def test_concurrency_timeout(self):
        q = self.queue(workers=1, waiting=1, seconds=0.3,
                       runner=[sys.executable, "-IBc", "import time; time.sleep(20)"])
        first = self.start(q)
        self.wait(q, first, "running")
        second = self.start(q)
        self.assertEqual(q.dispatch("GET", second, {})[1]["state"], "queued")
        self.assertEqual(q.dispatch("POST", PATH, BODY)[0], 429)
        self.assertEqual(q.dispatch("GET", first + "/artifact", {})[0], 409)
        self.wait(q, first, "timeout")
        self.wait(q, second, "timeout")

    def test_limits_and_failed(self):
        q = self.queue(budget=100)
        self.assertEqual(q.dispatch("POST", PATH, BODY | {"extra": "a"*101})[0], 413)
        self.wait(q, self.start(q), "failed")  # output ZIP is larger than budget
        for files in [[FILE | {"name": "../bad.jpg"}], [FILE, FILE], [FILE | {"jpeg": "AAAA"}]]:
            with self.assertRaises(ValueError):
                render(files, 4096)
        for kind in ("ci-pl", "photos-pdf", "catalog-xlsx"):
            self.assertEqual(q.dispatch("POST", PATH, {"kind": kind})[0], 501)

    def test_shutdown_running_and_queued(self):
        q = self.queue(workers=1, waiting=1, runner=[sys.executable, "-IBc", "import time;time.sleep(15)"])
        self.start(q)
        self.start(q)
        deadline = monotonic() + 2
        while not q.groups.active and monotonic() < deadline:
            sleep(0.01)
        self.assertTrue(q.groups.active)
        q.close()
        self.assertFalse(q.groups.active)
        self.assertFalse(q.tasks)
        self.assertEqual(q.dispatch("POST", PATH, BODY)[0], 503)

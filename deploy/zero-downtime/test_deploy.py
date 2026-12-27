import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
from io import BytesIO
import importlib.util
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from threading import BoundedSemaphore
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from zipfile import ZipFile

import cutover
import durable
from frontend import publish
from engine import Queue
from media import compress
from PIL import Image
import preflight
from worker_http import Auth, BoundedHTTP, handler

BASE = Path(__file__).resolve().parent
RUN = BASE / ".run"
SQL = BASE / "bluegreen/migration-expand-contract-check.py"
spec = importlib.util.spec_from_file_location("lint", SQL)
lint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lint)


class Migration(unittest.TestCase):
    def test_numeric_column_defaults(self):
        prefix = 'ALTER TABLE "orders,old" ADD COLUMN IF NOT EXISTS "net,kg" '
        for kind in ("NUMERIC(18,4)", "DECIMAL(10, 2)", "int"):
            with self.subTest(kind=kind):
                for suffix in ("NOT NULL", "NOT NULL DEFAULT NULL", "DEFAULT ((NULL)) NOT NULL"):
                    self.assertIn("constraint", lint.findings(prefix + kind + " " + suffix))
                for suffix in ("DEFAULT 0 NOT NULL", "NOT NULL DEFAULT round(1.23, 2)",
                               "CHECK (x IS NOT NULL)", "NULL"):
                    self.assertEqual(lint.findings(prefix + kind + " " + suffix), [])

    def test_ddl_action_boundaries(self):
        safe = """ALTER TABLE x ADD a text DEFAULT 'b, NOT NULL',
            ADD b numeric(18,4) NOT NULL DEFAULT coalesce(round(2, 1), 0)"""
        self.assertEqual(lint.findings(safe), [])
        self.assertIn("constraint", lint.findings(safe + ', ADD "DEFAULT" decimal(10,2) NOT NULL'))
        self.assertIn("constraint", lint.findings(
            "ALTER TABLE x ADD z numeric(18,4) NOT NULL, ADD y text DEFAULT 'ok';"))
        self.assertIn("constraint", lint.findings(
            "ALTER TABLE x ADD z numeric(18,4) NOT NULL; ALTER TABLE x ADD y int DEFAULT 1"))
        with self.assertRaises(ValueError):
            lint.findings("ALTER TABLE x ADD z numeric(18,4 NOT NULL;")

    def test_expand(self):
        for sql in ["ALTER TABLE x ADD COLUMN y int", "CREATE TABLE a(id int)",
                    """/* nested /* DROP */ */ SELECT 'a''DROP TABLE', "drop"; -- rename""",
                    "SELECT $$drop column$$; CREATE INDEX idx ON foo(id)"]:
            self.assertEqual(lint.findings(sql), [])

    def test_contract(self):
        for sql in ["DROP TABLE IF EXISTS x", "AlTeR TABLE x DROP /*c*/ COLUMN y",
                    "ALTER TABLE x RENAME\nCOLUMN y TO z", "ALTER TABLE x DROP y",
                    'ALTER TABLE x ALTER COLUMN "Id" TYPE bigint USING id::bigint',
                    "ALTER TABLE x ALTER y SET DATA TYPE numeric(20,8)",
                    "TRUNCATE a", "ALTER TABLE x ALTER COLUMN a SET NOT NULL",
                    "ALTER TABLE x ADD y text NOT NULL", "DO $tag$ BEGIN EXECUTE 'drop table x'; END $tag$"]:
            with self.subTest(sql=sql):
                self.assertTrue(lint.findings(sql))

    def test_malformed(self):
        for sql in ("/*", "SELECT 'x", "SELECT $$abc", 'SELECT "name'):
            with self.assertRaises(ValueError):
                lint.findings(sql)

    def test_cli(self):
        path = RUN / "V999__demo.sql"
        cmd = [sys.executable, "-B", SQL, path]
        path.write_text("ALTER TABLE x ADD y text;")
        subprocess.run(cmd, check=True)
        path.write_text("ALTER TABLE x DROP COLUMN y;")
        self.assertEqual(subprocess.run(cmd).returncode, 1)
        waiver = hashlib.sha256(path.read_bytes()).hexdigest() + ":DB-55"
        subprocess.run([*cmd, "--approved", waiver], check=True)
        path.write_text("DROP TABLE x;")
        self.assertEqual(subprocess.run([*cmd, "--approved", waiver]).returncode, 1)


class Frontend(unittest.TestCase):
    def setUp(self):
        self.root = RUN / self._testMethodName
        self.root.mkdir()
        self.dist = RUN / (self.root.name + "-dist")
        (self.dist / "assets").mkdir(parents=True)
        self.cmd = [BASE / "frontend/frontend-atomic-switch.sh", "--root", self.root, "--keep", "2"]

    def publish(self, version, ok=True):
        (self.dist / "index.html").write_text(f'<script type="module" src="/assets/{version}.js"></script>')
        result = subprocess.run([*self.cmd, "--dist", self.dist, "--sha", version * 7],
                                capture_output=True, text=True)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
            print(result.stdout.strip())
            return json.loads(result.stdout)["to"]
        self.assertNotEqual(result.returncode, 0)

    def test_publish_switch_rollback(self):
        releases = []
        for version in "abc":
            (self.dist / "assets" / f"{version}.js").write_text(version)
            releases.append(self.publish(version))
            self.assertEqual(os.readlink(self.root / "current"), "releases/" + releases[-1])
            (self.dist / "assets" / f"{version}.js").unlink()
        self.assertFalse((self.root / "releases" / releases[0]).exists())
        self.assertEqual((self.root / "assets/a.js").read_text(), "a")
        subprocess.run([*self.cmd, "--rollback"], check=True)
        self.assertEqual(os.readlink(self.root / "current"), "releases/" + releases[1])
        self.assertEqual(len((self.root / "receipts.jsonl").read_text().splitlines()), 4)

    def test_incomplete_and_collision(self):
        self.publish("a", False)
        asset = self.dist / "assets/a.js"
        asset.write_text("first")
        first = self.publish("a")
        asset.write_text("different")
        self.publish("a", False)
        asset.unlink()
        asset.symlink_to("../index.html")
        self.publish("a", False)
        self.assertEqual(os.readlink(self.root / "current"), "releases/" + first)

    def test_receipt_failure_restores_link_and_allows_retry(self):
        (self.dist / "assets/a.js").write_text("a")
        first = self.publish("a")
        ledger = self.root / "receipts.jsonl"
        original = ledger.read_bytes()
        args = SimpleNamespace(root=self.root, dist=self.dist, sha="bbbbbbb", rollback=False, keep=2)
        store = durable.store
        for after_replace in (False, True):
            def fail_receipt(path, data):
                if path == ledger:
                    intent = json.loads((self.root / ".publish.pending").read_text())
                    self.assertEqual(intent["draft"]["from"], first)
                    self.assertEqual(os.readlink(self.root / "current"), "releases/" + intent["draft"]["to"])
                    if after_replace:
                        store(path, data)
                    raise OSError("receipt fault")
                store(path, data)

            with patch.object(durable, "store", side_effect=fail_receipt), self.assertRaisesRegex(OSError, "receipt"):
                publish.publish(args)
            self.assertEqual(ledger.read_bytes(), original)
            self.assertEqual(os.readlink(self.root / "current"), "releases/" + first)
            self.assertFalse((self.root / ".publish.pending").exists())
            self.assertEqual([p.name for p in (self.root / "releases").iterdir()], [first])
        self.publish("a")
        subprocess.run([*self.cmd, "--rollback"], check=True)
        self.assertEqual(os.readlink(self.root / "current"), "releases/" + first)

    def test_first_receipt_failure(self):
        (self.dist / "assets/a.js").write_text("a")
        (self.dist / "index.html").write_text('<script src="/assets/a.js"></script>')
        store = durable.store

        def fail_receipt(path, data):
            if path.name == "receipts.jsonl":
                raise OSError("no space")
            store(path, data)

        args = SimpleNamespace(root=self.root, dist=self.dist, sha="aaaaaaa", rollback=False, keep=2)
        with patch.object(durable, "store", side_effect=fail_receipt), self.assertRaises(OSError):
            publish.publish(args)
        self.assertFalse((self.root / "current").is_symlink())
        self.publish("a")

    def test_interrupted_rollback_recovered_on_next_command(self):
        for c in "ab":
            (self.dist / "assets" / (c + ".js")).write_text(c)
            self.publish(c)
        ledger = self.root / "receipts.jsonl"
        prior = ledger.read_bytes()
        args = SimpleNamespace(root=self.root, rollback=True, keep=2)
        with patch.object(durable, "forget", side_effect=OSError("interrupted")), self.assertRaises(OSError):
            publish.publish(args)
        self.assertTrue((self.root / ".publish.pending").exists())
        subprocess.run([*self.cmd, "--rollback"], check=True)
        self.assertEqual(ledger.read_bytes().splitlines()[:-1], prior.splitlines())
        self.assertEqual(os.readlink(self.root / "current"), "releases/" + json.loads(prior.splitlines()[0])["to"])


class Staging(unittest.TestCase):
    def setUp(self):
        self.base = RUN / self._testMethodName
        self.base.mkdir()
        self.env = {"STAGE_DB": "erp_staging"}
        for k in preflight.SECRETS:
            self.env["STAGE_" + k] = base64.b64encode(os.urandom(32)).decode()
        for tier in ("hot", "cold"):
            (self.base / tier).mkdir()
            self.env["STAGE_" + tier.upper()] = str(self.base / tier)
        self.deny = dict(roots=["/data/backups", "/data/erp", "/data/private"],
                         databases=["erp_platform"], sha256=[secrets.token_hex(32) for _ in range(6)])

    def test_preflight(self):
        preflight.validate(self.env, self.deny, self.base)
        for change in [dict(STAGE_DB="erp_platform"), dict(STAGE_COLD=self.env["STAGE_HOT"]),
                       dict(BLD_DB_PASSWORD="x"), dict(COMPOSE_PROJECT_NAME="bld-erp"),
                       dict(STAGE_MAINT=self.env["STAGE_INIT"]), dict(STAGE_LOOKUP="changeme")]:
            with self.assertRaises(ValueError):
                preflight.validate(self.env | change, self.deny, self.base)
        self.deny["sha256"].append(hashlib.sha256(self.env["STAGE_MAINT"].encode()).hexdigest())
        with self.assertRaises(ValueError):
            preflight.validate(self.env, self.deny, self.base)

    def test_cli_denies_production_project(self):
        inventory = self.base / "inventory.json"
        inventory.write_text(json.dumps(self.deny))
        result = subprocess.run([BASE / "staging/staging-preflight.sh", inventory],
                                env=self.env | dict(PATH=os.environ["PATH"], COMPOSE_PROJECT_NAME="bld-erp"),
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("project override", result.stderr)

    def test_overlap_and_link(self):
        self.deny["roots"].append(str(self.base))
        with self.assertRaises(ValueError):
            preflight.validate(self.env, self.deny, self.base)
        self.deny["roots"].pop()
        (self.base / "hot").rmdir()
        (self.base / "hot").symlink_to(self.base / "cold")
        with self.assertRaises(ValueError):
            preflight.validate(self.env, self.deny, self.base)


class Route(unittest.TestCase):
    def setUp(self):
        self.root = RUN / self._testMethodName
        self.root.mkdir()
        self.active = self.root / "active.conf"
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(cutover, "ROOT", self.root))
        stack.enter_context(patch.object(cutover, "ready", return_value=True))
        stack.enter_context(patch.object(cutover, "drained", return_value=True))
        self.run = stack.enter_context(patch.object(cutover, "run", return_value="INFO ok"))
        old = Path.cwd()
        self.addCleanup(os.chdir, old)
        os.chdir(BASE / "bluegreen")
        self.active.write_text(cutover.config("blue"))

    def test_green_and_rollback(self):
        cutover.change(False)
        self.assertEqual(self.active.read_text(), cutover.config("green"))
        self.assertIn("backend-green", self.run.call_args_list[0].args)
        self.run.reset_mock()
        cutover.change(True)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))
        self.assertFalse(any("build" in c.args or "up" in c.args for c in self.run.call_args_list))

    def test_error_and_drain(self):
        self.run.return_value = "ERROR"
        with self.assertRaises(RuntimeError):
            cutover.change(False)
        with patch.object(cutover, "drained", return_value=False), self.assertRaises(RuntimeError):
            cutover.change(False)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_failed_health_keeps_blue(self):
        with patch.object(cutover, "await_ready", side_effect=RuntimeError("unhealthy")):
            with self.assertRaisesRegex(RuntimeError, "unhealthy"):
                cutover.change(False)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))
        self.assertFalse(any("reload" in c.args for c in self.run.call_args_list))

    def test_rollback_when_green_is_down(self):
        self.active.write_text(cutover.config("green"))
        (self.root / "previous").write_text("blue")

        def probe(color, via_gateway=False, route_only=False):
            return color == "blue" or (via_gateway and route_only)

        with patch.object(cutover, "ready", side_effect=probe):
            cutover.change(True)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_reload_failure(self):
        failed = False

        def fake(*args):
            nonlocal failed
            if "reload" in args and not failed:
                failed = True
                raise RuntimeError("reload failed")
            return "INFO"
        self.run.side_effect = fake
        with self.assertRaisesRegex(RuntimeError, "reload failed"):
            cutover.change(False)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_marker_write_failure_before_any_cutover(self):
        store = durable.store

        def fail_marker(path, data):
            if path.name == "previous":
                self.assertEqual(self.active.read_text(), cutover.config("blue"))
                raise OSError("marker fault")
            store(path, data)

        with patch.object(durable, "store", side_effect=fail_marker), self.assertRaises(OSError):
            cutover.change(False)
        self.assertFalse(any("reload" in c.args for c in self.run.call_args_list))
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_late_failure_auto_restore(self):
        def check_marker(*cmd):
            if "reload" in cmd:
                self.assertEqual((self.root / "previous").read_text(), "blue")
                intent = json.loads((self.root / "cutover.pending").read_text())
                self.assertEqual((intent["from"], intent["to"]), ("blue", "green"))
            return "INFO ok"

        self.run.side_effect = check_marker
        with patch.object(cutover, "drained", side_effect=[True, OSError("late fault")]):
            with self.assertRaisesRegex(OSError, "late fault"):
                cutover.change(False)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))
        self.assertFalse((self.root / "cutover.pending").exists())
        self.assertEqual(sum("reload" in c.args for c in self.run.call_args_list), 2)
        cutover.change(True)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_partial_recovery_retry(self):
        def fail_after_reload(color, seconds, via_gateway=False):
            if via_gateway:
                raise RuntimeError("route probe failed")

        with patch.object(cutover, "await_ready", side_effect=fail_after_reload), self.assertRaises(RuntimeError):
            cutover.change(False)
        self.assertEqual((self.root / "previous").read_text(), "blue")
        self.assertTrue((self.root / "cutover.pending").exists())
        with self.assertRaisesRegex(RuntimeError, "unfinished"):
            cutover.change(False)
        self.run.reset_mock()
        cutover.change(True)
        self.assertFalse(any("build" in c.args or "up" in c.args for c in self.run.call_args_list))
        self.assertFalse((self.root / "cutover.pending").exists())
        self.assertEqual(self.active.read_text(), cutover.config("blue"))

    def test_interrupted_rollback_retries_original_target(self):
        cutover.change(False)
        with patch.object(durable, "forget", side_effect=OSError("interrupted")), self.assertRaises(OSError):
            cutover.change(True)
        cutover.change(True)
        self.assertEqual(self.active.read_text(), cutover.config("blue"))
        self.assertEqual((self.root / "previous").read_text(), "green")


class Signatures(unittest.TestCase):
    def test_http_capacity_and_concurrent_replay(self):
        # No bind or listen. Model two occupied request threads and a disconnect.
        server = object.__new__(BoundedHTTP)
        server.slots = BoundedSemaphore(2)
        server.shutdown_request = Mock()
        server.finish_request = Mock(side_effect=ConnectionError)
        server.handle_error = Mock()
        request = Mock()
        with server.slots:
            self.assertTrue(server.slots.acquire(blocking=False))
            server.process_request(request, ("offline", 0))
            self.assertIn(b"429", request.sendall.call_args.args[0])
            server.process_request_thread(request, ("offline", 0))
            self.assertTrue(server.slots.acquire(blocking=False))
            server.slots.release()
        auth = Auth("media", os.urandom(32), lambda: 1800000000)
        ts, nonce = "1800000000", secrets.token_hex(16)
        headers = {"X-Time": ts, "X-Nonce": nonce,
                   "X-Signature": auth.sign("POST", "/v1/images", ts, nonce, b"{}")}
        with ThreadPoolExecutor(2) as pool:
            attempts = [pool.submit(auth.verify, "POST", "/v1/images", headers, b"{}") for _ in range(8)]
        self.assertEqual(sum(a.result() for a in attempts), 1)

    def test_media_to_zip(self):
        png = BytesIO()
        Image.new("RGB", (2300, 1150), "white").save(png, "PNG")
        pair, = compress([dict(name="box.png", base64=base64.b64encode(png.getvalue()).decode())])
        q = Queue()
        self.addCleanup(q.close)
        body = dict(kind="photos-zip", files=[dict(name="box.jpg", jpeg=pair["hd"]["jpeg"])])
        code, result = q.dispatch("POST", "/v1/site/jobs", body)
        self.assertEqual(code, 202)
        q.pool.shutdown(wait=True)
        code, data = q.dispatch("GET", "/v1/site/jobs/" + result["id"] + "/artifact", {})
        self.assertEqual(code, 200)
        with ZipFile(BytesIO(data)) as archive, Image.open(BytesIO(archive.read("box.jpg"))) as img:
            self.assertEqual(img.size, (1920, 960))
            img.load()

    def test_signed_http_without_socket(self):
        class Wire:
            def __init__(self, raw):
                self.raw = raw
                self.response = bytearray()

            def settimeout(self, timeout):
                pass

            def makefile(self, mode, size):
                return BytesIO(self.raw)

            def sendall(self, data):
                self.response.extend(data)

        auth = Auth("media", os.urandom(32), lambda: 1800000000)
        nonce = secrets.token_hex(16)
        sig = auth.sign("POST", "/test", "1800000000", nonce, b"{}")
        raw = (f"POST /test HTTP/1.0\r\nX-Time: 1800000000\r\nX-Nonce: {nonce}\r\n"
               f"X-Signature: {sig}\r\nContent-Length: 2\r\n\r\n{{}}").encode()
        for code in (200, 401):
            wire = Wire(raw)
            handler(auth, 128, lambda *args: (200, {}))(wire, ("offline", 0), None)
            self.assertIn(f"HTTP/1.0 {code}".encode(), wire.response)

    def test_signed_fields_and_replay(self):
        for name in ("media", "export"):
            secret = os.urandom(32)
            auth = Auth(name, secret, lambda: 1800000000)
            ts, nonce = "1800000000", secrets.token_hex(16)
            headers = {"X-Time": ts, "X-Nonce": nonce,
                       "X-Signature": auth.sign("POST", "/v1", ts, nonce, b"data")}
            for method, path, data in [("GET", "/v1", b"data"), ("POST", "/x", b"data"),
                                       ("POST", "/v1", b"changed")]:
                self.assertFalse(auth.verify(method, path, headers, data))
            self.assertFalse(Auth("other", secret, auth.clock).verify("POST", "/v1", headers, b"data"))
            self.assertFalse(Auth(name, secret, lambda: 1800000061).verify("POST", "/v1", headers, b"data"))
            self.assertTrue(auth.verify("POST", "/v1", headers, b"data"))
            self.assertFalse(auth.verify("POST", "/v1", headers, b"data"))
        with self.assertRaises(ValueError):
            Auth("bad", b"")

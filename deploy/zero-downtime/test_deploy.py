import base64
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
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import cutover
from engine import Queue
from media import compress
from PIL import Image
import preflight
from worker_http import Auth, handler

BASE = Path(__file__).resolve().parent
RUN = BASE / ".run"
SQL = BASE / "bluegreen/migration-expand-contract-check.py"
spec = importlib.util.spec_from_file_location("lint", SQL)
lint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lint)


class Migration(unittest.TestCase):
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


class Signatures(unittest.TestCase):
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

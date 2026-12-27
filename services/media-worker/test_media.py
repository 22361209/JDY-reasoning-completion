import base64
from datetime import datetime, timedelta, timezone
from io import BytesIO
import signal
import struct
import subprocess
import sys
import unittest
import zlib
from unittest.mock import patch

from PIL import Image

import media


def fixture(kind="JPEG", size=(2400, 1200)):
    out = BytesIO()
    Image.new("RGB", size, "navy").save(out, kind)
    return {"name": "test." + kind.lower(), "base64": base64.b64encode(out.getvalue()).decode()}


class Media(unittest.TestCase):
    def test_timeout_reaps_child_and_releases_slot(self):
        body = {"files": [fixture(size=(48, 32))]}
        children = []
        popen = subprocess.Popen

        def record(*args, **kwargs):
            child = popen(*args, **kwargs)
            children.append(child)
            return child

        slow = [sys.executable, "-IBc", "import time; time.sleep(30)"]
        with (patch.object(media, "CONVERTER", slow), patch.object(media, "TIMEOUT", 0.2),
              patch.object(subprocess, "Popen", side_effect=record)):
            self.assertEqual(media.dispatch("POST", "/v1/images", body), (504, {}))
        self.assertEqual(len(children), 1)
        self.assertEqual(children[0].returncode, -signal.SIGKILL)
        status, result = media.dispatch("POST", "/v1/images", body)
        self.assertEqual(status, 200)
        self.assertEqual(result[0]["hd"]["width"], 48)

    def test_busy_and_invalid_image(self):
        with media.SLOTS, patch.object(subprocess, "Popen") as run:
            self.assertEqual(media.dispatch("POST", "/v1/images", {}), (429, {}))
            run.assert_not_called()
        invalid = dict(files=[dict(name="bad.jpg", base64="/9j/bad=")])
        self.assertEqual(media.dispatch("POST", "/v1/images", invalid), (400, {}))
        self.assertTrue(media.SLOTS.acquire(blocking=False))
        media.SLOTS.release()

    def test_transforms(self):
        status, pairs = media.dispatch("POST", "/v1/images",
                                       {"files": [fixture(k) for k in ("JPEG", "PNG", "WEBP")]})
        self.assertEqual(status, 200)
        self.assertEqual(len(pairs), 3)
        for pair in pairs:
            for field, edge in (("hd", 1920), ("thumb", 320)):
                jpeg = base64.b64decode(pair[field]["jpeg"])
                self.assertEqual(len(jpeg), pair[field]["bytes"])
                with Image.open(BytesIO(jpeg)) as im:
                    self.assertEqual(im.format, "JPEG")
                    self.assertEqual(im.size, (edge, edge // 2))
                    im.load()

    def test_budget(self):
        self.assertEqual(media.BATCH, 67108864)
        item = fixture(size=(30, 30))
        n = len(base64.b64decode(item["base64"]))
        self.assertEqual(media.compress([item], budget=n)[0]["hd"]["width"], 30)
        with self.assertRaises(ValueError):
            media.compress([item, item | {"name": "two.jpg"}], budget=2*n-1)
        for edge in [1599, 2001]:
            with self.assertRaises(ValueError):
                media.compress([item], edge=edge)

    def test_reject(self):
        item = fixture(size=(10, 10))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            media.compress([item, item | {"name": item["name"].upper()}])
        for name in ["../bad.jpg", "dir/name.jpg", r"..\bad.jpg", "/bad.jpg", "bad.png", "%2f.jpg", "-a.jpg"]:
            with self.assertRaises(ValueError):
                media.compress([item | {"name": name}])
        for data in (b"GIF89a", b"\xff\xd8\xffbroken", b"RIFF0000WEBP"):
            with self.assertRaises(ValueError):
                media.compress([item | {"base64": base64.b64encode(data).decode()}])

    def test_tier(self):
        now = datetime.now(timezone.utc)
        rows = [{"id": str(day), "capturedAt": (now - timedelta(days=day)).isoformat()}
                for day in (364, 365, 366)]
        result = media.plan("site", rows, now)
        self.assertEqual([r["tier"] for r in result], ["standard", "archive", "archive"])
        with self.assertRaises(ValueError):
            media.plan("site", [{"id": "future", "capturedAt": (now + timedelta(seconds=1)).isoformat()}], now)
        for tenant, records in [("..", rows), ("x", rows * 2), ("x", [{"id": "a", "capturedAt": "2026-01-01"}])]:
            with self.assertRaises(ValueError):
                media.plan(tenant, records, now)

    def test_transparent_png_strips_exif(self):
        out = BytesIO()
        exif = Image.Exif()
        exif[270] = "sensitive"
        Image.new("RGBA", (64, 64), (0, 0, 0, 0)).save(out, "PNG", exif=exif)
        pair = media.transform("box.png", out.getvalue(), 1920)
        for key in ("hd", "thumb"):
            with Image.open(BytesIO(base64.b64decode(pair[key]["jpeg"]))) as img:
                self.assertEqual(img.getpixel((10, 10)), (255, 255, 255))
                self.assertFalse(img.getexif())

    def test_animation_and_pixel_limit(self):
        for fmt in ("PNG", "WEBP"):
            out = BytesIO()
            Image.new("RGB", (16, 16), "navy").save(
                out, fmt, save_all=True, append_images=[Image.new("RGB", (16, 16), "red")], duration=100)
            with self.assertRaisesRegex(ValueError, "animation"):
                media.transform("box." + fmt.lower(), out.getvalue(), 1920)
        raw = bytearray(base64.b64decode(fixture("PNG", (1, 1))["base64"]))
        raw[16:24] = struct.pack(">II", 6001, 6000)
        raw[29:33] = struct.pack(">I", zlib.crc32(raw[12:29]))
        with self.assertRaisesRegex(ValueError, "unsupported size"):
            media.transform("box.png", bytes(raw), 1920)

    def test_child_limits_and_original_wire(self):
        with (patch.object(media.resource, "setrlimit") as limit, patch.object(sys, "stdin") as stdin,
              patch.object(sys, "platform", "linux")):
            stdin.buffer.read.return_value = b"{}"
            self.assertEqual(media.convert(), 2)
            limit.assert_any_call(media.resource.RLIMIT_AS, (media.ADDRESS_SPACE, media.ADDRESS_SPACE))
            limit.assert_any_call(media.resource.RLIMIT_FSIZE, (0, 0))
        raw = bytearray(b'{ "files": [] }')
        with patch.object(media.GROUPS, "run", return_value=subprocess.CompletedProcess([], 2)) as run:
            media.dispatch("POST", "/v1/images", raw)
            self.assertIs(run.call_args.args[1], raw)

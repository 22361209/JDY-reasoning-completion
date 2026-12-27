import base64
from datetime import datetime, timedelta, timezone
from io import BytesIO
import unittest

from PIL import Image

import media


def fixture(kind="JPEG", size=(2400, 1200)):
    out = BytesIO()
    Image.new("RGB", size, "navy").save(out, kind)
    return {"name": "test." + kind.lower(), "base64": base64.b64encode(out.getvalue()).decode()}


class Media(unittest.TestCase):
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
        for name in ["../bad.jpg", "dir/name.jpg", r"..\bad.jpg", "/bad.jpg", "bad.png", "%2f.jpg"]:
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
        for tenant, records in [("..", rows), ("x", rows * 2), ("x", [{"id": "a", "capturedAt": "2026-01-01"}])]:
            with self.assertRaises(ValueError):
                media.plan(tenant, records, now)

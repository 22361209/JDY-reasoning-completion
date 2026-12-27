import base64
from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from pathlib import Path
import re
import resource
import subprocess
import sys
from threading import BoundedSemaphore

from PIL import Image, ImageOps

BATCH = 64 * 1024**2
HTTP_LIMIT = 90 * 1024**2
CONVERTER = [sys.executable, "-IB", str(Path(__file__).resolve()), "--convert"]
TIMEOUT = 45
ADDRESS_SPACE = 1280 * 1024**2
SLOTS = BoundedSemaphore(1)
MAX_PIXELS = 36_000_000
KEY = re.compile(r"[A-Za-z0-9_-]{1,80}")
EXTENSIONS = {"JPEG": ("jpg", "jpeg"), "PNG": ("png",), "WEBP": ("webp",)}


def identify(name, data):
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_-]{0,79}\.[A-Za-z]{3,4}", name):
        raise ValueError("invalid file name")
    if data.startswith(b"\xff\xd8\xff"):
        kind = "JPEG"
    elif data.startswith(b"\x89PNG\r\n\x1a\n"):
        kind = "PNG"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        kind = "WEBP"
    else:
        raise ValueError("invalid signature")
    if name.split(".")[1].lower() not in EXTENSIONS[kind]:
        raise ValueError("extension mismatch")
    return kind


def jpeg(image, edge, preview=False):
    scaled = ImageOps.contain(image, (edge, edge), Image.Resampling.LANCZOS) if max(image.size) > edge else image
    for quality in ([80] if preview else [93, 89, 85, 81, 78]):
        out = BytesIO()
        scaled.save(out, "JPEG", quality=quality, optimize=True, progressive=True)
        if out.tell() <= 400_000:
            break
    return dict(width=scaled.width, height=scaled.height, bytes=out.tell(), quality=quality,
                jpeg=base64.b64encode(out.getvalue()).decode())


def transform(name, raw, edge):
    kind = identify(name, raw)
    try:
        with Image.open(BytesIO(raw), formats=[kind]) as source:
            if source.width * source.height > MAX_PIXELS or getattr(source, "n_frames", 1) != 1:
                raise ValueError("unsupported size or animation")
            source.verify()
        with Image.open(BytesIO(raw), formats=[kind]) as source:
            image = ImageOps.exif_transpose(source)
            if "A" in image.getbands() or "transparency" in image.info:
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            else:
                image = image.convert("RGB")
            image.info.clear()
            return dict(name=name, hd=jpeg(image, edge), thumb=jpeg(image, 320, True))
    except (OSError, SyntaxError, Image.DecompressionBombError) as e:
        raise ValueError("invalid image") from e


def compress(files, edge=1920, budget=BATCH):
    if type(edge) is not int or not 1600 <= edge <= 2000 or not 1 <= len(files) <= 32:
        raise ValueError("invalid batch")
    remaining = min(budget, BATCH)
    names, inputs = set(), []
    for item in files:
        name, data = item["name"], item["base64"]
        if not isinstance(name, str) or name.lower() in names or len(data) > ((remaining + 2) // 3) * 4:
            raise ValueError("duplicate or oversized")
        raw = base64.b64decode(data, validate=True)
        remaining -= len(raw)
        if remaining < 0:
            raise ValueError("batch limit")
        identify(name, raw)
        names.add(name.lower())
        inputs.append((name, raw))
    result, output = [], 0
    for name, raw in inputs:
        pair = transform(name, raw, edge)
        output += pair["hd"]["bytes"] + pair["thumb"]["bytes"]
        if output > BATCH:
            raise ValueError("output limit")
        result.append(pair)
    return result


def plan(tenant, records, now):
    if not KEY.fullmatch(tenant) or len(records) > 10000:
        raise ValueError()
    result, seen = [], set()
    for row in records:
        obj = row["id"]
        date = datetime.fromisoformat(row["capturedAt"])
        if not KEY.fullmatch(obj) or obj in seen or date.tzinfo is None or date > now:
            raise ValueError()
        seen.add(obj)
        cold = now - date >= timedelta(days=365)
        result.append(dict(key=f"{tenant}/{obj}.jpg", tier="archive" if cold else "standard"))
    return result


def convert():
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    # Darwin rejects RLIMIT_AS. The Linux worker fails closed if setup fails.
    if sys.platform != "darwin":
        resource.setrlimit(resource.RLIMIT_AS, (ADDRESS_SPACE, ADDRESS_SPACE))
    try:
        raw = sys.stdin.buffer.read(HTTP_LIMIT + 1)
        if len(raw) > HTTP_LIMIT:
            return 2
        body = json.loads(raw)
        del raw
        if not isinstance(body, dict):
            return 2
        result = compress(body["files"], body.get("edge", 1920))
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError):
        return 2
    json.dump(result, sys.stdout)
    return 0


if __name__ == "__main__" and sys.argv[1:] == ["--convert"]:
    raise SystemExit(convert())


from worker_process import ProcessGroups

GROUPS = ProcessGroups()


def isolated(body):
    if not SLOTS.acquire(blocking=False):
        return 429, {}
    try:
        # The HTTP path passes the exact signed byte buffer, never re-encodes it.
        raw = body if isinstance(body, (bytes, bytearray)) else json.dumps(body).encode()
        if len(raw) > HTTP_LIMIT:
            return 413, {}
        child = GROUPS.run(CONVERTER, raw, TIMEOUT, HTTP_LIMIT)
        if child.returncode:
            return (400 if child.returncode == 2 else 500), {}
        return 200, json.loads(child.stdout)
    except subprocess.TimeoutExpired:
        return 504, {}
    except (OSError, ValueError):
        return 500, {}
    finally:
        SLOTS.release()


def dispatch(method, path, body):
    if method == "POST" and path == "/v1/images":
        return isolated(body)
    if method == "POST" and path == "/v1/plan":
        try:
            return 200, plan(body["tenant"], body["records"], datetime.now(timezone.utc))
        except (KeyError, TypeError, ValueError, OverflowError):
            return 400, {}
    return 404, {}


if __name__ == "__main__":
    from worker_http import serve
    try:
        serve("media", HTTP_LIMIT, dispatch, concurrent=True, raw_paths={"/v1/images"})
    finally:
        GROUPS.close()

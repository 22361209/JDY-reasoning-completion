"""ZIP trusted media-worker JPEGs only. Executed in a disposable subprocess."""
import base64
from io import BytesIO
import json
import re
import resource
import sys
from zipfile import ZipFile


def render(files, budget):
    if not 1 <= len(files) <= 128:
        raise ValueError()
    buf = BytesIO()
    seen = set()
    with ZipFile(buf, "w") as out:
        for entry in files:
            name = entry["name"]
            data = base64.b64decode(entry["jpeg"], validate=True)
            if (not re.fullmatch(r"[A-Za-z0-9_-]{1,80}\.jpg", name)
                    or name.lower() in seen or not data.startswith(b"\xff\xd8\xff")
                    or not data.endswith(b"\xff\xd9")):
                raise ValueError()
            seen.add(name.lower())
            out.writestr(name, data)
            if buf.tell() > budget:
                raise ValueError()
    if buf.tell() > budget:
        raise ValueError()
    return buf.getvalue()


if __name__ == "__main__":
    memory, budget = map(int, sys.argv[1:])
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
    payload = sys.stdin.buffer.read(budget + 1)
    if len(payload) > budget:
        raise ValueError()
    sys.stdout.buffer.write(render(json.loads(payload)["files"], budget))

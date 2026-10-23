"""Batch only the already sealed run capabilities; reuse the fd-relative primitive."""
import hashlib
import importlib.util
import json
import os
import sys

spec = importlib.util.spec_from_file_location("safe_unlink", os.path.join(os.path.dirname(__file__), "regression-safe-unlink.py"))
primitive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(primitive)
items = json.load(sys.stdin)
if not isinstance(items, list) or len(items) > 20000:
    raise RuntimeError("invalid finite deletion batch")
for item in items:
    capability = item["capability"]
    expected = item["expected"]
    descriptors = []
    try:
        parent = os.open(".", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=3)
        descriptors.append(parent)
        if not primitive.same_identity(os.fstat(parent), capability["root"], directory=True):
            raise RuntimeError("ROOT_CHANGED")
        for ancestor in capability["ancestors"]:
            parent = os.open(ancestor["name"], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
            descriptors.append(parent)
            if not primitive.same_identity(os.fstat(parent), ancestor, directory=True):
                raise RuntimeError("ANCESTOR_CHANGED")
        if expected["kind"] == "directory":
            observed = os.stat(capability["leaf"]["name"], dir_fd=parent, follow_symlinks=False)
            if not primitive.same_identity(observed, expected, directory=True):
                raise RuntimeError("DIRECTORY_CHANGED")
            # Removing owned children changes directory nlink on APFS. Identity remains fixed.
            capability["leaf"]["nlink"] = observed.st_nlink
        if expected["kind"] == "file":
            fd = os.open(capability["leaf"]["name"], os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent)
            descriptors.append(fd)
            before = os.fstat(fd)
            content_hash = hashlib.sha256()
            while True:
                chunk = os.read(fd, 65536)
                if not chunk:
                    break
                content_hash.update(chunk)
            after = os.fstat(fd)
            if (not primitive.same_identity(after, expected) or after.st_size != expected["size"]
                    or abs(after.st_mtime_ns / 1e6 - expected["mtimeMs"]) > 0.001
                    or abs(after.st_ctime_ns / 1e6 - expected["ctimeMs"]) > 0.001
                    or before.st_mtime_ns != after.st_mtime_ns or before.st_ctime_ns != after.st_ctime_ns
                    or content_hash.hexdigest() != expected["sha256"]):
                raise RuntimeError("CONCURRENT_CHANGE")
    finally:
        for fd in reversed(descriptors):
            os.close(fd)
    sys.argv = [spec.origin, json.dumps(capability)]
    primitive.main()
    receipt = {"relative": item["relative"], "device": expected["device"], "inode": expected["inode"], "status": "DELETED"}
    os.write(4, (json.dumps(receipt) + "\n").encode())
    os.fsync(4)
print(json.dumps({"deleted": len(items)}))

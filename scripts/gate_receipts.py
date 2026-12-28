"""Single-use local all-gate prefix, stored outside the checkout."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import stat
import tempfile

from dbpt_runtime import require


STAGES = ("frontend", "slice1", "slice3a", "drill")


def binding(root, head, base, versions):
    lock = hashlib.sha256(json.dumps(versions, sort_keys=True).encode())
    for name in ("config/test-runtime.json", "package-lock.json", "frontend/package-lock.json",
                 "backend/pom.xml", "backend/.mvn/wrapper/maven-wrapper.properties"):
        lock.update(name.encode() + b"\0" + hashlib.sha256((root / name).read_bytes()).digest())
    return dict(head=head, base=base, lock=lock.hexdigest())


def private_file(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600, "Unsafe local receipt")
    return path.read_bytes()


class Prefix:
    """Authenticate only completed stages. Never deserialize runner arguments or commands."""
    def __init__(self, git_dir, identity, resume):
        root = Path(git_dir) / "bld-gates"
        root.mkdir(mode=0o700, exist_ok=True)
        require(root.resolve() == root and root.stat().st_uid == os.getuid()
                and stat.S_IMODE(root.stat().st_mode) == 0o700, "Unsafe receipt directory")
        key = root / "key"
        if not key.exists():
            with os.fdopen(os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as stream:
                stream.write(secrets.token_bytes(32))
        self.key = private_file(key)
        require(len(self.key) == 32, "Invalid local key")
        self.path = root / "prefix.json"
        self.identity = identity
        self.done = []
        self.pending = []
        self.dist = None
        if self.path.exists() or self.path.is_symlink():
            raw = private_file(self.path)
            # Consume before starting. An interruption cannot resurrect stale successes.
            self.path.unlink()
            if resume:
                try:
                    record = json.loads(raw)
                    payload = record["payload"]
                    if hmac.compare_digest(self.sign(payload), record["signature"]) and payload["identity"] == identity:
                        stages = payload["cleanPass"]
                        if stages == list(STAGES[:len(stages)]):
                            self.pending = list(stages)
                            self.dist = payload["dist"]
                except (ValueError, KeyError, TypeError):
                    pass

    def sign(self, payload):
        return hmac.digest(self.key, json.dumps(payload, sort_keys=True).encode(), "sha256").hex()

    def skip(self, stage, summary):
        if not self.pending:
            return False
        require(self.pending.pop(0) == stage, "Non-contiguous resume")
        self.done.append(stage)
        summary.setdefault("resumed", []).append(stage)
        return True

    def passed(self, stage, summary):
        require("failure" not in summary and stage == STAGES[len(self.done)], "Unverified stage")
        if stage == "frontend":
            self.dist = summary["dist"]
        else:
            require(summary[stage], "No cleanup receipts")
        self.done.append(stage)

    def save(self):
        if not self.done:
            return
        payload = dict(identity=self.identity, cleanPass=self.done, dist=self.dist)
        record = dict(payload=payload, signature=self.sign(payload))
        with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as stream:
            try:
                stream.write(json.dumps(record).encode())
                stream.flush()
                os.replace(stream.name, self.path)
            finally:
                Path(stream.name).unlink(missing_ok=True)

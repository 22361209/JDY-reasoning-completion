"""Single-use local all-gate prefix, stored outside the checkout."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import stat
import shutil
import subprocess
import tempfile

from dbpt_runtime import require


STAGES = ("frontend", "slice1", "slice3a", "drill")


def input_manifest(root):
    # Index names, working-copy bytes. Git's clean filters (notably CRLF)
    # can hide byte changes even when porcelain reports a clean checkout.
    paths = subprocess.check_output(["git", "ls-files", "--cached", "-z"], cwd=root)
    require(paths and paths.endswith(b"\0"), "Missing tracked inputs")
    digest = hashlib.sha256()
    parents = set()
    for raw in paths[:-1].split(b"\0"):
        path = root / os.fsdecode(raw)
        if path.parent not in parents:
            require(path.parent.resolve() == path.parent, "Unsafe tracked directory")
            parents.add(path.parent)
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode), "Unsafe tracked input")
        with path.open("rb") as stream:
            content = hashlib.file_digest(stream, "sha256").digest()
        digest.update(raw + b"\0" + stat.S_IMODE(info.st_mode).to_bytes(2, "big") + content)
    return digest.hexdigest()


def tool_versions():
    tools = {}
    for name, option in (("node", "--version"), ("java", "-version")):
        path = shutil.which(name)
        require(path, "Missing " + name)
        real = Path(path).resolve(strict=True)
        version = subprocess.check_output([path, option], stderr=subprocess.STDOUT, text=True, timeout=10).strip()
        require(real.is_file() and version, "Invalid " + name)
        tools[name] = [path, str(real), version]
    return tools


def tool_digest(tools):
    return hashlib.sha256(json.dumps(tools, sort_keys=True).encode()).hexdigest()


def binding(root, head, base, versions, selection=()):
    tools = tool_versions()
    require("toolDigest" not in versions or versions["toolDigest"] == tool_digest(tools), "Gate tools changed")
    lock = hashlib.sha256(json.dumps(versions, sort_keys=True).encode())
    for name in ("config/test-runtime.json", "package-lock.json", "frontend/package-lock.json",
                 "backend/pom.xml", "backend/.mvn/wrapper/maven-wrapper.properties"):
        lock.update(name.encode() + b"\0" + hashlib.sha256((root / name).read_bytes()).digest())
    executable = os.environ.get("BLD_QUALITY_PYTHON") or shutil.which("python3")
    require(executable and os.access(executable, os.X_OK), "Missing quality interpreter")
    renderer = Path(executable).resolve(strict=True)
    require(renderer.is_file(), "Invalid quality interpreter")
    # Two virtualenvs can share a symlink target but have different packages.
    with renderer.open("rb") as stream:
        binary = hashlib.file_digest(stream, "sha256").hexdigest()
    # Use the same interpreter path, isolated flags and empty environment as PrivateImages.
    version = subprocess.check_output(
        [executable, "-I", "-B", "-c", "import sys; print(sys.version)"],
        env={}, text=True, timeout=10).strip()
    require(version, "Missing quality interpreter version")
    selected = hashlib.sha256(json.dumps(selection, sort_keys=True).encode()).hexdigest()
    return dict(head=head, base=base, lock=lock.hexdigest(), inputs=input_manifest(root),
                renderer=[str(executable), str(renderer), binary, version], selection=selected, tools=tools)


def private_file(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
            and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o600, "Unsafe local receipt")
    return path.read_bytes()


class Prefix:
    """Authenticate only completed stages. Never deserialize runner arguments or commands."""
    def __init__(self, git_dir, current_binding, resume):
        self.current_binding = current_binding
        self.identity = current_binding()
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
        self.invalid = False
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
                    if hmac.compare_digest(self.sign(payload), record["signature"]) and payload["identity"] == self.identity:
                        stages = payload["cleanPass"]
                        if len(stages) >= 2 and stages == list(STAGES[:len(stages)]):
                            self.pending = list(stages)
                            self.dist = payload["dist"]
                except (ValueError, KeyError, TypeError):
                    pass

    def invalidate(self):
        self.pending.clear()
        self.done.clear()
        self.dist = None
        self.invalid = True

    def verify_inputs(self):
        try:
            require(self.current_binding() == self.identity, "Gate inputs changed")
        except Exception:
            # A later restoration must never revalidate a rejected prefix.
            self.invalidate()
            raise

    def sign(self, payload):
        return hmac.digest(self.key, json.dumps(payload, sort_keys=True).encode(), "sha256").hex()

    def skip(self, stage, summary):
        if not self.pending:
            return False
        require(self.pending.pop(0) == stage, "Non-contiguous resume")
        self.done.append(stage)
        summary.setdefault("resumed", []).append(stage)
        return True

    def passed_pair(self, summary):
        require(not self.done and not self.pending and summary.get("slice1") and summary.get("dist")
                and "failure" not in summary and summary.get("sha") == self.identity["head"],
                "Incomplete opening pair")
        self.dist = summary["dist"]
        self.done.extend(STAGES[:2])

    def passed(self, stage, summary):
        require("failure" not in summary and 2 <= len(self.done) < len(STAGES)
                and stage == STAGES[len(self.done)], "Unverified stage")
        require(summary[stage], "No cleanup receipts")
        self.done.append(stage)

    def save(self):
        if self.invalid or len(self.done) < 2:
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

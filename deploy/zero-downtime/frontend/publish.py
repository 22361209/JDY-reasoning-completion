"""Publish trusted immutable Vite output. The root belongs solely to this publisher."""
import argparse
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from html.parser import HTMLParser

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import durable


class Index(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = set()
        self.entry = False

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ("src", "href") and value:
                relative = re.split("[?#]", value)[0].removeprefix("./").removeprefix("/")
                if relative.startswith("assets/"):
                    self.refs.add(relative)
                    self.entry |= tag == "script" and relative.endswith((".js", ".mjs"))


def check(tree):
    if tree.is_symlink() or not tree.is_dir():
        raise ValueError("invalid release")
    files = set()
    for item in tree.rglob("*"):
        if item.is_symlink() or not (item.is_file() or item.is_dir()):
            raise ValueError("unsafe release entry")
        if item.is_file() and item.stat().st_size:
            files.add(item.relative_to(tree).as_posix())
        elif item.is_file() and "assets" in item.parts:
            raise ValueError("empty asset")
    index = Index()
    index.feed((tree / "index.html").read_text("utf-8"))
    if not index.entry or not index.refs <= files:
        raise ValueError("missing entry or referenced assets")
    return sorted(f for f in files if f.startswith("assets/"))


def check_pool(root, tree):
    pending = []
    for name in check(tree):
        asset = root / name
        if asset.is_symlink() or asset.resolve().parent != asset.parent:
            raise ValueError("unsafe asset destination")
        if asset.exists():
            if asset.read_bytes() != (tree / name).read_bytes():
                raise ValueError("immutable URL collision: " + name)
        else:
            pending.append(name)
    return pending


def switch(root, target):
    temp = root / ".next"
    if temp.exists() and not temp.is_symlink():
        raise ValueError("unexpected .next")
    subprocess.run(["ln", "-sfn", "releases/" + target, temp], check=True)
    start = time.monotonic_ns()
    if sys.platform == "darwin":
        os.replace(temp, root / "current")  # BSD mv has no -T
    else:
        subprocess.run(["mv", "-Tf", temp, root / "current"], check=True)
    return time.monotonic_ns() - start


def recover(root):
    """An outstanding intent means the transaction did not commit. Undo idempotently."""
    pending = root / ".publish.pending"
    if not pending.exists():
        return
    intent = json.loads(pending.read_text())
    draft, count = intent["draft"], intent["count"]
    before, target = draft["from"], draft["to"]
    current = root / "current"
    actual = os.readlink(current) if current.is_symlink() else None
    expected = "releases/" + before if before else None
    if actual == "releases/" + target:
        if before:
            os.replace(root / ".restore", current)
        else:
            current.unlink()
    elif actual != expected or (actual is None and current.exists()):
        raise RuntimeError("unrecognized current during recovery")
    durable.sync_dir(root)
    ledger = root / "receipts.jsonl"
    lines = ledger.read_text().splitlines(keepends=True) if ledger.exists() else []
    if len(lines) == count + 1:
        last = json.loads(lines[-1])
        if not draft.items() <= last.items():
            raise RuntimeError("unexpected receipt during recovery")
        if count:
            os.replace(root / ".receipts.restore", ledger)
        else:
            ledger.unlink()
        durable.sync_dir(root)
    elif len(lines) != count:
        raise RuntimeError("unexpected receipt count")
    durable.forget(pending)
    # The rolled-back copy was never recorded and would evade normal pruning.
    if not draft["rollback"] and target != before:
        tree = root / "releases" / target
        if (re.fullmatch(r"[a-f0-9]{7,64}-\d{8}T\d{12}Z", target)
                and not tree.is_symlink() and tree.is_dir()
                and [tree.stat().st_dev, tree.stat().st_ino] == intent["tree"]):
            shutil.rmtree(tree)


def commit(root, events, draft):
    pending = root / ".publish.pending"
    restore = root / ".restore"
    backup = root / ".receipts.restore"
    ledger = root / "receipts.jsonl"
    if restore.is_symlink():
        restore.unlink()
    backup.unlink(missing_ok=True)
    if draft["from"]:
        restore.symlink_to("releases/" + draft["from"])
        # Reserve both rollback entries while the disk still has space.
        os.link(ledger, backup)
    tree = (root / "releases" / draft["to"]).stat()
    durable.store(pending, json.dumps(dict(count=len(events), draft=draft, tree=[tree.st_dev, tree.st_ino])))
    try:
        event = dict(draft, switch_ns=switch(root, draft["to"]))
        durable.sync_dir(root)
        durable.store(ledger,
                      "".join(json.dumps(row) + "\n" for row in [*events, event]))
    except BaseException:
        recover(root)
        raise
    durable.forget(pending)
    return event


def publish(args):
    root = args.root.resolve(strict=True)
    releases = root / "releases"
    pool = root / "assets"
    current = root / "current"
    for directory in (pool, releases):
        if directory.is_symlink():
            raise ValueError("managed directory is a link")
        directory.mkdir(exist_ok=True)
    with (root / ".publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        recover(root)
        ledger = root / "receipts.jsonl"
        events = [json.loads(line) for line in ledger.read_text().splitlines()] if ledger.exists() else []
        last = events[-1] if events else {}
        before = last.get("to")
        if before:
            if os.readlink(current) != "releases/" + before:
                raise ValueError("current disagrees with receipts")
        elif current.is_symlink() or current.exists():
            raise ValueError("unmanaged current")
        ts = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        if args.rollback:
            target = last.get("from")
            if not target:
                raise ValueError("no rollback release")
        else:
            if not args.sha or not re.fullmatch("[a-f0-9]{7,64}", args.sha):
                raise ValueError("expected lowercase commit SHA")
            source = args.dist.resolve(strict=True)
            if root.is_relative_to(source) or source.is_relative_to(root):
                raise ValueError("dist and root overlap")
            check_pool(root, source)
            target = args.sha + "-" + ts
            shutil.copytree(source, releases / target, symlinks=True)
        tree = releases / target
        for name in check_pool(root, tree):
            asset = root / name
            asset.parent.mkdir(parents=True, exist_ok=True)
            os.link(tree / name, asset)
        draft = {"at": ts, "rollback": args.rollback, "from": before, "to": target}
        print(json.dumps(commit(root, events, draft)))
        # Only remove known release directories. Immutable assets outlive old tabs.
        ordered = list(dict.fromkeys([target] + [e["to"] for e in reversed(events)]))
        for old in ordered[args.keep:]:
            path = releases / old
            if re.fullmatch(r"[a-f0-9]{7,64}-\d{8}T\d{12}Z", old) and path.is_dir() and not path.is_symlink():
                shutil.rmtree(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dist", type=Path)
    mode.add_argument("--rollback", action="store_true")
    parser.add_argument("--sha")
    parser.add_argument("--keep", type=int, default=5)
    args = parser.parse_args()
    if args.keep < 2:
        parser.error("--keep needs at least two releases")
    publish(args)

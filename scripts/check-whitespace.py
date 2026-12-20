#!/usr/bin/env python3
"""Check two Git trees, preserving exact A224 evidence from 83471162...9c135b45."""
import json
from pathlib import Path
import subprocess
import sys

BASELINE = "9c135b45b4b8fd24f5331f04347e3518911862de"


def git(*args):
    return subprocess.check_output(["git", *args])


def baseline_blobs(approved):
    # Batch the equivalent of rev-parse BASELINE:path, with literal filenames.
    entries = git("--literal-pathspecs", "ls-tree", "-rz", BASELINE, "--", *approved)
    blobs = {}
    for entry in entries.split(b"\0"):
        if entry:
            metadata, path = entry.decode().split("\t", 1)
            _, kind, oid = metadata.split()
            if kind == "blob":
                blobs[path] = oid
    return blobs


def check(base, head):
    approved = json.loads(Path(__file__).with_name("a224-whitespace.json").read_text())
    if not isinstance(approved, dict) or not approved or not all(
        path and "\0" not in path and isinstance(oid, str) for path, oid in approved.items()
    ):
        print("whitespace FAIL: invalid exemption list")
        return 2
    baseline = baseline_blobs(approved)
    for path, oid in approved.items():
        if baseline.get(path) != oid:
            print(f"whitespace FAIL: not an exact baseline blob: {path}")
            return 2
    paths = [":(literal)" + name for name in approved]
    changed = git("diff", "--no-renames", "--name-only", "-z", base, head, "--", *paths)
    touched = set(changed.decode().split("\0"))
    exempt, revised = [], []
    for entry in git("--literal-pathspecs", "ls-tree", "-rz", head, "--", *approved).split(b"\0"):
        if not entry:
            continue
        metadata, name = entry.decode().split("\t", 1)
        if name not in touched:
            continue
        if metadata.split()[2] == approved.get(name):
            exempt.append(":(exclude,literal)" + name)
        else:
            revised.append(name)

    def errors(old, filters):
        return subprocess.run(["git", "diff", "--no-renames", "--check", old, head, "--", *filters]).returncode

    # Recheck even unchanged offending lines in any edited evidence file.
    status = errors(base, exempt + [":(exclude,literal)" + p for p in revised])
    if revised:
        empty = git("hash-object", "-t", "tree", "/dev/null").strip().decode()
        status = errors(empty, [":(literal)" + p for p in revised]) or status
    print(f"whitespace {'FAIL' if status else 'PASS'}: {len(exempt)} exact A224 blobs, {len(revised)} revised")
    return status


if __name__ == "__main__":
    base, head = sys.argv[1:]
    sys.exit(check(base, head))

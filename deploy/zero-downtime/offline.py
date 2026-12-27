"""Offline only. Run with python3 -B deploy/zero-downtime/offline.py."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).resolve().parent
SERVICES = HERE.parents[1] / "services"
RUN = HERE / ".run"


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return unittest.defaultTestLoader.loadTestsFromModule(module)


def identity(path):
    stat = path.lstat()
    return stat.st_dev, stat.st_ino


def main():
    os.umask(0o077)
    RUN.mkdir()
    owner = identity(RUN)
    print("sandbox", RUN, owner, flush=True)
    try:
        os.environ["TMPDIR"] = str(RUN)
        dirs = [HERE, HERE / "bluegreen", HERE / "staging", SERVICES / "media-worker",
                SERVICES / "export-worker"]
        sys.path[:0] = list(map(str, dirs))
        suite = unittest.TestSuite(load(p) for d in dirs for p in sorted(d.glob("test_*.py")))
        return not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful()
    finally:
        assert identity(RUN) == owner
        inventory = {p: identity(p) for p in RUN.rglob("*")}
        for p in sorted(inventory, key=lambda path: -len(path.parts)):
            if identity(p) != inventory[p] or identity(RUN) != owner:
                raise RuntimeError("sandbox identity changed")
            if p.is_symlink() or p.is_file():
                p.unlink()
            else:
                p.rmdir()
        RUN.rmdir()
        print("cleaned", len(inventory), "entries and root", owner)


if __name__ == "__main__":
    sys.exit(main())

"""Offline preflight. Only trusted operators supply the production inventory."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat

SECRETS = ("INIT", "MAINT", "DB_PASSWORD", "LOOKUP", "TENANT_KEY", "INQUIRY_KEY", "PREVIEW_KEY")


def validate(env, inventory, base=Path("/srv/bld-staging")):
    if env.get("COMPOSE_PROJECT_NAME", "bld-staging") != "bld-staging":
        raise ValueError("project override")
    if any(k.startswith(("BLD_", "JDY_", "POSTGRES_", "DOCKER_", "COMPOSE_FILE")) for k in env):
        raise ValueError("use a clean environment")
    if env["STAGE_DB"] != "erp_staging" or env["STAGE_DB"] in inventory["databases"]:
        raise ValueError("database collision")
    denied = set(inventory["sha256"])
    if len(denied) < 6 or not all(re.fullmatch("[a-f0-9]{64}", x) for x in denied):
        raise ValueError("production credential inventory incomplete")
    seen = set()
    names = SECRETS
    if env.get("STAGE_ADMIN") or env.get("STAGE_ADMIN_PASSWORD"):
        if not re.fullmatch(r"stage_[a-zA-Z0-9_-]{4,40}", env["STAGE_ADMIN"]):
            raise ValueError("use a staging bootstrap account")
        names += ("ADMIN_PASSWORD",)
    for name in names:
        value = env["STAGE_" + name]
        if (not re.fullmatch(r"[A-Za-z0-9+/]{43}=", value) or len(set(value)) < 10
                or base64.b64encode(base64.b64decode(value, validate=True)).decode() != value):
            raise ValueError("expected fresh base64 secret for " + name)
        digest = hashlib.sha256(value.encode()).hexdigest()
        if digest in denied or digest in seen:
            raise ValueError("credential reused")
        seen.add(digest)
    roots = [Path(p) for p in inventory["roots"]]
    if len(roots) < 3 or not all(p.is_absolute() and p == p.resolve() for p in roots):
        raise ValueError("production path inventory incomplete")
    for tier in ("hot", "cold", "backup"):
        p = Path(env["STAGE_" + tier.upper()])
        missing = tier == "backup" and not os.path.lexists(p)
        if (p != base / tier or p.resolve(strict=not missing) != p or not (missing or p.is_dir())
                or any(ch in str(p) for ch in "$\n\r")):
            raise ValueError("invalid staging root")
        if tier == "backup" and not missing:
            info = p.lstat()
            if (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) != (10001, 10001, 0o700):
                raise ValueError("backup directory requires 10001:10001 mode 0700")
        for other in roots:
            if p.is_relative_to(other) or other.is_relative_to(p) or (
                    not missing and other.exists() and other.samefile(p)):
                raise ValueError("overlap with protected directory")
        roots.append(p)
    # Fail closed on Linux bind mounts of production subdirectories.
    info = Path("/proc/self/mountinfo")
    if info.exists():
        for line in info.read_text().splitlines():
            mount = Path(line.split()[4])
            if mount != Path("/") and (mount.is_relative_to(base) or base.is_relative_to(mount)):
                raise ValueError("staging paths require plain directories on root filesystem")


def prepare_backup(path):
    # Never take over or change permissions on a pre-existing directory.
    if not os.path.lexists(path):
        path.mkdir(mode=0o700)
        fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
        try:
            os.fchown(fd, 10001, 10001)
            os.fchmod(fd, 0o700)
        finally:
            os.close(fd)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("inventory", type=Path)
    parser.add_argument("--up", action="store_true", help="explicitly start the verified local project")
    args = parser.parse_args()
    inventory = json.loads(args.inventory.read_text())
    validate(os.environ, inventory)
    if args.up:
        prepare_backup(Path(os.environ["STAGE_BACKUP"]))
        validate(os.environ, inventory)
    print("PASS bld-staging / erp_staging / 127.0.0.1:28088", flush=True)
    if args.up:
        clean = {k: v for k, v in os.environ.items() if k.startswith("STAGE_") or k in ("PATH", "HOME")}
        os.execvpe("docker", ["docker", "--context", "default", "compose", "--env-file", "/dev/null",
                             "-p", "bld-staging", "-f", "docker-compose.staging.yml", "up", "-d", "--build"], clean)

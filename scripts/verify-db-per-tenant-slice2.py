"""Run only against a fresh disposable cluster, recycling slice one provisioning."""
import base64
import importlib.util
import os
from pathlib import Path
import secrets
import signal
import subprocess
import tempfile
import time

spec = importlib.util.spec_from_file_location("dbpt", Path(__file__).with_name("verify-db-per-tenant-slice1.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
backend = s.ROOT / "backend"
parent = s.ROOT / "verification/runs/dbpt/s2"
parent.mkdir(parents=True, exist_ok=True)


def verify(work):
    cp = work / "classpath"
    subprocess.run(["./mvnw", "-o", "-q", "compile", "dependency:build-classpath",
                    f"-Dmdep.outputFile={cp}"], cwd=backend, check=True)
    s.classpath = str(backend / "target/classes") + os.pathsep + cp.read_text()
    ops = s.OPS
    java = work / "DbptFlyway.java"
    java.write_text((ops / java.name).read_text().replace("55439", "55440"))

    def migrate(db, user, location):
        s.run("java", "-cp", s.classpath, java, db, user, location, PGPASSWORD=s.KEYS[user])

    s.migrate = migrate
    s.ops("bootstrap", s.ADMIN, s.ADMIN, s.KEYS[s.MAINT])
    env = dict(os.environ, JDY_DB_URL="jdbc:postgresql://127.0.0.1:55440/erp_platform",
               JDY_DB_USERNAME="erp_platform_runtime",
               JDY_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
    env["JDY_DB_PASSWORD"] = s.KEYS[s.provision("erp_platform")]
    for letter in "ab":
        env["DBPT_" + letter.upper()] = s.KEYS[s.provision("erp_t_" + letter * 32)]
    subprocess.run(["./mvnw", "-o", "-Dtest=DbPerTenantIsolationTest", "test"],
                   env=env, cwd=backend, check=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory(dir=parent) as path:
        s.cid = s.run("docker", "create", "--name", "erp-dbpt-s2-pg", "--tmpfs",
                      "/var/lib/postgresql/data", "-p", "127.0.0.1:55440:5432",
                      "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256",
                      "postgres:16", POSTGRES_PASSWORD=s.KEYS[s.ADMIN])
        try:
            print("Created", s.cid, flush=True)
            signal.signal(signal.SIGTERM, lambda *_: exit(1))
            s.run("docker", "start", s.cid)
            for _ in range(60):
                try:
                    assert s.query(s.ADMIN, "SHOW server_version_num").startswith("16")
                    break
                except RuntimeError:
                    time.sleep(.5)
            else:
                raise RuntimeError("PG16 unavailable")
            verify(Path(path))
        finally:
            s.run("docker", "rm", "-fv", s.cid)
            assert not s.run("docker", "ps", "-aq", "--filter", "id=" + s.cid)
            print("Removed", s.cid)

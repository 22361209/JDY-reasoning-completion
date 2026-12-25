"""Run only against a fresh disposable cluster, recycling slice one provisioning."""
import base64
import importlib.util
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

import dbpt_runtime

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
    java = s.OPS / "DbptFlyway.java"

    def migrate(db, user, location):
        s.run("java", "-cp", s.classpath, java, db, user, location, PGPASSWORD=s.KEYS[user])

    s.migrate = migrate
    s.ops("bootstrap", s.ADMIN, s.ADMIN, s.KEYS[s.MAINT])
    env = dict(os.environ, BLD_DB_URL=os.environ["BLD_DB_URL"],
               BLD_DB_USERNAME="erp_platform_runtime",
               BLD_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
    env["BLD_DB_PASSWORD"] = s.KEYS[s.provision("erp_platform")]
    for letter in "ab":
        env["DBPT_" + letter.upper()] = s.KEYS[s.provision("erp_t_" + letter * 32)]
    subprocess.run(["./mvnw", "-o", "-Dtest=DbPerTenantIsolationTest", "test"],
                   env=env, cwd=backend, check=True)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory(dir=parent) as path:
        with dbpt_runtime.postgres(s.KEYS[s.ADMIN]) as s.cid:
            verify(Path(path))

"""Run only against a fresh disposable cluster, recycling slice one provisioning."""
import base64
import json
import sys
import importlib.util
import os
from pathlib import Path
import secrets
import signal
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location("dbpt", Path(__file__).with_name("verify-db-per-tenant-slice1.py"))
s = importlib.util.module_from_spec(spec)
spec.loader.exec_module(s)
backend = s.ROOT / "backend"
parent = s.ROOT / "verification/runs/dbpt/s3a"
parent.mkdir(parents=True, exist_ok=True)


def drill(work):
    target = s.run("docker", "create", "--name", "erp-dbpt-s3a-restore", "--tmpfs",
                   "/var/lib/postgresql/data", "-e", "POSTGRES_PASSWORD", "postgres:16",
                   POSTGRES_PASSWORD=secrets.token_hex(32))
    try:
        print("Created restore cluster",target,flush=True)
        s.run("docker","start",target)
        for _ in range(60):
            try:
                s.run("docker","exec",target,"pg_isready","-h","127.0.0.1","-U","postgres")
                break
            except RuntimeError:
                time.sleep(.5)
        else:
            raise RuntimeError("PG16 restore target not ready")
        for name in ["erp_platform","erp_t_"+"a"*32]:
            cli = [sys.executable,"-B",s.ROOT/"scripts/erp-backup.py"]
            result = json.loads(s.run(*cli,"backup","--directory",work,"--database",name,
                                      "--container",s.cid[:32],"--user",s.MAINT))
            print(name,result["tables"],"tables",flush=True)
            folder = result["directory"]
            print(s.run(*cli,"verify","--directory",folder))
            print(s.run(*cli,"restore","--directory",folder,"--container",target[:32],
                        "--user","postgres","--database","postgres","--target-database",name))
    finally:
        s.run("docker","rm","-fv",target)
        assert not s.run("docker","ps","-aq","--filter","id="+target)
        print("Removed restore cluster",target)


def verify(work):
    cp = work / "classpath"
    subprocess.run(["./mvnw", "-o", "-q", "compile", "dependency:build-classpath",
                    f"-Dmdep.outputFile={cp}"], cwd=backend, check=True)
    s.classpath = str(backend / "target/classes") + os.pathsep + cp.read_text()
    ops = s.OPS
    java = work / "DbptFlyway.java"
    java.write_text((ops / java.name).read_text().replace("55439", "55441"))

    def migrate(db, user, location):
        s.run("java", "-cp", s.classpath, java, db, user, location, PGPASSWORD=s.KEYS[user])

    s.migrate = migrate
    env = dict(os.environ, JDY_DB_URL="jdbc:postgresql://127.0.0.1:55441/erp_platform",
               JDY_DB_USERNAME="erp_platform_runtime",
               JDY_TENANT_CREDENTIAL_KEY=base64.b64encode(secrets.token_bytes(32)).decode())
    env["JDY_DB_PASSWORD"] = s.KEYS["erp_platform_runtime"]
    for letter in "ab":
        env["DBPT_" + letter.upper()] = s.KEYS[s.provision("erp_t_" + letter * 32)]
    if sys.argv[1:] == ["--drill"]:
        s.run("java","-cp",s.classpath,java,"erp_platform",s.MAINT,"platform/migration",
              PGPASSWORD=s.KEYS[s.MAINT])
        tenant = "erp_t_"+"a"*32
        ids = s.query(tenant,"INSERT INTO tenant_runtime_state(database_id,account_set_id,account_set_code) "
                      "VALUES(gen_random_uuid(),gen_random_uuid(),'A') RETURNING database_id,account_set_id",s.MAINT).split('|')
        s.query("erp_platform",f"INSERT INTO sys_account_set(id,code,name,database_name,database_id,attachment_prefix,"
                               f"redis_key_prefix) VALUES ('{ids[1]}','A','A','{tenant}','{ids[0]}','A','A')",s.MAINT)
        s.query(tenant,"""UPDATE md_product SET drawing_file_name='check.txt',
            drawing_file_data='[{"name":"check.txt","type":"text/plain","size":3,"data":"data:text/plain;base64,YWJj"}]'
            WHERE code='CP-001'""",s.MAINT)
        return drill(work)
    s.query("postgres","CREATE DATABASE outsourcing_baseline OWNER erp_maintenance")
    env.update(JDY_MAINTENANCE_DB_USERNAME=s.MAINT, JDY_MAINTENANCE_DB_PASSWORD=s.KEYS[s.MAINT],
               DBPT_OUTSOURCING_URL="jdbc:postgresql://127.0.0.1:55441/outsourcing_baseline",
               JDY_BOOTSTRAP_ADMIN="owner_"+secrets.token_hex(6), JDY_BOOTSTRAP_PASSWORD=secrets.token_urlsafe(32), DBPT_WORK=str(work))
    for name in ("pg_dump", "pg_restore"):
        wrapper = work / name
        wrapper.write_text("#!/bin/sh\nshift 5\nexec docker exec -i -e PGPASSWORD " + s.cid +
                           " " + name + ' -w -h 127.0.0.1 "$@"\n')
        wrapper.chmod(0o700)
    env["PATH"] = str(work) + os.pathsep + env["PATH"]
    redis = s.run("docker","create","--name","erp-dbpt-s3a-redis","--tmpfs","/data",
                  "-p","127.0.0.1:55442:6379","redis:7","redis-server","--save","","--appendonly","no")
    try:
        print("Created Redis",redis,flush=True)
        s.run("docker","start",redis)
        env.update(JDY_REDIS_HOST="127.0.0.1",JDY_REDIS_PORT="55442")
        reports = backend / "target/surefire-reports"
        for old in reports.glob("TEST-*.xml"):
            old.unlink()
        subprocess.run([s.ROOT/"scripts/backend-test.sh"],env=env,cwd=s.ROOT,check=True)
        suites = {
            "PartnerPriceWriterTest", "ProductFitmentTest", "ArchitectureTest", "BackupFileTest", "DbPerTenantHttpSecurityTest", "DbPerTenantIsolationTest", "OutsourcingBaselineIT", "JdyErpApplicationTests",
            "SystemHealthControllerTest", "RegressionOwnedRuntimeContextTest", "ArapCutTest", "ErpTestRebuildTest",
            "AccountSetModernizationTest", "AccountTargetTest", "ReportConsistencyTest", "SpecConsistencyTest",
            "OutsourcingHardeningTest", "BomHardeningTest", "BomQuantityPolicyTest", "ProductionPreviewTest", "BomPhase2QueryDiffTest", "ProductPresetGovernanceTest",
        }
        for suite in suites:
            report,=(backend/"target/surefire-reports").glob("TEST-*."+suite+".xml")
            result=ET.parse(report).getroot()
            assert int(result.attrib["tests"])>0 and all(int(result.attrib[k])==0 for k in ("skipped","errors","failures")),suite
        s.query("erp_platform",(s.ROOT/"scripts/check-default-accounts.sql").read_text(),"erp_platform_runtime")
        assert s.query("erp_platform","SELECT count(*) FROM sys_account_set WHERE code='FIRST' AND status='READY'")=="1"
        print("Platform bootstrap and default accounts checked")
    finally:
        s.run("docker","rm","-fv",redis)
        assert not s.run("docker","ps","-aq","--filter","id="+redis)
        print("Removed Redis",redis)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions required")
    with tempfile.TemporaryDirectory(dir=parent) as path:
        s.KEYS["erp_platform_runtime"] = secrets.token_hex(32)
        s.cid = s.run("docker", "create", "--name", "erp-dbpt-s3a-pg", "--tmpfs",
                      "/var/lib/postgresql/data:size=5g", "-p", "127.0.0.1:55441:5432",
                      "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256",
                      "-v",f"{s.OPS}:/docker-entrypoint-initdb.d/dbpt:ro",
                      "-v",f"{s.OPS}/init.sh:/docker-entrypoint-initdb.d/01-init.sh:ro",
                      "-e","JDY_DB_PASSWORD","-e","JDY_MAINTENANCE_DB_PASSWORD",
                      "postgres:16", POSTGRES_PASSWORD=s.KEYS[s.ADMIN],JDY_DB_PASSWORD=s.KEYS["erp_platform_runtime"],
                      JDY_MAINTENANCE_DB_PASSWORD=s.KEYS[s.MAINT])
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

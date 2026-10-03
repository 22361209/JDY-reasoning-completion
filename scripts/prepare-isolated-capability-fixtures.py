#!/usr/bin/env python3
"""Explicit A210-R1 preparation of two A207-owned test seeds; default: plan.

This is not business maintenance. Only five capability bits may change; even
version and updated_at are preserved. An uncertain Docker execution retains
the suite claim and immutable recovery journal for separate manual recovery.
"""
import argparse
import base64
import copy
import ctypes
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import uuid

sys.dont_write_bytecode = True
WORKSPACE = Path("/Users/linzhenyue/Projects/JDY 推理补完")
PRIVATE_ROOT = WORKSPACE / "verification/a210-r1"
DOCKER = Path("/Applications/Docker.app/Contents/Resources/bin/docker")
SOCKET = Path.home() / ".docker/run/docker.sock"
SEEDS = {"CP-001": ("控制臂总成", "左前 / 黑色"), "PJ-014": ("衬套", "65mm / 加强")}
BITS = {"CP-001": ("is_sale", "is_purchase", "is_produce"), "PJ-014": ("is_sale", "is_purchase")}
FACTS = ("otherProducts", "inv_stock_balance", "inv_stock_txn", "flyway_schema_history", "catalog")
SAFETY = {"relkind": "r", "rls": False, "forceRls": False,
          "userTriggers": 0, "rules": 0, "parents": 0, "children": 0}
UUID_RE = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"


class Refused(RuntimeError):
    pass


class CommitUnknown(Refused):
    pass


class SyntheticFailure(Refused):
    pass


class SqlExecutionFailure(CommitUnknown):
    def __init__(self, returncode, stdout, stderr):
        super().__init__("SQL execution has no successful terminal receipt; suite claim retained")
        self.diagnostic = {"dockerExitCode": returncode,
                           "stdoutSha256": hashlib.sha256(stdout.encode()).hexdigest(),
                           "stderrSha256": hashlib.sha256(stderr.encode()).hexdigest(),
                           "postgresErrors": [line[:500] for line in stderr.splitlines() if "ERROR:" in line][:3]}



def require(condition, message):
    if not condition:
        raise Refused(message)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def validate_rows(rows):
    require(isinstance(rows, list) and len(rows) == 2, "Exactly two complete seed rows are required")
    require([r.get("code") for r in rows if isinstance(r, dict)] == list(SEEDS), "Seed order or codes changed")
    require(len({r.get("id") for r in rows}) == 2, "Seed UUIDs must be distinct")
    bits = []
    for row in rows:
        require(matches(UUID_RE, row.get("id")), "Invalid seed UUID")
        require((row.get("name"), row.get("spec")) == SEEDS[row["code"]], "V2 seed identity changed")
        require(row.get("enabled") is True and row.get("audit_status") == "AUDITED", "Seed is not published")
        require(row.get("is_inventory") is True and row.get("is_subcontract") is False, "Unexpected seed inventory/subcontract capability")
        require(all(type(row.get(k)) is bool for k in ("is_sale", "is_purchase", "is_produce")), "Invalid capability types")
        require(matches(r"[0-9]+", row.get("version")) and isinstance(row.get("updated_at"), str)
                and row["updated_at"], "Seed metadata is incomplete")
        bits.extend(row[k] for k in BITS[row["code"]])
    require(all(bits) or not any(bits), "Mixed seed capability state; no automatic repair")


def expected_after(rows):
    validate_rows(rows)
    result = copy.deepcopy(rows)
    for row in result:
        for key in BITS[row["code"]]:
            row[key] = True
    return result


def validate_snapshot(snapshot):
    require(isinstance(snapshot, dict) and set(snapshot) == {"database", "account", "rows", "protected", "productSafety"}, "Incomplete snapshot")
    require(snapshot["database"] == {"name": "jdy_erp", "user": "jdy", "schema": "public"}, "Wrong database identity")
    account = snapshot["account"]
    require(isinstance(account, dict) and matches(UUID_RE, account.get("id"))
            and account.get("code") == "BLD-TEST" and account.get("database_name") == "jdy_erp"
            and account.get("schema_name") == "public" and account.get("enabled") is True
            and account.get("initialized") is True, "Wrong account-set identity")
    validate_rows(snapshot["rows"])
    require(canonical(snapshot["productSafety"]) == canonical(SAFETY), "Product relation has unsupported side effects")
    facts = snapshot["protected"]
    require(isinstance(facts, dict) and set(facts) == set(FACTS), "Protected facts are incomplete")
    for fact in facts.values():
        require(isinstance(fact, dict) and set(fact) == {"rowCount", "sha256"}
                and type(fact["rowCount"]) is int and fact["rowCount"] >= 0
                and matches(r"[0-9a-f]{64}", fact["sha256"]), "Invalid protected digest")


def validate_binding(binding, expected_run_id):
    require(isinstance(binding, dict) and set(binding) == {"workspace", "runId", "docker", "postgres", "runtimeChecksum"}, "Incomplete runtime binding")
    require(binding["workspace"] == str(WORKSPACE) and matches(r"[0-9a-f]{32}", expected_run_id)
            and binding["runId"] == expected_run_id, "Wrong workspace or A207 run")
    docker, pg = binding["docker"], binding["postgres"]
    require(isinstance(docker, dict) and set(docker) == {"daemonId", "socket", "executable"}
            and matches(UUID_RE, docker["daemonId"]), "Invalid Docker identity")
    require(isinstance(docker["socket"], list) and len(docker["socket"]) == 2
            and all(type(n) is int and n > 0 for n in docker["socket"]), "Invalid Docker socket identity")
    require(isinstance(docker["executable"], list) and len(docker["executable"]) == 4
            and all(type(n) is int and n > 0 for n in docker["executable"][:3])
            and matches(r"[0-9a-f]{64}", docker["executable"][3]), "Invalid Docker executable identity")
    require(isinstance(pg, dict) and set(pg) == {"id", "imageId", "startedAt", "volumeName", "volumeSha256"}
            and matches(r"[0-9a-f]{64}", pg["id"]) and matches(r"sha256:[0-9a-f]{64}", pg["imageId"])
            and isinstance(pg["startedAt"], str) and pg["startedAt"]
            and pg["volumeName"] == f"jdy-a207-{expected_run_id}-postgres"
            and matches(r"[0-9a-f]{64}", pg["volumeSha256"])
            and matches(r"[0-9a-f]{64}", binding["runtimeChecksum"]), "Invalid owned PostgreSQL binding")


def build_plan(binding, snapshot, operation_id):
    validate_snapshot(snapshot)
    validate_binding(binding, binding.get("runId"))
    require(matches(r"[0-9a-f]{32}", operation_id), "Invalid operation UUID")
    after = copy.deepcopy(snapshot)
    after["rows"] = expected_after(snapshot["rows"])
    plan = {"version": 1, "kind": "A210-R1", "operationId": operation_id,
            "binding": copy.deepcopy(binding), "before": copy.deepcopy(snapshot), "expectedAfter": after}
    plan["planSha256"] = digest(plan)
    return plan


def validate_plan(plan, expected_run_id):
    require(isinstance(plan, dict) and set(plan) == {"version", "kind", "operationId", "binding", "before", "expectedAfter", "planSha256"}, "Invalid plan shape")
    require(type(plan["version"]) is int and plan["version"] == 1 and plan["kind"] == "A210-R1", "Unsupported plan")
    validate_binding(plan["binding"], expected_run_id)
    require(matches(r"[0-9a-f]{32}", plan["operationId"]), "Invalid plan operation UUID")
    expected = build_plan(plan["binding"], plan["before"], plan["operationId"])
    require(canonical(plan) == canonical(expected), "Plan checksum or authorized after-image changed")


def classify_snapshot(plan, snapshot):
    validate_plan(plan, plan.get("binding", {}).get("runId"))
    validate_snapshot(snapshot)
    for key, label in (("expectedAfter", "after"), ("before", "before")):
        if canonical(snapshot) == canonical(plan[key]):
            return label
    raise Refused("Mixed, missing, or third state; no automatic retry or rollback")


def check_parents(path):
    """System-owned ancestors are permitted; arbitrary symlink parents are not."""
    path = Path(os.path.abspath(path))
    for parent in reversed(path.parents):
        info = parent.lstat()
        # macOS publishes these root-owned aliases; Node uses their same inode.
        if stat.S_ISLNK(info.st_mode) and str(parent) in ("/var", "/tmp"):
            require(info.st_uid == 0 and os.readlink(parent) == f"private{parent}", "Unsafe system temporary alias")
            info = parent.stat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid in (0, os.getuid()), "Unsafe ancestor owner/type")
        sticky_tmp = parent.resolve() == Path("/private/tmp") and info.st_uid == 0 and info.st_mode & stat.S_ISVTX
        require(not info.st_mode & 0o022 or sticky_tmp, "Writable ancestor is unsafe")
    return path


def check_directory(path, private=False):
    path = check_parents(path)
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and not info.st_mode & 0o022, "Unsafe owned directory")
    require(not private or stat.S_IMODE(info.st_mode) == 0o700, "Private directory must be 0700")
    return info


def fsync_directory(path):
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def read_private_json(path):
    path = check_parents(path)
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(descriptor, "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1
                and stat.S_IMODE(info.st_mode) == 0o600, "Unsafe private journal")
        require((info.st_dev, info.st_ino) == (path.lstat().st_dev, path.lstat().st_ino), "Journal identity changed")
        try:
            return json.load(stream)
        except (ValueError, UnicodeError) as error:
            raise Refused("Unreadable private journal") from error


def write_private_json_exclusive(path, value):
    path = check_parents(path)
    check_directory(path.parent, private=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "wb") as stream:
        require(stat.S_IMODE(os.fstat(stream.fileno()).st_mode) == 0o600, "Journal creation mode changed")
        stream.write(canonical(value) + b"\n")
        stream.flush()
        os.fsync(stream.fileno())
    fsync_directory(path.parent)


def rename_exclusive(source, target):
    require(sys.platform == "darwin", "Atomic suite claim requires macOS renamex_np")
    libc = ctypes.CDLL(None, use_errno=True)
    function = libc.renamex_np
    function.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(os.fsencode(source), os.fsencode(target), 4) != 0:  # RENAME_EXCL, never ordinary rename
        raise OSError(ctypes.get_errno(), "Exclusive suite relocation refused")


class SuiteClaim:
    def __init__(self, operation_id, tmp_root=None, rename_exclusive_fn=None):
        require(matches(r"[0-9a-f]{32}", operation_id), "Invalid claim operation")
        # Match Node os.tmpdir(), rather than Python tempfile's different fallback.
        self.parent = Path(tmp_root or os.environ.get("TMPDIR") or os.environ.get("TMP") or os.environ.get("TEMP") or "/tmp")
        self.parent = Path(os.path.abspath(self.parent))
        check_parents(self.parent / "owner.json")
        self.parent = self.parent.resolve(strict=True)
        self.path = self.parent / "jdy-erp-regression-suite.lock"
        self.rename = rename_exclusive_fn or rename_exclusive
        self.owner = {"kind": "A210-R1", "operationId": operation_id, "nonce": uuid.uuid4().hex,
                      "pid": os.getpid(), "workspace": str(WORKSPACE)}
        self.identity = None
        self.keep = False

    def acquire(self):
        staging = self.parent / f".a210-r1-claim-{self.owner['nonce']}"
        os.mkdir(staging, 0o700)
        write_private_json_exclusive(staging / "owner.json", self.owner)
        fsync_directory(staging)
        try:
            self.rename(staging, self.path)
        except BaseException:
            # This is our still-private unpublished staging directory only.
            require(read_private_json(staging / "owner.json") == self.owner, "Staging ownership changed")
            (staging / "owner.json").unlink()
            staging.rmdir()
            raise
        info = check_directory(self.path, private=True)
        self.identity = (info.st_dev, info.st_ino)
        fsync_directory(self.parent)
        return self

    def release(self):
        require(self.identity is not None and not self.keep, "Unknown execution retains its suite claim")
        info = check_directory(self.path, private=True)
        require((info.st_dev, info.st_ino) == self.identity
                and read_private_json(self.path / "owner.json") == self.owner
                and sorted(p.name for p in self.path.iterdir()) == ["owner.json"], "Suite claim ownership changed")
        released = self.parent / f".a210-r1-release-{self.owner['nonce']}"
        self.rename(self.path, released)
        fsync_directory(self.parent)
        info = check_directory(released, private=True)
        require((info.st_dev, info.st_ino) == self.identity
                and read_private_json(released / "owner.json") == self.owner
                and sorted(p.name for p in released.iterdir()) == ["owner.json"], "Relocated claim ownership changed")
        (released / "owner.json").unlink()
        released.rmdir()
        fsync_directory(self.parent)
        self.identity = None


def _facts_sql(table, predicate="TRUE"):
    return f"""(SELECT jsonb_build_object('rowCount', count(*), 'sha256',
      encode(sha256(convert_to(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text), '[]'::jsonb)::text, 'UTF8')), 'hex'))
      FROM public.{table} r WHERE {predicate})"""


def _snapshot_expression():
    # Numeric strings retain all decimal digits and scale without Python float conversion.
    rows = """(SELECT COALESCE(jsonb_agg((SELECT jsonb_object_agg(key,
        CASE WHEN jsonb_typeof(value)='number' THEN to_jsonb(value::text) ELSE value END)
        FROM jsonb_each(to_jsonb(p))) ORDER BY p.code), '[]'::jsonb)
        FROM public.md_product p WHERE p.code IN ('CP-001','PJ-014'))"""
    catalog = """(SELECT jsonb_build_object('rowCount', count(*), 'sha256',
      encode(sha256(convert_to(COALESCE(jsonb_agg(row_value ORDER BY row_value::text),'[]'::jsonb)::text,'UTF8')),'hex'))
      FROM (SELECT jsonb_build_object('oid',c.oid,'name',c.relname,'kind',c.relkind,
        'owner',c.relowner,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
        'columns',(SELECT COALESCE(jsonb_agg(jsonb_build_array(a.attnum,a.attname,a.atttypid,a.atttypmod,
          a.attnotnull,a.attidentity,a.attgenerated,a.attcollation,pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum),'[]'::jsonb)
          FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
          WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
        'constraints',(SELECT COALESCE(jsonb_agg(jsonb_build_array(k.oid,k.conname,k.convalidated,
          pg_get_constraintdef(k.oid)) ORDER BY k.oid),'[]'::jsonb) FROM pg_constraint k WHERE k.conrelid=c.oid)) row_value
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')) catalog_rows)"""
    other_products = _facts_sql("md_product", "r.code NOT IN ('CP-001','PJ-014')")
    protected = [f"'otherProducts', {other_products}"]
    protected += [f"'{name}', {_facts_sql(name)}" for name in FACTS[1:4]]
    protected.append(f"'catalog', {catalog}")
    return f"""jsonb_build_object(
      'database',jsonb_build_object('name',current_database(),'user',current_user,
        'schema',(SELECT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE c.oid='public.md_product'::regclass)),
      'account',(SELECT to_jsonb(a) FROM public.sys_account_set a WHERE code='BLD-TEST'),
      'rows',{rows}, 'protected',jsonb_build_object({','.join(protected)}),
      'productSafety',(SELECT jsonb_build_object('relkind',c.relkind,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
        'userTriggers',(SELECT count(*) FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal),
        'rules',(SELECT count(*) FROM pg_rewrite WHERE ev_class=c.oid),
        'parents',(SELECT count(*) FROM pg_inherits WHERE inhrelid=c.oid),
        'children',(SELECT count(*) FROM pg_inherits WHERE inhparent=c.oid))
        FROM pg_class c WHERE c.oid='public.md_product'::regclass))"""


SQL_SETTINGS = "SET search_path TO pg_catalog, public; SET timezone TO 'UTC'; SET datestyle TO 'ISO, YMD'; SET statement_timeout TO '30s'; SET lock_timeout TO '5s';"


def snapshot_sql():
    return f"{SQL_SETTINGS}\nBEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT {_snapshot_expression()};\nCOMMIT;\n"


def apply_sql(plan, fault=None):
    validate_plan(plan, plan.get("binding", {}).get("runId"))
    require(fault in (None, "before-commit", "after-commit"), "Unsupported controlled fault")
    encoded = base64.b64encode(canonical(plan)).decode("ascii")
    expression = _snapshot_expression()
    receipt_base = f"jsonb_build_object('kind','A210-R1-receipt','operationId','{plan['operationId']}','planSha256','{plan['planSha256']}')"
    terminal = f"""COMMIT;
SELECT current_setting('a210_r1.receipt')::jsonb || jsonb_build_object('snapshot',{expression});"""
    if fault == "before-commit":
        terminal = f"""ROLLBACK;
SELECT {receipt_base} || jsonb_build_object('status','rolled-back','rowsWritten',0,'snapshot',{expression});"""
    # The receipt is selected only after the explicit terminal SQL statement.
    return f"""{SQL_SETTINGS}
SET application_name TO 'a210-r1:{plan['operationId']}';
BEGIN;
LOCK TABLE public.flyway_schema_history, public.inv_stock_balance, public.inv_stock_txn,
  public.md_product, public.sys_account_set IN SHARE ROW EXCLUSIVE MODE;
DO $a210_seed$
DECLARE expected_plan jsonb := convert_from(decode('{encoded}','base64'),'UTF8')::jsonb;
        actual jsonb; changed integer := 0; affected integer;
BEGIN
  PERFORM id FROM public.md_product
    WHERE id IN ((expected_plan->'before'->'rows'->0->>'id')::uuid,(expected_plan->'before'->'rows'->1->>'id')::uuid)
    ORDER BY id FOR UPDATE;
  SELECT {expression} INTO actual;
  IF actual IS NOT DISTINCT FROM expected_plan->'expectedAfter' THEN
    changed := 0;
  ELSIF actual IS NOT DISTINCT FROM expected_plan->'before' THEN
    UPDATE public.md_product SET is_sale=TRUE,is_purchase=TRUE,is_produce=TRUE
      WHERE id=(expected_plan->'before'->'rows'->0->>'id')::uuid AND code='CP-001';
    GET DIAGNOSTICS affected = ROW_COUNT; changed := changed + affected;
    UPDATE public.md_product SET is_sale=TRUE,is_purchase=TRUE
      WHERE id=(expected_plan->'before'->'rows'->1->>'id')::uuid AND code='PJ-014';
    GET DIAGNOSTICS affected = ROW_COUNT; changed := changed + affected;
    IF changed <> 2 THEN RAISE EXCEPTION 'A210-R1 exact row count mismatch'; END IF;
  ELSE
    RAISE EXCEPTION 'A210-R1 full before/after compare-and-swap refused';
  END IF;
  SELECT {expression} INTO actual;
  IF actual IS DISTINCT FROM expected_plan->'expectedAfter' THEN
    RAISE EXCEPTION 'A210-R1 protected facts or full after-image changed';
  END IF;
  PERFORM set_config('a210_r1.receipt',({receipt_base} || jsonb_build_object(
    'status','committed','rowsWritten',changed))::text,FALSE);
END $a210_seed$;
{terminal}
"""


def parse_receipt(stdout, plan):
    try:
        validate_plan(plan, plan.get("binding", {}).get("runId"))
        receipt = json.loads(stdout)
        require(isinstance(receipt, dict) and set(receipt) == {"kind", "operationId", "planSha256", "status", "rowsWritten", "snapshot"}, "Missing terminal receipt")
        require(receipt["kind"] == "A210-R1-receipt" and receipt["operationId"] == plan["operationId"]
                and receipt["planSha256"] == plan["planSha256"], "Receipt is not bound to this operation")
        require(receipt["status"] in ("committed", "rolled-back") and type(receipt["rowsWritten"]) is int
                and receipt["rowsWritten"] in (0, 2), "Invalid terminal receipt")
        expected = plan["before"] if receipt["status"] == "rolled-back" else plan["expectedAfter"]
        require(receipt["status"] != "rolled-back" or receipt["rowsWritten"] == 0, "Invalid rollback receipt")
        require(plan["before"] != plan["expectedAfter"] or receipt["rowsWritten"] == 0, "Ready seed receipt must prove zero writes")
        require(canonical(receipt["snapshot"]) == canonical(expected), "Terminal receipt snapshot changed")
        validate_snapshot(receipt["snapshot"])
        return receipt
    except (ValueError, TypeError, KeyError, Refused) as error:
        raise CommitUnknown("Missing or invalid terminal receipt; suite claim retained") from error


def sql_execute(binding, statement):
    environment = {k: v for k, v in os.environ.items() if not k.startswith(("DOCKER_", "PG", "DYLD_"))}
    argv = [str(DOCKER), "--host", f"unix://{SOCKET}", "exec", "-i", binding["postgres"]["id"],
            "/usr/bin/psql", "-X", "-qAt", "-w", "-v", "ON_ERROR_STOP=1", "-h", "/var/run/postgresql",
            "-p", "5432", "-U", "jdy", "-d", "jdy_erp"]
    try:
        result = subprocess.run(argv, input=statement, capture_output=True, text=True,
                                env=environment, shell=False, timeout=45, check=False)
        if result.returncode != 0:
            raise SqlExecutionFailure(result.returncode, result.stdout, result.stderr)
        return result.stdout.strip()
    except (subprocess.TimeoutExpired, OSError, KeyboardInterrupt) as error:
        raise CommitUnknown("SQL execution interrupted; terminal state unknown and suite claim retained") from error


def load_runtime_module():
    spec = importlib.util.spec_from_file_location("a210_r1_runtime", WORKSPACE / "scripts/erp-isolated-runtime.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def runtime_binding(runtime):
    state = runtime.state
    pg = state["containers"]["postgres"]
    volume = state["volumes"]["postgres"]
    binding = {"workspace": state["workspace"], "runId": state["runId"], "docker": state["docker"],
               "postgres": {"id": pg["id"], "imageId": pg["imageId"], "startedAt": pg["startedAt"],
                            "volumeName": volume["name"], "volumeSha256": digest(volume["snapshot"])},
               "runtimeChecksum": state["checksum"]}
    validate_binding(binding, state["runId"])
    return binding


def journal_path(path):
    path = Path(os.path.abspath(path))
    require(path.parent.parent == PRIVATE_ROOT and path.name == "plan.json"
            and matches(r"[0-9a-f]{32}", path.parent.name), "Journal must be the exact private operation plan")
    check_directory(PRIVATE_ROOT, private=True)
    check_directory(path.parent, private=True)
    return path


def require_terminal_attempts(directory, plan):
    require(not list(directory.glob("unknown-*.json")), "Prior execution requires separate terminal-state recovery")
    for attempt in directory.glob("attempt-*.json"):
        intent = read_private_json(attempt)
        require(intent.get("planSha256") == plan["planSha256"], "Attempt belongs to another plan")
        suffix = attempt.name[len("attempt-"):]
        receipt_path = directory / f"receipt-{suffix}"
        require(receipt_path.exists(), "Prior attempt has no terminal receipt; no automatic recovery")
        receipt = parse_receipt(canonical(read_private_json(receipt_path)).decode(), plan)
        observed_path, completed_path = directory / f"observed-{suffix}", directory / f"completed-{suffix}"
        require(observed_path.exists() and completed_path.exists(), "Prior attempt lacks independently verified completion")
        observed, completed = read_private_json(observed_path), read_private_json(completed_path)
        expected = plan["before"] if receipt["status"] == "rolled-back" else plan["expectedAfter"]
        require(observed == {"operationId": plan["operationId"], "planSha256": plan["planSha256"],
                             "state": classify_snapshot(plan, expected), "snapshot": expected}, "Prior observation changed")
        require(completed == {"operationId": plan["operationId"], "planSha256": plan["planSha256"],
                              "bindingSha256": digest(plan["binding"]), "receiptSha256": digest(receipt),
                              "observedSha256": digest(observed)}, "Prior completion binding changed")


def run(action="plan", expected_run_id=None, journal=None, fault=None, *, runtime_module=None, sql_runner=None, suite_factory=None):
    require(action in ("plan", "apply", "verify"), "Unknown action")
    require(fault in (None, "before-commit", "after-commit") and (fault is None or action == "apply"), "Fault injection requires apply")
    require(Path(__file__).absolute().parent.parent == WORKSPACE and WORKSPACE.resolve() == WORKSPACE, "Wrong executable workspace")
    check_directory(WORKSPACE)
    check_directory(WORKSPACE / "verification")
    check_directory(PRIVATE_ROOT, private=True)
    plan = None
    if action == "plan":
        require(journal is None, "Plan never overwrites an existing journal")
        require(expected_run_id is None or matches(r"[0-9a-f]{32}", expected_run_id), "Invalid expected run")
        operation_id = uuid.uuid4().hex
        directory = PRIVATE_ROOT / operation_id
        os.mkdir(directory, 0o700)
        fsync_directory(PRIVATE_ROOT)
        path = directory / "plan.json"
    else:
        require(journal is not None and matches(r"[0-9a-f]{32}", expected_run_id), "Apply/verify require journal and expected A207 run")
        path = journal_path(journal)
        plan = read_private_json(path)
        validate_plan(plan, expected_run_id)
        require(path.parent.name == plan["operationId"], "Operation directory does not match plan")
        operation_id, directory = plan["operationId"], path.parent
        require_terminal_attempts(directory, plan)
    claim = (suite_factory or SuiteClaim)(operation_id).acquire()
    try:
        module = runtime_module or load_runtime_module()
        runtime = module.Runtime(WORKSPACE, module.Docker())
        check_directory(runtime.directory)
        lock_path = runtime.directory / "isolated-runtime.lock"
        check_parents(lock_path)
        descriptor = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "rb+") as lock:
            info = os.fstat(lock.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1
                    and stat.S_IMODE(info.st_mode) == 0o600, "Unsafe runtime lock")
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            require((info.st_dev, info.st_ino) == (lock_path.lstat().st_dev, lock_path.lstat().st_ino), "Runtime lock identity changed")
            runtime.verify()  # No recursive CLI and no second flock acquisition.
            binding = runtime_binding(runtime)
            require(expected_run_id is None or binding["runId"] == expected_run_id, "A207 run changed")
            if plan:
                require(canonical(binding) == canonical(plan["binding"]), "Runtime differs from reviewed plan")
            execute = sql_runner or sql_execute
            if action == "apply":
                attempt_id = uuid.uuid4().hex
                statement = apply_sql(plan, fault)
                write_private_json_exclusive(directory / f"attempt-{attempt_id}.json",
                    {"operationId": operation_id, "planSha256": plan["planSha256"], "phase": "pending", "fault": fault})
                claim.keep = True  # Written before invoking Docker, including interruption during dispatch.
                try:
                    output = execute(binding, statement)
                    write_private_json_exclusive(directory / f"dispatch-result-{attempt_id}.json",
                        {"operationId": operation_id, "sqlSha256": hashlib.sha256(statement.encode()).hexdigest(),
                         "stdoutSha256": hashlib.sha256(output.encode()).hexdigest(), "dockerExitCode": 0})
                    receipt = parse_receipt(output, plan)
                    write_private_json_exclusive(directory / f"receipt-{attempt_id}.json", receipt)
                    observed = json.loads(execute(binding, snapshot_sql()))
                    state = classify_snapshot(plan, observed)
                    expected = plan["before"] if receipt["status"] == "rolled-back" else plan["expectedAfter"]
                    require(canonical(observed) == canonical(expected), "Independent terminal-state verification failed")
                    observation = {"operationId": operation_id, "planSha256": plan["planSha256"], "state": state, "snapshot": observed}
                    write_private_json_exclusive(directory / f"observed-{attempt_id}.json", observation)
                    runtime.verify()
                    require(canonical(runtime_binding(runtime)) == canonical(binding), "Runtime changed after SQL")
                    write_private_json_exclusive(directory / f"completed-{attempt_id}.json",
                        {"operationId": operation_id, "planSha256": plan["planSha256"], "bindingSha256": digest(binding),
                         "receiptSha256": digest(receipt), "observedSha256": digest(observation)})
                except BaseException as error:
                    try:
                        if isinstance(error, SqlExecutionFailure):
                            write_private_json_exclusive(directory / f"diagnostic-{attempt_id}.json",
                                {"operationId": operation_id, "sqlSha256": hashlib.sha256(statement.encode()).hexdigest(),
                                 **error.diagnostic})
                        write_private_json_exclusive(directory / f"unknown-{attempt_id}.json",
                            {"operationId": operation_id, "phase": "commit-unknown", "terminalEvidenceRequired": True})
                    except OSError:
                        pass  # Durable pending intent and retained claim already block reuse.
                    raise CommitUnknown("Apply lacks fully persisted terminal proof; suite claim and journal retained") from error
                claim.keep = False
                if fault == "after-commit":
                    raise SyntheticFailure("Controlled failure after durable committed receipt; verify may inspect the journal")
                return {"action": action, "journal": str(path), "operationId": operation_id,
                        "status": receipt["status"], "rowsWritten": receipt["rowsWritten"], "planSha256": plan["planSha256"]}
            # These commands dispatch a fixed READ ONLY transaction, never an UPDATE.
            # Their failure is not an unknown commit; apply's observation stays in
            # the retained-claim branch above because a write was already dispatched.
            try:
                snapshot = json.loads(execute(binding, snapshot_sql()))
                validate_snapshot(snapshot)
                runtime.verify()
                require(canonical(runtime_binding(runtime)) == canonical(binding), "Runtime changed during observation")
            except (Exception, KeyboardInterrupt) as error:
                raise Refused("Read-only observation failed; no fixture mutation was dispatched") from error
            if action == "plan":
                plan = build_plan(binding, snapshot, operation_id)
                write_private_json_exclusive(path, plan)
                return {"action": action, "journal": str(path), "operationId": operation_id,
                        "runId": binding["runId"], "planSha256": plan["planSha256"],
                        "wouldChangeRows": 0 if plan["before"] == plan["expectedAfter"] else 2}
            state = classify_snapshot(plan, snapshot)
            write_private_json_exclusive(directory / f"verify-{uuid.uuid4().hex}.json",
                {"operationId": operation_id, "planSha256": plan["planSha256"], "state": state, "snapshot": snapshot})
            return {"action": action, "journal": str(path), "operationId": operation_id, "state": state,
                    "planSha256": plan["planSha256"]}
    finally:
        if not claim.keep:
            claim.release()


def main():
    def interrupted(signum, frame):
        raise KeyboardInterrupt()

    signal.signal(signal.SIGTERM, interrupted)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", nargs="?", choices=("plan", "apply", "verify"), default="plan")
    parser.add_argument("--expected-run-id")
    parser.add_argument("--journal")
    parser.add_argument("--test-fault", choices=("before-commit", "after-commit"))
    args = parser.parse_args()
    try:
        result = run(args.action, args.expected_run_id, args.journal, args.test_fault)
        print(json.dumps(result, ensure_ascii=False))
    except (Exception, KeyboardInterrupt) as error:
        # Never expose raw Docker stdout/stderr, SQL, credentials, or full rows.
        status = "commit-unknown" if isinstance(error, CommitUnknown) else "refused"
        if isinstance(error, SyntheticFailure):
            status = "failed-after-commit"
        message = str(error) if isinstance(error, Refused) else "Operation refused; inspect the private journal"
        print(json.dumps({"status": status, "error": message}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

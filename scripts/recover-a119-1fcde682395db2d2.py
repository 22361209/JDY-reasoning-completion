#!/usr/bin/env python3
"""One-incident A210-R2 recovery; immutable evidence, exact CAS, no CASCADE."""
import argparse
import base64
import copy
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import uuid

sys.dont_write_bytecode = True
WORKSPACE = Path('/Users/linzhenyue/Projects/JDY 推理补完')
spec = importlib.util.spec_from_file_location('a210_r2_safety', WORKSPACE / 'scripts/prepare-isolated-capability-fixtures.py')
safety = importlib.util.module_from_spec(spec)
spec.loader.exec_module(safety)
Refused, CommitUnknown = safety.Refused, safety.CommitUnknown
require, canonical, digest = safety.require, safety.canonical, safety.digest
read_private_json, write_private_json_exclusive = safety.read_private_json, safety.write_private_json_exclusive
PRIVATE_ROOT = WORKSPACE / 'verification/a210-r2'
RUN = '7463523f02fc4b7dbffcb2f2c59a71a4'
ACCOUNT_ID = '80b88213-5830-4ca5-9cd9-65fbc6d369dc'
SCHEMA = 'tenant_a119_1fcde682395db2d2_fault'
ADMIN_GRANT = '5c6e213d-e598-45f7-b677-7d43afe59bd4'
ACTOR_GRANT = 'c465661a-4197-42c2-b753-1d616450b7af'
SUITE_GRANT = '48db10c4-deee-40bb-af14-399861842b4c'
EVIDENCE = {
 'verification/a119-1fcde682395db2d2_fault-before-cleanup.json': '9f0eed8db837692d01f4321f6ef92c6a1a60b8a686f5259d9f9f22e2cc2822d7',
 'verification/a119-1fcde682395db2d2_fault-ownership.json': '2a5f790b966d1c5d4041cca900ee9567c54d5c3fab0ca0ab7f31d56f4ed4ef8a',
 'docs/验收报告/assets/A210-full-checkpoint/full-01-runner.json': '69fbc7f9898a37e75c86ced0e2dd615eb029d53c6d50349692cdb57d83e66264'
}


def evidence():
    values = []
    for name, checksum in EVIDENCE.items():
        file = WORKSPACE / name
        safety.check_parents(file)
        require(not file.is_symlink(), 'Evidence cannot be a symlink')
        raw = file.read_bytes()
        require(hashlib.sha256(raw).hexdigest() == checksum, 'Immutable incident evidence changed')
        values.append(read_private_json(file) if name.startswith('verification/') else json.loads(raw))
    before, ownership, full = values
    grants = {g['id']: g for g in before['state']['grants']}
    require(set(grants) == {ADMIN_GRANT, ACTOR_GRANT, SUITE_GRANT}, 'Incident grants changed')
    require(before['runId'] == ownership['runId'] == '1fcde682395db2d2'
            and before['actorId'] == ownership['actorId'] == grants[ACTOR_GRANT]['user_id']
            and before['creationAuditVerified'] is True and before['responseId'] == ACCOUNT_ID
            and before['account']['id'] == ACCOUNT_ID and before['account']['schema_name'] == SCHEMA
            and before['state']['namespaceOid'] == '622645', 'Incident ownership changed')
    require(grants[SUITE_GRANT]['user_id'] == full['preflight']['user']['fixtureUserId']
            and hashlib.sha256(grants[ADMIN_GRANT]['user_id'].encode()).hexdigest()
            == full['preflight']['sharedAdminSessionInvariant']['database']['userIdDigest'], 'Actor mapping changed')
    cleanup = full['suiteIdentity']['cleanup']
    require(full['runId'] == 'bbe71e3f28c54eb0869dcddf0d788f63'
            and full['auxiliaryFixtures']['closed'] is True
            and cleanup['closed'] is True and cleanup['runtimeAccessCleaned'] is True
            and cleanup['principalDeleted'] is False and cleanup['retainedDisabled'] is True
            and cleanup['reusableTombstone'] is True, 'Identity closure evidence unavailable')
    require(len(before['state']['tables']) == 92 and len(before['state']['data']) == 91,
            'Incident table inventory incomplete')
    return before, ownership, full


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def identifier(value):
    require(safety.matches(r'[a-z][a-z0-9_]{0,62}', value), 'Invalid SQL identifier')
    return '"' + value + '"'


def summary_sql(table):
    return f"""(SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(
      COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex'))
      FROM {identifier(SCHEMA)}.{identifier(table)} r)"""


def rows_sql(table, predicate='TRUE', order='id'):
    return f"(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY {order}),'[]'::jsonb) FROM public.{table} r WHERE {predicate})"


def sha_sql(expression):
    return f"encode(public.digest(({expression})::text,'sha256'),'hex')"


def protected_sql():
    before, _, full = evidence()
    actors = [before['actorId'], full['preflight']['user']['fixtureUserId']]
    own_actor_ids = ','.join(literal(v) + '::uuid' for v in actors)
    admin = f"""(SELECT jsonb_build_object('user',to_jsonb(u),
      'roles',{rows_sql('sys_user_role', 'r.user_id=u.id', 'role_id')},
      'grants',{rows_sql('sys_user_account_set', f'r.user_id=u.id AND r.id<>{literal(ADMIN_GRANT)}::uuid')},
      'scopes',{rows_sql('sys_session_account_scope', 'r.user_id=u.id', 'session_token')})
      FROM public.sys_user u WHERE username='admin')"""
    return f"""jsonb_build_object(
      'otherAccounts',{sha_sql(rows_sql('sys_account_set', f'r.id<>{literal(ACCOUNT_ID)}::uuid'))},
      'otherGrants',{sha_sql(rows_sql('sys_user_account_set', f'r.account_set_id<>{literal(ACCOUNT_ID)}::uuid'))},
      'admin',{sha_sql(admin)},
      'actorRows',{sha_sql(rows_sql('sys_user', f'r.id IN ({own_actor_ids})'))})"""


def dependencies_sql(include_schema):
    before, _, full = evidence()
    actor, suite = before['actorId'], full['preflight']['user']['fixtureUserId']
    actors = f"{literal(actor)}::uuid,{literal(suite)}::uuid"
    queries = {
      'unsafeRegistryForeignKeys': """SELECT count(*) FROM pg_constraint c WHERE c.contype='f'
        AND c.confrelid IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass)
        AND c.confdeltype NOT IN ('a','r') AND NOT (
          c.confrelid='public.sys_account_set'::regclass AND c.confdeltype='c'
          AND c.conrelid IN ('public.sys_user_account_set'::regclass,'public.sys_session_account_scope'::regclass,
                            'public.sys_account_set_backup'::regclass)
          AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='account_set_id')]::smallint[]
          AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]
        )""",
      'deleteSideEffects': """SELECT count(*) FROM pg_class c WHERE c.oid IN ('public.sys_account_set'::regclass,'public.sys_user_account_set'::regclass)
        AND (c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
          OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=c.oid AND NOT tgisinternal)
          OR EXISTS(SELECT 1 FROM pg_rewrite WHERE ev_class=c.oid)
          OR EXISTS(SELECT 1 FROM pg_inherits WHERE inhrelid=c.oid OR inhparent=c.oid))""",
      'defaults': f'SELECT count(*) FROM public.sys_user WHERE default_account_set_id={literal(ACCOUNT_ID)}::uuid',
      'scopes': f'SELECT count(*) FROM public.sys_session_account_scope WHERE account_set_id={literal(ACCOUNT_ID)}::uuid',
      'backups': f'SELECT count(*) FROM public.sys_account_set_backup WHERE account_set_id={literal(ACCOUNT_ID)}::uuid',
      'audit': f"SELECT count(*) FROM public.sys_operation_log WHERE target_id={literal(ACCOUNT_ID)}::uuid OR account_set_code={literal(before['account']['code'])} OR operated_by IN ({actors})",
      'actorUser': f'SELECT count(*) FROM public.sys_user WHERE id={literal(actor)}::uuid',
      'actorRoles': f'SELECT count(*) FROM public.sys_user_role WHERE user_id IN ({actors})',
      'actorGrants': f'SELECT count(*) FROM public.sys_user_account_set WHERE user_id IN ({actors})',
      'actorScopes': f'SELECT count(*) FROM public.sys_session_account_scope WHERE user_id IN ({actors})',
      'suiteUnsafe': f"""SELECT CASE WHEN count(*)=1 THEN 0 ELSE 1 END FROM public.sys_user WHERE id={literal(suite)}::uuid
        AND enabled=FALSE AND password_hash='{{disabled}}' AND created_by=id AND updated_by=id
        AND active_session_token IS NULL AND active_session_started_at IS NULL"""
    }
    if include_schema:
        queries.update({
          'tenantAudit': f'SELECT count(*) FROM {identifier(SCHEMA)}.sys_operation_log',
          'externalFK': f"""SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
            JOIN pg_namespace n ON n.oid=t.relnamespace WHERE c.confrelid IN
            (SELECT cl.oid FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace WHERE ns.nspname={literal(SCHEMA)})
            AND n.nspname<>{literal(SCHEMA)}""",
          'externalView': f"""SELECT count(*) FROM pg_depend d JOIN pg_rewrite r ON d.classid='pg_rewrite'::regclass AND d.objid=r.oid
            JOIN pg_class v ON v.oid=r.ev_class JOIN pg_namespace n ON n.oid=v.relnamespace WHERE d.refobjid IN
            (SELECT cl.oid FROM pg_class cl JOIN pg_namespace ns ON ns.oid=cl.relnamespace WHERE ns.nspname={literal(SCHEMA)})
            AND n.nspname<>{literal(SCHEMA)}"""
        })
    return 'jsonb_build_object(' + ','.join(f'{literal(k)},({q})' for k, q in queries.items()) + ')'


def snapshot_expression(include_schema=True):
    before, _, _ = evidence()
    summaries = ' UNION ALL '.join(f'SELECT {literal(t)} AS name,{summary_sql(t)} AS value' for t in before['state']['data'])
    state = f"""jsonb_build_object('namespaceOid',(SELECT oid::text FROM pg_namespace WHERE nspname={literal(SCHEMA)}),
      'tables',(SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname={literal(SCHEMA)}),
      'data',(SELECT jsonb_object_agg(name,value) FROM ({summaries}) summaries),
      'grants',{rows_sql('sys_user_account_set', f'r.account_set_id={literal(ACCOUNT_ID)}::uuid')})""" if include_schema else 'NULL'
    return f"""jsonb_build_object('account',(SELECT to_jsonb(a) FROM public.sys_account_set a WHERE id={literal(ACCOUNT_ID)}::uuid),
      'schemaCount',(SELECT count(*) FROM pg_namespace WHERE nspname={literal(SCHEMA)}),
      'accountAliasCount',(SELECT count(*) FROM public.sys_account_set WHERE code={literal(before['account']['code'])} OR schema_name={literal(SCHEMA)}),
      'grantCount',(SELECT count(*) FROM public.sys_user_account_set WHERE account_set_id={literal(ACCOUNT_ID)}::uuid),
      'state',{state},'protected',{protected_sql()},'dependencies',{dependencies_sql(include_schema)})"""


def snapshot_sql(include_schema=True):
    return f'{safety.SQL_SETTINGS}\nBEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT {snapshot_expression(include_schema)}; COMMIT;'


def validate_before(snapshot):
    require(isinstance(snapshot, dict) and set(snapshot) == {
        'account','schemaCount','accountAliasCount','grantCount','state','protected','dependencies'}, 'Incomplete incident snapshot')
    require(isinstance(snapshot['protected'], dict) and set(snapshot['protected']) == {
        'otherAccounts','otherGrants','admin','actorRows'} and all(
        safety.matches(r'[0-9a-f]{64}', value) for value in snapshot['protected'].values()), 'Incomplete protected digests')
    require(isinstance(snapshot['dependencies'], dict) and set(snapshot['dependencies']) == {
        'unsafeRegistryForeignKeys','deleteSideEffects','defaults','scopes','backups','audit','actorUser','actorRoles','actorGrants',
        'actorScopes','suiteUnsafe','tenantAudit','externalFK','externalView'}, 'Incomplete dependency/identity proof')
    before, _, _ = evidence()
    expected_state = copy.deepcopy(before['state'])
    expected_state['grants'] = [g for g in expected_state['grants'] if g['id'] == ADMIN_GRANT]
    require(canonical(snapshot['account']) == canonical(before['account']) and canonical(snapshot['state']) == canonical(expected_state)
            and all(type(snapshot[k]) is int and snapshot[k] == 1 for k in ('schemaCount','accountAliasCount','grantCount')),
            'Full incident account/schema/data/grants differ; no cleanup permitted')
    require(all(type(v) is int and v == 0 for v in snapshot['dependencies'].values()), 'Live identity, audit or external dependency remains')


def expected_after(snapshot):
    after = copy.deepcopy(snapshot)
    after.update(account=None, schemaCount=0, accountAliasCount=0, grantCount=0, state=None)
    for name in ['tenantAudit', 'externalFK', 'externalView']:
        after['dependencies'].pop(name)
    return after


def build_plan(binding, snapshot, operation_id):
    safety.validate_binding(binding, RUN)
    require(safety.matches(r'[0-9a-f]{32}', operation_id), 'Invalid operation identity')
    validate_before(snapshot)
    result = dict(version=1, kind='A210-R2', operationId=operation_id, evidence=EVIDENCE,
                  binding=binding, before=snapshot, expectedAfter=expected_after(snapshot))
    result['planSha256'] = digest(result)
    return result


def validate_plan(plan):
    require(canonical(plan) == canonical(build_plan(plan['binding'], plan['before'], plan['operationId'])), 'Plan digest or exact expected state changed')


def classify_snapshot(plan, snapshot):
    validate_plan(plan)
    for key, name in [('before', 'before'), ('expectedAfter', 'after')]:
        if canonical(snapshot) == canonical(plan[key]):
            return name
    raise Refused('Unexpected state; no automatic retry or recovery')


def apply_sql(plan, rollback=False):
    validate_plan(plan)
    encoded = base64.b64encode(canonical(plan)).decode('ascii')
    before, _, _ = evidence()
    tables = ', '.join(f'{identifier(SCHEMA)}.{identifier(t)}' for t in before['state']['tables'])
    terminal = 'ROLLBACK' if rollback else 'COMMIT'
    expected = snapshot_expression(rollback)
    return f"""{safety.SQL_SETTINGS}
SET application_name TO 'a210-r2:{plan['operationId']}'; BEGIN;
LOCK TABLE public.sys_account_set,public.sys_user_account_set,public.sys_user,public.sys_user_role,
  public.sys_session_account_scope,public.sys_account_set_backup,public.sys_operation_log IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE {tables} IN ACCESS EXCLUSIVE MODE;
DO $recovery$ DECLARE p jsonb:=convert_from(decode('{encoded}','base64'),'UTF8')::jsonb; affected integer;
BEGIN
  IF ({snapshot_expression()}) IS DISTINCT FROM p->'before' THEN RAISE EXCEPTION 'A210-R2 full locked CAS refused'; END IF;
  DELETE FROM public.sys_user_account_set WHERE id='{ADMIN_GRANT}'::uuid AND account_set_id='{ACCOUNT_ID}'::uuid;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'A210-R2 exact grant count'; END IF;
  DROP TABLE {tables} RESTRICT;
  DROP SCHEMA {identifier(SCHEMA)} RESTRICT;
  DELETE FROM public.sys_account_set WHERE id='{ACCOUNT_ID}'::uuid;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'A210-R2 exact account count'; END IF;
  IF ({snapshot_expression(False)}) IS DISTINCT FROM p->'expectedAfter' THEN RAISE EXCEPTION 'A210-R2 after image drift'; END IF;
END $recovery$;
{terminal};
SELECT jsonb_build_object('kind','A210-R2-receipt','operationId','{plan['operationId']}',
 'planSha256','{plan['planSha256']}','status','{'rolled-back' if rollback else 'committed'}','snapshot',{expected});
"""


def parse_receipt(raw, plan):
    try:
        receipt = json.loads(raw)
        require(set(receipt) == {'kind','operationId','planSha256','status','snapshot'}
                and receipt['kind'] == 'A210-R2-receipt' and receipt['operationId'] == plan['operationId']
                and receipt['planSha256'] == plan['planSha256'], 'Wrong receipt identity')
        state = classify_snapshot(plan, receipt['snapshot'])
        require((receipt['status'], state) in [('rolled-back','before'),('committed','after')], 'Wrong terminal snapshot')
        return receipt
    except (ValueError, TypeError, KeyError, Refused) as error:
        raise CommitUnknown('No complete terminal receipt; retain claim and journal') from error


def admin_observer(binding, allow_owned):
    before, ownership, full = evidence()
    payload = {'binding': binding, 'allowOwnedGrant': allow_owned, 'actorName': ownership['actor']}
    result = subprocess.run(['node', str(WORKSPACE / 'scripts/a210-r2-admin-invariant.mjs')],
        input=canonical(payload).decode(), text=True, capture_output=True, timeout=180, cwd=WORKSPACE)
    require(result.returncode == 0, 'Administrator/Redis baseline proof failed; no automatic repair')
    proof = json.loads(result.stdout)
    require(proof['ok'] is True, 'Administrator proof unavailable')
    return proof


class SuiteClaim(safety.SuiteClaim):
    def __init__(self, operation_id):
        super().__init__(operation_id)
        self.owner['kind'] = 'A210-R2'


def validate_attempts(directory, plan):
    require(not list(directory.glob('unknown-*.json')), 'Unknown attempt requires separate forensic recovery')
    groups = {kind: {p.name[len(kind)+1:] for p in directory.glob(f'{kind}-*.json')}
              for kind in ('attempt','receipt','completed')}
    require(groups['attempt'] == groups['receipt'] == groups['completed'], 'Incomplete or orphan terminal evidence')
    require(all(safety.matches(r'[0-9a-f]{32}\.json', name) for name in groups['attempt']), 'Invalid attempt filename')
    committed = False
    for attempt in directory.glob('attempt-*.json'):
        suffix = attempt.name[len('attempt-'):]
        intent = read_private_json(attempt)
        receipt = parse_receipt(canonical(read_private_json(directory / ('receipt-' + suffix))), plan)
        completed = read_private_json(directory / ('completed-' + suffix))
        require(set(intent) == {'planSha256','rollback'} and type(intent['rollback']) is bool
                and receipt['status'] == ('rolled-back' if intent['rollback'] else 'committed'), 'Intent and terminal status differ')
        require(set(completed) == {'receiptSha256','snapshotSha256','admin'}
                and completed['admin']['ok'] is True and completed['admin']['actorRedisCount'] == 0
                and completed['admin']['normalizedDatabase'] == evidence()[2]['preflight']['sharedAdminSessionInvariant']['database'],
                'Incomplete administrator completion proof')
        require(intent['planSha256'] == plan['planSha256'] and completed['receiptSha256'] == digest(receipt)
                and completed['snapshotSha256'] == digest(receipt['snapshot']), 'Prior attempt completion changed')
        committed = committed or receipt['status'] == 'committed'
    return committed


def run(action='plan', journal=None, rollback=False, expected_plan_sha=None):
    require(action in ('plan','apply','verify') and (not rollback or action == 'apply'), 'Invalid action')
    require(Path(__file__).absolute().parent.parent == WORKSPACE and WORKSPACE.resolve() == WORKSPACE, 'Wrong workspace')
    safety.check_directory(PRIVATE_ROOT, private=True)
    plan, committed = None, False
    if action == 'plan':
        require(journal is None, 'Plan cannot overwrite a journal')
        operation = uuid.uuid4().hex
        directory = PRIVATE_ROOT / operation
        directory.mkdir(mode=0o700)
        safety.fsync_directory(PRIVATE_ROOT)
        plan_path = directory / 'plan.json'
    else:
        plan_path = Path(os.path.abspath(journal or ''))
        require(plan_path.parent.parent == PRIVATE_ROOT and plan_path.name == 'plan.json'
                and safety.matches(r'[0-9a-f]{32}', plan_path.parent.name), 'Invalid journal path')
        safety.check_directory(plan_path.parent, private=True)
        plan = read_private_json(plan_path)
        validate_plan(plan)
        require(safety.matches(r'[0-9a-f]{64}', expected_plan_sha) and expected_plan_sha == plan['planSha256'],
                'Apply/verify require the independently reviewed plan checksum')
        operation, directory = plan['operationId'], plan_path.parent
        require(directory.name == operation, 'Operation directory mismatch')
        committed = validate_attempts(directory, plan)
        require(action != 'apply' or not committed, 'Committed recovery cannot be replayed')
    claim = SuiteClaim(operation).acquire()
    try:
        module = safety.load_runtime_module()
        runtime = module.Runtime(WORKSPACE, module.Docker())
        safety.check_directory(runtime.directory)
        lock_path = runtime.directory / 'isolated-runtime.lock'
        safety.check_parents(lock_path)
        fd = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd,'rb+') as lock:
            info = os.fstat(lock.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid() and info.st_nlink == 1
                    and stat.S_IMODE(info.st_mode) == 0o600, 'Unsafe runtime lock')
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            require((info.st_dev,info.st_ino) == (lock_path.lstat().st_dev,lock_path.lstat().st_ino), 'Runtime lock replaced')
            runtime.verify()
            binding = safety.runtime_binding(runtime)
            safety.validate_binding(binding,RUN)
            require(plan is None or binding == plan['binding'], 'Runtime changed since plan')
            snapshot = json.loads(safety.sql_execute(binding,snapshot_sql(not committed)))
            proof = admin_observer(binding,not committed)
            runtime.verify()
            require(safety.runtime_binding(runtime) == binding, 'Runtime changed during observation')
            if action == 'plan':
                plan = build_plan(binding,snapshot,operation)
                write_private_json_exclusive(plan_path,plan)
                write_private_json_exclusive(directory/'admin-plan.json',proof)
                return {'action':action,'journal':str(plan_path),'planSha256':plan['planSha256'],
                        'wouldRemove':{'account':1,'grant':1,'schema':1,'tables':92,'defaultRows':22}}
            require(classify_snapshot(plan,snapshot) == ('after' if committed else 'before'), 'Unexpected observed state')
            if action == 'verify':
                write_private_json_exclusive(directory/f'verify-{uuid.uuid4().hex}.json',{'snapshot':snapshot,'admin':proof})
                return {'action':action,'state':'after' if committed else 'before','planSha256':plan['planSha256']}
            attempt = uuid.uuid4().hex
            write_private_json_exclusive(directory/f'attempt-{attempt}.json',{'planSha256':plan['planSha256'],'rollback':rollback})
            claim.keep = True
            try:
                receipt = parse_receipt(safety.sql_execute(binding,apply_sql(plan,rollback)),plan)
                require(receipt['status'] == ('rolled-back' if rollback else 'committed'), 'Unexpected terminal operation')
                write_private_json_exclusive(directory/f'receipt-{attempt}.json',receipt)
                observed = json.loads(safety.sql_execute(binding,snapshot_sql(rollback)))
                require(observed == receipt['snapshot'], 'Independent terminal observation differs')
                after_proof = admin_observer(binding,rollback)
                runtime.verify()
                require(safety.runtime_binding(runtime) == binding, 'Runtime changed during apply')
                write_private_json_exclusive(directory/f'completed-{attempt}.json',{
                    'receiptSha256':digest(receipt),'snapshotSha256':digest(observed),'admin':after_proof})
            except BaseException as error:
                diagnostic = {'planSha256':plan['planSha256'],'phase':'unknown'}
                if isinstance(error,safety.SqlExecutionFailure): diagnostic['sql'] = error.diagnostic
                write_private_json_exclusive(directory/f'unknown-{attempt}.json',diagnostic)
                raise CommitUnknown('Apply lacks complete terminal proof; suite claim and private journal retained') from error
            claim.keep = False
            return {'action':action,'status':receipt['status'],'planSha256':plan['planSha256'],'journal':str(plan_path)}
    finally:
        if not claim.keep:
            claim.release()


def main():
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',nargs='?',choices=('plan','apply','verify'),default='plan')
    parser.add_argument('--journal')
    parser.add_argument('--rollback',action='store_true')
    parser.add_argument('--expected-plan-sha')
    args = parser.parse_args()
    try:
        print(json.dumps(run(args.action,args.journal,args.rollback,args.expected_plan_sha),ensure_ascii=False))
        return 0
    except (Exception,KeyboardInterrupt) as error:
        print(json.dumps({'status':'commit-unknown' if isinstance(error,CommitUnknown) else 'refused',
          'error':str(error) if isinstance(error,Refused) else 'Operation refused; inspect private evidence'}),file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())

#!/usr/bin/env python3
"""Fixed A142 incident only. Root executor: plan, execute, or read-only resolve.

Imports SHA-pinned, side-effect-free modules; never imports an old R5 recovery.
No API, service, actor, public business, stock or Redis mutations are supported.
"""
import argparse
import contextlib
import copy
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import types
import uuid

sys.dont_write_bytecode = True
ROOT = Path('/Users/linzhenyue/Projects/JDY 推理补完')
OBS = ROOT / 'scripts/inspect-a142-58b21f11.py'
OBS_SHA = '5218a4c89e1cf6c777dbf7680f07bdb52e0639676bd7b026531f80e14354e52e'
SAFETY = ROOT / 'scripts/prepare-isolated-capability-fixtures.py'
SAFETY_SHA = 'e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8'
RUNTIME = ROOT / 'scripts/erp-isolated-runtime.py'
RUNTIME_MODULE_SHA = '8a3b54bf0096c10d013932fd668d276d5cf27a0bc7c6c49c74a8d84581bf59a2'
INSPECTION = Path('/tmp/a214-r2-inspection-5e2565622de74abfa4e65a2d5af72ce6')
SNAPSHOT_SHA = '6714fdf4bf225c125107821734ca2c98677b886d21f20d4acb874d36574102d3'
OBSERVATION_SQL_SHA = '5b27bfa7ed3905f1c845c4df69f765e72189e9159709210394a1472ac71720ea'
ACCOUNT = '29393c11-50d3-4091-859f-22e0704c6770'
GRANT = '40c3f78f-0937-4578-b247-b91b84859708'
ROLE = '69f7e2fa-1b74-413e-8fb7-bdfc42174bb9'
SCHEMA = 'tenant_r6_a142_main_5835f6d90ac7aa9a'
SCHEMA_OID = 957244
PUBLIC_DELETES = ('sys_account_set', 'sys_permission', 'sys_role', 'sys_user_account_set')
LIMITS = [
    'Twelve historical direct-source bill numbers lack captured header UUIDs; no public business rows are deleted.',
    'Five actors lack historical exact Redis key/member evidence. Current username-owned primary absence does not prove absence of all historical orphan keys or members.',
    'Only the specified 92 tenant tables/schema and four exact public rows are mutated. Public business, stock, admin, sessions and Redis are never modified.',
    'Role and permission have no timestamp columns. Fixed creation SQL and before/after receipts bind their identity/fields; permission UUID comes from the independently frozen observation.',
    'The original A214 inventory failure and full failure remain unchanged. Incident recovery does not establish business gate acceptance.',
]
O = S = None
OUT = None
SEQ = 0


def need(ok, code):
    if not ok:
        raise RuntimeError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canon(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def load_module(path, digest, name):
    # SHA verification precedes executing this fixed module's declarations.
    st = path.lstat()
    need(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and st.st_nlink == 1, 'MODULE_IDENTITY')
    raw = path.read_bytes()
    need(sha(raw) == digest, 'MODULE_SHA')
    module = types.ModuleType(name)
    module.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), module.__dict__)
    return module


def write(name, value, raw=False):
    data = value if raw else canon(value) + b'\n'
    need(OUT is not None and re.fullmatch(r'[a-z0-9-]+\.(json|sql)', name), 'OUTPUT_NAME')
    S.write_private_json_exclusive(OUT / name, value) if not raw else write_bytes(OUT / name, data)
    return {'path': str(OUT / name), 'sha256': sha((OUT / name).read_bytes()), 'bytes': (OUT / name).stat().st_size}


def write_bytes(path, raw):
    S.check_directory(path.parent, private=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    S.fsync_directory(path.parent)


def read_private(path, expected=None):
    value = S.read_private_json(path)
    if expected is not None:
        O.read_file(path, expected)
    return value


def load_inputs():
    need(re.fullmatch(r'[a-f0-9]{64}', SNAPSHOT_SHA) is not None
         and re.fullmatch(r'[a-f0-9]{64}', OBSERVATION_SQL_SHA) is not None, 'ROOT_OBSERVATION_NOT_BOUND')
    O.private_directory(INSPECTION)
    snapshot = json.loads(O.read_file(INSPECTION / 'snapshot.json', SNAPSHOT_SHA))
    statement = O.read_file(INSPECTION / 'observation.sql', OBSERVATION_SQL_SHA).decode()
    need(statement.startswith(O.SQL_PREFIX) and statement.endswith('; COMMIT;'), 'OBSERVATION_SQL_BOUNDARY')
    expression = '(' + statement[len(O.SQL_PREFIX):-len('; COMMIT;')] + ") - 'transaction'"
    provenance, sources, runner, child, business, owned = O.load_evidence()
    need(owned['account']['id'] == ACCOUNT and owned['plan']['schemaName'] == SCHEMA
         and str(owned['initial']['metadata']['oid']) == str(SCHEMA_OID), 'ACCOUNT_SOURCE')
    grant = O.shared_admin_grant(runner, owned)
    need(grant['id'] == GRANT and snapshot['grants'] == [grant], 'EXACT_GRANT_SET')
    # Rebuild the fixed observer query without executing observer main().
    rebuilt, anchors = O.build_sql(sources, child, business, owned, grant)
    need(rebuilt == statement and len(anchors['missingHeaderIds']) == 12, 'OBSERVER_REBUILD')
    comparison = O.compare(snapshot, runner, business, owned, grant, anchors)
    need(comparison['differences'] == [], 'INSPECTION_DIFFERENCES')
    need(len(snapshot['role']) == len(snapshot['permissions']) == 1
         and snapshot['role'][0]['id'] == ROLE and not snapshot['actors']
         and not snapshot['actorRoles'] and not snapshot['actorScopes'], 'FIXED_DELETE_OR_ACTOR_SET')
    before = copy.deepcopy(snapshot)
    del before['transaction']
    return dict(before=before, beforeSql=expression, provenance=provenance, sources=sources, runner=runner,
                child=child, business=business, owned=owned, grant=grant, anchors=anchors)


def public_expressions(inputs):
    """Independent post-drop observation: no vanished tenant relation/type names."""
    expressions, anchors = O.expression_set(inputs['sources'], inputs['child'], inputs['business'],
        inputs['owned'], inputs['grant'], include_tenant=False,
        permission_ids=[x['id'] for x in inputs['before']['permissions']])
    need(anchors == inputs['anchors'], 'PUBLIC_ANCHORS_CHANGED')
    return expressions


def expected_public(inputs, after):
    b = inputs['before']
    keys = public_expressions(inputs).keys()
    result = {key: copy.deepcopy(b[key]) for key in keys if key != 'accountLogs'}
    result['accountLogs'] = []
    for key in ('business', 'roleCodeReferences'):
        result[key] = {k: v for k, v in result[key].items() if k.startswith('public.')}
    if after:
        result['accounts'] = [x for x in result['accounts'] if x['id'] != ACCOUNT]
        for key in ('namespaces', 'grants', 'role', 'permissions'):
            result[key] = []
        result['admin']['grants'] = [x for x in result['admin']['grants'] if x['grantId'] != GRANT]
        result['adminRaw']['grants'] = [x for x in result['adminRaw']['grants'] if x['id'] != GRANT]
        result['adminDigest'] = b['adminDigestWithoutOwnedGrant']
    return result


def catalog_expression(inputs):
    """Targeted pg_depend plus delete-table side-effect metadata, no row scans."""
    names = O.in_values(PUBLIC_DELETES)
    schema = O.lit(SCHEMA)
    return f"""(SELECT jsonb_build_object(
      'deleteTables',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',c.oid,'name',c.relname,'kind',c.relkind,'owner',c.relowner,'acl',c.relacl,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
        'columns',(SELECT COALESCE(jsonb_agg(to_jsonb(a)||jsonb_build_object('default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum),'[]'::jsonb) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0),
        'constraints',(SELECT COALESCE(jsonb_agg(to_jsonb(k)||jsonb_build_object('definition',pg_get_constraintdef(k.oid)) ORDER BY k.oid),'[]'::jsonb) FROM pg_constraint k WHERE k.conrelid=c.oid),
        'indexes',(SELECT COALESCE(jsonb_agg(to_jsonb(i)||jsonb_build_object('definition',pg_get_indexdef(i.indexrelid)) ORDER BY i.indexrelid),'[]'::jsonb) FROM pg_index i WHERE i.indrelid=c.oid),
        'triggers',(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.oid),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
        'rules',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.oid),'[]'::jsonb) FROM pg_rewrite r WHERE r.ev_class=c.oid),
        'inheritance',(SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.inhrelid,i.inhparent),'[]'::jsonb) FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
        'policies',(SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.oid),'[]'::jsonb) FROM pg_policy p WHERE p.polrelid=c.oid)) ORDER BY c.relname),'[]'::jsonb) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ({names})),
      'dependencies',(SELECT COALESCE(jsonb_agg(to_jsonb(d)||jsonb_build_object('object',pg_identify_object(d.classid,d.objid,d.objsubid),'referenced',pg_identify_object(d.refclassid,d.refobjid,d.refobjsubid)) ORDER BY d.classid,d.objid,d.objsubid,d.refclassid,d.refobjid,d.refobjsubid,d.deptype),'[]'::jsonb) FROM pg_depend d WHERE
        (d.refclassid='pg_namespace'::regclass AND d.refobjid={SCHEMA_OID}) OR
        (d.refclassid='pg_class'::regclass AND d.refobjid IN (SELECT c.oid FROM pg_class c WHERE c.relnamespace={SCHEMA_OID})) OR
        (d.classid='pg_class'::regclass AND d.objid IN (SELECT c.oid FROM pg_class c WHERE c.relnamespace={SCHEMA_OID})) OR
        (d.classid='pg_type'::regclass AND d.objid IN (SELECT t.oid FROM pg_type t WHERE t.typnamespace={SCHEMA_OID}))),
      'namespaceObjects',(SELECT jsonb_build_object(
        'relations',(SELECT COALESCE(jsonb_agg(jsonb_build_array(oid,relname,relkind,reltoastrelid) ORDER BY oid),'[]'::jsonb) FROM pg_class WHERE relnamespace={SCHEMA_OID}),
        'functions',(SELECT COALESCE(jsonb_agg(oid ORDER BY oid),'[]'::jsonb) FROM pg_proc WHERE pronamespace={SCHEMA_OID}),
        'types',(SELECT COALESCE(jsonb_agg(jsonb_build_array(oid,typname,typtype,typrelid,typelem) ORDER BY oid),'[]'::jsonb) FROM pg_type WHERE typnamespace={SCHEMA_OID}))),
      'eventTriggers',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.oid),'[]'::jsonb) FROM pg_event_trigger e)))"""


def validate_catalog(value):
    need([x['name'] for x in value['deleteTables']] == sorted(PUBLIC_DELETES), 'DELETE_TABLE_SET')
    for x in value['deleteTables']:
        need(x['kind'] == 'r' and not any(x[k] for k in ('rls', 'forceRls', 'triggers', 'rules', 'inheritance', 'policies')), 'DELETE_SIDE_EFFECT')
    need(not value['eventTriggers'] and not value['namespaceObjects']['functions'], 'EXTRA_SCHEMA_SIDE_EFFECT')
    relations = value['namespaceObjects']['relations']
    need(all(isinstance(row, list) and len(row) == 4 for row in relations), 'NAMESPACE_RELATION_SHAPE')
    by_oid = {str(row[0]): row for row in relations}
    need(len(by_oid) == len(relations), 'NAMESPACE_RELATION_OID_DUPLICATE')
    for dep in value['dependencies']:
        need(dep['deptype'] != 'e', 'EXTENSION_MEMBER')
        obj = dep['object']
        if obj.get('schema') == 'pg_toast':
            parent_oid = str(dep['refobjid'])
            parent = by_oid.get(parent_oid)
            # A pg_toast name alone is insufficient: bind both ends to the
            # separately observed owned table's actual reltoastrelid.
            need(parent is not None and parent[2] == 'r'
                 and str(parent[3]) != '0' and str(dep['objid']) == str(parent[3])
                 and str(dep['classid']) == str(dep['refclassid']) == '1259'
                 and dep['deptype'] == 'i' and dep['objsubid'] == dep['refobjsubid'] == 0
                 and obj == {'name': 'pg_toast_' + parent_oid, 'type': 'toast table',
                             'schema': 'pg_toast', 'identity': 'pg_toast.pg_toast_' + parent_oid}
                 and dep['referenced'] == {'name': parent[1], 'type': 'table', 'schema': SCHEMA,
                                          'identity': SCHEMA + '.' + parent[1]},
                 'OWNED_INTERNAL_TOAST_BINDING')
            continue
        need(obj.get('schema') in (None, SCHEMA, 'pg_catalog'), 'EXTERNAL_SCHEMA_DEPENDENCY')


def read_sql(binding, expression, label):
    sql = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s'; SELECT " + expression + '; COMMIT;'
    return execute_sql(binding, sql, label)


def execute_sql(binding, sql, label):
    write(label + '-sql.sql', sql.encode(), raw=True)
    try:
        raw = S.sql_execute(binding, sql)
        proof = write(label + '-raw.json', raw.encode(), raw=True)
        value = json.loads(raw)
        write(label + '-receipt.json', {'ok': True, 'raw': proof, 'value': value})
        return value
    except BaseException as error:
        write(label + '-failed.json', {'type': type(error).__name__, 'message': str(error),
                                      'diagnostic': getattr(error, 'diagnostic', None)})
        raise


def validate_incoming(inputs):
    known = {
        ('sys_user_role', 'sys_role'): 'role_id', ('sys_permission', 'sys_role'): 'role_id',
        ('sys_user', 'sys_account_set'): 'default_account_set_id',
        ('document_number_sequence', 'sys_account_set'): 'account_set_id',
        ('inv_stock_balance', 'sys_account_set'): 'account_set_id',
        ('inv_stock_txn', 'sys_account_set'): 'account_set_id',
        ('inv_stock_opening', 'sys_account_set'): 'account_set_id',
        ('sys_user_account_set', 'sys_account_set'): 'account_set_id',
        ('sys_account_set_backup', 'sys_account_set'): 'account_set_id',
        ('sys_session_account_scope', 'sys_account_set'): 'account_set_id',
    }
    actual = {}
    for fk in inputs['before']['catalog']['incomingForeignKeys']:
        if fk['targetSchema'] == SCHEMA:
            need(fk['sourceSchema'] == SCHEMA, 'EXTERNAL_TENANT_FK')
        elif fk['targetTable'] in PUBLIC_DELETES:
            key = (fk['sourceTable'], fk['targetTable'])
            need(fk['sourceSchema'] == 'public' and key in known and len(fk['conkey']) == len(fk['confkey']) == 1, 'UNOBSERVED_PUBLIC_FK')
            need(fk['definition'].startswith('FOREIGN KEY (' + known[key] + ') REFERENCES ' + key[1] + '(id)'), 'FK_COLUMN_CHANGED')
            actual[key] = known[key]
    need(actual == known, 'PUBLIC_INCOMING_TOPOLOGY_CHANGED')


def lock_statement(inputs):
    # Lock every directly observed public relation and all 92 target tables.
    # Parent/delete table locks also exclude concurrent incoming FK creation.
    tables = set(re.findall(r'\bpublic\.([a-z][a-z0-9_]*)\s+(?:[a-z]|AS\b)', inputs['beforeSql']))
    tables.update(PUBLIC_DELETES)
    tables.update(('sys_user', 'sys_user_role', 'sys_session_account_scope', 'sys_operation_log',
                   'sys_list_filter_preset', 'sys_print_template', 'sys_account_set_backup',
                   'document_number_sequence', 'inv_stock_balance', 'inv_stock_opening', 'inv_stock_txn'))
    tables.update(k.split('.', 1)[1] for k in inputs['before']['business'] if k.startswith('public.'))
    targets = ['public.' + O.ident(t) for t in sorted(tables)]
    targets += [O.ident(SCHEMA) + '.' + O.ident(t) for t in inputs['before']['tables']]
    return 'LOCK TABLE ' + ','.join(targets) + ' IN ACCESS EXCLUSIVE MODE;'


def mutation_sql(inputs, supplement, operation_id, terminal):
    need(terminal in ('ROLLBACK', 'COMMIT'), 'TERMINAL_INVALID')
    L, obj = O.lit, O.json_object
    expected_before = L(canon(inputs['before']).decode()) + '::jsonb'
    expected_after = L(canon(expected_public(inputs, True)).decode()) + '::jsonb'
    expected_cat = L(canon(supplement).decode()) + '::jsonb'
    deletes = []
    for table, row in [('sys_permission', inputs['before']['permissions'][0]), ('sys_role', inputs['before']['role'][0]), ('sys_user_account_set', inputs['grant'])]:
        deletes.append("DELETE FROM public." + table + ' r WHERE r.id=' + L(row['id']) + '::uuid AND to_jsonb(r)=' + L(canon(row).decode()) + "::jsonb; GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>1 THEN RAISE EXCEPTION 'A214_R2_EXACT_ROW_COUNT'; END IF;")
    account = inputs['owned']['account']
    drop = 'DROP TABLE ' + ','.join(O.ident(SCHEMA) + '.' + O.ident(t) for t in inputs['before']['tables']) + ' RESTRICT; DROP SCHEMA ' + O.ident(SCHEMA) + ' RESTRICT;'
    return f"""SET application_name={L('a214-r2:' + operation_id)};
BEGIN; SET LOCAL statement_timeout='30s'; SET LOCAL lock_timeout='5s';
{lock_statement(inputs)}
DO $a214_r2$ DECLARE actual jsonb; affected integer; BEGIN
  SELECT {inputs['beforeSql']} INTO actual;
  IF actual IS DISTINCT FROM {expected_before} THEN RAISE EXCEPTION 'A214_R2_BEFORE_CAS'; END IF;
  SELECT {catalog_expression(inputs)} INTO actual;
  IF actual IS DISTINCT FROM {expected_cat} THEN RAISE EXCEPTION 'A214_R2_CATALOG_CAS'; END IF;
  SELECT {obj(public_expressions(inputs))} INTO actual;
  IF actual IS DISTINCT FROM {L(canon(expected_public(inputs, False)).decode())}::jsonb THEN RAISE EXCEPTION 'A214_R2_PUBLIC_BEFORE_CAS'; END IF;
  {''.join(deletes)}
  {drop}
  DELETE FROM public.sys_account_set r WHERE r.id={L(ACCOUNT)}::uuid AND to_jsonb(r)={L(canon(account).decode())}::jsonb;
  GET DIAGNOSTICS affected=ROW_COUNT; IF affected<>1 THEN RAISE EXCEPTION 'A214_R2_ACCOUNT_ROW_COUNT'; END IF;
  SELECT {obj(public_expressions(inputs))} INTO actual;
  IF actual IS DISTINCT FROM {expected_after} THEN RAISE EXCEPTION 'A214_R2_AFTER_CAS'; END IF;
END $a214_r2$;
{terminal};
SELECT jsonb_build_object('operationId',{L(operation_id)},'terminal',{L(terminal)},'statementCompleted',true);
"""


def redis_zero(runtime, inputs, label):
    global SEQ
    target = runtime['containers']['redis']
    # Runtime.verify binds both containers. All commands below use the full ID.
    names = [x['username'] for x in inputs['business']['actors']] + ['admin']
    candidates = {}
    for name in names:
        raw = name.encode()
        need(len(raw) < 65536, 'REDIS_NAME_SIZE')
        candidates[name] = (raw, json.dumps(name, ensure_ascii=False).encode(), b'\xac\xed\x00\x05\x74' + len(raw).to_bytes(2, 'big') + raw)
    found = {name: 0 for name in names}
    calls = 0
    def command(*args):
        nonlocal calls
        global SEQ
        calls += 1
        need(calls <= 1024, 'REDIS_OBSERVATION_BOUND')
        SEQ += 1
        return O.command([str(O.DOCKER), '--host', 'unix://' + str(O.SOCKET), 'exec', target['id'], 'redis-cli', '-n', '0', '--raw', *args], label + '-redis-' + str(SEQ), timeout=10)
    cursor, seen, visited = '0', set(), set()
    for _ in range(128):
        raw = command('SCAN', cursor, 'MATCH', '*:sessions:*', 'COUNT', '200')
        need(raw.endswith(b'\n') and b'\r' not in raw and b'\0' not in raw, 'REDIS_SCAN_ENCODING')
        parts = raw[:-1].split(b'\n')
        need(re.fullmatch(rb'[0-9]+', parts[0]), 'REDIS_CURSOR_INVALID')
        cursor = parts[0].decode()
        for key in parts[1:]:
            if not key or key in seen:
                continue
            seen.add(key)
            need(len(seen) <= 4096, 'REDIS_KEY_BOUND')
            if re.fullmatch(rb'.*:sessions:[^:]+', key):
                value = command('HGET', key.decode('utf-8'), 'sessionAttr:jdy.username')
                if value.endswith(b'\n'):
                    value = value[:-1]
                    if value.endswith(b'\r'):
                        value = value[:-1]
                for name, representations in candidates.items():
                    if value in representations:
                        found[name] += 1
        if cursor == '0':
            break
        need(cursor not in visited, 'REDIS_CURSOR_CYCLE')
        visited.add(cursor)
    else:
        raise RuntimeError('REDIS_SCAN_BOUND')
    write(label + '-redis-private.json', {'counts': found, 'calls': calls, 'currentKeysObserved': len(seen), 'historicalExactProofAvailable': False})
    need(not any(found.values()), 'CURRENT_OWNED_REDIS_PRIMARY_PRESENT')
    return {'usernameCount': len(names), 'ownedPrimaryCount': 0, 'historicalExactKeyMemberProof': False}


@contextlib.contextmanager
def runtime_lock():
    path = ROOT / 'verification/a207/isolated-runtime.lock'
    descriptor = os.open(path, os.O_RDWR | os.O_NOFOLLOW)
    try:
        st = os.fstat(descriptor)
        need(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and st.st_nlink == 1 and stat.S_IMODE(st.st_mode) == 0o600, 'RUNTIME_LOCK_IDENTITY')
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        need((path.lstat().st_dev, path.lstat().st_ino) == (st.st_dev, st.st_ino), 'RUNTIME_LOCK_PATH_CHANGED')
        module = load_module(RUNTIME, RUNTIME_MODULE_SHA, 'a214_r2_runtime')
        runtime = module.Runtime(ROOT, module.Docker())
        O.state_files()
        runtime.verify()
        binding = S.runtime_binding(runtime)
        yield runtime, binding
        runtime.verify()
        need(S.runtime_binding(runtime) == binding, 'RUNTIME_BINDING_CHANGED')
        O.state_files()
    finally:
        os.close(descriptor)


def verify_runtime(runtime, binding):
    O.state_files()
    runtime.verify()
    need(S.runtime_binding(runtime) == binding, 'RUNTIME_BINDING_CHANGED')


def read_facts(binding, inputs, label, after=False):
    expr = O.json_object(public_expressions(inputs)) if after else inputs['beforeSql']
    got = read_sql(binding, expr, label)
    need(got == (expected_public(inputs, True) if after else inputs['before']), 'OBSERVED_FACTS_CHANGED')
    return got


def make_plan(inputs, runtime, binding):
    operation = OUT.name.removeprefix('a214-r2-recovery-')
    validate_incoming(inputs)
    read_facts(binding, inputs, 'plan-before')
    public = read_sql(binding, O.json_object(public_expressions(inputs)), 'plan-public')
    need(public == expected_public(inputs, False), 'PUBLIC_ANCHOR_PROJECTION_CHANGED')
    supplement = read_sql(binding, catalog_expression(inputs), 'plan-catalog')
    validate_catalog(supplement)
    redis = redis_zero(runtime.state, inputs, 'plan')
    sqls = {k: mutation_sql(inputs, supplement, operation, k.upper()) for k in ('rollback', 'commit')}
    for key, sql in sqls.items():
        write(key + '.sql', sql.encode(), raw=True)
    verify_runtime(runtime, binding)
    plan = {'kind': 'A214-R2-exact-recovery', 'operationId': operation, 'parentRunId': O.PARENT,
            'childRunId': O.CHILD, 'scriptSha256': sha(Path(__file__).read_bytes()), 'observerSha256': OBS_SHA,
            'safetySha256': SAFETY_SHA, 'runtimeModuleSha256': RUNTIME_MODULE_SHA, 'snapshotSha256': SNAPSHOT_SHA,
            'observationSqlSha256': OBSERVATION_SQL_SHA, 'binding': binding, 'supplement': supplement,
            'sqlSha256': {k: sha(v.encode()) for k, v in sqls.items()}, 'redis': redis,
            'deletionCounts': {'permissions': 1, 'roles': 1, 'grants': 1, 'accounts': 1, 'tenantTables': 92, 'schemas': 1},
            'limits': LIMITS}
    write('plan.json', plan)
    return plan


def frozen_plan(args, inputs):
    need(args.plan and args.sha and re.fullmatch(r'[a-f0-9]{64}', args.sha), 'PLAN_SHA_REQUIRED')
    path = Path(args.plan)
    need(path.name == 'plan.json' and path.parent.parent == Path('/tmp') and re.fullmatch(r'a214-r2-recovery-[0-9a-f]{32}', path.parent.name), 'PLAN_PATH')
    O.private_directory(path.parent)
    plan = read_private(path, args.sha)
    need(plan['kind'] == 'A214-R2-exact-recovery' and plan['parentRunId'] == O.PARENT and plan['childRunId'] == O.CHILD
         and plan['operationId'] == path.parent.name.removeprefix('a214-r2-recovery-')
         and plan['scriptSha256'] == sha(Path(__file__).read_bytes())
         and plan['observerSha256'] == OBS_SHA and plan['safetySha256'] == SAFETY_SHA
         and plan['snapshotSha256'] == SNAPSHOT_SHA and plan['runtimeModuleSha256'] == RUNTIME_MODULE_SHA
         and plan['observationSqlSha256'] == OBSERVATION_SQL_SHA, 'PLAN_SOURCE_BINDING')
    validate_incoming(inputs)
    validate_catalog(plan['supplement'])
    for key in ('rollback', 'commit'):
        raw = O.read_file(path.parent / (key + '.sql'), plan['sqlSha256'][key])
        need(raw == mutation_sql(inputs, plan['supplement'], plan['operationId'], key.upper()).encode(), 'SQL_PLAN_BINDING')
    return plan


def claim_record(claim):
    return {'owner': claim.owner, 'path': str(claim.path), 'identity': list(claim.identity)}


def run_execute(plan, inputs, runtime, binding, claim):
    need(binding == plan['binding'], 'PLAN_RUNTIME_CHANGED')
    # One irreversible intent name excludes all replay, including a previous rollback failure.
    write('execute-intent.json', {'planSha256': sha((OUT / 'plan.json').read_bytes()), 'operationId': plan['operationId'], 'commitMayHaveRun': False})
    read_facts(binding, inputs, 'execute-before')
    redis_zero(runtime.state, inputs, 'execute-before')
    claim.keep = True
    receipt = execute_sql(binding, (OUT / 'rollback.sql').read_text(), 'rollback')
    need(receipt == {'operationId': plan['operationId'], 'terminal': 'ROLLBACK', 'statementCompleted': True}, 'ROLLBACK_RECEIPT')
    read_facts(binding, inputs, 'rollback-independent-before')
    verify_runtime(runtime, binding)
    write('rollback-proof.json', {'ok': True, 'planSha256': sha((OUT / 'plan.json').read_bytes()), 'fullBeforeUnchanged': True})
    # New Redis observation directly precedes the sole commit invocation.
    redis_zero(runtime.state, inputs, 'commit-before')
    write('commit-intent.json', {'operationId': plan['operationId'], 'sqlSha256': plan['sqlSha256']['commit'], 'attempt': 1})
    receipt = execute_sql(binding, (OUT / 'commit.sql').read_text(), 'commit')
    need(receipt == {'operationId': plan['operationId'], 'terminal': 'COMMIT', 'statementCompleted': True}, 'COMMIT_RECEIPT')
    write('commit-acknowledged.json', {'commitAcknowledged': True, 'commitReplayed': False, 'receipt': receipt})
    read_facts(binding, inputs, 'commit-independent-after', after=True)
    redis = redis_zero(runtime.state, inputs, 'commit-after')
    verify_runtime(runtime, binding)
    proof = {'ok': True, 'mode': 'exact-recovery', 'parentRunId': O.PARENT, 'childRunId': O.CHILD,
             'rollbackVerified': True, 'commitAcknowledged': True, 'commitReplayed': False,
             'afterVerified': True, 'runtimeUnchanged': True, 'deletionCounts': plan['deletionCounts'],
             'redis': redis, 'limits': LIMITS, 'privateDirectory': str(OUT)}
    write('completed.json', proof)
    return proof


def resolve(plan, inputs, runtime, binding, claim):
    need(binding == plan['binding'] and (OUT / 'execute-intent.json').exists(), 'RESOLUTION_SOURCE')
    need(not (OUT / 'resolved.json').exists(), 'ALREADY_RESOLVED')
    # Process exit is not DB commit proof. Require no matching DB session as well.
    activity = read_sql(binding, "(SELECT COALESCE(jsonb_agg(jsonb_build_object('pid',pid,'state',state,'backendStart',backend_start)),'[]'::jsonb) FROM pg_stat_activity WHERE application_name=" + O.lit('a214-r2:' + plan['operationId']) + ')', 'resolution-connections')
    need(activity == [], 'ORIGINAL_DB_CONNECTION_STILL_PRESENT')
    read_facts(binding, inputs, 'resolution-after', after=True)
    redis = redis_zero(runtime.state, inputs, 'resolution')
    verify_runtime(runtime, binding)
    proof = {'ok': True, 'mode': 'read-only-unknown-resolution', 'commitReplayed': False, 'afterVerified': True,
             'commitAcknowledged': (OUT / 'commit-acknowledged.json').exists(), 'parentRunId': O.PARENT,
             'childRunId': O.CHILD, 'originalConnectionAbsent': True, 'redis': redis, 'limits': LIMITS}
    write('resolved.json', proof)
    return proof


def main():
    global O, S, OUT
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('plan', 'execute', 'resolve'))
    parser.add_argument('--plan')
    parser.add_argument('--sha')
    args = parser.parse_args()
    O = load_module(OBS, OBS_SHA, 'a214_r2_observer')
    S = load_module(SAFETY, SAFETY_SHA, 'a214_r2_safety')
    inputs = load_inputs()
    if args.action == 'plan':
        need(args.plan is None and args.sha is None, 'PLAN_NO_INPUT_OPTIONS')
        OUT = Path('/tmp') / ('a214-r2-recovery-' + uuid.uuid4().hex)
        OUT.mkdir(mode=0o700)
        plan = None
    else:
        plan = frozen_plan(args, inputs)
        OUT = Path(args.plan).parent
    O.OUTPUT = OUT
    claim = None
    try:
        with runtime_lock() as (runtime, binding):
            if args.action == 'resolve':
                previous = read_private(OUT / 'execute-claim.json')
                claim = S.SuiteClaim(plan['operationId'])
                need(str(claim.path) == previous['path'], 'CLAIM_PATH_CHANGED')
                claim.owner = previous['owner']
                claim.identity = tuple(previous['identity'])
                claim.keep = True
                need(read_private(claim.path / 'owner.json') == claim.owner, 'CLAIM_OWNER_CHANGED')
                st = claim.path.lstat()
                need((st.st_dev, st.st_ino) == claim.identity, 'CLAIM_INODE_CHANGED')
                try:
                    os.kill(claim.owner['pid'], 0)
                except ProcessLookupError:
                    pass
                else:
                    raise RuntimeError('ORIGINAL_EXECUTOR_STILL_PRESENT')
                result = resolve(plan, inputs, runtime, binding, claim)
            else:
                claim = S.SuiteClaim(plan['operationId'] if plan else OUT.name.removeprefix('a214-r2-recovery-'))
                claim.owner['kind'] = 'A214-R2'
                claim.acquire()
                write(args.action + '-claim.json', claim_record(claim))
                if args.action == 'plan':
                    plan = make_plan(inputs, runtime, binding)
                    result = {'ok': True, 'mode': 'plan', 'plan': str(OUT / 'plan.json'),
                              'planSha256': sha((OUT / 'plan.json').read_bytes()), 'mutationExecuted': False,
                              'deletionCounts': plan['deletionCounts'], 'limits': LIMITS}
                else:
                    result = run_execute(plan, inputs, runtime, binding, claim)
            verify_runtime(runtime, binding)
            # Execution/resolve retain the claim through every final verification.
            # Only a fully verified successful return reaches this release point.
            claim.keep = False
            if claim and not claim.keep:
                claim.release()
                result['suiteClaimReleased'] = True
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except BaseException as error:
        unknown = bool(claim and claim.keep)
        try:
            name = 'resolution-failure' if args.action == 'resolve' else args.action + '-failure'
            write(name + '.json', {'type': type(error).__name__, 'message': str(error),
                                  'claimRetained': unknown, 'commitReplayed': False})
        except Exception:
            unknown = True
            if claim:
                claim.keep = True
        if claim and claim.identity and not claim.keep:
            claim.release()
        print(json.dumps({'ok': False, 'mode': args.action, 'failure': 'A214_R2_REFUSED_OR_INCOMPLETE',
                          'claimRetained': unknown, 'commitReplayed': False, 'privateDirectory': str(OUT)}, indent=2))
        return 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (Exception, KeyboardInterrupt):
        print(json.dumps({'ok': False, 'failure': 'A214_R2_INPUT_OR_CLOSURE_REFUSED', 'privateDirectory': str(OUT) if OUT else None}))
        sys.exit(1)

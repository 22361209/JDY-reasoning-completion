#!/usr/bin/env python3
"""One fixed A142 incident: bounded PostgreSQL observation, never recovery.

No command-line options, API, Redis, login, service or lock operations.
Only the root executor may run this after independent source review.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import uuid

ROOT = Path('/Users/linzhenyue/Projects/JDY 推理补完')
PRIVATE = Path('/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/a214-a142-preserved-x6jyi9us')
INDEX_SHA = 'af55f2e0bd61b790e072ab812bfdd3bc8462e470f519ea0c4b3d63be29266e56'
SOURCE_ROOT = Path('/tmp/a214-r2-recovery-sources')
SOURCE_INDEX_SHA = '3f665befd1a521688c6dc4b796c217dcb18a31ff3b103b6da292f63e808f7f9c'
PARENT_PATH = ROOT / 'docs/验收报告/assets/A214-inventory-01/parent-summary.json'
PARENT_SHA = 'ea82cef3a41a6e6d5904ce6ccb0ac43079549f0cfae3e4e02a5f1287a34055bf'
ACCOUNT = '29393c11-50d3-4091-859f-22e0704c6770'
ROLE = '69f7e2fa-1b74-413e-8fb7-bdfc42174bb9'
ROLE_CODE = 'A142_LOW_2026100415045358B21F11'
SCHEMA = 'tenant_r6_a142_main_5835f6d90ac7aa9a'
SCHEMA_OID = 957244
SQL_PREFIX = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='3s'; SELECT "
RUNTIME_SHA = '38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'
APPLICATION_SHA = '0af5fdf57dd84ce092dc24f89c946e2b42cf254a5e2401ffc5199a2cb65ff64c'
PARENT = '8c151de375a5431d946a3c8e5ab87d53'
CHILD = '20261004150453-58b21f11'
DOCKER = Path('/Applications/Docker.app/Contents/Resources/bin/docker')
SOCKET = Path('/Users/linzhenyue/.docker/run/docker.sock')
UUID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z')
OUTPUT = None


def require(condition, category):
    if not condition:
        raise RuntimeError(category)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def stat_identity(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
            s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def private_directory(path):
    s = path.lstat()
    require(stat.S_ISDIR(s.st_mode) and not path.is_symlink()
            and s.st_uid == os.getuid() and stat.S_IMODE(s.st_mode) == 0o700,
            'PRIVATE_DIRECTORY_INVALID')


def read_file(path, digest, private=True, size=None):
    path = Path(path)
    before = path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1
            and not path.is_symlink() and before.st_uid == os.getuid(), 'FILE_IDENTITY_INVALID')
    if private:
        require(stat.S_IMODE(before.st_mode) == 0o600, 'FILE_PERMISSIONS_INVALID')
    require(before.st_size <= 32 * 1024 * 1024, 'FILE_SIZE_INVALID')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as f:
        require(stat_identity(os.fstat(f.fileno())) == stat_identity(before), 'FILE_OPEN_RACE')
        raw = f.read()
        require(stat_identity(os.fstat(f.fileno())) == stat_identity(before), 'FILE_READ_RACE')
    require(stat_identity(path.lstat()) == stat_identity(before), 'FILE_PATH_RACE')
    require(sha(raw) == digest and (size is None or len(raw) == size), 'FILE_SHA_MISMATCH')
    return raw


def save(name, value, raw=False):
    require(OUTPUT is not None and re.fullmatch(r'[a-z0-9-]+\.(json|sql|txt)', name), 'OUTPUT_PATH_INVALID')
    data = value if raw else json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode() + b'\n'
    with os.fdopen(os.open(OUTPUT / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'wb') as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    return {'path': str(OUTPUT / name), 'sha256': sha(data), 'bytes': len(data)}


def lit(value):
    require(isinstance(value, str) and '\0' not in value, 'SQL_LITERAL_INVALID')
    return "'" + value.replace("'", "''") + "'"


def ident(value):
    require(re.fullmatch(r'[a-z][a-z0-9_]{0,62}', value) is not None, 'SQL_IDENTIFIER_INVALID')
    return '"' + value + '"'


def in_values(values, kind='text'):
    values = sorted(set(values))
    require(kind in ('text', 'uuid'), 'SQL_TYPE_INVALID')
    if kind == 'uuid':
        require(all(UUID.fullmatch(x) for x in values), 'SQL_UUID_INVALID')
    return ','.join(lit(x) + ('::uuid' if kind == 'uuid' else '') for x in values) or ('NULL::' + kind)


def rows(table, where='TRUE', alias='r'):
    return ("(SELECT COALESCE(jsonb_agg(to_jsonb(" + alias + ") ORDER BY to_jsonb(" + alias
            + ")::text),'[]'::jsonb) FROM " + table + ' ' + alias + ' WHERE ' + where + ')')


def json_object(expressions):
    return '(SELECT jsonb_object_agg(k,v) FROM (VALUES ' + ','.join(
        '(' + lit(k) + ',(' + v + ')::jsonb)' for k, v in expressions.items()) + ') objects(k,v))'


def load_evidence():
    """Read immutable incident objects and old sources, never mutable auth code."""
    private_directory(PRIVATE)
    private_directory(PRIVATE / 'objects')
    private_directory(SOURCE_ROOT)
    index = json.loads(read_file(PRIVATE / 'index.json', INDEX_SHA))
    require(index['runId'] == CHILD and len(index['files']) == 158, 'INCIDENT_INDEX')
    documents = {}
    for item in index['files']:
        path = Path(item['object'])
        require(path.parent == PRIVATE / 'objects' and path.name == item['sha256'], 'OBJECT_PATH')
        raw = read_file(path, item['sha256'], size=item['bytes'])
        require(item['source'] not in documents, 'DUPLICATE_SOURCE')
        if item['source'].endswith('.json'):
            value = json.loads(raw)
            require(value.get('runId') == CHILD, 'OBJECT_RUN')
            documents[item['source']] = value
    source_index = json.loads(read_file(SOURCE_ROOT / 'index.json', SOURCE_INDEX_SHA))
    require(len(source_index) == 3, 'SOURCE_COUNT')
    sources = {}
    for item in source_index:
        path = Path(item['object'])
        require(path.parent == SOURCE_ROOT and path.name == item['sha256'], 'SOURCE_PATH')
        require(item['source'] not in sources, 'SOURCE_DUPLICATE')
        sources[item['source']] = read_file(path, item['sha256'], size=item['bytes']).decode()
    require(set(sources) == {'scripts/helpers/regression-auth.mjs',
            'scripts/helpers/regression-owned-account-set-fixture.mjs',
            'scripts/a142-sales-return-regression.mjs'}, 'SOURCE_SET')
    runner = json.loads(read_file(PARENT_PATH, PARENT_SHA, private=False))
    require(runner['runId'] == PARENT and runner['total'] == 21 and runner['badCount'] == 2
            and runner['scriptBadCount'] == 1 and runner['skipped'] == 10, 'PARENT_BINDING')
    require(runner['auxiliaryFixtures']['closed'] and runner['dockerLeaseClosure']['complete']
            and runner['processOwnership']['complete'] and runner['executionIntegrity']['complete']
            and runner['secretScan']['ok'] and runner['secretScan']['residueFree']
            and runner['suiteIdentity']['cleanup']['closed'] and runner['suiteLock']['releaseCommitted'],
            'PARENT_CLOSURE')
    require(runner['postflight']['ok'] is False, 'ORIGINAL_FAILURE_CHANGED')
    child = documents['verification/a142-sales-return-regression-' + CHILD + '.json']
    base = 'verification/a142-sales-return/' + CHILD + '/business-recovery/'
    business = documents[base + '0146-final.json']
    before_role = documents[base + '0001-before-business-fixtures.json']
    after_role = documents[base + '0002-low-role-created.json']
    owned = documents['verification/a209-r6/a142_main-5835f6d90ac7aa9a-001-owned.json']
    require(child['ok'] is False and child['failure'] is None and len(child['assertions']) == 399, 'CHILD_RESULT')
    c = child['cleanup']
    require(c['requestsDrained'] and not c['requestOutcomeUncertain']
            and c['pendingRequests'] == c['pendingBrowserWrites'] == 0
            and c['sharedStockRecheckedBeforeDeletion'] and c['recovery']['stock']['exactRestore'] ==
            {'ownedTransactionCount': 22, 'balanceRestored': True, 'transactionsRestored': True}, 'BUSINESS_CLOSURE_SOURCE')
    require(business['sharedStockCleanupAuthorized'] and not business['requestOutcomeUncertain'], 'STOCK_SOURCE')
    require(owned['account']['id'] == ACCOUNT and owned['plan']['schemaName'] == SCHEMA
            and str(owned['initial']['metadata']['oid']) == str(SCHEMA_OID)
            and len(owned['initial']['tables']) == 92 and child['ownedAccountSet']['numberedDocuments'] == 0,
            'OWNED_BINDING')
    require(before_role['lowRole'] == {'id': ROLE, 'code': ROLE_CODE, 'created': False}
            and after_role['lowRole'] == business['lowRole'] == {'id': ROLE, 'code': ROLE_CODE, 'created': True},
            'ROLE_CREATE_RECEIPTS')
    require(before_role['capturedAt'] == '2026-10-04T15:05:16.392Z'
            and after_role['capturedAt'] == '2026-10-04T15:05:17.253Z', 'ROLE_CREATE_WINDOW')
    sql_source = sources['scripts/a142-sales-return-regression.mjs']
    require("INSERT INTO public.sys_role (id, code, name, enabled) VALUES (${sqlLiteral(lowRoleId)}::uuid, ${sqlLiteral(lowRoleCode)}, 'A142 无退货权限角色', TRUE);" in sql_source
            and "SELECT id, 'sales.order.audit', TRUE FROM public.sys_role WHERE code=${sqlLiteral(lowRoleCode)};" in sql_source,
            'ROLE_CREATE_SQL')
    actors = [dict(business['owner'])] + [dict(v) for v in business['identities'].values()]
    require(len(actors) == 5 and len({a['userId'] for a in actors}) == 5
            and len({a['username'] for a in actors}) == 5, 'FIVE_ACTORS')
    expected_ids = {'e3a7ba78-1d30-493e-b209-7d82eb0fcf27', '19c2f0a8-3f11-4060-b95f-1e63146e0bf8',
                    '3fea581d-5511-408e-a0ee-68c4b7f4a007', 'a7775661-40f6-4d57-a888-1dccb72cdb59',
                    '702e6c54-06f8-4e38-9194-1aa25f932b78'}
    require({a['userId'] for a in actors} == expected_ids, 'ACTOR_ID_SET')
    business = dict(business, actors=actors)
    provenance = {'indexSha256': INDEX_SHA, 'sourceIndexSha256': SOURCE_INDEX_SHA,
                  'parentSha256': PARENT_SHA, 'sourcePins': source_index,
                  'roleCreationWindow': [before_role['capturedAt'], after_role['capturedAt']],
                  'roleCreationTimeIsEvidenceWindowNotRowColumn': True}
    return provenance, sources, runner, child, business, owned


def state_files():
    runtime = json.loads(read_file(ROOT / 'verification/a207/isolated-runtime-state.json', RUNTIME_SHA))
    application = json.loads(read_file(ROOT / 'verification/a207/application-state.json', APPLICATION_SHA))
    require(runtime['phase'] == 'ready' and application['phase'] == 'active'
            and runtime['runId'] == application['runId'] == '7463523f02fc4b7dbffcb2f2c59a71a4'
            and runtime['workspace'] == application['workspace'] == str(ROOT), 'RUNTIME_STATE_INVALID')
    return runtime


def command(argv, name, timeout=20):
    env = {'PATH': '/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin',
           'HOME': '/Users/linzhenyue', 'LANG': 'en_US.UTF-8', 'LC_ALL': 'en_US.UTF-8'}
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, env=env, timeout=timeout, shell=False, check=False)
    except subprocess.TimeoutExpired as error:
        save(name + '-timeout.json', {'stdout': (error.stdout or b'').decode(errors='replace'),
                                     'stderr': (error.stderr or b'').decode(errors='replace')})
        raise RuntimeError('READ_PROCESS_TIMEOUT') from None
    save(name + '-receipt.json', {'status': result.returncode, 'stdoutSha256': sha(result.stdout),
                                 'stderrSha256': sha(result.stderr)})
    if result.returncode != 0:
        save(name + '-failure.json', {'stdout': result.stdout.decode(errors='replace'),
                                     'stderr': result.stderr.decode(errors='replace')})
        raise RuntimeError('READ_PROCESS_FAILED')
    require(len(result.stdout) <= 16 * 1024 * 1024, 'READ_RESULT_TOO_LARGE')
    return result.stdout


def prove_target(runtime, stage):
    target = runtime['containers']['postgres']
    executable = DOCKER.resolve(strict=True)
    st = executable.stat()
    require([st.st_dev, st.st_ino, st.st_size, sha(executable.read_bytes())] == runtime['docker']['executable'],
            'DOCKER_EXECUTABLE_CHANGED')
    sock = SOCKET.stat()
    require(stat.S_ISSOCK(sock.st_mode) and [sock.st_dev, sock.st_ino] == runtime['docker']['socket'],
            'DOCKER_SOCKET_CHANGED')
    prefix = [str(DOCKER), '--host', 'unix://' + str(SOCKET)]
    daemon = command(prefix + ['info', '--format', '{{.ID}}'], stage + '-daemon').decode().strip()
    require(daemon == runtime['docker']['daemonId'], 'DOCKER_DAEMON_CHANGED')
    observed = json.loads(command(prefix + ['inspect', target['id']], stage + '-container'))
    require(len(observed) == 1, 'CONTAINER_IDENTITY_AMBIGUOUS')
    c = observed[0]
    require(c['Id'] == target['id'] and c['Image'] == target['imageId']
            and c['Name'] == '/' + target['name'] and c['State']['Running']
            and c['State']['StartedAt'] == target['startedAt'], 'POSTGRES_CONTAINER_CHANGED')
    labels = c['Config']['Labels'] or {}
    require(labels.get('jdy.erp.isolated.owner') == 'A207'
            and labels.get('jdy.erp.isolated.run') == runtime['runId'], 'POSTGRES_OWNER_CHANGED')
    volumes = [m for m in c['Mounts'] if m['Destination'] == '/var/lib/postgresql/data']
    require(len(volumes) == 1 and volumes[0]['Type'] == 'volume'
            and volumes[0]['Name'] == runtime['volumes']['postgres']['name'], 'POSTGRES_VOLUME_CHANGED')
    save(stage + '-target.json', {'id': c['Id'], 'imageId': c['Image'], 'startedAt': c['State']['StartedAt'],
                                 'volume': volumes[0]['Name'], 'daemonId': daemon})


def extract_sql(source, pattern):
    matches = re.findall(pattern, source, re.S)
    require(len(matches) == 1, 'SQL_SOURCE_BOUNDARY_CHANGED')
    return matches[0]


def walk(value):
    if isinstance(value, dict):
        yield value
        for item in value.values():
            yield from walk(item)
    elif isinstance(value, list):
        for item in value:
            yield from walk(item)
    elif isinstance(value, str) and value.startswith(('{', '[')):
        try:
            decoded = json.loads(value)
        except (ValueError, RecursionError):
            return
        yield from walk(decoded)


def shared_admin_grant(runner, owned):
    digest = runner['preflight']['sharedAdminSessionInvariant']['database']['userIdDigest']
    grants = [x for x in owned['grants'] if sha(x['user_id'].encode()) == digest]
    require(len(grants) == 1, 'SHARED_ADMIN_GRANT_SOURCE')
    return grants[0]


def business_anchors(child, business):
    a = business['artifacts']
    numbers = {'sales_return': sorted(set(a['returns']['public'] + a['returns']['replay'])),
               'sales_order': a['salesOrders'], 'delivery_notice': a['deliveryNotices'],
               'sales_out': sorted(set(a['salesOuts'] + a['directSources']['public'] + a['directSources']['replay'])),
               'ar_receipt': a['receipts']}
    nodes = list(walk(child)) + list(walk(business))
    document_ids = {table: set() for table in numbers}
    child_ids = {}
    bindings, missing = [], []
    for table, bills in numbers.items():
        for bill in bills:
            headers = [v for v in nodes if v.get('billNo', v.get('bill_no')) == bill
                       and isinstance(v.get('id'), str) and UUID.fullmatch(v['id'])]
            found = {v['id'] for v in headers}
            document_ids[table].update(found)
            bindings += [{'table': table, 'billNo': bill, 'headerId': uid} for uid in sorted(found)]
            if not found:
                missing.append({'table': table, 'billNo': bill})
            for header in headers:
                fields = [('lines', table + '_line')]
                if table == 'ar_receipt':
                    fields = [('fundLines', 'ar_receipt_fund_line'), ('allocations', 'ar_receipt_allocation')]
                if table == 'sales_return':
                    fields += [('financeAllocations', 'sales_return_finance_allocation')]
                for field, target in fields:
                    for line in header.get(field, []):
                        if isinstance(line, dict) and isinstance(line.get('id'), str) and UUID.fullmatch(line['id']):
                            child_ids.setdefault(target, set()).add(line['id'])
    return {'numbers': numbers, 'documentIds': {k: sorted(v) for k, v in document_ids.items()},
            'childIds': {k: sorted(v) for k, v in child_ids.items()},
            'headerBindings': bindings, 'missingHeaderIds': missing,
            'sameNumberAcrossSchemas': business['codes']['sameReturn']}


def expression_set(sources, child, business, owned, admin_grant, *, include_tenant=True, permission_ids=()):
    """Fixed observed predicates; the post-drop projection never names tenant tables."""
    actors = business['actors']
    actor_ids = in_values([a['userId'] for a in actors], 'uuid')
    actor_names = in_values([a['username'] for a in actors])
    account = lit(ACCOUNT) + '::uuid'
    role_id = lit(ROLE) + '::uuid'
    original_grants = in_values([g['id'] for g in owned['grants']], 'uuid')
    owner_source = sources['scripts/helpers/regression-owned-account-set-fixture.mjs']
    auth_source = sources['scripts/helpers/regression-auth.mjs']
    admin_sql = extract_sql(auth_source, r'function captureUserSessionInvariantOnce\(username\) \{.*?const row = dbJson\(`(.+?)`, "regression shared user session invariant"\)')
    admin_sql = admin_sql.replace('${sqlLiteral(username)}', "'admin'")
    admin_digest = extract_sql(owner_source, r'const adminDigest = \(\) => scalar\("admin", `(.+?)`\);')
    needle = 'FROM public.sys_user_account_set g WHERE user_id=u.id'
    require(admin_digest.count(needle) == 1, 'ADMIN_DIGEST_SOURCE')
    normalized_digest = admin_digest.replace(needle, needle + ' AND g.id<>' + lit(admin_grant['id']) + '::uuid')
    expressions = {
        'database': "SELECT jsonb_build_object('database',current_database(),'startedAt',pg_postmaster_start_time(),'databaseOid',(SELECT oid FROM pg_database WHERE datname=current_database()))",
        'accounts': rows('public.sys_account_set'),
        'namespaces': rows('pg_namespace', 'r.nspname=' + lit(SCHEMA) + ' OR r.oid=' + str(SCHEMA_OID)),
        'grants': rows('public.sys_user_account_set', 'r.account_set_id=' + account + ' OR r.id IN (' + original_grants + ') OR r.user_id IN (' + actor_ids + ') OR r.role_code=' + lit(ROLE_CODE)),
        'role': rows('public.sys_role', 'r.id=' + role_id + ' OR r.code=' + lit(ROLE_CODE)),
        'permissions': rows('public.sys_permission', 'r.role_id=' + role_id + ' OR r.id IN (' + in_values(permission_ids, 'uuid') + ')'),
        'roleUsers': rows('public.sys_user_role', 'r.role_id=' + role_id),
        'actors': rows('public.sys_user', 'r.id IN (' + actor_ids + ') OR r.username IN (' + actor_names + ')'),
        'actorRoles': rows('public.sys_user_role', 'r.user_id IN (' + actor_ids + ')'),
        'actorScopes': rows('public.sys_session_account_scope', 'r.user_id IN (' + actor_ids + ')'),
        'admin': admin_sql,
        'adminRaw': "SELECT jsonb_build_object('user',to_jsonb(u),'roles',(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY role_id),'[]'::jsonb) FROM public.sys_user_role r WHERE user_id=u.id),'grants',(SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY id),'[]'::jsonb) FROM public.sys_user_account_set g WHERE user_id=u.id),'scopes',(SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY session_token),'[]'::jsonb) FROM public.sys_session_account_scope s WHERE user_id=u.id)) FROM public.sys_user u WHERE username='admin'",
        'adminDigest': 'SELECT to_jsonb(q.value) FROM (' + admin_digest + ') q(value)',
        'accountLogs': rows('public.sys_operation_log', 'r.target_id=' + account + ' OR r.account_set_code=' + lit(owned['account']['code'])),
        'publicAuditSummary': "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM public.sys_operation_log r",
    }
    if include_tenant:
        expressions['transaction'] = "SELECT jsonb_build_object('readOnly',current_setting('transaction_read_only'),'isolation',current_setting('transaction_isolation'),'observedAt',clock_timestamp(),'user',current_user)"
        expressions['adminDigestWithoutOwnedGrant'] = 'SELECT to_jsonb(q.value) FROM (' + normalized_digest + ') q(value)'
        meta = extract_sql(owner_source, r'function metadataSql\(schema\) \{\s*return `(.+?)`;\s*\}').replace('${literal(schema)}', lit(SCHEMA))
        expressions['metadata'] = meta
        expressions['tables'] = "SELECT COALESCE(jsonb_agg(tablename ORDER BY tablename),'[]'::jsonb) FROM pg_tables WHERE schemaname=" + lit(SCHEMA)
        expressions['data'] = json_object({table: "SELECT jsonb_build_object('count',count(*),'sha256',encode(public.digest(COALESCE(string_agg(to_jsonb(r)::text,E'\\n' ORDER BY to_jsonb(r)::text),''),'sha256'),'hex')) FROM " + ident(SCHEMA) + '.' + ident(table) + ' r' for table in owned['initial']['tables']})
    expressions['accountReferences'] = json_object({table: rows('public.' + table, 'r.' + column + '=' + account) for table, column in (
        ('sys_user', 'default_account_set_id'), ('sys_session_account_scope', 'account_set_id'),
        ('sys_account_set_backup', 'account_set_id'), ('document_number_sequence', 'account_set_id'),
        ('inv_stock_balance', 'account_set_id'), ('inv_stock_opening', 'account_set_id'), ('inv_stock_txn', 'account_set_id'))})
    scopes = ('public', SCHEMA) if include_tenant else ('public',)
    expressions['roleCodeReferences'] = json_object({scope + '.' + table: rows(ident(scope) + '.' + table, 'r.role_code=' + lit(ROLE_CODE)) for scope in scopes for table in ('sys_list_filter_preset', 'sys_print_template')})
    balance = business['sharedStockBaseline']['balance']
    predicate = 'b.id=' + lit(balance['id']) + '::uuid OR (' + ' AND '.join('b.' + k + '=' + lit(balance[k]) + '::uuid' for k in ('account_set_id', 'product_id', 'warehouse_id')) + ')'
    expressions['balance'] = "SELECT COALESCE(jsonb_agg(to_jsonb(b)||jsonb_build_object('qty_on_hand',b.qty_on_hand::text,'qty_available',b.qty_available::text,'qty_reserved',b.qty_reserved::text,'unit_cost',b.unit_cost::text,'amount',b.amount::text,'version',b.version::text) ORDER BY b.id),'[]'::jsonb) FROM public.inv_stock_balance b WHERE " + predicate
    anchors = business_anchors(child, business)
    all_numbers = sorted({x for values in anchors['numbers'].values() for x in values})
    all_ids = sorted({x for values in anchors['documentIds'].values() for x in values})
    expressions['transactions'] = rows('public.inv_stock_txn', 'r.source_bill_no IN (' + in_values(all_numbers) + ') OR r.source_bill_no LIKE ' + lit(business['fixturePrefix'] + '%') + ' OR r.source_bill_id IN (' + in_values(all_ids, 'uuid') + ')')
    business_rows = {}
    for scope in scopes:
        t = lambda name: ident(scope) + '.' + ident(name)
        seeds = business['fixtureIds']['public' if scope == 'public' else 'replay']
        for table, fields in [('md_customer', ('customerA', 'customerB')), ('md_financial_account', ('bankCny', 'bankUsd'))]:
            business_rows[scope + '.' + table] = rows(t(table), 'r.id IN (' + in_values([seeds[k] for k in fields], 'uuid') + ') OR r.code LIKE ' + lit(business['fixturePrefix'] + '%'))
        # Shared CP-001 / CK-001 are pre-existing; do not classify them as fixtures.
        if scope != 'public':
            business_rows[scope + '.md_product'] = rows(t('md_product'), 'r.id=' + lit(seeds['product']) + '::uuid OR r.code=' + lit(business['codes']['replayProduct']))
        else:
            warehouse = '(SELECT id FROM public.md_warehouse WHERE code=' + lit(business['codes']['isolatedWarehouse']) + ')'
            business_rows['public.md_warehouse'] = rows('public.md_warehouse', 'r.code=' + lit(business['codes']['isolatedWarehouse']))
            for name in ('inv_stock_balance', 'inv_stock_txn'):
                business_rows['public.' + name] = rows('public.' + name, 'r.warehouse_id IN ' + warehouse)
        business_rows[scope + '.ar_receivable'] = rows(t('ar_receivable'), 'r.source_bill_no IN (' + in_values(all_numbers) + ') OR r.bill_no LIKE ' + lit(business['fixturePrefix'] + '%'))
        for table, numbers in anchors['numbers'].items():
            ids = in_values(anchors['documentIds'][table], 'uuid')
            pred = 'r.id IN (' + ids + ') OR r.bill_no IN (' + in_values(numbers) + ') OR r.remark LIKE ' + lit(business['fixturePrefix'] + '%')
            business_rows[scope + '.' + table] = rows(t(table), pred)
            children = [(table + '_line', 'order_id' if table == 'sales_order' else 'bill_id')]
            if table == 'ar_receipt':
                children = [('ar_receipt_fund_line', 'receipt_id'), ('ar_receipt_allocation', 'receipt_id')]
            if table == 'sales_return':
                children += [('sales_return_finance_allocation', 'sales_return_id')]
            for name, key in children:
                business_rows[scope + '.' + name] = rows(t(name), 'r.id IN (' + in_values(anchors['childIds'].get(name, []), 'uuid') + ') OR r.' + key + ' IN (' + ids + ') OR r.' + key + ' IN (SELECT id FROM ' + t(table) + ' r WHERE ' + pred + ')')
        business_rows[scope + '.sys_operation_log'] = rows(t('sys_operation_log'), 'r.operated_by IN (' + actor_ids + ') OR r.actor_username IN (' + actor_names + ') OR r.target_no IN (' + in_values(all_numbers) + ') OR r.target_no LIKE ' + lit(business['fixturePrefix'] + '%') + " OR COALESCE(r.failure_reason,'') LIKE " + lit('%' + business['fixturePrefix'] + '%'))
        business_rows[scope + '.doc_edit_lock'] = rows(t('doc_edit_lock'), 'r.holder_user_id IN (' + actor_ids + ') OR r.holder_username IN (' + actor_names + ') OR r.bill_no IN (' + in_values(all_numbers) + ')')
    expressions['business'] = json_object(business_rows)
    if include_tenant:
        expressions['catalog'] = """SELECT jsonb_build_object(
          'incomingForeignKeys',(SELECT COALESCE(jsonb_agg(to_jsonb(c)||jsonb_build_object('sourceSchema',sn.nspname,'sourceTable',sc.relname,'targetSchema',tn.nspname,'targetTable',tc.relname,'definition',pg_get_constraintdef(c.oid)) ORDER BY c.oid),'[]'::jsonb)
            FROM pg_constraint c JOIN pg_class sc ON sc.oid=c.conrelid JOIN pg_namespace sn ON sn.oid=sc.relnamespace
            JOIN pg_class tc ON tc.oid=c.confrelid JOIN pg_namespace tn ON tn.oid=tc.relnamespace
            WHERE c.contype='f' AND (tn.nspname=SCHEMA_LITERAL OR (tn.nspname='public' AND tc.relname IN ('sys_account_set','sys_user_account_set','sys_role','sys_permission','sys_user')))),
          'relations',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',c.oid,'schema',n.nspname,'name',c.relname,'kind',c.relkind,'owner',c.relowner,'acl',c.relacl,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,'parents',(SELECT COALESCE(jsonb_agg(to_jsonb(i)),'[]'::jsonb) FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),'triggers',(SELECT COALESCE(jsonb_agg(to_jsonb(t)||jsonb_build_object('definition',pg_get_triggerdef(t.oid)) ORDER BY t.oid),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),'rules',(SELECT COALESCE(jsonb_agg(to_jsonb(r)||jsonb_build_object('definition',pg_get_ruledef(r.oid)) ORDER BY r.oid),'[]'::jsonb) FROM pg_rewrite r WHERE r.ev_class=c.oid)) ORDER BY c.oid),'[]'::jsonb)
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=SCHEMA_LITERAL OR (n.nspname='public' AND c.relname IN ('sys_account_set','sys_user_account_set','sys_role','sys_permission','sys_user'))),
          'eventTriggers',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.oid),'[]'::jsonb) FROM pg_event_trigger e))""".replace('SCHEMA_LITERAL', lit(SCHEMA))
    require('${' not in ''.join(expressions.values()), 'UNRESOLVED_SQL_SOURCE')
    return expressions, anchors


def build_sql(sources, child, business, owned, admin_grant):
    expressions, anchors = expression_set(sources, child, business, owned, admin_grant)
    statement = SQL_PREFIX + json_object(expressions) + '; COMMIT;'
    require(len(statement.encode()) < 160 * 1024, 'SQL_BYTE_BOUND')
    return statement, anchors


def admin_invariant(row, grants=None):
    digest = lambda value: None if value is None else sha(str(value).encode())
    grants = row['grants'] if grants is None else grants
    return {'userIdDigest': sha(row['userId'].encode()), 'enabled': row['enabled'] is True,
            'passwordHashDigest': digest(row['passwordHash']), 'failedLoginCount': int(row['failedLoginCount']),
            'lockedUntilDigest': digest(row['lockedUntil']), 'lastLoginAtDigest': digest(row['lastLoginAt']),
            'defaultAccountSetIdDigest': digest(row['defaultAccountSetId']), 'activeSessionTokenDigest': digest(row['activeSessionToken']),
            'activeSessionStartedAtDigest': digest(row['activeSessionStartedAt']), 'lastSessionReplacedAtDigest': digest(row['lastSessionReplacedAt']),
            'sessionGeneration': int(row['sessionGeneration']), 'roleCount': len(row['roles']), 'roleDigest': sha(encoded(row['roles'])),
            'grantCount': len(grants), 'grantDigest': sha(encoded(grants)), 'scopeCount': len(row['scopes']), 'scopeDigest': sha(encoded(row['scopes']))}


def compare(snapshot, runner, business, owned, grant, anchors):
    checks = {}
    check = lambda name, actual, expected: checks.update({name: actual == expected})
    check('databaseIdentity', snapshot['database'], owned['baseline']['database'])
    check('readOnly', snapshot['transaction']['readOnly'], 'on')
    check('repeatableRead', snapshot['transaction']['isolation'], 'repeatable read')
    check('databaseUser', snapshot['transaction']['user'], 'jdy')
    check('accountRows', sorted(snapshot['accounts'], key=lambda x: x['id']), sorted(owned['baseline']['accounts'] + [owned['account']], key=lambda x: x['id']))
    check('namespace', [(str(x['oid']), x['nspname']) for x in snapshot['namespaces']], [(str(SCHEMA_OID), SCHEMA)])
    check('schemaMetadata', snapshot['metadata'], owned['initial']['metadata'])
    check('tableSet', snapshot['tables'], owned['initial']['tables'])
    check('all92TableData', snapshot['data'], owned['initial']['data'])
    check('roleExactCreationFields', snapshot['role'], [{'id': ROLE, 'code': ROLE_CODE, 'name': 'A142 无退货权限角色', 'enabled': True}])
    permissions = snapshot['permissions']
    check('permissionUniqueCreationFields', len(permissions) == 1 and set(permissions[0]) == {'id','role_id','permission_code','enabled'}
          and isinstance(permissions[0]['id'], str) and UUID.fullmatch(permissions[0]['id']) is not None
          and {k:v for k,v in permissions[0].items() if k != 'id'} == {'role_id': ROLE, 'permission_code': 'sales.order.audit', 'enabled': True}, True)
    check('exactSharedAdminGrant', snapshot['grants'], [grant])
    for key in ('actors', 'actorRoles', 'actorScopes', 'roleUsers', 'accountLogs', 'transactions'):
        check(key + 'Empty', snapshot[key], [])
    for key in ('accountReferences', 'roleCodeReferences', 'business'):
        check(key + 'Empty', all(not v for v in snapshot[key].values()), True)
    check('sharedFullBalance', snapshot['balance'], [business['sharedStockBaseline']['balance']])
    require(isinstance(snapshot['admin'], dict), 'ADMIN_IDENTITY_MISSING')
    current = admin_invariant(snapshot['admin'])
    normalized = admin_invariant(snapshot['admin'], [x for x in snapshot['admin']['grants'] if x['grantId'] != grant['id']])
    baseline = runner['preflight']['sharedAdminSessionInvariant']['database']
    check('adminAfterExactGrantProjection', normalized, baseline)
    check('adminWholeRowsAfterExactGrantProjection', snapshot['adminDigestWithoutOwnedGrant'], owned['baseline']['adminDigest'])
    external = [dict(sourceSchema=x['sourceSchema'], sourceTable=x['sourceTable'], targetSchema=x['targetSchema'], targetTable=x['targetTable']) for x in snapshot['catalog']['incomingForeignKeys'] if x['targetSchema'] == SCHEMA and x['sourceSchema'] != SCHEMA]
    check('noExternalOwnedSchemaForeignKeys', external, [])
    # Missing IDs limit the claim; no public business row is a recovery target.
    missing = anchors['missingHeaderIds']
    expected_missing = sorted(set(business['artifacts']['directSources']['public']) - {business['fixturePrefix'] + '-OUT-CAS'})
    check('knownMissingDirectSourceIdsOnly', missing, [{'table':'sales_out','billNo':n} for n in expected_missing])
    return {'checks': checks, 'differences': [k for k,v in checks.items() if not v],
            'adminRawDifferenceFields': [k for k in baseline if current.get(k) != baseline[k]],
            'adminNormalizedDifferenceFields': [k for k in baseline if normalized.get(k) != baseline[k]],
            'businessResidueCounts': {k:len(v) for k,v in snapshot['business'].items() if v},
            'observedGrantCount': len(snapshot['grants']), 'knownActorCount': len(snapshot['actors']),
            'missingHeaderIds': missing, 'catalogReviewedForDeletion': False, 'redisObserved': False,
            'proofLimits': ['Twelve direct-source bill numbers lack captured header UUIDs; fixed numbers/prefixes supplement captured UUIDs. No public business rows may be deleted.',
                            'Role/permission have no row timestamp columns. Role identity and unique permission fields bind the original SQL and before/after creation evidence window; permission UUID is frozen from this observation.',
                            'No Redis operation or API fence call is performed by this observer; actor absence is not a complete current session-release proof.',
                            'Historical session key/member evidence is unavailable; current username-owned primary absence cannot prove all historical orphan keys or members absent.',
                            'Only this fixed incident and selected public facts are observed; this is not a whole-database before snapshot.']}


def main():
    global OUTPUT
    require(len(sys.argv) == 1, 'NO_OPTIONS_SUPPORTED')
    os.umask(0o077)
    provenance, sources, runner, child, business, owned = load_evidence()
    OUTPUT = Path('/tmp') / ('a214-r2-inspection-' + uuid.uuid4().hex)
    OUTPUT.mkdir(mode=0o700)
    private_directory(OUTPUT)
    save('input-provenance.json', {**provenance, 'parentRunId': PARENT, 'childRunId': CHILD,
         'scriptSha256': sha(Path(__file__).read_bytes()), 'readOnly': True})
    runtime = state_files()
    grant = shared_admin_grant(runner, owned)
    statement, anchors = build_sql(sources, child, business, owned, grant)
    sql_proof = save('observation.sql', statement.encode(), raw=True)
    save('anchor-provenance.json', anchors)
    prove_target(runtime, 'before')
    argv = [str(DOCKER), '--host', 'unix://' + str(SOCKET), 'exec', runtime['containers']['postgres']['id'],
            '/usr/bin/psql', '-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1', '-h', '/var/run/postgresql',
            '-p', '5432', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement]
    raw = command(argv, 'postgres-read', timeout=55)
    raw_proof = save('snapshot-raw.json', raw, raw=True)
    snapshot = json.loads(raw)
    snapshot_proof = save('snapshot.json', snapshot)
    prove_target(runtime, 'after')
    require(state_files() == runtime, 'RUNTIME_CHANGED_DURING_OBSERVATION')
    require(load_evidence()[0] == provenance, 'FROZEN_SOURCE_CHANGED')
    comparison = compare(snapshot, runner, business, owned, grant, anchors)
    comparison_proof = save('comparison.json', comparison)
    result = {'ok': not comparison['differences'], 'observationCompleted': True, 'readOnly': True,
              'recoveryExecuted': False, 'redisObserved': False,
              'parentRunId': PARENT, 'childRunId': CHILD, 'observedAt': snapshot['transaction']['observedAt'],
              **comparison, 'privateEvidence': [sql_proof, raw_proof, snapshot_proof, comparison_proof]}
    save('result.json', result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result['ok'] else 2


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        diagnostic = {'ok': False, 'observationCompleted': False, 'readOnly': True,
                      'recoveryExecuted': False, 'redisObserved': False, 'parentRunId': PARENT,
                      'childRunId': CHILD, 'error': 'READ_ONLY_INSPECTION_REFUSED_OR_INCOMPLETE',
                      'privateDirectory': str(OUTPUT) if OUTPUT else None}
        if OUTPUT:
            try:
                save('failure-private.json', {'type': type(error).__name__, 'message': str(error)})
                save('failure-public.json', diagnostic)
            except Exception:
                diagnostic['diagnosticPersistenceFailed'] = True
        print(json.dumps(diagnostic, ensure_ascii=False, indent=2))
        sys.exit(1)

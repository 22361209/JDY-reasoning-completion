#!/usr/bin/env python3
"""One A58 incident: delete its three identity rows; retain both LOGIN audits.

No API, Redis mutation, service restart, schema change, or general user cleanup.
Usage: plan -> rehearse (ROLLBACK) -> commit once -> verify (read only).
All SQL/receipts containing private rows remain in the original private folder.
"""
import argparse
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile

ROOT = Path('/Users/linzhenyue/Projects/JDY 推理补完')
PRIVATE = Path('/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-a214-a58-recovery-k89iacr_')
UID = '52131d55-3935-430c-b304-37fd5f4fa3b5'
USERNAME = 'a58u142257'
SNAPSHOT_SHA = 'd57c93d5777b31dd5be2b8435f84328296d974c920f15ee6ebed8a020d51962a'
DEPENDENCIES_SHA = '2b921365a88cbfd1a969f1602ba10900442be039ad321c9dbf3523358fe490c1'
CONTAINERS = {
    'jdy-erp-postgres': 'fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805',
    'jdy-erp-redis': '27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189',
}
DELETE_TABLES = ['public.sys_user', 'public.sys_user_account_set', 'public.sys_user_role']


def need(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def ident(value):
    return '"' + value.replace('"', '""') + '"'


def write(name, value):
    raw = (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()
    fd = os.open(PRIVATE / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def read(name, digest=None):
    p = PRIVATE / name
    st = p.lstat()
    need(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and st.st_nlink == 1
         and st.st_mode & 0o077 == 0, 'unsafe private input')
    raw = p.read_bytes()
    need(digest is None or sha(raw) == digest, 'immutable input changed')
    return json.loads(raw)


def pg(sql, label):
    # Never print psql errors: a constraint context can include the entire private row.
    result = subprocess.run(['docker', 'exec', '-i', CONTAINERS['jdy-erp-postgres'],
                             'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp'],
                            input=sql, capture_output=True, text=True, timeout=60)
    write(label + '-receipt.json', {'exitCode': result.returncode, 'stdout': result.stdout, 'stderr': result.stderr})
    need(result.returncode == 0, 'SQL did not return a successful receipt; do not retry a commit')
    return [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]


def guard():
    need(Path(__file__).resolve().parent.parent == ROOT and Path.cwd().resolve() == ROOT, 'wrong workspace')
    st = PRIVATE.lstat()
    need(stat.S_ISDIR(st.st_mode) and st.st_uid == os.getuid() and st.st_mode & 0o077 == 0,
         'unsafe private directory')
    need(not (Path(tempfile.gettempdir()) / 'jdy-erp-regression-suite.lock').exists(), 'suite lock exists')
    for name, expected in CONTAINERS.items():
        actual = json.loads(subprocess.check_output(['docker', 'inspect', name], text=True))[0]
        need(actual['Id'] == expected and actual['State']['Running'], 'container identity changed')
    lines = subprocess.check_output(['ps', '-axo', 'pid=,command='], text=True).splitlines()
    need(not any(re.search(r'(?:^|\s|/)node\s+.*scripts/(?:run-regression-tier|a58-user-management-regression)', line)
                 for line in lines), 'regression producer still running')


META = """SELECT jsonb_build_object(
 'tables',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.relname,'oid',c.oid,
   'kind',c.relkind,'rls',c.relrowsecurity,'partition',c.relispartition) ORDER BY n.nspname,c.relname)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE c.relkind IN ('r','p','f') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'),
 'triggers',(SELECT coalesce(jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.oid),'[]'::jsonb)
   FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN
   ('public.sys_user'::regclass,'public.sys_user_account_set'::regclass,'public.sys_user_role'::regclass)),
 'rules',(SELECT count(*) FROM pg_rewrite WHERE ev_class IN
   ('public.sys_user'::regclass,'public.sys_user_account_set'::regclass,'public.sys_user_role'::regclass)),
 'inheritance',(SELECT count(*) FROM pg_inherits WHERE inhrelid IN
   ('public.sys_user'::regclass,'public.sys_user_account_set'::regclass,'public.sys_user_role'::regclass)
   OR inhparent IN ('public.sys_user'::regclass,'public.sys_user_account_set'::regclass,'public.sys_user_role'::regclass)),
 'foreignKeys',(SELECT coalesce(jsonb_agg(jsonb_build_object('from',conrelid::regclass::text,
   'to',confrelid::regclass::text,'definition',pg_get_constraintdef(oid)) ORDER BY oid),'[]'::jsonb)
   FROM pg_constraint WHERE contype='f' AND confrelid IN
   ('public.sys_user'::regclass,'public.sys_user_account_set'::regclass,'public.sys_user_role'::regclass)))"""


def state_sql(tables):
    matches, protected = [], []
    for row in tables:
        name = row['schema'] + '.' + row['table']
        table = ident(row['schema']) + '.' + ident(row['table'])
        where = f"strpos(to_jsonb(t)::text,{literal(UID)})>0 OR strpos(to_jsonb(t)::text,{literal(USERNAME)})>0"
        matches.append(f"SELECT {literal(name)} k, coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) v FROM {table} t WHERE {where}")
        exclusion = ''
        if name in DELETE_TABLES:
            key = 'id' if name == 'public.sys_user' else 'user_id'
            exclusion = f" WHERE {key}<>{literal(UID)}::uuid"
        protected.append(f"SELECT {literal(name)} k, encode(public.digest(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb)::text,'sha256'),'hex') v FROM {table} t{exclusion}")
    return "SELECT jsonb_build_object('matches',(SELECT jsonb_object_agg(k,v) FROM (" + ' UNION ALL '.join(matches) + ") s WHERE v<>'[]'::jsonb),'protected',(SELECT jsonb_object_agg(k,v) FROM (" + ' UNION ALL '.join(protected) + ') s))'


def assertion(query, expected, label):
    return f"DO $check$ BEGIN IF ({query}) IS DISTINCT FROM {literal(json.dumps(expected))}::jsonb THEN RAISE EXCEPTION '{label}'; END IF; END $check$;\n"


def redis_absent(label, user_exists=True):
    if user_exists:
        js = "import {captureUserSessionInvariant as capture} from './scripts/helpers/regression-auth.mjs'; console.log(JSON.stringify(capture('a58u142257')));"
        env = dict(os.environ, JDY_POSTGRES_CONTAINER=CONTAINERS['jdy-erp-postgres'],
                   JDY_POSTGRES_USER='jdy', JDY_POSTGRES_DATABASE='jdy_erp',
                   JDY_REDIS_CONTAINER='jdy-erp-redis', JDY_REDIS_DB='0')
        result = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', js], cwd=ROOT, env=env, text=True))
        write(label + '-session.json', result)
        need(result['redis']['target'] == {'container': 'jdy-erp-redis', 'database': 0}, 'unexpected Redis target')
        need(result['database']['activeSessionTokenDigest'] is None and result['database']['scopeCount'] == 0,
             'database session exists')
        need(all(not result['redis'][k] for k in ['primarySessions', 'relatedKeys', 'expirationMembers']), 'owned Redis session exists')
    else:
        # Same exact owner serializations as regression-auth; inspect only, never delete keys.
        cmd = ['docker', 'exec', CONTAINERS['jdy-erp-redis'], 'redis-cli', '-n', '0', '--raw']
        keys = subprocess.check_output(cmd + ['--scan', '--pattern', '*:sessions:*'], text=True).splitlines()
        raw = USERNAME.encode()
        owners = [raw, json.dumps(USERNAME).encode(), b'\xac\xed\x00\x05\x74' + len(raw).to_bytes(2, 'big') + raw]
        owned = 0
        for key in keys:
            if not re.match(r'^.*:sessions:[^:]+$', key):
                continue
            value = subprocess.check_output(cmd + ['HGET', key, 'sessionAttr:jdy.username']).removesuffix(b'\n').removesuffix(b'\r')
            owned += value in owners
        write(label + '-session.json', {'ownedPrimarySessions': owned, 'historicalOrphanProofAvailable': False})
        need(owned == 0, 'Redis ownership appeared after deletion')


def main():
    action = argparse.ArgumentParser()
    action.add_argument('action', choices=['plan', 'rehearse', 'commit', 'verify'])
    mode = action.parse_args().action
    guard()
    lock_fd = os.open(ROOT / 'verification/a207/isolated-runtime.lock', os.O_RDWR | os.O_NOFOLLOW)
    with os.fdopen(lock_fd, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        original = read('snapshot.json', SNAPSHOT_SHA)
        deps = read('dependencies.json', DEPENDENCIES_SHA)
        u = original['state']['user']
        need(u['id'] == UID and u['username'] == USERNAME and u['display_name'] == 'A58 回归员工'
             and original['childStart'] <= u['created_at'] <= original['childFinish'], 'ownership mismatch')
        expected = {'public.sys_user': [u], 'public.sys_user_role': original['state']['roles'],
                    'public.sys_user_account_set': original['state']['grants'], 'public.sys_operation_log': original['state']['logs']}
        # Match arrays use canonical DB row order, while the old capture sorted by primary key.
        for key in expected:
            need(sorted(expected[key], key=lambda x: json.dumps(x, sort_keys=True)) ==
                 sorted(deps['matches'].get(key, []), key=lambda x: json.dumps(x, sort_keys=True)), 'old captured rows differ')
        need(set(expected) == set(deps['matches']) and not original['state']['scopes'], 'unknown reference')
        need(len(original['state']['roles']) == len(original['state']['grants']) == 1
             and len(original['state']['logs']) == 2, 'unexpected deletion or audit cardinality')
        expected = deps['matches']
        tables = deps['tables']
        query = state_sql(tables)
        read_prefix = "BEGIN READ ONLY; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='3s'; "
        if mode == 'plan':
            original_digests = f"""SELECT jsonb_build_object(
             'otherUsersDigest',(SELECT encode(public.digest(coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_user t WHERE id<>{literal(UID)}::uuid),
             'accountRegistryDigest',(SELECT encode(public.digest(coalesce(jsonb_agg(to_jsonb(t) ORDER BY id),'[]'::jsonb)::text,'sha256'),'hex') FROM public.sys_account_set t))"""
            meta, state, previous = pg(read_prefix + META + ';' + query + ';' + original_digests + ';COMMIT;', 'plan')
            need(previous == {k: original['state'][k] for k in ['otherUsersDigest', 'accountRegistryDigest']},
                 'original protected user or registry digest drifted')
            need(meta['tables'] == tables and all(x['kind'] == 'r' and not x['rls'] and not x['partition'] for x in tables), 'table topology unsupported')
            need(meta['rules'] == meta['inheritance'] == 0 and all('BEFORE INSERT OR UPDATE OF password_hash' in t for t in meta['triggers']), 'delete side effects unsupported')
            need(state['matches'] == expected, 'old identity or dependency changed')
            redis_absent('plan')
            write('plan.json', {'meta': meta, 'before': state, 'sourceSha256': sha(Path(__file__).read_bytes())})
        else:
            plan = read('plan.json')
            need(plan['sourceSha256'] == sha(Path(__file__).read_bytes()), 'reviewed source changed')
            after = dict(plan['before'], matches={'public.sys_operation_log': expected['public.sys_operation_log']})
            if mode == 'verify':
                observed = pg(read_prefix + META + ';' + query + ';COMMIT;', 'verify')
                need(observed == [plan['meta'], after], 'committed state differs from exact expectation')
                redis_absent('verify', False)
            else:
                if mode == 'commit':
                    need(read('rehearse-result.json')['ok'], 'rollback rehearsal required')
                redis_absent(mode)
                statements = ["BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='3s';"]
                for row in tables:
                    name = row['schema'] + '.' + row['table']
                    level = 'ACCESS EXCLUSIVE' if name in DELETE_TABLES else 'SHARE'
                    statements.append(f"LOCK TABLE {ident(row['schema'])}.{ident(row['table'])} IN {level} MODE;")
                statements += [assertion(META, plan['meta'], 'metadata drift'), assertion(query, plan['before'], 'state drift')]
                for name, key in [('sys_user_account_set', 'user_id'), ('sys_user_role', 'user_id'), ('sys_user', 'id')]:
                    statements.append(f"DO $delete$ DECLARE n integer; BEGIN DELETE FROM public.{name} WHERE {key}={literal(UID)}::uuid; GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'delete row count'; END IF; END $delete$;")
                statements += [assertion(query, after, 'protected state changed'), 'COMMIT;' if mode == 'commit' else 'ROLLBACK;', "SELECT jsonb_build_object('terminal'," + literal(mode) + ");"]
                # Exclusive, durable intent is the one-shot execution claim, including unknown outcomes.
                write(mode + '-intent.json', {'action': mode, 'sql': '\n'.join(statements), 'snapshotSha256': SNAPSHOT_SHA,
                                             'time': datetime.datetime.now(datetime.timezone.utc).isoformat()})
                receipt = pg('\n'.join(statements), mode)
                need(receipt == [{'terminal': mode}], 'terminal receipt missing; no retry')
                observed = pg(read_prefix + query + ';COMMIT;', mode + '-readback')[0]
                need(observed == (after if mode == 'commit' else plan['before']), 'readback mismatch')
            write(mode + '-result.json', {'ok': True, 'mode': mode, 'auditRowsRetained': 2,
                                         'protectedTables': len(tables), 'historyOrphanProofAvailable': False})
        print(json.dumps({'ok': True, 'mode': mode, 'protectedTables': len(tables), 'auditRowsRetained': 2}))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        # No SQL, private rows, or subprocess outputs may be emitted on failure.
        print(json.dumps({'ok': False, 'errorType': type(exc).__name__,
                          'reason': str(exc) if type(exc) is RuntimeError else 'private diagnostic required',
                          'message': 'Recovery stopped; inspect private receipt. Never repeat commit after an uncertain outcome.'}))
        raise SystemExit(1)

"""Run with Java 21, Maven wrapper cache, Python 3.10+, local Docker and postgres:16."""
import difflib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
OPS = ROOT / 'scripts/dbpt'
DB = ROOT / 'backend/src/main/resources/db'
PLATFORM = set("""sys_user sys_role sys_user_role sys_permission sys_permission_catalog
sys_password_reset_request sys_setting sys_notification_outbox sys_account_set
sys_user_account_set sys_account_set_backup sys_session_account_scope""".split())
RETIRED = set("""ar_receivable ar_receipt ar_receipt_fund_line ar_receipt_allocation
ap_payable ap_payment ap_payment_fund_line ap_payment_allocation sales_return_finance_allocation
outsourcing_surface_process sys_tenant_managed_table sys_outbox_event""".split())
MAINT = 'erp_maintenance'
ADMIN = 'postgres'
KEYS = {ADMIN: secrets.token_hex(32), MAINT: secrets.token_hex(32)}
HISTORY = 'flyway_schema_history'


def run(*args, sql='', denied=None, **env):
    result = subprocess.run(args, input=sql, text=True, capture_output=True,
                            env={**os.environ, **env})
    if denied:
        if result.returncode == 0 or denied not in result.stderr:
            raise RuntimeError(f'Expected {denied}: {result.stderr}')
    elif result.returncode:
        raise RuntimeError(result.stderr[-1600:] or result.stdout[-1000:])
    return result.stdout.strip()


def query(db, sql, user=ADMIN, denied=None, **env):
    return run('docker', 'exec', '-i', '-e', 'PGPASSWORD',
               *[arg for key in env for arg in ('-e', key)], cid,
               'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1',
               '-U', user, db, sql=sql, denied=denied, PGPASSWORD=KEYS[user], **env)


def tables(db):
    return set(query(db, "SELECT tablename FROM pg_tables WHERE schemaname='public'").split()) - {HISTORY}


def oracle(kind):
    """Only the enumerated removals and explicit delta SQL may differ from legacy."""
    db = 'expected_' + kind
    query(ADMIN, f'CREATE DATABASE {db} TEMPLATE legacy_ref; REVOKE ALL ON DATABASE {db} FROM PUBLIC;')
    old = tables(db)
    assert PLATFORM | RETIRED <= old and len(old) == 111
    business = old - PLATFORM - RETIRED
    drop = RETIRED | (business if kind == 'platform' else PLATFORM)
    functions = ('fill_product_material_snapshot_attrs(), reject_vendor_pool_mutation()'
                 if kind == 'platform' else 'jdy_require_secure_user_password()')
    # No CASCADE. An unexpected dependency across the boundary must fail.
    query(db, (OPS / f'{kind}-delta.sql').read_text() + f"""
        DROP TABLE {','.join(sorted(drop))};
        DROP FUNCTION {functions}, jdy_sync_tenant_schema(text,boolean),
            jdy_sync_tenant_schema_v98(text,boolean);
    """)
    return db


def compare(expected, actual):
    diff = list(difflib.unified_diff(sorted(expected), sorted(actual), n=0))
    if diff:
        raise RuntimeError('\n'.join(diff[:16]))


def seeds(db):
    # Compare every row, resolving generated UUID references by stable master codes.
    rows = query(db, ' UNION ALL '.join(
        f"SELECT json_build_array('{t}',row_to_json(s)) FROM {t} s" for t in sorted(tables(db))))
    records = list(map(json.loads, rows.splitlines()))
    refs = {r['id']: [t, r['code']] for t, r in records if 'code' in r and 'id' in r}
    for table, row in records:
        if table.startswith('md_') or table in {
            'sys_role', 'sys_permission', 'sys_list_filter_preset', 'sys_print_template',
            'inv_safety_stock_setting', 'inv_stock_balance', 'document_number_sequence'
        }:
            assert row.pop('id')
        for key, value in row.items():
            if key in ('created_at', 'updated_at') and value:
                row[key] = '<migration time>'
            elif isinstance(value, str) and value in refs:
                row[key] = refs[value]
        yield json.dumps([table, row], sort_keys=True, ensure_ascii=False)
    yield from query(db, "SELECT sequencename,last_value FROM pg_sequences WHERE schemaname='public'").splitlines()


def check(kind, db):
    ref = oracle(kind)
    assert len(tables(db)) == (15 if kind == 'platform' else 88)
    assert not tables(db) & RETIRED
    catalog = (OPS / 'catalog.sql').read_text()
    actual = query(db, catalog)
    assert not re.search(r'jdy_sync_tenant_schema|jdy_v102_migrate_settlement_schema', actual)
    assert ('trg_sys_user_secure_password' in actual) == (kind == 'platform')
    assert ('jdy_require_secure_user_password' in actual) == (kind == 'platform')
    compare(query(ref, catalog).splitlines(), actual.splitlines())
    compare(seeds(ref), seeds(db))
    print(kind, 'catalog and seeds OK', len(actual.splitlines()), 'objects')


def ops(action, db, user=MAINT, secret=''):
    sql = (OPS / f'{action}.sql').read_text().replace(
        r'\ir identity.sql', (OPS / 'identity.sql').read_text())
    return query(db if action == 'grant' else ADMIN, f'\\set db {db}\n' + sql,
                 user, DBPT_SECRET=secret)


def migrate(db, user, location):
    result = run('java', '-cp', classpath, OPS / 'DbptFlyway.java', db,
                 user, location, PGPASSWORD=KEYS[user])
    print(result.splitlines()[-1])


def provision(db):
    platform = db == 'erp_platform'
    role = 'erp_platform_runtime' if platform else db + '_rt'
    KEYS[role] = secrets.token_hex(32)
    ops('create', db, secret=KEYS[role])
    assert query(db, f"""
        SELECT admin_option AND NOT inherit_option AND NOT set_option
        FROM pg_auth_members WHERE member='erp_maintenance'::regrole AND roleid='{role}'::regrole;
        SELECT nspowner::regrole FROM pg_namespace WHERE nspname='public';
        SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit) AND rolcanlogin
        FROM pg_roles WHERE rolname='{role}';
    """, MAINT) == 't\npg_database_owner\nt'
    migrate(db, MAINT, ('platform' if platform else 'tenant') + '/migration')
    ops('grant', db)
    return role


def smoke(db, role):
    query(db, 'CREATE TABLE future(id int); CREATE SEQUENCE future_seq;', MAINT)
    query(db, """INSERT INTO future VALUES(nextval('future_seq'));
        UPDATE future SET id=2; SELECT * FROM future; DELETE FROM future;""", role)
    if db == 'erp_platform':
        query(db, 'BEGIN; UPDATE sys_role SET enabled=false; ROLLBACK;', role)
        query(db, (ROOT / 'scripts/check-default-accounts.sql').read_text(), role)
    else:
        query(db, """BEGIN; UPDATE document_number_sequence SET last_number=1;
            SELECT nextval('md_product_system_no_seq'); ROLLBACK;""", role)
    for sql, reason in [('CREATE TABLE forbidden(i int)', 'permission denied'),
                        ('CREATE TEMP TABLE forbidden(i int)', 'permission denied'),
                        ('DROP TABLE future', 'must be owner'),
                        ('DELETE FROM flyway_schema_history', 'permission denied')]:
        query(db, sql, role, reason)
    query(db, 'DROP TABLE future; DROP SEQUENCE future_seq;', MAINT)


def platform_guards(db, role, name):
    # A transaction per negative test so the protected identity never persists.
    setup = f"""BEGIN;
        INSERT INTO sys_account_set(code,name,database_name,database_id,attachment_prefix,redis_key_prefix)
        VALUES ('probe','probe','{name}',gen_random_uuid(),'probe','probe');
    """
    query(db, setup + 'DELETE FROM sys_account_set;', role, 'Database identity must be retained')
    query(db, setup + 'UPDATE sys_account_set SET database_id=gen_random_uuid();',
          role, 'Database identity must be retained')
    job = """INSERT INTO sys_account_set_job(account_set_id,request_id,job_type,phase)
             SELECT id,gen_random_uuid()::text,'BACKUP','START' FROM sys_account_set;"""
    query(db, setup + job + job, role, 'uq_active_job')
    query(db, setup + job + "UPDATE sys_account_set_job SET status='SUCCEEDED';" +
          job + 'ROLLBACK;', role)


def verify():
    ops('bootstrap', ADMIN, ADMIN, KEYS[MAINT])
    assert query(ADMIN, """SELECT NOT rolsuper AND rolcreatedb AND rolcreaterole
        FROM pg_roles WHERE rolname=current_user""", MAINT) == 't'
    query(ADMIN, 'CREATE DATABASE legacy_ref; REVOKE ALL ON DATABASE legacy_ref FROM PUBLIC;')
    migrate('legacy_ref', ADMIN, 'migration')
    assert query('legacy_ref', """SELECT count(*),max(version::int),bool_and(success),
        bool_or(version='124' AND type='JDBC') FROM flyway_schema_history""") == '131|133|t|t'
    platform = 'erp_platform'
    a, b, temp = ['erp_t_' + c * 32 for c in 'abc']
    roles = {db: provision(db) for db in (platform, a, b, temp)}
    check('platform', platform)
    check('tenant', a)
    platform_guards(platform, roles[platform], a)
    for db, role in roles.items():
        run('docker', 'exec', '-e', 'PGPASSWORD', cid, 'psql', '-Xw', '-h', '127.0.0.1',
            '-U', role, db, '-c', 'SELECT 1', denied='password authentication failed',
            PGPASSWORD=secrets.token_hex(32))
        smoke(db, role)
        for other in roles.keys() - {db}:
            query(other, 'SELECT 1', role, 'permission denied for database')
    ops('drop', temp)
    assert not query(ADMIN, f"""SELECT datname FROM pg_database WHERE datname='{temp}'
        UNION ALL SELECT rolname FROM pg_roles WHERE rolname='{roles[temp]}'""")
    print('PG16 maintenance, runtime isolation, future grants and teardown OK')


if __name__ == '__main__':
    import shutil
    import tempfile

    if not __debug__:
        raise RuntimeError('Assertions must be enabled')
    os.chdir(ROOT)
    parent = ROOT / 'verification/runs/dbpt'
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as directory:
        work = Path(directory)
        print('Private build and disposable postgres:16 owned by this run', work, flush=True)
        shutil.copytree('backend/src/main', work / 'src/main')
        shutil.copy('backend/pom.xml', work)
        os.chdir(work)
        run(ROOT / 'backend/mvnw', '-o', '-f', work / 'pom.xml', 'compile',
            'dependency:build-classpath', f'-Dmdep.outputFile={work}/cp')
        classpath = str(work / 'target/classes') + os.pathsep + (work / 'cp').read_text()
        cid = run('docker', 'create', '--name', 'erp-dbpt-s1-pg', '--tmpfs',
                  '/var/lib/postgresql/data', '-p', '127.0.0.1:55439:5432',
                  '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256',
                  'postgres:16', POSTGRES_PASSWORD=KEYS[ADMIN])
        try:
            print('Temporary container', cid, flush=True)
            signal.signal(signal.SIGTERM, lambda *_: exit(1))
            run('docker', 'start', cid)
            for _ in range(60):
                try:
                    assert query(ADMIN, 'SHOW server_version_num').startswith('16')
                    break
                except RuntimeError:
                    time.sleep(.5)
            else:
                raise RuntimeError('PG16 unavailable')
            verify()
        finally:
            os.chdir(ROOT)
            run('docker', 'rm', '-fv', cid)
            assert not run('docker', 'ps', '-aq', '--filter', 'id=' + cid)
            print('Removed', cid)

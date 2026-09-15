#!/usr/bin/env python3
"""Private, portable PostgreSQL 16 ERP backup sets. See docs/guides/backup-restore.md."""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import stat
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
FORMAT = 'jdy-erp-database-v1'


class BackupError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise BackupError(message)


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def identifier(value):
    require(isinstance(value, str) and '\x00' not in value, 'Invalid SQL identifier')
    return '"' + value.replace('"', '""') + '"'


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def application_fingerprint():
    digest = hashlib.sha256()
    for directory in ('backend/src/main', 'frontend/src'):
        for path in sorted((ROOT / directory).rglob('*')):
            if path.is_file():
                digest.update(str(path.relative_to(ROOT)).encode() + b'\0' + path.read_bytes() + b'\0')
    return digest.hexdigest()


def write_private(path, data):
    with path.open('xb') as output:
        os.chmod(path, 0o600)
        output.write(data)
        output.flush()
        os.fsync(output.fileno())


def private_directory(path):
    require(path.is_absolute(), 'Use an absolute backup directory')
    require(not path.is_symlink() and path.is_dir(), 'Backup directory must be a real directory')
    for ancestor in (path, *path.parents):
        require(not ancestor.is_symlink(), 'Symlink directory is not allowed')
    require(path.stat().st_uid == os.getuid() and stat.S_IMODE(path.stat().st_mode) & 0o077 == 0,
            'Backup directory must be owned by this user with mode 0700')


class Postgres:
    def __init__(self, container, database, user):
        for value in (container, database, user):
            require(bool(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}', value)), 'Invalid database connection name')
        self.container, self.database, self.user = container, database, user

    def command(self, program, *args):
        return ['docker', 'exec', '-i', self.container, program, '-U', self.user, '-d', self.database, *args]

    def run(self, program, *args, stdin=None, stdout=subprocess.PIPE):
        result = subprocess.run(self.command(program, *args), input=stdin, stdout=stdout,
                                stderr=subprocess.PIPE, timeout=3600)
        # Never echo PostgreSQL errors: they can contain SQL values or restored secrets.
        require(result.returncode == 0, f'{program} failed (exit {result.returncode}); target is not accepted')
        return result.stdout

    def sql(self, statement):
        return self.run('psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', stdin=statement.encode()).decode().strip()

    def other(self, database):
        return Postgres(self.container, database, self.user)

    def identity(self):
        return json.loads(self.sql("SELECT json_build_object('systemIdentifier',system_identifier::text,"
                                   "'serverVersion',current_setting('server_version_num')::integer,"
                                   "'database',current_database()) FROM pg_control_system();"))

    @contextmanager
    def snapshot(self):
        process = subprocess.Popen(self.command('psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'),
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   text=True, bufsize=1)
        def query(statement):
            process.stdin.write(statement + '\n')
            process.stdin.flush()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                require(bool(selector.select(timeout=600)), 'Snapshot query timed out')
            line = process.stdout.readline()
            require(bool(line), 'Snapshot query failed; no complete backup produced')
            return line.strip()
        try:
            token = query("SET timezone='UTC'; SET datestyle='ISO, YMD'; SET extra_float_digits=3; BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();")
            require(bool(re.fullmatch('[0-9A-Fa-f-]+', token)), 'Invalid PostgreSQL snapshot')
            yield token, query
        finally:
            try:
                process.stdin.write('ROLLBACK;\n\\q\n')
                process.stdin.flush()
                process.wait(timeout=10)
            except (BrokenPipeError, subprocess.TimeoutExpired):
                process.kill()
                process.wait()
            process.stdin.close()
            process.stdout.close()


def check_migrations(migrations):
    expected = set()
    for directory, suffix in [('backend/src/main/resources/db/migration', '.sql'),
                              ('backend/src/main/java/db/migration', '.java')]:
        for path in (ROOT / directory).glob('V*' + suffix):
            match = re.fullmatch(r'V([0-9]+(?:_[0-9]+)*)__.+', path.stem)
            require(bool(match), 'Unsupported migration filename')
            script = path.name if suffix == '.sql' else 'db.migration.' + path.stem
            expected.add((match[1].replace('_', '.'), script))
    actual = {(row['version'], row['script']) for row in migrations if row['success']}
    require(actual == expected and len(actual) == len(migrations), 'Database migration versions do not match this application')


def inventory(query):
    accounts = json.loads(query("SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'schema',schema_name,'database',database_name) "
                                "ORDER BY code),'[]') FROM public.sys_account_set;"))
    migrations = json.loads(query("SELECT coalesce(jsonb_agg(jsonb_build_object('version',version,'script',script,"
                                  "'checksum',checksum,'success',success) ORDER BY installed_rank),'[]') "
                                  "FROM public.flyway_schema_history;"))
    require(migrations and all(row['success'] for row in migrations), 'Unsuccessful or missing database migrations')
    check_migrations(migrations)
    tables = json.loads(query("SELECT coalesce(jsonb_agg(jsonb_build_object('schema',schemaname,'table',tablename) "
                             "ORDER BY schemaname,tablename),'[]') FROM pg_tables "
                             "WHERE schemaname NOT IN ('pg_catalog','information_schema') "
                             "AND schemaname NOT LIKE 'pg_toast%';"))
    for table in tables:
        relation = identifier(table['schema']) + '.' + identifier(table['table'])
        summary = json.loads(query("SELECT json_build_object('rows',count(*),'dataDigest',"
                                   "md5(coalesce(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),''))) "
                                   f'FROM {relation} t;'))
        table.update(summary)
    return {'accountSets': accounts, 'migrations': migrations, 'tables': tables}


def attachment_rows(query, catalog):
    # All md_product tables, including retained local backup schemas, belong to the dump.
    for table in catalog['tables']:
        if table['table'] != 'md_product':
            continue
        relation = identifier(table['schema']) + '.md_product'
        records = json.loads(query("SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'drawing',drawing_file_data,"
                                  "'images',image_file_data,'drawingNames',drawing_file_name,'imageNames',image_file_names) "
                                  f"ORDER BY id),'[]') FROM {relation} WHERE coalesce(drawing_file_data,'')<>'' "
                                  "OR coalesce(image_file_data,'')<>'' OR coalesce(drawing_file_name,'')<>'' "
                                  "OR coalesce(image_file_names,'')<>'';"))
        for row in records:
            for field, names_key in [('drawing', 'drawingNames'), ('images', 'imageNames')]:
                raw = row[field]
                if not raw:
                    require(not row[names_key], 'Attachment filename exists without stored contents')
                    continue
                try:
                    items = json.loads(raw)
                    require(isinstance(items, list), 'Invalid stored attachment list')
                    require('; '.join(item['name'] for item in items) == (row[names_key] or ''),
                            'Attachment names differ from stored file metadata')
                    for index, item in enumerate(items):
                        header, content = item['data'].split(',', 1)
                        require(header.startswith('data:') and header.endswith(';base64'), 'Invalid attachment Data URL')
                        data = base64.b64decode(content, validate=True)
                        require(type(item['size']) is int and len(data) == item['size'], 'Attachment length mismatch')
                        yield {'schema': table['schema'], 'productId': row['id'], 'field': field, 'index': index,
                               'name': item['name'], 'type': item['type'], 'size': len(data), 'sha256': sha(data)}, data
                except (ValueError, TypeError, KeyError) as error:
                    raise BackupError('Invalid stored attachment; repair the source before backup') from error


def backup(pg, destination):
    start = time.monotonic()
    private_directory(destination)
    identity = pg.identity()
    fingerprint = application_fingerprint()
    require(identity['serverVersion'] // 10000 == 16, 'Only PostgreSQL 16 is supported')
    name = 'jdy-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + uuid.uuid4().hex
    staging = destination / ('.partial-' + name)
    staging.mkdir(mode=0o700)
    try:
        (staging / 'attachments').mkdir(mode=0o700)
        with pg.snapshot() as (token, query):
            snapshot_time = query("SELECT clock_timestamp()::text;")
            catalog = inventory(query)
            require(all(not account['database'] or account['database'] == pg.database for account in catalog['accountSets']),
                    'Backup does not support account sets routed to other databases')
            attachments = []
            for item, data in attachment_rows(query, catalog):
                filename = 'attachments/' + item['sha256']
                if not (staging / filename).exists():
                    write_private(staging / filename, data)
                attachments.append(item)
            dump = staging / 'database.dump'
            with dump.open('xb') as output:
                os.chmod(dump, 0o600)
                pg.run('pg_dump', '--format=custom', '--no-owner', '--no-acl', '--snapshot=' + token,
                       '--lock-wait-timeout=30000', stdout=output)
                output.flush()
                os.fsync(output.fileno())
        write_private(staging / 'attachments.json', canonical(attachments))
        manifest = {'format': FORMAT, 'source': identity, 'snapshotAt': snapshot_time,
                    'applicationFingerprint': fingerprint, 'inventory': catalog,
                    'scope': 'entire ERP database; embedded attachments; platform identities and grants; no Redis or cluster roles',
                    'backupSeconds': round(time.monotonic() - start, 3), 'files': {}}
        for path in sorted(staging.rglob('*')):
            if path.is_file():
                manifest['files'][str(path.relative_to(staging))] = {'size': path.stat().st_size, 'sha256': file_sha(path)}
        require(application_fingerprint() == fingerprint, 'Application files changed during backup')
        write_private(staging / 'manifest.json', canonical(manifest))
        # Completion record is last. SHA256 detects corruption, not a hostile replacement of the whole set.
        write_private(staging / 'COMPLETE', (file_sha(staging / 'manifest.json') + '\n').encode())
        os.rename(staging, destination / name)
        return {'ok': True, 'directory': str(destination / name), 'backupSeconds': manifest['backupSeconds'],
                'tables': len(catalog['tables']), 'attachments': len(attachments), 'snapshotAt': snapshot_time}
    except BaseException:
        shutil.rmtree(staging)
        raise


def verify(directory):
    private_directory(directory)
    actual = set()
    for path in directory.rglob('*'):
        metadata = path.lstat()
        require(not stat.S_ISLNK(metadata.st_mode), 'Symlink in backup set')
        require(metadata.st_uid == os.getuid() and stat.S_IMODE(metadata.st_mode) & 0o077 == 0,
                'Backup files must be private and owned by this user')
        if path.is_file():
            require(metadata.st_nlink == 1, 'Hard-linked backup file')
            actual.add(str(path.relative_to(directory)))
        else:
            require(path.is_dir(), 'Special file in backup set')
    require({'manifest.json', 'COMPLETE', 'database.dump', 'attachments.json'} <= actual, 'Incomplete backup set')
    require((directory / 'COMPLETE').read_text().strip() == file_sha(directory / 'manifest.json'), 'Manifest checksum mismatch')
    manifest = json.loads((directory / 'manifest.json').read_bytes())
    require(manifest.get('format') == FORMAT, 'Unsupported backup format')
    require(manifest.get('applicationFingerprint') == application_fingerprint(), 'Incompatible application version')
    require(manifest['source']['serverVersion'] // 10000 == 16, 'Incompatible PostgreSQL version')
    check_migrations(manifest['inventory']['migrations'])
    require(set(manifest['files']) == actual - {'manifest.json', 'COMPLETE'}, 'Missing or unexpected backup files')
    for name, item in manifest['files'].items():
        require(name in ('database.dump', 'attachments.json') or re.fullmatch('attachments/[0-9a-f]{64}', name),
                'Invalid archive file path')
        path = directory / name
        require(path.stat().st_size == item['size'] and file_sha(path) == item['sha256'], 'Backup file checksum mismatch')
    attachments = json.loads((directory / 'attachments.json').read_bytes())
    for item in attachments:
        require(bool(re.fullmatch('[0-9a-f]{64}', item['sha256'])), 'Invalid attachment digest')
        require(manifest['files'].get('attachments/' + item['sha256']) == {'size': item['size'], 'sha256': item['sha256']},
                'Attachment content missing from backup')
    return manifest


def restore(pg, directory, database):
    start = time.monotonic()
    manifest = verify(directory)  # All input validation precedes any database mutation.
    require(database == manifest['source']['database'], 'Restore must preserve the source database name for account routing')
    pg.other(database)  # Validate the requested name before interpolating anything.
    identity = pg.identity()
    require(identity['serverVersion'] // 10000 == 16, 'Only PostgreSQL 16 is supported')
    require(identity['systemIdentifier'] != manifest['source']['systemIdentifier'], 'Restore requires a different PostgreSQL instance')
    require(pg.sql('SELECT count(*) FROM pg_database WHERE datname=' + literal(database) + ';') == '0', 'Target database already exists')
    staging = 'jdy_restore_' + uuid.uuid4().hex
    created = False
    try:
        pg.sql('CREATE DATABASE ' + identifier(staging) + ' TEMPLATE template0;')
        created = True
        pg.sql('REVOKE CONNECT ON DATABASE ' + identifier(staging) + ' FROM PUBLIC;')
        target = pg.other(staging)
        with (directory / 'database.dump').open('rb') as source:
            result = subprocess.run(target.command('pg_restore', '--single-transaction', '--exit-on-error', '--no-owner', '--no-acl'),
                                    stdin=source, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=3600)
        require(result.returncode == 0, 'Restore failed; temporary database will be removed')
        with target.snapshot() as (_, query):
            actual = inventory(query)
            require(actual == manifest['inventory'], 'Restored table contents, account sets or migrations differ')
            attachments = [item for item, _ in attachment_rows(query, actual)]
            require(attachments == json.loads((directory / 'attachments.json').read_bytes()), 'Restored attachments differ')
        # Rename is atomic and refuses a concurrently-created target. No --clean/overwrite path exists.
        pg.sql('ALTER DATABASE ' + identifier(staging) + ' RENAME TO ' + identifier(database) + ';')
        created = False
        return {'ok': True, 'database': database, 'restoreSeconds': round(time.monotonic() - start, 3),
                'tables': len(actual['tables']), 'attachments': len(attachments), 'snapshotAt': manifest['snapshotAt']}
    finally:
        if created:
            # Only this invocation's unpredictable name is eligible; existing databases are never dropped.
            pg.sql('DROP DATABASE ' + identifier(staging) + ' WITH (FORCE);')


def backup_destination(pg, explicit_directory):
    if explicit_directory is not None:
        return explicit_directory
    # The UI and CLI share one platform setting in the explicitly selected source DB.
    value = pg.sql("SELECT setting_value FROM public.sys_setting WHERE setting_key='backup.default_directory';")
    require(bool(value), 'No default backup directory configured; set it in account-set settings or pass --directory')
    return Path(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['backup', 'verify', 'restore'])
    parser.add_argument('--directory', type=Path, help='Backup destination (overrides configured default); required completed set for verify/restore')
    parser.add_argument('--container', help='Explicit PostgreSQL 16 Docker container; no implicit production default')
    parser.add_argument('--database', help='Source DB for backup; maintenance DB for restore')
    parser.add_argument('--user', help='PostgreSQL operator account (Docker-local connection)')
    parser.add_argument('--target-database', help='New database on a different instance (restore only)')
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.action != 'backup':
            require(args.directory is not None, 'Explicit completed backup directory required for verify/restore')
        if args.action == 'verify':
            manifest = verify(args.directory)
            result = {'ok': True, 'format': manifest['format'], 'snapshotAt': manifest['snapshotAt']}
        else:
            require(all([args.container, args.database, args.user]), 'Explicit container, database and user required')
            pg = Postgres(args.container, args.database, args.user)
            if args.action == 'backup':
                result = backup(pg, backup_destination(pg, args.directory))
            else:
                require(bool(args.target_database), 'Explicit new target database required')
                result = restore(pg, args.directory, args.target_database)
        print(json.dumps(result, ensure_ascii=False))
    except BackupError as error:
        # These controlled messages contain no SQL values, credentials or file payloads.
        print(json.dumps({'ok': False, 'error': str(error)}), file=sys.stderr)
        return 1
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        # Public diagnostics deliberately exclude database content, passwords and file payloads.
        print(json.dumps({'ok': False, 'error': 'Backup operation refused or failed; no target accepted. Check the private set, version, connection and target isolation.'}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

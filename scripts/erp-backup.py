#!/usr/bin/env python3
"""Private, portable PostgreSQL 16 ERP backup sets. See docs/guides/backup-restore.md."""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import selectors
import shutil
import stat
import subprocess
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
LEGACY_FORMAT = 'jdy-erp-database-v1'
FORMAT = 'jdy-erp-database-v2'
APPLICATION_DIRECTORIES = ('backend/src/main', 'frontend/src')
RENDER_LOCK = 'backend/quality-requirements.txt'
APPLICATION_FILES = (
    'backend/pom.xml', 'backend/mvnw', 'backend/mvnw.cmd',
    'backend/.mvn/wrapper/maven-wrapper.properties',
    'frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html',
    'frontend/tsconfig.json', 'frontend/tsconfig.node.json', 'frontend/vite.config.ts',
    'scripts/erp-backup.py',
)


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


def application_source_fingerprint(root, names):
    # Preserve the original Path-component ordering, including sibling names
    # such as foo/bar.ts, foo.ts and foo-bar/main.ts, for legacy fingerprints.
    names = tuple(names)
    digest = hashlib.sha256()
    for prefix in APPLICATION_DIRECTORIES:
        for name in sorted((name for name in names if name.startswith(prefix + '/')),
                           key=lambda name: PurePosixPath(name).parts):
            digest.update(name.encode('utf-8') + b'\0' + (root / name).read_bytes() + b'\0')
    return digest.hexdigest()


def application_fingerprint():
    names = (path.relative_to(ROOT).as_posix() for directory in APPLICATION_DIRECTORIES
             for path in (ROOT / directory).rglob('*') if path.is_file())
    return application_source_fingerprint(ROOT, names)


def application_path_allowed(name):
    # A fixed source/build-input allowlist, never .env, caches, private runtime or backups.
    path = Path(name)
    return (isinstance(name, str) and not path.is_absolute() and str(path) == name
            and all(part not in ('.', '..', '', '.env') and not part.startswith('.env.') for part in path.parts)
            and (name in APPLICATION_FILES or name == RENDER_LOCK or any(name.startswith(prefix + '/') for prefix in APPLICATION_DIRECTORIES)))


def application_files():
    # Older preserved application sets predate the renderer lockfile. New sets always include it.
    files = set(APPLICATION_FILES) | {RENDER_LOCK}
    for directory in APPLICATION_DIRECTORIES:
        require((ROOT / directory).is_dir(), 'Application source directory missing')
        for path in (ROOT / directory).rglob('*'):
            require(not path.is_symlink(), 'Symlink in application sources')
            if path.is_file():
                files.add(str(path.relative_to(ROOT)))
            else:
                require(path.is_dir(), 'Special file in application sources')
    result = {}
    for name in sorted(files):
        path = ROOT / name
        require(application_path_allowed(name), 'Invalid application source path')
        require(path.is_file() and not path.is_symlink(), 'Application build input missing or symlinked')
        for parent in path.parents:
            if parent == ROOT:
                break
            require(not parent.is_symlink(), 'Symlink in application source path')
        result[name] = {'size': path.stat().st_size, 'sha256': file_sha(path)}
    return result


def private_parents(path, root):
    # pathlib parents=True applies mode only to the leaf; create each directory privately.
    relative = path.relative_to(root)
    current = root
    for component in relative.parts:
        current = current / component
        if not current.exists():
            current.mkdir(mode=0o700)
        private_directory(current)


def preserve_application(staging):
    before = application_files()
    for name, expected in before.items():
        destination = staging / 'application' / name
        private_parents(destination.parent, staging)
        write_private(destination, (ROOT / name).read_bytes())
        require(destination.stat().st_size == expected['size'] and file_sha(destination) == expected['sha256'],
                'Application files changed during preservation')
    require(application_files() == before, 'Application files changed during preservation')
    return {'kind': 'exact-source-and-build-inputs', 'files': before,
            'runtimeRequirements': ['Java 21', 'Node.js compatible with package-lock.json',
                                    'Maven/npm dependency access or prepopulated caches', 'PostgreSQL 16', 'empty Redis'],
            'readyToRunOffline': False}


def validate_preserved_application(directory, manifest, require_current):
    application = manifest.get('application')
    require(isinstance(application, dict) and application.get('kind') == 'exact-source-and-build-inputs',
            'Matching application sources are missing')
    files = application.get('files')
    require(isinstance(files, dict) and set(APPLICATION_FILES) <= set(files), 'Application build inputs missing')
    require(all(application_path_allowed(name) for name in files), 'Invalid application source path')
    actual = {name.removeprefix('application/'): item for name, item in manifest['files'].items()
              if name.startswith('application/')}
    require(actual == files, 'Application inventory differs from backup files')
    require(application_source_fingerprint(directory / 'application', files) == manifest['applicationFingerprint'],
            'Preserved application fingerprint mismatch')
    if require_current:
        require(application_files() == files, 'Application build inputs do not match this backup')


def materialize_application(directory, destination):
    # Source recovery is useful when the original checkout is unavailable. It does not run code.
    manifest = verify(directory, require_current=False)
    require(manifest['format'] == FORMAT, 'Legacy backup has no preserved application; locate its matching release')
    require(destination.is_absolute() and not destination.exists() and not destination.is_symlink(),
            'Application target must be a new absolute directory')
    private_directory(destination.parent)
    require(not destination.resolve().is_relative_to(directory.resolve()),
            'Application target must be outside the backup set')
    staging = destination.parent / ('.application-' + uuid.uuid4().hex)
    staging.mkdir(mode=0o700)
    try:
        for name in manifest['application']['files']:
            target = staging / name
            private_parents(target.parent, staging)
            write_private(target, (directory / 'application' / name).read_bytes())
            require(file_sha(target) == manifest['application']['files'][name]['sha256'],
                    'Application source changed during materialization')
        # mkdir reserves the final name: a concurrent existing directory is never overwritten.
        destination.mkdir(mode=0o700)
        try:
            for child in staging.iterdir():
                os.rename(child, destination / child.name)
        except BaseException:
            # Keep any partial destination for inspection, never overwrite/reuse it on retry.
            raise
        return {'ok': True, 'directory': str(destination), 'applicationFingerprint': manifest['applicationFingerprint'],
                'readyToRunOffline': False, 'buildRequired': True}
    finally:
        shutil.rmtree(staging)


def write_private(path, data):
    with path.open('xb') as output:
        os.chmod(path, 0o600)
        output.write(data)
        output.flush()
        os.fsync(output.fileno())


def private_directory(path, uid=os.getuid()):
    require(path.is_absolute(), 'Use an absolute backup directory')
    require(not path.is_symlink() and path.is_dir(), 'Backup directory must be a real directory')
    for ancestor in (path, *path.parents):
        require(not ancestor.is_symlink(), 'Symlink directory is not allowed')
    require(path.stat().st_uid == uid, 'Unexpected private directory owner')
    require(stat.S_IMODE(path.stat().st_mode) & 0o077 == 0, 'Private directory requires mode 0700')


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
        return json.loads(self.other('postgres').sql("SELECT json_build_object('systemIdentifier',system_identifier::text,"
                                   "'serverVersion',current_setting('server_version_num')::integer,"
                                   "'database'," + literal(self.database) + ") FROM pg_control_system();"))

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


def check_migrations(migrations, mode):
    require(mode in ('platform', 'tenant'), 'Invalid database mode')
    expected = set()
    for path in (ROOT / 'backend/src/main/resources/db' / mode / 'migration').glob('V*.sql'):
        match = re.fullmatch(r'V([0-9]+(?:_[0-9]+)*)__.+', path.stem)
        require(bool(match), 'Unsupported migration filename')
        expected.add((match[1].replace('_', '.'), path.name))
    actual = {(row['version'], row['script']) for row in migrations if row['success']}
    require(expected and actual == expected and len(actual) == len(migrations),
            'Database migration versions do not match this application')


def inventory(query):
    mode = query("SELECT CASE WHEN to_regclass('public.sys_account_set') IS NOT NULL AND "
                 "to_regclass('public.tenant_runtime_state') IS NULL THEN 'platform' "
                 "WHEN to_regclass('public.sys_account_set') IS NULL AND "
                 "to_regclass('public.tenant_runtime_state') IS NOT NULL THEN 'tenant' ELSE 'unknown' END;")
    require(mode in ('platform','tenant'), 'Ambiguous database identity')
    source = ('SELECT id,code,database_id FROM public.sys_account_set' if mode == 'platform' else
              'SELECT account_set_id id,account_set_code code,database_id FROM public.tenant_runtime_state')
    accounts = json.loads(query("SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY code),'[]') FROM (" + source + ") a;"))
    require(mode == 'platform' or len(accounts) == 1, 'Tenant identity missing')
    migrations = json.loads(query("SELECT coalesce(jsonb_agg(jsonb_build_object('version',version,'script',script,"
                                  "'checksum',checksum,'success',success) ORDER BY installed_rank),'[]') "
                                  "FROM public.flyway_schema_history;"))
    require(migrations and all(row['success'] for row in migrations), 'Unsuccessful or missing database migrations')
    check_migrations(migrations, mode)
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
    return {'mode': mode, 'accountSets': accounts, 'migrations': migrations, 'tables': tables}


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


def private_refs(query, catalog):
    if catalog['mode'] != 'tenant':
        return []
    account, = catalog['accountSets']
    shipment = (' UNION ALL SELECT file_id,1,mime,bytes,sha256 FROM public.shipment_photo_file'
                if any(t['table'] == 'shipment_photo_file' for t in catalog['tables']) else '')
    rows = json.loads(query(f"""SELECT coalesce(jsonb_agg(jsonb_build_object(
        'fileUuid',id,'version',version,'mime',mime,'size',bytes,'sha256',sha256)
        ORDER BY id),'[]') FROM (
          SELECT id,version,mime,bytes,sha256 FROM public.quality_file
          UNION ALL SELECT id,1,mime,bytes,sha256 FROM public.welding_sop_file{shipment}
        ) files;"""))
    if any(t['table'] == 'sales_order_attachment' for t in catalog['tables']):
        rows.extend(json.loads(query("""SELECT coalesce(jsonb_agg(jsonb_build_object(
            'fileUuid',id,'version',1,'mime',content_type,'size',file_size,'sha256',sha256,'orderKey',storage_key)
            ORDER BY id),'[]') FROM public.sales_order_attachment;""")))
    for row in rows:
        row.update(accountSetId=account['id'], databaseId=account['database_id'])
    return rows


def private_path(root, item):
    parts = [item[key] for key in ('accountSetId', 'databaseId', 'fileUuid')]
    require(all(str(uuid.UUID(key)) == key for key in parts) and type(item['version']) is int
            and item['version'] > 0, 'Invalid private image identity')
    if 'orderKey' in item:
        key = item['orderKey']
        require(isinstance(key, str) and key in {parts[2] + '.' + ext for ext in
                ('pdf', 'jpg', 'jpeg', 'png', 'webp', 'docx', 'xlsx', 'doc', 'xls')},
                'Invalid order attachment key')
        path = root.joinpath(parts[0], 'sales-order-attachments', key)
    else:
        path = root.joinpath(*parts, str(item['version']))
    for parent in (path, *path.parents):
        require(not parent.is_symlink(), 'Private image symlink')
    return path


def copy_images(source, target, rows, source_uid=os.getuid()):
    private_directory(source, source_uid)
    private_directory(target)
    accounts = set()
    for item in rows:
        path = private_path(source, item)
        account = source / item['accountSetId']
        if account not in accounts:
            private_directory(account, source_uid)
            accounts.add(account)
        require(path.is_file() and path.stat().st_nlink == 1 and path.stat().st_size == item['size']
                and 0 < item['size'] <= 10485760, 'Missing or invalid private image')
        data = path.read_bytes()
        require(sha(data) == item['sha256'], 'Private image checksum mismatch')
        dest = private_path(target, item)
        private_parents(dest.parent, target)
        write_private(dest, data)
        require(file_sha(dest) == item['sha256'], 'Copied image checksum mismatch')


def check_images(directory, manifest):
    paths = set()
    for row in manifest.get('privateImages', []):
        account, = manifest['inventory']['accountSets']
        require(manifest['inventory']['mode'] == 'tenant' and
                (row['accountSetId'], row['databaseId']) == (account['id'], account['database_id']),
                'Private image database mismatch')
        key = private_path(directory / 'images', row).relative_to(directory).as_posix()
        require(key not in paths and manifest['files'].get(key) ==
                {'size': row['size'], 'sha256': row['sha256']}, 'Invalid image manifest')
        paths.add(key)
    require(paths == {k for k in manifest['files'] if k.startswith('images/')}, 'Unexpected private image')


def backup(pg, destination, private_root=None, private_uid=os.getuid()):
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
        application = preserve_application(staging)
        with pg.snapshot() as (token, query):
            # BEGIN timestamp is a conservative recovery point, never later than snapshot acquisition.
            snapshot_time = query("SELECT transaction_timestamp()::text;")
            catalog = inventory(query)
            require((pg.database == 'erp_platform' if catalog['mode'] == 'platform'
                     else re.fullmatch(r'erp_t_[0-9a-f]{32}', pg.database)), 'Database mode/name mismatch')
            images = private_refs(query, catalog)
            if images:
                (staging / 'images').mkdir(mode=0o700)
                copy_images(private_root or Path(os.environ.get('BLD_PRIVATE_ROOT', '')),
                            staging / 'images', images, private_uid)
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
        manifest = {'format': FORMAT, 'privateImages': images, 'source': identity, 'snapshotAt': snapshot_time,
                    'applicationFingerprint': fingerprint, 'application': application, 'inventory': catalog,
                    'scope': catalog['mode'] + ' database including embedded attachments, excluding Redis and cluster roles',
                    'backupSeconds': round(time.monotonic() - start, 3), 'files': {}}
        for path in sorted(staging.rglob('*')):
            if path.is_file():
                manifest['files'][str(path.relative_to(staging))] = {'size': path.stat().st_size, 'sha256': file_sha(path)}
        require(application_fingerprint() == fingerprint and application_files() == application['files'],
                'Application files changed during backup')
        write_private(staging / 'manifest.json', canonical(manifest))
        # Completion record is last. SHA256 detects corruption, not a hostile replacement of the whole set.
        write_private(staging / 'COMPLETE', (file_sha(staging / 'manifest.json') + '\n').encode())
        os.rename(staging, destination / name)
        return {'ok': True, 'directory': str(destination / name), 'backupSeconds': manifest['backupSeconds'],
                'tables': len(catalog['tables']), 'attachments': len(attachments), 'snapshotAt': snapshot_time}
    except BaseException:
        shutil.rmtree(staging)
        raise


def verify(directory, require_current=True):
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
    require(isinstance(manifest, dict), 'Invalid backup manifest')
    require(manifest.get('format') in (LEGACY_FORMAT, FORMAT), 'Unsupported backup format')
    if require_current:
        require(manifest.get('applicationFingerprint') == application_fingerprint(), 'Incompatible application version')
    else:
        require(manifest.get('format') == FORMAT, 'Legacy backup has no preserved application; locate its matching release')
    require(manifest['source']['serverVersion'] // 10000 == 16, 'Incompatible PostgreSQL version')
    require(timestamp(manifest['snapshotAt']) <= datetime.now(timezone.utc), 'Future backup timestamp')
    if require_current:
        check_migrations(manifest['inventory']['migrations'], manifest['inventory']['mode'])
    require(set(manifest['files']) == actual - {'manifest.json', 'COMPLETE'}, 'Missing or unexpected backup files')
    check_images(directory, manifest)
    for name, item in manifest['files'].items():
        require(name.startswith('images/') or name in ('database.dump', 'attachments.json') or re.fullmatch('attachments/[0-9a-f]{64}', name)
                or (manifest['format'] == FORMAT and name.startswith('application/')
                    and application_path_allowed(name.removeprefix('application/'))),
                'Invalid archive file path')
        path = directory / name
        require(path.stat().st_size == item['size'] and file_sha(path) == item['sha256'], 'Backup file checksum mismatch')
    if manifest['format'] == FORMAT:
        validate_preserved_application(directory, manifest, require_current)
    attachments = json.loads((directory / 'attachments.json').read_bytes())
    for item in attachments:
        require(bool(re.fullmatch('[0-9a-f]{64}', item['sha256'])), 'Invalid attachment digest')
        require(manifest['files'].get('attachments/' + item['sha256']) == {'size': item['size'], 'sha256': item['sha256']},
                'Attachment content missing from backup')
    return manifest


def reconcile_rename(pg, system_id, oid, staging, database):
    """Resolve a lost psql acknowledgement using one snapshot on the same cluster."""
    warning = (f'Database rename uncertain for OID {oid}. Preserve the database and any published private images. '
               'Manual reconciliation required before retrying restore.')
    try:
        state = json.loads(pg.sql(
            "SELECT json_build_object('system',system_identifier::text,"
            "'name',(SELECT datname FROM pg_database WHERE oid=" + oid + "),"
            "'target',(SELECT oid::text FROM pg_database WHERE datname=" + literal(database) + ")) "
            "FROM pg_control_system();"))
        require(state['system'] == system_id, warning)
        name, target = state['name'], state['target']
        if name == database and target == oid:
            return True
        require(target is None or (isinstance(target, str) and re.fullmatch(r'[1-9][0-9]*', target)
                                   and target != oid), warning)
        if name == staging:
            # Fence a still-running ALTER before allowing image removal. A lost DROP acknowledgement
            # must also leave the images intact. Never drop a database by its target name.
            pg.sql('DROP DATABASE ' + identifier(staging) + ' WITH (FORCE);')
        else:
            require(name is None, warning)
        return False
    except Exception:
        # Never relay SQL output, credentials, or an unverified cleanup recommendation.
        raise BackupError(warning) from None


def set_owner(path, uid):
    require(type(uid) is int and 0 <= uid < 2**32 - 1, 'Invalid private UID')
    if path.lstat().st_uid != uid:
        os.chown(path, uid, uid if os.geteuid() == 0 else -1, follow_symlinks=False)


def publish_images(directory, root, uid, images, parents, published):
    require(root is not None and root.is_absolute() and '..' not in root.parts
            and not root.is_relative_to(directory), 'Separate private root required')
    account, database = images[0]['accountSetId'], images[0]['databaseId']
    require(all((r['accountSetId'], r['databaseId']) == (account, database) for r in images),
            'Mixed private image identities')
    exists = os.path.lexists(root)
    private_directory(root if exists else root.parent, uid if exists else os.getuid())
    scratch = (root if exists else root.parent) / ('.images.staging-' + uuid.uuid4().hex)
    scratch.mkdir(mode=0o700)
    identity = scratch.lstat()
    try:
        copy_images(directory / 'images', scratch, images)
        sources = list((scratch / account).iterdir())
        for source in sources:
            for path in source.rglob('*'):
                set_owner(path, uid)
            set_owner(source, uid)
        for parent in (root, root / account):
            if not os.path.lexists(parent):
                parent.mkdir(mode=0o700)
                parents.append((parent, parent.lstat()))
                set_owner(parent, uid)
            private_directory(parent, uid)
        # Serialize restores of both the versioned quality files and the order directory.
        fd = os.open(root / account, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            targets = [(src, root / account / src.name) for src in sources]
            require(all(not os.path.lexists(dest) for _, dest in targets), 'Private database directory already exists')
            for source, dest in targets:
                metadata = source.lstat()
                os.rename(source, dest)
                published.append((dest, metadata))
        finally:
            os.close(fd)
    finally:
        require(os.path.samestat(identity, scratch.lstat()), 'Restore staging directory changed')
        shutil.rmtree(scratch)


def restore(pg, directory, database, private_root=None, private_uid=os.getuid()):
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
    owned_images = []
    parents = []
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
            images = private_refs(query, actual)
            require(images == manifest.get('privateImages', []), 'Restored private image references differ')
        oid = pg.sql('SELECT oid::text FROM pg_database WHERE datname=' + literal(staging) + ';')
        require(re.fullmatch(r'[1-9][0-9]*', oid), 'Cannot identify staging database')
        if images:
            publish_images(directory, private_root, private_uid, images, parents, owned_images)
        # From this point loss of the command response does not imply rollback. Disarm both
        # cleanup paths until the original database identity proves removal is safe.
        created = False
        published_images, owned_images = owned_images, []
        published_parents, parents = parents, []
        try:
            pg.sql('ALTER DATABASE ' + identifier(staging) + ' RENAME TO ' + identifier(database) + ';')
        except Exception:
            if not reconcile_rename(pg, identity['systemIdentifier'], oid, staging, database):
                owned_images, parents = published_images, published_parents
                raise
        return {'ok': True, 'database': database, 'restoreSeconds': round(time.monotonic() - start, 3),
                'tables': len(actual['tables']), 'attachments': len(attachments), 'snapshotAt': manifest['snapshotAt'],
                'databaseRestoredAt': datetime.now(timezone.utc).isoformat(),
                'recoveryPointAgeSeconds': round((datetime.now(timezone.utc) - timestamp(manifest['snapshotAt'])).total_seconds(), 3),
                'applicationStarted': False, 'endToEndRtoMeasured': False}
    finally:
        try:
            for path, image_identity in owned_images:
                require(os.path.samestat(image_identity, path.lstat()), 'Restore image directory changed')
                shutil.rmtree(path)
            for path, metadata in reversed(parents):
                if os.path.samestat(metadata, path.lstat()) and not any(path.iterdir()):
                    path.rmdir()
        finally:
            if created:
                # Only this invocation's unpredictable name is eligible; existing databases are never dropped.
                pg.sql('DROP DATABASE ' + identifier(staging) + ' WITH (FORCE);')


def timestamp(value):
    require(isinstance(value, str), 'Invalid backup timestamp')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    require(parsed.tzinfo is not None, 'Backup timestamp needs an explicit timezone')
    return parsed.astimezone(timezone.utc)


def policy_status(directory, now=None):
    """Read-only 24h/30d check. Never chooses a restore target or deletes a backup."""
    private_directory(directory)
    now = now or datetime.now(timezone.utc)
    completed = []
    invalid = 0
    partial = 0
    for child in sorted(directory.iterdir()):
        if child.name.startswith('.partial-jdy-'):
            partial += 1
            continue
        if not child.name.startswith('jdy-'):
            continue
        try:
            private_directory(child)
            for filename in ('manifest.json', 'COMPLETE'):
                file = child / filename
                require(file.is_file() and not file.is_symlink() and file.stat().st_nlink == 1,
                        'Unsafe backup metadata')
                require(file.stat().st_uid == os.getuid() and stat.S_IMODE(file.stat().st_mode) & 0o077 == 0,
                        'Backup metadata is not private')
            require((child / 'COMPLETE').read_text().strip() == file_sha(child / 'manifest.json'), 'Manifest checksum mismatch')
            manifest = json.loads((child / 'manifest.json').read_bytes())
            require(isinstance(manifest, dict), 'Invalid backup manifest')
            require(manifest.get('format') in (LEGACY_FORMAT, FORMAT), 'Unsupported backup format')
            age = (now - timestamp(manifest['snapshotAt'])).total_seconds()
            require(age >= 0, 'Future backup timestamp')
            completed.append({'directory': str(child), 'snapshotAt': manifest['snapshotAt'],
                              'ageSeconds': round(age, 3), 'pastRetention': age > 30 * 86400,
                              'applicationPreserved': manifest['format'] == FORMAT})
        except (BackupError, OSError, ValueError, KeyError, TypeError):
            invalid += 1
    newest = min((item['ageSeconds'] for item in completed), default=None)
    return {'ok': bool(completed) and newest <= 86400 and invalid == 0 and partial == 0,
            'policy': {'intervalHours': 24, 'retentionDays': 30, 'automaticDeletion': False},
            'metadataOnly': True, 'contentVerificationRequired': True,
            'checkedAt': now.isoformat(), 'latestSnapshotAgeSeconds': newest,
            'overdue': newest is None or newest > 86400, 'invalidMetadataSets': invalid,
            'incompleteSets': partial, 'sets': completed}


def backup_destination(pg, explicit_directory):
    if explicit_directory is not None:
        return explicit_directory
    # The UI and CLI share one platform setting in the explicitly selected source DB.
    require(pg.database == 'erp_platform', 'Tenant backup requires an explicit private directory')
    value = pg.sql("SELECT setting_value FROM public.sys_setting WHERE setting_key='backup.default_directory';")
    require(bool(value), 'No default backup directory configured; set it in account-set settings or pass --directory')
    return Path(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['backup', 'verify', 'restore', 'materialize-application', 'policy-status'])
    parser.add_argument('--directory', type=Path, help='Backup destination (overrides configured default); required completed set for verify/restore')
    parser.add_argument('--container', help='Explicit PostgreSQL 16 Docker container; no implicit production default')
    parser.add_argument('--database', help='Source DB for backup; maintenance DB for restore')
    parser.add_argument('--user', help='PostgreSQL operator account (Docker-local connection)')
    parser.add_argument('--private-root', type=Path, help='Backup image root (defaults to BLD_PRIVATE_ROOT)')
    parser.add_argument('--private-uid', type=int, default=os.getuid(), help='Expected media owner and UID for restored files')
    parser.add_argument('--target-private-root', type=Path, help='Private restore root, may contain other accounts')
    parser.add_argument('--target-database', help='New database on a different instance (restore only)')
    parser.add_argument('--application-directory', type=Path, help='New private source directory (materialize-application only)')
    args = parser.parse_args()
    os.umask(0o077)
    try:
        require(0 <= args.private_uid < 2**32 - 1, 'Invalid private UID')
        if args.action != 'backup':
            require(args.directory is not None, 'Explicit completed backup directory required for verify/restore')
        if args.action == 'policy-status':
            result = policy_status(args.directory)
        elif args.action == 'materialize-application':
            require(args.application_directory is not None, 'Explicit application target required')
            result = materialize_application(args.directory, args.application_directory)
        elif args.action == 'verify':
            manifest = verify(args.directory)
            result = {'ok': True, 'format': manifest['format'], 'snapshotAt': manifest['snapshotAt']}
        else:
            require(all([args.container, args.database, args.user]), 'Explicit container, database and user required')
            pg = Postgres(args.container, args.database, args.user)
            if args.action == 'backup':
                result = backup(pg, backup_destination(pg, args.directory), args.private_root, args.private_uid)
            else:
                require(bool(args.target_database), 'Explicit new target database required')
                result = restore(pg, args.directory, args.target_database, args.target_private_root, args.private_uid)
        print(json.dumps(result, ensure_ascii=False))
        if args.action == 'policy-status' and not result['ok']:
            return 1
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

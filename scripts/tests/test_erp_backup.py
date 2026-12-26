"""Exercise real backup files with the PostgreSQL transport replaced by an in-memory fixture."""
from contextlib import contextmanager
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

spec = importlib.util.spec_from_file_location('backup', Path(__file__).parents[1] / 'erp-backup.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class PrivateImageTest(unittest.TestCase):
    database = 'erp_t_' + '1' * 32

    def identity(self):
        return dict(serverVersion=160000, systemIdentifier=self.instance, database=self.database)

    @contextmanager
    def snapshot(self):
        def query(sql):
            if 'quality_file' in sql:
                return json.dumps(self.files)
            self.assertIn('transaction_timestamp', sql)
            return datetime.now(timezone.utc).isoformat()
        yield 'token', query

    def run_dump(self, *args, stdout):
        self.assertIn('--snapshot=token', args)
        stdout.write(b'dump')

    def sql(self, sql):
        if sql.startswith('SELECT oid::text FROM pg_database'):
            self.staging = sql.split("'")[1]
            self.assertTrue(self.staging.startswith('jdy_restore_'))
            return '16392'
        if sql.startswith("SELECT json_build_object('system'"):
            self.assertIn('FROM pg_database WHERE oid=16392', sql)
            self.assertIn("datname='" + self.database + "'", sql)
            return json.dumps(dict(system=self.instance, name=self.staging, target=None))
        return '0'

    def other(self, database):
        return self

    def command(self, *args):
        return ['pg_restore']

    def test_private_restore(self):
        parent = backup.ROOT / 'verification/runs'
        parent.mkdir(exist_ok=True, parents=True)
        work = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(work.cleanup)
        root = Path(work.name).resolve()
        self.instance = 'source'
        self.files = [dict(fileUuid=str(uuid.uuid4()), version=2, mime='image/jpeg',
                           size=3, sha256=backup.sha(b'abc')) for _ in range(2)]
        account = dict(id=str(uuid.uuid4()), database_id=str(uuid.uuid4()))
        catalog = dict(mode='tenant', migrations=[], accountSets=[account], tables=[])
        self.run = self.run_dump
        with patch.dict(os.environ, BLD_PRIVATE_ROOT=str(root)), patch.object(backup, 'inventory', return_value=catalog), \
                patch.object(backup, 'attachment_rows', return_value=[]), patch.object(backup, 'check_migrations'), \
                patch.object(backup.subprocess, 'run') as restore:
            restore.return_value.returncode = 0
            with self.snapshot() as (_, query):
                item, second = backup.private_refs(query, catalog)
            src = backup.private_path(root, item)
            backup.private_parents(src.parent, root)
            with self.assertRaises(backup.BackupError):
                backup.backup(self, root)
            backup.write_private(src, b'abc')
            other = backup.private_path(root, second)
            backup.private_parents(other.parent, root)
            backup.write_private(other, b'abc')
            with self.assertRaisesRegex(backup.BackupError, 'owner'):
                backup.backup(self, root, root, os.getuid() + 1)
            with patch.dict(os.environ, BLD_PRIVATE_ROOT=str(root / 'unused')):
                directory = Path(backup.backup(self, root, root, os.getuid())['directory'])
            # Simulate a different owner without elevated privileges on the test host.
            foreign = root / 'foreign'
            foreign.mkdir(mode=0o700)
            unexpected = foreign
            real_stat = Path.stat
            def other_owner(path, *args, **kwargs):
                value = real_stat(path, *args, **kwargs)
                if path != unexpected:
                    return value
                fields = list(value)
                fields[4] = os.getuid() + 1
                return os.stat_result(fields)

            with patch.object(Path, 'stat', other_owner), self.assertRaisesRegex(backup.BackupError, 'owner'):
                backup.backup(self, root, foreign)
            unexpected = root / account['id']
            with patch.object(Path, 'stat', other_owner), self.assertRaisesRegex(backup.BackupError, 'owner'):
                backup.backup(self, root, root)
            unexpected = foreign
            self.instance = 'isolated'
            with patch.object(Path, 'stat', other_owner), self.assertRaisesRegex(backup.BackupError, 'owner'):
                backup.restore(self, directory, self.database, foreign)
            self.assertEqual(list(foreign.iterdir()), [])
            target = root / 'restore'
            archived_second = backup.private_path(directory / 'images', second)

            def corrupt_second(path, data):
                write(path, data)
                if item['fileUuid'] in path.parts:
                    self.assertFalse(target.exists())
                    archived_second.write_bytes(b'abd')

            write = backup.write_private
            with patch.object(backup, 'write_private', side_effect=corrupt_second), self.assertRaisesRegex(
                    backup.BackupError, 'checksum'):
                backup.restore(self, directory, self.database, target)
            self.assertFalse(target.exists())
            self.assertEqual(list(root.glob('*.staging-*')), [])
            archived_second.write_bytes(b'abc')

            real_sql = self.sql

            def rename_error(sql):
                if sql.startswith('ALTER DATABASE'):
                    self.assertEqual(backup.private_path(target, second).read_bytes(), b'abc')
                    raise backup.BackupError('rename refused')
                return real_sql(sql)

            with patch.object(self, 'sql', side_effect=rename_error), self.assertRaisesRegex(
                    backup.BackupError, 'rename refused'):
                backup.restore(self, directory, self.database, target)
            self.assertFalse(target.exists())
            self.assertEqual(list(root.glob('*.staging-*')), [])
            backup.restore(self, directory, self.database, target)
            self.assertEqual(backup.private_path(target, second).read_bytes(), b'abc')
            self.assertEqual(backup.private_path(target, item).read_bytes(), b'abc')
            other_account = target / str(uuid.uuid4())
            other_account.mkdir(mode=0o700)
            sentinel = other_account / 'keep'
            sentinel.write_bytes(b'preserve')
            with self.assertRaisesRegex(backup.BackupError, 'already exists'):
                backup.restore(self, directory, self.database, target)
            with self.assertRaisesRegex(backup.BackupError, 'owner'):
                backup.restore(self, directory, self.database, target, os.getuid() + 1)
            old = target / item['accountSetId'] / item['databaseId']
            previous = old.with_name(str(uuid.uuid4()))
            old.rename(previous)
            backup.restore(self, directory, self.database, target, os.getuid())
            self.assertEqual(sentinel.read_bytes(), b'preserve')
            self.assertEqual((previous / item['fileUuid'] / '2').read_bytes(), b'abc')
            self.assertEqual(backup.private_path(target, item).stat().st_uid, os.getuid())
            self.assertFalse(list(target.glob('*.staging-*')))
            with patch.object(os, 'chown') as chown:
                backup.set_owner(old, os.getuid() + 1)
                self.assertEqual(chown.call_args.args[1], os.getuid() + 1)
            # A transport error after COMMIT must return success. Unreachable, incomplete or
            # contradictory catalog evidence must retain the published files for reconciliation.
            for outcome in ('committed', 'unreachable', 'unknown', 'other_cluster', 'missing'):
                with self.subTest(rename=outcome):
                    root_out = root / outcome
                    calls = []

                    def lost_response(sql):
                        calls.append(sql)
                        if sql.startswith('ALTER DATABASE'):
                            self.assertTrue(root_out.is_dir())
                            raise backup.BackupError('psql failed')
                        if sql.startswith("SELECT json_build_object('system'"):
                            self.assertIn('FROM pg_database WHERE oid=16392', sql)
                            if outcome == 'unreachable':
                                raise OSError('database disconnected')
                            if outcome == 'unknown':
                                return ''
                            if outcome == 'other_cluster':
                                return json.dumps(dict(system='different', name=self.staging, target=None))
                            if outcome == 'missing':
                                return json.dumps(dict(system=self.instance, name=None, target='54123'))
                            return json.dumps(dict(system=self.instance, name=self.database, target='16392'))
                        return real_sql(sql)

                    with patch.object(self, 'sql', side_effect=lost_response):
                        if outcome == 'committed':
                            self.assertTrue(backup.restore(self, directory, self.database, root_out)['ok'])
                        elif outcome == 'missing':
                            with self.assertRaisesRegex(backup.BackupError, 'psql failed'):
                                backup.restore(self, directory, self.database, root_out)
                        else:
                            with self.assertRaisesRegex(backup.BackupError, 'OID 16392.*Manual reconciliation required'):
                                backup.restore(self, directory, self.database, root_out)
                    self.assertFalse(any(sql.startswith('DROP DATABASE') for sql in calls))
                    self.assertEqual(list(root.glob('*.staging-*')), [])
                    if outcome == 'missing':
                        self.assertFalse(root_out.exists())
                    else:
                        for image in (item, second):
                            self.assertEqual(backup.private_path(root_out, image).read_bytes(), b'abc')
            account['database_id'] = str(uuid.uuid4())
            with self.assertRaisesRegex(backup.BackupError, 'account sets'):
                backup.restore(self, directory, self.database, root / 'wrong')
            account['database_id'] = item['databaseId']
            self.files.clear()
            with self.assertRaisesRegex(backup.BackupError, 'references'):
                backup.restore(self, directory, self.database, root / 'missing')
            archived = backup.private_path(directory / 'images', item)
            archived.write_bytes(b'abd')
            with self.assertRaisesRegex(backup.BackupError, 'checksum'):
                backup.restore(self, directory, self.database, root / 'altered')
            archived.unlink()
            with self.assertRaisesRegex(backup.BackupError, 'Missing'):
                backup.verify(directory)

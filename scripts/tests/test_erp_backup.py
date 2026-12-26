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
            directory = Path(backup.backup(self, root)['directory'])
            self.instance = 'isolated'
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

            def rename_error(sql):
                if sql.startswith('ALTER DATABASE'):
                    self.assertEqual(backup.private_path(target, second).read_bytes(), b'abc')
                    raise backup.BackupError('rename refused')
                return '0'

            with patch.object(self, 'sql', side_effect=rename_error), self.assertRaisesRegex(
                    backup.BackupError, 'rename refused'):
                backup.restore(self, directory, self.database, target)
            self.assertFalse(target.exists())
            self.assertEqual(list(root.glob('*.staging-*')), [])
            backup.restore(self, directory, self.database, target)
            self.assertEqual(backup.private_path(target, second).read_bytes(), b'abc')
            self.assertEqual(backup.private_path(target, item).read_bytes(), b'abc')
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

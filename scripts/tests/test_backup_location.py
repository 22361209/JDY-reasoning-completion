"""A202 default selection and explicit restore-input boundaries; no database writes."""
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from unittest.mock import Mock, patch

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('backup', Path(__file__).resolve().parents[1] / 'erp-backup.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class BackupLocationTest(unittest.TestCase):
    def test_explicit_destination_overrides_setting_without_reading_it(self):
        pg = Mock(database='erp_platform')
        path = Path('/explicit/private')
        self.assertEqual(backup.backup_destination(pg, path), path)
        pg.sql.assert_not_called()

    def test_default_destination_is_read_from_the_selected_database(self):
        pg = Mock(database='erp_platform')
        pg.sql.return_value = '/private/备份 files'
        self.assertEqual(backup.backup_destination(pg, None), Path('/private/备份 files'))
        self.assertIn('public.sys_setting', pg.sql.call_args.args[0])

    def test_missing_default_refuses_backup(self):
        pg = Mock(database='erp_platform')
        pg.sql.return_value = ''
        with self.assertRaisesRegex(backup.BackupError, 'No default'):
            backup.backup_destination(pg, None)

    def test_invalid_configured_directory_refused_before_snapshot(self):
        pg = Mock(database='erp_platform')
        for value in ('relative/path', '/missing-a202-directory'):
            pg.sql.return_value = value
            with self.assertRaises(backup.BackupError):
                backup.backup(pg, backup.backup_destination(pg, None))
        pg.identity.assert_not_called()
        pg.snapshot.assert_not_called()

    def test_verify_and_restore_still_require_an_explicit_set(self):
        for action in ('verify', 'restore'):
            with patch.object(sys, 'argv', ['erp-backup.py', action]), patch.object(backup, 'Postgres') as pg, redirect_stderr(io.StringIO()):
                self.assertEqual(backup.main(), 1)
                pg.assert_not_called()

    def test_default_does_not_bypass_private_directory_checks(self):
        pg = Mock(database='erp_platform')
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp).resolve()
            directory.chmod(0o755)
            pg.sql.return_value = str(directory)
            with self.assertRaises(backup.BackupError):
                backup.backup(pg, backup.backup_destination(pg, None))
            pg.snapshot.assert_not_called()


if __name__ == '__main__':
    unittest.main()

"""A223 portable exact-version sources; offline tests, no DB or credential creation."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
import sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('a223_backup', Path(__file__).resolve().parents[1] / 'erp-backup.py')
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)


class PreservedApplicationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / 'source'
        self.root.mkdir(mode=0o700)
        self.patch = patch.object(b, 'ROOT', self.root)
        self.patch.start()
        for name in (*b.APPLICATION_FILES, b.RENDER_LOCK, 'backend/src/main/resources/db/platform/migration/V1__init.sql', 'frontend/src/main.ts'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            b.write_private(path, ('fixture:' + name).encode())
        self.directory = Path(self.temp.name) / 'backup'
        self.directory.mkdir(mode=0o700)
        app = b.preserve_application(self.directory)
        b.write_private(self.directory / 'database.dump', b'fixture dump, not a real archive')
        b.write_private(self.directory / 'attachments.json', b'[]')
        self.manifest = {'format': b.FORMAT, 'application': app, 'applicationFingerprint': b.application_fingerprint(),
                         'source': {'serverVersion': 160000, 'systemIdentifier': 'source', 'database': 'erp'},
                         'snapshotAt': '2026-10-09T00:00:00+00:00',
                         'inventory': {'mode': 'platform', 'migrations': [{'version': '1', 'script': 'V1__init.sql', 'success': True}]}, 'files': {}}
        self.seal()

    def tearDown(self):
        self.patch.stop()
        self.temp.cleanup()

    def seal(self):
        self.manifest['files'] = {str(p.relative_to(self.directory)): {'size': p.stat().st_size, 'sha256': b.file_sha(p)}
                                  for p in self.directory.rglob('*') if p.is_file() and p.name not in ('COMPLETE', 'manifest.json')}
        for name, data in [('manifest.json', b.canonical(self.manifest))]:
            (self.directory / name).write_bytes(data)
            (self.directory / name).chmod(0o600)
        (self.directory / 'COMPLETE').write_text(b.file_sha(self.directory / 'manifest.json') + '\n')
        (self.directory / 'COMPLETE').chmod(0o600)

    def test_exact_source_build_inputs_and_private_runtime_exclusion(self):
        b.write_private(self.root / '.env', b'never copied')
        self.assertEqual(b.verify(self.directory)['format'], b.FORMAT)
        self.assertFalse((self.directory / 'application/.env').exists())
        self.assertFalse(self.manifest['application']['readyToRunOffline'])

    def test_prefix_directories_and_sibling_files_keep_legacy_fingerprint_order(self):
        import hashlib
        import shutil
        for name in ('backend/src/main/foo/bar.java', 'backend/src/main/foo.java',
                     'backend/src/main/foo-bar/Main.java',
                     'frontend/src/foo/bar.ts', 'frontend/src/foo.ts', 'frontend/src/foo-bar/main.ts',
                     'frontend/src/stock-count/Form.vue', 'frontend/src/stock-count-gain/useForm.ts'):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            b.write_private(target, ('adjacent-prefix:' + name).encode())
        legacy = hashlib.sha256()
        for prefix in b.APPLICATION_DIRECTORIES:
            for target in sorted((self.root / prefix).rglob('*')):
                if target.is_file():
                    legacy.update(target.relative_to(self.root).as_posix().encode('utf-8')
                                  + b'\0' + target.read_bytes() + b'\0')
        self.assertEqual(b.application_fingerprint(), legacy.hexdigest())
        string_order = hashlib.sha256()
        for prefix in b.APPLICATION_DIRECTORIES:
            names = sorted(target.relative_to(self.root).as_posix()
                           for target in (self.root / prefix).rglob('*') if target.is_file())
            for name in names:
                string_order.update(name.encode('utf-8') + b'\0' + (self.root / name).read_bytes() + b'\0')
        self.assertNotEqual(string_order.hexdigest(), legacy.hexdigest())
        shutil.rmtree(self.directory / 'application')
        self.manifest['application'] = b.preserve_application(self.directory)
        self.manifest['applicationFingerprint'] = legacy.hexdigest()
        self.seal()
        self.assertEqual(b.verify(self.directory)['applicationFingerprint'], legacy.hexdigest())
        destination = Path(self.temp.name) / 'prefix-recovered'
        self.assertTrue(b.materialize_application(self.directory, destination)['buildRequired'])
        with patch.object(b, 'ROOT', destination):
            self.assertEqual(b.application_fingerprint(), legacy.hexdigest())
            self.assertEqual(b.verify(self.directory)['applicationFingerprint'], legacy.hexdigest())

    def test_source_drift_blocks_database_restore_before_connection(self):
        (self.root / 'frontend/src/main.ts').write_text('changed')
        pg = Mock()
        with self.assertRaisesRegex(b.BackupError, 'Incompatible application'):
            b.restore(pg, self.directory, 'erp')
        pg.identity.assert_not_called()
        pg.sql.assert_not_called()

    def test_build_input_drift_also_blocks_restore(self):
        (self.root / 'frontend/package-lock.json').write_text('changed dependencies')
        with self.assertRaisesRegex(b.BackupError, 'build inputs do not match'):
            b.verify(self.directory)

    def test_matching_source_materializes_when_original_checkout_changed(self):
        (self.root / 'frontend/src/main.ts').write_text('changed')
        destination = Path(self.temp.name) / 'recovered'
        result = b.materialize_application(self.directory, destination)
        self.assertTrue(result['buildRequired'])
        self.assertFalse(result['readyToRunOffline'])
        self.assertEqual((destination / 'frontend/src/main.ts').read_bytes(), b'fixture:frontend/src/main.ts')
        with patch.object(b, 'ROOT', destination):
            self.assertEqual(b.verify(self.directory)['applicationFingerprint'], self.manifest['applicationFingerprint'])

    def test_existing_materialization_target_is_never_overwritten(self):
        destination = Path(self.temp.name) / 'existing'
        destination.mkdir(mode=0o700)
        b.write_private(destination / 'valuable', b'preserve')
        with self.assertRaisesRegex(b.BackupError, 'new absolute'):
            b.materialize_application(self.directory, destination)
        self.assertEqual((destination / 'valuable').read_bytes(), b'preserve')

    def test_nonprivate_materialization_parent_refused(self):
        parent = Path(self.temp.name) / 'open'
        parent.mkdir(mode=0o755)
        parent.chmod(0o755)
        with self.assertRaisesRegex(b.BackupError, '0700'):
            b.materialize_application(self.directory, parent / 'target')

    def test_corrupt_application_refused_even_without_current_checkout_match(self):
        (self.directory / 'application/frontend/src/main.ts').write_text('corrupt')
        with self.assertRaisesRegex(b.BackupError, 'checksum mismatch'):
            b.verify(self.directory, require_current=False)

    def test_resealed_application_still_must_match_recorded_inventory(self):
        (self.directory / 'application/frontend/src/main.ts').write_text('corrupt')
        self.seal()
        with self.assertRaisesRegex(b.BackupError, 'inventory differs'):
            b.verify(self.directory, require_current=False)

    def test_resealed_inventory_still_must_match_source_fingerprint(self):
        path = self.directory / 'application/frontend/src/main.ts'
        path.write_text('corrupt')
        self.manifest['application']['files']['frontend/src/main.ts'] = {'size': path.stat().st_size, 'sha256': b.file_sha(path)}
        self.seal()
        with self.assertRaisesRegex(b.BackupError, 'fingerprint mismatch'):
            b.verify(self.directory, require_current=False)

    def test_missing_required_build_file_rejected(self):
        (self.directory / 'application/backend/pom.xml').unlink()
        self.manifest['application']['files'].pop('backend/pom.xml')
        self.seal()
        with self.assertRaisesRegex(b.BackupError, 'build inputs missing'):
            b.verify(self.directory, require_current=False)

    def test_unexpected_environment_file_rejected_even_when_resealed(self):
        b.write_private(self.directory / 'application/.env', b'not permitted')
        self.seal()
        with self.assertRaisesRegex(b.BackupError, 'Invalid archive file path'):
            b.verify(self.directory, require_current=False)

    def test_unsafe_paths_rejected(self):
        for name in ('/etc/passwd', '../escape', 'frontend/src/../../escape', 'frontend//src/main.ts',
                     'frontend/src/./main.ts', '.env', 'frontend/src/.env', 'frontend/src/.env.local',
                     'application/frontend/src/main.ts'):
            with self.subTest(name=name):
                self.assertFalse(b.application_path_allowed(name))

    def test_source_symlink_rejected(self):
        link = self.root / 'frontend/src/link.ts'
        link.symlink_to(self.root / 'frontend/src/main.ts')
        with self.assertRaisesRegex(b.BackupError, 'Symlink'):
            b.application_files()

    def test_backup_symlink_rejected(self):
        target = self.directory / 'application/frontend/src/main.ts'
        target.unlink()
        target.symlink_to(self.root / 'frontend/src/main.ts')
        with self.assertRaisesRegex(b.BackupError, 'Symlink'):
            b.verify(self.directory, require_current=False)

    def test_legacy_verify_preserved_but_no_false_version_recovery(self):
        import shutil
        shutil.rmtree(self.directory / 'application')
        self.manifest.pop('application')
        self.manifest['format'] = b.LEGACY_FORMAT
        self.seal()
        self.assertEqual(b.verify(self.directory)['format'], b.LEGACY_FORMAT)
        with self.assertRaisesRegex(b.BackupError, 'Legacy backup'):
            b.materialize_application(self.directory, Path(self.temp.name) / 'target')

    def test_policy_reports_cadence_and_retention_without_deletion(self):
        from datetime import datetime, timezone
        import shutil
        parent = Path(self.temp.name) / 'sets'
        parent.mkdir(mode=0o700)
        for name, stamp in [('jdy-old', '2026-08-01T00:00:00Z'), ('jdy-new', '2026-10-08T23:00:00Z')]:
            target = parent / name
            shutil.copytree(self.directory, target)
            data = json.loads((target / 'manifest.json').read_bytes())
            data['snapshotAt'] = stamp
            (target / 'manifest.json').write_bytes(b.canonical(data))
            (target / 'COMPLETE').write_text(b.file_sha(target / 'manifest.json'))
        result = b.policy_status(parent, datetime(2026, 10, 9, tzinfo=timezone.utc))
        self.assertTrue(result['ok'])
        self.assertTrue(result['metadataOnly'])
        self.assertEqual(result['latestSnapshotAgeSeconds'], 3600)
        self.assertEqual([x['pastRetention'] for x in result['sets']], [False, True])
        self.assertTrue((parent / 'jdy-old/database.dump').exists())
        self.assertFalse(result['policy']['automaticDeletion'])

    def test_policy_marks_missing_overdue_and_partial_sets_unhealthy(self):
        from datetime import datetime, timezone
        parent = Path(self.temp.name) / 'sets'
        parent.mkdir(mode=0o700)
        self.assertTrue(b.policy_status(parent)['overdue'])
        import shutil
        shutil.copytree(self.directory, parent / 'jdy-complete')
        result = b.policy_status(parent, datetime(2026, 10, 11, tzinfo=timezone.utc))
        self.assertTrue(result['overdue'])
        (parent / '.partial-jdy-interrupted').mkdir(mode=0o700)
        result = b.policy_status(parent, datetime(2026, 10, 9, 1, tzinfo=timezone.utc))
        self.assertFalse(result['ok'])
        self.assertEqual(result['incompleteSets'], 1)

    def test_future_snapshot_is_rejected_before_restore_connects(self):
        self.manifest['snapshotAt'] = '2099-01-01T00:00:00Z'
        self.seal()
        pg = Mock()
        with self.assertRaisesRegex(b.BackupError, 'Future backup timestamp'):
            b.restore(pg, self.directory, 'erp')
        pg.identity.assert_not_called()

    def test_materialization_cannot_mutate_its_source_backup_set(self):
        with self.assertRaisesRegex(b.BackupError, 'outside the backup set'):
            b.materialize_application(self.directory, self.directory / 'recovered')
        self.assertEqual(b.verify(self.directory)['format'], b.FORMAT)
        self.assertFalse((self.directory / 'recovered').exists())

    def test_policy_counts_wrong_metadata_types_instead_of_aborting(self):
        from datetime import datetime, timezone
        parent = Path(self.temp.name) / 'sets'
        parent.mkdir(mode=0o700)
        for index, malformed in enumerate([[], {'format': b.FORMAT, 'snapshotAt': None},
                                            {'format': b.FORMAT, 'snapshotAt': 123}]):
            directory = parent / ('jdy-bad-' + str(index))
            directory.mkdir(mode=0o700)
            b.write_private(directory / 'manifest.json', b.canonical(malformed))
            b.write_private(directory / 'COMPLETE', b.file_sha(directory / 'manifest.json').encode())
        result = b.policy_status(parent, datetime(2026, 10, 9, tzinfo=timezone.utc))
        self.assertFalse(result['ok'])
        self.assertEqual(result['invalidMetadataSets'], 3)

    def test_verify_wrong_manifest_type_is_controlled_error(self):
        (self.directory / 'manifest.json').write_bytes(b'[]')
        (self.directory / 'COMPLETE').write_text(b.file_sha(self.directory / 'manifest.json'))
        with self.assertRaisesRegex(b.BackupError, 'Invalid backup manifest'):
            b.verify(self.directory)


if __name__ == '__main__':
    unittest.main()

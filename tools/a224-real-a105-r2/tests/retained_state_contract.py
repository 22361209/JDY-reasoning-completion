"""Synthetic contract only: never invokes Docker, real private metadata, or preflight CLI."""
import contextlib
import copy
import importlib.util
import io
import json
import os
import pathlib
import stat
import types
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[1]

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

r = load('retained_contract_target', ROOT / 'retained-state.py')
pre = load('retained_preflight_target', ROOT / 'preflight.py')
post = load('retained_postflight_target', ROOT / 'postflight/verify-protection.py')

STAMP = '2026-10-19T02:10:00.000000000Z'

def fake_inventory():
    return {
        'containers': sorted([r.PG + ' ' + r.OWNER + '-pg running', r.REDIS + ' ' + r.OWNER + '-redis running']
            + [format(n, '064x') + ' fixture-c-' + str(n) + ' running' for n in range(1, 15)]),
        'volumes': sorted([r.OWNER + '-pg', r.OWNER + '-redis'] + ['fixture-v-' + str(n) for n in range(17)]),
        'networks': sorted([r.NETWORK + ' ' + r.OWNER + '-network']
            + [format(n + 100, '064x') + ' fixture-n-' + str(n) for n in range(9)]),
    }

def fake_container(role):
    cp, hp, target = (5432, 54275, '/var/lib/postgresql/data') if role == 'pg' else (6379, 63275, '/data')
    ports = {str(cp) + '/tcp': [{'HostIp': '127.0.0.1', 'HostPort': str(hp)}]}
    return {'id': r.PG if role == 'pg' else r.REDIS, 'name': '/' + r.OWNER + '-' + role,
        'image': r.IMAGES[role], 'created': STAMP, 'running': True, 'paused': False,
        'startedAt': STAMP, 'finishedAt': '0001-01-01T00:00:00Z', 'owner': r.OWNER,
        'networkMode': r.NETWORK, 'ports': ports, 'livePorts': copy.deepcopy(ports),
        'mounts': [{'type': 'volume', 'name': r.OWNER + '-' + role, 'target': target, 'rw': True}],
        'networks': [{'name': r.OWNER + '-network', 'id': r.NETWORK}]}

def fake_metadata():
    return [{'path': path, 'type': kind, 'uid': 501, 'mode': 0o700 if kind == 'directory' else 0o600,
             'dev': 1, 'ino': n + 1, 'nlink': 2 if kind == 'directory' else 1, 'bytes': 128,
             'mtimeNs': 1, 'ctimeNs': 1} for n, (path, kind) in enumerate(r.PRIVATE_PATHS)]

class FakeIO:
    def __init__(self):
        self.baseline = fake_inventory()
        self.inv = copy.deepcopy(self.baseline)
        self.calls = []
        self.counts = {}
        self.mutate = None
        self.meta = fake_metadata()
        self.cancelled = False
        self.fresh = True
        self.source_ok = True
        self.raw = {role: json.dumps(fake_container(role)) for role in ['pg', 'redis']}
        self.raw.update({role + '-volume': json.dumps({'name': r.OWNER + '-' + role, 'driver': 'local',
            'scope': 'local', 'created': STAMP, 'owner': r.OWNER}) for role in ['pg', 'redis']})
        self.raw['network'] = json.dumps({'id': r.NETWORK, 'name': r.OWNER + '-network', 'driver': 'bridge',
            'scope': 'local', 'created': STAMP, 'owner': r.OWNER,
            'members': [{'id': r.PG, 'name': r.OWNER + '-pg'}, {'id': r.REDIS, 'name': r.OWNER + '-redis'}]})

    def active(self):
        r.require(not self.cancelled, 'TIMEOUT')

    def binary(self):
        self.active()
        self.calls.append('binary')

    def historical(self):
        return {r.OLD_POST: {'runId': r.OLD_RUN, 'childClosed': True, 'childExitCode': 1,
            'candidatePass': False, 'databaseContentsRead': False, 'inventory': copy.deepcopy(self.baseline)},
            r.MANIFEST: {'syntheticOnly': True}}

    def original(self, manifest):
        self.calls.append('original')
        r.require(self.source_ok and manifest == {'syntheticOnly': True}, 'SOURCE_CHANGED')
        return {'sourceFilesVerified': 6343, 'originalHeadPreserved': True, 'originalStatusPreserved': True, 'originalWritten': False}

    def run(self, key):
        self.active()
        r.require(key in r.fixed_commands(), 'COMMAND_REFUSED')
        self.calls.append(key)
        self.counts[key] = self.counts.get(key, 0) + 1
        if self.mutate:
            self.mutate(self, key, self.counts[key])
        if key == 'daemon':
            return r.DAEMON + '\n'
        if key in self.inv:
            return '\n'.join(self.inv[key]) + '\n'
        if key.startswith('port-'):
            return self.raw.get(key, '')
        if key.startswith('image-'):
            return r.IMAGES[key[6:]] + '\n'
        return self.raw[key]

    def private_metadata(self):
        self.calls.append('private-metadata-only')
        if self.mutate:
            self.mutate(self, 'metadata', self.calls.count('private-metadata-only'))
        return copy.deepcopy(self.meta)

    def fresh_paths(self):
        self.calls.append('fresh-paths')
        r.require(self.fresh, 'FRESH_TARGET_REFUSED')

    def helper_sha(self):
        return 'a' * 64

class RetainedContracts(unittest.TestCase):
    def refused(self, operation, code=None):
        with self.assertRaises(Exception) as captured:
            operation()
        if code:
            self.assertEqual(str(captured.exception), code)

    def test_01_real_verifier_preflight_postflight_chain_preserves_unknown(self):
        fake = FakeIO()
        proof, inv = r.verify_retained(fake)
        self.assertEqual(proof['businessState'], 'UNKNOWN')
        self.assertIs(proof['reusable'], False)
        self.assertIs(proof['cleanupAuthorized'], False)
        self.assertEqual(inv, fake.baseline)
        preflight = pre.build_preflight(fake, proof)
        self.assertEqual(preflight['counts'], {'containers': 16, 'volumes': 19, 'networks': 10})
        self.assertIn('fresh-paths', fake.calls)
        self.assertTrue(all('port-' + str(p) in fake.calls for p in [54274, 63274, 18274, 15274]))
        final, _, added = post.check_retained_postflight(fake, preflight)
        self.assertEqual(final, proof)
        self.assertFalse(any(added.values()))
        fake.inv['containers'].append('f' * 64 + ' ' + r.NEW_OWNER + '-pg running')
        fake.inv['volumes'].append(r.NEW_OWNER + '-pg')
        fake.inv['networks'].append('e' * 64 + ' ' + r.NEW_OWNER + '-network')
        final, _, added = post.check_retained_postflight(fake, preflight)
        self.assertEqual(final, proof)
        self.assertEqual(len(added['containers']), 1)
        self.refused(lambda: pre.build_preflight(fake, proof), 'INVENTORY_CHANGED')

    def test_02_command_parameter_and_field_allowlists_and_safe_cli(self):
        commands = r.fixed_commands()
        for key in ['pg', 'redis', 'pg-volume', 'redis-volume', 'network']:
            self.assertIn('--format', commands[key])
            self.assertNotIn('Env', ' '.join(commands[key]))
            self.assertNotIn('Cmd', ' '.join(commands[key]))
            self.assertNotIn('Options', ' '.join(commands[key]))
        with patch.object(r.subprocess, 'run', side_effect=AssertionError('MUST_NOT_RUN')):
            self.refused(lambda: r.RealIO().run('inspect-secret'), 'COMMAND_REFUSED')
            for module in [r, pre, post]:
                output = io.StringIO()
                with contextlib.redirect_stdout(output):
                    self.assertEqual(module.main(['--private-root=/secret']), 1)
                value = json.loads(output.getvalue())
                self.assertEqual(value['code'], 'ARGUMENTS_REFUSED')
                self.assertNotIn('/secret', output.getvalue())
        self.assertEqual(len(r.PRIVATE_PATHS), 11)
        self.assertEqual(len(set(p for p, _ in r.PRIVATE_PATHS)), 11)

    def test_03_unknown_extra_duplicate_and_wrong_type_fields_refused(self):
        for change in ['extra', 'duplicate', 'numeric-rw', 'unknown-running', 'null-network']:
            with self.subTest(change=change):
                fake = FakeIO()
                c = fake_container('pg')
                if change == 'extra': c['Env'] = ['SECRET-CANARY']
                if change == 'numeric-rw': c['mounts'][0]['rw'] = 1
                if change == 'unknown-running': c['running'] = 'unknown'
                if change == 'null-network': c['networks'] = None
                fake.raw['pg'] = json.dumps(c)
                if change == 'duplicate': fake.raw['pg'] = fake.raw['pg'][:-1] + ',"owner":"SECRET-CANARY"}'
                self.refused(lambda: r.verify_retained(fake))
        self.refused(lambda: r.parse_json('{"field":NaN}'), 'JSON_REFUSED')

    def test_04_full_retained_identity_and_before_after_drift_refused(self):
        mutations = [lambda c: c.update(id='f' * 64), lambda c: c.update(image='sha256:' + 'f' * 64),
            lambda c: c.update(owner=r.NEW_OWNER), lambda c: c['ports']['5432/tcp'][0].update(HostIp='0.0.0.0'),
            lambda c: c['livePorts']['5432/tcp'][0].update(HostPort='54274'),
            lambda c: c['mounts'][0].update(name=r.NEW_OWNER + '-pg'),
            lambda c: c['networks'][0].update(id='f' * 64)]
        for n, mutate in enumerate(mutations):
            with self.subTest(field=n):
                fake = FakeIO(); c = fake_container('pg'); mutate(c); fake.raw['pg'] = json.dumps(c)
                self.refused(lambda: r.verify_retained(fake), 'RETAINED_IDENTITY_CHANGED')
        for target in ['pg', 'pg-volume', 'network']:
            with self.subTest(drift=target):
                fake = FakeIO()
                def drift(f, key, count):
                    if key == target and count == 2:
                        value = json.loads(f.raw[key]); value['created'] = '2026-10-19T02:11:00Z'; f.raw[key] = json.dumps(value)
                fake.mutate = drift
                self.refused(lambda: r.verify_retained(fake), 'RETAINED_IDENTITY_CHANGED')
        fake = FakeIO(); n = json.loads(fake.raw['network']); n['members'].append({'id': r.BACKEND, 'name': r.OWNER + '-a105'}); fake.raw['network'] = json.dumps(n)
        self.refused(lambda: r.verify_retained(fake), 'RETAINED_IDENTITY_CHANGED')

    def test_05_inventory_baseline_and_unknown_additions_refused(self):
        for scenario in ['missing', 'changed', 'backend', 'foreign', 'duplicate', 'midflight']:
            with self.subTest(scenario=scenario):
                fake = FakeIO()
                if scenario == 'missing': fake.inv['volumes'].pop()
                if scenario == 'changed': fake.inv['containers'][0] = fake.inv['containers'][0].replace('running', 'exited')
                if scenario == 'backend': fake.inv['containers'].append(r.BACKEND + ' ' + r.OWNER + '-a105 running')
                if scenario == 'foreign': fake.inv['volumes'].append(r.NEW_OWNER + '-pg-unapproved')
                if scenario == 'duplicate': fake.inv['volumes'].append(fake.inv['volumes'][0])
                if scenario == 'midflight':
                    fake.mutate = lambda f, key, count: f.inv['volumes'].pop() if key == 'volumes' and count == 2 else None
                self.refused(lambda: r.verify_retained(fake, allow_new_owned=True))
        fake = FakeIO(); fake.source_ok = False
        self.refused(lambda: r.verify_retained(fake), 'SOURCE_CHANGED')

    def test_06_private_metadata_only_ownership_identity_and_symlink_refused(self):
        for field, value in [('type', 'other'), ('uid', 502), ('mode', 0o644), ('nlink', 2), ('path', '/unapproved'), ('uid', 501.0)]:
            with self.subTest(field=field, value=value):
                fake = FakeIO(); fake.meta[-1][field] = value
                self.refused(lambda: r.verify_retained(fake), 'PRIVATE_METADATA_CHANGED')
        for field in ['ino', 'bytes', 'mtimeNs', 'ctimeNs']:
            with self.subTest(drift=field):
                fake = FakeIO()
                fake.mutate = lambda f, key, count: f.meta[-1].__setitem__(field, f.meta[-1][field] + 1) if key == 'metadata' and count == 2 else None
                self.refused(lambda: r.verify_retained(fake), 'RETAINED_IDENTITY_CHANGED')
        calls = []
        def open_directory(path, flags, **kwargs):
            self.assertTrue(flags & os.O_DIRECTORY)
            self.assertTrue(flags & os.O_NOFOLLOW)
            self.assertNotIn(path, ['login-credentials.json', 'database.password', 'a105-initial-hash.json', 'backend.properties', 'claim.json'])
            calls.append(path); return 31
        def fake_stat(path, **kwargs):
            self.assertIs(kwargs['follow_symlinks'], False)
            return types.SimpleNamespace(st_mode=stat.S_IFREG | 0o600, st_uid=501, st_dev=1, st_ino=1,
                st_nlink=1, st_size=3, st_mtime_ns=1, st_ctime_ns=1)
        with patch.object(r.os, 'open', side_effect=open_directory), patch.object(r.os, 'stat', side_effect=fake_stat), patch.object(r.os, 'close'), patch.object(r.os, 'read', side_effect=AssertionError('PRIVATE_READ_FORBIDDEN')):
            records = r.RealIO().private_metadata()
        self.assertEqual([x['path'] for x in records], [p for p, _ in r.PRIVATE_PATHS])
        self.assertTrue(calls)

    def test_07_receipt_requires_unknown_exact_state_and_fresh_target(self):
        proof, _ = r.verify_retained(FakeIO())
        for field, value in [('runId', r.OLD_RUN), ('reusable', True), ('businessState', 'CLEAN'), ('helperSha256', 'b' * 64)]:
            with self.subTest(field=field):
                altered = copy.deepcopy(proof); altered[field] = value
                self.refused(lambda: pre.build_preflight(FakeIO(), altered), 'RECEIPT_REFUSED')
        fake = FakeIO(); changed = copy.deepcopy(proof); changed['state']['retained']['privateMetadata'][-1]['ino'] += 1
        self.refused(lambda: pre.build_preflight(fake, changed), 'RETAINED_IDENTITY_CHANGED')
        fake = FakeIO(); fake.fresh = False
        self.refused(lambda: pre.build_preflight(fake, proof), 'FRESH_TARGET_REFUSED')
        for port in [18275, 15275, 54274, 63274, 18274, 15274]:
            with self.subTest(port=port):
                fake = FakeIO(); fake.raw['port-' + str(port)] = 'p123\n'
                self.refused(lambda: pre.build_preflight(fake, proof), 'OLD_PORT_BUSY' if port in [18275, 15275] else 'FRESH_TARGET_REFUSED')
        checked = []
        with patch.object(r.os.path, 'lexists', side_effect=lambda p: checked.append(p) or False):
            r.RealIO().fresh_paths()
        self.assertEqual(checked, ['/private/tmp/' + r.NEW_OWNER + suffix for suffix in ['', '-approval', '-credentials']])

    def test_08_finite_timeout_and_error_redaction_no_partial_proof(self):
        fake = FakeIO(); fake.cancelled = True
        self.refused(lambda: r.verify_retained(fake), 'TIMEOUT')
        self.assertFalse(fake.calls)
        with patch.object(r.time, 'monotonic', side_effect=[0, 121]):
            self.refused(lambda: r.RealIO().run('daemon'), 'TIMEOUT')
        # The actual CLI catch boundary receives an arbitrary secret-bearing failure.
        with patch.object(r, 'RealIO', side_effect=RuntimeError('SECRET-CANARY /private/path')), patch.object(r, 'write_exclusive', side_effect=AssertionError('MUST_NOT_WRITE')):
            output = io.StringIO()
            with contextlib.redirect_stdout(output): self.assertEqual(r.main([]), 1)
            result = json.loads(output.getvalue())
            self.assertEqual(result['code'], 'UNCLASSIFIED_FAILURE')
            self.assertNotIn('SECRET-CANARY', output.getvalue())
            self.assertNotIn('/private/path', output.getvalue())
            self.assertNotIn('state', result)

    def test_09_public_hash_uses_stable_nofollow_file_descriptor(self):
        calls = []
        before = types.SimpleNamespace(st_mode=stat.S_IFREG | 0o644, st_uid=501, st_dev=1, st_ino=1,
            st_nlink=1, st_size=3, st_mtime_ns=1, st_ctime_ns=1)
        def fake_open(path, flags, **kwargs):
            self.assertTrue(flags & os.O_NOFOLLOW); calls.append(path); return 41
        with patch.object(r.os, 'open', side_effect=fake_open), patch.object(r.os, 'fstat', return_value=before), patch.object(r.os, 'read', side_effect=[b'abc', b'']), patch.object(r.os, 'close'):
            self.assertEqual(r.sha('/synthetic-public'), r.digest(b'abc'))
        after = copy.copy(before); after.st_ctime_ns = 2
        with patch.object(r.os, 'open', side_effect=fake_open), patch.object(r.os, 'fstat', side_effect=[before, after]), patch.object(r.os, 'read', side_effect=[b'abc', b'']), patch.object(r.os, 'close'):
            self.refused(lambda: r.sha('/synthetic-public'), 'PUBLIC_FILE_REFUSED')
        self.assertEqual(calls.count('synthetic-public'), 2)

    def test_10_complete_frozen_public_allowlist_precedes_all_content_hashes(self):
        pins = [{'path': str(ROOT / rel), 'realpath': str(ROOT / rel), 'sha256': 'a' * 64, 'bytes': 1}
                for rel in post.FROZEN_RELATIVE]
        frozen = {'runId': r.RUN, 'packageRoot': str(ROOT), 'files': pins}
        called = []
        for scenario in ['private', 'missing', 'duplicate', 'root', 'realpath']:
            with self.subTest(scenario=scenario):
                value = copy.deepcopy(frozen)
                if scenario == 'private': value['files'][-1]['path'] = r.OLD_DIR + '/private/a105-initial-hash.json'
                if scenario == 'missing': value['files'].pop()
                if scenario == 'duplicate': value['files'][-1] = copy.deepcopy(value['files'][0])
                if scenario == 'root': value['packageRoot'] = r.OLD_DIR
                if scenario == 'realpath': value['files'][-1]['realpath'] = r.OLD_DIR + '/private/a105-initial-hash.json'
                self.refused(lambda: post.verify_frozen(value, lambda path: called.append(path)))
                self.assertFalse(called)

if __name__ == '__main__':
    unittest.main(verbosity=2)

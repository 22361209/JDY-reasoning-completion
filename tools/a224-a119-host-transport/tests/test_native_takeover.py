"""Only temporary fake files and an in-memory Docker/SQL substitute."""
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import tempfile
import types
import unittest
from unittest import mock

SOURCE = pathlib.Path(__file__).resolve().parents[1] / 'scripts/native_takeover.py'
spec = importlib.util.spec_from_file_location('native_takeover_contract', SOURCE)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
SECRET = 'FAKE_ONLY_' + 'x' * 32 + 'Z'


def identity(kind, obj):
    if kind == 'container':
        return {'id': obj['Id'], 'name': obj['Name'], 'created': obj['Created'], 'image': obj['Image'],
                'labels': obj['Config']['Labels'], 'mounts': obj['Mounts'], 'networkMode': obj['HostConfig']['NetworkMode'],
                'ports': obj['HostConfig']['PortBindings'], 'startedAt': obj['State']['StartedAt'],
                'running': obj['State']['Running'],
                'networks': {n: v['NetworkID'] for n, v in obj['NetworkSettings']['Networks'].items()}}
    proof = {'id': obj.get('Id', obj['Name']), 'name': obj['Name'],
             'created': obj.get('Created', obj.get('CreatedAt')), 'labels': obj['Labels'], 'driver': obj['Driver']}
    if kind == 'network':
        proof.update(internal=obj['Internal'], ipam=obj['IPAM'], options=obj['Options'])
    else:
        proof.update(mountpoint=obj['Mountpoint'], options=obj['Options'], scope=obj['Scope'])
    return proof


def write(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(value if isinstance(value, str) else json.dumps(value))


def result(text='', code=0, err=''):
    return types.SimpleNamespace(returncode=code, stdout=text, stderr=err)


class FakeNative:
    def __init__(self):
        self.external = {'docker': {'socket': m.SOCKET, 'daemonId': m.DAEMON},
                         'images': {'postgres:16': m.IMAGES['pg'], 'redis:7': m.IMAGES['redis']}}
        self.records, self.calls, self.mutations = [], [], []
        self.db = {'systemIdentifier': '7000000000000000000', 'databaseOid': '16384',
                   'database': 'a119_owned', 'currentUser': 'isolatedrole'}
        self.sql_extra = {}
        self.redis_info = '# Keyspace\r\n'
        self.positive, self.negative, self.capability = '1\n', 'AUTH_REJECTED\n', 'PERL_CORE_READY\n'
        self.negative_code, self.remove_failure = 0, False
        self.hba = [self.rule(1, '127.0.0.1', '255.255.255.255', 'trust'),
                    self.rule(2, '::1', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'trust'),
                    self.rule(3, '0.0.0.0', '0.0.0.0', 'scram-sha-256')]
        self.objects = {}
        labels = {'a119.owner': m.OLD_OWNER}
        self.objects[m.NETWORK] = {'Id': m.NETWORK, 'Name': m.PREFIX + '-net', 'Created': 'fixed-created',
            'Labels': labels.copy(), 'Driver': 'bridge', 'Internal': True, 'IPAM': {'Driver': 'default'}, 'Options': {},
            'Containers': {m.PG: {'IPv4Address': '172.29.0.2/16'}, m.REDIS: {'IPv4Address': '172.29.0.3/16'}}}
        for role, cid, host in (('pg', m.PG, '172.29.0.2'), ('redis', m.REDIS, '172.29.0.3')):
            name = m.PREFIX + '-' + role
            destination = '/var/lib/postgresql/data' if role == 'pg' else '/data'
            self.objects[name] = {'Name': name, 'CreatedAt': 'fixed-created', 'Labels': labels.copy(),
                                  'Driver': 'local', 'Mountpoint': '/fake/' + name, 'Options': None, 'Scope': 'local'}
            self.objects[cid] = {'Id': cid, 'Name': '/' + name, 'Created': 'fixed-created', 'Image': m.IMAGES[role],
                'Config': {'Labels': labels.copy(), 'Env': ['POSTGRES_USER=isolatedrole', 'POSTGRES_DB=a119_owned',
                                                          'POSTGRES_PASSWORD=' + SECRET] if role == 'pg' else []},
                'Mounts': [{'Name': name, 'Type': 'volume', 'RW': True, 'Destination': destination}],
                'HostConfig': {'NetworkMode': m.NETWORK, 'PortBindings':
                    {('5432/tcp' if role == 'pg' else '6379/tcp'): [{'HostIp': '127.0.0.1', 'HostPort': str(m.PORTS[role])}]}},
                'State': {'StartedAt': 'fixed-started', 'Running': True},
                'NetworkSettings': {'Networks': {m.PREFIX + '-net': {'NetworkID': m.NETWORK, 'IPAddress': host}}}}
        self.inventory = {'container': {'base-c-' + str(i) for i in range(8)} | {m.PG, m.REDIS},
                          'volume': {'base-v-' + str(i) for i in range(11)} | {m.PREFIX + '-pg', m.PREFIX + '-redis'},
                          'network': {'base-n-' + str(i) for i in range(6)} | {m.NETWORK}}

    @staticmethod
    def rule(number, address, mask, method):
        return {'rule_number': number, 'type': 'host', 'database': ['all'], 'user_name': ['all'],
                'address': address, 'netmask': mask, 'auth_method': method, 'error': None}

    def daemon(self):
        self.calls.append(('daemon',))

    def inspect(self, kind, key):
        self.calls.append(('inspect', kind, key))
        return copy.deepcopy(self.objects[key])

    def sets(self):
        return copy.deepcopy(self.inventory)

    def check(self, kind, key):
        rows = [r for r in self.records if r['kind'] == kind and r['identity']['id'] == key]
        if len(rows) != 1 or identity(kind, self.objects[key]) != rows[0]['identity']:
            raise RuntimeError('FAKE_RESOURCE_DRIFT_' + SECRET)

    def database_identity(self):
        return copy.deepcopy(self.db)

    def owned_exec(self, cid, *args, okay=True):
        self.check('container', cid)
        self.calls.append(('exec', cid, args))
        if args[0] == '/usr/bin/perl':
            return result(self.capability)
        if args[0] == 'redis-cli':
            return result(self.redis_info)
        if args[0] == 'sh':
            if args[2] == m.POSITIVE_AUTH_SCRIPT:
                return result(self.positive)
            return result(self.negative, self.negative_code)
        if args[0] != 'psql':
            raise AssertionError('unexpected fake command')
        sql = args[-1]
        if sql == m.BOOTSTRAP_SQL:
            db = args[args.index('-d') + 1]
            value = {'schemas': ['public'], 'relations': 0, 'functions': 0,
                     'extensions': ['pgcrypto', 'plpgsql'] if db == 'a119_owned' else ['plpgsql'],
                     'databases': ['a119_owned', 'postgres', 'template0', 'template1'],
                     'roles': ['isolatedrole'], 'owner': 'isolatedrole', 'superuser': True,
                     'otherClients': 0, 'prepared': 0}
            value.update(self.sql_extra)
            return result(json.dumps(value))
        if sql == m.HBA_SQL:
            return result(json.dumps(self.hba))
        if sql == 'SELECT 1;':
            return result(self.positive)
        if sql.startswith("SELECT json_build_object('clients'"):
            return result('{"clients":0,"prepared":0}')
        raise AssertionError('unexpected fake SQL')

    def docker(self, *args, okay=True):
        kind, action = args[:2]
        key = args[-1]
        if action == 'inspect' and key not in self.objects:
            return result('', 1, 'No such object')
        self.mutations.append(args)
        if self.remove_failure and action == 'rm':
            raise RuntimeError('arbitrary secret ' + SECRET)
        if action == 'stop':
            self.objects[key]['State']['Running'] = False
        elif action == 'rm':
            del self.objects[key]
            self.inventory[kind].remove(key)
        else:
            raise AssertionError('unexpected mutation')
        return result()


class TakeoverContracts(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='a119-takeover-fake-')
        base = pathlib.Path(self.temporary.name).resolve()
        self.old, self.new = base / 'old', base / 'new'
        self.old.mkdir(mode=0o700)
        self.new.mkdir(mode=0o700)
        self.patches = [mock.patch.object(m, 'OLD', self.old), mock.patch.object(m, 'NEW', self.new)]
        for patch in self.patches:
            patch.start()
        self.native = FakeNative()
        self.api = types.SimpleNamespace(OWNED=self.new, PORTS=m.PORTS.copy(), resource_identity=identity,
                                         write_new=write, command=lambda args: result('', 1))
        self.private = {'JDY_DB_URL': 'jdbc:postgresql://127.0.0.1:54278/a119_owned',
                        'JDY_DB_USERNAME': 'isolatedrole', 'JDY_DB_PASSWORD': SECRET,
                        'JDY_REDIS_HOST': '127.0.0.1', 'JDY_REDIS_PORT': '63278'}
        write(self.old / 'private.env', self.private)
        write(self.old / 'postgres.private.env', 'POSTGRES_USER=isolatedrole\nPOSTGRES_DB=a119_owned\nPOSTGRES_PASSWORD=' + SECRET + '\n')
        write(self.old / 'maven.stdout.log', 'FAKE_ONLY historical failure ' + SECRET)
        self.make_journals()
        exit_row = {'exitCode': 1, 'childWaitCompleted': True, 'processGroupEmpty': True,
                    'outputDescriptorsClosed': True, 'cancelledOrTimedOut': False}
        data = json.dumps(exit_row).ljust(292)
        write(self.old / 'exit.json', data)
        self.exit_patch = mock.patch.object(m, 'EXIT_SHA', hashlib.sha256(data.encode()).hexdigest())
        self.exit_patch.start()

    def tearDown(self):
        self.exit_patch.stop()
        for patch in reversed(self.patches):
            patch.stop()
        self.temporary.cleanup()

    def make_journals(self):
        rows = []
        for kind, role, key in (('network', None, m.NETWORK), ('volume', 'pg', m.PREFIX + '-pg'),
                               ('volume', 'redis', m.PREFIX + '-redis'), ('container', 'pg', m.PG),
                               ('container', 'redis', m.REDIS)):
            rows.append({'kind': 'CREATE_INTENT', 'resourceKind': kind,
                         'argsSha256': hashlib.sha256(json.dumps(m._creation_args(kind, role)).encode()).hexdigest()})
            proof = identity(kind, self.native.objects[key])
            if kind == 'container':
                created = copy.deepcopy(proof)
                created.update(running=False, startedAt='0001-01-01T00:00:00Z', networks={})
                rows += [{'kind': 'CREATED', 'resource': {'kind': kind, 'identity': created}},
                         {'kind': 'STARTED', 'resource': {'kind': kind, 'identity': proof}}]
            else:
                rows.append({'kind': 'CREATED', 'resource': {'kind': kind, 'identity': proof}})
        rows.append({'kind': 'DATABASE_BOUND', 'database': self.native.db, 'redisDbSize': 0})
        for i, row in enumerate(rows):
            write(self.old / ('journal-%04d.json' % i), row)

    def prepare(self):
        return m.prepare_takeover(self.native, self.api)

    def authorized(self):
        self.prepare()
        self.native.cleanup_authorized = self.native.relay_closed = True

    def test_exact_takeover_and_two_generation_cleanup_no_historical_rewrite(self):
        before = (self.old / 'maven.stdout.log').read_bytes()
        self.assertEqual(self.prepare(), self.private)
        self.assertEqual(self.native.relay_targets['redis'], {'containerId': m.PG, 'host': '172.29.0.3', 'port': 6379})
        self.native.assert_relay_targets()
        self.assertEqual(self.native.public_takeover['journalRecordsVerified'], 13)
        self.assertFalse(self.native.public_takeover['originalCreationBaselineAvailable'])
        self.assertNotIn(SECRET, json.dumps(self.native.public_takeover))
        self.assertEqual(self.native.mutations, [])
        snapshot = self.new / 'takeover-snapshot.json'
        self.assertEqual(snapshot.stat().st_mode & 0o777, 0o600)
        self.assertEqual(len([c for c in self.native.calls if c[0] == 'exec' and c[2][0] == 'sh']), 2)
        self.native.cleanup_authorized = self.native.relay_closed = True
        receipt = m.cleanup_takeover(self.native, self.api)
        self.assertEqual(receipt['credentialFilesRemoved'], 4)
        self.assertFalse(receipt['allPrivateSecretsErased'])
        self.assertEqual((self.old / 'maven.stdout.log').read_bytes(), before)
        self.assertFalse((self.new / 'cleanup.json').exists())  # main owns receipt persistence
        for root in (self.old, self.new):
            for name in m.CREDENTIAL_NAMES:
                self.assertFalse((root / name).exists())

    def test_journal_order_rejected_before_credentials_or_resource_access(self):
        path = self.old / 'journal-0000.json'
        path.write_text('{"kind":"CREATED"}')
        with mock.patch.object(m, '_private_credentials', side_effect=AssertionError('must not read')):
            with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_CREATE_INTENT$'):
                self.prepare()
        self.assertEqual(self.native.calls, [])

    def test_extra_journal_or_wrong_exit_rejected_before_resources(self):
        write(self.old / 'journal-0013.json', {})
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_JOURNAL_COUNT'):
            self.prepare()
        (self.old / 'journal-0013.json').unlink()
        (self.old / 'exit.json').write_text('{}')
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_OLD_EXIT'):
            self.prepare()
        self.assertEqual(self.native.calls, [])

    def test_exact_owner_start_and_mount_identity_drift_rejected(self):
        for field, value in (('Image', 'wrong-image'), ('Name', '/wrong-owner')):
            with self.subTest(field=field):
                saved = self.native.objects[m.PG][field]
                self.native.objects[m.PG][field] = value
                with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_RESOURCE_DRIFT$'):
                    self.prepare()
                self.native.objects[m.PG][field] = saved
        self.assertFalse((self.new / 'private.env').exists())

    def test_credentials_pair_and_live_environment_must_match_without_leak(self):
        self.native.objects[m.PG]['Config']['Env'][-1] += 'wrong'
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_CONTAINER_CREDENTIAL$') as raised:
            self.prepare()
        self.assertNotIn(SECRET, str(raised.exception))
        self.assertFalse((self.new / 'private.env').exists())

    def test_private_file_symlink_hardlink_public_mode_and_parent_mode_refused(self):
        path = self.old / 'private.env'
        path.chmod(0o644)
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_FILE_PRIVATE'):
            m._read(path)
        path.chmod(0o600)
        os.link(path, self.old / 'linked')
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_FILE_PRIVATE'):
            m._read(path)
        (self.old / 'linked').unlink()
        (self.old / 'symlink').symlink_to(path)
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_FILE_PATH'):
            m._read(self.old / 'symlink')
        self.old.chmod(0o755)
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_DIRECTORY'):
            m._read(path)

    def test_fstat_identity_change_during_private_read_refused(self):
        original = m.os.fstat
        calls = 0
        def changed(fd):
            nonlocal calls
            info = original(fd)
            calls += 1
            if calls == 2:
                values = {k: getattr(info, k) for k in dir(info) if k.startswith('st_')}
                values['st_ino'] += 1
                return types.SimpleNamespace(**values)
            return info
        with mock.patch.object(m.os, 'fstat', side_effect=changed):
            with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_FILE_CHANGED'):
                m._read(self.old / 'private.env')

    def test_bootstrap_rejects_tables_extra_roles_schemas_databases_or_active_work(self):
        for field, value in (('relations', 1), ('functions', 1), ('roles', ['isolatedrole', 'extra']),
                             ('schemas', ['public', 'tenant_x']), ('prepared', 1), ('otherClients', 1),
                             ('databases', ['a119_owned', 'extra']), ('extensions', ['plpgsql'])):
            with self.subTest(field=field):
                self.native.sql_extra = {field: value}
                with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_DATABASE_NOT_BOOTSTRAP$'):
                    self.prepare()
        self.assertFalse((self.new / 'private.env').exists())

    def test_all_redis_databases_empty_not_just_database_zero(self):
        self.native.redis_info = '# Keyspace\r\ndb15:keys=1,expires=0,avg_ttl=0\r\n'
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_REDIS_NOT_EMPTY$'):
            self.prepare()

    def test_first_matching_bridge_hba_requires_password(self):
        self.native.hba.insert(2, self.native.rule(3, '172.29.0.2', '255.255.255.255', 'trust'))
        self.native.hba[-1]['rule_number'] = 4
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_HBA_NOT_PASSWORD$'):
            self.prepare()
        self.assertFalse(any(c[0] == 'exec' and c[2][0] == 'sh' for c in self.native.calls))

    def test_negative_password_must_prove_auth_rejection_not_network_failure(self):
        self.native.negative, self.native.negative_code = '', 71
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_PASSWORD_NEGATIVE$'):
            self.prepare()
        executions = [c[2] for c in self.native.calls if c[0] == 'exec']
        self.assertEqual(len([c for c in executions if c[0] == 'sh' and c[2] == m.NEGATIVE_AUTH_SCRIPT]), 1)
        self.assertTrue(all(SECRET not in ' '.join(c) for c in executions))
        self.assertFalse((self.new / 'private.env').exists())

    def test_relay_capability_requires_exact_perl_and_core_modules(self):
        self.native.capability = 'unexpected ' + SECRET
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_RELAY_CAPABILITY$'):
            self.prepare()
        call = [c for c in self.native.calls if c[0] == 'exec' and c[2][0] == '/usr/bin/perl'][0]
        self.assertIn('-MFcntl=F_GETFL,F_SETFL,O_NONBLOCK', call[2])
        self.assertIn('-MErrno=EAGAIN,EWOULDBLOCK,EINTR', call[2])
        self.assertIn('v5.40.1', call[2][-1])

    def test_both_relay_bridge_targets_are_guarded_after_takeover(self):
        self.prepare()
        self.native.objects[m.REDIS]['NetworkSettings']['Networks'][m.PREFIX + '-net']['IPAddress'] = '172.29.0.4'
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_BRIDGE_ATTACHMENT'):
            self.native.assert_relay_targets()

    def test_cleanup_needs_strict_pass_and_closed_relay_before_any_mutation(self):
        self.prepare()
        self.native.cleanup_authorized = True
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_CLEANUP_NOT_AUTHORIZED$'):
            m.cleanup_takeover(self.native, self.api)
        self.assertEqual(self.native.mutations, [])

    def test_cleanup_credential_drift_refused_before_resource_mutation(self):
        self.authorized()
        (self.old / 'private.env').write_text('{}')
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_PRIVATE_IDENTITY_DRIFT$'):
            m.cleanup_takeover(self.native, self.api)
        self.assertEqual(self.native.mutations, [])
        self.assertTrue((self.new / 'private.env').exists())

    def test_cleanup_unknown_does_not_claim_success_or_remove_credentials(self):
        self.authorized()
        self.native.remove_failure = True
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_CLEANUP_UNKNOWN_RETAIN$') as raised:
            m.cleanup_takeover(self.native, self.api)
        self.assertNotIn(SECRET, str(raised.exception))
        self.assertTrue((self.old / 'private.env').exists())
        self.assertTrue((self.new / 'private.env').exists())

    def test_prepare_is_single_use_and_unexpected_error_has_fixed_public_code(self):
        self.prepare()
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_SCOPE$'):
            self.prepare()
        with mock.patch.object(self.native, 'daemon', side_effect=ValueError(SECRET)):
            self.native._takeover_prepared = False
            with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_UNKNOWN_RETAIN$') as raised:
                self.prepare()
        self.assertNotIn(SECRET, str(raised.exception))

    def fake_engine(self):
        calls = []
        paths = {'/v1.45/containers/' + m.PG + '/json': m.PG,
                 '/v1.45/containers/' + m.REDIS + '/json': m.REDIS,
                 '/v1.45/networks/' + m.NETWORK: m.NETWORK,
                 '/v1.45/volumes/' + m.PREFIX + '-pg': m.PREFIX + '-pg',
                 '/v1.45/volumes/' + m.PREFIX + '-redis': m.PREFIX + '-redis'}
        def request(method, path):
            self.assertEqual(method, 'GET')
            calls.append(path)
            if path == '/v1.45/info':
                return {'ID': m.DAEMON}
            self.assertIn(path, paths)
            return copy.deepcopy(self.native.objects[paths[path]])
        return types.SimpleNamespace(json=request, calls=calls)

    def test_fast_engine_uses_exact_seven_readonly_paths_without_cli(self):
        self.prepare()
        engine = self.fake_engine()
        old_calls = len(self.native.calls)
        self.native.assert_relay_targets(engine)
        self.assertEqual(len(self.native.calls), old_calls)
        self.assertEqual(len(engine.calls), 7)
        self.assertEqual(engine.calls[0], '/v1.45/info')
        self.assertEqual(engine.calls[-1], '/v1.45/info')
        self.assertIn('/v1.45/containers/' + m.REDIS + '/json', engine.calls)

    def test_fast_engine_rejects_daemon_resource_and_ip_drift(self):
        self.prepare()
        engine = self.fake_engine()
        with mock.patch.object(engine, 'json', return_value={'ID': 'different'}):
            with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_DAEMON_DRIFT'):
                self.native.assert_relay_targets(engine)
        self.native.objects[m.REDIS]['Image'] = 'wrong'
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_RESOURCE_DRIFT'):
            self.native.assert_relay_targets(engine)
        self.native.objects[m.REDIS]['Image'] = m.IMAGES['redis']
        self.native.objects[m.REDIS]['NetworkSettings']['Networks'][m.PREFIX + '-net']['IPAddress'] = '172.29.0.4'
        with self.assertRaisesRegex(RuntimeError, 'TAKEOVER_BRIDGE_ATTACHMENT'):
            self.native.assert_relay_targets(engine)

    def test_cleanup_rejects_replaced_parent_directory_with_same_files(self):
        self.authorized()
        moved = self.old.with_name('old-moved')
        self.old.rename(moved)
        self.old.mkdir(mode=0o700)
        for path in moved.iterdir():
            path.rename(self.old / path.name)
        with self.assertRaisesRegex(RuntimeError, '^TAKEOVER_DIRECTORY_DRIFT$'):
            m.cleanup_takeover(self.native, self.api)
        self.assertEqual(self.native.mutations, [])


if __name__ == '__main__':
    unittest.main(verbosity=2)

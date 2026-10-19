"""New isolated contracts: in-memory API only; no resource or private-file IO."""
import copy
import hashlib
import importlib.util
import json
import pathlib
import stat
import types
import unittest
from unittest.mock import patch

SOURCE = pathlib.Path(__file__).resolve().parents[1] / 'scripts/fresh_native.py'
SPEC = importlib.util.spec_from_file_location('a119_fresh_native_contract', SOURCE)
N = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(N)
STAMP = '2026-10-19T04:30:00.000000000Z'
START = '2026-10-19T04:30:01.000000000Z'
FINISH = '2026-10-19T04:30:02.000000000Z'
ZERO = '0001-01-01T00:00:00Z'
PROOF = {'systemIdentifier': '7538217605698000001', 'databaseOid': '16384',
         'database': 'a119_owned', 'currentUser': 'isolatedrole'}
SECRET = 'A' * 43


class MemoryIO:
    def __init__(self):
        self.OWNED, self.RUN_ID, self.PORTS = N.OWNED, N.RUN_ID, copy.deepcopy(N.PORTS)
        self.DOCKER, self.DOCKER_HOST, self.ENV = N.DOCKER, N.DOCKER_HOST, {}
        self.expected_inventory = {
            'container': ['%064x' % (i + 1) for i in range(18)],
            'volume': ['baseline-volume-%02d' % i for i in range(21)],
            'network': ['%064x' % (i + 101) for i in range(11)]}
        self.external = {'docker': {'socket': N.DOCKER_HOST, 'daemonId': N.DAEMON_ID},
                         'images': {'postgres:16': N.IMAGES['pg'], 'redis:7': N.IMAGES['redis']}}
        self.resources = {'container': {}, 'volume': {}, 'network': {}}
        self.files, self.inodes, self.events, self.timeouts = {}, {}, [], []
        self.claim = {'status': 'CONSUMED_NO_AUTOMATIC_RETRY', 'runId': N.RUN_ID}
        self.before_command = self.after_command = self.on_write = None
        self.cancelled, self.now, self.command_seconds = False, 0.0, 0.0
        self.proof, self.system_id, self.daemon_id = copy.deepcopy(PROOF), PROOF['systemIdentifier'], N.DAEMON_ID
        self.ready, self.extra_inventory, self.identities = True, {}, {}

    @staticmethod
    def require(value, code):
        if not value:
            raise RuntimeError(code)

    @staticmethod
    def digest(value):
        return hashlib.sha256(value).hexdigest()

    def assert_active(self):
        if self.cancelled:
            raise RuntimeError('SYNTHETIC_CANCELLED_SECRET_DETAIL')

    def read_json(self, path):
        assert path == pathlib.Path(str(N.OWNED) + '-approval') / 'claim.json'
        self.events.append(('read_claim', str(path)))
        return copy.deepcopy(self.claim)

    def write_new(self, path, value):
        assert path.parent == N.OWNED
        assert path not in self.files
        data = value if isinstance(value, str) else json.dumps(value, sort_keys=True) + '\n'
        self.files[path] = data.encode()
        self.inodes[path] = 1000 + len(self.inodes)
        self.events.append(('durable_write', (str(path), copy.deepcopy(value))))
        if self.on_write:
            self.on_write(path, value)

    def file_identity(self, path):
        assert path.parent == N.OWNED and path.name in N.CREDENTIAL_NAMES
        assert path in self.files
        return self.identities.get(path.name, {'dev': 1, 'ino': self.inodes[path], 'uid': 501,
            'mode': stat.S_IFREG | 0o600, 'size': len(self.files[path]), 'sha256': self.digest(self.files[path])})

    def clean(self, path):
        assert path.parent == N.OWNED and path.name in N.CREDENTIAL_NAMES
        def unlink():
            assert path in self.files
            self.events.append(('unlink', str(path)))
            del self.files[path]
        return types.SimpleNamespace(unlink=unlink)

    def sleep(self, seconds):
        assert 0 <= seconds <= 1
        self.now += seconds

    def _journal(self):
        return [v for _, v in [event[1] for event in self.events if event[0] == 'durable_write']
                if type(v) is dict and 'kind' in v]

    def _members(self):
        return [{'id': row['id'], 'name': row['name'][1:]}
                for row in self.resources['container'].values() if row['running']]

    def _create(self, kind, args):
        assert self._journal()[-1]['kind'] == 'CREATE_INTENT'
        if kind == 'network':
            key, name = 'a1' * 32, args[-1]
            row = {'id': key, 'name': name, 'created': STAMP, 'owner': N.RUN_ID,
                   'driver': 'bridge', 'scope': 'local', 'internal': False, 'members': []}
            assert '--internal' not in args
        elif kind == 'volume':
            key = name = args[-1]
            row = {'id': key, 'name': name, 'created': STAMP, 'owner': N.RUN_ID, 'driver': 'local', 'scope': 'local'}
        else:
            name = args[args.index('--name') + 1]
            role = 'pg' if name.endswith('-pg') else 'redis'
            key = ('b1' if role == 'pg' else 'c1') * 32
            cp, target = (5432, '/var/lib/postgresql/data') if role == 'pg' else (6379, '/data')
            assert args[args.index('--publish') + 1] == '127.0.0.1:%s:%s' % (N.PORTS[role], cp)
            assert args[args.index('--network') + 1] == 'a1' * 32
            assert '--pull=never' in args and '--privileged' not in args
            row = {'id': key, 'name': '/' + name, 'created': STAMP, 'image': N.IMAGES[role], 'owner': N.RUN_ID,
                'networkMode': 'a1' * 32, 'ports': {str(cp) + '/tcp': [{'HostIp': '127.0.0.1', 'HostPort': str(N.PORTS[role])}]},
                'livePorts': {}, 'status': 'created', 'running': False, 'paused': False, 'startedAt': ZERO, 'finishedAt': ZERO,
                'mounts': [{'type': 'volume', 'name': 'a119-' + N.RUN_ID + '-' + role, 'target': target, 'rw': True}],
                'networks': [{'name': 'a119-' + N.RUN_ID + '-net', 'id': ''}]}
        assert key not in self.resources[kind] and key not in self.expected_inventory[kind]
        self.resources[kind][key] = row
        return key + '\n'

    def command(self, args, timeout=60):
        assert 0 < timeout <= 20
        assert all(type(value) is str for value in args)
        self.timeouts.append(timeout)
        self.events.append(('command', copy.deepcopy(args)))
        if self.before_command:
            self.before_command(args)
        self.now += self.command_seconds
        result = types.SimpleNamespace(stdout='', stderr='', returncode=0)
        if args[0] == '/usr/sbin/lsof':
            assert args[1:] in [['-nP', '-iTCP:' + str(port), '-sTCP:LISTEN', '-Fp'] for port in N.PORTS.values()]
            result.returncode = 0 if any(r['running'] for r in self.resources['container'].values()) else 1
            result.stdout = 'p999\n' if result.returncode == 0 else ''
        else:
            assert args[:5] == [N.DOCKER, '--host', N.DOCKER_HOST, '--config', str(N.OWNED / 'docker-config')]
            cmd = args[5:]
            if cmd == ['info', '--format', '{{.ID}}']:
                result.stdout = self.daemon_id + '\n'
            elif cmd in [['ps', '-aq', '--no-trunc'], ['volume', 'ls', '-q'], ['network', 'ls', '-q', '--no-trunc']]:
                kind = 'container' if cmd[0] == 'ps' else cmd[0]
                ids = set(self.expected_inventory[kind]) | set(self.resources[kind]) | set(self.extra_inventory.get(kind, []))
                result.stdout = '\n'.join(sorted(ids)) + '\n'
            elif len(cmd) == 5 and cmd[1:3] == ['inspect', '--format']:
                kind, key = cmd[0], cmd[-1]
                assert cmd[3] == {'image': N.IMAGE_FORMAT, 'container': N.CONTAINER_FORMAT,
                                 'volume': N.VOLUME_FORMAT, 'network': N.NETWORK_FORMAT}[kind]
                assert '.Env' not in cmd[3] and '{{json .}}' not in cmd[3]
                if kind == 'image':
                    assert key in N.IMAGES.values()
                    row = {'id': key, 'os': 'linux', 'architecture': 'arm64'}
                else:
                    assert key not in self.expected_inventory[kind]
                    row = copy.deepcopy(self.resources[kind][key])
                    if kind == 'network':
                        row['members'] = self._members()
                result.stdout = json.dumps(row)
            elif cmd[:2] in [['network', 'create'], ['volume', 'create'], ['container', 'create']]:
                result.stdout = self._create(cmd[0], cmd)
            elif cmd[:2] in [['container', 'start'], ['container', 'stop']]:
                row = self.resources['container'][cmd[-1]]
                assert self._journal()[-1]['kind'] == 'TRANSITION_INTENT'
                if cmd[1] == 'start':
                    assert row['status'] == 'created'
                    row.update(status='running', running=True, startedAt=START, livePorts=copy.deepcopy(row['ports']))
                    row['networks'][0]['id'] = 'a1' * 32
                else:
                    assert cmd[2:4] == ['--time', '20'] and row['status'] == 'running'
                    row.update(status='exited', running=False, finishedAt=FINISH, livePorts={})
                    row['networks'][0]['id'] = ''
                result.stdout = row['id'] + '\n'
            elif len(cmd) == 3 and cmd[1] == 'rm':
                kind, key = cmd[0], cmd[-1]
                assert key not in self.expected_inventory[kind]
                assert self._journal()[-1]['kind'] == 'DELETE_INTENT'
                if kind == 'container':
                    assert not self.resources[kind][key]['running']
                del self.resources[kind][key]
                result.stdout = key + '\n'
            elif cmd[:2] == ['container', 'exec']:
                row = self.resources['container'][cmd[2]]
                assert row['running']
                actual = cmd[3:]
                if actual[:1] == ['pg_isready']:
                    result.returncode = 0 if self.ready else 1
                elif actual == ['redis-cli', 'PING']:
                    result.stdout, result.returncode = ('PONG\n', 0) if self.ready else ('', 1)
                elif actual == ['redis-cli', 'DBSIZE']:
                    result.stdout = '0\n'
                elif actual == ['pg_controldata', '-D', '/var/lib/postgresql/data']:
                    result.stdout = 'Database system identifier:           ' + self.system_id + '\n'
                else:
                    assert actual[:4] == ['sh', '-c', 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"', '--']
                    assert actual[4] == 'psql' and actual[-1] in [N.IDENTITY_SQL, N.EXTENSION_SQL]
                    result.stdout = json.dumps(self.proof) if actual[-1] == N.IDENTITY_SQL else 'CREATE EXTENSION\n'
            else:
                raise AssertionError('UNEXPECTED_SYNTHETIC_COMMAND')
        if self.after_command:
            self.after_command(args, result)
        return result

    def deletes(self):
        return [args for event, args in self.events if event == 'command' and len(args) > 6 and args[6] == 'rm']

    def creates(self):
        return [args for event, args in self.events if event == 'command' and len(args) > 6 and args[6] == 'create']


class Contracts(unittest.TestCase):
    def fixture(self):
        io = MemoryIO()
        patches = [patch.object(N.time, 'monotonic', lambda: io.now), patch.object(N.time, 'sleep', io.sleep),
                   patch.object(N.secrets, 'token_urlsafe', lambda n: SECRET)]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)
        return io, N.Native(io.external, io)

    def refused(self, native, operation, expected):
        with self.assertRaisesRegex(RuntimeError, '^' + expected + '$'):
            operation()
        self.assertTrue(native.unknown)

    @staticmethod
    def authorize(native):
        native.cleanup_authorized = native.probe_closed = native.maven_closed = True

    def test_01_fresh_lifecycle_and_stopped_ports(self):
        io, native = self.fixture()
        private = native.provision()
        self.assertEqual(set(private), {'JDY_DB_URL', 'JDY_DB_USERNAME', 'JDY_DB_PASSWORD', 'JDY_REDIS_HOST', 'JDY_REDIS_PORT'})
        self.assertEqual(private['JDY_DB_PASSWORD'], SECRET)
        self.assertEqual(io.files[N.OWNED / 'database.password'], (SECRET + '\n').encode())
        self.assertEqual(native.database_proof, PROOF)
        self.assertEqual([row['stage'] for row in native.public_provision['resources']], ['allocated'] * 3 + ['running'] * 2)
        self.assertEqual(len(native.public_provision['resources'][0]['identity']['members']), 2)
        self.assertEqual(native.public_provision['baselineCounts'], {'container': 18, 'volume': 21, 'network': 11})
        self.assertFalse(native.public_provision['internal'])
        self.assertEqual(native.public_provision['jdbcCorrectConnections'], 0)
        self.assertEqual(native.native_identity_queries, 1)
        self.assertEqual(native.native_extension_statements, 1)
        self.assertTrue(native.assert_healthy(seconds=3))
        self.authorize(native)
        receipt = native.cleanup()
        self.assertEqual(receipt, {'exactOwnerVerified': True, 'resourcesRemaining': 0, 'privateCredentialsRemoved': True,
                                  'preexistingResourcesPreserved': True, 'portsClosed': True})
        self.assertTrue(native.closed)
        self.assertFalse(native.unknown)
        self.assertEqual(len(io.creates()), 5)
        self.assertEqual(len(io.deletes()), 5)
        self.assertEqual([len(value) for value in io.resources.values()], [0, 0, 0])
        self.assertFalse(any((N.OWNED / name) in io.files for name in N.CREDENTIAL_NAMES))
        self.assertNotIn(N.OWNED / 'cleanup.json', io.files)
        self.assertNotIn(SECRET, json.dumps(native.public_provision))
        for event, value in io.events:
            if event == 'command':
                self.assertNotIn(SECRET, json.dumps(value))
            if event == 'durable_write' and value[0].endswith('.json'):
                self.assertNotIn(SECRET, json.dumps(value[1]))
        self.assertEqual([len(rows) for rows in io.expected_inventory.values()], [18, 21, 11])

    def test_02_binding_claim_and_baseline_refusals(self):
        for mutation in ('run', 'port', 'daemon', 'baseline'):
            with self.subTest(mutation=mutation):
                io = MemoryIO()
                if mutation == 'run': io.RUN_ID = 'old'
                if mutation == 'port': io.PORTS['pg'] = 6343
                if mutation == 'daemon': io.external['docker']['daemonId'] = 'other'
                if mutation == 'baseline': io.expected_inventory['container'].pop()
                with self.assertRaises(RuntimeError): N.Native(io.external, io)
                self.assertEqual(io.events, [])
        io, native = self.fixture()
        io.claim['status'] = 'UNCONSUMED'
        self.refused(native, native.provision, 'NATIVE_CLAIM_REQUIRED')
        self.assertEqual(io.creates(), [])
        self.assertFalse(any((N.OWNED / name) in io.files for name in N.CREDENTIAL_NAMES))

    def test_03_projection_identity_and_image_refusals(self):
        for scenario in ('extra', 'duplicate', 'image_platform', 'internal', 'owner', 'loopback', 'mount', 'live_ports'):
            with self.subTest(scenario=scenario):
                io, native = self.fixture()
                def corrupt(args, result):
                    if len(args) < 10 or args[6:8] != ['inspect', '--format']:
                        return
                    kind = args[5]
                    row = json.loads(result.stdout)
                    if scenario == 'extra' and kind == 'image': row['Env'] = ['SYNTHETIC_SECRET']
                    elif scenario == 'duplicate' and kind == 'image':
                        result.stdout = result.stdout[:-1] + ',"id":"duplicate"}'
                        return
                    elif scenario == 'image_platform' and kind == 'image': row['architecture'] = 'amd64'
                    elif scenario == 'internal' and kind == 'network': row['internal'] = True
                    elif scenario == 'owner' and kind == 'volume': row['owner'] = 'old'
                    elif scenario == 'loopback' and kind == 'container': row['ports']['5432/tcp'] = [{'HostIp': '0.0.0.0', 'HostPort': '54273'}]
                    elif scenario == 'mount' and kind == 'container': row['mounts'][0]['type'] = 'bind'
                    elif scenario == 'live_ports' and kind == 'container' and row['running']: row['livePorts'] = {}
                    result.stdout = json.dumps(row)
                io.after_command = corrupt
                with self.assertRaises(RuntimeError) as caught: native.provision()
                self.assertIn(str(caught.exception), N.ERRORS)
                self.assertNotIn('SYNTHETIC_SECRET', str(caught.exception))
                self.assertTrue(native.unknown)
                self.assertEqual(io.deletes(), [])

    def test_04_create_unknown_durable_and_no_retry(self):
        for scenario in ('late_return', 'baseline_return', 'cancel_after_intent'):
            with self.subTest(scenario=scenario):
                io, native = self.fixture()
                def after(args, result):
                    if args[5:7] == ['network', 'create']:
                        if scenario == 'late_return': raise TimeoutError('SYNTHETIC_PRIVATE_ERROR')
                        result.stdout = io.expected_inventory['network'][0]
                def journal(path, value):
                    if type(value) is dict and value.get('kind') == 'CREATE_INTENT' and scenario == 'cancel_after_intent':
                        io.cancelled = True
                io.after_command, io.on_write = after, journal
                with self.assertRaises(RuntimeError) as caught: native.provision()
                self.assertIn(str(caught.exception), N.ERRORS)
                self.assertTrue(native.pending)
                self.assertTrue(native.unknown)
                count = len(io.creates())
                self.refused(native, native.provision, 'NATIVE_UNKNOWN')
                self.authorize(native)
                self.refused(native, native.cleanup, 'NATIVE_UNKNOWN')
                self.assertEqual(len(io.creates()), count)
                self.assertEqual(io.deletes(), [])
                self.assertEqual(count, 0 if scenario == 'cancel_after_intent' else 1)

    def test_05_cleanup_flags_and_unknown_gate(self):
        for flag in ('cleanup_authorized', 'probe_closed', 'maven_closed', 'external_unknown'):
            with self.subTest(flag=flag):
                io, native = self.fixture()
                native.provision()
                self.authorize(native)
                if flag == 'external_unknown': native.mark_unknown()
                else: setattr(native, flag, False)
                self.refused(native, native.cleanup, 'NATIVE_UNKNOWN' if flag == 'external_unknown' else 'NATIVE_CLEANUP_NOT_AUTHORIZED')
                self.assertEqual(io.deletes(), [])
                self.assertTrue(all((N.OWNED / name) in io.files for name in N.CREDENTIAL_NAMES))
                self.assertTrue(all(row['running'] for row in io.resources['container'].values()))

    def test_06_last_delete_boundary_inventory_daemon_and_private(self):
        for scenario in ('owner', 'inventory', 'daemon', 'private', 'cancel'):
            with self.subTest(scenario=scenario):
                io, native = self.fixture()
                native.provision()
                self.authorize(native)
                def journal(path, value):
                    if type(value) is not dict or value.get('kind') != 'DELETE_INTENT': return
                    if scenario == 'owner': io.resources['container'][value['id']]['owner'] = 'other'
                    if scenario == 'inventory': io.extra_inventory['container'] = ['dd' * 32]
                    if scenario == 'daemon': io.daemon_id = 'other'
                    if scenario == 'private': io.files[N.OWNED / 'database.password'] += b'changed'
                    if scenario == 'cancel': io.cancelled = True
                io.on_write = journal
                with self.assertRaises(RuntimeError) as caught: native.cleanup()
                self.assertIn(str(caught.exception), N.ERRORS)
                self.assertTrue(native.unknown)
                self.assertEqual(io.deletes(), [])
                self.assertTrue(all((N.OWNED / name) in io.files for name in N.CREDENTIAL_NAMES))

    def test_07_database_proof_and_fixed_sql(self):
        for scenario in ('system_mismatch', 'oid_type', 'extra', 'database', 'user'):
            with self.subTest(scenario=scenario):
                io, native = self.fixture()
                if scenario == 'system_mismatch': io.system_id = '1'
                if scenario == 'oid_type': io.proof['databaseOid'] = 16384
                if scenario == 'extra': io.proof['secret'] = 'SYNTHETIC_SECRET'
                if scenario == 'database': io.proof['database'] = 'old'
                if scenario == 'user': io.proof['currentUser'] = 'old'
                with self.assertRaises(RuntimeError) as caught: native.provision()
                self.assertIn(str(caught.exception), N.ERRORS)
                self.assertTrue(native.unknown)
                self.assertEqual(native.native_extension_statements, 0)
                self.assertEqual(io.deletes(), [])
        io, native = self.fixture()
        native.provision()
        count = len(io.events)
        with self.assertRaisesRegex(RuntimeError, '^NATIVE_SCOPE_REFUSED$'):
            native._exec('pg', ['psql', '-c', 'SELECT SECRET'])
        self.assertFalse(any(event == 'command' and 'SELECT SECRET' in args for event, args in io.events[count:]))

    def test_08_bounded_health_readiness_and_active_dispatch(self):
        for seconds in (0, -1, 61, True, float('nan'), float('inf')):
            with self.subTest(seconds=seconds):
                io, native = self.fixture()
                self.refused(native, lambda: native.assert_healthy(seconds), 'NATIVE_SCOPE_REFUSED')
                self.assertFalse(any(event == 'command' for event, _ in io.events))
        io, native = self.fixture()
        native.provision()
        io.command_seconds = .6
        count = len(io.events)
        self.refused(native, lambda: native.assert_healthy(seconds=1), 'NATIVE_DEADLINE')
        self.assertEqual(len([event for event, _ in io.events[count:] if event == 'command']), 2)
        io, native = self.fixture()
        io.ready = False
        with self.assertRaises(RuntimeError) as caught: native.provision()
        self.assertEqual(str(caught.exception), 'NATIVE_SERVICES_NOT_READY')
        readiness = [args for event, args in io.events if event == 'command' and 'pg_isready' in args]
        self.assertEqual(len(readiness), 60)
        self.assertLessEqual(io.now, 90)
        self.assertTrue(native.unknown)
        self.assertEqual(io.deletes(), [])
        io, native = self.fixture()
        native.provision()
        io.cancelled = True
        count = len(io.events)
        self.refused(native, native.assert_healthy, 'NATIVE_COMMAND_UNKNOWN')
        self.assertFalse(any(event == 'command' for event, _ in io.events[count:]))


if __name__ == '__main__':
    unittest.main(verbosity=2)

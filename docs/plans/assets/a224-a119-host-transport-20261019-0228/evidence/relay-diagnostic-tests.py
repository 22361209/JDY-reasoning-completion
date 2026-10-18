"""Only synthetic private fixtures and fake GET responses; no live diagnostic."""
import copy
import importlib.util
import json
import os
import pathlib
import tempfile
import unittest
from unittest.mock import patch

PATH = pathlib.Path(__file__).with_name('relay-diagnostic-projection.py')
spec = importlib.util.spec_from_file_location('relay_projection_tested', PATH)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
EXEC = 'd' * 64
SECRET = 'FAKE_ONLY_SECRET_MUST_NOT_BE_PROJECTED'


class DiagnosticContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='a119-diagnostic-offline-')
        self.root = pathlib.Path(self.temp.name).resolve()
        self.private = self.root / 'private'
        self.private.mkdir(mode=0o700)
        self.calls = []
        self.failure = None
        self.patches = [patch.object(m, 'PRIVATE', self.private)]
        self.patches[0].start()
        def container(cid, role, host):
            return {'Id': cid, 'Name': '/' + m.PREFIX + '-' + role, 'Created': 'fixed-created',
                    'Image': m.PG_IMAGE if role == 'pg' else 'sha256:' + 'f' * 64,
                    'Config': {'Labels': {'a119.owner': m.OLD_OWNER}, 'Env': ['PRIVATE=' + SECRET]},
                    'Mounts': [{'Name': m.PREFIX + '-' + role, 'Type': 'volume', 'RW': True}],
                    'HostConfig': {'NetworkMode': m.NETWORK, 'PortBindings': {}},
                    'State': {'StartedAt': m.PG_STARTED, 'Running': True},
                    'NetworkSettings': {'Networks': {m.PREFIX + '-net': {'NetworkID': m.NETWORK, 'IPAddress': host}}}}
        self.objects = {
            m.PG: container(m.PG, 'pg', '172.29.0.2'),
            m.REDIS: container(m.REDIS, 'redis', '172.29.0.3'),
            m.NETWORK: {'Id': m.NETWORK, 'Name': m.PREFIX + '-net', 'Created': 'fixed-created',
                        'Labels': {'a119.owner': m.OLD_OWNER}, 'Driver': 'bridge', 'Internal': True,
                        'IPAM': {'Driver': 'default'}, 'Options': {},
                        'Containers': {m.PG: {'IPv4Address': '172.29.0.2/16'}, m.REDIS: {'IPv4Address': '172.29.0.3/16'}}}}
        records = [{'kind': kind, 'identity': m.resource_identity(kind, self.objects[key])}
                   for key, kind in ((m.PG, 'container'), (m.REDIS, 'container'), (m.NETWORK, 'network'))]
        records += [{'kind': 'volume', 'identity': {'id': 'synthetic-volume-' + str(n)}} for n in range(2)]
        self.snapshot = {'kind': 'TAKEOVER_TIME_SNAPSHOT', 'runId': m.RUN, 'oldOwner': m.OLD_OWNER,
                         'originalCreationBaselineAvailable': False, 'originalCredentialPinsAvailable': False,
                         'records': records, 'bridge': {'pg': '172.29.0.2', 'redis': '172.29.0.3'},
                         'newDirectory': dict(zip(('dev', 'ino', 'uid', 'mode'), m.directory())),
                         'oldCredentialPins': {'mustRemainPrivate': SECRET}}
        self.journal = [{'kind': 'CREATE_INTENT', 'role': 'pg'}, {'kind': 'CREATED', 'role': 'pg', 'execId': EXEC}]
        self.write_private('takeover-snapshot.json', json.dumps(self.snapshot).encode())
        self.write_journal()
        source = self.root / 'source.py'
        source.write_text("PERL_RELAY = 'fixed-fake-script'\n")
        source.chmod(0o600)
        close = self.root / 'close.json'
        close.write_text(json.dumps({'closed': False, 'unknown': True, 'connectionsAccepted': 1,
                                    'execsCreated': 1, 'execsClosed': 0, 'localConnectionsDrained': True,
                                    'errors': sorted(m.SAFE_ERRORS), 'unprojectedPrivateField': SECRET}))
        close.chmod(0o600)
        self.patches += [patch.object(m, 'SOURCE', source), patch.object(m, 'SOURCE_SHA', m.sha(source.read_bytes())),
                         patch.object(m, 'CLOSE', close), patch.object(m, 'CLOSE_SHA', m.sha(close.read_bytes())),
                         patch.object(m, 'SNAPSHOT_SHA', m.sha((self.private / 'takeover-snapshot.json').read_bytes()))]
        for item in self.patches[1:]:
            item.start()
        self.exec = {'ID': EXEC, 'ContainerID': m.PG, 'Running': False, 'ExitCode': 71,
                     'ProcessConfig': {'entrypoint': '/usr/bin/perl',
                                       'arguments': ['-f', '-e', 'fixed-fake-script', '--', '172.29.0.2', '5432'],
                                       'tty': False, 'privileged': False, 'privateExtra': SECRET}}
        parent = self
        class FakeEngine:
            def __init__(self, key):
                assert key == EXEC
                self.calls = 0

            def get(self, path):
                self.calls += 1
                parent.calls.append(path)
                if parent.failure:
                    raise parent.failure
                if path == '/v1.45/info':
                    return {'ID': m.DAEMON, 'unprojected': SECRET}
                if path == '/v1.45/exec/' + EXEC + '/json':
                    return copy.deepcopy(parent.exec)
                for key, obj in parent.objects.items():
                    route = '/v1.45/networks/' + key if key == m.NETWORK else '/v1.45/containers/' + key + '/json'
                    if route == path:
                        return copy.deepcopy(obj)
                raise AssertionError('non-allowlisted GET')
        self.Engine = FakeEngine

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def write_private(self, name, data):
        path = self.private / name
        path.write_bytes(data)
        path.chmod(0o600)

    def write_journal(self):
        self.write_private('relay-execs.jsonl', b''.join(json.dumps(row).encode() + b'\n' for row in self.journal))

    def test_fixed_projection_preserves_unknown_and_exposes_only_whitelist(self):
        result = m.safe_project(self.Engine)
        self.assertEqual(result['status'], 'READ_ONLY_PROJECTION')
        self.assertEqual(result['stages']['remoteExit'], 'REMOTE_CONNECT_FAILED')
        self.assertEqual(result['stages']['engineUpgrade'], 'NOT_RECORDED')
        self.assertEqual(result['stages']['framing'], 'NOT_RECORDED')
        self.assertTrue(result['retained'])
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertNotIn('fixed-fake-script', json.dumps(result))
        self.assertEqual(len(self.calls), 11)
        self.assertEqual(set(result['execs'][0]), {'role', 'execId', 'running', 'exitCode', 'identityMatched', 'fixedCommandMatched'})

    def test_private_mode_symlink_and_unlisted_file_refused_without_engine(self):
        file = self.private / 'relay-execs.jsonl'
        file.chmod(0o644)
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_PRIVATE_FILE')
        file.chmod(0o600)
        other = self.private / 'not-allowed.json'
        other.write_text(SECRET)
        file.unlink()
        file.symlink_to(other)
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_PRIVATE_FILE')
        with self.assertRaisesRegex(m.ProjectionError, 'DIAG_FILE_NOT_ALLOWED'):
            m.private_read('private.env')
        self.assertEqual(self.calls, [])

    def test_journal_extra_duplicate_and_wrong_role_refused(self):
        self.journal[1]['argv'] = SECRET
        self.write_journal()
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_JOURNAL_EXEC')
        self.write_private('relay-execs.jsonl', b'{"kind":"CREATE_INTENT","role":"pg","role":"pg"}\n')
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_JSON_DUPLICATE')
        self.journal[1].pop('argv')
        self.journal[0]['role'] = 'redis'
        self.write_journal()
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_JOURNAL_ORDER')
        self.assertEqual(self.calls, [])

    def test_snapshot_pin_and_start_identity_fail_before_exec_inspect(self):
        self.objects[m.PG]['State']['StartedAt'] = 'changed'
        result = m.safe_project(self.Engine)
        self.assertEqual(result['code'], 'DIAG_RESOURCE_IDENTITY')
        self.assertFalse(any('/exec/' in path for path in self.calls))
        self.calls.clear()
        self.write_private('takeover-snapshot.json', b'{"private":"' + SECRET.encode() + b'"}')
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_SNAPSHOT_PIN')
        self.assertEqual(self.calls, [])

    def test_foreign_exec_and_command_template_refused_without_raw_arguments(self):
        self.exec['ContainerID'] = 'f' * 64
        self.assertEqual(m.safe_project(self.Engine)['code'], 'DIAG_EXEC_IDENTITY')
        self.exec['ContainerID'] = m.PG
        self.exec['ProcessConfig']['arguments'][2] = SECRET
        result = m.safe_project(self.Engine)
        self.assertEqual(result['code'], 'DIAG_EXEC_TEMPLATE')
        self.assertNotIn(SECRET, json.dumps(result))

    def test_running_zero_and_alarm_classification_never_accepts_original_run(self):
        for running, code, expected in [(True, 0, 'REMOTE_STILL_RUNNING'),
                                        (False, 0, 'REMOTE_STOPPED_ZERO_TRANSFER_UNPROVEN'),
                                        (False, 76, 'REMOTE_DEADLINE')]:
            self.exec.update(Running=running, ExitCode=code)
            result = m.safe_project(self.Engine)
            self.assertEqual(result['stages']['remoteExit'], expected)
            self.assertTrue(result['retained'] and result['originalFailurePreserved'])
            self.assertNotIn('mavenInvoked', result)

    def test_get_allowlist_blocks_mutation_route_before_any_socket(self):
        engine = object.__new__(m.ReadOnlyEngine)
        engine.allowed = m.BASE_GETS | {'/v1.45/exec/' + EXEC + '/json'}
        for path in ('/v1.45/exec/' + EXEC + '/start', '/v1.45/containers/' + m.PG + '/exec',
                     '/v1.45/exec/' + 'f' * 64 + '/json', '/v1.45/containers/json'):
            with self.assertRaisesRegex(m.ProjectionError, 'DIAG_GET_NOT_ALLOWED'):
                engine.get(path)

    def test_raw_engine_failure_and_unlisted_error_code_never_escape(self):
        for error in (ValueError(SECRET), m.ProjectionError('DIAG_' + SECRET)):
            self.failure = error
            result = m.safe_project(self.Engine)
            self.assertEqual(result['code'], 'DIAG_PROJECTION_REFUSED')
            self.assertNotIn(SECRET, json.dumps(result))


if __name__ == '__main__':
    unittest.main(verbosity=2)

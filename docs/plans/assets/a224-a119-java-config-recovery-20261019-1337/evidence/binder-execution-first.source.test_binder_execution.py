"""Four controller contracts. All private files/processes are memory doubles.

Only the four named public source/manifest files below are read from disk.
No Java, private directory, network, database or container is accessed.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import time
import types
import unittest
from unittest.mock import patch

ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
SOURCE = ROOT / 'scripts/binder_execution.py'
spec = importlib.util.spec_from_file_location('binder_execution_under_test', SOURCE)
C = importlib.util.module_from_spec(spec)
spec.loader.exec_module(C)
FIXED = {key: path.read_bytes() for key, path in (
    ('source', C.SOURCE), ('protocol', C.PROTOCOL), ('lifecycle', C.DONOR), ('manifest', C.MANIFEST))}
B = C.load_verified('frozen_binder_for_test', C.PROTOCOL, FIXED['protocol'])


def encoded(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode()


def pin(path, data):
    return {'path': str(path), 'sha256': C.sha(data), 'bytes': len(data)}


def child_result():
    return {'schemaVersion': 1, 'diagnosticRunId': C.RUN, 'status': 'VERIFIED', 'code': 'OK',
        'keyCount': 17, 'bound': True, 'originalConstructorCompleted': True,
        'profileGuardCompleted': True, 'strictEmptyProfiles': True,
        'applicationContextStarted': False, 'databaseConnections': 0, 'networkConnections': 0}


class MemoryIO:
    def __init__(self):
        self.docs = {}; self.reads = []; self.events = []; self.hook = None
        self.mapping = {key: 'synthetic-marker' for key in B.KEYS}
        self.mapping_data = encoded(self.mapping)
        self.projection = {'diagnosticRunId': C.RUN, 'retainedOwnerRunId': C.OWNER,
            'status': 'PROJECTED', 'templateMatchesRetainedPrivateCopy': True,
            'projection': {'candidateEligible': True, 'candidateRequiredKeysVerified': 17,
                'nonTargetBytesPreserved': True, 'profileUnchanged': True},
            'candidateFiles': {'runtime.properties': pin(C.PRIVATE_ROOT / 'runtime.properties', b'opaque'),
                               'binder-values.json': pin(C.MAPPING, self.mapping_data)},
            'privateRawContentExported': False, 'wholeOrdinalAccepted': False}
        self.execution = {'diagnosticRunId': C.RUN, 'closed': True, 'childStarted': True,
            'childExitCode': 0, 'failure': None, 'timedOut': False, 'cancelled': False,
            'businessRuns': 0, 'wholeOrdinalAccepted': False}
        self.attestation = {'diagnosticRunId': C.RUN, 'closed': True, 'actualOuterExitCode': 0,
                            'childExitCode': 0, 'wholeOrdinalAccepted': False}
        self.review = {'accepted': True, 'openP1': 0, 'openP2': 0,
                       'sourcePin': pin(C.SOURCE, FIXED['source'])}
        self.approval = {'status': 'APPROVED', 'diagnosticRunId': C.RUN,
            'sourceSha256': C.sha(FIXED['source']), 'manifestSha256': C.MANIFEST_SHA,
            'oneUse': True, 'maximumJvmInvocations': 1, 'wallSeconds': 60, 'privateMappingApproved': True}
        self.relink()

    def relink(self):
        self.execution['result'] = pin(C.PUBLIC['projection'], encoded(self.projection))
        self.attestation['source'] = pin(C.PUBLIC['execution'], encoded(self.execution))
        records = {**FIXED, 'projection': encoded(self.projection), 'execution': encoded(self.execution),
                   'attestation': encoded(self.attestation), 'review': encoded(self.review)}
        self.approval['reviewSha256'] = C.sha(records['review'])
        for key, field in [('projection', 'configProjectionPin'), ('execution', 'configExecutionPin'),
                           ('attestation', 'configOuterAttestationPin')]:
            self.approval[field] = pin(C.PUBLIC[key], records[key])
        records['approval'] = encoded(self.approval)
        self.docs = {C.PUBLIC[key]: (data, ('stable', key)) for key, data in records.items()}
        self.docs[C.MAPPING] = (self.mapping_data, ('stable', 'mapping'))

    def read(self, path):
        path = Path(path)
        if path not in self.docs: raise AssertionError('OUTSIDE_MEMORY_ALLOWLIST')
        self.reads.append(path)
        if self.hook: self.hook(path, self)
        return self.docs[path]

    def contract_args(self):
        manifest = json.loads(FIXED['manifest'])
        pins = {Path(value['path']): value for value in manifest['pins'].values()}
        pins[C.MANIFEST] = {**pin(C.MANIFEST, FIXED['manifest']), 'realpath': str(C.MANIFEST)}
        def fixed_pin(path):
            self.events.append(('pin', str(path)))
            if Path(path) not in pins: raise AssertionError('OUTSIDE_PUBLIC_PIN_MAP')
            return copy.deepcopy(pins[Path(path)])
        return {'pin_fn': fixed_pin, 'manifest_bytes_fn': lambda: FIXED['manifest'],
                'inventory_fn': lambda: set(B.CLASSES)}

    def binder_verify(self, binder, manifest_pin):
        self.events.append('verify')
        return binder.verify_inputs(manifest_pin, **self.contract_args())

    def binder_invocation(self, binder, manifest_pin):
        self.events.append('last-dispatch-verify')
        return binder.invocation(manifest_pin, **self.contract_args())


class Stream:
    def __init__(self, fail=False): self.closed = False; self.fail = fail; self.close_calls = 0
    def close(self):
        self.close_calls += 1
        if self.fail: raise OSError('synthetic-secret-should-not-export')
        self.closed = True


class Child:
    def __init__(self):
        self.pid = 987654321; self.returncode = None
        self.stdin = Stream(); self.stdout = Stream(); self.stderr = Stream()
        self.terminated = 0; self.killed = 0; self.waits = []
    def poll(self): return self.returncode
    def terminate(self): self.terminated += 1; self.returncode = -15
    def kill(self): self.killed += 1; self.returncode = -9
    def wait(self, timeout): self.waits.append(timeout); self.returncode = -15; return self.returncode


class FakeProcess(C.ActualProcess):
    def __init__(self, io, mode='ok'):
        super().__init__(); self.io = io; self.mode = mode; self.events = []
        self.spawned = 0; self.child = Child(); self.payload = None; self.stdout = encoded(child_result())
        self.stderr = b''; self.code = 0; self.closed_calls = 0; self.killpg_calls = []
    def popen(self, argv, env):
        self.spawned += 1; self.events.append('spawn'); self.argv = argv; self.env = env
        if self.mode == 'cancel-spawn': signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
        return self.child
    def command(self, argv, timeout=2):
        if not 0 < timeout <= 2: raise AssertionError('UNBOUNDED_NATIVE_TIMEOUT')
        self.events.append(argv[0])
        if argv == ['/bin/ps', '-p', str(self.child.pid), '-o', 'pid=,pgid=,lstart=']:
            pid = self.child.pid + (1 if self.mode == 'bad-identity' else 0)
            return types.SimpleNamespace(returncode=0, stdout=f'{pid} {pid} Mon Oct 19 13:37:00 2026\n', stderr='')
        if argv == ['/usr/bin/pgrep', '-g', str(self.child.pid)]:
            return types.SimpleNamespace(returncode=0 if self.mode == 'live-group' else 1,
                                         stdout='987654321\n' if self.mode == 'live-group' else '', stderr='')
        raise AssertionError('UNEXPECTED_NATIVE_COMMAND')
    def exchange(self, lifecycle, proc, payload, deadline):
        self.events.append('stdin'); self.payload = payload; self.payload_before = bytes(payload)
        if not self.events.index('/bin/ps') < self.events.index('stdin'): raise AssertionError('IDENTITY_AFTER_STDIN')
        if not 0 < deadline - self.now() <= 55: raise AssertionError('NO_DRAIN_RESERVE')
        if self.mode == 'cancel-exchange':
            self.cancelled = True; self.assert_active()
        if self.mode == 'timeout-exchange': raise C.Refused('BINDER_TIMEOUT')
        if self.mode == 'source-drift': self.io.docs[C.SOURCE] = (b'changed', ('changed',))
        proc.returncode = self.code
        return self.stdout, self.stderr
    def close(self, lifecycle, proc, proof, deadline):
        self.closed_calls += 1; self.events.append('close')
        # Replace only the low-level kill boundary of the real frozen drain.
        lifecycle.os = types.SimpleNamespace(killpg=lambda pid, sig: self.killpg_calls.append((pid, sig)))
        if self.mode == 'cancel-drain':
            original = proc.poll
            def cancelling_poll():
                for number in (signal.SIGTERM, signal.SIGINT): signal.getsignal(number)(number, None)
                return original()
            proc.poll = cancelling_poll
        return super().close(lifecycle, proc, proof, deadline)


class MemoryOS:
    """Dirfd-only synthetic fixed mapping tree; never delegates to real os."""
    def __init__(self):
        self.uid = 501; self.entries = {}; self.handles = {}; self.closed = []; self.calls = []
        self.offset = {}; self.next_fd = 100; self.mutate = None; self.bytes = b'{}\n'
        paths = list(reversed(C.MAPPING.parents)) + [C.MAPPING]
        for index, path in enumerate(paths):
            directory = path != C.MAPPING
            self.entries[path] = types.SimpleNamespace(st_dev=1, st_ino=index + 1,
                st_uid=self.uid, st_gid=20, st_mode=(stat.S_IFDIR | (0o700 if path == C.PRIVATE_ROOT else 0o755))
                    if directory else stat.S_IFREG | 0o600,
                st_nlink=2 if directory else 1, st_size=0 if directory else len(self.bytes),
                st_mtime_ns=1, st_ctime_ns=1)
    def resolve(self, path, dir_fd=None):
        target = Path(path) if dir_fd is None else self.handles[dir_fd] / path
        if target not in self.entries: raise AssertionError('OUTSIDE_SYNTHETIC_TREE')
        return target
    def getuid(self): return self.uid
    def stat(self, path, dir_fd=None, follow_symlinks=False):
        if follow_symlinks: raise AssertionError('FOLLOWED_SYMLINK')
        target = self.resolve(path, dir_fd)
        self.calls.append(('stat', target))
        return copy.copy(self.entries[target])
    def open(self, path, flags, dir_fd=None):
        target = self.resolve(path, dir_fd); self.calls.append(('open', target))
        if not flags & os.O_NOFOLLOW: raise AssertionError('MISSING_NOFOLLOW')
        if stat.S_ISLNK(self.entries[target].st_mode): raise OSError('SYNTHETIC_SYMLINK')
        if target != C.MAPPING and not flags & os.O_DIRECTORY: raise AssertionError('MISSING_DIRECTORY')
        self.next_fd += 1; self.handles[self.next_fd] = target; self.offset[self.next_fd] = 0
        return self.next_fd
    def fstat(self, fd): return copy.copy(self.entries[self.handles[fd]])
    def read(self, fd, count):
        if self.handles[fd] != C.MAPPING: raise AssertionError('NON_MAPPING_CONTENT_READ')
        self.calls.append(('read', C.MAPPING)); start = self.offset[fd]
        data = self.bytes[start:start + count]; self.offset[fd] += len(data)
        if self.mutate: self.mutate(self); self.mutate = None
        return data
    def close(self, fd):
        self.closed.append(fd); del self.handles[fd]


class BinderExecutionContracts(unittest.TestCase):
    def test_01_admission_is_public_only_and_closed_config_is_required(self):
        for case in ('approval-false', 'approval-extra', 'bad-manifest', 'review-open',
                     'execution-open', 'execution-bool', 'attestation-open', 'candidate-ineligible', 'pin-mismatch'):
            with self.subTest(case=case):
                io = MemoryIO()
                if case == 'approval-false': io.approval['oneUse'] = False
                if case == 'approval-extra': io.approval['extra'] = 'synthetic-secret-should-not-export'
                if case == 'bad-manifest': io.approval['manifestSha256'] = '0' * 64
                if case == 'review-open': io.review['openP1'] = 1
                if case == 'execution-open': io.execution['closed'] = False
                if case == 'execution-bool': io.execution['childExitCode'] = False
                if case == 'attestation-open': io.attestation['closed'] = False
                if case == 'candidate-ineligible': io.projection['projection']['candidateEligible'] = False
                io.relink()
                if case == 'pin-mismatch': io.docs[C.PUBLIC['projection']] = (b'{}', ('different',))
                process = FakeProcess(io); result = C.run_controller(io, process)
                self.assertEqual(result['status'], 'REFUSED'); self.assertTrue(result['unknown'])
                self.assertNotIn(C.MAPPING, io.reads); self.assertEqual(process.spawned, 0)
                self.assertNotIn('synthetic-secret', encoded(result).decode())

    def test_02_actual_nofollow_reader_bounds_permissions_and_stability(self):
        memory = MemoryOS(); data, _ = C.ActualIO(memory).read(C.MAPPING)
        self.assertEqual(data, b'{}\n'); self.assertFalse(memory.handles)
        for case in ('root-mode', 'root-uid', 'file-mode', 'file-uid', 'hardlink', 'symlink', 'too-large',
                     'file-drift', 'parent-drift', 'unapproved-path'):
            with self.subTest(case=case):
                memory = MemoryOS(); root = memory.entries[C.PRIVATE_ROOT]; file = memory.entries[C.MAPPING]
                if case == 'root-mode': root.st_mode = stat.S_IFDIR | 0o755
                if case == 'root-uid': root.st_uid += 1
                if case == 'file-mode': file.st_mode = stat.S_IFREG | 0o644
                if case == 'file-uid': file.st_uid += 1
                if case == 'hardlink': file.st_nlink = 2
                if case == 'symlink': memory.entries[Path('/private')].st_mode = stat.S_IFLNK | 0o755
                if case == 'too-large': file.st_size = 65537
                if case == 'file-drift': memory.mutate = lambda m: setattr(m.entries[C.MAPPING], 'st_ctime_ns', 2)
                if case == 'parent-drift': memory.mutate = lambda m: setattr(m.entries[C.PRIVATE_ROOT], 'st_ino', 999)
                path = C.PRIVATE_ROOT / 'runtime.properties' if case == 'unapproved-path' else C.MAPPING
                with self.assertRaises((C.Refused, OSError)): C.ActualIO(memory).read(path)
                self.assertFalse(memory.handles)
                if case not in ('file-drift', 'parent-drift'): self.assertNotIn(('read', C.MAPPING), memory.calls)

    def test_03_success_uses_frozen_contract_identity_stdin_and_real_drain(self):
        io = MemoryIO(); process = FakeProcess(io); result = C.run_controller(io, process)
        self.assertEqual(result['status'], 'VERIFIED'); self.assertEqual(result['childResult'], child_result())
        self.assertEqual(process.spawned, 1); self.assertEqual(process.closed_calls, 1)
        self.assertEqual(set(process.env), {'PATH', 'LANG', 'LC_ALL', 'JAVA_HOME'})
        self.assertEqual(process.argv[-1], B.CLASS_NAME)
        self.assertEqual(process.payload_before, B.encode_input(io.mapping))
        self.assertEqual(process.payload, bytearray(len(process.payload)))
        self.assertEqual(io.events.count('verify'), 2)
        self.assertEqual(io.events.count('last-dispatch-verify'), 1)
        self.assertEqual(sum(isinstance(x, tuple) and x[0] == 'pin' for x in io.events), 66)
        self.assertTrue(all(result[key] is True for key in ('helperChildClosed', 'processGroupEmpty', 'outputDescriptorsClosed')))
        self.assertTrue(all(stream.closed for stream in (process.child.stdin, process.child.stdout, process.child.stderr)))
        self.assertFalse(result['unknown']); self.assertEqual(result['businessRuns'], 0)
        self.assertNotIn('synthetic-marker', encoded(result).decode())

    def test_04_failure_cancel_and_uncertain_close_never_publish_success(self):
        for mode in ('bad-identity', 'cancel-spawn', 'cancel-exchange', 'timeout-exchange',
                     'cancel-drain', 'live-group', 'source-drift', 'fd-close', 'missing-profile',
                     'stderr', 'overflow', 'extra-output', 'mapping-drift'):
            with self.subTest(mode=mode):
                io = MemoryIO(); process = FakeProcess(io, mode)
                if mode == 'fd-close': process.child.stdout.fail = True
                if mode == 'missing-profile':
                    value = child_result(); value['profileGuardCompleted'] = False; process.stdout = encoded(value)
                if mode == 'stderr': process.stderr = b'synthetic-secret-should-not-export'
                if mode == 'overflow': process.stdout = b'x' * 4097
                if mode == 'extra-output':
                    value = child_result(); value['secret'] = 'synthetic-marker'; process.stdout = encoded(value)
                if mode == 'mapping-drift':
                    def mutate(path, memory):
                        if path == C.MAPPING and memory.reads.count(path) == 2:
                            memory.docs[path] = (memory.mapping_data, ('inode-replaced',))
                    io.hook = mutate
                previous = {number: signal.getsignal(number) for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
                with C.cancellation(process): result = C.run_controller(io, process)
                self.assertEqual({number: signal.getsignal(number) for number in previous}, previous)
                self.assertEqual(result['status'], 'REFUSED'); self.assertTrue(result['unknown'])
                self.assertIsNone(result['childResult']); self.assertIn(result['code'], C.CODES)
                self.assertEqual(process.spawned, 0 if mode == 'mapping-drift' else 1)
                self.assertEqual(process.closed_calls, process.spawned)
                if mode in ('bad-identity', 'cancel-spawn'):
                    self.assertNotIn('stdin', process.events); self.assertEqual(process.child.terminated, 1)
                if process.payload is not None: self.assertEqual(process.payload, bytearray(len(process.payload)))
                if process.spawned:
                    self.assertTrue(process.child.stdin.closed); self.assertTrue(process.child.stderr.closed)
                self.assertNotIn('synthetic-marker', encoded(result).decode())
                self.assertNotIn('synthetic-secret', encoded(result).decode())


if __name__ == '__main__':
    unittest.main(verbosity=2)

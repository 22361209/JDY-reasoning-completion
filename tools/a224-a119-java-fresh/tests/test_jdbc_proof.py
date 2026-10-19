"""New A119 probe contracts. All native, private filesystem and process IO is fake."""
import contextlib
import copy
import hashlib
import importlib.util
import json
import pathlib
import selectors
import stat
import subprocess
import types
import unittest
from unittest.mock import patch

SOURCE = pathlib.Path(__file__).resolve().parents[1] / 'scripts/jdbc_proof.py'
SPEC = importlib.util.spec_from_file_location('a119_jdbc_proof', SOURCE)
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
IDENTITY = {'systemIdentifier': '7563928234567890123', 'databaseOid': '16384',
            'database': 'a119_owned', 'currentUser': 'isolatedrole'}
PRIVATE = {'JDY_DB_URL': 'jdbc:postgresql://127.0.0.1:54273/a119_owned', 'JDY_DB_USERNAME': 'isolatedrole',
           'JDY_DB_PASSWORD': 'S' * 43, 'JDY_REDIS_HOST': '127.0.0.1', 'JDY_REDIS_PORT': '63273'}


def public_pin(path, sha='a' * 64):
    return {'path': str(path), 'realpath': str(path), 'sha256': sha}


def proposal():
    pins = {name: public_pin(path) for name, path in M.PIN_PATHS.items()}
    pins['pgjdbc']['sha256'] = M.JAR_SHA
    data = json.dumps({'schemaVersion': 1, 'runId': M.RUN_ID, 'className': 'A119JdbcProof', 'pins': pins}).encode()
    manifest = public_pin(M.ROOT / 'jdbc/MANIFEST.json', hashlib.sha256(data).hexdigest())
    return {'budget': {'hostProbeWallSeconds': 60}, 'jdbcProofManifest': manifest,
            'inputs': {**pins, 'jdbcManifest': manifest}}, pins, data


def child_receipt(**changes):
    result = {'status': 'VERIFIED', 'runId': M.RUN_ID, 'positiveConnections': 1, 'negativeConnections': 1,
              'negativeSqlstate': '28P01', 'redisPing': 'PONG', 'redisSockets': 1, 'identityReads': 2,
              'readOnly': True, 'resourcesClosed': True, 'databaseIdentity': copy.deepcopy(IDENTITY)}
    result.update(changes)
    return json.dumps(result).encode()


class Stream:
    def __init__(self, number, fail=False):
        self.number, self.closed, self.fail = number, False, fail

    def fileno(self):
        return self.number

    def close(self):
        if self.fail:
            raise OSError('synthetic secret should never escape')
        self.closed = True


class Process:
    def __init__(self, code=0):
        self.pid, self.returncode = 301001, code
        self.stdin, self.stdout, self.stderr = Stream(10), Stream(11), Stream(12)
        self.terminated = self.killed = False

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated, self.returncode = True, -15

    def kill(self):
        self.killed, self.returncode = True, -9

    def wait(self, timeout):
        if self.returncode is None:
            raise subprocess.TimeoutExpired('synthetic', timeout)
        return self.returncode


class Native:
    def __init__(self):
        self.database_proof = copy.deepcopy(IDENTITY)
        self.unknown = False
        self.health = []
        self.fail_after = False

    def assert_healthy(self, seconds=60):
        assert 0 < seconds <= 60
        self.health.append(seconds)
        if self.fail_after and len(self.health) == 2:
            raise RuntimeError('synthetic secret must be redacted')
        if self.unknown:
            raise RuntimeError('unknown')

    def mark_unknown(self, code='EXTERNAL_PROOF_UNKNOWN'):
        assert code == 'EXTERNAL_PROOF_UNKNOWN'
        self.unknown = True


class Selector:
    def __init__(self):
        self.items = {}

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.items.clear()

    def register(self, stream, event, tag):
        self.items[stream.number] = types.SimpleNamespace(fileobj=stream, data=tag)

    def unregister(self, stream):
        del self.items[stream.number]

    def get_map(self):
        return self.items

    def select(self, timeout):
        assert 0 <= timeout <= .05
        return [(item, 0) for item in list(self.items.values())]


@contextlib.contextmanager
def rig():
    p, pins, data = proposal()
    native, proc = Native(), Process()
    proof = {'pid': proc.pid, 'pgid': proc.pid, 'psStartedAt': 'Mon Oct 19 12:00:00 2026'}
    api = types.SimpleNamespace(ROOT=M.ROOT, OWNED=M.OWNED, RUN_ID=M.RUN_ID,
                                PORTS={'pg': 54273, 'redis': 63273}, JAVA_HOME=M.JAVA_HOME)
    api.assert_active = lambda: None
    api.clean = lambda path: path
    api.pin = lambda path: next(item for item in p['inputs'].values() if item['path'] == str(path))
    api.child_identity = lambda pid, timeout=60: copy.deepcopy(proof)
    api.command = lambda args, timeout=60: types.SimpleNamespace(returncode=1, stdout='', stderr='')
    with contextlib.ExitStack() as stack:
        stack.enter_context(patch.object(M, '_stable_public', return_value=data))
        stack.enter_context(patch.object(M.os, 'listdir', return_value=['A119JdbcProof.class']))
        credential = stack.enter_context(patch.object(M, '_credential', return_value=PRIVATE['JDY_DB_PASSWORD']))
        popen = stack.enter_context(patch.object(M.subprocess, 'Popen', return_value=proc))
        exchange = stack.enter_context(patch.object(M, '_exchange', return_value=(child_receipt(), b'')))
        yield types.SimpleNamespace(p=p, pins=pins, data=data, native=native, proc=proc, api=api,
                                    popen=popen, exchange=exchange, credential=credential, proof=proof)


class JdbcContracts(unittest.TestCase):
    def test_01_public_manifest_and_last_dispatch_pin_guards(self):
        with rig() as r:
            self.assertEqual(M.verify_probe_inputs(r.api, r.p), r.pins)
            for mutation in ('wrong_manifest', 'missing_class', 'path_escape', 'runtime_drift', 'extra_key'):
                with self.subTest(mutation=mutation):
                    p = copy.deepcopy(r.p)
                    data = r.data
                    pin_fn = r.api.pin
                    if mutation == 'wrong_manifest':
                        p['jdbcProofManifest']['sha256'] = 'b' * 64
                    elif mutation == 'missing_class':
                        del p['inputs']['class']
                    elif mutation in ('path_escape', 'extra_key'):
                        manifest = json.loads(data)
                        if mutation == 'path_escape':
                            manifest['pins']['class']['path'] = '/private/tmp/not-owned.class'
                        else:
                            manifest['pins']['class']['private'] = 'must refuse'
                        data = json.dumps(manifest).encode()
                        p['jdbcProofManifest']['sha256'] = hashlib.sha256(data).hexdigest()
                    else:
                        pin_fn = lambda path: public_pin(path, 'b' * 64)
                    with patch.object(M, '_stable_public', return_value=data), patch.object(r.api, 'pin', pin_fn):
                        with self.assertRaises(RuntimeError):
                            M.verify_probe_inputs(r.api, p)
            # Input change precisely after health must stop the actual Popen call.
            def change(seconds):
                r.api.pin = lambda path: public_pin(path, 'c' * 64)
            r.native.assert_healthy = change
            with self.assertRaisesRegex(RuntimeError, '^JDBC_PROBE_REFUSED_RETAIN$'):
                M.run_probe(r.native, PRIVATE, r.api, r.p)
            self.assertEqual(r.popen.call_count, 0)
            self.assertTrue(r.native.unknown)

    def test_02_private_fd_owner_mode_identity_and_no_follow(self):
        def info(mode, inode, size, links=1, uid=None):
            return types.SimpleNamespace(st_mode=mode, st_dev=1, st_ino=inode, st_uid=M.os.getuid() if uid is None else uid,
                                         st_gid=1, st_nlink=links, st_size=size, st_mtime_ns=1, st_ctime_ns=1)
        directory = info(stat.S_IFDIR | 0o700, 9, 96)
        for variant in ('valid', 'mode', 'links', 'uid', 'size', 'changed_fd', 'changed_path', 'changed_root', 'bad_value', 'symlink'):
            with self.subTest(variant=variant):
                file = info(stat.S_IFREG | (0o644 if variant == 'mode' else 0o600), 10,
                            45 if variant == 'size' else 44, 2 if variant == 'links' else 1,
                            999999 if variant == 'uid' else None)
                opened = []
                reads = []
                def fake_open(path, flags, **kwargs):
                    opened.append((path, flags, kwargs))
                    self.assertTrue(flags & M.os.O_NOFOLLOW)
                    if path == M.OWNED:
                        return 40
                    self.assertEqual((path, kwargs), ('database.password', {'dir_fd': 40}))
                    if variant == 'symlink':
                        raise OSError('no follow')
                    return 41
                calls = [0]
                def fake_fstat(fd):
                    if fd == 40:
                        return directory
                    self.assertEqual(fd, 41)
                    calls[0] += 1
                    if variant == 'changed_fd' and calls[0] > 1:
                        return info(stat.S_IFREG | 0o600, 11, 44)
                    return file
                def fake_read(fd, size):
                    self.assertEqual((fd, size), (41, 45)); reads.append(1)
                    return (('T' * 43 if variant == 'bad_value' else PRIVATE['JDY_DB_PASSWORD']) + '\n').encode()
                def fake_stat(path, **kwargs):
                    if path == M.OWNED:
                        self.assertEqual(kwargs, {'follow_symlinks': False})
                        return info(stat.S_IFDIR | 0o700, 99, 96) if variant == 'changed_root' else directory
                    self.assertEqual((path, kwargs), ('database.password', {'dir_fd': 40, 'follow_symlinks': False}))
                    return info(stat.S_IFREG | 0o600, 12, 44) if variant == 'changed_path' else file
                with patch.object(M.os, 'open', side_effect=fake_open), patch.object(M.os, 'fstat', side_effect=fake_fstat), \
                     patch.object(M.os, 'read', side_effect=fake_read), patch.object(M.os, 'close') as close, \
                     patch.object(M.os, 'stat', side_effect=fake_stat):
                    if variant == 'valid':
                        self.assertEqual(M._credential(PRIVATE), PRIVATE['JDY_DB_PASSWORD'])
                    else:
                        with self.assertRaises((RuntimeError, OSError)):
                            M._credential(PRIVATE)
                    self.assertIn(((40,), {}), [(x.args, x.kwargs) for x in close.call_args_list])
                    if variant != 'symlink':
                        self.assertIn(((41,), {}), [(x.args, x.kwargs) for x in close.call_args_list])
        for key, value in (('JDY_DB_URL', 'jdbc:postgresql://elsewhere:54273/a119_owned'), ('JDY_DB_PASSWORD', 'invalid\n')):
            private = {**PRIVATE, key: value}
            with patch.object(M.os, 'open', side_effect=AssertionError('must not touch private filesystem')):
                with self.assertRaises(RuntimeError):
                    M._credential(private)

    def test_03_selector_bounded_output_stdin_and_cancellation(self):
        for variant in ('valid', 'overflow', 'cancel', 'deadline'):
            with self.subTest(variant=variant):
                proc = Process()
                out = [b'X' * 1024] * 5 + [b''] if variant == 'overflow' else [b'ok', b'']
                pending = {11: list(out), 12: [b'']}
                sent = bytearray()
                api = types.SimpleNamespace(assert_active=lambda: None)
                if variant == 'cancel':
                    api.assert_active = lambda: (_ for _ in ()).throw(RuntimeError('cancelled'))
                def read(fd, size):
                    self.assertEqual(size, 1024)
                    return pending[fd].pop(0)
                def write(fd, value):
                    self.assertEqual(fd, 10)
                    # Partial writes must preserve exactly one bounded payload.
                    count = min(3, len(value)); sent.extend(value[:count]); return count
                with patch.object(M.selectors, 'DefaultSelector', Selector), patch.object(M.os, 'set_blocking'), \
                     patch.object(M.os, 'read', side_effect=read), patch.object(M.os, 'write', side_effect=write), \
                     patch.object(M.time, 'monotonic', return_value=100):
                    if variant == 'valid':
                        self.assertEqual(M._exchange(proc, b'private-input', api, 155), (b'ok', b''))
                        self.assertEqual(sent, b'private-input')
                        self.assertTrue(proc.stdin.closed)
                    else:
                        with self.assertRaises(RuntimeError):
                            M._exchange(proc, b'private-input', api, 99 if variant == 'deadline' else 155)

    def test_04_receipt_exact_types_identity_and_negative_auth_required(self):
        variants = [({'negativeSqlstate': '08001'}, 0, b''), ({'negativeSqlstate': '28P02'}, 0, b''),
                    ({'positiveConnections': True}, 0, b''), ({'negativeConnections': 2}, 0, b''),
                    ({'redisPing': 'NOAUTH'}, 0, b''), ({'resourcesClosed': False}, 0, b''),
                    ({'readOnly': False}, 0, b''), ({'identityReads': 1}, 0, b''),
                    ({'databaseIdentity': {**IDENTITY, 'databaseOid': '16385'}}, 0, b''),
                    ({'private': 'secret'}, 0, b''), ({}, 2, b''), ({}, 0, b'raw exception')]
        M._child_receipt(child_receipt(), b'', 0, IDENTITY)
        for changes, code, stderr in variants:
            with self.subTest(changes=changes, code=code, stderr=bool(stderr)):
                with rig() as r:
                    r.exchange.return_value = child_receipt(**changes), stderr
                    r.proc.returncode = code
                    with self.assertRaisesRegex(RuntimeError, '^JDBC_PROBE_REFUSED_RETAIN$'):
                        M.run_probe(r.native, PRIVATE, r.api, r.p)
                    self.assertTrue(r.native.unknown)
                    self.assertTrue(all(x.closed for x in (r.proc.stdin, r.proc.stdout, r.proc.stderr)))
        with self.assertRaises(RuntimeError):
            M._child_receipt(b'{"status":"VERIFIED","status":"VERIFIED"}', b'', 0, IDENTITY)

    def test_05_production_success_exact_one_child_safe_args_and_final_health(self):
        with rig() as r:
            receipt = M.run_probe(r.native, PRIVATE, r.api, r.p)
            self.assertEqual(set(receipt), {'status', 'runId', 'positiveConnections', 'negativeConnections', 'negativeSqlstate',
                'redisPing', 'helperChildClosed', 'processGroupEmpty', 'outputDescriptorsClosed', 'unknown',
                'databaseIdentity', 'inputPins', 'elapsedSeconds'})
            self.assertEqual(receipt['inputPins'], r.pins)
            self.assertEqual(receipt['databaseIdentity'], IDENTITY)
            self.assertFalse(receipt['unknown'])
            self.assertEqual(len(r.native.health), 2)
            self.assertEqual(r.popen.call_count, 1)
            args, kwargs = r.popen.call_args
            self.assertNotIn(PRIVATE['JDY_DB_PASSWORD'], str(args) + str(kwargs) + json.dumps(receipt))
            self.assertTrue(kwargs['start_new_session'] and kwargs['close_fds'])
            self.assertEqual(kwargs['cwd'], M.OWNED / 'tmp')
            self.assertNotIn('JAVA_TOOL_OPTIONS', kwargs['env'])
            self.assertEqual(args[0][-1], 'A119JdbcProof')
            self.assertTrue(all(x.closed for x in (r.proc.stdin, r.proc.stdout, r.proc.stderr)))
            # The passed bytearray is cleared even though the fake exchange retained a reference.
            self.assertEqual(set(r.exchange.call_args.args[1]), {0})
        for variant in ('post_health', 'cancel', 'timeout', 'group_live', 'close_fd', 'bad_budget'):
            with self.subTest(variant=variant), rig() as r:
                if variant == 'post_health':
                    r.native.fail_after = True
                elif variant in ('cancel', 'timeout'):
                    r.exchange.side_effect = RuntimeError(variant + ': synthetic secret')
                elif variant == 'group_live':
                    r.api.command = lambda *args, **kwargs: types.SimpleNamespace(returncode=0, stdout='301002\n', stderr='')
                elif variant == 'close_fd':
                    r.proc.stdout.fail = True
                else:
                    r.p['budget']['hostProbeWallSeconds'] = True
                with self.assertRaisesRegex(RuntimeError, '^JDBC_PROBE_REFUSED_RETAIN$'):
                    M.run_probe(r.native, PRIVATE, r.api, r.p)
                self.assertTrue(r.native.unknown)
                self.assertTrue(r.proc.stderr.closed if variant != 'bad_budget' else r.popen.call_count == 0)

    def test_06_independent_cleanup_identity_failure_term_kill_and_group(self):
        for variant in ('term', 'kill', 'identity_drift', 'group_live', 'descriptor_failure'):
            with self.subTest(variant=variant), rig() as r:
                r.proc.returncode = None
                killed = []
                def killpg(pid, sig):
                    self.assertEqual(pid, r.proc.pid); killed.append(sig)
                    if variant != 'kill' or sig == M.signal.SIGKILL:
                        r.proc.returncode = -sig
                if variant == 'identity_drift':
                    r.api.child_identity = lambda *args, **kwargs: {**r.proof, 'psStartedAt': 'different'}
                if variant == 'group_live':
                    r.api.command = lambda *args, **kwargs: types.SimpleNamespace(returncode=0, stdout='301002\n', stderr='')
                if variant == 'descriptor_failure':
                    r.proc.stdout.fail = True
                with patch.object(M.os, 'killpg', side_effect=killpg):
                    closed = M._close_child(r.proc, r.proof, r.api, M.time.monotonic() + 5)
                self.assertTrue(closed[0])
                self.assertEqual(closed[1], variant != 'group_live')
                self.assertEqual(closed[2], variant != 'descriptor_failure')
                self.assertTrue(r.proc.stdin.closed and r.proc.stderr.closed)
                if variant == 'identity_drift':
                    self.assertTrue(r.proc.terminated)
                    self.assertEqual(killed, [])
                elif variant == 'kill':
                    self.assertEqual(killed, [M.signal.SIGTERM, M.signal.SIGKILL])
                else:
                    self.assertEqual(killed, [M.signal.SIGTERM])
        for uncertain in (False, True):
            with self.subTest(deferred_cancel=True, uncertain_identity=uncertain), rig() as r:
                r.proc.returncode = None
                watched = (M.signal.SIGINT, M.signal.SIGTERM, M.signal.SIGHUP)
                previous = {number: M.signal.getsignal(number) for number in watched}
                def invoke_cancel(*args, **kwargs):
                    for number in (M.signal.SIGTERM, M.signal.SIGINT, M.signal.SIGTERM):
                        M.signal.getsignal(number)(number, None)
                    return types.SimpleNamespace(returncode=1, stdout='', stderr='')
                r.api.command = invoke_cancel
                if uncertain:
                    r.api.child_identity = lambda *args, **kwargs: {**r.proof, 'psStartedAt': 'changed'}
                def terminate(pid, number):
                    self.assertEqual(pid, r.proc.pid)
                    r.proc.returncode = -number
                with patch.object(M.os, 'killpg', side_effect=terminate):
                    with self.assertRaisesRegex(RuntimeError, '^JDBC_CANCELLED_DURING_DRAIN$'):
                        M._close_child(r.proc, r.proof, r.api, M.time.monotonic() + 5)
                self.assertIsNotNone(r.proc.returncode)
                self.assertTrue(all(x.closed for x in (r.proc.stdin, r.proc.stdout, r.proc.stderr)))
                self.assertEqual({number: M.signal.getsignal(number) for number in watched}, previous)
        with rig() as r:
            def cancel_on_final_group(*args, **kwargs):
                M.signal.getsignal(M.signal.SIGHUP)(M.signal.SIGHUP, None)
                return types.SimpleNamespace(returncode=1, stdout='', stderr='')
            r.api.command = cancel_on_final_group
            with self.assertRaisesRegex(RuntimeError, '^JDBC_PROBE_REFUSED_RETAIN$'):
                M.run_probe(r.native, PRIVATE, r.api, r.p)
            self.assertTrue(r.native.unknown)
            self.assertTrue(all(x.closed for x in (r.proc.stdin, r.proc.stdout, r.proc.stderr)))


if __name__ == '__main__':
    unittest.main(verbosity=2)

"""Offline contracts: fake Engine Unix socket, local streams and fixed Perl only.

No Docker daemon, credentials, application endpoint or original test is used.
"""
import copy
import importlib.util
import json
import os
import pathlib
import signal
import socket
import struct
import subprocess
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


SOURCE = pathlib.Path(__file__).resolve().parents[1] / 'scripts/docker_exec_relay.py'
spec = importlib.util.spec_from_file_location('a119_relay_under_test', SOURCE)
relay = importlib.util.module_from_spec(spec)
spec.loader.exec_module(relay)
TARGETS = {'pg': {'containerId': 'a' * 64, 'host': '172.29.0.2', 'port': 5432},
           'redis': {'containerId': 'a' * 64, 'host': '172.29.0.3', 'port': 6379}}


def frame(data, channel=1):
    return struct.pack('>BxxxI', channel, len(data)) + data


class Native:
    def __init__(self):
        self.relay_targets = copy.deepcopy(TARGETS)
        self.guards = 0
        self.fail_at = None
        self.cli_checks = 0
        self.fast_checks = 0

    def daemon(self):
        pass

    def check(self, kind, key):
        assert kind == 'container' and key == 'a' * 64
        self.cli_checks += 1

    def assert_relay_targets(self, engine=None):
        self.guards += 1
        if engine is not None:
            assert isinstance(engine, relay.Engine)
            self.fast_checks += 1
        if self.fail_at is not None and self.guards >= self.fail_at:
            raise ValueError('private diagnostic must never escape')


class FakeEngine:
    def __init__(self, path):
        self.path = path
        self.listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.listener.bind(str(path))
        self.listener.listen(32)
        self.listener.settimeout(0.05)
        self.stop = threading.Event()
        self.lock = threading.Lock()
        self.threads, self.requests, self.execs, self.clients = [], [], {}, set()
        self.mode = 'echo'
        self.minimum = '1.24'
        self.version = '1.47'
        self.thread = threading.Thread(target=self.accept, daemon=True)
        self.thread.start()

    def accept(self):
        while not self.stop.is_set():
            try:
                client, _ = self.listener.accept()
            except socket.timeout:
                continue
            except OSError:
                return
            client.settimeout(3)
            with self.lock:
                self.clients.add(client)
            thread = threading.Thread(target=self.serve, args=(client,), daemon=True)
            self.threads.append(thread)
            thread.start()

    def response(self, client, obj, status=200, extra_length=0):
        body = json.dumps(obj).encode()
        client.sendall(('HTTP/1.1 %d OK\r\nContent-Length: %d\r\nConnection: close\r\n\r\n'
                        % (status, len(body) + extra_length)).encode() + body)

    def serve(self, client):
        try:
            header = bytearray()
            while not header.endswith(b'\r\n\r\n'):
                part = client.recv(1)
                if not part:
                    return
                header.extend(part)
            lines = header.decode().split('\r\n')
            method, path, _ = lines[0].split(' ')
            fields = dict(line.lower().split(': ', 1) for line in lines[1:] if line)
            body = bytearray()
            count = int(fields.get('content-length', '0'))
            while len(body) < count:
                body.extend(client.recv(count - len(body)))
            obj = json.loads(body) if body else None
            with self.lock:
                self.requests.append((method, path, obj))
            if path == '/version':
                self.response(client, {'MinAPIVersion': self.minimum, 'ApiVersion': self.version})
            elif path.endswith('/exec'):
                assert path == '/v1.45/containers/' + 'a' * 64 + '/exec'
                assert obj['Cmd'][:4] == ['/usr/bin/perl', '-f', '-e', relay.PERL_RELAY]
                assert obj['Tty'] is False and obj['Privileged'] is False
                with self.lock:
                    key = '%064x' % (len(self.execs) + 1)
                    self.execs[key] = {'command': obj, 'done': False, 'halfClosed': False}
                self.response(client, {'Id': key}, 201, 7 if self.mode == 'incomplete-create' else 0)
            elif path.endswith('/start'):
                key = path.split('/')[-2]
                assert obj == {'Detach': False, 'Tty': False}
                client.sendall(b'HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n')
                if self.mode == 'truncated':
                    while client.recv(32768):
                        pass
                    client.sendall(frame(b'fake-private-payload')[:-2])
                    self.execs[key]['done'] = True
                    return
                client.sendall(frame(b'fake-private-stderr', 2))
                pending = bytearray()
                while True:
                    data = client.recv(32768)
                    if not data:
                        self.execs[key]['halfClosed'] = True
                        break
                    if self.mode == 'probe':
                        pending.extend(data)
                        port = self.execs[key]['command']['Cmd'][-1]
                        if port == '5432' and len(pending) == 8:
                            assert pending == struct.pack('>II', 8, 80877103)
                            client.sendall(frame(b'N'))
                        elif port == '6379' and pending == b'*1\r\n$4\r\nPING\r\n':
                            client.sendall(frame(b'+PONG\r\n'))
                    else:
                        packet = frame(data)
                        # Deliberately fragment binary headers and payloads.
                        for size in (1, 2, 4, 3, 17):
                            client.sendall(packet[:size])
                            packet = packet[size:]
                        client.sendall(packet)
                self.execs[key]['done'] = True
            elif path.endswith('/json'):
                key = path.split('/')[-2]
                self.response(client, {'ID': key, 'ContainerID': ('b' if self.mode == 'wrong-owner' else 'a') * 64,
                                      'Running': self.mode == 'running' or not self.execs[key]['done'],
                                      'ExitCode': 9 if self.mode == 'nonzero' else 0})
            else:
                raise AssertionError('unexpected fake endpoint')
        except (OSError, AssertionError):
            # A deliberately truncated/budget-rejected client is expected in
            # negative contracts. The tests assert the relay's sticky receipt.
            pass
        finally:
            client.close()
            with self.lock:
                self.clients.discard(client)

    def close(self):
        self.stop.set()
        self.listener.close()
        with self.lock:
            for client in list(self.clients):
                try:
                    client.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
        self.thread.join(1)
        for thread in self.threads:
            thread.join(1)


class RelayContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='a119-offline-relay-')
        self.root = pathlib.Path(self.temp.name).resolve()
        self.private = self.root / 'private'
        self.private.mkdir(mode=0o700)
        self.fake = FakeEngine(self.root / 'engine.sock')
        self.native = Native()
        limits = dict(relay.LIMITS, closeSeconds=0.35, controlSeconds=1, idleSeconds=2, connectionSeconds=5)
        self.patches = [patch.object(relay, 'SOCKET_PATH', str(self.fake.path)),
                        patch.object(relay, 'HOST_PORTS', {'pg': 0, 'redis': 0}),
                        patch.object(relay, 'LIMITS', limits)]
        for item in self.patches:
            item.start()
        self.group = None

    def tearDown(self):
        if self.group is not None:
            try:
                self.group.close()
            except relay.RelayError:
                pass
        self.fake.close()
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def start(self):
        self.group = relay.RelayGroup(self.native, copy.deepcopy(TARGETS), self.private)
        self.group.start()
        for role, listener in zip(('pg', 'redis'), self.group.listeners):
            relay.HOST_PORTS[role] = listener.getsockname()[1]
        return self.group

    def exchange(self, payload=b'a\x00b', role='pg'):
        with socket.create_connection(('127.0.0.1', relay.HOST_PORTS[role]), timeout=2) as client:
            client.sendall(payload)
            client.shutdown(socket.SHUT_WR)
            received = bytearray()
            try:
                while True:
                    part = client.recv(65536)
                    if not part:
                        break
                    received.extend(part)
            except ConnectionResetError:
                pass
        deadline = time.monotonic() + 3
        while self.group.active and time.monotonic() < deadline:
            time.sleep(0.01)
        return bytes(received)

    def test_binary_nul_fragmented_frames_half_close_and_exact_inspect(self):
        group = self.start()
        payload = bytes(range(256)) * 768
        self.assertEqual(self.exchange(payload), payload)
        result = group.close()
        self.assertEqual((result['closed'], result['unknown'], result['execsCreated'], result['execsClosed']), (True, False, 1, 1))
        self.assertTrue(result['localConnectionsDrained'])
        self.assertTrue(next(iter(self.fake.execs.values()))['halfClosed'])
        journal = (self.private / 'relay-execs.jsonl').read_bytes()
        self.assertNotIn(b'fake-private-stderr', journal)
        self.assertNotIn(bytes(range(256)), journal)
        self.assertEqual([json.loads(x)['kind'] for x in journal.splitlines()], ['CREATE_INTENT', 'CREATED', 'CLOSED'])
        self.assertEqual(group.close(), result)
        self.assertEqual(self.native.cli_checks, 1)
        self.assertGreaterEqual(self.native.fast_checks, 3)

    def test_remote_deadline_is_fixed_before_connect_and_cannot_return_zero(self):
        self.assertIn('$SIG{ALRM}=sub { exit 76 }; alarm 1800;', relay.PERL_RELAY)
        self.assertLess(relay.PERL_RELAY.index('alarm 1800'), relay.PERL_RELAY.index('IO::Socket::INET->new'))
        self.assertIn('IO::Select->select($r,$w,undef,1800)', relay.PERL_RELAY)
        server = socket.socket()
        server.bind(('127.0.0.1', 0))
        server.listen(1)
        server.settimeout(3)
        process = subprocess.Popen(['/usr/bin/perl', '-f', '-e', relay.PERL_RELAY, '--', '127.0.0.1', str(server.getsockname()[1])],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        try:
            peer, _ = server.accept()
            with peer:
                peer.settimeout(3)
                os.kill(process.pid, signal.SIGALRM)
                self.assertEqual(peer.recv(1), b'')
            stdout, stderr = process.communicate(timeout=3)
            self.assertEqual((process.returncode, stdout, stderr), (76, b'', b''))
        finally:
            if process.poll() is None:
                process.kill()
                process.communicate(timeout=2)
            server.close()
        self.fake.mode = 'nonzero'
        group = self.start()
        self.exchange()
        with self.assertRaises(relay.RelayError):
            group.close()
        self.assertIn('EXEC_EXIT_NOT_ZERO', group.close_outcome()['errors'])

    def test_fixed_pg_and_redis_probe_closes_both_execs(self):
        self.fake.mode = 'probe'
        group = self.start()
        self.assertEqual(group.probe(), {'postgresSslRequestRejected': True, 'redisPingVerified': True,
                                       'probeExecsClosed': True, 'protocolPayloadLogged': False})
        self.assertEqual(group.close()['execsClosed'], 2)

    def test_frames_reject_truncation_invalid_stream_reserved_bits_and_size(self):
        for wire in (b'\x03\0\0\0\0\0\0\0', b'\x01\x01\0\0\0\0\0\0',
                     struct.pack('>BxxxI', 1, relay.LIMITS['frameBytes'] + 1)):
            with self.assertRaises(relay.RelayError):
                relay.Frames().feed(wire)
        decoder = relay.Frames()
        decoder.feed(frame(b'abcdef')[:-1])
        with self.assertRaisesRegex(relay.RelayError, 'FRAME_TRUNCATED'):
            decoder.finish()

    def test_remote_running_is_unknown_even_after_local_eof_and_close(self):
        self.fake.mode = 'running'
        group = self.start()
        self.exchange()
        with self.assertRaises(relay.RelayError) as failure:
            group.close()
        self.assertTrue(failure.exception.receipt['unknown'])
        self.assertIn('EXEC_STILL_RUNNING', group.close_outcome()['errors'])
        self.assertFalse(group.close_outcome()['closed'])
        with self.assertRaises(relay.RelayError):
            group.close()
        with self.assertRaises(relay.RelayError):
            group.assert_healthy()
        self.assertEqual(len(self.fake.execs), 1)

    def test_remote_container_identity_mismatch_never_accepts_zero_exit(self):
        self.fake.mode = 'wrong-owner'
        group = self.start()
        self.exchange()
        self.assertIn('EXEC_INSPECT_IDENTITY', group.close_outcome()['errors'])
        with self.assertRaises(relay.RelayError):
            group.close()

    def test_remote_nonzero_exit_retained(self):
        self.fake.mode = 'nonzero'
        group = self.start()
        self.exchange()
        self.assertIn('EXEC_EXIT_NOT_ZERO', group.close_outcome()['errors'])
        with self.assertRaises(relay.RelayError):
            group.close()

    def test_truncated_response_stays_unknown_despite_zero_remote_exit(self):
        self.fake.mode = 'truncated'
        group = self.start()
        self.exchange()
        self.assertIn('FRAME_TRUNCATED', group.close_outcome()['errors'])
        with self.assertRaises(relay.RelayError):
            group.close()

    def test_incomplete_create_body_is_not_a_successful_exec_id(self):
        self.fake.mode = 'incomplete-create'
        group = self.start()
        self.exchange()
        self.assertEqual(group.close_outcome()['execsCreated'], 0)
        self.assertTrue(group.close_outcome()['unknown'])
        self.assertFalse(any(path.endswith('/start') for _, path, _ in self.fake.requests))

    def test_forbidden_targets_and_unbound_caller_input_rejected_before_engine(self):
        variants = []
        for field, value in [('host', '127.0.0.1'), ('host', '8.8.8.8'), ('host', '::1'),
                             ('port', 5433), ('port', True), ('containerId', 'b' * 64)]:
            target = copy.deepcopy(TARGETS)
            target['pg'][field] = value
            variants.append(target)
        target = copy.deepcopy(TARGETS)
        target['extra'] = {}
        variants.append(target)
        target = copy.deepcopy(TARGETS)
        target['pg']['host'] = '172.29.0.9'
        variants.append(target)
        for target in variants:
            with self.assertRaises(relay.RelayError):
                relay.RelayGroup(self.native, target, self.private)
        self.assertEqual(self.fake.requests, [])

    def test_identity_guard_failure_before_send_does_not_create_exec(self):
        group = self.start()
        self.native.fail_at = 2
        self.exchange()
        self.assertEqual(len(self.fake.execs), 0)
        self.assertIn('NATIVE_IDENTITY_GUARD', group.close_outcome()['errors'])
        self.assertNotIn('private diagnostic', json.dumps(group.close_outcome()))

    def test_identity_drift_after_create_blocks_start_and_stays_unknown(self):
        group = self.start()
        self.native.fail_at = 3
        self.exchange()
        self.assertEqual(len(self.fake.execs), 1)
        self.assertFalse(any(path.endswith('/start') for _, path, _ in self.fake.requests))
        self.assertTrue(group.close_outcome()['unknown'])

    def test_connection_and_cumulative_budget_reject_before_extra_exec(self):
        group = self.start()
        relay.LIMITS['connections'] = 1
        self.assertEqual(self.exchange(), b'a\x00b')
        self.exchange(b'excess')
        self.assertEqual(len(self.fake.execs), 1)
        self.assertIn('CONNECTION_BUDGET', group.close_outcome()['errors'])
        candidate = relay.RelayGroup(self.native, copy.deepcopy(TARGETS), self.private)
        candidate.active = relay.LIMITS['concurrent']
        with self.assertRaisesRegex(relay.RelayError, 'CONNECTION_BUDGET'):
            candidate._reserve()
        self.assertTrue(group.close_outcome()['unknown'])

    def test_byte_budgets_fail_closed_without_protocol_logging(self):
        group = self.start()
        relay.LIMITS['connectionBytes'] = 20
        self.exchange(b'x' * 200)
        self.assertIn('BYTE_BUDGET', group.close_outcome()['errors'])
        with self.assertRaises(relay.RelayError):
            group.close()
        with patch.dict(relay.LIMITS, {'connectionBytes': 100, 'totalBytes': 10}):
            group.total_bytes = 9
            with self.assertRaisesRegex(relay.RelayError, 'BYTE_BUDGET'):
                group._charge(2, 0)

    def test_concurrent_close_is_single_flight(self):
        group = self.start()
        results = []
        threads = [threading.Thread(target=lambda: results.append(group.close())) for _ in range(3)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(2)
        self.assertEqual(len(results), 3)
        self.assertTrue(all(value == results[0] and value['closed'] for value in results))

    def test_fixed_api_version_must_be_supported_before_listening(self):
        self.fake.minimum = '1.46'
        self.group = relay.RelayGroup(self.native, copy.deepcopy(TARGETS), self.private)
        with self.assertRaisesRegex(relay.RelayError, 'RELAY_START_FAILED'):
            self.group.start()
        self.assertEqual(self.fake.execs, {})
        self.assertEqual(self.group.listeners, [])

    def test_fixed_perl_binary_halfclose_drains_large_response_without_children(self):
        # Executes only the fixed relay text against a loopback fake byte server.
        # This proves socket SHUT_WR semantics that a fake Docker API cannot.
        server = socket.socket()
        server.bind(('127.0.0.1', 0))
        server.listen(1)
        server.settimeout(5)
        received = []
        payload = bytes(range(256)) * 2048
        response = payload[::-1]
        def database():
            client, _ = server.accept()
            with client:
                data = bytearray()
                while True:
                    part = client.recv(65536)
                    if not part:
                        break
                    data.extend(part)
                received.append(bytes(data))
                client.sendall(response)
        thread = threading.Thread(target=database, daemon=True)
        thread.start()
        process = None
        try:
            process = subprocess.Popen(['/usr/bin/perl', '-f', '-e', relay.PERL_RELAY, '--', '127.0.0.1', str(server.getsockname()[1])],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                       env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
            stdout, stderr = process.communicate(payload, timeout=8)
            self.assertEqual(process.returncode, 0)
            self.assertEqual(stderr, b'')
            self.assertEqual(stdout, response)
            thread.join(1)
            self.assertEqual(received, [payload])
        finally:
            if process is not None and process.poll() is None:
                process.kill()
                process.communicate(timeout=2)
            server.close()
            thread.join(1)


if __name__ == '__main__':
    unittest.main(verbosity=2)

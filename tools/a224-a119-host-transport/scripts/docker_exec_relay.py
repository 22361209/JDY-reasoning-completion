"""One-run, two-target A119 transport. No protocol data is logged or exported."""
import copy
import hashlib
import http.client
import ipaddress
import json
import os
import pathlib
import re
import select
import socket
import stat
import struct
import threading
import time


SOCKET_PATH = '/Users/linzhenyue/.docker/run/docker.sock'
API = '/v1.45'
HOST_PORTS = {'pg': 54278, 'redis': 63278}
LIMITS = {'concurrent': 128, 'connections': 4096, 'connectionBytes': 128 * 1024**2,
          'totalBytes': 1024**3, 'idleSeconds': 1800, 'connectionSeconds': 1800,
          'closeSeconds': 20, 'controlSeconds': 10, 'frameBytes': 1024**2}

# Fixed single-process database-protocol bridge, not an arbitrary command proxy.
# EOF on stdin drains queued input then half-closes the actual database TCP socket.
# Database EOF drains stdout and exits. No child process or credential argument.
PERL_RELAY = r'''
use strict; use IO::Socket::INET; use IO::Select;
use Socket qw(SHUT_WR); use Fcntl qw(F_GETFL F_SETFL O_NONBLOCK);
use Errno qw(EAGAIN EWOULDBLOCK EINTR);
$SIG{PIPE}='IGNORE'; $SIG{TERM}=sub { exit 74 }; $SIG{INT}=sub { exit 74 };
$SIG{ALRM}=sub { exit 76 }; alarm 1800;
my $s=IO::Socket::INET->new(PeerAddr=>$ARGV[0],PeerPort=>$ARGV[1],Proto=>'tcp',Timeout=>10) or exit 71;
for my $f (\*STDIN,\*STDOUT,$s) {
 binmode($f) or exit 72;
 my $flags=fcntl($f,F_GETFL,0); defined($flags) or exit 72;
 defined(fcntl($f,F_SETFL,$flags|O_NONBLOCK)) or exit 72;
}
my ($up,$down,$in_eof,$net_eof,$half)=('', '', 0, 0, 0);
while (1) {
 if ($in_eof && !length($up) && !$half) { shutdown($s,SHUT_WR) or exit 73; $half=1; }
 if ($net_eof && !length($down)) { length($up)==0 or exit 73; close($s); exit 0; }
 my $r=IO::Select->new(); my $w=IO::Select->new();
 $r->add(\*STDIN) if !$in_eof && !$net_eof && length($up)<65536;
 $r->add($s) if !$net_eof && length($down)<65536;
 $w->add($s) if length($up); $w->add(\*STDOUT) if length($down);
 my ($rr,$ww)=IO::Select->select($r,$w,undef,1800);
 defined($rr) && (@$rr || @$ww) or exit 75;
 for my $f (@$rr) {
  my $buf=''; my $n=sysread($f,$buf,65536);
  if (!defined($n)) { next if $! == EAGAIN || $! == EWOULDBLOCK || $! == EINTR; exit 73; }
  if (fileno($f)==fileno(STDIN)) { if ($n==0) {$in_eof=1} else {$up.=$buf} }
  else { if ($n==0) {$net_eof=1} else {$down.=$buf} }
 }
 for my $f (@$ww) {
  my $to_net=fileno($f)==fileno($s); my $buf=$to_net ? \$up : \$down;
  my $n=syswrite($f,$$buf);
  if (!defined($n)) { next if $! == EAGAIN || $! == EWOULDBLOCK || $! == EINTR; exit 73; }
  $n>0 or exit 73; substr($$buf,0,$n,'');
 }
}
'''


class RelayError(RuntimeError):
    def __init__(self, code, receipt=None):
        super().__init__(code)
        self.code, self.receipt = code, receipt


def require(condition, code):
    if not condition:
        raise RelayError(code)


class Frames:
    """Docker non-TTY framing, including fragmented headers/payloads."""
    def __init__(self):
        self.buffer = bytearray()
        self.header = None

    def feed(self, data):
        self.buffer.extend(data)
        result = []
        while True:
            if self.header is None:
                if len(self.buffer) < 8:
                    break
                stream, a, b, c, size = struct.unpack('>BBBBI', self.buffer[:8])
                require(stream in (1, 2) and (a, b, c) == (0, 0, 0), 'FRAME_HEADER_INVALID')
                require(size <= LIMITS['frameBytes'], 'FRAME_LIMIT')
                self.header = stream, size
                del self.buffer[:8]
            stream, size = self.header
            if len(self.buffer) < size:
                break
            result.append((stream, bytes(self.buffer[:size])))
            del self.buffer[:size]
            self.header = None
        return result

    def finish(self):
        require(self.header is None and not self.buffer, 'FRAME_TRUNCATED')


class UnixHTTP(http.client.HTTPConnection):
    def __init__(self, opener):
        super().__init__('localhost', timeout=LIMITS['controlSeconds'])
        self.opener = opener

    def connect(self):
        self.sock = self.opener()


class Engine:
    def __init__(self):
        self.identity = self.socket_identity()

    @staticmethod
    def socket_identity():
        info = os.stat(SOCKET_PATH)
        require(stat.S_ISSOCK(info.st_mode) and info.st_uid == os.getuid(), 'ENGINE_SOCKET_OWNER')
        return info.st_dev, info.st_ino, info.st_uid

    def open(self):
        require(self.socket_identity() == self.identity, 'ENGINE_SOCKET_DRIFT')
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.settimeout(LIMITS['controlSeconds'])
            sock.connect(SOCKET_PATH)
            require(self.socket_identity() == self.identity, 'ENGINE_SOCKET_DRIFT')
            return sock
        except BaseException:
            sock.close()
            raise

    def json(self, method, path, body=None, status=200):
        conn = UnixHTTP(self.open)
        try:
            data = None if body is None else json.dumps(body, separators=(',', ':')).encode()
            conn.request(method, path, body=data, headers={'Content-Type': 'application/json', 'Connection': 'close'})
            response = conn.getresponse()
            require(response.status == status, 'ENGINE_HTTP_STATUS')
            raw = response.read(1024**2 + 1)
            require(len(raw) <= 1024**2, 'ENGINE_BODY_LIMIT')
            require(response.length in (None, 0), 'ENGINE_BODY_INCOMPLETE')
            result = json.loads(raw)
            require(type(result) is dict, 'ENGINE_BODY_INVALID')
            return result
        except RelayError:
            raise
        except BaseException:
            raise RelayError('ENGINE_CONTROL_INCOMPLETE') from None
        finally:
            conn.close()

    def version(self):
        value = self.json('GET', '/version')
        def parse(text):
            require(type(text) is str and re.fullmatch(r'\d+\.\d+', text), 'ENGINE_API_VERSION')
            return tuple(map(int, text.split('.')))
        require(parse(value.get('MinAPIVersion')) <= (1, 45) <= parse(value.get('ApiVersion')), 'ENGINE_API_VERSION')

    def create(self, target):
        value = self.json('POST', API + '/containers/' + target['containerId'] + '/exec', {
            'AttachStdin': True, 'AttachStdout': True, 'AttachStderr': True,
            'Tty': False, 'Privileged': False,
            'Env': ['PERL5OPT=', 'PERL5LIB=', 'PERLLIB=', 'PERL_UNICODE=', 'PERLIO=', 'LC_ALL=C'],
            'Cmd': ['/usr/bin/perl', '-f', '-e', PERL_RELAY, '--', target['host'], str(target['port'])]}, 201)
        key = value.get('Id')
        require(type(key) is str and re.fullmatch(r'[a-f0-9]{64}', key), 'EXEC_ID_UNKNOWN')
        return key

    def attach(self, key):
        sock = self.open()
        try:
            body = b'{"Detach":false,"Tty":false}'
            request = ('POST ' + API + '/exec/' + key + '/start HTTP/1.1\r\nHost: localhost\r\n'
                       'Content-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n'
                       'Content-Length: ' + str(len(body)) + '\r\n\r\n').encode() + body
            sock.sendall(request)
            header = bytearray()
            # Read exactly headers: no buffered reader can consume binary bytes.
            while not header.endswith(b'\r\n\r\n'):
                require(len(header) < 16384, 'EXEC_UPGRADE_HEADER_LIMIT')
                part = sock.recv(1)
                require(bool(part), 'EXEC_UPGRADE_INCOMPLETE')
                header.extend(part)
            lines = bytes(header).decode('ascii').split('\r\n')
            require(lines[0].split(' ', 2)[:2] == ['HTTP/1.1', '101'], 'EXEC_UPGRADE_STATUS')
            fields = {}
            for line in lines[1:]:
                if line:
                    name, value = line.split(':', 1)
                    require(name.lower() not in fields, 'EXEC_UPGRADE_HEADER_DUPLICATE')
                    fields[name.lower()] = value.strip().lower()
            require(fields.get('upgrade') == 'tcp' and fields.get('connection') == 'upgrade', 'EXEC_UPGRADE_HEADERS')
            return sock
        except RelayError:
            sock.close()
            raise
        except BaseException:
            sock.close()
            raise RelayError('EXEC_UPGRADE_INCOMPLETE') from None

    def inspect(self, key):
        return self.json('GET', API + '/exec/' + key + '/json')


class RelayGroup:
    def __init__(self, native, targets, private_output_dir):
        require(type(targets) is dict and set(targets) == {'pg', 'redis'}, 'TARGETS_INVALID')
        for role, port in (('pg', 5432), ('redis', 6379)):
            target = targets[role]
            require(type(target) is dict and set(target) == {'containerId', 'host', 'port'}, 'TARGET_INVALID')
            require(type(target['containerId']) is str and re.fullmatch(r'[a-f0-9]{64}', target['containerId']), 'TARGET_CONTAINER')
            require(type(target['port']) is int and target['port'] == port, 'TARGET_PORT')
            try:
                address = ipaddress.IPv4Address(target['host'])
                require(type(target['host']) is str and str(address) == target['host'] and address.is_private
                        and not (address.is_loopback or address.is_link_local or address.is_multicast or address.is_unspecified), 'TARGET_ADDRESS')
            except RelayError:
                raise
            except BaseException:
                raise RelayError('TARGET_ADDRESS') from None
        require(targets['pg']['containerId'] == targets['redis']['containerId']
                and targets['pg']['host'] != targets['redis']['host'], 'TARGET_OWNERSHIP')
        require(targets == native.relay_targets, 'TARGET_NATIVE_BINDING')
        self.native, self.targets = native, copy.deepcopy(targets)
        directory = pathlib.Path(private_output_dir)
        require(str(directory) == str(directory.resolve()) and directory.is_absolute(), 'PRIVATE_DIRECTORY_CANONICAL')
        info = directory.stat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
                and stat.S_IMODE(info.st_mode) == 0o700, 'PRIVATE_DIRECTORY_OWNER_MODE')
        self.directory, self.directory_identity = directory, (info.st_dev, info.st_ino, info.st_uid)
        self.lock, self.guard_lock = threading.RLock(), threading.RLock()
        self.stop, self.close_done = threading.Event(), threading.Event()
        self.listeners, self.acceptors, self.workers, self.clients, self.streams = [], [], [], set(), set()
        self.execs, self.errors = {}, []
        self.accepted = self.active = self.total_bytes = 0
        self.started = self.closing = self.unknown = False
        self.engine = self.journal = None
        self.closed_receipt = None

    def _fail(self, code):
        with self.lock:
            self.unknown = True
            if code not in self.errors:
                self.errors.append(code)

    def _guard(self):
        try:
            with self.guard_lock:
                require(self.targets == self.native.relay_targets, 'TARGET_NATIVE_DRIFT')
                if self.engine is None:
                    self.native.daemon()
                    self.native.check('container', self.targets['pg']['containerId'])
                    self.native.assert_relay_targets()
                else:
                    self.native.assert_relay_targets(engine=self.engine)
        except BaseException:
            raise RelayError('NATIVE_IDENTITY_GUARD') from None

    def _record(self, value):
        with self.lock:
            try:
                raw = (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode()
                require(self.journal is not None, 'EXEC_JOURNAL_MISSING')
                directory = self.directory.stat()
                require((directory.st_dev, directory.st_ino, directory.st_uid) == self.directory_identity
                        and stat.S_IMODE(directory.st_mode) == 0o700, 'EXEC_JOURNAL_DIRECTORY')
                info = os.fstat(self.journal)
                require(info.st_uid == os.getuid() and info.st_nlink == 1
                        and stat.S_IMODE(info.st_mode) == 0o600, 'EXEC_JOURNAL_IDENTITY')
                view = memoryview(raw)
                while view:
                    written = os.write(self.journal, view)
                    require(written > 0, 'EXEC_JOURNAL_WRITE')
                    view = view[written:]
                os.fsync(self.journal)
            except BaseException:
                raise RelayError('EXEC_JOURNAL_WRITE') from None

    def start(self):
        require(not self.started and not self.closing and not self.unknown, 'RELAY_SINGLE_START')
        try:
            self._guard()
            self.engine = Engine()
            self.engine.version()
            self.journal = os.open(self.directory / 'relay-execs.jsonl', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            for role in ('pg', 'redis'):
                listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                self.listeners.append(listener)
                listener.bind(('127.0.0.1', HOST_PORTS[role]))
                listener.listen(LIMITS['concurrent'])
                listener.settimeout(0.2)
            self.started = True
            for role, listener in zip(('pg', 'redis'), self.listeners):
                thread = threading.Thread(target=self._accept, args=(role, listener), name='a119-relay-' + role)
                self.acceptors.append(thread)
                thread.start()
            return self
        except BaseException:
            self._fail('RELAY_START_FAILED')
            try:
                self.close()
            except RelayError:
                pass
            raise RelayError('RELAY_START_FAILED', self.close_outcome()) from None

    def _reserve(self):
        with self.lock:
            require(not self.stop.is_set() and not self.unknown, 'RELAY_NOT_HEALTHY')
            require(self.active < LIMITS['concurrent'] and self.accepted < LIMITS['connections'], 'CONNECTION_BUDGET')
            self.accepted += 1
            self.active += 1

    def _accept(self, role, listener):
        while not self.stop.is_set():
            client = None
            reserved = False
            try:
                client, address = listener.accept()
                require(address[0] == '127.0.0.1', 'CLIENT_NOT_LOOPBACK')
                self._reserve()
                reserved = True
                client.settimeout(LIMITS['controlSeconds'])
                with self.lock:
                    self.clients.add(client)
                    worker = threading.Thread(target=self._serve, args=(role, client), name='a119-relay-connection')
                    self.workers.append(worker)
                    worker.start()
                client = None
            except socket.timeout:
                continue
            except BaseException as error:
                if not self.stop.is_set():
                    self._fail(error.code if isinstance(error, RelayError) else 'ACCEPT_FAILED')
                if client is not None:
                    client.close()
                    if reserved:
                        with self.lock:
                            self.active -= 1
                            self.clients.discard(client)
                if self.unknown:
                    return

    def _charge(self, amount, connection_bytes):
        with self.lock:
            require(connection_bytes + amount <= LIMITS['connectionBytes']
                    and self.total_bytes + amount <= LIMITS['totalBytes'], 'BYTE_BUDGET')
            self.total_bytes += amount
        return connection_bytes + amount

    def _transfer(self, client, stream):
        frames = Frames()
        began = last = time.monotonic()
        count, client_eof, remote_eof, half_closed = 0, False, False, False
        upstream, downstream = bytearray(), bytearray()
        client.setblocking(False)
        stream.setblocking(False)
        while True:
            now = time.monotonic()
            require(now - began < LIMITS['connectionSeconds'] and now - last < LIMITS['idleSeconds'], 'CONNECTION_TIMEOUT')
            if client_eof and not upstream and not half_closed:
                stream.shutdown(socket.SHUT_WR)
                half_closed = True
            if remote_eof and not downstream:
                require(not upstream, 'REMOTE_EOF_WITH_PENDING_INPUT')
                client.shutdown(socket.SHUT_WR)
                return {'remoteEof': True, 'hostInputEof': client_eof, 'bytes': count}
            readers = ([] if remote_eof or len(downstream) >= 65536 else [stream])
            if not client_eof and not remote_eof and len(upstream) < 65536:
                readers.append(client)
            writers = ([stream] if upstream else []) + ([client] if downstream else [])
            ready, writable, _ = select.select(readers, writers, [], 0.2)
            for source in ready:
                try:
                    data = source.recv(65536)
                except BlockingIOError:
                    continue
                if source is client:
                    if data:
                        count = self._charge(len(data), count)
                        upstream.extend(data)
                    else:
                        client_eof = True
                else:
                    if not data:
                        frames.finish()
                        remote_eof = True
                    else:
                        count = self._charge(len(data), count)
                        for channel, payload in frames.feed(data):
                            if channel == 1 and payload:
                                downstream.extend(payload)
                            # STDERR never enters the protocol or any log.
                last = time.monotonic()
            for destination in writable:
                buffer = upstream if destination is stream else downstream
                try:
                    sent = destination.send(buffer)
                except BlockingIOError:
                    continue
                require(sent > 0, 'STREAM_WRITE_INCOMPLETE')
                del buffer[:sent]
                last = time.monotonic()

    def _inspect_closed(self, key, target):
        deadline = time.monotonic() + LIMITS['closeSeconds']
        while True:
            self._guard()
            value = self.engine.inspect(key)
            require(value.get('ID') == key and value.get('ContainerID') == target['containerId']
                    and type(value.get('Running')) is bool, 'EXEC_INSPECT_IDENTITY')
            if not value['Running']:
                require(type(value.get('ExitCode')) is int and value['ExitCode'] == 0, 'EXEC_EXIT_NOT_ZERO')
                return
            require(time.monotonic() < deadline, 'EXEC_STILL_RUNNING')
            time.sleep(0.05)

    def _serve(self, role, client):
        stream, key = None, None
        target = self.targets[role]
        try:
            self._guard()
            require(not self.unknown, 'RELAY_NOT_HEALTHY')
            self._record({'kind': 'CREATE_INTENT', 'role': role})
            key = self.engine.create(target)
            with self.lock:
                require(key not in self.execs, 'EXEC_ID_REUSED')
                self.execs[key] = {'role': role, 'closed': False}
            self._record({'kind': 'CREATED', 'role': role, 'execId': key})
            self._guard()
            stream = self.engine.attach(key)
            with self.lock:
                self.streams.add(stream)
            transfer = self._transfer(client, stream)
            stream.close()
            with self.lock:
                self.streams.discard(stream)
            stream = None
            self._inspect_closed(key, target)
            self._record({'kind': 'CLOSED', 'execId': key, 'exitCode': 0, **transfer})
            with self.lock:
                self.execs[key]['closed'] = True
        except BaseException as error:
            self._fail(error.code if isinstance(error, RelayError) else 'CONNECTION_OUTCOME_UNKNOWN')
            # Even if a later inspect says stopped, lost transfer/identity evidence
            # remains sticky. No automatic exec retry or remote kill.
            if key is not None:
                try:
                    self._inspect_closed(key, target)
                except BaseException:
                    self._fail('EXEC_CLOSE_UNPROVEN')
        finally:
            if stream is not None:
                stream.close()
                with self.lock:
                    self.streams.discard(stream)
            client.close()
            with self.lock:
                self.clients.discard(client)
                self.active -= 1

    def assert_healthy(self):
        try:
            self._guard()
        except RelayError as error:
            self._fail(error.code)
        with self.lock:
            require(self.started and not self.unknown, 'RELAY_UNHEALTHY')
        return True

    def probe(self):
        self.assert_healthy()
        try:
            for role, request, expected in (('pg', struct.pack('>II', 8, 80877103), b'N'),
                                             ('redis', b'*1\r\n$4\r\nPING\r\n', b'+PONG\r\n')):
                with socket.create_connection(('127.0.0.1', HOST_PORTS[role]), timeout=LIMITS['controlSeconds']) as client:
                    client.sendall(request)
                    reply = bytearray()
                    while len(reply) < len(expected):
                        data = client.recv(len(expected) - len(reply))
                        require(bool(data), 'PROBE_RESPONSE_INCOMPLETE')
                        reply.extend(data)
                    require(bytes(reply) == expected, 'PROBE_RESPONSE_MISMATCH')
                    client.shutdown(socket.SHUT_WR)
                    require(client.recv(1) == b'', 'PROBE_TRAILING_BYTES')
            deadline = time.monotonic() + LIMITS['closeSeconds']
            while self.active and time.monotonic() < deadline:
                time.sleep(0.01)
            require(self.active == 0, 'PROBE_DRAIN_INCOMPLETE')
            self.assert_healthy()
            return {'postgresSslRequestRejected': True, 'redisPingVerified': True,
                    'probeExecsClosed': True, 'protocolPayloadLogged': False}
        except BaseException:
            self._fail('PROBE_FAILED')
            raise RelayError('PROBE_FAILED', self.close_outcome()) from None

    def close_outcome(self):
        with self.lock:
            if self.closed_receipt is not None:
                return copy.deepcopy(self.closed_receipt)
            return self._receipt(False)

    def _receipt(self, closed):
        return {'closed': closed, 'unknown': self.unknown, 'connectionsAccepted': self.accepted,
                'execsCreated': len(self.execs), 'execsClosed': sum(row['closed'] for row in self.execs.values()),
                'localConnectionsDrained': self.active == 0 and not self.clients and not self.streams,
                'errors': list(self.errors), 'limits': dict(LIMITS), 'protocolPayloadLogged': False}

    def close(self):
        with self.lock:
            first = not self.closing
            self.closing = True
        if not first:
            require(self.close_done.wait(LIMITS['closeSeconds'] * 2 + LIMITS['controlSeconds']), 'CLOSE_IN_PROGRESS')
            value = self.close_outcome()
            if not value['closed']:
                raise RelayError('RELAY_CLOSE_UNPROVEN', value)
            return value
        try:
            self.stop.set()
            for listener in self.listeners:
                listener.close()
            deadline = time.monotonic() + LIMITS['closeSeconds']
            # Finish acceptors before taking the worker snapshot: an accept may
            # already have passed reserve() when close sets the stop event.
            for thread in self.acceptors:
                if thread.ident is not None:
                    thread.join(max(0, deadline - time.monotonic()))
            with self.lock:
                workers = list(self.workers)
            for thread in workers:
                if thread.ident is not None:
                    thread.join(max(0, deadline - time.monotonic()))
            if any(thread.is_alive() for thread in self.acceptors + self.workers):
                self._fail('LOCAL_DRAIN_TIMEOUT')
                with self.lock:
                    for client in list(self.clients) + list(self.streams):
                        try:
                            client.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                        client.close()
                abort_deadline = time.monotonic() + LIMITS['controlSeconds'] + LIMITS['closeSeconds']
                for thread in workers:
                    if thread.ident is not None:
                        thread.join(max(0, abort_deadline - time.monotonic()))
            try:
                self._guard()
            except RelayError as error:
                self._fail(error.code)
            with self.lock:
                if self.active or self.clients or self.streams or any(thread.is_alive() for thread in self.acceptors + self.workers):
                    self._fail('LOCAL_DRAIN_UNPROVEN')
                if any(not row['closed'] for row in self.execs.values()):
                    self._fail('EXEC_CLOSE_UNPROVEN')
                if self.journal is not None:
                    try:
                        os.fsync(self.journal)
                        os.close(self.journal)
                    except OSError:
                        self._fail('EXEC_JOURNAL_CLOSE')
                    self.journal = None
                self.closed_receipt = self._receipt(not self.unknown)
        except BaseException:
            self._fail('RELAY_CLOSE_UNPROVEN')
            with self.lock:
                self.closed_receipt = self._receipt(False)
        finally:
            self.close_done.set()
        value = self.close_outcome()
        if not value['closed']:
            raise RelayError('RELAY_CLOSE_UNPROVEN', value)
        return value

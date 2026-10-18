"""Fixed read-only projection for the failed c2e6 A119 relay preflight.

No attach/start/exec-create/kill, private content export, or retry capability.
Only the two named files in this run's private root may be read. Run by root
after review; importing this module performs no file or Engine operation.
"""
import ast
import hashlib
import http.client
import ipaddress
import json
import os
import pathlib
import re
import socket
import stat
import sys

RUN = 'c2e6cc1037664670baef3e85e4653e5b'
OLD_OWNER = 'ce81d7bc90e54ab387bb1dfa79ffeb67'
PREFIX = 'a119-' + OLD_OWNER
PRIVATE = pathlib.Path('/private/tmp/a119-recovery.' + RUN)
EVIDENCE = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-host-transport-20261019-0228/evidence')
OUTPUT = EVIDENCE / 'relay-diagnostic-public.json'
CLOSE = EVIDENCE.parent / 'actual/relay-close.json'
CLOSE_SHA = '403f4f6b9e9e5a2e34423173c9bac61291f0e34d84590b9c466c6472da43a5e8'
SOURCE = pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-host-transport/scripts/docker_exec_relay.py')
SOURCE_SHA = '04be57927e02ad387be7cbbe264d425edb390caf87a60ea26e3c9dea977ed361'
SNAPSHOT_SHA = '2c920ffdf145a84b14d522414a7025611fdd204565114e1f64287fc8c369d371'
PG = '9cbf8797c3a02544f72ebd6bf9a0c2f79d83fd67fafb935fed1d140fbfa9336b'
REDIS = 'e0368164a4de7c0618bcab6a64cc4b249d83e168baf15fe510db825e6968f9f5'
NETWORK = '9f8bd4bdb1238195441309946b76cbb977c18a80e98c742d4ac86e3036a8a7ab'
PG_IMAGE = 'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171'
PG_STARTED = '2026-10-18T18:05:36.733057505Z'
DAEMON = '1bce7378-0b88-44f3-b830-75868814963a'
SOCKET = '/Users/linzhenyue/.docker/run/docker.sock'
SAFE_ERRORS = {'PROBE_FAILED', 'CONNECTION_OUTCOME_UNKNOWN', 'EXEC_CLOSE_UNPROVEN'}
ERROR_CODES = set('''DIAG_PRIVATE_PATH DIAG_PRIVATE_DIRECTORY DIAG_FILE_NOT_ALLOWED DIAG_PRIVATE_FILE
DIAG_PRIVATE_DRIFT DIAG_PUBLIC_PATH DIAG_PUBLIC_FILE DIAG_PUBLIC_PIN DIAG_EXEC_ID DIAG_SOCKET_OWNER
DIAG_GET_NOT_ALLOWED DIAG_SOCKET_DRIFT DIAG_ENGINE_STATUS DIAG_ENGINE_BODY DIAG_ENGINE_READ_FAILED
DIAG_DAEMON_IDENTITY DIAG_SNAPSHOT_RECORDS DIAG_RESOURCE_IDENTITY DIAG_PG_IDENTITY
DIAG_NETWORK_IDENTITY DIAG_BRIDGE_ADDRESS DIAG_BRIDGE_IDENTITY DIAG_FAILURE_BINDING
DIAG_SNAPSHOT_PIN DIAG_SNAPSHOT_SCOPE DIAG_DIRECTORY_BINDING DIAG_JOURNAL_ORDER DIAG_JOURNAL_EXEC
DIAG_JOURNAL_CLOSED DIAG_EXEC_IDENTITY DIAG_EXEC_TEMPLATE DIAG_RESOURCE_CHANGED DIAG_INPUT_CHANGED
DIAG_JSON_DUPLICATE'''.split())
BASE_GETS = {'/v1.45/info', '/v1.45/containers/' + PG + '/json',
             '/v1.45/containers/' + REDIS + '/json', '/v1.45/networks/' + NETWORK}


class ProjectionError(Exception):
    pass


def need(value, code):
    if not value:
        raise ProjectionError(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def parse(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            need(key not in result, 'DIAG_JSON_DUPLICATE')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique)


def identity(info):
    # Reading updates atime; it is not content/ownership drift.
    return tuple(getattr(info, 'st_' + key) for key in
                 ('dev', 'ino', 'uid', 'mode', 'nlink', 'size', 'mtime_ns', 'ctime_ns'))


def directory():
    need(PRIVATE.is_absolute() and PRIVATE.resolve() == PRIVATE
         and not any(p.is_symlink() for p in (PRIVATE, *PRIVATE.parents)), 'DIAG_PRIVATE_PATH')
    info = PRIVATE.stat()
    need(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
         and stat.S_IMODE(info.st_mode) == 0o700, 'DIAG_PRIVATE_DIRECTORY')
    return info.st_dev, info.st_ino, info.st_uid, info.st_mode


def private_read(name):
    need(name in {'relay-execs.jsonl', 'takeover-snapshot.json'}, 'DIAG_FILE_NOT_ALLOWED')
    parent = directory()
    path = PRIVATE / name
    before = path.lstat()
    need(stat.S_ISREG(before.st_mode) and not path.is_symlink() and before.st_uid == os.getuid()
         and stat.S_IMODE(before.st_mode) == 0o600 and before.st_nlink == 1
         and 0 < before.st_size <= 262144, 'DIAG_PRIVATE_FILE')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        need(identity(os.fstat(stream.fileno())) == identity(before), 'DIAG_PRIVATE_DRIFT')
        data = stream.read(262145)
        need(len(data) == before.st_size and identity(os.fstat(stream.fileno())) == identity(before), 'DIAG_PRIVATE_DRIFT')
    need(identity(path.lstat()) == identity(before) and directory() == parent, 'DIAG_PRIVATE_DRIFT')
    return data


def public_pinned(path, expected):
    need(not path.is_symlink() and path.resolve() == path, 'DIAG_PUBLIC_PATH')
    before = path.stat()
    need(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid()
         and before.st_mode & 0o022 == 0 and before.st_size <= 262144, 'DIAG_PUBLIC_FILE')
    raw = path.read_bytes()
    need(identity(path.stat()) == identity(before) and sha(raw) == expected, 'DIAG_PUBLIC_PIN')
    return raw


class ReadOnlyEngine:
    def __init__(self, key):
        need(re.fullmatch('[a-f0-9]{64}', key) is not None, 'DIAG_EXEC_ID')
        self.allowed = BASE_GETS | {'/v1.45/exec/' + key + '/json'}
        self.socket_identity = self._identity()
        self.calls = 0

    def _identity(self):
        info = os.stat(SOCKET)
        need(stat.S_ISSOCK(info.st_mode) and info.st_uid == os.getuid(), 'DIAG_SOCKET_OWNER')
        return info.st_dev, info.st_ino, info.st_uid

    def get(self, path):
        need(path in self.allowed, 'DIAG_GET_NOT_ALLOWED')
        need(self._identity() == self.socket_identity, 'DIAG_SOCKET_DRIFT')
        conn = http.client.HTTPConnection('localhost', timeout=10)
        wire = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            wire.settimeout(10)
            wire.connect(SOCKET)
            conn.sock = wire
            # The sole HTTP verb in this helper is the fixed literal GET.
            conn.request('GET', path, headers={'Connection': 'close'})
            self.calls += 1
            response = conn.getresponse()
            need(response.status == 200, 'DIAG_ENGINE_STATUS')
            raw = response.read(1048577)
            need(len(raw) <= 1048576 and response.length in (None, 0), 'DIAG_ENGINE_BODY')
            value = parse(raw)
            need(type(value) is dict and self._identity() == self.socket_identity, 'DIAG_ENGINE_BODY')
            return value
        except ProjectionError:
            raise
        except BaseException:
            raise ProjectionError('DIAG_ENGINE_READ_FAILED') from None
        finally:
            conn.close()
            wire.close()


def resource_identity(kind, obj):
    if kind == 'container':
        return {'id': obj['Id'], 'name': obj['Name'], 'created': obj['Created'], 'image': obj['Image'],
                'labels': obj['Config']['Labels'], 'mounts': obj['Mounts'],
                'networkMode': obj['HostConfig']['NetworkMode'], 'ports': obj['HostConfig']['PortBindings'],
                'startedAt': obj['State']['StartedAt'], 'running': obj['State']['Running'],
                'networks': {n: v['NetworkID'] for n, v in obj['NetworkSettings']['Networks'].items()}}
    return {'id': obj['Id'], 'name': obj['Name'], 'created': obj['Created'], 'labels': obj['Labels'],
            'driver': obj['Driver'], 'internal': obj['Internal'], 'ipam': obj['IPAM'], 'options': obj['Options']}


def guard(engine, snapshot):
    need(engine.get('/v1.45/info').get('ID') == DAEMON, 'DIAG_DAEMON_IDENTITY')
    records = {r['identity']['id']: r for r in snapshot['records']}
    need(len(records) == 5 and {PG, REDIS, NETWORK} <= set(records), 'DIAG_SNAPSHOT_RECORDS')
    objects = {}
    for key, kind, route in ((PG, 'container', 'containers/' + PG + '/json'),
                             (REDIS, 'container', 'containers/' + REDIS + '/json'),
                             (NETWORK, 'network', 'networks/' + NETWORK)):
        value = engine.get('/v1.45/' + route)
        need(records[key]['kind'] == kind and resource_identity(kind, value) == records[key]['identity'], 'DIAG_RESOURCE_IDENTITY')
        objects[key] = value
    pg, net = objects[PG], objects[NETWORK]
    need(pg['Image'] == PG_IMAGE and pg['State']['StartedAt'] == PG_STARTED and pg['State']['Running'] is True
         and pg['Config']['Labels'] == {'a119.owner': OLD_OWNER}, 'DIAG_PG_IDENTITY')
    need(net['Internal'] is True and net['Driver'] == 'bridge' and set(net['Containers']) == {PG, REDIS}, 'DIAG_NETWORK_IDENTITY')
    for role, key in (('pg', PG), ('redis', REDIS)):
        host = snapshot['bridge'][role]
        address = ipaddress.IPv4Address(host)
        need(address.is_private and not address.is_loopback and str(address) == host, 'DIAG_BRIDGE_ADDRESS')
        attached = objects[key]['NetworkSettings']['Networks']
        need(set(attached) == {PREFIX + '-net'} and attached[PREFIX + '-net']['NetworkID'] == NETWORK
             and attached[PREFIX + '-net']['IPAddress'] == host
             and net['Containers'][key]['IPv4Address'].split('/')[0] == host, 'DIAG_BRIDGE_IDENTITY')
    need(engine.get('/v1.45/info').get('ID') == DAEMON, 'DIAG_DAEMON_IDENTITY')
    selected = {key: resource_identity(records[key]['kind'], value) for key, value in objects.items()}
    return sha(json.dumps({'identities': selected, 'bridge': snapshot['bridge']}, sort_keys=True).encode())


def project(engine_factory=ReadOnlyEngine):
    source = public_pinned(SOURCE, SOURCE_SHA)
    close = parse(public_pinned(CLOSE, CLOSE_SHA))
    need(close['closed'] is False and close['unknown'] is True and close['connectionsAccepted'] == 1
         and close['execsCreated'] == 1 and close['execsClosed'] == 0 and close['localConnectionsDrained'] is True
         and set(close['errors']) == SAFE_ERRORS, 'DIAG_FAILURE_BINDING')
    script = next(ast.literal_eval(node.value) for node in ast.parse(source).body
                  if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'PERL_RELAY' for t in node.targets))
    journal_raw = private_read('relay-execs.jsonl')
    snapshot_raw = private_read('takeover-snapshot.json')
    need(sha(snapshot_raw) == SNAPSHOT_SHA, 'DIAG_SNAPSHOT_PIN')
    snapshot = parse(snapshot_raw)
    need(snapshot['kind'] == 'TAKEOVER_TIME_SNAPSHOT' and snapshot['runId'] == RUN
         and snapshot['oldOwner'] == OLD_OWNER and snapshot['originalCreationBaselineAvailable'] is False
         and snapshot['originalCredentialPinsAvailable'] is False, 'DIAG_SNAPSHOT_SCOPE')
    bound = snapshot['newDirectory']
    need(tuple(bound[k] for k in ('dev', 'ino', 'uid', 'mode')) == directory(), 'DIAG_DIRECTORY_BINDING')
    rows = [parse(line) for line in journal_raw.splitlines()]
    need(len(rows) in (2, 3) and rows[0] == {'kind': 'CREATE_INTENT', 'role': 'pg'}, 'DIAG_JOURNAL_ORDER')
    created = rows[1]
    need(set(created) == {'kind', 'role', 'execId'} and created['kind'] == 'CREATED' and created['role'] == 'pg'
         and type(created['execId']) is str and re.fullmatch('[a-f0-9]{64}', created['execId']), 'DIAG_JOURNAL_EXEC')
    key = created['execId']
    if len(rows) == 3:
        row = rows[2]
        need(set(row) == {'kind', 'execId', 'exitCode', 'remoteEof', 'hostInputEof', 'bytes'}
             and row['kind'] == 'CLOSED' and row['execId'] == key and row['exitCode'] == 0
             and row['remoteEof'] is True and type(row['hostInputEof']) is bool
             and type(row['bytes']) is int and 0 <= row['bytes'] <= 134217728, 'DIAG_JOURNAL_CLOSED')
    engine = engine_factory(key)
    before = guard(engine, snapshot)
    value = engine.get('/v1.45/exec/' + key + '/json')
    need(value.get('ID') == key and value.get('ContainerID') == PG
         and type(value.get('Running')) is bool and type(value.get('ExitCode')) is int
         and -1 <= value['ExitCode'] <= 255, 'DIAG_EXEC_IDENTITY')
    config = value.get('ProcessConfig', {})
    need(config.get('entrypoint') == '/usr/bin/perl'
         and config.get('arguments') == ['-f', '-e', script, '--', snapshot['bridge']['pg'], '5432']
         and config.get('tty') is False and config.get('privileged') is False, 'DIAG_EXEC_TEMPLATE')
    after = guard(engine, snapshot)
    need(before == after, 'DIAG_RESOURCE_CHANGED')
    need(private_read('relay-execs.jsonl') == journal_raw and private_read('takeover-snapshot.json') == snapshot_raw, 'DIAG_INPUT_CHANGED')
    remote = ('REMOTE_STILL_RUNNING' if value['Running'] else
              {0: 'REMOTE_STOPPED_ZERO_TRANSFER_UNPROVEN', 71: 'REMOTE_CONNECT_FAILED',
               72: 'REMOTE_NONBLOCK_SETUP_FAILED', 73: 'REMOTE_IO_FAILED', 74: 'REMOTE_SIGNAL_ABORT',
               75: 'REMOTE_SELECT_IDLE_OR_ERROR', 76: 'REMOTE_DEADLINE'}.get(value['ExitCode'], 'REMOTE_OTHER_EXIT'))
    return {'schema': 'a224.relay.diagnostic.v1', 'status': 'READ_ONLY_PROJECTION', 'runId': RUN,
            'originalFailurePreserved': True, 'retained': True, 'mavenInvoked': False,
            'safeErrors': sorted(SAFE_ERRORS),
            'stages': {'execCreate': 'CREATED_RECORDED', 'engineUpgrade': 'NOT_RECORDED',
                       'framing': 'NOT_RECORDED', 'transfer': 'NOT_RECORDED',
                       'probe': 'FAILED_REASON_NOT_RECORDED',
                       'closedJournal': 'PRESENT' if len(rows) == 3 else 'ABSENT', 'remoteExit': remote},
            'execs': [{'role': 'pg', 'execId': key, 'running': value['Running'], 'exitCode': value['ExitCode'],
                       'identityMatched': True, 'fixedCommandMatched': True}],
            'proof': {'sourceSha256': SOURCE_SHA, 'failureReceiptSha256': CLOSE_SHA,
                      'snapshotSha256': SNAPSHOT_SHA, 'journalSha256': sha(journal_raw),
                      'resourceProofSha256': before, 'beforeAfterMatched': True, 'daemonMatched': True,
                      'privateDirectoryBound': True, 'getOnly': True, 'getCalls': engine.calls},
            'limitations': ['No persisted upgrade/framing/transport error phase exists in this frozen journal.',
                            'Probe timeout versus response mismatch cannot be recovered from the fixed PROBE_FAILED code.',
                            'Stopped zero exit alone does not prove upgrade, successful probe or complete transfer.',
                            'No attach, start, exec-create, signal, authentication, probe or cleanup was performed.']}


def safe_project(engine_factory=ReadOnlyEngine):
    try:
        return project(engine_factory)
    except BaseException as error:
        code = str(error) if type(error) is ProjectionError and str(error) in ERROR_CODES else 'DIAG_PROJECTION_REFUSED'
        return {'schema': 'a224.relay.diagnostic.v1', 'status': 'PROJECTION_REFUSED', 'runId': RUN,
                'code': code, 'retained': True, 'originalFailurePreserved': True}


def main():
    if sys.argv[1:] != ['--project-read-only-once']:
        print(json.dumps({'status': 'PROJECTION_REFUSED', 'code': 'DIAG_CLI_SCOPE', 'retained': True}))
        return 2
    # Exclusive public output is acquired before any private read/Engine access.
    try:
        fd = os.open(OUTPUT, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except OSError:
        print(json.dumps({'status': 'PROJECTION_REFUSED', 'code': 'DIAG_OUTPUT_UNAVAILABLE', 'retained': True}))
        return 2
    result = safe_project()
    with os.fdopen(fd, 'w') as stream:
        json.dump(result, stream, sort_keys=True, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())
    print(json.dumps(result, sort_keys=True))
    return 0 if result['status'] == 'READ_ONLY_PROJECTION' else 1


if __name__ == '__main__':
    raise SystemExit(main())

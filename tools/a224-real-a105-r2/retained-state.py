#!/usr/bin/env python3
"""Fixed, metadata-only observation of the failed A105 run. No cleanup API."""
import datetime
import hashlib
import json
import os
import pathlib
import re
import stat
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent
OUT = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-r2-20261019-1135')
RUN = '6519b8f9fd63488f9e07fd360b8e9aff'
OLD_RUN = '1faf049c385b40108a643647e7a562a1'
OWNER = 'a224-a105-' + OLD_RUN
NEW_OWNER = 'a224-a105-' + RUN
OLD_DIR = '/private/tmp/' + OWNER
OLD_OUT = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945')
OLD_POST = OLD_OUT / 'evidence/INDEPENDENT-POSTFLIGHT.json'
MANIFEST = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
FORMAL = '/Users/linzhenyue/Projects/JDY 推理补完'
DOCKER = '/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
DOCKER_SHA = '7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
SOCKET = 'unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON = '1bce7378-0b88-44f3-b830-75868814963a'
PG = 'ec25c0a053706d3437a7bb5064c2274659d37e5a3d6a7017ff3b1a71cfadbfdb'
REDIS = 'd78628c47d8ffd8f00cc43ff22d0ec7cfbdc9dfb9bde16bec3789271c9792df4'
NETWORK = 'c2fdb8fa366e27995bc1e9e926ea86b4df9774f10cfab9ef261dff0175021ba7'
BACKEND = 'b6db944a61a91936d205c9ca042da8b5a83b5dd4f1ea129d97bc7a7dbdd65ac1'
IMAGES = {
    'pg': 'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',
    'redis': 'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',
    'jre': 'sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5',
}
PUBLIC_PINS = {
    MANIFEST: 'd8a861c56f3a38755ed11ce8bc6d49d0f98735d5d45d18ff7c44c2d6ff492991',
    OLD_POST: 'a0993680be889c4af9a52b3862249a5ab3171c60c88ad46f10abea485af3aac3',
    OLD_OUT / 'evidence/A105-EXECUTION-RESULT.json': '28494a7250e053b2de3c911a68cfd33e8e599ec1920313aa46bed17d5782fbcd',
    OLD_OUT / 'evidence/A105-OUTER-EXECUTION.json': '6fec9c947d9521fc08b1976e05c3064b4eff0a8c523fefb1ac81d4aaeadd194f',
}
# No wildcard, directory listing, file read, checksum or content operation on these paths.
PRIVATE_PATHS = (
    (OLD_DIR, 'directory'), (OLD_DIR + '/private', 'directory'),
    (OLD_DIR + '/journal', 'directory'), (OLD_DIR + '/a105', 'directory'),
    (OLD_DIR + '-credentials', 'directory'), (OLD_DIR + '-approval', 'directory'),
    (OLD_DIR + '-credentials/login-credentials.json', 'file'),
    (OLD_DIR + '-credentials/database.password', 'file'),
    (OLD_DIR + '/private/a105-initial-hash.json', 'file'),
    (OLD_DIR + '/a105/backend.properties', 'file'),
    (OLD_DIR + '-approval/claim.json', 'file'),
)
CONTAINER_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},'
    '"created":{{json .Created}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},'
    '"startedAt":{{json .State.StartedAt}},"finishedAt":{{json .State.FinishedAt}},'
    '"owner":{{json (index .Config.Labels "a224.owner")}},"networkMode":{{json .HostConfig.NetworkMode}},'
    '"ports":{{json .HostConfig.PortBindings}},"livePorts":{{json .NetworkSettings.Ports}},'
    '"mounts":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}'
    '{"type":{{json $m.Type}},"name":{{json $m.Name}},"target":{{json $m.Destination}},"rw":{{json $m.RW}}}{{end}}],'
    '"networks":[{{$first := true}}{{range $n,$v := .NetworkSettings.Networks}}{{if not $first}},{{end}}{{$first = false}}'
    '{"name":{{json $n}},"id":{{json $v.NetworkID}}}{{end}}]}')
VOLUME_FORMAT = ('{"name":{{json .Name}},"driver":{{json .Driver}},"scope":{{json .Scope}},'
    '"created":{{json .CreatedAt}},"owner":{{json (index .Labels "a224.owner")}}}')
NETWORK_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"driver":{{json .Driver}},'
    '"scope":{{json .Scope}},"created":{{json .Created}},"owner":{{json (index .Labels "a224.owner")}},'
    '"members":[{{$first := true}}{{range $id,$v := .Containers}}{{if not $first}},{{end}}{{$first = false}}'
    '{"id":{{json $id}},"name":{{json $v.Name}}}{{end}}]}')

ERRORS = frozenset(['ARGUMENTS_REFUSED', 'COMMAND_REFUSED', 'COMMAND_FAILED', 'TIMEOUT', 'PUBLIC_PIN_CHANGED',
    'PUBLIC_FILE_REFUSED', 'JSON_REFUSED', 'SCHEMA_REFUSED', 'SOURCE_CHANGED', 'DAEMON_CHANGED',
    'INVENTORY_CHANGED', 'RETAINED_IDENTITY_CHANGED', 'PRIVATE_METADATA_CHANGED', 'OLD_PORT_BUSY',
    'FRESH_TARGET_REFUSED', 'RECEIPT_REFUSED', 'OUTPUT_EXISTS', 'UNCLASSIFIED_FAILURE'])

class Refused(Exception):
    pass

def require(value, code):
    if not value:
        raise Refused(code)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def open_public_file(path):
    p = pathlib.PurePath(path)
    require(p.is_absolute() and '..' not in p.parts, 'PUBLIC_FILE_REFUSED')
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in p.parts[1:-1]:
            newfd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = newfd
        return os.open(p.parts[-1], os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
    finally:
        os.close(fd)

def sha(path):
    h = hashlib.sha256()
    fd = open_public_file(path)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode), 'PUBLIC_FILE_REFUSED')
        for b in iter(lambda: os.read(fd, 1048576), b''):
            h.update(b)
        require(identity(before) == identity(os.fstat(fd)), 'PUBLIC_FILE_REFUSED')
    finally:
        os.close(fd)
    return h.hexdigest()

def parse_json(raw):
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result, 'JSON_REFUSED')
            result[k] = v
        return result
    try:
        return json.loads(raw, object_pairs_hook=pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(Refused('JSON_REFUSED')))
    except Refused:
        raise
    except Exception:
        raise Refused('JSON_REFUSED') from None

def keys(obj, expected):
    require(type(obj) is dict and set(obj) == set(expected), 'SCHEMA_REFUSED')

def read_public(path, limit=2 * 1024 * 1024):
    fd = open_public_file(path)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size <= limit, 'PUBLIC_FILE_REFUSED')
        data = bytearray()
        while len(data) < before.st_size:
            part = os.read(fd, min(65536, before.st_size - len(data)))
            require(part, 'PUBLIC_FILE_REFUSED')
            data.extend(part)
        after = os.fstat(fd)
        require(identity(before) == identity(after), 'PUBLIC_FILE_REFUSED')
        return bytes(data)
    finally:
        os.close(fd)

def identity(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)

def metadata_record(path, s):
    return {'path': path, 'type': 'directory' if stat.S_ISDIR(s.st_mode) else 'file' if stat.S_ISREG(s.st_mode) else 'other',
            'uid': s.st_uid, 'mode': stat.S_IMODE(s.st_mode), 'dev': s.st_dev, 'ino': s.st_ino,
            'nlink': s.st_nlink, 'bytes': s.st_size, 'mtimeNs': s.st_mtime_ns, 'ctimeNs': s.st_ctime_ns}

def fixed_commands():
    prefix = [DOCKER, '--host', SOCKET]
    result = {
        'daemon': prefix + ['info', '--format', '{{.ID}}'],
        'containers': prefix + ['ps', '-a', '--no-trunc', '--format', '{{.ID}} {{.Names}} {{.State}}'],
        'volumes': prefix + ['volume', 'ls', '-q'],
        'networks': prefix + ['network', 'ls', '--no-trunc', '--format', '{{.ID}} {{.Name}}'],
        'pg': prefix + ['container', 'inspect', '--format', CONTAINER_FORMAT, PG],
        'redis': prefix + ['container', 'inspect', '--format', CONTAINER_FORMAT, REDIS],
        'pg-volume': prefix + ['volume', 'inspect', '--format', VOLUME_FORMAT, OWNER + '-pg'],
        'redis-volume': prefix + ['volume', 'inspect', '--format', VOLUME_FORMAT, OWNER + '-redis'],
        'network': prefix + ['network', 'inspect', '--format', NETWORK_FORMAT, NETWORK],
        'head': ['/usr/bin/git', 'rev-parse', 'HEAD'], 'status': ['/usr/bin/git', 'status', '--short'],
    }
    for port in [18275, 15275, 54274, 63274, 18274, 15274]:
        result['port-' + str(port)] = ['/usr/sbin/lsof', '-nP', '-iTCP:' + str(port), '-sTCP:LISTEN', '-Fp']
    for kind, image in IMAGES.items():
        result['image-' + kind] = prefix + ['image', 'inspect', '--format', '{{.Id}}', image]
    return result

class RealIO:
    """All runtime commands and private metadata paths are closed allowlists."""
    def __init__(self):
        self.deadline = time.monotonic() + 120

    def active(self):
        require(time.monotonic() < self.deadline, 'TIMEOUT')

    def run(self, key):
        self.active()
        command = fixed_commands().get(key)
        require(command is not None, 'COMMAND_REFUSED')
        try:
            r = subprocess.run(command, cwd=FORMAL if key in ['head', 'status'] else '/',
                env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'HOME': '/Users/linzhenyue', 'LC_ALL': 'C'},
                capture_output=True, timeout=min(20, max(.01, self.deadline - time.monotonic())))
        except subprocess.TimeoutExpired:
            raise Refused('TIMEOUT') from None
        self.active()
        require(not r.stderr and len(r.stdout) <= 65536, 'COMMAND_FAILED')
        require(r.returncode in ([0, 1] if key.startswith('port-') else [0]), 'COMMAND_FAILED')
        if key.startswith('port-'):
            require(r.returncode == 1 and not r.stdout, 'OLD_PORT_BUSY' if key in ['port-18275', 'port-15275'] else 'FRESH_TARGET_REFUSED')
        try:
            return r.stdout.decode('utf8')
        except UnicodeError:
            raise Refused('COMMAND_FAILED') from None

    def historical(self):
        objects = {}
        for path, expected in PUBLIC_PINS.items():
            self.active()
            raw = read_public(path)
            require(digest(raw) == expected, 'PUBLIC_PIN_CHANGED')
            objects[path] = parse_json(raw)
        return objects

    def original(self, manifest):
        require(manifest['source'] == FORMAL and len(manifest['worktreeFiles']) == 6343, 'SOURCE_CHANGED')
        for pin in manifest['worktreeFiles']:
            self.active()
            rel = pathlib.PurePosixPath(pin['relative'])
            require(not rel.is_absolute() and '..' not in rel.parts, 'SOURCE_CHANGED')
            p = pathlib.Path(FORMAL) / rel
            s = p.lstat()
            require(stat.S_ISREG(s.st_mode) and s.st_size == pin['bytes'] and sha(p) == pin['sha256'], 'SOURCE_CHANGED')
        require(self.run('head').strip() == manifest['sourceHead'] and self.run('status') == manifest['originalStatus'], 'SOURCE_CHANGED')
        return {'sourceFilesVerified': 6343, 'originalHeadPreserved': True, 'originalStatusPreserved': True, 'originalWritten': False}

    def binary(self):
        require(sha(DOCKER) == DOCKER_SHA, 'PUBLIC_PIN_CHANGED')
        s = os.lstat(SOCKET[7:])
        require(stat.S_ISSOCK(s.st_mode) and s.st_uid == 501, 'DAEMON_CHANGED')

    def private_metadata(self):
        result = []
        # Open only ancestor directories, never the private files themselves.
        for path, _kind in PRIVATE_PATHS:
            self.active()
            parts = pathlib.PurePosixPath(path).parts
            fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                for part in parts[1:-1]:
                    newfd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
                    os.close(fd)
                    fd = newfd
                s = os.stat(parts[-1], dir_fd=fd, follow_symlinks=False)
                result.append(metadata_record(path, s))
            finally:
                os.close(fd)
        return result

    def fresh_paths(self):
        for suffix in ['', '-approval', '-credentials']:
            require(not os.path.lexists('/private/tmp/' + NEW_OWNER + suffix), 'FRESH_TARGET_REFUSED')

    def helper_sha(self):
        return sha(ROOT / 'retained-state.py')

def inventory(io):
    out = {key: sorted(io.run(key).splitlines()) for key in ['containers', 'volumes', 'networks']}
    for key, rows in out.items():
        require(len(rows) == len(set(rows)) and len(rows) <= 128, 'INVENTORY_CHANGED')
        pattern = {'containers': r'[0-9a-f]{64} [a-zA-Z0-9_.-]+ (running|exited|created|paused|restarting|removing|dead)',
                   'networks': r'[0-9a-f]{64} [a-zA-Z0-9_.-]+', 'volumes': r'[a-zA-Z0-9_.-]+'}[key]
        require(all(re.fullmatch(pattern, row) for row in rows), 'INVENTORY_CHANGED')
    return out

def check_inventory(current, baseline, allow_new_owned):
    keys(baseline, ['containers', 'volumes', 'networks'])
    require({k: len(v) for k, v in baseline.items()} == {'containers': 16, 'volumes': 19, 'networks': 10}, 'INVENTORY_CHANGED')
    for key in current:
        require(set(baseline[key]).issubset(current[key]), 'INVENTORY_CHANGED')
        added = set(current[key]) - set(baseline[key])
        names = [x.split()[1] if key != 'volumes' else x for x in added]
        allowed = {'containers': {NEW_OWNER + '-' + r for r in ['pg', 'redis', 'a105']},
                   'volumes': {NEW_OWNER + '-pg', NEW_OWNER + '-redis'}, 'networks': {NEW_OWNER + '-network'}}[key]
        require((not added) or (allow_new_owned and len(names) == len(set(names)) and set(names).issubset(allowed)), 'INVENTORY_CHANGED')
    require(not any(BACKEND in row or OWNER + '-a105' in row.split() for row in current['containers']), 'RETAINED_IDENTITY_CHANGED')

def timestamp(v):
    return type(v) is str and bool(re.fullmatch(r'\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)', v))

def container(raw, role):
    c = parse_json(raw)
    keys(c, ['id', 'name', 'image', 'created', 'running', 'paused', 'startedAt', 'finishedAt', 'owner', 'networkMode', 'ports', 'livePorts', 'mounts', 'networks'])
    require(c['id'] == {'pg': PG, 'redis': REDIS}[role] and c['name'] == '/' + OWNER + '-' + role
        and c['image'] == IMAGES[role] and c['owner'] == OWNER and c['networkMode'] == NETWORK
        and c['running'] is True and c['paused'] is False, 'RETAINED_IDENTITY_CHANGED')
    require(all(timestamp(c[k]) for k in ['created', 'startedAt', 'finishedAt']) and not c['startedAt'].startswith('0001-'), 'RETAINED_IDENTITY_CHANGED')
    cp, hp, target = (5432, 54275, '/var/lib/postgresql/data') if role == 'pg' else (6379, 63275, '/data')
    ports = {str(cp) + '/tcp': [{'HostIp': '127.0.0.1', 'HostPort': str(hp)}]}
    require(c['ports'] == ports and c['livePorts'] == ports, 'RETAINED_IDENTITY_CHANGED')
    require(c['mounts'] == [{'type': 'volume', 'name': OWNER + '-' + role, 'target': target, 'rw': True}]
        and c['networks'] == [{'name': OWNER + '-network', 'id': NETWORK}], 'RETAINED_IDENTITY_CHANGED')
    require(c['mounts'][0]['rw'] is True, 'RETAINED_IDENTITY_CHANGED')
    return c

def volume(raw, role):
    v = parse_json(raw)
    keys(v, ['name', 'driver', 'scope', 'created', 'owner'])
    require(v['name'] == OWNER + '-' + role and v['driver'] == 'local' and v['scope'] == 'local'
        and v['owner'] == OWNER and timestamp(v['created']), 'RETAINED_IDENTITY_CHANGED')
    return v

def network(raw):
    n = parse_json(raw)
    keys(n, ['id', 'name', 'driver', 'scope', 'created', 'owner', 'members'])
    require(n['id'] == NETWORK and n['name'] == OWNER + '-network' and n['driver'] == 'bridge'
        and n['scope'] == 'local' and n['owner'] == OWNER and timestamp(n['created']), 'RETAINED_IDENTITY_CHANGED')
    require(type(n['members']) is list and len(n['members']) == 2, 'RETAINED_IDENTITY_CHANGED')
    for member in n['members']:
        keys(member, ['id', 'name'])
    n['members'].sort(key=lambda v: v['id'])
    require(n['members'] == sorted([{'id': PG, 'name': OWNER + '-pg'}, {'id': REDIS, 'name': OWNER + '-redis'}], key=lambda v: v['id']), 'RETAINED_IDENTITY_CHANGED')
    return n

def check_private(records):
    require(type(records) is list and len(records) == len(PRIVATE_PATHS), 'PRIVATE_METADATA_CHANGED')
    for record, (path, kind) in zip(records, PRIVATE_PATHS):
        keys(record, ['path', 'type', 'uid', 'mode', 'dev', 'ino', 'nlink', 'bytes', 'mtimeNs', 'ctimeNs'])
        require(record['path'] == path and record['type'] == kind and record['uid'] == 501
            and record['mode'] == (0o700 if kind == 'directory' else 0o600), 'PRIVATE_METADATA_CHANGED')
        require(all(type(record[k]) is int and record[k] >= 0 for k in ['uid', 'mode', 'dev', 'ino', 'nlink', 'bytes', 'mtimeNs', 'ctimeNs'])
            and record['ino'] > 0 and record['nlink'] >= 1 and (kind != 'file' or record['nlink'] == 1), 'PRIVATE_METADATA_CHANGED')
    return records

def snapshot(io):
    return {'containers': [container(io.run(role), role) for role in ['pg', 'redis']],
            'volumes': [volume(io.run(role + '-volume'), role) for role in ['pg', 'redis']],
            'network': network(io.run('network')), 'privateMetadata': check_private(io.private_metadata())}

def receipt(state, io):
    return {'schemaVersion': 1, 'task': 'A105_REAL_R2', 'runId': RUN, 'retainedRunId': OLD_RUN,
        'status': 'VERIFIED_RETAINED_UNKNOWN', 'businessState': 'UNKNOWN', 'reusable': False,
        'cleanupAuthorized': False, 'databaseContentsRead': False, 'privateContentsRead': False,
        'originalWritten': False, 'helperSha256': io.helper_sha(), 'state': state}

def validate_receipt(value, io):
    expected = receipt(None, io)
    keys(value, expected)
    require(all(value[k] == v and type(value[k]) is type(v) for k, v in expected.items() if k != 'state'), 'RECEIPT_REFUSED')
    keys(value['state'], ['inventory', 'retained', 'originalProtection', 'daemonId', 'oldBackendAbsent', 'oldPortsClosed', 'frontendProof'])
    return value['state']

def verify_retained(io, expected=None, allow_new_owned=False):
    require(type(allow_new_owned) is bool, 'ARGUMENTS_REFUSED')
    io.active()
    io.binary()
    historical = io.historical()
    old = historical[OLD_POST]
    require(old['runId'] == OLD_RUN and old['childClosed'] is True and old['childExitCode'] == 1
        and old['candidatePass'] is False and old['databaseContentsRead'] is False, 'PUBLIC_PIN_CHANGED')
    baseline = old['inventory']
    require(io.run('daemon').strip() == DAEMON, 'DAEMON_CHANGED')
    first_inventory = inventory(io)
    check_inventory(first_inventory, baseline, allow_new_owned)
    first = snapshot(io)
    for port in [18275, 15275]:
        require(io.run('port-' + str(port)) == '', 'OLD_PORT_BUSY')
    original = io.original(historical[MANIFEST])
    second = snapshot(io)
    for port in [18275, 15275]:
        require(io.run('port-' + str(port)) == '', 'OLD_PORT_BUSY')
    last_inventory = inventory(io)
    require(first == second, 'RETAINED_IDENTITY_CHANGED')
    require(first_inventory == last_inventory, 'INVENTORY_CHANGED')
    require(io.run('daemon').strip() == DAEMON, 'DAEMON_CHANGED')
    state = {'inventory': baseline, 'retained': second, 'originalProtection': original, 'daemonId': DAEMON,
             'oldBackendAbsent': True, 'oldPortsClosed': [18275, 15275],
             'frontendProof': 'PRIOR_HASH_BOUND_CHILD_CLOSED_PLUS_CURRENT_PORT_ABSENCE_NO_PUBLIC_PID'}
    if expected is not None:
        require(validate_receipt(expected, io) == state, 'RETAINED_IDENTITY_CHANGED')
    io.active()
    return receipt(state, io), last_inventory

def verify_fresh(io):
    for kind, expected in IMAGES.items():
        require(io.run('image-' + kind).strip() == expected, 'PUBLIC_PIN_CHANGED')
    for port in [54274, 63274, 18274, 15274]:
        require(io.run('port-' + str(port)) == '', 'FRESH_TARGET_REFUSED')
    io.fresh_paths()
    io.active()

def write_exclusive(path, value):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'w', closefd=False) as f:
            json.dump(value, f, ensure_ascii=False, indent=2)
            f.write('\n')
            f.flush()
            os.fsync(fd)
    finally:
        os.close(fd)
    directory = os.open(pathlib.Path(path).parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)

def main(argv=None):
    try:
        require((sys.argv[1:] if argv is None else argv) == [], 'ARGUMENTS_REFUSED')
        proof, _ = verify_retained(RealIO())
        write_exclusive(OUT / 'evidence/retained-state.json', proof)
        print(json.dumps({'status': proof['status'], 'runId': RUN, 'retainedRunId': OLD_RUN, 'businessState': 'UNKNOWN', 'reusable': False}))
        return 0
    except BaseException as error:
        code = str(error) if isinstance(error, Refused) and str(error) in ERRORS else 'OUTPUT_EXISTS' if isinstance(error, FileExistsError) else 'UNCLASSIFIED_FAILURE'
        print(json.dumps({'status': 'REFUSED', 'code': code, 'runId': RUN, 'businessState': 'UNKNOWN', 'reusable': False}))
        return 1

if __name__ == '__main__':
    sys.exit(main())

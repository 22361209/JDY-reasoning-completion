"""Fresh A119 resources only. All Docker inspection is an explicit field projection.

The root API owns admission and durable writes (file AND parent-directory fsync).
Importing this module or constructing Native never creates resources or secrets.
"""
import copy
import json
import pathlib
import re
import secrets
import time

RUN_ID = '1e70b110ef0647d08584a0a24a46facd'
OWNED = pathlib.Path('/private/tmp/a119-fresh.' + RUN_ID)
PORTS = {'pg': 54273, 'redis': 63273}
DOCKER = '/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
DOCKER_HOST = 'unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON_ID = '1bce7378-0b88-44f3-b830-75868814963a'
IMAGES = {'pg': 'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',
          'redis': 'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb'}
CREDENTIAL_NAMES = ('private.env', 'postgres.private.env', 'database.password')
IDENTITY_SQL = "SELECT json_build_object('systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'database',current_database(),'currentUser',current_user);"
EXTENSION_SQL = 'CREATE EXTENSION IF NOT EXISTS pgcrypto;'
IMAGE_FORMAT = '{"id":{{json .Id}},"os":{{json .Os}},"architecture":{{json .Architecture}}}'
CONTAINER_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"created":{{json .Created}},"image":{{json .Image}},'
    '"owner":{{json (index .Config.Labels "a119.owner")}},"networkMode":{{json .HostConfig.NetworkMode}},'
    '"ports":{{json .HostConfig.PortBindings}},"livePorts":{{json .NetworkSettings.Ports}},'
    '"status":{{json .State.Status}},"running":{{json .State.Running}},"paused":{{json .State.Paused}},'
    '"startedAt":{{json .State.StartedAt}},"finishedAt":{{json .State.FinishedAt}},'
    '"mounts":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}'
    '{"type":{{json $m.Type}},"name":{{json $m.Name}},"target":{{json $m.Destination}},"rw":{{json $m.RW}}}{{end}}],'
    '"networks":[{{$first := true}}{{range $n,$v := .NetworkSettings.Networks}}{{if not $first}},{{end}}{{$first = false}}'
    '{"name":{{json $n}},"id":{{json $v.NetworkID}}}{{end}}]}')
VOLUME_FORMAT = ('{"id":{{json .Name}},"name":{{json .Name}},"created":{{json .CreatedAt}},'
    '"owner":{{json (index .Labels "a119.owner")}},"driver":{{json .Driver}},"scope":{{json .Scope}}}')
NETWORK_FORMAT = ('{"id":{{json .Id}},"name":{{json .Name}},"created":{{json .Created}},'
    '"owner":{{json (index .Labels "a119.owner")}},"driver":{{json .Driver}},"scope":{{json .Scope}},'
    '"internal":{{json .Internal}},"members":[{{$first := true}}{{range $id,$v := .Containers}}'
    '{{if not $first}},{{end}}{{$first = false}}{"id":{{json $id}},"name":{{json $v.Name}}}{{end}}]}')
ERRORS = frozenset(('NATIVE_SCOPE_REFUSED', 'NATIVE_BASELINE_REFUSED', 'NATIVE_CLAIM_REQUIRED',
    'NATIVE_ALREADY_ATTEMPTED', 'NATIVE_CLOSED', 'NATIVE_UNKNOWN', 'NATIVE_DEADLINE', 'NATIVE_COMMAND_UNKNOWN',
    'NATIVE_DAEMON_CHANGED', 'NATIVE_PROJECTION_REFUSED', 'NATIVE_IMAGE_CHANGED', 'NATIVE_INVENTORY_CHANGED',
    'NATIVE_PORT_BUSY', 'NATIVE_CREATE_UNKNOWN', 'NATIVE_RESOURCE_CHANGED', 'NATIVE_PRIVATE_CHANGED',
    'NATIVE_SERVICES_NOT_READY', 'NATIVE_DATABASE_CHANGED', 'NATIVE_CLEANUP_NOT_AUTHORIZED',
    'NATIVE_PENDING', 'NATIVE_NOT_PROVISIONED', 'NATIVE_TERMINAL_UNKNOWN', 'EXTERNAL_PROOF_UNKNOWN'))

def _require(value, code):
    if not value:
        raise RuntimeError(code)

def _keys(value, expected):
    _require(type(value) is dict and set(value) == set(expected), 'NATIVE_PROJECTION_REFUSED')

def _json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            _require(key not in result, 'NATIVE_PROJECTION_REFUSED')
            result[key] = value
        return result
    try:
        return json.loads(raw, object_pairs_hook=pairs,
            parse_constant=lambda _: (_ for _ in ()).throw(RuntimeError('NATIVE_PROJECTION_REFUSED')))
    except Exception:
        raise RuntimeError('NATIVE_PROJECTION_REFUSED') from None

def _stamp(value):
    return type(value) is str and re.fullmatch(r'\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)', value) is not None

class Native:
    def __init__(self, external, api):
        _require(str(api.OWNED) == str(OWNED) and api.RUN_ID == RUN_ID and api.PORTS == PORTS
                 and api.DOCKER == DOCKER and api.DOCKER_HOST == DOCKER_HOST, 'NATIVE_SCOPE_REFUSED')
        _require(external['docker'] == {'socket': DOCKER_HOST, 'daemonId': DAEMON_ID}
                 and external['images']['postgres:16'] == IMAGES['pg']
                 and external['images']['redis:7'] == IMAGES['redis'], 'NATIVE_SCOPE_REFUSED')
        expected = api.expected_inventory
        _keys(expected, ['container', 'volume', 'network'])
        for kind, count in [('container', 18), ('volume', 21), ('network', 11)]:
            rows = expected[kind]
            pattern = r'[a-f0-9]{64}' if kind != 'volume' else r'[A-Za-z0-9_.-]+'
            _require(type(rows) is list and len(rows) == len(set(rows)) == count and rows == sorted(rows)
                and all(type(row) is str and re.fullmatch(pattern, row) and RUN_ID not in row for row in rows), 'NATIVE_BASELINE_REFUSED')
        self.api = api
        self.baseline = {key: set(rows) for key, rows in expected.items()}
        self.records, self.sequence, self.pending = [], 0, None
        self.unknown, self.attempted, self.provisioned, self.closed = False, False, False, False
        self.cleanup_authorized = self.probe_closed = self.maven_closed = False
        self.private_pins, self.removed_private = {}, set()
        self.database_proof = self.public_provision = None
        self.native_identity_queries = self.native_extension_statements = 0
        self._deadline = 0

    def _begin(self, seconds):
        _require(not self.unknown, 'NATIVE_UNKNOWN')
        _require(not self.closed, 'NATIVE_CLOSED')
        self._deadline = time.monotonic() + seconds
        self._active()

    def _active(self):
        self.api.assert_active()
        _require(not self.unknown, 'NATIVE_UNKNOWN')
        _require(time.monotonic() < self._deadline, 'NATIVE_DEADLINE')

    def _persist(self, kind, **value):
        self.api.write_new(OWNED / ('native-%04d.json' % self.sequence), {'kind': kind, 'runId': RUN_ID, **value})
        self.sequence += 1

    def mark_unknown(self, code='EXTERNAL_PROOF_UNKNOWN'):
        code = code if type(code) is str and code in ERRORS else 'EXTERNAL_PROOF_UNKNOWN'
        first = not self.unknown
        self.unknown = True
        if first:
            try:
                self._persist('UNKNOWN', code=code, pending=copy.deepcopy(self.pending))
            except BaseException:
                pass

    def _failed(self, error):
        code = str(error) if isinstance(error, RuntimeError) and str(error) in ERRORS else 'NATIVE_COMMAND_UNKNOWN'
        self.mark_unknown(code)
        raise RuntimeError(code) from None

    def _command(self, args, allowed=(0,), allow_error_text=False):
        self._active()
        result = self.api.command(args, timeout=min(20, max(.01, self._deadline - time.monotonic())))
        self._active()
        _require(type(result.stdout) is str and type(result.stderr) is str
            and len(result.stdout.encode()) <= 65536 and len(result.stderr.encode()) <= 65536
            and result.returncode in allowed and (allow_error_text or not result.stderr), 'NATIVE_COMMAND_UNKNOWN')
        return result

    def _daemon(self):
        result = self._command([DOCKER, '--host', DOCKER_HOST, '--config', str(OWNED / 'docker-config'), 'info', '--format', '{{.ID}}'])
        _require(result.stdout.strip() == DAEMON_ID, 'NATIVE_DAEMON_CHANGED')

    def _docker(self, args, allowed=(0,), allow_error_text=False):
        self._daemon()
        result = self._command([DOCKER, '--host', DOCKER_HOST, '--config', str(OWNED / 'docker-config'), *args], allowed, allow_error_text)
        self._daemon()
        return result

    def _inspect(self, kind, key):
        formats = {'image': IMAGE_FORMAT, 'container': CONTAINER_FORMAT, 'volume': VOLUME_FORMAT, 'network': NETWORK_FORMAT}
        _require(kind in formats, 'NATIVE_SCOPE_REFUSED')
        if kind == 'image':
            _require(key in IMAGES.values(), 'NATIVE_SCOPE_REFUSED')
        elif kind == 'volume':
            _require(key in ['a119-' + RUN_ID + '-pg', 'a119-' + RUN_ID + '-redis'], 'NATIVE_SCOPE_REFUSED')
        else:
            _require(type(key) is str and re.fullmatch('[a-f0-9]{64}', key) and key not in self.baseline[kind], 'NATIVE_SCOPE_REFUSED')
        return _json(self._docker([kind, 'inspect', '--format', formats[kind], key]).stdout)

    def _sets(self):
        result = {}
        for kind, args in [('container', ['ps', '-aq', '--no-trunc']), ('volume', ['volume', 'ls', '-q']),
                           ('network', ['network', 'ls', '-q', '--no-trunc'])]:
            rows = self._docker(args).stdout.splitlines()
            pattern = '[a-f0-9]{64}' if kind != 'volume' else '[A-Za-z0-9_.-]+'
            _require(len(rows) == len(set(rows)) <= 128 and all(re.fullmatch(pattern, row) for row in rows), 'NATIVE_INVENTORY_CHANGED')
            result[kind] = set(rows)
        return result

    def _inventory(self):
        expected = {kind: ids | {row['identity']['id'] for row in self.records if row['kind'] == kind and not row['removed']}
                    for kind, ids in self.baseline.items()}
        _require(self._sets() == expected, 'NATIVE_INVENTORY_CHANGED')

    def _private(self):
        _require(set(self.private_pins) == set(CREDENTIAL_NAMES), 'NATIVE_PRIVATE_CHANGED')
        for name, pin in self.private_pins.items():
            if name not in self.removed_private:
                _require(self.api.file_identity(OWNED / name) == pin, 'NATIVE_PRIVATE_CHANGED')

    def _pin_private(self, name):
        pin = self.api.file_identity(OWNED / name)
        _keys(pin, ['dev', 'ino', 'uid', 'mode', 'size', 'sha256'])
        _require(all(type(pin[k]) is int for k in ['dev', 'ino', 'uid', 'mode', 'size']) and pin['uid'] == 501
            and pin['mode'] & 0o777 == 0o600 and pin['size'] > 0 and re.fullmatch('[a-f0-9]{64}', pin['sha256']), 'NATIVE_PRIVATE_CHANGED')
        self.private_pins[name] = copy.deepcopy(pin)

    def _record(self, kind, role):
        rows = [row for row in self.records if row['kind'] == kind and row['role'] == role and not row['removed']]
        _require(len(rows) == 1, 'NATIVE_RESOURCE_CHANGED')
        return rows[0]

    def _validate(self, kind, value, role, stage):
        if kind == 'container':
            _keys(value, ['id', 'name', 'created', 'image', 'owner', 'networkMode', 'ports', 'livePorts',
                'status', 'running', 'paused', 'startedAt', 'finishedAt', 'mounts', 'networks'])
            network = self._record('network', 'network')['identity']
            cp, target = (5432, '/var/lib/postgresql/data') if role == 'pg' else (6379, '/data')
            ports = {str(cp) + '/tcp': [{'HostIp': '127.0.0.1', 'HostPort': str(PORTS[role])}]}
            _require(value['image'] == IMAGES[role] and value['networkMode'] == network['id'] and value['ports'] == ports
                and value['paused'] is False and value['mounts'] == [{'type': 'volume', 'name': 'a119-' + RUN_ID + '-' + role, 'target': target, 'rw': True}]
                and value['mounts'][0]['rw'] is True, 'NATIVE_RESOURCE_CHANGED')
            _require(type(value['networks']) is list and len(value['networks']) == 1, 'NATIVE_RESOURCE_CHANGED')
            _keys(value['networks'][0], ['name', 'id'])
            _require(value['networks'][0]['name'] == network['name']
                and value['networks'][0]['id'] in ([network['id']] if stage == 'running' else ['', network['id']]), 'NATIVE_RESOURCE_CHANGED')
            _require(_stamp(value['startedAt']) and _stamp(value['finishedAt']), 'NATIVE_RESOURCE_CHANGED')
            if stage == 'running':
                _require(value['running'] is True and value['status'] == 'running' and not value['startedAt'].startswith('0001-')
                    and value['livePorts'] == ports, 'NATIVE_RESOURCE_CHANGED')
            else:
                _require(value['running'] is False and value['livePorts'] in [None, {}, {str(cp) + '/tcp': None}], 'NATIVE_RESOURCE_CHANGED')
                if stage == 'created':
                    _require(value['status'] == 'created' and value['startedAt'].startswith('0001-'), 'NATIVE_RESOURCE_CHANGED')
                else:
                    _require(stage == 'stopped' and value['status'] == 'exited' and not value['finishedAt'].startswith('0001-'), 'NATIVE_TERMINAL_UNKNOWN')
        elif kind == 'volume':
            _keys(value, ['id', 'name', 'created', 'owner', 'driver', 'scope'])
            _require(value['id'] == value['name'] and value['driver'] == 'local' and value['scope'] == 'local', 'NATIVE_RESOURCE_CHANGED')
        else:
            _keys(value, ['id', 'name', 'created', 'owner', 'driver', 'scope', 'internal', 'members'])
            _require(kind == 'network' and value['driver'] == 'bridge' and value['scope'] == 'local'
                and value['internal'] is False and type(value['members']) is list, 'NATIVE_RESOURCE_CHANGED')
            expected = [{'id': row['identity']['id'], 'name': row['identity']['name'][1:]}
                        for row in self.records if row['kind'] == 'container' and row['stage'] == 'running' and not row['removed']]
            for member in value['members']:
                _keys(member, ['id', 'name'])
            _require(sorted(value['members'], key=lambda x: x['id']) == sorted(expected, key=lambda x: x['id']), 'NATIVE_RESOURCE_CHANGED')
        name = 'a119-' + RUN_ID + ('-net' if kind == 'network' else '-' + role)
        _require(value['name'] == ('/' if kind == 'container' else '') + name and value['owner'] == RUN_ID
            and _stamp(value['created']) and value['id'] not in self.baseline[kind], 'NATIVE_RESOURCE_CHANGED')
        _require(type(value['id']) is str and (kind == 'volume' or re.fullmatch('[a-f0-9]{64}', value['id'])), 'NATIVE_RESOURCE_CHANGED')
        return copy.deepcopy(value)

    def _registry(self):
        for row in self.records:
            if row['removed']:
                continue
            value = self._validate(row['kind'], self._inspect(row['kind'], row['identity']['id']), row['role'], row['stage'])
            frozen = lambda x: {k: v for k, v in x.items() if k != 'members'}
            _require(frozen(value) == frozen(row['identity']), 'NATIVE_RESOURCE_CHANGED')
            if row['kind'] == 'network':
                row['identity'] = value

    def _healthy(self):
        self._active()
        _require(self.pending is None, 'NATIVE_PENDING')
        self._daemon()
        self._inventory()
        self._registry()
        if self.private_pins:
            self._private()
        self._inventory()
        self._daemon()

    def assert_healthy(self, seconds=60):
        try:
            _require(type(seconds) in (int, float) and 0 < seconds <= 60, 'NATIVE_SCOPE_REFUSED')
            self._begin(seconds)
            _require(self.provisioned, 'NATIVE_NOT_PROVISIONED')
            self._healthy()
            return True
        except BaseException as error:
            self._failed(error)

    def _allocate(self, kind, role, args):
        self._healthy()
        self.pending = {'kind': kind, 'role': role, 'argsSha256': self.api.digest(json.dumps(args, separators=(',', ':')).encode())}
        self._persist('CREATE_INTENT', allocation=self.pending)
        key = self._docker(args).stdout.strip()
        _require(type(key) is str and re.fullmatch('[A-Za-z0-9_.-]+' if kind == 'volume' else '[a-f0-9]{64}', key)
            and key not in self.baseline[kind] and all(row['identity']['id'] != key for row in self.records), 'NATIVE_CREATE_UNKNOWN')
        self.pending['returnedId'] = key
        self._persist('CREATE_RECEIPT', allocation=self.pending)
        stage = 'created' if kind == 'container' else 'allocated'
        value = self._validate(kind, self._inspect(kind, key), role, stage)
        _require(value['id'] == key, 'NATIVE_CREATE_UNKNOWN')
        row = {'kind': kind, 'role': role, 'stage': stage, 'identity': value, 'removed': False}
        self.records.append(row)
        self._persist('CREATED', resource=row)
        self.pending = None
        self._healthy()
        return row

    def _transition(self, row, action):
        self._healthy()
        before = row['identity']
        self.pending = {'kind': 'container-' + action, 'id': before['id']}
        self._persist('TRANSITION_INTENT', transition=self.pending)
        self._docker(['container', action, *(['--time', '20'] if action == 'stop' else []), before['id']])
        stage = 'running' if action == 'start' else 'stopped'
        after = self._validate('container', self._inspect('container', before['id']), row['role'], stage)
        _require(all(before[k] == after[k] for k in ['id', 'name', 'created', 'image', 'owner', 'mounts', 'networkMode', 'ports'])
            and (action == 'start' or before['startedAt'] == after['startedAt']), 'NATIVE_RESOURCE_CHANGED')
        row['stage'], row['identity'] = stage, after
        self._persist('TRANSITION_VERIFIED', resource=row)
        self.pending = None
        self._healthy()

    def _exec(self, role, args, allowed=(0,), allow_error_text=False):
        row = self._record('container', role)
        _require(row['stage'] == 'running', 'NATIVE_RESOURCE_CHANGED')
        self._healthy()
        actual = list(args)
        if args[0] == 'psql':
            _require(args[-1] in [IDENTITY_SQL, EXTENSION_SQL], 'NATIVE_SCOPE_REFUSED')
            actual = ['sh', '-c', 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"', '--', *args]
        else:
            _require(list(args) in [['pg_isready', '-h', '127.0.0.1', '-U', 'isolatedrole', '-d', 'a119_owned'],
                ['redis-cli', 'PING'], ['redis-cli', 'DBSIZE'], ['pg_controldata', '-D', '/var/lib/postgresql/data']], 'NATIVE_SCOPE_REFUSED')
        result = self._docker(['container', 'exec', row['identity']['id'], *actual], allowed, allow_error_text)
        self._healthy()
        return result

    def _database_identity(self):
        args = ['psql', '-h', '127.0.0.1', '-U', 'isolatedrole', '-d', 'a119_owned', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', IDENTITY_SQL]
        proof = _json(self._exec('pg', args).stdout)
        _keys(proof, ['systemIdentifier', 'databaseOid', 'database', 'currentUser'])
        _require(all(type(proof[k]) is str for k in proof) and proof['database'] == 'a119_owned' and proof['currentUser'] == 'isolatedrole'
            and re.fullmatch('[1-9][0-9]{0,19}', proof['systemIdentifier']) and int(proof['systemIdentifier']) < 2**64
            and re.fullmatch('[1-9][0-9]{0,9}', proof['databaseOid']) and int(proof['databaseOid']) < 2**32, 'NATIVE_DATABASE_CHANGED')
        control = self._exec('pg', ['pg_controldata', '-D', '/var/lib/postgresql/data']).stdout
        found = re.findall(r'^Database system identifier:\s*(\d+)\s*$', control, re.MULTILINE)
        _require(found == [proof['systemIdentifier']], 'NATIVE_DATABASE_CHANGED')
        self.native_identity_queries += 1
        return proof

    def _ports_free(self):
        for port in PORTS.values():
            result = self._command(['/usr/sbin/lsof', '-nP', '-iTCP:' + str(port), '-sTCP:LISTEN', '-Fp'], allowed=(0, 1))
            _require(result.returncode == 1 and not result.stdout, 'NATIVE_PORT_BUSY')

    def provision(self):
        try:
            self._begin(180)
            _require(not self.attempted, 'NATIVE_ALREADY_ATTEMPTED')
            self.attempted = True
            claim = self.api.read_json(pathlib.Path(str(OWNED) + '-approval') / 'claim.json')
            _require(claim.get('status') == 'CONSUMED_NO_AUTOMATIC_RETRY' and claim.get('runId') == RUN_ID, 'NATIVE_CLAIM_REQUIRED')
            self._healthy()
            self._ports_free()
            for image in IMAGES.values():
                proof = self._inspect('image', image)
                _keys(proof, ['id', 'os', 'architecture'])
                _require(proof == {'id': image, 'os': 'linux', 'architecture': 'arm64'}, 'NATIVE_IMAGE_CHANGED')
            label = 'a119.owner=' + RUN_ID
            self._allocate('network', 'network', ['network', 'create', '--driver', 'bridge', '--label', label, 'a119-' + RUN_ID + '-net'])
            for role in ['pg', 'redis']:
                self._allocate('volume', role, ['volume', 'create', '--driver', 'local', '--label', label, 'a119-' + RUN_ID + '-' + role])
            self._active()
            password = secrets.token_urlsafe(32)
            _require(re.fullmatch('[A-Za-z0-9_-]{43}', password), 'NATIVE_PRIVATE_CHANGED')
            private = {'JDY_DB_URL': 'jdbc:postgresql://127.0.0.1:54273/a119_owned', 'JDY_DB_USERNAME': 'isolatedrole',
                'JDY_DB_PASSWORD': password, 'JDY_REDIS_HOST': '127.0.0.1', 'JDY_REDIS_PORT': '63273'}
            self.api.write_new(OWNED / 'private.env', private)
            self.api.write_new(OWNED / 'postgres.private.env', 'POSTGRES_USER=isolatedrole\nPOSTGRES_DB=a119_owned\nPOSTGRES_PASSWORD=' + password + '\n')
            self.api.write_new(OWNED / 'database.password', password + '\n')
            for name in CREDENTIAL_NAMES:
                self._pin_private(name)
            network = self._record('network', 'network')['identity']['id']
            for role in ['pg', 'redis']:
                cp, target = (5432, '/var/lib/postgresql/data') if role == 'pg' else (6379, '/data')
                args = ['container', 'create', '--pull=never', '--label', label, '--name', 'a119-' + RUN_ID + '-' + role,
                    '--network', network, '--publish', '127.0.0.1:' + str(PORTS[role]) + ':' + str(cp),
                    '--mount', 'type=volume,src=a119-' + RUN_ID + '-' + role + ',dst=' + target,
                    '--memory', '1536m' if role == 'pg' else '256m', '--cpus', '1']
                if role == 'pg':
                    args += ['--env-file', str(OWNED / 'postgres.private.env')]
                args += [IMAGES[role]]
                if role == 'redis':
                    args += ['redis-server', '--appendonly', 'no', '--save', '']
                row = self._allocate('container', role, args)
                self._transition(row, 'start')
            provision_deadline = self._deadline
            ready_deadline = min(provision_deadline, time.monotonic() + 90)
            self._deadline = ready_deadline
            for _ in range(60):
                self._active()
                _require(time.monotonic() < ready_deadline, 'NATIVE_SERVICES_NOT_READY')
                pg = self._exec('pg', ['pg_isready', '-h', '127.0.0.1', '-U', 'isolatedrole', '-d', 'a119_owned'], allowed=(0, 1, 2), allow_error_text=True)
                redis = self._exec('redis', ['redis-cli', 'PING'], allowed=(0, 1), allow_error_text=True)
                if pg.returncode == 0 and redis.returncode == 0 and redis.stdout.strip() == 'PONG':
                    break
                time.sleep(min(1, max(0, ready_deadline - time.monotonic())))
            else:
                raise RuntimeError('NATIVE_SERVICES_NOT_READY')
            self._active()
            self._deadline = provision_deadline
            _require(self._exec('redis', ['redis-cli', 'DBSIZE']).stdout.strip() == '0', 'NATIVE_DATABASE_CHANGED')
            self.database_proof = self._database_identity()
            self._persist('DATABASE_BOUND', database=self.database_proof, nativeIdentityQueries=self.native_identity_queries)
            self._exec('pg', ['psql', '-h', '127.0.0.1', '-U', 'isolatedrole', '-d', 'a119_owned', '-X', '-v', 'ON_ERROR_STOP=1', '-c', EXTENSION_SQL])
            self.native_extension_statements += 1
            self._healthy()
            self.provisioned = True
            self.public_provision = {'runId': RUN_ID, 'freshOwned': True, 'ordinaryBridge': True, 'internal': False,
                'baselineCounts': {k: len(v) for k, v in self.baseline.items()},
                'resources': [{'kind': row['kind'], 'role': row['role'], 'stage': row['stage'], 'identity': copy.deepcopy(row['identity'])} for row in self.records],
                'database': copy.deepcopy(self.database_proof), 'ports': copy.deepcopy(PORTS), 'nativeIdentityQueries': self.native_identity_queries,
                'nativeExtensionStatements': self.native_extension_statements, 'jdbcCorrectConnections': 0,
                'credentialFilesCreated': 3, 'privateContentExported': False, 'unknown': False}
            self._persist('PROVISION_VERIFIED', public=self.public_provision)
            return private
        except BaseException as error:
            self._failed(error)

    def _cleanup_gate(self):
        self._active()
        _require(self.provisioned and self.pending is None and self.cleanup_authorized is True
            and self.probe_closed is True and self.maven_closed is True, 'NATIVE_CLEANUP_NOT_AUTHORIZED')
        self._healthy()

    def cleanup(self):
        try:
            self._begin(180)
            self._cleanup_gate()
            _require(self._database_identity() == self.database_proof, 'NATIVE_DATABASE_CHANGED')
            for row in self.records:
                if row['kind'] == 'container':
                    self._cleanup_gate()
                    self._transition(row, 'stop')
                    self._cleanup_gate()
                    self._persist('DELETE_INTENT', kindToDelete='container', id=row['identity']['id'])
                    self._cleanup_gate()
                    self._docker(['container', 'rm', row['identity']['id']])
                    row['removed'] = True
                    self._persist('REMOVED', kindRemoved='container', id=row['identity']['id'])
                    self._healthy()
            for kind in ['volume', 'network']:
                for row in self.records:
                    if row['kind'] == kind:
                        self._cleanup_gate()
                        self._persist('DELETE_INTENT', kindToDelete=kind, id=row['identity']['id'])
                        self._cleanup_gate()
                        self._docker([kind, 'rm', row['identity']['id']])
                        row['removed'] = True
                        self._persist('REMOVED', kindRemoved=kind, id=row['identity']['id'])
                        self._healthy()
            self._cleanup_gate()
            _require(self._sets() == self.baseline, 'NATIVE_INVENTORY_CHANGED')
            self._ports_free()
            self._private()
            for name in CREDENTIAL_NAMES:
                self._cleanup_gate()
                _require(self.api.file_identity(OWNED / name) == self.private_pins[name], 'NATIVE_PRIVATE_CHANGED')
                self.api.clean(OWNED / name).unlink()
                self.removed_private.add(name)
                self._persist('PRIVATE_REMOVED', filename=name)
            self._healthy()
            self._ports_free()
            self.closed = True
            receipt = {'exactOwnerVerified': True, 'resourcesRemaining': 0, 'privateCredentialsRemoved': True,
                       'preexistingResourcesPreserved': True, 'portsClosed': True}
            self._persist('CLEANUP_VERIFIED', receipt=receipt)
            return receipt
        except BaseException as error:
            self._failed(error)

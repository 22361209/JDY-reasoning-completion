"""Exact retained A119 resources; no provisioning, password generation or retry.

All journal, credential, inspection and SQL bodies stay private.  The snapshot
is explicitly adoption-time evidence, never a reconstructed creation baseline.
"""
import copy
import hashlib
import ipaddress
import json
import os
import pathlib
import re
import stat

OLD_OWNER = 'ce81d7bc90e54ab387bb1dfa79ffeb67'
RUN_ID = 'c2e6cc1037664670baef3e85e4653e5b'
OLD = pathlib.Path('/private/tmp/a119-agent.' + OLD_OWNER)
NEW = pathlib.Path('/private/tmp/a119-recovery.' + RUN_ID)
PG = '9cbf8797c3a02544f72ebd6bf9a0c2f79d83fd67fafb935fed1d140fbfa9336b'
REDIS = 'e0368164a4de7c0618bcab6a64cc4b249d83e168baf15fe510db825e6968f9f5'
NETWORK = '9f8bd4bdb1238195441309946b76cbb977c18a80e98c742d4ac86e3036a8a7ab'
PREFIX = 'a119-' + OLD_OWNER
IMAGES = {'pg': 'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',
          'redis': 'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb'}
DAEMON = '1bce7378-0b88-44f3-b830-75868814963a'
SOCKET = 'unix:///Users/linzhenyue/.docker/run/docker.sock'
EXIT_SHA = '0dd63e6e76deb3e0eef3fc4671e4eef26bd6c6e8c8502ffe3c9e2037f59ef758'
CREDENTIAL_NAMES = ('private.env', 'postgres.private.env')
PORTS = {'pg': 54278, 'redis': 63278}


def _need(ok, code):
    if not ok:
        raise RuntimeError(code)


def _identity(info):
    return {name: getattr(info, 'st_' + name) for name in
            ('dev', 'ino', 'uid', 'mode', 'nlink', 'size', 'mtime_ns', 'ctime_ns')}


def _directory(path):
    path = pathlib.Path(path)
    _need(path.is_absolute() and path.resolve() == path and
          not any(p.is_symlink() for p in (path, *path.parents)), 'TAKEOVER_PATH')
    info = path.lstat()
    _need(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700 and
          info.st_uid == os.getuid(), 'TAKEOVER_DIRECTORY')
    return _identity(info)


def _directory_binding(path):
    info = _directory(path)
    return {key: info[key] for key in ('dev', 'ino', 'uid', 'mode')}


def _read(path, maximum=131072):
    """Canonical, bounded, stable O_NOFOLLOW read, including parent identity."""
    path = pathlib.Path(path)
    parent = _directory(path.parent)
    _need(path.resolve() == path and not path.is_symlink(), 'TAKEOVER_FILE_PATH')
    before = path.lstat()
    _need(stat.S_ISREG(before.st_mode) and stat.S_IMODE(before.st_mode) == 0o600 and
          before.st_uid == os.getuid() and before.st_nlink == 1 and
          0 < before.st_size <= maximum, 'TAKEOVER_FILE_PRIVATE')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        _need(_identity(os.fstat(stream.fileno())) == _identity(before), 'TAKEOVER_FILE_CHANGED')
        data = stream.read(maximum + 1)
        _need(len(data) == before.st_size and _identity(os.fstat(stream.fileno())) == _identity(before),
              'TAKEOVER_FILE_CHANGED')
    _need(_identity(path.lstat()) == _identity(before) and _directory(path.parent) == parent,
          'TAKEOVER_FILE_CHANGED')
    return data, {**_identity(before), 'sha256': hashlib.sha256(data).hexdigest()}


def _json(path):
    data, proof = _read(path)
    try:
        return json.loads(data), proof
    except Exception:
        raise RuntimeError('TAKEOVER_JSON') from None


def _creation_args(kind, role=None):
    label = 'a119.owner=' + OLD_OWNER
    if kind == 'network':
        return ['network', 'create', '--internal', '--label', label, PREFIX + '-net']
    if kind == 'volume':
        return ['volume', 'create', '--label', label, PREFIX + '-' + role]
    args = ['container', 'create', '--pull=never', '--label', label, '--name', PREFIX + '-' + role,
            '--network', NETWORK, '--publish', '127.0.0.1:' + str(PORTS[role]) + ':' +
            ('5432' if role == 'pg' else '6379'), '--mount', 'type=volume,src=' + PREFIX + '-' + role +
            ',dst=' + ('/var/lib/postgresql/data' if role == 'pg' else '/data'),
            '--memory', '1536m' if role == 'pg' else '256m', '--cpus', '1']
    if role == 'pg':
        args += ['--env-file', str(OLD / 'postgres.private.env')]
    args += [IMAGES[role]]
    if role == 'redis':
        args += ['redis-server', '--appendonly', 'no', '--save', '']
    return args


def _journal_records():
    _need(sorted(p.name for p in OLD.glob('journal-*.json')) ==
          ['journal-%04d.json' % i for i in range(13)], 'TAKEOVER_JOURNAL_COUNT')
    rows, pins = [], {}
    for i in range(13):
        name = 'journal-%04d.json' % i
        row, pins[name] = _json(OLD / name)
        rows.append(row)
    records = []
    for index, kind, role, key in ((0, 'network', None, NETWORK), (2, 'volume', 'pg', PREFIX + '-pg'),
                                  (4, 'volume', 'redis', PREFIX + '-redis'), (6, 'container', 'pg', PG),
                                  (9, 'container', 'redis', REDIS)):
        wanted = hashlib.sha256(json.dumps(_creation_args(kind, role)).encode()).hexdigest()
        _need(rows[index] == {'kind': 'CREATE_INTENT', 'resourceKind': kind, 'argsSha256': wanted},
              'TAKEOVER_CREATE_INTENT')
        created = rows[index + 1]
        _need(set(created) == {'kind', 'resource'} and created['kind'] == 'CREATED', 'TAKEOVER_JOURNAL_ORDER')
        resource = created['resource']
        _need(set(resource) == {'kind', 'identity'} and resource['kind'] == kind and
              resource['identity']['id'] == key and
              resource['identity']['labels'] == {'a119.owner': OLD_OWNER}, 'TAKEOVER_JOURNAL_OWNER')
        if kind == 'container':
            started = rows[index + 2]
            _need(set(started) == {'kind', 'resource'} and started['kind'] == 'STARTED' and
                  started['resource']['kind'] == kind, 'TAKEOVER_JOURNAL_ORDER')
            initial, final = resource['identity'], started['resource']['identity']
            _need(all(initial[k] == final[k] for k in ('id', 'name', 'created', 'image', 'labels',
                  'mounts', 'networkMode', 'ports')) and final['running'] is True and
                  isinstance(final['startedAt'], str) and final['startedAt'] not in ('', '0001-01-01T00:00:00Z') and
                  final['networks'] == {PREFIX + '-net': NETWORK}, 'TAKEOVER_START_IDENTITY')
            resource = started['resource']
        records.append(copy.deepcopy(resource))
    bound = rows[12]
    _need(set(bound) == {'kind', 'database', 'redisDbSize'} and bound['kind'] == 'DATABASE_BOUND' and
          type(bound['redisDbSize']) is int and bound['redisDbSize'] == 0, 'TAKEOVER_DATABASE_JOURNAL')
    proof = bound['database']
    _need(set(proof) == {'systemIdentifier', 'databaseOid', 'database', 'currentUser'} and
          all(isinstance(proof[k], str) and re.fullmatch('[0-9]+', proof[k]) for k in ('systemIdentifier', 'databaseOid')) and
          proof['database'] == 'a119_owned' and proof['currentUser'] == 'isolatedrole', 'TAKEOVER_DATABASE_PROOF')
    exit_row, pins['exit.json'] = _json(OLD / 'exit.json')
    _need(pins['exit.json']['sha256'] == EXIT_SHA and pins['exit.json']['size'] == 292 and
          exit_row.get('exitCode') == 1 and exit_row.get('childWaitCompleted') is True and
          exit_row.get('processGroupEmpty') is True and exit_row.get('outputDescriptorsClosed') is True and
          exit_row.get('cancelledOrTimedOut') is False, 'TAKEOVER_OLD_EXIT')
    return records, proof, pins


def _resources(native, api, records):
    native.daemon()
    objects = {}
    for row in records:
        kind, proof = row['kind'], row['identity']
        obj = native.inspect(kind, proof['id'])
        _need(api.resource_identity(kind, obj) == proof, 'TAKEOVER_RESOURCE_DRIFT')
        objects[proof['id']] = obj
    net = objects[NETWORK]
    _need(net['Name'] == PREFIX + '-net' and net['Internal'] is True and net['Driver'] == 'bridge' and
          set(net['Containers']) == {PG, REDIS}, 'TAKEOVER_NETWORK_SCOPE')
    for role, cid in (('pg', PG), ('redis', REDIS)):
        obj = objects[cid]
        _need(obj['Name'] == '/' + PREFIX + '-' + role and obj['Image'] == IMAGES[role] and
              obj['HostConfig']['NetworkMode'] == NETWORK and obj['State']['Running'] is True and
              obj['HostConfig']['PortBindings'] == {('5432/tcp' if role == 'pg' else '6379/tcp'):
              [{'HostIp': '127.0.0.1', 'HostPort': str(PORTS[role])}]}, 'TAKEOVER_CONTAINER_SCOPE')
        mounts = obj['Mounts']
        _need(len(mounts) == 1 and mounts[0]['Type'] == 'volume' and mounts[0]['Name'] == PREFIX + '-' + role and
              mounts[0]['RW'] is True and mounts[0]['Destination'] ==
              ('/var/lib/postgresql/data' if role == 'pg' else '/data'), 'TAKEOVER_MOUNT')
        volume = objects[PREFIX + '-' + role]
        _need(volume['Driver'] == 'local' and volume['Scope'] == 'local' and volume['Options'] in (None, {}),
              'TAKEOVER_VOLUME')
    native.daemon()
    return objects


class _EngineInspector:
    """Only seven fixed read-only requests on the caller's bound Engine."""
    def __init__(self, engine):
        self.engine = engine

    def daemon(self):
        _need(self.engine.json('GET', '/v1.45/info').get('ID') == DAEMON, 'TAKEOVER_DAEMON_DRIFT')

    def inspect(self, kind, key):
        paths = {('container', PG): '/v1.45/containers/' + PG + '/json',
                 ('container', REDIS): '/v1.45/containers/' + REDIS + '/json',
                 ('network', NETWORK): '/v1.45/networks/' + NETWORK,
                 ('volume', PREFIX + '-pg'): '/v1.45/volumes/' + PREFIX + '-pg',
                 ('volume', PREFIX + '-redis'): '/v1.45/volumes/' + PREFIX + '-redis'}
        _need((kind, key) in paths, 'TAKEOVER_ENGINE_SCOPE')
        return self.engine.json('GET', paths[(kind, key)])


def _bridge(objects):
    hosts = {}
    for role, cid in (('pg', PG), ('redis', REDIS)):
        networks = objects[cid]['NetworkSettings']['Networks']
        _need(set(networks) == {PREFIX + '-net'}, 'TAKEOVER_BRIDGE_SCOPE')
        info = networks[PREFIX + '-net']
        address = ipaddress.IPv4Address(info['IPAddress'])
        _need(info['NetworkID'] == NETWORK and address.is_private and not address.is_loopback and
              str(address) == info['IPAddress'], 'TAKEOVER_BRIDGE_IP')
        attached = objects[NETWORK]['Containers'][cid]['IPv4Address']
        _need(str(ipaddress.IPv4Interface(attached).ip) == str(address), 'TAKEOVER_BRIDGE_ATTACHMENT')
        hosts[role] = str(address)
    _need(hosts['pg'] != hosts['redis'], 'TAKEOVER_BRIDGE_COLLISION')
    return hosts


BOOTSTRAP_SQL = """BEGIN READ ONLY;
SELECT json_build_object(
'schemas',(SELECT json_agg(nspname ORDER BY nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'),
'relations',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'),
'functions',(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')),
'extensions',(SELECT json_agg(extname ORDER BY extname) FROM pg_extension),
'databases',(SELECT json_agg(datname ORDER BY datname) FROM pg_database),
'roles',(SELECT json_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_'),
'owner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),
'superuser',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),
'otherClients',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()),
'prepared',(SELECT count(*) FROM pg_prepared_xacts));
COMMIT;"""
HBA_SQL = """SELECT coalesce(json_agg(row_to_json(r) ORDER BY rule_number),'[]'::json) FROM
(SELECT rule_number,type,database,user_name,address,netmask,auth_method,error FROM pg_hba_file_rules) r;"""


def _psql(native, sql, host='127.0.0.1', database='a119_owned'):
    result = native.owned_exec(PG, 'psql', '-h', host, '-U', 'isolatedrole', '-d', database,
                               '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql)
    _need(result.returncode == 0, 'TAKEOVER_SQL_FAILED')
    return result.stdout.strip()


def _bootstrap(native):
    for db in ('a119_owned', 'postgres', 'template1'):
        value = json.loads(_psql(native, BOOTSTRAP_SQL, database=db))
        expected = {'schemas': ['public'], 'relations': 0, 'functions': 0,
                    'extensions': ['pgcrypto', 'plpgsql'] if db == 'a119_owned' else ['plpgsql'],
                    'databases': ['a119_owned', 'postgres', 'template0', 'template1'],
                    'roles': ['isolatedrole'], 'owner': 'isolatedrole', 'superuser': True,
                    'otherClients': 0, 'prepared': 0}
        _need(value == expected, 'TAKEOVER_DATABASE_NOT_BOOTSTRAP')
    result = native.owned_exec(REDIS, 'redis-cli', '--raw', 'INFO', 'keyspace')
    _need(result.returncode == 0 and result.stdout.replace('\r', '').strip() == '# Keyspace',
          'TAKEOVER_REDIS_NOT_EMPTY')


def _hba(native, host):
    rules = json.loads(_psql(native, HBA_SQL))
    _need(isinstance(rules, list) and 0 < len(rules) <= 128, 'TAKEOVER_HBA_SHAPE')
    prior = 0
    for rule in rules:
        _need(set(rule) == {'rule_number', 'type', 'database', 'user_name', 'address', 'netmask', 'auth_method', 'error'} and
              rule['error'] is None and type(rule['rule_number']) is int and rule['rule_number'] > prior,
              'TAKEOVER_HBA_RULE')
        prior = rule['rule_number']
        if rule['type'] in ('local', 'hostssl'):
            continue
        _need(rule['type'] in ('host', 'hostnossl'), 'TAKEOVER_HBA_TYPE')
        _need(all(isinstance(rule[k], list) and rule[k] for k in ('database', 'user_name')), 'TAKEOVER_HBA_RULE')
        # Unsupported group/regex/special selectors are not silently skipped.
        _need(all(x in ('all', 'a119_owned', 'replication') for x in rule['database']) and
              all(x in ('all', 'isolatedrole') for x in rule['user_name']), 'TAKEOVER_HBA_SELECTOR')
        if not set(rule['database']) & {'all', 'a119_owned'}:
            continue
        if rule['address'] == 'all':
            matched = True
        else:
            try:
                address = ipaddress.ip_address(rule['address'])
                if address.version != ipaddress.ip_address(host).version:
                    continue
                network = ipaddress.ip_network(rule['address'] + '/' + rule['netmask'], strict=False)
                matched = ipaddress.ip_address(host) in network
            except Exception:
                raise RuntimeError('TAKEOVER_HBA_ADDRESS') from None
        if matched:
            _need(rule['auth_method'] in ('scram-sha-256', 'password'), 'TAKEOVER_HBA_NOT_PASSWORD')
            return rule['auth_method']
    raise RuntimeError('TAKEOVER_HBA_NO_MATCH')


NEGATIVE_AUTH_SCRIPT = '''set +x; export LC_ALL=C PGCONNECT_TIMEOUT=5 PGSSLMODE=disable;
error=$(PGPASSWORD="${POSTGRES_PASSWORD}__a119_fixed_invalid" psql -X -q -A -t -h "$1" -U isolatedrole -d a119_owned -c 'SELECT 1' 2>&1 >/dev/null); status=$?;
if [ "$status" -eq 2 ]; then case "$error" in *'password authentication failed for user "isolatedrole"'*) printf 'AUTH_REJECTED\\n'; exit 0;; esac; fi;
exit 71'''
POSITIVE_AUTH_SCRIPT = '''set +x; export LC_ALL=C PGCONNECT_TIMEOUT=5 PGSSLMODE=disable;
export PGPASSWORD="$POSTGRES_PASSWORD";
exec psql -X -q -A -t -h "$1" -U isolatedrole -d a119_owned -v ON_ERROR_STOP=1 -c 'SELECT 1;' '''


def _authentication(native, host):
    # Correct password remains in the inherited container environment.
    positive = native.owned_exec(PG, 'sh', '-c', POSITIVE_AUTH_SCRIPT, '--', host, okay=False)
    _need(positive.returncode == 0 and positive.stdout == '1\n' and positive.stderr == '',
          'TAKEOVER_PASSWORD_POSITIVE')
    negative = native.owned_exec(PG, 'sh', '-c', NEGATIVE_AUTH_SCRIPT, '--', host, okay=False)
    _need(negative.returncode == 0 and negative.stdout == 'AUTH_REJECTED\n' and negative.stderr == '',
          'TAKEOVER_PASSWORD_NEGATIVE')


def _private_credentials(pg):
    private, first = _json(OLD / 'private.env')
    data, second = _read(OLD / 'postgres.private.env', 4096)
    expected = {'JDY_DB_URL': 'jdbc:postgresql://127.0.0.1:54278/a119_owned',
                'JDY_DB_USERNAME': 'isolatedrole', 'JDY_REDIS_HOST': '127.0.0.1', 'JDY_REDIS_PORT': '63278'}
    _need(isinstance(private, dict) and set(private) == set(expected) | {'JDY_DB_PASSWORD'} and
          all(private[k] == v for k, v in expected.items()) and isinstance(private['JDY_DB_PASSWORD'], str) and
          re.fullmatch(r'[A-Za-z0-9_-]{43}', private['JDY_DB_PASSWORD']), 'TAKEOVER_CREDENTIAL_BINDING')
    password = private['JDY_DB_PASSWORD']
    _need(data == ('POSTGRES_USER=isolatedrole\nPOSTGRES_DB=a119_owned\nPOSTGRES_PASSWORD=' + password + '\n').encode(),
          'TAKEOVER_CREDENTIAL_PAIR')
    env = pg['Config']['Env']
    _need(isinstance(env, list), 'TAKEOVER_CONTAINER_ENV')
    for key, wanted in (('POSTGRES_USER', 'isolatedrole'), ('POSTGRES_DB', 'a119_owned'), ('POSTGRES_PASSWORD', password)):
        _need([x for x in env if isinstance(x, str) and x.startswith(key + '=')] == [key + '=' + wanted],
              'TAKEOVER_CONTAINER_CREDENTIAL')
    return private, data, {'private.env': first, 'postgres.private.env': second}


def _pins_unchanged(root, pins):
    for name, expected in pins.items():
        _need(_read(root / name)[1] == expected, 'TAKEOVER_PRIVATE_IDENTITY_DRIFT')


def prepare_takeover(native, api):
    """Adopt exact resources once and return only the original five private fields."""
    try:
        return _prepare(native, api)
    except Exception as error:
        code = str(error) if type(error) is RuntimeError and re.fullmatch('TAKEOVER_[A-Z_]+', str(error)) else 'TAKEOVER_UNKNOWN_RETAIN'
        raise RuntimeError(code) from None


def _prepare(native, api):
    _need(pathlib.Path(api.OWNED) == NEW and api.PORTS == PORTS and
          native.external['docker'] == {'socket': SOCKET, 'daemonId': DAEMON} and
          native.external['images']['postgres:16'] == IMAGES['pg'] and
          native.external['images']['redis:7'] == IMAGES['redis'] and
          not getattr(native, '_takeover_prepared', False), 'TAKEOVER_SCOPE')
    old_directory = _directory_binding(OLD)
    new_directory = _directory_binding(NEW)
    records, database, old_pins = _journal_records()
    objects = _resources(native, api, records)
    hosts = _bridge(objects)
    private, postgres_env, credential_pins = _private_credentials(objects[PG])
    native.records = records
    native.pg = PG
    native.database_proof = database
    _need(native.database_identity() == database, 'TAKEOVER_DATABASE_IDENTITY')
    _bootstrap(native)
    auth_method = _hba(native, hosts['pg'])
    _authentication(native, hosts['pg'])
    # Runtime capability is a fixed, read-only admission; populated below.
    _capability(native)
    current = native.sets()
    owned = {kind: {r['identity']['id'] for r in records if r['kind'] == kind}
             for kind in ('container', 'volume', 'network')}
    _need(set(current) == set(owned) and all(owned[k] <= current[k] for k in owned), 'TAKEOVER_INVENTORY')
    baseline = {k: current[k] - owned[k] for k in owned}
    _need({k: len(v) for k, v in baseline.items()} == {'container': 8, 'volume': 11, 'network': 6},
          'TAKEOVER_BASELINE_COUNTS')
    _pins_unchanged(OLD, {**old_pins, **credential_pins})
    _need(_bridge(_resources(native, api, records)) == hosts, 'TAKEOVER_RELAY_TARGET_DRIFT')
    _need(_directory_binding(OLD) == old_directory and _directory_binding(NEW) == new_directory,
          'TAKEOVER_DIRECTORY_DRIFT')
    api.write_new(NEW / 'private.env', private)
    api.write_new(NEW / 'postgres.private.env', postgres_env.decode())
    new_pins = {name: _read(NEW / name)[1] for name in CREDENTIAL_NAMES}
    snapshot = {'kind': 'TAKEOVER_TIME_SNAPSHOT', 'runId': RUN_ID, 'oldOwner': OLD_OWNER,
                'originalCreationBaselineAvailable': False, 'originalCredentialPinsAvailable': False,
                'baseline': {k: sorted(v) for k, v in baseline.items()}, 'records': records,
                'database': database, 'oldRecordPins': old_pins, 'oldCredentialPins': credential_pins,
                'newCredentialPins': new_pins, 'bridge': hosts,
                'oldDirectory': old_directory, 'newDirectory': new_directory}
    api.write_new(NEW / 'takeover-snapshot.json', snapshot)
    snapshot_pin = _read(NEW / 'takeover-snapshot.json')[1]
    native.baseline = baseline
    native._takeover_snapshot = snapshot
    native._takeover_snapshot_pin = snapshot_pin
    native.relay_targets = {role: {'containerId': PG, 'host': hosts[role], 'port': 5432 if role == 'pg' else 6379}
                            for role in ('pg', 'redis')}

    def assert_relay_targets(engine=None):
        inspector = native if engine is None else _EngineInspector(engine)
        _need(_bridge(_resources(inspector, api, native.records)) == hosts, 'TAKEOVER_RELAY_TARGET_DRIFT')
        _need(native.relay_targets == {role: {'containerId': PG, 'host': hosts[role], 'port': 5432 if role == 'pg' else 6379}
                                      for role in ('pg', 'redis')}, 'TAKEOVER_RELAY_TARGET_DRIFT')
    native.assert_relay_targets = assert_relay_targets
    native.public_takeover = {'runId': RUN_ID, 'oldOwner': OLD_OWNER, 'journalRecordsVerified': 13,
        'exactResourceIdentitiesVerified': True, 'resourceIds': {'pg': PG, 'redis': REDIS, 'network': NETWORK,
        'pgVolume': PREFIX + '-pg', 'redisVolume': PREFIX + '-redis'},
        'snapshotKind': 'TAKEOVER_TIME_SNAPSHOT', 'snapshotSha256': snapshot_pin['sha256'],
        'originalCreationBaselineAvailable': False, 'originalCredentialPinsAvailable': False,
        'bootstrapOnlyVerified': True, 'redisAllDatabasesEmpty': True, 'passwordPositiveVerified': True,
        'passwordNegativeVerified': True, 'passwordPositiveAttempts': 1, 'passwordNegativeAttempts': 1,
        'bridgePasswordAuthMethod': auth_method,
        'relayCapabilityVerified': True, 'newResourcesCreated': 0}
    native._takeover_prepared = True
    return private


def _capability(native):
    out = native.owned_exec(PG, '/usr/bin/perl', '-f', '-MIO::Socket::INET', '-MIO::Select', '-MSocket=SHUT_WR',
                            '-MFcntl=F_GETFL,F_SETFL,O_NONBLOCK', '-MErrno=EAGAIN,EWOULDBLOCK,EINTR',
                            '-e', 'die "CAPABILITY" unless $^V eq v5.40.1; print "PERL_CORE_READY\\n";')
    _need(out.returncode == 0 and out.stdout == 'PERL_CORE_READY\n' and out.stderr == '',
          'TAKEOVER_RELAY_CAPABILITY')


def cleanup_takeover(native, api):
    """Caller must establish strict34 and completed relay close before calling."""
    try:
        return _cleanup(native, api)
    except Exception as error:
        code = str(error) if type(error) is RuntimeError and re.fullmatch('TAKEOVER_[A-Z_]+', str(error)) else 'TAKEOVER_CLEANUP_UNKNOWN_RETAIN'
        raise RuntimeError(code) from None


def _cleanup(native, api):
    _need(pathlib.Path(api.OWNED) == NEW and getattr(native, '_takeover_prepared', False) is True and
          getattr(native, 'cleanup_authorized', False) is True and getattr(native, 'relay_closed', False) is True,
          'TAKEOVER_CLEANUP_NOT_AUTHORIZED')
    snapshot, proof = _json(NEW / 'takeover-snapshot.json')
    _need(proof == native._takeover_snapshot_pin and snapshot == native._takeover_snapshot and
          snapshot['records'] == native.records and
          snapshot['baseline'] == {k: sorted(v) for k, v in native.baseline.items()}, 'TAKEOVER_SNAPSHOT_DRIFT')
    _need(_directory_binding(OLD) == snapshot['oldDirectory'] and
          _directory_binding(NEW) == snapshot['newDirectory'], 'TAKEOVER_DIRECTORY_DRIFT')
    _pins_unchanged(OLD, {**snapshot['oldRecordPins'], **snapshot['oldCredentialPins']})
    _pins_unchanged(NEW, snapshot['newCredentialPins'])
    native.assert_relay_targets()
    _need(native.database_identity() == native.database_proof, 'TAKEOVER_DATABASE_IDENTITY')
    _need(json.loads(_psql(native, "SELECT json_build_object('clients',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()),'prepared',(SELECT count(*) FROM pg_prepared_xacts));")) ==
          {'clients': 0, 'prepared': 0}, 'TAKEOVER_SQL_STILL_ACTIVE')
    for port in PORTS.values():
        out = api.command(['/usr/sbin/lsof', '-nP', '-iTCP:' + str(port), '-sTCP:LISTEN'])
        _need(out.returncode == 1 and not out.stdout.strip(), 'TAKEOVER_PORT_OPEN')
    for row in native.records:
        if row['kind'] == 'container':
            cid = row['identity']['id']
            native.check('container', cid)
            native.docker('container', 'stop', '--time', '20', cid)
            stopped = api.resource_identity('container', native.inspect('container', cid))
            _need(stopped['running'] is False and all(stopped[k] == row['identity'][k] for k in
                  ('id', 'name', 'created', 'image', 'labels', 'mounts', 'networkMode', 'ports', 'startedAt')),
                  'TAKEOVER_STOP_IDENTITY')
            row['identity'] = stopped
            native.check('container', cid)
            native.docker('container', 'rm', cid)
    for kind in ('volume', 'network'):
        for row in native.records:
            if row['kind'] == kind:
                native.check(kind, row['identity']['id'])
                native.docker(kind, 'rm', row['identity']['id'])
    _need(native.sets() == native.baseline, 'TAKEOVER_POST_CLEANUP_BASELINE')
    for row in native.records:
        missing = native.docker(row['kind'], 'inspect', row['identity']['id'], okay=False)
        _need(missing.returncode == 1 and 'no such' in missing.stderr.lower(), 'TAKEOVER_RESOURCE_ABSENCE')
    for root, pins in ((OLD, snapshot['oldCredentialPins']), (NEW, snapshot['newCredentialPins'])):
        _pins_unchanged(root, pins)
        for name in CREDENTIAL_NAMES:
            _need(_read(root / name)[1] == pins[name], 'TAKEOVER_PRIVATE_IDENTITY_DRIFT')
            (root / name).unlink()
    receipt = {'runId': RUN_ID, 'exactOwnerVerified': True, 'resourcesRemaining': 0,
               'takeoverBaselineRestored': True, 'portsClosed': True, 'credentialFilesRemoved': 4,
               'privateCredentialsRemoved': True, 'preexistingResourcesPreserved': True,
               'oldFailureArtifactsRetained': True, 'allPrivateSecretsErased': False}
    return receipt

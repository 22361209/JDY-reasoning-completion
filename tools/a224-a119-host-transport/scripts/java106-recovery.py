"""One approved fresh execution using an exactly reconciled retained substrate.

Import/proposal creates no native resources. Original internal password login,
MockHttpServletRequest SESSION_USERNAME/TenantContext, and fixture user creation
are unchanged and retain their three explicit approval flags. Codex execution
does not claim human readiness or convert those fixtures into browser login.
"""
import contextlib
import hashlib
import json
import os
import pathlib
import re
import secrets
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time
from types import SimpleNamespace

ROOT = pathlib.Path(__file__).resolve().parents[1]
RUN_ID = 'c2e6cc1037664670baef3e85e4653e5b'
OWNER_RUN_ID = 'ce81d7bc90e54ab387bb1dfa79ffeb67'
OWNED = pathlib.Path('/private/tmp/a119-recovery.' + RUN_ID)
PUBLIC = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-host-transport-20261019-0228/actual')
EXECUTION_MODE = 'ACTUAL_CODEX_ORIGINAL_JAVA_RETAINED_SUBSTRATE'
PORTS = {'pg': 54278, 'redis': 63278}
JAVA_HOME = '/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home'
MAVEN = '/Users/linzhenyue/.m2/wrapper/dists/apache-maven-3.9.16/56ba1f9f/bin/mvn'
DOCKER = '/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
DOCKER_HOST = 'unix:///Users/linzhenyue/.docker/run/docker.sock'
AUTH_FLAGS = ('originalInternalPasswordCallsApproved',
              'originalMockSessionAndTenantContextFixturesApproved',
              'originalFixtureAccountCreationApproved')
ENV = {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'DOCKER_HOST': DOCKER_HOST, 'LC_ALL': 'C'}
SETTINGS = '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><interactiveMode>false</interactiveMode><offline>true</offline></settings>\n'
COUNTS = {'suites': 8, 'tests': 34, 'failures': 0, 'errors': 0, 'skipped': 0}
PHASE = 'admission'


def require(condition, code):
    if not condition:
        raise RuntimeError(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def clean(path):
    path = pathlib.Path(path)
    require(path.is_absolute() and str(path.resolve()) == str(path)
            and not any(p.is_symlink() for p in (path, *path.parents)), 'PATH_NOT_CANONICAL')
    return path


def pin(path):
    path = clean(path)
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode), 'PIN_NOT_REGULAR')
        value = digest(stream.read())
    return {'path': str(path), 'realpath': str(path), 'sha256': value}


def read_json(path):
    return json.loads(clean(path).read_text())


def proposal():
    names = {'closure': 'inputs/CLOSURE.json', 'originalSources': 'inputs/ORIGINAL-SOURCES.json',
             'external': 'inputs/EXTERNAL.json', 'nativeTools': 'inputs/NATIVE-TOOLS.json',
             'validator': 'scripts/surefire_reports.py', 'launcher': 'scripts/java106-recovery.py',
             'publicProjection': 'scripts/public_projection.py',
             'nativeTakeover': 'scripts/native_takeover.py', 'relay': 'scripts/docker_exec_relay.py'}
    return {'task': 'A119_JAVA', 'ordinal': 106, 'runId': RUN_ID, 'ownerRunId': OWNER_RUN_ID, 'owned': str(OWNED),
            'claimDirectory': str(OWNED) + '-approval', 'ports': PORTS,
            'executionMode': EXECUTION_MODE, 'operator': 'codex', 'humanReadyClaim': False,
            'publicOutput': str(PUBLIC), 'approved': False,
            'inputs': {key: pin(ROOT / name) for key, name in names.items()},
            'suites': 8, 'methods': 34,
            'budget': {'reusedPgContainers': 1, 'reusedRedisContainers': 1, 'reusedInternalNetworks': 1, 'reusedVolumes': 2,
                       'newContainers': 0, 'newNetworks': 0, 'newVolumes': 0, 'newDatabaseCredentials': 0,
                       'relayListeners': 2, 'relayMaximumConcurrentConnections': 128,
                       'relayMaximumCumulativeConnections': 4096, 'relayMaximumBytesPerConnection': 134217728,
                       'relayMaximumTotalBytes': 1073741824, 'relayIdleSeconds': 1800, 'relayExecWallSeconds': 1800,
                       'mavenProcesses': 1, 'surefireForks': 1, 'databaseCount': 1,
                       'database': 'a119_owned', 'bootstrapDatabaseRole': 'isolatedrole (existing isolated owner role; no privileges changed)',
                       'seedUsers': 3, 'originalFixtureUserAllocationsMaximum': 34,
                       'maximumUsersIncludingFailureResidue': 37, 'mavenWallSeconds': 1800,
                       'browser': 0, 'originalTestHttpAndSessionCalls': 'unchanged34only',
                       'fullRegressionRuns': 0, 'commits': 0, 'automaticReruns': 0},
            'internalAuthenticationBoundary': 'Original unchanged 8 classes / 34 methods: original fixture passwords passed to CurrentSessionService.login; original MockHttpServletRequest SESSION_USERNAME and TenantContext concurrency fixtures. Codex executes the separately approved original fixtures without claiming human or browser authentication.',
            **{key: False for key in AUTH_FLAGS}, 'formalWrites': False, 'retainedOwnerRunId': OWNER_RUN_ID,
            'oldFailureReceipt': pin(pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-java-20261019-0158/A119-JAVA-ROOT-FAILURE.json')),
            'oldSourceFreeze': pin(pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-java-20261019-0158/SOURCE-FREEZE.json'))}


def write_new(path, value):
    path = clean(path)
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
        stream.flush()
        os.fsync(stream.fileno())


def mkdir(path):
    clean(path)
    os.mkdir(path, 0o700)
    require(stat.S_IMODE(path.stat().st_mode) == 0o700, 'DIRECTORY_MODE')


def verify_source_inputs(p, closure, source):
    require(p == proposal(), 'EXACT_PROPOSAL_REQUIRED')
    require(read_json(ROOT / 'inputs/CLOSURE.json') == closure
            and read_json(ROOT / 'inputs/ORIGINAL-SOURCES.json') == source, 'INPUT_MANIFEST_DRIFT')
    require(all(pin(row['path'])['sha256'] == row['sha256'] for row in p['inputs'].values()), 'SOURCE_TOOL_DRIFT')
    native = read_json(ROOT / 'inputs/NATIVE-TOOLS.json')
    for row in closure['backend'] + closure['repository'] + closure['toolFiles'] + [closure['runtimeTemplate']] + native['files'] + source['files']:
        require(pin(row['path'])['sha256'] == row['sha256'], 'INPUT_PIN_DRIFT')
    require(str(pathlib.Path(sys.executable).resolve()) == native['pythonExecutable'], 'PINNED_PYTHON_REQUIRED')
    require(len(source['methods']) == 8 and sum(map(len, source['methods'].values())) == 34, 'ORIGINAL_34_MANIFEST')


def admit(proposal_file, approval_file):
    p, approval = map(read_json, (proposal_file, approval_file))
    require(p == proposal(), 'EXACT_PROPOSAL_REQUIRED')
    require(approval.get('status') == 'APPROVED' and approval.get('task') == 'A119_JAVA'
            and approval.get('runId') == RUN_ID and re.fullmatch(r'[A-Za-z0-9_-]{1,100}', approval.get('approvalId', '')),
            'APPROVAL_REQUIRED')
    require(approval.get('proposalSha256') == pin(proposal_file)['sha256'] and approval.get('budget') == p['budget']
            and approval.get('oneRun') is True and approval.get('formalWrites') is False, 'EXACT_APPROVAL_SCOPE')
    require(all(approval.get(key) is True for key in AUTH_FLAGS), 'ORIGINAL_AUTH_AND_FIXTURE_EXCEPTIONS_REQUIRED')
    require(approval.get('executionMode') == EXECUTION_MODE and approval.get('operator') == 'codex'
            and approval.get('humanReadyClaim') is False and approval.get('ownerRunId') == OWNER_RUN_ID
            and approval.get('retainedSubstrateReuseApproved') is True, 'CODEX_EXECUTION_DECLARATION_REQUIRED')
    closure, source, external = [read_json(ROOT / ('inputs/' + name + '.json'))
                                for name in ('CLOSURE', 'ORIGINAL-SOURCES', 'EXTERNAL')]
    verify_source_inputs(p, closure, source)
    require(external['docker']['socket'] == DOCKER_HOST, 'EXACT_DOCKER_HOST')
    require(not OWNED.exists() and not pathlib.Path(str(OWNED) + '-approval').exists(), 'ONE_USE_OR_PRIVATE_PATH_EXISTS')
    return p, approval, closure, source, external


def copy_pinned(rows, base, destination):
    copied = {}
    for row in rows:
        target = clean(destination / pathlib.Path(row['path']).relative_to(base))
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with clean(row['path']).open('rb') as src, os.fdopen(fd, 'wb') as dst:
            shutil.copyfileobj(src, dst)
        require(pin(target)['sha256'] == row['sha256'], 'COPY_PIN_DRIFT')
        require(str(target) not in copied, 'DUPLICATE_PRIVATE_INPUT')
        copied[str(target)] = file_identity(target)
    return copied


def exact_private_tree(directory, expected_files):
    found = set()
    for current, directories, files in os.walk(clean(directory), followlinks=False):
        for name in directories:
            path = clean(pathlib.Path(current) / name)
            info = path.stat()
            require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
                    and stat.S_IMODE(info.st_mode) == 0o700, 'PRIVATE_DIRECTORY_OWNER_MODE')
        for name in files:
            path = clean(pathlib.Path(current) / name)
            require(stat.S_ISREG(path.stat().st_mode), 'PRIVATE_INPUT_NOT_REGULAR')
            found.add(str(path))
    require(found == expected_files, 'PRIVATE_INPUT_TREE_DRIFT')


def verify_launch_inputs(p, closure, source, private_inputs):
    verify_source_inputs(p, closure, source)
    expected = {}
    for key in ('backend', 'repository'):
        base, destination = pathlib.Path(closure[key + 'Root']), OWNED / key
        paths = {str(clean(destination / pathlib.Path(row['path']).relative_to(base))): row['sha256']
                 for row in closure[key]}
        require(len(paths) == len(closure[key]), 'DUPLICATE_PRIVATE_INPUT')
        exact_private_tree(destination, set(paths))
        expected.update(paths)
    mvn = clean(OWNED / 'backend/.mvn')
    require({p.name for p in mvn.iterdir()} == {'wrapper'}
            and {p.name for p in (mvn / 'wrapper').iterdir()} == {'maven-wrapper.properties'}
            and not (OWNED / 'backend/target').exists(), 'WRAPPER_ONLY_FRESH_BUILD_REQUIRED')
    expected[str(OWNED / 'settings.xml')] = digest(SETTINGS.encode())
    expected[str(OWNED / 'a119-runtime.properties')] = closure['runtimeTemplate']['sha256']
    require(set(private_inputs) == set(expected), 'EXACT_PRIVATE_INPUT_IDENTITIES_REQUIRED')
    for path, expected_sha in expected.items():
        identity = file_identity(path)
        require(identity == private_inputs[path] and identity['sha256'] == expected_sha, 'PRIVATE_LAUNCH_INPUT_DRIFT')


def command(args, **kwargs):
    return subprocess.run(args, env=ENV, capture_output=True, text=True, timeout=60, **kwargs)


def resource_identity(kind, obj):
    if kind == 'container':
        return {'id': obj['Id'], 'name': obj['Name'], 'created': obj['Created'], 'image': obj['Image'],
                'labels': obj['Config']['Labels'], 'mounts': obj['Mounts'], 'networkMode': obj['HostConfig']['NetworkMode'],
                'ports': obj['HostConfig']['PortBindings'], 'startedAt': obj['State']['StartedAt'],
                'running': obj['State']['Running'],
                'networks': {n: v['NetworkID'] for n, v in obj['NetworkSettings']['Networks'].items()}}
    proof = {'id': obj.get('Id', obj['Name']), 'name': obj['Name'],
             'created': obj.get('Created', obj.get('CreatedAt')), 'labels': obj['Labels'], 'driver': obj['Driver']}
    if kind == 'network':
        proof.update(internal=obj['Internal'], ipam=obj['IPAM'], options=obj['Options'])
    else:
        proof.update(mountpoint=obj['Mountpoint'], options=obj['Options'], scope=obj['Scope'])
    return proof


class Native:
    def __init__(self, external):
        self.external, self.records, self.sequence = external, [], 0
        self.baseline = None


    def raw(self, args):
        return command([DOCKER, '--host', DOCKER_HOST, '--config', str(OWNED / 'docker-config'), *args])


    def daemon(self):
        out = self.raw(['info', '--format', '{{.ID}}'])
        require(out.returncode == 0 and out.stdout.strip() == self.external['docker']['daemonId'], 'DAEMON_IDENTITY_UNKNOWN')


    def docker(self, *args, okay=True):
        self.daemon()
        out = self.raw(args)
        self.daemon()
        if okay:
            require(out.returncode == 0, 'DOCKER_OPERATION_UNKNOWN_RETAIN')
        return out


    def inspect(self, kind, key):
        rows = json.loads(self.docker(kind, 'inspect', key).stdout)
        require(isinstance(rows, list) and len(rows) == 1, 'EXACT_INSPECT_REQUIRED')
        return rows[0]


    def sets(self):
        return {key: set(self.docker(*args).stdout.split()) for key, args in (
            ('container', ('ps', '-aq', '--no-trunc')), ('volume', ('volume', 'ls', '-q')),
            ('network', ('network', 'ls', '-q', '--no-trunc')))}


    def check(self, kind, key):
        rows = [r for r in self.records if r['kind'] == kind and r['identity']['id'] == key]
        require(len(rows) == 1 and resource_identity(kind, self.inspect(kind, key)) == rows[0]['identity'], 'RESOURCE_IDENTITY_DRIFT_RETAIN')


    def owned_exec(self, cid, *args, okay=True):
        self.check('container', cid)
        # Local TCP requires the isolated container's existing secret. The
        # literal shell fragment never places its value in argv or host stdout.
        actual_args = ('sh', '-c', 'export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"', '--', *args) if args and args[0] == 'psql' else args
        result = self.docker('container', 'exec', cid, *actual_args, okay=okay)
        self.check('container', cid)
        return result


    def database_identity(self):
        result = self.owned_exec(self.pg, 'psql', '-h', '127.0.0.1', '-U', 'isolatedrole', '-d', 'a119_owned', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c',
            "SELECT json_build_object('systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'database',current_database(),'currentUser',current_user);")
        proof = json.loads(result.stdout)
        control = self.owned_exec(self.pg, 'pg_controldata', '-D', '/var/lib/postgresql/data')
        match = re.search(r'^Database system identifier:\s*(\d+)\s*$', control.stdout, re.MULTILINE)
        require(match and proof['systemIdentifier'] == match[1] and re.fullmatch(r'[0-9]+', proof['databaseOid'])
                and proof['database'] == 'a119_owned' and proof['currentUser'] == 'isolatedrole', 'DATABASE_SYSTEM_OID_OWNER_MISMATCH')
        return proof


    def takeover(self):
        from native_takeover import prepare_takeover
        return prepare_takeover(self, native_api())

    def cleanup(self):
        from native_takeover import cleanup_takeover
        return cleanup_takeover(self, native_api())



def file_identity(path):
    path = clean(path)
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600 and info.st_uid == os.getuid(), 'PRIVATE_FILE_OWNER_MODE')
    return {'dev': info.st_dev, 'ino': info.st_ino, 'uid': info.st_uid, 'mode': info.st_mode,
            'size': info.st_size, 'sha256': pin(path)['sha256']}


def child_identity(pid):
    result = command(['/bin/ps', '-p', str(pid), '-o', 'pid=,pgid=,lstart='])
    fields = result.stdout.strip().split(None, 2)
    require(result.returncode == 0 and len(fields) == 3 and fields[:2] == [str(pid), str(pid)], 'CHILD_PROCESS_IDENTITY_UNKNOWN')
    return {'pid': pid, 'pgid': pid, 'psStartedAt': fields[2]}


@contextlib.contextmanager
def cancellation():
    def cancel(number, frame):
        raise RuntimeError('CODEX_CANCELLED_SIGNAL_' + str(number))
    prior = {number: signal.signal(number, cancel) for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    try:
        yield
    finally:
        for number, handler in prior.items():
            signal.signal(number, handler)


def maven_args(methods):
    return [MAVEN, '-o', '-B', '-ntp', '-s', str(OWNED / 'settings.xml'), '-gs', str(OWNED / 'settings.xml'),
            '-Dmaven.repo.local=' + str(OWNED / 'repository'), '-Dspring.config.location=file:' + str(OWNED / 'a119-runtime.properties'),
            '-Dtest=' + ','.join(methods), '-DforkCount=1', '-DreuseForks=true',
            '-Djunit.jupiter.execution.parallel.enabled=false', '-DfailIfNoTests=true',
            '-Dsurefire.rerunFailingTestsCount=0', 'test']


def maven_environment(private):
    require(set(private) == {'JDY_DB_URL', 'JDY_DB_USERNAME', 'JDY_DB_PASSWORD',
                             'JDY_REDIS_HOST', 'JDY_REDIS_PORT'}, 'EXACT_PRIVATE_ENVIRONMENT_REQUIRED')
    require(private['JDY_DB_URL'] == 'jdbc:postgresql://127.0.0.1:' + str(PORTS['pg']) + '/a119_owned'
            and private['JDY_DB_USERNAME'] == 'isolatedrole' and private['JDY_REDIS_HOST'] == '127.0.0.1'
            and private['JDY_REDIS_PORT'] == str(PORTS['redis'])
            and isinstance(private['JDY_DB_PASSWORD'], str) and bool(private['JDY_DB_PASSWORD']), 'PRIVATE_ENVIRONMENT_SCOPE')
    return {'PATH': JAVA_HOME + '/bin:/usr/bin:/bin', 'JAVA_HOME': JAVA_HOME, 'TMPDIR': str(OWNED / 'tmp'),
            'LANG': 'en_US.UTF-8', 'LC_ALL': 'C', 'MAVEN_SKIP_RC': 'true',
            'MAVEN_BASEDIR': str(OWNED / 'backend'),
            'MAVEN_OPTS': '-Xmx512m -Duser.home=' + str(OWNED / 'java-home'), **private}


def run_maven(methods, private, wall_seconds, p, closure, source, private_inputs):
    require(methods == source['methods'] and wall_seconds == p['budget']['mavenWallSeconds'], 'EXACT_MAVEN_INVOCATION_REQUIRED')
    args = maven_args(methods)
    env = maven_environment(private)
    started = time.time_ns()
    write_new(OWNED / 'started-ns.txt', str(started))
    proc = proof = None
    failure = None
    with (OWNED / 'maven.stdout.log').open('xb') as out, (OWNED / 'maven.stderr.log').open('xb') as err:
        try:
            verify_launch_inputs(p, closure, source, private_inputs)
            proc = subprocess.Popen(args, cwd=OWNED / 'backend', env=env, stdout=out, stderr=err, start_new_session=True)
            proof = child_identity(proc.pid)
            write_new(OWNED / 'child.json', {**proof, 'startedNs': started, 'command': args, 'cwd': str(OWNED / 'backend')})
            code = proc.wait(timeout=wall_seconds)
        except BaseException as error:
            failure = error
            # Another signal cannot interrupt exact child drain. Never kill a group
            # whose still-live direct child/start identity was not proven.
            prior = {number: signal.signal(number, signal.SIG_IGN) for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
            try:
                if proc is not None and proc.poll() is None:
                    require(proof is not None and child_identity(proc.pid) == proof, 'CHILD_CANCEL_IDENTITY_UNKNOWN_RETAIN')
                    os.killpg(proc.pid, signal.SIGTERM)
                    try:
                        code = proc.wait(timeout=20)
                    except subprocess.TimeoutExpired:
                        require(proc.poll() is None and child_identity(proc.pid) == proof, 'CHILD_KILL_IDENTITY_UNKNOWN_RETAIN')
                        os.killpg(proc.pid, signal.SIGKILL)
                        code = proc.wait(timeout=20)
                elif proc is not None:
                    code = proc.returncode
                else:
                    raise RuntimeError('CHILD_NOT_STARTED_RETAIN') from None
            finally:
                for number, handler in prior.items():
                    signal.signal(number, handler)
    group = command(['/usr/bin/pgrep', '-g', str(proc.pid)])
    require(group.returncode == 1 and not group.stdout.strip(), 'CHILD_GROUP_REMAINS_RETAIN')
    writers = command(['/usr/sbin/lsof', '-nP', str(OWNED / 'maven.stdout.log'), str(OWNED / 'maven.stderr.log')])
    require(writers.returncode == 1 and not writers.stdout.strip(), 'OUTPUT_FD_REMAINS_RETAIN')
    write_new(OWNED / 'exit.json', {'exitCode': code if code >= 0 else None, 'signal': -code if code < 0 else None,
              'startedNs': started, 'endedNs': time.time_ns(), 'childWaitCompleted': True, 'processGroupEmpty': True,
              'outputDescriptorsClosed': True, 'originalBatchInvoked': True, 'all34Executed': False,
              'cancelledOrTimedOut': failure is not None})
    if failure is not None:
        raise RuntimeError('CHILD_CANCELLED_OR_TIMED_OUT_RETAIN') from None
    require(code == 0, 'ORIGINAL_METHODS_FAILED_RETAIN')
    return started


def public_directory():
    path = clean(PUBLIC)
    if not path.exists():
        mkdir(path)
    info = path.stat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700, 'PUBLIC_OUTPUT_OWNER_MODE')
    return path


def native_api():
    return SimpleNamespace(**{name: globals()[name] for name in ('OWNED', 'require', 'clean', 'write_new', 'resource_identity', 'PORTS', 'command')})


def main(proposal_file, approval_file):
    global PHASE
    os.umask(0o077)
    PHASE = 'admission'
    p, approval, closure, source, external = admit(proposal_file, approval_file)
    output = public_directory()
    require(not (output / 'result.json').exists(), 'PUBLIC_RESULT_ALREADY_EXISTS')
    PHASE = 'claim'
    claim = pathlib.Path(str(OWNED) + '-approval')
    mkdir(claim)
    write_new(claim / 'claim.json', {'status': 'CONSUMED_NO_AUTOMATIC_RETRY', 'runId': RUN_ID,
              'approvalId': approval['approvalId'], 'proposalSha256': approval['proposalSha256'],
              'operator': 'codex', 'humanReadyClaim': False})
    mkdir(OWNED)
    for name in ('backend', 'repository', 'tmp', 'java-home', 'docker-config'):
        mkdir(OWNED / name)
    with cancellation():
        PHASE = 'private_preparation'
        private_inputs = copy_pinned(closure['backend'], pathlib.Path(closure['backendRoot']), OWNED / 'backend')
        private_inputs.update(copy_pinned(closure['repository'], pathlib.Path(closure['repositoryRoot']), OWNED / 'repository'))
        write_new(OWNED / 'settings.xml', SETTINGS)
        write_new(OWNED / 'a119-runtime.properties', clean(closure['runtimeTemplate']['path']).read_text())
        for name in ('settings.xml', 'a119-runtime.properties'):
            private_inputs[str(OWNED / name)] = file_identity(OWNED / name)
        verify_launch_inputs(p, closure, source, private_inputs)
        native = Native(external)
        PHASE = 'retained_substrate_takeover'
        private = native.takeover()
        write_new(output / 'native-takeover.json', native.public_takeover)
        # Native audit reads credentials only inside this process. Public output is
        # restricted to its reviewed fixed schema; no private material is logged.
        require(all(pin(row['path'])['sha256'] == row['sha256'] for row in p['inputs'].values()), 'RELAY_INPUT_PIN_DRIFT')
        from docker_exec_relay import RelayGroup
        relay = RelayGroup(native, native.relay_targets, OWNED)
        relay_receipt = None
        try:
            PHASE = 'relay_preflight'
            relay.start()
            probe_receipt = relay.probe()
            write_new(output / 'relay-probe.json', probe_receipt)
            relay.assert_healthy()
            PHASE = 'maven_execution'
            started = run_maven(source['methods'], private, p['budget']['mavenWallSeconds'], p, closure, source, private_inputs)
        finally:
            # Every known ExecID must close even after a failed Maven batch. Any
            # uncertainty propagates and the outer handler retains the substrate.
            try:
                relay_receipt = relay.close()
            finally:
                safe_outcome = relay.close_outcome()
                write_new(output / 'relay-close.json', safe_outcome)
        require(relay_receipt is not None and relay_receipt.get('closed') is True
                and relay_receipt.get('unknown') is False, 'RELAY_CLOSURE_REQUIRED_RETAIN')
        relay.assert_healthy()
        PHASE = 'strict_report_validation'
        # This helper calls the unchanged strict validator and exposes no XML
        # properties, system output, failure text, or private configuration.
        require(all(pin(row['path'])['sha256'] == row['sha256'] for row in p['inputs'].values()), 'VALIDATION_INPUT_PIN_DRIFT')
        sys.dont_write_bytecode = True
        from public_projection import validated_projection
        reports = OWNED / 'backend/target/surefire-reports'
        projection = validated_projection(reports, started, ROOT / 'inputs/ORIGINAL-SOURCES.json', RUN_ID, approval['proposalSha256'])
        require(projection['counts'] == COUNTS, 'ORIGINAL_34_REPORT_VALIDATION_FAILED_RETAIN')
        write_new(OWNED / 'validation.json', projection)
        exit_receipt = read_json(OWNED / 'exit.json')
        require(exit_receipt['exitCode'] == 0 and exit_receipt['signal'] is None
                and all(exit_receipt[k] is True for k in ('childWaitCompleted', 'processGroupEmpty', 'outputDescriptorsClosed', 'originalBatchInvoked'))
                and exit_receipt['cancelledOrTimedOut'] is False, 'CLOSED_PROCESS_GROUP_REQUIRED')
        PHASE = 'native_cleanup'
        native.cleanup_authorized = True
        native.relay_closed = True
        cleanup_receipt = native.cleanup()
        require(cleanup_receipt.get('exactOwnerVerified') is True
                and cleanup_receipt.get('resourcesRemaining') == 0
                and cleanup_receipt.get('privateCredentialsRemoved') is True
                and cleanup_receipt.get('preexistingResourcesPreserved') is True
                and cleanup_receipt.get('portsClosed') is True, 'EXACT_CLEANUP_RECEIPT_REQUIRED')
        write_new(OWNED / 'cleanup.json', cleanup_receipt)
        write_new(output / 'native-cleanup.json', cleanup_receipt)
        PHASE = 'public_result'
        result = {'status': 'ORIGINAL_34_EXECUTED_REPORTS_VALIDATED', 'task': 'A119_JAVA', 'ordinal': 106,
                  'runId': RUN_ID, 'ownerRunId': OWNER_RUN_ID, 'executionMode': EXECUTION_MODE, 'operator': 'codex', 'humanReadyClaim': False,
                  'nativeTakeover': native.public_takeover, 'relayProbe': probe_receipt, 'relayClose': relay_receipt,
                  'proposalSha256': approval['proposalSha256'], 'sourcePins': p['inputs'], 'projection': projection,
                  'closedProcessGroup': {k: exit_receipt[k] for k in ('exitCode', 'signal', 'startedNs', 'endedNs',
                    'childWaitCompleted', 'processGroupEmpty', 'outputDescriptorsClosed', 'originalBatchInvoked', 'cancelledOrTimedOut')},
                  'cleanup': cleanup_receipt, 'privateArtifacts': {'directory': str(OWNED),
                    'retained': ['current-surefire-xml', 'current-maven-logs', 'takeover-journal', 'old-failed-private-artifacts'], 'rawContentExported': False,
                    'oldDirectory': '/private/tmp/a119-agent.' + OWNER_RUN_ID, 'allPrivateSecretsErased': False},
                  'receiptPins': [pin(OWNED / name) for name in ('exit.json', 'cleanup.json', 'validation.json')],
                  'originalSuites': 8, 'originalMethods': 34, 'originalWholeAccepted': False, 'rootAcceptanceReceiptRequired': True}
        write_new(OWNED / 'result-manifest.json', result)
        write_new(output / 'result.json', result)
    print(json.dumps({'status': 'ORIGINAL_34_EXECUTED_REPORTS_VALIDATED', 'resultDirectory': str(output), 'rootAcceptanceReceiptRequired': True}))


def cli(argv):
    if argv == ['--proposal']:
        print(json.dumps(proposal(), ensure_ascii=False, indent=2))
        return 0
    if len(argv) != 3 or argv[0] != '--execute-approved-once':
        print('Use --proposal or --execute-approved-once proposal.json approval.json', file=sys.stderr)
        return 2
    try:
        main(*argv[1:])
        return 0
    except BaseException:
        # Never put raw exception/command/stdout/secret values into a public error.
        failure = {'status': 'REFUSED_OR_RETAINED', 'runId': RUN_ID, 'phase': PHASE,
                   'code': 'JAVA106_PHASE_FAILED_RETAIN', 'automaticRerun': False,
                   'retained': {'oneUseClaimPresent': pathlib.Path(str(OWNED) + '-approval').exists(),
                                'privateRunPresent': OWNED.exists()},
                   'nativeCleanup': 'not_inferred_from_failure', 'originalWholeAccepted': False}
        try:
            write_new(public_directory() / ('failure-' + str(time.time_ns()) + '-' + str(os.getpid()) + '.json'), failure)
        except BaseException:
            pass
        print(json.dumps(failure), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(cli(sys.argv[1:]))

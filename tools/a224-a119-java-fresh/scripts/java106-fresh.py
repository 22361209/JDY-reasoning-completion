"""One approved fresh ordinary-bridge execution of the unchanged A119 Java batch.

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
RUN_ID = '1e70b110ef0647d08584a0a24a46facd'
OWNER_RUN_ID = RUN_ID
OWNED = pathlib.Path('/private/tmp/a119-fresh.' + RUN_ID)
OUTPUT = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221')
PUBLIC = OUTPUT / 'actual'
EXECUTION_MODE = 'ACTUAL_CODEX_ORIGINAL_JAVA_FRESH_ORDINARY_BRIDGE'
PORTS = {'pg': 54273, 'redis': 63273}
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
CANCELLED = False
ACTIVE_NATIVE = None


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
             'validator': 'scripts/surefire_reports.py', 'launcher': 'scripts/java106-fresh.py',
             'publicProjection': 'scripts/public_projection.py', 'nativeFresh': 'scripts/fresh_native.py',
             'jdbcProof': 'scripts/jdbc_proof.py', 'jdbcManifest': 'jdbc/MANIFEST.json',
             'baseline': 'inputs/BASELINE.json', 'errorCodes': 'inputs/ERROR-CODES.json', 'bootstrap': 'bootstrap.py', 'outer': 'launch.py'}
    inputs = {key: pin(ROOT / name) for key, name in names.items()}
    jdbc_manifest = read_json(ROOT / 'jdbc/MANIFEST.json')
    require(not (set(inputs) & set(jdbc_manifest['pins'])), 'JDBC_PIN_KEY_COLLISION')
    inputs.update(jdbc_manifest['pins'])
    return {'task': 'A119_JAVA', 'ordinal': 106, 'runId': RUN_ID, 'ownerRunId': RUN_ID, 'owned': str(OWNED),
            'claimDirectory': str(OWNED) + '-approval', 'ports': PORTS,
            'executionMode': EXECUTION_MODE, 'operator': 'codex', 'humanReadyClaim': False,
            'publicOutput': str(PUBLIC), 'approved': False,
            'inputs': inputs,
            'jdbcProofManifest': pin(ROOT / 'jdbc/MANIFEST.json'),
            'sourceFreeze': pin(OUTPUT / 'SOURCE-FREEZE.json'),
            'readOnlyPreflight': pin(OUTPUT / 'evidence/READONLY-PREFLIGHT.json'),
            'authorization': pin(OUTPUT / 'CONTINUATION-AUTHORIZATION.json'),
            'suites': 8, 'methods': 34,
            'budget': {'newPgContainers': 1, 'newRedisContainers': 1, 'newBridgeNetworks': 1, 'newVolumes': 2,
                       'newDatabaseCredentials': 1, 'privateCredentialFiles': 3,
                       'jdbcProofJvm': 1, 'jdbcCorrectConnections': 1, 'jdbcWrongPasswordConnections': 1,
                       'hostRedisPingSockets': 1, 'hostProbeWallSeconds': 60,
                       'mavenProcesses': 1, 'surefireForks': 1, 'databaseCount': 1,
                       'database': 'a119_owned', 'bootstrapDatabaseRole': 'isolatedrole (new isolated instance only)',
                       'seedUsers': 3, 'originalFixtureUserAllocationsMaximum': 34,
                       'maximumUsersIncludingFailureResidue': 37, 'mavenWallSeconds': 1800,
                       'browser': 0, 'originalTestHttpAndSessionCalls': 'unchanged34only',
                       'fullRegressionRuns': 0, 'automaticReruns': 0},
            'internalAuthenticationBoundary': 'Original unchanged 8 classes / 34 methods with the original three explicit authentication and fixture exceptions. Codex execution does not claim browser or human authentication.',
            **{key: False for key in AUTH_FLAGS}, 'formalWrites': False,
            'oldFailureResourcesPreserved': True, 'retainedSubstrateReuse': False}



def write_new(path, value):
    path = clean(path)
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        stream.write(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n')
        stream.flush()
        os.fsync(stream.fileno())
    parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(parent_fd)
    finally:
        os.close(parent_fd)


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
            and approval.get('humanReadyClaim') is False and approval.get('ownerRunId') == RUN_ID
            and approval.get('freshOrdinaryBridgeApproved') is True
            and approval.get('oldFailureResourcesPreserved') is True
            and approval.get('retainedSubstrateReuseApproved') is False, 'CODEX_EXECUTION_DECLARATION_REQUIRED')
    closure, source, external = [read_json(ROOT / ('inputs/' + name + '.json'))
                                for name in ('CLOSURE', 'ORIGINAL-SOURCES', 'EXTERNAL')]
    verify_source_inputs(p, closure, source)
    require(external['docker']['socket'] == DOCKER_HOST, 'EXACT_DOCKER_HOST')
    preflight = read_json(OUTPUT / 'evidence/READONLY-PREFLIGHT.json')
    require(preflight['runId'] == RUN_ID and preflight['status'] == 'READY'
            and preflight['oldResourcesPreserved'] is True and preflight['originalWritten'] is False, 'READONLY_PREFLIGHT_REQUIRED')
    require(not os.path.lexists(OWNED) and not os.path.lexists(str(OWNED) + '-approval'), 'ONE_USE_OR_PRIVATE_PATH_EXISTS')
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
    timeout = kwargs.pop('timeout', 60)
    require(type(timeout) in (int, float) and 0 < timeout <= 60, 'COMMAND_TIMEOUT_RANGE')
    return subprocess.run(args, env=ENV, capture_output=True, text=True, timeout=timeout, **kwargs)









def file_identity(path):
    path = clean(path)
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600 and info.st_uid == os.getuid(), 'PRIVATE_FILE_OWNER_MODE')
    return {'dev': info.st_dev, 'ino': info.st_ino, 'uid': info.st_uid, 'mode': info.st_mode,
            'size': info.st_size, 'sha256': pin(path)['sha256']}


def child_identity(pid, timeout=60):
    result = command(['/bin/ps', '-p', str(pid), '-o', 'pid=,pgid=,lstart='], timeout=timeout)
    fields = result.stdout.strip().split(None, 2)
    require(result.returncode == 0 and len(fields) == 3 and fields[:2] == [str(pid), str(pid)], 'CHILD_PROCESS_IDENTITY_UNKNOWN')
    return {'pid': pid, 'pgid': pid, 'psStartedAt': fields[2]}


@contextlib.contextmanager
def cancellation():
    def cancel(number, frame):
        global CANCELLED
        CANCELLED = True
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
            from jdbc_proof import verify_probe_inputs
            verify_probe_inputs(native_api(), p)
            require(ACTIVE_NATIVE is not None, 'ACTIVE_NATIVE_REQUIRED')
            ACTIVE_NATIVE.assert_healthy()
            assert_active()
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
    names = ('ROOT', 'OWNED', 'RUN_ID', 'PORTS', 'DOCKER', 'DOCKER_HOST', 'ENV', 'JAVA_HOME',
             'require', 'clean', 'write_new', 'digest', 'file_identity', 'child_identity',
             'command', 'read_json', 'pin', 'assert_active')
    return SimpleNamespace(**{name: globals()[name] for name in names},
                           expected_inventory=read_json(ROOT / 'inputs/BASELINE.json')['expected_inventory'])


def assert_active():
    require(not CANCELLED, 'CODEX_CANCELLED_RETAIN')


def validate_probe_receipt(receipt, native, p):
    expected = {'status','runId','positiveConnections','negativeConnections','negativeSqlstate','redisPing',
                'helperChildClosed','processGroupEmpty','outputDescriptorsClosed','unknown','databaseIdentity','inputPins','elapsedSeconds'}
    expected_pins = read_json(ROOT / 'jdbc/MANIFEST.json')['pins']
    pin_keys = {'source','helper','class','java','javac','jvm','javaLibrary','modules','pgjdbc'}
    require(type(expected_pins) is dict and set(expected_pins) == pin_keys
            and all(type(row) is dict and set(row) == {'path','realpath','sha256'} for row in expected_pins.values())
            and all(p['inputs'].get(k) == v for k,v in expected_pins.items()), 'EXACT_JDBC_MANIFEST_PINS_REQUIRED')
    require(type(receipt) is dict and set(receipt) == expected
            and receipt.get('inputPins') == expected_pins
            and type(receipt.get('positiveConnections')) is int and type(receipt.get('negativeConnections')) is int
            and type(receipt.get('elapsedSeconds')) in (int,float) and 0 <= receipt['elapsedSeconds'] <= 60
            and receipt.get('status') == 'VERIFIED'
            and receipt.get('runId') == RUN_ID and receipt.get('positiveConnections') == 1
            and receipt.get('negativeConnections') == 1 and receipt.get('negativeSqlstate') == '28P01'
            and receipt.get('redisPing') == 'PONG' and receipt.get('unknown') is False
            and all(receipt.get(key) is True for key in ('helperChildClosed', 'processGroupEmpty', 'outputDescriptorsClosed'))
            and receipt.get('databaseIdentity') == native.database_proof, 'JDBC_PROBE_COMPLETE_CLOSED_REQUIRED')



def main(proposal_file, approval_file):
    global PHASE, ACTIVE_NATIVE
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
        api = native_api()
        from fresh_native import Native
        from jdbc_proof import run_probe, verify_probe_inputs
        verify_probe_inputs(api, p)
        native = Native(external, api)
        ACTIVE_NATIVE = native
        PHASE = 'fresh_ordinary_bridge_provision'
        private = native.provision()
        write_new(output / 'native-provision.json', native.public_provision)
        PHASE = 'host_jdbc_authentication_proof'
        probe_receipt = run_probe(native, private, api, p)
        validate_probe_receipt(probe_receipt, native, p)
        write_new(output / 'jdbc-proof.json', probe_receipt)
        assert_active()
        verify_launch_inputs(p, closure, source, private_inputs)
        verify_probe_inputs(api, p)
        native.assert_healthy()
        PHASE = 'maven_execution'
        started = run_maven(source['methods'], private, p['budget']['mavenWallSeconds'], p, closure, source, private_inputs)
        PHASE = 'strict_report_validation'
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
        assert_active()
        native.assert_healthy()
        PHASE = 'predelete_proof'
        proof = {'runId': RUN_ID, 'proposalSha256': approval['proposalSha256'],
                 'projection': projection, 'jdbcProof': probe_receipt, 'closedProcessGroup': exit_receipt,
                 'nativeProvision': native.public_provision, 'originalWholeAccepted': False}
        write_new(output / 'predelete-proof.json', proof)
        assert_active()
        native.cleanup_authorized = True
        native.probe_closed = True
        native.maven_closed = True
        PHASE = 'native_cleanup'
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
                  'runId': RUN_ID, 'ownerRunId': RUN_ID, 'executionMode': EXECUTION_MODE, 'operator': 'codex', 'humanReadyClaim': False,
                  'nativeProvision': native.public_provision, 'jdbcProof': probe_receipt,
                  'proposalSha256': approval['proposalSha256'], 'sourcePins': p['inputs'], 'projection': projection,
                  'closedProcessGroup': exit_receipt, 'cleanup': cleanup_receipt,
                  'privateArtifacts': {'directory': str(OWNED), 'retained': ['current-surefire-xml','current-maven-logs','native-journal'],
                    'rawContentExported': False, 'oldFailedResourcesUntouched': True, 'allPrivateSecretsErased': False},
                  'receiptPins': [pin(OWNED / name) for name in ('exit.json','cleanup.json','validation.json')],
                  'originalSuites': 8, 'originalMethods': 34, 'originalWholeAccepted': False, 'rootAcceptanceReceiptRequired': True}
        write_new(OWNED / 'result-manifest.json', result)
        write_new(output / 'result.json', result)
        assert_active()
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
    except BaseException as error:
        # Only exact frozen literal error codes can cross this boundary.
        allowed_codes = set(read_json(ROOT / 'inputs/ERROR-CODES.json')['codes'])
        code = error.args[0] if error.args and type(error.args[0]) is str and error.args[0] in allowed_codes else 'JAVA106_PHASE_FAILED_RETAIN'
        # Never put raw exception/command/stdout/secret values into a public error.
        failure = {'status': 'REFUSED_OR_RETAINED', 'runId': RUN_ID, 'phase': PHASE,
                   'code': code, 'automaticRerun': False,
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

"""Fixed A119 host proof; no private content is returned, logged, or used in argv."""
import contextlib
import hashlib
import json
import math
import os
import pathlib
import re
import selectors
import signal
import stat
import subprocess
import threading
import time

RUN_ID = '1e70b110ef0647d08584a0a24a46facd'
ROOT = pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-fresh')
OWNED = pathlib.Path('/private/tmp/a119-fresh.' + RUN_ID)
JAVA_HOME = pathlib.Path('/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home')
JAR = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/postgresql/postgresql/42.7.11/postgresql-42.7.11.jar')
JAR_SHA = '1981b31d3993c58702783c1cddf10a34e48c1f413d70ff1cb6def0a143484647'
PIN_PATHS = {
    'source': ROOT / 'jdbc/A119JdbcProof.java',
    'helper': ROOT / 'scripts/jdbc_proof.py',
    'class': ROOT / 'jdbc/classes/A119JdbcProof.class',
    'java': JAVA_HOME / 'bin/java',
    'javac': JAVA_HOME / 'bin/javac',
    'jvm': JAVA_HOME / 'lib/server/libjvm.dylib',
    'javaLibrary': JAVA_HOME / 'lib/libjava.dylib',
    'modules': JAVA_HOME / 'lib/modules',
    'pgjdbc': JAR,
}
IDENTITY_KEYS = {'systemIdentifier', 'databaseOid', 'database', 'currentUser'}
CHILD_KEYS = {'status', 'runId', 'positiveConnections', 'negativeConnections', 'negativeSqlstate',
              'redisPing', 'redisSockets', 'identityReads', 'readOnly', 'resourcesClosed', 'databaseIdentity'}
PRIVATE_KEYS = {'JDY_DB_URL', 'JDY_DB_USERNAME', 'JDY_DB_PASSWORD', 'JDY_REDIS_HOST', 'JDY_REDIS_PORT'}


def require(condition, code):
    if not condition:
        raise RuntimeError(code)


def _json_unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'JDBC_JSON_DUPLICATE_KEY')
        result[key] = value
    return result


def _file_state(info):
    return tuple(getattr(info, key) for key in ('st_dev', 'st_ino', 'st_mode', 'st_uid', 'st_gid',
                                              'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns'))


def _stable_public(path, limit):
    """Read only the fixed public manifest, without following any path component."""
    directory = os.open('/', os.O_RDONLY | os.O_DIRECTORY)
    fd = None
    try:
        for part in path.parts[1:-1]:
            next_directory = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
            os.close(directory)
            directory = next_directory
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_size <= limit, 'JDBC_PUBLIC_FILE_INVALID')
        data = os.read(fd, limit + 1)
        require(len(data) == before.st_size and _file_state(before) == _file_state(os.fstat(fd)), 'JDBC_PUBLIC_FILE_DRIFT')
        after = os.stat(path.name, dir_fd=directory, follow_symlinks=False)
        require(_file_state(before) == _file_state(after), 'JDBC_PUBLIC_PATH_DRIFT')
        return data
    finally:
        if fd is not None:
            os.close(fd)
        os.close(directory)


def _valid_pin(value, path):
    return (type(value) is dict and set(value) == {'path', 'realpath', 'sha256'}
            and value['path'] == value['realpath'] == str(path)
            and type(value['sha256']) is str and re.fullmatch('[0-9a-f]{64}', value['sha256']) is not None)


def verify_probe_inputs(api, p):
    """Public-only verification, also called by the launcher at the last Maven dispatch."""
    require(pathlib.Path(api.ROOT) == ROOT and pathlib.Path(api.OWNED) == OWNED
            and api.RUN_ID == RUN_ID and api.PORTS == {'pg': 54273, 'redis': 63273}
            and pathlib.Path(api.JAVA_HOME) == JAVA_HOME, 'JDBC_FIXED_SCOPE_REQUIRED')
    require(type(p) is dict and type(p.get('inputs')) is dict, 'JDBC_PROPOSAL_INPUTS_REQUIRED')
    path = ROOT / 'jdbc/MANIFEST.json'
    expected_manifest = p.get('jdbcProofManifest')
    require(_valid_pin(expected_manifest, path) and p['inputs'].get('jdbcManifest') == expected_manifest,
            'JDBC_MANIFEST_PIN_REQUIRED')
    data = _stable_public(path, 16384)
    require(hashlib.sha256(data).hexdigest() == expected_manifest['sha256'], 'JDBC_MANIFEST_DRIFT')
    manifest = json.loads(data.decode('ascii'), object_pairs_hook=_json_unique)
    require(type(manifest) is dict and set(manifest) == {'schemaVersion', 'runId', 'className', 'pins'}
            and type(manifest['schemaVersion']) is int and manifest['schemaVersion'] == 1
            and manifest['runId'] == RUN_ID and manifest['className'] == 'A119JdbcProof'
            and type(manifest['pins']) is dict and set(manifest['pins']) == set(PIN_PATHS), 'JDBC_MANIFEST_SCHEMA')
    pins = manifest['pins']
    classes = api.clean(ROOT / 'jdbc/classes')
    require(set(os.listdir(classes)) == {'A119JdbcProof.class'}, 'JDBC_CLASSPATH_EXTRA_FILE')
    for name, item_path in PIN_PATHS.items():
        item = pins[name]
        require(_valid_pin(item, item_path), 'JDBC_INPUT_PIN_SCHEMA')
        require(item in p['inputs'].values(), 'JDBC_INPUT_NOT_IN_PROPOSAL')
        require(api.pin(item_path) == item, 'JDBC_INPUT_DRIFT')
    require(pins['pgjdbc']['sha256'] == JAR_SHA, 'JDBC_DRIVER_PIN_REQUIRED')
    require(api.pin(path) == expected_manifest, 'JDBC_MANIFEST_FINAL_DRIFT')
    return pins


def _identity(value):
    require(type(value) is dict and set(value) == IDENTITY_KEYS and all(type(v) is str for v in value.values())
            and re.fullmatch('[1-9][0-9]{0,19}', value['systemIdentifier']) is not None
            and re.fullmatch('[1-9][0-9]{0,9}', value['databaseOid']) is not None
            and value['database'] == 'a119_owned' and value['currentUser'] == 'isolatedrole', 'JDBC_IDENTITY_REQUIRED')
    return dict(value)


def _credential(private):
    require(type(private) is dict and set(private) == PRIVATE_KEYS
            and private['JDY_DB_URL'] == 'jdbc:postgresql://127.0.0.1:54273/a119_owned'
            and private['JDY_DB_USERNAME'] == 'isolatedrole' and private['JDY_REDIS_HOST'] == '127.0.0.1'
            and private['JDY_REDIS_PORT'] == '63273' and type(private['JDY_DB_PASSWORD']) is str
            and re.fullmatch('[A-Za-z0-9_-]{43}', private['JDY_DB_PASSWORD']) is not None, 'JDBC_PRIVATE_SCOPE_REQUIRED')
    # No contents or hash of this private file may enter a public receipt.
    directory = os.open(OWNED, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fd = None
    try:
        root_info = os.fstat(directory)
        require(stat.S_IMODE(root_info.st_mode) == 0o700 and root_info.st_uid == os.getuid(), 'JDBC_PRIVATE_DIRECTORY')
        fd = os.open('database.password', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and stat.S_IMODE(before.st_mode) == 0o600
                and before.st_uid == os.getuid() and before.st_nlink == 1 and before.st_size == 44, 'JDBC_PRIVATE_FILE')
        data = os.read(fd, 45)
        require(data == (private['JDY_DB_PASSWORD'] + '\n').encode('ascii')
                and _file_state(before) == _file_state(os.fstat(fd))
                and _file_state(before) == _file_state(os.stat('database.password', dir_fd=directory, follow_symlinks=False))
                and _file_state(root_info) == _file_state(os.fstat(directory))
                and _file_state(root_info) == _file_state(os.stat(OWNED, follow_symlinks=False)), 'JDBC_PRIVATE_IDENTITY_DRIFT')
    finally:
        if fd is not None:
            os.close(fd)
        os.close(directory)
    return private['JDY_DB_PASSWORD']


def _active(api, deadline):
    api.assert_active()
    require(time.monotonic() < deadline, 'JDBC_PROBE_TIMEOUT')


def _exchange(proc, payload, api, deadline):
    """Selectors keep both output pipes bounded, including while stdin is pending."""
    output = {'out': bytearray(), 'err': bytearray()}
    offset = 0
    with selectors.DefaultSelector() as selector:
        for stream, tag, event in ((proc.stdin, 'in', selectors.EVENT_WRITE),
                                   (proc.stdout, 'out', selectors.EVENT_READ),
                                   (proc.stderr, 'err', selectors.EVENT_READ)):
            os.set_blocking(stream.fileno(), False)
            selector.register(stream, event, tag)
        while selector.get_map():
            _active(api, deadline)
            for key, _ in selector.select(min(0.05, max(0, deadline - time.monotonic()))):
                stream, tag = key.fileobj, key.data
                if tag == 'in':
                    offset += os.write(stream.fileno(), payload[offset:])
                    if offset == len(payload):
                        selector.unregister(stream)
                        stream.close()
                else:
                    chunk = os.read(stream.fileno(), 1024)
                    if not chunk:
                        selector.unregister(stream)
                    else:
                        output[tag].extend(chunk)
                        require(len(output['out']) + len(output['err']) <= 4096, 'JDBC_OUTPUT_LIMIT')
        while proc.poll() is None:
            _active(api, deadline)
            time.sleep(0.01)
    require(offset == len(payload), 'JDBC_INPUT_INCOMPLETE')
    return bytes(output['out']), bytes(output['err'])


def _same_child(api, proof, deadline):
    require(time.monotonic() < deadline, 'JDBC_CLOSE_TIMEOUT')
    require(api.child_identity(proof['pid'], timeout=min(2, deadline - time.monotonic())) == proof, 'JDBC_CHILD_IDENTITY_DRIFT')


@contextlib.contextmanager
def _defer_cleanup_signals():
    """Do not let repeated cancellation interrupt the independently required drain."""
    watched = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
    deferred = [False]
    previous = {}
    def remember(number, frame):
        deferred[0] = True
    mask = signal.pthread_sigmask(signal.SIG_BLOCK, watched)
    try:
        for number in watched:
            previous[number] = signal.signal(number, remember)
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, mask)
    try:
        yield deferred
    finally:
        mask = signal.pthread_sigmask(signal.SIG_BLOCK, watched)
        try:
            for number, handler in previous.items():
                signal.signal(number, handler)
        finally:
            signal.pthread_sigmask(signal.SIG_SETMASK, mask)


def _close_child(proc, proof, api, deadline):
    with _defer_cleanup_signals() as deferred:
        result = _drain_child(proc, proof, api, deadline)
    require(not deferred[0], 'JDBC_CANCELLED_DURING_DRAIN')
    return result


def _drain_child(proc, proof, api, deadline):
    """Cleanup is independent of cancellation; uncertain closure cannot verify the proof."""
    descriptors_closed = True
    child_closed = False
    group_empty = False
    try:
        if proc.poll() is None:
            verified = False
            if proof is not None:
                try:
                    _same_child(api, proof, deadline)
                    verified = True
                except Exception:
                    pass
            if verified:
                os.killpg(proc.pid, signal.SIGTERM)
            else:
                # Popen owns this unreaped direct child even when the external ps proof failed.
                proc.terminate()
            try:
                proc.wait(timeout=max(0.05, min(1, deadline - time.monotonic())))
            except subprocess.TimeoutExpired:
                if verified:
                    try:
                        _same_child(api, proof, deadline)
                    except Exception:
                        verified = False
                if verified:
                    os.killpg(proc.pid, signal.SIGKILL)
                else:
                    proc.kill()
                proc.wait(timeout=max(0.05, min(2, deadline - time.monotonic())))
        child_closed = proc.poll() is not None
        require(time.monotonic() < deadline, 'JDBC_CLOSE_TIMEOUT')
        found = api.command(['/usr/bin/pgrep', '-g', str(proc.pid)], timeout=min(2, deadline - time.monotonic()))
        group_empty = found.returncode == 1 and found.stdout == '' and found.stderr == ''
    finally:
        for stream in (proc.stdin, proc.stdout, proc.stderr):
            try:
                stream.close()
                descriptors_closed = descriptors_closed and stream.closed
            except Exception:
                descriptors_closed = False
    return child_closed, group_empty, descriptors_closed


def _child_receipt(stdout, stderr, code, expected):
    require(code == 0 and stderr == b'' and 0 < len(stdout) <= 4096, 'JDBC_CHILD_FAILED')
    value = json.loads(stdout.decode('ascii'), object_pairs_hook=_json_unique)
    require(type(value) is dict and set(value) == CHILD_KEYS and value['status'] == 'VERIFIED'
            and value['runId'] == RUN_ID and type(value['positiveConnections']) is int and value['positiveConnections'] == 1
            and type(value['negativeConnections']) is int and value['negativeConnections'] == 1
            and value['negativeSqlstate'] == '28P01' and value['redisPing'] == 'PONG'
            and type(value['redisSockets']) is int and value['redisSockets'] == 1
            and type(value['identityReads']) is int and value['identityReads'] == 2
            and value['readOnly'] is True and value['resourcesClosed'] is True
            and _identity(value['databaseIdentity']) == expected, 'JDBC_CHILD_RECEIPT_INVALID')


def run_probe(native, private, api, p):
    started = time.monotonic()
    deadline = started + 60
    proc = None
    proof = None
    closed = (False, False, False)
    error = None
    payload = None
    try:
        require(type(p.get('budget')) is dict and type(p['budget'].get('hostProbeWallSeconds')) is int
                and p['budget']['hostProbeWallSeconds'] == 60, 'JDBC_FIXED_BUDGET_REQUIRED')
        _active(api, deadline - 5)
        pins = verify_probe_inputs(api, p)
        expected = _identity(native.database_proof)
        native.assert_healthy(seconds=deadline - 5 - time.monotonic())
        _active(api, deadline - 5)
        require(_identity(native.database_proof) == expected, 'JDBC_NATIVE_IDENTITY_DRIFT')
        password = _credential(private)
        payload = bytearray(('A119_JDBC_PROOF_V1\n' + RUN_ID + '\n' + password + '\n'
                             + expected['systemIdentifier'] + '\n' + expected['databaseOid']
                             + '\na119_owned\nisolatedrole\n').encode('ascii'))
        del password
        require(len(payload) <= 2048, 'JDBC_STDIN_LIMIT')
        pins = verify_probe_inputs(api, p)
        _active(api, deadline - 5)
        require(threading.current_thread() is threading.main_thread(), 'JDBC_MAIN_THREAD_REQUIRED')
        args = [str(JAVA_HOME / 'bin/java'), '-Xms16m', '-Xmx64m', '-Djava.awt.headless=true',
                '-Djava.io.tmpdir=' + str(OWNED / 'tmp'), '-Duser.home=' + str(OWNED / 'java-home'),
                '-cp', str(ROOT / 'jdbc/classes') + ':' + str(JAR), 'A119JdbcProof']
        env = {'PATH': str(JAVA_HOME / 'bin') + ':/usr/bin:/bin', 'JAVA_HOME': str(JAVA_HOME),
               'LANG': 'C', 'LC_ALL': 'C', 'TMPDIR': str(OWNED / 'tmp')}
        proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                cwd=OWNED / 'tmp', env=env, start_new_session=True, close_fds=True)
        candidate = api.child_identity(proc.pid, timeout=min(2, deadline - 5 - time.monotonic()))
        require(type(candidate) is dict and set(candidate) == {'pid', 'pgid', 'psStartedAt'}
                and type(candidate['pid']) is int and candidate['pid'] == candidate['pgid'] == proc.pid
                and type(candidate['psStartedAt']) is str and 0 < len(candidate['psStartedAt']) <= 100, 'JDBC_CHILD_IDENTITY_INVALID')
        proof = candidate
        _active(api, deadline - 5)
        try:
            stdout, stderr = _exchange(proc, payload, api, deadline - 5)
        finally:
            payload[:] = b'\0' * len(payload)
        _child_receipt(stdout, stderr, proc.returncode, expected)
    except Exception:
        # The caller must never receive an arbitrary SQL, filesystem or subprocess error string.
        error = 'JDBC_PROBE_REFUSED_RETAIN'
    finally:
        if payload is not None:
            payload[:] = b'\0' * len(payload)
        if proc is not None:
            try:
                closed = _close_child(proc, proof, api, deadline)
            except Exception:
                error = 'JDBC_CLOSURE_UNKNOWN_RETAIN'
        if error is not None or closed != (True, True, True):
            native.mark_unknown('EXTERNAL_PROOF_UNKNOWN')
    try:
        require(error is None and closed == (True, True, True), error or 'JDBC_CLOSURE_UNKNOWN_RETAIN')
        _active(api, deadline)
        native.assert_healthy(seconds=deadline - time.monotonic())
        require(_identity(native.database_proof) == expected, 'JDBC_NATIVE_IDENTITY_DRIFT')
        pins = verify_probe_inputs(api, p)
        _active(api, deadline)
        elapsed = time.monotonic() - started
        require(math.isfinite(elapsed) and 0 <= elapsed < 60, 'JDBC_PROBE_TIMEOUT')
        return {'status': 'VERIFIED', 'runId': RUN_ID, 'positiveConnections': 1, 'negativeConnections': 1,
                'negativeSqlstate': '28P01', 'redisPing': 'PONG', 'helperChildClosed': True,
                'processGroupEmpty': True, 'outputDescriptorsClosed': True, 'unknown': False,
                'databaseIdentity': expected, 'inputPins': pins, 'elapsedSeconds': elapsed}
    except Exception:
        native.mark_unknown('EXTERNAL_PROOF_UNKNOWN')
        raise RuntimeError('JDBC_PROBE_REFUSED_RETAIN') from None

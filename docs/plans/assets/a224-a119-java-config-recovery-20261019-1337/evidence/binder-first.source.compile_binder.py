"""Exactly one offline javac attempt; never runs the binder main or Maven."""
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import binder_contract as contract

EVIDENCE = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337/evidence')


def write_new(path, value):
    data = value if type(value) is bytes else (json.dumps(value, sort_keys=True, indent=2) + '\n').encode()
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'wb') as handle:
            fd = None; handle.write(data); handle.flush(); os.fsync(handle.fileno())
    finally:
        if fd is not None: os.close(fd)
    parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try: os.fsync(parent)
    finally: os.close(parent)


def compile_once():
    started = time.monotonic()
    os.umask(0o077)
    write_new(EVIDENCE / 'binder-javac-attempt.json', {
        'diagnosticRunId': contract.RUN_ID, 'maximumCompilations': 1,
        'binderJvmInvocations': 0, 'mavenInvocations': 0})
    inputs = {}
    for key, path in contract.PIN_PATHS.items():
        if key.startswith('class'): continue
        value = contract.public_pin(path)
        contract.require(key not in contract.FIXED_SHA or value['sha256'] == contract.FIXED_SHA[key], 'BINDER_INPUT_DRIFT')
        inputs[key] = value
    classes = contract.BINDER / 'classes'
    classes.mkdir(mode=0o700)  # Existing output refuses the one-time compile.
    classpath = os.pathsep.join(str(contract.REPOSITORY / item[0]) for item in contract.JARS.values())
    argv = [str(contract.JAVA_HOME / 'bin/javac'), '-encoding', 'UTF-8', '-parameters', '-proc:none',
            '--release', '21', '-sourcepath', '', '-classpath', classpath, '-d', str(classes),
            str(contract.SOURCE), str(contract.BINDER / 'A119BinderProof.java')]
    # All inputs above are public source or frozen compiler/dependency artifacts.
    # This is the only process dispatch in this tool; no private payload exists.
    proc = subprocess.Popen(argv, cwd=contract.BINDER, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True,
        env={'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'JAVA_HOME': str(contract.JAVA_HOME)})
    timed_out = False
    try:
        stdout, stderr = proc.communicate(timeout=50)
    except subprocess.TimeoutExpired:
        timed_out = True
        os.killpg(proc.pid, signal.SIGTERM)
        try: stdout, stderr = proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            stdout, stderr = proc.communicate(timeout=5)
    try:
        os.killpg(proc.pid, 0); group_empty = False
    except ProcessLookupError:
        group_empty = True
    descriptors_closed = proc.stdout.closed and proc.stderr.closed
    write_new(EVIDENCE / 'binder-javac-first.stdout', stdout)
    write_new(EVIDENCE / 'binder-javac-first.stderr', stderr)
    receipt = {'diagnosticRunId': contract.RUN_ID, 'argv': argv, 'exitCode': proc.returncode,
        'timedOut': timed_out, 'childClosed': proc.poll() is not None, 'processGroupEmpty': group_empty,
        'outputDescriptorsClosed': descriptors_closed, 'elapsedSeconds': time.monotonic() - started,
        'stdoutBytes': len(stdout), 'stderrBytes': len(stderr), 'inputs': inputs,
        'javacCompilations': 1, 'binderJvmInvocations': 0, 'mavenInvocations': 0,
        'actualPrivateReads': 0, 'databaseConnections': 0, 'networkOperations': 0}
    write_new(EVIDENCE / 'binder-javac-first.result.json', receipt)
    contract.require(proc.returncode == 0 and not timed_out and group_empty and descriptors_closed
                     and len(stdout) <= 65536 and len(stderr) <= 65536, 'BINDER_COMPILATION_FAILED')
    contract.require(contract.class_inventory() == set(contract.CLASSES), 'BINDER_CLASSPATH_REFUSED')
    for key, before in inputs.items():
        contract.require(contract.public_pin(contract.PIN_PATHS[key]) == before, 'BINDER_INPUT_DRIFT')
    pins = {key: contract.public_pin(path) for key, path in contract.PIN_PATHS.items()}
    write_new(contract.MANIFEST, {'schemaVersion': 1, 'diagnosticRunId': contract.RUN_ID,
        'className': contract.CLASS_NAME, 'protocol': contract.HEADER, 'pins': pins})
    manifest_pin = contract.public_pin(contract.MANIFEST)
    contract.verify_inputs(manifest_pin)
    print(json.dumps({'status': 'COMPILED', 'manifest': manifest_pin, 'classCount': len(contract.CLASSES),
                      'inputPinCount': len(pins), 'binderJvmInvocations': 0}, sort_keys=True))


if __name__ == '__main__':
    try:
        compile_once()
    except Exception:
        print('{"status":"REFUSED","code":"BINDER_COMPILATION_OR_CLOSURE_FAILED","automaticRetry":false}')
        raise SystemExit(1) from None

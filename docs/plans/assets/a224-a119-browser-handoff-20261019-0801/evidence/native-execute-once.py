#!/usr/bin/env python3
"""Reviewed one-shot native-network observation launcher. Import has no side effects."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import signal
import socket
import stat
import subprocess
import sys
import time
from urllib.parse import urlsplit

ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
TOOL = ROOT / 'tools/a224-a119-browser-handoff'
EVIDENCE = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-browser-handoff-20261019-0801/evidence')
TASK = 'A119_BROWSER_HANDOFF_CONTRACT'
NODE = '/opt/homebrew/Cellar/node/26.5.1/bin/node'
EXTERNAL_SHA = '143720c6344aef7b5331d165299b76cf8874f4b19b90823637ab5e759fae3089'
PROXY_ORIGIN = 'http://127.0.0.1:51937'
PROBE = TOOL / 'scripts/browser-native-network-probe.mjs'
REVIEW = EVIDENCE / 'NATIVE-NETWORK-PROBE-REVIEW.json'
PREPARED = EVIDENCE / 'NATIVE-DIAGNOSTIC-PREPARED.json'
PREPARED_SHA = 'c840e42782f61fe898eb001917b1743dab77070cc7110e5f060b43aa49ed49ed'
LAUNCHER = EVIDENCE / 'native-execute-once.py'
PYTHON = Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
SOURCE_FREEZE = EVIDENCE.parent / 'SOURCE-FREEZE.json'
FORBIDDEN_PORTS = {15277, 18277, 54277, 63277, 15276, 18276, 54276, 63276}


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def stable_bytes(path, limit=64 * 1024 * 1024):
    before = os.lstat(path)
    if not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(before.st_mode) or before.st_size > limit:
        raise ValueError('INPUT_REFUSED')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        opened = os.fstat(fd)
        if (before.st_dev, before.st_ino, before.st_size) != (opened.st_dev, opened.st_ino, opened.st_size):
            raise ValueError('INPUT_REFUSED')
        with os.fdopen(os.dup(fd), 'rb') as source:
            data = source.read(limit + 1)
        after = os.fstat(fd)
        if len(data) > limit or (opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns) != (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns):
            raise ValueError('INPUT_REFUSED')
        return data
    finally:
        os.close(fd)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def new_file(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'wb')


def write_new(path, value):
    with new_file(path) as output:
        output.write((json.dumps(value, indent=2) + '\n').encode())
        output.flush()
        os.fsync(output.fileno())


def verify_pin(pin, path):
    if not isinstance(pin, dict) or set(pin) != {'path', 'sha256', 'bytes'} or pin['path'] != str(path):
        raise ValueError('PIN_REFUSED')
    content = stable_bytes(path)
    if type(pin['bytes']) is not int or len(content) != pin['bytes'] or sha(content) != pin['sha256']:
        raise ValueError('PIN_REFUSED')
    return content


def verify_inputs():
    if Path(__file__) != LAUNCHER or Path(sys.executable) != PYTHON or not (sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site):
        raise ValueError('INTERPRETER_REFUSED')
    prepared_bytes = stable_bytes(PREPARED, 65536)
    if sha(prepared_bytes) != PREPARED_SHA:
        raise ValueError('PREPARED_REFUSED')
    prepared = json.loads(prepared_bytes)
    external_path = TOOL / 'EXTERNAL-INPUTS.json'
    external_bytes = stable_bytes(external_path)
    if sha(external_bytes) != EXTERNAL_SHA:
        raise ValueError('INPUT_REFUSED')
    external = json.loads(external_bytes)
    raw_review = stable_bytes(REVIEW, 65536)
    review = json.loads(raw_review)
    if not (review.get('contractVersion') == 1 and review.get('task') == TASK and review.get('approved') is True and review.get('once') is True and review.get('syntheticOnly') is True and review.get('proxyOrigin') == PROXY_ORIGIN and review.get('preparedSha256') == PREPARED_SHA):
        raise ValueError('REVIEW_REFUSED')
    verify_pin(review['launcher'], LAUNCHER)
    verify_pin(review['python'], PYTHON)
    if external['tools']['node'] != NODE:
        raise ValueError('INPUT_REFUSED')
    expected = {
        'nativeProbe': PROBE,
        'observer': TOOL / 'scripts/native-network-observer.mjs',
        'proxyProbe': TOOL / 'scripts/browser-proxy-handoff-probe.mjs',
        'helper': TOOL / 'stage/project/scripts/helpers/a119-late-read.mjs',
        'transport': TOOL / 'stage/project/scripts/helpers/a119-late-read-transport.mjs',
        'diagnostics': TOOL / 'stage/project/scripts/helpers/a119-late-read-diagnostics.mjs',
        'frontend': TOOL / 'stage/scripts/helpers/owned-frontend.mjs',
        'gate': TOOL / 'stage/scripts/helpers/a119-late-response-gate.mjs',
        'external': external_path,
        'node': Path(NODE),
        'playwright': Path(external['playwrightModule']),
        'browser': Path(external['browserExecutable']),
        'sourceFreeze': SOURCE_FREEZE,
    }
    if set(review['pins']) != set(expected) or set(prepared['pins']) != set(expected) or review['pins'] != prepared['pins']:
        raise ValueError('REVIEW_REFUSED')
    for key, path in expected.items():
        verify_pin(review['pins'][key], path)
    freeze = json.loads(stable_bytes(SOURCE_FREEZE, 65536))
    if freeze.get('task') != TASK or freeze.get('schema') != 'A224_TOOL_OVERLAY_FREEZE_V1' or len(freeze['files']) != 21:
        raise ValueError('FREEZE_REFUSED')
    seen = set()
    for pin in freeze['files']:
        relative = pin['relative']
        if not isinstance(relative, str) or relative.startswith('/') or '..' in relative.split('/') or relative in seen or pin['path'] != str(TOOL / relative):
            raise ValueError('FREEZE_REFUSED')
        seen.add(relative)
        verify_pin({key: pin[key] for key in ('path', 'sha256', 'bytes')}, TOOL / relative)
    # Fresh names only. The durable outer claim below owns the sole dispatch;
    # the Node probe independently owns its inner claim. Neither is retried.
    for name in ('native-probe-claim.json', 'native-probe-result.json', 'native-probe-execution-claim.json', 'native-probe-execution-start.json', 'native-probe-execution.stdout.txt', 'native-probe-execution.stderr.txt', 'native-probe-execution.json'):
        if os.path.lexists(EVIDENCE / name):
            raise ValueError('ONCE_REFUSED')
    return external, sha(raw_review), review['launcher']['sha256']


def candidate_projection(review_sha):
    data = stable_bytes(EVIDENCE / 'native-probe-result.json', 262144)
    result = json.loads(data)
    if not (result.get('task') == TASK and result.get('mode') == 'SYNTHETIC_OWNED_PROXY' and result.get('candidateOnly') is True and result.get('outerClosedExitRequired') is True and result.get('nativeReviewSha256') == review_sha and result.get('scenarioResultUnmodified') is True):
        raise ValueError('RESULT_REFUSED')
    if result.get('scenario') not in ('COMPLETED', 'LATE_READ_TIMEOUT', 'INCOMPLETE'):
        raise ValueError('RESULT_REFUSED')
    keys = ('diagnosticComplete', 'nativeDiagnosticComplete', 'nativeObservationComplete', 'nativeObserverClosed', 'nativeObserverFailed', 'scenarioPassed', 'cancelled')
    if any(type(result.get(key)) is not bool for key in keys):
        raise ValueError('RESULT_REFUSED')
    observation = result.get('nativeNetworkObserver')
    if not isinstance(observation, dict) or observation.get('schemaVersion') != 'A119_NATIVE_NETWORK_OBSERVER_V1':
        raise ValueError('RESULT_REFUSED')
    projection = {key: result[key] for key in keys}
    projection.update({'candidateSha256': sha(data), 'scenario': result['scenario'], 'lateReadTimedOut': result.get('code') == 'A119_LATE_READ_TIMEOUT'})
    for group in ('page', 'context'):
        row = observation.get(group)
        if not isinstance(row, dict) or row.get('terminal') not in ('NONE', 'FAILED_ABORTED', 'FINISHED') or type(row.get('proven')) is not bool:
            raise ValueError('RESULT_REFUSED')
        projection[group] = {'terminal': row['terminal'], 'proven': row['proven']}
    row = observation.get('cdp')
    if not isinstance(row, dict) or row.get('candidateTerminal') not in ('NONE', 'FAILED_ABORTED', 'FINISHED') or type(row.get('candidateProven')) is not bool:
        raise ValueError('RESULT_REFUSED')
    projection['cdp'] = {'candidateTerminal': row['candidateTerminal'], 'candidateProven': row['candidateProven']}
    return projection, result


def owned_port_checks(result):
    # Candidate JSON is safe probe output. Only a completed start admits the two
    # exact owned listeners for a post-child connection check; no arbitrary URL.
    stages = {row['phase'] for row in result['stages']}
    network = result['network']
    if result['task'] != TASK or result['mode'] != 'SYNTHETIC_OWNED_PROXY' or not {'PROXY_READY', 'UPSTREAM_READY'} <= stages or network['proxyOrigin'] != PROXY_ORIGIN:
        return {'attempted': False, 'proxyFree': False, 'upstreamFree': False}
    upstream = urlsplit(network['upstreamOrigin'])
    port = upstream.port
    if upstream.scheme != 'http' or upstream.hostname != '127.0.0.1' or upstream.username or upstream.password or upstream.path or upstream.query or upstream.fragment or port is None or not 1024 < port <= 65535 or port in FORBIDDEN_PORTS or port == 51937 or network['upstreamOrigin'] != 'http://127.0.0.1:' + str(port):
        return {'attempted': False, 'proxyFree': False, 'upstreamFree': False}

    def refused(number):
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            probe.settimeout(1)
            return probe.connect_ex(('127.0.0.1', number)) == 61  # macOS ECONNREFUSED
        finally:
            probe.close()

    return {'attempted': True, 'proxyFree': refused(51937), 'upstreamFree': refused(port)}


def main():
    if sys.argv[1:] != ['--execute-once']:
        return 1
    child = None
    cancelled = False
    received = []
    signal_forward_failed = False

    def forward(signum, _frame):
        nonlocal cancelled, signal_forward_failed
        cancelled = True
        name = {signal.SIGINT: 'SIGINT', signal.SIGTERM: 'SIGTERM', signal.SIGHUP: 'SIGHUP'}[signum]
        if len(received) < 16:
            received.append(name)
        if child is not None and child.poll() is None:
            try:
                child.send_signal(signum)
            except ProcessLookupError:
                pass
            except BaseException:
                signal_forward_failed = True

    for value in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(value, forward)
    started, tick = stamp(), time.monotonic()
    external, review_sha, launcher_sha = verify_inputs()
    write_new(EVIDENCE / 'native-probe-execution-claim.json', {
        'contractVersion': 1, 'task': TASK, 'mode': 'NATIVE_NETWORK_OBSERVATION_ONLY',
        'createdAt': stamp(), 'reviewSha256': review_sha, 'preparedSha256': PREPARED_SHA,
        'launcherSha256': launcher_sha, 'once': True, 'automaticRetry': False,
        'cancelledBeforeLaunch': cancelled, 'receivedSignals': list(received),
    })
    command = [NODE, str(PROBE), '--execute-once']
    write_new(EVIDENCE / 'native-probe-execution-start.json', {
        'contractVersion': 1, 'task': TASK, 'startedAt': started,
        'command': command, 'reviewSha256': review_sha, 'preparedSha256': PREPARED_SHA, 'launcherSha256': launcher_sha, 'cancelledBeforeLaunch': cancelled,
        'cleanEnvironment': True, 'maximumChildren': 1, 'automaticRetry': False,
    })
    code = None
    child_wait_completed = False
    outer_timeout = False
    forced_termination = False
    stdio_closed = False
    failed = False
    stdout_bytes = stderr_bytes = 0
    # Always close both parent files before the terminal execution receipt.
    try:
        with new_file(EVIDENCE / 'native-probe-execution.stdout.txt') as stdout, new_file(EVIDENCE / 'native-probe-execution.stderr.txt') as stderr:
            if not cancelled:
                child = subprocess.Popen(command, cwd=str(ROOT), stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                    env={'PATH': external['toolPath'], 'HOME': '/Users/linzhenyue', 'LANG': 'C.UTF-8', 'TMPDIR': '/private/tmp'},
                    start_new_session=True)
                # A signal arriving within Popen is retained and forwarded once
                # the exact direct child handle exists. No process search/kill.
                if cancelled and child.poll() is None:
                    child.send_signal(signal.SIGTERM)
                try:
                    code = child.wait(timeout=90)
                except subprocess.TimeoutExpired:
                    outer_timeout = True
                    child.send_signal(signal.SIGTERM)
                    try:
                        code = child.wait(timeout=60)
                    except subprocess.TimeoutExpired:
                        forced_termination = True
                        child.kill()
                        code = child.wait(timeout=30)
                child_wait_completed = child.poll() is not None
            stdout.flush(); stderr.flush()
            os.fsync(stdout.fileno()); os.fsync(stderr.fileno())
            stdout_bytes, stderr_bytes = stdout.tell(), stderr.tell()
        stdio_closed = True
    except BaseException:
        failed = True
        # No retry. An unexpected parent failure still terminates only its
        # exact live direct child and waits before publishing a failed receipt.
        if child is not None and child.poll() is None:
            forced_termination = True
            try:
                child.send_signal(signal.SIGTERM)
                code = child.wait(timeout=30)
            except BaseException:
                try:
                    child.kill(); code = child.wait(timeout=30)
                except BaseException:
                    pass
        child_wait_completed = child is not None and child.poll() is not None
        stdio_closed = ('stdout' not in locals() or stdout.closed) and ('stderr' not in locals() or stderr.closed)
    ports = {'attempted': False, 'proxyFree': False, 'upstreamFree': False}
    candidate = None
    if child_wait_completed:
        try:
            candidate, result = candidate_projection(review_sha)
            ports = owned_port_checks(result)
        except BaseException:
            failed = True
    receipt = {
        'contractVersion': 1, 'task': TASK, 'startedAt': started, 'endedAt': stamp(),
        'elapsedSeconds': round(time.monotonic() - tick, 6), 'reviewSha256': review_sha,
        'preparedSha256': PREPARED_SHA, 'launcherSha256': launcher_sha,
        'originalFrozenFilesVerified': 21, 'preparedPinsVerified': 13, 'candidateProjection': candidate,
        'command': command, 'childPid': None if child is None else child.pid,
        'childExitCode': code, 'childWaitCompleted': child_wait_completed,
        'parentStdioClosed': stdio_closed, 'stdoutBytes': stdout_bytes, 'stderrBytes': stderr_bytes,
        'cancelled': cancelled, 'receivedSignals': received, 'signalForwardFailed': signal_forward_failed,
        'outerTimeout': outer_timeout, 'forcedTermination': forced_termination,
        'launcherFailed': failed, 'automaticRetry': False, 'portChecks': ports,
        'candidateRequiresClosedExitZero': True,
        'executionClosedExitZero': child_wait_completed and stdio_closed and code == 0 and not cancelled and not signal_forward_failed and not outer_timeout and not forced_termination and not failed and all(ports.values()) and candidate is not None and candidate['nativeDiagnosticComplete'] and not candidate['cancelled'],
        'businessAcceptance': False,
    }
    write_new(EVIDENCE / 'native-probe-execution.json', receipt)
    # A late signal during receipt fsync still refuses this launcher exit; the
    # existing file remains a candidate and must be paired with outer exit 0.
    if cancelled or signal_forward_failed:
        receipt['cancelled'] = cancelled
        receipt['executionClosedExitZero'] = False
    print(json.dumps({key: receipt[key] for key in ['task', 'childExitCode', 'childWaitCompleted', 'parentStdioClosed', 'cancelled', 'outerTimeout', 'forcedTermination', 'executionClosedExitZero']}))
    return 0 if receipt['executionClosedExitZero'] else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except BaseException as error:
        if isinstance(error, SystemExit):
            raise
        print(json.dumps({'task': TASK, 'executionClosedExitZero': False, 'code': 'NATIVE_LAUNCHER_REFUSED'}))
        sys.exit(1)

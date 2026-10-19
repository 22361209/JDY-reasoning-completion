#!/usr/bin/env python3
"""Reviewed one-shot synthetic probe launcher. Import has no side effects."""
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
PROBE = TOOL / 'scripts/browser-proxy-handoff-probe.mjs'
REVIEW = EVIDENCE / 'PROXY-HANDOFF-PROBE-REVIEW.json'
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


def verify_inputs():
    external_path = TOOL / 'EXTERNAL-INPUTS.json'
    external_bytes = stable_bytes(external_path)
    if sha(external_bytes) != EXTERNAL_SHA:
        raise ValueError('INPUT_REFUSED')
    external = json.loads(external_bytes)
    raw_review = stable_bytes(REVIEW, 65536)
    review = json.loads(raw_review)
    if not (review.get('contractVersion') == 1 and review.get('task') == TASK and review.get('approved') is True and review.get('once') is True and review.get('syntheticOnly') is True and review.get('proxyOrigin') == PROXY_ORIGIN):
        raise ValueError('REVIEW_REFUSED')
    if external['tools']['node'] != NODE:
        raise ValueError('INPUT_REFUSED')
    expected = {
        'probe': PROBE,
        'helper': TOOL / 'stage/project/scripts/helpers/a119-late-read.mjs',
        'transport': TOOL / 'stage/project/scripts/helpers/a119-late-read-transport.mjs',
        'diagnostics': TOOL / 'stage/project/scripts/helpers/a119-late-read-diagnostics.mjs',
        'frontend': TOOL / 'stage/scripts/helpers/owned-frontend.mjs',
        'gate': TOOL / 'stage/scripts/helpers/a119-late-response-gate.mjs',
        'external': external_path,
        'node': Path(NODE),
        'playwright': Path(external['playwrightModule']),
        'browser': Path(external['browserExecutable']),
    }
    if set(review['pins']) != set(expected):
        raise ValueError('REVIEW_REFUSED')
    for key, path in expected.items():
        pin = review['pins'][key]
        if pin['path'] != str(path) or sha(stable_bytes(path)) != pin['sha256']:
            raise ValueError('PIN_REFUSED')
    return external, sha(raw_review)


def owned_port_checks():
    # Candidate JSON is safe probe output. Only a completed start admits the two
    # exact owned listeners for a post-child connection check; no arbitrary URL.
    result = json.loads(stable_bytes(EVIDENCE / 'proxy-probe-result.json', 262144))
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
    external, review_sha = verify_inputs()
    command = [NODE, str(PROBE), '--execute-once']
    write_new(EVIDENCE / 'proxy-probe-execution-start.json', {
        'contractVersion': 1, 'task': TASK, 'startedAt': started,
        'command': command, 'reviewSha256': review_sha, 'cancelledBeforeLaunch': cancelled,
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
        with new_file(EVIDENCE / 'proxy-probe-execution.stdout.txt') as stdout, new_file(EVIDENCE / 'proxy-probe-execution.stderr.txt') as stderr:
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
    if child_wait_completed:
        try:
            ports = owned_port_checks()
        except BaseException:
            failed = True
    receipt = {
        'contractVersion': 1, 'task': TASK, 'startedAt': started, 'endedAt': stamp(),
        'elapsedSeconds': round(time.monotonic() - tick, 6), 'reviewSha256': review_sha,
        'command': command, 'childPid': None if child is None else child.pid,
        'childExitCode': code, 'childWaitCompleted': child_wait_completed,
        'parentStdioClosed': stdio_closed, 'stdoutBytes': stdout_bytes, 'stderrBytes': stderr_bytes,
        'cancelled': cancelled, 'receivedSignals': received, 'signalForwardFailed': signal_forward_failed,
        'outerTimeout': outer_timeout, 'forcedTermination': forced_termination,
        'launcherFailed': failed, 'automaticRetry': False, 'portChecks': ports,
        'candidateRequiresClosedExitZero': True,
        'executionClosedExitZero': child_wait_completed and stdio_closed and code == 0 and not cancelled and not signal_forward_failed and not outer_timeout and not forced_termination and not failed and all(ports.values()),
        'businessAcceptance': False,
    }
    write_new(EVIDENCE / 'proxy-probe-execution.json', receipt)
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
        print(json.dumps({'task': TASK, 'executionClosedExitZero': False, 'code': 'PROXY_LAUNCHER_REFUSED'}))
        sys.exit(1)

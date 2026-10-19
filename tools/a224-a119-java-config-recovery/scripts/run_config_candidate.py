"""Root-only once runner; only the reviewed fixed projector reads private inputs."""
from pathlib import Path
import datetime, hashlib, json, os, signal, subprocess, sys, time

O = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = O / 'evidence'
SOURCE = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/candidate/project.py')
PYTHON = '/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11'
RUN = 'f3a5836281174bf3a3a56bf54c65ddea'

def pin(path):
    data = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}

def put(path, value):
    with path.open('x') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def main():
    os.umask(0o077)
    approval = json.loads((E / 'CONFIG-CANDIDATE-APPROVAL.json').read_text())
    review = json.loads((E / 'CONFIG-CANDIDATE-PREFLIGHT-REVIEW.json').read_text())
    assert approval['diagnosticRunId'] == RUN and approval['privateCandidateApproved'] is True
    assert pin(SOURCE)['sha256'] == approval['sourceSha256']
    assert review['accepted'] is True and review['openP1'] == 0 and review['openP2'] == 0
    assert review['diagnosticRunId'] == RUN
    assert review['sourcePin']['sha256'] == pin(SOURCE)['sha256'] == approval['sourceSha256']
    assert review['runnerPin']['sha256'] == pin(Path(__file__))['sha256']
    assert pin(Path(PYTHON))['sha256'] == '68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
    start = time.monotonic()
    put(E / 'CONFIG-CANDIDATE-ATTEMPT.json', {
        'diagnosticRunId': RUN, 'startedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'projector': pin(SOURCE), 'approval': pin(E / 'CONFIG-CANDIDATE-APPROVAL.json'),
        'review': pin(E / 'CONFIG-CANDIDATE-PREFLIGHT-REVIEW.json'), 'runner': pin(Path(__file__)),
        'maximumAttempts': 1, 'businessRuns': 0})
    cancelled = []
    def defer(signum, _frame):
        cancelled.append(signum)
    previous = {number: signal.signal(number, defer) for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM)}
    child, timed_out, closed, failure = None, False, False, None
    result_pin = None
    stdout = O / '.private-config-candidate-stdout'
    stderr = O / '.private-config-candidate-stderr'
    try:
        with stdout.open('xb') as out, stderr.open('xb') as err:
            try:
                if cancelled:
                    failure = 'CANCELLED_BEFORE_DISPATCH'
                    raise RuntimeError('CANCELLED_BEFORE_DISPATCH')
                child = subprocess.Popen([PYTHON, '-I', '-B', '-S', str(SOURCE), '--approved-once'],
                    cwd='/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository',
                    stdin=subprocess.DEVNULL, stdout=out, stderr=err, start_new_session=True,
                    env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'PYTHONDONTWRITEBYTECODE': '1'})
                while child.poll() is None and not cancelled:
                    remaining = 60 - (time.monotonic() - start)
                    if remaining <= 0:
                        timed_out = True
                        break
                    try:
                        child.wait(timeout=min(0.2, remaining))
                    except subprocess.TimeoutExpired:
                        pass
            finally:
                if child is not None:
                    if child.poll() is None:
                        child.kill()
                    try:
                        child.wait(timeout=5)
                        closed = True
                    except subprocess.TimeoutExpired:
                        failure = 'CHILD_CLOSURE_UNPROVEN'
        # The frozen helper prints only finite projection. stderr is never decoded.
        if closed and not timed_out and not cancelled and child.returncode in (0, 1) and stderr.stat().st_size == 0 and stdout.stat().st_size <= 65536:
            value = json.loads(stdout.read_bytes())
            assert value['diagnosticRunId'] == RUN and value['privateRawContentExported'] is False
            assert value['wholeOrdinalAccepted'] is False and value['businessRuns'] == 0
            assert value['status'] in ('PROJECTED', 'REFUSED')
            put(E / 'CONFIG-CANDIDATE-PROJECTION.json', value)
            result_pin = pin(E / 'CONFIG-CANDIDATE-PROJECTION.json')
    except BaseException:
        failure = failure or 'DIAGNOSTIC_OR_PUBLICATION_FAILED'
    finally:
        receipt = {'diagnosticRunId': RUN, 'closed': closed, 'childStarted': child is not None,
            'childExitCode': child.returncode if child else None, 'failure': failure,
            'timedOut': timed_out, 'cancelled': bool(cancelled),
            'elapsedSeconds': time.monotonic() - start,
            'stdout': pin(stdout) if stdout.exists() else None,
            'stderr': pin(stderr) if stderr.exists() else None, 'result': result_pin,
            'privateRawContentExported': False, 'businessRuns': 0,
            'cleanupAttempted': False, 'wholeOrdinalAccepted': False}
        try:
            put(E / 'CONFIG-CANDIDATE-EXECUTION.json', receipt)
        finally:
            for number, handler in previous.items():
                signal.signal(number, handler)
    print(json.dumps(receipt, sort_keys=True))
    return 0 if result_pin and closed and not failure and not timed_out and not cancelled and child.returncode == 0 else 1

if __name__ == '__main__':
    sys.exit(main())

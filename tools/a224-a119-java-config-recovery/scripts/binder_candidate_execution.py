"""Approved one-JVM Binder controller; private mapping never leaves stdin.

The root outer runner owns the persistent one-use claim. This controller owns
the exact child, its bounded pipes, and independent cancellation-aware drain.
It imports only verified public bytes of the previously accepted lifecycle.
"""
import contextlib
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import threading
import time
import types

RUN = 'f3a5836281174bf3a3a56bf54c65ddea'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
REPO = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
ROOT = REPO / 'tools/a224-a119-java-config-recovery'
OUT = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = OUT / 'evidence'
SOURCE = ROOT / 'scripts/binder_candidate_execution.py'
PRIVATE_ROOT = Path('/private/tmp/a119-config.' + RUN)
MAPPING = PRIVATE_ROOT / 'binder-values.json'
MANIFEST = ROOT / 'binder/MANIFEST.json'
MANIFEST_SHA = '7356c9f8e6cc33de92d26c457cadc77b31835fc9a00970746a9d705e37b62cf9'
PROTOCOL = ROOT / 'binder/binder_contract.py'
PROTOCOL_SHA = '89889116582bd71ab87223b9f5f28be124cc95f245dfcf5f90049b3dc56e6083'
DONOR = REPO / 'tools/a224-a119-java-fresh/scripts/jdbc_proof.py'
DONOR_SHA = '56b17f73d3c98a7633b49249b9c3337abd0e60d2b6169f9bcb648d9d5aab1728'
PUBLIC = {'source': SOURCE, 'approval': E / 'BINDER-APPROVAL.json',
          'review': E / 'BINDER-PREFLIGHT-REVIEW.json',
          'projection': E / 'CONFIG-CANDIDATE-PROJECTION.json', 'execution': E / 'CONFIG-CANDIDATE-EXECUTION.json',
          'attestation': E / 'ROOT-CONFIG-CANDIDATE-EXIT-ATTESTATION.json',
          'manifest': MANIFEST, 'protocol': PROTOCOL, 'lifecycle': DONOR}
CODES = frozenset(('ADMISSION_REFUSED', 'PUBLIC_PIN_CHANGED', 'CONFIG_NOT_CLOSED',
                   'PRIVATE_MAPPING_REFUSED', 'INPUT_CHANGED', 'BINDER_PROCESS_REFUSED',
                   'BINDER_CLOSURE_UNKNOWN', 'BINDER_CANCELLED', 'BINDER_TIMEOUT'))


class Refused(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Refused(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def obj(data):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value, 'ADMISSION_REFUSED'); value[key] = item
        return value
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique,
                       parse_constant=lambda _: (_ for _ in ()).throw(Refused('ADMISSION_REFUSED')))
    require(type(value) is dict, 'ADMISSION_REFUSED')
    return value


def identity(info):
    return tuple(getattr(info, key) for key in ('st_dev', 'st_ino', 'st_uid', 'st_gid',
        'st_mode', 'st_nlink', 'st_size', 'st_mtime_ns', 'st_ctime_ns'))


def pin_schema(value, path, maximum=262144):
    return (type(value) is dict and set(value) == {'path', 'sha256', 'bytes'}
            and value['path'] == str(path) and type(value['sha256']) is str
            and re.fullmatch('[0-9a-f]{64}', value['sha256']) is not None
            and type(value['bytes']) is int and 0 < value['bytes'] <= maximum)


def matching_pin(value, path, data):
    return pin_schema(value, path) and value['sha256'] == sha(data) and value['bytes'] == len(data)


class ActualIO:
    def __init__(self, os_api=os):
        self.os = os_api

    def read(self, path):
        path = Path(path)
        private = path == MAPPING
        require(private or path in PUBLIC.values(), 'PRIVATE_MAPPING_REFUSED')
        maximum = 65536 if private else 262144
        handles = []
        fd = None
        try:
            directory = self.os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            handles.append((directory, None, '/', self.os.fstat(directory)))
            current = Path('/')
            for part in path.parts[1:-1]:
                current /= part
                before = self.os.stat(part, dir_fd=directory, follow_symlinks=False)
                require(stat.S_ISDIR(before.st_mode), 'PRIVATE_MAPPING_REFUSED')
                if current == PRIVATE_ROOT:
                    require(before.st_uid == self.os.getuid() and stat.S_IMODE(before.st_mode) == 0o700,
                            'PRIVATE_MAPPING_REFUSED')
                child = self.os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                handles.append((child, directory, part, before))
                require(identity(before) == identity(self.os.fstat(child)), 'INPUT_CHANGED')
                directory = child
            before = self.os.stat(path.name, dir_fd=directory, follow_symlinks=False)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == self.os.getuid()
                    and before.st_nlink == 1 and 0 < before.st_size <= maximum
                    and (stat.S_IMODE(before.st_mode) == 0o600 if private else stat.S_IMODE(before.st_mode) & 0o022 == 0),
                    'PRIVATE_MAPPING_REFUSED' if private else 'PUBLIC_PIN_CHANGED')
            fd = self.os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            require(identity(before) == identity(self.os.fstat(fd)), 'INPUT_CHANGED')
            data = bytearray()
            while len(data) <= maximum:
                chunk = self.os.read(fd, min(65536, maximum + 1 - len(data)))
                if not chunk: break
                data.extend(chunk)
            require(len(data) == before.st_size and len(data) <= maximum
                    and identity(before) == identity(self.os.fstat(fd))
                    == identity(self.os.stat(path.name, dir_fd=directory, follow_symlinks=False)), 'INPUT_CHANGED')
            for handle, parent, name, initial in handles:
                after = self.os.stat(name, dir_fd=parent, follow_symlinks=False) if parent is not None else self.os.stat('/', follow_symlinks=False)
                for item in (self.os.fstat(handle), after):
                    require((item.st_dev, item.st_ino, item.st_uid, item.st_gid, item.st_mode)
                            == (initial.st_dev, initial.st_ino, initial.st_uid, initial.st_gid, initial.st_mode), 'INPUT_CHANGED')
                if private and handle == handles[-1][0]:
                    require(identity(initial) == identity(after) == identity(self.os.fstat(handle)), 'INPUT_CHANGED')
            return bytes(data), identity(before)
        finally:
            failed = False
            if fd is not None:
                try: self.os.close(fd)
                except Exception: failed = True
            for handle, _, _, _ in reversed(handles):
                try: self.os.close(handle)
                except Exception: failed = True
            require(not failed, 'INPUT_CHANGED')

    def binder_invocation(self, binder, manifest_pin):
        return binder.invocation(manifest_pin)

    def binder_verify(self, binder, manifest_pin):
        return binder.verify_inputs(manifest_pin)


def admission(io):
    records = {name: io.read(path) for name, path in PUBLIC.items()}
    approval = obj(records['approval'][0])
    require(set(approval) == {'status', 'diagnosticRunId', 'sourceSha256', 'manifestSha256',
        'reviewSha256', 'configProjectionPin', 'configExecutionPin', 'configOuterAttestationPin',
        'oneUse', 'maximumJvmInvocations', 'wallSeconds', 'privateMappingApproved'}
        and approval['status'] == 'APPROVED' and approval['diagnosticRunId'] == RUN
        and approval['sourceSha256'] == sha(records['source'][0])
        and approval['manifestSha256'] == MANIFEST_SHA == sha(records['manifest'][0])
        and approval['reviewSha256'] == sha(records['review'][0])
        and approval['oneUse'] is True and approval['privateMappingApproved'] is True
        and type(approval['maximumJvmInvocations']) is int and approval['maximumJvmInvocations'] == 1
        and type(approval['wallSeconds']) is int and approval['wallSeconds'] == 60, 'ADMISSION_REFUSED')
    require(sha(records['protocol'][0]) == PROTOCOL_SHA and sha(records['lifecycle'][0]) == DONOR_SHA,
            'PUBLIC_PIN_CHANGED')
    for key, field in [('projection', 'configProjectionPin'), ('execution', 'configExecutionPin'),
                       ('attestation', 'configOuterAttestationPin')]:
        require(matching_pin(approval[field], PUBLIC[key], records[key][0]), 'PUBLIC_PIN_CHANGED')
    review = obj(records['review'][0])
    require(review['accepted'] is True and type(review['openP1']) is int and review['openP1'] == 0
            and type(review['openP2']) is int and review['openP2'] == 0
            and review['sourcePin']['path'] == str(SOURCE)
            and review['sourcePin']['sha256'] == approval['sourceSha256'], 'ADMISSION_REFUSED')
    projection, execution, attestation = [obj(records[name][0]) for name in ('projection', 'execution', 'attestation')]
    require(all(row['diagnosticRunId'] == RUN and row['wholeOrdinalAccepted'] is False
                for row in (projection, execution, attestation))
            and projection['status'] == 'PROJECTED' and projection['retainedOwnerRunId'] == OWNER
            and projection['templateMatchesRetainedPrivateCopy'] is True
            and projection['projection']['candidateEligible'] is True
            and projection['projection']['candidateRequiredKeysVerified'] == 17
            and projection['projection']['nonTargetBytesPreserved'] is True
            and projection['projection']['profileUnchanged'] is True
            and projection['privateRawContentExported'] is False
            and set(projection['candidateFiles']) == {'runtime.properties', 'binder-values.json'}
            and pin_schema(projection['candidateFiles']['runtime.properties'], PRIVATE_ROOT / 'runtime.properties', 65536)
            and pin_schema(projection['candidateFiles']['binder-values.json'], MAPPING, 65536), 'ADMISSION_REFUSED')
    require(execution['closed'] is True and execution['childStarted'] is True
            and type(execution['childExitCode']) is int and execution['childExitCode'] == 0
            and execution['failure'] is None and execution['timedOut'] is False and execution['cancelled'] is False
            and type(execution['businessRuns']) is int and execution['businessRuns'] == 0
            and matching_pin(execution['result'], PUBLIC['projection'], records['projection'][0])
            and attestation['closed'] is True and type(attestation['actualOuterExitCode']) is int
            and attestation['actualOuterExitCode'] == 0 and type(attestation['childExitCode']) is int
            and attestation['childExitCode'] == 0
            and matching_pin(attestation['source'], PUBLIC['execution'], records['execution'][0]), 'CONFIG_NOT_CLOSED')
    return records, projection['candidateFiles']['binder-values.json']


def load_verified(name, path, data):
    module = types.ModuleType(name)
    module.__file__ = str(path)
    exec(compile(data, str(path), 'exec'), module.__dict__)
    return module


class ActualProcess:
    def __init__(self):
        self.cancelled = False

    def now(self):
        return time.monotonic()

    def assert_active(self):
        require(not self.cancelled, 'BINDER_CANCELLED')

    def popen(self, argv, env):
        return subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=ROOT / 'binder', env=env, start_new_session=True, close_fds=True)

    def command(self, args, timeout=2):
        require(type(timeout) in (int, float) and math.isfinite(timeout) and 0 < timeout <= 2,
                'BINDER_CLOSURE_UNKNOWN')
        valid_ps = len(args) == 5 and args[:2] == ['/bin/ps', '-p'] and args[3:] == ['-o', 'pid=,pgid=,lstart=']
        valid_group = len(args) == 3 and args[:2] == ['/usr/bin/pgrep', '-g']
        require((valid_ps or valid_group) and re.fullmatch('[1-9][0-9]{0,9}', args[2]) is not None,
                'BINDER_CLOSURE_UNKNOWN')
        result = subprocess.run(args, capture_output=True, text=True, timeout=timeout,
                                env={'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C'})
        require(len(result.stdout) + len(result.stderr) <= 4096, 'BINDER_CLOSURE_UNKNOWN')
        return result

    def child_identity(self, pid, timeout=2):
        result = self.command(['/bin/ps', '-p', str(pid), '-o', 'pid=,pgid=,lstart='], timeout=timeout)
        fields = result.stdout.strip().split(None, 2)
        require(result.returncode == 0 and result.stderr == '' and len(fields) == 3
                and fields[:2] == [str(pid), str(pid)], 'BINDER_PROCESS_REFUSED')
        return {'pid': pid, 'pgid': pid, 'psStartedAt': fields[2]}

    def exchange(self, lifecycle, proc, payload, deadline):
        return lifecycle._exchange(proc, payload, self, deadline)

    def close(self, lifecycle, proc, proof, deadline):
        return lifecycle._close_child(proc, proof, self, deadline)


def active(process, deadline):
    process.assert_active()
    require(process.now() < deadline, 'BINDER_TIMEOUT')


@contextlib.contextmanager
def cancellation(process):
    watched = (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
    previous = {}
    def cancel(number, frame):
        process.cancelled = True
        raise Refused('BINDER_CANCELLED')
    mask = signal.pthread_sigmask(signal.SIG_BLOCK, watched)
    try:
        for number in watched: previous[number] = signal.signal(number, cancel)
    finally: signal.pthread_sigmask(signal.SIG_SETMASK, mask)
    try:
        yield
    finally:
        mask = signal.pthread_sigmask(signal.SIG_BLOCK, watched)
        try:
            for number, handler in previous.items(): signal.signal(number, handler)
        finally: signal.pthread_sigmask(signal.SIG_SETMASK, mask)


def run_controller(io, process):
    started = process.now(); deadline = started + 60
    proc = None; proof = None; lifecycle = None; payload = None
    closed = (False, False, False); error = None; child_result = None; attempts = 0
    records = None
    try:
        active(process, deadline - 5)
        records, mapping_pin = admission(io)
        binder = load_verified('fixed_binder_contract', PROTOCOL, records['protocol'][0])
        lifecycle = load_verified('fixed_jdbc_lifecycle', DONOR, records['lifecycle'][0])
        manifest_pin = {'path': str(MANIFEST), 'realpath': str(MANIFEST),
                        'sha256': MANIFEST_SHA, 'bytes': len(records['manifest'][0])}
        io.binder_verify(binder, manifest_pin)
        mapping = io.read(MAPPING)
        require(matching_pin(mapping_pin, MAPPING, mapping[0]), 'PRIVATE_MAPPING_REFUSED')
        payload = bytearray(binder.encode_input(obj(mapping[0])))
        for name, first in records.items(): require(io.read(PUBLIC[name]) == first, 'INPUT_CHANGED')
        require(io.read(MAPPING) == mapping, 'INPUT_CHANGED')
        argv = io.binder_invocation(binder, manifest_pin)  # Full exact20 pin check at dispatch.
        active(process, deadline - 5)
        require(threading.current_thread() is threading.main_thread(), 'BINDER_PROCESS_REFUSED')
        env = {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'JAVA_HOME': str(binder.JAVA_HOME)}
        attempts = 1
        # Defer signals across Popen assignment so the exact child cannot be lost
        # between spawn and storing its handle. Cancellation then forces drain.
        with lifecycle._defer_cleanup_signals() as deferred:
            proc = process.popen(argv, env)
        if deferred[0]: process.cancelled = True
        active(process, deadline - 5)
        candidate = process.child_identity(proc.pid, timeout=min(2, deadline - 5 - process.now()))
        require(type(candidate) is dict and set(candidate) == {'pid', 'pgid', 'psStartedAt'}
                and type(candidate['pid']) is int and type(candidate['pgid']) is int
                and candidate['pid'] == candidate['pgid'] == proc.pid
                and type(candidate['psStartedAt']) is str and 0 < len(candidate['psStartedAt']) <= 100,
                'BINDER_PROCESS_REFUSED')
        proof = candidate
        active(process, deadline - 5)
        stdout, stderr = process.exchange(lifecycle, proc, payload, deadline - 5)
        payload[:] = b'\0' * len(payload)
        child_result = binder.validate_output(stdout, stderr, proc.returncode)
    except Refused as failure:
        error = failure.args[0] if failure.args and failure.args[0] in CODES else 'BINDER_PROCESS_REFUSED'
    except BaseException:
        error = 'BINDER_PROCESS_REFUSED'
    finally:
        if payload is not None: payload[:] = b'\0' * len(payload)
        if proc is not None:
            try:
                closed = process.close(lifecycle, proc, proof, deadline)
            except BaseException as failure:
                error = ('BINDER_CANCELLED' if failure.args and failure.args[0] == 'JDBC_CANCELLED_DURING_DRAIN'
                         else 'BINDER_CLOSURE_UNKNOWN')
    if error is None:
        try:
            require(closed == (True, True, True), 'BINDER_CLOSURE_UNKNOWN')
            active(process, deadline)
            require(io.read(MAPPING) == mapping, 'INPUT_CHANGED')
            for name, first in records.items(): require(io.read(PUBLIC[name]) == first, 'INPUT_CHANGED')
            io.binder_verify(binder, manifest_pin)
            active(process, deadline)
        except Refused as failure:
            error = failure.args[0] if failure.args and failure.args[0] in CODES else 'BINDER_PROCESS_REFUSED'
        except BaseException:
            error = 'BINDER_PROCESS_REFUSED'
    elapsed = process.now() - started
    if not math.isfinite(elapsed) or elapsed < 0 or elapsed >= 60:
        error = 'BINDER_TIMEOUT'
    success = error is None
    return {'status': 'VERIFIED' if success else 'REFUSED', 'diagnosticRunId': RUN,
        'retainedOwnerRunId': OWNER, 'code': 'OK' if success else error,
        'binderJvmDispatchAttempts': attempts, 'helperChildStarted': proc is not None,
        'helperChildClosed': closed[0], 'processGroupEmpty': closed[1], 'outputDescriptorsClosed': closed[2],
        'unknown': not success, 'childResult': child_result if success else None,
        'elapsedSeconds': elapsed if math.isfinite(elapsed) and elapsed >= 0 else None,
        'manifestSha256': MANIFEST_SHA, 'lifecycleSha256': DONOR_SHA,
        'configProjectionSha256': sha(records['projection'][0]) if records else None,
        'privateRawContentExported': False, 'businessRuns': 0, 'wholeOrdinalAccepted': False}


def main():
    process = ActualProcess()
    try:
        require(sys.argv[1:] == [], 'ADMISSION_REFUSED')
        with cancellation(process):
            result = run_controller(ActualIO(), process)
    except BaseException:
        result = {'status': 'REFUSED', 'diagnosticRunId': RUN, 'code': 'ADMISSION_REFUSED',
                  'unknown': True, 'privateRawContentExported': False, 'businessRuns': 0, 'wholeOrdinalAccepted': False}
    print(json.dumps(result, sort_keys=True, separators=(',', ':')))
    return 0 if result['status'] == 'VERIFIED' else 1


if __name__ == '__main__':
    raise SystemExit(main())

"""Three new real-main contracts; fake processes and synthetic temporary files only."""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest
from unittest import mock

SOURCE = Path(__file__).with_name('run-a119-maven-diagnostic.py')
PYTHON_SHA = '68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
SECRET = 'SYNTHETIC_PRIVATE_ERROR_DO_NOT_PUBLISH'


class Fixture:
    def __init__(self, mode='success', mutation=None):
        self.mode, self.mutation = mode, mutation
        self.temp = tempfile.TemporaryDirectory(prefix='a119-diagnostic-runner-contract-')
        self.root = Path(self.temp.name)
        spec = importlib.util.spec_from_file_location('diagnostic_runner_contract', SOURCE)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        m = self.module
        m.O = self.root
        m.E = self.root / 'evidence'
        m.E.mkdir()
        m.SOURCE = m.E / 'synthetic-projector.py'
        m.SOURCE.write_bytes(b'# synthetic fixed source; never executed\n')
        m.PYTHON = '/synthetic/never-executed-python'
        self.clock = 0.0
        self.calls = []
        self.waits = []
        self.kills = 0
        self.handlers = {}
        self.signal_changes = []
        self.output = io.StringIO()
        self.real_pin, self.real_put = m.pin, m.put
        self.approval = {'runId': m.RUN, 'actualProjectionApproved': True,
                         'projectorSha256': m.pin(m.SOURCE)['sha256']}
        self.review = {'runId': m.RUN, 'accepted': True, 'openP1': 0, 'openP2': 0,
                       'sourcePin': m.pin(m.SOURCE), 'runnerPin': m.pin(SOURCE)}
        if mutation == 'approval': self.approval['actualProjectionApproved'] = False
        if mutation == 'review-run': self.review['runId'] = 'wrong-run'
        if mutation == 'source-pin': self.review['sourcePin']['sha256'] = '0' * 64
        if mutation == 'runner-pin': self.review['runnerPin']['sha256'] = '0' * 64
        self.real_put(m.E / 'A119-MAVEN-PROJECTION-APPROVAL.json', self.approval)
        self.real_put(m.E / 'A119-MAVEN-PROJECTOR-REVIEW.json', self.review)
        if mutation == 'already-attempted':
            self.real_put(m.E / 'A119-MAVEN-DIAGNOSTIC-ATTEMPT.json', {'preserve': True})

    def pin(self, path):
        if str(path) == self.module.PYTHON:
            return {'path': str(path), 'sha256': '0' * 64 if self.mutation == 'python-pin' else PYTHON_SHA, 'bytes': 1}
        return self.real_pin(path)

    def signal(self, number, handler):
        previous = self.handlers.get(number, signal.SIG_DFL)
        self.handlers[number] = handler
        self.signal_changes.append((number, handler))
        if self.mode == 'cancel-before' and number == signal.SIGTERM and callable(handler):
            handler(number, None)
        return previous

    def put(self, path, value):
        if self.mode == 'publication-failure' and path.name == 'A119-MAVEN-FAILURE-PROJECTION.json':
            raise OSError(SECRET)
        return self.real_put(path, value)

    def popen(self, args, **kw):
        self.calls.append(args)
        m = self.module
        assert args == [m.PYTHON, '-I', '-B', '-S', str(m.SOURCE), '--approved-once']
        assert kw['stdin'] == subprocess.DEVNULL and kw['start_new_session'] is True
        assert set(kw['env']) == {'PATH', 'LANG', 'PYTHONDONTWRITEBYTECODE'}
        value = {'status': 'PROJECTED', 'runId': m.RUN, 'rawContentExported': False,
                 'originalWholeAccepted': False, 'automaticRerun': False}
        data = b'{' + SECRET.encode() if self.mode == 'invalid-json' else json.dumps(value).encode()
        kw['stdout'].write(data)
        kw['stdout'].flush()
        if self.mode == 'stderr-present':
            kw['stderr'].write(SECRET.encode())
            kw['stderr'].flush()
        if self.mode == 'popen-failure':
            raise OSError(SECRET)
        fixture = self
        class Child:
            returncode = None
            killed = False
            def poll(self): return self.returncode
            def kill(self):
                self.killed = True
                fixture.kills += 1
                if fixture.mode != 'drain-unproven': self.returncode = -9
            def wait(self, timeout):
                assert type(timeout) in (int, float) and 0 < timeout <= 5
                fixture.waits.append(timeout)
                if self.returncode is not None: return self.returncode
                fixture.clock += timeout
                if fixture.mode.startswith('cancel-') and fixture.mode != 'cancel-before':
                    number = {'cancel-hup': signal.SIGHUP, 'cancel-int': signal.SIGINT, 'cancel-term': signal.SIGTERM}[fixture.mode]
                    fixture.handlers[number](number, None)
                    raise subprocess.TimeoutExpired('synthetic', timeout)
                if fixture.mode in ('timeout', 'drain-unproven'):
                    raise subprocess.TimeoutExpired('synthetic', timeout)
                self.returncode = 0
                return 0
        return Child()

    def run(self):
        m = self.module
        prior_umask = os.umask(0o077)
        try:
            with mock.patch.object(m, 'pin', self.pin), mock.patch.object(m, 'put', self.put), \
                 mock.patch.object(m.subprocess, 'Popen', self.popen), \
                 mock.patch.object(m.signal, 'signal', self.signal), \
                 mock.patch.object(m.time, 'monotonic', lambda: self.clock), \
                 contextlib.redirect_stdout(self.output):
                return m.main()
        finally:
            os.umask(prior_umask)

    def receipt(self):
        return json.loads((self.module.E / 'A119-MAVEN-DIAGNOSTIC-EXECUTION.json').read_bytes())

    def close(self): self.temp.cleanup()


class RunnerContracts(unittest.TestCase):
    def fixture(self, *args, **kw):
        f = Fixture(*args, **kw)
        self.addCleanup(f.close)
        return f

    def safe(self, f, receipt):
        self.assertNotIn(SECRET, json.dumps(receipt))
        self.assertNotIn(SECRET, f.output.getvalue())
        self.assertFalse(receipt['privateRawContentExported'])
        self.assertFalse(receipt['wholeOrdinalAccepted'])
        self.assertEqual(receipt['actualBusinessReruns'], 0)
        self.assertFalse(receipt['cleanupAttempted'])
        self.assertTrue(all(handler == signal.SIG_DFL for handler in f.handlers.values()))

    def test_01_exact_admission_precedes_one_shot_claim_and_dispatch(self):
        for mutation in ('approval', 'review-run', 'source-pin', 'runner-pin', 'python-pin', 'already-attempted'):
            with self.subTest(mutation=mutation):
                f = self.fixture(mutation=mutation)
                with self.assertRaises((AssertionError, FileExistsError)): f.run()
                self.assertEqual(f.calls, [])
                attempt = f.module.E / 'A119-MAVEN-DIAGNOSTIC-ATTEMPT.json'
                if mutation == 'already-attempted': self.assertEqual(json.loads(attempt.read_bytes()), {'preserve': True})
                else: self.assertFalse(attempt.exists())
                self.assertFalse((f.module.O / '.private-maven-diagnostic-stdout').exists())

    def test_02_success_timeout_and_signals_close_bounded_exact_child(self):
        for mode in ('success', 'timeout', 'cancel-hup', 'cancel-int', 'cancel-term', 'cancel-before', 'drain-unproven'):
            with self.subTest(mode=mode):
                f = self.fixture(mode)
                self.assertEqual(f.run(), 0 if mode == 'success' else 1)
                r = f.receipt(); self.safe(f, r)
                self.assertLessEqual(f.clock, 65.000001)
                self.assertTrue(all(wait <= 5 for wait in f.waits))
                if mode == 'cancel-before':
                    self.assertEqual(f.calls, [])
                    self.assertFalse(r['childStarted'])
                    self.assertTrue(r['cancelled'])
                    self.assertIsNone(r['result'])
                else:
                    self.assertEqual(len(f.calls), 1)
                    self.assertTrue(r['childStarted'])
                    self.assertEqual(r['closed'], mode != 'drain-unproven')
                if mode == 'success':
                    self.assertEqual(f.kills, 0); self.assertIsNotNone(r['result'])
                elif mode != 'cancel-before':
                    self.assertEqual(f.kills, 1); self.assertIsNone(r['result'])
                if mode in ('timeout', 'drain-unproven'): self.assertTrue(r['timedOut'])
                if mode == 'drain-unproven': self.assertEqual(r['failure'], 'CHILD_CLOSURE_UNPROVEN')

    def test_03_decode_or_publication_failure_keeps_independent_finite_closure(self):
        for mode in ('invalid-json', 'publication-failure', 'stderr-present', 'popen-failure'):
            with self.subTest(mode=mode):
                f = self.fixture(mode)
                self.assertEqual(f.run(), 1)
                r = f.receipt(); self.safe(f, r)
                self.assertEqual(r['closed'], mode != 'popen-failure')
                self.assertEqual(r['childStarted'], mode != 'popen-failure')
                self.assertIsNone(r['result'])
                self.assertFalse((f.module.E / 'A119-MAVEN-FAILURE-PROJECTION.json').exists())
                if mode != 'stderr-present': self.assertEqual(r['failure'], 'DIAGNOSTIC_OR_PUBLICATION_FAILED')


if __name__ == '__main__': unittest.main(verbosity=2)

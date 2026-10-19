"""Five real outer seams with fake children and synthetic public temp files only."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import tempfile
import unittest
from unittest import mock

SOURCE = Path(__file__).resolve().parents[1] / 'scripts/run_phase.py'
PYTHON_SHA = '68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
SECRET = 'SYNTHETIC_PRIVATE_ERROR_DO_NOT_PUBLISH'


class Fixture:
    def __init__(self, phase='BINDER', mode='success', mutation=None):
        self.phase, self.mode, self.mutation = phase, mode, mutation
        self.temp = tempfile.TemporaryDirectory(prefix='a119-phase-outer-contract-')
        self.root = Path(self.temp.name)
        spec = importlib.util.spec_from_file_location('phase_outer_contract', SOURCE)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        m = self.module
        m.O = self.root; m.E = self.root / 'evidence'; m.E.mkdir()
        m.R = self.root; m.T = self.root / 'tools'; m.T.mkdir()
        m.PYTHON = Path('/synthetic/never-executed-python')
        m.SPECS = {}
        self.clock = 0.0; self.calls = []; self.waits = []; self.events = []
        self.kills = 0; self.terms = 0; self.handlers = {}; self.signal_changes = []
        self.output = io.StringIO(); self.admissions = 0; self.fsyncs = []
        self.real_pin, self.real_put, self.real_admission = m.pin, m.put, m.admission
        self.real_fsync = os.fsync
        self.source = m.T / ('binder_execution.py' if phase == 'BINDER' else 'controller.py')
        (m.T / 'state').mkdir()
        self.manifest = m.T / ('binder-manifest.json' if phase == 'BINDER' else 'state/source-manifest.json')
        self.source.write_bytes(b'# synthetic controller, never executed\n')
        self.manifest.write_text('{"files":[],"tools":[]}\n')
        (m.T / 'state/bindings.json').write_text('{}\n')
        (m.O / 'TASK.json').write_text('{"synthetic":"task"}\n')
        (m.O / 'CONTINUATION-AUTHORIZATION.json').write_text('{"synthetic":"authorization"}\n')
        m.SPECS[phase] = (self.source, self.manifest, 62 if phase == 'BINDER' else 125)
        self.review = {'diagnosticRunId': m.RUN, 'accepted': True, 'openP1': 0, 'openP2': 0,
            'sourcePin': m.pin(self.source), 'runnerPin': m.pin(SOURCE),
            'manifestPin': m.pin(self.manifest), 'taskPin': m.pin(m.O / 'TASK.json'),
            'authorizationPin': m.pin(m.O / 'CONTINUATION-AUTHORIZATION.json')}
        if phase == 'STATE': self.review['bindingsPin'] = m.pin(m.T / 'state/bindings.json')
        if mutation == 'review-run': self.review['diagnosticRunId'] = 'wrong-run'
        if mutation == 'accepted': self.review['accepted'] = False
        if mutation == 'open-bool': self.review['openP1'] = False
        for field in ('source', 'runner', 'manifest', 'task', 'authorization', 'bindings'):
            if mutation == field + '-pin': self.review[field + 'Pin']['sha256'] = '0' * 64
        self.real_put(m.E / (phase + '-PREFLIGHT-REVIEW.json'), self.review)
        self.approval = {'diagnosticRunId': m.RUN}
        if phase == 'BINDER':
            self.approval.update(status='APPROVED', oneUse=True,
                sourceSha256=m.pin(self.source)['sha256'],
                reviewSha256=m.pin(m.E / (phase + '-PREFLIGHT-REVIEW.json'))['sha256'],
                manifestSha256=m.pin(self.manifest)['sha256'])
        else:
            self.approval.update(approved=True, retainedOwnerRunId=m.OWNER,
                stateManifestSha256=m.pin(self.manifest)['sha256'],
                bindingsSha256=m.pin(m.T / 'state/bindings.json')['sha256'])
        if mutation == 'approval': self.approval['oneUse' if phase == 'BINDER' else 'approved'] = False
        if mutation == 'approval-run': self.approval['diagnosticRunId'] = 'old-run'
        if mutation == 'approval-owner': self.approval['retainedOwnerRunId'] = 'old-owner'
        self.real_put(m.E / (phase + '-APPROVAL.json'), self.approval)
        if mutation == 'already-attempted': self.real_put(m.E / (phase + '-ATTEMPT.json'), {'preserve': True})

    def value(self):
        m = self.module
        common = {'diagnosticRunId': m.RUN, 'retainedOwnerRunId': m.OWNER}
        if self.phase == 'BINDER':
            value = {**common, 'status': 'VERIFIED', 'code': 'OK', 'binderJvmDispatchAttempts': 1,
                'helperChildStarted': True, 'helperChildClosed': True, 'processGroupEmpty': True,
                'outputDescriptorsClosed': True, 'unknown': False,
                'childResult': {'schemaVersion': 1, 'diagnosticRunId': m.RUN, 'status': 'VERIFIED',
                    'code': 'OK', 'keyCount': 17, 'bound': True, 'originalConstructorCompleted': True,
                    'profileGuardCompleted': True, 'strictEmptyProfiles': True,
                    'applicationContextStarted': False, 'databaseConnections': 0, 'networkConnections': 0},
                'elapsedSeconds': 0.1, 'manifestSha256': 'a'*64, 'lifecycleSha256': 'b'*64,
                'configProjectionSha256': 'c'*64, 'privateRawContentExported': False,
                'businessRuns': 0, 'wholeOrdinalAccepted': False}
            if self.mode in ('refused', 'refused-exit-zero'):
                value.update(status='REFUSED', code='BINDER_PROCESS_REFUSED', unknown=True, childResult=None)
        else:
            value = {**common, 'status': 'PROJECTED', 'classification': 'BOOTSTRAP_ONLY',
                'finiteReasons': [], 'databaseIdentity': {'systemIdentifier': '7698241349532549158',
                    'databaseOid': '16384', 'database': 'a119_owned', 'currentUser': 'isolatedrole',
                    'serverVersion': '160000', 'readOnly': True},
                'counts': {'flyway': 0, 'seedUsers': 0, 'accountSets': 0, 'businessTables': 0,
                    'businessRows': 0, 'seedCredentialVerified': 0},
                'connectionCount': 1, 'transactionCount': 2, 'redisRequests': 1,
                'redisCounts': {'databases': 0, 'keys': 0, 'expires': 0, 'empty': True},
                'closed': True, 'nativeStable': True, 'unknown': False,
                'processGroupEmpty': True, 'outputDescriptorsClosed': True, 'sourcePins': [],
                'resourcesMutated': False, 'reuseAuthorized': False, 'cleanupAuthorized': False,
                'businessAccepted': False}
            if self.mode in ('refused', 'refused-exit-zero'):
                value.update(status='REFUSED', classification='UNKNOWN', finiteReasons=['STATE_UNKNOWN'],
                    databaseIdentity=None, counts=None, unknown=True)
        if self.mode == 'wrong-run': value['diagnosticRunId'] = 'old-run'
        if self.mode == 'wrong-owner': value['retainedOwnerRunId'] = 'old-owner'
        if self.mode == 'extra-raw': value['raw'] = SECRET
        if self.mode == 'bool-count': value['businessRuns' if self.phase == 'BINDER' else 'connectionCount'] = False
        if self.mode == 'not-closed': value['outputDescriptorsClosed'] = False
        if self.mode == 'unknown': value['unknown'] = True
        if self.mode == 'bad-code': value['code' if self.phase == 'BINDER' else 'finiteReasons'] = SECRET
        if self.mode == 'nested-raw':
            value['childResult' if self.phase == 'BINDER' else 'databaseIdentity']['raw'] = SECRET
        return value

    def pin(self, path):
        if Path(path) == self.module.PYTHON:
            return {'path': str(path), 'sha256': '0'*64 if self.mutation == 'python-pin' else PYTHON_SHA, 'bytes': 1}
        return self.real_pin(path)

    def admission(self, phase):
        self.admissions += 1; self.events.append(('admission', self.admissions))
        if self.admissions == 2 and self.mode.startswith('drift-'):
            key = self.mode[6:]
            paths = {'source': self.source, 'manifest': self.manifest,
                'task': self.module.O/'TASK.json', 'authorization': self.module.O/'CONTINUATION-AUTHORIZATION.json',
                'review': self.module.E/(self.phase+'-PREFLIGHT-REVIEW.json'),
                'approval': self.module.E/(self.phase+'-APPROVAL.json'),
                'bindings': self.module.T/'state/bindings.json'}
            with paths[key].open('ab') as stream: stream.write(b' ')
        result = self.real_admission(phase)
        if self.admissions == 2 and self.mode == 'cancel-after-admission':
            self.handlers[signal.SIGTERM](signal.SIGTERM, None)
        return result

    def fsync(self, fd):
        self.fsyncs.append('dir' if stat.S_ISDIR(os.fstat(fd).st_mode) else 'file')
        self.real_fsync(fd)

    def put(self, path, value):
        if self.mode == 'publication-failure' and path.name.endswith('-PROJECTION.json'): raise OSError(SECRET)
        self.real_put(path, value); self.events.append(('put', path.name))
        if path.name.endswith('-ATTEMPT.json'):
            assert self.fsyncs[-2:] == ['file', 'dir']
            assert stat.S_IMODE(path.stat().st_mode) == 0o600

    def signal(self, number, handler):
        previous = self.handlers.get(number, signal.SIG_DFL)
        self.handlers[number] = handler; self.signal_changes.append((number, handler))
        if self.mode == 'cancel-before' and number == signal.SIGTERM and callable(handler): handler(number, None)
        return previous

    def popen(self, args, **kw):
        self.calls.append(args); self.events.append(('dispatch', len(self.calls)))
        m = self.module
        assert args == [str(m.PYTHON), '-I', '-B', '-S', str(self.source)]
        assert kw['cwd'] == m.R and kw['stdin'] == subprocess.DEVNULL and kw['start_new_session'] is True
        assert kw['env'] == {'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C','PYTHONDONTWRITEBYTECODE':'1'}
        value = self.value()
        data = json.dumps(value).encode()
        if self.mode == 'invalid-json': data = b'{' + SECRET.encode()
        if self.mode == 'duplicate-key': data = b'{"diagnosticRunId":"wrong",' + data[1:]
        kw['stdout'].write(data); kw['stdout'].flush()
        if self.mode == 'stderr-present': kw['stderr'].write(SECRET.encode()); kw['stderr'].flush()
        if self.mode == 'popen-failure': raise OSError(SECRET)
        fixture = self
        class Child:
            returncode = None
            terminated = False
            def poll(self): return self.returncode
            def terminate(self):
                self.terminated = True; fixture.terms += 1; fixture.events.append(('terminate', fixture.clock))
            def kill(self):
                fixture.kills += 1; fixture.events.append(('kill', fixture.clock))
                if fixture.mode != 'drain-unproven': self.returncode = -9
            def wait(self, timeout):
                assert type(timeout) in (int, float) and 0 < timeout <= 10
                fixture.waits.append(timeout)
                if self.returncode is not None: return self.returncode
                fixture.clock += timeout
                if self.terminated:
                    if fixture.mode in ('timeout-force', 'drain-unproven'):
                        raise subprocess.TimeoutExpired('synthetic', timeout)
                    self.returncode = -15; return self.returncode
                if fixture.mode.startswith('cancel-') and fixture.mode not in ('cancel-before', 'cancel-after-admission'):
                    number = {'cancel-hup': signal.SIGHUP, 'cancel-int': signal.SIGINT, 'cancel-term': signal.SIGTERM}[fixture.mode]
                    fixture.handlers[number](number, None)
                    raise subprocess.TimeoutExpired('synthetic', timeout)
                if fixture.mode.startswith('timeout') or fixture.mode == 'drain-unproven':
                    raise subprocess.TimeoutExpired('synthetic', timeout)
                self.returncode = 1 if fixture.mode in ('refused', 'success-exit-one') else 0
                return self.returncode
        return Child()

    def run(self, phase=None):
        m = self.module; prior = os.umask(0o077)
        try:
            with mock.patch.object(m, 'pin', self.pin), mock.patch.object(m, 'put', self.put), \
                 mock.patch.object(m, 'admission', self.admission), mock.patch.object(m.os, 'fsync', self.fsync), \
                 mock.patch.object(m.subprocess, 'Popen', self.popen), mock.patch.object(m.signal, 'signal', self.signal), \
                 mock.patch.object(m.time, 'monotonic', lambda: self.clock), contextlib.redirect_stdout(self.output):
                return m.run(phase or self.phase)
        finally: os.umask(prior)

    def receipt(self): return json.loads((self.module.E/(self.phase+'-EXECUTION.json')).read_bytes())
    def close(self): self.temp.cleanup()


class PhaseOuterContracts(unittest.TestCase):
    def fixture(self, *args, **kw):
        f = Fixture(*args, **kw); self.addCleanup(f.close); return f

    def safe(self, f, r):
        self.assertNotIn(SECRET, json.dumps(r)); self.assertNotIn(SECRET, f.output.getvalue())
        self.assertIs(r['privateRawContentExported'], False); self.assertIs(r['wholeOrdinalAccepted'], False)
        self.assertEqual(r['businessRuns'], 0); self.assertIs(r['cleanupAttempted'], False)
        self.assertTrue(all(handler == signal.SIG_DFL for handler in f.handlers.values()))

    def test_01_both_admissions_reject_before_claim_or_private_capture(self):
        for phase in ('BINDER', 'STATE'):
            mutations = ['accepted','review-run','open-bool','source-pin','runner-pin','manifest-pin',
                'task-pin','authorization-pin','approval','approval-run','python-pin','already-attempted']
            if phase == 'STATE': mutations += ['bindings-pin','approval-owner']
            for mutation in mutations:
                with self.subTest(phase=phase, mutation=mutation):
                    f = self.fixture(phase, mutation=mutation)
                    with self.assertRaises((ValueError, FileExistsError)): f.run()
                    self.assertEqual(f.calls, [])
                    attempt = f.module.E/(phase+'-ATTEMPT.json')
                    if mutation == 'already-attempted': self.assertEqual(json.loads(attempt.read_bytes()), {'preserve':True})
                    else: self.assertFalse(attempt.exists())
                    self.assertFalse((f.module.O/('.private-'+phase.lower()+'-stdout')).exists())
        f = self.fixture()
        with self.assertRaises(ValueError): f.run('UNKNOWN')
        self.assertEqual(f.calls, []); self.assertFalse((f.module.E/'UNKNOWN-ATTEMPT.json').exists())

    def test_02_durable_single_claim_second_admission_and_last_cancel_cut(self):
        for phase in ('BINDER', 'STATE'):
            f = self.fixture(phase); self.assertEqual(f.run(), 0)
            r = f.receipt(); self.safe(f, r)
            self.assertTrue(r['closed']); self.assertEqual(r['childExitCode'], 0)
            self.assertIsNotNone(r['result']); self.assertEqual(len(f.calls), 1)
            self.assertEqual(f.events[:4], [('admission',1),('put',phase+'-ATTEMPT.json'),('admission',2),('dispatch',1)])
            attempt = (f.module.E/(phase+'-ATTEMPT.json')).read_bytes()
            with self.assertRaises(FileExistsError): f.run()
            self.assertEqual((f.module.E/(phase+'-ATTEMPT.json')).read_bytes(), attempt)
            self.assertEqual(len(f.calls), 1)
            modes = ['drift-source','drift-manifest','drift-task','drift-authorization','drift-review',
                'drift-approval','cancel-before','cancel-after-admission']
            if phase == 'STATE': modes.append('drift-bindings')
            for mode in modes:
                with self.subTest(phase=phase, mode=mode):
                    f = self.fixture(phase, mode); self.assertEqual(f.run(), 1)
                    r=f.receipt();self.safe(f,r)
                    self.assertFalse(r['childStarted']); self.assertEqual(f.calls, [])
                    self.assertTrue((f.module.E/(phase+'-ATTEMPT.json')).exists()); self.assertIsNone(r['result'])

    def test_03_deadlines_signals_term_then_force_and_unknown_drain_never_publish(self):
        for phase in ('BINDER','STATE'):
            for mode in ('timeout-term','timeout-force','drain-unproven','cancel-hup','cancel-int','cancel-term'):
                with self.subTest(phase=phase,mode=mode):
                    f=self.fixture(phase,mode);self.assertEqual(f.run(),1)
                    r=f.receipt();self.safe(f,r)
                    self.assertEqual(f.terms,1);self.assertIsNone(r['result'])
                    self.assertFalse((f.module.E/(phase+'-PROJECTION.json')).exists())
                    forced=mode in ('timeout-force','drain-unproven')
                    self.assertEqual(r['forcedKill'],forced);self.assertEqual(f.kills,int(forced))
                    self.assertEqual(r['closed'],mode!='drain-unproven')
                    self.assertEqual(r['cancelled'],mode.startswith('cancel-'))
                    self.assertEqual(r['timedOut'],not mode.startswith('cancel-'))
                    self.assertEqual(f.waits[-2:],[10,3])
                    budget=f.module.SPECS[phase][2]
                    self.assertLessEqual(f.clock,budget+13.000001)
                    if mode=='drain-unproven': self.assertEqual(r['failure'],'OUTER_CLOSURE_UNKNOWN')

    def test_04_phase_schema_finite_values_and_child_exit_agree(self):
        for phase in ('BINDER','STATE'):
            f=self.fixture(phase,'refused');self.assertEqual(f.run(),1)
            r=f.receipt();self.safe(f,r);self.assertTrue(r['closed']);self.assertIsNotNone(r['result'])
            self.assertEqual(json.loads((f.module.E/(phase+'-PROJECTION.json')).read_bytes())['status'],'REFUSED')
            for mode in ('wrong-run','wrong-owner','extra-raw','nested-raw','bool-count','not-closed',
                         'unknown','bad-code','duplicate-key','success-exit-one','refused-exit-zero'):
                with self.subTest(phase=phase,mode=mode):
                    f=self.fixture(phase,mode);self.assertEqual(f.run(),1)
                    r=f.receipt();self.safe(f,r);self.assertTrue(r['closed']);self.assertIsNone(r['result'])
                    self.assertFalse((f.module.E/(phase+'-PROJECTION.json')).exists())

    def test_05_failures_keep_independent_closed_finite_receipt(self):
        for phase in ('BINDER','STATE'):
            for mode in ('invalid-json','publication-failure','stderr-present','popen-failure'):
                with self.subTest(phase=phase,mode=mode):
                    f=self.fixture(phase,mode);self.assertEqual(f.run(),1)
                    r=f.receipt();self.safe(f,r);self.assertIsNone(r['result'])
                    self.assertEqual(r['closed'],mode!='popen-failure')
                    self.assertEqual(r['childStarted'],mode!='popen-failure')
                    self.assertFalse((f.module.E/(phase+'-PROJECTION.json')).exists())
                    if mode!='stderr-present': self.assertEqual(r['failure'],'CONTROLLER_OR_PUBLICATION_FAILED')


if __name__ == '__main__': unittest.main(verbosity=2)

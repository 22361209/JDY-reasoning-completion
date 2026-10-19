"""Six production-launcher integration groups, all boundaries synthetic.

The real admission, private copy/seal, main, Maven process management, durable
writer and CLI run. Native/JDBC/validator/subprocess boundaries never fall back
to real I/O. Original Java34, existing projection tests and old suites do not run.
"""
import contextlib
import copy
import importlib.util
import io
import json
import os
import pathlib
import signal
import stat
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/java106-fresh.py'
RUN_ID = '1e70b110ef0647d08584a0a24a46facd'
PORTS = {'pg': 54273, 'redis': 63273}
COUNTS = {'suites': 8, 'tests': 34, 'failures': 0, 'errors': 0, 'skipped': 0}
SECRET = 'SYNTHETIC_SECRET_MUST_NEVER_BE_PUBLIC'
METHODS = json.loads((ROOT / 'inputs/ORIGINAL-SOURCES.json').read_text())['methods']


def put(path, value):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    data = value if isinstance(value, bytes) else value.encode() if isinstance(value, str) else (json.dumps(value) + '\n').encode()
    path.write_bytes(data)
    path.chmod(0o600)
    return path


class Harness:
    """Real launcher calls; synthetic files/processes and exact event ordering."""
    def __init__(self, case, scenario='success', receipt_change=None):
        self.case, self.scenario, self.receipt_change = case, scenario, receipt_change
        self.events, self.popen_calls, self.kill_calls = [], [], []
        self.probe_pin_checks, self.health_checks = 0, 0
        self.current_write = None
        self.stderr, self.stdout = io.StringIO(), io.StringIO()
        temp = tempfile.TemporaryDirectory(prefix='a119-fresh-launcher-contract-', dir='/private/tmp')
        case.addCleanup(temp.cleanup)
        self.base = pathlib.Path(temp.name).resolve()
        self.root, self.output, self.owned = self.base/'package', self.base/'output', self.base/'owned'
        self.public = self.output/'actual'
        self.root.mkdir(mode=0o700); self.output.mkdir(mode=0o700)
        spec = importlib.util.spec_from_file_location('fresh_launcher_'+self.base.name.replace('-', '_'), SCRIPT)
        self.m = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.m)
        m = self.m
        self.source_root = self.base/'sources'
        java = put(self.source_root/'backend/src/Fake.java', 'synthetic source, not executed\n')
        wrapper = put(self.source_root/'backend/.mvn/wrapper/maven-wrapper.properties', 'synthetic wrapper\n')
        artifact = put(self.source_root/'repository/fake.jar', b'synthetic offline artifact\n')
        template = put(self.source_root/'runtime-template', 'synthetic runtime\n')
        self.helper = put(self.root/'scripts/jdbc_proof.py', '# synthetic boundary module\n')
        self.probe_files = {key: put(self.root/'jdbc'/name, 'synthetic '+name+'\n') for key,name in {
            'source':'Proof.java','class':'Proof.class','java':'java-bin','javac':'javac-bin',
            'jvm':'libjvm.dylib','javaLibrary':'libjava.dylib','modules':'modules','pgjdbc':'driver.jar'}.items()}
        self.probe_files['helper'] = self.helper
        self.probe_pins = {key:m.pin(path) for key,path in self.probe_files.items()}
        put(self.root/'jdbc/MANIFEST.json', {'pins': self.probe_pins})
        self.closure = {'backendRoot': str(self.source_root/'backend'), 'repositoryRoot': str(self.source_root/'repository'),
            'backend': [m.pin(java), m.pin(wrapper)], 'repository': [m.pin(artifact)],
            'toolFiles': [], 'runtimeTemplate': m.pin(template)}
        self.source = {'methods': copy.deepcopy(METHODS), 'files': [m.pin(java)]}
        self.external = {'docker': {'socket': m.DOCKER_HOST}}
        for name, value in [('CLOSURE', self.closure), ('ORIGINAL-SOURCES', self.source), ('EXTERNAL', self.external),
            ('NATIVE-TOOLS', {'files': [], 'pythonExecutable': str(pathlib.Path(sys.executable).resolve())}),
            ('BASELINE', {'expected_inventory': {'containers': ['old-container'], 'volumes': ['old-volume'], 'networks': ['old-network']}}),
            ('ERROR-CODES', {'codes': ['JDBC_PROBE_COMPLETE_CLOSED_REQUIRED', 'CODEX_CANCELLED_RETAIN',
                'CHILD_NOT_STARTED_RETAIN', 'ORIGINAL_METHODS_FAILED_RETAIN', 'CHILD_CANCELLED_OR_TIMED_OUT_RETAIN',
                'CHILD_GROUP_REMAINS_RETAIN', 'OUTPUT_FD_REMAINS_RETAIN', 'INPUT_PIN_DRIFT',
                'SOURCE_TOOL_DRIFT', 'PRIVATE_LAUNCH_INPUT_DRIFT', 'EXACT_CLEANUP_RECEIPT_REQUIRED']})]:
            put(self.root/'inputs'/(name+'.json'), value)
        put(self.output/'evidence/READONLY-PREFLIGHT.json', {'runId': RUN_ID, 'status': 'READY',
            'oldResourcesPreserved': True, 'originalWritten': False})
        # Only the authority proposal fixture is substituted; admit and all
        # source/private tree verification below are the actual production code.
        with mock.patch.object(m, 'pin', return_value={'path': '/synthetic', 'realpath': '/synthetic', 'sha256': 'a'*64}), \
             mock.patch.object(m, 'read_json', return_value={'pins':copy.deepcopy(self.probe_pins)}):
            self.plan = m.proposal()
        self.plan.update(owned=str(self.owned), claimDirectory=str(self.owned)+'-approval', publicOutput=str(self.public))
        self.plan['inputs'] = {name: m.pin(path) for name, path in {
            'closure': self.root/'inputs/CLOSURE.json', 'originalSources': self.root/'inputs/ORIGINAL-SOURCES.json',
            'jdbcProof': self.helper, 'jdbcManifest':self.root/'jdbc/MANIFEST.json'}.items()}
        self.plan['inputs'].update(copy.deepcopy(self.probe_pins))
        self.proposal_file = put(self.base/'proposal.json', self.plan)
        self.approval = {'status': 'APPROVED', 'task': 'A119_JAVA', 'runId': RUN_ID,
            'approvalId': 'SYNTHETIC_ONLY', 'proposalSha256': m.pin(self.proposal_file)['sha256'],
            'budget': copy.deepcopy(self.plan['budget']), 'oneRun': True, 'formalWrites': False,
            'executionMode': m.EXECUTION_MODE, 'operator': 'codex', 'humanReadyClaim': False,
            'ownerRunId': RUN_ID, 'freshOrdinaryBridgeApproved': True, 'oldFailureResourcesPreserved': True,
            'retainedSubstrateReuseApproved': False, **{key: True for key in m.AUTH_FLAGS}}
        self.approval_file = put(self.base/'approval.json', self.approval)
        self.private = {'JDY_DB_URL': 'jdbc:postgresql://127.0.0.1:54273/a119_owned',
            'JDY_DB_USERNAME': 'isolatedrole', 'JDY_DB_PASSWORD': SECRET,
            'JDY_REDIS_HOST': '127.0.0.1', 'JDY_REDIS_PORT': '63273'}
        self.native = None
        self.real_write, self.real_fsync = m.write_new, os.fsync
        self.handlers = {n: object() for n in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
        self.initial_handlers = dict(self.handlers)
        self.native_module = types.ModuleType('fresh_native')
        self.jdbc_module = types.ModuleType('jdbc_proof')
        self.projection_module = types.ModuleType('public_projection')
        harness = self

        class Native:
            def __init__(self, external, api):
                harness.events.append('native-created'); harness.native = self; self.api = api
                self.database_proof = {'database': 'a119_owned', 'user': 'isolatedrole', 'databaseOid': '16384', 'systemIdentifier': 'synthetic-system'}
                self.public_provision = {'runId': RUN_ID, 'networkInternal': False, 'syntheticOnly': True}
                self.cleanup_authorized = self.probe_closed = self.maven_closed = False
            def provision(self):
                harness.events.append('provision')
                if scenario == 'provision_failure': raise RuntimeError(SECRET)
                return dict(harness.private)
            def assert_healthy(self):
                harness.health_checks += 1; harness.events.append('native-health-'+str(harness.health_checks))
                self.api.assert_active()
                if harness.health_checks == 2 and scenario == 'final_native_drift': raise RuntimeError(SECRET)
                if harness.health_checks == 2 and scenario == 'final_cancel': m.CANCELLED = True
                if harness.health_checks == 1 and scenario == 'final_private_drift':
                    (harness.owned/'repository/fake.jar').write_bytes(b'changed synthetic artifact')
                if harness.health_checks == 1 and scenario == 'final_source_drift':
                    harness.helper.write_text('# changed synthetic helper\n')
            def cleanup(self):
                harness.events.append('cleanup')
                case.assertTrue(self.cleanup_authorized and self.probe_closed and self.maven_closed)
                case.assertIn('predelete-directory-fsync', harness.events)
                case.assertLess(harness.events.index('predelete-directory-fsync'), harness.events.index('cleanup'))
                case.assertIn('strict', harness.events)
                self.api.assert_active()
                if scenario == 'cleanup_failure': raise RuntimeError(SECRET)
                return dict(exactOwnerVerified=True, resourcesRemaining=0, privateCredentialsRemoved=True,
                    preexistingResourcesPreserved=True, portsClosed=True)
        self.native_module.Native = Native
        self.jdbc_module.run_probe = self.probe
        self.jdbc_module.verify_probe_inputs = self.verify_probe
        self.projection_module.validated_projection = self.project

    def verify_probe(self, api, plan):
        self.probe_pin_checks += 1; self.events.append('probe-pins-'+str(self.probe_pin_checks))
        for pin in self.probe_pins.values():
            self.m.require(self.m.pin(pin['path'])['sha256'] == pin['sha256'], 'SYNTHETIC_PROBE_PIN_DRIFT')
        if self.probe_pin_checks == 2 and self.scenario.startswith('final_probe_'):
            slot = {'final_probe_source': 'source', 'final_probe_class': 'class', 'final_probe_driver': 'pgjdbc', 'final_probe_java': 'java'}[self.scenario]
            self.probe_files[slot].write_bytes(b'changed synthetic probe input')

    def probe(self, native, private, api, plan):
        self.events.append('probe'); self.case.assertEqual(private['JDY_DB_PASSWORD'], SECRET)
        if self.scenario in {'probe_failure', 'probe_timeout'}: raise RuntimeError(SECRET)
        if self.scenario == 'probe_signal': self.handlers[signal.SIGTERM](signal.SIGTERM, None)
        value = dict(status='VERIFIED', runId=RUN_ID, positiveConnections=1, negativeConnections=1,
            negativeSqlstate='28P01', redisPing='PONG', helperChildClosed=True,
            processGroupEmpty=True, outputDescriptorsClosed=True, unknown=False,
            databaseIdentity=dict(native.database_proof), inputPins=copy.deepcopy(self.probe_pins), elapsedSeconds=0.01)
        if self.receipt_change: self.receipt_change(value)
        self.events.append('probe-return'); return value

    def project(self, reports, started, source, run, proposal_hash):
        self.events.append('strict')
        self.case.assertEqual(reports, self.owned/'backend/target/surefire-reports')
        self.case.assertEqual(source, self.root/'inputs/ORIGINAL-SOURCES.json')
        self.case.assertEqual((run, proposal_hash), (RUN_ID, self.approval['proposalSha256']))
        self.case.assertIn('group-closed', self.events); self.case.assertIn('outputs-closed', self.events)
        if self.scenario == 'projection_failure': raise ValueError(SECRET)
        return {'runId': run, 'proposalSha256': proposal_hash, 'counts': dict(COUNTS),
            'cases': [{'className': k, 'methodName': v, 'status': 'passed'} for k, values in METHODS.items() for v in values],
            'syntheticOnly': True}

    def popen(self, args, **kwargs):
        self.events.append('maven-popen'); self.popen_calls.append((args, kwargs))
        self.case.assertIn('probe-return', self.events)
        self.case.assertEqual(kwargs['cwd'], self.owned/'backend')
        self.case.assertTrue(kwargs['start_new_session'])
        self.case.assertNotIn(SECRET, repr(args))
        self.case.assertEqual(kwargs['env']['JDY_DB_PASSWORD'], SECRET)
        harness = self
        class Process:
            pid = 48291
            returncode = None
            waits = 0
            def poll(self): return self.returncode
            def wait(self, timeout):
                self.waits += 1; harness.events.append('maven-wait-'+str(self.waits))
                if self.waits == 1 and harness.scenario == 'maven_timeout':
                    raise harness.m.subprocess.TimeoutExpired(args, timeout)
                if self.waits == 1 and harness.scenario == 'maven_signal':
                    harness.handlers[signal.SIGTERM](signal.SIGTERM, None)
                self.returncode = -15 if self.waits > 1 else 1 if harness.scenario == 'maven_nonzero' else 0
                return self.returncode
        return Process()

    def command(self, args, **kwargs):
        if args[:2] == ['/usr/bin/pgrep', '-g']:
            self.case.assertEqual(args[2], '48291'); self.events.append('group-check')
            if self.scenario == 'maven_open_group': return types.SimpleNamespace(returncode=0, stdout='48292\n', stderr='')
            self.events.append('group-closed')
        elif args[:2] == ['/usr/sbin/lsof', '-nP']:
            self.case.assertEqual(args[2:], [str(self.owned/'maven.stdout.log'), str(self.owned/'maven.stderr.log')])
            self.events.append('outputs-check')
            if self.scenario == 'maven_open_output': return types.SimpleNamespace(returncode=0, stdout='synthetic writer\n', stderr='')
            self.events.append('outputs-closed')
        else: raise AssertionError('REAL_OR_UNEXPECTED_COMMAND_BLOCKED')
        return types.SimpleNamespace(returncode=1, stdout='', stderr='')

    def signal_handler(self, number, handler):
        previous = self.handlers[number]; self.handlers[number] = handler; return previous

    def fsync(self, fd):
        is_directory = stat.S_ISDIR(os.fstat(fd).st_mode)
        if self.current_write == self.public/'predelete-proof.json':
            if self.scenario == ('predelete_dir_fsync' if is_directory else 'predelete_file_fsync'):
                raise OSError(SECRET)
            self.real_fsync(fd)
            self.events.append('predelete-directory-fsync' if is_directory else 'predelete-file-fsync')
            if is_directory and self.scenario == 'predelete_cancel': self.m.CANCELLED = True
            return
        if self.current_write == self.public/'result.json' and self.scenario == 'result_fsync': raise OSError(SECRET)
        self.real_fsync(fd)

    def write(self, path, value):
        old = self.current_write; self.current_write = pathlib.Path(path)
        try:
            self.real_write(path, value)
            self.events.append('write:'+pathlib.Path(path).name)
        finally: self.current_write = old

    @contextlib.contextmanager
    def patched(self):
        m = self.m
        with contextlib.ExitStack() as stack:
            prior_umask = os.umask(0o077)
            stack.callback(os.umask, prior_umask)
            stack.enter_context(mock.patch.multiple(m, ROOT=self.root, OWNED=self.owned, OUTPUT=self.output,
                PUBLIC=self.public, CANCELLED=False, ACTIVE_NATIVE=None))
            stack.enter_context(mock.patch.object(m, 'proposal', return_value=copy.deepcopy(self.plan)))
            stack.enter_context(mock.patch.object(m, 'write_new', side_effect=self.write))
            stack.enter_context(mock.patch.object(m.os, 'fsync', side_effect=self.fsync))
            stack.enter_context(mock.patch.object(m, 'command', side_effect=self.command))
            stack.enter_context(mock.patch.object(m, 'child_identity', return_value={'pid':48291,'pgid':48291,'psStartedAt':'SYNTHETIC_START'}))
            stack.enter_context(mock.patch.object(m.subprocess, 'Popen', side_effect=self.popen))
            stack.enter_context(mock.patch.object(m.subprocess, 'run', side_effect=AssertionError('REAL_SUBPROCESS_FORBIDDEN')))
            stack.enter_context(mock.patch.object(m.os, 'killpg', side_effect=lambda pid, sig: self.kill_calls.append((pid,sig))))
            stack.enter_context(mock.patch.object(m.signal, 'signal', side_effect=self.signal_handler))
            stack.enter_context(mock.patch.dict(sys.modules, {'fresh_native':self.native_module,
                'jdbc_proof':self.jdbc_module,'public_projection':self.projection_module}))
            stack.enter_context(contextlib.redirect_stdout(self.stdout)); stack.enter_context(contextlib.redirect_stderr(self.stderr))
            yield

    def run(self):
        with self.patched(): self.exit_code = self.m.cli(['--execute-approved-once',str(self.proposal_file),str(self.approval_file)])
        self.case.assertEqual(self.handlers,self.initial_handlers)
        self.case.assertNotIn(SECRET,self.stdout.getvalue()+self.stderr.getvalue())
        for path in self.public.glob('*.json'):
            self.case.assertNotIn(SECRET,path.read_text())
        return self

    def failure(self):
        self.case.assertEqual(self.exit_code,1)
        self.case.assertNotIn('ORIGINAL_34_EXECUTED_REPORTS_VALIDATED',self.stdout.getvalue())
        self.case.assertEqual(json.loads(self.stderr.getvalue())['status'],'REFUSED_OR_RETAINED')
        return self


class FreshLauncherContracts(unittest.TestCase):
    def test_01_exact_fresh_admission_claim_and_original_auth_exceptions(self):
        valid=Harness(self)
        with valid.patched():
            p,a,*_=valid.m.admit(valid.proposal_file,valid.approval_file)
            self.assertEqual(p['budget']['newPgContainers'],1);self.assertEqual(p['budget']['newBridgeNetworks'],1)
            self.assertFalse(p['retainedSubstrateReuse']);self.assertFalse(a['humanReadyClaim'])
        self.assertFalse(valid.owned.exists());self.assertFalse(pathlib.Path(str(valid.owned)+'-approval').exists())
        changes=[lambda a,k=k:a.update({k:False}) for k in valid.m.AUTH_FLAGS]
        changes += [lambda a:a.update(runId='ce81d7bc90e54ab387bb1dfa79ffeb67'),
            lambda a:a.update(ownerRunId='ce81d7bc90e54ab387bb1dfa79ffeb67'),
            lambda a:a.update(retainedSubstrateReuseApproved=True),lambda a:a.update(freshOrdinaryBridgeApproved=False)]
        for index,change in enumerate(changes):
            with self.subTest(approval=index):
                h=Harness(self);change(h.approval);put(h.approval_file,h.approval)
                with h.patched(),self.assertRaises(RuntimeError):h.m.admit(h.proposal_file,h.approval_file)
                self.assertFalse(h.owned.exists())
        h=Harness(self);changed=copy.deepcopy(h.plan);changed['ports']={'pg':54278,'redis':63278};put(h.proposal_file,changed)
        h.approval['proposalSha256']=h.m.pin(h.proposal_file)['sha256'];put(h.approval_file,h.approval)
        with h.patched(),self.assertRaisesRegex(RuntimeError,'EXACT_PROPOSAL'):h.m.admit(h.proposal_file,h.approval_file)
        for slot in ['private','claim','dangling_claim']:
            with self.subTest(occupied=slot):
                h=Harness(self);target=h.owned if slot=='private' else pathlib.Path(str(h.owned)+'-approval')
                target.symlink_to(h.base/'missing') if slot=='dangling_claim' else target.mkdir(mode=0o700)
                with h.patched(),self.assertRaisesRegex(RuntimeError,'ONE_USE'):h.m.admit(h.proposal_file,h.approval_file)

    def test_02_actual_main_orders_closed_probe_maven_projection_proof_cleanup(self):
        h=Harness(self).run();self.assertEqual(h.exit_code,0,h.stderr.getvalue());self.assertEqual(len(h.popen_calls),1)
        ordered=['provision','probe','probe-return','maven-popen','group-closed','outputs-closed','strict',
                 'predelete-file-fsync','predelete-directory-fsync','cleanup','write:result.json']
        self.assertEqual([h.events.index(x) for x in ordered],sorted(h.events.index(x) for x in ordered))
        args,kw=h.popen_calls[0]
        self.assertEqual(next(a for a in args if a.startswith('-Dtest=')),'-Dtest='+','.join(METHODS))
        self.assertEqual((len(METHODS),sum(map(len,METHODS.values()))),(8,34))
        for arg in ['-o','-B','-ntp','-DforkCount=1','-DreuseForks=true','-Dsurefire.rerunFailingTestsCount=0',
                    '-DfailIfNoTests=true','-Djunit.jupiter.execution.parallel.enabled=false']:self.assertIn(arg,args)
        self.assertFalse(any('reportsDirectory' in a or 'skipTests' in a for a in args));self.assertEqual(args[-1],'test')
        self.assertEqual((h.root/'inputs/ORIGINAL-SOURCES.json').read_text(),json.dumps(h.source)+'\n')
        self.assertEqual((ROOT/'scripts/public_projection.py').read_bytes(),
            (ROOT.parent/'a224-real-a119-java106/scripts/public_projection.py').read_bytes())
        result=json.loads((h.public/'result.json').read_text());self.assertFalse(result['originalWholeAccepted'])
        self.assertEqual(result['projection']['counts'],COUNTS);self.assertEqual(len(result['projection']['cases']),34)
        self.assertEqual(h.kill_calls,[])

    def test_03_probe_failure_unknown_timeout_or_open_group_never_starts_maven(self):
        variants=[('positive_bool',lambda r:r.update(positiveConnections=True)),
            ('negative_bool',lambda r:r.update(negativeConnections=True)),
            ('raw_extra',lambda r:r.update(raw=SECRET)),('wrong_run',lambda r:r.update(runId='a'*32)),
            ('wrong_status',lambda r:r.update(status='PARTIAL')),('connection_count',lambda r:r.update(positiveConnections=2)),
            ('network_error',lambda r:r.update(negativeSqlstate='08001')),('redis',lambda r:r.update(redisPing='ERR')),
            ('unknown',lambda r:r.update(unknown=True)),('missing',lambda r:r.pop('outputDescriptorsClosed')),
            ('elapsed_bool',lambda r:r.update(elapsedSeconds=True)),('elapsed_nan',lambda r:r.update(elapsedSeconds=float('nan'))),
            ('wrong_pins',lambda r:r.update(inputPins={}))]
        variants += [(key,lambda r,k=key:r.update({k:False})) for key in
                     ['helperChildClosed','processGroupEmpty','outputDescriptorsClosed']]
        for name,change in variants:
            with self.subTest(receipt=name):
                h=Harness(self,receipt_change=change).run().failure()
                self.assertIn('probe-return',h.events,h.stderr.getvalue())
                self.assertEqual(h.popen_calls,[]);self.assertNotIn('strict',h.events);self.assertNotIn('cleanup',h.events)
        for scenario in ['provision_failure','probe_failure','probe_timeout','probe_signal']:
            with self.subTest(failure=scenario):
                h=Harness(self,scenario).run().failure();self.assertEqual(h.popen_calls,[]);self.assertNotIn('cleanup',h.events)
                self.assertIn('provision' if scenario=='provision_failure' else 'probe',h.events,h.stderr.getvalue())

    def test_04_last_dispatch_rechecks_live_control_source_private_and_native(self):
        for scenario in ['final_source_drift','final_private_drift','final_probe_source','final_probe_class',
                         'final_probe_driver','final_probe_java','final_native_drift','final_cancel']:
            with self.subTest(scenario=scenario):
                h=Harness(self,scenario).run().failure()
                self.assertIn('probe-return',h.events);self.assertEqual(h.popen_calls,[])
                self.assertNotIn('strict',h.events);self.assertNotIn('cleanup',h.events)
                self.assertEqual(h.kill_calls,[])

    def test_05_maven_or_projection_failure_retains_after_independent_drain(self):
        for scenario in ['maven_nonzero','maven_timeout','maven_signal','maven_open_group','maven_open_output','projection_failure']:
            with self.subTest(scenario=scenario):
                h=Harness(self,scenario).run().failure();self.assertEqual(len(h.popen_calls),1)
                self.assertNotIn('cleanup',h.events)
                if scenario in ['maven_timeout','maven_signal']:
                    self.assertEqual(h.kill_calls,[(48291,signal.SIGTERM)])
                if scenario not in ['maven_open_group','maven_open_output']:
                    self.assertIn('group-closed',h.events);self.assertIn('outputs-closed',h.events)
                if scenario!='projection_failure':self.assertNotIn('strict',h.events)

    def test_06_durable_predelete_and_final_publication_failures_never_forge_pass(self):
        for scenario in ['predelete_file_fsync','predelete_dir_fsync','predelete_cancel','cleanup_failure','result_fsync']:
            with self.subTest(scenario=scenario):
                h=Harness(self,scenario).run().failure();self.assertEqual(len(h.popen_calls),1)
                self.assertIn('strict',h.events)
                if scenario.startswith('predelete_'):
                    self.assertNotIn('cleanup',h.events)
                    self.assertFalse(h.native.cleanup_authorized or h.native.probe_closed or h.native.maven_closed)
                else:self.assertIn('cleanup',h.events)
                if scenario=='result_fsync':
                    self.assertTrue((h.public/'predelete-proof.json').is_file())
                    self.assertEqual(json.loads(h.stderr.getvalue())['nativeCleanup'],'not_inferred_from_failure')


if __name__ == '__main__':
    unittest.main(verbosity=2)

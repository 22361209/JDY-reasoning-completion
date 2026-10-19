"""Only new selector, phase, report/privacy and closure seams; no native/JVM/Maven."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE/file)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value); return value


r = module('resume_under_test','runner.py')
g = module('fork_under_test','fork_guard.py')
METHODS = json.loads((r.FRESH/'inputs/ORIGINAL-SOURCES.json').read_bytes())['methods']


class ResumeSeams(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='maven-recovery-tests-',dir=r.E)
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def report(self, errors=0, text='', tmp=None):
        root = ET.Element('testsuite',name=r.SELECTOR.split('#')[0],tests='1',failures='0',errors=str(errors),skipped='0')
        props = ET.SubElement(root,'properties')
        ET.SubElement(props,'property',name='java.io.tmpdir',value=str(tmp or self.root/'tmp'))
        ET.SubElement(props,'property',name='JDY_DB_PASSWORD',value='DO_NOT_EXPORT_SECRET')
        case = ET.SubElement(root,'testcase',name=r.SELECTOR.split('#')[1],classname=r.SELECTOR.split('#')[0])
        if errors:ET.SubElement(case,'error',type='java.lang.IllegalArgumentException',message='DO_NOT_EXPORT_SECRET').text=text
        path = self.root/('TEST-'+root.get('name')+'.xml')
        path.write_bytes(ET.tostring(root));path.chmod(0o600);return path

    def test_exact_minimal_and_unchanged_full_selector(self):
        self.assertEqual(r.selector('MINIMAL',METHODS),r.SELECTOR)
        self.assertEqual(r.selector('FULL',METHODS).split(','),list(METHODS))
        self.assertEqual(sum(map(len,METHODS.values())),34)
        self.assertIn('backupAndRestoreCurrentAccountSetKeepsTenantDataAndLogsAccountSet',METHODS[r.SELECTOR.split('#')[0]])
        with self.assertRaises(r.Refused):r.selector('UNSCOPED',METHODS)

    def test_offline_single_fork_no_rerun_or_old_output_binding(self):
        args = r.maven_args('MINIMAL',METHODS)
        for flag in ('-o','-DforkCount=1','-DreuseForks=true','-Djunit.jupiter.execution.parallel.enabled=false','-Dsurefire.rerunFailingTestsCount=0'):
            self.assertEqual(args.count(flag),1)
        self.assertIn('-Dtest='+r.SELECTOR,args)
        self.assertIn('-DargLine=-Djava.io.tmpdir='+str(r.WORK/'tmp/minimal'),args)
        self.assertNotIn(str(r.OLD),json.dumps(args))
        self.assertFalse(any('reportsDirectory' in x for x in args))

    def test_fork_tmp_argument_exact_before_launch_boundary(self):
        tmp = self.root/'tmp'
        self.assertTrue(g.validate_args(['-Djava.io.tmpdir='+str(tmp),'-jar','surefire.jar'],tmp))
        bad = [[],['-jar','x'],['-Djava.io.tmpdir=','-jar','x'],['-Djava.io.tmpdir=/foreign','-jar','x'],
            ['-Djava.io.tmpdir='+str(tmp),'-Djava.io.tmpdir='+str(tmp),'-jar','x'],
            ['-jar','x','-Djava.io.tmpdir='+str(tmp)],['@hidden','-Djava.io.tmpdir='+str(tmp),'-jar','x'],
            ['-javaagent:/foreign','-Djava.io.tmpdir='+str(tmp),'-jar','x']]
        for args in bad:
            with self.subTest(args=args),self.assertRaises(ValueError):g.validate_args(args,tmp)

    def test_phase_claim_is_exclusive_and_new_attempt_bound(self):
        with patch.object(r,'E',self.root):
            r.claim('MINIMAL',{'manifestSha256':'a'*64})
            p=self.root/'maven-recovery-MINIMAL-ATTEMPT.json'
            self.assertEqual(json.loads(p.read_bytes())['attemptId'],r.ATTEMPT)
            with self.assertRaises(FileExistsError):r.claim('MINIMAL',{'manifestSha256':'a'*64})
            self.assertEqual(list(self.root.iterdir()),[p])

    def test_full_requires_strict_minimal_pass(self):
        binding={'manifestSha256':'a'*64}
        release={'approved':True,'attemptId':r.ATTEMPT,'manifestSha256':'a'*64,
            'minimalResultPin':{},'cleanStateResultPin':{}}
        failed={'status':'FAILED','counts':{'suites':1,'tests':1,'failures':0,'errors':1,'skipped':0},'closed':True,'unknown':False}
        with patch.object(r,'json_read',side_effect=[release,failed]),patch.object(r,'pin',return_value={}),patch.object(r,'observation') as observation:
            with self.assertRaisesRegex(r.Refused,'MINIMAL_PASS_REQUIRED'):r.full_release(binding)
            observation.assert_not_called()

    def test_full_release_binds_minimal_and_clean_state_pins(self):
        binding={'manifestSha256':'a'*64}
        release={'approved':True,'attemptId':r.ATTEMPT,'manifestSha256':'a'*64,
            'minimalResultPin':{'sha256':'b'},'cleanStateResultPin':{'sha256':'c'}}
        passed={'status':'PASSED','counts':{'suites':1,'tests':1,'failures':0,'errors':0,'skipped':0},'closed':True,'unknown':False}
        with patch.object(r,'json_read',side_effect=[release,passed]),patch.object(r,'pin',side_effect=[{'sha256':'b'},{'sha256':'c'}]),patch.object(r,'observation') as observation:
            r.full_release(binding);observation.assert_called_once_with('after-minimal-before-full',binding)
        release['cleanStateResultPin']={'sha256':'old'}
        with patch.object(r,'json_read',return_value=release),patch.object(r,'pin',side_effect=[{'sha256':'b'},{'sha256':'c'}]):
            with self.assertRaisesRegex(r.Refused,'FULL_RELEASE_REQUIRED'):r.full_release(binding)

    def test_full_gate_precedes_phase_claim_and_dispatch(self):
        with patch.object(r,'preparation'),patch.object(r,'full_release',side_effect=r.Refused('FULL_RELEASE_REQUIRED')),patch.object(r,'claim') as claim,patch.object(r.subprocess,'Popen') as popen:
            with self.assertRaisesRegex(r.Refused,'FULL_RELEASE_REQUIRED'):r.run_maven('FULL',{}, {})
            claim.assert_not_called();popen.assert_not_called()

    def test_minimal_report_is_exact_one_method_and_tmpdir(self):
        self.report();result=r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')
        self.assertEqual(result['counts'],{'suites':1,'tests':1,'failures':0,'errors':0,'skipped':0})
        self.assertTrue(result['actualForkTmpdirMatches'])
        self.assertNotIn('DO_NOT_EXPORT_SECRET',json.dumps(result))

    def test_report_stale_foreign_and_duplicate_rejected(self):
        path=self.report()
        with self.assertRaisesRegex(r.Refused,'REPORT_FRESHNESS_REFUSED'):
            r.report_projection(self.root,path.stat().st_mtime_ns+1,'MINIMAL',METHODS,self.root/'tmp')
        with self.assertRaisesRegex(r.Refused,'ACTUAL_FORK_TMPDIR_REFUSED'):
            r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'foreign')
        (self.root/'TEST-foreign.xml').write_text('not opened')
        with self.assertRaisesRegex(r.Refused,'REPORT_SET_REFUSED'):
            r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')

    def test_private_report_projection_never_exports_error_or_properties(self):
        self.report(errors=1,text='DO_NOT_EXPORT_SECRET '+r.MARKERS['passwordResetPrefix'])
        value=r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')
        self.assertEqual(value['counts']['errors'],1)
        self.assertEqual(value['exceptions'],['IllegalArgumentException'])
        self.assertEqual(value['markers'],['passwordResetPrefix'])
        self.assertNotIn('DO_NOT_EXPORT_SECRET',json.dumps(value))
        self.assertNotIn('DO_NOT_EXPORT_SECRET',r.finite(r.Refused('DO_NOT_EXPORT_SECRET')))

    def test_minimal_cannot_accept_forged_zero_error_count(self):
        path=self.report(errors=1)
        data=ET.fromstring(path.read_bytes());data.set('errors','0');path.write_bytes(ET.tostring(data))
        with self.assertRaisesRegex(r.Refused,'REPORT_COUNTS_REFUSED'):
            r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')

    def test_symlink_and_unsafe_xml_refused(self):
        path=self.report();data=path.read_bytes();path.unlink()
        actual=self.root/'actual';actual.write_bytes(data);actual.chmod(0o600);path.symlink_to(actual)
        with self.assertRaises(r.Refused):r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')
        path.unlink();path.write_bytes(b'<!DOCTYPE x><testsuite/>');path.chmod(0o600)
        with self.assertRaisesRegex(r.Refused,'REPORT_FRESHNESS_REFUSED'):
            r.report_projection(self.root,0,'MINIMAL',METHODS,self.root/'tmp')

    def test_pom_only_finite_override_contract(self):
        self.assertTrue(r.validate_pom(b'<project><argLine>${argLine}</argLine></project>')['cliArgLineApplicable'])
        for value in (b'<project><systemPropertyVariables><java.io.tmpdir>/foreign</java.io.tmpdir></systemPropertyVariables></project>',
                b'<project><systemPropertiesFile>private.xml</systemPropertiesFile></project>',
                b'<project><argLine>DO_NOT_EXPORT_SECRET</argLine></project>'):
            with self.subTest(value=value),self.assertRaises(r.Refused):r.validate_pom(value)

    def test_private_cache_copy_metadata_and_digest(self):
        source=self.root/'cached.class';source.write_bytes(b'fixed-class');source.chmod(0o600)
        target=self.root/'new/cached.class';expected=r.pin(source)
        self.assertEqual(r.copy_file(source,target,expected,private=True)['sha256'],expected['sha256'])
        self.assertEqual(source.read_bytes(),b'fixed-class')
        source.chmod(0o644)
        with self.assertRaisesRegex(r.Refused,'PRIVATE_METADATA_REFUSED'):
            r.copy_file(source,self.root/'refused.class',expected,private=True)

    def test_timeout_drains_only_proven_child_and_closes_fds(self):
        directory=self.root/'phase';directory.mkdir(mode=0o700)
        proc=Mock(pid=4242);proc.wait.side_effect=[subprocess.TimeoutExpired('private command',1),0]
        proc.poll.side_effect=[None,0]
        identity={'pid':4242,'pgid':4242,'psStartedAt':'fixed'}
        closed=Mock(returncode=1,stdout='')
        with patch.object(r.subprocess,'Popen',return_value=proc),patch.object(r,'child_identity',return_value=identity),patch.object(r,'command',return_value=closed),patch.object(r.os,'killpg') as kill:
            value=r.run_process(['private command'],{'JDY_DB_PASSWORD':'DO_NOT_EXPORT_SECRET'},directory,1,lambda:None)
            self.assertTrue(value['closed']);self.assertTrue(value['cancelledOrTimedOut'])
            kill.assert_called_once_with(4242,signal.SIGTERM)
            self.assertNotIn('DO_NOT_EXPORT_SECRET',json.dumps(value))

    def test_pre_dispatch_refusal_starts_no_child(self):
        directory=self.root/'phase';directory.mkdir(mode=0o700)
        with patch.object(r.subprocess,'Popen') as popen,patch.object(r,'command',return_value=Mock(returncode=1,stdout='')):
            value=r.run_process([],{},directory,1,lambda:(_ for _ in ()).throw(r.Refused('TOOL_CHANGED')))
            popen.assert_not_called()
            self.assertFalse(value['childStarted']);self.assertTrue(value['closed'])
            self.assertEqual(value['failureCode'],'TOOL_CHANGED')

    def test_popen_assignment_defers_cancellation_without_child_signal_mask(self):
        directory=self.root/'phase';directory.mkdir(mode=0o700)
        proc=Mock(pid=4242);proc.poll.side_effect=[None,0];proc.wait.return_value=0
        def popen(*args,**kwargs):
            r.signal.getsignal(signal.SIGTERM)(signal.SIGTERM,None)
            return proc
        with patch.object(r,'CANCELLED',False),patch.object(r.subprocess,'Popen',side_effect=popen),patch.object(r,'command',return_value=Mock(returncode=1,stdout='')),patch.object(r.os,'killpg') as group:
            value=r.run_process([],{},directory,1,lambda:None)
            self.assertTrue(value['childStarted']);self.assertTrue(value['closed'])
            self.assertEqual(value['failureCode'],'CANCELLED_RETAIN')
            proc.terminate.assert_called_once();group.assert_not_called()

    def test_missing_ps_identity_still_terminates_kills_and_waits_direct_child(self):
        directory=self.root/'phase';directory.mkdir(mode=0o700)
        proc=Mock(pid=4242);proc.poll.side_effect=[None,0]
        proc.wait.side_effect=[subprocess.TimeoutExpired('synthetic',20),0]
        with patch.object(r.subprocess,'Popen',return_value=proc),patch.object(r,'child_identity',side_effect=r.Refused('CHILD_IDENTITY_UNKNOWN')),patch.object(r,'command',return_value=Mock(returncode=1,stdout='')),patch.object(r.os,'killpg') as group:
            value=r.run_process([],{},directory,1,lambda:None)
            self.assertTrue(value['childStarted']);self.assertTrue(value['closed'])
            self.assertEqual(value['failureCode'],'CHILD_IDENTITY_UNKNOWN')
            proc.terminate.assert_called_once();proc.kill.assert_called_once();group.assert_not_called()

    def test_group_failure_still_checks_output_descriptors_and_keeps_lifecycle(self):
        directory=self.root/'phase';directory.mkdir(mode=0o700)
        proc=Mock(pid=4242);proc.wait.return_value=1;proc.poll.return_value=1
        with patch.object(r.subprocess,'Popen',return_value=proc),patch.object(r,'child_identity',return_value={'pid':4242}),patch.object(r,'command',side_effect=[Mock(returncode=0,stdout='555'),Mock(returncode=1,stdout='')]) as command:
            value=r.run_process([],{},directory,1,lambda:None)
            self.assertTrue(value['childStarted']);self.assertFalse(value['closed']);self.assertEqual(value['exitCode'],1)
            self.assertFalse(value['processGroupEmpty']);self.assertTrue(value['outputDescriptorsClosed']);self.assertEqual(command.call_count,2)

    def test_run_maven_keeps_started_child_when_closure_is_unknown(self):
        work=self.root/'work';work.mkdir(mode=0o700)
        (work/'phases').mkdir(mode=0o700);(work/'tmp').mkdir(mode=0o700)
        m={'mavenWallSeconds':1,'phaseTmpdirs':{'MINIMAL':str(work/'tmp/minimal')}}
        lifecycle={'childStarted':True,'closed':False,'exitCode':1,'processGroupEmpty':False,'outputDescriptorsClosed':True}
        with patch.object(r,'WORK',work),patch.object(r,'preparation'),patch.object(r,'observation'),patch.object(r,'claim'),patch.object(r,'environment',return_value={'JDY_DB_PASSWORD':'synthetic'}),patch.object(r,'run_process',return_value=lifecycle):
            value=r.run_maven('MINIMAL',m,{})
            self.assertTrue(value['childStarted']);self.assertFalse(value['closed']);self.assertEqual(value['exitCode'],1)
            self.assertEqual(value['status'],'FAILED');self.assertTrue(value['unknown'])

    def test_initial_cache_and_full_post_minimal_baseline_are_exact(self):
        work=self.root/'work';work.mkdir(mode=0o700)
        for name in ('classes','test-classes','maven-status'):
            p=work/'backend/target'/name;p.mkdir(parents=True,mode=0o700)
            # mkdir(parents=True) uses default700 only for the final leaf.
            for parent in (work/'backend',work/'backend/target'):parent.chmod(0o700)
            (p/'entry').write_bytes(name.encode());(p/'entry').chmod(0o600)
        m={'cacheDirectories':{'classes':1,'test-classes':1,'maven-status':1}}
        binding={'manifestSha256':'a'*64,'approvalSha256':'b'*64,'reviewSha256':'c'*64}
        settings=work/'settings.xml';settings.write_bytes(b'synthetic');settings.chmod(0o600)
        guard=work/'guard';guard.write_bytes(b'synthetic');guard.chmod(0o700)
        fake_manifest=self.root/'manifest.json';fake_manifest.write_text(json.dumps(m));fake_manifest.chmod(0o600)
        real_json_read=r.json_read
        def json_read(path):
            return {'toolFiles':[]} if path==r.FRESH/'inputs/CLOSURE.json' else real_json_read(path)
        with patch.object(r,'WORK',work),patch.object(r,'E',self.root),patch.object(r,'MANIFEST',fake_manifest),patch.object(r,'json_read',side_effect=json_read):
            original=r.cache_snapshot(m)
            r.put(work/'prepared.json',{'status':'PREPARED','copies':[],'settingsPin':r.pin(settings),
                'forkGuardPin':r.pin(guard),'cache':original,**binding})
            r.preparation(binding,'MINIMAL')
            (work/'backend/target/maven-status/entry').write_bytes(b'new-owned-compile-root')
            with self.assertRaisesRegex(r.Refused,'CACHE_CHANGED'):r.preparation(binding,'MINIMAL')
            updated=r.cache_snapshot(m);baseline=work/'phases/MINIMAL/build-cache.json';baseline.parent.mkdir(parents=True,mode=0o700)
            r.put(baseline,{'attemptId':r.ATTEMPT,'manifestSha256':binding['manifestSha256'],'files':updated})
            r.put(self.root/'maven-recovery-MINIMAL-RESULT.json',{'status':'PASSED','buildCachePin':r.pin(baseline)})
            r.preparation(binding,'FULL')
            (work/'backend/target/classes/entry').write_bytes(b'after-full-release-drift')
            with self.assertRaisesRegex(r.Refused,'CACHE_CHANGED'):r.preparation(binding,'FULL')

    def test_pom_cannot_bypass_fork_guard_or_single_reusable_fork(self):
        for body in ('<jvm>/foreign/bin/java</jvm>','<jdkToolchain><version>21</version></jdkToolchain>',
                '<forkCount>0</forkCount>','<forkCount>2</forkCount>','<reuseForks>false</reuseForks>','<forkMode>never</forkMode>'):
            with self.subTest(body=body),self.assertRaisesRegex(r.Refused,'POM_FORK_OVERRIDE_REFUSED'):
                r.validate_pom(('<project>'+body+'</project>').encode())
        self.assertTrue(r.validate_pom(b'<project><jvm>${jvm}</jvm><forkCount>1</forkCount><reuseForks>true</reuseForks></project>')['forkGuardCannotBeOverridden'])

    def test_incomplete_or_dirty_state_never_allows_minimal_or_full(self):
        with self.assertRaises(r.Refused):r.clean_state({'status':'REFUSED'})
        value={'status':'PROJECTED','classification':'COMPLETE_SEED_ONLY','unknown':False,'nativeStable':True,
            'closed':True,'processGroupEmpty':True,'outputDescriptorsClosed':True,
            'counts':{'flyway':129,'seedUsers':3,'accountSets':1,'businessTables':83,'businessRows':1,'seedCredentialVerified':3},'redisCounts':{'empty':True}}
        with self.assertRaisesRegex(r.Refused,'CLEAN_STATE_REQUIRED'):r.clean_state(value)


if __name__ == '__main__':
    unittest.main(verbosity=2)

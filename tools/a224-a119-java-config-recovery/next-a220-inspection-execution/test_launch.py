"""New wrapper seams only: fake child handles and pure finite projections."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest
from unittest.mock import Mock,patch

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('a220_execution_under_test',HERE/'launch.py')
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)


class Child:
    pid=987654
    def __init__(self):self.returncode=None;self.terminated=False;self.killed=False
    def poll(self):return self.returncode
    def wait(self,timeout=None):self.returncode=0;return 0
    def terminate(self):self.terminated=True
    def kill(self):self.killed=True


def envelope():
    return {'schemaVersion':1,'kind':'A220_TARGETED_FINITE','task':'A220','runId':'a'*32,'status':'FAILED_RETAIN','ok':False,'started':False,'admitted':False,'bodyEntered':False,'closed':False,'unknown':True,
     'actors':{'created':None,'remaining':None},'authentication':{'normalUiLogins':None,'loginSubmissions':None,'voidSubmissions':None,'humanLogins':None,'apiPasswordSubmissions':None,'operatorFailed':None},
     'matrix':{'count':None,'passed':0,'exact28':False,'rows':[]},'nativeCleanup':{'closed':None,'containerCount':None,'volumeCount':None,'networkRemoved':False},
     'leafCleanup':{'clientsClosed':None,'unknownWrite':None,'recoveryFailed':None,'ownedRolesRemoved':None,'fixtureCount':None,'fixturesOk':False,'privateInputsRemoved':False,'privateInputsRetained':False},
     'error':'DOCUMENT_TARGET_FAILED','fullRuns':0,'automaticRetries':0,'privateRawContentExported':False}


class WrapperSeams(unittest.TestCase):
    def setUp(self):
        c.CANCELLED=False;self.tmp=tempfile.TemporaryDirectory(prefix='synthetic-',dir=HERE);self.root=Path(self.tmp.name)
    def tearDown(self):self.tmp.cleanup();c.CANCELLED=False

    def test_new_node_projection_group(self):
        p=subprocess.run([str(c.NODE),'--test',str(HERE/'test_projection.mjs')],capture_output=True,text=True,timeout=20,env={'PATH':'/usr/bin:/bin','LANG':'C'})
        self.assertEqual(p.returncode,0,p.stdout+p.stderr)

    def test_template_and_extra_scope_refuse_before_dispatch(self):
        value=json.loads((HERE/'SPEC-TEMPLATE-NOT-AUTHORIZED.json').read_bytes())
        with self.assertRaises(c.Refused):c.validate_spec(value)
        value.update(status='AUTHORIZED_SINGLE_ATTEMPT',runId='a'*32,readyPath='/synthetic/ready',outputRoot='/synthetic/root',preflightReviewPath='/synthetic/review')
        self.assertEqual(c.validate_spec(value)['task'],'A220')
        for mutate in (lambda r:r.update(task='A142'),lambda r:r.update(maximumSeconds=1901),lambda r:r.update(extraApproval=True)):
            changed=copy.deepcopy(value);mutate(changed)
            with self.assertRaises(c.Refused):c.validate_spec(changed)

    def test_exact_vm_entry_and_clean_environment(self):
        args=c.arguments('/synthetic/spec.json');self.assertEqual(args,[str(c.NODE),'--experimental-vm-modules',str(HERE/'bootstrap.mjs'),'--spec','/synthetic/spec.json'])
        with patch.dict(os.environ,{'NODE_OPTIONS':'SYNTHETIC_PRIVATE_SENTINEL','JAVA_TOOL_OPTIONS':'SYNTHETIC_PRIVATE_SENTINEL'}):
            self.assertNotIn('SYNTHETIC_PRIVATE_SENTINEL',json.dumps(c.environment()))

    def test_claim_is_single_use_and_source_pin_drift_refuses(self):
        file=self.root/'claim.json';c.put(file,{'attempts':1})
        self.assertEqual(file.stat().st_mode&0o777,0o600)
        with self.assertRaises(FileExistsError):c.put(file,{'attempts':2})
        original=c.pin(file);file.write_text('{"attempts":2}')
        with self.assertRaises(c.Refused):c.check_pin(original)

    def process(self,child,identity=None,command=None,popen=None):
        with patch.object(c.subprocess,'Popen',side_effect=popen or (lambda *a,**k:child)),patch.object(c.reuse,'child_identity',side_effect=identity or (lambda pid:{'pid':pid,'pgid':pid,'psStartedAt':'synthetic'})),patch.object(c.reuse,'command',side_effect=command or (lambda args:Mock(returncode=1,stdout=''))):
            value=c.run_process(['synthetic-no-exec'],{},self.root,1,lambda:None)
        for name in ('.private-a220-stdout','.private-a220-stderr'):self.assertEqual((self.root/name).stat().st_mode&0o777,0o600)
        return value

    def test_successful_fake_child_has_group_and_descriptor_closure(self):
        value=self.process(Child());self.assertTrue(value['childStarted']);self.assertTrue(value['closed']);self.assertEqual(value['exitCode'],0);self.assertIsNone(value['failureCode'])

    def test_identity_failure_uses_direct_child_handle_then_retains(self):
        child=Child()
        def fail(_):raise OSError('SYNTHETIC_PRIVATE_SENTINEL')
        value=self.process(child,identity=fail)
        self.assertTrue(child.terminated);self.assertTrue(value['childStarted']);self.assertTrue(value['childClosed']);self.assertEqual(value['failureCode'],'A220_PROCESS_UNKNOWN_RETAIN');self.assertNotIn('SYNTHETIC_PRIVATE_SENTINEL',json.dumps(value))

    def test_signal_during_popen_keeps_handle_and_terminates(self):
        child=Child()
        def create(*args,**kwargs):signal.getsignal(signal.SIGTERM)(signal.SIGTERM,None);return child
        value=self.process(child,popen=create)
        self.assertTrue(child.terminated);self.assertTrue(value['childStarted']);self.assertTrue(value['cancelled']);self.assertEqual(value['failureCode'],'A220_CANCELLED_RETAIN')

    def test_group_or_open_descriptor_is_not_closed(self):
        value=self.process(Child(),command=lambda args:Mock(returncode=0,stdout='synthetic remaining handle'))
        self.assertFalse(value['closed']);self.assertFalse(value['processGroupEmpty']);self.assertFalse(value['outputDescriptorsClosed'])

    def test_finite_wire_rejects_private_fields_unknown_codes_and_forged_pass(self):
        self.assertEqual(c.finite_result(envelope(),'a'*32)['status'],'FAILED_RETAIN')
        for change in (lambda r:r.update(tokens=['SYNTHETIC_PRIVATE_SENTINEL']),lambda r:r.update(error='SYNTHETIC_PRIVATE_SENTINEL'),lambda r:r['actors'].update(username='SYNTHETIC_PRIVATE_SENTINEL'),lambda r:r.update(ok=True,status='PASSED'),lambda r:r['authentication'].update(normalUiLogins=27)):
            value=envelope();change(value)
            with self.assertRaises((c.Refused,TypeError)):c.finite_result(value,'a'*32)


if __name__=='__main__':unittest.main(verbosity=2)

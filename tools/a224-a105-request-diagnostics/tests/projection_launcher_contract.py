import contextlib,copy,hashlib,importlib.util,io,json,pathlib,tempfile,unittest
from unittest.mock import patch
SOURCE=pathlib.Path(__file__).resolve().parents[1]/'projection-launch.py'
spec=importlib.util.spec_from_file_location('projection_launcher_tested',SOURCE);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
ALLOWED={'A105_OVERLAPPING_REQUEST_UNKNOWN','UNCLASSIFIED_CODE'}
def valid():
    return {'schemaVersion':1,'task':'A105_REQUEST_FAILURE_DIAGNOSTIC','runId':m.RUN,'status':'PROJECTED_METADATA_ONLY','code':'NONE','unknownFileCount':1,'unknownsOmittedByOutputBound':0,'unknowns':[{'ordinal':1,'receiptId':None,'code':'A105_OVERLAPPING_REQUEST_UNKNOWN'}],'earliestPersistedUnknownOrdinal':1,'rootCauseProven':False,'firstActualUnknownProven':False,'journalOrderOnly':True,'stableInputsVerified':True,'publicLogoutCausallyLinked':False,'cleanupAuthorized':False,'retryAuthorized':False,'oldEvidencePreserved':True}
def raw(d):return json.dumps(d).encode()
class Contract(unittest.TestCase):
    def test_finite_result_and_no_secret_or_cross_run_fields(self):
        d=valid();self.assertEqual(m.validate_projection(raw(d),ALLOWED),d)
        variants=[]
        x=copy.deepcopy(d);x['unknowns'][0]['code']='PASSWORD_LIKE_TEST_SECRET';variants.append(raw(x))
        x=copy.deepcopy(d);x['rawError']='SYNTHETIC_SECRET';variants.append(raw(x))
        x=copy.deepcopy(d);x['unknowns'][0]['receiptId']='foreign:a105:1';variants.append(raw(x))
        variants.append(raw(d)[:-1]+b',"code":"NONE"}')
        x=copy.deepcopy(d);x['earliestPersistedUnknownOrdinal']=True;variants.append(raw(x))
        for b in variants:
            with self.assertRaises(Exception):m.validate_projection(b,ALLOWED)
    def test_refusal_never_contains_partial_results(self):
        d=valid();d.update(status='REFUSED',code='INPUT_SCHEMA_REFUSED',stableInputsVerified=False)
        with self.assertRaises(Exception):m.validate_projection(raw(d),ALLOWED)
        d.update(unknownFileCount=0,unknownsOmittedByOutputBound=0,unknowns=[],earliestPersistedUnknownOrdinal=None)
        self.assertEqual(m.validate_projection(raw(d),ALLOWED),d)
    def execute_synthetic(self,drift=False,timeout=False,pubfail=False):
        with tempfile.TemporaryDirectory(prefix='a105-projection-launch-test-') as tmp:
            base=pathlib.Path(tmp).resolve();root=base/'tools';out=base/'out';e=out/'evidence';root.mkdir();e.mkdir(parents=True)
            (root/'project-unknown.py').write_text('# synthetic child; never executed\n')
            (root/'projection-launch.py').write_bytes(SOURCE.read_bytes())
            protection="def check_protection():\n    return {'syntheticOnly': True}\n"
            if drift:protection="from pathlib import Path\ndef check_protection():\n    p=Path(__file__).parent/'project-unknown.py'\n    p.write_text(p.read_text()+'# changed'+chr(10))\n    return {'syntheticOnly': True}\n"
            (root/'protection.py').write_text(protection)
            enum=base/'enum.json';enum.write_text(json.dumps({'allowedCodeEnum':list(ALLOWED)}))
            freeze={'task':'A105_REQUEST_FAILURE_DIAGNOSTIC','retainedRunId':m.RUN,'files':[{'path':str(p),'sha256':m.sha(p)} for p in sorted(root.glob('*.py'))]}
            (out/'SOURCE-FREEZE.json').write_text(json.dumps(freeze))
            (e/'PROJECTION-SAFETY-REVIEW.json').write_text(json.dumps({'actualProjectionApproved':True,'sourceFreezeSha256':m.sha(out/'SOURCE-FREEZE.json'),'openP1P2':0,'tier':1,'inputPins':[]}))
            (out/'TASK.json').write_text(json.dumps({'task':'A105_REQUEST_FAILURE_DIAGNOSTIC','plannedTier1Projections':1,'plannedBusinessRuns':0,'tier2MetadataReadAuthorized':False,'retainedRunId':m.RUN}))
            calls=[]
            class Child:
                def __init__(self,args,**kw):
                    calls.append((args,kw));self.closed=False;self.returncode=None;self.waits=0
                    kw['stdout'].write(raw(valid()));kw['stdout'].flush()
                def poll(self):return self.returncode if self.closed else None
                def wait(self,timeout=None):
                    self.waits+=1
                    if self.closed:return self.returncode
                    if timeout==30 and timeout_mode:raise m.subprocess.TimeoutExpired('synthetic',30)
                    self.closed=True;self.returncode=0;return 0
                def send_signal(self,s):calls.append(('signal',s))
                def kill(self):self.closed=True;self.returncode=-9
            timeout_mode=timeout
            original_durable=m.durable
            def publish(p,d):
                if pubfail and p.name=='UNKNOWN-PROJECTION.json':raise OSError('SYNTHETIC_SECRET')
                return original_durable(p,d)
            with patch.multiple(m,ROOT=root,OUT=out,E=e,ENUM_SOURCE=enum,ENUM_SHA=m.sha(enum)),patch.object(m.os.sys,'argv',['projection-launch.py']),patch.object(m.subprocess,'Popen',Child),patch.object(m,'durable',publish),contextlib.redirect_stdout(io.StringIO()) as output:
                result=m.main()
            receipt=json.loads((e/'PROJECTION-EXECUTION.json').read_text())
            self.assertNotIn('SYNTHETIC_SECRET',output.getvalue())
            if drift:
                self.assertEqual(calls,[]);self.assertFalse(receipt['childStarted']);self.assertEqual(result,1)
            else:
                self.assertTrue(receipt['childClosed']);self.assertEqual(calls[0][0],[m.PYTHON,'-I','-B','-S',str(root/'project-unknown.py')]);self.assertEqual(calls[0][1]['env'],{'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'})
                self.assertEqual(result,1 if timeout or pubfail else 0)
                self.assertEqual(receipt['watchdogTimedOut'],timeout)
                if pubfail:
                    self.assertEqual(receipt['projectionState'],'PUBLICATION_FAILED');self.assertFalse(receipt['publicProjectionPersisted']);self.assertIsNone(receipt['projection']);self.assertTrue(receipt['protectionAfterVerified'])
            self.assertTrue((e/'PROJECTION-ATTEMPT.json').exists())
            return receipt
    def test_source_drift_after_preflight_prevents_child(self):self.execute_synthetic(drift=True)
    def test_success_requires_closed_child_and_timeout_stays_failure(self):
        self.execute_synthetic();self.execute_synthetic(timeout=True)
    def test_publication_failure_keeps_outer_exit_and_postflight(self):self.execute_synthetic(pubfail=True)
if __name__=='__main__':unittest.main(verbosity=2)

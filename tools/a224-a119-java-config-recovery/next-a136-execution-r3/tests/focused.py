"""Only synthetic finite-result and mocked child-ownership seams. No native command."""
from pathlib import Path
import copy,importlib.util,json,tempfile,types,unittest
from unittest.mock import patch
HERE=Path(__file__).resolve().parent.parent
s=importlib.util.spec_from_file_location('a136_new_wrapper',HERE/'launch.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
C=json.loads((HERE/'contract.json').read_text());RUN='a'*32
def finite():
 v={k:True for k in C['passTrue']};v.update({k:False for k in C['passFalse']});v.update(C['passCounts']);v.update({k:19 if k=='checkedAuditRows' else 80 for k in C['countLimits']});v.update({'schemaVersion':1,'kind':'A136_TARGETED_FINITE','task':'A136','ordinal':112,'runId':RUN,'status':'CURRENT_NINE_PLUS_SEVEN_PASSED','ok':True,'error':None,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False,'rootAcceptanceReceiptRequired':True,'originalWholeAccepted':False,'cases':[{**c,'passed':True} for c in C['cases']],'clauses':[{'id':i,'observed':True} for i in C['clauses']]});return v
class Focused(unittest.TestCase):
 def test_finite_schema_rejects_bool_counts_raw_fields_or_false_success(self):
  self.assertTrue(m.finite_result(finite(),RUN)['ok'])
  for key,value in [('normalLogoutCompletions',True),('ordinal',True),('fixtureFullRowCas',False),('originalCoverageComplete',True),('secretScanPendingCleared',False),('unknown',True)]:
   v=finite();v[key]=value
   with self.assertRaises(m.Refused):m.finite_result(v,RUN)
  v=finite();v['privateRow']='SYNTHETIC'
  with self.assertRaises(m.Refused):m.finite_result(v,RUN)
 def test_acquired_child_with_identity_failure_still_stops_and_closes(self):
  stopped=[]
  class Proc:
   pid=424242;returncode=None
   def poll(self):return self.returncode
   def wait(self,timeout=None):self.returncode=0;return 0
  proc=Proc()
  def stop(p,proof):stopped.append((p,proof));p.returncode=-15;return -15
  with tempfile.TemporaryDirectory(dir=HERE/'evidence',prefix='synthetic-') as d,patch.object(m.subprocess,'Popen',return_value=proc),patch.object(m.reuse,'child_identity',side_effect=RuntimeError('SYNTHETIC')),patch.object(m.reuse,'stop_child',side_effect=stop),patch.object(m.reuse,'command',return_value=types.SimpleNamespace(returncode=1,stdout=b'')):
   m.CANCELLED=False;r=m.run_process(['SYNTHETIC'],{},Path(d),60,lambda:None)
  self.assertTrue(r['childStarted'] and r['childClosed'] and r['processGroupEmpty'] and r['outputDescriptorsClosed'] and r['closed']);self.assertEqual(len(stopped),1);self.assertIsNone(stopped[0][1]);self.assertEqual(r['failureCode'],'A136_PROCESS_UNKNOWN_RETAIN')
 def test_final_admission_refusal_never_dispatches_a_child(self):
  def refuse():raise m.Refused()
  with tempfile.TemporaryDirectory(dir=HERE/'evidence',prefix='synthetic-') as d,patch.object(m.subprocess,'Popen') as popen,patch.object(m.reuse,'command',return_value=types.SimpleNamespace(returncode=1,stdout=b'')):
   m.CANCELLED=False;r=m.run_process(['SYNTHETIC'],{},Path(d),60,refuse)
  popen.assert_not_called();self.assertFalse(r['childStarted']);self.assertTrue(r['closed']);self.assertEqual(r['failureCode'],'A136_PROCESS_UNKNOWN_RETAIN')
if __name__=='__main__':unittest.main(verbosity=2)

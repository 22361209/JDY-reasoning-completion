"""One focused in-memory projection contract; never reads retained reports."""
from pathlib import Path
import importlib.util,json,unittest,xml.etree.ElementTree as ET
P=Path(__file__).resolve().parents[1]/'scripts/startup_cause.py'
spec=importlib.util.spec_from_file_location('cause',P);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
NAME='com.jdy.erp.system.application.AccountSetManagementServiceTest'
METHODS={NAME:['publicTransitionAccountSetMaintenanceKeepsTheAccountSetScope']}
def xml(text,name=NAME,method=METHODS[NAME][0]):
 r=ET.Element('testsuite',name=name);c=ET.SubElement(r,'testcase',classname=name,name=method);e=ET.SubElement(c,'error');e.text=text
 return ET.tostring(r)
class FocusedProjection(unittest.TestCase):
 def test_fixed_cause_and_threshold_without_private_echo(self):
  secret='SYNTHETIC_DO_NOT_EXPORT_DATABASE_PASSWORD'
  v=m.analyze(xml(m.CAUSE+'\n'+m.BEAN+'\n'+m.BIND+'\n'+secret),METHODS)
  self.assertTrue(v['cases'][0]['exactPasswordResetConstructorCause']);self.assertNotIn(secret,json.dumps(v))
  v=m.analyze(xml(m.THRESHOLD+'\n'+secret),METHODS)
  self.assertTrue(v['cases'][0]['contextFailureThreshold']);self.assertFalse(v['cases'][0]['exactPasswordResetConstructorCause'])
 def test_unknown_is_not_common_cause(self):
  v=m.analyze(xml(m.BEAN+' arbitrary unrelated failure'),METHODS)
  self.assertFalse(v['cases'][0]['exactPasswordResetConstructorCause']);self.assertFalse(v['cases'][0]['contextFailureThreshold'])
 def test_unapproved_identity_entity_and_duplicate_rejected(self):
  for data in (xml(m.CAUSE,name='unknown'),b'<!DOCTYPE testsuite><testsuite/>',xml(m.CAUSE,method='unknown')):
   with self.assertRaises(ValueError):m.analyze(data,METHODS)
  r=ET.fromstring(xml(m.CAUSE));r.append(r.find('testcase'))
  with self.assertRaises(ValueError):m.analyze(ET.tostring(r),METHODS)
 def test_fixed_io_and_drift_rejected(self):
  data=xml(m.CAUSE+'\n'+m.BEAN+'\n'+m.BIND)
  exit=json.dumps(dict(exitCode=1,childWaitCompleted=True,processGroupEmpty=True,outputDescriptorsClosed=True,cancelledOrTimedOut=False,startedNs=1)).encode()
  class IO:
   def __init__(self,drift=False):self.calls=[];self.drift=drift
   def read_private(self,name,started=None):
    self.calls.append((name,started));b=exit if name=='exit.json' else data
    return b,('changed' if self.drift and len(self.calls)>2 else 'stable',m.sha(b))
  io=IO();v=m.project(io,METHODS);self.assertTrue(v['commonStartupCauseProven']);self.assertEqual(v['reportedErrors'],1)
  self.assertEqual(io.calls,[('exit.json',None),('TEST-'+NAME+'.xml',1),('exit.json',None),('TEST-'+NAME+'.xml',1)])
  with self.assertRaises(ValueError):m.project(IO(True),METHODS)
  other='com.jdy.erp.system.tenant.TenantReportingIsolationTest'
  class Misfiled:
   def read_private(self,name,started=None):
    b=exit if name=='exit.json' else xml(m.CAUSE,name=other,method='reportsExportsPrintsAndTemplatesAreTenantScoped')
    return b,('stable',m.sha(b))
  with self.assertRaises(ValueError):m.project(Misfiled(),{**METHODS,other:['reportsExportsPrintsAndTemplatesAreTenantScoped']})
  method2='createAccountSetRefusesToAdoptAnExistingUnregisteredSchema'
  mixed=ET.fromstring(data);mixed.append(ET.fromstring(xml('UNRELATED',method=method2)).find('testcase'))
  class Mixed:
   def read_private(self,name,started=None):
    b=exit if name=='exit.json' else ET.tostring(mixed)
    return b,('stable',m.sha(b))
  v=m.project(Mixed(),{NAME:[METHODS[NAME][0],method2]})
  self.assertTrue(v['commonConstructorCausePresent']);self.assertFalse(v['commonStartupCauseProven']);self.assertEqual(v['otherErrorCases'],1)
if __name__=='__main__':unittest.main()

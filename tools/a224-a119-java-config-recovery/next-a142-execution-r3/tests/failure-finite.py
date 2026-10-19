"""Only the changed FAILED actors boundary and unchanged PASS zero; no IO runner."""
import copy,importlib.util,json,sys
from pathlib import Path
HERE=Path(__file__).resolve().parent.parent
s=importlib.util.spec_from_file_location('a142_r3_finite_seam',HERE/'launch.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
contract=json.loads((HERE/'contract.json').read_text());value=json.loads(sys.stdin.read());run=value['runId'];checks=0
def refused(item):
 global checks
 try:m.finite_result(item,run)
 except m.Refused:checks+=1;return
 raise AssertionError()
try:
 result=m.finite_result(copy.deepcopy(value),run);assert result['actorsRemaining']==5 and sum(x['passed'] for x in result['groups'])==13;checks+=1
 for bad in [6,-1,True]:
  item=copy.deepcopy(value);item['actorsRemaining']=bad;refused(item)
 item=copy.deepcopy(value);item['cleanupPhaseErrors']=1;refused(item)
 # Construct a successful finite baseline solely in memory. Public file metadata
 # and pin hooks are synthetic; admission/process/browser/DB are never invoked.
 passed={k:True for k in contract['passTrue']};passed.update({k:False for k in contract['passFalse']});passed.update(contract['passCounts']);passed.update({k:1 for k in contract['countLimits']})
 passed.update({'schemaVersion':1,'kind':'A142_TARGETED_FINITE','task':'A142','ordinal':121,'runId':run,'status':'ORIGINAL_BUSINESS_ACCEPTED','ok':True,'error':None,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False,'groups':[{'group':k,'passed':True} for k in contract['groups']]})
 names=[p['relative'] for p in contract['sourceModules']]+[f'verification/a142-sales-return/{run}/screenshots/a142-sales-return-1366x768-{run}.png',f'verification/a142-sales-return/{run}/screenshots/a142-sales-return-list-1920x1080-{run}.png']
 passed['publicArtifacts']=[{'relative':name,'path':f'/private/tmp/a142-{run}/project/'+name,'sha256':contract['sourceModules'][i]['sha256'] if i<6 else 'a'*64,'bytes':contract['sourceModules'][i]['bytes'] if i<6 else 33} for i,name in enumerate(names)]
 class FakeFile:
  def lstat(self):
   class S:st_uid=m.os.getuid();st_nlink=1;st_mode=0o100600
   return S()
 m.json_read=lambda _:copy.deepcopy(contract);m.path=lambda _:FakeFile();m.check_pin=lambda v:v
 assert m.finite_result(copy.deepcopy(passed),run)['ok'];checks+=1
 item=copy.deepcopy(passed);item['actorsRemaining']=5;refused(item)
 item=copy.deepcopy(passed);item['businessRestored']=False;refused(item)
 print(json.dumps({'status':'PASS','checks':checks,'actualRuntimeActions':0,'privateReads':0}))
except BaseException:
 print(json.dumps({'status':'FAIL','code':'A142_R3_FINITE_SYNTHETIC_FAILED','checksCompleted':checks}));sys.exit(1)

"""Synthetic finite-schema validation only; no launcher/admission/process execution."""
import copy
import importlib.util
import json
from pathlib import Path
import sys

HERE=Path(__file__).resolve().parent.parent
spec=importlib.util.spec_from_file_location('a142_finite_synthetic',HERE/'launch.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
contract=json.loads((HERE/'contract.json').read_text())
run='1'*32
value={key:True for key in contract['passTrue']}
value.update({key:False for key in contract['passFalse']})
value.update(contract['passCounts'])
value.update({key:1 for key in contract['countLimits']})
value.update({'schemaVersion':1,'kind':'A142_TARGETED_FINITE','task':'A142','ordinal':121,'runId':run,'status':'ORIGINAL_BUSINESS_ACCEPTED','ok':True,'error':None,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False,'groups':[{'group':key,'passed':True} for key in contract['groups']]})
names=[p['relative'] for p in contract['sourceModules']]+[f'verification/a142-sales-return/{run}/screenshots/a142-sales-return-1366x768-{run}.png',f'verification/a142-sales-return/{run}/screenshots/a142-sales-return-list-1920x1080-{run}.png']
value['publicArtifacts']=[{'relative':name,'path':f'/private/tmp/a142-{run}/project/'+name,'sha256':contract['sourceModules'][i]['sha256'] if i<6 else 'a'*64,'bytes':contract['sourceModules'][i]['bytes'] if i<6 else 24} for i,name in enumerate(names)]
class FakeFile:
    def lstat(self):
        class S:st_uid=m.os.getuid();st_nlink=1;st_mode=0o100600
        return S()
m.json_read=lambda _:copy.deepcopy(contract)
m.path=lambda _:FakeFile()
m.check_pin=lambda value:value
checks=0
def refused(candidate):
    global checks
    try:m.finite_result(candidate,run)
    except m.Refused:checks+=1;return
    raise AssertionError()
try:
    assert m.finite_result(copy.deepcopy(value),run)['ok'];checks+=1
    for field in ['actorsCreated','normalUiLogins','openingRows','fixtureAdjustmentRequests','maxBrowserStarts','schemaVersion','ordinal','fullRuns']:
        item=copy.deepcopy(value);item[field]=True;refused(item)
    for field in ['businessRestored','balanceFullRowRestored','publicNonemptyBaselineBySource','finalRetainedByDriverReturn','tenantRemoved']:
        item=copy.deepcopy(value);item[field]=False;refused(item)
    item=copy.deepcopy(value);item['groups'].pop();refused(item)
    item=copy.deepcopy(value);item['publicArtifacts'][0]['path']='/private/secret';refused(item)
    item=copy.deepcopy(value);item['publicArtifacts'][0]['sha256']='b'*64;refused(item)
    item=copy.deepcopy(value);item['publicArtifacts']=[];refused(item)
    item=copy.deepcopy(value);item['status']='FAILED_RETAIN';item['ok']=False;item['unknown']=False;refused(item)
    print(json.dumps({'status':'PASS','checks':checks,'realRuntimeActions':0,'privateReads':0}))
except BaseException:
    print(json.dumps({'status':'FAIL','code':'A142_FINITE_SYNTHETIC_FAILED','checksCompleted':checks}));sys.exit(1)

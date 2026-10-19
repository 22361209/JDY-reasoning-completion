"""Fixed read-only startup cause projection; private text never leaves this process."""
from pathlib import Path
import hashlib,json,os,sys,types,xml.etree.ElementTree as ET
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E=O/'evidence';SOURCE=R/'tools/a224-a119-java-config-recovery/scripts/startup_cause.py'
DONOR=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221/evidence/a119-maven-failure-projector.py')
DONOR_SHA='f7fe31e1b5e6065898a07ed05b5864e023a2e4dbb025d2fbc4b7aea9e920bac0'
RUN='f3a5836281174bf3a3a56bf54c65ddea';OWNER='1e70b110ef0647d08584a0a24a46facd'
BASE=R/'tools/a224-a119-java-fresh'
PUBLIC={
 'manifest':(BASE/'inputs/ORIGINAL-SOURCES.json','3ad36c0c7242c6afd26925d0c7142e086995b8d919df5c0e9ab6e15d8a85f029'),
 'outer':(DONOR.parent/'JAVA-OUTER-EXECUTION.json','38b3ef50a1591635c98791dca8742e110f660501d7897aa6140e77f7c6b924c0'),
 'properties':(R/'backend/src/main/java/com/jdy/erp/system/security/PasswordResetRequestProperties.java','b247ef6c8c55549cb70a96f400e3f7dac5307decf193cd4a52c79a759d4942a9')}
CAUSE='Caused by: java.lang.IllegalArgumentException: 密码找回 Redis key 前缀必须包含 hash tag'
BEAN='com.jdy.erp.system.security.PasswordResetRequestProperties'
BIND='org.springframework.boot.context.properties.bind.BindException'
THRESHOLD='ApplicationContext failure threshold (1) exceeded'
def sha(b):return hashlib.sha256(b).hexdigest()
def require(c):
 if not c:raise ValueError('PROJECTION_REFUSED')
def put(p,v):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def analyze(data,methods):
 require(len(data)<=8*1024*1024 and b'<!DOCTYPE' not in data and b'<!ENTITY' not in data)
 root=ET.fromstring(data);name=root.get('name');require(root.tag=='testsuite' and name in methods)
 rows=[]
 for case in root.findall('testcase'):
  method=case.get('name');require(case.get('classname')==name and method in methods[name])
  errors=case.findall('error');require(len(errors)==1 and not case.findall('failure') and not case.findall('skipped'))
  error=errors[0];text=(error.text or '')+'\n'+error.get('message','')
  rows.append({'method':method,'exactPasswordResetConstructorCause':CAUSE in text and BEAN in text and BIND in text,
    'contextFailureThreshold':THRESHOLD in text,'configurationBinding':BIND in text,'passwordResetBean':BEAN in text})
 require(len(rows)==len(methods[name]) and len({x['method'] for x in rows})==len(rows))
 return {'class':name,'errorCount':len(rows),'cases':rows}
def project(io,methods):
 raw,identity=io.read_private('exit.json');exit=json.loads(raw)
 require(exit['exitCode']==1 and exit['childWaitCompleted'] is True and exit['processGroupEmpty'] is True
  and exit['outputDescriptorsClosed'] is True and exit['cancelledOrTimedOut'] is False)
 started=exit['startedNs'];require(type(started) is int and started>0)
 reports=[];snapshots=[('exit.json',raw,identity)]
 for name in methods:
  key='TEST-'+name+'.xml';data,identity=io.read_private(key,started)
  reports.append(analyze(data,{name:methods[name]}));snapshots.append((key,data,identity))
 for name,data,identity in snapshots:require(io.read_private(name,started if name!='exit.json' else None)==(data,identity))
 cases=[c for row in reports for c in row['cases']]
 direct=sum(c['exactPasswordResetConstructorCause'] for c in cases);threshold=sum(c['contextFailureThreshold'] for c in cases)
 return {'schemaVersion':1,'diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'status':'PROJECTED',
  'reportCount':len(reports),'reportedErrors':len(cases),'directCommonConstructorCauseCases':direct,
  'contextFailureThresholdCases':threshold,'otherErrorCases':sum(not c['exactPasswordResetConstructorCause'] and not c['contextFailureThreshold'] for c in cases),
  'commonConstructorCausePresent':direct>0,'commonStartupCauseProven':direct>0 and all(c['exactPasswordResetConstructorCause'] or c['contextFailureThreshold'] for c in cases),'commonCauseCode':'PASSWORD_RESET_REDIS_PREFIX_MISSING_OR_INVALID' if direct>0 else 'UNPROVEN',
  'reports':reports,'privateInputs':[{'name':n,'bytes':len(b),'sha256':sha(b)} for n,b,_ in snapshots],
  'databaseConnections':0,'nativeOperations':0,'mavenRuns':0,'privateWrites':0,'privateRawContentExported':False,'wholeOrdinalAccepted':False}
def main():
 os.umask(0o077)
 try:
  require(sys.argv[1:]==['--approved-once'])
  donor=DONOR.read_bytes();require(sha(donor)==DONOR_SHA)
  source=SOURCE.read_bytes();approval=json.loads((E/'STARTUP-CAUSE-APPROVAL.json').read_bytes())
  require(set(approval)=={'approved','sourceSha256','donorSha256','diagnosticRunId','oneUse','readOnly'} and approval=={
   'approved':True,'sourceSha256':sha(source),'donorSha256':DONOR_SHA,'diagnosticRunId':RUN,'oneUse':True,'readOnly':True})
  public={k:p.read_bytes() for k,(p,_) in PUBLIC.items()}
  require(all(sha(public[k])==expected for k,(_,expected) in PUBLIC.items()))
  outer=json.loads(public['outer']);require(outer['childClosed'] is True and outer['childExitCode']==1 and outer['outerCancelled'] is False and outer['watchdogTimedOut'] is False)
  methods=json.loads(public['manifest'])['methods'];require(len(methods)==8 and sum(map(len,methods.values()))==34)
  require(CAUSE.removeprefix('Caused by: java.lang.IllegalArgumentException: ').encode() in public['properties'])
  put(E/'STARTUP-CAUSE-ATTEMPT.json',{'diagnosticRunId':RUN,'sourceSha256':sha(source),'maximumAttempts':1,'mavenRuns':0})
  module=types.ModuleType('fixed_startup_private_io');module.__file__=str(DONOR);exec(compile(donor,str(DONOR),'exec'),module.__dict__)
  result=project(module.FixedIO(),methods)
  require(SOURCE.read_bytes()==source and DONOR.read_bytes()==donor and all(p.read_bytes()==public[k] for k,(p,_) in PUBLIC.items()))
 except BaseException:
  result={'diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'status':'REFUSED','code':'PROJECTION_REFUSED','privateRawContentExported':False,'wholeOrdinalAccepted':False}
 put(E/'STARTUP-CAUSE-PROJECTION.json',result)
 print(json.dumps({k:result[k] for k in ('status','privateRawContentExported','wholeOrdinalAccepted')}))
 return 0 if result['status']=='PROJECTED' else 1
if __name__=='__main__':sys.exit(main())

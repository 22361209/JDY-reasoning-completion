from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完');OUT=Path('/tmp/a220-r11-actual-01')
sha=lambda b:hashlib.sha256(b).hexdigest()
def read(name):return json.loads((OUT/name).read_bytes())
def save(name,value):
 with (OUT/name).open('x') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n')
def t(v):return datetime.datetime.fromisoformat(v.replace('Z','+00:00'))
os.umask(0o077)
terminal=read('terminal.json');intent=read('intent.json');completion=read('completion.json');events=read('diagnostics-private.json')
assert terminal['exitCode']==completion['exitCode'] and terminal['parentPid']==completion['parentPid']
assert completion['inputPinsUnchanged'] and completion['invalidEvents']==0
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()==intent['baseHead']
assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=ROOT)
assert all(sha((ROOT/p).read_bytes())==digest for p,digest in intent['sourcePins'].items())
for event in events:assert event['script']==intent['command'][-1] and event['diagnosticOnly'] is True and event['acceptance']=='pending-closure'
lock=Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock';owner_run=None
if lock.exists():owner_run=json.loads((lock/'owner.json').read_bytes())['runId']
latest=completion['latestAfter'];fresh=latest['exists'] and latest.get('sha256')!=intent['latestBefore'].get('sha256')
checks={};parent=None;binding=False
if fresh:
 raw=(OUT/'latest-after-private.json').read_bytes();assert sha(raw)==latest['sha256'];parent=json.loads(raw)
 assert parent['tier']=='area:security' and parent['resultTier']=='area:security-only-a200-material-return-regression'
 assert parent['resultPath']==intent['latestPath'] and parent['manifest']=='config/regression-manifest.json'
 assert parent['continueOnFailure'] is False and parent['scriptSelection']=={'mode':'selected','requestedScripts':[intent['command'][-1]],'scripts':[intent['command'][-1]]}
 assert parent['expectedTotal']==1 and parent['total']==len(parent['results']) and parent['skipped']==1-len(parent['results'])
 assert t(parent['startedAt'])>=t(intent['startedAt']) and t(parent['finishedAt'])<=t(terminal['endedAt'])
 assert all(e['runId']==parent['runId'] for e in events)
 assert all(x['invocationEvidence']['runId']==parent['runId'] and x['invocationEvidence']['childScript']==x['script'] for x in parent['results'])
 binding=True
 checks={
  'preflight':parent['preflight']['ok'] is True,'postflight':parent['postflight']['ok'] is True,
  'auxiliaryFixtures':parent['auxiliaryFixtures']['closed'] is True,'processOwnership':parent['processOwnership']['complete'] is True,
  'dockerLeaseClosure':parent['dockerLeaseClosure']['complete'] is True,'executionIntegrity':parent['executionIntegrity']['complete'] is True and parent['executionIntegrity']['strictClean'] is False,
  'suiteLock':parent['suiteLock']['releasePrepared'] is True and parent['suiteLock']['releaseCommitted'] is True,
  'suiteIdentity':all(parent['suiteIdentity']['cleanup'][k] is True for k in ['ok','runtimeAccessCleaned','closed']),
  'secretScan':parent['secretScan']['ok'] is True and parent['secretScan']['residueFree'] is True,
  'perEntryOriginalState':all(not x['sharedStateInvariantError'] for x in parent['results'])}
else:
 assert len(events)<=1
 if events and owner_run:assert events[0]['runId']==owner_run
rid=parent['runId'] if parent else owner_run or (events[0]['runId'] if events else None)
try:os.kill(terminal['parentPid'],0);pid_absent=False
except ProcessLookupError:pid_absent=True
runtime=read('runtime-after-safe.json');safe=bool(binding and checks and all(checks.values()) and pid_absent and not lock.exists() and runtime['ok'])
passed=bool(safe and parent['ok'] is True and terminal['exitCode']==0 and parent['total']==1 and parent['badCount']==0 and parent['skipped']==0 and all(x['ok'] is True and x['status']==0 for x in parent['results']))
summary={'taskId':'A220-R11','attemptId':'actual-01','runId':rid,'baseHead':intent['baseHead'],'wrapperExitCode':terminal['exitCode'],'elapsedSeconds':terminal['elapsedSeconds'],'sourcePins':len(intent['sourcePins']),'unchangedFrozenInputs':True,'diagnosticEvents':len(events),'diagnostics':[{k:e[k] for k in ['runId','script','childStatus','secretReportComplete','outputPolicy','outputReason','diagnosticOnly','acceptance']} for e in events],'parentResultPublished':fresh,'resultBoundToInvocation':binding,'parentPIDAbsent':pid_absent,'canonicalAbsent':not lock.exists(),'closureChecks':checks,'safeToContinue':safe,'a200Passed':passed,'runtimeUnchanged':runtime['ok'],'pendingClosureDiagnosticIsNotAcceptance':True,'strictCleanOptionEnabled':False,'actualWorkingTreeCleanVerified':True,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
save('observation-safe.json',summary);print(json.dumps(summary,ensure_ascii=False))

from pathlib import Path
import hashlib,json,subprocess,datetime,os,tempfile,sys,re
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r20/selected-01';P=Path('/tmp/a220-r20-selected-private-01');sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
planPath=R/'verification/a220-r20/selected-plan-01.json';readyPath=R/'verification/a220-r20/selected-readiness-01.json';plan=json.loads(planPath.read_text());ready=json.loads(readyPath.read_text());intent=json.loads((D/'intent.json').read_text());terminal=json.loads((D/'terminal.json').read_text());failure=json.loads((D/'wrapper-failure-safe.json').read_text())
actual=R/'verification/regression-tier-full-only-a220-document-role-regression-latest.json';raw=actual.read_bytes();p=json.loads(raw)
assert sha(actual)=='5b88487f34877b80754f1ba1a913443bc86859f1ba184477fb4d0eca7b825a60' and p['runId']=='0dfe0674eca745d3a8b398226fefd25d'
assert p['ok'] and p['secretScan']['ok'] and p['secretScan']['residueFree'] and terminal['exitCode']==0 and failure=={'ok':False,'stage':'terminal','childStarted':True,'requiresObservation':True,'checkedAt':'2026-10-07T15:10:37.874301+00:00'}
assert p['scriptSelection']=={'mode':'selected','requestedScripts':plan['scripts'],'scripts':plan['scripts']} and p['resultPath']==str(actual.relative_to(R))
assert plan['resultTier']=='full-selected-1-de8989e829a10147' and p['resultTier']=='full-only-a220-document-role-regression'
assert p['startedAt']>=intent['startedAt'][:19] and datetime.datetime.fromisoformat(p['finishedAt'].replace('Z','+00:00'))<=datetime.datetime.fromisoformat(terminal['endedAt'])
assert sha(planPath)==intent['planSha256'] and sha(readyPath)==intent['readinessSha256']
original=Path('/tmp/a220-r20-run-selected-01.py');assert sha(original)==ready['runWrapperSha256'];prefix=original.read_text().split('os.umask(0o077);',1)[0];saved=sys.argv;sys.argv=[str(original),sha(planPath),sha(readyPath)];scope={'__file__':str(original)}
try:exec(compile(prefix,str(original),'exec'),scope)
finally:sys.argv=saved
# Only original read-only definitions above the launch block execute; no Popen/cleanup rerun.
assert scope['verify']();fresh=scope['runtime']();assert scope['verify']()
for x in plan['evidencePins']+ready['reviewPins']:assert sha(R/x['path'])==x['sha256']
try:os.kill(terminal['parentPid'],0)
except ProcessLookupError:pass
else:raise AssertionError('actual parent still exists')
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
proc=json.loads((P/'process-private.json').read_text());assert set(proc)=={'pid','startedAt','standardFullRunsUsed'} and proc['pid']==terminal['parentPid'] and proc['standardFullRunsUsed']==4
identity=json.loads((P/'process-identity-private.json').read_text());assert set(identity)=={'pid','fingerprint'} and identity['pid']==terminal['parentPid'] and re.fullmatch('[0-9a-f]{64}',identity['fingerprint'])
events=[]
for line in (P/'stderr-private.log').read_text(errors='replace').splitlines():
 try:e=json.loads(line)
 except Exception:continue
 if isinstance(e,dict) and e.get('event')=='regression-child-result-observed':
  assert e['diagnosticOnly'] and e['acceptance']=='pending-closure' and e['runId']==p['runId'] and e['script']==plan['scripts'][0]
  assert set(e)=={'event','diagnosticOnly','acceptance','runId','tier','script','childStatus','secretReportComplete','outputPolicy','outputReason','stdoutTail','stderrTail'}
  assert e['childStatus']==0 and e['secretReportComplete'] and e['outputPolicy']=='redacted-tail' and e['stdoutTail']==p['results'][0]['stdoutTail'] and not e['stderrTail'];events.append(e)
assert len(events)==1
for target,data in [(P/'latest-after-recovered-private-02.json',raw),(P/'diagnostics-recovered-private-02.json',(json.dumps(events,indent=2)+'\n').encode()),(D/'process.json',(json.dumps(proc,indent=2)+'\n').encode()),(D/'process-identity.json',(json.dumps(identity,indent=2)+'\n').encode()),(D/'runtime-after-safe-recovered-02.json',(json.dumps(fresh,indent=2)+'\n').encode())]:
 with target.open('xb') as f:f.write(data)
result={'ok':True,'taskId':'A220-R20','parentPid':terminal['parentPid'],'runId':p['runId'],'exitCode':terminal['exitCode'],'endedAt':terminal['endedAt'],'elapsedSeconds':terminal['elapsedSeconds'],'processMetadataComplete':True,'inputPinsUnchanged':True,'canonicalLockAbsent':True,'parentPidAbsent':True,'runtimeFreshOriginalIdentityVerified':True,'originalLauncherFailurePreserved':True,'originalLauncherCompletionMissing':True,'actualResultTier':p['resultTier'],'actualLatestPath':str(actual.relative_to(R)),'expectedResultTierInOriginalPlan':plan['resultTier'],'latestAfter':{'sha256':sha(actual),'runId':p['runId'],'bytes':len(raw)},'diagnosticEvents':1,'logHashes':{n:sha(P/n) for n in ['stdout-private.log','stderr-private.log']},'targetedOnly':True,'standardFullRunsUsed':4,'newStandardFull':False,'readbackWrapperSha256':sha(Path(__file__)),'originalReadOnlyPrefixDefinitionsUsed':True}
with (D/'runner-completion-recovered-02.json').open('x') as f:json.dump(result,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:result[k] for k in ['ok','runId','exitCode','elapsedSeconds','inputPinsUnchanged','canonicalLockAbsent','parentPidAbsent','originalLauncherFailurePreserved','actualResultTier']}))

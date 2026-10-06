from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a223-r3/targeted-a58-01'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());terminal=json.loads((D/'terminal.json').read_text());process=json.loads((D/'process.json').read_text());private=Path(intent['privateEvidenceDirectory'])
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
try:os.kill(process['pid'],0)
except ProcessLookupError:pass
else:raise AssertionError('Recorded parent remains; no closure')
latest=R/intent['latestPath'];raw=latest.read_bytes();assert raw==(private/'latest-after-private.json').read_bytes();assert sha(latest)==done['latestAfter']['sha256']
formal=json.loads(raw);run=formal['runId'];script='scripts/a58-user-management-regression.mjs'
assert intent['command']==plan['command']==['node','scripts/run-regression-tier.mjs','full','--only',script]
assert intent['count']==plan['count']==1;assert intent['scripts']==plan['scripts']==[script];assert intent['targetedOnly'] and intent['standardFullRunsUsed']==0
assert formal['tier']=='full' and formal['resultTier']=='full-only-a58-user-management-regression';assert formal['resultPath']==intent['latestPath'];assert not formal['continueOnFailure']
assert formal['scriptSelection']=={'mode':'selected','requestedScripts':[script],'scripts':[script]}
assert formal['expectedTotal']==1;assert formal['total']==len(formal['results']);assert [e['script'] for e in formal['results']] in [[],[script]]
assert done['processMetadataComplete'] and done['canonicalLockAbsent'] and done['inputPinsUnchanged'];assert done['runId']==run==done['latestAfter']['runId'];assert not intent['latestBefore']['exists'] or intent['latestBefore'].get('runId')!=run
assert terminal['parentPid']==done['parentPid']==process['pid'];assert terminal['exitCode']==done['exitCode'];assert terminal['elapsedSeconds']==done['elapsedSeconds'];assert sha(D/'executed-wrapper.py')==intent['wrapperSha256'];assert sha(D/'frozen-plan.json')==intent['planSha256'];assert sha(D/'frozen-task.md')==plan['currentTaskSha256']
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==plan['baseHead'];assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=R)
for path,pin in plan['sourcePins'].items():assert sha(R/path)==pin,path
for path in ['runtime-before-safe.json','runtime-after-safe.json']:assert json.loads((D/path).read_text())['ok']
assert datetime.datetime.fromisoformat(formal['startedAt'].replace('Z','+00:00'))>=datetime.datetime.fromisoformat(intent['startedAt']);assert datetime.datetime.fromisoformat(formal['finishedAt'].replace('Z','+00:00'))<=datetime.datetime.fromisoformat(done['endedAt'])
entries=formal['results'];events=json.loads((private/'diagnostics-private.json').read_text());assert len(events)==len(entries)==done['diagnosticEvents'];assert all(e['runId']==run and e['script']==script and e['diagnosticOnly'] and e['acceptance']=='pending-closure' for e in events)
assert all(e['invocationEvidence']['runId']==run and e['invocationEvidence']['childScript']==script for e in entries)
checks={'preflight':formal['preflight']['ok'] is True,'postflight':formal['postflight']['ok'] is True,'auxiliaryFixtures':formal['auxiliaryFixtures']['closed'] is True,'processOwnership':formal['processOwnership']['complete'] is True,'dockerLeaseClosure':formal['dockerLeaseClosure']['complete'] is True,'executionIntegrity':formal['executionIntegrity']['complete'] is True,'suiteLock':formal['suiteLock']['releasePrepared'] is True and formal['suiteLock']['releaseCommitted'] is True,'suiteIdentity':formal['suiteIdentity']['cleanup']['ok'] is True and formal['suiteIdentity']['cleanup']['runtimeAccessCleaned'] is True and formal['suiteIdentity']['cleanup']['closed'] is True,'secretScan':formal['secretScan']['ok'] is True and formal['secretScan']['residueFree'] is True,'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in entries)}
child=None;child_path=None;child_obs=None
if entries:
 observations=[]
 for line in entries[0]['stdoutTail'].splitlines():
  try:v=json.loads(line)
  except Exception:continue
  if isinstance(v,dict) and isinstance(v.get('runId'),str) and isinstance(v.get('result'),str):observations.append(v)
 if len(observations)==1:
  child_obs=observations[0];child_path=R/child_obs['result'];assert child_path==R/'verification/a58'/child_obs['runId']/'result.json'
  child=json.loads(child_path.read_text());assert child['runId']==child_obs['runId'];assert child['ok']==child_obs['ok'];assert child['cleanup']['ok']==child_obs['cleanup'];assert len(child['assertions'])==child_obs['assertions']
  assert datetime.datetime.fromisoformat(child['startedAt'].replace('Z','+00:00'))>=datetime.datetime.fromisoformat(formal['startedAt'].replace('Z','+00:00'))
  assert datetime.datetime.fromisoformat(child['finishedAt'].replace('Z','+00:00'))<=datetime.datetime.fromisoformat(formal['finishedAt'].replace('Z','+00:00'))
  for a in child['artifacts']:assert sha(R/a['path'])==a['sha256'] and sha(R/a['domPath'])==a['domSHA']
passed=formal['ok'] is True and done['exitCode']==0 and formal['badCount']==formal['scriptBadCount']==formal['skipped']==0 and formal['setup']['ok'] and not formal['setup'].get('error') and not formal.get('terminationSignal') and len(entries)==1 and entries[0]['ok'] and entries[0]['status']==0 and all(checks.values())
child_identity=(child or {}).get('cleanup',{}).get('identity') or {}
child_creator=(child or {}).get('cleanup',{}).get('creator') or {}
child_cleanup_proven=bool(child and child.get('cleanup',{}).get('ok') is True and child.get('recoveryRequired') is False and child_identity.get('identityRemoved') is True and child_identity.get('negativeCASRefusedWithoutChanges') is True and child_identity.get('residue')==0 and child_creator.get('closed') is True)
if passed:
 assert child and child['ok'] and child['businessComplete'] and child['cleanup']['ok'] and not child['recoveryRequired'];assert len(child['artifacts'])==4
 assert child['cleanup']['identity']['identityRemoved'] and child['cleanup']['identity']['negativeCASRefusedWithoutChanges'] and child['cleanup']['identity']['residue']==0;assert child['cleanup']['creator']['closed']
summary={'taskId':'A223-R3','kind':'Actual one selected A58 parent/child closure','runId':run,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'baseHead':plan['baseHead'],'planSha256':intent['planSha256'],'parentResultSha256':sha(latest),'parentResultPath':intent['latestPath'],'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'closureChecks':checks,'childCleanupProven':child_cleanup_proven,'safeToContinue':all(checks.values()) and child_cleanup_proven,'allPassed':bool(passed),'parentPIDAbsent':True,'canonicalLockAbsent':True,'strictCleanEnabled':formal['executionIntegrity']['strictClean'],'actualWorkingTreeCleanVerified':True,'sourcePinsUnchanged':True,'targetedOnly':True,'standardFullRunsUsed':0,'parentA220FullRunsUsed':1,'expected':1,'passed':[e['script'] for e in entries if e['ok']],'failed':[e['script'] for e in entries if not e['ok']],'unexecuted':[] if entries else [script],'diagnosticObservations':[{'rawChildStatus':e['childStatus'],'formalStatus':entry['status'],'outputPolicy':e['outputPolicy']} for e,entry in zip(events,entries)],'child':None if not child else {'runId':child['runId'],'path':str(child_path.relative_to(R)),'sha256':sha(child_path),'ok':child['ok'],'failedPhase':child.get('failedPhase'),'assertions':len(child['assertions']),'artifacts':len(child['artifacts']),'cleanupOk':child['cleanup']['ok'],'recoveryRequired':child['recoveryRequired']},'boundary':'Targeted actual result only; ordinary child identity closure is independently required, not implied by parent closure. Original A220 full 50PASS/1FAIL/121UNEXECUTED and full1/1 unchanged.'}
with (D/'parent-result.json').open('xb') as f:f.write(raw)
with (D/'closure-review.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps(summary,ensure_ascii=False));raise SystemExit(0 if passed else 1)

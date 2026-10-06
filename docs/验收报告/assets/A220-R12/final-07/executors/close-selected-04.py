from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r12/selected-04'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());terminal=json.loads((D/'terminal.json').read_text());process=json.loads((D/'process.json').read_text());private=Path(intent['privateEvidenceDirectory'])
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
try:os.kill(process['pid'],0)
except ProcessLookupError:pass
else:raise AssertionError('Recorded parent remains; no closure')
latest=R/intent['latestPath'];raw=latest.read_bytes();assert raw==(private/'latest-after-private.json').read_bytes();assert sha(latest)==done['latestAfter']['sha256']
formal=json.loads(raw);run=formal['runId'];script='scripts/a112-table-core-scroll-regression.mjs'
assert intent['command']==plan['command']==['node','scripts/run-regression-tier.mjs','full','--only',script]
assert intent['count']==plan['count']==1;assert intent['scripts']==plan['scripts']==[script];assert script in json.loads((R/'config/regression-manifest.json').read_text())['full'];assert intent['targetedOnly'] and intent['standardFullRunsUsed']==2 and intent['newStandardFull'] is False
scripts=plan['scripts']
assert formal['tier']=='full' and formal['resultTier']=='full-only-a112-table-core-scroll-regression';assert formal['resultPath']==intent['latestPath'];assert not formal['continueOnFailure']
assert formal['scriptSelection']=={'mode':'selected','requestedScripts':scripts,'scripts':scripts}
assert formal['expectedTotal']==1;assert formal['total']==len(formal['results']);assert [e['script'] for e in formal['results']]==scripts[:len(formal['results'])]
failed_indices=[i for i,e in enumerate(formal['results']) if not e['ok'] or e['status']!=0]
assert len(failed_indices)<=1 and (not failed_indices or failed_indices==[len(formal['results'])-1])
assert formal['skipped']==1-len(formal['results']) and formal['scriptBadCount']==len(failed_indices)
assert done['processMetadataComplete'] and done['canonicalLockAbsent'] and done['inputPinsUnchanged'];assert done['runId']==run==done['latestAfter']['runId'];assert not intent['latestBefore']['exists'] or intent['latestBefore'].get('runId')!=run
assert terminal['parentPid']==done['parentPid']==process['pid'];assert terminal['exitCode']==done['exitCode'];assert terminal['elapsedSeconds']==done['elapsedSeconds'];assert sha(D/'executed-wrapper.py')==intent['wrapperSha256'];assert sha(D/'frozen-plan.json')==intent['planSha256'];assert sha(D/'frozen-task.md')==plan['currentTaskSha256'];assert sha(D/'frozen-readiness.json')==intent['readinessSha256']
readiness=json.loads((D/'frozen-readiness.json').read_text());assert readiness['independentConcreteReviewAccepted'];assert sha(Path(__file__))==readiness['closeWrapperSha256']
for pin in plan['evidencePins']+readiness['reviewPins']:assert sha(R/pin['path'])==pin['sha256']
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==plan['baseHead'];assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=R)
for path,pin in plan['sourcePins'].items():assert sha(R/path)==pin,path
for path in ['runtime-before-safe.json','runtime-after-safe.json']:assert json.loads((D/path).read_text())['ok']
assert datetime.datetime.fromisoformat(formal['startedAt'].replace('Z','+00:00'))>=datetime.datetime.fromisoformat(intent['startedAt']);assert datetime.datetime.fromisoformat(formal['finishedAt'].replace('Z','+00:00'))<=datetime.datetime.fromisoformat(done['endedAt'])
entries=formal['results'];events=json.loads((private/'diagnostics-private.json').read_text());assert len(events)==len(entries)==done['diagnosticEvents'];assert [e['script'] for e in events]==[e['script'] for e in entries];assert all(e['runId']==run and e['diagnosticOnly'] and e['acceptance']=='pending-closure' for e in events)
assert all(e['invocationEvidence']['runId']==run and e['invocationEvidence']['childScript']==e['script'] for e in entries)
checks={'preflight':formal['preflight']['ok'] is True,'postflight':formal['postflight']['ok'] is True,'auxiliaryFixtures':formal['auxiliaryFixtures']['closed'] is True,'processOwnership':formal['processOwnership']['complete'] is True,'dockerLeaseClosure':formal['dockerLeaseClosure']['complete'] is True,'executionIntegrity':formal['executionIntegrity']['complete'] is True,'suiteLock':formal['suiteLock']['releasePrepared'] is True and formal['suiteLock']['releaseCommitted'] is True,'suiteIdentity':formal['suiteIdentity']['cleanup']['ok'] is True and formal['suiteIdentity']['cleanup']['runtimeAccessCleaned'] is True and formal['suiteIdentity']['cleanup']['closed'] is True,'secretScan':formal['secretScan']['ok'] is True and formal['secretScan']['residueFree'] is True,'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in entries)}

assert len(entries)==1
entry=entries[0];observations=[];decoder=json.JSONDecoder()
for i,c in enumerate(entry['stdoutTail']):
 if c!='{':continue
 try:v,_=decoder.raw_decode(entry['stdoutTail'][i:])
 except ValueError:continue
 if isinstance(v,dict) and isinstance(v.get('runId'),str) and v.get('runnerIdentity',{}).get('mode')=='run-scoped' and isinstance(v.get('resultPath'),str):observations.append(v)
assert len(observations)==1,'Need one original A112 child result path'
observation=observations[0];assert __import__('re').fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',observation['runId']);assert observation['runnerRunId'] is None;child_path=R/observation['resultPath'];assert child_path==R/f"verification/a112-{observation['runId']}-result.json"
child=json.loads(child_path.read_text());assert child['runId']==observation['runId'] and child['runnerRunId'] is None and child['resultPath']==observation['resultPath'];assert child['runnerIdentity']==observation['runnerIdentity']
assert child['runnerIdentity']['mode']=='run-scoped' and set(child['runnerIdentity'])=={'username','userId','mode'}
assert __import__('re').fullmatch(r'r_full_[0-9a-f]{12,48}',child['runnerIdentity']['username']) and __import__('re').fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}',child['runnerIdentity']['userId'])
assert entry['invocationEvidence']['available'] and entry['invocationEvidence']['sealed'] and not entry['invocationEvidence']['partial']
assert child['ok']==observation['ok'];assert datetime.datetime.fromisoformat(child['startedAt'].replace('Z','+00:00'))>=datetime.datetime.fromisoformat(entry['startedAt'].replace('Z','+00:00'));assert datetime.datetime.fromisoformat(child['finishedAt'].replace('Z','+00:00'))<=datetime.datetime.fromisoformat(entry['finishedAt'].replace('Z','+00:00'))
passed=formal['ok'] is True and done['exitCode']==0 and formal['badCount']==formal['scriptBadCount']==formal['skipped']==0 and formal['setup']['ok'] and not formal['setup'].get('error') and not formal.get('terminationSignal') and entry['ok'] and entry['status']==0 and all(checks.values())
owned=child.get('fixture') or {};cleanup=child.get('fixtureCleanup') or {};original=child.get('originalStateClosure') or {};fence=child.get('requestFence') or {};actor=child.get('actorCleanup') or {}
business={'businessResult':child['ok'] is True,'originalOperations':child.get('operationClosure',{}).get('pending')==0 and child.get('operationClosure',{}).get('rejected')==0,'finalOperations':child.get('finalOperationState')=={'pending':0,'rejected':0},'requestFence':fence.get('state')=='CLOSED' and fence.get('activeCount')==0,'knownWrites':owned.get('unknown') is False and owned.get('unresolvedIntents')==0 and owned.get('acquiredLocks')==2 and owned.get('unresolvedLocks')==0,'fixtureCleanup':cleanup.get('ok') is True and cleanup.get('receipt')=={'terminal':'COMMIT','runOwnedRowsDeleted':58,'businessRowsDeleted':56,'ownedLocksDeleted':2,'originalExpiredLocksRestored':37,'reservationReleased':8,'protectedTables':105},'originalRows':original.get('ok') is True and original.get('protectedTables')==105 and original.get('actorLogResidue')==0 and original.get('businessGraphResidue')==0,'ownedActor':actor.get('closed') is True,'ownedNumberedGraph':len(owned.get('created',[]))==27 and sum(bool(d.get('audited')) for d in owned.get('created',[]))==26,'quoteIdentity':child.get('quoteCleanup',{}).get('ok') is True and child.get('quoteCleanup',{}).get('exactOwnedGraphAbsent') is True,'completeScreenshots':len(child.get('screenshots',[]))==9}
browser_writes=[event for event in child.get('browserRequests',[]) if event['method'] not in ['GET','HEAD']]
business['exactAcknowledgedBrowserLocks']=len(browser_writes)==2 and {event['pathname'] for event in browser_writes}=={f"/api/document-locks/salesOrder/{child['orderNo']}/acquire",f"/api/document-locks/deliveryNotice/{child['noticeNo']}/acquire"} and all(event['method']=='POST' and event.get('settled') is True and event.get('status')==200 and not event.get('failed') for event in browser_writes)
business['originalLockBaseline']=child.get('fixtureBaseline',{}).get('protectedBefore',{}).get('doc_edit_lock')=={'count':37,'sha256':'4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08'}
assets=[]
expectedNames=['quote-tab-own-fixture-isolation', 'a112b-header-sparse-fill', 'a112b-header-deterministic-row-scroll', 'a112b-header-independent-column-resize', 'a112b-tab-state-preserved', 'a112b-new-line-blank', 'list-filter-alignment-no-seq', 'entry-stock-columns-horizontal-scroll', 'entry-filter-alignment-seq-kept']
expectedPaths=[f"verification/playwright/a112-{name}-{child['batch']}.png" for name in expectedNames]
assert child.get('screenshots',[])==expectedPaths and len(set(expectedPaths))==9 and child['batch'].endswith('-'+child['runId'])
for name in child.get('screenshots',[]):
 path=R/name;assert path.parent==R/'verification/playwright' and path.name.endswith('.png');assert path.read_bytes()[:8]==b'\x89PNG\r\n\x1a\n';assets.append({'path':name,'sha256':sha(path),'bytes':path.stat().st_size})
summary={'taskId':'A220-R12','runId':run,'baseHead':plan['baseHead'],'parentResultSha256':sha(latest),'childResultPath':str(child_path.relative_to(R)),'childResultSha256':sha(child_path),'childRunId':child['runId'],'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'closureChecks':checks,'businessChecks':business,'allPassed':bool(passed and all(business.values())),'safeToContinue':all(checks.values()) and all(business.values()),'parentPIDAbsent':True,'canonicalLockAbsent':True,'sourcePinsUnchanged':True,'actualWorkingTreeCleanVerified':True,'targetedOnly':True,'standardFullRunsUsed':2,'newStandardFull':False,'screenshots':assets,'originalFullFailuresPreserved':True,'knownNumberingAdvancementPreserved':True,'balanceMetadataCompensatedNotRewound':True,'runnerRunIdActuallyNull':True,'parentChildBinding':'original entry invocation run/script sealed proof, actual unique child path and exact returned identity, times and frozen source; no fabricated post-consumption environment runId'}
with (D/'parent-result.json').open('xb') as f:f.write(raw)
with (D/'child-result.json').open('xb') as f:f.write(child_path.read_bytes())
with (D/'closure-review.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps(summary,ensure_ascii=False));raise SystemExit(0 if summary['allPassed'] else 1)

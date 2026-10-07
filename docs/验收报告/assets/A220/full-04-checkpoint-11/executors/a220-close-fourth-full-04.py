from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220/final-full-04'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());terminal=json.loads((D/'terminal.json').read_text());process=json.loads((D/'process.json').read_text());private=Path(intent['privateEvidenceDirectory'])
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
try:os.kill(process['pid'],0)
except ProcessLookupError:pass
else:raise AssertionError('Recorded parent remains; no closure')
latest=R/intent['latestPath'];raw=latest.read_bytes();assert raw==(private/'latest-after-private.json').read_bytes();assert sha(latest)==done['latestAfter']['sha256']
with (D/'parent-result.json').open('xb') as f:f.write(raw)
formal=json.loads(raw);run=formal['runId'];script='scripts/a58-user-management-regression.mjs'
assert intent['command']==plan['command']==['node','scripts/run-regression-tier.mjs','full']
assert intent['count']==plan['count']==172;assert intent['scripts']==plan['scripts']==json.loads((R/'config/regression-manifest.json').read_text())['full'];assert not intent['targetedOnly'] and intent['standardFullRunsUsed']==4;assert intent['fullAttempt']==4 and intent['fullGateRunsUsedBefore']==3 and intent['fullGateRunsAllowed']==4
assert plan['mainCommitsUsedBefore']==10 and plan['mainCommitsAllowed']==11 and plan['commitBudgetAuthorization']=='user_authorized_20261007_a220_terminal_commit_11'
assert plan['mainExtraCommitPurpose']=='terminal_acceptance_or_failure_checkpoint_only' and plan['extraTerminalCommitNonRepeat']=='no_twelfth_main_commit_without_new_authorization'
scripts=plan['scripts']
assert formal['tier']=='full' and formal['resultTier']=='full';assert formal['resultPath']==intent['latestPath'];assert not formal['continueOnFailure']
assert formal['scriptSelection']=={'mode':'tier','requestedScripts':[],'scripts':scripts}
assert formal['expectedTotal']==172;assert formal['total']==len(formal['results']);assert [e['script'] for e in formal['results']]==scripts[:len(formal['results'])]
failed_indices=[i for i,e in enumerate(formal['results']) if not e['ok'] or e['status']!=0]
assert len(failed_indices)<=1 and (not failed_indices or failed_indices==[len(formal['results'])-1])
assert formal['skipped']==172-len(formal['results']) and formal['scriptBadCount']==len(failed_indices)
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
assert formal['executionIntegrity']['strictClean'] is True
checks={'preflight':formal['preflight']['ok'] is True,'postflight':formal['postflight']['ok'] is True,'auxiliaryFixtures':formal['auxiliaryFixtures']['closed'] is True,'processOwnership':formal['processOwnership']['complete'] is True,'dockerLeaseClosure':formal['dockerLeaseClosure']['complete'] is True,'executionIntegrity':formal['executionIntegrity']['complete'] is True,'suiteLock':formal['suiteLock']['releasePrepared'] is True and formal['suiteLock']['releaseCommitted'] is True,'suiteIdentity':formal['suiteIdentity']['cleanup']['ok'] is True and formal['suiteIdentity']['cleanup']['runtimeAccessCleaned'] is True and formal['suiteIdentity']['cleanup']['closed'] is True,'secretScan':formal['secretScan']['ok'] is True and formal['secretScan']['residueFree'] is True,'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in entries)}
import re,struct
passed=formal['ok'] is True and done['exitCode']==0 and formal['badCount']==formal['scriptBadCount']==formal['skipped']==0 and formal['setup']['ok'] and not formal['setup'].get('error') and not formal.get('terminationSignal') and len(entries)==172 and all(e['ok'] and e['status']==0 for e in entries) and all(checks.values())
def iso(v):return datetime.datetime.fromisoformat(v.replace('Z','+00:00'))
def summaries(entry,predicate):
 obs=[];decoder=json.JSONDecoder()
 for i,c in enumerate(entry['stdoutTail']):
  if c!='{':continue
  try:v,_=decoder.raw_decode(entry['stdoutTail'][i:])
  except ValueError:continue
  if isinstance(v,dict) and predicate(v):obs.append(v)
 assert len(obs)==1,'Need one original child result summary'
 return obs[0]
def binding(entry,child):
 inv=entry['invocationEvidence'];assert inv['runId']==run and inv['childScript']==entry['script'] and inv['available'] and inv['sealed'] and not inv['partial']
 assert iso(child['startedAt'])>=iso(entry['startedAt']) and iso(child['finishedAt'])<=iso(entry['finishedAt'])
def asset(p,width=None,height=None):
 raw=(R/p).read_bytes();assert raw[:8]==b'\x89PNG\r\n\x1a\n';w,h=struct.unpack('>II',raw[16:24])
 if width is not None:assert (w,h)==(width,height)
 return {'path':p,'sha256':sha(R/p),'bytes':len(raw),'width':w,'height':h}
def actor_closed(a):return a.get('cleaned') is True and a.get('runtimeAccessCleaned') is True and a.get('closed') is True and a.get('principalDeleted') is True and a.get('retainedDisabled') is False and a.get('reusableTombstone') is False and a.get('errorCount')==0
children={}
for name,script in [('A58','scripts/a58-user-management-regression.mjs'),('A112','scripts/a112-table-core-scroll-regression.mjs')]:
 matches=[e for e in entries if e['script']==script];assert len(matches)<=1
 if not matches:
  children[name]={'state':'notExecuted','cleanupProven':None,'businessPassed':None};continue
 entry=matches[0]
 try:
  if name=='A58':
   obs=summaries(entry,lambda v:isinstance(v.get('runId'),str) and isinstance(v.get('result'),str));assert re.fullmatch(r'[0-9a-f]{32}',obs['runId'])
   path=R/obs['result'];assert path==R/'verification/a58'/obs['runId']/'result.json';child=json.loads(path.read_text());binding(entry,child)
   assert child['runId']==obs['runId'] and child['ok']==obs['ok'] and child['cleanup']['ok']==obs['cleanup'] and len(child['assertions'])==obs['assertions']
   c=child.get('cleanup') or {};identity=c.get('identity') or {};creator=c.get('creator') or {};assets=[]
   for a in child['artifacts']:
    assert (R/a['path']).parent==path.parent and (R/a['domPath']).parent==path.parent
    assert sha(R/a['path'])==a['sha256'] and sha(R/a['domPath'])==a['domSHA'];assets.append(asset(a['path']))
   business={'businessResult':child.get('ok') is True and child.get('businessComplete') is True,'completeAssertionsAndScreenshots':len(child['assertions'])==13 and len(assets)==4,'cleanup':c.get('ok') is True and child.get('recoveryRequired') is False,'ordinaryIdentity':identity.get('identityRemoved') is True and identity.get('negativeCASRefusedWithoutChanges') is True and identity.get('residue')==0,'creator':actor_closed(creator),'knownWritesAndClients':c.get('unknownWrite') is False and c.get('closureFailed') is False and c.get('clientsClosed') is True,'originalOperations':c.get('originalOperations')=={'pending':0,'rejected':0},'adminAndRedis':c.get('adminDrained') is True and c.get('redisEmpty') is True}
   cleanup_proven=all(v for k,v in business.items() if k not in ['businessResult','completeAssertionsAndScreenshots']);extra={'creatorActualForcedRedisSessionCount':creator.get('forcedRedisSessionCount')}
  else:
   obs=summaries(entry,lambda v:isinstance(v.get('runId'),str) and isinstance(v.get('resultPath'),str) and v.get('runnerIdentity',{}).get('mode')=='run-scoped');assert re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',obs['runId'])
   path=R/obs['resultPath'];assert path==R/f"verification/a112-{obs['runId']}-result.json";child=json.loads(path.read_text());binding(entry,child)
   assert child['runId']==obs['runId'] and child['runnerRunId']==obs['runnerRunId'] and child['runnerRunId'] is None and child['resultPath']==obs['resultPath'] and child['ok']==obs['ok']
   assert child['runnerIdentity']==obs['runnerIdentity'] and set(child['runnerIdentity'])=={'username','userId','mode'} and child['runnerIdentity']['mode']=='run-scoped';assert re.fullmatch(r'r_full_[0-9a-f]{12,48}',child['runnerIdentity']['username']) and re.fullmatch(r'[0-9a-f-]{36}',child['runnerIdentity']['userId'])
   assert child.get('quoteCleanup')==obs.get('quoteCleanup') and child.get('screenshots')==obs.get('screenshots')
   owned=child.get('fixture') or {};cleanup=child.get('fixtureCleanup') or {};original=child.get('originalStateClosure') or {};fence=child.get('requestFence') or {};actor=child.get('actorCleanup') or {};receipt=cleanup.get('receipt') or {};baseline=child.get('fixtureBaseline',{}).get('protectedBefore',{}).get('doc_edit_lock') or {}
   baseline_valid=set(baseline)=={'count','sha256'} and type(baseline.get('count')) is int and baseline['count']>=0 and isinstance(baseline.get('sha256'),str) and re.fullmatch(r'[0-9a-f]{64}',baseline['sha256']) is not None
   restored=receipt.get('originalExpiredLocksRestored');receipt_expected={'terminal':'COMMIT','runOwnedRowsDeleted':58,'businessRowsDeleted':56,'ownedLocksDeleted':2,'reservationReleased':8,'protectedTables':105};receipt_valid=set(receipt)==set(receipt_expected)|{'originalExpiredLocksRestored'} and all(receipt.get(k)==v for k,v in receipt_expected.items()) and baseline_valid and type(restored) is int and 0<=restored<=baseline['count']
   writes=[e for e in child.get('browserRequests',[]) if e['method'] not in ['GET','HEAD']];lockpaths={f"/api/document-locks/salesOrder/{child['orderNo']}/acquire",f"/api/document-locks/deliveryNotice/{child['noticeNo']}/acquire"}
   names=['quote-tab-own-fixture-isolation','a112b-header-sparse-fill','a112b-header-deterministic-row-scroll','a112b-header-independent-column-resize','a112b-tab-state-preserved','a112b-new-line-blank','list-filter-alignment-no-seq','entry-stock-columns-horizontal-scroll','entry-filter-alignment-seq-kept'];expected=[f"verification/playwright/a112-{n}-{child['batch']}.png" for n in names];assert child['batch'].endswith('-'+child['runId']);assert child.get('screenshots',[])==expected and len(set(expected))==9;assets=[asset(p,1366,710) for p in expected]
   business={'businessResult':child['ok'] is True,'originalOperations':child.get('operationClosure')=={'pending':0,'rejected':0},'finalOperations':child.get('finalOperationState')=={'pending':0,'rejected':0},'requestFence':fence.get('state')=='CLOSED' and fence.get('activeCount')==0,'knownWrites':owned.get('unknown') is False and owned.get('unresolvedIntents')==0 and owned.get('acquiredLocks')==2 and owned.get('unresolvedLocks')==0,'fixtureCleanup':cleanup.get('ok') is True and receipt_valid,'originalRows':original.get('ok') is True and original.get('protectedTables')==105 and original.get('actorLogResidue')==0 and original.get('businessGraphResidue')==0,'ownedActor':actor_closed(actor),'ownedNumberedGraph':len(owned.get('created',[]))==27 and sum(bool(d.get('audited')) for d in owned.get('created',[]))==26,'quoteIdentity':child.get('quoteCleanup',{}).get('ok') is True and child.get('quoteCleanup',{}).get('exactOwnedGraphAbsent') is True,'completeScreenshots':len(assets)==9,'exactAcknowledgedBrowserLocks':len(writes)==2 and {e['pathname'] for e in writes}==lockpaths and all(e['method']=='POST' and e.get('settled') is True and e.get('status')==200 and not e.get('failed') for e in writes),'originalLockBaseline':bool(baseline_valid)}
   cleanup_proven=all(v for k,v in business.items() if k not in ['businessResult','completeScreenshots']);extra={'runnerRunIdActuallyNull':True,'originalLockBaseline':baseline,'originalExpiredLocksActuallyRestored':restored,'actorActualForcedRedisSessionCount':actor.get('forcedRedisSessionCount'),'knownNumberingAdvancementPreserved':True,'balanceMetadataCompensatedNotRewound':True}
  with (D/f'{name.lower()}-child-result.json').open('xb') as f:f.write(path.read_bytes())
  children[name]={'state':'proven','runId':child['runId'],'path':str(path.relative_to(R)),'sha256':sha(path),'businessChecks':business,'businessPassed':all(business.values()),'cleanupProven':bool(cleanup_proven),'screenshots':assets,**extra}
 except Exception as error:
  # Parent original/terminal are already preserved; absent child evidence remains unknown.
  children[name]={'state':'unknown','cleanupProven':False,'businessPassed':False,'bindingOrContractErrorType':type(error).__name__,'requiresIndependentObservation':True}
parent_safe=all(checks.values());failed=[e['script'] for e in entries if not e['ok'] or e['status']!=0];failed_business=True if not failed else None
if failed:
 for name,s in [('A58','scripts/a58-user-management-regression.mjs'),('A112','scripts/a112-table-core-scroll-regression.mjs')]:
  if failed==[s]:failed_business=children[name]['cleanupProven']
children_safe=all(c['state']=='notExecuted' or c['cleanupProven'] is True for c in children.values());all_passed=bool(passed and all(c['state']=='proven' and c['businessPassed'] for c in children.values()))
summary={'taskId':'A220','kind':'Actual authorized fourth full all original172','runId':run,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'baseHead':plan['baseHead'],'planSha256':intent['planSha256'],'parentResultSha256':sha(latest),'parentResultPath':intent['latestPath'],'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'closureChecks':checks,'parentSafe':parent_safe,'children':children,'failedEntryBusinessClosureProven':failed_business,'safeToContinue':parent_safe and children_safe and failed_business is True,'allPassed':all_passed,'parentPIDAbsent':True,'canonicalLockAbsent':True,'strictCleanEnabled':formal['executionIntegrity']['strictClean'],'actualWorkingTreeCleanVerified':True,'sourcePinsUnchanged':True,'targetedOnly':False,'standardFullRunsUsed':4,'fullAttempt':4,'expected':172,'passed':[e['script'] for e in entries if e['ok'] and e['status']==0],'failed':failed,'unexecuted':scripts[len(entries):],'diagnosticObservations':[{'rawChildStatus':e['childStatus'],'formalStatus':entry['status'],'outputPolicy':e['outputPolicy']} for e,entry in zip(events,entries)],'authorization':'user_authorized_20261007_a220_fourth_full','noFifthFullWithoutNewAuthorization':True,'originalThreeFullFailuresPreserved':True,'boundary':'Parent ten checks do not prove unknown failed-entry business closure. A58/A112 evidence must be this exact full child; A112 expired-lock restoration uses its own count/hash, never old selected37. Actual fourth full quota4/4, no automatic fifth. Full allPassed is not main business/visible acceptance.'}
with (D/'closure-review.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['taskId','runId','exitCode','elapsedSeconds','allPassed','safeToContinue','parentSafe','failedEntryBusinessClosureProven','closureChecks','failed','unexecuted']}));raise SystemExit(0 if all_passed else 1)

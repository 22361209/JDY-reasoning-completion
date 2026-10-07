from pathlib import Path
import datetime,json,hashlib,subprocess,os,tempfile,struct,re
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r16/selected-01';sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());private=Path(intent['privateEvidenceDirectory'])
raw=(private/'latest-after-private.json').read_bytes()
with (D/'parent-result.json').open('xb') as f:f.write(raw)
p=json.loads(raw);summary={'taskId':'A220-R16','runId':p['runId'],'executionHead':plan['baseHead'],'parentSha256':sha(D/'parent-result.json'),'targetedOnly':True,'newStandardFull':False,'standardFullRunsUsed':4,'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'allPassed':False,'parentSafe':False,'childClosureProven':None,'safeToContinue':False,'originalFourFullFailuresPreserved':True,'boundary':'One selected entry only. External anomalous baseline preserved, not declared valid. Original public disabled fixtures and numbering advancement are intentional; no full-wide zero-residue claim.'}
try:
 assert raw==(R/intent['latestPath']).read_bytes() and sha(D/'parent-result.json')==done['latestAfter']['sha256']
 terminal=json.loads((D/'terminal.json').read_text());process=json.loads((D/'process.json').read_text())
 assert process['pid']==terminal['parentPid']==done['parentPid']
 assert terminal['exitCode']==done['exitCode'] and terminal['endedAt']==done['endedAt'] and terminal['elapsedSeconds']==done['elapsedSeconds']
 assert sha(D/'frozen-plan.json')==intent['planSha256'] and sha(D/'frozen-readiness.json')==intent['readinessSha256']
 assert sha(D/'frozen-task.md')==plan['currentTaskSha256'] and sha(D/'executed-wrapper.py')==intent['wrapperSha256']
 readiness=json.loads((D/'frozen-readiness.json').read_text())
 assert readiness['planSha256']==intent['planSha256'] and readiness['baseHead']==plan['baseHead'] and readiness['runWrapperSha256']==intent['wrapperSha256']
 assert readiness['ok'] and readiness['independentConcreteReviewAccepted']
 iso=lambda v:datetime.datetime.fromisoformat(v.replace('Z','+00:00'))
 assert iso(p['startedAt'])>=iso(intent['startedAt']) and iso(p['finishedAt'])<=iso(terminal['endedAt'])
 assert p['runId']==done['runId']==done['latestAfter']['runId'] and p['runId']!=intent['latestBefore'].get('runId')
 assert p['resultPath']==intent['latestPath']
 assert plan['taskId']==intent['taskId']==done['taskId']=='A220-R16'
 assert terminal['standardFullRunsUsed']==process['standardFullRunsUsed']==done['standardFullRunsUsed']==intent['standardFullRunsUsed']==plan['standardFullRunsUsed']==4
 assert intent['targetedOnly'] and done['targetedOnly'] and not intent['newStandardFull'] and not done['newStandardFull']
 assert p['tier']=='full' and p['resultTier']=='full-only-a163-cash-transfer-regression' and not p['continueOnFailure']
 assert p['scriptSelection']=={'mode':'selected','requestedScripts':plan['scripts'],'scripts':plan['scripts']}
 assert plan['count']==1 and plan['standardFullRunsUsed']==4 and plan['targetedOnly'] and not plan['newStandardFull']
 assert p['expectedTotal']==1 and p['total']==len(p['results']) and p['total']<=1
 events=json.loads((private/'diagnostics-private.json').read_text());assert len(events)==len(p['results'])==done['diagnosticEvents']
 assert [e['script'] for e in events]==[e['script'] for e in p['results']]
 assert all(e['runId']==p['runId'] and e['tier']==p['tier'] and e['diagnosticOnly'] and e['acceptance']=='pending-closure' for e in events)
 assert intent['command']==plan['command']==['node','scripts/run-regression-tier.mjs','full','--only','scripts/a163-cash-transfer-regression.mjs']
 assert done['inputPinsUnchanged'] and done['canonicalLockAbsent'] and done['processMetadataComplete']
 assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
 try:os.kill(done['parentPid'],0)
 except ProcessLookupError:pass
 else:raise AssertionError('parent still exists')
 assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=R)
 assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==plan['baseHead']
 for path,value in plan['sourcePins'].items():assert sha(R/path)==value
 readiness=json.loads((D/'frozen-readiness.json').read_text());assert sha(Path(__file__))==readiness['closeWrapperSha256']
 for pin in plan['evidencePins']+readiness['reviewPins']:assert sha(R/pin['path'])==pin['sha256']
 checks={'preflight':p['preflight']['ok'],'postflight':p['postflight']['ok'],'auxiliaryFixtures':p['auxiliaryFixtures']['closed'],'processOwnership':p['processOwnership']['complete'],'dockerLeaseClosure':p['dockerLeaseClosure']['complete'],'executionIntegrity':p['executionIntegrity']['complete'] and p['executionIntegrity']['strictClean'],'suiteLock':p['suiteLock']['releasePrepared'] and p['suiteLock']['releaseCommitted'],'suiteIdentity':p['suiteIdentity']['cleanup']['ok'] and p['suiteIdentity']['cleanup']['closed'] and p['suiteIdentity']['cleanup']['runtimeAccessCleaned'],'secretScan':p['secretScan']['ok'] and p['secretScan']['residueFree'],'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in p['results'])}
 assert all(type(v) is bool for v in checks.values());summary.update(parentTenChecks=checks,parentSafe=all(checks.values()),sourcePinsUnchanged=True,parentPIDAbsent=True,canonicalLockAbsent=True)
 for n in ['runtime-before-safe.json','runtime-after-safe.json']:assert json.loads((D/n).read_text())['ok']
 assert checks['secretScan'], 'Native child copy requires completed exact-secret scan'
 if p['results']:
  e=p['results'][0];assert e['script']==plan['scripts'][0]
  assert iso(p['startedAt'])<=iso(e['startedAt'])<=iso(e['finishedAt'])<=iso(p['finishedAt'])
  inv=e['invocationEvidence'];assert inv['runId']==p['runId'] and inv['childScript']==e['script'] and inv['available'] and inv['sealed'] and not inv['partial']
  childPath=R/'verification/a163-cash-transfer-regression.json';native=childPath.read_text();child=json.loads(native)
  # A163 prints its entire native JSON; the runner retains only the exact last
  # 4000 characters. Bind this suffix plus its fresh generatedAt and nonce.
  assert e['stdoutTail']==native[-4000:]
  iso=lambda v:datetime.datetime.fromisoformat(v.replace('Z','+00:00'))
  assert iso(e['startedAt'])<=iso(child['generatedAt'])<=iso(e['finishedAt'])
  assert re.fullmatch(r'[0-9]{14}-[0-9a-f]{8}',child['batch'])
  stamp=datetime.datetime.strptime(child['batch'][:14],'%Y%m%d%H%M%S').replace(tzinfo=datetime.timezone.utc)
  assert stamp>=iso(e['startedAt']).replace(microsecond=0) and stamp<=iso(e['finishedAt'])
  with (D/'child-result.json').open('x') as f:f.write(native)
  c=child['cleanup'];controller=child.get('ownedAccountSet') or {};g=c.get('globalActorOrphans') or {};logs=c.get('transferOnlyOperationLogs') or {};restore=c.get('ownedExactRestore') or {}
  cleanupChecks={k:c.get(k) is True for k in ['attempted','requestsDrained','identitiesClosed','businessRestored','publicBusinessRetained','tenantBusinessRestored','sessionsLoggedOut','clientsClosed','roleRemoved']}
  cleanupChecks.update(knownWrites=c.get('requestOutcomeUncertain') is False,originalOperations=c.get('pendingRequests')==0 and c.get('pendingBrowserWrites')==0,noPhaseErrors=c.get('phaseErrors')==[],exactOwnedRestore=restore.get('fullRowsComparedUnderLock') is True and restore.get('exactFactSetCompared') is True and restore.get('unknownDependenciesRejected') is True and restore.get('independentReadbackEmpty') is True and restore.get('deletionOrder')==['cash_transfer_fact','cash_transfer','md_financial_account'],exactOwnActorLogs=logs.get('capturedAfterLogout') is True and logs.get('capturedAfterDrain') is True and logs.get('exactIdsAbsent') is True and logs.get('actorRowsAbsent') is True and logs.get('capturedCount')==logs.get('removedCapturedCount')==len(logs.get('capturedIds',[])),ownedAccountClosure=all(controller.get(k) is True for k in ['attempted','ownershipVerified','ownershipRecheckPassed','clientsClosed','requestsDrained','identitiesClosed','removed','otherAccountsUnchanged','sharedAdminUnchanged','ok']) and controller.get('registeredActors')==controller.get('drainedActors')==controller.get('closedActors')==4 and controller.get('numberedDocuments')==1,externalRowsPreserved=g.get('baseline')==g.get('final')==1 and g.get('originalRowsPreserved') is True and re.fullmatch(r'[0-9a-f]{64}',str(g.get('baselineSha256',''))) is not None and g.get('baselineSha256')==g.get('finalSha256'))
  images=[]
  for scene in child.get('browser',[]):
   a=R/scene['screenshot'];assert a.name.endswith('-'+child['batch']+'.png')
   b=a.read_bytes();assert b[:8]==b'\x89PNG\r\n\x1a\n';w,h=struct.unpack('>II',b[16:24]);assert scene['viewport']==f'{w}x{h}'
   images.append({'path':str(a.relative_to(R)),'sha256':sha(a),'bytes':len(b),'width':w,'height':h})
  visualPair={scene['viewport'] for scene in child.get('browser',[])}=={'1440x900','390x844'} and len(images)==2
  summary.update(childBatch=child['batch'],childPath=str(childPath.relative_to(R)),childSha256=sha(childPath),childBoundByNativeTailAndWindow=True,childCleanupChecks=cleanupChecks,childClosureProven=all(cleanupChecks.values()),screenshots=images,externalAuditBaseline=g,actualPublicBusinessRetained=True,independentVisualReviewPending=True)
  summary['safeToContinue']=summary['parentSafe'] and summary['childClosureProven']
  summary['allPassed']=summary['safeToContinue'] and p['ok'] is True and done['exitCode']==0 and p['badCount']==p['scriptBadCount']==p['skipped']==0 and e['ok'] and e['status']==0 and child['ok'] and child['failure'] is None and visualPair
except Exception as error:
 summary['bindingOrClosureErrorType']=type(error).__name__
with (D/'closure-review.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['taskId','runId','exitCode','elapsedSeconds','allPassed','parentSafe','childClosureProven','safeToContinue']}));raise SystemExit(0 if summary['allPassed'] else 1)

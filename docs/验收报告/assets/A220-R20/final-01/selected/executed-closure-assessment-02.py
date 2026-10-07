from pathlib import Path
import datetime,json,hashlib,subprocess,os,tempfile,struct,re
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r20/selected-01';sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion-recovered-02.json').read_text());private=Path(intent['privateEvidenceDirectory']);readiness=json.loads((D/'frozen-readiness.json').read_text())
suppPath=R/'verification/a220-r20/closure-readiness-02.json';supp=json.loads(suppPath.read_text())
assert supp['ok'] and supp['independentConcreteReviewAccepted'] and supp['assessmentWrapperSha256']==sha(Path(__file__))
assert readiness['closeWrapperSha256']==supp['originalCloseWrapperSha256'] and readiness['ok'] and readiness['independentConcreteReviewAccepted']
assert sha(Path('/tmp/a220-r20-close-selected-01.py'))==supp['originalCloseWrapperSha256']
assert supp['originalCloseNotExecuted'] and supp['readbackWrapperSha256']==done['readbackWrapperSha256']
assert sha(Path('/tmp/a220-r20-readback-02.py'))==supp['readbackWrapperSha256']
assert sha(D/'runner-completion-recovered-02.json')==supp['recoveredCompletionSha256'] and supp['baseHead']==plan['baseHead']
assert supp['actualResultTier']=='full-only-a220-document-role-regression'
with (D/'frozen-closure-readiness-02.json').open('xb') as f:f.write(suppPath.read_bytes())
with (D/'executed-closure-assessment-02.py').open('xb') as f:f.write(Path(__file__).read_bytes())
raw=(private/'latest-after-recovered-private-02.json').read_bytes()
with (D/'parent-result.json').open('xb') as f:f.write(raw)
p=json.loads(raw);summary={'taskId':'A220-R20','runId':p['runId'],'executionHead':plan['baseHead'],'parentSha256':sha(D/'parent-result.json'),'targetedOnly':True,'newStandardFull':False,'standardFullRunsUsed':4,'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'allPassed':False,'parentSafe':False,'childClosureProven':None,'safeToContinue':False,'originalFourFullFailuresPreserved':True,'originalLauncherFailurePreserved':True,'originalCloseNotExecuted':True,'plannedResultTierMismatchPreserved':True,'actualResultTier':supp['actualResultTier'],'closureAssessmentSha256':sha(Path(__file__)),'boundary':'Only failed role; all other unchanged business entries are prior source-applicable separate runs, guard diff directly tested. Original full FAIL records remain. Independent role visual review still required.'}
try:
 assert raw==(R/supp['actualLatestPath']).read_bytes() and sha(D/'parent-result.json')==done['latestAfter']['sha256']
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
 assert p['resultPath']==supp['actualLatestPath'] and intent['latestPath']==supp['originalExpectedLatestPath'] and p['runId']==supp['runId']
 assert plan['taskId']==intent['taskId']==done['taskId']=='A220-R20'
 assert terminal['standardFullRunsUsed']==process['standardFullRunsUsed']==done['standardFullRunsUsed']==intent['standardFullRunsUsed']==plan['standardFullRunsUsed']==4
 assert intent['targetedOnly'] and done['targetedOnly'] and not intent['newStandardFull'] and not done['newStandardFull']
 assert p['tier']=='full' and p['resultTier']=='full-only-a220-document-role-regression' and not p['continueOnFailure']
 assert p['scriptSelection']=={'mode':'selected','requestedScripts':plan['scripts'],'scripts':plan['scripts']}
 assert plan['count']==1 and plan['standardFullRunsUsed']==4 and plan['targetedOnly'] and not plan['newStandardFull']
 assert p['expectedTotal']==1 and p['total']==len(p['results']) and p['total']<=1
 events=json.loads((private/'diagnostics-recovered-private-02.json').read_text());assert len(events)==len(p['results'])==done['diagnosticEvents']
 assert [e['script'] for e in events]==[e['script'] for e in p['results']]
 assert all(e['runId']==p['runId'] and e['tier']==p['tier'] and e['diagnosticOnly'] and e['acceptance']=='pending-closure' for e in events)
 assert intent['command']==plan['command']==['node','scripts/run-regression-tier.mjs','full']+sum((['--only',x] for x in plan['scripts']),[])
 assert done['inputPinsUnchanged'] and done['canonicalLockAbsent'] and done['processMetadataComplete']
 assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
 try:os.kill(done['parentPid'],0)
 except ProcessLookupError:pass
 else:raise AssertionError('parent still exists')
 assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=R)
 assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip()==plan['baseHead']
 for path,value in plan['sourcePins'].items():assert sha(R/path)==value
 checks={'preflight':p['preflight']['ok'],'postflight':p['postflight']['ok'],'auxiliaryFixtures':p['auxiliaryFixtures']['closed'],'processOwnership':p['processOwnership']['complete'],'dockerLeaseClosure':p['dockerLeaseClosure']['complete'],'executionIntegrity':p['executionIntegrity']['complete'] and p['executionIntegrity']['strictClean'],'suiteLock':p['suiteLock']['releasePrepared'] and p['suiteLock']['releaseCommitted'],'suiteIdentity':p['suiteIdentity']['cleanup']['ok'] and p['suiteIdentity']['cleanup']['closed'] and p['suiteIdentity']['cleanup']['runtimeAccessCleaned'],'secretScan':p['secretScan']['ok'] and p['secretScan']['residueFree'],'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in p['results'])}
 assert all(type(v) is bool for v in checks.values());summary.update(parentTenChecks=checks,parentSafe=all(checks.values()),sourcePinsUnchanged=True,parentPIDAbsent=True,canonicalLockAbsent=True)
 for n in ['runtime-before-safe.json','runtime-after-safe-recovered-02.json']:assert json.loads((D/n).read_text())['ok']
 assert checks['secretScan'], 'Native child copy requires completed exact-secret scan'
 assert [e['script'] for e in p['results']]==plan['scripts'][:len(p['results'])]
 summary.update(executed=len(p['results']),passed=sum(e['ok'] and e['status']==0 for e in p['results']),unexecuted=plan['scripts'][len(p['results']):])
 for e in p['results']:
  assert iso(p['startedAt'])<=iso(e['startedAt'])<=iso(e['finishedAt'])<=iso(p['finishedAt'])
  inv=e['invocationEvidence'];assert inv['runId']==p['runId'] and inv['childScript']==e['script'] and inv['available'] and inv['sealed'] and not inv['partial']
 selectedPassed=p['ok'] is True and done['exitCode']==0 and p['badCount']==p['scriptBadCount']==p['skipped']==0 and len(p['results'])==1 and all(e['ok'] and e['status']==0 for e in p['results'])
 summary['selectedGatePassed']=selectedPassed

 for pin in plan['evidencePins']+readiness['reviewPins']+supp['reviewPins']:assert sha(R/pin['path'])==pin['sha256']
 roleEntries=[e for e in p['results'] if e['script']=='scripts/a220-document-role-regression.mjs']
 if roleEntries:
  e=roleEntries[0];nativeSummary=json.loads(e['stdoutTail'].strip());assert set(nativeSummary)=={'ok','run','matrix','failures','cleanup','result'}
  assert re.fullmatch(r'A220-[0-9a-f]{16}',nativeSummary['run']);token=nativeSummary['run'][5:]
  rolePath=R/('verification/a220/roles/'+token+'/result.json');assert nativeSummary['result']==str(rolePath.relative_to(R))
  roleRaw=rolePath.read_bytes();(D/'role-child-result.json').write_bytes(roleRaw);role=json.loads(roleRaw)
  assert role['run']==nativeSummary['run'] and role['token']==token
  assert iso(e['startedAt'])<=iso(role['startedAt'])<=iso(role['endedAt'])<=iso(e['finishedAt'])
  assert nativeSummary=={'ok':role['ok'],'run':role['run'],'matrix':len(role['matrix']),'failures':[x['code'] for x in role['failures']],'cleanup':[x['ok'] for x in role['cleanup']],'result':str(rolePath.relative_to(R))}
  assert len(role['sourcePins'])==22 and len({x['path'] for x in role['sourcePins']})==22
  assert all(x['sha256']==plan['sourcePins'][x['path']] for x in role['sourcePins']) and role['sourcePinsUnchanged'] is True
  checksRole={'ok':role['ok'] is True,'businessComplete':role.get('businessComplete') is True,'noFailures':role['failures']==[] and not role.get('failure'),'knownWrites':role['unknownWrite'] is False,'recoveryHealthy':role['recoveryFailed'] is False,'clientsClosed':role['clientsClosed'] is True,'ownedRolesRemoved':role['ownedRolesRemoved'] is True}
  matrix=role['matrix'];wanted={d+'/'+r for d in ['sales','purchase','inventory','production'] for r in ['R','RC','RA','RV','RD','EMPTY','ADMIN']}
  checksRole['matrix28']=len(matrix)==28 and {x['domain']+'/'+x['role'] for x in matrix}==wanted and all(x['ok'] is True for x in matrix)
  cleanup=role['cleanup'];checksRole['cleanupCount']=len(cleanup)==1
  if len(cleanup)==1:
   cl=cleanup[0];ctl=cl['controller']
   checksRole['cleanupPhases']=all(cl.get(k) is True for k in ['loggedOut','drained','businessRemoved','identitiesClosed','schemaRemoved','ok']) and cl['errors']==[]
   checksRole['controllerClosure']=all(ctl.get(k) is True for k in ['attempted','ownershipVerified','ownershipRecheckPassed','clientsClosed','requestsDrained','identitiesClosed','removed','otherAccountsUnchanged','sharedAdminUnchanged','ok']) and ctl.get('registeredActors')==ctl.get('drainedActors')==ctl.get('closedActors') and isinstance(ctl.get('registeredActors'),int) and ctl['registeredActors']>0
  protected=role.get('protectedChecks',[]);checksRole['originalStateProtected']={'owned-roles-only','business-complete','roles-restored','final'}<=set(protected) and all(d+'-'+r in protected for d in ['sales','purchase','inventory','production'] for r in ['R','RC','RA','RV','RD','EMPTY','ADMIN'])
  artifacts=role['artifacts'];images=[x for x in artifacts if x.get('path','').endswith('.png')];lists=[x for x in artifacts if x.get('kind')=='actual-list-download'];documents=[x for x in artifacts if x.get('kind')=='actual-document-download'];prints=[x for x in artifacts if x.get('kind')=='actual-print-popup']
  checksRole['artifactCounts']=len(artifacts)==70 and len(images)==46 and len(lists)==len(documents)==len(prints)==8 and role['screenshots']==[x['path'] for x in images] and len(set(role['screenshots']))==46
  files=[]
  for item in artifacts:
   if 'path' in item:
    fp=R/item['path'];assert fp.is_relative_to(rolePath.parent) and sha(fp)==item['sha256']
    files.append({'path':item['path'],'sha256':item['sha256'],'bytes':fp.stat().st_size})
   if item in images:
    data=fp.read_bytes();assert data[:8]==b'\x89PNG\r\n\x1a\n';w,h=struct.unpack('>II',data[16:24]);assert w==item['width'] and h==item['height']
    assert sha(R/item['dom'])==item['domSha256'] and item['actorId'] and item['accountSetId'] and re.fullmatch(r'[0-9a-f]{64}',item['snapshotSha256'])
   if item in documents:assert item['downloadCount']==1 and item['sha256']==item['responseSha256'] and item['suggestedFilename'].endswith('.csv')
   if item in prints:assert item['blobPopup'] is True and item['bytes']>0 and re.fullmatch(r'[0-9a-f]{64}',item['responseSha256']) and 'path' not in item
  checksRole['outputHashesBound']=True
  summary.update(roleRun=role['run'],roleResultPath=nativeSummary['result'],roleResultSha256=sha(rolePath),roleSummaryBound=True,roleChecks=checksRole,roleClosureProven=all(checksRole.values()),roleArtifacts=files,independentVisualReviewPending=True,pdfFilesSaved=False)
  summary['childClosureProven']=summary['roleClosureProven']
 summary['safeToContinue']=summary['parentSafe'] and summary['childClosureProven'] is True
 summary['allPassed']=summary['safeToContinue'] and selectedPassed
except Exception as error:
 summary['bindingOrClosureErrorType']=type(error).__name__;summary['bindingOrClosureErrorLine']=error.__traceback__.tb_lineno
with (D/'closure-review-02.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['taskId','runId','exitCode','elapsedSeconds','allPassed','parentSafe','childClosureProven','safeToContinue']}));raise SystemExit(0 if summary['allPassed'] else 1)

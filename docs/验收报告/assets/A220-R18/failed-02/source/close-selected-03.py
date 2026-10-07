from pathlib import Path
import datetime,json,hashlib,subprocess,os,tempfile,struct,re
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r18/selected-02';sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
suppPath=R/'verification/a220-r18/selected-closure-readiness-03.json';supp=json.loads(suppPath.read_text())
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());private=Path(intent['privateEvidenceDirectory'])
assert supp['ok'] and supp['independentConcreteReviewAccepted'] and sha(Path(__file__))==supp['assessmentWrapperSha256']
assert supp['taskId']=='A220-R18' and supp['originalCloseWrapperNotExecuted'] is True
with (D/'executed-closure-assessment-03.py').open('xb') as f:f.write(Path(__file__).read_bytes())
with (D/'frozen-closure-readiness-03.json').open('xb') as f:f.write(suppPath.read_bytes())
raw=(private/'latest-after-private.json').read_bytes()
with (D/'parent-result.json').open('xb') as f:f.write(raw)
p=json.loads(raw);summary={'taskId':'A220-R18','runId':p['runId'],'executionHead':plan['baseHead'],'parentSha256':sha(D/'parent-result.json'),'targetedOnly':True,'newStandardFull':False,'standardFullRunsUsed':4,'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'allPassed':False,'parentSafe':False,'childClosureProven':None,'safeToContinue':False,'originalFourFullFailuresPreserved':True,'boundary':'Only final ordered10; 119+repairedA163+41+repairedA210 are source-applicable separate runs. Original full FAIL records remain. Independent role visual review still required; no entire-suite-in-one-run claim.'}
try:
 summary.update(originalCloseWrapperExecuted=False,originalCloseWrapperSha256=supp['originalCloseWrapperSha256'],closureAssessmentSha256=sha(Path(__file__)),supplementalReadinessPath=str(suppPath.relative_to(R)),supplementalReadinessSha256=sha(suppPath),selectorNonRunDirectoriesExcluded=True)
 assert supp['baseHead']==plan['baseHead'] and supp['planSha256']==intent['planSha256'] and supp['frozenReadinessSha256']==intent['readinessSha256']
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
 assert plan['taskId']==intent['taskId']==done['taskId']=='A220-R18'
 assert terminal['standardFullRunsUsed']==process['standardFullRunsUsed']==done['standardFullRunsUsed']==intent['standardFullRunsUsed']==plan['standardFullRunsUsed']==4
 assert intent['targetedOnly'] and done['targetedOnly'] and not intent['newStandardFull'] and not done['newStandardFull']
 assert p['tier']=='full' and p['resultTier']=='full-selected-10-de1a348fbb946d45' and not p['continueOnFailure']
 assert p['scriptSelection']=={'mode':'selected','requestedScripts':plan['scripts'],'scripts':plan['scripts']}
 assert plan['count']==10 and plan['standardFullRunsUsed']==4 and plan['targetedOnly'] and not plan['newStandardFull']
 assert p['expectedTotal']==10 and p['total']==len(p['results']) and p['total']<=10
 events=json.loads((private/'diagnostics-private.json').read_text());assert len(events)==len(p['results'])==done['diagnosticEvents']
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
 readiness=json.loads((D/'frozen-readiness.json').read_text());assert sha(Path('/tmp/a220-r18-close-selected-02.py'))==readiness['closeWrapperSha256']==supp['originalCloseWrapperSha256']
 for pin in plan['evidencePins']+readiness['reviewPins']+supp['reviewPins']:assert sha(R/pin['path'])==pin['sha256']
 checks={'preflight':p['preflight']['ok'],'postflight':p['postflight']['ok'],'auxiliaryFixtures':p['auxiliaryFixtures']['closed'],'processOwnership':p['processOwnership']['complete'],'dockerLeaseClosure':p['dockerLeaseClosure']['complete'],'executionIntegrity':p['executionIntegrity']['complete'] and p['executionIntegrity']['strictClean'],'suiteLock':p['suiteLock']['releasePrepared'] and p['suiteLock']['releaseCommitted'],'suiteIdentity':p['suiteIdentity']['cleanup']['ok'] and p['suiteIdentity']['cleanup']['closed'] and p['suiteIdentity']['cleanup']['runtimeAccessCleaned'],'secretScan':p['secretScan']['ok'] and p['secretScan']['residueFree'],'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in p['results'])}
 assert all(type(v) is bool for v in checks.values());summary.update(parentTenChecks=checks,parentSafe=all(checks.values()),sourcePinsUnchanged=True,parentPIDAbsent=True,canonicalLockAbsent=True)
 for n in ['runtime-before-safe.json','runtime-after-safe.json']:assert json.loads((D/n).read_text())['ok']
 assert checks['secretScan'], 'Native child copy requires completed exact-secret scan'
 assert [e['script'] for e in p['results']]==plan['scripts'][:len(p['results'])]
 summary.update(executed=len(p['results']),passed=sum(e['ok'] and e['status']==0 for e in p['results']),unexecuted=plan['scripts'][len(p['results']):])
 for e in p['results']:
  assert iso(p['startedAt'])<=iso(e['startedAt'])<=iso(e['finishedAt'])<=iso(p['finishedAt'])
  inv=e['invocationEvidence'];assert inv['runId']==p['runId'] and inv['childScript']==e['script'] and inv['available'] and inv['sealed'] and not inv['partial']
 selectedPassed=p['ok'] is True and done['exitCode']==0 and p['badCount']==p['scriptBadCount']==p['skipped']==0 and len(p['results'])==10 and all(e['ok'] and e['status']==0 for e in p['results'])
 summary['selectedGatePassed']=selectedPassed
 nativeChildren=[]
 for e in p['results']:
  if e['script']=='scripts/a220-document-role-regression.mjs':continue
  tag=re.match(r'scripts/(a21[1-9])-',e['script']).group(1);found=[]
  for fp in (R/('verification/'+tag)).glob('*/result.json'):
   if not re.fullmatch('[0-9a-f]{16}',fp.parent.name):continue
   child=json.loads(fp.read_text());assert isinstance(child,dict)
   end=child.get('generatedAt') or child.get('endedAt')
   if end and child.get('startedAt') and iso(e['startedAt'])<=iso(child['startedAt'])<=iso(end)<=iso(e['finishedAt']):found.append((fp,child))
  assert len(found)==1,'Expected one original native child in its formal invocation window'
  fp,child=found[0];rawChild=fp.read_bytes();assert re.fullmatch('[0-9a-f]{16}',child['token']) and fp.parent.name==child['token'] and child['run']==tag.upper()+'-'+child['token']
  target=D/'children'/(tag+'-result.json');target.parent.mkdir(exist_ok=True)
  with target.open('xb') as f:f.write(rawChild)
  if tag in ['a211','a212','a213']:assert e['stdoutTail']==rawChild.decode()[-4000:]
  else:
   childSummary={'ok':child['ok'],'assertions':len(child['assertions']),'screenshots':child['screenshots'],'cleanup':[{'label':x['label'],'ok':x['ok'],'errors':x['errors']} for x in child['cleanup']],'resultPath':str(R/('verification/'+Path(e['script']).stem+'.json'))}
   if tag in ['a214','a215']:childSummary['durableResultPath']=str(fp)
   assert e['stdoutTail']==(json.dumps(childSummary,ensure_ascii=False,indent=2)+'\n')[-4000:]
  childChecks={'nativePassed':child['ok'] is True and not child.get('failure')}
  if tag in ['a211','a212','a213']:
   childChecks.update(cleanup=child['cleanup'] is True,noCleanupFailures=child['cleanupFailures']==[],knownWrites=child['unknownOutcome'] is False,recoveryHealthy=child['recovery']['failed'] is False,businessRemoved=child.get('businessRemoved') is True)
   if tag=='a211':childChecks['roleRemoved']=child.get('roleRemoved') is True
  else:
   childChecks.update(businessComplete=child['businessComplete'] is True,knownWrites=child['unknownWrite'] is False,recoveryHealthy=child['recoveryFailed'] is False,clientsClosed=child['clientsClosed'] is True,cleanupPresent=len(child['cleanup'])>0)
   for n,cl in enumerate(child['cleanup']):
    ctl=cl['controller'];childChecks['fixture'+str(n)]=all(cl.get(k) is True for k in ['loggedOut','drained','businessRemoved','identitiesClosed','schemaRemoved','ok']) and cl['errors']==[] and all(ctl.get(k) is True for k in ['attempted','ownershipVerified','ownershipRecheckPassed','clientsClosed','requestsDrained','identitiesClosed','removed','otherAccountsUnchanged','sharedAdminUnchanged','ok']) and ctl.get('registeredActors')==ctl.get('drainedActors')==ctl.get('closedActors') and isinstance(ctl.get('registeredActors'),int) and ctl['registeredActors']>0
   if tag!='a214':
    childChecks['sourcePinsUnchanged']=child.get('sourcePinsUnchanged') is True
   if tag not in ['a214']:childChecks['ownedDocumentLocksReleased']=all(x.get('documentLocksReleased') is True for x in child['cleanup'])
  artifacts=[];artifactPins={}
  for arrayName in ['artifacts','samples','downloads']:
   for artifact in child.get(arrayName,[]):
    if 'path' not in artifact:
     assert arrayName=='artifacts'
     continue
    file=R/artifact['path'];assert file.resolve(strict=True).is_relative_to(fp.parent.resolve()) and sha(file)==artifact['sha256']
    size=file.stat().st_size
    for sizeKey in ['bytes','size']:
     if sizeKey in artifact:assert size==artifact[sizeKey]
    pin={'path':artifact['path'],'sha256':artifact['sha256'],'bytes':size}
    if pin['path'] in artifactPins:assert artifactPins[pin['path']]==pin
    else:
     artifactPins[pin['path']]=pin;artifacts.append(dict(pin,evidenceArray=arrayName))
    if artifact.get('dom'):
     dom=R/artifact['dom'];assert dom.resolve(strict=True).is_relative_to(fp.parent.resolve()) and sha(dom)==artifact['domSha256']
     domPin={'path':artifact['dom'],'sha256':artifact['domSha256'],'bytes':dom.stat().st_size}
     if domPin['path'] in artifactPins:assert artifactPins[domPin['path']]==domPin
     else:
      artifactPins[domPin['path']]=domPin;artifacts.append(dict(domPin,evidenceArray=arrayName,kind='dom'))
  nativeChildren.append({'script':e['script'],'run':child['run'],'path':str(fp.relative_to(R)),'sha256':sha(fp),'summaryBound':True,'checks':childChecks,'closed':all(childChecks.values()),'artifacts':artifacts,'independentBusinessVisualReviewPending':True})
 summary['nativeChildren']=nativeChildren
 summary['priorNineChildrenClosed']=len(nativeChildren)==min(9,len(p['results'])) and all(x['closed'] for x in nativeChildren)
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
  summary['childClosureProven']=summary['roleClosureProven'] and summary['priorNineChildrenClosed']
 summary['safeToContinue']=summary['parentSafe'] and summary['childClosureProven'] is True
 summary['allPassed']=summary['safeToContinue'] and selectedPassed
except Exception as error:
 summary['bindingOrClosureErrorType']=type(error).__name__;summary['bindingOrClosureErrorLine']=error.__traceback__.tb_lineno
with (D/'closure-review-03.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['taskId','runId','exitCode','elapsedSeconds','allPassed','parentSafe','childClosureProven','safeToContinue']}));raise SystemExit(0 if summary['allPassed'] else 1)

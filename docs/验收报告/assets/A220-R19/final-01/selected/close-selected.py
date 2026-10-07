from pathlib import Path
import datetime,json,hashlib,subprocess,os,tempfile,struct,re
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r19/selected-01';sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
plan=json.loads((D/'frozen-plan.json').read_text());intent=json.loads((D/'intent.json').read_text());done=json.loads((D/'runner-completion.json').read_text());private=Path(intent['privateEvidenceDirectory'])
raw=(private/'latest-after-private.json').read_bytes()
with (D/'parent-result.json').open('xb') as f:f.write(raw)
p=json.loads(raw);summary={'taskId':'A220-R19','runId':p['runId'],'executionHead':plan['baseHead'],'parentSha256':sha(D/'parent-result.json'),'targetedOnly':True,'newStandardFull':False,'standardFullRunsUsed':4,'exitCode':done['exitCode'],'elapsedSeconds':done['elapsedSeconds'],'allPassed':False,'parentSafe':False,'childClosureProven':None,'safeToContinue':False,'originalFourFullFailuresPreserved':True,'boundary':'Only repaired A210; original four full and R18 failure unchanged. Own fixture closure only, no global zero-residue claim or role acceptance.'}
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
 assert plan['taskId']==intent['taskId']==done['taskId']=='A220-R19'
 assert terminal['standardFullRunsUsed']==process['standardFullRunsUsed']==done['standardFullRunsUsed']==intent['standardFullRunsUsed']==plan['standardFullRunsUsed']==4
 assert intent['targetedOnly'] and done['targetedOnly'] and not intent['newStandardFull'] and not done['newStandardFull']
 assert p['tier']=='full' and p['resultTier']=='full-only-a210-material-capability-regression' and not p['continueOnFailure']
 assert p['scriptSelection']=={'mode':'selected','requestedScripts':plan['scripts'],'scripts':plan['scripts']}
 assert plan['count']==1 and plan['standardFullRunsUsed']==4 and plan['targetedOnly'] and not plan['newStandardFull']
 assert p['expectedTotal']==1 and p['total']==len(p['results']) and p['total']<=1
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
 readiness=json.loads((D/'frozen-readiness.json').read_text());assert sha(Path(__file__))==readiness['closeWrapperSha256']
 for pin in plan['evidencePins']+readiness['reviewPins']:assert sha(R/pin['path'])==pin['sha256']
 checks={'preflight':p['preflight']['ok'],'postflight':p['postflight']['ok'],'auxiliaryFixtures':p['auxiliaryFixtures']['closed'],'processOwnership':p['processOwnership']['complete'],'dockerLeaseClosure':p['dockerLeaseClosure']['complete'],'executionIntegrity':p['executionIntegrity']['complete'] and p['executionIntegrity']['strictClean'],'suiteLock':p['suiteLock']['releasePrepared'] and p['suiteLock']['releaseCommitted'],'suiteIdentity':p['suiteIdentity']['cleanup']['ok'] and p['suiteIdentity']['cleanup']['closed'] and p['suiteIdentity']['cleanup']['runtimeAccessCleaned'],'secretScan':p['secretScan']['ok'] and p['secretScan']['residueFree'],'perEntryOriginalState':all(not e['sharedStateInvariantError'] for e in p['results'])}
 assert all(type(v) is bool for v in checks.values());summary.update(parentTenChecks=checks,parentSafe=all(checks.values()),sourcePinsUnchanged=True,parentPIDAbsent=True,canonicalLockAbsent=True)
 for n in ['runtime-before-safe.json','runtime-after-safe.json']:assert json.loads((D/n).read_text())['ok']
 assert checks['secretScan'], 'Native child copy requires completed exact-secret scan'
 assert [e['script'] for e in p['results']]==plan['scripts'][:len(p['results'])]
 summary.update(executed=len(p['results']),passed=sum(e['ok'] and e['status']==0 for e in p['results']),unexecuted=plan['scripts'][len(p['results']):])
 for e in p['results']:
  assert iso(p['startedAt'])<=iso(e['startedAt'])<=iso(e['finishedAt'])<=iso(p['finishedAt'])
  inv=e['invocationEvidence'];assert inv['runId']==p['runId'] and inv['childScript']==e['script'] and inv['available'] and inv['sealed'] and not inv['partial']
 selectedPassed=p['ok'] is True and done['exitCode']==0 and p['badCount']==p['scriptBadCount']==p['skipped']==0 and len(p['results'])==1 and all(e['ok'] and e['status']==0 for e in p['results'])
 summary['selectedGatePassed']=selectedPassed
 if p['results']:
  e=p['results'][0];assert e['script']=='scripts/a210-material-capability-regression.mjs'
  candidates=[]
  for fp in (R/'verification/a210').glob('A210-*/result.json'):
   child=json.loads(fp.read_text())
   if iso(e['startedAt'])<=iso(child['startedAt'])<=iso(child['completedAt'])<=iso(e['finishedAt']):candidates.append((fp,child))
  assert len(candidates)==1,'Expected exactly one original A210 native in the formal child window'
  childPath,child=candidates[0];childRaw=childPath.read_bytes()
  assert re.fullmatch(r'A210-[0-9a-f]{16}',child['run']) and childPath.parent.name==child['run']
  assert child['runResultPath']==str(childPath.relative_to(R))
  compact=json.dumps(child,ensure_ascii=False,separators=(',',':'))+'\n'
  assert e['stdoutTail']==compact[-4000:],'Complete original native must match formal stdout suffix'
  (D/'child-result.json').write_bytes(childRaw)
  ownership=R/child['fixtureOwnership']['path'];assert ownership.parent==childPath.parent and sha(ownership)==child['fixtureOwnership']['sha256']
  own=json.loads(ownership.read_text());assert own['run']==child['run'] and len(own['products'])==420 and len(own['owned'])==9
  images=[]
  for img in child['screenshots']:
   fp=R/img;assert fp.parent==childPath.parent
   rawImg=fp.read_bytes();assert rawImg[:8]==b'\x89PNG\r\n\x1a\n';w,h=struct.unpack('>II',rawImg[16:24]);assert w>0 and h>0
   images.append({'path':img,'sha256':sha(fp),'bytes':len(rawImg),'width':w,'height':h})
  cleanup=child['cleanup'];checksChild={k:cleanup.get(k) is True for k in ['complete','browserClosed','pendingResponsesSettled','clientClosed','requestsDrained','identityClosed']}
  checksChild.update(ownRowsAbsent=cleanup.get('businessRowsRemaining')==0,closedFence=cleanup.get('fence')=={'state':'CLOSED','activeCount':0},noCleanupFailures=not cleanup.get('failures'))
  forms=child['browser'][:12];wanted=['sales-quote-form','sales-order-form','sales-out-form','delivery-notice-form','purchase-order-form','purchase-in-form','other-in-form','other-out-form','stock-transfer-form','stock-count-form','material-issue-form','product-in-form']
  checksBusiness={'nativePassed':child['ok'] is True and not child.get('failure'),'apiMatrix8':len(child['apiCandidates'])==8,'browser17':len(child['browser'])==17,'forms12':len(forms)==12 and [x['entryId'] for x in forms]==wanted,'documents2':len(child['documents'])==2 and all(x['saveRejected']==400 and x['validSave']==201 and x['auditAfterCapabilityChange']==400 and x['unchangedDraft'] is True for x in child['documents']),'noBrowserErrors':child['browserErrors']==[]}
  modes=[]
  for form in forms:
   evidence=form['pasteEvidence'];mode=evidence['mode'];assert mode in ['lowercase-success','lowercase-limit-refused-then-canonical-success']
   for actionKey in ['lowerAction']+(['canonicalAction'] if mode!='lowercase-success' else []):
    requests=evidence[actionKey]['requests'];assert requests and all(x['bodyComplete'] and x['status']==200 and x['pageSize']==100 for x in requests)
   if mode=='lowercase-limit-refused-then-canonical-success':
    lo=evidence['lowerAction'];assert lo['completeRowsUnchanged'] is True and lo['noSuccessReceipt'] is True
    assert lo['after']==evidence['before'] and lo['limit']['total']>500
    success=evidence['canonicalAction']['success']
   else:success=evidence['lowerAction']['success']
   assert success['count']==2 and success['formSame'] is True and success['linesSame'] is True and success['message']=='已粘贴 2 行分录'
   assert [x['qty'] for x in success['values']]==[2,3] and [x['unitPrice'] for x in success['values']]==[10,11]
   modes.append({'entryId':form['entryId'],'mode':mode})
  checksBusiness['pasteContracts12']=len(modes)==12
  summary.update(childRun=child['run'],childResultPath=str(childPath.relative_to(R)),childResultSha256=sha(childPath),childSummaryBound=True,fixtureOwnershipSha256=sha(ownership),childChecks=checksChild,businessChecks=checksBusiness,childClosureProven=all(checksChild.values()),businessComplete=all(checksBusiness.values()),pasteModes=modes,screenshots=images,independentVisualReviewPending=True)
  selectedPassed=selectedPassed and summary['businessComplete']
 summary['safeToContinue']=summary['parentSafe'] and summary['childClosureProven'] is True
 summary['allPassed']=summary['safeToContinue'] and selectedPassed
except Exception as error:
 summary['bindingOrClosureErrorType']=type(error).__name__;summary['bindingOrClosureErrorLine']=error.__traceback__.tb_lineno
with (D/'closure-review.json').open('x') as f:json.dump(summary,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({k:summary[k] for k in ['taskId','runId','exitCode','elapsedSeconds','allPassed','parentSafe','childClosureProven','safeToContinue']}));raise SystemExit(0 if summary['allPassed'] else 1)

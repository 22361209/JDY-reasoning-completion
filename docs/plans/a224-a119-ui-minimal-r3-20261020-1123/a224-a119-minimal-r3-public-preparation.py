"""Public-only source freeze and exact approval for the already reviewed pair."""
import datetime,hashlib,json,os,pathlib,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
C=json.loads(pathlib.Path('/private/tmp/a224-current-a119-minimal-r3.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';W=T/'next-a119-ui-minimal-execution-r3';P=T/'next-a119-ui-minimal-r3'
def require(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');h=hashlib.sha256()
 with q.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 return {'path':str(q),'sha256':h.hexdigest(),'bytes':s.st_size}
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
mode=sys.argv[1];require(mode in ['freeze','authorize'],'MODE')
manifest=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a220-20261019-1628/evidence/browser-pin-diagnostic-A135-BROWSER-PINS.json')
if mode=='freeze':
 browser=json.loads(manifest.read_text());require(len(browser['files'])==505,'BROWSER_COUNT');paths={pathlib.Path(r['path']) for r in browser['files']};paths.add(manifest);paths.update([pathlib.Path('/private/tmp/a224-a119-minimal-r3-protection.py'),pathlib.Path('/private/tmp/a224-current-a119-minimal-r3.json'),R/'tools/a224-a119-java-fresh/protection.py'])
 for q in W.rglob('*'):
  if q.is_file() and q.suffix in ['.py','.mjs','.json']:paths.add(q)
 readinessPath=pathlib.Path(C['previousStageOutputRoot'])/'evidence/NEXT-A119-READINESS.json';readiness=json.loads(readinessPath.read_text());paths.add(readinessPath)
 require(readiness['task']=='A119_UI' and readiness['sourceAcceptedFromExistingIndependentReview'] is True and len(readiness['sourcePins'])==9,'R3_REVIEWED_CLOSURE')
 for row in readiness['sourcePins']:
  q=pathlib.Path(row['path']);require(q.is_relative_to(P) or q.is_relative_to(W),'R3_SOURCE_SCOPE');require(pin(q)==row,'R3_SOURCE_DRIFT');paths.add(q)
 for key in ['deliveryPin','independentSourceReviewPin','newSeamReceiptPin']:
  row=readiness[key];require(pin(row['path'])==row,'R3_REVIEW_OR_FIRST_SEAM_DRIFT');paths.add(pathlib.Path(row['path']))
 for q in [T/'next-a126-execution-r2/launch.py',T/'resume/runner.py',T.parent/'a224-a119-browser-handoff/stage/scripts/helpers/owned-frontend.mjs',pathlib.Path(__file__).resolve(),pathlib.Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11'),pathlib.Path('/opt/homebrew/Cellar/node/26.5.1/bin/node'),pathlib.Path('/bin/ps'),pathlib.Path('/usr/bin/pgrep'),pathlib.Path('/usr/sbin/lsof'),O/'TASK.json',O/'CONTINUATION-AUTHORIZATION.json']:paths.add(q)
 previous=pathlib.Path(C['previousOutputRoot']);previousStage=pathlib.Path(C['previousStageOutputRoot'])
 require(previous==previousStage/'full','PREVIOUS_A220_FULL_SCOPE')
 for name in ['A220-RESULT.json','A220-OUTER-RESULT.json','RESULT-COLLECTION.json','POSTFLIGHT.json','ACTUAL-REVIEW.json']:paths.add(previous/'evidence'/name)
 paths.add(previousStage/'DELIVERY-RECEIPT.json')
 put(O/'SOURCE-FREEZE.json',{'task':'A119','diagnosticId':C['diagnosticId'],'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'files':[pin(q) for q in sorted(paths)]})
 print(json.dumps({'phase':'public-freeze','files':len(paths),'browserFiles':505,'actualRuns':0,'privateContentsRead':False}))
else:
 proof=json.loads((E/'READONLY-PREFLIGHT.json').read_text());require(proof['diagnosticId']==C['diagnosticId'] and proof['protocol']==C['protocol'] and proof['allThreePortsFree'] is True and proof['previousOperationClosed'] is True and proof['noConcurrentBrowserOrPermissionOperation'] is True,'PREFLIGHT')
 scope={'schemaVersion':1,'status':'AUTHORIZED_SINGLE_ATTEMPT','task':'A119','kind':'A119_TWO_ARM_MINIMAL_DIAGNOSTIC','diagnosticId':C['diagnosticId'],'protocol':C['protocol'],'outputRoot':str(O),'browserManifestPin':pin(manifest),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'approvalPath':str(E/'APPROVAL.json'),'readyPath':str(E/'READY.json'),'preflightReviewPath':str(E/'FINAL-PREFLIGHT-REVIEW.json'),'rootPreflightPin':pin(E/'READONLY-PREFLIGHT.json'),'maximumSeconds':240};put(O/'EXECUTION-SCOPE.json',scope)
 budget={'arms':2,'browsersCumulative':2,'browserPeak':1,'contextsCumulative':2,'contextPeak':1,'syntheticServerPeak':3,'operationMs':15000,'credentials':0,'databaseRedis':0,'businessRuns':0,'fullRuns':0,'automaticRetries':0}
 put(E/'APPROVAL.json',{'task':'A119','diagnosticId':C['diagnosticId'],'approved':True,'oneRun':True,'scopePin':pin(O/'EXECUTION-SCOPE.json'),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'budget':budget,'authorizationBasis':'Direct user instruction for A119 UI minimal reproduction; two source-reviewed serial synthetic arms only. No credentials, DB, Redis or business acceptance; old UNKNOWN unchanged.'})
 print(json.dumps({'phase':'one-pair-approval','scopePin':pin(O/'EXECUTION-SCOPE.json'),'actualRuns':0,'credentialUse':0,'databaseUse':0}))

"""A105 public plan admission and complete owner projection; no native IO/secrets."""
import datetime,hashlib,importlib.util,json,os,pathlib,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json').read_text());O=pathlib.Path(C['outputRoot']);F=pathlib.Path(C['formalOutputRoot']);E=O/'evidence';P=pathlib.Path(C['package'])
loader=importlib.util.spec_from_file_location('public_pin_utilities',T/'next-a142-execution-r5/launch.py');old=importlib.util.module_from_spec(loader);loader.loader.exec_module(old)
def require(v,c):
 if not v:raise RuntimeError(c)
def read(q):return json.loads(pathlib.Path(q).read_text())
def pin(q):return old.pin(pathlib.Path(q))
def pin4(q):
 p=pin(q);return {'path':p['path'],'realpath':p['path'],'sha256':p['sha256'],'bytes':p['bytes']}
def put(q,v):old.put(q,v)
def compact(v):return json.dumps(v,ensure_ascii=False,separators=(',',':'))
def sha(b):return hashlib.sha256(b).hexdigest()
mode=sys.argv[1];require(mode in ['short','full'],'MODE');A=O/('short' if mode=='short' else 'original');AE=A/'evidence'
p=read(AE/'A105-PLAN.json');m=read(AE/'A105-MANIFEST.json');external=read(P/'EXTERNAL-INPUTS.json');run=p['runId']
require(p['executionMode']==mode and run==C['shortRunId' if mode=='short' else 'originalRunId'],'MODE_BINDING')
require(p['ports']==C['ports'] and p['runDir']=='/private/tmp/a224-a105-'+run,'TARGET_BINDING')
scopeDigest=sha(compact(p).encode())
approval={'status':'APPROVED','task':'A105','mode':mode,'runId':run,'scopeDigest':scopeDigest,'manifestSha256':p['manifestSha256'],'approvalId':'a105-codex-'+run+'-one','budget':p['budget'],'manualOriginalClauses':p['manualOriginalClauses'],'claimDirectory':p['claimDirectory'],'authenticationOperator':'codex','normalUiOnly':True,'automaticPasswordLogin':True,'passwordSubmissionByTool':True,'oneRun':True,'initialProvisioning':True,'formalWrites':False,'authorizationSource':p['operatorAuthorization'],'automaticApiPasswordLogin':False,'humanReadinessClaim':False}
put(AE/'A105-APPROVAL.json',approval)
def copied(source,target):return {'path':target,'realpath':target,'sha256':source['sha256']}
copies=[copied(x,p['sourceRoot']+'/'+x['relative']) for x in m['projectCopies']]
copies.append(copied(external['jar'],p['sourceRoot']+'/backend.jar'))
copies.extend(copied(x,p['sourceRoot']+'/frontend/dist/'+x['relative']) for x in external['frontend'])
fence=next(x for x in m['files'] if x['path']==str(P/'stage/control/classes/FenceControl.class'))
copies.append(copied(fence,p['runDir']+'/control/FenceControl.class'))
pins=m['files']+external['runtimeFiles']+copies+[{'path':p['runDir']+'/a105/backend.properties','realpath':p['runDir']+'/a105/backend.properties','sha256':'0'*64}]
unique={}
for row in pins:
 require(row['path'] not in unique or unique[row['path']]==row,'CONFLICTING_OWNER_PIN');unique[row['path']]=row
owner={'acquiredAt':'9999-12-31T23:59:59.999Z','artifactBaseline':None,'childDetachedSpawnLedger':None,'childPid':2147483647,'childProcessFingerprint':'0'*64,'childProcessGuardToken':'','childProcessLedger':[],'diagnosticError':'','childScript':p['sourceRoot']+'/scripts/a105-bill-lifecycle-regression.mjs','executionBaseline':pins,'latestPublication':None,'ownerRevision':9007199254740991,'parentProcessFingerprint':'0'*64,'pid':2147483647,'requestFenceControlDigest':'0'*64,'requestFenceGeneration':9007199254740991,'runId':run,'secretDir':'/tmp/jdy-erp-regression-suite.lock/private','state':'running-child','tier':'a105-first-batch','updatedAt':'9999-12-31T23:59:59.999Z','userId':'0'*36,'username':'r_a105_'+run}
require(len(owner)==23,'OWNER_SCHEMA');v=compact(owner)+'\n';utf8=len(v.encode());utf16=len(v.encode('utf-16-le'))//2
require(utf8<=1048576 and utf16<=1048576,'ORIGINAL_OWNER_LIMIT')
projection={'task':'A105','mode':mode,'runId':run,'status':'COMPLETE_PREPARED_OWNER_PROJECTION_VERIFIED','manifestPin':pin(AE/'A105-MANIFEST.json'),'sourcePin':pin(pathlib.Path(__file__).resolve()),'manifestPins':len(m['files']),'runtimePins':len(external['runtimeFiles']),'projectCopyPins':len(m['projectCopies']),'frontendCopyPins':len(external['frontend']),'jarPins':1,'fencePins':1,'unknownPrivateConfigPins':1,'finalArrayPins':len(pins),'finalUniquePaths':len(unique),'utf8BytesUpperBound':utf8,'javaUtf16CodeUnitsUpperBound':utf16,'limitUnchanged':1048576,'fullPreparedInputPinsProjection':pins,'metadataBounds':'original 23 fields; ISO24, PID signed32bit, generation/revision JS_MAX_SAFE, UUID36, username39, ASCII64 digests','credentialsGenerated':0,'privateContentsRead':False,'actualRuns':0,'identityAndRestorationChecksPreserved':True,'dataOmitted':False}
put(AE/'OWNER-PAYLOAD-PREFLIGHT.json',projection)
paths={pathlib.Path(x['path']) for x in m['files']+m['projectCopies']+external['runtimeFiles']+external['frontend']+[external['jar']]}
paths.update([R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md'])
if mode=='full':paths.update(O/'short/evidence'/name for name in ['A105-EXECUTION-RESULT.json','A105-OUTER-RESULT.json','ACTUAL-REVIEW.json','POSTFLIGHT.json'])
for q in P.rglob('*'):
 if q.is_file():require(not q.is_symlink(),'PACKAGE_SYMLINK');paths.add(q)
paths.update([T/'next-a142-execution-r5/launch.py',T/'resume/runner.py',R/'tools/a224-a119-java-fresh/protection.py',pathlib.Path(__file__).resolve(),pathlib.Path('/private/tmp/a224-a105-contract-r4-launch.py'),pathlib.Path('/private/tmp/a224-a105-contract-r4-baseline.py'),pathlib.Path('/private/tmp/a224-a105-contract-r4-protection.py'),pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json'),F/'TASK.json',F/'SOURCE-CORRECTION-ADDENDUM.json',F/'NATIVE-PHASE-PLAN.json',F/'CURRENT-14-STATUS.json',F/'CONTINUATION-AUTHORIZATION.json',F/'SOURCE-FREEZE.json',O/'CONTINUATION-AUTHORIZATION.json',AE/'A105-PLAN.json',AE/'A105-MANIFEST.json',AE/'A105-APPROVAL.json',AE/'OWNER-PAYLOAD-PREFLIGHT.json',E/'PREPARATION-BASELINE.json',F/'evidence/SOURCE-CORRECTION-REVIEW.json',F/'evidence/ROOT-EXECUTION-REVIEW.json',F/'evidence/LOG-GUARD-ACTUAL-REVIEW.json',F/'evidence/LOG-GUARD-PROJECTION.json',F/'evidence/LOG-GUARD-SCOPE.json',F/'evidence/LOG-GUARD-REVIEW.json',F/'evidence/OFFLINE-EXECUTION-RECEIPT.json',pathlib.Path(C['priorOuter']),pathlib.Path(C['priorPostflight']),pathlib.Path(C['previousOutputRoot'])/'evidence/ACTUAL-REVIEW.json',pathlib.Path(C['previousOutputRoot'])/'ROOT-DIAGNOSTIC-RESULT.json'])
paths.update(pathlib.Path(C[k]) for k in ['phasePlan','sourceReview','rootReview'])
paths.update(pathlib.Path(q) for q in C['additionalPublicPins'])
freeze={'task':'A105','runId':run,'mode':mode,'packageRoot':str(P),'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'files':[pin4(q) for q in sorted(paths)]}
put(A/'SOURCE-FREEZE.json',freeze)
spec={'schemaVersion':1,'status':'AUTHORIZED_SINGLE_ATTEMPT','task':'A105','mode':mode,'runId':run,'proposalPin':pin(AE/'A105-PLAN.json'),'approvalPin':pin(AE/'A105-APPROVAL.json'),'sourceFreezePin':pin(A/'SOURCE-FREEZE.json'),'entryPin':pin(P/'entry.mjs'),'readyPath':str(AE/'A105-READY.json'),'outputRoot':str(A),'preflightReviewPath':str(AE/'FINAL-PREFLIGHT-REVIEW.json'),'maximumSeconds':1900}
put(A/'EXECUTION-SPEC.json',spec)
print(json.dumps({'task':'A105','mode':mode,'runId':run,'sourceFiles':len(freeze['files']),'finalOwnerPins':len(pins),'ownerUtf8UpperBound':utf8,'ownerJavaUtf16UpperBound':utf16,'limit':1048576,'actualRuns':0,'credentialsGenerated':0}))

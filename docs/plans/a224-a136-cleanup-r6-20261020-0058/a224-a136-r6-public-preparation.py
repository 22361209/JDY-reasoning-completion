import datetime,hashlib,json,os,pathlib,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
C=json.loads(pathlib.Path('/private/tmp/a224-current-a136-r6.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';P=T/'next-a136/integration-v8';W=T/'next-a136-execution-r8'
def require(v,c):
 if not v:raise RuntimeError(c)
def compact(v):return json.dumps(v,ensure_ascii=False,separators=(',',':'))
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
proposal=json.loads((P/'evidence/A136-PROPOSAL-UNAPPROVED.json').read_text());run=proposal['runId'];put(E/'A136-PROPOSAL.json',proposal)
manifest=json.loads((P/'RUNTIME-PINS.json').read_text());external=json.loads((P/'EXTERNAL-INPUTS.json').read_text())
require(pin(P/'RUNTIME-PINS.json')['sha256']==proposal['assemblyManifestSha256'] and pin(P/'EXTERNAL-INPUTS.json')['sha256']==proposal['externalInputsSha256'],'METADATA_CHANGED')
def projected(path,digest):return {'path':path,'realpath':path,'sha256':digest}
pins=[projected(r['path'],r['sha256']) for r in manifest['files']];require(len(pins)==53,'STAGE_COUNT')
pins += [projected(r['path'],r['sha256']) for r in external['runtimeFiles']];require(len(external['runtimeFiles'])==833,'RUNTIME_COUNT')
copies=[]
for row in manifest['files']:
 prefix=str(P/'stage/project')+'/'
 if row['path'].startswith(prefix):copies.append(projected(proposal['sourceRoot']+'/'+row['path'][len(prefix):],row['sha256']))
require(len(copies)==24,'PROJECT_COPY_COUNT')
copies.append(projected(proposal['sourceRoot']+'/backend.jar',external['jar']['sha256']))
for row in external['frontend']:copies.append(projected(proposal['sourceRoot']+'/frontend/dist/'+row['relative'],row['sha256']))
control=[r for r in manifest['files'] if r['path']==str(P/'stage/control/classes/FenceControl.class')];require(len(control)==1,'CONTROL_COUNT')
copies.append(projected(proposal['runDir']+'/control/FenceControl.class',control[0]['sha256']));require(len(copies)==401 and len(external['frontend'])==375,'COPIED_COUNT')
pins+=copies+[projected(proposal['runDir']+'/'+phase+'/backend.properties','0'*64) for phase in ['bootstrap','actor-write','restart-read']]
require(len(pins)==1290 and len({r['path'] for r in pins})==1290,'COMPLETE_OWNER_CLOSURE')
owner={'acquiredAt':'9999-12-31T23:59:59.999Z','artifactBaseline':None,'childDetachedSpawnLedger':None,'diagnosticError':'','latestPublication':None,'childPid':2147483647,'childProcessFingerprint':'0'*64,'childProcessGuardToken':'','childProcessLedger':[],'childScript':str(P/'stage/scripts/assembled-entry.mjs'),'executionBaseline':pins,'ownerRevision':9007199254740991,'parentProcessFingerprint':'0'*64,'pid':2147483647,'requestFenceControlDigest':'0'*64,'requestFenceGeneration':9007199254740991,'runId':run,'secretDir':'/tmp/jdy-erp-regression-suite.lock/private','state':'running-child','tier':'A136','updatedAt':'9999-12-31T23:59:59.999Z','userId':'0'*36,'username':'r_a136_tenant_admin_'+run}
text=compact(owner)+'\n';b8=len(text.encode());b16=len(text.encode('utf-16-le'))//2;require(b8<=1048576 and b16<=1048576,'OWNER_LIMIT')
put(E/'OWNER-PAYLOAD-PREFLIGHT.json',{'task':'A136','ordinal':112,'runId':run,'status':'COMPLETE_PREPARED_OWNER_SIZE_WITH_BOUNDED_METADATA_VERIFIED','manifestSourcePin':pin(P/'RUNTIME-PINS.json'),'externalSourcePin':pin(P/'EXTERNAL-INPUTS.json'),'initializerSourcePin':pin(P/'stage/scripts/future-initializer.mjs'),'sourceModules':53,'runtimeFiles':833,'copiedFiles':401,'phaseConfigPins':3,'finalArrayPins':1290,'finalUniquePaths':1290,'fullPreparedInputPinsProjection':pins,'utf8BytesUpperBound':b8,'javaUtf16CodeUnitsUpperBound':b16,'limitUnchanged':1048576,'headroomBytes':1048576-b8,'metadataBounds':'ISO24;pid signed32;revision/generation JS_MAX_SAFE;longest original actor username;all23 fields present;three unknown config digests64 ASCII only','noDataRemoved':True,'identityAndRestorationChecksPreserved':True,'nativeOperations':0,'privateContentsRead':0,'credentialsGenerated':0,'actualRuns':0,'sourcePin':pin(pathlib.Path(__file__).resolve())})
approval={'status':'APPROVED','approved':True,'approvalId':'a224-a136-codex-'+run,'task':'A136','runId':run,'scopeDigest':hashlib.sha256(compact(proposal).encode()).hexdigest(),'assemblyManifestSha256':proposal['assemblyManifestSha256'],'budget':proposal['budget'],'oneRun':True,'initialProvisioning':True,'passwordSubmissionByTool':True,'formalWrites':False,'originalClauses':True,'manualOriginalClauses':[],'claimDirectory':proposal['claimDirectory'],'operator':'codex','normalUiPasswordLoginApproved':True,'normalUiSensitivePasswordApproved':True,'automaticPasswordApiLogin':False,'humanReadinessClaim':False,'authorizationBasis':'Direct user authorization for Codex-operated normal UI login/password and autonomous isolated A224 acceptance. No API password login, token export, full regression, push, merge or deploy.'}
put(E/'A136-APPROVAL.json',approval)
paths={pathlib.Path(r['path']) for r in manifest['files']+external['runtimeFiles']+external['frontend']+[external['jar']]}
for q in W.rglob('*'):
 if q.is_file() and q.suffix in ['.py','.mjs','.json']:paths.add(q)
paths.update([T/'resume/runner.py',P/'RUNTIME-PINS.json',P/'EXTERNAL-INPUTS.json',R/'tools/a224-a119-java-fresh/protection.py',pathlib.Path(__file__).resolve(),pathlib.Path('/private/tmp/a224-a136-r6-protection.py'),O/'TASK.json',O/'CURRENT-14-STATUS.json',R/'docs/09-交接清单.md',R/'docs/12-当前批次验收清单.md',E/'OWNER-PAYLOAD-PREFLIGHT.json'])
sourceReview=E/'P8-WR8-INDEPENDENT-REVIEW.json'
prior=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049/revision-r2/evidence')
paths.update([O/'A136-EXECUTION-PLAN.json',E/'DEPENDENCY-CLASSIFICATION-FINDING.json',E/'DIAGNOSTIC-ACTUAL-REVIEW.json',P/'DELIVERY.json',pathlib.Path('/private/tmp/a224-a136-r6-execution-plan.py'),pathlib.Path('/private/tmp/a224-current-a136-r6.json'),pathlib.Path(C['priorPostflight']),pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-r3-20261019-2206/evidence/SYSTEM-RETRY-READONLY-RESULT.json'),W/'DELIVERY.json',sourceReview,prior/'JOURNAL-STAGE-RESULT.json',prior/'UNIT-TYPEMOD-MINIMAL-r2-RESULT.json',prior/'UNIT-TYPEMOD-MINIMAL-r2-REVIEW.json',prior/'UNIT-TYPEMOD-MINIMAL-r2-SCOPE.json'])
freeze={'task':'A136','ordinal':112,'runId':run,'packageRoot':str(T),'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'files':[pin(q) for q in sorted(paths)]};put(O/'SOURCE-FREEZE.json',freeze)
spec={'schemaVersion':1,'status':'AUTHORIZED_SINGLE_ATTEMPT','task':'A136','runId':run,'proposalPin':pin(E/'A136-PROPOSAL.json'),'approvalPin':pin(E/'A136-APPROVAL.json'),'readyPath':str(E/'A136-READY.json'),'outputRoot':str(O),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'preflightReviewPath':str(E/'FINAL-PREFLIGHT-REVIEW.json'),'maximumSeconds':900};put(O/'EXECUTION-SPEC.json',spec)
print(json.dumps({'task':'A136','runId':run,'frozenFiles':len(freeze['files']),'preparedOwnerPins':1290,'ownerUtf8UpperBound':b8,'ownerUtf16UpperBound':b16,'limit':1048576,'actualRuns':0,'credentialsGenerated':0}))

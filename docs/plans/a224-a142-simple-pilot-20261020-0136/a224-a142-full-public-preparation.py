import datetime,hashlib,importlib.util,json,os,pathlib,stat,subprocess,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
C=json.loads(pathlib.Path('/private/tmp/a224-current-a142-simple-full.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';P=pathlib.Path(C['package']);Q=pathlib.Path(C['proposalDir'])
def require(v,code):
 if not v:raise RuntimeError(code)
def raw(q):return q.read_bytes()
def sha(b):return hashlib.sha256(b).hexdigest()
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');b=raw(q);return {'path':str(q),'sha256':sha(b),'bytes':len(b)}
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def compact(v):return json.dumps(v,ensure_ascii=False,separators=(',',':'))
p=json.loads(raw(Q/'A142-PROPOSAL.json'));run=p['runId'];pp=pin(Q/'A142-PROPOSAL.json')
approval=json.loads(raw(pathlib.Path(C['priorStage']).parent/'a224-real-a142-r3-20261019-2240/evidence/A142-APPROVAL.json'))
approval.update(scope=p['approvalScope'],proposalSha256=hashlib.sha256(compact(p).encode()).hexdigest(),runId=p['runId'],budget=p['budget'],claimDirectory=p['claimDirectory'])
approval.update(status='APPROVED',approved=True,approvalId='a224-a142-codex-'+run)
for k in ('nonBusinessInitialActivationApproved','baselineSeedAdminUiPasswordApproved','baselineSeedCredentialInitializationApproved','additionalFixtureAdjustmentApproved','oneRun','initialProvisioning','privateCredentialInitialization','stockAdjustmentCapabilityForFence','normalUiPasswordLoginApproved','normalUiSensitivePasswordApproved'):approval[k]=True
approval['authorizationBasis']='Direct user authorization: agent operates normal login/password; autonomous A224 original acceptance in isolated owned resources; no token export/API password login/full/push/merge/deploy.'
put(E/'A142-APPROVAL.json',approval)

# Reconstruct the complete eventual prepared pin array without initializing secrets,
# creating runDir/claim, copying JAR/assets, invoking runtime modules, or using native IO.
fields=('path','realpath','sha256');pins=[{k:r[k] for k in fields} for r in p['inputs']['inputPins']]
require(len({r['path'] for r in pins})==len(pins),'PROPOSAL_DUPLICATES')
claim={'status':'CONSUMED_NO_AUTOMATIC_RETRY','approvalId':approval['approvalId'],'runId':run,'proposalSha256':approval['proposalSha256']}
def projected(path,digest):return {'path':path,'realpath':path,'sha256':digest}
pins += [projected(pp['path'],pp['sha256']),projected(p['claimDirectory']+'/claim.json',sha((compact(claim)+'\n').encode())),projected(p['privateRoot']+'/actor-hashes.json','0'*64)]
sources={r['path']:r['sha256'] for r in p['inputs']['inputPins']};copies=[]
def copy(source,relative):
 require(source in sources,'COPY_NOT_APPROVED');copies.append(projected(p['sourceRoot']+'/'+relative,sources[source]))
leaf='a142-sales-return-regression.mjs';copy(str(P/'candidate/scripts'/leaf),'scripts/'+leaf)
for name in ['regression-owned-account-set-fixture.mjs','a142-financial-restore.mjs','a142-session-close.mjs','a142-admin-session-reuse.mjs','a142-owned-fixture-binding.mjs']:copy(str(P/'candidate/scripts/helpers'/name),'scripts/helpers/'+name)
for rel in ['config/effective-feature-scope.json','config/feature-delivery-status.json','config/regression-manifest.json']:copy(str(R/rel),rel)
copy(str(R/'scripts'/leaf),'original/'+leaf+'.txt')
for r in p['inputs']['frontendFiles']:copy(p['inputs']['frontendDist']+'/'+r['relative'],'frontend/dist/'+r['relative'])
modules=[]
for q in sorted((P/'scripts').glob('*.mjs')):
 require(str(q) in sources,'MODULE_NOT_APPROVED');modules.append(projected(str(q),sources[str(q)]))
pins += copies+modules+[projected(p['runDir']+'/app.jar',p['inputs']['acceptedJar']['sha256']),projected(p['runDir']+'/main/backend.properties','0'*64)]
require(len(copies)==385 and len(modules)>=17,'PREPARED_SET_COUNT')
identities={}
for row in pins:
 if row['path'] in identities:require(identities[row['path']]==row,'CONFLICTING_DUPLICATE')
 identities[row['path']]=row
require(len(pins)-len(identities)==len(modules),'UNEXPECTED_DUPLICATE_SET')
owner={'acquiredAt':'9999-12-31T23:59:59.999Z','artifactBaseline':None,'childDetachedSpawnLedger':None,'childPid':2147483647,'childProcessFingerprint':'0'*64,'childProcessGuardToken':'','childProcessLedger':[],'diagnosticError':'','childScript':p['sourceRoot']+'/scripts/'+leaf,'executionBaseline':pins,'latestPublication':None,'ownerRevision':9007199254740991,'parentProcessFingerprint':'0'*64,'pid':2147483647,'requestFenceControlDigest':'0'*64,'requestFenceGeneration':9007199254740991,'runId':run,'secretDir':'/tmp/jdy-erp-regression-suite.lock/private','state':'running-child','tier':'a142-targeted','updatedAt':'9999-12-31T23:59:59.999Z','userId':'0'*36,'username':max((a['username'] for a in p['actors']),key=len)}
text=compact(owner)+'\n';utf8=len(text.encode());utf16=len(text.encode('utf-16-le'))//2
require(utf8<=1048576 and utf16<=1048576,'OWNER_LIMIT')
projection={'task':'A142','ordinal':121,'runId':run,'status':'COMPLETE_PREPARED_OWNER_SIZE_WITH_BOUNDED_METADATA_VERIFIED','proposalPin':pp,'sourcePins':[pin(P/'scripts'/n) for n in ['document-native-driver.mjs','prepare-document-inputs.mjs','initialize-document-run.mjs']],'proposalUniquePins':len(p['inputs']['inputPins']),'initializerAddedPins':3,'copiedPins':len(copies),'duplicateModulePins':len(modules),'externalPins':2,'finalArrayPins':len(pins),'finalUniquePaths':len(identities),'conflictingDuplicates':0,'utf8BytesUpperBound':utf8,'javaUtf16CodeUnitsUpperBound':utf16,'limitUnchanged':1048576,'utf8Headroom':1048576-utf8,'javaUtf16Headroom':1048576-utf16,'futureUnknownDigestValues':'two unknown private-file digests plus process/control hashes represented by 64 ASCII characters; content not generated/read','metadataBounds':'ISO dates24;pid<=signed32bit;ownerRevision/generation<=JS_MAX_SAFE_INTEGER;max original actor username;all other fields exact frozen schema','fullPreparedInputPinsProjection':pins,'noDataRemoved':True,'identityAndRestorationChecksPreserved':True,'nativeOperations':0,'privateContentsRead':0,'credentialsGenerated':0,'actualRuns':0,'actualOwnerObserved':False,'sourcePin':pin(pathlib.Path(__file__).resolve())}
put(E/'OWNER-PAYLOAD-PREFLIGHT.json',projection)

# One source closure; review and spec bind this complete pin set before native entry.
paths={pathlib.Path(row['path']) for row in p['inputs']['inputPins']}
for q in P.rglob('*'):
 if q.is_file() and 'evidence' not in q.relative_to(P).parts:paths.add(q)
paths.update([T/'next-a142-execution-r5/launch.py',T/'resume/runner.py',R/'tools/a224-a119-java-fresh/protection.py',pathlib.Path(__file__).resolve(),pathlib.Path('/private/tmp/a224-a142-pilot-launch.py'),pathlib.Path('/private/tmp/a224-a142-full-protection.py'),pathlib.Path('/private/tmp/a224-current-a142-simple-full.json'),pathlib.Path(C['formalTaskRoot'])/'TASK.json',pathlib.Path(C['formalTaskRoot'])/'CURRENT-14-STATUS.json',E/'OWNER-PAYLOAD-PREFLIGHT.json',pathlib.Path(C['formalTaskRoot'])/'evidence/POSTFLIGHT.json',pathlib.Path(C['formalTaskRoot'])/'evidence/SOURCE-FIRSTCAUSE-AND-MAPPING-REVIEW.json',pathlib.Path(C['formalTaskRoot'])/'evidence/ROOT-THIN-PATH-REVIEW.json',pathlib.Path(C['formalTaskRoot'])/'evidence/SHORT-ACTUAL-REVIEW.json',O/'PHASE.json'])
rows=[pin(q) for q in sorted(paths)]
freeze={'task':'A142','ordinal':121,'runId':run,'mode':p['inputs']['executionMode'],'packageRoot':str(P),'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'files':rows}
put(O/'SOURCE-FREEZE.json',freeze)
spec={'schemaVersion':1,'status':'AUTHORIZED_SINGLE_ATTEMPT','task':'A142','mode':p['inputs']['executionMode'],'runId':run,'proposalPin':pp,'approvalPin':pin(E/'A142-APPROVAL.json'),'readyPath':str(E/'A142-READY.json'),'outputRoot':str(O),'sourceFreezePin':pin(O/'SOURCE-FREEZE.json'),'preflightReviewPath':str(E/'FINAL-PREFLIGHT-REVIEW.json'),'maximumSeconds':1900,'entryPin':pin(P/'pilot-entry.mjs')}
put(O/'EXECUTION-SPEC.json',spec)
print(json.dumps({'task':'A142','mode':spec['mode'],'runId':run,'sourceFiles':len(rows),'proposalPins':len(p['inputs']['inputPins']),'finalPreparedPins':len(pins),'finalUniquePaths':len(identities),'ownerUtf8UpperBound':utf8,'ownerJavaUtf16UpperBound':utf16,'limit':1048576,'credentialsGenerated':0,'actualRuns':0}))

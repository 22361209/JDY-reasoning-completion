"""One exact A105 contract checkpoint commit, bundle verification and bare restore."""
import datetime,hashlib,json,os,pathlib,shutil,stat,subprocess,time
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json').read_text());F=pathlib.Path(C['formalOutputRoot']);D=pathlib.Path(C['docRoot']);started=time.monotonic()
def require(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');h=hashlib.sha256()
 with q.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 z=q.lstat();require(all(getattr(s,k)==getattr(z,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns']),'PIN_DRIFT');return {'path':str(q),'sha256':h.hexdigest(),'bytes':s.st_size}
def run(args,cwd=R):
 p=subprocess.run(args,cwd=cwd,capture_output=True,text=True);require(p.returncode==0,'COMMAND_FAILED:'+args[1]);return p.stdout.strip()
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
m=json.loads((F/'CHECKPOINT-FILES.json').read_text());review=json.loads((F/'CHECKPOINT-REVIEW.json').read_text())
require(review.get('accepted') is True and review.get('openP1')==0 and review.get('openP2')==0,'REVIEW_NOT_ACCEPTED');require(review['checkpointFilesPin']==pin(F/'CHECKPOINT-FILES.json'),'REVIEW_PIN_CHANGED')
require(F.name=='a224-a105-recovery-contract-20261020-1139' and m['task']=='A105_RECOVERY_CONTRACT' and m['baseCommit']==C['baseCommit'] and len(m['files'])>0,'EMPTY_OR_FOREIGN_CHECKPOINT');require(run(['git','rev-parse','HEAD'])==m['baseCommit'],'HEAD_DRIFT');require(not run(['git','diff','--cached','--name-only']),'INDEX_NOT_EMPTY')
require(pin(F/'ARCHIVE-ORIGINS.json')==m['archiveOriginsPin'],'ARCHIVE_ORIGINS_CHANGED')
for row in m['files']:require(pin(row['path'])=={k:row[k] for k in ['path','sha256','bytes']},'CHECKPOINT_FILE_DRIFT')
root_name='ROOT-ACCEPTANCE.json' if m['wholeOrdinalAccepted'] else 'ROOT-FAILURE.json';root_record=json.loads((F/root_name).read_text());require(pin(F/root_name)==m['rootReceiptPin'] and root_record['wholeOrdinalAccepted'] is m['wholeOrdinalAccepted'],'ROOT_RECEIPT_DRIFT')
rel=[r['relative'] for r in m['files']];require(all(not pathlib.Path(r).is_absolute() and '..' not in pathlib.Path(r).parts and str(R/r)==row['path'] for r,row in zip(rel,m['files'])),'MANIFEST_PATH_SCOPE')
for name in ['CHECKPOINT-FILES.json','ARCHIVE-ORIGINS.json','CHECKPOINT-REVIEW.json']:
 q=D/name;require(not q.exists(),'METADATA_EXISTS');shutil.copyfile(F/name,q);rel.append(str(q.relative_to(R)))
require(len(set(rel))==len(m['files'])+3,'STAGE_UNIQUENESS');run(['git','add','--force','--',*rel]);staged=run(['git','diff','--cached','--name-only','-z']).split('\0');staged=[s for s in staged if s];require(set(staged)==set(rel),'STAGE_MISMATCH')
p=subprocess.run(['git','diff','--cached','--check'],cwd=R,capture_output=True,text=True);put(F/'STAGED-DIFF-CHECK.json',{'exitCode':p.returncode,'stdout':p.stdout,'stderr':p.stderr})
if p.returncode!=0:
 import re
 allowed=review.get('whitespacePreservationExceptions',[]);expected={}
 for ex in allowed:
  q=pathlib.Path(ex['pin']['path']);require(pin(q)==ex['pin'],'WHITESPACE_SOURCE_DRIFT');require(str(q.relative_to(R)) in rel,'WHITESPACE_NOT_STAGED');lines=q.read_text().splitlines();relative=str(q.relative_to(R))
  for n in ex['lines']:require(lines[n-1].endswith((' ','\t')),'WHITESPACE_LINE_DRIFT');expected[(relative,n)]=lines[n-1]
 rows=re.findall(r'^(.+):([0-9]+): trailing whitespace\.\n\+(.*)\n',p.stdout,re.M);rebuilt=''.join(f'{q}:{n}: trailing whitespace.\n+{line}\n' for q,n,line in rows)
 require(p.returncode==2 and rebuilt==p.stdout and not p.stderr and {(q,int(n)):line for q,n,line in rows}==expected,'UNCLASSIFIED_STAGED_WHITESPACE')
run(['git','commit','-m','test(a224): archive A105 recovery contract execution stage']);commit=run(['git','rev-parse','HEAD']);tree=run(['git','rev-parse','HEAD^{tree}']);bundle=F/'repository.bundle';require(not bundle.exists(),'BUNDLE_EXISTS');run(['git','bundle','create',str(bundle),'HEAD']);run(['git','bundle','verify',str(bundle)]);bare=F/'recovered.git';require(not bare.exists(),'BARE_EXISTS');run(['git','init','--bare',str(bare)]);run(['git','fetch',str(bundle),'HEAD:refs/heads/recovered'],bare);restored=run(['git','rev-parse','refs/heads/recovered^{tree}'],bare);require(tree==restored,'BARE_TREE_MISMATCH');require(not run(['git','diff','--cached','--name-only']),'INDEX_DIRTY_AFTER_COMMIT')
task=json.loads((F/'TASK.json').read_text());now=datetime.datetime.now(datetime.timezone.utc)
receipt={'task':'A224_A105_RECOVERY_CONTRACT_SINGLE_STAGE_CHECKPOINT','status':'ACCEPTED_ORIGINAL_STAGE_SAVED_WITH_P3_RETAINED' if m['wholeOrdinalAccepted'] else 'FAILED_OR_NOT_RUN_ORIGINAL_STAGE_SAVED','wholeOrdinalAccepted':m['wholeOrdinalAccepted'],'businessAccepted':root_record.get('businessAccepted'),'businessRestorationAccepted':root_record.get('fullBusinessRestorationAccepted'),'latestOwnerResourceCleanupAccepted':root_record.get('resourceCleanupAccepted'),'stageAllResourcesClean':False,'P3KnownAllocationRetained':True,'a224AcceptedItems':m['acceptedItems'],'a224PendingItems':m['pendingItems'],'totalBusinessInvocations':m['actualBusinessCalls'],'totalOriginalBusinessInvocations':m['originalBusinessCalls'],'pilotShortBusinessInvocations':m['pilotShortBusinessCalls'],'stageEntryAttempts':m['stageEntryAttempts'],'stageBodyEntries':m['stageBodyEntries'],'stageBodyEntryCountKnown':m['stageBodyEntryCountKnown'],'stagePrebodyEntryAttempts':root_record['stagePrebodyEntryAttempts'],'offlineDiagnosticInvocations':root_record['offlineDiagnosticInvocations'],'baseCommit':m['baseCommit'],'commit':commit,'tree':tree,'stageCommits':1,'stagedWhitespaceCheckExitCode':p.returncode,'stagedWhitespaceCheckPassed':p.returncode==0,'documentationGovernancePassed':False,'governance':m['governance'],'allStageChecksPassed':False,'exactFrozenWhitespaceExceptionsOnly':p.returncode==2,'stagedFiles':len(rel),'bundle':pin(bundle),'bundleVerified':True,'bareRestoredTree':restored,'bareTreeMatches':True,'bareRepository':str(bare),'historicalUnknownsPreserved':True,'newRetainedNative':root_record['newRetainedNative'],'retainedPrivateInputs':root_record['retainedPrivateInputs'],'retainedActorCount':root_record['retainedActorCount'],'rootReceiptPin':pin(F/root_name),'checkpointManifestPin':pin(F/'CHECKPOINT-FILES.json'),'checkpointReviewPin':pin(F/'CHECKPOINT-REVIEW.json'),'actualNativeSeconds':root_record['stageNativeSeconds'],'actualPhaseSeconds':{x['label']:x.get('durationSeconds') for x in root_record['phaseReceipts']},'taskWallClockSecondsNotActiveWork':(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds(),'saveScriptActiveElapsedSeconds':time.monotonic()-started,'workingTimeExcludesTaskClockGaps':True,'stageGoalTokensIndependentlyMetered':False,'maximumStageCommits':10,'fullRegressions':0,'newBuilds':0,'pushMergeDeploy':0,'createdAt':now.isoformat()}
receipt.update(nativeAcceptanceAttemptCount=root_record['nativeAcceptanceAttemptCount'],prebodyInitializationAttemptCount=root_record['prebodyInitializationAttemptCount'],businessBodyInvocationCount=root_record['businessBodyInvocationCount'],legacyAccountingSource=root_record['legacyAccountingSource'])
put(F/'DELIVERY-RECEIPT.json',receipt);print(json.dumps({k:receipt[k] for k in ['status','commit','tree','stagedFiles','bareTreeMatches','saveScriptActiveElapsedSeconds']}))

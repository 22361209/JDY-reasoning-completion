import datetime,hashlib,json,os,pathlib,shutil,stat,subprocess,time
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a142-simple-pilot-20261020-0136');D=R/'docs/plans'/O.name;started=time.monotonic()
def require(v,c):
 if not v:raise RuntimeError(c)
def pin(q):
 q=pathlib.Path(q);s=q.lstat();require(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q,'PIN_PATH');h=hashlib.sha256()
 with q.open('rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 return {'path':str(q),'sha256':h.hexdigest(),'bytes':s.st_size}
def run(args,cwd=R):
 p=subprocess.run(args,cwd=cwd,capture_output=True,text=True);require(p.returncode==0,'COMMAND_FAILED:'+args[1]);return p.stdout.strip()
def put(q,v):
 fd=os.open(q,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
m=json.loads((O/'CHECKPOINT-FILES.json').read_text());review=json.loads((O/'CHECKPOINT-REVIEW.json').read_text());require(review.get('accepted') is True and review.get('openP1')==0 and review.get('openP2')==0,'REVIEW_NOT_ACCEPTED');require(review['manifestPin']==pin(O/'CHECKPOINT-FILES.json'),'REVIEW_PIN_CHANGED');require(len(m['files'])>0,'EMPTY_CHECKPOINT');require(run(['git','rev-parse','HEAD'])==m['baseCommit'],'HEAD_DRIFT');require(not run(['git','diff','--cached','--name-only']),'INDEX_NOT_EMPTY')
for row in m['files']:require(pin(row['path'])=={k:row[k] for k in ['path','sha256','bytes']},'CHECKPOINT_FILE_DRIFT')
rel=[r['relative'] for r in m['files']]
for name in ['CHECKPOINT-FILES.json','ARCHIVE-ORIGINS.json','CHECKPOINT-REVIEW.json']:
 q=D/name;require(not q.exists(),'METADATA_EXISTS');shutil.copyfile(O/name,q);rel.append(str(q.relative_to(R)))
require(len(set(rel))==len(m['files'])+3,'STAGE_UNIQUENESS');run(['git','add','--force','--',*rel]);staged=run(['git','diff','--cached','--name-only','-z']).split('\0');staged=[s for s in staged if s];require(set(staged)==set(rel),'STAGE_MISMATCH')
p=subprocess.run(['git','diff','--cached','--check'],cwd=R,capture_output=True,text=True);put(O/'STAGED-DIFF-CHECK.json',{'exitCode':p.returncode,'stdout':p.stdout,'stderr':p.stderr});
if p.returncode!=0:
 import re
 allowed=review.get('whitespacePreservationExceptions',[])
 expected={}
 for ex in allowed:
  q=pathlib.Path(ex['pin']['path']);require(pin(q)==ex['pin'],'WHITESPACE_SOURCE_DRIFT');lines=q.read_text().splitlines();relative=str(q.relative_to(R))
  for n in ex['lines']:require(lines[n-1].endswith((' ','\t')),'WHITESPACE_LINE_DRIFT');expected[(relative,n)]=lines[n-1]
 rows=re.findall(r'^(.+):([0-9]+): trailing whitespace\.\n\+(.*)\n',p.stdout,re.M)
 rebuilt=''.join(f'{q}:{n}: trailing whitespace.\n+{line}\n' for q,n,line in rows)
 require(p.returncode==2 and rebuilt==p.stdout and not p.stderr and {(q,int(n)):line for q,n,line in rows}==expected,'UNCLASSIFIED_STAGED_WHITESPACE')
commit_out=run(['git','commit','-m','test(a224): '+('simplify A142 execution and accept return scope' if m['wholeOrdinalAccepted'] else 'preserve A142 simplified execution boundary')]);commit=run(['git','rev-parse','HEAD']);tree=run(['git','rev-parse','HEAD^{tree}']);bundle=O/'repository.bundle';require(not bundle.exists(),'BUNDLE_EXISTS');run(['git','bundle','create',str(bundle),'HEAD']);run(['git','bundle','verify',str(bundle)]);bare=O/'recovered.git';require(not bare.exists(),'BARE_EXISTS');run(['git','init','--bare',str(bare)]);run(['git','fetch',str(bundle),'HEAD:refs/heads/recovered'],bare);restored=run(['git','rev-parse','refs/heads/recovered^{tree}'],bare);require(tree==restored,'BARE_TREE_MISMATCH');require(not run(['git','diff','--cached','--name-only']),'INDEX_DIRTY_AFTER_COMMIT')
task=json.loads((O/'TASK.json').read_text());root_name='ROOT-ACCEPTANCE.json' if m['wholeOrdinalAccepted'] else 'ROOT-FAILURE.json';root_record=json.loads((O/root_name).read_text());life=json.loads((O.parent/(O.name+'-full')/'evidence/A142-OUTER-RESULT.json').read_text())['lifecycle'];now=datetime.datetime.now(datetime.timezone.utc)
receipt={'task':'A224_A142_SIMPLIFIED_EXECUTION_PILOT','status':'ACCEPTED_STAGE_SAVED' if m['wholeOrdinalAccepted'] else 'FAILED_STAGE_SAVED','wholeOrdinalAccepted':m['wholeOrdinalAccepted'],'businessRestorationAccepted':root_record['fullBusinessRestorationAccepted'],'resourceAndPrivateInputCleanupAccepted':root_record['resourceCleanupAccepted'],'a224AcceptedItems':m['acceptedItems'],'a224PendingItems':m['pendingItems'],'totalBusinessInvocations':40,'totalOriginalBusinessInvocations':39,'pilotShortBusinessInvocations':1,'stageOriginalInvocations':1,'stageActualInvocations':2,'stagePilotShortInvocations':1,'baseCommit':m['baseCommit'],'commit':commit,'tree':tree,'stageCommits':1,'stagedWhitespaceCheckExitCode':p.returncode,'stagedWhitespaceCheckPassed':p.returncode==0,'documentationGovernancePassed':m['documentationGovernancePassed'],'allStageChecksPassed':False,'knownInheritedDocumentLinkFailures':2236,'exactSourceAndGeneratedPatchPreservationExceptionsOnly':p.returncode==2,'stagedFiles':len(rel),'bundle':pin(bundle),'bundleVerified':True,'bareRestoredTree':restored,'bareTreeMatches':True,'bareRepository':str(bare),'historicalUnknownsPreserved':True,'retainedContainers':len(root_record['newRetainedNative']['containers']),'retainedVolumes':len(root_record['newRetainedNative']['volumes']),'retainedNetworks':len(root_record['newRetainedNative']['networks']),'retainedActors':root_record['retainedActorCount'],'retainedPrivateInputs':root_record['retainedPrivateInputs'],'rootReceiptPin':pin(O/root_name),'checkpointManifestPin':pin(O/'CHECKPOINT-FILES.json'),'checkpointReviewPin':pin(O/'CHECKPOINT-REVIEW.json'),'actualShortSeconds':301.654762,'actualOriginalSeconds':(life['endedNs']-life['startedNs'])/1e9,'actualStageElapsedSeconds':(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds(),'saveElapsedSeconds':time.monotonic()-started,'goalBudget':'unbounded by user authorization','stageGoalTokensIndependentlyMetered':False,'fullRegressions':0,'newBuilds':0,'pushMergeDeploy':0,'createdAt':now.isoformat()};put(O/'DELIVERY-RECEIPT.json',receipt);print(json.dumps({k:receipt[k] for k in ['status','commit','tree','stagedFiles','bareTreeMatches','saveElapsedSeconds']}))

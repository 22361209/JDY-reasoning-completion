from pathlib import Path
import subprocess,json,hashlib,datetime,tempfile,shutil,os,re
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337');E=O/'evidence';A=R/'docs/plans/assets/a224-a119-java-config-recovery-20261019-1337';D=R/'docs/plans/a224-a119-java-config-recovery-20261019'
def git(*args):return subprocess.check_output(['git',*args],cwd=R,text=True).strip()
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(p):return json.loads(p.read_text())
def put(p,x):
 with p.open('x') as f:json.dump(x,f,ensure_ascii=False,indent=2);f.write('\n')
base='a017af5fff83b35740d36b9405c9c6e49e69f60c';assert git('rev-parse','HEAD')==base
review=read(E/'DOCUMENT-REVIEW.json');assert review['accepted'] and review['openP1']==review['openP2']==0
assert read(E/'ACTUAL-REVIEW.json')['wholeOrdinalAccepted'] and read(O/'CURRENT-14-STATUS.json')['counts']['wholeItemsNewlyAccepted']==7
shutil.copy2(E/'DOCUMENT-REVIEW.json',A/'evidence/DOCUMENT-REVIEW.json')
source=read(O/'SOURCE-FREEZE.json');files=[]
for row in source['files']:
 p=Path(row['path']);assert pin(p)=={k:row[k] for k in ['path','sha256','bytes']};files.append(str(p.relative_to(R)))
for directory in [D,A]:files.extend(str(p.relative_to(R)) for p in directory.rglob('*') if p.is_file())
files+=['docs/09-交接清单.md','docs/12-当前批次验收清单.md','docs/验收报告/README.md','docs/验收报告/验收报告-A224-A119Java原34方法与精确清理验收通过-20261019.md']
files=sorted(set(files));assert all('next-a220-execution' not in p and 'a220-execution-preparation-' not in p and not any(n.startswith('.private-') or n=='__pycache__' or n.endswith('.pyc') for n in Path(p).parts) for p in files)
ignored=read(E/'EXACT-IGNORED-PUBLIC-EVIDENCE.json')['files']
force=[x['path'] for x in ignored]
for row in ignored:assert pin(R/row['path'])['sha256']==row['sha256']
assert len(force)==2 and all(p in files for p in force)
ordinary=[p for p in files if p not in force]
subprocess.run(['git','add','--',*ordinary],cwd=R,capture_output=True,check=True)
subprocess.run(['git','add','-f','--',*force],cwd=R,capture_output=True,check=True)
staged=subprocess.check_output(['git','diff','--cached','--name-only','-z'],cwd=R).decode().strip('\0').split('\0');assert sorted(staged)==files
r=subprocess.run(['git','diff','--cached','--check'],cwd=R,capture_output=True,text=True)
if r.returncode:
 issues=[]
 for line in r.stdout.splitlines():
  m=re.match(r'(.+):(\d+): (trailing whitespace|new blank line at EOF)\.$',line)
  if m:issues.append({'path':m[1],'line':int(m[2]),'kind':m[3]})
 put(E/'GIT-DIFF-CHECK-FIRST.json',{'exitCode':r.returncode,'issues':issues,'stdoutSha256':hashlib.sha256(r.stdout.encode()).hexdigest(),'stderrSha256':hashlib.sha256(r.stderr.encode()).hexdigest(),'rawOutputNotForwarded':True})
 print(json.dumps({'status':'FORMAT_REVIEW_REQUIRED','issues':issues}));raise SystemExit(2)
assert not (O/'repository.bundle').exists() and not (O/'DELIVERY-RECEIPT.json').exists()
subprocess.run(['git','commit','-m','test(a224): accept A119 Java isolation after shared startup repair'],cwd=R,capture_output=True,check=True)
head=git('rev-parse','HEAD');tree=git('rev-parse','HEAD^{tree}');assert git('rev-parse','HEAD^')==base
subprocess.run(['git','bundle','create',str(O/'repository.bundle'),'--all'],cwd=R,capture_output=True,check=True)
with (O/'changes.patch').open('xb') as f:subprocess.run(['git','diff','--binary',base,head],cwd=R,stdout=f,check=True)
proof=Path(tempfile.mkdtemp(prefix='a119-config-stage-bundle-proof-',dir='/private/tmp'))/'bare.git';subprocess.run(['git','clone','--bare',str(O/'repository.bundle'),str(proof)],capture_output=True,check=True)
assert subprocess.check_output(['git','--git-dir',str(proof),'rev-parse',head+'^{tree}'],text=True).strip()==tree
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
untracked=subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z'],cwd=R).decode().strip('\0').split('\0');assert all(not p or p.startswith('tools/a224-a119-java-config-recovery/next-a220-execution/') for p in untracked)
now=datetime.datetime.now(datetime.timezone.utc);task=read(O/'TASK.json');elapsed=(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds()
receipt={'task':task['task'],'status':'ACCEPTED_STAGE_SAVED','baseCommit':base,'commit':head,'tree':tree,'finishedAt':now.isoformat(),'elapsedSeconds':elapsed,'commitsThisStage':1,'goalBudget':'unbounded','goalUsageMeasured':False,'goalServiceOldSnapshotIsNotCurrentUsage':True,'fullRegressionRuns':0,'mavenInvocations':2,'minimalOriginalMethods':1,'originalTargetedMethods':34,'wholeOrdinalAccepted':True,'ordinal':106,'businessAccepted':True,'resourceCleanupAccepted':True,'a224AcceptedItems':7,'a224PendingItems':7,'a224Closed':False,'a153Started':False,'a225Started':False,'originalWorkspaceModified':False,'preexistingResourcesPreserved':True,'bundle':pin(O/'repository.bundle'),'patch':pin(O/'changes.patch'),'bundleTreeRestored':True,'bundleVerificationRepository':str(proof),'rootAcceptance':pin(O/'A119-JAVA-ROOT-ACCEPTANCE.json'),'actualReview':pin(E/'ACTUAL-REVIEW.json'),'documentReview':pin(E/'DOCUMENT-REVIEW.json'),'sourceFreeze':pin(O/'SOURCE-FREEZE.json'),'postrunPristineContractAccepted':False,'sequenceReset':False,'historicalFailuresPreserved':True,'trackedWorkingTreeClean':True,'heldFutureA220PreparationFiles':len([p for p in untracked if p]),'heldFutureA220PreparationPrefix':'tools/a224-a119-java-config-recovery/next-a220-execution/','push':False,'merge':False,'deployment':False}
put(O/'DELIVERY-RECEIPT.json',receipt)
print(json.dumps({'status':receipt['status'],'commit':head,'tree':tree,'elapsedSeconds':elapsed,'bundleTreeRestored':True,'a224AcceptedItems':7,'a224PendingItems':7,'heldFuturePreparationFiles':receipt['heldFutureA220PreparationFiles']}))

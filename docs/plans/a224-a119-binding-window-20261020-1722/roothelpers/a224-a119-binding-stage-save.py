"""One reviewed local commit and bundle/tree proof for failed A119 binding-window stage."""
from pathlib import Path
import subprocess,json,hashlib,datetime,tempfile,shutil,time
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-binding-window-20261020-1722');E=F/'execution/evidence';DOC=R/'docs/plans'/F.name
BASE='953e395c2f5b0dbd8724e0a628d0fbe37474dd21'
def pin(q):
 b=q.read_bytes();return {'path':str(q),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def read(q):return json.loads(q.read_text())
def put(q,v):
 with q.open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def git(*args):return subprocess.check_output(['/usr/bin/git',*args],cwd=R,text=True).strip()
def call(args,**kw):return subprocess.run(args,cwd=R,capture_output=True,check=True,**kw)
def main():
 start=time.monotonic();assert git('rev-parse','HEAD')==BASE and not git('diff','--cached','--name-only')
 review=read(E/'CHECKPOINT-REVIEW.json');assert review['accepted'] is True and review['openP1']==review['openP2']==0 and review['wholeOrdinalAccepted'] is False and review['checkpointFilesPin']==pin(F/'CHECKPOINT-FILES.json') and review['saveScriptPin']==pin(Path(__file__))
 source=read(F/'CHECKPOINT-FILES.json');files=[]
 for row in source['files']:
  q=R/row['relative'];assert pin(q)=={k:row[k] for k in ['path','sha256','bytes']};files.append(row['relative'])
 extras=[(F/'CHECKPOINT-FILES.json',DOC/'CHECKPOINT-FILES.json'),(E/'CHECKPOINT-REVIEW.json',DOC/'execution/evidence/CHECKPOINT-REVIEW.json'),(Path(__file__),DOC/'roothelpers'/Path(__file__).name)]
 for src,dst in extras:
  assert not dst.exists();shutil.copy2(src,dst);assert pin(src)['sha256']==pin(dst)['sha256'];files.append(str(dst.relative_to(R)))
 exclusions=[]
 for row in review.get('immutableWhitespaceExceptions',[]):
  assert row['relative'] in files and pin(R/row['relative'])=={k:row[k] for k in ['path','sha256','bytes']};exclusions.append(':(exclude)'+row['relative'])
 ignored=subprocess.run(['/usr/bin/git','check-ignore','--stdin','-z'],cwd=R,input=('\0'.join(files)+'\0').encode(),capture_output=True);assert ignored.returncode in [0,1]
 force=ignored.stdout.decode().strip('\0').split('\0') if ignored.stdout else [];assert all(x.endswith('/stage/control/classes/FenceControl.class') for x in force)
 call(['/usr/bin/git','add','--',*[x for x in files if x not in force]])
 if force:call(['/usr/bin/git','add','-f','--',*force])
 staged=subprocess.check_output(['/usr/bin/git','diff','--cached','--name-only','-z'],cwd=R).decode().strip('\0').split('\0');assert sorted(staged)==sorted(files)
 check=subprocess.run(['/usr/bin/git','diff','--cached','--check','--','.',*exclusions],cwd=R,capture_output=True)
 if check.returncode:
  put(E/'CHECKPOINT-DIFF-FAILURE.json',{'exitCode':check.returncode,'output':check.stdout.decode(),'stderr':check.stderr.decode(),'commitAttempted':False});raise SystemExit(2)
 call(['/usr/bin/git','commit','-m','test(a224): preserve A119 terminal blocker and restored failure cleanup'])
 head=git('rev-parse','HEAD');tree=git('rev-parse','HEAD^{tree}');assert git('rev-parse','HEAD^')==BASE
 call(['/usr/bin/git','bundle','create',str(F/'repository.bundle'),'HEAD']);call(['/usr/bin/git','bundle','verify',str(F/'repository.bundle')])
 with (F/'changes.patch').open('xb') as f:subprocess.run(['/usr/bin/git','diff','--binary',BASE,head],cwd=R,stdout=f,check=True)
 bare=Path(tempfile.mkdtemp(prefix='a119-binding-bundle-proof-',dir='/private/tmp'))/'bare.git';call(['/usr/bin/git','clone','--bare',str(F/'repository.bundle'),str(bare)])
 assert subprocess.check_output(['/usr/bin/git','--git-dir',str(bare),'rev-parse',head+'^{tree}'],text=True).strip()==tree
 assert not git('diff','--name-only') and not git('diff','--cached','--name-only');now=datetime.datetime.now(datetime.timezone.utc);task=read(F/'TASK.json');ledger=read(F/'CURRENT-14-STATUS.json')
 receipt={'task':'A224_A119_BOUND_REQUEST_WINDOW','status':'FAILED_SHORT_SAVED_TERMINAL_UNOBSERVED_DATABASE_RESTORED','baseCommit':BASE,'commit':head,'tree':tree,'finishedAt':now.isoformat(),'stageWallSeconds':(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds(),'saveElapsedSeconds':time.monotonic()-start,'nativeElapsedSeconds':read(F/'ROOT-FAILURE.json')['nativeElapsedSeconds'],'commitsThisStage':1,'stagedFiles':len(files),'wholeOrdinalAccepted':False,'driverUsable':False,'businessAccepted':False,'fullOriginalSuiteRestorationAccepted':False,'failedNormalRunDatabaseRestoreAccepted':True,'failedNormalRunIdentityAndBusinessCleanupAccepted':True,'resourceCleanupAccepted':False,'a224AcceptedItems':11,'a224PendingItems':3,'originalBusinessInvocations':43,'pilotShortBusinessInvocations':10,'totalBusinessInvocations':53,'newOriginalWholeInvocations':0,'newShortInvocations':1,'fullOriginalNotRun':True,'retainedNewContainers':2,'retainedNewVolumes':2,'retainedNewNetworks':1,'retainedPrivateInputs':2,'goalBudget':'unbounded','goalUsageMeasured':False,'backendBuilds':0,'frontendBuilds':0,'javaCompiles':0,'projectFullRuns':0,'bundle':pin(F/'repository.bundle'),'patch':pin(F/'changes.patch'),'bundleVerified':True,'bundleTreeRestored':True,'bundleVerificationRepository':str(bare),'rootFailure':pin(F/'ROOT-FAILURE.json'),'currentLedger':pin(F/'CURRENT-14-STATUS.json'),'checkpointReview':pin(E/'CHECKPOINT-REVIEW.json'),'checkpointFiles':pin(F/'CHECKPOINT-FILES.json'),'saveScriptPin':pin(Path(__file__)),'immutableWhitespaceExceptions':review.get('immutableWhitespaceExceptions',[]),'trackedWorkingTreeClean':True,'originalProjectWritten':False,'oldScenesAndUnknownsPreserved':True,'rawPrivateArtifactsArchived':False,'firstFailureNowPreserved':True,'protocolDiagnosticCompleted':True,'protocolBusinessAccepted':False,'protocolElapsedSeconds':7.4098568328190595,'knownDocumentaryFailureCount':2236,'documentaryGateRerun':False,'a153FormalStarted':False,'a225Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'DELIVERY-RECEIPT.json',receipt);print(json.dumps({k:receipt[k] for k in ['status','commit','tree','saveElapsedSeconds','stageWallSeconds','bundleTreeRestored','a224AcceptedItems','a224PendingItems','stagedFiles']}))
if __name__=='__main__':main()

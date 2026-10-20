"""One reviewed local save, public bundle and independent bare-tree restore proof."""
from pathlib import Path
import datetime,hashlib,json,os,shutil,subprocess,tempfile,time
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820')
DOC=R/'docs/plans'/F.name;BASE='ce23d0a319d2e84e39a80e99acbfbc7a0d12caf6'
def read(p):return json.loads(p.read_text())
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(p,d):
 fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(d,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def git(*args):return subprocess.check_output(['/usr/bin/git',*args],cwd=R,text=True).strip()
def call(args,**kw):return subprocess.run(args,cwd=R,capture_output=True,check=True,**kw)
def main():
 os.umask(0o077);start=time.monotonic();assert git('rev-parse','HEAD')==BASE and not git('diff','--cached','--name-only') and not git('diff','--name-only')
 q=F/'evidence/CHECKPOINT-REVIEW.json';review=read(q)
 assert review['checkpointAccepted'] is True and review['openP1']==review['openP2']==0 and review['wholeOrdinalAccepted'] is False
 assert review['checkpointFilesPin']==pin(F/'CHECKPOINT-FILES.json') and review['saveScriptPin']==pin(Path(__file__))
 files=[]
 for row in read(F/'CHECKPOINT-FILES.json')['files']:
  p=R/row['relative'];assert pin(p)=={k:row[k] for k in ['path','sha256','bytes']};files.append(row['relative'])
 extras=[(F/'CHECKPOINT-FILES.json',DOC/'CHECKPOINT-FILES.json'),(q,DOC/'evidence/CHECKPOINT-REVIEW.json'),(Path(__file__),DOC/'roothelpers'/Path(__file__).name)]
 for src,dst in extras:
  assert not dst.exists();shutil.copy2(src,dst);assert pin(src)['sha256']==pin(dst)['sha256'];files.append(str(dst.relative_to(R)))
 exclusions=[]
 for row in review.get('immutableWhitespaceExceptions',[]):
  assert row['relative'] in files and pin(R/row['relative'])=={k:row[k] for k in ['path','sha256','bytes']};exclusions.append(':(exclude)'+row['relative'])
 ignored=subprocess.run(['/usr/bin/git','check-ignore','--stdin','-z'],cwd=R,input=('\0'.join(files)+'\0').encode(),capture_output=True);assert ignored.returncode in (0,1)
 force=ignored.stdout.decode().strip('\0').split('\0') if ignored.stdout else []
 assert all(x.startswith('tools/a224-a119-java-config-recovery/next-a220-owner-read-r4/') and x.endswith('.class') for x in force)
 call(['/usr/bin/git','add','--',*[x for x in files if x not in force]])
 if force:call(['/usr/bin/git','add','-f','--',*force])
 staged=subprocess.check_output(['/usr/bin/git','diff','--cached','--name-only','-z'],cwd=R).decode().strip('\0').split('\0');assert sorted(staged)==sorted(files)
 check=subprocess.run(['/usr/bin/git','diff','--cached','--check','--','.',*exclusions],cwd=R,capture_output=True)
 if check.returncode:
  put(F/'evidence/CHECKPOINT-DIFF-FAILURE.json',{'exitCode':check.returncode,'output':check.stdout.decode(),'stderr':check.stderr.decode(),'commitAttempted':False});raise SystemExit(2)
 call(['/usr/bin/git','commit','-m','test(a224): separate A220 refusal evidence and preserve terminal blocker'])
 head=git('rev-parse','HEAD');tree=git('rev-parse','HEAD^{tree}');assert git('rev-parse','HEAD^')==BASE
 call(['/usr/bin/git','bundle','create',str(F/'repository.bundle'),'HEAD']);call(['/usr/bin/git','bundle','verify',str(F/'repository.bundle')])
 with (F/'changes.patch').open('xb') as f:subprocess.run(['/usr/bin/git','diff','--binary',BASE,head],cwd=R,stdout=f,check=True)
 bare=Path(tempfile.mkdtemp(prefix='a220-owner-bundle-proof-',dir='/private/tmp'))/'bare.git';call(['/usr/bin/git','clone','--bare',str(F/'repository.bundle'),str(bare)])
 assert subprocess.check_output(['/usr/bin/git','--git-dir',str(bare),'rev-parse',head+'^{tree}'],text=True).strip()==tree
 assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
 root=read(F/'ROOT-DIAGNOSTIC-RESULT.json');ledger=read(F/'CURRENT-14-STATUS.json');now=datetime.datetime.now(datetime.timezone.utc);task=read(F/'TASK.json')
 receipt={'task':root['task'],'status':'SAVED_11_OF_14_A119_AND_A220_BLOCKED','baseCommit':BASE,'commit':head,'tree':tree,'finishedAt':now.isoformat(),'stageWallSeconds':(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds(),'saveElapsedSeconds':time.monotonic()-start,'commitsThisStage':1,'maxCommits':10,'stagedFiles':len(files),'a224AcceptedItems':11,'a224PendingItems':3,'newWholeItemsAccepted':0,'wholeOrdinalAccepted':False,'A119OriginalRequestTerminalProven':False,'A119WireDiagnosticAccepted':True,'A119DiagnosticCleanupAccepted':True,'A220FirstROpenPrefixAccepted':True,'A220PrefixRestoreAndCleanupAccepted':True,'A220Original28Accepted':False,'A220Original28RestoreAccepted':False,'A220Original28IdentityCleanupAccepted':False,'A220Original28ResourceCleanupAccepted':False,'A220FirstFailurePreserved':True,'A220403AndClientFailureSameCallBound':True,'A220HistoricalRootCauseProven':False,'A220CurrentPathPersistentAbsenceExcluded':True,'A220SecondaryLogProjection':'UNKNOWN','A153QualifiedStandardDTOs':5,'A153CustomAcceptedResultsRequiringProjection':6,'A153FormalStarted':False,**root['accounting'],'bundle':pin(F/'repository.bundle'),'patch':pin(F/'changes.patch'),'bundleVerified':True,'bundleTreeRestored':True,'bundleVerificationRepository':str(bare),'rootResult':pin(F/'ROOT-DIAGNOSTIC-RESULT.json'),'currentLedger':pin(F/'CURRENT-14-STATUS.json'),'checkpointReview':pin(q),'checkpointFiles':pin(F/'CHECKPOINT-FILES.json'),'saveScriptPin':pin(Path(__file__)),'immutableWhitespaceExceptions':review.get('immutableWhitespaceExceptions',[]),'trackedWorkingTreeClean':True,'unrelatedUntrackedPreserved':True,'originalProjectWritten':False,'oldUnknownsPreserved':True,'newUnknownResourcesRetained':root['A220']['retainedNewResources'],'rawPrivateArtifactsArchived':False,'existingDocumentaryFailures':2236,'documentaryGateRerun':False,'A225Started':False,'A226Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'DELIVERY-RECEIPT.json',receipt)
 print(json.dumps({k:receipt[k] for k in ['status','commit','tree','saveElapsedSeconds','stageWallSeconds','bundleTreeRestored','a224AcceptedItems','a224PendingItems','stagedFiles']}))
if __name__=='__main__':main()

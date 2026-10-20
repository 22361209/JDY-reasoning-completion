"""One small local checkpoint and incremental archive; reuse the already verified base bundle."""
from pathlib import Path
import datetime,hashlib,json,os,shutil,subprocess,tempfile,time
R=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-atomic-visibility-20261020-2115');DOC=R/'docs/plans'/F.name
OLD=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820');BASE='e80416d11309201806bf44016c70fd8171dbdc3e'
def read(p):return json.loads(p.read_text())
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(p,v):
 fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as out:json.dump(v,out,ensure_ascii=False,indent=2);out.write('\n');out.flush();os.fsync(out.fileno())
def git(*args):return subprocess.check_output(['/usr/bin/git',*args],cwd=R,text=True).strip()
def call(args,**kw):return subprocess.run(args,cwd=R,capture_output=True,check=True,**kw)
def main():
 os.umask(0o077);started=time.monotonic();assert git('rev-parse','HEAD')==BASE and not git('diff','--name-only') and not git('diff','--cached','--name-only')
 q=F/'evidence/CHECKPOINT-REVIEW.json';review=read(q);assert review['checkpointAccepted'] is True and review['wholeOrdinalAccepted'] is False and review['openP1']==review['openP2']==0
 assert review['checkpointFilesPin']==pin(F/'CHECKPOINT-FILES.json') and review['saveScriptPin']==pin(Path(__file__))
 files=[]
 for row in read(F/'CHECKPOINT-FILES.json')['files']:
  p=R/row['relative'];assert pin(p)=={k:row[k] for k in ['path','sha256','bytes']};files.append(row['relative'])
 for src,dst in [(F/'CHECKPOINT-FILES.json',DOC/'CHECKPOINT-FILES.json'),(q,DOC/'evidence/CHECKPOINT-REVIEW.json'),(Path(__file__),DOC/'roothelpers'/Path(__file__).name)]:
  assert not dst.exists();shutil.copy2(src,dst);assert pin(src)['sha256']==pin(dst)['sha256'];files.append(str(dst.relative_to(R)))
 call(['/usr/bin/git','add','--',*files]);staged=subprocess.check_output(['/usr/bin/git','diff','--cached','--name-only','-z'],cwd=R).decode().strip('\0').split('\0');assert sorted(staged)==sorted(files)
 call(['/usr/bin/git','diff','--cached','--check']);call(['/usr/bin/git','commit','-m','test(a224): record bounded atomic visibility sample and exact cleanup'])
 head=git('rev-parse','HEAD');tree=git('rev-parse','HEAD^{tree}');assert git('rev-parse','HEAD^')==BASE
 call(['/usr/bin/git','bundle','create',str(F/'incremental.bundle'),'HEAD','^'+BASE]);call(['/usr/bin/git','bundle','verify',str(F/'incremental.bundle')])
 with (F/'changes.patch').open('xb') as out:subprocess.run(['/usr/bin/git','diff','--binary',BASE,head],cwd=R,stdout=out,check=True)
 base=read(OLD/'DELIVERY-RECEIPT.json');assert base['commit']==BASE and pin(OLD/'repository.bundle')==base['bundle']
 bare=Path(tempfile.mkdtemp(prefix='a220-visibility-incremental-proof-',dir='/private/tmp'))/'bare.git';call(['/usr/bin/git','clone','--bare',str(OLD/'repository.bundle'),str(bare)])
 call(['/usr/bin/git','--git-dir',str(bare),'fetch',str(F/'incremental.bundle'),'HEAD:refs/heads/diagnostic'])
 assert subprocess.check_output(['/usr/bin/git','--git-dir',str(bare),'rev-parse',head+'^{tree}'],text=True).strip()==tree
 assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
 now=datetime.datetime.now(datetime.timezone.utc);root=read(F/'ROOT-RESULT.json');task=read(F/'TASK.json')
 receipt={'task':task['task'],'status':'BOUNDED_NO_REPRO_SAVED_BUSINESS_STILL_11_OF_14','baseCommit':BASE,'commit':head,'tree':tree,'finishedAt':now.isoformat(),'stageWallSeconds':(now-datetime.datetime.fromisoformat(task['startedAt'])).total_seconds(),'saveElapsedSeconds':time.monotonic()-started,'commitsThisStage':1,'stagedFiles':len(files),'A224Accepted':11,'A224Pending':3,'newWholeItemsAccepted':0,'ERPBusinessRuns':0,'firstResultStatus':'UNKNOWN','firstResultPreserved':True,'guestReads':101,'readOK':101,'initialPublicationRenames':1,'postBaselinePublicationRenames':100,'totalRenames':101,'subsequentDiagnosticCleanupAccepted':True,'sameHistoricalErpCauseProven':False,'contentFreshnessProven':False,'guardSchemaOrCasProven':False,'businessRetryApproved':False,'syntheticContainerRemaining':0,'syntheticHostDirectoryRemaining':0,'oldUnknownScenesChanged':False,'rootResult':pin(F/'ROOT-RESULT.json'),'currentLedger':pin(F/'CURRENT-14-STATUS.json'),'checkpointFiles':pin(F/'CHECKPOINT-FILES.json'),'checkpointReview':pin(q),'saveScriptPin':pin(Path(__file__)),'baseBundle':base['bundle'],'incrementalBundle':pin(F/'incremental.bundle'),'patch':pin(F/'changes.patch'),'fullBundleCreated':False,'incrementalBundleVerified':True,'basePlusIncrementalBareTreeRestored':True,'proofRepository':str(bare),'originalProjectWritten':False,'trackedWorkingTreeClean':True,'unrelatedUntrackedPreserved':True,'productBuilds':0,'javaCompiles':0,'unitTestRuns':0,'projectFullRuns':0,'goalBudget':'unbounded','goalUsageMeasured':False,'A153FormalStarted':False,'A225Started':False,'A226Started':False,'push':False,'merge':False,'deploy':False}
 put(F/'DELIVERY-RECEIPT.json',receipt);print(json.dumps({k:receipt[k] for k in ['status','commit','tree','stageWallSeconds','saveElapsedSeconds','A224Accepted','A224Pending','stagedFiles','fullBundleCreated','basePlusIncrementalBareTreeRestored']}))
if __name__=='__main__':main()

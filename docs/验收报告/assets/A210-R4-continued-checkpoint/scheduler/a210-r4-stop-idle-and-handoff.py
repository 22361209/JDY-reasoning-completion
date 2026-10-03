from pathlib import Path
import json,subprocess,os,signal,time,hashlib,datetime
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');P=Path('/tmp/a210-r4-resume-preserved-7bf3d6f892aa4618a99bb5bfb8c53f41');old=R/'verification/a210-r4-resume';new=R/'verification/a210-r4-resume-part2';pid=55615
read=lambda p:json.loads(p.read_text()); sha=lambda x:hashlib.sha256(x).hexdigest()
prog=read(old/'batch-progress.json');ordinals=[122,125,126,127,128,129,130,131,132,133,134,135,136,137,138,139,140,141];assert [x['fullOrdinal'] for x in prog]==ordinals;assert all(x['ok'] and all(v is True for v in x['closures'].values()) for x in prog)
b=read(P/'141/review-binding.json');assert b['runId']==prog[-1]['runId'] and b['semanticAndBusinessReview']=='PASS' and b['visualReview']['actualPixelsViewed']==3
assert not (P/'141/continuation-review.json').exists();assert not (old/'142-a170-multilevel-production-procurement-regression').exists();assert not new.exists()
lock=Path(os.environ['TMPDIR'])/'jdy-erp-regression-suite.lock';assert not lock.exists()
identity=subprocess.run(['ps','-p',str(pid),'-o','pid=,ppid=,lstart=,command='],capture_output=True,text=True,check=True).stdout.strip();assert identity==read(P/'scheduler-observed-identity.json')['psExactIdentity'];assert identity.endswith('python3 /tmp/a210-r4-resume-batch.py')
ps=subprocess.run(['ps','-axo','pid=,ppid=,command='],capture_output=True,text=True,check=True).stdout.splitlines();parsed=[l.strip().split(None,2) for l in ps if l.strip()];assert not [l for l in parsed if int(l[1])==pid], 'idle scheduler must have no children';assert not [l for l in parsed if len(l)>2 and ('/node ' in l[2] or l[2].startswith('node ')) and 'scripts/run-regression-tier.mjs ' in l[2]],'active gate present'
oldplanraw=(old/'plan.json').read_bytes();oldplan=read(old/'plan.json');sourceHashes={x['script']:sha((R/x['script']).read_bytes()) for x in oldplan['rows']};assert all(sourceHashes[x['script']]==x['scriptSha256'] for x in oldplan['rows'])
os.kill(pid,signal.SIGTERM)
for _ in range(50):
 r=subprocess.run(['ps','-p',str(pid),'-o','command='],capture_output=True,text=True)
 if r.returncode!=0:break
 time.sleep(.1)
else:raise RuntimeError('scheduler termination unproven; no new plan')
assert not lock.exists() and not (P/'141/continuation-review.json').exists() and not (old/'142-a170-multilevel-production-procurement-regression').exists();assert (old/'plan.json').read_bytes()==oldplanraw
new.mkdir();nextord=[143,144,151,152,153,158,159,160];plan={k:v for k,v in oldplan.items() if k!='rows'};plan.update(continuationOf='verification/a210-r4-resume/plan.json',priorPlanSha256=sha(oldplanraw),rows=[x for x in oldplan['rows'] if x['fullOrdinal'] in nextord]);assert [x['fullOrdinal'] for x in plan['rows']]==nextord
(new/'plan.json').write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n');handoff={'oldSchedulerStopped':True,'noActiveGate':True,'heldAfterOrdinal':141,'deferredWithoutExecution':142,'newOrdinals':nextord,'terminal141RunId':b['runId'],'oldSchedulerIdentity':identity,'method':'SIGTERM exact verified idle Python scheduler PID only; no child or process group signal','oldPlanSha256':sha(oldplanraw),'canonicalSuiteLockAbsent':True,'rootReviewBinding':'verification/a210-r4-resume/141-a169-list-density-alignment-regression/review-binding.json','createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat()};(new/'scheduler-handoff.json').write_text(json.dumps(handoff,indent=2)+'\n');(P/'scheduler-handoff.json').write_text(json.dumps(handoff,indent=2)+'\n');print(json.dumps(handoff))

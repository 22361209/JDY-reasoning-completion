from pathlib import Path
import os,subprocess,json,hashlib,datetime,time
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a223-r3/direct-build-01';P=Path('/tmp/a223-r3-direct-build-private-01');os.umask(0o077)
assert not D.exists() and not P.exists();assert not Path('/tmp/jdy-erp-regression-suite.lock').exists()
files=[n for n in subprocess.check_output(['git','ls-files','-z','--','scripts','config','backend/src','frontend/src','frontend/package.json','frontend/package-lock.json','docs/12-当前批次验收清单.md'],cwd=R).decode().split('\0') if n];files=sorted(set(files+['scripts/a223-reset-response-body-contract.mjs']))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();now=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat();pins={n:sha(R/n) for n in files};D.mkdir(parents=True);P.mkdir(mode=0o700)
def save(n,v):
 with (D/n).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
save('frozen-source.json',{'taskId':'A223-R3','baseHead':subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip(),'startedAt':now(),'sourcePins':pins,'standardFullRunsUsed':0});(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());start=time.monotonic();ps=[]
for label,c,cwd in [('reset-contract',['node','scripts/a223-reset-response-body-contract.mjs'],R),('frontend-build',['npm','run','build'],R/'frontend')]:
 out=(P/(label+'-stdout.log')).open('x');err=(P/(label+'-stderr.log')).open('x');t=time.monotonic();p=subprocess.Popen(c,cwd=cwd,stdout=out,stderr=err);ps.append((label,c,cwd,p,out,err,t));save(label+'-process.json',{'pid':p.pid,'command':c,'cwd':str(cwd),'startedAt':now()});print(json.dumps({'label':label,'pid':p.pid}),flush=True)
res=[]
for label,c,cwd,p,out,err,t in ps:
 code=p.wait();out.close();err.close()
 if label=='reset-contract':
  value=json.loads((P/(label+'-stdout.log')).read_text());assert value['ok'] and value['count']==16;assert value['sourceSha256']==pins['frontend/src/services/systemApi.ts'] and value['contractSha256']==pins['scripts/a223-reset-response-body-contract.mjs'];save(label+'-result.json',value)
 else:
  text=(P/(label+'-stdout.log')).read_text();assert code==0 and 'vue-tsc -b && vite build' in text and 'built in' in text
 terminal={'label':label,'exitCode':code,'finishedAt':now(),'elapsedSeconds':time.monotonic()-t,'stdoutSha256':sha(P/(label+'-stdout.log')),'stderrSha256':sha(P/(label+'-stderr.log')),'stderrBytes':(P/(label+'-stderr.log')).stat().st_size};save(label+'-terminal.json',terminal);res.append(terminal)
assert all(sha(R/n)==v for n,v in pins.items());assert not Path('/tmp/jdy-erp-regression-suite.lock').exists();value={'taskId':'A223-R3','ok':all(v['exitCode']==0 for v in res),'elapsedSeconds':time.monotonic()-start,'finishedAt':now(),'sourcePinsUnchanged':True,'canonicalLockAbsent':True,'standardFullRunsUsed':0,'actualA58Executed':False,'results':res,'boundary':'Whole actual service module contract plus project vue-tsc/vite build, no API/DB/browser/runner. Raw build logs remain private; inherited bundle size warning may be present.'};save('result-safe.json',value);print(json.dumps(value),flush=True)

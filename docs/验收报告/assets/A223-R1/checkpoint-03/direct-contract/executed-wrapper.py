from pathlib import Path
import hashlib,json,subprocess,os,datetime,time
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a223-r1/headers-direct-01';P=Path('/tmp/a223-r1-headers-direct-private-01');os.umask(0o077)
assert not D.exists() and not P.exists();assert not Path('/tmp/jdy-erp-regression-suite.lock').exists()
files=subprocess.check_output(['git','ls-files','-z','--','scripts','config','backend/src','frontend/src','docs/12-当前批次验收清单.md'],cwd=R).decode().split('\0');files=sorted(set([x for x in files if x]+['scripts/helpers/regression-artifact-secret-detection.mjs']))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();now=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
pins={name:sha(R/name) for name in files};D.mkdir(parents=True,mode=0o700);P.mkdir(mode=0o700)
def save(n,v):
 with (D/n).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
save('frozen-source.json',{'taskId':'A223-R1','baseHead':subprocess.check_output(['git','rev-parse','HEAD'],cwd=R,text=True).strip(),'startedAt':now(),'sourcePins':pins,'standardFullRunsUsed':0,'boundary':'Existing direct/offline contracts only, no actual full, A58, browser, API or DB.'});(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes())
syntax=subprocess.run(['node','--check','scripts/a58-user-management-regression.mjs'],cwd=R,stdout=subprocess.PIPE,stderr=subprocess.PIPE);assert syntax.returncode==0;save('syntax-result.json',{'ok':True,'sourceSha256':sha(R/'scripts/a58-user-management-regression.mjs'),'stderrBytes':len(syntax.stderr)})
start=time.monotonic();processes=[]
for label,script in [('admin-contract','scripts/regression-admin-credential-contract.mjs')]:
 out=(P/(label+'-stdout.log')).open('x');err=(P/(label+'-stderr.log')).open('x');child=subprocess.Popen(['node',script],cwd=R,stdout=out,stderr=err);processes.append((label,script,child,out,err,time.monotonic()));save(label+'-process.json',{'pid':child.pid,'command':['node',script],'startedAt':now()});print(json.dumps({'taskId':'A223-R1','stage':'running-direct-contract','label':label,'pid':child.pid}),flush=True)
results=[]
for label,script,child,out,err,t0 in processes:
 code=child.wait();out.close();err.close();stdout=(P/(label+'-stdout.log')).read_text();value=None
 if code==0:
  value=json.loads(stdout);assert value['ok'] is True
  save(label+'-result.json',value)
 terminal={'label':label,'script':script,'exitCode':code,'finishedAt':now(),'elapsedSeconds':time.monotonic()-t0,'stdoutSha256':sha(P/(label+'-stdout.log')),'stderrSha256':sha(P/(label+'-stderr.log')),'privateLogs':str(P)};save(label+'-terminal.json',terminal);results.append(terminal)
for name,pin in pins.items():assert sha(R/name)==pin,name
assert not Path('/tmp/jdy-erp-regression-suite.lock').exists()
summary={'taskId':'A223-R1','ok':all(x['exitCode']==0 for x in results),'finishedAt':now(),'elapsedSeconds':time.monotonic()-start,'sourcePinsUnchanged':True,'canonicalLockAbsent':True,'standardFullRunsUsed':0,'actualA58Executed':False,'results':results}
save('result-safe.json',summary);print(json.dumps(summary),flush=True);raise SystemExit(0 if summary['ok'] else 1)

from pathlib import Path
import os,json,hashlib,subprocess,datetime,time,importlib.util,tempfile,urllib.request,sys
os.umask(0o077)
os.environ.pop("DOCKER_CONTEXT",None)
os.environ['PYTHONDONTWRITEBYTECODE']='1'
sys.dont_write_bytecode=True
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');run='9875bfded28a4ad0b904988d865d72ae';D=R/'verification/a220-r12'/('pg-'+run);P=Path('/tmp/a220-r12-ui-lock-pg-wrapper-private-01');review=Path('/tmp/a220-r12-ui-lock-pg-contract-review.md');wrapper_review=Path('/tmp/a220-r12-ui-lock-pg-wrapper-review.md')
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def require(v,m):
 if not v:raise RuntimeError(m)
def save(name,value):
 with (D/name).open('x') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n')
def command(args):return subprocess.check_output(args,cwd=R,text=True,stderr=subprocess.PIPE,timeout=60).strip()
require(not D.exists() and not P.exists(),'One-shot PG directories exist; refuse retry')
node=Path('/opt/homebrew/Cellar/node/26.5.1/bin/node');require(sha(node)=='84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc','Exact Node binary drift');claim_source=R/'scripts/prepare-isolated-capability-fixtures.py';require(sha(claim_source)=='e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8','Exact SuiteClaim implementation drift')
script=R/'scripts/a112-owned-fixture-pg-contract.mjs';helper=R/'scripts/helpers/a112-owned-fixture.mjs';pins={str(p.relative_to(R)):sha(p) for p in [script,helper,R/'scripts/a112-table-core-scroll-regression.mjs',R/'scripts/helpers/regression-preflight.mjs',R/'scripts/a112-owned-fixture-contract.mjs',R/'docs/12-当前批次验收清单.md']}
require('A220_R12_PG_CONTRACT_STATIC_ACCEPTED' in review.read_text() and sha(script) in review.read_text() and sha(helper) in review.read_text(),'Current concrete PG contract independent review missing')
require('A220_R12_PG_WRAPPER_STATIC_ACCEPTED' in wrapper_review.read_text() and sha(Path(__file__)) in wrapper_review.read_text(),'Current wrapper independent review missing')
require('taskId: A220-R12\n' in (R/'docs/12-当前批次验收清单.md').read_text(),'Wrong active package')
baselinep=Path('/tmp/a220-report-test-runtime-state.json');require(sha(baselinep)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf','Original runtime baseline changed');baseline=json.loads(baselinep.read_text())
docker=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+str(Path.home()/'.docker/run/docker.sock')]
def resources():
 require(command(docker+['info','--format','{{.ID}}'])==baseline['daemonId'],'Daemon drift')
 require(sorted(command(docker+['ps','-aq','--no-trunc']).splitlines())==sorted(v['id'] for v in baseline['baseline']),'Container inventory drift')
 raw=json.loads(command(docker+['inspect']+[v['id'] for v in baseline['baseline']]))
 require([dict(id=v['Id'],name=v['Name'],status=v['State']['Status'],startedAt=v['State']['StartedAt'],image=v['Image'],mounts=v['Mounts']) for v in raw]==baseline['baseline'],'Original container identity drift')
 require({v['Name']:v for v in json.loads(command(docker+['volume','inspect']+list(baseline['volumes'])))}==baseline['volumes'],'Volume identity drift')
 require(command(docker+['inspect','--format','{{.Id}}','jdy-erp-postgres'])=='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805','Actual SQL target drift')
 return {'containers':8,'volumes':11,'unchanged':True}
def listeners():
 result=[]
 for port,part in [(8080,'backend'),(5173,'frontend')]:
  ps=command(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split();require(len(ps)==1,'Ambiguous application listener');pid=ps[0]
  paths=[x[1:] for x in command(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if x.startswith('n')];require(paths==[str(R/part)],'Foreign application cwd')
  result.append({'port':port,'pid':int(pid),'cwd':paths[0],'startedAt':command(['ps','-p',pid,'-o','lstart='])})
 return result
apps=R/'verification/a207/application-state.json';runtime=R/'verification/a207/isolated-runtime-state.json'
require(sha(apps)=='9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7','Registered app state changed')
require(sha(runtime)=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d','Isolated runtime state changed')
def health():
 with urllib.request.urlopen('http://127.0.0.1:8080/api/system/health',timeout=5) as response:
  body=json.loads(response.read());require(response.status==200 and body['status']=='UP' and body['devBuildFingerprint']=='1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505','Actual runtime provenance drift')
 return {'status':'UP','fingerprint':body['devBuildFingerprint']}
runtime_proof=R/'verification/a220-r12/selected-02/recovery-02/recovery-runtime-after-safe.json';require(sha(runtime_proof)=='35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca','Exact recovered runtime proof drift')
before_health=health();before_listeners=listeners();before_resources=resources();head=command(['git','rev-parse','HEAD'])
require(head=='0aa9411ece373bb2cf6407287d5c6e6882382b91','PG candidate checkpoint HEAD drift')
proof=json.loads(runtime_proof.read_text());require(proof['ok'] and proof['applicationStateSha256']==sha(apps) and proof['registeredAppCwdHealthFingerprintVerified'],'Recovered registered runtime proof drift')
for part in ['backend','frontend']:command(['python3','scripts/isolated-app-process.py','verify',part])
with urllib.request.urlopen('http://127.0.0.1:8080/actuator/health',timeout=5) as response:require(response.status==200 and json.loads(response.read())['status']=='UP','Actuator health drift')
sp=importlib.util.spec_from_file_location('a112_pg_claim',R/'scripts/prepare-isolated-capability-fixtures.py');safety=importlib.util.module_from_spec(sp);sp.loader.exec_module(safety);claim=safety.SuiteClaim(run);claim.owner['kind']='A220-R12-PG'
P.mkdir(mode=0o700);claim.acquire();held=True;child=None;start=time.monotonic();D.mkdir(parents=True,mode=0o700)
review_pins={str(review):sha(review),str(wrapper_review):sha(wrapper_review)};save('wrapper-intent.json',{'run':run,'baseHead':head,'pins':pins,'reviewPins':review_pins,'nodePath':str(node),'nodeSha256':sha(node),'claimSourceSha256':sha(claim_source),'runtimeProofSha256':sha(runtime_proof),'beforeListeners':before_listeners,'newStandardFullOrSelected':False})
try:
 env=os.environ.copy();env.pop('DOCKER_CONTEXT',None);env['DOCKER_HOST']='unix://'+str(Path.home()/'.docker/run/docker.sock');env['PATH']='/Applications/Docker.app/Contents/Resources/bin:'+env['PATH'];env['JDY_A112_PG_CONTRACT_RUN']=run
 with (P/'stdout.log').open('x') as out,(P/'stderr.log').open('x') as err:
  for name,pin in pins.items():require(sha(R/name)==pin,'Frozen candidate drift immediately before launch')
  for name,pin in review_pins.items():require(sha(name)==pin,'Independent review changed before launch')
  require(command(['git','rev-parse','HEAD'])==head,'HEAD changed before launch');require(sha(node)=='84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc','Node changed before launch');require(sha(claim_source)=='e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8','Claim implementation changed before launch')
  child=subprocess.Popen([str(node),str(script),'--execute-reviewed',pins[str(script.relative_to(R))],pins[str(helper.relative_to(R))]],cwd=R,env=env,stdout=out,stderr=err)
  (P/'process.json').write_text(json.dumps({'pid':child.pid,'parentPid':os.getpid(),'run':run,'pins':pins,'reviewSha256':sha(review),'wrapperReviewSha256':sha(wrapper_review)}))
  exit_code=child.wait(timeout=600)
 save('wrapper-child-terminal.json',{'run':run,'childPid':child.pid,'exitCode':exit_code,'physicalChildTerminal':True,'elapsedSeconds':time.monotonic()-start,'stdoutSha256':sha(P/'stdout.log'),'stderrSha256':sha(P/'stderr.log')})
 require(exit_code==0,'PG execution failed; preserve canonical claim and private receipts')
 result=json.loads((D/'result.json').read_text());require(result['ok'] and result['run']==run and result['removed'] and not result['unknown'] and result['originalTables']==105 and len(result['checks'])==13,'PG terminal result incomplete')
 require(result['plan']['scriptSha256']==pins[str(script.relative_to(R))] and result['plan']['helperSha256']==pins[str(helper.relative_to(R))],'Execution source drift')
 for name,pin in pins.items():require(sha(R/name)==pin,'Frozen source changed during PG contract')
 require(listeners()==before_listeners,'Application identity changed during isolated PG contract');require(health()==before_health,'Runtime health drift');require(sha(apps)=='9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7' and sha(runtime)=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d','App/runtime state drift');after_resources=resources()
 save('wrapper-terminal.json',{'ok':True,'run':run,'exitCode':exit_code,'physicalChildTerminal':True,'elapsedSeconds':time.monotonic()-start,'baseHead':head,'sourcePins':pins,'beforeListeners':before_listeners,'afterListeners':before_listeners,'resources':after_resources,'fullUsed':2,'fullAllowed':2,'newStandardFullOrSelected':False,'privateDirectory':str(P),'noAutomaticReplay':True})
 claim.release();held=False;save('canonical-release.json',{'ok':True,'run':run,'released':True,'childTerminalAndPgClosureVerifiedBeforeRelease':True});print(json.dumps({'ok':True,'run':run,'checks':13,'originalTables':105,'claimReleased':True}))
except BaseException:
 claim.keep=held
 if child is not None and child.poll() is None:
  try:child.wait(timeout=600)
  except subprocess.TimeoutExpired:pass
 if child is not None and child.poll() is not None and not(D/'wrapper-child-terminal.json').exists():save('wrapper-child-terminal.json',{'run':run,'childPid':child.pid,'exitCode':child.returncode,'physicalChildTerminal':True,'elapsedSeconds':time.monotonic()-start,'exceptionPath':True})
 if D.exists():save('wrapper-failure-safe.json',{'ok':False,'run':run,'claimRetained':held,'releaseConfirmed':not held,'evidenceFailureAfterRelease':not held,'childPid':child.pid if child else None,'childTerminal':child is not None and child.poll() is not None,'noAutomaticRetryOrFixtureCleanup':True,'privateDirectory':str(P)})
 raise RuntimeError('A112 PG wrapper failed; claim retained' if held else 'A112 PG wrapper evidence failed after confirmed release; no reacquire or replay')

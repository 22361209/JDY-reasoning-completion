from pathlib import Path
from decimal import Decimal
import datetime,hashlib,json,os,subprocess,tempfile,time,urllib.request,importlib.util,re
os.umask(0o077)
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220-r12/incident-recovery-01';P=Path('/tmp/a220-r12-incident-execution-private-01');planp=Path('/tmp/a220-r12-incident-concrete-plan-safe.json');reviewp=Path('/tmp/a220-r12-incident-concrete-review.md');review2p=Path('/tmp/a220-r12-executor-review.md')
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def require(v,m):
 if not v:raise RuntimeError(m)
def read(p):
 p=Path(p);require(not p.is_symlink() and p.stat().st_uid==os.getuid() and p.stat().st_nlink==1,'Owned regular input required');return json.loads(p.read_text())
def cmd(args,timeout=60):return subprocess.check_output(args,cwd=R,text=True,stderr=subprocess.PIPE,timeout=timeout).strip()
def save(n,v):
 with (D/n).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def private(n,v):
 with (P/n).open('x') as f:f.write(v)
 require((P/n).stat().st_mode&0o777==0o600,'Private receipt mode')
require(not D.exists() and not P.exists(),'One-shot evidence directories already exist; refuse retry')
require(sha(planp)=='1af8d1741a17506232fb49ae419f7fe02c5739f375c8f7f7613e0abe79d6354e','Exact candidate plan changed');plan=read(planp);Q=Path(plan['privateDir']);require(Q.name=='a220-r12-recovery-plan-private-04','Exact private candidate directory')
require('A220_R12_INCIDENT_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS' in reviewp.read_text(),'Independent concrete plan review missing')
require('A220_R12_INCIDENT_EXECUTOR_ACCEPTED_WITH_PRECONDITIONS' in review2p.read_text(),'Independent executor review missing')
require(sha(Path(__file__)) in review2p.read_text(),'Independent executor review does not pin these exact bytes');require(sha(planp) in reviewp.read_text(),'Independent concrete review does not pin this candidate');require(sha('/tmp/a220-r12-build-incident-plan.py')==plan['builderSha256'] and sha('/tmp/a220-r12-inspect.py')==plan['inspectorSha256'],'Pinned derivation sources changed')
require(not plan['safeToExecute'] and not plan['mutationExecuted'],'Historical candidate flags changed')
for n,pin in plan['sql'].items():require(sha(Q/(n+'.sql'))==pin['sha256'] and (Q/(n+'.sql')).stat().st_size==pin['bytes'] and pin['bytes']<=1024*1024,'Pinned bounded stdin SQL required')
expected=read(Q/'before-private.json');require(len(expected['protected'])==105 and len(expected['owned']['sales_order'])==25,'Full exact candidate graph')
baselinep=Path('/tmp/a220-report-test-runtime-state.json');require(sha(baselinep)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf','Pinned original resource baseline');baseline=read(baselinep)
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+str(Path.home()/'.docker/run/docker.sock')];cid='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';fp='1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505'
def docker_unchanged():
 require(cmd(DOCKER+['info','--format','{{.ID}}'])==baseline['daemonId'],'Original daemon drift')
 require(sorted(cmd(DOCKER+['ps','-aq','--no-trunc']).splitlines())==sorted(x['id'] for x in baseline['baseline']),'Original container inventory drift')
 obs=json.loads(cmd(DOCKER+['inspect']+[x['id'] for x in baseline['baseline']]))
 require([dict(id=x['Id'],name=x['Name'],status=x['State']['Status'],startedAt=x['State']['StartedAt'],image=x['Image'],mounts=x['Mounts']) for x in obs]==baseline['baseline'],'Original full container identity drift')
 require({x['Name']:x for x in json.loads(cmd(DOCKER+['volume','inspect']+list(baseline['volumes'])))}==baseline['volumes'],'Original volume drift');return {'containers':8,'volumes':11,'originalResourcesUnchanged':True}
def listeners():
 out=[]
 for port,folder in [(8080,'backend'),(5173,'frontend')]:
  ids=cmd(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split();require(len(ids)==1,'Ambiguous app listener');pid=ids[0]
  paths=[x[1:] for x in cmd(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if x.startswith('n')];require(paths==[str(R/folder)],'Foreign listener cwd');out.append({'role':folder,'port':port,'pid':int(pid),'cwd':paths[0],'startedAt':cmd(['ps','-p',pid,'-o','lstart='])})
 return out

def health():
 out=[]
 for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
  with urllib.request.urlopen(url,timeout=5) as response:
   raw=response.read();require(response.status==200,'Health status');
   if '/api/system/health' in url:
    h=json.loads(raw);require(h['status']=='UP' and h['service']=='jdy-erp' and h['devBuildFingerprint']==fp and h['testInventoryAdjustmentApi'] is True,'Runtime provenance')
   elif '/actuator/health' in url:require(json.loads(raw)['status']=='UP','Actuator status')
   out.append({'url':url,'status':200})
 return out
apps=R/'verification/a207/application-state.json';runtime=R/'verification/a207/isolated-runtime-state.json';app=read(apps);oldlisteners=listeners();require({x['role']:x['pid'] for x in oldlisteners}=={'backend':95769,'frontend':96076},'Exact current app listeners changed');require(app['phase']=='active' and app['workspace']==str(R),'Registered app state changed');require(sha(apps)=='901f3a1cbc0fe298f24ebfdaf15d77ef7675ad2daa14047505e2caf40eb72f01','Exact application state pin');oldpids={x['pid'] for x in oldlisteners}|{x['identity']['pid'] for x in app['applications'].values()};runtime_sha=sha(runtime);require(runtime_sha=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d','Isolated runtime provenance')
require('taskId: A220-R12\n' in (R/'docs/12-当前批次验收清单.md').read_text(),'Wrong current package');require(not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'Canonical suite claim exists')
for pid in [97469]:
 try:os.kill(pid,0)
 except ProcessLookupError:pass
 else:raise RuntimeError('Original full parent still alive')
sp=importlib.util.spec_from_file_location('a210_safety',R/'scripts/prepare-isolated-capability-fixtures.py');safety=importlib.util.module_from_spec(sp);sp.loader.exec_module(safety);claim=safety.SuiteClaim('9235648ce79043c2aabf5f632be60cf9');claim.owner['kind']='A220-R12'
files=cmd(['git','ls-files','-z','--','scripts','config','backend/src','frontend/src','backend/pom.xml','frontend/package.json','frontend/package-lock.json','docs/12-当前批次验收清单.md']).split('\0');pins={n:sha(R/n) for n in files if n};head=cmd(['git','rev-parse','HEAD']);require(head=='272d7d47dee4be27319bc0fdba52f38b9a1cd6c2','Incident current HEAD changed')
D.mkdir(parents=True,mode=0o700);P.mkdir(mode=0o700);(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());(D/'candidate-safe.json').write_bytes(planp.read_bytes());(D/'concrete-review.md').write_bytes(reviewp.read_bytes());(D/'executor-review.md').write_bytes(review2p.read_bytes());save('intent.json',{'taskId':'A220-R12','startedAt':now(),'baseHead':head,'wrapperSha256':sha(Path(__file__)),'planSha256':sha(planp),'concreteReviewSha256':sha(reviewp),'executorReviewSha256':sha(review2p),'sourcePins':pins,'privateDirectory':str(P),'isolatedRuntimeStateSha256':runtime_sha,'oldApplicationStateSha256':sha(apps),'targets':plan['ownedCounts'],'balanceDelta':plan['balanceDelta'],'commands':[['bash','scripts/dev-down.sh','--isolated'],['exclusive-psql-stdin','wrong','rollback','commit'],['bash','scripts/dev-up.sh','--isolated']],'standardFullRunsUsed':2,'noAutomaticRetry':True});save('runtime-before-safe.json',{'checkedAt':now(),'listeners':oldlisteners,'http':health(),**docker_unchanged()})
start=time.monotonic();down=False;up=False;committed=False;commit_receipt_verified=False;recovery_verified=False;runtime_verified=False;commit_attempted=False;unknown=False;app_unknown=False;sql_terminal=True;claimed=False;failure=None;phase='claim'
def app_command(stage,args):
 global app_unknown
 with (P/(stage+'-private.log')).open('x') as f:
  child=None
  try:
   child=subprocess.Popen(args,cwd=R,stdout=f,stderr=f,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
   save(stage+'-process.json',{'pid':child.pid,'startedAt':now(),'command':args});print(json.dumps({'phase':stage,'pid':child.pid}),flush=True)
   rc=child.wait(timeout=90)
   save(stage+'-terminal.json',{'exitCode':rc,'finishedAt':now(),'logSha256':sha(P/(stage+'-private.log'))});require(rc==0,'Registered application operation failed')
  except BaseException:
   # Never discard a spawned app command because recording its PID failed.
   if child is not None:
    try:child.wait(timeout=90)
    except BaseException:app_unknown=True
    else:
     # Original child physically ended, but its result/metadata was not fully proven.
     app_unknown=True
   raise
def readsql(label,name):
 global sql_terminal,unknown
 sql_terminal=False
 try:
  p=subprocess.run(DOCKER+['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=(Q/(name+'.sql')).read_text(),capture_output=True,text=True,timeout=60)
  private(label+'-stdout-private.json',p.stdout);private(label+'-stderr-private.txt',p.stderr);require(p.returncode==0,'Fresh read did not complete');sql_terminal=True;return json.loads(p.stdout)
 except BaseException:
  unknown=True
  raise

def no_clients():
 global sql_terminal,unknown
 sql_terminal=False
 try:
  q="BEGIN READ ONLY; SELECT count(*) FROM pg_stat_activity WHERE datname='jdy_erp' AND backend_type='client backend' AND pid<>pg_backend_pid(); COMMIT;";out=cmd(DOCKER+['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',q]);sql_terminal=True;require(out=='0','Other database client remains');return True
 except BaseException:
  unknown=True
  raise
def sql(name,wrong=False):
 global commit_attempted,unknown,sql_terminal,committed,commit_receipt_verified
 require(sha(Q/(name+'.sql'))==plan['sql'][name]['sha256'],'Pinned SQL changed');sql_terminal=False;commit_attempted=commit_attempted or name=='commit';save(name+'-intent.json',{'attemptedAt':now(),'sqlSha256':plan['sql'][name]['sha256'],'commitAttempted':name=='commit','remoteTerminal':False})
 try:
  p=subprocess.run(DOCKER+['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=(Q/(name+'.sql')).read_text(),capture_output=True,text=True,timeout=60)
  sql_terminal=True;private(name+'-stdout-private.txt',p.stdout);private(name+'-stderr-private.txt',p.stderr)
  exact=False
  if wrong:
   primary=next((x.strip() for x in p.stderr.splitlines() if x.strip()),'');exact=bool(re.fullmatch(r'psql:<stdin>:\d+: ERROR:  A112_R12_EXACT_CAS_REFUSAL',primary));valid=p.returncode in [1,3] and exact
  else:
   valid=p.returncode==0
   if name=='commit' and valid:committed=True
  save(name+'-terminal-safe.json',{'finishedAt':now(),'exitCode':p.returncode,'remoteTerminal':True,'expectedExactCASRefusal':exact,'commitTransportTerminalReceived':name=='commit' and committed,'stdoutSha256':sha(P/(name+'-stdout-private.txt')),'stderrSha256':sha(P/(name+'-stderr-private.txt'))})
  require(valid,'Transaction terminal did not match reviewed outcome');no_clients()
  if not wrong:require(json.loads(p.stdout)=={'transactionCompleted':True,'reservationReleased':8,'ownedRowsDeleted':54,'protectedTables':105,'terminal':'COMMIT' if name=='commit' else 'ROLLBACK'},'Exact transaction receipt missing')
  if name=='commit':commit_receipt_verified=True
 except BaseException:
  unknown=True
  raise
try:
 claim.acquire();claimed=True;phase='down';app_command('down',['bash','scripts/dev-down.sh','--isolated']);down=True;require(not apps.exists(),'Registered app state remains')
 for pid in oldpids:
  try:os.kill(pid,0)
  except ProcessLookupError:pass
  else:raise RuntimeError('Recorded registered app process remains')
 for port in [8080,5173]:
  p=subprocess.run(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN'],capture_output=True,text=True);require(p.returncode==1 and not p.stdout,'App listener remains')
 session_code="process.env.JDY_POSTGRES_CONTAINER='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';process.env.JDY_DATABASE_USER='jdy';process.env.JDY_POSTGRES_USER='jdy';process.env.JDY_POSTGRES_DATABASE='jdy_erp';process.env.JDY_REDIS_CONTAINER='27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189';process.env.JDY_REDIS_DB='0';process.env.DOCKER_HOST='unix://'+process.env.HOME+'/.docker/run/docker.sock';delete process.env.DOCKER_CONTEXT;const {readFileSync}=await import('node:fs');const raw=JSON.parse(readFileSync('/tmp/a220-r12-incident-private-03/snapshot-private.json','utf8'));const actor=raw.allRows.sys_user.find(x=>x.id===raw.creatorId);const {captureUserSessionInvariant}=await import('./scripts/helpers/regression-auth.mjs');const s=captureUserSessionInvariant(actor.username);const zero=s.database.scopeCount===0&&s.database.activeSessionTokenDigest===null&&s.database.activeSessionStartedAtDigest===null&&!s.redis.primarySessions.length&&!s.redis.relatedKeys.length&&!s.redis.expirationMembers.length;if(!zero)throw new Error('old child actor sessions remain');process.stdout.write(JSON.stringify({zeroSessions:true,scopeCount:0,redisPrimary:0,redisRelated:0,redisExpirationMembers:0}));"
 sessions=json.loads(cmd(['node','--input-type=module','-e',session_code]));require(sessions['zeroSessions'],'Closed incident creator session proof');save('incident-creator-session-closure-safe.json',sessions)
 no_clients();require(sha(runtime)==runtime_sha,'Runtime state changed');docker_unchanged();fresh=readsql('fresh-after-down','fresh');require(fresh==expected,'Complete graph/context/105 table protection changed after stop');save('quiescence-safe.json',{'ok':True,'checkedAt':now(),'recordedPidsAbsent':sorted(oldpids),'portsAbsent':[8080,5173],'otherDbClients':0,'freshGraphContextMetadataAnd105TableBaselineMatch':True,'canonicalClaimExclusive':True,**docker_unchanged()})
 phase='wrong-CAS';sql('wrong',True);require(readsql('fresh-after-wrong','fresh')==expected,'Wrong CAS changed original state');phase='rollback';sql('rollback');require(readsql('fresh-after-rollback','fresh')==expected,'ROLLBACK did not restore complete original state');phase='commit';sql('commit')
 after=readsql('fresh-after-commit','after');require(after['context']==expected['context'] and after['metadata']==expected['metadata'] and after['protected']==expected['protected'],'Original context/metadata/105 protected tables changed');require(all(not x for x in after['owned'].values()),'Exact owned residue remains')
 beforebal=expected['balance'];afterbal=after['balance'];expectedbal={**beforebal,'qty_reserved':float(Decimal(str(beforebal['qty_reserved']))-8),'qty_available':float(Decimal(str(beforebal['qty_available']))+8),'version':beforebal['version']+1};expectedbal.pop('updated_at');require({k:v for k,v in afterbal.items() if k!='updated_at'}==expectedbal and afterbal['updated_at']!=beforebal['updated_at'],'Exact after balance differs');no_clients()
 require(sha(runtime)==runtime_sha and all(sha(R/n)==v for n,v in pins.items()),'Proven recovery runtime/source drift');docker_unchanged();require(commit_receipt_verified,'Complete commit receipt required');recovery_verified=True
 save('recovery-safe.json',{'ok':True,'recoveredAt':now(),'incidentRunId':plan['incidentRunId'],'negativeCASRefusedWithoutChanges':True,'correctDryRunRolledBackWithoutChanges':True,'exactOneCommittedTransaction':True,'exactOwnedGraphAbsent':True,'deletedRows':54,'protectedTableCount':105,'allOtherOriginalRowsAndNumberingSequencesUnchanged':True,'specificBalanceCompensation':plan['balanceDelta'],'balanceUpdatedAtMatchesCommitTransactionInsideCAS':True,'oldMetadataRestorationClaimed':False,'otherDatabaseClients':0,'privateAfterReceiptSha256':sha(P/'fresh-after-commit-stdout-private.json')})
except BaseException as e:
 if commit_attempted and not recovery_verified:unknown=True
 if phase in ['wrong-CAS','rollback']:unknown=True
 failure=e;save('failure-safe.json',{'ok':False,'phase':phase,'failureType':type(e).__name__,'commitAttempted':commit_attempted,'commitTransportTerminalReceived':committed,'outcomeUnknown':unknown,'appOperationUnknown':app_unknown,'remotePsqlTerminalConfirmed':sql_terminal,'privateEvidencePreserved':True})
finally:
 if down and not unknown and not app_unknown and sql_terminal and (not commit_attempted or recovery_verified):
  try:
   phase='pre-up-proof';require(sha(runtime)==runtime_sha and all(sha(R/n)==v for n,v in pins.items()),'Every recovery exit requires current runtime and source before start');docker_unchanged();no_clients();phase='up';app_command('up',['bash','scripts/dev-up.sh','--isolated']);up=True
   # Prove the restored app, source and original resource state before releasing
   # the exclusive recovery claim. A failed health/read is never a safe handoff.
   require(sha(runtime)==runtime_sha,'Isolated runtime state changed');require(all(sha(R/n)==v for n,v in pins.items()),'Tested source changed during recovery');save('runtime-after-safe.json',{'ok':True,'checkedAt':now(),'listeners':listeners(),'http':health(),'fingerprint':fp,'isolatedRuntimeStateSha256':runtime_sha,'newApplicationStateSha256':sha(apps),'sourcePinsUnchanged':True,'canonicalClaimStillHeldDuringProof':True,**docker_unchanged()});runtime_verified=True
  except BaseException as e:
   failure=failure or e
   if phase=='pre-up-proof':unknown=True
 if claimed:
  if unknown or app_unknown or not sql_terminal or (down and not runtime_verified):claim.keep=True
  else:
   try:claim.release();claimed=False
   except BaseException as e:failure=failure or e
if not claimed:
 try:require(not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'Recovery claim remains');save('canonical-release-safe.json',{'ok':True,'releasedAfterRuntimeAndSourceProof':runtime_verified,'canonicalLockAbsent':True})
 except BaseException as e:failure=failure or e
summary={'taskId':'A220-R12','ok':failure is None and committed and commit_receipt_verified and recovery_verified and runtime_verified and up and not claimed,'startedAt':read(D/'intent.json')['startedAt'],'finishedAt':now(),'elapsedSeconds':time.monotonic()-start,'commitAttempted':commit_attempted,'commitTransportTerminalReceived':committed,'commitReceiptVerified':commit_receipt_verified,'completeRecoveryVerified':recovery_verified,'outcomeUnknown':unknown,'appOperationUnknown':app_unknown,'remotePsqlTerminalConfirmed':sql_terminal,'applicationsRestored':up,'runtimeVerified':runtime_verified,'canonicalClaimRetained':claimed,'standardFullRunsUsed':2,'originalFullFailurePreserved':True};save('result.json',summary);print(json.dumps(summary),flush=True);raise SystemExit(0 if summary['ok'] else 1)

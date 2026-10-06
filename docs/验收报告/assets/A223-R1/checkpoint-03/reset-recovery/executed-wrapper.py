from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile,time,urllib.request
R=Path('/Users/linzhenyue/Projects/JDY 推理补完'); D=R/'verification/a223-r1/reset-recovery-01'; P=Path('/tmp/a223-r1-reset-recovery-execution-private-01')
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def cmd(args,timeout=60):return subprocess.check_output(args,cwd=R,text=True,stderr=subprocess.PIPE,timeout=timeout).strip()
def save(name,v):
 with (D/name).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def private(name,text):
 with (P/name).open('x') as f:f.write(text)
 assert ((P/name).stat().st_mode&0o777)==0o600
os.umask(0o077)
assert not D.exists() and not P.exists(); assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
bp=Path('/tmp/a220-report-test-runtime-state.json');assert sha(bp)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf';baseline=json.loads(bp.read_text())
planp=Path('/tmp/a223-r1-reset-recovery-concrete-plan-safe.json');plan=json.loads(planp.read_text()); Q=Path(plan['privateDir'])
assert plan['target']['id']=='0ad3a91a-69aa-46f6-bddd-3288ae4b1d9b';assert plan['target']['counts']==dict(users=1,userRoleAssociations=1,grants=1,logs=1,scopes=0)
assert not plan['safeToExecute'] and not plan['deletionExecuted']
review=Path('/tmp/a223-r1-reset-recovery-concrete-review.md');assert review.is_file()
assert 'A223_R1_RESET_RECOVERY_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS' in review.read_text()
bindingp=Path('/tmp/a223-r1-reset-recovery-plan-binding-safe.json');binding=json.loads(bindingp.read_text())
assert binding['metadataValidated'] and binding['snapshotContentIdentical'] and binding['concretePlanSha256']==sha(planp) and binding['helperSha256']==plan['sourceHelperSha256']
for name,pin in plan['sql'].items():assert sha(Q/(name+'.sql'))==pin['sha256'] and (Q/(name+'.sql')).stat().st_size==pin['bytes']
snapshot=json.loads((Q/'snapshot.json').read_text()); expected=snapshot['current']
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+os.environ['HOME']+'/.docker/run/docker.sock'];cid='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805'
def docker_unchanged():
 assert cmd(DOCKER+['info','--format','{{.ID}}'])==baseline['daemonId']
 assert sorted(cmd(DOCKER+['ps','-aq','--no-trunc']).splitlines())==sorted(x['id'] for x in baseline['baseline'])
 obs=json.loads(cmd(DOCKER+['inspect']+[x['id'] for x in baseline['baseline']]))
 assert [dict(id=x['Id'],name=x['Name'],status=x['State']['Status'],startedAt=x['State']['StartedAt'],image=x['Image'],mounts=x['Mounts']) for x in obs]==baseline['baseline']
 assert {x['Name']:x for x in json.loads(cmd(DOCKER+['volume','inspect']+list(baseline['volumes'])))}==baseline['volumes']
 return {'originalContainers':len(obs),'originalVolumes':len(baseline['volumes']),'daemonContainersMountsVolumesUnchanged':True}
def processes():
 out=[]
 for port,folder in [(8080,'backend'),(5173,'frontend')]:
  ids=cmd(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split();assert len(ids)==1;pid=ids[0]
  paths=[l[1:] for l in cmd(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if l.startswith('n')];assert paths==[str(R/folder)]
  out.append({'role':folder,'port':port,'pid':int(pid),'cwd':paths[0],'startedAt':cmd(['ps','-p',pid,'-o','lstart='])})
 return out
fp='1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505'
def health():
 h=[]
 for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
  with urllib.request.urlopen(url,timeout=5) as response:
   raw=response.read();assert response.status==200
   if '/api/system/health' in url:
    body=json.loads(raw);assert body['status']=='UP' and body['service']=='jdy-erp' and body['devBuildFingerprint']==fp and body['testInventoryAdjustmentApi'] is True
   h.append({'url':url,'status':200})
 return h
apps=R/'verification/a207/application-state.json';runtime=R/'verification/a207/isolated-runtime-state.json';runtime_sha=sha(runtime);app_before=sha(apps)
assert runtime_sha=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'
app=json.loads(apps.read_text());assert app['phase']=='active' and app['workspace']==str(R)
old_pids=processes();assert {x['role']:x['pid'] for x in old_pids}=={'backend': 63349, 'frontend': 63655}
assert {k:v['identity']['pid'] for k,v in app['applications'].items()}=={'backend': 63191, 'frontend': 63623}
pins={name:sha(R/name) for name in ['scripts/a58-user-management-regression.mjs','scripts/helpers/a58-owned-user-fixture.mjs','scripts/a58-owned-user-fixture-contract.mjs','docs/12-当前批次验收清单.md','scripts/dev-down.sh','scripts/dev-up.sh','scripts/isolated-app-process.py','scripts/helpers/regression-auth.mjs','config/regression-manifest.json','config/effective-feature-scope.json']}
assert pins['scripts/helpers/a58-owned-user-fixture.mjs']==plan['sourceHelperSha256']
D.mkdir(parents=True,mode=0o700);P.mkdir(mode=0o700)
save('intent.json',{'taskId':'A223-R1','kind':'Exact reset-failed A58 owned test identity recovery','startedAt':now(),'baseHead':cmd(['git','rev-parse','HEAD']),'wrapperSha256':sha(Path(__file__)),'planSha256':sha(planp),'reviewSha256':sha(review),'bindingSha256':sha(bindingp),'oldApplicationStateSha256':app_before,'isolatedRuntimeStateSha256':runtime_sha,'sourcePins':pins,'target':plan['target'],'commands':[['bash','scripts/dev-down.sh','--isolated'],['controlled-psql-stdin','wrong','rollback','commit'],['bash','scripts/dev-up.sh','--isolated']],'boundary':'Exact durable CREATE/LOGIN/logout and complete intended committed-reset graph test identity only; missing reset complete HTTP receipt remains. No shared role or original business data deletion; no extra full or push.'})
(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());save('before-safe.json',{'ok':True,'checkedAt':now(),'listeners':old_pids,'http':health(),**docker_unchanged()})
start=time.monotonic();down=False;up=False;committed=False;phase='down';failure=None;outcome_unknown=False;mutation_attempted=False;commit_attempted=False;sql_remote_terminal=True

def app_command(stage,args):
 log=P/(stage+'-private.log')
 with log.open('x') as f:
  child=subprocess.Popen(args,cwd=R,stdout=f,stderr=f,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  save(stage+'-process.json',{'pid':child.pid,'startedAt':now(),'command':args});print(json.dumps({'phase':stage,'pid':child.pid}),flush=True)
  rc=child.wait(timeout=90)
 save(stage+'-terminal.json',{'exitCode':rc,'finishedAt':now(),'logSha256':sha(log)});assert rc==0

def sql(name,expect_failure=False):
 global outcome_unknown,mutation_attempted,commit_attempted,sql_remote_terminal,committed
 mutation_attempted=True;commit_attempted=commit_attempted or name=='commit';sql_remote_terminal=False
 save(name+'-attempt-safe.json',{'attemptedAt':now(),'mutatingPsqlAttempted':True,'commitAttempted':name=='commit','transport':'stdin','outcome':'pending-terminal'})
 payload=(Q/(name+'.sql')).read_text();assert sha(Q/(name+'.sql'))==plan['sql'][name]['sha256']
 try:
  proc=subprocess.run(DOCKER+['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=payload,capture_output=True,text=True,timeout=60)
 except BaseException:
  outcome_unknown=True
  save(name+'-outcome-unknown-safe.json',{'outcomeUnknown':True,'remotePsqlTerminalConfirmed':False,'commitAttempted':name=='commit','action':'Retain stopped apps/private evidence; do not retry COMMIT or auto-start applications.'})
  raise
 sql_remote_terminal=True
 if name=='commit' and proc.returncode==0:committed=True
 private(name+'-stdout.txt',proc.stdout);private(name+'-stderr.txt',proc.stderr)
 safe={'exitCode':proc.returncode,'executedAt':now(),'sqlSha256':sha(Q/(name+'.sql')),'stdoutSha256':sha(P/(name+'-stdout.txt')),'stderrSha256':sha(P/(name+'-stderr.txt'))}
 if expect_failure:
  primary=next((line.strip() for line in proc.stderr.splitlines() if line.strip()),'')
  import re
  exact=bool(re.fullmatch(r'psql:<stdin>:\d+: ERROR:  A58_R13_EXPECTED_OWNERSHIP_REFUSAL',primary))
  safe['expectedExactOwnershipRefusal']=exact;save(name+'-terminal-safe.json',safe)
  if not(proc.returncode in [1,3] and exact):outcome_unknown=True
  assert proc.returncode in [1,3] and exact
 else:
  save(name+'-terminal-safe.json',safe)
  if proc.returncode!=0:outcome_unknown=True
  assert proc.returncode==0
 return proc.stdout.strip()

def readonly(label,name):
 payload=(Q/(name+'.sql')).read_text()
 proc=subprocess.run(DOCKER+['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=payload,capture_output=True,text=True,timeout=60)
 private(label+'-stdout.json',proc.stdout);private(label+'-stderr.txt',proc.stderr);assert proc.returncode==0
 return json.loads(proc.stdout)

try:
 app_command('down',['bash','scripts/dev-down.sh','--isolated']);down=True
 assert not apps.exists();terminated=[]
 for pid in sorted(set([x['pid'] for x in old_pids]+[v['identity']['pid'] for v in app['applications'].values()])):
  try:os.kill(pid,0)
  except ProcessLookupError:terminated.append(pid)
  else:raise AssertionError('Recorded old app PID remains; no recovery')
 for port in [8080,5173]:
  p=subprocess.run(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN'],capture_output=True,text=True);assert p.returncode==1 and not p.stdout
 assert sha(runtime)==runtime_sha;docker_unchanged()
 fresh=readonly('fresh-after-down','fresh');assert fresh==expected
 session_script="process.env.JDY_POSTGRES_CONTAINER='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';process.env.JDY_DATABASE_USER='jdy';process.env.JDY_POSTGRES_USER='jdy';process.env.JDY_POSTGRES_DATABASE='jdy_erp';process.env.JDY_REDIS_CONTAINER='27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189';process.env.JDY_REDIS_DB='0';process.env.DOCKER_HOST='unix://'+process.env.HOME+'/.docker/run/docker.sock';delete process.env.DOCKER_CONTEXT;const {captureUserSessionInvariant}=await import('./scripts/helpers/regression-auth.mjs'); const s=captureUserSessionInvariant('a58_fbdc9b03b50e4b069ea414ff6f108c22'); const zero=s.database.scopeCount===0 && s.database.activeSessionTokenDigest===null && s.database.activeSessionStartedAtDigest===null && !s.redis.primarySessions.length&&!s.redis.relatedKeys.length&&!s.redis.expirationMembers.length; if(!zero)throw new Error('active sessions retained');process.stdout.write(JSON.stringify({zeroSessions:zero,scopeCount:s.database.scopeCount,dbActiveSession:false,redisPrimary:s.redis.primarySessions.length,redisRelated:s.redis.relatedKeys.length,redisExpirationMembers:s.redis.expirationMembers.length}));"
 sessions=json.loads(cmd(['node','--input-type=module','-e',session_script]));assert sessions['zeroSessions']
 protected_before=readonly('protected-before','protected');assert len(protected_before)==105
 save('quiescence-safe.json',{'ok':True,'checkedAt':now(),'oldExactPidsAbsent':terminated,'portsAbsent':[8080,5173],'freshCompleteGraphMatches':True,'freshPrivateSnapshotSha256':sha(P/'fresh-after-down-stdout.json'),'referenceTables':105,'externalReferenceRows':0,'sessions':sessions,'protectedTableCount':105,'protectedRowsSha256':sha(P/'protected-before-stdout.json'),**docker_unchanged()})
 phase='wrong-row';sql('wrong',True);assert readonly('fresh-after-wrong','fresh')==expected;assert readonly('protected-after-wrong','protected')==protected_before
 phase='rollback';sql('rollback');assert readonly('fresh-after-rollback','fresh')==expected;assert readonly('protected-after-rollback','protected')==protected_before
 phase='commit';sql('commit');committed=True
 after=readonly('exact-graph-after','after');assert all(not after[k] for k in ['users','roles','grants','logs','scopes']);assert all(not v for v in after['references'].values())
 assert readonly('protected-after-commit','protected')==protected_before
 save('recovery-safe.json',{'ok':True,'recoveredAt':now(),'exactTarget':plan['target'],'negativeCASRefusedWithoutChanges':True,'correctDryRunRolledBackWithoutChanges':True,'exactOneCommittedTransaction':True,'identityGraphAbsent':True,'externalReferenceRows':0,'referenceTables':105,'protectedOriginalRowsUnchanged':True,'protectedRowsSha256':sha(P/'protected-before-stdout.json'),'afterPrivateSnapshotSha256':sha(P/'exact-graph-after-stdout.json'),'privateDirectory':str(P)})
except BaseException as e:
 failure=e;save('failure-safe.json',{'ok':False,'phase':phase,'failureType':type(e).__name__,'privateEvidencePreserved':True,'commitConfirmed':committed,'commitAttempted':commit_attempted,'outcomeUnknown':outcome_unknown,'remotePsqlTerminalConfirmed':sql_remote_terminal,'message':'Controlled recovery precondition/action failed; private raw not published.'})
finally:
 if down and not outcome_unknown and sql_remote_terminal:
  try:app_command('up',['bash','scripts/dev-up.sh','--isolated']);up=True
  except BaseException as e:
   failure=failure or e
   if not (D/'up-failure-safe.json').exists():save('up-failure-safe.json',{'ok':False,'failureType':type(e).__name__,'message':'Recorded app start failed; no automatic retry.'})

if up:
 assert sha(runtime)==runtime_sha;assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
 for name,pin in pins.items():assert sha(R/name)==pin
 save('runtime-after-safe.json',{'ok':True,'checkedAt':now(),'listeners':processes(),'http':health(),'fingerprint':fp,'isolatedRuntimeStateSha256':runtime_sha,'newApplicationStateSha256':sha(apps),'sourcePinsUnchanged':True,'canonicalLockAbsent':True,**docker_unchanged()})
summary={'taskId':'A223-R1','ok':failure is None and committed and up,'startedAt':json.loads((D/'intent.json').read_text())['startedAt'],'finishedAt':now(),'elapsedSeconds':time.monotonic()-start,'commitConfirmed':committed,'commitAttempted':commit_attempted,'outcomeUnknown':outcome_unknown,'remotePsqlTerminalConfirmed':sql_remote_terminal,'runtimeRestored':up,'oldAppProcessesTerminated':down,'boundary':'Only the exact proven current failed A58 three identity rows and exact ordinary LOGIN log were recovered; original actual failure and intermediate closure refusal retained. No production changes, push or new full.'}
save('result-safe.json',summary);print(json.dumps(summary),flush=True)
raise SystemExit(0 if summary['ok'] else 1)

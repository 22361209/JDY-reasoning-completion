from pathlib import Path
import datetime,hashlib,json,os,subprocess,sys,tempfile,traceback,urllib.request
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
assert len(sys.argv)==4
BATCH_ID,EXPECTED_PLAN_SHA,EXPECTED_READINESS_SHA=sys.argv[1:]
assert BATCH_ID=="full"
READINESS_PATH=ROOT/"verification/a220/final-full-readiness.json"
PLAN_PATH=ROOT/'verification/a220/resume-area-plan-10.json'
PLAN=json.loads(PLAN_PATH.read_text())
BATCH={'id':'full','tier':'full','scripts':[p['path'] for p in PLAN['currentScriptPins']],'count':172,'argv':['node','scripts/run-regression-tier.mjs','full']}
OUT=ROOT/'verification/a220/final-full-01'
PRIVATE=Path('/tmp/a220-final-full-private-01')
COMMAND=BATCH['argv']
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+os.environ['HOME']+'/.docker/run/docker.sock']
sha=lambda b:hashlib.sha256(b).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def cmd(args):return subprocess.check_output(args,cwd=ROOT,text=True,stderr=subprocess.PIPE,timeout=60).strip()
def save(name,v):
 with (OUT/name).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def current_pins():
 names=subprocess.check_output(['git','ls-files','-z','--','scripts','config','backend/src','frontend/src','backend/pom.xml','frontend/package.json','frontend/package-lock.json','package.json','package-lock.json','docs/12-当前批次验收清单.md'],cwd=ROOT).decode().split('\0')
 return {p:sha((ROOT/p).read_bytes()) for p in names if p}
def runtime():
 raw=Path('/tmp/a220-report-test-runtime-state.json').read_bytes();assert sha(raw)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf';b=json.loads(raw)
 transition=PLAN['applicationRuntimeTransition'];assert sha((ROOT/transition['afterPath']).read_bytes())==transition['afterSha256']
 assert cmd(DOCKER+['info','--format','{{.ID}}'])==b['daemonId']
 assert sorted(cmd(DOCKER+['ps','-aq','--no-trunc']).splitlines())==sorted(x['id'] for x in b['baseline'])
 containers=json.loads(cmd(DOCKER+['inspect']+[x['id'] for x in b['baseline']]))
 actual=[dict(id=x['Id'],name=x['Name'],status=x['State']['Status'],startedAt=x['State']['StartedAt'],image=x['Image'],mounts=x['Mounts']) for x in containers]
 assert actual==b['baseline']
 assert {x['Name']:x for x in json.loads(cmd(DOCKER+['volume','inspect']+list(b['volumes'])))}==b['volumes']
 http=[]
 for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
  with urllib.request.urlopen(url,timeout=5) as r:
   data=r.read();assert r.status==200
   if '/api/system/health' in url:
    h=json.loads(data);assert h['status']=='UP' and h['service']=='jdy-erp' and h['devBuildFingerprint']==transition['fingerprint']
   http.append({'url':url,'status':r.status})
 for entry in transition['listeners']:
  port,pid,folder=entry['port'],str(entry['pid']),entry['role']
  assert cmd(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split()==[pid]
  assert [l[1:] for l in cmd(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if l.startswith('n')]==[str(ROOT/folder)]
 return {'ok':True,'originalContainersUnchanged':len(actual),'originalVolumesUnchanged':len(b['volumes']),'registeredApplicationListenersUnchanged':True,'registeredApplicationFingerprintVerified':True,'runtimeTransitionSha256':transition['afterSha256'],'http':http,'checkedAt':now()}

def latest_snapshot(name):
 if not LATEST.exists():return {'exists':False}
 raw=LATEST.read_bytes();(PRIVATE/name).write_bytes(raw)
 try:j=json.loads(raw);rid=j.get('runId')
 except Exception:rid=None
 return {'exists':True,'sha256':sha(raw),'bytes':len(raw),'runId':rid}
def verify_inputs():
 assert cmd(['git','rev-parse','HEAD'])==PLAN['headAtResume']
 assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=ROOT)
 assert sha(PLAN_PATH.read_bytes())==EXPECTED_PLAN_SHA
 assert sha(READINESS_PATH.read_bytes())==EXPECTED_READINESS_SHA
 assert sha((ROOT/'docs/12-当前批次验收清单.md').read_bytes())==PLAN['currentTaskSHA']
 assert sha((ROOT/'config/regression-manifest.json').read_bytes())==PLAN['manifestSHA']
 for key in ['currentScriptPins','sharedSourcePins','evidencePins']:
  for p in PLAN[key]:assert sha((ROOT/p['path']).read_bytes())==p['sha256'],p['path']
 expected={p['path']:p['sha256'] for k in ['currentScriptPins','sharedSourcePins'] for p in PLAN[k]}
 expected['docs/12-当前批次验收清单.md']=PLAN['currentTaskSHA']
 assert current_pins()==expected
 return True
os.umask(0o077);stage='startup';started=False
try:
 assert PLAN['taskId']=='A220' and PLAN['state']=='READY_DEFAULT_FAIL_FAST'
 assert (PLAN['necessaryUnique'],PLAN['creditedNecessaryUnique'],PLAN['remainingUnique'])==(97,95,2)
 assert COMMAND==['node','scripts/run-regression-tier.mjs','full']
 assert BATCH['tier']=='full' and '--only' not in COMMAND and '--continue-on-failure' not in COMMAND
 assert BATCH['count']==len(BATCH['scripts'])==172 and BATCH['scripts']==json.loads((ROOT/'config/regression-manifest.json').read_text())['full']
 # Exact suffix contract from pinned scripts/helpers/regression-script-selection.mjs; no Node subprocess before checks.
 suffix=''
 LATEST=ROOT/f"verification/regression-tier-{BATCH['tier'].replace(':','-')}{suffix}-latest.json"
 assert not os.environ.get('NODE_OPTIONS') and not os.environ.get('NODE_PATH')
 assert not OUT.exists() and not PRIVATE.exists()
 assert verify_inputs()
 task=(ROOT/'docs/12-当前批次验收清单.md').read_bytes();assert b'\ntaskId: A220\n' in task
 lock=Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock';assert not lock.exists()
 readiness=json.loads(READINESS_PATH.read_text())
 assert readiness['ok'] and readiness['taskId']=='A220' and readiness['planSha256']==EXPECTED_PLAN_SHA and readiness['baseHead']==PLAN['headAtResume']
 assert readiness['fullGateRunsUsed']==0 and readiness['necessaryUnique']==97 and readiness['directEvidenceReviewed'] is True
 assert [b['id'] for b in readiness['batches']]==[b['id'] for b in PLAN['batches']]
 credited=set(PLAN['creditedScripts']);assert len(credited)==95
 for batch,evidence in zip(PLAN['batches'],readiness['batches']):
  folder=ROOT/f"verification/a220/remaining-v10-batch-{batch['id']}"
  closure=json.loads((folder/'closure-review.json').read_text());parent=json.loads((folder/'parent-result.json').read_text())
  assert sha((folder/'closure-review.json').read_bytes())==evidence['closureSha256'] and sha((folder/'parent-result.json').read_bytes())==evidence['parentSha256']
  assert closure['runId']==parent['runId']==evidence['runId'] and closure['planSha256']==EXPECTED_PLAN_SHA and closure['baseHead']==PLAN['headAtResume']
  assert closure['parentResultSHA']==evidence['parentSha256']
  assert closure['allPassed'] and closure['safeToContinue'] and all(closure['closureChecks'].values()) and closure['wrapperExitCode']==0 and closure['canonicalLockAbsent'] and closure['parentPIDAbsent']
  assert closure['passed']==batch['scripts'] and not closure['failed'] and not closure['unexecuted']
  assert parent['ok'] and parent['badCount']==parent['scriptBadCount']==parent['skipped']==0 and parent['total']==parent['expectedTotal']==batch['count']
  assert [e['script'] for e in parent['results']]==batch['scripts'] and all(e['ok'] and e['status']==0 for e in parent['results'])
  assert not credited&set(batch['scripts']);credited.update(batch['scripts'])
  assert sha((ROOT/evidence['reviewPath']).read_bytes())==evidence['reviewSha256']
 assert credited==set(PLAN['necessaryScripts']) and len(credited)==97
 for pin in readiness['directEvidencePins']:assert sha((ROOT/pin['path']).read_bytes())==pin['sha256']
 PRIVATE.mkdir(mode=0o700);OUT.mkdir(mode=0o700)
 stage='preflight-runtime';save('runtime-before-safe.json',runtime())
 before=latest_snapshot('latest-before-private.json')
 intent={'taskId':'A220','batchId':BATCH_ID,'baseHead':PLAN['headAtResume'],'planSha256':EXPECTED_PLAN_SHA,'command':COMMAND,'count':BATCH['count'],'scripts':BATCH['scripts'],'startedAt':now(),'wrapperSha':sha(Path(__file__).read_bytes()),'latestBefore':before,'latestPath':str(LATEST.relative_to(ROOT)),'privateEvidenceDirectory':str(PRIVATE),'noAutomaticRetryOrRecovery':True}
 intent.update(fullAttempt=1,fullGateRunsAllowed=1,fullGateRunsUsedBefore=0,readinessPath=str(READINESS_PATH.relative_to(ROOT)),readinessSha256=EXPECTED_READINESS_SHA,necessaryUnique=97,selectionMode='tier',quotaConsumedWhenChildStarts=True)
 save('intent.json',intent);(OUT/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());(OUT/'frozen-task.md').write_bytes(task);(OUT/'frozen-plan.json').write_bytes(PLAN_PATH.read_bytes())
 stage='running';t0=datetime.datetime.now(datetime.timezone.utc)
 with (PRIVATE/'stdout-private.log').open('x') as outlog,(PRIVATE/'stderr-private.log').open('x') as errlog:
  child=subprocess.Popen(COMMAND,cwd=ROOT,stdout=outlog,stderr=errlog);started=True;metadata_error=None
  try:
   save('process.json',{'pid':child.pid,'startedAt':now(),'fullGateRunsUsed':1})
   identity=cmd(['/bin/ps','-p',str(child.pid),'-o','lstart=','-o','command='])
   save('process-identity.json',{'pid':child.pid,'processFingerprint':sha(identity.encode())})
  except Exception:metadata_error=traceback.format_exc()
  print(json.dumps({'taskId':'A220','batchId':BATCH_ID,'stage':'running','parentPid':child.pid}),flush=True)
  code=child.wait()
 end=now();stage='capture-terminal'
 terminal={**intent,'parentPid':child.pid,'exitCode':code,'endedAt':end,'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds(),'processMetadataComplete':metadata_error is None}
 save('terminal.json',terminal)
 if metadata_error:(PRIVATE/'process-metadata-error-private.txt').write_text(metadata_error)
 latest=latest_snapshot('latest-after-private.json')
 events=[];bad=0
 for line in (PRIVATE/'stderr-private.log').read_text(errors='replace').splitlines():
  try:e=json.loads(line)
  except Exception:continue
  if isinstance(e,dict) and e.get('event')=='regression-child-result-observed':
   valid=e.get('diagnosticOnly') is True and e.get('acceptance')=='pending-closure' and e.get('tier')==BATCH['tier'] and e.get('script') in BATCH['scripts'] and isinstance(e.get('runId'),str) and len(e['runId'])==32
   if not valid:bad+=1;continue
   assert set(e)=={'event','diagnosticOnly','acceptance','runId','tier','script','childStatus','secretReportComplete','outputPolicy','outputReason','stdoutTail','stderrTail'}
   assert isinstance(e['stdoutTail'],str) and isinstance(e['stderrTail'],str) and len(e['stdoutTail'])<=4000 and len(e['stderrTail'])<=4000
   if e['outputPolicy']=='withheld':assert not e['stdoutTail'] and not e['stderrTail']
   else:assert e['outputPolicy']=='redacted-tail' and e['secretReportComplete'] is True
   events.append(e)
 (PRIVATE/'diagnostics-private.json').write_text(json.dumps(events,indent=2)+'\n')
 pins_ok=verify_inputs()
 completion={**terminal,'inputPinsUnchanged':pins_ok,'canonicalPresent':lock.exists(),'latestAfter':latest,'diagnosticEvents':len(events),'invalidEvents':bad,'logHashes':{x:sha((PRIVATE/x).read_bytes()) for x in ['stdout-private.log','stderr-private.log']}}
 save('runner-completion.json',completion)
 print(json.dumps({k:completion[k] for k in ['taskId','batchId','exitCode','elapsedSeconds','inputPinsUnchanged','canonicalPresent','diagnosticEvents','invalidEvents']},ensure_ascii=False),flush=True)
 stage='postflight-runtime';save('runtime-after-safe.json',runtime())
 sys.exit(code if code else 0 if pins_ok else 1)
except Exception:
 if PRIVATE.is_dir():(PRIVATE/'wrapper-failure-private.txt').write_text(traceback.format_exc())
 if OUT.is_dir():save('wrapper-failure-safe.json',{'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True,'checkedAt':now()})
 print(json.dumps({'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True}),flush=True);sys.exit(1)

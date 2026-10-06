from pathlib import Path
import datetime,hashlib,json,os,subprocess,sys,tempfile,traceback,urllib.request
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
OUT=Path('/tmp/a220-r11-actual-01')
LATEST=ROOT/'verification/regression-tier-area-security-only-a200-material-return-regression-latest.json'
COMMAND=['node','scripts/run-regression-tier.mjs','area:security','--only','scripts/a200-material-return-regression.mjs']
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
    h=json.loads(data);assert h['status']=='UP' and h['service']=='jdy-erp' and h['devBuildFingerprint']=='2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726'
   http.append({'url':url,'status':r.status})
 for port,pid,folder in [(8080,'8707','backend'),(5173,'9005','frontend')]:
  assert cmd(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split()==[pid]
  assert [l[1:] for l in cmd(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if l.startswith('n')]==[str(ROOT/folder)]
 return {'ok':True,'originalContainersUnchanged':len(actual),'originalVolumesUnchanged':len(b['volumes']),'originalListenersUnchanged':True,'originalFingerprintUnchanged':True,'http':http,'checkedAt':now()}
def old_residue_absent():
 raw=Path('/tmp/a220-r10-inspect-01/queries-private.json').read_bytes();assert sha(raw)=='2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a'
 query=json.loads(raw)['captureQ'];assert len(query.encode())<120*1024
 baseline=json.loads(Path('/tmp/a220-report-test-runtime-state.json').read_bytes())
 pg=next(x['id'] for x in baseline['baseline'] if x['name']=='/jdy-erp-postgres')
 captured=json.loads(cmd(DOCKER+['exec','-e','PGAPPNAME=a220_r11_preflight_readonly',pg,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SET LOCAL statement_timeout='30s';"+query+";COMMIT;"]))
 assert all(len(v)==0 for v in captured['business'].values()) and all(len(v)==0 for v in captured['references'].values())
 return {'ok':True,'oldA200BusinessAndReferences':0,'checkedAt':now()}
def latest_snapshot(name):
 if not LATEST.exists():return {'exists':False}
 raw=LATEST.read_bytes();(OUT/name).write_bytes(raw)
 try:j=json.loads(raw);rid=j.get('runId')
 except Exception:rid=None
 return {'exists':True,'sha256':sha(raw),'bytes':len(raw),'runId':rid}
os.umask(0o077);stage='startup';started=False
try:
 assert len(sys.argv)==3 and len(sys.argv[1])==40 and len(sys.argv[2])==64
 assert not os.environ.get('NODE_OPTIONS') and not os.environ.get('NODE_PATH')
 assert not OUT.exists();OUT.mkdir(mode=0o700)
 head=cmd(['git','rev-parse','HEAD']);assert head==sys.argv[1]
 assert not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=ROOT)
 task=(ROOT/'docs/12-当前批次验收清单.md').read_bytes();assert b'\ntaskId: A220-R11\n' in task
 review=Path('/tmp/a220-r11-source-review.md').read_bytes();assert sha(review)==sys.argv[2]
 assert b'review PASS' in review and b'findings 0' in review and sha((ROOT/'scripts/run-regression-tier.mjs').read_bytes()).encode() in review
 lock=Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock';assert not lock.exists()
 recovery=Path('/tmp/a220-r10-suite-close-01/receipt.json').read_bytes();assert sha(recovery)=='5365e150717fb7beead67559091a1535775be043b31617f2f8b220ad1bcad6f7' and json.loads(recovery)['status']=='RECOVERED'
 stage='preflight-runtime';save('runtime-before-safe.json',runtime());save('old-residue-before-safe.json',old_residue_absent());pins=current_pins();assert 'scripts/tests/a220-child-result-diagnostics.test.mjs' in pins
 before=latest_snapshot('latest-before-private.json')
 intent={'taskId':'A220-R11','attemptId':'actual-01','baseHead':head,'command':COMMAND,'expectedEntries':1,'startedAt':now(),'sourcePins':pins,'reviewSha':sys.argv[2],'wrapperSha':sha(Path(__file__).read_bytes()),'latestBefore':before,'latestPath':str(LATEST.relative_to(ROOT)),'noAutomaticRetryOrRecovery':True}
 save('intent.json',intent);(OUT/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());(OUT/'frozen-task.md').write_bytes(task)
 stage='running';t0=datetime.datetime.now(datetime.timezone.utc)
 with (OUT/'stdout-private.log').open('x') as outlog,(OUT/'stderr-private.log').open('x') as errlog:
  child=subprocess.Popen(COMMAND,cwd=ROOT,stdout=outlog,stderr=errlog);started=True
  metadata_error=None
  try:
   save('process.json',{'pid':child.pid,'startedAt':now()})
   identity=cmd(['/bin/ps','-p',str(child.pid),'-o','lstart=','-o','command='])
   save('process-identity.json',{'pid':child.pid,'processFingerprint':sha(identity.encode())})
  except Exception:
   metadata_error=traceback.format_exc()
  print(json.dumps({'taskId':'A220-R11','stage':'running','parentPid':child.pid,'attempt':'actual-01'}),flush=True)
  code=child.wait()
 end=now();stage='capture-terminal'
 terminal={'taskId':'A220-R11','attemptId':'actual-01','baseHead':head,'command':COMMAND,'parentPid':child.pid,'exitCode':code,'startedAt':intent['startedAt'],'endedAt':end,'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds(),'processMetadataComplete':metadata_error is None}
 save('terminal.json',terminal)
 if metadata_error:
  with (OUT/'process-metadata-error-private.txt').open('x') as f:f.write(metadata_error)
 latest=latest_snapshot('latest-after-private.json')
 events=[];bad=0
 for line in (OUT/'stderr-private.log').read_text(errors='replace').splitlines():
  try:e=json.loads(line)
  except Exception:continue
  if isinstance(e,dict) and e.get('event')=='regression-child-result-observed':
   valid=e.get('diagnosticOnly') is True and e.get('acceptance')=='pending-closure' and e.get('tier')=='area:security' and e.get('script')==COMMAND[-1] and isinstance(e.get('runId'),str) and len(e['runId'])==32
   if not valid:bad+=1;continue
   assert set(e)=={'event','diagnosticOnly','acceptance','runId','tier','script','childStatus','secretReportComplete','outputPolicy','outputReason','stdoutTail','stderrTail'}
   assert isinstance(e['stdoutTail'],str) and isinstance(e['stderrTail'],str) and len(e['stdoutTail'])<=4000 and len(e['stderrTail'])<=4000
   if e['outputPolicy']=='withheld':assert not e['stdoutTail'] and not e['stderrTail']
   else:assert e['outputPolicy']=='redacted-tail' and e['secretReportComplete'] is True
   events.append(e)
 save('diagnostics-private.json',events)
 completion={'taskId':'A220-R11','attemptId':'actual-01','baseHead':head,'command':COMMAND,'startedAt':intent['startedAt'],'endedAt':end,'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds(),'exitCode':code,'parentPid':child.pid,'inputPinsUnchanged':current_pins()==pins and cmd(['git','rev-parse','HEAD'])==head and not subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=ROOT),'canonicalPresent':lock.exists(),'latestAfter':latest,'diagnosticEvents':len(events),'invalidEvents':bad,'logHashes':{x:sha((OUT/x).read_bytes()) for x in ['stdout-private.log','stderr-private.log']}}
 save('completion.json',completion)
 print(json.dumps({k:completion[k] for k in ['taskId','attemptId','exitCode','elapsedSeconds','inputPinsUnchanged','canonicalPresent','diagnosticEvents','invalidEvents']},ensure_ascii=False),flush=True)
 stage='postflight-runtime';save('runtime-after-safe.json',runtime())
 sys.exit(code if code else 0 if completion['inputPinsUnchanged'] else 1)
except Exception:
 if OUT.is_dir():
  with (OUT/'wrapper-failure-private.txt').open('x') as f:f.write(traceback.format_exc())
  save('wrapper-failure-safe.json',{'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True,'checkedAt':now()})
 print(json.dumps({'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True}),flush=True);sys.exit(1)

from pathlib import Path
import datetime,hashlib,json,os,subprocess,sys,tempfile,traceback,urllib.request
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220/final-full-04';P=Path('/tmp/a220-final-full-private-04')
COMMAND=['node','scripts/run-regression-tier.mjs','full']
PLAN_PATH=R/'verification/a220/fourth-full-plan.json';READINESS_PATH=R/'verification/a220/fourth-full-readiness.json'
assert len(sys.argv)==3
EXPECTED_PLAN_SHA,EXPECTED_READINESS_SHA=sys.argv[1:]
PLAN=json.loads(PLAN_PATH.read_text());READINESS=json.loads(READINESS_PATH.read_text())
SCRIPTS=PLAN['scripts']
LATEST=R/'verification/regression-tier-full-latest.json'
sha=lambda b:hashlib.sha256(b).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def cmd(a):return subprocess.check_output(a,cwd=R,text=True,stderr=subprocess.PIPE,timeout=60).strip()
def save(n,v):
 with (D/n).open('x') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n')
def pins():
 names=subprocess.check_output(['git','ls-files','-z','--','scripts','config','backend/src','frontend/src','backend/pom.xml','frontend/package.json','frontend/package-lock.json','package.json','package-lock.json','docs/12-当前批次验收清单.md'],cwd=R).decode().split('\0')
 return {n:sha((R/n).read_bytes()) for n in names if n}
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+os.environ['HOME']+'/.docker/run/docker.sock']
def runtime():
 raw=Path('/tmp/a220-report-test-runtime-state.json').read_bytes();assert sha(raw)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf';b=json.loads(raw)
 transition=R/PLAN['runtimeTransitionPath'];assert sha(transition.read_bytes())==PLAN['runtimeTransitionSha256'];t=json.loads(transition.read_text())
 assert cmd(DOCKER+['info','--format','{{.ID}}'])==b['daemonId']
 assert sorted(cmd(DOCKER+['ps','-aq','--no-trunc']).splitlines())==sorted(x['id'] for x in b['baseline'])
 obs=json.loads(cmd(DOCKER+['inspect']+[x['id'] for x in b['baseline']]))
 assert [dict(id=x['Id'],name=x['Name'],status=x['State']['Status'],startedAt=x['State']['StartedAt'],image=x['Image'],mounts=x['Mounts']) for x in obs]==b['baseline']
 assert {x['Name']:x for x in json.loads(cmd(DOCKER+['volume','inspect']+list(b['volumes'])))}==b['volumes']
 assert sha((R/'verification/a207/isolated-runtime-state.json').read_bytes())==t['isolatedRuntimeStateSha256']
 assert sha((R/'verification/a207/application-state.json').read_bytes())==t['applicationStateSha256']
 for entry in PLAN['runtimeListeners']:
  assert cmd(['lsof','-tiTCP:'+str(entry['port']),'-sTCP:LISTEN']).split()==[str(entry['pid'])]
  assert [l[1:] for l in cmd(['lsof','-a','-p',str(entry['pid']),'-d','cwd','-Fn']).splitlines() if l.startswith('n')]==[entry['cwd']]
  assert cmd(['ps','-p',str(entry['pid']),'-o','lstart='])==entry['startedAt']
 http=[]
 for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
  with urllib.request.urlopen(url,timeout=5) as response:
   raw=response.read();assert response.status==200
   if '/api/system/health' in url:
    h=json.loads(raw);assert h['status']=='UP' and h['service']=='jdy-erp' and h['devBuildFingerprint']==PLAN['runtimeFingerprint']
   http.append({'url':url,'status':200})
 return {'ok':True,'checkedAt':now(),'originalContainersUnchanged':len(obs),'originalVolumesUnchanged':len(b['volumes']),'registeredAppListenersUnchanged':True,'registeredAppFingerprintVerified':True,'runtimeTransitionSha256':PLAN['runtimeTransitionSha256'],'http':http}
def verify():
 assert cmd(['git','rev-parse','HEAD'])==PLAN['baseHead'];assert not cmd(['git','status','--porcelain=v1','-z','--untracked-files=all'])
 assert sha(PLAN_PATH.read_bytes())==EXPECTED_PLAN_SHA and sha(READINESS_PATH.read_bytes())==EXPECTED_READINESS_SHA
 assert pins()==PLAN['sourcePins']
 for pin in PLAN['evidencePins']+READINESS['reviewPins']:assert sha((R/pin['path']).read_bytes())==pin['sha256'],pin['path']
 assert sha(Path(__file__).read_bytes())==READINESS['runWrapperSha256']
 assert sha(Path('/tmp/a220-close-fourth-full-04.py').read_bytes())==READINESS['closeWrapperSha256']
 return True
os.umask(0o077);started=False;stage='preflight'
assert not D.exists() and not P.exists();assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
assert not os.environ.get('NODE_OPTIONS') and not os.environ.get('NODE_PATH')
assert not cmd(['git','status','--porcelain=v1','-z','--untracked-files=all'])
task=(R/'docs/12-当前批次验收清单.md').read_bytes();assert b'\ntaskId: A220\n' in task and b'\nmaxFullGateRuns: 4\n' in task
assert b'\nfullGateAuthorization: user_authorized_20261007_a220_fourth_full\n' in task
assert b'\nfourthFullGateNonRepeat: no_fifth_full_without_new_authorization\n' in task
assert b'\nmaxCommits: 11\n' in task and b'\ncommitBudgetAuthorization: user_authorized_20261007_a220_terminal_commit_11\n' in task
assert b'\nmainCommitsUsedBefore: 10\n' in task and b'\nmainExtraCommitPurpose: terminal_acceptance_or_failure_checkpoint_only\n' in task
assert b'\nextraTerminalCommitNonRepeat: no_twelfth_main_commit_without_new_authorization\n' in task
manifest=json.loads((R/'config/regression-manifest.json').read_text());assert SCRIPTS==manifest['full'] and len(SCRIPTS)==len(set(SCRIPTS))==172
assert PLAN['count']==172
assert PLAN['mainCommitsUsedBefore']==10 and PLAN['mainCommitsAllowed']==11 and PLAN['commitBudgetAuthorization']=='user_authorized_20261007_a220_terminal_commit_11'
assert READINESS['mainCommitsUsedBefore']==10 and READINESS['mainCommitsAllowed']==11 and READINESS['mainExtraCommitPurpose']=='terminal_acceptance_or_failure_checkpoint_only'
assert PLAN['mainExtraCommitPurpose']==READINESS['mainExtraCommitPurpose'] and PLAN['extraTerminalCommitNonRepeat']=='no_twelfth_main_commit_without_new_authorization'
assert PLAN['taskId']=='A220' and PLAN['fullAttempt']==4 and PLAN['fullGateRunsUsedBefore']==3 and PLAN['fullGateRunsAllowed']==4
assert PLAN['command']==COMMAND and PLAN['necessaryScripts']==READINESS['necessaryScripts'] and len(set(PLAN['necessaryScripts']))==97
assert READINESS['ok'] is True and READINESS['independentConcreteReviewAccepted'] is True
assert READINESS['baseHead']==PLAN['baseHead'] and READINESS['planSha256']==EXPECTED_PLAN_SHA
assert READINESS['necessaryUnique']==97 and READINESS['fullGateRunsUsed']==3 and READINESS['fullGateRunsAllowed']==4
assert sha(task)==PLAN['currentTaskSha256'];verify()
node=Path('/opt/homebrew/Cellar/node/26.5.1/bin/node');assert sha(node.read_bytes())=='84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc'
D.mkdir(parents=True,mode=0o700);P.mkdir(mode=0o700)
try:
 (D/'frozen-plan.json').write_bytes(PLAN_PATH.read_bytes());(D/'frozen-readiness.json').write_bytes(READINESS_PATH.read_bytes());(D/'frozen-task.md').write_bytes(task);(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes());save('runtime-before-safe.json',runtime());verify()
 before={'exists':LATEST.exists()}
 if LATEST.exists():
  raw=LATEST.read_bytes();(P/'latest-before-private.json').write_bytes(raw);before.update(sha256=sha(raw),runId=json.loads(raw).get('runId'))
 intent={'taskId':'A220','kind':'Authorized fourth full, all original172','baseHead':PLAN['baseHead'],'startedAt':now(),'command':COMMAND,'scripts':SCRIPTS,'count':172,'fullAttempt':4,'fullGateRunsUsedBefore':3,'fullGateRunsAllowed':4,'targetedOnly':False,'standardFullRunsUsed':4,'wrapperSha256':sha(Path(__file__).read_bytes()),'planSha256':EXPECTED_PLAN_SHA,'readinessSha256':EXPECTED_READINESS_SHA,'latestBefore':before,'latestPath':str(LATEST.relative_to(R)),'privateEvidenceDirectory':str(P),'noAutomaticRetry':True,'quotaConsumedWhenChildStarts':True,'authorization':'user_authorized_20261007_a220_fourth_full'}
 save('intent.json',intent);t0=datetime.datetime.now(datetime.timezone.utc);stage='running'
 with (P/'stdout-private.log').open('x') as out,(P/'stderr-private.log').open('x') as err:
  child=subprocess.Popen(COMMAND,executable=str(node),cwd=R,stdout=out,stderr=err);started=True
  process_record={'pid':child.pid,'startedAt':now(),'fullAttempt':4,'standardFullRunsUsed':4};identity_record=None;metadata_error=None
  try:
   (P/'process-private.json').write_text(json.dumps(process_record,indent=2)+'\n')
   ident=cmd(['/bin/ps','-p',str(child.pid),'-o','lstart=','-o','command=']);identity_record={'pid':child.pid,'fingerprint':sha(ident.encode())}
   (P/'process-identity-private.json').write_text(json.dumps(identity_record,indent=2)+'\n')
   print(json.dumps({'taskId':'A220','stage':'running','parentPid':child.pid,'targetedOnly':False,'standardFullRunsUsed':4}),flush=True)
  except BaseException:metadata_error=traceback.format_exc()
  finally:code=child.wait()
 end=now();stage='terminal'
 save('process.json',process_record)
 if identity_record:save('process-identity.json',identity_record)
 if metadata_error:(P/'process-metadata-error-private.txt').write_text(metadata_error)
 save('terminal.json',{'parentPid':child.pid,'exitCode':code,'endedAt':end,'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds(),'fullAttempt':4,'standardFullRunsUsed':4})
 raw=LATEST.read_bytes();(P/'latest-after-private.json').write_bytes(raw);formal=json.loads(raw)
 assert formal['runId']!=before.get('runId');assert formal['resultTier']=='full'
 assert formal['scriptSelection']=={'mode':'tier','requestedScripts':[],'scripts':SCRIPTS}
 events=[]
 for line in (P/'stderr-private.log').read_text(errors='replace').splitlines():
  try:e=json.loads(line)
  except Exception:continue
  if isinstance(e,dict) and e.get('event')=='regression-child-result-observed':
   assert e['diagnosticOnly'] is True and e['acceptance']=='pending-closure' and e['script'] in SCRIPTS and e['runId']==formal['runId']
   assert set(e)=={'event','diagnosticOnly','acceptance','runId','tier','script','childStatus','secretReportComplete','outputPolicy','outputReason','stdoutTail','stderrTail'}
   if e['outputPolicy']=='withheld':assert not e['stdoutTail'] and not e['stderrTail']
   else:assert e['outputPolicy']=='redacted-tail' and e['secretReportComplete'] is True
   events.append(e)
 (P/'diagnostics-private.json').write_text(json.dumps(events,indent=2)+'\n');unchanged=verify();save('runtime-after-safe.json',runtime())
 save('runner-completion.json',{'ok':code==0,'taskId':'A220','parentPid':child.pid,'runId':formal['runId'],'exitCode':code,'endedAt':end,'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds(),'processMetadataComplete':metadata_error is None,'inputPinsUnchanged':unchanged,'canonicalLockAbsent':not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'latestAfter':{'sha256':sha(raw),'runId':formal['runId'],'bytes':len(raw)},'diagnosticEvents':len(events),'logHashes':{n:sha((P/n).read_bytes()) for n in ['stdout-private.log','stderr-private.log']},'targetedOnly':False,'standardFullRunsUsed':4,'fullAttempt':4})
 print(json.dumps({'taskId':'A220','runId':formal['runId'],'exitCode':code,'inputPinsUnchanged':unchanged,'canonicalLockAbsent':not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'diagnosticEvents':len(events),'elapsedSeconds':(datetime.datetime.fromisoformat(end)-t0).total_seconds()}),flush=True)
 raise SystemExit(code)
except Exception:
 (P/'wrapper-failure-private.txt').write_text(traceback.format_exc());save('wrapper-failure-safe.json',{'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True,'checkedAt':now()});print(json.dumps({'ok':False,'stage':stage,'childStarted':started,'requiresObservation':True}),flush=True);raise SystemExit(1)

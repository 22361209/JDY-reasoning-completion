from pathlib import Path
import datetime,hashlib,json,os,subprocess,tempfile,time,urllib.request
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');D=R/'verification/a220/isolation-contract-runtime-refresh-01';P=Path('/tmp/a220-isolation-contract-runtime-refresh-01')
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def cmd(args):return subprocess.check_output(args,cwd=R,text=True,stderr=subprocess.PIPE,timeout=60).strip()
def save(name,value):
 with (D/name).open('x') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n')
os.umask(0o077);assert not D.exists() and not P.exists()
oldPath=Path('/tmp/a220-report-test-runtime-state.json');assert sha(oldPath)=='fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf';old=json.loads(oldPath.read_text())
planPath=R/'verification/a220/resume-area-plan-10.json';assert sha(planPath)=='561b1a5be615ba3343a44dc0356ea6a252165d84f2ec267c31101461c0cac834';plan=json.loads(planPath.read_text())
assert not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists()
pre=json.loads((R/'verification/a220/remaining-v9-batch-08/closure-review.json').read_text());assert pre['safeToContinue'] and not pre['allPassed'] and pre['runId']=='9661f4ec33a443948d990ed06eec8ab7' and all(pre['closureChecks'].values())
assert cmd(['git','rev-parse','HEAD'])==plan['headAtResume'];assert not cmd(['git','status','--porcelain=v1','-z','--untracked-files=all'])
for k in ['currentScriptPins','sharedSourcePins','evidencePins']:
 for pin in plan[k]:assert sha(R/pin['path'])==pin['sha256']
DOCKER=['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+os.environ['HOME']+'/.docker/run/docker.sock']
def docker_unchanged():
 assert cmd(DOCKER+['info','--format','{{.ID}}'])==old['daemonId']
 assert sorted(cmd(DOCKER+['ps','-aq','--no-trunc']).splitlines())==sorted(x['id'] for x in old['baseline'])
 c=json.loads(cmd(DOCKER+['inspect']+[x['id'] for x in old['baseline']]))
 assert [dict(id=x['Id'],name=x['Name'],status=x['State']['Status'],startedAt=x['State']['StartedAt'],image=x['Image'],mounts=x['Mounts']) for x in c]==old['baseline']
 assert {x['Name']:x for x in json.loads(cmd(DOCKER+['volume','inspect']+list(old['volumes'])))}==old['volumes']
 return {'containerCount':len(c),'volumeCount':len(old['volumes']),'daemonContainersMountsVolumesUnchanged':True}
def listeners(fingerprint,expected_pids=None):
 result=[]
 for port,folder in [(8080,'backend'),(5173,'frontend')]:
  ids=cmd(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN']).split();assert len(ids)==1
  pid=ids[0];assert not expected_pids or pid==expected_pids[folder]
  paths=[l[1:] for l in cmd(['lsof','-a','-p',pid,'-d','cwd','-Fn']).splitlines() if l.startswith('n')];assert paths==[str(R/folder)]
  result.append({'role':folder,'port':port,'pid':int(pid),'cwd':paths[0]})
 http=[]
 for url in ['http://127.0.0.1:8080/actuator/health','http://127.0.0.1:8080/api/system/health','http://127.0.0.1:5173/api/system/health','http://127.0.0.1:5173/']:
  with urllib.request.urlopen(url,timeout=5) as response:
   raw=response.read();assert response.status==200
   if '/api/system/health' in url:
    h=json.loads(raw);assert h['status']=='UP' and h['service']=='jdy-erp' and h['devBuildFingerprint']==fingerprint and h['testInventoryAdjustmentApi'] is True
   http.append({'url':url,'status':response.status})
 return {'listeners':result,'fingerprint':fingerprint,'http':http}
old_f='2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887';new_f='1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505'
before={'ok':True,'checkedAt':now(),**docker_unchanged(),**listeners(old_f,{'backend':'66436','frontend':'66825'})}
P.mkdir(mode=0o700);D.mkdir(mode=0o700);save('before-safe.json',before);(D/'executed-wrapper.py').write_bytes(Path(__file__).read_bytes())
oldApps=R/'verification/a207/application-state.json';runtimeState=R/'verification/a207/isolated-runtime-state.json';runtimeHash=sha(runtimeState)
save('intent.json',{'taskId':'A220','startedAt':now(),'baseHead':plan['headAtResume'],'wrapperSha256':sha(Path(__file__)),'planSha256':sha(planPath),'oldApplicationStateSha256':sha(oldApps),'isolatedRuntimeStateSha256':runtimeHash,'oldFingerprint':old_f,'expectedNewFingerprint':new_f,'commands':[['bash','scripts/dev-down.sh','--isolated'],['bash','scripts/dev-up.sh','--isolated']],'boundary':'Only registered A207 applications restart. Existing Docker instances, mounted volumes and original business data remain protected. No automatic restart retry.'})
start=time.monotonic();stage='down'
for stage,args in [('down',['bash','scripts/dev-down.sh','--isolated']),('up',['bash','scripts/dev-up.sh','--isolated'])]:
 with (P/(stage+'-private.log')).open('x') as log:
  child=subprocess.Popen(args,cwd=R,stdout=log,stderr=log,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
  save(stage+'-process.json',{'pid':child.pid,'startedAt':now(),'command':args});print(json.dumps({'stage':stage,'pid':child.pid}),flush=True)
  code=child.wait()
 save(stage+'-terminal.json',{'exitCode':code,'endedAt':now(),'logSha256':sha(P/(stage+'-private.log'))});assert code==0,stage+' command failed; no automatic retry'
 assert sha(runtimeState)==runtimeHash;docker_unchanged()
 if stage=='down':
  assert not oldApps.exists()
  for port in [8080,5173]:
   r=subprocess.run(['lsof','-tiTCP:'+str(port),'-sTCP:LISTEN'],capture_output=True,text=True);assert r.returncode==1 and not r.stdout
for k in ['currentScriptPins','sharedSourcePins','evidencePins']:
 for pin in plan[k]:assert sha(R/pin['path'])==pin['sha256']
assert sha(R/'docs/12-当前批次验收清单.md')==plan['currentTaskSHA'];assert not cmd(['git','status','--porcelain=v1','-z','--untracked-files=all'])
after={'ok':True,'checkedAt':now(),**docker_unchanged(),**listeners(new_f),'applicationStateSha256':sha(oldApps),'isolatedRuntimeStateSha256':runtimeHash,'unchangedFrozenInputs':True,'canonicalLockAbsent':not(Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock').exists(),'elapsedSeconds':time.monotonic()-start}
assert after['canonicalLockAbsent'];save('after-safe.json',after)
print(json.dumps({'ok':True,'elapsedSeconds':after['elapsedSeconds'],'listeners':after['listeners'],'fingerprint':new_f,'originalContainers':after['containerCount'],'originalVolumes':after['volumeCount']}),flush=True)

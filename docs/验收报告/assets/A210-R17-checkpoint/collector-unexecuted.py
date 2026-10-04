"""Root-only single A141 targeted run; private bounded artifact preservation."""
import datetime,hashlib,json,os,re,stat,subprocess,time,uuid
from pathlib import Path
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
BASE=ROOT/'verification/a210-r17/actual-first'
SCRIPT='scripts/a141-formal-settlement-regression.mjs'
LATEST=ROOT/'verification/regression-tier-area-security-only-a141-formal-settlement-regression-latest.json'
RUNTIME=ROOT/'verification/a207/isolated-runtime-state.json'
APP=ROOT/'verification/a207/application-state.json'
RUN=re.compile(r'[0-9]{14}-[0-9a-f]{8}\Z')
SHA=lambda raw:hashlib.sha256(raw).hexdigest()
NOW=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
os.umask(0o077)

def path_key(path):
 s=path.lstat()
 assert stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_size<=64*1024*1024
 return [s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns]

def stable(path):
 before=path.lstat()
 assert stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=64*1024*1024
 key=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
 with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW),'rb') as f:
  assert key(os.fstat(f.fileno()))==key(before)
  raw=f.read()
  assert key(os.fstat(f.fileno()))==key(before)
 assert key(path.lstat())==key(before)
 return raw,list(key(before))

def save(path,raw):
 with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
  f.write(raw);f.flush();os.fsync(f.fileno())

def candidates():
 result=[]
 base=ROOT/'verification/a141-formal-settlement'
 if base.exists():
  for d in base.iterdir():
   if d.is_dir() and RUN.fullmatch(d.name):
    result += [p for p in (d/'result.json',d/'business-recovery.json') if p.exists()]
    result += list((d/'screenshots').glob('*.png'))
 result += list((ROOT/'verification/a209-r6').glob('a141_*.json'))
 return result

def main():
 contracts=json.loads((ROOT/'verification/a210-r17/offline-contracts.json').read_text())
 assert contracts['ok'] and contracts['sources']
 for item in contracts['sources']:
  assert SHA(stable(ROOT/item['path'])[0])==item['sha256']
 assert SHA(stable(ROOT/SCRIPT)[0])=='dfab7a63f286cea5b94e614ef82b67278355c60c55a81fd2f4f2b6c00e5acefd'
 runtime_raw=stable(RUNTIME)[0];app_raw=stable(APP)[0]
 assert SHA(runtime_raw)=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'
 assert SHA(app_raw)=='66d449a1ef32c5f6eab77ce6f32813a36e477a66fdd269f094a303a9a40a4dc0'
 assert not os.environ.get('A141_FAULT_INJECTION')
 lock=Path(os.environ.get('TMPDIR') or os.environ.get('TMP') or os.environ.get('TEMP') or '/tmp')/'jdy-erp-regression-suite.lock'
 assert not lock.exists()
 old_raw=stable(LATEST)[0] if LATEST.exists() else None
 old=json.loads(old_raw).get('runId') if old_raw else None
 baseline={str(p):path_key(p) for p in candidates()}
 BASE.mkdir(parents=True,exist_ok=False)
 private=Path('/tmp')/('a210-r17-preserved-'+uuid.uuid4().hex);private.mkdir(mode=0o700)
 objects=private/'objects';objects.mkdir(mode=0o700)
 cmd=['node','scripts/run-regression-tier.mjs','area:security','--only',SCRIPT]
 intent={'taskId':'A210-R17','collectorSha256':SHA(Path(__file__).read_bytes()),'startedAt':NOW(),'command':cmd,'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'sources':contracts['sources'],'scriptSha256':SHA(stable(ROOT/SCRIPT)[0]),'previousRunId':old,'previousLatestSha256':SHA(old_raw) if old_raw else None,'runtimeSha256':SHA(runtime_raw),'applicationSha256':SHA(app_raw),'privateDirectory':str(private)}
 save(BASE/'intent.json',(json.dumps(intent,ensure_ascii=False,indent=2)+'\n').encode())
 save(private/'intent.json',(json.dumps(intent,ensure_ascii=False,indent=2)+'\n').encode())
 journal=[];seen=set();owner_seen=set();child_ids=set();last=0
 def capture(force=False):
  nonlocal last
  if not force and time.monotonic()-last<.1:return
  last=time.monotonic()
  for p in candidates():
   try:
    if str(p) in baseline:continue
    key=path_key(p)
    if (str(p),tuple(key)) in seen:continue
    raw,read_key=stable(p)
    if key!=read_key:continue
    data=json.loads(raw) if p.suffix=='.json' else None
    if p.suffix=='.json' and not isinstance(data,dict):continue
    child_id=data.get('runId') if data else p.parent.parent.name
    if not RUN.fullmatch(str(child_id)):continue
    if p.parent.name!="a209-r6" and child_id!=(p.parent.parent.name if p.suffix=='.png' else p.parent.name):continue
    if p.suffix=='.png' and (raw[:8]!=b'\x89PNG\r\n\x1a\n' or raw[-8:]!=b'IEND\xaeB`\x82'):continue
    digest=SHA(raw);obj=objects/digest
    if not obj.exists():save(obj,raw)
    entry={'source':str(p.relative_to(ROOT)),'childRunId':child_id,'sha256':digest,'bytes':len(raw),'statIdentity':key,'observedAt':NOW(),'privateObject':str(obj)}
    journal.append(entry);child_ids.add(child_id);seen.add((str(p),tuple(key)))
    with (private/'capture-journal.jsonl').open('ab') as f:f.write((json.dumps(entry,ensure_ascii=False)+'\n').encode());f.flush()
   except (OSError,ValueError,AssertionError):continue
  for name in ('execution-baseline.json','owner.json'):
   try:
    raw,key=stable(lock/name);data=json.loads(raw)
    if not data.get('runId') or data['runId']==old:continue
    if name=='execution-baseline.json':
     dest=private/name
     if not dest.exists():save(dest,raw)
    else:
     # Never copy owner capabilities, guard tokens, environment or raw ledgers.
     safe={k:data.get(k) for k in ('runId','state','childScript','childPid')}
     encoded=json.dumps(safe,sort_keys=True).encode();digest=SHA(encoded)
     if digest not in owner_seen:
      with (private/'owner-transitions.jsonl').open('ab') as f:f.write(encoded+b'\n');f.flush()
      owner_seen.add(digest)
   except (OSError,ValueError,AssertionError):pass
 print(json.dumps({'event':'start','privateDirectory':str(private),'command':cmd}),flush=True)
 with (private/'runner.log').open('x') as log:
  child=subprocess.Popen(cmd,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT,env=dict(os.environ))
  while child.poll() is None:capture();time.sleep(.02)
  code=child.returncode
 capture(True)
 save(private/'capture-journal.json',(json.dumps(journal,ensure_ascii=False,indent=2)+'\n').encode())
 terminal={'event':'finish','exitCode':code,'privateDirectory':str(private),'captureCount':len(journal),'childRunIds':sorted(child_ids),'rawLedgersCopied':False,'ownerCapabilitiesCopied':False,'a207StateBytesUnchanged':{'runtime':stable(RUNTIME)[0]==runtime_raw,'application':stable(APP)[0]==app_raw}}
 def nested(value,*keys):
  for key in keys:
   if not isinstance(value,dict):return None
   value=value.get(key)
  return value
 try:
  if LATEST.exists():
   raw=stable(LATEST)[0]
   if old_raw is None or SHA(raw)!=SHA(old_raw):
    # Persist first, including preflight summaries without runId or malformed JSON.
    save(private/'runner.json',raw)
    terminal['runnerRawSha256']=SHA(raw)
    runner=json.loads(raw)
    assert isinstance(runner,dict)
    terminal['publication']='new-with-run-id' if runner.get('runId') else 'new-without-run-id'
    rows=runner.get('results')
    terminal['manifestSelectionValid']=runner.get('expectedTotal')==1 and isinstance(rows,list) and all(isinstance(x,dict) for x in rows) and [x.get('script') for x in rows] in ([],[SCRIPT])
    baseline_path=private/'execution-baseline.json'
    bound=json.loads(baseline_path.read_text()) if baseline_path.exists() else None
    terminal['executionBaselineBound']=bool(bound and runner.get('runId') and bound.get('runId')==runner['runId'] and nested(bound,'baseline','rootDigest')==nested(runner,'executionIntegrity','rootDigest'))
    terminal.update({'runId':runner.get('runId'),'ok':runner.get('ok'),'closures':{
     'postflight':nested(runner,'postflight','ok'), 'source':nested(runner,'executionIntegrity','complete'),
     'process':nested(runner,'processOwnership','complete'), 'docker':nested(runner,'dockerLeaseClosure','complete'),
     'auxiliary':nested(runner,'auxiliaryFixtures','closed'), 'identity':nested(runner,'suiteIdentity','cleanup','closed'),
     'secret':None if nested(runner,'secretScan','ok') is None or nested(runner,'secretScan','residueFree') is None else nested(runner,'secretScan','ok') and nested(runner,'secretScan','residueFree'),
     'lock':nested(runner,'suiteLock','releaseCommitted')}})
   else:terminal['publication']='unchanged-previous'
  else:terminal['publication']='missing'
 except (OSError,ValueError,AssertionError,TypeError):
  terminal['publication']='unavailable-or-unparseable'
 save(BASE/'terminal.json',(json.dumps(terminal,ensure_ascii=False,indent=2)+'\n').encode())
 print(json.dumps(terminal,ensure_ascii=False),flush=True)
 complete=all(terminal['a207StateBytesUnchanged'].values()) and bool(terminal.get('runId')) and terminal.get('manifestSelectionValid') and terminal.get('executionBaselineBound')
 return code if code else (0 if complete else 1)

if __name__=='__main__':raise SystemExit(main())

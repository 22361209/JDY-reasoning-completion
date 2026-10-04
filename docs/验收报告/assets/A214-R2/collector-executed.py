"""Root-only one A142 targeted execution with bounded private evidence capture."""
import datetime,hashlib,json,os,re,stat,subprocess,tempfile,time,uuid
from pathlib import Path
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完')
BASE=ROOT/'verification/a214-r2/targeted-01'
SCRIPT='scripts/a142-sales-return-regression.mjs'
LATEST=ROOT/'verification/regression-tier-area-inventory-only-a142-sales-return-regression-latest.json'
RUNTIME=ROOT/'verification/a207/isolated-runtime-state.json';APP=ROOT/'verification/a207/application-state.json'
RUN=re.compile(r'[0-9]{14}-[0-9a-f]{8}\Z')
SHA=lambda raw:hashlib.sha256(raw).hexdigest()
NOW=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
os.umask(0o077)
def stable(p):
 b=p.lstat();key=lambda s:(s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
 assert stat.S_ISREG(b.st_mode) and b.st_nlink==1 and b.st_uid==os.getuid() and b.st_size<=64*1024*1024
 with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW),'rb') as f:
  assert key(os.fstat(f.fileno()))==key(b);raw=f.read();assert key(os.fstat(f.fileno()))==key(b)
 assert key(p.lstat())==key(b)
 return raw,list(key(b))
def save(p,raw):
 with os.fdopen(os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
  f.write(raw);f.flush();os.fsync(f.fileno())
def write(p,v):save(p,(json.dumps(v,ensure_ascii=False,indent=2)+'\n').encode())
def candidates():
 v=list((ROOT/'verification').glob('a142-sales-return-regression-*.json'))
 for d in (ROOT/'verification/a142-sales-return').glob('*'):
  if not d.is_symlink() and d.is_dir() and RUN.fullmatch(d.name):
   v+=list((d/'business-recovery').glob('*.json'));v+=list(d.glob('*.png'));v+=list((d/'screenshots').glob('*.png'))
 v+=list((ROOT/'verification/a209-r6').glob('a142_main-*.json'))
 return v
def nested(v,*keys):
 for k in keys:
  if not isinstance(v,dict):return None
  v=v.get(k)
 return v
def main():
 ready=json.loads((ROOT/'verification/a214-r2/ready.json').read_text())
 assert ready['ok'] and ready['recoveryVerified'] and ready['independentReviewPassed'] and ready['sources']
 for p in ready['sources']:assert SHA(stable(ROOT/p['path'])[0])==p['sha256']
 runtime=stable(RUNTIME)[0];app=stable(APP)[0]
 assert SHA(runtime)=='38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d'
 assert SHA(app)=='0af5fdf57dd84ce092dc24f89c946e2b42cf254a5e2401ffc5199a2cb65ff64c'
 assert not any(v for k,v in os.environ.items() if 'FAULT_INJECTION' in k)
 lock=Path(tempfile.gettempdir())/'jdy-erp-regression-suite.lock';assert not lock.exists()
 old=stable(LATEST)[0] if LATEST.exists() else None
 baseline={str(p) for p in candidates()}
 BASE.mkdir(parents=True,exist_ok=False)
 private=Path(tempfile.mkdtemp(prefix='a214-r2-targeted-'));objects=private/'objects';objects.mkdir(mode=0o700)
 cmd=['node','scripts/run-regression-tier.mjs','area:inventory','--only',SCRIPT]
 intent={'taskId':'A214-R2','startedAt':NOW(),'command':cmd,'collectorSha256':SHA(Path(__file__).read_bytes()),'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'sources':ready['sources'],'privateDirectory':str(private)}
 write(BASE/'intent.json',intent);write(private/'intent.json',intent)
 if old is not None:
  save(private/'previous-latest.json',old);write(private/'previous-latest-proof.json',{'sha256':SHA(old),'bytes':len(old)})
 journal=[];seen=set();owners=set();total=0;limit_hit=False
 def capture():
  nonlocal total,limit_hit
  for p in candidates():
   if str(p) in baseline:continue
   try:
    raw,identity=stable(p);fingerprint=(str(p),tuple(identity))
    if fingerprint in seen:continue
    data=json.loads(raw) if p.suffix=='.json' else None
    if data is not None:
     assert isinstance(data,dict);child=data.get('runId');assert RUN.fullmatch(str(child))
     rel=str(p.relative_to(ROOT))
     assert (rel==f'verification/a142-sales-return-regression-{child}.json' or rel.startswith(f'verification/a142-sales-return/{child}/business-recovery/') or re.fullmatch(r'verification/a209-r6/a142_main-[0-9a-f]{16}-[0-9]{3}-[a-z0-9-]+\.json',rel))
    else:
     child=next((part for part in p.parts if RUN.fullmatch(part)),None);assert child and raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB`\x82')
    digest=SHA(raw)
    if len(journal)>=2048 or total+len(raw)>128*1024*1024:limit_hit=True;continue
    obj=objects/digest
    if not obj.exists():save(obj,raw)
    entry={'source':str(p.relative_to(ROOT)),'childRunId':child,'sha256':digest,'bytes':len(raw),'privateObject':str(obj),'observedAt':NOW()}
    journal.append(entry);seen.add(fingerprint);total+=len(raw)
    with (private/'capture-journal.jsonl').open('ab') as f:f.write((json.dumps(entry)+'\n').encode());f.flush()
   except (OSError,AssertionError,ValueError,TypeError):continue
  for name in ['execution-baseline.json','owner.json']:
   try:
    raw,_=stable(lock/name);v=json.loads(raw)
    if name=='execution-baseline.json':
     if not (private/name).exists():save(private/name,raw)
    else:
     safe={k:v.get(k) for k in ['runId','state','childScript','childPid']};h=SHA(json.dumps(safe,sort_keys=True).encode())
     if h not in owners:
      with (private/'owner-transitions.jsonl').open('ab') as f:f.write((json.dumps(safe)+'\n').encode());f.flush()
      owners.add(h)
   except (OSError,ValueError,AssertionError):pass
 print(json.dumps({'started':True,'privateDirectory':str(private),'command':cmd}),flush=True)
 with (private/'runner.log').open('x') as log:
  proc=subprocess.Popen(cmd,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT)
  while proc.poll() is None:capture();time.sleep(.1)
 capture();write(private/'capture-journal.json',journal)
 result={'exitCode':proc.returncode,'finishedAt':NOW(),'privateDirectory':str(private),'captureCount':len(journal),'captureBytes':total,'captureLimitHit':limit_hit,'rawLedgerCopied':False,'ownerCapabilitiesCopied':False,'runtimeUnchanged':stable(RUNTIME)[0]==runtime and stable(APP)[0]==app,'captureComplete':False}
 try:
  raw,_=stable(LATEST);assert raw!=old;save(private/'parent-summary.json',raw);save(BASE/'parent-summary.json',raw);parent=json.loads(raw)
  result.update({k:parent.get(k) for k in ['runId','ok','total','expectedTotal','badCount']})
  rows=parent['results'];assert len(rows)==1 and rows[0]['script']==SCRIPT and parent['expectedTotal']==1
  b=json.loads((private/'execution-baseline.json').read_text());assert b['runId']==parent['runId'] and b['baseline']['rootDigest']==parent['executionIntegrity']['rootDigest']
  entries=[x for x in journal if re.fullmatch(r'verification/a142-sales-return-regression-[0-9]{14}-[0-9a-f]{8}\.json',x['source'])];assert len(entries)==1
  child=json.loads(Path(entries[0]['privateObject']).read_text());rid=child['runId']
  assert parent['startedAt']<=child['completedAt']<=parent['finishedAt']
  recovery_path=child['cleanup']['recoveryPath'];matches=[x for x in journal if x['source']==recovery_path and x['childRunId']==rid];assert len(matches)==1
  rec=json.loads(Path(matches[0]['privateObject']).read_text());assert rec['stage']=='final' and rec['runId']==rid
  owned=child['ownedAccountSet'];cp=owned['lastRecoveryPath'];cp=str(Path(cp).relative_to(ROOT)) if Path(cp).is_absolute() else cp
  control=[x for x in journal if x['source']==cp and x['childRunId']==rid];assert len(control)==1
  ctrl=json.loads(Path(control[0]['privateObject']).read_text())
  assert ctrl['runId']==rid and ctrl['plan']==owned['plan'] and ctrl['facts']['plan']==owned['plan']
  for k in ['accountId','schemaOid','ownershipVerified','clientsClosed','requestsDrained','identitiesClosed','removed']:
   assert ctrl['facts'].get(k)==owned.get(k)
  for screenshot in child['screenshots']:
   assert len([x for x in journal if x['source']==screenshot and x['childRunId']==rid])==1
  records=[x for x in journal if x['childRunId']==rid and x['source'].startswith(f'verification/a142-sales-return/{rid}/business-recovery/')]
  count=child['cleanup']['recoveryRecordCount'];assert len(records)==count
  assert sorted(int(Path(x['source']).name.split('-',1)[0]) for x in records)==list(range(count))
  result['childRunId']=rid;result['childOk']=child['ok'];result['assertions']=len(child['assertions']);result['cleanup']=child['cleanup'];result['ownedAccountSet']=owned
  invocation=rows[0]['invocationEvidence']
  result['invocationPassed']=bool(invocation['runId']==parent['runId'] and invocation['childScript']==SCRIPT and invocation['available'] is True and invocation['sealed'] is True and invocation['partial'] is False and invocation['docker']['pending']==0 and invocation['spawn']['pending']==0 and invocation['docker']['intent']==invocation['docker']['completed'] and invocation['docker']['intent']<1024)
  c=child['cleanup']
  result['businessPassed']=bool(child['ok'] and len(child['assertions'])==399 and c['identitiesClosed'] and c['businessRestored'] and c['requestsDrained'] and not c['requestOutcomeUncertain'] and owned.get('ok') and owned['removed'] and ctrl['facts'].get('ok'))
  result['invocationEvidence']=rows[0].get('invocationEvidence')
  result['closures']={'postflight':nested(parent,'postflight','ok'),'source':nested(parent,'executionIntegrity','complete'),'process':nested(parent,'processOwnership','complete'),'docker':nested(parent,'dockerLeaseClosure','complete'),'auxiliary':nested(parent,'auxiliaryFixtures','closed'),'identity':nested(parent,'suiteIdentity','cleanup','closed'),'secret':bool(nested(parent,'secretScan','ok') and nested(parent,'secretScan','residueFree')),'lock':nested(parent,'suiteLock','releaseCommitted')}
  result['captureComplete']=not limit_hit and result['runtimeUnchanged']
 except (OSError,AssertionError,KeyError,ValueError,TypeError):result['captureValidationFailed']=True
 write(BASE/'completion.json',result);write(private/'completion.json',result)
 print(json.dumps({k:result.get(k) for k in ['exitCode','runId','ok','childRunId','childOk','assertions','captureComplete','captureValidationFailed','closures','privateDirectory']},ensure_ascii=False),flush=True)
 return proc.returncode or (0 if result['captureComplete'] and result.get('ok') and result.get('businessPassed') and result.get('invocationPassed') and all(result.get('closures',{}).values()) else 1)
if __name__=='__main__':raise SystemExit(main())

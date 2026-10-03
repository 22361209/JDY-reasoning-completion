import json,subprocess,os,time,shutil,datetime,hashlib,uuid,stat
from pathlib import Path
ROOT=Path('/Users/linzhenyue/Projects/JDY 推理补完');BASE=ROOT/'verification/a210-r4-resume-part2';plan=json.loads((BASE/'plan.json').read_text());progress=[]
PRIVATE=Path('/tmp')/('a210-r4-resume-part2-preserved-'+uuid.uuid4().hex);PRIVATE.mkdir(mode=0o700)
(BASE/'preservation.json').write_text(json.dumps({'privateDirectory':str(PRIVATE),'purpose':'Raw evidence preservation only; public acceptance requires source binding and secret review.'},indent=2)+'\n')
print(json.dumps({'event':'initialized','privateDirectory':str(PRIVATE),'count':8}),flush=True)
sha=lambda data:hashlib.sha256(data).hexdigest()
planraw=(BASE/'plan.json').read_bytes();assert json.loads(planraw)==plan
assert plan['continuationOf']=='verification/a210-r4-resume/plan.json'
oldplanraw=(ROOT/plan['continuationOf']).read_bytes();assert sha(oldplanraw)==plan['priorPlanSha256']
oldrows={r['fullOrdinal']:r for r in json.loads(oldplanraw)['rows']}
for row in plan['rows']:assert row==oldrows[row['fullOrdinal']]
handoff=json.loads((BASE/'scheduler-handoff.json').read_text())
assert handoff['oldSchedulerStopped'] is True and handoff['noActiveGate'] is True
assert handoff['heldAfterOrdinal']==141 and handoff['deferredWithoutExecution']==142
assert handoff['newOrdinals']==[143,144,151,152,153,158,159,160]
assert not (ROOT/'verification/a210-r4-resume/142-a170-multilevel-production-procurement-regression').exists()
oldprogress=json.loads((ROOT/'verification/a210-r4-resume/batch-progress.json').read_text())
assert [r['fullOrdinal'] for r in oldprogress]==[122,125,126,127,128,129,130,131,132,133,134,135,136,137,138,139,140,141]
assert all(r['ok'] and all(v is True for v in r['closures'].values()) for r in oldprogress)
assert oldprogress[-1]['runId']==handoff['terminal141RunId']
assert len(plan['rows'])==8 and [r['fullOrdinal'] for r in plan['rows']]==[143,144,151,152,153,158,159,160]
assert all(r['status']=='pending-first-targeted' for r in plan['rows'])
for row in plan['rows']:assert sha((ROOT/row['script']).read_bytes())==row['scriptSha256']
(PRIVATE/'plan.json').write_bytes(planraw);(PRIVATE/'plan.json').chmod(0o600)
(PRIVATE/'plan.sha256').write_text(sha(planraw)+'\n');(PRIVATE/'plan.sha256').chmod(0o600)
def paths(prefix):
 top=ROOT/'verification';out=[]
 for p in top.iterdir():
  if p.name.startswith(prefix) and not p.is_symlink():
   if p.is_file():out.append(p)
   elif p.is_dir():out.extend(x for x in p.rglob('*') if x.is_file() and not x.is_symlink())
 for p in (top/'playwright').glob(prefix+'*'):
  if p.is_file() and not p.is_symlink():out.append(p)
 return out
for row in plan['rows']:
 if row['status']!='pending-first-targeted':continue
 ordinal=row['fullOrdinal'];name=Path(row['script']).stem;prefix=name.split('-')[0]+'-';prefixes=[prefix]
 if ordinal==136:prefixes=['a208']
 if ordinal in [158,159,160]:prefixes=[name.split('-')[0]]
 directory=BASE/f'{ordinal:03}-{name}';directory.mkdir(exist_ok=False);private=PRIVATE/f'{ordinal:03}';private.mkdir(mode=0o700);objects=private/'objects';objects.mkdir(mode=0o700)
 statkey=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
 baseline={str(p):statkey(p.stat()) for pre in prefixes for p in paths(pre)};seen=set();journal=[]
 def capture():
  for pre in prefixes:
   for p in paths(pre):
    try:
     s=p.stat();key=statkey(s)
     if baseline.get(str(p))==key or (str(p),key) in seen:continue
     if p.suffix.lower() not in ['.json','.png','.txt','.xml','.log'] or s.st_size>64*1024*1024:continue
     raw=p.read_bytes()
     if statkey(p.stat())!=key:continue
     if p.suffix=='.json':json.loads(raw)
     if p.suffix=='.png' and (raw[:8]!=b'\x89PNG\r\n\x1a\n' or raw[-8:]!=b'IEND\xaeB`\x82'):continue
     digest=sha(raw);dst=objects/digest
     if not dst.exists():
      with dst.open('xb') as f:f.write(raw)
      dst.chmod(0o600)
     journal.append({'source':str(p.relative_to(ROOT)),'sha256':digest,'bytes':len(raw),'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'statIdentity':list(key),'privateObject':str(dst)})
     seen.add((str(p),key))
    except (OSError,ValueError):continue
  (private/'capture-journal.json').write_text(json.dumps(journal,ensure_ascii=False,indent=2)+'\n');(private/'capture-journal.json').chmod(0o600)
 latest=ROOT/f"verification/regression-tier-area-{row['area']}-only-{name}-latest.json";old=json.loads(latest.read_text()).get('runId') if latest.exists() else None
 cmd=['node','scripts/run-regression-tier.mjs','area:'+row['area'],'--only',row['script']];logpath=private/'runner.log'
 intent={'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'command':cmd,'previousRunId':old,'fullOrdinal':ordinal,'privateEvidenceDirectory':str(private)};(directory/'intent.json').write_text(json.dumps(intent,indent=2)+'\n');(private/'intent.json').write_text(json.dumps(intent,indent=2)+'\n');(private/'intent.json').chmod(0o600)
 print(json.dumps({'event':'start','ordinal':ordinal,'script':row['script']}),flush=True)
 assert sha((ROOT/row['script']).read_bytes())==row['scriptSha256']
 assert not (Path(os.environ['TMPDIR'])/'jdy-erp-regression-suite.lock').exists(), 'unexpected canonical lock; do not auto-recover'
 with logpath.open('x') as log:
  logpath.chmod(0o600);child=subprocess.Popen(cmd,cwd=ROOT,stdout=log,stderr=subprocess.STDOUT)
  while child.poll() is None:
   lockbaseline=Path(os.environ['TMPDIR'])/'jdy-erp-regression-suite.lock/execution-baseline.json'
   if lockbaseline.exists() and not (private/'execution-baseline.json').exists():
    try:
     raw=lockbaseline.read_bytes();parsed=json.loads(raw)
     if parsed['runId']!=old:
      (private/'execution-baseline.json').write_bytes(raw);(private/'execution-baseline.json').chmod(0o600)
    except (OSError,ValueError):pass
   capture();time.sleep(.15)
  code=child.returncode
 capture()
 try:
  r=json.loads(latest.read_text());assert r['runId']!=old and len(r['results'])==1 and r['results'][0]['script']==row['script']
  preflights=[]
  for line in logpath.read_text().splitlines():
   try:
    item=json.loads(line)
    if item.get('preflight')=='regression-environment':preflights.append(item)
   except ValueError:pass
  assert len(preflights)==1 and preflights[0]['fixtureControl']['fixtureLedgerRunId']==r['runId']
  baseline_data=json.loads((private/'execution-baseline.json').read_text())
  assert baseline_data['runId']==r['runId']
  assert r['executionIntegrity']['rootDigest']==baseline_data['baseline']['rootDigest']
  directory.mkdir(exist_ok=True);shutil.copyfile(private/'execution-baseline.json',directory/'execution-baseline.json')
  shutil.copyfile(latest,private/'runner.json');(private/'runner.json').chmod(0o600)
  shutil.copyfile(private/'runner.json',directory/'runner.json');shutil.copyfile(logpath,directory/'runner.log');shutil.copyfile(private/'intent.json',directory/'intent.json')
  checks={'postflight':r.get('postflight',{}).get('ok'),'source':r.get('executionIntegrity',{}).get('complete'),'process':r.get('processOwnership',{}).get('complete'),'docker':r.get('dockerLeaseClosure',{}).get('complete'),'auxiliary':r.get('auxiliaryFixtures',{}).get('closed'),'identity':r.get('suiteIdentity',{}).get('cleanup',{}).get('closed') is True and r.get('suiteIdentity',{}).get('cleanup',{}).get('ok') is True,'secret':r.get('secretScan',{}).get('ok') is True and r.get('secretScan',{}).get('residueFree') is True,'lock':r.get('suiteLock',{}).get('releaseCommitted')}
  terminal={**row,'runId':r['runId'],'exitCode':code,'ok':r['ok'],'status':'passed' if r['ok'] else 'failed','closures':checks,'resultPath':str((directory/'runner.json').relative_to(ROOT)),'captureCount':len(journal),'privateEvidenceDirectory':str(private)}
  assert (code==0)==r['ok'];progress.append(terminal);(BASE/'batch-progress.json').write_text(json.dumps(progress,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'event':'finish',**terminal},ensure_ascii=False),flush=True)
  if not all(v is True for v in checks.values()):raise RuntimeError('closure not proven; stop dependent gates')
  assert r.get('setup',{}).get('ok') is True and r.get('terminationSignal') is None, 'setup or termination not normal'
  print(json.dumps({'event':'review-required','ordinal':ordinal,'runId':r['runId'],'reviewPath':str(private/'continuation-review.json')},ensure_ascii=False),flush=True)
  # Parent closure cannot prove every script's business cleanup. Root binds and
  # reviews the child or static-only outcome before allowing the next item.
  while not (private/'continuation-review.json').exists():time.sleep(1)
  review=json.loads((private/'continuation-review.json').read_text())
  assert review['runId']==r['runId'] and review['fullOrdinal']==ordinal
  assert review['decision']=='continue' and review['businessClosureVerified'] is True
  assert isinstance(review.get('evidence'),list) and len(review['evidence'])>0
  terminal['continuationReview']=review
  (BASE/'batch-progress.json').write_text(json.dumps(progress,ensure_ascii=False,indent=2)+'\n')
 except Exception as error:
  print(json.dumps({'event':'stopped','ordinal':ordinal,'error':str(error),'exitCode':code,'privateEvidenceDirectory':str(private)}),flush=True);raise
print(json.dumps({'event':'complete','count':len(progress),'passed':sum(x['ok'] for x in progress)}),flush=True)

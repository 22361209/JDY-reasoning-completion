import importlib.util,json,pathlib,datetime,time,sys,re,stat
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a126-20261019-1801');E=O/'evidence'
s=importlib.util.spec_from_file_location('protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
start=time.monotonic();spec=p.read(O/'EXECUTION-SPEC.json');run=spec['runId'];outer=p.read(E/'A126-OUTER-RESULT.json');life=outer['lifecycle'];p.require(life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_NOT_CLOSED')
f=p.read(O/'SOURCE-FREEZE.json');p.require(f['task']=='A126' and f['runId']==run,'FREEZE_BINDING')
for row in f['files']:
 q=pathlib.Path(row['path']);p.require(str(q.resolve())==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
original=p.original();current=p.inventory();baseline=p.read(E/'NATIVE-BASELINE.json')['inventory'];add={k:sorted(set(current[k])-set(baseline[k])) for k in baseline};old=all(set(baseline[k]).issubset(current[k]) for k in baseline);p.require(old,'PREEXISTING_RESOURCE_CHANGED')
ports=[]
for n in [18426,15426,54426,63426]:
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
runDir=pathlib.Path('/private/tmp/a126-'+run);private=[]
for relative in ['private/actor-hashes.json','private/login-credentials.txt','private/native-input.json','main/backend.properties']:
 q=runDir/relative
 if q.exists():
  t=q.lstat();private.append({'relative':relative,'exists':True,'regular':stat.S_ISREG(t.st_mode),'symlink':stat.S_ISLNK(t.st_mode),'mode':stat.S_IMODE(t.st_mode),'uid':t.st_uid,'links':t.st_nlink})
 else:private.append({'relative':relative,'exists':False})
clean=current==baseline and all(x['closed'] for x in ports) and all(not x['exists'] for x in private)
out={'task':'A126','ordinal':107,'runId':run,'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'frozenFilesVerified':len(f['files']),'inventory':current,'counts':{k:len(v) for k,v in current.items()},'inventoryExactlyBaseline':current==baseline,'preexistingResourcesPreserved':old,'oldUnknownCleared':False,'additions':add,'ports':ports,'privateFileMetadata':private,'ownedResourcesAndCredentialsRemoved':clean,'databaseContentRead':False,'privateContentRead':False,'nativeMutations':0,'outerPin':p.pin(E/'A126-OUTER-RESULT.json'),'postflightSourcePin':p.pin(pathlib.Path(__file__).resolve()),'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-start}
p.write(E/'POSTFLIGHT.json',out)
directory=runDir/'project/verification';leafs=[]
if directory.is_dir():
 for q in directory.iterdir():
  if re.fullmatch(r'a126-sales-daily-usability-[0-9]{14}-'+re.escape(run[:8])+r'\.json',q.name):leafs.append(q)
p.require(len(leafs)<=1,'PUBLIC_LEAF_RESULT_AMBIGUOUS')
if leafs:
 q=leafs[0];leaf=p.read(q);data=leaf.get('data',{});flows=['mainFlow','partialFlow','fullyNoticedPendingShipment','noticeDraftAndGroupedAuditGuard','closeRemaining','redReverse','freeze','void','permissions','pageUsability'];assertions=leaf.get('assertions',[])
 finite={'task':'A126','ordinal':107,'runId':run,'originalResultPin':p.pin(q),'ok':leaf.get('ok') is True,'flowPresence':[{'flow':k,'present':isinstance(data.get(k),dict)} for k in flows],'assertions':len(assertions),'assertionsAllPassed':bool(assertions) and all(a.get('ok') is True for a in assertions),'screenshotPins':[],'failurePresent':isinstance(leaf.get('failure'),dict),'cleanupSuccess':leaf.get('cleanup',{}).get('success') is True,'cleanupPhaseCount':len(leaf.get('cleanup',{}).get('phases',[])),'rawRowsExported':False,'privateContentRead':False}
 for name in leaf.get('screenshots',[]):
  p.require(isinstance(name,str) and re.fullmatch(r'verification/playwright/a126-(sales-order-list|delivery-notice-list|sales-out-list)-[0-9]{14}-'+re.escape(run[:8])+r'\.png',name),'SCREENSHOT_PATH_REFUSED');finite['screenshotPins'].append(p.pin(runDir/'project'/name))
 p.write(E/'ORIGINAL-LEAF-FINITE.json',finite)
else:p.write(E/'ORIGINAL-LEAF-FINITE.json',{'task':'A126','ordinal':107,'runId':run,'originalResultExists':False,'wholeOrdinalAccepted':False,'privateContentRead':False})
print(json.dumps({k:out[k] for k in ['frozenFilesVerified','preexistingResourcesPreserved','counts','inventoryExactlyBaseline','ownedResourcesAndCredentialsRemoved','additions','ports']}))

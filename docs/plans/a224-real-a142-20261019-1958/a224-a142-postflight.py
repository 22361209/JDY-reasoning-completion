import datetime,importlib.util,json,os,pathlib,re,stat,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a142.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence'
s=importlib.util.spec_from_file_location('protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
start=time.monotonic();spec=p.read(O/'EXECUTION-SPEC.json');run=spec['runId'];root=pathlib.Path('/private/tmp/a142-'+run);outer=p.read(E/'A142-OUTER-RESULT.json');life=outer['lifecycle']
p.require(life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_CLOSURE_UNKNOWN')
freeze=p.read(O/'SOURCE-FREEZE.json')
for row in freeze['files']:
 q=pathlib.Path(row['path']);p.require(str(q.resolve())==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
original=p.original();baseline=p.read(E/'NATIVE-BASELINE.json')['inventory'];current=p.inventory();p.require(all(set(baseline[k]).issubset(current[k]) for k in baseline),'PREEXISTING_NATIVE_CHANGED')
additions={k:sorted(set(current[k])-set(baseline[k])) for k in baseline};ports=[]
for n in [18442,15442,54442,63442]:
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
private=[]
for relative in ['private/actor-hashes.json','private/login-credentials.txt','private/seed-login-credentials.txt','private/native-input.json','main/backend.properties']:
 q=root/relative
 if os.path.lexists(q):
  t=q.lstat();private.append({'relative':relative,'exists':True,'regular':stat.S_ISREG(t.st_mode),'symlink':stat.S_ISLNK(t.st_mode),'mode':stat.S_IMODE(t.st_mode),'uid':t.st_uid,'links':t.st_nlink})
 else:private.append({'relative':relative,'exists':False})
owner=root/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';ownerMeta={'exists':False}
if os.path.lexists(owner):
 t=owner.lstat();bound=p.read(E/'OWNER-PAYLOAD-PREFLIGHT.json')['utf8BytesUpperBound'];ownerMeta={'exists':True,'regular':stat.S_ISREG(t.st_mode),'symlink':stat.S_ISLNK(t.st_mode),'mode':stat.S_IMODE(t.st_mode),'uid':t.st_uid,'links':t.st_nlink,'bytes':t.st_size,'withinGuardLimit':t.st_size<=1048576,'withinProjectedUpperBound':t.st_size<=bound,'contentRead':False}
browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
clean=current==baseline and all(x['closed'] for x in ports) and all(not x['exists'] for x in private) and browsers==0
out={'task':'A142','ordinal':121,'runId':run,'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'frozenFilesVerified':len(freeze['files']),'inventory':current,'counts':{k:len(v) for k,v in current.items()},'inventoryExactlyBaseline':current==baseline,'preexistingResourcesPreserved':True,'oldUnknownCleared':False,'additions':additions,'ports':ports,'privateFileMetadata':private,'ownerFileMetadataOnly':ownerMeta,'ownedResourcesAndCredentialsRemoved':clean,'nativeTestBrowserProcesses':browsers,'databaseContentRead':False,'privateContentRead':False,'nativeMutations':0,'outerPin':p.pin(E/'A142-OUTER-RESULT.json'),'postflightSourcePin':p.pin(pathlib.Path(__file__).resolve()),'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-start}
p.write(E/'POSTFLIGHT.json',out)
leaf=root/'project/verification'/('a142-sales-return-regression-'+run+'.json')
if leaf.is_file():
 v=p.read(leaf);contract=p.read(R/'tools/a224-a119-java-config-recovery/next-a142-execution/contract.json');a=v.get('assertions',[]);failure=v.get('failure');code=failure.get('code') if isinstance(failure,dict) else None
 if not isinstance(code,str) or not re.fullmatch('[A-Z][A-Z0-9_]{0,127}',code):code=None
 finite={'task':'A142','ordinal':121,'runId':run,'originalResultPin':p.pin(leaf),'ok':v.get('ok') is True,'coverage':[{'group':k,'passed':v.get('coverage',{}).get(k) is True} for k in contract['groups']],'assertionCount':len(a),'assertionRecordsSuccessful':bool(a) and all(isinstance(x,dict) and isinstance(x.get('message'),str) and bool(x['message']) for x in a),'failurePresent':isinstance(failure,dict),'controlledFailureCode':code,'businessRestored':v.get('cleanup',{}).get('businessRestored') is True,'tenantReplayAccepted':v.get('ownedAccountSet',{}).get('ok') is True,'screenshotPins':[],'rawRowsExported':False,'privateContentRead':False}
 expected=['verification/a142-sales-return/'+run+'/screenshots/a142-sales-return-1366x768-'+run+'.png','verification/a142-sales-return/'+run+'/screenshots/a142-sales-return-list-1920x1080-'+run+'.png']
 for name in v.get('screenshots',[]):
  p.require(name in expected,'SCREENSHOT_PATH_REFUSED');finite['screenshotPins'].append(p.pin(root/'project'/name))
 p.write(E/'ORIGINAL-LEAF-FINITE.json',finite)
else:p.write(E/'ORIGINAL-LEAF-FINITE.json',{'task':'A142','ordinal':121,'runId':run,'originalResultExists':False,'wholeOrdinalAccepted':False,'privateContentRead':False})
print(json.dumps({k:out[k] for k in ['frozenFilesVerified','preexistingResourcesPreserved','counts','inventoryExactlyBaseline','ownedResourcesAndCredentialsRemoved','additions','ports','ownerFileMetadataOnly']}))

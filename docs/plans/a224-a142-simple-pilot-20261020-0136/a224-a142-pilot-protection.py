import datetime,hashlib,importlib.util,json,os,pathlib,stat,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a142-simple-pilot.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence'
s=importlib.util.spec_from_file_location('readonly_protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
spec=p.read(O/'EXECUTION-SPEC.json');run=spec['runId'];proposal=p.read(pathlib.Path(spec['proposalPin']['path']));root=pathlib.Path(proposal['runDir']);start=time.monotonic()
def freeze():
 p.require(public_pin(O/'SOURCE-FREEZE.json')==spec['sourceFreezePin'],'FREEZE_SPEC_PIN');v=p.read(O/'SOURCE-FREEZE.json')
 for row in v['files']:
  q=pathlib.Path(row['path']);p.require(str(q.resolve())==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
 return len(v['files'])
def ports():
 out=[]
 for n in proposal['ports'].values():
  q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');out.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
 return out
def browsers():return sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
def public_pin(q):v=p.pin(q);return {k:v[k] for k in ['path','sha256','bytes']}
mode=sys.argv[1];p.require(mode in ['baseline','ready','postflight'],'MODE_REFUSED')
original=p.original();count=freeze();inventory=p.inventory();portstate=ports();cft=browsers()
if mode in ['baseline','ready']:
 previous=pathlib.Path(C['priorPostflight']) if mode=='baseline' else E/'NATIVE-BASELINE.json'
 p.require(inventory==p.read(previous)['inventory'],'NATIVE_BASELINE_DRIFT');p.require({k:len(v) for k,v in inventory.items()}==C['expectedNativeCounts'],'COUNT_DRIFT')
 p.require(all(r['closed'] for r in portstate) and cft==0,'PORT_OR_BROWSER_BUSY')
 previous_outer=p.read(pathlib.Path(C['priorPostflight']).parent/'A136-OUTER-RESULT.json');life=previous_outer['lifecycle'];p.require(life['closed'] and life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PREVIOUS_A136_NOT_CLOSED')
 for q in [root,pathlib.Path(proposal['claimDirectory']),O/'.private-a142-stdout',O/'.private-a142-stderr',E/'A142-ATTEMPT.json',E/'A142-RESULT.json',E/'A142-OUTER-RESULT.json']:p.require(not os.path.lexists(q),'ATTEMPT_ALREADY_CONSUMED')
 p.require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'],'BASE_HEAD_DRIFT')
 p.require(not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'INDEX_NOT_EMPTY')
 if mode=='baseline':
  out={'task':'A142','runId':run,'status':'READONLY_BASELINE_READY','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'ports':portstate,'nativeTestBrowserProcesses':cft,'frozenFilesVerified':count,'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'actualRuns':0,'oldUnknownCleared':False,'sourcePin':public_pin(pathlib.Path(__file__).resolve()),'elapsedSeconds':time.monotonic()-start};p.write(E/'NATIVE-BASELINE.json',out)
 else:
  quote='有个要求，这些任务里，登陆或者输入密码由你来操作。'
  out={'task':'A142','mode':spec['mode'],'runId':run,'status':'CODEX_READY','source':'DIRECT_USER_AUTHORIZATION','userProvided':False,'operator':'codex','directUserAuthorization':True,'sourceThreadId':'01a14f64-c52e-7d11-96f6-f733ca3e6453','userMessageId':'sha256:'+hashlib.sha256(quote.encode()).hexdigest(),'userMessageIdKind':'content-sha256-not-server-id','authorizationQuote':quote,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'nativeBaselineReverified':True,'original6343Reverified':True,'frozenFilesReverified':count,'nativeTestBrowserProcesses':cft,'passwordSubmissionByTool':True,'humanReadinessClaim':False};p.write(E/'A142-READY.json',out)
else:
 outer=p.read(E/'A142-OUTER-RESULT.json');life=outer['lifecycle'];p.require(life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'PROCESS_CLOSURE_UNKNOWN');before=p.read(E/'NATIVE-BASELINE.json')['inventory'];p.require(all(set(before[k]).issubset(inventory[k]) for k in before),'PREEXISTING_NATIVE_CHANGED')
 additions={k:sorted(set(inventory[k])-set(before[k])) for k in before};private=[]
 for rel in ['private/actor-hashes.json','private/login-credentials.txt','private/seed-login-credentials.txt','private/native-input.json','main/backend.properties']:
  q=root/rel
  if os.path.lexists(q):
   st=q.lstat();private.append({'relative':rel,'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink})
  else:private.append({'relative':rel,'exists':False})
 owner=root/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';meta={'exists':False}
 if os.path.lexists(owner):
  st=owner.lstat();bound=p.read(E/'OWNER-PAYLOAD-PREFLIGHT.json')['utf8BytesUpperBound'];meta={'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'bytes':st.st_size,'withinOriginalLimit':st.st_size<=1048576,'withinProjection':st.st_size<=bound,'contentRead':False}
 clean=inventory==before and all(x['closed'] for x in portstate) and all(not x['exists'] for x in private) and cft==0
 out={'task':'A142','ordinal':121,'mode':spec['mode'],'runId':run,'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'inventoryExactlyBaseline':inventory==before,'preexistingResourcesPreserved':True,'oldUnknownCleared':False,'additions':additions,'ports':portstate,'privateFileMetadata':private,'ownerFileMetadataOnly':meta,'ownedResourcesAndCredentialsRemoved':clean,'nativeTestBrowserProcesses':cft,'frozenFilesVerified':count,'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-start};p.write(E/'POSTFLIGHT.json',out)
print(json.dumps({k:out[k] for k in ['task','runId','status','counts','ports','frozenFilesVerified','observedAt','ownedResourcesAndCredentialsRemoved','elapsedSeconds'] if k in out}))

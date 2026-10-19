import datetime,hashlib,importlib.util,json,os,pathlib,stat,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-r3.json').read_text());O=pathlib.Path(C['outputRoot']);E=O/'evidence';s=importlib.util.spec_from_file_location('fixed_original_protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p);plan=p.read(E/'A105-PLAN.json');run=plan['runId'];root=pathlib.Path(plan['runDir']);start=time.monotonic()
def freeze():
 v=p.read(O/'SOURCE-FREEZE.json')
 for row in v['files']:
  q=pathlib.Path(row['path']);p.require(str(q.resolve())==row['realpath']==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
 return len(v['files'])
def ports():
 out=[]
 for n in plan['ports'].values():
  q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');out.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
 return out
def browsers():return sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
mode=sys.argv[1];p.require(mode in ['baseline','ready','postflight'],'MODE');original=p.original();count=freeze();inventory=p.inventory();portstate=ports();cft=browsers()
if mode in ['baseline','ready']:
 previous=pathlib.Path(C['priorPostflight']) if mode=='baseline' else E/'NATIVE-BASELINE.json';p.require(inventory==p.read(previous)['inventory'],'NATIVE_BASELINE_DRIFT');p.require({k:len(v) for k,v in inventory.items()}=={'containers':31,'volumes':31,'networks':16},'COUNT_DRIFT');p.require(all(x['closed'] for x in portstate) and cft==0,'PORT_OR_BROWSER_BUSY')
 for q in [root,pathlib.Path(plan['privateRoot']),pathlib.Path(plan['claimDirectory']),O/'.private-a105-stdout',O/'.private-a105-stderr',E/'A105-OUTER-ATTEMPT.json',E/'A105-OUTER-EXECUTION.json',E/'A105-EXECUTION-RESULT.json',E/'A105-NODE-PROCESS-IDENTITY.json']:p.require(not os.path.lexists(q),'ATTEMPT_ALREADY_CONSUMED')
 p.require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'] and not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'GIT_BASE_OR_INDEX_DRIFT')
 if mode=='baseline':
  out={'task':'A105','runId':run,'status':'READONLY_BASELINE_READY','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'ports':portstate,'nativeTestBrowserProcesses':cft,'frozenFilesVerified':count,'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'actualRuns':0,'oldUnknownCleared':False,'elapsedSeconds':time.monotonic()-start};p.write(E/'NATIVE-BASELINE.json',out)
 else:
  out={'task':'A105','runId':run,'status':'CODEX_OPERATOR_READY','source':'DIRECT_USER_AUTHORIZATION','operator':'codex','userProvided':False,'authenticationMethod':'normal-ui-password','userInstructionsSha256':plan['operatorAuthorization']['sha256'],'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'nativeBaselineReverified':True,'original6343Reverified':True,'frozenFilesReverified':count,'passwordSubmissionByTool':True,'humanReadinessClaim':False};p.write(E/'A105-READY.json',out)
else:
 outer=p.read(E/'A105-OUTER-EXECUTION.json');p.require(outer['childClosed'] is True,'CHILD_NOT_CLOSED');identity=p.read(E/'A105-NODE-PROCESS-IDENTITY.json');q=p.command(['/usr/bin/pgrep','-g',str(identity['pgid'])]);group=q.returncode==1 and not q.stdout.strip();p.require(group,'NODE_GROUP_NOT_EMPTY');q=p.command(['/usr/sbin/lsof','-nP',str(O/'.private-a105-stdout'),str(O/'.private-a105-stderr')]);fdclosed=q.returncode==1 and not q.stdout.strip();p.require(fdclosed,'OUTPUT_DESCRIPTORS_NOT_CLOSED')
 before=p.read(E/'NATIVE-BASELINE.json')['inventory'];p.require(all(set(before[k]).issubset(inventory[k]) for k in before),'PREEXISTING_NATIVE_CHANGED');additions={k:sorted(set(inventory[k])-set(before[k])) for k in before};private=[]
 for q in [pathlib.Path(plan['privateRoot'])/'login-credentials.json',pathlib.Path(plan['privateRoot'])/'database.password',root/'private/a105-initial-hash.json',root/'a105/backend.properties']:
  if os.path.lexists(q):
   st=q.lstat();private.append({'path':str(q),'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink})
  else:private.append({'path':str(q),'exists':False})
 owner=root/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';meta={'exists':False}
 if os.path.lexists(owner):
  st=owner.lstat();bound=p.read(E/'OWNER-PAYLOAD-PREPARATION.json')['ownerSerialization']['utf8Bytes'];meta={'exists':True,'bytes':st.st_size,'withinOriginalLimit':st.st_size<=1048576,'withinProjection':st.st_size<=bound,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'contentRead':False}
 dirs=[{'path':str(q),'absent':not os.path.lexists(q)} for q in [pathlib.Path(plan['privateRoot']),root/'a105']];clean=inventory==before and all(x['closed'] for x in portstate) and all(not x['exists'] for x in private) and all(x['absent'] for x in dirs) and cft==0
 out={'task':'A105','ordinal':93,'runId':run,'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'inventoryExactlyBaseline':inventory==before,'preexistingResourcesPreserved':True,'oldUnknownCleared':False,'additions':additions,'ports':portstate,'privateFileMetadata':private,'privateDirectoryMetadata':dirs,'ownerFileMetadataOnly':meta,'ownedResourcesAndCredentialsRemoved':clean,'nodeProcessGroupEmpty':group,'outputDescriptorsClosed':fdclosed,'nativeTestBrowserProcesses':cft,'frozenFilesVerified':count,'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-start};p.write(E/'POSTFLIGHT.json',out)
print(json.dumps({k:out[k] for k in ['task','runId','status','counts','ports','frozenFilesVerified','observedAt','ownedResourcesAndCredentialsRemoved','elapsedSeconds'] if k in out}))

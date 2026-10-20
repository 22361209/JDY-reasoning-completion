"""A105 fixed short/full readiness and postflight; public metadata only."""
import datetime,hashlib,importlib.util,json,os,pathlib,stat,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a105-contract-execution-r4.json').read_text());O=pathlib.Path(C['outputRoot'])
s=importlib.util.spec_from_file_location('readonly_protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
mode,phase=sys.argv[1:];p.require(mode in ['short','full'] and phase in ['baseline','ready','postflight'],'MODE')
A=O/('short' if mode=='short' else 'original');E=A/'evidence';spec=p.read(A/'EXECUTION-SPEC.json');proposal=p.read(pathlib.Path(spec['proposalPin']['path']));run=spec['runId'];root=pathlib.Path(proposal['runDir']);began=time.monotonic()
def public_pin(q):
 v=p.pin(q);return {k:v[k] for k in ['path','sha256','bytes']}
p.require(public_pin(A/'SOURCE-FREEZE.json')==spec['sourceFreezePin'],'FREEZE_SPEC')
freeze=p.read(A/'SOURCE-FREEZE.json')
for row in freeze['files']:
 q=pathlib.Path(row['path']);p.require(str(q.resolve())==row['realpath']==str(q) and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FROZEN_DRIFT')
original=p.original();inventory=p.inventory();ports=[]
for n in proposal['ports'].values():
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
if phase in ['baseline','ready']:
 if mode=='full':
  short_review=p.read(O/'short/evidence/ACTUAL-REVIEW.json');short_post=p.read(O/'short/evidence/POSTFLIGHT.json')
  p.require(all(short_review.get(k) is True for k in ['recordAccepted','driverUsableAccepted','fullBusinessRestorationAccepted','resourceCleanupAccepted','nextPhaseApproved']),'SHORT_PREDECESSOR_NOT_ACCEPTED')
  p.require(short_post.get('inventoryExactlyBaseline') is True and short_post.get('ownedResourcesAndCredentialsRemoved') is True,'SHORT_PREDECESSOR_NOT_CLEAN')
 prior=pathlib.Path(C['priorPostflight']) if mode=='short' else O/'short/evidence/POSTFLIGHT.json'
 before=p.read(prior)['inventory'] if phase=='baseline' else p.read(E/'NATIVE-BASELINE.json')['inventory']
 p.require(inventory==before and {k:len(v) for k,v in inventory.items()}==C['expectedNativeCounts'],'BASELINE_DRIFT')
 p.require(all(x['closed'] for x in ports) and browsers==0,'PORT_OR_BROWSER_BUSY')
 for q in [root,pathlib.Path(proposal['privateRoot']),pathlib.Path(proposal['claimDirectory']),A/'.private-a105-stdout',A/'.private-a105-stderr',E/'A105-OUTER-ATTEMPT.json',E/'A105-EXECUTION-RESULT.json',E/'A105-OUTER-RESULT.json']:p.require(not os.path.lexists(q),'ATTEMPT_CONSUMED')
 p.require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'],'HEAD_DRIFT')
 p.require(not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'INDEX_NOT_EMPTY')
 if phase=='baseline':
  v={'task':'A105','mode':mode,'runId':run,'status':'READONLY_BASELINE_READY','at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'ports':ports,'nativeTestBrowserProcesses':browsers,'frozenFilesVerified':len(freeze['files']),'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'actualRuns':0,'oldUnknownCleared':False}
  p.write(E/'NATIVE-BASELINE.json',v)
 else:
  quote='有个要求，这些任务里，登陆或者输入密码由你来操作。'
  v={'task':'A105','mode':mode,'runId':run,'status':'CODEX_OPERATOR_READY','operator':'codex','authenticationMethod':'normal-ui-password','userInstructionsSha256':proposal['operatorAuthorization']['sha256'],'source':'DIRECT_USER_AUTHORIZATION','userProvided':False,'directUserAuthorization':True,'sourceThreadId':'01a14f64-c52e-7d11-96f6-f733ca3e6453','userMessageId':'sha256:'+hashlib.sha256(quote.encode()).hexdigest(),'userMessageIdKind':'content-sha256-not-server-id','authorizationQuote':quote,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'nativeBaselineReverified':True,'original6343Reverified':True,'frozenFilesReverified':len(freeze['files']),'passwordSubmissionByTool':True,'humanReadinessClaim':False}
  p.write(E/'A105-READY.json',v)
else:
 life=p.read(E/'A105-OUTER-RESULT.json')['lifecycle'];p.require(all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed']),'PROCESS_NOT_CLOSED')
 before=p.read(E/'NATIVE-BASELINE.json')['inventory'];p.require(all(set(before[k]).issubset(inventory[k]) for k in before),'OLD_RESOURCE_CHANGED')
 private=[]
 for q in [pathlib.Path(proposal['privateRoot'])/'login-credentials.json',pathlib.Path(proposal['privateRoot'])/'database.password',root/'private/a105-initial-hash.json',root/'a105/backend.properties']:
  if os.path.lexists(q):
   st=q.lstat();private.append({'path':str(q),'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'contentRead':False})
  else:private.append({'path':str(q),'exists':False})
 owner=root/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';metadata={'exists':False}
 if os.path.lexists(owner):
  st=owner.lstat();upper=p.read(E/'OWNER-PAYLOAD-PREFLIGHT.json')['utf8BytesUpperBound'];metadata={'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'bytes':st.st_size,'withinOriginalLimit':st.st_size<=1048576,'withinProjection':st.st_size<=upper,'contentRead':False}
 clean=inventory==before and all(x['closed'] for x in ports) and not browsers and all(not x['exists'] for x in private)
 v={'task':'A105','ordinal':93,'mode':mode,'runId':run,'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'inventoryExactlyBaseline':inventory==before,'preexistingResourcesPreserved':True,'oldUnknownCleared':False,'additions':{k:sorted(set(inventory[k])-set(before[k])) for k in before},'ports':ports,'privateFileMetadata':private,'ownerFileMetadataOnly':metadata,'ownedResourcesAndCredentialsRemoved':clean,'nativeTestBrowserProcesses':browsers,'frozenFilesVerified':len(freeze['files']),'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'wholeOrdinalAccepted':False}
 p.write(E/'POSTFLIGHT.json',v)
v['elapsedSeconds']=time.monotonic()-began
print(json.dumps({k:v[k] for k in ['task','mode','runId','status','counts','frozenFilesVerified','observedAt','ownedResourcesAndCredentialsRemoved','elapsedSeconds'] if k in v}))

import datetime,json,os,pathlib,stat,importlib.util,sys
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');C=json.loads(pathlib.Path('/private/tmp/a224-current-a220-full.json').read_text());O=pathlib.Path(C['outputRoot']);mode,phase=sys.argv[1:];assert mode in C['modes'] and phase in ['baseline','ready','postflight'];M=C['modes'][mode];A=pathlib.Path(M['reportingRoot']);E=A/'evidence'
s=importlib.util.spec_from_file_location('readonly_protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
def pin(q):return {k:v for k,v in p.pin(pathlib.Path(q)).items() if k in ['path','sha256','bytes']}
spec=p.read(A/'EXECUTION-SPEC.json');proposal=p.read(pathlib.Path(M['proposalPath']));freeze=p.read(A/'SOURCE-FREEZE.json');p.require(pin(A/'SOURCE-FREEZE.json')==spec['sourceFreezePin'],'FREEZE_SPEC')
for row in freeze['files']:
 q=pathlib.Path(row['path']);p.require(str(q.resolve())==row['realpath'] and p.sha(q)==row['sha256'] and q.stat().st_size==row['bytes'],'FREEZE_DRIFT')
original=p.original();inv=p.inventory();ports=[]
for n in C['ports'].values():
 q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);p.require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
if phase in ['baseline','ready']:
 before=p.read(O/'evidence/PREPARATION-BASELINE.json')['inventory'] if phase=='baseline' else p.read(E/'NATIVE-BASELINE.json')['inventory'];p.require(inv==before and {k:len(x) for k,x in inv.items()}==C['expectedNativeCounts'] and all(x['closed'] for x in ports) and browsers==0,'BASELINE_DRIFT')
 if mode=='full':
  prev=pathlib.Path(C['qualifiedPrefixRoot']);review=p.read(prev/'evidence/ACTUAL-REVIEW.json');post=p.read(prev/'evidence/POSTFLIGHT.json');p.require(review['nextPhaseApproved'] is True and review['prefixAccepted'] is True and post['inventoryExactlyBaseline'] and post['ownedResourcesAndCredentialsRemoved'],'PREDECESSOR_NOT_QUALIFIED')
 for q in [pathlib.Path(proposal['runDir']),pathlib.Path(proposal['claimDirectory']),A/'.private-a220-stdout',A/'.private-a220-stderr',E/'A220-OUTER-ATTEMPT.json',E/'A220-RESULT.json',E/'A220-OUTER-RESULT.json']:p.require(not os.path.lexists(q),'ATTEMPT_CONSUMED')
 p.require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'] and not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'GIT_DRIFT')
 if phase=='baseline':p.write(E/'NATIVE-BASELINE.json',{'task':'A220','mode':mode,'runId':spec['runId'],'status':'READONLY_BASELINE_READY',**original,'inventory':inv,'counts':{k:len(x) for k,x in inv.items()},'ports':ports,'nativeTestBrowserProcesses':0,'frozenFilesVerified':len(freeze['files']),'actualRuns':0,'privateContentsRead':False})
 else:p.write(pathlib.Path(M['readyPath']),{'task':'A220','mode':mode,'runId':spec['runId'],'status':'CODEX_READY','operator':'codex','source':'DIRECT_USER_AUTHORIZATION','userProvided':False,'authorizationReference':C['authorizationPin'],'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'humanReadinessClaim':False,'normalUiOnly':True,'baselineReverified':True})
 v={'task':'A220','mode':mode,'phase':phase,'status':'READY','frozenFilesVerified':len(freeze['files'])}
else:
 life=p.read(E/'A220-OUTER-RESULT.json')['lifecycle'];p.require(all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed']),'PROCESS_NOT_CLOSED');before=p.read(E/'NATIVE-BASELINE.json')['inventory'];p.require(all(set(before[k]).issubset(inv[k]) for k in before),'OLD_RESOURCES_CHANGED')
 private=[]
 for q in [pathlib.Path(proposal['privateRoot'])/'native-input.json',pathlib.Path(proposal['privateRoot'])/'login-credentials.txt',pathlib.Path(proposal['privateRoot'])/'actor-hashes.json',pathlib.Path(proposal['runDir'])/'main/backend.properties']:
  if os.path.lexists(q):
   st=q.lstat();private.append({'path':str(q),'exists':True,'regular':stat.S_ISREG(st.st_mode),'symlink':stat.S_ISLNK(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'contentRead':False})
  else:private.append({'path':str(q),'exists':False})
 owner=pathlib.Path(proposal['runDir'])/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';ownerMeta={'exists':False}
 if os.path.lexists(owner):
  st=owner.lstat();ownerMeta={'exists':True,'bytes':st.st_size,'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'regular':stat.S_ISREG(st.st_mode),'links':st.st_nlink,'withinOriginal1MiB':st.st_size<=1048576,'withinForecast':st.st_size<=p.read(pathlib.Path(M['forecastPath']))['utf8BytesUpperBound'],'contentRead':False}
 clean=inv==before and all(x['closed'] for x in ports) and browsers==0 and all(not x['exists'] for x in private);v={'task':'A220','mode':mode,'runId':spec['runId'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':inv,'counts':{k:len(x) for k,x in inv.items()},'inventoryExactlyBaseline':inv==before,'preexistingResourcesPreserved':True,'additions':{k:sorted(set(inv[k])-set(before[k])) for k in before},'ports':ports,'privateFileMetadata':private,'ownerFileMetadataOnly':ownerMeta,'ownedResourcesAndCredentialsRemoved':clean,'nativeTestBrowserProcesses':browsers,'frozenFilesVerified':len(freeze['files']),'privateContentsRead':False,'databaseContentsRead':False,'nativeMutations':0,'wholeOrdinalAccepted':False,'oldUnknownCleared':False};p.write(E/'POSTFLIGHT.json',v)
print(json.dumps({k:v[k] for k in ['task','mode','phase','status','counts','frozenFilesVerified','ownedResourcesAndCredentialsRemoved'] if k in v}))

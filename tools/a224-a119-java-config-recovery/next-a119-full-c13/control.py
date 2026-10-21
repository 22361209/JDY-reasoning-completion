"""Fixed A119 approved-C complete normal+fault-only stage control; reuses reviewed process and protection utilities.

No private contents or inherited environment are read. Native entry and original
business assertions remain in the isolated existing A119 stage.
"""
import datetime,hashlib,importlib.util,json,os,pathlib,signal,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery'
def load(name,file):
 s=importlib.util.spec_from_file_location(name,file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
u=load('proven_fixed_process_utilities',T/'next-a142-execution-r5/launch.py')
p=load('original_readonly_protection',R/'tools/a224-a119-java-fresh/protection.py')
prior=load('proven_closed_process',pathlib.Path('/private/tmp/a224-a220-low-r-launch.py'))
C=u.json_read(pathlib.Path('/private/tmp/a224-current-a119-full-c13-execution.json'))
P=pathlib.Path(C['package']);O=pathlib.Path(C['outputRoot']);F=pathlib.Path(C['taskRoot']);prior.PACKAGE=P
def require(v,c='A119_CONTROL_REFUSED'):
 if not v:raise RuntimeError(c)
def pin(q):return u.pin(pathlib.Path(q))
def read(q):return u.json_read(pathlib.Path(q))
def put(q,v):u.put(pathlib.Path(q),v)
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def node_json(code,*args):
 q=u.subprocess.run([str(u.NODE),'--input-type=module','-e',code,*map(str,args)],env=u.environment(),capture_output=True,timeout=30)
 require(q.returncode==0 and len(q.stdout)<=1024*1024 and len(q.stderr)<=8192,'PUBLIC_PLAN_FAILED');return json.loads(q.stdout)
def prepare(mode):
 M=C['modes'][mode];A=pathlib.Path(M['root']);D=pathlib.Path(M['admission'])
 for key in ['priorCleanupReceiptPin','priorCleanupReviewPin']:u.check_pin(C[key])
 priorReceipt=read(C['priorCleanupReceiptPin']['path']);priorReview=read(C['priorCleanupReviewPin']['path'])
 require(priorReceipt['allFiveOwnedResourcesAbsent'] is True and priorReceipt['bothCredentialFilePathsAbsent'] is True and priorReview['cleanupCloseoutAccepted'] is True and priorReview['wholeOrdinalAccepted'] is False,'PRIOR_CLEANUP_CLOSED_REQUIRED')
 src=read(O/'evidence/RUNTIME-SOURCE-REVIEW.json');gate=read(O/'evidence/PURE-GATE-REVIEW.json')
 require(src['sourceAccepted'] is True and src['fullPreparationApproved'] is True and src['openP1']==src['openP2']==0 and all(gate[k] is True for k in ['recordAccepted','smallGateAccepted']) and gate['openP1']==gate['openP2']==0,'SOURCE_GATE_REQUIRED')
 manifest=read(P/'RUNTIME-PINS.json');external=read(P/'EXTERNAL-INPUTS.json')
 for x in manifest['files']+[external['jar']]+external['frontend']+external['runtimeFiles']:
  u.check_pin({k:x[k] for k in ['path','realpath','sha256','bytes'] if k in x})
 for x in external['frontend']:
  relative=x['relative'];q=pathlib.PurePosixPath(relative)
  require(type(relative) is str and relative==str(q) and not q.is_absolute() and '..' not in q.parts and relative not in ['','.'],'FRONTEND_RELATIVE_SCOPE')
 code="const f=await import('node:fs/promises'),m=await import(process.argv[1]);process.stdout.write(JSON.stringify(m.defineAssemblyProposal(JSON.parse(process.argv[2]))))"
 proposal=node_json(code,(P/'stage/scripts/future-initializer.mjs').as_uri(),json.dumps({'task':'A119_UI','runId':M['runId'],'mode':mode,'assemblyManifestSha256':pin(P/'RUNTIME-PINS.json')['sha256'],'externalInputsSha256':pin(P/'EXTERNAL-INPUTS.json')['sha256']}))
 require(proposal['mode']==mode and proposal['caseLabels']==['normal','fault'] and proposal['ports']==C['ports'],'PUBLIC_PLAN_SCOPE')
 put(M['proposalPath'],proposal)
 digest=node_json("const c=await import('node:crypto');process.stdout.write(JSON.stringify(c.createHash('sha256').update(JSON.stringify(JSON.parse(process.argv[1]))).digest('hex')))",json.dumps(proposal,ensure_ascii=False))
 authority=F/('NATIVE-'+mode.upper()+'-AUTHORIZATION.json');auth=read(authority);require(auth['mode']==mode and auth['nativeApproved'] is True and auth['normalUiPasswordApproved'] is True and auth['automaticApiLogin'] is False,'NATIVE_AUTH_REQUIRED')
 approval={'status':'APPROVED','approvalId':'a119-c13-'+mode+'-'+M['runId'],'task':'A119_UI','runId':M['runId'],'mode':mode,'scopeDigest':digest,'assemblyManifestSha256':proposal['assemblyManifestSha256'],'externalInputsSha256':proposal['externalInputsSha256'],'budget':proposal['budget'],'oneRun':True,'initialProvisioning':True,'automaticPasswordLogin':True,'passwordSubmissionByTool':True,'formalWrites':False,'originalClauses':False,'manualOriginalClauses':[],'claimDirectory':proposal['claimDirectory'],'executionMode':proposal['executionMode'],'operator':'codex','normalUiLogin':True,'originalForms':True,'humanReadyClaim':False,'authorizationReference':pin(authority)}
 put(M['approvalPath'],approval)
 pins=list(manifest['files']);copied=[];run=pathlib.Path(proposal['runDir']);project=run/'project'
 def copy_pin(x,to):return {'path':str(to),'realpath':str(to),'sha256':x['sha256']}
 for x in manifest['files']:
  q=pathlib.Path(x['path'])
  if str(q).startswith(str(P/'stage/project')+'/'):copied.append(copy_pin(x,project/q.relative_to(P/'stage/project')))
 copied.append(copy_pin(external['jar'],project/'backend.jar'))
 copied.extend(copy_pin(x,project/'frontend/dist'/x['relative']) for x in external['frontend'])
 control=next(x for x in manifest['files'] if x['path']==str(P/'stage/control/classes/FenceControl.class'))
 copied.append(copy_pin(control,run/'control/FenceControl.class'))
 pins.extend(external['runtimeFiles']);pins.extend(copied);pins.append({'path':str(run/'a119-ui/backend.properties'),'realpath':str(run/'a119-ui/backend.properties'),'sha256':'0'*64})
 owner={'acquiredAt':'0'*32,'artifactBaseline':None,'childDetachedSpawnLedger':None,'diagnosticError':'','latestPublication':None,'childPid':9999999999,'childProcessFingerprint':'0'*64,'childProcessGuardToken':'','childProcessLedger':[],'childScript':str(P/'stage/scripts/assembled-entry.mjs'),'executionBaseline':pins,'ownerRevision':1,'parentProcessFingerprint':'0'*64,'pid':9999999999,'requestFenceControlDigest':'0'*64,'requestFenceGeneration':0,'runId':M['runId'],'secretDir':'/tmp/jdy-erp-regression-suite.lock/private','state':'running-child','tier':'A119_UI','updatedAt':'0'*32,'userId':'0'*36,'username':'r_a119_normal_'+M['runId']}
 rendered=json.dumps(owner,ensure_ascii=False,separators=(',',':'))+'\n';utf8=len(rendered.encode());utf16=len(rendered.encode('utf-16-le'))//2
 forecast={'task':'A119_UI','mode':mode,'runId':M['runId'],'status':'PUBLIC_COMPLETE_OWNER_UPPER_BOUND','proposalPin':pin(M['proposalPath']),'manifestPin':pin(P/'RUNTIME-PINS.json'),'externalPin':pin(P/'EXTERNAL-INPUTS.json'),'ownerFields':len(owner),'executionBaselinePins':len(pins),'copiedPins':len(copied),'utf8BytesUpperBound':utf8,'javaUtf16UpperBound':utf16,'limitUnchanged':1048576,'withinOriginalLimits':max(utf8,utf16)<=1048576,'privateContentsRead':False,'nativeOperations':0}
 require(forecast['withinOriginalLimits'],'OWNER_OVER_ORIGINAL_LIMIT');put(M['forecastPath'],forecast)
 paths={pathlib.Path(x['path']) for x in manifest['files']+[external['jar']]+external['frontend']+external['runtimeFiles']}
 paths.update(q for q in P.rglob('*') if q.is_file());paths.update(F/n for n in ['TASK.json','CONTINUATION-AUTHORIZATION.json']);paths.add(authority);paths.update(q for q in (F/'evidence').glob('*.json') if q.is_file());paths.update(O/'evidence'/n for n in ['RUNTIME-SOURCE-REVIEW.json','PREPARATION-BASELINE.json','PURE-SOURCE-REVIEW.json','PURE-GATE-ATTEMPT.json','PURE-GATE-RESULT.json','PURE-GATE-REVIEW.json']);paths.update(pathlib.Path(M[n]) for n in ['proposalPath','approvalPath','forecastPath'])
 paths.update(pathlib.Path(C[k]['path']) for k in ['priorCleanupReceiptPin','priorCleanupReviewPin'])
 paths.update([pathlib.Path(__file__),pathlib.Path('/private/tmp/a224-current-a119-full-c13-execution.json'),pathlib.Path('/private/tmp/a224-a220-low-r-launch.py'),T/'next-a142-execution-r5/launch.py',T/'resume/runner.py',R/'tools/a224-a119-java-fresh/protection.py'])
 paths.update(q for q in F.glob('*-ADDENDUM.json') if q.is_file());paths.update(q for q in (O/'evidence').glob('PURE-*.json') if q.is_file())
 freeze={'task':'A119_UI','mode':mode,'runId':M['runId'],'createdAt':now(),'files':[{**pin(q),'realpath':str(q.resolve())} for q in sorted(paths)]};fp=A/'SOURCE-FREEZE.json';put(fp,freeze)
 spec={'task':'A119_UI','mode':mode,'runId':M['runId'],'status':'AUTHORIZED_SINGLE_ATTEMPT','proposalPin':pin(M['proposalPath']),'approvalPin':pin(M['approvalPath']),'sourceFreezePin':pin(fp),'entryPin':pin(P/'stage/scripts/assembled-entry.mjs'),'outputRoot':str(A),'readyPath':M['readyPath'],'preflightReviewPath':str(D/'FINAL-PREFLIGHT-REVIEW.json'),'maximumSeconds':1800}
 put(M['specPath'],spec);print(json.dumps({'mode':mode,'status':'PUBLIC_PLAN_PREPARED','ownerUpperBytes':utf8,'frozenFiles':len(freeze['files']),'nativeRuns':0}))
def check(mode,review_required=True):
 M=C['modes'][mode];S=read(M['specPath']);require(S['task']=='A119_UI' and S['mode']==mode and S['runId']==M['runId'] and S['outputRoot']==M['root'] and S['status']=='AUTHORIZED_SINGLE_ATTEMPT','SPEC_SCOPE')
 for key in ['proposalPin','approvalPin','sourceFreezePin','entryPin']:require(pin(S[key]['path'])==S[key],'SPEC_DRIFT')
 for row in read(S['sourceFreezePin']['path'])['files']:u.check_pin(row)
 require(S['entryPin']['path']==str(P/'stage/scripts/assembled-entry.mjs') and read(S['proposalPin']['path'])['ports']==C['ports'],'ENTRY_SCOPE')
 if review_required:
  rev=read(S['preflightReviewPath']);require(rev['actualRunApproved'] is True and rev['openP1']==rev['openP2']==0 and rev['specPin']==pin(M['specPath']),'REVIEW_REQUIRED')
 return M,S
def protect(mode,phase):
 M,S=check(mode,phase=='ready');A=pathlib.Path(M['root']);D=pathlib.Path(M['admission']);proposal=read(M['proposalPath']);original=p.original();inv=p.inventory();before=read(O/'evidence/PREPARATION-BASELINE.json')['inventory'] if phase=='baseline' else read(D/'NATIVE-BASELINE.json')['inventory']
 ports=[]
 for n in C['ports'].values():
  q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(n),'-sTCP:LISTEN','-Fp']);require(q.returncode in [0,1],'PORT_UNKNOWN');ports.append({'port':n,'closed':q.returncode==1 and not q.stdout.strip()})
 browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
 if phase in ['baseline','ready']:
  require(inv==before and {k:len(x) for k,x in inv.items()}==C['expectedNativeCounts'] and all(x['closed'] for x in ports) and browsers==0,'BASELINE_DRIFT')
  require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==C['baseCommit'] and not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'GIT_DRIFT')
  for q in [pathlib.Path(proposal['runDir']),pathlib.Path(proposal['claimDirectory']),A/'evidence',A/'.private-a220-stdout',A/'.private-a220-stderr',D/'OUTER-ATTEMPT.json',D/'OUTER-RESULT.json']:require(not os.path.lexists(q),'ATTEMPT_CONSUMED')
  if phase=='baseline':put(D/'NATIVE-BASELINE.json',{'task':'A119_UI','mode':mode,'runId':M['runId'],'at':now(),**original,'inventory':inv,'counts':{k:len(x) for k,x in inv.items()},'ports':ports,'nativeTestBrowserProcesses':browsers,'privateContentsRead':False,'nativeMutations':0})
  else:put(M['readyPath'],{'task':'A119_UI','mode':mode,'runId':M['runId'],'status':'CODEX_READY','observedAt':now(),'operator':'codex','source':'DIRECT_USER_AUTHORIZATION','userProvided':False,'humanReadinessClaim':False,'normalUiOnly':True,'baselineReverified':True})
 else:
  life=read(D/'OUTER-RESULT.json')['lifecycle'];require(all(life[k] for k in ['childClosed','processGroupEmpty','outputDescriptorsClosed']),'PROCESS_NOT_CLOSED');require(all(set(before[k])<=set(inv[k]) for k in before),'OLD_RESOURCES_CHANGED')
  metadata=[]
  for q in [pathlib.Path(proposal['runDir'])/n for n in ['private/login-credentials.json','a119-ui/backend.properties']]:
   if os.path.lexists(q):
    st=q.lstat();metadata.append({'path':str(q),'exists':True,'regular':stat.S_ISREG(st.st_mode),'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'links':st.st_nlink,'contentRead':False})
   else:metadata.append({'path':str(q),'exists':False})
  owner=pathlib.Path(proposal['runDir'])/'backend-tmp/jdy-erp-regression-suite.lock/owner.json';ownerMetadata={'exists':False}
  if os.path.lexists(owner):
   st=owner.lstat();ownerMetadata={'exists':True,'bytes':st.st_size,'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'regular':stat.S_ISREG(st.st_mode),'links':st.st_nlink,'withinOriginal1MiB':st.st_size<=1048576,'withinForecast':st.st_size<=read(M['forecastPath'])['utf8BytesUpperBound'],'contentRead':False}
  clean=inv==before and all(x['closed'] for x in ports) and browsers==0 and all(not x['exists'] for x in metadata)
  put(D/'POSTFLIGHT.json',{'task':'A119_UI','mode':mode,'runId':M['runId'],'at':now(),**original,'inventory':inv,'counts':{k:len(x) for k,x in inv.items()},'inventoryExactlyBaseline':inv==before,'preexistingResourcesPreserved':True,'additions':{k:sorted(set(inv[k])-set(before[k])) for k in before},'ports':ports,'privateFileMetadata':metadata,'ownerFileMetadataOnly':ownerMetadata,'ownedResourcesAndCredentialsRemoved':clean,'nativeTestBrowserProcesses':browsers,'privateContentsRead':False,'nativeMutations':0,'oldUnknownCleared':False})
 print(json.dumps({'task':'A119_UI','mode':mode,'phase':phase,'status':'OBSERVED','counts':{k:len(x) for k,x in inv.items()},'portsAllClosed':all(x['closed'] for x in ports),'nativeTestBrowserProcesses':browsers}))
def launch(mode):
 M,S=check(mode);A=pathlib.Path(M['root']);D=pathlib.Path(M['admission'])
 for tool in u.TOOLS:u.check_pin(tool)
 for n in ['.private-a220-stdout','.private-a220-stderr']:require(not os.path.lexists(A/n),'ATTEMPT_CONSUMED')
 ready=read(M['readyPath']);age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(ready['observedAt'])).total_seconds();require(ready['runId']==M['runId'] and ready['mode']==mode and ready['status']=='CODEX_READY' and ready['userProvided'] is False and 0<=age<=120,'READY_REQUIRED')
 put(D/'OUTER-ATTEMPT.json',{'task':'A119_UI','mode':mode,'runId':M['runId'],'at':now(),'attempts':1,'automaticRetry':False,'specPin':pin(M['specPath'])})
 def final():check(mode);require(0<=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(read(M['readyPath'])['observedAt'])).total_seconds()<=120,'READY_EXPIRED')
 # The proven supervisor opens fixed private files, closes group/FDs, and does
 # not inspect their contents. Its historical filename has no business meaning.
 def cancelled(_n,_frame):
  prior.CANCELLED=True
  raise u.Refused()
 handlers={n:signal.signal(n,cancelled) for n in [signal.SIGINT,signal.SIGTERM,signal.SIGHUP]}
 try:life=prior.run_process([str(u.NODE),'--experimental-vm-modules',S['entryPin']['path'],'--execute-approved-once',M['proposalPath'],M['approvalPath']],u.environment(),A,S['maximumSeconds'],final)
 finally:
  for n,handler in handlers.items():signal.signal(n,handler)
 put(D/'PROCESS-CLOSURE.json',{'task':'A119_UI','mode':mode,'runId':M['runId'],'lifecycle':life,'resultParsingNotStarted':True})
 records=[];collectionErrors=[]
 for name in ['first-failure.json','result.json','failure.json','closeout.json','business-result.json']:
  q=A/'evidence'/name
  if os.path.lexists(q):
   try:
    st=q.lstat();require(st.st_uid==os.getuid() and st.st_nlink==1 and stat.S_IMODE(st.st_mode)==0o600 and st.st_mtime_ns>=life['startedNs'],'PUBLIC_RESULT_IDENTITY');records.append(pin(q))
   except BaseException:collectionErrors.append({'record':name,'code':'PUBLIC_RESULT_IDENTITY_UNPROVEN'})
 out={'task':'A119_UI','mode':mode,'runId':M['runId'],'status':'PROCESS_CLOSED_AWAITING_INDEPENDENT_ORIGINAL_ASSERTION_REVIEW','lifecycle':life,'publicResultPins':records,'collectionErrors':collectionErrors,'originalWholeAccepted':False,'driverUsable':False,'privateContentsRead':False,'privateRawContentExported':False,'automaticRetries':0,'projectFullRuns':0};put(D/'OUTER-RESULT.json',out)
 print(json.dumps({'task':'A119_UI','mode':mode,'lifecycle':life,'publicRecords':len(records),'originalWholeAccepted':False}));return 0 if life['closed'] and life['exitCode']==0 and not life['failureCode'] else 1
if __name__=='__main__':
 try:
  os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==3,'ISOLATED_ENTRY');action,mode=sys.argv[1:];require(mode=='full' and set(C['modes'])=={'full'},'MODE_SCOPE')
  if action=='prepare':prepare(mode)
  elif action in ['baseline','ready','postflight']:protect(mode,action)
  elif action=='launch':sys.exit(launch(mode))
  else:require(False,'ACTION_SCOPE')
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A119_UI','status':'ROOT_CONTROL_REFUSED','originalWholeAccepted':False,'privateContentsRead':False}));sys.exit(1)

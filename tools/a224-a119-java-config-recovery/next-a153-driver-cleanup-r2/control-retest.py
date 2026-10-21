"""Fixed single A153 formal invocation and read-only closure; no business retry."""
import datetime,importlib.util,json,os,pathlib,signal,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery';P=T/'next-a153-driver-cleanup-r2'
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-retest-20261021-2032')
O=F/'execution';E=F/'evidence';RUN='aa90003b3cd04f7f8cd26e726ee53a71'
def load(name,q):
 s=importlib.util.spec_from_file_location(name,q);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
u=load('a153_existing_public_utilities',T/'next-a142-execution-r5/launch.py')
p=load('a153_original_readonly_protection',R/'tools/a224-a119-java-fresh/protection.py')
supervisor=load('a153_proven_process_supervisor',pathlib.Path('/private/tmp/a224-a220-low-r-launch.py'));supervisor.PACKAGE=P
def require(v,c='A153_CONTROL_REFUSED'):
 if not v:raise RuntimeError(c)
def read(q):return u.json_read(pathlib.Path(q))
def pin(q):return u.pin(pathlib.Path(q))
def put(q,v):u.put(pathlib.Path(q),v)
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def checked_pin(v):
 require(pin(v['path'])['sha256']==v['sha256'],'A153_PIN_DRIFT')
 if 'size' in v:require(pathlib.Path(v['path']).stat().st_size==v['size'],'A153_PIN_SIZE')
 if 'bytes' in v:require(pathlib.Path(v['path']).stat().st_size==v['bytes'],'A153_PIN_SIZE')
def check(review=True):
 s=read(F/'EXECUTION-SPEC.json');require(s['task']=='A153' and s['runId']==RUN and s['status']=='AUTHORIZED_SINGLE_ATTEMPT' and s['maximumSeconds']==1800 and s['processWaitSeconds']==1680,'A153_SPEC_SCOPE')
 for key in ['entryPin','approvedPlanPin','sourceFreezePin','authorizationPin']:require(pin(s[key]['path'])==s[key],'A153_SPEC_DRIFT')
 require(s['entryPin']['path']==str(P/'stage/scripts/a153-6e-closure-regression.mjs') and s['approvedPlanPin']['path']==str(F/'APPROVED-PLAN.json'),'A153_FIXED_ENTRY')
 freeze=read(s['sourceFreezePin']['path']);require(freeze['runId']==RUN and freeze['gitHead']==read(F/'TASK.json')['baseCommit'],'A153_FREEZE_SCOPE')
 for row in freeze['files']:checked_pin(row)
 for row in u.TOOLS:checked_pin(row)
 require(pathlib.Path(sys.executable).resolve()==u.PYTHON and os.path.realpath('/opt/homebrew/bin/docker')==str(u.DOCKER),'A153_TOOL_IDENTITY')
 require(p.checked(['/usr/bin/git','rev-parse','HEAD'],R)==freeze['gitHead'] and not p.checked(['/usr/bin/git','diff','--cached','--name-only'],R),'A153_GIT_DRIFT')
 if review:
  r=read(E/'FINAL-PREFLIGHT-REVIEW.json');require(r['actualRunApproved'] is True and r['openP1']==r['openP2']==0 and r['specPin']==pin(F/'EXECUTION-SPEC.json') and r['sourceFreezePin']==s['sourceFreezePin'],'A153_FINAL_INDEPENDENT_REVIEW_REQUIRED')
 return s
def observe():
 original=p.original();inv=p.inventory();ports=[]
 for port in [54281,63281,19280,16280,16281]:
  q=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(port),'-sTCP:LISTEN','-Fp']);require(q.returncode in [0,1],'A153_PORT_UNKNOWN');ports.append({'port':port,'closed':q.returncode==1 and not q.stdout.strip()})
 browsers=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines())
 return {**original,'inventory':inv,'counts':{k:len(v) for k,v in inv.items()},'ports':ports,'nativeTestBrowserProcesses':browsers}
def unused():
 for q in [E/'OUTER-ATTEMPT.json',E/'OUTER-RESULT.json',P/'evidence/run-claims'/ (RUN+'.json'),pathlib.Path('/private/tmp/a153-'+RUN),pathlib.Path('/private/tmp/a153-evidence-'+RUN),P/'actual'/RUN,P/'evidence'/('ACTUAL-'+RUN+'-RESULT.json'),P/'evidence'/('ACTUAL-'+RUN+'-FAILURE.json'),O/'.private-a220-stdout',O/'.private-a220-stderr']:
  require(not os.path.lexists(q),'A153_ATTEMPT_OR_SCENE_EXISTS')
def prepare():
 s={'task':'A153','runId':RUN,'status':'AUTHORIZED_SINGLE_ATTEMPT','maximumSeconds':1800,'processWaitSeconds':1680,'shutdownReserveSeconds':120,'entryPin':pin(P/'stage/scripts/a153-6e-closure-regression.mjs'),'approvedPlanPin':pin(F/'APPROVED-PLAN.json'),'sourceFreezePin':pin(F/'SOURCE-FREEZE.json'),'authorizationPin':pin(F/'AUTHORIZATION.json'),'outputRoot':str(O),'preflightReviewPath':str(E/'FINAL-PREFLIGHT-REVIEW.json'),'readyPath':str(E/'READY.json')}
 put(F/'EXECUTION-SPEC.json',s);check(False);unused();v=observe();before=read(E/'PREPARATION-BASELINE.json')
 require(v['inventory']==before['inventory'] and all(x['closed'] for x in v['ports']) and v['nativeTestBrowserProcesses']==0,'A153_BASELINE_DRIFT')
 put(E/'NATIVE-BASELINE.json',{'task':'A153','runId':RUN,'at':now(),**v,'privateContentsRead':False,'nativeMutations':0})
 print(json.dumps({'status':'FORMAL_SPEC_AND_BASELINE_PREPARED','formalRuns':0,'priorAccepted':13,'counts':v['counts']}))
def ready():
 check();unused();v=observe();require(v['inventory']==read(E/'NATIVE-BASELINE.json')['inventory'] and all(x['closed'] for x in v['ports']) and v['nativeTestBrowserProcesses']==0,'A153_READY_BASELINE_DRIFT')
 put(E/'READY.json',{'task':'A153','runId':RUN,'at':now(),'status':'CODEX_READY','operator':'codex','userProvided':False,'normalUiOnly':True,'source':'DIRECT_USER_AUTHORIZATION'})
 print(json.dumps({'status':'CODEX_READY','formalRuns':0}))
def check_ready():
 r=read(E/'READY.json');age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(r['at'])).total_seconds();require(r['runId']==RUN and r['status']=='CODEX_READY' and r['operator']=='codex' and r['userProvided'] is False and 0<=age<=120,'A153_READY_EXPIRED')
def launch():
 s=check();check_ready();unused();put(E/'OUTER-ATTEMPT.json',{'task':'A153','runId':RUN,'at':now(),'attempts':1,'automaticRetry':False,'specPin':pin(F/'EXECUTION-SPEC.json')})
 def final():check();check_ready()
 def cancel(_n,_f):supervisor.CANCELLED=True;raise u.Refused()
 handlers={n:signal.signal(n,cancel) for n in [signal.SIGINT,signal.SIGTERM,signal.SIGHUP]}
 try:life=supervisor.run_process([str(u.NODE),s['entryPin']['path'],'--execute-approved-plan',s['approvedPlanPin']['path']],u.environment(),O,s['processWaitSeconds'],final)
 finally:
  for n,h in handlers.items():signal.signal(n,h)
 put(E/'PROCESS-CLOSURE.json',{'task':'A153','runId':RUN,'lifecycle':life,'resultParsingNotStarted':True})
 records=[];errors=[]
 if life['closed']:
  for kind in ['RESULT','FAILURE']:
   q=P/'evidence'/('ACTUAL-'+RUN+'-'+kind+'.json')
   if not os.path.lexists(q):continue
   try:
    st=q.lstat();require(st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600 and st.st_nlink==1 and st.st_mtime_ns>=life['startedNs'],'A153_FINITE_IDENTITY');qp=pin(q);v=read(q);require(pin(q)==qp and v['runId']==RUN and ((kind=='RESULT' and v['entry']=='A153' and v['ok'] is True) or (kind=='FAILURE' and v['task']=='A153' and v['ok'] is False)),'A153_FINITE_BINDING');records.append({'kind':kind,'pin':qp,'result':v})
   except BaseException:errors.append('A153_FINITE_RESULT_COLLECTION_FAILED')
 else:errors.append('A153_PROCESS_CLOSURE_UNPROVEN')
 if len(records)>1:errors.append('A153_CONFLICTING_PUBLIC_RESULTS')
 if not records:errors.append('A153_PUBLIC_RESULT_MISSING')
 # Persist exactly what was collected before semantic receiver checks.
 put(E/'RESULT-COLLECTION.json',{'task':'A153','runId':RUN,'lifecycle':life,'records':records,'collectionErrors':errors.copy(),'firstFailureNotReplaced':True})
 result=records[0]['result'] if len(records)==1 else None
 passed=False
 try:passed=bool(life['closed'] and life['exitCode']==0 and life['failureCode'] is None and not life['cancelled'] and len(records)==1 and records[0]['kind']=='RESULT' and not errors and result.get('businessAccepted') is True and result.get('actualRuntimeExecuted') is True and result.get('synthetic') is False and result['nativeCleanup']['cleanupComplete'] is True and result['nativeCleanup']['retainData'] is False and result['nativeCleanup']['errors']==[] and result['delivery']['sourceTemporaryRemoved'] is True)
 except (KeyError,TypeError,AttributeError):errors.append('A153_PUBLIC_SUCCESS_SHAPE_UNPROVEN')
 out={'task':'A153','runId':RUN,'at':now(),'ok':passed,'wholeOrdinalAccepted':False,'status':'FORMAL_RUNTIME_PASSED_PENDING_POSTFLIGHT_AND_REVIEW' if passed else 'FORMAL_FAILED_NO_RETRY','lifecycle':life,'records':records,'collectionErrors':errors,'firstFailure':result.get('firstFailure') if result else None,'automaticRetries':0,'projectFullRuns':0,'privateRawContentRead':False,'historicalEvidenceModified':False}
 put(E/'OUTER-RESULT.json',out);print(json.dumps({k:out[k] for k in ['task','runId','status','ok','firstFailure','collectionErrors']}))
def postflight():
 out=read(E/'OUTER-RESULT.json');life=out['lifecycle'];require(life['closed'],'A153_CLOSED_PROCESS_REQUIRED')
 v=observe();before=read(E/'NATIVE-BASELINE.json')['inventory'];preexisting=all(set(before[k])<=set(v['inventory'][k]) for k in before)
 metadata=[]
 for q in [pathlib.Path('/private/tmp/a153-'+RUN),pathlib.Path('/private/tmp/a153-evidence-'+RUN)]:
  if os.path.lexists(q):
   st=q.lstat();metadata.append({'path':str(q),'exists':True,'mode':stat.S_IMODE(st.st_mode),'uid':st.st_uid,'dev':st.st_dev,'ino':st.st_ino,'contentRead':False})
  else:metadata.append({'path':str(q),'exists':False})
 clean=v['inventory']==before and all(x['closed'] for x in v['ports']) and v['nativeTestBrowserProcesses']==0 and all(not x['exists'] for x in metadata)
 put(E/'POSTFLIGHT.json',{'task':'A153','runId':RUN,'at':now(),**v,'inventoryExactlyBaseline':v['inventory']==before,'preexistingResourcesPreserved':preexisting,'ownedResourcesAndCredentialsRemoved':clean,'temporaryDirectoryMetadata':metadata,'privateContentsRead':False,'nativeMutations':0,'oldUnknownCleared':False})
 print(json.dumps({'status':'POSTFLIGHT_OBSERVED','clean':clean,'preexistingResourcesPreserved':preexisting,'counts':v['counts']}))
if __name__=='__main__':
 os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==2,'A153_ISOLATED_ENTRY')
 {'prepare':prepare,'ready':ready,'launch':launch,'postflight':postflight}[sys.argv[1]]()

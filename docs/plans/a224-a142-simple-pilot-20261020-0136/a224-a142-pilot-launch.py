"""Single A142 pilot process; reuse closed-process supervision, collect before judging."""
import datetime,hashlib,importlib.util,json,os,pathlib,signal,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery'
loader=importlib.util.spec_from_file_location('a142_existing_process_supervision',T/'next-a142-execution-r5/launch.py')
old=importlib.util.module_from_spec(loader);loader.loader.exec_module(old)
def require(value,code):
 if not value:raise RuntimeError(code)
def pin(q):
 return old.pin(pathlib.Path(q))
def put(q,value):old.put(q,value)
def check(spec_path):
 spec=json.loads(old.read(spec_path));require(spec['task']=='A142' and spec['status']=='AUTHORIZED_SINGLE_ATTEMPT' and spec['mode'] in ['short','full'],'SPEC_SCOPE')
 for k in ['proposalPin','approvalPin','sourceFreezePin','entryPin']:require(pin(spec[k]['path'])==spec[k],'SPEC_PIN_DRIFT')
 require(spec['entryPin']['path']==str(T/'next-a142-simple-pilot-v1/pilot-entry.mjs'),'ENTRY_SCOPE')
 freeze=json.loads(old.read(pathlib.Path(spec['sourceFreezePin']['path'])))
 for row in freeze['files']:require(pin(row['path'])==row,'SOURCE_DRIFT')
 review=json.loads(old.read(pathlib.Path(spec['preflightReviewPath'])));require(review['actualRunApproved'] is True and review['openP1']==review['openP2']==0 and review['specPin']==pin(spec_path),'ADMISSION_NOT_APPROVED')
 proposal=json.loads(old.read(pathlib.Path(spec['proposalPin']['path'])));require(proposal['runId']==spec['runId'] and proposal['inputs']['executionMode']==spec['mode'],'MODE_BINDING')
 ready=json.loads(old.read(pathlib.Path(spec['readyPath'])));age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(ready['observedAt'])).total_seconds()
 require(ready['task']=='A142' and ready['runId']==spec['runId'] and ready['mode']==spec['mode'] and ready['status']=='CODEX_READY' and 0<=age<=120,'READY_BINDING_OR_AGE')
 require(pathlib.Path(spec['outputRoot']).parent==pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task'),'OUTPUT_SCOPE')
 return spec
def main():
 os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site,'ISOLATED_RUNTIME')
 require(len(sys.argv)==2,'USAGE');spec_path=pathlib.Path(sys.argv[1]);spec=check(spec_path);O=pathlib.Path(spec['outputRoot']);E=O/'evidence'
 old.directory(O);old.directory(E)
 for item in old.TOOLS:old.check_pin(item)
 require(not any(os.path.lexists(O/name) for name in ['.private-a142-stdout','.private-a142-stderr']),'PRIVATE_STREAM_EXISTS')
 for name in ['A142-ATTEMPT.json','A142-RESULT.json','A142-OUTER-RESULT.json']:require(not os.path.lexists(E/name),'ATTEMPT_ALREADY_CONSUMED')
 put(E/'A142-ATTEMPT.json',{'task':'A142','runId':spec['runId'],'mode':spec['mode'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'specPin':pin(spec_path),'attempts':1,'automaticRetry':False})
 old.PACKAGE=T/'next-a142-simple-pilot-v1'
 def cancel(_number,_frame):
  old.CANCELLED=True
  raise old.Refused()
 prior={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
 try:life=old.run_process([str(old.NODE),'--experimental-vm-modules',spec['entryPin']['path'],'--spec',str(spec_path)],old.environment(),O,spec['maximumSeconds'],lambda:check(spec_path))
 finally:
  for n,handler in prior.items():signal.signal(n,handler)
 # Preserve the exact finite-file pin before parsing or semantic judgement.
 result_pin=None;result=None;collection=[];q=E/'A142-RESULT.json'
 try:
  s=q.lstat();require(s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and s.st_mtime_ns>=life['startedNs'],'PUBLIC_RESULT_IDENTITY')
  result_pin=pin(q)
 except BaseException:collection.append('FINITE_RESULT_IDENTITY_UNPROVEN')
 put(E/'RESULT-COLLECTION.json',{'task':'A142','runId':spec['runId'],'resultPin':result_pin,'lifecycle':life,'collectionErrors':collection.copy(),'firstFailureNotReplaced':True})
 if result_pin:
  try:
   result=json.loads(old.read(q));require(pin(q)==result_pin,'FINITE_RESULT_DRIFT');require(type(result) is dict and result['task']=='A142' and result['runId']==spec['runId'] and result['mode']==spec['mode'],'FINITE_BINDING')
  except BaseException:collection.append('FINITE_RESULT_PARSE_OR_BINDING_UNPROVEN');result=None
 if result is not None:
  valid=type(result.get('ok')) is bool and (result.get('firstFailure') is None or type(result.get('firstFailure')) is dict) and all(type(result.get(k)) is list and len(result[k])<=100000 for k in ['restorationErrors','cleanupErrors'])
  if not valid:collection.append('FINITE_STRUCTURE_UNPROVEN')
  if result.get('ok') is True and (result.get('firstFailure') is not None or result.get('restorationErrors') or result.get('cleanupErrors')):collection.append('SUCCESS_HAS_REPORTED_ERRORS')
 closure=life['closed'] and life['exitCode']==0 and not life['failureCode'] and not life['cancelled']
 passed=bool(closure and result and result.get('ok') is True and not collection)
 out={'task':'A142','runId':spec['runId'],'mode':spec['mode'],'status':('SHORT_DRIVER_USABLE' if spec['mode']=='short' else 'ORIGINAL_BUSINESS_ACCEPTED') if passed else 'FAILED_RETAIN','ok':passed,'driverUsable':passed,'wholeOrdinalAccepted':passed and spec['mode']=='full','lifecycle':life,'resultPin':result_pin,'finiteResult':result,'collectionErrors':collection,'firstFailure':result.get('firstFailure') if result else None,'restorationErrors':result.get('restorationErrors') if result else None,'cleanupErrors':result.get('cleanupErrors') if result else None,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False}
 put(E/'A142-OUTER-RESULT.json',out)
 print(json.dumps({k:out[k] for k in ['task','mode','status','driverUsable','wholeOrdinalAccepted','resultPin','firstFailure','collectionErrors']}));return 0 if passed else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A142','status':'PILOT_PARENT_REFUSED','wholeOrdinalAccepted':False,'privateRawContentExported':False}));sys.exit(1)

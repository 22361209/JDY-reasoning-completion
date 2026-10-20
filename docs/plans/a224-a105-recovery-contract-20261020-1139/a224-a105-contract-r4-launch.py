"""A105 only: reuse proven process supervision; persist finite pin before judging."""
import datetime,importlib.util,json,os,pathlib,signal,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
loader=importlib.util.spec_from_file_location('pinned_process_utilities',T/'next-a142-execution-r5/launch.py');old=importlib.util.module_from_spec(loader);loader.loader.exec_module(old)
subprocess=old.subprocess;time=old.time;reuse=old.reuse;CANCELLED=False;PACKAGE=T/'next-a105-simple-path-r4'
def require(value,code='A105_PROCESS_REQUIREMENT'):
 if not value:raise RuntimeError(code)
def pin(q):return old.pin(pathlib.Path(q))
def put(q,v):old.put(q,v)
def read(q):return json.loads(old.read(pathlib.Path(q)))
def check(q):
 s=read(q);require(s['task']=='A105' and s['status']=='AUTHORIZED_SINGLE_ATTEMPT' and s['mode'] in ['short','full'],'SPEC_SCOPE')
 for k in ['proposalPin','approvalPin','sourceFreezePin','entryPin']:require(pin(s[k]['path'])==s[k],'SPEC_PIN_DRIFT')
 require(s['entryPin']['path']==str(PACKAGE/'entry.mjs'),'ENTRY_SCOPE')
 for row in read(s['sourceFreezePin']['path'])['files']:old.check_pin(row)
 p=read(s['proposalPin']['path']);require(p['runId']==s['runId'] and p['executionMode']==s['mode'],'PLAN_MODE_BINDING')
 v=read(s['preflightReviewPath']);require(v['actualRunApproved'] is True and v['openP1']==v['openP2']==0 and v['specPin']==pin(q),'ADMISSION_REFUSED')
 ready=read(s['readyPath']);age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(ready['observedAt'])).total_seconds()
 require(ready['task']=='A105' and ready['mode']==s['mode'] and ready['runId']==s['runId'] and ready['status']=='CODEX_OPERATOR_READY' and 0<=age<=120,'READY_OR_AGE')
 root=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-recovery-contract-20261020-1139/execution-r4')
 require(s['outputRoot']==str(root/('short' if s['mode']=='short' else 'original')),'OUTPUT_SCOPE')
 return s
def run_process(args,env,root,seconds,final_check):
    # Adapted from resume.run_process; identity and stop routines are reused
    # directly from its pinned module, without invoking any A119 phase/global IO.
    global CANCELLED
    proc=proof=None;code=None;failure=None;started=time.time_ns()
    stdout=root/'.private-a105-stdout';stderr=root/'.private-a105-stderr'
    out=err=None
    try:
        out=os.fdopen(os.open(stdout,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb')
        err=os.fdopen(os.open(stderr,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb')
        final_check();require(not CANCELLED)
        def defer(_n,_frame):
            global CANCELLED
            CANCELLED=True
        prior={n:signal.signal(n,defer) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
        try:proc=subprocess.Popen(args,cwd=PACKAGE,env=env,stdout=out,stderr=err,start_new_session=True)
        finally:
            for n,handler in prior.items():signal.signal(n,handler)
        require(not CANCELLED);proof=reuse.child_identity(proc.pid)
        code=proc.wait(timeout=seconds)
    except BaseException as error:
        failure='A105_TIMED_OUT_RETAIN' if isinstance(error,subprocess.TimeoutExpired) else 'A105_CANCELLED_RETAIN' if CANCELLED else 'A105_PROCESS_UNKNOWN_RETAIN'
        prior={n:signal.signal(n,signal.SIG_IGN) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
        try:
            if proc is not None:
                try:code=reuse.stop_child(proc,proof)
                except BaseException:failure='A105_PROCESS_CLOSURE_UNKNOWN_RETAIN'
        finally:
            for n,handler in prior.items():signal.signal(n,handler)
    finally:
        for handle in (out,err):
            if handle is not None:
                try:handle.flush();os.fsync(handle.fileno())
                except BaseException:failure='A105_OUTPUT_CLOSURE_UNKNOWN_RETAIN'
                try:handle.close()
                except BaseException:failure='A105_OUTPUT_CLOSURE_UNKNOWN_RETAIN'
    child_closed=proc is None or proc.poll() is not None
    group_empty=proc is None
    try:
        if proc is not None:
            p=reuse.command(['/usr/bin/pgrep','-g',str(proc.pid)]);group_empty=p.returncode==1 and not p.stdout.strip()
    except BaseException:pass
    descriptors_closed=False
    try:
        p=reuse.command(['/usr/sbin/lsof','-nP',str(stdout),str(stderr)]);descriptors_closed=p.returncode==1 and not p.stdout.strip()
    except BaseException:pass
    return {'childStarted':proc is not None,'childClosed':child_closed,'closed':bool(child_closed and group_empty and descriptors_closed),
        'exitCode':code if code is not None and code>=0 else None,'signal':-code if code is not None and code<0 else None,
        'cancelled':CANCELLED,'failureCode':failure,'processGroupEmpty':group_empty,'outputDescriptorsClosed':descriptors_closed,
        'startedNs':started,'endedNs':time.time_ns()}


def main():
 global CANCELLED
 os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site,'ISOLATED_RUNTIME');require(len(sys.argv)==2,'USAGE')
 q=pathlib.Path(sys.argv[1]);s=check(q);O=pathlib.Path(s['outputRoot']);E=O/'evidence';old.directory(O);old.directory(E)
 for tool in old.TOOLS:old.check_pin(tool)
 for name in ['.private-a105-stdout','.private-a105-stderr','evidence/A105-OUTER-ATTEMPT.json','evidence/A105-EXECUTION-RESULT.json','evidence/A105-OUTER-RESULT.json']:require(not os.path.lexists(O/name),'ATTEMPT_ALREADY_CONSUMED')
 put(E/'A105-OUTER-ATTEMPT.json',{'task':'A105','runId':s['runId'],'mode':s['mode'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'specPin':pin(q),'attempts':1,'automaticRetry':False})
 def cancel(_n,_f):
  global CANCELLED
  CANCELLED=True
  raise old.Refused()
 prior={n:signal.signal(n,cancel) for n in [signal.SIGINT,signal.SIGTERM,signal.SIGHUP]}
 try:life=run_process([str(old.NODE),'--experimental-vm-modules',s['entryPin']['path'],'--mode',s['mode']],old.environment(),O,s['maximumSeconds'],lambda:check(q))
 finally:
  for n,h in prior.items():signal.signal(n,h)
 result_pin=None;result=None;errors=[];f=E/'A105-EXECUTION-RESULT.json'
 try:
  st=f.lstat();require(st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600 and st.st_nlink==1 and st.st_mtime_ns>=life['startedNs'],'FINITE_IDENTITY');result_pin=pin(f)
 except BaseException:errors.append('FINITE_IDENTITY_UNPROVEN')
 put(E/'RESULT-COLLECTION.json',{'task':'A105','runId':s['runId'],'resultPin':result_pin,'lifecycle':life,'collectionErrors':errors.copy(),'firstFailureNotReplaced':True})
 if result_pin:
  try:
   result=read(f);require(type(result) is dict and pin(f)==result_pin and result['task']=='A105' and result['runId']==s['runId'] and result['mode']==s['mode'],'FINITE_BINDING')
   require(result['status'] in ['A105_PASS','A105_FAILED','A105_CANCELLED'] and result['outerClosedExitRequired'] is True and type(result.get('retainData')) is bool,'FINITE_SHAPE')
   require((result['firstFailure'] is None or type(result['firstFailure']) is dict) and all(type(result[k]) is list for k in ['restorationErrors','cleanupErrors']),'FAILURE_PARTITION')
  except BaseException:
   errors.append('FINITE_PARSE_BINDING_OR_STRUCTURE_UNPROVEN')
   if type(result) is not dict:result=None
 passed=bool(life['closed'] and life['exitCode']==0 and not life['failureCode'] and not life['cancelled'] and result and not errors and result['status']=='A105_PASS' and result['retainData'] is False and result['firstFailure'] is None and not result['restorationErrors'] and not result['cleanupErrors'])
 v={'task':'A105','runId':s['runId'],'mode':s['mode'],'status':('SHORT_DRIVER_USABLE' if s['mode']=='short' else 'ORIGINAL_BUSINESS_ACCEPTED') if passed else 'FAILED_RETAIN','ok':passed,'driverUsable':passed,'wholeOrdinalAccepted':passed and s['mode']=='full','lifecycle':life,'resultPin':result_pin,'finiteResult':result,'collectionErrors':errors,'firstFailure':result.get('firstFailure') if result else None,'restorationErrors':result.get('restorationErrors') if result else None,'cleanupErrors':result.get('cleanupErrors') if result else None,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False}
 put(E/'A105-OUTER-RESULT.json',v);print(json.dumps({k:v[k] for k in ['task','mode','status','driverUsable','wholeOrdinalAccepted','resultPin','firstFailure','collectionErrors']}));return 0 if passed else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A105','status':'PARENT_REFUSED','wholeOrdinalAccepted':False,'privateRawContentExported':False}));sys.exit(1)

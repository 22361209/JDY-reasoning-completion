"""A220 only; fixed proven supervisor, finite result pin before semantic decision."""
import datetime,importlib.util,json,os,pathlib,signal,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
s=importlib.util.spec_from_file_location('pinned_process_utilities',T/'next-a142-execution-r5/launch.py');old=importlib.util.module_from_spec(s);s.loader.exec_module(old)
subprocess=old.subprocess;time=old.time;reuse=old.reuse;CANCELLED=False;PACKAGE=T/'next-a220-owner-read-r4/prefix'
def require(v,c='A220_PROCESS_REQUIREMENT'):
 if not v:raise RuntimeError(c)
def pin(q):return old.pin(pathlib.Path(q))
def put(q,v):old.put(pathlib.Path(q),v)
def read(q):return json.loads(old.read(pathlib.Path(q)))
def check(q):
 v=read(q);require(v['task']=='A220' and v['status']=='AUTHORIZED_SINGLE_ATTEMPT' and v['mode']=='prefix','SPEC_SCOPE')
 for k in ['proposalPin','approvalPin','sourceFreezePin','entryPin']:require(pin(v[k]['path'])==v[k],'SPEC_DRIFT')
 require(v['entryPin']['path']==str(PACKAGE/'prefix-entry.mjs'),'ENTRY_SCOPE')
 for p in read(v['sourceFreezePin']['path'])['files']:old.check_pin(p)
 proposal=read(v['proposalPin']['path']);require(proposal['runId']==v['runId'] and proposal['executionMode']==v['mode'] and proposal['reportingRoot']==v['outputRoot'],'MODE_BINDING')
 C=read('/private/tmp/a224-current-a220-prefix.json');require(v['outputRoot']==C['modes'][v['mode']]['reportingRoot'] and C['modes'][v['mode']]['proposalPath']==v['proposalPin']['path'],'OUTPUT_BINDING')
 review=read(v['preflightReviewPath']);require(review['actualRunApproved'] is True and review['openP1']==review['openP2']==0 and review['specPin']==pin(q),'ADMISSION')
 ready=read(v['readyPath']);age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(ready['observedAt'])).total_seconds();require(ready['task']=='A220' and ready['mode']==v['mode'] and ready['runId']==v['runId'] and ready['status']=='CODEX_READY' and ready['operator']=='codex' and ready['userProvided'] is False and ready['source']=='DIRECT_USER_AUTHORIZATION' and 0<=age<=120,'READY_OR_AGE')
 return v

def run_process(args,env,root,seconds,final_check):
    # Adapted from resume.run_process; identity and stop routines are reused
    # directly from its pinned module, without invoking any A119 phase/global IO.
    global CANCELLED
    proc=proof=None;code=None;failure=None;started=time.time_ns()
    stdout=root/'.private-a220-stdout';stderr=root/'.private-a220-stderr'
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
        failure='A220_TIMED_OUT_RETAIN' if isinstance(error,subprocess.TimeoutExpired) else 'A220_CANCELLED_RETAIN' if CANCELLED else 'A220_PROCESS_UNKNOWN_RETAIN'
        prior={n:signal.signal(n,signal.SIG_IGN) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
        try:
            if proc is not None:
                try:code=reuse.stop_child(proc,proof)
                except BaseException:failure='A220_PROCESS_CLOSURE_UNKNOWN_RETAIN'
        finally:
            for n,handler in prior.items():signal.signal(n,handler)
    finally:
        for handle in (out,err):
            if handle is not None:
                try:handle.flush();os.fsync(handle.fileno())
                except BaseException:failure='A220_OUTPUT_CLOSURE_UNKNOWN_RETAIN'
                try:handle.close()
                except BaseException:failure='A220_OUTPUT_CLOSURE_UNKNOWN_RETAIN'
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
 os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==2,'ISOLATED_ENTRY');q=pathlib.Path(sys.argv[1]);v=check(q);O=pathlib.Path(v['outputRoot']);E=O/'evidence';old.directory(O);old.directory(E)
 for tool in old.TOOLS:old.check_pin(tool)
 for n in ['.private-a220-stdout','.private-a220-stderr','evidence/A220-OUTER-ATTEMPT.json','evidence/A220-RESULT.json','evidence/A220-OUTER-RESULT.json']:require(not os.path.lexists(O/n),'ATTEMPT_CONSUMED')
 put(E/'A220-OUTER-ATTEMPT.json',{'task':'A220','runId':v['runId'],'mode':v['mode'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'specPin':pin(q),'attempts':1,'automaticRetry':False})
 def cancel(_n,_f):
  global CANCELLED
  CANCELLED=True
  raise old.Refused()
 prior={n:signal.signal(n,cancel) for n in [signal.SIGINT,signal.SIGTERM,signal.SIGHUP]}
 try:life=run_process([str(old.NODE),'--experimental-vm-modules',v['entryPin']['path'],'--approved-run',v['proposalPin']['path'],v['approvalPin']['path'],v['readyPath']],old.environment(),O,v['maximumSeconds'],lambda:check(q))
 finally:
  for n,h in prior.items():signal.signal(n,h)
 result_pin=None;result=None;errors=[];f=E/'A220-RESULT.json'
 try:
  st=f.lstat();require(st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600 and st.st_nlink==1 and st.st_mtime_ns>=life['startedNs'],'FINITE_IDENTITY');result_pin=pin(f)
 except BaseException:errors.append('FINITE_IDENTITY_UNPROVEN')
 put(E/'RESULT-COLLECTION.json',{'task':'A220','runId':v['runId'],'resultPin':result_pin,'lifecycle':life,'collectionErrors':errors.copy(),'firstFailureNotReplaced':True})
 if result_pin:
  try:
   result=read(f);require(type(result) is dict and pin(f)==result_pin and result['task']=='A220' and result['runId']==v['runId'] and result['mode']==v['mode'],'FINITE_BINDING');require(result['status'] in ['SCOPED_PASS','FAILED_RETAIN'] and type(result['ok']) is bool and type(result['retainData']) is bool,'FINITE_SHAPE');require((result['firstFailure'] is None or type(result['firstFailure']) is dict) and all(type(result[k]) is list for k in ['restorationErrors','cleanupErrors']),'ERROR_PARTITION');require(type(result['prefixAccepted']) is bool and all(result[k] is False for k in ['wholeOrdinalAccepted','original28Accepted','driverUsable','publicationOpenProven']),'PREFIX_ONLY_NOT_WHOLE')
  except BaseException:
   errors.append('FINITE_PARSE_BINDING_OR_STRUCTURE_UNPROVEN')
   if type(result) is not dict:result=None
 flag={'prefix':'prefixAccepted'}[v['mode']]
 passed=bool(life['closed'] and life['exitCode']==0 and not life['failureCode'] and not life['cancelled'] and result and not errors and result.get('ok') is True and result.get(flag) is True and result.get('status')=='SCOPED_PASS' and result.get('retainData') is False and result.get('firstFailure') is None and not result.get('restorationErrors') and not result.get('cleanupErrors'))
 out={'task':'A220','runId':v['runId'],'mode':v['mode'],'status':{'prefix':'PREFIX_DIAGNOSIS_ACCEPTED'}[v['mode']] if passed else 'FAILED_RETAIN','ok':passed,'prefixAccepted':passed,'driverUsable':False,'original28Accepted':passed and v['mode']=='full','wholeOrdinalAccepted':passed and v['mode']=='full','lifecycle':life,'resultPin':result_pin,'finiteResult':result,'firstFailure':result.get('firstFailure') if result else None,'restorationErrors':result.get('restorationErrors') if result else None,'cleanupErrors':result.get('cleanupErrors') if result else None,'collectionErrors':errors,'projectFullRuns':0,'automaticRetries':0,'privateRawContentExported':False}
 put(E/'A220-OUTER-RESULT.json',out);print(json.dumps({k:out[k] for k in ['task','mode','status','prefixAccepted','driverUsable','original28Accepted','resultPin','firstFailure','collectionErrors']}));return 0 if passed else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A220','status':'PARENT_REFUSED','wholeOrdinalAccepted':False,'privateRawContentExported':False}));sys.exit(1)

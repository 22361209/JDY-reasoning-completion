"""One root-specified A220 attempt; all legacy output remains private."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import time

HERE=Path(__file__).resolve().parent
T=HERE.parent
PACKAGE=T/'next-a220-inspection'
PYTHON=Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
NODE=Path('/opt/homebrew/Cellar/node/26.5.1/bin/node')
DOCKER=Path('/opt/homebrew/Cellar/docker/29.6.0/bin/docker')
TOOLS=[{'path':str(PYTHON),'sha256':'68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'},
 {'path':str(NODE),'sha256':'84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc'},
 {'path':str(DOCKER),'sha256':'7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'}]
module=importlib.util.spec_from_file_location('a220_closed_process_reuse',T/'resume/runner.py')
reuse=importlib.util.module_from_spec(module);module.loader.exec_module(reuse)
CANCELLED=False
SPEC_KEYS=set('schemaVersion status task runId proposalPin approvalPin readyPath outputRoot sourceFreezePin preflightReviewPath maximumSeconds'.split())
ERRORS=set('DOCUMENT_CANCELLED DOCUMENT_TARGET_FAILED DOCUMENT_NORMAL_UI_OPERATION_FAILED DOCUMENT_SQL_OUTCOME_UNKNOWN DOCUMENT_FENCE_UNKNOWN DOCUMENT_READINESS_UNKNOWN DOCUMENT_SUBSTRATE_READINESS_TIMEOUT DOCUMENT_CURRENT_JAR_HEALTH_TIMEOUT DOCUMENT_LEAF_RESULT_REQUIRED DOCUMENT_PRE_NATIVE_PRIVATE_CLEANUP_FAILED A220_BOOTSTRAP_FAILED_RETAIN'.split())


class Refused(Exception):pass


def require(value):
    if not value:raise Refused()


def path(value):
    require(type(value) is str and Path(value).is_absolute() and str(Path(value))==value and '..' not in Path(value).parts)
    return Path(value)


def signature(value):return tuple(getattr(value,k) for k in ('st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns','st_mode','st_uid','st_nlink'))


def read(file,maximum=8*1024*1024):
    file=path(str(file));before=file.lstat()
    require(stat.S_ISREG(before.st_mode) and not file.is_symlink() and file.resolve()==file and before.st_size<=maximum)
    fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        require(signature(os.fstat(fd))==signature(before));data=b''
        while True:
            chunk=os.read(fd,min(1048576,maximum+1-len(data)))
            if not chunk:break
            data+=chunk;require(len(data)<=maximum)
        require(signature(os.fstat(fd))==signature(before)==signature(file.lstat()))
    finally:os.close(fd)
    return data


def json_read(file):
    def unique(items):
        out={}
        for k,v in items:require(k not in out);out[k]=v
        return out
    return json.loads(read(file),object_pairs_hook=unique,parse_constant=lambda _:require(False))


def pin(file):
    file=path(str(file));before=file.lstat();require(stat.S_ISREG(before.st_mode) and not file.is_symlink() and file.resolve()==file)
    h=hashlib.sha256();fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        require(signature(os.fstat(fd))==signature(before))
        while True:
            data=os.read(fd,1048576)
            if not data:break
            h.update(data)
        require(signature(os.fstat(fd))==signature(before)==signature(file.lstat()))
    finally:os.close(fd)
    return {'path':str(file),'sha256':h.hexdigest(),'bytes':before.st_size}


def check_pin(value):
    require(type(value) is dict and {'path','sha256'}<=set(value) and set(value)<={'path','sha256','realpath','bytes'})
    actual=pin(value['path']);require(actual['sha256']==value['sha256'])
    if 'bytes' in value:require(actual['bytes']==value['bytes'])
    if 'realpath' in value:require(value['realpath']==value['path'])
    return actual


def directory(file):
    file=path(str(file));s=file.lstat()
    require(stat.S_ISDIR(s.st_mode) and not file.is_symlink() and file.resolve()==file and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)


def put(file,value):
    fd=os.open(file,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(file.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)


def validate_spec(spec):
    require(type(spec) is dict and set(spec)==SPEC_KEYS and type(spec['schemaVersion']) is int and spec['schemaVersion']==1 and spec['status']=='AUTHORIZED_SINGLE_ATTEMPT' and spec['task']=='A220')
    require(type(spec['runId']) is str and re.fullmatch('[a-f0-9]{32}',spec['runId']) and spec['maximumSeconds']==1900)
    for name in ('readyPath','outputRoot','preflightReviewPath'):path(spec[name])
    return spec


def owned_sources():
    files=[]
    for root in (HERE,PACKAGE/'scripts',PACKAGE/'candidate'):
        for base,dirs,names in os.walk(root,followlinks=False):
            require(all(not (Path(base)/d).is_symlink() for d in dirs))
            for name in names:
                p=Path(base)/name;require(not p.is_symlink())
                if root!=HERE or p.suffix in ('.py','.mjs','.json'):files.append(str(p))
    return set(files)|{str(T/'resume/runner.py')}


def admission(spec_file,previous=None,fresh=False):
    spec=validate_spec(json_read(spec_file));root=path(spec['outputRoot']);directory(root);directory(root/'evidence')
    for tool in TOOLS:check_pin(tool)
    require(Path(sys.executable).resolve()==PYTHON and os.path.realpath('/opt/homebrew/bin/docker')==str(DOCKER))
    freeze_pin=check_pin(spec['sourceFreezePin']);freeze=json_read(freeze_pin['path'])
    require(freeze['task']=='A220' and freeze['runId']==spec['runId'] and freeze['packageRoot']==str(T))
    frozen={}
    for item in freeze['files']:
        require(item['path'] not in frozen);frozen[item['path']]=check_pin(item)
    require(owned_sources()<=set(frozen))
    proposal_pin=check_pin(spec['proposalPin']);approval_pin=check_pin(spec['approvalPin'])
    proposal=json_read(proposal_pin['path']);approval=json_read(approval_pin['path']);ready=json_read(spec['readyPath'])
    require(proposal['task']=='A220' and proposal['runId']==approval['runId']==ready['runId']==spec['runId'])
    require(proposal['runDir']=='/private/tmp/a220-'+spec['runId'] and proposal['privateRoot']==proposal['runDir']+'/private' and proposal['claimDirectory']==proposal['runDir']+'-approval')
    budget=proposal['budget'];require(budget['normalUiLogins']==26 and budget['normalUiVoidConfirmations']==3 and budget['users']==8 and budget['fullRuns']==0 and budget['automaticRetries']==0)
    for item in proposal['inputs']['inputPins']:
        require(item['path'] in frozen and check_pin(item)==frozen[item['path']])
    require(approval['status']=='APPROVED' and approval['approved'] is True and ready['status']=='CODEX_READY' and ready['userProvided'] is False)
    review=json_read(spec['preflightReviewPath'])
    require(review['actualRunApproved'] is True and review['openP1']==0 and review['openP2']==0 and review['task']=='A220' and review['runId']==spec['runId'] and review['specPin']==pin(spec_file) and review['sourceFreezePin']==freeze_pin)
    if fresh:
        for p in [Path(proposal['runDir']),Path(proposal['claimDirectory']),root/'.private-a220-stdout',root/'.private-a220-stderr',root/'evidence/A220-ATTEMPT.json',root/'evidence/A220-RESULT.json',root/'evidence/A220-OUTER-RESULT.json']:
            require(not os.path.lexists(p))
    snapshot={'specPin':pin(spec_file),'reviewPin':pin(spec['preflightReviewPath']),'sourceFreezePin':freeze_pin,'proposalPin':proposal_pin,'approvalPin':approval_pin,'readyPin':pin(spec['readyPath'])}
    require(previous is None or snapshot==previous)
    return spec,snapshot


def environment():
    # No inherited Node, Java, proxy, module loader or Python injection variables.
    return {'HOME':'/Users/linzhenyue','USER':'linzhenyue','PATH':'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','LANG':'C.UTF-8','TMPDIR':'/private/tmp/'}


def arguments(spec_file):return [str(NODE),'--experimental-vm-modules',str(HERE/'bootstrap.mjs'),'--spec',str(spec_file)]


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


def finite_result(value,run_id):
    keys=set('schemaVersion kind task runId status ok started admitted bodyEntered closed unknown actors authentication matrix nativeCleanup leafCleanup error fullRuns automaticRetries privateRawContentExported'.split())
    require(type(value) is dict and set(value)==keys and value['schemaVersion']==1 and value['kind']=='A220_TARGETED_FINITE' and value['task']=='A220' and value['runId']==run_id)
    for k in ('ok','started','admitted','bodyEntered','closed','unknown'):require(type(value[k]) is bool)
    require(value['status'] in ('PASSED','FAILED_RETAIN') and value['error'] in ERRORS|{None} and value['fullRuns']==0 and value['automaticRetries']==0 and value['privateRawContentExported'] is False)
    def fields(name,expected,limits={},booleans=()):
        row=value[name];require(type(row) is dict and set(row)==set(expected))
        for key,maximum in limits.items():require(row[key] is None or type(row[key]) is int and 0<=row[key]<=maximum)
        for key in booleans:require(row[key] is None or type(row[key]) is bool)
        return row
    a=fields('actors',('created','remaining'),{'created':8,'remaining':8})
    auth=fields('authentication',('normalUiLogins','loginSubmissions','voidSubmissions','humanLogins','apiPasswordSubmissions','operatorFailed'),{'normalUiLogins':26,'loginSubmissions':26,'voidSubmissions':3,'humanLogins':0,'apiPasswordSubmissions':0},('operatorFailed',))
    matrix=fields('matrix',('count','passed','exact28','rows'),{'count':28,'passed':29},('exact28',))
    require(type(matrix['rows']) is list and len(matrix['rows'])<=29)
    for row in matrix['rows']:require(type(row) is dict and set(row)=={'domain','role','ok'} and row['domain'] in ('sales','purchase','inventory','production',None) and row['role'] in ('R','RC','RA','RV','RD','EMPTY','ADMIN',None) and (row['ok'] is None or type(row['ok']) is bool))
    n=fields('nativeCleanup',('closed','containerCount','volumeCount','networkRemoved'),{'containerCount':2,'volumeCount':2},('closed','networkRemoved'))
    l=fields('leafCleanup',('clientsClosed','unknownWrite','recoveryFailed','ownedRolesRemoved','fixtureCount','fixturesOk','privateInputsRemoved','privateInputsRetained'),{'fixtureCount':1},('clientsClosed','unknownWrite','recoveryFailed','ownedRolesRemoved','fixturesOk','privateInputsRemoved','privateInputsRetained'))
    if value['ok']:
        pairs={(r['domain'],r['role']) for r in matrix['rows']}
        require(value['status']=='PASSED' and value['error'] is None and value['started'] and value['admitted'] and value['bodyEntered'] and value['closed'] and not value['unknown'] and a=={'created':8,'remaining':0} and auth=={'normalUiLogins':26,'loginSubmissions':26,'voidSubmissions':3,'humanLogins':0,'apiPasswordSubmissions':0,'operatorFailed':False} and matrix['count']==matrix['passed']==28 and matrix['exact28'] is True and pairs=={(d,r) for d in ('sales','purchase','inventory','production') for r in ('R','RC','RA','RV','RD','EMPTY','ADMIN')} and len(matrix['rows'])==28 and all(r['ok'] is True for r in matrix['rows']) and n=={'closed':True,'containerCount':2,'volumeCount':2,'networkRemoved':True} and l=={'clientsClosed':True,'unknownWrite':False,'recoveryFailed':False,'ownedRolesRemoved':True,'fixtureCount':1,'fixturesOk':True,'privateInputsRemoved':True,'privateInputsRetained':False})
    else:require(value['status']=='FAILED_RETAIN' and value['unknown'] is True)
    return value


def main(args):
    global CANCELLED
    os.umask(0o077);require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site)
    require(len(args)==2 and args[0]=='--execute');spec_file=path(args[1]);spec,snapshot=admission(spec_file,fresh=True);root=path(spec['outputRoot'])
    put(root/'evidence/A220-ATTEMPT.json',{'task':'A220','runId':spec['runId'],'attempts':1,'automaticRetry':False,**snapshot})
    def cancel(_n,_frame):
        global CANCELLED
        CANCELLED=True
        raise Refused()
    prior={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:
        lifecycle=run_process(arguments(spec_file),environment(),root,spec['maximumSeconds'],lambda:admission(spec_file,snapshot))
        result=None;result_pin=None;failure=None
        try:
            admission(spec_file,snapshot);file=root/'evidence/A220-RESULT.json';s=file.lstat();require(s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and s.st_mtime_ns>=lifecycle['startedNs'])
            result=finite_result(json_read(file),spec['runId']);result_pin=pin(file)
        except BaseException:failure='A220_FINITE_RESULT_UNKNOWN_RETAIN'
        passed=bool(lifecycle['childStarted'] and lifecycle['closed'] and lifecycle['exitCode']==0 and not lifecycle['failureCode'] and not lifecycle['cancelled'] and not CANCELLED and result and result['ok'] and not failure)
        receipt={'task':'A220','runId':spec['runId'],'status':'PASSED' if passed else 'FAILED_RETAIN','unknown':not passed,'lifecycle':lifecycle,'resultPin':result_pin,'finiteResult':result,'failureCode':failure,'fullRuns':0,'automaticRetries':0,'privateRawContentExported':False,**snapshot}
        put(root/'evidence/A220-OUTER-RESULT.json',receipt)
        print(json.dumps({'task':'A220','runId':spec['runId'],'status':receipt['status'],'unknown':receipt['unknown'],'closed':lifecycle['closed'],'resultPin':result_pin,'privateRawContentExported':False}))
        return 0 if passed and not CANCELLED else 1
    finally:
        for n,handler in prior.items():signal.signal(n,handler)


if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:
        print(json.dumps({'task':'A220','status':'FAILED_RETAIN','unknown':True,'error':'A220_OUTER_REFUSED','privateRawContentExported':False}));sys.exit(1)

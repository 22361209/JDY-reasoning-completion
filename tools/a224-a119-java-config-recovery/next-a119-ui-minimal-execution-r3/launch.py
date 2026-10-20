"""One root-scoped synthetic pair; reuse the accepted process lifecycle unchanged."""
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import sys
from urllib.parse import urlsplit

HERE=Path(__file__).resolve().parent
T=HERE.parent
IMPORT=T/'next-a126-execution-r2/launch.py'
PYTHON=Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
NODE=Path('/opt/homebrew/Cellar/node/26.5.1/bin/node')
FIXED=[
 {'path':str(IMPORT),'sha256':'feb091a5d092275824745fa7229925fdffe9c636bbd86c18b1bf34f644791204','bytes':19699},
 {'path':str(T/'resume/runner.py'),'sha256':'f76f69ea2f1d26e8c5d191001df436b5fe0f36dd7135717867d70d84691c8c36','bytes':32936},
 {'path':str(PYTHON),'sha256':'68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'},
 {'path':str(NODE),'sha256':'84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc'},
 {'path':'/bin/ps','sha256':'a06fe087161557f1f8c030672eaedcd90bc6a8e92b8f2d44e07cffedc3349205'},
 {'path':'/usr/bin/pgrep','sha256':'eb4d311747498ac6f97ac7fd6c4d0bc8f2dbe77d6a427d645b263760f0fbd027'},
 {'path':'/usr/sbin/lsof','sha256':'deff85c7b4750a948a69fcd48eae3b394a37575e5048e5eb4a35b7a0482c3dc8'}]
SCOPE_KEYS=set('schemaVersion status task kind diagnosticId protocol outputRoot browserManifestPin sourceFreezePin approvalPath readyPath preflightReviewPath rootPreflightPin maximumSeconds'.split())
BUDGET={'arms':2,'browsersCumulative':2,'browserPeak':1,'contextsCumulative':2,'contextPeak':1,'syntheticServerPeak':3,'operationMs':15000,'credentials':0,'databaseRedis':0,'businessRuns':0,'fullRuns':0,'automaticRetries':0}

def require(v):
    if not v:raise RuntimeError('A119_MINIMAL_OUTER_REFUSED')

def initial_pin(file):
    p=Path(file);a=p.lstat();require(stat.S_ISREG(a.st_mode) and not p.is_symlink() and p.resolve()==p)
    b=p.read_bytes();z=p.lstat();require((a.st_dev,a.st_ino,a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(z.st_dev,z.st_ino,z.st_size,z.st_mtime_ns,z.st_ctime_ns))
    return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}

def helpers():
    require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and Path(sys.executable).resolve()==PYTHON)
    for p in FIXED:
        actual=initial_pin(p['path']);require(all(actual[k]==v for k,v in p.items()))
    module=importlib.util.spec_from_file_location('a119_minimal_closed_process',IMPORT);h=importlib.util.module_from_spec(module);module.loader.exec_module(h)
    return h

def fresh(value,seconds):
    t=datetime.datetime.fromisoformat(value.replace('Z','+00:00'));require(t.tzinfo is not None and 0<=(datetime.datetime.now(datetime.timezone.utc)-t).total_seconds()<=seconds)

def admit(h,file,digest,previous=None,new=False,age=True):
    sp=h.pin(file);require(sp['sha256']==digest);s=h.json_read(file)
    require(type(s) is dict and set(s)==SCOPE_KEYS and type(s['schemaVersion']) is int and s['schemaVersion']==1 and s['status']=='AUTHORIZED_SINGLE_ATTEMPT' and s['task']=='A119' and s['kind']=='A119_TWO_ARM_MINIMAL_DIAGNOSTIC')
    require(type(s['diagnosticId']) is str and len(s['diagnosticId'])==32 and all(c in '0123456789abcdef' for c in s['diagnosticId']) and s['maximumSeconds']==240)
    protocol=s['protocol'];require(type(protocol) is dict and set(protocol)=={'frontendOrigin','apiOrigin','guardOrigin','nonce'} and type(protocol['nonce']) is str and len(protocol['nonce'])==48 and all(c in '0123456789abcdef' for c in protocol['nonce']))
    origins=[protocol[k] for k in ('frontendOrigin','apiOrigin','guardOrigin')];require(len(set(origins))==3)
    for origin in origins:
        u=urlsplit(origin);require(u.scheme=='http' and u.hostname=='127.0.0.1' and u.port and u.port>1024 and not u.username and not u.password and not u.path and not u.query and not u.fragment and origin=='http://127.0.0.1:'+str(u.port))
    root=h.path(s['outputRoot']);h.directory(root);h.directory(root/'evidence')
    for p in FIXED:h.check_pin(p)
    fp=h.check_pin(s['sourceFreezePin']);f=h.json_read(fp['path']);require(f['task']=='A119' and f['diagnosticId']==s['diagnosticId'])
    frozen={}
    for p in f['files']:require(p['path'] not in frozen);frozen[p['path']]=h.check_pin(p)
    required={str(q) for q in HERE.rglob('*') if q.is_file() and q.suffix in ('.py','.mjs','.json')}
    core=T/'next-a119-ui-minimal-r3';required.update(str(core/n) for n in ('two-arm-candidate.mjs','bound-request-observer.mjs','fixed-response-gate.mjs','focused.test.mjs','DELIVERY.json'))
    required.update(p['path'] for p in FIXED[:2]);required.add(str(T.parent/'a224-a119-browser-handoff/stage/scripts/helpers/owned-frontend.mjs'))
    require(required<=set(frozen))
    mp=h.check_pin(s['browserManifestPin']);m=h.json_read(mp['path']);require(len(m['files'])==505)
    for p in m['files']:require(p['path'] in frozen and h.check_pin(p)==frozen[p['path']])
    require(m['modulePath'] in frozen and m['executablePath'] in frozen)
    approval=h.json_read(s['approvalPath']);ap=h.pin(s['approvalPath'])
    require(approval['task']=='A119' and approval['diagnosticId']==s['diagnosticId'] and approval['approved'] is True and approval['oneRun'] is True and approval['scopePin']==sp and approval['sourceFreezePin']==fp and approval['budget']==BUDGET and all(type(approval['budget'][k]) is type(v) for k,v in BUDGET.items()))
    review=h.json_read(s['preflightReviewPath']);require(review['task']=='A119' and review['diagnosticId']==s['diagnosticId'] and review['actualDiagnosticApproved'] is True and review['openP1']==review['openP2']==0 and review['scopePin']==sp and review['sourceFreezePin']==fp and review['approvalPin']==ap)
    pp=h.check_pin(s['rootPreflightPin']);proof=h.json_read(pp['path']);require(proof['task']=='A119' and proof['diagnosticId']==s['diagnosticId'] and proof['protocol']==protocol and proof['allThreePortsFree'] is True and proof['noConcurrentBrowserOrPermissionOperation'] is True and proof['previousOperationClosed'] is True)
    ready=h.json_read(s['readyPath']);require(ready['task']=='A119' and ready['status']=='CODEX_READY' and ready['operator']=='codex' and ready['source']=='DIRECT_USER_AUTHORIZATION' and ready['userProvided'] is False and ready['diagnosticId']==s['diagnosticId'] and ready['scopePin']==sp and ready['approvalPin']==ap)
    if age:fresh(ready['observedAt'],120);fresh(proof['observedAt'],120)
    if new:
        for p in [root/'.private-a126-stdout',root/'.private-a126-stderr',*[root/'evidence'/n for n in ('A119-MINIMAL-ATTEMPT.json','A119-MINIMAL-RESULT.json','A119-MINIMAL-OUTER-RESULT.json','A119-MINIMAL-CELL-NATIVE_NO_FETCH.json','A119-MINIMAL-CELL-CONTEXT_CONTINUE.json')]]:require(not os.path.lexists(p))
    snapshot={'scopePin':sp,'sourceFreezePin':fp,'approvalPin':ap,'reviewPin':h.pin(s['preflightReviewPath']),'readyPin':h.pin(s['readyPath']),'rootPreflightPin':pp,'browserManifestPin':mp}
    require(previous is None or snapshot==previous)
    return s,snapshot

def finite(value,identity):
    if value.get('kind')=='A119_TWO_ARM_MINIMAL_BOOTSTRAP_FAILURE':
        require(set(value)==set('schemaVersion kind task diagnosticId error businessAccepted wholeOrdinalAccepted historicalUnknownCleared noDirectBypassProven privateRawContentExported'.split()) and value.get('task')=='A119' and value.get('diagnosticId')==identity and value.get('error')=='A119_MINIMAL_BOOTSTRAP_REFUSED' and all(value.get(k) is False for k in ('businessAccepted','wholeOrdinalAccepted','historicalUnknownCleared','noDirectBypassProven','privateRawContentExported')))
        return False
    keys=set('schemaVersion kind task diagnosticId status classification cells armsAttempted observationsComplete allOwnedClosuresProven noDirectBypassProven hostGuardRequired businessAccepted wholeOrdinalAccepted historicalUnknownCleared credentials databaseRedis businessRuns fullRuns automaticRetries privateRawContentExported'.split())
    require(set(value)==keys and type(value.get('schemaVersion')) is int and value['schemaVersion']==1 and value.get('kind')=='A119_TWO_ARM_MINIMAL_OBSERVATION' and value.get('task')=='A119' and value.get('diagnosticId')==identity)
    require(value.get('businessAccepted') is False and value.get('wholeOrdinalAccepted') is False and value.get('historicalUnknownCleared') is False and value.get('noDirectBypassProven') is False and value.get('hostGuardRequired') is False and value.get('privateRawContentExported') is False)
    require(value.get('status') in ('PAIR_OBSERVED','INCOMPLETE_RETAIN') and value.get('classification') in ('CONTEXT_INTERCEPTION_INVOLVEMENT','BOTH_TERMINALS_PRESENT','COMMON_PATH_UNRESOLVED','INCONCLUSIVE_REVERSED','INCONCLUSIVE_INVALID'))
    cells=value.get('cells');require(type(cells) is list and 1<=len(cells)<=2 and value.get('armsAttempted')==len(cells))
    for name,row in zip(('NATIVE_NO_FETCH','CONTEXT_CONTINUE'),cells):
        fields=set('arm deadlineMs flags originalCaptured observerFailed observerFailureCode originalResourceType pageTerminal contextTerminal cdpTerminal cdpCandidateProven scopeObservedRequests scopeViolations scopeInScope normalProxyConfigured loopbackProxyConfigured noDirectBypassProven originalTerminalProven closure allClosed networkValid requestCounts guardRejectionReasons apiRejectionReasons guardRejectionSumMatches apiRejectionSumMatches routeRefused code validContrastCell proxyTerminalNeverAccepted businessAcceptance historicalUnknownCleared reuseApproved'.split())
        require(type(row) is dict and set(row)==fields)
        for field,names in [('flags','oldSession upstreamReady switchMarked reloaded targetSession released targetEmpty'),('closure','observer scopeObserver context browser gate frontend guard upstream portsFree')]:
            require(type(row[field]) is dict and set(row[field])==set(names.split()) and all(x is None or type(x) is bool for x in row[field].values()))
        require(type(row['requestCounts']) is dict and set(row['requestCounts'])==set('accepted rejected invalidUpstream errors apiAccepted apiRejected'.split()) and all(x is None or type(x) is int and 0<=x<=65 for x in row['requestCounts'].values()))
        for reasonField,names in [('guardRejectionReasons','METHOD BODY PRIVATE_HEADERS HOST ABSOLUTE_ORIGIN PHASE_PATH_QUERY BUDGET CONNECT UPGRADE CHECK_CONTINUE'),('apiRejectionReasons','METHOD HOST PATH')]:
            require(type(row[reasonField]) is dict and set(row[reasonField])==set(names.split()) and all(x is None or type(x) is int and 0<=x<=65 for x in row[reasonField].values()))
        require(all(row[k] is None or type(row[k]) is bool for k in ('guardRejectionSumMatches','apiRejectionSumMatches')))
        require(row.get('arm')==name and row.get('noDirectBypassProven') is False and row.get('businessAcceptance') is False and row.get('historicalUnknownCleared') is False and row.get('reuseApproved') is False)
    require(all(type(value.get(k)) is int and value[k]==0 for k in ('credentials','databaseRedis','businessRuns','fullRuns','automaticRetries')))
    return value.get('observationsComplete') is True and len(cells)==2 and all(c.get('validContrastCell') is True and c.get('allClosed') is True and all(v is True for v in c['closure'].values()) and all(v is True for v in c['flags'].values()) and c.get('guardRejectionSumMatches') is True and c.get('apiRejectionSumMatches') is True for c in cells) and value.get('allOwnedClosuresProven') is True

def main(args):
    require(len(args)==3 and args[0]=='--execute');os.umask(0o077);h=helpers();file=h.path(args[1]);s,snapshot=admit(h,file,args[2],new=True);root=h.path(s['outputRoot']);h.PACKAGE=root
    h.put(root/'evidence/A119-MINIMAL-ATTEMPT.json',{'task':'A119','diagnosticId':s['diagnosticId'],'attempts':1,'automaticRetry':False,**snapshot})
    def cancel(_n,_frame):h.CANCELLED=True;raise RuntimeError('A119_MINIMAL_CANCELLED')
    prior={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:
        require(os.environ.get('HOME')=='/Users/linzhenyue');env={'HOME':os.environ['HOME'],'PATH':'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin','LANG':'C.UTF-8','TMPDIR':'/private/tmp'}
        lifecycle=h.run_process([str(NODE),str(HERE/'bootstrap.mjs'),'--scope',str(file),args[2]],env,root,240,lambda:admit(h,file,args[2],snapshot))
        rp=None;observed=False;failure=None
        try:
            admit(h,file,args[2],snapshot,age=False);p=root/'evidence/A119-MINIMAL-RESULT.json';st=p.lstat();require(st.st_uid==os.getuid() and st.st_nlink==1 and stat.S_IMODE(st.st_mode)==0o600 and st.st_mtime_ns>=lifecycle['startedNs']);observed=finite(h.json_read(p),s['diagnosticId']);rp=h.pin(p)
        except BaseException:failure='A119_MINIMAL_RESULT_UNKNOWN_RETAIN'
        closed=lifecycle['childStarted'] and lifecycle['closed'] and lifecycle['exitCode']==0 and not lifecycle['failureCode'] and not lifecycle['cancelled'] and not h.CANCELLED
        receipt={'task':'A119','diagnosticId':s['diagnosticId'],'status':'PAIR_RECORDED_ROOT_BROWSER_CLOSURE_PENDING' if closed and observed else 'INCOMPLETE_RETAIN','lifecycle':lifecycle,'resultPin':rp,'failureCode':failure,'requiresRootBrowserNativeClosureProof':True,'businessAccepted':False,'wholeOrdinalAccepted':False,'historicalUnknownCleared':False,'noDirectBypassProven':False,'automaticRetries':0,'privateRawContentExported':False,**snapshot}
        h.put(root/'evidence/A119-MINIMAL-OUTER-RESULT.json',receipt);print(json.dumps({'task':'A119','diagnosticId':s['diagnosticId'],'status':receipt['status'],'closed':lifecycle['closed'],'resultPin':rp,'businessAccepted':False,'noDirectBypassProven':False}))
        return 0 if closed and observed else 1
    finally:
        for n,v in prior.items():signal.signal(n,v)

if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:print('{"task":"A119","status":"REFUSED_RETAIN","error":"A119_MINIMAL_OUTER_REFUSED","businessAccepted":false,"noDirectBypassProven":false}');sys.exit(1)

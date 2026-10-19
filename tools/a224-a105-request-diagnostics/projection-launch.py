"""One reviewed, closed-process unknown-only projection; never forwards raw IO."""
from pathlib import Path
import datetime,hashlib,importlib.util,json,os,re,signal,stat,subprocess,time
ROOT=Path(__file__).resolve().parent
OUT=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-request-diagnostics-20261019-1029')
E=OUT/'evidence'
PYTHON='/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11'
PYTHON_SHA='68100c5188b837802c7ae52398389d121b1c063ed244dec11649775b539c3a30'
RUN='1faf049c385b40108a643647e7a562a1'
ENUM_SOURCE=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945/evidence/next-a105-failure-projection-readiness.json')
ENUM_SHA='8944cd6bdad42d6c8d009b19d9797ca607fa6163b40089f1a394e220752a3d98'
KEYS={'schemaVersion','task','runId','status','code','unknownFileCount','unknownsOmittedByOutputBound','unknowns','earliestPersistedUnknownOrdinal','rootCauseProven','firstActualUnknownProven','journalOrderOnly','stableInputsVerified','publicLogoutCausallyLinked','cleanupAuthorized','retryAuthorized','oldEvidencePreserved'}
FAILURES={'INPUT_SCOPE_REFUSED','INPUT_PERMISSION_REFUSED','INPUT_IDENTITY_CHANGED','INPUT_LIMIT_EXCEEDED','INPUT_SCHEMA_REFUSED','DUPLICATE_METADATA_KEY','PROJECTION_INTERRUPTED','PROJECTION_UNCLASSIFIED_FAILURE','OUTPUT_SCHEMA_REFUSED','CLI_ARGUMENT_REFUSED'}
def sha(p):
    h=hashlib.sha256()
    with open(p,'rb') as f:
        for b in iter(lambda:f.read(1048576),b''):h.update(b)
    return h.hexdigest()
def unique_pairs(pairs):
    d={}
    for k,v in pairs:
        if k in d:raise ValueError()
        d[k]=v
    return d
def validate_projection(raw,allowed_codes):
    assert type(raw) is bytes and 0<len(raw)<=8192
    d=json.loads(raw.decode('utf-8'),object_pairs_hook=unique_pairs)
    assert type(d) is dict and set(d)==KEYS
    assert type(d['schemaVersion']) is int and d['schemaVersion']==1 and d['task']=='A105_REQUEST_FAILURE_DIAGNOSTIC' and d['runId']==RUN
    for k in ['rootCauseProven','firstActualUnknownProven','publicLogoutCausallyLinked','cleanupAuthorized','retryAuthorized']:assert d[k] is False
    for k in ['journalOrderOnly','oldEvidencePreserved']:assert d[k] is True
    count=d['unknownFileCount'];omitted=d['unknownsOmittedByOutputBound'];rows=d['unknowns'];first=d['earliestPersistedUnknownOrdinal']
    assert type(count) is int and 0<=count<=16 and type(omitted) is int and 0<=omitted<=16
    assert type(rows) is list and len(rows)<=4 and omitted==count-len(rows)
    ordinals=[]
    for row in rows:
        assert type(row) is dict and set(row)=={'ordinal','receiptId','code'}
        assert type(row['ordinal']) is int and 0<=row['ordinal']<=999999 and type(row['code']) is str and row['code'] in allowed_codes
        assert row['receiptId'] is None or type(row['receiptId']) is str and re.fullmatch(re.escape(RUN)+r':a105:(?:0|[1-9][0-9]{0,5})',row['receiptId'],re.ASCII)
        ordinals.append(row['ordinal'])
    assert (first is None or type(first) is int) and ordinals==sorted(set(ordinals)) and first==(ordinals[0] if ordinals else None)
    if d['status']=='REFUSED':assert d['code'] in FAILURES and count==0 and rows==[] and first is None and d['stableInputsVerified'] is False
    elif d['status']=='NO_DURABLE_UNKNOWN':assert d['code']=='NO_DURABLE_UNKNOWN' and count==0 and rows==[] and d['stableInputsVerified'] is True
    else:assert d['status']=='PROJECTED_METADATA_ONLY' and d['code']=='NONE' and 1<=count<=16 and len(rows)==min(count,4) and d['stableInputsVerified'] is True
    return d
def pin_check(pin):
    p=Path(pin['path']);a=p.lstat();assert str(p)==str(p.resolve()) and not p.is_symlink() and stat.S_ISREG(a.st_mode)
    assert sha(p)==pin['sha256'];b=p.lstat()
    assert all(getattr(a,k)==getattr(b,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns'])
    if 'bytes' in pin:assert a.st_size==pin['bytes']
def durable(p,d):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(d,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def main():
    assert len(os.sys.argv)==1 and sha(PYTHON)==PYTHON_SHA and sha(ENUM_SOURCE)==ENUM_SHA
    assert str(OUT.resolve())==str(OUT) and str(E.resolve())==str(E) and E.stat().st_uid==os.getuid()
    freeze_path=OUT/'SOURCE-FREEZE.json';freeze=json.loads(freeze_path.read_text());review=json.loads((E/'PROJECTION-SAFETY-REVIEW.json').read_text())
    assert freeze['task']=='A105_REQUEST_FAILURE_DIAGNOSTIC' and freeze['retainedRunId']==RUN
    assert review['actualProjectionApproved'] is True and review['sourceFreezeSha256']==sha(freeze_path)
    assert review['openP1P2']==0 and review['tier']==1
    for pin in freeze['files']+review['inputPins']:pin_check(pin)
    assert {str(ROOT/x) for x in ['project-unknown.py','projection-launch.py','protection.py']}<={p['path'] for p in freeze['files']}
    task=json.loads((OUT/'TASK.json').read_text());assert task['plannedTier1Projections']==1 and task['plannedBusinessRuns']==0 and task['tier2MetadataReadAuthorized'] is False and task['retainedRunId']==RUN
    allowed=set(json.loads(ENUM_SOURCE.read_text())['allowedCodeEnum'])
    spec=importlib.util.spec_from_file_location('a105_diagnostic_protection',ROOT/'protection.py');protection=importlib.util.module_from_spec(spec);spec.loader.exec_module(protection)
    before=protection.check_protection();durable(E/'READONLY-PREFLIGHT.json',before)
    durable(E/'PROJECTION-ATTEMPT.json',{'task':task['task'],'retainedRunId':RUN,'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceFreezeSha256':sha(freeze_path),'attempts':1,'tier':1,'automaticRetry':False})
    child=None;code=None;cancelled=[];timed_out=False;wait_error=False;parsed=None;projection_state='ABSENT';published=False;post=None;post_ok=False
    stdout=OUT/'.private-projection-stdout';stderr=OUT/'.private-projection-stderr';begin=time.monotonic()
    def forward(sig,frame):
        cancelled.append(signal.Signals(sig).name)
        if child is not None and child.poll() is None:
            try:child.send_signal(sig)
            except ProcessLookupError:pass
    previous={s:signal.signal(s,forward) for s in [signal.SIGHUP,signal.SIGINT,signal.SIGTERM]}
    try:
        try:
            with os.fdopen(os.open(stdout,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as so,os.fdopen(os.open(stderr,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as se:
                if not cancelled:
                    for pin in freeze['files']+review['inputPins']:pin_check(pin)
                    if not cancelled:
                        child=subprocess.Popen([PYTHON,'-I','-B','-S',str(ROOT/'project-unknown.py')],cwd=ROOT,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'},stdin=subprocess.DEVNULL,stdout=so,stderr=se,start_new_session=True)
                        if cancelled and child.poll() is None:child.send_signal(signal.SIGTERM)
                        try:code=child.wait(timeout=30)
                        except subprocess.TimeoutExpired:timed_out=True
                        except BaseException:wait_error=True
                so.flush();se.flush();os.fsync(so.fileno());os.fsync(se.fileno())
        except BaseException:wait_error=True
        finally:
            if child is not None and child.poll() is None:
                try:
                    if timed_out:
                        child.kill()
                        try:code=child.wait(timeout=5)
                        except subprocess.TimeoutExpired:wait_error=True
                    else:
                        child.send_signal(signal.SIGTERM)
                        try:code=child.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            child.kill()
                            try:code=child.wait(timeout=5)
                            except subprocess.TimeoutExpired:wait_error=True
                except BaseException:wait_error=True
            if child is not None and child.poll() is not None:code=child.returncode
        closed=child is not None and child.poll() is not None
        if closed and stdout.is_file() and not stdout.is_symlink() and stdout.stat().st_size<=8192:
            try:
                parsed=validate_projection(stdout.read_bytes(),allowed)
                assert code==(1 if parsed['status']=='REFUSED' else 0)
                projection_state='VALIDATED_FINITE_SCHEMA'
            except BaseException:parsed=None;projection_state='REJECTED_OUTPUT'
        if parsed is not None:
            try:durable(E/'UNKNOWN-PROJECTION.json',parsed);published=True
            except BaseException:projection_state='PUBLICATION_FAILED'
        try:post=protection.check_protection();post_ok=True;durable(E/'READONLY-POSTFLIGHT.json',post)
        except BaseException:post_ok=False
        receipt={'task':task['task'],'retainedRunId':RUN,'tier':1,'childStarted':child is not None,'childClosed':closed,'childExitCode':code,'watchdogTimedOut':timed_out,'projectionDeadlineSeconds':30,'timeoutAction':'KILL_NO_READ_GRACE','processCloseGraceSeconds':10,'waitError':wait_error,'outerCancelled':bool(cancelled),'receivedSignals':cancelled,'elapsedSeconds':time.monotonic()-begin,'sourceFreezeSha256':sha(freeze_path),'projectionState':projection_state,'projectionStatus':parsed['status'] if parsed else None,'publicProjectionPersisted':published,'projection':None if not published else {'path':str(E/'UNKNOWN-PROJECTION.json'),'sha256':sha(E/'UNKNOWN-PROJECTION.json')},'protectionAfterVerified':post_ok,'businessRuns':0,'wholeOrdinalAccepted':False,'rootCauseProven':False,'cleanupPerformed':False,'privateRawStreamsForwarded':False}
        durable(E/'PROJECTION-EXECUTION.json',receipt)
        ok=closed and code==0 and not timed_out and not wait_error and not cancelled and published and parsed is not None and parsed['status']!='REFUSED' and post_ok
        print(json.dumps({k:receipt[k] for k in ['childClosed','childExitCode','projectionStatus','projectionState','protectionAfterVerified','elapsedSeconds','wholeOrdinalAccepted']}))
        return 0 if ok and not cancelled else 1
    finally:
        for sig,handler in previous.items():signal.signal(sig,handler)
if __name__=='__main__':
    try:code=main()
    except BaseException:print('{"status":"PROJECTION_LAUNCH_REFUSED","rawErrorForwarded":false}');code=1
    raise SystemExit(code)

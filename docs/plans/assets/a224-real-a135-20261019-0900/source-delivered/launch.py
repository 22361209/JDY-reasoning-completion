#!/usr/bin/env python3
"""One exact A135 attempt; private child streams are never forwarded."""
import datetime, hashlib, json, os, pathlib, signal, stat, subprocess, time

ROOT=pathlib.Path(__file__).resolve().parent
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900')
EVIDENCE=OUT/'evidence'
NODE='/opt/homebrew/Cellar/node/26.5.1/bin/node'
NODE_SHA='84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc'
RUN='03bda800209b'

def sha(p):
    h=hashlib.sha256()
    with open(p,'rb') as f:
        for b in iter(lambda:f.read(1048576),b''): h.update(b)
    return h.hexdigest()

def check_pin(pin):
    p=pathlib.Path(pin['path']); before=p.lstat()
    assert stat.S_ISREG(before.st_mode) and not p.is_symlink() and str(p.resolve())==pin['realpath']==str(p)
    assert sha(p)==pin['sha256']
    after=p.lstat(); assert all(getattr(before,k)==getattr(after,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns'])
    if 'bytes' in pin: assert before.st_size==pin['bytes']

def write_json(p,value):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f: json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try: os.fsync(fd)
    finally: os.close(fd)

def main():
    assert len(os.sys.argv)==1 and len(NODE_SHA)==64 and sha(NODE)==NODE_SHA
    assert os.path.realpath('/opt/homebrew/bin/docker')=='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
    assert sha('/opt/homebrew/Cellar/docker/29.6.0/bin/docker')=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
    freeze_path=OUT/'SOURCE-FREEZE.json'; freeze=json.loads(freeze_path.read_text())
    assert freeze['runId']==RUN and freeze['packageRoot']==str(ROOT)
    for pin in freeze['files']:check_pin(pin)
    assert any(p['path']==str(ROOT/'launch.py') for p in freeze['files'])
    review=json.loads((EVIDENCE/'FINAL-PREFLIGHT-REVIEW.json').read_text())
    assert review['actualRunApproved'] is True and review['sourceFreezeSha256']==sha(freeze_path) and review['runId']==RUN
    for pin in review['inputPins']:check_pin(pin)
    plan=json.loads((EVIDENCE/'A135-PLAN.json').read_text());assert plan['runId']==RUN
    for pin in plan['inputPins']+plan['artifactPins']+[plan['operatorAuthorization']]:check_pin(pin)
    ext=json.loads((ROOT/'EXTERNAL-INPUTS.json').read_text())
    for a in ext['runtimeAliases']:
        p=pathlib.Path(a['path']);assert p.is_symlink() and os.readlink(p)==a['target'] and str(p.resolve())==a['realpath']
    for p in [OUT/'actual',OUT/'actual/project']:
        st=p.lstat();assert stat.S_ISDIR(st.st_mode) and not p.is_symlink() and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o700 and p.resolve()==p
    assert not list((OUT/'actual/project').iterdir())
    for p in [plan['runDir'],plan['privateRoot'],plan['runDir']+'-approval']:assert not os.path.lexists(p)
    write_json(EVIDENCE/'A135-OUTER-ATTEMPT.json',{'runId':RUN,'attempts':1,'automaticRetry':False,'startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceFreezeSha256':sha(freeze_path)})
    args=[NODE,str(ROOT/'stage/scripts/human-only-run.mjs'),'--plan',str(EVIDENCE/'A135-PLAN.json'),'--approval',str(EVIDENCE/'A135-APPROVAL.json'),'--ready',str(EVIDENCE/'A135-READY.json')]
    stdout=OUT/'.private-a135-stdout';stderr=OUT/'.private-a135-stderr'
    env={k:os.environ[k] for k in ['HOME','USER','TMPDIR'] if k in os.environ};env.update(PATH='/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',LANG='C.UTF-8')
    begin=time.monotonic();timed_out=False;child=None;code=None;cancelled=[];wait_error=False
    def forward(sig,frame):
        cancelled.append(signal.Signals(sig).name)
        if child is not None and child.poll() is None:
            try:child.send_signal(sig)
            except ProcessLookupError:pass
    previous={sig:signal.signal(sig,forward) for sig in [signal.SIGHUP,signal.SIGINT,signal.SIGTERM]}
    try:
        try:
            with os.fdopen(os.open(stdout,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as so,os.fdopen(os.open(stderr,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as se:
                if not cancelled:
                    child=subprocess.Popen(args,cwd=ROOT,env=env,stdout=so,stderr=se,start_new_session=True)
                    if cancelled and child.poll() is None:child.send_signal(signal.SIGTERM)
                    try:code=child.wait(timeout=1900)
                    except subprocess.TimeoutExpired:
                        timed_out=True
                        if child.poll() is None:child.send_signal(signal.SIGTERM)
                        try:code=child.wait(timeout=30)
                        except subprocess.TimeoutExpired:
                            if child.poll() is None:child.kill()
                            try:code=child.wait(timeout=15)
                            except subprocess.TimeoutExpired:wait_error=True
                    except BaseException:
                        wait_error=True
                        if child.poll() is None:child.send_signal(signal.SIGTERM)
                        try:code=child.wait(timeout=30)
                        except subprocess.TimeoutExpired:
                            if child.poll() is None:child.kill()
                            try:code=child.wait(timeout=15)
                            except subprocess.TimeoutExpired:wait_error=True
                so.flush();se.flush();os.fsync(so.fileno());os.fsync(se.fileno())
        except BaseException:
            wait_error=True
        finally:
            if child is not None and child.poll() is None:
                wait_error=True
                try:
                    child.send_signal(signal.SIGTERM)
                    try:code=child.wait(timeout=30)
                    except subprocess.TimeoutExpired:
                        if child.poll() is None:child.kill()
                        try:code=child.wait(timeout=15)
                        except subprocess.TimeoutExpired:pass
                except BaseException:pass
            if child is not None and child.poll() is not None:code=child.returncode
        result_path=EVIDENCE/'A135-EXECUTION-RESULT.json';result=None;result_state='ABSENT'
        if result_path.exists():
            try:
                candidate=json.loads(result_path.read_text())
                assert candidate['runId']==RUN and candidate['status'] in ['HUMAN_ONLY_PASS','HUMAN_ONLY_FAILED','HUMAN_ONLY_CANCELLED'] and type(candidate['retainData']) is bool and candidate['outerClosedExitRequired'] is True
                result=candidate;result_state='PARSED_FIXED_ENVELOPE'
            except Exception:result_state='INVALID_FIXED_ENVELOPE'
        receipt={'runId':RUN,'childStarted':child is not None,'childExitCode':code,'childClosed':child is not None and child.poll() is not None,'watchdogTimedOut':timed_out,'waitError':wait_error,'outerCancelled':bool(cancelled),'receivedSignals':list(cancelled),'elapsedSeconds':time.monotonic()-begin,'sourceFreezeSha256':sha(freeze_path),'executionResultState':result_state,'executionResult':None if result is None else {'path':str(result_path),'sha256':sha(result_path),'bytes':result_path.stat().st_size,'status':result['status'],'retainData':result['retainData']},'privateStreams':[{'path':str(p),'sha256':sha(p),'bytes':p.stat().st_size} for p in [stdout,stderr] if p.is_file()],'actualAcceptanceClaim':False,'fullRuns':0}
        write_json(EVIDENCE/'A135-OUTER-EXECUTION.json',receipt)
        # A signal during final persistence must still prevent a successful exit.
        passed=receipt['childClosed'] and code==0 and not timed_out and not wait_error and not cancelled and result and result['status']=='HUMAN_ONLY_PASS' and result['retainData'] is False
        print(json.dumps({k:receipt[k] for k in ['runId','childExitCode','childClosed','watchdogTimedOut','outerCancelled','elapsedSeconds','executionResult','actualAcceptanceClaim']}))
        return 0 if passed and not cancelled else 1
    finally:
        for sig,handler in previous.items():signal.signal(sig,handler)

if __name__=='__main__':
    raise SystemExit(main())

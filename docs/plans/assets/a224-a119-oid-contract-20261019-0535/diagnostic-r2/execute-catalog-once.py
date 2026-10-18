import pathlib, json, hashlib, os, stat, subprocess, signal, time, datetime, sys

R = pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
O = pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-oid-contract-20261019-0535/diagnostic-r2')
P = R / 'tools/a224-a119-oid-contract'
NODE = '/opt/homebrew/Cellar/node/26.5.1/bin/node'
DOCKER = '/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
PYTHON = '/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11'
RUN = 'd33d27e25254431297e9b69feead5a1d'
SQL_SHA = 'f448ea12bfa14b84d5c5cdc708d70c8486f2c9ba073ae270c142e8c716c1d4c1'
ENV = {'PATH':'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', 'HOME':'/Users/linzhenyue', 'LANG':'C', 'LC_ALL':'C', 'TMPDIR':'/private/tmp'}
SOURCE_PATHS = [str(P/'catalog-diagnostic-r2/catalog-diagnostic-runner.mjs'), str(P/'stage/scripts/catalog-diagnostic-sql.mjs'), str(R/'tools/a224-a119-java-baseline/stage/scripts/retained-db-contract.mjs')]

def identity(s):
    return (s.st_dev,s.st_ino,s.st_uid,s.st_mode,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)

def stable_read(path, maximum=268435456):
    path = pathlib.Path(path)
    before = path.lstat()
    assert stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid() and before.st_nlink == 1
    assert not before.st_mode & 0o022 and 0 < before.st_size <= maximum and path.resolve() == path
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as stream:
        assert identity(before) == identity(os.fstat(stream.fileno()))
        content = stream.read()
        assert len(content) == before.st_size and identity(before) == identity(os.fstat(stream.fileno()))
    assert identity(before) == identity(path.lstat()) and path.resolve() == path
    return content

def pin(path):
    content = stable_read(path)
    return {'path':str(path),'sha256':hashlib.sha256(content).hexdigest(),'bytes':len(content)}

def write_new(path, value):
    assert path.parent.resolve() == path.parent
    parent = path.parent.lstat()
    assert stat.S_ISDIR(parent.st_mode) and parent.st_uid == os.getuid() and not parent.st_mode & 0o022
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream, indent=2); stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
    directory = os.open(path.parent, os.O_RDONLY | os.O_NOFOLLOW)
    try: os.fsync(directory)
    finally: os.close(directory)

def admit():
    assert sys.executable == PYTHON and sys.flags.isolated and sys.flags.no_site and sys.dont_write_bytecode
    freeze = json.loads(stable_read(O/'DIAGNOSTIC-FREEZE.json', 65536))
    review = json.loads(stable_read(O/'evidence/DIAGNOSTIC-CODE-REVIEW.json', 65536))
    detail = json.loads(stable_read(O/'evidence/DIAGNOSTIC-REVIEW-DETAIL.json', 65536))
    assert set(freeze) == {'contractVersion','task','runId','mode','statementSha256','sources','tools'}
    assert freeze['contractVersion'] == 1 and freeze['task'] == 'A119_PG16_OID_CATALOG_CONTRACT'
    assert freeze['runId'] == RUN and freeze['mode'] == 'READ_ONLY_CATALOG_DIAGNOSTIC' and freeze['statementSha256'] == SQL_SHA
    assert review == {'contractVersion':1,'decision':'APPROVED','freezeSha256':pin(O/'DIAGNOSTIC-FREEZE.json')['sha256'],'openP1':0,'openP2':0}
    assert detail['decision'] == 'APPROVED' and detail['openP1'] == 0 and detail['openP2'] == 0
    assert detail['launcher'] == pin(pathlib.Path(__file__)) and detail['python'] == pin(pathlib.Path(PYTHON))
    assert detail['freeze'] == pin(O/'DIAGNOSTIC-FREEZE.json') and detail['smallReview'] == pin(O/'evidence/DIAGNOSTIC-CODE-REVIEW.json')
    for rows, paths in [(freeze['sources'],SOURCE_PATHS),(freeze['tools'],[NODE,DOCKER])]:
        assert len(rows) == len(paths) and set(x['path'] for x in rows) == set(paths)
        for item in rows:
            assert set(item) == {'path','sha256','bytes'} and item == pin(pathlib.Path(item['path']))
    assert next(x for x in freeze['sources'] if x['path'] == SOURCE_PATHS[2])['sha256'] == 'c54b2da1e5d841773898ee9fe72bace2cdaaca33f04d1899e9274b85f2243a5d'
    for name in ['catalog-diagnostic-claim.json','catalog-diagnostic-result.json','catalog-diagnostic-execution.json']:
        assert not os.path.lexists(O/'evidence'/name)
    return {'freeze':pin(O/'DIAGNOSTIC-FREEZE.json'),'review':pin(O/'evidence/DIAGNOSTIC-CODE-REVIEW.json'),'reviewDetail':pin(O/'evidence/DIAGNOSTIC-REVIEW-DETAIL.json'),'launcher':pin(pathlib.Path(__file__))}

def main():
    started = datetime.datetime.now(datetime.timezone.utc); tick = time.monotonic()
    child = None; cancelled = []; previous = {}; code = None; binding = None; private = None; closed = False
    def cancel(number, frame):
        cancelled.append(signal.Signals(number).name)
        if child is not None and child.poll() is None:
            try: child.send_signal(number)
            except ProcessLookupError: pass
    for sig in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP): previous[sig] = signal.signal(sig,cancel)
    try:
        assert len(sys.argv) == 1
        binding = admit()
        if not cancelled:
            private = O/'.private-catalog-stdio'; private.mkdir(mode=0o700)
            with (private/'stdout').open('xb') as stdout, (private/'stderr').open('xb') as stderr:
                os.chmod(private/'stdout',0o600); os.chmod(private/'stderr',0o600)
                if not cancelled:
                    child = subprocess.Popen([NODE,SOURCE_PATHS[0],'--execute-once'],cwd=R,env=ENV,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,start_new_session=False)
                    if cancelled and child.poll() is None: child.send_signal(signal.SIGTERM)
                    code = child.wait(); closed = child.returncode is not None
        receipt = {'contractVersion':1,'runId':RUN,'kind':'A119_CATALOG_DIAGNOSTIC_EXECUTION','startedAt':started.isoformat(),'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'elapsedSeconds':time.monotonic()-tick,'binding':binding,'exitCode':code,'childWaitCompleted':closed,'cancelled':bool(cancelled),'signals':list(cancelled),'actualRuns':int(child is not None),'fullRuns':0,'automaticRetry':False,'cleanupAttempted':False,'rawStdioRead':False,'stdioMetadataOnly':[{'path':str(private/name),'bytes':(private/name).stat().st_size} for name in ['stdout','stderr']] if private else []}
        write_new(O/'evidence/catalog-diagnostic-execution.json',receipt)
        okay = closed and code == 0 and not cancelled
        print(json.dumps({'launcherOk':okay,'exitCode':code,'childWaitCompleted':closed,'cancelled':bool(cancelled),'actualRuns':int(child is not None)}),flush=True)
        return 0 if okay else 1
    except Exception:
        if child is not None and child.poll() is None:
            child.send_signal(signal.SIGTERM); child.wait()
        print('{"launcherOk":false,"code":"CATALOG_LAUNCHER_UNCONFIRMED"}',flush=True)
        return 1
    finally:
        for sig, handler in previous.items(): signal.signal(sig,handler)

if __name__ == '__main__': sys.exit(main())

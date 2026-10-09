"""Own only this manual browser lifetime; preserve across chat tool turns."""
import datetime, hashlib, json, os, stat, subprocess, sys, time
from pathlib import Path
OUT = Path(__file__).resolve().parent
PRIVATE = OUT / 'private'
EVIDENCE = OUT / 'evidence'
CONTROL = PRIVATE / 'manual-browser-control.json'
RECEIPT = EVIDENCE / 'browser-lifetime.json'
OBSERVER = OUT / 'observer.mjs'
RUNTIME = OUT / 'runtime.py'
def check(value, message):
    if not value: raise RuntimeError(message)
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def save(path, value, private=False):
    data = json.dumps(value, indent=2) + '\n'
    temporary = path.with_name('.' + path.name + '.new-' + str(os.getpid()) + '-' + str(time.time_ns()))
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    fd = os.open(temporary, flags, 0o600 if private else 0o644)
    with os.fdopen(fd, 'w') as f: f.write(data)
    os.replace(temporary, path)
    if private: path.chmod(0o600)
def identity(pid):
    start = subprocess.check_output(['/bin/ps', '-p', str(pid), '-o', 'lstart='], text=True).strip()
    pgid = int(subprocess.check_output(['/bin/ps', '-p', str(pid), '-o', 'pgid='], text=True))
    cwd = subprocess.check_output(['/usr/sbin/lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn'], text=True)
    check('n' + str(OUT) in cwd.splitlines(), 'Owned browser controller cwd mismatch')
    return {'pid': pid, 'lstart': start, 'pgid': pgid, 'cwd': str(OUT)}
def resources():
    r = json.loads((EVIDENCE / 'resources-created.json').read_text())
    i = json.loads((EVIDENCE / 'identities-created.json').read_text())
    check(r['runId'] == i['runId'] == 'bdfa5ffa9bcb47e8b084b63695f91601', 'Current-run binding mismatch')
    check(r['ports']['frontend'] == 15242 and r['ports']['backend'] == 18242, 'Unexpected manual target')
    return r
def load():
    m = CONTROL.lstat()
    check(stat.S_ISREG(m.st_mode) and m.st_uid == os.getuid() and m.st_nlink == 1
          and not m.st_mode & 0o077, 'Unsafe browser control file')
    state = json.loads(CONTROL.read_text())
    check(state['workspace'] == str(OUT) and state['runId'] == resources()['runId'], 'Foreign browser control')
    check(state['observerSha256'] == sha(OBSERVER) and state['runtimeSha256'] == sha(RUNTIME)
          and state['supervisorSha256'] == sha(Path(__file__)), 'Browser/runtime source drift')
    return state
def group_members(pgid):
    p = subprocess.run(['/usr/bin/pgrep', '-g', str(pgid)], capture_output=True, text=True)
    check(p.returncode in (0, 1), 'Cannot enumerate owned browser group')
    return sorted(int(v) for v in p.stdout.splitlines())
def launch():
    r = resources()
    check(not CONTROL.exists(), 'Manual browser controller already prepared; inspect status first')
    previous = EVIDENCE / 'manual-result.json'
    if previous.exists():
        old = json.loads(previous.read_text())
        check(old['runId'] == r['runId'] and old.get('phase') == 'WAREHOUSE_INITIAL_LOGIN'
              and not old.get('finishedAt') and not any(v.get('completedAt') for v in old['checkpoints']),
              'Existing manual actions need review before restarting observer')
        check(not any(v['method'] in ('POST', 'PUT', 'PATCH', 'DELETE') for v in old['requests']),
              'Do not restart after an existing password or business action')
        backup = EVIDENCE / 'manual-result-attempt-01-interrupted.json'
        check(not backup.exists(), 'Prior handover evidence already preserved')
        backup.write_bytes(previous.read_bytes())
    env = {k: os.environ[k] for k in ('HOME', 'PATH')}
    proc = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), 'supervise'], cwd=OUT,
        env=env, start_new_session=True, stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    own = identity(proc.pid)
    check(own['pgid'] == proc.pid and own['pgid'] != os.getpgrp(), 'Supervisor group not isolated')
    state = {'runId': r['runId'], 'workspace': str(OUT), 'createdAt': now(),
        'supervisor': own, 'observerSha256': sha(OBSERVER), 'runtimeSha256': sha(RUNTIME),
        'supervisorSha256': sha(Path(__file__)), 'noNewIdentitiesOrDatabase': True}
    save(RECEIPT, {'runId': r['runId'], 'status': 'STARTING', 'supervisor': own,
        'startedAt': now(), 'manualOnly': True, 'newCredentialsCreated': False,
        'automaticCleanup': 'After observer exits and exact own group is otherwise empty, run authorized ownership-guarded cleanup'})
    save(CONTROL, state, True)
    print(json.dumps({'persistentControllerStarted': True, 'supervisorPid': proc.pid, 'runId': r['runId']}))
def supervise():
    deadline = time.monotonic() + 5
    while not CONTROL.exists():
        check(time.monotonic() < deadline, 'Controller metadata was not published')
        time.sleep(.05)
    state = load()
    check(identity(os.getpid()) == state['supervisor'], 'Supervisor identity mismatch')
    state['observerLog'] = str(PRIVATE / 'manual-observer.log')
    fd = os.open(state['observerLog'], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as log:
        proc = subprocess.Popen(['node', str(OBSERVER)], cwd=OUT,
            env={k: os.environ[k] for k in ('HOME', 'PATH')},
            stdin=subprocess.DEVNULL, stdout=log, stderr=log)
        observer_identity = identity(proc.pid)
        check(observer_identity['pgid'] == os.getpid(), 'Observer escaped owned group')
        state['observer'] = observer_identity
        save(CONTROL, state, True)
        save(RECEIPT, {'runId': state['runId'], 'status': 'RUNNING_WAITING_USER',
            'supervisor': state['supervisor'], 'observer': observer_identity,
            'manualOnly': True, 'newCredentialsCreated': False, 'startedAt': now()})
        exit_code = proc.wait()
    load()
    check(identity(os.getpid()) == state['supervisor'], 'Supervisor identity drift')
    deadline = time.monotonic() + 5
    while group_members(os.getpid()) != [os.getpid()] and time.monotonic() < deadline: time.sleep(.1)
    check(group_members(os.getpid()) == [os.getpid()], 'Browser group not empty; retain resources for ownership review')
    manual = json.loads((EVIDENCE / 'manual-result.json').read_text())
    check(manual['runId'] == state['runId'] and manual['observerPid'] == proc.pid
          and manual.get('finishedAt') and manual['manualOnly']
          and not manual['passwordInputRead'] and not manual['passwordSubmissionAutomated']
          and manual.get('browserPhysicalClosed') is True and manual.get('contextsClosed') is True,
          'No trustworthy final manual result; retain resources')
    save(RECEIPT, {'runId': state['runId'], 'status': 'BROWSER_ENDED_CLEANUP_STARTED',
        'observerExitCode': exit_code, 'manualOK': manual['ok'], 'browserGroupOtherwiseEmpty': True,
        'manualPhase': manual.get('phase'), 'browserEndedAt': now()})
    cleanup = subprocess.run([sys.executable, str(RUNTIME), 'cleanup'], cwd=OUT,
        env={k: os.environ[k] for k in ('HOME', 'PATH')}, capture_output=True, text=True, timeout=70)
    save(RECEIPT, {'runId': state['runId'], 'status': 'CLEANED' if cleanup.returncode == 0 else 'CLEANUP_BLOCKED',
        'observerExitCode': exit_code, 'manualOK': manual['ok'], 'manualPhase': manual.get('phase'),
        'browserGroupOtherwiseEmpty': True, 'cleanupExitCode': cleanup.returncode,
        'cleanupReceipt': 'cleanup.json' if cleanup.returncode == 0 else None, 'completedAt': now()})
def status():
    state = load()
    check(identity(state['supervisor']['pid']) == state['supervisor'], 'Supervisor no longer matches')
    if 'observer' in state: check(identity(state['observer']['pid']) == state['observer'], 'Observer no longer matches')
    print(json.dumps({'controllerAlive': True, 'runId': state['runId'],
        'supervisorPid': state['supervisor']['pid'], 'observerPid': state.get('observer', {}).get('pid')}))
if __name__ == '__main__':
    try: {'launch': launch, 'supervise': supervise, 'status': status}[sys.argv[1]]()
    except Exception as e:
        if sys.argv[1] == 'supervise':
            save(RECEIPT, {'status': 'RETAINED_FOR_OWNERSHIP_REVIEW', 'errorKind': type(e).__name__,
                'safeReason': str(e) if isinstance(e, RuntimeError) else type(e).__name__, 'at': now()})
        else: print(json.dumps({'ok': False, 'errorKind': type(e).__name__,
                'safeReason': str(e) if isinstance(e, RuntimeError) else type(e).__name__}))
        sys.exit(1)

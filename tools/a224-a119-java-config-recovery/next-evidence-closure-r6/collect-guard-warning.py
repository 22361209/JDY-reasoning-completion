"""One corrected, read-only projection of the already failed A220 run window."""
from pathlib import Path
import datetime, hashlib, importlib.util, json, os, selectors, subprocess, time

F = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-remaining-evidence-closure-20261020-2145')
E = F / 'evidence'
HELPER = Path('/private/tmp/a224-current-owner-visibility.py')
assert hashlib.sha256(HELPER.read_bytes()).hexdigest() == '300df507c0d21b746f307ae20cefca680700701ba54975e5d718d272541cc61b'
spec = importlib.util.spec_from_file_location('fixed_scene', HELPER)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

def put(name, value):
    fd = os.open(E/name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n'); stream.flush(); os.fsync(stream.fileno())

def canonical_identity(value):
    # Mount order is not identity. Preserve every mount field and reject duplicate
    # destinations; no mount, label, restart, or container identity is omitted.
    mounts = value['mounts']
    assert isinstance(mounts, list)
    destinations = [row['Destination'] for row in mounts]
    assert len(set(destinations)) == len(destinations)
    return {**value, 'mounts': sorted(mounts, key=lambda row: row['Destination'])}

def error_class(error):
    return 'COMMAND_TIMEOUT' if isinstance(error, subprocess.TimeoutExpired) else 'PRECONDITION_OR_IDENTITY_UNPROVEN'

def read_fixed_log_window(arguments, out):
    process = subprocess.Popen(arguments, env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin'},
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
    selector = selectors.DefaultSelector()
    buffers = {process.stdout:bytearray(),process.stderr:bytearray()}
    deadline = time.monotonic()+10
    try:
        for stream in buffers:
            os.set_blocking(stream.fileno(),False); selector.register(stream,selectors.EVENT_READ)
        total=0
        while selector.get_map():
            remaining=deadline-time.monotonic()
            if remaining<=0: raise subprocess.TimeoutExpired('fixed Docker log projection',10)
            for key,_ in selector.select(remaining):
                chunk=os.read(key.fileobj.fileno(),min(4096,65537-total))
                if not chunk: selector.unregister(key.fileobj); continue
                buffers[key.fileobj].extend(chunk); total+=len(chunk)
                if total>65536: raise RuntimeError('LOG_BYTE_LIMIT')
        remaining=deadline-time.monotonic()
        if remaining<=0: raise subprocess.TimeoutExpired('fixed Docker log projection',10)
        assert process.wait(timeout=remaining)==0
        return bytes(buffers[process.stdout]),bytes(buffers[process.stderr])
    finally:
        # This only terminates our read-only Docker CLI, never the backend.
        try:
            if process.poll() is None: process.kill()
            process.wait(timeout=1)
            out['logCommandClosed']=True
        except BaseException:
            out['logCommandCleanupErrors'].append('CLI_CLOSURE_UNPROVEN')
        selector.close()
        for stream in buffers: stream.close()

def main():
    os.umask(0o077)
    started = time.monotonic()
    out = {'task':'A220_EXISTING_RUN_GUARD_WARNING_PROJECTION_R2', 'runId':m.RUN,
        'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'sourcePin':m.pin(Path(__file__)), 'planPin':m.pin(E/'SERVER-CATEGORY-PLAN-R2.json'),
        'status':'UNKNOWN', 'firstFailure':None, 'postIdentityError':None,
        'dockerCalls':0, 'logReads':0, 'ownerReads':0, 'databaseCalls':0,
        'browserStarts':0, 'newResources':0, 'nativeMutations':0,
        'rawLogContentExported':False, 'sameHttpCallIndependentlyBound':False,
        'exactJavaExceptionClassExposed':False, 'businessAccepted':False,
        'wholeOrdinalAccepted':False, 'logCommandClosed':False, 'logCommandCleanupErrors':[]}
    before = None
    try:
        plan = m.read(E/'SERVER-CATEGORY-PLAN-R2.json')
        assert plan['maxLogReads'] == 1 and plan['nativeMutations'] == 0
        assert plan['collectorPin'] == out['sourcePin']
        outer = m.read(m.E/'A220-OUTER-RESULT.json')
        assert m.pin(m.E/'A220-OUTER-RESULT.json') == plan['failedOuterPin']
        assert outer['runId'] == m.RUN and outer['lifecycle']['closed'] is True and outer['ok'] is False
        put('SERVER-CATEGORY-ATTEMPT.json', {'runId':m.RUN, 'planPin':out['planPin'], 'maxLogReads':1})
        out['dockerCalls'] += 1
        before = canonical_identity(m.inspect())
        assert before['id'] == m.CID and before['name'] == '/a220-'+m.RUN+'-a220'
        assert before['running'] is True and before['user'] == '501'
        assert before['labels'].get('a224.owner') == 'a220-'+m.RUN
        put('SERVER-CATEGORY-IDENTITY-BEFORE.json', before)
        life = outer['lifecycle']
        out['dockerCalls'] += 1; out['logReads'] += 1
        stdout,stderr = read_fixed_log_window([m.D,'--host',m.SOCKET,'logs','--timestamps',
            '--since',str(life['startedNs']//10**9),'--until',str(life['endedNs']//10**9+1),
            '--tail','200',m.CID],out)
        rows = (stdout+b'\n'+stderr).decode('utf-8',errors='strict').splitlines()
        assert len(rows) <= 201
        marker = 'Regression fixture control metadata was rejected: '
        categories = {
            'regression control directory is not private':'DIRECTORY_BOUNDARY',
            'regression control file is not one private inode':'FILE_BOUNDARY',
            'regression control file changed before read':'FILE_CHANGED_BEFORE_READ',
            'regression control file read was incomplete':'FILE_READ_INCOMPLETE',
            'regression control file changed during read':'FILE_CHANGED_DURING_READ',
            'regression suite owner private path is invalid':'PRIVATE_PATH_SCHEMA',
            '/tmp/jdy-erp-regression-suite.lock/owner.json':'OWNER_PATH_IO_CLASS_UNEXPOSED',
            '/tmp/jdy-erp-regression-suite.lock':'LOCK_PATH_IO_CLASS_UNEXPOSED',
            '/tmp/jdy-erp-regression-suite.lock/private':'PRIVATE_PATH_IO_CLASS_UNEXPOSED'}
        projected = []
        for row in rows:
            if marker not in row: continue
            message = row.split(marker,1)[1].strip()
            category = categories.get(message, 'OWNER_SCHEMA' if message.startswith('regression suite owner schema is invalid (fields=') and message.endswith(')') else 'UNCLASSIFIED')
            projected.append(category)
        out.update(observedByteCount=len(stdout)+len(stderr), observedLineCount=len(rows),
            guardWarningCount=len(projected), guardWarningCategories=projected,
            uniqueRecognizedGuardWarning=len(projected)==1 and projected[0]!='UNCLASSIFIED')
        # Persist finite, sanitized evidence before any postflight. A later failure
        # can disqualify attribution but cannot erase the observed projection.
        put('SERVER-CATEGORY-PROJECTION-UNQUALIFIED.json', {**out, 'qualification':'POST_IDENTITY_CHECK_PENDING'})
    except BaseException as error:
        out['firstFailure'] = error_class(error)
    finally:
        if before is not None:
            try:
                out['dockerCalls'] += 1
                after = canonical_identity(m.inspect())
                put('SERVER-CATEGORY-IDENTITY-AFTER.json', after)
                assert before == after
                out['backendIdentityStable'] = True
            except BaseException as error:
                out['postIdentityError'] = error_class(error)
        if out['firstFailure'] is None and out['postIdentityError'] is None and out.get('backendIdentityStable') and out['logCommandClosed'] and not out['logCommandCleanupErrors']:
            out['status'] = 'BOUNDED_EXISTING_RUN_CATEGORY_OBSERVED'
        out['elapsedSeconds'] = time.monotonic()-started
        put('SERVER-CATEGORY-RESULT.json', out)
        print(json.dumps({key:out.get(key) for key in ['status','guardWarningCount','guardWarningCategories','firstFailure','postIdentityError','elapsedSeconds']}))

if __name__ == '__main__': main()

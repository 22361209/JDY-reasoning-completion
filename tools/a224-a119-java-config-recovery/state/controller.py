"""Fixed, read-only retained-state diagnostic. Root owns the one-use admission.

No argv/env path overrides. Child stdout/stderr never pass through to the caller.
The sole private read is anchored openat(database.password), 44 bytes, nofollow.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import selectors
import signal
import stat
import subprocess
import sys
import time

ROOT = Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/state')
OUTPUT = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337/evidence')
RUN = 'f3a5836281174bf3a3a56bf54c65ddea'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
OWNED = Path('/private/tmp/a119-fresh.' + OWNER)
APPROVAL = OUTPUT / 'STATE-APPROVAL.json'
MANIFEST = ROOT / 'source-manifest.json'
REASONS = frozenset(['STATE_UNKNOWN', 'STATE_SHAPE_REFUSED', 'STATE_DEADLINE', 'STATE_CANCELLED',
    'SOURCE_REFUSED', 'ADMISSION_REFUSED', 'CREDENTIAL_METADATA_REFUSED', 'NATIVE_REFUSED',
    'NATIVE_DAEMON_CHANGED', 'NATIVE_INVENTORY_CHANGED', 'NATIVE_RESOURCE_CHANGED', 'NATIVE_IMAGE_CHANGED',
    'DATABASE_IDENTITY_REJECTED', 'DATABASE_BUDGET_REJECTED', 'DATABASE_CONTRACT_REJECTED',
    'DATABASE_DRIFT', 'SEED_CREDENTIAL_REJECTED', 'BRIDGE_UNKNOWN', 'REDIS_REFUSED', 'REDIS_NOT_EMPTY', 'CLOSE_UNKNOWN'])
CANCELLED = False

class Refused(Exception):
    pass

def require(value, code='STATE_SHAPE_REFUSED'):
    if not value:
        raise Refused(code)

def finite(error):
    return str(error) if type(error) is Refused and str(error) in REASONS else 'STATE_UNKNOWN'

def json_value(raw):
    def pairs(items):
        out = {}
        for k, v in items:
            require(k not in out)
            out[k] = v
        return out
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: require(False))

def signature(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)

def public_bytes(path, limit=4000000):
    require(path.is_absolute() and path.resolve() == path, 'SOURCE_REFUSED')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_size <= limit, 'SOURCE_REFUSED')
        data = bytearray()
        while len(data) < before.st_size:
            chunk = os.read(fd, min(65536, before.st_size-len(data)))
            require(chunk, 'SOURCE_REFUSED')
            data.extend(chunk)
        require(signature(before) == signature(os.fstat(fd)) == signature(os.stat(path, follow_symlinks=False)), 'SOURCE_REFUSED')
        return bytes(data)
    finally:
        os.close(fd)

def pin(path, data):
    return {'path': str(path), 'realpath': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}

def verify_pin(p):
    path=Path(p['path']);require(path.resolve()==path and p['realpath']==str(path),'SOURCE_REFUSED')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        before=os.fstat(fd);require(stat.S_ISREG(before.st_mode) and before.st_size==p['bytes'] and 0<=before.st_size<=268435456,'SOURCE_REFUSED')
        digest=hashlib.sha256();total=0
        while total<before.st_size:
            chunk=os.read(fd,min(65536,before.st_size-total));require(chunk,'SOURCE_REFUSED');digest.update(chunk);total+=len(chunk)
        require(signature(before)==signature(os.fstat(fd))==signature(os.stat(path,follow_symlinks=False)) and digest.hexdigest()==p['sha256'],'SOURCE_REFUSED')
    finally:os.close(fd)

def admission(previous=None):
    mb = public_bytes(MANIFEST); ab = public_bytes(APPROVAL, 8192)
    m = json_value(mb); a = json_value(ab)
    require(set(a) == {'schemaVersion', 'task', 'diagnosticRunId', 'retainedOwnerRunId', 'approved', 'stateManifestSha256', 'bindingsSha256'}, 'ADMISSION_REFUSED')
    require(a['schemaVersion'] == 1 and a['task'] == 'A119_JAVA_CONFIG_RECOVERY' and a['diagnosticRunId'] == RUN and a['retainedOwnerRunId'] == OWNER and a['approved'] is True and a['stateManifestSha256'] == hashlib.sha256(mb).hexdigest(), 'ADMISSION_REFUSED')
    require(set(m) == {'schemaVersion', 'diagnosticRunId', 'files', 'tools'} and m['schemaVersion'] == 1 and m['diagnosticRunId'] == RUN, 'SOURCE_REFUSED')
    required = {'controller.py', 'native_guard.py', 'core.mjs', 'probe.mjs', 'retained-db-contract.mjs', 'seed-credential-verifier.mjs', 'bindings.json', 'docker-formats.json', 'RetainedJdbcBridge.java', 'classes/RetainedJdbcBridge.class', 'classes/RetainedJdbcBridge$Connector.class', 'classes/RetainedJdbcBridge$Queries.class', 'metadata.sql', 'complete.sql'}
    require(type(m['files']) is list and {str(Path(p['path']).relative_to(ROOT)) for p in m['files']} == required and len(m['files']) == len(required), 'SOURCE_REFUSED')
    require(set(os.listdir(ROOT/'classes'))=={'RetainedJdbcBridge.class','RetainedJdbcBridge$Connector.class','RetainedJdbcBridge$Queries.class'},'SOURCE_REFUSED')
    for directory in [ROOT/'classes',ROOT/'docker-config',ROOT/'jvm-tmp']:
        status=os.stat(directory,follow_symlinks=False)
        require(stat.S_ISDIR(status.st_mode) and status.st_uid==501 and stat.S_IMODE(status.st_mode)==0o700,'SOURCE_REFUSED')
        if directory.name!='classes':require(not os.listdir(directory),'SOURCE_REFUSED')
    # Validate every pathname before any pin supplied by a manifest is opened.
    for p in m['files']:
        require(set(p) == {'path', 'realpath', 'sha256', 'bytes'} and p['path'] == p['realpath'] and Path(p['path']).resolve() == Path(p['path']), 'SOURCE_REFUSED')
    bb = public_bytes(ROOT / 'bindings.json'); b = json_value(bb)
    require(a['bindingsSha256'] == hashlib.sha256(bb).hexdigest() and m['tools'] == b['tools'], 'SOURCE_REFUSED')
    fixed_tools = {'/opt/homebrew/Cellar/node/26.5.1/bin/node', '/opt/homebrew/Cellar/docker/29.6.0/bin/docker',
        '/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11',
        '/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java',
        '/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/javac',
        '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/assembly119105136/java/repository/org/postgresql/postgresql/42.7.11/postgresql-42.7.11.jar'}
    require(len(m['tools']) == 6 and {p['path'] for p in m['tools']} == fixed_tools, 'SOURCE_REFUSED')
    for p in m['files'] + m['tools']:
        require(set(p)=={'path','realpath','sha256','bytes'},'SOURCE_REFUSED');verify_pin(p)
    snapshot = (hashlib.sha256(mb).hexdigest(), hashlib.sha256(ab).hexdigest())
    require(previous is None or previous == snapshot, 'SOURCE_REFUSED')
    return snapshot, b, m['files'] + m['tools'] + [pin(MANIFEST, mb), pin(APPROVAL, ab)]

def read_password(check):
    check()  # source + native binding + public approval immediately before private open
    directory = os.open(OWNED, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    fd = None
    data = bytearray()
    try:
        ds = os.fstat(directory)
        require(stat.S_ISDIR(ds.st_mode) and ds.st_uid == 501 and stat.S_IMODE(ds.st_mode) == 0o700, 'CREDENTIAL_METADATA_REFUSED')
        fd = os.open('database.password', os.O_RDONLY | os.O_NOFOLLOW, dir_fd=directory)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 501 and stat.S_IMODE(before.st_mode) == 0o600 and before.st_nlink == 1 and before.st_size == 44, 'CREDENTIAL_METADATA_REFUSED')
        while len(data) < 44:
            chunk = os.read(fd, 44-len(data));require(chunk, 'CREDENTIAL_METADATA_REFUSED');data.extend(chunk)
        require(signature(before) == signature(os.fstat(fd)) == signature(os.stat('database.password', dir_fd=directory, follow_symlinks=False)) and signature(ds) == signature(os.fstat(directory)) == signature(os.stat(OWNED, follow_symlinks=False)), 'CREDENTIAL_METADATA_REFUSED')
        require(data[-1] == 10 and all(c in b'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-' for c in data[:-1]), 'CREDENTIAL_METADATA_REFUSED')
        return data
    except BaseException:
        data[:] = b'\x00' * len(data)
        raise
    finally:
        if fd is not None: os.close(fd)
        os.close(directory)

def group_empty(pid):
    try: os.killpg(pid, 0); return False
    except ProcessLookupError: return True
    except BaseException: return False

def process(argv, payload, seconds, cap=65536):
    require(seconds > 0, 'STATE_DEADLINE')
    p = None;sel = None;out = bytearray();err = bytearray()
    try:
        p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=ROOT, env={'PATH': '/usr/bin:/bin', 'HOME': str(ROOT), 'TMPDIR': str(ROOT/'jvm-tmp'), 'LANG': 'C', 'LC_ALL': 'C'}, start_new_session=True)
        sel = selectors.DefaultSelector()
        p.stdin.write(payload);p.stdin.close()
        for f, target in [(p.stdout, out), (p.stderr, err)]:
            os.set_blocking(f.fileno(), False);sel.register(f, selectors.EVENT_READ, target)
        end = time.monotonic()+seconds
        while sel.get_map() or p.poll() is None:
            require(not CANCELLED, 'STATE_CANCELLED');require(time.monotonic()<end, 'STATE_DEADLINE')
            for key, _ in sel.select(min(.05, max(.001, end-time.monotonic()))):
                data = os.read(key.fd, min(8192, cap-len(key.data)+1))
                if not data: sel.unregister(key.fileobj);continue
                key.data.extend(data);require(len(key.data)<=cap, 'STATE_SHAPE_REFUSED')
        p.wait(timeout=.1);require(group_empty(p.pid), 'CLOSE_UNKNOWN')
        return p.returncode, bytes(out), bytes(err)
    finally:
        cleanup_ok = True
        if sel is not None:
            try: sel.close()
            except BaseException: cleanup_ok = False
        if p is not None:
            try: needs_stop = p.poll() is None or not group_empty(p.pid)
            except BaseException: needs_stop = True;cleanup_ok = False
            if needs_stop:
                try: os.killpg(p.pid, signal.SIGTERM)
                except ProcessLookupError: pass
                except BaseException: cleanup_ok = False
                try: p.wait(timeout=1)
                except subprocess.TimeoutExpired: pass
                except BaseException: cleanup_ok = False
                if not group_empty(p.pid):
                    try: os.killpg(p.pid, signal.SIGKILL)
                    except ProcessLookupError: pass
                    except BaseException: cleanup_ok = False
                    try: p.wait(timeout=2)
                    except BaseException: cleanup_ok = False
            for f in [p.stdin, p.stdout, p.stderr]:
                try:
                    if f is None: cleanup_ok = False
                    elif not f.closed: f.close()
                    if f is not None and not f.closed: cleanup_ok = False
                except BaseException: cleanup_ok = False
            try: cleanup_ok = (p.poll() is not None and group_empty(p.pid)) and cleanup_ok
            except BaseException: cleanup_ok = False
        out[:] = b'\x00'*len(out);err[:] = b'\x00'*len(err)
        require(cleanup_ok, 'CLOSE_UNKNOWN')

NODE_KEYS = {'status','diagnosticRunId','retainedOwnerRunId','classification','finiteReasons','databaseIdentity','counts','connectionCount','transactionCount','redisRequests','redisCounts','closed','unknown'}
def validate_node(value):
    require(type(value) is dict and set(value) == NODE_KEYS)
    require(value['diagnosticRunId'] == RUN and value['retainedOwnerRunId'] == OWNER and value['status'] in ['PROJECTED','REFUSED'] and value['classification'] in ['BOOTSTRAP_ONLY','COMPLETE_SEED_ONLY','UNKNOWN'])
    require(type(value['finiteReasons']) is list and len(value['finiteReasons']) <= 2 and all(type(c) is str and c in REASONS for c in value['finiteReasons']))
    for k, maximum in [('connectionCount',1),('transactionCount',3),('redisRequests',1)]:
        require(type(value[k]) is int and 0 <= value[k] <= maximum)
    require(type(value['closed']) is bool and type(value['unknown']) is bool)
    if value['status'] == 'PROJECTED':
        require(not value['unknown'] and value['closed'] and not value['finiteReasons'] and value['connectionCount']==1 and value['redisRequests']==1)
        expected={'systemIdentifier':'7698241349532549158','databaseOid':'16384','database':'a119_owned','currentUser':'isolatedrole'}
        identity=value['databaseIdentity'];require(type(identity) is dict and set(identity)==set(expected)|{'serverVersion','readOnly'} and all(identity[k]==v for k,v in expected.items()) and identity['readOnly'] is True)
        require(type(identity['serverVersion']) is str and len(identity['serverVersion'])==6 and identity['serverVersion'].startswith('16') and identity['serverVersion'].isdigit())
        expected_counts={'BOOTSTRAP_ONLY':{'flyway':0,'seedUsers':0,'accountSets':0,'businessTables':0,'businessRows':0,'seedCredentialVerified':0},'COMPLETE_SEED_ONLY':{'flyway':129,'seedUsers':3,'accountSets':1,'businessTables':83,'businessRows':0,'seedCredentialVerified':3}}
        require(value['classification'] in expected_counts and value['counts']==expected_counts[value['classification']] and all(type(x) is int for x in value['counts'].values()))
        require(value['transactionCount']==(2 if value['classification']=='BOOTSTRAP_ONLY' else 3))
    else:
        require(value['unknown'] and value['classification']=='UNKNOWN' and value['databaseIdentity'] is None and value['counts'] is None)
    redis=value['redisCounts']
    if redis is not None:
        require(type(redis) is dict and set(redis)=={'databases','keys','expires','empty'} and all(type(redis[k]) is int and redis[k]>=0 for k in ['databases','keys','expires']) and redis['databases']<=16 and redis['expires']<=redis['keys'] and type(redis['empty']) is bool and redis['empty']==(redis['keys']==0))
    if value['status']=='PROJECTED': require(redis is not None and redis['empty'])
    return value

def blank_result():
    return {'status':'REFUSED','diagnosticRunId':RUN,'retainedOwnerRunId':OWNER,'classification':'UNKNOWN','finiteReasons':[], 'databaseIdentity':None,'counts':None,'connectionCount':0,'transactionCount':0,'redisRequests':0,'redisCounts':None,'nativeStable':False,'closed':True,'processGroupEmpty':False,'outputDescriptorsClosed':False,'unknown':True,'sourcePins':[], 'resourcesMutated':False,'reuseAuthorized':False,'cleanupAuthorized':False,'businessAccepted':False}

def diagnose(io):
    result=blank_result()
    before=None
    try:
        result['sourcePins']=io.check();before=io.guard();password=io.password()
        try: node=validate_node(io.probe(password))
        finally: password[:]=b'\x00'*len(password)
        result.update(node)
    except BaseException as error:
        result['finiteReasons']=[finite(error)];result['status']='REFUSED';result['unknown']=True
    finally:
        try:
            after=io.guard();require(before is not None and after==before,'NATIVE_RESOURCE_CHANGED');result['nativeStable']=True;io.check()
        except BaseException as error:
            code=finite(error)
            if code not in result['finiteReasons']: result['finiteReasons'].append(code)
            result['status']='REFUSED';result['unknown']=True
        result['processGroupEmpty']=io.closed();result['outputDescriptorsClosed']=io.closed()
        result['closed']=result['closed'] and result['processGroupEmpty'] and result['outputDescriptorsClosed']
        if not result['closed']:
            result['unknown']=True;result['status']='REFUSED'
            if 'CLOSE_UNKNOWN' not in result['finiteReasons']: result['finiteReasons'].append('CLOSE_UNKNOWN')
    if result['unknown']:
        result['classification']='UNKNOWN';result['databaseIdentity']=None;result['counts']=None
    return result

class RealIO:
    def __init__(self):
        self.deadline=time.monotonic()+120;self.snapshot=None;self.binding=None;self.all_closed=True
    def active(self):
        require(not CANCELLED,'STATE_CANCELLED');require(time.monotonic()<self.deadline-5,'STATE_DEADLINE')
    def check(self):
        self.active();self.snapshot,self.binding,pins=admission(self.snapshot);return pins
    def command(self,args):
        self.check();code,out,err=self.run_process(args,b'',min(20,self.deadline-time.monotonic()-5));require(code==0 and not err,'NATIVE_REFUSED');return out.decode('utf8')
    def run_process(self,args,payload,seconds):
        try:return process(args,payload,seconds)
        except BaseException:
            self.all_closed=False
            raise
    def guard(self):
        self.check();spec=importlib.util.spec_from_file_location('state_native_guard',ROOT/'native_guard.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        try:return module.guard(self.binding,json_value(public_bytes(ROOT/'docker-formats.json')),self.command)
        except module.Refused as error:raise Refused(str(error) if str(error) in REASONS else 'NATIVE_REFUSED') from None
    def password(self):return read_password(self.check)
    def probe(self,password):
        self.check();remaining=min(90000,int((self.deadline-time.monotonic()-10)*1000));require(remaining>=10000,'STATE_DEADLINE')
        payload=bytearray(json.dumps({'password':password[:-1].decode('ascii'),'budgetMs':remaining}).encode());password[:]=b'\x00'*len(password)
        try:
            node=next(p['path'] for p in self.binding['tools'] if p['path'].endswith('/bin/node'))
            code,out,err=self.run_process([node,str(ROOT/'probe.mjs')],payload,remaining/1000+3)
            require(code in [0,1] and not err,'BRIDGE_UNKNOWN');value=validate_node(json_value(out));require(code==(1 if value['unknown'] else 0));return value
        finally:payload[:]=b'\x00'*len(payload)
    def closed(self):return self.all_closed

def main():
    global CANCELLED
    def cancelled(_s,_f):
        global CANCELLED
        CANCELLED=True
    for sig in [signal.SIGTERM,signal.SIGINT,signal.SIGHUP]:signal.signal(sig,cancelled)
    io=RealIO()
    if len(sys.argv)!=1 or not(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site):raise Refused('ADMISSION_REFUSED')
    result=diagnose(io);sys.stdout.write(json.dumps(result,separators=(',',':'))+'\n');return 1 if result['unknown'] else 0

if __name__=='__main__':
    try:sys.exit(main())
    except BaseException as e:
        if isinstance(e,SystemExit):raise
        result=blank_result();result['finiteReasons']=[finite(e)];result['closed']=False
        sys.stdout.write(json.dumps(result,separators=(',',':'))+'\n');sys.exit(1)

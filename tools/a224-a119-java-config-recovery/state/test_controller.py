"""Synthetic native, private-open metadata and real controller validation; no tools."""
from pathlib import Path
import copy
import importlib.util
import json
import hashlib
import stat
import types
from unittest import mock

ROOT=Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location('contract_'+name,ROOT/(name+'.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
c=load('controller');g=load('native_guard')
b=json.loads((ROOT/'bindings.json').read_text());f=json.loads((ROOT/'docker-formats.json').read_text())
commands=[]
def command(args):
    commands.append(args);tail=args[5:]
    assert args[:5]==[b['tools'][3]['path'],'--host',b['dockerHost'],'--config',str(ROOT/'docker-config')]
    if tail==['info','--format','{{.ID}}']:return b['daemon']+'\n'
    if tail[0]=='ps':return '\n'.join(b['inventory']['containers'])+'\n'
    if tail[:2]==['volume','ls']:return '\n'.join(b['inventory']['volumes'])+'\n'
    if tail[:2]==['network','ls']:return '\n'.join(b['inventory']['networks'])+'\n'
    assert tail[1:3]==['inspect','--format']
    if tail[0]=='image':return json.dumps({'id':tail[-1],'os':'linux','architecture':'arm64'})
    return json.dumps(next(r['identity'] for r in b['resources'] if r['kind']==tail[0] and r['identity']['id']==tail[-1]))
observed=g.guard(b,f,command);assert len(commands)==12
for change in ['daemon','inventory','resource','image','extra']:
    def bad(args):
        value=command(args)
        if change=='daemon' and args[-1]=='{{.ID}}':return 'wrong'
        if change=='inventory' and args[5]=='ps':return value+'x\n'
        if change in ['resource','extra'] and args[5:7]==['container','inspect']:
            d=json.loads(value)
            if change=='resource':d['startedAt']='changed'
            else:d['secret']='never allowed'
            return json.dumps(d)
        if change=='image' and args[5:7]==['image','inspect']:
            d=json.loads(value);d['architecture']='amd64';return json.dumps(d)
        return value
    try:g.guard(b,f,bad);raise AssertionError('unexpected native pass')
    except g.Refused:pass
assert all('.Config.Env' not in ' '.join(a) and ('inspect' not in a or '--format' in a) for a in commands)

def st(directory=False):return types.SimpleNamespace(st_dev=1,st_ino=10 if directory else 11,st_mode=(stat.S_IFDIR|0o700) if directory else (stat.S_IFREG|0o600),st_uid=501,st_gid=20,st_nlink=1,st_size=128 if directory else 44,st_mtime_ns=1,st_ctime_ns=1)
for scenario in ['valid','wrong_uid','wrong_mode','hardlink','oversize','identity']:
    directory=st(True);file=st();requests=[];checks=[];calls=[]
    if scenario=='wrong_uid':file.st_uid=0
    if scenario=='wrong_mode':file.st_mode=stat.S_IFREG|0o644
    if scenario=='hardlink':file.st_nlink=2
    if scenario=='oversize':file.st_size=45
    def opened(path,flags,**kwargs):
        calls.append((path,flags,kwargs));return 10 if path==c.OWNED else 11
    def read(fd,n):requests.append(n);return b'A'*43+b'\n'
    def status(path,**kwargs):
        if path==c.OWNED:return directory
        return types.SimpleNamespace(**dict(vars(file),st_ino=12)) if scenario=='identity' else file
    with mock.patch.object(c.os,'open',opened),mock.patch.object(c.os,'fstat',lambda fd:directory if fd==10 else file),mock.patch.object(c.os,'stat',status),mock.patch.object(c.os,'read',read),mock.patch.object(c.os,'close',lambda fd:None):
        try:
            value=c.read_password(lambda:checks.append(True));assert scenario=='valid';assert value==b'A'*43+b'\n';value[:]=b'\x00'*44
        except c.Refused:assert scenario!='valid'
    assert checks==[True] and all(n<=44 for n in requests)
    assert calls[1][0]=='database.password' and calls[1][2]=={'dir_fd':10} and calls[1][1]&c.os.O_NOFOLLOW

valid={'status':'PROJECTED','diagnosticRunId':c.RUN,'retainedOwnerRunId':c.OWNER,'classification':'BOOTSTRAP_ONLY','finiteReasons':[],'databaseIdentity':dict(b['database'],serverVersion='160014',readOnly=True),'counts':{'flyway':0,'seedUsers':0,'accountSets':0,'businessTables':0,'businessRows':0,'seedCredentialVerified':0},'connectionCount':1,'transactionCount':2,'redisRequests':1,'redisCounts':{'databases':0,'keys':0,'expires':0,'empty':True},'closed':True,'unknown':False}
c.validate_node(valid)
for key,value in [('connectionCount',2),('transactionCount',4),('redisRequests',2),('reuseAuthorized',True),('finiteReasons',['secret-value'])]:
    bad=copy.deepcopy(valid);bad[key]=value
    try:c.validate_node(bad);raise AssertionError('unexpected schema pass')
    except c.Refused:pass
class FakeIO:
    def __init__(self,drift=False,closed=True):self.calls=0;self.drift=drift;self.is_closed=closed;self.reads=0
    def check(self):return []
    def guard(self):self.calls+=1;return {'same':not(self.drift and self.calls==2)}
    def password(self):self.reads+=1;return bytearray(b'A'*43+b'\n')
    def probe(self,password):assert password==b'A'*43+b'\n';return copy.deepcopy(valid)
    def closed(self):return self.is_closed
for drift,closed in [(False,True),(True,True),(False,False)]:
    io=FakeIO(drift,closed);result=c.diagnose(io);assert result['unknown']==(drift or not closed) and io.reads==1 and io.calls==2
    assert all(result[k] is False for k in ['resourcesMutated','reuseAuthorized','cleanupAuthorized','businessAccepted'])

# Exercise the real admission parser without creating an approval or reading tools.
names=['controller.py','native_guard.py','core.mjs','probe.mjs','retained-db-contract.mjs','seed-credential-verifier.mjs','bindings.json','docker-formats.json','RetainedJdbcBridge.java','classes/RetainedJdbcBridge.class','classes/RetainedJdbcBridge$Connector.class','classes/RetainedJdbcBridge$Queries.class','metadata.sql','complete.sql']
manifest={'schemaVersion':1,'diagnosticRunId':c.RUN,'files':[{'path':str(ROOT/n),'realpath':str(ROOT/n),'sha256':'0'*64,'bytes':1} for n in names],'tools':b['tools']}
def admission_case(m,previous=None):
    mb=json.dumps(m).encode();bb=json.dumps(b).encode();ab=json.dumps({'schemaVersion':1,'task':'A119_JAVA_CONFIG_RECOVERY','diagnosticRunId':c.RUN,'retainedOwnerRunId':c.OWNER,'approved':True,'stateManifestSha256':hashlib.sha256(mb).hexdigest(),'bindingsSha256':hashlib.sha256(bb).hexdigest()}).encode();opened=[]
    def read(path,limit=0):
        opened.append(path);assert path in [c.MANIFEST,c.APPROVAL,ROOT/'bindings.json'];return {c.MANIFEST:mb,c.APPROVAL:ab,ROOT/'bindings.json':bb}[path]
    verified=[]
    with mock.patch.object(c,'public_bytes',read),mock.patch.object(c,'verify_pin',lambda p:verified.append(p['path'])):
        result=c.admission(previous)
    assert len(verified)==20
    return result
admission_case(manifest)
try:admission_case(manifest,('0'*64,'0'*64));raise AssertionError('drift accepted')
except c.Refused:pass
bad=copy.deepcopy(manifest);bad['files'][0]['path']=str(c.OWNED/'private.env')
try:admission_case(bad);raise AssertionError('private path accepted')
except (c.Refused,ValueError):pass
class Denied(FakeIO):
    def check(self):raise c.Refused('ADMISSION_REFUSED')
denied=Denied();result=c.diagnose(denied);assert denied.reads==0 and result['unknown'] and result['finiteReasons'][0]=='ADMISSION_REFUSED'

# Revision 2: use the real process/finally and RealIO sticky state with fake handles.
class Pipe:
    def __init__(self,fail=False):self.closed=False;self.fail=fail;self.close_calls=0
    def write(self,payload):assert payload==b'fixed-synthetic-input';return len(payload)
    def close(self):
        self.close_calls+=1
        if self.fail:raise OSError('synthetic-private-error')
        self.closed=True
    def fileno(self):return 123456789
class Child:
    pid=987654321
    def __init__(self,live=False,fail=False):
        self.returncode=None if live else 0;self.stdin=Pipe(fail);self.stdout=Pipe();self.stderr=Pipe();self.waits=[]
    def poll(self):return self.returncode
    def wait(self,timeout):self.waits.append(timeout);self.returncode=0;return 0
class Selector:
    def __init__(self,fail=False):self.fail=fail;self.close_calls=0
    def register(self,*args):pass
    def get_map(self):return {}
    def close(self):
        self.close_calls+=1
        if self.fail:raise OSError('synthetic-private-error')
for scenario in ['success','selector-construction','first-fd-close','selector-close','cancel']:
    child=Child(live=scenario in ['selector-construction','cancel'],fail=scenario=='first-fd-close')
    selector=Selector(fail=scenario=='selector-close');kills=[];groups=[]
    def empty(pid):assert pid==child.pid;groups.append(pid);return child.returncode is not None
    def make_selector():
        if scenario=='selector-construction':raise OSError('synthetic-private-error')
        return selector
    with mock.patch.object(c.subprocess,'Popen',lambda *a,**kw:child),mock.patch.object(c.selectors,'DefaultSelector',make_selector),mock.patch.object(c.os,'set_blocking',lambda *a:None),mock.patch.object(c.os,'killpg',lambda pid,sig:kills.append((pid,sig))),mock.patch.object(c,'group_empty',empty),mock.patch.object(c,'CANCELLED',scenario=='cancel'):
        try:
            value=c.process(['fixed-synthetic'],b'fixed-synthetic-input',1)
            assert scenario=='success' and value==(0,b'',b'')
        except (c.Refused,OSError) as error:
            assert scenario!='success'
            assert c.finite(error) in c.REASONS and 'synthetic-private-error' not in c.finite(error)
    assert child.stdout.closed and child.stderr.closed and groups
    if scenario=='first-fd-close':assert child.stdin.close_calls==2 and not child.stdin.closed
    else:assert child.stdin.closed
    if scenario in ['selector-construction','cancel']:assert kills==[(child.pid,c.signal.SIGTERM)] and child.waits==[1]
    if scenario!='selector-construction':assert selector.close_calls==1

io=c.RealIO()
with mock.patch.object(c,'process',side_effect=OSError('synthetic-private-error')):
    try:io.run_process([],b'',1);raise AssertionError('unexpected process pass')
    except OSError:pass
assert io.closed() is False
with mock.patch.object(c,'process',return_value=(0,b'',b'')):io.run_process([],b'',1)
assert io.closed() is False
with mock.patch.object(io,'check',return_value=[]),mock.patch.object(io,'guard',return_value={}),mock.patch.object(io,'password',return_value=bytearray(b'A'*43+b'\n')),mock.patch.object(io,'probe',return_value=copy.deepcopy(valid)):
    result=c.diagnose(io)
assert all(result[k] is False for k in ['closed','processGroupEmpty','outputDescriptorsClosed']) and result['unknown'] and 'CLOSE_UNKNOWN' in result['finiteReasons']

handlers={}
def cancelled_diagnose(io):
    assert set(handlers)=={c.signal.SIGINT,c.signal.SIGTERM,c.signal.SIGHUP}
    handlers[c.signal.SIGHUP](c.signal.SIGHUP,None)
    assert c.CANCELLED is True
    return c.blank_result()
with mock.patch.object(c.signal,'signal',lambda sig,handler:handlers.__setitem__(sig,handler)),mock.patch.object(c,'diagnose',cancelled_diagnose),mock.patch.object(c,'RealIO',return_value=object()),mock.patch.object(c.sys,'argv',['fixed-controller']),mock.patch.object(c.sys,'stdout',types.SimpleNamespace(write=lambda data:None)),mock.patch.object(c,'CANCELLED',False):
    assert c.main()==1
print(json.dumps({'passed':True,'syntheticCases':31,'revision2CloseScenarios':7,'nativeCommandsExecuted':0,'privateFilesRead':0}))

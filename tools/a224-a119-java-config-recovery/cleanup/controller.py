"""Root-only retained-owner adoption; deletion is the original Native.cleanup.

Import and PLAN are public-file-only. Execution needs one newly reviewed scope.
No old journal is read, repaired or rewritten. Adoption pins describe NOW, not
resource creation; historical failure evidence is preserved, never cleared.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import time
from types import ModuleType, SimpleNamespace

T = Path(__file__).resolve().parents[1]
R = T.parents[1]
FRESH = R / 'tools/a224-a119-java-fresh'
E = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337/evidence')
OWNER = '1e70b110ef0647d08584a0a24a46facd'
ATTEMPT = '5cdf3c96cf4f442baae7d9f24db64467'
OLD = Path('/private/tmp/a119-fresh.' + OWNER)
WORK = Path('/private/tmp/a119-cleanup.' + ATTEMPT)
JOURNAL = WORK / 'journal'
PROVISION = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221/actual/native-provision.json')
PYTHON = Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
DOCKER = Path('/opt/homebrew/Cellar/docker/29.6.0/bin/docker')
AUTH = ('originalInternalPasswordCallsApproved', 'originalMockSessionAndTenantContextFixturesApproved', 'originalFixtureAccountCreationApproved')
COUNTS = {'suites': 8, 'tests': 34, 'failures': 0, 'errors': 0, 'skipped': 0}
CREDENTIALS = ('private.env', 'postgres.private.env', 'database.password')
CODE = 'CLEANUP_ADOPTION_REFUSED_RETAIN'
CANCELLED = False


def require(value):
    if not value:
        raise RuntimeError(CODE)


def canonical(path):
    p = Path(path)
    require(p.is_absolute() and p.resolve() == p and not any(x.is_symlink() for x in (p, *p.parents)))
    return p


def signature(s):
    return (s.st_dev, s.st_ino, s.st_uid, s.st_gid, s.st_mode, s.st_nlink,
            s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def public_bytes(path):
    p = canonical(path)
    fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= 40000000)
        data = bytearray()
        while len(data) < before.st_size:
            part = os.read(fd, min(65536, before.st_size - len(data)))
            require(part); data.extend(part)
        require(signature(before) == signature(os.fstat(fd)) == signature(p.lstat()))
        return bytes(data)
    finally:
        os.close(fd)


def pin(path):
    data = public_bytes(path)
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}


def parse(data):
    def pairs(items):
        result = {}
        for k, v in items:
            require(k not in result); result[k] = v
        return result
    return json.loads(data, object_pairs_hook=pairs, parse_constant=lambda _: require(False))


def read_json(path):
    return parse(public_bytes(path))


def put(path, value):
    p = canonical(path)
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump(value, f, ensure_ascii=False, indent=2); f.write('\n'); f.flush(); os.fsync(f.fileno())
    directory = os.open(p.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def source_paths():
    return [T/'cleanup/controller.py', T/'cleanup/test_controller.py',
            FRESH/'scripts/java106-fresh.py', FRESH/'scripts/fresh_native.py',
            FRESH/'inputs/BASELINE.json', FRESH/'inputs/EXTERNAL.json', FRESH/'inputs/NATIVE-TOOLS.json',
            T/'state/native_guard.py', T/'state/bindings.json', T/'state/docker-formats.json',
            T/'state/source-manifest.json', DOCKER, PYTHON]


def load_verified(path, pins):
    require(pin(path) in pins)
    module = ModuleType('cleanup_' + path.stem.replace('-', '_'))
    module.__file__ = str(path)
    exec(compile(public_bytes(path), str(path), 'exec'), module.__dict__)
    return module


def validate_evidence(scope, review, docs, scope_pin):
    require(scope['task'] == 'A119_RETAINED_NATIVE_CLEANUP' and scope['attemptId'] == ATTEMPT
            and scope['retainedOwnerRunId'] == OWNER and scope['approved'] is True
            and scope['nativeCleanup'] is True and scope['oneUse'] is True
            and scope['maximumCleanupRuns'] == 1
            and scope['journalDirectory'] == str(JOURNAL) and scope['currentUnknown'] is False
            and scope['newResources'] == scope['credentialGenerations'] == scope['mavenRuns'] == scope['restoreCalls'] == 0)
    require(review['accepted'] is True and type(review['openP1']) is int and review['openP1'] == 0
            and type(review['openP2']) is int and review['openP2'] == 0 and review['scopePin'] == scope_pin)
    full, full_review, auth, post, post_review = [docs[k] for k in ('fullResult', 'fullReview', 'authenticationApproval', 'postrunResult', 'postrunReview')]
    require(full['attemptId'] == ATTEMPT and full['retainedOwnerRunId'] == OWNER and full['phase'] == 'FULL'
            and full['status'] == 'PASSED' and full['counts'] == COUNTS and full['exitCode'] == 0
            and full['childStarted'] is True and full['originalAssertionsUnchanged'] is True
            and full['unknown'] is False and all(full[k] is True for k in ('closed', 'processGroupEmpty', 'outputDescriptorsClosed')))
    # The original full review intentionally has accepted=false for whole-item
    # closure; only its exact targeted-test acceptance is relevant here.
    require(full_review['fullTargetedTestResultAccepted'] is True
            and full_review['fullResultPin'] == scope['evidencePins']['fullResult']
            and full_review['attemptId'] == ATTEMPT and full_review['retainedOwnerRunId'] == OWNER
            and full_review['openP1'] == full_review['openP2'] == 0)
    require(auth['approved'] is True and auth['attemptId'] == ATTEMPT and auth['retainedOwnerRunId'] == OWNER
            and all(auth[k] is True for k in AUTH))
    require(post['unknown'] is False and post['nativeStable'] is True
            and all(post[k] is True for k in ('closed', 'processGroupEmpty', 'outputDescriptorsClosed')))
    require(post_review['accepted'] is True and post_review['cleanupEligible'] is True and post_review['currentUnknown'] is False
            and post_review['openP1'] == post_review['openP2'] == 0
            and post_review['resultPin'] == scope['evidencePins']['postrunResult'])
    return True


def cross_bind(provision, binding, baseline):
    require(provision['runId'] == binding['retainedOwnerRunId'] == baseline['runId'] == OWNER
            and provision['unknown'] is False and provision['resources'] == binding['resources']
            and provision['database'] == binding['database'] and provision['ports'] == binding['ports']
            and provision['baselineCounts'] == {'container':18, 'volume':21, 'network':11})
    resources = provision['resources']
    require([(r['kind'],r['role'],r['stage']) for r in resources] == [
        ('network','network','allocated'),('volume','pg','allocated'),('volume','redis','allocated'),
        ('container','pg','running'),('container','redis','running')])
    require(len({r['identity']['id'] for r in resources}) == 5)
    names = {'container':'containers','volume':'volumes','network':'networks'}
    for kind, plural in names.items():
        ids = sorted(row.split()[0] for row in binding['inventory'][plural])
        owned = [r['identity']['id'] for r in resources if r['kind'] == kind]
        require(ids == sorted(baseline['expected_inventory'][kind] + owned))
    return True


def private_identity(base, path, captured, lstat=None, clean=None):
    """Original API hashes internally; extended adoption CAS never exports it."""
    lstat = lstat or (lambda p: p.lstat())
    clean = clean or canonical
    p = clean(path); require(p.parent == OLD and p.name in CREDENTIALS)
    parent = lstat(OLD); before = lstat(p)
    require(stat.S_ISDIR(parent.st_mode) and parent.st_uid == os.getuid() and stat.S_IMODE(parent.st_mode) == 0o700
            and stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == os.getuid()
            and stat.S_IMODE(before.st_mode) == 0o600 and before.st_size > 0)
    identity = base.file_identity(p)
    require(signature(before) == signature(lstat(p)) and signature(parent) == signature(lstat(OLD)))
    require(identity == {'dev':before.st_dev,'ino':before.st_ino,'uid':before.st_uid,'mode':before.st_mode,
                         'size':before.st_size,'sha256':identity['sha256']}
            and re.fullmatch('[a-f0-9]{64}',identity['sha256']) is not None)
    # Deleting the three admitted credentials legitimately changes directory
    # times/size. Keep the directory inode/owner/mode, never a stale time fence.
    stable = (signature(before), (parent.st_dev,parent.st_ino,parent.st_uid,parent.st_gid,parent.st_mode))
    if p.name in captured:
        require(captured[p.name] == stable)
    else:
        captured[p.name] = stable
    return identity


def mapped_write(write, path, value):
    require(path.parent == OLD and re.fullmatch(r'native-\d{4}\.json', path.name) is not None)
    return write(JOURNAL/path.name, value)


def command_allowed(args, native, binding, destructive):
    """Only commands the unchanged guard/identity/cleanup actually need."""
    if args[0] == '/usr/sbin/lsof':
        return args[1:] in [['-nP','-iTCP:'+str(port),'-sTCP:LISTEN','-Fp'] for port in native.PORTS.values()]
    prefixes = [[native.DOCKER,'--host',native.DOCKER_HOST,'--config',str(root/'docker-config')]
                for root in (OLD,T/'state')]
    if args[:5] not in prefixes:
        return False
    a=args[5:]; resources=binding['resources']
    ids={kind:{r['identity']['id'] for r in resources if r['kind']==kind} for kind in ('container','volume','network')}
    pg=next(r['identity']['id'] for r in resources if (r['kind'],r['role'])==('container','pg'))
    reads=[['info','--format','{{.ID}}'],['ps','-aq','--no-trunc'],['volume','ls','-q'],['network','ls','-q','--no-trunc'],
           ['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}'],['volume','ls','--format','{{.Name}}'],['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}']]
    if a in reads:
        return True
    if len(a)==5 and a[1:3]==['inspect','--format']:
        formats={'container':native.CONTAINER_FORMAT,'volume':native.VOLUME_FORMAT,'network':native.NETWORK_FORMAT,'image':native.IMAGE_FORMAT}
        return a[0] in formats and a[3]==formats[a[0]] and a[4] in (set(native.IMAGES.values()) if a[0]=='image' else ids[a[0]])
    identity=['psql','-h','127.0.0.1','-U','isolatedrole','-d','a119_owned','-X','-A','-t','-v','ON_ERROR_STOP=1','-c',native.IDENTITY_SQL]
    if a[:3]==['container','exec',pg]:
        return a[3:] in [['pg_controldata','-D','/var/lib/postgresql/data'],['sh','-c','export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"','--',*identity]]
    return bool(destructive and (len(a)==5 and a[:4]==['container','stop','--time','20'] and a[-1] in ids['container']
        or len(a)==3 and a[0] in ids and a[1]=='rm' and a[2] in ids[a[0]]))


def adopt(native, api, provision, binding, guard, check, identity):
    """Restore bookkeeping only after two current guards, DB and private CAS."""
    require(native.records == [] and not native.provisioned and not native.unknown)
    check(); first=guard(); check()
    pins={name:api.file_identity(OLD/name) for name in CREDENTIALS}
    require(identity() == provision['database'])
    require(guard() == first); check()
    require(all(api.file_identity(OLD/name)==saved for name,saved in pins.items()))
    native.records=[{**copy.deepcopy(row),'removed':False} for row in provision['resources']]
    native.private_pins=copy.deepcopy(pins);native.database_proof=copy.deepcopy(provision['database'])
    native.public_provision=copy.deepcopy(provision);native.attempted=True;native.provisioned=True
    native._begin(60);native._healthy()
    native._persist('ADOPTED_CURRENT_VERIFIED',evidenceTime='ADOPTION_TIME_NOT_CREATION',historicalFailureEvidencePreserved=True,
                    resourceIds=[r['identity']['id'] for r in native.records],database=copy.deepcopy(native.database_proof),privateFilesStable=True)
    return native


class RootIO:
    def __init__(self, scope_file, review_file):
        self.scope_file=canonical(scope_file);self.review_file=canonical(review_file)
        require(self.scope_file.parent==E and self.review_file.parent==E)
        self.scope=read_json(self.scope_file); self.review=read_json(self.review_file)
        self.scope_pin=pin(self.scope_file);self.review_pin=pin(self.review_file)
        expected=source_paths();pins=self.scope['sourcePins']
        require(len(pins)==len(expected) and {p['path'] for p in pins}=={str(p) for p in expected})
        for p in expected:
            require(pin(p) in pins)
        self.sources=pins
        fixed={'fullResult':E/'maven-recovery-FULL-RESULT.json','fullReview':E/'maven-recovery-FULL-RESULT-REVIEW.json',
               'authenticationApproval':E/'maven-recovery-APPROVAL.json','postrunResult':E/'postrun-RESULT.json'}
        evidence=self.scope['evidencePins'];require(set(evidence)==set(fixed)|{'postrunReview'})
        for key,path in fixed.items():require(evidence[key]['path']==str(path))
        require(canonical(evidence['postrunReview']['path']).parent==E)
        self.docs={key:read_json(row['path']) for key,row in evidence.items()}
        for row in evidence.values():require(pin(row['path'])==row)
        validate_evidence(self.scope,self.review,self.docs,self.scope_pin)
        require(self.scope['nativeProvisionPin']==pin(PROVISION))
        self.binding=read_json(T/'state/bindings.json');self.provision=read_json(PROVISION)
        self.baseline=read_json(FRESH/'inputs/BASELINE.json');cross_bind(self.provision,self.binding,self.baseline)
        require(self.scope['resourceIds']==[r['identity']['id'] for r in self.provision['resources']]
                and self.scope['database']==self.provision['database'] and self.scope['ports']==self.provision['ports'])
        self.snapshots={str(p):signature(canonical(p).lstat()) for p in [self.scope_file,self.review_file,PROVISION,*expected,*[Path(p['path']) for p in evidence.values()]]}
        self.launcher=load_verified(FRESH/'scripts/java106-fresh.py',pins)
        self.module=load_verified(FRESH/'scripts/fresh_native.py',pins)
        self.guard_module=load_verified(T/'state/native_guard.py',pins)
        self.formats=read_json(T/'state/docker-formats.json')
        self.base=self.launcher.native_api();require(self.base.expected_inventory==self.baseline['expected_inventory'])
        self.private_cas={};self.destructive=False;self.native=None;self.identity_queries=0;self.controls=0
        self.check()

    def check(self):
        require(not CANCELLED)
        for path,saved in self.snapshots.items():require(signature(canonical(path).lstat())==saved)
        require(self.native is None or not self.native.unknown)
        self.base.assert_active()

    def command(self,args,timeout=20):
        self.check();require(command_allowed(args,self.module,self.binding,self.destructive))
        if 'container' in args and 'exec' in args:
            if args[-1]==self.module.IDENTITY_SQL:self.identity_queries+=1;require(self.identity_queries<=2)
            if args[-3:]==['pg_controldata','-D','/var/lib/postgresql/data']:self.controls+=1;require(self.controls<=2)
        result=self.base.command(args,timeout=min(20,timeout));self.check();return result

    def guard(self):
        def run(args):
            r=self.command(args);require(r.returncode==0 and not r.stderr);return r.stdout
        return self.guard_module.guard(self.binding,self.formats,run)

    def identity(self):
        n=self.module;pg=next(r['identity']['id'] for r in self.binding['resources'] if (r['kind'],r['role'])==('container','pg'))
        prefix=[n.DOCKER,'--host',n.DOCKER_HOST,'--config',str(OLD/'docker-config'),'container','exec',pg]
        args=['psql','-h','127.0.0.1','-U','isolatedrole','-d','a119_owned','-X','-A','-t','-v','ON_ERROR_STOP=1','-c',n.IDENTITY_SQL]
        r=self.command(prefix+['sh','-c','export PGPASSWORD="$POSTGRES_PASSWORD"; exec "$@"','--',*args]);require(r.returncode==0 and not r.stderr)
        proof=parse(r.stdout);require(proof==self.provision['database'])
        c=self.command(prefix+['pg_controldata','-D','/var/lib/postgresql/data']);require(c.returncode==0 and not c.stderr)
        require(re.findall(r'^Database system identifier:\s*(\d+)\s*$',c.stdout,re.M)==[proof['systemIdentifier']])
        return proof

    def api(self):
        values=vars(self.base).copy()
        def file_identity(path):return private_identity(self.base,path,self.private_cas)
        def clean(path):
            file_identity(path)
            def unlink():file_identity(path);self.check();self.base.clean(path).unlink()
            return SimpleNamespace(unlink=unlink)
        values.update(assert_active=self.check,command=self.command,file_identity=file_identity,clean=clean,
                      write_new=lambda path,value:mapped_write(self.base.write_new,path,value))
        return SimpleNamespace(**values)

    def execute(self):
        # Creating this fresh root is the sole one-use claim. No existing root
        # or journal is adopted, emptied, replaced or repaired.
        self.check();os.mkdir(canonical(WORK),0o700);os.mkdir(canonical(JOURNAL),0o700)
        put(WORK/'claim.json',{'status':'CONSUMED_NO_RETRY','scopePin':self.scope_pin,'reviewPin':self.review_pin,'attemptId':ATTEMPT,'retainedOwnerRunId':OWNER})
        api=self.api();n=self.module.Native(read_json(FRESH/'inputs/EXTERNAL.json'),api);self.native=n
        try:
            adopt(n,api,self.provision,self.binding,self.guard,self.check,self.identity)
            self.check();n.cleanup_authorized=n.probe_closed=n.maven_closed=True;self.destructive=True
            receipt=n.cleanup()  # The original, pinned deletion algorithm only.
            require(receipt=={'exactOwnerVerified':True,'resourcesRemaining':0,'privateCredentialsRemoved':True,'preexistingResourcesPreserved':True,'portsClosed':True})
            value={'status':'CLEANUP_VERIFIED','attemptId':ATTEMPT,'retainedOwnerRunId':OWNER,'receipt':receipt,
                   'adoptionEvidence':'ADOPTION_TIME_NOT_CREATION','historicalEvidencePreserved':True,'identityQueries':self.identity_queries,
                   'pgControlCommands':self.controls,'newResources':0,'credentialGenerations':0,'mavenRuns':0,'restoreCalls':0,'privateRawContentExported':False}
            put(WORK/'controller-result.json',value);return value
        except BaseException:
            n.mark_unknown();put(WORK/'controller-result.json',{'status':'REFUSED_RETAIN','code':CODE,'attemptId':ATTEMPT,'unknown':True,'automaticRetry':False,'privateRawContentExported':False})
            raise RuntimeError(CODE) from None


def main(args):
    require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site)
    if args==['PLAN']:
        print(json.dumps({'status':'PUBLIC_SOURCE_PLAN_ONLY','attemptId':ATTEMPT,'retainedOwnerRunId':OWNER,
            'journalDirectory':str(JOURNAL),'sourcePins':[pin(p) for p in source_paths()], 'nativeProvisionPin':pin(PROVISION)},indent=2));return 0
    require(len(args)==3 and args[0]=='--execute-root-scope')
    def cancel(_n,_f):
        global CANCELLED
        CANCELLED=True
    old={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:print(json.dumps(RootIO(args[1],args[2]).execute()));return 0
    finally:
        for n,h in old.items():signal.signal(n,h)


if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:
        print(json.dumps({'status':'REFUSED_RETAIN','code':CODE,'nativeCleanupAuthorizedByPreparation':False,'privateRawContentExported':False}));sys.exit(1)

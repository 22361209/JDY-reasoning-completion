"""Fixed retained-owner A119 resume: one preparation, three observations, two Maven runs.

Only PLAN is read-only. Actual phases require root's single reviewed approval.
Private configuration, dependencies, cache and XML stay inside this controller.
No provision, restart, password change, native cleanup or automatic retry exists.
"""
import contextlib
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
import xml.etree.ElementTree as ET

T = Path(__file__).resolve().parents[1]
R = T.parents[1]
FRESH = R / 'tools/a224-a119-java-fresh'
O = Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E = O / 'evidence'
ATTEMPT = '5cdf3c96cf4f442baae7d9f24db64467'
OWNER = '1e70b110ef0647d08584a0a24a46facd'
WORK = Path('/private/tmp/a119-resume.' + ATTEMPT)
OLD = Path('/private/tmp/a119-fresh.' + OWNER)
PYTHON = Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
JAVA_HOME = Path('/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home')
MAVEN = Path('/Users/linzhenyue/.m2/wrapper/dists/apache-maven-3.9.16/56ba1f9f/bin/mvn')
SCOPE = O / 'MAVEN-RECOVERY-SCOPE.json'
MANIFEST = E / 'maven-recovery-MANIFEST.json'
REVIEW = E / 'maven-recovery-REVIEW.json'
APPROVAL = E / 'maven-recovery-APPROVAL.json'
SELECTOR = 'com.jdy.erp.system.application.AccountSetManagementServiceTest#publicTransitionAccountSetMaintenanceKeepsTheAccountSetScope'
AUTH = ('originalInternalPasswordCallsApproved', 'originalMockSessionAndTenantContextFixturesApproved', 'originalFixtureAccountCreationApproved')
POINTS = ('before-minimal', 'after-minimal-before-full', 'after-full')
SETTINGS = '<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><interactiveMode>false</interactiveMode><offline>true</offline></settings>\n'
STATE = None
CANCELLED = False
CODES = frozenset('''RESUME_REFUSED PATH_REFUSED FILE_REFUSED FILE_CHANGED PRIVATE_METADATA_REFUSED JSON_REFUSED
SCOPE_REFUSED CANDIDATE_REFUSED MANIFEST_DRIFT REVIEW_REQUIRED APPROVAL_REQUIRED BINDER_REQUIRED CAUSE_REQUIRED
CANCELLED_RETAIN COPY_SOURCE_CHANGED CACHE_DIRECTORY_REFUSED OLD_REPORT_OR_LOG_REFUSED POM_REFUSED
POM_TMP_OVERRIDE_REFUSED POM_EXTERNAL_PROPERTIES_REFUSED POM_ARGLINE_OVERRIDE_REFUSED PRIVATE_WORK_EXISTS
POM_FORK_OVERRIDE_REFUSED CACHE_CHANGED CACHE_BASELINE_REQUIRED
CLOSURE_SCOPE_REFUSED TARGET_NOT_FRESH CACHE_FILE_COUNT_REFUSED PREPARATION_REQUIRED PRIVATE_COPY_CHANGED
TOOL_CHANGED CLEAN_STATE_REQUIRED STATE_POINT_REFUSED STATE_RECEIPT_REFUSED STATE_ORDER_REFUSED
ORIGINAL_SCOPE_REFUSED BACKUP_RESTORE_REQUIRED MAVEN_PHASE_REFUSED FULL_RELEASE_REQUIRED MINIMAL_PASS_REQUIRED
CHILD_IDENTITY_UNKNOWN CHILD_IDENTITY_UNKNOWN_RETAIN CHILD_CLOSURE_UNKNOWN_RETAIN CHILD_GROUP_REMAINS_RETAIN
OUTPUT_FD_REMAINS_RETAIN REPORT_SET_REFUSED REPORT_FRESHNESS_REFUSED REPORT_IDENTITY_REFUSED
REPORT_METHODS_REFUSED ACTUAL_FORK_TMPDIR_REFUSED REPORT_COUNTS_REFUSED REPORT_DIRECTORY_NOT_FRESH
FORK_MARKER_REFUSED REPORT_DIRECTORY_MISSING MAVEN_FAILED_RETAIN METHODS_FAILED_RETAIN
ORIGINAL_REPORT_VALIDATOR_REFUSED CLI_REFUSED MAVEN_OR_REPORT_UNKNOWN_RETAIN'''.split())


class Refused(Exception):
    pass


def require(value, code='RESUME_REFUSED'):
    if not value:
        raise Refused(code)


def finite(error):
    return str(error) if type(error) is Refused and str(error) in CODES else 'MAVEN_OR_REPORT_UNKNOWN_RETAIN'


def clean(path):
    path = Path(path)
    require(path.is_absolute() and path.resolve() == path and not any(x.is_symlink() for x in (path, *path.parents)), 'PATH_REFUSED')
    return path


def signature(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def read(path, maximum=268435456, private=False):
    path = clean(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and 0 <= before.st_size <= maximum, 'FILE_REFUSED')
        if private:
            require(before.st_uid == os.getuid() and stat.S_IMODE(before.st_mode) == 0o600 and before.st_nlink == 1, 'PRIVATE_METADATA_REFUSED')
        data = bytearray()
        while len(data) < before.st_size:
            chunk = os.read(fd, min(65536, before.st_size - len(data)))
            require(chunk, 'FILE_CHANGED'); data.extend(chunk)
        require(signature(before) == signature(os.fstat(fd)) == signature(os.stat(path, follow_symlinks=False)), 'FILE_CHANGED')
        return bytes(data), before
    finally:
        os.close(fd)


def pin(path):
    data, _ = read(path)
    return {'path': str(path), 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}


def json_read(path):
    data, _ = read(path, 4000000)
    def pairs(items):
        value = {}
        for k, v in items:
            require(k not in value, 'JSON_REFUSED'); value[k] = v
        return value
    return json.loads(data, object_pairs_hook=pairs, parse_constant=lambda _: require(False, 'JSON_REFUSED'))


def put(path, value, mode=0o600):
    clean(path)
    data = value if isinstance(value, bytes) else (value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(data); stream.flush(); os.fsync(stream.fileno())
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def mkdir(path):
    clean(path); os.mkdir(path, 0o700)


def load(path, name):
    module = importlib.util.module_from_spec(importlib.util.spec_from_file_location(name, path))
    module.__spec__.loader.exec_module(module)
    return module


def manifest():
    scope = json_read(SCOPE)
    require(scope['attemptId'] == ATTEMPT and scope['retainedOwnerRunId'] == OWNER
        and scope['privateWorkDirectory'] == str(WORK) and scope['originalPrivateDirectory'] == str(OLD)
        and scope['minimalSelector'] == SELECTOR and scope['execution']['maximumMavenProcesses'] == 2
        and scope['execution']['maximumReadOnlyStateObservations'] == 3
        and scope['execution']['nativeProvisionOrRestart'] is False, 'SCOPE_REFUSED')
    tmpdirs = {phase:str(WORK/'tmp'/phase.lower()) for phase in ('MINIMAL','FULL')}
    require(scope['surefireTempdirs'] == tmpdirs, 'SCOPE_REFUSED')
    paths = [SCOPE, T/'resume/runner.py', T/'resume/fork_guard.py', T/'resume/test_resume.py',
        FRESH/'inputs/CLOSURE.json', FRESH/'inputs/ORIGINAL-SOURCES.json', FRESH/'scripts/surefire_reports.py',
        FRESH/'scripts/java106-fresh.py', T/'state/controller.py', T/'state/source-manifest.json', T/'state/bindings.json',
        E/'CONFIG-CANDIDATE-PROJECTION.json', E/'BINDER-PROJECTION.json', E/'BINDER-RESULT-REVIEW.json',
        E/'STATE-PROJECTION.json', E/'STATE-RESULT-REVIEW.json', E/'STARTUP-CAUSE-PROJECTION.json',
        E/'java-other-required-properties-public-review.json', E/'java-resume-tempdir-public-plan.json',
        PYTHON, JAVA_HOME/'bin/java', JAVA_HOME/'release', MAVEN]
    candidate = json_read(E/'CONFIG-CANDIDATE-PROJECTION.json')['candidateFiles']['runtime.properties']
    require(candidate == {'path':'/private/tmp/a119-config.f3a5836281174bf3a3a56bf54c65ddea/runtime.properties',
        'bytes':1385, 'sha256':'dae6a3a828a9deae0c6337dc3dff22e29803c60cf96118ac264deb9056e361b6'}, 'CANDIDATE_REFUSED')
    return {'schemaVersion':1,'task':'A119_JAVA_CONFIG_RECOVERY','attemptId':ATTEMPT,'retainedOwnerRunId':OWNER,
        'privateWorkDirectory':str(WORK),'candidate':candidate,'pins':[pin(path) for path in paths],
        'phaseTmpdirs':tmpdirs,
        'cacheDirectories':{'classes':656,'test-classes':18,'maven-status':4},
        'mavenWallSeconds':1800,'maximumMavenProcesses':2,'maximumStateObservations':3,
        'minimumSelector':SELECTOR,'fullClasses':8,'fullMethods':34,'newNativeResources':0,'nativeCleanup':False}


def admission():
    m = json_read(MANIFEST); require(m == manifest(), 'MANIFEST_DRIFT')
    review, approval = json_read(REVIEW), json_read(APPROVAL)
    require(review['accepted'] is True and type(review['openP1']) is int and review['openP1'] == 0
        and type(review['openP2']) is int and review['openP2'] == 0 and review['attemptId'] == ATTEMPT
        and review['manifestPin'] == pin(MANIFEST), 'REVIEW_REQUIRED')
    require(approval['approved'] is True and approval['attemptId'] == ATTEMPT and approval['retainedOwnerRunId'] == OWNER
        and approval['manifestSha256'] == pin(MANIFEST)['sha256'] and approval['reviewSha256'] == pin(REVIEW)['sha256']
        and approval['oneUsePerPhase'] is True and approval['maximumMavenProcesses'] == 2
        and approval['maximumStateObservations'] == 3 and approval['newNativeResources'] == 0
        and approval['nativeCleanup'] is False and all(approval.get(k) is True for k in AUTH), 'APPROVAL_REQUIRED')
    binder, candidate = json_read(E/'BINDER-PROJECTION.json'), json_read(E/'CONFIG-CANDIDATE-PROJECTION.json')
    require(json_read(E/'BINDER-RESULT-REVIEW.json')['accepted'] is True
        and binder['status'] == 'VERIFIED' and binder['unknown'] is False
        and all(binder[k] is True for k in ('helperChildClosed','processGroupEmpty','outputDescriptorsClosed'))
        and binder['configProjectionSha256'] == pin(E/'CONFIG-CANDIDATE-PROJECTION.json')['sha256']
        and candidate['status'] == 'PROJECTED', 'BINDER_REQUIRED')
    cause = json_read(E/'STARTUP-CAUSE-PROJECTION.json')
    require(cause['commonStartupCauseProven'] is True and cause['otherErrorCases'] == 0, 'CAUSE_REQUIRED')
    require(not CANCELLED, 'CANCELLED_RETAIN')
    return m, {'manifestSha256':pin(MANIFEST)['sha256'],'approvalSha256':pin(APPROVAL)['sha256'],'reviewSha256':pin(REVIEW)['sha256']}


def claim(label, binding):
    put(E/('maven-recovery-'+label+'-ATTEMPT.json'), {'attemptId':ATTEMPT,'retainedOwnerRunId':OWNER,
        'label':label,'startedNs':time.time_ns(),'maximumAttempts':1,**binding})


def copy_file(source, destination, expected=None, private=False, mode=0o600):
    data, info = read(source, private=private)
    require(expected is None or hashlib.sha256(data).hexdigest() == expected['sha256'], 'COPY_SOURCE_CHANGED')
    destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    put(destination, data, mode)
    os.utime(destination, ns=(info.st_atime_ns, info.st_mtime_ns), follow_symlinks=False)
    return pin(destination)


def tree(directory):
    top = clean(directory).stat()
    require(stat.S_ISDIR(top.st_mode) and top.st_uid == os.getuid()
        and stat.S_IMODE(top.st_mode) == 0o700, 'CACHE_DIRECTORY_REFUSED')
    files = []
    for base, dirs, names in os.walk(clean(directory), followlinks=False):
        for name in dirs:
            status = clean(Path(base)/name).stat()
            require(stat.S_ISDIR(status.st_mode) and status.st_uid == os.getuid()
                and stat.S_IMODE(status.st_mode) == 0o700, 'CACHE_DIRECTORY_REFUSED')
        for name in names:
            p = clean(Path(base)/name)
            require(p.suffix.lower() not in ('.xml','.log'), 'OLD_REPORT_OR_LOG_REFUSED')
            files.append(p)
    return sorted(files)


def validate_pom(data):
    require(b'<!DOCTYPE' not in data and b'<!ENTITY' not in data, 'POM_REFUSED')
    root = ET.fromstring(data)
    def tag(e): return e.tag.rsplit('}',1)[-1]
    for e in root.iter():
        name = tag(e)
        require(name != 'java.io.tmpdir', 'POM_TMP_OVERRIDE_REFUSED')
        if name == 'systemPropertiesFile': require(not (e.text or '').strip(), 'POM_EXTERNAL_PROPERTIES_REFUSED')
        if name == 'property':
            for child in e:
                if tag(child) in ('name','key'):
                    value = (child.text or '').strip()
                    require(value != 'java.io.tmpdir' and '${' not in value, 'POM_TMP_OVERRIDE_REFUSED')
        if name == 'argLine':
            require((e.text or '').strip() in ('','${argLine}'), 'POM_ARGLINE_OVERRIDE_REFUSED')
        allowed = {'jvm':('','${jvm}',str(WORK/'jdk/bin/java')), 'forkCount':('','1','${forkCount}'),
            'reuseForks':('','true','${reuseForks}'), 'forkMode':('','once','${forkMode}')}
        if name in allowed:require((e.text or '').strip() in allowed[name], 'POM_FORK_OVERRIDE_REFUSED')
        if name == 'jdkToolchain':require(not len(e) and not (e.text or '').strip(), 'POM_FORK_OVERRIDE_REFUSED')
    return {'tmpSystemPropertyOverrideAbsent':True,'externalSystemPropertiesAbsent':True,
        'cliArgLineApplicable':True,'forkGuardCannotBeOverridden':True,'oneReusableForkPreserved':True}


def prepare(m, binding):
    require(not os.path.lexists(WORK), 'PRIVATE_WORK_EXISTS')
    claim('PREPARE', binding); mkdir(WORK)
    closure = json_read(FRESH/'inputs/CLOSURE.json')
    require(len(closure['backend']) == 406 and len(closure['repository']) == 1392, 'CLOSURE_SCOPE_REFUSED')
    copies = []
    for key in ('backend','repository'):
        mkdir(WORK/key); base = Path(closure[key+'Root'])
        for row in closure[key]:
            copies.append(copy_file(Path(row['path']),WORK/key/Path(row['path']).relative_to(base),row))
    require(not (WORK/'backend/target').exists(), 'TARGET_NOT_FRESH')
    cache = []
    for name, count in m['cacheDirectories'].items():
        source = OLD/'backend/target'/name
        files = tree(source); require(len(files) == count, 'CACHE_FILE_COUNT_REFUSED')
        for path in files:
            cache.append(copy_file(path,WORK/'backend/target'/name/path.relative_to(source),private=True))
    copies.append(copy_file(Path(m['candidate']['path']),WORK/'runtime.properties',m['candidate'],private=True))
    put(WORK/'settings.xml',SETTINGS)
    mkdir(WORK/'phases'); mkdir(WORK/'tmp'); mkdir(WORK/'java-home'); mkdir(WORK/'jdk'); mkdir(WORK/'jdk/bin')
    copies.append(copy_file(JAVA_HOME/'release',WORK/'jdk/release'))
    guard = (T/'resume/fork_guard.py').read_bytes()
    put(WORK/'jdk/bin/java', ('#!'+str(PYTHON)+' -I\n').encode()+guard,0o700)
    pom = validate_pom(read(WORK/'backend/pom.xml',4000000,private=True)[0])
    receipt = {'attemptId':ATTEMPT,'status':'PREPARED','copies':copies,'cache':cache,
        'settingsPin':pin(WORK/'settings.xml'),'forkGuardPin':pin(WORK/'jdk/bin/java'),'pomContract':pom,**binding}
    put(WORK/'prepared.json',receipt)
    return {'status':'PREPARED','backendFiles':406,'repositoryFiles':1392,'cacheFiles':len(cache),
        'candidateSha256':m['candidate']['sha256'],'pomContract':pom,'privateContentExported':False}


def cache_snapshot(m):
    values=[]
    for name,count in m['cacheDirectories'].items():
        files=tree(WORK/'backend/target'/name)
        require(len(files)==count,'CACHE_FILE_COUNT_REFUSED')
        for path in files:
            read(path,private=True);values.append(pin(path))
    return values


def verify_cache(expected, m):
    require(cache_snapshot(m)==expected,'CACHE_CHANGED')


def preparation(binding, phase='MINIMAL'):
    p = json_read(WORK/'prepared.json')
    require(p['status'] == 'PREPARED' and all(p[k] == v for k,v in binding.items()), 'PREPARATION_REQUIRED')
    for row in p['copies']+[p['settingsPin']]:
        read(Path(row['path']),private=True)
        require(pin(Path(row['path'])) == row, 'PRIVATE_COPY_CHANGED')
    guard = Path(p['forkGuardPin']['path']); mode = guard.stat()
    require(pin(guard) == p['forkGuardPin'] and mode.st_uid == os.getuid()
        and stat.S_IMODE(mode.st_mode) == 0o700 and mode.st_nlink == 1, 'PRIVATE_COPY_CHANGED')
    closure = json_read(FRESH/'inputs/CLOSURE.json')
    for row in closure['toolFiles']:
        require(pin(Path(row['path']))['sha256'] == row['sha256'], 'TOOL_CHANGED')
    cache=p['cache']
    if phase=='FULL':
        result=json_read(E/'maven-recovery-MINIMAL-RESULT.json')
        cache_path=WORK/'phases/MINIMAL/build-cache.json'
        require(result['status']=='PASSED' and result['buildCachePin']['path']==str(cache_path)
            and result['buildCachePin']==pin(cache_path),'CACHE_BASELINE_REQUIRED')
        baseline=json_read(cache_path)
        require(baseline['attemptId']==ATTEMPT and baseline['manifestSha256']==binding['manifestSha256'],'CACHE_BASELINE_REQUIRED')
        cache=baseline['files']
    verify_cache(cache,json_read(MANIFEST))
    return p


def clean_state(value):
    require(value['status'] == 'PROJECTED' and value['classification'] == 'COMPLETE_SEED_ONLY'
        and value['unknown'] is False and value['nativeStable'] is True
        and all(value[k] is True for k in ('closed','processGroupEmpty','outputDescriptorsClosed'))
        and value['counts'] == {'flyway':129,'seedUsers':3,'accountSets':1,'businessTables':83,'businessRows':0,'seedCredentialVerified':3}
        and value['redisCounts']['empty'] is True, 'CLEAN_STATE_REQUIRED')
    return True


def observation(point, binding):
    require(point in POINTS, 'STATE_POINT_REFUSED')
    value = json_read(E/('maven-recovery-state-'+point+'-RESULT.json'))
    require(value['status']=='PROJECTED' and value['attemptId'] == ATTEMPT and value['point'] == point
        and all(value[k] == v for k,v in binding.items()), 'STATE_RECEIPT_REFUSED')
    clean_state(value['state']); return value


def observe(point, binding):
    global STATE
    require(point in POINTS, 'STATE_POINT_REFUSED')
    if point != 'before-minimal':
        phase = 'MINIMAL' if point == 'after-minimal-before-full' else 'FULL'
        require(json_read(E/('maven-recovery-'+phase+'-RESULT.json'))['childStarted'] is True, 'STATE_ORDER_REFUSED')
    claim('state-'+point,binding)
    STATE = load(T/'state/controller.py','a119_resume_state')
    result = STATE.diagnose(STATE.RealIO())
    kept = ('status','classification','finiteReasons','databaseIdentity','counts','redisCounts','nativeStable',
        'closed','processGroupEmpty','outputDescriptorsClosed','unknown','connectionCount','transactionCount','redisRequests')
    status=result['status']
    try:clean_state(result)
    except BaseException:status='REFUSED'
    return {'point':point,'status':status,'state':{k:result[k] for k in kept},'nativeCleanup':False}


def selector(phase, methods):
    require(len(methods) == 8 and sum(map(len,methods.values())) == 34, 'ORIGINAL_SCOPE_REFUSED')
    require('backupAndRestoreCurrentAccountSetKeepsTenantDataAndLogsAccountSet' in methods[SELECTOR.split('#')[0]], 'BACKUP_RESTORE_REQUIRED')
    require(phase in ('MINIMAL','FULL'), 'MAVEN_PHASE_REFUSED')
    return SELECTOR if phase == 'MINIMAL' else ','.join(methods)


def full_release(binding):
    release = json_read(E/'maven-recovery-FULL-RELEASE.json')
    minimal = E/'maven-recovery-MINIMAL-RESULT.json'
    state = E/'maven-recovery-state-after-minimal-before-full-RESULT.json'
    require(release['approved'] is True and release['attemptId'] == ATTEMPT and release['manifestSha256'] == binding['manifestSha256']
        and release['minimalResultPin'] == pin(minimal) and release['cleanStateResultPin'] == pin(state), 'FULL_RELEASE_REQUIRED')
    result = json_read(minimal)
    require(result['status'] == 'PASSED' and result['counts'] == {'suites':1,'tests':1,'failures':0,'errors':0,'skipped':0}
        and result['closed'] is True and result['unknown'] is False, 'MINIMAL_PASS_REQUIRED')
    observation('after-minimal-before-full',binding)


def maven_args(phase, methods):
    tmp = WORK/'tmp'/phase.lower()
    return [str(MAVEN),'-o','-B','-ntp','-s',str(WORK/'settings.xml'),'-gs',str(WORK/'settings.xml'),
        '-Dmaven.repo.local='+str(WORK/'repository'),'-Dspring.config.location=file:'+str(WORK/'runtime.properties'),
        '-Dtest='+selector(phase,methods),'-DforkCount=1','-DreuseForks=true',
        '-Djunit.jupiter.execution.parallel.enabled=false','-DfailIfNoTests=true','-Dsurefire.rerunFailingTestsCount=0',
        '-Djvm='+str(WORK/'jdk/bin/java'),'-DargLine=-Djava.io.tmpdir='+str(tmp),'test']


def environment(phase, binding):
    # Reuse only the fixed, secure 44-byte database.password reader, never private.env.
    module = load(T/'state/controller.py','a119_resume_password')
    password = module.read_password(lambda: admission())
    try:
        env = {'PATH':str(JAVA_HOME/'bin')+':/usr/bin:/bin','JAVA_HOME':str(JAVA_HOME),
            'TMPDIR':str(WORK/'phases'/phase/'maven-tmp'),'LANG':'en_US.UTF-8','LC_ALL':'C','MAVEN_SKIP_RC':'true',
            'MAVEN_BASEDIR':str(WORK/'backend'),'MAVEN_OPTS':'-Xmx512m -Duser.home='+str(WORK/'java-home')+' -Djava.io.tmpdir='+str(WORK/'phases'/phase/'maven-tmp'),
            'JDY_DB_URL':'jdbc:postgresql://127.0.0.1:54273/a119_owned','JDY_DB_USERNAME':'isolatedrole',
            'JDY_DB_PASSWORD':password[:-1].decode('ascii'),'JDY_REDIS_HOST':'127.0.0.1','JDY_REDIS_PORT':'63273',
            'A119_RESUME_PHASE':phase,'A119_RESUME_ATTEMPT':ATTEMPT,'A119_RESUME_MANIFEST_SHA':binding['manifestSha256']}
        return env
    finally:
        password[:] = b'\x00'*len(password)


def command(args):
    return subprocess.run(args,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},capture_output=True,text=True,timeout=10)


def child_identity(pid):
    result = command(['/bin/ps','-p',str(pid),'-o','pid=,pgid=,lstart='])
    fields = result.stdout.strip().split(None,2)
    require(result.returncode == 0 and len(fields) == 3 and fields[:2] == [str(pid),str(pid)], 'CHILD_IDENTITY_UNKNOWN')
    return {'pid':pid,'pgid':pid,'psStartedAt':fields[2]}


def stop_child(proc, proof):
    def proven():
        try:return proof is not None and child_identity(proc.pid)==proof
        except BaseException:return False
    if proc.poll() is None:
        try:
            if proven():os.killpg(proc.pid,signal.SIGTERM)
            else:proc.terminate()
        except BaseException:
            pass
        try:return proc.wait(timeout=20)
        except BaseException:
            # Popen's direct-child handle remains the fallback even without ps proof.
            if proven():
                try:os.killpg(proc.pid,signal.SIGKILL)
                except BaseException:proc.kill()
            else:proc.kill()
            return proc.wait(timeout=20)
    return proc.wait(timeout=20)


def run_process(args, env, directory, seconds, final_check):
    global CANCELLED
    proc = proof = None; code = None; failure = False; failure_code=None
    started = time.time_ns()
    with (directory/'maven.stdout.log').open('xb') as out, (directory/'maven.stderr.log').open('xb') as err:
        try:
            final_check(); require(not CANCELLED,'CANCELLED_RETAIN')
            # Defer rather than block signals: the exec child must not inherit a
            # blocked HUP/INT/TERM mask, and assignment cannot lose its Popen handle.
            def defer(_n,_frame):
                global CANCELLED
                CANCELLED=True
            prior={n:signal.signal(n,defer) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
            try:proc = subprocess.Popen(args,cwd=WORK/'backend',env=env,stdout=out,stderr=err,start_new_session=True)
            finally:
                for n,handler in prior.items():signal.signal(n,handler)
            require(not CANCELLED,'CANCELLED_RETAIN')
            proof = child_identity(proc.pid)
            put(directory/'child.json',{**proof,'startedNs':started,'commandSha256':hashlib.sha256(json.dumps(args).encode()).hexdigest()})
            code = proc.wait(timeout=seconds)
        except BaseException as error:
            failure = True; failure_code=finite(error)
            previous = {n:signal.signal(n,signal.SIG_IGN) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
            try:
                if proc is not None:
                    try:code=stop_child(proc,proof)
                    except BaseException:failure_code='CHILD_CLOSURE_UNKNOWN_RETAIN'
            finally:
                for n,handler in previous.items():signal.signal(n,handler)
    waited=proc is None
    try:
        if proc is not None:waited=proc.poll() is not None
    except BaseException:pass
    group_empty=proc is None
    try:
        if proc is not None:
            group=command(['/usr/bin/pgrep','-g',str(proc.pid)])
            group_empty=group.returncode==1 and not group.stdout.strip()
    except BaseException:pass
    fds_closed=False
    try:
        writers=command(['/usr/sbin/lsof','-nP',str(directory/'maven.stdout.log'),str(directory/'maven.stderr.log')])
        fds_closed=writers.returncode==1 and not writers.stdout.strip()
    except BaseException:pass
    return {'childStarted':proc is not None,'closed':bool(waited and group_empty and fds_closed),
        'exitCode':code if code is not None and code >= 0 else None,
        'signal':-code if code is not None and code < 0 else None,'cancelledOrTimedOut':failure,
        'processGroupEmpty':group_empty,'outputDescriptorsClosed':fds_closed,'failureCode':failure_code,
        'startedNs':started,'endedNs':time.time_ns(),'pid':proc.pid if proc is not None else None}


EXCEPTIONS = ('BindException','BeanCreationException','IllegalArgumentException','PSQLException',
    'CannotGetJdbcConnectionException','AccessDeniedException','IllegalStateException','AssertionError')
MARKERS = {'passwordResetPrefix':'密码找回 Redis key 前缀必须包含 hash tag',
    'contextFailureThreshold':'ApplicationContext failure threshold','flyway':'Flyway',
    'databaseAuthentication':'password authentication failed','reportExport':'ReportExportCleanupManager'}


def report_projection(directory, started, phase, methods, tmp):
    expected = {SELECTOR.split('#')[0]:[SELECTOR.split('#')[1]]} if phase == 'MINIMAL' else methods
    counts = {'suites':0,'tests':0,'failures':0,'errors':0,'skipped':0}
    names = set(); exceptions = set(); markers = set(); report_pins=[]
    reports = sorted(directory.glob('TEST-*.xml'))
    require(len(reports) == len(expected),'REPORT_SET_REFUSED')
    for path in reports:
        data, info = read(path,8388608,private=True)
        require(info.st_mtime_ns >= started and b'<!DOCTYPE' not in data and b'<!ENTITY' not in data,'REPORT_FRESHNESS_REFUSED')
        suite = ET.fromstring(data); name = suite.get('name')
        require(suite.tag == 'testsuite' and name in expected and name not in names
            and path.name == 'TEST-'+name+'.xml','REPORT_IDENTITY_REFUSED'); names.add(name)
        cases = suite.findall('testcase')
        require(len(cases) == len(expected[name]) and {c.get('name') for c in cases} == set(expected[name])
            and all(c.get('classname') == name for c in cases),'REPORT_METHODS_REFUSED')
        props = suite.findall('./properties/property')
        require(sum(p.get('name') == 'java.io.tmpdir' for p in props) == 1
            and next(p.get('value') for p in props if p.get('name') == 'java.io.tmpdir') == str(tmp),'ACTUAL_FORK_TMPDIR_REFUSED')
        counts['suites'] += 1
        for key in ('tests','failures','errors','skipped'):
            value = suite.get(key,''); require(value.isdigit(),'REPORT_COUNTS_REFUSED'); counts[key] += int(value)
        require(int(suite.get('tests')) == len(cases)
            and all(int(suite.get(key)) == sum(len(case.findall(child)) for case in cases)
                for key,child in (('failures','failure'),('errors','error'),('skipped','skipped'))), 'REPORT_COUNTS_REFUSED')
        for case in cases:
            for failure in case.findall('failure')+case.findall('error'):
                text = (failure.text or '')+'\n'+failure.get('message','')+'\n'+failure.get('type','')
                exceptions.update(x for x in EXCEPTIONS if x in text)
                markers.update(k for k,v in MARKERS.items() if v in text)
        report_pins.append(pin(path))
    require(names == set(expected),'REPORT_SET_REFUSED')
    return {'counts':counts,'exceptions':sorted(exceptions),'markers':sorted(markers),'reportPins':report_pins,'actualForkTmpdirMatches':True}


def run_maven(phase, m, binding):
    preparation(binding,phase)
    methods = json_read(FRESH/'inputs/ORIGINAL-SOURCES.json')['methods']
    selector(phase,methods)
    if phase == 'MINIMAL': observation('before-minimal',binding)
    else: full_release(binding)
    default_reports = WORK/'backend/target/surefire-reports'
    require(not os.path.lexists(default_reports),'REPORT_DIRECTORY_NOT_FRESH')
    claim(phase,binding); directory = WORK/'phases'/phase; mkdir(directory)
    mkdir(directory/'maven-tmp')
    tmp = Path(m['phaseTmpdirs'][phase]);require(tmp == WORK/'tmp'/phase.lower(),'SCOPE_REFUSED')
    mkdir(tmp);mkdir(tmp/'jdy-report-exports')
    result = {'status':'FAILED','phase':phase,'childStarted':False,'closed':False,'unknown':True,'counts':None,
        'originalAssertionsUnchanged':True,'nativeCleanup':False,'privateRawContentExported':False,'wholeOrdinalAccepted':False}
    env = None
    try:
        env = environment(phase,binding)
        result.update(run_process(maven_args(phase,methods),env,directory,m['mavenWallSeconds'],lambda:(admission(),preparation(binding,phase))))
        require(result['childStarted'] and result['closed'],'CHILD_CLOSURE_UNKNOWN_RETAIN')
        fork = json_read(directory/'fork.json')
        require(fork['attemptId'] == ATTEMPT and fork['phase'] == phase and fork['manifestSha256'] == binding['manifestSha256']
            and fork['pgid'] == result['pid'] and fork['tmpArgumentExact'] is True
            and result['startedNs'] <= fork['startedNs'] <= result['endedNs'],'FORK_MARKER_REFUSED')
        require(default_reports.is_dir() and not default_reports.is_symlink(),'REPORT_DIRECTORY_MISSING')
        os.rename(default_reports,directory/'reports')
        projected = report_projection(directory/'reports',result['startedNs'],phase,methods,tmp)
        result.update(projected)
        require(result['exitCode'] == 0 and result['cancelledOrTimedOut'] is False,'MAVEN_FAILED_RETAIN')
        expected = {'suites':1,'tests':1,'failures':0,'errors':0,'skipped':0} if phase == 'MINIMAL' else {'suites':8,'tests':34,'failures':0,'errors':0,'skipped':0}
        require(projected['counts'] == expected,'METHODS_FAILED_RETAIN')
        if phase == 'FULL':
            validator = load(FRESH/'scripts/surefire_reports.py','a119_original_report_validator')
            require(validator.validate(directory/'reports',result['startedNs'],methods) == expected,'ORIGINAL_REPORT_VALIDATOR_REFUSED')
        if phase=='MINIMAL':
            cache={'attemptId':ATTEMPT,'manifestSha256':binding['manifestSha256'],'files':cache_snapshot(m)}
            put(directory/'build-cache.json',cache);result['buildCachePin']=pin(directory/'build-cache.json')
        result.update(status='PASSED',unknown=False)
    except BaseException as error:
        result['reason'] = finite(error)
    finally:
        if env is not None: env['JDY_DB_PASSWORD']=''
    return result


@contextlib.contextmanager
def cancellation():
    def cancel(_n,_frame):
        global CANCELLED
        CANCELLED=True
        if STATE is not None: STATE.CANCELLED=True
        raise Refused('CANCELLED_RETAIN')
    previous={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:yield
    finally:
        for n,handler in previous.items():signal.signal(n,handler)


def main(args):
    os.umask(0o077)
    require(Path(sys.executable).resolve() == PYTHON and sys.flags.isolated and sys.flags.dont_write_bytecode
        and sys.flags.no_site, 'CLI_REFUSED')
    if args == ['PLAN']:
        print(json.dumps(manifest(),ensure_ascii=False,indent=2));return 0
    require(args and (args in (['PREPARE'],['MINIMAL'],['FULL']) or len(args) == 2 and args[0] == 'OBSERVE' and args[1] in POINTS),'CLI_REFUSED')
    m,binding = admission();label = 'state-'+args[1] if args[0] == 'OBSERVE' else args[0]
    try:
        with cancellation():
            if args[0] == 'PREPARE':value = prepare(m,binding)
            elif args[0] == 'OBSERVE':value = observe(args[1],binding)
            else:value = run_maven(args[0],m,binding)
    except BaseException as error:
        value = {'status':'REFUSED','reason':finite(error),'privateRawContentExported':False,'wholeOrdinalAccepted':False}
    result={'attemptId':ATTEMPT,'retainedOwnerRunId':OWNER,'label':label,**binding,**value}
    put(E/('maven-recovery-'+label+'-RESULT.json'),result)
    print(json.dumps({k:result[k] for k in ('attemptId','label','status')},sort_keys=True))
    return 0 if result['status'] in ('PREPARED','PASSED','PROJECTED') else 1


if __name__ == '__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:
        print(json.dumps({'attemptId':ATTEMPT,'status':'REFUSED','reason':'RESUME_ADMISSION_OR_PHASE_REFUSED','privateRawContentExported':False}))
        sys.exit(1)

"""A210 authorized single-run isolated resources. Never load an earlier runtime."""
import base64, datetime, hashlib, http.cookiejar, importlib.util, json, os, secrets, signal, socket, stat, subprocess, sys, time, urllib.error, urllib.request, uuid
from pathlib import Path
sys.dont_write_bytecode = True
OUT = Path(__file__).resolve().parent
PRIVATE = OUT / 'private'
EVIDENCE = OUT / 'evidence'
STATE = PRIVATE / 'runtime.json'
SOURCE = OUT.parent.parent / 'a223-mac-drill-20261009/project'
MAIN = Path('/Users/linzhenyue/Projects/JDY 推理补完')
JAVA = Path('/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home/bin/java')
spec = importlib.util.spec_from_file_location('a210_docker_primitives', SOURCE / 'scripts/erp-isolated-runtime.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
D = module.Docker()
def now(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def check(value, message):
    if not value: raise RuntimeError(message)
def private_write(path, value):
    path.write_text(value)
    path.chmod(0o600)
def save(r): private_write(STATE, json.dumps(r, indent=2) + '\n')
def load():
    st = STATE.lstat()
    check(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and not st.st_mode & 0o077, 'Unsafe current-run state')
    r = json.loads(STATE.read_text())
    check(r['workspace'] == str(OUT) and r['task'] == 'A210-A196', 'Foreign runtime')
    return r
def receipt(name, value): (EVIDENCE / name).write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n')
def owned(r, role):
    check(D.identity() == r['docker'], 'Docker daemon changed')
    saved = r['containers'][role]
    live = D.inspect('container', saved['id'])
    for key in ('id', 'name', 'mounts', 'ports', 'imageId', 'networkMode'):
        check(live[key] == saved['identity'][key], 'Owned container identity mismatch: ' + key)
    check(live['labels'].get('codex.task') == 'A210-A196' and live['labels'].get('codex.runId') == r['runId'], 'Container ownership labels changed')
    return live
def sql(r, statement):
    owned(r, 'pg')
    q = subprocess.run([str(module.DOCKER), '--host', f'unix://{module.SOCKET}', 'exec', '-i', r['containers']['pg']['id'], 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', r['db']['user'], '-d', 'jdy_erp'], input=statement, text=True, capture_output=True, timeout=20)
    check(q.returncode == 0, 'SQL on current-run database failed; no SQL or credentials emitted')
    return q.stdout.strip()
def lit(value): return "'" + str(value).replace("'", "''") + "'"
def source_hashes(root):
    result = {}
    for folder in ('backend/src/main/java', 'frontend/src'):
        for path in (root / folder).rglob('*'):
            if path.is_file(): result[str(path.relative_to(root))] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result
def formal_snapshot():
    return {'sourceHashes': source_hashes(MAIN), 'head': subprocess.check_output(['git', '-C', str(MAIN), 'rev-parse', 'HEAD'], text=True).strip(), 'indexSha256': hashlib.sha256((MAIN / '.git/index').read_bytes()).hexdigest()}
def setup():
    check(not STATE.exists(), 'Current-run resources already prepared')
    PRIVATE.mkdir(mode=0o700)
    EVIDENCE.mkdir()
    main_before = formal_snapshot()
    clone = source_hashes(SOURCE)
    check(clone == main_before['sourceHashes'], 'Accepted source differs from main')
    jar = next((SOURCE / 'backend/target').glob('*.jar'))
    jar_hash = hashlib.sha256(jar.read_bytes()).hexdigest()
    check(jar_hash == 'daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1', 'Reused accepted JAR mismatch')
    run = uuid.uuid4().hex
    r = {'task': 'A210-A196', 'workspace': str(OUT), 'runId': run, 'createdAt': now(), 'docker': D.identity(), 'containers': {}, 'volumes': {}, 'processes': {}, 'db': {'user': 'a210_' + run[:10], 'password': secrets.token_urlsafe(36)}, 'ports': {'pg': 54242, 'redis': 63242, 'backend': 18242, 'frontend': 15242}}
    r['before'] = {'containers': [D.inspect('container', x) for x in D.objects('container')], 'volumes': [D.inspect('volume', x) for x in D.objects('volume')], 'networks': [D.inspect('network', x) for x in D.objects('network')]}
    for port in r['ports'].values():
        check(not module.port_open(port), 'Requested isolated port already occupied')
        with socket.socket() as probe: probe.bind(('127.0.0.1', port))
    r['formalBefore'] = main_before
    save(r)
    receipt('reuse-basis.json', {'runId': run, 'sourceRoot': str(SOURCE), 'mainProject': str(MAIN), 'matchingProductionSourceFiles': len(clone), 'jarSha256': jar_hash, 'buildReused': True, 'newFullRuns': 0, 'migrationScope': 'Accepted sanitized-clone migrations only in a new empty database; not a formal migration-equivalence claim', 'authorization': 'A196 manual-only proposed resources; do not execute setup before explicit current approval', 'budget': {'wallClock': 'unbounded', 'goalTokens': 15000000, 'commits': 0, 'concurrentAgents': 2, 'full': 0}})
    name = 'jdy-a210-' + run
    check(D.find('network', name) is None, 'Fresh network name collision')
    r['network'] = {'name': name, 'id': D.command(['network', 'create', '--label', 'codex.task=A210-A196', '--label', 'codex.runId=' + run, name])}
    save(r)
    for role, image, inside, destination in [('pg', 'postgres:16', 5432, '/var/lib/postgresql/data'), ('redis', 'redis:7', 6379, '/data')]:
        cname, vname = name + '-' + role, name + '-' + role + '-data'
        check(D.find('container', cname) is None and D.find('volume', vname) is None, 'Fresh resource name collision')
        D.command(['image', 'inspect', '--format', '{{json .Id}}', image])
        D.command(['volume', 'create', '--label', 'codex.task=A210-A196', '--label', 'codex.runId=' + run, vname])
        r['volumes'][role] = D.inspect('volume', vname)
        save(r)
        args = ['run', '--detach', '--pull=never', '--name', cname, '--network', r['network']['id'], '--label', 'codex.task=A210-A196', '--label', 'codex.runId=' + run, '--publish', f"127.0.0.1:{r['ports'][role]}:{inside}", '--mount', f'type=volume,source={vname},destination={destination}']
        env = {}
        if role == 'pg':
            env = {'POSTGRES_USER': r['db']['user'], 'POSTGRES_PASSWORD': r['db']['password'], 'POSTGRES_DB': 'jdy_erp'}
            for key in env: args += ['--env', key]
        args += [image]
        if role == 'redis': args += ['redis-server', '--save', '', '--appendonly', 'no']
        cid = D.command(args, env)
        r['containers'][role] = {'id': cid, 'name': cname, 'identity': D.inspect('container', cid)}
        save(r)
    deadline = time.monotonic() + 30
    while True:
        try:
            check(sql(r, 'SELECT 1;') == '1', 'PG readiness result mismatch')
            break
        except RuntimeError:
            if time.monotonic() > deadline: raise
            time.sleep(.3)
    r['pgIdentity'] = json.loads(sql(r, "SELECT json_build_object('systemIdentifier',system_identifier::text,'databaseOid',(SELECT oid FROM pg_database WHERE datname='jdy_erp')) FROM pg_control_system();"))
    save(r)
    receipt('resources-created.json', {'runId': run, 'ports': r['ports'], 'docker': r['docker'], 'containers': {k: v['id'] for k, v in r['containers'].items()}, 'volumes': {k: v['name'] for k, v in r['volumes'].items()}, 'network': r['network'], 'pgIdentity': r['pgIdentity'], 'createdAt': now(), 'loopbackOnly': True})
    print(json.dumps({'setup': 'ready', 'runId': run, 'ports': r['ports']}), flush=True)
def configuration(r):
    # Full replacement config: no formal or packaged YAML credentials are consulted.
    props = {'spring.profiles.active': 'local', 'server.address': '127.0.0.1', 'server.port': r['ports']['backend'], 'spring.datasource.url': f"jdbc:postgresql://127.0.0.1:{r['ports']['pg']}/jdy_erp", 'spring.datasource.username': r['db']['user'], 'spring.datasource.password': r['db']['password'], 'spring.datasource.driver-class-name': 'org.postgresql.Driver', 'spring.flyway.enabled': 'true', 'spring.data.redis.host': '127.0.0.1', 'spring.data.redis.port': r['ports']['redis'], 'spring.session.store-type': 'redis', 'spring.session.redis.namespace': 'a210:' + r['runId'] + ':session', 'jdy.security.dev-open-api': 'false', 'jdy.inventory.test-adjustment-api.enabled': 'false', 'jdy.dev.build-fingerprint': r['runId'], 'management.endpoints.web.exposure.include': 'health', 'jdy.security.password-reset.redis-key-prefix': 'a210:{' + r['runId'] + '}:password-reset', 'jdy.security.password-reset.redis-host': '127.0.0.1', 'jdy.security.password-reset.redis-port': r['ports']['redis'], 'jdy.security.password-reset.redis-connect-timeout': '2s', 'jdy.security.password-reset.redis-read-timeout': '2s', 'jdy.security.password-reset.global-window': '1m', 'jdy.security.password-reset.global-max-attempts': 100, 'jdy.security.password-reset.source-window': '10m', 'jdy.security.password-reset.source-max-attempts': 10, 'jdy.security.password-reset.account-cooldown': '15m', 'jdy.security.password-reset.account-max-attempts': 1, 'jdy.security.password-reset.max-pending': 100, 'jdy.security.password-reset.pending-expiry': '24h', 'jdy.security.password-reset.history-retention': '30d', 'jdy.security.password-reset.cleanup-batch-size': 100, 'jdy.security.password-reset.cleanup-fixed-delay-ms': 3600000, 'jdy.security.password-reset.cleanup-initial-delay-ms': 3600000}
    private_write(PRIVATE / 'application.properties', '\n'.join(f'{k}={v}' for k, v in props.items()) + '\n')
def fingerprint(pid):
    return hashlib.sha256(subprocess.check_output(['ps', '-p', str(pid), '-o', 'lstart=', '-o', 'command=']).strip()).hexdigest()
def group_members(pgid):
    q = subprocess.run(['/usr/bin/pgrep', '-g', str(pgid)], text=True, capture_output=True)
    check(q.returncode in (0, 1), 'Cannot enumerate owned process group')
    return [int(x) for x in q.stdout.splitlines()]
def launch():
    r = load()
    check(not r['processes'], 'This run already launched')
    owned(r, 'pg'); owned(r, 'redis')
    configuration(r)
    env = {k: os.environ[k] for k in ('HOME', 'PATH')}
    env.update({'JAVA_HOME': str(JAVA.parent.parent), 'LANG': 'en_US.UTF-8', 'JDY_WEB_PORT': str(r['ports']['frontend']), 'JDY_API_BASE': 'http://127.0.0.1:' + str(r['ports']['backend'])})
    for role in ('backend', 'frontend'):
        check(not module.port_open(r['ports'][role]), 'Isolated application port occupied before launch')
        cmd = [str(JAVA), '-jar', str(next((SOURCE / 'backend/target').glob('*.jar'))), '--spring.config.location=file:' + str(PRIVATE / 'application.properties')] if role == 'backend' else ['npm', 'run', 'dev']
        log_path = PRIVATE / (role + '.log')
        with log_path.open('x') as log:
            log_path.chmod(0o600)
            proc = subprocess.Popen(cmd, cwd=SOURCE / role, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        r['processes'][role] = {'pid': proc.pid, 'pgid': proc.pid, 'cwd': str(SOURCE / role), 'createdAt': now(), 'start': subprocess.check_output(['ps', '-p', str(proc.pid), '-o', 'lstart='], text=True).strip()}
        save(r)
    for role, suffix in [('backend', '/actuator/health'), ('frontend', '/')]:
        deadline = time.monotonic() + 90
        while True:
            try:
                with urllib.request.urlopen('http://127.0.0.1:' + str(r['ports'][role]) + suffix, timeout=1) as q:
                    check(q.status == 200, 'Unexpected isolated health status')
                    break
            except Exception:
                if time.monotonic() > deadline: raise RuntimeError('Isolated application readiness failed: ' + role)
                time.sleep(.4)
        r['processes'][role]['fingerprint'] = fingerprint(r['processes'][role]['pid'])
        save(r)
    receipt('application-ready.json', {'runId': r['runId'], 'ports': r['ports'], 'processes': r['processes'], 'devOpenApi': False, 'configuration': 'Explicit newly generated replacement properties', 'readyAt': now()})
    print(json.dumps({'applicationReady': True, 'runId': r['runId']}), flush=True)
def identities():
    r = load()
    check(not (PRIVATE / 'users.json').exists(), 'Current-run identities already exist')
    users = {key: {'id': str(uuid.uuid4()), 'username': 'a196_' + r['runId'][:10] + '_' + key, 'password': 'Aa9!' + secrets.token_urlsafe(32), 'role': role} for key, role in [('admin', 'ADMIN'), ('warehouse', 'WAREHOUSE')]}
    private_write(PRIVATE / 'users.json', json.dumps(users))
    for key, user in users.items():
        salt = secrets.token_bytes(16)
        hashed = '{pbkdf2-sha256-v1}' + (salt + hashlib.pbkdf2_hmac('sha256', user['password'].encode(), salt, 600000, 32)).hex()
        grant = 'ADMIN' if user['role'] == 'ADMIN' else 'MEMBER'
        result = sql(r, f"""BEGIN;
          INSERT INTO public.sys_user(id,username,display_name,password_hash,enabled,default_account_set_id,created_by,updated_by)
          SELECT {lit(user['id'])}::uuid,{lit(user['username'])},{lit('A196 temporary '+key)},{lit(hashed)},TRUE,id,{lit(user['id'])}::uuid,{lit(user['id'])}::uuid FROM public.sys_account_set WHERE code='BLD-TEST' AND enabled;
          INSERT INTO public.sys_user_role(user_id,role_id) SELECT {lit(user['id'])}::uuid,id FROM public.sys_role WHERE code={lit(user['role'])} AND enabled;
          INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) SELECT {lit(user['id'])}::uuid,id,{lit(grant)},TRUE,TRUE FROM public.sys_account_set WHERE code='BLD-TEST' AND enabled;
          SELECT json_build_object('userCount',(SELECT count(*) FROM public.sys_user WHERE id={lit(user['id'])}::uuid),'roleCount',(SELECT count(*) FROM public.sys_user_role WHERE user_id={lit(user['id'])}::uuid),'grantCount',(SELECT count(*) FROM public.sys_user_account_set WHERE user_id={lit(user['id'])}::uuid)); COMMIT;""")
        proof = json.loads(result)
        check(all(proof[x] == 1 for x in ('userCount','roleCount','grantCount')), 'Incomplete owned '+key+' identity')
    private_write(PRIVATE / 'initial-credentials.txt', 'A196 independent manual test — temporary credentials only\nNo production accounts. Do not paste passwords into chat.\nAccount set: BLD-TEST\n\n' + '\n\n'.join('Role: '+u['role']+'\nUsername: '+u['username']+'\nInitial password: '+u['password'] for u in users.values()) + '\n\nChoose changed/reset passwords yourself in the ERP pages. The observer never reads them.\n')
    receipt('identities-created.json', {'runId':r['runId'],'users':{k:{'id':v['id'],'username':v['username'],'role':v['role']} for k,v in users.items()},'randomInitialPasswords':True,'createdInOwnedDatabaseOnly':True,'noAutomaticPasswordFormSubmission':True,'accountSet':'BLD-TEST','schema':'public','createdAt':now()})
    print(json.dumps({'identitiesCreated':['ADMIN','WAREHOUSE'],'manualPasswordSubmissionOnly':True}),flush=True)
def observe():
    r = load()
    phase = sys.argv[2]
    check(phase in {'baseline','changed','before-reset','reset','final'}, 'Unknown manual observation phase')
    user = json.loads((EVIDENCE / 'identities-created.json').read_text())['users']['warehouse']
    current = json.loads(sql(r, f"""SELECT json_build_object(
      'credentialDigest',md5(password_hash),
      'secureHashFormat',password_hash ~ '^[{{]pbkdf2-sha256-v1[}}][0-9a-f]{{96}}$',
      'generation',session_generation,'enabled',enabled,
      'activeTokenPresent',active_session_token IS NOT NULL,
      'scopeCount',(SELECT count(*) FROM public.sys_session_account_scope WHERE user_id=u.id),
      'roles',(SELECT json_agg(json_build_object('roleId',role_id) ORDER BY role_id) FROM public.sys_user_role WHERE user_id=u.id),
      'grants',(SELECT json_agg(json_build_object('accountSetId',account_set_id,'roleCode',role_code,'enabled',enabled,'default',is_default) ORDER BY account_set_id) FROM public.sys_user_account_set WHERE user_id=u.id)
      ) FROM public.sys_user u WHERE id={lit(user['id'])}::uuid AND username={lit(user['username'])};"""))
    check(current['secureHashFormat'] and current['enabled'], 'Manual user credential format or enabled invariant failed')
    baseline_path = PRIVATE / 'observed-baseline.json'
    prior_path = PRIVATE / 'observed-prior.json'
    proof = {'runId':r['runId'],'phase':phase,'secureHashFormat':True,'enabled':True,'generation':current['generation'],'observedAt':now(),'plaintextNewPasswordRead':False}
    if phase == 'baseline':
        check(not baseline_path.exists(), 'Manual baseline already exists')
        private_write(baseline_path,json.dumps(current))
    else:
        baseline = json.loads(baseline_path.read_text())
        check(current['roles']==baseline['roles'] and current['grants']==baseline['grants'],'Manual password action changed roles or grants')
        proof['rolesAndGrantsPreserved']=True
        prior = json.loads(prior_path.read_text())
        if phase in {'changed','reset'}:
            check(current['credentialDigest']!=prior['credentialDigest'],'Manual password hash did not change')
            check(current['generation']==prior['generation']+1,'Manual password action must advance exactly one generation')
            check(not current['activeTokenPresent'] and current['scopeCount']==0,'Manual password action must clear active token and account scope')
            proof.update(hashChanged=True,generationAdvancedExactlyOne=True,activeTokenCleared=True,accountScopesCleared=True)
    private_write(prior_path,json.dumps(current))
    receipt('manual-state-'+phase+'.json',proof)
    print(json.dumps(proof),flush=True)
def preflight():
    r = load()
    for role in ('pg', 'redis'):
        live = owned(r, role)
        check(live['state']['Running'], 'Owned container no longer running')
    for role, proc in r['processes'].items():
        check(fingerprint(proc['pid']) == proc['fingerprint'], 'Owned application process changed')
        listeners = subprocess.check_output(['/usr/sbin/lsof', '-nP', f"-iTCP:{r['ports'][role]}", '-sTCP:LISTEN', '-t'], text=True).splitlines()
        check(bool(listeners), 'Owned application listener missing')
        for pid in listeners:
            check(int(subprocess.check_output(['ps', '-p', pid, '-o', 'pgid='])) == proc['pgid'], 'Listener belongs to a different process group')
    print(json.dumps({'preflight': True, 'runId': r['runId']}), flush=True)
def cleanup():
    r = load()
    check(D.identity() == r['docker'], 'Cannot clean up on changed daemon')
    before_path = EVIDENCE / 'preservation-before.json'
    if not before_path.exists(): receipt('preservation-before.json', {'runId': r['runId'], 'dockerObjects': r['before'], 'formal': r['formalBefore']})
    actions = []
    for role, proc in r['processes'].items():
        pid = proc['pid']
        try: os.kill(pid, 0)
        except ProcessLookupError:
            check(not module.port_open(r['ports'][role]) and not group_members(pid), 'Leader absent but group or listener remains; retained for ownership inspection')
            continue
        start = subprocess.check_output(['ps', '-p', str(pid), '-o', 'lstart='], text=True).strip()
        check(start == proc['start'] and int(subprocess.check_output(['ps', '-p', str(pid), '-o', 'pgid='])) == proc['pgid'] == pid and pid != os.getpgrp(), 'Process cleanup ownership mismatch')
        cwd = subprocess.check_output(['/usr/sbin/lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn'], text=True)
        check('n' + proc['cwd'] in cwd.splitlines(), 'Owned process working directory changed')
        if proc.get('fingerprint'): check(fingerprint(pid) == proc['fingerprint'], 'Owned process fingerprint changed')
        q = subprocess.run(['/usr/sbin/lsof', '-nP', f"-iTCP:{r['ports'][role]}", '-sTCP:LISTEN', '-t'], text=True, capture_output=True)
        check(q.returncode in (0, 1), 'Listener cleanup inspection failed')
        for listener in q.stdout.splitlines(): check(int(subprocess.check_output(['ps', '-p', listener, '-o', 'pgid='])) == pid, 'Application listener no longer owned')
        members = group_members(pid)
        check(pid in members, 'Owned group leader missing')
        for member in members:
            child = subprocess.run(['/usr/sbin/lsof', '-a', '-p', str(member), '-d', 'cwd', '-Fn'], capture_output=True, text=True)
            if child.returncode != 0 and member not in group_members(pid): continue
            check(child.returncode == 0 and 'n' + proc['cwd'] in child.stdout.splitlines(), 'Owned group member working directory mismatch')
        os.killpg(pid, signal.SIGTERM)
        deadline = time.monotonic() + 10
        while (module.port_open(r['ports'][role]) or group_members(pid)) and time.monotonic() < deadline: time.sleep(.1)
        check(not module.port_open(r['ports'][role]) and not group_members(pid), 'Owned application group did not stop; resources retained')
        actions.append({'kind': 'process-group', 'role': role, 'pgid': pid, 'stopped': True})
    preexisting_ids = {x['id'] for x in r['before']['containers']}
    for role, item in r['containers'].items():
        owned(r, role)
        check(item['id'] not in preexisting_ids, 'Refuse deleting preexisting container')
        D.command(['stop', '--time', '5', item['id']])
        D.command(['rm', item['id']])
        actions.append({'kind': 'container', 'id': item['id'], 'removed': True})
    for role, item in r['volumes'].items():
        live = D.inspect('volume', item['name'])
        check(live == item and item['name'] not in {x['name'] for x in r['before']['volumes']}, 'Volume ownership mismatch')
        check(live['labels'].get('codex.task') == 'A210-A196' and live['labels'].get('codex.runId') == r['runId'], 'Volume ownership labels mismatch')
        for cid in D.objects('container'):
            check(not any(x.get('Name') == item['name'] for x in D.inspect('container', cid)['mounts']), 'Owned volume now used by another container')
        D.command(['volume', 'rm', item['name']])
        actions.append({'kind': 'volume', 'name': item['name'], 'removed': True})
    if 'network' in r:
        live = D.inspect('network', r['network']['id'])
        check(live['name'] == r['network']['name'] and live['labels'].get('codex.runId') == r['runId'] and live['labels'].get('codex.task') == 'A210-A196' and not live['containers'], 'Network ownership mismatch or foreign members')
        D.command(['network', 'rm', r['network']['id']])
        actions.append({'kind': 'network', 'id': r['network']['id'], 'removed': True})
    current_containers = [D.inspect('container', x) for x in D.objects('container')]
    current_volumes = [D.inspect('volume', x) for x in D.objects('volume')]
    current_networks = [D.inspect('network', x) for x in D.objects('network')]
    check({x['id'] for x in current_containers} == preexisting_ids, 'Container roster changed independently; investigate')
    for prior in r['before']['containers']:
        live = next(x for x in current_containers if x['id'] == prior['id'])
        for key in ('name', 'mounts', 'ports', 'imageId', 'networkMode'): check(prior[key] == live[key], 'Preexisting container changed: ' + key)
        for key in ('Running', 'StartedAt'): check(prior['state'][key] == live['state'][key], 'Preexisting container state changed: ' + key)
    check(sorted(current_volumes, key=lambda x:x['name']) == sorted(r['before']['volumes'], key=lambda x:x['name']), 'Preexisting volumes changed')
    check({x['id'] for x in current_networks} == {x['id'] for x in r['before']['networks']}, 'Preexisting network roster changed')
    check(formal_snapshot() == r['formalBefore'], 'Formal sources/HEAD/index changed')
    check(all(not module.port_open(x) for x in r['ports'].values()), 'Owned port still open after cleanup')
    result = {'runId': r['runId'], 'ok': True, 'actions': actions, 'preexistingContainersPreserved': len(current_containers), 'preexistingVolumesPreserved': len(current_volumes), 'preexistingNetworksPreserved': len(current_networks), 'formalSourceHeadIndexPreserved': True, 'ownedPortsClosed': r['ports'], 'credentialsAndRuntimeLogsRemoved': True, 'completedAt': now()}
    receipt('preservation-after.json', {'runId': r['runId'], 'dockerObjects': {'containers': current_containers, 'volumes': current_volumes, 'networks': current_networks}, 'formal': formal_snapshot()})
    r['cleanedAt'] = now(); save(r)
    private_files = list(PRIVATE.iterdir())
    check(all(path.is_file() and not path.is_symlink() for path in private_files), 'Unexpected private cleanup target')
    for path in sorted(private_files, key=lambda x: x == STATE):
        path.unlink()
    PRIVATE.rmdir()
    receipt('cleanup.json', result)
    print(json.dumps({'cleanup': True, 'runId': r['runId'], 'preexistingContainersPreserved': len(current_containers), 'preexistingVolumesPreserved': len(current_volumes)}), flush=True)
if __name__ == '__main__':
    try:
        {'setup': setup, 'launch': launch, 'identities': identities, 'observe':observe, 'preflight': preflight, 'cleanup': cleanup}[sys.argv[1]]()
    except Exception as error:
        # Even HTTPError repr can contain payload or private URL; expose only class and a safe internal message.
        message = str(error) if type(error) is RuntimeError else type(error).__name__
        print(json.dumps({'action': sys.argv[1], 'ok': False, 'error': message}), flush=True)
        sys.exit(1)

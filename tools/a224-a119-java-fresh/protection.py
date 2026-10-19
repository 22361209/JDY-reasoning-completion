"""Fixed read-only original-worktree and resource inventory protection."""
import hashlib,json,os,pathlib,stat,subprocess,time
ROOT=pathlib.Path(__file__).resolve().parent
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-fresh-20261019-1221')
RUN='1e70b110ef0647d08584a0a24a46facd'
OWNED=pathlib.Path('/private/tmp/a119-fresh.'+RUN)
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
DOCKER_SHA='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON='1bce7378-0b88-44f3-b830-75868814963a'
SOURCE=pathlib.Path('/Users/linzhenyue/Projects/JDY 推理补完')
MANIFEST=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-document-adapter-corrections-20261018-1333/SOURCE-MANIFEST.json')
MANIFEST_SHA='d8a861c56f3a38755ed11ce8bc6d49d0f98735d5d45d18ff7c44c2d6ff492991'
ENV={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','DOCKER_HOST':SOCKET,'LC_ALL':'C'}
def require(value,code):
    if not value:raise RuntimeError(code)
def sha(p):
    before=p.lstat();require(stat.S_ISREG(before.st_mode) and not p.is_symlink(),'REGULAR_FILE_REQUIRED')
    fields=['st_dev','st_ino','st_mode','st_uid','st_nlink','st_size','st_mtime_ns','st_ctime_ns']
    same=lambda current:all(getattr(current,k)==getattr(before,k) for k in fields)
    h=hashlib.sha256()
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
        require(same(os.fstat(f.fileno())),'FILE_OPEN_DRIFT')
        for b in iter(lambda:f.read(1048576),b''):h.update(b)
        require(same(os.fstat(f.fileno())),'FILE_READ_DRIFT')
    after=p.lstat()
    require(all(getattr(before,k)==getattr(after,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns']),'FILE_DRIFT')
    return h.hexdigest()
def pin(p):return {'path':str(p),'realpath':str(p.resolve()),'sha256':sha(p),'bytes':p.stat().st_size}
def read(p):return json.loads(p.read_text())
def write(p,value):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)
def command(args,cwd=ROOT):
    p=subprocess.run(args,cwd=cwd,env=ENV,capture_output=True,text=True,timeout=20)
    require(len(p.stdout)<2*1024*1024 and len(p.stderr)<65536,'COMMAND_OUTPUT_LIMIT')
    return p
def checked(args,cwd=ROOT):
    p=command(args,cwd);require(p.returncode==0,'READONLY_COMMAND_FAILED');return p.stdout.strip()
def inventory():
    require(sha(pathlib.Path(DOCKER))==DOCKER_SHA,'DOCKER_PIN_DRIFT')
    prefix=[DOCKER,'--host',SOCKET]
    require(checked(prefix+['info','--format','{{.ID}}'])==DAEMON,'DAEMON_DRIFT')
    result={key:sorted(checked(prefix+args).splitlines()) for key,args in [
        ('containers',['ps','-a','--no-trunc','--format','{{.ID}} {{.Names}} {{.State}}']),
        ('volumes',['volume','ls','-q']),
        ('networks',['network','ls','--no-trunc','--format','{{.ID}} {{.Name}}'])]}
    require(checked(prefix+['info','--format','{{.ID}}'])==DAEMON,'DAEMON_DRIFT')
    return result
def original():
    require(sha(MANIFEST)==MANIFEST_SHA,'ORIGINAL_MANIFEST_DRIFT')
    d=read(MANIFEST);require(d['source']==str(SOURCE),'ORIGINAL_PATH_DRIFT')
    require(checked(['/usr/bin/git','rev-parse','HEAD'],SOURCE)==d['sourceHead'],'ORIGINAL_HEAD_DRIFT')
    status=command(['/usr/bin/git','status','--short'],SOURCE)
    require(status.returncode==0 and status.stdout==d['originalStatus'],'ORIGINAL_STATUS_DRIFT')
    require(len(d['worktreeFiles'])==6343,'ORIGINAL_FILE_COUNT')
    for row in d['worktreeFiles']:
        p=SOURCE/row['relative'];require(p.is_relative_to(SOURCE) and '..' not in p.parts,'ORIGINAL_PATH_REFUSED')
        require(sha(p)==row['sha256'] and p.stat().st_size==row['bytes'],'ORIGINAL_FILE_DRIFT')
    return {'sourceFilesVerified':6343,'originalHeadPreserved':True,'originalStatusPreserved':True,'originalWritten':False}
def ports():
    result=[]
    for port in [54273,63273]:
        p=command(['/usr/sbin/lsof','-nP','-iTCP:'+str(port),'-sTCP:LISTEN','-Fp'])
        require(p.returncode in [0,1],'PORT_PROBE_UNKNOWN')
        result.append({'port':port,'closed':p.returncode==1 and not p.stdout.strip()})
    return result
def verify_freeze():
    d=read(OUT/'SOURCE-FREEZE.json');require(d['runId']==RUN and d['packageRoot']==str(ROOT),'FREEZE_BINDING')
    for row in d['files']:
        p=pathlib.Path(row['path']);require(p.is_relative_to(ROOT) and str(p.resolve())==row['realpath']==str(p),'FREEZE_PATH_REFUSED')
        require(sha(p)==row['sha256'] and p.stat().st_size==row['bytes'],'FROZEN_SOURCE_DRIFT')
    return len(d['files'])
def preflight():
    start=time.monotonic();before=inventory();baseline=read(ROOT/'inputs/BASELINE.json')
    require(before==baseline['inventory'],'OLD_INVENTORY_DRIFT')
    protection=original();port_state=ports();require(all(x['closed'] for x in port_state),'FRESH_PORT_OCCUPIED')
    require(not os.path.lexists(OWNED) and not os.path.lexists(str(OWNED)+'-approval'),'FRESH_PRIVATE_PATH_EXISTS')
    ext=read(ROOT/'inputs/EXTERNAL.json')
    for key in ['postgres:16','redis:7']:
        image=ext['images'][key];require(checked([DOCKER,'--host',SOCKET,'image','inspect','--format','{{.Id}}',image])==image,'IMAGE_PIN_DRIFT')
    require(inventory()==before,'PREFLIGHT_INVENTORY_CHANGED')
    result={'status':'READY','runId':RUN,**protection,'oldResourcesPreserved':True,'oldUnknownCleared':False,
            'inventory':before,'counts':baseline['counts'],'ports':port_state,'elapsedSeconds':time.monotonic()-start,
            'privateContentsRead':False,'databaseContentsRead':False,'businessAccepted':False,'actualRuns':0}
    write(OUT/'evidence/READONLY-PREFLIGHT.json',result)
    print(json.dumps({k:result[k] for k in ['status','runId','sourceFilesVerified','counts','elapsedSeconds']}))
def postflight():
    start=time.monotonic();outer=read(OUT/'evidence/JAVA-OUTER-EXECUTION.json')
    require(outer['runId']==RUN and outer['childClosed'] is True,'OUTER_CHILD_NOT_CLOSED')
    count=verify_freeze();protection=original();current=inventory();baseline=read(ROOT/'inputs/BASELINE.json')['inventory']
    additions={k:sorted(set(current[k])-set(baseline[k])) for k in baseline}
    require(all(set(baseline[k]).issubset(current[k]) for k in baseline),'OLD_RESOURCE_MISSING_OR_STATE_CHANGED')
    expected_names={'a119-'+RUN+'-pg','a119-'+RUN+'-redis'}
    require(len(additions['containers'])<=2 and all(len(x.split())==3 and x.split()[1] in expected_names for x in additions['containers']),'UNEXPECTED_CONTAINER_ADDITION')
    require(set(additions['volumes']).issubset(expected_names),'UNEXPECTED_VOLUME_ADDITION')
    require(len(additions['networks'])<=1 and all(x.split()[1]=='a119-'+RUN+'-net' for x in additions['networks']),'UNEXPECTED_NETWORK_ADDITION')
    private=[]
    for name in ['private.env','postgres.private.env','database.password']:
        p=OWNED/name
        if os.path.lexists(p):
            s=p.lstat();private.append({'name':name,'exists':True,'regular':stat.S_ISREG(s.st_mode),'symlink':stat.S_ISLNK(s.st_mode),'uid':s.st_uid,'mode':stat.S_IMODE(s.st_mode),'bytes':s.st_size})
        else:private.append({'name':name,'exists':False})
    port_state=ports();cleaned=all(not v for v in additions.values()) and all(x['closed'] for x in port_state) and all(not x['exists'] for x in private)
    result={'runId':RUN,**protection,'childClosed':True,'childExitCode':outer['childExitCode'],'frozenFilesVerified':count,
            'oldResourcesPreserved':True,'oldUnknownCleared':False,'inventory':current,'counts':{k:len(v) for k,v in current.items()},
            'remainingNewResources':additions,'privateFileMetadata':private,'ports':port_state,'newResourcesAndCredentialFilesRemoved':cleaned,
            'privateContentsRead':False,'databaseContentsRead':False,'cleanupAttempted':False,'wholeOrdinalAccepted':False,
            'outer':pin(OUT/'evidence/JAVA-OUTER-EXECUTION.json'),'elapsedSeconds':time.monotonic()-start}
    write(OUT/'evidence/INDEPENDENT-POSTFLIGHT.json',result)
    print(json.dumps({k:result[k] for k in ['runId','childExitCode','oldResourcesPreserved','newResourcesAndCredentialFilesRemoved','counts']}))
if __name__=='__main__':
    require(os.sys.argv[1:] in [['preflight'],['postflight']],'FIXED_OPERATION_REQUIRED')
    globals()[os.sys.argv[1]]()

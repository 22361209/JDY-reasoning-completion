"""One fixed 24-file A136 tail projection; no runtime/DB/API access."""
from pathlib import Path
import hashlib,json,os,re,stat,sys,time

RUN='54966481773b45bcd7e1143a4239a0b1'
T=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
P=T/'next-a136/integration-v6/stage/scripts'
W=T/'next-a136-execution-r5'
E=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-r4-20261019-2325/evidence')
ROOT=Path('/private/tmp/a224-a136-'+RUN)
J=ROOT/'journal'
NAMES=[str(n).zfill(8)+'.json' for n in range(248,272)]
SOURCES=[P/n for n in ('a136-action-ledger.mjs','a136-auth-boundary.mjs','a136-manual-provider.mjs','a136-native-adapter.mjs','a136-current-batch.mjs','a136-full-cas.mjs','local-runtime.mjs','assembled-entry.mjs')]+[W/'bootstrap.mjs']
PUBLIC=[E/n for n in ('A136-RESULT.json','A136-OUTER-RESULT.json','POSTFLIGHT.json')]
META=E/'BACKUP-DIAGNOSTIC-TAIL-METADATA-ONLY.json'
SCOPE=E/'BACKUP-DIAGNOSTIC-SCOPE.json'
REVIEW=E/'BACKUP-DIAGNOSTIC-REVIEW.json'
CLAIM=E/'BACKUP-DIAGNOSTIC-CLAIM.json'
RESULT=E/'BACKUP-DIAGNOSTIC-RESULT.json'
CODE='A136_BACKUP_TAIL_PROJECTION_REFUSED'
STOP_EPOCH=1792426833
KEYS={'path','device','inode','bytes','mode','uid','links','mtimeNs','ctimeNs'}
NODES=('BACKUP_CREATE','OWNED_RESTORE','MISSING_RESTORE')

def need(v):
    if not v:raise ValueError(CODE)

def parse(raw):
    def unique(items):
        out={}
        for k,v in items:need(k not in out);out[k]=v
        return out
    return json.loads(raw,object_pairs_hook=unique,parse_constant=lambda _:need(False))

def signature(s):return (s.st_dev,s.st_ino,s.st_size,s.st_mode,s.st_uid,s.st_nlink,s.st_mtime_ns,s.st_ctime_ns)
def metadata(p,s):return dict(path=str(p),device=s.st_dev,inode=s.st_ino,bytes=s.st_size,mode=stat.S_IMODE(s.st_mode),uid=s.st_uid,links=s.st_nlink,mtimeNs=s.st_mtime_ns,ctimeNs=s.st_ctime_ns)

def public(p):
    need(p.resolve()==p);s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and not s.st_mode&0o022 and 0<s.st_size<=2*1024*1024)
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        need(signature(s)==signature(os.fstat(fd)))
        with os.fdopen(os.dup(fd),'rb') as f:raw=f.read(s.st_size+1)
        need(len(raw)==s.st_size and signature(s)==signature(os.fstat(fd))==signature(p.lstat()));return raw
    finally:os.close(fd)

def pin(p,raw=None):
    if raw is None:raw=public(p)
    return {'path':str(p),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)}

def put(p,value):
    raw=(json.dumps(value,ensure_ascii=True,indent=2)+'\n').encode();need(len(raw)<=16384 and p.parent.resolve()==p.parent)
    s=p.parent.lstat();need(stat.S_ISDIR(s.st_mode) and stat.S_IMODE(s.st_mode)==0o700 and s.st_uid==os.getuid())
    d=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        need(signature(s)==signature(os.fstat(d)))
        fd=os.open(p.name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=d)
        try:
            with os.fdopen(os.dup(fd),'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
        finally:os.close(fd)
        os.fsync(d);a=p.parent.lstat();need((s.st_dev,s.st_ino,s.st_mode,s.st_uid)==(a.st_dev,a.st_ino,a.st_mode,a.st_uid) and p.parent.resolve()==p.parent)
    finally:os.close(d)

def node(value):
    if value=='/api/system/account-sets/current/backups':return 'BACKUP_CREATE'
    missing='/api/system/account-sets/current/backups/A136_CURRENT_'+RUN+'_MISSING/restore'
    if value==missing:return 'MISSING_RESTORE'
    if re.fullmatch(r'/api/system/account-sets/current/backups/[^/?#]+/restore',value):return 'OWNED_RESTORE'
    return None

def project(records):
    pending={};complete={};unknown=0;postimages=0;sql_unknown=0;sql_result_unknown=0;exact_close=0;helper_close=0;removed=0
    for value in records:
        need(type(value) is dict)
        if 'runId' in value:need(value['runId']==RUN)
        kind=value.get('kind')
        # begin() spreads meta.kind last: PENDING BUSINESS overrides emit's label.
        if kind=='BUSINESS' and value.get('state')=='PENDING':
            need(value.get('phaseId') in ('actor-write','restart-read') and value.get('actorKey') in ('OWNER','ADMIN','WAREHOUSE','FINANCE','TENANT_ADMIN','TENANT_USER'))
            identity=value.get('id');path=value.get('path');need(type(identity) is str and re.fullmatch(r'a136-action-[0-9]+',identity) and identity not in pending and type(path) is str and len(path)<=256 and not re.search(r'[\r\n]',path))
            n=node(path)
            if n:need(value.get('phaseId')=='restart-read' and value.get('actorKey')=='TENANT_ADMIN' and value.get('method')=='POST')
            pending[identity]=n
        elif kind=='A136_ACTION_LEDGER' and value.get('state')=='COMPLETED':
            identity=value.get('id');proof=value.get('proof');need(type(identity) is str and re.fullmatch(r'a136-action-[0-9]+',identity) and identity not in complete and type(proof) is dict)
            complete[identity]=proof
        elif kind=='A136_ACTION_LEDGER' and value.get('state')=='UNKNOWN':unknown+=1
        elif kind=='A136-owned-restore-postimage':need(value.get('owner')=='A136' and value.get('runId')==RUN);postimages+=1
        elif kind=='A136-SQL-UNKNOWN':need(value.get('owner')=='A136' and value.get('runId')==RUN);sql_unknown+=1
        elif kind=='A136-SQL-RESULT-UNKNOWN':need(value.get('owner')=='A136' and value.get('runId')==RUN);sql_result_unknown+=1
        elif kind=='A136-exact-close' and value.get('phase')=='restart-read':
            terminal=value.get('terminal');exact_close+=type(terminal) is dict and type(terminal.get('finishedAt')) is str and bool(terminal['finishedAt'])
        elif kind=='helpercontainercloseReceipt':helper_close+=value.get('closed') is True
        elif kind=='backend-removed':removed+=1
    out=[]
    for n in NODES:
        ids=[i for i,v in pending.items() if v==n];proofs=[];expected=404 if n=='MISSING_RESTORE' else 200
        for i in ids:
            if i in complete:
                proof=complete[i];status=proof.get('status');need(type(status) is int and 100<=status<=599 and type(proof.get('bodyFinished')) is bool);proofs.append((status,proof['bodyFinished']))
        out.append({'node':n,'intentCountInReadSet':len(ids),'intentKnownInReadSet':bool(ids),'method':'POST' if ids else None,'matchedCompletionCountInReadSet':len(proofs),'completionKnownInReadSet':bool(proofs),'status':proofs[0][0] if len(proofs)==1 else None,'bodyFinished':proofs[0][1] if len(proofs)==1 else None,'expectedStatus':expected,'matchesExpected':proofs[0]==(expected,True) if len(proofs)==1 else None})
    checks=[('BACKUP_CREATE',out[0]['matchesExpected'] is True),('OWNED_RESTORE',out[1]['matchesExpected'] is True),('RESTORE_POSTIMAGE',postimages>0),('MISSING_RESTORE',out[2]['matchesExpected'] is True)]
    return {'nodes':out,'restorePostimageReceiptsInReadSet':postimages,'restorePostimageProvenInReadSet':postimages>0,'sqlUnknownEventsInReadSet':sql_unknown,'sqlResultUnknownEventsInReadSet':sql_result_unknown,'unknownActionEventsInReadSet':unknown,'unmatchedCompletionEventsInReadSet':sum(i not in pending for i in complete),'restartReadExactBackendCloseEventsInReadSet':exact_close,'helperContainerCloseReceiptsInReadSet':helper_close,'backendRemovedEventsInReadSet':removed,'earliestNodeWithoutDirectProofInReadSet':next((n for n,known in checks if not known),None),'absenceIsReadSetOnly':True,'globalKindAbsenceProven':False,'dynamicOwnershipValuesReproved':False,'fullFirstCauseProven':False}

def main():
    os.umask(0o077);need(time.time()<=STOP_EPOCH and sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--project'])
    sr=public(SCOPE);rr=public(REVIEW);scope=parse(sr);review=parse(rr);sp=pin(SCOPE,sr);rp=pin(REVIEW,rr);self_pin=pin(Path(__file__).resolve())
    need(scope['task']=='A136_BACKUP_TAIL_DIAGNOSTIC' and scope['runId']==RUN and scope['approved'] is True and scope['maximumRuns']==1 and scope['maximumFiles']==24 and scope['maximumLogicalBytes']==5590 and scope['maximumPhysicalBytes']==5614 and scope['sourcePin']==self_pin)
    need(review['accepted'] is True and review['projectionApproved'] is True and review['scopePin']==sp and review['sourcePin']==self_pin and all(type(review[k]) is int and review[k]==0 for k in ('openP1','openP2')))
    need(scope['sourcePins']==[pin(p) for p in SOURCES] and scope['publicPins']==[pin(p) for p in PUBLIC] and scope['metadataPin']==pin(META))
    meta=parse(public(META));need(meta['runId']==RUN and meta['directory']==str(J) and meta['directoryEntries']==272 and meta['totalSelectedBytes']==5590 and meta['fileContentsRead'] is False)
    files=scope['files'];dirs=scope['directoryMetadata'];need(files==meta['files'] and len(files)==24 and len(dirs)==2)
    for name,row in zip(NAMES,files):need(type(row) is dict and set(row)==KEYS and row['path']==str(J/name) and type(row['bytes']) is int and 0<row['bytes']<=562)
    need(sum(r['bytes'] for r in files)==5590)
    for path,row in zip((ROOT,J),dirs):need(type(row) is dict and set(row)==KEYS and row['path']==str(path))
    finite,outer,post=[parse(public(p)) for p in PUBLIC];need(all(x['runId']==RUN for x in (finite,outer,post)) and finite['caseCount']==7 and finite['clauseCount']==6 and finite['businessCompletions']==64 and outer['lifecycle']['closed'] is True and outer['resultPin']==pin(PUBLIC[0]))
    handles=[];fds=[];records=[];deadline=time.monotonic()+5
    try:
        for i,(path,row) in enumerate(zip((ROOT,J),dirs)):
            need(path.resolve()==path);s=path.lstat();need(stat.S_ISDIR(s.st_mode) and stat.S_IMODE(s.st_mode)==0o700 and s.st_uid==os.getuid() and metadata(path,s)==row)
            fd=os.open(path if i==0 else path.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,**({} if i==0 else {'dir_fd':handles[0]}));handles.append(fd);need(metadata(path,os.fstat(fd))==row)
        for name,row in zip(NAMES,files):
            need(time.monotonic()<=deadline);path=J/name;s=os.stat(name,dir_fd=handles[-1],follow_symlinks=False);need(stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==os.getuid() and s.st_nlink==1 and metadata(path,s)==row)
            fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=handles[-1]);fds.append(fd);need(metadata(path,os.fstat(fd))==row)
        need(time.time()<=STOP_EPOCH and not os.path.lexists(RESULT) and pin(SCOPE)==sp and pin(REVIEW)==rp)
        put(CLAIM,{'task':'A136_BACKUP_TAIL_DIAGNOSTIC','runId':RUN,'status':'CONSUMED_ONCE_NO_RETRY','scopePin':sp,'reviewPin':rp,'sourcePin':self_pin,'maximumFiles':24,'logicalBytes':5590})
        for name,row,fd in zip(NAMES,files,fds):
            need(time.monotonic()<=deadline and time.time()<=STOP_EPOCH)
            with os.fdopen(os.dup(fd),'rb',buffering=0) as f:raw=f.read(row['bytes']+1)
            need(len(raw)==row['bytes'] and metadata(J/name,os.fstat(fd))==row and metadata(J/name,os.stat(name,dir_fd=handles[-1],follow_symlinks=False))==row);records.append(parse(raw))
        value=project(records)
        for name,row,fd in zip(NAMES,files,fds):need(metadata(J/name,os.fstat(fd))==row and metadata(J/name,os.stat(name,dir_fd=handles[-1],follow_symlinks=False))==row)
        for path,row,fd in zip((ROOT,J),dirs,handles):need(path.resolve()==path and metadata(path,path.lstat())==metadata(path,os.fstat(fd))==row)
    finally:
        failed=False
        for fd in reversed(fds+handles):
            try:os.close(fd)
            except BaseException:failed=True
        need(not failed)
    need(time.time()<=STOP_EPOCH and pin(SCOPE)==sp and pin(REVIEW)==rp and pin(Path(__file__).resolve())==self_pin and scope['sourcePins']==[pin(p) for p in SOURCES] and scope['publicPins']==[pin(p) for p in PUBLIC] and scope['metadataPin']==pin(META))
    result={'task':'A136_BACKUP_TAIL_DIAGNOSTIC','runId':RUN,'status':'PROJECTED_FIXED_TAIL_ONLY','scopePin':sp,'sourcePin':self_pin,'projection':value,'filesRead':24,'logicalBytesRead':5590,'inputMetadataStable':True,'directoryMetadataStable':True,'rootCauseProven':False,'wholeOrdinalAccepted':False,'restoreApproved':False,'cleanupApproved':False,'reuseApproved':False,'historicalUnknownCleared':False,'privateValuesOrHashesExported':False,'operations':{'native':0,'database':0,'browser':0,'http':0,'businessRuns':0,'credentialFiles':0}}
    put(RESULT,result);print(json.dumps({'task':result['task'],'status':result['status'],'filesRead':24,'rootCauseProven':False}))

if __name__=='__main__':
    try:main()
    except BaseException:print(json.dumps({'task':'A136_BACKUP_TAIL_DIAGNOSTIC','status':'REFUSED_RETAIN','code':CODE,'historicalUnknownCleared':False}));raise SystemExit(1)

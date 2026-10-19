"""One fixed 24-file A136 tail projection; no runtime/DB/API access."""
from pathlib import Path
import hashlib,json,os,re,stat,sys,time

RUN='e13df28a80efd212b98820efa9c0395b'
T=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
P=T/'next-a136/integration-v7/stage/scripts'
W=T/'next-a136-execution-r7'
E=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a136-cleanup-r6-20261020-0058/evidence')
PRIOR=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-r5-20261020-0003/evidence')
ROOT=Path('/private/tmp/a224-a136-'+RUN)
J=ROOT/'journal'
NAMES=[str(n).zfill(8)+'.json' for n in range(254,278)]
SOURCES=[P/n for n in ('a136-action-ledger.mjs','a136-auth-boundary.mjs','a136-manual-provider.mjs','a136-native-adapter.mjs','a136-current-batch.mjs','a136-full-cas.mjs','local-runtime.mjs','assembled-entry.mjs')]+[W/'bootstrap.mjs']
PUBLIC=[PRIOR/n for n in ('A136-RESULT.json','A136-OUTER-RESULT.json','POSTFLIGHT.json')]+[E.parent/'TASK.json',E/'RESUME-READONLY-BASELINE.json']
META=E/'R5-TAIL-METADATA-ONLY.json'
SCOPE=E/'TAIL-DIAGNOSTIC-SCOPE.json'
REVIEW=E/'TAIL-DIAGNOSTIC-REVIEW.json'
CLAIM=E/'TAIL-DIAGNOSTIC-CLAIM.json'
RESULT=E/'TAIL-DIAGNOSTIC-RESULT.json'
CODE='A136_CLEANUP_TAIL_R6_REFUSED'
KEYS={'path','device','inode','bytes','mode','uid','links','mtimeNs','ctimeNs'}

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

def project(records):
    labels={'A136-owned-restore-postimage':'RESTORE_POSTIMAGE','A136-final-auth-audit-proof':'FINAL_AUTH_AUDIT_PROOF','A136-SQL-UNKNOWN':'SQL_UNKNOWN','A136-SQL-RESULT-UNKNOWN':'SQL_RESULT_UNKNOWN','A136-exact-close':'EXACT_BACKEND_CLOSE','fixture-cleanup-complete':'FIXTURE_CLEANUP_COMPLETE','ASSEMBLY_RETAINED':'ASSEMBLY_RETAINED','helpercontainercloseReceipt':'BACKEND_CLOSE_RECEIPT','backend-removed':'BACKEND_REMOVED'}
    counts={name:0 for name in labels.values()};events=[];restart=[];sql=[];complete=[];unknown=0;ledger_completed=0;ledger_pending=0;ledger_unknown=0
    for index,value in enumerate(records):
        need(type(value) is dict)
        if 'runId' in value:need(value['runId']==RUN)
        kind=value.get('kind');label=labels.get(kind) if type(kind) is str else None
        if label is not None:
            counts[label]+=1;events.append({'ordinalWithinReadSet':index+1,'stage':label})
            if kind in ('A136-owned-restore-postimage','A136-final-auth-audit-proof','A136-SQL-UNKNOWN','A136-SQL-RESULT-UNKNOWN','A136-exact-close','fixture-cleanup-complete'):need(value.get('owner')=='A136' and value.get('runId')==RUN)
            if kind=='A136-exact-close' and value.get('phase')=='restart-read':
                terminal=value.get('terminal');need(type(terminal) is dict);restart.append((index,type(terminal.get('finishedAt')) is str and bool(terminal['finishedAt'])))
            if kind in ('A136-SQL-UNKNOWN','A136-SQL-RESULT-UNKNOWN'):sql.append(index)
            if kind=='fixture-cleanup-complete':complete.append(all(value.get(k) is True for k in ('fullRowCas','backupMetadataAndContentCas','perIdZero')))
        elif kind=='A136_ACTION_LEDGER':
            ledger_completed+=value.get('state')=='COMPLETED';ledger_unknown+=value.get('state')=='UNKNOWN'
        elif kind in ('BUSINESS','LOGIN','FORM','LOGOUT','BOOTSTRAP') and value.get('state')=='PENDING':ledger_pending+=1
        else:unknown+=1
    return {'sourceBoundStageCountsInReadSet':counts,'stageOrderWithinReadSet':events,'restartReadExactCloseKnownInReadSet':any(proof for _,proof in restart),'sqlUnknownAfterRestartCloseKnownInReadSet':any(proof and q>i for i,proof in restart for q in sql),'cleanupCompleteMarkerKnownInReadSet':bool(complete),'cleanupCompleteAllThreeFlagsTrueInReadSet':bool(complete) and all(complete),'ledgerCompletedEventsInReadSet':ledger_completed,'ledgerPendingEventsInReadSet':ledger_pending,'ledgerUnknownEventsInReadSet':ledger_unknown,'unclassifiedRecordsInReadSet':unknown,'baselineAndCommitEvidence':{'originalBackupDigest':'UNKNOWN_NO_SOURCE_EMITTER','originalOwnedRowAndAuthBeforeImages':'UNKNOWN_NO_SOURCE_EMITTER','backupDropCommit':'NO_SEPARATE_SOURCE_COMMIT_RECEIPT','ownedRowDeleteCommit':'NO_SEPARATE_SOURCE_COMMIT_RECEIPT','displayRestoreCommit':'NO_SEPARATE_SOURCE_COMMIT_RECEIPT'},'sixAssertionClassesResolved':False,'globalKindAbsenceProven':False,'absenceIsReadSetOnly':True,'sourceFirstFailureClass':'FIXTURE_CLEANUP','specificFailedAssertion':'UNKNOWN','rootCauseProven':False}

def main():
    os.umask(0o077);need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--project'])
    sr=public(SCOPE);rr=public(REVIEW);scope=parse(sr);review=parse(rr);sp=pin(SCOPE,sr);rp=pin(REVIEW,rr);self_pin=pin(Path(__file__).resolve())
    need(scope['task']=='A136_CLEANUP_TAIL_R6' and scope['runId']==RUN and scope['approved'] is True and scope['maximumRuns']==1 and scope['maximumFiles']==24 and scope['maximumLogicalBytes']==7522 and scope['maximumPhysicalBytes']==7546 and scope['sourcePin']==self_pin)
    need(review['accepted'] is True and review['projectionApproved'] is True and review['scopePin']==sp and review['sourcePin']==self_pin and all(type(review[k]) is int and review[k]==0 for k in ('openP1','openP2')))
    need(scope['sourcePins']==[pin(p) for p in SOURCES] and scope['publicPins']==[pin(p) for p in PUBLIC] and scope['metadataPin']==pin(META))
    meta=parse(public(META));need(meta['runId']==RUN and meta['directory']==str(J) and meta['directoryEntries']==278 and meta['totalSelectedBytes']==7522 and meta['fileContentsRead'] is False)
    files=scope['files'];dirs=scope['directoryMetadata'];need(files==meta['files'] and dirs==meta['directoryMetadata'] and len(files)==24 and len(dirs)==2)
    for name,row in zip(NAMES,files):need(type(row) is dict and set(row)==KEYS and row['path']==str(J/name) and type(row['bytes']) is int and 0<row['bytes']<=2234)
    need(sum(r['bytes'] for r in files)==7522)
    for path,row in zip((ROOT,J),dirs):need(type(row) is dict and set(row)==KEYS and row['path']==str(path))
    finite,outer,post,task,baseline=[parse(public(p)) for p in PUBLIC];need(all(x['runId']==RUN for x in (finite,outer,post,baseline)) and finite['status']=='FAILED_RETAIN' and finite['firstFailure']['stage']=='FIXTURE_CLEANUP' and finite['caseCount']==9 and finite['clauseCount']==7 and finite['businessCompletions']==65 and outer['lifecycle']['closed'] is True and outer['resultPin']==pin(PUBLIC[0]) and task['task']=='A224_A136_CLEANUP_R6' and task['activeOwner']=='root' and baseline['exactlyPriorR5Postflight'] is True and baseline['inventory']==post['inventory'] and baseline['nativeTestBrowserProcesses']==0)
    handles=[];fds=[];records=[];deadline=time.monotonic()+5
    try:
        for i,(path,row) in enumerate(zip((ROOT,J),dirs)):
            need(path.resolve()==path);s=path.lstat();need(stat.S_ISDIR(s.st_mode) and stat.S_IMODE(s.st_mode)==0o700 and s.st_uid==os.getuid() and metadata(path,s)==row)
            fd=os.open(path if i==0 else path.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,**({} if i==0 else {'dir_fd':handles[0]}));handles.append(fd);need(metadata(path,os.fstat(fd))==row)
        for name,row in zip(NAMES,files):
            need(time.monotonic()<=deadline);path=J/name;s=os.stat(name,dir_fd=handles[-1],follow_symlinks=False);need(stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==os.getuid() and s.st_nlink==1 and metadata(path,s)==row)
            fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=handles[-1]);fds.append(fd);need(metadata(path,os.fstat(fd))==row)
        need(not os.path.lexists(RESULT) and pin(SCOPE)==sp and pin(REVIEW)==rp)
        put(CLAIM,{'task':'A136_CLEANUP_TAIL_R6','runId':RUN,'status':'CONSUMED_ONCE_NO_RETRY','scopePin':sp,'reviewPin':rp,'sourcePin':self_pin,'maximumFiles':24,'logicalBytes':7522})
        for name,row,fd in zip(NAMES,files,fds):
            need(time.monotonic()<=deadline)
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
    need(pin(SCOPE)==sp and pin(REVIEW)==rp and pin(Path(__file__).resolve())==self_pin and scope['sourcePins']==[pin(p) for p in SOURCES] and scope['publicPins']==[pin(p) for p in PUBLIC] and scope['metadataPin']==pin(META))
    result={'task':'A136_CLEANUP_TAIL_R6','runId':RUN,'status':'PROJECTED_FIXED_TAIL_ONLY','scopePin':sp,'sourcePin':self_pin,'projection':value,'filesRead':24,'logicalBytesRead':7522,'inputMetadataStable':True,'directoryMetadataStable':True,'rootCauseProven':False,'wholeOrdinalAccepted':False,'restoreApproved':False,'cleanupApproved':False,'reuseApproved':False,'historicalUnknownCleared':False,'privateValuesOrHashesExported':False,'operations':{'native':0,'database':0,'browser':0,'http':0,'businessRuns':0,'credentialFiles':0}}
    put(RESULT,result);print(json.dumps({'task':result['task'],'status':result['status'],'filesRead':24,'rootCauseProven':False}))

if __name__=='__main__':
    try:main()
    except BaseException:print(json.dumps({'task':'A136_CLEANUP_TAIL_R6','status':'REFUSED_RETAIN','code':CODE,'historicalUnknownCleared':False}));raise SystemExit(1)

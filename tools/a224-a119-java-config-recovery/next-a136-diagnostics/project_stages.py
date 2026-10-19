"""One approved finite stage projection of exactly 48 frozen journal files.

No subprocess, socket, database, browser, configuration or credential access.
Run only after root signs the fixed scope and an independent review accepts it.
"""
from pathlib import Path
import hashlib,json,os,re,stat,sys

RUN='5c10dd82f694406fb17277e012047778'
E=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049/revision-r2/evidence')
J=Path('/private/tmp/a224-a136-'+RUN+'/journal')
T=Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery')
P=T/'next-a136/integration-v4/stage/scripts'
POLICY_SOURCES=[P/name for name in ('local-runtime.mjs','assembly-substrate-ready.mjs','a136-auth-boundary.mjs','a136-action-ledger.mjs','a136-native-adapter.mjs','assembled-entry.mjs','future-initializer.mjs')]
KINDS=frozenset(('ASSEMBLY_SUBSTRATE_READY','A136_AUTH_AUDIT_WINDOW','A136_ACTION_LEDGER','ASSEMBLY_RETAINED','ASSEMBLY_OWNED_TENANT_BOOTSTRAP','pending-backend-container','backend-container-unknown','backend-verification-failure','backend-create-receipt','backend-created','backend-started','backend-paused','backend-resumed','helpercontainercloseReceipt','backend-removed','A136-SQL-UNKNOWN','A136-SQL-RESULT-UNKNOWN','A136-phase-allocation','A136-exact-close','A136-final-auth-audit-proof','A136-owned-restore-postimage','fixture-intent','fixture-created','current-historical-projection-intent','fixture-cleanup-complete','A136-MANUAL','BOOTSTRAP','LOGIN','FORM','LOGOUT','BUSINESS'))
ACTIONS=frozenset(('BOOTSTRAP','LOGIN','FORM','LOGOUT','BUSINESS'))
PHASES=frozenset(('bootstrap','actor-write','restart-read'))
ACTORS=frozenset(('OWNER','ADMIN','WAREHOUSE','FINANCE','TENANT_ADMIN','TENANT_USER'))
STATES=frozenset(('PENDING','COMPLETED','UNKNOWN','WAITING','READY','FAILED','INTENT','COMMIT','CLOSED'))
PURPOSES=frozenset(('initial-owned-actors','tenant-owned-actors','owned-tenant-post','bootstrap-admin-login','bootstrap-admin-existing-logout','wrong-login-api-401-anonymous-log','same-password-400-private-row-unchanged-and-failed-log','login-rename-two-user-snapshots','own-change-200-user-log-and-no-password-leak','denied-reset-403-exact-security-log','known-three-password-scan','anonymous-list-csv-and-operator-labels'))
BOOLS=('unknown','pending','creationAttempted','allocationPending','closed','clientsDrained','cleanupComplete','retainData','actualAcceptance')
NATIVE_KEYS=frozenset(('pending','createReceipts','verificationFailure','containers','volumes','network','backend','unknown','clientsDrained','cleanupComplete','cleanupReceipt'))
COUNT=48
TOTAL=67115
MAX_FILE=4893
CODE='A136_STAGE_PROJECTION_REFUSED'

def need(value):
    if not value:raise ValueError(CODE)

def signature(s):return tuple(getattr(s,k) for k in ('st_dev','st_ino','st_mode','st_uid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'))

def parse(raw):
    def pairs(items):
        out={}
        for k,v in items:need(k not in out);out[k]=v
        return out
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _:need(False))

def read_public(file):
    need(file.is_absolute() and file.resolve()==file)
    before=file.lstat();need(stat.S_ISREG(before.st_mode) and before.st_uid==os.getuid() and before.st_nlink==1 and not before.st_mode&0o022 and before.st_size<=2*1024*1024)
    fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        need(signature(before)==signature(os.fstat(fd)))
        with os.fdopen(os.dup(fd),'rb') as handle:raw=handle.read(2*1024*1024+1)
        need(len(raw)==before.st_size and signature(before)==signature(os.fstat(fd))==signature(file.lstat()))
        return raw
    finally:os.close(fd)

def bytes_pin(file,raw):
    return {'path':str(file),'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)}

def pin(file):return bytes_pin(file,read_public(file))

def check_pin(row):
    need(type(row) is dict and set(row)=={'path','sha256','bytes'})
    need(pin(Path(row['path']))==row)

def put(file,value):
    raw=(json.dumps(value,ensure_ascii=True,indent=2)+'\n').encode();need(len(raw)<=32768)
    need(file.parent.resolve()==file.parent)
    before=file.parent.lstat();need(stat.S_ISDIR(before.st_mode) and before.st_uid==os.getuid() and not before.st_mode&0o022)
    directory=os.open(file.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        need(signature(before)==signature(os.fstat(directory)))
        fd=os.open(file.name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=directory)
        try:
            with os.fdopen(os.dup(fd),'wb') as handle:handle.write(raw);handle.flush();os.fsync(handle.fileno())
        finally:os.close(fd)
        os.fsync(directory)
        current=file.parent.lstat();need(current.st_dev==before.st_dev and current.st_ino==before.st_ino and current.st_uid==before.st_uid and current.st_mode==before.st_mode and file.parent.resolve()==file.parent)
    finally:os.close(directory)

def file_matches(s,row):
    return stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600 and (s.st_dev,s.st_ino,s.st_size,stat.S_IMODE(s.st_mode),s.st_mtime_ns,s.st_ctime_ns)==(row['device'],row['inode'],row['bytes'],row['mode'],row['mtimeNs'],row['ctimeNs'])

def inventory(fd,rows):
    need(sorted(os.listdir(fd))==[r['name'] for r in rows])
    for row in rows:
        need(file_matches(os.stat(row['name'],dir_fd=fd,follow_symlinks=False),row))
        need((J/row['name']).resolve()==J/row['name'])

def read_bound(fd,row):
    before=os.stat(row['name'],dir_fd=fd,follow_symlinks=False);need(file_matches(before,row))
    f=os.open(row['name'],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
    try:
        need(signature(before)==signature(os.fstat(f)))
        with os.fdopen(os.dup(f),'rb') as handle:raw=handle.read(MAX_FILE+1)
        need(len(raw)==row['bytes'] and signature(before)==signature(os.fstat(f))==signature(os.stat(row['name'],dir_fd=fd,follow_symlinks=False)))
        value=parse(raw);need(type(value) is dict);return value
    finally:os.close(f)

def member(value,allowed):return value if type(value) is str and value in allowed else None

def purpose(value):
    if type(value) is str and re.fullmatch(r'owned-business-[1-9][0-9]{0,5}',value):return 'OWNED_BUSINESS'
    return member(value,PURPOSES)

def project(row,index,tickets,codes):
    kind=member(row.get('kind'),KINDS)
    if kind is None:
        if set(row)==NATIVE_KEYS:kind='NATIVE_STATE'
        else:return {'index':index,'kind':'REDACTED'}
    action=member(kind,ACTIONS)
    phase=member(row.get('phaseId'),PHASES) or member(row.get('phase'),PHASES)
    if phase is None and type(row.get('identity')) is dict:phase=member(row['identity'].get('phase'),PHASES)
    actor=member(row.get('actorKey'),ACTORS);why=purpose(row.get('purpose'))
    ticket=row.get('id');ticket=ticket if type(ticket) is str and re.fullmatch(r'a136-action-[1-9][0-9]{0,5}',ticket) else None
    if action and ticket:tickets[ticket]=(action,phase,actor,why)
    elif kind=='A136_ACTION_LEDGER' and ticket in tickets:action,phase,actor,why=tickets[ticket]
    out={'index':index,'kind':kind,'phase':phase,'role':member(row.get('role'),frozenset(('pg','redis'))),'state':member(row.get('state'),STATES),'action':action,'actorKey':actor,'purpose':why}
    raw_code=row.get('code',row.get('verificationFailure'))
    out['code']=member(raw_code,codes) if raw_code is None or type(raw_code) is str and raw_code in codes else 'REDACTED'
    out['booleans']={k:row[k] for k in BOOLS if type(row.get(k)) is bool}
    counts={}
    for k in ('attempts','activeCount'):
        if type(row.get(k)) is int and 0<=row[k]<=100000:counts[k]=row[k]
    if kind=='NATIVE_STATE':
        for source,label in [('containers','containersObserved'),('volumes','volumesObserved'),('pending','pendingAllocations'),('createReceipts','creationReceipts')]:
            if type(row.get(source)) is list:counts[label]=len(row[source])
    out['counts']=counts
    return out

def main():
    need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--project'])
    scope_file=E/'JOURNAL-STAGE-SCOPE.json';review_file=E/'JOURNAL-STAGE-REVIEW.json'
    scope_raw=read_public(scope_file);review_raw=read_public(review_file)
    scope=parse(scope_raw);review=parse(review_raw);scope_pin=bytes_pin(scope_file,scope_raw);review_pin=bytes_pin(review_file,review_raw)
    need(scope['task']=='A136_JOURNAL_STAGE' and scope['runId']==RUN and scope['approved'] is True and scope['maximumRuns']==1)
    need((scope['maximumFiles'],scope['maximumTotalBytes'],scope['maximumFileBytes'])==(COUNT,TOTAL,MAX_FILE))
    need(review['accepted'] is True and all(type(review[k]) is int and review[k]==0 for k in ('openP1','openP2')) and review['scopePin']==scope_pin)
    need(scope['sourcePin']==pin(Path(__file__).resolve()))
    policy_raw=[read_public(p) for p in POLICY_SOURCES]
    need(scope['policySourcePins']==[bytes_pin(p,raw) for p,raw in zip(POLICY_SOURCES,policy_raw)])
    need(scope['inventoryPin']['path']==str(E/'JOURNAL-FILE-INVENTORY.json'))
    need(scope['postflightPin']['path']==str(E/'POSTFLIGHT.json'))
    inventory_raw=read_public(E/'JOURNAL-FILE-INVENTORY.json')
    need(scope['inventoryPin']==bytes_pin(E/'JOURNAL-FILE-INVENTORY.json',inventory_raw));check_pin(scope['postflightPin'])
    data=parse(inventory_raw)
    need(data['task']=='A136' and data['runId']==RUN and data['kind']=='OWNED_JOURNAL_METADATA_ONLY' and data['contentsRead'] is False and data['count']==COUNT and data['totalBytes']==TOTAL)
    rows=data['files'];need(type(rows) is list and len(rows)==COUNT)
    for index,row in enumerate(rows):
        need(type(row) is dict and set(row)=={'path','name','bytes','device','inode','mode','mtimeNs','ctimeNs'})
        need(row['name']==f'{index:08d}.json' and row['path']==str(J/row['name']) and type(row['bytes']) is int and 0<row['bytes']<=MAX_FILE)
        need(all(type(row[k]) is int and row[k]>=0 for k in ('device','inode','mode','mtimeNs','ctimeNs')) and row['mode']==0o600)
    need(sum(row['bytes'] for row in rows)==TOTAL)
    # Codes originate exclusively from the frozen public producer source literals.
    codes=set()
    for raw in policy_raw:
        codes.update(re.findall(r"['\"]([A-Z][A-Z0-9_]{3,79})['\"]",raw.decode('utf8')))
    before=J.lstat();need(stat.S_ISDIR(before.st_mode) and before.st_uid==os.getuid() and stat.S_IMODE(before.st_mode)==0o700 and J.resolve()==J)
    fd=os.open(J,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        need(signature(before)==signature(os.fstat(fd)));inventory(fd,rows)
        need(not os.path.lexists(E/'JOURNAL-STAGE-RESULT.json'))
        need(pin(scope_file)==scope_pin and pin(review_file)==review_pin)
        put(E/'JOURNAL-STAGE-CLAIM.json',{'task':'A136_JOURNAL_STAGE','runId':RUN,'status':'CONSUMED_ONCE_NO_RETRY','scopePin':scope_pin,'reviewPin':review_pin,'sourcePin':scope['sourcePin'],'inventoryPin':scope['inventoryPin']})
        tickets={};events=[project(read_bound(fd,row),index,tickets,codes) for index,row in enumerate(rows)]
        inventory(fd,rows);need(signature(before)==signature(os.fstat(fd))==signature(J.lstat()) and J.resolve()==J)
    finally:os.close(fd)
    need(pin(scope_file)==scope_pin and pin(review_file)==review_pin and pin(Path(__file__).resolve())==scope['sourcePin'] and scope['policySourcePins']==[pin(p) for p in POLICY_SOURCES])
    check_pin(scope['inventoryPin']);check_pin(scope['postflightPin'])
    kinds={}
    for event in events:kinds[event['kind']]=kinds.get(event['kind'],0)+1
    result={'task':'A136_JOURNAL_STAGE','runId':RUN,'status':'PROJECTED_FINITE_STAGES','events':events,'kindCounts':kinds,'firstStage':events[0],'lastStage':events[-1],'explicitUnknownEvents':sum(e.get('booleans',{}).get('unknown') is True or e.get('state')=='UNKNOWN' for e in events),'completionEvents':sum(e.get('state') in ('READY','COMPLETED','CLOSED') or e.get('booleans',{}).get('closed') is True for e in events),'failedEvents':sum(e.get('state')=='FAILED' for e in events),'redactedEvents':kinds.get('REDACTED',0),'journalFilesRead':COUNT,'journalBytesRead':TOTAL,'fileDirectoryMetadataStable':True,'scopePin':pin(scope_file),'sourcePin':scope['sourcePin'],'rawValuesExported':False,'privateMessagesRowsSqlIdsExported':False,'credentialsRead':0,'nativeCommands':0,'databaseCommands':0,'browserStarts':0,'businessRuns':0,'rootCauseProven':False,'wholeOrdinalAccepted':False,'reuseApproved':False,'restoreApproved':False,'cleanupApproved':False,'oldUnknownCleared':False}
    put(E/'JOURNAL-STAGE-RESULT.json',result)
    print(json.dumps({'task':result['task'],'status':result['status'],'journalFilesRead':COUNT,'kindCounts':kinds,'firstKind':events[0]['kind'],'lastKind':events[-1]['kind'],'explicitUnknownEvents':result['explicitUnknownEvents'],'rawValuesExported':False,'rootCauseProven':False}))

if __name__=='__main__':
    try:main()
    except BaseException:
        print(json.dumps({'task':'A136_JOURNAL_STAGE','status':'REFUSED_RETAIN','code':CODE,'rawValuesExported':False,'oldUnknownCleared':False}));raise SystemExit(1)

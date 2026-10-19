"""One separately claimed post-run diagnostic, reusing the frozen state IO."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import sys
import time

T=Path(__file__).resolve().parents[1]
O=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-java-config-recovery-20261019-1337')
E=O/'evidence'
SCOPE=O/'POSTRUN-DIAGNOSTIC-SCOPE.json'
REVIEW=E/'postrun-REVIEW.json'
ID='b49bf012ec894ba58873eca7b040563b'
OWNER='1e70b110ef0647d08584a0a24a46facd'
spec=importlib.util.spec_from_file_location('frozen_postrun_state',T/'state/controller.py')
state=importlib.util.module_from_spec(spec);spec.loader.exec_module(state)
META='contractVersion foreignClients preparedTransactions publicSchemaCount unexpectedSchemas temporaryObjects plpgsqlExtensionCount extensionCount unexpectedExtensions cryptoExtensionCount tableCount missingTables unexpectedTables unsafeTables sequenceCount unexpectedSequences functionCount unexpectedFunctions securityObjectMismatchCount unexpectedTypes otherObjects applicationObjectCount'.split()
BOOLS='databaseMatches roleMatches readOnly flywayPresent'.split()
DATA='contractVersion flywayCount flywayMismatchCount flywayInvalidCount seedUsers accountSets seedCredentialMismatchCount seedCredentialFormatValidCount seedCredentialVerifiedCount fixtureUsers activeSessionUsers businessRows businessTableCount salesOrders salesOrderLines sessionScopes documentLocks accountBackups sequenceMismatchCount'.split()
TABLES='sys_user sys_role sys_user_account_set sys_account_set md_product md_customer md_supplier md_warehouse md_product_category md_unit md_production_department md_product_name inv_stock_balance inv_safety_stock_setting sys_setting sys_list_filter_preset sys_print_template sys_permission_catalog sys_tenant_managed_table sys_user_role sys_permission'.split()
CONTRACT={'RETAINED_DB_'+k for k in set('METADATA_SHAPE METADATA_COUNT METADATA_BOOLEAN METADATA_CONTRACT READ_ONLY_IDENTITY PUBLIC_SCHEMA PLPGSQL_EXTENSION NOT_BOOTSTRAP_ONLY PARTIAL_SCHEMA EVIDENCE_SHAPE EMPTY_WITH_DATA DATA_SHAPE CATALOG_DRIFT DATA_COUNT DATA_COUNTS SEED_CREDENTIAL_COUNTS SEED_SHAPE SEED_MISMATCH DATA_FINGERPRINT'.split())|{k.upper() for k in META+DATA}}
SEED=set('RETAINED_SEED_CAPABILITY RETAINED_SEED_CREDENTIAL_DRIFT RETAINED_SEED_FORMAT RETAINED_SEED_IDENTITY RETAINED_SEED_PASSWORD_MISMATCH RETAINED_SEED_ROWS_SHAPE RETAINED_SEED_ROW_SHAPE RETAINED_SEED_SOURCE_FORMAT RETAINED_SEED_SOURCE_IDENTITY RETAINED_SEED_SOURCE_PIN RETAINED_SEED_VERIFICATION_UNKNOWN'.split())
NODE_KEYS=set('schemaVersion diagnosticId status contractAccepted contractRejection metadata dataCounts dataMismatchKeys dataUnknownKeyCount seedMismatchCounts seedMismatchTables seedUnknownKeyCount credentialVerificationComplete credentialVerificationCode verifiedSeedCredentialProofCount databaseIdentityVerified identityStable metadataStable connectionCount transactionCount redisRequests redisCounts closed unknown finiteReasons cleanupAuthorized wholeOrdinalAccepted'.split())


def pin(path):
    data=state.public_bytes(path);return {'path':str(path),'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}


def require(value):
    if not value:raise state.Refused('STATE_SHAPE_REFUSED')


def put(path,value):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(directory)
    finally:os.close(directory)


def inputs():
    return [pin(T/'postrun'/name) for name in ('controller.py','probe.mjs','test_probe.mjs','test_controller.py')]+[pin(T/'state/source-manifest.json')]


def admission(previous=None):
    scope=state.json_value(state.public_bytes(SCOPE));review=state.json_value(state.public_bytes(REVIEW))
    require(scope['task']=='A119_JAVA_CONFIG_RECOVERY' and scope['phase']=='POSTRUN_DIAGNOSTIC'
        and scope['diagnosticId']==ID and scope['retainedOwnerRunId']==OWNER
        and scope['attemptId']=='5cdf3c96cf4f442baae7d9f24db64467')
    require(scope['limits']=={'maximumActualDiagnostics':1,'correctPasswordConnections':1,
        'maximumReadOnlyRepeatableReadTransactions':2,'seedCredentialVerifications':3,'redisRequests':1,
        'mavenRuns':0,'javacRuns':0,'newResources':0,'cleanup':False,'restore':False,'redisMaximumReplyBytes':8192})
    for key,name in [('fullResultPin','maven-recovery-FULL-RESULT.json'),('postStateFailurePin','maven-recovery-state-after-full-RESULT.json')]:
        require(scope[key]==pin(E/name))
    full=state.json_value(state.public_bytes(E/'maven-recovery-FULL-RESULT.json'))
    rejected=state.json_value(state.public_bytes(E/'maven-recovery-state-after-full-RESULT.json'))
    require(full['status']=='PASSED' and full['closed'] is True and full['unknown'] is False
        and full['counts']=={'suites':8,'tests':34,'failures':0,'errors':0,'skipped':0}
        and rejected['status']=='REFUSED' and rejected['state']['unknown'] is True)
    require(review['accepted'] is True and review['openP1']==0 and review['openP2']==0
        and review['diagnosticId']==ID and review['scopePin']==pin(SCOPE) and review['sourcePins']==inputs())
    snapshot={'scopePin':pin(SCOPE),'reviewPin':pin(REVIEW),'sourcePins':inputs()}
    require(previous is None or snapshot==previous);return snapshot


def counts(value,keys):
    require(type(value) is dict and set(value)==set(keys))
    require(all(v is None or type(v) is int and 0<=v<=9007199254740991 for v in value.values()))


def validate(value):
    require(type(value) is dict and set(value)==NODE_KEYS and value['schemaVersion']==1 and value['diagnosticId']==ID)
    require(value['status'] in ('PROJECTED','REFUSED') and value['cleanupAuthorized'] is False and value['wholeOrdinalAccepted'] is False)
    for k in ('contractAccepted','credentialVerificationComplete','databaseIdentityVerified','identityStable','metadataStable','closed','unknown'):require(type(value[k]) is bool)
    for k,max_n in [('connectionCount',1),('transactionCount',2),('redisRequests',1),('verifiedSeedCredentialProofCount',3)]:require(type(value[k]) is int and 0<=value[k]<=max_n)
    for k in ('dataUnknownKeyCount','seedUnknownKeyCount'):require(value[k] is None or type(value[k]) is int and 0<=value[k]<=12000)
    require(value['verifiedSeedCredentialProofCount'] in (0,3) and value['credentialVerificationComplete']==(value['verifiedSeedCredentialProofCount']==3))
    require(value['credentialVerificationCode'] is None or value['credentialVerificationCode'] in SEED)
    failure=value['contractRejection']
    if failure is not None:require(type(failure) is dict and set(failure)=={'code','stage'} and failure['code'] in CONTRACT and failure['stage'] in ('BUILD_DATA_PROBE','VALIDATE_EVIDENCE'))
    meta=value['metadata']
    if meta is not None:
        require(type(meta) is dict and set(meta)=={'counts','booleans','unknownKeyCount'});counts(meta['counts'],META)
        require(meta['unknownKeyCount'] is None or type(meta['unknownKeyCount']) is int and 0<=meta['unknownKeyCount']<=12000)
        require(type(meta['booleans']) is dict and set(meta['booleans'])==set(BOOLS) and all(v is None or type(v) is bool for v in meta['booleans'].values()))
    for field,keys in [('dataCounts',DATA),('seedMismatchCounts',TABLES)]:
        if value[field] is not None:counts(value[field],keys)
    for field,keys in [('dataMismatchKeys',DATA),('seedMismatchTables',TABLES)]:require(type(value[field]) is list and len(value[field])==len(set(value[field])) and all(k in keys for k in value[field]))
    redis=value['redisCounts']
    if redis is not None:require(type(redis) is dict and set(redis)=={'databases','keys','expires','empty'} and all(type(redis[k]) is int and redis[k]>=0 for k in ('databases','keys','expires')) and type(redis['empty']) is bool and redis['empty']==(redis['keys']==0) and redis['databases']<=16 and redis['expires']<=redis['keys'])
    require(type(value['finiteReasons']) is list and len(value['finiteReasons'])<=2 and all(k in state.REASONS for k in value['finiteReasons']))
    if value['status']=='PROJECTED':require(value['unknown'] is False and value['closed'] is True and value['databaseIdentityVerified'] is True and value['identityStable'] is True and value['redisRequests']==1 and redis is not None)
    else:require(value['unknown'] is True)
    return value


class IO(state.RealIO):
    def __init__(self,snapshot):super().__init__();self.post_snapshot=snapshot
    def check(self):
        admission(self.post_snapshot);return super().check()
    def probe(self,password):
        self.check();remaining=min(90000,int((self.deadline-time.monotonic()-10)*1000));require(remaining>=10000)
        payload=bytearray(json.dumps({'password':password[:-1].decode('ascii'),'budgetMs':remaining}).encode());password[:]=b'\x00'*len(password)
        try:
            node=next(p['path'] for p in self.binding['tools'] if p['path'].endswith('/bin/node'))
            code,out,err=self.run_process([node,str(T/'postrun/probe.mjs')],payload,remaining/1000+3)
            require(code in (0,1) and not err);value=validate(state.json_value(out));require(code==(1 if value['unknown'] else 0));return value
        finally:payload[:]=b'\x00'*len(payload)


def run(io):
    before=None;value={'status':'REFUSED','diagnosticId':ID,'unknown':True,'finiteReasons':[]}
    try:
        io.check();before=io.guard();password=io.password()
        try:value=io.probe(password)
        finally:password[:]=b'\x00'*len(password)
    except BaseException as error:value['status']='REFUSED';value['unknown']=True;value['finiteReasons']=[state.finite(error)]
    finally:
        value['nativeStable']=False
        try:require(before is not None and io.guard()==before);io.check();value['nativeStable']=True
        except BaseException:value['status']='REFUSED';value['unknown']=True
        value['processGroupEmpty']=io.closed();value['outputDescriptorsClosed']=io.closed()
        value.setdefault('closed',io.closed())
        if not io.closed():value['status']='REFUSED';value['unknown']=True
    value.update(cleanupAuthorized=False,wholeOrdinalAccepted=False,privateRawContentExported=False)
    return value


def main(args):
    os.umask(0o077)
    require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site)
    if args==['PLAN']:print(json.dumps({'diagnosticId':ID,'scopePin':pin(SCOPE),'sourcePins':inputs()},indent=2));return 0
    require(args==['--approved-once']);snapshot=admission()
    put(E/'postrun-ATTEMPT.json',{'diagnosticId':ID,'retainedOwnerRunId':OWNER,'maximumAttempts':1,**snapshot})
    def cancel(_n,_f):state.CANCELLED=True
    previous={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:value=run(IO(snapshot));put(E/'postrun-RESULT.json',value)
    finally:
        for n,handler in previous.items():signal.signal(n,handler)
    print(json.dumps({'diagnosticId':ID,'status':value['status'],'nativeStable':value['nativeStable'],'unknown':value['unknown'],'cleanupAuthorized':False}))
    return 1 if value['unknown'] else 0


if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:
        print(json.dumps({'diagnosticId':ID,'status':'REFUSED','code':'POSTRUN_ADMISSION_OR_CLAIM_REFUSED','privateRawContentExported':False}));sys.exit(1)

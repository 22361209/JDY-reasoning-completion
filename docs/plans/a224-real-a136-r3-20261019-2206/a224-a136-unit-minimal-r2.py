import datetime,hashlib,importlib.util,json,os,pathlib,re,subprocess,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
SOURCE=R/'tools/a224-a119-java-fresh/protection.py'
assert hashlib.sha256(SOURCE.read_bytes()).hexdigest()=='d97dcc13246db22b5afcac85b47416acece331e4a4ecd4d64bb57f44888a993d'
s=importlib.util.spec_from_file_location('frozen_readonly_protection',SOURCE);p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
E=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-20261019-2049/revision-r2/evidence')
SQL=R/'tools/a224-a119-java-config-recovery/next-a136-diagnostics/unit_typemod_minimal.sql'
RUN='5c10dd82f694406fb17277e012047778'
FMT='{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Image}},"Labels":{{json .Config.Labels}},"User":{{json .Config.User}},"Running":{{json .State.Running}},"StartedAt":{{json .State.StartedAt}},"Pid":{{json .State.Pid}},"Mounts":{{json .Mounts}},"NetworkMode":{{json .HostConfig.NetworkMode}},"Networks":{{json .NetworkSettings.Networks}},"Ports":{{json .HostConfig.PortBindings}},"ReadonlyRootfs":{{json .HostConfig.ReadonlyRootfs}},"CapDrop":{{json .HostConfig.CapDrop}},"SecurityOpt":{{json .HostConfig.SecurityOpt}},"NanoCpus":{{json .HostConfig.NanoCpus}},"Memory":{{json .HostConfig.Memory}},"PidsLimit":{{json .HostConfig.PidsLimit}}}'
KEYS=set('oldProductUnitRejected22001 oldSnapshotRejected22001 newProductUnitExact39 newSnapshotExact39 productUnitVarchar40 snapshotVarchar40'.split())
def pin(q):return {k:p.pin(pathlib.Path(q))[k] for k in ('path','sha256','bytes')}
def check(v):p.require(type(v) is dict and set(v)=={'path','sha256','bytes'} and pin(v['path'])==v,'PIN_DRIFT')
def inspect(cid,role,owner,images,network):
 x=json.loads(p.checked([p.DOCKER,'--host',p.SOCKET,'inspect','--format',FMT,cid]))
 p.require(x['Id']==cid and x['Name']=='/'+owner+'-'+role and x['Running'] is True and x['Labels']['a224.owner']==owner and x['NetworkMode']==network,'OWNER_CHANGED')
 p.require(x['Image']==images[{'pg':'postgres:16','redis':'redis:7'}[role]],'IMAGE_CHANGED')
 x['Mounts']=sorted(x['Mounts'],key=lambda m:m['Destination']);return x
def main():
 p.require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--readonly-unit-minimal'],'FIXED_CLI')
 scope_path=E/'UNIT-TYPEMOD-MINIMAL-r2-SCOPE.json';review_path=E/'UNIT-TYPEMOD-MINIMAL-r2-REVIEW.json';scope=p.read(scope_path);review=p.read(review_path)
 p.require(scope['task']=='A136_UNIT_TYPEMOD_MINIMAL' and scope['runId']==RUN and scope['approved'] is True and scope['maximumRuns']==scope['maximumReadonlyTransactions']==1,'SCOPE')
 p.require(review['accepted'] is True and review['openP1']==review['openP2']==0 and review['scopePin']==pin(scope_path),'REVIEW')
 for row in [scope['sourcePin'],scope['queryPin'],scope['originalProtectionSourcePin'],scope['postflightPin'],scope['proposalPin'],scope['currentClosedPostflightPin'],scope['currentClosedOuterPin'],scope['externalInputsPin'],scope['initializerSourcePin']]:check(row)
 p.require(scope['sourcePin']['path']==str(pathlib.Path(__file__).resolve()) and scope['queryPin']['path']==str(SQL) and scope['originalProtectionSourcePin']['path']==str(SOURCE),'SOURCE_BINDING')
 post=p.read(pathlib.Path(scope['postflightPin']['path']));current=p.read(pathlib.Path(scope['currentClosedPostflightPin']['path']));proposal=p.read(pathlib.Path(scope['proposalPin']['path']))
 closed=p.read(pathlib.Path(scope['currentClosedOuterPin']['path']))['lifecycle'];p.require(closed['childClosed'] and closed['processGroupEmpty'] and closed['outputDescriptorsClosed'],'PRIOR_RUN_NOT_CLOSED')
 p.require(proposal['task']=='A136' and proposal['runId']==RUN and proposal['runDir']=='/private/tmp/a224-a136-'+RUN,'RUN_BINDING');owner='a224-a136-'+RUN;external=p.read(pathlib.Path(scope['externalInputsPin']['path']));p.require(scope['externalInputsPin']['sha256']==proposal['externalInputsSha256'],'EXTERNAL_PROPOSAL_BINDING');images=external['images'];expected={row.split()[1].removeprefix(owner+'-'):row.split()[0] for row in post['additions']['containers']}
 p.require(set(expected)=={'pg','redis'} and len(post['additions']['networks'])==1,'EXPECTED_NATIVE');network=post['additions']['networks'][0].split()[0]
 started=time.monotonic();original=p.original();baseline=p.inventory();p.require(baseline==current['inventory'],'CURRENT_INVENTORY_DRIFT')
 p.require(current['nativeTestBrowserProcesses']==0,'PRIOR_BROWSER_NOT_CLOSED')
 cft=sum(x.strip().startswith('/Users/linzhenyue/Library/Caches/ms-playwright/chromium-1234/') for x in p.checked(['/bin/ps','-axo','comm=']).splitlines());p.require(cft==0,'BROWSER_BUSY')
 before={role:inspect(cid,role,owner,images,network) for role,cid in expected.items()}
 p.write(E/'UNIT-TYPEMOD-MINIMAL-r2-CLAIM.json',{'task':scope['task'],'scopePin':pin(scope_path),'reviewPin':pin(review_path),'status':'SINGLE_READONLY_TYPED_ASSIGNMENT_CLAIMED'})
 q=subprocess.run([p.DOCKER,'--host',p.SOCKET,'exec','-e','PGOPTIONS=-c default_transaction_read_only=on','-i',expected['pg'],'psql','-X','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-tAq'],input=SQL.read_text(),capture_output=True,text=True,env=p.ENV,timeout=18)
 p.require(len(q.stdout)<=4096 and len(q.stderr)<=8192,'OUTPUT_LIMIT');predicates=None;state=None
 if q.returncode==0:
  predicates=json.loads(q.stdout);p.require(type(predicates) is dict and set(predicates)==KEYS and all(type(x) is bool for x in predicates.values()),'FINITE_OUTPUT_SCHEMA')
 else:
  found=re.search(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b',q.stderr);state=found[1] if found else None
 after={role:inspect(cid,role,owner,images,network) for role,cid in expected.items()};p.require(before==after and p.inventory()==baseline,'ENDING_IDENTITY_CHANGED');original=p.original()
 passed=q.returncode==0 and all(predicates.values())
 out={'task':scope['task'],'runId':RUN,'status':'OLD49_REJECTED_NEW39_ACCEPTED' if passed else 'MINIMAL_HYPOTHESIS_NOT_CONFIRMED_RETAIN','sqlExitCode':q.returncode,'sqlState':state,'predicates':predicates,'scopePin':pin(scope_path),'queryPin':pin(SQL),'sourcePin':pin(pathlib.Path(__file__).resolve()),'nativeValuesStable':True,'preexistingInventoryPreserved':True,**original,'readonlyTransactions':1,'businessRowsRead':0,'databaseWrites':0,'nativeMutations':0,'browserStarts':0,'httpRequests':0,'privateContentsRead':False,'originalFixtureSqlReplayed':False,'historicalSqlStateProven':False,'wholeOrdinalAccepted':False,'oldUnknownCleared':False,'reuseApproved':False,'restoreApproved':False,'cleanupApproved':False,'elapsedSeconds':time.monotonic()-started,'at':datetime.datetime.now(datetime.timezone.utc).isoformat()}
 p.write(E/'UNIT-TYPEMOD-MINIMAL-r2-RESULT.json',out);print(json.dumps(out));return 0 if passed else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A136_UNIT_TYPEMOD_MINIMAL','status':'REFUSED_RETAIN','privateRawContentExported':False,'wholeOrdinalAccepted':False}));sys.exit(1)

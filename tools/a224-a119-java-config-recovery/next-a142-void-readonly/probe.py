import datetime,importlib.util,json,os,pathlib,re,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');O=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a142-20261019-1958');E=O/'evidence';HERE=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('fixed_protection',R/'tools/a224-a119-java-fresh/protection.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
def compact_pin(q):return {k:p.pin(q)[k] for k in ('path','sha256','bytes')}
def check_pin(row):
 p.require(type(row) is dict and set(row)=={'path','sha256','bytes'} and compact_pin(pathlib.Path(row['path']))==row,'PIN_CHANGED')
FMT='{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Image}},"Labels":{{json .Config.Labels}},"User":{{json .Config.User}},"Running":{{json .State.Running}},"StartedAt":{{json .State.StartedAt}},"Pid":{{json .State.Pid}},"Mounts":{{json .Mounts}},"NetworkMode":{{json .HostConfig.NetworkMode}},"Networks":{{json .NetworkSettings.Networks}},"Ports":{{json .HostConfig.PortBindings}},"ReadonlyRootfs":{{json .HostConfig.ReadonlyRootfs}},"CapDrop":{{json .HostConfig.CapDrop}},"SecurityOpt":{{json .HostConfig.SecurityOpt}},"NanoCpus":{{json .HostConfig.NanoCpus}},"Memory":{{json .HostConfig.Memory}},"PidsLimit":{{json .HostConfig.PidsLimit}}}'
def inspect(cid,role,proposal,network_id):
 r=p.checked([p.DOCKER,'--host',p.SOCKET,'inspect','--format',FMT,cid]);x=json.loads(r)
 p.require(x['Id']==cid and x['Name']=='/'+proposal['owner']+'-'+role and x['Running'] is True and x['Labels']['a224.owner']==proposal['owner'] and x['NetworkMode']==network_id,'NATIVE_OWNER_CHANGED')
 image=proposal['inputs']['images'][{'pg':'postgres:16','redis':'redis:7','a142':'eclipse-temurin:21-jre'}[role]];p.require(x['Image']==image,'NATIVE_IMAGE_CHANGED')
 x['Mounts']=sorted(x['Mounts'],key=lambda m:m['Destination'])
 return x
def main():
 p.require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and sys.argv[1:]==['--probe'],'FIXED_CLI')
 scope_path=E/'A142-VOID-READONLY-SCOPE.json';review_path=E/'A142-VOID-READONLY-REVIEW.json';scope=p.read(scope_path);review=p.read(review_path)
 p.require(scope['task']=='A142_VOID_READONLY' and scope['approved'] is True and scope['runId']=='03115cdf5788333cfa9e327bfa9fcafc' and scope['maximumRuns']==scope['maximumReadonlyTransactions']==1,'SCOPE')
 p.require(review['accepted'] is True and review['openP1']==review['openP2']==0 and review['scopePin']==compact_pin(scope_path),'REVIEW')
 for row in [scope['sourcePin'],scope['queryPin'],scope['postflightPin'],scope['proposalPin']]:check_pin(row)
 p.require(scope['sourcePin']['path']==str(pathlib.Path(__file__).resolve()) and scope['queryPin']['path']==str(HERE/'predicates.sql'),'SOURCE_SCOPE')
 post=p.read(pathlib.Path(scope['postflightPin']['path']));proposal=p.read(pathlib.Path(scope['proposalPin']['path']));p.require(proposal['runId']==scope['runId'],'RUN_BINDING')
 expected={row.split()[1].removeprefix(proposal['owner']+'-'):row.split()[0] for row in post['additions']['containers']};p.require(set(expected)=={'pg','redis','a142'},'EXPECTED_NATIVE_SET');network=post['additions']['networks'];p.require(len(network)==1,'NETWORK_SET');network_id=network[0].split()[0]
 started=time.monotonic();original=p.original();baseline=p.inventory();p.require(baseline==post['inventory'],'INVENTORY_DRIFT');before={k:inspect(v,k,proposal,network_id) for k,v in expected.items()}
 p.write(E/'A142-VOID-READONLY-CLAIM.json',{'task':scope['task'],'runId':scope['runId'],'scopePin':compact_pin(scope_path),'reviewPin':compact_pin(review_path),'status':'SINGLE_CURRENT_READONLY_PROJECTION_CLAIMED'})
 # command() intentionally has no stdin interface; use the same exact fixed env
 # and bounded subprocess primitive for this one frozen SQL file only.
 import subprocess
 q=subprocess.run([p.DOCKER,'--host',p.SOCKET,'exec','-e','PGOPTIONS=-c default_transaction_read_only=on','-i',expected['pg'],'psql','-X','-U','jdy','-d','jdy_erp','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-tAq'],input=(HERE/'predicates.sql').read_text(),capture_output=True,text=True,env=p.ENV,timeout=18)
 p.require(len(q.stdout)<=32768 and len(q.stderr)<=8192,'SQL_OUTPUT_LIMIT')
 predicates=None;state=None
 if q.returncode==0:
  predicates=json.loads(q.stdout);p.require(type(predicates) is dict and len(predicates)==24 and all(type(v) in (bool,int,type(None)) for v in predicates.values()),'FINITE_PREDICATES')
 else:
  found=re.search(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b',q.stderr);state=found[1] if found else None
 after={k:inspect(v,k,proposal,network_id) for k,v in expected.items()};p.require(after==before and p.inventory()==baseline,'ENDING_NATIVE_IDENTITY_CHANGED');original_after=p.original()
 out={'task':scope['task'],'runId':scope['runId'],'status':'CURRENT_PREDICATES_PROJECTED' if q.returncode==0 else 'READONLY_SQL_FAILED_RETAIN','sqlExitCode':q.returncode,'sqlState':state,'predicates':predicates,'nativeValuesStable':True,'mountOrderCanonicalizedOnly':True,'preexistingInventoryPreserved':True,**original_after,'scopePin':compact_pin(scope_path),'sourcePin':scope['sourcePin'],'queryPin':scope['queryPin'],'readonlyTransactions':1,'databaseWrites':0,'nativeMutations':0,'httpRequests':0,'browserStarts':0,'privateContentsRead':False,'originalBeforeImageReconstructed':False,'originalWholeGuardProven':False,'oldUnknownCleared':False,'reuseApproved':False,'restoreApproved':False,'cleanupApproved':False,'wholeOrdinalAccepted':False,'elapsedSeconds':time.monotonic()-started,'observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
 p.write(E/'A142-VOID-READONLY-RESULT.json',out);print(json.dumps(out));return 0 if q.returncode==0 else 1
if __name__=='__main__':
 try:sys.exit(main())
 except SystemExit:raise
 except BaseException:print(json.dumps({'task':'A142_VOID_READONLY','status':'REFUSED_RETAIN','privateRawContentExported':False,'wholeOrdinalAccepted':False}));sys.exit(1)

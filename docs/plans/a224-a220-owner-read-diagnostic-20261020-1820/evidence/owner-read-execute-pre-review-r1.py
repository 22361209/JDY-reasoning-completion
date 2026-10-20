"""Single reviewed network-none read-only forensic container; preserve first failure."""
from pathlib import Path
import datetime,hashlib,importlib.util,json,os,re,sys,time
CONTROL=Path('/private/tmp/a224-a220-owner-read-control.py')
assert hashlib.sha256(CONTROL.read_bytes()).hexdigest()=='5c153196abdd0992ad6df6e85117a2f0e45d1250d53fff9cfc3f922781e266cb'
s=importlib.util.spec_from_file_location('fixed_owner_control',CONTROL);c=importlib.util.module_from_spec(s);s.loader.exec_module(c)
F,E,P=c.F,c.E,c.P
OUT=F/'actual'
def inspect(cid):
 fmt='{{json .Id}}\n{{json .Name}}\n{{json .Image}}\n{{json .Config.User}}\n{{json .Config.Labels}}\n{{json .Mounts}}\n{{json .HostConfig.ReadonlyRootfs}}\n{{json .HostConfig.NetworkMode}}\n{{json .HostConfig.NanoCpus}}\n{{json .HostConfig.Memory}}\n{{json .HostConfig.PidsLimit}}\n{{json .HostConfig.CapDrop}}\n{{json .HostConfig.SecurityOpt}}\n{{json .Config.Cmd}}\n{{json .State.Status}}'
 rows=[json.loads(x) for x in c.checked(c.docker('container','inspect','--format',fmt,cid)).splitlines()]
 c.require(len(rows)==15 and rows[0]==cid and rows[1]=='/'+c.NAME and rows[2]==B['retainedBackend']['image'] and rows[3]=='501' and rows[4]=={'a224.diagnostic':c.NAME} and rows[6] is True and rows[7]=='none' and rows[8]==2000000000 and rows[9]==1073741824 and rows[10]==256 and rows[11]==['ALL'] and rows[12] in [['no-new-privileges'],['no-new-privileges:true']] and rows[13]==JAVA_ARGS,'DIAGNOSTIC_IDENTITY_DRIFT')
 mounts=rows[5];expected={('/run/a112',str(c.OLD)),('/diagnostic',str(P/'classes'))}
 c.require(len(mounts)==2 and {(m['Destination'],m['Source']) for m in mounts}==expected and all(m['Type']=='bind' and m['RW'] is False for m in mounts),'DIAGNOSTIC_MOUNT_DRIFT')
 return {'id':cid,'name':c.NAME,'image':rows[2],'state':rows[14],'readOnly':True,'network':'none','uid':501,'exactMountsAccepted':True}
def fresh():
 c.fixed();c.source_pins()
 for row in c.read(E/'COMPILE-RESULT.json')['classes']:c.require(c.pin(row['path'])==row,'CLASS_DRIFT')
 c.require(c.protection().inventory()==B['inventory'] and c.retained()==B['retainedBackend'] and c.owner_metadata()==B['ownerMetadata'],'BASELINE_DRIFT')
 c.require(c.checked(c.command(['/usr/bin/git','rev-parse','HEAD']))==c.BASE and not c.checked(c.command(['/usr/bin/git','diff','--cached','--name-only'])),'GIT_DRIFT')
def project(raw):
 c.require(len(raw)<=1024,'PROJECTION_OUTPUT_LIMIT');v=json.loads(raw)
 c.require(type(v) is dict and set(v)=={'kind','stage','outcome','bytes','charCount','readAttempted','stable','metadataValid'} and v['kind']=='A220_OWNER_READ_DIAGNOSTIC','PROJECTION_SHAPE')
 c.require(v['stage'] in ['INPUT','BOUNDARY','OWNER_READ','POST_READ','COMPLETE','UNCLASSIFIED'] and v['outcome'] in ['READ_OK','NO_SUCH_FILE','ACCESS_DENIED','MALFORMED_UTF8','UNMAPPABLE_UTF8','NOT_DIRECTORY','FILESYSTEM_LOOP','FILESYSTEM_IO','OTHER_IO','SECURITY','UNCLASSIFIED','BOUNDARY_REFUSED','CHANGED_DURING_READ'],'PROJECTION_ENUM')
 for key in ['bytes','charCount']:c.require(v[key] is None or type(v[key]) is int and 0<=v[key]<=1048576,'PROJECTION_COUNT')
 for key in ['readAttempted','stable','metadataValid']:c.require(type(v[key]) is bool,'PROJECTION_BOOLEAN')
 if v['outcome']=='READ_OK':c.require(v['stage']=='COMPLETE' and v['bytes']==776255 and v['charCount'] is not None and all(v[k] is True for k in ['readAttempted','stable','metadataValid']),'PROJECTION_SUCCESS_REQUIREMENTS')
 return v
JAVA_ARGS=['java','-XX:-UsePerfData','-XX:ActiveProcessorCount=1','-Xms16m','-Xmx64m','-cp','/diagnostic','OwnerReadDiagnostic']
B=c.read(E/'READONLY-BASELINE.json')
def main():
 os.umask(0o077);c.require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==1,'ISOLATED_ENTRY')
 A=E/'EXECUTION-AUTHORIZATION.json';a=c.read(A);review=c.review('EXECUTION-REVIEW.json','actualRunApproved')
 c.require(review['authorizationPin']==c.pin(A) and review['executeScriptPin']==c.pin(Path(__file__)) and review['controlScriptPin']==c.pin(CONTROL) and a['task']=='A224_A220_OWNER_READ_FINITE_DIAGNOSTIC' and a['attempts']==1 and a['businessRuns']==0 and a['baselinePin']==c.pin(E/'READONLY-BASELINE.json'),'EXECUTION_BINDING')
 for row in a['pins']:c.require(c.pin(row['path'])==row,'EXECUTION_PIN_DRIFT')
 old=c.read('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-low-r-closure-20261020-1422/execution/full/evidence/A220-OUTER-RESULT.json')['lifecycle'];c.require(old['closed'] is True and old['childClosed'] is True and old['processGroupEmpty'] is True and old['outputDescriptorsClosed'] is True,'OLD_WRITER_NOT_CLOSED')
 fresh();c.protection().original();OUT.mkdir(mode=0o700);c.put(E/'OWNER-READ-ATTEMPT.json',{'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'authorizationPin':c.pin(A),'attempts':1,'ownerReadBudget':1,'businessRuns':0})
 started=time.monotonic();cid=None;first=None;phase='CREATE';finite=None;life=None;cleanup=[];created=None;closed=False;removed_proven=False
 try:
  x=c.docker('create','--pull=never','--name',c.NAME,'--label','a224.diagnostic='+c.NAME,'--network','none','--user','501','--cpus','2','--memory','1g','--pids-limit','256','--security-opt','no-new-privileges','--cap-drop','ALL','--read-only','--mount',f'type=bind,source={P}/classes,target=/diagnostic,readonly','--mount',f'type=bind,source={c.OLD},target=/run/a112,readonly',B['retainedBackend']['image'],*JAVA_ARGS)
  c.require(x.returncode==0 and not x.stderr and re.fullmatch(rb'[a-f0-9]{64}\n?',x.stdout),'CREATE_UNCERTAIN');cid=x.stdout.decode().strip();created=inspect(cid);c.require(created['state']=='created','CREATE_STATE');c.put(E/'DIAGNOSTIC-CREATED.json',created)
  phase='EXECUTION';supervisor=c.module(c.FIXED[1][0],'owner_diag_supervisor');supervisor.PACKAGE=P
  def final():
   c.fixed();c.source_pins()
   for row in a['pins']:c.require(c.pin(row['path'])==row,'PRESTART_PIN_DRIFT')
   c.require(inspect(cid)['state']=='created' and c.retained()==B['retainedBackend'] and c.owner_metadata()==B['ownerMetadata'],'PRESTART_DRIFT')
  life=supervisor.run_process([c.DOCKER,'--host',c.SOCKET,'start','--attach',cid],c.ENV,OUT,20,final);c.put(E/'PROCESS-CLOSURE.json',life)
  phase='COLLECTION';c.require(life['closed'] is True and life['exitCode'] in [0,1] and life['failureCode'] is None and not life['cancelled'],'PROCESS_CLOSURE_UNKNOWN')
  stderr_bytes=(OUT/'.private-a220-stderr').stat().st_size;c.require(stderr_bytes==0,'STDERR_PRESENT');finite=project((OUT/'.private-a220-stdout').read_bytes())
  c.require((life['exitCode']==0)==(finite['outcome']=='READ_OK'),'DIAGNOSTIC_EXIT_MISMATCH');c.put(E/'OWNER-READ-PROJECTION.json',finite)
  if finite['outcome']!='READ_OK':first={'stage':finite['stage'],'code':finite['outcome']}
 except BaseException as error:
  # Only fixed phase/type, never exception text, command output, or private contents.
  if first is None:first={'stage':phase,'code':'DIAGNOSTIC_DRIVER_REFUSED'}
 finally:
  if cid is not None:
   try:
    current=inspect(cid)
    if current['state']!='exited':
     stopped=c.docker('stop','--time','2',cid);c.require(stopped.returncode==0,'DIAGNOSTIC_STOP_FAILED');current=inspect(cid)
    c.require(current['state']=='exited','DIAGNOSTIC_NOT_CLOSED');closed=True;removed=c.docker('rm',cid);c.require(removed.returncode==0 and removed.stdout.decode().strip()==cid,'DIAGNOSTIC_REMOVE_FAILED');removed_proven=True
   except BaseException:cleanup.append({'phase':'EXACT_DIAGNOSTIC_CONTAINER_CLEANUP','code':'DIAGNOSTIC_CLEANUP_UNPROVEN'})
 post=None
 try:
  p=c.protection();original=p.original();iv=p.inventory();c.require(iv==B['inventory'] and c.retained()==B['retainedBackend'] and c.owner_metadata()==B['ownerMetadata'],'POSTFLIGHT_DRIFT');post={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),**original,'inventory':iv,'counts':{k:len(v) for k,v in iv.items()},'inventoryExactlyBaseline':True,'retainedBackendPreserved':True,'ownerMetadataPreserved':True,'oldUnknownCleared':False,'businessRuns':0};c.put(E/'POSTFLIGHT.json',post)
 except BaseException:cleanup.append({'phase':'POSTFLIGHT','code':'POSTFLIGHT_UNPROVEN'})
 result={'task':'A224_A220_OWNER_READ_FINITE_DIAGNOSTIC','elapsedSeconds':time.monotonic()-started,'recordComplete':finite is not None and life is not None and life['closed'] is True,'firstFailure':first,'cleanupErrors':cleanup,'finiteResult':finite,'lifecycle':life,'diagnosticContainerId':cid,'diagnosticContainerClosed':closed,'diagnosticContainerRemoved':removed_proven,'postflightVerified':post is not None,'businessRuns':0,'wholeOrdinalAccepted':False,'historicalRootCauseProven':False,'oldSceneReuseOrCleanupApproved':False,'rawPrivateContentExported':False,'originalProjectWritten':False}
 c.put(E/'DIAGNOSTIC-RESULT.json',result);print(json.dumps({k:result[k] for k in ['recordComplete','elapsedSeconds','finiteResult','firstFailure','cleanupErrors','diagnosticContainerRemoved','wholeOrdinalAccepted']}))
if __name__=='__main__':main()

"""One synthetic host-rename/guest-read sample. No ERP, old owner, network, or credentials."""
from pathlib import Path
import datetime,hashlib,importlib.util,json,os,re,stat,sys,time
C=Path('/private/tmp/a224-a220-owner-read-control.py')
assert hashlib.sha256(C.read_bytes()).hexdigest()=='5c153196abdd0992ad6df6e85117a2f0e45d1250d53fff9cfc3f922781e266cb'
s=importlib.util.spec_from_file_location('pinned_readonly_utilities',C);c=importlib.util.module_from_spec(s);s.loader.exec_module(c)
F=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-atomic-visibility-20261020-2115');E=F/'evidence'
OLD=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-owner-read-diagnostic-20261020-1820')
TASK=c.read(F/'TASK.json');SPEC=TASK['sample'];ROOT=Path(SPEC['syntheticRoot']);LOCK=ROOT/'jdy-erp-regression-suite.lock';OWNER=LOCK/'owner.json'
NAME='a224-a220-visibility-'+SPEC['runId'];IMAGE=SPEC['image'];CLASSES=c.P/'classes'
JAVA=['java','-XX:-UsePerfData','-XX:ActiveProcessorCount=1','-Xms16m','-Xmx64m','-cp','/diagnostic','OwnerReadDiagnostic']
SLEEP=['/bin/sleep','180'];COUNT=SPEC['payloadBytes'];BASE=TASK['baseCommit']
def require(v,code='VISIBILITY_REQUIREMENT'):c.require(v,code)
def git(*args):return c.checked(c.command(['/usr/bin/git',*args]))
def metadata(p):
 a=p.lstat();require(not p.is_symlink() and a.st_uid==501)
 return (a.st_dev,a.st_ino,stat.S_IMODE(a.st_mode),a.st_nlink,a.st_size,a.st_mtime_ns,a.st_ctime_ns)
def pins():
 rows=[c.pin(Path(__file__)),c.pin(F/'TASK.json'),c.pin(C),c.pin(Path(c.DOCKER)),c.pin(c.FIXED[0][0])]
 for row in c.read(OLD/'evidence/COMPILE-RESULT.json')['classes']:
  require(c.pin(row['path'])==row,'REUSED_CLASS_DRIFT');rows.append(row)
 return rows
def fixed():
 require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site)
 require(git('rev-parse','HEAD')==BASE and not git('diff','--name-only') and not git('diff','--cached','--name-only'),'GIT_DRIFT')
 require(c.pin(c.DOCKER)['sha256']=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0')
 require(c.pin(c.FIXED[0][0])['sha256']=='d97dcc13246db22b5afcac85b47416acece331e4a4ecd4d64bb57f44888a993d')
def baseline():
 fixed();p=c.protection();original=p.original();inventory=p.inventory()
 require(inventory==c.read(OLD/'original28-execution/full/evidence/POSTFLIGHT.json')['inventory'],'PREEXISTING_RESOURCE_DRIFT')
 require(not ROOT.exists() and not os.path.lexists(ROOT))
 require(c.checked(c.docker('image','inspect','--format','{{.Id}}',IMAGE))==IMAGE)
 labels=json.loads(c.checked(c.docker('image','inspect','--format','{{json .Config.Labels}}',IMAGE))) or {}
 c.put(E/'BASELINE.json',{'task':TASK['task'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'inventory':inventory,'counts':{k:len(v) for k,v in inventory.items()},'original':original,'pins':pins(),'imageLabels':labels})
 print(json.dumps({'status':'READONLY_BASELINE_READY','counts':{k:len(v) for k,v in inventory.items()},'syntheticRootAbsent':True}))
def inspect(cid,labels):
 fmt='{{json .Id}}\n{{json .Name}}\n{{json .Image}}\n{{json .Config.User}}\n{{json .Config.Labels}}\n{{json .Mounts}}\n{{json .HostConfig.ReadonlyRootfs}}\n{{json .HostConfig.NetworkMode}}\n{{json .HostConfig.NanoCpus}}\n{{json .HostConfig.Memory}}\n{{json .HostConfig.PidsLimit}}\n{{json .HostConfig.CapDrop}}\n{{json .HostConfig.SecurityOpt}}\n{{json .Config.Cmd}}\n{{json .State.Status}}\n{{json .State.StartedAt}}\n{{json .RestartCount}}'
 v=[json.loads(x) for x in c.checked(c.docker('container','inspect','--format',fmt,cid)).splitlines()]
 require(len(v)==17 and v[0]==cid and v[1]=='/'+NAME and v[2]==IMAGE and v[3]=='501' and v[4]=={**labels,'a224.diagnostic':NAME},'CONTAINER_IDENTITY')
 require(v[6] is True and v[7]=='none' and v[8]==2000000000 and v[9]==1073741824 and v[10]==256 and v[11]==['ALL'] and v[12] in [['no-new-privileges'],['no-new-privileges:true']] and v[13]==SLEEP and v[16]==0,'CONTAINER_SCOPE')
 expected={('/tmp',str(ROOT)),('/run/a112',str(ROOT)),('/diagnostic',str(CLASSES))};mounts=v[5]
 require(len(mounts)==3 and {(x['Destination'],x['Source']) for x in mounts}==expected and all(x['Type']=='bind' and x['RW'] is False for x in mounts),'MOUNT_IDENTITY')
 return {'id':cid,'state':v[14],'startedAt':v[15],'mounts':sorted(mounts,key=lambda x:x['Destination']),'scopeAccepted':True}
def project(raw):
 require(len(raw)<=1024,'FINITE_LIMIT');v=json.loads(raw)
 require(type(v) is dict and set(v)=={'kind','stage','outcome','bytes','charCount','readAttempted','stable','metadataValid'} and v['kind']=='A220_OWNER_READ_DIAGNOSTIC','FINITE_SHAPE')
 require(v['stage'] in ['INPUT','BOUNDARY','OWNER_READ','POST_READ','COMPLETE','UNCLASSIFIED'])
 require(v['outcome'] in ['READ_OK','NO_SUCH_FILE','ACCESS_DENIED','MALFORMED_UTF8','UNMAPPABLE_UTF8','NOT_DIRECTORY','FILESYSTEM_LOOP','FILESYSTEM_IO','OTHER_IO','SECURITY','UNCLASSIFIED','BOUNDARY_REFUSED','CHANGED_DURING_READ'])
 for k in ['bytes','charCount']:require(v[k] is None or type(v[k]) is int and 0<=v[k]<=1048576)
 for k in ['readAttempted','stable','metadataValid']:require(type(v[k]) is bool)
 if v['outcome']=='READ_OK':require(v['stage']=='COMPLETE' and v['bytes']==v['charCount']==COUNT and all(v[k] is True for k in ['readAttempted','stable','metadataValid']),'READ_OK_REQUIREMENTS')
 return v
def run():
 fixed();b=c.read(E/'BASELINE.json');review=c.read(E/'SOURCE-REVIEW.json')
 require(review['actualRunApproved'] is True and review['openP1']==review['openP2']==0 and review['sourcePin']==c.pin(Path(__file__)) and review['taskPin']==c.pin(F/'TASK.json') and review['baselinePin']==c.pin(E/'BASELINE.json'),'REVIEW_BINDING')
 require(pins()==b['pins'] and c.protection().inventory()==b['inventory'] and not os.path.lexists(ROOT),'FRESH_BASELINE')
 c.put(E/'ATTEMPT.json',{'task':TASK['task'],'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourcePin':c.pin(Path(__file__)),'reviewPin':c.pin(E/'SOURCE-REVIEW.json'),'attempts':1,'ERPBusinessRuns':0})
 start=time.monotonic();cid=None;identity=None;first=None;cleanup=[];counts={};observations=[];lastOwner=None;parents={};closed=False;removed=False;hostRemoved=False
 def publish(revision):
  nonlocal lastOwner
  require(all(metadata(p)==m for p,m in parents.items() if p!=LOCK),'PARENT_IDENTITY')
  if lastOwner is not None:require(metadata(OWNER)==lastOwner,'SYNTHETIC_FILE_DRIFT')
  pending=LOCK/('owner-'+str(revision)+'.pending');fd=os.open(pending,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
  with os.fdopen(fd,'wb') as out:out.write(b'A'*COUNT);out.flush();os.fsync(out.fileno())
  os.rename(pending,OWNER);fd=os.open(LOCK,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
  try:os.fsync(fd)
  finally:os.close(fd)
  lastOwner=metadata(OWNER)
 def observe(revision):
  require(time.monotonic()-start<90,'SAMPLE_DEADLINE');before=metadata(OWNER);x=c.docker('exec',cid,*JAVA)
  require(x.returncode in (0,1) and not x.stderr,'GUEST_PROCESS_CLOSURE_OR_STDERR');v=project(x.stdout);require((x.returncode==0)==(v['outcome']=='READ_OK'),'GUEST_EXIT_BINDING')
  stable=metadata(OWNER)==before==lastOwner;require(stable,'HOST_FILE_CHANGED_DURING_GUEST_READ')
  row={'revision':revision,'hostPublicationCompletedBeforeGuestStart':True,'hostFileStableAcrossGuestRead':stable,'guest':v};observations.append(row);counts[v['outcome']]=counts.get(v['outcome'],0)+1
  return row
 try:
  ROOT.mkdir(mode=0o700);LOCK.mkdir(mode=0o700);(LOCK/'private').mkdir(mode=0o700)
  parents={p:metadata(p) for p in [ROOT,LOCK,LOCK/'private']};publish(0)
  # ROOT's directory mtime changed only when LOCK was created; subsequent writes stay inside LOCK.
  x=c.docker('create','--pull=never','--name',NAME,'--label','a224.diagnostic='+NAME,'--network','none','--user','501','--cpus','2','--memory','1g','--pids-limit','256','--security-opt','no-new-privileges','--cap-drop','ALL','--read-only','--mount',f'type=bind,source={ROOT},target=/tmp,readonly','--mount',f'type=bind,source={ROOT},target=/run/a112,readonly','--mount',f'type=bind,source={CLASSES},target=/diagnostic,readonly',IMAGE,*SLEEP)
  require(x.returncode==0 and not x.stderr and re.fullmatch(rb'[a-f0-9]{64}\n?',x.stdout),'CREATE_UNCERTAIN');cid=x.stdout.decode().strip();require(inspect(cid,b['imageLabels'])['state']=='created')
  c.put(E/'CREATED.json',{'id':cid,'name':NAME,'image':IMAGE,'network':'none','newVolumes':0,'newNetworks':0})
  require(c.checked(c.docker('start',cid))==cid);identity=inspect(cid,b['imageLabels']);require(identity['state']=='running')
  row=observe(0)
  if row['guest']['outcome']!='READ_OK':first={'phase':'INITIAL_FIXED_FILE_READ','code':row['guest']['outcome'],'observation':row}
  else:
   for revision in range(1,101):
    publish(revision);row=observe(revision)
    if row['guest']['outcome']!='READ_OK':first={'phase':'POST_ATOMIC_PUBLICATION_READ','code':row['guest']['outcome'],'observation':row};break
  if first:c.put(E/'FIRST-OBSERVED-DIFFERENCE.json',first)
  require(inspect(cid,b['imageLabels'])==identity,'POST_SAMPLE_IDENTITY')
 except BaseException as error:
  if first is None:first={'phase':'DIAGNOSTIC_DRIVER','code':str(error) if type(error) is RuntimeError and re.fullmatch('[A-Z_]{1,80}',str(error)) else 'DRIVER_REFUSED'}
  if not (E/'FIRST-OBSERVED-DIFFERENCE.json').exists():c.put(E/'FIRST-OBSERVED-DIFFERENCE.json',first)
 finally:
  if cid:
   try:
    current=inspect(cid,b['imageLabels']);require(current['state']=='running' and (identity is None or current==identity),'PRECLEAN_IDENTITY')
    require(c.checked(c.docker('stop','--time','2',cid))==cid);stopped=inspect(cid,b['imageLabels']);require(stopped['state']=='exited' and stopped['startedAt']==current['startedAt'],'POSTSTOP_IDENTITY');closed=True
    require(c.checked(c.docker('rm',cid))==cid);removed=True
   except BaseException:cleanup.append({'phase':'EXACT_CONTAINER','code':'CLEANUP_UNPROVEN'})
  try:
   require(removed and lastOwner is not None and metadata(OWNER)==lastOwner and all(metadata(p)==m for p,m in parents.items() if p!=LOCK),'HOST_CLEANUP_IDENTITY')
   require(set(x.name for x in LOCK.iterdir())=={'private','owner.json'} and not list((LOCK/'private').iterdir()))
   OWNER.unlink();(LOCK/'private').rmdir();LOCK.rmdir();ROOT.rmdir();hostRemoved=True
  except BaseException:cleanup.append({'phase':'EXACT_SYNTHETIC_HOST_FILES','code':'CLEANUP_UNPROVEN'})
 post=None
 try:
  p=c.protection();original=p.original();iv=p.inventory();require(iv==b['inventory'] and pins()==b['pins'],'POSTFLIGHT_DRIFT');post={'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'inventory':iv,'counts':{k:len(v) for k,v in iv.items()},'inventoryExactlyBaseline':True,'original':original,'originalProjectWritten':False,'oldUnknownScenesChanged':False};c.put(E/'POSTFLIGHT.json',post)
 except BaseException:cleanup.append({'phase':'POSTFLIGHT','code':'POSTFLIGHT_UNPROVEN'})
 reproduced=first is not None and first.get('phase')=='POST_ATOMIC_PUBLICATION_READ' and first.get('code')=='NO_SUCH_FILE'
 status='ATOMIC_PUBLICATION_GUEST_LOOKUP_FAILURE_REPRODUCED' if reproduced else 'NO_REPRO_IN_BOUNDED_SAMPLE' if first is None and len(observations)==101 and not cleanup else 'UNKNOWN'
 out={'task':TASK['task'],'status':status,'elapsedSeconds':time.monotonic()-start,'firstObservedDifference':first,'cleanupErrors':cleanup,'counts':counts,'observations':observations,'baselineSuccessful':bool(observations and observations[0]['guest']['outcome']=='READ_OK'),'diagnosticContainerClosed':closed,'diagnosticContainerRemoved':removed,'syntheticHostFilesRemoved':hostRemoved,'postflightVerified':post is not None,'sameHistoricalErpCauseProven':False,'contentFreshnessProven':False,'guardSchemaOrCasProven':False,'ERPBusinessRuns':0,'wholeOrdinalAccepted':False,'rawPrivateReadsOrExports':False,'businessRetryApproved':False}
 c.put(E/'RESULT.json',out);print(json.dumps({k:out[k] for k in ['task','status','elapsedSeconds','firstObservedDifference','cleanupErrors','counts','diagnosticContainerRemoved','syntheticHostFilesRemoved','wholeOrdinalAccepted']}))
def main():
 os.umask(0o077);require(len(sys.argv)==2 and sys.argv[1] in ('baseline','run'))
 {'baseline':baseline,'run':run}[sys.argv[1]]()
if __name__=='__main__':main()

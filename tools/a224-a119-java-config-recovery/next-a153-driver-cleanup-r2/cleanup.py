"""Exact cleanup of one retained A153 provisioning failure. No creation/start/SQL."""
import datetime,hashlib,importlib.util,json,os,pathlib,re,stat,sys
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery';P=T/'next-a153-driver-cleanup-r2'
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-driver-cleanup-20261021-1939')
OLD=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-combined-20261021-1813')
RUN='bf20d749543d487080e15f728c3e292e';OWNER='a153-'+RUN
PRODUCER=T/'next-a153-combined-r1/stage/scripts/a153-native-owner.mjs'
PRODUCER_SHA='c67d6dd9c48108cd1453ba01874d0f02041e78fc6288d2f3775805b21ff62d99'
CID='4d601840d9fcbd724d215b1651fb1c2d462906cb8b9fe1478c6e773a1b459ce6'
NET='2e3fc1008f526db59df3f38ff96937241e00dbee761a6220fc2b1783eb7f79ea'
ROOTS=[pathlib.Path('/private/tmp/a153-'+RUN),pathlib.Path('/private/tmp/a153-evidence-'+RUN)]
def load(name,q):
 s=importlib.util.spec_from_file_location(name,q);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
u=load('a153_cleanup_existing_utilities',T/'next-a142-execution-r5/launch.py')
p=load('a153_cleanup_original_protection',R/'tools/a224-a119-java-fresh/protection.py')
def need(v,c):
 if not v:raise RuntimeError(c)
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def read(q):return u.json_read(pathlib.Path(q))
def put(q,v):u.put(pathlib.Path(q),v)
def sha(b):return hashlib.sha256(b).hexdigest()
def digest(v):return sha(json.dumps(v,sort_keys=True,separators=(',',':')).encode())
def docker(args):
 need(p.checked([p.DOCKER,'--host',p.SOCKET,'info','--format','{{.ID}}'])==p.DAEMON,'A153_CLEANUP_DAEMON_DRIFT')
 r=p.command([p.DOCKER,'--host',p.SOCKET,*args]);need(r.returncode==0,'A153_CLEANUP_DOCKER_OPERATION_FAILED');return r.stdout.strip()
def inspect(kind,key):
 # Own container ENV is used only inside expected-byte reconstruction. It is
 # removed before any projection, snapshot, receipt, exception or console write.
 args=['inspect',key] if kind=='container' else [kind,'inspect',key]
 v=json.loads(docker(args));need(len(v)==1,'A153_CLEANUP_INSPECT_COUNT');return v[0]
def signature(s):return {k:getattr(s,'st_'+k) for k in ['dev','ino','uid','gid','mode','nlink','size','mtime_ns','ctime_ns','birthtime']}
def regular(q):
 q=pathlib.Path(q);s=q.lstat();need(stat.S_ISREG(s.st_mode) and not q.is_symlink() and q.resolve()==q and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1 and s.st_size<32768,'A153_CLEANUP_PRIVATE_FILE_IDENTITY')
 fd=os.open(q,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  need(signature(os.fstat(fd))==signature(s),'A153_CLEANUP_FILE_OPEN_CHANGED');b=os.read(fd,32769);need(len(b)==s.st_size and signature(os.fstat(fd))==signature(s)==signature(q.lstat()),'A153_CLEANUP_FILE_READ_CHANGED')
 finally:os.close(fd)
 return b,{'path':str(q),**signature(s),'sha256':sha(b)}
def directory(q):
 s=q.lstat();need(q.resolve()==q and not q.is_symlink() and stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700,'A153_CLEANUP_DIRECTORY_IDENTITY');return {'path':str(q),'dev':s.st_dev,'ino':s.st_ino,'uid':s.st_uid,'mode':s.st_mode}
def public_container(raw):
 return {k:raw[k] for k in ['Id','Name','Image','Created','State','HostConfig','Mounts','NetworkSettings']}|{'Config':{k:v for k,v in raw['Config'].items() if k!='Env'}}
def network_identity(v):return {k:x for k,x in v.items() if k!='Containers'}
def consumers(volume):return sorted(docker(['ps','-aq','--no-trunc','--filter','volume='+volume]).split())
def containers_on_network():
 ids=docker(['ps','-aq','--no-trunc']).split()
 if not ids:return []
 # This projection never requests Config.Env or arbitrary process arguments.
 template='{{.Id}}\t{{.HostConfig.NetworkMode}}\t{{json .NetworkSettings.Networks}}'
 lines=docker(['inspect',*ids,'--format',template]).splitlines();out=[]
 for line in lines:
  cid,mode,networks=line.split('\t',2)
  if mode in [NET,OWNER+'-net'] or any(name==OWNER+'-net' or n.get('NetworkID')==NET for name,n in (json.loads(networks) or {}).items()):out.append(cid)
 return sorted(out)
def absence_and_ports():
 out=[]
 for port in [54281,63281,19280,16280,16281]:
  r=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(port),'-sTCP:LISTEN','-Fp']);need(r.returncode in [0,1],'A153_CLEANUP_PORT_UNKNOWN');need(r.returncode==1 and not r.stdout.strip(),'A153_CLEANUP_PORT_BUSY');out.append(port)
 for root in ROOTS:
  r=p.command(['/usr/sbin/lsof','-nP','+D',str(root)]);need(r.returncode==1 and not r.stdout.strip(),'A153_CLEANUP_LIVE_PRIVATE_HANDLES')
 return out
def expected_properties(source,raw):
 entries=raw['Config'].get('Env',[]);keys=[s.split('=',1)[0] for s in entries]
 need(len(keys)==len(set(keys)),'A153_CLEANUP_ENV_AMBIGUOUS');env=dict(s.split('=',1) for s in entries)
 need(env.get('POSTGRES_USER')=='jdy' and env.get('POSTGRES_DB')=='postgres' and re.fullmatch('[A-Za-z0-9_-]{43}',env.get('POSTGRES_PASSWORD','')),'A153_CLEANUP_CREATION_ENV_WITNESS')
 match=re.search(r'const expectedProperties=Object.entries\(\{([\s\S]*?)\}\).map\(\(\[k,v\]\)=>',source);need(match is not None,'A153_CLEANUP_FROZEN_PRODUCER_TEMPLATE')
 out={}
 for phase in ['fault','formal']:
  token=RUN[:12]+'_'+sha((RUN+':'+phase).encode())[:12]
  variables={'jdbcUrl':'jdbc:postgresql://'+OWNER+'-pg:5432/jdy_a208_fresh_'+token,'pgName':OWNER+'-pg','redisName':OWNER+'-redis','initial.POSTGRES_PASSWORD':env['POSTGRES_PASSWORD'],'identity.backendFingerprint':'113e9427c061eb0217c9134c5d902f82200dea91ce0b66b4abfafe4ede797551'}
  lines=[]
  for item in match[1].split(','):
   m=re.fullmatch(r"\s*'([^']+)'\s*:\s*(.+?)\s*",item);need(m is not None,'A153_CLEANUP_TEMPLATE_PAIR');key,value=m.groups()
   if value.startswith("'") and value.endswith("'"):value=value[1:-1]
   elif value.startswith('`') and value.endswith('`'):value=value[1:-1].replace('${phaseToken(phase)}',token);need('${' not in value,'A153_CLEANUP_TEMPLATE_EXPRESSION')
   else:need(value in variables,'A153_CLEANUP_TEMPLATE_VARIABLE');value=variables[value]
   lines.append(key+'='+value)
  out[phase]=('\n'.join(lines)+'\n').encode()
 return out
def prepare():
 need(u.pin(PRODUCER)['sha256']==PRODUCER_SHA,'A153_CLEANUP_ORIGINAL_PRODUCER_CHANGED')
 need(not (F/'CLEANUP-SNAPSHOT.json').exists(),'A153_CLEANUP_SNAPSHOT_EXISTS')
 oldpost=read(OLD/'evidence/POSTFLIGHT.json');initial=read(F/'evidence/READONLY-BASELINE.json');life=read(OLD/'evidence/PROCESS-CLOSURE.json')['lifecycle']
 need(life['closed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'A153_CLEANUP_ORIGINAL_PROCESS_OPEN')
 original=p.original();inv=p.inventory();need(inv==oldpost['inventory']==initial['inventory'],'A153_CLEANUP_BASELINE_DRIFT');ports=absence_and_ports()
 dirs=[]
 for root in ROOTS:
  d=directory(root);oldmeta=next(r for r in oldpost['temporaryDirectoryMetadata'] if r['path']==str(root));need(d['dev']==oldmeta['dev'] and d['ino']==oldmeta['ino'],'A153_CLEANUP_ORIGINAL_DIRECTORY_CHANGED')
  dirs.extend(directory(q) for q in [root,*sorted(q for q in root.rglob('*') if q.is_dir())])
 raw=inspect('container',CID);need(raw['Id']==CID and raw['Name']=='/'+OWNER+'-pg' and raw['Image']=='sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171' and raw['Config']['Labels']=={'a224.owner':OWNER},'A153_CLEANUP_CID_IMAGE_OWNER')
 created=datetime.datetime.fromisoformat(raw['Created'].replace('Z','+00:00')).timestamp()
 need(life['startedNs']/1e9<=created<=life['endedNs']/1e9 and raw['State']['Status']=='created' and raw['State']['Running'] is False and raw['State']['StartedAt']=='0001-01-01T00:00:00Z' and raw['HostConfig']['NetworkMode']==NET,'A153_CLEANUP_UNSTARTED_IDENTITY')
 pub=public_container(raw);expected_files=expected_properties(u.read(T/'next-a153-combined-r1/stage/scripts/a153-native-owner.mjs').decode(),raw);raw=None
 network=inspect('network',NET);need(network['Id']==NET and network['Name']==OWNER+'-net' and network['Labels']=={'a224.owner':OWNER} and set(network['Containers'])<={CID} and containers_on_network()==[CID],'A153_CLEANUP_NETWORK_OWNERSHIP')
 volumes=[inspect('volume',OWNER+'-'+name) for name in ['pgdata','redisdata']]
 need(all(v['Name']==OWNER+'-'+name and v['Labels']=={'a224.owner':OWNER} and consumers(v['Name'])==([CID] if name=='pgdata' else []) for name,v in zip(['pgdata','redisdata'],volumes)),'A153_CLEANUP_VOLUME_REFERENCES')
 source=u.read(T/'next-a153-combined-r1/stage/scripts/a153-native-owner.mjs').decode();b=re.search(r"bootstrap:'([^']*)',initializedActors:\[\]",source);need(b is not None,'A153_CLEANUP_INITIALIZATION_PRODUCER')
 expected_files['initialization']= (json.dumps({'runId':RUN,'bootstrap':b.group(1),'initializedActors':[]},separators=(',',':'))+'\n').encode()
 journal=read(OLD/'evidence/RETAINED-ALLOCATION-PUBLIC-SUMMARY.json')['journalProjections'];jmap={str(ROOTS[0]/'journal'/row['journalFile']):row for row in journal}
 target_log=ROOTS[1]/'verification/logs'/('a153-'+RUN+'-native-cleanup.json');old_cleanup=read(OLD/'evidence/OUTER-RESULT.json')['records'][0]['result']['nativeCleanup']
 expected_paths=set(jmap)|{str(ROOTS[0]/'fault.properties'),str(ROOTS[0]/'formal.properties'),str(ROOTS[0]/'private/initialization.json'),str(target_log)}
 actual_paths={str(q) for root in ROOTS for q in root.rglob('*') if not q.is_dir()};need(actual_paths==expected_paths,'A153_CLEANUP_UNEXPECTED_FILE')
 files=[];preserve=F/'evidence/retained-journal';preserve.mkdir(mode=0o700)
 for path in sorted(expected_paths):
  q=pathlib.Path(path);body,pin=regular(q);need(life['startedNs']/1e9<=pin['birthtime']<=life['endedNs']/1e9 and life['startedNs']<=pin['mtime_ns']<=life['endedNs'] and life['startedNs']<=pin['ctime_ns']<=life['endedNs'],'A153_CLEANUP_ORIGINAL_FILE_TIME_WINDOW')
  original_meta=next(r for r in initial['metadata'] if r['path']==path);need(all(pin[k]==original_meta[k if k not in ['mtime_ns','ctime_ns'] else {'mtime_ns':'mtimeNs','ctime_ns':'ctimeNs'}[k]] for k in ['dev','ino','uid','nlink','mtime_ns','ctime_ns']),'A153_CLEANUP_CURRENT_FILE_CHANGED')
  if path in jmap:
   need(pin['sha256']==jmap[path]['sha256'] and len(body)==jmap[path]['bytes'],'A153_CLEANUP_ORIGINAL_JOURNAL_CHANGED');target=preserve/q.name
  elif q==target_log:need(json.loads(body)==old_cleanup,'A153_CLEANUP_ORIGINAL_FAILURE_LOG_CHANGED');target=F/'evidence/ORIGINAL-NATIVE-CLEANUP-UNCHANGED.json'
  else:
   key='initialization' if q.name=='initialization.json' else q.stem;need(body==expected_files[key],'A153_CLEANUP_PRODUCER_BYTES_MISMATCH');target=None
  if target:
   fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
   with os.fdopen(fd,'wb') as stream:stream.write(body);stream.flush();os.fsync(stream.fileno())
   need(sha(u.read(target))==pin['sha256'],'A153_CLEANUP_PRESERVED_COPY_MISMATCH')
  files.append(pin)
 # No secret values or raw ENV leave this function.
 expected_files=None
 snapshot={'task':'A153_DRIVER_CLEANUP','runId':RUN,'at':now(),'container':pub,'containerSha256':digest(pub),'network':network_identity(network),'networkSha256':digest(network_identity(network)),'volumes':volumes,'volumeSha256':[digest(v) for v in volumes],'files':files,'directories':dirs,'inventoryBefore':inv,'inventoryExpectedAfter':read(OLD/'evidence/NATIVE-BASELINE-R2.json')['inventory'],'portsClosed':ports,'producerOriginalCapturedFilePinsAvailable':False,'expectedPropertyBytesIndependentlyReconstructed':True,'witness':'Exact original immutable CID creation ENV plus frozen P15 producer; original birth/mtime/ctime window and directory dev/ino; fresh file identity/hash retained for concurrent-change checks','initializationExpectedBytesReconstructed':True,'eightOriginalJournalsPreserved':True,'originalFailureCleanupReceiptPreserved':True,'credentialValuesExported':False,**original}
 put(F/'CLEANUP-SNAPSHOT.json',snapshot);put(F/'evidence/READONLY-CONTAINER-PROJECTION.json',[pub]);print(json.dumps({'status':'READONLY_CLEANUP_IDENTITY_PREPARED','files':len(files),'directories':len(dirs),'expectedPropertyBytesMatch':True,'originalCapturedPinsFound':False,'nativeWrites':0}))
def check_sources():
 need(u.pin(PRODUCER)['sha256']==PRODUCER_SHA,'A153_CLEANUP_ORIGINAL_PRODUCER_CHANGED')
 freeze=read(F/'CLEANUP-SOURCE-FREEZE.json')
 for pin in freeze['files']:u.check_pin(pin)
 review=read(F/'evidence/CLEANUP-ADMISSION-REVIEW.json')
 need(review['cleanupApproved'] is True and review['openP1']==review['openP2']==0 and review['sourceFreezePin']==u.pin(F/'CLEANUP-SOURCE-FREEZE.json') and review['snapshotPin']==u.pin(F/'CLEANUP-SNAPSHOT.json'),'A153_CLEANUP_REVIEW_REQUIRED')
def guard_files(s):
 expected_dirs={str(ROOTS[0]/x) for x in ['', 'journal','control','tmp','private','private/fault','private/formal']}|{str(ROOTS[1]/x) for x in ['', 'verification','verification/logs']}
 need({d['path'] for d in s['directories']}==expected_dirs,'A153_CLEANUP_DIRECTORY_SET')
 for row in s['directories']:need(directory(pathlib.Path(row['path']))==row,'A153_CLEANUP_DIRECTORY_DRIFT')
 for row in s['files']:need(regular(row['path'])[1]==row,'A153_CLEANUP_FILE_DRIFT')
 actual={str(q) for root in ROOTS for q in root.rglob('*')};expected={r['path'] for r in s['files']+s['directories'] if pathlib.Path(r['path']) not in ROOTS};need(actual==expected,'A153_CLEANUP_TREE_DRIFT')
def guard_resources(s):
 need(digest(public_container(inspect('container',CID)))==s['containerSha256'],'A153_CLEANUP_CONTAINER_DRIFT')
 n=inspect('network',NET);need(digest(network_identity(n))==s['networkSha256'] and set(n['Containers'])<={CID} and containers_on_network()==[CID],'A153_CLEANUP_NETWORK_DRIFT')
 for v,h in zip(s['volumes'],s['volumeSha256']):need(digest(inspect('volume',v['Name']))==h,'A153_CLEANUP_VOLUME_DRIFT')
 need(consumers(OWNER+'-pgdata')==[CID] and consumers(OWNER+'-redisdata')==[],'A153_CLEANUP_VOLUME_REFERENCE_DRIFT')
def ready():
 check_sources();s=read(F/'CLEANUP-SNAPSHOT.json');need(p.inventory()==s['inventoryBefore'],'A153_CLEANUP_INVENTORY_DRIFT');guard_files(s);guard_resources(s);absence_and_ports()
 need(not (F/'CLEANUP-ATTEMPT.json').exists(),'A153_CLEANUP_ATTEMPT_USED');put(F/'CLEANUP-READY.json',{'runId':RUN,'at':now(),'status':'CODEX_READY','nativeWrites':0});print('{"status":"CLEANUP_READY","formalRuns":0}')
def remove_verified_file(row,parentfd,parent,close_errors):
 q=pathlib.Path(row['path'])
 need(directory(q.parent)==parent and os.fstat(parentfd).st_dev==parent['dev'] and os.fstat(parentfd).st_ino==parent['ino'],'A153_CLEANUP_PARENT_DRIFT')
 fd=os.open(q.name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=parentfd)
 try:
  before=os.fstat(fd);need(signature(before)=={k:row[k] for k in signature(before)},'A153_CLEANUP_FILE_DRIFT')
  body=os.read(fd,32769);need(sha(body)==row['sha256'] and len(body)==row['size'] and signature(os.fstat(fd))==signature(before)==signature(os.stat(q.name,dir_fd=parentfd,follow_symlinks=False)),'A153_CLEANUP_FILE_DRIFT')
  need(directory(q.parent)==parent and os.fstat(parentfd).st_ino==parent['ino'],'A153_CLEANUP_PARENT_DRIFT')
  os.unlink(q.name,dir_fd=parentfd);after=os.fstat(fd);need(after.st_nlink==0 and all(getattr(after,'st_'+k)==getattr(before,'st_'+k) for k in ['dev','ino','uid','gid','mode','size','mtime_ns']),'A153_CLEANUP_UNLINK_FD_IDENTITY_UNPROVEN')
  try:os.stat(q.name,dir_fd=parentfd,follow_symlinks=False);need(False,'A153_CLEANUP_FILE_REPLACED')
  except FileNotFoundError:pass
  need(directory(q.parent)==parent and os.fstat(parentfd).st_ino==parent['ino'],'A153_CLEANUP_PARENT_DRIFT');return str(q)
 finally:
  try:os.close(fd)
  except OSError:close_errors.append({'stage':'PRIVATE_FILE_FD_CLOSE','code':'A153_CLEANUP_FD_CLOSE_FAILED'})
def execute():
 check_sources();s=read(F/'CLEANUP-SNAPSHOT.json');r=read(F/'CLEANUP-READY.json');age=(datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(r['at'])).total_seconds();need(r['runId']==RUN and r['status']=='CODEX_READY' and 0<=age<=120,'A153_CLEANUP_READY_EXPIRED')
 need(p.inventory()==s['inventoryBefore'],'A153_CLEANUP_INVENTORY_DRIFT');guard_files(s);guard_resources(s);absence_and_ports();put(F/'CLEANUP-ATTEMPT.json',{'task':'A153_DRIVER_CLEANUP','runId':RUN,'at':now(),'attempts':1,'automaticRetry':False})
 steps=[];removed=[];fds={};close_errors=[]
 def step(name):steps.append({'stage':name,'at':now()});put(F/'evidence'/('CLEANUP-STEP-'+str(len(steps)).zfill(2)+'.json'),steps[-1])
 try:
  need(digest(public_container(inspect('container',CID)))==s['containerSha256'],'A153_CLEANUP_CONTAINER_DRIFT');need(docker(['rm',CID])==CID,'A153_CLEANUP_CONTAINER_REMOVE_RESULT');need(CID not in docker(['ps','-aq','--no-trunc']).split(),'A153_CLEANUP_CONTAINER_REMAINS');step('EXACT_UNSTARTED_CONTAINER_ABSENT')
  for v,h in zip(s['volumes'],s['volumeSha256']):
   need(digest(inspect('volume',v['Name']))==h and consumers(v['Name'])==[],'A153_CLEANUP_VOLUME_DRIFT');need(docker(['volume','rm',v['Name']])==v['Name'],'A153_CLEANUP_VOLUME_REMOVE_RESULT');need(v['Name'] not in docker(['volume','ls','-q']).split(),'A153_CLEANUP_VOLUME_REMAINS');step('EXACT_VOLUME_ABSENT_'+v['Name'].rsplit('-',1)[1].upper())
  n=inspect('network',NET);need(digest(network_identity(n))==s['networkSha256'] and not n['Containers'] and containers_on_network()==[],'A153_CLEANUP_NETWORK_DRIFT');need(docker(['network','rm',NET])==NET,'A153_CLEANUP_NETWORK_REMOVE_RESULT');need(NET not in docker(['network','ls','-q','--no-trunc']).split(),'A153_CLEANUP_NETWORK_REMAINS');step('EXACT_NETWORK_ABSENT')
  need(p.inventory()==s['inventoryExpectedAfter'],'A153_CLEANUP_OLD_RESOURCES_CHANGED');guard_files(s);absence_and_ports()
  tmpfd=os.open('/private/tmp',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);fds['/private/tmp']=tmpfd
  for row in s['directories']:
   q=pathlib.Path(row['path']);fd=os.open(q,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);st=os.fstat(fd);need(st.st_dev==row['dev'] and st.st_ino==row['ino'],'A153_CLEANUP_DIRECTORY_OPEN_DRIFT');fds[str(q)]=fd
  for row in s['files']:
   q=pathlib.Path(row['path']);parent=next(d for d in s['directories'] if d['path']==str(q.parent));removed.append(remove_verified_file(row,fds[str(q.parent)],parent,close_errors))
  for row in sorted(s['directories'],key=lambda r:len(pathlib.Path(r['path']).parts),reverse=True):
   q=pathlib.Path(row['path']);need(directory(q)==row and not list(q.iterdir()),'A153_CLEANUP_DIRECTORY_NOT_EXACT_EMPTY');os.rmdir(q.name,dir_fd=fds[str(q.parent)]);need(not os.path.lexists(q),'A153_CLEANUP_DIRECTORY_REPLACED')
  step('ALL_EXACT_PRIVATE_INPUTS_AND_TEMPORARY_DIRECTORIES_ABSENT')
  original=p.original();inv=p.inventory();need(inv==s['inventoryExpectedAfter'],'A153_CLEANUP_FINAL_BASELINE_DRIFT')
  for port in s['portsClosed']:
   r=p.command(['/usr/sbin/lsof','-nP','-iTCP:'+str(port),'-sTCP:LISTEN','-Fp']);need(r.returncode==1 and not r.stdout.strip(),'A153_CLEANUP_FINAL_PORT_BUSY')
  out={'task':'A153_DRIVER_CLEANUP','runId':RUN,'at':now(),'ok':True,'cleanupComplete':True,'firstFailure':None,'steps':steps,'removedFiles':len(removed),'privateInputsRemoved':3,'journalCopiesPreserved':8,'originalFailureCleanupReceiptPreserved':True,'exactDockerResourcesRemoved':{'containers':1,'volumes':2,'networks':1},'inventoryExactlyOldBaseline':True,'counts':{k:len(v) for k,v in inv.items()},'portsClosed':s['portsClosed'],'originalFailureRecordsModified':False,'threeUnknownPreserved':True,'formalRuns':0,'nativeRuntimeStarts':0,'newResources':0,'credentialValuesExported':False,**original}
 except BaseException as error:
  code=str(error) if re.fullmatch('A153_CLEANUP_[A-Z_]{1,90}',str(error)) else 'A153_CLEANUP_OPERATION_UNKNOWN';out={'task':'A153_DRIVER_CLEANUP','runId':RUN,'at':now(),'ok':False,'cleanupComplete':False,'firstFailure':{'stage':'EXACT_CLEANUP','code':code},'steps':steps,'removedFiles':len(removed),'retainRemaining':True,'automaticRetry':False,'formalRuns':0,'credentialValuesExported':False}
 finally:
  for fd in fds.values():
   try:os.close(fd)
   except OSError:close_errors.append({'stage':'DIRECTORY_FD_CLOSE','code':'A153_CLEANUP_FD_CLOSE_FAILED'})
 out['cleanupErrors']=close_errors
 if close_errors:
  if out['firstFailure'] is None:out['firstFailure']={'stage':'FD_CLOSE','code':'A153_CLEANUP_FD_CLOSE_FAILED'}
  out['ok']=False;out['cleanupComplete']=False
 put(F/'evidence/CLEANUP-RESULT.json',out);print(json.dumps({k:out[k] for k in ['task','ok','cleanupComplete','firstFailure']}))
 return out['ok']
if __name__=='__main__':
 os.umask(0o077);need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==2,'A153_CLEANUP_ISOLATED_ENTRY')
 try:
  result={'prepare':prepare,'ready':ready,'execute':execute}[sys.argv[1]]()
  if sys.argv[1]=='execute' and result is not True:sys.exit(1)
 except SystemExit:raise
 except BaseException as error:
  code=str(error) if re.fullmatch('A153_CLEANUP_[A-Z_]{1,90}',str(error)) else 'A153_CLEANUP_REFUSED'
  print(json.dumps({'task':'A153_DRIVER_CLEANUP','status':'REFUSED_BEFORE_OR_OUTSIDE_CLEANUP','code':code,'credentialValuesExported':False}));sys.exit(1)

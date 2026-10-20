import pathlib,json,hashlib,subprocess,selectors,time,os,datetime
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a220-low-r-closure-20261020-1422');E=F/'evidence';OUT=E/'OWNER-REJECTION-LOG-PROJECTION.json';assert not OUT.exists()
CID='eaf7dce9353c602557602b1cfcd65eea051b775025513d1eb5fba574449d1a52';PREFIX='Regression fixture control metadata was rejected: ';LIMIT=1048576
fixed={'regression suite owner private path is invalid':'PRIVATE_PATH_INVALID','regression control directory is not private':'DIRECTORY_NOT_PRIVATE','regression control file is not one private inode':'FILE_NOT_PRIVATE','regression control file changed before read':'FILE_CHANGED_BEFORE_READ','regression control file read was incomplete':'FILE_INCOMPLETE','regression control file changed during read':'FILE_CHANGED_DURING_READ'}
outer=json.loads((F/'execution/full/evidence/A220-OUTER-RESULT.json').read_bytes());life=outer['lifecycle'];assert life['closed'] and life['exitCode']==1 and outer['runId']=='78047989044528c844abe7cb1580d566'
iso=lambda n:datetime.datetime.fromtimestamp(n/1e9,datetime.timezone.utc).isoformat()
argv=['/opt/homebrew/Cellar/docker/29.6.0/bin/docker','--host','unix:///Users/linzhenyue/.docker/run/docker.sock','logs','--timestamps','--tail','300','--since',iso(life['startedNs']),'--until',iso(life['endedNs']),CID]
attempt=E/'OWNER-REJECTION-LOG-ATTEMPT.json';fd=os.open(attempt,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
with os.fdopen(fd,'w') as f:json.dump({'runId':outer['runId'],'readerSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),'status':'CONSUMED_NO_AUTOMATIC_RETRY'},f);f.write('\n');f.flush();os.fsync(f.fileno())
dirfd=os.open(E,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try:os.fsync(dirfd)
finally:os.close(dirfd)
sel=selectors.DefaultSelector();proc=subprocess.Popen(argv,stdout=subprocess.PIPE,stderr=subprocess.PIPE);data={};total=0;reason=None;deadline=time.monotonic()+10
try:
 for name,stream in [('stdout',proc.stdout),('stderr',proc.stderr)]:sel.register(stream,selectors.EVENT_READ,name);data[name]=bytearray()
 while sel.get_map():
  if time.monotonic()>deadline:raise RuntimeError('TIME_BOUND')
  for key,_ in sel.select(min(.1,max(0,deadline-time.monotonic()))):
   if total>=LIMIT:raise RuntimeError('BYTE_BOUND_BEFORE_READ')
   b=os.read(key.fileobj.fileno(),min(65536,LIMIT-total))
   if not b:sel.unregister(key.fileobj);continue
   total+=len(b)
   if total>LIMIT:raise RuntimeError('BYTE_BOUND')
   data[key.data].extend(b)
 code=proc.wait(timeout=max(.1,deadline-time.monotonic()));assert code==0
except BaseException:
 reason='CLOSED_LOG_READ_UNPROVEN'
 if proc.poll() is None:proc.kill()
 proc.wait(timeout=2)
finally:
 sel.close();proc.stdout.close();proc.stderr.close()
counts={};decodeValid=True
if reason is None:
 try:
  for stream in data.values():
   for line in bytes(stream).decode('utf-8',errors='strict').splitlines():
    if PREFIX not in line:continue
    msg=line.split(PREFIX,1)[1].strip();category=fixed.get(msg)
    if category is None and msg.startswith('regression suite owner schema is invalid (fields=') and msg.endswith(')'):category='OWNER_SCHEMA_INVALID'
    if category is None and msg.startswith('Input length = ') and msg[len('Input length = '):].isdigit():category='DECODING_INPUT_LENGTH'
    if category is None:
     for prefix in ['/tmp/jdy-erp-regression-suite.lock','/run/a112/jdy-erp-regression-suite.lock']:
      if msg in [prefix,prefix+'/owner.json',prefix+'/private']:category='OWNED_PATH_IO_UNCLASSIFIED'
      for suffix,label in [(': Permission denied','OWNED_PATH_PERMISSION_DENIED'),(': No such file or directory','OWNED_PATH_MISSING'),(': Input/output error','OWNED_PATH_IO_ERROR'),(': Operation not permitted','OWNED_PATH_OPERATION_NOT_PERMITTED')]:
       if msg in [prefix+suffix,prefix+'/owner.json'+suffix,prefix+'/private'+suffix]:category=label
    category=category or 'UNCLASSIFIED_GUARD_METADATA_REJECTION';counts[category]=counts.get(category,0)+1
 except UnicodeError:decodeValid=False;counts={};reason='LOG_UTF8_UNPROVEN'
for stream in data.values():stream.clear()
d={'task':'A224_A220_LOW_R_CLOSURE','diagnostic':'FINITE_OWNED_GUARD_REJECTION_CLASSIFICATION','runId':outer['runId'],'containerId':CID,'argv':argv,'closed':proc.poll() is not None,'exitCode':proc.returncode,'collectionFailure':reason,'decodeValid':decodeValid,'capturedBytes':total,'maximumBytes':LIMIT,'maximumSeconds':10,'tailLinesLimit':300,'fixedRejectionCategories':counts,'rawLogsSavedOrExported':False,'ownerOrCapabilityOrCredentialsOrSqlRowsExported':False,'privateFilesRead':0,'oneOwnedOperationalLogWindowRead':1,'businessRequestsOrMutations':0,'absenceDoesNotDisproveFailure':True,'oldUnknownCleared':False}
fd=os.open(OUT,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
with os.fdopen(fd,'w') as f:json.dump(d,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
print(json.dumps(d))

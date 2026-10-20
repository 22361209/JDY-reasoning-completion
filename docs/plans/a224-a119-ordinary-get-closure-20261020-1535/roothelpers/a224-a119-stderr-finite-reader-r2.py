"""One fixed, reviewed A119 stderr classification. Never prints raw text."""
import datetime,hashlib,json,os,pathlib,re,stat
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-ordinary-get-closure-20261020-1535')
E=F/'execution/evidence';A=F/'execution/short';D=A/'admission'
P=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a119-ordinary-closure-r4')
SCOPE=E/'STDERR-FINITE-SCOPE-R2.json';REVIEW=E/'STDERR-FINITE-REVIEW-R2.json'
def require(v):
 if not v:raise RuntimeError('A119_FINITE_READER_REFUSED')
def signature(s):return tuple(getattr(s,k) for k in ['st_dev','st_ino','st_mode','st_uid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'])
def read(file,maximum,private=False,expectedSignature=None):
 file=pathlib.Path(file);before=file.lstat();require(file.resolve()==file and not file.is_symlink() and stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_uid==os.getuid() and before.st_size<=maximum)
 if private:require(stat.S_IMODE(before.st_mode)==0o600 and expectedSignature is not None and signature(before)==tuple(expectedSignature))
 fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
 try:
  require(signature(os.fstat(fd))==signature(before));out=b''
  while len(out)<before.st_size:
   chunk=os.read(fd,min(65536,before.st_size-len(out)));require(chunk);out+=chunk
  require(signature(os.fstat(fd))==signature(before)==signature(file.lstat()))
 finally:os.close(fd)
 return out
def pin(file):
 b=read(file,8*1024*1024);return {'path':str(file),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def public(file):return json.loads(read(file,8*1024*1024))
def put(file,value):
 fd=os.open(file,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 fd=os.open(file.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:os.fsync(fd)
 finally:os.close(fd)
def main():
 os.umask(0o077);scope=public(SCOPE);review=public(REVIEW)
 require(scope['task']=='A119_UI' and scope['runId']=='1221112fdf0048ba9c80ab05baaccf81' and scope['maximumBytes']==8192 and scope['maximumReads']==1)
 require(review['approved'] is True and review['openP1']==review['openP2']==0 and review['scopePin']==pin(SCOPE) and review['readerPin']==pin(pathlib.Path(__file__)))
 outer=public(D/'OUTER-RESULT.json');require(pin(D/'OUTER-RESULT.json')==scope['outerResultPin'])
 life=outer['lifecycle'];require(life['childClosed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'] and life['exitCode']==1)
 stream=A/'.private-a220-stderr';require(str(stream)==scope['streamPath']);before=stream.lstat();require(list(signature(before))==scope['streamSignature'] and life['startedNs']<=before.st_mtime_ns<=life['endedNs'])
 parent=A.lstat();require(A.resolve()==A and stat.S_ISDIR(parent.st_mode) and parent.st_uid==os.getuid() and stat.S_IMODE(parent.st_mode)==0o700)
 allowed={'ERR_ASSERTION','ERR_UNHANDLED_ERROR','ERR_HTTP_HEADERS_SENT','ERR_STREAM_PREMATURE_CLOSE','ERR_INVALID_STATE','ECONNRESET','EPIPE'}
 relatives={}
 for item in public(P/'RUNTIME-PINS.json')['files']:
  file=pathlib.Path(item['path'])
  if file.suffix!='.mjs':continue
  require(str(file).startswith(str(P/'stage')+'/') and pin(file)['sha256']==item['sha256'])
  source=read(file,1024*1024).decode('utf-8');allowed.update(re.findall(r"['\"](A119_[A-Z0-9_]{1,90})['\"]",source));relatives[str(file)]=str(file.relative_to(P))
 claim={'task':'A119_UI','runId':scope['runId'],'status':'CONSUMED_NO_AUTOMATIC_RETRY','scopePin':pin(SCOPE),'readerPin':pin(pathlib.Path(__file__)),'maximumReads':1,'privateRawExported':False}
 put(E/'STDERR-FINITE-ATTEMPT.json',claim)
 data=read(stream,scope['maximumBytes'],private=True,expectedSignature=scope['streamSignature']);text=data.decode('utf-8','strict');lines=text.splitlines();require(len(lines)<=200)
 classes=[];codes=[];locations=[];unhandledPromise=False;unhandledEvent=False
 header=re.compile(r'^(Error|AssertionError|TypeError|ReferenceError|RangeError|SyntaxError)(?: \[([A-Z][A-Z0-9_]{1,90})\])?:')
 for index,line in enumerate(lines):
  found=header.match(line)
  if found:
   if found.group(1) not in classes:classes.append(found.group(1))
   if found.group(2) in allowed and found.group(2) not in codes:codes.append(found.group(2))
   rest=line[found.end():].strip()
   if rest in allowed and rest not in codes:codes.append(rest)
  field=re.fullmatch(r"\s+code: ['\"]([A-Z][A-Z0-9_]{1,90})['\"],?\s*",line)
  if field and field.group(1) in allowed and field.group(1) not in codes:codes.append(field.group(1))
  if 'node:internal/process/promises:' in line and any('triggerUncaughtException' in candidate for candidate in lines[index:index+3]):unhandledPromise=True
  if re.fullmatch(r"\s*throw er; // Unhandled 'error' event\s*",line):unhandledEvent=True
  for file,relative in relatives.items():
   for match in re.finditer(re.escape(file)+r':([0-9]{1,5}):([0-9]{1,5})',line):
    row={'source':relative,'line':int(match.group(1)),'column':int(match.group(2))}
    if row not in locations:locations.append(row)
 require(len(classes)<=6 and len(codes)<=16 and len(locations)<=16)
 result={'task':'A119_UI','runId':scope['runId'],'status':'WHITELISTED_NODE_FAILURE_CLASSIFICATION_ONLY','bytes':len(data),'lines':len(lines),'errorClasses':classes,'fixedErrorCodes':codes,'stagedSourceLocations':locations,'unhandledPromiseMarkerObserved':unhandledPromise,'unhandledErrorEventMarkerObserved':unhandledEvent,'rawMessageExported':False,'rawStackExported':False,'rawLinesExported':0,'privatePayloadExported':False,'uniqueRootCauseProven':False,'businessAcceptance':False,'scopePin':pin(SCOPE),'readerPin':pin(pathlib.Path(__file__))}
 put(E/'STDERR-FINITE-RESULT.json',result);print(json.dumps(result))
if __name__=='__main__':
 try:main()
 except BaseException:print(json.dumps({'task':'A119_UI','status':'FINITE_READER_REFUSED','rawExported':False}));raise SystemExit(1)

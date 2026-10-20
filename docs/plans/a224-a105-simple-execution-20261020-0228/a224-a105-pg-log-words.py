"""Single A105 retained-PG log classification. No SQL, raw output, or writes to native resources."""
import datetime,hashlib,importlib.util,json,os,pathlib,re,selectors,stat,subprocess,sys,time
sys.dont_write_bytecode=True
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository');T=R/'tools/a224-a119-java-config-recovery'
E=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/short/evidence')
loader=importlib.util.spec_from_file_location('public_pin_utilities',T/'next-a142-execution-r5/launch.py');old=importlib.util.module_from_spec(loader);loader.loader.exec_module(old)
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker';SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock';DAEMON='1bce7378-0b88-44f3-b830-75868814963a'
ENV={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','LC_ALL':'C','DOCKER_HOST':SOCKET}
def require(v,c):
 if not v:raise RuntimeError(c)
def read(q):return json.loads(pathlib.Path(q).read_text())
def capture(args,limit=65536,seconds=10):
 p=subprocess.Popen([DOCKER,'--host',SOCKET]+args,env=ENV,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE);sel=selectors.DefaultSelector();chunks={'out':[],'err':[]};total=0;failure=None;began=time.monotonic()
 try:
  for k,h in [('out',p.stdout),('err',p.stderr)]:os.set_blocking(h.fileno(),False);sel.register(h,selectors.EVENT_READ,k)
  while sel.get_map():
   require(time.monotonic()-began<seconds,'DIAGNOSTIC_TIMEOUT')
   for key,_ in sel.select(min(0.1,max(0,seconds-(time.monotonic()-began)))):
    require(total<limit,'DIAGNOSTIC_OUTPUT_LIMIT');b=os.read(key.fd,min(65536,limit-total))
    if not b:sel.unregister(key.fileobj);continue
    total+=len(b);require(total<=limit,'DIAGNOSTIC_OUTPUT_LIMIT');chunks[key.data].append(b)
  code=p.wait(timeout=max(0.1,seconds-(time.monotonic()-began)));return {'code':code,'closed':True,'out':b''.join(chunks['out']),'err':b''.join(chunks['err']),'bytes':total}
 finally:
  if p.poll() is None:p.kill();p.wait(timeout=3)
  sel.close();p.stdout.close();p.stderr.close()
def docker_ok(args,limit=65536):
 v=capture(args,limit);require(v['code']==0 and v['closed'],'DIAGNOSTIC_CLI_REFUSED');return v['out']
def inspect(cid):
 fmt='{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},"configImage":{{json .Config.Image}},"created":{{json .Created}},"started":{{json .State.StartedAt}},"running":{{json .State.Running}},"pid":{{json .State.Pid}},"restartCount":{{json .RestartCount}},"labels":{{json .Config.Labels}},"mounts":{{json .Mounts}},"networks":{{json .NetworkSettings.Networks}}}'
 return json.loads(docker_ok(['inspect','--format',fmt,cid]))
def iso_seconds(v):return datetime.datetime.fromisoformat(v.replace('Z','+00:00')).timestamp()

def project_public_words(message,vocabulary):
 """Pure bounded lexer; every returned byte belongs to the pinned public closure."""
 identifiers=set(vocabulary['identifiers']);words=set(vocabulary['words']);tokens=[];truncated=False;i=0
 opaque_rx=re.compile(r'(?:[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{16,})(?![A-Za-z_0-9])');word_rx=re.compile(r'[A-Za-z_][A-Za-z_0-9$]*');number_rx=re.compile(r'[+-]?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?')
 def emit(token):
  nonlocal truncated
  if token=='REDACTED' and tokens and tokens[-1]=='REDACTED':return True
  if len(tokens)>=64:truncated=True;return False
  if len(token.encode('utf-8'))>64:token='REDACTED'
  tokens.append(token);return True
 while i<len(message):
  c=message[i]
  if c.isspace():i+=1;continue
  if c in ('"',"'"):
   quote=c;j=i+1;closed=False
   while j<len(message):
    if message[j]=='\\':j+=2;continue
    if message[j]==quote:
     if j+1<len(message) and message[j+1]==quote:j+=2;continue
     closed=True;break
    j+=1
   inner=message[i+1:j] if closed else ''
   parts=inner.lower().split('.')
   known=quote=='"' and closed and re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]{0,63}(?:\.[A-Za-z_][A-Za-z_0-9]{0,63})*',inner) and all(x in identifiers for x in parts)
   projected=['IDENT','(']+[x for pair in zip(parts,['.']*len(parts)) for x in pair][:-1]+[')'] if known else ['REDACTED']
   if not all(emit(x) for x in projected):break
   i=j+1 if closed else len(message);continue
  opaque=opaque_rx.match(message,i)
  if opaque:
   if not emit('REDACTED'):break
   i+=len(opaque[0]);continue
  word=word_rx.match(message,i)
  if word:
   value=word[0].lower()
   if not emit(value if value in words else 'REDACTED'):break
   i+=len(word[0]);continue
  number=number_rx.match(message,i)
  if number:
   if not emit('REDACTED'):break
   i+=len(number[0]);continue
  if message.startswith('::',i):token='::';i+=2
  elif c in '.,()=<>':token=c;i+=1
  else:token='REDACTED';i+=1
  if not emit(token):break
 return {'tokens':tokens,'truncated':truncated,'redactedRuns':tokens.count('REDACTED')}

def main():
 require(len(sys.argv)==1 and sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site,'ISOLATED_FIXED_ENTRY')
 scope=read(E/'PG-LOG-WORDS-SCOPE.json');review=read(E/'PG-LOG-WORDS-REVIEW.json')
 require(scope['status']=='AUTHORIZED_READONLY_SINGLE_DIAGNOSTIC' and review['actualDiagnosticApproved'] is True and review['scopePin']==old.pin(E/'PG-LOG-WORDS-SCOPE.json') and review['sourcePin']==old.pin(pathlib.Path(__file__).resolve()),'DIAGNOSTIC_ADMISSION')
 for row in scope['inputPins']:old.check_pin(row)
 for row in read(scope['sourceFreezePin']['path'])['files']:old.check_pin(row)
 require(old.pin(DOCKER)['sha256']=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0','DOCKER_PIN')
 outer=read(E/'A105-OUTER-RESULT.json');post=read(E/'POSTFLIGHT.json');plan=read(E/'A105-PLAN.json');external=read(pathlib.Path(plan['externalInputsPath']))
 require(outer['runId']==scope['runId']==plan['runId'] and outer['status']=='FAILED_RETAIN' and all(outer['lifecycle'][k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']),'PREDECESSOR_CLOSURE')
 cid=scope['containerId'];owner=plan['owner'];require(any(x.split()==[cid,owner+'-pg','running'] for x in post['additions']['containers']),'EXACT_NEW_PG')
 old.put(E/'PG-LOG-WORDS-ATTEMPT.json',{'task':'A105','runId':scope['runId'],'scopePin':old.pin(E/'PG-LOG-WORDS-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'attempts':1,'SQL':0,'nativeWrites':0,'rawOutputExported':False})
 require(docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'DAEMON_DRIFT');before=inspect(cid)
 require(before['id']==cid and before['name']=='/'+owner+'-pg' and before['image']==before['configImage']==external['images']['postgres:16'] and before['running'] is True and before['restartCount']==0 and before['pid']>0 and before['labels'].get('a224.owner')==owner,'PG_IDENTITY')
 began=outer['lifecycle']['startedNs']/1e9;ended=outer['lifecycle']['endedNs']/1e9
 require(began-1<=iso_seconds(before['created'])<=iso_seconds(before['started'])<=ended+1,'PG_CREATED_STARTED_WINDOW')
 require(len(before['mounts'])==1 and before['mounts'][0]['Type']=='volume' and before['mounts'][0]['Name']==owner+'-pg' and before['mounts'][0]['Destination']=='/var/lib/postgresql/data' and before['mounts'][0]['RW'] is True,'PG_MOUNT')
 require(set(before['networks'])=={owner+'-network'} and any(x.split()==[before['networks'][owner+'-network']['NetworkID'],owner+'-network'] for x in post['additions']['networks']),'PG_NETWORK')
 vocabularyFile=E/'PUBLIC-PG-ERROR-VOCABULARY.json';vocabulary=read(vocabularyFile)
 require(scope['vocabularyPin']==old.pin(vocabularyFile),'VOCABULARY_PIN')
 require(scope['runId']=='2a92e898f9ea4ac597b507e0d6972cc6' and vocabulary['runId']==scope['runId'] and vocabulary['task']=='A105' and vocabulary['maximumTokens']==64 and vocabulary['maximumTokenUtf8Bytes']==64,'FIXED_WORDS_RUN')
 for row in vocabulary['sourcePins']:old.check_pin(row)
 require(all(re.fullmatch('[a-z_][a-z_0-9]{0,63}',x) for x in vocabulary['words']) and vocabulary['words']==sorted(set(vocabulary['words'])) and set(vocabulary['identifiers'])<=set(vocabulary['words']),'PUBLIC_VOCABULARY_SHAPE')
 priorFile=E/'PG-LOG-DIAGNOSTIC.json';prior=read(priorFile)
 require(scope['priorDiagnosticPin']==old.pin(priorFile) and prior['runId']==scope['runId'] and prior['identityBeforeAfterExact'] is True and prior['errorEntries']==1 and prior['unclassifiedErrors']==1 and not any(prior['guardCounts'].values()) and not prior['categoryCounts'] and not prior['observedStructuredSqlstates'],'EXACT_FIRST_DIAGNOSTIC')
 finite=read(E/'A105-EXECUTION-RESULT.json');until=(datetime.datetime.fromisoformat(finite['endedAt'].replace('Z','+00:00'))+datetime.timedelta(seconds=60)).isoformat(timespec='milliseconds').replace('+00:00','Z')
 require(scope['fixedSince']==finite['beganAt'] and scope['fixedUntil']==until and datetime.datetime.now(datetime.timezone.utc).timestamp()>=iso_seconds(until),'FIXED_LOG_WINDOW')
 raw=capture(['logs','--timestamps','--since',scope['fixedSince'],'--until',scope['fixedUntil'],cid],16*1024*1024,10)
 require(raw['closed'] and raw['code']==0,'LOG_TRANSPORT')
 entries=0;unique=None
 pattern=re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? UTC \[\d+\] ERROR:\s{2}(.*)$')
 for line in (raw['out']+b'\n'+raw['err']).decode('utf-8','strict').splitlines():
  m=pattern.fullmatch(line)
  if not m:continue
  entries+=1;unique=m[1] if entries==1 else None
 projected=project_public_words(unique,vocabulary) if entries==1 else None
 allowed=set(vocabulary['words'])|{'IDENT','REDACTED','.',',','(',')','::','=','<','>'}
 require(projected is None or len(projected['tokens'])<=64 and all(x in allowed and len(x.encode('utf-8'))<=64 for x in projected['tokens']),'FINITE_WORD_CLOSURE')
 unique=None;line=None;m=None
 require(inspect(cid)==before and docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'PG_OR_DAEMON_CHANGED')
 v={'task':'A105','runId':scope['runId'],'kind':'READONLY_SINGLE_ERROR_PUBLIC_WORDS','status':'PUBLIC_WORDS_OBSERVED' if entries==1 and any(x!='REDACTED' for x in projected['tokens']) else 'UNKNOWN','scopePin':old.pin(E/'PG-LOG-WORDS-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'vocabularyPin':old.pin(vocabularyFile),'priorDiagnosticPin':old.pin(priorFile),'identityBeforeAfterExact':True,'errorEntries':entries,'tokens':projected['tokens'] if projected else [],'truncated':projected['truncated'] if projected else None,'redactedRuns':projected['redactedRuns'] if projected else None,'logBytesObserved':raw['bytes'],'maximumLogBytes':16*1024*1024,'psqlExitCode':None,'psqlTimedOut':None,'psqlClosed':None,'observedStructuredSqlstates':None,'restorationCommitOutcome':'UNKNOWN','restorationSuccessProven':False,'rollbackProven':False,'SQL':0,'nativeWrites':0,'rawLogsSqlRowsCredentialsAndPrivateHashesExported':False,'fullRuns':0,'lastClassificationRound':True}
 raw=None;projected=None
 old.put(E/'PG-LOG-WORDS.json',v);print(json.dumps({k:v[k] for k in ['task','status','identityBeforeAfterExact','errorEntries','tokens','truncated','redactedRuns','restorationCommitOutcome']}))
if __name__=='__main__':
 try:main()
 except BaseException:
  v={'task':'A105','status':'DIAGNOSTIC_REFUSED_OR_UNKNOWN','restorationCommitOutcome':'UNKNOWN','SQL':0,'nativeWrites':0,'rawOutputExported':False}
  if not (E/'PG-LOG-WORDS.json').exists():old.put(E/'PG-LOG-WORDS.json',v)
  print(json.dumps(v));sys.exit(1)

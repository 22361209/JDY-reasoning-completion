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
def main():
 require(len(sys.argv)==1 and sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site,'ISOLATED_FIXED_ENTRY')
 scope=read(E/'PG-LOG-DIAGNOSTIC-SCOPE.json');review=read(E/'PG-LOG-DIAGNOSTIC-REVIEW.json')
 require(scope['status']=='AUTHORIZED_READONLY_SINGLE_DIAGNOSTIC' and review['actualDiagnosticApproved'] is True and review['scopePin']==old.pin(E/'PG-LOG-DIAGNOSTIC-SCOPE.json') and review['sourcePin']==old.pin(pathlib.Path(__file__).resolve()),'DIAGNOSTIC_ADMISSION')
 for row in scope['inputPins']:old.check_pin(row)
 for row in read(scope['sourceFreezePin']['path'])['files']:old.check_pin(row)
 require(old.pin(DOCKER)['sha256']=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0','DOCKER_PIN')
 outer=read(E/'A105-OUTER-RESULT.json');post=read(E/'POSTFLIGHT.json');plan=read(E/'A105-PLAN.json');external=read(pathlib.Path(plan['externalInputsPath']))
 require(outer['runId']==scope['runId']==plan['runId'] and outer['status']=='FAILED_RETAIN' and all(outer['lifecycle'][k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']),'PREDECESSOR_CLOSURE')
 cid=scope['containerId'];owner=plan['owner'];require(any(x.split()==[cid,owner+'-pg','running'] for x in post['additions']['containers']),'EXACT_NEW_PG')
 old.put(E/'PG-LOG-DIAGNOSTIC-ATTEMPT.json',{'task':'A105','runId':scope['runId'],'scopePin':old.pin(E/'PG-LOG-DIAGNOSTIC-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'attempts':1,'SQL':0,'nativeWrites':0,'rawOutputExported':False})
 require(docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'DAEMON_DRIFT');before=inspect(cid)
 require(before['id']==cid and before['name']=='/'+owner+'-pg' and before['image']==before['configImage']==external['images']['postgres:16'] and before['running'] is True and before['restartCount']==0 and before['pid']>0 and before['labels'].get('a224.owner')==owner,'PG_IDENTITY')
 began=outer['lifecycle']['startedNs']/1e9;ended=outer['lifecycle']['endedNs']/1e9
 require(began-1<=iso_seconds(before['created'])<=iso_seconds(before['started'])<=ended+1,'PG_CREATED_STARTED_WINDOW')
 require(len(before['mounts'])==1 and before['mounts'][0]['Type']=='volume' and before['mounts'][0]['Name']==owner+'-pg' and before['mounts'][0]['Destination']=='/var/lib/postgresql/data' and before['mounts'][0]['RW'] is True,'PG_MOUNT')
 require(set(before['networks'])=={owner+'-network'} and any(x.split()==[before['networks'][owner+'-network']['NetworkID'],owner+'-network'] for x in post['additions']['networks']),'PG_NETWORK')
 design=read(E/'RESTORE-FAILURE-DIAGNOSTIC-DESIGN.json');guards=design['nextMinimalCandidate']['guardLiteralAllowlist'];require(len(guards)==37 and all(re.fullmatch('A105_[A-Z0-9_]+',g) for g in guards),'GUARD_CLOSED_SET')
 finite=read(E/'A105-EXECUTION-RESULT.json');until=(datetime.datetime.fromisoformat(finite['endedAt'].replace('Z','+00:00'))+datetime.timedelta(seconds=60)).isoformat(timespec='milliseconds').replace('+00:00','Z')
 require(scope['fixedSince']==finite['beganAt'] and scope['fixedUntil']==until and datetime.datetime.now(datetime.timezone.utc).timestamp()>=iso_seconds(until),'FIXED_LOG_WINDOW')
 raw=capture(['logs','--timestamps','--since',scope['fixedSince'],'--until',scope['fixedUntil'],cid],16*1024*1024,10)
 require(raw['closed'] and raw['code']==0,'LOG_TRANSPORT')
 counts={g:0 for g in guards};sqlstates={};categories={};entries=0;unclassified=0
 pattern=re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? UTC \[\d+\] ERROR:\s{2}(.*)$')
 states={'P0001','42702','42703','42883','42804','22P02','23502','42601','40001','23503','23505','42P01'}
 for line in (raw['out']+b'\n'+raw['err']).decode('utf-8','strict').splitlines():
  m=pattern.fullmatch(line)
  if not m:continue
  entries+=1;message=m[1];s=re.match(r'^([0-9A-Z]{5}):\s+(.*)$',message)
  if s and s[1] in states:sqlstates[s[1]]=sqlstates.get(s[1],0)+1;message=s[2]
  if message in counts:counts[message]+=1;continue
  category=None
  if re.fullmatch(r'column reference "[A-Za-z_][A-Za-z_0-9]{0,62}" is ambiguous',message):category='PG_AMBIGUOUS_COLUMN'
  elif re.fullmatch(r'column "[A-Za-z_][A-Za-z_0-9.]{0,127}" does not exist',message):category='PG_UNDEFINED_COLUMN'
  elif re.fullmatch(r'relation "[A-Za-z_][A-Za-z_0-9.]{0,127}" does not exist',message):category='PG_UNDEFINED_RELATION'
  elif message.startswith('syntax error at or near "'):category='PG_SYNTAX_ERROR'
  elif message=='canceling statement due to statement timeout':category='PG_STATEMENT_TIMEOUT'
  elif message=='canceling statement due to lock timeout':category='PG_LOCK_TIMEOUT'
  elif message=='canceling statement due to user request':category='PG_USER_CANCELLATION'
  elif message.startswith('invalid input syntax for type json'):category='PG_INVALID_JSON'
  elif message.startswith(('operator does not exist:','cannot cast type ')):category='PG_TYPE_MISMATCH'
  if category:categories[category]=categories.get(category,0)+1
  else:unclassified+=1
 require(inspect(cid)==before and docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'PG_OR_DAEMON_CHANGED')
 v={'task':'A105','runId':scope['runId'],'kind':'READONLY_CLOSED_PG_LOG_CLASSIFICATION','status':'FIXED_ERROR_OBSERVED' if any(counts.values()) or categories or sqlstates else 'UNKNOWN','scopePin':old.pin(E/'PG-LOG-DIAGNOSTIC-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'identityBeforeAfterExact':True,'containerId':cid,'logBytesObserved':raw['bytes'],'maximumLogBytes':16*1024*1024,'errorEntries':entries,'guardCounts':counts,'categoryCounts':categories,'observedStructuredSqlstates':sqlstates,'unclassifiedErrors':unclassified,'psqlExitCode':None,'psqlTimedOut':None,'psqlClosed':None,'restorationCommitOutcome':'UNKNOWN','restorationSuccessProven':False,'rollbackProven':False,'SQL':0,'nativeWrites':0,'rawLogsSqlRowsCredentialsAndPrivateHashesExported':False,'fullRuns':0}
 old.put(E/'PG-LOG-DIAGNOSTIC.json',v);print(json.dumps({k:v[k] for k in ['task','status','identityBeforeAfterExact','errorEntries','categoryCounts','observedStructuredSqlstates','unclassifiedErrors','restorationCommitOutcome']}|{'observedGuards':{k:n for k,n in counts.items() if n}}))
if __name__=='__main__':
 try:main()
 except BaseException:
  v={'task':'A105','status':'DIAGNOSTIC_REFUSED_OR_UNKNOWN','restorationCommitOutcome':'UNKNOWN','SQL':0,'nativeWrites':0,'rawOutputExported':False}
  if not (E/'PG-LOG-DIAGNOSTIC.json').exists():old.put(E/'PG-LOG-DIAGNOSTIC.json',v)
  print(json.dumps(v));sys.exit(1)

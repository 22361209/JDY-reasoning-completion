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
def capture(args,limit=65536,seconds=10,input_bytes=None):
 p=subprocess.Popen([DOCKER,'--host',SOCKET]+args,env=ENV,stdin=subprocess.PIPE if input_bytes is not None else subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE);sel=selectors.DefaultSelector();chunks={'out':[],'err':[]};total=0;failure=None;began=time.monotonic()
 try:
  if input_bytes is not None:
   require(type(input_bytes) is bytes and len(input_bytes)<=512,'CONSTANT_INPUT_BOUND');p.stdin.write(input_bytes);p.stdin.close()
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
 scope=read(E/'CONSTANT-CASE-PARSER-SCOPE.json');review=read(E/'CONSTANT-CASE-PARSER-REVIEW.json')
 require(scope['status']=='AUTHORIZED_READONLY_SINGLE_DIAGNOSTIC' and review['actualDiagnosticApproved'] is True and review['scopePin']==old.pin(E/'CONSTANT-CASE-PARSER-SCOPE.json') and review['sourcePin']==old.pin(pathlib.Path(__file__).resolve()),'DIAGNOSTIC_ADMISSION')
 for row in scope['inputPins']:old.check_pin(row)
 for row in read(scope['sourceFreezePin']['path'])['files']:old.check_pin(row)
 require(old.pin(DOCKER)['sha256']=='7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0','DOCKER_PIN')
 outer=read(E/'A105-OUTER-RESULT.json');post=read(E/'POSTFLIGHT.json');plan=read(E/'A105-PLAN.json');external=read(pathlib.Path(plan['externalInputsPath']))
 require(outer['runId']==scope['runId']==plan['runId'] and outer['status']=='FAILED_RETAIN' and all(outer['lifecycle'][k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']),'PREDECESSOR_CLOSURE')
 cid=scope['containerId'];owner=plan['owner'];require(any(x.split()==[cid,owner+'-pg','running'] for x in post['additions']['containers']),'EXACT_NEW_PG')
 old.put(E/'CONSTANT-CASE-PARSER-ATTEMPT.json',{'task':'A105','runId':scope['runId'],'scopePin':old.pin(E/'CONSTANT-CASE-PARSER-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'attempts':1,'constantReadOnlyConnections':3,'businessSQL':0,'nativeWrites':0,'rawOutputExported':False})
 require(docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'DAEMON_DRIFT');before=inspect(cid)
 require(before['id']==cid and before['name']=='/'+owner+'-pg' and before['image']==before['configImage']==external['images']['postgres:16'] and before['running'] is True and before['restartCount']==0 and before['pid']>0 and before['labels'].get('a224.owner')==owner,'PG_IDENTITY')
 began=outer['lifecycle']['startedNs']/1e9;ended=outer['lifecycle']['endedNs']/1e9
 require(began-1<=iso_seconds(before['created'])<=iso_seconds(before['started'])<=ended+1,'PG_CREATED_STARTED_WINDOW')
 require(len(before['mounts'])==1 and before['mounts'][0]['Type']=='volume' and before['mounts'][0]['Name']==owner+'-pg' and before['mounts'][0]['Destination']=='/var/lib/postgresql/data' and before['mounts'][0]['RW'] is True,'PG_MOUNT')
 require(set(before['networks'])=={owner+'-network'} and any(x.split()==[before['networks'][owner+'-network']['NetworkID'],owner+'-network'] for x in post['additions']['networks']),'PG_NETWORK')
 inputs=read(E/'CONSTANT-CASE-PARSER-INPUTS.json');arms=inputs['primaryPair']+[inputs['optionalThirdConstantOnlyArm']];require(len(arms)==3,'FIXED_THREE_CONSTANT_ARMS');rows=[]
 for arm in arms:
  sql=arm['sql'];require(sql.startswith('BEGIN READ ONLY;\nSHOW transaction_read_only;\n') and sql.endswith('ROLLBACK;\n') and len(sql.encode())==arm['bytes'] and hashlib.sha256(sql.encode()).hexdigest()==arm['sqlUtf8Sha256'],'CONSTANT_ARM_PIN')
  require(arm['businessTablesOrViewsReferenced']==[] and arm['persistentSchemaObjectsCreated']==0 and arm['businessRowsReadOrWritten']==0,'CONSTANT_SCOPE')
  raw=capture(['exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','--set=VERBOSITY=sqlstate','-U','jdy','-d','jdy_erp'],4096,10,input_bytes=sql.encode())
  lines=raw['out'].decode('utf-8','strict').splitlines();states=re.findall(r'(?:ERROR|FATAL):\s+([0-9A-Z]{5})(?:\n|$)',raw['err'].decode('utf-8','strict'));bad=arm['name']=='BARE_CASE'
  passed=raw['closed'] and raw['code']==arm['expected']['exitCode'] and (lines==['on'] and states==['42601'] if bad else lines==['on',arm['expected']['passedMarker']] and raw['err']==b'')
  rows.append({'name':arm['name'],'passed':bool(passed),'closed':raw['closed'],'exitCode':raw['code'],'transactionReadOnlyObserved':bool(lines and lines[0]=='on'),'expectedSqlstateObserved':states==['42601'] if bad else not states,'fixedMarkerObserved':False if bad else lines==['on',arm['expected']['passedMarker']],'outputWithin4096':raw['bytes']<=4096})
 require(inspect(cid)==before and docker_ok(['info','--format','{{.ID}}']).decode().strip()==DAEMON,'PG_OR_DAEMON_CHANGED')
 v={'task':'A105','runId':scope['runId'],'kind':'CONSTANT_READONLY_PARSER_CONTRAST','status':'CONSTANT_CONTRAST_CONFIRMED' if all(x['passed'] for x in rows) else 'CONTRAST_FAILED_OR_UNKNOWN','scopePin':old.pin(E/'CONSTANT-CASE-PARSER-SCOPE.json'),'sourcePin':old.pin(pathlib.Path(__file__).resolve()),'identityBeforeAfterExact':True,'connections':3,'arms':rows,'businessRowsReadOrWritten':0,'persistentSchemaObjectsCreated':0,'sourceHelperChanged':False,'originalRestorationCommitOutcome':'UNKNOWN','originalRollbackProven':False,'originalRecoveryOrCleanupApproved':False,'rawOutputExported':False}
 old.put(E/'CONSTANT-CASE-PARSER-RESULT.json',v);print(json.dumps({'task':v['task'],'status':v['status'],'identityBeforeAfterExact':True,'arms':rows,'originalRestorationCommitOutcome':'UNKNOWN'}))
if __name__=='__main__':
 try:main()
 except BaseException:
  v={'task':'A105','status':'PARSER_CONTRAST_REFUSED_OR_UNKNOWN','originalRestorationCommitOutcome':'UNKNOWN','businessRowsReadOrWritten':0,'nativeWrites':0,'rawOutputExported':False}
  if not (E/'CONSTANT-CASE-PARSER-RESULT.json').exists():old.put(E/'CONSTANT-CASE-PARSER-RESULT.json',v)
  print(json.dumps(v));sys.exit(1)

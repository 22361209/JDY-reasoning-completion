"""One bounded read-only diagnosis of the exact retained A153 run. No replay."""
import pathlib,importlib.util,json,re,hashlib,datetime,os,stat,sys,selectors,time,calendar
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
T=R/'tools/a224-a119-java-config-recovery';P=T/'next-a153-command-diagnosis-r3'
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-command-diagnosis-cleanup-20261021-2113')
OLD=F.with_name('a224-a153-retest-20261021-2032')
RUN='aa90003b3cd04f7f8cd26e726ee53a71';OWNER='a153-'+RUN
PG='3adff98073394143a8a505f0ee0c1bb497fe26974170cbe04705f7c8cda96371'
REDIS='c7eee2bdd3ada9bde6b24669090f5105d3bcaf2d3bf91e9e6e2ade618fdcdc1a'
NET='645df40aa50469fd8612afd4529f2ccc2cbea55625ec401b8424e49cf2cc09e0'
ROOTS=[pathlib.Path('/private/tmp/a153-'+RUN),pathlib.Path('/private/tmp/a153-evidence-'+RUN)]
def load(n,q):
 s=importlib.util.spec_from_file_location(n,q);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
c=load('existing_exact_cleanup_primitives',T/'next-a153-driver-cleanup-r2/cleanup.py')
u=c.u;p=c.p
def need(v,code):
 if not v:raise RuntimeError(code)
def read(q):return u.json_read(pathlib.Path(q))
def put(q,v):u.put(pathlib.Path(q),v)
def now():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def sha(b):return hashlib.sha256(b).hexdigest()
def docker(args,input=None,limit=4*1024*1024):
 need(p.checked([p.DOCKER,'--host',p.SOCKET,'info','--format','{{.ID}}'])==p.DAEMON,'A153_DIAG_DAEMON_CHANGED')
 proc=c.u.subprocess.Popen([p.DOCKER,'--host',p.SOCKET,*args],stdin=c.u.subprocess.PIPE if input is not None else c.u.subprocess.DEVNULL,stdout=c.u.subprocess.PIPE,stderr=c.u.subprocess.PIPE,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},start_new_session=True)
 selection=selectors.DefaultSelector();buffers={proc.stdout:bytearray(),proc.stderr:bytearray()};total=0;deadline=time.monotonic()+10
 try:
  if input is not None:
   need(len(input.encode())<=4096,'A153_DIAG_INPUT_BOUND');proc.stdin.write(input.encode());proc.stdin.close()
  for stream in buffers:os.set_blocking(stream.fileno(),False);selection.register(stream,selectors.EVENT_READ)
  while selection.get_map():
   need(time.monotonic()<deadline,'A153_DIAG_CLIENT_TIMEOUT')
   for key,_ in selection.select(max(0,min(.2,deadline-time.monotonic()))):
    data=os.read(key.fileobj.fileno(),min(65536,limit-total+1))
    if not data:selection.unregister(key.fileobj);continue
    total+=len(data);need(total<=limit,'A153_DIAG_OUTPUT_TRUNCATED');buffers[key.fileobj].extend(data)
  need(proc.wait(timeout=max(.01,deadline-time.monotonic()))==0,'A153_DIAG_COMMAND_REFUSED')
  return buffers[proc.stdout].decode(),buffers[proc.stderr].decode()
 finally:
  if proc.poll() is None:
   proc.terminate()
   try:proc.wait(timeout=1)
   except c.u.subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=1)
  selection.close()
  for stream in buffers:stream.close()
  if proc.stdin and not proc.stdin.closed:proc.stdin.close()
def inspect(kind,key):
 if kind=='container':
  fields=['Id','Name','Image','Created','State','HostConfig','Mounts','NetworkSettings']
  template='{'+','.join('"'+k+'":{{json .'+k+'}}' for k in fields)+',"Config":{"Labels":{{json .Config.Labels}}}}'
  out,_=docker(['inspect',key,'--format',template]);return json.loads(out)
 out,_=docker([kind,'inspect',key]);v=json.loads(out);need(len(v)==1,'A153_DIAG_INSPECT_COUNT');return v[0]
def containers():
 a=[]
 for cid,role in [(PG,'pg'),(REDIS,'redis')]:
  raw=inspect('container',cid)
  need(raw['Id']==cid and raw['Name']=='/'+OWNER+'-'+role and raw['Config']['Labels']=={'a224.owner':OWNER} and raw['State']['Running'] and raw['HostConfig']['NetworkMode']==NET and raw['NetworkSettings']['Networks'][OWNER+'-net']['NetworkID']==NET,'A153_DIAG_CONTAINER_IDENTITY')
  a.append(c.public_container(raw))
 return a
HISTORICAL_PINS={'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-retest-20261021-2032/evidence/POSTFLIGHT.json': {'sha256': '9ddd651a42ae3573832e85732adfc7e9b66734d465247b5a4a268d204a7f073a', 'bytes': 16983}, '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-retest-20261021-2032/evidence/PROCESS-CLOSURE.json': {'sha256': '0916fa833c1c7c3c7e14cb5bccae9058a44f6f26fd641608dbb3247cad9b7756', 'bytes': 425}, '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-retest-20261021-2032/evidence/RETAINED-PUBLIC-PROJECTION.json': {'sha256': 'abf7a2c4e7aa55ab35b686178b92d7794ef284b47dadfe26853bd3236bccac6f', 'bytes': 8422}, '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a153-driver-cleanup-r2/stage/scripts/a153-native-owner.mjs': {'sha256': 'b8bf35c377deb3eb179d19e602267e949a0b8f39c8d0dc78cc43a5e8161fb7cc', 'bytes': 34864}}
def diagnose():
 for path,pin in HISTORICAL_PINS.items():
  body=u.read(pathlib.Path(path));need(sha(body)==pin["sha256"] and len(body)==pin["bytes"],"A153_DIAG_HISTORICAL_INPUT_DRIFT")
 need(not (F/'evidence/DIAGNOSTIC-ATTEMPT.json').exists(),'A153_DIAG_ATTEMPT_USED')
 old=read(OLD/'evidence/POSTFLIGHT.json');life=read(OLD/'evidence/PROCESS-CLOSURE.json')['lifecycle']
 need(life['closed'] and life['processGroupEmpty'] and life['outputDescriptorsClosed'],'A153_DIAG_PRODUCER_OPEN')
 inv=p.inventory();need(inv==old['inventory'],'A153_DIAG_INVENTORY_DRIFT')
 pubs=containers();original=p.original();projection=read(OLD/'evidence/RETAINED-PUBLIC-PROJECTION.json')
 journals=[]
 for row in projection['journalProjections']:
  q=ROOTS[0]/'journal'/row['journalFile'];body,pin=c.regular(q)
  need(pin['sha256']==row['sha256'] and len(body)==row['bytes'],'A153_DIAG_OLD_JOURNAL_DRIFT');journals.append(json.loads(body))
 seed=next(v for v in journals if v.get('kind')=='A153_SEED_ADMIN_INITIALIZED')
 owned=next(v for v in journals if v.get('kind')=='A153_DATABASE_OWNED')
 ready=next(v for v in journals if v.get('kind')=='A153_SUBSTRATE_READY')
 # Reconstruct only frozen SELECTs; no credential or password-hash content is read.
 source=u.read(T/'next-a153-driver-cleanup-r2/stage/scripts/a153-native-owner.mjs').decode()
 bt=chr(96);quote=lambda s:"'"+s.replace("'","''")+"'"
 q=re.search(r'const observed=JSON.parse\(raw\(plan.databases\[phase\],'+bt+'(.*?)'+bt+r'\)\);',source).group(1)
 substitutions={'quote(actor.userId)':quote(seed['userId']),'quote(actor.username)':"'admin'",'quote(actor.accountSetCode)':"'BLD-TEST'"}
 for k,v in substitutions.items():q=q.replace(chr(36)+'{'+k+'}',v)
 need(chr(36)+'{' not in q and q.startswith('SELECT ') and q.endswith(';'),'A153_DIAG_SELECT_RECONSTRUCTION')
 put(F/'evidence/DIAGNOSTIC-ATTEMPT.json',{'task':'A153','runId':RUN,'at':now(),'readOnly':True,'businessReplays':0})
 # Bound time window to original process. Raw server log bytes stay in memory.
 out,err=docker(['logs','--since',str(life['startedNs']//10**9),'--until',str(life['endedNs']//10**9+1),PG])
 log=out+'\n'+err;last={};matches=[];classes=[]
 pattern=r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+ UTC) \[(\d+)\] (ERROR|STATEMENT):\s+(.*)$'
 for line in log.splitlines():
  m=re.fullmatch(pattern,line)
  if not m:continue
  time,pid,kind,text=m.groups()
  timestamp=calendar.timegm(datetime.datetime.strptime(time[:19],'%Y-%m-%d %H:%M:%S').timetuple())*10**9+int(time[20:-4].ljust(9,'0'))
  if not life['startedNs']<=timestamp<=life['endedNs']:continue
  if kind=='ERROR':
   category=next((name for name,rx in [('SQL_UNDEFINED_COLUMN',r'^column .+ does not exist'),('SQL_UNDEFINED_TABLE',r'^relation .+ does not exist'),('SQL_INVALID_TEXT',r'^invalid input syntax'),('SQL_PERMISSION',r'^permission denied'),('SQL_SYNTAX',r'^syntax error'),('SQL_OPERATOR',r'^operator does not exist')] if re.match(rx,text)),'UNCLASSIFIED_SERVER_ERROR')
   last[pid]=(time,category);classes.append(category)
  elif text==q and pid in last and last[pid][0]==time:matches.append({'at':time,'pid':int(pid),'statementSha256':sha(q.encode()),'statementIntent':'READ_ONLY_LOGIN_ACTOR_IDENTITY_SELECT','serverErrorCategory':last[pid][1]})
 log=out=err=''
 # Existing same-owner internal socket authentication; no auth changes.
 sql="""BEGIN READ ONLY;
SELECT json_build_object('cluster',(SELECT system_identifier::text FROM pg_control_system()),'databases',(SELECT json_agg(json_build_object('oid',d.oid::text,'name',d.datname,'owner',r.rolname,'comment',shobj_description(d.oid,'pg_database')) ORDER BY d.datname) FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba WHERE NOT d.datistemplate),'otherClientBackends',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid()),'preparedTransactions',(SELECT count(*) FROM pg_prepared_xacts),'sessionsOnOwnedDatabase',(SELECT count(*) FROM pg_stat_activity WHERE datname=%s));
ROLLBACK;"""%quote(owned['identity']['name'] if 'identity' in owned else owned['name'])
 put(F/'evidence/READONLY-PROBE-01.json',{'runId':RUN,'kind':'PG_OWNERSHIP_AND_QUIESCENCE','at':now(),'readOnly':True})
 out,_=docker(['exec','-i','--env','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=3000 -c lock_timeout=1000',PG,'psql','-X','-U','jdy','-d','postgres','-v','ON_ERROR_STOP=1','-tAq'],sql)
 pg=json.loads(out.strip());need(pg['cluster']==ready['pgReady']['system_identifier'],'A153_DIAG_CLUSTER_CHANGED')
 put(F/'evidence/READONLY-PROBE-02.json',{'runId':RUN,'kind':'REDIS_CLIENT_QUIESCENCE','at':now(),'readOnly':True})
 out,_=docker(['exec',REDIS,'redis-cli','--raw','CLIENT','LIST'])
 clients=[s for s in out.splitlines() if s];redis={'clients':len(clients),'allClientsAreThisReadOnlyProbe':len(clients)==1 and 'cmd=client|list' in clients[0]}
 tree=[]
 for root in ROOTS:
  for path in [root,*sorted(root.rglob('*'))]:
   st=path.lstat();need(not path.is_symlink(),'A153_DIAG_TREE_ALIAS')
   tree.append({'path':str(path),'directory':stat.S_ISDIR(st.st_mode),'dev':st.st_dev,'ino':st.st_ino,'uid':st.st_uid,'mode':st.st_mode,'nlink':st.st_nlink,'size':st.st_size,'mtimeNs':st.st_mtime_ns,'ctimeNs':st.st_ctime_ns})
 result={'task':'A153','runId':RUN,'at':now(),'readOnly':True,'formalRuns':0,'nativeWrites':0,'containers':pubs,'inventory':inv,'originalFailureFirstCodeUnmodified':'A153_NATIVE_OUTCOME_UNKNOWN','originalClientExitSignalTimeoutCategory':'UNKNOWN','failingReadOnlySqlBoundToServerError':len(matches)==1,'matchedServerErrorCount':len(matches),'matchedServerErrors':matches[:1] if len(matches)==1 else [],'otherServerErrorClasses':{k:classes.count(k) for k in sorted(set(classes))},'expectedSelectSha256':sha(q.encode()),'unknownCommandServerExecution':'EXECUTED' if len(matches)==1 else 'UNKNOWN','rawSqlOrServerLogExported':False,'pgOwnershipAndActivity':pg,'originalOwnedDatabaseJournal':owned,'redisQuiescence':redis,'treeMetadata':tree,'privateInputPins':projection['privateInputs'],**original}
 put(F/'evidence/READONLY-DIAGNOSIS.json',result)
 print(json.dumps({'status':'READONLY_DIAGNOSIS_COMPLETE','serverExecution':result['unknownCommandServerExecution'],'matchedErrors':result['matchedServerErrors'],'matchedServerErrorCount':result['matchedServerErrorCount'],'otherServerErrorClasses':{k:classes.count(k) for k in sorted(set(classes))},'otherClientBackends':pg['otherClientBackends'],'preparedTransactions':pg['preparedTransactions'],'redisClients':redis,'treeEntries':len(tree),'formalRuns':0}))
if __name__=='__main__':
 os.umask(0o077);need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site,'A153_DIAG_ISOLATED')
 try:diagnose()
 except BaseException as error:
  code=str(error) if re.fullmatch('A153_DIAG_[A-Z_]{1,80}',str(error)) else 'A153_DIAG_UNCLASSIFIED_REFUSAL'
  put(F/'evidence/DIAGNOSTIC-REFUSAL.json',{'at':now(),'code':code,'rawErrorExported':False,'formalRuns':0});print(json.dumps({'status':'READONLY_DIAGNOSIS_REFUSED','code':code}));raise SystemExit(1)

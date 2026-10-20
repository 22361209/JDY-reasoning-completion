"""A105 R2: one closed owner plan, original log-guard finite predicates only."""
import os, pathlib, stat, json, hashlib, re, sys
PRIOR_E=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/r2/short/evidence')
# A fresh formal scope selects only public output; the old evidence remains read-only.
SCOPE_ARGUMENT=pathlib.Path(sys.argv[2]) if len(sys.argv)==3 and sys.argv[1]=='--scope' else None
E=SCOPE_ARGUMENT.parent if SCOPE_ARGUMENT else pathlib.Path('/private/tmp/A105-SIZED-SOURCE-NOT-AUTHORIZED')
RUN='3b2c0925b9444acda5ebaf7c102673a2'
ROOT=pathlib.Path('/private/tmp/a224-a105-'+RUN)
J=ROOT/'private'
# Exact observed target, not owner-publication or SQL-limit policy.
MAX=10643952
HARD_MAX=32*1024*1024
EXPECTED_TARGET_METADATA={'dev': 16777230, 'ino': 154993201, 'bytes': 10643952, 'mtimeNs': 1792438698827389689, 'ctimeNs': 1792438698827389689, 'mode': 384, 'uid': 501, 'nlink': 1}
INPUT_NAMES=('A105-OUTER-RESULT.json','A105-EXECUTION-RESULT.json','ACTUAL-REVIEW.json','POSTFLIGHT.json','PSQL-RECEIPT-PROJECTION.json')
PRESERVATION_MAP_PIN={'path': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/evidence/FROZEN-PUBLIC-INPUTS-PRESERVATION.json', 'sha256': '6c7af1d5ebae4dc2594460a813483248858d6a9d05745d5d2956a1730ca1cfe1', 'bytes': 1958}
EXACT_PRESERVED_PATHS={'/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/docs/09-交接清单.md': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/evidence/frozen-public-inputs/docs/09-交接清单.md.txt', '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/docs/12-当前批次验收清单.md': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/evidence/frozen-public-inputs/docs/12-当前批次验收清单.md.txt', '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/CURRENT-14-STATUS.json': '/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-simple-execution-20261020-0228/evidence/frozen-public-inputs/external/CURRENT-14-STATUS.json'}
SOURCE_PATHS=(
 '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a105-simple-path-r2/stage/scripts/a105-initializer.mjs',
 '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a105-simple-path-r2/stage/scripts/a105-owner.mjs',
 '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/next-a105-simple-path-r2/stage/project/scripts/helpers/a105-owned-restore.mjs',
 '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/system/security/CurrentSessionService.java',
 '/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/backend/src/main/java/com/jdy/erp/shared/application/OperationLogService.java')
def need(v):
 if not v:raise RuntimeError('A105_LOG_GUARD_REFUSED')
def same(a,b):return all(getattr(a,k)==getattr(b,k) for k in ('st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns','st_nlink','st_mode','st_uid'))
def public_pin(p):
 p=pathlib.Path(p);need(not str(p).startswith(str(ROOT)))
 s=p.stat();need(stat.S_ISREG(s.st_mode) and s.st_size<=256*1024*1024)
 h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
 need(same(s,p.stat()))
 return {'path':str(p),'sha256':h.hexdigest(),'bytes':s.st_size}
def public_json(p):
 p=pathlib.Path(p);need(not str(p).startswith(str(ROOT)) and p.stat().st_size<=16*1024*1024)
 return json.loads(p.read_text())
def put(p,v):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 fd=os.open(E,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:os.fsync(fd)
 finally:os.close(fd)
def directory(p):
 s=p.lstat();need(stat.S_ISDIR(s.st_mode) and stat.S_IMODE(s.st_mode)==0o700 and s.st_uid==501 and p.resolve()==p)
 return s
def rows(text):
 need(type(text) is str);v=json.loads(text);need(type(v) is list and len(v)<=100000 and all(type(x) is dict for x in v));return v
# SQL TRUE/FALSE/UNKNOWN; None is SQL UNKNOWN, not jsonb null.
def sql_and(*v):return False if False in v else (None if None in v else True)
def sql_or(*v):return True if True in v else (None if None in v else False)
def eq_text(row,key,want):return None if row.get(key) is None else str(row[key])==want
def original_guard(plan):
 need(type(plan) is dict)
 ctx=plan['context'];reg=plan['registry'];need(type(ctx) is dict and type(reg) is dict)
 actor=ctx['actorId'];username=ctx['actorUsername'];account=ctx['accountSetId']
 need(all(type(x) is str and x for x in (actor,username,account)))
 delta=plan['protectedDelta']['sys_operation_log'];before=rows(delta['before']);after=rows(delta['after']);baseline=rows(plan['baseline']['sys_operation_log'])
 logs=reg['loginLogs'];intents=reg['intents'];need(type(logs) is list and type(intents) is list and len(logs)<=100000 and len(intents)<=100000)
 byreceipt={x['receiptId']:x for x in intents};need(len(byreceipt)==len(intents))
 logids=set()
 for x in logs:
  need(type(x) is dict and set(x)=={'id','receiptId'} and type(x['id']) is str and x['id'] not in logids);logids.add(x['id']);i=byreceipt[x['receiptId']];intent=i['intent'];receipt=i['receipt'];identity=receipt['publicIdentity']
  need(intent['kind']=='MANUAL_LOGIN' and intent['roleCode']=='ADMIN' and intent['accountSetCode']=='BLD-TEST' and receipt['status']==200 and identity['userId']==actor and identity['username']==username and identity['accountSetId']==account)
 oldids={x.get('id') for x in baseline};need(None not in oldids)
 c=dict(beforeNonemptyCount=len(before),afterRows=len(after),actorMismatchCount=0,baselineReappearedCount=0,currentAccountRows=0,platformNonLoginCount=0,platformLoginNonStateIdentityOrReceiptMismatchCount=0,platformLoginNullStatePairCount=0,platformLoginEmptyObjectPairCount=0,platformLoginOtherStateCount=0,originalRejectedRows=0,nullStateOnlyRejectedRows=0,loginRegistryMissingFromDeltaCount=0)
 for v in after:
  need(all(k in v for k in ('id','before_state','after_state','account_set_id','actor_username','operated_by','account_set_code','account_set_name','module_code','action_code','target_type','target_id','target_no','actor_type','success')))
  need(type(v['success']) is bool and all(v[k] is None or type(v[k]) is str for k in ('id','account_set_id','actor_username','operated_by','account_set_code','account_set_name','module_code','action_code','target_type','target_id','target_no','actor_type')))
  actorbad=v.get('operated_by')!=actor or v.get('actor_username')!=username
  old=v['id'] in oldids;current=eq_text(v,'account_set_id',account)
  pbase=sql_and(v['account_set_id'] is None,eq_text(v,'account_set_code','platform'),eq_text(v,'account_set_name','平台'))
  signature=sql_and(pbase,eq_text(v,'module_code','SYSTEM'),eq_text(v,'action_code','LOGIN'),eq_text(v,'target_type','sys_user'),eq_text(v,'target_id',actor),v.get('target_no')=='',eq_text(v,'actor_type','USER'),v.get('success') is True,v['id'] in logids)
  empty=type(v['before_state']) is dict and v['before_state']=={} and type(v['after_state']) is dict and v['after_state']=={}
  nullpair=v['before_state'] is None and v['after_state'] is None
  platform=sql_and(signature,empty);scopeok=sql_or(current,platform) is True
  rejected=actorbad or old or not scopeok
  if actorbad:c['actorMismatchCount']+=1
  if old:c['baselineReappearedCount']+=1
  if current is True:c['currentAccountRows']+=1
  if pbase is True and v.get('action_code')!='LOGIN':c['platformNonLoginCount']+=1
  if pbase is True and v.get('action_code')=='LOGIN':
   if signature is not True:c['platformLoginNonStateIdentityOrReceiptMismatchCount']+=1
   if nullpair:c['platformLoginNullStatePairCount']+=1
   elif empty:c['platformLoginEmptyObjectPairCount']+=1
   else:c['platformLoginOtherStateCount']+=1
  if rejected:c['originalRejectedRows']+=1
  if rejected and not actorbad and not old and signature is True and nullpair:c['nullStateOnlyRejectedRows']+=1
 c['loginRegistryMissingFromDeltaCount']=len(logids-{x['id'] for x in after})
 c['originalGuardWouldReject']=bool(before or c['originalRejectedRows'])
 c['onlyFailureIsNullStatePair']=not before and c['originalRejectedRows']>0 and c['originalRejectedRows']==c['nullStateOnlyRejectedRows'] and c['loginRegistryMissingFromDeltaCount']==0
 return c
def main():
 need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==3 and sys.argv[1]=='--scope' and os.getuid()==501)
 need(SCOPE_ARGUMENT is not None and SCOPE_ARGUMENT.is_absolute() and SCOPE_ARGUMENT.name=='LOG-GUARD-SCOPE.json' and SCOPE_ARGUMENT==E/'LOG-GUARD-SCOPE.json' and E.name=='evidence' and E.is_relative_to(pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')) and not E.is_relative_to(PRIOR_E.parents[2]) and E.resolve()==E)
 need(0<MAX<=HARD_MAX and MAX==EXPECTED_TARGET_METADATA['bytes'])
 scope=public_json(E/'LOG-GUARD-SCOPE.json');review=public_json(E/'LOG-GUARD-REVIEW.json')
 need(scope['task']=='A105' and scope['runId']==RUN and scope['privateDirectory']==str(J) and scope['maxPrivateBytes']==MAX and scope['hardMaxPrivateBytes']==HARD_MAX and scope['targetMetadata']==EXPECTED_TARGET_METADATA and scope['fileRegex']==r'^[0-9]{6}-plan-frozen\.json$')
 need(scope['sourcePin']==public_pin(pathlib.Path(__file__).resolve()) and review['actualDiagnosticApproved'] is True and review['sourcePin']==scope['sourcePin'] and review['scopePin']==public_pin(E/'LOG-GUARD-SCOPE.json') and review['openP1']==0 and review['openP2']==0)
 need([p['path'] for p in scope['inputPins']]==[str(PRIOR_E/n) for n in INPUT_NAMES] and [p['path'] for p in scope['sourcePins']]==list(SOURCE_PATHS))
 for p in scope['inputPins']+scope['sourcePins']:need(public_pin(p['path'])==p)
 freeze=PRIOR_E.parent/'SOURCE-FREEZE.json';need(scope['sourceFreezePin']==public_pin(freeze))
 need(scope['frozenPublicInputPreservationPin']==PRESERVATION_MAP_PIN and public_pin(PRESERVATION_MAP_PIN['path'])==PRESERVATION_MAP_PIN)
 preservation=public_json(PRESERVATION_MAP_PIN['path']);need(preservation['task']=='A105' and type(preservation['files']) is list and len(preservation['files'])==3)
 archived={}
 for row in preservation['files']:
  need(type(row) is dict and set(row)=={'originalFrozenPin','preservedPin'})
  original=row['originalFrozenPin'];saved=row['preservedPin'];need(set(original)=={'path','sha256','bytes'} and set(saved)=={'path','sha256','bytes'})
  need(original['path'] in EXACT_PRESERVED_PATHS and saved['path']==EXACT_PRESERVED_PATHS[original['path']] and original['path'] not in archived and saved['sha256']==original['sha256'] and saved['bytes']==original['bytes'] and public_pin(saved['path'])==saved)
  archived[original['path']]=row
 need(set(archived)==set(EXACT_PRESERVED_PATHS))
 frozenFiles=public_json(freeze)['files'];need(type(frozenFiles) is list and len(frozenFiles)==1280 and len({p['path'] for p in frozenFiles})==1280)
 archivedMatched=0
 for p in frozenFiles:
  expected={k:p[k] for k in ('path','sha256','bytes')}
  if p['path'] in archived:
   need(expected==archived[p['path']]['originalFrozenPin']);archivedMatched+=1
  else:need(public_pin(p['path'])==expected)
 need(archivedMatched==3)
 outer=public_json(PRIOR_E/'A105-OUTER-RESULT.json');life=outer['lifecycle'];need(outer['runId']==RUN and outer['status']=='FAILED_RETAIN' and all(life[k] is True for k in ('closed','childClosed','processGroupEmpty','outputDescriptorsClosed')) and type(life['startedNs']) is int and type(life['endedNs']) is int)
 proof=public_json(PRIOR_E/'PSQL-RECEIPT-PROJECTION.json');need(proof['runId']==RUN and proof['originalGuard']=='A105_NEW_OWN_ACTOR_LOGS_ONLY' and proof['errorEntries']==1 and proof['psqlClosed'] is True and proof['psqlTimedOut'] is False)
 need(E.resolve()==E);es=E.lstat();need(stat.S_ISDIR(es.st_mode) and es.st_uid==501 and stat.S_IMODE(es.st_mode)==0o700)
 put(E/'LOG-GUARD-ATTEMPT.json',{'task':'A105','runId':RUN,'scopePin':public_pin(E/'LOG-GUARD-SCOPE.json'),'attempts':1,'offline':True,'SQL':0,'nativeWrites':0})
 rootst=directory(ROOT);rootfd=os.open(ROOT,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);dfd=None;ffd=None
 try:
  need(same(rootst,os.fstat(rootfd)));ds=directory(J);dfd=os.open('private',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=rootfd);need(same(ds,os.fstat(dfd)))
  names=sorted(os.listdir(dfd));need(0<len(names)<=4096 and all(n=='a105-initial-hash.json' or re.fullmatch(r'[0-9]{6}-[a-z][a-z-]*\.json',n) for n in names))
  stats={n:os.stat(n,dir_fd=dfd,follow_symlinks=False) for n in names};matches=[n for n in names if re.fullmatch(scope['fileRegex'],n)];need(len(matches)==1)
  n=matches[0];s=stats[n];need({'dev':s.st_dev,'ino':s.st_ino,'bytes':s.st_size,'mtimeNs':s.st_mtime_ns,'ctimeNs':s.st_ctime_ns,'mode':stat.S_IMODE(s.st_mode),'uid':s.st_uid,'nlink':s.st_nlink}==EXPECTED_TARGET_METADATA)
  need(stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==501 and s.st_nlink==1 and 0<s.st_size<=MAX and life['startedNs']<=s.st_mtime_ns<=life['endedNs'] and life['startedNs']<=s.st_ctime_ns<=life['endedNs'])
  ffd=os.open(n,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=dfd);need(same(s,os.fstat(ffd)));parts=[];remaining=s.st_size
  while remaining:
   b=os.read(ffd,min(65536,remaining));need(b);parts.append(b);remaining-=len(b)
  need(same(s,os.fstat(ffd)) and same(s,os.stat(n,dir_fd=dfd,follow_symlinks=False)))
  raw=json.loads(b''.join(parts));need(type(raw) is dict and set(raw)=={'sha256','plan'} and type(raw['sha256']) is str and re.fullmatch('[a-f0-9]{64}',raw['sha256']))
  result=original_guard(raw['plan'])
  need(names==sorted(os.listdir(dfd)) and all(same(stats[n],os.stat(n,dir_fd=dfd,follow_symlinks=False)) for n in names) and same(ds,os.fstat(dfd)) and same(ds,J.lstat()) and same(rootst,os.fstat(rootfd)) and same(rootst,ROOT.lstat()))
 finally:
  failed=False
  for fd in (ffd,dfd,rootfd):
   if fd is not None:
    try:os.close(fd)
    except BaseException:failed=True
  need(not failed)
 v={'task':'A105','runId':RUN,'status':'ORIGINAL_LOG_GUARD_PREDICATES_PROJECTED','scopePin':public_pin(E/'LOG-GUARD-SCOPE.json'),'sourcePin':scope['sourcePin'],'selectedPlanFiles':1,'privateBytesRead':s.st_size,**result,'restorationCommitOutcome':'UNKNOWN','restorationSuccessProven':False,'rollbackProven':False,'SQL':0,'nativeWrites':0,'rawValuesRowsIdsSqlMessagesHashesCredentialsExported':False}
 put(E/'LOG-GUARD-PROJECTION.json',v);print(json.dumps(v))
if __name__=='__main__':
 try:main()
 except BaseException:
  v={'task':'A105','status':'A105_LOG_GUARD_REFUSED','rawExported':False,'restorationCommitOutcome':'UNKNOWN','SQL':0,'nativeWrites':0}
  try:
   if SCOPE_ARGUMENT is not None and E.is_absolute() and E.name=='evidence' and E.is_relative_to(pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task')) and not E.is_relative_to(PRIOR_E.parents[2]) and E.resolve()==E and not (E/'LOG-GUARD-PROJECTION.json').exists():put(E/'LOG-GUARD-PROJECTION.json',v)
  except BaseException:pass
  print(json.dumps(v));sys.exit(1)

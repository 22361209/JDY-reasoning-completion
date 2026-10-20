"""One exact closed A105 frozen plan; numbering-guard predicates only. No runtime imports."""
import os, pathlib, stat, json, hashlib, re, sys, decimal, urllib.parse
F=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-numbering-prefix-20261020-1308')
E=F/'evidence'
C=pathlib.Path('/private/tmp/a224-current-a105-numbering-prefix.json')
RUN='6578f93929b54dbb8884d9b6dd047867'
ROOT=pathlib.Path('/private/tmp/a224-a105-'+RUN)
J=ROOT/'private'
TARGET=J/'000299-plan-frozen.json'
EXACT=69297061
HARD=128*1024*1024
PRIOR=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-recovery-contract-20261020-1139')
PE=PRIOR/'execution-r4/original/evidence'
R=pathlib.Path('/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository')
P=R/'tools/a224-a119-java-config-recovery/next-a105-simple-path-r4'
INPUT_NAMES=('A105-OUTER-RESULT.json','A105-EXECUTION-RESULT.json','ACTUAL-REVIEW.json','POSTFLIGHT.json','PSQL-RECEIPT-PROJECTION.json','PSQL-RECEIPT-ACTUAL-REVIEW.json','PSQL-RECEIPT-EXECUTION.json')
PRODUCT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a223-mac-drill-20261009/project/backend')
SOURCE_PATHS=tuple(map(str,(P/'stage/scripts/a105-initializer.mjs',P/'stage/scripts/a105-owner.mjs',P/'stage/project/scripts/helpers/a105-owned-restore.mjs',P/'EXTERNAL-INPUTS.json',PRODUCT/'src/main/java/com/jdy/erp/shared/application/NumberingService.java',PRODUCT/'src/main/resources/db/migration/V105__numbering_rule_reliability.sql')))
MUTABLE=(str(R/'docs/09-交接清单.md'),str(R/'docs/12-当前批次验收清单.md'),str(PRIOR/'CURRENT-14-STATUS.json'))
SAVED=(str(PRIOR/'evidence/contract-stage-frozen-public-inputs/docs/09-交接清单.md.txt'),str(PRIOR/'evidence/contract-stage-frozen-public-inputs/docs/12-当前批次验收清单.md.txt'),str(PRIOR/'evidence/contract-stage-frozen-public-inputs/external/CURRENT-14-STATUS.json'))
KINDS=(('order','salesOrder','sales_order','sales-orders','XSDD','XSDD'),('notice','deliveryNotice','delivery_notice','delivery-notices','FHTZD','FHTZD'),('out','salesOut','sales_out','sales-outs','XSCK','XSCKD'))
SEQ_KEYS={'id','account_set_id','document_type','prefix','last_number','width','description','enabled','version','updated_at'}
UUID=re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
REFUSED='A105_NUMBERING_PREFIX_REFUSED'
def need(v):
 if not v:raise RuntimeError(REFUSED)
def same(a,b):return all(getattr(a,k)==getattr(b,k) for k in ('st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns','st_nlink','st_mode','st_uid'))
def pairs(items):
 d={}
 for k,v in items:need(k not in d);d[k]=v
 return d
def loads(b):return json.loads(b,object_pairs_hook=pairs,parse_float=decimal.Decimal,parse_constant=lambda _:need(False))
def public_path(p):
 p=pathlib.Path(p);need(p.is_absolute() and not p.is_relative_to(ROOT) and not p.is_relative_to(pathlib.Path(str(ROOT)+'-credentials')) and p.resolve()==p);return p
def public_pin(p):
 p=public_path(p);s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_size<=256*1024*1024)
 fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW);h=hashlib.sha256()
 try:
  need(same(s,os.fstat(fd)));left=s.st_size
  while left:
   b=os.read(fd,min(1024*1024,left));need(b);left-=len(b);h.update(b)
  need(same(s,os.fstat(fd)) and same(s,p.lstat()))
 finally:os.close(fd)
 return {'path':str(p),'sha256':h.hexdigest(),'bytes':s.st_size}
def p3(p):
 need(type(p) is dict and set(p) in ({'path','sha256','bytes'},{'path','realpath','sha256','bytes'}))
 if 'realpath' in p:need(p['realpath']==p['path'])
 need(type(p['bytes']) is int and p['bytes']>=0 and type(p['sha256']) is str and re.fullmatch('[a-f0-9]{64}',p['sha256']))
 return {k:p[k] for k in ('path','sha256','bytes')}
def public_json(p):
 p=public_path(p);s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_size<=16*1024*1024)
 fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
 try:
  need(same(s,os.fstat(fd)));parts=[];left=s.st_size
  while left:
   b=os.read(fd,min(65536,left));need(b);parts.append(b);left-=len(b)
  need(same(s,os.fstat(fd)) and same(s,p.lstat()));return loads(b''.join(parts))
 finally:os.close(fd)
def put(p,v):
 need(p.parent==E and E.resolve()==E)
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
 fd=os.open(E,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 try:os.fsync(fd)
 finally:os.close(fd)
def meta(s,p):return {'path':str(p),'dev':s.st_dev,'ino':s.st_ino,'bytes':s.st_size,'mtimeNs':s.st_mtime_ns,'ctimeNs':s.st_ctime_ns,'mode':stat.S_IMODE(s.st_mode),'uid':s.st_uid,'nlink':s.st_nlink}
def directory(p,expected):
 need(p.resolve()==p);s=p.lstat();need(stat.S_ISDIR(s.st_mode) and stat.S_IMODE(s.st_mode)==0o700 and s.st_uid==501 and meta(s,p)==expected);return s
# SQL three-valued booleans: Python None is SQL UNKNOWN, never a permissive truth value.
def sql_or(*v):return True if any(x is True for x in v) else (None if any(x is None for x in v) else False)
def neq(a,b):return None if a is None or b is None else a!=b
def jsoneq(a,b):
 if a is None or b is None:return a is None and b is None
 if type(a) is bool or type(b) is bool:return type(a) is type(b) and a==b
 if isinstance(a,(int,decimal.Decimal)) and isinstance(b,(int,decimal.Decimal)):return a==b
 if type(a) is not type(b):return False
 if type(a) is dict:return a.keys()==b.keys() and all(jsoneq(a[k],b[k]) for k in a)
 if type(a) is list:return len(a)==len(b) and all(jsoneq(x,y) for x,y in zip(a,b))
 return a==b
def rows(text):
 need(type(text) is str);v=loads(text);need(type(v) is list and len(v)<=100000 and all(type(x) is dict for x in v));return v
def uuid(v):return type(v) is str and UUID.fullmatch(v) is not None
def seqrow(v):
 need(set(v)==SEQ_KEYS and uuid(v['id']) and uuid(v['account_set_id']))
 for k in ('document_type','prefix','description','updated_at'):need(v[k] is None or type(v[k]) is str)
 for k in ('last_number','version'):need(v[k] is None or type(v[k]) is int and -(2**63)<=v[k]<2**63)
 need(v['width'] is None or type(v['width']) is int and -(2**31)<=v['width']<2**31)
 need(v['enabled'] is None or type(v['enabled']) is bool)
def plus(v,n):
 v=0 if v is None else v;need(type(v) is int and -(2**63)<=v+n<2**63);return v+n
def allocation(prefix,width,number):
 if prefix is None or width is None:return None
 need(type(prefix) is str and type(width) is int and abs(width)<=1000000)
 text=str(number)
 # PostgreSQL LPAD(text,width,'0'): truncate on the right when text exceeds width.
 pad='' if width<=0 else (text[:width] if len(text)>=width else '0'*(width-len(text))+text)
 return prefix+pad

def project(plan):
 need(type(plan) is dict and type(plan['context']) is dict and type(plan['registry']) is dict)
 ctx=plan['context'];need(set(ctx)=={'database','databaseOid','systemIdentifier','user','accountSetId','actorId','actorUsername'})
 need(ctx['database']=='jdy_erp' and ctx['user']=='jdy' and all(type(ctx[k]) is str and re.fullmatch('[0-9]+',ctx[k]) for k in ('databaseOid','systemIdentifier')))
 account=ctx['accountSetId'];actor=ctx['actorId'];need(account=='00000000-0000-0000-0000-000000000001' and uuid(actor) and ctx['actorUsername']=='r_a105_'+RUN)
 reg=plan['registry'];need(reg['unknown'] is False and reg['commitAttempted'] is False)
 intents=reg['intents'];docs=reg['documents'];need(type(intents) is list and 0<len(intents)<=100000 and type(docs) is list and len(docs)<=100000)
 by={}
 for x in intents:
  need(type(x) is dict and x['state']=='COMPLETE' and x['bodyFinished'] is True and type(x['receiptId']) is str and x['receiptId'] and x['receiptId'] not in by)
  need(type(x['intent']) is dict and type(x['receipt']) is dict and x['receipt']['bodyFinished'] is True and type(x['receipt']['status']) is int and 100<=x['receipt']['status']<=599 and x['receipt']['runId']==RUN)
  by[x['receiptId']]=x
 seen=set();receipts=set();bound={k[0]:0 for k in KINDS}
 for doc in docs:
  need(type(doc) is dict and doc['kind'] in bound and uuid(doc['id']) and doc['id'] not in seen and type(doc['billNo']) is str and doc['billNo'] and doc['state'] in ('LIVE','DELETED'))
  seen.add(doc['id']);need(type(doc['lineIds']) is list and len(doc['lineIds'])>0 and all(uuid(x) for x in doc['lineIds']) and len(set(doc['lineIds']))==len(doc['lineIds']))
  cr=doc['creationReceipt'];need(type(cr) is dict and cr['bodyFinished'] is True and cr['status'] in (200,201) and cr['id']==doc['id'] and cr['billNo']==doc['billNo'] and cr['receiptId'] not in receipts)
  receipts.add(cr['receiptId']);x=by[cr['receiptId']];kind=next(k for k in KINDS if k[0]==doc['kind']);it=x['intent'];r=x['receipt'];body=it['body']
  need(it['pathname']=='/api/'+kind[3]+'/draft' and it['method']=='POST' and type(body) is dict and not body.get('billNo') and type(body['lines']) is list and len(body['lines'])==len(doc['lineIds']))
  need(r['status']==cr['status'] and type(r['data']) is dict and r['data']['id']==doc['id'] and r['data']['billNo']==doc['billNo'])
  created=[v for v in rows(x['after'][kind[2]]) if v.get('id')==doc['id']]
  need(len(created)==1 and created[0].get('bill_no')==doc['billNo'] and created[0].get('created_by')==actor)
  if doc['state']=='DELETED':
   dr=doc['deletionReceipt'];rm=by[dr['receiptId']]
   need(dr['bodyFinished'] is True and dr['status']==200 and rm['receipt']['status']==200 and rm['intent']['method']=='DELETE' and rm['intent']['pathname']=='/api/'+kind[3]+'/'+urllib.parse.quote(doc['billNo'],safe="~!*'()-._"))
   rows(rm['before'][kind[2]])
  bound[doc['kind']]+=1
 # Retain the original LOGIN identity binding, without exporting any actor identity.
 need(type(reg['loginLogs']) is list and len(reg['loginLogs'])<=100000)
 for log in reg['loginLogs']:
  x=by[log['receiptId']];identity=x['receipt']['publicIdentity']
  need(x['intent']['kind']=='MANUAL_LOGIN' and x['intent']['roleCode']=='ADMIN' and x['intent']['accountSetCode']=='BLD-TEST' and x['receipt']['status']==200 and identity['userId']==actor and identity['username']==ctx['actorUsername'] and identity['accountSetId']==account)
 old=rows(plan['baseline']['document_number_sequence']);now=rows(plan['expected']['document_number_sequence'])
 for v in old+now:seqrow(v)
 matrix=[];allnonprefix=True;allknown=True
 for kind,typ,header,api,toolprefix,productprefix in KINDS:
  ds=[d for d in docs if d['kind']==kind];n=len(ds)
  bs=[v for v in old if v['account_set_id']==account and v['document_type']==typ]
  cs=[v for v in now if v['account_set_id']==account and v['document_type']==typ]
  need(len(bs)<=1 and len(cs)<=1);b=bs[0] if bs else None;c=cs[0] if cs else None
  get=lambda row,key:row[key] if row is not None else None
  active=n>0
  lastbad=neq(get(c,'last_number'),plus(get(b,'last_number'),n)) if active else False
  versionbad=neq(get(c,'version'),plus(get(b,'version'),n)) if active else False
  stablebad=(not jsoneq({k:v for k,v in c.items() if k not in ('last_number','version','updated_at')} if c is not None else None,{k:v for k,v in b.items() if k not in ('last_number','version','updated_at')})) if active and b is not None else False
  prefixbad=(get(c,'prefix')!=toolprefix) if active and b is None else False
  widthbad=(get(c,'width')!=6) if active and b is None else False
  enabledbad=(get(c,'enabled') is not True) if active and b is None else False
  absent=(c is None) if active else False
  nonprefix=[absent,lastbad,versionbad,stablebad,widthbad,enabledbad]
  condition=sql_or(*nonprefix,prefixbad)
  known=all(x is not None for x in nonprefix)
  nonprefixzero=all(x is False for x in nonprefix)
  receiptbad=0
  for i,doc in enumerate(ds):
   expected=allocation(get(c,'prefix'),get(c,'width'),plus(get(b,'last_number'),i+1))
   if doc['billNo']!=expected:receiptbad+=1
  matrix.append({'kind':kind,'active':active,'baselineRows':len(bs),'currentRows':len(cs),'registryDocuments':n,'matchedCompleteCreationReceipts':bound[kind],
   'receiptBindings':True,'observedRowMissingFailure':absent,'lastFormulaFailureSql':lastbad,'versionFormulaFailureSql':versionbad,'existingStableFieldsFailure':stablebad,
   'newOriginalToolPrefixFailure':prefixbad,'newProductPrefixMatches':(get(c,'prefix')==productprefix) if active and b is None else None,
   'newWidthFailure':widthbad,'newEnabledFailure':enabledbad,'naturalGuardConditionSql':condition,'naturalGuardWouldRaise':condition is True,
   'nonPrefixNumberingSubconditionsKnown':known,'zeroNonPrefixNumberingFailures':nonprefixzero,'allocationReceiptFailures':receiptbad,'allocationReceiptsAllExact':receiptbad==0})
  allknown=allknown and known;allnonprefix=allnonprefix and nonprefixzero
 out=matrix[2]
 only=allknown and allnonprefix and out['active'] and out['baselineRows']==0 and out['currentRows']==1 and out['newOriginalToolPrefixFailure'] is True and out['newProductPrefixMatches'] is True and all(x['allocationReceiptsAllExact'] for x in matrix) and all(x['naturalGuardWouldRaise']==(x['kind']=='out') for x in matrix)
 return {'numbering':matrix,'completedIntents':len(intents),'registryDocuments':len(docs),'matchedCompleteCreationReceipts':sum(bound.values()),'receiptBindings':True,'allNumberingSubconditionsKnown':allknown,'zeroNonPrefixNumberingFailures':allnonprefix,'onlyNumberingGuardFailureIsNewSalesOutPrefix':only,
  'otherRestoreGuardsVerified':False,'restorationCommitOutcome':'UNKNOWN','rollbackProven':False,'currentDatabasePostimageProven':False,'reuseApproved':False,'wholeOrdinalAccepted':False}

def check_freeze(c):
 need(public_pin(c['sourceFreezePin']['path'])==p3(c['sourceFreezePin']) and public_pin(c['publicPreservationMapPin']['path'])==p3(c['publicPreservationMapPin']))
 freeze=public_json(c['sourceFreezePin']['path']);need(freeze['task']=='A105' and freeze['runId']==RUN and freeze['mode']=='full' and len(freeze['files'])==1303)
 mapping=public_json(c['publicPreservationMapPin']['path']);need(len(mapping['files'])==3 and [x['originalFrozenPin']['path'] for x in mapping['files']]==list(MUTABLE) and [x['preservedPin']['path'] for x in mapping['files']]==list(SAVED))
 lookup={x['originalFrozenPin']['path']:x for x in mapping['files']};seen=set()
 for r in freeze['files']:
  q=p3(r);need(q['path'] not in seen);seen.add(q['path'])
  if q['path'] in lookup:
   item=lookup[q['path']];need(p3(item['originalFrozenPin'])==q and public_pin(item['preservedPin']['path'])==p3(item['preservedPin']) and all(item['preservedPin'][k]==q[k] for k in ('sha256','bytes')))
  else:need(public_pin(q['path'])==q)
 need(set(MUTABLE)<=seen)

def main():
 need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==1 and os.getuid()==501)
 c=public_json(C);scope=public_json(E/'NUMBERING-PREFIX-SCOPE.json');review=public_json(E/'NUMBERING-PREFIX-REVIEW.json')
 need(c['task']=='A105_NUMBERING_PREFIX_CONTRACT' and c['targetRunId']==RUN and c['outputRoot']==str(F) and c['priorFullRoot']==str(PE.parent) and c['targetMetadata']['path']==str(TARGET) and c['exactPrivateBytes']==EXACT and c['hardPrivateBytes']==HARD)
 need(scope['task']=='A105_NUMBERING_PREFIX_CONTRACT' and scope['runId']==RUN and scope['sourcePin']==public_pin(pathlib.Path(__file__).resolve()) and scope['contextPin']==public_pin(C) and scope['targetMetadata']==c['targetMetadata'] and scope['exactPrivateBytes']==EXACT and scope['hardPrivateBytes']==HARD and scope['outputRoot']==str(E))
 need(review['actualDiagnosticApproved'] is True and review['openP1']==0 and review['openP2']==0 and review['sourcePin']==scope['sourcePin'] and review['scopePin']==public_pin(E/'NUMBERING-PREFIX-SCOPE.json'))
 need(scope['taskPin']==public_pin(F/'TASK.json') and scope['authorizationPin']==public_pin(F/'CONTINUATION-AUTHORIZATION.json'))
 need([x['path'] for x in scope['inputPins']]==[str(PE/n) for n in INPUT_NAMES] and [x['path'] for x in scope['sourcePins']]==list(SOURCE_PATHS))
 for x in scope['inputPins']+scope['sourcePins']:need(public_pin(x['path'])==p3(x))
 need(scope['sourceFreezePin']==c['sourceFreezePin'] and scope['publicPreservationMapPin']==c['publicPreservationMapPin'] and public_pin(c['priorDeliveryPin']['path'])==p3(c['priorDeliveryPin']))
 proof=public_json(E/'CONTRACT-SOURCE-PROOF.json');need(scope['contractSourceProofPin']==public_pin(E/'CONTRACT-SOURCE-PROOF.json') and proof['defaultPrefixMap']=={'salesOrder':'XSDD','deliveryNotice':'FHTZD','salesOut':'XSCKD'} and proof['singleClassRuleConstructorVerified'] is True and proof['productCodeExecuted'] is False)
 need(public_pin(proof['jarPin']['path'])==p3(proof['jarPin']) and p3(public_json(P/'EXTERNAL-INPUTS.json')['jar'])==p3(proof['jarPin']) and proof['singleClassSha256']=='041ec3fe4cdcb682bc6829a1691fcc0aa52dc6f2792b6238757ad6df56e32a53')
 check_freeze(c)
 outer=public_json(PE/'A105-OUTER-RESULT.json');life=outer['lifecycle'];need(outer['task']=='A105' and outer['runId']==RUN and outer['mode']=='full' and outer['status']=='FAILED_RETAIN' and all(life[k] is True for k in ('closed','childClosed','processGroupEmpty','outputDescriptorsClosed')) and type(life['startedNs']) is int and type(life['endedNs']) is int and life['startedNs']<=life['endedNs'])
 need(outer['resultPin']==public_pin(PE/'A105-EXECUTION-RESULT.json'))
 actual=public_json(PE/'ACTUAL-REVIEW.json');need(actual['runId']==RUN and actual['recordAccepted'] is True and actual['wholeOrdinalAccepted'] is False and actual['outerPin']==public_pin(PE/'A105-OUTER-RESULT.json') and actual['postflightPin']==public_pin(PE/'POSTFLIGHT.json') and actual['sourceFreezePin']==c['sourceFreezePin'] and actual['resultPin']==outer['resultPin'])
 pg=public_json(PE/'PSQL-RECEIPT-PROJECTION.json');pr=public_json(PE/'PSQL-RECEIPT-ACTUAL-REVIEW.json')
 need(pg['runId']==RUN and pg['originalGuard']=='A105_NUMBERING_NATURAL_PROGRESS' and pg['errorEntries']==1 and pg['psqlCode']==3 and pg['psqlClosed'] is True and pg['psqlTimedOut'] is False and pg['truncated'] is False and pr['classificationAccepted'] is True and pr['openP1']==0 and pr['openP2']==0 and pr['projectionPin']==public_pin(PE/'PSQL-RECEIPT-PROJECTION.json') and pr['executionReceiptPin']==public_pin(PE/'PSQL-RECEIPT-EXECUTION.json') and pr['fullActualReviewPin']==public_pin(PE/'ACTUAL-REVIEW.json'))
 es=E.lstat();need(E.resolve()==E and stat.S_ISDIR(es.st_mode) and stat.S_IMODE(es.st_mode)==0o700 and es.st_uid==501)
 need(type(scope['directoryMetadata']) is list and [x['path'] for x in scope['directoryMetadata']]==[str(ROOT),str(J)])
 put(E/'NUMBERING-PREFIX-ATTEMPT.json',{'task':'A105_NUMBERING_PREFIX_CONTRACT','runId':RUN,'scopePin':public_pin(E/'NUMBERING-PREFIX-SCOPE.json'),'attempts':1,'privateFiles':1,'exactPrivateBytes':EXACT,'hardPrivateBytes':HARD,'SQL':0,'nativeWrites':0})
 rootfd=dfd=ffd=None
 try:
  rootst=directory(ROOT,scope['directoryMetadata'][0]);rootfd=os.open(ROOT,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW);need(same(rootst,os.fstat(rootfd)))
  ds=directory(J,scope['directoryMetadata'][1]);dfd=os.open('private',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=rootfd);need(same(ds,os.fstat(dfd)))
  names=sorted(os.listdir(dfd));need(0<len(names)<=4096 and all(n=='a105-initial-hash.json' or re.fullmatch(r'[0-9]{6}-[a-z][a-z-]*\.json',n) for n in names) and [n for n in names if re.fullmatch(r'[0-9]{6}-plan-frozen\.json',n)]==[TARGET.name])
  s=os.stat(TARGET.name,dir_fd=dfd,follow_symlinks=False);need(meta(s,TARGET)==c['targetMetadata'] and stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==501 and s.st_nlink==1 and s.st_size==EXACT and s.st_size<=HARD and life['startedNs']<=s.st_mtime_ns<=life['endedNs'] and life['startedNs']<=s.st_ctime_ns<=life['endedNs'])
  need(TARGET.resolve()==TARGET);ffd=os.open(TARGET.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=dfd);need(same(s,os.fstat(ffd)));parts=[];left=EXACT
  while left:
   b=os.read(ffd,min(65536,left));need(b);parts.append(b);left-=len(b)
  need(same(s,os.fstat(ffd)) and same(s,os.stat(TARGET.name,dir_fd=dfd,follow_symlinks=False)))
  raw=loads(b''.join(parts));need(type(raw) is dict and set(raw)=={'sha256','plan'} and type(raw['sha256']) is str and re.fullmatch('[a-f0-9]{64}',raw['sha256']))
  result=project(raw['plan'])
  need(names==sorted(os.listdir(dfd)) and same(s,os.fstat(ffd)) and same(s,os.stat(TARGET.name,dir_fd=dfd,follow_symlinks=False)) and same(ds,os.fstat(dfd)) and same(ds,J.lstat()) and same(rootst,os.fstat(rootfd)) and same(rootst,ROOT.lstat()))
 finally:
  closefailed=False
  for fd in (ffd,dfd,rootfd):
   if fd is not None:
    try:os.close(fd)
    except BaseException:closefailed=True
  need(not closefailed)
 need(scope['contextPin']==public_pin(C) and review['scopePin']==public_pin(E/'NUMBERING-PREFIX-SCOPE.json') and scope['sourcePin']==public_pin(pathlib.Path(__file__).resolve()))
 out={'task':'A105_NUMBERING_PREFIX_CONTRACT','runId':RUN,'status':'NUMBERING_GUARD_PREDICATES_PROJECTED','selectedPrivateFiles':1,'privateBytesRead':EXACT,'privateDescriptorsClosed':True,'directoryAndFileMetadataStable':True,'frozenPublicInputsVerified':1303,'preservedFrozenInputsVerified':3,'currentFrozenInputsVerified':1300,'privateSnapshotsDecodedInternally':True,'rawRowsIdsNumbersSqlMessagesHashesOrCredentialsExported':False,'SQL':0,'nativeWrites':0,'browser':0,**result}
 put(E/'NUMBERING-PREFIX-PROJECTION.json',out);print(json.dumps(out,ensure_ascii=False))
if __name__=='__main__':
 try:main()
 except BaseException:
  print(json.dumps({'task':'A105_NUMBERING_PREFIX_CONTRACT','runId':RUN,'status':REFUSED,'rawExported':False,'restorationCommitOutcome':'UNKNOWN','onlyNumberingGuardFailureIsNewSalesOutPrefix':None,'SQL':0,'nativeWrites':0}));sys.exit(1)

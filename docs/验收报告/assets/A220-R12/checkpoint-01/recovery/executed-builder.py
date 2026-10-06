from pathlib import Path
from decimal import Decimal
from datetime import datetime,timedelta,timezone
import json,hashlib,re,os,importlib.util,subprocess,ast
os.umask(0o077)
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');P=Path('/tmp/a220-r12-incident-private-03');Q=Path('/tmp/a220-r12-recovery-plan-private-04');Q.mkdir(mode=0o700,exist_ok=False)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
sp=importlib.util.spec_from_file_location('runtime',R/'scripts/erp-isolated-runtime.py');m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m);docker=m.Docker();s=json.loads((P/'snapshot-private.json').read_text());assert sha(P/'snapshot-private.json')=='c83d7f0aa51bca4fa2b26f4346c53f5ccac9039f9b04ae4535dd47cd026e7a9b';own=s['owned'];cid=s['postgres']['id'];child=json.loads((R/'verification/a112-b9cb4447-2668-45e1-abf3-681af58f7c68-result.json').read_text());parentsha='8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d';parentp=R/'verification/a220/final-full-02/parent-result.json';assert sha(parentp)==parentsha
start=datetime.fromisoformat(child['startedAt'].replace('Z','+00:00'));end=datetime.fromisoformat(child['finishedAt'].replace('Z','+00:00'));parse=lambda x:datetime.fromisoformat(x.replace('Z','+00:00'));dec=lambda x:Decimal(str(x));orders=own['sales_order'];notice=own['delivery_notice'][0];txn=own['inv_stock_txn'][0];nl=own['delivery_notice_line'][0];balance=s['stockBalance'];customer=next(x for x in s['allRows']['md_customer'] if x['code']=='KH-001');products={x['code']:x for x in s['allRows']['md_product']};warehouses={x['code']:x for x in s['allRows']['md_warehouse']};account=next(x for x in s['allRows']['sys_account_set'] if x['code']=='BLD-TEST');actor=next(x for x in s['allRows']['sys_user'] if x['id']==s['creatorId'])
assert actor['enabled'] is False and actor['password_hash']=='{disabled}' and actor['active_session_token'] is None
assert account['schema_name']=='public' and len(orders)==25 and len(own['sales_order_line'])==26 and s['externalReferences']==[] and s['otherSchemas']==[]
for i,h in enumerate(orders):
 assert h['id']==s['orderUUIDReceipts'][h['bill_no']] and h['bill_no']==child['seededOrderNos'][i] and h['created_by']==s['creatorId'] and h['customer_id']==customer['id']
 assert h['status']=='AUDITED' and h['version']==1 and h['out_status']=='NOT_OUT' and h['close_status']=='OPEN' and h['frozen_status']=='NORMAL' and h['bill_date']=='2026-06-26' and h['remark']=='A112 table core '+child['batch'] and h['reversed_at'] is None
 assert start<=parse(h['created_at'])<=parse(h['updated_at'])<=end
 lines=sorted([x for x in own['sales_order_line'] if x['order_id']==h['id']],key=lambda x:x['line_no']);specs=[('CP-001','CK-001',8,86,'A112 line 1','2026-07-06'),('PJ-014','CK-002',3,12,'A112 line 2','2026-07-07')] if i==0 else [('CP-001','CK-001',i+1,86,'A112 flex row '+str(i+1),'2026-07-06')]
 assert len(lines)==len(specs)
 for j,(line,(p,w,q,price,remark,date)) in enumerate(zip(lines,specs),1):
  assert line['line_no']==j and line['product_id']==products[p]['id'] and line['warehouse_id']==warehouses[w]['id'] and dec(line['qty'])==q and dec(line['unit_price'])==price and dec(line['tax_rate'])==13 and dec(line['shipped_qty'])==0 and line['line_remark']==remark and line['plan_delivery_date']==date and line['line_close_status']=='OPEN' and line['line_frozen_status']=='NORMAL' and line['source_order_no'] is None and line['source_line_no'] is None
assert notice['bill_no']==child['noticeNo'] and notice['created_by']==s['creatorId'] and notice['customer_id']==customer['id'] and notice['remark']=='A112 stock scroll '+child['batch'] and notice['status']=='AUDITED' and notice['version']==1 and notice['close_status']=='OPEN' and notice['frozen_status']=='NORMAL' and notice['bill_date']=='2026-06-26';assert start<=parse(notice['created_at'])<=parse(notice['updated_at'])<=end
assert nl['bill_id']==notice['id'] and nl['line_no']==1 and nl['source_order_no']==orders[0]['bill_no'] and nl['source_line_no']==1 and dec(nl['qty'])==8 and nl['product_id']==products['CP-001']['id'] and nl['warehouse_id']==warehouses['CK-001']['id'] and nl['line_remark']=='A112 stock line' and dec(nl['unit_price'])==86 and dec(nl['tax_rate'])==13 and nl['plan_delivery_date']=='2026-07-06' and nl['line_close_status']=='OPEN' and nl['line_frozen_status']=='NORMAL'
assert txn['source_bill_id']==notice['id'] and txn['source_bill_line_id']==nl['id'] and txn['source_bill_no']==notice['bill_no'] and txn['source_bill_type']=='DELIVERY_NOTICE' and txn['txn_type']=='DELIVERY_NOTICE_RESERVE' and txn['posting_action']=='RESERVE' and txn['trace_quality']=='EXACT' and txn['reversal_of_txn_id'] is None and dec(txn['qty_delta'])==0 and dec(txn['amount'])==0 and txn['account_set_id']==account['id'] and txn['product_id']==nl['product_id'] and txn['warehouse_id']==nl['warehouse_id'] and start<=parse(txn['occurred_at'])<=end
assert (balance['account_set_id'],balance['product_id'],balance['warehouse_id'])==(txn['account_set_id'],txn['product_id'],txn['warehouse_id']) and dec(balance['qty_on_hand'])==dec(balance['qty_available'])+dec(balance['qty_reserved']) and dec(balance['qty_reserved'])>=8
ids={x['id'] for a in own.values() for x in a};bills={x['bill_no'] for x in orders+[notice]}
def strings(x):
 if isinstance(x,str):yield x
 elif isinstance(x,dict):
  for v in x.values():yield from strings(v)
 elif isinstance(x,list):
  for v in x:yield from strings(v)
external=[]
for t,rows in s['allRows'].items():
 for row in rows:
  if t in own and row.get('id') in {x['id'] for x in own[t]}:continue
  hits=[v for v in strings(row) if any(k in v for k in ids|bills)]
  if hits:external.append(t)
assert not external
for rel in s['metadata']['relations']:
 if rel['name'] not in set(own)|{'inv_stock_balance'}:continue
 assert rel['kind']=='r' and not rel['rls'] and not rel['forceRls'] and not rel['rules'] and not rel['parents'];assert all(x['internal'] or 'DELETE' not in x['definition'] for x in rel['triggers']);assert rel['name']!='inv_stock_balance' or all(x['internal'] for x in rel['triggers'])
names=sorted(s['allRows']);assert len(names)==105
lit=lambda x:"'"+str(x).replace("'","''")+"'"
def ident(x):assert re.fullmatch('[a-z][a-z0-9_]{0,62}',x);return '"'+x+'"'
def js(x):return lit(json.dumps(x,ensure_ascii=False,separators=(',',':'),allow_nan=False))+'::jsonb'
rows=lambda t,p='TRUE':f"(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.{ident(t)} r WHERE {p})"
digest=lambda e:f"encode(public.digest(({e})::text,'sha256'),'hex')"
protected={t:[r for r in values if (t not in own or r.get('id') not in {x['id'] for x in own[t]}) and (t!='inv_stock_balance' or r['id']!=balance['id'])] for t,values in s['allRows'].items()}
predicates={t:'TRUE' for t in names}
for t,rs in own.items():predicates[t]='r.id NOT IN ('+','.join(lit(x['id'])+'::uuid' for x in rs)+')'
predicates['inv_stock_balance']='r.id<>'+lit(balance['id'])+'::uuid'
protect='(SELECT jsonb_object_agg(name,hash) FROM (VALUES '+','.join('('+lit(t)+','+digest(rows(t,predicates[t]))+')' for t in names)+') original(name,hash))'
complete='(SELECT jsonb_object_agg(name,data) FROM (VALUES '+','.join('('+lit(t)+','+rows(t)+')' for t in names)+') complete(name,data))'
# JSONB equality preserves exact numeric values while tolerating insignificant scale;
# digest byte pins come from actual PostgreSQL representation, never Python float formatting.
expectedSQL="BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT jsonb_build_object('snapshotMatches',"+complete+' IS NOT DISTINCT FROM '+js(s['allRows'])+",'protected',"+protect+'); COMMIT;'
qfile=Q/'expected-hashes-private.sql';qfile.write_text(expectedSQL)
proc=subprocess.run(['/Applications/Docker.app/Contents/Resources/bin/docker','--host','unix://'+str(Path.home()/'.docker/run/docker.sock'),'exec','-i',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-f','-'],input=expectedSQL,capture_output=True,text=True,timeout=60);assert proc.returncode==0;observed=json.loads(proc.stdout);assert observed['snapshotMatches'];expected=observed['protected'];(Q/'protected-expected-private.json').write_text(json.dumps(expected))
owned='(SELECT jsonb_object_agg(name,data) FROM (VALUES '+','.join('('+lit(t)+','+rows(t,'r.id IN ('+','.join(lit(x['id'])+'::uuid' for x in rs)+')')+')' for t,rs in own.items())+') own(name,data))'
# Sort expected owned arrays by the same PostgreSQL to_jsonb text ordering via a read-only normalization.
normSQL='SELECT jsonb_object_agg(name,data) FROM (VALUES '+','.join('('+lit(t)+', (SELECT jsonb_agg(v ORDER BY v::text) FROM jsonb_array_elements('+js(rs)+') v))' for t,rs in own.items())+') own(name,data);'
raw=docker.command(['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c',normSQL]);ownsorted=json.loads(raw)
bal=f"(SELECT to_jsonb(r) FROM public.inv_stock_balance r WHERE r.id={lit(balance['id'])}::uuid)";context=f"jsonb_build_object('database',current_database(),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'pgStartedAt',pg_postmaster_start_time(),'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),'tables',(SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'),'tenantSchemas',(SELECT COALESCE(jsonb_agg(nspname ORDER BY nspname),'[]'::jsonb) FROM pg_namespace WHERE nspname LIKE 'tenant_%'))"
ctx={k:s['metadata'][k] for k in ['database','databaseOid','pgStartedAt','schemaOid']};ctx.update(tables=names,tenantSchemas=[])
inspector=ast.parse(Path('/tmp/a220-r12-inspect.py').read_text());metadata_expression=next(node.value.args[0].value for node in inspector.body if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='metadata' for t in node.targets))[7:];assert metadata_expression.startswith('jsonb_build_object(')
metadata_assert=f" OR ({metadata_expression}) IS DISTINCT FROM {js(s['metadata'])}"
settings="SET search_path TO pg_catalog, public; SET timezone TO 'UTC'; SET datestyle TO 'ISO, YMD'; SET statement_timeout TO '45s'; SET lock_timeout TO '5s';"
fresh=f"{settings}\nBEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT jsonb_build_object('owned',{owned},'balance',{bal},'protected',{protect},'context',{context},'metadata',({metadata_expression})); COMMIT;"
(Q/'fresh.sql').write_text(fresh);(Q/'before-private.json').write_text(json.dumps({'owned':ownsorted,'balance':balance,'protected':expected,'context':ctx,'metadata':s['metadata']},ensure_ascii=False))
rels=','.join('public.'+ident(t) for t in names);checks=f"IF {context} IS DISTINCT FROM {js(ctx)} OR {owned} IS DISTINCT FROM {js(ownsorted)} OR {bal} IS DISTINCT FROM {js(balance)} OR {protect} IS DISTINCT FROM {js(expected)} {metadata_assert} THEN RAISE EXCEPTION 'A112_R12_EXACT_CAS_REFUSAL'; END IF;"
stmt=f"{settings}\nSET application_name TO 'a220-r12-b9cb4447-recovery'; BEGIN; LOCK TABLE {rels} IN ACCESS EXCLUSIVE MODE; DO $recovery$ DECLARE n integer; updated jsonb; BEGIN {checks}\n"
# Only this incident's eight-unit reservation contribution is compensated. Original metadata is not reconstructed.
stmt+=f"UPDATE public.inv_stock_balance SET qty_reserved=qty_reserved-8,qty_available=qty_available+8,version=version+1,updated_at=transaction_timestamp() WHERE id={lit(balance['id'])}::uuid AND version={balance['version']}; GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'A112_R12_BALANCE_COUNT'; END IF;\n"
for t in ['inv_stock_txn','delivery_notice_line','delivery_notice','sales_order_line','sales_order']:
 rs=own[t];stmt+=f"DELETE FROM public.{ident(t)} WHERE id IN ({','.join(lit(x['id'])+'::uuid' for x in rs)}); GET DIAGNOSTICS n=ROW_COUNT; IF n<>{len(rs)} THEN RAISE EXCEPTION 'A112_R12_DELETE_COUNT_{t}'; END IF;\n"
expectedbal={**balance,'qty_reserved':float(dec(balance['qty_reserved'])-8),'qty_available':float(dec(balance['qty_available'])+8),'version':balance['version']+1};expectedbal.pop('updated_at')
stmt+=f"updated:={bal}; IF updated IS NULL OR (updated-'updated_at') IS DISTINCT FROM {js(expectedbal)} OR (updated->>'updated_at')::timestamptz IS DISTINCT FROM transaction_timestamp() OR {protect} IS DISTINCT FROM {js(expected)} OR {context} IS DISTINCT FROM {js(ctx)} {metadata_assert} THEN RAISE EXCEPTION 'A112_R12_AFTER_IMAGE_REFUSAL'; END IF;\n"
for t,rs in own.items():stmt+=f"IF EXISTS(SELECT 1 FROM public.{ident(t)} WHERE id IN ({','.join(lit(x['id'])+'::uuid' for x in rs)})) THEN RAISE EXCEPTION 'A112_R12_RESIDUE'; END IF;\n"
stmt+="END $recovery$;\n";footer="SELECT jsonb_build_object('transactionCompleted',true,'reservationReleased',8,'ownedRowsDeleted',54,'protectedTables',105);\n"
(Q/'commit.sql').write_text(stmt+'COMMIT;\n'+footer.replace("'transactionCompleted',true", "'transactionCompleted',true,'terminal','COMMIT'"));(Q/'rollback.sql').write_text(stmt+'ROLLBACK;\n'+footer.replace("'transactionCompleted',true", "'transactionCompleted',true,'terminal','ROLLBACK'"));wrong_balance={**balance,'version':balance['version']+1};assert stmt.count(js(balance))==1;(Q/'wrong.sql').write_text(stmt.replace(js(balance),js(wrong_balance),1)+'ROLLBACK;\n');(Q/'after.sql').write_text(fresh)
plan={'taskId':'A220-R12','kind':'Exact A112 second-full owned fixture compensation candidate','incidentRunId':child['runId'],'parentRunId':s['parentRunId'],'privateDir':str(Q),'privateSnapshotSha256':sha(P/'snapshot-private.json'),'sources':s['sources'],'creatorDisabled':True,'ordersBoundByActualListUUIDs':25,'noticeIdentity':'returned exact billNo + unique batch remark + exact suite creator + source order/line + one exact RESERVE in child interval','ownedUUIDs':{t:[x['id'] for x in rs] for t,rs in own.items()},'ownedCounts':{t:len(rs) for t,rs in own.items()},'noticeBillNo':notice['bill_no'],'externalReferences':0,'recursiveOriginalRowReferencesAbsent':True,'originalTables':105,'originalRowsProtectedExceptPreciselyCompensatedBalance':True,'balanceDelta':{'id':balance['id'],'reserved':-8,'available':8,'onHand':0,'version':1,'updatedAt':'exact transaction_timestamp()','before':{k:balance[k] for k in ['qty_on_hand','qty_reserved','qty_available','version']},'after':{k:expectedbal[k] for k in ['qty_on_hand','qty_reserved','qty_available','version']}},'sequencePolicy':'all current numbering rows preserved; no rollback/reuse','oldMetadataLimit':'No pre-A112 balance metadata snapshot: do not claim old version/updated_at restoration. This one controlled compensation advances metadata, other fields unchanged.','targetTablesHaveNoDeleteSideEffects':True,'targetBalanceHasNoUpdateSideEffects':True,'processRequirement':'all registered application processes and sessions closed; canonical exclusive suite claim; fresh exact graph/context/hashes equal plan after stop','builderSha256':sha(Path(__file__)),'inspectorSha256':sha(Path('/tmp/a220-r12-inspect.py')),'negativeCAS':'same real CAS with only expected shared balance.version changed from 1135 to 1136','receiptAfterTransactionTerminal':True,'metadataCASWithinTransaction':True,'sql':{k:{'sha256':sha(Q/(k+'.sql')),'bytes':(Q/(k+'.sql')).stat().st_size} for k in ['fresh','after','wrong','rollback','commit']},'safeToExecute':False,'mutationExecuted':False}
Path('/tmp/a220-r12-incident-concrete-plan-safe.json').write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'planSha256':sha(Path('/tmp/a220-r12-incident-concrete-plan-safe.json')),'counts':plan['ownedCounts'],'sqlBytes':plan['sql']['commit']['bytes'],'compensation':plan['balanceDelta'],'mutationExecuted':False},ensure_ascii=False))

from pathlib import Path
import json,hashlib,importlib.util,os,re,datetime,subprocess
os.umask(0o077)
R=Path('/Users/linzhenyue/Projects/JDY 推理补完');P=Path('/tmp/a220-r12-incident-private-03');P.mkdir(mode=0o700,exist_ok=False)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def load(p,s=None):
 p=Path(p);assert not p.is_symlink();b=p.read_bytes();assert s is None or hashlib.sha256(b).hexdigest()==s;return json.loads(b)
child=load(R/'verification/a112-b9cb4447-2668-45e1-abf3-681af58f7c68-result.json','1a9733f22a10a72b047bed22906893fa06d3e1858c060c8ef521f678b544ee27');parent=load(R/'verification/a220/final-full-02/parent-result.json','8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d');closure=load(R/'verification/a220/final-full-02/closure-review.json')
assert parent['runId']=='5c16e44b2f09466f99f10de69cb26e61' and all(closure['closureChecks'].values());assert not child['ok'] and child['quoteCleanup']['ok'] and child['quoteCleanup']['absenceStatus']==404
sp=importlib.util.spec_from_file_location('runtime',R/'scripts/erp-isolated-runtime.py');m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m);docker=m.Docker();state=load(R/'verification/a207/isolated-runtime-state.json');assert state['checksum']==m.checksum(state)
cid=state['containers']['postgres']['id'];assert cid=='fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805';pg=docker.inspect('container',cid);assert pg['state']['Running'] and pg['name']=='jdy-erp-postgres'
base=load('/tmp/a220-report-test-runtime-state.json');assert docker.command(['info','--format','{{.ID}}'])==base['daemonId'];assert set(docker.objects('container'))=={x['id'] for x in base['baseline']};assert set(docker.objects('volume'))==set(base['volumes']);assert len(base['baseline'])==8 and len(base['volumes'])==11
for old in base['baseline']:
 now=docker.inspect('container',old['id']);assert now['id']==old['id'] and '/'+now['name']==old['name'] and now['imageId']==old['image'] and now['state']['StartedAt']==old['startedAt'] and now['mounts']==old['mounts']
def lit(v):return "'"+str(v).replace("'","''")+"'"
def ident(v):assert re.fullmatch('[a-z][a-z0-9_]{0,62}',v);return '"'+v+'"'
def query(q):
 raw=docker.command(['exec',cid,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','jdy','-d','jdy_erp','-c','BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; '+q+'; COMMIT;']);return json.loads(raw)
names=query("SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'");assert len(names)==105
orderNos=child['seededOrderNos'];assert len(orderNos)==25 and len(set(orderNos))==25
ownedUUID={}
for response in child['listResponses']:
 if response['listKey']=='sales-order-form-list' and response['status']==200:
  for row in response['rows']:
   if row['billNo'] in orderNos:
    assert row['billNo'] not in ownedUUID or ownedUUID[row['billNo']]==row['id'];ownedUUID[row['billNo']]=row['id']
assert set(ownedUUID)==set(orderNos) and len(set(ownedUUID.values()))==25
clauses={t:'TRUE' for t in names}
allrows=query('SELECT jsonb_object_agg(name,rows) FROM (VALUES '+','.join('('+lit(t)+', (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),\'[]\'::jsonb) FROM public.'+ident(t)+' r))' for t in names)+') snapshot(name,rows)')
metadata=query("SELECT jsonb_build_object('database',current_database(),'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'pgStartedAt',pg_postmaster_start_time(),'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),'relations',(SELECT jsonb_agg(jsonb_build_object('oid',c.oid::text,'name',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',t.oid::text,'definition',pg_get_triggerdef(t.oid),'internal',t.tgisinternal) ORDER BY t.oid),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid),'rules',(SELECT COALESCE(jsonb_agg(pg_get_ruledef(w.oid) ORDER BY w.oid),'[]'::jsonb) FROM pg_rewrite w WHERE w.ev_class=c.oid),'parents',(SELECT count(*) FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)) ORDER BY c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')),'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'source',f.conrelid::regclass::text,'target',f.confrelid::regclass::text,'definition',pg_get_constraintdef(f.oid),'delete',f.confdeltype) ORDER BY f.oid),'[]'::jsonb) FROM pg_constraint f WHERE f.contype='f'))")
orders=[r for r in allrows['sales_order'] if r['bill_no'] in orderNos];assert len(orders)==25;orders.sort(key=lambda x:orderNos.index(x['bill_no']))
notices=[r for r in allrows['delivery_notice'] if r['bill_no']==child['noticeNo']];assert len(notices)==1;notice=notices[0]
lines=[r for r in allrows['sales_order_line'] if r['order_id'] in ownedUUID.values()];nl=[r for r in allrows['delivery_notice_line'] if r['bill_id']==notice['id']]
stock=[r for r in allrows['inv_stock_txn'] if r['source_bill_id']==notice['id']];assert len(stock)==1 and len(nl)==1
bals=[r for r in allrows['inv_stock_balance'] if (r['account_set_id'],r['product_id'],r['warehouse_id'])==(stock[0]['account_set_id'],stock[0]['product_id'],stock[0]['warehouse_id'])];assert len(bals)==1
owned={'sales_order':orders,'sales_order_line':lines,'delivery_notice':notices,'delivery_notice_line':nl,'inv_stock_txn':stock}
ids={r['id'] for rows in owned.values() for r in rows};billnos=set(orderNos+[child['noticeNo']]);refs=[]
for t,rows in allrows.items():
 for row in rows:
  if t in owned and row['id'] in {r['id'] for r in owned[t]}:continue
  hit=[k for k,v in row.items() if isinstance(v,str) and (v in ids or v in billnos)]
  if hit:refs.append({'table':t,'id':row.get('id'),'columns':hit})
protected={t:[r for r in rows if t not in owned or r['id'] not in {q['id'] for q in owned[t]}] for t,rows in allrows.items()}
otherSchemas=query("SELECT COALESCE(jsonb_agg(nspname ORDER BY nspname),'[]'::jsonb) FROM pg_namespace WHERE nspname LIKE 'tenant_%'")
snapshot={'capturedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'incidentRunId':child['runId'],'parentRunId':parent['runId'],'creatorId':parent['preflight']['user']['fixtureUserId'],'orderUUIDReceipts':ownedUUID,'owned':owned,'stockBalance':bals[0],'allRows':allrows,'metadata':metadata,'externalReferences':refs,'dockerIdentity':docker.identity(),'postgres':pg,'redis':docker.inspect('container',state['containers']['redis']['id']),'otherSchemas':otherSchemas,'sources':{'child':sha(R/child['resultPath']),'parent':sha(R/'verification/a220/final-full-02/parent-result.json'),'closure':sha(R/'verification/a220/final-full-02/closure-review.json')}}
(P/'snapshot-private.json').write_text(json.dumps(snapshot,ensure_ascii=False,indent=2)+'\n')
summary={'capturedAt':snapshot['capturedAt'],'incidentRunId':child['runId'],'ownedCounts':{t:len(v) for t,v in owned.items()},'orderUUIDReceipts':len(ownedUUID),'noticeUUID':notice['id'],'allOwnedSameCreator':all(r.get('created_by')==snapshot['creatorId'] for r in orders+notices),'allHeaderAudited':all(r['status']=='AUDITED' for r in orders+notices),'headerRemarksMatch':all(r['remark']=='A112 table core '+child['batch'] for r in orders) and notice['remark']=='A112 stock scroll '+child['batch'],'lineCounts':len(lines),'externalReferences':refs,'publicTables':len(names),'otherTenantSchemas':len(otherSchemas),'reservation':{k:stock[0].get(k) for k in ['txn_type','source_bill_type','source_bill_id','source_bill_line_id','source_bill_no','posting_action','trace_quality','qty_delta','reversal_of_txn_id']},'balanceQuantity':{k:bals[0][k] for k in ['qty_on_hand','qty_available','qty_reserved','version']},'originalDockerResourcesUnchanged':True,'snapshotSha256':sha(P/'snapshot-private.json'),'mutationExecuted':False}
Path('/tmp/a220-r12-incident-inspection-safe.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n');print(json.dumps(summary,ensure_ascii=False))

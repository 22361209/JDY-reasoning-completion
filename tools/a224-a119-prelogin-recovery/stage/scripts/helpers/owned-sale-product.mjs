import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const lit=value=>"'"+String(value).replaceAll("'","''")+"'";
const hash=value=>createHash('sha256').update(value).digest('hex');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ident=value=>{assert(typeof value==='string'&&/^[a-z_][a-z0-9_]{0,62}$/.test(value),'A119_PRODUCT_REFERENCE_IDENTIFIER');return '"'+value+'"';};
const rows=(table,where='TRUE')=>`SELECT COALESCE(jsonb_agg(to_jsonb(r)::text ORDER BY r.id),'[]'::jsonb) FROM public.${table} r WHERE ${where}`;
const referenceSql=`SELECT jsonb_build_object(
 'category',(${rows('md_product_category',"code='CPZC'")}),
 'unit',(${rows('md_unit',"code='只'")}),
 'name',(${rows('md_product_name',"name='控制臂总成'")}),
 'customer',(${rows('md_customer',"code='KH-001'")}),
 'warehouse',(${rows('md_warehouse',"code='CK-001'")}))`;
const dependencySql=`SELECT COALESCE(jsonb_agg(jsonb_build_object('schema',n.nspname,'table',t.relname,'column',a.attname,'constraint',c.conname,'columns',cardinality(c.conkey),'referencedColumn',pa.attname,'definition',pg_get_constraintdef(c.oid,true)) ORDER BY n.nspname,t.relname,c.conname),'[]'::jsonb)
 FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class t ON t.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid AND a.attnum=c.conkey[1] LEFT JOIN pg_catalog.pg_attribute pa ON pa.attrelid=c.confrelid AND pa.attnum=c.confkey[1]
 WHERE c.contype='f' AND c.confrelid='public.md_product'::regclass`;
// Fixed public snapshot columns from the frozen V66/70/73/77/103/108/110/111/125 schema.
// Do not accept new text-reference columns merely because the catalog discovers them.
const snapshotTables=Object.freeze(['delivery_notice_line','other_stock_in_line','other_stock_out_line','outsourcing_material_issue_line','outsourcing_receipt_line','outsourcing_return_line','outsourcing_scrap_line','outsourcing_surface_process','outsourcing_work_order_component','outsourcing_work_order_line','production_completion_line','production_material_issue_line','production_material_return_line','production_material_scrap_line','production_plan','production_plan_line','production_task','production_task_material_snapshot','purchase_in_line','purchase_order_line','purchase_plan_line','purchase_requisition_line','purchase_return_line','sales_order_line','sales_out_line','sales_quote_line','sales_return_line','stock_count_gain_line','stock_count_line','stock_count_loss_line','stock_transfer_line']);
const snapshotColumns=Object.freeze(snapshotTables.map(table=>Object.freeze({schema:'public',table,column:'product_code_snapshot',kind:'r',type:'character varying(80)'})));
const snapshotCatalogSql=`SELECT COALESCE(jsonb_agg(jsonb_build_object('schema',n.nspname,'table',t.relname,'column',a.attname,'kind',t.relkind::text,'type',pg_catalog.format_type(a.atttypid,a.atttypmod)) ORDER BY t.relname COLLATE "C"),'[]'::jsonb)
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class t ON t.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
 WHERE n.nspname='public' AND a.attname='product_code_snapshot' AND a.attnum>0 AND NOT a.attisdropped`;

// One isolated fixture through the ordinary authenticated create/audit boundary.
// Complete rows and exact audit records stay in the private owner journal.
export function createOwnedSaleProduct({plan,actor,sql,persist,allowRead,assertCleanupReady}){
 assert(/^[0-9a-f]{32}$/.test(plan.runId)&&actor.username==='r_a119_normal_'+plan.runId&&uuid.test(actor.userId),'A119_PRODUCT_OWNER');
 assert(actor.roleCode==='ADMIN'&&actor.accountSetCode==='BLD-TEST'&&actor.accountSetId==='00000000-0000-0000-0000-000000000001','A119_PRODUCT_TENANT');
 assert.equal(plan.budget.a119OwnedSaleProducts,1);assert.equal(plan.budget.a119OwnedSaleProductAudits,1);assert.equal(typeof assertCleanupReady,'function');
 const code='A119-SALE-'+plan.runId.toUpperCase(),marker='A119-OWNED-PRODUCT:'+plan.runId;
 const readPath='/api/lists/product-master-list?keyword='+code+'&page=1&pageSize=200&scope=current';
 let entered=false,attempted=false,created,baseline,proof,closed=false;
 const safe=()=>{const o=plan.outcome;assert(o&&!o.sqlUnknown&&!o.sqlPending&&!o.httpUnknown&&!o.httpPending&&!o.clientUnknown&&!o.receiptUnknown&&!o.retainRequired,'A119_PRODUCT_OUTCOME_UNSAFE');};
 const json=statement=>{safe();return JSON.parse(sql(statement));};
 const productRows=()=>json('/* A119_SALE_PRODUCT_ROWS */ '+rows('md_product'));
 const references=()=>json('/* A119_SALE_PRODUCT_REFERENCES */ '+referenceSql);
 const dependencies=()=>json('/* A119_SALE_PRODUCT_DEPENDENCIES */ '+dependencySql);
 const snapshotCatalog=()=>json('/* A119_SALE_PRODUCT_SNAPSHOT_CATALOG */ '+snapshotCatalogSql);
 const noTextReferencesSql=`SELECT jsonb_build_object('outboxEmpty',NOT EXISTS(SELECT 1 FROM public.sys_outbox_event),'importEmpty',NOT EXISTS(SELECT 1 FROM public.md_import_batch),'ownedCodeAbsent',NOT (${snapshotTables.map(table=>`EXISTS(SELECT 1 FROM public.${ident(table)} WHERE product_code_snapshot=${lit(code)})`).join(' OR ')}))`;
 const verifyTextReferences=()=>{const columns=snapshotCatalog();assert.deepEqual(columns,snapshotColumns,'A119_PRODUCT_SNAPSHOT_CATALOG_DRIFT');assert.deepEqual(json('/* A119_SALE_PRODUCT_TEXT_REFERENCES */ '+noTextReferencesSql),{outboxEmpty:true,importEmpty:true,ownedCodeAbsent:true},'A119_PRODUCT_TEXT_REFERENCED');return columns;};
 const logSql=()=>rows('sys_operation_log',`target_id=${lit(created.id)}::uuid OR target_type='md_product' AND target_no=${lit(code)}`);
 const logs=()=>json('/* A119_SALE_PRODUCT_LOGS */ '+logSql());
 const receipt=state=>({kind:'A119_OWNED_SALE_PRODUCT',state,runId:plan.runId,id:created.id,code,actorId:actor.userId,accountSetId:actor.accountSetId,accountSetCode:'BLD-TEST',schema:'public',createStatus:201,auditStatus:200,readStatus:200,bodyFinished:true,fullRowSha256:hash(proof.row),auditRowCount:2,createdByThisRun:true,systemNoSequenceRewound:false});
 const session=async request=>{safe();const response=await request('/api/system/session',{method:'GET'});assert(response.bodyFinished===true&&response.status===200,'A119_PRODUCT_SESSION_UNKNOWN');const s=JSON.parse(response.text);assert(s.authenticated===true&&s.user?.username===actor.username&&s.user?.roleCode==='ADMIN'&&s.tenant?.id===actor.accountSetId&&s.tenant?.code==='BLD-TEST','A119_PRODUCT_SESSION_BINDING');safe();};
 const protectedRows=current=>current.filter(row=>JSON.parse(row).id!==created.id);
 function validateReferences(value){for(const [key,expected]of [['category','CPZC'],['unit','只'],['name','控制臂总成'],['customer','KH-001'],['warehouse','CK-001']]){assert(value[key]?.length===1,'A119_PRODUCT_EXACT_REFERENCE');const row=JSON.parse(value[key][0]);assert(uuid.test(row.id)&&row.enabled===true&&row.audit_status==='AUDITED'&&row[key==='name'?'name':'code']===expected,'A119_PRODUCT_REFERENCE_NOT_READY');}return value;}
 function validateDependencies(value){assert(Array.isArray(value)&&value.length>0,'A119_PRODUCT_REFERENCES_UNKNOWN');for(const row of value){assert(row.schema==='public'&&row.columns===1&&row.referencedColumn==='id'&&typeof row.definition==='string','A119_PRODUCT_REFERENCES_UNKNOWN');for(const key of ['table','column','constraint'])ident(row[key]);}return value;}
 function verifyRow(all,auditStatus,version){assert(all.length===baseline.products.length+1,'A119_PRODUCT_ROW_SET');assert.deepEqual(protectedRows(all),baseline.products,'A119_PRODUCT_ORIGINAL_ROWS_CHANGED');const found=all.filter(row=>JSON.parse(row).id===created.id);assert.equal(found.length,1);const row=JSON.parse(found[0]);assert(row.id===created.id&&row.code===code&&String(row.system_no)===created.systemNo&&row.name==='控制臂总成'&&row.remark===marker&&row.enabled===true&&row.audit_status===auditStatus&&row.version===version&&row.is_sale===true,'A119_PRODUCT_FULL_ROW');assert(row.product_category_id===JSON.parse(baseline.references.category[0]).id&&row.unit_id===JSON.parse(baseline.references.unit[0]).id,'A119_PRODUCT_REFERENCE_ID');assert.deepEqual(references(),baseline.references,'A119_PRODUCT_REFERENCE_DRIFT');assert.deepEqual(dependencies(),baseline.dependencies,'A119_PRODUCT_DEPENDENCY_DRIFT');return found[0];}
 function verifyLogs(value,actions){assert.equal(value.length,actions.length,'A119_PRODUCT_AUDIT_COUNT');const seen=[];for(const text of value){const l=JSON.parse(text);assert(uuid.test(l.id)&&l.module_code==='MASTER_DATA'&&l.target_type==='md_product'&&l.target_id===created.id&&l.target_no===code&&l.operated_by===actor.userId&&l.actor_username===actor.username&&l.actor_type==='USER'&&l.account_set_id===actor.accountSetId&&l.account_set_code==='BLD-TEST'&&l.success===true,'A119_PRODUCT_AUDIT_OWNERSHIP');assert.deepEqual(l.after_state,{auditStatus:l.action_code==='CREATE_MASTER_DATA'?'DRAFT':'AUDITED',enabled:true},'A119_PRODUCT_AUDIT_AFTER_STATE');assert.deepEqual(l.before_state,l.action_code==='CREATE_MASTER_DATA'?null:{auditStatus:'DRAFT',enabled:true},'A119_PRODUCT_AUDIT_BEFORE_STATE');seen.push(l.action_code);}assert.deepEqual(seen.sort(),[...actions].sort(),'A119_PRODUCT_AUDIT_ACTIONS');assert.equal(new Set(value.map(x=>JSON.parse(x).id)).size,value.length);}
 async function prepare(request){safe();assert(!entered&&!closed,'A119_PRODUCT_PREPARE_ONCE');entered=true;
  const account=json(`/* A119_SALE_PRODUCT_ACCOUNT */ SELECT json_build_object('id',id::text,'code',code,'schema',schema_name,'databaseMatches',database_name=current_database(),'enabled',enabled) FROM public.sys_account_set WHERE id=${lit(actor.accountSetId)}::uuid`);
  assert.deepEqual(account,{id:actor.accountSetId,code:'BLD-TEST',schema:'public',databaseMatches:true,enabled:true},'A119_PRODUCT_ACCOUNT');
  baseline={snapshotColumns:verifyTextReferences(),products:productRows(),references:validateReferences(references()),dependencies:validateDependencies(dependencies())};
  assert(!baseline.products.some(row=>JSON.parse(row).code===code),'A119_PRODUCT_CODE_EXISTS');
  assert.deepEqual(json(rows('sys_operation_log',`target_type='md_product' AND target_no=${lit(code)}`)),[],'A119_PRODUCT_AUDIT_EXISTS');
  await session(request);await persist({kind:'A119_SALE_PRODUCT_CREATE_INTENT',runId:plan.runId,code,marker,actorId:actor.userId,accountSetId:actor.accountSetId});safe();attempted=true;
  const response=await request('/api/master-data/product',{method:'POST',body:{code,name:'控制臂总成',category:'CPZC',unit:'只',isSale:'true',status:'启用',taxRate:'0',remark:marker}});
  assert(response.bodyFinished===true&&response.status===201,'A119_PRODUCT_CREATE_FAILED_OR_UNKNOWN');const data=JSON.parse(response.text);assert(uuid.test(data.id)&&/^[1-9][0-9]*$/.test(data.systemNo)&&data.code===code&&data.name==='控制臂总成','A119_PRODUCT_CREATE_ID');created={id:data.id,systemNo:data.systemNo};
  const draftRow=verifyRow(productRows(),'DRAFT',0),createLogs=logs();verifyLogs(createLogs,['CREATE_MASTER_DATA']);
  await persist({kind:'A119_SALE_PRODUCT_CREATE_PROVEN',runId:plan.runId,id:created.id,code,privateFullRow:draftRow,privateAuditRows:createLogs});safe();
  await session(request);await persist({kind:'A119_SALE_PRODUCT_AUDIT_INTENT',runId:plan.runId,id:created.id,code});safe();
  const audited=await request('/api/master-data/product/'+code+'/audit',{method:'POST'});assert(audited.bodyFinished===true&&audited.status===200,'A119_PRODUCT_AUDIT_FAILED_OR_UNKNOWN');const audit=JSON.parse(audited.text);assert(audit.id===created.id&&audit.code===code&&audit.name==='控制臂总成'&&audit.systemNo===created.systemNo&&audit.version===1&&audit.auditStatus==='已审核'&&audit.status==='启用','A119_PRODUCT_AUDIT_RESPONSE');
  const products=productRows(),row=verifyRow(products,'AUDITED',1),auditRows=logs();verifyLogs(auditRows,['CREATE_MASTER_DATA','AUDIT_MASTER_DATA']);assert(createLogs.every(old=>auditRows.includes(old)),'A119_PRODUCT_CREATE_AUDIT_DRIFT');const auditComparable=text=>Object.fromEntries(Object.entries(JSON.parse(text)).filter(([key])=>!['audit_status','version','updated_at'].includes(key)));assert.deepEqual(auditComparable(row),auditComparable(draftRow),'A119_PRODUCT_AUDIT_ROW_DRIFT');
  await allowRead({method:'GET',path:'/api/lists/product-master-list',receiptId:'A119-PRODUCT-'+created.id});safe();
  const read=await request(readPath,{method:'GET'});assert(read.bodyFinished===true&&read.status===200,'A119_PRODUCT_READ_UNKNOWN');const body=JSON.parse(read.text);assert(body.total===1&&body.rows?.length===1,'A119_PRODUCT_READ_SET');const item=body.rows[0];assert(item.id===created.id&&item.code===code&&item.name==='控制臂总成'&&item.systemNo===created.systemNo&&item.category==='成品总成'&&item.unit==='只'&&item.remark===marker&&item.isSale==='是'&&item.auditStatus==='已审核'&&item.status==='启用'&&item.version===1,'A119_PRODUCT_READ_BINDING');
  assert.deepEqual(productRows(),products,'A119_PRODUCT_READ_DRIFT');await session(request);proof={row,products,logs:auditRows};await persist({...receipt('CREATED_AUDITED_READ_BACK'),privateOriginalProducts:baseline.products,privateReferences:baseline.references,privateDependencies:baseline.dependencies,privateSnapshotColumns:baseline.snapshotColumns,privateFullRow:row,privateAuditRows:auditRows});safe();return Object.freeze({id:created.id,code});
 }
 async function cleanup(){await assertCleanupReady();safe();if(!attempted)return {created:false,closed:true};assert(proof&&created&&!closed,'A119_PRODUCT_UNKNOWN_RETAIN');
  assert.deepEqual(productRows(),proof.products,'A119_PRODUCT_CLEANUP_ROW_DRIFT');assert.deepEqual(references(),baseline.references,'A119_PRODUCT_CLEANUP_REFERENCE_DRIFT');assert.deepEqual(dependencies(),baseline.dependencies,'A119_PRODUCT_CLEANUP_DEPENDENCY_DRIFT');assert.deepEqual(logs(),proof.logs,'A119_PRODUCT_CLEANUP_LOG_DRIFT');
  assert.deepEqual(verifyTextReferences(),baseline.snapshotColumns,'A119_PRODUCT_CLEANUP_SNAPSHOT_CATALOG_DRIFT');
  const id=lit(created.id)+'::uuid',actorId=lit(actor.userId)+'::uuid';
  const tables=[...new Set(['md_product','md_product_category','md_unit','md_product_name','md_customer','md_warehouse','sys_user','sys_session_account_scope','sys_operation_log','sales_order','sales_order_line','sys_outbox_event','md_import_batch',...snapshotTables,...baseline.dependencies.map(x=>x.table)])].sort();
  const stmt=`/* A119_SALE_PRODUCT_EXACT_CLEANUP */ BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s';
   LOCK TABLE ${tables.map(t=>'public.'+ident(t)).join(',')} IN SHARE ROW EXCLUSIVE MODE;
   DO $sale_product$ BEGIN
    IF (${rows('md_product')}) IS DISTINCT FROM ${lit(JSON.stringify(proof.products))}::jsonb OR (${referenceSql}) IS DISTINCT FROM ${lit(JSON.stringify(baseline.references))}::jsonb OR (${dependencySql}) IS DISTINCT FROM ${lit(JSON.stringify(baseline.dependencies))}::jsonb OR (${logSql()}) IS DISTINCT FROM ${lit(JSON.stringify(proof.logs))}::jsonb THEN RAISE EXCEPTION 'A119_PRODUCT_CAS'; END IF;
    IF (${snapshotCatalogSql}) IS DISTINCT FROM ${lit(JSON.stringify(baseline.snapshotColumns))}::jsonb OR (${noTextReferencesSql}) IS DISTINCT FROM '{"outboxEmpty":true,"importEmpty":true,"ownedCodeAbsent":true}'::jsonb THEN RAISE EXCEPTION 'A119_PRODUCT_TEXT_REFERENCE_CAS'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.sys_user WHERE id=${actorId} AND username=${lit(actor.username)} AND active_session_token IS NULL AND active_session_started_at IS NULL) OR EXISTS(SELECT 1 FROM public.sys_session_account_scope WHERE user_id=${actorId}) OR EXISTS(SELECT 1 FROM public.sales_order) OR EXISTS(SELECT 1 FROM public.sales_order_line) THEN RAISE EXCEPTION 'A119_PRODUCT_LIVE_OR_ORDER'; END IF;
    ${baseline.dependencies.map(x=>`IF EXISTS(SELECT 1 FROM public.${ident(x.table)} WHERE ${ident(x.column)}=${id}) THEN RAISE EXCEPTION 'A119_PRODUCT_REFERENCED'; END IF;`).join('\n')}
   END $sale_product$;
   DELETE FROM public.sys_operation_log WHERE id=ANY(ARRAY[${proof.logs.map(x=>lit(JSON.parse(x).id)+'::uuid').join(',')}]::uuid[]) AND operated_by=${actorId} AND target_type='md_product' AND target_id=${id} AND target_no=${lit(code)};
   DELETE FROM public.md_product WHERE id=${id} AND code=${lit(code)}; COMMIT;`;
  await persist(receipt('EXACT_CLEANUP_INTENT'));await assertCleanupReady();safe();sql(stmt);
  assert.deepEqual(productRows(),baseline.products,'A119_PRODUCT_RESIDUE');assert.deepEqual(references(),baseline.references,'A119_PRODUCT_REFERENCE_RESIDUE');assert.deepEqual(logs(),[],'A119_PRODUCT_AUDIT_RESIDUE');closed=true;const result={...receipt('EXACT_CLEANUP_VERIFIED'),closed:true};await persist(result);return result;
 }
 const guarded=fn=>async(...args)=>{try{return await fn(...args);}catch(error){plan.outcome.retainRequired=true;throw error;}};
 return Object.freeze({code,readPath,prepare:guarded(prepare),cleanup:guarded(cleanup),allows:value=>!!created&&value.method==='GET'&&value.path==='/api/lists/product-master-list'&&value.receiptId==='A119-PRODUCT-'+created.id});
}

import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const check=(v,c)=>{if(!v)throw Object.assign(new Error(c),{code:c});};
const hash=v=>createHash('sha256').update(v).digest('hex');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const lit=v=>"'"+String(v).replaceAll("'","''")+"'";
const ident=v=>{check(/^[a-z][a-z0-9_]{0,62}$/.test(v),'A105_TABLE_NAME');return '"'+v+'"';};
// PG json and jsonb order object keys differently. Match the exact typed proof,
// including text OIDs/system identifiers, without treating insertion order as identity.
const sameDatabaseProof=(actual,expected)=>{
 const keys=['database','databaseOid','systemIdentifier','user'];
 const fields=value=>{if(!value||typeof value!=='object'||Array.isArray(value))return null;const d=Object.getOwnPropertyDescriptors(value),own=Reflect.ownKeys(d);return own.every(k=>typeof k==='string')&&own.sort().join(',')===keys.join(',')&&keys.every(k=>'value'in d[k]&&typeof d[k].value==='string'&&d[k].value.length>0)&&['databaseOid','systemIdentifier'].every(k=>/^\d+$/.test(d[k].value))?d:null;};
 const a=fields(actual),b=fields(expected);return !!a&&!!b&&keys.every(k=>a[k].value===b[k].value);
};
// Parse identities while retaining each original PG JSON fragment, including arbitrary precision numeric.
export function canonicalRows(raw){
 check(typeof raw==='string'&&raw.trim().startsWith('['),'A105_CANONICAL_ARRAY');const parsed=JSON.parse(raw);check(Array.isArray(parsed),'A105_CANONICAL_ARRAY');
 const parts=[];let depth=0,start=-1,string=false,escape=false;
 for(let i=raw.indexOf('[')+1;i<raw.length;i++){const c=raw[i];if(string){if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')string=false;continue;}if(c==='"'){string=true;continue;}if(c==='{'){if(depth===0)start=i;depth++;}else if(c==='}'){depth--;if(depth===0)parts.push(raw.slice(start,i+1));}}
 check(parts.length===parsed.length&&depth===0&&!string,'A105_RAW_OBJECT_ARRAY');return parts.map((raw,i)=>({raw,value:parsed[i]}));
}
const decimal=(r,key)=>{const m=r.raw.match(new RegExp('\"'+key+'\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)(?=\\s*[,}])'));check(m,'A105_PG_DECIMAL_REQUIRED');return m[1];};
const array=rows=>'['+rows.map(x=>x.raw).join(', ')+']';
const docs={order:['sales_order','sales_order_line','order_id','sales-orders','salesOrder'],notice:['delivery_notice','delivery_notice_line','bill_id','delivery-notices','deliveryNotice'],out:['sales_out','sales_out_line','bill_id','sales-outs','salesOut']};
const protectedTables=new Set(['sys_user','sys_session_account_scope','sys_operation_log','document_number_sequence']);
export function canonicalObserverSql(tables,runId,accountSetId){
 check(tables.length===105&&new Set(tables).size===105,'A105_FULL105_REQUIRED');
 const chunks=[];for(let i=0;i<tables.length;i+=40)chunks.push('jsonb_build_object('+tables.slice(i,i+40).map(t=>lit(t)+",(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb)::text FROM public."+ident(t)+' r)').join(',')+')');
 const numericTables=['inv_stock_balance','inv_stock_txn','delivery_notice_line','sales_out_line'].filter(t=>tables.includes(t));const numericText='jsonb_build_object('+numericTables.map(t=>lit(t)+",(SELECT COALESCE(jsonb_object_agg(r.id::text,(SELECT COALESCE(jsonb_object_agg(k,v::text),'{}'::jsonb) FROM jsonb_each(to_jsonb(r)) f(k,v) WHERE jsonb_typeof(v)='number')),'{}'::jsonb) FROM public."+ident(t)+' r)').join(',')+')';
 return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL timezone TO 'UTC'; SELECT jsonb_build_object('runId',${lit(runId)},'accountSetId',${lit(accountSetId)},'tableNames',(SELECT jsonb_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'),'databaseProof',jsonb_build_object('database',current_database(),'user',current_user,'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system())),'metadata',(SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.table_name,x.ordinal_position),'[]'::jsonb)::text FROM (SELECT table_name,column_name,ordinal_position,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public') x),'numericText',${numericText},'tables',${chunks.join(' || ')}); COMMIT;`;
}
export function createA105BoundOwner({scope,pg,assertRuntime,closeFence,requestEvidence,privateDirectory,renderRestoreSql,control}){
 check(scope?.runId&&uuid(scope.accountSetId)&&uuid(scope.actorId)&&scope.actorUsername&&scope.tables?.length===105,'A105_OWNER_SCOPE_REQUIRED');
 check([pg,assertRuntime,closeFence,requestEvidence,renderRestoreSql,control?.assertActive,control?.markRetain].every(x=>typeof x==='function'),'A105_OWNER_EXECUTORS_REQUIRED');
 let baseline,current,frozen,sqlDigest,attempted=false,commitSucceeded=false,postVerified=false,sequence=0,closed=false;
 const registry={intents:[],documents:[],transactions:[],receivables:[],loginLogs:[],lockReceipts:[],expirationReceipts:[],keptOperationLogIds:[],ownedLocksCanonical:'[]',originalExpiredLocksCanonical:'[]',unknown:false,commitAttempted:false};
 const seenReceipts=new Set(),postings=[],protectedReceipts=new Map();
 const rowMap=(s,t)=>new Map(canonicalRows(s.tables[t]).map(r=>[r.value.id??JSON.stringify([r.value.document_type,r.value.bill_no]),r]));
 const delta=(a,b,t)=>{const x=rowMap(a,t),y=rowMap(b,t);return {added:[...y].filter(([k])=>!x.has(k)).map(([,v])=>v),removed:[...x].filter(([k])=>!y.has(k)).map(([,v])=>v),changed:[...x].filter(([k,v])=>y.has(k)&&v.raw!==y.get(k).raw).map(([k,v])=>({before:v,after:y.get(k)}))};};
 function safeDirectory(){check(path.isAbsolute(privateDirectory)&&fs.realpathSync(privateDirectory)===privateDirectory,'A105_PRIVATE_CANONICAL');const s=fs.lstatSync(privateDirectory);check(s.isDirectory()&&s.uid===process.getuid()&&(s.mode&0o077)===0,'A105_PRIVATE_0700');}
 async function persistPrivate(kind,value){safeDirectory();check(/^[a-z][a-z-]*$/.test(kind),'A105_PRIVATE_KIND');const target=path.join(privateDirectory,String(sequence++).padStart(6,'0')+'-'+kind+'.json');const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const d=fs.openSync(privateDirectory,fs.constants.O_RDONLY);try{fs.fsyncSync(d);}finally{fs.closeSync(d);}return {sha256:hash(fs.readFileSync(target)),file:path.basename(target)};}
 async function assertOwnedScope(){control.assertActive();await assertRuntime(scope);control.assertActive();check(!attempted,'A105_SQL_ALREADY_ATTEMPTED');safeDirectory();}
 async function observeCanonical(){control.assertActive();await assertRuntime(scope);control.assertActive();const raw=await pg(canonicalObserverSql(scope.tables,scope.runId,scope.accountSetId),{readOnly:true,runId:scope.runId});check(typeof raw==='string','A105_PG_RAW_REQUIRED');const s=JSON.parse(raw);check(s.runId===scope.runId&&s.accountSetId===scope.accountSetId&&JSON.stringify(s.tableNames)===JSON.stringify([...scope.tables].sort()),'A105_OBSERVER_SCOPE_DRIFT');check(sameDatabaseProof(s.databaseProof,scope.databaseProof),'A105_DATABASE_PROOF_DRIFT');for(const t of scope.tables)canonicalRows(s.tables[t]);check(typeof s.metadata==='string','A105_METADATA_RAW_REQUIRED');if(baseline)check(s.metadata===baseline.metadata,'A105_METADATA_DRIFT');current=s;if(!baseline){const r=scope.fixtureReceipt;check(r?.kind==='NON_BUSINESS_TEST_FIXTURE'&&r.verified===true&&r.terminal==='COMMIT'&&r.runId===scope.runId&&r.actorId===scope.actorId&&r.accountSetId===scope.accountSetId&&r.productId===scope.productId&&r.productCode===scope.productCode&&r.balanceId===scope.balanceId&&r.warehouseId===scope.warehouseId&&r.stockPostings===0&&r.closure==='PRESERVE_IN_105_TABLE_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL','A105_FIXTURE_RECEIPT_REQUIRED');const p=canonicalRows(s.tables.md_product).filter(x=>x.value.id===scope.productId),b=canonicalRows(s.tables.inv_stock_balance).filter(x=>x.value.account_set_id===scope.accountSetId&&x.value.product_id===scope.productId&&x.value.warehouse_id===scope.warehouseId);check(p.length===1&&b.length===1&&b[0].value.id===scope.balanceId&&p[0].value.code===scope.productCode&&p[0].value.is_sale===true&&p[0].value.is_inventory===true&&p[0].value.enabled===true&&p[0].value.audit_status==='AUDITED'&&['qty_on_hand','qty_reserved','qty_available'].every(k=>/^0(?:\.0+)?$/.test(decimal(b[0],k)))&&hash(p[0].raw)===r.productRowSha256&&hash(b[0].raw)===r.balanceRowSha256&&hash(s.metadata)===r.metadataSha256,'A105_FIXTURE_BASELINE_BINDING');baseline=s;}return s;}
 async function validateRequestDelta(item,returned,after,individualEvidence=null){
  check(!frozen&&!attempted,'A105_FROZEN');let evidence=individualEvidence?[individualEvidence]:await requestEvidence(item.intent,returned,after);
  check(Array.isArray(evidence)&&evidence.length>0,'A105_COMPLETE_REQUEST_EVIDENCE_REQUIRED');
  // Aggregates must be expanded by the current request driver into individual snapshots.
  if(evidence.length>1){
   let previous=item.before.tables??item.before;const expanded=[];
   for(const e of evidence){check(e.before?.tables&&e.after?.tables&&JSON.stringify(e.before.tables)===JSON.stringify(previous),'A105_AGGREGATE_SNAPSHOT_CHAIN');const child={index:item.index,aggregateIndex:expanded.length,intent:{...item.intent,...e.intent},before:e.before,state:'INTENT'};await validateRequestDelta(child,e,e.after,e);expanded.push(child);previous=e.after.tables;}
   check(JSON.stringify(previous)===JSON.stringify(after.tables),'A105_AGGREGATE_FINAL_SNAPSHOT');item.state='COMPLETE';item.bodyFinished=true;item.receiptId='aggregate:'+hash(expanded.map(x=>x.receiptId).join('\n'));item.receipt={bodyFinished:true,status:evidence.at(-1).status,receiptIds:expanded.map(x=>x.receiptId)};item.before=item.before.tables??item.before;item.after=after.tables;item.expanded=expanded;return;
  }const e=evidence[0];
  check(e.receiptId&&!seenReceipts.has(e.receiptId)&&e.bodyFinished===true&&Number.isInteger(e.status)&&e.status>=100&&e.status<=599,'A105_RECEIPT_REQUIRED');
  check(e.intent&&e.intent.method&&e.intent.pathname&&e.runId===scope.runId,'A105_RECEIPT_SCOPE');
  if(item.intent.pathname)check(e.intent.pathname===item.intent.pathname&&e.intent.method===item.intent.method,'A105_RECEIPT_INTENT_MISMATCH');
  item.intent={...item.intent,...e.intent};item.receiptId=e.receiptId;item.receipt={...e, data:e.data};item.bodyFinished=true;item.after=after.tables;item.before=item.before.tables??item.before;
  const before={tables:item.before},binding={receiptId:e.receiptId};seenReceipts.add(e.receiptId);
  for(const [kind,[h,l,parent,api]] of Object.entries(docs)){
   const d=delta(before,after,h),ld=delta(before,after,l);
   if(d.added.length){check(e.intent.method==='POST'&&e.intent.pathname===`/api/${api}/draft`&&[200,201].includes(e.status)&&d.added.length===1,'A105_UNEXPECTED_DOCUMENT_CREATE');const v=d.added[0].value;check(uuid(v.id)&&v.id===e.data?.id&&v.bill_no===e.data?.billNo&&v.created_by===scope.actorId,'A105_DOCUMENT_CREATOR');check(ld.added.length===e.intent.body?.lines?.length&&ld.added.length>0&&ld.added.every(r=>uuid(r.value.id)&&r.value[parent]===v.id),'A105_DOCUMENT_LINES');registry.documents.push({kind,id:v.id,billNo:v.bill_no,lineIds:ld.added.map(r=>r.value.id),state:'LIVE',creationReceipt:{...binding,status:e.status,id:v.id,billNo:v.bill_no,bodyFinished:true}});}
   for(const r of d.removed){const doc=registry.documents.find(x=>x.id===r.value.id&&x.kind===kind&&x.state==='LIVE');check(doc&&e.status===200&&e.intent.method==='DELETE'&&e.intent.pathname===`/api/${api}/${encodeURIComponent(doc.billNo)}`,'A105_UNOWNED_DELETE');doc.state='DELETED';doc.deletionReceipt={...binding,status:200,bodyFinished:true};}
   for(const r of d.changed)check(registry.documents.some(x=>x.id===r.after.value.id&&x.kind===kind),'A105_ORIGINAL_HEADER_CHANGED');
   for(const r of [...ld.changed.map(x=>x.after),...ld.removed])check(registry.documents.some(x=>x.kind===kind&&x.lineIds.includes(r.value.id)),'A105_ORIGINAL_LINE_CHANGED');
  }
  for(const r of delta(before,after,'inv_stock_txn').added){const v=r.value;check(uuid(v.id)&&v.account_set_id===scope.accountSetId,'A105_TXN_SCOPE');let kind,sourceIdentity,onHandDelta,reservedDelta;if(v.txn_type==='A105_SEED_IN'){check(e.intent.pathname==='/api/inventory/adjustments'&&v.source_bill_type===e.intent.body?.sourceBillType&&v.source_bill_type.startsWith('A105:')&&v.trace_quality==='TEST','A105_SEED_RECEIPT');kind='seed';sourceIdentity=v.source_bill_type;onHandDelta=decimal(r,'qty_delta');reservedDelta='0';}else{const doc=registry.documents.find(d=>d.id===v.source_bill_id&&d.billNo===v.source_bill_no&&d.lineIds.includes(v.source_bill_line_id));check(doc&&e.intent.pathname===`/api/${docs[doc.kind][3]}/${encodeURIComponent(doc.billNo)}/audit`&&e.status===200,'A105_TXN_DOCUMENT_RECEIPT');const line=rowMap(after,docs[doc.kind][1]).get(v.source_bill_line_id);check(line,'A105_POSTING_LINE');sourceIdentity=doc.billNo;if(doc.kind==='notice'){check(v.txn_type==='DELIVERY_NOTICE_RESERVE'&&v.posting_action==='RESERVE','A105_RESERVE_TYPE');kind='notice';onHandDelta='0';reservedDelta=decimal(line,'qty');}else{check(doc.kind==='out'&&v.txn_type==='SALES_OUT'&&v.posting_action==='AUDIT','A105_OUT_TYPE');kind='out';onHandDelta=decimal(r,'qty_delta');reservedDelta=decimal(r,'qty_delta');}}
   registry.transactions.push({id:v.id,sourceIdentity,...binding});postings.push({id:v.id,kind,sourceIdentity,onHandDelta,reservedDelta,...binding});
  }
  for(const r of delta(before,after,'ar_receivable').added){const v=r.value,doc=registry.documents.find(d=>d.kind==='out'&&d.billNo===v.source_bill_no);check(doc&&e.intent.pathname===`/api/sales-outs/${encodeURIComponent(doc.billNo)}/audit`&&e.status===200,'A105_AR_SOURCE');registry.receivables.push({id:v.id,sourceIdentity:doc.billNo,...binding});}
  const locks=delta(before,after,'doc_edit_lock');for(const r of locks.added){const v=r.value;check(v.holder_user_id===scope.actorId&&v.holder_username===scope.actorUsername&&registry.documents.some(d=>docs[d.kind][4]===v.document_type&&d.billNo===v.bill_no),'A105_FOREIGN_LOCK');registry.lockReceipts.push({...binding,documentType:v.document_type,billNo:v.bill_no});}
  for(const r of locks.removed){const v=r.value;if(!registry.lockReceipts.some(x=>x.documentType===v.document_type&&x.billNo===v.bill_no)){check(Number.isFinite(Date.parse(e.observedAt))&&Date.parse(v.expires_at)<=Date.parse(e.observedAt),'A105_NONEXPIRED_FOREIGN_LOCK');registry.expirationReceipts.push({...binding,documentType:v.document_type,billNo:v.bill_no,observedAt:e.observedAt});}}
  for(const t of protectedTables){const d=delta(before,after,t);if(!d.added.length&&!d.removed.length&&!d.changed.length)continue;
   const rows=[...d.added,...d.removed,...d.changed.flatMap(x=>[x.before,x.after])];
   if(t==='sys_user')check(rows.every(x=>x.value.id===scope.actorId),'A105_REQUEST_FOREIGN_USER');
   if(t==='sys_session_account_scope')check(rows.every(x=>x.value.user_id===scope.actorId),'A105_REQUEST_FOREIGN_SESSION');
   if(t==='document_number_sequence')check(rows.every(x=>x.value.account_set_id===scope.accountSetId&&Object.values(docs).some(k=>k[4]===x.value.document_type))&&Object.values(docs).some(k=>e.intent.pathname===`/api/${k[3]}/draft`)&&[200,201].includes(e.status),'A105_REQUEST_NUMBER_DELTA');
   if(t==='sys_operation_log')check(!d.removed.length&&!d.changed.length&&d.added.every(x=>x.value.operated_by===scope.actorId&&x.value.actor_username===scope.actorUsername),'A105_REQUEST_FOREIGN_LOG');
   const ids=protectedReceipts.get(t)??new Set();ids.add(e.receiptId);protectedReceipts.set(t,ids);
  }
  registry.intents.push(item);item.state='COMPLETE';await persistPrivate('registered',{receiptId:e.receiptId,registry});
 }
 async function closeAndDrainRequestFence(){check(!closed,'A105_FENCE_ALREADY_CLOSED');const e=await closeFence(scope);check(e.bodyFinished===true&&e.status===200&&e.runId===scope.runId&&e.state==='CLOSED'&&e.activeCount===0&&Array.isArray(e.pendingRequestIds)&&!e.pendingRequestIds.length&&Array.isArray(e.uncertainRequestIds)&&!e.uncertainRequestIds.length,'A105_FENCE_RECEIPT');closed=true;await persistPrivate('fence-closed',e);return e;}
 async function freezeRestorePlan({intents,fence,current:s}){
  check(closed&&fence.state==='CLOSED'&&!frozen&&!attempted&&intents.flatMap(x=>x.expanded??[x]).length===registry.intents.length&&intents.every(x=>x.state==='COMPLETE'&&x.bodyFinished),'A105_FREEZE_RECEIPTS');
  const balance=canonicalRows(baseline.tables.inv_stock_balance).filter(r=>r.value.account_set_id===scope.accountSetId&&r.value.product_id===scope.productId&&r.value.warehouse_id===scope.warehouseId);check(balance.length===1,'A105_SINGLE_BALANCE');const latest=rowMap(s,'inv_stock_balance').get(balance[0].value.id);check(latest,'A105_BALANCE_MISSING');
  const protectedDelta={};for(const t of protectedTables){const d=delta(baseline,s,t);if(!d.added.length&&!d.removed.length&&!d.changed.length)continue;const before=[...d.removed,...d.changed.map(x=>x.before)],after=[...d.added,...d.changed.map(x=>x.after)];if(t==='sys_user')check(before.length===1&&after.length===1&&before[0].value.id===scope.actorId&&after[0].value.id===scope.actorId,'A105_AUTH_ACTOR_ONLY');if(t==='sys_session_account_scope')check([...before,...after].every(x=>x.value.user_id===scope.actorId),'A105_SESSION_ACTOR_ONLY');if(t==='document_number_sequence')check([...before,...after].every(x=>x.value.account_set_id===scope.accountSetId&&Object.values(docs).some(d=>d[4]===x.value.document_type)),'A105_NUMBER_SCOPE');if(t==='sys_operation_log'){check(before.length===0&&after.every(x=>x.value.operated_by===scope.actorId&&x.value.actor_username===scope.actorUsername),'A105_LOG_ACTOR');registry.keptOperationLogIds=after.map(x=>x.value.id);for(const x of after.filter(x=>x.value.action_code==='LOGIN')){const login=registry.intents.find(i=>i.intent.kind==='MANUAL_LOGIN'&&i.receipt.publicIdentity?.userId===scope.actorId);check(login,'A105_LOGIN_RECEIPT');registry.loginLogs.push({id:x.value.id,receiptId:login.receiptId});}}protectedDelta[t]={before:array(before),after:array(after),receiptIds:[...(protectedReceipts.get(t)??[])]};}
  registry.ownedLocksCanonical=array(canonicalRows(s.tables.doc_edit_lock).filter(r=>registry.lockReceipts.some(x=>x.documentType===r.value.document_type&&x.billNo===r.value.bill_no)));registry.originalExpiredLocksCanonical=array(canonicalRows(baseline.tables.doc_edit_lock).filter(r=>registry.expirationReceipts.some(x=>x.documentType===r.value.document_type&&x.billNo===r.value.bill_no)));
  const p={tables:scope.tables,reviewedTables:scope.tables,baseline:baseline.tables,expected:s.tables,registry,inventory:{balanceId:balance[0].value.id,baselineRowCanonical:balance[0].raw,currentRowCanonical:latest.raw,postings},context:{...scope.databaseProof,accountSetId:scope.accountSetId,actorId:scope.actorId,actorUsername:scope.actorUsername},metadata:baseline.metadata,protectedDelta,numericText:{baseline:baseline.numericText??{},current:s.numericText??{}}};frozen=structuredClone(p);sqlDigest=hash(renderRestoreSql(frozen));await persistPrivate('plan-frozen',{sha256:sqlDigest,plan:frozen});return structuredClone(frozen);
 }
 async function sqlPrivate(statement){check(frozen&&closed&&!attempted&&hash(statement)===sqlDigest,'A105_EXACT_ONCE_SQL');control.assertActive();await assertRuntime(scope);control.assertActive();attempted=true;await persistPrivate('sql-intent',{sha256:sqlDigest,attempts:1});control.assertActive();const raw=await pg(statement,{readOnly:false,runId:scope.runId,statementSha256:sqlDigest});check(typeof raw==='string','A105_SQL_RAW_RECEIPT');const e=JSON.parse(raw);check(e.terminal==='COMMIT'&&e.protectedTables===105&&e.numberingPreserved===true,'A105_COMMIT_RECEIPT');await persistPrivate('sql-receipt',e);commitSucceeded=true;return e;}
 async function verifyRestored(plan,s){check(attempted&&frozen&&hash(renderRestoreSql(plan))===sqlDigest,'A105_POST_VERIFY_PLAN');for(const t of scope.tables){if(t==='inv_stock_balance'||t==='doc_edit_lock')continue;const ids=new Set([...registry.documents.filter(d=>d.state==='LIVE').flatMap(d=>t===docs[d.kind][0]?[d.id]:t===docs[d.kind][1]?d.lineIds:[]),...(t==='inv_stock_txn'?registry.transactions.map(x=>x.id):t==='ar_receivable'?registry.receivables.map(x=>x.id):[])]);check(JSON.stringify(canonicalRows(s.tables[t]).map(r=>r.raw))===JSON.stringify(canonicalRows(plan.expected[t]).filter(r=>!ids.has(r.value.id)).map(r=>r.raw)),'A105_POST_TABLE_MISMATCH');}const b={raw:plan.inventory.baselineRowCanonical,value:JSON.parse(plan.inventory.baselineRowCanonical)},c=rowMap(s,'inv_stock_balance').get(b.value.id);check(c&&['qty_on_hand','qty_reserved','qty_available'].every(k=>decimal(c,k)===decimal(b,k)),'A105_POST_BALANCE');const prior={raw:plan.inventory.currentRowCanonical,value:JSON.parse(plan.inventory.currentRowCanonical)};
 const strip=raw=>raw.replace(/,?\s*"(?:qty_on_hand|qty_reserved|qty_available|version|updated_at)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|-?[0-9]+(?:\.[0-9]+)?)/g,'').replace(/\{\s*,/,'{');
 check(strip(c.raw)===strip(prior.raw),'A105_BALANCE_STABLE_FIELDS');
 const changed=['qty_on_hand','qty_reserved','qty_available'].some(k=>decimal(prior,k)!==decimal(b,k));
 check(BigInt(decimal(c,'version'))===BigInt(decimal(prior,'version'))+(changed?1n:0n),'A105_BALANCE_MONOTONIC_VERSION');
 check(changed?Number.isFinite(Date.parse(c.value.updated_at))&&Date.parse(c.value.updated_at)>=Date.parse(prior.value.updated_at):c.raw===prior.raw,'A105_BALANCE_UPDATED_AT');
 const other=x=>canonicalRows(x).filter(r=>r.value.id!==b.value.id).map(r=>r.raw);check(JSON.stringify(other(s.tables.inv_stock_balance))===JSON.stringify(other(plan.expected.inv_stock_balance)),'A105_OTHER_POST_BALANCE');const wanted=[...canonicalRows(plan.expected.doc_edit_lock).filter(r=>!canonicalRows(registry.ownedLocksCanonical).some(o=>o.raw===r.raw)),...canonicalRows(registry.originalExpiredLocksCanonical)].map(r=>r.raw).sort();check(JSON.stringify(canonicalRows(s.tables.doc_edit_lock).map(r=>r.raw).sort())===JSON.stringify(wanted),'A105_POST_LOCKS');await persistPrivate('postverified',{runId:scope.runId,protectedTables:105,statementSha256:sqlDigest});postVerified=true;return true;}
 return Object.freeze({taskId:'A105',runId:scope.runId,productCode:scope.productCode,assertOwnedScope,observeCanonical,persistPrivate,validateRequestDelta,freezeRestorePlan,sqlPrivate,closeAndDrainRequestFence,verifyRestored,restorationState:()=>({commitAttempted:attempted,commitSucceeded,postVerified,unknown:attempted&&!postVerified})});
}

const a105Script='scripts/a105-bill-lifecycle-regression.mjs';
const sensitive=(method,p)=>!['GET','HEAD','OPTIONS'].includes(method)&&(/^\/api\/system\/(login|password|managed-users|security-settings)/.test(p)||/\/void$/.test(p));
export function assertA105PublicRequest(intent){
 const {pathname:p,method:m}=intent;
 check(['GET','HEAD'].includes(m)||m==='POST'&&p==='/api/system/login'||m==='POST'&&p==='/api/system/logout'||m==='POST'&&p==='/api/inventory/adjustments'||m==='POST'&&/^\/api\/(sales-orders|delivery-notices|sales-outs)\/(draft|[^/]+\/audit)$/.test(p)||m==='DELETE'&&/^\/api\/(sales-orders|delivery-notices|sales-outs)\/[^/]+$/.test(p)||m==='POST'&&/^\/api\/document-lifecycle\/(salesOrder|deliveryNotice|salesOut)\/[^/]+\/(close|unclose|freeze|unfreeze|void|lines\/[^/]+\/(close|freeze|unfreeze))$/.test(p)||m==='POST'&&/^\/api\/document-locks\/(salesOrder|deliveryNotice|salesOut)\/[^/]+\/(acquire|release)$/.test(p),'A105_UNADMITTED_MUTATION');
}
// Install this wrapper at native runtime `installed = wrapA105ManualDriver(facade)`.
// Nothing here creates a browser, performs a login, reads a password body or grants admission.
export function publicA105OpaqueIntent(args,apiOrigin){
 const descriptors=Object.getOwnPropertyDescriptors(args);check(['pathname','baseUrl','options'].every(k=>!descriptors[k]?.get&&!descriptors[k]?.set),'A105_OPAQUE_GETTER_REFUSED');const options=descriptors.options?.value??{},fields=Object.getOwnPropertyDescriptors(options);check(!fields.method?.get&&!fields.method?.set,'A105_METHOD_GETTER_REFUSED');const method=String(fields.method?.value??'GET').toUpperCase(),pathname=descriptors.pathname?.value;const url=new URL(pathname,apiOrigin);check(descriptors.baseUrl?.value===apiOrigin&&url.origin===apiOrigin&&!url.username&&!url.password&&!url.hash,'A105_OPAQUE_ORIGIN');check(!sensitive(method,url.pathname),'A105_OPAQUE_SENSITIVE_API_REFUSED');check(Object.values(fields).every(d=>'value'in d),'A105_OPTIONS_GETTER_REFUSED');
 const safe=(v)=>{if(v&&typeof v==='object')for(const [k,d]of Object.entries(Object.getOwnPropertyDescriptors(v))){check('value'in d&&!/password|cookie|authorization|session.?token|credential|secret/i.test(k),'A105_PUBLIC_BODY_REFUSED');safe(d.value);}};const body=fields.body?.value;safe(body);return {pathname,method,...(body===undefined?{}:{body})};
}
export function createA105RequestAdapter({scope,runtime,pg,privateDirectory,renderRestoreSql,readPublicSession,onCompleted=async()=>{},control}){
 check(typeof runtime.requireAdmission==='function'&&typeof runtime.assertScope==='function'&&typeof runtime.drainFence==='function'&&typeof readPublicSession==='function','A105_NATIVE_RUNTIME_REQUIRED');
 const WAIT_MS=120000,CONTROL_POLL_MS=100;
 const error=code=>Object.assign(new Error(code),{code});
 const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});promise.catch(()=>{});return {promise,resolve,reject};};
 let admitted=false,rawOwner,owner,sequence=0,cursor=0,unknown=false,current=null,admissionSealed=false,logoutAdmitted=false,consumer=false,generation=0,admissionGeneration=0,pumping=false,watchdog=null,signalBound=false;
 const pending=[],receipts=[],tailIntents=[],jobs=new Set(),live=new Set(),unresolved=new Set(),contexts=new WeakSet(),closedContexts=new WeakSet(),browserRequests=new WeakMap(),sessionContexts=new WeakMap(),snapshotCuts=new WeakMap();
 let change=deferred();
 const pulse=()=>{generation++;const previous=change;change=deferred();previous.resolve();};
 const active=()=>current?.kind==='REQUEST'?1:0;
 const completing=()=>current?.kind==='REQUEST'&&['BODY_FINISHED','AFTER_SNAPSHOT','COMPLETION_DURABLE','ON_COMPLETED'].includes(current.phase)?1:0;
 const controlCheck=()=>{control.assertActive();check(!control.mustRetain?.(),'A105_DISPATCH_REFUSED');check(!unknown,'A105_REQUEST_UNKNOWN_STICKY');};
 const assert=async()=>{check(admitted,'A105_ADMISSION_REQUIRED');controlCheck();await runtime.assertScope(scope);controlCheck();check(scope.backendContainerPort===8080&&scope.nativeFenceEndpoint==='/api/system/regression-request-fence','A105_NATIVE_8080_FENCE_SCOPE');};
 const observe=()=>rawOwner.observeCanonical(); // Internal lease observations never re-enter the external barrier.
 const track=promise=>{const job=Promise.resolve(promise);jobs.add(job);pulse();job.then(()=>{jobs.delete(job);pulse();manageWatch();},()=>{jobs.delete(job);pulse();manageWatch();});return job;};
 const settle=(ticket,problem,value)=>{if(ticket.settled)return;ticket.settled=true;problem?ticket.result.reject(problem):ticket.result.resolve(value);};
 const transportTerminal=ticket=>{ticket.transportTerminal=true;unresolved.delete(ticket);pulse();};
 const abortRoute=ticket=>{
  if(!ticket.route||ticket.abortAttempted||ticket.continueSucceeded)return;
  ticket.abortAttempted=true;
  track(Promise.resolve().then(()=>ticket.route.abort()).catch(()=>{}));
 };
 const recordUnknown=(problem,ticket)=>{
  if(ticket?.unknownRecorded)return;
  if(ticket)ticket.unknownRecorded=true;
  track(rawOwner.persistPrivate('request-unknown',{receiptId:ticket?.entry?.receiptId??null,code:problem?.code??'A105_TRANSPORT_INCOMPLETE',phase:ticket?.phase??'ADMISSION',dispatchAttempts:ticket?.dispatchAttempts??0}).catch(()=>{}));
 };
 function stopTicket(ticket,problem){
  if(!ticket.problem)ticket.problem=problem;
  if(ticket.entry)ticket.entry.state='UNKNOWN';
  ticket.stop.resolve(ticket.problem);
  clearTimeout(ticket.waitTimer);ticket.waitTimer=null;
  clearTimeout(ticket.closeTimer);ticket.closeTimer=null;
  abortRoute(ticket);
  if(ticket!==current){
   const index=pending.indexOf(ticket);if(index>=0)pending.splice(index,1);
   live.delete(ticket);ticket.finalized=true;settle(ticket,ticket.problem);
  }
 }
 function failUnknown(problem,ticket){
  unknown=true;control.markRetain('A105_REQUEST_UNKNOWN');
  if(ticket?.kind==='REQUEST')recordUnknown(problem,ticket);
  else if(!ticket)recordUnknown(problem,null);
  for(const item of [...live])stopTicket(item,problem);
  // A tombstoned Request can still report a contradictory terminal event.
  if(ticket&&!live.has(ticket))stopTicket(ticket,problem);
  pulse();manageWatch();
 }
 const signalFailure=()=>failUnknown(error('A105_CANCELLED_RETAINED'),current);
 function manageWatch(){
  const busy=live.size>0||jobs.size>0;
  if(busy){
   if(!signalBound&&control.signal){control.signal.addEventListener('abort',signalFailure,{once:true});signalBound=true;}
   if(!watchdog)watchdog=setTimeout(()=>{watchdog=null;try{controlCheck();}catch(problem){if(!unknown)failUnknown(problem,current);}manageWatch();},CONTROL_POLL_MS);
  }else{
   if(watchdog)clearTimeout(watchdog);watchdog=null;
   if(signalBound){control.signal.removeEventListener('abort',signalFailure);signalBound=false;}
  }
 }
 async function waitFor(ticket,promise){
  const value=await Promise.race([Promise.resolve(promise),ticket.stop.promise.then(problem=>{throw problem;})]);
  if(ticket.problem)throw ticket.problem;controlCheck();return value;
 }
 function makeTicket(kind,details={}){
  const ticket={kind,...details,phase:'QUEUED',result:deferred(),stop:deferred(),responseReady:deferred(),dispatchAttempts:0,transportTerminal:false,finalized:false,settled:false};
  ticket.waitTimer=setTimeout(()=>failUnknown(error('A105_QUEUE_WAIT_TIMEOUT'),ticket),WAIT_MS);
  return ticket;
 }
 function admit(ticket){
  try{
   check(admitted,'A105_ADMISSION_REQUIRED');controlCheck();
   if(ticket.kind==='REQUEST'){
    check(!admissionSealed,'A105_ADMISSION_SEALED');
    check(!ticket.context||!closedContexts.has(ticket.context),'A105_CONTEXT_ALREADY_CLOSED');
    assertA105PublicRequest(ticket.intent);
    if(ticket.intent.method==='POST'&&ticket.intent.pathname==='/api/system/logout'){
     check(!logoutAdmitted,'A105_LOGOUT_ONCE');logoutAdmitted=true;ticket.logout=true;
    }
    admissionGeneration++;
   }
   pending.push(ticket);live.add(ticket);pulse();manageWatch();schedulePump();
  }catch(problem){clearTimeout(ticket.waitTimer);ticket.waitTimer=null;failUnknown(problem,ticket);settle(ticket,problem);}
  return ticket.result.promise;
 }
 function schedulePump(){if(pumping||current||!pending.length)return;pumping=true;queueMicrotask(()=>{pumping=false;pump();});}
 function pump(){
  if(current||!pending.length)return;
  const ticket=pending.shift();current=ticket;clearTimeout(ticket.waitTimer);ticket.waitTimer=null;pulse();
  const job=(async()=>{
   try{
    controlCheck();await waitFor(ticket,assert());
    const result=ticket.kind==='OBSERVE'?await readBarrier(ticket):await executeRequest(ticket);
    if(ticket.problem)throw ticket.problem;
    settle(ticket,null,result);
   }catch(problem){failUnknown(problem,ticket);settle(ticket,problem);}
   finally{
    // One finalizer owns release, including response/requestfailed/continue races.
    if(!ticket.finalized){ticket.finalized=true;clearTimeout(ticket.closeTimer);ticket.closeTimer=null;live.delete(ticket);check(current===ticket,'A105_LEASE_IDENTITY');current=null;}
    pulse();manageWatch();schedulePump();
   }
  })();track(job);
 }
 async function readBarrier(ticket){
  const admittedAtStart=admissionGeneration;
  ticket.phase='CANONICAL_BARRIER';
  const snapshot=await waitFor(ticket,observe());
  if(admittedAtStart!==admissionGeneration||pending.some(item=>item.kind==='REQUEST'))return {retry:true};
  check(unresolved.size===0,'A105_BARRIER_UNRESOLVED');
  snapshotCuts.set(snapshot,{end:receipts.length,consumed:cursor,admissionGeneration,generation});
  return {snapshot};
 }
 async function externalObserve(){
  for(;;){const result=await admit(makeTicket('OBSERVE'));if(!result.retry)return result.snapshot;}
 }
 async function start(ticket){
  check(active()===1&&current===ticket,'A105_LEASE_IDENTITY');assertA105PublicRequest(ticket.intent);
  ticket.phase='BEFORE_SNAPSHOT';const before=await waitFor(ticket,observe());
  ticket.entry={receiptId:scope.runId+':a105:'+sequence++,runId:scope.runId,intent:ticket.intent,before,state:'INTENT'};
  await waitFor(ticket,rawOwner.persistPrivate('request-started',ticket.entry));ticket.phase='INTENT_DURABLE';
 }
 async function complete(ticket,response){
  check(response&&typeof response.status==='number'&&response.bodyFinished===true,'A105_COMPLETE_BODY_REQUIRED');
  ticket.phase='BODY_FINISHED';const after=await waitFor(ticket,observe());ticket.phase='AFTER_SNAPSHOT';let publicIdentity;
  if(ticket.intent.pathname==='/api/system/login'){
   const s=await waitFor(ticket,readPublicSession(ticket.context));check(s.status===200&&s.bodyFinished===true&&s.data?.authenticated===true&&s.data.user?.username===scope.actorUsername&&s.data.user?.roleCode==='ADMIN'&&s.data.tenant?.id===scope.accountSetId&&s.data.tenant?.code==='BLD-TEST','A105_LOGIN_PUBLIC_SESSION_SCOPE');
   publicIdentity={userId:scope.actorId,actorUserIdSource:'OWNER_SQL_PIN',userIdVerifiedBySession:false,username:s.data.user.username,accountSetId:s.data.tenant.id};ticket.entry.intent.kind='MANUAL_LOGIN';ticket.entry.intent.roleCode='ADMIN';ticket.entry.intent.accountSetCode='BLD-TEST';
  }
  Object.assign(ticket.entry,{status:response.status,bodyFinished:true,data:response.data,publicIdentity,after,observedAt:new Date().toISOString(),state:'COMPLETE'});
  await waitFor(ticket,rawOwner.persistPrivate('request-completed',ticket.entry));ticket.phase='COMPLETION_DURABLE';
  ticket.phase='ON_COMPLETED';await waitFor(ticket,onCompleted(ticket.entry));
  check(ticket.continueSucceeded||ticket.transport==='API','A105_DISPATCH_NOT_SETTLED');
  controlCheck();check(!ticket.problem,'A105_REQUEST_UNKNOWN_STICKY');
  receipts.push(ticket.entry);ticket.phase='COMPLETE';pulse();return response;
 }
 async function executeRequest(ticket){
  if(ticket.logout){
   // Logout is a closing barrier; no business may run after its grant.
   admissionSealed=true;pulse();check(!pending.some(item=>item.kind==='REQUEST'),'A105_LOGOUT_PENDING_BUSINESS');
  }
  await start(ticket);
  controlCheck();check(!ticket.context||!closedContexts.has(ticket.context),'A105_CONTEXT_ALREADY_CLOSED');
  if(ticket.transport==='BROWSER'){
   ticket.phase='DISPATCHED';ticket.dispatchAttempts=1;unresolved.add(ticket);pulse();
   // response.finished may start before continue settles; publish waits for both.
   await waitFor(ticket,ticket.route.continue());ticket.continueSucceeded=true;
   const body=await waitFor(ticket,ticket.responseReady.promise);
   const response=await waitFor(ticket,body.promise);
   await complete(ticket,response);return response;
  }
  const operation=Promise.resolve().then(()=>{controlCheck();ticket.phase='DISPATCHED';ticket.dispatchAttempts=1;unresolved.add(ticket);pulse();return ticket.operation();});
  operation.then(()=>transportTerminal(ticket),()=>{});
  const response=await waitFor(ticket,operation);check(response?.bodyFinished===true,'A105_API_BODY_INCOMPLETE');if(ticket.logout)check(response.status===200,'A105_LOGOUT_STATUS');let data;
  if(response.text){try{data=JSON.parse(response.text);}catch{check(response.status>=400,'A105_API_JSON_BODY');}}
  await complete(ticket,{status:response.status,bodyFinished:true,data});return response;
 }
 // Explicit API transports finish their response body inside the unchanged native facade.
 function captureAPI(intent,operation,context){return admit(makeTicket('REQUEST',{intent,operation,context,transport:'API'}));}
 function responseEvent(response){
  const ticket=browserRequests.get(response.request());if(!ticket)return;
  if(ticket.responseSeen||ticket.finalized){failUnknown(error('A105_CONTRADICTORY_RESPONSE'),ticket);return;}
  ticket.responseSeen=true;
  const body=(async()=>{
   const finished=Promise.resolve().then(()=>response.finished());
   finished.then(()=>transportTerminal(ticket),()=>transportTerminal(ticket));
   check(!await waitFor(ticket,finished),'A105_BROWSER_BODY_INCOMPLETE');let data;
   if(!sensitive(ticket.intent.method,ticket.intent.pathname)){
    const text=await waitFor(ticket,response.text());
    try{data=text?JSON.parse(text):{};}catch{check(response.status()>=400,'A105_BROWSER_JSON_BODY');}
   }
   return {status:response.status(),bodyFinished:true,data};
  })();
  // This job is registered synchronously with the original Request event.
  track(body.catch(problem=>{failUnknown(problem,ticket);throw problem;}));
  ticket.responseReady.resolve({promise:body});pulse();
 }
 function requestFailed(request){
  const ticket=browserRequests.get(request);if(!ticket)return;
  transportTerminal(ticket);failUnknown(error('A105_BROWSER_REQUEST_FAILED'),ticket);
 }
 function contextClosed(context){
  if(closedContexts.has(context))return;closedContexts.add(context);
  const affected=[...live].filter(ticket=>ticket.kind==='REQUEST'&&ticket.context===context);
  // The original native API logout verifies body and anonymous session, closes this
  // exact context inside the operation, then returns. Its full proof still owns the lease.
  const expected=current?.transport==='API'&&current.logout&&current.context===context&&current.dispatchAttempts===1&&current.phase==='DISPATCHED'&&!current.problem&&affected.length===1;
  for(const ticket of unresolved)if(ticket.context===context)transportTerminal(ticket);
  if(expected){
   // Closing inside logout must not leave a hung operation exempt indefinitely.
   const ticket=current;ticket.closeTimer=setTimeout(()=>failUnknown(error('A105_LOGOUT_CLOSE_TIMEOUT'),ticket),WAIT_MS);
  }else if(affected.length)failUnknown(error('A105_CONTEXT_CLOSED_PENDING'),affected[0]);
  pulse();
 }
 async function attachContext(context){
  if(contexts.has(context))return;contexts.add(context);
  context.on('response',responseEvent);context.on('requestfailed',requestFailed);context.on('close',()=>contextClosed(context));
  await context.route('**/api/**',async route=>{
   const request=route.request();let ticket;
   try{
    const url=new URL(request.url()),method=request.method();
    if(['GET','HEAD','OPTIONS'].includes(method)){await route.continue();return;}
    check([scope.apiOrigin,scope.frontendOrigin].includes(url.origin),'A105_BROWSER_ORIGIN');
    const intent={pathname:url.pathname,method};
    // This branch precedes postData: login/VOID bodies stay in the original UI/native helper.
    if(!sensitive(method,url.pathname)){const raw=request.postData();if(raw)intent.body=JSON.parse(raw);}
    ticket=makeTicket('REQUEST',{intent,route,context,transport:'BROWSER',request});browserRequests.set(request,ticket);
    await admit(ticket);
   }catch(problem){
    if(ticket){if(!ticket.problem)failUnknown(problem,ticket);abortRoute(ticket);}
    else{failUnknown(problem,null);try{await route.abort();}catch{}}
   }
  });
 }
 async function quiesce(){
  for(;;){
   controlCheck();const observed=generation;
   if(!current&&!pending.length&&!jobs.size&&!unresolved.size){
    await assert();
    if(observed===generation&&!current&&!pending.length&&!jobs.size&&!unresolved.size)return generation;
    continue;
   }
   const waiting=change.promise;controlCheck();await waiting;
  }
 }
 const stillQuiet=stamp=>stamp===generation&&!current&&!pending.length&&!jobs.size&&!unresolved.size;
 async function requestEvidence(intent,returned,after){
  check(!consumer,'A105_CONCURRENT_EVIDENCE_CONSUMER');consumer=true;
  try{
   let stamp;do{stamp=await quiesce();controlCheck();}while(!stillQuiet(stamp));
   const cut=after===undefined?{end:receipts.length,consumed:cursor}:snapshotCuts.get(after);
   check(cut&&cut.consumed===cursor&&cut.end>=cursor&&cut.end<=receipts.length,'A105_SNAPSHOT_RECEIPT_CUT');
   const selected=receipts.slice(cursor,cut.end);check(selected.length>0,'A105_NO_REAL_RECEIPT');
   if(intent.pathname)check(selected.length===1&&selected[0].intent.pathname===intent.pathname&&selected[0].intent.method===intent.method,'A105_LEAF_RECEIPT_MAPPING');
   cursor=cut.end;pulse();return selected;
  }catch(problem){failUnknown(problem,null);throw problem;}finally{consumer=false;}
 }
 async function drain(scopeValue){
  check(!consumer,'A105_CONCURRENT_EVIDENCE_CONSUMER');consumer=true;admissionSealed=true;pulse();
  try{
   let stamp;do{stamp=await quiesce();controlCheck();}while(!stillQuiet(stamp));check(scopeValue===scope,'A105_DRAIN_SCOPE');
   for(const e of receipts.slice(cursor)){
    check(e.intent.method==='POST'&&e.intent.pathname==='/api/system/logout','A105_UNCONSUMED_NONCLEANUP_REQUEST');
    const item={index:receipts.indexOf(e),intent:e.intent,before:e.before,state:'INTENT'};
    await rawOwner.validateRequestDelta(item,e,e.after,e);tailIntents.push(item);
   }
   cursor=receipts.length;do{stamp=await quiesce();controlCheck();}while(!stillQuiet(stamp));
   const r=await runtime.drainFence({runId:scope.runId,userId:scope.actorId,username:scope.actorUsername,generation:scope.generation,action:'CLOSE_AND_DRAIN'});
   controlCheck();check(r.status===200&&r.bodyFinished===true,'A105_NATIVE_FENCE_HTTP_RECEIPT');
   const body=typeof r.body==='string'?JSON.parse(r.body):r.body;
   check(body?.state==='CLOSED'&&body.activeCount===0,'A105_NATIVE_FENCE_NOT_CLOSED');
   do{stamp=await quiesce();controlCheck();}while(!stillQuiet(stamp));return {...body,runId:scope.runId,status:r.status,bodyFinished:true,pendingRequestIds:[],uncertainRequestIds:[]};
  }catch(problem){failUnknown(problem,null);throw problem;}finally{consumer=false;}
 }
 rawOwner=createA105BoundOwner({scope,pg:typeof pg==='function'?pg:(statement,options)=>pg.execute(statement,options),assertRuntime:async()=>assert(),closeFence:drain,requestEvidence,privateDirectory,renderRestoreSql,control});
 owner=Object.freeze({...rawOwner,observeCanonical:externalObserve});
 function wrapA105ManualDriver(driver){
  return new Proxy(driver,{get(target,key){const value=Reflect.get(target,key);if(typeof value!=='function')return value;
   if(key==='boundPage')return async(script,...args)=>{check(script===a105Script,'A105_SCRIPT');await assert();const page=await value.call(target,script,...args);await attachContext(page.context());return page;};
   if(key==='launchBrowser')return async(script,...args)=>{await assert();const browser=await value.call(target,script,...args),original=browser.newContext.bind(browser);browser.newContext=async opts=>{const c=await original(opts);await attachContext(c);return c;};return browser;};
   if(key==='opaqueOwnership')return async(script,operation,args)=>{
    check(script===a105Script,'A105_SCRIPT');
    if(operation==='bind-browser-session'){
     const handle=await value.call(target,script,operation,args);
     check(handle&&typeof handle==='object'&&args?.context,'A105_BOUND_CONTEXT_REQUIRED');sessionContexts.set(handle,args.context);return handle;
    }
    if(operation==='request-with-session'||operation==='cleanup.request-with-session'){
     const intent=publicA105OpaqueIntent(args,scope.apiOrigin);
     if(['GET','HEAD'].includes(intent.method)&&new URL(intent.pathname,scope.apiOrigin).pathname==='/api/system/session')return value.call(target,script,operation,args);
     return captureAPI(intent,()=>value.call(target,script,operation,args),sessionContexts.get(args.sessionHandle));
    }
    // Includes independent physical close; unknown/seal cannot suppress this cleanup.
    return value.call(target,script,operation,args);
   };
   return async(...args)=>{await assert();return value.apply(target,args);};
  }});
 }
 async function runPrepared({initializeNativeRuntime,loadLeaf}){
  check(!admitted,'A105_DRIVER_ONCE');await runtime.requireAdmission({taskId:'A105',runId:scope.runId,scope});admitted=true;await assert();
  await initializeNativeRuntime({wrapA105ManualDriver,attachContext});
  const leaf=await loadLeaf();check(typeof leaf.runPreparedA105==='function','A105_ORIGINAL_LEAF_EXPORT');return leaf.runPreparedA105(Object.freeze({...owner,freezeRestorePlan:input=>owner.freezeRestorePlan({...input,intents:[...input.intents,...tailIntents]})}));
 }
 return Object.freeze({owner,runPrepared,wrapA105ManualDriver,attachContext,requestEvidence,state:()=>({unknown,active:active(),completed:receipts.length,consumed:cursor,queued:pending.length,completing:completing(),unresolved:unresolved.size,admissionSealed,sealed:admissionSealed,generation,admissionGeneration})});
}

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const lit=x=>{const text=String(x);assert(!text.includes('\0')&&!/\$a126_fixture_(?:before|after)\$/.test(text),'A126_FIXTURE_RESERVED_SQL_DELIMITER');return "'"+text.replaceAll("'","''")+"'";};
const json=x=>lit(JSON.stringify(x))+'::jsonb';
const same=(a,b,code)=>assert.deepEqual(a,b,code);
const tableRows=(table,where='TRUE')=>`(SELECT COALESCE(jsonb_agg(to_jsonb(r)::text ORDER BY r.id),'[]'::jsonb) FROM public.${table} r WHERE ${where})`;
const metadataSql=`(SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.table_name,x.ordinal_position),'[]'::jsonb)::text FROM (SELECT table_name,column_name,ordinal_position,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public') x)`;
const databaseSql=`jsonb_build_object('database',current_database(),'user',current_user,'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()))`;
const referenceSql=`jsonb_build_object('category',${tableRows('md_product_category',"code='CPZC'")},'unit',${tableRows('md_unit',"code='只'")},'name',${tableRows('md_product_name',"name='控制臂总成'")},'customer',${tableRows('md_customer',"code='KH-001'")},'warehouse',${tableRows('md_warehouse',"code='CK-001'")})`;
export const A126_PRODUCT_COLUMNS=Object.freeze(['id','code','name','spec','unit','enabled','created_at','created_by','updated_at','updated_by','version','category','default_sale_price','short_name','barcode','brand','product_type','tax_rate','cost_price','min_sale_price','remark','is_purchase','is_sale','is_inventory','is_produce','is_subcontract','default_warehouse_code','sale_unit','purchase_unit','bom_unit','default_supplier_code','issue_warehouse_code','issue_method','default_workshop','system_no','net_weight','gross_weight','drawing_file_name','drawing_file_data','image_file_names','image_file_data','audit_status','product_category_id','unit_id','default_warehouse_id','default_supplier_id','default_workshop_id','oe_no','position_name','surface_treatment','min_stock_qty','safety_stock_qty','max_stock_qty','purchase_price','max_purchase_price','subcontract_price','wholesale_price','retail_price'].sort());
export const A126_BALANCE_COLUMNS=Object.freeze(['id','product_id','warehouse_id','qty_on_hand','qty_available','qty_reserved','unit_cost','amount','created_at','updated_at','version','account_set_id'].sort());

function validateScope(s){
 assert(/^[a-f0-9]{32}$/.test(s?.runId??'')&&UUID.test(s.actorId)&&new RegExp('^r_a126_'+s.runId+'_admin_[a-f0-9]{12}$').test(s.actorUsername),'A126_FIXTURE_OWNER');
 assert(s.accountSetId==='00000000-0000-0000-0000-000000000001'&&s.databaseProof&&Object.keys(s.databaseProof).sort().join(',')==='database,databaseOid,systemIdentifier,user','A126_FIXTURE_DATABASE');
 assert(typeof s.databaseProof.databaseOid==='string'&&/^\d+$/.test(s.databaseProof.databaseOid)&&typeof s.databaseProof.systemIdentifier==='string'&&/^\d+$/.test(s.databaseProof.systemIdentifier),'A126_FIXTURE_DATABASE_TEXT_IDS');
}
function actorSql(s){return `jsonb_build_object('id',u.id::text,'username',u.username,'enabled',u.enabled,'generation',u.session_generation,'createdBySelf',u.created_by=u.id,'updatedBySelf',u.updated_by=u.id,'sessionEmpty',u.active_session_token IS NULL AND u.active_session_started_at IS NULL,'roleCount',(SELECT count(*) FROM public.sys_user_role ur WHERE ur.user_id=u.id),'adminCount',(SELECT count(*) FROM public.sys_user_role ur JOIN public.sys_role r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.code='ADMIN' AND r.enabled),'grantCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=u.id),'ownedGrantCount',(SELECT count(*) FROM public.sys_user_account_set g WHERE g.user_id=u.id AND g.account_set_id=${lit(s.accountSetId)}::uuid AND g.role_code='ADMIN' AND g.is_default AND g.enabled),'scopeEmpty',NOT EXISTS(SELECT 1 FROM public.sys_session_account_scope c WHERE c.user_id=u.id))`;}
function accountSql(s){return `(SELECT jsonb_build_object('id',id::text,'code',code,'schema',schema_name,'databaseMatches',database_name=current_database(),'enabled',enabled,'initialized',initialized,'openingLocked',inventory_opening_locked) FROM public.sys_account_set WHERE id=${lit(s.accountSetId)}::uuid)`;}
const actorProjection=s=>`(SELECT ${actorSql(s)} FROM public.sys_user u WHERE u.id=${lit(s.actorId)}::uuid)`;

export function buildA126FixtureObservationSql(scope){validateScope(scope);return `/* A126_FIXTURE_OBSERVE */ BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL timezone TO 'UTC'; SELECT jsonb_build_object('databaseProof',${databaseSql},'metadata',${metadataSql},'references',${referenceSql},'actor',${actorProjection(scope)},'account',${accountSql(scope)},'products',${tableRows('md_product')},'balances',${tableRows('inv_stock_balance')},'transactions',${tableRows('inv_stock_txn')}); COMMIT;`;}

export function validateA126FixtureBefore(scope,before,ids){
 validateScope(scope);assert(UUID.test(ids.productId)&&UUID.test(ids.balanceId)&&ids.productId!==ids.balanceId,'A126_FIXTURE_IDS');
 same(before.databaseProof,scope.databaseProof,'A126_FIXTURE_DATABASE_DRIFT');
 assert(typeof before.metadata==='string','A126_FIXTURE_METADATA');const metadata=JSON.parse(before.metadata);assert(Array.isArray(metadata),'A126_FIXTURE_METADATA');
 for(const [table,columns]of [['md_product',A126_PRODUCT_COLUMNS],['inv_stock_balance',A126_BALANCE_COLUMNS]])same(metadata.filter(r=>r.table_name===table).map(r=>r.column_name).sort(),columns,'A126_FIXTURE_COLUMN_DRIFT');
 same(before.account,{id:scope.accountSetId,code:'BLD-TEST',schema:'public',databaseMatches:true,enabled:true,initialized:true,openingLocked:true},'A126_FIXTURE_ACCOUNT');
 same(before.actor,{id:scope.actorId,username:scope.actorUsername,enabled:true,generation:0,createdBySelf:true,updatedBySelf:true,sessionEmpty:true,roleCount:1,adminCount:1,grantCount:1,ownedGrantCount:1,scopeEmpty:true},'A126_FIXTURE_ACTOR');
 const refs={};for(const [key,value]of [['category','CPZC'],['unit','只'],['name','控制臂总成'],['customer','KH-001'],['warehouse','CK-001']]){
  assert(Array.isArray(before.references?.[key])&&before.references[key].length===1&&typeof before.references[key][0]==='string','A126_FIXTURE_REFERENCE_COUNT');const r=JSON.parse(before.references[key][0]);
  assert(UUID.test(r.id)&&r.enabled===true&&r.audit_status==='AUDITED'&&r[key==='name'?'name':'code']===value,'A126_FIXTURE_REFERENCE_READY');refs[key]=r;
 }
 assert(refs.category.name==='成品总成'&&refs.unit.name==='只','A126_FIXTURE_REFERENCE_NAMES');
 for(const key of ['products','balances','transactions']){assert(Array.isArray(before[key])&&before[key].every(x=>typeof x==='string'&&UUID.test(JSON.parse(x).id)),'A126_FIXTURE_CANONICAL_ROWS');assert(new Set(before[key].map(x=>JSON.parse(x).id)).size===before[key].length,'A126_FIXTURE_DUPLICATE_ROWS');}
 assert(before.products.filter(x=>JSON.parse(x).code==='CP-001').length===1,'A126_FIXTURE_ORIGINAL_PRODUCT_REQUIRED');
 const code='A126-SALE-'+scope.runId.toUpperCase();assert(!before.products.some(x=>{const r=JSON.parse(x);return r.id===ids.productId||r.code===code;}),'A126_FIXTURE_PRODUCT_EXISTS');
 assert(!before.balances.some(x=>{const r=JSON.parse(x);return r.id===ids.balanceId||r.product_id===ids.productId;})&&!before.transactions.some(x=>JSON.parse(x).product_id===ids.productId),'A126_FIXTURE_INVENTORY_EXISTS');
 return refs;
}

export function a126FixtureExpectedRows(scope,ids,refs){
 const product=Object.fromEntries(A126_PRODUCT_COLUMNS.map(k=>[k,null]));Object.assign(product,{id:ids.productId,code:'A126-SALE-'+scope.runId.toUpperCase(),name:'控制臂总成',unit:'只',enabled:true,created_by:scope.actorId,updated_by:scope.actorId,version:0,category:'成品总成',default_sale_price:86,product_type:'成品',tax_rate:0,remark:'A126-NON_BUSINESS_TEST_FIXTURE:'+scope.runId,is_purchase:false,is_sale:true,is_inventory:true,is_produce:false,is_subcontract:false,default_warehouse_code:'CK-001',sale_unit:'只',issue_method:'按单领料',audit_status:'AUDITED',product_category_id:refs.category.id,unit_id:refs.unit.id,default_warehouse_id:refs.warehouse.id});
 const balance={id:ids.balanceId,product_id:ids.productId,warehouse_id:refs.warehouse.id,qty_on_hand:0,qty_available:0,qty_reserved:0,unit_cost:null,amount:null,created_at:null,updated_at:null,version:0,account_set_id:scope.accountSetId};
 return {product,balance};
}

// This is non-business test setup, not a posted opening balance or master-data audit.
// InventoryPostingService.ensureBalance already inserts the same three zero quantities.
// The subsequent original A126 adjustment supplies its own txn+balance transaction.
// All fixture rows become the original A126 route baseline; there is intentionally NO row cleanup API.
export function buildA126FixtureSetupSql(scope,before,ids){
 const refs=validateA126FixtureBefore(scope,before,ids),expected=a126FixtureExpectedRows(scope,ids,refs);
 const value=(k,v)=>['created_at','updated_at'].includes(k)?'transaction_timestamp()':k==='system_no'?"nextval('public.md_product_system_no_seq')":v===null?'NULL':typeof v==='boolean'?(v?'TRUE':'FALSE'):typeof v==='number'?String(v):lit(v);
 const insert=(table,row)=>`INSERT INTO public.${table} (${Object.keys(row).join(',')}) VALUES (${Object.entries(row).map(([k,v])=>value(k,v)).join(',')});`;
 const tables=['md_product','inv_stock_balance','inv_stock_txn','md_product_category','md_unit','md_product_name','md_customer','md_warehouse','sys_user','sys_user_role','sys_role','sys_user_account_set','sys_session_account_scope','sys_account_set'];
 const p=lit(ids.productId)+'::uuid',b=lit(ids.balanceId)+'::uuid';
 const guard=`IF ${databaseSql} IS DISTINCT FROM ${json(scope.databaseProof)} OR ${metadataSql} IS DISTINCT FROM ${lit(before.metadata)} OR ${referenceSql} IS DISTINCT FROM ${json(before.references)} OR ${actorProjection(scope)} IS DISTINCT FROM ${json(before.actor)} OR ${accountSql(scope)} IS DISTINCT FROM ${json(before.account)} THEN RAISE EXCEPTION 'A126_FIXTURE_SCOPE_CAS'; END IF;`;
 const rowsGuard=exclusions=>['products','balances','transactions'].map((key,i)=>`IF ${tableRows(['md_product','inv_stock_balance','inv_stock_txn'][i],exclusions?.[i]??'TRUE')} IS DISTINCT FROM ${json(before[key])} THEN RAISE EXCEPTION 'A126_FIXTURE_FULL_ROW_CAS'; END IF;`).join('\n');
 const pStable={...expected.product};delete pStable.created_at;delete pStable.updated_at;delete pStable.system_no;
 const bStable={...expected.balance};delete bStable.created_at;delete bStable.updated_at;
 return `/* A126_NON_BUSINESS_TEST_FIXTURE_SETUP */ BEGIN ISOLATION LEVEL SERIALIZABLE; SET LOCAL timezone TO 'UTC'; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s';
 LOCK TABLE ${tables.map(t=>'public.'+t).join(',')} IN SHARE ROW EXCLUSIVE MODE;
 DO $a126_fixture_before$ BEGIN ${guard} ${rowsGuard()} END $a126_fixture_before$;
 ${insert('md_product',expected.product)}
 ${insert('inv_stock_balance',expected.balance)}
 DO $a126_fixture_after$ DECLARE p jsonb;b jsonb; BEGIN ${guard} ${rowsGuard([`id<>${p}`,`id<>${b}`,'TRUE'])}
  SELECT to_jsonb(r) INTO p FROM public.md_product r WHERE id=${p}; SELECT to_jsonb(r) INTO b FROM public.inv_stock_balance r WHERE id=${b};
  IF p IS NULL OR b IS NULL OR (p-'created_at'-'updated_at'-'system_no') IS DISTINCT FROM ${json(pStable)} OR (b-'created_at'-'updated_at') IS DISTINCT FROM ${json(bStable)} OR (p->>'system_no') !~ '^[1-9][0-9]*$' OR (p->>'created_at')::timestamptz IS DISTINCT FROM transaction_timestamp() OR (p->>'updated_at')::timestamptz IS DISTINCT FROM transaction_timestamp() OR (b->>'created_at')::timestamptz IS DISTINCT FROM transaction_timestamp() OR (b->>'updated_at')::timestamptz IS DISTINCT FROM transaction_timestamp() THEN RAISE EXCEPTION 'A126_FIXTURE_EXACT_POSTIMAGE'; END IF;
 END $a126_fixture_after$; COMMIT;
 SELECT jsonb_build_object('terminal','COMMIT','kind','NON_BUSINESS_TEST_FIXTURE','runId',${lit(scope.runId)},'productId',${lit(ids.productId)},'balanceId',${lit(ids.balanceId)},'productRow',(SELECT to_jsonb(r)::text FROM public.md_product r WHERE id=${p}),'balanceRow',(SELECT to_jsonb(r)::text FROM public.inv_stock_balance r WHERE id=${b}),'stockPostings',0);`;
}

export function verifyA126FixtureAfter(scope,before,ids,receipt,after){
 const refs=validateA126FixtureBefore(scope,before,ids),expected=a126FixtureExpectedRows(scope,ids,refs);
 assert(receipt?.terminal==='COMMIT'&&receipt.kind==='NON_BUSINESS_TEST_FIXTURE'&&receipt.runId===scope.runId&&receipt.productId===ids.productId&&receipt.balanceId===ids.balanceId&&receipt.stockPostings===0,'A126_FIXTURE_COMMIT_RECEIPT');
 for(const key of ['databaseProof','metadata','references','actor','account','transactions'])same(after[key],before[key],'A126_FIXTURE_PROTECTED_DRIFT');
 for(const [key,id,rowKey,expectedRow]of [['products',ids.productId,'productRow',expected.product],['balances',ids.balanceId,'balanceRow',expected.balance]]){
  assert(Array.isArray(after[key])&&after[key].length===before[key].length+1,'A126_FIXTURE_POST_COUNT');same(after[key].filter(x=>JSON.parse(x).id!==id),before[key],'A126_FIXTURE_ORIGINAL_ROWS_CHANGED');
  const own=after[key].filter(x=>JSON.parse(x).id===id);assert(own.length===1&&own[0]===receipt[rowKey],'A126_FIXTURE_RECEIPT_ROW_BINDING');const row=JSON.parse(own[0]);same(Object.keys(row).sort(),Object.keys(expectedRow).sort(),'A126_FIXTURE_FULL_ROW_COLUMNS');
  assert(Number.isFinite(Date.parse(row.created_at))&&row.created_at===row.updated_at,'A126_FIXTURE_TIMESTAMP');const wanted={...expectedRow,created_at:row.created_at,updated_at:row.updated_at};if(key==='products'){assert(/"system_no"\s*:\s*[1-9][0-9]*(?=\s*[,}])/.test(own[0]),'A126_FIXTURE_SYSTEM_NO');wanted.system_no=row.system_no;}
  same(row,wanted,'A126_FIXTURE_EXACT_ROW');
 }
 const product=JSON.parse(receipt.productRow),balance=JSON.parse(receipt.balanceRow);assert(product.created_at===balance.created_at,'A126_FIXTURE_SAME_TRANSACTION_TIME');
 return Object.freeze({kind:'NON_BUSINESS_TEST_FIXTURE',runId:scope.runId,terminal:'COMMIT',verified:true,productId:ids.productId,productCode:expected.product.code,balanceId:ids.balanceId,warehouseId:refs.warehouse.id,customerId:refs.customer.id,accountSetId:scope.accountSetId,actorId:scope.actorId,stockPostings:0,quantities:{onHand:0,reserved:0,available:0},productRowSha256:hash(receipt.productRow),balanceRowSha256:hash(receipt.balanceRow),metadataSha256:hash(before.metadata),closure:'PRESERVE_IN_A126_BASELINE_UNTIL_VERIFIED_SUBSTRATE_REMOVAL'});
}

export function createA126OwnedFixture({scope,ids,sql,persistPrivate,control}){
 validateScope(scope);assert([sql,persistPrivate,control?.assertActive,control?.markRetain].every(x=>typeof x==='function'),'A126_FIXTURE_EXECUTORS');
 assert(ids&&UUID.test(ids.productId)&&UUID.test(ids.balanceId)&&ids.productId!==ids.balanceId,'A126_FIXTURE_APPROVED_IDS');ids=Object.freeze({...ids});
 let entered=false,attempted=false,verified=false,unknown=false,publicReceipt=null;
 const active=()=>control.assertActive();
 const observe=async()=>{active();const raw=await sql(buildA126FixtureObservationSql(scope),{readOnly:true,runId:scope.runId,kind:'A126_FIXTURE_OBSERVE'});active();assert(typeof raw==='string','A126_FIXTURE_RAW_RESULT');return JSON.parse(raw);};
 async function prepare(){
  assert(!entered,'A126_FIXTURE_PREPARE_ONCE');entered=true;
  try{
   active();const before=await observe();validateA126FixtureBefore(scope,before,ids);
   await persistPrivate('fixture-before',{kind:'NON_BUSINESS_TEST_FIXTURE',runId:scope.runId,ids,before});active();
   const statement=buildA126FixtureSetupSql(scope,before,ids),statementSha256=hash(statement);
   await persistPrivate('fixture-intent',{kind:'NON_BUSINESS_TEST_FIXTURE',runId:scope.runId,ids,statementSha256,reason:'Create owned SALE and INVENTORY material plus zero balance matching ensureBalance; no inventory posting and no opening action.',closure:'Preserve through original business restore; only verified whole owned substrate removal.'});active();
   attempted=true;const raw=await sql(statement,{readOnly:false,runId:scope.runId,kind:'A126_FIXTURE_SETUP',statementSha256});assert(typeof raw==='string','A126_FIXTURE_RAW_COMMIT');const receipt=JSON.parse(raw);await persistPrivate('fixture-commit',{runId:scope.runId,statementSha256,receipt});active();
   const after=await observe(),verifiedReceipt=verifyA126FixtureAfter(scope,before,ids,receipt,after);
   await persistPrivate('fixture-verified',{runId:scope.runId,statementSha256,receipt:verifiedReceipt,privateProductRow:receipt.productRow,privateBalanceRow:receipt.balanceRow});active();publicReceipt=verifiedReceipt;verified=true;
   return Object.freeze({productId:publicReceipt.productId,productCode:publicReceipt.productCode,balanceId:publicReceipt.balanceId,warehouseId:publicReceipt.warehouseId,customerId:publicReceipt.customerId,fixtureReceipt:publicReceipt,receiptPersisted:true});
  }catch(error){unknown=true;control.markRetain('A126_FIXTURE_RETAIN');try{await persistPrivate('fixture-unknown',{runId:scope.runId,attempted,verified:false,code:/^A126_[A-Z0-9_]+$/.test(error?.code??'')?error.code:'A126_FIXTURE_INCOMPLETE'});}catch{}throw error;}
 }
 return Object.freeze({prepare,state:()=>({entered,attempted,verified,unknown,receipt:publicReceipt})});
}

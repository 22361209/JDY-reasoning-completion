import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import * as vm from 'node:vm';
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=new URL('../stage/scripts/',import.meta.url),out='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-fresh-sale-fixture-20261019-0655/evidence';
const source=Object.fromEntries(['helpers/owned-sale-product.mjs','a119-owned-old-order.mjs','a119-native-owner.mjs'].map(name=>[name,readFileSync(new URL(name,root),'utf8')]));
const runId='f1454aea9d484aeea2479ac98adc1052',code='A119-SALE-'+runId.toUpperCase(),marker='A119-OWNED-PRODUCT:'+runId;
const snapshotTables=['delivery_notice_line','other_stock_in_line','other_stock_out_line','outsourcing_material_issue_line','outsourcing_receipt_line','outsourcing_return_line','outsourcing_scrap_line','outsourcing_surface_process','outsourcing_work_order_component','outsourcing_work_order_line','production_completion_line','production_material_issue_line','production_material_return_line','production_material_scrap_line','production_plan','production_plan_line','production_task','production_task_material_snapshot','purchase_in_line','purchase_order_line','purchase_plan_line','purchase_requisition_line','purchase_return_line','sales_order_line','sales_out_line','sales_quote_line','sales_return_line','stock_count_gain_line','stock_count_line','stock_count_loss_line','stock_transfer_line'];
const expectedSnapshotColumns=snapshotTables.map(table=>({schema:'public',table,column:'product_code_snapshot',kind:'r',type:'character varying(80)'}));
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0'),clone=x=>JSON.parse(JSON.stringify(x)),sha=x=>createHash('sha256').update(x).digest('hex');
const outcome=()=>({sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false});
const details={scope:'New owned product/order/native HTTP contracts and one pinned PostgreSQL16 offline grammar invocation; no actual API, database, Docker, browser or private inputs',checks:[],parser:null};
after(()=>writeFileSync(out+(process.env.A119_NATIVE_P2==='1'?'/native-p2-contract-detail.json':'/native-contract-detail.json'),JSON.stringify({...details,sourcePins:Object.entries(source).map(([path,text])=>({path,sha256:sha(text),bytes:Buffer.byteLength(text)}))},null,2)+'\n',{flag:'wx'}));
async function modules(){
 const context=vm.createContext({Buffer,process,URL,setTimeout,clearTimeout,structuredClone});
 const product=new vm.SourceTextModule(source['helpers/owned-sale-product.mjs'],{context});
 const order=new vm.SourceTextModule(source['a119-owned-old-order.mjs'],{context});
 const native=new vm.SourceTextModule(source['a119-native-owner.mjs'],{context});const cache=new Map();
 const clean=plan=>{assert(!Object.entries(plan.outcome).some(([k,v])=>k==='httpPending'?v!==0:v!==false),'FAKE_OUTCOME_UNSAFE');};
 async function link(name){if(name==='./helpers/owned-sale-product.mjs')return product;if(name==='./a119-owned-old-order.mjs')return order;if(cache.has(name))return cache.get(name);
  const value=name.startsWith('node:')?await import(name):name==='./local-runtime.mjs'?{assertA119OutcomeClean:clean}:name.endsWith('manual-browser-runtime.mjs')?{createManualBrowserRuntime:()=>{throw Error('NO_BROWSER');}}:name.endsWith('a136-native-http.mjs')?{fenceA136NativeActor:()=>{throw Error('NO_NATIVE');}}:name.endsWith('a119-account-set-switch-ui-regression.mjs')?{runPreparedA119:()=>{throw Error('LEAF_NOT_RUN');}}:name.endsWith('a119-private-redis-proof.mjs')?{assertA119RedisOwnerAbsent:()=>{throw Error('NO_REDIS');}}:name.endsWith('agent-ui-login.mjs')?{createOwnedAgentLogin:()=>{throw Error('NO_LOGIN');}}:{publicDomDiagnostic:()=>null};
  const m=new vm.SyntheticModule(Object.keys(value),function(){for(const[k,v]of Object.entries(value))this.setExport(k,v);},{context});cache.set(name,m);return m;
 }
 await native.link(link);await native.evaluate();return {native:native.namespace,order:order.namespace,product:product.namespace};
}
async function fixture(options={}){
 const m=await modules(),actor={userId:id(2),username:'r_a119_normal_'+runId,roleCode:'ADMIN',accountSetId:id(1),accountSetCode:'BLD-TEST',generation:0};
 const plan={runId,budget:{a119OwnedOldSalesOrders:1,a119OwnedSaleProducts:1,a119OwnedSaleProductAudits:1},outcome:outcome()};
 const seed=[{id:id(10),code:'CP-001',enabled:true,audit_status:'AUDITED',is_sale:false,remark:null},{id:id(11),code:'PJ-014',enabled:true,audit_status:'AUDITED',is_sale:false},{id:id(12),code:'CP-118',enabled:false,audit_status:'AUDITED',is_sale:false}];
 const refs=Object.fromEntries([['category','CPZC','成品总成'],['unit','只','只'],['name','控制臂总成','控制臂总成'],['customer','KH-001','测试客户'],['warehouse','CK-001','原仓库']].map(([key,c,name],i)=>[key,[{id:id(30+i),code:c,name,enabled:true,audit_status:'AUDITED',version:0}]]));
 const deps=[{schema:'public',table:'sales_order_line',column:'product_id',constraint:'sales_order_line_product_id_fkey',columns:1,referencedColumn:'id',definition:'FOREIGN KEY (product_id) REFERENCES md_product(id)'},{schema:'public',table:'inv_stock_balance',column:'product_id',constraint:'inv_stock_balance_product_id_fkey',columns:1,referencedColumn:'id',definition:'FOREIGN KEY (product_id) REFERENCES md_product(id)'}];
 const state={products:clone(seed),logs:[],orders:[],lines:[],refs,deps,closed:false,referenced:false,snapshotColumns:clone(expectedSnapshotColumns),snapshotMatches:0,outboxRows:0,importRows:0};
 const calls=[],sqls=[],events=[],receipts=[],publicReceipts=[],allowances=[];
 const http=m.native.createA119HttpOutcome({plan,caseLabel:'normal',emit:async r=>publicReceipts.push(clone(r))});
 const texts=rows=>rows.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(r=>JSON.stringify(r));
 const allRefs=()=>Object.fromEntries(Object.entries(state.refs).map(([k,v])=>[k,texts(v)]));
 const productLogs=()=>state.logs.filter(x=>x.target_id===id(50)||x.target_type==='md_product'&&x.target_no===code);
 let helper;
 const sql=q=>{sqls.push(q);events.push({kind:'sql',write:q.includes('EXACT_CLEANUP')});
  if(q.includes('A119_SALE_PRODUCT_EXACT_CLEANUP')){assert(state.closed,'NO_DELETE_BEFORE_CLOSE');assert.equal(state.orders.length,0);assert.equal(state.lines.length,0);assert(!state.referenced,'A119_PRODUCT_REFERENCED');options.beforeProductCleanupSql?.(state);assert(q.includes("'A119_PRODUCT_TEXT_REFERENCE_CAS'"));assert.deepEqual(state.snapshotColumns,expectedSnapshotColumns);assert.equal(state.snapshotMatches,0,'A119_PRODUCT_TEXT_REFERENCE_CAS');assert.equal(state.outboxRows,0,'A119_PRODUCT_TEXT_REFERENCE_CAS');assert.equal(state.importRows,0,'A119_PRODUCT_TEXT_REFERENCE_CAS');events.push({kind:'product-delete'});state.products=state.products.filter(x=>x.id!==id(50));state.logs=state.logs.filter(x=>x.target_id!==id(50));return '';}
  if(q.includes('A119_OLD_ORDER_EXACT_CLEANUP')){assert(state.closed,'NO_DELETE_BEFORE_CLOSE');events.push({kind:'order-delete'});state.orders=[];state.lines=[];state.logs=state.logs.filter(x=>x.target_type!=='sales_order');return '';}
  let value;
  if(q.includes('A119_SALE_PRODUCT_ACCOUNT'))value={id:actor.accountSetId,code:'BLD-TEST',schema:'public',databaseMatches:true,enabled:true};
  else if(q.includes('A119_SALE_PRODUCT_ROWS'))value=texts(state.products);
  else if(q.includes('A119_SALE_PRODUCT_REFERENCES'))value=allRefs();
  else if(q.includes('A119_SALE_PRODUCT_DEPENDENCIES'))value=state.deps;
  else if(q.includes('A119_SALE_PRODUCT_SNAPSHOT_CATALOG'))value=state.snapshotColumns;
  else if(q.includes('A119_SALE_PRODUCT_TEXT_REFERENCES'))value={outboxEmpty:state.outboxRows===0,importEmpty:state.importRows===0,ownedCodeAbsent:state.snapshotMatches===0};
  else if(q.includes('A119_SALE_PRODUCT_LOGS'))value=texts(productLogs());
  else if(q.includes('A119_OLD_ORDER_SEED_SOURCE'))value={account:{id:actor.accountSetId},customers:state.refs.customer.map(({id,code,enabled,audit_status})=>({id,code,enabled,audit_status})),warehouses:state.refs.warehouse.map(({id,code,enabled,audit_status})=>({id,code,enabled,audit_status})),products:state.products.filter(x=>x.id===id(50)).map(({id,code,enabled,audit_status,is_sale})=>({id,code,enabled,audit_status,is_sale}))};
  else if(q.includes('A119_OLD_ORDER_SNAPSHOT'))value={orders:texts(state.orders),lines:texts(state.lines)};
  else if(q.includes('sys_operation_log')&&q.includes('operated_by='))value=texts(state.logs);
  else if(q.includes('sys_operation_log')&&q.includes("target_type='sales_order'"))value=texts(state.logs.filter(x=>x.target_type==='sales_order'));
  else if(q.includes('sys_operation_log'))value=texts(productLogs());
  else throw Error('UNEXPECTED_FAKE_SQL');
  return JSON.stringify(value);
 };
 const log=(action,n)=>({id:id(n),module_code:'MASTER_DATA',action_code:action,target_type:'md_product',target_id:id(50),target_no:code,operated_by:actor.userId,actor_username:actor.username,actor_type:'USER',account_set_id:actor.accountSetId,account_set_code:'BLD-TEST',success:true,before_state:action==='CREATE_MASTER_DATA'?null:{auditStatus:'DRAFT',enabled:true},after_state:{auditStatus:action==='CREATE_MASTER_DATA'?'DRAFT':'AUDITED',enabled:true}});
 const response=(body,status=200)=>({status,bodyFinished:true,text:JSON.stringify(body)});
 const dispatch=async(path,request)=>{
  if(options.failPath===path)throw Error('SYNTHETIC_PRIVATE_ERROR_DO_NOT_PUBLISH');
  if(path==='/api/system/session')return response({authenticated:true,user:{username:actor.username,roleCode:'ADMIN'},tenant:{id:actor.accountSetId,code:options.badTenant?'OTHER':'BLD-TEST'}});
  if(path==='/api/master-data/product'){assert.deepEqual(request.body,{code,name:'控制臂总成',category:'CPZC',unit:'只',isSale:'true',status:'启用',taxRate:'0',remark:marker});const p={id:id(50),code,name:'控制臂总成',system_no:100000004,remark:marker,enabled:true,audit_status:'DRAFT',version:0,is_sale:true,product_category_id:id(30),unit_id:id(31),created_by:null};state.products.push(p);state.logs.push(log('CREATE_MASTER_DATA',60));return response({id:p.id,systemNo:String(p.system_no),code,name:p.name},201);}
  if(path==='/api/master-data/product/'+code+'/audit'){const p=state.products.find(x=>x.id===id(50));p.audit_status='AUDITED';p.version=1;state.logs.push(log('AUDIT_MASTER_DATA',61));options.afterAudit?.(state);return response({id:p.id,systemNo:String(p.system_no),code,name:p.name,version:1,auditStatus:'已审核',status:'启用'});}
  if(path.startsWith('/api/lists/product-master-list'))return response({total:1,rows:[{id:id(50),systemNo:'100000004',code,name:'控制臂总成',category:'成品总成',unit:'只',remark:marker,isSale:'是',auditStatus:'已审核',status:'启用',version:1}]});
  if(path==='/api/sales-orders/draft'){assert.equal(request.body.lines[0].productId,id(50));assert.equal(request.body.lines[0].productCode,code);assert.equal(state.logs.length,2);state.orders=[{id:id(70),bill_no:'SO-OWNED-1',created_by:actor.userId,remark:'A119-OLD-'+runId,status:'DRAFT',customer_id:id(33),version:0}];state.lines=[{id:id(71),order_id:id(70),product_id:id(50),warehouse_id:id(34),line_remark:'A119-OLD-'+runId,qty:1,unit_price:1}];return response({id:id(70),billNo:'SO-OWNED-1'},201);}
  if(path==='/api/sales-orders/SO-OWNED-1')return response({order:{id:id(70),billNo:'SO-OWNED-1',status:'DRAFT',remark:'A119-OLD-'+runId,customerCode:'KH-001'},lines:[{productCode:code,warehouseCode:'CK-001',qty:1}]});
  throw Error('UNEXPECTED_FAKE_API');
 };
 const request=async(path,input={})=>{calls.push({path,method:input.method??'GET'});events.push({kind:'request',path});let r;const operation=path==='/api/master-data/product'?'CREATE_MASTER_DATA':path.endsWith('/audit')?'AUDIT_MASTER_DATA':path==='/api/sales-orders/draft'?'CREATE_OLD_ORDER':null;
  if(operation)r=await http.opaqueFixture(operation,()=>dispatch(path,clone(input)));else r=await dispatch(path,clone(input));return r;
 };
 const cleanupReady=()=>{assert(state.closed,'FIRST_CLEANUP_GUARD');assert(!Object.values(plan.outcome).some(Boolean),'STICKY_CLEANUP_GUARD');};
 helper=m.order.createA119OwnedOldOrder({plan,actor,sql,persist:async r=>{receipts.push(clone(r));events.push({kind:'persist',state:r.state??r.kind});if(options.failPersist===r.kind){plan.outcome.receiptUnknown=true;throw Error('SYNTHETIC_PRIVATE_PERSIST');}},allowRead:async value=>{assert(helper.allows(value));allowances.push(clone(value));},assertCleanupReady:cleanupReady});
 return {m,helper,plan,actor,state,seed,sqls,events,receipts,publicReceipts,calls,http,request,allowances,async prepare(){return helper.prepare(request);},async cleanup(){await helper.cleanup();await helper.cleanupProduct();}};
}

let grammarFixture;
test('actual same-VM product/order/HTTP helpers prepare once and clean exact product after original order with original seed untouched',async()=>{
 const f=await fixture();const result=await f.prepare();assert.equal(result.createdByThisRun,true);assert.equal(f.http.publicOutcome().completed,3);assert.equal(f.http.publicOutcome().rejected,0);assert.equal(f.plan.outcome.httpPending,0);
 assert.deepEqual(f.calls.filter(x=>x.method==='POST').map(x=>x.path),['/api/master-data/product','/api/master-data/product/'+code+'/audit','/api/sales-orders/draft']);assert.equal(f.state.logs.length,2);assert.equal(f.allowances.length,2);
 await assert.rejects(f.cleanup,/FIRST_CLEANUP_GUARD/);assert(!f.events.some(x=>x.kind.endsWith('-delete')));f.state.closed=true;await f.cleanup();
 assert.deepEqual(f.state.products,f.seed);assert.deepEqual(f.state.logs,[]);assert.deepEqual(f.events.filter(x=>x.kind.endsWith('-delete')).map(x=>x.kind),['order-delete','product-delete']);
 assert(f.receipts.some(x=>x.state==='CREATED_AUDITED_READ_BACK'&&x.privateAuditRows.length===2));assert.equal(f.receipts.at(-1).systemNoSequenceRewound,false);assert(!f.sqls.some(x=>/setval\s*\(/i.test(x)));
 const writes=f.calls.length;await assert.rejects(f.prepare);assert.equal(f.calls.length,writes);grammarFixture=f;details.checks.push('same-realm-real-helper-composition');
});

test('unaudited reference or wrong session tenant refuses before product POST; wrong audit capability or log ownership refuses before order',async()=>{
 const f=await fixture();f.state.refs.name[0].audit_status='DRAFT';await assert.rejects(f.prepare);assert.equal(f.calls.length,0);assert.equal(f.plan.outcome.retainRequired,true);
 const t=await fixture({badTenant:true});await assert.rejects(t.prepare);assert.equal(t.calls.filter(x=>x.method==='POST').length,0);
 for(const change of [s=>{s.products.at(-1).is_sale=false;},s=>{s.logs.at(-1).actor_username='OTHER';},s=>{s.logs.push({...s.logs.at(-1),id:id(62)});}]){const x=await fixture({afterAudit:change});await assert.rejects(x.prepare);assert(!x.calls.some(c=>c.path==='/api/sales-orders/draft'));assert(x.plan.outcome.retainRequired);}
 details.checks.push('reference-tenant-capability-audit-refusals');
});

test('unknown create or audit, and failed durable proof retain without retry or guessed cleanup',async()=>{
 for(const opts of [{failPath:'/api/master-data/product'},{failPath:'/api/master-data/product/'+code+'/audit'},{failPersist:'A119_SALE_PRODUCT_CREATE_PROVEN'}]){const f=await fixture(opts);await assert.rejects(f.prepare);assert(f.plan.outcome.retainRequired);if(opts.failPath)assert(f.plan.outcome.httpUnknown);if(opts.failPersist)assert(f.plan.outcome.receiptUnknown);f.state.closed=true;await assert.rejects(f.cleanup);assert(!f.events.some(x=>x.kind.endsWith('-delete')));assert(!JSON.stringify(f.publicReceipts).includes('SYNTHETIC_PRIVATE'));const count=f.calls.length;await assert.rejects(f.prepare);assert.equal(f.calls.length,count);}
 details.checks.push('unknown-and-persistence-retain');
});

test('product full-row, reference, catalog, audit or live-reference drift prevents product removal after exact order cleanup',async()=>{
 for(const change of [s=>{s.products.at(-1).remark='drift';},s=>{s.refs.unit[0].version++;},s=>{s.deps[0].definition+=' drift';},s=>{s.logs[0].success=false;},s=>{s.referenced=true;}]){const f=await fixture();await f.prepare();f.state.closed=true;await f.helper.cleanup();change(f.state);await assert.rejects(f.helper.cleanupProduct);assert.equal(f.state.products.length,4);assert(!f.events.some(x=>x.kind==='product-delete'));assert(f.plan.outcome.retainRequired);}
 for(const key of ['sqlUnknown','sqlPending','httpUnknown','httpPending','clientUnknown','receiptUnknown','retainRequired']){const f=await fixture();await f.prepare();f.state.closed=true;f.plan.outcome[key]=key==='httpPending'?1:true;await assert.rejects(f.cleanup);assert(!f.events.some(x=>x.kind.endsWith('-delete')));}
 const changes=[s=>{s.outboxRows=1;},s=>{s.importRows=1;},s=>{s.snapshotMatches=1;},s=>{s.snapshotColumns.push({...s.snapshotColumns[0],table:'unknown_snapshot'});},s=>{s.snapshotColumns.pop();},s=>{s.snapshotColumns[0].type='text';}];
 for(const change of changes){
  const before=await fixture();change(before.state);await assert.rejects(before.prepare);assert.equal(before.calls.length,0);assert(before.plan.outcome.retainRequired);
  const f=await fixture();await f.prepare();f.state.closed=true;await f.helper.cleanup();change(f.state);await assert.rejects(f.helper.cleanupProduct);assert.equal(f.state.products.length,4);assert(!f.events.some(x=>x.kind==='product-delete'));assert(f.plan.outcome.retainRequired);
  const late=await fixture({beforeProductCleanupSql:change});await late.prepare();late.state.closed=true;await late.helper.cleanup();await assert.rejects(late.helper.cleanupProduct);assert.equal(late.state.products.length,4);assert(!late.events.some(x=>x.kind==='product-delete'));assert(late.plan.outcome.retainRequired);
 }
 const good=await fixture();await good.prepare();good.state.closed=true;await good.cleanup();assert.deepEqual(good.state.products,good.seed);assert.equal(good.state.logs.length,0);
 const statement=good.sqls.find(x=>x.includes('A119_SALE_PRODUCT_EXACT_CLEANUP')),lock=statement.match(/LOCK TABLE ([\s\S]*?) IN SHARE ROW EXCLUSIVE MODE;/)[1];
 for(const table of [...snapshotTables,'sys_outbox_event','md_import_batch'])assert(lock.includes('public."'+table+'"'));
 for(const table of snapshotTables)assert(statement.includes('EXISTS(SELECT 1 FROM public."'+table+'" WHERE product_code_snapshot=\''+code+'\')'));
 assert(statement.includes('NOT EXISTS(SELECT 1 FROM public.sys_outbox_event)'));assert(statement.includes('NOT EXISTS(SELECT 1 FROM public.md_import_batch)'));assert(statement.indexOf("'A119_PRODUCT_TEXT_REFERENCE_CAS'")<statement.indexOf('DELETE FROM'));
 assert(!/DELETE FROM public\.(?:sys_outbox_event|md_import_batch)|setval\s*\(/i.test(statement));assert.equal(snapshotTables.length,31);
 grammarFixture=good;details.checks.push('p2-non-fk-outbox-import-and-31-code-snapshot-guards-before-prepare-and-under-cleanup-locks');
 details.checks.push('full-row-reference-log-and-first-delete-guards');
});

test('native new write budgets are one per normal case; fault rejects; unfinished body remains unknown',async()=>{
 const m=await modules();for(const label of ['normal','fault']){const plan={runId,outcome:outcome()},receipts=[],http=m.native.createA119HttpOutcome({plan,caseLabel:label,emit:async x=>receipts.push(clone(x))});
  if(label==='fault'){await assert.rejects(http.opaqueFixture('CREATE_MASTER_DATA',async()=>assert.fail('fault POST')));continue;}
  let calls=0;await http.opaqueFixture('CREATE_MASTER_DATA',async()=>{calls++;return {status:201,bodyFinished:true};});await assert.rejects(http.opaqueFixture('CREATE_MASTER_DATA',async()=>{calls++;}));assert.equal(calls,1);
  await assert.rejects(http.opaqueFixture('AUDIT_MASTER_DATA',async()=>({status:200,bodyFinished:false})));assert(plan.outcome.httpUnknown&&plan.outcome.retainRequired);assert.equal(plan.outcome.httpPending,0);assert.equal(receipts.at(-1).phase,'UNKNOWN');
 }
 const s=source['a119-native-owner.mjs'];assert(s.indexOf("'A119_FIRST_FIXTURE_CLEANUP_REFUSED');assertA119OutcomeClean(plan);",s.indexOf('cleanup(){'))<s.indexOf('await oldOrder.cleanup();await oldOrder.cleanupProduct();'));
 assert(s.includes("action_code NOT IN ('LOGIN','LOGOUT','CREATE_ACCOUNT_SET','SWITCH_ACCOUNT_SET')"));assert(s.includes("h.completed,row.label==='normal'?5:1"));assert(s.includes("'A119_PRODUCT_EXACT_READ'"));
 for(const file of ['a119-account-set-switch-ui-regression.mjs','helpers/a119-owned-account-snapshot.mjs']){const current=readFileSync(new URL('../stage/project/scripts/'+file,import.meta.url));const old=readFileSync(new URL('../../a224-a119-archive-order/stage/project/scripts/'+file,import.meta.url));assert.equal(sha(current),sha(old));}
 details.checks.push('native-budget-and-original-leaf-preserved');
});

test('all newly emitted SQL plus DO SELECT predicates pass the pinned PostgreSQL16 grammar once',()=>{
 assert(grammarFixture);const values=[...new Set(grammarFixture.sqls)];
 const cleanup=values.find(x=>x.includes('A119_SALE_PRODUCT_EXACT_CLEANUP'));assert(cleanup);assert(cleanup.includes('LOCK TABLE'));assert(cleanup.includes("'A119_PRODUCT_REFERENCED'"));assert(!/CASCADE|setval\s*\(/i.test(cleanup));
 // DO bodies are opaque to pg_query_parse. Parse their embedded read predicates separately;
 // this is still grammar evidence, never database/PLpgSQL runtime semantic evidence.
 for(const match of cleanup.matchAll(/(?:NOT )?EXISTS\((SELECT[^;]+?)\)(?= OR| THEN)/g))values.push(match[1]);
 const sql=values.map(x=>x.trim().replace(/;$/,'')+';').join('\n');
 const parserRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime';const p=JSON.parse(readFileSync(parserRoot+'/provenance.json','utf8'));
 assert.equal(p.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');assert.equal(p.postgresVersionNumber,160001);assert.equal(p.parserBinarySha256,'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');assert.equal(sha(readFileSync(p.parserBinary)),p.parserBinarySha256);
 const r=spawnSync(p.parserBinary,[],{input:sql,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.stderr,'');
 details.parser={inputSha256:sha(sql),inputBytes:Buffer.byteLength(sql),uniqueFullSqlCount:new Set(grammarFixture.sqls).size,standaloneDoPredicates:values.length-new Set(grammarFixture.sqls).size,exitCode:r.status,binary:p.parserBinary,binarySha256:p.parserBinarySha256,actualSqlExecutions:0,plpgsqlBodyExecution:false};writeFileSync(out+'/native-generated-fake-sql.sql',sql,{flag:'wx'});
 assert.equal(r.status,0,r.stdout);const ast=JSON.parse(r.stdout);assert.equal(ast.version,160001);assert(ast.stmts.length>=values.length);details.parser.statementCount=ast.stmts.length;
});

test('P2 changed cleanup SQL and new catalog/reference DO expression pass pinned PostgreSQL16 grammar once',()=>{
 assert(grammarFixture);const catalog=grammarFixture.sqls.find(x=>x.includes('A119_SALE_PRODUCT_SNAPSHOT_CATALOG')),references=grammarFixture.sqls.find(x=>x.includes('A119_SALE_PRODUCT_TEXT_REFERENCES')),cleanup=grammarFixture.sqls.find(x=>x.includes('A119_SALE_PRODUCT_EXACT_CLEANUP'));assert(catalog&&references&&cleanup);
 const catalogSql=catalog.replace('/* A119_SALE_PRODUCT_SNAPSHOT_CATALOG */ ',''),start=cleanup.indexOf('IF ('+catalogSql+')'),end=cleanup.indexOf(" THEN RAISE EXCEPTION 'A119_PRODUCT_TEXT_REFERENCE_CAS'; END IF;",start);assert(start>=0&&end>start);
 const expression='SELECT '+cleanup.slice(start+3,end)+';';const values=[catalog,references,cleanup,expression],sql=values.map(x=>x.trim().replace(/;$/,'')+';').join('\n');
 const parserRoot='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a119-sql-probe-20261019-0421/parser-runtime',p=JSON.parse(readFileSync(parserRoot+'/provenance.json','utf8'));
 assert.equal(p.commit,'fce106abf41205e5d0db47bea7de44ad1e36f7a5');assert.equal(p.postgresVersionNumber,160001);assert.equal(p.parserBinarySha256,'eb12945aa2214615b4b6b7e3f9e510be4963ccecbd100d0e3dc14bd028d37d0a');assert.equal(sha(readFileSync(p.parserBinary)),p.parserBinarySha256);
 const r=spawnSync(p.parserBinary,[],{input:sql,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});assert.equal(r.error,undefined);assert.equal(r.signal,null);assert.equal(r.stderr,'');
 details.parser={inputSha256:sha(sql),inputBytes:Buffer.byteLength(sql),changedFullSqlCount:3,standaloneChangedDoExpressions:1,exitCode:r.status,binary:p.parserBinary,binarySha256:p.parserBinarySha256,actualSqlExecutions:0,plpgsqlBodyExecution:false};writeFileSync(out+'/native-p2-generated-fake-sql.sql',sql,{flag:'wx'});
 assert.equal(r.status,0,r.stdout);const ast=JSON.parse(r.stdout);assert.equal(ast.version,160001);details.parser.statementCount=ast.stmts.length;
});

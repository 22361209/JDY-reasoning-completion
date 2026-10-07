import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { matchesA112ListResponse, assertA112MutationIntent, createA112OperationTracker, createA112RequestLifecycle,
  createA112OwnedFixture, validateA112CleanupSnapshot, buildA112CleanupSql,
  a112Instant, assertA112LockRequest, validateA112LockReceipt, validateA112LockClosure } from './helpers/a112-owned-fixture.mjs';
import { regressionAdminIdentity } from './helpers/regression-auth.mjs';
import { classifyRunScopedAdminUsage, staticRegressionLocalDependencies } from './helpers/regression-preflight.mjs';

const checks = [], root = path.resolve(import.meta.dirname,'..');
const actor = { userId:'11111111-1111-4111-8111-111111111111', username:'r_a112_0123456789abcdef' };
const runId='22222222-2222-4222-8222-222222222222';
const ids = { quote:'33333333-3333-4333-8333-333333333333', order:'44444444-4444-4444-8444-444444444444', notice:'55555555-5555-4555-8555-555555555555', line:'66666666-6666-4666-8666-666666666666', fact:'77777777-7777-4777-8777-777777777777' };
const check = async (name, run) => { await run(); checks.push(name); };
const response = (url, method='GET', status=200) => ({ url:()=>url,request:()=>({method:()=>method}),status:()=>status });
await check('exact request matching rejects other origin/method/path/keyword/view without filtering HTTP failure', () => {
  const base='http://127.0.0.1:5173/api/lists/sales-quote-form-list';
  const expected={keyword:'XSBJ000005',view:'header'};
  for (const suffix of ['?keyword=&view=header','?keyword=XSBJ000005&view=detail','?keyword=XSBJ000006&view=header']) assert(!matchesA112ListResponse(response(base+suffix),'sales-quote-form-list',expected));
  assert(!matchesA112ListResponse(response(base+'?keyword=XSBJ000005&view=header','POST'),'sales-quote-form-list',expected));
  assert(!matchesA112ListResponse(response(base.replace('quote','order')+'?keyword=XSBJ000005&view=header'),'sales-quote-form-list',expected));
  assert(!matchesA112ListResponse(response(base.replace('127.0.0.1','example.com')+'?keyword=XSBJ000005&view=header'),'sales-quote-form-list',expected));
  assert(matchesA112ListResponse(response(base+'?keyword=XSBJ000005&view=header','GET',500),'sales-quote-form-list',expected));
});
await check('each POST is bound to its durable exact create/audit intent, body and returned UUID; arbitrary routes rejected',()=>{
  const body={billNo:null,remark:runId,lines:[{qty:8}]};
  const state={intents:[{action:'CREATE',kind:'order',state:'INTENT',body}],documents:[],unknown:false,commitAttempted:false,cleaned:false};
  const request={pathname:'/api/sales-orders/draft',method:'POST',body,intentIndex:0,state};assertA112MutationIntent(request);
  for(const change of [r=>{r.pathname='/api/system/login';},r=>{r.method='DELETE';},r=>{r.body.lines[0].qty=9;},r=>{r.state.unknown=true;},r=>{r.state.intents[0].state='COMPLETE';}]) {
    const bad=structuredClone(request);bad.body=structuredClone(body);bad.state.intents[0].body=structuredClone(body);change(bad);assert.throws(()=>assertA112MutationIntent(bad));
  }
  const auditState={...state,intents:[{action:'AUDIT',documentId:ids.order,state:'INTENT'}],documents:[{kind:'order',id:ids.order,billNo:'XSDD000011',audited:false}]};
  const audit={pathname:'/api/sales-orders/XSDD000011/audit',method:'POST',body:undefined,intentIndex:0,state:auditState};assertA112MutationIntent(audit);
  assert.throws(()=>assertA112MutationIntent({...audit,pathname:'/api/sales-orders/XSDD000012/audit'}));
});
await check('observation timeout retains original promise until its actual terminal', async () => {
  const tracker=createA112OperationTracker(); let resolve;
  await assert.rejects(tracker.bounded(new Promise(done=>{resolve=done;}),5));
  assert.equal(tracker.state().pending,1); resolve('late'); await tracker.drain(); assert.equal(tracker.state().pending,0);
});
await check('request owns pre-response and full body even after requestfailed; unknown write stays latched', async () => {
  const operations=createA112OperationTracker();let unknown=0,finish;
  const lifecycle=createA112RequestLifecycle({operations,onUnknownWrite:()=>{unknown+=1;}}), request={};
  lifecycle.start(request,{method:'POST',pathname:'/api/delivery-notices/draft',settled:false});
  assert.equal(operations.state().pending,1);
  lifecycle.response(request,201,()=>new Promise(done=>{finish=done;}));
  lifecycle.failed(request);assert(unknown>0);assert(operations.state().pending>0);
  finish(null);await operations.drain();assert.equal(operations.state().pending,0);assert(unknown>0);
});

const graph=()=>Object.fromEntries(['sales_quote','sales_quote_line','sales_order','sales_order_line','delivery_notice','delivery_notice_line','inv_stock_txn','doc_edit_lock'].map(table=>[table,[]]));
function sample() {
  const at='2026-10-07T00:00:00+00:00';
  const balance={id:'88888888-8888-4888-8888-888888888888',product_id:ids.quote,warehouse_id:ids.order,account_set_id:ids.notice,
    qty_on_hand:100,qty_available:90,qty_reserved:10,version:7,updated_at:at,created_at:at,unit_cost:86,amount:8600};
  const numbers=['salesQuote','salesOrder','deliveryNotice'].map((type,index)=>({id:[ids.quote,ids.order,ids.notice][index],document_type:type,last_number:10,version:10,updated_at:at}));
  const login={id:ids.fact,actor_type:'USER',operated_by:actor.userId,actor_username:actor.username,module_code:'SYSTEM',action_code:'LOGIN',target_type:'sys_user',target_id:actor.userId,target_no:'',success:true,operated_at:at};
  const baseline={at,balance,numbers,context:{database:'jdy_erp',metadata:'a'.repeat(64)},protected:{sales_order:{count:1,sha256:'b'.repeat(64)}},actorLogs:[login]};
  const doc={kind:'order',id:ids.order,billNo:'XSDD000011',audited:true,body:{lines:[{qty:8}]},header:{id:ids.order,bill_no:'XSDD000011',remark:'exact',status:'AUDITED',version:1},lines:[{id:ids.line,qty:8}]};
  const current={at,...structuredClone(baseline),graph:graph()};current.graph.sales_order=[structuredClone(doc.header)];current.graph.sales_order_line=structuredClone(doc.lines);
  current.numbers[1].last_number+=1;current.numbers[1].version+=1;current.numbers[1].updated_at='2026-10-07T00:00:01+00:00';
  current.actorLogs.push({id:ids.quote,actor_type:'USER',operated_by:actor.userId,actor_username:actor.username,action_code:'AUDIT',target_type:'sales_order',target_id:doc.id,target_no:doc.billNo,success:true,operated_at:'2026-10-07T00:00:01+00:00'});
  return { options:{clientsClosed:true,operationsPending:0,fence:{state:'CLOSED',activeCount:0}},baseline,documents:[doc],intents:[{state:'COMPLETE'}],unknown:false,actor,current };
}
await check('complete known graph, baseline login, audit log and monotonic numbering are accepted',()=>assert.equal(validateA112CleanupSnapshot(sample()).ownedRows,2));
for (const [name,change] of [
  ['browser remains open',s=>{s.options.clientsClosed=false;}],
  ['original operation still pending',s=>{s.options.operationsPending=1;}],
  ['server fence unmanaged',s=>{s.options.fence.state='UNMANAGED';}],
  ['server fence active',s=>{s.options.fence.activeCount=1;}],
  ['unknown creation/audit',s=>{s.unknown=true;}],
  ['unresolved mutation intent',s=>{s.intents[0].state='INTENT';}],
  ['full owned marker changed',s=>{s.current.graph.sales_order[0].remark='different';}],
  ['full owned UUID changed',s=>{s.current.graph.sales_order[0].id=ids.notice;}],
  ['owned line quantity changed',s=>{s.current.graph.sales_order_line[0].qty=9;}],
  ['original complete row digest changed',s=>{s.current.protected.sales_order.sha256='c'.repeat(64);}],
  ['schema metadata changed',s=>{s.current.context.metadata='d'.repeat(64);}],
  ['unexpected edit lock',s=>{s.current.graph.doc_edit_lock=[{bill_no:'XSDD000011'}];}],
  ['unknown reservation fact',s=>{s.current.graph.inv_stock_txn=[{id:ids.fact}];}],
  ['numbering reuse/rewind',s=>{s.current.numbers[1].last_number-=1;}],
  ['other numbering metadata changed',s=>{s.current.numbers[0].updated_at='2026-10-07T01:00:00Z';}],
  ['original login audit changed',s=>{s.current.actorLogs[0].success=false;}],
  ['extra login or unexpected write audit',s=>{s.current.actorLogs.push({...s.current.actorLogs[0],id:ids.notice});}],
  ['audit actor provenance changed',s=>{s.current.actorLogs[1].actor_username='other';}],
  ['audit target changed',s=>{s.current.actorLogs[1].target_id=ids.notice;}]
]) await check(`cleanup refuses ${name}`,()=>{const s=sample();change(s);assert.throws(()=>validateA112CleanupSnapshot(s));});

await check('SQL contains full-row digests, exact count/metadata/ref guards and post-terminal receipt, within guarded limit',()=>{
  const s=sample(),tables=Object.keys(s.current.graph),digests=Object.fromEntries(tables.map(table=>[table,{count:s.current.graph[table].length,sha256:'e'.repeat(64)}]));
  s.current.graphDigests=digests; s.current.protected=Object.fromEntries(tables.map(table=>[table,{count:0,sha256:'f'.repeat(64)}]));
  const sql=buildA112CleanupSql({tables,current:s.current,predicates:Object.fromEntries(tables.map(table=>[table,'FALSE'])),graphPredicates:Object.fromEntries(tables.map(table=>[table,'FALSE'])),reservation:0,actorId:actor.userId,needles:[ids.order]});
  assert(sql.includes('A112_EXTERNAL_REFERENCE_REFUSAL'));assert(sql.includes('A112_EXACT_ROW_CAS_REFUSAL'));assert(sql.includes('A112_AFTER_IMAGE_REFUSAL'));
  assert(sql.indexOf("COMMIT; SELECT jsonb_build_object('terminal'")>sql.indexOf('A112_GRAPH_RESIDUE_REFUSAL'));
  assert(!sql.includes('END IF;\\n'));assert(Buffer.byteLength(sql)<120*1024);
});
await check('malformed creation receipt is durably registered before rejection and blocks all cleanup',()=>{
  const s=sample(),tables=Array.from({length:105},(_,i)=>`table_${i}`);
  for(const table of ['sys_user','sys_user_role','sys_user_account_set','sys_session_account_scope','sys_operation_log','doc_edit_lock','inv_stock_balance','document_number_sequence',...Object.keys(s.current.graph)]) if(!tables.includes(table))tables[tables.indexOf(tables.find(t=>t.startsWith('table_')))]=table;
  const baseline={...s.baseline,actorLogs:[s.baseline.actorLogs[0]],graph:graph(),numbers:s.baseline.numbers,context:{tenantSchemas:[]},graphDigests:{}};
  const setup={balance:s.baseline.balance,numberingScope:ids.notice,customerId:ids.quote,products:{},warehouses:{}};
  const journal=[];const sql=q=>JSON.stringify(q.startsWith('SELECT jsonb_agg(tablename')?tables:q.startsWith("SELECT jsonb_build_object('balance'")?setup:baseline);
  const fixture=createA112OwnedFixture({sql,runId,actor,persist:(stage,state)=>journal.push({stage,state})});fixture.prepare();
  const index=fixture.createIntent('quote',{billNo:null,customerCode:'KH-001',billDate:'2026-06-26',department:'销售部',remark:runId,lines:[{qty:1}]});
  assert.throws(()=>fixture.created(index,{status:201,bodyFinished:true,data:{billNo:'XSBJ000011'}}));
  assert(journal.some(row=>row.stage==='create-receipt'&&row.state.documents[0].id===null));assert(fixture.evidence().unknown);
  assert.throws(()=>fixture.cleanup(s.options));
});
await check('lost COMMIT receipt keeps the original frozen graph, latches unknown and prohibits a second SQL attempt',()=>{
  const s=sample(),tables=Array.from({length:105},(_,i)=>`table_${i}`);
  for(const table of ['sys_user','sys_user_role','sys_user_account_set','sys_session_account_scope','sys_operation_log','doc_edit_lock','inv_stock_balance','document_number_sequence',...Object.keys(s.current.graph)]) if(!tables.includes(table))tables[tables.indexOf(tables.find(t=>t.startsWith('table_')))]=table;
  const zero={count:0,sha256:'0'.repeat(64)};
  const first={...s.baseline,context:{tenantSchemas:[]},graph:graph(),graphDigests:Object.fromEntries(Object.keys(graph()).map(table=>[table,zero])),
    protected:Object.fromEntries(tables.map(table=>[table,zero]))};
  const setup={balance:s.baseline.balance,numberingScope:ids.notice,customerId:ids.quote,products:{},warehouses:{}};
  const journal=[];let commits=0;
  const sql=query=>{
    if(query.startsWith("SET timezone TO 'UTC'")){commits+=1;throw new Error('simulated lost COMMIT transport receipt');}
    return JSON.stringify(query.startsWith('SELECT jsonb_agg(tablename')?tables:query.startsWith("SELECT jsonb_build_object('balance'")?setup:first);
  };
  const fixture=createA112OwnedFixture({sql,runId,actor,persist:(stage,state)=>journal.push({stage,state})});fixture.prepare();
  assert.throws(()=>fixture.cleanup(s.options));assert.equal(commits,1);assert(fixture.evidence().commitAttempted&&fixture.evidence().unknown);
  assert(journal.some(row=>row.stage==='cleanup-frozen'&&row.state.cleanupBefore?.graph));
  assert.throws(()=>fixture.cleanup(s.options));assert.equal(commits,1);
});
await check('actual entry keeps strict HTTP/owned-row assertions, UI checks, waits and precise static import approval',async()=>{
  const source=await readFile(path.join(root,'scripts/a112-table-core-scroll-regression.mjs'),'utf8');
  assert.equal(classifyRunScopedAdminUsage([{script:'scripts/a112-table-core-scroll-regression.mjs',source}]).violations.length,0);
  assert(staticRegressionLocalDependencies('scripts/a112-table-core-scroll-regression.mjs',source).includes('scripts/helpers/a112-owned-fixture.mjs'));
  assert(source.includes('response.status() === 200 && Array.isArray(data.rows)'));assert(source.includes('evidence.total === 1 && evidence.rows.length === 1'));
  for(const token of ['tabIsolation','sparseBodyFillsAvailable','requiredOverflowRows','afterResize.billNo >= beforeResize.billNo + 24','Math.abs(afterResize.customer - beforeResize.customer) <= 6','newLine.product === ""','metric.cellHeight < 32','metric.controlHeight !== 28','stockReservedVisible']) assert(source.includes(token),token);
  assert.equal((source.match(/waitForTimeout\(150\)/g)??[]).length,2);assert.equal((source.match(/waitForTimeout\(180\)/g)??[]).length,1);
});
await check('cached validated suite identity survives consumed environment semantics and rejects restored standalone marker',async()=>{
  assert.equal(regressionAdminIdentity().mode,'standalone-default');
  const previous=process.env.JDY_REGRESSION_RUN_ID;
  try{process.env.JDY_REGRESSION_RUN_ID='f'.repeat(32);assert.equal(regressionAdminIdentity().mode,'standalone-default');}
  finally{if(previous===undefined)delete process.env.JDY_REGRESSION_RUN_ID;else process.env.JDY_REGRESSION_RUN_ID=previous;}
  const main=await readFile(path.join(root,'scripts/a112-table-core-scroll-regression.mjs'),'utf8');
  assert(main.includes('runnerIdentity: regressionAdminIdentity()'));
  assert(main.includes('runnerIdentity: result.runnerIdentity'));
  assert(main.includes("assert(result.runnerIdentity.mode === 'run-scoped'"));
  assert(!main.includes('process.env.JDY_REGRESSION_RUN_ID'));
});

const mainFinallySource = await readFile(path.join(root,'scripts/a112-table-core-scroll-regression.mjs'),'utf8');
const mainFinallyMatches = [...mainFinallySource.matchAll(/^\} finally \{[\s\S]*?^\}$/gm)];
assert.equal(mainFinallyMatches.length,1,'A112 actual main finally must be unique');
const mainFinally = `try {} finally {${mainFinallyMatches[0][0].slice('} finally {'.length)}`;
async function executeActualFinally(mode='normal') {
  const events=[], files=[], output=[], privateRows=[], secret='A112_PRIVATE_ACTOR_ERROR_SENTINEL';
  const operations=createA112OperationTracker();let stateCalls=0,cleanupCalls=0,connectionCalls=0;
  const context=vm.createContext({
    operations: mode==='late-pending' ? {...operations,state:()=> (++stateCalls===4 ? {pending:1,rejected:0} : operations.state())} : operations,
    actor:{async closeAndDrainRequestFence(){events.push('fence');return mode==='missing-fence'?null:{state:mode==='unmanaged'?'UNMANAGED':mode==='open-fence'?'OPEN':'CLOSED',activeCount:mode==='active-fence'?1:0};},
      async cleanup(options){cleanupCalls++;events.push('actor');assert.deepEqual(JSON.parse(JSON.stringify(options)),{allowForcedRedisRelease:true});
        if(mode==='actor-error'||mode==='unsafe-actor-error'){
          const error=new Error(secret);const facts={cleaned:false,runtimeAccessCleaned:true,closed:false,principalDeleted:true,retainedDisabled:false,forcedRedisSessionCount:1,operationLogSchemaCount:1,errorCount:1,password:secret};
          if(mode==='unsafe-actor-error'){facts.forcedRedisSessionCount=4097;facts.errorCount=-1;Object.defineProperty(facts,'closed',{get(){throw Error(secret);}});facts.diagnostics=[{code:secret}];}
          error.cleanup=facts;throw error;
        }
        return {closed:mode!=='actor-not-closed',principalDeleted:true,forcedRedisSessionCount:1};}},
    fixture:{cleanup(){events.push('business');if(mode==='business-error')throw Error('model business refusal');return {ok:mode!=='business-not-ok'};},
      verifyAfterActorCleanup(){events.push('verify105');if(mode==='original-drift')throw Error('model original row drift');return {ok:true,protectedTables:105};},evidence:()=>({unknown:false,cleaned:true})},
    browser:{async close(){events.push('browser');},isConnected(){connectionCalls++;return mode==='client-open'&&connectionCalls>=2;}},
    clientsClosed:false,requestLifecycle:{evidence:()=>[]},unknownWrite:mode==='unknown-write',result:{},failure:mode==='ui-error'?new Error('model original UI failure'):undefined,
    assert:(condition,message)=>assert(condition,message),persist:(stage,value)=>privateRows.push({stage,value}),
    quoteFixture:{id:ids.quote,billNo:'XSBJ000011'},orderNo:'XSDD000011',noticeNo:'FHTZD000011',seededOrderNos:['XSDD000011'],
    runId,screenshots:[],runResultPath:'run.json',resultPath:'success-latest.json',writeFile:async(name,data)=>files.push({name,value:JSON.parse(data)}),console:{log:line=>output.push(JSON.parse(line))}
  });
  await new vm.Script(`(async()=>{${mainFinally}\n})()`).runInContext(context,{timeout:1000});
  return {events,files,output,privateRows,result:context.result,cleanupCalls,secret};
}
await check('actual main finally closes business before one managed-fence actor release and verifies original105',async()=>{
  const h=await executeActualFinally();assert.deepEqual(h.events,['browser','fence','business','actor','verify105']);assert.equal(h.cleanupCalls,1);
  assert(h.result.ok);assert.equal(h.result.actorCleanup.closed,true);assert.deepEqual(h.result.finalOperationState,{pending:0,rejected:0});assert.deepEqual(h.files.map(f=>f.name),['run.json','success-latest.json']);
});
for(const mode of ['missing-fence','unmanaged','open-fence','active-fence','client-open','late-pending','unknown-write','business-error','business-not-ok'])await check(`actual main finally refuses actor session release for ${mode}`,async()=>{
  const h=await executeActualFinally(mode);assert.equal(h.cleanupCalls,0);assert(!h.result.ok);assert(!h.events.includes('verify105'));assert.deepEqual(h.files.map(f=>f.name),['run.json']);
});
await check('actual main finally retains actor error facts and final rejected operation without publishing success',async()=>{
  const h=await executeActualFinally('actor-error');assert.equal(h.cleanupCalls,1);assert(!h.result.ok);assert(!h.events.includes('verify105'));assert.equal(h.result.actorCleanupFailure.closed,false);assert.equal(h.result.actorCleanupFailure.principalDeleted,true);assert.equal(h.result.actorCleanupFailure.forcedRedisSessionCount,1);assert.equal(h.result.finalOperationState.rejected,1);
  assert(!JSON.stringify({files:h.files,output:h.output}).includes(h.secret));assert(JSON.stringify(h.privateRows).includes(h.secret));assert.deepEqual(h.files.map(f=>f.name),['run.json']);
});
await check('actual main finally rejects unsafe actor diagnostic fields and never invokes their getters',async()=>{
  const h=await executeActualFinally('unsafe-actor-error');assert.equal(h.cleanupCalls,1);assert(!h.result.ok);assert(!Object.hasOwn(h.result.actorCleanupFailure,'closed'));assert(!Object.hasOwn(h.result.actorCleanupFailure,'forcedRedisSessionCount'));assert(!Object.hasOwn(h.result.actorCleanupFailure,'errorCount'));
  assert(!JSON.stringify({files:h.files,output:h.output}).includes(h.secret));assert(!h.events.includes('verify105'));
});
for(const mode of ['actor-not-closed','original-drift','ui-error'])await check(`actual main finally preserves failure for ${mode}`,async()=>{
  const h=await executeActualFinally(mode);assert.equal(h.cleanupCalls,1);assert(!h.result.ok);assert.deepEqual(h.files.map(f=>f.name),['run.json']);if(mode==='actor-not-closed')assert(!h.events.includes('verify105'));
});
const lockRow = { document_type:'salesOrder', bill_no:'XSDD000011', holder_user_id:actor.userId,
  holder_username:actor.username, holder_display_name:'隔离回归系统管理员 a112',
  acquired_at:'2026-10-07T00:00:01.123456+00:00', expires_at:'2026-10-07T00:30:01.123456+00:00' };
function lockReceiptSample() {
  return { intent:{state:'REQUESTED',type:'salesOrder',billNo:'XSDD000011'}, actor, baselineAt:'2026-10-07T00:00:00Z',
    displayName:lockRow.holder_display_name,row:structuredClone(lockRow),
    receipt:{status:200,bodyFinished:true,sessionVerified:true,data:{mode:'editable',locked:false,readOnly:false,
      overridden:false,canOverride:false,holderUsername:actor.username,holderName:lockRow.holder_display_name,expiresAt:'2026-10-07T00:30:01.123+00:00'}} };
}
await check('lock timestamps preserve exact microseconds across Java and PG offsets',()=>{
  assert.equal(a112Instant('2026-10-07T08:00:01.123456+08:00'),a112Instant(lockRow.acquired_at));
  assert.notEqual(a112Instant('2026-10-07T00:00:01.123457Z'),a112Instant(lockRow.acquired_at));
  assert.throws(()=>a112Instant('2026-10-07 00:00:01'));
});
await check('only the exact planned POST acquire with no body query or override is admitted',()=>{
  const request={url:'http://127.0.0.1:5173/api/document-locks/salesOrder/XSDD000011/acquire',method:'POST',body:null,
    intent:{state:'INTENT',type:'salesOrder',billNo:'XSDD000011'}};
  assertA112LockRequest(request);
  for(const change of [s=>{s.url=s.url.replace('127.0.0.1','example.com');},s=>{s.method='DELETE';},s=>{s.body='{}';},
    s=>{s.url+='?force=true';},s=>{s.url+='#override';},s=>{s.url=s.url.replace('acquire','override');},
    s=>{s.url=s.url.replace('000011','000012');},s=>{s.intent.state='REQUESTED';}]) {
    const bad=structuredClone(request);change(bad);assert.throws(()=>assertA112LockRequest(bad));
  }
});
await check('acknowledged lock receipt binds HTTP semantics, original session and all seven real PG fields',()=>validateA112LockReceipt(lockReceiptSample()));
for(const [name,change] of [
  ['HTTP error',s=>{s.receipt.status=500;}],['unfinished body',s=>{s.receipt.bodyFinished=false;}],
  ['different cookie session',s=>{s.receipt.sessionVerified=false;}],['HTTP200 readonly',s=>{s.receipt.data.mode='readonly';}],
  ['HTTP200 locked',s=>{s.receipt.data.locked=true;}],['overridden',s=>{s.receipt.data.overridden=true;}],
  ['wrong username',s=>{s.receipt.data.holderUsername='other';}],['wrong display name',s=>{s.receipt.data.holderName='other';}],
  ['wrong holder UUID',s=>{s.row.holder_user_id=ids.quote;}],['wrong composite key',s=>{s.row.bill_no='XSDD000012';}],
  ['missing real column',s=>{delete s.row.acquired_at;}],['invented lock UUID',s=>{s.row.id=ids.quote;}],
  ['one millisecond HTTP expiry mismatch',s=>{s.receipt.data.expiresAt='2026-10-07T00:30:01.124Z';}],
  ['unknown HTTP microsecond serialization',s=>{s.receipt.data.expiresAt='2026-10-07T00:30:01.123456Z';}],
  ['one microsecond PG timeout change despite identical HTTP milliseconds',s=>{s.row.expires_at='2026-10-07T00:30:01.123457Z';}],
  ['acquired before baseline',s=>{s.baselineAt='2026-10-07T00:00:01.123457Z';}]
]) await check(`lock receipt refuses ${name}`,()=>{const s=lockReceiptSample();change(s);assert.throws(()=>validateA112LockReceipt(s));});
await check('lock response body remains an original pending operation and failed proof latches unknown',async()=>{
  const operations=createA112OperationTracker();let resolveBody,unknown=0;
  const lifecycle=createA112RequestLifecycle({operations,onUnknownWrite:()=>{unknown+=1;}}),request={};
  lifecycle.start(request,{method:'POST',pathname:'/api/document-locks/salesOrder/XSDD000011/acquire',settled:false});
  lifecycle.response(request,200,async()=>null,async()=>{await new Promise(resolve=>{resolveBody=resolve;});throw Error('lost ownership body');});
  await Promise.resolve();assert(operations.state().pending>0);resolveBody();await operations.drain();
  assert.equal(unknown,1);assert(lifecycle.evidence()[0].failed);
});
function lockClosureSample() {
  const expired={...lockRow,bill_no:'XSDD000002',holder_user_id:ids.quote,holder_username:'original',
    acquired_at:'2026-10-06T23:00:00Z',expires_at:'2026-10-07T00:00:00.000001Z'};
  const live={...expired,bill_no:'XSDD000003',expires_at:'2026-10-07T00:50:00Z'};
  const protectedOther={sales_order:{count:1,sha256:'a'.repeat(64)}};
  return {baseline:{originalLocks:[expired,live],protected:{...protectedOther,doc_edit_lock:{count:2,sha256:'b'.repeat(64)}}},
    current:{originalLocks:[structuredClone(live)],graph:{doc_edit_lock:[structuredClone(lockRow)]},
      protected:{...structuredClone(protectedOther),doc_edit_lock:{count:1,sha256:'c'.repeat(64)}}},
    locks:[{state:'ACQUIRED',row:structuredClone(lockRow)}]};
}
await check('exact owned full-row lock allows only the originally frozen expired missing row to be restored',()=>{
  const s=lockClosureSample();assert.deepEqual(validateA112LockClosure(s),[s.baseline.originalLocks[0]]);
});
for(const [name,change] of [
  ['unresolved lock intent',s=>{s.locks[0].state='REQUESTED';}],['extra own lock',s=>{s.current.graph.doc_edit_lock.push({...lockRow,bill_no:'XSDD000012'});}],
  ['same key new acquisition microsecond',s=>{s.current.graph.doc_edit_lock[0].acquired_at='2026-10-07T00:00:01.123457Z';}],
  ['missing own lock',s=>{s.current.graph.doc_edit_lock=[];}],['original replacement',s=>{s.current.originalLocks[0].holder_username='other';}],
  ['original added lock',s=>{s.current.originalLocks.push({...s.current.originalLocks[0],bill_no:'XSDD000004'});}],
  ['nonexpired original deleted',s=>{s.current.originalLocks=[];}],
  ['original expired one microsecond after first acquisition',s=>{s.baseline.originalLocks[0].expires_at='2026-10-07T00:00:01.123457Z';}],
  ['missing original without known acquire',s=>{s.locks=[];s.current.graph.doc_edit_lock=[];}],
  ['other original protected digest changed',s=>{s.current.protected.sales_order.sha256='d'.repeat(64);}]
]) await check(`lock closure refuses ${name}`,()=>{const s=lockClosureSample();change(s);assert.throws(()=>validateA112LockClosure(s));});
function ownedLockControllerSample() {
  const s=sample(),tables=Array.from({length:105},(_,i)=>`table_${i}`);
  for(const table of ['sys_user','sys_user_role','sys_user_account_set','sys_session_account_scope','sys_operation_log','doc_edit_lock','inv_stock_balance','document_number_sequence',...Object.keys(s.current.graph)]) if(!tables.includes(table)) tables[tables.indexOf(tables.find(t=>t.startsWith('table_')))]=table;
  const setup={balance:s.baseline.balance,numberingScope:ids.notice,customerId:ids.quote,
    products:{'CP-001':ids.quote},warehouses:{'CK-001':ids.order},actorDisplayName:lockRow.holder_display_name};
  let audited=false,owned=[];
  const body={billNo:null,customerCode:'KH-001',billDate:'2026-06-26',department:'销售部',remark:runId,
    lines:[{productCode:'CP-001',warehouseCode:'CK-001',qty:8,unitPrice:86,taxRate:13,lineRemark:'exact'}]};
  const header=()=>({id:ids.order,bill_no:lockRow.bill_no,created_by:actor.userId,remark:runId,customer_id:ids.quote,
    bill_date:body.billDate,status:audited?'AUDITED':'DRAFT',version:audited?1:0,...(audited?{close_status:'OPEN',frozen_status:'NORMAL'}:{})});
  const lines=[{id:ids.line,line_no:1,product_id:ids.quote,warehouse_id:ids.order,qty:8,unit_price:86,tax_rate:13,
    line_remark:'exact',plan_delivery_date:null,shipped_qty:0,line_close_status:'OPEN',line_frozen_status:'NORMAL'}];
  const first={...s.baseline,context:{tenantSchemas:[]},actorLogs:[s.baseline.actorLogs[0]],graph:graph(),originalLocks:[]};
  const journal=[];
  const sql=query=>{
    if(query.startsWith('SELECT jsonb_agg(tablename'))return JSON.stringify(tables);
    if(query.startsWith("SELECT jsonb_build_object('balance'"))return JSON.stringify(setup);
    if(query.startsWith('BEGIN ISOLATION'))return JSON.stringify(first);
    if(query.startsWith('SELECT to_jsonb(r)'))return JSON.stringify(header());
    if(query.includes('ORDER BY line_no'))return JSON.stringify(lines);
    if(query.startsWith('SELECT count(*) FROM public.doc_edit_lock'))return '0';
    if(query.includes('public.doc_edit_lock') || query.includes('public."doc_edit_lock"'))return JSON.stringify(owned);
    throw Error('unexpected fake transport query');
  };
  const fixture=createA112OwnedFixture({sql,runId,actor,persist:(stage,state)=>journal.push({stage,state})});fixture.prepare();
  const created=fixture.created(fixture.createIntent('order',body),{status:201,bodyFinished:true,data:{id:ids.order,billNo:lockRow.bill_no}});
  const audit=fixture.auditIntent(created);audited=true;fixture.audited(audit,{status:200,bodyFinished:true,data:{id:ids.order,billNo:lockRow.bill_no,status:'AUDITED'}});
  return {fixture,journal,setOwned:rows=>{owned=structuredClone(rows);}};
}
await check('actual controller rejects preexisting actor lock, binds a single planned CREATE/AUDIT document and refuses duplicate request',()=>{
  const {fixture,journal,setOwned}=ownedLockControllerSample();
  setOwned([{...lockRow,bill_no:'XSDD000012'}]);assert.throws(()=>fixture.planUiLock('order',lockRow.bill_no));
  assert.equal(fixture.state().locks.length,0);setOwned([]);
  fixture.planUiLock('order',lockRow.bill_no);assert.throws(()=>fixture.planUiLock('order',lockRow.bill_no));
  const request={url:`http://127.0.0.1:5173/api/document-locks/salesOrder/${lockRow.bill_no}/acquire`,method:'POST',body:null};
  const index=fixture.beginUiLockRequest(request);assert.throws(()=>fixture.beginUiLockRequest(request));
  setOwned([lockRow]);fixture.uiLockAcquired(index,lockReceiptSample().receipt);fixture.assertUiLockAcquired('order');
  assert.equal(fixture.evidence().acquiredLocks,1);assert.equal(fixture.evidence().unresolvedLocks,0);
  assert(journal.some(value=>value.stage==='lock-receipt'&&value.state.locks[0].receipt.bodyFinished));
  fixture.markUnknown();assert.throws(()=>fixture.assertUiLockAcquired('order'));assert.throws(()=>fixture.beginUiLockRequest(request));
});
await check('actual controller durably retains a bad session receipt and never clears unknown or accepts a later good body',()=>{
  const {fixture,journal,setOwned}=ownedLockControllerSample();fixture.planUiLock('order',lockRow.bill_no);
  const index=fixture.beginUiLockRequest({url:`http://127.0.0.1:5173/api/document-locks/salesOrder/${lockRow.bill_no}/acquire`,method:'POST',body:null});
  setOwned([lockRow]);const bad=lockReceiptSample().receipt;bad.sessionVerified=false;
  assert.throws(()=>fixture.uiLockAcquired(index,bad));assert(fixture.evidence().unknown);
  assert(journal.some(value=>value.stage==='lock-receipt'&&value.state.locks[0].receipt.sessionVerified===false));
  assert.throws(()=>fixture.uiLockAcquired(index,lockReceiptSample().receipt));assert(fixture.evidence().unknown);
  assert.throws(()=>fixture.cleanup(sample().options));
});
await check('actual observer treats every document lock read as an unplanned mutation-capable request',async()=>{
  const main=await readFile(path.join(root,'scripts/a112-table-core-scroll-regression.mjs'),'utf8');
  assert(main.includes("if (url.pathname.startsWith('/api/document-locks/') || !['GET','HEAD'].includes(request.method()))"));
  assert.throws(()=>assertA112LockRequest({url:'http://127.0.0.1:5173/api/document-locks/salesOrder/XSDD000011',method:'GET',body:null,intent:{state:'INTENT',type:'salesOrder',billNo:'XSDD000011'}}));
});
const source=await readFile(path.join(root,'scripts/helpers/a112-owned-fixture.mjs'));
const result={ok:true,kind:'Actual A112 helper offline lifecycle and response contract',checks,helperSha256:createHash('sha256').update(source).digest('hex'),generatedAt:new Date().toISOString()};
await mkdir(path.join(root,'verification/a220-r12'),{recursive:true});
await writeFile(path.join(root,'verification/a220-r12/a112-owned-fixture-contract.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({ok:true,checks:checks.length,helperSha256:result.helperSha256}));

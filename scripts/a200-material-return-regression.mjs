import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, request } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
const api=process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const ui=process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container=process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database=process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const user=process.env.JDY_DATABASE_USER || 'jdy';
const code='A200-'+randomBytes(6).toString('hex');
const ids=Object.fromEntries(['product','warehouse','bom','plan','task','snapshot','balance'].map(k=>[k,randomUUID()]));
const root=path.resolve(import.meta.dirname,'..');
const artifactDir=path.join(root,'verification/a200',code);
const runResultPath=path.join(artifactDir,'result.json');
const recoveryPath=path.join(artifactDir,'fixture-recovery.json');
const result={ok:false,run:code,startedAt:new Date().toISOString(),assertions:[],cleanup:false,runResultPath:path.relative(root,runResultPath)};
const secrets=new Set();
const documents={};
let admin,limited,browser,client,lowClient,issueClient,returnClient,page,seedAttempted=false;
function check(value,label){assert(value,label);result.assertions.push(label)}
function literal(value){return "'"+String(value).replaceAll("'","''")+"'"}
function sanitized(error){
 for(const fixture of [admin,limited])for(const value of fixture?.sensitiveArtifactValues()??[])if(value)secrets.add(value);
 let message=String(error?.message||error);
 for(const value of [...secrets].sort((a,b)=>b.length-a.length))message=message.replaceAll(value,'[redacted]');
 return message;
}
function sql(statement){
 assert(Buffer.byteLength(statement,'utf8')<120*1024,'A200 controlled SQL exceeds the safe argv size');
 return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',user,'-d',database,'-c',statement],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
}
async function privateArtifact(file,value){
 const source=JSON.stringify(value,null,2)+'\n';
 await writeFile(file,source,{flag:'wx',mode:0o600});
 return {path:path.relative(root,file),sha256:createHash('sha256').update(source).digest('hex')};
}
function seed(){
 seedAttempted=true;
 sql(`BEGIN;
 INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES('${ids.warehouse}','${code}-W','A200 原领料仓','AUDITED');
 INSERT INTO public.md_product(id,code,name,unit,unit_id,product_category_id,audit_status)
 SELECT '${ids.product}','${code}-M','A200 退料材料',u.code,u.id,c.id,'AUDITED' FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
 INSERT INTO public.prod_bom(id,code,product_id,audit_status,enabled,is_current) VALUES('${ids.bom}','${code}-B','${ids.product}','AUDITED',FALSE,FALSE);
 INSERT INTO public.production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status,department_code) VALUES('${ids.plan}','${code}-P','${ids.bom}','${ids.product}','${ids.warehouse}',5,'AUDITED','CY');
 INSERT INTO public.production_task(id,bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id,department_code) VALUES('${ids.task}','${code}-T','${ids.bom}','${ids.product}','${ids.warehouse}',5,'AUDITED','${ids.plan}','CY');
 INSERT INTO public.production_task_material_snapshot(id,task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id) VALUES('${ids.snapshot}','${ids.task}',1,'${ids.product}',2,10,0,'${ids.warehouse}');
 INSERT INTO public.inv_stock_balance(id,account_set_id,product_id,warehouse_id,qty_on_hand,qty_available) SELECT '${ids.balance}',id,'${ids.product}','${ids.warehouse}',50,50 FROM public.sys_account_set WHERE code='BLD-TEST' AND schema_name='public';
 COMMIT;`);
}
function state(){return JSON.parse(sql(`SELECT json_build_object('stock',(SELECT qty_on_hand FROM public.inv_stock_balance WHERE product_id='${ids.product}'),'issued',(SELECT issued_qty FROM public.production_task_material_snapshot WHERE task_id='${ids.task}'),'sets',(SELECT issued_qty FROM public.production_task WHERE id='${ids.task}'),'returns',(SELECT count(*) FROM public.inv_stock_txn WHERE product_id='${ids.product}' AND source_bill_type LIKE 'PRODUCTION_MATERIAL_RETURN%'))`))}
async function closeFixture(fixture){
 if(fixture)assert((await fixture.cleanup({allowForcedRedisRelease:true})).closed);
}
const businessTables={products:'md_product',warehouses:'md_warehouse',boms:'prod_bom',plans:'production_plan',tasks:'production_task',snapshots:'production_task_material_snapshot',balances:'inv_stock_balance',issues:'production_material_issue',issueLines:'production_material_issue_line',returns:'production_material_return',returnLines:'production_material_return_line',transactions:'inv_stock_txn'};
function businessSnapshotSql(){
 const observedFilter=document=>document?` OR id=${literal(document.id)}::uuid OR bill_no=${literal(document.billNo)}`:'';
 const issueFilter=`task_id='${ids.task}'${observedFilter(documents.issue)}`;
 const issueIds=`SELECT id FROM public.production_material_issue WHERE ${issueFilter}`;
 const returnFilter=`source_issue_id IN(${issueIds})${observedFilter(documents.return)}`;
 const returnIds=`SELECT id FROM public.production_material_return WHERE ${returnFilter}`;
 const filters={products:`id='${ids.product}' OR code='${code}-M'`,warehouses:`id='${ids.warehouse}' OR code='${code}-W'`,boms:`id='${ids.bom}' OR code='${code}-B'`,plans:`id='${ids.plan}' OR bill_no='${code}-P'`,tasks:`id='${ids.task}' OR bill_no='${code}-T'`,snapshots:`id='${ids.snapshot}' OR task_id='${ids.task}'`,balances:`id='${ids.balance}' OR product_id='${ids.product}' OR warehouse_id='${ids.warehouse}'`,issues:issueFilter,issueLines:`issue_id IN(${issueIds}) OR product_id='${ids.product}' OR warehouse_id='${ids.warehouse}'`,returns:returnFilter,returnLines:`return_id IN(${returnIds}) OR product_id='${ids.product}' OR warehouse_id='${ids.warehouse}'`,transactions:`product_id='${ids.product}' OR warehouse_id='${ids.warehouse}'`};
 const fields=Object.entries(businessTables).map(([key,table])=>`${literal(key)},(SELECT COALESCE(jsonb_agg(owned_row ORDER BY id),'[]'::jsonb) FROM public.${table} owned_row WHERE ${filters[key]})`);
 fields.push(`'locks',(SELECT COALESCE(jsonb_agg(owned_row ORDER BY document_type,bill_no),'[]'::jsonb) FROM public.doc_edit_lock owned_row WHERE holder_user_id='${admin.userId}' OR (document_type='materialIssue' AND bill_no IN(SELECT bill_no FROM public.production_material_issue WHERE ${issueFilter})) OR (document_type='materialReturn' AND bill_no IN(SELECT bill_no FROM public.production_material_return WHERE ${returnFilter})))`);
 return `SELECT jsonb_build_object(${fields.join(',')})`;
}
function validateBusinessOwnership(snapshot){
 for(const [key,idKey,codeKey,suffix] of [['products','product','code','M'],['warehouses','warehouse','code','W'],['boms','bom','code','B'],['plans','plan','bill_no','P'],['tasks','task','bill_no','T']]){
  assert(snapshot[key].length<=1 && snapshot[key].every(row=>row.id===ids[idKey]&&row[codeKey]===`${code}-${suffix}`),`A200 ${key} UUID/code ownership drift`);
 }
 assert(snapshot.boms.every(row=>row.product_id===ids.product),'A200 BOM ownership drift');
 assert(snapshot.plans.every(row=>row.bom_id===ids.bom&&row.product_id===ids.product&&row.warehouse_id===ids.warehouse),'A200 plan ownership drift');
 assert(snapshot.tasks.every(row=>row.plan_id===ids.plan&&row.bom_id===ids.bom&&row.product_id===ids.product&&row.warehouse_id===ids.warehouse),'A200 task ownership drift');
 assert(snapshot.snapshots.length<=1&&snapshot.snapshots.every(row=>row.id===ids.snapshot&&row.task_id===ids.task&&row.product_id===ids.product&&row.issue_warehouse_id===ids.warehouse&&row.line_no===1),'A200 material snapshot ownership drift');
 assert(snapshot.balances.length<=1&&snapshot.balances.every(row=>row.id===ids.balance&&row.product_id===ids.product&&row.warehouse_id===ids.warehouse),'A200 stock balance ownership drift');
 assert(snapshot.issues.length<=1&&snapshot.issues.every(row=>row.task_id===ids.task&&!row.red_source_bill_id),'A200 issue ownership drift');
 assert(snapshot.returns.length<=1&&snapshot.returns.every(row=>snapshot.issues.some(issue=>issue.id===row.source_issue_id)),'A200 return ownership drift');
 for(const [key,ownerKey,foreignKey] of [['issueLines','issues','issue_id'],['returnLines','returns','return_id']]){
  assert(snapshot[key].length<=1&&snapshot[key].every(row=>row.product_id===ids.product&&row.warehouse_id===ids.warehouse&&row.line_no===1&&snapshot[ownerKey].some(owner=>owner.id===row[foreignKey])),`A200 ${key} ownership drift`);
 }
 assert(snapshot.returnLines.every(row=>snapshot.issueLines.some(line=>line.id===row.source_issue_line_id)),'A200 return source line ownership drift');
 for(const [key,type,action,observed] of [['issues','production_material_issue','SAVE_ISSUE_DRAFT',documents.issue],['returns','production_material_return','SAVE_MATERIAL_RETURN_DRAFT',documents.return]]){
  for(const row of snapshot[key]){
   if(observed)assert(row.id===observed.id&&row.bill_no===observed.billNo,`A200 ${key} response ownership drift`);
   assert(sql(`SELECT count(*) FROM public.sys_operation_log WHERE target_type=${literal(type)} AND target_id=${literal(row.id)}::uuid AND target_no=${literal(row.bill_no)} AND actor_username=${literal(admin.username)} AND action_code=${literal(action)} AND success`) !== '0',`A200 ${key} lacks the run owner's save provenance`);
  }
 }
 assert(snapshot.transactions.every(row=>row.product_id===ids.product&&row.warehouse_id===ids.warehouse&&[['issues','issueLines','PRODUCTION_MATERIAL_ISSUE'],['returns','returnLines','PRODUCTION_MATERIAL_RETURN']].some(([headers,lines,type])=>[type,`${type}_REVERSE`].includes(row.source_bill_type)&&snapshot[headers].some(header=>header.id===row.source_bill_id&&header.bill_no===row.source_bill_no)&&snapshot[lines].some(line=>line.id===row.source_bill_line_id))),'A200 stock transaction source ownership drift');
 assert(snapshot.locks.every(row=>row.holder_user_id===admin.userId&&row.holder_username===admin.username&&[['issues','materialIssue'],['returns','materialReturn']].some(([key,type])=>row.document_type===type&&snapshot[key].some(header=>header.bill_no===row.bill_no))),'A200 document lock ownership drift');
}
async function cleanBusiness(){
 if(!seedAttempted)return;
 const snapshot=JSON.parse(sql(businessSnapshotSql()));
 result.cleanupSnapshot=await privateArtifact(path.join(artifactDir,'business-before-cleanup.json'),snapshot);
 validateBusinessOwnership(snapshot);
 const uuidList=rows=>rows.length?rows.map(row=>`${literal(row.id)}::uuid`).join(','):'NULL::uuid';
 const locks=Object.entries(businessTables).map(([key,table])=>`SELECT id FROM public.${table} WHERE id IN(${uuidList(snapshot[key])}) FOR UPDATE;`).join('\n');
 const lockPredicate=snapshot.locks.length?snapshot.locks.map(row=>`(document_type=${literal(row.document_type)} AND bill_no=${literal(row.bill_no)} AND holder_user_id='${admin.userId}' AND holder_username=${literal(admin.username)})`).join(' OR '):'FALSE';
 const deletes=['transactions','balances','returnLines','returns','issueLines','issues','snapshots','tasks','plans','boms','products','warehouses'].map(key=>`DELETE FROM public.${businessTables[key]} WHERE id IN(${uuidList(snapshot[key])});`).join('\n');
 const ownershipBlock=`BEGIN IF (${businessSnapshotSql()}) IS DISTINCT FROM ${literal(JSON.stringify(snapshot))}::jsonb THEN RAISE EXCEPTION 'A200 fixture changed before exact cleanup'; END IF; END;`;
 const delimiter=`$a200_${code.slice(5)}$`;
 assert(!ownershipBlock.includes(delimiter),'A200 ownership snapshot conflicts with SQL delimiter');
 sql(`BEGIN;
 ${locks}
 SELECT bill_no FROM public.doc_edit_lock WHERE ${lockPredicate} FOR UPDATE;
 DO ${delimiter}${ownershipBlock}${delimiter};
 DELETE FROM public.doc_edit_lock WHERE ${lockPredicate};
 ${deletes}
 COMMIT;`);
 const remaining=JSON.parse(sql(businessSnapshotSql()));
 check(remaining.products.length===0,'独占业务夹具已清理');
 check(Object.values(remaining).every(rows=>rows.length===0),'本轮全部主记录、单据分录、库存流水/余额与编辑锁零残留');
 result.businessRestored=true;
}
try{
 await mkdir(artifactDir,{recursive:true,mode:0o700});
 admin=createIsolatedAdminSessionFixture(api,{label:'a200_ui',allowForcedRedisRelease:true});
 result.fixtureRecovery=await privateArtifact(recoveryPath,{run:code,container,database,schema:'public',accountSetCode:'BLD-TEST',ids,codes:{product:code+'-M',warehouse:code+'-W',bom:code+'-B',plan:code+'-P',task:code+'-T'},owner:{userId:admin.userId,username:admin.username},createdAt:new Date().toISOString()});
 const adminCookie=await admin.login();secrets.add(adminCookie);
 client=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:adminCookie}});
 limited=createIsolatedRoleSessionFixture(api,{roleCode:'FINANCE',expectedRole:'财务员',label:'a200_denied',allowForcedRedisRelease:true});
 const lowCookie=await limited.login();secrets.add(lowCookie);
 lowClient=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:lowCookie}});
 const anonymous=await fetch(api+'/api/production/material-returns/missing',{signal:AbortSignal.timeout(20000)});await anonymous.text();
 check(anonymous.status===401,'匿名退料详情拒绝');
 for(const response of [await lowClient.post('/api/production/material-returns/draft',{data:{}}),await lowClient.post('/api/production/material-returns/missing/audit'),await lowClient.post('/api/production/material-returns/missing/reverse'),await lowClient.delete('/api/production/material-returns/missing'),await lowClient.get('/api/lists/material-return-form-list'),await lowClient.get('/api/lists/material-return-source-selector'),await lowClient.get('/api/documents/material-return/missing/export.csv')]) check(response.status()===403,`财务角色拒绝 ${new URL(response.url()).pathname}: ${response.status()}`);
 seed();
 if(process.argv.includes('--test-fault-after-seed'))throw new Error('A200 injected failure after fixture seed');
 const sourceResponse=await client.post('/api/production/material-issues/draft',{data:{sourceOrderNo:code+'-T',materialWarehouseCode:code+'-W',lines:[{lineNo:1,sourceLineNo:1,productCode:code+'-M',warehouseCode:code+'-W',qty:10}]}});
 assert(sourceResponse.ok(),await sourceResponse.text());
 const sourceDocument=await sourceResponse.json();const source=sourceDocument.billNo;
 documents.issue={id:sourceDocument.id,billNo:source};
 result.issueOwnership=await privateArtifact(path.join(artifactDir,'issue-ownership.json'),documents.issue);
 issueClient=await request.newContext({baseURL:`${api}/api/production/material-issues/${source}/`,extraHTTPHeaders:{Cookie:adminCookie}});
 const issued=await issueClient.post("audit");assert(issued.ok(),await issued.text());
 check(state().stock===40 && state().issued===10 && state().sets===5,'实际领料审核扣库10并回写任务');
 browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1700,height:1050}});
 await admin.logout(adminCookie);
 await admin.installInBrowser(context);
 await client.dispose();client=await request.newContext({baseURL:api,storageState:await context.storageState()});
 page=await context.newPage();page.setDefaultTimeout(15000);
 await page.goto(ui,{waitUntil:'networkidle'});await page.getByTestId('module-生产管理').click();
 await page.getByTestId('entry-material-return-form').click();
 await page.getByTestId('material-return-open-source-selector').click();
 await page.getByTestId('material-return-source-selector-search').fill(source);
 await page.getByTestId('material-return-source-selector-query').click();
 const row=page.getByTestId('material-return-source-selector-dialog').locator('tbody tr').filter({hasText:code+'-M'});
 await row.first().waitFor();await row.locator('input[type=checkbox]').check();
 await page.getByTestId('material-return-source-selector-ok').click();
 check(await page.getByTestId('material-return-line-product').isDisabled() && await page.getByTestId('material-return-line-warehouse').isDisabled(),'正式表单固定来源物料和原仓');
 await page.getByTestId('material-return-line-qty').fill('3');
 const savePending=page.waitForResponse(r=>r.url().endsWith('/api/production/material-returns/draft') && r.request().method()==='POST');
 await page.getByRole('button',{name:'保存',exact:true}).click();const saved=await savePending;assert(saved.ok(),await saved.text());const savedDocument=await saved.json();const bill=savedDocument.billNo;
 documents.return={id:savedDocument.id,billNo:bill};
 result.returnOwnership=await privateArtifact(path.join(artifactDir,'return-ownership.json'),documents.return);
 check(state().stock===40 && state().returns===0,'页面保存退料草稿不动账');
 const auditPending=page.waitForResponse(r=>r.url().endsWith(`/material-returns/${bill}/audit`));
 await page.getByRole('button',{name:'审核',exact:true}).click();const audited=await auditPending;assert(audited.ok(),await audited.text());
 check(state().stock===43 && state().issued===7 && state().sets===3.5 && state().returns===1,'页面审核退3：库存43、材料净已领7、任务3.5套、流水1');
 returnClient=await request.newContext({baseURL:`${api}/api/production/material-returns/${bill}/`,storageState:await context.storageState()});
 const duplicated=await returnClient.post("audit");check(duplicated.ok()&&state().returns===1,`HTTP重复审核不重复过账: ${duplicated.status()}`);
 const detail=await client.get(`/api/production/material-returns/${bill}`);const body=await detail.json();
 check(body.lines[0].sourceIssueLineId && body.lines[0].sourceOrderNo===source && Number(body.lines[0].remainingQty)===7,'详情保留来源UUID、单号及剩余7');
 const movement=await client.get(`/api/reports/inventory-movement-detail?dateFrom=${body.document.billDate}&dateTo=${body.document.billDate}&sourceBillNo=${bill}`);
 assert(movement.ok(),await movement.text());const movementRows=(await movement.json()).rows;
 check(movementRows.length===1 && movementRows[0].sourceTarget==='materialReturn' && Number(movementRows[0].sourceLineNo)===1 && movementRows[0].traceQuality==='EXACT','库存收发明细可精确定位退料单及分录');
 const csv=await client.get(`/api/documents/material-return/${bill}/export.csv`);check(csv.ok()&&(await csv.text()).includes(code+'-M'),'退料CSV输出包含实际材料');
 const pdf=await client.get(`/api/documents/material-return/${bill}/print.pdf`);check(pdf.ok()&&(await pdf.body()).subarray(0,4).toString()==='%PDF','退料PDF输出有效');
 await page.getByRole('cell',{name:'7',exact:true}).first().waitFor();
 check(await page.getByRole('cell',{name:'7',exact:true}).first().innerText()==='7','页面审核后可退数量刷新为7');
 await writeFile(path.join(artifactDir,'return-dom.txt'),sanitized(await page.locator('body').ariaSnapshot()));await page.screenshot({path:path.join(artifactDir,'return.png'),fullPage:true});
 await page.getByTestId('material-return-line-source-trace').click();
 await page.waitForFunction(expected=>document.querySelector('[data-testid="material-issue-line-product"]')?.value===expected,code+'-M');
 check(await page.getByTestId('material-issue-line-product').inputValue()===code+'-M','来源行追溯打开原生产领料单');
 await page.getByTestId('module-生产管理').click();
 await page.getByTestId('query-material-return-form').click();
 const panel=page.getByTestId('list-page-material-return-form-list');await panel.waitFor();
 const search=panel.getByPlaceholder('退料单号、领料单号、任务、物料、仓库');await search.fill(bill);await search.press('Enter');
 const listRow=panel.locator('tbody tr').filter({hasText:bill});await listRow.first().waitFor();check((await listRow.first().innerText()).includes('已审核'),'正式列表显示已审核退料');
 await panel.getByTestId(`open-document-${bill}`).click();await page.getByTestId('material-return-line-qty').waitFor();
 const reversePending=page.waitForResponse(r=>r.url().endsWith(`/material-returns/${bill}/reverse`));
 await page.getByRole('button',{name:'反审核',exact:true}).click();await page.getByTestId('risky-action-confirm').click();const reversed=await reversePending;assert(reversed.ok(),await reversed.text());
 check(state().stock===40 && state().issued===10 && state().sets===5 && state().returns===2,'页面反审核恢复库存、净已领及套数，保留正反流水');
 check(sql(`SELECT count(DISTINCT action_code) FROM public.sys_operation_log WHERE target_no='${bill}' AND target_type='production_material_return' AND actor_username='${admin.username}' AND success AND action_code IN('SAVE_MATERIAL_RETURN_DRAFT','AUDIT_MATERIAL_RETURN','REVERSE_MATERIAL_RETURN')`)==='3','保存、审核、反审核均记录真实操作员审计日志');

 await page.getByRole('cell',{name:'10',exact:true}).first().waitFor();
 result.ok=true;
}catch(error){result.failure=sanitized(error).slice(0,1800);process.exitCode=1;if(page){await page.screenshot({path:path.join(artifactDir,'failure.png'),fullPage:true}).catch(()=>{});await page.locator('body').ariaSnapshot().then(snapshot=>writeFile(path.join(artifactDir,'failure-dom.txt'),sanitized(snapshot))).catch(()=>{});}}
finally{
 const failures=[];
 for(const action of [async()=>{if(browser)await browser.close()},...[client,lowClient,issueClient,returnClient].filter(Boolean).map(context=>()=>context.dispose())]){
  try{await action()}catch(error){failures.push(sanitized(error).slice(0,1800))}
 }
 result.clientsClosed=failures.length===0;
 result.requestsDrained=false;
 try{
  if(process.argv.includes('--test-fault-before-drain'))throw new Error('A200 injected unconfirmed request drain');
  const drains=await Promise.allSettled([admin,limited].filter(Boolean).map(fixture=>fixture.closeAndDrainRequestFence()));
  const failed=drains.filter(item=>item.status==='rejected');
  if(failed.length)throw new Error(failed.map(item=>sanitized(item.reason)).join('; '));
  assert(drains.every(item=>item.status==='fulfilled'&&item.value.activeCount===0&&(item.value.state==='CLOSED'||(!seedAttempted&&item.value.state==='UNMANAGED'))),'Request fence response did not prove closure and zero active requests');
  result.requestsDrained=true;
 }catch(error){failures.push(sanitized(error).slice(0,1800))}
 for(const action of [async()=>{
  if(seedAttempted&&(!result.clientsClosed||!result.requestsDrained))throw new Error('A200 business cleanup requires closed clients and confirmed drained requests; recovery retained');
  await cleanBusiness();
 },async()=>closeFixture(limited),async()=>closeFixture(admin),()=>{
  for(const fixture of [admin,limited].filter(Boolean))assert(sql(`SELECT (SELECT count(*) FROM public.sys_operation_log WHERE actor_username=${literal(fixture.username)})+(SELECT count(*) FROM public.doc_edit_lock WHERE holder_user_id=${literal(fixture.userId)}::uuid)`) === '0','A200 fixture audit/lock residue');
 }]){try{await action()}catch(error){failures.push(sanitized(error).slice(0,1800))}}
 result.cleanup=failures.length===0;if(!result.cleanup){result.ok=false;result.cleanupFailures=failures;process.exitCode=1}
 result.seedAttempted=seedAttempted;result.recoveryRetained=Boolean(result.fixtureRecovery);result.recoveryRequired=!result.cleanup;result.completedAt=new Date().toISOString();
 await mkdir(artifactDir,{recursive:true,mode:0o700});
 const output=JSON.stringify(result,null,2)+'\n';
 await writeFile(runResultPath,output,{mode:0o600});
 await writeFile(path.join(root,'verification/a200-material-return-regression.json'),output);
 console.log(JSON.stringify(result));
}

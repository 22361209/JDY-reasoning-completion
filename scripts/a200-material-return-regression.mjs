import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, request } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';
const api=process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const ui=process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container=process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database=process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const user=process.env.JDY_DATABASE_USER || 'jdy';
const code='A200-'+randomBytes(6).toString('hex');
const ids=Object.fromEntries(['product','warehouse','bom','plan','task'].map(k=>[k,randomUUID()]));
const result={ok:false,assertions:[],cleanup:false};
let admin,limited,browser,client,lowClient,issueClient,returnClient,page,seedAttempted=false;
function check(value,label){assert(value,label);result.assertions.push(label)}
function sql(statement){return execFileSync('docker',['exec','-i',container,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',user,'-d',database],{input:statement,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim()}
function seed(){
 seedAttempted=true;
 sql(`BEGIN;
 INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES('${ids.warehouse}','${code}-W','A200 原领料仓','AUDITED');
 INSERT INTO public.md_product(id,code,name,unit,unit_id,product_category_id,audit_status)
 SELECT '${ids.product}','${code}-M','A200 退料材料',u.code,u.id,c.id,'AUDITED' FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
 INSERT INTO public.prod_bom(id,code,product_id,audit_status,enabled,is_current) VALUES('${ids.bom}','${code}-B','${ids.product}','AUDITED',FALSE,FALSE);
 INSERT INTO public.production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status,department_code) VALUES('${ids.plan}','${code}-P','${ids.bom}','${ids.product}','${ids.warehouse}',5,'AUDITED','CY');
 INSERT INTO public.production_task(id,bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id,department_code) VALUES('${ids.task}','${code}-T','${ids.bom}','${ids.product}','${ids.warehouse}',5,'AUDITED','${ids.plan}','CY');
 INSERT INTO public.production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id) VALUES('${ids.task}',1,'${ids.product}',2,10,0,'${ids.warehouse}');
 INSERT INTO public.inv_stock_balance(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available) SELECT id,'${ids.product}','${ids.warehouse}',50,50 FROM public.sys_account_set WHERE code='BLD-TEST';
 COMMIT;`);
}
function state(){return JSON.parse(sql(`SELECT json_build_object('stock',(SELECT qty_on_hand FROM public.inv_stock_balance WHERE product_id='${ids.product}'),'issued',(SELECT issued_qty FROM public.production_task_material_snapshot WHERE task_id='${ids.task}'),'sets',(SELECT issued_qty FROM public.production_task WHERE id='${ids.task}'),'returns',(SELECT count(*) FROM public.inv_stock_txn WHERE product_id='${ids.product}' AND source_bill_type LIKE 'PRODUCTION_MATERIAL_RETURN%'))`))}
async function closeFixture(fixture){
 if(fixture)assert((await fixture.cleanup({allowForcedRedisRelease:true})).closed);
}
function cleanBusiness(){if(!seedAttempted)return;
 sql(`BEGIN;
 DO $owned$ BEGIN IF EXISTS(SELECT 1 FROM public.production_task WHERE id='${ids.task}' AND bill_no<>'${code}-T') OR EXISTS(SELECT 1 FROM public.md_product WHERE id='${ids.product}' AND code<>'${code}-M') THEN RAISE EXCEPTION 'A200 ownership drift'; END IF; END $owned$;
 DELETE FROM public.doc_edit_lock WHERE holder_user_id='${admin.userId}' AND holder_username='${admin.username}' AND document_type IN('materialReturn','materialIssue');
 DELETE FROM public.inv_stock_txn WHERE product_id='${ids.product}' AND warehouse_id='${ids.warehouse}';
 DELETE FROM public.inv_stock_balance WHERE product_id='${ids.product}' AND warehouse_id='${ids.warehouse}';
 DELETE FROM public.production_material_return_line WHERE return_id IN(SELECT r.id FROM public.production_material_return r JOIN public.production_material_issue i ON i.id=r.source_issue_id WHERE i.task_id='${ids.task}');
 DELETE FROM public.production_material_return WHERE source_issue_id IN(SELECT id FROM public.production_material_issue WHERE task_id='${ids.task}');
 DELETE FROM public.production_material_issue_line WHERE issue_id IN(SELECT id FROM public.production_material_issue WHERE task_id='${ids.task}');
 DELETE FROM public.production_material_issue WHERE task_id='${ids.task}';
 DELETE FROM public.production_task_material_snapshot WHERE task_id='${ids.task}';
 DELETE FROM public.production_task WHERE id='${ids.task}';
 DELETE FROM public.production_plan WHERE id='${ids.plan}';
 DELETE FROM public.prod_bom WHERE id='${ids.bom}';
 DELETE FROM public.md_product WHERE id='${ids.product}';
 DELETE FROM public.md_warehouse WHERE id='${ids.warehouse}';COMMIT;`);
 check(sql(`SELECT count(*) FROM public.md_product WHERE id='${ids.product}'`) === '0','独占业务夹具已清理');
}
try{
 await mkdir('verification/a200',{recursive:true});
 admin=createIsolatedAdminSessionFixture(api,{label:'a200_ui',allowForcedRedisRelease:true});
 const adminCookie=await admin.login();
 client=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:adminCookie}});
 limited=createIsolatedRoleSessionFixture(api,{roleCode:'FINANCE',expectedRole:'财务员',label:'a200_denied',allowForcedRedisRelease:true});
 lowClient=await request.newContext({baseURL:api,extraHTTPHeaders:{Cookie:await limited.login()}});
 check((await fetch(api+'/api/production/material-returns/missing')).status===401,'匿名退料详情拒绝');
 for(const response of [await lowClient.post('/api/production/material-returns/draft',{data:{}}),await lowClient.post('/api/production/material-returns/missing/audit'),await lowClient.post('/api/production/material-returns/missing/reverse'),await lowClient.delete('/api/production/material-returns/missing'),await lowClient.get('/api/lists/material-return-form-list'),await lowClient.get('/api/lists/material-return-source-selector'),await lowClient.get('/api/documents/material-return/missing/export.csv')]) check(response.status()===403,`财务角色拒绝 ${new URL(response.url()).pathname}: ${response.status()}`);
 seed();
 if(process.argv.includes('--test-fault-after-seed'))throw new Error('A200 injected failure after fixture seed');
 const sourceResponse=await client.post('/api/production/material-issues/draft',{data:{sourceOrderNo:code+'-T',materialWarehouseCode:code+'-W',lines:[{lineNo:1,sourceLineNo:1,productCode:code+'-M',warehouseCode:code+'-W',qty:10}]}});
 assert(sourceResponse.ok(),await sourceResponse.text());
 const source=(await sourceResponse.json()).billNo;
 issueClient=await request.newContext({baseURL:`${api}/api/production/material-issues/${source}/`,extraHTTPHeaders:{Cookie:adminCookie}});
 const issued=await issueClient.post("audit");assert(issued.ok(),await issued.text());
 check(state().stock===40 && state().issued===10,'实际领料审核扣库10并回写任务');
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
 await page.getByRole('button',{name:'保存',exact:true}).click();const saved=await savePending;assert(saved.ok(),await saved.text());const bill=(await saved.json()).billNo;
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
 await writeFile('verification/a200/return-dom.txt',await page.locator('body').ariaSnapshot());await page.screenshot({path:'verification/a200/return.png',fullPage:true});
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
}catch(error){result.failure=String(error.message).slice(0,1000);process.exitCode=1;if(page){await page.screenshot({path:'verification/a200/failure.png',fullPage:true}).catch(()=>{});await writeFile('verification/a200/failure-dom.txt',await page.locator('body').ariaSnapshot()).catch(()=>{});}}
finally{
 const failures=[];
 for(const action of [async()=>{if(browser)await browser.close()},async()=>{if(client)await client.dispose();if(lowClient)await lowClient.dispose();if(issueClient)await issueClient.dispose();if(returnClient)await returnClient.dispose()},cleanBusiness,async()=>closeFixture(limited,'a200_denied'),async()=>closeFixture(admin,'a200_ui')]){try{await action()}catch(error){failures.push(String(error.message).slice(0,200))}}
 result.cleanup=failures.length===0;if(!result.cleanup){result.ok=false;result.cleanupFailures=failures;process.exitCode=1}
 await writeFile('verification/a200-material-return-regression.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}

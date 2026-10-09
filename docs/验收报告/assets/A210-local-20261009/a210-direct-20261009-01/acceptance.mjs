
import { chromium, request as playwrightRequest } from '/Users/linzhenyue/Projects/JDY 推理补完/node_modules/playwright/index.mjs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const OUT=path.dirname(fileURLToPath(import.meta.url));
const rootDir=path.join(OUT,'../a223-mac-drill-20261009/project');
const r=JSON.parse(await readFile(path.join(OUT,'private/runtime.json'),'utf8'));
const users=JSON.parse(await readFile(path.join(OUT,'private/users.json'),'utf8'));
const mode=process.argv[2],attempt=process.argv[3]||'01';
const apiBase=`http://127.0.0.1:${r.ports.backend}`,frontendUrl=`http://127.0.0.1:${r.ports.frontend}`;
const batch=r.runId.slice(0,12);
if(r.task!=='A210'||r.workspace!==OUT||!/^\d+$/.test(String(r.ports.backend))||[8080,5173].some(p=>Object.values(r.ports).includes(p))) throw Error('Invalid fresh-run binding');
const evidenceDir=path.join(OUT,'evidence');
const screenshotDir=path.join(evidenceDir,mode+'-'+attempt);await mkdir(screenshotDir,{recursive:false});
const resultPath=path.join(screenshotDir,'result.json');
const report={runId:r.runId,mode,attempt,startedAt:new Date().toISOString(),apiBase,frontendUrl,headed:true,ok:false,requests:[],assertions:[],screenshots:[],scope:'New direct targeted proof only; original formal entry, suite/full, A196 and ledger not run'};
let admin,finance,browser;
const redact=s=>Object.values(users).reduce((v,u)=>v.split(u.password).join('[redacted]'),String(s));
async function save(){await writeFile(resultPath,JSON.stringify(report,null,2)+'\n');}
function assert(condition,message,details){if(!condition)throw Error(message+(details===undefined?'':': '+JSON.stringify(details)));report.assertions.push(message);}
async function request(client,pathname,options={}){
 assert(pathname.startsWith('/api/')&&!pathname.includes('://'),'request restricted to fresh API origin');
 const response=await (client||admin).fetch(apiBase+pathname,{method:options.method||'GET',data:options.body,maxRedirects:0,timeout:20000});
 const text=await response.text();report.requests.push({method:options.method||'GET',pathname,status:response.status(),capturedAt:new Date().toISOString()});
 return {status:response.status(),text};
}
async function requireJson(pathname,options={}){
 const q=await request(admin,pathname,options);
 if(q.status<200||q.status>=300){report.businessFailure={pathname,status:q.status,body:JSON.parse(q.text||'{}')};await save();}
 assert(q.status>=200&&q.status<300,`${options.method||'GET'} ${pathname} success (${q.status})`);
 return q.text?JSON.parse(q.text):{};
}
async function apiLogin(user){
 const client=await playwrightRequest.newContext({baseURL:apiBase});
 try{
  const q=await request(client,'/api/system/login',{method:'POST',body:{username:user.username,password:user.password,accountSetCode:'BLD-TEST'}});
  assert(q.status===200,'fresh '+user.role+' API login');
  const s=await request(client,'/api/system/session');assert(s.status===200,'authenticated session response');
  const body=JSON.parse(s.text);assert(body.authenticated&&body.user.username===user.username&&body.user.roleCode===user.role&&body.tenant.code==='BLD-TEST'&&body.tenant.schemaName==='public','fresh '+user.role+' identity/role/account-set/schema bound');
  return client;
 }catch(e){await client.dispose();throw e;}
}
async function logout(client){if(!client)return;const q=await request(client,'/api/system/logout',{method:'POST',body:{}});assert(q.status===200,'owned API logout');await client.dispose();}
async function browserContext(viewport){
 if(!browser)browser=await chromium.launch({headless:false});
 const context=await browser.newContext({viewport,serviceWorkers:'block'});
 await context.route('**/*',route=>{const u=new URL(route.request().url());return [apiBase,frontendUrl].includes(u.origin)?route.continue():route.abort();});
 return context;
}
async function loginPage(page){
 await page.goto(frontendUrl,{waitUntil:'networkidle'});await page.getByTestId('login-page').waitFor();
 await page.getByTestId('login-username').fill(users.admin.username);await page.getByTestId('login-password').fill(users.admin.password);await page.getByTestId('login-account-set').selectOption('BLD-TEST');await page.getByTestId('login-remember').uncheck();
 await page.getByTestId('login-submit').click();await page.getByTestId('content-area').waitFor();
 const s=await page.request.get(frontendUrl+'/api/system/session',{maxRedirects:0});const b=await s.json();assert(s.status()===200&&b.authenticated&&b.user.username===users.admin.username&&b.user.roleCode==='ADMIN'&&b.tenant.code==='BLD-TEST'&&b.tenant.schemaName==='public','real browser ADMIN session bound');
 return {username:b.user.username,roleCode:b.user.roleCode,accountSetCode:b.tenant.code,schemaName:b.tenant.schemaName};
}
async function screenshot(page,name){
 const filename=path.join(screenshotDir,name);await page.screenshot({path:filename,fullPage:true});
 const bytes=await readFile(filename);const proof={name,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:new Date().toISOString()};report.screenshots.push(proof);await save();return proof;
}
function billNo(row,prefix,label){const value=String(row?.billNo||'');assert(new RegExp(`^${prefix}\\d{6}$`).test(value),label+' returns system bill number');return value;}
async function upsertMasterDataFixture({type,payload,audit=true}){
 if(type==='product')await upsertMasterDataFixture({type:'productName',payload:{code:payload.name,name:payload.name,status:'启用'}});
 await requireJson('/api/master-data/'+type,{method:'POST',body:payload});
 if(audit)await requireJson('/api/master-data/'+type+'/'+encodeURIComponent(payload.code)+'/audit',{method:'POST'});
 const list=type==='product'?'product-master-list':'product-name-list';
 const q=await requireJson('/api/lists/'+list+'?'+new URLSearchParams({keyword:payload.code,page:'1',pageSize:'200'}));
 const exact=(q.rows||[]).filter(x=>x.code===payload.code);assert(exact.length===1&&!!exact[0].id,'fresh fixture exact stable id '+payload.code);return exact[0];
}
const documents = [
  { id: "purchase-order-form", listId: "purchase-order-form-list", api: "/api/purchase-orders", type: "purchaseOrder", permission: "purchase.order.read", controller: "backend/src/main/java/com/jdy/erp/purchase/api/PurchaseOrderController.java", actions: { saveDraft: "CREATE", audit: "AUDIT" } },
  { id: "purchase-in-form", listId: "purchase-in-form-list", api: "/api/purchase-ins", type: "purchaseIn", permission: "purchase.in.read", controller: "backend/src/main/java/com/jdy/erp/purchase/api/PurchaseInController.java", actions: { saveDraft: "CREATE", audit: "AUDIT", reverse: "REVERSE", delete: "DELETE", voidBill: "DELETE", redReverse: "REVERSE" } },
  { id: "purchase-return-form", listId: "purchase-return-form-list", api: "/api/purchase-returns", type: "purchaseReturn", permission: "purchase.return.read", controller: "backend/src/main/java/com/jdy/erp/purchase/api/PurchaseReturnController.java", actions: { saveDraft: "CREATE", audit: "AUDIT", reverse: "REVERSE", delete: "DELETE", voidBill: "DELETE" } }
];
async function assertLifecycleLog(document, targetType, targetNo, actions) {
  const query = new URLSearchParams({ keyword: targetNo, page: "1", pageSize: "100" });
  const response = await requireJson(`/api/lists/operation-log-list?${query}`);
  const rows = (response.rows ?? []).filter((row) => row.targetNo === targetNo && row.targetType === targetType && row.status === "成功");
  for (const action of actions) {
    assert(rows.some((row) => row.action === action), `${document} operation log missing ${action} for ${targetNo}: ${JSON.stringify(rows)}`);
  }
  return rows.map((row) => row.action);
}
async function openDocumentList(page, document, targetNo) {
  const module = page.getByTestId("module-采购管理");
  await module.hover().catch(() => module.click());
  await page.getByTestId(`query-${document.id}`).click();
  await page.getByTestId(`tab-${document.listId}`).waitFor({ state: "visible", timeout: 10000 });
  await page.getByTestId("list-keyword").waitFor({ state: "visible", timeout: 10000 });
  const panel = page.getByTestId(`list-page-${document.listId}`);
  const pending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return [new URL(apiBase).origin, new URL(frontendUrl).origin].includes(url.origin)
      && response.request().method() === "GET"
      && url.pathname === `/api/lists/${document.listId}`
      && url.searchParams.get("keyword") === targetNo;
  }, { timeout: 20000 });
  pending.catch(() => {});
  await panel.getByTestId("list-keyword").fill(targetNo);
  await panel.getByTestId("list-keyword").press("Enter");
  const response = await pending;
  assert(response.status() === 200, `${document.listId} exact query must return 200`);
  assert(await response.finished() === null, `${document.listId} exact query body must complete`);
  const body = await response.json();
  assert(Array.isArray(body.rows) && body.rows.some((row) => String(row.billNo ?? "") === targetNo), `${document.listId} response must include this run's bill`);
  await panel.getByTestId("list-total-loading").waitFor({ state: "hidden", timeout: 10000 });
  await panel.getByTestId(`open-document-${targetNo}`).waitFor({ state: "visible", timeout: 10000 });
  return { method: "GET", pathname: new URL(response.url()).pathname, keyword: targetNo, status: response.status(), body };
}
async function createParentProduct(code, name, warehouseCode, workshopCode) {
  return upsertMasterDataFixture({
    apiBase,
    type: "product",
    audit: true,
    payload: {
      code,
      name,
      spec: "A168 / 分录联想",
      category: "成品总成",
      unit: "只",
      defaultWarehouseCode: warehouseCode,
      defaultWorkshop: workshopCode,
      isPurchase: false,
      isSale: true,
      isInventory: true,
      isProduce: true,
      status: "启用"
    }
  });
}

function rowAt(page, lineNo) {
  return page.locator(`[data-testid="production-plan-entry-row"][data-line-no="${lineNo}"]`);
}

async function loadInlineCandidates(page, input, product, lineNo) {
  const pending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return [new URL(apiBase).origin, new URL(frontendUrl).origin].includes(url.origin)
      && response.request().method() === "GET"
      && url.pathname === "/api/lists/product-master-list"
      && url.searchParams.get("keyword") === product.code;
  }, { timeout: 20000 });
  pending.catch(() => {});
  await input.fill(product.code);
  const response = await pending;
  assert(response.status() === 200, "exact production candidate query must return 200");
  assert(await response.finished() === null, "exact production candidate response body must complete");
  const body = await response.json();
  assert(Array.isArray(body.rows) && body.rows.some((row) => String(row.id) === String(product.id) && row.code === product.code), "candidate response must include this run's stable product id", body);
  const option = page.getByTestId(`production-plan-product-option-${lineNo}-1`);
  await option.filter({ hasText: product.code }).waitFor({ state: "visible", timeout: 10000 });
  return { method: "GET", pathname: new URL(response.url()).pathname, keyword: product.code, status: response.status(), body };
}

async function chooseInline(page, lineNo, product, selectionKey) {
  const input = page.getByTestId(`production-plan-product-code-${lineNo}`);
  await input.focus();
  await loadInlineCandidates(page, input, product, lineNo);
  const option = page.getByTestId(`production-plan-product-option-${lineNo}-1`);
  await option.waitFor({ state: "visible", timeout: 10000 });
  await page.keyboard.press("ArrowDown");
  assert(await option.evaluate((node) => node.classList.contains("selected")), `line ${lineNo} cursor should select a candidate`);
  await page.keyboard.press(selectionKey);
  await page.waitForFunction(
    ({ warehouseTestId, expectedActiveTestId, productCodeTestId, expectedCode }) => {
      const productInput = document.querySelector(`[data-testid="${productCodeTestId}"]`);
      const warehouseInput = document.querySelector(`[data-testid="${warehouseTestId}"]`);
      return productInput?.value === expectedCode
        && Boolean(warehouseInput?.value)
        && document.activeElement?.getAttribute("data-testid") === expectedActiveTestId;
    },
    {
      warehouseTestId: `production-plan-warehouse-code-${lineNo}`,
      expectedActiveTestId: `production-plan-warehouse-code-${lineNo}`,
      productCodeTestId: `production-plan-product-code-${lineNo}`,
      expectedCode: product.code
    }
  );
  assert(
    await page.evaluate(() => document.activeElement?.getAttribute("data-testid")) === `production-plan-warehouse-code-${lineNo}`,
    `line ${lineNo} selection should focus its warehouse field`
  );
}

async function a162Api(){
 admin=await apiLogin(users.admin);
 const evidence={batch,staticGuards:[],deniedWrites:[],businessChain:{},browser:[]};report.evidence=evidence;
 if(mode==='a162-api'){
 finance=await apiLogin(users.finance);const deniedRoleCookie=finance;
 const deniedSessionResponse=await request(finance,'/api/system/session');
 const deniedSession=JSON.parse(deniedSessionResponse.text);
 assert(deniedSession.authenticated&&deniedSession.user.roleCode==='FINANCE'&&deniedSession.tenant.code==='BLD-TEST'&&deniedSession.tenant.schemaName==='public'&&Array.isArray(deniedSession.user.permissionCodes),'FINANCE preconditions');
 for(const document of documents)assert(!deniedSession.user.permissionCodes.includes(document.permission),'FINANCE lacks '+document.permission);
 evidence.deniedRolePreconditions={roleCode:'FINANCE',accountSetCode:'BLD-TEST',schemaName:'public',absentReadPermissions:documents.map(d=>d.permission)};
for (const document of documents) {
  const source = await readFile(path.join(rootDir, document.controller), "utf8");
  const operations = [...source.matchAll(
    /@(GetMapping|PostMapping|DeleteMapping)\("([^\"]+)"\)\s*((?:@(?!(?:GetMapping|PostMapping|DeleteMapping)\b)[A-Za-z_$][\w.$]*(?:\([^)]*\))?\s*)*)public Map<String,\s*Object>\s+(\w+)\(/g
  )];
  assert(!/@RequirePermission\b/.test(source), `${document.id} must not restore a legacy audit-only gate`);
  for (const [method, action] of Object.entries(document.actions)) {
    const matches = operations.filter(operation => operation[4] === method);
    assert(matches.length === 1, `${document.id} must map ${method} exactly once`);
    const annotations = matches[0][3];
    assert((annotations.match(/@RequireDocumentPermission\(/g) ?? []).length === 1
      && annotations.includes(`@RequireDocumentPermission(type = "${document.type}", action = DocumentAction.${action})`),
      `${document.id} ${method} must require its explicit ${action} action`);
  }
  evidence.staticGuards.push({ id: document.id, type: document.type, readPermission: document.permission, actions: document.actions });

  const deniedDraft = await request(deniedRoleCookie, `${document.api}/draft`, { method: "POST", body: {} });
  const deniedAudit = await request(deniedRoleCookie, `${document.api}/A162-NOT-FOUND-${batch}/audit`, { method: "POST" });
  for (const [label, response] of [["draft", deniedDraft], ["audit", deniedAudit]]) {
    assert(response.status === 403, `${document.id} unauthorized ${label} must return 403, got ${response.status}: ${response.text}`);
    assert(response.text.includes(document.permission), `${document.id} denied ${label} must identify ${document.permission}`);
  }
  evidence.deniedWrites.push({ id: document.id, draftStatus: deniedDraft.status, auditStatus: deniedAudit.status });
}
 }else{
  const prior=JSON.parse(await readFile(path.join(evidenceDir,'a162-api-01/result.json'),'utf8'));
  assert(prior.runId===r.runId&&prior.evidence.deniedWrites.length===3&&prior.evidence.deniedWrites.every(x=>x.draftStatus===403&&x.auditStatus===403)&&prior.evidence.staticGuards.length===3,'reuse completed current-run FINANCE and static guard proofs');
  evidence.staticGuards=prior.evidence.staticGuards;evidence.deniedWrites=prior.evidence.deniedWrites;evidence.deniedRolePreconditions=prior.evidence.deniedRolePreconditions;evidence.reusedProof='evidence/a162-api-01/result.json';
 }
 const purchaseProduct=mode==='a162-api'?'CP-001':`A162-PURCHASE-${batch}`;
 if(mode==='a162-business'){
  const seeded=await requireJson('/api/lists/product-master-list?keyword=CP-001&page=1&pageSize=20');
  const seed=seeded.rows.find(x=>x.code==='CP-001');assert(seed?.isPurchase==='否','new-database CP-001 seed is not purchasable');
  const product=await upsertMasterDataFixture({type:'product',payload:{code:purchaseProduct,name:`A162采购夹具-${batch}`,category:'零配件',unit:'件',defaultWarehouseCode:'CK-001',isPurchase:true,isSale:false,isInventory:true,isProduce:false,status:'启用'}});
  assert(product.isPurchase==='是'&&product.auditStatus==='已审核','owned purchase fixture audited and purchasable');
  evidence.fixturePreparation={originalSeed:{code:seed.code,isPurchase:seed.isPurchase,auditStatus:seed.auditStatus},replacementProduct:{id:product.id,code:product.code,isPurchase:product.isPurchase,auditStatus:product.auditStatus},reason:'Fresh current migrations seed CP-001 as a self-produced non-purchase item. Explicit run-owned purchasable product preserves all purchase business assertions without changing the seed or product code.'};
 }

const orderNo = billNo(await requireJson("/api/purchase-orders/draft", {
  method: "POST",
  body: {
    supplierCode: "GYS-001", billDate: "2026-06-30", department: "采购部", ownerName: "A162采购闭环",
    lines: [{ productCode: purchaseProduct, warehouseCode: "CK-001", qty: 2, unitPrice: 7, taxRate: 13, lineRemark: `A162-${batch}` }]
  }
}), "CGDD", "A162 purchase order");
await requireJson(`/api/purchase-orders/${encodeURIComponent(orderNo)}/audit`, { method: "POST" });
const inNo = billNo(await requireJson("/api/purchase-ins/draft", {
  method: "POST",
  body: {
    supplierCode: "GYS-001", billDate: "2026-06-30", department: "采购部", ownerName: "A162采购闭环", currency: "CNY",
    lines: [{ productCode: purchaseProduct, warehouseCode: "CK-001", sourceOrderNo: orderNo, sourceLineNo: 1, qty: 2, unitPrice: 7, taxRate: 13, lineRemark: `A162-${batch}` }]
  }
}), "CGRK", "A162 purchase in");
const orderBeforeInAudit = await requireJson(`/api/purchase-orders/${encodeURIComponent(orderNo)}`);
assert(Number(orderBeforeInAudit.lines?.[0]?.receivedQty) === 0, "purchase-in draft must not occupy purchase-order received quantity");
await requireJson(`/api/purchase-ins/${encodeURIComponent(inNo)}/audit`, { method: "POST" });
const orderAfterInAudit = await requireJson(`/api/purchase-orders/${encodeURIComponent(orderNo)}`);
assert(Number(orderAfterInAudit.lines?.[0]?.receivedQty) === 2 && Number(orderAfterInAudit.lines?.[0]?.remainingQty) === 0, "audited purchase-in must occupy exactly its source quantity");
const returnNo = billNo(await requireJson("/api/purchase-returns/draft", {
  method: "POST",
  body: {
    supplierCode: "GYS-001", billDate: "2026-06-30", department: "采购部", ownerName: "A162采购闭环", remark: `A162-${batch}`,
    lines: [{ productCode: purchaseProduct, warehouseCode: "CK-001", sourceOrderNo: inNo, sourceLineNo: 1, qty: 1, unitPrice: 7, taxRate: 13, lineRemark: `A162-${batch}` }]
  }
}), "CGTH", "A162 purchase return");
await requireJson(`/api/purchase-returns/${encodeURIComponent(returnNo)}/audit`, { method: "POST" });
await requireJson(`/api/purchase-returns/${encodeURIComponent(returnNo)}/reverse`, { method: "POST" });
const returnSelectable = await requireJson(`/api/purchase-returns/selectable-lines?supplierCode=${encodeURIComponent("GYS-001")}`);
const returnedSource = (returnSelectable.lines ?? []).find((line) => line.billNo === inNo && Number(line.lineNo) === 1);
assert(Number(returnedSource?.remainingQty) === 2, "purchase-return reverse must restore its source available quantity exactly once");
const blockedInReverse = await request("", `/api/purchase-ins/${encodeURIComponent(inNo)}/reverse`, { method: "POST" });
assert(blockedInReverse.status === 409 && blockedInReverse.text.includes("采购退货下游"), "audited-history purchase return must block purchase-in reverse even after return reverse");
evidence.businessChain = {
  orderNo, inNo, returnNo,
  sourceQuantities: { beforeInAudit: Number(orderBeforeInAudit.lines?.[0]?.receivedQty), afterInAudit: Number(orderAfterInAudit.lines?.[0]?.receivedQty), returnRemainingAfterReverse: Number(returnedSource?.remainingQty) },
  blockedInReverseStatus: blockedInReverse.status,
  operationLogs: {
    purchaseOrder: await assertLifecycleLog("purchase order", "purchase_order", orderNo, ["AUDIT"]),
    purchaseIn: await assertLifecycleLog("purchase in", "purchase_in", inNo, ["AUDIT"]),
    purchaseReturn: await assertLifecycleLog("purchase return", "purchase_return", returnNo, ["AUDIT", "REVERSE"])
  }
};
 await writeFile(path.join(evidenceDir,'a162-business.json'),JSON.stringify({runId:r.runId,...evidence},null,2)+'\n');
}
async function a162Browser(){
 const fixture=JSON.parse(await readFile(path.join(evidenceDir,'a162-business.json'),'utf8'));assert(fixture.runId===r.runId,'A162 browser uses current-run fixture');
 const viewport=mode==='a162-wide'?{width:1440,height:900}:{width:390,height:844};report.viewport=viewport;report.cases=[];
 const context=await browserContext(viewport);
 try{
  let page=await context.newPage();const session=await loginPage(page);await page.close();
  for(const document of documents){
   const targetNo={purchaseOrder:fixture.businessChain.orderNo,purchaseIn:fixture.businessChain.inNo,purchaseReturn:fixture.businessChain.returnNo}[document.type];
   page=await context.newPage();await page.goto(frontendUrl,{waitUntil:'networkidle'});await page.getByTestId('content-area').waitFor();
   const listQuery=await openDocumentList(page,document,targetNo);const panel=page.getByTestId('list-page-'+document.listId);
   const text=await panel.innerText();assert(text.includes(targetNo)&&!text.includes('正在加载'),'loaded bill visible at screenshot');
   const pic=await screenshot(page,document.id+'.png');
   report.cases.push({id:document.id,billNo:targetNo,session,listQuery,screenshot:pic,visibleRow:true,loadingHidden:true});await save();await page.close();
  }
  const q=await context.request.post(frontendUrl+'/api/system/logout',{data:{},maxRedirects:0});assert(q.status()===200,'owned browser logout');
 }finally{await context.close();}
}
async function a168Fixtures(){
 admin=await apiLogin(users.admin);
const productA = await createParentProduct(
  `A168-FG-A-${batch}`,
  `A168联想母件A-${batch}`,
  "CK-002",
  "CY"
);
const productB = await createParentProduct(
  `A168-FG-B-${batch}`,
  `A168联想母件B-${batch}`,
  "CK-003",
  "HJ"
);
const material = await upsertMasterDataFixture({
  apiBase,
  type: "product",
  audit: true,
  payload: {
    code: `A168-RM-${batch}`,
    name: `A168联想回归原料-${batch}`,
    spec: "A168 / 单耗1",
    category: "零配件",
    unit: "件",
    defaultWarehouseCode: "CK-001",
    isPurchase: false,
    isSale: false,
    isInventory: true,
    isProduce: false,
    status: "启用"
  }
});
const bomCodes = [`BOM-A168-A-${batch}`, `BOM-A168-B-${batch}`];
for (const [index, product] of [productA, productB].entries()) {
  await requireJson("/api/production/boms", {
    method: "POST",
    body: {
      code: bomCodes[index],
      productCode: product.code,
      qty: 1,
      lines: [{ materialCode: material.code, qty: 1, issueWarehouseCode: "CK-001" }]
    }
  });
  await requireJson(`/api/production/boms/${encodeURIComponent(bomCodes[index])}/audit`, { method: "POST" });
}
 await writeFile(path.join(evidenceDir,'a168-fixtures.json'),JSON.stringify({runId:r.runId,productA,productB,material,bomCodes},null,2)+'\n');
 report.products=[productA,productB,material];report.bomCodes=bomCodes;
}
async function a168Browser(){
 const fixture=JSON.parse(await readFile(path.join(evidenceDir,'a168-fixtures.json'),'utf8'));assert(fixture.runId===r.runId,'A168 browser uses current-run fixture');
 const {productA,productB,bomCodes}=fixture;
 const context=await browserContext({width:1803,height:900});const page=await context.newPage();const screenshots=[];
 try{
  await loginPage(page);
  // Detail checks share the same genuine browser session; a second login would revoke it.
  admin=context.request;
  await page.getByTestId('module-生产管理').hover();
  await page.getByTestId("entry-production-plan-list").click();
  await page.getByTestId("list-page-production-plan-list").waitFor({ state: "visible" });
  await page.getByTestId("list-create").click();
  await page.getByTestId("production-plan-form").waitFor({ state: "visible" });

  const firstRow = rowAt(page, 1);
  assert(await firstRow.count() === 1, "a new production plan should start with one entry row");
  const insertOne = page.getByTestId("production-plan-insert-line-1");
  const removeOne = page.getByTestId("production-plan-remove-line-1");
  assert(await insertOne.evaluate((node) => node.closest("td") === node.closest("tr")?.querySelector("td")), "insert action must be inside the row-number cell");
  assert(await removeOne.evaluate((node) => node.closest("td") === node.closest("tr")?.querySelector("td")), "remove action must be inside the row-number cell");
  assert(await removeOne.isDisabled(), "the only entry row must not be removable");

  const dimensions = await page.evaluate((testIds) => testIds.map((testId) => {
    const input = document.querySelector(`[data-testid="${testId}"]`);
    const cell = input?.closest("td");
    if (!(input instanceof HTMLInputElement) || !(cell instanceof HTMLTableCellElement)) {
      return { testId, missing: true };
    }
    const inputRect = input.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    return {
      testId,
      inputWidth: inputRect.width,
      inputHeight: inputRect.height,
      cellWidth: cellRect.width,
      cellHeight: cellRect.height
    };
  }), [
    "production-plan-product-code-1",
    "production-plan-warehouse-code-1",
    "production-plan-department-code-1",
    "production-plan-qty-1",
    "production-plan-delivery-date-1"
  ]);
  for (const dimension of dimensions) {
    assert(!dimension.missing, "entry input should exist", dimension);
    assert(dimension.inputWidth >= dimension.cellWidth - 5, "entry input should fill its table cell width", dimension);
    assert(dimension.inputHeight >= 28, "entry input should use the shared 28px entry height", dimension);
  }

  const firstInput = page.getByTestId("production-plan-product-code-1");
  await firstInput.focus();
  const lookupQuery = await loadInlineCandidates(page, firstInput, productA, 1);
  await page.getByTestId("production-plan-product-suggestions-1").waitFor({ state: "visible" });
  const lookupScreenshot = `a168-production-plan-lookup-${batch}.png`;
  await screenshot(page, lookupScreenshot);report.lookupQuery=lookupQuery;await save();
  screenshots.push(path.relative(OUT,path.join(screenshotDir,lookupScreenshot)));
  await page.keyboard.press("Escape");
  assert(await page.getByTestId("production-plan-product-suggestions-1").count() === 0, "Escape should close inline product suggestions");

  await firstInput.fill("");
  await chooseInline(page, 1, productA, "Enter");
  assert(await page.getByTestId("production-plan-product-code-1").inputValue() === productA.code, "Enter should select product A");
  assert((await firstRow.locator("td").nth(2).innerText()).includes(productA.name), "product A name should be backfilled");
  assert((await firstRow.locator("td").nth(3).innerText()).includes("A168 / 分录联想"), "product A spec should be backfilled");
  assert((await firstRow.locator("td").nth(6).innerText()).includes("只"), "product A unit should be backfilled");
  assert((await firstRow.locator("td").nth(4).innerText()).includes(bomCodes[0]), "product A current BOM should be backfilled");
  assert(await page.getByTestId("production-plan-warehouse-code-1").inputValue() === "CK-002", "product A default warehouse should be backfilled");
  assert(await page.getByTestId("production-plan-department-code-1").inputValue() === "CY", "product A default workshop should be backfilled");

  await firstRow.hover();
  await page.getByTestId("production-plan-select-product-1").click();
  await page.getByTestId("master-selector-source-selector-dialog").waitFor({ state: "visible" });
  await page.getByTestId("master-selector-source-selector-cancel").click();
  await page.getByTestId("master-selector-source-selector-dialog").waitFor({ state: "hidden" });

  await firstRow.hover();
  await insertOne.click();
  assert(await rowAt(page, 2).count() === 1, "row-number plus action should insert the second model row");
  await chooseInline(page, 2, productB, "Tab");
  assert(await page.getByTestId("production-plan-product-code-2").inputValue() === productB.code, "Tab should select product B");
  assert((await rowAt(page, 2).locator("td").nth(4).innerText()).includes(bomCodes[1]), "product B current BOM should be backfilled");
  assert(await page.getByTestId("production-plan-warehouse-code-2").inputValue() === "CK-003", "product B default warehouse should be backfilled");
  assert(await page.getByTestId("production-plan-department-code-2").inputValue() === "HJ", "product B default workshop should be backfilled");

  const secondRow = rowAt(page, 2);
  await secondRow.hover();
  await page.getByTestId("production-plan-insert-line-2").click();
  assert(await rowAt(page, 3).count() === 1, "row-number plus action should insert below the current row");
  await rowAt(page, 3).hover();
  await page.getByTestId("production-plan-remove-line-3").click();
  assert(await rowAt(page, 3).count() === 0 && await rowAt(page, 2).count() === 1, "row-number minus action should remove only the targeted row");

  const saveButton = page.getByTestId("save-sales-order");
  assert(await saveButton.isEnabled(), "two selected models should enable production-plan save");
  const savedResponsePending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return [new URL(apiBase).origin, new URL(frontendUrl).origin].includes(url.origin)
      && response.request().method() === "POST" && url.pathname === "/api/production/plans";
  }, { timeout: 20000 });
  savedResponsePending.catch(() => {});
  await saveButton.click();
  const savedResponse = await savedResponsePending;
  assert(savedResponse.status() === 201, "production-plan save must return the actual 201 create response");
  assert(await savedResponse.finished() === null, "production-plan save response body must complete");
  const savedPlan = await savedResponse.json();
  assert(typeof savedPlan.billNo === "string" && Boolean(savedPlan.billNo.trim()) && savedPlan.status === "DRAFT", "server must return a non-empty draft bill number", savedPlan);
  await page.waitForFunction(() => {
    const input = document.querySelector('[data-testid="production-plan-bill-no"]');
    return input instanceof HTMLInputElement && Boolean(input.value);
  });
  const billNo = await page.getByTestId("production-plan-bill-no").inputValue();
  assert(billNo === savedPlan.billNo, "saved form bill number must equal the server create response");
  const detail = await requireJson(`/api/production/plans/${encodeURIComponent(billNo)}`);
  assert(detail.billNo === billNo && detail.status === "DRAFT", "saved detail must be this run's draft plan", detail);
  const savedLines = detail.lines.map((line) => ({
    productId: String(line.productId ?? ""),
    productCode: String(line.productCode ?? ""),
    warehouseCode: String(line.warehouseCode ?? ""),
    departmentCode: String(line.departmentCode ?? ""),
    qty: Number(line.qty ?? 0)
  }));
  assert(savedLines.length === 2, "saved production plan should keep both model rows", savedLines);
  assert(savedLines[0].productId === String(productA.id) && savedLines[0].productCode === productA.code, "saved line 1 should keep product A stable id", savedLines[0]);
  assert(savedLines[1].productId === String(productB.id) && savedLines[1].productCode === productB.code, "saved line 2 should keep product B stable id", savedLines[1]);
  assert(savedLines[0].warehouseCode==='CK-002'&&savedLines[0].departmentCode==='CY'&&savedLines[0].qty===1,'saved line 1 warehouse/workshop/quantity');
  assert(savedLines[1].warehouseCode==='CK-003'&&savedLines[1].departmentCode==='HJ'&&savedLines[1].qty===1,'saved line 2 warehouse/workshop/quantity');

  const finalScreenshot = `a168-production-plan-two-models-${batch}.png`;
  await screenshot(page, finalScreenshot);report.savedResponse={status:savedResponse.status(),body:savedPlan};report.billNo=billNo;report.savedLines=savedLines;await save();
  screenshots.push(path.relative(OUT,path.join(screenshotDir,finalScreenshot)));

  await page.getByTestId("tab-production-plan-list").click();
  const listPanel = page.getByTestId("list-page-production-plan-list");
  await listPanel.waitFor({ state: "visible" });
  const listedResponsePending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return [new URL(apiBase).origin, new URL(frontendUrl).origin].includes(url.origin)
      && response.request().method() === "GET" && url.pathname === "/api/lists/production-plan-list"
      && url.searchParams.get("keyword") === billNo;
  }, { timeout: 20000 });
  listedResponsePending.catch(() => {});
  await listPanel.getByTestId("list-keyword").fill(billNo);
  await listPanel.getByTestId("list-keyword").press("Enter");
  const listedResponse = await listedResponsePending;
  assert(listedResponse.status() === 200, "saved plan exact list query must return 200");
  assert(await listedResponse.finished() === null, "saved plan exact list response body must complete");
  const listedPlan = await listedResponse.json();
  assert(Array.isArray(listedPlan.rows) && listedPlan.rows.some((row) => String(row.billNo ?? "") === billNo), "actual list response must include this run's saved plan", listedPlan);
  await listPanel.getByTestId("list-total-loading").waitFor({ state: "hidden", timeout: 10000 });
  await listPanel.getByTestId(`open-document-${billNo}`).waitFor({ state: "visible", timeout: 10000 });
  const listScreenshot = `a168-production-plan-saved-list-${batch}.png`;
  await screenshot(page, listScreenshot);report.listQuery={status:listedResponse.status(),keyword:billNo,body:listedPlan};await save();
  screenshots.push(path.relative(OUT,path.join(screenshotDir,listScreenshot)));

  const result = {
    batch,
    generatedAt: new Date().toISOString(),
    frontendUrl,
    apiBase,
    billNo,
    products: [productA.code, productB.code],
    bomCodes,
    lookupQuery,
    savedResponse: { method: "POST", pathname: new URL(savedResponse.url()).pathname, status: savedResponse.status(), body: savedPlan },
    listQuery: { method: "GET", pathname: new URL(listedResponse.url()).pathname, keyword: billNo, status: listedResponse.status(), body: listedPlan },
    checks: {
      rowActionsInsideRowNumber: true,
      singleRowRemoveDisabled: true,
      fullCellInputs: dimensions,
      escapeClosedLookup: true,
      enterSelectedFirstModel: true,
      tabSelectedSecondModel: true,
      fullSelectorFallbackOpened: true,
      insertedAndRemovedTargetRow: true,
      savedStableProductIds: savedLines
    },
    screenshots
   };
report.evidence=result;
  const q=await context.request.post(frontendUrl+'/api/system/logout',{data:{},maxRedirects:0});assert(q.status()===200,'owned browser logout');admin=null;
 }finally{admin=null;await context.close();}
}
try{
 await save();
 await ({'a162-api':a162Api,'a162-business':a162Api,'a162-wide':a162Browser,'a162-narrow':a162Browser,'a168-fixtures':a168Fixtures,'a168-ui':a168Browser}[mode])();report.ok=true;
}catch(e){report.error=redact(e.message).slice(0,1500);process.exitCode=1;}
finally{
 for(const c of [finance,admin])if(c){try{await logout(c);}catch(e){report.cleanupError=redact(e.message);report.ok=false;process.exitCode=1;}}
 if(browser)try{await browser.close();}catch(e){report.browserCloseError=redact(e.message);report.ok=false;process.exitCode=1;}
 report.finishedAt=new Date().toISOString();await save();console.log(JSON.stringify({mode,attempt,ok:report.ok,assertions:report.assertions.length,screenshots:report.screenshots.length,error:report.error,cleanupError:report.cleanupError}));
}

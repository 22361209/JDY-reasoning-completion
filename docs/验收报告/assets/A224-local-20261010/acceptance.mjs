import {chromium,request as pwRequest} from '/Users/linzhenyue/Projects/JDY 推理补完/node_modules/playwright/index.mjs';
import {readFile,writeFile,mkdir,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const OUT=path.dirname(fileURLToPath(import.meta.url));
for(const f of ['runtime.json','users.json']){const s=await stat(path.join(OUT,'private',f));if(!s.isFile()||(s.mode&0o077))throw Error('Unsafe owned private binding');}
const r=JSON.parse(await readFile(path.join(OUT,'private/runtime.json'),'utf8'));
const users=JSON.parse(await readFile(path.join(OUT,'private/users.json'),'utf8'));
if(r.task!=='A224'||r.workspace!==OUT||Object.keys(users).length!==7||[8080,5173,5432,6379].some(p=>Object.values(r.ports).includes(p)))throw Error('A224 binding rejected');
const api=`http://127.0.0.1:${r.ports.backend}`,front=`http://127.0.0.1:${r.ports.frontend}`;
const stage=process.argv[2],attempt=process.argv[3]||'01';
if(!['initial','purchase','sales','count','production','permissions','browser'].includes(stage)||!/^\d{2}$/.test(attempt))throw Error('Explicit stage required');
const directory=path.join(OUT,'evidence',stage+'-'+attempt);await mkdir(directory);
const progressPath=path.join(OUT,'evidence/progress.json');
let p;try{p=JSON.parse(await readFile(progressPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;p={runId:r.runId,codes:{raw:'A224RAW'+r.runId.slice(0,8),fg:'A224FG'+r.runId.slice(0,8),supplier:'A224SUP'+r.runId.slice(0,8),customer:'A224CUS'+r.runId.slice(0,8),bom:'A224BOM'+r.runId.slice(0,8)},warehouse:'CK-001',department:'CY',bills:{},completed:[]};}
if(p.runId!==r.runId||p.completed.includes(stage))throw Error('Foreign run or completed stage; no repeated unchanged test');
const report={runId:r.runId,stage,attempt,startedAt:new Date().toISOString(),ok:false,requests:[],assertions:[],observations:[],screenshots:[],scope:'Explicit A224 directed isolated proof; full0/formal writes0/password change-reset0'};
const clients={},contexts=[];let browser;
const redact=s=>Object.values(users).reduce((v,u)=>v.split(u.password).join('[redacted]'),String(s));
async function save(){await writeFile(path.join(directory,'result.json'),JSON.stringify(report,null,2)+'\n');await writeFile(progressPath,JSON.stringify(p,null,2)+'\n');}
function check(v,label,details){if(!v)throw Error(label+(details===undefined?'':': '+JSON.stringify(details)));report.assertions.push(label);}
async function call(duty,pathname,method='GET',body,expected){
 check(pathname.startsWith('/api/')&&!pathname.includes('://'),'owned API origin');
 const c=clients[duty];if(!c)throw Error('Duty session not established');
 const q=await c.fetch(api+pathname,{method,data:body,maxRedirects:0,timeout:20000});
 const text=await q.text();let value;try{value=text?JSON.parse(text):{};}catch{value={nonJson:true};}
 report.requests.push({duty,method,pathname,status:q.status()});
 if(expected!==undefined? q.status()!==expected:q.status()<200||q.status()>=300){report.failureResponse={duty,method,pathname,status:q.status(),body:value};await save();throw Error('Unexpected API status '+q.status()+' '+pathname);}
 return value;
}
async function login(duty){
 const c=await pwRequest.newContext({baseURL:api});clients[duty]=c;
 const u=users[duty];await call(duty,'/api/system/login','POST',{username:u.username,password:u.password,accountSetCode:r.accountSetCode},200);
 const s=await call(duty,'/api/system/session');
 check(s.authenticated&&s.user.username===u.username&&s.user.roleCode===u.role&&s.tenant.id===r.accountSetId&&s.tenant.code===r.accountSetCode&&s.tenant.schemaName==='public','authenticated duty and exact owned account '+duty);
 check(JSON.stringify([...s.user.permissionCodes].sort())===JSON.stringify(u.permissions),'exact effective duty permissions '+duty);
 check(!s.user.permissionCodes.some(x=>x.startsWith('system.')),'no system security permissions '+duty);
}
function observe(label){const o=JSON.parse(execFileSync('python3',[path.join(OUT,'observe.py')],{cwd:OUT,encoding:'utf8',timeout:20000,maxBuffer:2e6}));report.observations.push({label,data:o});return o;}
function stock(label,raw,fg){const o=observe(label);for(const [k,qty]of [['raw',raw],['fg',fg]]){const b=o.balances.find(x=>x.code===p.codes[k]&&x.warehouse===p.warehouse);check(b&&Number(b.onHand)===qty,label+' '+k+' on-hand '+qty,b);check(Number(b.available)===qty&&Number(b.reserved)===0,label+' '+k+' available/reserved',b);const total=o.transactions.filter(x=>x.code===p.codes[k]).reduce((a,x)=>a+Number(x.qty_delta),0);check(total===qty,label+' '+k+' ledger sum equals balance',{total,qty});}return o;}
function cas(d){return {documentId:d.document.id,version:d.document.version,expectedAccountSetId:d.document.expectedAccountSetId};}
const date='2026-10-10',head={billDate:date,department:'A224',ownerName:'A224 synthetic',remark:r.runId,currency:'CNY'};
function line(code,qty,extra={}){return {productCode:code,warehouseCode:p.warehouse,qty,unitPrice:10,taxRate:0,lineRemark:r.runId,...extra};}
async function draft(duty,key,endpoint,body){
 if(p.bills[key])return p.bills[key];
 const v=await call(duty,endpoint+'/draft','POST',body);const no=v.billNo??v.document?.billNo;check(typeof no==='string'&&no.length>0,'numbered draft '+key,v);
 p.bills[key]=no;await save();return no;
}
async function audit(duty,endpoint,no,body){const d=await call(duty,endpoint+'/'+encodeURIComponent(no));if(d.document?.status==='已审核'||d.document?.status==='AUDITED')return d;return call(duty,endpoint+'/'+encodeURIComponent(no)+'/audit','POST',body);}
async function master(type,body,audited=true){await call('masterdata','/api/master-data/'+type,'POST',body);if(audited)await call('masterdata','/api/master-data/'+type+'/'+encodeURIComponent(body.code)+'/audit','POST');}
async function initial(){
 const o=observe('fresh owned account');check(o.account.id===r.accountSetId&&!o.account.locked&&o.balances.length===0&&o.transactions.length===0,'new owned account has no inventory facts');
 for(const [key,name]of [['raw','A224原料'],['fg','A224成品']]){
  await master('productName',{code:name+r.runId.slice(0,8),name:name+r.runId.slice(0,8),status:'启用'});
  await master('product',{code:p.codes[key],name:name+r.runId.slice(0,8),spec:'A224 synthetic',category:'零配件',unit:'件',defaultWarehouseCode:p.warehouse,defaultWorkshop:p.department,isPurchase:key==='raw',isSale:key==='fg',isInventory:true,isProduce:key==='fg',status:'启用'});
 }
 await master('supplier',{code:p.codes.supplier,name:'A224合成供应商',status:'启用'});await master('customer',{code:p.codes.customer,name:'A224合成客户',status:'启用'});
 const masters=await call('masterdata','/api/lists/product-master-list?keyword=A224&page=1&pageSize=100');p.products={};for(const k of ['raw','fg']){const matches=masters.rows.filter(x=>x.code===p.codes[k]);check(matches.length===1&&matches[0].auditStatus==='已审核','exact owned audited product '+k);p.products[k]=matches[0];}await save();
 p.opening={expectedAccountSetId:r.accountSetId,lines:[{productCode:p.codes.raw,warehouseCode:p.warehouse,qty:4,unitCost:10,remark:r.runId},{productCode:p.codes.fg,warehouseCode:p.warehouse,qty:4,unitCost:10,remark:r.runId}]};
 await call('warehouse','/api/inventory/opening-stock','PUT',p.opening);stock('opening',4,4);
 const opening=await call('warehouse','/api/inventory/opening-stock');check(opening.activation.status==='OPEN'||opening.activation.state==='OPEN','opening remains editable until formal posting',opening.activation);
 await draft('warehouse','count','/api/stock-counts',{...head,billNo:'',expectedAccountSetId:r.accountSetId,lines:[line(p.codes.raw,3)]});stock('count draft does not post',4,4);
}
async function purchase(){
 const h={...head,supplierCode:p.codes.supplier};const endpoint='/api/purchase-orders';
 const order=await draft('purchase','purchaseOrder',endpoint,{...h,lines:[line(p.codes.raw,5)]});stock('purchase order draft',4,4);await audit('purchase',endpoint,order);stock('purchase order audit',4,4);
 const inward=await draft('purchase','purchaseIn','/api/purchase-ins',{...h,sourceOrderNo:order,lines:[line(p.codes.raw,5,{sourceOrderNo:order,sourceLineNo:1})]});stock('purchase in draft',4,4);await audit('purchase','/api/purchase-ins',inward);stock('purchase in audit',9,4);
 const ret=await draft('purchase','purchaseReturn','/api/purchase-returns',{...h,lines:[line(p.codes.raw,2,{sourceOrderNo:inward,sourceLineNo:1})]});stock('purchase return draft',9,4);await audit('purchase','/api/purchase-returns',ret);stock('purchase return audit',7,4);
 const afterReturn=await call('purchase',endpoint+'/'+order);report.purchaseAfterReturn=afterReturn;check(Number(afterReturn.lines[0].remainingQty)===2,'return restores original order replenishment quantity 2',afterReturn.lines[0]);
 const refill=await draft('purchase','purchaseReplenish','/api/purchase-ins',{...h,sourceOrderNo:order,lines:[line(p.codes.raw,2,{sourceOrderNo:order,sourceLineNo:1})]});stock('replenishment draft',7,4);await audit('purchase','/api/purchase-ins',refill);stock('original order replenished',9,4);
 const detail=await call('purchase',endpoint+'/'+order);report.purchaseFinal=detail;const q=detail.lines[0];check(Number(q.grossReceivedQty)===7&&Number(q.returnedQty)===2&&Number(q.netReceivedQty)===5&&Number(q.remainingQty)===0,'gross/returned/net/remainder 7/2/5/0',q);
 const b=observe('before dependent return reverse');await call('purchase','/api/purchase-returns/'+ret+'/reverse','POST',{},409);const a=observe('after dependent return reverse');check(JSON.stringify(a)===JSON.stringify(b),'downstream replenish blocks return reversal without business mutation');
 const opening=await call('warehouse','/api/inventory/opening-stock');report.activation=opening.activation;check(opening.activation.status==='LOCKED'||opening.activation.state==='LOCKED','first formal posting locks opening',opening.activation);
 await call('warehouse','/api/inventory/opening-stock','PUT',{...p.opening,lines:p.opening.lines.map(x=>({...x,remark:'locked attempt'}))},409);stock('locked opening refusal',9,4);
}
async function sales(){
 let order=p.bills.salesOrder,notice=p.bills.delivery,out=p.bills.salesOut;
 if(!p.bills.salesReturn){
 const h={...head,customerCode:p.codes.customer};const orderNew=await draft('sales','salesOrder','/api/sales-orders',{...h,lines:[line(p.codes.fg,3)]});stock('sales order draft',9,4);await audit('sales','/api/sales-orders',orderNew);
 const noticeNew=await draft('sales','delivery','/api/delivery-notices',{...h,sourceOrderNo:orderNew,lines:[line(p.codes.fg,3,{sourceOrderNo:orderNew,sourceLineNo:1})]});await audit('sales','/api/delivery-notices',noticeNew);
 const before=observe('delivery reserved inventory');const fg=before.balances.find(x=>x.code===p.codes.fg);check(Number(fg.onHand)===4&&Number(fg.reserved)===3&&Number(fg.available)===1,'delivery reservation 4 onhand/3 reserved/1 available',fg);
 const outNew=await draft('sales','salesOut','/api/sales-outs',{...h,sourceOrderNo:noticeNew,lines:[line(p.codes.fg,3,{sourceOrderNo:noticeNew,sourceLineNo:1,sourceDeliveryNoticeNo:noticeNew,sourceDeliveryLineNo:1})]});const draftObs=observe('sales out draft');check(JSON.stringify(draftObs.balances)===JSON.stringify(before.balances)&&JSON.stringify(draftObs.transactions)===JSON.stringify(before.transactions),'sales out draft preserves balances and ledger');await audit('sales','/api/sales-outs',outNew);stock('sales out posted',9,1);
 }
 order=p.bills.salesOrder;notice=p.bills.delivery;out=p.bills.salesOut;
 const ret=await draft('sales','salesReturn','/api/sales-returns',{billDate:date,remark:r.runId,lines:[{sourceOutNo:out,sourceLineNo:1,qty:1,lineRemark:r.runId}]});stock('sales return draft',9,1);await audit('sales','/api/sales-returns',ret);stock('sales return posted',9,2);
 report.salesFinal={order:await call('sales','/api/sales-orders/'+order),delivery:await call('sales','/api/delivery-notices/'+notice),out:await call('sales','/api/sales-outs/'+out),return:await call('sales','/api/sales-returns/'+ret)};
 check(report.salesFinal.out.lines[0].sourceOrderNo===order&&report.salesFinal.out.lines[0].sourceDeliveryNoticeNo===notice,'out retains exact order and delivery lineage',report.salesFinal.out.lines[0]);
 check(report.salesFinal.return.lines[0].sourceOutNo===out,'sales return exact out lineage',report.salesFinal.return.lines[0]);
}
async function count(){
 const no=p.bills.count,ep='/api/stock-counts/';let d=await call('warehouse',ep+no);report.staleCount=d;const before=stock('before stale count audit',9,2);
 await call('warehouse',ep+no+'/audit','POST',cas(d),409);const after=stock('stale count refusal',9,2);check(JSON.stringify(before.balances)===JSON.stringify(after.balances)&&JSON.stringify(before.transactions)===JSON.stringify(after.transactions),'stale baseline rejected with stock unchanged');
 const preview=await call('warehouse',ep+no+'/recount-preview','POST',cas(d));report.recountPreview=preview;check(preview.lines.length===1&&Number(preview.lines[0].candidate.systemQty)===9,'recount previews latest system qty 9');
 await call('warehouse',ep+no+'/recount','POST',{...cas(d),lines:[{lineId:preview.lines[0].lineId,candidate:preview.lines[0].candidate,countedQty:7}]});d=await call('warehouse',ep+no);report.recountFinal=d;check(Number(d.lines[0].systemQty)===9&&Number(d.lines[0].countedQty??d.lines[0].qty)===7,'recount persists latest baseline9/manual7',d.lines[0]);
 await call('warehouse',ep+no+'/audit','POST',cas(d));stock('count audit only adjustment draft',9,2);
 const child='PK-'+no;p.bills.countLoss=child;await save();const loss=await call('warehouse','/api/stock-count-losses/'+child);report.countLoss=loss;await call('warehouse','/api/stock-count-losses/'+child+'/audit','POST',cas(loss));stock('count loss audit',7,2);
}
async function production(){
 if(!p.bills.completion){
 const bom=p.codes.bom;if(!p.bomCreated){await call('masterdata','/api/production/boms','POST',{code:bom,productCode:p.codes.fg,qty:1,lines:[{materialCode:p.codes.raw,qty:2,issueWarehouseCode:p.warehouse}]});p.bomCreated=true;await save();await call('masterdata','/api/production/boms/'+bom+'/audit','POST');}
 if(!p.bills.plan){const v=await call('production','/api/production/plans','POST',{sourceType:'SELF',lines:[{productCode:p.codes.fg,bomCode:bom,warehouseCode:p.warehouse,departmentCode:p.department,qty:4,planDeliveryDate:date,expandMultilevelTasks:false,generatePurchaseRequisition:false}]});p.bills.plan=v.billNo;await save();}
 const plan=p.bills.plan;await audit('production','/api/production/plans',plan);
 if(!p.bills.task){const v=await call('production','/api/production/plans/'+plan+'/push-down','POST');report.pushDown=v;const tasks=v.productionTasks??v.result?.productionTasks;check(tasks?.length===1,'one root task and no extra production tasks',v);p.bills.task=tasks[0].taskNo??tasks[0].billNo;check(!!p.bills.task,'pushdown actual task number');await save();}
 const task=p.bills.task;await audit('production','/api/production/tasks',task);
 if(!p.bills.issue){const v=await call('production','/api/production/tasks/'+task+'/issue','POST',{materialWarehouseCode:p.warehouse});report.issuePush=v;p.bills.issue=v.billNo;check(!!p.bills.issue,'material issue created');await save();}
 const issue=p.bills.issue;await call('production','/api/production/material-issues/draft','POST',{billNo:issue,sourceOrderNo:task,materialWarehouseCode:p.warehouse,lines:[{lineNo:1,sourceLineNo:1,productCode:p.codes.raw,warehouseCode:p.warehouse,qty:6}]});
 const reopened=await call('production','/api/production/material-issues/'+issue);report.partialIssueReopen=reopened;check(reopened.lines.length===1&&Number(reopened.lines[0].qty)===6,'partial issue saved/reopened quantity6');stock('partial issue draft',7,2);await audit('production','/api/production/material-issues',issue);stock('partial issue audit',1,2);
 const completion=await draft('production','completion','/api/production/product-ins',{sourceOrderNo:task,qty:2,remark:r.runId,lines:[{lineNo:1,productCode:p.codes.fg,warehouseCode:p.warehouse,qty:2,unitPrice:10,lineRemark:r.runId}]});stock('partial completion draft',1,2);await audit('production','/api/production/product-ins',completion);stock('partial completion audit',1,4);
 }
 const plan=p.bills.plan,task=p.bills.task,issue=p.bills.issue;
 if(!p.productionReturnPosted){
 const preview=await call('production','/api/production/material-returns/preview?sourceIssueNo='+encodeURIComponent(issue));report.returnPreview=preview;const rows=preview.lines.filter(x=>x.sourceOrderNo===issue&&x.productCode===p.codes.raw&&x.warehouseCode===p.warehouse&&Number(x.sourceLineNo)===1);check(rows.length===1,'unique eligible return source exact issue/product/warehouse/line');const source=rows[0],issueId=source.sourceIssueLineId;check(typeof issueId==='string'&&Number(source.minimumRetainedQty)===4&&Number(source.remainingQty)===2,'return preview exact UUID/minimum retained4/returnable2',source);
 const ret=await draft('production','materialReturn','/api/production/material-returns',{sourceOrderNo:issue,billDate:date,remark:r.runId,lines:[{sourceIssueLineId:issueId,productCode:p.codes.raw,warehouseCode:p.warehouse,qty:2,lineRemark:r.runId}]});stock('material return draft',1,4);await audit('production','/api/production/material-returns',ret);stock('material return audit',3,4);
 p.productionReturnPosted=true;await save();}
 const ret=p.bills.materialReturn;report.productionFinal={task:await call('production','/api/production/tasks/'+task),return:await call('production','/api/production/material-returns/'+ret)};
 const query=new URLSearchParams({analysisMode:'TASK',view:'header',keyword:p.codes.raw,page:'1',pageSize:'100'});const kit=await call('production','/api/lists/kit-analysis-list?'+query);report.kit=kit;const row=kit.rows.find(x=>x.materialCode===p.codes.raw&&x.issueWarehouseCode===p.warehouse);check(!!row,'owned RAW kit header',kit);
 for(const [k,v]of Object.entries({requiredQty:8,netIssuedQty:4,unissuedQty:4,availableQty:3,shortageQty:1}))check(Number(row[k])===v,'net kit '+k+'='+v,row);
 const details=await call('production','/api/lists/kit-analysis-list?'+new URLSearchParams({analysisMode:'TASK',view:'detail',page:'1',pageSize:'100',columnFilters:JSON.stringify({groupId:{operator:'等于',value:row.groupId}})}));report.kitSources=details;check(details.rows.length===1&&details.rows[0].taskNo===task&&details.rows[0].planNo===plan,'net demand exact root task and plan lineage',details);
}
async function permissions(){
 const before=stock('before permissions',3,4);report.matrix=[];
 const domains=[['purchase','/api/purchase-orders/','purchaseOrder'],['sales','/api/sales-orders/','salesOrder'],['warehouse','/api/stock-counts/','count'],['production','/api/production/tasks/','task']];
 for(const [d,ep,key]of domains){await call(d,ep+p.bills[key]);const other=d==='purchase'?'sales':'purchase';await call(other,ep+p.bills[key],'GET',undefined,403);await call(other,d==='production'?ep.slice(0,-1):ep+'draft','POST',{},403);await call('empty',ep+p.bills[key],'GET',undefined,403);report.matrix.push({duty:d,ownRead:200,otherDuty:other,otherRead:403,otherCreate:403,emptyRead:403});}
 await call('masterdata','/api/lists/product-master-list?keyword='+p.codes.raw);await call('purchase','/api/master-data/product','POST',{code:p.codes.raw},403);await call('empty','/api/master-data/product','POST',{code:p.codes.raw},403);await call('empty','/api/inventory/opening-stock','GET',undefined,403);await call('production','/api/system/role-permissions','GET',undefined,403);
 for(const [d,ep,key]of domains)await call('admin',ep+p.bills[key]);
 const after=stock('after permissions',3,4);check(JSON.stringify(before)===JSON.stringify(after),'all denied reads/writes preserve business counts, stock and ledger');
 const f=p.products.raw;const body={code:f.code,name:f.name,spec:'A224 in-use metadata',category:'零配件',unit:'件',defaultWarehouseCode:p.warehouse,defaultWorkshop:p.department,isPurchase:true,isSale:false,isInventory:true,isProduce:false,status:'启用'};
 const current=(await call('masterdata','/api/lists/product-master-list?keyword='+p.codes.raw+'&page=1&pageSize=100')).rows.find(x=>x.code===p.codes.raw);const v=await call('masterdata','/api/master-data/product/'+p.codes.raw,'PATCH',{version:Number(current.version),changes:{purchasePrice:'11.00'}});report.inUseMaterialEdit=v;await call('masterdata','/api/master-data/product/'+p.codes.raw,'PATCH',{version:Number(v.version),changes:{isPurchase:false}},409);const afterEdit=stock('in-use material noncritical edit',3,4);check(JSON.stringify(afterEdit.balances)===JSON.stringify(after.balances)&&JSON.stringify(afterEdit.transactions)===JSON.stringify(after.transactions),'in-use audited material reference price update preserves stock and ledger');
}
async function capture(page,name){const file=path.join(directory,name+'.png');await page.screenshot({path:file,fullPage:true,mask:[page.locator('input[type=password]')]});report.screenshots.push({name:name+'.png',sha256:createHash('sha256').update(await readFile(file)).digest('hex')});await save();}
async function uiList(duty,module,id,no,name){
 const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});contexts.push(context);
 const state=await clients[duty].storageState();await context.addCookies(state.cookies);
 await context.route('**/*',route=>{const u=new URL(route.request().url());return [api,front].includes(u.origin)?route.continue():route.abort();});
 const page=await context.newPage();page.setDefaultTimeout(20000);await page.goto(front,{waitUntil:'networkidle'});await page.getByTestId('content-area').waitFor();await page.getByTestId('module-'+module).hover();await page.getByTestId('query-'+id).click();const listId=id+'-list';const panel=page.getByTestId('list-page-'+listId);await panel.waitFor();
 const pending=page.waitForResponse(q=>new URL(q.url()).pathname==='/api/lists/'+listId&&new URL(q.url()).searchParams.get('keyword')===no);
 await panel.getByTestId('list-keyword').fill(no);await panel.getByTestId('list-keyword').press('Enter');const response=await pending;check(response.status()===200,'browser exact bill list '+no);const body=await response.json();check(body.rows.some(x=>x.billNo===no),'visible list has own chain bill '+no);await panel.getByTestId('open-document-'+no).waitFor();await capture(page,name+'-list');const prefixes={'purchase-order-form':'purchase','purchase-in-form':'purchase-in','sales-return-form':'sales-return','stock-count-form':'stock-count','material-return-form':'material-return','material-issue-form':'material-issue','product-in-form':'product-in'};const prefix=prefixes[id];check(!!prefix,'explicit document prefix');await panel.getByTestId('open-document-'+no).click();await page.getByTestId(prefix+'-bill-no').waitFor();await page.waitForFunction(({prefix,no,code})=>document.querySelector(`[data-testid="${prefix}-bill-no"]`)?.value===no&&document.querySelector(`[data-testid="${prefix}-line-product"]`)?.value===code,{prefix,no,code:['sales-return-form','product-in-form'].includes(id)?p.codes.fg:p.codes.raw});const expectedQty={'purchase-order-form':5,'purchase-in-form':2,'sales-return-form':1,'stock-count-form':7,'material-return-form':2,'material-issue-form':6,'product-in-form':2}[id];check(Number(await page.getByTestId(prefix+'-line-qty').inputValue())===expectedQty,'reopened browser exact persisted quantity '+expectedQty);check(await page.getByTestId(prefix+'-bill-no').inputValue()===no,'reopened browser document exact bill '+no);await capture(page,name+'-document');await context.close();
}
async function browserStage(){
 const before=stock('before UI',3,4);browser=await chromium.launch({channel:'chromium',headless:true});
 await uiList('purchase','采购管理','purchase-order-form',p.bills.purchaseOrder,'purchase');
 await uiList('purchase','采购管理','purchase-in-form',p.bills.purchaseReplenish,'replenishment');
 await uiList('sales','销售管理','sales-return-form',p.bills.salesReturn,'sales-return');
 await uiList('warehouse','库存管理','stock-count-form',p.bills.count,'count');
 await uiList('production','生产管理','material-issue-form',p.bills.issue,'partial-issue');
 await uiList('production','生产管理','product-in-form',p.bills.completion,'partial-completion');
 await uiList('production','生产管理','material-return-form',p.bills.materialReturn,'material-return');
 const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});contexts.push(context);await context.route('**/*',route=>[api,front].includes(new URL(route.request().url()).origin)?route.continue():route.abort());await context.addCookies((await clients.production.storageState()).cookies);const page=await context.newPage();await page.goto(front,{waitUntil:'networkidle'});await page.getByTestId('module-生产管理').hover();await page.getByTestId('query-kit-analysis-list').click();const panel=page.getByTestId('list-page-kit-analysis-list');await panel.waitFor();const row=panel.locator('tbody tr').filter({hasText:p.codes.raw});await row.waitFor();for(const [k,v]of Object.entries({requiredQty:8,netIssuedQty:4,unissuedQty:4,availableQty:3,shortageQty:1}))check(Number((await row.getByTestId('kit-quantity-'+k).innerText()).replaceAll(',',''))===v,'browser kit '+k+'='+v);await capture(page,'net-kit');await row.getByTestId('kit-demand-sources-open').click();await page.getByTestId('kit-demand-sources-dialog').waitFor();await page.getByTestId('kit-demand-sources-table').locator('tbody tr').filter({hasText:p.bills.task}).waitFor();check((await page.getByTestId('kit-demand-sources-dialog').innerText()).includes(p.bills.task),'browser source dialog exact task');await capture(page,'net-kit-source');await context.close();const after=stock('after UI',3,4);check(JSON.stringify(before)===JSON.stringify(after),'business UI reads preserve stock/ledger/business counts');
}
try{
 for(const duty of Object.keys(users))await login(duty);
 await ({initial,purchase,sales,count,production,permissions,browser:browserStage}[stage])();p.completed.push(stage);report.ok=true;
}catch(e){report.error=redact(e.stack);}
finally{
 for(const context of contexts)await context.close().catch(()=>{});if(browser)await browser.close();
 for(const [d,c]of Object.entries(clients)){try{await call(d,'/api/system/logout','POST',{});}catch(e){report.logoutError=redact(e.message);report.ok=false;}await c.dispose();}
 report.completedAt=new Date().toISOString();await save();console.log(JSON.stringify({stage,attempt,ok:report.ok,requests:report.requests.length,assertions:report.assertions.length,screenshots:report.screenshots.length,error:report.error?.split('\n')[0]}));
}
if(!report.ok)process.exitCode=1;

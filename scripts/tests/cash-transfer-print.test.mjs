import { formatOutputFilename, sanitizeOutputFilename } from "../../frontend/src/services/outputPipeline.ts"
import { outputFixture, signIn } from "./output-fixture.mjs"
import { permissionModules } from "./permission-fixture.mjs"
import { assertSharedDialog } from "./dialog-contract.mjs"
import { formatDecimal } from "../../frontend/src/shared/ui-constitution/numberFormat.ts";
import { dateAllowed, headerOrder, todayIn } from "../../frontend/src/app/documentHeader.ts";
import { printColumnLabel } from "../../frontend/src/app/displayMode.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const read = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
function execute(source, bindings) {
  const body = stripTypeScriptTypes("(() => {" + source + "\n})()");
  return Function(...Object.keys(bindings), "return " + body)(...Object.values(bindings));
}

function transfer(reply) {
  const source = read("modules/finance/CashTransferForm.vue").split('<script setup lang="ts">')[1]
    .split("</script>")[0].replace(/^import .*$/gm, "");
  const calls = [], events = [];
  const noop = () => {};
  const state = execute(source + "\nreturn { save, audit, reverse, accounts, form, message, validationAttempt };", {
    ...permissionModules(()=>({hasPermission:()=>true}))["../../../shared/standards/permissions/usePermission"],
    defineProps: () => ({ hasPermission: () => true }), defineEmits: () => event => events.push(event),
    ref: value => ({ value }), reactive: value => value, computed: fn => ({ get value() { return fn(); } }),
    provide:noop, rememberForm:noop, dateAllowed, useSessionStore: ()=>({minimumDate:{},accountToday:{value:"2026-12-28"}}), watch: noop, onMounted: noop, onBeforeUnmount: noop, defineExpose: noop,
    fetch: async (url, init) => {
      if (init.body) calls.push(JSON.parse(init.body));
      return reply(url, init);
    }
  });
  state.accounts.value = ["a","b"].map(id => ({ id, currency: "CNY" }));
  Object.assign(state.form, { billNo: "Z1", version: 7, sourceAccountId: "a", targetAccountId: "b", amount: "13", remark: "未保存" });
  return { state, calls, events };
}

test("转账提交已加载版本，409 保留输入且不清除脏状态", async () => {
  const { state, calls, events } = transfer(() => Response.json({}, { status: 409 }));
  state.form.amount = "-1";
  await state.save();
  await state.save();
  assert.equal(state.validationAttempt.value,2);
  assert.match(state.message.value,/金额不能小于/);
  state.form.amount = "13";
  const before = { ...state.form };
  await state.save();
  assert.deepEqual(calls.map(call => call.expectedVersion), [7]);
  assert.deepEqual(state.form, before);
  assert.deepEqual(events, []);
  assert.match(state.message.value, /冲突.*保留/);
});

test("打印首选当前角色默认，其次公共默认，排除其他角色", () => {
  const source = read("app/App.vue").match(/function preferredPrintTemplate\([\s\S]*?\n}/)[0];
  const pick = execute(source + "\nreturn preferredPrintTemplate;", { session: { userRoleCode: { value: "SALES" } } });
  const [admin, shared, sales] = ["ADMIN", "", "SALES"].map(roleCode => ({ roleCode, isDefault: true }));
  assert.equal(pick([admin, shared, sales]), sales);
  assert.equal(pick([admin, shared, { ...sales, isDefault: false }]), shared);
  assert.equal(pick([admin]), undefined);
});

test("连续保存、审核及反审核每次提交最新版本", async () => {
  let version = 7, status = "DRAFT";
  const { state, calls } = transfer((url, init) => {
    if (init.method === "POST") {
      version++;
      status = url.endsWith("/audit") ? "AUDITED" : "DRAFT";
      return Response.json({ billNo: "Z1", version, status });
    }
    return Response.json({ document: { ...state.form, version, status } });
  });
  await state.save();
  await state.save();
  await state.audit();
  await state.reverse();
  assert.deepEqual(calls.map(row => row.expectedVersion), [7, 8, 9, 10]);
  assert.equal(state.form.version, 11);
});

test("锁和业务冲突保留输入及原文，登录和权限错误脱敏", async () => {
  for (const [status, message] of [[423, "他人持锁"], [409, "资金账户不存在"], [409, "请重新选择账套"],
    [409, "只允许同币种账户"], [401, "SECRET"], [403, "finance.cash_transfer.audit"], [400, "  "]]) {
    const { state, events } = transfer(() => Response.json({ message }, { status }));
    const before = { ...state.form };
    await state.save();
    assert.deepEqual(state.form, before);
    assert.deepEqual(events, []);
    if ([409, 423].includes(status)) assert.equal(state.message.value, message);
    else assert.match(state.message.value, /^(登录已失效|当前用户无权|资金转账处理失败)/);
    assert.doesNotMatch(state.message.value, /SECRET|finance\./);
  }
});

test("管理页动态角色含当前及已选角色，仅角色模板与空单据切换不串单", () => {
  const app = read("app/App.vue");
  const code = app.slice(app.indexOf("const enabledPrintRoles ="), app.indexOf("const currentDocumentTemplates ="))
    + app.match(/function preferredPrintTemplate\([\s\S]*?\n}/)[0]
    + app.slice(app.indexOf("function selectPrintTemplate("), app.indexOf("let printSaveEpoch ="));
  const printTemplateForm = { documentType: "old", companyName: "Old", roleCode: "OLD", headerNote: "Old" };
  const defaults = { templateCode: "STANDARD", roleCode: "", companyName: "", headerNote: "", footerNote: "" };
  const ref = value => ({ value });
  const manager = ref(true);
  const state = execute(code + "\nreturn { enabledPrintRoles, printRoleOptions, selectPrintTemplate };", {
    printSaveEpoch: 0, ref, roleChoices, computed: fn => ({ get value() { return fn(); } }), printTemplateForm,
    session: { userRoleCode: ref("MGR") }, defaultPrintTemplateForm: defaults,
    canManagePrintTemplates: manager, printTemplateMessage: ref(""), printTemplateEdited: ref(true),
    printTemplateDocumentTypes: [{documentType: "sales-order"}, {documentType: "sales-out"}],
    printTemplates: ref([{ ...defaults, documentType: "sales-order", roleCode: "SALES", companyName: "Sales", templateCode: "S" }])
  });
  state.enabledPrintRoles.value = [{code:"SALES",name:"销售组"}];
  assert.deepEqual(state.printRoleOptions.value, [{code:"SALES",label:"销售组"}]);
  state.selectPrintTemplate("sales-order");
  assert.equal(printTemplateForm.templateCode, "S");
  assert.equal(printTemplateForm.companyName, "Sales");
  printTemplateForm.headerNote = "UNSAVED";
  state.selectPrintTemplate("sales-out");
  assert.equal(printTemplateForm.documentType, "sales-out");
  for (const [key,value] of Object.entries(defaults)) assert.equal(printTemplateForm[key], value);
  manager.value = false;
  state.selectPrintTemplate("sales-order");
  assert.equal(printTemplateForm.templateCode, "STANDARD");
});

test("转账忽略 HTML 与英文错误状态，使用安全原因或中文兜底", async () => {
  for (const [body, expected] of [
    [{ message: "<b>错误</b>", reason: "账户已停用", error: "Conflict" }, "账户已停用"],
    [{ message: "  ", reason: "<html>服务异常</html>", error: "Bad Request" }, "资金转账处理失败，请刷新单据后重试。"]
  ]) {
    const { state } = transfer(() => Response.json(body, { status: 400 }));
    await state.save();
    assert.equal(state.message.value, expected);
  }
});

test("模板监听在权限声明后同步初始化，切账套或角色清空并拒绝迟到响应", async () => {
  const app = read("app/App.vue");
  const types = read("app/documentModel.ts").split("export const printTemplateDocumentTypes = [")[1].split("];")[0];
  assert.deepEqual([...types.matchAll(/documentType: "([^"]+)"/g)].map(m => m[1]).sort(),
    "sales-quote sales-order delivery-notice sales-out sales-return purchase-requisition purchase-order purchase-in purchase-return other-stock-in other-stock-out stock-transfer stock-count-loss material-issue material-return product-in production-plan production-task material-scrap outsourcing-work-order outsourcing-material-issue outsourcing-receipt outsourcing-return outsourcing-scrap".split(" ").sort());
  const registry = read("../../backend/src/main/java/com/bld/erp/reports/application/PrintRegistry.java").split("private final List<Entry> entries = List.of(")[1].split("\n    );")[0];
  assert.deepEqual([...types.matchAll(/documentType: "([^"]+)", documentTitle: "([^"]+)"/g)].map(m=>m.slice(1)),
    [...registry.matchAll(/(?:trade|trace|new Entry)\("([^"]+)", "([^"]+)"/g)].map(m=>m.slice(1)));
  assert.equal(JSON.parse(read("../../config/feature-delivery-status.json")).features.find(f=>f.id==="F103").exposure,"published");
  const standard = read("components/StandardDocument.vue");
  assert.match(standard, /DocumentPrintPreviewDialog v-if="previewOpen && printTarget && canOutput && showPrint"/);
  assert.match(read("components/DocumentForm.vue"), /:print-target="printType/);
  for (const dir of ["sales","purchase","inventory","production","outsourcing"]) {
    const base = "modules/"+dir+"/";
    const files = readdirSync(new URL("../../frontend/src/"+base,import.meta.url),{recursive:true});
    const forms = files.filter(file=>file.endsWith("Form.vue")).map(file=>read(base+file)).join("\n");
    for (const [,type] of types.matchAll(/documentType: "([^"]+)"/g)) {
      const category = type.startsWith("outsourcing-") ? "outsourcing" : type.startsWith("purchase-") ? "purchase"
        : /^(sales-|delivery-)/.test(type) ? "sales" : /^(other-|stock-)/.test(type) ? "inventory" : "production";
      if (category!==dir || ["purchase-order","sales-out","material-issue"].includes(type)) continue;
      assert.ok(forms.includes('print-type="'+type+'"') || forms.includes("type:'"+type+"'")
        || (dir==="outsourcing" && forms.includes("type:printTypes[kind]") && forms.includes('"'+type+'"'))
        || (type==="stock-count-loss" && forms.includes("variant === 'loss' ? 'stock-count-loss' : undefined")), type);
    }
  }
  assert.match(read("modules/inventory/stock-count/StockCountForm.vue"), /variant === 'loss' && document.canOutput/);
  const api = read("services/documentApi.ts");
  const client = api.slice(api.indexOf("function queryString("),api.indexOf("async function templateRequest")) + api.slice(api.indexOf("async function getDocumentPrintData("),api.indexOf("export async function fetchPrintTemplates("))
    + api.slice(api.indexOf("async function callDocument("),api.indexOf("async function callDocumentLock("))
    + api.slice(api.indexOf("async function documentError("),api.indexOf("function normalizeDocumentDetail("));
  const {signal} = new AbortController();
  const callsSeen = [];
  const replies = [Response.json({}),Response.json({header:{billNo:"S"}}),
    Response.json({message:" Failed to convert value of type java.lang.String "},{status:400})];
  const getData = execute(client + "\nreturn getDocumentPrintData;", {printColumnLabel,
    useSessionStore:()=>({accountSetId:{value:"ACCOUNT"}}),
    fetch:async (url,init)=>{callsSeen.push({url,init});return replies.shift();}
  });
  assert.equal((await getData("sales-order","S","OWN&bad",signal)).ok,false);
  assert.match(callsSeen[0].url,/OWN%26bad$/);
  assert.equal(callsSeen[0].init.headers["X-Account-Set-Id"],"ACCOUNT");
  assert.equal(callsSeen[0].init.signal,signal);
  assert.equal((await getData("sales-order","S")).data.header.billNo,"S");
  assert.doesNotMatch((await getData("sales-order","S")).message,/convert|java/);
  const actions = api.slice(api.indexOf("async function templateRequest"),api.indexOf("export interface PrintTemplateConfig"))
    .replaceAll("export function", "function");
  const governance = execute(actions + client + "\nreturn {clonePrintTemplate,savePrintDraft,publishPrintTemplate,setPrintDefault,printRevisions,getPrintSampleData};", {printColumnLabel,
    useSessionStore:()=>({accountSetId:{value:"ACCOUNT"}}),
    fetch:async (url,init)=>{callsSeen.push({url,init});return Response.json({});}
  });
  await governance.clonePrintTemplate("sales-order",{templateCode:"COPY"},signal);
  await governance.savePrintDraft("sales-order","COPY",{expectedVersion:1,layout:{}},signal);
  await governance.publishPrintTemplate("sales-order","COPY",{expectedVersion:2},signal);
  await governance.setPrintDefault("sales-order",{templateCode:"BUILTIN_STANDARD"},signal);
  await governance.printRevisions("sales-order","COPY",1,signal);
  await governance.getPrintSampleData("sales-order",{stage:"draft",templateCode:"COPY"},signal);
  assert.deepEqual(callsSeen.slice(-6).map(r=>r.init.method),["POST","PUT","POST","POST","GET","GET"]);
  for (const {init} of callsSeen.slice(-6)) {
    assert.equal(init.signal,signal);
    assert.equal(init.headers["X-Account-Set-Id"],"ACCOUNT");
    if (init.body) assert.equal(init.headers["Content-Type"],"application/json");
  }
  const saves = app.slice(app.indexOf("let printSaveEpoch ="), app.indexOf("function upsertPrintTemplate("));
  assert.doesNotMatch(saves, /querySelector|syncPrintTemplateTextInputs/);
  const controls = [...app.matchAll(/<(?:input|select|textarea) v-model(?:[.]number)?="printTemplateForm[.](\w+)"[^>]*>/g)]
    .filter(([,name]) => !["documentType","templateCode"].includes(name));
  assert.deepEqual(controls.map(([,name])=>name),["roleCode","templateName","isDefault"]);
  const designer = read("modules/print/PrintTemplateDesigner.vue");
  const dialog = read("modules/print/DocumentPrintPreviewDialog.vue");
  const v2Editor = read("modules/print/PrintLayoutEditor.vue");
  assert.match(designer, /in printModes\(form.documentType\)/);
  assert.match(v2Editor, /in printModes\(l.documentType\)/);
  assert.match(dialog, /in printModes\(type\)/);
  for (const file of [designer, v2Editor, dialog]) assert.doesNotMatch(file, /我方|对方|商品编码|产品名称/);
  for (const file of [designer, dialog, read("modules/print/PrintSettingsView.vue")]) assert.match(file, /<FeedbackToast /);
  assert.match(designer, /<fieldset[^>]+form.isBuiltin[^>]+@input="edited" @change="edited"/);
  for (const field of ["page.size","page.orientation","page.marginMm[i]","page.copies","header.companyName",
    "header.headerNote","footer.footerNote","signatures.visible","signatures.showSeal","codeMode","table.repeatHead"])
    assert.ok(designer.includes('="layout.'+field+'"'));
  for (const source of [designer,dialog]) {
    assert.match(source,/request\?\.abort/);
    assert.match(source,/signal.aborted/);
    assert.match(source,/<PrintRenderer /);
  }
  assert.match(dialog,/capability[.]supportsDisplayMode/);
  assert.match(dialog,/if \(!trade.value\) requested="OWN"/);
  assert.match(dialog,/stage:"published"/);
  assert.match(dialog,/t.enabled/);
  assert.match(dialog,/session.permissionCodes/);
  const identity = {billNo:"SO1",type:"sales-out",version:"0:DRAFT"};
  const auth = {masterDataSessionKey:{value:"user"},accountSetId:{value:"id"},
    accountSetCode:{value:"FIRST"},userRoleCode:{value:"role"},permissionCodes:{value:["sales.out.read","other"]}};
  let refresh, closed=0;
  execute(dialog.slice(dialog.indexOf("watch(() =>"),dialog.indexOf("onDeactivated(close)")),{
    props:identity,session:auth,close:()=>closed++,
    watch(read,close,options) {
      assert.equal(options.flush,"sync");
      let prior=read();
      refresh=()=>{ const next=read(); if (!Object.is(prior,next)) close(); prior=next; };
    }
  });
  auth.permissionCodes.value=[...auth.permissionCodes.value];
  refresh();
  auth.permissionCodes.value=["other","sales.out.read"];
  refresh();
  assert.equal(closed,0);
  auth.permissionCodes.value=["other"];
  refresh();
  assert.equal(closed,1);
  for (const key of ["masterDataSessionKey","accountSetId","accountSetCode","userRoleCode"]) {
    auth[key].value+="2";
    refresh();
  }
  identity.version="1:AUDITED";
  refresh();
  identity.billNo="SO2";
  refresh();
  assert.equal(closed,7);
  assert.match(designer,/no && props.canRead/);
  const folder = new URL("../../frontend/src/modules/print/",import.meta.url);
  for (const file of readdirSync(folder,{recursive:true,withFileTypes:true})) if (file.isFile())
    assert.doesNotMatch(readFileSync(file.parentPath+"/"+file.name,"utf8"),
      /v-html|innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc/,file.name);
  const bridge = read("modules/print/printBridge.ts").replace(/^import .*$/gm,"").replace(/^const stylesheet = .*$/m,'const stylesheet="local";').replace("export function","function");
  for (const scenario of ["afterprint","timeout","pagehide","unmount","switching","fonts","waiting","style","throw"]) {
    const host={querySelectorAll:()=>[]};
    const link=new EventTarget(), target=new EventTarget(), win=new EventTarget();
    let timer,removed=0,focused=0,printed=0;
    const results=[];
    win.setTimeout=fn=>{timer=fn;return 1;};
    win.clearTimeout=()=>{timer=null;};
    target.document={head:{append(){}},createElement:()=>link,fonts:{get ready(){
      if(scenario==="fonts") return Promise.reject(Error());
      if(scenario==="waiting") return new Promise(()=>{});
      return Promise.resolve();
    }}};
    target.focus=()=>focused++;
    target.print=()=>{printed++;if(scenario==="throw")throw Error();};
    const frame={style:{},contentWindow:target,remove(){removed++;}};
    const fixture=outputFixture({window:win});
    const print=execute(bridge+"\nreturn printSheets;",{...fixture,window:win,document:{body:{append(){}},createElement:()=>frame}});
    const cancel=print(host,x=>results.push(x));
    print(host,()=>assert.fail("duplicate"));
    if(scenario==="switching") fixture.fixtureSession.workspaceSwitching.value=true;
    link.dispatchEvent(new Event(scenario==="style"?"error":"load"));
    await new Promise(resolve=>setImmediate(resolve));
    if(scenario==="afterprint")target.dispatchEvent(new Event("afterprint"));
    if(scenario==="pagehide")win.dispatchEvent(new Event("pagehide"));
    if(scenario==="unmount")cancel();
    if(["timeout","waiting"].includes(scenario))timer();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(timer,null);
    assert.equal(removed,1);
    assert.deepEqual(results,[scenario!=="afterprint"]);
    assert.equal(printed,["fonts","waiting","style","switching"].includes(scenario)?0:1);
    assert.equal(focused,printed);
    cancel();
    assert.equal(removed,1);
  }
  for(const overflow of [true,false]) {
    const target=new EventTarget(),link=new EventTarget(),style={};
    target.document={head:{append(){}},createElement:k=>k==="style"?style:link,fonts:{ready:Promise.resolve()},
      querySelectorAll:()=>overflow?[{querySelector:()=>({clientWidth:50,scrollWidth:60})}]:[]};
    const doc={title:"ERP",body:{append(){}},createElement:()=>({style:{},contentWindow:target,remove(){}})};
    const win=Object.assign(new EventTarget(),{setTimeout,clearTimeout});
    const print=execute(bridge+"\nreturn printSheets;",{...outputFixture({window:win,document:doc}),window:win,document:doc});
    let printed=false;
    target.focus=()=>{};
    target.print=()=>{printed=doc.title===target.document.title && doc.title==="订单.pdf";target.dispatchEvent(new Event("afterprint"));};
    const result=new Promise(resolve=>print({querySelectorAll:()=>[]},(failed,reason)=>resolve({failed,reason}),
      {width:241,height:140,title:"订单.pdf"}));
    link.dispatchEvent(new Event("load"));
    assert.deepEqual(await result,{failed:overflow,reason:overflow?"打印版面溢出":undefined});
    assert.equal(style.textContent,"@page { size: 241mm 140mm; margin: 0; }");
    assert.equal(printed,!overflow);
    assert.equal(doc.title,"ERP");
  }
  const actionSource=app.slice(app.indexOf("function templateFailure("),app.indexOf("async function loadPrintTemplates("));
  for(const action of ["archive","rename"]) for(const scenario of ["account","version","refresh"]) {
    const row={documentType:"purchase-order",templateCode:"T",version:1}, rows=[row];
    const printTemplates={value:rows},printTemplateMessage={};
    const mutation=async()=>({ok:scenario==="refresh",status:409,accountConflict:scenario==="account"});
    const runAction=execute(actionSource+"\nreturn templateAction;",{printBusy:{},printTemplateEdited:{},printDesigning:{},
      printLoadEpoch:1,session:{accountSetId:{value:"A"}},accountSetSwitching:{value:false},
      canManagePrintTemplates:{value:true},activeEntryId:{value:"print-template-settings"},
      printTemplates,printTemplateMessage,appFeedback:{confirm:async()=>true},selectPrintTemplate(){},beginTemplateSave:()=>({current:()=>true,finish(){}}),
      renamePrintTemplate:mutation,archivePrintTemplate:mutation,fetchPrintTemplates:async()=>({ok:false})});
    await runAction(action,row,"改名");
    assert.equal(printTemplates.value,rows);
    assert.match(printTemplateMessage.value,{account:/账套已切换/,version:/模板版本或状态冲突/,refresh:/操作已完成，列表刷新失败/}[scenario]);
  }
  const src = read("modules/print/printPagination.ts").replace(/^import .*$/gm,"").replaceAll("export function","function").replace("export const widthWarning","const widthWarning");
  const {paginate,paperBox,normalizeColumnWidths,validateDraftLayoutLocally:validate} =
    execute(src+"\nreturn {paginate,paperBox,normalizeColumnWidths,validateDraftLayoutLocally}",{printColumnLabel,formatDecimal});
  const layout = {
    page:{size:"A4",orientation:"PORTRAIT",marginMm:[10,10,10,10],copies:1},
    header:{fields:[],headerNote:"",companyName:"",titleOverride:""},footer:{footerNote:"备注"},summary:{visible:true,fields:[{visible:true,key:"amount",label:"合计"}]},
    signatures:{visible:true,slots:[{key:"auditor",label:"审核",visible:true}],showSeal:true},
    table:{repeatHead:true,columns:["spec","qty"].map(key=>({key,label:key,widthPct:50,visible:true}))}
  };
  const v2 = await import("data:text/javascript;base64,"+
    Buffer.from(stripTypeScriptTypes(read("modules/print/printLayout.ts"))).toString("base64"));
  const source = structuredClone(layout);
  Object.assign(source,{documentType:"sales-out",schemaVersion:1,codeMode:"OWN"});
  Object.assign(source.header,{showPrintTime:true});
  source.page.marginMm=[12,12,12,12];
  source.footer.showPageNumber=true;
  source.summary.showInWords=false;
  source.table.columns=[33.33,33.33,33.34,10].map((widthPct,i)=>({key:"c"+i,label:"列",widthPct,visible:i<3}));
  const upgraded=v2.upgradeV1LayoutToV2(source,"sales-out");
  assert.deepEqual(upgraded.table.columns.map(c=>c.widthMm),[62,61.99,62.01,18.6]);
  assert.equal(upgraded.signature.slots.at(-1).kind,"DATE");
  assert.equal(upgraded.styles.company.sizePt,16);
  assert.equal(v2.isPrintLayoutV2(upgraded),true);
  assert.equal(v2.isPrintLayoutV2({...upgraded,other:true}),false);
  const copy = structuredClone(upgraded);
  for (const label of ["Screws: M6","Rows: 8","Profile: AL6061","Metadata: V2","R&amp;D","&copy; 2026","&#65;","&amp;copy;"]) {
    copy.footer.leftText=label;
    assert.equal(v2.isPrintLayoutV2(copy),true,label);
    assert.equal(copy.footer.leftText,label);
  }
  for (const label of ["&amp;lt;script&gt;","&#x68;ttps&colon;","ftps+ssl:","f t p +s s l :","&#xD800;","&Tab;","&unknown;"]) {
    copy.footer.leftText=label;
    assert.equal(v2.isPrintLayoutV2(copy),false,label);
  }
  copy.footer.leftText="A &amp; B";
  copy.table.columns[0].label="Screws: M6";
  const row={documentType:"sales-out",templateCode:"V2",editLayout:copy};
  const listing=api.slice(api.indexOf("async function fetchPrintTemplates("),api.indexOf("export async function savePrintTemplate("));
  const requests=[];
  const responses=[Response.json(row),Response.json([row,{...row,editLayout:{schemaVersion:2}}]),
    Response.json(row),Response.json(row),Response.json({...row,archived:true}),Response.json({message:"冲突"},{status:409})];
  const lifecycle=execute(actions+client+listing+"\nreturn {savePrintDraft,fetchPrintTemplates,renamePrintTemplate,archivePrintTemplate};",{printColumnLabel,
    isPrintLayoutV2:v2.isPrintLayoutV2,useSessionStore:()=>({accountSetId:{value:"A"}}),businessReason:s=>s,
    fetch:async(url,init)=>{requests.push({url,init});return responses.shift();}
  });
  assert.equal((await lifecycle.savePrintDraft("sales-out","V2",{expectedVersion:1,layout:{...copy,unknown:1}})).ok,false);
  assert.equal(requests.length,0);
  const savedLayout=await lifecycle.savePrintDraft("sales-out","V2",{expectedVersion:1,layout:copy},signal);
  assert.deepEqual(savedLayout.data.editLayout,JSON.parse(requests[0].init.body).layout);
  const loaded=await lifecycle.fetchPrintTemplates(signal);
  assert.equal(loaded.ok,true);
  assert.deepEqual(loaded.data,[row]);
  assert.match(loaded.message,/跳过 1/);
  assert.equal((await lifecycle.renamePrintTemplate("sales-out","V2",{expectedVersion:2,templateName:"签收"},signal)).ok,true);
  for (const expected of [false,true])
    assert.equal((await lifecycle.archivePrintTemplate("sales-out","V2",{expectedVersion:3},signal)).ok,expected);
  assert.equal((await lifecycle.renamePrintTemplate("sales-out","V2",{expectedVersion:1,templateName:"冲突"},signal)).versionConflict,true);
  assert.match(requests[2].url,/V2\/rename$/);
  assert.match(requests[3].url,/V2\/archive$/);
  for (const {init} of requests) {
    assert.equal(init.headers["X-Account-Set-Id"],"A");
    assert.equal(init.signal,signal);
  }
  const legacy=structuredClone(source);
  legacy.header.fields=[{key:"billNo",label:"字".repeat(25),visible:true}];
  legacy.footer.footerNote="文".repeat(121);
  const review=v2.reviewV1LayoutUpgrade(legacy,"sales-out");
  assert.equal(review.adjustments.length,2);
  assert.equal(review.layout.footer.leftText,legacy.footer.footerNote);
  assert.throws(()=>v2.upgradeV1LayoutToV2(legacy,"sales-out"),/表头.*页脚/);
  const sparse=structuredClone(source);
  sparse.table.columns[0].key="partnerCode";
  assert.equal(v2.upgradeV1LayoutToV2(sparse,"sales-out").table.columns[0].visible,false);
  sparse.table.columns[3].widthPct=NaN;
  assert.throws(()=>v2.upgradeV1LayoutToV2(sparse,"sales-out"),/列宽/);
  sparse.page.size="CUSTOM";
  assert.throws(()=>v2.upgradeV1LayoutToV2(sparse,"sales-out"),/纸张/);
  sparse.page.size="A5";
  sparse.page.marginMm=[10,50,10,50];
  assert.throws(()=>v2.upgradeV1LayoutToV2(sparse,"sales-out"),/版心/);
  for (const host of ["127.1","0177.0.0.1","0x7f000001","2130706433","0.2.3.4","localhost..","a.localhost",
    "example..com","-a.example","example.com.","0x7f.0.0.1","256.1.2.3","01.2.3.4",".","a".repeat(64)+".example"])
    assert.equal(v2.buildCloudScanQrUrl("http://"+host,"A","sales-out","S"),"",host);
  for (let i=0;i<4;i++) {
    const args=["https://example.com","A","sales-out","S"];
    args[i]=null;
    assert.equal(v2.buildCloudScanQrUrl(...args),"");
  }
  assert.equal(v2.buildCloudScanQrUrl("https://erp.example.com/"+"a".repeat(520),"A","x","S"),"");
  assert.match(v2.buildCloudScanQrUrl("http://192.168.1.2:8080","A","x","S"),/^http:\/\/192\.168\.1\.2:8080\//);
  assert.equal(sanitizeOutputFilename(" con.txt. "),"_con.txt");
  assert.equal(sanitizeOutputFilename("LPT9"),"_LPT9");
  const filename=formatOutputFilename({title:"😀".repeat(100),billNo:"X",ext:"pdf"});
  assert.ok(Buffer.byteLength(filename)<=200 && filename.isWellFormed() && filename.endsWith(".pdf"));
  assert.doesNotMatch(app,/isV2PrintTemplate/);
  assert.match(app,/isPrintLayoutV2\(template.editLayout,printCapability.value\)/);
  const tiny=structuredClone(source);
  tiny.page.size="A5";
  tiny.page.marginMm=[10,44,10,44];
  tiny.codeMode="PARTNER";
  tiny.table.columns=["ownName","ownCode","qty","amount","partnerName","partnerCode"].map((key,i)=>
    ({key,label:key,visible:i<4,widthPct:[3,3,3,80,80,80][i]}));
  assert.throws(()=>v2.upgradeV1LayoutToV2(tiny,"sales-out"),/1.00mm/);
  const loadModule=async file=>import("data:text/javascript;base64,"+
    Buffer.from(stripTypeScriptTypes(read("modules/print/"+file+".ts").replace('"../../app/displayMode"',
      JSON.stringify(new URL("../../frontend/src/app/displayMode.ts",import.meta.url).href)))).toString("base64"));
  const mm=await loadModule("printMillimeters");
  const legacyColumns = ["我方编码","我方物料名称","对方物料编码","对方名称"].map((label,i)=>({
    key:["ownCode","ownName","partnerCode","partnerName"][i], label, visible:true, widthMm:20
  }));
  for (const [type,prefix] of [["sales-order","客户"],["delivery-notice","客户"],["purchase-order","供应商"],["outsourcing-return","供应商"]]) {
    const expected=["物料编码","物料名称",prefix+"料号",prefix+"品名"];
    assert.deepEqual(mm.modeColumns(legacyColumns,"BOTH",undefined,type).map(c=>c.label),expected);
    assert.equal(mm.modeColumns(legacyColumns.slice(0,1),"BOTH",undefined,type)[1].label,expected[2]);
    assert.equal(printColumnLabel(type,"partnerName","对方名称（外文）"),"对方名称（外文）");
    assert.equal(printColumnLabel(type,"partnerCode"," 对方编码")," 对方编码");
    assert.equal(printColumnLabel(type,"spec","我方名称"),"我方名称");
    const payload={layout:{schemaVersion:1,table:{columns:legacyColumns}}};
    replies.push(Response.json(payload));
    const loaded=(await getData(type,"S")).data.layout.table.columns;
    assert.deepEqual(loaded.map(c=>c.label),expected);
    assert.deepEqual(loaded.map(c=>c.key),legacyColumns.map(c=>c.key));
  }
  const spec=structuredClone(upgraded);
  Object.assign(spec.page,{copyMode:"PLAIN_MULTI",copies:3,copyLabels:["包装","核对","分拣"]});
  spec.table.fixedRowsPerPage=2;
  const invoice={header:{},template:{documentTitle:"销售"},lines:Array(3).fill({qty:"0.1",amount:"11.13",c0:"物料".repeat(10)}),summary:{totalAmount:"33.39"}};
  Object.assign(spec.summary,{showTotalQty:true,showPageSubtotal:true,showAmountUpper:true});
  const run=()=>mm.paginateMm(spec,invoice,[0,2],true,"12:00",t=>t.length*14);
  const fx=structuredClone(source);
  fx.summary.fields=["totalAmount","exchangeRate","baseAmount"].map((key,i)=>({key,label:["合计金额","汇率","本位币含税合计"][i],visible:true}));
  const fxData={...invoice,displayMode:"OWN",summary:{totalAmount:"33.39",exchangeRate:"7.1000",baseAmount:"237.07"}};
  const oldSummary=paginate(fx,fxData).summary;
  const modernSummary=mm.paginateMm(v2.upgradeV1LayoutToV2(fx,"sales-out"),fxData,[0],false,"",t=>t.length*10).pages.at(-1).total;
  for(const f of fx.summary.fields) {
    assert.ok(oldSummary.includes(f.label+"："+fxData.summary[f.key]));
    assert.ok(modernSummary.includes(f.label+" "+fxData.summary[f.key]));
  }
  fx.summary.fields[1].visible=false;
  fx.summary.fields[2].label="自定义";
  assert.equal(v2.reviewV1LayoutUpgrade(fx,"sales-out").adjustments.length,2);
  const model=run();
  assert.equal(model.used,186);
  assert.deepEqual(model.copies.map(c=>c.label),["包装","分拣"]);
  assert.equal(model.pages.length,2);
  assert.equal(model.pages[1].rows.length,2);
  assert.ok(model.pages[0].rows[0].height>6);
  assert.match(model.pages[0].subtotal,/0.2000.*22.26/);
  assert.match(model.pages[1].total,/叁拾叁元叁角玖分/);
  assert.equal(mm.amountUpper("-100010001.05"),"负壹亿零壹万零壹元零伍分");
  Object.assign(spec.page,v2.carbonDefaults);
  assert.equal(run().copies.length,1);
  invoice.lines=[{qty:"1",amount:"1",c0:"物料".repeat(1800)}];
  const continued=run().pages;
  assert.ok(continued.length>1);
  assert.equal(continued.flatMap(page=>page.rows.map(row=>row.cells[0])).join("").replaceAll("\n",""),invoice.lines[0].c0);
  assert.equal(continued.filter(page=>page.subtotal).length,1);
  spec.page.heightMm=93;
  spec.table.fixedRowsPerPage=50;
  assert.throws(run,/装不下/);
  spec.table.columns[0].widthMm+=.01;
  assert.throws(run,/超宽 0.01/);
  const codes=[{key:"ownCode",visible:true,widthMm:24},{key:"partnerCode",visible:false,widthMm:12}];
  assert.equal(mm.modeColumns(codes,"PARTNER")[1].widthMm,24);
  assert.equal(mm.modeColumns(codes,"BOTH").filter(c=>c.visible).length,2);
  const fullColumns=[codes[0],{key:"qty",visible:true,widthMm:1},{key:"ownName",visible:true,widthMm:75}];
  for(const mode of ["BOTH","PARTNER"]) {
    const visible=mm.modeColumns(fullColumns,mode,100).filter(c=>c.visible);
    assert.equal(visible.reduce((sum,c)=>sum+Math.round(c.widthMm*100),0),10000);
    assert.ok(visible.every(c=>c.widthMm>=1));
    assert.equal(visible.filter(c=>c.key.startsWith("partner")).length,2);
  }
  assert.equal(fullColumns.length,3);
  assert.match(formatOutputFilename({title:"甲".repeat(66),billNo:"CG000123",ext:"pdf"}),/_CG000123_\d{8}\.pdf$/);
  const {qrMatrix}=await loadModule("printQr");
  for(const [n,side] of [[17,21],[18,25],[230,53],[231,57],[2953,177]]) assert.equal(qrMatrix("a".repeat(n)).length,side);
  assert.throws(()=>qrMatrix("a".repeat(2954)),/过长/);
  const matrix=qrMatrix("https://erp.example.com/?scan=1");
  assert.equal(matrix.length,25);
  assert.equal(matrix[0].slice(0,8).join(""),"11111110");
  assert.ok(matrix.flat().every(c=>c===0||c===1));
  assert.match(read("modules/print/PrintMillimeterRenderer.vue"),/<svg[\s\S]*<rect/);
  assert.match(read("modules/print/printRenderer.css"),/\.erp-paper table \{ min-width: 0/);
  const reorderSource=read("modules/print/usePrintReorder.ts").replace(/^import .*$/m,"").replaceAll("export function","function");
  const {handle,drop}=execute(reorderSource+"\nreturn usePrintReorder(()=>true,()=>{});",{ref:value=>({value}),window:new EventTarget(),onBeforeUnmount(){},nextTick:fn=>fn()});
  const items=[1,2,3],other=[4,5,6],evt={preventDefault(){}};
  handle(items,0).onDragstart(evt);
  drop(other,2).onDrop(evt);
  assert.deepEqual(other,[4,5,6]);
  drop(items,2).onDrop(evt);
  assert.deepEqual(items,[1,2,3]);
  let focused=false;
  handle(items,0).onKeydown({...evt,key:"ArrowDown",currentTarget:{focus(){focused=true;}}});
  assert.ok(focused);
  assert.deepEqual(items,[2,1,3]);
  handle(items,1).onDragstart(evt);
  drop(items,2).onDrop(evt);
  assert.deepEqual(items,[2,3,1]);
  handle(items,0).onDragstart(evt);
  handle(items,0).onKeydown({...evt,key:"Escape"});
  drop(items,1).onDrop(evt);
  assert.deepEqual(items,[2,3,1]);
  assert.match(designer,/disabled="!current[^"]*" :disabled-reason="[^"]+">真实预演/);
  upgraded.table.columns[0].widthMm+=0.01;
  assert.equal(v2.isPrintLayoutV2(upgraded),false);
  assert.equal(source.table.columns[0].widthPct,33.33);
  assert.match(formatOutputFilename({title:"销售出库",billNo:"S:01",ext:"pdf"}),/^销售出库_S_01_\d{8}\.pdf$/);
  assert.match(formatOutputFilename({title:"销售出库",billNo:"S01",ext:"pdf"}),/^销售出库_S01_\d{8}\.pdf$/);
  const scan=new URL(v2.buildCloudScanQrUrl("https://erp.example.com/erp","账号","sales-out","S&x=1"));
  assert.deepEqual(Object.fromEntries(scan.searchParams),{scan:"1",accountSetId:"账号",docType:"sales-out",billNo:"S&x=1"});
  for (const invalid of ["","javascript:alert(1)","https://a:b@example.com","http://localhost:8080",
    "http://127.0.0.1","https://example.com?token=x","https://example.com/#secret"])
    assert.equal(v2.buildCloudScanQrUrl(invalid,"a","sales-order","S"),"");
  const data={header:{},template:{documentTitle:"采购订单"},displayMode:"OWN",summary:{amount:"1.2300"},
    lines:[{spec:"中文规格".repeat(700),qty:"1.2300"}]};
  for (const [size,w,h] of [["A4",210,297],["A5",148,210]]) for (const orientation of ["PORTRAIT","LANDSCAPE"]) {
    Object.assign(layout.page,{size,orientation});
    const box=paperBox(layout.page);
    assert.equal(box.innerWidth,(orientation==="PORTRAIT"?w:h)-20);
    assert.equal(box.innerHeight,(orientation==="PORTRAIT"?h:w)-20);
    for (let copies=1;copies<=5;copies++) {
      layout.page.copies=copies;
      const {pages,summary}=paginate(layout,data);
      assert.equal(summary,"合计：1.23");
      assert.equal(pages.filter(p=>p.end).length,copies);
      assert.ok(pages.every(p=>p.repeat && p.remaining>=0 && p.end===(p.no===p.count)));
      const last=pages.filter(p=>p.copy===copies);
      assert.ok(last.length>1 && last[0].no===1);
      assert.equal(last.flatMap(p=>p.rows.map(r=>r.cells[0])).join("").replaceAll("\n",""),data.lines[0].spec);
    }
  }
  assert.throws(()=>paginate({...layout,page:null},data),/版式/);
  assert.throws(()=>paginate({...layout,table:{}},data),/版式/);
  assert.throws(()=>paginate(layout,{...data,lines:null}),/数据/);
  assert.equal(validate(layout),"");
  layout.page.marginMm=[50,10,50,10];
  assert.match(validate(layout),/版心/);
  layout.page.marginMm=[10,10,10,10];
  layout.table.columns[0].widthPct=50.01;
  assert.equal(validate(layout),"");
  layout.table.columns[0].widthPct=50.02;
  assert.match(validate(layout),/100%/);
  assert.throws(()=>paginate(layout,data),/100%/);
  assert.ok(paginate(layout,data,true).pages.length);
  layout.table.columns=normalizeColumnWidths(layout.table.columns);
  assert.equal(validate(layout),"");
  layout.table.columns[0].widthPct=1;
  layout.table.columns[1].widthPct=99;
  layout.table.columns=normalizeColumnWidths(layout.table.columns);
  assert.deepEqual(layout.table.columns.map(c=>c.widthPct),[20,80]);
  layout.table.repeatHead=false;
  const noRepeat=paginate(layout,data);
  assert.ok(noRepeat.pages.every(p=>p.repeat===(p.no===1)));
  const edge=structuredClone(layout);
  edge.page.copies=1;
  edge.table.repeatHead=true;
  edge.table.columns.forEach(c=>c.widthPct=50);
  edge.signatures.visible=edge.signatures.showSeal=edge.summary.visible=false;
  const blank={...data,lines:[]};
  const sale=structuredClone(edge);
  sale.codeMode="BOTH";
  sale.documentType="sales-out";
  sale.header.fields.push({key:"customerPoNo",label:"客户订单号",visible:true});
  sale.table.columns=["customerPoNo","ownCode","partnerCode","ownName","qty","amount","partnerName"]
    .map((key,i)=>({key,label:key,visible:i<6,widthPct:i===5?20:16}));
  const delivery=paginate(sale,{...blank,documentType:"sales-out",displayMode:"PARTNER",lines:[
    {customerPoNo:"PO-A",partnerCode:"HT-1",partnerName:"客户件",ownCode:"内码",ownName:"内部件",qty:"1234.000",amount:"12000.1"}
  ]});
  assert.doesNotMatch(read("modules/print/PrintRenderer.vue"), /v-if="field.visible"/);
  assert.deepEqual(delivery.columns.map(c=>c.key),["customerPoNo","partnerCode","partnerName","qty","amount"]);
  assert.deepEqual(delivery.pages[0].rows[0].cells,["PO-A","HT-1","客户件","1,234","12,000.10"]);
  const first=paginate(edge,blank).pages;
  assert.equal(first.length,1);
  assert.equal(first[0].end,false);
  const full={...blank,lines:Array(Math.floor(first[0].remaining/6)).fill({qty:"1"})};
  assert.equal(paginate(edge,full).pages.length,1);
  const capped=paginate(edge,full,false,3).pages;
  assert.equal(capped.length, Math.ceil(full.lines.length/3));
  assert.ok(capped.every(page=>page.rows.length<=3));
  assert.equal(capped.flatMap(page=>page.rows).length,full.lines.length);
  assert.equal(paginate(edge,full).pages.length,1, "临时打印行数不得改写原版式");
  edge.signatures.visible=true;
  const tail=paginate(edge,full).pages;
  assert.equal(tail.length,2);
  assert.ok(tail.at(-1).end && tail.at(-1).rows.length);
  for (const change of [{copies:0},{copies:6},{orientation:"bad"},{size:"bad"},
    {marginMm:[50,1,50,1]},{marginMm:[NaN,1,1,1]}])
    assert.throws(()=>paginate({...edge,page:{...edge.page,...change}},blank));
  edge.page.marginMm=[44.01,1,43.99,1];
  assert.equal(paperBox(edge.page).innerHeight,60);
  assert.equal(validate(edge),"");
  assert.throws(()=>paginate(edge,{...blank,lines:Array(5001).fill({})}),/5000/);
  assert.throws(()=>paginate(edge,{...blank,lines:[{spec:"长".repeat(8193)}]}),/单格/);
  assert.throws(()=>paginate(edge,{...blank,lines:Array(5000).fill({spec:"长".repeat(1600)})}),/总页数|总折行/);
  const defs={lineColumns:edge.table.columns,headerFields:[],summaryFields:edge.summary.fields};
  assert.equal(validate(edge,defs),"");
  for(const key of ["unknown","qty"]) {
    const bad=structuredClone(edge);
    bad.table.columns[0].key=key;
    assert.match(validate(bad,defs),/未知或重复/);
  }
  const widths=normalizeColumnWidths([1,80,80,80,23].map((widthPct,i)=>({widthPct,visible:i!==4})));
  assert.equal(widths[0].widthPct,3);
  assert.equal(widths[4].widthPct,23);
  assert.equal(widths.slice(0,4).reduce((s,c)=>s+Math.round(c.widthPct*100),0),10000);
  edge.table.columns[0].key="ownCode";
  edge.table.columns.push({key:"partnerCode",label:"对方编码",visible:false,widthPct:50});
  for(const displayMode of ["OWN","PARTNER","BOTH"]) {
    const keys=paginate(edge,{...blank,displayMode}).columns.map(c=>c.key);
    assert.equal(keys.includes("ownCode"),displayMode!=="PARTNER");
    assert.equal(keys.includes("partnerCode"),displayMode!=="OWN");
  }
  layout.table.columns.forEach(c=>c.visible=false);
  assert.match(validate(layout),/至少/);
  for (const [tag] of controls) assert.match(tag, /@(input|change)="printTemplateEdited = true"/);
  assert.equal(app.match(/menuOnly: true, title: printReason, enabled: !printBusy && printTemplatesReady/g).length,4);
  assert.equal(app.match(/defineAction\('(?:save|publish)', \{ .*enabled: !printBusy && printTemplatesReady && !printTemplateForm.isBuiltin/g).length,2);
  assert.equal(read("modules/print/PrintTemplateList.vue").match(/<select[^>]+:disabled="busy"/g).length,2);
  assert.match(saves,/restore \? current\?\.version/);
  assert.match(saves,/fresh\.ok \? fresh\.data : \[\]/);
  assert.equal((await governance.clonePrintTemplate("sales-order",{})).ok,false);
  assert.equal((await governance.getPrintSampleData("sales-order",{roleCode:undefined})).ok,false);
  assert.match(callsSeen.at(-1).url,/print-sample-data$/);
  assert.equal((await governance.printRevisions("sales-order","X","1&bad")).ok,false);
  assert.match(callsSeen.at(-1).url,/revisionNo=1%26bad$/);
  replies.push(Response.json({}, {status:409,headers:{"X-Account-Conflict":"true"}}));
  assert.equal((await getData("sales-order","X","OWN",signal,{templateCode:undefined,stage:undefined})).accountConflict,true);
  assert.match(callsSeen.at(-1).url,/displayMode=OWN$/);
  const permission = app.indexOf("const canManagePrintTemplates =");
  const start = app.indexOf("let printLoadEpoch =");
  assert.ok(permission >= 0 && start > permission);
  const watchSource = app.slice(start, app.indexOf('}, { flush: "sync" });', start) + '}, { flush: "sync" });'.length);
  assert.match(watchSource, /session\.accountSetId\.value\s*\|\|\s*session\.accountSetCode\.value/);
  const loader = app.slice(app.indexOf("async function loadPrintTemplates("), app.indexOf("function selectPrintTemplate("));
  const ref = value => ({ value });
  for (const field of ["accountSetId", "accountSetCode", "userRoleCode"]) {
    const session = {
      masterDataSessionKey: ref("constant"), userRoleCode: ref("ADMIN"),
      accountSetId: ref(field === "accountSetCode" ? "" : "A"), accountSetCode: ref("FIRST")
    };
    let change, finish;
    let pending = new Promise(resolve => { finish = resolve; });
    const bindings = {
      ref, computed:fn=>({get value(){return fn();}}), accountSetSwitching:ref(false), onBeforeUnmount() {}, session, printCapabilities: ref([]), printTypes: ref([]), printTemplateDocumentTypes: [], getPrintCapabilities: async () => [], canManagePrintTemplates: ref(true), printTemplates: ref(["old"]), enabledPrintRoles: ref(["old"]),
      printTemplateForm: { companyName: "旧账套" }, defaultPrintTemplateForm: { companyName: "", documentType: "sales-order", templateCode: "STANDARD" },
      printTemplateEdited: ref(true), printTemplateMessage: ref("旧提示"),
      fetchPrintTemplates: () => pending, roleLabel, printRoleOptions: ref([{code:"WAREHOUSE",label:"仓库组"}]), inactivePrintRole: ref(false),
      selectPrintTemplate: () => assert.fail("迟到响应不得回填"),
      watch(read, clear, options) {
        assert.equal(options.flush, "sync");
        if (typeof read !== "function") return;
        const before = read();
        change = () => { assert.notDeepEqual(read(), before); clear(); };
      }
    };
    let resolveSave, calls=0;
    bindings.clonePrintTemplate = () => { calls++; return new Promise(resolve=>{ resolveSave=resolve; }); };
    bindings.applyPrintTemplateToForm = data => Object.assign(bindings.printTemplateForm,data);
    bindings.upsertPrintTemplate = data => { bindings.printTemplates.value=[data]; };
    const scopeDefault={documentType:"sales-order",templateCode:"ROLE",enabled:true,roleCode:"WAREHOUSE",isDefault:true,version:9};
    const common={...scopeDefault,templateCode:"PUBLIC",roleCode:"",version:5};
    let restored;
    bindings.setPrintDefault=async (_,body)=>{
      restored=body;
      return {ok:true,data:{documentType:"sales-order",templateCode:"BUILTIN_STANDARD",isBuiltin:true}};
    };
    const {load,save,copy,begin,saving,persist} = execute(watchSource + loader + saves +
      "\nreturn {persist:persistPrintTemplate,load:loadPrintTemplates,save:saveActivePrintTemplate,copy:copyActivePrintTemplate,begin:beginTemplateSave,saving:printTemplateSaving};", bindings);
    const stale = load();
    await copy();
    assert.equal(calls,0);
    Object.assign(bindings.printTemplateForm,{documentType:"sales-order",templateCode:"BUILTIN_STANDARD",isBuiltin:true});
    bindings.printTemplates.value=[{...bindings.printTemplateForm}];
    const first = copy();
    await save();
    assert.equal(calls,1);
    assert.equal(saving.value,true);
    resolveSave({ok:true,data:{companyName:"副本"}});
    await first;
    assert.equal(saving.value,false);
    assert.equal(bindings.printTemplateEdited.value,false);
    finish({ok:true,data:["stale"]});
    await stale;
    assert.deepEqual(bindings.printTemplates.value,[{companyName:"副本"}]);
    Object.assign(bindings.printTemplateForm,scopeDefault,{isBuiltin:false});
    bindings.printTemplates.value=[scopeDefault,common];
    pending=Promise.resolve({ok:true,data:[common,{...scopeDefault,isDefault:false}]});
    await persist("restore");
    assert.deepEqual(restored,{roleCode:"WAREHOUSE",templateCode:"BUILTIN_STANDARD",expectedVersion:9});
    assert.deepEqual(bindings.printTemplates.value,[common,{...scopeDefault,isDefault:false}]);
    assert.match(bindings.printTemplateMessage.value,/仓库组/);
    delete bindings.printTemplateForm.version;
    delete bindings.printTemplateForm.isDefault;
    delete bindings.printTemplateForm.roleCode;
    delete bindings.printTemplateForm.enabled;
    bindings.fetchPrintTemplates = () => new Promise(resolve=>{finish=resolve;});
    const request = load();
    const current = begin();
    assert.equal(current.current(),true);
    const previous = session[field].value;
    session[field].value = "NEW";
    change();
    assert.equal(current.current(),false);
    assert.equal(current.signal.aborted,true);
    assert.deepEqual(bindings.printTemplates.value, []);
    assert.deepEqual(bindings.enabledPrintRoles.value, null);
    assert.deepEqual(bindings.printTemplateForm, bindings.defaultPrintTemplateForm);
    assert.equal(bindings.printTemplateEdited.value, false);
    assert.equal(bindings.printTemplateMessage.value, "");
    session[field].value = previous;
    assert.equal(current.current(),false);
    finish({ ok: true, data: ["stale"] });
    await request;
    assert.deepEqual(bindings.printTemplates.value, []);
    assert.deepEqual(bindings.enabledPrintRoles.value, null);
  }
});

const { roleChoices, roleLabel } = await import("data:text/javascript;base64," +
  Buffer.from(stripTypeScriptTypes(read("modules/print/printRoles.ts"))).toString("base64"));

test("打印角色名称只用于展示，重名、未命名、历史停用及加载失败分别处理", () => {
  const options = roleChoices([
    {code:"AAA",name:"销售"}, {code:"SSS",name:"销售"}, {code:"WAREHOUSE",name:"仓库组"},
    {code:"NONE",name:""}, {code:"RAW",name:"RAW"}
  ]);
  assert.deepEqual(options.map(r=>r.label),["销售（AAA）","销售（SSS）","仓库组","未命名角色（NONE）","未命名角色（RAW）"]);
  assert.equal(roleLabel(options,""),"通用");
  assert.equal(roleLabel(options,"OLD"),"原角色（OLD，已停用）");
  assert.equal(roleLabel(null,"OLD"),"角色名称暂不可用");
  assert.equal(options.some(r=>r.code==="OLD"),false);
  assert.equal(roleLabel(roleChoices([{code:"SSS",name:"销售主管"}]),"SSS"),"销售主管");

  const trimmed = roleChoices([
    {code:"  A ", name:" 销售 "}, {code:"B ",name:"销售"}, {code:" CODE ",name:"   "},
    {code:" C ",name:"C "}, {code:"  ",name:"销售"}
  ]);
  assert.deepEqual(trimmed, [
    {code:"A",label:"销售（A）"}, {code:"B",label:"销售（B）"},
    {code:"CODE",label:"未命名角色（CODE）"}, {code:"C",label:"未命名角色（C）"}
  ]);
  assert.equal(roleLabel(trimmed,"  B  "),"销售（B）");
  assert.equal(roleLabel([{code:" X ",label:" 业务组 "}],"X"),"业务组");
  assert.equal(roleLabel(trimmed,"  "),"通用");
  assert.equal(roleLabel(null,"  "),"通用");
  assert.equal(roleLabel(trimmed," OLD "),"原角色（OLD，已停用）");
});

test("角色选项请求使用账套快照并拒绝冲突响应和非法行", async () => {
  const api = read("services/documentApi.ts");
  const source = api.slice(api.indexOf("function printObject("),api.indexOf("function normalizePrintLabels("))
    + api.slice(api.indexOf("async function fetchPrintTemplateRoleOptions("),api.indexOf("export async function fetchPrintTemplateRoles("))
    + api.slice(api.indexOf("async function callDocument("),api.indexOf("async function callDocumentLock("))
    + api.slice(api.indexOf("async function documentError("),api.indexOf("function normalizeDocumentDetail("));
  const requests = [];
  let response;
  const fetchRoles = execute(source+"\nreturn fetchPrintTemplateRoleOptions;", {
    useSessionStore:()=>({accountSetId:{value:"CURRENT"}}),
    fetch:async (url,init)=>{requests.push({url,init});return response;}
  });
  const {signal}=new AbortController();
  const load=()=>fetchRoles(signal,"SNAPSHOT");
  response=Response.json([{code:" A ",name:" 仓管 "},{code:" B",name:"   "},{code:"C ",name:null}]);
  assert.deepEqual(await load(),[{code:"A",name:"仓管"},{code:"B",name:""},{code:"C",name:""}]);
  assert.equal(requests[0].url,"/api/system/print-template-role-options");
  assert.equal(requests[0].init.method,"GET");
  assert.equal(requests[0].init.signal,signal);
  assert.equal(requests[0].init.headers["X-Account-Set-Id"],"SNAPSHOT");
  response=Response.json([{code:"OLD",name:"旧账套"}],{status:409,headers:{"X-Account-Conflict":"true"}});
  assert.equal(await load(),null);
  for(const row of [null,{},[],{code:123},{code:"   "},{code:"A",name:1}]) {
    response=Response.json([{code:"OK",name:"仓管"},row]);
    assert.equal(await load(),null);
  }
  response=Response.json({});
  assert.equal(await load(),null);
  response=Response.json([]);
  assert.deepEqual(await load(),[]);
});

test("角色刷新只接收同页签、同权限、同账套和同角色的最新返回", async () => {
  const app = read("app/App.vue");
  const ref=value=>({value});
  const roles=ref(null), allowed=ref(true), requests=[];
  const session={accountSetId:ref("A"),accountSetCode:ref("01"),userRoleCode:ref("MGR"),masterDataSessionKey:ref("LOGIN")};
  const activeEntryId=ref("print-template-settings"),accountSetSwitching=ref(false);
  let activate, cleanup, focus;
  execute(app.slice(app.indexOf("watch(() => [activeEntryId.value, canManagePrintTemplates.value"), app.indexOf("const canManageRolePermissions =")), {
    enabledPrintRoles:roles, canManagePrintTemplates:allowed, accountSetSwitching, activeEntryId, session,
    watch:(_,callback)=>{ activate=()=>callback(null,null,fn=>{cleanup=fn;}); },
    window:{ addEventListener:(_,fn)=>{focus=fn;},removeEventListener:()=>{focus=null;},setInterval(){},clearInterval(){} },
    fetchPrintTemplateRoleOptions:(signal,account)=>new Promise(resolve=>requests.push({signal,account,resolve}))
  });
  activate();
  cleanup();
  assert(requests[0].signal.aborted);
  session.accountSetId.value="B";
  activate();
  assert.deepEqual(requests.map(r=>r.account),["A","B"]);
  requests[1].resolve([{code:"AAA",name:"销售组"}]);
  await Promise.resolve();
  requests[0].resolve([{code:"AAA",name:"旧账套"}]);
  await Promise.resolve();
  assert.equal(roles.value[0].name,"销售组");
  const older=focus(), newer=focus();
  assert(requests[2].signal.aborted);
  requests[3].resolve([{code:"AAA",name:"销售一组"}]);
  await newer;
  requests[2].resolve([{code:"AAA",name:"过时名称"}]);
  await older;
  assert.equal(roles.value[0].name,"销售一组");
  // No watcher cleanup here. The post-await checks must reject stale responses independently.
  for(const field of [activeEntryId,allowed,accountSetSwitching,...Object.values(session)]) {
    const original=field.value;
    const pending=focus();
    field.value=typeof original==="boolean" ? !original : "changed";
    requests.at(-1).resolve([{code:"AAA",name:"不可回填"}]);
    await pending;
    assert.equal(roles.value[0].name,"销售一组");
    field.value=original;
  }
  cleanup();
  allowed.value=false;
  const count=requests.length;
  activate();
  assert.equal(roles.value,null);
  assert.equal(focus,null);
  assert.equal(requests.length,count);
});

test("设置弹窗在原生打开前入栈，忙时阻止关闭，卸载先关闭再释放焦点", () => {
  const vue=read("components/SettingsDialog.vue");
  assertSharedDialog(vue)
  const history=read("modules/print/PrintTemplateDesigner.vue");
  assert.doesNotMatch(history, /:(?:busy|disabled)="historyLoading"/);
  assert.match(history, /revisionRequest\?\.abort\(\)/);
  for(const [file,busy] of [["DocumentPrintPreviewDialog","printing"]]){
    const source=read("modules/print/"+file+".vue");
    assert(source.match(/<SettingsDialog[^>]+>/)[0].includes(':busy="'+busy+'"'));
    assert(source.match(/<AppButton variant="secondary"[^>]+>关闭<\/AppButton>/)[0].includes(':disabled="'+busy+'"'));
  }
});

test("V1 缺少签字项及 V2 打开后直接返回均不升级、不补项、不改变 JSON 字节", async () => {
  const app = read("app/App.vue");
  const view = read("modules/print/PrintSettingsView.vue");
  const v1 = {
    documentType:"sales-out",schemaVersion:1,codeMode:"OWN",
    page:{size:"A4",orientation:"PORTRAIT",marginMm:[12,12,12,12],copies:1},
    header:{fields:[],headerNote:"",companyName:"",titleOverride:"",showPrintTime:true},
    footer:{footerNote:"备注",showPageNumber:true},summary:{visible:true,fields:[],showInWords:false},
    signatures:{visible:true,slots:[{key:"auditor",label:"审核",visible:true}],showSeal:true},
    table:{repeatHead:true,columns:[{key:"qty",label:"数量",widthPct:50,visible:true},{key:"spec",label:"规格",widthPct:50,visible:true}]}
  };
  const engine = await import("data:text/javascript;base64,"+
    Buffer.from(stripTypeScriptTypes(read("modules/print/printLayout.ts"))).toString("base64"));
  for (const layout of [v1,engine.upgradeV1LayoutToV2(v1,"sales-out")]) {
    const original = JSON.stringify(layout);
    const form = {};
    const events = [];
    const apply = app.slice(app.indexOf("function applyPrintTemplateToForm("),app.indexOf("let printSaveEpoch ="));
    const back = view.slice(view.indexOf("async function back()"),view.indexOf("</script>"));
    execute(apply + back + "\napplyPrintTemplateToForm(row); back();",{
      row:{editLayout:layout,roleCode:"OLD"},printTemplateForm:form,props:{dirty:false,busy:false},emit:event=>events.push(event)
    });
    assert.deepEqual(events,["back"]);
    assert.equal(form.roleCode,"OLD");
    assert.notEqual(form.editLayout,layout);
    assert.equal(JSON.stringify(form.editLayout),original);
    assert.equal(JSON.stringify(layout),original);
  }
  assert.doesNotMatch(app,/upgradeV1LayoutToV2/);
});

test("commercial ticket matrix keeps four clear modules and renders black vectors", async () => {
  const {qrMatrix,ticketQr}=await import("../../frontend/src/modules/print/printQr.ts");
  const value="BLD-PT:1:"+"A".repeat(43);
  const matrix=qrMatrix(value), qr=ticketQr(value);
  assert.equal(qr.viewBox,[-4,-4,matrix.length+8,matrix.length+8].join(" "));
  assert.equal(qr.path.split("M").length-1,matrix.flat().filter(Boolean).length);
});

test("销售订单客户订单号用标准列头批填，只补可见的已选物料空白行", async () => {
  const {pasteColumns} = await import("../../frontend/src/app/entryPaste.ts");
  const lines = pasteColumns("物料编码\t数量\t客户订单号\nP\t1\tPO-A\nQ\t2\tPO-B\nR\t1\t ")
    .map(row => ({productCode:row.rawCode, customerPoNo:row.customerPoNo}));
  lines.push({productCode:"",customerPoNo:""},{productCode:"HIDDEN",customerPoNo:""});
  const source=read("components/EntryTable.vue"), columns=read("components/entry-table/useEntryTableColumns.ts");
  const build=execute(columns.slice(columns.indexOf("function buildDefaultEntryColumns"),columns.indexOf("export function isColumnAvailable"))
    +"return buildDefaultEntryColumns;",{});
  const column=testPrefix=>build({testPrefix}).find(c=>c.key==="customerPoNo");
  const po=column("sales");
  for (const prefix of ["sales-out","delivery-notice","sales-return"]) assert.equal(column(prefix).bulkFillable,false);
  assert.doesNotMatch(read("modules/sales/sales-order/SalesOrderForm.vue"),/PO 填满空行|sales-fill-line-po|applyPo|customerPoFill/);
  assert.doesNotMatch(read("components/DocumentForm.vue"), /customerPoNo/);
  assert.match(source,/bulkFillable: canBulkFill\(column\)/);
  assert.match(source,/@column-bulk-fill="openEntryBulkFill"/);
  assert.match(source,/data-testid="entry-bulk-po-ok" @click="applyBulkPo"/);
  const css=read("styles/base.css");
  const panel=source.slice(source.indexOf('class="column-bulk-popover"'),source.indexOf('<script setup'));
  assert.match(panel,/@keydown\.esc\.stop\.prevent="closeFloatingPanels"[\s\S]*@pointerdown\.stop/);
  assert.match(panel,/<ModalClose inline data-testid="entry-bulk-close" @close="closeFloatingPanels" \/>\s*<div class="column-bulk-feedback">[\s\S]*保留已有订单号[\s\S]*entry-bulk-scope/);
  assert.match(css,/\.column-bulk-popover \{[^}]*display: flex;[^}]*flex-wrap: wrap;[^}]*align-items: center;/);
  assert.match(css,/\.column-bulk-popover \.primary-action \{[^}]*flex: none;[^}]*width: auto;/);
  assert.match(css,/\.column-bulk-feedback \{[^}]*flex: 0 0 100%;[^}]*text-align: left;/);
  assert.match(css,/\.column-bulk-popover select \{[^}]*border-bottom: 1px solid var\(--doc-field-line, #718299\)/);
  assert.match(css,/\.column-bulk-message \{[^}]*color: var\(--erp-color-text-muted\)/);
  assert.match(css,/\.column-bulk-message\[role="alert"\] \{[^}]*color: var\(--erp-color-danger\)/);
  assert.match(source,/v-if="bulkPoTooLong" class="column-bulk-message" role="alert"/);
  assert.match(source,/bulkPoInput.value\?\.focus\(\);\s*bulkPoInput.value\?\.select\(\)/);
  const props={testPrefix:"sales",isDraft:true,lines}, events=[];
  const table={value:{rendered:[po],rowVisible:(_line,i)=>i!==4}};
  const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end));
  const api=execute(section("const bulkPo =","const bulkDateValue =")
    +section("function canBulkFill","const totalQty =")+section("function applyBulkPo","function applyBulkWarehouse")
    +"return {canBulkFill,applyBulkPo,bulkPo};",{
      props, table, ref:value=>({value}), computed:f=>({get value(){return f()}}),
      bulkFillColumnKey:{value:po.key}, emit:e=>events.push(e),
      beginUndo:()=>()=>events.push("undo"),closeFloatingPanels:()=>events.push("close")
    });
  assert.equal(api.canBulkFill(po),true);
  api.bulkPo.value="长".repeat(101);
  api.applyBulkPo();
  api.bulkPo.value=" PO-A ";
  props.isDraft=false;
  assert.equal(api.canBulkFill(po),false);
  api.applyBulkPo();
  assert.deepEqual(events,[]);
  props.isDraft=true;
  api.applyBulkPo();
  assert.deepEqual(lines.map(row=>row.customerPoNo),["PO-A","PO-B","PO-A","",""]);
  assert.deepEqual(events,["markDirty","undo","close"]);
});

test("统一表头与反日期授权按账套日历区分原草稿日期", async () => {
  assert.deepEqual(headerOrder,["billNo","billDate","partyCode","partyName","createdByName","currency","exchangeRate","printCount"]);
  const source=read("components/DocumentForm.vue");
  const fields=execute(source.slice(source.indexOf("const documentHeadFields ="),source.indexOf("return fields;")+14)
    + "\n});return documentHeadFields;",{headerOrder,computed:fn=>fn(),props:{testPrefix:"purchase",form:{tradeType:"purchaseOrder"},showPartyHeadFields:true,partyLabel:"供应商"}});
  assert.deepEqual(fields.slice(0,7).map(x=>x.label),["单据编号","单据日期","供应商编码","供应商名称","制单人员","币种","打印次数"]);
  assert.doesNotMatch(source,/showOwnerNameHeadField|经办人|-owner-name/);
  assert.equal(fields.filter(field=>field.name==="createdByName" && field.readonly).length,1);
  assert.deepEqual(fields.slice(-2).map(field=>field.name),["department","remark"]);
  const instant=new Date("2026-12-28T01:00:00Z");
  assert.equal(todayIn("America/New_York",instant),"2026-12-27");
  const today=todayIn("Asia/Shanghai",instant);
  assert.equal(today,"2026-12-28");
  assert.equal(dateAllowed("2026-12-27",undefined,today),false);
  assert.equal(dateAllowed("2026-12-27","2026-12-27",today),true);
  assert.equal(dateAllowed("2026-12-26","2026-12-27",today),false);
  assert.equal(dateAllowed("2026-12-26",undefined,undefined),true);
  const {matrix,selectPermissions}=await import("../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts");
  const code="document.date.backdate",catalog=[{permissionCode:code,moduleName:"单据权限",permissionName:"允许选择本日之前单据日期"}];
  assert.equal(matrix(catalog,[code])[0].rows[0].cells.length,1);
  assert.deepEqual(selectPermissions(catalog,[code],[],"toggle",{code}),[code]);
  assert.deepEqual(selectPermissions(catalog,[],[],"toggle",{code}),[]);
});

test("销售订单附件只在可编辑草稿提供增删，复合输入框由外层统一显示焦点",()=>{
  assert.match(read("modules/sales/sales-order/SalesOrderForm.vue"),/:editable="document.isDraft.value && document.canEdit.value && !locked && document.form.closeStatus!=='CLOSED'"/);
  const files=read("modules/sales/sales-order/SalesOrderAttachments.vue");
  assert.match(files,/v-if="!billNo">保存草稿后即可上传订单附件/);
  assert.match(files,/v-else-if="editable"[^]*上传附件/);
  assert.match(files,/v-if="editable"[^>]*>删除/);
  assert.match(files,/v-if="previewable\(f\)"/);
  const css=read("styles/workspace.css");
  assert.match(css,/td:has\(input:enabled:focus\):not\(:has\(\.uc-lookup,\.master-selector,\.master-lookup-control\)\)/);
  assert.match(css,/:focus-within[^}]*box-shadow:0 0 0 1px/);
  assert.match(css,/input \{[^}]*padding:0 28px/);
  const header=css.split("/* A document header owns")[1].split(".erp-shell .standard-doc .form-head-fields.ordered-doc-head")[0];
  for (const selector of [".standard-doc :is(.form-head-fields,.cash-transfer-grid)",".transfer-desk > fieldset > .fields",
    ".uc-lookup,.master-selector,.master-lookup-control",":not(.in-cell)",":has(> :is(.selector-trigger,.master-selector__open))",
    ':not(:where(.dialog *,[role="dialog"] *,.list-filter *))']) assert.ok(header.includes(selector),selector);
  assert.match(header,/border:0;\s*border-bottom:1px solid var\(--doc-field-line\);\s*border-radius:0;\s*background:transparent;\s*box-shadow:none;/);
  assert.match(header,/:focus-within \{ border-bottom:2px solid var\(--erp-color-primary\);/);
  assert.match(css,/& > input, & > :is\(\.selector-trigger,\.master-selector__open\) \{\s*border:0 !important; outline:none !important; box-shadow:none !important; background:transparent !important;/);
  const contrastOnWhite = hex => {
    const channels=hex.match(/../g).map(pair=>parseInt(pair,16)/255)
      .map(c=>c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
    return 1.05/(0.05+0.2126*channels[0]+0.7152*channels[1]+0.0722*channels[2]);
  };
  assert.ok(contrastOnWhite(css.match(/--doc-field-line:#(\w+)/)[1])>=3);
  assert.ok(contrastOnWhite(read("shared/ui-constitution/constitution.css").match(/--uc-primary: #(\w+)/)[1])>=4.5);
  assert.ok(contrastOnWhite(css.match(/padding:0 0 5px; color:#(\w+)/)[1])>=4.5);
});

for(const [side,tradeType,label] of [["customer","salesOrder","客户"],["supplier","purchaseOrder","供应商"]]) {
  test(label+"料号无往来禁用，只接受当前往来唯一命中并回填物料与含税价",async()=>{
    const input=read("components/PartnerMaterialInput.vue");
    assert.equal((input.match(/:disabled="!partner"/g)||[]).length,2);
    const script=input.split('<script setup lang="ts">')[1].split("</script>")[0].replace(/^import .*$/gm,"");
    const trade=read("app/trade.ts");
    const applyMapping=execute(trade.slice(trade.indexOf("function applyMapping"),trade.indexOf("export function sourceFx"))+"return applyMapping;",{invalidate(){}});
    const form={tradeType,currency:"CNY"},line={productCode:"OLD"};
    const item={partnerId:"A",mappingId:"m",productCode:"XYZ",productId:"p",productName:"球头",spec:"M14",unit:"件",
      partnerProductCode:"K-1",unitPrice:"12.50",taxIncluded:true,taxRate:13,exactMatch:true};
    let candidates=[],calls=0;
    const state=execute(script+"return {search,hint,rows,choose};",{
      ref:value=>({value}),computed:fn=>({get value(){return fn();}}),defineProps:()=>({form,line}),defineEmits:()=>()=>{},
      useSessionStore:()=>({accountSetId:{value:"tenant"}}),onBeforeUnmount(){},watch(){},clearTimeout,AbortController,URLSearchParams,
      sourceLocked:()=>false,canLookup:()=>true,applyMapping,lineEditVersion:()=>0,
      partnerMaterialPriceApi:(selected,tenant)=>async path=>{
        calls++;assert.equal(selected,side);assert.equal(tenant,"tenant");assert.match(path,/partnerId=A/);return candidates;
      }
    });
    assert.equal(state.hint.value,"请先选择"+label);
    await state.search("K-1",true);assert.equal(calls,0);
    form.partyId="A";
    candidates=[{...item,partnerId:"B"}];
    await state.search("K-1",true);assert.equal(line.productCode,"OLD");
    candidates=[item,{...item,mappingId:"m2",productCode:"XYZ2"}];
    await state.search("K-1",true);assert.equal(line.productCode,"OLD");assert.equal(state.rows.value.length,2);
    candidates=[item];await state.search("K-1",true);
    assert.deepEqual([line.productCode,line.productName,line.spec,line.unit,line.unitPrice,line.taxIncluded,line.taxRate,line.priceSource],
      ["XYZ","球头","M14","件","12.50",true,13,"MAPPING"]);
  });
}

test("附件切单与撤权中止旧读取并释放预览，冲突优先提示账套切换",async()=>{
  const vue=await import("../../frontend/node_modules/vue/index.mjs");
  const source=read("modules/sales/sales-order/SalesOrderAttachments.vue").split('<script setup lang="ts">')[1]
    .split("</script>")[0].replace(/^import .*$/gm,"");
  const session={accountSetId:vue.ref("T"),masterDataSessionKey:vue.ref("s")};
  const props=vue.reactive({billNo:"SO1",orderId:"one",expectedVersion:"0",editable:true});
  const calls=[],revoked=[],scope=vue.effectScope();
  let release
  const pipeline=outputFixture({useSessionStore:()=>session,fetch:(url,options)=>new Promise(resolve=>calls.push({url,options,resolve})),
    URL:{createObjectURL:()=>"blob:file",revokeObjectURL:url=>revoked.push(url)},setTimeout:(fn,ms)=>{assert.equal(ms,60000);release=fn}})

  const api=scope.run(()=>execute(source+"\nreturn {open,files,message,editable,reading,writing,request,update};",{
    ...pipeline,ref:vue.ref,computed:vue.computed,watch:vue.watch,useSessionStore:()=>session,defineProps:()=>props,
    fetch:(url,options)=>new Promise(resolve=>calls.push({url,options,resolve})),
    document:{createElement:()=>({click(){}})},URL:{createObjectURL:()=>"blob:file",revokeObjectURL:url=>revoked.push(url)}
  }));
  try {
    await Promise.resolve();
    assert.equal(api.reading.value,true);
    assert.equal(api.writing.value,false);
    assert.match(calls[0].url,/orders\/one\/attachments$/);
    props.orderId="two";
    assert.equal(calls[0].options.signal.aborted,true);
    await Promise.resolve();
    calls[0].resolve(Response.json([{id:"old"}]));
    calls[1].resolve(Response.json([{id:"new"}]));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(api.files.value.map(f=>f.id),["new"]);
    const file={id:"new",contentType:"application/pdf"};
    const preview=api.open(file,true);
    calls.at(-1).resolve(new Response("pdf",{headers:{"Content-Type":"application/pdf"}}));
    await preview;
    await api.update(async()=>{throw new TypeError("Failed to fetch");});
    assert.equal(api.message.value,"附件操作失败，请检查网络后重试");
    props.editable=false;
    assert.equal(api.editable.value,false);
    assert.deepEqual(revoked,[]);release();assert.deepEqual(revoked,["blob:file"]);
    const conflict=api.open(file,false);
    calls.at(-1).resolve(Response.json({message:"状态错误"},{status:409,headers:{"X-Account-Conflict":"true"}}));
    await conflict;
    assert.equal(pipeline.notices.at(-1),"当前账套或单据状态已变更，请刷新后重试");
    const missing=api.open(file,false);
    calls.at(-1).resolve(Response.json({message:"附件缺失或损坏，请联系管理员"},{status:409}));
    await missing;
    assert.equal(pipeline.notices.at(-1),"附件缺失或损坏，请联系管理员");
  } finally { scope.stop(); }
  assert.ok(calls.every(call=>call.options.signal.aborted));
});

test("旧下推按编码补齐往来 ID，切账套后迟到的候选不得覆盖",async()=>{
  const vue=await import("../../frontend/node_modules/vue/index.mjs");
  const source=read("modules/documents/useDocumentModule.ts");
  const watchSource=source.slice(source.indexOf("watch([()=>form.partyCode"),source.indexOf("async function startNew()"));
  const scope=vue.effectScope(), pending=[];
  const form=vue.reactive({partyCode:"A",tradeType:"salesOrder",billNo:"",lines:[]});
  const session={accountSetId:vue.ref("account")};
  const key=vue.ref("one");
  scope.run(()=>execute(watchSource,{watch:vue.watch,form,session,stockCountSessionKey:key,documentSessionKey:key,canEdit:vue.ref(true),
    fetchMasterCandidates:(type,query,signal)=>new Promise(resolve=>pending.push({type,query,signal,resolve}))}));
  try {
    assert.equal(pending[0].query.columnFilters.code.value,"A");
    session.accountSetId.value="next";
    key.value="two";
    await vue.nextTick();
    assert.equal(pending[0].signal.aborted,true);
    pending[0].resolve({data:{rows:[{id:"old",code:"A"}]}});
    await Promise.resolve();
    assert.equal(form.partyId,undefined);
    pending[1].resolve({data:{rows:[{id:"new",code:"A"}]}});
    await Promise.resolve();
    assert.equal(form.partyId,"new");
  } finally { scope.stop(); }
});

test("打印次数登记 403 刷新权限且仍提示核对",async()=>{
  const win=new EventTarget()
  let refresh=0
  win.addEventListener("partner-permission-refresh",()=>refresh++)
  const dialog=read("modules/print/DocumentPrintPreviewDialog.vue")
  const source=dialog.slice(dialog.indexOf("const onPrint=async"),dialog.indexOf("dispose = printSheets"))
  const error={}
  const session={workspaceSwitching:{value:false}}
  const register=execute(source+"\nreturn onPrint;",{
    ...outputFixture({window:win}),session,error,owner:new AbortController().signal,account:"A",bill:"B",type:"sales-order",
    requestId:"R",d:{documentId:"id",template:{templateCode:"T"}},fetch:async(url)=>{
      assert.match(url,/\/print-record$/)
      return new Response(null,{status:403})
    }
  })
  await register()
  assert.equal(refresh,1)
  assert.match(error.value,/打印次数登记失败，请刷新单据核对/)
  session.workspaceSwitching.value=true
  await register()
  assert.equal(refresh,1)
})

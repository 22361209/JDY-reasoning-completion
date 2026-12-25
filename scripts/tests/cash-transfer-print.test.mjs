import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  const state = execute(source + "\nreturn { save, audit, reverse, accounts, form, message };", {
    defineProps: () => ({ hasPermission: () => true }), defineEmits: () => event => events.push(event),
    ref: value => ({ value }), reactive: value => value, computed: fn => ({ get value() { return fn(); } }),
    useSessionStore: noop, watch: noop, onMounted: noop, onBeforeUnmount: noop, defineExpose: noop,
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
    printSaveEpoch: 0, ref, computed: fn => ({ get value() { return fn(); } }), printTemplateForm,
    session: { userRoleCode: ref("MGR") }, defaultPrintTemplateForm: defaults,
    canManagePrintTemplates: manager, printTemplateMessage: ref(""), printTemplateEdited: ref(true),
    printTemplateDocumentTypes: [{documentType: "sales-order"}, {documentType: "sales-out"}],
    printTemplates: ref([{ ...defaults, documentType: "sales-order", roleCode: "SALES", companyName: "Sales", templateCode: "S" }])
  });
  state.enabledPrintRoles.value = ["FINANCE", "SALES", "MGR"];
  assert.deepEqual(state.printRoleOptions.value, ["FINANCE", "SALES", "MGR", "OLD"]);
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
    "sales-quote sales-order delivery-notice sales-out sales-return purchase-requisition purchase-order purchase-in purchase-return other-stock-in other-stock-out stock-transfer stock-count-loss material-issue material-return product-in".split(" ").sort());
  assert.match(read("modules/inventory/stock-count/StockCountForm.vue"), /variant === 'loss' && document.canOutput/);
  const api = read("services/documentApi.ts");
  const client = api.slice(api.indexOf("function queryString("),api.indexOf("async function templateRequest")) + api.slice(api.indexOf("async function getDocumentPrintData("),api.indexOf("export async function fetchPrintTemplates("))
    + api.slice(api.indexOf("async function callDocument("),api.indexOf("async function callDocumentLock("))
    + api.slice(api.indexOf("async function documentError("),api.indexOf("function normalizeDocumentDetail("));
  const {signal} = new AbortController();
  const callsSeen = [];
  const replies = [Response.json({}),Response.json({header:{billNo:"S"}}),
    Response.json({message:" Failed to convert value of type java.lang.String "},{status:400})];
  const getData = execute(client + "\nreturn getDocumentPrintData;", {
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
  const governance = execute(actions + client + "\nreturn {clonePrintTemplate,savePrintDraft,publishPrintTemplate,setPrintDefault,printRevisions,getPrintSampleData};", {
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
  assert.match(designer, /<fieldset[^>]+form.isBuiltin[^>]+@input="edited" @change="edited"/);
  for (const field of ["page.size","page.orientation","page.marginMm[i]","page.copies","header.companyName",
    "header.headerNote","footer.footerNote","signatures.visible","signatures.showSeal","codeMode","table.repeatHead"])
    assert.ok(designer.includes('="layout.'+field+'"'));
  for (const source of [designer,dialog]) {
    assert.match(source,/request\?\.abort/);
    assert.match(source,/signal.aborted/);
    assert.match(source,/<PrintRenderer /);
  }
  assert.match(dialog,/stage:"published"/);
  assert.match(dialog,/t.enabled/);
  assert.match(dialog,/session.permissionCodes/);
  assert.match(designer,/no && props.canRead/);
  assert.doesNotMatch(designer+dialog+read("modules/print/PrintRenderer.vue")+read("modules/print/printBridge.ts"),/v-html|document\.write|innerHTML/);
  const src = read("modules/print/printPagination.ts").replace(/^import type.*$/gm,"").replaceAll("export function","function");
  const {paginate,paperBox,normalizeColumnWidths,validateDraftLayoutLocally:validate} =
    execute(src+"\nreturn {paginate,paperBox,normalizeColumnWidths,validateDraftLayoutLocally}",{});
  const layout = {
    page:{size:"A4",orientation:"PORTRAIT",marginMm:[10,10,10,10],copies:1},
    header:{fields:[]},footer:{footerNote:"备注"},summary:{visible:true,fields:[{visible:true,key:"amount",label:"合计"}]},
    signatures:{visible:true,slots:[{label:"审核",visible:true}],showSeal:true},
    table:{repeatHead:true,columns:["spec","qty"].map(key=>({key,label:key,widthPct:50,visible:true}))}
  };
  const data={template:{documentTitle:"采购订单"},displayMode:"OWN",summary:{amount:"1.2300"},
    lines:[{spec:"中文规格".repeat(700),qty:"1.2300"}]};
  for (const [size,w,h] of [["A4",210,297],["A5",148,210]]) for (const orientation of ["PORTRAIT","LANDSCAPE"]) {
    Object.assign(layout.page,{size,orientation});
    const box=paperBox(layout.page);
    assert.equal(box.innerWidth,(orientation==="PORTRAIT"?w:h)-20);
    assert.equal(box.innerHeight,(orientation==="PORTRAIT"?h:w)-20);
    for (let copies=1;copies<=5;copies++) {
      layout.page.copies=copies;
      const {pages,summary}=paginate(layout,data);
      assert.ok(summary.includes("1.2300"));
      assert.equal(pages.filter(p=>p.end).length,copies);
      assert.ok(pages.every(p=>p.repeat && p.remaining>=0 && p.end===(p.no===p.count)));
      const last=pages.filter(p=>p.copy===copies);
      assert.ok(last.length>1 && last[0].no===1);
      assert.equal(last.flatMap(p=>p.rows.map(r=>r.cells[0])).join("").replaceAll("\n",""),data.lines[0].spec);
    }
  }
  assert.equal(validate(layout),"");
  layout.page.marginMm=[50,10,50,10];
  assert.match(validate(layout),/版心/);
  layout.page.marginMm=[10,10,10,10];
  layout.table.columns[0].widthPct=50.01;
  assert.equal(validate(layout),"");
  layout.table.columns[0].widthPct=50.02;
  assert.match(validate(layout),/100%/);
  layout.table.columns=normalizeColumnWidths(layout.table.columns);
  assert.equal(validate(layout),"");
  layout.table.columns[0].widthPct=1;
  layout.table.columns[1].widthPct=99;
  layout.table.columns=normalizeColumnWidths(layout.table.columns);
  assert.deepEqual(layout.table.columns.map(c=>c.widthPct),[20,80]);
  layout.table.repeatHead=false;
  const noRepeat=paginate(layout,data);
  assert.ok(noRepeat.pages.every(p=>p.repeat===(p.no===1)));
  layout.table.columns.forEach(c=>c.visible=false);
  assert.match(validate(layout),/至少/);
  for (const [tag] of controls) assert.match(tag, /@(input|change)="printTemplateEdited = true"/);
  assert.equal(app.match(/<button[^>]*:disabled="printBusy [^"]*!printTemplatesReady/g).length,6);
  assert.equal(app.match(/:disabled="printBusy"/g).length,2);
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
      fetchPrintTemplates: () => pending, fetchPrintTemplateRoles: async () => ["OLD"],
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
    assert.match(bindings.printTemplateMessage.value,/WAREHOUSE/);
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
    assert.deepEqual(bindings.enabledPrintRoles.value, []);
    assert.deepEqual(bindings.printTemplateForm, bindings.defaultPrintTemplateForm);
    assert.equal(bindings.printTemplateEdited.value, false);
    assert.equal(bindings.printTemplateMessage.value, "");
    session[field].value = previous;
    assert.equal(current.current(),false);
    finish({ ok: true, data: ["stale"] });
    await request;
    assert.deepEqual(bindings.printTemplates.value, []);
    assert.deepEqual(bindings.enabledPrintRoles.value, []);
  }
});

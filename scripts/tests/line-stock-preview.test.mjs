import test from "node:test";
import assert from "node:assert/strict";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { readWithin } from "../../frontend/src/services/readWithin.ts";
import { formatNumber } from "../../frontend/src/shared/ui-constitution/numberFormat.ts";

const vue = createRequire(new URL("../../frontend/package.json", import.meta.url))("vue");
const read = file => readFileSync(new URL("../../frontend/src/" + file, import.meta.url), "utf8");
const code = stripTypeScriptTypes(read("modules/documents/useLineStockPreview.ts")
  .replace(/^import .*$/gm, "").replace(/^export /gm, ""));
const row = (productCode = "P", warehouseCode = "W") => ({ productCode, warehouseCode });
const stock = (position, stockOnHand = "16.01") =>
  ({ position, stockOnHand, stockReserved: "4", stockAvailable: "12.01", stockInTransit: "6" });

function fixture(t, kind = "purchaseOrder", initial = [row()]) {
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const session = { accountSetId: vue.ref("A"), masterDataSessionKey: vue.ref("owner"),
    platformRoleCode: vue.ref("platform"), userRoleCode: vue.ref("buyer") };
  const lines = vue.reactive(initial), canRead = vue.ref(true), bill = vue.ref("");
  const calls = [];
  let deactivate, activate, schedule;
  const bindings = {
    ...vue, readWithin, formatNumber, provide() {}, useSessionStore: () => session,
    onActivated: fn => { activate = fn; }, onDeactivated: fn => { deactivate = fn; },
    setTimeout: fn => schedule = fn, clearTimeout: () => { schedule = null; },
    fetch(url, init) {
      const {promise, resolve} = Promise.withResolvers();
      calls.push({url, init, pairs: JSON.parse(init.body), resolve});
      return promise;
    }
  };
  const {useLineStockPreview, stockTarget, stockColumns} = Function(...Object.keys(bindings),
    code + "\nreturn {useLineStockPreview, stockTarget, stockColumns}")( ...Object.values(bindings));
  const preview = scope.run(() => useLineStockPreview(kind, () => canRead.value, () => bill.value,
    () => lines.map(line => stockTarget(line))));
  const tick = async () => { await vue.nextTick(); await new Promise(resolve => setImmediate(resolve)); };
  return { ...preview, session, lines, calls, canRead, bill, scope, deactivate, activate, tick,
    auto: async () => { await vue.nextTick(); schedule?.(); },
    values: line => stockColumns.map(({key}) => preview.text(line, key)) };
}

for (const [kind, form] of Object.entries({
  purchaseOrder:"purchase/purchase-order/PurchaseOrderForm",
  purchaseRequisition:"purchase/purchase-requisition/PurchaseRequisitionForm",
  productionPlan:"production/production-plan/ProductionPlanForm",
  productionTask:"production/production-task/ProductionTaskForm",
  materialIssue:"production/material-issue/MaterialIssueForm",
  outsourcingWorkOrder:"outsourcing/OutsourcingDocumentForm",
  outsourcingIssue:"outsourcing/OutsourcingDocumentForm"
})) test(kind + " 使用本单据权限路径，草稿自动查、已存单手动查，不改业务行", async t => {
  const page = read("modules/" + form + ".vue");
  if (kind === "purchaseOrder" || kind === "materialIssue") {
    assert.match(page, /@refresh-stock="document.refreshStock"/);
    assert.match(page, /:show-stock-columns="document.showStockColumns.value"/);
    assert.match(read("modules/" + form.replace(/(\w+)Form$/, "use$1Document") + ".ts"), /showStockColumns: true/);
  } else {
    assert.ok(page.includes("useLineStockPreview(") && page.includes('"' + kind + '"'));
  }
  const f = fixture(t, kind);
  await f.auto();
  assert.equal(f.calls[0].url, "/api/stock-preview/" + kind);
  assert.equal(f.calls[0].init.headers["X-Account-Set-Id"], "A");
  assert.deepEqual(f.calls[0].pairs, [row()]);
  f.calls[0].resolve(Response.json([stock(0)]));
  await f.tick();
  assert.deepEqual(f.values(f.lines[0]), ["16.01","4","12.01","6"]);
  f.bill.value = "001";
  await f.auto();
  const latest = f.refresh();
  assert.ok(f.calls[1].init.signal.aborted);
  f.calls[2].resolve(Response.json([stock(0,"99999999999999.9998")]));
  await latest;
  assert.equal(f.values(f.lines[0])[0], "99999999999999.9998");
  assert.deepEqual(f.lines, [row()]);
});

test("换料换仓清除原库存，乱序回包和移行不会串行，无仓按全仓", async t => {
  const f = fixture(t,"productionTask",[row(),row(),row("Q","")]);
  const line = f.lines[0];
  await f.auto();
  assert.deepEqual(f.calls[0].pairs, [row(),row("Q","")]);
  assert.match(f.notice.value,/全仓/);
  f.calls[0].resolve(Response.json([stock(1,"20"),stock(0)]));
  await f.tick();
  assert.equal(f.values(line)[0],"16.01");
  line.productCode = "B";
  assert.equal(f.values(line)[0],"—");
  await f.auto();
  line.warehouseCode = "W2";
  f.lines.reverse();
  await f.auto();
  assert.ok(f.calls[1].init.signal.aborted);
  assert.deepEqual(f.calls[2].pairs[2], row("B","W2"));
  f.calls[2].resolve(Response.json([stock(2,"7")]));
  f.calls[1].resolve(Response.json([stock(0,"99")]));
  await f.tick();
  assert.equal(f.values(line)[0],"7");
  assert.equal(f.values(f.lines[0])[0],"—");
  line.productCode = "";
  assert.equal(f.values(line)[0],"");
});

test("账套冲突优先于过期序号且不读错误体，后到的成功响应不得回填", async t => {
  const f = fixture(t);
  await f.auto();
  const latest = f.refresh();
  f.calls[0].resolve(new Response("invalid", {status:409,headers:{"X-Account-Conflict":"true"}}));
  await f.tick();
  assert.ok(f.calls[1].init.signal.aborted);
  f.calls[1].resolve(Response.json([stock(0)]));
  await latest;
  assert.match(f.notice.value,/账套已切换/);
  await f.refresh();
  assert.equal(f.calls.length,2);
  assert.equal(f.values(f.lines[0])[0],"");
});

test("同权换平台或账套角色立即中止旧请求，旧响应晚于新响应也不覆写", async t => {
  for (const role of ["platformRoleCode", "userRoleCode"]) {
    const f = fixture(t);
    await f.auto();
    f.session[role].value = "other";
    assert.ok(f.calls[0].init.signal.aborted);
    await f.auto();
    f.calls[1].resolve(Response.json([stock(0, "7")]));
    await f.tick();
    assert.equal(f.values(f.lines[0])[0], "7");
    f.calls[0].resolve(Response.json([stock(0, "99")]));
    await f.tick();
    assert.equal(f.values(f.lines[0])[0], "7");
    f.session[role].value = "third";
    assert.equal(f.values(f.lines[0])[0], "—");
  }
});

test("撤权、离页、切账套立即清空，不把旧分录发送到新账套", async t => {
  const f = fixture(t);
  await f.auto();
  f.calls[0].resolve(Response.json([stock(0)]));
  await f.tick();
  f.canRead.value = false;
  assert.equal(f.values(f.lines[0])[0],"");
  f.canRead.value = true;
  await f.auto();
  f.deactivate();
  assert.ok(f.calls[1].init.signal.aborted);
  f.activate();
  await f.auto();
  f.session.accountSetId.value = "B";
  assert.ok(f.calls[2].init.signal.aborted);
  await f.auto();
  await f.refresh();
  assert.equal(f.calls.length,3);
});

test("超过 200 对按批取数，部分失败不发布半份结果，卸载中断在途请求", async t => {
  const f = fixture(t,"productionTask",Array.from({length:201},(_,i)=>row("P"+i)));
  const pending = f.refresh();
  assert.equal(f.calls[0].pairs.length,200);
  f.calls[0].resolve(Response.json([stock(0)]));
  await f.tick();
  assert.equal(f.calls[1].pairs.length,1);
  f.calls[1].resolve(new Response(null,{status:503}));
  await pending;
  assert.match(f.notice.value,/更新失败/);
  assert.equal(f.values(f.lines[0])[0],"—");
  const last = f.refresh();
  f.scope.stop();
  assert.ok(f.calls[2].init.signal.aborted);
  await last;
});

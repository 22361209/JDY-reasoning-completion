import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import * as overlay from "../../frontend/src/modules/workspace/overlayStack.ts";
import { parseTradeJson } from "../../frontend/src/services/tradeJson.ts";
import * as model from "../../frontend/src/modules/sales/lean3doc-core/lean3docModel.ts";

const read = file => readFileSync(new URL("../../frontend/src/modules/sales/lean3doc-core/" + file, import.meta.url), "utf8");
const release = "SHORT_RELEASE_TO_ORDER";
const hold = "EXPORT_HOLD_CONTAINER";
const preview = { picking: "0", packed: "100", actual: "80" };

test("四位定点运算守恒，拒绝负数、超占和精度截断", () => {
  assert.deepEqual(model.allocationView("0.3", "0.1", "0.2"),
    { onHand: "0.3", picking: "0.1", packed: "0.2", available: "0" });
  assert.equal(model.allocationView("99999999999999.9999", "99999999999999", "0.9998").available, "0.0001");
  for (const value of ["", "1e0", "0.00001", "-1", "1.0001"]) {
    assert.throws(() => model.allocationView("1", value, "0"));
  }
});

test("同客同币跨单拼发保留原行，混客、混币、错绑和拆行超发均拦截", () => {
  const a = { sourceOrderId: "SO1", sourceOrderLineId: "L1", customerId: "C", currency: "USD",
    backlog: "0.1", quantity: "0.1", unitPrice: "3.012345", taxIncluded: true };
  const b = { ...a, sourceOrderId: "SO2", sourceOrderLineId: "L2", backlog: "1", quantity: "0.2",
    unitPrice: "2.89", taxIncluded: false };
  const view = model.summarizeConsolidation([a, b]);
  assert.equal(view.orderCount, 2);
  assert.equal(view.totalQuantity, "0.3");
  assert.deepEqual(view.lines, [a, b]);
  assert.throws(() => model.summarizeConsolidation([]));
  for (const change of [{ currency: "CNY" }, { customerId: "X" }, { sourceOrderLineId: "L1" },
    { sourceOrderId: "" }, { quantity: "1.0001" }, { quantity: "0" }]) {
    assert.throws(() => model.summarizeConsolidation([a, { ...b, ...change }]));
  }
  assert.throws(() => model.summarizeConsolidation([a, a]));
});

test("短发必须显式选路，未包齐不可留柜，急发也不能超额", () => {
  assert.equal(model.shortShipView(preview).canConfirm, false);
  assert.equal(model.shortShipView(preview, "other").canConfirm, false);
  for (const choice of [hold, release]) {
    const view = model.shortShipView(preview, choice);
    assert.ok(view.required && view.canConfirm);
    assert.equal(view.remaining, "20");
  }
  const partial = { picking: "20", packed: "80", actual: "85" };
  assert.equal(model.shortShipView(partial, release).valid, false);
  assert.equal(model.shortShipView({ ...partial, urgent: true }, hold).canConfirm, false);
  assert.equal(model.shortShipView({ ...partial, urgent: true }, release).canConfirm, true);
  for (const actual of ["", "-1", "0", "100.0001"]) {
    assert.equal(model.shortShipView({ ...partial, urgent: true, actual }, release).canConfirm, false);
  }
  assert.equal(model.shortShipView({ ...preview, actual: "100" }).canConfirm, true);
  assert.equal(model.shortShipView({ ...preview, actual: "100" }, hold).canConfirm, false);
});

test("退货默认不补发，下一张不继承上次选择", () => {
  const draft = model.newReturnState();
  assert.equal(draft.replenishOrderBacklog, false);
  draft.replenishOrderBacklog = true;
  assert.equal(model.newReturnState().replenishOrderBacklog, false);
});

// Compile the actual SFC setup and run its event guards using the frontend's local Vue runtime.
const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const vue = frontend("vue");
const { parse, compileScript } = frontend("vue/compiler-sfc");
const ts = frontend("typescript");
function dialog(file, initial, t) {
  const { descriptor } = parse(read(file), { filename: file });
  const script = compileScript(descriptor, { id: "test" });
  const { outputText } = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  Function("exports", "require", outputText)(exports, name => name === "./lean3docModel" ? model : name.endsWith("/overlayStack") ? overlay : frontend(name));
  const props = vue.reactive({ open: true, noticeLineId: "L1", ...initial });
  const events = [];
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const state = scope.run(() => exports.default.setup(props, { expose() {}, emit: (...args) => events.push(args) }));
  assert.match(descriptor.template.content, /<button[^>]*class="primary-action"[^>]*:disabled="disabled"/);
  return { state, props, events };
}

test("短发弹窗未选禁用，切行后不沿用旧分叉，提交中拒绝重复确认", async t => {
  const { state, props, events } = dialog("ShortShipForkDialog.vue", { preview }, t);
  assert.ok(state.disabled.value);
  state.confirm();
  assert.equal(events.length, 0);
  state.choice.value = hold;
  assert.equal(state.disabled.value, false);
  state.confirm();
  assert.deepEqual(events, [["confirm", { noticeLineId: "L1", urgent: false, fork: hold }]]);
  props.noticeLineId = "L2";
  await vue.nextTick();
  assert.ok(state.disabled.value);
  state.choice.value = release;
  props.busy = true;
  state.confirm();
  assert.equal(events.length, 1);
});

test("打包弹窗校验箱数、待拣量与指定接收人，关闭重开清空旧回报", async t => {
  const { state, props, events } = dialog("PackingReportDialog.vue",
    { picking: "20", recipients: [{ id: "S", name: "销售员" }] }, t);
  for (const boxes of ["", "-1", "1.2", "0", "2147483648"]) {
    state.draft.boxes = boxes;
    state.confirm();
  }
  Object.assign(state.draft, { boxes: "2", quantity: "20.0001" });
  state.confirm();
  Object.assign(state.draft, { quantity: "10.125", mark: " A ", notify: true, recipientId: "gone" });
  state.confirm();
  assert.equal(events.length, 0);
  state.draft.recipientId = "S";
  await vue.nextTick();
  state.confirm();
  assert.equal(events.length, 0);
  state.resolution.value = "KEEP_PICKING";
  state.confirm();
  assert.deepEqual(events, [["confirm", { noticeLineId: "L1", shortResolution: "KEEP_PICKING", quantity: "10.125", boxes: 2, mark: "A", remindUserId: "S" }]]);
  props.open = false;
  await vue.nextTick();
  props.open = true;
  await vue.nextTick();
  assert.deepEqual({ ...state.draft }, { quantity: "20", boxes: "", mark: "", notify: false, recipientId: "" });
});

test("明文 HTTP 下不依赖原生随机 UUID 方法", () => {
  for (const file of ["lean3docModel.ts", "PackingReportDialog.vue", "ShortShipForkDialog.vue"]) {
    assert.doesNotMatch(read(file), /crypto\s*(?:\?\.|\.)\s*randomUUID\s*\(/);
  }
});

test("回报幂等键绑定账套、单号、版本与内容，整单不带行字段", () => {
  let next = 0;
  const session = new Map();
  const make = model.packingRequests(() => String(++next), session);
  const draft = { boxes: 12, quantity: "100", mark: "箱唛", remindUserId: "S" };
  const all = make("A", "N", "7", draft);
  assert.deepEqual(all, { requestId: "1", packAll: true, expectedVersion: "7", cartonCount: 12, shippingMark: "箱唛", remindUserId: "S" });
  const partial = make("A", "N", "7", { ...draft, quantity: "60.0001", noticeLineId: "L", shortResolution: release });
  assert.deepEqual(partial, { ...all, requestId: "2", packAll: false, noticeLineId: "L", packedQty: "60.0001", shortResolution: release });
  const remount = model.packingRequests(() => String(++next), session);
  assert.deepEqual(remount("A", "N", "7", draft), all);
  assert.deepEqual(remount("A", "N", "7", { ...draft, quantity: "60.0001", noticeLineId: "L", shortResolution: release }), partial);
  assert.equal(new Set([all, partial, make("B", "N", "7", draft), make("A", "M", "7", draft),
    make("A", "N", "8", draft), make("A", "N", "7", { ...draft, boxes: 13 })].map(x => x.requestId)).size, 6);
});

test("急单全发要求显式勾选，待拣短发不能留柜", async t => {
  const { state, props, events } = dialog("ShortShipForkDialog.vue", { preview: { picking: "20", packed: "80", actual: "100" } }, t);
  state.confirm();
  assert.equal(events.length, 0);
  state.urgent.value = true;
  state.confirm();
  assert.deepEqual(events, [["confirm", { noticeLineId: "L1", urgent: true, fork: undefined }]]);
  props.preview.actual = "90";
  await vue.nextTick();
  assert.equal(state.urgent.value, false);
  state.urgent.value = true;
  state.choice.value = hold;
  state.confirm();
  assert.equal(events.length, 1);
});

test("目标差额缺省不推断，原值为零仍展示，退货严格按勾选传递", () => {
  for (const source of [undefined, {}, { costPrice: 8, recentPrice: 10 }, { targetPriceDifference: null }]) {
    assert.equal(model.priceDifference(source), undefined);
  }
  assert.equal(model.priceDifference({ targetPriceDifference: 0 }), "0");
  assert.equal(model.priceDifference({ targetPriceDifference: "-1.250000" }), "-1.250000");
  assert.match(read("../../../services/salesReturnApi.ts"), /reshipRequired: line.reshipRequired === true/);
  assert.match(read("../sales-order/SalesOrderForm.vue"), /differences\[index\] !== undefined/);
});

test("出库复用单据写入流程，跟踪默认逾期置顶且执行列同屏", () => {
  const adapter = read("../sales-out/useSalesOutDocument.ts");
  assert.match(adapter, /useDocumentModule\(\{/);
  assert.doesNotMatch(adapter, /useDraftReceipt|saveDocumentDraft|auditDocument|reverseDocument/);
  const spec = read("../../reports/salesReports.ts").split('entryId: "sales-order-tracking"')[1];
  assert.match(spec, /defaultSortField: "overdue",\s+defaultSortOrder: "desc"/);
  const visible = spec.split("{ visible: false")[0];
  for (const key of ["customerOrderNo", "customerMaterialCode", "positionName", "orderQty", "availableQty",
    "pickingQty", "packedQty", "inProductionQty", "backlogQty", "shippedQty", "closedShortQty", "reshipQty", "actions"]) {
    assert.ok(visible.includes('key: "' + key + '"'), key);
  }
});

test("销售大数量按四位小数保真，末位差额也须确认急发", () => {
  const raw = "99999999999999.9999";
  for (const key of ["availableNoticeQty", "urgentDirectQty", "reshipQty", "manualReleasedQty"]) {
    assert.equal(parseTradeJson('{"' + key + '":' + raw + '}')[key], raw);
  }
  const edge = { picking: "0.0001", packed: "99999999999999.9998", actual: raw };
  const view = model.shortShipView(edge);
  assert.ok(view.needsUrgent && view.hasPicking && view.quantityValid && !view.canConfirm);
  assert.ok(model.shortShipView({ ...edge, urgent: true }).canConfirm);
  for (const actual of ["0", "1e3", "NaN", "-1", "100.0001", "0.00001"]) {
    assert.equal(model.shortShipView({ ...preview, actual }).quantityValid, false);
  }
});

test("禁用文字在普通、弹窗和逾期行背景均满足对比度", () => {
  function luminance(hex) {
    const linear = hex.match(/../g).map(pair => parseInt(pair, 16) / 255)
      .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }
  for (const file of ["FulfillmentRows.vue", "PackingReportDialog.vue", "ShortShipForkDialog.vue",
      "../../../components/ui/AppButton.vue"]) {
    assert.match(read(file), /:disabled[^{]*\{[^}]*color: #576778/);
  }
  assert.match(read("../../../styles/workspace.css"),/:disabled[^{]*\{[^}]*color: var\(--uc-disabled-text\)/);
  assert.match(read("../../../components/report/ReportQueryPage.vue"), /class="tracking-links"[^]*?<AppButton size="xs" variant="link" v-if="canNotify"/);
  assert.match(read("../../../components/ui/AppButton.vue"), /\.app-button--xs\.app-button--link:disabled { color: #576778/);
  assert.ok((luminance("eff2f6") + 0.05) / (luminance("49576a") + 0.05) >= 5.26);
  for (const bg of ["f5f7f9", "ffffff", "fff5e7"]) {
    assert.ok((luminance(bg) + 0.05) / (luminance("576778") + 0.05) >= 5.26);
  }
});

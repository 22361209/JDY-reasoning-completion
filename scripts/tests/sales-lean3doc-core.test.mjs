import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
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
  Function("exports", "require", outputText)(exports, name => name === "./lean3docModel" ? model : frontend(name));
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
  assert.deepEqual(events, [["confirm", { noticeLineId: "L1", fork: hold }]]);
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
  state.confirm();
  assert.deepEqual(events, [["confirm", { noticeLineId: "L1", quantity: "10.125", boxes: 2, mark: "A", remindUserId: "S" }]]);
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

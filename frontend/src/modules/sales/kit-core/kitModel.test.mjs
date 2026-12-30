import { test } from "node:test";
import assert from "node:assert/strict";
import { addSupplier, cloneKit, decimal, display, pickRows, piecesPerKit, prefer, split, summarize } from "./kitModel.ts";

const offer = (id, preferred = false) => ({ id, code: id, name: id, price: "1.25", days: 3, preferred });
const part = (id, source, perKit) => ({ id, name: id, code: id, source, perKit, unit: "只", position: "左前上",
  enabled: true, audited: true, isKit: false, photo: "/image", offers: source === "made" ? [] : [offer("A", true), offer("B")] });
const arm = part("arm", "made", "10"), boot = part("boot", "purchased", "4");
const liner = part("liner", "packaging", "0.1001"), box = part("box", "carton", "1");
const kit = { id: "k", code: "14", name: "套装", parts: [arm, boot, liner, box] };
const identity = { id: "new", code: "10", name: "新套装" };

test("copies 14 into 10 or 4 without sharing quotes or counting packaging", () => {
  const small = cloneKit(kit, identity, new Set(["boot"]));
  const four = cloneKit(kit, { ...identity, code: "4" }, new Set(["arm"]));
  assert.deepEqual([kit, small, four].map(piecesPerKit), ["14", "10", "4"]);
  four.parts[0].offers[0].price = "9";
  assert.equal(boot.offers[0].price, "1.25");
  assert.throws(() => cloneKit(kit, identity, new Set(["box"])));
  assert.throws(() => cloneKit(kit, identity, new Set(["missing"])));
  assert.throws(() => cloneKit(kit, kit, new Set()));
});

test("mixed totals keep sets separate from units", () => {
  const lines = [{ kit, boxes: 30 }, { kit: cloneKit(kit, identity, new Set(["boot"])), boxes: 20 }];
  assert.deepEqual(summarize(lines), { totalKits: "50", totalProductPieces: "620", standalonePieces: "0" });
  assert.deepEqual(summarize(lines, "3"), { totalKits: "50", totalProductPieces: "623", standalonePieces: "3" });
  assert.throws(() => summarize(lines, "-1"));
});

test("zero, negative, nested, inactive, duplicate and over-limit parts fail closed", () => {
  for (const delta of [{ perKit: "0" }, { perKit: "-2" }, { isKit: true }, { id: "k" },
    { enabled: false }, { position: "" }, { perKit: "1.000000001" }])
    assert.throws(() => piecesPerKit({ ...kit, parts: [{ ...arm, ...delta }, box] }));
  assert.throws(() => piecesPerKit({ ...kit, parts: [arm, arm, box] }));
  assert.throws(() => piecesPerKit({ ...kit, parts: [box, ...Array.from({length:64}, (_, i) => part(String(i),"made","1"))] }));
  for (const n of [0, -1, 1.2, 1000001]) assert.throws(() => pickRows(kit, n));
});

test("split groups net needs with exact fractional limits and ties", () => {
  const stock = new Map([["arm","19"],["boot","7"],["liner","0.3002"],["box","10"]]);
  const plan = split(kit, 3, stock, new Map());
  assert.equal(plan.ready, 1);
  assert.deepEqual(plan.bottlenecks.map(p => p.id), ["arm","boot"]);
  assert.equal(plan.production[0].shortage, "11");
  assert.deepEqual(plan.groups.get("A").map(g => g.shortage), ["5","0.0001"]);
  const changed = split(kit, 3, stock, new Map([["boot","B"]]));
  assert.equal(changed.groups.get("A").length, 1);
  assert.equal(changed.groups.get("B")[0].selected.days, 3);
  assert.equal(boot.offers[0].preferred, true);
  assert.throws(() => split(kit, 3, stock, new Map([["boot","C"]])));
  assert.throws(() => split(kit, 3, new Map([["box","-1"]]), new Map()));
});

test("unquoted new supplier stays pending, fourth supplier refused", () => {
  const updated = addSupplier(boot, { id: "C", name: "新供应商", code: "C" });
  const changed = { ...kit, parts: [updated, box] };
  assert.equal(split(changed, 1, new Map(), new Map()).groups.get(null)[0].selected.id, "C");
  assert.throws(() => addSupplier(updated, { id: "D" }));
  assert.throws(() => addSupplier(boot, { id: "A" }));
  assert.throws(() => prefer(boot, "unknown"));
  assert.equal(prefer(updated, "B").offers[1].preferred, true);
  assert.equal(boot.offers.length, 2);
});

test("no default never selects the first supplier and ample stock caps at order", () => {
  const changed = { ...kit, parts: [{ ...boot, offers: [offer("A")] }, box] };
  assert.equal(split(changed, 1, new Map(), new Map()).groups.get(null)[0].selected, undefined);
  const full = split(changed, 1, new Map([["boot","99"],["box","9"]]), new Map());
  assert.equal(full.ready, 1);
  assert.deepEqual(full.bottlenecks, []);
  assert.equal(full.groups.size, 0);
});

test("packing projections include box and small quantities without float drift", () => {
  assert.deepEqual(pickRows(kit, 3).map(p => p.total), ["30","12","0.3003","3"]);
  assert.equal(display(decimal("999999999999.12345678")), "999999999999.12345678");
  assert.equal(display(0n), "0");
});

// Run the real SFC setup functions inside Vue's component lifecycle without a DOM.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileScript, parse } from "vue/compiler-sfc";
import { createRenderer, h, nextTick, reactive } from "vue";
import * as model from "./kitModel.ts";

function mount(t, name, initial) {
  const file = name + ".vue";
  const { descriptor } = parse(readFileSync(new URL(file, import.meta.url), "utf8"), { filename: file });
  const { content } = compileScript(descriptor, { id: name });
  const require = createRequire(import.meta.url);
  const ts = require("typescript");
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  Function("exports", "require", outputText)(exports, key =>
    key === "./kitModel" ? model : key.endsWith(".vue") ? {} : require(key));
  const renderer = createRenderer({ createElement: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} });
  const props = reactive(initial), events = [];
  let state;
  const app = renderer.createApp({ setup() {
    state = exports.default.setup(props, { expose() {}, emit: (...args) => events.push(args) });
    return () => h("div");
  } });
  app.mount({});
  t.after(() => app.unmount());
  return { state, props, events, template: descriptor.template.content };
}

for (const mode of ["supplier", "product", "kit"]) {
  test(mode + " keeps input and pending save across equivalent props", async t => {
    const receipt = Promise.withResolvers();
    const access = { canCreateSupplier: true, canCreateProduct: true, createSupplier: () => receipt.promise,
      createKit: () => receipt.promise, createProduct: () => receipt.promise };
    const { state, props, events } = mount(t, "KitQuickCreate", { kit, access, mode, target: boot });
    Object.assign(state.product, { name: "新品", code: "X", position: "左前", unit:"只" });
    state.supplier.name = "星海";
    props.access = { ...access };
    props.kit = structuredClone(kit);
    props.target = structuredClone(boot);
    await nextTick();
    assert.deepEqual(events, []);
    assert.equal(state.product.code, "X");
    assert.equal(state.supplier.name, "星海");
    const saving = state.save();
    props.access = { ...access, canCreateSupplier: mode === "supplier", canCreateProduct: mode !== "supplier" };
    await nextTick();
    receipt.resolve({ id: "C", code: "X", name: "新档案", unit: "只" });
    await saving;
    assert.deepEqual(events.map(e => e[0]), ["saved"]);
    const saved = events[0][1];
    if (mode === "supplier") assert.equal(saved.parts[1].offers.at(-1).id, "C");
    if (mode === "product") assert.equal(saved.parts.at(-1).id, "C");
    if (mode === "kit") assert.equal(saved.id, "C");
  });
}

test("revoking the relevant create permission invalidates a pending receipt", async t => {
  const receipt = Promise.withResolvers();
  const access = { canCreateSupplier: true, createSupplier: () => receipt.promise };
  const { state, props, events } = mount(t, "KitQuickCreate", { kit, access, mode: "supplier", target: boot });
  state.supplier.name = "星海";
  const saving = state.save();
  props.access = { ...access, canCreateSupplier: false };
  await nextTick();
  receipt.resolve({ id: "C", name: "星海", code: "X" });
  await saving;
  assert.deepEqual(events, [["close"]]);
});

test("equivalent line and stock refresh preserves supplier without emitting empty choices", async t => {
  const stock = new Map([["boot", "1"], ["arm", "1"]]);
  const { state, props, events } = mount(t, "KitSupplyPanel", { orderLineKey: "L", kit, stock, boxes: 2 });
  state.switches.value.set("boot", "B");
  await nextTick();
  props.stock = new Map([["arm", "1"], ["boot", "1.00"]]);
  props.kit = structuredClone(kit);
  await nextTick();
  assert.equal(state.plan.value.groups.get("B")?.[0].id, "boot");
  assert.deepEqual(events, [["change", new Map([["boot", "B"]])]]);
  props.stock.set("boot", "2");
  await nextTick();
  assert.deepEqual(events.at(-1), ["change", new Map()]);
  state.switches.value.set("boot", "B");
  await nextTick();
  props.orderLineKey = "L2";
  await nextTick();
  assert.equal(state.switches.value.size, 0);
});

test("busy and submitting disable the selector and guard its handler", async t => {
  const { state, props, events, template } = mount(t, "KitSupplyPanel", { orderLineKey: "L", kit, stock: new Map(), boxes: 1 });
  assert.match(template, /<select[^>]*:disabled="locked \|\|/);
  const gap = state.plan.value.groups.get("A")[0];
  for (const flag of ["busy","submitting"]) {
    props[flag] = true;
    const target = { value: "B" };
    state.choose(gap, { target });
    await nextTick();
    assert.equal(target.value, "A");
    assert.deepEqual(events, []);
    props[flag] = false;
  }
  state.choose(gap, { target: { value: "B" } });
  await nextTick();
  assert.deepEqual(events, [["change", new Map([["boot", "B"]])]]);
});

test("equivalent shipment retains checks and carton progress, new task or recipe resets", async t => {
  const { state, props, events } = mount(t, "KitPackingCard", { shipmentKey: "S", kit: structuredClone(kit), boxes: 2 });
  function checkAll() { for (const p of kit.parts) state.checked.value.add(p.id); }
  checkAll();
  state.confirm();
  state.checked.value.add("boot");
  props.kit = structuredClone(kit);
  await nextTick();
  assert.equal(state.completed.value, 1);
  assert.ok(state.checked.value.has("boot"));
  checkAll();
  state.confirm();
  assert.deepEqual(events.map(e => e[1]), [1, 2]);
  props.shipmentKey = "S2";
  await nextTick();
  assert.equal(state.completed.value, 0);
  checkAll();
  props.kit.parts[0].perKit = "11";
  await nextTick();
  assert.equal(state.checked.value.size, 0);
  assert.deepEqual(events.slice(2), [["reset"], ["reset"]]);
});

test("清空零卖只数再归零，拆供重建后所选供应商与提交值一致", async t => {
  const props = { orderLineKey: "L", kit, stock: new Map(), boxes: 1, choices: new Map() };
  const first = mount(t, "KitSupplyPanel", props);
  const gap = first.state.plan.value.groups.get("A")[0];
  first.state.choose(gap, { target: { value: "B" } });
  await nextTick();
  const choices = first.events.at(-1)[1];
  assert.throws(() => summarize([{ kit, boxes: 1 }], ""));
  assert.equal(summarize([{ kit, boxes: 1 }], "0").totalProductPieces, "14");
  const second = mount(t, "KitSupplyPanel", { ...props, choices });
  const selected = second.state.plan.value.groups.get("B")[0].selected;
  assert.equal(selected.id, "B");
  assert.deepEqual(Object.fromEntries(choices), { boot: selected.id });
  second.state.selectSupplier("boot", "A");
  assert.deepEqual(second.events, [["change", new Map([["boot", "A"]])]]);
});

test("草稿可重存，数量四位、报价八位、交期空值和整数边界", () => {
  const draft = structuredClone(kit);
  const row = draft.parts[1], bid = row.offers[0];
  row.audited = false;
  row.perKit = "1.0001";
  bid.price = "1.12345678";
  bid.days = model.leadDays("");
  assert.equal(bid.days, null);
  assert.equal(piecesPerKit(draft), "11.0001");
  bid.days = model.leadDays("2147483647");
  assert.equal(summarize([{ kit: draft, boxes: 1 }], "0.0001").totalProductPieces, "11.0002");
  assert.throws(() => summarize([], "0.00001"), /四位/);
  bid.days++;
  assert.throws(() => piecesPerKit(draft), /交期/);
  bid.days = 0;
  row.perKit = "1.00001";
  assert.throws(() => piecesPerKit(draft), /四位/);
});

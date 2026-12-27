import { test } from "node:test";
import assert from "node:assert/strict";
import { addSupplier, cloneKit, decimal, display, pickRows, piecesPerKit, prefer, split, summarize } from "./kitModel.ts";

const offer = (id, preferred = false) => ({ id, code: id, name: id, price: "1.25", days: 3, preferred });
const part = (id, source, perKit) => ({ id, name: id, code: id, source, perKit, unit: "只", position: "左前上",
  enabled: true, isKit: false, photo: "/image", offers: source === "made" ? [] : [offer("A", true), offer("B")] });
const arm = part("arm", "made", "10"), boot = part("boot", "purchased", "4");
const liner = part("liner", "packaging", "0.10000001"), box = part("box", "carton", "1");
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
  const stock = new Map([["arm","19"],["boot","7"],["liner","0.30000002"],["box","10"]]);
  const plan = split(kit, 3, stock, new Map());
  assert.equal(plan.ready, 1);
  assert.deepEqual(plan.bottlenecks.map(p => p.id), ["arm","boot"]);
  assert.equal(plan.production[0].shortage, "11");
  assert.deepEqual(plan.groups.get("A").map(g => g.shortage), ["5","0.00000001"]);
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
  assert.deepEqual(pickRows(kit, 3).map(p => p.total), ["30","12","0.30000003","3"]);
  assert.equal(display(decimal("999999999999.12345678")), "999999999999.12345678");
  assert.equal(display(0n), "0");
});

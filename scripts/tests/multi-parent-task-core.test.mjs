import test from "node:test";
import assert from "node:assert/strict";
import {
  createGrid, edit, insertAfter, remove, select, selected, totals, trimQuantity
} from "../../frontend/src/modules/production/multiparent/masterDetailModel.ts";

const part = {
  materialLineId: "1", code: "A", name: "轴套", unit: "件",
  materialQty: "1", productQty: "3", lossRate: "5", fixedLossQty: "0.1"
};
const left = {
  code: "K8044LB", name: "前下摆臂 L", unit: "件", version: "V2", warehouse: "一厂",
  components: [part], sources: [{ id: "p1", label: "计划 1" }, { id: "p2", label: "计划 2" }]
};
const right = {
  ...left, code: "K8044RB", name: "前下摆臂 R", version: "V3", warehouse: "二厂",
  components: [{ ...part, code: "B", materialQty: "2" }], sources: []
};
const catalog = [left, right];

function three() {
  let grid = edit(createGrid(), 1, { code: left.code }, catalog);
  grid = edit(grid, 1, { qty: "2", due: "2027-01-02", sourceLineId: "p1" }, catalog);
  grid = edit(insertAfter(grid, 1), 2, { code: right.code, qty: "3" }, catalog);
  grid = edit(insertAfter(grid, 2), 3, { code: left.code, qty: "5" }, catalog);
  return edit(grid, 3, { due: "2027-01-03", sourceLineId: "p2" }, catalog);
}

test("instant expansion and context follow selection even for repeated product and component IDs", () => {
  let grid = three();
  for (const [id, code, qty] of [[1, "A", "0.8"], [2, "B", "2.2"], [3, "A", "1.85"], [1, "A", "0.8"]]) {
    grid = select(grid, id);
    const { row, title } = selected(grid);
    assert.equal(title, `当前母件：行${id} · ${row.code} ${row.bom.name}`);
    assert.equal(row.details.length, 1);
    assert.equal(row.details[0].parentLineId, id);
    assert.equal(row.details[0].code, code);
    assert.equal(row.details[0].requiredQty, qty);
  }
  assert.equal(selected(grid).title, "当前母件：行1 · K8044LB 前下摆臂 L");
  assert.notEqual(grid.rows[0].details[0], grid.rows[2].details[0]);
});

test("only edited row changes and fixed loss is charged once for a batch", () => {
  const grid = three();
  const next = edit(grid, 1, { qty: "10.0000" }, catalog);
  assert.equal(next.rows[0].details[0].unitWithLoss, "0.45");
  assert.equal(next.rows[0].details[0].requiredQty, "3.6");
  assert.equal(grid.rows[0].details[0].requiredQty, "0.8");
  assert.equal(next.rows[1], grid.rows[1]);
  assert.equal(next.rows[2], grid.rows[2]);
  assert.deepEqual(next.rows.map(r => r.sourceLineId), ["p1", "", "p2"]);
  assert.equal(next.rows[2].due, "2027-01-03");
  assert.equal(next.selectedId, 3);
});

test("remove selects next then previous, preserves one row and never recycles IDs", () => {
  let grid = remove(select(three(), 2), 2);
  assert.equal(grid.selectedId, 3);
  assert.equal(selected(grid).title, "当前母件：行2 · K8044LB 前下摆臂 L");
  grid = remove(grid, 3);
  assert.equal(grid.selectedId, 1);
  assert.equal(remove(grid, 1), grid);
  grid = insertAfter(grid, 1);
  assert.equal(grid.selectedId, 4);
  assert.equal(remove(grid, 1).selectedId, 4);
  assert.equal(remove(select(three(), 1), 1).selectedId, 2);
  assert.throws(() => edit(grid, 2, { qty: "1" }, catalog), RangeError);
});

test("unknown, ambiguous or replaced code clears stale source, version and details", () => {
  const grid = three();
  for (const code of ["", "K8044", "无效"]) {
    const row = edit(grid, 1, { code }, catalog).rows[0];
    assert.equal(row.details.length, 0);
    assert.equal(row.sourceLineId, "");
    assert.equal(row.bom, undefined);
  }
  assert.match(edit(grid, 1, {}, [left, left]).rows[0].error, /不唯一/);
  const row = edit(grid, 1, { code: right.code }, catalog).rows[0];
  assert.equal(row.warehouse, "二厂");
  assert.equal(row.bom.version, "V3");
  assert.equal(row.sourceLineId, "");
  assert.equal(row.details[0].code, "B");
  assert.match(edit(grid, 2, { sourceLineId: "p1" }, catalog).rows[1].error, /源单/);
  assert.match(edit(grid, 1, { start: "2027-02-01" }, catalog).rows[0].error, /日期/);
});

function preview(qty, changes = {}) {
  const bom = { ...left, components: [{ ...part, lossRate: "0", fixedLossQty: "0", ...changes }] };
  return edit(createGrid(), 1, { code: left.code, qty }, [bom]).rows[0];
}

test("exact four-place execution ceiling, storage limits and grouped display", () => {
  assert.equal(preview("1").details[0].requiredQty, "0.3334");
  assert.equal(preview("3").details[0].requiredQty, "1");
  assert.equal(preview(".0001").details[0].requiredQty, "0.0001");
  const max = "99999999999999.9999";
  assert.equal(preview(max, { productQty: "1" }).details[0].requiredQty, max);
  assert.match(preview(max, { materialQty: "4" }).error, /超限/);
  assert.equal(trimQuantity("001.2000"), "1.2");
  assert.equal(totals([{ qty: max, unit: "件" }, { qty: "0.0001", unit: "件" }, { qty: "1.00", unit: "kg" }]),
    "100000000000000 件 · 1 kg");
});

test("invalid quantity never shows the previous batch or a partial BOM", () => {
  const grid = three();
  for (const qty of ["", "-1", "0", "1e6", "0.00001", "100000000000000"]) {
    const row = edit(grid, 1, { qty }, catalog).rows[0];
    assert.ok(row.error);
    assert.equal(row.details.length, 0);
  }
  for (const changes of [{ productQty: "0" }, { materialQty: "0" }, { fixedLossQty: "-1" }, { lossRate: "100000" }])
    assert.ok(preview("1", changes).error);
  assert.match(edit(grid, 1, {}, [{ ...left, components: [part, part] }]).rows[0].error, /标识/);
});

test("enforce per-row and whole-task limits before expansion", () => {
  const components = Array.from({ length: 501 }, (_, i) => ({ ...part, materialLineId: String(i) }));
  const bom = { ...left, components: components.slice(0, 500) };
  let grid = createGrid();
  assert.match(edit(grid, 1, { code: left.code }, [{ ...left, components }]).rows[0].error, /500/);
  for (let id = 1; id <= 100; id++) {
    if (id > 1) grid = insertAfter(grid, id - 1);
    if (id <= 11) grid = edit(grid, id, { code: left.code }, [bom]);
  }
  assert.equal(grid.rows[9].details.length, 500);
  assert.match(grid.rows[10].error, /5000/);
  assert.throws(() => insertAfter(grid, 100), RangeError);
});

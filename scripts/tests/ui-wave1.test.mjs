import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { actionVariant, defineAction, normalizeActions } from "../../frontend/src/components/actions/actionRegistry.ts";

const read = file => readFileSync(new URL("../../frontend/src/" + file, import.meta.url), "utf8");
const workspace = read("styles/workspace.css");
const pool = read("modules/outsourcing/VendorPool.vue");

test("sortable query columns retain their Chinese labels and applied purchase filters", () => {
  const definitions = read("components/list/useDataListDefinition.ts");
  for (const [name, count] of [["inventory-query-list", 8], ["stock-alert-list", 11], ["purchase-summary-report", 24]]) {
    const group = definitions.split('"' + name + '": {')[1].split("columns: [")[1].split("]")[0];
    const columns = group.split("\n").filter(line => line.includes("visible: true"));
    assert.equal(columns.length, count);
    for (const column of columns) assert.match(column, /title: "[^"]*\p{Script=Han}/u);
  }
  assert.match(definitions, /field: "requiredQty", title: "任务总需"/);
  const list = read("components/DataListPage.vue");
  assert.match(list, /<TableCoreHeaderCell\s+v-else\s+:title="column.title"/);
  assert.match(list, /purchase-summary-report' && appliedReport && !filtersExpanded/);
  assert.match(list, /purchaseFilterCount = computed\([\s\S]*?appliedReport.value\?\.columnFilters/);
  assert.match(read("styles/base.css"), /\.report-sort-button \{\s*flex: 0 0 18px;\s*width: 18px/);
});

test("print menu starts at its trigger and clamps to both content edges", () => {
  const menu = read("components/TradeOutputMenu.vue");
  assert.match(menu, /left: 0; right: auto/);
  const expression = menu.match(/node.style.left = (.+) \+ "px";/)[1];
  const place = Function("left", "right", "rect", "node", "return " + expression);
  for (const [x, expected] of [[5, 76], [76, 76], [350, 350], [980, 830]]) {
    assert.equal(x + place(76, 1012, {left:x}, {offsetWidth:182}), expected);
  }
  assert.match(menu, /observer.disconnect\(\)/);
});

test("367 master view prioritizes available audit, otherwise edit, with a single primary action", () => {
  const record = read("modules/master-data/MasterDataRecordPage.vue");
  assert.match(record,/defineAction\("save", \{ visible: !props.readOnly, title: props.canMaintain \? undefined : permissionReason/);
  assert.match(record,/class="document-identity"[^]*<StatusStamp[^]*<ActionBar document-mode master-record/);
  assert.doesNotMatch(record,/button\[data-action="create"\]\.app-button--default:enabled/);
  assert.doesNotMatch(workspace,/\.master-record-page [^{]*button\[data-action="create"\]/);
  assert.equal(defineAction("create").label,"新增");
  assert.doesNotMatch(record,/请先在更多中反审核/);
  assert.match(record, /<CostCardEditor[^]*?<template #navigation>[^]*?returnToRecord[^]*?<\/CostCardEditor>/);
  assert.match(read("modules/master-data/costing/CostCardEditor.vue"), /class="cost-bar pinned">\s*<slot name="navigation"/);
  assert.match(record,/canAuditMasterDraft\(props.auditState\)/);
  assert.match(record,/defineAction\("audit",[^]*isMasterDataDraft\(protectedAuditStatus.value\)[^]*enabled: canAudit.value/);
  assert.match(workspace,/\.master-record-page \.document-command-actions > \.action-bar \{[^}]*flex-wrap: nowrap/);
  for (const [keys,primary] of [[["edit","create","audit"],"audit"],[["edit","create"],"edit"],[["save","create","audit"],"save"]]) {
    const actions=normalizeActions(keys.map(key=>defineAction(key,{enabled:true})),true,true);
    assert.deepEqual(actions.filter(item=>item.variant==="primary").map(item=>item.key),[primary]);
    assert.equal(actions.find(item=>item.key==="create").variant,"default");
  }
  assert.doesNotMatch(record, /master-record-foot|master-record-bottom-(save|delete)/);
  assert.match(record, /testId: "master-record-delete"/);
  const order = ["save","create","sourceSelect","edit","audit","reverse","freeze","unfreeze","close","unclose","void","redReverse","delete","print","export"];
  assert.deepEqual(normalizeActions(order.toReversed().map(key=>defineAction(key)),true).map(a=>a.key),order);
  assert.equal(normalizeActions([defineAction("edit")], true, true)[0].variant, "primary");
  assert.equal(actionVariant("edit", false), "default");
  assert.deepEqual(normalizeActions([defineAction("edit"), defineAction("save")], true).map(a => a.variant),
    ["primary", "default"]);
  assert.match(workspace, /\[data-action="save"\]\):disabled[^{]*\{[^}]*background: var\(--uc-disabled-bg\)/);
  assert.doesNotMatch(workspace, /border: 1px dashed white/);
});

test("vendor actions and fitment actions stick to the inner edge of the scrollport", () => {
  assert.match(pool, /col\("actions","操作"/);
  assert.match(read("components/table/useTableLayout.ts"), /c.key === "actions".*\? "right"/);
  assert.match(read("components/table/TableCore.vue"), /column.fixed === "right"[^]*?position: "sticky"[^]*?right: .*fixedOffsetRight/);
  assert.match(read("modules/master-data/fitment/ProductFitmentPage.vue"), /\.col--right\) \{ right: 0;/);
  assert.match(workspace, /with-settings \{ grid-template-columns: minmax\(0, 1fr\) 34px/);
});

test("transfer quantity fits after both warehouses without scrolling away the code", () => {
  const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
  const { transformSync } = createRequire(require.resolve("vite"))("esbuild");
  const source = read("components/entry-table/useEntryTableColumns.ts");
  const module = {exports:{}};
  Function("module", "require", transformSync(source, {loader:"ts", format:"cjs"}).code)(module,
    id => id === "../../app/displayMode" ? require("./src/app/displayMode.ts") : require(id));
  const columns = module.exports.buildDefaultEntryColumns({showTargetWarehouseColumn:true, testPrefix:"stock-transfer"});
  const visible = columns.filter(c => c.visible);
  assert.ok(visible.filter(c=>["warehouse","targetWarehouse"].includes(c.key)).every(c=>c.headerMinWidth >= 144));
  assert.equal(columns.find(c=>c.key==="unitPrice").width,110);
  const beforeQuantity = visible.slice(0, visible.findIndex(c => c.key === "qty") + 1);
  assert.deepEqual(beforeQuantity.map(c => c.key), ["rowNo","productCode","productName","spec","unit","warehouse","targetWarehouse","qty"]);
  assert.ok(beforeQuantity.reduce((width,c) => width + Math.max(c.width, c.key === "unit" ? 72 : 0), 0) <= 790);
  const entry = read("components/EntryTable.vue");
  assert.match(entry, /onMounted\(\(\) => \{[^}]*viewport.scrollLeft = 0/);
  assert.match(entry, /function focusQuantity[\s\S]*?input.focus\(\{ preventScroll: true \}\)/);
});

test("production forms share compact product details and preserve totals", () => {
  const form = read("components/DocumentForm.vue");
  const task = read("modules/production/production-task/ProductionTaskForm.vue");
  const product = read("modules/production/product-in/ProductInForm.vue");
  assert.match(product, /#headFields>[^]*?product-in-mold/);
  assert.match(form, /name="headFields" \/>[^]*?<\/section>\s*<slot name="productionFields"/);
  for (const source of [form, task]) assert.ok(source.includes(':aria-expanded="productExpanded"'));
  assert.match(workspace, /@media \(max-width: 1280px\)[^]*?production-info:not\(\.expanded\)/);
  assert.match(task, /production-task-head-fields[^]*?task-stats[^]*?#footer=[^]*?matchingCount \+ ' 行'/);
  assert.match(read("modules/production/material-issue/MaterialIssueForm.vue"), /weighing-fields \{[^}]*max-height:[^}]*overflow:auto/);
});

test("scrap notices are suppressed and the flow dialog exposes page and total", () => {
  assert.match(read("app/deliveryEntryPolicy.ts"), /case "outsourcing-scrap-list":\s*return ""/);
  assert.match(pool, /role="dialog" aria-modal="true" aria-label="明细流水"/);
  assert.match(pool, /modal-mask vendor-mask/);
  assert.match(pool, /modalLayer\(element,dismiss\)/);
  assert.match(pool, /:page="flowPage" :pages="pages\(flowTotal\)" :pagination="pagination\(flowTotal,'flow'\)"/);
  assert.match(read("components/StandardListPage.vue"), /共 {{ pagination.total }} 条[^]*?第 {{ page }} \/ {{ pages }} 页/);
});

test("entry controls keep white strokes on keyboard focus, hover and press", async () => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><main class="erp-shell"><section class="content-area">
      <span class="entry-row-no"><span class="entry-row-no__quick-actions">
        <button data-action="add">+</button><button data-action="remove">−</button>
      </span></span></section></main>`);
    for (const name of ["tokens", "base", "workspace"]) await page.addStyleTag({content:read("styles/" + name + ".css")});
    for (const action of ["add", "remove"]) {
      const button = page.locator('[data-action="' + action + '"]');
      const white = async state => {
        const colors = await button.evaluate((el, pseudo) => {
          const parts = [getComputedStyle(el).color, getComputedStyle(el, "::before").backgroundColor];
          if (el.dataset.action === "add") parts.push(getComputedStyle(el, "::after").backgroundColor);
          return { active: !pseudo || el.matches(pseudo), parts };
        }, state);
        assert.ok(colors.active, action + state);
        assert.deepEqual(colors.parts, Array(action === "add" ? 3 : 2).fill("rgb(255, 255, 255)"), action + state);
      };
      await page.keyboard.press("Tab");
      await white(":focus-visible");
      await button.hover();
      await white(":hover");
      await page.mouse.down();
      await white(":active");
      await page.mouse.up();
      await page.mouse.move(0, 0);
      await button.focus();
      await white(":focus");
    }
  } finally {
    await browser.close();
  }
});

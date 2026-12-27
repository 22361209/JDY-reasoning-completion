import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { checkConstitution } from "../ui-constitution-check.mjs";
import { documentLifecycleStatusLabel } from "../../frontend/src/app/documentLifecyclePolicy.ts";

const root = new URL("../../frontend/src/", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8");
const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const { buildSync } = createRequire(require.resolve("vite"))("esbuild");
function load(file) {
  const { outputFiles } = buildSync({
    entryPoints: [decodeURIComponent(new URL(file, root).pathname)], write: false,
    bundle: true, platform: "node", format: "cjs", external: ["vue"]
  });
  const module = { exports: {} };
  Function("module", "require", outputFiles[0].text)(module, require);
  return module.exports;
}
const { cellValue, useDataListSummary } = load("components/list/useDataListSummary.ts");

test("quantity summaries do not inherit a hidden currency, money summaries retain it", () => {
  const columns = require("vue").ref([{ field: "billNo" }, { field: "qty" }]);
  const summary = useDataListSummary(columns, { value: [{ currency: "CNY", qty: "1.5", amount: "43" }] }, {value:false});
  const group = summary.listSummaryTotals.value[0];
  assert.equal(summary.listSummaryFooterValue("billNo", group), "本页合计");
  assert.equal(summary.listSummaryFooterValue("qty", group), "1.5");
  columns.value.push({field:"amount"});
  assert.equal(summary.listSummaryFooterValue("billNo", group), "本页合计 CNY");
  assert.equal(summary.listSummaryFooterValue("amount", group), "43.00");
});

test("list time is the recorded local time and leaves identifiers intact", () => {
  for (const field of ["operatedAt", "updatedAt"]) {
    for (const zone of ["+08:00", ".987654Z", "-0600"]) {
      const row = { [field]: "2026-12-27T07:08:09" + zone };
      assert.equal(cellValue(row, { field }), "2026-12-27 07:08:09");
      assert.equal(cellValue({code:row[field]}, {field:"code"}), row[field]);
    }
  }
});

test("both list renderers use the lifecycle label without changing execution states", () => {
  for (const [key, label] of [["DRAFT","草稿"],["AUDITED","已审核"],["部分收","部分收"]]) {
    assert.equal(documentLifecycleStatusLabel(key), label);
  }
  for (const file of ["components/DataListPage.vue","modules/purchase/OrderTracking.vue"])
    assert.match(read(file), /class="status-pill"[^>]*documentLifecycleStatusLabel/);
});

test("tablet stock entry includes the whole price column before the settings rail", () => {
  const { buildDefaultEntryColumns } = load("components/entry-table/useEntryTableColumns.ts");
  for (const testPrefix of ["stock-count","stock-count-gain","stock-count-loss","other-stock-in","other-stock-out"]) {
    const columns = buildDefaultEntryColumns({testPrefix}).filter(c => c.visible);
    const index = columns.findIndex(c => c.key === "unitPrice");
    assert.ok(index > 0 && columns[index].bulkFillable);
    assert.ok(columns.slice(0, index + 1).reduce((n,c) => n + c.width, 0) <= 900);
  }
});

test("secondary actions cannot compete with save, confirm or preview", () => {
  for (const file of ["modules/system/permission/PermissionMatrixPage.vue","modules/system/user/UserManagementPage.vue",
    "modules/sales/catalog-core/InquiryWorkbenchPage.vue","shared/ui-constitution/DualTrackMaterialPicker.vue"]) {
    assert.doesNotMatch(read(file), /data-kind="create"/);
    assert.deepEqual(checkConstitution(file, read(file)), []);
  }
  assert.match(read("components/ActionBar.vue"), /"refresh", "export"/);
});

test("entry forms share the date binding and quantity footer", () => {
  const outsourcing = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  for (const form of [outsourcing, read("modules/finance/CashTransferForm.vue"), read("modules/production/material-scrap/MaterialScrapForm.vue")])
    assert.match(form, /<BillDate\s+v-model="[^"]+\.billDate"/);
  for (const table of [outsourcing, read("components/MaterialScrapEntryTable.vue")])
    assert.match(table, /#footer[^]*<EntryQuantityTotals/);
  assert.match(read("components/BillDate.vue"), /type="date" v-model="value" v-bind="\$attrs"/);
});

test("mobile balloon hits stay larger than the artwork and qualitative measurements are hidden", () => {
  const canvas = read("modules/quality/DrawingBalloonCanvas.vue");
  assert.match(canvas, /compact \? 10 : 15/);
  assert.match(canvas, /hitTest\(.*compact.value \? 22 : 18/);
  assert.match(read("modules/quality/QualityWorkbench.vue"), /item.kind === 'QUANTITATIVE' && 'nominal' in item/);
});

test("toast reserves space, only its dismiss button captures taps", () => {
  const css = read("styles/workspace.css");
  assert.match(css, /\.doc-toast \{[^}]*order: -10;[^}]*pointer-events: none/);
  assert.match(css, /\.doc-toast button \{[^}]*pointer-events: auto/);
  assert.match(read("components/report/ReportQueryPage.vue"), /class="report-source-readonly" :title="sourceTraceNote\(row\)"/);
});

test("shared document commands keep fullscreen beside pager and stamp with Escape available", () => {
  const page = read("components/StandardDocPage.vue");
  assert.doesNotMatch(page, /entry-heading|<strong>\{\{ title/);
  assert.match(page, /<template #actions>\s*<slot name="actions" \/>\s*<button[^>]*data-testid="entry-fullscreen"[\s\S]+?<RecordPager v-if="!full"[\s\S]+?<DocStamp v-if="!full && statusLabel"/);
  assert.match(page, /@keydown.esc="escape"/);
  assert.match(page, /function escape\([\s\S]*?event.defaultPrevented[\s\S]*?toggleFull\(\)/);
  const styles = read("styles/workspace.css");
  assert.match(styles, /\.standard-doc \.document-command-actions > \.action-bar \{ flex-wrap:nowrap/);
  assert.doesNotMatch(styles, /\.entry-full [^{]*\.document-head/);
  assert.match(read("modules/production/production-task/ProductionTaskForm.vue"), /production-task-head-fields">\s*<div [^>]*class="task-stats"/);
  assert.match(read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue"), /class="requisition-tools">[\s\S]+?data-testid="paste-start"[\s\S]+?<PurchasePlanningEntryTable/);
});

test("settings share the compact header and lookup buttons have the same borderless hit area", () => {
  const header = read("components/DocumentCommandHeader.vue");
  assert.match(header, /compactTitle: true/);
  assert.match(header, /<slot name="actions" \/>\s*<div v-if="statusLabel" class="status-stamp"/);
  assert.match(read("modules/inventory/opening-stock/OpeningStockPage.vue"), /#actions>[\s\S]+?opening-stock-activation[\s\S]+?<\/DocumentCommandHeader>/);
  assert.match(read("modules/print/PrintSettingsView.vue"), /v-if="!designing" class="semantic-title"/);
  const css = read("styles/workspace.css");
  assert.match(css, /button:is\(\.master-selector__open, \.selector-trigger\) \{[^}]*min-width:26px;[^}]*min-height:26px;[^}]*border:0;[^}]*background:transparent;/);
  assert.doesNotMatch(read("styles/base.css"), /\.master-selector__open::before/);
  assert.match(read("components/fields/FieldRenderer.vue"), /lookupButtonLabel: "…"/);
  for (const file of ["components/EntryTable.vue", "shared/ui-constitution/DualTrackMaterialPicker.vue"]) {
    assert.match(read(file), /class="selector-trigger"[^>]+>…<\/button>/);
  }
});

test("scrolled tabs keep reachable close targets and canvas cells inherit sticky column rules", () => {
  const shell = read("app/App.vue");
  assert.match(shell, /const box = button\.getBoundingClientRect\(\)/);
  assert.match(shell, /box\.left < left \+ 26 \|\| box\.right > right/);
  assert.doesNotMatch(read("styles/shell.css"), /clipped-start/);
  const table = read("components/table/TableCore.vue");
  assert.match(table, /class="canvas-rows"[^]*?:class="bodyCellClass\(column\)"\s+:style="cellStyle\(column\)"/);
  assert.match(read("styles/workspace.css"), /\.standard-doc \.command-panel \{ left: 0; right: auto/);
});

test("inventory and return headings reserve room for fill and filter controls in saved layouts", () => {
  const { buildDefaultEntryColumns } = load("components/entry-table/useEntryTableColumns.ts");
  for (const testPrefix of ["stock-count", "material-return", "material-issue"]) {
    const qty = buildDefaultEntryColumns({testPrefix}).find(c => c.key === "qty");
    assert.ok(qty.headerMinWidth >= 116 && qty.width >= qty.headerMinWidth);
  }
  assert.match(read("components/table/useTableLayout.ts"), /Math.max\(c.headerMinWidth/);
  assert.match(read("modules/reports/salesReports.ts"), /title: "单位", width: 110, headerMinWidth: 104/);
  assert.match(read("styles/workspace.css"), /\.entry-number-cell \.entry-cell-value \{ justify-content:flex-end/);
});

test("signed deviations preserve decimal precision and do not duplicate signs", () => {
  const { signedDeviation } = load("modules/quality/tolerance.ts");
  for (const [raw, expected] of [["0.10","+0.10"],["-0.10","-0.10"],["+0.10","+0.10"],["0.000","0.000"],["",""]])
    assert.equal(signedDeviation(raw), expected);
  assert.match(read("modules/quality/MobileInspectionSheet.vue"), /signedDeviation\(item.upper\)/);
  assert.match(read("modules/collaboration/Bell.vue"), /<BillDate v-model="due"/);
});

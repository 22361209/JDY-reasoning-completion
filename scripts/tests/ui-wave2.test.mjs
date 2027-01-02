import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { checkConstitution } from "../ui-constitution-check.mjs";
import { documentLifecycleStatusLabel } from "../../frontend/src/app/documentLifecyclePolicy.ts";

const root = new URL("../../frontend/src/", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8");
const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const { buildSync } = createRequire(require.resolve("vite"))("esbuild");
function load(file, loader = {}) {
  const { outputFiles } = buildSync({
    entryPoints: [decodeURIComponent(new URL(file, root).pathname)], write: false,
    bundle: true, loader, platform: "node", format: "cjs", external: ["vue"]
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

test("list time uses the account zone and leaves identifiers intact", () => {
  for (const field of ["operatedAt", "updatedAt"]) {
    for (const [zone,hour] of [["+08:00","07"], [".987654Z","15"], ["-0600","21"]]) {
      const row = { [field]: "2026-12-27T07:08:09" + zone };
      assert.equal(cellValue(row, { field }), "2026-12-27 "+hour+":08:09");
      assert.equal(cellValue({code:row[field]}, {field:"code"}), row[field]);
    }
  }
});

test("both list renderers use the lifecycle label without changing execution states", () => {
  for (const [key, label] of [["DRAFT","草稿"],["AUDITED","已审核"],["部分收","部分收"]]) {
    assert.equal(documentLifecycleStatusLabel(key), label);
  }
  for (const file of ["components/DataListPage.vue","modules/purchase/OrderTracking.vue"])
    assert.match(read(file), /<StatusBadge[^>]*documentLifecycleStatusLabel/);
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
    if (file.endsWith("PermissionMatrixPage.vue")) {
      assert.match(read(file), /variant="secondary" class="new-role"[^>]*>\+ 新建用户组/);
      assert.doesNotMatch(read(file), /data-kind="create"/);
      assert.match(read(file), /variant="primary"[^>]*>保存用户组/);
    } else if (file.startsWith("modules/system/")) {
      const page = read(file);
      assert.match(page, /class="row(?: account-search)?">\s*<AppButton size="sm" variant="secondary"[^>]*>\+ 新/);
      assert.match(page, /variant="primary"[^>]*>保存账户/);
      assert.doesNotMatch(page.slice(0,page.indexOf("<main")), /variant="primary"/);
      assert.doesNotMatch(page.slice(page.indexOf("<main")), /data-kind="create"/);
    } else assert.doesNotMatch(read(file), /data-kind="create"/);
    assert.deepEqual(checkConstitution(file, read(file)), []);
  }
  assert.match(read("components/ActionBar.vue"), /"refresh", "export"/);
});

test("entry forms share the date binding and quantity footer", () => {
  const outsourcing = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  for (const form of [outsourcing, read("modules/finance/CashTransferForm.vue"), read("modules/production/material-scrap/MaterialScrapForm.vue")])
    assert.match(form, /<BillDate\s+[^>]*v-model="[^"]+\.billDate"/);
  for (const table of [outsourcing, read("components/MaterialScrapEntryTable.vue")])
    assert.match(table, /#footer[^]*<EntryQuantityTotals/);
  assert.match(read("components/BillDate.vue"), /type="text" :min="minimum" v-model="value"[^>]*v-bind="\$attrs"/);
});

test("mobile balloon hits stay larger than the artwork and qualitative measurements are hidden", () => {
  const canvas = read("modules/quality/DrawingBalloonCanvas.vue");
  assert.match(canvas, /compact \? 8 : 9/);
  assert.match(canvas, /hitTest\(start.x, start.y, props.markers, view\)/);
  assert.match(canvas, /compact \? 9.5 : 10/);
  assert.match(canvas, /paint-order="stroke"/);
  const rings=canvas.match(/<circle v-if="selected === m.id"[^>]*stroke-dasharray="4 2"[^>]*>/g)
  assert.equal(rings.length,2)
  assert.match(rings[0],/stroke="#fff" stroke-width="3"/)
  assert.match(rings[1],/stroke="#982700" stroke-width="1.5"/)
  assert.ok(canvas.match(/<circle[^>]+>/g).every(circle=>circle.includes('fill="none"')));
  assert.match(read("modules/quality/QualityWorkbench.vue"), /item.kind === 'QUANTITATIVE' && 'nominal' in item/);
});

test("toast overlays the page, only its dismiss button captures taps", () => {
  const css = read("styles/workspace.css");
  assert.match(css, /\.doc-toast \{[^}]*position:fixed;[^}]*pointer-events: none/);
  assert.match(css, /\.doc-toast button\.modal-close\.modal-close-inline:enabled \{[^}]*pointer-events: auto/);
  assert.match(read("components/report/ReportQueryPage.vue"), /class="report-source-readonly" :title="sourceTraceNote\(row\)"/);
});

test("shared document commands keep fullscreen beside pager and stamp with Escape available", () => {
  const page = read("components/StandardDocPage.vue");
  assert.doesNotMatch(page, /entry-heading|<strong>\{\{ title/);
  assert.match(page, /<template #actions>\s*<div class="document-identity">[\s\S]*?<StatusStamp v-if="!full && statusLabel"[^>]*\/>\s*<span v-if="dirty" class="dirty-tip">未保存<\/span>\s*<\/div>\s*<slot name="actions" :audited="isReadOnlyDocument\(statusLabel\)" \/>\s*<AppButton[^>]*data-testid="entry-fullscreen"[\s\S]+?<RecordPager v-if="!full"/);
  assert.match(page, /@keydown.esc="escape"/);
  assert.match(page, /function escape\([\s\S]*?event.defaultPrevented[\s\S]*?toggleFull\(\)/);
  const styles = read("styles/workspace.css");
  assert.match(styles, /\.standard-doc \.document-command-actions > \.action-bar \{ flex-wrap:nowrap/);
  assert.doesNotMatch(styles, /\.entry-full [^{]*\.document-head/);
  assert.match(read("modules/production/production-task/ProductionTaskForm.vue"), /production-task-head-fields"[^>]*>\s*<FieldCollapse v-model="fieldsCollapsed"[\s\S]*?<div [^>]*class="task-stats"/);
  assert.match(read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue"), /class="requisition-tools">[\s\S]+?data-testid="paste-start"[\s\S]+?<PurchasePlanningEntryTable/);
});

test("settings share the compact header and lookup buttons have the same borderless hit area", () => {
  const header = read("components/DocumentCommandHeader.vue");
  assert.match(header, /compactTitle: true/);
  assert.match(header, /<slot name="actions" \/>\s*<StatusStamp v-if="statusLabel" :status="statusLabel" variant="dot"/);
  assert.match(read("modules/inventory/opening-stock/OpeningStockPage.vue"), /opening-commands"[\s\S]+?opening-stock-activation[\s\S]+?<ActionBar document-mode[\s\S]*?<\/header>/);
  const printShell = read("modules/print/PrintSettingsView.vue");
  assert.match(printShell, /<DocumentCommandHeader v-if="designing"[^>]*>[\s\S]*?<slot name="actions"/);
  assert.match(printShell, /<PrintTemplateList v-show="!designing"/);
  const printList = read("modules/print/PrintTemplateList.vue");
  assert.match(printList, /<StandardListPage [^>]*title="打印模板"/);
  assert.match(read("components/StandardListPage.vue"), /<h2 class="semantic-title">{{ title }}<\/h2>/);
  assert.match(printList, /<TableCore [^>]*layout-key="settings:print-templates"/);
  assert.doesNotMatch(printList, /<table\b/);
  const css = read("styles/workspace.css");
  assert.match(css, /button:is\(\.master-selector__open, \.selector-trigger\) \{[^}]*min-width:26px;[^}]*min-height:26px;[^}]*border:0;[^}]*background:transparent;/);
  assert.doesNotMatch(read("styles/base.css"), /\.master-selector__open::before/);
  assert.match(read("components/fields/FieldRenderer.vue"), /lookupButtonLabel: "…"/);
  for (const file of ["components/PartnerMaterialInput.vue", "shared/ui-constitution/DualTrackMaterialPicker.vue"]) {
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

const { useCollaborationRail, clampWidth, railPreferences } = load("modules/collaboration/useCollaborationRail.ts");

function railFixture(t, viewport = 1280, coarse = false) {
  const values = new Map();
  const pointer = Object.assign(new EventTarget(), { matches: coarse });
  const browser = Object.assign(new EventTarget(), {
    innerWidth: viewport,
    matchMedia(query) { assert.equal(query, "(pointer: coarse)"); return pointer; }
  });
  const vue = require("vue");
  const scope = vue.effectScope();
  const drawer = vue.ref(false);
  t.after(() => scope.stop());
  for (const [key, value] of Object.entries({
    window: browser,
    localStorage: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) }
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  let instance;
  const mount = () => scope.run(() => {
    instance?.stop();
    instance = vue.effectScope();
    return instance.run(() => useCollaborationRail("buyer", "parts", drawer));
  });
  const screen = width => { browser.innerWidth = width; browser.dispatchEvent(new Event("resize")); };
  return { mount, screen, values, drawer, scope, pointer };
}

test("shell exposes one account picker, identifies the current account only for multiple sets", () => {
  const shell = read("app/App.vue");
  assert.doesNotMatch(shell, /tenant-switcher|tenantMenu|tenant-switch-list/);
  assert.match(shell, /accountBadge = computed\(\(\) => accountSets.value.length > 1/);
  assert.match(shell, /class="user-avatar" :title="accountBadge/);
  assert.match(shell, /<small v-if="accountBadge" class="user-account"/);
  assert.match(shell, /<select v-if="accountBadge" v-model="selectedAccountSetCode"/);
  assert.match(shell, /v-if="isAdminUser"[^>]+@click="openAccountSetSettings"/);
  assert.match(shell, /requestAccountSetSwitch\(selectedAccountSetCode.value\)/);
});

const { sectionPage, taskSections } = load("modules/collaboration/taskSections.ts");

test("server sections request one ordered page each and keep the real total", async () => {
  assert.deepEqual(Object.values(taskSections), ["别人发起给我的任务","我发起的任务","我关注的消息"]);
  for(const [key,section] of Object.entries({inbox:"assigned",sent:"sent",notices:"notices"})){
    const rows=[{intent:"ACK"},{intent:"READY"}];
    const result=await sectionPage(key,2,"DONE",async q=>{
      assert.deepEqual(Object.fromEntries(q),{section,page:"2",size:"30",status:"DONE"});
      return {rows,total:62};
    });
    assert.equal(result.rows,rows);
    assert.equal(result.total,62);
    assert.equal(result.more,true);
  }
});

test("a full final page does not imply another page", async () => {
  const last=await sectionPage("notices",1,"",async q=>{
    assert.equal(q.has("status"),false);
    return {rows:Array(30).fill({intent:"ACK"}),total:30};
  });
  assert.equal(last.more,false);
});

test("rail starts at 240, tracks the captured pointer and persists the clamped result", t => {
  const { mount, drawer } = railFixture(t);
  const rail = mount();
  assert.equal(drawer.value, true);
  assert.equal(rail.width.value, 240);
  let captured;
  rail.start({button:0, pointerId:7, clientX:980, currentTarget:{setPointerCapture: id => captured = id}});
  assert.equal(captured, 7);
  rail.move({pointerId:1, clientX:910});
  assert.equal(rail.width.value, 240);
  rail.move({pointerId:7, clientX:800});
  rail.finish({pointerId:7});
  assert.deepEqual(railPreferences("buyer", "parts").read(), {width:420,open:true});
  assert.deepEqual([0, 261.2, 600, NaN].map(clampWidth), [200, 261, 460, 240]);
});

test("desktop defaults dock without a bell even with a legacy collapsed preference", t => {
  const { mount, screen, values, drawer } = railFixture(t);
  values.set('bld:collaboration-rail:["buyer","parts"]', JSON.stringify({open:false,width:410}));
  for (const width of [1200, 1279, 1280, 1366, 1440, 1920]) {
    screen(width);
    const rail = mount();
    assert.equal(rail.desktop.value, true);
    assert.equal(drawer.value, true);
    assert.equal(rail.showBell.value, false);
    assert.equal(rail.overlay.value, false);
    assert.equal(rail.occupiedWidth.value, width < 1280 ? 224 : 240);
  }
  assert.equal(values.size, 1);
});

test("touch tablet and phone open modal and neither writes a desktop preference", t => {
  const { mount, screen, values, drawer } = railFixture(t, 1440, true);
  const rail = mount();
  for (const width of [1199, 1099, 1024, 768, 767, 390, 360]) {
    screen(width);
    assert.equal(drawer.value, false);
    assert.equal(rail.occupiedWidth.value, 0);
    assert.equal(rail.showBell.value, true);
    rail.toggle();
    assert.equal(rail.overlay.value, true);
    assert.equal(rail.showBell.value, true);
    assert.equal(rail.occupiedWidth.value, 0);
    rail.resize(450);
    rail.toggle();
  }
  screen(1100);
  assert.equal(rail.occupiedWidth.value, 0);
  screen(1440);
  assert.equal(rail.occupiedWidth.value, 240);
  assert.equal(values.size, 0);
});

test("manual desktop actions survive remounts and keep auto width until explicitly resized", t => {
  const { mount, screen, values } = railFixture(t, 1280);
  const rail = mount();
  rail.toggle();
  assert.equal(rail.occupiedWidth.value, 36);
  assert.equal(rail.showBell.value, false);
  screen(1920);
  const again = mount();
  assert.equal(again.occupiedWidth.value, 36);
  again.toggle();
  assert.equal(again.occupiedWidth.value, 240);
  assert.equal(railPreferences("buyer","parts").read().open, true);
  again.resize(185);
  assert.equal(again.occupiedWidth.value, 200);
  again.resize(590);
  assert.equal(again.occupiedWidth.value, 460);
  screen(360);
  again.toggle();
  screen(1280);
  assert.equal(again.occupiedWidth.value, 460);
  again.resize();
  assert.equal(again.occupiedWidth.value, 240);
  assert.equal(values.size, 1);
});

test("tablet breakpoints cancel an in-flight drag without persisting an automatic close", t => {
  const { mount, screen, values, scope } = railFixture(t, 1440);
  const rail = mount();
  rail.start({button:0,pointerId:9,clientX:780,currentTarget:{setPointerCapture(){}}});
  rail.move({pointerId:9,clientX:650});
  screen(1024);
  rail.finish({pointerId:9});
  assert.equal(rail.occupiedWidth.value, 0);
  assert.equal(values.size, 0);
  scope.stop();
  screen(1440);
  assert.equal(rail.desktop.value, false);
});

test("tablet and phone drawer uses modal controls and pending list reads cancel on close", () => {
  const bell = read("modules/collaboration/Bell.vue");
  assert.match(bell, /!overlay \? 'co-rail' : 'co-layer co-overlay'/);
  assert.match(bell, /overlay.value && drawer.value\?"drawer"/);
  assert.match(bell, /v-backdrop="overlay && !compose \? close : undefined"/);
  assert.match(bell, /cleanup\(\(\)=>controller.abort\(\)\)/);
  assert.match(bell, /readWithin\(signal=>c.read<TaskPage<Task>>\(path,signal\),controller.signal\)/);
  assert.match(bell, /sectionPage<Task>\(key,list.page,status.value,read\)/);
  assert.match(read("app/App.vue"), /collab.drawer.value && railWidth.value === 0/);
});

test("mobile overlay never overwrites desktop visibility and unmount removes resize listener", t => {
  const { mount, screen, drawer, scope } = railFixture(t, 360);
  const rail = mount();
  assert.equal(drawer.value, false);
  rail.toggle();
  assert.equal(drawer.value, true);
  screen(1280);
  assert.equal(drawer.value, true);
  rail.toggle();
  screen(767);
  rail.toggle();
  screen(1920);
  assert.equal(drawer.value, false);
  assert.equal(railPreferences("buyer", "parts").read().open, false);
  scope.stop();
  screen(1024);
  assert.equal(rail.desktop.value, true);
});

test("rail preferences isolate user and account and tolerate corrupt or blocked storage", t => {
  const { values } = railFixture(t);
  const prefs = railPreferences("a:b", "c");
  prefs.write(410, false);
  assert.deepEqual(prefs.read(), {width:410,open:false});
  for (const other of [railPreferences("a", "b:c"), railPreferences("a:b","d"), railPreferences("x","c")])
    assert.deepEqual(other.read(), {width:undefined,open:true});
  values.set([...values.keys()][0], "{");
  assert.deepEqual(prefs.read(), {width:undefined,open:true});
  Object.defineProperty(globalThis, "localStorage", {configurable:true, get(){ throw Error("blocked"); }});
  assert.doesNotThrow(() => prefs.write(300,true));
  assert.deepEqual(prefs.read(), {width:undefined,open:true});
});

test("bell, strip and keyboard control the same surface while desktop jumps keep it visible", () => {
  const bell = read("modules/collaboration/Bell.vue");
  assert.match(bell, /to="#shell-topbar-collab-slot"/);
  assert.equal(bell.match(/@click="toggle"/g).length, 3);
  assert.match(bell, /@dblclick="resize\(\)"/);
  assert.match(bell, /@keydown.left.prevent="resize\(width\+10\)".*right.prevent="resize\(width-10\)"/);
  assert.match(bell, /if\(!desktop.value\) drawer.value=false;\s*emit\("jump",task,line\)/);
  assert.match(bell, /v-if="compose \|\| candidates.length" class="co-layer"/);
  assert.match(bell, /role="separator".*tabindex="0"/);
  assert.match(bell, /selected.value=\[original.issuerUserId\]/);
});

test("collapsed touch menu names the active account and desktop shows just one badge", () => {
  const app = read("app/App.vue"), rail = read("modules/collaboration/Bell.vue");
  assert.match(app, /v-if="navCollapsed && accountBadge" class="user-account user-account-short"[^>]*>{{ shortAccount }}/);
  assert.match(app, /ambiguous \? session.accountSetCode.value : prefix/);
  assert.match(read("styles/shell.css"), /\.user-chip \.user-account-short \{[^}]*white-space:normal/);
  assert.match(rail, /<button v-if="showBell"[^>]+data-testid="collab-bell"/);
  assert.match(rail, /v-if="count" class="co-count"/);
  assert.match(rail, /footer button.on\{width:fit-content;align-self:flex-start/);
});

test("lookup trigger has no hover box, dropdown aligns left and modal escapes shell geometry", () => {
  const css = read("styles/workspace.css");
  const hover = css.match(/button:is\(\.master-selector__open, \.selector-trigger\):is\(:hover, :focus, :active\) \{([^}]*)/)[1];
  for (const rule of ["background:transparent","border:none","box-shadow:none","color:#2563eb"])
    assert.ok(hover.includes(rule+" !important"));
  assert.match(css, /\.master-lookup-control > \.master-lookup-menu \{ left:0; right:auto/);
  assert.match(read("components/SourceSelectorDialog.vue"), /<Teleport v-else-if="open" to="body">/);
  assert.match(css, /\.modal-mask.source-mask \{[^}]*position:fixed; inset:0;[^}]*justify-content:center; align-items:center/);
  assert.match(read("shared/ui-constitution/constitution.css"), /\.uc-modal \{[^}]*position: fixed; inset: 0;[^}]*margin: auto/);
});

test("calendar normalizes local dates, rejects rollover and emits six Monday-first weeks", () => {
  const { normalizeDateInput, monthDays, parseDateInput } = load("components/billCalendar.ts");
  assert.equal(normalizeDateInput("2024/2/9"), "2024-02-09");
  for (const text of ["2026-02-29","2026-04-31","2026-13-01","0000-01-01","2026-02", ""])
    assert.equal(normalizeDateInput(text), "");
  const days = monthDays(parseDateInput("2024-02-29"));
  assert.equal(days.length, 42);
  assert.equal(days[0].value, "2024-01-29");
  assert.equal(days.filter(d => d.inMonth).at(-1).value, "2024-02-29");
  assert.equal(monthDays(parseDateInput("2026-12-31")).at(-1).value, "2027-01-10");
});

test("date popup opens on click, stays in viewport and selection uses the editable input path", () => {
  const { calendarPosition } = load("components/billCalendar.ts");
  const panel = {width:272,height:305};
  assert.deepEqual(calendarPosition({left:900,top:700,bottom:732},panel,1024,768),{left:744,top:391});
  assert.deepEqual(calendarPosition({left:12,top:12,bottom:44},panel,1024,768),{left:12,top:48});
  const date = read("components/BillDate.vue");
  assert.match(date, /<input[^>]*@click="show"/);
  assert.match(date, /@click="pick\(day.value\)"/);
  assert.match(date, /function pick\(text: string\) \{\s*close\(\);\s*change\(text\)/);
  assert.match(date, /el.value = text;\s*el.dispatchEvent\(new Event\("input"/);
  assert.match(date, /pushOverlay\(close, popup\)/);
  assert.match(date, /removeEventListener\("pointerdown", outside, true\)/);
  assert.match(read("modules/entry/EntryTools.vue"), /\.bill-date input:invalid[^]*?event.stopPropagation\(\)/);
});

test("trade documents keep save first and one output menu before fullscreen, ordinary output is preserved", () => {
  const { buildDocumentActions } = load("components/actions/documentActionRules.ts");
  const { normalizeActions } = load("components/actions/actionRegistry.ts");
  const doc = read("components/StandardDocument.vue");
  assert.match(doc,/<ActionBar [^]*?<\/ActionBar>\s*<TradeOutputMenu v-if="tradeForm"[^>]*:allowed="canOutput"/);
  assert.equal(doc.match(/<TradeOutputMenu\b/g).length,1);
  assert.match(read("components/StandardDocPage.vue"),/<slot name="actions"[^]*?variant="link"[^>]*class="detail-toggle"[^]*?<RecordPager/);
  assert.match(read("components/DocumentForm.vue"),/<StandardDocument [^>]*:trade-form="form.tradeType \?/);
  const actions = tradeForm => normalizeActions(buildDocumentActions({
    tradeForm,canSave:true,canOutput:true,showSourceSelect:true
  }),true);
  for (const name of ["SalesQuote","SalesOrder","SalesOut","SalesReturn","PurchaseOrder","PurchaseIn","PurchaseReturn","PurchaseRequisition","DeliveryNotice"]) {
    const folder = name.replace(/[A-Z]/g,letter=>"-"+letter.toLowerCase()).slice(1);
    const form = read("modules/"+(name.startsWith("Purchase")?"purchase":"sales")+"/"+folder+"/"+name+"Form.vue");
    assert.match(form,name==="PurchaseRequisition"?/<StandardDocument [^>]*:trade-form="tradeForm"/ : /<DocumentForm\s[^]*?:form="document.form"/);
    const visible = actions({tradeType:name[0].toLowerCase()+name.slice(1)});
    assert.deepEqual(visible.slice(0,3).map(a=>a.label),["保存","保存并新增","选源单"]);
    assert.ok(visible[0].enabled && visible[0].variant==="primary");
    assert.ok(!visible.some(a=>["print","export"].includes(a.key)));
  }
  assert.deepEqual(actions(undefined).slice(-2).map(a=>a.label),["打印","引出"]);
});

test("editable blank drafts keep primary save while locks and denied writes block it", () => {
  const { buildDocumentActions } = load("components/actions/documentActionRules.ts");
  const create = state => buildDocumentActions(state).find(a => a.key==="create");
  for (const statusLabel of ["已审核","已关闭","已冻结","已作废","已红冲"]) {
    assert.equal(create({statusLabel}).label,"新增");
    assert.equal(create({statusLabel,canCreate:false}).enabled,false);
  }
  assert.equal(create({statusLabel:"未审核"}).label,"保存并新增");
  const save = state => buildDocumentActions(state).find(a => a.key==="save");
  assert.equal(save({canSave:true}).enabled, true);
  assert.equal(save({canSave:true}).variant, "primary");
  assert.equal(save({canSave:true,locked:true}).enabled, false);
  assert.equal(save({canSave:false}).enabled, false);
  const plan = read("modules/production/production-plan/ProductionPlanForm.vue");
  assert.doesNotMatch(plan.match(/const canSave = computed[^;]+/)[0], /requestedLines|hasValidLine/);
  assert.match(plan, /async function save\(\)[^]*?!requestedLines.value.length[^]*?validationAttempt.value\+\+[^]*?请选择生产计划母件[^]*?await createProductionPlan/);
  assert.match(read("modules/production/material-scrap/useMaterialScrapDocument.ts"), /const canSave = computed\(\(\) => !saving.value && editable.value && canCreate.value\);/);
  assert.match(read("modules/outsourcing/OutsourcingDocumentForm.vue"), /:can-save="canSave"/);
  assert.match(read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue"), /const invalid = quantityError.value \|\| \(!entryLines.value.length/);
});

test("same validation message can reopen without inserting a document banner", () => {
  const doc = read("components/StandardDocument.vue"), toast = read("components/FeedbackToast.vue");
  assert.match(doc, /<FeedbackToast :message="message" :attempt="validationAttempt" :persistent="persistent"/);
  assert.doesNotMatch(doc, /document-message/);
  assert.match(toast, /props.message, props.attempt, props.persistent/);
  assert.match(toast,/cleanup\(remove\)/);
  const host=read("components/ui/AppFeedbackHost.vue");
  assert.match(host,/if \(!item.persistent\) timers.set[^]*setTimeout/);
  assert.match(host,/<ModalClose inline aria-label="关闭提示" @close="remove\(item\)"/);
  for (const page of ["components/DataListPage.vue","components/report/ReportQueryPage.vue","modules/quality/QualityWorkbench.vue"])
    assert.match(read(page), /<FeedbackToast/);
});

test("报表、采购跟踪和 BOM 查询共用单行列表壳，空态保留表格", () => {
  for (const file of ["components/report/ReportQueryPage.vue", "modules/purchase/OrderTracking.vue", "modules/production/bom/BomQueryPage.vue"]) {
    const page = read(file);
    assert.match(page, /<StandardListPage[^>]*class="query-page/);
    assert.match(page, /<TableCore [^>]*fill-last/);
    assert.match(page, /#overlay>[\s\S]*class="query-empty"/);
    assert.doesNotMatch(page, /<h2|<table\b|尚未应用筛选|type="date"|<TableCore v-else/);
    assert.deepEqual(checkConstitution(file, page), []);
  }
  const bom = read("modules/production/bom/BomQueryPage.vue");
  assert.match(bom, /@keydown.f7[\s\S]*<MasterSelectorDialog/);
  assert.match(bom, /:row-visible="[^"]*hidden.has/);
  assert.match(read("components/StandardListPage.vue"), /class="list-pagination"[\s\S]*pagination.sizes/);
});

test("销售、收发和报废定义使用正式料号，报废业务类型采用同一中文选项", () => {
  const { salesReportDefinitions } = load("modules/reports/salesReports.ts");
  const { inventoryMovementReport } = load("modules/reports/inventoryMovementReport.ts");
  const { materialScrapReport } = load("modules/reports/materialScrapReport.ts");
  const definitions = [...salesReportDefinitions, inventoryMovementReport, materialScrapReport];
  assert.equal(definitions.length, 5);
  for (const { columns } of definitions) {
    const labels = Object.fromEntries(columns.map(c => [c.key,c.title]));
    assert.equal(labels.productCode, "物料编码");
    assert.equal(labels.productName, "物料名称");
    for (const key of ["customerMaterialCode","partnerMaterialCode"]) if (key in labels) assert.equal(labels[key],"客户料号");
  }
  const option = materialScrapReport.filters.find(f=>f.parameter==="businessType").options[0];
  assert.deepEqual(option, {value:"PRODUCTION_SCRAP", label:"生产材料报废"});
  const page = read("components/report/ReportQueryPage.vue");
  const format = page.slice(page.indexOf("function formatCell"),page.indexOf("function displayText"));
  assert.match(format, /filterSummaryValue/);
  assert.doesNotMatch(format, /serverColumnFilters/);
});

test("委外台账、流水和检验记录沿用共享网格及空白行，检验记录保留 31 条探页", () => {
  const pool=read("modules/outsourcing/VendorPool.vue"), quality=read("modules/quality/QualityWorkbench.vue")
  for(const page of [pool,quality]){
    assert.doesNotMatch(page, /<table\b|type="date"|我方|对方|商品编码|qw-row/)
    assert.match(page, /<StandardListPage/)
    assert.match(page, /<TableCore [^>]*fill-last/)
    assert.match(page, /#overlay>[^]*?class="query-empty"/)
    assert.match(page, /物料编码[^]*?物料名称/)
  }
  assert.equal(pool.match(/<TableCore /g).length,2)
  assert.equal(pool.match(/<BillDate /g).length,3)
  assert.match(pool,/modalLayer\(element,dismiss\)/)
  assert.match(quality,/rows\.slice\(0,30\)/)
  assert.match(quality,/rows\.length<=30/)
})

test("现场检验保持手套触控、小数输入和图纸双指缩放，桌面滚轮围绕指针缩放", () => {
  for(const file of ["workbench.css","quality.css"]){
    const css=read("modules/quality/"+file)
    assert.match(css,/var\(--erp-font-family\)/)
    assert.doesNotMatch(css,/system-ui/)
  }
  const sheet=read("modules/quality/MobileInspectionSheet.vue"),css=read("modules/quality/quality.css")
  assert.match(sheet,/inputmode="decimal"/)
  assert.match(sheet,/capture="environment"/)
  assert.match(css,/min-height: 44px/)
  assert.match(css,/input:not\(\[type=checkbox\]\)[^}]*font-size: 18px/)
  const canvas=read("modules/quality/DrawingBalloonCanvas.vue")
  assert.match(canvas,/@wheel\.prevent="wheel"/)
  assert.match(canvas,/transform\(Math\.exp\(.*local\(e\)\)/)
  assert.match(canvas,/transform\(after.span\/before.span, before.midpoint, after.midpoint\)/)
})

test("基础资料价格、核价与适配共用表格并保留列布局", () => {
  for(const [name,count] of Object.entries({
    "partner-price/PartnerPriceGrid":1,"partner-price/PartnerPriceCompareTab":1,
    "partner-price/PartnerPriceAdjustmentDialog":1,"costing/CostCenter":3,
    "costing/CostCardEditor":1,"fitment/FitmentEditor":1,"fitment/ProductFitmentPage":1,"fitment/VehicleDictionary":1
  })) {
    const path = "modules/master-data/"+name+".vue", source=read(path);
    assert.deepEqual(checkConstitution(path,source),[]);
    const tags=source.match(/<TableCore\b(?:[^>"]|"[^"]*")*>/g);
    assert.equal(tags.length,count,name);
    for (const tag of tags) assert.match(tag,/fill-(?:last|column)/);
  }
  const grid=read("modules/master-data/partner-price/PartnerPriceGrid.vue");
  assert.match(grid,/owner.value\+"料号".*owner.value\+"品名"/);
  assert.match(grid,/v-for="\(p,i\) in row.prices"/);
  assert.match(grid,/grid.value\?\.rowVisible\(r,i\)/);
  assert.match(grid,/String\(p.unit_price\)/);
});

test("无总数的价格和适配接口只报本页数量，撞码按组翻页", () => {
  const page = read("components/StandardListPage.vue");
  assert.match(page,/pagination.total != null[^]*?本页 {{ pagination.count }}/);
  for(const name of ["partner-price/PartnerPricePage","partner-price/PartnerPriceCompareTab","fitment/ProductFitmentPage","fitment/VehicleDictionary"])
    assert.match(read("modules/master-data/"+name+".vue"),/<StandardListPage[^]*?:pagination=/);
  assert.match(read("modules/master-data/fitment/ProductFitmentPage.vue"),/grouped.value \? Number\(rows.value.at\(-1\)\?\.bucket/);
});

test("资料弹窗仅在当前页签注册并在保存时阻止关闭", () => {
  for(const file of ["MasterDialog","costing/CostDialog"]) {
    const dialog=read("modules/master-data/"+file+".vue");
    assert.match(dialog,/:active="(?:active|visible)"/);
    assert.match(dialog,/:busy="busy"/);
    assert.match(read("components/ui/AppDialog.vue"),/props.busy[^]*!props.active[^]*showLayer\(el, dismiss.close\)/);
  }
  for(const name of ["PartnerPricePage","PartnerPriceAdjustmentDialog"]) {
    const source=read("modules/master-data/partner-price/"+name+".vue");
    assert.match(source,/<MasterDialog [^>]*:busy="saving" :dirty="(?:isDirty|dirty)" @close="(?:clearDrawer|finishClose)"/);
    assert.match(source,/:disabled="saving" @click="close">关闭/);
  }
  const page=read("modules/master-data/partner-price/PartnerPricePage.vue");
  assert.match(page,/function clearDrawer\(\) \{[^]*?\[partnerRead, productRead, auditRead\]\) channel.cancel\(\)/);
  assert.match(page,/:disabled="saving \|\| choosing \|\| !manage" :title="writeReason">保存/);
  const adjustment=read("modules/master-data/partner-price/PartnerPriceAdjustmentDialog.vue");
  assert.match(adjustment,/previewRead.cancel\(\);\s*emit\("close"\)/);
  assert.match(adjustment,/return previewRead.run\([^]*?signal\)<Preview>\("adjustments\/preview"[^]*?saving.value = true;[^]*?"adjustments\/confirm"/);
  const market=read("modules/master-data/costing/CostCenter.vue");
  assert.match(market,/title="调价审计" @close="closeAudit">/);
  assert.match(market,/function closeAudit\(\)\{\s*auditRead.cancel\(\)\s*audit.value=undefined/);
  assert.match(market,/auditRead.run\(signal=>auditApi<Audit\[\]>\("audit\?page="\+n,undefined,"GET",signal\)/);
});

test("关闭、重开和卸载时取消查询，迟到的成功、失败和 finally 都不能影响新请求", async () => {
  const { useReadChannel } = load("modules/master-data/useReadChannel.ts");
  const scope = require("vue").effectScope();
  const channel = scope.run(useReadChannel);
  const results = [];
  function start() {
    const pending = Promise.withResolvers();
    const done = channel.run(signal => {
      pending.signal = signal;
      return pending.promise;
    }, value => results.push(value), error => results.push(error));
    return { ...pending, done };
  }
  const first = start();
  channel.cancel();
  assert.ok(first.signal.aborted);
  assert.equal(channel.loading.value, false);
  const second = start();
  const current = start();
  assert.ok(second.signal.aborted);
  first.resolve("已关闭");
  second.reject(new Error("旧查询失败"));
  await Promise.all([first.done, second.done]);
  assert.deepEqual(results, []);
  assert.equal(channel.loading.value, true);
  current.resolve("最新");
  await current.done;
  assert.equal(channel.loading.value, false);
  const last = start();
  scope.stop();
  assert.ok(last.signal.aborted);
  last.resolve("已卸载");
  await last.done;
  assert.deepEqual(results, ["最新"]);
});

test("核价工序按需显示操作，未修改时保存仅触发可重复浮层，档案备注单独成组", () => {
  const card=read("modules/master-data/costing/CostCardEditor.vue");
  assert.match(card,/defineAction\('save', .*enabled: ready && !busy/);
  assert.match(card,/if\(!dirty.value\)\{unchangedAttempt.value\+\+;return\}[^]*?await api\("cards\//);
  assert.match(card,/<FeedbackToast [^>]*:attempt="unchangedAttempt"/);
  const css=read("modules/master-data/costing/cost.css");
  assert.doesNotMatch(css,/outline:[^;]*dashed/);
  assert.match(css,/\.op \.entry-row-no__quick-actions \{ opacity:0; pointer-events:none/);
  assert.match(css,/\.op:focus-within/);
  assert.match(css,/@media \(hover:hover\) and \(pointer:fine\)[^]*?\.op:hover/);
  const form=read("modules/master-data/MasterDataRecordPage.vue");
  assert.match(form,/group.fields\[0\].name === "remark"[^]*?title: remarkOnly \? "备注" : group.title/);
  assert.match(form,/textarea\) \{ resize:both/);
});

test("新物料优先采用本账套的件，保留字典缺失、用户改动、关闭重开及跨账套时的原值", async () => {
  const app=read("app/App.vue");
  assert.match(app,/options.mode === "create" && definition.type === "product"[^]*?preferPieceUnit\(masterRecords\[tabId\]\)/);
  const source=app.slice(app.indexOf("async function preferPieceUnit"),app.indexOf("function masterRecordTabId"))
    .replace("record: MasterRecordState","record");
  for(const scenario of ["approved","custom","missing","changed","reopened","switch","saving"]) {
    const record={id:"new",form:{unit:""},originalForm:{unit:""}};
    const records={new:record}, touched=new WeakSet();
    const session={accountSetId:{value:"a"},masterDataSessionKey:{value:"alice"}};
    let calls=0;
    const units=Array.from({length:120},(_,i)=>({code:i?"U"+i:"卷"}));
    if(scenario!=="custom") units.push({code:"件"});
    if(scenario==="missing") units.length=0;
    const lookup=async (list,query)=>{
      if (++calls===1) assert.deepEqual(query.columnFilters,{code:{operator:"等于",value:"件"}});
      else assert.equal(query.columnFilters,undefined);
      assert.equal(list,"unit-master-list");
      assert.equal(query.keyword,"");
      if(scenario==="changed") touched.add(record);
      if(scenario==="reopened") records.new={...record};
      if(scenario==="switch") session.accountSetId.value="b";
      if(scenario==="saving") record.saving=true;
      const candidates=query.columnFilters ? units.filter(row=>row.code===query.columnFilters.code.value) : units;
      return {ok:true,data:{rows:candidates.slice(0,query.pageSize)}};
    };
    const prefer=Function("session","masterRecords","touchedUnits","fetchMasterCandidates",source+";return preferPieceUnit")(session,records,touched,lookup);
    await prefer(record);
    assert.equal(calls,["custom","missing"].includes(scenario)?2:1);
    assert.equal(record.form.unit,scenario==="approved"?"件":scenario==="custom"?"卷":"");
    assert.equal(record.form.unit,record.originalForm.unit);
  }
});

test("员工列表保留账套时间并填满宽屏，物料附件显示 MB 且保留字节上限", () => {
  assert.match(read("components/DataListPage.vue"),/:fill-last="\['employee-master-list','product-master-list'\]\.includes\(listKey\)"/);
  assert.equal(cellValue({updatedAt:"2026-12-27T09:36:00.123456+08:00[Asia/Shanghai]"},{field:"updatedAt"}),"2026-12-27 09:36:00");
  const record=read("modules/master-data/MasterDataRecordPage.vue");
  assert.match(record,/10 MB.*11 MB/);
  assert.doesNotMatch(record,/存在未保存修改|master-record-bottom|MiB/);
  const attachments=read("modules/master-data/product/attachments.ts");
  assert.match(attachments,/10 \* 1024 \* 1024/);
  assert.match(attachments,/11 \* 1024 \* 1024/);
});

test("settings use shared overlays and never classify an unknown environment, policy or channel as valid", () => {
  const {purposeLabel}=load("components/list/displayLabels.ts");
  const {securityPolicyLabel}=load("modules/system/security/useSecuritySettingsPage.ts");
  const {notificationProviderLabel}=load("modules/system/notification/useNotificationProviderSettingsPage.ts");
  assert.equal(purposeLabel("PROD"),"正式账套");
  assert.equal(purposeLabel("TEST"),"测试账套");
  for(const fn of [purposeLabel,securityPolicyLabel,notificationProviderLabel]) assert.match(fn("FUTURE"),/待核对/);
  for(const value of ["LOCAL","SIMULATED_HTTP","SIMULATED_SMTP"]) assert.doesNotMatch(notificationProviderLabel(value),/[A-Z]/);
  for(const path of ["system/account-set/AccountSetSettingsPage","purchase/LegacyPurchaseCleanup","system/user/UserManagementPage",
    "system/permission/PermissionMatrixPage","system/numbering/NumberingRuleSettingsPage","master-data/import/MasterDataImportPage"]) {
    const page=read("modules/"+path+".vue");
    assert.match(page,/<SettingsDialog/);
    assert.doesNotMatch(page,/<table\b|<dialog\b|class="modal-mask/);
  }
  const accounts=read("modules/system/account-set/AccountSetSettingsPage.vue");
  assert.match(accounts,/action.code!==confirmCode.value/);
  assert.match(accounts,/expectedAccountSetId: row.id, confirmCode/);
  assert.match(accounts,/canRestore.value && current.value\?\.id===id/);
  assert.match(read("modules/purchase/LegacyPurchaseCleanup.vue"),/:busy="writing" @close="dispose"/);
});

test("production and purchasing lists keep document names without comparison columns", () => {
  const {useDataListDefinition}=load("components/list/useDataListDefinition.ts", { ".vue": "text" });
  for (const [key, ...fields] of [
    ["production-plan-list", "productName", "warehouse", "departmentName"],
    ["production-task-form-list", "productName", "warehouse", "departmentName"],
    ["task-track-report", "productName", "warehouse", "departmentName"],
    ["material-issue-form-list", "warehouse", "workshopName", "heatLotNo"],
    ["material-return-form-list", "warehouseName", "productName", "workshopName"],
    ["material-scrap-form-list", "productName", "workshopName"],
    ["product-in-form-list", "warehouse", "workshopName", "moldNo"],
    ["kit-analysis-list", "materialName", "issueWarehouse"],
    ["purchase-order-tracking", "supplier", "productName", "warehouse"],
    ["purchase-summary-report", "supplier", "productName"]
  ]) {
    for (const mode of key==="kit-analysis-list" ? ["PLAN","TASK"] : ["PLAN"]) {
      const list=useDataListDefinition(()=>key,()=>mode);
      const {columns,searchFields}=list.definition.value;
      const detail=list.detailColumnsForList();
      for (const field of fields) assert.ok(columns.some(c=>c.field===field && c.visible), key+" "+field);
      if (key==="material-scrap-form-list") {
        for (const field of ["sourceWarehouseName","targetWarehouseName"]) assert.ok(detail.some(c=>c.field===field));
      }
      assert.doesNotMatch(JSON.stringify([columns,detail,searchFields]), /现名|current(?:Product|Material|Warehouse|TargetWarehouse|Workshop|Department|Customer|Supplier)/, key);
    }
  }
});

test("effective list columns use dedicated stock, source and audit labels and keep timestamps in account time", () => {
  const {useDataListDefinition}=load("components/list/useDataListDefinition.ts", { ".vue": "text" });
  const {displayTime}=load("components/list/displayLabels.ts");
  const check=(columns,field,cases)=>{
    const column=columns.find(c=>c.field===field);
    for(const [value,expected] of Object.entries(cases)) assert.equal(cellValue({[field]:value},column),expected);
    for(const value of ["FUTURE","constructor"]) assert.match(cellValue({[field]:value},column),/待核对/);
  };
  const scrap=useDataListDefinition(()=>"material-scrap-form-list");
  for(const columns of [scrap.definition.value.columns,scrap.detailColumnsForList()])
    check(columns,"stockInStatus",{NOT_REQUIRED:"无需入库",PENDING:"待报废入库",STOCKED_IN:"已报废入库",REVERSED:"已撤销入库"});
  check(useDataListDefinition(()=>"production-plan-list").definition.value.columns,"sourceType",{SALES:"销售需求",SELF:"自建计划"});
  const log=useDataListDefinition(()=>"operation-log-list").definition.value.columns;
  check(log,"module",{SALES:"销售"});
  check(log,"action",{AUDIT:"审核"});
  check(log,"targetType",{sales_order:"销售订单"});
  assert.equal(displayTime("2026-12-01 09:01"),"2026-12-01 09:01:00");
  assert.equal(displayTime(null),"");
  for(const date of ["2026-12-01T09:01:02.123+08:00","2026-12-01 09:01:02.15+08"])
    assert.equal(displayTime(date),"2026-12-01 09:01:02");
});

test("group suggestions respect the code contract, avoid collisions and preserve manual edits", () => {
  const {suggestGroupCode}=load("modules/system/permission/usePermissionMatrixPage.ts");
  for(const text of ["销售部门","sales team","123","A".repeat(120)]) {
    const code=suggestGroupCode(text,[]);
    assert.match(code,/^[A-Z][A-Z0-9_-]{0,79}$/);
    assert.notEqual(suggestGroupCode(text,[{code}]),code);
  }
  const matrix=read("modules/system/permission/PermissionMatrixPage.vue");
  assert.match(matrix,/if\(!manualCode.value\) code.value=suggestGroupCode/);
  assert.match(matrix,/@input="manualCode=true"/);
  assert.ok(matrix.includes('<code v-if="g.builtIn || g.name !== g.code">{{g.code}}</code>'));
  assert.doesNotMatch(matrix,/v-model(?:\.trim)?="(?:group|g)\.code"/);
});

test("建账确认和组织写入先结束表单，目录查询不延长写锁", async t => {
  const account=read("modules/system/account-set/AccountSetSettingsPage.vue");
  const create=account.split("function create()")[1].split("</script>")[0];
  assert.match(create,/created.value = \{name:[\s\S]*void refresh\(context, result.id\)/);
  assert.doesNotMatch(create,/await refresh/);
  assert.match(account,/context !== version \|\| request !== refreshQuery/);
  for(const fn of ["fetchManagedAccountSets","fetchCurrentInventoryActivation","fetchCurrentAccountSetBackups","fetchAccountSets"])
    assert.ok(account.includes(fn+"(signal)"));
  const users=read("modules/system/user/useUserManagementPage.ts");
  assert.match(users,/function committed[\s\S]*modal.value=password.value[\s\S]*directory.value=undefined;[\s\S]*void load\(id,notice\)/);
  assert.equal((users.match(/\bcommitted\(/g)||[]).length,5);
  assert.doesNotMatch(users,/await load\(/);
  assert.match(users,/finally \{\s*if\(directoryQuery===request\)/);
  const {useUserManagementPage}=load("modules/system/user/useUserManagementPage.ts");
  const {createSSRApp,h}=require("vue");
  const {renderToString}=require("vue/server-renderer");
  const reads=[];
  let page;
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    if(options.method==="POST") return Response.json({ok:true});
    reads.push(options.signal);
    return new Promise(()=>{});
  });
  await renderToString(createSSRApp({setup(){
    page=useUserManagementPage({canManage:true,currentAccountSetCode:"B",initialGroups:false},()=>{});
    return ()=>h("div");
  }}));
  t.mock.timers.enable({apis:["setTimeout"]});
  page.editDepartment();
  await page.storeDepartment();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads.length,4);
  assert.equal(page.busy.value,false);
  assert.equal(page.modal.value,"");
  assert.match(page.message.value,/部门已保存/);
  assert.equal(page.directoryLoading.value,true);
  t.mock.timers.tick(15000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(reads.every(signal=>signal.aborted));
  assert.equal(page.directoryLoading.value,false);
  assert.match(page.message.value,/部门已保存.*超时/);
});

test("设置弹窗仅在非忙态且按下与松开均位于遮罩时关闭", () => {
  assert.match(read("components/SettingsDialog.vue"),/<AppDialog [^>]*:busy="busy"/);
  const template=read("components/ui/AppDialog.vue");
  assert.match(template,/@pointerdown\.capture="closeOnBackdrop && dismiss.pointerdown/);
  assert.match(template,/@click="closeOnBackdrop && dismiss.click/);
  const {dialogDismiss}=load("modules/workspace/overlayStack.ts");
  const el={getBoundingClientRect:()=>({left:100,top:50,right:500,bottom:200})};
  const props={busy:false};
  const events=[];
  const {pointerdown:down,click}=dialogDismiss(()=>events.push("close"),()=>props.busy);
  const point=(clientX,clientY,target=el)=>({clientX,clientY,target,currentTarget:el,button:0});
  const padding=point(105,55), input=point(180,100,{}), outside=point(50,100);
  for(const [start,end] of [[padding,padding],[input,input],[input,outside],[padding,outside],[outside,padding]]) {
    down(start);
    click(end);
    assert.deepEqual(events,[]);
  }
  down(outside);
  props.busy=true;
  click(outside);
  down(outside);
  click(outside);
  props.busy=false;
  assert.deepEqual(events,[]);
  down(outside);
  click(point(50,105));
  click(outside);
  assert.deepEqual(events,["close"]);
});

test("只读超时主动中止，忽略取消的请求也会释放，写入无此期限", async t => {
  const {readWithin}=load("services/readWithin.ts");
  t.mock.timers.enable({apis:["setTimeout"]});
  let signal;
  const pending=readWithin(s=>{signal=s;return new Promise(()=>{});});
  t.mock.timers.tick(14999);
  assert.equal(signal.aborted,false);
  t.mock.timers.tick(1);
  await assert.rejects(pending,/超时/);
  assert.equal(signal.aborted,true);
  const owner=new AbortController();
  const cancelled=readWithin(()=>new Promise(()=>{}),owner.signal);
  owner.abort();
  await assert.rejects(cancelled,{name:"AbortError"});
  for(const [file,identity] of [
    ["modules/purchase/LegacyPurchaseCleanup.vue","current===serial"],
    ["modules/system/permission/PermissionMatrixPage.vue","request===memberQuery"],
    ["modules/system/user/useUserManagementPage.ts","request===employeeQuery"],
    ["components/DataListPage.vue","request===logDetailQuery"]
  ]) {
    const text=read(file);
    assert.match(text,/await readWithin\(/);
    assert.ok(text.replace(/\s/g,"").includes("finally{if("+identity+")"));
  }
});

test("outsourcing lookup follows the source and rejects stale warehouse or product targets", () => {
  const source = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  const state = {
    props: { kind: "issue" }, lines: [{}], form: {}, lookup: {}, warehouses: { value: [{id:"A",code:"仓一"}] },
    batchEditable: { value: false }, canSourceSelect: { value: true }, canEdit: { value: true },
    submitting: { value: false }, invalidateLineTargets() {}, markDirty() {},
    openSourcePicker: () => "source", selectLineProduct: item => { state.lines[0].productCode = item.code; }
  };
  const sourceCode = source.slice(source.indexOf("function changeLineWarehouse("), source.indexOf("const lineColumns ="));
  const { openLookup, applyLookup } = runInNewContext(stripTypeScriptTypes(sourceCode + "\n;({ openLookup, applyLookup })"), state);
  for (const field of ["supplier","product","warehouse"]) assert.equal(openLookup(field), "source");
  state.canSourceSelect.value = false;
  state.batchEditable.value = true;
  openLookup("warehouse");
  applyLookup({id:"foreign"});
  assert.deepEqual(state.lines[0], {});
  openLookup("warehouse");
  applyLookup({id:"A"});
  assert.equal(state.lines[0].warehouseId, "A");
  assert.equal(state.lines[0].warehouseCode, "仓一");
  state.props.kind = "workOrder";
  state.batchEditable.value = false;
  openLookup("product");
  state.lines[0] = {};
  applyLookup({code:"old"});
  assert.deepEqual(state.lines[0], {});
  openLookup("supplier");
  state.canEdit.value = false;
  applyLookup({code:"revoked"});
  assert.deepEqual(state.form, {});
  assert.match(read("components/MasterSelectorDialog.vue"), /watch\(\(\) => props.open,[^]*?void loadRows\(\);\s*}, \{ immediate: true }\)/);
});

test("missing units stay empty and separate from real units when quantities are totaled", () => {
  const source = read("components/EntryQuantityTotals.vue");
  const rows = [{qty:"1"}, {qty:"2",unit:" "}, {qty:"5",unit:"件"}];
  const code = source.slice(source.indexOf("const totals ="), source.indexOf("</script>"));
  const totals = runInNewContext(stripTypeScriptTypes(code + "\n;totals"), {
    computed: fn => fn(), props: {rows, fields:["qty"]}, sumExact: load("app/tradeMath.ts").sumExact
  });
  assert.deepEqual(Array.from(totals, row => [row.unit, Number(row.qty)]), [["",3],["件",5]]);
});

test("narrow lists expand their business column while unrelated lists preserve explicit widths", () => {
  const page = read("components/DataListPage.vue");
  const code = page.slice(page.indexOf("const listFillColumn ="),page.indexOf("const listTableMinWidth"));
  for (const [column,keys] of [
    ["name", ["product-name-list","product-category-list","warehouse-master-list","supplier-master-list","production-department-list","inventory-query-list"]],
    ["code", ["unit-master-list"]], ["materialName", ["kit-analysis-list"]],
    ["productName", ["stock-alert-list","material-scrap-form-list"]], [undefined, ["sales-order-form-list"]]
  ]) for (const listKey of keys) {
    assert.equal(runInNewContext(code + "\n;listFillColumn", {props:{listKey},computed: fn => fn()}),column);
  }
  assert.match(page, /:fill-column="listFillColumn"/);
  assert.match(read("styles/workspace.css"), /\.column-filter-button\s*\{\s*position: absolute; right: 0; opacity: 0;/);
});

test("empty draft validation retries use the shared floating message and the canvas never adds data", () => {
  const form = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.match(form, /:can-save="canSave"/);
  assert.match(form, /const canSave = computed\(\(\) => canEdit.value && !submitting.value\)/);
  assert.match(form, /if \(!canEdit.value\) return;\s*if \(props.kind !== "workOrder" && !form.sourceBillNo.trim\(\)\)[^]*?validationAttempt.value\+\+[^]*?请先选择来源单据[^]*?validationAttempt.value\+\+[^]*?请先填写供应商编码/);
  assert.match(form, /<BillDate v-else-if="column.key === 'planDeliveryDate' && canEdit"/);
  const table = read("components/table/TableCore.vue");
  assert.match(table, /class="canvas-rows" aria-hidden="true" inert[^]*?<td v-for="column in rendered"[^>]+\/>/);
  assert.doesNotMatch(table, /numberBlankRows|rows.length \+ n/);
  assert.doesNotMatch(form, /number-blank-rows/);
  assert.match(form, /<TableCore fill-column="productName" kind="entry"/);
  assert.match(read("components/StandardDocument.vue"), /<FeedbackToast :message="message" :attempt="validationAttempt"/);
});

test("flat production and inventory surfaces keep business warnings and editable cells", () => {
  assert.doesNotMatch(read("components/DocumentForm.vue"),/showSectionTitles/);
  assert.doesNotMatch(read("modules/production/material-scrap/MaterialScrapForm.vue"),/材料报废分录|商品编码|商品名称/);
  const scrap = read("components/MaterialScrapEntryTable.vue");
  assert.match(scrap,/物料编码[^]*?物料名称/);
  const opening = read("modules/inventory/opening-stock/OpeningStockPage.vue");
  assert.doesNotMatch(opening,/settings-table/);
  assert.match(opening,/\.opening-stock-table input:focus \{ background: var\(--uc-source\)/);
  assert.match(read("modules/inventory/stock-count/StockCountForm.vue"), /首次保存锁定账面基准[^]*?stock-count-baseline-warnings[^]*?stock-count-recount-open/);
  assert.match(read("modules/finance/CashTransferForm.vue"), /\.cash-transfer-form \{ flex: 1;[^}]*background: white/);
});

test("outsourcing F7 retains the parent picker across focus transfer but not document changes", () => {
  const source = read("modules/outsourcing/OutsourcingDocumentForm.vue");
  assert.match(source,/data-testid="outsourcing-product-code"[^>]*@keydown="productShortcut"/);
  const handlers = [
    source.slice(source.indexOf("function productShortcut("), source.indexOf("async function resolveSupplier(")),
    source.slice(source.indexOf("function invalidateLineTargets("), source.indexOf("function selectLineProduct("))
  ].join("\n");
  const state = {
    props: {kind:"workOrder"}, lines:[{}], lookup:{}, form:{}, canEdit:{value:true}, supplierRead:{cancel(){}},
    submitting:{value:false}, canSourceSelect:{value:false}, selectorRequestSeq:1
  };
  const api = runInNewContext(stripTypeScriptTypes(handlers +
    "\n;({ productShortcut, invalidateLineTargets })"), state);
  const key = { key:"F7", preventDefault() { this.prevented = true; } };
  api.productShortcut({...key, isComposing:true});
  assert.equal(state.lookup.value, undefined);
  api.productShortcut(key);
  assert.equal(key.prevented, true);
  // Dropdown blur is local to ReferencePicker, not an event that closes the F7 dialog.
  assert.doesNotMatch(source.match(/<AppReferenceInput kind="product"[^>]+>/)[0],/@blur=/);
  assert.equal(state.lookup.value?.type, "product");
  assert.equal(state.lookup.value.line, state.lines[0]);
  api.invalidateLineTargets();
  assert.equal(state.lookup.value, undefined);
});

function masterDialog(t) {
  const source = read("components/MasterSelectorDialog.vue");
  const setup = source.slice(source.indexOf("const rows ="), source.indexOf("</script>"));
  const { ref, reactive, computed, watch } = require("vue");
  const props = reactive({ open: true, type: "supplier", keyword: "" });
  const pending = [];
  t.mock.method(globalThis, "fetch", (url, { signal }) => new Promise(resolve => {
    pending.push({ url, signal, finish(code) {
      resolve(Response.json({ total: 1, rows: [{ code, status: "启用", auditStatus: "已审核" }] }));
    } });
  }));
  let unmount;
  const state = runInNewContext(stripTypeScriptTypes(setup +
    "\n;({ handleQueryChange, closeDialog, rows, total, loading, message })"), {
    props, ref, computed, watch, onBeforeUnmount(fn) { unmount = fn; },
    emit(event) { if (event === "close") props.open = false; },
    masterSelectorDefinition: () => ({ listKey: "supplier-master-selector" }),
    useMaterialCatalog: () => ({ scope: ref("") }),
    ...load("modules/entry/useMasterTypeahead.ts"), ...load("services/masterCandidateApi.ts")
  });
  return { ...state, props, pending, unmount };
}

const settleReads = () => new Promise(resolve => setImmediate(resolve));

test("master dialog aborts the actual list fetch on query, close, type change and unmount", async t => {
  const s = masterDialog(t);
  s.handleQueryChange({ keyword: "second", columnFilters: {} });
  assert.equal(s.pending[0].signal.aborted, true);
  assert.match(s.pending[1].url, /keyword=second/);
  await settleReads();
  assert.equal(s.loading.value, true);
  s.closeDialog();
  assert.equal(s.pending[1].signal.aborted, true);
  await settleReads();
  assert.equal(s.loading.value, false);
  s.props.open = true;
  await settleReads();
  s.pending[2].finish("current");
  await settleReads();
  s.pending[0].finish("stale");
  s.pending[1].finish("closed");
  await settleReads();
  assert.equal(s.rows.value[0].code, "current");
  assert.equal(s.total.value, 1);
  s.handleQueryChange({ keyword: "another", columnFilters: {} });
  s.props.type = "warehouse";
  await settleReads();
  assert.equal(s.pending[3].signal.aborted, true);
  s.props.keyword = "external";
  await settleReads();
  assert.equal(s.pending[4].signal.aborted, true);
  assert.match(s.pending[5].url, /keyword=external/);
  s.unmount();
  assert.equal(s.pending[5].signal.aborted, true);
  assert.equal(s.loading.value, false);
});

test("master dialog releases a hung read at 15 seconds and accepts a fresh query", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = masterDialog(t);
  t.mock.timers.tick(14999);
  assert.equal(s.pending[0].signal.aborted, false);
  t.mock.timers.tick(1);
  await settleReads();
  assert.equal(s.pending[0].signal.aborted, true);
  assert.equal(s.loading.value, false);
  assert.match(s.message.value, /超时/);
  s.handleQueryChange({ keyword: "retry", columnFilters: {} });
  s.pending[1].finish("retry");
  await settleReads();
  assert.equal(s.rows.value[0].code, "retry");
  assert.equal(s.message.value, "");
  assert.equal(s.loading.value, false);
});

// Mount the real setup and request adapter with a no-DOM renderer. Let cancelled
// fetches resolve late to exercise both the wire signal and the stale-result guard.
const errorSource=read("modules/collaboration/collaboration.ts");
const mapError=runInNewContext(stripTypeScriptTypes(errorSource.slice(errorSource.indexOf("function collaborationError"),
  errorSource.indexOf("export function createCollaboration"))+";collaborationError"));
const receiptIds=["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002"];
function mountBell(t, list = () => [], mobile=false) {
  const { scope, pointer, values } = railFixture(t);
  const vue = require("vue");
  const { ref, createRenderer } = vue;
  const pending = [], jumps = [], failures = [];
  let requestSeq=0;
  const activeTabId = ref("home");
  const co = read("modules/collaboration/collaboration.ts");
  const transport = co.slice(co.indexOf("  async function request<"), co.indexOf("  function refresh()"));
  const api = runInNewContext(stripTypeScriptTypes(transport + "\n;({request,read})"), {
    controller: new AbortController(), account: "parts", AbortSignal, DOMException,
    fetch(url, { method, signal, body }) {
      if (url.includes("/tasks?")) return Promise.resolve(list(new URL(url,"http://127.0.0.1").searchParams,signal)).then(rows => Response.json({rows,total:rows.length}));
      return new Promise(resolve => pending.push({ url, method, signal, body, finish: (data,status=200) => resolve(Response.json(data,{status})) }));
    }
  });
  const c = {
    ...api, writing: ref(false), drawer: ref(false), compose: ref(false), candidates: ref([]), link: ref(), message: ref(""),
    revision: ref(0), scope: ref(0), refreshed:ref(0), refresh() {c.refreshed.value++;}, begin(){c.compose.value=true;}, fail(error) { const text=mapError(error); if(text){ failures.push(text); c.message.value=text; } }
  };
  const source = read("modules/collaboration/Bell.vue");
  const setup = source.slice(source.indexOf("const {count,drawer"), source.indexOf("</script>"));
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {}, parentNode() {}, nextSibling() {} });
  let state;
  const app = renderer.createApp({
    setup() {
      state = runInNewContext(stripTypeScriptTypes(setup +
        "\n;({reply,selected,responding,remark,canSend,send,toggleRemark,expanded,jump,close,change,busy,box,status,panels,turn,search,people,role,start,move,finish,cancelPointer,drag,width})"), {
        ...vue, c, activeTabId, useCollaborationRail, props: {user:"buyer",account:"parts",mobile},
        ...load("services/readWithin.ts"), sectionPage, taskSections, AbortController, URLSearchParams, setTimeout, clearTimeout,
        purchaseRequestId: () => "test"+(++requestSeq), qualityTarget: task => task.summaryCode === "QUALITY_FAILED",
        emit(event, ...args) { if (event === "jump") jumps.push(args); }
      });
      return () => null;
    }
  });
  app.mount({});
  let mounted = true;
  const unmount = () => { if (mounted) { mounted = false; app.unmount(); } };
  scope.run(() => vue.onScopeDispose(unmount));
  return { ...state, ...c, pending, jumps, failures, activeTabId, unmount, pointer, values };
}

test("all three rail sections show their total counts above independent scroll areas without tabs", async t => {
  const bell = read("modules/collaboration/Bell.vue");
  assert.match(bell, /<section v-for="\(list,section\) in panels"/);
  assert.match(bell, /<h3>\{\{taskSections\[section\]\}\}.*总条数.*list.total/);
  assert.match(bell, /\.co-sections\{[^}]*grid-template-rows:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(bell, /\.co-list\{[^}]*min-height:0;overflow:auto;overscroll-behavior:contain/);
  assert.match(bell, /暂无关注动态/);
  assert.doesNotMatch(bell, /:aria-pressed="box|v-if="box===/);
  const calls = [];
  const s = mountBell(t, q => {
    calls.push(q.get("section"));
    return {assigned:[{id:1,issuerDisplayName:"王",intent:"HANDLE"}],
      sent:[{id:3}], notices:[{id:2,intent:"READY"},{id:4,intent:"ACK"}]}[q.get("section")];
  });
  await settleReads();
  assert.deepEqual(calls.sort(), ["assigned","notices","sent"]);
  assert.deepEqual(Object.keys(s.panels), ["inbox","sent","notices"]);
  assert.deepEqual(Object.values(s.panels).map(list=>Array.from(list.rows,t=>t.id)), [[1],[3],[2,4]]);
});

test("rail page changes stay local, status resets all, and closing aborts every pending source", async t => {
  const pending = [], sections=[];
  const s = mountBell(t, (q,signal) => {
    sections.push(q.get("section"));
    if (q.get("status") === "DONE") return new Promise(resolve => pending.push({signal,resolve}));
    return [{id:q.get("section")+q.get("page"),issuerDisplayName:"王",intent:"HANDLE"}];
  });
  await settleReads();
  s.turn("sent",1);
  await settleReads();
  assert.deepEqual(sections,["assigned","sent","notices","sent"]);
  const lists = Object.values(s.panels);
  assert.deepEqual(lists.map(list=>list.page), [1,2,1]);
  assert.deepEqual(lists.map(list=>list.rows[0].id), ["assigned1","sent2","notices1"]);
  s.status.value = "DONE";
  await settleReads();
  assert.deepEqual(lists.map(list=>list.page), [1,1,1]);
  assert.equal(pending.length,3);
  s.close();
  await settleReads();
  for(const {signal,resolve} of pending){
    assert.equal(signal.aborted,true);
    resolve([{id:"stale"}]);
  }
  await settleReads();
  assert.deepEqual(lists.map(list=>list.rows.length), [0,0,0]);
  assert.deepEqual(s.failures, []);
});

const planDetail = { id:"task", docType:"productionPlan", docId:"plan", docNo:"PL-01", planLineId:"line" };

test("a hung jump cannot lock closing or composing, while task writes still serialize", async t => {
  const s = mountBell(t);
  const first = s.jump(planDetail);
  assert.equal(s.pending[0].method, "GET");
  assert.equal(s.busy.value, false);
  s.close();
  assert.equal(s.drawer.value, false);
  assert.equal(s.pending[0].signal.aborted, true);
  s.drawer.value = true;
  const second = s.jump(planDetail);
  s.compose.value = true;
  assert.equal(s.pending[1].signal.aborted, true);
  s.close();
  s.change(planDetail,"read");
  s.change(planDetail,"read");
  assert.equal(s.pending.length, 3);
  assert.equal(s.pending[2].method, "POST");
  assert.equal(s.busy.value, true);
  s.pending[2].finish({});
  await Promise.all([first,second]);
  await settleReads();
  assert.equal(s.busy.value, false);
  assert.deepEqual(s.failures, []);
});

test("changing sections aborts a plan-line lookup and suppresses a late jump after returning", async t => {
  const s = mountBell(t);
  const job = s.jump(planDetail);
  s.pending[0].finish(planDetail);
  await settleReads();
  assert.match(s.pending[1].url, /plan-lines\?planId=plan/);
  s.box.value = "sent";
  s.box.value = "inbox";
  assert.equal(s.pending[1].signal.aborted, true);
  s.pending[1].finish([{planLineId:"line",lineNo:2}]);
  await job;
  assert.deepEqual(s.jumps, []);
  assert.deepEqual(s.failures, []);
});

test("detail and plan line share a 15 second deadline, then a new jump succeeds", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const s = mountBell(t);
  await settleReads(); // Allow the initial list response to finish before advancing the clock.
  const detail = s.jump(planDetail);
  t.mock.timers.tick(15000);
  await detail;
  assert.equal(s.pending[0].signal.aborted, true);
  const plan = s.jump(planDetail);
  t.mock.timers.tick(9000);
  s.pending[1].finish(planDetail);
  await settleReads();
  t.mock.timers.tick(5999);
  assert.equal(s.pending[2].signal.aborted, false);
  t.mock.timers.tick(1);
  await plan;
  assert.equal(s.pending[2].signal.aborted, true);
  assert.equal(s.failures.length, 2);
  for (const failure of s.failures) assert.match(failure, /超时/);
  const retry = s.jump(planDetail);
  s.pending[3].finish(planDetail);
  await settleReads();
  s.pending[4].finish([{planLineId:"line",lineNo:5}]);
  await retry;
  assert.deepEqual(s.jumps, [[planDetail,5]]);
  assert.equal(s.drawer.value, true);
});

test("superseding jumps, changing work tabs and unmounting abort their own detail GET", async t => {
  const s = mountBell(t);
  const first = s.jump(planDetail), second = s.jump({id:"next"});
  assert.equal(s.pending[0].signal.aborted, true);
  await first;
  assert.equal(s.pending[1].signal.aborted, false);
  s.activeTabId.value = "order";
  assert.equal(s.pending[1].signal.aborted, true);
  const last = s.jump(planDetail);
  s.unmount();
  assert.equal(s.pending[2].signal.aborted, true);
  for (const req of s.pending) req.finish({summaryCode:"QUALITY_FAILED"});
  await Promise.all([second,last]);
  await settleReads();
  assert.deepEqual(s.jumps, []);
  assert.deepEqual(s.failures, []);
});

test("recipient search aborts in-flight GETs on query change, close and unmount", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const s = mountBell(t);
  s.compose.value = true;
  s.search.value = "old";
  t.mock.timers.tick(200);
  assert.match(s.pending[0].url, /recipients\?q=old/);
  assert.equal(s.pending[0].method, "GET");
  s.search.value = "new";
  assert.equal(s.pending[0].signal.aborted, true);
  t.mock.timers.tick(200);
  s.pending[1].finish([{displayName:"new",roleId:"r",roleName:"业务员"}]);
  s.pending[0].finish([{displayName:"old"}]);
  await settleReads();
  assert.equal(s.people.value[0].displayName, "new");
  s.role.value = "r";
  t.mock.timers.tick(200);
  s.close();
  assert.equal(s.pending[2].signal.aborted, true);
  s.compose.value = true;
  t.mock.timers.tick(200);
  s.unmount();
  assert.equal(s.pending[3].signal.aborted, true);
  await settleReads();
  assert.deepEqual(s.failures, []);
});

test("recipient debounce is cancellable and a timed-out GET leaves the form usable", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const s = mountBell(t);
  s.compose.value = true;
  t.mock.timers.tick(199);
  s.close();
  t.mock.timers.tick(200);
  assert.equal(s.pending.length, 0);
  s.compose.value = true;
  t.mock.timers.tick(200);
  t.mock.timers.tick(14999);
  assert.equal(s.pending[0].signal.aborted, false);
  t.mock.timers.tick(1);
  await settleReads();
  assert.equal(s.pending[0].signal.aborted, true);
  assert.match(s.failures[0], /超时/);
  assert.equal(s.busy.value, false);
  s.close();
  assert.equal(s.compose.value, false);
});

test("blur rolls back the drag and releases capture even when release throws, then allows retry", t => {
  const s = mountBell(t);
  const releases = [];
  const currentTarget = { setPointerCapture() {}, releasePointerCapture(id) {
    releases.push(id);
    if (id === 7) throw Error("pointer no longer active");
  }};
  s.start({button:0,pointerId:7,clientX:900,currentTarget});
  s.move({pointerId:7,clientX:800});
  assert.equal(s.width.value, 340);
  window.dispatchEvent(new Event("blur"));
  assert.equal(s.drag.value, undefined);
  s.finish({pointerId:7});
  assert.equal(s.width.value, 240);
  assert.equal(s.values.size, 0);
  s.start({button:0,pointerId:8,clientX:900,currentTarget});
  s.move({pointerId:8,clientX:810});
  s.finish({pointerId:8});
  s.cancelPointer({pointerId:8});
  assert.deepEqual(releases, [7,8]);
  assert.equal(railPreferences("buyer","parts").read().width, 330);
});

test("Bell unmount releases the captured pointer and detaches blur, resize listeners without pointer media subscriptions", t => {
  const s = mountBell(t);
  const { getEventListeners } = require("node:events");
  const events = [[window,"blur"],[window,"resize"],[s.pointer,"change"]];
  const counts = () => events.map(([target,event]) => getEventListeners(target,event).length);
  assert.deepEqual(counts(), [1,1,0]);
  let released;
  s.start({button:0,pointerId:9,clientX:900,currentTarget:{
    setPointerCapture(){}, releasePointerCapture(id){released=id;}
  }});
  s.unmount();
  assert.equal(released,9);
  assert.equal(s.drag.value,undefined);
  assert.deepEqual(counts(), [0,0,0]);
  assert.equal(s.values.size,0);
});

const twoColumns = [{ key: "name", width: 140 }, { key: "note", width: 160 }];
const offers = [
  { key: "partnerName", width: 192 }, { key: "includedPrice", width: 122 },
  { key: "excludedPrice", width: 122 }, { key: "difference", width: 122 },
  { key: "rate", width: 100 }, { key: "status", width: 108 }
];
for (const { mode, initial, fillColumn, key, start, deltas, viewport = 1000 } of [
  { mode: "fillColumn", initial: twoColumns, fillColumn: "name", key: "name", start: 840, deltas: [-60, 35, 80] },
  { mode: "fillLast", initial: twoColumns, key: "note", start: 860, deltas: [-60, 35, 80] },
  { mode: "left supplier fill", initial: offers, fillColumn: "partnerName", key: "includedPrice", start: 122, deltas: [-35, 70, -35] },
  { mode: "wide entry above 420", initial: twoColumns, key: "note", start: 860, deltas: [1, -2, 1] },
  { mode: "partially visible next header", initial: offers, key: "excludedPrice", start: 122, deltas: [35, -60], viewport: 350 }
]) {
  test(mode + " moves the divider in both directions and restores the saved width", async t => {
    const { computed, ref, createSSRApp, h } = require("vue");
    const { renderToString } = require("vue/server-renderer");
    const { columnWidths } = load("components/table/columnWidths.ts");
    const { useTableLayout } = load("components/table/useTableLayout.ts");
    const source = read("components/table/TableCore.vue");
    const prefs = new Map();
    for (const [key, value] of Object.entries({
      window: new EventTarget(),
      localStorage: { getItem: k => prefs.get(k) ?? null, setItem: (k, v) => prefs.set(k, v) }
    })) {
      const old = Object.getOwnPropertyDescriptor(globalThis, key);
      Object.defineProperty(globalThis, key, { configurable: true, value });
      t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
    }
    if (mode === "wide entry above 420") {
      for (const name of ["Bom", "ProductionPlan", "MaterialScrap"]) {
        const tag = read("components/" + name + "EntryTable.vue").match(/<TableCore[^>]+/)[0];
        assert.match(tag, /fill-last/);
        assert.doesNotMatch(tag, /max-resize-width/);
      }
    }
    const props = { fillColumn, fillLast: !fillColumn, maxResizeWidth: Number(source.match(/maxResizeWidth: (\d+)/)[1]) };
    const mount = async () => {
      let layout;
      await renderToString(createSSRApp({ setup() {
        layout = useTableLayout(() => mode, () => initial);
        return () => h("div");
      } }));
      const rendered = layout.columns;
      const hostWindow = new EventTarget();
      const code = source.slice(source.indexOf("const sizing ="), source.indexOf("function headerCellClass"))
        + source.slice(source.indexOf("function startColumnResize"), source.lastIndexOf("</script>"));
      return runInNewContext(stripTypeScriptTypes(code) + "\n({sizing,startColumnResize,trackColumnResize,finishColumnResize,rendered})", {
        hostWindow, managed: true, layout, rendered, props, computed, columnWidths, onBeforeUnmount() {},
        resizingColumn: ref(null), latestResizeWidth: ref(0), resizeStartWidth: ref(0), resizeStartX: ref(0),
        fillsViewport: ref(true), availableWidth: ref(viewport)
      });
    };
    let grid = await mount();
    const left = initial.slice(0, initial.findIndex(c => c.key === key));
    const prefix = () => left.map(c => grid.sizing.value.widths.get(c.key));
    const before = prefix();
    if (fillColumn === "partnerName") assert.deepEqual(before, [426]);
    if (viewport === 350) assert.deepEqual(before, [192, 158]);
    const edge = () => prefix().reduce((x, width) => x + width, grid.sizing.value.widths.get(key));
    let expected = start;
    for (const dx of deltas) {
      const x = edge();
      assert.equal(grid.sizing.value.widths.get(key), expected);
      grid.startColumnResize(grid.rendered.value.find(c => c.key === key), { clientX: x });
      assert.equal(edge(), x);
      grid.trackColumnResize({ clientX: x + dx });
      expected += dx;
      const check = () => {
        assert.equal(grid.sizing.value.widths.get(key), expected);
        assert.deepEqual(prefix(), before);
        assert.equal(edge(), x + dx);
        assert.equal(grid.sizing.value.filler, viewport === 350 ? 0 : Math.max(0, start - expected));
      };
      check();
      grid.finishColumnResize();
      check();
      grid = await mount();
      check();
    }
  });
}

test("预览超时中止读取，迟到结果不得覆盖重开后的数据", async t => {
  const { useReadChannel } = load("modules/master-data/useReadChannel.ts");
  const scope = require("vue").effectScope();
  const channel = scope.run(() => useReadChannel(15_000));
  t.mock.timers.enable({apis:["setTimeout"]});
  const pending = Promise.withResolvers();
  const results = [];
  let signal;
  const done = channel.run(s => { signal=s; return pending.promise; }, v=>results.push(v), e=>results.push(e.message));
  t.mock.timers.tick(14999);
  assert.equal(signal.aborted,false);
  t.mock.timers.tick(1);
  assert.ok(signal.aborted);
  assert.equal(channel.loading.value,false);
  await channel.run(async () => "重开", v=>results.push(v), assert.fail);
  pending.resolve("迟到");
  await done;
  assert.deepEqual(results,["读取超时，请重试。","重开"]);
  scope.stop();
});

test("mobile replies lock the fresh issuer identity and preserve the draft after an error", async t=>{
  const s=mountBell(t,()=>[],true);
  s.drawer.value=true;
  const task={id:"t",issuerUserId:"person",issuerDisplayName:"旧名"};
  const first=s.reply(task);
  s.pending[0].finish({...task,issuerEnabled:false});
  await first;
  assert.match(s.message.value,/原发起人已停用或不可接收/);
  assert.equal(s.compose.value,false);
  const second=s.reply(task);
  s.pending[1].finish({...task,issuerDisplayName:"新名",issuerEnabled:true});
  await second;
  assert.equal(s.responding.value.issuerDisplayName,"新名");
  assert.deepEqual([...s.selected.value],["person"]);
  s.remark.value="请核对";
  s.send();s.send();
  assert.equal(s.pending.length,3);
  const body=JSON.parse(s.pending[2].body);
  assert.equal(body.replyToTaskId,"t");
  assert.deepEqual(body.recipients,["person"]);
  assert.equal(body.taskType,"NOTICE");
  s.pending[2].finish({message:"发送失败"},400);
  await settleReads();
  assert.equal(s.message.value,"发送失败");
  s.message.value="";
  assert.equal(s.compose.value,true);
  assert.equal(s.remark.value,"请核对");
  const source=read("modules/collaboration/Bell.vue");
  assert.match(source,/<FeedbackToast :message="message"/);
  assert.match(read("components/ui/AppFeedbackHost.vue"),/<ModalClose inline aria-label="关闭提示" @close="remove\(item\)"/);
});

test("mobile handles quality links, desktop-only hints, multi-user tasks and folded remarks",async t=>{
  const s=mountBell(t,()=>[],true);
  s.drawer.value=true;
  await s.jump(planDetail);
  assert.match(s.message.value,/请在电脑端处理该单据/);
  assert.equal(s.pending.length,0);
  const quality={summaryCode:"QUALITY_FAILED",id:"inspection"};
  const jump=s.jump(quality);
  s.pending[0].finish(quality);
  await jump;
  assert.equal(s.jumps[0][0].id,"inspection");
  assert.equal(s.drawer.value,false);
  s.compose.value=true;
  s.selected.value=["A","B"];
  s.remark.value="X".repeat(1000);
  s.send();
  assert.deepEqual(JSON.parse(s.pending[1].body).recipients,["A","B"]);
  s.pending[1].finish({ids:receiptIds});
  await settleReads();
  assert.equal(s.compose.value,false);
  s.toggleRemark("a");
  assert.ok(s.expanded.has("a"));
  s.toggleRemark("a");
  assert.equal(s.expanded.size,0);
  assert.match(read("modules/collaboration/Bell.vue"),/\.remark\{[^}]*line-clamp:3;[^}]*overflow-wrap:anywhere/);
  const mobile=read("modules/mobile/MobileWorkspace.vue");
  assert.match(mobile,/<Bell mobile .*@jump="jumpTask"/);
  assert.match(mobile,/navigate\("quality"\)[\s\S]*:target="inspectionTarget"/);
});

test("iPad 1024 drawer occupies zero pixels and closes on Escape",t=>{
  const {mount,drawer}=railFixture(t,1024);
  const rail=mount();
  assert.equal(drawer.value,false);
  rail.toggle();
  assert.equal(rail.overlay.value,true);
  assert.equal(rail.occupiedWidth.value,0);
  const overlay=load("modules/workspace/overlayStack.ts");
  const modal={querySelector:()=>null};
  const original=globalThis.document;
  globalThis.document={querySelector:()=>modal,activeElement:null};
  t.after(()=>{globalThis.document=original;});
  const release=overlay.modalLayer(modal,rail.toggle);
  window.dispatchEvent(Object.assign(new Event("keydown"),{key:"Escape"}));
  assert.equal(drawer.value,false);
  globalThis.HTMLElement=class {};
  try {globalThis.document.querySelectorAll=()=>[];release();}finally{delete globalThis.HTMLElement;}
});

test("five tabs stop reconnecting after eviction until foreground and keep initial refresh backoff",async()=>{
  const source=read("modules/collaboration/collaboration.ts");
  const code=source.slice(source.indexOf("async function taskStream"),source.indexOf("export function collaborationError"));
  const doc=Object.assign(new EventTarget(),{hidden:true});
  const timers=[],streams=[],channels=[];
  const stream=runInNewContext(stripTypeScriptTypes(code+";taskStream"),{
    document:doc,TextDecoderStream,
    BroadcastChannel:class {constructor(){channels.push(this);}postMessage(){} close(){this.closed=true;}},
    fetch:async()=>new Response(new ReadableStream({start(c){streams.push(c);}})),
    setTimeout(fn,ms){return timers.push({fn,ms});},clearTimeout(){}
  });
  const abort=new AbortController();
  let refreshes=0;
  const jobs=Array.from({length:5},()=>stream(abort.signal,"account","u",()=>refreshes++));
  const event=(i,name)=>streams[i].enqueue(new TextEncoder().encode("event:"+name+"\ndata:test\n\n"));
  await settleReads();
  for(let i=0;i<5;i++)event(i,"refresh");
  await settleReads();
  assert.equal(refreshes,5);
  event(0,"evicted");
  await settleReads();
  for(let i=0;i<4;i++)channels[0].onmessage();
  assert.equal(timers.length,1);
  timers.shift().fn();
  assert.equal(refreshes,6);
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(timers.length,0);
  assert.equal(streams.length,5);
  doc.hidden=false;
  doc.dispatchEvent(new Event("visibilitychange"));
  await settleReads();
  for(const ms of [1000,2000,4000]){
    const i=streams.length-1;
    event(i,"refresh");streams[i].close();
    await settleReads();
    assert.equal(timers[0].ms,ms);
    timers.shift().fn();
    await settleReads();
  }
  abort.abort();
  for(const i of [1,2,3,4,streams.length-1])streams[i].close();
  await Promise.all(jobs);
  assert.ok(channels.every(c=>c.closed));
});

test("task refresh clears completed and inaccessible tab banners without clearing replacements",async()=>{
  const source=read("modules/collaboration/collaboration.ts");
  const code=source.slice(source.indexOf("  function refresh()"),source.indexOf("  function reset()"));
  const rows=["done","gone","open","changed","offline"].map(taskId=>({collaborationContext:{taskId}}));
  const refresh=runInNewContext(stripTypeScriptTypes("let serial=0;"+code+";refresh"),{
    account:"a",tabs:{tabs:{value:rows}},count:{value:0},revision:{value:0},
    request:async path=>{
      if(path.endsWith("/gone"))throw {status:404};
      if(path.endsWith("/offline"))throw Error();
      return {status:path.endsWith("/open")?"OPEN":"DONE"};
    }
  });
  refresh();
  rows[3].collaborationContext={taskId:"new"};
  await settleReads();
  assert.deepEqual(rows.map(row=>row.collaborationContext?.taskId),[undefined,undefined,"open","new","offline"]);
});

test("mobile clears revoked data and separates version conflicts from account changes",async()=>{
  const source=read("modules/collaboration/collaboration.ts");
  const transport=source.slice(source.indexOf("  async function request<"),source.indexOf("  function refresh()"));
  for(const [status,changed,resetCount] of [[403,false,1],[409,false,0],[409,true,1],[401,false,1]]){
    let resets=0,conflicts=0;
    const request=runInNewContext(stripTypeScriptTypes(transport+";request"),{
      controller:new AbortController(),account:"A",AbortSignal,DOMException,message:{value:""},
      reset:()=>resets++,onConflict:()=>conflicts++,
      fetch:async()=>Response.json({message:"请刷新"},{status,headers:{"X-Account-Conflict":String(changed)}})
    });
    await assert.rejects(request("collaboration/tasks/t/complete",{expectedVersion:0}),error=>error.status===status);
    assert.equal(resets,resetCount);
    assert.equal(conflicts,Number(changed));
  }
});

test("mobile task actions use each row version and refresh after conflicts",async t=>{
  const s=mountBell(t,()=>[],true);
  let refreshes=0;
  for(const action of ["read","complete","cancel"]){
    s.change({id:"t",version:17},action);
    const req=s.pending[refreshes++];
    assert.equal(req.url,"/api/collaboration/tasks/t/"+action);
    assert.deepEqual(JSON.parse(req.body),{expectedVersion:17});
    req.finish({},action==="cancel"?409:200);
    await settleReads();
    assert.equal(s.busy.value,false);
  }
  assert.equal(s.refreshed.value,3);
  assert.match(s.message.value,/内容已更新/);
});

test("only current 403 responses announce permission refresh before resetting collaboration",async()=>{
  const source=read("modules/collaboration/collaboration.ts");
  const transport=source.slice(source.indexOf("  async function request<"),source.indexOf("  function refresh()"));
  for(const stale of [false,true]){
    const window=new EventTarget(), events=[], controller=new AbortController();
    window.addEventListener("partner-permission-refresh",()=>events.push("refresh"));
    const request=runInNewContext(stripTypeScriptTypes(transport+";request"),{
      window,Event,controller,account:"A",AbortSignal,DOMException,message:{value:""},
      reset:()=>events.push("reset"),
      async fetch(){
        if(stale)controller.abort();
        return Response.json({},{status:403});
      }
    });
    await assert.rejects(request("collaboration/tasks"),e=>stale?e.name==="AbortError":e.status===403);
    assert.deepEqual(events,stale?[]:["refresh","reset"]);
  }
});

test("damaged create receipts retain the same key, recipients and draft through retry",async t=>{
  const s=mountBell(t,()=>[],true);
  s.compose.value=true;
  s.selected.value=["A","B"];
  s.remark.value="请核对";
  for(const invalid of [null,{}, {ids:"bad"},{ids:[]},{ids:["a","b"]},{ids:receiptIds.slice(0,1)},{ids:Array(2).fill(receiptIds[0])}]){
    s.send();
    assert.equal(s.writing.value,true);
    s.close();
    s.pending.at(-1).finish(invalid);
    await settleReads();
    assert.equal(s.writing.value,false);
    assert.match(s.message.value,/发送结果未确认/);
    assert.equal(s.compose.value,true);
    assert.equal(s.remark.value,"请核对");
    assert.deepEqual([...s.selected.value],["A","B"]);
    assert.equal(s.refreshed.value,0);
  }
  s.send();
  const keys=s.pending.map(r=>JSON.parse(r.body).requestId);
  assert.ok(keys[0]);
  assert.equal(new Set(keys).size,1);
  s.pending.at(-1).finish({ids:receiptIds});
  await settleReads();
  assert.equal(s.compose.value,false);
  assert.equal(s.refreshed.value,1);
});

test("mobile reply has a deadline and maps English transport errors to Chinese",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const s=mountBell(t,()=>[],true);
  s.drawer.value=true;
  await settleReads();
  const job=s.reply({id:"t",issuerUserId:"u"});
  t.mock.timers.tick(15000);
  await job;
  assert.ok(s.pending[0].signal.aborted);
  assert.match(s.message.value,/超时/);
  assert.equal(s.compose.value,false);
  assert.match(mapError(new DOMException("The operation timed out","TimeoutError")),/超时/);
  assert.match(mapError(new TypeError("Failed to fetch")),/网络/);
  assert.match(mapError(new Error("Load failed")),/网络/);
  assert.equal(mapError(new DOMException("Cancelled","AbortError")),"");
});

test("mobile collaboration protects in-flight edits and reserves 44px close targets",()=>{
  const mobile=read("modules/mobile/MobileWorkspace.vue"), bell=read("modules/collaboration/Bell.vue");
  assert.match(mobile,/:account="collab.available.value \? session.accountSetId.value : ''"/);
  assert.match(mobile,/function protect\([^}]+collab\.writing\.value[^}]+preventDefault/);
  assert.match(mobile,/function canNavigate\([^}]+collab\.writing\.value[^}]+请等待协同[^]*?function navigate\([^}]+!canNavigate\(\)/);
  for(const field of ["due","selected","dept","role","search"])
    assert.match(bell,new RegExp('<[^>]+v-model="'+field+'"[^>]+:disabled="busy"'));
  for(const action of ["read","cancel","complete"])
    assert.ok(bell.includes(`:disabled="busy" @click="change(t,'${action}')"`));
  assert.match(read("components/ui/AppFeedbackHost.vue"),/max-width: 640px[^]*button.modal-close[^]*min-width:44px[^]*min-height:44px/);
  assert.match(bell,/\.co-panel\.co-form\[data-mobile=true\] button.modal-close.modal-close\s*\{[^}]*min-height:\s*44px;\s*padding:\s*0/);
});

test("a refreshed unavailable reply target disables submission without losing the draft",async t=>{
  const original={id:"r",issuerUserId:"person",issuerDisplayName:"王明",issuerEnabled:true};
  const s=mountBell(t,q=>q.get("section")==="assigned"?[{...original}]:[],true);
  s.drawer.value=true;
  await settleReads();
  const opening=s.reply(original);
  s.pending[0].finish(original);
  await opening;
  assert.equal(s.canSend.value,false);
  s.remark.value="确认交期";
  assert.equal(s.canSend.value,true);
  original.issuerEnabled=false;
  s.revision.value++;
  await settleReads();
  assert.equal(s.canSend.value,false);
  assert.match(s.message.value,/不可接收/);
  s.send();
  assert.equal(s.pending.length,1);
  assert.equal(s.remark.value,"确认交期");
  assert.equal(s.compose.value,true);
  original.issuerEnabled=true;
  s.revision.value++;
  await settleReads();
  assert.equal(s.canSend.value,true);
});

test("mobile picker gutters, list bottom and toast align independently of the rail",()=>{
  const bell=read("modules/collaboration/Bell.vue");
  assert.equal(bell.match(/<ControlIcon v-if="mobile" name="down"/g).length,3);
  assert.match(bell,/\.co-select svg\{[^}]*right:10px/);
  assert.match(bell,/\.bill-date button.bill-date-icon\{width:36px;padding:0/);
  assert.match(bell,/\.co-status\{[^}]*border-top:1px solid #e2e8f0;box-shadow:0 -2px 8px/);
  assert.match(bell,/\.co-list\{padding-bottom:32px/);
  assert.match(read("components/ui/AppFeedbackHost.vue"),/position:fixed; inset:[^;]+ 0 auto; margin:0 auto/);
  assert.match(bell,/button.co-expand\{[^}]*height:26px[^}]*margin-bottom:4px/);
});

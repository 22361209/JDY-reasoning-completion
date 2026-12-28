import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { normalizeActions } from "../../frontend/src/components/actions/actionRegistry.ts";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL("../../frontend/src/" + file, import.meta.url), "utf8");
const component = name => read("components/" + name + ".vue");
const styles = read("styles/workspace.css");

test("H1 create follows list actions, review retains first-record fallback in toolbar", () => {
  const list = component("DataListPage");
  for (const watch of ["watch([kitAnalysisMode,()=>props.listKey,displayedRows]", "watch([displayedRows,()=>props.listKey"]) {
    for (const dependency of ["listFilters", "isProductMasterList", "isBomList", "isDetailView"]) {
      const declaration = list.indexOf("const " + dependency + " =");
      assert.ok(declaration >= 0 && declaration < list.indexOf(watch), dependency + " must initialize before " + watch);
    }
  }
  assert.doesNotMatch(list,/business-head list-head/);
  assert.doesNotMatch(list, /query-create|#trailing/);
  assert.match(list, /list-toolbar"[^>]*>[\s\S]*displayedActions[\s\S]*toggle-review[\s\S]*reviewNumbers\[0\][\s\S]*<ActionBar v-if="createAction\?\.visible"/);
});

test("H2 row actions only add and remove, settings and tools do not depend on cell focus", () => {
  const entry = component("EntryTable");
  assert.doesNotMatch(entry, /focusedLine|#tools/);
  assert.match(entry, /table-label="物料明细"[\s\S]*quick-actions[\s\S]*data-action="add"[\s\S]*data-action="remove"/);
  assert.doesNotMatch(entry, /copyLine|row-copy|复制本行/);
  assert.match(component("table/TableCore"), /showTools && \$slots.tools\) \|\| activeCount/);
  assert.match(component("DocumentForm"), /refresh-entry-stock/);
});

test("H3 gear stays outside the horizontal scrollport, tool height follows wrapping", () => {
  const frame = component("table/TableCoreFrame");
  assert.match(frame,/class="grid-tools"[\s\S]*table-viewport[\s\S]*<slot \/>[\s\S]*gear-anchor/);
  assert.match(styles,/\.table-viewport\.with-settings \{ grid-template-columns: minmax\(0, 1fr\) 34px/);
  assert.doesNotMatch(styles,/\.header-dock|\.gear-anchor\s*\{[^}]*position:\s*absolute/);
  assert.match(styles,/var\(--tools-height/);
});

test("H4 action availability does not change color semantics, danger stays last", () => {
  const bar = component("ActionBar");
  const state = {
    props:{documentMode:true,actions:[]}, compactActions:{value:false},
    normalizeActions, computed: fn => ({get value(){return fn();}})
  };
  runInNewContext(stripTypeScriptTypes(bar.slice(bar.indexOf("const critical ="),bar.indexOf("function closeMenu(")) +
    "globalThis.layout=()=>[mainActions.value,moreActions.value]"),state);
  for (const key of ["save","audit","pushDown"]) {
    state.props.actions=["delete","create","pushDown","sourceSelect","audit","save","print"].map(k=>({key:k,enabled:k===key}));
    for (const compact of [false,true]) {
      state.compactActions.value=compact;
      const [main,more]=state.layout();
      assert.deepEqual(main.map(a=>a.key),["save","create","sourceSelect","audit"]);
      assert.deepEqual(main.map(a=>a.variant),["primary","default","source","default"]);
      assert.ok(more.some(a=>a.key==="pushDown"));
      state.props.audited=true;
      assert.ok(!state.layout().flat().some(a=>a.key==="sourceSelect"));
      state.props.audited=false;
      assert.equal(more.at(-1).key,"delete");
    }
  }
});

test("H5 source remains accessible in compact mode", () => {
  const form=component("DocumentForm");
  assert.doesNotMatch(form.slice(form.indexOf('v-if="$slots.sourceActions'),form.indexOf("<FieldRenderer")), /v-show="!fieldsCollapsed"/);
  assert.match(styles,/source-order-field:.*\[data-field="billNo"\]/);
});

test("M7 audit is direct for readers and in a top-layer menu for managers", () => {
  const page=read("modules/master-data/partner-price/PartnerPricePage.vue");
  assert.doesNotMatch(read("modules/master-data/partner-price/PartnerPriceGrid.vue"), /\.price-actions[^{]*\{[^}]*\bwidth\s*:\s*1%/);
  assert.match(page, /<template #menu>[\s\S]*audit\(row\)[\s\S]*<hr>[\s\S]*enabled: !row.enabled[\s\S]*<button v-else[^>]*audit\(row\)/);
  assert.match(component("ui/AppButton"),/popover="auto"/);
});

test("M10 metadata is shared across layout versions and publishing retains dirty guard", () => {
  assert.match(read("app/App.vue"),/!printTemplateEdited, testId:'print-template-publish'[\s\S]*<template #menu>[\s\S]*#metadata>[\s\S]*print-template-name/);
  assert.match(read("modules/print/PrintTemplateDesigner.vue"), /pt-sidebar[\s\S]*slot name="metadata"[\s\S]*<PrintLayoutEditor/);
  assert.doesNotMatch(read("modules/print/printControls.css"), /100vh - 292px/);
});

test("L5 cancel precedes submit and cannot submit either form", () => {
  for (const file of ["print/PrintTemplateList","purchase/OrderTracking"]) {
    const form=read("modules/"+file+".vue").split("<form").at(-1).split("</form>")[0];
    assert.match(form,/@submit.prevent[\s\S]*<button type="button"[^>]*>取消<\/button>\s*<button[^>]*>确/);
  }
});

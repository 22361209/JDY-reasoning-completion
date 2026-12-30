// Run the frontend scanner in the TAP suite and exercise the same fitting
// function that ResizeObserver calls (no browser or simulated clock needed).
import "../../frontend/src/components/actions/actionBar.test.mjs"
import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { runInNewContext } from "node:vm"
import { defineAction, normalizeActions } from "../../frontend/src/components/actions/actionRegistry.ts"

const read = path => readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")
const bar = read("components/ActionBar.vue")
const fit = runInNewContext(stripTypeScriptTypes(
  bar.slice(bar.indexOf("const critical ="),bar.indexOf("const normalizedActions ="))+"\nfitActions"
))
function visible(actions, widths, available) {
  const {keys}=fit(normalizeActions(actions,false,false,true),widths,available,4,54,0,{desk:true})
  return actions.filter(a=>!keys.has(a.key)).map(a=>a.key)
}

test("打印顶栏反复测量时保留三项，只有真正空间不足才折叠",()=>{
  const css=read("modules/print/printControls.css")
  assert.match(css,/\.pt-settings \.document-command-actions\s*\{[^}]*flex:\s*1 1 (?:0|auto);/)
  assert.doesNotMatch(bar,/host\.clientWidth\s*-\s*1\b/)
  const main=["save","publish","showList"]
  const actions=[...main.map(k=>defineAction(k)),defineAction("cloneTemplate",{menuOnly:true})]
  const widths=new Map([["save",74.5],["publish",48],["showList",74.5],["cloneTemplate",150]])
  const exact=74.5+48+74.5+54+3*4
  for(const space of [635,635,503,406,exact,exact,635]) assert.deepEqual(visible(actions,widths,space),main)
  assert.deepEqual(visible(actions,widths,exact-1),["save","publish"])
  assert.deepEqual(visible(actions,widths,635),main)
})

test("询价窄屏先折导出和辅助操作，最后保留匹配预览",()=>{
  const keys=["matchPreview","pasteText","uploadExcel","drawingPackage","export"]
  const actions=keys.map(k=>defineAction(k))
  const widths=new Map(keys.map(k=>[k,80]))
  assert.deepEqual(visible(actions,widths,416),keys)
  assert.deepEqual(visible(actions,widths,390),keys.slice(0,4))
  assert.deepEqual(visible(actions,widths,140),["matchPreview"])
})

test("更多菜单禁用项透明无框并明确显示不可点击",()=>{
  const css=read("styles/workspace.css").split(".action-bar .command-panel button.app-button:disabled {")[1].split("}")[0]
  for (const rule of ["background: transparent","border: 0","color: #64748b","cursor: not-allowed","opacity: 1"]) assert.ok(css.includes(rule),rule)
})

test("焊接 SOP 桌面计数紧邻动作条之前，新建按钮靠右",()=>{
  const desk=read("modules/production/welding-sop-core/WeldingDesk.vue")
  assert.match(desk,/<span v-if="!mobile" class="uc-pager">[^<]*rows\.length[^<]*<\/span>\s*<ActionBar desk/)
  assert.match(desk,/\.desk-commands > \[data-action="create"\]\)\s*\{\s*order:\s*1;/)
})

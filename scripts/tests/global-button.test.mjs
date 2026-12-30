import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { buttonContract } from "../button-contract.mjs"
import { checkConstitution, cleanSource } from "../ui-constitution-check.mjs"

const source = new URL("../../frontend/src/",import.meta.url)
const read = file => readFileSync(new URL(file,source),"utf8")
const rules = (input,file="New.vue") => checkConstitution(file,input).map(hit => hit.rule)

test("全局按钮存量只减不增，新功能先查组件库，新增标准件或例外须先请示老板批准",()=>{
  const actual = {}, errors = []
  for (const file of readdirSync(source,{recursive:true}).sort()) {
    if (!/\.(?:vue|css|[cm]?[jt]sx?|scss|less|html)$/i.test(file) || file.endsWith(".test.mjs")) continue
    const clean = cleanSource(read(file))
    const counts = buttonContract(file,clean,(rule,m) => errors.push([file,clean.slice(0,m.index).split("\n").length,rule]))
    if (Object.keys(counts).length) actual[file] = counts
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(actual,JSON.parse(read("../../config/button-legacy-baseline.json")),"迁移后请同步下调存量，禁止增加额度")
})

// Also reject increasing the JSON alongside the source. A shallow checkout
// may only have the current snapshot, which is still checked above.
function checkDecrease(current, previous) {
  for (const [file, counts] of Object.entries(current))
    for (const [rule,n] of Object.entries(counts))
      assert.ok(n <= (previous[file]?.[rule] ?? 0),file+" "+rule+" 存量禁止增加")
}
test("存量表禁止新增文件或提高额度",()=>{
  const initial={"old.vue":{"raw-button-tag":2}}
  checkDecrease({"old.vue":{"raw-button-tag":1}},initial)
  assert.throws(()=>checkDecrease({"new.vue":{"raw-button-tag":1}},initial))
  assert.throws(()=>checkDecrease({"old.vue":{"raw-button-tag":3}},initial))
  const cwd = new URL("../../",source)
  if (!existsSync(new URL(".git",cwd))) return
  const path="config/button-legacy-baseline.json"
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"})
  const current=JSON.parse(read("../../"+path))
  const revisions=git("log","-2","--format=%H","--",path).trim().split(/\s+/).filter(Boolean)
  for (const sha of revisions) checkDecrease(current,JSON.parse(git("show",sha+":"+path)))
})

test("raw-button-tag 限定原语和明确工具例外，现有文件也不能增加",()=>{
  for (const input of ['<button\n :disabled="n > 1">确定</button>',"h('button', {})",'document.createElement("button")'])
    assert.deepEqual(rules(input),["raw-button-tag"])
  for (const file of ["components/ui/New.vue","components/EntryRowActions.vue","app/App.vue","modules/quality/DrawingBalloonCanvas.vue"])
    assert.deepEqual(rules("<button/>",file),[])
  const file="components/ActionBar.vue"
  assert.deepEqual(rules(read(file)+"<button/>","frontend/src/"+file),["raw-button-tag"])
  assert.deepEqual(rules("<!-- <button> --> <AppButton/>"),[])
})

test("legacy-button-class 与 hardcoded-button-color 检查样式、动态类和行内色",()=>{
  for (const name of ["uc-btn","erp-settings-button","primary-action","danger-action","qw-primary","mw-primary","sp-danger","kit-link","doc-link","grid-link"])
    assert.deepEqual(rules('<AppButton :class="{\''+name+'\': enabled}"/>'),["legacy-button-class"])
  for (const color of ["#095dbd","#f00","#ba202b","#2563ebff"])
    assert.deepEqual(rules(".dialog button:hover {color:"+color+"}"),["hardcoded-button-color"])
  assert.deepEqual(rules('<AppButton style="background:#00f"/>'),["hardcoded-button-color"])
  assert.deepEqual(rules("<style>.panel { button { &:hover {background:#1263c4} } }</style>"),["hardcoded-button-color"])
  assert.deepEqual(rules(".notice { color:#ba202b } button { color:var(--uc-primary); background:#fff }"),[])
})

test("broken-disabled-style 禁止虚线、低透明度及蓝底禁用",()=>{
  for (const declaration of ["border-style:dashed","outline:1px dashed white","opacity:0.89","opacity:.5","opacity:0","opacity:80%","background: var(--uc-primary)"])
    assert.deepEqual(rules("button:disabled {\n"+declaration+"\n}"),["broken-disabled-style"])
  assert.deepEqual(rules("<style>.panel { button { &:disabled {opacity:.2} } }</style>"),["broken-disabled-style"])
  assert.deepEqual(rules("button:disabled{opacity:.9;background:var(--uc-disabled-bg)}button:not(:disabled){opacity:.5}"),[])
})

test("handwritten-modal-close 和 reversed-dialog-footer 强制标准关闭及取消在前",()=>{
  for (const glyph of ["×","✕"])
    assert.ok(rules('<div role="dialog"><button><span>'+glyph+'</span></button></div>').includes("handwritten-modal-close"))
  for (const label of ["我已保存","取消","关闭"])
    assert.deepEqual(rules('<footer><AppButton variant="danger">删除</AppButton><AppButton>'+label+'</AppButton></footer>'),["reversed-dialog-footer"])
  assert.deepEqual(rules('<dialog><ModalClose/><footer><AppButton>关闭</AppButton><AppButton variant="primary">保存</AppButton></footer></dialog>'),[])
})

test("button-glyph-icon 禁止按钮图标字符，仅豁免打印拖拽柄",()=>{
  for (const glyph of ["⌄","⌃","⧉","⊕","⋮⋮","⚙","🖨️","🔍"])
    assert.ok(rules("<AppButton><span>"+glyph+"</span></AppButton>").includes("button-glyph-icon"))
  assert.deepEqual(rules('<AppButton><ControlIcon name="add"/>新增</AppButton>'),[])
  assert.deepEqual(rules('<button v-bind="handle(columns,i)">⋮⋮</button>',"modules/print/PrintLayoutEditor.vue"),[])
  assert.deepEqual(rules('<button>⋮⋮</button>',"modules/print/PrintLayoutEditor.vue"),["button-glyph-icon"])
})

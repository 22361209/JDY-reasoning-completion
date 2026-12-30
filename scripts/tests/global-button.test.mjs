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

// Check every edge of the file history, including both parents after a merge.
// The first committed manifest is trusted, never the oldest available shallow copy.
const anchor = "2a0046dbca799291e9eb3bc198ae7eb028762dc0"
const path = "config/button-legacy-baseline.json"
const needHistory = "按钮基线历史不足，须完整检出（fetch-depth: 0），包含初始提交 "+anchor
function checkDecrease(current, previous, revision) {
  const total = snapshot=>Object.values(snapshot).flatMap(Object.values).reduce((a,b)=>a+b,0)
  for (const [file, counts] of Object.entries(current)) {
    for (const [rule,n] of Object.entries(counts)) {
      assert.ok(Number.isSafeInteger(n) && n > 0 && n <= (previous[file]?.[rule] ?? 0),
        revision+" "+file+" "+rule+" 存量禁止增加或填入非法额度")
    }
  }
  assert.ok(total(current)<=total(previous),revision+" 存量总额禁止增加")
}

function checkHistory(git, current) {
  assert.equal(git("rev-parse","--is-shallow-repository"),"false",needHistory)
  const history=git("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const snapshots=new Map()
  for (const line of history.split("\n")) {
    const [sha,...parents]=line.split(" ")
    assert.ok(parents.length ? parents.every(key=>snapshots.has(key)) : sha===anchor,needHistory)
    const manifest=JSON.parse(git("show",sha+":"+path))
    for (const parent of parents) checkDecrease(manifest,snapshots.get(parent),parent+" → "+sha)
    snapshots.set(sha,manifest)
  }
  checkDecrease(current,JSON.parse(git("show","HEAD:"+path)),"工作树")
}

test("完整检出逐次校验基线与工作树，浅克隆不可跳过",()=>{
  const cwd=new URL("../../",source)
  assert.ok(existsSync(new URL(".git",cwd)),needHistory)
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trim()
  checkHistory(git,JSON.parse(read("../../"+path)))
})

const budget=n=>({"old.vue":{"raw-button-tag":n}})
function fixture(history, shallow=false) {
  return (command,key)=>{
    if (command==="rev-parse") return String(shallow)
    if (command==="rev-list") return history.map(([line])=>line).join("\n")
    assert.equal(command,"show")
    const sha=key.split(":")[0]
    const [,n]=sha==="HEAD"?history.at(-1):history.find(([line])=>line.split(" ")[0]===sha)
    return JSON.stringify(budget(n))
  }
}
test("基线 2 → 4 → 3 先涨后降、合并时回涨及跨文件转移均拦截",()=>{
  const chain=(a,b,c)=>fixture([[anchor,a],["second "+anchor,b],["third second",c]])
  checkHistory(chain(3,2,2),budget(1))
  assert.throws(()=>checkHistory(chain(2,4,3),budget(3)),/second .*禁止增加/)
  assert.throws(()=>checkHistory(chain(3,2,1),budget(2)),/工作树 .*禁止增加/)
  assert.throws(()=>checkHistory(chain(3,2,1),{"new.vue":{"raw-button-tag":1}}),/new.vue/)
  const merge=fixture([[anchor,3],["left "+anchor,1],["right "+anchor,2],["merge left right",2]])
  assert.throws(()=>checkHistory(merge,budget(2)),/left → merge/)
})
test("浅克隆、缺初始锚点和缺父版本均报告历史不足",()=>{
  for (const git of [fixture([[anchor,2]],true),fixture([]),fixture([["other",2]]),fixture([[anchor,2],["child missing",1]])])
    assert.throws(()=>checkHistory(git,budget(1)),/历史不足.*fetch-depth: 0/)
})

test("raw-button-tag 限定原语和明确工具例外，现有文件也不能增加",()=>{
  for (const input of ['<button\n :disabled="n > 1">确定</button>',"h('button', {})",'document.createElement("button")'])
    assert.deepEqual(rules(input),["raw-button-tag"])
  for (const file of ["components/ui/New.vue","components/ui/AppButton.vue","components/ui/ModalClose.vue",
    "components/EntryRowActions.vue","app/App.vue","modules/quality/DrawingBalloonCanvas.vue",
    "modules/production/welding-sop-core/SopPhoto.vue","modules/print/PrintLayoutEditor.vue","modules/print/PrintTemplateDesigner.vue"])
    assert.deepEqual(rules("<button/>",file),["raw-button-tag"])
  const rotate='<button @click="rotate">旋转</button>'
  assert.deepEqual(rules(rotate,"modules/quality/DrawingBalloonCanvas.vue"),[])
  assert.deepEqual(rules(rotate+rotate,"modules/quality/DrawingBalloonCanvas.vue"),["raw-button-tag"])
  const file="components/ActionBar.vue"
  assert.deepEqual(readdirSync(source,{recursive:true}).filter(name=>name.endsWith("/ActionBar.vue")),[file])
  assert.doesNotMatch(read(file),/<button\b/)
  assert.doesNotMatch(read("styles/workspace.css"),/:where\(button, select\)/)
  assert.deepEqual(rules(read(file)+"<button/>","frontend/src/"+file),["raw-button-tag"])
  assert.deepEqual(rules("<!-- <button> --> <AppButton/>"),[])
})

test("legacy-button-class 与 hardcoded-button-color 检查样式、动态类和行内色",()=>{
  assert.deepEqual(rules('<AppButton class="link danger"/>',"components/ActionBar.vue"),["legacy-button-class"])
  for (const name of ["report-source-link","source-line-link","downstream-doc-link"])
    assert.deepEqual(rules('<AppButton class="'+name+'"/>',"components/ActionBar.vue"),["legacy-button-class"])
  for (const name of ["link","uc-btn","erp-settings-button","primary-action","danger-action","qw-primary","mw-primary","sp-danger","kit-link","doc-link","grid-link","uc-link","sp-link","list-cell-link"])
    assert.deepEqual(rules('<AppButton :class="{\''+name+'\': enabled}"/>'),["legacy-button-class"])
  for (const name of ["link","erp-settings-button","kit-link","doc-link","grid-link","uc-link","sp-link","list-cell-link"])
    assert.deepEqual(rules(".panel ."+name+" {color:inherit}", "components/ActionBar.vue"),["legacy-button-class"])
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
  for (const glyph of ["⌄","⌃","⧉","⊕","⋮⋮","⚙","🖨️","🔍","&#x1F50D;","&#128269;","&#x2304;"])
    assert.ok(rules("<AppButton><span>"+glyph+"</span></AppButton>").includes("button-glyph-icon"))
  assert.deepEqual(rules('<AppButton><ControlIcon name="add"/>新增</AppButton>'),[])
  assert.deepEqual(rules('<button v-bind="handle(t.columns,i)">⋮⋮</button>',"modules/print/PrintLayoutEditor.vue"),[])
  assert.deepEqual(rules('<button>⋮⋮</button>',"modules/print/PrintLayoutEditor.vue"),["raw-button-tag","button-glyph-icon"])
})

test("只检查按钮禁用样式，支持原生、绑定属性与行内样式对象",()=>{
  for (const tag of [
    '<AppButton disabled style="opacity:.5"/>',
    '<button style="border:1px dashed" :disabled="busy"/>',
    '<AppButton :style="{ opacity: 0.5 }" v-bind:disabled="busy"/>',
    '<AppButton :disabled="busy" :style="{ opacity: busy ? .5 : 1 }"/>',
    '<AppButton :loading="busy" :style="{ borderStyle: \'dashed\' }"/>',
    '<app-button disabled style="background:var(--uc-primary)"/>'
  ]) assert.ok(rules(tag).includes("broken-disabled-style"),tag)
  for (const tag of ['<AppButton style="opacity:.5"/>','<AppButton :disabled="false" style="opacity:.5"/>',
    '<input disabled style="opacity:.4"/>','<AppButton disabled style="opacity:.9"/>',
    'input:disabled, textarea[disabled], select:disabled {opacity:.5}',
    '.dialog button:not(:disabled), input:disabled {opacity:.5}',
    'textarea { &:disabled { opacity:.4 } }'])
    assert.deepEqual(rules(tag),[],tag)
  assert.deepEqual(rules(":is(button,input):disabled {opacity:.3}"),["broken-disabled-style"])
  assert.deepEqual(rules("input:disabled, button:disabled {opacity:.5}"),["broken-disabled-style"])
})

test("关闭标签加自绘图标须换 ModalClose，普通图标及文字关闭不误报",()=>{
  for (const button of ['<button aria-label="关闭提示"><svg><path/></svg></button>',
    '<AppButton title="关闭窗口"><ControlIcon name="close"/></AppButton>',
    '<AppButton icon-only icon="close" aria-label="关闭"/>'])
    assert.ok(rules('<div role="dialog">'+button+'</div>').includes("handwritten-modal-close"))
  assert.deepEqual(rules('<dialog><ModalClose/><AppButton>关闭</AppButton><AppButton title="搜索"><svg/></AppButton></dialog>'),[])
  assert.deepEqual(rules('<AppButton title="未关闭，点击查看全部">筛选 ×</AppButton>'),[])
  assert.deepEqual(rules('<nav><AppButton class="tab-close" aria-label="关闭页签"><svg/></AppButton></nav>'),[])
})

test("底栏按容器跟踪嵌套按钮，独立底栏互不串扰",()=>{
  const primary='<div class="footer-left"><AppButton variant="primary">确认</AppButton></div>'
  const cancel='<div class="footer-right"><span><AppButton>取消</AppButton></span></div>'
  for (const tag of ['footer','div class="dialog-actions"']) {
    const footer=content=>"<"+tag+">"+content+"</"+tag.split(" ")[0]+">"
    assert.deepEqual(rules(footer(primary+'<span>提示</span>'+cancel)),["reversed-dialog-footer"])
    assert.deepEqual(rules(footer(cancel+primary)+footer(cancel)),[])
  }
})

test("禁用透明度按条件极性判断，固定禁用或无关条件检查两支",()=>{
  const opacity=(disabled,expr)=>rules('<AppButton '+disabled+' :style="{opacity: '+expr+'}"/>')
  const bad=["broken-disabled-style"]
  assert.deepEqual(opacity(':disabled="!ready"',"ready ? 1 : .5"),bad)
  assert.deepEqual(opacity(':disabled="!ready"',"ready ? .5 : 1"),[])
  assert.deepEqual(opacity('v-bind:disabled="ready"',"!ready ? .5 : 1"),[])
  assert.deepEqual(opacity(':disabled="ready"',"!ready ? 1 : .5"),bad)
  assert.deepEqual(opacity(':disabled="!ready"',"!ready ? 1 : .5"),[])
  assert.deepEqual(opacity('disabled',"ready ? 1 : .5"),bad)
  assert.deepEqual(opacity(':disabled="busy"',"ready ? .5 : 1"),bad)
  assert.deepEqual(opacity(':disabled="busy"',"ready ? .9 : 1"),[])
  for (const expr of ["busy ? .5 : undefined","!busy ? undefined : .5","busy ? .5 : null",
    "((busy ? '0.5' : null))","(!busy ? null : (.5))","busy ? .5 : normalOpacity"])
    assert.deepEqual(opacity(':disabled="busy"',expr),bad,expr)
  for (const expr of ["busy ? undefined : .5","!busy ? .5 : null","((busy ? 1 : '0.5'))"])
    assert.deepEqual(opacity(':disabled="busy"',expr),[],expr)
  assert.deepEqual(opacity(':disabled="!ready"',"(ready ? .5 : 1)"),[])
  assert.deepEqual(opacity(':disabled="!ready"',"((ready ? .5 : 1))"),[])
  assert.deepEqual(opacity(':disabled="!ready"',"((ready) ? (.5) : (1))"),[])
  assert.deepEqual(opacity('disabled',"((ready ? undefined : .5))"),bad)
  assert.deepEqual(rules(`<AppButton :disabled="busy" :style='{opacity: busy ? "0.5" : undefined}'/>`),bad)
  assert.deepEqual(rules(`<AppButton :disabled="busy" :style='{opacity: busy ? null : "0.5"}'/>`),[])
})

test("提示、工作台和抽屉图标关闭均复用 ModalClose，仅排除页签关闭",()=>{
  for (const wrapper of ['role="status"','class="feedback-toast"','class="workbench"','class="drawer"']) {
    for (const tag of ["button","AppButton"]) {
      const panel='<div '+wrapper+'><'+tag+' title="关闭面板"><svg><path/></svg></'+tag+'></div>'
      assert.ok(rules(panel).includes("handwritten-modal-close"))
    }
  }
  assert.ok(rules('<AppButton aria-label="关闭提示"><svg/></AppButton>').includes("handwritten-modal-close"))
  assert.deepEqual(rules('<AppButton aria-label="关闭提示" class="not-tab-close"><svg/></AppButton>'),["handwritten-modal-close"])
  assert.deepEqual(rules('<div role="status"><ModalClose aria-label="关闭提示"/></div>'),[])
  assert.deepEqual(rules('<AppButton class="tab-close" aria-label="关闭页签"><svg/></AppButton>'),[])
})

test("命名图标实体和同义别名不能绕过字符检查，正文实体不误报",()=>{
  for (const entity of ["&phone;","&clubsuit;","&hearts;","&CirclePlus;","&oplus;","&vellip;&vellip;","&boxbox;","&nearr;"])
    assert.deepEqual(rules("<AppButton>"+entity+"</AppButton>"),["button-glyph-icon"],entity)
  assert.deepEqual(rules("<AppButton>价格&nbsp;&amp;数量 &lt; 5 &amp;phone;</AppButton>"),[])
})

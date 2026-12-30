import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { checkOverlay, overlayInventory } from "../overlay-contract.mjs"
import { onlyRemovals } from "../search-contract.mjs"

const cwd=new URL("../../",import.meta.url)
const path="config/overlay-baseline.json"
const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"})
const initial="0e9fc3eb57e32618595acc8eb8b3697323c75695fbd1cf18a232932821db3893"

function ratchet(snapshot,parents) {
  if (!parents.length) assert.equal(createHash("sha256").update(snapshot).digest("hex"),initial,"弹窗存量起点被改写")
  const current=JSON.parse(snapshot)
  for (const parent of parents) assert.ok(parent && onlyRemovals(current,parent),"禁止新增、替换或恢复弹层与提示例外")
  return current
}

test("全站弹窗与提示只减不增，逐个核验 Git 历史及合并双亲",()=>{
  const {errors,baseline}=overlayInventory()
  assert.deepEqual(errors,[])
  assert.equal(git("rev-parse","--is-shallow-repository").trim(),"false","请完整检出，fetch-depth: 0")
  const history=git("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const states=new Map()
  for (const line of history.trim().split("\n").filter(Boolean)) {
    const [id,...parents]=line.split(" ")
    states.set(id,ratchet(git("show",id+":"+path),parents.map(key=>states.get(key))))
  }
  const previous=states.size?[JSON.parse(git("show","HEAD:"+path))]:[]
  assert.deepEqual(baseline,ratchet(readFileSync(new URL(path,cwd),"utf8"),previous))
})

const hits=(text,file="Page.vue")=>checkOverlay(file,text).map(hit=>hit.rule)
test("native-browser-dialog 拒绝全局、简写与可选调用，允许本地方法",()=>{
  for (const name of ["confirm","prompt","alert"]) {
    for (const call of [name,"window."+name,"globalThis?."+name,"window['"+name+"']","window . "+name+"?."])
      assert.deepEqual(hits(call+"('继续？')"),["native-browser-dialog"])
  }
  assert.deepEqual(hits("appFeedback.confirm({message}); function confirm() {}; // x"),[])
  assert.deepEqual(hits("/*window.alert()*/\n//prompt()"),[])
})
test("unsafe-backdrop-close 检查遮罩内输入框，允许只读预览和托管关闭",()=>{
  for (const field of ["input","select","textarea","form","AppInput"]) {
    assert.ok(hits('<div @click.self="close"><div></div><'+field+'/></div>').includes("unsafe-backdrop-close"))
    assert.ok(hits('<div v-on:click.stop.self="close"><'+field+'/></div>').includes("unsafe-backdrop-close"))
  }
  assert.deepEqual(hits('<div @click.self="close"><img /></div><input>'),[])
  assert.deepEqual(hits('<AppDialog :dirty="changed"><AppInput/></AppDialog>'),[])
})
test("raw-modal-markup 只允许共享壳新增原生弹窗",()=>{
  for (const tag of ["<dialog open>",'<div role="dialog">',"<div class='custom-backdrop'>",'<div :class="{\'modal-mask\':true}">'])
    assert.deepEqual(hits(tag),["raw-modal-markup"])
  assert.deepEqual(hits("<dialog>","components/ui/AppDialog.vue"),[])
  assert.deepEqual(hits("<AppDrawer/><AppDialog/><DialogFooter/>"),[])
})
test("raw-z-index-number 捕获样式表和行内裸层级，允许局部值与令牌",()=>{
  for (const source of ["z-index:10;","z-index: 5200!important","zIndex: '0300'"])
    assert.deepEqual(hits(source),["raw-z-index-number"])
  assert.deepEqual(hits("z-index:9;z-index:var(--z-header);z-index:-10;"),[])
})
test("layout-shift-feedback 属性顺序、换行和消息角色均覆盖",()=>{
  for (const tag of ['<p v-if="a" class="form-error">',"<div class='form-message'\n v-if='b'>",
    '<p role="alert" v-else-if="a">','<div v-if="count > 0" class="error-bar">','<p v-if="error">'])
    assert.deepEqual(hits(tag),["layout-shift-feedback"])
  assert.deepEqual(hits('<div v-if="items.length" popover="manual" role="status">'),[])
  assert.deepEqual(hits('<AppInlineNotice v-if="error"/><FeedbackToast :message="error"/><div class="notice">'),[])
})
test("历史例外不能增补、换文件、重复、改写或从合并另一侧恢复",()=>{
  const parent={"A.vue":["one","two"]}, reduced={"A.vue":["two"]}
  assert.deepEqual(ratchet(JSON.stringify(reduced),[parent]),reduced)
  for (const bad of [parent,{"B.vue":["two"]},{"A.vue":["two","two"]},{"A.vue":["new"]}])
    assert.throws(()=>ratchet(JSON.stringify(bad),[parent,reduced]))
  assert.throws(()=>ratchet("{}",[]))
})

test("词法检测全局别名、解构、指针遮罩和 v-show，忽略注释与字符串",()=>{
  for(const code of ["const ask=window.confirm;ask('删除')","const ask=prompt; ask?.('原因')",
    "const tell=globalThis.alert.bind(window);tell('错误')","const {confirm:ask}=window; ask()",
    "let ask=window['confirm']; ask.call(window)","const yes=window.confirm;const ask=yes;ask()",
    '<button @click="window.confirm(promptText)">'])
    assert.ok(hits(code).includes("native-browser-dialog"),code)
  for(const code of ["const info='confirm()'; // prompt()", "const msg=\"window.alert()\"",
    "/* window.confirm() */const ok=true // confirm()", "const help=\x60请使用 confirm()\x60",
    '<button title="confirm()">','const ask=feedback.confirm;ask()'])
    assert.deepEqual(hits(code),[],code)
  for(const field of ["AppInput","AppReferenceInput","CustomNumberInput","ReferencePicker"])
    assert.ok(hits('<section @pointerdown.self="close"><'+field+'/></section>').includes("unsafe-backdrop-close"))
  assert.deepEqual(hits('<section @pointerdown.self="close"><img /></section>'),[])
  assert.deepEqual(hits('<div v-show="error" role="alert">'),["layout-shift-feedback"])
  assert.deepEqual(hits('<AppInlineNotice v-show="error"/>'),[])
})

test("跨 Vue 脚本与模板解析全局对话框别名，文件间隔离",()=>{
  const template='<template><button @click="ask()">继续</button></template>'
  for(const script of ["const ask=window.confirm","const {alert:ask}=globalThis","const ask=self.prompt"]){
    const setup="<script setup>"+script+"</script>"
    for(const sfc of [template+setup,setup+template])
      assert.deepEqual(hits(sfc),["native-browser-dialog"])
  }
  assert.deepEqual(hits(template+"<script setup>const ask=feedback.confirm</script>"),[])
  assert.deepEqual(hits(template),[])
})

import { permissionModules } from "./permission-fixture.mjs"
import * as dateFormat from "../../frontend/src/shared/ui-constitution/dateFormat.ts"
import * as registry from "../../frontend/src/components/actions/actionRegistry.ts"
import test from "node:test"
import * as statusRegistry from "../../frontend/src/shared/standards/status/statusRegistry.ts"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import * as model from "../../frontend/src/modules/production/welding-sop-core/weldingSopModel.ts"
import {
  clampPoint, cloneDraft, copy, dirty, inspectionTemplate, linkedParts, photoCount, renumber, reorder,
  toInspectionChecklist, validate
} from "../../frontend/src/modules/production/welding-sop-core/weldingSopModel.ts"

const parts = [{ childProductCode: "A" }, { childProductCode: "B" }, { childProductCode: "A" }]
function sample() {
  return {
    productCode: "W", productName: "焊管", version: 2, status: "DRAFT", changeReason: "修改定位",
    fixtureCode: "F", fixturePhotos: [{ photoId: "one", markers: [{ x: 0, y: 1, childCode: "A" }] }],
    steps: ["定位","翻面","满焊"].map((title,i) => ({ order: i+1, title, keyPoints: "对称", hint: "", photoId: null })),
    finishedPhotoId: "two",
    surfaceRequirements: ["管口","侧面"].map((location,i) => ({
      bubble: i+1, location, type: "GRIND_FLUSH", detail: "", x: .2, y: .8
    })),
    inspectionItems: inspectionTemplate()
  }
}

test("草稿与发布校验、版本和只读保护", () => {
  const s = sample()
  assert.equal(validate(s, parts, true), "")
  for (const patch of [{ fixtureCode: "　" }, { version: 0 }, { steps: [] }, { inspectionItems: [] }, { changeReason: " " }])
    assert.ok(validate({ ...s, ...patch }, parts, true))
  assert.equal(validate({ ...s, steps: [], inspectionItems: [], changeReason: "" }, parts), "")
  assert.equal(validate({ ...s, version: 1, changeReason: "" }, parts, true), "")
  for (const status of ["PUBLISHED","OBSOLETE"]) {
    const locked = { ...s, status }
    assert.ok(validate(locked, parts))
    assert.throws(() => reorder(locked, "steps", 1, 0))
  }
  for (const status of ["DRAFT","OBSOLETE"]) {
    assert.throws(() => cloneDraft({ ...s, status }))
    assert.throws(() => toInspectionChecklist({ ...s, status }))
  }
  const v3 = cloneDraft({ ...s, status: "PUBLISHED" })
  assert.equal(v3.version, 3)
  assert.equal(v3.status, "DRAFT")
  assert.equal(v3.changeReason, "")
  v3.steps[0].title = "新步骤"
  assert.equal(s.steps[0].title, "定位")
})

test("重复、跳号、空值、错误枚举及悬空气泡均拒绝", () => {
  for (const [key, field, values] of [
    ["steps","order",[0,2,9]], ["steps","title",[""]], ["steps","keyPoints",[" "]],
    ["surfaceRequirements","bubble",[2,3]], ["surfaceRequirements","type",["OTHER","bad"]],
    ["surfaceRequirements","x",[-.1,1.2,NaN]], ["inspectionItems","order",[2,7]],
    ["inspectionItems","method",[" "]], ["inspectionItems","category",["bad"]],
    ["inspectionItems","surfaceBubble",[0,3,.5]]
  ]) for (const value of values) {
    const s = sample()
    s[key][0][field] = value
    assert.ok(validate(s, parts), key+"."+field)
  }
})

test("标点与物料联动，坐标只在输入时钳位，照片总数设限", () => {
  const s = sample()
  assert.deepEqual(clampPoint(-.1, 1.2), { x: 0, y: 1 })
  assert.throws(() => clampPoint(NaN, 0))
  assert.deepEqual(linkedParts(parts,"A"), [parts[0],parts[2]])
  assert.ok(validate(s, []))
  s.fixturePhotos[0].markers[0].y = 1.2
  assert.ok(validate(s, parts))
  s.fixturePhotos = Array(6).fill({ photoId: "p", markers: [] })
  assert.equal(photoCount(s), 7)
  assert.ok(validate(s, parts))
})

test("调序和删除保持引用、编号、原始快照与脏态", () => {
  const s = sample()
  s.inspectionItems[0].surfaceBubble = 1
  const moved = reorder(s,"surfaceRequirements",0,1)
  assert.equal(moved.inspectionItems[0].surfaceBubble, 2)
  assert.equal(moved.surfaceRequirements[1].location, "管口")
  assert.throws(() => reorder(moved,"surfaceRequirements",1,null))
  assert.equal(reorder(moved,"surfaceRequirements",0,null).inspectionItems[0].surfaceBubble, 1)
  assert.deepEqual(reorder(s,"steps",0,2).steps.map(x => x.title), ["翻面","满焊","定位"])
  assert.deepEqual(reorder(s,"steps",1,null).steps.map(x => x.order), [1,2])
  assert.deepEqual(renumber([{ order: 5 }]), [{ order: 1 }])
  assert.throws(() => reorder(s,"steps",-1,0))
  assert.equal(s.inspectionItems[0].surfaceBubble, 1)
  assert.equal(dirty(s, copy(s)), false)
  assert.equal(dirty(s, moved), true)
  assert.equal(dirty(s, reorder(moved,"surfaceRequirements",1,0)), false)
})

test("定性投影按调整后顺序保留方法、类别与原图引用", () => {
  const s = reorder(sample(),"inspectionItems",2,0)
  s.inspectionItems[0].surfaceBubble = 2
  s.status = "PUBLISHED"
  assert.deepEqual(toInspectionChecklist(s), s.inspectionItems.map((item,i) => ({
    ...item, order: i+1, id: "weld-2-"+(i+1), bubble: i+1, samples: 1, kind: "QUALITATIVE"
  })))
})

test("独立组件采用品牌蓝主钮和红色发布确认，明文 HTTP 不裸调安全上下文接口", () => {
  const dir = new URL("../../frontend/src/modules/production/welding-sop-core/", import.meta.url)
  const source = readdirSync(dir).map(name => readFileSync(new URL(name,dir),"utf8")).join("\n")
  assert.doesNotMatch(source,/\bcrypto\s*\??\.\s*(randomUUID|subtle)|\bgreen\b|--(?:uc-success|erp-color-success)|variant="create"/i)
  assert.match(source,/--uc-primary,#095dbd/)
  const read = file => readFileSync(new URL(file,dir),"utf8")
  assert.match(read("WeldingSopEditor.vue"),/defineAction\('publishConfirm', .*visible: confirming, enabled: !busy/)
  assert.match(read("../../../components/ActionBar.vue"),/const critical = new Set.*"publishConfirm"/)
  assert.match(read("WeldingSopEditor.vue"),/defineAction\('save'[^]*defineAction\('cloneDraft'/)
  for(const [file,count] of [["WeldingSopEditor.vue",0],["WeldingSopViewer.vue",1]]) {
    const buttons=read(file).match(/<button\b[^>]*\bclass="primary"[^>]*>/g) ?? []
    assert.equal(buttons.length,count)
    for(const button of buttons) assert.match(button,/\sdata-kind="primary"/)
  }
  const hover=read("welding.css").match(/\.primary:enabled:hover\s*\{([^}]+)\}/)?.[1] ?? ""
  assert.match(hover,/\bbackground:\s*var\(--erp-color-primary-hover\)/i)
  assert.match(hover,/(?:^|;)\s*color:\s*#fff\b/i)
  assert.match(read("../../../styles/workspace.css"),/\.content-area[^{]*button:not\([^{}]*\[data-kind="primary"\][^{}]*\):hover\s*\{/)

  for (const [,hex] of source.matchAll(/#([\da-f]{6})\b/ig)) {
    const [r,g,b] = hex.match(/../g).map(x => parseInt(x,16))
    assert.ok(g <= Math.max(r,b), hex)
  }
})

// Exercise the real SFC watchers and event handlers without a DOM or backend.
const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url))
const vue = frontend("vue")
const { parse, compileScript } = frontend("vue/compiler-sfc")
const ts = frontend("typescript")
import * as apiModule from "../../frontend/src/modules/production/welding-sop-core/weldingApi.ts"
import * as overlay from "../../frontend/src/modules/workspace/overlayStack.ts"
import { readWithin } from "../../frontend/src/services/readWithin.ts"

function setup(t, filename, initial, overrides = {}) {
  const url = new URL("../../frontend/src/modules/production/welding-sop-core/" + filename, import.meta.url)
  const { descriptor } = parse(readFileSync(url, "utf8"), { filename })
  const script = compileScript(descriptor, { id: "sop" })
  const { outputText } = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  })
  const unmount = []
  const modules = {
    ...permissionModules(overrides["../../../stores/session"]?.useSessionStore),
    "../../../components/ActionBar.vue": {}, "../../../components/actions/actionRegistry": registry,
    "../../../shared/standards/status/statusRegistry":statusRegistry,
    "../../../components/ui/StatusBadge.vue":{}, "../../../components/ui/AppEmpty.vue":{}, "../../../shared/ui-constitution/dateFormat":dateFormat,
    "../../../components/ui/AppSearchTagInput.vue":{}, "../../../components/ui/AppSearchEmpty.vue":{},
    "./weldingApi": apiModule, "../../workspace/overlayStack": overlay,
    "../../../services/readWithin": { readWithin },
    vue: { ...vue, onMounted() {}, onBeforeUnmount(fn) { unmount.push(fn) } }, "./weldingSopModel": model,
    "../../quality/photoCompressor": { compressPhoto: async file => file, photoLimit: 6 },
    "../../../components/ActionConfirm.vue": {}, "../../../components/FeedbackToast.vue": {}, "../../../components/table/TableCore.vue": {},
    "../../../components/table/SortButton.vue": {}, "./WeldingSopEditor.vue": {}, "./WeldingSopViewer.vue": {},
    "./SopPhoto.vue": {}, "./SopOrder.vue": {}, ...overrides
  }
  const exports = {}
  Function("exports", "require", outputText)(exports, name => modules[name])
  const props = vue.reactive(initial)
  const events = []
  const scope = vue.effectScope()
  function destroy() {
    unmount.splice(0).forEach(fn => fn())
    scope.stop()
  }
  t.after(() => scope.stop())
  const state = scope.run(() => exports.default.setup(props, { expose() {}, emit: (...args) => events.push(args) }))
  return { state, props, events, destroy, template: descriptor.template.content }
}

test("同上下文刷新引用不丢脏稿，错误版回执不清脏，真实冲突须显式重载", async t => {
  const { state, props } = setup(t, "WeldingSopEditor.vue", {
    sop: sample(), parts, contextKey: "A", commit: async () => ({ version: 3 })
  })
  state.draft.value.steps[0].title = "保留工艺修改"
  props.sop = copy(props.sop)
  assert.equal(state.draft.value.steps[0].title, "保留工艺修改")
  assert.equal(state.disabled.value, false)
  state.submit("save")
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.changed.value, true)
  props.commit = async () => undefined
  state.submit("save")
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.changed.value, true)
  props.commit = async () => ({ version: 2 })
  state.submit("save")
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.changed.value, false)
  state.draft.value.fixtureCode = "未保存"
  props.sop = { ...sample(), version: 3 }
  assert.equal(state.draft.value.fixtureCode, "未保存")
  assert.equal(state.conflict.value, true)
  state.reload()
  assert.equal(state.draft.value.version, 3)
  assert.equal(state.changed.value, false)
})

test("保存、上传和发布确认时图片点击、装夹图及成品图打点均被拦截", async t => {
  const photo = setup(t, "SopPhoto.vue", { disabled: true, editable: true })
  const click = { clientX: 1, clientY: 99, currentTarget: {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 })
  } }
  photo.state.mark(click)
  photo.state.select(0)
  assert.deepEqual(photo.events, [])
  photo.props.disabled = false
  photo.state.mark(click)
  assert.deepEqual(photo.events, [["mark", { x: .01, y: .99 }]])
  const { state, template } = setup(t, "WeldingSopEditor.vue", {
    sop: sample(), parts, contextKey: "A", commit: async () => ({ version: 2 }), upload: async () => "photo"
  })
  assert.equal(template.match(/<SopPhoto[^>]*:disabled="disabled"/g)?.length, 2)
  state.child.value = "A"
  const mark = () => {
    state.markFixture(0, { x: .01, y: .99 })
    state.markSurface({ x: .99, y: .01 })
  }
  for (const start of [
    () => state.submit("save"),
    () => state.upload({ target: { files: [{ size: 500 }] } }, "fixture"),
    () => state.submit("publish")
  ]) {
    start()
    assert.equal(state.disabled.value, true)
    const before = copy(state.draft.value)
    mark()
    assert.deepEqual(copy(state.draft.value), before)
    await new Promise(resolve => setImmediate(resolve))
  }
  state.confirming.value = false
  mark()
  assert.equal(state.draft.value.fixturePhotos[0].markers.length, 2)
  assert.equal(state.draft.value.surfaceRequirements.length, 3)
})

test("气泡锚点从边界到中心按真实百分比定位，缩放不改变归一化位置", t => {
  const { state, template } = setup(t, "SopPhoto.vue", {})
  assert.match(template, /:style="anchor\(p\)"/)
  for (const x of [0, .01, .5, .99, 1]) {
    const y = 1-x
    const style = state.anchor({ x, y })
    for (const size of [240, 960, 1800]) {
      assert.ok(Math.abs(parseFloat(style.left) * size / 100 - x * size) < 1e-9)
      assert.ok(Math.abs(parseFloat(style.top) * size / 100 - y * size) < 1e-9)
    }
  }
})

import { documentSession, weldingApi } from "../../frontend/src/modules/production/welding-sop-core/weldingApi.ts"

test("实物图计入六张上限且必须匹配当前子件", () => {
  const s = sample()
  s.childPhotos = {A:"a",B:"b"}
  assert.equal(photoCount(s),4)
  assert.equal(validate(s,parts),"")
  assert.match(validate(s,[parts[0]]),/子件图/)
  s.steps.forEach(step=>step.photoId=String(step.order))
  assert.match(validate(s,parts),/六张/)
})

test("断网重试复用请求号，落库后递增 CAS 并停止重传私图", async () => {
  const calls = []
  const api = {async submit(product,action,body) {
    calls.push({product,action,body})
    if (calls.length===1) throw new Error("断网")
    return {version:1,revision:body.expectedVersion+1,published:action==="publish"}
  }}
  const doc = documentSession(api,{productId:"P",revision:0,bomRevision:"abc",version:1,status:"DRAFT"})
  const {signal}=new AbortController()
  const photo = await doc.upload(new Blob(["fixture"],{type:"image/jpeg"}),signal)
  doc.sop.childPhotos.A=photo
  await assert.rejects(doc.commit("save",doc.sop,signal),/断网/)
  await doc.commit("save",doc.sop,signal)
  await doc.commit("publish",doc.sop,signal)
  assert.deepEqual(calls[0],calls[1])
  assert.equal(calls[0].body.uploads[photo].data,"Zml4dHVyZQ==")
  assert.notEqual(calls[2].body.requestId,calls[1].body.requestId)
  assert.equal(calls[2].body.expectedVersion,1)
  assert.deepEqual(calls[2].body.uploads,{})
})

test("会话切换后拒绝迟到响应及新请求", async t => {
  const scope=new AbortController()
  let count=0
  t.mock.method(globalThis,"fetch",async (_,options)=>{
    count++
    assert.equal(options.headers["X-Account-Set-Id"],"A")
    assert.equal(options.cache,"no-store")
    scope.abort()
    return new Response("[]")
  })
  const api=weldingApi("A",scope.signal)
  await assert.rejects(api.list("",true,false),{name:"AbortError"})
  await assert.rejects(api.detail("P",true),{name:"AbortError"})
  assert.equal(count,1)
})

const tick = () => new Promise(resolve=>setImmediate(resolve))
function browser(t) {
  const listeners = new Map(), calls = []
  const previous = {window:globalThis.window,document:globalThis.document,HTMLElement:globalThis.HTMLElement}
  globalThis.HTMLElement=class {}
  const surface = {
    hidden:false, querySelector:()=>null, querySelectorAll:()=>[],
    addEventListener(key,fn) { calls.push("add "+key); listeners.set(key,fn) },
    removeEventListener(key,fn) { if(listeners.get(key)===fn) { calls.push("remove "+key); listeners.delete(key) } }
  }
  globalThis.window=globalThis.document=surface
  t.after(()=>{for(const [name,value] of Object.entries(previous)) {
    if(value===undefined) delete globalThis[name]
    else globalThis[name]=value
  }})
  const permissions=vue.ref(["view","manage","publish"])
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("U"),
    hasPermission:key=>permissions.value.includes(key.split(".").at(-1))}
  const modules={"../../../stores/session":{useSessionStore:()=>session}}
  const desk=(props={})=>setup(t,"WeldingDesk.vue",{active:true,...props},modules)
  const escape=()=>listeners.get("keydown")?.({key:"Escape",preventDefault(){},stopImmediatePropagation(){}})
  return {calls,listeners,escape,session,permissions,desk,modules}
}
function response(code="CP-001",childPhotos={}) {
  return new Response(JSON.stringify({productId:"P",productCode:code,version:1,status:"PUBLISHED",
    parts:[],revision:1,document:{content:{fixturePhotos:[],steps:[]},childPhotos}}))
}

test("直达按完整物料编码查询，链接随查看权限撤销，绕开模糊列表",async t=>{
  const {permissions,desk,modules}=browser(t)
  const code="A +/中文#9",encoded=encodeURIComponent(code)
  const link=setup(t,"WeldingLink.vue",{code:""},modules)
  assert.equal(link.state.href.value,"")
  link.props.code=code
  const form=file=>readFileSync(new URL("../../frontend/src/modules/production/"+file,import.meta.url),"utf8")
  assert.match(form("bom/BomForm.vue"),/<WeldingLink\s+v-if="form\.id && !dirty"\s+:code="form\.productCode"/)
  assert.match(form("production-task/ProductionTaskForm.vue"),
    /<WeldingLink\s+v-if="form\.billNo && !dirty"\s+:code="form\.parentGrid \? selected\?\.code : productInfo\.productCode"/)
  assert.equal(link.state.href.value,"#welding-sop?code="+encoded)
  const calls=[]
  t.mock.method(globalThis,"fetch",async path=>{ calls.push(path); return response(code) })
  const work=desk({mobile:true,initialCode:code})
  await tick()
  assert.deepEqual(calls,["/api/production/welding-sops/current?productCode="+encoded])
  assert.equal(work.state.opened.value.sop.productCode,code)
  permissions.value=["manage"]
  assert.equal(link.state.href.value,"")
  assert.equal(work.state.opened.value,undefined)
  work.destroy()
})

test("读中切离、恢复、重查、返回会取消旧请求，迟到值不覆盖新结果",async t=>{
  const {desk,session}=browser(t), requests=[]
  const created=[],revoked=[]
  t.mock.method(URL,"createObjectURL",blob=>{
    assert.ok(blob instanceof Blob)
    const url="blob:fixture-"+created.length
    created.push(url)
    return url
  })
  t.mock.method(URL,"revokeObjectURL",url=>revoked.push(url))
  t.mock.method(globalThis,"fetch",(path,{signal})=>new Promise(resolve=>requests.push({path,signal,resolve})))
  const {state,props,destroy}=desk({mobile:true,initialCode:"X"})
  assert.equal(state.reading.value,true)
  assert.equal(state.writeBusy.value,false)
  props.active=false
  assert.equal(requests[0].signal.aborted,true)
  props.active=true
  assert.match(requests[1].path,/current\?productCode=X/)
  requests[1].resolve(response("X"))
  await tick()
  props.active=false
  props.active=true
  assert.match(requests[2].path,/current\?productCode=X/)
  state.back()
  assert.equal(requests[2].signal.aborted,true)
  state.search.value="新结果"
  const latest=state.list()
  assert.equal(requests[3].signal.aborted,true)
  requests[4].resolve(new Response('[{"productCode":"新结果"}]'))
  await latest
  for(const r of requests.slice(0,4)) r.resolve(response("过期"))
  await tick()
  assert.equal(state.rows.value[0].productCode,"新结果")
  assert.equal(state.opened.value,undefined)
  assert.equal(state.reading.value,false)

  async function loadPhoto(target) {
    const read=target.choose({productId:"P",productCode:"X"},false)
    requests.at(-1).resolve(response("X",{A:"photo"}))
    await tick()
    assert.match(requests.at(-1).path,/photos\/photo/)
    requests.at(-1).resolve(new Response("image"))
    await read
    assert.equal(target.images.value.photo,created.at(-1))
    assert.equal(created.length,revoked.length+1)
  }
  await loadPhoto(state)
  props.active=false
  assert.deepEqual(revoked,created)
  props.active=true
  requests.at(-1).resolve(response("X",{A:"first",B:"late"}))
  await tick()
  requests.at(-1).resolve(new Response("first"))
  await tick()
  const late=requests.at(-1)
  assert.match(late.path,/photos\/late/)
  state.back()
  assert.equal(late.signal.aborted,true)
  late.resolve(new Response("late"))
  await tick()
  assert.deepEqual(created,["blob:fixture-0"])
  assert.deepEqual(state.images.value,{})
  await loadPhoto(state)
  state.back()
  assert.deepEqual(revoked,created)
  await loadPhoto(state)
  destroy()
  assert.deepEqual(revoked,created)
  const switched=desk()
  await loadPhoto(switched.state)
  session.accountSetId.value="B"
  assert.deepEqual(revoked,created)
  switched.destroy()
  assert.equal(revoked.length,4)
})

test("相同账号刷新及无关权限变动保留草稿，写时阻断返回，销毁复位",async t=>{
  const {desk,permissions,session}=browser(t)
  t.mock.method(globalThis,"fetch",async()=>response())
  const {state,props,events,destroy}=desk()
  await state.choose({productId:"P"},true)
  state.dirty.value=true
  const doc=state.opened.value
  const key=apiModule.weldingIdentity(session)
  props.active=false
  permissions.value=["unrelated","manage","publish","view"]
  props.active=true
  assert.equal(apiModule.weldingIdentity(session),key)
  assert.equal(state.opened.value,doc)
  assert.equal(state.dirty.value,true)
  state.editorBusy.value=true
  state.back()
  assert.equal(state.discardVisible.value,false)
  assert.equal(state.opened.value,doc)
  state.writing.value=true
  destroy()
  assert.equal(state.writeBusy.value,false)
  assert.equal(state.opened.value,undefined)
  assert.deepEqual(events.slice(-2),[["dirty",false],["writing",false]])
  await assert.rejects(state.upload(new Blob(),new AbortController().signal),{name:"AbortError"})
  await assert.rejects(state.commit("save",sample(),new AbortController().signal),{name:"AbortError"})
})

test("放弃弹窗先入栈再打开，Esc、异常与卸载均关闭后释放",async t=>{
  const {desk,calls,escape,listeners}=browser(t)
  const {state,destroy,template}=desk({active:false})
  assert.match(template,/<dialog\b[^>]*\s@cancel\.prevent(?=\s|>)/)
  assert.doesNotMatch(template,/@cancel\.prevent\s*=/)
  const dialog=vue.markRaw({open:false,querySelector:()=>null,showModal(){calls.push("show");this.open=true},
    close(){calls.push("close");this.open=false}})
  state.discard.value=dialog
  state.dirty.value=true
  state.back()
  await vue.nextTick()
  assert.deepEqual(calls.slice(-2),["add keydown","show"])
  listeners.get("keydown")({key:"Escape",isComposing:true})
  assert.equal(dialog.open,true)
  escape()
  assert.deepEqual(calls.slice(-2),["close","remove keydown"])
  await vue.nextTick()
  const show=dialog.showModal
  dialog.showModal=()=>{throw new Error("failed")}
  state.back()
  await vue.nextTick()
  assert.equal(listeners.has("keydown"),false)
  dialog.showModal=show
  state.back()
  await vue.nextTick()
  destroy()
  assert.deepEqual(calls.filter(x=>x!=="remove visibilitychange").slice(-2),["close","remove keydown"])
})

test("全屏仅由顶层 Escape 关闭并在卸载后移除监听",async t=>{
  const {escape,listeners}=browser(t)
  const {state,destroy,template}=setup(t,"WeldingSopViewer.vue",{sop:{...sample(),status:"PUBLISHED"},parts})
  assert.doesNotMatch(template,/@keydown\.esc\b/)
  state.expanded.value=true
  await vue.nextTick()
  const pop=overlay.pushOverlay(()=>pop())
  escape()
  assert.equal(state.expanded.value,true)
  escape()
  await vue.nextTick()
  assert.equal(state.expanded.value,false)
  assert.equal(listeners.has("keydown"),false)
  state.expanded.value=true
  await vue.nextTick()
  destroy()
  assert.equal(listeners.has("keydown"),false)
})

test("仅 409 与 true 组合锁定账套，其他业务错误可区分",async t=>{
  const api=weldingApi("A",new AbortController().signal)
  const queue=[]
  t.mock.method(globalThis,"fetch",async()=>queue.shift())
  for(const [status,flag,reason] of [[403,"true",/无权/],[409,"false",/版本/],[413,"",/过大/],
    [503,"",/私图/],[400,"",/长边/],[409,"true",apiModule.AccountConflict]]) {
    queue.push(new Response('{"message":"长边超限"}',{status,headers:{"X-Account-Conflict":flag}}))
    await assert.rejects(api.detail("P",true),reason)
  }
  let attempts=0
  const {state}=setup(t,"WeldingSopEditor.vue",{sop:sample(),parts,commit:async()=>{
    if(++attempts===1) throw new Error("图片压缩失败")
    throw new apiModule.AccountConflict()
  }})
  state.submit("save")
  await tick()
  assert.equal(state.message.value,"图片压缩失败")
  state.submit("save")
  await tick()
  assert.match(state.message.value,/账套已切换/)
  assert.equal(state.disabled.value,true)
  state.submit("save")
  assert.equal(attempts,2)
})

test("15 秒只中止读取，切换上下文前后的上传和提交均核验信号",async t=>{
  const {desk}=browser(t)
  t.mock.timers.enable({apis:["setTimeout"]})
  let signal
  t.mock.method(globalThis,"fetch",(_,options)=>{
    signal=options.signal
    return new Promise(()=>{})
  })
  const {state,destroy}=desk()
  t.mock.timers.tick(14999)
  assert.equal(signal.aborted,false)
  t.mock.timers.tick(1)
  await tick()
  assert.equal(signal.aborted,true)
  assert.match(state.error.value,/超时/)
  assert.equal(state.reading.value,false)
  const aborted=new AbortController()
  aborted.abort()
  const blob={arrayBuffer(){assert.fail("aborted upload must not access bytes")}}
  await assert.rejects(state.upload(blob,aborted.signal),{name:"AbortError"})
  await assert.rejects(state.commit("save",sample(),aborted.signal),{name:"AbortError"})
  const life=new AbortController()
  state.opened.value={upload:async()=>{ life.abort();return "late" }}
  await assert.rejects(state.upload(blob,life.signal),{name:"AbortError"})
  assert.deepEqual(state.images.value,{})
  const write=new AbortController()
  let resolve
  state.opened.value={commit:()=>new Promise(done=>{resolve=done})}
  const saving=state.commit("save",sample(),write.signal)
  t.mock.timers.tick(16000)
  assert.equal(state.writeBusy.value,true)
  assert.equal(write.signal.aborted,false)
  destroy()
  resolve({version:2})
  await assert.rejects(saving,{name:"AbortError"})
  assert.equal(state.writeBusy.value,false)
})

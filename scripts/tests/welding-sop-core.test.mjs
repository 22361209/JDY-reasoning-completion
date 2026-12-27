import test from "node:test"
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

test("独立组件仅用品牌蓝和白底按钮，明文 HTTP 不裸调安全上下文接口", () => {
  const dir = new URL("../../frontend/src/modules/production/welding-sop-core/", import.meta.url)
  const source = readdirSync(dir).map(name => readFileSync(new URL(name,dir),"utf8")).join("\n")
  assert.doesNotMatch(source,/\bcrypto\s*\??\.\s*(randomUUID|subtle)|\bgreen\b|--(?:uc-success|erp-color-success)|variant="create"/i)
  assert.match(source,/--uc-primary,#095dbd/)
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
function setup(t, filename, initial) {
  const url = new URL("../../frontend/src/modules/production/welding-sop-core/" + filename, import.meta.url)
  const { descriptor } = parse(readFileSync(url, "utf8"), { filename })
  const script = compileScript(descriptor, { id: "sop" })
  const { outputText } = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  })
  const modules = {
    vue: { ...vue, onMounted() {}, onBeforeUnmount() {} }, "./weldingSopModel": model,
    "../../quality/photoCompressor": { compressPhoto: async file => file, photoLimit: 6 },
    "./SopPhoto.vue": {}, "./SopOrder.vue": {}
  }
  const exports = {}
  Function("exports", "require", outputText)(exports, name => modules[name])
  const props = vue.reactive(initial)
  const events = []
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const state = scope.run(() => exports.default.setup(props, { expose() {}, emit: (...args) => events.push(args) }))
  return { state, props, events, template: descriptor.template.content }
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

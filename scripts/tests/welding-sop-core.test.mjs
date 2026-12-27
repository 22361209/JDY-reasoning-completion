import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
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

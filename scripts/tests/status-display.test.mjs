import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { checkStatus, contrast, statusInventory, statusPalette } from "../status-contract.mjs"
import { STATUS_REGISTRY, isRegisteredStatusKey, resolveDocumentStatus, resolveStatus } from "../../frontend/src/shared/standards/status/statusRegistry.ts"

const read = path => readFileSync(new URL(path,import.meta.url),"utf8")
const rules = (source,file="Business.vue") => checkStatus(file,source).map(item=>item.rule)
const zero = {
  "ad-hoc-status-badge":0, "unregistered-status-term":0,
  "banned-synonym-status":0, "wcag-status-contrast":0
}
const locked = baseline => assert.deepEqual(baseline,zero)
const css = read("../../frontend/src/styles/tokens.css")

test("全站状态展示零例外，锁定四项全零上限",()=>{
  locked(JSON.parse(read("../status-baseline.json")))
  for (const key of Object.keys(zero)) assert.throws(()=>locked({...zero,[key]:1}))
  assert.throws(()=>locked({...zero,extra:0}))
  assert.deepEqual(statusInventory(),[])
})

test("标准件无 scoped 和高权重默认规则",()=>{
  for (const name of ["Badge","Stamp"]) {
    const source = read("../../frontend/src/components/ui/Status"+name+".vue")
    assert.doesNotMatch(source,/<style[^>]*scoped/)
    const styles = source.split("<style>")[1].split("</style>")[0]
    for (const [,selector] of styles.matchAll(/([^{}]+)\{/g)) assert.match(selector.trim(),/^:where\(\.erp-status-/)
    assert.match(styles,/white-space:\s*nowrap/)
    assert.doesNotMatch(styles,/#[a-f0-9]{3,8}\b/i)
  }
})

test("静态、动态类名与 CSS 拦截，注释、计数和说明不误报",()=>{
  for (const name of ["status-pill","status-stamp","sp-stamp","kit-badge","status-badge","doc-status","uc-stamp","release-tag","my-status-chip"]) {
    for (const code of [
      '<i class="other '+name+'"/>',
      '<i :class="{ \''+name+'\': !!row }"/>',
      '<i v-bind:class="[a, ok ? \''+name+'\' : b]"/>',
      '<i :class="active && [\'x\', { [\''+name+'\']: true }]"/>',
      '<style>.x > .'+name+':hover { color:red }</style>'
    ]) assert.deepEqual(rules(code),["ad-hoc-status-badge"],code)
  }
  assert.deepEqual(rules("/* .status-pill {} */ .kit-badge {color: red}","page.css"),["ad-hoc-status-badge"])
  assert.deepEqual(rules('<div :class="[ok, /* \'status-pill\' */ count]">2</div><!-- <b class="sp-stamp"/> --><style>/* .kit-badge {} */</style>'),[])
  assert.deepEqual(rules('<span class="unread-count" title="status-pill">2</span>'),[])
  assert.deepEqual(rules('.erp-status-badge { color:#fff }',"page.css"),["ad-hoc-status-badge"])
})

test("展示组件与解析器的静态键按域校验",()=>{
  for (const source of [
    '<StatusBadge status="草稿"/>', '<StatusBadge :status="ok ? row : \'doc.BAD\'"/>',
    '<StatusBadge status="doc.BAD"/>','<status-stamp status="missing"/>',
    '<StatusBadge status="RELEASED" domain="kit"/>','<StatusStamp :status="\'doc.BAD\'"/>',
    '<script>resolveStatus("doc.BAD")</script>', '<b>{{ resolveStatus("NO", "shipment").label }}</b>'
  ]) assert.deepEqual(rules(source),["unregistered-status-term"],source)
  assert.deepEqual(rules('<StatusBadge status="welding.ACTIVE"/><StatusStamp status="FROZEN"/><StatusBadge domain="shipment" status="PENDING_REVIEW"/>'),[])
  assert.deepEqual(rules('resolveStatus("PUBLISHED","welding"); /* resolveStatus("foo") */ const s = "resolveStatus(\'BAD\')"',"view.ts"),[])
  assert.deepEqual(rules('resolveStatus("NOPE")',"view.ts"),["unregistered-status-term"])
})

test("状态同义词精确匹配，保留协议值、比较、待审核和完整提示句",()=>{
  for (const bad of ["未审核","待审","已禁用"]) {
    for (const source of ['<span>'+bad+'</span>', '<StatusBadge status="doc.DRAFT" label="'+bad+'"/>',
      '<p>{{ x ? "已审核" : "'+bad+'" }}</p>', '<script setup>const labels={DRAFT:"'+bad+'"}</script>'])
      assert.ok(rules(source).includes("banned-synonym-status"))
    assert.deepEqual(rules('const entries={"doc.DRAFT":{label:"'+bad+'"}}',"statusRegistry.ts"),["banned-synonym-status"])
  }
  assert.deepEqual(rules('<p>未审核说明</p><b>待审核</b><p>账号已禁用，请联系管理员</p><!-- 待审 --><script>/* 未审核 */ const draft = status === "未审核"</script>'),[])
})

test("所有注册键回读，区分草稿、队列、制造和协同，未知码安全回退",()=>{
  for (const [key,value] of Object.entries(STATUS_REGISTRY)) {
    assert.ok(isRegisteredStatusKey(key))
    assert.deepEqual(resolveStatus(key),{key,...value})
    assert.ok(!["未审核","待审","已禁用","禁用","取消","已取消"].includes(value.label))
  }
  for (const [domain,raw,key] of [
    ["doc","未审核","doc.DRAFT"],["review","DRAFT","review.DRAFT"],["review","未审核","review.DRAFT"],["order","已完成","order.COMPLETED"],["master","禁用","master.DISABLED"],
    ["shipment","MISSING","shipment.NOT_CAPTURED"],["shipment","BLOCKED","shipment.BLOCKED"],
    ["welding","OBSOLETE","welding.VOIDED"],["welding","PUBLISHED","welding.ACTIVE"],
    ["order","COMPLETED","order.COMPLETED"],["collab","DONE","collab.DONE"],
    ["quality","FAILED","quality.FAIL"],["quality","PASSED","quality.PASS"],["token","REVOKED","token.REVOKED"]
  ]) assert.equal(resolveStatus(raw,domain).key,key)
  assert.equal(resolveDocumentStatus("已审核 / 自动关闭 / 已冻结").tone,"warning")
  assert.equal(resolveDocumentStatus("已审核 / 手动关闭").tone,"neutral")
  assert.equal(resolveDocumentStatus("启用 / 未审核").label,"已启用 / 草稿")
  assert.equal(resolveDocumentStatus("已反审核").tone,"warning")
  assert.equal(resolveDocumentStatus("RED_REVERSED").tone,"danger")
  for (const input of ["constructor","__proto__","NEW_ENUM",null,42]) assert.equal(resolveStatus(input).key,"doc.UNKNOWN")
})

test("六组正文对浅底和白底精确验算，缺色、重复及低对比均拒绝",()=>{
  assert.equal(contrast("#000000","#ffffff"),21)
  assert.equal(contrast("#333333","#333333"),1)
  const palette = statusPalette(css)
  assert.equal(Object.keys(palette).length,6)
  for (const [tone,{fg,pill,white}] of Object.entries(palette)) {
    assert.ok(pill>=4.5 && white>=4.5)
    assert.throws(()=>statusPalette(css.replace("--erp-status-"+tone+"-fg: "+fg,"--erp-status-"+tone+"-fg: #aaaaaa")),/wcag-status-contrast/)
    assert.throws(()=>statusPalette(css.replace("--erp-status-"+tone+"-border","--missing")),/wcag-status-contrast/)
  }
  assert.throws(()=>statusPalette(css+css),/wcag-status-contrast/)
})

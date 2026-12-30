import { signIn } from "./output-fixture.mjs"
import test from "node:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { deliveryDetailHint, documentLifecycleStatusLabelForRow, documentLifecycleStatusLabel } from "../../frontend/src/app/documentLifecyclePolicy.ts"
import { closeStatusLabels, masterStatusLabels, wireFilterValue, wireStatusFilter } from "../../frontend/src/components/list/displayLabels.ts"
import { fetchListRows, exportListRows } from "../../frontend/src/services/listApi.ts"
import { shipmentFilterValue } from "../../frontend/src/features/shipment-photo/model.ts"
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
const path = "scripts/status-baseline.json"
const anchor = "160e025a1f1c3b62b19c30c08c4060e9eb1b1f6f"
const digest = "4c0545333e5308fe556a66c366dfb4e83c64a421545ecd0871b504cfa5dbde42"
const git = (...args) => execFileSync("git",args,{cwd:new URL("../../",import.meta.url),encoding:"utf8"})

function ratchet(snapshot, parents) {
  const current = JSON.parse(snapshot)
  for (const parent of parents) {
    assert.ok(parent && Object.keys(zero).every(key=>current[key]<=parent[key]), "状态例外不得超过任何父提交")
  }
  locked(current)
  return current
}

function history(run) {
  assert.equal(run("rev-parse","--is-shallow-repository").trim(),"false","状态基线需要完整历史，fetch-depth: 0")
  const revisions = run("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const states = new Map()
  for (const line of revisions.trim().split("\n").filter(Boolean)) {
    const [id,...parents] = line.split(" ")
    const snapshot = run("show",id+":"+path)
    if (!parents.length) {
      assert.equal(id,anchor,"状态基线起点提交被改写")
      assert.equal(createHash("sha256").update(snapshot).digest("hex"),digest,"状态基线初始内容被改写")
    }
    states.set(id,ratchet(snapshot,parents.map(parent=>states.get(parent))))
  }
  assert.ok(states.has(anchor),"缺失状态基线起点")
  ratchet(read("../status-baseline.json"),[JSON.parse(run("show","HEAD:"+path))])
}
const css = read("../../frontend/src/styles/tokens.css")

test("全站状态展示零例外，锁定四项全零上限",()=>{
  history(git)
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
  for (const [tone,{fg,pill,white,border,borders}] of Object.entries(palette)) {
    assert.ok(pill>=4.5 && white>=4.5)
    assert.equal(borders.length,3)
    assert.ok(Math.min(...borders)>=3)
    for (const bad of ["#aaaaaa","#8291a6"])
      assert.throws(()=>statusPalette(css.replace("--erp-status-"+tone+"-border: "+border,"--erp-status-"+tone+"-border: "+bad)),/wcag-status-contrast/)
    assert.throws(()=>statusPalette(css.replace("--erp-status-"+tone+"-fg: "+fg,"--erp-status-"+tone+"-fg: #aaaaaa")),/wcag-status-contrast/)
    assert.throws(()=>statusPalette(css.replace("--erp-status-"+tone+"-border","--missing")),/wcag-status-contrast/)
  }
  assert.throws(()=>statusPalette(css+css),/wcag-status-contrast/)
})

test("完整历史锚点、合并双亲、先增后降与浅克隆",()=>{
  const root=read("../status-baseline.json")
  const fake=(lines,changes={},shallow=false)=>(cmd,ref)=>cmd==="rev-parse" ? String(shallow) :
    cmd==="rev-list" ? lines : changes[ref.split(":")[0]] ?? root
  const chain=[anchor,"a "+anchor,"b a"].join("\n")
  history(fake(chain))
  assert.throws(()=>history(fake(chain,{},true)),/fetch-depth/)
  assert.throws(()=>history(fake("rewrite")),/起点提交/)
  assert.throws(()=>history(fake(chain,{[anchor]:root+" "})),/初始内容/)
  assert.throws(()=>history(fake(chain,{a:JSON.stringify({...zero,"ad-hoc-status-badge":1})})),/父提交/)
  const merge=[anchor,"a "+anchor,"b "+anchor,"m a b"].join("\n")
  history(fake(merge))
  assert.throws(()=>history(fake(merge.replace("m a b","m a missing"))),/父提交/)
  assert.throws(()=>ratchet(root,[zero,{...zero,"ad-hoc-status-badge":-1}]),/父提交/)
})

test("协议别名支持大小写混用，跟踪状态不跨域",()=>{
  for (const value of ["void","Void","doc.void","DOc.VoId","DOC.VOIDED"]) assert.equal(resolveDocumentStatus(value).key,"doc.VOIDED")
  assert.equal(resolveDocumentStatus("approved").key,"doc.AUDITED")
  assert.equal(resolveDocumentStatus("normal").key,"doc.UNFROZEN")
  assert.equal(resolveStatus("MaSteR.inactive").key,"master.DISABLED")
  for (const term of ["正常","NORMAL"]) assert.equal(resolveStatus(term,"order").key,"order.NORMAL")
  for (const term of ["开放","OPEN"]) assert.equal(resolveStatus(term,"order").key,"order.OPEN")
  assert.equal(resolveStatus("NORMAL","inventory").key,"inventory.NORMAL")
  for (const term of ["bad.VOID","Void.X","master.Void","doc.BAD"]) assert.equal(resolveStatus(term).key,"doc.UNKNOWN")
})

test("采购单状态、标题共用组合规则，保留审核协议原值",()=>{
  const view=read("../../frontend/src/components/DataListPage.vue")
  assert.equal(view.match(/documentLifecycleStatusLabelForRow\(row, column.key, documentListType\)/g).length,2)
  for (const [flags,label,tone] of [
    [{},"已审核","success"],[{frozenStatus:"FROZEN"},"已审核 / 已冻结","warning"],
    [{closeStatus:"CLOSED"},"已审核 / 已关闭","neutral"],
    [{closed:true,closeMode:"AUTO"},"已审核 / 已关闭（自动）","neutral"],
    [{closed:true,frozen:true,closeMode:"MANUAL"},"已审核 / 已关闭（手动） / 已冻结","warning"]
  ]) {
    const row=Object.freeze({status:"已审核",auditStatus:"已审核",...flags})
    assert.equal(documentLifecycleStatusLabelForRow(row,"status"),label)
    assert.equal(resolveDocumentStatus(label).tone,tone)
    assert.equal(documentLifecycleStatusLabelForRow(row,"auditStatus"),"已审核")
  }
})

test("销售关闭、主档停用在筛选与 CSV 导出中保持原值，货照按展示词筛选",async t=>{
  const calls=[]
  t.mock.method(globalThis,"fetch",async url=>{
    calls.push(new URL(url,"http://localhost"))
    return Response.json({rows:[]})
  })
  const view=read("../../frontend/src/components/DataListPage.vue")
  assert.match(view,/field === "closeStatusLabel"\) return closeStatusLabels/)
  assert.match(view,/field === "status"\) return masterStatusLabels/)
  assert.match(view,/wireStatusFilter\(field,request\[field\]/)
  for (const [list,field,labels,input,wire] of [
    ...Object.entries(closeStatusLabels).map(([wire,label])=>["sales-order-form-list","closeStatusLabel",closeStatusLabels,label,wire]),
    ...["已停用","停用","禁用"].map(label=>["product-master-list","status",masterStatusLabels,label,"禁用"])
  ]) for (const operator of ["等于","包含"]) {
    const query={keyword:"",page:1,pageSize:20,columnFilters:{[field]:{operator,value:wireFilterValue(labels,input)}}}
    assert.ok((await fetchListRows(list,query)).ok)
    assert.ok((await exportListRows(list,query)).ok)
    assert.equal(calls.length,2)
    assert.ok(calls[1].pathname.endsWith("/export.csv"))
    for (const url of calls.splice(0)) assert.deepEqual(JSON.parse(url.searchParams.get("columnFilters")),{[field]:{operator,value:wire}})
  }
  assert.match(read("../../frontend/src/features/shipment-photo/ShipmentPhotoPage.vue"),/:filter-value="shipmentFilterValue"/)
  assert.equal(shipmentFilterValue({status:"RELEASED"},{key:"status"}),"已放行")
  assert.equal(shipmentFilterValue({customer:"客户"},{key:"customer"}),"客户")
})


test("插值类、对象绑定、嵌套 CSS、变量定义与计数徽标",()=>{
  for (const html of [
    '<span :class="`status-pill ${tone}`"/>',
    '<i :class="[{\'master-data-import-row-state\': yes}]"/>',
    '<i v-bind="{class:[ok && \'status-pill\']}"/>',
    '<div :class="\'status-\' + \'badge\'"/>',
    '<style>.erp-status-badge { &:hover { color:red } }</style>',
    '<style>.erp-status-stamp { @media print { & { background:#aaa } } }</style>',
    '<div style="--erp-status-info-fg:#ddd"/>',
    '<div :style="{\'--erp-status-info-fg\': fg}"/>',
    '<style>.zone { --erp-status-info-fg: #ddd }</style>'
  ]) assert.deepEqual(rules(html),["ad-hoc-status-badge"],html)
  assert.deepEqual(rules(".master-data-import-row-state{}","row.css"),["ad-hoc-status-badge"])
  assert.deepEqual(rules(":root{--erp-status-danger-border:#fff}","theme.css"),["ad-hoc-status-badge"])
  assert.deepEqual(rules(":root{--erp-status-danger-border:#fff}","styles/tokens.css"),[])
  assert.deepEqual(rules(".foo{color:var(--erp-status-info-fg)} /* --erp-status-info-fg: red */","page.css"),[])
  assert.deepEqual(rules('<span class="badge">42</span><span class="badge-count">3</span><span class="badge">{{ unreadCount }}</span><i :class="`counter ${size}`"/>'),[])
  assert.deepEqual(rules('<style>.erp-status-badge { &:hover { margin:4px } }</style>'),[])
})

test("组件对象传参、逻辑回退、文档解析器按静态分支检查",()=>{
  for (const html of [
    '<StatusBadge v-bind="{status:\'doc.FAKE\'}"/>',
    '<StatusStamp v-bind="{domain:\'kit\',status:\'BLOCKED\'}"/>',
    '<StatusBadge :status="ok ? \'doc.AUDITED\' : x || \'doc.FAKE\'"/>',
    '<StatusStamp :status="row.state ?? \'doc.\' + \'FAKE\'"/>',
    '<input :value="resolveDocumentStatus(\'doc.FAKE\')"/>',
    '<script>resolveDocumentStatus(state || "doc.FAKE")</script>',
    '<span>{{ resolveDocumentStatus("doc.BAD").label }}</span>'
  ]) assert.deepEqual(rules(html),["unregistered-status-term"],html)
  assert.deepEqual(rules('<StatusBadge v-bind="{domain:\'shipment\',status:\'RELEASED\'}"/><StatusStamp :status="status || \'DOC.VOID\'"/>'),[])
  assert.deepEqual(rules('resolveDocumentStatus(x ?? "Void")',"page.ts"),[])
})

test("拼接、转义和实体禁词只拦展示值，跳过协议、提示和注释",()=>{
  for (const source of [
    '<span>{{ "未" + "审核" }}</span>',
    '<script>const labels = {draft:"\\u672a\\u5ba1\\u6838"}</script>',
    '<b>&#x672a;&#x5ba1;&#x6838;</b>',
    '<StatusBadge status="doc.DRAFT" label="&#24453;&#23457;"/>',
    '<script>const choices=[{value:"禁用",label:"已"+"禁用"}]</script>'
  ]) assert.deepEqual(rules(source),["banned-synonym-status"],source)
  for (const source of [
    '<script>const statusChoices=[{value:"未审核",label:"草稿"},{value:"禁用",label:"已停用"}]</script>',
    '<option :value="\'未审核\'">草稿</option>',
    '<div>{{ status === "未审核" ? "草稿" : "待审核" }}</div>',
    '<!-- <div>未审核</div> --><b>未审核说明</b><p>{{"未"+"审核说明"}}</p>'
  ]) assert.deepEqual(rules(source),[],source)
})

test("按显示标签集合投影单个服务端谓词，列表与 CSV 命中同一组关闭订单",async t=>{
  const rows=["未关闭","自动关闭","手动关闭","历史已关闭"].map((closeStatusLabel,i)=>({
    closeStatusLabel,closeStatus:i?"CLOSED":"OPEN",billNo:"SO"+i
  }))
  const calls=[]
  t.mock.method(globalThis,"fetch",async url=>{
    const request=new URL(url,"http://localhost")
    const filters=JSON.parse(request.searchParams.get("columnFilters"))
    calls.push(filters)
    const [[field,{operator,value}]]=Object.entries(filters)
    const found=rows.filter(row=>operator==="等于" ? row[field]===value : operator==="不等于" ? row[field]!==value :
      operator==="不为空" ? !!row[field] : operator==="为空" ? !row[field] : false)
    return request.pathname.endsWith("/export.csv") ? new Response(found.map(r=>r.billNo).join(",")) : Response.json({rows:found})
  })
  for (const [operator,value,expected] of [
    ["包含","已关闭","SO1,SO2,SO3"],["不包含","已关闭","SO0"],["包含","已关","SO1,SO2,SO3"],
    ["包含","手动","SO2"],["包含","关闭","SO0,SO1,SO2,SO3"],["包含","无此状态",""]
  ]) {
    const {field,filter}=wireStatusFilter("closeStatusLabel",{operator,value},closeStatusLabels,true)
    const query={keyword:"",page:1,pageSize:20,columnFilters:{[field]:filter}}
    const list=await fetchListRows("sales-order-form-list",query)
    const csv=await exportListRows("sales-order-form-list",query)
    assert.equal(list.data.rows.map(r=>r.billNo).join(","),expected)
    assert.equal(await csv.blob.text(),expected)
    assert.deepEqual(calls.at(-2),calls.at(-1))
    if (value==="已关闭") assert.deepEqual(calls.at(-1),{closeStatus:{operator:operator==="包含"?"等于":"不等于",value:"CLOSED"}})
  }
  for (const value of ["已停用","停用","停"]) for (const operator of ["包含","不包含"])
    assert.deepEqual(wireStatusFilter("status",{operator,value},masterStatusLabels,false).filter,
      {operator:operator==="包含"?"等于":"不等于",value:"禁用"})
  assert.equal(wireStatusFilter("status",{operator:"包含",value:"已"},masterStatusLabels,false).filter.operator,"不为空")
  assert.equal(wireStatusFilter("closeStatusLabel",{operator:"包含",value:"已关闭"},closeStatusLabels,false).field,"closeStatusLabel")
})

test("仅销售订单缺关闭方式显示历史，发货明细标题与切换提示同源",()=>{
  for (const type of ["purchaseOrder","deliveryNotice","salesOrder"]) {
    const expected="已审核 / "+(type==="salesOrder"?"已关闭（历史）":"已关闭")
    assert.equal(documentLifecycleStatusLabelForRow({status:"已审核",closeStatus:"CLOSED"},"status",type),expected)
    assert.equal(resolveDocumentStatus(documentLifecycleStatusLabel("AUDITED","CLOSED","NORMAL",null,type)).label,expected)
  }
  assert.match(deliveryDetailHint("delivery-notice-form-list",true),/仅显示主审核状态.*关闭\/冻结.*详情/)
  assert.equal(deliveryDetailHint("delivery-notice-form-list",false),undefined)
  assert.equal(deliveryDetailHint("purchase-order-form-list",true),undefined)
  const source=read("../../frontend/src/components/DataListPage.vue")
  assert.match(source,/:detail-hint="deliveryDetailHint\(listKey, true\)"/)
  assert.match(source,/column.key === "status" && deliveryDetailHint\(props.listKey, isDetailView.value\)/)
  assert.match(read("../../frontend/src/components/StandardListPage.vue"),/class="view-pair" :title="detailHint"/)
})

test("动态类名前缀、属性选择器、方向边框与内联样式不得绕过标准件",()=>{
  for (const html of [
    '<i :class="\x60status-pill-\x24{tone}\x60"/>','<i :class="\'sp-stamp-\' + tone"/>',
    '<script setup>const prefix="status-";const cls=prefix+"pill"</script><i :class="cls"/>',
    '<style>.page [data-tone]{color:red}</style>','<style>[data-tone="danger"] {background:red}</style>',
    '<StatusBadge style="color:red"/>','<StatusStamp :style="{borderTop:stroke}"/>',
    '<StatusBadge v-bind="{style:{backgroundColor:bg}}"/>',
    '<div :style="{[\'--erp-\' + \'status-info-fg\']:tone}"/>',
    '<span :style="\'--erp-status-info-fg: red\'"/>',
    '<StatusStamp :style="\'co\' + \'lor:red\'"/>',
    ...["top","right","bottom","left","style","width"].map(side=>"<style>.erp-status-badge{border-"+side+":1px}</style>")
  ]) assert.ok(rules(html).includes("ad-hoc-status-badge"),html)
  for (const html of [
    '<style>.badge{color:red}.page [data-tone]{margin:1px;border-radius:4px}</style>',
    '<StatusBadge style="margin-left:4px"/><StatusStamp :style="{borderRadius:size}"/>',
    '<div :style="{color:color}"/><i :class="\x60number-\x24{size}\x60"/>',
    '<style>span:where(:not([data-tone])) {color:#fff}</style>'
  ]) assert.deepEqual(rules(html),[],html)
})

signIn()

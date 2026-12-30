import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { checkPermissions, parity, permissionInventory, sitePermissions } from "../permission-contract.mjs"
import { generate, target, policy } from "../sync-permission-catalog.mjs"
import { permissionModules } from "./permission-fixture.mjs"
import { DOCUMENT_PERMISSION_MAP, PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { hasDocumentPermission } from "../../frontend/src/app/documentPermissions.ts"
import { createRequire, stripTypeScriptTypes } from "node:module"

const path="scripts/permission-baseline.json"
const root=new URL("../../",import.meta.url)
const read=file=>readFileSync(new URL(file,root),"utf8")
// The first commit cannot contain its own object ID. Pin its sole parent and exact tree entry.
const anchor="1b2d64e9339739f1f03575fd852ec0b2ba023f4b"
const initial="1490f3d05cea2b412913696d99ce678a554cf7e29c5858be18b4db2d0dd3942d"
const baseline=read(path)
const zero={"raw-permission-string":0,"non-reactive-permission":0,"disabled-perm-no-reason":0,"doc-policy-parity":0}
function guard(snapshot,parents) {
  const state=JSON.parse(snapshot)
  if(!parents.length) assert.equal(createHash("sha256").update(snapshot).digest("hex"),initial,"权限基线起点被改写")
  for(const parent of parents) assert.ok(parent && Object.keys(zero).every(k=>state[k]<=parent[k]),"不得扩大任一父提交额度")
  assert.deepEqual(state,zero)
  return state
}
function history(git) {
  assert.equal(git("rev-parse","--is-shallow-repository").trim(),"false","权限基线需要完整历史")
  const commits=git("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const states=new Map()
  for(const line of commits.trim().split("\n").filter(Boolean)) {
    const [id,...parents]=line.split(" ")
    if (!parents.length) {
      assert.equal(states.size,0,"权限基线不得另起根提交")
      assert.equal(git("show","-s","--format=%P",id).trim(),anchor,"权限基线根提交的父版本不符")
    }
    states.set(id,guard(git("show",id+":"+path),parents.map(p=>states.get(p))))
  }
  // Before publication the new baseline may exist only on the exact upstream base.
  if (!states.size) assert.equal(git("rev-parse","HEAD").trim(),anchor,"权限基线历史断链")
  guard(baseline,states.size ? [JSON.parse(git("show","HEAD:"+path))] : [])
}

test("全站权限零新增，逐提交检查基线及合并双亲",()=>{
  history((...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"}))
  assert.deepEqual(permissionInventory(),[])
})
test("冻结的登录外壳只保留基点的单条质量草稿检查，不可挪用或扩容",()=>{
  const file="app/LoginShell.vue"
  const source=read("frontend/src/"+file)
  const raw=checkPermissions(file,source)
  assert.deepEqual(raw,[{file,rule:"raw-permission-string",line:54}])
  assert.deepEqual(sitePermissions(file,source),[])
  assert.equal(sitePermissions("app/Other.vue",source).length,1)
  assert.equal(sitePermissions(file,source.replace("quality.inspection.record","quality.inspection.view")).length,1)
  assert.equal(sitePermissions(file,source.replace("</script>",'const another=computed(()=>session.hasPermission("sales.order.read"))\n</script>')).length,2)
})

test("浅克隆、篡改起点、缺父和先增后减全部拦截",()=>{
  const run=(lines,files={},shallow="false")=>(op,...args)=>{
    if(op==="rev-parse")return args[0]==="HEAD" ? "other" : shallow
    if(op==="show" && args[0]==="-s")return files.parent??anchor
    assert.equal(args.at(-1).endsWith(path),true)
    return op==="rev-list"?lines:files[args[0].split(":")[0]]??baseline
  }
  const branches="a\nb a\nc a\nd b c"
  history(run(branches))
  assert.throws(()=>history(run("")))
  assert.throws(()=>history(run("a\nb")))
  assert.throws(()=>history(run("a",{parent:"other"})))
  assert.throws(()=>history(run("a",{},"true")))
  assert.throws(()=>history(run("a",{a:baseline+" "})))
  assert.throws(()=>history(run("a\nb a missing")))
  for(const k of Object.keys(zero)) {
    const changed=JSON.stringify({...zero,[k]:1})
    assert.throws(()=>history(run(branches,{c:changed})))
    assert.throws(()=>guard(baseline,[zero,{...zero,[k]:-1}]))
    assert.throws(()=>guard(baseline,[{...zero,[k]:-1},zero]))
  }
  assert.throws(()=>guard(JSON.stringify({...zero,other:0}),[zero]))
})

const rules=source=>checkPermissions("feature.vue",source).map(h=>h.rule)
const setup=code=>"<script setup lang='ts'>"+code+"</script>"
test("权限调用按语法检查字面量、模板、数组、别名与常量拼接",()=>{
  for(const sample of ["can('x')","session.hasPermission('x' + suffix)","canAny(['x'])","canAll([PERMISSIONS.X,\u0060x.\u0024{key}\u0060])","session?.hasPermission?.('x')"]) {
    assert.deepEqual(rules(setup("const f=()=>"+sample)),["raw-permission-string"])
    assert.deepEqual(rules('<template><div v-if="'+sample+'"/></template>'),["raw-permission-string"])
  }
  assert.deepEqual(rules(setup("const key='a'+'b'; const f=()=>can(key)")),["raw-permission-string"])
  assert.deepEqual(rules(setup("// can('x')\nconst s=\"can('x')\"; const f=()=>canAny([PERMISSIONS.A])")),[])
})
test("setup 同步读取不允许，computed 和权限 Hook 保持响应式",()=>{
  for(const code of ["session.hasPermission(code)","!mobile && can(code)","{ permitted: user.hasPermission(code) }"])
    assert.deepEqual(rules(setup("const allowed="+code)),["non-reactive-permission"])
  assert.deepEqual(rules(setup("const {can}=usePermission();const write=can(PERMISSIONS.X); const view=computed(()=>session.hasPermission(code))")),[])
  assert.deepEqual(rules(setup("const ok=usePermission().can(code)")),[])
  assert.deepEqual(rules(setup("const ok=usePermission().can(code).value")),["non-reactive-permission"])
  assert.deepEqual(rules(setup("const {can:check}=usePermission();const ok=check('raw')")),["raw-permission-string"])
  assert.deepEqual(rules(setup("const check=session.hasPermission; const ok=check(code)")),["non-reactive-permission"])
})
test("检查按钮和动作条同一层的禁用原因，业务忙态与隐藏行不误报",()=>{
  for (const tag of ["button","AppButton","app-button"]) {
    const sample=attrs=>'<template><'+tag+' :disabled="busy || !canWrite" '+attrs+'/></template>'
    assert.deepEqual(rules(sample("")),["disabled-perm-no-reason"])
    assert.deepEqual(rules(sample(':title="undefined"')),["disabled-perm-no-reason"])
    for(const prop of [":title","title",":disabled-reason","disabled-reason",":disabledReason"]) {
      const invalid=tag==="button" && prop.includes("disabled")
      assert.deepEqual(rules(sample(prop+'="reason"')),invalid?["disabled-perm-no-reason"]:[])
    }
  }
  assert.deepEqual(rules('<template><button v-if="manage" :disabled="busy"/></template>'),[])
  assert.deepEqual(rules(setup("defineAction('save',{enabled:allowed, title:message})")),[])
  assert.deepEqual(rules(setup("defineAction('save',{enabled:canWrite, other:{title:'bad'}})")),["disabled-perm-no-reason"])
  assert.deepEqual(rules('<template><ActionBar :actions="[defineAction(key,{enabled:canManage})]"/></template>'),["disabled-perm-no-reason"])
})
test("脚本变量和别名可以跨模板引用，禁止用调用或数组拼接权限字面量",()=>{
  const raw=["raw-permission-string"]
  const view=expression=>'<template><div v-if="'+expression+'"/></template>'
  assert.deepEqual(rules(setup("const rawCode='sales.order.read'")+view("session.hasPermission(rawCode)")),raw)
  assert.deepEqual(rules(setup("const {can:read}=usePermission()")+view("read('key')")),raw)
  assert.deepEqual(rules(setup("const {canDoc:doc}=usePermission()")+view("doc('salesOrder','read')")),[])
  for(const call of ["can(['sales','order','read'].join('.'))","can('sales.order.'.concat('read'))",
    "canAny([['sales','order','read'].join('.')])","session.hasPermission(prefix?.concat?.('read'))"]) {
    assert.deepEqual(rules(setup("const ok=computed(()=>"+call+")")),raw)
  }
  assert.deepEqual(rules(setup("const ok=computed(()=>canAny([resolve(PERMISSIONS.X)]))")),[])
})

test("回调、导出函数与块内独立解析权限来源，不污染外层和同名业务函数",()=>{
  for(const body of [
    "const code='sales.order.read';return session.hasPermission(code)",
    "const {hasPermission:hp}=useSessionStore();return hp('sales.order.read')",
    "const auth=usePermission();const read=auth.can;return read('raw')",
    "const session=useSessionStore();const {hasPermission:has}=session;return has('raw')"
  ]) {
    assert.deepEqual(rules(setup("const ok=computed(()=>{"+body+"})")),["raw-permission-string"])
    assert.deepEqual(checkPermissions("feature.ts","export function read(){"+body+"}").map(h=>h.rule),["raw-permission-string"])
  }
  const exported="export function allowed(session:Session){const code='sales.order.read';return session.hasPermission(code)}"
  assert.deepEqual(checkPermissions("feature.ts",exported).map(h=>h.rule),["raw-permission-string"])
  const local="const code=PERMISSIONS.X;const {can:read}=usePermission();"
  assert.deepEqual(rules(setup(local+"function f(){ {const code='bad';read(code)} return read(code)}")),["raw-permission-string"])
  for(const business of [
    "function f(read){return read('state')}",
    "function can(){return true} const ok=can('state')",
    "const {can}=useEditor();const ok=can('state')",
    "const enabled=editor.can('undo')",
    "const {canDoc:document}=usePermission();const ok=document('cashTransfer','audit')"
  ]) assert.deepEqual(rules(setup(local+business)),[])
})

test("禁用原因按控件实际支持的字段检查，追踪权限来源和无参 v-bind",()=>{
  const missing=["disabled-perm-no-reason"]
  const button=content=>'<template><AppButton '+content+' /></template>'
  const blocked=setup("const blocked=computed(()=>!props.canManage)")
  assert.deepEqual(rules(blocked+button(':disabled="blocked"')),missing)
  assert.deepEqual(rules(blocked+button('v-bind="{ disabled: blocked }"')),missing)
  assert.deepEqual(rules(button('v-bind="{ disabled: !canManage }"')),missing)
  assert.deepEqual(rules(button('v-bind="{ disabled: !canManage, disabledReason: why }"')),[])
  assert.deepEqual(rules(setup("const opts={disabled:!canManage}")+button('v-bind="{...opts}"')),missing)
  assert.deepEqual(rules('<template><button v-bind="{disabled:!canRead,disabledReason:why}"/></template>'),missing)
  assert.deepEqual(rules(setup("defineAction('save',{enabled:canManage,disabledReason:why})")),missing)
  assert.deepEqual(rules(setup("defineAction('save',{enabled:canManage,title:why})")),[])
  for(const code of [
    "const {can:check}=usePermission();const canSave=check(PERMISSIONS.X)",
    "const {hasPermission:hp}=useSessionStore();const canSave=computed(()=>hp(PERMISSIONS.X))",
    "const {canManage:canSave}=defineProps<{canManage:boolean}>()",
    "const props=withDefaults(defineProps<{canManage?:boolean}>(),{canManage:false});const canSave=props.canManage"
  ]) assert.deepEqual(rules(setup(code)+button(':disabled="!canSave"')),missing)
  for(const code of ["","const canSave=computed(()=>dirty.value)","const can=()=>true;const canSave=can('save')"])
    assert.deepEqual(rules(setup(code)+button(':disabled="!canSave"')),[])
})

test("可操作时清除编号、关单和补产的禁用提示，保留业务和权限说明",()=>{
  const expression=(file,pattern)=>read("frontend/src/"+file).match(pattern)[1]
  const title=(expr,params)=>Function("PERMISSIONS","permissionReason",...Object.keys(params),"return "+expr)(PERMISSIONS,()=>"无权",...Object.values(params))
  const numbering=expression("modules/system/numbering/NumberingRuleSettingsPage.vue",/title: (.*请先修改编号规则.*),/)
  const close=expression("components/report/ReportQueryPage.vue",/:title="([^"]*请填写关闭原因[^"]*)"/)
  const create=expression("modules/production/product-in/ProductInForm.vue",/:title="([^"]*请先核实可补产数量[^"]*)"/)
  for(const [expr,enabled,blocked,denied,reason] of [
    [numbering,{canManage:{value:true},saving:{value:false},dirty:{value:true}},{dirty:{value:false}},{canManage:{value:false}},"请先修改编号规则"],
    [close,{canClose:true,posting:false,reason:"已完成"},{reason:""},{canClose:false},"请填写关闭原因"],
    [create,{canReplenish:true,replenishing:false,hasPermission:()=>true},{canReplenish:false},{canReplenish:false,hasPermission:()=>false},"请先核实可补产数量和单据状态"]
  ]) {
    assert.equal(title(expr,enabled),undefined)
    assert.equal(title(expr,{...enabled,...blocked}),reason)
    assert.equal(title(expr,{...enabled,...denied}),"无权")
  }
})
test("通知渠道缺权不读写，撤权时清空表单并丢弃迟到响应",async()=>{
  const vue=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
  const code=read("frontend/src/modules/system/notification/useNotificationProviderSettingsPage.ts")
  const calls=[]
  let finish
  const load=()=>{calls.push("load");return new Promise(resolve=>{finish=resolve})}
  const save=async()=>{calls.push("save");return {ok:false}}
  const usePage=Function("watch","reactive","ref","fetchNotificationProviderSettings","saveNotificationProviderSettings",
    stripTypeScriptTypes(code.slice(code.indexOf("export function")).replace(/^export /gm,""))+"\nreturn useNotificationProviderSettingsPage"
  )(vue.watch,vue.reactive,vue.ref,load,save)
  const access=vue.ref(false)
  const page=usePage({canManage:()=>access.value})
  await page.loadNotificationProviderSettings()
  await page.saveNotificationProviderSettingsAction()
  assert.deepEqual(calls,[])
  access.value=true
  page.notificationProviderForm.currentPassword="test"
  access.value=false
  finish({ok:true,data:{senderName:"旧请求"}})
  await vue.nextTick()
  assert.equal(page.notificationProviderSettings.value,null)
  assert.equal(page.notificationProviderForm.currentPassword,"")
  access.value=true
  finish({ok:true,data:{senderName:"新请求"}})
  await vue.nextTick()
  assert.equal(page.notificationProviderForm.senderName,"新请求")
  await page.saveNotificationProviderSettingsAction()
  assert.deepEqual(calls,["load","load","save"])
})
test("目录、策略和唯一适配器逐字节同步，单据动作使用后端同一组",()=>{
  const java=read(policy), generated=read(target), adapter=read("frontend/src/app/documentPermissions.ts")
  assert.equal(generate(),generated)
  assert.equal(Object.keys(PERMISSIONS).length,120)
  assert.equal(Object.keys(DOCUMENT_PERMISSION_MAP).length,28)
  for(const args of [[java,generated+" ",adapter],[java,generated,adapter+" "],
    [java.replace('"salesQuote", "sales.order"','"salesQuote", "sales.out"'),generated,adapter],
    [java.replace(/.*Map.entry\("salesQuote".*\n/,""),generated,adapter],
    [java.replace('Map.entry("salesQuote"','Map.entry("extra","sales.order"), Map.entry("salesQuote"'),generated,adapter]]) {
    assert.equal(parity(...args)[0].rule,"doc-policy-parity")
  }
  for (const [type,rights] of Object.entries(DOCUMENT_PERMISSION_MAP)) {
    for(const action of ["read","create","audit","reverse","delete","lock"]) {
      const granted=new Set([rights.read,rights[action==="lock"?"audit":action]])
      assert.equal(hasDocumentPermission(code=>granted.has(code),type,action),
        (type!=="stockTransfer" || action==="read") && (type!=="cashTransfer" || action!=="delete"))
      assert.equal(hasDocumentPermission(()=>false,type,action),false)
    }
  }
  assert.equal(hasDocumentPermission(()=>true,"constructor","audit"),false)
})
test("平台设置必须具备对应权限，普通成员不能借用账套角色，保留同角色授权",()=>{
  const {ref}=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
  const codes=[PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE,PERMISSIONS.SYSTEM_SECURITY_MANAGE,PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE]
  const grants=ref([...codes]), platformRoleCode=ref("MEMBER"), userRoleCode=ref("GROUP"), isPlatformAdmin=ref(false)
  const session={platformRoleCode,userRoleCode,isPlatformAdmin,hasPermission:code=>grants.value.includes(code)}
  const {usePermission}=permissionModules(()=>session)["../../../shared/standards/permissions/usePermission"]
  const access=codes.map(usePermission().canPlatform)
  const states=()=>access.map(item=>item.value)
  assert.deepEqual(states(),[false,false,false])
  platformRoleCode.value="GROUP"
  assert.deepEqual(states(),[true,true,true])
  platformRoleCode.value="ADMIN"
  isPlatformAdmin.value=true
  grants.value=[codes[0]]
  assert.deepEqual(states(),[true,false,false])
  platformRoleCode.value=""
  assert.deepEqual(states(),[false,false,false])
  assert.deepEqual(rules(setup("const {canPlatform:check}=usePermission();const ok=check('raw')")),["raw-permission-string"])
})
test("撤权即时改变 Hook，业务原因和权限原因分别反馈",()=>{
  const {ref,isReadonly}=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
  const code=PERMISSIONS.FINANCE_CASH_TRANSFER_AUDIT
  const rights=ref([code])
  const {usePermission}=permissionModules(()=>({hasPermission:c=>rights.value.includes(c)}))["../../../shared/standards/permissions/usePermission"]
  const {can,canAny,canAll,canDoc,guardAction}=usePermission()
  const all=[can(code),canAny([code]),canAll([code]),canDoc("cashTransfer","audit")]
  const state=ref(false),guard=guardAction(code,state,"已审核单据不可编辑")
  assert.ok(all.every(c=>isReadonly(c) && c.value))
  assert.equal(guard.value.reason,"已审核单据不可编辑")
  state.value=true
  assert.deepEqual(guard.value,{allowed:true,disabled:false,reason:""})
  rights.value=[]
  assert.ok(all.every(c=>!c.value))
  assert.equal(guard.value.disabled,true)
  assert.match(guard.value.reason,/^需要「.+」权限，请联系管理员$/)
})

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
import { createRequire } from "node:module"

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
    for(const prop of [":title","title",":disabled-reason","disabled-reason"]) assert.deepEqual(rules(sample(prop+'="reason"')),[])
  }
  assert.deepEqual(rules('<template><button v-if="manage" :disabled="busy"/></template>'),[])
  assert.deepEqual(rules(setup("defineAction('save',{enabled:allowed, title:message})")),[])
  assert.deepEqual(rules(setup("defineAction('save',{enabled:canWrite, other:{title:'bad'}})")),["disabled-perm-no-reason"])
  assert.deepEqual(rules('<template><ActionBar :actions="[defineAction(key,{enabled:canManage})]"/></template>'),["disabled-perm-no-reason"])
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

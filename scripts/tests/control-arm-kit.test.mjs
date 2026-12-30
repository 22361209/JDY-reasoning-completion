import "../../frontend/src/modules/sales/kit-core/kitModel.test.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { AccountConflict,recipe,kitApi } from "../../frontend/src/modules/sales/kit-core/kitApi.ts"

test("配方只提交业务键与精确数量，主档显示值和库存由服务端获取",()=>{
  const kit={id:"k",code:"K",name:"控制臂",customerCode:"C",stock:{p:"100"},parts:[
    {id:"p",name:"只读名称",perKit:"0.0123",position:"左",source:"purchased",
      offers:[{id:"s",price:"0.12345678",preferred:true,days:null,name:"只读供应商"}]}]}
  assert.deepEqual(recipe(kit,true),{id:"k",code:"K",name:"控制臂",customerCode:"C",published:true,parts:[
    {id:"p",perKit:"0.0123",position:"左",source:"purchased",offers:[{id:"s",price:"0.12345678",preferred:true,days:null}]}]})
})

test("装箱网络异常重试保留同一请求号，同版本改参隔离，账套关闭中止请求",async t=>{
  const scope=new AbortController(),api=kitApi("a",scope.signal),calls=[]
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"/api/sales/kits/pack")
    assert.equal(options.headers["X-Account-Set-Id"],"a")
    const body=JSON.parse(options.body)
    calls.push(body.requestId)
    if(calls.length<3) throw new TypeError("offline")
    return Response.json({version:body.expectedVersion+1})
  })
  for(const boxes of [2,3]) await assert.rejects(api.write("/pack",4,{boxes}),TypeError)
  assert.equal((await api.write("/pack",4,{boxes:2})).version,5)
  assert.equal(calls[0],calls[2])
  assert.notEqual(calls[0],calls[1])
  scope.abort()
  await assert.rejects(api.write("/pack",4,{boxes:2}),{name:"AbortError"})
  assert.equal(calls.length,3)
})

test("套装入口、装箱、快建与弹窗均独立受控",()=>{
  const read=file=>readFileSync(new URL("../../frontend/src/modules/"+file,import.meta.url),"utf8")
  assert.match(read("catalog.ts"),/sales-kits.*销售管理.*sales\.kit\.view/)
  const desk=read("sales/kit-core/KitDesk.vue")
  assert.match(desk,/sales\.kit\.pack/)
  assert.match(desk,/manage && session\.hasPermission\("master\.data\.manage"\)/)
  assert.match(desk,/checked\.length===boxes/)
  const modal=read("sales/kit-core/KitDialog.vue")
  assert.match(modal,/modalLayer\([\s\S]+showModal\(\)[\s\S]+flush: "post"/)
  assert.match(modal,/@cancel\.prevent>/)
  assert.match(modal,/<ModalClose inline :disabled="busy" @close=/)
})

const src=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")
const core=file=>src("modules/sales/kit-core/"+file)
const desk=core("KitDesk.vue")

test("账套冲突优先于业务冲突并锁定编辑，404 与权限、参数和服务异常分流",async t=>{
  const scope=new AbortController(),api=kitApi("a",scope.signal)
  let response
  t.mock.method(globalThis,"fetch",async()=>response)
  for(const [status,header,expected] of [[409,"true",AccountConflict],[409,"false",/版本/],
    [404,"",/不存在/],[403,"",/权限/],[400,"",/查询条件/],[500,"",/请求未完成/]]) {
    response=new Response("internal error",{status,headers:{"X-Account-Conflict":header}})
    await assert.rejects(api.read("",scope.signal),expected)
  }
  assert.match(desk,/locked=computed\(\(\)=>writing\.value \|\| accountConflict\.value\)/)
  assert.match(desk,/accountConflict\.value=true/)
  assert.match(desk,/<template v-if="!kit && !accountConflict">/)
  assert.doesNotMatch(desk,/:inert=/)
  assert.match(desk,/<fieldset :disabled="locked" class="scroll"/)
  assert.match(desk,/if\(scope\.signal\.aborted \|\| checkConflict\(e\)\) return/)
  assert.match(desk,/if\(current\.signal\.aborted \|\| !active\(\) \|\| checkConflict\(e\)\)/)
})

test("读取 15 秒超时中止请求，失活取消，写入完成不得后台重读",async t=>{
  const scope=new AbortController(),api=kitApi("a",scope.signal)
  let deadline,signal
  t.mock.method(globalThis,"setTimeout",(fn,ms)=>{assert.equal(ms,15000);deadline=fn;return 0})
  t.mock.method(globalThis,"fetch",(_,init)=>{signal=init.signal;return new Promise(()=>{})})
  const slow=api.read("",scope.signal)
  deadline()
  await assert.rejects(slow,/读取超时/)
  assert.equal(signal.aborted,true)
  const stale=api.read("",scope.signal)
  scope.abort()
  await assert.rejects(stale,{name:"AbortError"})
  assert.equal(signal.aborted,true)
  assert.match(core("kitApi.ts"),/readWithin\(s=>send/)
  assert.match(desk,/reading=ref\(false\),writing=ref\(false\)/)
  assert.match(desk,/props\.active && !scope\.signal\.aborted && !accountConflict\.value/)
  assert.match(desk,/function read\([\s\S]*?if\(writing\.value \|\| !active\(\)\) return/)
  assert.match(desk,/if\(request===current\) reading\.value=false/)
  assert.match(desk,/if\(!active\) \{ stopRead\(\)/)
  assert.match(desk,/\.then\(\(\)=>\{if\(!kit\.value && active\(\)\) list\(\)/)
  assert.match(desk,/TypeError\?"网络异常/)
})

test("原生弹窗仅由栈处理 Esc，重入和 showModal 失败均释放，卸载先关闭",()=>{
  const modal=core("KitDialog.vue")
  assert.match(modal,/if \(!element \|\| release\) return;/)
  assert.match(modal,/modalLayer\(element,[\s\S]*try \{ element\.showModal\(\); \}\s*catch \{ release\?\.\(\); release = undefined; emit\("close"\)/)
  assert.match(modal,/onBeforeUnmount\(\(\) => \{ dialog\.value\?\.close\(\); release\?\.\(\); release = undefined;/)
  assert.match(modal,/@cancel\.prevent>/)
  assert.doesNotMatch(modal,/@cancel\.prevent\s*=|@keydown\.esc/)
})

test("账套会话与最小权限定义页签身份，撤权关闭并释放脏标记和写锁",()=>{
  const app=src("app/App.vue")
  assert.match(app,/<KitDesk [^>]*:key="kitScope"[^>]*v-show=/)
  assert.match(app,/const kitScope = computed\(\(\) => JSON\.stringify\(\[session\.accountSetId\.value, session\.masterDataSessionKey\.value,\s*\.\.\.\["sales.kit.manage","sales.kit.pack","master.data.manage","master.product.write"\]\.map/)
  assert.match(app,/watch\(\(\) => JSON\.stringify\(session\.permissionCodes\.value\)[\s\S]*?\.\.\.salesEntries[\s\S]*?!canOpenEntry\(entry\)\) tabs\.closeNow\(entry\.id\)/)
  assert.match(desk,/onBeforeUnmount\(\(\)=>\{stopRead\(\);scope\.abort\(\);emit\("writing",false\);emit\("dirty",false\)/)
})

test("所有主操作标记品牌色，通用悬停样式排除主按钮，出库须核齐",()=>{
  for(const file of ["KitDesk","KitPackingCard","KitQuickCreate"]) {
    const buttons=core(file+".vue").match(/<button [^>]*class="[^"]*\bprimary\b[^"]*"[^>]*>/g)
    assert.ok(buttons?.length)
    for(const button of buttons) assert.match(button,/data-kind="primary"/)
  }
  assert.match(src("styles/workspace.css"),/button:not\([^\n]*\[data-kind="primary"\][^\n]*\):hover/)
  assert.match(desk,/\.primary\[data-kind=primary\]:hover:enabled\) \{ background:var\(--erp-color-primary-hover\); color:white/)
  assert.match(core("KitEditor.vue"), /defineAction\('copyKit', .*visible: !!\(access.canCreateProduct && access.createKit\)/)
  assert.match(desk,/defineAction\('auditShipment', .*enabled: !!totals && checked.length===boxes && !locked && !reading/)
  assert.match(core("KitPackingCard.vue"),/v-if="!done"[^>]+>确认本箱/)
})

test("物料名称从已审名称字典选择，单位以编码定位按名称提交，草稿仅在发布与执行时要求审核",()=>{
  assert.match(desk,/<AppReferenceInput kind="product" v-model="master\.name"[^>]*:search="searchNames"[^>]*required/)
  assert.match(desk,/refs\.value\?\.names \?\? \[\]\)\.filter/)
  assert.doesNotMatch(desk,/<datalist|<select v-model="master.name"/)
  assert.match(desk,/names.some\(option=>option.name===master.value.name\)/)
  assert.match(desk,/:key="u.code" :value="u.name"/)
  assert.match(desk,/api\.write\("\/create",0,\{\.\.\.master\.value,type\}/)
  assert.match(desk,/publish && p\.audited!==true/)
  assert.match(desk,/target!=="recipe" && \(!detail.published \|\| detail.parts.some\(p=>!p.enabled \|\| p.audited!==true/)
  assert.match(desk,/:choices="choices" :submitting="locked" @change="choices=\$event"/)
})

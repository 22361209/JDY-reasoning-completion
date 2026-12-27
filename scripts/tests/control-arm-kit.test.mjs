import "../../frontend/src/modules/sales/kit-core/kitModel.test.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { recipe,kitApi } from "../../frontend/src/modules/sales/kit-core/kitApi.ts"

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
  assert.match(desk,/checked\.length!==boxes/)
  const modal=read("sales/kit-core/KitDialog.vue")
  assert.match(modal,/modalLayer\([\s\S]+showModal\(\)[\s\S]+flush: "post"/)
  assert.match(modal,/@cancel\.prevent>/)
  assert.match(modal,/aria-label="关闭"[^>]*>\s*<svg/)
})

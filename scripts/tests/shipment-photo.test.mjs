import '../../frontend/src/features/shipment-photo/model.test.mjs'
import * as model from '../../frontend/src/features/shipment-photo/model.ts'
import { shipmentPhotoApi } from '../../frontend/src/features/shipment-photo/shipmentPhotoApi.ts'
import { mobileRights, safePage } from '../../frontend/src/modules/mobile/mobileModel.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'
import { createRequire, stripTypeScriptTypes } from 'node:module'

const read = file => readFileSync(new URL('../../frontend/src/'+file, import.meta.url), 'utf8')
const feature = file => read('features/shipment-photo/'+file)
const page = feature('ShipmentPhotoPage.vue')
const desk = feature('ShipmentPhotoReviewDesk.vue')
const source = feature('shipmentPhotoApi.ts')
const api = shipmentPhotoApi('A', () => assert.fail('unexpected account conflict'))
const signal = () => new AbortController().signal

test('账套冲突先于业务冲突，列表和编辑面板失效', async t => {
  let locked = 0
  const client = shipmentPhotoApi('A', () => locked++)
  const fetch = t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(options.headers['X-Account-Set-Id'], 'A')
    return Response.json({ message:'业务冲突' },{ status:409, headers:{'X-Account-Conflict':'true'} })
  })
  await assert.rejects(client.list('',signal()), /账套已切换/)
  await assert.rejects(client.write('1',{ kind:'release' }), /账套已切换/)
  assert.equal(locked,2)
  fetch.mock.mockImplementation(async () => Response.json({ message:'版本冲突' },{ status:409 }))
  await assert.rejects(client.read('1',signal()),/版本冲突/)
  assert.equal(locked,2)
  assert.match(page,/locked.value = true\s+rows.value = \[\]/)
  assert.match(page,/v-if="locked"[\s\S]+v-else-if="shipmentId"/)
  assert.doesNotMatch(page+desk,/:inert/)
})

test('权限、跨账套、导出繁忙、私图与网络故障独立提示',async t => {
  let status = 403
  t.mock.method(globalThis,'fetch',async () => {
    if (!status) throw Error('transport')
    return new Response(null,{status})
  })
  for (const [code,message] of [[403,/权限/],[404,/未找到/],[429,/繁忙/],[503,/私图读写失败/],[0,/网络异常/]]) {
    status = code
    await assert.rejects(api.download('x',1,'PDF',signal()),message)
  }
})

test('提交审核含版本与幂等号，不绑定页面读请求的 signal', async t => {
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.match(url,/\/1\/REJECT$/)
    assert.equal(options.signal,undefined)
    assert.deepEqual(JSON.parse(options.body),{slotId:2,expectedVersion:7,requestId:'req',reason:'模糊'})
    return Response.json({id:'1',version:8})
  })
  assert.equal((await api.write('1',{kind:'review',slotId:'2',approve:false,reason:'模糊',expectedVersion:7,requestId:'req'})).version,8)
})

test('切页只中止读，原票回执不覆盖切换后的目标', async () => {
  const vue = createRequire(new URL('../../frontend/package.json',import.meta.url))('vue')
  const deps = { ...model, ...vue, clientUuid:()=>'req', onBeforeUnmount:()=>{} }
  const code = stripTypeScriptTypes(feature('usePhotos.ts')).replace(/^import .*$/gm,'').replace('export function','function')
  const usePhotos = compileFunction(code+'\nreturn usePhotos',Object.keys(deps))(...Object.values(deps))
  const delayed = Promise.withResolvers()
  let read, writes = 0, block = false
  const props = vue.reactive({active:true,shipmentId:'1',accountSetId:'A',api:{
    read(id,s){ read=s;return block ? new Promise(()=>{}) : Promise.resolve({id,version:1,slots:[]}) },
    write(){writes++;return delayed.promise}
  }})
  const vm = usePhotos(props)
  await new Promise(resolve=>setImmediate(resolve))
  block=true
  const load=vm.refresh()
  const save=vm.save({kind:'release'})
  props.active=false
  await vue.nextTick()
  await load
  assert(read.aborted && !vm.reading.value && vm.writing.value)
  assert.equal(await vm.save({kind:'release'}),false)
  assert.equal(writes,1)
  props.shipmentId='2'
  assert(!vm.writing.value)
  block=false
  props.active=true
  await vue.nextTick()
  delayed.resolve({id:'1',version:99})
  assert.equal(await save,false)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(vm.doc.value.id,'2')
  assert.equal(vm.doc.value.version,1)
})

test('关闭单环节不影响其他环节，只有已放行才能下载', () => {
  const doc={required:true,slots:[{enabled:false,layer:'ITEM',status:'MISSING'},{enabled:true,layer:'LOAD',status:'APPROVED'}]}
  assert(model.gate(doc).allowed)
  assert(!model.gate({...doc,isNewCustomer:true}).allowed)
  assert.equal(model.groups(doc)[0].slots.length,0)
  assert.match(feature('usePhotos.ts'),/snapshot.status !== 'RELEASED'/)
  assert.match(desk,/slotId:current.value.id/)
})

test('弹窗集中管理焦点、关闭、遮罩手势和写锁',()=>{
  const dialog=feature('ShipmentDialog.vue')
  for(const pattern of [/ModalClose inline :disabled="busy"/,/modalLayer\(element, close\)/,/try \{ element.showModal\(\) \}\s*catch/,/flush:"post"/,/@cancel.prevent>/,/dialog.value\?\.close\(\)\s+release\?\.\(\)/]) assert.match(dialog,pattern)
  assert.doesNotMatch(dialog,/@click.self/)
  assert.match(page,/function toggleCreate[\s\S]*?if \(writing.value\) return\s+cancel\(\)/)
  assert.equal((desk.match(/<ShipmentDialog /g)??[]).length,3)
  assert.match(feature('ShipmentCreate.vue'),/<ShipmentDialog /)
})

test('移动首页和左下角文字导航共用授权，现场上传须有拍摄权',()=>{
  const mobile=read('modules/mobile/MobileWorkspace.vue')
  for(const code of ['capture','view','review']){
    const rights=mobileRights(k=>k==='sales.shipment_photo.'+code,()=>true)
    assert.equal(safePage('photos',rights),code==='review'?'home':'photos')
    assert.equal(rights.capture,code==='capture')
  }
  assert.match(mobile,/id:"photos", label:"出货货照"/)
  assert.match(mobile,/v-for="item in allowed.slice\(1\)"/)
  assert.match(mobile,/v-for="entry in allowed"/)
  assert.doesNotMatch(mobile.split('<nav ref="menu"')[1].split('</nav>')[0],/<svg/)
  assert.match(feature('ShipmentPhotoMobileCapture.vue'),/props.capture && canUpload/)
  assert.match(feature('photos.css'),/100% - var\(--nav-space\)/)
})

test('页签稳定身份仅由用户、账套、货照权限决定',()=>{
  const app=read('app/App.vue')
  const scope=app.split('const shipmentPhotoScope =')[1].split('function markShipmentPhotoWriting')[0]
  for(const key of ['accountSetId','masterDataSessionKey','shipment_photo.review','shipment_photo.view','shipment_photo.export']) assert(scope.includes(key))
  assert.doesNotMatch(scope,/permissionCodes|activeEntry/)
  assert.match(app,/:key="shipmentPhotoScope" v-show=/)
  assert.match(app,/!canOpenEntry\(entry\)\) tabs.closeNow/)
  assert.match(app,/markShipmentPhotoWriting[\s\S]+tab.pendingWrites = busy \? 1 : 0/)
  assert.match(read('shared/ui-constitution/permissionMatrixModel.ts'),/"sales.shipment_photo", "出货货照"/)
})

test('表格与按钮在工作区样式叠加下使用可读色',()=>{
  const css=feature('photos.css')
  assert.match(page,/<TableCore /)
  assert.doesNotMatch(page+desk,/<table\b/)
  assert.match(css,/column-filter-button[^}]*#475569/)
  assert.match(css,/column-filter-button:is\(:hover,:focus-visible,.active\)[^}]*#1d4ed8/)
  assert.match(css,/td select \{ border-bottom:0/)
  assert.match(read('styles/workspace.css'),/button:not\([^\n]*column-header-actions[^\n]*\[data-kind="primary"\][^\n]*\):hover/)
  for(const hex of ['1556b3','104796','475569','1d4ed8']){
    assert(css.includes('#'+hex))
    const rgb=hex.match(/../g).map(s=>parseInt(s,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
    assert(1.05/(.05+.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2])>=5.8)
  }
})

test('下载完成或点击异常均清理 Blob URL',async t=>{
  let count=0, revoked=0
  t.mock.method(globalThis,'fetch',async()=>new Response('PK'))
  t.mock.method(URL,'createObjectURL',blob=>{assert.equal(blob.size,2);return 'blob:abc'})
  t.mock.method(URL,'revokeObjectURL',url=>{assert.equal(url,'blob:abc');revoked++})
  globalThis.document={createElement:()=>({click(){if(++count===2)throw Error('closed')}})}
  t.after(()=>{delete globalThis.document})
  await api.download('x',2,'ZIP',signal())
  await assert.rejects(api.download('x',2,'PDF',signal()),/closed/)
  assert.equal(revoked,2)
  assert.doesNotMatch(source,/window.open|crypto\.randomUUID|crypto\.subtle/)
})

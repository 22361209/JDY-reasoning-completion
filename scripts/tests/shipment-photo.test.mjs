import { connectNotices } from "../../frontend/src/components/ui/useAppFeedback.ts"
import { outputFixture, signIn } from "./output-fixture.mjs"
import { assertSharedDialog } from "./dialog-contract.mjs"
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
  const notices=[]
  signIn("A")
  t.after(connectNotices(item=>{notices.push(item);return ()=>{}}))
  for (const [code,message] of [[403,/无权/],[404,/未找到/],[413,/请求过大/],[429,/繁忙/],[503,/服务暂时不可用/],[0,/网络异常/]]) {
    status = code
    await api.download('x',1,'PDF',signal(),{shipmentNo:"S1"})
    assert.match(notices.at(-1).message,message)
    assert.equal(notices.at(-1).tone,"error")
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
  const deps = { ...outputFixture(), ...model, ...vue, clientUuid:()=>'req', onBeforeUnmount:()=>{} }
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
  assertSharedDialog(dialog)
  assert.doesNotMatch(dialog,/@click.self/)
  assert.match(page,/function toggleCreate[\s\S]*?if \(writing.value\) return\s+cancel\(\)/)
  assert.equal((desk.match(/<ShipmentDialog /g)??[]).length,3)
  assert.match(feature('ShipmentCreate.vue'),/<ShipmentDialog /)
})

test('移动首页和右上角抽屉导航共用授权，现场上传须有拍摄权',()=>{
  const mobile=read('modules/mobile/MobileWorkspace.vue')
  for(const code of ['capture','view','review']){
    const rights=mobileRights(k=>k==='sales.shipment_photo.'+code,()=>true)
    assert.equal(safePage('photos',rights),code==='review'?'home':'photos')
    assert.equal(rights.capture,code==='capture')
  }
  assert.match(mobile,/id:"photos", label:"出货货照"/)
  assert.match(mobile,/v-for="item in allowed.slice\(1\)"/)
  assert.match(mobile,/v-for="entry in allowed"/)
  assert.match(mobile.split('<nav ref="menu"')[1].split('</nav>')[0],/role="dialog" aria-modal="true"[\s\S]*<ModalClose @close="closeMenu"/)
  assert.match(feature('ShipmentPhotoMobileCapture.vue'),/props.capture && canUpload/)
  assert.match(feature('photos.css'),/\.mw \.sp-hand \{ height:100%/)
})

test('页签稳定身份仅由用户、账套、货照权限决定',()=>{
  const app=read('app/App.vue')
  const scope=app.split('const shipmentPhotoScope =')[1].split('function markShipmentPhotoWriting')[0]
  for(const key of ['accountSetId','masterDataSessionKey','SHIPMENT_PHOTO_REVIEW','SHIPMENT_PHOTO_VIEW','SHIPMENT_PHOTO_CAPTURE']) assert(scope.includes(key))
  assert.doesNotMatch(scope,/permissionCodes|activeEntry|SHIPMENT_PHOTO_EXPORT/)
  assert.match(app,/:can-export="session.hasPermission\(PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW\) && session.hasPermission\(PERMISSIONS.SALES_SHIPMENT_PHOTO_EXPORT\)"/)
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
  assert.match(css,/data-kind=primary\]:enabled \{ color:white; background:var\(--uc-primary\)/)
  assert.match(css,/data-kind=primary\]:enabled:is\(:hover,:focus-visible\) \{ color:white; background:var\(--erp-color-primary-hover\)/)
  const primary=read('shared/ui-constitution/constitution.css').match(/--uc-primary: #([a-f0-9]{6})/)[1]
  const hover=read('styles/tokens.css').match(/--erp-color-primary-hover: #([a-f0-9]{6})/)[1]
  for(const hex of [primary,hover,'475569','1d4ed8']){
    const rgb=hex.match(/../g).map(s=>parseInt(s,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
    assert(1.05/(.05+.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2])>=5.8)
  }
})

test('下载完成或点击异常均清理 Blob URL',async t=>{
  let count=0, revoked=0
  t.mock.method(globalThis,'fetch',async()=>new Response('PK'))
  t.mock.method(URL,'createObjectURL',blob=>{assert.equal(blob.size,2);return 'blob:abc'})
  t.mock.method(URL,'revokeObjectURL',url=>{assert.equal(url,'blob:abc');revoked++})
  signIn("A")
  t.mock.timers.enable({apis:["setTimeout"]})
  const notices=[]
  t.after(connectNotices(item=>{notices.push(item);return ()=>{}}))
  globalThis.document={body:{appendChild(){}},createElement:()=>({remove(){},click(){if(++count===2)throw Error('closed')}})}
  t.after(()=>{delete globalThis.document})
  await api.download('x',2,'ZIP',signal(),{shipmentNo:"SH10",customer:"客户"})
  assert.match(notices.at(-1).message,/出货货照_客户_SH10_/)
  await api.download('x',2,'PDF',signal(),{shipmentNo:"SH10"})
  assert.equal(notices.at(-1).tone,"error")
  assert.equal(revoked,0)
  t.mock.timers.tick(60000)
  assert.equal(revoked,2)
  assert.doesNotMatch(source,/window.open|crypto\.randomUUID|crypto\.subtle/)
})

const vue = createRequire(new URL('../../frontend/package.json',import.meta.url))('vue')
function mountPage(client) {
  const events = []
  let unmount, seq = 0
  const deps = { ...vue, ...model, shipmentPhotoApi:client, clientUuid:()=> 'req-'+(++seq),
    defineProps:()=>({active:true,account:'A',manage:true,view:true}), defineEmits:()=> (...args)=>events.push(args),
    onBeforeUnmount:fn=>{ unmount=fn } }
  const script = page.split('<script setup lang="ts">')[1].split('</script>')[0]
  const code = stripTypeScriptTypes(script).replace(/^import .*$/gm,'')
  const vm = compileFunction(code+'\nreturn {toggleCreate,create,creating,shipmentId,locked,dirty,busy,edited,writing,error}',Object.keys(deps))(...Object.values(deps))
  return { ...vm,unmount,events }
}

test('建单成功丢回执时重试复用原请求号，重新开单更换请求号',async t=>{
  const requests = []
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    if (options.method==='GET') return Response.json([])
    requests.push(JSON.parse(options.body))
    if (requests.length===1) throw Error('lost')
    return Response.json({id:'task-1',version:1})
  })
  const vm = mountPage(shipmentPhotoApi)
  vm.toggleCreate(true)
  await vm.create({batch:'B'})
  assert.match(vm.error.value,/提交结果未知/)
  assert(vm.creating.value && !vm.writing.value)
  await vm.create({batch:'B'})
  assert.equal(vm.shipmentId.value,'task-1')
  assert.deepEqual(requests.map(r=>r.requestId),['req-1','req-1'])
  vm.toggleCreate(true)
  vm.toggleCreate(false)
  vm.toggleCreate(true)
  await vm.create({batch:'C'})
  assert.equal(requests[2].requestId,'req-3')
  vm.unmount()
})

test('卸载或账套冲突立即释放写锁与脏态，迟到写回执不能影响新实例', async ()=>{
  for(const reason of ['unmount','conflict']){
    const pending = Promise.withResolvers()
    let conflict
    const vm = mountPage((account,fn)=>{
      conflict=fn
      return { list:async()=>[], options:async()=>({}), create:()=>pending.promise }
    })
    vm.toggleCreate(true)
    vm.dirty(true)
    const save=vm.create({})
    assert(vm.writing.value)
    if(reason==='unmount') vm.unmount()
    else conflict()
    assert(!vm.writing.value && !vm.edited.value && !vm.creating.value)
    assert.deepEqual(vm.events.filter(([name])=>name!=='conflict').slice(-2),[['dirty',false],['writing',false]])
    const count=vm.events.length
    pending.resolve({id:'old'})
    await save
    vm.busy(true)
    vm.dirty(true)
    conflict()
    assert.equal(vm.shipmentId.value,'')
    assert.equal(vm.events.length,count)
  }
})

test('手机撤权复位上传拦截，空环节有独立提示，开窗清理旧错误',()=>{
  assert.match(read('modules/mobile/MobileWorkspace.vue'),/watch\(scope,[\s\S]*if \(!rights.value.photos\) photoWriting.value=false/)
  assert.match(feature('ShipmentPhotoMobileCapture.vue'),/当前任务全部拍照环节已关闭/)
  for(const key of ['closing','rejecting','zoom']) assert(desk.includes("error = ''; "+key+' = true'))
  assert.match(feature('photos.css'),/sp-danger:enabled:hover/)
  assert.match(feature('photos.css'),/dialog.sp-zoom[^}]*flex-direction:column/)
})

test('上传精确透传中文压缩提示，英文异常使用中文兜底', async ()=>{
  const send=file=>api.write('1',{kind:'upload',slotId:'1',file})
  await assert.rejects(send({type:'text/plain'}),/请使用相机照片或 JPEG、PNG、WebP 图片/)
  await assert.rejects(send({get type(){ throw Error('unsupported') }}),/照片无法处理/)
})

test('切页中止旧下载后其 finally 不释放新下载的忙态', async ()=>{
  const deps={ ...outputFixture(), ...vue,...model,onBeforeUnmount:()=>{} }
  const code=stripTypeScriptTypes(feature('usePhotos.ts')).replace(/^import .*$/gm,'').replace('export function','function')
  const use=compileFunction(code+'\nreturn usePhotos',Object.keys(deps))(...Object.values(deps))
  const next=Promise.withResolvers()
  const doc={id:'B',version:2,status:'RELEASED',required:true,slots:['ITEM','LOAD'].map(layer=>({layer,enabled:true,status:'APPROVED'}))}
  let oldSignal
  const props=vue.reactive({active:true,canExport:true,shipmentId:'B',api:{
    read:async()=>doc,
    download(id,v,format,signal) {
      if(format==='PDF')return next.promise
      oldSignal=signal
      return new Promise(()=>{})
    }
  }})
  const vm=use(props)
  await new Promise(resolve=>setImmediate(resolve))
  const old=vm.download('ZIP')
  props.active=false
  await vue.nextTick()
  assert(oldSignal.aborted)
  props.active=true
  const current=vm.download('PDF')
  await old
  assert(vm.downloading.value)
  assert.equal(vm.error.value,'')
  next.resolve()
  await current
  assert(!vm.downloading.value)
})

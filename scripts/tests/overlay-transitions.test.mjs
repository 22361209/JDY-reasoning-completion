import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { useTabStore } from "../../frontend/src/stores/tabs.ts"
import { connectConfirmation } from "../../frontend/src/components/ui/useAppFeedback.ts"
import { inspectionTabs, inspectionList } from "../../frontend/src/modules/quality/inspectionTabs.ts"

const read=file=>readFileSync(new URL("../../frontend/src/"+file,import.meta.url),"utf8")
const app=read("app/App.vue")
const quality=read("modules/quality/QualityWorkbench.vue")
function section(text,start,end){
  const i=text.indexOf(start), j=text.indexOf(end,i+start.length)
  assert.ok(i>=0 && j>i,start)
  return text.slice(i,j)
}
function execute(source,env,result){
  return Function(...Object.keys(env),stripTypeScriptTypes(source)+"\nreturn "+result)(...Object.values(env))
}
const ref=value=>({value})

test("满额只承认精确目标，质检跳转拒绝过期确认，成功后才释放原页签",async t=>{
  const tabs=useTabStore()
  tabs.resetTabsSilently()
  let resolve, count=0, scope=1, allowed=true
  const stop=connectConfirmation(()=>new Promise(done=>{count++;resolve=done}))
  t.after(()=>{stop();tabs.resetTabsSilently()})
  const q=inspectionTabs(tabs,()=>allowed,()=>true,()=>scope)
  const report=await q.open("A")
  for(let i=0;i<17;i++)tabs.openTab({id:"other"+i})
  tabs.openTab({id:"material",dirty:true,discardOnLeave:"修改"})
  const origin=tabs.activeTab.value
  assert.equal(tabs.tabs.value.length,20)
  await q.open("B")
  await q.list()
  assert.equal(count,0)
  assert.equal(origin.dirty,true)
  for(const expire of [()=>scope++,()=>allowed=false]){
    const pending=q.open("A","任务")
    expire()
    resolve(true)
    assert.equal(await pending,undefined)
    assert.equal(origin.dirty,true)
    assert.equal(tabs.activeTab.value,origin)
    allowed=true
  }
  const reopen=q.open("A","任务")
  resolve(true)
  assert.equal(await reopen,report)
  assert.equal(report.collaborationContext.summary,"任务")
  assert.equal(origin.dirty,false)
  assert.equal(origin.discardOnLeave,undefined)
  tabs.closeNow("other1")
  tabs.activeTabId.value=origin.id
  origin.dirty=true
  origin.discardOnLeave="修改"
  const list=q.list()
  resolve(true)
  assert.equal(await list,true)
  assert.equal(tabs.activeTabId.value,inspectionList)
  assert.equal(origin.dirty,false)
})

test("刷新确认期间账套、页签、单号、删除、加载或卸载变化不进入只读失败分支",async()=>{
  const source=section(app,"async function refreshTab(","async function openCreateListRecord(")
  for(const change of ["account","bill","deleted","loading","tab","disposed"]){
    const tab={id:"A",billNo:"one",externalConflict:true}
    const accountSetId=ref("tenant"), activeTabId=ref("A")
    const env={session:{accountSetId},tabs:{activeTabId,activeTab:ref(tab)},appFeedback:{confirm:async()=>true}}
    const run=execute("let documentAppUnmounted=false;"+source,env,"{refreshTab,dispose:()=>documentAppUnmounted=true}")
    const pending=run.refreshTab(tab)
    if(change==="disposed")run.dispose()
    if(change==="account")accountSetId.value="else"
    if(change==="bill")tab.billNo="two"
    if(change==="deleted")tab.externallyDeleted=true
    if(change==="loading")tab.loadingDetail=true
    if(change==="tab")activeTabId.value="B"
    await pending
    assert.equal(tab.loadFailed,undefined)
    assert.equal(tab.pendingWrites,undefined)
  }
})

test("模板归档确认期间失去原操作上下文不得写入",async()=>{
  const source=section(app,"async function templateAction(","async function loadPrintTemplates(")
  for(const key of ["epoch","tenant","accountSetSwitching","canManagePrintTemplates","printBusy","printTemplateEdited","printDesigning","activeEntryId","printTemplates"]){
    const row={version:1}
    const env={session:{accountSetId:ref("A")},accountSetSwitching:ref(false),canManagePrintTemplates:ref(true),
      activeEntryId:ref("print-template-settings"),printBusy:ref(false),printTemplateEdited:ref(false),
      printDesigning:ref(false),printTemplates:ref([row]),appFeedback:{confirm:async()=>true},selectPrintTemplate(){},
      beginTemplateSave(){assert.fail(key)}}
    const run=execute("let printLoadEpoch=0;"+source,env,"{templateAction,reload:()=>printLoadEpoch++}")
    const pending=run.templateAction("archive",row)
    if(key==="epoch")run.reload()
    else if(key==="tenant")env.session.accountSetId.value="B"
    else env[key].value=key==="printTemplates"?[]:!env[key].value
    await pending
  }
})

test("上传使用原物料和图版，切换物料按下拉事件值，过期目标取消",async()=>{
  const code=section(quality,"async function changeProduct(","function edit()")
  for(const key of ["scope","paused","canSpec","product","version","ok"]){
    const target={id:"a"}, uploads=[]
    const env={scope:new AbortController(),accessKey:()=>"key",editing:ref(true),discard:async()=>true,busy:ref(false),
      canSpec:ref(true),canRead:ref(false),props:{},product:ref(target),latest:ref({version:2}),
      writes:{upload:(...args)=>{uploads.push(args);return {version:3}}},writing:ref(false),
      products:ref([target,{id:"b"}]),message:ref(""),loadProduct:p=>env.product.value=p,run:work=>work()}
    const run=execute(code,env,"{changeProduct,upload}")
    const pending=run.upload({target:{files:["file"]}})
    if(key==="scope")env.scope.abort()
    if(key==="paused")env.props.paused=true
    if(key==="canSpec")env.canSpec.value=false
    if(key==="product")env.product.value={id:"b"}
    if(key==="version")env.latest.value.version++
    await pending
    assert.deepEqual(uploads,key==="ok"?[["a",2,"file"]]:[])
    if(key==="ok"){
      const el={value:"b"}
      const change=run.changeProduct({target:el})
      el.value="a"
      await change
      assert.equal(env.product.value.id,"b")
    }
  }
  const watcher=section(quality,"watch([()=>props.target,busy","if(!props.target && mode.value")
  for(const change of ["paused","scope","permission","target"]){
    const target={id:"A"}
    let handle
    const env={props:{target},scope:new AbortController(),busy:ref(false),sheetDirty:ref(true),canView:ref(true),
      accessKey:()=>"a",doc:ref({}),leave:async()=>true,watch:(_,fn)=>handle=fn,emit(){},run:()=>assert.fail(change)}
    execute(watcher,env,"true")
    const request=handle([target,false])
    if(change==="scope")env.scope.abort()
    if(change==="paused")env.props.paused=true
    if(change==="permission")env.canView.value=false
    if(change==="target")env.props.target={id:"B"}
    await request
  }
})

test("移动工作区每次等待后重验全部写锁、待核、锁屏和卸载",async()=>{
  const code=section(read("modules/mobile/MobileWorkspace.vue"),"let unmounted=false","</script>")
  for(const stage of ["receive","logout","leave"])for(const lock of ["unmounted","locked","collab","weldingWriting","photoWriting","quality","writing","uncertain"]){
    let dispose,resume
    const wait=()=>new Promise(resolve=>resume=resolve)
    const env={onBeforeUnmount:fn=>dispose=fn,window:{removeEventListener(){}},protect(){},closeMenu(){},
      locked:ref(false),collab:{writing:ref(false)},weldingWriting:ref(false),photoWriting:ref(false),
      quality:ref({leave:wait}),receive:ref({edited:stage==="receive"}),page:ref("home"),scope:ref(1),
      appFeedback:{confirm:wait,warn(){}},emit:()=>assert.fail(stage+lock)}
    const navigate=execute(code,env,"navigate")
    const pending=navigate(stage==="logout"?"logout":"desktop")
    if(lock==="unmounted")dispose()
    else if(lock==="collab")env.collab.writing.value=true
    else if(lock==="quality")env.quality.value.writing=true
    else if(lock==="writing" || lock==="uncertain")env.receive.value[lock]=true
    else env[lock].value=true
    resume(true)
    await pending
  }
})

test("出库选源等待客户写回，取消或客户变化不打开；待核警告持续展示",async()=>{
  const code=section(read("modules/sales/sales-out/SalesOutForm.vue"),"async function selectPartyOption(","function allocatedSourceQty(")
  for(const key of ["ok","cancel","changed"]){
    let count=0
    const document={form:{partyCode:"A",partyId:"a",tradeType:"sales"},selectPartyOption:async()=>key!=="cancel"}
    const select=execute(code,{document,openSourceSelector:()=>count++},"selectPartyOption")
    const pending=select({code:"A",id:"a"})
    assert.equal(count,0)
    if(key==="changed")document.form.partyId="b"
    await pending
    assert.equal(count,key==="ok"?1:0)
  }
  assert.match(read("modules/inventory/plant-transfer-core/ReceiveDesk.vue"),/<FeedbackToast[^>]*:persistent="uncertain"/)
  assert.match(read("components/DataListPage.vue"),/:attempt="stockAlertAttempt"[^]*submitStockAlertSetting\(\)[^]*stockAlertAttempt.value\+\+/)
})

test("取消切页不改变库存预警物料上下文",async()=>{
  const code=section(app,"async function openEntry(","async function openHelpTab(")
  const before={productCode:"A"},stockAlertProductContext=ref(before)
  const open=execute(code,{stockAlertProductContext,canOpenEntry:()=>true,stockAlertListEntry:{id:"alert"},
    documentPermissionTypeByTabId:()=>undefined,tabs:{activeTab:ref({discardOnLeave:"修改"}),confirmLeave:async()=>undefined}},"openEntry")
  await open({id:"alert",mode:"list"},{productCode:"B"})
  assert.equal(stockAlertProductContext.value,before)
})

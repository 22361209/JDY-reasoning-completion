import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire,stripTypeScriptTypes } from "node:module"
import { readFileSync } from "node:fs"
import { readScope } from "../../frontend/src/services/readScope.ts"
import { staffChoices } from "../../frontend/src/components/fields/referenceChoices.ts"
import { warehouseMasterFields } from "../../frontend/src/modules/master-data/warehouse/fields.ts"
import { productionDepartmentFields } from "../../frontend/src/modules/master-data/production-department/fields.ts"
import { employeeMasterFields } from "../../frontend/src/modules/master-data/employee/fields.ts"

const root=new URL("../../",import.meta.url)
const vue=createRequire(new URL("frontend/package.json",root))("vue")
const read=path=>readFileSync(new URL("frontend/src/"+path,root),"utf8")
const run=(code,env,out)=>Function("PERMISSIONS",...Object.keys(env),stripTypeScriptTypes(code)+";return {"+out+"}")(PERMISSIONS,...Object.values(env))

test("仓库和车间共用选人，员工按公司路径分辨重名部门，岗位仍可输入",async t=>{
  for(const fields of [warehouseMasterFields,productionDepartmentFields])
    assert.equal(fields.find(f=>f.name==="manager").reference,"employee")
  assert.equal(employeeMasterFields.find(f=>f.name==="department").reference,"department")
  assert.equal(employeeMasterFields.find(f=>f.name==="position").reference,undefined)
  const signal=new AbortController().signal
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(init.headers["X-Account-Set-Id"],"A")
    assert.equal(init.signal,signal)
    if(url==="/api/master-data/company-departments") return Response.json([
      {code:"BM-1",snapshot:"甲厂 / 仓储",path:"甲厂 / 仓储"},
      {code:"BM-2",snapshot:"仓储（BM-2）",path:"乙厂 / 仓储"},{code:"BM-3",snapshot:"生产",path:"乙厂 / 生产"}])
    assert.equal(decodeURIComponent(url),"/api/master-data/active-employees?q=程")
    return Response.json([{code:"Y1",name:"程师傅"}])
  })
  assert.deepEqual(await staffChoices("department","A","乙厂",signal),
    [{code:"BM-2",name:"乙厂 / 仓储",snapshot:"仓储（BM-2）"},{code:"BM-3",name:"乙厂 / 生产",snapshot:"生产"}])
  assert.deepEqual(await staffChoices("department","A","未知",signal),[])
  assert.equal((await staffChoices("employee","A","程",signal))[0].code,"Y1")
})

class PickerNode {}
function mountPicker(t,scope,session,props,emit,search=staffChoices) {
  const src=read("components/fields/ReferencePicker.vue").split("</script>")[0].replace(/^<script.*$|^import .*$/gm,"")
  const {readonly:_vueReadonly,...bindings}=vue
  const env={...bindings,Node:PickerNode,useId:()=>"test",readScope,useSessionStore:()=>session,defineProps:()=>props,
    defineEmits:()=>emit,staffChoices:search,window:{addEventListener(){},removeEventListener(){}},
    onBeforeUnmount:fn=>t.after(fn)}
  const picker=scope.run(()=>run(src,env,"suggest,choose,choices,close,display,key,cursor,message,open,onInput,query,input,menu,onBlur"))
  t.after(()=>scope.stop())
  return picker
}

test("点击下拉滚动条或提示区保留查询，菜单支持方向键和退出，仅外部失焦关闭",async t=>{
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("s"),permissionCodes:vue.ref([])}
  const picker=mountPicker(t,vue.effectScope(),session,{kind:"workshop",modelValue:"",
    search:async()=>[{code:"A",name:"装配"}]},()=>assert.fail("不能误选"))
  await picker.suggest("装")
  const input=vue.markRaw(new PickerNode()),menu=vue.markRaw(new PickerNode()),hint=new PickerNode()
  picker.input.value=Object.assign(input,{blur(){}})
  picker.menu.value=Object.assign(menu,{contains:node=>node===menu || node===hint,querySelector:()=>null})
  const blur=relatedTarget=>picker.onBlur({relatedTarget})
  for(const node of [menu,hint,input,menu]) {
    blur(node)
    assert.equal(picker.open.value,true)
    assert.equal(picker.query.value,"装")
  }
  const key=key=>picker.key({key,preventDefault(){},stopPropagation(){}})
  key("ArrowDown")
  assert.equal(picker.cursor.value,0)
  key("Escape")
  assert.equal(picker.open.value,false)
  for (const outside of [new PickerNode(),null]) {
    picker.input.value=undefined
    await picker.suggest("装")
    picker.input.value=input
    blur(menu)
    blur(outside)
    assert.equal(picker.open.value,false)
  }
  const template=read("components/fields/ReferencePicker.vue")
  assert.match(template,/<span ref="menu"[^>]*tabindex="-1"[^>]*@keydown="key"[^>]*@blur.capture="onBlur"/)
  assert.match(template,/<input ref="input"[^>]*@blur="onBlur"/)
})

test("查询词不能落入选中值，清空和账套切换撤销旧候选",async t=>{
  const scope=vue.effectScope(),pending=[],events=[]
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("login"),permissionCodes:vue.ref([])}
  const props=vue.reactive({kind:"workshop",modelValue:"旧车间",search(q,signal){
    const result=Promise.withResolvers()
    pending.push({...result,q,signal})
    return result.promise
  }})
  const picker=mountPicker(t,scope,session,props,(...args)=>events.push(args))
  const stale=picker.suggest("非档案")
  picker.close()
  await stale
  assert.equal(picker.display.value,"旧车间")
  assert.equal(events.length,0)
  const pick=picker.suggest("机加")
  pending[1].resolve([{code:"J1",name:"机加"}])
  await pick
  picker.choose(picker.choices.value[0])
  assert.deepEqual(events,[["update:modelValue","机加","J1"]])
  const clear=picker.suggest("")
  picker.choose()
  await clear
  assert.deepEqual(events.at(-1),["update:modelValue","",""])
  const late=picker.suggest("J1")
  session.accountSetId.value="B"
  assert.ok(pending.at(-1).signal.aborted)
  pending.at(-1).resolve([{code:"J1",name:"甲厂"}])
  await late
  assert.deepEqual(picker.choices.value,[])
  const route=read("modules/production/routing/RoutingDesk.vue")
  assert.doesNotMatch(route,/datalist|workshopName\(workshop\)/)
  assert.match(route,/kind="workshop"/)
})

test("十二张单据新建取制单部门，未分配留空，历史空值不回填，源单不覆盖",()=>{
  const module=read("modules/documents/useDocumentModule.ts")
  const source=module.slice(module.indexOf("  const makerDepartment ="),module.indexOf("  const form = reactive<OrderForm"))
  const history=module.match(/form.department = document.department .*;/)[0]
  for(const documentType of ["salesQuote","salesOrder","deliveryNotice","salesOut","purchaseOrder","purchaseIn",
      "purchaseReturn","otherStockIn","otherStockOut","stockCount","stockCountGain","stockCountLoss"]) {
    const session={userDepartment:{value:"一厂"}},form={}
    for (const department of ["","旧部门"]) {
      const {draftDepartment}=run(source+history,{session,form,document:{department},manufacturing:false,config:{documentType,defaultDepartment:"默认"}},"draftDepartment")
      session.userDepartment.value="一厂"
      assert.equal(draftDepartment(),"一厂")
      session.userDepartment.value=""
      assert.equal(draftDepartment(),"")
      assert.equal(form.department,department)
    }
  }
  assert.match(read("components/DocumentForm.vue"),/departmentReadonly: true/)
  for(const form of ["stock-count/StockCountForm","other-stock-in/OtherStockInForm","other-stock-out/OtherStockOutForm"])
    assert.match(read("modules/inventory/"+form+".vue"),/:show-party-head-fields="false"/)
  for(const form of ["material-issue/MaterialIssueForm","product-in/ProductInForm"])
    assert.match(read("modules/production/"+form+".vue"),/:department-readonly="true"/)
  for(const form of ["sales/sales-order/SalesOrderForm.vue","sales/sales-out/useSalesOutDocument.ts","sales/delivery-notice/DeliveryNoticeForm.vue",
    "purchase/purchase-order/PurchaseOrderForm.vue","purchase/purchase-in/PurchaseInForm.vue","purchase/purchase-return/PurchaseReturnForm.vue"])
    assert.doesNotMatch(read("modules/"+form),/form.department = first.department/)
})

test("账套冲突和拒绝访问优先于解析响应，拒绝时触发权限刷新",async t=>{
  const events=[]
  const prior=globalThis.window
  globalThis.window={dispatchEvent:e=>events.push(e.type)}
  t.after(()=>{if(prior===undefined) delete globalThis.window;else globalThis.window=prior})
  const signal=new AbortController().signal
  let status=409
  t.mock.method(globalThis,"fetch",async url=>{
    if(url.includes("active-employees")) assert.equal(new URL(url,"http://local").searchParams.get("q").length,200)
    return new Response("非 JSON",{status,headers:{"X-Account-Conflict":"true"}})
  })
  await assert.rejects(staffChoices("employee","A","字".repeat(250),signal),/账套已切换，请刷新后重试/)
  assert.deepEqual(events,[])
  status=403
  await assert.rejects(staffChoices("department","A","",signal),/无权/)
  assert.deepEqual(events,["partner-permission-refresh"])
  const controller=new AbortController()
  const late=staffChoices("department","A","",controller.signal)
  controller.abort()
  await assert.rejects(late,/无权/)
  assert.deepEqual(events,["partner-permission-refresh"])
})

test("无账套或缺权限不查询，输入法只在提交后查一次，空列表和长按不会误选",async t=>{
  let allowed=false
  const session={accountSetId:vue.ref(""),masterDataSessionKey:vue.ref("s"),permissionCodes:vue.ref([]),
    hasPermission:key=>key==="master.data.manage" && allowed}
  const events=[],calls=[]
  const props=vue.reactive({kind:"employee",modelValue:""})
  const picker=mountPicker(t,vue.effectScope(),session,props,(...args)=>events.push(args),async(kind,account,q)=>{
    calls.push(q)
    if(q==="错") throw Error("账套已切换，请刷新后重试")
    if(q==="空") throw Error(" ")
    return q?[{name:"张三",code:"E1"},{name:"张四",code:"E2"}]:[]
  })
  for (const kind of ["employee","department"]) {
    props.kind=kind
    session.accountSetId.value=""
    allowed=true
    await picker.suggest("")
    session.accountSetId.value="A"
    allowed=false
    await picker.suggest("")
  }
  assert.deepEqual(calls,[])
  props.kind="employee"
  allowed=true
  await picker.suggest("错")
  assert.equal(picker.message.value,"账套已切换，请刷新后重试")
  await picker.suggest("空")
  assert.equal(picker.message.value,"读取失败，请刷新后重试")
  await picker.suggest("")
  const key=(key,repeat=false)=>picker.key({key,repeat,stopPropagation(){},preventDefault(){}})
  key("ArrowDown")
  assert.equal(picker.cursor.value,-2)
  const input=(value,isComposing,type="input")=>picker.onInput({type,target:{value},isComposing})
  input("zh",true)
  assert.equal(picker.query.value,"zh")
  input("张",false,"compositionend")
  input("张",false)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls,["错","空","","张"])
  key("ArrowDown")
  key("ArrowDown",true)
  assert.equal(picker.cursor.value,1)
  key("Escape",true)
  key("Enter",true)
  assert.ok(picker.open.value)
  assert.deepEqual(events,[])
  key("Enter")
  assert.deepEqual(events,[["update:modelValue","张四","E2"]])
  assert.match(read("components/fields/ReferencePicker.vue"),/choices.length>=50.*缩小搜索范围/)
})

test("负责人旧姓名恰好是新编码时，主档创建和修改均单独提交编码",()=>{
  const app=read("app/App.vue")
  const part=(start,end)=>app.slice(app.indexOf("function "+start+"("),app.indexOf("function "+end+"("))
  for(const [type,fields] of [["warehouse",warehouseMasterFields],["productionDepartment",productionDepartmentFields],["employee",employeeMasterFields]]) {
    const field=fields.find(f=>f.reference)
    const key=field.name
    const record={type,fields:[field],form:{[key]:"A"},originalForm:{[key]:"A"}}
    const env={activeMasterRecord:{value:record},canMaintainMasterRecord:()=>true,isMasterDataFieldEditable:()=>true,
      clearInactiveMasterFields(){},markActiveDirty(){},overrideFields:[],serializeMasterDataPatchValue:()=>({value:null})}
    const api=run(part("updateActiveMasterField","setMasterAttachmentBlocked")+part("buildMasterDataCreatePayload","masterAuditState")+
      part("buildMasterDataPatch","serializeMasterDataPatchValue"),env,"buildMasterDataPatch,buildMasterDataCreatePayload,updateActiveMasterField")
    assert.deepEqual(api.buildMasterDataPatch(record).changes,{})
    api.updateActiveMasterField(key,"乙","A")
    assert.deepEqual(api.buildMasterDataPatch(record).changes,{[key+"Code"]:"A"})
    assert.deepEqual(api.buildMasterDataCreatePayload(record),{[key+"Code"]:"A"})
    api.updateActiveMasterField(key,"A","B")
    assert.deepEqual(api.buildMasterDataPatch(record).changes,{[key+"Code"]:"B"})
    api.updateActiveMasterField(key,"","")
    assert.deepEqual(api.buildMasterDataPatch(record).changes,{[key]:null})
  }
})

test("路线链条即显中文名，编码与历史名称撞码时保存区分本次选中和原值",()=>{
  const src=read("modules/production/routing/RoutingDesk.vue")
  const step={seq:10,execMode:"IN_HOUSE",workshop:""}
  const draft={value:{id:"route",steps:[step]}},saves=[]
  const {save,selectWorkshop}=run(src.slice(src.indexOf("function selectWorkshop"),src.indexOf("async function toggleStatus")),
    {draft,dirty(){},busy:{value:false},page:{value:1},write:{value:true},mutate:fn=>fn(),request:(_url,_signal,_method,d)=>saves.push(d.steps[0])},
    "save,selectWorkshop")
  selectWorkshop(step,"乙车间","A")
  assert.equal(step.workshop,"乙车间")
  save()
  assert.equal(saves[0].workshopCode,"A")
  delete step.workshopCode
  save()
  assert.equal(saves[1].workshopCode,"")
  assert.equal(saves[1].workshop,"乙车间")
  selectWorkshop(step,"丙车间","乙车间")
  save()
  assert.equal(saves[2].workshopCode,"乙车间")
  assert.equal(saves[2].workshop,"丙车间")
})

test("委外仅提交入库号，任务和销售号用于选单定位，BOM 绑定到当前子件版本",async()=>{
  const calls=[]
  const searchSource=read("components/ui/referenceSearch.ts").replace(/^import .*$/gm,"").replace(/^export /gm,"")
  const signal=new AbortController().signal
  const {referenceSearch}=run(searchSource,{
    URLSearchParams,fetch:async(url,options)=>{
      calls.push([url,options])
      return Response.json([{code:"RK1",taskNo:"RW2",saleNo:"XS3",productCode:"P",productName:"支架"}])
    },
    fetchCurrentBom:async(code,abort,account)=>{
      assert.equal(abort,signal)
      assert.equal(account,"A")
      return {ok:true,data:code==="P"?{code:"B001",versionNo:4,bomId:"id"}:{}}
    }
  },"referenceSearch")
  const [source]=await referenceSearch("sourceBill","XS3",signal,"A","all","P")
  assert.equal(source.snapshot,"RK1")
  assert.match(source.name,/RW2.*XS3.*支架/)
  assert.equal(calls[0][0],"/api/outsourcing/completion-sources?q=XS3&productCode=P")
  assert.equal(calls[0][1].headers["X-Account-Set-Id"],"A")
  assert.equal(calls[0][1].signal,signal)
  const [bom]=await referenceSearch("bom","B00",signal,"A","all","P")
  assert.deepEqual([bom.snapshot,bom.option.bomId,bom.option.versionNo],["B001","id","4"])
  assert.deepEqual(await referenceSearch("bom","其它",signal,"A","all","P"),[])
  assert.deepEqual(await referenceSearch("bom","",signal,"A","all","X"),[])
  await assert.rejects(referenceSearch("bom","",signal,"A","all",""),/先选择子件/)
})

test("物料批改四个动态属性和报废批量填充不可退回自由输入",()=>{
  const batch=read("modules/master-data/product/ProductBatchDialog.vue")
  for (const pair of ['defaultWarehouseCode:"warehouse"','defaultSupplierCode:"supplier"','defaultWorkshop:"workshop"','category:"productCategory"'])
    assert.ok(batch.includes(pair))
  assert.match(batch,/<AppReferenceInput [^>]*:kind="references\[field.name\]"/)
  assert.match(read("components/MaterialScrapEntryTable.vue"),/<AppReferenceInput v-else-if="bulkFillColumnKey === 'targetWarehouseCode'"[^>]*kind="warehouse"/)
})

test("委外来源拒绝访问只刷新活动请求，409 仅识别账套冲突头",async()=>{
  let status=409,conflict="true"
  const events=[]
  const code=read("components/ui/referenceSearch.ts").replace(/^import .*$/gm,"").replace(/^export /gm,"")
  const {sources}=run(code,{window:{dispatchEvent:e=>events.push(e.type)},fetch:async()=>
    new Response("非 JSON",{status,headers:{"X-Account-Conflict":conflict}})},"sources")
  const controller=new AbortController()
  const request=()=>sources("",controller.signal,"A")
  await assert.rejects(request,/账套已切换/)
  conflict="false"
  await assert.rejects(request,/读取来源入库单失败/)
  status=403
  await assert.rejects(request,/无权/)
  controller.abort()
  await assert.rejects(request,/无权/)
  assert.deepEqual(events,["partner-permission-refresh"])
})

test("物料批改只有主动选择清空才能写 null，分类使用编码", async()=>{
  const src=read("modules/master-data/product/ProductBatchDialog.vue")
  const fields=["defaultWarehouseCode","defaultSupplierCode","defaultWorkshop","category"]
    .map(name=>({name,label:name,required:name==="category"}))
  const modes={},values={},picked={value:[]},calls=[]
  const {apply}=run(src.slice(src.indexOf("async function apply()"),src.indexOf("</script>")),{
    modes,values,picked,references:Object.fromEntries(fields.map(f=>[f.name,true])),fields:{value:fields},
    props:{rows:[{id:"r",version:1}]},session:{hasPermission:()=>true},masterVersion:Number,result:{},
    request:{body:x=>x,done(){}},withProductBatch:fn=>fn(),api:(_,body)=>calls.push(body.changes),emit(){}
  },"apply")
  for(const {name,required} of fields){
    picked.value=[name]
    await assert.rejects(apply,/从候选中选择/)
    modes[name]="clear"
    if (required) await assert.rejects(apply,/从候选中选择/)
    else { await apply(); assert.deepEqual(calls.pop(),{[name]:null}) }
    modes[name]="select"
    values[name]="同名01"
    await apply()
    assert.deepEqual(calls.pop(),{[required?"categoryCode":name]:"同名01"})
  }
  assert.deepEqual(calls,[])
})

test("生产计划多次换母件锁保存，旧响应不得修改、解锁或清掉新行",async()=>{
  const src=read("modules/production/production-plan/ProductionPlanForm.vue")
  let changes=0
  const line={localId:"id",productCode:"A"},pending=new Map(),requests=[],dirty=[]
  const env={canEdit:{value:true},sourceIndex:{value:null},form:{sourceType:"SELF"},entryLines:{value:[line]},
    referenceChanged:()=>changes++,productApplyRequestSeq:pending,isTruthy:Boolean,markDirty:()=>dirty.push(line.productCode),
    hasError:{},message:{},computed:vue.computed,accessEpoch:1,resolveCurrentBom:()=>{
      const p=Promise.withResolvers()
      requests.push(p)
      return p.promise
    }}
  const {applyProductOption,canSave}=run("let productTicket=0;\n"+
    src.slice(src.indexOf("const canSave ="),src.indexOf("let pushToken"))+
    src.slice(src.indexOf("async function applyProductOption"),src.indexOf("async function resolveCurrentBom")),
    {...env,productApplyRequestSeq:vue.reactive(pending)},"applyProductOption,canSave")
  const select=code=>applyProductOption({code,id:code,isProduce:true},0)
  const ok=code=>({ok:true,bom:{code}})
  const first=select("B"),second=select("C")
  assert.equal(canSave.value,false)
  requests[0].resolve(ok("B"))
  assert.equal(await first,false)
  assert.equal(canSave.value,false)
  assert.equal(line.productCode,"A")
  requests[1].resolve(ok("C"))
  assert.equal(await second,true)
  assert.equal(canSave.value,true)
  const old=select("D"),latest=select("E")
  requests[3].resolve(ok("E"))
  await latest
  requests[2].resolve(ok("D"))
  assert.equal(await old,false)
  assert.deepEqual(dirty,["C","E"])
  assert.equal(line.bomCode,"E")
  const failure=select("F")
  requests[4].reject(Error("断网"))
  assert.equal(await failure,false)
  assert.equal(canSave.value,true)
  assert.equal(line.productCode,"E")
  assert.equal(changes,2)
  line.departmentCode="车间二"
  const same=select("E")
  requests[5].resolve(ok("E"))
  await same
  assert.equal(changes,3)
  assert.equal(line.departmentCode,"")
  const identical=select("E")
  requests[6].resolve(ok("E"))
  await identical
  assert.equal(changes,3)
})

test("客户料号与 BOM 分类保留自由文本，托宽允许八位小数",()=>{
  assert.match(read("modules/sales/kit-core/KitRecipe.vue"),/客户料号 <AppInput[^>]*v-model.trim="kit.customerCode"/)
  assert.match(read("modules/production/bom/BomForm.vue"),/<AppInput[^>]*form.bomCategory[^>]*:list="categoryList"/)
  assert.match(read("modules/sales/export-doc-core/ExportDocWorkbench.vue"),/v-model.number="deck.width" :decimals="8"/)
})

test("已选分录变更才清撤销和报错，收起后残留选项不阻止移格",async t=>{
  const tools=read("modules/entry/EntryTools.vue")
  assert.match(tools,/@entry-reference-change="edited"/)
  const changes=[]
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("s"),permissionCodes:vue.ref([])}
  const props=vue.reactive({kind:"warehouse",modelValue:"W",size:"cell",search:async()=>[
    {code:"W",name:"旧仓",snapshot:"W"},{code:"X",name:"新仓",snapshot:"X"}]})
  const picker=mountPicker(t,vue.effectScope(),session,props,(_,value)=>{props.modelValue=value})
  const el=vue.markRaw(new PickerNode())
  Object.assign(el,{matches:()=>false,blur(){},closest:s=>s===".reference-picker"?
    {querySelector:q=>q.includes(":popover-open")?picker.open.value:true}:true,
    removeAttribute:name=>changes.push(name),dispatchEvent:event=>{
      assert.equal(event.type,"entry-reference-change")
      assert.ok(event.bubbles)
      edited({target:el})
    }})
  picker.input.value=el
  const {edited,menu}=run("let revision=0,marked=el;\n"+
    tools.slice(tools.indexOf("function menu("),tools.indexOf("function move("))+
    tools.slice(tools.indexOf("function edited("),tools.indexOf("function locate(")),
    {el,history:{clear:()=>changes.push("clear")},undoable:{value:true}},"edited,menu")
  await picker.suggest("")
  assert.equal(menu(el),true)
  picker.choose(picker.choices.value[0])
  assert.deepEqual(changes,[])
  assert.equal(menu(el),false)
  await picker.suggest("")
  picker.choose(picker.choices.value[1])
  await vue.nextTick()
  assert.deepEqual(changes,["aria-invalid","clear"])
  await picker.suggest("")
  picker.choose()
  await vue.nextTick()
  assert.deepEqual(changes,["aria-invalid","clear","clear"])
})

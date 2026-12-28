import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { currentStep, groupGuidance, printChain, resequence } from "../../frontend/src/modules/production/routing/routingModel.ts"
import { mobileRights,safePage } from "../../frontend/src/modules/mobile/mobileModel.ts"
import { routeMobileQr } from "../../frontend/src/modules/mobile/mobileQrRouter.ts"
import { matrix } from "../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts"

const read=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")
const steps=[
  {productId:"a",seq:10,stepName:"焊接",workshop:"西厂",execMode:"IN_HOUSE",nextDestination:"送电泳厂"},
  {productId:"a",seq:20,stepName:"电泳",workshop:"",vendorName:"电泳厂",execMode:"OUTSOURCE",nextDestination:"入成品仓"}
]

test("current workshop, outsourced vendor and ambiguous destinations",()=>{
  assert.equal(currentStep(steps,"西厂"),0)
  assert.equal(currentStep(steps,"电泳厂"),1)
  assert.equal(currentStep([...steps,...steps],"西厂"),-1)
  assert.equal(currentStep(steps,"成品仓"),-1)
  assert.equal(currentStep(steps,""),-1)
  assert.match(printChain(steps,"电泳厂"),/【本步】电泳（电泳厂）→ 入成品仓/)
  assert.deepEqual(groupGuidance([steps[0],{...steps[0],productId:"b"},steps[1]]).map(s=>s.length),[2,1])
  const moved=structuredClone(steps).reverse()
  resequence(moved)
  assert.deepEqual(moved.map(s=>[s.seq,s.stepName]),[[10,"电泳"],[20,"焊接"]])
})

test("routing read and write remain distinct in navigation, controls and matrix",()=>{
  const rights=mobileRights(p=>p==="production.routing.read",id=>id==="production-routing")
  assert.equal(safePage("routing",rights),"routing")
  assert.equal(safePage("routing",mobileRights(p=>p==="production.routing.write",()=>true)),"home")
  assert.equal(safePage("routing",mobileRights(()=>true,()=>false)),"home")
  const codes=["production.routing.read","production.routing.write"]
  const result=matrix(codes.map(permissionCode=>({permissionCode,moduleName:"生产管理",permissionName:"工艺路线"})),codes)
  const row=result[0].rows[0]
  assert.equal(row.label,"工艺路线")
  assert.deepEqual(row.cells.map(c=>[c.permissionCode,c.column,c.editable]),[[codes[0],"读取",true],[codes[1],"录单",true]])
  const desk=read("modules/production/routing/RoutingDesk.vue")
  assert.match(desk,/v-if="write"[^>]*>\+ 新建工艺路线/)
  assert.match(desk,/<TableCore test-id="production-routing"/)
  assert.match(desk,/@pointerdown.capture="dismiss.pointerdown"/)
  assert.match(read("modules/master-data/MasterDataRecordPage.vue"),/persisted && productId && readOnly/)
})

test("home scan routes parts only with permission and leaves tickets and URLs separate",()=>{
  const seen=[]
  const actions={receive:t=>seen.push("ticket"),routing:code=>seen.push(code)}
  const all=mobileRights(()=>true,()=>true)
  assert.equal(routeMobileQr("CP-001",all,actions),"")
  assert.equal(routeMobileQr("BLD-RP:1:PJ-014",all,actions),"")
  assert.equal(routeMobileQr("BLD-PT:1:"+"a".repeat(43),all,actions),"")
  assert.ok(routeMobileQr("CP-001",{...all,routing:false},actions))
  assert.ok(routeMobileQr("https://example.com",all,actions))
  assert.deepEqual(seen,["CP-001","PJ-014","ticket"])
  for(const page of ["ReceiveDesk","MobileTransferReceiveView","TransitDesk"])
    assert.match(read("modules/inventory/plant-transfer-core/"+page+".vue"),/<RoutingGuide/)
})

import test from "node:test";
import assert from "node:assert/strict";
import {groupSources, validate, saveFields} from "../../frontend/src/modules/inventory/plant-transfer-core/transferBillModel.ts";

const header={billDate:"2026-12-28",sourceId:"a",targetId:"b"};
const line={productId:"p",qty:"0.0001",available:"99999999999999.9999"};

test("dispatch aggregates duplicate material rows without floating point rounding",()=>{
  const bill={...header,lines:[line,{...line,qty:"99999999999999.9998"}]};
  assert.equal(validate(bill,"OUT"),"");
  assert.match(validate({...bill,lines:[line,...bill.lines]},"OUT"),/超过可用量/);
  assert.match(validate({...bill,targetId:"a"},"OUT"),/不同/);
  for(const qty of ["0","-1","1e2","1.00001",""]) assert.ok(validate({...bill,lines:[{...line,qty}]},"OUT"));
});

test("partial receipts omit zero rows, reject over-receipts and keep source identity",()=>{
  const item={...line,lineId:"1",due:"0.0001"};
  const bill={...header,dispatchId:"x",lines:[item,{...item,lineId:"2",qty:"0"}]};
  assert.equal(validate(bill,"IN"),"");
  assert.deepEqual(saveFields(bill).lines,[{lineId:"1",productId:"p",qty:"0.0001",remark:undefined}]);
  assert.ok(validate({...bill,lines:[{...item,qty:"0"}]},"IN"));
  assert.match(validate({...bill,lines:[{...item,qty:"0.0002"}]},"IN"),/超过/);
  assert.deepEqual(groupSources([bill,{...bill,targetId:"c"},bill,{...bill,dispatchId:"y"}]).map(g=>g.length),[2,1,1]);
});

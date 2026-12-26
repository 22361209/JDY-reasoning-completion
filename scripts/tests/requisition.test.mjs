import { clientUuid } from "../../frontend/src/services/clientUuid.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const read=name=>readFileSync(new URL("../../frontend/src/app/"+name+".ts",import.meta.url),"utf8");
const src=read("tradeMath")+"\n"+read("requisition").replace(/^import .*$/gm,"");
const {validEntry,summary,canConfirm,retryKey,canGenerate}=Function("clientUuid",
  stripTypeScriptTypes(src).replace(/^export /gm,"")+"\nreturn {validEntry,summary,canConfirm,retryKey,canGenerate}"
)(clientUuid);

test("手工可增行，生产只改已有行且不能超过上限",()=>{
  const line={productCode:"P",id:"",qty:"1"};
  assert.ok(validEntry(line,true));
  assert.ok(!validEntry(line,false));
  assert.ok(!validEntry({...line,id:"x",sourceLimit:"0.9"},false));
  assert.ok(validEntry({...line,id:"x",sourceLimit:"1"},false));
});

test("已定价小计区分零与空价",()=>{
  const lines=[null,"",0,"1.23"].map(unitPrice=>({unitPrice,qty:"2",taxRate:13}));
  assert.deepEqual(summary(lines),{missing:2,subtotal:"2.78"});
});

test("只允许具备读和创建权限的已审有效请购转单",()=>{
  for (const type of ["MANUAL","PRODUCTION_PLAN","LEGACY_UNKNOWN"])
    for(const read of [true,false]) for(const create of [true,false])
      assert.equal(canGenerate(read,create,type,"AUDITED",false),read && create && type!=="LEGACY_UNKNOWN");
  assert.equal(canGenerate(true,true,"MANUAL","AUDITED",true),false);
});

test("供应商和精确币率分组保留服务端阻断与在途确认",()=>{
  const groups=["甲","乙"].map(supplierCode=>({supplierCode,key:{currencyCode:"EUR",exchangeRate:"7.123456"}}));
  assert.ok(canConfirm({groups}));
  for (const reason of ["待定价","缺供应商","汇率不明或不一致"])
    assert.ok(!canConfirm({groups,blockers:[{lineNo:1,reasons:[reason]}]},true));
  assert.ok(!canConfirm({groups,drafts:[{}]}));
  assert.ok(canConfirm({groups,drafts:[{}]},true));
  assert.ok(!canConfirm({groups:[]}));
});

test("重试沿用同一请求编号，改选清除",()=>{
  const key=retryKey(), initial=key.get();
  assert.equal(initial,key.get());
  key.reset();
  assert.notEqual(initial,key.get());
});

test("数量拒绝非十进制、超精度、负数与大数越界",()=>{
  const row={id:"a",qty:"999999999999.9998",sourceLimit:"999999999999.9998"};
  assert.ok(validEntry(row,false));
  for(const qty of ["0","-1","abc","1e2","0x10","Infinity","2.00001","999999999999.9999","1000000000000"," 1","+1"])
    assert.equal(validEntry({...row,qty},false),false,qty);
  assert.deepEqual(summary([" ","1e2","-1","invalid","0"].map(unitPrice=>({qty:"1",unitPrice}))),
    {missing:4,subtotal:"0.00"});
});

test("恢复请购请求编号后仍可幂等重试",()=>{
  const key=retryKey(),other=retryKey();
  const initial=key.get();
  other.restore(key.peek());
  assert.equal(other.get(),initial);
  other.reset();
  assert.notEqual(other.get(),initial);
});

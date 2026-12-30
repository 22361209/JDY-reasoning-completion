import test from "node:test"
import assert from "node:assert/strict"
import { formatDecimal, sumDecimals } from "../../frontend/src/shared/ui-constitution/numberFormat.ts"
import { formatDate, formatDateTime, bindAccountZone } from "../../frontend/src/shared/ui-constitution/dateFormat.ts"
import { columnText, columnType } from "../../frontend/src/components/table/columnValue.ts"

test("金额和单价保留精度，固定小数支持跨位进位及负值",()=>{
  assert.equal(formatDecimal("9007199254740993.123400","amount"),"9,007,199,254,740,993.1234")
  assert.equal(formatDecimal("9999999999999999.995","amount",2),"10000000000000000.00")
  assert.equal(formatDecimal("-1.005","amount",2),"-1.01")
  assert.equal(formatDecimal(-0.001,"amount",2),"0.00")
  assert.equal(formatDecimal("2","unitPrice"),"2.00")
  assert.equal(formatDecimal("09.50","rate"),"9.5")
  assert.equal(formatDecimal(1e-8,"quantity",8),"0.00000001")
  assert.equal(formatDecimal(1.2e21,"integer"),"1,200,000,000,000,000,000,000")
  assert.equal(formatDecimal(10.25,"fileSize",1),"10.3")
  assert.equal(formatDecimal("未知","quantity"),"未知")
  assert.equal(sumDecimals(["9007199254740993.00000001","0.00000002"]),"9007199254740993.00000003")
})

test("科学计数全程保留十进制有效位，异常值不显示",()=>{
  for (const n of [NaN, Infinity, -Infinity, "NaN", "+INFINITY", "-Infinity"])
    assert.equal(formatDecimal(n,"fileSize",1),"")
  assert.equal(formatDecimal("1E-7","quantity"),"0.0000001")
  assert.equal(formatDecimal("9007199254740993123456e-4","quantity",undefined,false),"900719925474099312.3456")
  assert.equal(formatDecimal("-.00123E+2","quantity"),"-0.123")
  assert.equal(formatDecimal("1e400","quantity",undefined,false),"1"+"0".repeat(400))
  assert.equal(formatDecimal("1e-999999999","quantity"),"1e-999999999")
})

test("账套切换、跨日、夏令时、墙钟和纯日期",()=>{
  let zone="Asia/Shanghai"
  bindAccountZone(()=>zone)
  const utc="2026-12-30T16:00:02.123456Z"
  assert.equal(formatDateTime(utc),"2026-12-31 00:00:02")
  assert.equal(formatDate(utc),"2026-12-31")
  assert.equal(formatDate("2026/2/3"),"2026-02-03")
  assert.equal(formatDateTime("2026-02-03 00:15:08.123+08"),"2026-02-03 00:15:08")
  assert.equal(formatDateTime("2026-02-03T00:15:08+0800"),"2026-02-03 00:15:08")
  assert.equal(formatDateTime(utc,{timeZone:"invalid/zone"}),"2026-12-31 00:00:02")
  zone="America/New_York"
  assert.equal(formatDateTime(utc,{seconds:false}),"2026-12-30 11:00")
  assert.equal(formatDateTime("2026-07-01T16:00:00Z"),"2026-07-01 12:00:00")
  assert.equal(formatDateTime("2026-12-30 09:01"),"2026-12-30 09:01:00")
  assert.equal(formatDateTime(utc,{timeZone:"Asia/Tokyo"}),"2026-12-31 01:00:02")
  assert.equal(formatDate("2026-12-30"),"2026-12-30")
  assert.equal(formatDate("2026-02-29"),"")
  assert.equal(formatDateTime(null),"")
  zone="Asia/Shanghai"
})

test("数值、日期和编码由列定义识别，动态列保留右对齐",()=>{
  for (const key of ["dispatchQty","stockAvailable","unitUsage","variancePending","boxes","lost","cbm"])
    assert.equal(columnType({key,title:""}),"quantity")
  assert.equal(columnType({key:"arbitrary",title:"",align:"right"}),"quantity")
  assert.equal(columnType({key:"updatedAt",title:""}),"datetime")
  assert.equal(columnType({key:"price",title:"",valueType:"code"}),"code")
  assert.equal(columnText("000023","code"),"000023")
  assert.equal(columnText("12345","amount"),"12,345.00")
})

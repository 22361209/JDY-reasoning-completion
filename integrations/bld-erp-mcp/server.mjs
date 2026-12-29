#!/usr/bin/env node
import { randomUUID } from "node:crypto";

const string = { type: "string", minLength: 1, maxLength: 100 };
const code = { ...string, maxLength: 80 };
const date = { type: "string", format: "date" };
const page = {
  page: { type: "integer", minimum: 1, maximum: 200 },
  size: { type: "integer", minimum: 1, maximum: 100 }
};
function schema(properties, required = []) {
  return { type: "object", properties, required, additionalProperties: false };
}
function decimal(scale,description,bounds) {
  return { description: description+"，高精度请传十进制字符串", oneOf: [
    { type: "string", pattern: "^(0|[1-9][0-9]{0,11})(\\.[0-9]{1,"+scale+"})?$" },
    { type: "number", ...bounds }
  ] };
}
const line = schema({
  productCode: code, warehouseCode: code, qty: decimal(4,"数量",{ exclusiveMinimum: 0 }),
  unitPrice: decimal(6,"人民币不含税单价",{ minimum: 0 }),
  taxRate: decimal(4,"百分数，例如 13",{ minimum: 0, maximum: 100 }),
  planDeliveryDate: date
}, ["productCode", "warehouseCode", "qty", "unitPrice", "taxRate"]);
function draft(partner) {
  return schema({
    partnerCode: { ...code, description: partner + "编码" }, billDate: date,
    remark: { type: "string", maxLength: 500 },
    lines: { type: "array", items: line, minItems: 1, maxItems: 100 },
    idempotencyKey: { type: "string", pattern: "^[a-zA-Z0-9_.:-]{1,128}$", description: "同一业务重试时必须沿用原键，新单换键" }
  }, ["partnerCode", "lines"]);
}
const orderFilters = { billNo: string, status: string, product: string, dateFrom: date, dateTo: date, ...page };
const analytics = schema({
  dateFrom: date, dateTo: date, product: string, customer: string,
  currency: { type: "string", enum: ["CNY","USD","EUR","HKD","JPY","GBP"] },
  basis: { type: "string", enum: ["ORDER", "OUTBOUND"], default: "ORDER", description: "按订单或实际出库统计，出库另需销售出库读取权限" },
  comparePreviousYear: { type: "boolean", default: false },
  compareFrom: date, compareTo: date,
  topN: { type: "integer", minimum: 1, maximum: 50, default: 10, description: "客户金额榜、数量榜及增长下滑名单各取前几名" }
}, ["dateFrom", "dateTo"]);
const {basis,compareFrom,compareTo,...common}=analytics.properties;
const ranked={...common,topN:{type:"integer",minimum:1,maximum:50,default:10}};
const inventory={q:string,warehouseCode:code};
const smallPage={page:page.page,size:{...page.size,maximum:50,default:20}};
const periodRank = {dateFrom:date,dateTo:date,product:string,topN:ranked.topN};
const tools = new Map([
  ["erp_purchase_analytics", ["analytics/purchase", "查供应商采购双榜和同比、逾期在途，按权限查准交率、同单位同币种价格波动及退货",
    schema({...periodRank,supplier:string,currency:ranked.currency,comparePreviousYear:ranked.comparePreviousYear},analytics.required)]],
  ["erp_production_analytics", ["analytics/production", "按权限查车间产量、逾期任务、四类报废和工艺路线",
    schema({...periodRank,workshop:string},analytics.required)]],
  ["erp_outsourcing_analytics", ["analytics/outsourcing", "查委外在制、逾期及外协厂毛坯池，成对提供日期可查区间收发和报废",
    schema({...periodRank,vendor:string})]],
  ["erp_quality_analytics", ["analytics/quality", "查检验合格率、不合格报告、高频超差项及未闭环待办",
    schema(periodRank,analytics.required)]],
  ["erp_boss_brief", ["analytics/boss-brief", "按权限查今天、本周至今或本月至今的经营晨报",
    schema({window:{type:"string",enum:["TODAY","WEEK","MONTH"],default:"TODAY"}})]],
  ["erp_sales_trends", ["analytics/sales-trends", "查月季销售走势、畅销滞销型号、报价转化、交期和获授权的退货统计",
    schema({...ranked,basis,granularity:{type:"string",enum:["MONTH","QUARTER"],default:"MONTH"}},analytics.required)]],
  ["erp_inventory_analytics", ["analytics/inventory", "查安全库存、无动销库存、分类和仓库分布及获授权的参考货值",
    schema({...inventory,dormantDays:{type:"integer",minimum:1,maximum:3650,default:90},topN:ranked.topN})]],
  ["erp_inventory_movements", ["analytics/inventory-movements", "按物料查期初、出入库、期末结存和最近流水",
    schema({...inventory,dateFrom:date,dateTo:date,...smallPage},analytics.required)]],
  ["erp_bom_kitting", ["analytics/bom-kitting", "传 productCode 和 qty 试算齐套，或传 mode PLAN/TASK 查计划或任务，可按单号和关键词筛选",
    schema({productCode:code,qty:line.properties.qty,mode:{type:"string",enum:["PLAN","TASK"]},billNo:string,q:string,...smallPage})]],
  ["erp_trade_and_margin", ["analytics/trade-and-margin", "查授权范围内的销售出库和采购入库净额、参考估算毛利及同期数据，不含收付款核销",
    schema({...ranked,supplier:string},analytics.required)]],
  ["erp_whoami", ["whoami", "查看当前密钥、账套、权限及到期时间", schema({})]],
  ["erp_query_stock", ["stock", "按物料关键词和仓库编码查即时、锁定、可用及在途库存", schema({ q: string, warehouseCode: code, ...page })]],
  ["erp_query_shortage", ["shortage", "按编码、名称或规格型号查未交销售订单、现货缺口与扣除获授权的采购在途和生产在制后的净缺口，可分仓", schema({ q: string, warehouseCode: code, ...page })]],
  ["erp_sales_analytics", ["analytics/sales", "按日期、客户和型号统计销量、不含税销售额、订单数和型号数。返回金额与数量双榜，支持去年同期或成对自定义对比日期、增长和下滑客户。多币种分列，汇率不全时仅按数量排名，见 rankingNote", analytics]],
  ["erp_search_materials", ["materials", "按编码、名称或规格找物料及默认仓和售价", schema({ q: string, ...page })]],
  ["erp_query_sales_orders", ["sales-orders", "按单号、客户、状态、日期或型号查销售订单、明细和交期", schema({ ...orderFilters, customer: string })]],
  ["erp_query_purchase_orders", ["purchase-orders", "按单号、供应商、状态、日期或型号查采购订单、明细、交期和在途量", schema({ ...orderFilters, supplier: string })]],
  ["erp_query_production_tasks", ["production-tasks", "按单号、物料、规格型号或车间查任务进度和交期", schema({ q: string, status: string, ...page })]],
  ["erp_query_price_history", ["prices/history", "查客户或供应商价目及授权范围内的历史成交价", schema({ partnerType: { type: "string", enum: ["customer", "supplier"] }, partner: string, q: string, ...page })]],
  ["erp_create_sales_order_draft", ["drafts/sales-orders", "经用户确认后建销售订单草稿，等待真人审核，不自动过账", draft("客户")]],
  ["erp_create_purchase_order_draft", ["drafts/purchase-orders", "经用户确认后建采购订单草稿，等待真人审核，不自动过账", draft("供应商")]]
]);

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value;
}

function validRange(from,to) {
  if (!from || !to) return true;
  const year = Number(from.slice(0,4)) + 5;
  if (year > 9999) return from <= to;
  const limit = String(year).padStart(4,"0") + from.slice(4);
  return from <= to && to <= (isCalendarDate(limit) ? limit : limit.slice(0,8) + "28");
}

function validPeriods({dateFrom,dateTo,compareFrom,compareTo}) {
  return validRange(dateFrom,dateTo) && Boolean(compareFrom) === Boolean(compareTo)
    && validRange(compareFrom,compareTo);
}

function valid(v, spec) {
  if (typeof v === "string" && spec.minLength && !v.trim()) return false;
  if (typeof v === "string" && /[\u0000-\u001f\u007f-\u009f]/.test(v)) return false;
  if (spec.oneOf) {
    const [format,bounds] = spec.oneOf;
    if (typeof v !== "number" && typeof v !== "string" || !valid(String(v),format)) return false;
    const [whole,fraction=""] = String(v).split(".");
    if (typeof v === "number" && BigInt(whole+fraction) > BigInt(Number.MAX_SAFE_INTEGER)) return false;
    if (bounds.exclusiveMinimum === 0 && !/[1-9]/.test(String(v))) return false;
    if (bounds.maximum === 100 && (BigInt(whole)>100n || whole==="100" && /[1-9]/.test(fraction))) return false;
    return true;
  }
  switch (spec.type) {
    case "object": return !!v && typeof v === "object" && !Array.isArray(v)
      && spec.required.every(k => Object.hasOwn(v,k))
      && Object.entries(v).every(([k,x]) => Object.hasOwn(spec.properties,k) && valid(x,spec.properties[k]));
    case "array": return Array.isArray(v) && v.length >= spec.minItems && v.length <= spec.maxItems && v.every(x => valid(x,spec.items));
    case "string": return typeof v === "string" && !(v.length < spec.minLength || v.length > spec.maxLength)
      && (!spec.enum || spec.enum.includes(v)) && (!spec.pattern || new RegExp(spec.pattern).test(v))
      && (spec.format !== "date" || isCalendarDate(v));
    case "boolean": return typeof v === "boolean";
    case "integer": if (!Number.isInteger(v)) return false;
    // fall through
    case "number": return Number.isFinite(v) && !(v < spec.minimum || v > spec.maximum || v <= spec.exclusiveMinimum);
    default: return false;
  }
}

const MAX_LINE=1024*1024, MAX_RESPONSE=4*MAX_LINE;
async function* lines(stream) {
  const line=Buffer.alloc(MAX_LINE);
  let size=0, discard=false;
  for await (const chunk of stream) {
    let start=0;
    while (start<chunk.length) {
      const end=chunk.indexOf(10,start);
      const stop=end<0?chunk.length:end;
      if (!discard) {
        if (size+stop-start>MAX_LINE) {
          discard=true;
          yield null;
        } else size+=chunk.copy(line,size,start,stop);
      }
      if (end<0) break;
      if (!discard) yield line.toString("utf8",0,size);
      size=0;
      discard=false;
      start=end+1;
    }
  }
  if (size && !discard) yield line.toString("utf8",0,size);
}

async function readResponse(response) {
  if (Number(response.headers.get("content-length"))>MAX_RESPONSE) {
    await response.body?.cancel();
    throw new Error();
  }
  const reader=response.body.getReader();
  const chunks=[];
  let total=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.byteLength;
      if (total>MAX_RESPONSE) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const raw=Buffer.concat(chunks,total).toString("utf8");
  return { raw, data:JSON.parse(raw) };
}

const result = (text, isError = false) => ({ content: [{ type: "text", text }], isError });
async function call(path, args) {
  const token = process.env.BLD_ERP_API_TOKEN;
  let base;
  try { base = new URL(process.env.BLD_ERP_BASE_URL); } catch { return result("请检查 ERP 地址", true); }
  if (!["https:", "http:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/"
      || base.search || base.hash || !/^bld_live_[a-f0-9]{64}$/.test(token ?? "")) return result("请检查 ERP 地址和 API 密钥", true);
  const url = new URL("/api/open/v1/" + path, base);
  const write = path.startsWith("drafts/");
  const { idempotencyKey = randomUUID(), ...body } = args;
  const headers = { Authorization: "Bearer " + token };
  if (write) {
    headers["X-Idempotency-Key"] = idempotencyKey;
    headers["Content-Type"] = "application/json";
  } else url.search = new URLSearchParams(body);
  const receipt = write ? " 幂等键 " + idempotencyKey.replaceAll(token,"[已隐藏]") : "";
  try {
    const response = await fetch(url, { method: write ? "POST" : "GET", headers,
      body: write ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!response.ok) {
      await response.body?.cancel();
      return result("ERP 请求失败，HTTP " + response.status + receipt, true);
    }
    const {raw,data} = await readResponse(response);
    if (write && (data?.status !== "DRAFT" || !data.billNo)) throw new Error();
    const hint=data?.replayed===true ? "已复用原幂等回执，请查询当前单据状态。" : "已创建草稿，等待真人审核。";
    return result(((write ? hint + receipt + "\n" : "") + raw).replaceAll(token,"[已隐藏]"));
  } catch {
    return result((write ? "结果未确认，请沿用原幂等键重试。" : "无法读取 ERP 响应。") + receipt, true);
  }
}

const send = message => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const error = (id,code,message) => send({ id,error: { code,message } });
const versions = ["2025-11-25","2025-06-18","2025-03-26","2024-11-05"];
// Inspect the original decimal lexeme before a rounded JS number can reach ERP.
function exactDecimal(key,value,context) {
  if (typeof value==="number" && ["qty","unitPrice","taxRate"].includes(key)) {
    const source=context?.source;
    if (!source || !/^(0|[1-9]\d{0,11})(\.\d+)?$/.test(source)
        || (source.split(".")[1]?.length ?? 0)>(key==="unitPrice"?6:4)) return null;
    const normalized=source.includes(".") ? source.replace(/0+$/,"").replace(/\.$/,"") : source;
    if (normalized!==String(value)) return null;
  }
  return value;
}
for await (const input of lines(process.stdin)) {
  if (input===null) { error(null,-32600,"请求过大"); continue; }
  let request;
  try { request = JSON.parse(input,exactDecimal); } catch { error(null,-32700,"JSON 格式错误"); continue; }
  if (request?.jsonrpc !== "2.0" || typeof request.method !== "string") { error(null,-32600,"无效请求"); continue; }
  const { id,method,params } = request;
  if (id === undefined) continue;
  if (method === "initialize") send({ id,result: {
    protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
    capabilities: { tools: {} }, serverInfo: { name: "bld-erp",version: "1.0.0" }
  } });
  else if (method === "ping") send({ id,result: {} });
  else if (method === "tools/list") send({ id,result: { tools: [...tools].map(([name,[path,description,inputSchema]]) =>
    ({ name,description,inputSchema,annotations: { readOnlyHint: !path.startsWith("drafts/"),destructiveHint: false, idempotentHint: !path.startsWith("drafts/") } })) } });
  else if (method === "tools/call") {
    const tool = tools.get(params?.name);
    const args = params?.arguments ?? {};
    if (!tool || !valid(args,tool[2]) || !validPeriods(args) || (args.comparePreviousYear && args.dateFrom?.startsWith("0001"))
      || (tool[0]==="analytics/outsourcing" && Boolean(args.dateFrom)!==Boolean(args.dateTo))
      || (tool[0]==="analytics/bom-kitting" && (args.mode ? args.qty!==undefined || args.productCode!==undefined
        : !args.productCode?.trim() || args.qty===undefined || Object.keys(args).length!==2))) error(id,-32602,"工具或参数无效");
    else send({ id,result: await call(tool[0],args) });
  } else error(id,-32601,"方法不存在");
}

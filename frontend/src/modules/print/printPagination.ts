import { formatDecimal } from "../../shared/ui-constitution/numberFormat.ts"
import { printColumnLabel } from "../../app/displayMode";
import type { PrintCapability, PrintData, PrintLayout } from "../../services/documentApi";

type Column = PrintLayout["table"]["columns"][number];
type Line = PrintData["lines"][number];
type Row = { cells: string[]; height: number };
type Sheet = { rows: Row[]; repeat: boolean; remaining: number; end: boolean };

export function paperBox(page: PrintLayout["page"]) {
  const dimensions = page.size === "A4" ? [210,297] : [148,210];
  const [width,height] = page.orientation === "LANDSCAPE" ? dimensions.reverse() : dimensions;
  const [top,right,bottom,left] = page.marginMm.map(Number);
  const mm = (n:number) => Math.round(n*100);
  return { width,height, innerWidth:(mm(width)-mm(left)-mm(right))/100, innerHeight:(mm(height)-mm(top)-mm(bottom))/100 };
}

// Allocate hundredths of a percent, freezing columns that hit either bound.
export function normalizeColumnWidths(columns: Column[]) {
  const result = columns.map(c => ({...c}));
  const active = result.filter(c => c.visible);
  if (active.length < 2 || active.length > 33) return result;
  const weights = active.map(c => Math.max(0.01,Math.min(100,Number(c.widthPct) || 0)));
  const bounded = (value:number) => Math.max(300,Math.min(8000,value));
  let lo = 0;
  let hi = 8000 / Math.min(...weights);
  for (let step=0;step<60;step++) {
    const scale = (lo+hi)/2;
    if (weights.reduce((sum,w) => sum+bounded(w*scale),0) > 10000) hi = scale;
    else lo = scale;
  }
  const exact = weights.map(w => bounded(w*lo));
  const units = exact.map(Math.floor);
  const rest = 10000-units.reduce((a,b) => a+b,0);
  const order = active.map((_,i)=>i).sort((a,b)=>(exact[b]-units[b])-(exact[a]-units[a]));
  for (const i of order.slice(0,rest)) units[i]++;
  active.forEach((c,i) => { c.widthPct = units[i]/100; });
  return result;
}

export const widthWarning = "可见列宽合计须为 100%";
export function validateDraftLayoutLocally(layout: PrintLayout, capability?:PrintCapability) {
  const lists = [layout?.header?.fields,layout?.table?.columns,layout?.summary?.fields,layout?.signatures?.slots];
  if (!Array.isArray(layout?.page?.marginMm) || typeof layout?.footer?.footerNote!=="string"
      || lists.some(list=>!Array.isArray(list) || !list.every(f=>typeof f?.key==="string" && typeof f.label==="string" && typeof f.visible==="boolean"))
      || [layout.header.headerNote,layout.header.companyName,layout.header.titleOverride].some(t=>typeof t!=="string"))
    return "打印版式结构不完整";
  if (!["A4","A5"].includes(layout.page.size) || !["PORTRAIT","LANDSCAPE"].includes(layout.page.orientation))
    return "无效纸张或方向";
  if (layout.page.marginMm.length!==4) return "请填写四边边距";
  const {innerWidth,innerHeight} = paperBox(layout.page);
  const {copies,marginMm} = layout.page;
  if (!Number.isInteger(copies) || copies<1 || copies>5) return "联次须为 1 至 5 的整数";
  if (marginMm.some(n => !Number.isFinite(n) || n<0 || n>50 || Number(formatDecimal(n, "quantity", 2, false))!==n)
      || Math.round(Math.min(innerWidth,innerHeight)*100)<6000) return "边距须为 0 至 50 mm，最多两位小数，版心至少 60 mm";
  const columns = layout.table.columns;
  function invalid(fields:{key:string}[], defs?:{key:string}[]) {
    const keys = fields.map(f=>f.key);
    const allowed = new Set(defs?.map(f=>f.key));
    return new Set(keys).size!==keys.length || (defs && keys.some(k=>!allowed.has(k)));
  }
  if (invalid(columns,capability?.lineColumns) || invalid(layout.header.fields,capability?.headerFields)
      || invalid(layout.summary.fields,capability?.summaryFields)
      || invalid(layout.signatures.slots,["maker","auditor","finance","warehouse","receiver"].map(key=>({key}))))
    return "版式含未知或重复字段";
  const visible = columns.filter(c => c.visible);
  if (!visible.length) return "至少显示一列";
  if (visible.length===1) return "至少显示两列才能配平至 100%";
  if (columns.some(c => !Number.isFinite(c.widthPct) || c.widthPct<(c.visible ? 3 : 0) || c.widthPct>80))
    return "可见列宽须为 3 至 80%，隐藏列宽须为 0 至 80%";
  if (Math.abs(visible.reduce((s,c) => s+c.widthPct,0)-100)>0.010000001) return widthWarning;
  return "";
}

function displayColumns(layout: PrintLayout, mode: PrintData["displayMode"], type: string) {
  const columns = layout.table.columns.map(c => ({...c,label:printColumnLabel(type,c.key,c.label)}));
  for (const suffix of ["Code","Name"]) {
    const own = columns.find(c => c.key==="own"+suffix);
    const partner = columns.find(c => c.key==="partner"+suffix);
    if (!partner || !own || !(own.visible || partner.visible)) continue;
    if (mode==="BOTH" && layout.codeMode==="BOTH") continue;
    own.visible = mode!=="PARTNER";
    partner.visible = mode==="PARTNER" || (mode==="BOTH" && suffix==="Code");
  }
  const shown = columns.filter(c => c.visible && (mode !== "PARTNER" ||
    !["ownCode","ownName","productCode","productName","sourceOrderNo","sourceBillNo"].includes(c.key)));
  if (mode==="PARTNER") {
    const name = shown.findIndex(c=>c.key==="partnerName");
    const code = shown.findIndex(c=>c.key==="partnerCode");
    if (name>code+1 && code>=0) shown.splice(code+1,0,...shown.splice(name,1));
  }
  for (const c of shown) if (!c.widthPct) c.widthPct = 3;
  const total = shown.reduce((s,c) => s+Number(c.widthPct),0);
  return shown.map(c => ({...c,widthPct: 100*c.widthPct/total}));
}

// One full-width glyph per em. Pre-wrap cells so continuation pages use the same breaks as preview.
function wrap(text: string, mm: number, font = 2.6) {
  if (text.length>16384 || Array.from(text).length>8192) throw new Error("单格超过 8192 字符");
  if (!Number.isFinite(mm) || !Number.isFinite(font) || font<=0 || mm<=0) throw new Error("列宽不足");
  const count = Math.max(1,Math.floor(mm/font));
  return text.split(/\r?\n/).flatMap(part => {
    const chars = Array.from(part);
    return Array.from({length:Math.max(1,Math.ceil(chars.length/count))},(_,i) => chars.slice(i*count,(i+1)*count).join(""));
  });
}

const numeric = new Set(["lineNo","qty","completedQty","totalCompleted","totalQty","unitPrice","taxRate"]);
const money = new Set(["amount","taxAmount","priceTaxTotal","baseAmount","netTotal","taxTotal","grossTotal","totalAmount"]);

// Preserve the server's decimal strings, including quantities beyond Number.MAX_SAFE_INTEGER.
function paperValue(key:string, raw:string) {
  if (!(numeric.has(key) || money.has(key)) || !/^-?\d+(?:\.\d+)?$/.test(raw)) return raw;
  const [whole, fraction=""] = raw.split(".");
  const tail=money.has(key) ? fraction.padEnd(2,"0").slice(0,2) : fraction.replace(/0+$/,"");
  const digits=key==="lineNo" ? whole : whole.replace(/\B(?=(\d{3})+(?!\d))/g,",");
  return tail ? digits+"."+tail : digits;
}

export function paginate(layout: PrintLayout, data: PrintData, allowUnbalancedWidths=false, maxRows=0) {
  const error = validateDraftLayoutLocally(layout);
  if (error && !(allowUnbalancedWidths && error===widthWarning)) throw new Error(error);
  const validRow = (row:unknown) => row && typeof row==="object" && !Array.isArray(row)
    && Object.values(row).every(v=>typeof v==="string");
  if (!Array.isArray(data?.lines) || !validRow(data.header) || !validRow(data.summary)
      || typeof data.template?.documentTitle!=="string" || !["OWN","PARTNER","BOTH"].includes(data.displayMode))
    throw new Error("打印数据结构不完整");
  if (data.lines.length>5000) throw new Error("超过 5000 行打印上限");
  if (!data.lines.every(validRow)) throw new Error("打印明细格式错误");
  const box = paperBox(layout.page);
  const {innerWidth:w,innerHeight:h} = box;
  const columns = displayColumns(layout,data.displayMode,data.documentType ?? data.template.documentType ?? layout.documentType);
  const fields = layout.header.fields.filter(f => f.visible && f.key !== "customerPoNo").map(f => f.label+"："+(data.header[f.key] ?? ""));
  if (layout.header.showPrintTime) fields.push("打印时间：0000/00/00 00:00:00");
  const grid = w>=130 ? 3 : 2;
  let headerHeight = 5;
  for (let i=0;i<fields.length;i+=grid)
    headerHeight += 4*Math.max(...fields.slice(i,i+grid).map(t => wrap(t,w/grid-2).length));
  const title = layout.header.titleOverride || data.template.documentTitle || data.documentType;
  headerHeight += wrap(title,w,4.6).length*7;
  if (layout.header.companyName) headerHeight += wrap(layout.header.companyName,w,3.4).length*5;
  if (layout.header.headerNote) headerHeight += wrap(layout.header.headerNote,w).length*4;
  const footer = 8+4*wrap(layout.footer.footerNote,w).length;
  const summary = layout.summary.visible ? layout.summary.fields.filter(f => f.visible)
    .map(f => f.label+"："+paperValue(f.key,data.summary[f.key] ?? "")).join("　") : "";
  const slots = layout.signatures.visible ? layout.signatures.slots.filter(s => s.visible) : [];
  const signatures = slots.map(s => {
    const name=s.key==="maker" ? data.header.createdByName : s.key==="auditor" ? data.header.auditorName : "";
    return s.label+"："+(name || "________");
  }).join("　");
  const hasEnd = !!(summary || signatures || layout.signatures.showSeal);
  const endHeight = !hasEnd ? 0 : 5+(summary ? wrap(summary,w).length*4 : 0)
    + (signatures ? wrap(signatures,w).length*5+4 : 0)+(layout.signatures.showSeal ? 13 : 0);
  const widths = columns.map(c => w*c.widthPct/100-1.3);
  const font = Math.min(2.6,...widths);
  if (!columns.length || font<1) throw new Error("列宽不足");
  let wrapped = 0;
  const cells = (line?: Line) => columns.map((c,i) => {
    const text = line ? paperValue(c.key,line[c.key] ?? "") : c.label;
    const number = line && (numeric.has(c.key) || money.has(c.key)) && /^-?[\d,.]+$/.test(text);
    const lines = number ? [text] : wrap(text,widths[i],font);
    wrapped += lines.length;
    if (wrapped>200000) throw new Error("总折行数超限");
    return lines;
  });
  const labels = cells();
  const headHeight = 2+4*Math.max(...labels.map(cell => cell.length));
  const available = h-headerHeight-footer;
  if (available-headHeight<6 || available-(layout.table.repeatHead ? headHeight : 0)<endHeight+(data.lines.length ? 6 : 0))
    throw new Error("版心不足，请减少列数、缩短文字或调整纸张方向及边距。");
  const sheets: Sheet[] = [];
  function next() {
    if ((sheets.length+1)*layout.page.copies>1000) throw new Error("总页数超过 1000 页");
    const repeat = !sheets.length || layout.table.repeatHead;
    const sheet: Sheet = {rows:[],repeat,remaining:available-(repeat ? headHeight : 0),end:false};
    sheets.push(sheet);
    return sheet;
  }
  let page = next();
  data.lines.forEach((line,index) => {
    if (maxRows > 0 && page.rows.length >= maxRows) page = next();
    const parts = cells(line);
    const size = Math.max(...parts.map(cell => cell.length));
    const reserve = index===data.lines.length-1 ? endHeight : 0;
    const full = available-(layout.table.repeatHead ? headHeight : 0);
    if (page.rows.length && size*4+2+reserve>page.remaining && size*4+2+reserve<=full) page = next();
    for (let start=0;start<size;) {
      if (page.remaining<6) page = next();
      let count = Math.min(size-start,Math.floor((page.remaining-2)/4));
      if (reserve && count>1 && start+count===size && count*4+2+reserve>page.remaining && full>=reserve+6)
        count--;
      const height = count*4+2;
      page.rows.push({cells:parts.map(cell => cell.slice(start,start+count).join("\n")),height});
      page.remaining -= height;
      start += count;
    }
  });
  if (page.remaining<endHeight) page = next();
  page.end = hasEnd;
  const pages = Array.from({length:layout.page.copies},(_,copy) =>
    sheets.map((sheet,i) => ({...sheet,copy:copy+1,no:i+1,count:sheets.length}))).flat();
  const cellStyle = (i:number,value:string) => {
    const column=columns[i];
    if (!(numeric.has(column.key) || money.has(column.key)) || !/^-?[\d,.]+$/.test(value))
      return {textAlign:column.align};
    return {textAlign:"right" as const, whiteSpace:"nowrap" as const, fontSize:Math.min(font,widths[i]/(.58*value.length))+"mm"};
  };
  return {box,columns,cellStyle,title,grid,labels:labels.map(cell => cell.join("\n")),headHeight,font,summary,signatures,pages};
}

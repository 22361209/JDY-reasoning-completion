import type { PrintData, PrintLayout } from "../../services/documentApi";

type Column = PrintLayout["table"]["columns"][number];
type Line = PrintData["lines"][number];
type Row = { cells: string[]; height: number };
type Sheet = { rows: Row[]; repeat: boolean; remaining: number; end: boolean };

export function paperBox(page: PrintLayout["page"]) {
  const dimensions = page.size === "A4" ? [210,297] : [148,210];
  const [width,height] = page.orientation === "LANDSCAPE" ? dimensions.reverse() : dimensions;
  const [top,right,bottom,left] = page.marginMm.map(Number);
  return { width,height, innerWidth: width-left-right, innerHeight: height-top-bottom };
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
  const units = weights.map(w => Math.floor(bounded(w*lo)));
  let rest = 10000-units.reduce((a,b) => a+b,0);
  active.forEach((c,i) => {
    const extra = rest>0 && units[i]<8000 ? 1 : 0;
    rest -= extra;
    c.widthPct = (units[i]+extra)/100;
  });
  return result;
}

export function validateDraftLayoutLocally(layout: PrintLayout) {
  const {innerWidth,innerHeight} = paperBox(layout.page);
  const {copies,marginMm} = layout.page;
  if (!Number.isInteger(copies) || copies<1 || copies>5) return "联次须为 1 至 5 的整数";
  if (marginMm.some(n => !Number.isFinite(n) || n<0 || n>50 || Number(n.toFixed(2))!==n)
      || Math.min(innerWidth,innerHeight)<60) return "边距须为 0 至 50 mm，最多两位小数，版心至少 60 mm";
  const columns = layout.table.columns;
  const visible = columns.filter(c => c.visible);
  if (!visible.length) return "至少显示一列";
  if (columns.some(c => !Number.isFinite(c.widthPct) || c.widthPct<(c.visible ? 3 : 0) || c.widthPct>80))
    return "可见列宽须为 3 至 80%，隐藏列宽须为 0 至 80%";
  if (Math.abs(visible.reduce((s,c) => s+c.widthPct,0)-100)>0.010000001) return "可见列宽合计须为 100%";
  return "";
}

function displayColumns(layout: PrintLayout, mode: PrintData["displayMode"]) {
  const columns = layout.table.columns.map(c => ({...c}));
  for (const suffix of ["Code","Name"]) {
    const own = columns.find(c => c.key==="own"+suffix);
    const partner = columns.find(c => c.key==="partner"+suffix);
    if (!partner || !own || !(own.visible || partner.visible)) continue;
    if (mode==="BOTH" && layout.codeMode==="BOTH") continue;
    own.visible = mode!=="PARTNER";
    partner.visible = mode!=="OWN";
  }
  const shown = columns.filter(c => c.visible);
  for (const c of shown) if (!c.widthPct) c.widthPct = 3;
  const total = shown.reduce((s,c) => s+Number(c.widthPct),0);
  return shown.map(c => ({...c,widthPct: 100*c.widthPct/total}));
}

// One full-width glyph per em. Pre-wrap cells so continuation pages use the same breaks as preview.
function wrap(text: string, mm: number, font = 2.6) {
  const count = Math.max(1,Math.floor(mm/font));
  return text.split(/\r?\n/).flatMap(part => {
    const chars = Array.from(part);
    return Array.from({length:Math.max(1,Math.ceil(chars.length/count))},(_,i) => chars.slice(i*count,(i+1)*count).join(""));
  });
}

export function paginate(layout: PrintLayout, data: PrintData) {
  const box = paperBox(layout.page);
  const {innerWidth:w,innerHeight:h} = box;
  const columns = displayColumns(layout,data.displayMode);
  const fields = layout.header.fields.filter(f => f.visible).map(f => f.label+"："+(data.header[f.key] ?? ""));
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
    .map(f => f.label+"："+(data.summary[f.key] ?? "")).join("　") : "";
  const slots = layout.signatures.visible ? layout.signatures.slots.filter(s => s.visible) : [];
  const signatures = slots.map(s => s.label+"：________").join("　");
  const endHeight = 5+(summary ? wrap(summary,w).length*4 : 0)
    + (signatures ? wrap(signatures,w).length*5+4 : 0)+(layout.signatures.showSeal ? 13 : 0);
  const widths = columns.map(c => w*c.widthPct/100-1.3);
  const font = Math.min(2.6,...widths);
  const cells = (line?: Line) => columns.map((c,i) => wrap(line ? line[c.key] ?? "" : c.label,widths[i],font));
  const labels = cells();
  const headHeight = 2+4*Math.max(...labels.map(cell => cell.length));
  const available = h-headerHeight-footer;
  if (!columns.length || font<1 || available-headHeight<6 || available-(layout.table.repeatHead ? headHeight : 0)<endHeight)
    throw new Error("版心不足，请减少列数、缩短文字或调整纸张方向及边距。");
  const sheets: Sheet[] = [];
  function next() {
    const repeat = !sheets.length || layout.table.repeatHead;
    const sheet: Sheet = {rows:[],repeat,remaining:available-(repeat ? headHeight : 0),end:false};
    sheets.push(sheet);
    return sheet;
  }
  let page = next();
  data.lines.forEach((line,index) => {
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
  page.end = true;
  const pages = Array.from({length:layout.page.copies},(_,copy) =>
    sheets.map((sheet,i) => ({...sheet,copy:copy+1,no:i+1,count:sheets.length}))).flat();
  return {box,columns,title,grid,labels:labels.map(cell => cell.join("\n")),headHeight,font,summary,signatures,pages};
}

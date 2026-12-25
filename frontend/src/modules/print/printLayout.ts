import type { PrintLayout as PrintLayoutV1, PrintLayoutField, PrintCapability } from "../../services/documentApi";
export type { PrintLayoutV1 };
export type PrintLayout = PrintLayoutV1 | PrintLayoutV2;
type Align = "left" | "center" | "right";
type Style = {fontId:"SANS"|"SONG"|"HEI"|"MONO"; sizePt:number; bold:boolean; color:string; align:Align};
const zones = ["company","title","header","tableHead","tableBody","summary","footer","signature"] as const;
type Copies = {copyMode:"CARBON_SINGLE"; copies:1; carbonPlacement:"RIGHT_VERTICAL"|"FOOTER_RIGHT"|"NONE"; carbonText:string}
  | {copyMode:"PLAIN_MULTI"; copies:number; copyLabels:string[]};
export interface PrintLayoutV2 {
  schemaVersion:2; documentType:string; codeMode:PrintLayoutV1["codeMode"];
  page: Copies & {
    size:"A4"|"A5"|"CUSTOM"; orientation:"PORTRAIT"|"LANDSCAPE"; widthMm:number; heightMm:number;
    margins:{topMm:number;rightMm:number;bottomMm:number;leftMm:number}; offset:{xMm:number;yMm:number};
    preset:"DOT_MATRIX"|"LASER"; qrCode:{enabled:boolean;placement:"TOP_RIGHT"};
  };
  styles:Record<typeof zones[number],Style>;
  header:PrintLayoutV1["header"] & {columns:2|3|4};
  table:{repeatHead:boolean;headMinHeightMm:number;rowMinHeightMm:number;fixedRowsPerPage:number;
    overflowMode:"WRAP"|"TRUNCATE";columns:(PrintLayoutField & {widthMm:number;align?:Align})[]};
  summary:{showTotalQty:boolean;showPageSubtotal:boolean;showAmountUpper:boolean;showTotalAmount:boolean};
  signature:{visible:boolean;showSeal:boolean;placement:"AFTER_SUMMARY"|"PAGE_BOTTOM"|"BEFORE_TABLE";columns:number;gapMm:number;
    slots:(PrintLayoutField & {kind:"LINE"|"DATE"|"TEXT";lineWidthMm:number})[]};
  footer:{leftText:string;showPageNumber:boolean;showCopyLabel:boolean};
}
export const paperPresets = {A4:[210,297], A5:[148,210], DOT_HALF:[241,140], DOT_THIRD:[241,93], NARROW_HALF:[210,140]} as const;
export const carbonDefaults = {copyMode:"CARBON_SINGLE",copies:1,carbonPlacement:"RIGHT_VERTICAL",
  carbonText:"白联：存根 ｜ 红联：财务 ｜ 黄联：客户回单"} as const;
const hundredths = (n:number) => Math.round(n*100);

export function upgradeV1LayoutToV2(v1:PrintLayoutV1, docType:string):PrintLayoutV2 {
  // Copy only the editable arrays. Vue reactive proxies cannot be structured-cloned.
  const {page,signatures,summary,footer,header} = v1;
  const table = {...v1.table,columns:v1.table.columns.map(c=>({...c}))};
  const {size,orientation,copies} = page;
  const [short,long] = paperPresets[size];
  const [widthMm,heightMm] = orientation==="PORTRAIT" ? [short,long] : [long,short];
  const [topMm,rightMm,bottomMm,leftMm] = page.marginMm;
  const available = hundredths(widthMm)-hundredths(leftMm)-hundredths(rightMm);
  for (const suffix of ["Code","Name"]) {
    const own = table.columns.find(c=>c.key==="own"+suffix);
    const partner = table.columns.find(c=>c.key==="partner"+suffix);
    if (!own || !partner || v1.codeMode==="BOTH" || !(own.visible || partner.visible)) continue;
    own.visible = v1.codeMode==="OWN";
    partner.visible = !own.visible;
  }
  const weights = table.columns.map(c=>c.visible ? c.widthPct || 3 : 0);
  const total = weights.reduce((a,b)=>a+b,0);
  if (!Number.isFinite(total) || total<=0) throw new Error("旧模板缺少可见列");
  const exact = weights.map(w=>available*w/total);
  const units = exact.map(Math.floor);
  const order = units.map((n,i)=>({i,fraction:exact[i]-n})).sort((a,b)=>b.fraction-a.fraction);
  for (const {i} of order.slice(0,available-units.reduce((a,b)=>a+b,0))) units[i]++;
  const columns = table.columns.map(({widthPct,...c},i)=>({...c,widthMm:(c.visible ? units[i] : Math.round(available*widthPct/100))/100}));
  const slots:PrintLayoutV2["signature"]["slots"] = signatures.slots.map(s=>({...s,kind:"LINE",lineWidthMm:25}));
  if (docType==="sales-out") slots.push({key:"custom_receipt_date",label:"收货日期",kind:"DATE",visible:true,lineWidthMm:40});
  const shown = (key:string)=>summary.visible && summary.fields.some(f=>f.key===key && f.visible);
  return {schemaVersion:2,documentType:docType,codeMode:v1.codeMode,
    page:{size,orientation,widthMm,heightMm,margins:{topMm,rightMm,bottomMm,leftMm},offset:{xMm:0,yMm:0},
      copies,copyMode:"PLAIN_MULTI",copyLabels:Array.from({length:copies},(_,i)=>"第 "+(i+1)+" 联"),
      preset:"LASER",qrCode:{enabled:false,placement:"TOP_RIGHT"}},
    styles:Object.fromEntries(zones.map(z=>[z,{fontId:"SANS",sizePt:z==="company"?16:z==="title"?14:9.5,
      bold:["company","title","tableHead"].includes(z),color:"#000000",align:["company","title","tableHead"].includes(z)?"center":"left"}])) as PrintLayoutV2["styles"],
    header:{...header,fields:header.fields.map(f=>({...f})),columns:3},table:{columns,repeatHead:table.repeatHead,headMinHeightMm:6,rowMinHeightMm:6,fixedRowsPerPage:0,overflowMode:"WRAP"},
    summary:{showTotalQty:shown("totalQty"),showTotalAmount:shown("totalAmount"),showPageSubtotal:false,showAmountUpper:summary.visible && summary.showInWords},
    signature:{visible:signatures.visible,showSeal:signatures.showSeal,placement:"AFTER_SUMMARY",columns:3,gapMm:4,slots},
    footer:{leftText:footer.footerNote,showPageNumber:footer.showPageNumber,showCopyLabel:true}};
}

export function buildPrintExportFilename(partnerName:string|undefined|null,docLabel:string,billNo:string) {
  const safe = (s:string)=>s.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu,"").trim().replace(/[. ]+$/,"");
  return (safe(partnerName??"") || safe(docLabel) || "单据")+"_"+safe(billNo)+".pdf";
}

export function buildCloudScanQrUrl(publicBaseUrl:string,accountSetId:string,docType:string,billNo:string) {
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?(\/[a-z0-9_-]+)*\/?$/i.test(publicBaseUrl) ||
      ![accountSetId,docType,billNo].every(s=>s.trim())) return "";
  try {
    const url = new URL(publicBaseUrl);
    if (/(^|\.)localhost\.?$|^127\.|^0\.0\.0\.0$/.test(url.hostname) || url.port==="0") return "";
    url.search = new URLSearchParams({scan:"1",accountSetId,docType,billNo}).toString();
    return url.href;
  } catch { return ""; }
}

// Validate parsed JSON before it reaches layout controls. The server also checks raw duplicate JSON keys.
export function isPrintLayoutV2(input:unknown, capability?:PrintCapability):input is PrintLayoutV2 {
  const l = input as PrintLayoutV2;
  const obj = (v:unknown, keys:string) => !!v && typeof v==="object" && !Array.isArray(v)
    && Object.getPrototypeOf(v)===Object.prototype && Object.keys(v).every(k=>keys.split(" ").includes(k));
  const num = (n:number,min:number,max:number)=>Number.isFinite(n) && n>=min && n<=max && hundredths(n)/100===n;
  const int = (n:number,min:number,max:number)=>Number.isInteger(n) && num(n,min,max);
  const bool = (b:unknown)=>typeof b==="boolean";
  const text = (s:string,max:number)=>typeof s==="string" && s.length<=max
    && !/[<>]|[\p{Cf}\p{Cs}]|[\x00-\x09\x0b-\x1f\x7f-\x9f]|&(?:#|[^;\s&]+;)/u.test(s)
    && !/\/\/|www\.|(?:javascript|vbscript|livescript|https?|data|file|ftps?|mailto|blob|about|wss?|view-source|jar):/i.test(s.replace(/\s/g,""));
  const align = (s:string)=>["left","center","right"].includes(s);
  const unique = (items:PrintLayoutField[])=>Array.isArray(items) && new Set(items.map(i=>i.key)).size===items.length;
  const field = (f:PrintLayoutField,max:number)=>text(f.key,80) && !!f.key && text(f.label,max) && bool(f.visible);
  try {
    if (!obj(l,"schemaVersion documentType codeMode page styles header table summary signature footer") || l.schemaVersion!==2
      || !text(l.documentType,80) || !l.documentType || !["OWN","PARTNER","BOTH"].includes(l.codeMode)
      || (capability && (capability.documentType!==l.documentType || !capability.supportsDisplayMode.includes(l.codeMode)))
      || new TextEncoder().encode(JSON.stringify(l)).length>65536) return false;
    const {page:p,styles,header:h,table:t,signature:s,summary,footer:f} = l;
    const carbon = p.copyMode==="CARBON_SINGLE";
    if (!obj(p,"size orientation widthMm heightMm margins offset copies copyMode preset qrCode "+(carbon?"carbonPlacement carbonText":"copyLabels"))
      || !["LASER","DOT_MATRIX"].includes(p.preset) || !obj(p.qrCode,"enabled placement") || !bool(p.qrCode.enabled) || p.qrCode.placement!=="TOP_RIGHT"
      || !obj(p.offset,"xMm yMm") || !num(p.offset.xMm,-10,10) || !num(p.offset.yMm,-10,10)
      || !int(p.copies,1,5) || !num(p.widthMm,60,500) || !num(p.heightMm,60,500)) return false;
    if (carbon) {
      if (p.copies!==1 || !text(p.carbonText,60) || !["RIGHT_VERTICAL","FOOTER_RIGHT","NONE"].includes(p.carbonPlacement)) return false;
    } else if (p.copyMode!=="PLAIN_MULTI" || !Array.isArray(p.copyLabels) || p.copyLabels.length!==p.copies ||
        !p.copyLabels.every(v=>text(v,12) && v.trim())) return false;
    const portrait = p.orientation==="PORTRAIT";
    if (!["PORTRAIT","LANDSCAPE"].includes(p.orientation) || (portrait ? p.widthMm>p.heightMm : p.widthMm<p.heightMm)) return false;
    if (p.size!=="CUSTOM" && (!["A4","A5"].includes(p.size) || paperPresets[p.size][portrait?0:1]!==p.widthMm ||
        paperPresets[p.size][portrait?1:0]!==p.heightMm)) return false;
    const m = p.margins;
    if (!obj(m,"topMm rightMm bottomMm leftMm") || ![m.topMm,m.rightMm,m.bottomMm,m.leftMm].every(v=>num(v,0,50))) return false;
    const width = hundredths(p.widthMm)-hundredths(m.leftMm)-hundredths(m.rightMm);
    if (width<6000 || hundredths(p.heightMm)-hundredths(m.topMm)-hundredths(m.bottomMm)<6000) return false;
    if (!obj(styles,zones.join(" ")) || !zones.every(z=>{
      const a = styles[z];
      return obj(a,"fontId sizePt bold color align") && ["SANS","SONG","HEI","MONO"].includes(a.fontId)
        && num(a.sizePt,6,36) && bool(a.bold) && text(a.color,7) && /^#[0-9a-f]{6}$/i.test(a.color) && align(a.align);
    })) return false;
    if (!obj(h,"companyName titleOverride headerNote showPrintTime columns fields") || !text(h.companyName,200) ||
        !text(h.titleOverride,120) || !text(h.headerNote,240) || !bool(h.showPrintTime) || !int(h.columns,2,4)
        || !unique(h.fields) || !h.fields.every(v=>obj(v,"key label visible") && field(v,24)
          && (!capability || capability.headerFields.some(d=>d.key===v.key)))) return false;
    if (!obj(t,"columns repeatHead headMinHeightMm rowMinHeightMm fixedRowsPerPage overflowMode") || !bool(t.repeatHead)
        || !num(t.headMinHeightMm,3,50) || !num(t.rowMinHeightMm,3,50) || !int(t.fixedRowsPerPage,0,50)
        || !["WRAP","TRUNCATE"].includes(t.overflowMode) || !unique(t.columns)) return false;
    let used = 0;
    for (const c of t.columns) {
      if (!obj(c,"key label visible widthMm align") || !field(c,40) || !num(c.widthMm,c.visible?1:0,500)
        || ("align" in c && !align(c.align!)) || (capability && !capability.lineColumns.some(d=>d.key===c.key))) return false;
      if (!c.visible) continue;
      if ((l.codeMode==="OWN" && /^partner(Code|Name)$/.test(c.key)) || (l.codeMode==="PARTNER" && /^own(Code|Name)$/.test(c.key))) return false;
      used += hundredths(c.widthMm);
    }
    return used>0 && used<=width && obj(summary,"showTotalQty showTotalAmount showAmountUpper showPageSubtotal")
      && [summary.showTotalQty,summary.showTotalAmount,summary.showAmountUpper,summary.showPageSubtotal].every(bool)
      && obj(f,"leftText showPageNumber showCopyLabel") && text(f.leftText,120) && bool(f.showPageNumber) && bool(f.showCopyLabel)
      && obj(s,"visible showSeal placement columns gapMm slots") && bool(s.visible) && bool(s.showSeal)
      && ["AFTER_SUMMARY","PAGE_BOTTOM","BEFORE_TABLE"].includes(s.placement) && int(s.columns,1,6) && num(s.gapMm,2,30)
      && unique(s.slots) && s.slots.length<=12 && s.slots.every(v=>obj(v,"key label visible kind lineWidthMm") && field(v,24)
        && /^(maker|auditor|finance|warehouse|receiver|custom_[a-zA-Z0-9_-]+)$/.test(v.key)
        && ["LINE","DATE","TEXT"].includes(v.kind) && num(v.lineWidthMm,5,100));
  } catch { return false; }
}

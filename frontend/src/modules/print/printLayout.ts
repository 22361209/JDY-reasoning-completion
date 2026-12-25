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
  const {layout,adjustments} = reviewV1LayoutUpgrade(v1,docType);
  if (adjustments.length) throw Object.assign(new Error(adjustments.join("；")),{adjustments});
  return layout;
}

export function reviewV1LayoutUpgrade(v1:PrintLayoutV1, docType:string):{layout:PrintLayoutV2;adjustments:string[]} {
  // Copy only the editable arrays. Vue reactive proxies cannot be structured-cloned.
  const {page,signatures,summary,footer,header} = v1;
  const table = {...v1.table,columns:v1.table.columns.map(c=>({...c}))};
  const {size,orientation,copies} = page;
  if (!["A4","A5"].includes(size) || !["PORTRAIT","LANDSCAPE"].includes(orientation))
    throw new Error("旧模板纸张或方向无效");
  const [short,long] = paperPresets[size];
  const [widthMm,heightMm] = orientation==="PORTRAIT" ? [short,long] : [long,short];
  const [topMm,rightMm,bottomMm,leftMm] = page.marginMm;
  const available = hundredths(widthMm)-hundredths(leftMm)-hundredths(rightMm);
  if (!Number.isFinite(available) || available<6000 || page.marginMm.length!==4 ||
      page.marginMm.some(n=>!Number.isFinite(n) || n<0 || n>50) ||
      hundredths(heightMm)-hundredths(topMm)-hundredths(bottomMm)<6000) throw new Error("旧模板版心须至少为 60mm");
  if (table.columns.some(c=>!Number.isFinite(c.widthPct) || c.widthPct<(c.visible?3:0) || c.widthPct>80))
    throw new Error("旧模板列宽百分比无效");
  const adjustments = header.fields.filter(f=>f.label.length>24).map(f=>"表头「"+f.label+"」须缩短至 24 字以内");
  if (footer.footerNote.length>120) adjustments.push("页脚须缩短至 120 字以内");
  for (const suffix of ["Code","Name"]) {
    const own = table.columns.find(c=>c.key==="own"+suffix);
    const partner = table.columns.find(c=>c.key==="partner"+suffix);
    if (v1.codeMode==="BOTH" || !(own?.visible || partner?.visible)) continue;
    if (own) own.visible = v1.codeMode==="OWN";
    if (partner) partner.visible = v1.codeMode==="PARTNER";
  }
  const weights = table.columns.map(c=>c.visible ? c.widthPct || 3 : 0);
  const total = weights.reduce((a,b)=>a+b,0);
  if (!Number.isFinite(total) || total<=0) throw new Error("旧模板缺少可见列");
  const exact = weights.map(w=>available*w/total);
  const units = exact.map(Math.floor);
  const order = units.map((n,i)=>({i,fraction:exact[i]-n})).sort((a,b)=>b.fraction-a.fraction);
  for (const {i} of order.slice(0,available-units.reduce((a,b)=>a+b,0))) units[i]++;
  if (table.columns.some((c,i)=>c.visible && units[i]<100)) throw new Error("升级后可见列宽不能小于 1.00mm，请调整原模板");
  const columns = table.columns.map(({widthPct,...c},i)=>({...c,widthMm:(c.visible ? units[i] : Math.round(available*widthPct/100))/100}));
  const shown = (key:string)=>summary.visible && summary.fields.some(f=>f.key===key && f.visible);
  const summaryLabels:Record<string,string>={totalQty:"合计数量",totalAmount:"合计金额",exchangeRate:"汇率",baseAmount:"本位币含税合计"};
  for(const f of summary.fields) {
    const label=summaryLabels[f.key];
    if(label && f.label!==label) adjustments.push("汇总「"+f.label+"」升级后使用标准标签「"+label+"」，请先调整标签");
    if(summary.visible && ["exchangeRate","baseAmount"].includes(f.key) && shown(f.key)!==shown("totalAmount"))
      adjustments.push(label+"将随合计金额一起显示，请先统一显隐设置");
  }
  const slots:PrintLayoutV2["signature"]["slots"] = signatures.slots.map(s=>({...s,kind:"LINE",lineWidthMm:25}));
  if (docType==="sales-out") slots.push({key:"custom_receipt_date",label:"收货日期",kind:"DATE",visible:true,lineWidthMm:40});
  return {adjustments,layout:{schemaVersion:2,documentType:docType,codeMode:v1.codeMode,
    page:{size,orientation,widthMm,heightMm,margins:{topMm,rightMm,bottomMm,leftMm},offset:{xMm:0,yMm:0},
      copies,copyMode:"PLAIN_MULTI",copyLabels:Array.from({length:copies},(_,i)=>"第 "+(i+1)+" 联"),
      preset:"LASER",qrCode:{enabled:false,placement:"TOP_RIGHT"}},
    styles:Object.fromEntries(zones.map(z=>[z,{fontId:"SANS",sizePt:z==="company"?16:z==="title"?14:9.5,
      bold:["company","title","tableHead"].includes(z),color:"#000000",align:["company","title","tableHead"].includes(z)?"center":"left"}])) as PrintLayoutV2["styles"],
    header:{...header,fields:header.fields.map(f=>({...f})),columns:3},table:{columns,repeatHead:table.repeatHead,headMinHeightMm:6,rowMinHeightMm:6,fixedRowsPerPage:0,overflowMode:"WRAP"},
    summary:{showTotalQty:shown("totalQty"),showTotalAmount:shown("totalAmount"),showPageSubtotal:false,showAmountUpper:summary.visible && summary.showInWords},
    signature:{visible:signatures.visible,showSeal:signatures.showSeal,placement:"AFTER_SUMMARY",columns:3,gapMm:4,slots},
    footer:{leftText:footer.footerNote,showPageNumber:footer.showPageNumber,showCopyLabel:true}}};
}

type OptionalText = string|null|undefined;
export function buildPrintExportFilename(partnerName?:OptionalText,docLabel?:OptionalText,billNo?:OptionalText) {
  const safe = (s:OptionalText)=>(s??"").replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu,"")
    .replace(/\.{2,}/g,"").trim().replace(/^[. ]+|[. ]+$/g,"");
  const encoder=new TextEncoder();
  function clip(value:string,budget:number) {
    let out="";
    for(const point of value) {
      budget-=encoder.encode(point).length;
      if(budget<0) break;
      out+=point;
    }
    return out.replace(/[. ]+$/,"");
  }
  const prefix=safe(partnerName)||safe(docLabel)||"单据";
  const bill=clip(safe(billNo),190);
  const suffix=bill?"_"+bill:"";
  const budget=196-encoder.encode(suffix).length;
  let base=clip(prefix,budget)+suffix;
  if(/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]) *(?:\.|$)/i.test(base))
    base="_"+clip(prefix,budget-1)+suffix;
  return base+".pdf";
}

// Validate the raw authority before URL normalizes shorthand, hex or octal IPv4.
export function buildCloudScanQrUrl(publicBaseUrl:OptionalText,accountSetId:OptionalText,docType:OptionalText,billNo:OptionalText) {
  try {
    if (typeof publicBaseUrl!=="string" || publicBaseUrl.length>512) return "";
    const base = publicBaseUrl.trim();
    const match = /^https?:\/\/([a-z0-9.-]+)(:\d+)?(\/[a-z0-9_-]+)*\/?$/i.exec(base);
    if (!match || base!==publicBaseUrl || match[1].length>253) return "";
    const labels = match[1].toLowerCase().split(".");
    const last = labels.at(-1)!;
    if (labels.length<2 || ["0","127"].includes(labels[0]) || last==="localhost" ||
        labels.some(l=>!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l) || /^0x[a-f0-9]+$/.test(l))) return "";
    if (/^\d+$/.test(last) && (labels.length!==4 || labels.some(l=>!/^(0|[1-9]\d{0,2})$/.test(l) || Number(l)>255))) return "";
    const url = new URL(base);
    if (url.port==="0" || !accountSetId?.trim() || !docType?.trim() || !billNo?.trim()) return "";
    url.search = new URLSearchParams({scan:"1",accountSetId:accountSetId.trim(),docType:docType.trim(),billNo:billNo.trim()}).toString();
    return url.href;
  } catch { return ""; }
}

// HTML 4 named references plus PrintLayoutValidator.decodeEntity aliases.
// Pure lookup keeps browser and Node validation identical without an HTML sink.
const entities:Readonly<Record<string,number>> = {
  AElig:198,AMP:38,Aacute:193,Acirc:194,Agrave:192,Alpha:913,Aring:197,Atilde:195,
  Auml:196,Beta:914,Ccedil:199,Chi:935,Dagger:8225,Delta:916,ETH:208,Eacute:201,
  Ecirc:202,Egrave:200,Epsilon:917,Eta:919,Euml:203,GT:62,Gamma:915,Iacute:205,
  Icirc:206,Igrave:204,Iota:921,Iuml:207,Kappa:922,LT:60,Lambda:923,Mu:924,
  NewLine:10,Ntilde:209,Nu:925,OElig:338,Oacute:211,Ocirc:212,Ograve:210,Omega:937,
  Omicron:927,Oslash:216,Otilde:213,Ouml:214,Phi:934,Pi:928,Prime:8243,Psi:936,
  QUOT:34,Rho:929,Scaron:352,Sigma:931,THORN:222,Tab:9,Tau:932,Theta:920,
  Uacute:218,Ucirc:219,Ugrave:217,Upsilon:933,Uuml:220,Xi:926,Yacute:221,Yuml:376,
  Zeta:918,aacute:225,acirc:226,acute:180,aelig:230,agrave:224,alefsym:8501,alpha:945,
  amp:38,and:8743,ang:8736,apos:39,aring:229,asymp:8776,atilde:227,auml:228,
  bdquo:8222,beta:946,brvbar:166,bull:8226,cap:8745,ccedil:231,cedil:184,cent:162,
  chi:967,circ:710,clubs:9827,colon:58,cong:8773,copy:169,crarr:8629,cup:8746,
  curren:164,dArr:8659,dagger:8224,darr:8595,deg:176,delta:948,diams:9830,divide:247,
  eacute:233,ecirc:234,egrave:232,empty:8709,emsp:8195,ensp:8194,epsilon:949,equiv:8801,
  eta:951,eth:240,euml:235,euro:8364,exist:8707,fnof:402,forall:8704,frac12:189,
  frac14:188,frac34:190,frasl:8260,gamma:947,ge:8805,gt:62,hArr:8660,harr:8596,
  hearts:9829,hellip:8230,iacute:237,icirc:238,iexcl:161,igrave:236,image:8465,infin:8734,
  int:8747,iota:953,iquest:191,isin:8712,iuml:239,kappa:954,lArr:8656,lambda:955,
  lang:9001,laquo:171,larr:8592,lceil:8968,ldquo:8220,le:8804,lfloor:8970,lowast:8727,
  loz:9674,lrm:8206,lsaquo:8249,lsquo:8216,lt:60,macr:175,mdash:8212,micro:181,
  middot:183,minus:8722,mu:956,nabla:8711,nbsp:160,ndash:8211,ne:8800,ni:8715,
  not:172,notin:8713,nsub:8836,ntilde:241,nu:957,oacute:243,ocirc:244,oelig:339,
  ograve:242,oline:8254,omega:969,omicron:959,oplus:8853,or:8744,ordf:170,ordm:186,
  oslash:248,otilde:245,otimes:8855,ouml:246,para:182,part:8706,period:46,permil:8240,
  perp:8869,phi:966,pi:960,piv:982,plusmn:177,pound:163,prime:8242,prod:8719,
  prop:8733,psi:968,quot:34,rArr:8658,radic:8730,rang:9002,raquo:187,rarr:8594,
  rceil:8969,rdquo:8221,real:8476,reg:174,rfloor:8971,rho:961,rlm:8207,rsaquo:8250,
  rsquo:8217,sbquo:8218,scaron:353,sdot:8901,sect:167,shy:173,sigma:963,sigmaf:962,
  sim:8764,sol:47,spades:9824,sub:8834,sube:8838,sum:8721,sup:8835,sup1:185,
  sup2:178,sup3:179,supe:8839,szlig:223,tau:964,there4:8756,theta:952,thetasym:977,
  thinsp:8201,thorn:254,tilde:732,times:215,trade:8482,uArr:8657,uacute:250,uarr:8593,
  ucirc:251,ugrave:249,uml:168,upsih:978,upsilon:965,uuml:252,weierp:8472,xi:958,
  yacute:253,yen:165,yuml:255,zeta:950,zwj:8205,zwnj:8204
};
const ENTITY = /&[^;\t-\r &]+;|&#(?:[xX][0-9a-fA-F]+|[0-9]+)/g;
const GAP = "[\\t-\\r \\p{Z}]*";
const protocols = ["data","http","https","ftp","ftps","file","mailto","blob","about","ws","wss","view-source","jar"]
  .map(word=>word.split("").join(GAP));
protocols.push("ftp".split("").join(GAP)+GAP+"s?"+GAP+"[+](?:[a-z0-9+.-]"+GAP+")+");
const EXTERNAL = new RegExp("(?<![a-z])(?:"+protocols.join("|")+")"+GAP+":","u");
const UNSAFE = /[<>]|(?:java|vb|live)script:|\/\/|www\./i;
function decodeEntity(token:string) {
  const digits = /^&#([xX][\da-fA-F]+|\d+);?$/.exec(token)?.[1];
  const key = token.slice(1,-1);
  const point = digits ? Number(/^x/i.test(digits)?"0"+digits:digits) : Object.hasOwn(entities,key) ? entities[key] : NaN;
  if (!Number.isInteger(point) || point<0 || point>0x10ffff || (point>=0xd800 && point<=0xdfff))
    throw new Error("打印模板字符不合法");
  return String.fromCodePoint(point);
}
function text(s:string,max:number) {
  if (typeof s!=="string" || s.length>max) return false;
  let check = s;
  for (let round=0;round<6;round++) {
    const decoded = check.replace(ENTITY,decodeEntity);
    if (decoded===check) break;
    check = decoded;
  }
  return !check.match(ENTITY) && !/[\p{Cf}\p{Cs}\x00-\x09\x0b-\x1f\x7f-\x9f]/u.test(check)
    && !EXTERNAL.test(check.replace(/[A-Z]/g,c=>c.toLowerCase())) && !UNSAFE.test(check.replace(/[\t-\r \p{Z}]/gu,""));
}

// Validate parsed JSON before it reaches layout controls. The server also checks raw duplicate JSON keys.
export function isPrintLayoutV2(input:unknown, capability?:PrintCapability):input is PrintLayoutV2 {
  const l = input as PrintLayoutV2;
  const obj = (v:unknown, keys:string) => !!v && typeof v==="object" && !Array.isArray(v)
    && Object.getPrototypeOf(v)===Object.prototype && Object.keys(v).every(k=>keys.split(" ").includes(k));
  const num = (n:number,min:number,max:number)=>Number.isFinite(n) && n>=min && n<=max && hundredths(n)/100===n;
  const int = (n:number,min:number,max:number)=>Number.isInteger(n) && num(n,min,max);
  const bool = (b:unknown)=>typeof b==="boolean";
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
        !p.copyLabels.every(v=>text(v,12) && /[^\n \u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]/u.test(v))) return false;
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

export function printFooter(type:string, code:string, text:string) {
  return code === "STANDARD" && ["sales-order","purchase-order","sales-out","purchase-in","material-issue","product-in"].includes(type)
    && text === "本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。"
    ? "本单据由 BLD ERP 生成，请按公司制度完成签字、盖章与归档。" : text;
}

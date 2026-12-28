export type Kind="OUT"|"IN";
export interface Line {
  productId:string;
  lineId?:string;
  code:string;
  name:string;
  unit?:string;
  spec?:string;
  available?:string;
  due?:string;
  qty:string;
  confirmShortage?:boolean;
  remark:string;
}
export interface Header {
  sourceId:string;
  targetId:string;
  source:string;
  destination:string;
  dispatchId?:string;
  sourceNo?:string;
}
export interface Bill extends Header {
  id?:string;
  billNo?:string;
  billDate:string;
  version?:number;
  maker:string;
  printCount:number;
  remark:string;
  status:"DRAFT"|"AUDITED";
  progress?:string;
  archived?:boolean;
  lines:Line[];
}
export type Source = Header & Pick<Line,"lineId"|"productId"|"code"|"name"|"spec"|"unit"> & {due:string};
export function groupSources(rows:Source[]) {
  const grouped=new Map<string,Source[]>();
  for(const row of rows) {
    const key=[row.dispatchId,row.sourceId,row.targetId].join("/");
    if(!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key)!.push(row);
  }
  return [...grouped.values()];
}
export const blank=():Line=>({productId:"",code:"",name:"",qty:"",remark:""});

function units(value?:string) {
  if(!value || !/^\d{1,14}(?:\.\d{1,4})?$/.test(value)) return -1n;
  const [whole,part=""]=value.split(".");
  return BigInt(whole+part.padEnd(4,"0"));
}

export function validate(bill:Bill,kind:Kind) {
  if(!bill.billDate) return "请选择单据日期";
  if(kind==="IN" && !bill.dispatchId) return "请先选择源调拨出库单";
  if(!bill.sourceId || !bill.targetId || bill.sourceId===bill.targetId) return "请选择不同的调出和调入仓库";
  if(!bill.lines.length) return "请至少填写一行";
  const totals=new Map<string,bigint>();
  let included=false;
  for(const [index,line] of bill.lines.entries()) {
    const row="第 "+(index+1)+" 行";
    if(!line.productId) return row+"请选择物料";
    const qty=units(line.qty);
    if(line.confirmShortage) {
      if(kind!=="IN" || qty!==0n || !line.lineId || units(line.due)<=0n) return row+"仅可确认整行未到的短少";
      included=true;
      continue;
    }
    if(kind==="IN" && qty===0n) continue;
    if(qty<=0n) return row+"数量须大于零，最多四位小数";
    included=true;
    if(kind==="IN") {
      if(!line.lineId || qty>units(line.due)) return row+"实收超过应到数量";
    } else {
      const sum=(totals.get(line.productId)??0n)+qty;
      totals.set(line.productId,sum);
      if(line.available==null) return row+"请等待可用量加载或刷新";
      if(sum>units(line.available)) return row+"同一物料调拨总数超过可用量";
    }
  }
  return included?"":"请实收至少一行或勾选确认短少结案";
}

export function saveFields(bill:Bill) {
  return {
    sourceId:bill.sourceId,billDate:bill.billDate,remark:bill.remark,
    lines:bill.lines.filter(l=>units(l.qty)>0n || l.confirmShortage)
      .map(({lineId,productId,qty,remark,confirmShortage})=>({lineId,productId,qty,remark,...(confirmShortage?{confirmShortage}:{})}))
  };
}

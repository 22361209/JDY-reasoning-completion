import type { PrintLayoutV2 as Layout } from "./printLayout";
import { partnerLabels, printColumnLabel } from "../../app/displayMode";
import type { PrintData } from "../../services/documentApi";

type Style=Layout["styles"]["title"];
type Column=Layout["table"]["columns"][number];
const round=(x:number)=>Math.round(x*100)/100;
export function modeColumns(columns:Column[],mode:Layout["codeMode"],availableMm?:number,type = "") {
  const result=columns.map(c=>({...c,label:printColumnLabel(type,c.key,c.label)}));
  const labels=partnerLabels(type);
  for(const suffix of ["Name","Code"]) {
    let own=result.find(c=>c.key==="own"+suffix),partner=result.find(c=>c.key==="partner"+suffix);
    if(!own?.visible && !partner?.visible) continue;
    const label=suffix==="Code"?"物料编码":"物料名称";
    if(!own && partner && mode!=="PARTNER") {
      own={...partner,key:"own"+suffix,label,visible:false};
      result.splice(result.indexOf(partner),0,own);
    }
    if(!partner && own && mode!=="OWN") {
      partner={...own,key:"partner"+suffix,label:suffix==="Code"?labels.code:labels.name,visible:false};
      result.splice(result.indexOf(own)+1,0,partner);
    }
    if(!own || !partner) continue;
    const slot=own.visible?own:partner;
    for(const c of [own,partner]) {
      const show=mode==="BOTH" || (c===own)===(mode==="OWN");
      if(show && !c.visible && (mode!=="BOTH" || c.widthMm<1)) c.widthMm=slot.widthMm;
      c.visible=show;
    }
  }
  if(availableMm!==undefined) {
    const visible=result.filter(c=>c.visible);
    let budget=Math.round(availableMm*100);
    let pool=visible.map(c=>({c,weight:Math.round(c.widthMm*100)}));
    let total=pool.reduce((n,v)=>n+v.weight,0);
    // Freeze narrow columns at 1 mm before distributing residual hundredths.
    while(total>budget && pool.length && budget>=100*pool.length) {
      const small=pool.filter(v=>v.weight*budget<100*total);
      if(small.length) {
        for(const v of small) {v.c.widthMm=1;budget-=100;total-=v.weight;}
        pool=pool.filter(v=>!small.includes(v));
        continue;
      }
      const shares=pool.map(({c,weight})=>({c,units:Math.floor(weight*budget/total),rest:weight*budget%total}));
      const left=budget-shares.reduce((n,v)=>n+v.units,0);
      shares.sort((a,b)=>b.rest-a.rest).forEach(({c,units},i)=>c.widthMm=(units+Number(i<left))/100);
      break;
    }
  }
  return result;
}
export function widths(l:Layout) {
  const {widthMm,margins}=l.page;
  const available=round(widthMm-margins.leftMm-margins.rightMm);
  const used=round(l.table.columns.reduce((sum,c)=>sum+(c.visible?Number(c.widthMm):0),0));
  return {used,available,warning:used>available?"超宽 "+(used-available).toFixed(2)+" mm，请减小列宽或边距":""};
}
export function copyOptions(page:Layout["page"]) {
  return page.copyMode==="PLAIN_MULTI"?page.copyLabels:[page.carbonPlacement==="FOOTER_RIGHT"?page.carbonText:""];
}
function decimal(s:string,precision:number) {
  const match=/^(-?)(\d+)(?:\.(\d*))?$/.exec(s?.replaceAll(",",""));
  if(!match) return;
  const fraction=(match[3]||"").padEnd(precision,"0");
  return (match[1]?-1n:1n)*(BigInt(match[2]+fraction.slice(0,precision))+BigInt(Number(fraction[precision])>=5));
}
export function amountUpper(s:string) {
  const cents=decimal(s,2);
  if(cents===undefined) return "";
  const num=cents<0n?-cents:cents;
  const digits="零壹贰叁肆伍陆柒捌玖";
  const yuan=String(num/100n);
  if(yuan.length>20) throw new Error("金额位数超出人民币大写范围");
  let out="",zero=false;
  for(let i=0;i<yuan.length;i++) {
    const k=yuan.length-1-i,d=Number(yuan[i]);
    if(d) {
      if(zero && out) out+="零";
      out+=digits[d]+" 拾佰仟"[k%4].trim();
      zero=false;
    } else zero=true;
    if(k%4===0 && /[1-9]/.test(yuan.slice(Math.max(0,i-3),i+1))) out+=" 万亿兆京"[k/4].trim();
  }
  const jiao=Number(num/10n%10n),fen=Number(num%10n);
  return (cents<0n?"负":"")+(out||"零")+"元"+(jiao?digits[jiao]+"角":fen&&out?"零":"")+(fen?digits[fen]+"分":jiao?"":"整");
}
function sum(lines:PrintData["lines"],key:string,scale:number) {
  let n=0n;
  for(const row of lines) {
    const value=decimal(row[key]??"",scale);
    if(value===undefined) return "";
    n+=value;
  }
  const s=String(n<0n?-n:n).padStart(scale+1,"0");
  return (n<0n?"-":"")+s.slice(0,-scale)+"."+s.slice(-scale);
}
const fonts={SANS:'Arial,"PingFang SC",sans-serif',SONG:'SimSun,"Songti SC",serif',HEI:'SimHei,"Heiti SC",sans-serif',MONO:'Consolas,monospace'};
const line=(s:Style)=>Math.ceil(s.sizePt*25.4/72*1.3*100)/100;
export function css(s:Style,black:boolean) {
  return {fontFamily:fonts[s.fontId],fontWeight:s.bold?700:400,fontSize:s.sizePt+"pt",
    lineHeight:line(s)+"mm",color:black?"#000":s.color,textAlign:s.align};
}
export function paginateMm(l:Layout,data:PrintData,selected:number[],qr:boolean,time:string,
  measure:(text:string,font:string)=>number) {
  const {used,available:w,warning}=widths(l);
  if(warning) throw new Error(warning);
  if(data.lines.length>5000) throw new Error("超过 5000 行打印上限");
  const {page:p,styles:s,table:t,header:h,signature:sign,summary:totals}=l;
  const {margins:m,offset:o}=p;
  const height=p.heightMm-m.topMm-m.bottomMm;
  if(o.xMm>m.rightMm || -o.xMm>m.leftMm || o.yMm>m.bottomMm || -o.yMm>m.topMm)
    throw new Error("进纸偏移超出纸张，请调整边距");
  const labels=copyOptions(p);
  const copies=labels.map((label,index)=>({label,index})).filter(c=>selected.includes(c.index));
  if(!copies.length) throw new Error("请至少选择一联");
  const columns=t.columns.filter(c=>c.visible && (l.codeMode!=="PARTNER" ||
    !["ownCode","ownName","productCode","productName","sourceOrderNo","sourceBillNo"].includes(c.key))).map(c=>({...c,label:printColumnLabel(l.documentType,c.key,c.label)}));
  let wrapped=0;
  const cache=new Map<string,number>();
  function wrap(text:string,style:Style,width:number,truncate=false) {
    if(text.length>16384 || width<=0) throw new Error("文字过长或空间不足");
    const font=(style.bold?"bold ":"")+style.sizePt+"pt "+fonts[style.fontId];
    const size=(char:string)=>{
      const key=font+char;
      if(!cache.has(key)) cache.set(key,measure(char,font)*25.4/96);
      return cache.get(key)!;
    };
    const lines:string[]=[];
    let part="",length=0;
    for(const char of text.replace(/\r\n?/g,"\n").replaceAll("\t"," ")) {
      const mm=size(char);
      if(char==="\n" || length+mm>width) {
        if(truncate) {
          if(size("…")>width) throw new Error("列宽过窄，请增大列宽");
          const chars=Array.from(part);
          while(length+size("…")>width && chars.length) length-=size(chars.pop()!);
          part=chars.join("")+"…";
          break;
        }
        lines.push(part);
        part=""; length=0;
        if(char==="\n") continue;
        if(mm>width) throw new Error("列宽不足一个字符，请调整字号或列宽");
      }
      part+=char; length+=mm;
    }
    lines.push(part);
    wrapped+=lines.length;
    if(wrapped>200000) throw new Error("总折行超过 20 万行");
    return lines;
  }
  const size=(text:string,style:Style,width=w)=>text?line(style)*wrap(text,style,width-.5).length:0;
  const fields=h.fields.filter(f=>f.visible && f.key!=="customerPoNo").map(f=>f.label+"："+(data.header[f.key]??""));
  if(h.showPrintTime) fields.push("打印时间："+time);
  const title=h.titleOverride||data.template.documentTitle;
  const heading=w-(qr?21:0);
  let fixed=Math.max(qr?20:0,size(h.companyName,s.company,heading)+size(title,s.title,heading));
  for(let i=0;i<fields.length;i+=h.columns)
    fixed+=Math.max(...fields.slice(i,i+h.columns).map(v=>size(v,s.header,w/h.columns)));
  fixed+=size(h.headerNote,s.header)+4;
  const vertical=p.copyMode==="CARBON_SINGLE" && p.carbonPlacement==="RIGHT_VERTICAL"?p.carbonText:"";
  if(vertical && (m.rightMm-o.xMm<4 || vertical.length*3>height)) throw new Error("右侧联次空间不足，请缩短文字、增加右边距或改用页脚");
  const copyWidth=p.copyMode==="PLAIN_MULTI" && !l.footer.showCopyLabel?0:Math.max(...copies.map(c=>measure(c.label,(s.footer.bold?"bold ":"")+s.footer.sizePt+"pt "+fonts[s.footer.fontId])*25.4/96));
  const left=w-copyWidth-(l.footer.showPageNumber?s.footer.sizePt*25.4/72*10:0)-4;
  if(left<1) throw new Error("页脚空间不足，请缩短联次或调小字号");
  fixed+=Math.max(line(s.footer),size(l.footer.leftText,s.footer,left))+2;
  const slots=sign.visible?sign.slots.filter(v=>v.visible):[];
  const slotWidth=(w-sign.gapMm*(sign.columns-1))/sign.columns;
  let signs=sign.showSeal?12+(slots.length?0:sign.gapMm):0;
  for(let i=0;i<slots.length;i+=sign.columns) {
    signs+=sign.gapMm+Math.max(...slots.slice(i,i+sign.columns).map(v=>{
      if(v.kind==="LINE" && v.lineWidthMm>slotWidth) throw new Error("签字线超过分栏宽度");
      const text=v.label+(v.kind==="DATE"?"：____年__月__日":v.kind==="LINE"?"：":"");
      const label=size(text,s.signature,slotWidth);
      if(v.kind!=="LINE") return label;
      const remaining=slotWidth-v.lineWidthMm;
      return label+(remaining<=1 || size(text,s.signature,remaining)>line(s.signature)?line(s.signature):0);
    }));
  }
  fixed+=signs;
  const qty=data.summary.totalQty||sum(data.lines,"qty",4), amount=data.summary.totalAmount;
  const upper=totals.showAmountUpper && amount && amountUpper(amount);
  const {exchangeRate,baseAmount}=data.summary;
  const total=[totals.showTotalQty&&qty&&"总数量 "+qty,totals.showTotalAmount&&amount&&"合计金额 "+amount,
    totals.showTotalAmount&&exchangeRate&&"汇率 "+exchangeRate,
    totals.showTotalAmount&&baseAmount&&"本位币含税合计 "+baseAmount,
    upper&&"人民币大写 "+upper].filter(Boolean).join("　");
  fixed+=size(total,s.summary);
  if(totals.showPageSubtotal) fixed+=size("本页小计　数量 00000000000000.0000　金额 00000000000000.00",s.summary);
  // A wrapped record may span sheets. Count its amount only on the final fragment.
  const row=(head:boolean,values?:PrintData["lines"][number])=>{
    const style=head?s.tableHead:s.tableBody;
    const cells=columns.map(c=>wrap(head?c.label:values?.[c.key]??"",style,c.widthMm-1.6,t.overflowMode==="TRUNCATE"));
    return cells;
  };
  function fragment(cells:string[][],minimum:number,style:Style) {
    return {cells:cells.map(v=>v.join("\n")),height:Math.max(minimum,line(style)*Math.max(...cells.map(v=>v.length))+1.4)};
  }
  const head=fragment(row(true),t.headMinHeightMm,s.tableHead);
  const blank=fragment(row(false),t.rowMinHeightMm,s.tableBody);
  const count=t.fixedRowsPerPage;
  const room=height-fixed-head.height;
  if(room<blank.height*Math.max(1,count)) throw new Error("纸张装不下固定区、表头和明细，请减少固定行数、缩小边距或调整纸张");
  const pages=[];
  let index=0,pending:string[][]|undefined;
  do {
    const start=index,repeat:boolean=!pages.length||t.repeatHead;
    let remaining=room+(repeat?0:head.height);
    const rows=[];
    while(index<data.lines.length && (!count||rows.length<count)) {
      pending??=row(false,data.lines[index]);
      const budget=remaining-Math.max(0,count-rows.length-1)*blank.height;
      const n=Math.floor((budget-1.4+1e-8)/line(s.tableBody));
      const length=Math.max(...pending.map(cell=>cell.length));
      if(rows.length && (budget<blank.height || length>n)) break;
      if(n<1) throw new Error("单行明细过高，请减少固定行数或调整纸张");
      const item=fragment(pending.map(cell=>cell.slice(0,n)),t.rowMinHeightMm,s.tableBody);
      rows.push(item);
      remaining-=item.height;
      if(length>n) {
        pending=pending.map(cell=>cell.slice(n));
        break;
      }
      pending=undefined;
      index++;
    }
    while(rows.length<count) rows.push(blank);
    const lines=data.lines.slice(start,index);
    const q=sum(lines,"qty",4);
    const tax=lines.some(row=>row.priceTaxTotal);
    const a=sum(lines,tax?"priceTaxTotal":"amount",2);
    const subtotal=totals.showPageSubtotal && lines.length && (q||a)?"本页小计"+(q?"　数量 "+q:"")+(a?(tax?"　含税金额 ":"　金额 ")+a:""):"";
    pages.push({rows,repeat,subtotal,total:index===data.lines.length?total:""});
    if(pages.length*copies.length>1000) throw new Error("总页数超过 1000 页");
  } while(index<data.lines.length);
  return {used,columns,head,title,fields,slots,vertical,copies,pages};
}

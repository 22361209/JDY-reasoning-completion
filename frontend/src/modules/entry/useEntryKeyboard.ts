export type EntryError={rowKey?:string;field:string;message:string};
export function canSubmit(active:boolean,writing:boolean,settling:boolean,repeated:boolean) {
  return active && !writing && !settling && !repeated;
}

export function shortcut(key:string,command:boolean,shift:boolean,alt:boolean,typing:boolean) {
  if (shift) return;
  if (command && !alt) {
    if (key.toLowerCase()==="s") return "save";
    if (!typing && key.toLowerCase()==="z") return "undo";
  }
  if (alt && !command) return key==="BracketLeft"?"previous":key==="BracketRight"?"next":undefined;
}

export function gridMove(key:string,shift:boolean,rows:number[],row:number,col:number,left:boolean,right:boolean,menu:boolean) {
  if (menu || row<0 || col<0) return;
  if (key==="ArrowUp" || key==="ArrowDown") {
    const next=row+(key==="ArrowUp"?-1:1);
    if (rows[next]>col) return {row:next,col};
    return;
  }
  if (key==="Enter" || key==="ArrowLeft" && left || key==="ArrowRight" && right) {
    const back=key==="ArrowLeft" || key==="Enter" && shift;
    const next=col+(back?-1:1);
    if (next>=0 && next<rows[row]) return {row,col:next};
    if (back) return row ? {row:row-1,col:rows[row-1]-1}:undefined;
    if (row+1<rows.length) return {row:row+1,col:0};
    if (key==="Enter") return {row:row+1,col:0,insert:true};
  }
}

export function fieldError(message:string):EntryError {
  const rowKey=message.match(/第\s*(\d+)\s*行/)?.[1];
  const field=/账户/.test(message)?"account":/数量|用量/.test(message)?"qty":/仓库|报废仓/.test(message)?"warehouse":/单价|取价/.test(message)?"price":
    /税率/.test(message)?"tax":/供应商|客户/.test(message)?"party":/币种/.test(message)?"currency":/汇率/.test(message)?"exchange":
    /有效期/.test(message)?"valid":/日期/.test(message)?"date":/金额/.test(message)?"amount":"product";
  return {rowKey,field,message};
}

export function verticalTarget<T>(rows:T[][],row:number,column:number,delta:number,index:(cell:T)=>number){
  for(let i=row+delta;i>=0 && i<rows.length;i+=delta){
    const cell=rows[i].find(c=>index(c)===column);
    if(cell!==undefined) return cell;
  }
}
export function nativeArrow(tag:string,key:string){
  return tag==="SELECT" && (key==="ArrowUp" || key==="ArrowDown");
}

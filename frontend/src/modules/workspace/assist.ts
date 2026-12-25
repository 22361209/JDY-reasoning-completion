export function scheduleContext(open:boolean, query:(signal:AbortSignal)=>Promise<void>) {
  const controller=new AbortController();
  const timer=open ? setTimeout(()=>void query(controller.signal),180) : undefined;
  return ()=>{clearTimeout(timer); controller.abort();};
}

export function visibleSections(context: {stocks?:unknown[];recentPrices?:unknown[];documentChain?:unknown[]}) {
  return (["stocks","recentPrices","documentChain"] as const).filter(key =>
    key==="documentChain" ? context[key]?.length : context[key] !== undefined);
}

export function failedBills(targets:string[], results:{ok:boolean;message:string}[]) {
  const failed=new Map<string,string>();
  targets.forEach((no,i)=>{
    if (!results[i]?.ok) failed.set(no,results[i]?.message || "请核对单据状态");
  });
  return failed;
}

export function nextReview(no:string, pending:string[], success:boolean, advance:boolean) {
  if (!success || !advance || !pending.includes(no)) return no;
  return pending.slice(pending.indexOf(no)+1).find(candidate=>candidate!==no) ?? no;
}

export const modes = { OWN:"我方", PARTNER:"对方", BOTH:"双显" };
export type DisplayMode = keyof typeof modes;
export function preferenceKey(userId:string, accountSetId:string, type:string) {
  return "trade-display:"+JSON.stringify([userId,accountSetId,type]);
}
export function readMode(key:string):DisplayMode {
  try {
    const mode = localStorage.getItem(key);
    if (mode==="PARTNER" || mode==="BOTH") return mode;
  } catch { /* storage disabled */ }
  return "OWN";
}

export function trackingFieldVisible(field:string, mode:DisplayMode) {
  if (mode === "OWN") return !field.startsWith("partnerMaterial");
  return mode !== "PARTNER" || !["productCode","productName","currentProduct","spec"].includes(field);
}

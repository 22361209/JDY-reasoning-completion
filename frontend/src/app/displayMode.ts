export function partnerLabels(type = "") {
  const domain = type.toLowerCase().replace(/[-_]/g, "");
  if (/^(sales|deliverynotice|customer)/.test(domain)) return { code:"客户料号", name:"客户品名" };
  if (/^(purchase|outsourcing|supplier)/.test(domain)) return { code:"供应商料号", name:"供应商品名" };
  return { code:"往来料号", name:"往来品名" };
}

export function modes(type?: string) {
  return { OWN:"物料编码", PARTNER:partnerLabels(type).code, BOTH:"双显" };
}
export function printModes(type:string) {
  return /^(salesorder|salesout|deliverynotice|salesreturn)$/.test(type.toLowerCase().replace(/[-_]/g,""))
    ? { BOTH:"双显（本厂+客户）", PARTNER:"仅客户（隐藏本厂号，带客户订单号）", OWN:"仅本厂" } : modes(type);
}
export type DisplayMode = keyof ReturnType<typeof modes>;

// Match only the defaults previously emitted for each binding, without trimming custom labels.
export function printColumnLabel(type: string, key: string, label: string) {
  switch (key) {
    case "ownCode": case "productCode":
      if (label === "我方编码" || label === "我方物料编码") return "物料编码";
      break;
    case "ownName": case "productName":
      if (label === "我方名称" || label === "我方物料名称") return "物料名称";
      break;
    case "partnerCode":
      if (label === "对方编码" || label === "对方物料编码") return partnerLabels(type).code;
      break;
    case "partnerName":
      if (label === "对方名称" || label === "对方物料名称") return partnerLabels(type).name;
  }
  return label;
}

export function preferenceKey(userId:string, accountSetId:string, type:string) {
  return "trade-display:"+JSON.stringify([userId,accountSetId,type]);
}
export function readMode(key:string, fallback:DisplayMode="OWN"):DisplayMode {
  try {
    const mode = localStorage.getItem(key);
    if (mode==="OWN" || mode==="PARTNER" || mode==="BOTH") return mode;
  } catch { /* storage disabled */ }
  return fallback;
}

export function trackingFieldVisible(field:string, mode:DisplayMode) {
  if (mode === "OWN") return !field.startsWith("partnerMaterial");
  return mode !== "PARTNER" || !["productCode","productName","currentProduct","spec"].includes(field);
}

import type { EntryPasteConflict, EntryPasteRefs, MasterOption, OrderLineForm } from "./documentModel";

export function masterRowToOption(row: Record<string, unknown>): MasterOption {
  return {
    id: row.id ? String(row.id) : undefined,
    defaultCurrencyCode: String(row.defaultCurrencyCode ?? "CNY"),
    code: String(row.code ?? ""),
    name: String(row.name ?? ""),
    spec: row.spec ? String(row.spec) : "",
    unit: row.unit ? String(row.unit) : "",
    category: row.category ? String(row.category) : "",
    netWeight: row.netWeight ? String(row.netWeight) : "",
    grossWeight: row.grossWeight ? String(row.grossWeight) : ""
  };
}

export function mergeMasterOptions(primary: MasterOption[], fallback: MasterOption[]) {
  const byCode = new Map<string, MasterOption>();
  [...fallback, ...primary].forEach((option) => {
    if (option.code) {
      byCode.set(option.code, option);
    }
  });
  return Array.from(byCode.values());
}

export function clipboardRows(text:string) {
  const outside=text.replace(/"(?:[^"]|"")*"/g,"");
  const delimiter=outside.includes("\t") ? "\t" : outside.includes(";") ? ";" : ",";
  const rows:string[][]=[];
  let row:string[]=[], cell="", quoted=false;
  for (let i=0;i<=text.length;i++) {
    const c=text[i] ?? "\n";
    if (c==='"') {
      if (quoted && text[i+1]==='"') { cell+='"'; i++; }
      else quoted=!quoted;
    } else if (!quoted && (c===delimiter || c==="\n" || c==="\r")) {
      row.push(cell.trim());
      cell="";
      if (c!==delimiter) {
        if (row.some(Boolean)) rows.push(row);
        row=[];
      }
    } else cell+=c;
  }
  if (quoted) throw Error("引号未闭合");
  return rows;
}

export function pasteQuantity(raw:string, type:string, unit="") {
  const integers = /^(sales|purchase|deliveryNotice|delivery-notice)/.test(type) ? 12 : 14;
  return pasteDecimal(raw, unit, integers);
}

export function pasteDecimal(raw:string, unit="", integers=12) {
  const token=unit && raw.endsWith(unit) ? raw.slice(0,-unit.length).trim() : raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(token)) return "";
  const value=token.replaceAll(",","");
  return value.split(".")[0].length<=integers ? value : "";
}

export function pasteColumns(text:string) {
  const rows=clipboardRows(text);
  const header=rows.length ? detectEntryPasteHeader(rows[0]) : null;
  return (header ? rows.slice(1) : rows).map((cells,rowIndex)=>{
    const get=(key:string,index:number)=>cellByHeader(cells,header,key,header ? -1 : index);
    return {rowIndex,rawCode:header && header.productCode===undefined ? get("productName",-1) : get("productCode",0),rawWarehouse:get("warehouseCode",cells.length===2?-1:1)||get("warehouseName",-1),
      quantity:get("qty",cells.length===2?1:2),price:get("unitPrice",3),
      ...(header?.customerPoNo !== undefined ? {customerPoNo:get("customerPoNo",-1)} : {})};
  });
}

export function isStructuredEntryClipboard(text:string) {
  return /[\t;,]/.test(text) || text.split(/\r?\n/).filter(row=>/\S/.test(row)).length>1;
}

export function entryClipboardLookupTerms(text:string) {
  const rows=clipboardRows(text);
  if (!rows.length) return [];
  const header = detectEntryPasteHeader(rows[0]);
  return (header ? rows.slice(1) : rows).map(cells => ({
    productCode: cellByHeader(cells, header, "productCode", header ? -1 : 0),
    productName: cellByHeader(cells, header, "productName", header ? -1 : 0),
    spec: cellByHeader(cells, header, "spec", -1),
    warehouseCode: cellByHeader(cells, header, "warehouseCode", header || cells.length===2 ? -1 : 1),
    warehouseName: cellByHeader(cells, header, "warehouseName", -1)
  }));
}

export function parseEntryClipboard(
  text: string,
  refs: EntryPasteRefs,
  options: { fallbackWarehouseCode: string; defaultUnitPrice?: number | null }
): { lines: OrderLineForm[]; conflicts: EntryPasteConflict[] } {
  const rows=clipboardRows(text);
  if (rows.length === 0) {
    return { lines: [], conflicts: [] };
  }
  const header = detectEntryPasteHeader(rows[0]);
  const dataRows = header ? rows.slice(1) : rows;
  const lines: OrderLineForm[] = [];
  const conflicts: EntryPasteConflict[] = [];
  dataRows.forEach((cells) => {
    const parsed = parseEntryPasteRow(cells, refs, header, lines.length, options);
    if (parsed) {
      lines.push(parsed.line);
      if (parsed.conflict) {
        conflicts.push(parsed.conflict);
      }
    }
  });
  return { lines, conflicts };
}

function parseEntryPasteRow(
  cells: string[],
  refs: EntryPasteRefs,
  header: Record<string, number> | null,
  lineIndex: number,
  options: { fallbackWarehouseCode: string; defaultUnitPrice?: number | null }
): { line: OrderLineForm; conflict?: EntryPasteConflict } | null {
  const productToken = cellByHeader(cells, header, "productCode", header ? -1 : 0);
  const productName = cellByHeader(cells, header, "productName", header ? -1 : 0);
  const productSpec = cellByHeader(cells, header, "spec", -1);
  const warehouseToken = cellByHeader(cells, header, "warehouseCode", header || cells.length===2 ? -1 : 1);
  const warehouseName = cellByHeader(cells, header, "warehouseName", -1);
  const quantity = cellByHeader(cells, header, "qty", header ? -1 : cells.length===2 ? 1 : 2) ?? "";
  const qtyText=pasteDecimal(quantity,refs.products.find(p=>p.code===productToken)?.unit);
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(qtyText)) throw new Error("第"+(lineIndex+1)+"行数量无效，请输入非负数，最多六位小数");
  const rawPrice = cellByHeader(cells, header, "unitPrice", header ? -1 : 3);
  const priceText=pasteDecimal(rawPrice);
  const productMatch = matchProduct(productToken, productName, productSpec, refs.products);
  if (!productMatch.product && !productToken && productMatch.candidates.length === 0) {
    return null;
  }
  if (rawPrice && !/^\d{1,12}(?:\.\d{1,6})?$/.test(priceText)) throw new Error(`第${lineIndex+1}行单价无效，请输入非负数，最多六位小数`);
  const matchedWarehouse = matchMasterOption(warehouseToken || warehouseName, refs.warehouses);
  const line: OrderLineForm = {
    productId: productMatch.product?.id ?? "",
    productCode: productMatch.product?.code ?? productToken,
    productName: productMatch.product?.name,
    spec: productMatch.product?.spec ?? productSpec,
    unit: productMatch.product?.unit ?? "",
    netWeight: productMatch.product?.netWeight ?? "",
    grossWeight: productMatch.product?.grossWeight ?? "",
    warehouseCode: matchedWarehouse?.code ?? (warehouseToken || options.fallbackWarehouseCode),
    qty: qtyText,
    unitPrice: priceText || null,
    priceSource: priceText ? "MANUAL" : "UNPRICED",
    lineRemark: ""
  };
  if (productMatch.candidates.length > 0) {
    return {
      line,
      conflict: {
        lineIndex,
        productText: [productName || productToken, productSpec].filter(Boolean).join(" / "),
        candidates: productMatch.candidates,
        activeIndex: 0
      }
    };
  }
  return { line };
}

function detectEntryPasteHeader(cells: string[]) {
  const header: Record<string, number> = {};
  cells.forEach((cell, index) => {
    const field = headerFieldName(cell);
    if (field && header[field] === undefined) {
      header[field] = index;
    }
  });
  return Object.keys(header).length >= 2 && (header.productCode !== undefined || header.productName !== undefined) ? header : null;
}

function headerFieldName(cell: string) {
  const aliases: Record<string, string> = {
    productcode: "productCode",
    productno: "productCode",
    product: "productCode",
    code: "productCode",
    商品编码: "productCode",
    商品代码: "productCode",
    商品编号: "productCode",
    物料编码: "productCode",
    编码: "productCode",
    商品名称: "productName",
    商品名: "productName",
    名称: "productName",
    物料名称: "productName",
    规格型号: "spec",
    规格: "spec",
    型号: "spec",
    spec: "spec",
    仓库编码: "warehouseCode",
    仓库代码: "warehouseCode",
    仓库编号: "warehouseCode",
    warehousecode: "warehouseCode",
    仓库: "warehouseName",
    仓库名称: "warehouseName",
    数量: "qty",
    qty: "qty",
    quantity: "qty",
    单价: "unitPrice",
    价格: "unitPrice",
    客户订单号: "customerPoNo",
    客户po: "customerPoNo",
    customerpono: "customerPoNo",
    unitprice: "unitPrice",
    price: "unitPrice"
  };
  return aliases[normalizePasteText(cell)] ?? "";
}

function cellByHeader(cells: string[], header: Record<string, number> | null, field: string, fallbackIndex: number) {
  if (header && header[field] !== undefined) {
    return cells[header[field]]?.trim() ?? "";
  }
  return fallbackIndex >= 0 ? cells[fallbackIndex]?.trim() ?? "" : "";
}

function matchProduct(productToken: string, productName: string, productSpec: string, products: MasterOption[]): { product?: MasterOption; candidates: MasterOption[] } {
  const code = productToken.trim();
  const name = (productName || productToken).trim();
  const spec = productSpec.trim();
  const exactCodes = code ? products.filter(option => option.code.trim() === code) : [];
  const exactNames = name ? products.filter(option => option.name.trim() === name
    && (!spec || (option.spec ?? "").trim() === spec)) : [];
  const foldedCodes = code ? products.filter(option => option.code.trim().toLowerCase() === code.toLowerCase()) : [];
  const foldedNames = name ? products.filter(option => option.name.trim().toLowerCase() === name.toLowerCase()
    && (!spec || (option.spec ?? "").trim().toLowerCase() === spec.toLowerCase())) : [];
  for (const matches of [exactCodes, exactNames, foldedCodes, foldedNames]) {
    if (matches.length === 1) return { product: matches[0], candidates: [] };
    if (matches.length > 1) return { candidates: matches };
  }
  return { candidates: [] };
}

function matchMasterOption(token: string, options: MasterOption[]) {
  const value = token.trim();
  if (!value) return undefined;
  for (const matches of [
    options.filter(option => option.code.trim() === value),
    options.filter(option => option.name.trim() === value),
    options.filter(option => option.code.trim().toLowerCase() === value.toLowerCase()),
    options.filter(option => option.name.trim().toLowerCase() === value.toLowerCase())
  ]) {
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) throw new Error(`仓库“${token}”不唯一，请使用准确大小写的唯一编码。`);
  }
  return undefined;
}

function normalizePasteText(value: string | undefined) {
  return String(value ?? "")
    .replace(/原材料/g, "原料")
    .replace(/\s+/g, "")
    .replace(/[（）()【】[\]]/g, "")
    .replace(/[/_.-]/g, "")
    .toLowerCase();
}

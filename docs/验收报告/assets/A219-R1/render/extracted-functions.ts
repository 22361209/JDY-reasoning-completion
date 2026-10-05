function sourceTraceTitle(type: OpenableDocumentType) {
  if (type === "salesQuote") {
    return "销售报价单";
  }
  if (type === "purchaseOrder") {
    return "采购订单";
  }
  if (type === "purchaseIn") {
    return "采购入库单";
  }
  if (type === "deliveryNotice") {
    return "发货通知单";
  }
  return "销售订单";
}

function escapeTraceHtml(value: string | undefined) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openSourceTraceWindow(type: OpenableDocumentType, detail: DocumentDetail, sourceLineNo: number | null) {
  const title = sourceTraceTitle(type);
  const document = detail.document;
  const source = detail.lines.map((line) => {
    const lineNo = Number(line.lineNo ?? 0);
    const active = sourceLineNo && lineNo === sourceLineNo;
    return `<tr${active ? " class=\"active\"" : ""}><td>${escapeTraceHtml(String(line.lineNo ?? ""))}</td><td>${escapeTraceHtml(String(line.productCode ?? ""))}</td><td>${escapeTraceHtml(String(line.productName ?? ""))}</td><td>${escapeTraceHtml(String(line.qty ?? ""))}</td><td>${escapeTraceHtml(String(line.remainingQty ?? ""))}</td><td>${escapeTraceHtml(String(line.lineRemark ?? ""))}</td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeTraceHtml(title)} ${escapeTraceHtml(document.billNo)}</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;margin:24px;color:#1f2937}h1{font-size:20px;margin:0 0 12px}.meta{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 16px;margin-bottom:16px;color:#475569;font-size:13px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #d8e0eb;padding:8px;text-align:left}th{background:#f3f7fb}.active{background:#fff7ed;outline:2px solid #f97316}</style></head><body><h1>${escapeTraceHtml(title)} ${escapeTraceHtml(document.billNo)}</h1><section class="meta"><div>日期：${escapeTraceHtml(document.billDate)}</div><div>状态：${escapeTraceHtml(document.status)}</div><div>部门：${escapeTraceHtml(document.department ?? "")}</div><div>往来：${escapeTraceHtml(document.customer ?? document.supplier ?? "")}</div></section><table><thead><tr><th>行号</th><th>物料编码</th><th>物料名称</th><th>数量</th><th>剩余</th><th>备注</th></tr></thead><tbody>${source}</tbody></table></body></html>`;
  const opened = window.open("", "_blank");
  if (opened) {
    opened.document.open();
    opened.document.write(html);
    opened.document.close();
  }
}

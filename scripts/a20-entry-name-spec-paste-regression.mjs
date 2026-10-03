import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { installApiSession, loginAsAdmin } from "./helpers/regression-auth.mjs";
import { saveDocument } from "./helpers/document-actions.mjs";
import { removeMasterDataFixture } from "./helpers/master-data-actions.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const batch = `A20-${randomUUID()}`;
const screenshotDir = path.join(rootDir, "verification/a20", batch);
const resultPath = path.join(screenshotDir, "result.json");
const frontendUrl = "http://127.0.0.1:5173/";
const apiBase = "http://127.0.0.1:8080";
const productName = `A20蓝色商品${batch}`;
const product = {
  code: `${batch}-P`, name: productName, spec: "左前 / 蓝色", category: "成品总成",
  unit: "PCS", isSale: true, status: "启用", taxRate: 13, remark: batch
};
const ownedName = {
  type: "productName", listKey: "product-name-list", payload: { code: `${batch}-N`, name: productName, status: "启用", remark: batch },
  attempted: false, responseStatus: null, id: null
};
const ownedProduct = {
  type: "product", listKey: "product-master-list", payload: product,
  attempted: false, responseStatus: null, id: null
};
const ownedOrder = { attempted: false, id: null, billNo: null };
const result = {
  ok: false, batch, startedAt: new Date().toISOString(), resultPath: path.relative(rootDir, resultPath),
  fixtures: { name: ownedName, product: ownedProduct, order: ownedOrder },
  cleanup: { ok: false, records: [], errors: [] }
};

await mkdir(screenshotDir, { recursive: true });
await mkdir(path.dirname(resultPath), { recursive: true });

async function api(pathname, options = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    method: options.method ?? "GET",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { text }; }
  return { ok: response.ok, status: response.status, data };
}

async function requireApi(pathname, options = {}) {
  const result = await api(pathname, options);
  if (!result.ok) {
    throw new Error(`${options.method ?? "GET"} ${pathname} failed ${result.status}: ${JSON.stringify(result.data)}`);
  }
  return result.data;
}

async function exactRows(listKey, field, value, extra = {}) {
  const list = await requireApi(`/api/lists/${listKey}?${new URLSearchParams({
    keyword: "", page: "1", pageSize: "2", ...extra,
    columnFilters: JSON.stringify({ [field]: { operator: "等于", value } })
  })}`);
  if (!Array.isArray(list.rows) || !Number.isInteger(list.total) || list.total !== list.rows.length
    || list.total > 1 || list.rows.some(row => row[field] !== value)) {
    throw new Error(`A20 requires at most one exact ${listKey} ${field}=${value}`);
  }
  return list.rows;
}

function assertOwnedMaster(record, row) {
  if (!row || !/^[0-9a-f-]{36}$/i.test(String(row.id)) || row.code !== record.payload.code
    || row.name !== record.payload.name || row.remark !== batch || (record.id && record.id !== row.id)) {
    throw new Error(`A20 refuses unowned ${record.type} ${record.payload.code}`);
  }
  if (record.type === "product" && row.spec !== product.spec) throw new Error("A20 owned product spec drifted");
  record.id = row.id;
}

async function createOwnedMaster(record) {
  const before = await exactRows(record.listKey, "code", record.payload.code);
  assertDeepEqual(`new ${record.type} code absent`, before, []);
  record.attempted = true;
  record.expectedVersion = 0;
  const created = await api(`/api/master-data/${record.type}`, { method: "POST", body: record.payload });
  // Register the response before assertions or audit. A 409 is never adopted.
  record.responseStatus = created.status;
  if (created.status !== 201) throw new Error(`A20 strict ${record.type} creation failed HTTP ${created.status}`);
  record.id = created.data.id ?? null;
  const [row] = await exactRows(record.listKey, "code", record.payload.code);
  assertOwnedMaster(record, row);
  assertDeepEqual(`${record.type} initial version`, row.version, record.expectedVersion);
  record.expectedVersion = row.version;
  const auditResult = await requireApi(`/api/master-data/${record.type}/${encodeURIComponent(record.payload.code)}/audit`, { method: "POST" });
  assertDeepEqual(`${record.type} audit version`, auditResult.version, record.expectedVersion + 1);
  record.expectedVersion = auditResult.version;
  const [audited] = await exactRows(record.listKey, "code", record.payload.code);
  assertOwnedMaster(record, audited);
  assertDeepEqual(`${record.type} enabled and audited`, [audited.status, audited.auditStatus], ["启用", "已审核"]);
  if (record.type === "product") assertDeepEqual("owned product sale capability", audited.isSale, "是");
}

async function cleanupMaster(record) {
  if (!record.attempted || (record.responseStatus !== null && record.responseStatus !== 201)) {
    result.cleanup.records.push({ type: record.type, code: record.payload.code, action: "not-created-not-adopted" });
    return;
  }
  const [row] = await exactRows(record.listKey, "code", record.payload.code);
  if (row) {
    // Also recovers a committed create whose HTTP response was lost, using the
    // pre-checked absent exact code, unique name and run ownership marker.
    assertOwnedMaster(record, row);
    if (record.type === "productName") await cleanupOwnedName(record, row);
    else await removeMasterDataFixture({ apiBase, type: record.type, code: record.payload.code });
  }
  assertDeepEqual(`${record.type} cleanup residue`, await exactRows(record.listKey, "code", record.payload.code), []);
  result.cleanup.records.push({ type: record.type, code: record.payload.code, id: record.id, remaining: 0 });
}

async function cleanupOwnedName(record, row) {
  // The product-name DELETE route only disables the dictionary entry. Use the
  // public lifecycle first, then remove only this proven, unreferenced fixture.
  assertDeepEqual("owned name frozen version", row.version, record.expectedVersion);
  if (row.auditStatus === "已审核") {
    const reversed = await requireApi(`/api/master-data/productName/${encodeURIComponent(record.payload.code)}/reverse`, { method: "POST" });
    assertDeepEqual("owned name reverse version", reversed.version, record.expectedVersion + 1);
    record.expectedVersion = reversed.version;
  }
  const disabledResult = await requireApi(`/api/master-data/productName/${encodeURIComponent(record.payload.code)}`, { method: "DELETE" });
  assertDeepEqual("owned name disable version", disabledResult.version, record.expectedVersion + 1);
  record.expectedVersion = disabledResult.version;
  const [disabled] = await exactRows(record.listKey, "code", record.payload.code);
  assertOwnedMaster(record, disabled);
  assertDeepEqual("owned name disabled version", disabled.version, record.expectedVersion);
  assertDeepEqual("owned name disabled draft", [disabled.status, disabled.auditStatus], ["禁用", "未审核"]);
  if (!Number.isSafeInteger(disabled.version)) throw new Error("A20 name cleanup requires a version");
  const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
  const statement = `BEGIN; SET LOCAL lock_timeout='5s';
    LOCK TABLE public.md_product_name IN SHARE ROW EXCLUSIVE MODE;
    DO $a20_name$ DECLARE affected integer; BEGIN
      PERFORM id FROM public.md_product_name WHERE id=${literal(record.id)}::uuid FOR UPDATE;
      LOCK TABLE public.md_product IN SHARE MODE;
      IF NOT EXISTS (SELECT 1 FROM public.md_product_name WHERE id=${literal(record.id)}::uuid
        AND code=${literal(record.payload.code)} AND name=${literal(record.payload.name)} AND remark=${literal(batch)}
        AND version=${disabled.version} AND enabled=FALSE AND audit_status='DRAFT')
        OR EXISTS (SELECT 1 FROM public.md_product WHERE name=${literal(record.payload.name)})
        OR EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public.md_product_name'::regclass) THEN
        RAISE EXCEPTION 'A20 owned name cleanup provenance or references changed';
      END IF;
      DELETE FROM public.md_product_name WHERE id=${literal(record.id)}::uuid;
      GET DIAGNOSTICS affected = ROW_COUNT;
      IF affected <> 1 THEN RAISE EXCEPTION 'A20 owned name cleanup row count mismatch'; END IF;
    END $a20_name$; COMMIT;`;
  execFileSync("docker", ["exec", process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1",
    "-qAt", "-U", process.env.JDY_DATABASE_USER || "jdy", "-d", process.env.JDY_DATABASE || "jdy_erp", "-c", statement],
  { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

async function cleanupOrder() {
  if (!ownedOrder.attempted) {
    result.cleanup.records.push({ type: "salesOrder", action: "not-created" });
    return;
  }
  // The exact run remark recovers a saved draft even if the UI or response
  // assertion failed before its generated number could be read.
  const [row] = await exactRows("sales-order-form-list", "remark", batch, { view: "header" });
  if (row) {
    if (!/^[0-9a-f-]{36}$/i.test(String(row.id)) || typeof row.billNo !== "string" || !row.billNo.trim()
      || (ownedOrder.id && row.id !== ownedOrder.id) || (ownedOrder.billNo && row.billNo !== ownedOrder.billNo)) {
      throw new Error("A20 cleanup sales order identity drifted");
    }
    const detail = await requireApi(`/api/sales-orders/${encodeURIComponent(row.billNo)}`);
    if (detail.order?.id !== row.id || detail.order?.remark !== batch || detail.order?.customerCode !== "KH-001"
      || !detail.lines?.some(line => line.productCode === product.code && line.productId === ownedProduct.id)) {
      throw new Error("A20 cleanup refuses unowned sales order");
    }
    ownedOrder.id = row.id;
    ownedOrder.billNo = row.billNo;
    if (detail.order.status !== "DRAFT") throw new Error(`A20 cleanup refuses unexpected order status ${detail.order.status}`);
    await requireApi(`/api/sales-orders/${encodeURIComponent(row.billNo)}`, { method: "DELETE" });
  }
  if (ownedOrder.billNo) {
    const residue = await api(`/api/sales-orders/${encodeURIComponent(ownedOrder.billNo)}`);
    assertDeepEqual("sales order cleanup detail", residue.status, 404);
  }
  assertDeepEqual("sales order cleanup exact remark", await exactRows("sales-order-form-list", "remark", batch, { view: "header" }), []);
  result.cleanup.records.push({ type: "salesOrder", id: ownedOrder.id, billNo: ownedOrder.billNo, remaining: 0 });
}

async function currentWarehouse(code) {
  const [warehouse] = await exactRows("warehouse-master-selector", "code", code);
  if (!warehouse || typeof warehouse.name !== "string" || !warehouse.name.trim()
    || warehouse.status !== "启用" || warehouse.auditStatus !== "已审核") {
    throw new Error(`A20 requires a named, enabled and audited ${code} warehouse`);
  }
  return warehouse;
}

async function dispatchPaste(page, testId, text) {
  await page.getByTestId(testId).focus();
  await page.evaluate(
    ({ id, value }) => {
      const input = document.querySelector(`[data-testid="${id}"]`);
      if (!input) {
        throw new Error(`input not found: ${id}`);
      }
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", value);
      input.dispatchEvent(new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer
      }));
    },
    { id: testId, value: text }
  );
}

async function clickNewDocument(page) {
  await page.getByTestId("new-document").click();
  const dialog = page.getByTestId("new-document-unsaved-dialog");
  if (await dialog.isVisible().catch(() => false)) {
    await page.getByTestId("new-document-unsaved-confirm").click();
    await dialog.waitFor({ state: "hidden" });
  }
}

async function readLines(page) {
  const rows = await page.getByTestId("sales-entry-row").count();
  const productNameIndex = await entryColumnIndex(page, "物料名称");
  const specIndex = await entryColumnIndex(page, "规格型号");
  const lines = [];
  for (let index = 0; index < rows; index += 1) {
    const suffix = index === 0 ? "" : `-${index + 1}`;
    const row = page.getByTestId("sales-entry-row").nth(index);
    lines.push({
      productCode: await page.getByTestId(`sales-line-product${suffix}`).inputValue(),
      productName: (await row.locator("td").nth(productNameIndex).innerText()).trim(),
      spec: (await row.locator("td").nth(specIndex).innerText()).trim(),
      warehouseCode: await page.getByTestId(`sales-line-warehouse${suffix}`).inputValue(),
      qty: Number(await page.getByTestId(`sales-line-qty${suffix}`).inputValue()),
      unitPrice: Number(await page.getByTestId(`sales-line-price${suffix}`).inputValue()),
      amount: (await page.getByTestId(`sales-line-amount${suffix}`).innerText()).trim()
    });
  }
  return lines;
}

async function entryColumnIndex(page, title) {
  const headers = await page.locator(".entry-table thead th:visible").evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim() ?? ""));
  const index = headers.findIndex((text) => text.includes(title));
  if (index < 0) {
    throw new Error(`entry column not found: ${title}; headers=${JSON.stringify(headers)}`);
  }
  return index;
}

function simplify(lines) {
  return lines.map((line) => ({
    productCode: line.productCode,
    warehouseCode: line.warehouseCode,
    qty: line.qty,
    unitPrice: line.unitPrice
  }));
}

function assertDeepEqual(name, actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${name} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const expectedLines = [
  { productCode: "CP-001", warehouseCode: "CK-001", qty: 2, unitPrice: 86 },
  { productCode: product.code, warehouseCode: "CK-003", qty: 3, unitPrice: 94 },
  { productCode: "PJ-014", warehouseCode: "CK-002", qty: 4, unitPrice: 12 }
];

let browser;
let page;
let failure;

try {
  await installApiSession(apiBase);
  await createOwnedMaster(ownedName);
  await createOwnedMaster(ownedProduct);
  const warehouses = [await currentWarehouse("CK-001"), await currentWarehouse("CK-002"), await currentWarehouse("CK-003")];
  result.warehouses = warehouses.map(({ code, name }) => ({ code, name }));
  const pasteText = [
    "物料名称\t规格型号\t仓库\t数量\t单价",
    `控制臂总成\t左前 / 黑色\t${warehouses[0].name}\t2\t86`,
    `${productName}\t左前 / 蓝色\tCK-003\t3\t94`,
    `衬套\t65mm / 加强\t${warehouses[1].name}\t4\t12`
  ].join("\n");
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await loginAsAdmin(page);
  await page.getByTestId("module-销售管理").hover();
  await page.getByTestId("entry-sales-order-form").click();
  await page.getByTestId("sales-line-product").waitFor({ state: "visible" });
  await clickNewDocument(page);
  const billNoInput = page.getByTestId("sales-bill-no");
  assertDeepEqual("new sales order bill no", await billNoInput.inputValue(), "");
  assertDeepEqual("new sales order bill no editable", await billNoInput.isEditable(), false);
  await page.getByTestId("sales-party-code").fill("KH-001");
  await page.getByTestId("sales-remark").fill(batch);

  await dispatchPaste(page, "sales-line-product", pasteText);
  await page.getByText("已粘贴 3 行分录").waitFor({ state: "visible" });
  const linesAfterPaste = await readLines(page);
  result.linesAfterPaste = linesAfterPaste;
  assertDeepEqual("pasted UI lines", simplify(linesAfterPaste), expectedLines);
  assertDeepEqual("pasted names", linesAfterPaste.map((line) => line.productName), ["控制臂总成", productName, "衬套"]);
  assertDeepEqual("pasted specs", linesAfterPaste.map((line) => line.spec), ["左前 / 黑色", "左前 / 蓝色", "65mm / 加强"]);
  const totalAfterPaste = (await page.getByTestId("document-total-amount").innerText()).trim();
  result.totalAfterPaste = totalAfterPaste;
  if (totalAfterPaste !== "567.26") {
    throw new Error(`total expected 567.26, got ${totalAfterPaste}`);
  }

  ownedOrder.attempted = true;
  const saveResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/sales-orders/draft"
    && response.request().method() === "POST").then(async response => {
    const body = await response.json();
    if (response.ok()) {
      ownedOrder.id = body.id ?? null;
      ownedOrder.billNo = body.billNo ?? null;
    }
    assertDeepEqual("sales draft save HTTP status", response.status(), 201);
    assertDeepEqual("sales draft save run marker", response.request().postDataJSON().remark, batch);
  });
  const saved = await Promise.allSettled([saveResponse, saveDocument(page)]);
  const saveFailure = saved.find(item => item.status === "rejected");
  if (saveFailure) throw saveFailure.reason;
  await page.waitForFunction(() => {
    const input = document.querySelector('[data-testid="sales-bill-no"]');
    return input instanceof HTMLInputElement && /^XSDD\d{6}$/.test(input.value);
  });
  const billNo = await billNoInput.inputValue();
  assertDeepEqual("saved bill no matches response", billNo, ownedOrder.billNo);
  if (!/^XSDD\d{6}$/.test(billNo)) {
    throw new Error(`saved sales order bill no should match XSDD######, got ${JSON.stringify(billNo)}`);
  }
  const detail = await requireApi(`/api/sales-orders/${encodeURIComponent(billNo)}`);
  const savedLines = detail.lines.map((line) => ({
    productCode: String(line.productCode ?? ""),
    warehouseCode: String(line.warehouseCode ?? ""),
    qty: Number(line.qty ?? 0),
    unitPrice: Number(line.unitPrice ?? 0)
  }));
  result.savedLines = savedLines;
  assertDeepEqual("saved lines", savedLines, expectedLines);
  assertDeepEqual("saved amount matches UI", Number(detail.order.totalAmount), Number(totalAfterPaste));

  const screenshot = `a20-entry-name-spec-paste-${batch}.png`;
  await page.screenshot({ path: path.join(screenshotDir, screenshot), fullPage: true });
  Object.assign(result, {
    generatedAt: new Date().toISOString(),
    billNo,
    linesAfterPaste,
    totalAfterPaste,
    savedLines,
    screenshot: path.relative(rootDir, path.join(screenshotDir, screenshot))
  });
} catch (error) {
  failure = error;
  result.error = String(error?.message || error);
} finally {
  const actions = [
    ["browser", async () => { if (browser) await browser.close(); }],
    ["salesOrder", cleanupOrder],
    ["product", () => cleanupMaster(ownedProduct)],
    ["productName", () => cleanupMaster(ownedName)]
  ];
  for (const [stage, action] of actions) {
    try { await action(); } catch (error) { result.cleanup.errors.push({ stage, message: String(error?.message || error) }); }
  }
  result.cleanup.ok = result.cleanup.errors.length === 0;
  result.ok = !failure && result.cleanup.ok;
  result.finishedAt = new Date().toISOString();
  await writeFile(resultPath, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

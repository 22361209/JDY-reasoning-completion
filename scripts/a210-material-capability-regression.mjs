#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, request } from "playwright";
import { createIsolatedAdminSessionFixture } from "./helpers/regression-auth.mjs";

// The standard runner owns preflight, process provenance, DB authorization and credentials.
// This acceptance uses actual lists/documents and browser traffic; it installs no routes or mocks.
const root = path.resolve(import.meta.dirname, "..");
const apiBase = process.env.JDY_API_BASE || "http://127.0.0.1:8080";
const frontend = process.env.JDY_FRONTEND_URL || "http://127.0.0.1:5173/";
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const database = process.env.JDY_POSTGRES_DATABASE || "jdy_erp";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const run = `A210-${randomBytes(8).toString("hex")}`;
const artifactDir = path.join(root, "verification/a210", run);
const resultPath = path.join(root, "verification/a210-material-capability-regression.json");
const runResultPath = path.join(artifactDir, "result.json");
const recoveryPath = path.join(artifactDir, "fixture-ownership.json");
const result = { ok: false, run, startedAt: new Date().toISOString(), fixtureCount: 420,
  runResultPath: path.relative(root, runResultPath),
  apiCandidates: [], browser: [], documents: [], screenshots: [], browserErrors: [], cleanup: { complete: false } };
const required = { all: [], sale: ["isSale"], purchase: ["isPurchase"], inventory: ["isInventory"], produce: ["isProduce"],
  "sale-inventory": ["isSale", "isInventory"], "purchase-inventory": ["isPurchase", "isInventory"], "produce-inventory": ["isProduce", "isInventory"] };
const products = Array.from({ length: 420 }, (_, index) => {
  const kind = index % 12;
  const all = [0, 8, 9, 10, 11].includes(kind);
  return { id: randomUUID(), nameId: randomUUID(), index: index + 1,
    code: `${run}-P-${String(index + 1).padStart(4, "0")}`, name: `${run}物料${String(index + 1).padStart(4, "0")}`,
    spec: `A210规格${index + 1}`, enabled: kind !== 9, audited: kind !== 8,
    isSale: all || [1, 5].includes(kind), isPurchase: all || [2, 6].includes(kind),
    isInventory: all || [3, 5, 6, 7].includes(kind), isProduce: all || [4, 7].includes(kind) };
});
const owned = Object.fromEntries(["warehouse", "customer", "supplier", "sales", "purchase", "bom", "bomSecond", "departmentFirst", "departmentSecond"].map(key => [key, { id: randomUUID(), code: `${run}-${key}` }]));
const departmentName = `${run}同名生产车间`;
const late = products.at(-1), lateSecond = products.at(-2);
const expected = selection => products.filter(p => p.enabled && p.audited && required[selection].every(field => p[field]));
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const idsSql = products.map(p => literal(p.id)).join(",");
const namesSql = products.map(p => literal(p.nameId)).join(",");
const secrets = new Set();
const pendingResponses = new Set();
let admin, client, browser, context, page, seedAttempted = false;

function sanitized(error) {
  for (const value of admin?.sensitiveArtifactValues() ?? []) if (value) secrets.add(value);
  let message = String(error?.message || error);
  for (const value of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) message = message.replaceAll(value, "[redacted]");
  return message.slice(0, 2200);
}
function observeResponse(pending) {
  pendingResponses.add(pending);
  // Observe immediately: an action can fail before its response is awaited.
  void pending.catch(() => {});
  return pending;
}
async function persistOwnership() {
  const contents = `${JSON.stringify({ run, owned, products: products.map(({ id, nameId, code }) => ({ id, nameId, code })) }, null, 2)}\n`;
  const file = await open(recoveryPath, "wx", 0o600);
  try { await file.writeFile(contents); await file.sync(); } finally { await file.close(); }
  const directory = await open(artifactDir, "r");
  try { await directory.sync(); } finally { await directory.close(); }
  result.fixtureOwnership = { path: path.relative(root, recoveryPath), sha256: createHash("sha256").update(contents).digest("hex") };
}
function sql(statement) {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", database, "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}
function seed() {
  seedAttempted = true;
  sql(`BEGIN;
    DO $prerequisite$ BEGIN
      IF NOT EXISTS(SELECT 1 FROM public.sys_account_set WHERE code='BLD-TEST' AND schema_name='public')
        OR NOT EXISTS(SELECT 1 FROM public.md_unit WHERE code='PCS' AND enabled AND audit_status='AUDITED')
        OR NOT EXISTS(SELECT 1 FROM public.md_product_category WHERE code='YCL' AND enabled AND audit_status='AUDITED')
      THEN RAISE EXCEPTION 'A210 isolated BLD-TEST prerequisites unavailable'; END IF;
    END $prerequisite$;
    INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES('${owned.warehouse.id}','${owned.warehouse.code}','${run}仓库','AUDITED');
    INSERT INTO public.md_customer(id,code,name,audit_status) VALUES('${owned.customer.id}','${owned.customer.code}','${run}客户','AUDITED');
    INSERT INTO public.md_supplier(id,code,name,audit_status) VALUES('${owned.supplier.id}','${owned.supplier.code}','${run}供应商','AUDITED');
    INSERT INTO public.md_production_department(id,code,name,enabled,audit_status) VALUES
      ('${owned.departmentFirst.id}','${owned.departmentFirst.code}',${literal(departmentName)},TRUE,'AUDITED'),
      ('${owned.departmentSecond.id}','${owned.departmentSecond.code}',${literal(departmentName)},TRUE,'AUDITED');
    INSERT INTO public.md_product_name(id,code,name,enabled,audit_status) VALUES
      ${products.map(p => `('${p.nameId}','${p.code}',${literal(p.name)},${p.enabled},'${p.audited ? "AUDITED" : "DRAFT"}')`).join(",")};
    INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,enabled,audit_status,is_sale,is_purchase,is_inventory,is_produce,default_warehouse_id,default_warehouse_code)
      SELECT p.id::uuid,p.code,p.name,p.spec,u.code,u.id,c.name,c.id,p.enabled,p.audit_status,p.is_sale,p.is_purchase,p.is_inventory,p.is_produce,'${owned.warehouse.id}'::uuid,'${owned.warehouse.code}'
      FROM (VALUES ${products.map(p => `('${p.id}','${p.code}',${literal(p.name)},${literal(p.spec)},${p.enabled},'${p.audited ? "AUDITED" : "DRAFT"}',${p.isSale},${p.isPurchase},${p.isInventory},${p.isProduce})`).join(",")})
      AS p(id,code,name,spec,enabled,audit_status,is_sale,is_purchase,is_inventory,is_produce)
      CROSS JOIN public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    UPDATE public.md_product SET default_workshop_id='${owned.departmentFirst.id}',default_workshop=${literal(departmentName)}
      WHERE id='${products[8].id}' AND code='${products[8].code}';
    INSERT INTO public.prod_bom(id,code,product_id,qty,audit_status,enabled,is_current,bom_category) VALUES
      ('${owned.bom.id}','${owned.bom.code}','${late.id}',1,'AUDITED',TRUE,TRUE,'自制BOM'),
      ('${owned.bomSecond.id}','${owned.bomSecond.code}','${lateSecond.id}',1,'AUDITED',TRUE,TRUE,'自制BOM');
    INSERT INTO public.prod_bom_line(bom_id,line_no,material_id,qty,product_qty,material_qty,unit_qty,issue_warehouse_id,issue_warehouse_code) VALUES
      ('${owned.bom.id}',1,'${products[3].id}',1,1,1,1,'${owned.warehouse.id}','${owned.warehouse.code}'),
      ('${owned.bomSecond.id}',1,'${products[3].id}',1,1,1,1,'${owned.warehouse.id}','${owned.warehouse.code}');
    INSERT INTO public.sales_order(id,bill_no,customer_id,bill_date,status,total_amount,owner_name,currency)
      VALUES('${owned.sales.id}','${owned.sales.code}','${owned.customer.id}',CURRENT_DATE,'DRAFT',10,'${run}','CNY');
    INSERT INTO public.sales_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot)
      VALUES('${owned.sales.id}',1,'${products[2].id}','${owned.warehouse.id}',1,10,10,'${products[2].code}',${literal(products[2].name)},${literal(products[2].spec)},'PCS');
    INSERT INTO public.purchase_order(id,bill_no,supplier_id,bill_date,status,total_amount,owner_name,currency)
      VALUES('${owned.purchase.id}','${owned.purchase.code}','${owned.supplier.id}',CURRENT_DATE,'DRAFT',10,'${run}','CNY');
    INSERT INTO public.purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot)
      VALUES('${owned.purchase.id}',1,'${products[1].id}','${owned.warehouse.id}',1,10,10,'${products[1].code}',${literal(products[1].name)},${literal(products[1].spec)},'PCS');
    COMMIT;`);
  assert.equal(sql(`SELECT count(*) FROM public.md_product WHERE id IN(${idsSql})`), "420");
}
function databaseDocument(key) {
  const table = key === "sales" ? "sales_order" : "purchase_order";
  return JSON.parse(sql(`SELECT jsonb_build_object('header',(SELECT to_jsonb(h) FROM public.${table} h WHERE id='${owned[key].id}'),
    'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY line_no) FROM public.${table}_line l WHERE order_id='${owned[key].id}'))`));
}
function cleanBusiness() {
  if (!seedAttempted) return;
  const productPairs = products.map(p => `('${p.id}'::uuid,'${p.code}')`).join(",");
  const namePairs = products.map(p => `('${p.nameId}'::uuid,'${p.code}')`).join(",");
  sql(`BEGIN;
    DO $owned$ BEGIN
      IF EXISTS(SELECT 1 FROM public.md_product p JOIN (VALUES ${productPairs}) AS o(id,code) ON p.id=o.id WHERE p.code<>o.code)
        OR EXISTS(SELECT 1 FROM public.md_product_name p JOIN (VALUES ${namePairs}) AS o(id,code) ON p.id=o.id WHERE p.code<>o.code)
        OR EXISTS(SELECT 1 FROM public.sales_order WHERE id='${owned.sales.id}' AND bill_no<>'${owned.sales.code}')
        OR EXISTS(SELECT 1 FROM public.purchase_order WHERE id='${owned.purchase.id}' AND bill_no<>'${owned.purchase.code}')
        OR EXISTS(SELECT 1 FROM public.md_warehouse WHERE id='${owned.warehouse.id}' AND code<>'${owned.warehouse.code}')
        OR EXISTS(SELECT 1 FROM public.md_customer WHERE id='${owned.customer.id}' AND code<>'${owned.customer.code}')
        OR EXISTS(SELECT 1 FROM public.md_supplier WHERE id='${owned.supplier.id}' AND code<>'${owned.supplier.code}')
        OR EXISTS(SELECT 1 FROM public.md_production_department WHERE id='${owned.departmentFirst.id}' AND (code<>'${owned.departmentFirst.code}' OR name<>${literal(departmentName)}))
        OR EXISTS(SELECT 1 FROM public.md_production_department WHERE id='${owned.departmentSecond.id}' AND (code<>'${owned.departmentSecond.code}' OR name<>${literal(departmentName)}))
        OR EXISTS(SELECT 1 FROM public.prod_bom WHERE id='${owned.bom.id}' AND code<>'${owned.bom.code}')
        OR EXISTS(SELECT 1 FROM public.prod_bom WHERE id='${owned.bomSecond.id}' AND code<>'${owned.bomSecond.code}')
      THEN RAISE EXCEPTION 'A210 fixture ownership drift'; END IF;
    END $owned$;
    DELETE FROM public.sales_order_line WHERE order_id='${owned.sales.id}';
    DELETE FROM public.sales_order WHERE id='${owned.sales.id}' AND bill_no='${owned.sales.code}';
    DELETE FROM public.purchase_order_line WHERE order_id='${owned.purchase.id}';
    DELETE FROM public.purchase_order WHERE id='${owned.purchase.id}' AND bill_no='${owned.purchase.code}';
    DELETE FROM public.prod_bom_line WHERE bom_id IN('${owned.bom.id}','${owned.bomSecond.id}');
    DELETE FROM public.prod_bom WHERE (id='${owned.bom.id}' AND code='${owned.bom.code}') OR (id='${owned.bomSecond.id}' AND code='${owned.bomSecond.code}');
    DELETE FROM public.md_product WHERE id IN(${idsSql});
    DELETE FROM public.md_product_name WHERE id IN(${namesSql});
    DELETE FROM public.md_warehouse WHERE id='${owned.warehouse.id}' AND code='${owned.warehouse.code}';
    DELETE FROM public.md_customer WHERE id='${owned.customer.id}' AND code='${owned.customer.code}';
    DELETE FROM public.md_supplier WHERE id='${owned.supplier.id}' AND code='${owned.supplier.code}';
    DELETE FROM public.md_production_department WHERE id='${owned.departmentFirst.id}' AND code='${owned.departmentFirst.code}' AND name=${literal(departmentName)};
    DELETE FROM public.md_production_department WHERE id='${owned.departmentSecond.id}' AND code='${owned.departmentSecond.code}' AND name=${literal(departmentName)};
    COMMIT;`);
  const remaining = Number(sql(`SELECT (SELECT count(*) FROM public.md_product WHERE id IN(${idsSql}))+
    (SELECT count(*) FROM public.md_product_name WHERE id IN(${namesSql}))+
    (SELECT count(*) FROM public.md_warehouse WHERE id='${owned.warehouse.id}')+
    (SELECT count(*) FROM public.md_customer WHERE id='${owned.customer.id}')+
    (SELECT count(*) FROM public.md_supplier WHERE id='${owned.supplier.id}')+
    (SELECT count(*) FROM public.md_production_department WHERE id IN('${owned.departmentFirst.id}','${owned.departmentSecond.id}'))+
    (SELECT count(*) FROM public.sales_order WHERE id='${owned.sales.id}')+
    (SELECT count(*) FROM public.sales_order_line WHERE order_id='${owned.sales.id}')+
    (SELECT count(*) FROM public.purchase_order WHERE id='${owned.purchase.id}')+
    (SELECT count(*) FROM public.purchase_order_line WHERE order_id='${owned.purchase.id}')+
    (SELECT count(*) FROM public.prod_bom WHERE id IN('${owned.bom.id}','${owned.bomSecond.id}'))+
    (SELECT count(*) FROM public.prod_bom_line WHERE bom_id IN('${owned.bom.id}','${owned.bomSecond.id}'))`));
  assert.equal(remaining, 0, "A210 owned fixture residue");
  result.cleanup.businessRowsRemaining = remaining;
}
async function api(pathname, { method = "GET", body, expectedStatus = 200 } = {}) {
  const response = await client.fetch(pathname, { method, data: body, timeout: 15000 });
  const text = await response.text();
  assert.equal(response.status(), expectedStatus, `${method} ${pathname}: ${text}`);
  return text ? JSON.parse(text) : {};
}
function filters(selection) {
  return Object.fromEntries([["status", "启用"], ["auditStatus", "已审核"], ...required[selection].map(field => [field, "是"])]
    .map(([key, value]) => [key, { operator: "等于", value }]));
}
function assertRows(rows, selection, total) {
  assert.equal(total, expected(selection).length, `${selection} total before paging`);
  const allowed = new Set(expected(selection).map(p => p.code));
  assert.equal(new Set(rows.map(row => row.code)).size, rows.length);
  for (const row of rows) {
    assert(allowed.has(row.code), `${selection} unexpected candidate ${row.code}`);
    assert.equal(row.status, "启用"); assert.equal(row.auditStatus, "已审核");
    for (const field of required[selection]) assert.equal(row[field], "是");
  }
}
async function verifyApiMatrix() {
  for (const selection of Object.keys(required)) {
    const wanted = expected(selection).map(p => p.code), codes = [], pages = [];
    for (let pageNo = 1; codes.length < wanted.length; pageNo += 1) {
      const query = new URLSearchParams({ keyword: `${run}-P-`, page: String(pageNo), pageSize: "100", sortField: "code", sortOrder: "asc", columnFilters: JSON.stringify(filters(selection)) });
      const data = await api(`/api/lists/product-master-list?${query}`);
      assert.equal(data.page, pageNo); assert.equal(data.pageSize, 100);
      assertRows(data.rows, selection, data.total);
      assert.deepEqual(data.rows.map(row => row.code), wanted.slice((pageNo - 1) * 100, pageNo * 100));
      codes.push(...data.rows.map(row => row.code)); pages.push({ page: pageNo, count: data.rows.length });
    }
    assert.deepEqual(codes, wanted);
    result.apiCandidates.push({ caseId: `api-${selection}-all-pages`, selection, total: wanted.length, pages, codes });
  }
}
async function screenshot(name) {
  const destination = path.join(artifactDir, `${name}.png`);
  await page.screenshot({ path: destination, fullPage: true });
  result.screenshots.push(path.relative(root, destination));
}
async function openEntry(moduleName, entryId, { list = false } = {}) {
  await page.goto(frontend, { waitUntil: "networkidle" });
  await page.getByTestId(`module-${moduleName}`).hover();
  await page.getByTestId(`entry-${entryId}`).click();
  if (list) {
    await page.getByTestId(`list-page-${entryId}`).waitFor({ state: "visible" });
    await page.getByTestId("list-create").click();
  }
}
async function productResponse(action, { keyword, pageNo = 1, pageSize, selection }) {
  const pending = observeResponse(page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/lists/product-master-list" && url.searchParams.get("keyword") === keyword
      && Number(url.searchParams.get("page")) === pageNo && Number(url.searchParams.get("pageSize")) === pageSize;
  }));
  await action();
  const response = await pending;
  assert.equal(response.status(), 200, await response.text());
  const url = new URL(response.url()), applied = JSON.parse(url.searchParams.get("columnFilters") || "{}");
  for (const [key, value] of Object.entries(filters(selection))) assert.deepEqual(applied[key], value, `mandatory ${key}`);
  return response.json();
}
async function waitInput(testId, value) {
  await page.waitForFunction(({ testId, value }) => document.querySelector(`[data-testid="${testId}"]`)?.value === value, { testId, value });
}
async function fullSelector(openButton, selection, testId, caseId) {
  const data = await productResponse(() => page.getByTestId(openButton).click(), { keyword: `${run}-P-`, pageSize: 100, selection });
  assertRows(data.rows, selection, data.total);
  const dialog = page.getByTestId("master-selector-source-selector-dialog");
  await dialog.waitFor({ state: "visible" });
  const codes = [], pages = [];
  let current = data;
  for (let pageNo = 1; ; pageNo += 1) {
    await page.getByTestId("master-selector-source-selector-pagination").getByText(`第 ${pageNo} / ${Math.ceil(current.total / 100)} 页`, { exact: true }).waitFor();
    const rowCodes = await dialog.locator('[data-testid^="master-selector-source-line-"]').evaluateAll(nodes => nodes.map(n => n.getAttribute("data-testid").replace("master-selector-source-line-", "")));
    assert.deepEqual(rowCodes, current.rows.map(row => row.code), "DOM page agrees with its actual response");
    assertRows(current.rows, selection, current.total);
    codes.push(...rowCodes); pages.push({ page: pageNo, count: rowCodes.length });
    if (codes.length === current.total) break;
    assert(codes.length < current.total && rowCodes.length === 100, "full selector pagination progresses");
    current = await productResponse(() => dialog.getByRole("button", { name: "下一页", exact: true }).click(),
      { keyword: `${run}-P-`, pageNo: pageNo + 1, pageSize: 100, selection });
  }
  assert.deepEqual([...codes].sort(), expected(selection).map(p => p.code).sort());
  const search = page.getByTestId("master-selector-source-selector-search");
  await search.fill(late.code);
  const exact = await productResponse(() => search.press("Enter"), { keyword: late.code, pageSize: 100, selection });
  assert.equal(exact.total, 1); assert.equal(exact.rows[0].id, late.id);
  await page.getByTestId(`master-selector-source-line-${late.code}`).waitFor();
  await screenshot(`${caseId}-full-exact`);
  await page.getByTestId(`master-selector-source-line-${late.code}`).click();
  await dialog.waitFor({ state: "hidden" }); await waitInput(testId, late.code);
  return { total: codes.length, pages, codes, exactCode: late.code, exactFixtureIndex: late.index };
}
async function paste(testId, text) {
  const prevented = await page.getByTestId(testId).evaluate((input, value) => {
    const clipboardData = new DataTransfer(); clipboardData.setData("text/plain", value);
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData });
    input.dispatchEvent(event); return event.defaultPrevented;
  }, text);
  assert(prevented, "structured product paste is handled by the real form");
}
const formCases = [
  ["销售管理", "sales-quote-form", "sales-quote", "sale"], ["销售管理", "sales-order-form", "sales", "sale"],
  ["销售管理", "sales-out-form", "sales-out", "sale-inventory"], ["销售管理", "delivery-notice-form", "delivery-notice", "sale-inventory"],
  ["采购管理", "purchase-order-form", "purchase", "purchase"], ["采购管理", "purchase-in-form", "purchase-in", "purchase-inventory"],
  ["库存管理", "other-in-form", "other-stock-in", "inventory"], ["库存管理", "other-out-form", "other-stock-out", "inventory"],
  ["库存管理", "stock-transfer-form", "stock-transfer", "inventory"], ["库存管理", "stock-count-form", "stock-count", "inventory"],
  ["生产管理", "material-issue-form", "material-issue", "inventory"], ["生产管理", "product-in-form", "product-in", "produce-inventory"]
];
async function verifyDocumentForm([moduleName, entryId, prefix, selection]) {
  await openEntry(moduleName, entryId);
  const testId = `${prefix}-line-product`, input = page.getByTestId(testId);
  await input.waitFor({ state: "visible" });
  const broad = await productResponse(() => input.fill(`${run}-P-`), { keyword: `${run}-P-`, pageSize: 20, selection });
  assertRows(broad.rows, selection, broad.total); assert.equal(broad.rows.length, 20);
  await page.getByTestId(`${testId}-candidate-message`).filter({ hasText: `共 ${broad.total} 条` }).waitFor();
  const full = await fullSelector(`${testId}-open-selector`, selection, testId, entryId);
  const exact = await productResponse(() => input.fill(lateSecond.code), { keyword: lateSecond.code, pageSize: 20, selection });
  assert.equal(exact.total, 1); assert.equal(exact.rows[0].id, lateSecond.id);
  const menu = input.locator("..").locator(".master-selector__menu");
  await menu.getByRole("button").filter({ hasText: lateSecond.code }).waitFor();
  await input.press("Enter"); await waitInput(testId, lateSecond.code);
  await paste(testId, `${late.code.toLowerCase()}\t${owned.warehouse.code.toLowerCase()}\t2\t10\n${lateSecond.code.toLowerCase()}\t${owned.warehouse.code.toLowerCase()}\t3\t11`);
  await waitInput(testId, late.code); await waitInput(`${testId}-2`, lateSecond.code);
  assert.equal(await page.getByTestId(`${prefix}-line-warehouse`).inputValue(), owned.warehouse.code);
  assert.equal(await page.getByTestId(`${prefix}-line-warehouse-2`).inputValue(), owned.warehouse.code);
  assert.equal(await page.getByTestId(`${prefix}-line-qty`).inputValue(), "2");
  const ineligible = products.find(p => p.enabled && p.audited && required[selection].some(field => !p[field]));
  const negative = [];
  for (const item of [ineligible, products[8], products[9]]) {
    const response = await productResponse(() => input.fill(item.code), { keyword: item.code, pageSize: 20, selection });
    assert.equal(response.total, 0); assert.deepEqual(response.rows, []);
    await page.getByTestId(`${testId}-candidate-message`).filter({ hasText: "没有符合条件" }).waitFor();
    assert.equal(await menu.getByRole("button").count(), 0);
    negative.push({ code: item.code, total: response.total, reason: !item.audited ? "draft" : !item.enabled ? "disabled" : "capability" });
  }
  const missingCode = `${run}-MISSING`;
  const missing = await productResponse(() => input.fill(missingCode), { keyword: missingCode, pageSize: 20, selection });
  assert.equal(missing.total, 0); assert.deepEqual(missing.rows, []);
  await page.getByTestId(`${testId}-candidate-message`).filter({ hasText: "没有符合条件" }).waitFor();
  assert.equal(await menu.getByRole("button").count(), 0, "missing keyword has no static example candidate");
  await screenshot(`${entryId}-missing-keyword`);
  result.browser.push({ caseId: `ui-${entryId}`, entryId, selection, inline: { total: broad.total, shown: broad.rows.length }, full,
    typedExact: { code: lateSecond.code, fixtureIndex: lateSecond.index, total: exact.total },
    pasted: [late.code, lateSecond.code], pasteInputCase: "lowercase", pastedWarehouse: owned.warehouse.code, negatives: negative, missingKeyword: { keyword: missingCode, total: missing.total, candidates: 0 } });
}
async function verifyProductionSelector({ entryId, testId, openButton, selection, caseId, menuSelector, inlinePageSize = 20 }) {
  await openEntry("生产管理", entryId, { list: true });
  const input = page.getByTestId(testId); await input.waitFor({ state: "visible" });
  const broad = await productResponse(() => input.fill(`${run}-P-`), { keyword: `${run}-P-`, pageSize: inlinePageSize, selection });
  assertRows(broad.rows, selection, broad.total);
  await page.locator(menuSelector).getByText(new RegExp(`共 ${broad.total} 条`)).waitFor();
  const full = await fullSelector(openButton, selection, testId, caseId);
  const exact = await productResponse(() => input.fill(lateSecond.code), { keyword: lateSecond.code, pageSize: inlinePageSize, selection });
  assert.equal(exact.total, 1); assert.equal(exact.rows[0].id, lateSecond.id);
  if (caseId === "ui-bom-parent") {
    // An exact mother code fills the snapshot and closes its menu immediately.
    await page.waitForFunction(name => [...document.querySelectorAll(".bom-product-fields label")]
      .some(label => label.querySelector("span")?.textContent?.trim() === "母件名称"
        && label.querySelector("input")?.value === name), lateSecond.name);
    assert.equal(await page.locator(".bom-product-fields").getByLabel("规格型号", { exact: true }).inputValue(), lateSecond.spec);
    assert.equal(await page.locator(".bom-product-fields").getByLabel("单位", { exact: true }).inputValue(), "PCS");
    await page.locator(menuSelector).waitFor({ state: "hidden" });
  } else {
    await page.locator(menuSelector).getByRole("button").filter({ hasText: lateSecond.code }).waitFor();
    await input.press("Enter");
  }
  await waitInput(testId, lateSecond.code);
  if (entryId === "production-plan-list") await page.getByTestId("production-plan-entry-row").filter({ hasText: owned.bomSecond.code }).waitFor();
  const rejected = products.find(p => p.enabled && p.audited && required[selection].some(field => !p[field]));
  const absent = await productResponse(() => input.fill(rejected.code), { keyword: rejected.code, pageSize: inlinePageSize, selection });
  assert.equal(absent.total, 0); assert.deepEqual(absent.rows, []);
  await page.locator(menuSelector).getByText(/没有匹配/).waitFor();
  assert.equal(await page.locator(menuSelector).getByRole("button").count(), 0);
  result.browser.push({ caseId, entryId, selection, inline: { total: broad.total, shown: broad.rows.length }, full,
    typedExact: { code: lateSecond.code, fixtureIndex: lateSecond.index }, rejected: { code: rejected.code, total: 0 } });
}
async function verifyStrictDictionary() {
  await openEntry("基础资料", "product-master-list", { list: true });
  const input = page.getByTestId("master-record-name");
  await input.waitFor({ state: "visible" });
  const query = async keyword => {
    const pending = observeResponse(page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/lists/product-name-list" && url.searchParams.get("keyword") === keyword
        && Number(url.searchParams.get("pageSize")) === 24;
    }));
    await input.fill(keyword); const response = await pending;
    assert.equal(response.status(), 200, await response.text());
    const applied = JSON.parse(new URL(response.url()).searchParams.get("columnFilters") || "{}");
    assert.deepEqual(applied.status, filters("all").status); assert.deepEqual(applied.auditStatus, filters("all").auditStatus);
    return response.json();
  };
  const broad = await query(run);
  assert.equal(broad.total, expected("all").length); assert.equal(broad.rows.length, 24);
  for (const row of broad.rows) { assert.equal(row.status, "启用"); assert.equal(row.auditStatus, "已审核"); }
  await page.getByTestId("master-record-name-candidate-message").filter({ hasText: `共 ${broad.total} 条` }).waitFor();
  await screenshot("strict-name-dictionary-broad");
  const exact = await query(late.name); assert.equal(exact.total, 1); assert.equal(exact.rows[0].name, late.name);
  // FieldRenderer's options remain the actual server candidates; keyboard confirms this late item.
  await input.locator("..").getByRole("button").filter({ hasText: late.name }).waitFor();
  await input.press("Enter"); await waitInput("master-record-name", late.name);
  const rejected = await query(products[8].name); assert.equal(rejected.total, 0); assert.deepEqual(rejected.rows, []);
  await input.locator("..").getByText("没有匹配资料", { exact: true }).waitFor();
  result.browser.push({ caseId: "ui-strict-name-dictionary", entryId: "product-master-list", selection: "approved-enabled-dictionary",
    inline: { total: broad.total, shown: broad.rows.length }, exact: { name: late.name, fixtureIndex: late.index, total: exact.total }, rejected: { name: products[8].name, total: 0 } });
}
async function verifySameNameDepartment() {
  const product = products[8], fieldId = "master-record-defaultWorkshop";
  const endpoint = `/api/master-data/product/${product.code}`;
  const storedDepartment = () => JSON.parse(sql(`SELECT jsonb_build_object('id',default_workshop_id,'name',default_workshop)
    FROM public.md_product WHERE id='${product.id}' AND code='${product.code}'`));
  const openProduct = async () => {
    await page.goto(frontend, { waitUntil: "networkidle" });
    await page.getByTestId("module-基础资料").hover();
    await page.getByTestId("entry-product-master-list").click();
    const panel = page.getByTestId("list-page-product-master-list");
    await panel.waitFor({ state: "visible" });
    await panel.getByTestId("list-keyword").fill(product.code);
    await panel.getByTestId("list-keyword").press("Enter");
    await panel.getByTestId(`open-master-${product.code}`).click();
    await page.getByTestId("master-record-page").waitFor({ state: "visible" });
  };
  assert.deepEqual(storedDepartment(), { id: owned.departmentFirst.id, name: departmentName });
  await openProduct();
  await waitInput(fieldId, owned.departmentFirst.code);
  await page.getByTestId("master-record-edit").click();
  const input = page.getByTestId(fieldId);
  const candidates = observeResponse(page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/lists/production-department-list" && url.searchParams.get("keyword") === owned.departmentSecond.code
      && Number(url.searchParams.get("pageSize")) === 24;
  }));
  await input.fill(owned.departmentSecond.code);
  const candidateResponse = await candidates;
  assert.equal(candidateResponse.status(), 200, await candidateResponse.text());
  const candidateRows = await candidateResponse.json();
  assert.equal(candidateRows.total, 1);
  assert.equal(candidateRows.rows[0].id, owned.departmentSecond.id);
  await input.locator("..").getByRole("button").filter({ hasText: owned.departmentSecond.code }).click();
  await waitInput(fieldId, owned.departmentSecond.code);
  const saved = observeResponse(page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.request().method() === "PATCH"));
  await page.getByTestId("master-record-save").click();
  const saveResponse = await saved;
  assert.equal(saveResponse.status(), 200, await saveResponse.text());
  assert.deepEqual(saveResponse.request().postDataJSON().changes, { defaultWorkshop: owned.departmentSecond.code });
  const savedBody = await saveResponse.json();
  assert.equal(savedBody.defaultWorkshopCode, owned.departmentSecond.code);
  assert.equal(savedBody.defaultWorkshop, departmentName);
  await page.getByTestId("master-record-dirty-hint").waitFor({ state: "hidden" });
  await waitInput(fieldId, owned.departmentSecond.code);
  assert.deepEqual(storedDepartment(), { id: owned.departmentSecond.id, name: departmentName });
  await page.getByTestId("master-record-cancel").click();
  await openProduct();
  await waitInput(fieldId, owned.departmentSecond.code);
  await screenshot("same-name-department-reopened-code");
  await page.getByTestId("master-record-edit").click();
  // Change an independent field so canonicalizing back to the original code still
  // sends a real PATCH. Do not blur or wait between typing the code and saving.
  await page.getByTestId("master-record-purchasePrice").fill("12.34");
  const directCanonicalRead = observeResponse(page.waitForResponse(response => {
    const url = new URL(response.url());
    const applied = JSON.parse(url.searchParams.get("columnFilters") || "{}");
    return url.pathname === "/api/lists/production-department-list" && Number(url.searchParams.get("pageSize")) === 100
      && applied.code?.operator === "等于" && applied.code?.value === owned.departmentSecond.code;
  }));
  const directSaved = observeResponse(page.waitForResponse(response => new URL(response.url()).pathname === endpoint && response.request().method() === "PATCH"));
  await input.fill(owned.departmentSecond.code.toLowerCase());
  await page.getByTestId("master-record-save").click();
  const directCanonicalResponse = await directCanonicalRead;
  assert.equal(directCanonicalResponse.status(), 200, await directCanonicalResponse.text());
  const directCanonicalRows = await directCanonicalResponse.json();
  assert.equal(directCanonicalRows.total, 1); assert.equal(directCanonicalRows.rows[0].id, owned.departmentSecond.id);
  const directSaveResponse = await directSaved;
  assert.equal(directSaveResponse.status(), 200, await directSaveResponse.text());
  assert.deepEqual(directSaveResponse.request().postDataJSON().changes, { purchasePrice: "12.340000" });
  await page.getByTestId("master-record-dirty-hint").waitFor({ state: "hidden" });
  await waitInput(fieldId, owned.departmentSecond.code);
  assert.deepEqual(storedDepartment(), { id: owned.departmentSecond.id, name: departmentName });
  assert.equal(sql(`SELECT purchase_price::text FROM public.md_product WHERE id='${product.id}' AND code='${product.code}'`), "12.340000");
  await input.locator("..").getByText("没有匹配资料", { exact: true }).waitFor({ state: "hidden" });
  await screenshot("same-name-department-lowercase-direct-save");
  const canonicalRead = observeResponse(page.waitForResponse(response => {
    const url = new URL(response.url());
    const applied = JSON.parse(url.searchParams.get("columnFilters") || "{}");
    return url.pathname === "/api/lists/production-department-list" && Number(url.searchParams.get("pageSize")) === 100
      && applied.code?.operator === "等于" && applied.code?.value === owned.departmentSecond.code;
  }));
  await input.fill(owned.departmentSecond.code.toLowerCase());
  await input.press("Tab");
  const canonicalResponse = await canonicalRead;
  assert.equal(canonicalResponse.status(), 200, await canonicalResponse.text());
  const canonicalRows = await canonicalResponse.json();
  assert.equal(canonicalRows.total, 1); assert.equal(canonicalRows.rows[0].id, owned.departmentSecond.id);
  await waitInput(fieldId, owned.departmentSecond.code);
  assert.deepEqual(storedDepartment(), { id: owned.departmentSecond.id, name: departmentName }, "lowercase blur revalidates canonical identity without saving");
  await screenshot("same-name-department-lowercase-revalidated");
  await input.fill(departmentName);
  const ambiguous = observeResponse(page.waitForResponse(response => {
    const url = new URL(response.url());
    const applied = JSON.parse(url.searchParams.get("columnFilters") || "{}");
    return url.pathname === "/api/lists/production-department-list" && Number(url.searchParams.get("pageSize")) === 2
      && applied.name?.operator === "等于" && applied.name?.value === departmentName;
  }));
  await page.getByTestId("master-record-save").click();
  const ambiguousResponse = await ambiguous;
  assert.equal(ambiguousResponse.status(), 200, await ambiguousResponse.text());
  assert.equal((await ambiguousResponse.json()).total, 2);
  await page.getByTestId("master-record-error").filter({ hasText: "存在同名资料，请使用唯一编码" }).waitFor();
  assert.deepEqual(storedDepartment(), { id: owned.departmentSecond.id, name: departmentName }, "ambiguous name must not replace the selected department");
  result.browser.push({ caseId: "ui-same-name-department-code", productCode: product.code, sameName: departmentName,
    initialCode: owned.departmentFirst.code, selectedCode: owned.departmentSecond.code, patchStatus: 200,
    patchFields: ["defaultWorkshop"], reopenedCode: owned.departmentSecond.code,
    lowercaseInput: owned.departmentSecond.code.toLowerCase(), canonicalRevalidatedCode: owned.departmentSecond.code,
    directSave: { priorBlur: false, canonicalTotal: directCanonicalRows.total, patchStatus: directSaveResponse.status(), changes: { purchasePrice: "12.340000" } },
    canonicalRevalidationStatus: canonicalResponse.status(), canonicalRevalidationTotal: canonicalRows.total,
    ambiguousNameTotal: 2, persistedId: owned.departmentSecond.id });
}
async function verifyDocumentGuards() {
  for (const [key, endpoint, capability, column, invalid, partyField, party] of [
    ["sales", "/api/sales-orders", "可销售", "is_sale", products[2], "customerCode", owned.customer],
    ["purchase", "/api/purchase-orders", "可采购", "is_purchase", products[1], "supplierCode", owned.supplier]
  ]) {
    const before = databaseDocument(key);
    const payload = product => ({ billNo: owned[key].code, [partyField]: party.code, billDate: before.header.bill_date,
      department: "A210", ownerName: run, currency: "CNY", remark: run,
      lines: [{ productId: product.id, productCode: product.code, warehouseCode: owned.warehouse.code, qty: 1, unitPrice: 10, taxRate: 0 }] });
    const rejection = await api(`${endpoint}/draft`, { method: "POST", body: payload(invalid), expectedStatus: 400 });
    assert(JSON.stringify(rejection).includes(capability), "save rejection identifies the missing capability");
    assert.deepEqual(databaseDocument(key), before, "rejected draft save is atomic");
    await api(`${endpoint}/draft`, { method: "POST", body: payload(late), expectedStatus: 201 });
    const saved = databaseDocument(key); assert.equal(saved.header.status, "DRAFT"); assert.equal(saved.lines[0].product_id, late.id);
    assert.equal(sql(`WITH changed AS (UPDATE public.md_product SET ${column}=FALSE WHERE id='${late.id}' AND code='${late.code}' AND ${column}=TRUE RETURNING id) SELECT count(*) FROM changed`), "1");
    try {
      const auditRejection = await api(`${endpoint}/${owned[key].code}/audit`, { method: "POST", expectedStatus: 400 });
      assert(JSON.stringify(auditRejection).includes(capability), "audit rechecks the current capability");
      assert.deepEqual(databaseDocument(key), saved, "rejected audit preserves draft and lines");
      result.documents.push({ caseId: `${key}-save-and-audit-capability`, saveRejected: 400, validSave: 201,
        auditAfterCapabilityChange: 400, capability, unchangedDraft: true });
    } finally {
      assert.equal(sql(`WITH changed AS (UPDATE public.md_product SET ${column}=TRUE WHERE id='${late.id}' AND code='${late.code}' AND ${column}=FALSE RETURNING id) SELECT count(*) FROM changed`), "1");
    }
  }
}

try {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 });
  await persistOwnership();
  admin = createIsolatedAdminSessionFixture(apiBase, { label: "a210_candidates", allowForcedRedisRelease: true });
  admin.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const cookie = await admin.login("BLD-TEST"); secrets.add(cookie);
  client = await request.newContext({ baseURL: apiBase, extraHTTPHeaders: { Cookie: cookie } });
  seed();
  if (process.argv.includes("--test-fault-after-seed")) throw new Error("A210 injected failure after fixture seed");
  await verifyApiMatrix();
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await admin.logout(cookie); await client.dispose(); client = null;
  await admin.installInBrowser(context, "BLD-TEST");
  client = await request.newContext({ baseURL: apiBase, storageState: await context.storageState() });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on("pageerror", error => result.browserErrors.push(sanitized(error)));
  page.on("dialog", dialog => dialog.accept());
  for (const item of formCases) { result.currentCase = `ui-${item[1]}`; await verifyDocumentForm(item); }
  for (const item of [
    { entryId: "bom-list", testId: "bom-product-code", openButton: "bom-product-selector", selection: "produce", caseId: "ui-bom-parent", menuSelector: ".bom-parent-selector .master-selector__menu", inlinePageSize: 24 },
    { entryId: "bom-list", testId: "bom-line-material-1", openButton: "bom-line-material-1-open-selector", selection: "inventory", caseId: "ui-bom-child", menuSelector: '[data-testid="bom-entry-row-1"] .master-selector__menu', inlinePageSize: 24 },
    { entryId: "production-plan-list", testId: "production-plan-product-code-1", openButton: "production-plan-select-product-1", selection: "produce", caseId: "ui-production-plan", menuSelector: '[data-testid="production-plan-product-suggestions-1"]' }
  ]) { result.currentCase = item.caseId; await verifyProductionSelector(item); }
  result.currentCase = "ui-strict-name-dictionary"; await verifyStrictDictionary();
  result.currentCase = "ui-same-name-department-code"; await verifySameNameDepartment();
  result.currentCase = "http-document-guards"; await verifyDocumentGuards();
  assert.deepEqual(result.browserErrors, [], "browser runtime errors");
  result.ok = true;
} catch (error) {
  result.failure = sanitized(error); process.exitCode = 1;
  if (page) await screenshot("failure").catch(() => {});
} finally {
  const failures = []; let drained = false;
  for (const action of [
    async () => { if (browser) await browser.close(); result.cleanup.browserClosed = true; },
    async () => { await Promise.allSettled([...pendingResponses]); result.cleanup.pendingResponsesSettled = true; },
    async () => { if (client) await client.dispose(); result.cleanup.clientClosed = true; },
    async () => {
      if (admin) {
        const fence = await admin.closeAndDrainRequestFence();
        assert.equal(fence.activeCount, 0);
        assert(fence.state === "CLOSED" || (!seedAttempted && fence.state === "UNMANAGED"), "seeded fixtures require an actually CLOSED request fence");
        result.cleanup.fence = { state: fence.state, activeCount: fence.activeCount };
      }
      drained = true; result.cleanup.requestsDrained = true;
    },
    () => {
      assert(!seedAttempted || (drained && result.cleanup.browserClosed && result.cleanup.clientClosed && result.cleanup.pendingResponsesSettled),
        "business cleanup requires closed clients and settled, drained requests; ownership manifest retained");
      cleanBusiness();
    },
    async () => { if (admin) { const closure = await admin.cleanup({ allowForcedRedisRelease: true }); assert(closure.closed); result.cleanup.identityClosed = closure.closed; } }
  ]) {
    try { await action(); } catch (error) { failures.push(sanitized(error)); }
  }
  result.cleanup.complete = failures.length === 0;
  if (failures.length) { result.ok = false; result.cleanup.failures = failures; process.exitCode = 1; }
  result.completedAt = new Date().toISOString();
  await mkdir(path.dirname(resultPath), { recursive: true });
  const evidence = `${JSON.stringify(result, null, 2)}\n`;
  await writeFile(runResultPath, evidence, { flag: "wx", mode: 0o600 });
  await writeFile(resultPath, evidence);
  console.log(JSON.stringify(result));
}

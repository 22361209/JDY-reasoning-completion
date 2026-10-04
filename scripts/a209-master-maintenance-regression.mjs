#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, request } from "playwright";
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from "./helpers/regression-auth.mjs";

const root = path.resolve(import.meta.dirname, "..");
const apiBase = process.env.JDY_API_BASE || "http://127.0.0.1:8080";
const frontend = process.env.JDY_FRONTEND_URL || "http://127.0.0.1:5173/";
const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const database = process.env.JDY_POSTGRES_DATABASE || "jdy_erp";
const databaseUser = process.env.JDY_DATABASE_USER || "jdy";
const run = `A209-${randomBytes(8).toString("hex")}`;
const codes = Object.fromEntries(["material", "parent", "name", "warehouse", "newWarehouse", "supplier", "purchase", "bom", "plan", "task", "category", "categoryRef"].map(key => [key, `${run}-${key}`]));
const ids = Object.fromEntries(Object.keys(codes).map(key => [key, randomUUID()]));
const materialName = `A209维护材料${run}`;
const parentName = `A209历史母件${run}`;
const categoryName = `A209类别${run}`;
const artifactDir = path.join(root, "verification/a209", run);
const resultPath = path.join(root, "verification/a209-master-maintenance-regression.json");
const result = { ok: false, run, startedAt: new Date().toISOString(), assertions: [], screenshots: [], cleanup: false };
const secrets = new Set();
let admin, limited, browser, client, lowClient, page, seedAttempted = false;

function check(value, message) { assert(value, message); result.assertions.push(message); }
async function waitBatchSuccess(panel, action) {
  const receipt = panel.locator('[data-testid="master-batch-result"][aria-busy="false"]');
  await receipt.getByRole("heading", { name: `本次${action}结果`, exact: true }).waitFor();
  const item = receipt.locator(`[data-testid="master-batch-item-${ids.material}"][data-state="success"]`);
  await item.waitFor();
  assert.equal(await item.getAttribute("data-code"), codes.material);
  assert.equal((await item.getByTestId("master-batch-attempts").innerText()).trim(), "1");
  assert.equal(await receipt.getByTestId("master-batch-summary").innerText(), "共 1 项 · 成功 1 · 确定失败 0 · 未确认 0 · 执行中 0 · 待执行 0");
}
function sanitized(error) {
  for (const fixture of [admin, limited]) {
    for (const value of fixture?.sensitiveArtifactValues() ?? []) secrets.add(value);
  }
  let message = String(error?.message || error);
  for (const value of secrets) message = message.replaceAll(value, "[redacted]");
  return message.slice(0, 1800);
}
function sql(statement) {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", databaseUser, "-d", database, "-c", statement],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function seed() {
  // All identities precede the atomic write, including recovery after a lost response.
  seedAttempted = true;
  sql(`BEGIN;
    DO $prerequisite$ BEGIN
      IF NOT EXISTS(SELECT 1 FROM public.sys_account_set WHERE code='BLD-TEST' AND schema_name='public')
        OR NOT EXISTS(SELECT 1 FROM public.md_unit WHERE code='PCS' AND enabled AND audit_status='AUDITED')
        OR NOT EXISTS(SELECT 1 FROM public.md_product_category WHERE code='YCL' AND enabled AND audit_status='AUDITED')
      THEN RAISE EXCEPTION 'A209 isolated BLD-TEST prerequisites unavailable'; END IF;
    END $prerequisite$;
    INSERT INTO public.md_product_name(id,code,name,audit_status) VALUES('${ids.name}','${codes.name}','${materialName}','AUDITED'),('${ids.parent}','${codes.parent}','${parentName}','AUDITED');
    INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES
      ('${ids.warehouse}','${codes.warehouse}','A209历史仓库','AUDITED'),
      ('${ids.newWarehouse}','${codes.newWarehouse}','A209维护后默认仓库','AUDITED');
    INSERT INTO public.md_supplier(id,code,name,audit_status) VALUES('${ids.supplier}','${codes.supplier}','A209历史供应商','AUDITED');
    INSERT INTO public.md_product(id,code,name,spec,unit,unit_id,category,product_category_id,default_warehouse_id,default_warehouse_code,default_supplier_id,default_supplier_code,purchase_price,is_purchase,is_inventory,is_produce,audit_status)
      SELECT '${ids.material}','${codes.material}','${materialName}','A209历史规格',u.code,u.id,c.name,c.id,'${ids.warehouse}','${codes.warehouse}','${ids.supplier}','${codes.supplier}',17.12,TRUE,TRUE,FALSE,'AUDITED'
      FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.md_product(id,code,name,unit,unit_id,category,product_category_id,is_inventory,is_produce,audit_status)
      SELECT '${ids.parent}','${codes.parent}','${parentName}',u.code,u.id,c.name,c.id,TRUE,TRUE,'AUDITED'
      FROM public.md_unit u CROSS JOIN public.md_product_category c WHERE u.code='PCS' AND c.code='YCL';
    INSERT INTO public.purchase_order(id,bill_no,supplier_id,bill_date,status,total_amount,owner_name,currency)
      VALUES('${ids.purchase}','${codes.purchase}','${ids.supplier}',CURRENT_DATE,'AUDITED',34.24,'${run}','CNY');
    INSERT INTO public.purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot,line_remark)
      VALUES('${ids.purchase}',1,'${ids.material}','${ids.warehouse}',2,17.12,34.24,'${codes.material}','${materialName}','A209历史规格','PCS','${run}历史采购');
    INSERT INTO public.prod_bom(id,code,product_id,qty,audit_status,enabled,is_current,bom_category)
      VALUES('${ids.bom}','${codes.bom}','${ids.parent}',1,'AUDITED',TRUE,TRUE,'自制BOM');
    INSERT INTO public.prod_bom_line(bom_id,line_no,material_id,qty,product_qty,material_qty,unit_qty,issue_warehouse_id,issue_warehouse_code)
      VALUES('${ids.bom}',1,'${ids.material}',2,1,2,2,'${ids.warehouse}','${codes.warehouse}');
    INSERT INTO public.production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
      VALUES('${ids.plan}','${codes.plan}','${ids.bom}','${ids.parent}','${ids.warehouse}',3,'AUDITED');
    INSERT INTO public.production_task(id,bill_no,bom_id,product_id,warehouse_id,qty,status,plan_id)
      VALUES('${ids.task}','${codes.task}','${ids.bom}','${ids.parent}','${ids.warehouse}',3,'AUDITED','${ids.plan}');
    INSERT INTO public.production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,issue_warehouse_id,product_code_snapshot,product_name_snapshot,product_spec_snapshot,product_unit_snapshot,bom_code_snapshot,bom_version_no,issue_warehouse_code_snapshot)
      VALUES('${ids.task}',1,'${ids.material}',2,6,0,'${ids.warehouse}','${codes.material}','${materialName}','A209历史规格','PCS','${codes.bom}',1,'${codes.warehouse}');
    COMMIT;`);
}

function historicalDatabaseState() {
  return JSON.parse(sql(`SELECT jsonb_build_object(
    'purchase',(SELECT to_jsonb(p) FROM public.purchase_order p WHERE id='${ids.purchase}'),
    'purchaseLines',(SELECT jsonb_agg(l ORDER BY line_no) FROM public.purchase_order_line l WHERE order_id='${ids.purchase}'),
    'bom',(SELECT to_jsonb(b) FROM public.prod_bom b WHERE id='${ids.bom}'),
    'bomLines',(SELECT jsonb_agg(l ORDER BY line_no) FROM public.prod_bom_line l WHERE bom_id='${ids.bom}'),
    'plan',(SELECT to_jsonb(p) FROM public.production_plan p WHERE id='${ids.plan}'),
    'task',(SELECT to_jsonb(t) FROM public.production_task t WHERE id='${ids.task}'),
    'frozenMaterials',(SELECT jsonb_agg(s ORDER BY line_no) FROM public.production_task_material_snapshot s WHERE task_id='${ids.task}'))`));
}

function cleanBusiness() {
  if (!seedAttempted) return;
  // Unknown dependencies fail through FK constraints. No seed or other run is deleted.
  sql(`BEGIN;
    DO $owned$ BEGIN
      IF EXISTS(SELECT 1 FROM public.md_product WHERE id IN('${ids.material}','${ids.parent}') AND code NOT IN('${codes.material}','${codes.parent}'))
        OR EXISTS(SELECT 1 FROM public.md_product WHERE code='${codes.categoryRef}' AND name<>'${materialName}')
        OR EXISTS(SELECT 1 FROM public.md_product_category WHERE code='${codes.category}' AND name<>'${categoryName}')
        OR EXISTS(SELECT 1 FROM public.purchase_order WHERE id='${ids.purchase}' AND bill_no<>'${codes.purchase}')
        OR EXISTS(SELECT 1 FROM public.prod_bom WHERE id='${ids.bom}' AND code<>'${codes.bom}')
        OR EXISTS(SELECT 1 FROM public.production_plan WHERE id='${ids.plan}' AND bill_no<>'${codes.plan}')
        OR EXISTS(SELECT 1 FROM public.production_task WHERE id='${ids.task}' AND bill_no<>'${codes.task}')
        OR EXISTS(SELECT 1 FROM public.md_warehouse WHERE id IN('${ids.warehouse}','${ids.newWarehouse}') AND code NOT IN('${codes.warehouse}','${codes.newWarehouse}'))
        OR EXISTS(SELECT 1 FROM public.md_supplier WHERE id='${ids.supplier}' AND code<>'${codes.supplier}')
        OR EXISTS(SELECT 1 FROM public.md_product_name WHERE id='${ids.name}' AND code<>'${codes.name}')
        OR EXISTS(SELECT 1 FROM public.md_product_name WHERE id='${ids.parent}' AND code<>'${codes.parent}')
      THEN RAISE EXCEPTION 'A209 fixture ownership drift'; END IF;
    END $owned$;
    DELETE FROM public.production_task_material_snapshot WHERE task_id='${ids.task}';
    DELETE FROM public.production_task WHERE id='${ids.task}' AND bill_no='${codes.task}';
    DELETE FROM public.production_plan WHERE id='${ids.plan}' AND bill_no='${codes.plan}';
    DELETE FROM public.prod_bom_line WHERE bom_id='${ids.bom}';
    DELETE FROM public.prod_bom WHERE id='${ids.bom}' AND code='${codes.bom}';
    DELETE FROM public.purchase_order_line WHERE order_id='${ids.purchase}';
    DELETE FROM public.purchase_order WHERE id='${ids.purchase}' AND bill_no='${codes.purchase}';
    DELETE FROM public.md_product WHERE id IN('${ids.material}','${ids.parent}') OR (code='${codes.categoryRef}' AND name='${materialName}');
    DELETE FROM public.md_product_category WHERE code='${codes.category}' AND name='${categoryName}';
    DELETE FROM public.md_product_name WHERE (id='${ids.name}' AND code='${codes.name}') OR (id='${ids.parent}' AND code='${codes.parent}');
    DELETE FROM public.md_warehouse WHERE id IN('${ids.warehouse}','${ids.newWarehouse}');
    DELETE FROM public.md_supplier WHERE id='${ids.supplier}' AND code='${codes.supplier}';
    COMMIT;`);
  check(sql(`SELECT
    (SELECT count(*) FROM public.md_product WHERE id IN('${ids.material}','${ids.parent}') OR code='${codes.categoryRef}')+
    (SELECT count(*) FROM public.md_product_category WHERE code='${codes.category}')+
    (SELECT count(*) FROM public.md_product_name WHERE id IN('${ids.name}','${ids.parent}'))+
    (SELECT count(*) FROM public.md_warehouse WHERE id IN('${ids.warehouse}','${ids.newWarehouse}'))+
    (SELECT count(*) FROM public.md_supplier WHERE id='${ids.supplier}')+
    (SELECT count(*) FROM public.purchase_order WHERE id='${ids.purchase}')+
    (SELECT count(*) FROM public.purchase_order_line WHERE order_id='${ids.purchase}')+
    (SELECT count(*) FROM public.prod_bom WHERE id='${ids.bom}')+
    (SELECT count(*) FROM public.prod_bom_line WHERE bom_id='${ids.bom}')+
    (SELECT count(*) FROM public.production_plan WHERE id='${ids.plan}')+
    (SELECT count(*) FROM public.production_task WHERE id='${ids.task}')+
    (SELECT count(*) FROM public.production_task_material_snapshot WHERE task_id='${ids.task}')`) === "0", "本轮全部业务夹具及关联分录零残留");
}

async function api(pathname, options = {}, target = client) {
  const response = await target.fetch(pathname, { method: options.method ?? "GET", data: options.body, timeout: 15000 });
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { text }; }
  if (options.expected !== undefined) assert.equal(response.status(), options.expected, `${options.method || "GET"} ${pathname}: ${text}`);
  else assert(response.ok(), `${options.method || "GET"} ${pathname}: HTTP ${response.status()} ${text}`);
  return { status: response.status(), body };
}
async function row(listKey, code) {
  const { body } = await api(`/api/lists/${listKey}?${new URLSearchParams({ keyword: code, page: "1", pageSize: "200" })}`);
  const found = body.rows.filter(item => item.code === code);
  assert.equal(found.length, 1, `exact ${listKey} lookup`);
  assert(Number.isInteger(found[0].version) && found[0].version >= 0, `${listKey} version`);
  return found[0];
}
const materialRow = () => row("product-master-list", codes.material);
const materialPath = `/api/master-data/product/${codes.material}`;
const categoryPath = `/api/master-data/productCategory/${codes.category}`;
async function openList(listKey, code) {
  await page.getByTestId("module-基础资料").hover();
  await page.getByTestId(`entry-${listKey}`).click();
  const panel = page.getByTestId(`list-page-${listKey}`);
  await panel.waitFor({ state: "visible" });
  await panel.getByTestId("list-keyword").fill(code);
  await panel.getByTestId("list-keyword").press("Enter");
  await panel.getByTestId(`open-master-${code}`).waitFor({ state: "visible" });
  return panel;
}
async function openRecord(listKey, code) {
  const panel = await openList(listKey, code);
  await panel.getByTestId(`open-master-${code}`).click();
  await page.getByTestId("master-record-page").waitFor({ state: "visible" });
}
async function screenshot(name) {
  const destination = path.join(artifactDir, `${name}.png`);
  await page.screenshot({ path: destination, fullPage: true });
  await writeFile(path.join(artifactDir, `${name}-dom.txt`), await page.getByTestId("content-area").ariaSnapshot());
  result.screenshots.push(path.relative(root, destination));
}
async function clickMutation(testId, pathname, method = "PATCH", expected = 200) {
  const pending = page.waitForResponse(response => new URL(response.url()).pathname === pathname && response.request().method() === method);
  await page.getByTestId(testId).click();
  const response = await pending;
  assert.equal(response.status(), expected, await response.text());
  return response.json();
}

try {
  await mkdir(artifactDir, { recursive: true });
  admin = createIsolatedAdminSessionFixture(apiBase, { label: "a209_maint", allowForcedRedisRelease: true });
  admin.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const cookie = await admin.login(); secrets.add(cookie);
  client = await request.newContext({ baseURL: apiBase, extraHTTPHeaders: { Cookie: cookie } });
  limited = createIsolatedRoleSessionFixture(apiBase, { roleCode: "WAREHOUSE", expectedRole: "仓库员", label: "a209_denied", allowForcedRedisRelease: true });
  limited.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const limitedCookie = await limited.login(); secrets.add(limitedCookie);
  lowClient = await request.newContext({ baseURL: apiBase, extraHTTPHeaders: { Cookie: limitedCookie } });
  seed();
  if (process.argv.includes("--test-fault-after-seed")) throw new Error("A209 injected failure after fixture seed");
  const historical = historicalDatabaseState();
  const purchaseBefore = (await api(`/api/purchase-orders/${codes.purchase}`)).body;
  const bomBefore = (await api(`/api/production/boms/${codes.bom}`)).body;
  check(purchaseBefore.document.status === "AUDITED" && purchaseBefore.lines.length === 1 && bomBefore.lines.length === 1,
    "真实详情读取已审核采购历史与已审核BOM引用");
  const before = await materialRow();
  const maintained = (await api(materialPath, { method: "PATCH", body: { version: before.version, changes: { purchasePrice: 23.45, defaultWarehouseCode: codes.newWarehouse } } })).body;
  const after = await materialRow();
  check(maintained.version === before.version + 1 && after.version === maintained.version && after.auditStatus === "已审核" && after.status === before.status
    && Number(after.purchasePrice) === 23.45 && after.defaultWarehouseCode === codes.newWarehouse, "有采购/BOM引用的已审核物料可维护参考价和默认仓，版本递增且审核及启用状态保持");
  for (const [label, changes, version, expected, target] of [
    ["身份字段保护", { spec: "拒绝规格" }, after.version, 409, client],
    ["混合字段原子拒绝", { purchasePrice: 99, spec: "拒绝规格" }, after.version, 409, client],
    ["旧版本冲突", { purchasePrice: 99 }, before.version, 409, client],
    ["非法默认仓原子回滚", { purchasePrice: 99, defaultWarehouseCode: `${run}-missing` }, after.version, 400, client],
    ["仓库角色维护拒绝", { purchasePrice: 99 }, after.version, 403, lowClient]
  ]) {
    await api(materialPath, { method: "PATCH", body: { version, changes }, expected }, target);
    assert.deepEqual(await materialRow(), after, label);
    check(true, label);
  }
  await api(`${materialPath}/status`, { method: "PATCH", body: { status: "禁用" }, expected: 403 }, lowClient);
  assert.deepEqual(await materialRow(), after);
  check(true, "直接启停接口仍拒绝无维护权限角色");

  const createdCategory = (await api("/api/master-data/productCategory", { method: "POST", body: { code: codes.category, name: categoryName, sortNo: "7", remark: "A209类别原备注" }, expected: 201 })).body;
  check(createdCategory.version === 0, "类别创建响应包含初始version0");
  const categoryReadA = await row("product-category-list", codes.category);
  await api(categoryPath, { method: "PUT", body: { name: "拒绝旧PUT" }, expected: 405 });
  await api(`${categoryPath}/audit`, { method: "POST" });
  await api("/api/master-data/product", { method: "POST", body: { code: codes.categoryRef, name: materialName, category: categoryName, unit: "PCS", spec: "A209类别并发引用" }, expected: 201 });
  const categoryReadB = await row("product-category-list", codes.category);
  await api(categoryPath, { method: "PATCH", body: { version: categoryReadA.version, changes: { remark: "A209陈旧保存" } }, expected: 409 });
  assert.deepEqual(await row("product-category-list", codes.category), categoryReadB);
  check(categoryReadB.auditStatus === "已审核" && categoryReadB.version === categoryReadA.version + 1
    && (await row("product-master-list", codes.categoryRef)).category === categoryName, "类别A读草稿后B审核并引用，A旧版本保存409且审核状态与引用不回退");
  await api(categoryPath, { method: "PATCH", body: { version: categoryReadB.version, changes: { remark: "当前版本也不能改已审核类别" } }, expected: 409 });
  check(true, "已审核类别当前版本仍受审核保护");

  const logs = (await api(`/api/lists/operation-log-list?${new URLSearchParams({ scope: "current", keyword: codes.material, page: "1", pageSize: "100" })}`)).body.rows;
  const log = logs.find(entry => entry.action === "PATCH_MASTER_DATA" && entry.targetNo === codes.material && entry.actorUsername === admin.username);
  assert(log, "maintenance operation log must exist");
  const logDetail = (await api(`/api/lists/operation-log-list/rows/${log.id}?scope=current`)).body;
  check(logDetail.beforeState.auditStatus === "AUDITED" && logDetail.afterState.auditStatus === "AUDITED"
    && logDetail.beforeState.enabled === true && logDetail.afterState.enabled === true
    && logDetail.reason.includes(`version=${before.version}->${after.version}`), "维护日志记录真实AUDITED/启用状态及前后版本");

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await admin.logout(cookie);
  await admin.installInBrowser(context);
  await client.dispose();
  client = await request.newContext({ baseURL: apiBase, storageState: await context.storageState() });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  await page.goto(frontend, { waitUntil: "networkidle" });
  await openRecord("product-master-list", codes.material);
  const stalePageVersion = (await materialRow()).version;
  const stalePagePrice = Number(await page.getByTestId("master-record-purchasePrice").inputValue());
  await api(materialPath, { method: "PATCH", body: { version: stalePageVersion, changes: { purchasePrice: 27.5 } } });
  check(stalePagePrice === 23.45 && Number(await page.getByTestId("master-record-purchasePrice").inputValue()) === stalePagePrice,
    "并发场景页面A保留旧参考价，API B先保存新参考价");
  await clickMutation("master-record-toggle-status", `${materialPath}/status`);
  await page.getByTestId("master-record-error").waitFor({ state: "visible" });
  const afterStaleToggle = await materialRow();
  check(afterStaleToggle.version === stalePageVersion + 2 && Number(afterStaleToggle.purchasePrice) === 27.5
    && afterStaleToggle.status === "禁用" && afterStaleToggle.auditStatus === "已审核", "旧页面启停只改变状态，不覆盖另一操作已保存的新参考价");
  check(!(await page.getByTestId("master-record-purchasePrice").isEditable())
    && await page.getByTestId("master-record-save").isDisabled()
    && (await page.getByTestId("master-record-error").innerText()).includes("刷新"), "启停返回跳跃版本时旧页面失效只读，提示关闭刷新并阻止旧字段再保存");
  check(await page.getByTestId("master-record-edit").isDisabled()
    && await page.getByTestId("master-record-reverse-audit").isDisabled()
    && await page.getByTestId("master-record-toggle-status").isDisabled()
    && await page.getByTestId("master-record-save").isDisabled(), "版本失效的旧页面不能通过维护、反审核或启停恢复旧字段编辑");
  await screenshot("stale-page-status-conflict");
  await page.getByTestId("master-record-cancel").click();
  await page.reload({ waitUntil: "networkidle" });
  await openRecord("product-master-list", codes.material);
  check(Number(await page.getByTestId("master-record-purchasePrice").inputValue()) === 27.5, "关闭旧页签并刷新重开看到并发保存的新参考价");
  await clickMutation("master-record-toggle-status", `${materialPath}/status`);
  await page.getByTestId("master-record-toggle-status").filter({ hasText: "禁用" }).waitFor();
  check(await page.getByTestId("master-record-toggle-status").isEnabled(), "已审核物料详情查看模式可直接启停");
  let version = (await materialRow()).version;
  await clickMutation("master-record-toggle-status", `${materialPath}/status`);
  await page.getByTestId("master-record-toggle-status").filter({ hasText: "启用" }).waitFor();
  let current = await materialRow();
  check(current.status === "禁用" && current.auditStatus === "已审核" && current.version === ++version, "详情禁用保持审核并递增版本");
  await clickMutation("master-record-toggle-status", `${materialPath}/status`);
  await page.getByTestId("master-record-toggle-status").filter({ hasText: "禁用" }).waitFor();
  current = await materialRow();
  check(current.status === "启用" && current.auditStatus === "已审核" && current.version === ++version, "详情启用保持审核并递增版本");
  await page.getByTestId("master-record-edit").click();
  check(await page.getByTestId("master-record-maintenance-hint").isVisible(), "已审核物料展示分级维护提示");
  for (const field of ["code", "name", "spec", "category", "unit", "isPurchase"]) {
    check(!(await page.getByTestId(`master-record-${field}`).isEditable()), `维护模式身份字段${field}只读`);
  }
  check(await page.getByTestId("master-record-purchasePrice").isEditable() && await page.getByTestId("master-record-defaultWarehouseCode").isEditable(), "参考采购价及默认仓库可编辑");
  await page.getByTestId("master-record-purchasePrice").fill("31.25");
  check(await page.getByTestId("master-record-toggle-status").isDisabled(), "存在未保存修改时详情启停被阻止");
  const browserSaved = await clickMutation("master-record-save", materialPath);
  check(browserSaved.version === ++version && browserSaved.auditStatus === "已审核", "浏览器真实PATCH保存保持已审核且递增版本");
  await page.getByTestId("master-record-dirty-hint").waitFor({ state: "hidden" });
  await screenshot("audited-product-maintenance");
  await page.getByTestId("master-record-cancel").click();
  await page.reload({ waitUntil: "networkidle" });
  await openRecord("product-master-list", codes.material);
  check(Number(await page.getByTestId("master-record-purchasePrice").inputValue()) === 31.25
    && await page.getByTestId("master-record-defaultWarehouseCode").inputValue() === codes.newWarehouse, "整页刷新重开仍保留维护后的参考价和默认仓");
  await page.getByTestId("master-record-cancel").click();
  const panel = await openList("product-master-list", codes.material);
  await panel.getByTestId(`list-select-toggle-${ids.material}`).click();
  await clickMutation("master-disable", `${materialPath}/status`);
  await waitBatchSuccess(panel, "禁用");
  current = await materialRow();
  check(current.status === "禁用" && current.auditStatus === "已审核" && current.version === ++version, "列表禁用与详情动作一致");
  await panel.getByTestId("master-batch-dismiss").click();
  await panel.getByTestId("master-batch-result").waitFor({ state: "hidden" });
  const selection = panel.getByTestId(`list-select-toggle-${ids.material}`);
  if (await selection.getAttribute("aria-checked") !== "true") await selection.click();
  await clickMutation("master-enable", `${materialPath}/status`);
  await waitBatchSuccess(panel, "启用");
  current = await materialRow();
  check(current.status === "启用" && current.auditStatus === "已审核" && current.version === ++version, "列表启用保持审核且使用最新版本");
  await screenshot("audited-product-list");

  assert.deepEqual((await api(`/api/purchase-orders/${codes.purchase}`)).body, purchaseBefore);
  assert.deepEqual((await api(`/api/production/boms/${codes.bom}`)).body, bomBefore);
  assert.deepEqual(historicalDatabaseState(), historical);
  check(true, "维护与列表/详情启停后采购历史、BOM、计划、任务及冻结材料快照逐字段不变");
  result.finalProduct = { code: current.code, version: current.version, purchasePrice: current.purchasePrice, defaultWarehouseCode: current.defaultWarehouseCode, auditStatus: current.auditStatus, status: current.status };
  result.ok = true;
} catch (error) {
  result.failure = sanitized(error); process.exitCode = 1;
  if (page) await screenshot("failure").catch(() => {});
} finally {
  const failures = [];
  let requestsDrained = false;
  for (const action of [
    async () => { if (browser) await browser.close(); },
    async () => { if (client) await client.dispose(); if (lowClient) await lowClient.dispose(); },
    async () => {
      const drains = await Promise.allSettled([admin, limited].filter(Boolean).map(fixture => fixture.closeAndDrainRequestFence()));
      const failed = drains.filter(item => item.status === "rejected");
      if (failed.length) throw new Error(failed.map(item => sanitized(item.reason)).join("; "));
      requestsDrained = true;
    },
    () => {
      if (seedAttempted && !requestsDrained) throw new Error("Business cleanup requires drained fixture requests");
      cleanBusiness();
    },
    async () => { if (limited) assert((await limited.cleanup({ allowForcedRedisRelease: true })).closed); },
    async () => { if (admin) assert((await admin.cleanup({ allowForcedRedisRelease: true })).closed); }
  ]) {
    try { await action(); } catch (error) { failures.push(sanitized(error)); }
  }
  result.cleanup = failures.length === 0;
  if (!result.cleanup) { result.ok = false; result.cleanupFailures = failures; process.exitCode = 1; }
  result.completedAt = new Date().toISOString();
  await mkdir(path.dirname(resultPath), { recursive: true });
  await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
}

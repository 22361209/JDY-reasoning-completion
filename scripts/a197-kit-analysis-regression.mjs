#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture } from './helpers/regression-auth.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container = process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database = process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const databaseUser = process.env.JDY_DATABASE_USER || 'jdy';
const token = randomBytes(6).toString('hex');
const code = `A197-${token}`;
const ids = Object.fromEntries(['warehouse', 'material', 'parentA', 'parentB', 'bomA', 'bomB', 'plan'].map(key => [key, randomUUID()]));
const result = { ok: false, generatedAt: new Date().toISOString(), assertions: [], cleanup: false };
const artifactDir = path.join(root, 'verification/a197');
let admin, browser, fixtureAttempted = false;
const secrets = new Set();
function check(value, message) { assert(value, message); result.assertions.push(message); }
function sql(statement) {
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', databaseUser, '-d', database],
    { input: statement, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function ownedStock() {
  return sql(`SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]') FROM public.inv_stock_balance b WHERE product_id='${ids.material}'::uuid`);
}
function seed() {
  fixtureAttempted = true;
  // One atomic fixture transaction, UUID identities allocated before the write so
  // cleanup also covers a committed transaction whose client response is lost.
  sql(`BEGIN;
    INSERT INTO public.md_warehouse(id,code,name,audit_status) VALUES('${ids.warehouse}','${code}-W','A197 齐套发料仓','AUDITED');
    INSERT INTO public.md_product(id,code,name,unit,unit_id,product_category_id,default_warehouse_id,audit_status)
      SELECT v.id::uuid,v.code,v.name,u.name,u.id,c.id,'${ids.warehouse}','AUDITED'
      FROM (VALUES ('${ids.material}','${code}-M','A197 共用材料'),('${ids.parentA}','${code}-A','A197 型号甲'),('${ids.parentB}','${code}-B','A197 型号乙')) v(id,code,name)
      CROSS JOIN (SELECT id,name FROM public.md_unit WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1) u
      CROSS JOIN (SELECT id FROM public.md_product_category WHERE enabled ORDER BY code LIMIT 1) c;
    INSERT INTO public.prod_bom(id,code,product_id,audit_status) VALUES('${ids.bomA}','${code}-BA','${ids.parentA}','AUDITED'),('${ids.bomB}','${code}-BB','${ids.parentB}','AUDITED');
    INSERT INTO public.prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,issue_warehouse_id)
      VALUES('${ids.bomA}',1,'${ids.material}',8,8,'${ids.warehouse}'),('${ids.bomB}',1,'${ids.material}',8,8,'${ids.warehouse}');
    INSERT INTO public.production_plan(id,bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
      VALUES('${ids.plan}','${code}','${ids.bomA}','${ids.parentA}','${ids.warehouse}',2,'AUDITED');
    INSERT INTO public.production_plan_line(plan_id,line_no,bom_id,product_id,product_code_snapshot,product_name_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty)
      VALUES('${ids.plan}',1,'${ids.bomA}','${ids.parentA}','${code}-A','A197 型号甲','${ids.warehouse}','${code}-BA',1,1),
        ('${ids.plan}',2,'${ids.bomB}','${ids.parentB}','${code}-B','A197 型号乙','${ids.warehouse}','${code}-BB',1,1);
    INSERT INTO public.inv_stock_balance(product_id,warehouse_id,account_set_id,qty_on_hand,qty_available)
      SELECT '${ids.material}','${ids.warehouse}',id,10,10 FROM public.sys_account_set WHERE code='BLD-TEST';
    COMMIT;`);
}
function cleanupFixture() {
  if (!fixtureAttempted) return;
  // Fixed UUID + random code guards; unexpected references make FK deletion fail
  // and roll back instead of deleting somebody else's dependent business data.
  sql(`BEGIN;
    DO $ownership$ BEGIN
      IF EXISTS(SELECT 1 FROM public.production_plan WHERE id='${ids.plan}' AND bill_no<>'${code}')
        OR EXISTS(SELECT 1 FROM public.md_warehouse WHERE id='${ids.warehouse}' AND code<>'${code}-W')
        OR EXISTS(SELECT 1 FROM public.md_product WHERE id IN('${ids.material}','${ids.parentA}','${ids.parentB}') AND code NOT IN('${code}-M','${code}-A','${code}-B'))
        OR EXISTS(SELECT 1 FROM public.prod_bom WHERE id IN('${ids.bomA}','${ids.bomB}') AND code NOT IN('${code}-BA','${code}-BB'))
      THEN RAISE EXCEPTION 'A197 fixture ownership drift'; END IF;
    END $ownership$;
    DELETE FROM public.inv_stock_balance WHERE product_id='${ids.material}' AND warehouse_id='${ids.warehouse}';
    DELETE FROM public.production_plan_line WHERE plan_id='${ids.plan}';
    DELETE FROM public.production_plan WHERE id='${ids.plan}' AND bill_no='${code}';
    DELETE FROM public.prod_bom_line WHERE bom_id IN('${ids.bomA}','${ids.bomB}');
    DELETE FROM public.prod_bom WHERE id IN('${ids.bomA}','${ids.bomB}');
    DELETE FROM public.md_product WHERE id IN('${ids.material}','${ids.parentA}','${ids.parentB}');
    DELETE FROM public.md_warehouse WHERE id='${ids.warehouse}';
    COMMIT;`);
  check(sql(`SELECT (SELECT count(*) FROM public.production_plan WHERE id='${ids.plan}')+
    (SELECT count(*) FROM public.prod_bom WHERE id IN('${ids.bomA}','${ids.bomB}'))+
    (SELECT count(*) FROM public.md_product WHERE id IN('${ids.material}','${ids.parentA}','${ids.parentB}'))+
    (SELECT count(*) FROM public.md_warehouse WHERE id='${ids.warehouse}')`) === '0', 'run-owned business fixtures removed');
}
function sanitized(error) {
  let message = String(error?.message || error);
  for (const value of secrets) message = message.replaceAll(value, '[redacted]');
  return message;
}
try {
  await mkdir(artifactDir, { recursive: true });
  admin = createIsolatedAdminSessionFixture(apiBase, { label: 'a197_kit', allowForcedRedisRelease: true });
  admin.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const cookie = await admin.login(); secrets.add(cookie);
  seed();
  if (process.argv.includes('--test-fault-after-seed')) throw new Error('A197 injected client failure after fixture commit');
  const before = ownedStock();
  async function get(endpoint) {
    const response = await fetch(`${apiBase}${endpoint}`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15000) });
    assert(response.ok, `GET ${endpoint} returned ${response.status}`);
    return response.json();
  }
  const detail = await get(`/api/production/plans/${code}/kit-analysis`);
  const list = await get(`/api/lists/kit-analysis-list?keyword=${code}&page=1&pageSize=100`);
  check(detail.rows.length === 1 && list.rows.length === 1, 'two product models share exactly one material/warehouse row in both APIs');
  for (const [label, row] of [['detail', detail.rows[0]], ['list', list.rows[0]]]) {
    check(Number(row.requiredQty) === 16 && Number(row.availableQty) === 10 && Number(row.shortageQty) === 6, `${label}: demand 16, available 10, shortage 6`);
    check(row.status === '缺料' && row.issueWarehouseCode === `${code}-W`, `${label}: shortage and source warehouse are explicit`);
    check(row.productCode.includes(`${code}-A`) && row.productCode.includes(`${code}-B`), `${label}: both source product codes preserved`);
  }
  check(detail.rows[0].id === list.rows[0].id, 'both APIs expose the same stable aggregate row identity');
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await admin.installInBrowser(context);
  const page = await context.newPage();
  await page.goto(frontend, { waitUntil: 'networkidle' });
  await page.getByTestId('module-生产管理').click();
  await page.getByTestId('query-kit-analysis-list').click();
  const panel = page.getByTestId('list-page-kit-analysis-list');
  await panel.waitFor();
  const search = panel.getByPlaceholder('计划单号、BOM、成品、子件');
  await search.fill(code);
  await search.press('Enter');
  const row = panel.locator('tbody tr').filter({ hasText: code });
  await row.first().waitFor();
  check(await row.count() === 1, 'real list renders one merged row');
  const text = await row.innerText();
  check(text.includes('A197 齐套发料仓') && text.includes('缺料'), 'real row displays source warehouse and shortage state');
  const headers = await panel.locator('thead').innerText();
  check(headers.includes('发料仓库') && headers.includes('需求数量') && headers.includes('缺料数量'), 'real table exposes warehouse, demand and shortage columns');
  await writeFile(path.join(artifactDir, 'kit-analysis-dom.txt'), await panel.ariaSnapshot());
  await page.screenshot({ path: path.join(artifactDir, 'kit-analysis.png'), fullPage: true });
  check(ownedStock() === before, 'API and browser reads leave all run-owned stock and reservation columns unchanged');
  result.ok = true;
} catch (error) {
  result.failure = sanitized(error); process.exitCode = 1;
} finally {
  const failures = [];
  for (const action of [async () => { if (browser) await browser.close(); }, cleanupFixture,
    async () => { if (admin) assert((await admin.cleanup({ allowForcedRedisRelease: true })).closed); }]) {
    try { await action(); } catch (error) { failures.push(sanitized(error)); }
  }
  result.cleanup = failures.length === 0;
  if (!result.cleanup) { result.ok = false; result.cleanupFailures = failures; process.exitCode = 1; }
  await mkdir(path.join(root, 'verification'), { recursive: true });
  await writeFile(path.join(root, 'verification/a197-kit-analysis-regression.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

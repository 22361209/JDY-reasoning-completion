#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, createIsolatedRoleSessionFixture } from './helpers/regression-auth.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container = process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database = process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const databaseUser = process.env.JDY_DATABASE_USER || 'jdy';
const prefix = `A198-${randomBytes(6).toString('hex')}-`;
const fixtures = Array.from({ length: 605 }, (_, i) => ({ id: randomUUID(), code: prefix + String(i).padStart(4, '0'),
  name: i % 100 === 0 ? '百分号%_字面查询' : 'A198 分页测试物料' }));
const result = { ok: false, generatedAt: new Date().toISOString(), assertions: [], cleanup: false };
const directory = path.join(root, 'verification/a198');
const ownershipPath = path.join(directory, `${prefix}fixture-ownership.json`);
const nativeFetch = globalThis.fetch.bind(globalThis);
const secrets = new Set();
let admin, limited, browser, attempted = false;
function check(value, message) { assert(value, message); result.assertions.push(message); }
function literal(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function sql(statement) {
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-qAt', '-U', databaseUser, '-d', database, '-c', statement],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function sanitized(error) {
  for (const fixture of [admin, limited]) {
    for (const value of fixture?.sensitiveArtifactValues() ?? []) secrets.add(value);
  }
  let message = String(error?.message || error);
  for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
  return message;
}
function fixtureJson() { return `${literal(JSON.stringify(fixtures))}::jsonb`; }
function seed() {
  attempted = true;
  sql(`BEGIN;
    INSERT INTO public.md_product(id,code,name,unit,unit_id,product_category_id,audit_status)
    SELECT item.id,item.code,item.name,unit.name,unit.id,category.id,'AUDITED'
    FROM jsonb_to_recordset(${fixtureJson()}) item(id uuid,code text,name text)
    CROSS JOIN (SELECT id,name FROM public.md_unit WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1) unit
    CROSS JOIN (SELECT id FROM public.md_product_category WHERE enabled ORDER BY code LIMIT 1) category;
    COMMIT;`);
  check(sql(`SELECT count(*) FROM public.md_product WHERE code LIKE ${literal(prefix + '%')}`) === '605', '605 run-owned products created');
}
function cleanupProducts() {
  if (!attempted) return;
  // Keep one copy of the 605-row payload within the controlled SQL argv.
  sql(`BEGIN;
    DO $ownership$ DECLARE expected_rows jsonb := ${fixtureJson()}; BEGIN
      PERFORM product.id FROM public.md_product product JOIN jsonb_to_recordset(expected_rows) expected(id uuid,code text,name text) ON expected.id=product.id FOR UPDATE OF product;
      IF EXISTS(SELECT 1 FROM public.md_product product JOIN jsonb_to_recordset(expected_rows) expected(id uuid,code text,name text) ON expected.id=product.id WHERE product.code<>expected.code OR product.name<>expected.name)
      THEN RAISE EXCEPTION 'A198 fixture ownership drift'; END IF;
      DELETE FROM public.md_product product USING jsonb_to_recordset(expected_rows) expected(id uuid,code text,name text)
        WHERE product.id=expected.id AND product.code=expected.code AND product.name=expected.name;
    END $ownership$;
    COMMIT;`);
  check(sql(`SELECT count(*) FROM public.md_product WHERE code LIKE ${literal(prefix + '%')}`) === '0', 'all run-owned products removed');
}
async function request(endpoint, cookie = '') {
  return nativeFetch(apiBase + endpoint, { headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(20000) });
}
try {
  await mkdir(directory, { recursive: true });
  // Persist exact, non-secret ownership before any fixture can reach the DB.
  // A failed drain must retain these identities for reviewed recovery, never a prefix-only delete.
  const ownership = JSON.stringify({ prefix, products: fixtures }, null, 2) + '\n';
  await writeFile(ownershipPath, ownership, { flag: 'wx', mode: 0o600 });
  result.fixtureOwnership = { path: path.relative(root, ownershipPath), sha256: createHash('sha256').update(ownership).digest('hex'), count: fixtures.length };
  admin = createIsolatedAdminSessionFixture(apiBase, { label: 'a198_paging', allowForcedRedisRelease: true });
  admin.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const cookie = await admin.login(); secrets.add(cookie);
  limited = createIsolatedRoleSessionFixture(apiBase, { roleCode: 'WAREHOUSE', expectedRole: '仓库员', label: 'a198_denied', allowForcedRedisRelease: true });
  limited.sensitiveArtifactValues().forEach(value => secrets.add(value));
  const deniedCookie = await limited.login(); secrets.add(deniedCookie);
  check((await request('/api/lists/product-master-list')).status === 401, 'unauthenticated list request stays rejected');
  check((await request('/api/lists/supplier-master-list', deniedCookie)).status === 403, 'existing supplier permission gate rejects a warehouse-only role');
  seed();
  if (process.argv.includes('--test-fault-after-seed')) throw new Error('A198 injected client failure after fixture commit');
  const inventoryBefore = sql("SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]') FROM public.inv_stock_balance b");
  async function list(page, keyword = prefix, extra = {}) {
    const query = new URLSearchParams({ keyword, page: String(page), pageSize: '200', sortField: 'code', sortOrder: 'asc', ...extra });
    const response = await request('/api/lists/product-master-list?' + query, cookie);
    assert(response.ok, `list request returned ${response.status}`); return response.json();
  }
  const combined = [];
  for (let page = 1; page <= 4; page++) {
    const value = await list(page);
    check(value.total === 605 && value.rows.length === (page === 4 ? 5 : 200), `page ${page} has exact total and bounded size`);
    combined.push(...value.rows);
  }
  check(new Set(combined.map(row => row.id)).size === 605 && combined.every((row, i) => row.code === fixtures[i].code), 'all four pages preserve stable order with no duplicate or omitted products');
  const empty = await list(99);
  check(empty.rows.length === 0 && empty.total === 605, 'out-of-range page is empty while total remains 605');
  check((await list(1, prefix + ' %_')).total === 7, 'SQL keyword filtering treats percent and underscore literally');
  const exportResponse = await request('/api/lists/product-master-list/export.csv?' + new URLSearchParams({ keyword: prefix, pageSize: '1', sortField: 'code', sortOrder: 'asc' }), cookie);
  assert(exportResponse.ok, 'CSV export succeeds');
  const csv = await exportResponse.text();
  check(csv.trimEnd().split('\n').length === 606 && fixtures.every(row => csv.includes(row.code)), 'CSV exports all 605 filtered rows even with pageSize 1');
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await admin.installInBrowser(context);
  const page = await context.newPage();
  await page.goto(frontend, { waitUntil: 'networkidle' });
  await page.getByTestId('module-基础资料').click();
  await page.getByTestId('query-product-master-list').click();
  const panel = page.getByTestId('list-page-product-master-list');
  const search = panel.getByPlaceholder('物料编码、物料名称、规格型号');
  await search.fill(prefix);
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/lists/product-master-list?') && new URL(response.url()).searchParams.get('keyword') === prefix), search.press('Enter')]);
  await panel.getByText('共 605 条', { exact: true }).waitFor();
  const rows = panel.locator('tbody tr').filter({ hasText: prefix });
  check(await rows.count() === 200, 'real page renders the first 200 rows and total 605');
  // Read every row individually; the table contains 200 DOM rows.
  const firstPageText = await rows.allInnerTexts();
  await Promise.all([page.waitForResponse(response => response.url().includes('/api/lists/product-master-list?') && new URL(response.url()).searchParams.get('page') === '2'), panel.getByRole('button', { name: '下一页', exact: true }).click()]);
  await panel.getByText('第 2 页', { exact: true }).waitFor();
  await page.waitForFunction(({ prefix }) => {
    const panel = document.querySelector('[data-testid="list-page-product-master-list"]');
    return [...panel.querySelectorAll('tbody tr')].some(row => row.textContent.includes(prefix + '0200'));
  }, { prefix });
  const secondPageText = await rows.allInnerTexts();
  check(secondPageText.length === 200 && secondPageText.every(text => !firstPageText.includes(text)), 'real next-page action renders 200 different rows');
  await writeFile(path.join(directory, 'pagination-dom.txt'), await panel.ariaSnapshot());
  await page.screenshot({ path: path.join(directory, 'pagination.png'), fullPage: true });
  check(sql("SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]') FROM public.inv_stock_balance b") === inventoryBefore, 'paging and CSV reads do not change inventory');
  result.ok = true;
} catch (error) {
  result.failure = sanitized(error); process.exitCode = 1;
} finally {
  const failures = [];
  let requestsDrained = false;
  for (const action of [
    async () => { if (browser) await browser.close(); },
    async () => {
      const drains = await Promise.allSettled([admin, limited].filter(Boolean).map(fixture => fixture.closeAndDrainRequestFence()));
      const failed = drains.filter(item => item.status === 'rejected');
      if (failed.length) throw new Error(failed.map(item => sanitized(item.reason)).join('; '));
      requestsDrained = true;
    },
    () => {
      if (attempted && !requestsDrained) throw new Error('Business cleanup requires drained fixture requests');
      cleanupProducts();
    },
    async () => { if (limited) assert((await limited.cleanup({ allowForcedRedisRelease: true })).closed); },
    async () => { if (admin) assert((await admin.cleanup({ allowForcedRedisRelease: true })).closed); }]) {
    try { await action(); } catch (error) { failures.push(sanitized(error)); }
  }
  result.cleanup = failures.length === 0;
  result.seedAttempted = attempted;
  result.requestsDrained = requestsDrained;
  if (!result.cleanup) { result.ok = false; result.cleanupFailures = failures; process.exitCode = 1; }
  await mkdir(path.join(root, 'verification'), { recursive: true });
  await writeFile(path.join(root, 'verification/a198-database-pagination-regression.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}

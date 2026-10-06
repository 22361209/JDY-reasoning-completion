import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { createIsolatedAdminSessionFixture, regressionAdminIdentity } from "./helpers/regression-auth.mjs";
import { addEntryLineBelow } from "./helpers/entry-table-actions.mjs";
import { matchesA112ListResponse, assertA112MutationIntent, createA112OperationTracker, createA112RequestLifecycle, createA112OwnedFixture } from "./helpers/a112-owned-fixture.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const screenshotDir = path.join(rootDir, "verification/playwright");
const resultPath = path.join(rootDir, "verification/a112-table-core-scroll-regression.json");
const runId = randomUUID();
const runResultPath = path.join(rootDir, `verification/a112-${runId}-result.json`);
const frontendUrl = "http://127.0.0.1:5173/";
const apiBase = "http://127.0.0.1:8080";
const batch = `${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}-${runId}`;
const billDate = "2026-06-26";
const tableViewport = { width: 1366, height: 710 };
const overflowSafetyRowHeight = 30;
const overflowSeedCount = Math.floor(tableViewport.height / overflowSafetyRowHeight) + 2;
let orderNo = "";
let noticeNo = "";
const listKeyword = `A112 table core ${batch}`;
const quoteMarker = `A112 quote ${runId}`;
const seededOrderNos = [];
const quoteFixture = { creationAttempted: false, id: null, billNo: null, marker: quoteMarker };
const screenshots = [];
const listResponses = [];
const privateDirectory = path.join(tmpdir(), `jdy-a112-${runId}`);
const operations = createA112OperationTracker();
const uiLockRequests = new Map();
let actor, fixture, apiCookie, lastApiReceipt, privateIndex = 0, unknownWrite = false, clientsClosed = false;
const requestLifecycle = createA112RequestLifecycle({ operations, onUnknownWrite: () => {
  unknownWrite = true; fixture?.markUnknown();
} });
let browser;
let page;
let failure;
let result = {
  runId,
  runnerRunId: null,
  runnerIdentity: regressionAdminIdentity(),
  resultPath: path.relative(rootDir, runResultPath),
  batch,
  startedAt: new Date().toISOString(),
  ok: false,
  quoteFixture,
  screenshots,
  listResponses
};

await mkdir(screenshotDir, { recursive: true });
await mkdir(path.dirname(resultPath), { recursive: true });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function generatedBillNo(row, prefix, label) {
  const value = String(row?.billNo ?? "");
  assert(new RegExp(`^${prefix}\\d{6}$`).test(value), `${label} should return a system bill number, got ${JSON.stringify(row)}`);
  return value;
}

function persist(stage, state) {
  mkdirSync(privateDirectory, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(privateDirectory, `${String(privateIndex++).padStart(4, '0')}-${stage}.json`),
    JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

function sql(statement) {
  assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'A112 guarded SQL limit exceeded');
  try {
    return execFileSync('docker', ['exec', 'jdy-erp-postgres', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'jdy', '-d', 'jdy_erp', '-c', statement],
      { encoding: 'utf8', stdio: ['ignore','pipe','pipe'], maxBuffer: 32 * 1024 * 1024 }).trim();
  } catch (error) {
    persist('sql-failure', { name: error.name, status: error.status, signal: error.signal, stderr: String(error.stderr ?? '') });
    throw new Error('A112 guarded SQL failed; private recovery retained');
  }
}

async function api(pathname, options = {}) {
  const method = options.method ?? 'POST';
  assertA112MutationIntent({ pathname,method,body:options.body,intentIndex:options.intentIndex,state:fixture.state() });
  assert(!unknownWrite && apiCookie, 'A112 mutation transport has no proven session');
  try {
    return await operations.bounded((async () => {
      const response = await fetch(`${apiBase}${pathname}`, {
        method, headers: { 'Content-Type': 'application/json', Cookie: apiCookie }, body: options.body ? JSON.stringify(options.body) : undefined
      });
      const text = await response.text();
      const data = text ? JSON.parse(text) : {};
      lastApiReceipt = { status: response.status, bodyFinished: true, data };
      persist('api-receipt', { pathname, ...lastApiReceipt });
      assert(response.ok, `A112 ${pathname} returned HTTP ${response.status}; private receipt retained`);
      return data;
    })());
  } catch (error) { unknownWrite = true; fixture.markUnknown(); throw error; }
}

async function seed() {
  quoteFixture.creationAttempted = true;
  const quoteBody = {
      billNo: null,
      customerCode: "KH-001",
      billDate,
      validUntil: "2026-12-31",
      department: "销售部",
      ownerName: "本地管理员",
      remark: quoteMarker,
      lines: [{ productCode: "CP-001", warehouseCode: "CK-001", qty: 1, unitPrice: 86, taxRate: 13, lineRemark: quoteMarker }]
    };
  const quoteIntent = fixture.createIntent('quote', quoteBody);
  const savedQuote = await api("/api/sales-quotes/draft", { body: quoteBody, intentIndex:quoteIntent });
  fixture.created(quoteIntent, lastApiReceipt);
  // Register the returned identity before validation, so later failures still
  // retain the exact cleanup/recovery evidence. Never recover ownership by prefix.
  quoteFixture.id = savedQuote?.id ?? null;
  quoteFixture.billNo = savedQuote?.billNo ?? null;
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(quoteFixture.id ?? ""), "A112 quote creation must return its UUID");
  generatedBillNo(savedQuote, "XSBJ", "A112 sales quote");
  for (let index = 0; index < overflowSeedCount; index += 1) {
    const lines = index === 0
      ? [
          { productCode: "CP-001", warehouseCode: "CK-001", qty: 8, unitPrice: 86, taxRate: 13, lineRemark: "A112 line 1", planDeliveryDate: "2026-07-06" },
          { productCode: "PJ-014", warehouseCode: "CK-002", qty: 3, unitPrice: 12, taxRate: 13, lineRemark: "A112 line 2", planDeliveryDate: "2026-07-07" }
        ]
      : [{ productCode: "CP-001", warehouseCode: "CK-001", qty: index + 1, unitPrice: 86, taxRate: 13, lineRemark: `A112 flex row ${index + 1}`, planDeliveryDate: "2026-07-06" }];
    const orderBody = {
        billNo: null,
        customerCode: "KH-001",
        billDate,
        department: "销售部",
        ownerName: "本地管理员",
        remark: listKeyword,
        lines
      };
    const orderIntent = fixture.createIntent('order', orderBody);
    const savedOrder = await api("/api/sales-orders/draft", { body: orderBody, intentIndex:orderIntent });
    const ownedOrder = fixture.created(orderIntent, lastApiReceipt);
    const generatedNo = generatedBillNo(savedOrder, "XSDD", `A112 sales order ${index + 1}`);
    seededOrderNos.push(generatedNo);
    const auditIntent = fixture.auditIntent(ownedOrder);
    await api(`/api/sales-orders/${encodeURIComponent(generatedNo)}/audit`, { intentIndex:auditIntent });
    fixture.audited(auditIntent, lastApiReceipt);
  }
  [orderNo] = seededOrderNos;
  const noticeBody = {
      billNo: null,
      sourceOrderNo: orderNo,
      customerCode: "KH-001",
      billDate,
      department: "销售部",
      ownerName: "本地管理员",
      remark: `A112 stock scroll ${batch}`,
      lines: [
        { productCode: "CP-001", warehouseCode: "CK-001", sourceOrderNo: orderNo, sourceLineNo: 1, qty: 8, unitPrice: 86, taxRate: 13, lineRemark: "A112 stock line", planDeliveryDate: "2026-07-06" }
      ]
    };
  const noticeIntent = fixture.createIntent('notice', noticeBody);
  const savedNotice = await api("/api/delivery-notices/draft", { body: noticeBody, intentIndex:noticeIntent });
  const ownedNotice = fixture.created(noticeIntent, lastApiReceipt);
  noticeNo = generatedBillNo(savedNotice, "FHTZD", "A112 delivery notice");
  const auditIntent = fixture.auditIntent(ownedNotice);
  await api(`/api/delivery-notices/${encodeURIComponent(noticeNo)}/audit`, { intentIndex:auditIntent });
  fixture.audited(auditIntent, lastApiReceipt);
}

async function listResponseAfter(listKey, action, expected = null) {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => matchesA112ListResponse(candidate, listKey, expected)),
    action()
  ]);
  const url = new URL(response.url());
  const data = await response.json();
  const evidence = {
    listKey,
    status: response.status(),
    query: Object.fromEntries(url.searchParams),
    total: data.total,
    rows: Array.isArray(data.rows) ? data.rows.map(({ id, billNo }) => ({ id, billNo })) : []
  };
  listResponses.push(evidence);
  assert(response.status() === 200 && Array.isArray(data.rows),
    `A112 ${listKey} must return a successful list response: ${JSON.stringify(evidence)}`);
  return evidence;
}

async function queryOwnedRow(listKey, billNo, id = null) {
  await page.getByTestId("list-keyword").fill(billNo);
  const evidence = await listResponseAfter(listKey, () => page.getByTestId("list-query").click(), { keyword: billNo, view: 'header' });
  assert(evidence.query.keyword === billNo && evidence.query.view === "header"
    && evidence.total === 1 && evidence.rows.length === 1
    && evidence.rows[0].billNo === billNo && (!id || evidence.rows[0].id === id),
    `A112 exact filter must return the owned header row: ${JSON.stringify(evidence)}`);
  await page.getByTestId(`open-document-${billNo}`).waitFor({ state: "visible" });
  return evidence;
}

async function openOwnedDocumentWithLock(kind, billNo) {
  fixture.planUiLock(kind, billNo);
  const type = kind === 'order' ? 'salesOrder' : 'deliveryNotice';
  await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'POST' && url.origin === 'http://127.0.0.1:5173'
        && url.pathname === `/api/document-locks/${type}/${billNo}/acquire` && !url.search && !url.hash;
    }),
    page.getByTestId(`open-document-${billNo}`).click()
  ]);
  await operations.drain();
  fixture.assertUiLockAcquired(kind);
}

async function screenshot(page, name, screenshots) {
  const file = `a112-${name}-${batch}.png`;
  await page.screenshot({ path: path.join(screenshotDir, file), fullPage: true });
  screenshots.push(`verification/playwright/${file}`);
  return screenshots.at(-1);
}

async function tableMetrics(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
    };
    const scroll = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const style = getComputedStyle(node);
      return {
        scrollLeft: node.scrollLeft,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        backgroundImage: style.backgroundImage,
        flexGrow: style.flexGrow,
        minHeight: style.minHeight
      };
    };
    const text = (selector) => [...document.querySelectorAll(selector)]
      .filter((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      })
      .map((node) => node.textContent?.trim() ?? "");
    const rightGap = (innerSelector, outerSelector) => {
      const inner = rect(innerSelector);
      const outer = rect(outerSelector);
      if (!inner || !outer) return null;
      return Math.round(outer.right - inner.right);
    };
    const visibleInside = (nodeSelector, frameSelector) => {
      const node = document.querySelector(nodeSelector);
      const frame = document.querySelector(frameSelector);
      if (!node || !frame) return false;
      const box = node.getBoundingClientRect();
      const frameBox = frame.getBoundingClientRect();
      return box.width > 0 && box.right > frameBox.left && box.left < frameBox.right;
    };
    const titleMetric = (selector) => {
      const node = document.querySelector(selector);
      if (!(node instanceof HTMLElement)) {
        return { missing: true };
      }
      return {
        missing: false,
        text: node.textContent?.trim() ?? "",
        clientWidth: Math.round(node.clientWidth),
        scrollWidth: Math.round(node.scrollWidth)
      };
    };
    const entryControlMetric = (name, selector, controlSelector = null) => {
      const node = document.querySelector(selector);
      if (!node) {
        return { name, missing: true };
      }
      const cell = node.tagName === "TD" ? node : node.closest("td");
      const control = controlSelector
        ? node.querySelector(controlSelector)
        : node.tagName === "TD"
          ? node.firstElementChild
          : node;
      if (!cell || !control) {
        return { name, missing: true };
      }
      const cellBox = cell.getBoundingClientRect();
      const controlBox = control.getBoundingClientRect();
      return {
        name,
        cellHeight: Math.round(cellBox.height),
        controlHeight: Math.round(controlBox.height),
        topGap: Math.round(controlBox.top - cellBox.top),
        bottomGap: Math.round(cellBox.bottom - controlBox.bottom),
        className: control.className?.toString() ?? ""
      };
    };
    return {
      listScroll: scroll(".vxe-wrap"),
      listBodyScroll: scroll(".vxe-wrap .vxe-table--body-wrapper"),
      listFrameRect: rect(".vxe-wrap"),
      listBodyRect: rect(".vxe-wrap .vxe-table--body-wrapper"),
      listMainRect: rect(".data-list-main"),
      listPaginationRect: rect(".list-pagination"),
      entryScroll: scroll(".entry-table"),
      entryBodyScroll: scroll(".entry-table .table-core-body-wrapper"),
      entryBodyRect: rect(".entry-table .table-core-body-wrapper"),
      entryFooterRect: rect(".entry-table .table-core-footer-wrapper"),
      listHeaders: text(".vxe-wrap .vxe-header--column").slice(0, 8),
      listRowHeights: [...document.querySelectorAll(".vxe-wrap .vxe-body--row")]
        .map((node) => Math.round(node.getBoundingClientRect().height))
        .filter((height) => height > 0),
      entryHeaders: text(".entry-table thead th").slice(0, 8),
      listCoreHeaderCount: document.querySelectorAll(".vxe-wrap .table-core-header-cell").length,
      entryCoreHeaderCount: document.querySelectorAll(".entry-table .table-core-header-cell").length,
      entryProductCodeHeaderTitle: titleMetric("[data-testid='entry-column-drag-productCode'] .column-header-title"),
      entryQtyHeaderTitle: titleMetric("[data-testid='entry-column-drag-qty'] .column-header-title"),
      listBillNoHeaderTitle: titleMetric("[data-testid='column-drag-billNo'] .column-header-title"),
      listQtyFilterRightGap: rightGap("[data-testid='column-filter-qty']", "[data-testid='column-drag-qty']"),
      entryQtyFilterRightGap: rightGap("[data-testid='entry-column-filter-qty']", "[data-testid='entry-column-drag-qty']"),
      stockOnHandVisible: visibleInside("[data-testid='delivery-notice-line-stockOnHand']", ".entry-table"),
      stockAvailableVisible: visibleInside("[data-testid='delivery-notice-line-stockAvailable']", ".entry-table"),
      stockReservedVisible: visibleInside("[data-testid='delivery-notice-line-stockReserved']", ".entry-table"),
      entryCellControls: [
        entryControlMetric("productCode", "[data-testid='delivery-notice-line-product']"),
        entryControlMetric("productName", "[data-testid='delivery-notice-line-product-name']"),
        entryControlMetric("spec", "[data-testid='delivery-notice-line-spec']"),
        entryControlMetric("warehouse", "[data-testid='delivery-notice-line-warehouse']"),
        entryControlMetric("sourceOrderNo", "[data-testid='delivery-notice-line-source-order-no']"),
        entryControlMetric("qty", "[data-testid='delivery-notice-line-qty']"),
        entryControlMetric("stockOnHand", "[data-testid='delivery-notice-line-stockOnHand']"),
        entryControlMetric("stockReserved", "[data-testid='delivery-notice-line-stockReserved']"),
        entryControlMetric("stockAvailable", "[data-testid='delivery-notice-line-stockAvailable']")
      ]
    };
  });
}

async function headerWidths(page) {
  return page.evaluate(() => {
    const width = (field) => {
      const header = document.querySelector(`[data-testid='column-drag-${field}']`)?.closest(".vxe-header--column");
      return Math.round(header?.getBoundingClientRect().width ?? 0);
    };
    return {
      billNo: width("billNo"),
      customer: width("customer"),
      billDate: width("billDate")
    };
  });
}

async function dragBillNoWidth(page, deltaX) {
  const box = await page.getByTestId("column-resize-billNo").evaluate((node) => {
    const rect = node.getBoundingClientRect();
    if (!rect) {
      return null;
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  assert(box, "billNo header resize box should be measurable");
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + deltaX, box.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(180);
}

try {
  assert(result.runnerIdentity.mode === 'run-scoped', 'A112 requires the standard controlled suite');
  actor = createIsolatedAdminSessionFixture(apiBase, { label: 'a112', autoManageRequestFence: true });
  apiCookie = await operations.bounded(actor.login());
  fixture = createA112OwnedFixture({ sql, runId, actor, persist });
  result.fixtureBaseline = fixture.prepare();
  await seed();
  await operations.bounded(chromium.launch({ headless: true }).then(value => { browser = value; return value; }));
  const context = await operations.bounded(browser.newContext({ viewport: tableViewport }));
  context.on('request', request => {
    const url = new URL(request.url());
    if (['http://127.0.0.1:5173','http://127.0.0.1:8080'].includes(url.origin) && url.pathname.startsWith('/api/')) {
      if (url.pathname.startsWith('/api/document-locks/') || !['GET','HEAD'].includes(request.method())) {
        try {
          const index = fixture.beginUiLockRequest({ url: request.url(), method: request.method(), body: request.postData() });
          uiLockRequests.set(request, index);
        } catch { unknownWrite = true; fixture.markUnknown(); }
      }
      requestLifecycle.start(request, { method: request.method(), pathname: url.pathname, settled: false });
    }
  });
  context.on('requestfailed', request => requestLifecycle.failed(request));
  context.on('response', response => {
    const request = response.request(), index = uiLockRequests.get(request);
    requestLifecycle.response(request, response.status(), () => response.finished(), index === undefined ? null : async () => {
      const cookie = await request.headerValue('cookie');
      const text = await response.text();
      persist('browser-lock-receipt', { status: response.status(), bodyFinished: true, sessionVerified: cookie === apiCookie, text });
      const data = JSON.parse(text);
      fixture.uiLockAcquired(index, { status: response.status(), bodyFinished: true, sessionVerified: cookie === apiCookie, data });
    });
  });
  const cookieSeparator = apiCookie.indexOf('=');
  assert(cookieSeparator > 0, 'A112 session cookie is malformed');
  await operations.bounded(context.addCookies([{ name:apiCookie.slice(0,cookieSeparator), value:apiCookie.slice(cookieSeparator+1),
    url:frontendUrl, httpOnly:true, sameSite:'Lax' }]));
  page = await operations.bounded(context.newPage());
  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    localStorage.setItem("jdy:list-columns:v3:sales-order-form-list:header", JSON.stringify([
      { field: "status", width: 100, visible: true },
      { field: "partner", width: 160, visible: true }
    ]));
  });

  await page.getByTestId("module-销售管理").hover();
  await listResponseAfter("sales-order-form-list", () => page.getByTestId("query-sales-order-form").click());
  await page.getByTestId("column-drag-billNo").waitFor({ state: "visible" });
  await page.getByTestId("column-drag-customer").waitFor({ state: "visible" });
  await page.getByTestId("module-销售管理").hover();
  const quoteNavigation = await listResponseAfter("sales-quote-form-list", () => page.getByTestId("query-sales-quote-form").click());
  assert(!quoteNavigation.rows.some((row) => row.billNo === orderNo), "sales quote tab response must exclude the owned sales order");
  await page.getByTestId("column-drag-validUntil").waitFor({ state: "visible" });
  await page.getByTestId("column-drag-validStatus").waitFor({ state: "visible" });
  const quoteListResponse = await queryOwnedRow("sales-quote-form-list", quoteFixture.billNo, quoteFixture.id);
  const quoteListText = await page.locator(".data-list-page").innerText();
  assert(quoteListText.includes(quoteFixture.billNo), `sales quote list should render the owned system-numbered quote after sales order tab: ${quoteListText.slice(0, 500)}`);
  assert(!quoteListText.includes(orderNo), `sales quote list must not retain seeded sales order ${orderNo}: ${quoteListText.slice(0, 500)}`);
  await screenshot(page, "quote-tab-own-fixture-isolation", screenshots);
  await page.getByTestId("module-销售管理").hover();
  const orderNavigation = await listResponseAfter("sales-order-form-list", () => page.getByTestId("query-sales-order-form").click());
  assert(!orderNavigation.rows.some((row) => row.billNo === quoteFixture.billNo), "sales order tab response must exclude the owned sales quote");
  await page.getByTestId("column-drag-outStatus").waitFor({ state: "visible" });
  const orderListResponse = await queryOwnedRow("sales-order-form-list", orderNo);
  const orderListText = await page.locator(".data-list-page").innerText();
  assert(orderListText.includes(orderNo), `sales order list should render seeded system-numbered order after quote tab: ${orderListText.slice(0, 500)}`);
  assert(!orderListText.includes(quoteFixture.billNo), `sales order list must not retain seeded sales quote ${quoteFixture.billNo}: ${orderListText.slice(0, 500)}`);
  const isolatedHeaderRowCount = await page.locator(".vxe-wrap .vxe-body--row").count();
  assert(isolatedHeaderRowCount === 1, `exact bill filter should isolate one self-owned header row, got ${isolatedHeaderRowCount}`);
  const salesListApiState = await page.evaluate(async (expectedBillNo) => {
    const read = async (view) => {
      const response = await fetch(`/api/lists/sales-order-form-list?keyword=${encodeURIComponent(expectedBillNo)}&page=1&pageSize=20&view=${view}`);
      const data = await response.json();
      return {
        view,
        status: response.status,
        total: data.total,
        rows: data.rows?.length ?? 0,
        first: data.rows?.[0] ?? null
      };
    };
    return {
      header: await read("header"),
      detail: await read("detail")
    };
  }, orderNo);
  assert(salesListApiState.header.status === 200, `sales order header list should load: ${JSON.stringify(salesListApiState)}`);
  assert(salesListApiState.detail.status === 200, `sales order detail list should load: ${JSON.stringify(salesListApiState)}`);
  assert(salesListApiState.header.total === 1 && salesListApiState.header.rows === 1, `seeded sales order should produce one isolated header row: ${JSON.stringify(salesListApiState)}`);
  assert(salesListApiState.detail.total === 2 && salesListApiState.detail.rows === 2, `seeded two-line sales order should produce two isolated detail rows: ${JSON.stringify(salesListApiState)}`);
  assert(salesListApiState.header.first?.billNo === orderNo && salesListApiState.detail.first?.billNo === orderNo, `isolated list queries should return the seeded order: ${JSON.stringify(salesListApiState)}`);
  assert(
    salesListApiState.header.first?.billNo && salesListApiState.header.first?.customer && salesListApiState.header.first?.amount,
    `sales order header rows should keep non-status fields: ${JSON.stringify(salesListApiState)}`
  );
  await screenshot(page, "a112b-header-sparse-fill", screenshots);
  const sparseHeaderMetrics = await tableMetrics(page);
  const sparseFramePaginationGap = Math.abs(sparseHeaderMetrics.listPaginationRect.y - sparseHeaderMetrics.listFrameRect.bottom);
  const sparseMainBottomGap = Math.abs(sparseHeaderMetrics.listMainRect.bottom - sparseHeaderMetrics.listPaginationRect.bottom);
  const sparseBodyFillsAvailable = sparseHeaderMetrics.listBodyScroll.clientHeight > 336
    && sparseFramePaginationGap <= 2
    && sparseMainBottomGap <= 2;
  assert(sparseHeaderMetrics.listScroll.overflowX === "scroll", `header view outer scrollbar should be always on: ${JSON.stringify(sparseHeaderMetrics.listScroll)}`);
  assert(sparseHeaderMetrics.listBodyScroll.overflowX === "hidden", `header view body should not own horizontal scroll: ${JSON.stringify(sparseHeaderMetrics.listBodyScroll)}`);
  assert(sparseHeaderMetrics.listBodyScroll.overflowY === "auto", `header view body should use auto vertical scroll: ${JSON.stringify(sparseHeaderMetrics.listBodyScroll)}`);
  assert(sparseHeaderMetrics.listBodyScroll.backgroundImage.includes("repeating-linear-gradient"), `header view empty space should continue grid lines: ${JSON.stringify(sparseHeaderMetrics.listBodyScroll)}`);
  assert(
    sparseHeaderMetrics.listPaginationRect
      && sparseHeaderMetrics.listFrameRect
      && sparseHeaderMetrics.listMainRect
      && sparseFramePaginationGap <= 2
      && sparseMainBottomGap <= 2,
    `pagination should stay directly below the flexed table frame: ${JSON.stringify(sparseHeaderMetrics)}`
  );
  assert(sparseHeaderMetrics.listCoreHeaderCount > 0, `header view should render shared table core header cells: ${JSON.stringify(sparseHeaderMetrics)}`);

  await page.getByTestId("list-keyword").fill(listKeyword);
  await page.getByTestId("list-query").click();
  await page.waitForFunction(
    (expectedCount) => document.querySelectorAll(".vxe-wrap .vxe-body--row").length === expectedCount,
    seededOrderNos.length
  );
  const batchHeaderRowCount = await page.locator(".vxe-wrap .vxe-body--row").count();
  assert(batchHeaderRowCount === seededOrderNos.length, `batch keyword should isolate ${seededOrderNos.length} self-owned header rows, got ${batchHeaderRowCount}`);
  const denseHeaderMetrics = await tableMetrics(page);
  const denseRowHeight = Math.min(...denseHeaderMetrics.listRowHeights);
  assert(Number.isFinite(denseRowHeight) && denseRowHeight > 0, `dense fixture row height should be measurable: ${JSON.stringify(denseHeaderMetrics.listRowHeights)}`);
  assert(denseRowHeight >= overflowSafetyRowHeight, `overflow fixture safety premise requires rows at least ${overflowSafetyRowHeight}px, got ${denseRowHeight}px`);
  const requiredOverflowRows = Math.floor(denseHeaderMetrics.listBodyScroll.clientHeight / denseRowHeight) + 1;
  assert(
    batchHeaderRowCount >= requiredOverflowRows,
    `deterministic overflow fixture requires at least ${requiredOverflowRows} rows at ${denseRowHeight}px, got ${batchHeaderRowCount}`
  );
  assert(
    denseHeaderMetrics.listBodyScroll.scrollHeight > denseHeaderMetrics.listBodyScroll.clientHeight + 8,
    `${batchHeaderRowCount} self-owned rows should create real vertical overflow: ${JSON.stringify(denseHeaderMetrics.listBodyScroll)}`
  );
  await screenshot(page, "a112b-header-deterministic-row-scroll", screenshots);
  const beforeResize = await headerWidths(page);
  await dragBillNoWidth(page, 44);
  const afterResize = await headerWidths(page);
  await screenshot(page, "a112b-header-independent-column-resize", screenshots);
  assert(afterResize.billNo >= beforeResize.billNo + 24, `billNo column should resize independently: ${JSON.stringify({ beforeResize, afterResize })}`);
  assert(Math.abs(afterResize.customer - beforeResize.customer) <= 6, `customer neighbor width should stay stable after billNo resize: ${JSON.stringify({ beforeResize, afterResize })}`);

  await openOwnedDocumentWithLock('order', orderNo);
  await page.getByTestId("sales-line-product").waitFor({ state: "visible" });
  await page.waitForFunction((expected) => {
    const input = document.querySelector("[data-testid='sales-bill-no']");
    return input instanceof HTMLInputElement && input.value === expected;
  }, orderNo);
  const openedBillNo = await page.getByTestId("sales-bill-no").inputValue();
  assert(openedBillNo === orderNo, `opened sales order should show seeded bill no before tab switch: ${openedBillNo}`);
  await page.getByTestId("tab-sales-order-form-list").click();
  await page.getByTestId("tab-sales-order-form").click();
  const restoredBillNo = await page.getByTestId("sales-bill-no").inputValue();
  const restoredProduct = await page.getByTestId("sales-line-product").inputValue();
  assert(restoredBillNo === orderNo, `sales order tab should preserve bill no after switching to list and back: ${restoredBillNo}`);
  assert(restoredProduct === "CP-001", `sales order tab should preserve line data after switching to list and back: ${restoredProduct}`);
  await screenshot(page, "a112b-tab-state-preserved", screenshots);

  await page.getByTestId("tab-sales-order-form-list").click();
  await page.getByTestId("list-create").click();
  await page.getByTestId("sales-bill-no").waitFor({ state: "visible" });
  await addEntryLineBelow(page);
  await page.getByTestId("sales-line-product-2").waitFor({ state: "visible" });
  const newLine = {
    product: await page.getByTestId("sales-line-product-2").inputValue(),
    warehouse: await page.getByTestId("sales-line-warehouse-2").inputValue(),
    qty: await page.getByTestId("sales-line-qty-2").inputValue(),
    unitPrice: await page.getByTestId("sales-line-price-2").inputValue()
  };
  assert(newLine.product === "" && newLine.warehouse === "" && ["", "0"].includes(newLine.qty) && ["", "0"].includes(newLine.unitPrice), `new entry line should be blank: ${JSON.stringify(newLine)}`);
  await screenshot(page, "a112b-new-line-blank", screenshots);

  await page.getByTestId("tab-sales-order-form-list").click();
  await page.getByTestId("list-detail-view-toggle").click();
  await page.getByTestId("column-drag-qty").waitFor({ state: "visible" });
  await page.locator(".vxe-wrap .vxe-body--row").first().waitFor({ state: "visible" });
  await screenshot(page, "list-filter-alignment-no-seq", screenshots);
  const listMetrics = await tableMetrics(page);
  assert(listMetrics.listScroll.scrollWidth > listMetrics.listScroll.clientWidth + 8, `list should have real horizontal overflow: ${JSON.stringify(listMetrics.listScroll)}`);
  assert(!listMetrics.listHeaders.some((header) => header.includes("序号")), `list must not render sequence column: ${JSON.stringify(listMetrics.listHeaders)}`);

  await page.getByTestId("module-销售管理").hover();
  await page.getByTestId("query-delivery-notice-form").click();
  await page.getByTestId("list-keyword").fill(noticeNo);
  await page.getByTestId("list-query").click();
  await openOwnedDocumentWithLock('notice', noticeNo);
  await page.getByTestId("delivery-notice-line-stockOnHand").waitFor({ state: "visible" });
  await page.locator(".entry-table").evaluate((node) => {
    const stockCell = document.querySelector("[data-testid='delivery-notice-line-stockOnHand']");
    const stockLeft = stockCell instanceof HTMLElement ? stockCell.offsetLeft : node.scrollWidth;
    node.scrollLeft = Math.max(0, stockLeft - 120);
  });
  await page.waitForTimeout(150);
  await screenshot(page, "entry-stock-columns-horizontal-scroll", screenshots);
  const entryMetrics = await tableMetrics(page);
  assert(entryMetrics.entryScroll.scrollWidth > entryMetrics.entryScroll.clientWidth + 8, `entry table should have real horizontal overflow: ${JSON.stringify(entryMetrics.entryScroll)}`);
  assert(entryMetrics.entryScroll.scrollLeft > 0, `entry horizontal scroll should move right: ${JSON.stringify(entryMetrics.entryScroll)}`);
  assert(entryMetrics.entryBodyScroll.overflowX === "hidden", `entry body should not own horizontal scroll: ${JSON.stringify(entryMetrics.entryBodyScroll)}`);
  assert(entryMetrics.entryBodyScroll.overflowY === "auto", `entry body should use auto vertical scroll: ${JSON.stringify(entryMetrics.entryBodyScroll)}`);
  assert(entryMetrics.entryBodyScroll.backgroundImage === "none", `entry body should not draw duplicate background grid lines: ${JSON.stringify(entryMetrics.entryBodyScroll)}`);
  assert(
    entryMetrics.entryFooterRect && entryMetrics.entryBodyRect && entryMetrics.entryFooterRect.y >= entryMetrics.entryBodyRect.bottom - 1,
    `entry footer should render outside the scrollable body: ${JSON.stringify(entryMetrics)}`
  );
  assert(entryMetrics.stockOnHandVisible && entryMetrics.stockAvailableVisible && entryMetrics.stockReservedVisible, `stock columns should be visible after horizontal scroll: ${JSON.stringify(entryMetrics)}`);
  assert(entryMetrics.entryHeaders.some((header) => header.includes("序号")), `entry table must keep sequence column: ${JSON.stringify(entryMetrics.entryHeaders)}`);

  await page.locator(".entry-table").evaluate((node) => {
    node.scrollLeft = 0;
  });
  await page.waitForTimeout(150);
  await screenshot(page, "entry-filter-alignment-seq-kept", screenshots);
  const entryLeftMetrics = await tableMetrics(page);
  assert(entryLeftMetrics.entryQtyFilterRightGap !== null && listMetrics.listQtyFilterRightGap !== null, "filter positions should be measurable");
  assert(
    Math.abs(entryLeftMetrics.entryQtyFilterRightGap - listMetrics.listQtyFilterRightGap) <= 3,
    `list and entry filter buttons should share the same relative right position: ${JSON.stringify({ list: listMetrics.listQtyFilterRightGap, entry: entryLeftMetrics.entryQtyFilterRightGap })}`
  );
  const badEntryControls = entryLeftMetrics.entryCellControls.filter((metric) =>
    metric.missing || metric.cellHeight < 32 || metric.cellHeight > 33 || metric.controlHeight !== 28 || Math.abs(metric.topGap - metric.bottomGap) > 1
  );
  assert(
    !entryLeftMetrics.entryProductCodeHeaderTitle.missing
      && entryLeftMetrics.entryProductCodeHeaderTitle.scrollWidth <= entryLeftMetrics.entryProductCodeHeaderTitle.clientWidth + 1,
    `entry product code header title should not be squeezed by header actions: ${JSON.stringify(entryLeftMetrics.entryProductCodeHeaderTitle)}`
  );
  assert(
    !entryLeftMetrics.entryQtyHeaderTitle.missing
      && entryLeftMetrics.entryQtyHeaderTitle.scrollWidth <= entryLeftMetrics.entryQtyHeaderTitle.clientWidth + 1,
    `entry qty header title should not be squeezed when filter and bulk buttons coexist: ${JSON.stringify(entryLeftMetrics.entryQtyHeaderTitle)}`
  );
  assert(
    badEntryControls.length === 0,
    `entry editable/readonly cell controls should share one 32-33/28px geometry: ${JSON.stringify(entryLeftMetrics.entryCellControls)}`
  );

  result = {
    ...result,
    generatedAt: new Date().toISOString(),
    checks: {
      tabIsolation: { quoteListResponse, orderListResponse },
      sparseHeader: sparseHeaderMetrics,
      denseHeader: denseHeaderMetrics,
      salesListApiState,
      isolatedHeaderRowCount,
      batchHeaderRowCount,
      seededOrderCount: seededOrderNos.length,
      overflowFixture: { viewport: tableViewport, overflowSafetyRowHeight, overflowSeedCount, denseRowHeight, requiredOverflowRows },
      headerResize: { beforeResize, afterResize },
      tabState: { openedBillNo, restoredBillNo, restoredProduct },
      newLine,
      list: listMetrics,
      entryScrolled: entryMetrics,
      entryLeft: entryLeftMetrics,
      filterRightGapDelta: Math.abs(entryLeftMetrics.entryQtyFilterRightGap - listMetrics.listQtyFilterRightGap)
    },
    screenshots
  };
  assert(
    sparseBodyFillsAvailable,
    `one-row sparse header body should fill the real data-list-main area: ${JSON.stringify({ body: sparseHeaderMetrics.listBodyScroll, sparseFramePaginationGap, sparseMainBottomGap })}`
  );
} catch (error) {
  failure = error;
  result.error = String(error?.stack ?? error);
} finally {
  const cleanupFailures = [];
  const recordCleanupFailure = error => { cleanupFailures.push(String(error?.stack ?? error)); failure ??= error; };
  try {
    // A timed-out launch retains its original promise and assigns its eventual
    // browser handle. Drain that work before deciding there is nothing to close.
    await operations.drain();
  } catch (error) { recordCleanupFailure(error); }
  try {
    if (browser) { await operations.bounded(browser.close()); assert(!browser.isConnected(), 'A112 browser remains connected'); }
    clientsClosed = operations.state().pending === 0 && (!browser || !browser.isConnected());
  } catch (error) { recordCleanupFailure(error); }
  try {
    result.operationClosure = await operations.drain();
    clientsClosed = operations.state().pending === 0 && (!browser || !browser.isConnected());
    result.browserRequests = requestLifecycle.evidence();
  } catch (error) { recordCleanupFailure(error); }
  try {
    result.requestFence = actor ? await operations.bounded(actor.closeAndDrainRequestFence()) : null;
  } catch (error) { recordCleanupFailure(error); }
  try {
    assert(cleanupFailures.length === 0, 'A112 physical closure failed; retain business graph');
    assert(!unknownWrite, 'A112 unknown mutation outcome prevents teardown');
    if (fixture) {
      result.fixtureCleanup = fixture.cleanup({ clientsClosed, operationsPending: operations.state().pending, fence:result.requestFence });
      result.quoteCleanup = { ok: true, id: quoteFixture.id, billNo: quoteFixture.billNo, exactOwnedGraphAbsent: true };
    }
    if (actor) {
      assert(!fixture || result.fixtureCleanup?.ok, 'A112 actor cannot close before its business graph');
      assert(clientsClosed && operations.state().pending === 0
        && result.requestFence?.state === 'CLOSED' && result.requestFence.activeCount === 0,
      'A112 actor session release requires physically closed clients and a drained server fence');
      try {
        // The managed fence rejects HTTP logout after closing. Reuse the
        // fixture's existing, owned Redis release while keeping its zero checks.
        result.actorCleanup = await operations.bounded(actor.cleanup({ allowForcedRedisRelease: true }));
      } catch (error) {
        const closure = Object.getOwnPropertyDescriptor(error, 'cleanup')?.value;
        const safe = {};
        for (const key of ['cleaned', 'runtimeAccessCleaned', 'closed', 'principalDeleted', 'retainedDisabled',
          'hardDisabled', 'reusableTombstone', 'requestFenceClosed']) {
          const value = closure && Object.getOwnPropertyDescriptor(closure, key)?.value;
          if (typeof value === 'boolean') safe[key] = value;
        }
        for (const key of ['forcedRedisSessionCount', 'operationLogSchemaCount', 'errorCount']) {
          const value = closure && Object.getOwnPropertyDescriptor(closure, key)?.value;
          if (Number.isSafeInteger(value) && value >= 0 && value <= 4096) safe[key] = value;
        }
        result.actorCleanupFailure = safe;
        persist('actor-cleanup-failure', { error: String(error?.stack ?? error), cleanup: safe });
        throw new Error('A112 owned actor cleanup failed; private cause and safe closure facts retained');
      }
      assert(result.actorCleanup.closed === true, 'A112 owned actor did not close');
      if (fixture) result.originalStateClosure = fixture.verifyAfterActorCleanup();
    }
  } catch (error) {
    recordCleanupFailure(error);
  }
  if (cleanupFailures.length) result.cleanupError = cleanupFailures.join('\n');
  result.fixture = fixture?.evidence() ?? null;
  result.finalOperationState = operations.state();
  result.orderNo = orderNo;
  result.noticeNo = noticeNo;
  result.seededOrderNos = seededOrderNos;
  result.finishedAt = new Date().toISOString();
  result.ok = !failure && result.fixtureCleanup?.ok === true && result.originalStateClosure?.ok === true;
  await writeFile(runResultPath, `${JSON.stringify(result, null, 2)}\n`);
  if (result.ok) await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    ok: result.ok,
    runId,
    runnerRunId: result.runnerRunId,
    runnerIdentity: result.runnerIdentity,
    resultPath: result.resultPath,
    quoteFixture,
    quoteCleanup: result.quoteCleanup,
    error: result.error ?? result.cleanupError ?? null,
    screenshots
  }, null, 2));
}
if (failure) throw failure;

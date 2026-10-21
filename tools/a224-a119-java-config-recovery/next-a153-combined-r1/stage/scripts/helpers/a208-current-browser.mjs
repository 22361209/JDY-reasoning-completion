import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, lstatSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createManualBrowserRuntime } from "./manual-browser-runtime.mjs";

const FRONTEND = "http://127.0.0.1:16280";
export const A208_VIEWPORTS = Object.freeze([{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]);
export const A208_ENTRIES = Object.freeze([
  ["sales-detail", "销售管理", "sales.order.read", "report"],
  ["sales-summary", "销售管理", "sales.order.read", "report"],
  ["sales-order-tracking", "销售管理", "sales.order.read", "report"],
  ["inventory-movement-detail", "库存管理", "inventory.stock.view", "report"],
  ["material-scrap-form", "生产管理", "production.document.read", "form"],
  ["material-scrap-summary", "生产管理", "production.document.read", "report"],
  ["receivable-detail", "应收应付", "finance.report.view", "report"],
  ["receivable-summary", "应收应付", "finance.report.view", "report"],
  ["payable-detail", "应收应付", "finance.report.view", "report"],
  ["payable-summary", "应收应付", "finance.report.view", "report"],
  ["numbering-rule-settings", "系统设置", "system.numbering_rule.manage", "numbering"]
].map(([entryId, module, permission, kind]) => Object.freeze({ entryId, module, permission, kind,
  contentTestId: kind === "report" ? `report-page-${entryId}` : kind === "numbering" ? "numbering-rule-settings-page" : entryId })));
export const A208_MONETARY_REPORTS = Object.freeze(A208_ENTRIES.filter(entry => entry.kind === "report"
  && !["inventory-movement-detail", "material-scrap-summary"].includes(entry.entryId)).map(entry => entry.entryId));
const currencies = ["CNY", "USD"];
const viewportName = viewport => `${viewport.width}x${viewport.height}`;
const isAdjustment = pathname => /^\/api\/inventory\/adjust(?:ment)?(?:s)?(?:\/|$)/i.test(pathname);

function isolatedOrigin(value) {
  const parsed = new URL(value);
  assert.equal(parsed.protocol, "http:", "A208 backend must use local HTTP");
  assert.equal(parsed.hostname, "127.0.0.1", "A208 backend must use exact IPv4 loopback");
  assert(parsed.port && !["8080", "5173"].includes(parsed.port), "A208 backend refuses main ports");
  assert.equal(value, parsed.origin, "A208 backend requires a canonical origin only");
  return parsed.origin;
}

/** Validate the raw request target before URL normalization can erase dot segments. */
export function resolveA208ProxyTarget(rawTarget, method, backendUrl, frontendOrigin = FRONTEND, upgrade = false, protocol = "") {
  const backend = isolatedOrigin(backendUrl);
  assert.equal(frontendOrigin, FRONTEND, "A208 assets must use the preflight-verified 5173 origin");
  assert(typeof rawTarget === "string" && rawTarget.startsWith("/") && !rawTarget.startsWith("//"), "origin-form request required");
  assert(!/[\\\u0000-\u0020\u007f#]/.test(rawTarget), "unsafe raw request target");
  const rawPath = rawTarget.split("?", 1)[0];
  assert(!/%(?:2e|2f|5c|25|00|0a|0d)/i.test(rawPath), "encoded path separator, dot or second encoding forbidden");
  let pathname;
  try { pathname = decodeURIComponent(rawPath); } catch { throw new Error("malformed path encoding"); }
  assert(!/[\\\u0000-\u001f\u007f%]/.test(pathname), "unsafe decoded path");
  assert(!pathname.split("/").some(segment => segment === "." || segment === ".."), "dot segments forbidden");
  assert(!pathname.includes("//") && !pathname.includes(";"), "ambiguous path forbidden");
  const api = pathname === "/api" || pathname.startsWith("/api/");
  assert(api || !/^\/api/i.test(pathname), "ambiguous API prefix forbidden");
  assert(!api || !pathname.includes(" "), "encoded spaces are allowed only in frontend asset paths");
  if (upgrade) {
    assert(!api && method === "GET" && pathname === "/" && protocol === "vite-hmr", "only root vite-hmr WebSocket allowed");
  } else if (!api) assert(["GET", "HEAD"].includes(method), "frontend assets are read-only");
  return { origin: api ? backend : FRONTEND, pathname, rawTarget, api, upgrade };
}

export function a208ProxyHeaders(headers, target) {
  const result = { ...headers };
  const nominated = String(headers.connection ?? "").split(",").map(item => item.trim().toLowerCase());
  for (const key of ["connection", "proxy-connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate", ...nominated]) delete result[key];
  result.host = new URL(target.origin).host;
  if (!target.api) {
    delete result.cookie;
    delete result.authorization;
  }
  if (target.upgrade) {
    result.connection = "Upgrade";
    result.upgrade = "websocket";
    result["sec-websocket-protocol"] = "vite-hmr";
  }
  return result;
}

const proxyErrorCodes = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EHOSTUNREACH",
  "ENETUNREACH", "ECONNABORTED", "ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_DESTROYED", "ERR_UPGRADE_RESPONSE"]);
const proxyMethods = new Set(["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]);
function proxyTrace(state, channel, target, method) {
  const requestId = state.transportRequestCount = (state.transportRequestCount ?? 0) + 1;
  state.upstreamDiagnostics ??= [];
  state.upstreamDiagnosticsDropped ??= 0;
  let sequence = 0, phase = "request", localClose = null, eventsDropped = 0;
  const events = [];
  const event = name => {
    const item = { sequence: ++sequence, event: name };
    if (events.length === 16) { events.shift(); eventsDropped++; }
    events.push(item);
    return item.sequence;
  };
  event("request-created");
  return {
    step(name, nextPhase = phase) { phase = nextPhase; event(name); },
    localClose(reason) {
      const order = event(reason);
      localClose ??= { reason, sequence: order };
    },
    fail(error, kind) {
      event(kind);
      // Diagnostic truncation never changes the strict error count. A local
      // close marker is evidence only; this phase does not excuse cancellation.
      state.upstreamErrors += 1;
      if (state.upstreamDiagnostics.length === 128) { state.upstreamDiagnosticsDropped++; return; }
      state.upstreamDiagnostics.push({ requestId, channel, target: target.api ? "api" : "asset",
        method: proxyMethods.has(method) ? method : "OTHER",
        pathname: target.pathname.split(/[?#]/, 1)[0].slice(0, 160),
        errorCode: proxyErrorCodes.has(error?.code) ? error.code : "UNKNOWN",
        phase, proxyClosing: state.proxyClosing === true, localClose: localClose && { ...localClose }, events: events.map(item => ({ ...item })), eventsDropped });
    }
  };
}

/** Wait for real close events, including outbound objects server.close cannot observe. */
export function createA208TransportTracker() {
  const pending = new Map();
  const seen = new WeakSet();
  const socketTraces = new WeakMap();
  const observedSockets = new WeakSet();
  let observed = 0, closed = 0;
  function track(stream, kind) {
      assert(["http-request", "http-response", "http-socket", "hmr-request", "hmr-response", "hmr-socket"].includes(kind));
      if (seen.has(stream)) return;
      seen.add(stream);
      observed++;
      let resolveClosed;
      const completion = new Promise(resolve => { resolveClosed = resolve; });
      pending.set(stream, { kind, completion });
      stream.once("close", () => { if (pending.delete(stream)) { closed++; resolveClosed(); } });
  }
  return {
    track,
    observeSocket(socket, kind, trace) {
      track(socket, kind);
      if (pending.has(socket)) pending.get(socket).kind = kind;
      socketTraces.set(socket, { trace, kind });
      if (!observedSockets.has(socket)) {
        observedSockets.add(socket);
        socket.on("error", error => {
          const current = socketTraces.get(socket);
          current.trace.fail(error, current.kind === "hmr-socket" ? "upstream-socket-error" : "connection-error");
        });
        socket.on("close", () => socketTraces.get(socket)?.trace.step("connection-close"));
      }
    },
    snapshot() {
      return { observed, closed, pending: pending.size,
        pendingKinds: [...pending.values()].reduce((counts, item) => ({ ...counts, [item.kind]: (counts[item.kind] ?? 0) + 1 }), {}) };
    },
    async waitClosed(timeoutMs = 35_000) {
      let timer;
      try {
        await Promise.race([
          Promise.all([...pending.values()].map(item => item.completion)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("A208 outbound transport closure unproven")), timeoutMs); })
        ]);
        assert.equal(pending.size, 0, "A208 new outbound transport appeared during closure");
      } finally { clearTimeout(timer); }
    }
  };
}

/** A transport injection exists only for the socket-free proxy contract tests. */
export function createA208ProxyHandler({ backendUrl, frontendOrigin = FRONTEND, state, request = http.request, tracker = createA208TransportTracker() }) {
  isolatedOrigin(backendUrl);
  assert.equal(frontendOrigin, FRONTEND);
  return (incoming, outgoing) => {
    let target;
    try {
      target = resolveA208ProxyTarget(incoming.url, incoming.method, backendUrl, frontendOrigin);
      assert((state.apiRequests+state.assetRequests)<12000,"A153_PROXY_REQUEST_BUDGET");
      if (isAdjustment(target.pathname)) {
        state.adjustmentRequests += 1;
        throw new Error("A208 inventory adjustment request forbidden");
      }
    } catch {
      state.rejectedRequests += 1;
      outgoing.writeHead(400, { "Content-Type": "text/plain" });
      outgoing.end("A208 proxy rejected request");
      return;
    }
    const trace = proxyTrace(state, "http", target, incoming.method);
    let upstreamResponse, downstreamClosed = false, draining = false;
    const drainResponse = () => {
      if (!upstreamResponse || upstreamResponse.readableEnded || draining) return;
      // A closed browser response does not cancel or roll back a submitted API
      // operation. Consume the backend response so its real end/close can arrive.
      draining = true;
      state.responseDrainsStarted = (state.responseDrainsStarted ?? 0) + 1;
      trace.step("response-drain-start", "response-draining");
      upstreamResponse.unpipe(outgoing);
      upstreamResponse.resume();
    };
    state[target.api ? "apiRequests" : "assetRequests"] += 1;
    const upstream = request(target.origin, { path: target.rawTarget, method: incoming.method,
      headers: a208ProxyHeaders(incoming.headers, target) }, response => {
      upstreamResponse = response;
      tracker?.track(response, "http-response");
      trace.step("response-headers", "response");
      response.on("aborted", () => trace.fail({ code: "ERR_STREAM_PREMATURE_CLOSE" }, "response-aborted"));
      response.on("error", error => trace.fail(error, "response-error"));
      response.on("end", () => {
        if (draining) state.responseDrainsCompleted = (state.responseDrainsCompleted ?? 0) + 1;
        trace.step("response-end", "response-ended");
      });
      response.on("close", () => trace.step("response-close", "response-closed"));
      if (downstreamClosed || outgoing.destroyed || outgoing.writableEnded) {
        drainResponse();
        return;
      }
      const headers = { ...response.headers };
      for (const key of ["connection", "keep-alive", "transfer-encoding", "upgrade"]) delete headers[key];
      if (!target.api) delete headers["set-cookie"];
      outgoing.writeHead(response.statusCode, headers);
      response.pipe(outgoing);
    });
    tracker?.track(upstream, "http-request");
    upstream.on("socket", socket => {
      tracker.observeSocket(socket, "http-socket", trace);
      trace.step("connection-assigned");
    });
    upstream.setTimeout(30_000, () => {
      trace.localClose("upstream-timeout");
      upstream.destroy(Object.assign(new Error("A208 upstream timeout"), { code: "ETIMEDOUT" }));
    });
    upstream.on("error", error => {
      trace.fail(error, "request-error");
      if (!outgoing.writableEnded && !outgoing.destroyed) {
        if (!outgoing.headersSent) outgoing.writeHead(502, { "Content-Type": "text/plain" });
        outgoing.end("A208 upstream request failed");
      }
    });
    upstream.on("close", () => trace.step("request-close"));
    incoming.on("aborted", () => { trace.localClose("client-aborted"); upstream.destroy(); });
    outgoing.on("close", () => {
      downstreamClosed = true;
      trace.step("downstream-close");
      if (!outgoing.writableFinished) drainResponse();
    });
    incoming.pipe(upstream);
  };
}

export function createA208UpgradeHandler({ backendUrl, frontendOrigin = FRONTEND, state, sockets, request = http.request, tracker = createA208TransportTracker() }) {
  isolatedOrigin(backendUrl);
  assert.equal(frontendOrigin, FRONTEND);
  return (incoming, socket, head) => {
    let target;
    try {
      target = resolveA208ProxyTarget(incoming.url, incoming.method, backendUrl, frontendOrigin, true, incoming.headers["sec-websocket-protocol"]);
    } catch {
      state.rejectedRequests += 1;
      socket.destroy();
      return;
    }
    const trace = proxyTrace(state, "hmr", target, "GET");
    const upstream = request(target.origin, { path: target.rawTarget, method: "GET", headers: a208ProxyHeaders(incoming.headers, target) });
    tracker?.track(upstream, "hmr-request");
    upstream.on("socket", connection => { tracker.observeSocket(connection, "hmr-socket", trace); trace.step("connection-assigned"); });
    socket.on("close", () => trace.step("client-socket-close"));
    upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
      trace.step("upgrade-accepted", "upgraded");
      state.hmrConnections += 1;
      tracker.observeSocket(upstreamSocket, "hmr-socket", trace);
      sockets.add(upstreamSocket);
      upstreamSocket.on("close", () => { sockets.delete(upstreamSocket); trace.step("upstream-socket-close", "socket-closed"); });
      const headers = Object.entries(response.headers).filter(([key]) => key !== "set-cookie").map(([key, value]) => `${key}: ${value}`).join("\r\n");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers}\r\n\r\n`);
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) upstreamSocket.write(head);
      socket.pipe(upstreamSocket).pipe(socket);
      socket.on("error", () => { trace.localClose("client-socket-error"); upstreamSocket.destroy(); });
      upstreamSocket.on("error", () => socket.destroy());
      socket.on("close", () => { trace.localClose("client-socket-closed"); upstreamSocket.destroy(); });
    });
    upstream.on("response", response => {
      tracker?.track(response, "hmr-response");
      trace.step("upgrade-response", "handshake-rejected");
      trace.fail({ code: "ERR_UPGRADE_RESPONSE" }, "non-upgrade-response");
      response.on("error", error => trace.fail(error, "handshake-response-error"));
      trace.localClose("rejected-handshake-close");
      response.destroy();
      upstream.destroy();
      socket.destroy();
    });
    upstream.on("error", error => { trace.fail(error, "handshake-error"); socket.destroy(); });
    upstream.on("close", () => trace.step("request-close"));
    upstream.end();
  };
}

export async function startA153Proxy(backendUrl, frontendOrigin) {
  const state = { apiRequests: 0, assetRequests: 0, rejectedRequests: 0, adjustmentRequests: 0, upstreamErrors: 0, hmrConnections: 0 };
  const tracker = createA208TransportTracker();
  // Preserve the runtime's connection-reuse settings while keeping cleanup
  // ownership confined to this proxy rather than destroying globalAgent.
  const agent = new http.Agent({ ...http.globalAgent.options, maxSockets: 32,
    maxFreeSockets: 8, maxTotalSockets: 32,
    scheduling: http.globalAgent.scheduling });
  const request = (origin, options, callback) => http.request(origin, { ...options, agent }, callback);
  const server = http.createServer(createA208ProxyHandler({ backendUrl, frontendOrigin, state, tracker, request }));
  server.maxConnections=32;server.requestTimeout=30000;server.headersTimeout=10000;
  const sockets = new Set();
  server.on("connection", socket => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  server.on("upgrade", createA208UpgradeHandler({ backendUrl, frontendOrigin, state, sockets, tracker, request }));
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen({port:16281,host:"127.0.0.1",exclusive:true}, resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert(!["8080", "5173", new URL(backendUrl).port].includes(new URL(origin).port));
  let closing;
  return { origin, state, close: () => closing ??= (async () => {
    state.proxyClosing = true;
    try {
      const completed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      for (const socket of sockets) socket.destroy();
      agent.destroy();
      await completed;
      assert.equal(server.listening, false);
      await tracker.waitClosed();
    } finally { state.transportClosure = tracker.snapshot(); }
  })() };
}

const numericFields = new Set(["lineNo", "sourceLineNo", "remainingDeliveryDays", "qty", "unitPrice", "amount", "taxAmount", "priceTaxTotal", "openingBalance", "occurrenceAmount", "settledAmount", "returnOffsetAmount", "pendingRefundAmount", "periodNetAmount", "closingBalance", "balanceDelta", "orderQty", "noticeQty", "directOutQty", "executedQty", "shippedQty", "returnedQty", "netDeliveredQty", "unexecutedQty", "executedUnshippedQty", "legacyShippedCounter", "inboundQty", "outboundQty", "qtyOnHandAfter", "scrapQty"]);
export function a208ExactDecimal(value) {
  assert(typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value), "decimal must be a non-exponent exact string");
  let [whole, fraction = ""] = value.split(".");
  const negative = whole.startsWith("-");
  whole = whole.replace(/^-/, "").replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  const absolute = `${whole}${fraction ? `.${fraction}` : ""}`;
  return negative && absolute !== "0" ? `-${absolute}` : absolute;
}
function scalar(value, key, csv = false) {
  if (value === null || value === undefined || (csv && value === "")) return null;
  if (numericFields.has(key)) return a208ExactDecimal(String(value));
  return String(value);
}
function signature(row, keys, csv = false) {
  return JSON.stringify(keys.map(key => scalar(row[key], key, csv)));
}
/** Compare the independent expected projection, without copying response values into it. */
export function assertA208OracleRows(actual, expected, label, { csv = false } = {}) {
  assert(Array.isArray(actual) && Array.isArray(expected), `${label}: rows required`);
  assert.equal(actual.length, expected.length, `${label}: row count`);
  if (!expected.length) return;
  const keys = Object.keys(expected[0]).sort();
  assert(expected.every(row => JSON.stringify(Object.keys(row).sort()) === JSON.stringify(keys)), `${label}: inconsistent expected projection`);
  for (const row of actual) for (const key of keys) {
    assert(Object.hasOwn(row, key), `${label}: missing ${key}`);
    if (!csv && numericFields.has(key) && !["lineNo", "sourceLineNo", "remainingDeliveryDays"].includes(key) && row[key] !== null) {
      assert.equal(typeof row[key], "string", `${label}: ${key} must remain an exact decimal string`);
    }
  }
  const expectedValues = expected.map(row => signature(row, keys, csv)).sort();
  const actualValues = actual.map(row => signature(row, keys, csv)).sort();
  assert.deepEqual(actualValues, expectedValues, `${label}: independent fixture oracle mismatch`);
}

export function parseA208Csv(contents) {
  assert(contents.startsWith("\ufeff"), "ReportCsvWriter CSV must include UTF-8 BOM");
  const source = contents.slice(1);
  const rows = [];
  let row = [], cell = "", quoted = false, afterQuote = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') { cell += '"'; index += 1; }
      else if (character === '"') { quoted = false; afterQuote = true; }
      else cell += character;
      continue;
    }
    if (character === '"') { assert(cell === "" && !afterQuote, "invalid CSV quote"); quoted = true; }
    else if (character === ",") { row.push(cell); cell = ""; afterQuote = false; }
    else if (character === "\r" && source[index + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; afterQuote = false; index += 1; }
    else { assert(!afterQuote && character !== "\n" && character !== "\r", "invalid CSV record"); cell += character; }
  }
  assert(!quoted && !afterQuote && !cell && !row.length, "CSV must finish with CRLF and closed cells");
  return rows;
}

const defaultSort = { "sales-detail": ["billDate", "desc"], "sales-summary": ["rowKey", "asc"], "sales-order-tracking": ["billDate", "desc"], "inventory-movement-detail": ["businessDate", "desc"], "material-scrap-summary": ["workshopCode", "asc"], "receivable-detail": ["businessDate", "desc"], "payable-detail": ["businessDate", "desc"], "receivable-summary": ["partyCode", "asc"], "payable-summary": ["partyCode", "asc"] };
function reportUrl(reportKey, query, pageSize = 20, page = 1, exporting = false) {
  const [sortField, sortOrder] = defaultSort[reportKey];
  const parameters = new URLSearchParams(Object.entries({ sortField, sortOrder, ...(reportKey === "sales-summary" ? { dimension: "CUSTOMER" } : {}), ...query, page, pageSize }).filter(([, value]) => value !== null && value !== undefined && value !== "").map(([key, value]) => [key, String(value)]));
  return `/api/reports/${reportKey}${exporting ? "/export.csv" : ""}?${parameters}`;
}
async function apiJson(context, origin, pathname) {
  const response = await context.request.get(`${origin}${pathname}`, { maxRedirects: 0 });
  assert.equal(response.status(), 200, `A208 GET ${pathname.split("?")[0]}`);
  return response.json();
}
async function openEntry(page, entry, query = false) {
  // App intentionally suppresses module hover for 250 ms after entry navigation.
  await page.waitForTimeout(275);
  await page.getByTestId(`module-${entry.module}`).hover();
  await page.getByTestId(`${query ? "query" : "entry"}-${entry.entryId}`).click();
  if (!query) await page.getByTestId(entry.contentTestId).waitFor({ state: "visible" });
}
async function fillQuery(page, query) {
  if (!(await page.getByTestId("report-date-from").isVisible())) await page.getByTestId("report-filter-toggle").click();
  for (const [key, value] of Object.entries(query)) {
    const testId = ({ dateFrom: "report-date-from", dateTo: "report-date-to", keyword: "report-keyword" })[key] ?? `report-filter-${key}`;
    const input = page.getByTestId(testId);
    if (await input.evaluate(node => node.tagName === "SELECT")) await input.selectOption(String(value));
    else await input.fill(String(value));
  }
}
/** Observe both branches immediately, including an action that fails before its event. */
export async function awaitA208Action(waitForResult, action) {
  const pending = waitForResult();
  const [result] = await Promise.all([pending, Promise.resolve().then(action)]);
  return result;
}
async function reportAction(page, reportKey, action, { pageNumber, pageSize, currency } = {}) {
  const response = await awaitA208Action(() => page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === `/api/reports/${reportKey}` && response.request().method() === "GET"
      && (pageNumber === undefined || url.searchParams.get("page") === String(pageNumber))
      && (pageSize === undefined || url.searchParams.get("pageSize") === String(pageSize))
      && (currency === undefined || url.searchParams.get("currency") === currency);
  }), action);
  assert.equal(response.status(), 200, `${reportKey}: real browser report response`);
  const data = await response.json();
  await page.waitForFunction(id => {
    const root = document.querySelector(`[data-testid="report-page-${id}"]`);
    return root && root.querySelector('[data-testid="report-query"]')?.disabled === false;
  }, reportKey);
  return data;
}
const translated = {
  postingAction: { AUDIT: "审核过账", REVERSE: "反审核", RED_AUDIT: "红字审核", RED_REVERSE: "红字反审核", RESERVE: "预留", RELEASE: "释放" },
  traceQuality: { EXACT: "精确到行", CONTROLLED: "受控来源", HEADER_ONLY: "仅源单头", LEGACY: "历史流水" },
  eventType: { AR_FACT: "应收发生", RECEIPT_ALLOCATION: "收款核销", RETURN_ALLOCATION: "退货冲减", AP_FACT: "应付发生", PAYMENT_ALLOCATION: "付款核销" }
};
function displayCell(row, key) {
  const value = row[key];
  if (key === "qtyOnHandAfter" && (value === null || value === "")) return "历史结存不可精确还原";
  return translated[key]?.[value] ?? (value === null || value === undefined || value === "" ? "—" : String(value));
}
async function inspectRows(page, reportKey, response) {
  const root = page.getByTestId(`report-page-${reportKey}`);
  const columns = await root.locator('[data-testid^="report-resize-"]').evaluateAll(nodes => nodes.map(node => node.dataset.testid.slice("report-resize-".length)));
  assert(columns.length > 0 && new Set(columns).size === columns.length, `${reportKey}: real columns missing`);
  for (const row of response.rows) for (const key of columns) assert(Object.hasOwn(row, key), `${reportKey}: API lacks visible column ${key}`);
  const expected = response.rows.map(row => columns.map(key => displayCell(row, key)));
  await page.waitForFunction(({ reportKey: id, expected }) => {
    const root = document.querySelector(`[data-testid="report-page-${id}"]`);
    const rows = [...root.querySelectorAll('[data-testid="report-result-table"] .table-core-body-wrapper tbody tr')].map(row => [...row.querySelectorAll("td")].map(cell => cell.getAttribute("title")));
    return JSON.stringify(rows) === JSON.stringify(expected);
  }, { reportKey, expected });
  const actual = await root.locator('[data-testid="report-result-table"] .table-core-body-wrapper tbody tr').evaluateAll(nodes => nodes.map(row => [...row.querySelectorAll("td")].map(cell => cell.getAttribute("title"))));
  assert.deepEqual(actual, expected, `${reportKey}: visible exact API strings`);
  return { columns, rows: actual };
}
async function inspectTotals(page, reportKey, totals, columns) {
  const actual = [];
  const root = page.getByTestId(`report-page-${reportKey}`);
  for (;;) {
    actual.push(...await root.locator(".report-total-row").evaluateAll(nodes => nodes.map(row => [...row.querySelectorAll("td")].map(cell => cell.getAttribute("title")))));
    const next = root.getByTestId("report-total-next");
    if (!(await next.count()) || !(await next.isEnabled())) break;
    const previous = await root.getByTestId("report-total-pagination").textContent();
    await next.click();
    await page.waitForFunction(previous => document.querySelector('[data-testid="report-total-pagination"]')?.textContent.trim() !== previous.trim(), previous);
  }
  const expected = totals.map(total => columns.map((key, index) => Object.hasOwn(total, key) ? displayCell(total, key) : index === 0 ? "服务端合计" : ""));
  assert.deepEqual(actual, expected, `${reportKey}: visible server totals including total pagination`);
  return actual;
}
async function downloadCsv(page, oracle, reportKey, cleanup) {
  assert(cleanup.downloads.length<28,"A153_DOWNLOAD_BUDGET");
  const download = await awaitA208Action(() => page.waitForEvent("download"), () => page.getByTestId("report-export").click());
  const downloadPath = await download.path();
  assert(downloadPath && path.isAbsolute(downloadPath), "real download path required");
  const metadata = lstatSync(downloadPath);
  assert(metadata.isFile() && !metadata.isSymbolicLink(), "download must be a regular owned file");
  const record = { path: downloadPath, deleted: false };
  cleanup.downloads.push(record);
  try {
    const stream = await download.createReadStream();
    assert(stream, "real download stream required");
    const chunks = [];
    let downloadBytes=0;for await (const chunk of stream) {downloadBytes+=chunk.length;assert(downloadBytes<=8*1024*1024,"A153_DOWNLOAD_BYTE_BUDGET");chunks.push(chunk);}
    const bytes = Buffer.concat(chunks);
    const rows = parseA208Csv(bytes.toString("utf8"));
    assert.deepEqual(rows.shift(), oracle.csvColumns.map(column => column.title), `${reportKey}: CSV column titles`);
    assert(rows.every(row => row.length === oracle.csvColumns.length), `${reportKey}: CSV column width`);
    const actual = rows.map(row => Object.fromEntries(oracle.csvColumns.map((column, index) => [column.key, row[index].replace(/^\t/, "")])));
    const expected = oracle.rows.map(row => Object.fromEntries(oracle.csvColumns.map(column => [column.key, row[column.key]])));
    assertA208OracleRows(actual, expected, `${reportKey}: CSV`, { csv: true });
    return { fileName: download.suggestedFilename(), bytes: bytes.length, columns: oracle.csvColumns, rows: actual, total: actual.length, oracleMatched: true };
  } finally {
    await download.delete();
    record.deleted = !existsSync(downloadPath);
    assert(record.deleted, "download removal must be observed");
  }
}

async function exerciseReport(page, context, origin, reportKey, query, oracle, cleanup, { csv = true, paginate = true } = {}) {
  assert.equal(oracle.total, oracle.rows.length, `${reportKey}: oracle total`);
  if (paginate) assert.equal(oracle.total, 21, `${reportKey}: pagination fixture must contain exactly 21 rows`);
  await fillQuery(page, query);
  const size = paginate ? 20 : 100;
  if ((await page.getByTestId("report-page-size").inputValue()) !== String(size)) {
    await reportAction(page, reportKey, () => page.getByTestId("report-page-size").selectOption(String(size)), { pageNumber: 1, pageSize: size });
  }
  const first = await reportAction(page, reportKey, () => page.getByTestId("report-query").click(), { pageNumber: 1, pageSize: size, currency: query.currency });
  assert.equal(first.total, oracle.total, `${reportKey}: UI response total`);
  assertA208OracleRows(first.totals, oracle.totals, `${reportKey}: totals`);
  const firstBrowser = await inspectRows(page, reportKey, first);
  const totalCells = await inspectTotals(page, reportKey, first.totals, firstBrowser.columns);
  const rows = [...first.rows], browserRows = [...firstBrowser.rows], pages = [first.rows.length];
  if (paginate) {
    assert.equal(first.rows.length, 20, `${reportKey}: first UI page`);
    const second = await reportAction(page, reportKey, () => page.getByTestId("report-next-page").click(), { pageNumber: 2, pageSize: 20, currency: query.currency });
    assert.equal(second.page, 2);
    assert.equal(second.rows.length, 1, `${reportKey}: second UI page`);
    assert.equal(second.total, oracle.total);
    assertA208OracleRows(second.totals, oracle.totals, `${reportKey}: second page totals`);
    const secondBrowser = await inspectRows(page, reportKey, second);
    rows.push(...second.rows); browserRows.push(...secondBrowser.rows); pages.push(second.rows.length);
    assert.equal(await page.getByTestId("report-next-page").isEnabled(), false, `${reportKey}: no third page`);
  }
  assertA208OracleRows(rows, oracle.rows, `${reportKey}: UI complete row set`);
  const independent = await apiJson(context, origin, reportUrl(reportKey, query, 100));
  assert.equal(independent.total, oracle.total);
  assertA208OracleRows(independent.rows, oracle.rows, `${reportKey}: independent API rows`);
  assertA208OracleRows(independent.totals, oracle.totals, `${reportKey}: independent API totals`);
  const result = { query, api: { rows: independent.rows, totals: independent.totals, total: independent.total }, browser: { columns: firstBrowser.columns, rows: browserRows, totals: totalCells, total: rows.length, pages }, oracleMatched: true };
  if (csv) result.csv = await downloadCsv(page, oracle, reportKey, cleanup);
  if (paginate) {
    const restored = await reportAction(page, reportKey, () => page.getByTestId("report-prev-page").click(), { pageNumber: 1, pageSize: 20, currency: query.currency });
    await inspectRows(page, reportKey, restored);
  }
  return result;
}

async function captureRoute(page, entry, viewport, screenshots) {
  const root = page.getByTestId(entry.contentTestId);
  await root.waitFor({ state: "visible" });
  const overflow = await root.evaluate(node => ({ document: { clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth, clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight }, activeEntry: { testId: node.dataset.testid, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth }, visible: node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0 }));
  assert(overflow.visible, `${entry.entryId}: page is not visible`);
  assert(overflow.document.scrollWidth <= overflow.document.clientWidth + 1, `${entry.entryId}: document horizontal overflow`);
  const name = `${entry.entryId}-${viewportName(viewport)}.png`;
  const bytes = await page.screenshot({ type: "png", fullPage: false, animations: "disabled" });
  assert.equal(bytes.readUInt32BE(16), viewport.width);
  assert.equal(bytes.readUInt32BE(20), viewport.height);
  screenshots.push({ name, ...viewport, bytes });
  return { ...entry, screenshot: name, passed: true, overflow };
}

async function inspectSourceForm(page, target) {
  const form = target.formTestId ? page.getByTestId(target.formTestId) : page.locator(target.formSelector);
  await form.waitFor({ state: "visible" });
  assert.equal(await form.count(), 1, "source form must resolve to exactly one real visible container");
  const billInput = page.getByTestId(target.billNoTestId);
  await page.waitForFunction(({ testId, billNo }) => {
    const node = document.querySelector(`[data-testid="${testId}"]`);
    return node && ("value" in node ? node.value : node.textContent.trim()) === billNo;
  }, { testId: target.billNoTestId, billNo: target.sourceBillNo });
  const observedBillNo = await billInput.evaluate(node => "value" in node ? node.value : node.textContent.trim());
  assert.equal(observedBillNo, target.sourceBillNo);
  return { formTestId: target.formTestId ?? null, formSelector: target.formSelector ?? null, billNoTestId: target.billNoTestId, expectedBillNo: target.sourceBillNo, observedBillNo };
}
async function openScrapSource(page, target) {
  const entry = A208_ENTRIES.find(item => item.entryId === "material-scrap-form");
  await openEntry(page, entry, true);
  await page.getByTestId("list-keyword").fill(target.sourceBillNo);
  await page.getByTestId("list-keyword").press("Enter");
  await page.getByTestId(`open-document-${target.sourceBillNo}`).click();
  return inspectSourceForm(page, target);
}
function stableRule(rule) {
  return Object.fromEntries(["documentType", "typeCode", "label", "prefix", "width", "lastNumber", "enabled"].map(key => [key, key === "lastNumber" ? String(rule[key]) : rule[key]]));
}
async function numbering(page, context, origin, target) {
  const beforeRegistry = await apiJson(context, origin, "/api/numbering/rules");
  const actualRules = beforeRegistry.rules;
  assert(Array.isArray(actualRules));
  assert.deepEqual(actualRules.map(stableRule).sort((a, b) => a.documentType.localeCompare(b.documentType)), target.expectedRules.map(stableRule).sort((a, b) => a.documentType.localeCompare(b.documentType)), "current numbering registry matches independent source-derived fixture");
  const documentType = target.mutation.documentType;
  const before = actualRules.find(rule => rule.documentType === documentType);
  assert(before && /^\d+$/.test(String(before.version)));
  // The independently fetched registry may finish before the component's own
  // request. A visible page shell does not attest that its rows have rendered.
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-testid="numbering-rule-settings-page"]');
    const refresh = root?.querySelector('[data-testid="numbering-refresh"]');
    return refresh?.disabled === false && !root.querySelector('[data-testid="numbering-empty"]');
  });
  const editButtons = await page.locator('[data-testid^="numbering-edit-"]').evaluateAll(nodes => nodes.map(node => node.dataset.testid).filter(id => !["numbering-edit-prefix", "numbering-edit-width", "numbering-edit-last", "numbering-edit-enabled"].includes(id)));
  assert.deepEqual(editButtons.sort(), actualRules.map(rule => `numbering-edit-${rule.documentType}`).sort(), "UI current numbering registry exact set");
  async function save(values) {
    await page.getByTestId(`numbering-edit-${documentType}`).click();
    await page.getByTestId("numbering-edit-prefix").fill(values.prefix);
    await page.getByTestId("numbering-edit-width").fill(String(values.width));
    await page.getByTestId("numbering-edit-last").fill(String(values.lastNumber));
    await page.getByTestId("numbering-edit-enabled").setChecked(values.enabled);
    await page.getByTestId("numbering-save-selected").click();
    const response = await awaitA208Action(
      () => page.waitForResponse(response => new URL(response.url()).pathname === `/api/numbering/rules/${documentType}` && response.request().method() === "PUT"),
      () => page.getByTestId("numbering-confirm-accept").click()
    );
    assert.equal(response.status(), 200, "numbering real UI save");
    const result = await response.json();
    assert(result.rule);
    const registry = await apiJson(context, origin, "/api/numbering/rules");
    const persisted = registry.rules.find(rule => rule.documentType === documentType);
    assert.deepEqual(stableRule(persisted), stableRule({ ...before, ...values }));
    assert.equal(String(persisted.version), String(result.rule.version));
    await page.waitForFunction(() => document.querySelector('[data-testid="numbering-message"]')?.textContent.includes("已保存"));
    return persisted;
  }
  const changed = await save(target.mutation.after);
  assert.equal(BigInt(changed.version), BigInt(before.version) + 1n);
  const restored = await save(before);
  assert.equal(BigInt(restored.version), BigInt(changed.version) + 1n);
  assert.deepEqual(stableRule(restored), stableRule(before));
  await page.getByTestId("numbering-close-editor").click();
  return { expectedDocumentTypes: target.expectedRules.map(rule => rule.documentType).sort(), observedDocumentTypes: actualRules.map(rule => rule.documentType).sort(), documentType, before, changed, restored, restoredValues: true, versionAdvanced: true };
}

async function switchTenant(page, context, origin, account) {
  await page.locator(".tenant-switcher > summary").click();
  await page.getByTestId(`tenant-switch-${account.code}`).click();
  await page.getByTestId("content-area").waitFor({ state: "visible" });
  await page.waitForFunction(async expected => {
    const response = await fetch("/api/system/session");
    if (!response.ok) return false;
    const session = await response.json();
    return session.authenticated && session.tenant?.code === expected.code && session.tenant?.schemaName === expected.schema;
  }, account);
  const session = await apiJson(context, origin, "/api/system/session");
  assert.equal(session.tenant.code, account.code);
  assert.equal(session.tenant.schemaName, account.schema);
  return { code: session.tenant.code, schema: session.tenant.schemaName };
}

async function permissionApi(contexts, origin, fixture, evidence) {
  const cases = [];
  for (const entry of A208_ENTRIES.filter(item => item.kind === "report")) {
    const query = entry.entryId === "inventory-movement-detail" ? fixture.targets.inventory.query : entry.entryId === "material-scrap-summary" ? fixture.targets.scrap.query : { ...fixture.query, currency: "CNY" };
    for (const [role, kind, expected] of [["admin", "query", 200], ["low", "query", 403], ["anonymous", "query", 401], ["low", "export", 403], ["anonymous", "export", 401]]) {
      cases.push({ caseId: `${entry.entryId}:${role}:${kind}`, entryId: entry.entryId, role, kind, expected, pathname: reportUrl(entry.entryId, query, 20, 1, kind === "export") });
    }
  }
  for (const [role, expected] of [["admin", 200], ["low", 403], ["anonymous", 401]]) cases.push({ caseId: `numbering-rule-settings:${role}:registry`, entryId: "numbering-rule-settings", role, kind: "registry", expected, pathname: "/api/numbering/rules" });
  for (const [role, expected] of [["low", 403], ["anonymous", 401]]) cases.push({ caseId: `material-scrap-form:${role}:detail`, entryId: "material-scrap-form", role, kind: "detail", expected, pathname: fixture.targets.scrap.apiPath });
  for (const test of cases) {
    const response = await contexts[test.role].request.get(`${origin}${test.pathname}`, { maxRedirects: 0 });
    const actual = response.status();
    assert.equal(actual, test.expected, `A208 permission ${test.caseId}`);
    evidence.permissions.api.push({ ...test, actual });
  }
  assert.equal(cases.length, 50);
}

function profiles() {
  return new Set(readdirSync(os.tmpdir()).filter(name => name.startsWith("playwright_chromiumdev_profile-")).map(name => path.join(os.tmpdir(), name)));
}

/** Prove logout through the live session endpoint before disposing of its context. */
export async function logoutA208BrowserSession({ context, origin, role, viewport, username, cleanup, action }) {
  const viewportId = viewportName(viewport);
  const existing = cleanup.logouts.find(record => record.role === role && record.viewport === viewportId);
  if (existing) {
    assert.equal(existing.authenticated, false, "only a verified logout may be reused");
    return existing;
  }
  const before = await apiJson(context, origin, "/api/system/session");
  assert.equal(typeof before.authenticated, "boolean", "logout requires an actual session state");
  let status = null;
  if (before.authenticated) {
    assert.equal(before.user?.username, username, "refusing logout of an unexpected browser identity");
  const response = action ? await action() : await context.request.post("/api/system/logout", { maxRedirects: 0 });
    status = response.status();
    assert(status >= 200 && status < 300, `A208 browser logout failed ${status}`);
  }
  const afterResponse = await context.request.get(`${origin}/api/system/session`, { maxRedirects: 0 });
  const sessionStatus = afterResponse.status();
  assert.equal(sessionStatus, 200, "A208 logout session verification failed");
  const after = await afterResponse.json();
  assert.equal(after.authenticated, false, "A208 logout left an authenticated server session");
  const record = { role, viewport: viewportId, authenticated: after.authenticated, status, sessionStatus,
    wasAuthenticated: before.authenticated, via: action ? "browser" : "cleanup-api" };
  cleanup.logouts.push(record);
  return record;
}

export async function closeA208BrowserContexts({ contexts, sessions, origin, cleanup }) {
  const errors = [];
  for (const context of contexts) {
    const session = sessions.get(context);
    if (session) {
      try { await logoutA208BrowserSession({ context, origin, cleanup, ...session }); }
      catch (error) { errors.push(error); }
    }
    try { await context.close(); cleanup.contextsClosed += 1; }
    catch (error) { errors.push(error); }
  }
  return errors;
}

/** Capture only transport metadata; retain the original navigation failure and timeout. */
export async function navigateA208Page({ page, origin, role, viewport, navigationDiagnostics, now = () => new Date().toISOString() }) {
  assert(navigationDiagnostics.length < A208_VIEWPORTS.length * 3, "unexpected A208 initial navigation count");
  const record = { role, viewport: viewportName(viewport), startedAt: now(), firstDocumentResponse: null,
    domContentLoadedAt: null, gotoResponseStatus: null, completedAt: null, failedAt: null,
    pendingRequestCount: 0, pendingRequests: [], pendingRequestsTruncated: false };
  navigationDiagnostics.push(record);
  const pending = new Map();
  const requestMetadata = request => {
    const url = new URL(request.url());
    return { origin: url.origin, pathname: url.pathname, method: request.method() };
  };
  const onRequest = request => pending.set(request, requestMetadata(request));
  const onRequestDone = request => pending.delete(request);
  const onResponse = response => {
    const request = response.request();
    if (record.firstDocumentResponse === null && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const { origin: responseOrigin, pathname } = requestMetadata(request);
      record.firstDocumentResponse = { receivedAt: now(), status: response.status(), origin: responseOrigin, pathname };
    }
  };
  const onDomContentLoaded = () => { record.domContentLoadedAt ??= now(); };
  const listeners = [["request", onRequest], ["requestfinished", onRequestDone], ["requestfailed", onRequestDone],
    ["response", onResponse], ["domcontentloaded", onDomContentLoaded]];
  for (const [event, listener] of listeners) page.on(event, listener);
  try {
    const response = await page.goto(origin, { waitUntil: "domcontentloaded" });
    record.gotoResponseStatus = response?.status() ?? null;
    record.completedAt = now();
    return response;
  } catch (error) {
    record.failedAt = now();
    record.pendingRequestCount = pending.size;
    record.pendingRequests = [...pending.values()].slice(0, 64);
    record.pendingRequestsTruncated = pending.size > record.pendingRequests.length;
    throw error;
  } finally {
    for (const [event, listener] of listeners) page.off(event, listener);
  }
}

/** Own the manual contexts and proxy before any browser construction can fail. */
export async function createA153CurrentBrowserBinding({owner,fixture,backendUrl,frontendOrigin=FRONTEND},{proxyFactory=startA153Proxy}={}) {
  owner.assertBrowserBudget({contexts:6,downloads:28,roles:24});
  const chromium=await owner.chromium();assert(!owner.signal.aborted,"A153_BROWSER_CANCELLED");
  const proxy=await proxyFactory(backendUrl,frontendOrigin);
  let manual,closing,proxyClosed=false;
  const close=()=>closing??=(async()=>{const results=await Promise.allSettled([manual?.closeContexts(),proxy.close().then(()=>{proxyClosed=true;})]);owner.signal.removeEventListener("abort",cancel);const failed=results.filter(x=>x.status==='rejected');if(failed.length)throw new AggregateError(failed.map(x=>x.reason),"A153_BROWSER_CLOSE_FAILED");return {clientsClosed:true};})();
  const cancel=()=>{close().catch(()=>{});};
  owner.registerClient({close,drained:()=>proxyClosed&&(!manual||manual.publicReceipts().some(x=>x.kind==='BROWSER_CLEANUP'&&x.resourcesRemaining===0))});
  owner.signal.addEventListener("abort",cancel,{once:true});
  try {assert(!owner.signal.aborted,"A153_BROWSER_CANCELLED");manual=createManualBrowserRuntime({chromium,apiOrigin:proxy.origin,frontendOrigin:proxy.origin,actors:fixture.actors,signal:owner.signal,approvedFutureScope:true,onPublicReceipt:owner.publicReceipt,operator:'codex',onLoginWaitReady:async input=>owner.loginUi(input,{phase:'formal',purpose:'matrix'})});}
  catch(error){try{await close();}catch{error.a153CleanupFailures??=[];error.a153CleanupFailures.push({stage:'FORMAL_BROWSER_CONSTRUCTION_CLOSE',phase:'formal',code:'A153_BROWSER_CLOSE_FAILED'});}throw error;}
  return {manual,proxy,close};
}

/** Produces evidence from the current app; no business responses are stubbed. */
export async function runCurrentBrowser({ fixture, backendUrl, identity, frontendOrigin = FRONTEND, frontendIdentity, owner }) {
  isolatedOrigin(backendUrl);
  assert.equal(frontendOrigin, FRONTEND);
  assert(fixture && fixture.phase === "formal", "browser accepts only the formal fresh fixture");
  assert.deepEqual(fixture.sourceIdentity, identity, "browser fixture/source identity binding");
  assert(frontendIdentity && typeof frontendIdentity === "object", "preflight frontend identity required");
  for (const role of ["admin", "low"]) assert(fixture.actors[role]?.username && fixture.actors[role].username !== "admin", "only run-unique identities are allowed");
  const screenshots = [];
  const evidence = { sourceIdentity: identity, frontendIdentity, catalog: { expectedEntries: A208_ENTRIES, viewports: [], summary: {} }, reports: Object.fromEntries(A208_MONETARY_REPORTS.map(key => [key, { runs: [] }])), specials: { F042: { runs: [] }, F061: { runs: [] }, F093: { runs: [] } }, permissions: { api: [], browser: [] }, tenantIsolation: { runs: [] }, browserDiagnostics: { consoleErrors: [], pageErrors: [], requestFailures: [] }, navigationDiagnostics: [], summary: {}, cleanup: { browserClosed: false, proxyClosed: false, contextsOpened: 0, contextsClosed: 0, downloads: [], profiles: [], logouts: [] } };
  const cleanup = evidence.cleanup;
  const binding=await createA153CurrentBrowserBinding({owner,fixture,backendUrl,frontendOrigin});
  const {proxy,manual}=binding;
  let browser;
  const contexts = [];
  const sessions = new Map();
  const profileBefore = profiles();
  let failure;
  const diagnostics = evidence.browserDiagnostics;
  async function contextFor(viewport, role) {
    const opened=await manual.openUi({viewport,contextKind:"API",navigate:false,acceptDownloads:true});
    const {context,page}=opened; browser=opened.browser;
    if(cleanup.profiles.length===0) {
      const ownedProfiles=[...profiles()].filter(name=>!profileBefore.has(name));
      assert.equal(ownedProfiles.length,1,"must observe exactly one newly created Chromium profile");
      cleanup.profiles=ownedProfiles.map(profilePath=>{const metadata=lstatSync(profilePath);assert(metadata.isDirectory()&&!metadata.isSymbolicLink());return {path:profilePath,device:metadata.dev,inode:metadata.ino,removed:false};});
    }
    contexts.push(context); cleanup.contextsOpened += 1;
    if (role !== "anonymous") sessions.set(context, { role, viewport, username: fixture.actors[role].username });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (["data:", "blob:"].includes(url.protocol) || url.origin === proxy.origin) return route.continue();
      diagnostics.requestFailures.push({ role, viewport: viewportName(viewport), kind: "origin-fence", origin: url.origin });
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket("**/*", route => {
      const url = new URL(route.url());
      if (url.protocol === "ws:" && url.host === new URL(proxy.origin).host && url.pathname === "/") {
        route.connectToServer();
        return;
      }
      diagnostics.requestFailures.push({ role, viewport: viewportName(viewport), kind: "websocket-origin-fence", origin: url.origin });
      route.close({ code: 1008, reason: "A208 allows only proxied Vite HMR" });
    });
    page.setDefaultTimeout(20_000);
    page.on("console", message => { if (message.type() === "error") diagnostics.consoleErrors.push({ role, viewport: viewportName(viewport), message: message.text() }); });
    page.on("pageerror", error => diagnostics.pageErrors.push({ role, viewport: viewportName(viewport), message: error.message }));
    page.on("requestfailed", request => {
      const error = request.failure()?.errorText ?? "unknown";
      // Vue deliberately aborts stale report requests during tab/tenant switches.
      if (error !== "net::ERR_ABORTED") diagnostics.requestFailures.push({ role, viewport: viewportName(viewport), pathname: new URL(request.url()).pathname, error });
    });
    page.on("dialog", dialog => dialog.type() === "confirm" ? dialog.accept() : dialog.dismiss());
    await navigateA208Page({ page, origin: proxy.origin, role, viewport, navigationDiagnostics: evidence.navigationDiagnostics });
    return { context, page };
  }
  async function loggedOut(page, role, viewport) {
    const verified=await logoutA208BrowserSession({ context: page.context(), origin: proxy.origin, role, viewport,
      username: fixture.actors[role].username, cleanup, action: async () => {
        if (!(await page.getByTestId("session-logout").isVisible())) await page.getByTestId("session-account-menu").click();
        const response = await awaitA208Action(() => page.waitForResponse(response => {
          const url = new URL(response.url());
          return url.pathname === "/api/system/logout" && response.request().method() === "POST";
        }, { timeout: 10_000 }), () => page.getByTestId("session-logout").click());
        await page.getByTestId("login-page").waitFor({ state: "visible", timeout: 10_000 });
        return response;
      } });
    await owner.publicReceipt({kind:'UI_LOGOUT',phase:'formal',purpose:'matrix',...verified});
  }
  try {
    for (const viewport of A208_VIEWPORTS) {
      const { context, page } = await contextFor(viewport, "admin");
      await manual.login(page,fixture.actors.admin.username,fixture.actors.admin.roleCode,"A153-admin",{accountSetCode:fixture.accounts.public.code});
      const viewportEvidence = { viewport: viewportName(viewport), entries: [] };
      evidence.catalog.viewports.push(viewportEvidence);
      for (const entry of A208_ENTRIES) {
        await openEntry(page, entry);
        if (A208_MONETARY_REPORTS.includes(entry.entryId)) {
          for (const currency of currencies) {
            const run = await exerciseReport(page, context, proxy.origin, entry.entryId, { ...fixture.query, currency }, fixture.oracle.public[entry.entryId][currency], cleanup);
            evidence.reports[entry.entryId].runs.push({ viewport: viewportName(viewport), scope: "public", currency, ...run });
          }
        } else if (entry.entryId === "inventory-movement-detail") {
          const target = fixture.targets.inventory;
          const run = await exerciseReport(page, context, proxy.origin, entry.entryId, target.query, target, cleanup, { csv: false, paginate: false });
          viewportEvidence.entries.push(await captureRoute(page, entry, viewport, screenshots));
          await page.locator(".report-source-link").filter({ hasText: target.sourceBillNo }).first().click();
          const source = await inspectSourceForm(page, target);
          const sourceApi = await apiJson(context, proxy.origin, target.apiPath);
          evidence.specials.F042.runs.push({ viewport: viewportName(viewport), sourceIdentity: identity, report: run, source, sourceApi });
          continue;
        } else if (entry.entryId === "material-scrap-form") {
          const source = await openScrapSource(page, fixture.targets.scrap);
          evidence.specials.F061.runs.push({ viewport: viewportName(viewport), sourceIdentity: identity, source, sourceApi: await apiJson(context, proxy.origin, fixture.targets.scrap.apiPath) });
        } else if (entry.entryId === "material-scrap-summary") {
          const target = fixture.targets.scrap;
          const run = await exerciseReport(page, context, proxy.origin, entry.entryId, target.query, target, cleanup, { csv: false, paginate: false });
          evidence.specials.F061.runs.find(item => item.viewport === viewportName(viewport)).report = run;
        } else if (entry.kind === "numbering") {
          evidence.specials.F093.runs.push({ viewport: viewportName(viewport), sourceIdentity: identity, ...await numbering(page, context, proxy.origin, fixture.targets.numbering) });
        }
        viewportEvidence.entries.push(await captureRoute(page, entry, viewport, screenshots));
      }
      const tenantRun = { viewport: viewportName(viewport), stages: [] };
      for (const [stage, scope] of [["public-before", "public"], ["tenant", "tenant"], ["public-after", "public"]]) {
        const account = fixture.accounts[scope];
        const session = stage === "public-before" ? { code: account.code, schema: account.schema } : await switchTenant(page, context, proxy.origin, account);
        const entry = A208_ENTRIES.find(item => item.entryId === "sales-detail");
        await openEntry(page, entry);
        const runs = [];
        for (const currency of currencies) {
          runs.push({ currency, ...await exerciseReport(page, context, proxy.origin, "sales-detail", { ...fixture.query, currency }, fixture.oracle[scope]["sales-detail"][currency], cleanup, { csv: false }) });
        }
        tenantRun.stages.push({ stage, scope, session, runs });
      }
      assert.notDeepEqual(tenantRun.stages[0].runs[0].api.rows, tenantRun.stages[1].runs[0].api.rows, "tenant oracle must differ from public");
      evidence.tenantIsolation.runs.push(tenantRun);
      const low = await contextFor(viewport, "low");
      await manual.login(low.page,fixture.actors.low.username,fixture.actors.low.roleCode,"A153-low",{accountSetCode:fixture.accounts.public.code});
      for (const entry of A208_ENTRIES) {
        await low.page.getByTestId(`module-${entry.module}`).hover();
        const entryVisible = await low.page.getByTestId(`entry-${entry.entryId}`).isVisible();
        const queryVisible = await low.page.getByTestId(`query-${entry.entryId}`).isVisible();
        assert.equal(entryVisible, false, `low entry ${entry.entryId}`);
        assert.equal(queryVisible, false, `low query ${entry.entryId}`);
        evidence.permissions.browser.push({ caseId: `${entry.entryId}:low:hidden:${viewportName(viewport)}`, entryId: entry.entryId, viewport: viewportName(viewport), role: "low", kind: "hidden", entryVisible, queryVisible, expected: { entryVisible: false, queryVisible: false }, actual: { entryVisible, queryVisible } });
      }
      const anonymous = await contextFor(viewport, "anonymous");
      await anonymous.page.getByTestId("login-page").waitFor({ state: "visible" });
      const authenticatedContentVisible = await anonymous.page.getByTestId("content-area").isVisible();
      assert.equal(authenticatedContentVisible, false);
      evidence.permissions.browser.push({ caseId: `login:anonymous:required:${viewportName(viewport)}`, entryId: "login", viewport: viewportName(viewport), role: "anonymous", kind: "login-required", expected: { loginVisible: true, authenticatedContentVisible: false }, actual: { loginVisible: true, authenticatedContentVisible } });
      if (evidence.permissions.api.length === 0) await permissionApi({ admin: context, low: low.context, anonymous: anonymous.context }, proxy.origin, fixture, evidence);
      await loggedOut(low.page, "low", viewport);
      await loggedOut(page, "admin", viewport);
      for (const current of [anonymous.context, low.context, context]) {
        await manual.closeOwnedContext(current); cleanup.contextsClosed += 1; contexts.splice(contexts.indexOf(current), 1); sessions.delete(current);
      }
    }
    assert.equal(screenshots.length, 22);
    assert.equal(new Set(screenshots.map(item => item.name)).size, 22);
    assert.equal(evidence.permissions.api.length, 50);
    assert.equal(evidence.permissions.browser.length, 24);
    assert.deepEqual(diagnostics, { consoleErrors: [], pageErrors: [], requestFailures: [] }, "browser diagnostics must be clean");
    assert.equal(proxy.state.adjustmentRequests, 0);
    assert.equal(proxy.state.rejectedRequests, 0);
    assert.equal(proxy.state.upstreamErrors, 0);
    evidence.catalog.summary = { passed: 22, total: 22 };
    evidence.summary = { routeCount: screenshots.length, reportRuns: Object.values(evidence.reports).reduce((count, report) => count + report.runs.length, 0), tenantRuns: evidence.tenantIsolation.runs.length, inventoryAdjustmentCalls: proxy.state.adjustmentRequests };
  } catch (error) { failure = error; }
  finally {
    const cleanupErrors = await closeA208BrowserContexts({ contexts, sessions, origin: proxy.origin, cleanup });
    if (browser) {
      try { const closed=await manual.closeContexts();assert.equal(closed.resourcesRemaining,0);cleanup.browserClosed = !browser.isConnected(); } catch (error) { cleanupErrors.push(error); }
    }
    for (const profile of cleanup.profiles) {
      profile.removed = !existsSync(profile.path);
      if (!profile.removed) cleanupErrors.push(new Error("observed Chromium profile remains after close"));
    }
    try { await binding.close(); cleanup.proxyClosed = true; } catch (error) { cleanupErrors.push(error); }
    evidence.proxy = { origin: proxy.origin, backendOrigin: backendUrl, frontendOrigin, ...proxy.state };
    try {
      assert.equal(proxy.state.upstreamErrors, 0, "A208 proxy errors including transport closure must be zero");
    } catch (error) { cleanupErrors.push(error); }
    cleanup.temporaryFilesRemaining = [...cleanup.downloads, ...cleanup.profiles].filter(item => existsSync(item.path)).length;
    if (cleanupErrors.length) failure = new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], "A208 browser or cleanup failed");
  }
  if (failure) { failure.a208BrowserEvidence = evidence; throw failure; }
  assert.equal(cleanup.contextsOpened, cleanup.contextsClosed);
  assert.equal(cleanup.logouts.length, 4);
  assert(cleanup.logouts.every(record => record.via === "browser" && record.wasAuthenticated === true
    && record.status >= 200 && record.status < 300 && record.sessionStatus === 200 && record.authenticated === false), "normal browser logouts must have observed HTTP and session results");
  assert(cleanup.profiles.length === 1 && cleanup.profiles.every(profile => profile.removed));
  assert(cleanup.downloads.length === 28 && cleanup.downloads.every(download => download.deleted));
  return { evidence, screenshots };
}

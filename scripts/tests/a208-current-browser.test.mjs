import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import {
  A208_ENTRIES, A208_MONETARY_REPORTS, A208_VIEWPORTS,
  resolveA208ProxyTarget, a208ProxyHeaders, createA208ProxyHandler,
  a208ExactDecimal, assertA208OracleRows, parseA208Csv,
  awaitA208Action, logoutA208BrowserSession, closeA208BrowserContexts, navigateA208Page
} from "../helpers/a208-current-browser.mjs";

const backendUrl = "http://127.0.0.1:39271";
const frontendOrigin = "http://127.0.0.1:5173";
const state = () => ({ apiRequests: 0, assetRequests: 0, rejectedRequests: 0, adjustmentRequests: 0, upstreamErrors: 0 });

test("current coverage has 11 unique entries, 7 monetary matrices and exactly 22 screenshot names", () => {
  assert.equal(A208_ENTRIES.length, 11);
  assert.equal(new Set(A208_ENTRIES.map(entry => entry.entryId)).size, 11);
  assert.deepEqual(A208_MONETARY_REPORTS, ["sales-detail", "sales-summary", "sales-order-tracking", "receivable-detail", "receivable-summary", "payable-detail", "payable-summary"]);
  assert.deepEqual(A208_VIEWPORTS, [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]);
  assert.equal(new Set(A208_ENTRIES.flatMap(entry => A208_VIEWPORTS.map(viewport => `${entry.entryId}-${viewport.width}x${viewport.height}.png`))).size, 22);
});

test("transparent routing keeps every API method in the isolated backend and assets read-only", () => {
  for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
    const target = resolveA208ProxyTarget("/api/reports/sales-detail?keyword=%2Fapi", method, backendUrl);
    assert.equal(target.origin, backendUrl);
    assert.equal(target.api, true);
    assert.equal(target.rawTarget, "/api/reports/sales-detail?keyword=%2Fapi");
  }
  for (const method of ["GET", "HEAD"]) assert.equal(resolveA208ProxyTarget("/src/main.ts?t=123", method, backendUrl).origin, frontendOrigin);
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) assert.throws(() => resolveA208ProxyTarget("/src/main.ts", method, backendUrl), /read-only/);
});

test("proxy rejects path normalization, API classification and encoding bypasses before transport", () => {
  const badPaths = ["http://127.0.0.1:8080/api/x", "//127.0.0.1:8080/api/x", "/src/../api/x", "/api/./x", "/api/x/../../src", "/api%2fx", "/api%2Fx", "/%2e/api/x", "/%252e%252e/api/x", "/api%5cx", "/api\\x", "/api//x", "/api;x", "/API/x", "/api-other", "/api%00x", "/api%0ax", "/api%0dx", "/api%ZZ", "/api/x#fragment", "/api/x\n", "/api/x y"];
  for (const pathname of badPaths) assert.throws(() => resolveA208ProxyTarget(pathname, "GET", backendUrl), undefined, pathname);
  assert.equal(resolveA208ProxyTarget("/%61pi/system/session", "GET", backendUrl).origin, backendUrl);
});

test("proxy refuses main ports, alternate hosts, credentials and arbitrary frontend origins", () => {
  for (const origin of ["http://127.0.0.1:8080", "http://127.0.0.1:5173", "http://localhost:39271", "http://127.1:39271", "http://[::1]:39271", "https://127.0.0.1:39271", "http://127.0.0.1:39271/", "http://u:p@127.0.0.1:39271", "http://127.0.0.1:39271?q=x"]) {
    assert.throws(() => resolveA208ProxyTarget("/api/x", "GET", origin), undefined, origin);
  }
  assert.throws(() => resolveA208ProxyTarget("/", "GET", backendUrl, "http://127.0.0.1:25173"));
});

test("asset and HMR transport strips credentials; only the root vite-hmr upgrade is accepted", () => {
  const headers = { cookie: "SESSION=run-only", authorization: "Bearer run-only", connection: "keep-alive, x-hop", "x-hop": "remove", "proxy-authorization": "secret", host: "untrusted", accept: "text/html" };
  const asset = resolveA208ProxyTarget("/", "GET", backendUrl);
  const filtered = a208ProxyHeaders(headers, asset);
  assert.deepEqual(filtered, { host: "127.0.0.1:5173", accept: "text/html" });
  const api = a208ProxyHeaders(headers, resolveA208ProxyTarget("/api/system/session", "GET", backendUrl));
  assert.equal(api.cookie, headers.cookie);
  assert.equal(api.authorization, headers.authorization);
  assert.equal(api.host, "127.0.0.1:39271");
  const hmr = resolveA208ProxyTarget("/?token=only-hmr", "GET", backendUrl, frontendOrigin, true, "vite-hmr");
  assert.equal(a208ProxyHeaders(headers, hmr)["sec-websocket-protocol"], "vite-hmr");
  assert.equal(a208ProxyHeaders(headers, hmr).cookie, undefined);
  for (const [pathname, protocol] of [["/api/events", "vite-hmr"], ["/events", "vite-hmr"], ["/", "chat"], ["/", "vite-hmr,chat"]]) {
    assert.throws(() => resolveA208ProxyTarget(pathname, "GET", backendUrl, frontendOrigin, true, protocol));
  }
});

async function mockExchange({ url, method = "GET", headers = {}, body = "", upstreamStatus = 200, upstreamHeaders = {}, upstreamBody = "" }) {
  const counters = state();
  const calls = [];
  const incoming = new PassThrough();
  incoming.url = url; incoming.method = method; incoming.headers = headers;
  const chunks = [];
  const outgoing = new Writable({ write(chunk, encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
  outgoing.writeHead = (status, responseHeaders) => { outgoing.status = status; outgoing.headers = responseHeaders; outgoing.headersSent = true; };
  const completed = new Promise((resolve, reject) => { outgoing.once("finish", resolve); outgoing.once("error", reject); });
  const request = (origin, options, callback) => {
    const upstream = new PassThrough();
    const sent = [];
    upstream.on("data", chunk => sent.push(Buffer.from(chunk)));
    upstream.setTimeout = () => {};
    calls.push({ origin, options, body: sent });
    upstream.on("finish", () => {
      const response = new PassThrough();
      response.statusCode = upstreamStatus; response.headers = upstreamHeaders;
      callback(response);
      response.end(upstreamBody);
    });
    return upstream;
  };
  createA208ProxyHandler({ backendUrl, state: counters, request })(incoming, outgoing);
  incoming.end(body);
  await completed;
  return { counters, calls, status: outgoing.status, headers: outgoing.headers, body: Buffer.concat(chunks).toString("utf8") };
}

test("socket-free proxy contract forwards real API request and response bytes without stubbing", async () => {
  const result = await mockExchange({ url: "/api/numbering/rules/salesOrder", method: "PUT", headers: { cookie: "SESSION=owned", authorization: "owned", "content-type": "application/json" }, body: '{"prefix":"A208EDIT"}', upstreamStatus: 201, upstreamHeaders: { "content-type": "application/json", "set-cookie": "SESSION=renewed", "x-source": "independent" }, upstreamBody: '{"rule":{"prefix":"A208EDIT"}}' });
  assert.equal(result.calls.length, 1);
  assert.equal(result.calls[0].origin, backendUrl);
  assert.equal(result.calls[0].options.method, "PUT");
  assert.equal(result.calls[0].options.headers.cookie, "SESSION=owned");
  assert.equal(Buffer.concat(result.calls[0].body).toString(), '{"prefix":"A208EDIT"}');
  assert.equal(result.status, 201);
  assert.equal(result.headers["set-cookie"], "SESSION=renewed");
  assert.equal(result.body, '{"rule":{"prefix":"A208EDIT"}}');
  assert.equal(result.counters.apiRequests, 1);
});

test("socket-free asset proxy strips both inbound and outbound authentication without replacing content", async () => {
  const result = await mockExchange({ url: "/src/main.ts", headers: { cookie: "SESSION=owned", authorization: "owned" }, upstreamHeaders: { "set-cookie": "unsafe", "content-type": "text/javascript" }, upstreamBody: 'import "/src/app/App.vue";' });
  assert.equal(result.calls[0].origin, frontendOrigin);
  assert.equal(result.calls[0].options.headers.cookie, undefined);
  assert.equal(result.calls[0].options.headers.authorization, undefined);
  assert.equal(result.headers["set-cookie"], undefined);
  assert.equal(result.body, 'import "/src/app/App.vue";');
  assert.equal(result.counters.assetRequests, 1);
});

test("socket-free rejection never contacts an upstream, including encoded inventory adjustment", async () => {
  for (const url of ["/api/../src/main.ts", "/api/inventory/adjustments", "/api/inventory/%61djustments"]) {
    const result = await mockExchange({ url, method: "POST" });
    assert.equal(result.calls.length, 0);
    assert.equal(result.status, 400);
    assert.equal(result.counters.rejectedRequests, 1);
    assert.equal(result.counters.adjustmentRequests, url.includes("inventory") ? 1 : 0);
  }
});

test("exact decimal oracle tolerates scale but rejects changed values, duplicate rows and missing fields", () => {
  assert.equal(a208ExactDecimal("-000.000"), "0");
  assert.equal(a208ExactDecimal("9007199254740993.2300"), "9007199254740993.23");
  for (const value of [1.1, "1e3", "Infinity", "NaN", " 1", "1."]) assert.throws(() => a208ExactDecimal(value));
  const expected = [{ billNo: "B1", amount: "9007199254740993.23", qty: "1.00", missing: null }, { billNo: "B2", amount: "-2.00", qty: "2", missing: null }];
  const actual = [{ ...expected[1], amount: "-2", extra: "ignored" }, { ...expected[0], qty: "1" }];
  assert.doesNotThrow(() => assertA208OracleRows(actual, expected, "independent"));
  assert.throws(() => assertA208OracleRows([{ ...actual[0], amount: "-2.01" }, actual[1]], expected, "tamper"));
  assert.throws(() => assertA208OracleRows([actual[0], actual[0]], expected, "duplicate"));
  assert.throws(() => assertA208OracleRows([{ billNo: "B2", amount: "-2", qty: "2" }, actual[1]], expected, "missing"));
  assert.throws(() => assertA208OracleRows([{ ...actual[0], amount: -2 }, actual[1]], expected, "float"));
});

test("CSV decoder preserves force-text tabs, escaping, Unicode and CRLF while refusing malformed records", () => {
  assert.deepEqual(parseA208Csv('\ufeff单号,金额,备注\r\n"\tA208-001",101.00,"报价,""原文""\r\n下一行"\r\n'), [["单号", "金额", "备注"], ["\tA208-001", "101.00", '报价,"原文"\r\n下一行']]);
  for (const malformed of ["a,b\r\n", "\ufeffa,b\n", '\ufeffa,b\r\n"x', '\ufeffa,b\r\n"x"oops,1\r\n', "\ufeffa,b\r\nx,1"]) assert.throws(() => parseA208Csv(malformed));
});

test("transport errors produce a failing proxy state without including upstream secrets", async () => {
  const counters = state();
  const incoming = new PassThrough(); incoming.url = "/api/x"; incoming.method = "GET"; incoming.headers = {};
  let result;
  const outgoing = new EventEmitter();
  outgoing.writeHead = code => { outgoing.status = code; };
  outgoing.end = body => { result = body; };
  const request = () => {
    const upstream = new PassThrough();
    upstream.setTimeout = () => {};
    process.nextTick(() => upstream.emit("error", new Error("secret upstream credential")));
    return upstream;
  };
  createA208ProxyHandler({ backendUrl, state: counters, request })(incoming, outgoing);
  incoming.end();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(outgoing.status, 502);
  assert.equal(counters.upstreamErrors, 1);
  assert(!result.includes("secret"));
});

test("A208 review: encoded asset spaces retain the original Vite path without widening API routes", async () => {
  const url = "/@fs/Users/linzhenyue/Projects/JDY%20%E6%8E%A8%E7%90%86%E8%A1%A5%E5%AE%8C/frontend/node_modules/vite/dist/client/env.mjs";
  const resolved = resolveA208ProxyTarget(url, "GET", backendUrl);
  assert.equal(resolved.origin, frontendOrigin);
  assert.equal(resolved.rawTarget, url);
  assert(resolved.pathname.includes("JDY 推理补完"));
  assert.equal(resolveA208ProxyTarget("/src/a%20b.ts", "HEAD", backendUrl).origin, frontendOrigin);
  for (const target of ["/api/a%20b", "/src/a b.ts", "/src/a%09b.ts", "/src/a%2520b.ts"]) {
    assert.throws(() => resolveA208ProxyTarget(target, "GET", backendUrl));
  }
  const exchanged = await mockExchange({ url, upstreamBody: "export const env = {};" });
  assert.equal(exchanged.calls[0].options.path, url);
  assert.equal(exchanged.body, "export const env = {};");
  assert.equal(exchanged.counters.rejectedRequests, 0);
});

test("A208 review: action waits observe early and late rejection on both branches", async () => {
  const order = [];
  assert.equal(await awaitA208Action(() => { order.push("wait"); return Promise.resolve("response"); }, () => { order.push("action"); }), "response");
  assert.deepEqual(order, ["wait", "action"]);
  let rejectWait;
  const wait = new Promise((resolve, reject) => { rejectWait = reject; });
  const actionError = new Error("click failed first");
  await assert.rejects(awaitA208Action(() => wait, () => { throw actionError; }), error => error === actionError);
  rejectWait(new Error("wait failed after context close"));
  await new Promise(resolve => setImmediate(resolve));
  let rejectAction;
  const action = new Promise((resolve, reject) => { rejectAction = reject; });
  const waitError = new Error("wait timed out first");
  await assert.rejects(awaitA208Action(() => Promise.reject(waitError), () => action), error => error === waitError);
  rejectAction(new Error("click failed later"));
  await new Promise(resolve => setImmediate(resolve));
});

function sessionContext({ username = "a208_owned_admin", staysAuthenticated = false, postStatus = 200, afterStatus = 200 } = {}) {
  const calls = [];
  let authenticated = true;
  let queries = 0;
  const response = (status, body) => ({ status: () => status, json: async () => body });
  const context = {
    request: {
      get: async (url, options) => {
        calls.push(["GET", url, options]);
        return response(queries++ === 0 ? 200 : afterStatus, { authenticated, ...(authenticated ? { user: { username } } : {}) });
      },
      post: async (url, options) => {
        calls.push(["POST", url, options]);
        if (postStatus === 200 && !staysAuthenticated) authenticated = false;
        return response(postStatus, {});
      }
    },
    close: async () => { calls.push(["CLOSE"]); }
  };
  return { context, calls };
}

const sessionIdentity = { role: "admin", viewport: A208_VIEWPORTS[0], username: "a208_owned_admin" };

test("A208 review: failure cleanup proves server logout before closing the context", async () => {
  const { context, calls } = sessionContext();
  const cleanup = { logouts: [], contextsClosed: 0 };
  const errors = await closeA208BrowserContexts({ contexts: [context], sessions: new Map([[context, sessionIdentity]]), origin: backendUrl, cleanup });
  assert.deepEqual(errors, []);
  assert.deepEqual(calls.map(call => call[0]), ["GET", "POST", "GET", "CLOSE"]);
  assert(calls.filter(call => call[0] !== "CLOSE").every(call => call[2].maxRedirects === 0));
  assert.equal(cleanup.contextsClosed, 1);
  assert.deepEqual(cleanup.logouts, [{ role: "admin", viewport: "1366x768", authenticated: false, status: 200, sessionStatus: 200, wasAuthenticated: true, via: "cleanup-api" }]);
  const callsBefore = calls.length;
  await logoutA208BrowserSession({ context, origin: backendUrl, cleanup, ...sessionIdentity });
  assert.equal(calls.length, callsBefore, "a verified role and viewport cannot create duplicate logout evidence");
  assert.equal(cleanup.logouts.length, 1);
});

test("A208 review: logout failure is retained and does not prevent other context cleanup", async () => {
  const first = sessionContext({ staysAuthenticated: true });
  const second = sessionContext();
  const cleanup = { logouts: [], contextsClosed: 0 };
  const errors = await closeA208BrowserContexts({ contexts: [first.context, second.context],
    sessions: new Map([[first.context, sessionIdentity], [second.context, { ...sessionIdentity, viewport: A208_VIEWPORTS[1] }]]), origin: backendUrl, cleanup });
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /left an authenticated server session/);
  assert.equal(cleanup.contextsClosed, 2);
  assert.equal(first.calls.at(-1)[0], "CLOSE");
  assert.equal(second.calls.at(-1)[0], "CLOSE");
  assert.equal(cleanup.logouts.length, 1);
  assert.equal(cleanup.logouts[0].viewport, "1920x1080");
});

test("A208 review: logout refuses a foreign identity and never invents a failed verification", async () => {
  for (const [options, expected, methods] of [
    [{ username: "foreign_user" }, /unexpected browser identity/, ["GET"]],
    [{ postStatus: 503 }, /logout failed 503/, ["GET", "POST"]],
    [{ afterStatus: 503 }, /session verification failed/, ["GET", "POST", "GET"]]
  ]) {
    const { context, calls } = sessionContext(options);
    const cleanup = { logouts: [] };
    await assert.rejects(logoutA208BrowserSession({ context, origin: backendUrl, cleanup, ...sessionIdentity }), expected);
    assert.deepEqual(calls.map(call => call[0]), methods);
    assert.deepEqual(cleanup.logouts, []);
  }
});

function navigationRequest(url, frame, navigation = false) {
  return { url: () => url, method: () => "GET", frame: () => frame, isNavigationRequest: () => navigation,
    headers: () => { throw new Error("navigation diagnostics must not read headers"); },
    postData: () => { throw new Error("navigation diagnostics must not read request bodies"); } };
}

test("A208 navigation diagnostics: successful navigation records lifecycle and first main document without changing goto", async () => {
  const page = new EventEmitter();
  const mainFrame = {};
  page.mainFrame = () => mainFrame;
  const navigationDiagnostics = [];
  const stamps = ["2026-10-03T01:00:00.000Z", "2026-10-03T01:00:00.010Z", "2026-10-03T01:00:00.020Z", "2026-10-03T01:00:00.021Z"];
  const mainRequest = navigationRequest(`${frontendOrigin}/?token=private-query`, mainFrame, true);
  const firstResponse = { request: () => mainRequest, status: () => 302 };
  const finalResponse = { request: () => mainRequest, status: () => 200 };
  const existingListener = () => {};
  page.on("response", existingListener);
  page.goto = async (origin, options) => {
    assert.equal(origin, frontendOrigin);
    assert.deepEqual(options, { waitUntil: "domcontentloaded" });
    page.emit("request", mainRequest);
    page.emit("response", { request: () => navigationRequest(`${frontendOrigin}/iframe`, {}, true), status: () => 201 });
    page.emit("response", firstResponse);
    page.emit("response", finalResponse);
    page.emit("requestfinished", mainRequest);
    page.emit("domcontentloaded");
    return finalResponse;
  };
  assert.equal(await navigateA208Page({ page, origin: frontendOrigin, role: "admin", viewport: A208_VIEWPORTS[0], navigationDiagnostics, now: () => stamps.shift() }), finalResponse);
  assert.deepEqual(navigationDiagnostics, [{ role: "admin", viewport: "1366x768", startedAt: "2026-10-03T01:00:00.000Z",
    firstDocumentResponse: { receivedAt: "2026-10-03T01:00:00.010Z", status: 302, origin: frontendOrigin, pathname: "/" },
    domContentLoadedAt: "2026-10-03T01:00:00.020Z", gotoResponseStatus: 200, completedAt: "2026-10-03T01:00:00.021Z", failedAt: null,
    pendingRequestCount: 0, pendingRequests: [], pendingRequestsTruncated: false }]);
  assert.deepEqual(page.eventNames(), ["response"]);
  assert.deepEqual(page.listeners("response"), [existingListener]);
  assert(!JSON.stringify(navigationDiagnostics).includes("private-query"));
});

test("A208 navigation diagnostics: failed navigation retains the original error and bounded pending metadata", async () => {
  for (const receivedDocument of [false, true]) {
    const page = new EventEmitter();
    const mainFrame = {};
    page.mainFrame = () => mainFrame;
    const navigationDiagnostics = [];
    const failure = new Error("original page.goto timeout");
    const mainRequest = navigationRequest(`${frontendOrigin}/?token=private-query`, mainFrame, true);
    page.goto = async (origin, options) => {
      assert.deepEqual(options, { waitUntil: "domcontentloaded" });
      page.emit("request", mainRequest);
      if (receivedDocument) {
        page.emit("response", { request: () => mainRequest, status: () => 200 });
        page.emit("requestfinished", mainRequest);
      }
      const completed = navigationRequest(`${frontendOrigin}/completed`, mainFrame);
      const aborted = navigationRequest(`${frontendOrigin}/aborted`, mainFrame);
      page.emit("request", completed); page.emit("requestfinished", completed);
      page.emit("request", aborted); page.emit("requestfailed", aborted);
      for (let index = 0; index < 70; index += 1) {
        page.emit("request", navigationRequest(`http://private-user:private-pass@127.0.0.1:5173/src/module-${index}.js?token=private-query#private-fragment`, mainFrame));
      }
      throw failure;
    };
    await assert.rejects(navigateA208Page({ page, origin: frontendOrigin, role: "low", viewport: A208_VIEWPORTS[1], navigationDiagnostics }), error => error === failure);
    const record = navigationDiagnostics[0];
    assert.equal(record.pendingRequestCount, receivedDocument ? 70 : 71);
    assert.equal(record.pendingRequests.length, 64);
    assert.equal(record.pendingRequestsTruncated, true);
    assert.equal(record.firstDocumentResponse?.status ?? null, receivedDocument ? 200 : null);
    assert.equal(record.gotoResponseStatus, null);
    assert.equal(record.domContentLoadedAt, null);
    assert.equal(record.completedAt, null);
    assert.equal(typeof record.failedAt, "string");
    assert(record.pendingRequests.every(request => JSON.stringify(Object.keys(request)) === JSON.stringify(["origin", "pathname", "method"])
      && request.origin === frontendOrigin && request.method === "GET"));
    assert(!JSON.stringify(record).includes("private-"));
    assert(!record.pendingRequests.some(request => ["/completed", "/aborted"].includes(request.pathname)));
    assert.deepEqual(page.eventNames(), []);
  }
});

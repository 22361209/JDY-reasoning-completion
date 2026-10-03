import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { Duplex, PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import {
  A208_ENTRIES, A208_MONETARY_REPORTS, A208_VIEWPORTS,
  resolveA208ProxyTarget, a208ProxyHeaders, createA208ProxyHandler,
  createA208TransportTracker, createA208UpgradeHandler,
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
  assert.equal(result.counters.responseDrainsStarted ?? 0, 0);
  assert.equal(result.counters.responseDrainsCompleted ?? 0, 0);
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

// These transports expose independently controlled lifecycle events. In particular,
// requesting destroy does not invent a close event or prove server-side rollback.
class ControlledTransport extends EventEmitter {
  constructor() {
    super();
    this.writes = [];
    this.pipes = [];
    this.destroyCalls = [];
    this.unpiped = [];
    this.resumeCalls = 0;
    this.destroyed = false;
    this.readableEnded = false;
    this.writableEnded = false;
    this.writableFinished = false;
    this.headersSent = false;
    this.on("end", () => { this.readableEnded = true; });
  }
  write(value) { this.writes.push(Buffer.from(value)); return true; }
  writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true; }
  pipe(destination) { this.pipes.push(destination); return destination; }
  unpipe(destination) { this.unpiped.push(destination); return this; }
  resume() { this.resumeCalls++; return this; }
  end(value) {
    if (value !== undefined) this.write(value);
    this.writableEnded = true;
    this.writableFinished = true;
    this.emit("finish");
    return this;
  }
  destroy(error) {
    this.destroyed = true;
    this.destroyCalls.push(error ?? null);
    if (error) this.emit("error", error);
    return this;
  }
  setTimeout(milliseconds, callback) { this.timeoutMs = milliseconds; this.timeout = callback; return this; }
  close() { this.emit("close"); }
}

class MemorySocket extends Duplex {
  constructor() { super(); this.writes = []; }
  _read() {}
  _write(chunk, encoding, callback) { this.writes.push(Buffer.from(chunk)); callback(); }
}

function transportError(code, message = "credential-error-message") {
  const error = new Error(message);
  error.code = code;
  error.stack = "credential-error-stack";
  return error;
}

function httpTransport({ url = "/api/system/session", method = "GET", headers = {}, counters = state(), tracker = createA208TransportTracker() } = {}) {
  const incoming = new ControlledTransport();
  Object.assign(incoming, { url, method, headers, body: "credential-request-body" });
  const outgoing = new ControlledTransport();
  const upstream = new ControlledTransport();
  const calls = [];
  let respond;
  const request = (origin, options, callback) => { calls.push({ origin, options }); respond = callback; return upstream; };
  createA208ProxyHandler({ backendUrl, frontendOrigin, state: counters, request, tracker })(incoming, outgoing);
  return { incoming, outgoing, upstream, calls, counters, tracker, respond: response => respond(response) };
}

function hmrTransport({ url = "/?token=credential-query", protocol = "vite-hmr", socket = new ControlledTransport(), counters = { ...state(), hmrConnections: 0 }, tracker = createA208TransportTracker() } = {}) {
  const incoming = new ControlledTransport();
  Object.assign(incoming, { url, method: "GET", headers: {
    "sec-websocket-protocol": protocol, cookie: "SESSION=credential-cookie", authorization: "Bearer credential-authorization"
  } });
  const upstream = new ControlledTransport();
  const sockets = new Set([socket]);
  socket.on("close", () => sockets.delete(socket));
  const calls = [];
  const request = (origin, options) => { calls.push({ origin, options }); return upstream; };
  const clientHead = Buffer.from([0x81, 0x02, 0x41, 0x42]);
  createA208UpgradeHandler({ backendUrl, frontendOrigin, state: counters, sockets, request, tracker })(incoming, socket, clientHead);
  return { incoming, socket, upstream, tracker, sockets, calls, counters, clientHead };
}

test("R7 HTTP completion waits for both outbound close events and keeps successful transport error-free", async () => {
  const exchange = httpTransport();
  const response = new ControlledTransport();
  Object.assign(response, { statusCode: 204, headers: { "x-origin": "backend" } });
  exchange.respond(response);
  assert.equal(exchange.calls[0].origin, backendUrl);
  assert.equal(exchange.outgoing.status, 204);
  assert.deepEqual(response.pipes, [exchange.outgoing]);
  exchange.upstream.end();
  response.emit("end");
  let completed = false;
  const closed = exchange.tracker.waitClosed(1000).then(() => { completed = true; });
  await Promise.resolve();
  assert.equal(completed, false);
  assert.deepEqual(exchange.tracker.snapshot().pendingKinds, { "http-request": 1, "http-response": 1 });
  exchange.upstream.close();
  await Promise.resolve();
  assert.equal(completed, false);
  response.close();
  await closed;
  assert.deepEqual(exchange.tracker.snapshot(), { observed: 2, closed: 2, pending: 0, pendingKinds: {} });
  assert.equal(exchange.counters.upstreamErrors, 0);
  assert.deepEqual(exchange.counters.upstreamDiagnostics, []);
});

test("R7 HTTP message completion cannot hide an open keep-alive socket or its late error", async () => {
  const exchange = httpTransport();
  const connection = new ControlledTransport();
  exchange.upstream.emit("socket", connection);
  const response = new ControlledTransport();
  Object.assign(response, { statusCode: 204, headers: {} });
  exchange.respond(response);
  response.emit("end");
  response.close();
  exchange.upstream.close();
  assert.deepEqual(exchange.tracker.snapshot(), { observed: 3, closed: 2, pending: 1, pendingKinds: { "http-socket": 1 } });
  let completed = false;
  const closed = exchange.tracker.waitClosed(1000).then(() => { completed = true; });
  await Promise.resolve();
  assert.equal(completed, false);
  exchange.counters.proxyClosing = true;
  connection.emit("error", transportError("ECONNRESET"));
  assert.equal(exchange.counters.upstreamErrors, 1);
  const [record] = exchange.counters.upstreamDiagnostics;
  assert.equal(record.channel, "http");
  assert.equal(record.phase, "response-closed");
  assert.equal(record.proxyClosing, true);
  assert.equal(record.events.at(-1).event, "connection-error");
  assert.equal(exchange.outgoing.status, 204);
  connection.close();
  await closed;
  assert.deepEqual(exchange.tracker.snapshot(), { observed: 3, closed: 3, pending: 0, pendingKinds: {} });
});

test("R7 a reused HTTP socket reports one error against its current request", async () => {
  const counters = state();
  const tracker = createA208TransportTracker();
  const connection = new ControlledTransport();
  const requests = [];
  const handler = createA208ProxyHandler({ backendUrl, frontendOrigin, state: counters, tracker,
    request: (_origin, _options, respond) => {
      const upstream = new ControlledTransport();
      requests.push({ upstream, respond });
      return upstream;
    } });
  for (const url of ["/api/first", "/api/second"]) {
    const incoming = new ControlledTransport();
    Object.assign(incoming, { method: "GET", url, headers: {} });
    handler(incoming, new ControlledTransport());
    const { upstream, respond } = requests.at(-1);
    upstream.emit("socket", connection);
    const response = new ControlledTransport();
    Object.assign(response, { statusCode: 204, headers: {} });
    respond(response);
    response.emit("end");
    response.close();
    upstream.close();
  }
  assert.equal(connection.listenerCount("error"), 1);
  assert.deepEqual(tracker.snapshot(), { observed: 5, closed: 4, pending: 1, pendingKinds: { "http-socket": 1 } });
  connection.emit("error", transportError("EPIPE"));
  assert.equal(counters.upstreamErrors, 1);
  assert.equal(counters.upstreamDiagnostics.length, 1);
  assert.equal(counters.upstreamDiagnostics[0].requestId, 2);
  assert.equal(counters.upstreamDiagnostics[0].pathname, "/api/second");
  connection.close();
  await tracker.waitClosed(1000);
});

test("R7 HTTP refusal and unknown error codes fail with bounded metadata and a generic response", async () => {
  for (const [code, expected] of [["ECONNREFUSED", "ECONNREFUSED"], ["credential-code", "UNKNOWN"]]) {
    const exchange = httpTransport({ url: "/api/reports/sales-detail?token=credential-query", headers: {
      cookie: "SESSION=credential-cookie", authorization: "Bearer credential-authorization"
    } });
    exchange.upstream.emit("error", transportError(code));
    assert.equal(exchange.outgoing.status, 502);
    assert.equal(Buffer.concat(exchange.outgoing.writes).toString(), "A208 upstream request failed");
    assert.equal(exchange.counters.upstreamErrors, 1);
    const [record] = exchange.counters.upstreamDiagnostics;
    assert.equal(record.channel, "http");
    assert.equal(record.target, "api");
    assert.equal(record.method, "GET");
    assert.equal(record.pathname, "/api/reports/sales-detail");
    assert.equal(record.errorCode, expected);
    assert.equal(record.phase, "request");
    assert.equal(record.proxyClosing, false);
    assert.equal(record.localClose, null);
    assert(!JSON.stringify(record).includes("credential-"));
    exchange.upstream.close();
    await exchange.tracker.waitClosed(1000);
  }
});

test("R7 HTTP timeout records its ordered local cause without excusing ETIMEDOUT", async () => {
  const exchange = httpTransport();
  assert.equal(exchange.upstream.timeoutMs, 30_000);
  exchange.upstream.timeout();
  assert.equal(exchange.upstream.destroyCalls.length, 1);
  assert.equal(exchange.upstream.destroyCalls[0].code, "ETIMEDOUT");
  assert.equal(exchange.counters.upstreamErrors, 1);
  const [record] = exchange.counters.upstreamDiagnostics;
  assert.equal(record.errorCode, "ETIMEDOUT");
  assert.equal(record.localClose.reason, "upstream-timeout");
  assert(record.localClose.sequence < record.events.at(-1).sequence);
  assert.equal(exchange.tracker.snapshot().pending, 1, "destroy is not a close proof");
  exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 HTTP client abort plus ECONNRESET remains a failure and preserves the first local cause", async () => {
  const exchange = httpTransport({ method: "POST", url: "/api/sales-orders/draft" });
  exchange.incoming.emit("aborted");
  exchange.incoming.emit("aborted");
  exchange.upstream.emit("error", transportError("ECONNRESET"));
  assert.equal(exchange.counters.upstreamErrors, 1);
  const first = exchange.counters.upstreamDiagnostics[0];
  assert.equal(first.errorCode, "ECONNRESET");
  assert.equal(first.localClose.reason, "client-aborted");
  assert.equal(first.localClose.sequence, first.events.find(event => event.event === "client-aborted").sequence);
  exchange.upstream.timeout();
  assert.equal(exchange.counters.upstreamErrors, 2);
  assert.deepEqual(exchange.counters.upstreamDiagnostics[1].localClose, first.localClose);
  assert.equal(exchange.counters.upstreamDiagnostics[1].errorCode, "ETIMEDOUT");
  exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 HTTP error before local close cannot acquire a retrospective cancellation explanation", async () => {
  const exchange = httpTransport();
  exchange.upstream.emit("error", transportError("ECONNREFUSED"));
  const initial = JSON.stringify(exchange.counters.upstreamDiagnostics[0]);
  exchange.incoming.emit("aborted");
  exchange.upstream.emit("error", transportError("EPIPE"));
  assert.equal(JSON.stringify(exchange.counters.upstreamDiagnostics[0]), initial);
  assert.equal(exchange.counters.upstreamDiagnostics[0].localClose, null);
  assert.equal(exchange.counters.upstreamDiagnostics[1].localClose.reason, "client-aborted");
  assert.equal(exchange.counters.upstreamErrors, 2);
  exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 HTTP response abort and response error are observed after headers and before actual close", async () => {
  const exchange = httpTransport();
  const response = new ControlledTransport();
  Object.assign(response, { statusCode: 200, headers: { "content-type": "application/json" } });
  exchange.respond(response);
  response.emit("aborted");
  response.emit("error", transportError("EPIPE"));
  assert.equal(exchange.outgoing.status, 200, "already-sent status is not fabricated into a new response");
  assert.equal(exchange.counters.upstreamErrors, 2);
  assert.deepEqual(exchange.counters.upstreamDiagnostics.map(record => [record.phase, record.errorCode]), [
    ["response", "ERR_STREAM_PREMATURE_CLOSE"], ["response", "EPIPE"]
  ]);
  response.close();
  assert.equal(exchange.tracker.snapshot().pending, 1);
  exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 an error arriving during close wait is retained before the final transport snapshot", async () => {
  const exchange = httpTransport();
  const before = { ...exchange.tracker.snapshot(), upstreamErrors: exchange.counters.upstreamErrors };
  exchange.upstream.destroy();
  let settled = false;
  const closed = exchange.tracker.waitClosed(1000).then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  exchange.upstream.emit("error", transportError("ECONNRESET"));
  exchange.upstream.close();
  await closed;
  assert.equal(before.upstreamErrors, 0);
  assert.equal(exchange.counters.upstreamErrors, 1);
  assert.equal(exchange.counters.upstreamDiagnostics[0].errorCode, "ECONNRESET");
  assert.equal(exchange.tracker.snapshot().pending, 0);
});

test("R7 HMR forwards the 101 handshake, both heads and duplex bytes without credentials", async () => {
  const socket = new MemorySocket();
  const exchange = hmrTransport({ socket });
  const upstreamSocket = new MemorySocket();
  const upstreamHead = Buffer.from([0x82, 0x02, 0x43, 0x44]);
  try {
    exchange.upstream.emit("socket", upstreamSocket);
    exchange.upstream.emit("upgrade", { headers: { upgrade: "websocket", connection: "Upgrade", "sec-websocket-protocol": "vite-hmr", "set-cookie": "credential-response-cookie" } }, upstreamSocket, upstreamHead);
    assert.equal(exchange.calls[0].origin, frontendOrigin);
    assert.equal(exchange.calls[0].options.path, "/?token=credential-query");
    assert.equal(exchange.calls[0].options.headers.cookie, undefined);
    assert.equal(exchange.calls[0].options.headers.authorization, undefined);
    const handshake = socket.writes[0].toString();
    assert(handshake.startsWith("HTTP/1.1 101 Switching Protocols\r\n"));
    assert(handshake.includes("sec-websocket-protocol: vite-hmr\r\n"));
    assert(!handshake.includes("credential-"));
    assert.deepEqual(socket.writes[1], upstreamHead);
    assert.deepEqual(upstreamSocket.writes[0], exchange.clientHead);
    const fromClient = Buffer.from([0x81, 0x01, 0x61]);
    const fromUpstream = Buffer.from([0x82, 0x01, 0x62]);
    socket.push(fromClient);
    upstreamSocket.push(fromUpstream);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(upstreamSocket.writes.at(-1), fromClient);
    assert.deepEqual(socket.writes.at(-1), fromUpstream);
    assert.equal(exchange.counters.hmrConnections, 1);
    assert.equal(exchange.counters.upstreamErrors, 0);
    assert(exchange.sockets.has(upstreamSocket));
  } finally {
    socket.destroy();
    upstreamSocket.destroy();
    exchange.upstream.close();
    await exchange.tracker.waitClosed(1000);
  }
  assert.equal(exchange.sockets.size, 0);
  assert.deepEqual(exchange.tracker.snapshot(), { observed: 2, closed: 2, pending: 0, pendingKinds: {} });
});

test("R7 HMR non-101 response fails, tears down the handshake, and observes a late response error", async () => {
  const exchange = hmrTransport();
  const response = new ControlledTransport();
  Object.assign(response, { statusCode: 403, headers: {}, body: "credential-handshake-body" });
  exchange.upstream.emit("response", response);
  assert.equal(exchange.counters.upstreamErrors, 1);
  assert.equal(exchange.counters.hmrConnections, 0);
  assert.equal(exchange.counters.upstreamDiagnostics[0].errorCode, "ERR_UPGRADE_RESPONSE");
  assert.equal(exchange.counters.upstreamDiagnostics[0].phase, "handshake-rejected");
  assert.equal(exchange.socket.destroyed, true);
  assert.equal(response.destroyed, true);
  assert.equal(exchange.upstream.destroyed, true);
  assert.equal(exchange.tracker.snapshot().pending, 2);
  response.emit("error", transportError("ECONNRESET"));
  assert.equal(exchange.counters.upstreamErrors, 2);
  assert(!JSON.stringify(exchange.counters.upstreamDiagnostics).includes("credential-"));
  response.close(); exchange.upstream.close(); exchange.socket.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 HMR refusal and upgraded-socket errors remain failures, including after client close", async () => {
  const refusal = hmrTransport();
  refusal.upstream.emit("error", transportError("ECONNREFUSED"));
  assert.equal(refusal.socket.destroyed, true);
  assert.deepEqual(refusal.counters.upstreamDiagnostics.map(record => [record.channel, record.phase, record.errorCode]), [["hmr", "request", "ECONNREFUSED"]]);
  refusal.upstream.close(); refusal.socket.close();
  await refusal.tracker.waitClosed(1000);

  const exchange = hmrTransport();
  const upstreamSocket = new ControlledTransport();
  exchange.upstream.emit("socket", upstreamSocket);
  exchange.upstream.emit("upgrade", { headers: { upgrade: "websocket" } }, upstreamSocket, Buffer.alloc(0));
  exchange.upstream.close();
  assert.deepEqual(exchange.tracker.snapshot().pendingKinds, { "hmr-socket": 1 });
  upstreamSocket.emit("error", transportError("EPIPE"));
  const initial = JSON.stringify(exchange.counters.upstreamDiagnostics[0]);
  exchange.socket.close();
  upstreamSocket.emit("error", transportError("ECONNRESET"));
  assert.equal(exchange.counters.upstreamErrors, 2);
  assert.equal(exchange.counters.upstreamDiagnostics[0].phase, "upgraded");
  assert.equal(JSON.stringify(exchange.counters.upstreamDiagnostics[0]), initial);
  assert.equal(exchange.counters.upstreamDiagnostics[0].localClose, null);
  assert.equal(exchange.counters.upstreamDiagnostics[1].localClose.reason, "client-socket-closed");
  assert(exchange.sockets.has(upstreamSocket), "destroy intent cannot remove the tracked socket before close");
  upstreamSocket.close(); exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
  assert.equal(exchange.sockets.size, 0);
});

test("R7 an HTTP socket reused for HMR reports only the current upgraded channel", async () => {
  const counters = { ...state(), hmrConnections: 0 };
  const tracker = createA208TransportTracker();
  const connection = new ControlledTransport();
  const httpExchange = httpTransport({ url: "/@vite/client", counters, tracker });
  httpExchange.upstream.emit("socket", connection);
  const response = new ControlledTransport();
  Object.assign(response, { statusCode: 200, headers: {} });
  httpExchange.respond(response);
  response.emit("end"); response.close(); httpExchange.upstream.close();
  assert.equal(counters.upstreamErrors, 0);
  assert.deepEqual(tracker.snapshot().pendingKinds, { "http-socket": 1 });

  const hmrExchange = hmrTransport({ counters, tracker });
  hmrExchange.upstream.emit("socket", connection);
  hmrExchange.upstream.emit("upgrade", { headers: { upgrade: "websocket" } }, connection, Buffer.alloc(0));
  hmrExchange.upstream.close();
  assert.deepEqual(tracker.snapshot(), { observed: 4, closed: 3, pending: 1, pendingKinds: { "hmr-socket": 1 } });
  connection.emit("error", transportError("ECONNRESET"));
  assert.equal(counters.upstreamErrors, 1, "the former HTTP listener must not count the same socket error again");
  assert.equal(counters.upstreamDiagnostics.length, 1);
  const [record] = counters.upstreamDiagnostics;
  assert.equal(record.requestId, 2);
  assert.equal(record.channel, "hmr");
  assert.equal(record.target, "asset");
  assert.equal(record.pathname, "/");
  assert.equal(record.phase, "upgraded", "request close is not closure of the upgraded socket");
  assert.equal(record.events.at(-1).event, "upstream-socket-error");
  assert.equal(hmrExchange.socket.destroyed, true);
  hmrExchange.socket.close(); connection.close();
  await tracker.waitClosed(1000);
  assert.equal(hmrExchange.sockets.size, 0);
});

test("R7 HMR local close preserves the first reason while a subsequent upstream error still fails", async () => {
  const exchange = hmrTransport();
  const upstreamSocket = new ControlledTransport();
  exchange.upstream.emit("upgrade", { headers: {} }, upstreamSocket, Buffer.alloc(0));
  exchange.socket.emit("error", transportError("ECONNRESET"));
  exchange.socket.close();
  upstreamSocket.emit("error", transportError("ECONNRESET"));
  const [record] = exchange.counters.upstreamDiagnostics;
  assert.equal(exchange.counters.upstreamErrors, 1);
  assert.equal(record.localClose.reason, "client-socket-error");
  assert(record.localClose.sequence < record.events.find(event => event.event === "client-socket-closed").sequence);
  upstreamSocket.close(); exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

test("R7 transport tracking is idempotent and finish, end or destroy do not substitute for close", async () => {
  const tracker = createA208TransportTracker();
  const request = new ControlledTransport();
  const response = new ControlledTransport();
  const socket = new ControlledTransport();
  tracker.track(request, "http-request");
  tracker.track(request, "http-request");
  tracker.track(response, "http-response");
  tracker.track(socket, "hmr-socket");
  request.end(); response.emit("end"); socket.destroy();
  assert.deepEqual(tracker.snapshot(), { observed: 3, closed: 0, pending: 3,
    pendingKinds: { "http-request": 1, "http-response": 1, "hmr-socket": 1 } });
  let completed = false;
  const closed = tracker.waitClosed(1000).then(() => { completed = true; });
  request.close(); request.close();
  tracker.track(request, "http-request");
  response.close();
  await Promise.resolve();
  assert.equal(completed, false);
  socket.close();
  await closed;
  assert.deepEqual(tracker.snapshot(), { observed: 3, closed: 3, pending: 0, pendingKinds: {} });
  await tracker.waitClosed(1);
  assert.throws(() => tracker.track(new ControlledTransport(), "credential-kind"));
});

test("R7 transport close timeout preserves pending state and never marks an unclosed object complete", async () => {
  const tracker = createA208TransportTracker();
  const stream = new ControlledTransport();
  tracker.track(stream, "hmr-request");
  stream.destroy();
  await assert.rejects(tracker.waitClosed(1), /closure unproven/);
  assert.deepEqual(tracker.snapshot(), { observed: 1, closed: 0, pending: 1, pendingKinds: { "hmr-request": 1 } });
  stream.close();
  await tracker.waitClosed(1000);
  assert.equal(tracker.snapshot().closed, 1);
});

test("R7 a new outbound object during shutdown cannot escape the closure proof", async () => {
  const tracker = createA208TransportTracker();
  const request = new ControlledTransport();
  const response = new ControlledTransport();
  tracker.track(request, "http-request");
  const closing = tracker.waitClosed(1000);
  const rejected = assert.rejects(closing, /new outbound transport appeared/);
  tracker.track(response, "http-response");
  request.close();
  await rejected;
  assert.deepEqual(tracker.snapshot().pendingKinds, { "http-response": 1 });
  response.close();
  await tracker.waitClosed(1000);
});

test("R7 diagnostics cap records and event history without capping errors or exposing credential bait", async () => {
  const counters = state();
  const tracker = createA208TransportTracker();
  for (let index = 0; index < 131; index += 1) {
    const exchange = httpTransport({ counters, tracker, method: "credential-method",
      url: `/api/${"x".repeat(190)}?token=credential-query`,
      headers: { cookie: "SESSION=credential-cookie", authorization: "Bearer credential-authorization" } });
    exchange.upstream.emit("error", transportError("credential-error-code"));
    exchange.upstream.close();
  }
  await tracker.waitClosed(1000);
  assert.equal(counters.upstreamErrors, 131);
  assert.equal(counters.upstreamDiagnostics.length, 128);
  assert.equal(counters.upstreamDiagnosticsDropped, 3);
  assert.equal(new Set(counters.upstreamDiagnostics.map(record => record.requestId)).size, 128);
  for (const record of counters.upstreamDiagnostics) {
    assert.equal(record.method, "OTHER");
    assert.equal(record.errorCode, "UNKNOWN");
    assert.equal(record.pathname.length, 160);
    assert(!record.pathname.includes("?"));
    assert.deepEqual(Object.keys(record).sort(), ["requestId", "channel", "target", "method", "pathname", "errorCode", "phase", "proxyClosing", "localClose", "events", "eventsDropped"].sort());
    assert(!JSON.stringify(record).includes("credential-"));
  }

  const exchange = httpTransport();
  for (let index = 0; index < 24; index += 1) exchange.incoming.emit("aborted");
  exchange.upstream.emit("error", transportError("ECONNRESET"));
  const [record] = exchange.counters.upstreamDiagnostics;
  assert.equal(record.events.length, 16);
  assert(record.eventsDropped > 0);
  assert.equal(record.localClose.reason, "client-aborted");
  assert(record.localClose.sequence < record.events[0].sequence, "first cause survives even after its event leaves the bounded history");
  assert.equal(record.events.at(-1).event, "request-error");
  assert(record.events.every((event, index) => index === 0 || event.sequence > record.events[index - 1].sequence));
  assert.equal(exchange.counters.upstreamErrors, 1);
  exchange.upstream.close();
  await exchange.tracker.waitClosed(1000);
});

function transportLatch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function boundedTransportEvent(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`native transport event missing: ${label}`)), 4000);
    })]);
  } finally { clearTimeout(timer); }
}

// These servers implement only transport fixtures. They use ephemeral loopback
// ports and owned agents; no application, browser, shared port or database runs.
async function nativeResponseDrain(closeAt) {
  const counters = state();
  const tracker = createA208TransportTracker();
  const upstreamAgent = new http.Agent({ keepAlive: true });
  const browserAgent = new http.Agent({ keepAlive: true });
  const servers = [];
  const sockets = new Set();
  const socketClosures = [];
  const serverErrors = [];
  const backendReceived = transportLatch();
  const downstreamClosed = transportLatch();
  const firstClientChunk = transportLatch();
  const responseEnded = transportLatch();
  const responseClosed = transportLatch();
  const prefix = Buffer.from("native-response-prefix\n");
  const clientChunks = [];
  let browserRequest, browserResponse, upstreamRequest, upstreamResponse, proxyIncoming;
  let headerWrites = 0, workFailure, cleanupFailure;
  const ownSocket = socket => {
    if (sockets.has(socket)) return;
    sockets.add(socket);
    socketClosures.push(new Promise(resolve => socket.once("close", () => { sockets.delete(socket); resolve(); })));
  };
  const listen = async server => {
    servers.push(server);
    server.on("connection", ownSocket);
    server.on("error", error => serverErrors.push(error.code ?? "UNKNOWN"));
    await boundedTransportEvent(new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    }), "owned server listening");
    return `http://127.0.0.1:${server.address().port}`;
  };
  try {
    const upstreamOrigin = await listen(http.createServer((request, response) => {
      const chunks = [];
      request.on("data", chunk => chunks.push(Buffer.from(chunk)));
      request.on("error", () => {});
      request.on("end", () => backendReceived.resolve({ request, response, body: Buffer.concat(chunks) }));
    }));
    const transport = (origin, options, callback) => {
      upstreamRequest = http.request(origin, { ...options, agent: upstreamAgent }, response => {
        upstreamResponse = response;
        response.once("end", responseEnded.resolve);
        response.once("close", responseClosed.resolve);
        callback(response);
      });
      upstreamRequest.on("socket", ownSocket);
      return upstreamRequest;
    };
    const handler = createA208ProxyHandler({ backendUrl: upstreamOrigin, frontendOrigin, state: counters, request: transport, tracker });
    const proxyOrigin = await listen(http.createServer((incoming, outgoing) => {
      proxyIncoming = incoming;
      const originalWriteHead = outgoing.writeHead;
      outgoing.writeHead = function (...args) { headerWrites++; return originalWriteHead.apply(this, args); };
      outgoing.once("close", downstreamClosed.resolve);
      handler(incoming, outgoing);
    }));
    const requestPath = "/api/document-locks/salesOut/00000000-0000-4000-8000-000000000001";
    const requestBody = Buffer.from('{"lock":"native-contract-request"}');
    browserRequest = http.request(proxyOrigin, { path: requestPath, method: "DELETE", agent: browserAgent,
      headers: { "content-type": "application/json", "content-length": requestBody.length } }, response => {
      browserResponse = response;
      response.on("error", () => {}); // The browser intentionally leaves before the response completes.
      response.on("data", chunk => {
        clientChunks.push(Buffer.from(chunk));
        const received = Buffer.concat(clientChunks);
        if (received.length >= prefix.length) firstClientChunk.resolve(received);
      });
    });
    browserRequest.on("socket", ownSocket);
    browserRequest.on("error", () => {}); // Expected local cancellation before headers can emit ECONNRESET.
    browserRequest.end(requestBody);
    const received = await boundedTransportEvent(backendReceived.promise, "complete DELETE at upstream");
    assert.equal(received.request.method, "DELETE");
    assert.equal(received.request.url, requestPath);
    assert.deepEqual(received.body, requestBody);
    assert.equal(received.request.complete, true);
    const tail = Buffer.alloc(256 * 1024, 0x61);
    if (closeAt === "midstream") {
      received.response.writeHead(200, { "content-type": "application/octet-stream", "content-length": prefix.length + tail.length });
      received.response.write(prefix);
      assert.deepEqual(await boundedTransportEvent(firstClientChunk.promise, "first response bytes at browser"), prefix);
    }
    browserRequest.destroy();
    await boundedTransportEvent(downstreamClosed.promise, "downstream close");
    assert.equal(proxyIncoming.complete, true);
    assert.equal(proxyIncoming.aborted, false, "closing the response cannot invent an aborted submitted request");
    assert.equal(upstreamRequest.destroyed, false, "the upstream DELETE must remain alive until its response completes");
    if (closeAt === "before-headers") {
      assert.equal(headerWrites, 0);
      assert.equal(upstreamResponse, undefined);
      received.response.writeHead(200, { "content-type": "application/octet-stream", "content-length": prefix.length + tail.length });
      received.response.end(Buffer.concat([prefix, tail]));
    } else {
      assert.equal(headerWrites, 1);
      assert.equal(counters.responseDrainsStarted, 1);
      assert.equal(counters.responseDrainsCompleted ?? 0, 0);
      assert.equal(upstreamResponse.readableEnded, false);
      received.response.end(tail);
    }
    await boundedTransportEvent(responseEnded.promise, "drained native IncomingMessage end");
    await boundedTransportEvent(responseClosed.promise, "drained native IncomingMessage close");
    assert(upstreamResponse instanceof http.IncomingMessage);
    assert.equal(upstreamResponse.readableEnded, true);
    assert.equal(upstreamResponse.complete, true);
    assert.equal(upstreamResponse.aborted, false);
    assert.equal(counters.responseDrainsStarted, 1);
    assert.equal(counters.responseDrainsCompleted, 1);
    assert.equal(counters.upstreamErrors, 0);
    assert.deepEqual(counters.upstreamDiagnostics, []);
    if (closeAt === "before-headers") {
      assert.equal(headerWrites, 0, "late headers must never be written to the closed downstream");
      assert.equal(browserResponse, undefined);
    }
  } catch (error) { workFailure = error; }
  finally {
    try {
      const serverClosures = servers.filter(server => server.listening).map(server => new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      }));
      browserRequest?.destroy();
      upstreamAgent.destroy();
      browserAgent.destroy();
      for (const socket of sockets) socket.destroy();
      await boundedTransportEvent(Promise.all([...serverClosures, ...socketClosures]), "owned servers and sockets closed");
      await tracker.waitClosed(4000);
      assert(servers.every(server => !server.listening));
      assert.equal(sockets.size, 0);
      assert.equal(tracker.snapshot().pending, 0);
      assert.equal(counters.upstreamErrors, 0, "late errors during cleanup must remain failures");
      assert.deepEqual(serverErrors, []);
    } catch (error) { cleanupFailure = error; }
  }
  if (workFailure && cleanupFailure) throw new AggregateError([workFailure, cleanupFailure], "native response drain and resource cleanup failed");
  if (workFailure || cleanupFailure) throw workFailure ?? cleanupFailure;
}

test("R7 native DELETE response is consumed after downstream closes before headers", { timeout: 15_000 }, async () => {
  await nativeResponseDrain("before-headers");
});

test("R7 native DELETE response switches from forwarding to drain after downstream closes midstream", { timeout: 15_000 }, async () => {
  await nativeResponseDrain("midstream");
});

test("R7 draining is idempotent, does not cancel the request, and never excuses response errors or timeout", async () => {
  for (const fault of ["response-error", "timeout"]) {
    const exchange = httpTransport({ method: "DELETE", url: "/api/document-locks/salesOut/run-owned" });
    exchange.outgoing.destroy();
    exchange.outgoing.close();
    const response = new ControlledTransport();
    Object.assign(response, { statusCode: 200, headers: {} });
    exchange.respond(response);
    exchange.outgoing.close();
    assert.deepEqual(exchange.incoming.pipes, [exchange.upstream]);
    assert.equal(exchange.calls[0].options.method, "DELETE");
    assert.equal(exchange.upstream.destroyCalls.length, 0);
    assert.equal(response.resumeCalls, 1);
    assert.deepEqual(response.unpiped, [exchange.outgoing]);
    assert.deepEqual(response.pipes, []);
    assert.equal(exchange.outgoing.headersSent, false);
    assert.deepEqual(exchange.outgoing.writes, []);
    assert.equal(exchange.counters.responseDrainsStarted, 1);
    assert.equal(exchange.counters.responseDrainsCompleted ?? 0, 0);
    if (fault === "response-error") response.emit("error", transportError("EPIPE"));
    else exchange.upstream.timeout();
    assert.equal(exchange.counters.upstreamErrors, 1);
    const [record] = exchange.counters.upstreamDiagnostics;
    assert.equal(record.phase, "response-draining");
    assert.equal(record.errorCode, fault === "response-error" ? "EPIPE" : "ETIMEDOUT");
    if (fault === "timeout") assert.equal(record.localClose.reason, "upstream-timeout");
    response.close();
    exchange.upstream.close();
    await exchange.tracker.waitClosed(1000);
    assert.equal(exchange.counters.responseDrainsCompleted ?? 0, 0, "close without end is not completed consumption");
  }
});

import assert from "node:assert/strict";
import http from "node:http";

const FRONTEND = "http://127.0.0.1:5173";
export const A208_VIEWPORTS = Object.freeze([{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]);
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

async function apiJson(context, origin, pathname) {
  const response = await context.request.get(`${origin}${pathname}`, { maxRedirects: 0 });
  assert.equal(response.status(), 200, `A208 GET ${pathname.split("?")[0]}`);
  return response.json();
}
export async function awaitA208Action(waitForResult, action) {
  const pending = waitForResult();
  const [result] = await Promise.all([pending, Promise.resolve().then(action)]);
  return result;
}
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

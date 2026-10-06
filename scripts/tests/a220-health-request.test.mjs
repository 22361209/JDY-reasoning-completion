#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, request as realHttpRequest } from "node:http";
import { performance } from "node:perf_hooks";
import vm from "node:vm";
import { readClosedLoopbackHealth as exportedHealth } from "../helpers/regression-health-request.mjs";

// A220-R8 transport contract. Real network cases use the complete current helper
// source, substituting only node:http.request to attach independent observers.
// Fault-model cases below are explicitly simulated: they prove deadline/event
// handling, not OS socket behavior. No ERP service, database, or session is used.
const sourcePath = new URL("../helpers/regression-health-request.mjs", import.meta.url);
const source = await readFile(sourcePath, "utf8");
assert.equal(typeof exportedHealth, "function");
const importLine = 'import { request as httpRequest } from "node:http";';
const exportDeclaration = "export function readClosedLoopbackHealth(";
assert.equal(source.split(importLine).length, 2, "expected exactly one real HTTP import");
assert.equal(source.split(exportDeclaration).length, 2, "expected exactly one real exported helper");
const executableSource = source.replace(importLine, "")
  .replace(exportDeclaration, "function readClosedLoopbackHealth(") + "\nreadClosedLoopbackHealth;";
const script = new vm.Script(executableSource, { filename: sourcePath.pathname });
const cases = [], failures = [], unhandled = [];
const onUnhandled = error => unhandled.push({ name: error?.name, code: error?.code, message: error?.message });
process.on("unhandledRejection", onUnhandled);
const capture = promise => Promise.resolve(promise).then(value => ({ value }), error => ({ error }));
const normalize = value => JSON.parse(JSON.stringify(value));
const healthPath = "/api/system/health";

function loadHealth(httpRequest, timers = {}) {
  return script.runInContext(vm.createContext({
    URL, Error, Buffer, AbortSignal, httpRequest, setTimeout, clearTimeout, ...timers,
  }));
}
function makeObservedHealth() {
  const clients = [], events = new EventEmitter();
  const read = loadHealth((url, options, callback) => {
    assert.equal(url.protocol, "http:");
    assert.equal(url.hostname, "127.0.0.1");
    assert.equal(url.pathname, healthPath);
    assert.equal(options.method, "GET");
    assert.equal(options.agent, false, "health probe cannot borrow a pooled connection");
    const client = { requestClosed: false, responseClosed: false, socketClosed: false,
      bodyEnded: false, bytes: 0, closeOrder: [] };
    clients.push(client);
    const request = realHttpRequest(url, options, incoming => {
      client.response = incoming;
      incoming.on("data", chunk => { client.bytes += chunk.length; events.emit("data", client); });
      incoming.once("end", () => { client.bodyEnded = true; });
      incoming.once("close", () => { client.responseClosed = true; client.closeOrder.push("response"); });
      events.emit("response", client);
      callback(incoming);
    });
    client.request = request;
    request.once("socket", socket => {
      client.socket = socket;
      socket.once("close", () => { client.socketClosed = true; client.closeOrder.push("socket"); });
    });
    request.once("close", () => { client.requestClosed = true; client.closeOrder.push("request"); });
    return request;
  });
  return { read, clients, events };
}
function assertClosedBeforeTeardown(h, fixture, { response = true, complete = undefined } = {}) {
  assert.equal(fixture.teardownStarted, false, "server teardown must not supply client closure evidence");
  assert.equal(h.clients.length, 1, "the transport helper performs exactly one attempt");
  const client = h.clients[0];
  assert.equal(client.requestClosed, true, "request close observed before helper settlement");
  assert(client.socket, "a real client socket was observed");
  assert.equal(client.socketClosed, true, "socket close observed before helper settlement");
  assert.equal(client.socket.destroyed, true);
  assert.equal(client.request.reusedSocket, false);
  assert.equal(Boolean(client.response), response);
  if (response) {
    assert.equal(client.responseClosed, true, "response close observed before helper settlement");
    if (complete !== undefined) assert.equal(client.response.complete, complete);
  }
  assert.deepEqual(new Set(client.closeOrder), new Set(response ? ["request", "response", "socket"] : ["request", "socket"]));
  return client;
}
function requireFailure(outcome, { code, beforeHeaders = false, closed = true } = {}) {
  assert(outcome.error, "operation must reject, never return an apparently healthy result");
  const error = outcome.error;
  assert(error instanceof Error);
  if (code) assert.equal(error.code, code);
  assert.equal(error.transportClosed, closed);
  assert.equal(error.healthTimedOutBeforeHeaders, beforeHeaders,
    "only the local 1s pre-header deadline with proven closure is retryable as a startup timeout");
  return error;
}
function requireOneSecondDeadline(elapsedMs) {
  assert(elapsedMs >= 900, `1s budget must not expire early: ${elapsedMs}ms`);
  assert(elapsedMs < 3500, `request and bounded close deadlines exceeded: ${elapsedMs}ms`);
}
async function fixture(handler, action) {
  const state = { calls: [], sockets: new Set(), timers: new Set(), teardownStarted: false, events: new EventEmitter() };
  state.later = (callback, ms) => {
    const timer = setTimeout(() => { state.timers.delete(timer); callback(); }, ms);
    state.timers.add(timer); return timer;
  };
  const server = createServer((req, res) => {
    state.calls.push({ method: req.method, path: req.url });
    state.events.emit("request", req);
    req.resume();
    res.on("error", () => {});
    handler(req, res, state);
  });
  server.keepAliveTimeout = 60_000;
  server.on("connection", socket => {
    state.sockets.add(socket);
    socket.once("close", () => state.sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  state.url = `http://127.0.0.1:${server.address().port}${healthPath}`;
  try { return await action(state); }
  finally {
    state.teardownStarted = true;
    for (const timer of state.timers) clearTimeout(timer);
    server.closeAllConnections();
    for (const socket of state.sockets) socket.destroy();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}
function assertOneGet(f) { assert.deepEqual(f.calls, [{ method: "GET", path: healthPath }]); }
async function check(name, action, kind = "real-loopback-http") {
  const started = performance.now();
  try {
    const details = await action();
    const row = { name, kind, ok: true, elapsedMs: Math.round(performance.now() - started), ...(details ?? {}) };
    cases.push(row); console.log(`PASS ${kind}: ${name} (${row.elapsedMs}ms)`);
  } catch (error) {
    const row = { name, kind, ok: false, elapsedMs: Math.round(performance.now() - started),
      error: { name: error?.name, code: error?.code, message: error?.message, stack: error?.stack } };
    cases.push(row); failures.push(row); console.error(`FAIL ${kind}: ${name}\n${error?.stack ?? error}`);
  }
}

await check("complete chunked body closes request, response and socket before success", () => fixture((req, res, f) => {
  // The fixture permits keep-alive: the helper must still own and close its socket.
  res.writeHead(200, { "Content-Type": "application/json", Connection: "keep-alive" });
  res.write('{"status":'); f.later(() => res.end('"UP"}'), 30);
}, async f => {
  const h = makeObservedHealth();
  const result = await h.read(f.url);
  assert.deepEqual(normalize(result), { status: 200, text: '{"status":"UP"}', bodyConsumed: true, transportClosed: true });
  const client = assertClosedBeforeTeardown(h, f, { complete: true });
  assert.equal(client.bodyEnded, true); assert.equal(client.bytes, Buffer.byteLength(result.text));
  assertOneGet(f);
  return { observedClientCloseEvents: client.closeOrder };
}));

await check("no headers for 1s rejects only after actual client closure and marks startup timeout", () => fixture(() => {}, async f => {
  const h = makeObservedHealth(), started = performance.now();
  const outcome = await capture(h.read(f.url));
  requireOneSecondDeadline(performance.now() - started);
  requireFailure(outcome, { code: "A196_R14_HEALTH_REQUEST_TIMEOUT", beforeHeaders: true });
  assertClosedBeforeTeardown(h, f, { response: false }); assertOneGet(f);
}));

await check("truncated Content-Length rejects despite headers and closes every client resource", () => fixture((req, res, f) => {
  res.writeHead(200, { "Content-Length": "999" }); res.flushHeaders(); res.write('{"status":');
  f.later(() => res.destroy(), 30);
}, async f => {
  const h = makeObservedHealth(), outcome = await capture(h.read(f.url));
  requireFailure(outcome);
  const client = assertClosedBeforeTeardown(h, f, { complete: false });
  assert.equal(client.bodyEnded, false); assert(client.bytes > 0); assertOneGet(f);
}));

await check("headers with no body expire at 1s without pre-header retry classification", () => fixture((req, res) => {
  res.writeHead(200, { "Content-Length": "99" }); res.flushHeaders();
}, async f => {
  const h = makeObservedHealth(), started = performance.now();
  requireFailure(await capture(h.read(f.url)), { code: "A196_R14_HEALTH_REQUEST_TIMEOUT" });
  requireOneSecondDeadline(performance.now() - started);
  const client = assertClosedBeforeTeardown(h, f, { complete: false });
  assert.equal(client.bytes, 0); assertOneGet(f);
}));

await check("ongoing partial body cannot extend the fixed 1s operation deadline", () => fixture((req, res, f) => {
  res.writeHead(200, { "Content-Length": "9999" }); res.flushHeaders(); res.write('{');
  const drip = () => { if (!res.destroyed) { res.write(" "); f.later(drip, 100); } };
  f.later(drip, 100);
}, async f => {
  const h = makeObservedHealth(), started = performance.now();
  requireFailure(await capture(h.read(f.url)), { code: "A196_R14_HEALTH_REQUEST_TIMEOUT" });
  requireOneSecondDeadline(performance.now() - started);
  const client = assertClosedBeforeTeardown(h, f, { complete: false });
  assert(client.bytes > 1, "multiple chunks arrived while the absolute deadline stayed active");
  assertOneGet(f);
}));

await check("external abort before headers closes the client and never becomes a startup timeout", () => fixture(() => {}, async f => {
  const h = makeObservedHealth(), controller = new AbortController();
  const arrived = once(f.events, "request");
  const pending = capture(h.read(f.url, { signal: controller.signal }));
  await arrived; controller.abort();
  requireFailure(await pending, { code: "ABORT_ERR" });
  assertClosedBeforeTeardown(h, f, { response: false }); assertOneGet(f);
}));

await check("external abort after a body chunk closes response, request and socket", () => fixture((req, res) => {
  res.writeHead(200, { "Content-Length": "9999" }); res.flushHeaders(); res.write('{"status":');
}, async f => {
  const h = makeObservedHealth(), controller = new AbortController();
  const chunk = once(h.events, "data");
  const pending = capture(h.read(f.url, { signal: controller.signal }));
  await chunk; controller.abort();
  requireFailure(await pending, { code: "ABORT_ERR" });
  const client = assertClosedBeforeTeardown(h, f, { complete: false });
  assert(client.bytes > 0); assertOneGet(f);
}));

await check("already aborted signal creates no request and is closed without retry eligibility", () => fixture((req, res) => res.end("unexpected"), async f => {
  const h = makeObservedHealth();
  requireFailure(await capture(h.read(f.url, { signal: AbortSignal.abort() })), { code: "ABORT_ERR" });
  assert.equal(f.teardownStarted, false); assert.equal(h.clients.length, 0); assert.equal(f.calls.length, 0);
}));

await check("redirect response is consumed and closed without following its Location", () => fixture((req, res) => {
  res.writeHead(302, { Location: "/must-not-follow" }); res.end("redirect body");
}, async f => {
  const h = makeObservedHealth();
  assert.deepEqual(normalize(await h.read(f.url)), { status: 302, text: "redirect body", bodyConsumed: true, transportClosed: true });
  assertClosedBeforeTeardown(h, f, { complete: true }); assertOneGet(f);
}));

for (const [name, status, body] of [
  ["HTTP failure remains visible to the caller", 503, '{"status":"DOWN"}'],
  ["invalid JSON remains visible for caller validation", 200, "not-json"],
  ["wrong service identity is not upgraded or rewritten by transport", 200, '{"status":"UP","service":"other-service"}'],
]) {
  await check(name, () => fixture((req, res) => { res.writeHead(status); res.end(body); }, async f => {
    const h = makeObservedHealth();
    assert.deepEqual(normalize(await h.read(f.url)), { status, text: body, bodyConsumed: true, transportClosed: true });
    assertClosedBeforeTeardown(h, f, { complete: true }); assertOneGet(f);
  }));
}

await check("body over 64 KiB fails with proven closure instead of returning truncated text", () => fixture((req, res) => {
  res.writeHead(200, { "Content-Length": "1000000" });
  res.write(Buffer.alloc(64 * 1024 + 1, "x"));
}, async f => {
  const h = makeObservedHealth();
  requireFailure(await capture(h.read(f.url)), { code: "A196_R14_HEALTH_BODY_TOO_LARGE" });
  const client = assertClosedBeforeTeardown(h, f, { complete: false });
  assert(client.bytes > 64 * 1024); assertOneGet(f);
}));

await check("unsafe targets refuse before constructing any HTTP request", async () => {
  const h = makeObservedHealth();
  const targets = [
    "https://127.0.0.1:12345/api/system/health",
    "http://localhost:12345/api/system/health",
    "http://[::1]:12345/api/system/health",
    "http://192.0.2.1:12345/api/system/health",
    "http://127.0.0.1.example.invalid:12345/api/system/health",
    "http://user:password@127.0.0.1:12345/api/system/health",
    "http://127.0.0.1/api/system/health",
    "http://127.0.0.1:12345/api/system/health/",
    "http://127.0.0.1:12345/api/system/logout",
    "http://127.0.0.1:12345/api/system/health?probe=1",
    "http://127.0.0.1:12345/api/system/health#fragment",
    "not a URL",
  ];
  for (const target of targets) {
    const outcome = await capture(Promise.resolve().then(() => h.read(target)));
    assert(outcome.error, `unsafe target accepted: ${target}`);
    assert.equal(h.clients.length, 0);
  }
  return { rejectedBeforeRequest: targets.length };
}, "real-source-validation");

await check("refused connection is a closed ECONNREFUSED, not a 1s startup timeout", async () => {
  const reservation = createServer(); reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const h = makeObservedHealth();
  requireFailure(await capture(h.read(`http://127.0.0.1:${port}${healthPath}`)), { code: "ECONNREFUSED" });
  assertClosedBeforeTeardown(h, { teardownStarted: false }, { response: false });
});

// Deterministic EventEmitter + virtual timer fault injection. These cases load
// the exact same helper source. destroy() deliberately does not imply close.
function manualClock() {
  let now = 0, sequence = 0;
  const timers = new Map();
  return {
    get now() { return now; },
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { at: now + delay, callback }); return id; },
    clearTimeout(id) { timers.delete(id); },
    async advance(target) {
      assert(target >= now);
      for (;;) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        const [id, timer] = next; now = timer.at; timers.delete(id); timer.callback();
        await Promise.resolve(); await Promise.resolve();
      }
      now = target; await Promise.resolve(); await Promise.resolve();
    },
  };
}
function simulatedTransport(clock, schedule) {
  const state = { closeEvents: [], destroyCalls: [], objects: {} };
  const object = name => {
    const emitter = new EventEmitter();
    emitter.destroy = () => { emitter.destroyed = true; state.destroyCalls.push(name); return emitter; };
    emitter.once("close", () => state.closeEvents.push(name));
    state.objects[name] = emitter; return emitter;
  };
  const request = object("request"), socket = object("socket"), response = object("response");
  response.statusCode = 200; response.complete = false;
  const httpRequest = (url, options, callback) => {
    assert.equal(options.method, "GET"); assert.equal(options.agent, false);
    request.end = () => {
      clock.setTimeout(() => request.emit("socket", socket), 0);
      schedule({ request, socket, response, callback, clock });
    };
    return request;
  };
  const read = loadHealth(httpRequest, { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  return { state, read };
}

await check("body end cancels operation timer while three close events may arrive after original 1s", async () => {
  const clock = manualClock();
  const model = simulatedTransport(clock, ({ request, socket, response, callback }) => {
    clock.setTimeout(() => { callback(response); response.emit("data", Buffer.from("complete")); }, 100);
    clock.setTimeout(() => { response.complete = true; response.emit("end"); }, 900);
    clock.setTimeout(() => response.emit("close"), 1100);
    clock.setTimeout(() => request.emit("close"), 1150);
    clock.setTimeout(() => socket.emit("close"), 1200);
  });
  let settled = false;
  const pending = capture(model.read("http://127.0.0.1:12345/api/system/health"));
  pending.then(() => { settled = true; });
  await clock.advance(1001);
  assert.equal(settled, false, "the expired original operation deadline cannot override completed body");
  assert.deepEqual(model.state.closeEvents, []);
  await clock.advance(1199);
  assert.equal(settled, false, "must still wait for the final socket close");
  await clock.advance(1200);
  const outcome = await pending;
  assert.equal(outcome.error, undefined);
  assert.deepEqual(normalize(outcome.value), { status: 200, text: "complete", bodyConsumed: true, transportClosed: true });
  assert.deepEqual(model.state.closeEvents, ["response", "request", "socket"]);
  return { bodyEndAtMs: 900, lastCloseAtMs: 1200, originalOperationDeadlineMs: 1000, closeDeadlineMs: 1900 };
}, "simulated-events-and-clock");

await check("destroyed socket without close stays unknown and rejects at independent close deadline", async () => {
  const clock = manualClock();
  const model = simulatedTransport(clock, ({ request, response, callback }) => {
    clock.setTimeout(() => { callback(response); response.emit("data", Buffer.from("complete")); }, 10);
    clock.setTimeout(() => { response.complete = true; response.emit("end"); }, 100);
    clock.setTimeout(() => { response.emit("close"); request.emit("close"); }, 200);
    // Socket.destroyed becomes true, but no socket close event is supplied.
  });
  let settled = false;
  const pending = capture(model.read("http://127.0.0.1:12345/api/system/health"));
  pending.then(() => { settled = true; });
  await clock.advance(1099);
  assert.equal(settled, false);
  assert.equal(model.state.objects.socket.destroyed, true, "destroy was attempted, not treated as proof");
  assert.deepEqual(model.state.closeEvents, ["response", "request"]);
  await clock.advance(1100);
  requireFailure(await pending, { code: "A196_R14_HEALTH_CLOSE_UNPROVEN", closed: false });
  return { bodyEndAtMs: 100, closeDeadlineMs: 1100, missingCloseEvent: "socket" };
}, "simulated-events-and-clock");

await new Promise(resolve => setImmediate(resolve));
process.removeListener("unhandledRejection", onUnhandled);
if (unhandled.length) failures.push({ name: "unhandled rejections", unhandled });
console.log(JSON.stringify({
  ok: failures.length === 0, count: cases.length, passed: cases.filter(row => row.ok).length,
  failed: failures.length, unhandledRejections: unhandled, cases,
  source: { path: sourcePath, sha256: createHash("sha256").update(source).digest("hex") },
  boundary: "Real loopback client close events are asserted before fixture teardown. The last two cases are explicitly simulated event/timer fault models. HTTP status, JSON and service identity validation remains the A196 caller's responsibility; its driver contract is separate. No ERP HTTP/DB/session/service lifecycle is exercised.",
}, null, 2));
if (failures.length) process.exitCode = 1;

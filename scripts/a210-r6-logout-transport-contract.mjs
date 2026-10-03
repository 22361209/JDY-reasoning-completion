#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, request as realHttpRequest } from "node:http";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import vm from "node:vm";

const authSource = await readFile(new URL("./helpers/regression-auth.mjs", import.meta.url), "utf8");
const a142Source = await readFile(new URL("./a142-sales-return-regression.mjs", import.meta.url), "utf8");
const authStart = authSource.indexOf("function logoutHttpRequest("), authEnd = authSource.indexOf("export async function installApiSessionInBrowser", authStart);
const originStart = authSource.indexOf("function canonicalOrigin("), originEnd = authSource.indexOf("function readRuntimeCredentials", originStart);
assert(authStart > 0 && authEnd > authStart && originStart > 0 && originEnd > originStart);
const realSource = authSource.slice(originStart, originEnd) + authSource.slice(authStart, authEnd).replace("export async function", "async function");
const cases = [], secret = "R6-contract-only-cookie-never-log";
const failures = [];
process.on("unhandledRejection", error => failures.push(error));
const digest = text => createHash("sha256").update(text).digest("hex");

async function check(name, action) { const start = Date.now(); await action(); cases.push({name, elapsedMs: Date.now() - start}); }
function makeAuth(options = {}) {
  const clients = [];
  const context = vm.createContext({URL, Error, Date, Number, Set, JSON, AbortSignal,
    readRuntimeCredentials: () => options.suiteCredentials === true, mainApiBase: "http://127.0.0.1:8080",
    httpRequest: (url, requestOptions, callback) => {
      assert.equal(requestOptions.agent, false);
      assert(requestOptions.signal instanceof AbortSignal);
      const state = {socketClosed: false, requestClosed: false, reused: null}; clients.push(state);
      const request = realHttpRequest(url, requestOptions, callback);
      request.once("socket", socket => { state.socket = socket; socket.once("close", () => { state.socketClosed = true; }); });
      request.once("close", () => { state.requestClosed = true; state.reused = request.reusedSocket; });
      return request;
    }
  });
  const methods = new vm.Script(realSource + "\n({logoutApiSession, logoutHttpRequest})").runInContext(context);
  return {logout: methods.logoutApiSession, request: methods.logoutHttpRequest, clients};
}
async function fixture(mode, action) {
  const calls = [], sockets = new Set(), socketIds = new Map();
  let sequence = 0;
  const server = createServer((req, res) => {
    const kind = req.url === "/api/system/logout" ? "logout" : "session-probe";
    assert(["/api/system/logout", "/api/system/session"].includes(req.url));
    assert.equal(req.headers.cookie, secret);
    calls.push({kind, method: req.method, socket: socketIds.get(req.socket)});
    req.resume(); res.on("error", () => {});
    if (mode === `${kind}-reset`) { req.socket.destroy(); return; }
    if (mode === `${kind}-timeout`) return;
    if (mode === `${kind}-truncated`) {
      res.writeHead(200, {"Content-Length": "999"}); res.flushHeaders(); res.write('{"authenticated":');
      setTimeout(() => res.destroy(), 20); return;
    }
    if (mode === `${kind}-body-timeout`) {
      res.writeHead(200, {"Content-Length": "999"}); res.flushHeaders(); res.write('{"authenticated":'); return;
    }
    if (mode === `${kind}-redirect`) {
      res.writeHead(302, {Location: "http://example.invalid/must-not-follow"}); res.end("redirect body"); return;
    }
    if (mode === `${kind}-status`) { res.writeHead(503); res.end(secret); return; }
    // Server permits reuse; the client must still close and create a new socket.
    res.writeHead(200, {"Content-Type": "application/json", Connection: "keep-alive"});
    if (kind === "logout") res.end('{"ok":true}');
    else res.end(mode === "invalid-json" ? secret : JSON.stringify({authenticated: mode === "authenticated"}));
  });
  server.keepAliveTimeout = 60_000;
  server.on("connection", socket => { sockets.add(socket); socketIds.set(socket, ++sequence); socket.once("close", () => sockets.delete(socket)); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  try { await action({origin, calls, sockets}); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
function assertClientClosure(clients) {
  assert(clients.length > 0);
  for (const client of clients) {
    assert.equal(client.requestClosed, true); assert.equal(client.socketClosed, true);
    assert.equal(client.reused, false); assert.equal(client.socket.destroyed, true);
  }
}
await check("two logouts each use separate POST/probe sockets and close before completion", () => fixture("success", async ({origin, calls}) => {
  const h = makeAuth();
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(JSON.parse(JSON.stringify(await h.logout(origin, secret))), {authenticated: false});
    assertClientClosure(h.clients);
  }
  assert.equal(calls.length, 4); assert.equal(new Set(calls.map(x => x.socket)).size, 4);
  assert.deepEqual(calls.map(x => x.method), ["POST", "GET", "POST", "GET"]);
}));
for (const [mode, stage, count] of [
  ["logout-reset", "logout-fetch", 1], ["session-probe-reset", "session-probe-fetch", 2],
  ["logout-truncated", "logout-body", 1], ["session-probe-truncated", "session-probe-body", 2],
  ["logout-status", "logout-validation", 1], ["session-probe-status", "session-probe-validation", 2],
  ["logout-redirect", "logout-validation", 1], ["session-probe-redirect", "session-probe-validation", 2],
  ["invalid-json", "session-probe-validation", 2], ["authenticated", "session-probe-validation", 2],
  ["logout-timeout", "logout-fetch", 1], ["session-probe-timeout", "session-probe-fetch", 2],
  ["session-probe-body-timeout", "session-probe-body", 2]
]) {
  await check(`${mode}: one attempt, safe error, actual sockets closed`, () => fixture(mode, async ({origin, calls}) => {
    const h = makeAuth();
    await assert.rejects(h.logout(origin, secret), error => {
      assert.equal(error.code, "REGRESSION_LOGOUT_FAILED"); assert.equal(error.diagnostic.stage, stage);
      assert(!error.message.includes(secret) && !JSON.stringify(error).includes(secret));
      assert(!error.message.includes(origin) && !error.message.includes("example.invalid"));
      if (mode.includes("timeout")) assert(error.diagnostic.elapsedMs >= 9_000 && error.diagnostic.elapsedMs < 15_000);
      return true;
    });
    assert.equal(calls.length, count); assert.equal(new Set(calls.map(x => x.socket)).size, count);
    assertClientClosure(h.clients);
  }));
}
for (const origin of ["https://127.0.0.1:1", "http://example.invalid", "http://user:password@localhost:1",
  "http://127.0.0.1:1/path", "http://127.0.0.1:1?query=1", "http://127.0.0.1:1#fragment"]) {
  await check("noncanonical origin refuses before creating a request", async () => {
    const h = makeAuth(); await assert.rejects(h.logout(origin, secret)); assert.equal(h.clients.length, 0);
  });
}
await check("suite credentials still refuse a non-main origin before request", async () => {
  const h = makeAuth({suiteCredentials: true}); await assert.rejects(h.logout("http://127.0.0.1:1", secret), /non-main/);
  assert.equal(h.clients.length, 0);
});
await check("invalid headers fail construction without sending or leaking the cookie", () => fixture("success", async ({origin, calls}) => {
  const h = makeAuth(); await assert.rejects(h.logout(origin, secret + "\ninvalid"), error => {
    assert.equal(error.diagnostic.stage, "logout-fetch"); assert(!error.message.includes(secret)); return true;
  });
  assert.equal(calls.length, 0); assert(h.clients.every(client => !client.socket));
}));
await check("already aborted signal closes the attempted request without sending", () => fixture("success", async ({origin, calls}) => {
  const h = makeAuth(); await assert.rejects(h.request(`${origin}/api/system/logout`, {
    method: "POST", headers: {Cookie: secret}, signal: AbortSignal.abort()
  }));
  assert.equal(calls.length, 0); assert.equal(h.clients.length, 1);
  assert.equal(h.clients[0].requestClosed, true); assert(!h.clients[0].socket);
}));
const trackStart = a142Source.indexOf("function trackLogoutRequest("), trackEnd = a142Source.indexOf("async function settlePendingRequests", trackStart);
const serialStart = a142Source.indexOf("async function logoutSessions()"), serialEnd = a142Source.indexOf("function cleanupSchema(", serialStart);
assert(trackStart > 0 && trackEnd > trackStart && serialStart > 0 && serialEnd > serialStart);
for (const uncertain of [false, true]) {
  await check(`serial actors continue after failure; prior business uncertainty ${uncertain} unchanged`, async () => {
    const pendingRequests = new Set(), attempts = [], actorFixtures = {};
    let active = 0, maximum = 0;
    for (const key of ["first", "second", "third"]) actorFixtures[key] = {logout: async () => {
      attempts.push(key); active++; maximum = Math.max(maximum, active);
      try { await sleep(10); if (key !== "second") throw new Error(`mock ${key} failure`); }
      finally { active--; }
    }};
    const context = vm.createContext({Error, AggregateError, pendingRequests, actorFixtures,
      cookies: {first: "one", second: "two", third: "three", unused: ""}, requestOutcomeUncertain: uncertain});
    const logout = new vm.Script(a142Source.slice(trackStart, trackEnd) + a142Source.slice(serialStart, serialEnd) + "\nlogoutSessions").runInContext(context);
    await assert.rejects(logout(), error => { assert(error instanceof AggregateError); assert.equal(error.errors.length, 2); return true; });
    assert.deepEqual(attempts, ["first", "second", "third"]); assert.equal(maximum, 1); assert.equal(pendingRequests.size, 0);
    assert.equal(context.requestOutcomeUncertain, uncertain);
  });
}
await sleep(0); assert.deepEqual(failures, []);
console.log(JSON.stringify({ok: true, count: cases.length, cases, unhandledRejections: 0,
  sourceDigests: {"scripts/helpers/regression-auth.mjs": digest(authSource), "scripts/a142-sales-return-regression.mjs": digest(a142Source)},
  scope: "Actual source with real loopback HTTP sockets and only credential-cache substitution. No ERP API/database/session was used; guarded exported-helper integration is a separate contract."}, null, 2));

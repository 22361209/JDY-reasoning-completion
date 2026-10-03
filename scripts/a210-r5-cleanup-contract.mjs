#!/usr/bin/env node
// Actual-source control-flow contracts. I/O is modeled; PostgreSQL behavior and
// browser/business acceptance are separately exercised by the standard runner.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const source = await readFile(new URL("./a142-sales-return-regression.mjs", import.meta.url), "utf8");
const authSource = await readFile(new URL("./helpers/regression-auth.mjs", import.meta.url), "utf8");
const ownedSource = await readFile(new URL("./helpers/regression-owned-account-set-fixture.mjs", import.meta.url), "utf8");
const cases = [];
async function check(name, action) { await action(); cases.push(name); }
const clone = value => JSON.parse(JSON.stringify(value));
const balance = { id: "11111111-1111-4111-8111-111111111111", account_set_id: "22222222-2222-4222-8222-222222222222",
  product_id: "33333333-3333-4333-8333-333333333333", warehouse_id: "44444444-4444-4444-8444-444444444444",
  qty_on_hand: "100.0000", qty_available: "98.0000", qty_reserved: "2.0000", unit_cost: "1.230000",
  amount: "123.0000", version: "42", created_at: "2026-10-01T00:00:00+00:00", updated_at: "2026-10-01T00:01:00+00:00" };

function a142(options = {}) {
  const events = [], sql = [];
  const end = source.indexOf("let runError = null;");
  assert(end > 0);
  const text = source.slice(0, end).replace(/^import[\s\S]*?from "[^"]+";\n/gm, "")
    .replaceAll("import.meta.dirname", JSON.stringify(path.dirname(new URL(import.meta.url).pathname)));
  const context = vm.createContext({ Error, AggregateError, URL, path, randomUUID, setTimeout, clearTimeout,
    db: statement => { sql.push(statement); if (options.sqlFailure) throw new Error("modeled SQL CAS refusal"); return ""; } });
  const methods = new vm.Script(text + `\n({
    trackRequest, trackLogoutRequest, settlePendingRequests, logoutSessions, cleanupSchema, cleanup,
    state: () => ({ uncertain: requestOutcomeUncertain, pending: pendingRequests.size, evidence }),
    configure(o) {
      controlledInventoryCapability = true; fixtureWritesAttempted = true;
      sharedStockBaseline = { balance: o.balance }; sharedStockCleanupAuthorized = o.authorized;
      replayTenant = {schemaName: 'tenant_contract'};
      cookies = {admin: 'contract-cookie'}; actorFixtures.admin = {logout: o.logout};
      ownedAccountSet = o.owned; closeBrowserClients = o.closeBrowser;
      persistBusinessRecovery = o.persist; recoverFailureSafeState = o.recover;
      cleanupLowRole = o.role; residueCounts = o.residue; dbScalar = db;
      if (o.schema) cleanupSchema = o.schema;
      artifacts.returns.public.push('A142-contract-owned');
    }
  })`).runInContext(context);
  methods.configure({ balance, authorized: options.authorized !== false,
    logout: async () => { events.push("logout"); if (options.logoutFailure) throw new Error("modeled logout failure"); },
    closeBrowser: async () => { events.push("browser"); if (options.browserFailure) {
      await methods.trackRequest(Promise.reject(new Error("modeled browser write failure")));
    } },
    persist: stage => { events.push(stage); if (options.persistFailure) throw new Error("modeled persistence failure"); },
    recover: async () => { events.push("recover"); if (options.recoveryFailure) throw new Error("modeled recovery failure"); },
    role: () => events.push("role"), residue: () => ({public: {rows: options.residue ? 1 : 0}, replay: {rows: 0}}),
    schema: options.realSchema ? null : schema => events.push(`delete:${schema}`),
    owned: {
      drain: async ({clientsClosed}) => { events.push("drain"); assert.equal(clientsClosed, true);
        if (options.drainFailure) throw new Error("modeled fence or ownership refusal"); },
      cleanupIdentities: async () => { events.push("identities"); if (options.identityFailure) throw new Error("modeled identity failure"); },
      cleanup: async ({businessRestored}) => { events.push("tenant-check");
        if (!businessRestored || options.identityFailure || options.drainFailure) throw new Error("modeled tenant retain");
        events.push("tenant-drop"); },
      evidence: () => ({modeled: true})
    }
  });
  return {methods, events, sql};
}

await check("business rejection remains uncertain after successful logout", async () => {
  const h = a142(); await assert.rejects(h.methods.trackRequest(Promise.reject(new Error("business outcome unknown"))));
  await h.methods.logoutSessions(); await h.methods.settlePendingRequests();
  assert.equal(h.methods.state().uncertain, true); assert.equal(h.methods.state().pending, 0);
  await assert.rejects(h.methods.cleanup());
  assert(!h.events.includes("recover") && !h.events.some(x => x.startsWith("delete:")) && !h.events.includes("tenant-drop"));
});
await check("logout pending settles without clearing an earlier business uncertainty", async () => {
  const h = a142(); let reject;
  const pending = h.methods.trackLogoutRequest(new Promise((_, r) => { reject = r; }));
  assert.equal(h.methods.state().pending, 1); const settled = h.methods.settlePendingRequests();
  reject(new Error("logout only")); await assert.rejects(pending); await settled;
  assert.equal(h.methods.state().uncertain, false); assert.equal(h.methods.state().pending, 0);
  await assert.rejects(h.methods.trackRequest(Promise.reject(new Error("business unknown"))));
  await assert.rejects(h.methods.trackLogoutRequest(Promise.reject(new Error("logout again"))));
  assert.equal(h.methods.state().uncertain, true);
});
await check("logout-only failure permits proven cleanup but the whole run fails", async () => {
  const h = a142({logoutFailure: true}); await assert.rejects(h.methods.cleanup(), /logout/);
  assert.equal(h.methods.state().uncertain, false);
  assert.equal(h.methods.state().evidence.cleanup.businessRestored, true);
  assert(h.events.includes("tenant-drop"));
  assert.deepEqual(h.events, ["browser", "before-cleanup", "recover", "logout", "drain",
    "delete:tenant_contract", "delete:public", "identities", "role", "tenant-check", "tenant-drop", "after-cleanup"]);
  assert.equal(h.methods.state().evidence.cleanup.phaseErrors[0].phase, "logout");
});
for (const flag of ["browserFailure", "persistFailure", "recoveryFailure", "drainFailure"]) {
  await check(`${flag} retains business fixtures and tenant`, async () => {
    const h = a142({[flag]: true}); await assert.rejects(h.methods.cleanup());
    assert(!h.events.some(x => x.startsWith("delete:")) && !h.events.includes("tenant-drop"));
    assert(h.events.includes("identities"), "identity cleanup still attempts independently");
  });
}
for (const flag of ["identityFailure", "residue"]) {
  await check(`${flag} retains tenant`, async () => {
    const h = a142({[flag]: true}); await assert.rejects(h.methods.cleanup());
    assert(!h.events.includes("tenant-drop"));
    if (flag === "identityFailure") assert(!h.events.includes("role"));
  });
}
await check("normal cleanup order remains complete", async () => {
  const h = a142(); await h.methods.cleanup();
  assert(h.events.includes("tenant-drop")); assert.equal(h.methods.state().evidence.cleanup.phaseErrors, undefined);
});
await check("public deletion binds the complete restored balance and owned coordinate in one transaction", () => {
  const h = a142({realSchema: true}); h.methods.cleanupSchema("public"); assert.equal(h.sql.length, 1);
  const sql = h.sql[0], guard = sql.indexOf("DO $a142_business_stock_guard$"), deletion = sql.indexOf("DELETE FROM");
  const guardSql = sql.slice(guard, sql.indexOf("END $a142_business_stock_guard$;", guard));
  assert(sql.indexOf("BEGIN;") < guard && guard < deletion && sql.indexOf("FOR UPDATE") < deletion);
  assert(sql.includes(JSON.stringify(balance)) && sql.includes("locked_balance IS DISTINCT FROM"));
  for (const [field, value] of Object.entries(balance).filter(([key]) => key.endsWith("_id"))) {
    assert(sql.includes(`txn.${field}='${value}'::uuid`));
  }
  assert(sql.includes("to_jsonb(balance)") && sql.includes("owned shared postings remain"));
  assert(sql.includes("txn.source_bill_no='A142-contract-owned'") && sql.includes("OR txn.source_bill_id="));
  assert(guardSql.includes(`PERFORM 1 FROM public.inv_stock_balance WHERE id='${balance.id}'::uuid FOR UPDATE;`));
  assert(/IF EXISTS \(SELECT 1 FROM public\.inv_stock_txn txn[\s\S]+THEN\s+RAISE EXCEPTION/.test(guardSql));
  assert(!/\b(?:INSERT|DELETE)\b|\bUPDATE\s+(?:public|"public")\s*\./i.test(guardSql));
  assert(sql.includes('DELETE FROM "public"."inv_stock_txn" txn\n    USING "public"."md_warehouse" warehouse\n    WHERE txn.warehouse_id=warehouse.id AND warehouse.code='));
  assert.equal(h.methods.state().evidence.cleanup.sharedStockRecheckedBeforeDeletion, true);
});
await check("unrestored inventory refuses before SQL", () => {
  const h = a142({realSchema: true, authorized: false}); assert.throws(() => h.methods.cleanupSchema("public"));
  assert.equal(h.sql.length, 0);
});
await check("modeled SQL rejection does not claim a recheck or remove the tenant", async () => {
  const h = a142({realSchema: true, sqlFailure: true}); await assert.rejects(h.methods.cleanup(), /SQL CAS refusal/);
  assert.equal(h.methods.state().evidence.cleanup.sharedStockRecheckedBeforeDeletion, undefined);
  assert.equal(h.methods.state().evidence.cleanup.businessRestored, false); assert(!h.events.includes("tenant-drop"));
});

const authStart = authSource.indexOf("function logoutFailure(");
const authEnd = authSource.indexOf("export async function installApiSessionInBrowser", authStart);
assert(authStart > 0 && authEnd > authStart);
const authText = authSource.slice(authStart, authEnd).replace("export async function", "async function");
const secret = "NEVER-EMIT-contract-cookie-password-body-header-stderr";
function auth(options = {}) {
  const calls = [], timeouts = [], bodies = [];
  const injected = new TypeError(secret, {cause: Object.assign(new Error(secret), {code: options.unknownCode ? secret : "UND_ERR_SOCKET"})});
  if (options.cyclic) injected.cause = injected;
  const context = vm.createContext({ Error, Date, Number, Set, JSON,
    canonicalOrigin: base => new URL(base).origin, readRuntimeCredentials: () => true, mainApiBase: "http://127.0.0.1:8080",
    AbortSignal: {timeout: ms => { timeouts.push(ms); return "modeled-signal"; }},
    logoutHttpRequest: async (url, init) => {
      const kind = url.endsWith("/logout") ? "logout" : "session-probe";
      calls.push({kind, method: init.method ?? "GET"});
      if (options.fail === `${kind}-fetch`) throw injected;
      return {status: options.fail === `${kind}-validation` ? 503 : 200,
        ok: options.fail !== `${kind}-validation`, text: async () => {
          bodies.push(kind); if (options.fail === `${kind}-body`) throw injected;
          if (kind === "logout") return secret;
          return options.badJson ? secret : JSON.stringify({authenticated: options.authenticated ?? false});
        }};
    }
  });
  const methods = new vm.Script(authText + "\n({logoutApiSession, logoutFailure})").runInContext(context);
  return {methods, calls, timeouts, bodies};
}
for (const stage of ["logout-fetch", "logout-body", "logout-validation", "session-probe-fetch", "session-probe-body", "session-probe-validation"]) {
  await check(`${stage} reports only fixed diagnostics and never retries`, async () => {
    const h = auth({fail: stage}); let error;
    try { await h.methods.logoutApiSession("http://127.0.0.1:8080", secret); } catch (e) { error = e; }
    assert(error); assert.equal(error.diagnostic.stage, stage); assert.equal(error.code, "REGRESSION_LOGOUT_FAILED");
    assert(!JSON.stringify(error).includes(secret) && !error.message.includes(secret) && !error.stack.includes(secret));
    assert.equal(h.calls.length, stage.startsWith("logout") ? 1 : 2);
    assert(h.timeouts.every(ms => ms === 10000));
    if (stage.endsWith("-validation")) assert.equal(error.diagnostic.status, 503);
  });
}
for (const [name, options] of [["invalid session JSON", {badJson: true}], ["still authenticated", {authenticated: true}],
  ["unknown code", {fail: "logout-fetch", unknownCode: true}], ["cyclic cause", {fail: "logout-fetch", cyclic: true}]]) {
  await check(`${name} is safe and fails`, async () => {
    const h = auth(options); await assert.rejects(h.methods.logoutApiSession("http://127.0.0.1:8080", secret), error => {
      assert(!JSON.stringify(error).includes(secret) && !error.message.includes(secret));
      assert(error.diagnostic.causes.length <= 4); return true;
    });
  });
}
await check("logout success consumes both bodies and keeps result shape", async () => {
  const h = auth(); assert.deepEqual(clone(await h.methods.logoutApiSession("http://127.0.0.1:8080", secret)), {authenticated: false});
  assert.deepEqual(h.bodies, ["logout", "session-probe"]); assert.deepEqual(h.calls, [{kind: "logout", method: "POST"}, {kind: "session-probe", method: "GET"}]);
  assert.deepEqual(h.timeouts, [10000, 10000]);
});
await check("non-main origin still refuses before network", async () => {
  const h = auth(); await assert.rejects(h.methods.logoutApiSession("http://127.0.0.1:9999", secret), /non-main/);
  assert.equal(h.calls.length, 0);
});
const actorStart = authSource.indexOf("  async function logout(cookie) {");
const actorEnd = authSource.indexOf("  async function confirmReleased", actorStart);
assert(actorStart > 0 && actorEnd > actorStart);
for (const stage of ["redis-snapshot", "logout-api", "redis-release", "redis-residue", "missing-session", "success"]) {
  await check(`actor ${stage} only marks a proven release`, async () => {
    const releasedCookies = new Set(), events = [];
    const context = vm.createContext({Error, Date, releasedCookies, apiBase: "mock", username: "mock",
      logoutFailure: auth().methods.logoutFailure,
      captureRedisSessionForCookie: () => { events.push("snapshot"); if (stage === "redis-snapshot") throw new Error(secret);
        if (stage === "missing-session") throw Object.assign(new Error(secret), {code: "REGRESSION_REDIS_SESSION_NOT_FOUND"}); return {}; },
      logoutApiSession: async () => { events.push("api"); if (stage === "logout-api") throw new Error("already sanitized auth failure"); },
      verifyRedisSessionReleased: () => { events.push("verify"); if (stage === "redis-release") throw new Error(secret);
        return {total: stage === "redis-residue" ? 1 : 0}; }
    });
    const logout = new vm.Script(authSource.slice(actorStart, actorEnd) + "\nlogout").runInContext(context);
    if (["success", "missing-session"].includes(stage)) { await logout(secret); assert(releasedCookies.has(secret)); }
    else { await assert.rejects(logout(secret), error => { assert(!error.message.includes(secret)); return true; }); assert(!releasedCookies.has(secret)); }
    if (stage === "redis-snapshot") assert.deepEqual(events, ["snapshot"]);
  });
}
const identityStart = ownedSource.indexOf("  async function cleanupIdentities() {");
const identityEnd = ownedSource.indexOf("  function assertFinalState()", identityStart);
assert(identityStart > 0 && identityEnd > identityStart);
await check("identity failures attempt every actor and whitelist closure facts", async () => {
  const calls = [], journals = [], closed = new Map(), facts = {};
  const actors = new Map([
    ["a", {userId: "a", username: "safe_a", cleanup: async () => { calls.push("a"); return {closed: true}; }}],
    ["b", {userId: "b", username: "safe_b", cleanup: async () => { calls.push("b"); return {closed: false,
      retainedDisabled: true, forcedRedisSessionCount: 2, errors: [secret], arbitrary: secret}; }}],
    ["c", {userId: "c", username: "safe_c", cleanup: async () => { calls.push("c");
      throw Object.assign(new Error(secret), {cleanup: {closed: false, requestFenceClosed: false, operationLogSchemaCount: -1, raw: secret}}); }}]
  ]);
  const context = vm.createContext({actors, closed, facts, assert, Error, Number, Array, JSON,
    journal: (stage, value) => journals.push({stage, ...value})});
  const cleanup = new vm.Script(ownedSource.slice(identityStart, identityEnd) + "\ncleanupIdentities").runInContext(context);
  await assert.rejects(cleanup(), error => { assert(!error.message.includes(secret)); return true; });
  assert.deepEqual(calls, ["c", "b", "a"]); assert.deepEqual([...closed.keys()], ["a"]); assert.equal(facts.identitiesClosed, false);
  assert(!JSON.stringify(journals).includes(secret));
  assert.deepEqual(clone(journals[0].diagnostics), [
    {userId: "c", username: "safe_c", state: {closed: false, requestFenceClosed: false}, reportedErrorCount: null},
    {userId: "b", username: "safe_b", state: {closed: false, retainedDisabled: true, forcedRedisSessionCount: 2}, reportedErrorCount: 1}
  ]);
});
const digest = text => createHash("sha256").update(text).digest("hex");
console.log(JSON.stringify({ok: true, contract: "A210-R5 actual-source cleanup", count: cases.length, cases,
  sourceDigests: {"scripts/a142-sales-return-regression.mjs": digest(source),
    "scripts/helpers/regression-auth.mjs": digest(authSource),
    "scripts/helpers/regression-owned-account-set-fixture.mjs": digest(ownedSource)},
  limitations: ["I/O and collaborating cleanup components are modeled; the A142 main run is not executed.",
    "SQL strings and generic rejection control flow are checked; this does not execute or parse PostgreSQL, prove its locks, or exercise real CAS drift."]}, null, 2));

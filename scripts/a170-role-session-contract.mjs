#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const script = "scripts/a170-multilevel-production-procurement-regression.mjs";
const source = await readFile(path.join(root, script), "utf8");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const checks = ["perLineTaskSwitches", "perLinePurchaseSwitches", "nestedTaskTrace", "nestedBomQuantities", "defaultSupplier",
  "removeLineAndEditQty", "missingSupplierBlocked", "supplierGroupedPlans", "draftPlanDoesNotOccupy",
  "singleSupplierDraftCanBeDeletedAndRegenerated", "auditedPlanOccupiesAndReverseReleases", "bomIssueWarehousePreserved",
  "disabledIssueWarehouseRejectedAtomically", "staleChildBomRejected", "purchasePermissionFailClosed"];
const cases = [];
let activeCase = "source preservation";
const contextSource = source.replace(/^import .*;\n/gm, "")
  .replace('const rootDir = path.resolve(import.meta.dirname, "..");', 'const rootDir = "/offline";')
  .replace("await executeRegression();", `globalThis.subject = { executeRegression, request, upsertProduct, upsertFixture,
    checkWarehousePermission, closeWarehouseFixture, settlePendingRequests,
    setScenario: (fn) => { runBusinessScenario = fn; },
    state: () => ({ result, unknownWrite, pending: pendingRequests.size, acceptingRequests }) };`);
const compiled = new vm.Script(contextSource, { filename: script });
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function response(status, body = "{}") { return { status, ok: status >= 200 && status < 300, text: async () => body }; }
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(options = {}) {
  const events = [], files = new Map(), writes = [], processModel = { env: {}, exitCode: 0 };
  let reads = 0;
  const actor = { userId: "00000000-0000-4000-8000-000000000001", roleCode: "WAREHOUSE",
    login: async (account) => { events.push("login"); assert.equal(account, "BLD-TEST"); if (options.loginError) throw new Error("modeled login after possible session creation"); return "modeled-cookie"; },
    logout: async (cookie) => { events.push("logout"); assert.equal(cookie, "modeled-cookie"); if (options.logoutError) throw new Error("modeled logout failure"); },
    closeAndDrainRequestFence: async () => { events.push("fence"); if (options.fenceError) throw new Error("modeled fence transport failure");
      return Object.hasOwn(options, "fenceReceipt") ? options.fenceReceipt : { state: "CLOSED", activeCount: 0 }; },
    cleanup: async () => { events.push("identity"); if (options.identityError) throw new Error("modeled identity failure");
      return { closed: true, principalDeleted: true, runtimeAccessCleaned: true, ...options.identityReceipt }; }
  };
  const context = vm.createContext({ path, createHash, randomUUID, URLSearchParams, Buffer, Error,
    process: processModel, console: { log: () => {} }, tmpdir: () => "/private",
    mkdir: async (name, settings) => { events.push("mkdir"); if (name.includes("a210-r10/") && settings?.mode !== 0o700) throw new Error("wrong directory mode"); },
    mkdtemp: async () => "/private/a210-r10-modeled",
    readFile: async () => Buffer.from(options.sourceDrift && ++reads > 3 ? "changed" : "stable"),
    writeFile: async (name, bytes, settings) => {
      writes.push({ name, mode: settings?.mode }); assert.equal(settings?.mode, 0o600);
      if (options.failStable && name === "/offline/verification/a170-multilevel-production-procurement-regression.json") throw new Error("modeled stable receipt failure");
      if (options.failDurable && /a210-r10\/[0-9a-f]+\/result.json$/.test(name)) throw new Error("modeled durable receipt failure");
      if (settings?.flag === "wx" && files.has(name)) throw new Error("modeled EEXIST");
      files.set(name, JSON.parse(bytes));
    },
    installApiSession: async () => { events.push("admin-session"); if (options.installError) throw new Error("modeled parent session failure"); },
    createIsolatedRoleSessionFixture: (base, settings) => {
      events.push("create"); assert.equal(base, "http://127.0.0.1:8080");
      assert.equal(settings.label, "a170_warehouse"); assert.equal(settings.roleCode, "WAREHOUSE"); assert.equal(settings.expectedRole, "仓库员");
      assert.deepEqual(Array.from(settings.accountSetCodes), ["BLD-TEST"]); assert.equal(settings.defaultAccountSetCode, "BLD-TEST");
      assert.equal(settings.autoManageRequestFence, true); assert.equal(settings.allowForcedRedisRelease, true);
      if (options.createError) throw new Error("modeled creation failure before handle"); return actor;
    },
    upsertMasterDataFixture: (...args) => options.upsert ? options.upsert(...args) : Promise.resolve({ id: "model-product" }),
    fetch: async (url, request) => {
      events.push("fetch:" + request.method);
      if (options.fetch) return options.fetch(url, request);
      assert.equal(request.headers.Cookie, "modeled-cookie");
      if (options.fetchError) throw new Error("modeled fetch failure");
      if (options.bodyError) return { ...response(403), text: async () => { throw new Error("modeled body failure"); } };
      return response(options.permissionStatus ?? 403);
    }
  });
  compiled.runInContext(context, { timeout: 1000 });
  const subject = context.subject;
  subject.setScenario(async () => { await subject.checkWarehousePermission("REQ-MODEL"); return { checks: Object.fromEntries(checks.map(key => [key, true])) }; });
  return { subject, events, files, writes, processModel, state: () => subject.state() };
}
async function runCase(name, options, inspect, scenario) {
  activeCase = name; const h = harness(options);
  if (scenario) h.subject.setScenario(() => scenario(h));
  await h.subject.executeRegression();
  assert.equal(h.state().pending, 0); assert.equal(h.state().result.requests.pending, 0);
  assert.equal(h.state().result.requests.started, h.state().result.requests.completed + h.state().result.requests.rejected);
  assert.equal(h.state().acceptingRequests, false);
  await inspect(h); cases.push({ name, ok: true }); return h;
}
const expectFailed = h => { assert.equal(h.state().result.ok, false); assert.equal(h.processModel.exitCode, 1); };
const expectRoleRemoved = h => { assert.equal(h.state().result.cleanup.identityClosed, true); assert.equal(h.state().result.cleanup.principalDeleted, true); assert.equal(h.state().result.cleanup.runtimeAccessCleaned, true); };
let failure = null;
try {
  const body = source.slice(source.indexOf("async function runBusinessScenario() {\n") + "async function runBusinessScenario() {\n".length,
    source.indexOf("  await checkWarehousePermission(requisitionNo);"));
  const normalized = body.trim().split("\n").map(line => line.trim()).join("\n");
  assert.equal(sha(normalized), "ad50b648eb7bcff6337c15705cdcb5906c61cbe6bca71edabf17d0ea51be7a13", "original business statements changed beyond the tracked warehouse upsert wrapper");
  const block = source.match(/    checks: \{([\s\S]*?)\n    \}/)?.[1];
  assert(block); assert.deepEqual(Array.from(block.matchAll(/\b(\w+): true/g), match => match[1]), checks);
  assert(!source.includes('loginApi(apiBase, "warehouse"')); assert(!source.includes("warehouse123"));
  cases.push({ name: activeCase, ok: true });

  const success = await runCase("real orchestration success keeps 403 and closes owned role", {}, h => {
    assert.equal(h.state().result.ok, true); assert.equal(h.processModel.exitCode, 0); expectRoleRemoved(h);
    assert.equal(h.state().result.cleanup.fenceState, "CLOSED"); assert.equal(h.state().result.cleanup.loggedOut, true);
    assert.deepEqual(h.events.filter(x => ["create", "login", "logout", "fence", "identity"].includes(x)), ["create", "login", "logout", "fence", "identity"]);
    assert.equal(h.files.size, 2); for (const value of h.files.values()) assert.equal(value.ok, true);
    assert.equal(JSON.stringify([...h.files.values()]).includes("modeled-cookie"), false);
  });
  assert.throws(() => success.subject.request("/late"), /cleanup/); cases.push({ name: "no new business requests after cleanup starts", ok: true });
  for (const permissionStatus of [200, 401]) await runCase(`permission ${permissionStatus} never substitutes for 403`, { permissionStatus }, h => {
    expectFailed(h); expectRoleRemoved(h); assert.equal(h.state().unknownWrite, false); assert.equal(h.state().result.warehouse.permissionStatus, permissionStatus);
  });
  await runCase("creation failure does not invent a closed actor", { createError: true }, h => {
    expectFailed(h); assert.equal(h.state().result.warehouse.created, false); assert.equal(h.state().result.cleanup.ok, false);
    assert.equal(h.events.includes("identity"), false); assert.equal(h.state().unknownWrite, false);
  });
  for (const fenceReceipt of [{ state: "CLOSED", activeCount: 0 }, { state: "UNMANAGED", activeCount: 0 }]) {
    await runCase(`login failure without returned cookie still cleans role (${fenceReceipt.state})`, { loginError: true, fenceReceipt }, h => {
      expectFailed(h); expectRoleRemoved(h); assert.equal(h.events.includes("logout"), false);
      assert.equal(h.state().result.warehouse.loginReturned, false); assert.equal(h.state().unknownWrite, false);
      assert.equal(h.state().result.cleanup.fenceState, fenceReceipt.state);
    });
  }
  for (const kind of ["fetchError", "bodyError"]) await runCase(`GET ${kind} drains and fails without business uncertainty`, { [kind]: true }, h => {
    expectFailed(h); expectRoleRemoved(h); assert.equal(h.state().unknownWrite, false); assert.equal(h.state().result.requests.rejected, 1);
  });
  for (const bodyFailure of [false, true]) {
    await runCase(`POST ${bodyFailure ? "body" : "transport"} failure preserves unknown write`, { fetch: async () => {
      if (!bodyFailure) throw new Error("modeled POST transport failure");
      return { ...response(200), text: async () => { throw new Error("modeled POST body failure"); } };
    } }, h => { expectFailed(h); assert.equal(h.state().unknownWrite, true); assert.equal(h.state().result.requests.rejected, 1); },
    h => h.subject.request("/write", { method: "POST", body: { qty: 1 } }));
  }
  await runCase("fully consumed known POST rejection is not unknown", { fetch: async (url) => response(url.endsWith("/known-reject") ? 409 : 403) }, h => {
    assert.equal(h.state().result.ok, true); assert.equal(h.state().unknownWrite, false);
  }, async h => {
    const rejected = await h.subject.request("/known-reject", { method: "POST" }); assert.equal(rejected.response.status, 409);
    await h.subject.checkWarehousePermission("REQ-MODEL"); return { checks: Object.fromEntries(checks.map(key => [key, true])) };
  });
  for (const useProduct of [true, false]) await runCase(`${useProduct ? "product" : "warehouse"} helper rejection preserves whole-write uncertainty`, {
    upsert: async () => { throw new Error("modeled master-data workflow failure"); }
  }, h => { expectFailed(h); assert.equal(h.state().unknownWrite, true); assert.equal(h.state().result.requests.rejected, 1); },
  h => useProduct ? h.subject.upsertProduct("MODEL", {}) : h.subject.upsertFixture({ type: "warehouse" }));

  activeCase = "master helper stays pending through its full workflow";
  const heldHelper = deferred(), helperStarted = deferred();
  const hh = harness({ upsert: () => { helperStarted.resolve(); return heldHelper.promise; } });
  const work = hh.subject.upsertFixture({ type: "warehouse" }); await helperStarted.promise; await tick();
  assert.equal(hh.state().pending, 1); heldHelper.resolve({ id: "MODEL" }); await work; await tick(); assert.equal(hh.state().pending, 0);
  cases.push({ name: activeCase, ok: true });

  activeCase = "Promise.all rejection waits for sibling response body before role logout";
  const heldBody = deferred(), bodyStarted = deferred();
  const hp = harness({ fetch: async url => {
    if (url.endsWith("/bad")) return { ...response(200), text: async () => { throw new Error("modeled sibling read error"); } };
    if (url.endsWith("/held")) return { ...response(200), text: () => { bodyStarted.resolve(); return heldBody.promise; } };
    return response(403);
  } });
  hp.subject.setScenario(async () => { await hp.subject.checkWarehousePermission("REQ-MODEL"); await Promise.all([hp.subject.request("/bad"), hp.subject.request("/held")]); });
  const execution = hp.subject.executeRegression(); await bodyStarted.promise; await tick();
  assert.equal(hp.state().pending, 1); assert.equal(hp.events.includes("logout"), false); assert.equal(hp.events.includes("identity"), false);
  heldBody.resolve("{}"); await execution; expectFailed(hp); expectRoleRemoved(hp); assert.equal(hp.state().unknownWrite, false); assert.equal(hp.state().pending, 0);
  cases.push({ name: activeCase, ok: true });

  for (const kind of ["logoutError", "fenceError", "identityError"]) await runCase(`${kind} remains failed despite later safe steps`, { [kind]: true }, h => {
    expectFailed(h); assert.equal(h.state().unknownWrite, false); assert.equal(h.events.includes("identity"), true);
    assert(h.state().result.cleanup.errors.length > 0);
  });
  for (const fenceReceipt of [null, undefined, { state: "OPEN", activeCount: 0 }, { state: "CLOSED", activeCount: 1 }, { state: "CLOSED", activeCount: "0" }, { state: "UNMANAGED", activeCount: 0 }]) {
    await runCase(`invalid successful fence receipt blocks identity deletion: ${JSON.stringify(fenceReceipt)}`, { fenceReceipt }, h => {
      expectFailed(h); assert.equal(h.events.includes("identity"), false); assert.equal(h.state().result.cleanup.identityCleanupAttempted, false);
      assert.equal(h.state().unknownWrite, false);
    });
  }
  for (const field of ["closed", "principalDeleted", "runtimeAccessCleaned"]) await runCase(`identity receipt ${field}=false is not accepted`, { identityReceipt: { [field]: false } }, expectFailed);
  await runCase("source drift invalidates otherwise passing role flow", { sourceDrift: true }, h => { expectFailed(h); expectRoleRemoved(h); assert.equal(h.state().result.sourcePinsUnchanged, false); });
  await runCase("parent admin session setup failure remains failed with no actor", { installError: true }, h => { expectFailed(h); assert.equal(h.events.includes("create"), false); assert.equal(h.state().unknownWrite, false); });
  await runCase("compatibility receipt failure changes durable receipt to failed", { failStable: true }, h => {
    expectFailed(h); const results = [...h.files].filter(([key]) => /a210-r10\/[0-9a-f]+\/result.json$/.test(key));
    assert.equal(results.length, 1); assert.equal(results[0][1].ok, false); assert(h.state().result.failures.some(row => row.phase === "result-persistence"));
  });
  await runCase("missing durable receipt never publishes a successful compatibility result", { failDurable: true }, h => {
    expectFailed(h); assert.equal(h.files.has("/offline/verification/a170-multilevel-production-procurement-regression.json"), false);
  });
} catch (error) { failure = { case: activeCase, message: error.message, stack: error.stack }; }
const output = { ok: !failure, source: script, sourceSha256: sha(source), contractSha256: sha(await readFile(import.meta.filename)),
  cases, caseCount: cases.length, failure, limits: "Runs the actual script orchestration and request/cleanup functions in an isolated VM with modeled external I/O. Business statement identity is checked; this does not replace the real A170 suite/403/identity/parent closure validation." };
const outDir = path.join(root, "verification/a210-r10", `contract-${randomUUID().slice(0, 8)}`);
await mkdir(outDir, { recursive: true }); await writeFile(path.join(outDir, "result.json"), JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify({ ok: output.ok, caseCount: output.caseCount, failure, resultPath: path.join(outDir, "result.json") }));
if (!output.ok) process.exitCode = 1;

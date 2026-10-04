#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const paths = ["scripts/helpers/regression-auth.mjs", "scripts/helpers/regression-owned-account-set-fixture.mjs", "scripts/run-regression-tier.mjs"];
const [auth, owned, runner] = paths.map(p => readFileSync(path.join(root, p), "utf8"));
const cases = [];
const secret = "R17_SECRET_SQL_COOKIE_STDERR_91f05";
const clean = value => assert(!JSON.stringify(value).includes(secret));
const plain = value => JSON.parse(JSON.stringify(value));
function extract(source, name, indent = "") {
  const matches = [...source.matchAll(new RegExp(`^${indent}(?:export )?(?:async )?function ${name}\\([\\s\\S]*?^${indent}\\}$`, "gm"))];
  assert.equal(matches.length, 1, name);
  return matches[0][0].replace(/^export /, "");
}
const constants = auth.slice(auth.indexOf("const cleanupDiagnosticStages ="), auth.indexOf("function cleanupDiagnosticField("));
assert(constants.startsWith("const cleanupDiagnosticStages =") && constants.includes("new WeakMap()"));
const authFunctions = ["cleanupDiagnosticField", "cleanupDiagnosticInteger", "sanitizeRegressionCleanupDiagnostic", "cleanupDiagnostic", "commandCleanupFailure", "runPsql", "redisCommand", "redisCommandBuffer", "logoutFailure", "cleanupFixtureClosure"].map(n => extract(auth, n)).join("\n");
const ownedFunctions = extract(owned, "sanitizeOwnedCleanupDiagnostic") + "\n" + extract(owned, "cleanupIdentities", "  ");
const id = "11111111-1111-4111-8111-111111111111";
function model({ fault = null, commandError = null, fence = false, hard = false, logout = false } = {}) {
  const seen = { hits: 0, commands: 0, actorCalls: [], logs: [], deletions: 0 };
  let api;
  const injected = commandError ?? Object.assign(new Error(secret), { status: 1, code: secret, stderr: secret, diagnostic: { secret } });
  const throwCommand = tool => {
    seen.hits++;
    if (tool === "REDIS") api.redis("HGET", "key", "field");
    else api.psql("SELECT '" + secret + "'", "safe SQL operation");
  };
  const scope = {
    Error, Object, Set, Map, WeakMap, Number, Date, Buffer, assert, process: { env: {} },
    uuidPattern: /^[0-9a-f-]{36}$/i, sortedUnique: values => [...new Set(values)].sort(),
    resolveRegressionRedisTarget: () => ({ container: "contract", database: 0 }),
    execFileSync: () => { seen.commands++; throw injected; },
    quarantineFixtureIdentity: () => { if (["QUARANTINE", "LOOKUP_AFTER_FAILURE"].includes(fault)) throwCommand("PSQL"); return { exists: true, userId: id, metadataMatches: true, ownershipMatches: true }; },
    forceReleaseRedisSessions: () => { if (["REDIS", "LOOKUP_AFTER_FAILURE"].includes(fault)) throwCommand("REDIS"); return { primaryHashes: [], keys: [], members: [] }; },
    collectRedisSnapshotSecrets: () => {}, redisOwnedByUsername: () => ({ primaryHashes: [], keys: [], members: [] }),
    deleteFixtureOperationLogs: () => { if (fault === "OPERATION_LOG") throwCommand("PSQL"); return { schemaCount: 2 }; },
    deleteFixtureIdentity: () => { if (fault === "IDENTITY_DELETE") throwCommand("PSQL"); seen.deletions++; },
    resolveFixtureIdentity: () => { if (["RETAINED_IDENTITY", "LOOKUP_AFTER_FAILURE"].includes(fault)) throwCommand("PSQL"); return null; },
    fixtureIdentityState: () => ({ userCount: 1, enabledCount: 0, activeSessionCount: 0, ownedTombstoneCount: 1, roleCount: 0, grantCount: 0, scopeCount: 0 }),
    username: "r_contract", userId: id, displayName: "contract", options: {}, cleaned: false,
    requestFenceOpened: fence, requestFenceClosed: false, cleanupFaultPending: false,
    cookies: new Set(["cookie-a", "cookie-b"]), releasedCookies: new Set(), sensitiveValues: new Set(),
    fixtureLedgerWriter: null, fixtureRegistrationId: null,
    closeAndDrainRequestFence: async () => { seen.hits++; throw Object.assign(new Error(secret), { code: "REGRESSION_REQUEST_FENCE_HTTP_ERROR", status: 409 }); },
    hardDisableFixtureIdentity: () => { if (hard) throwCommand("PSQL"); return { exists: true, metadataMatches: true, ownershipMatches: true }; },
    logout: async () => { if (logout) { seen.hits++; throw Object.assign(new Error(secret), { code: "ECONNRESET" }); } },
    actors: new Map(), closed: new Map(), facts: {},
    journal: (stage, value) => { seen.logs.push({ stage, value: plain(value) }); }
  };
  api = runInNewContext(`${constants}\n${authFunctions}\n${ownedFunctions}\n${extract(auth, "cleanup", "  ")}\n({
    psql: runPsql, redis: redisCommand, redisBuffer: redisCommandBuffer,
    closure: cleanupFixtureClosure, cleanup, identities: cleanupIdentities,
    sanitize: sanitizeRegressionCleanupDiagnostic, ownedSanitize: sanitizeOwnedCleanupDiagnostic, logoutFailure
  })`, scope);
  return { api, seen, scope };
}
function closureFailure(h, extra = {}) {
  let error;
  try { h.api.closure({ username: "r_contract", userId: id, displayName: "contract", ...extra }); }
  catch (value) { error = value; }
  assert(error?.cleanup && error.cleanup.closed === false, "actual cleanup must fail");
  assert.equal(error.cleanup.errorCount, error.cleanup.diagnostics.length);
  clean(error.cleanup);
  return error;
}
async function test(name, body) { await body(); cases.push({ name, ok: true }); }

await test("three real wrappers retain only bounded code/status and never raw output", () => {
  for (const method of ["psql", "redis", "redisBuffer"]) {
    const h = model(); let error;
    try { h.api[method]("SELECT " + secret, "safe label"); } catch (e) { error = e; }
    assert.equal(h.seen.commands, 1); assert(error);
    clean(error.cleanupDiagnostic);
    assert.equal(error.cleanupDiagnostic.category, "SUBPROCESS_EXIT");
    assert.equal(error.cleanupDiagnostic.code, "UNKNOWN"); assert.equal(error.cleanupDiagnostic.status, 1);
  }
});
for (const stage of ["QUARANTINE", "REDIS", "OPERATION_LOG", "IDENTITY_DELETE"]) {
  await test(`actual wrapper → ${stage} → owned journal, all actors still attempted`, async () => {
    const h = model({ fault: stage, commandError: Object.assign(new Error(secret), {
      code: "REGRESSION_DOCKER_INTENT_LIMIT_REACHED", admittedCount: 1024, limit: 1024,
      name: secret, cause: new Error(secret), stderr: secret, diagnostic: { message: secret }
    }) });
    const error = closureFailure(h);
    assert.equal(h.seen.hits, 1);
    const detail = error.cleanup.diagnostics.find(x => x.stage === stage);
    assert.equal(detail.code, "REGRESSION_DOCKER_INTENT_LIMIT_REACHED");
    assert.equal(detail.category, "INTENT_LIMIT"); assert.equal(detail.admittedCount, 1024);
    for (let i = 0; i < 3; i++) h.scope.actors.set(String(i), { userId: String(i), username: `actor-${i}`,
      cleanup: async () => { h.seen.actorCalls.push(i); if (i === 1) throw error; return { closed: true }; } });
    await assert.rejects(h.api.identities());
    assert.deepEqual(h.seen.actorCalls, [2, 1, 0]);
    assert.equal(h.scope.facts.identitiesClosed, false);
    const journal = h.seen.logs.at(-1).value;
    assert.equal(journal.diagnostics[0].reportedErrorCount, error.cleanup.errorCount);
    assert.deepEqual(journal.diagnostics[0].stages, plain(error.cleanup.diagnostics)); clean(journal);
  });
}
await test("duplicate initial messages count two actual failures", () => {
  const h = model(); const error = closureFailure(h, { initialErrors: ["same", "same"] });
  assert.equal(error.cleanup.errorCount, 2); assert.equal(error.message, "same");
});
await test("final ownership lookup fails immediately while preserving all three prior command stages", () => {
  const h = model({ fault: "LOOKUP_AFTER_FAILURE" }); const error = closureFailure(h);
  assert.equal(h.seen.hits, 3); assert.equal(h.seen.commands, 3); assert.equal(h.seen.deletions, 0);
  assert.equal(error.cleanup.errorCount, 3);
  assert.deepEqual(plain(error.cleanup.diagnostics.map(x => x.stage)), ["QUARANTINE", "REDIS", "QUARANTINE"]);
});
await test("normal cleanup reports zero errors and unchanged successful closure", () => {
  const h = model(); const result = h.api.closure({ username: "r_contract", userId: id, displayName: "contract" });
  assert(result.closed && result.principalDeleted); assert.equal(result.errorCount, 0); assert.deepEqual(plain(result.diagnostics), []);
});
await test("actual actor request-fence plus hard-disable failures keep both stages", async () => {
  const h = model({ fence: true, hard: true }); let error;
  try { await h.api.cleanup(); } catch (e) { error = e; }
  assert.equal(h.seen.hits, 2); assert.equal(error.cleanup.errorCount, 2); assert.equal(h.seen.deletions, 0);
  assert.deepEqual(plain(error.cleanup.diagnostics.map(x => x.stage)), ["REQUEST_FENCE", "HARD_DISABLE"]);
  assert.equal(error.cleanup.diagnostics[0].status, 409); clean(error.cleanup);
});
await test("actual actor logout failures flow through closure without skipping a cookie", async () => {
  const h = model({ logout: true }); let error;
  try { await h.api.cleanup(); } catch (e) { error = e; }
  assert.equal(h.seen.hits, 2); assert.equal(error.cleanup.errorCount, 2);
  assert(error.cleanup.diagnostics.every(x => x.stage === "LOGOUT" && x.code === "ECONNRESET")); clean(error.cleanup);
});
await test("both projections reject arbitrary diagnostics, getters and integer coercion", () => {
  const h = model();
  const values = [secret, { stage: secret, tool: secret, category: secret, code: secret, signal: secret,
    status: "1", elapsedMs: Infinity, admittedCount: NaN, limit: "1024", diagnostic: { secret } },
    Object.defineProperty({}, "code", { get() { throw new Error(secret); } }),
    { status: -1, elapsedMs: 86_400_001, admittedCount: 4097, limit: 4096 }];
  for (const value of values) {
    const a = h.api.sanitize(value), b = h.api.ownedSanitize(value);
    clean(a); clean(b); assert.deepEqual(plain(a), plain(b));
    assert.equal(a.code, "UNKNOWN"); assert.equal(a.status, null); assert.equal(a.admittedCount, null);
  }
});
await test("existing actual logout wrapper retains only its safe status and elapsed scalars", async () => {
  const h = model();
  h.scope.logout = async () => { h.seen.hits++; throw h.api.logoutFailure("logout-fetch", Date.now(), Object.assign(new Error(secret), { code: "ECONNRESET" }), 503); };
  let error; try { await h.api.cleanup(); } catch (e) { error = e; }
  assert.equal(h.seen.hits, 2); assert.equal(error.cleanup.errorCount, 2); clean(error.cleanup);
  for (const value of error.cleanup.diagnostics) {
    assert.equal(value.code, "REGRESSION_LOGOUT_FAILED"); assert.equal(value.status, 503);
    assert(Number.isSafeInteger(value.elapsedMs) && value.elapsedMs >= 0);
    assert.equal("causes" in value, false); assert.equal("diagnostic" in value, false);
  }
});

// Execute the actual runner capture/ACK boundary and final summary expression.
// Process/ACK failures are external models; no runner or guard is installed.
const parentFunctions = ["captureChildInvocationEvidence", "closeChildDockerLeaseWatchdog"].map(n => extract(runner, n)).join("\n");
const summaryMatches = [...runner.matchAll(/^const summary = \{[\s\S]*?^\};/gm)];
assert.equal(summaryMatches.length, 1);
for (const mode of ["ACK_FAILURE", "AUXILIARY_FAILURE", "UNVERIFIED", "MISSING_REFERENCE"]) {
  await test(`parent final failure preserves evidence before entry construction: ${mode}`, () => {
    const safe = { available: true, bytes: 1024, sha256: "a".repeat(64), sealed: true, partial: false,
      docker: { intent: 3, active: 2, completed: 1, aborted: 1, pending: 1,
        tools: { psql: 3, "redis-cli": 0, pg_dump: 0, createdb: 0, dropdb: 0 } },
      spawn: { intent: 1, spawned: 1, failed: 0, pending: 0 } };
    const scope = { Buffer, Error, path, rootDir: root, resultPath: path.join(root, "verification/result.json"),
      runId: "1".repeat(32), childInvocationEvidence: [], secretDir: "/private/contract", results: [], scripts: ["scripts/a141-formal-settlement-regression.mjs"],
      tier: "area:finance", resultTier: "area-finance", shouldContinue: false, verifiedOutcomeBadCount: 1, bad: [], startedAt: "fixed",
      manifestSummary: { manifest: "config/regression-manifest.json" }, areaScripts: {}, preflight: {}, setupError: "fixed failure",
      auxiliaryFixturesClosed: mode !== "AUXILIARY_FAILURE", processOwnershipComplete: true, dockerLeaseClosureComplete: false,
      executionIntegrityComplete: true, executionBaseline: null, suiteReleasePrepared: false, suiteIdentity: {}, secretScan: {}, terminationSignal: "", postflight: {},
      readRegressionDetachedSpawnLedger: () => { if (["UNVERIFIED", "MISSING_REFERENCE"].includes(mode)) throw new Error(secret); return { safeSummary: safe, dockerIntents: [], completedDockerIntentIds: [] }; },
      dockerWatchdogDurableAckPath: () => "/private/ack", readDurableDockerWatchdogAck: () => "",
      readRegressionDockerWatchdogAck: () => { if (mode === "ACK_FAILURE") throw new Error("fixed ACK failure"); return {}; }, unlinkSync: () => {}
    };
    const api = runInNewContext(`${parentFunctions}\n({ capture: captureChildInvocationEvidence, close: closeChildDockerLeaseWatchdog,
      final: () => { ${summaryMatches[0][0]} return summary; } })`, scope);
    const handle = { child: { pid: 22 }, childScript: scope.scripts[0], secretDir: "/private/contract",
      childDetachedSpawnLedger: mode === "MISSING_REFERENCE" ? null : { file: "001.detached-processes.jsonl", runId: scope.runId, guardToken: secret }, dockerWatchdogAckPayload: "" };
    if (mode === "ACK_FAILURE") assert.throws(() => api.close(handle));
    else api.capture(handle);
    // A subsequent auxiliary failure happens before results.push; evidence must
    // therefore survive independently in the real final summary expression.
    const final = api.final(); assert.equal(final.results.length, 0); assert.equal(final.ok, false);
    const evidence = final.dockerLeaseClosure.invocationEvidence[0]; clean(final);
    assert.equal(evidence.runId, scope.runId); assert.equal(evidence.childScript, scope.scripts[0]);
    if (["UNVERIFIED", "MISSING_REFERENCE"].includes(mode)) {
      assert.equal(evidence.available, false); assert.equal("docker" in evidence, false);
    } else assert.deepEqual(plain(evidence.docker), safe.docker);
  });
}
console.log(JSON.stringify({ ok: true, count: cases.length, cases,
  sourceSha256: Object.fromEntries(paths.map((p, i) => [p, createHash("sha256").update([auth, owned, runner][i]).digest("hex")])),
  limits: ["Actual source functions execute with explicit external I/O models; no PostgreSQL, Redis, HTTP, Docker or full runner executes here.",
    "The separate existing guard and ledger contracts cover the actual admission/signature boundaries; this contract does not establish a real cleanup failure cause."] }, null, 2));

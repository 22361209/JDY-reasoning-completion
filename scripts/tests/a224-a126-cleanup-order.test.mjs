import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { cleanupA126InOrder } from "../../tools/a224-document-adapters/a126/candidate/scripts/helpers/a126-cleanup-order.mjs";

// No leaf import, HTTP, browser, credentials, SQL, or native resource execution.
// The model preserves the product rule: even logout is rejected with 423 after
// the registered fixture request fence reaches CLOSED.
function model(options = {}) {
  const events = [];
  const states = new Map();
  const counters = { newLogins: 0, newContexts: 0, generationChanges: 0 };
  const actors = ["admin", "warehouse"].map((label) => {
    const behavior = options[label] ?? {};
    const state = { closed: behavior.closed ?? false, serverSession: behavior.serverSession ?? true, client: true, deleted: false };
    states.set(label, state);
    const handle = Object.freeze({});
    return {
      label,
      sessionHandle: behavior.noHandle ? null : handle,
      fixture: {
        async logout(provided) {
          assert.equal(provided, handle);
          events.push(`${label}:logout`);
          if (behavior.lostContext) return { status: 200, alreadyClientClosed: true };
          if (behavior.logoutError) throw Error(behavior.logoutError);
          if (state.closed) throw Object.assign(Error("HTTP_423_FENCE_CLOSED"), { status: 423 });
          if (behavior.incompleteBody) return { status: 200, bodyFinished: false };
          events.push(`${label}:logout-body`);
          if (!behavior.sessionRemains) state.serverSession = false;
          events.push(`${label}:session-probe`);
          assert.equal(state.serverSession, false, "SESSION_REMAINS_AUTHENTICATED");
          state.client = false;
          events.push(`${label}:context-closed`);
          return { status: 200, bodyFinished: true };
        },
        async closeAndDrainRequestFence() {
          events.push(`${label}:fence`);
          if (behavior.fenceError) throw Error("FENCE_OUTCOME_UNKNOWN");
          state.closed = true;
          return { state: "CLOSED", activeCount: behavior.activeCount ?? 0 };
        },
        async cleanup() {
          events.push(`${label}:identity`);
          assert(state.closed, "IDENTITY_BEFORE_FENCE");
          assert.equal(state.serverSession, false, "SERVER_SESSION_REMAINS_RETAIN");
          if (behavior.identityError) throw Error("IDENTITY_CAS_DRIFT");
          state.deleted = true;
          return { closed: true, principalDeleted: true };
        },
        async login() { counters.newLogins++; throw Error("NEW_LOGIN_FORBIDDEN"); },
        async openRequestFence() { counters.generationChanges++; throw Error("FENCE_REOPEN_FORBIDDEN"); }
      }
    };
  });
  const input = {
    actors,
    businessExpected: options.businessExpected ?? true,
    async restoreBusiness() {
      events.push("business:restore");
      for (const state of states.values()) assert(state.closed && !state.serverSession);
      if (options.businessError) throw Error("BUSINESS_SNAPSHOT_DRIFT");
      return { restored: true };
    },
    async closeClients() {
      events.push("clients:close");
      for (const state of states.values()) state.client = false;
      if (options.clientError) throw Error("CLIENT_CLOSE_UNKNOWN");
      return { resourcesRemaining: 0 };
    },
    async checkpoint(label) {
      events.push(`checkpoint:${label}`);
      if (options.checkpointError === label) throw Error("EVIDENCE_WRITE_FAILED");
    }
  };
  return { input, events, states, counters, run: () => cleanupA126InOrder(input) };
}

function assertRetained(m, result) {
  assert.equal(result.success, false);
  assert(!m.events.includes("business:restore"));
  assert(!m.events.some((event) => event.endsWith(":identity")));
  assert(m.events.includes("clients:close"));
  assert.deepEqual(m.counters, { newLogins: 0, newContexts: 0, generationChanges: 0 });
  for (const state of m.states.values()) assert.equal(state.deleted, false);
}

test("normal cleanup logs out both original sessions before fences, restoration, and identities", async () => {
  const m = model();
  const result = await m.run();
  assert.equal(result.success, true);
  assert.deepEqual(result.phaseErrors, []);
  assert.deepEqual(m.events.filter((event) => !event.startsWith("checkpoint:")), [
    "admin:logout", "admin:logout-body", "admin:session-probe", "admin:context-closed",
    "warehouse:logout", "warehouse:logout-body", "warehouse:session-probe", "warehouse:context-closed",
    "admin:fence", "warehouse:fence", "business:restore", "warehouse:identity", "admin:identity", "clients:close"
  ]);
  assert.equal(result.phases.filter((phase) => phase.label.endsWith(" identity") && phase.ok).length, 2);
  assert.deepEqual(m.counters, { newLogins: 0, newContexts: 0, generationChanges: 0 });
});

test("model is bound to the current backend CLOSED-request behavior, including logout", async () => {
  const tracker = await readFile(new URL("../../backend/src/main/java/com/jdy/erp/system/security/RegressionActiveRequestTracker.java", import.meta.url), "utf8");
  const interceptor = await readFile(new URL("../../backend/src/main/java/com/jdy/erp/system/security/SessionAuthInterceptor.java", import.meta.url), "utf8");
  assert.match(tracker, /if \(entry\.closed\) \{\s*throw new ResponseStatusException\(HttpStatus\.LOCKED,/);
  assert.match(interceptor, /TRACKING_EXCLUDED_PUBLIC_WRITE_PATHS = Set\.of\(FENCE_PATH\)/);
  const m = model({ admin: { closed: true } });
  const result = await m.run();
  assertRetained(m, result);
  assert(result.phaseErrors.some((error) => error.message === "HTTP_423_FENCE_CLOSED"));
});

for (const [name, behavior, expected] of [
  ["unknown logout outcome", { logoutError: "LOGOUT_OUTCOME_UNKNOWN" }, "LOGOUT_OUTCOME_UNKNOWN"],
  ["incomplete logout response", { incompleteBody: true }, "A126_OBSERVED_LOGOUT_NOT_COMPLETED"],
  ["session remains authenticated", { sessionRemains: true }, "SESSION_REMAINS_AUTHENTICATED"],
  ["lost original browser context", { lostContext: true }, "A126_OBSERVED_LOGOUT_NOT_COMPLETED"],
  ["identity mismatch at session boundary", { logoutError: "DOCUMENT_IDENTITY_MISMATCH" }, "DOCUMENT_IDENTITY_MISMATCH"],
  ["cancellation", { logoutError: "DOCUMENT_SESSION_STOPPED" }, "DOCUMENT_SESSION_STOPPED"]
]) {
  test(`${name} retains business and identities while attempting fences and client closure`, async () => {
    const m = model({ admin: behavior });
    const result = await m.run();
    assertRetained(m, result);
    assert(result.phaseErrors.some((error) => error.message.includes(expected)));
    assert(m.events.includes("admin:fence") && m.events.includes("warehouse:fence"));
  });
}

test("second actor logout failure preserves the first successful logout receipt", async () => {
  const m = model({ warehouse: { logoutError: "SECOND_LOGOUT_UNKNOWN" } });
  const result = await m.run();
  assertRetained(m, result);
  assert(result.phases.some((phase) => phase.label === "admin logout" && phase.ok));
  assert(!result.phases.some((phase) => phase.label === "warehouse logout" && phase.ok));
  assert.equal(m.states.get("admin").serverSession, false);
  assert.equal(m.states.get("warehouse").serverSession, true);
});

test("business baseline without a returned original session handle cannot be restored", async () => {
  const m = model({ admin: { noHandle: true } });
  const result = await m.run();
  assertRetained(m, result);
  assert(!m.events.includes("admin:logout"));
  assert(result.phaseErrors.some((error) => error.message.includes("A126_OBSERVED_SESSION_REQUIRED")));
});

test("business baseline without both owned actors cannot be restored", async () => {
  const m = model();
  m.input.actors[1].fixture = null;
  const result = await m.run();
  assertRetained(m, result);
  assert(result.phaseErrors.some((error) => error.message === "A126_COMPLETE_ACTOR_SET_REQUIRED"));
});

for (const [name, behavior] of [
  ["unknown fence outcome", { fenceError: true }],
  ["nonzero active request count", { activeCount: 1 }]
]) {
  test(`${name} blocks all business and identity writes`, async () => {
    const m = model({ warehouse: behavior });
    assertRetained(m, await m.run());
  });
}

test("business snapshot failure retains both identities", async () => {
  const m = model({ businessError: true });
  const result = await m.run();
  assert.equal(result.success, false);
  assert(m.events.includes("business:restore"));
  assert(!m.events.some((event) => event.endsWith(":identity")));
  assert(m.events.includes("clients:close"));
});

test("identity CAS failure prevents deletion of the remaining identity", async () => {
  const m = model({ warehouse: { identityError: true } });
  const result = await m.run();
  assert.equal(result.success, false);
  assert(m.events.includes("warehouse:identity"));
  assert(!m.events.includes("admin:identity"));
  assert(m.events.includes("clients:close"));
});

test("partial setup without returned sessions relies on identity server-session CAS", async () => {
  const m = model({ businessExpected: false, admin: { noHandle: true, serverSession: false }, warehouse: { noHandle: true, serverSession: true } });
  const result = await m.run();
  assert.equal(result.success, false);
  assert(!m.events.some((event) => event.endsWith(":logout")));
  assert(!m.events.includes("business:restore"));
  assert(!m.events.includes("admin:identity"));
  assert(result.phaseErrors.some((error) => error.message.includes("SERVER_SESSION_REMAINS_RETAIN")));
  assert(result.phases.filter((phase) => phase.label.endsWith(" logout")).every((phase) => phase.skipped && phase.ok !== true));
  assert.deepEqual(m.counters, { newLogins: 0, newContexts: 0, generationChanges: 0 });
});

test("failed cleanup checkpoint prevents subsequent destructive work", async () => {
  const m = model({ checkpointError: "request fences" });
  assertRetained(m, await m.run());
});

test("client closure failure cannot produce a successful cleanup receipt", async () => {
  const m = model({ clientError: true });
  const result = await m.run();
  assert.equal(result.success, false);
  assert(result.phaseErrors.some((error) => error.message === "CLIENT_CLOSE_UNKNOWN"));
});

async function candidateCheckpoint(failAtWrite) {
  const source = await readFile(new URL("../../tools/a224-document-adapters/a126/candidate/scripts/a126-sales-daily-usability-regression.mjs", import.meta.url), "utf8");
  const persistStart = source.indexOf("async function persistCleanupEvidence(label) {");
  const persistEnd = source.indexOf("\nasync function trackIntent", persistStart);
  assert(persistStart > 0 && persistEnd > persistStart);
  const callback = source.slice(source.indexOf("async function cleanup() {")).match(/checkpoint: (async \(label, state\) => \{[\s\S]*?\n    \})/);
  assert(callback, "actual candidate checkpoint callback must be present");
  const evidenceWriteErrors = [];
  const evidence = { cleanup: {} };
  let writes = 0;
  // Execute only the two extracted cleanup callbacks, never the business leaf.
  // The real persistence wrapper catches this injected disk failure before the
  // real checkpoint callback must detect and propagate it to the sequencer.
  const context = vm.createContext({
    Error,
    evidence,
    evidenceWriteErrors,
    async persistEvidence() {
      if (++writes === failAtWrite) throw Error("MODELED_DISK_WRITE_FAILED");
    }
  });
  const checkpoint = vm.runInContext(`${source.slice(persistStart, persistEnd)}\n(${callback[1]})`, context);
  return { checkpoint, evidenceWriteErrors, evidence };
}

test("candidate checkpoint propagates the real swallowed write error before business deletion", async () => {
  const actual = await candidateCheckpoint(2);
  const m = model();
  m.input.checkpoint = actual.checkpoint;
  const result = await m.run();
  assertRetained(m, result);
  assert.equal(actual.evidenceWriteErrors.length, 1);
  assert.equal(actual.evidenceWriteErrors[0].label, "request fences");
  assert.equal(actual.evidenceWriteErrors[0].error.message, "MODELED_DISK_WRITE_FAILED");
  assert(result.phaseErrors.some((error) => error.label === "request fences" && error.message === "A126_CLEANUP_CHECKPOINT_WRITE_FAILED"));
  assert.equal(actual.evidence.cleanup.phaseErrors, result.phaseErrors);
});

test("candidate checkpoint retains identities when the post-restoration evidence write fails", async () => {
  const actual = await candidateCheckpoint(3);
  const m = model();
  m.input.checkpoint = actual.checkpoint;
  const result = await m.run();
  assert.equal(result.success, false);
  assert(m.events.includes("business:restore"));
  assert(!m.events.some((event) => event.endsWith(":identity")));
  assert(m.events.includes("clients:close"));
  assert.equal(actual.evidenceWriteErrors[0].label, "business facts and stock baseline");
  assert(result.phaseErrors.some((error) => error.message === "A126_CLEANUP_CHECKPOINT_WRITE_FAILED"));
  for (const state of m.states.values()) assert.equal(state.deleted, false);
});

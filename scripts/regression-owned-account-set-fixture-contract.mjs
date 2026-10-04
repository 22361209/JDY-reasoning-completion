import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOwnedAccountSetFixture } from "./helpers/regression-owned-account-set-fixture.mjs";

// Executes the production controller with an explicit SQL/HTTP model. It proves
// control flow and SQL fences, not real PostgreSQL locking or application flows.
const defaults = {
  md_product_category: ["FINISHED", "PACK", "RAW", "SEMI"],
  md_unit: ["KGS", "PCS", "个", "条", "箱"],
  md_warehouse: ["CK-001", "CK-002", "CK-003", "CK-004", "CK-005", "CK-006", "CK-007", "CK-008"],
  md_production_department: ["AZ", "BZ", "CY", "HJ", "JG"]
};
const tables = [...Object.keys(defaults), "sys_operation_log", "document_number_sequence",
  ...Array.from({ length: 86 }, (_, i) => `fixture_table_${i}`)].sort();
const actorId = "11111111-1111-4111-8111-111111111111";
const tenantId = "22222222-2222-4222-8222-222222222222";
const unknownId = "33333333-3333-4333-8333-333333333333";
const results = [];
async function run(name, test, { label = "a141_main" } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "r6-contract-"));
  const originalFetch = globalThis.fetch;
  let active = false, row, plan, ownerClosed = false, audit = true;
  let drift = false, dataDrift = false, unknownGrant = false, dropFailure = false, drainFailure = false, identityFailure = false;
  let collision = false, responseLost = false, dropCalls = 0, businessActorClosed = false;
  let badDrainState = null, badActiveCount = 0, unknownRegistry = false;
  let numberRow = null;
  const fences = new Map();
  const initialData = Object.fromEntries(tables.map(t => [t, { count: defaults[t]?.length || 0, sha256: "a".repeat(64) }]));
  const makeActor = (userId, username) => ({
    userId, username,
    openRequestFence: async () => { fences.set(userId, "OPEN"); return { state: "OPEN", activeCount: 0 }; },
    login: async () => { assert.equal(fences.get(userId), "OPEN", "explicit OPEN must precede login"); return "contract-secret-cookie"; },
    closeAndDrainRequestFence: async () => {
      if (drainFailure) throw new Error("contract drain failure");
      const state = badDrainState ?? (fences.get(userId) === "OPEN" ? "CLOSED" : "UNMANAGED");
      fences.set(userId, state);
      return { state, activeCount: badActiveCount };
    },
    cleanup: async () => {
      if (userId === actorId) { ownerClosed = true; audit = false; if (identityFailure) throw Object.assign(new Error("contract cleanup failure"), {
        cleanup: { closed: false, errorCount: 2, diagnostics: [
          { stage: "REDIS", tool: "REDIS", category: "INTENT_LIMIT", code: "REGRESSION_DOCKER_INTENT_LIMIT_REACHED", admittedCount: 1024, limit: 1024,
            stderr: "contract-secret-cookie", message: "contract-secret-cookie" },
          { stage: "OPERATION_LOG", tool: "PSQL", category: "SUBPROCESS_EXIT", code: "contract-secret-cookie", status: 1 }
        ] }
      }); }
      else businessActorClosed = true;
      return { closed: true };
    }
  });
  const actor = makeActor(actorId, "r_a141_owner_0123456789abcdef");
  const secondActor = makeActor(unknownId, "r_a141_business_0123456789abcdef");
  const grant = { id: "44444444-4444-4444-8444-444444444444", user_id: actorId, account_set_id: tenantId };
  const sql = statement => {
    const tag = statement.match(/\/\* R6:([a-z-]+) \*\//)?.[1];
    let value;
    switch (tag) {
      case "inventory": value = active ? [row] : []; break;
      case "database": value = { database: "jdy_erp", startedAt: "2026-10-03", databaseOid: 10 }; break;
      case "admin": return "b".repeat(64);
      case "tables": value = tables; break;
      case "data": value = structuredClone(initialData); if (dataDrift) value.fixture_table_0.count = 1;
        if (numberRow) value.document_number_sequence = { count: 1, sha256: "e".repeat(64) }; break;
      case "metadata": value = { oid: drift ? "43" : "42", sha256: drift ? "d".repeat(64) : "c".repeat(64) }; break;
      case "candidates": value = active || collision ? [row ?? { id: tenantId }] : []; break;
      case "namespace-count": return active || collision ? "1" : "0";
      case "creation-audit": value = audit ? [{ id: unknownId, actor_username: actor.username }] : []; break;
      case "default-codes": {
        const table = Object.keys(defaults).find(t => statement.includes(`."${t}"`));
        assert(table); value = [...defaults[table]].sort(); break;
      }
      case "initial-grants": value = [grant]; break;
      case "final-grants": value = ownerClosed ? [] : [grant]; if (unknownGrant) value.push({ ...grant, id: unknownId }); break;
      case "numbering":
        assert(statement.includes(`WHERE document_type='${label.startsWith("a163_") ? "cashTransfer" : "arReceipt"}'`));
        value = numberRow; break;
      case "numbering-final": value = numberRow ? [numberRow] : []; break;
      case "drop":
        dropCalls++;
        assert(statement.includes("BEGIN;") && statement.includes("COMMIT;"));
        assert(statement.includes("FOR UPDATE") && statement.includes("ACCESS EXCLUSIVE"));
        assert(statement.includes("R6 schema metadata drift") && statement.includes("R6 data changed:"));
        assert(statement.includes("sys_session_account_scope") && statement.includes("sys_account_set_backup"));
        assert(statement.includes("LOCK TABLE public.sys_account_set, public.sys_user_account_set IN SHARE ROW EXCLUSIVE MODE"));
        assert(statement.includes("R6 unknown registry foreign-key topology") && statement.includes("c.confdeltype") && statement.includes("c.confupdtype"));
        for (const term of ["pg_trigger", "NOT tgisinternal", "pg_rewrite", "relrowsecurity", "relforcerowsecurity",
          "public.document_number_sequence WHERE account_set_id", "public.inv_stock_balance WHERE account_set_id",
          "public.inv_stock_opening WHERE account_set_id", "public.inv_stock_txn WHERE account_set_id"]) assert(statement.includes(term), term);
        assert(!/\bCASCADE\b/.test(statement)); assert(statement.includes("DROP SCHEMA") && statement.includes(" RESTRICT;"));
        if (unknownRegistry) throw new Error("contract unknown registry deletion dependency");
        if (dropFailure) throw new Error("contract PostgreSQL RESTRICT/transaction failure");
        active = false; return "";
      default: throw new Error(`unmodeled SQL tag ${tag}`);
    }
    return JSON.stringify(value);
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:8080/api/system/account-sets");
    assert.equal(options.method, "POST");
    plan = JSON.parse(options.body);
    const intentFiles = readdirSync(path.join(root, "verification/a209-r6"));
    assert(intentFiles.some(n => n.endsWith("-intent.json")), "intent must exist before HTTP side effect");
    active = true;
    row = { id: tenantId, code: plan.code, name: plan.name, environment: plan.environment,
      schema_name: plan.schemaName, database_name: "jdy_erp", attachment_prefix: `account-sets/${plan.code}`,
      redis_key_prefix: plan.code, version: 0, enabled: true, initialized: false };
    if (responseLost) throw new Error("lost response after server commit");
    return { status: 200, text: async () => JSON.stringify({ accountSet: { id: tenantId } }) };
  };
  const fixture = createOwnedAccountSetFixture({ rootDir: root, apiBase: "http://127.0.0.1:8080",
    runId: "contract12345678", label, sql, owner: actor });
  const close = async (businessRestored = true) => {
    await fixture.drain({ clientsClosed: true }); await fixture.cleanupIdentities();
    return fixture.cleanup({ businessRestored });
  };
  try {
    await test({ fixture, close, secondActor,
      number: (changes = {}) => {
        assert(plan, "create must establish the exact schema before numbering");
        const bytes = createHash("md5").update(`numbering:jdy_erp:${plan.schemaName}`).digest();
        bytes[6] = (bytes[6] & 15) | 48; bytes[8] = (bytes[8] & 63) | 128;
        const h = bytes.toString("hex");
        numberRow = { id: unknownId,
          account_set_id: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`,
          document_type: label.startsWith("a163_") ? "cashTransfer" : "arReceipt",
          prefix: label.startsWith("a163_") ? "ZJZZ" : "SKD",
          description: label.startsWith("a163_") ? "资金转账单" : "收款单",
          last_number: 1, version: 1, width: 6, enabled: true, ...changes };
      },
      set: changes => { ({ drift = drift, dataDrift = dataDrift, unknownGrant = unknownGrant,
        dropFailure = dropFailure, drainFailure = drainFailure, identityFailure = identityFailure,
        collision = collision, responseLost = responseLost, audit = audit, badDrainState = badDrainState,
        badActiveCount = badActiveCount, unknownRegistry = unknownRegistry } = changes); },
      state: () => ({ active, dropCalls, ownerClosed, businessActorClosed }),
      identityJournal: () => JSON.parse(readFileSync(path.join(root, "verification/a209-r6",
        readdirSync(path.join(root, "verification/a209-r6")).filter(n => n.endsWith("-identities.json")).sort().at(-1)), "utf8")) });
    const files = readdirSync(path.join(root, "verification/a209-r6"));
    for (const name of files) {
      const p = path.join(root, "verification/a209-r6", name);
      assert.equal(statSync(p).mode & 0o777, 0o600);
      assert(!readFileSync(p, "utf8").includes("contract-secret-cookie"));
    }
    results.push({ name, ok: true });
  } finally { globalThis.fetch = originalFetch; rmSync(root, { recursive: true, force: true }); }
}
await run("normal exact ownership and zero residue", async ({ fixture, close, state }) => {
  const account = await fixture.create(); assert.equal(account.id, tenantId);
  const result = await close(); assert(result.ok && result.removed && result.sharedAdminUnchanged);
  assert.equal(state().dropCalls, 1); assert(!state().active);
});
await run("collision grants no deletion authority", async ({ fixture, set, state }) => {
  set({ collision: true }); await assert.rejects(fixture.create(), /collision/); assert.equal(state().dropCalls, 0);
});
await run("lost response reconciled before creator audit cleanup", async ({ fixture, close, set, state }) => {
  set({ responseLost: true }); await assert.rejects(fixture.create(), /lost response/);
  assert((await close()).ok); assert.equal(state().dropCalls, 1);
});
await run("missing creation audit retains unknown tenant", async ({ fixture, set, state }) => {
  set({ responseLost: true }); await assert.rejects(fixture.create()); set({ audit: false });
  await assert.rejects(fixture.drain({ clientsClosed: true }), /ownership recheck/);
  await fixture.cleanupIdentities(); await assert.rejects(fixture.cleanup({ businessRestored: true }), /unproven/);
  assert(state().active && state().dropCalls === 0);
});
await run("namespace replacement retains tenant", async ({ fixture, set, state }) => {
  await fixture.create(); set({ drift: true }); await assert.rejects(fixture.drain({ clientsClosed: true }));
  await fixture.cleanupIdentities(); await assert.rejects(fixture.cleanup({ businessRestored: true })); assert.equal(state().dropCalls, 0);
});
await run("unknown business row refuses deletion", async ({ fixture, close, set, state }) => {
  await fixture.create(); set({ dataDrift: true }); await assert.rejects(close()); assert.equal(state().dropCalls, 0);
});
await run("unknown grant refuses deletion", async ({ fixture, close, set, state }) => {
  await fixture.create(); set({ unknownGrant: true }); await assert.rejects(close()); assert.equal(state().dropCalls, 0);
});
await run("browser closure failure still closes identities but retains data", async ({ fixture, state }) => {
  await fixture.create(); await assert.rejects(fixture.drain({ clientsClosed: false }));
  await fixture.cleanupIdentities(); await assert.rejects(fixture.cleanup({ businessRestored: true }));
  assert(state().ownerClosed && state().active && state().dropCalls === 0);
});
await run("request drain failure cannot be bypassed by cleanup flag", async ({ fixture, set, state }) => {
  await fixture.create(); set({ drainFailure: true }); await assert.rejects(fixture.drain({ clientsClosed: true }));
  await fixture.cleanupIdentities(); await assert.rejects(fixture.cleanup({ businessRestored: true })); assert.equal(state().dropCalls, 0);
});
await run("UNMANAGED is not proof of drained requests", async ({ fixture, set, state }) => {
  await fixture.create(); set({ badDrainState: "UNMANAGED" });
  await assert.rejects(fixture.drain({ clientsClosed: true })); await fixture.cleanupIdentities();
  await assert.rejects(fixture.cleanup({ businessRestored: true })); assert.equal(state().dropCalls, 0);
});
await run("CLOSED with an active request must retain tenant", async ({ fixture, set, state }) => {
  await fixture.create(); set({ badActiveCount: 1 });
  await assert.rejects(fixture.drain({ clientsClosed: true })); await fixture.cleanupIdentities();
  await assert.rejects(fixture.cleanup({ businessRestored: true })); assert.equal(state().dropCalls, 0);
});
await run("identity failure attempts all actors and retains tenant", async ({ fixture, secondActor, set, state, identityJournal }) => {
  await fixture.create(); await fixture.registerActor(secondActor); await fixture.drain({ clientsClosed: true });
  set({ identityFailure: true }); await assert.rejects(fixture.cleanupIdentities());
  await assert.rejects(fixture.cleanup({ businessRestored: true }));
  assert(state().ownerClosed && state().businessActorClosed && state().dropCalls === 0);
  const diagnostic = identityJournal().diagnostics[0];
  assert.equal(diagnostic.reportedErrorCount, 2);
  assert.equal(diagnostic.stages[0].admittedCount, 1024); assert.equal(diagnostic.stages[0].limit, 1024);
  assert.equal(diagnostic.stages[1].code, "UNKNOWN"); assert.equal(diagnostic.stages[1].status, 1);
  assert(!JSON.stringify(diagnostic).includes("contract-secret-cookie"));
});
await run("business rollback failure refuses deletion", async ({ fixture, close, state }) => {
  await fixture.create(); await assert.rejects(close(false), /rollback incomplete/); assert.equal(state().dropCalls, 0);
});
await run("database RESTRICT failure retains recovery files and tenant", async ({ fixture, close, set, state }) => {
  await fixture.create(); set({ dropFailure: true }); await assert.rejects(close(), /RESTRICT/);
  assert(state().active && state().dropCalls === 1);
});
await run("unknown registry deletion dependencies retain tenant", async ({ fixture, close, set, state }) => {
  await fixture.create(); set({ unknownRegistry: true }); await assert.rejects(close(), /unknown registry/);
  assert(state().active && state().dropCalls === 1);
});
for (const label of ["a141_main", "a141_fault", "a142_main", "a142_fault", "a163_main", "a163_fault"]) {
  await run(`${label}: exact first numbering survives closure and RESTRICT cleanup`, async ({ fixture, close, number, state }) => {
    await fixture.create(); number();
    const transfer = label.startsWith("a163_");
    fixture.recordNumberedDocument(transfer ? "cashTransfer" : "arReceipt", transfer ? "ZJZZ000001" : "SKD000001");
    assert.throws(() => fixture.recordNumberedDocument(transfer ? "cashTransfer" : "arReceipt", transfer ? "ZJZZ000001" : "SKD000001"), /only one/);
    const result = await close(); assert.equal(result.numberedDocuments, 1);
    assert(result.removed && !state().active && state().dropCalls === 1);
  }, { label });
  await run(`${label}: cross-family and nonfirst document cannot authorize numbering`, async ({ fixture, close, number, state }) => {
    await fixture.create(); number();
    const transfer = label.startsWith("a163_");
    assert.throws(() => fixture.recordNumberedDocument(transfer ? "arReceipt" : "cashTransfer", transfer ? "SKD000001" : "ZJZZ000001"));
    assert.throws(() => fixture.recordNumberedDocument(transfer ? "cashTransfer" : "arReceipt", transfer ? "ZJZZ000002" : "SKD000002"));
    await assert.rejects(close()); assert.equal(state().dropCalls, 0);
  }, { label });
}
for (const [field, value] of Object.entries({ id: "not-a-uuid", account_set_id: tenantId,
  document_type: "arReceipt", prefix: "SKD", description: "收款单", last_number: 2,
  version: 0, width: 5, enabled: false })) {
  await run(`A163 numbering ${field} drift refuses ownership and deletion`, async ({ fixture, close, number, state }) => {
    await fixture.create(); number({ [field]: value });
    assert.throws(() => fixture.recordNumberedDocument("cashTransfer", "ZJZZ000001"));
    await assert.rejects(close()); assert.equal(state().dropCalls, 0);
  }, { label: "a163_main" });
}
await run("A163 recorded number later changed refuses final cleanup", async ({ fixture, close, number, state }) => {
  await fixture.create(); number(); fixture.recordNumberedDocument("cashTransfer", "ZJZZ000001");
  number({ last_number: 2, version: 2 });
  await assert.rejects(close()); assert.equal(state().dropCalls, 0);
}, { label: "a163_main" });
for (const label of ["a163", "a163_other", "a163_main_extra", "a164_main", "A163_main"]) {
  const root = mkdtempSync(path.join(tmpdir(), "r8-label-contract-"));
  const calls = [];
  const owner = { userId: actorId, username: "r_a163_owner_0123456789abcdef",
    login: async () => calls.push("login"), openRequestFence: async () => calls.push("open"),
    closeAndDrainRequestFence: async () => calls.push("drain"), cleanup: async () => calls.push("cleanup") };
  try {
    assert.throws(() => createOwnedAccountSetFixture({ rootDir: root, apiBase: "http://127.0.0.1:8080", label,
      runId: "contract12345678", sql: () => { calls.push("sql"); return "null"; }, owner }),
    error => error.code === "ERR_ASSERTION" && error.actual === label && error.operator === "match");
    assert.deepEqual(calls, []); assert.deepEqual(readdirSync(root), []);
    results.push({ name: `${label}: unsupported label rejected before side effects`, ok: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ ok: true, cases: results.length, scope: "offline controller and SQL-shape contract; not real PG/API acceptance", results }, null, 2));

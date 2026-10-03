import assert from "node:assert/strict";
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
async function run(name, test) {
  const root = mkdtempSync(path.join(tmpdir(), "r6-contract-"));
  const originalFetch = globalThis.fetch;
  let active = false, row, plan, ownerClosed = false, audit = true;
  let drift = false, dataDrift = false, unknownGrant = false, dropFailure = false, drainFailure = false, identityFailure = false;
  let collision = false, responseLost = false, dropCalls = 0, businessActorClosed = false;
  let badDrainState = null, badActiveCount = 0, unknownRegistry = false;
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
      if (userId === actorId) { ownerClosed = true; audit = false; if (identityFailure) throw new Error("contract cleanup failure"); }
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
      case "data": value = structuredClone(initialData); if (dataDrift) value.fixture_table_0.count = 1; break;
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
    runId: "contract12345678", label: "a141_main", sql, owner: actor });
  const close = async (businessRestored = true) => {
    await fixture.drain({ clientsClosed: true }); await fixture.cleanupIdentities();
    return fixture.cleanup({ businessRestored });
  };
  try {
    await test({ fixture, close, secondActor,
      set: changes => { ({ drift = drift, dataDrift = dataDrift, unknownGrant = unknownGrant,
        dropFailure = dropFailure, drainFailure = drainFailure, identityFailure = identityFailure,
        collision = collision, responseLost = responseLost, audit = audit, badDrainState = badDrainState,
        badActiveCount = badActiveCount, unknownRegistry = unknownRegistry } = changes); },
      state: () => ({ active, dropCalls, ownerClosed, businessActorClosed }) });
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
await run("identity failure attempts all actors and retains tenant", async ({ fixture, secondActor, set, state }) => {
  await fixture.create(); await fixture.registerActor(secondActor); await fixture.drain({ clientsClosed: true });
  set({ identityFailure: true }); await assert.rejects(fixture.cleanupIdentities());
  await assert.rejects(fixture.cleanup({ businessRestored: true }));
  assert(state().ownerClosed && state().businessActorClosed && state().dropCalls === 0);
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
console.log(JSON.stringify({ ok: true, cases: results.length, scope: "offline controller and SQL-shape contract; not real PG/API acceptance", results }, null, 2));

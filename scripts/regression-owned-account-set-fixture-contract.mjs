import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createOwnedAccountSetFixture, assertA214RejectedWriteLogAppend } from "./helpers/regression-owned-account-set-fixture.mjs";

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
  const openingActivationFixture = label.startsWith("a214_");
  const countBaselineFixture = label === "a215_main";
  const selectiveIssueFixture = label === "a216_main";
  const partialReturnFixture = label === "a217_main";
  const taskDemandFixture = label === "a218_main";
  const replenishmentFixture = label === "a219_main";
  const permissionRolesFixture = label === "a220_main";
  const directory = permissionRolesFixture ? "a220-owned" : replenishmentFixture ? "a219-owned" : taskDemandFixture ? "a218-owned" : partialReturnFixture ? "a217-owned" : selectiveIssueFixture ? "a216-owned" : countBaselineFixture ? "a215-owned" : openingActivationFixture ? "a214-owned" : "a209-r6";
  let lifecycleProofValid = true, lifecycleAuditValid = true;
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
        assert(statement.includes(`WHERE document_type='${openingActivationFixture ? "otherStockOut" : label.startsWith("a163_") ? "cashTransfer" : "arReceipt"}'`));
        value = numberRow; break;
      case "numbering-final": value = numberRow ? [numberRow] : []; break;
      case "lifecycle-clock": value = "2026-10-04T12:00:00.000000Z"; break;
      case "lifecycle-proof": {
        assert(statement.includes('clock_timestamp()') && statement.includes('::timestamptz'));
        const formal = row.inventory_opening_lock_reason === 'FIRST_FORMAL_STOCK';
        const initialized = statement.includes("action_code='INITIALIZE_ACCOUNT_SET'");
        value = { timestamps: lifecycleProofValid, logs: lifecycleAuditValid ? [{ id: unknownId,
          operated_by: formal ? null : actorId, actor_username: formal ? null : actor.username,
          actor_type: formal ? 'SYSTEM' : 'USER', before_state: initialized ? { initialized: false } : { locked: false },
          after_state: initialized ? { initialized: true, clearedBusinessData: false } : { locked: true },
          failure_reason: initialized ? null : row.inventory_opening_lock_reason }] : [] };
        break;
      }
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
    const intentFiles = readdirSync(path.join(root, "verification", directory));
    assert(intentFiles.some(n => n.endsWith("-intent.json")), "intent must exist before HTTP side effect");
    active = true;
    row = { id: tenantId, code: plan.code, name: plan.name, environment: plan.environment,
      schema_name: plan.schemaName, database_name: "jdy_erp", attachment_prefix: `account-sets/${plan.code}`,
      redis_key_prefix: plan.code, version: 0, enabled: true, initialized: false,
      ...(openingActivationFixture || countBaselineFixture || selectiveIssueFixture || partialReturnFixture || taskDemandFixture || replenishmentFixture || permissionRolesFixture ? { initialized_at: null, updated_at: "2026-10-04T11:59:00Z",
        inventory_opening_locked: false, inventory_opening_locked_at: null, inventory_opening_lock_reason: null } : {}) };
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
          document_type: openingActivationFixture ? "otherStockOut" : label.startsWith("a163_") ? "cashTransfer" : "arReceipt",
          prefix: openingActivationFixture ? "QTCK" : label.startsWith("a163_") ? "ZJZZ" : "SKD",
          description: openingActivationFixture ? "其他出库单" : label.startsWith("a163_") ? "资金转账单" : "收款单",
          last_number: 1, version: 1, width: 6, enabled: true, ...changes };
      },
      set: changes => { ({ drift = drift, dataDrift = dataDrift, unknownGrant = unknownGrant,
        dropFailure = dropFailure, drainFailure = drainFailure, identityFailure = identityFailure,
        collision = collision, responseLost = responseLost, audit = audit, badDrainState = badDrainState,
        badActiveCount = badActiveCount, unknownRegistry = unknownRegistry,
        lifecycleProofValid = lifecycleProofValid, lifecycleAuditValid = lifecycleAuditValid } = changes); },
      actor,
      mutateAccount: changes => { row = { ...row, ...changes }; },
      lifecycleReceipt: (operation, overrides = {}) => ({ status: 200, method: 'POST', actorId,
        body: operation === 'first-formal' ? undefined : { expectedAccountSetId: tenantId, ...(operation === 'initialize' ? { clearBusinessData: false } : {}) },
        pathname: operation === 'initialize' ? '/api/system/account-sets/current/initialize'
          : operation === 'manual' ? '/api/system/account-sets/current/inventory-activation' : '/api/other-stock-outs/QTCK000001/audit',
        data: operation === 'initialize' ? { ok: true, accountSet: { id: tenantId, code: plan.code, schemaName: plan.schemaName, initialized: true } }
          : operation === 'manual' ? { accountSetId: tenantId, accountSetCode: plan.code, state: 'LOCKED', lockedAt: row.inventory_opening_locked_at, lockReason: 'MANUAL' }
            : { id: unknownId, billNo: 'QTCK000001', status: 'AUDITED' }, ...overrides }),
      activation: () => ({ accountSetId: tenantId, accountSetCode: plan.code, state: 'LOCKED',
        lockedAt: row.inventory_opening_locked_at, lockReason: row.inventory_opening_lock_reason }),
      state: () => ({ active, dropCalls, ownerClosed, businessActorClosed }),
      identityJournal: () => JSON.parse(readFileSync(path.join(root, "verification", directory,
        readdirSync(path.join(root, "verification", directory)).filter(n => n.endsWith("-identities.json")).sort().at(-1)), "utf8")) });
    const files = readdirSync(path.join(root, "verification", directory));
    for (const name of files) {
      const p = path.join(root, "verification", directory, name);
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
const initializationDelta = { initialized: true, initialized_at: '2026-10-04T12:00:01Z', updated_at: '2026-10-04T12:00:01Z', version: 1 };
const activationDelta = reason => ({ inventory_opening_locked: true, inventory_opening_locked_at: '2026-10-04T12:00:03.123456Z',
  inventory_opening_lock_reason: reason, updated_at: '2026-10-04T12:00:03Z', version: 2 });
async function initializeA214(model) {
  await model.fixture.create(); const intent = model.fixture.beginAccountLifecycle('initialize', model.actor);
  model.mutateAccount(initializationDelta); model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('initialize'));
}
for (const [label, operation, reason] of [['a214_main', 'manual', 'MANUAL'], ['a214_isolation', 'first-formal', 'FIRST_FORMAL_STOCK']]) {
  await run(`${label}: precise initialized and locked registry survives closure without unlocking`, async model => {
    await initializeA214(model); model.number(); model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001');
    const intent = model.fixture.beginAccountLifecycle(operation, model.actor, operation === 'first-formal' ? { id: unknownId, billNo: 'QTCK000001' } : null);
    model.mutateAccount(activationDelta(reason)); model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt(operation), operation === 'first-formal' ? model.activation() : null);
    assert.throws(() => model.fixture.beginAccountLifecycle('manual', model.actor));
    const result = await model.close(); assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 1); assert(result.removed);
  }, { label });
}
await run('A215 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a215_main' });
await run('A215 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a215_main' });
await run('A215 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'stockCount', prefix: 'PD', description: '盘点单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a215_main' });
await run('A216 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a216_main' });
await run('A216 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a216_main' });
await run('A216 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'productionTask', prefix: 'SCRW', description: '生产任务单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a216_main' });
await run('A217 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a217_main' });
await run('A217 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a217_main' });
await run('A217 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'productionTask', prefix: 'SCRW', description: '生产任务单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a217_main' });
await run('A218 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a218_main' });
await run('A218 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a218_main' });
await run('A218 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'productionTask', prefix: 'SCRW', description: '生产任务单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a218_main' });
await run('A219 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a219_main' });
await run('A219 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a219_main' });
await run('A219 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'purchaseIn', prefix: 'CGRK', description: '采购入库单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a219_main' });
await run('A220 exact main label allows initialized/manual lifecycle and complete empty-numbering cleanup', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /explicit manual activation/);
  assert.throws(() => model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001'), /restore all owned numbering/);
  const intent = model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual'));
  const result = await model.close();
  assert.equal(result.lifecycleTransitions, 2); assert.equal(result.numberedDocuments, 0); assert.equal(result.removed, true);
}, { label: 'a220_main' });
await run('A220 does not launder pending lifecycle results', async model => {
  await initializeA214(model);
  model.fixture.beginAccountLifecycle('manual', model.actor);
  model.mutateAccount(activationDelta('MANUAL'));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a220_main' });
await run('A220 nonempty unregistered numbering blocks tenant removal', async model => {
  await initializeA214(model);
  model.number({ document_type: 'purchaseIn', prefix: 'CGRK', description: '采购入库单' });
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a220_main' });
for (const label of ['a141_main', 'a142_main', 'a163_main']) await run(`${label}: A214 lifecycle allowance remains inaccessible`, async model => {
  await model.fixture.create(); assert.throws(() => model.fixture.beginAccountLifecycle('initialize', model.actor), /exclusive/);
  model.mutateAccount({ initialized: true, version: 1 }); await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label });
await run('A214 pending or lost lifecycle result cannot be laundered by a current read', async model => {
  await model.fixture.create(); model.fixture.beginAccountLifecycle('initialize', model.actor); model.mutateAccount(initializationDelta);
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a214_main' });
for (const [name, change] of Object.entries({ unrelatedName: { name: 'unexpected' }, wrongVersion: { version: 2 },
  alteredSchema: { schema_name: 'tenant_foreign' }, mismatchedInitializationTime: { initialized_at: '2026-10-04T12:00:02Z' },
  unexpectedActivation: { inventory_opening_locked: true }, incompleteInitialization: { initialized: false } })) {
  await run(`A214 initialization rejects ${name} and retains tenant`, async model => {
    await model.fixture.create(); const intent = model.fixture.beginAccountLifecycle('initialize', model.actor); model.mutateAccount({ ...initializationDelta, ...change });
    assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('initialize')));
    await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
  }, { label: 'a214_main' });
}
for (const [name, overrides] of Object.entries({ wrongStatus: { status: 409 }, wrongMethod: { method: 'PUT' }, wrongActor: { actorId: unknownId },
  wrongRoute: { pathname: '/api/system/account-sets/current' }, missingBody: { body: undefined },
  wrongExpectedAccount: { body: { expectedAccountSetId: unknownId, clearBusinessData: false } },
  wrongResponseIdentity: { data: { ok: true, accountSet: { id: unknownId, initialized: true } } } })) {
  await run(`A214 initialization receipt ${name} grants no mutation authority`, async model => {
    await model.fixture.create(); const intent = model.fixture.beginAccountLifecycle('initialize', model.actor); model.mutateAccount(initializationDelta);
    assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('initialize', overrides)));
    await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
  }, { label: 'a214_main' });
}
for (const flag of ['lifecycleProofValid', 'lifecycleAuditValid']) await run(`A214 missing ${flag} blocks registry acceptance`, async model => {
  await model.fixture.create(); const intent = model.fixture.beginAccountLifecycle('initialize', model.actor); model.mutateAccount(initializationDelta); model.set({ [flag]: false });
  assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('initialize')));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a214_main' });
for (const [name, change] of Object.entries({ unexpectedUnlock: { inventory_opening_locked: false }, unexpectedReason: { inventory_opening_lock_reason: 'EXISTING_FORMAL_STOCK' },
  wrongVersion: { version: 3 }, initializedTimeDrift: { initialized_at: '2026-10-04T12:00:04Z' }, unrelatedEnabled: { enabled: false } })) {
  await run(`A214 manual sealing rejects ${name}`, async model => {
    await initializeA214(model); const intent = model.fixture.beginAccountLifecycle('manual', model.actor); model.mutateAccount({ ...activationDelta('MANUAL'), ...change });
    assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual')));
    await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
  }, { label: 'a214_main' });
}
await run('A214 manual response locking timestamp still needs exact PostgreSQL equality', async model => {
  await initializeA214(model); const intent = model.fixture.beginAccountLifecycle('manual', model.actor); model.mutateAccount(activationDelta('MANUAL')); model.set({ lifecycleProofValid: false });
  assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('manual')));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a214_main' });
await run('A214 first-formal needs the exact confirmed numbered document', async model => {
  await initializeA214(model);
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }), /proven draft/);
  model.number(); model.fixture.recordNumberedDocument('otherStockOut', 'QTCK000001');
  assert.throws(() => model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000002' }));
  const intent = model.fixture.beginAccountLifecycle('first-formal', model.actor, { id: unknownId, billNo: 'QTCK000001' }); model.mutateAccount(activationDelta('FIRST_FORMAL_STOCK'));
  assert.throws(() => model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('first-formal', { data: { id: tenantId, billNo: 'QTCK000001', status: 'AUDITED' } }), model.activation()));
  await assert.rejects(model.close()); assert.equal(model.state().dropCalls, 0);
}, { label: 'a214_isolation' });
await run('A214 unregistered actor and wrong intent cannot authorize state', async model => {
  await model.fixture.create(); assert.throws(() => model.fixture.beginAccountLifecycle('initialize', model.secondActor), /not registered/);
  const intent = model.fixture.beginAccountLifecycle('initialize', model.actor); model.mutateAccount(initializationDelta);
  assert.throws(() => model.fixture.recordAccountLifecycle('f'.repeat(32), model.lifecycleReceipt('initialize')), /exact pending/);
  model.fixture.recordAccountLifecycle(intent, model.lifecycleReceipt('initialize')); assert((await model.close()).removed);
}, { label: 'a214_main' });
for (const label of ['a214_fault', 'a214_other', 'a214_main_extra', 'a215_fault', 'a215_isolation', 'a215_main_extra', 'a216_fault', 'a216_isolation', 'a216_main_extra', 'a217_fault', 'a217_isolation', 'a217_main_extra', 'a218_fault', 'a218_isolation', 'a218_main_extra', 'a219_fault', 'a219_isolation', 'a219_main_extra', 'a220_fault', 'a220_isolation', 'a220_main_extra']) {
  assert.throws(() => createOwnedAccountSetFixture({ rootDir: tmpdir(), apiBase: 'http://127.0.0.1:8080', runId: 'contract12345678', label, sql: () => { throw new Error('must not run'); }, owner: {} }),
    error => error.code === 'ERR_ASSERTION' && error.operator === 'match');
  results.push({ name: `${label}: no accidental A214 policy expansion`, ok: true });
}
function rejectedAuditCase(status = 409, pathname = '/api/system/account-sets/current/initialize') {
  const actor = { userId: actorId, username: 'r_a214_owner_0123456789abcdef', displayName: 'A214 受控身份' };
  const account = { id: tenantId, code: 'A214-OWNED', name: 'A214 独立账套' };
  const method = pathname === '/api/inventory/opening-stock' ? 'PUT' : 'POST';
  const receipt = { actorId, method, pathname, status, data: { status, reason: '拒绝此写入', message: '拒绝此写入' } };
  const original = { id: '55555555-5555-4555-8555-555555555555', success: true, arbitraryHistoricalField: 'must remain byte-for-byte equivalent' };
  const added = { id: unknownId, module_code: 'SECURITY', action_code: status === 403 ? 'WRITE_DENIED' : 'WRITE_FAILED',
    target_type: 'http_endpoint', target_id: null, target_no: `${method} ${pathname}`, before_state: null, after_state: null,
    success: false, failure_reason: receipt.data.reason, operated_by: actorId, operated_at: '2026-10-04T12:00:01Z',
    actor_type: 'USER', actor_username: actor.username, actor_display_name: actor.displayName,
    account_set_id: account.id, account_set_code: account.code, account_set_name: account.name };
  return { before: [original], after: [structuredClone(original), added], receipt, actor, account,
    startedAt: '2026-10-04T12:00:00Z', finishedAt: '2026-10-04T12:00:02Z' };
}
for (const [status, pathname] of [[409, '/api/system/account-sets/current/initialize'], [400, '/api/system/account-sets/current/inventory-activation'],
  [403, '/api/system/account-sets/current/inventory-activation'], [409, '/api/inventory/opening-stock']]) {
  const model = rejectedAuditCase(status, pathname);
  assert.deepEqual(assertA214RejectedWriteLogAppend(model), model.after[1]);
  results.push({ name: `A214 ${status} ${pathname}: exact one failure audit accepted with all historical rows intact`, ok: true });
}
for (const [field, value] of Object.entries({ module_code: 'SYSTEM', action_code: 'ACTIVATE_INVENTORY', target_type: 'sys_account_set',
  target_id: tenantId, target_no: 'POST /api/foreign', before_state: {}, after_state: {}, success: true, failure_reason: 'other reason',
  operated_by: unknownId, operated_at: '2026-10-04T11:59:59Z', actor_type: 'SYSTEM', actor_username: 'admin', actor_display_name: 'other actor',
  account_set_id: unknownId, account_set_code: 'BLD-TEST', account_set_name: 'foreign account', unexpected_field: true })) {
  const model = rejectedAuditCase(); model.after[1][field] = value;
  assert.throws(() => assertA214RejectedWriteLogAppend(model));
  results.push({ name: `A214 rejected audit ${field} mismatch cannot authorize append or cleanup`, ok: true });
}
for (const [name, mutate] of [
  ['old row removed', model => model.after.shift()],
  ['old row changed', model => { model.after[0].success = false; }],
  ['no new audit', model => model.after.pop()],
  ['two new audits', model => model.after.push({ ...model.after[1], id: '66666666-6666-4666-8666-666666666666' })],
  ['duplicate UUID', model => { model.after[1].id = model.before[0].id; }],
  ['GET forbidden append', model => { model.receipt.method = 'GET'; }],
  ['unplanned endpoint', model => { model.receipt.pathname = '/api/other-stock-outs/QTCK000001/audit'; }],
  ['uncontrolled server failure', model => { model.receipt.status = 500; }],
  ['unbound response actor', model => { model.receipt.actorId = unknownId; }],
  ['different response status', model => { model.receipt.data.status = 400; }],
  ['different response reason', model => { model.receipt.data.reason = 'changed'; }],
  ['future audit', model => { model.after[1].operated_at = '2026-10-04T12:00:03Z'; }],
  ['invalid server interval', model => { model.finishedAt = 'invalid'; }]
]) {
  const model = rejectedAuditCase(); mutate(model); assert.throws(() => assertA214RejectedWriteLogAppend(model));
  results.push({ name: `A214 rejected write: ${name} must fail closed`, ok: true });
}
console.log(JSON.stringify({ ok: true, cases: results.length, scope: "offline controller and SQL-shape contract; not real PG/API acceptance", results }, null, 2));

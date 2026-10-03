#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  a119DefaultCodes,
  a119OwnedTables,
  assertA119OwnedAccountStateUnchanged,
  captureA119OwnedAccountState
} from "./helpers/a119-owned-account-snapshot.mjs";

// Offline only: SQL is collected as text, never executed. The real A119
// wrapper and removal function are read into a VM with an inert SQL callback.
const source = readFileSync(new URL("./a119-account-set-switch-ui-regression.mjs", import.meta.url), "utf8");
const cases = [];
const account = {
  id: "11900000-0000-4000-8000-000000000001",
  schema_name: "tenant_a119_0123456789abcdef_normal"
};
const owner = {
  userId: "11900000-0000-4000-8000-000000000002",
  username: "r_a119_normal_0123456789abcdef"
};
const hash = "a".repeat(64);
const copy = value => structuredClone(value);
const defaultCodes = {
  md_product_category: ["FINISHED", "PACK", "RAW", "SEMI"],
  md_unit: ["KGS", "PCS", "个", "条", "箱"],
  md_warehouse: ["CK-001", "CK-002", "CK-003", "CK-004", "CK-005", "CK-006", "CK-007", "CK-008"],
  md_production_department: ["AZ", "BZ", "CY", "HJ", "JG"]
};

function record(name, check) {
  check();
  cases.push({ name, ok: true });
}

function metadata() {
  return { namespaceOid: "123456", tables: [...a119OwnedTables] };
}

function aggregate() {
  return {
    ...metadata(),
    data: Object.fromEntries(a119OwnedTables.filter(table => table !== "sys_operation_log")
      .map(table => [table, { count: defaultCodes[table]?.length || 0, sha256: hash }])),
    defaultCodes: copy(defaultCodes),
    foreignOperationLogCount: 0,
    grants: [{
      id: "11900000-0000-4000-8000-000000000003",
      user_id: owner.userId,
      account_set_id: account.id,
      enabled: true,
      is_default: false,
      version: 0,
      role_code: "ADMIN",
      employee_code: null,
      created_at: "2026-10-03T00:00:00+00:00",
      updated_at: "2026-10-03T00:00:00+00:00"
    }]
  };
}

function capture(responses = [metadata(), aggregate()], overrides = {}) {
  const calls = [];
  const state = captureA119OwnedAccountState({
    account, owner, ...overrides,
    queryJson(statement) {
      calls.push(statement);
      assert.ok(calls.length <= responses.length, "snapshot attempted an unexpected extra query");
      return responses[calls.length - 1];
    }
  });
  return { state, calls };
}

function rejectResponse(name, edit, expectedMessage, expectedCalls = 2) {
  record(name, () => {
    const responses = [metadata(), aggregate()];
    edit(responses);
    let calls = 0;
    assert.throws(() => captureA119OwnedAccountState({ account, owner, queryJson() {
      calls += 1;
      assert.ok(calls <= 2);
      return copy(responses[calls - 1]);
    } }), expectedMessage);
    assert.equal(calls, expectedCalls);
  });
}

function extractFunction(name) {
  const oneLine = [...source.matchAll(new RegExp(`^function ${name}\\([^\\n]*\\) \\{[^\\n]*\\}$`, "gm"))];
  if (oneLine.length === 1) return oneLine[0][0];
  assert.equal(oneLine.length, 0, `ambiguous one-line ${name} function`);
  const matches = [...source.matchAll(new RegExp(`^function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1, `expected one actual ${name} function`);
  return matches[0][0];
}

record("the existing 92-table, 91-summary and 22-default-row contract is complete", () => {
  assert.equal(a119OwnedTables.length, 92);
  assert.equal(new Set(a119OwnedTables).size, 92);
  assert.deepEqual([...a119OwnedTables], [...a119OwnedTables].sort());
  assert.deepEqual(a119DefaultCodes, defaultCodes);
  assert.equal(Object.values(defaultCodes).flat().length, 22);
  const { state, calls } = capture();
  assert.equal(calls.length, 2);
  assert.deepEqual(Object.keys(state), ["namespaceOid", "tables", "data", "grants"]);
  assert.equal(Object.keys(state.data).length, 91);
  const expected = aggregate();
  delete expected.defaultCodes;
  delete expected.foreignOperationLogCount;
  assert.deepEqual(state, expected);
});

record("both SQL calls are reads and aggregation preserves every original table digest expression", () => {
  const { calls } = capture();
  for (const statement of calls) {
    assert.match(statement, /^SELECT jsonb_build_object\(/);
    assert.doesNotMatch(statement, /\b(?:INSERT|UPDATE|DELETE|CREATE|DROP|TRUNCATE|COMMIT|ROLLBACK|CALL|DO)\b/);
    assert.match(statement, /SELECT oid::text FROM pg_namespace/);
    assert.match(statement, /jsonb_agg\(tablename ORDER BY tablename\) FROM pg_tables/);
  }
  const originalSummary = runInNewContext(`
    ${extractFunction("assert")}
    ${extractFunction("identifier")}
    ${extractFunction("summarySql")}
    summarySql;
  `, {}, { timeout: 1000 });
  for (const table of a119OwnedTables.filter(table => table !== "sys_operation_log")) {
    assert.ok(calls[1].includes(`(${originalSummary(account.schema_name, table)}) AS summary`), `missing unchanged digest SQL for ${table}`);
  }
  for (const table of Object.keys(defaultCodes)) {
    assert.ok(calls[1].includes(`SELECT jsonb_agg(code ORDER BY code) FROM "${account.schema_name}"."${table}"`));
  }
  assert.ok(calls[1].includes(`actor_username IS DISTINCT FROM '${owner.username}' OR operated_by IS DISTINCT FROM '${owner.userId}'::uuid`));
  assert.ok(calls[1].includes(`jsonb_agg(to_jsonb(g) ORDER BY id)`));
  assert.ok(calls[1].includes(`account_set_id='${account.id}'::uuid`));
});

record("actual A119 wrapper makes eight queries for four independent captures and records the count", () => {
  const calls = [];
  const result = { snapshotPsqlCalls: 0 };
  const wrapper = runInNewContext(`(${extractFunction("captureOwnedState")})`, {
    captureA119OwnedAccountState, result,
    json(statement) {
      calls.push(statement);
      if (calls.length % 2 === 1) return metadata();
      const next = aggregate();
      next.data.md_unit.sha256 = String(calls.length / 2).repeat(64);
      return next;
    }
  }, { timeout: 1000 });
  const snapshots = Array.from({ length: 4 }, () => wrapper(account, owner));
  assert.equal(calls.length, 8);
  assert.equal(result.snapshotPsqlCalls, 8);
  assert.deepEqual(snapshots.map(state => state.data.md_unit.sha256), ["1", "2", "3", "4"].map(value => value.repeat(64)));
  assert.throws(() => assertA119OwnedAccountStateUnchanged(snapshots[0], snapshots[1]), /schema\/data\/grants changed/);
});

for (const [name, change] of [
  ["missing table", tables => tables.pop()],
  ["extra table", tables => tables.push("unknown_table")],
  ["same-count unknown replacement", tables => { tables[0] = "unknown_table"; tables.sort(); }],
  ["duplicate table", tables => { tables[0] = tables[1]; }],
  ["reordered table set", tables => tables.reverse()]
]) {
  rejectResponse(`discovery refuses ${name} before aggregation`, responses => change(responses[0].tables), /unexpected owned schema table set/, 1);
}
rejectResponse("null discovery metadata is refused", responses => { responses[0] = null; }, /invalid snapshot metadata shape/, 1);
rejectResponse("numeric OID is refused", responses => { responses[0].namespaceOid = 123456; }, /namespace OID/, 1);
rejectResponse("schema replacement between the two queries is refused", responses => { responses[1].namespaceOid = "654321"; }, /identity changed during snapshot/);
rejectResponse("table replacement between the two queries is refused", responses => { responses[1].tables[0] = "unknown_table"; }, /unexpected owned schema table set/);
rejectResponse("null aggregate is refused", responses => { responses[1] = null; }, /invalid aggregate snapshot shape/);
rejectResponse("unexpected aggregate field is refused", responses => { responses[1].extra = true; }, /invalid aggregate snapshot shape/);
rejectResponse("missing aggregate field is refused", responses => { delete responses[1].grants; }, /invalid aggregate snapshot shape/);
rejectResponse("missing table digest is refused", responses => { delete responses[1].data.ap_payable; }, /incomplete owned table summaries/);
rejectResponse("extra table digest is refused", responses => { responses[1].data.unknown_table = { count: 0, sha256: hash }; }, /incomplete owned table summaries/);
rejectResponse("malformed digest is refused", responses => { responses[1].data.ap_payable.sha256 = "not-a-digest"; }, /invalid table summary/);
rejectResponse("additional summary field is refused", responses => { responses[1].data.ap_payable.extra = true; }, /invalid table summary/);
rejectResponse("string row count is refused", responses => { responses[1].data.ap_payable.count = "0"; }, /invalid table summary/);
rejectResponse("negative row count is refused", responses => { responses[1].data.ap_payable.count = -1; }, /invalid table summary/);
rejectResponse("unexpected business row is refused", responses => { responses[1].data.ap_payable.count = 1; }, /unexpected business rows/);
rejectResponse("foreign operation log is refused", responses => { responses[1].foreignOperationLogCount = 1; }, /foreign operation log/);
rejectResponse("string zero cannot hide a malformed log count", responses => { responses[1].foreignOperationLogCount = "0"; }, /foreign operation log/);
rejectResponse("missing default code group is refused", responses => { delete responses[1].defaultCodes.md_unit; }, /incomplete default code sets/);
for (const table of Object.keys(defaultCodes)) {
  rejectResponse(`changed default code in ${table} is refused`, responses => { responses[1].defaultCodes[table][0] = "UNKNOWN"; }, /unknown default rows/);
}
rejectResponse("duplicate default code is refused", responses => { responses[1].defaultCodes.md_unit[0] = responses[1].defaultCodes.md_unit[1]; }, /unknown default rows/);
rejectResponse("wrong default row count is refused", responses => { responses[1].data.md_unit.count = 0; }, /unexpected business rows/);
rejectResponse("non-array grants are refused", responses => { responses[1].grants = {}; }, /invalid account grants shape/);
rejectResponse("duplicate grants are refused", responses => { responses[1].grants.push(copy(responses[1].grants[0])); }, /duplicate or unordered account grants/);
rejectResponse("other-account grant is refused", responses => { responses[1].grants[0].account_set_id = owner.userId; }, /grant belongs to another account/);
rejectResponse("incomplete grant row is refused", responses => { delete responses[1].grants[0].enabled; }, /invalid account grant row/);

record("unsafe account or actor identity is rejected without any query", () => {
  for (const overrides of [
    { account: { ...account, schema_name: "public" } },
    { account: { ...account, schema_name: 'tenant_a119_bad";DROP SCHEMA public' } },
    { account: { ...account, id: "not-a-uuid" } },
    { owner: { ...owner, username: "admin" } },
    { owner: { ...owner, userId: "not-a-uuid" } }
  ]) {
    let calls = 0;
    assert.throws(() => captureA119OwnedAccountState({ account, owner, ...overrides, queryJson() { calls += 1; } }), /invalid owned snapshot/);
    assert.equal(calls, 0);
  }
});

record("query failure is propagated without retry or a substitute snapshot", () => {
  for (const failAt of [1, 2]) {
    let calls = 0;
    const failure = new Error("offline injected query failure");
    assert.throws(() => captureA119OwnedAccountState({ account, owner, queryJson() {
      calls += 1;
      if (calls === failAt) throw failure;
      return metadata();
    } }), error => error === failure);
    assert.equal(calls, failAt);
  }
});

record("matching independent captures remain equal and the returned snapshot is detached", () => {
  const responses = [metadata(), aggregate()];
  const { state } = capture(responses);
  assertA119OwnedAccountStateUnchanged(state, capture().state);
  responses[1].grants[0].version += 1;
  responses[1].data.md_unit.sha256 = "b".repeat(64);
  assert.equal(state.grants[0].version, 0);
  assert.equal(state.data.md_unit.sha256, hash);
});

for (const [name, mutate] of [
  ["namespace OID", state => { state.namespaceOid = "654321"; }],
  ["one table digest", state => { state.data.md_unit.sha256 = "b".repeat(64); }],
  ["grant version", state => { state.grants[0].version += 1; }],
  ["grant full row", state => { state.grants[0].updated_at = "2026-10-03T00:00:01+00:00"; }],
  ["missing actor grant", state => { state.grants = []; }]
]) {
  record(`creation/pre-cleanup comparison refuses changed ${name}`, () => {
    const { state } = capture();
    const observed = copy(state);
    mutate(observed);
    assert.throws(() => assertA119OwnedAccountStateUnchanged(state, observed), /schema\/data\/grants changed/);
  });
}

record("pre-cleanup comparison stays before identity cleanup; removal retains every CAS and RESTRICT", () => {
  const comparisonAt = source.indexOf("if (state) assertA119OwnedAccountStateUnchanged(state, observed);");
  assert.ok(comparisonAt > 0);
  assert.ok(comparisonAt < source.indexOf("const closed = await fixture.cleanup("));
  assert.match(source, /if \(account && evidence\.cleanup\.clientsClosed && evidence\.cleanup\.requestsDrained\s*&& evidence\.cleanup\.ownershipVerified && evidence\.cleanup\.identityClosed\)/);
  const sqlCalls = [];
  const remove = runInNewContext(`
    ${extractFunction("assert")}
    ${extractFunction("literal")}
    ${extractFunction("identifier")}
    ${extractFunction("grantsSql")}
    ${extractFunction("summarySql")}
    ${extractFunction("removeOwnedAccount")}
    removeOwnedAccount;
  `, { sql: statement => sqlCalls.push(statement) }, { timeout: 1000 });
  const { state } = capture();
  remove(account, state, owner.userId);
  assert.equal(sqlCalls.length, 1);
  const statement = sqlCalls[0];
  assert.match(statement, /^BEGIN; SET LOCAL lock_timeout='5s';/);
  assert.equal((statement.match(/FOR UPDATE/g) || []).length, 2);
  assert.equal((statement.match(/IN ACCESS EXCLUSIVE MODE/g) || []).length, 92);
  assert.equal((statement.match(/A119 business data drift:/g) || []).length, 91);
  assert.equal((statement.match(/A119 live or unknown dependency/g) || []).length, 7);
  for (const message of ["account drift", "grant drift", "schema replaced", "table set drift"]) {
    assert.ok(statement.includes(`RAISE EXCEPTION 'A119 ${message}'`));
  }
  assert.match(statement, /DROP TABLE [\s\S]*? RESTRICT;/);
  assert.ok(statement.includes(`DROP SCHEMA "${account.schema_name}" RESTRICT;`));
  assert.doesNotMatch(statement, /CASCADE/);
  assert.match(statement, /COMMIT;$/);
});

console.log(JSON.stringify({ ok: true, count: cases.length, cases }, null, 2));

#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import vm from "node:vm";

// Read declarations as text; never import A135 or a historical executable contract.
const source = await readFile(new URL("./a135-public-security-boundary-regression.mjs", import.meta.url), "utf8");
const output = new URL("../verification/a214-r4/source-diagnostic-contract.json", import.meta.url);
const digest = value => createHash("sha256").update(value).digest("hex");
const plain = value => JSON.parse(JSON.stringify(value));
const cases = [];
const report = {
  ok: false, count: 0, cases, sourceSha256: digest(source),
  limits: [
    "Actual assertion declarations and the actual source-assertions block execute against in-memory snapshots; no A135 top-level code is imported.",
    "The VM has no process, filesystem, HTTP, Redis or database driver; its fingerprint function is a counted in-memory stub.",
    "Injected snapshots can isolate paths that an earlier real Redis reader would reject. This proves diagnostic wiring, not the cause of the historical failure.",
    "This contract does not prove live limits, Redis timing, database state, isolated backend lifecycle or cleanup; those require the separately authorized A135 run."
  ]
};

function extract(name) {
  const matches = [...source.matchAll(new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1, `actual function must be unique: ${name}`);
  new vm.Script(matches[0][0], { filename: `a214-r4-${name}.vm` });
  return matches[0][0];
}
function uniqueIndex(marker) {
  const index = source.indexOf(marker);
  assert(index >= 0 && source.indexOf(marker, index + marker.length) === -1, "source marker must be unique");
  return index;
}
function check(name, action) {
  action();
  cases.push(name);
}

try {
  const names = ["assert", "assertTtl", "assertRedisKeysContainNoPlaintext", "errorText", "safeTransportDiagnostic", "sorted", "canonicalJson", "sha256", "redisRateKeys"];
  const selected = names.map(extract).join("\n");
  const sourceBlock = source.slice(uniqueIndex('    passwordResetCheckpoint = "source-assertions";'), uniqueIndex("    isolation.source = {"));
  const compiledHelpers = new vm.Script(`${selected}\n({${names.join(",")}})`, { filename: "a214-r4-actual-helpers.vm" });
  const compiledBlock = new vm.Script(`(() => {\n${sourceBlock}\n})()`, { filename: "a214-r4-actual-source-assertions.vm" });
  report.extractedFunctions = names;
  report.extractedFunctionsSha256 = digest(selected);
  report.sourceAssertionBlockSha256 = digest(sourceBlock);

  function fixture({ plaintextProbe = false } = {}) {
    const token = "012345abcdef";
    const sourcePrefix = `jdy:a135:{${token}-source}`;
    const sourceUnknowns = Array.from({ length: 11 }, (_value, index) => `offline-user-${index}`);
    // A deliberately short anonymous username occurs in the unchanged key prefix.
    // Build its correct hashed account key, so only the real plaintext assertion fails.
    if (plaintextProbe) sourceUnknowns[0] = "a135";
    const keyFor = username => `${sourcePrefix}:account:${digest(username)}`;
    const globalKey = `${sourcePrefix}:global`, sourceKey = `${sourcePrefix}:source:${digest("127.0.0.1")}`;
    const keys = [globalKey, sourceKey, ...sourceUnknowns.slice(0, 10).map(keyFor)].sort((left, right) => left.localeCompare(right));
    const values = Object.fromEntries(keys.map(key => [key, key === globalKey || key === sourceKey ? 10 : 1]));
    const ttlMs = Object.fromEntries(keys.map(key => [key, key === globalKey ? 60_000 : key === sourceKey ? 600_000 : 900_000]));
    const before = { keys: [...keys], values: { ...values }, ttlMs: { ...ttlMs }, elapsedMs: 120 };
    const after = { keys: [...keys], values: { ...values }, ttlMs: { ...ttlMs }, elapsedMs: 140 };
    const baseline = { requests: "mock-requests", requestLogs: "mock-request-logs", resetOutbox: "mock-reset-outbox" };
    const f = { before, after, baseline, fingerprint: { ...baseline }, fingerprintCalls: 0, fingerprintError: null,
      globalKey, sourceKey, accountKeys: sourceUnknowns.slice(0, 10).map(keyFor), rejectedKey: keyFor(sourceUnknowns[10]) };
    f.context = vm.createContext({
      createHash, performance: { now: () => 100 }, transportFailureDiagnostics: new WeakMap(), passwordResetCheckpoint: "not-started",
      sourcePrefix, sourceUnknowns, token, sourceBeforeLimit: before, sourceAfterLimit: after, baselineFingerprint: baseline,
      passwordResetFingerprint: () => {
        f.fingerprintCalls += 1;
        if (f.fingerprintError) throw f.fingerprintError;
        return f.fingerprint;
      }
    });
    f.methods = compiledHelpers.runInContext(f.context, { timeout: 1000 });
    f.run = () => compiledBlock.runInContext(f.context, { timeout: 1000 });
    return f;
  }

  function failureOf(f, id, fingerprintCalls = 0) {
    let failure;
    try { f.run(); } catch (error) { failure = error; }
    assert(failure, "the actual source assertion must fail");
    assert.equal(failure.code, "A135_ASSERTION_FAILED");
    const diagnostic = JSON.parse(f.methods.errorText(failure));
    assert.equal(diagnostic.stage, "isolation");
    assert.equal(diagnostic.checkpoint, "source-assertions");
    assert.equal(diagnostic.error.assertion.id, id);
    assert.equal(diagnostic.error.assertion.beforeSnapshotElapsedMs, 120);
    assert.equal(diagnostic.error.assertion.afterSnapshotElapsedMs, 140);
    assert.equal(f.fingerprintCalls, fingerprintCalls);
    return { failure, diagnostic, assertion: diagnostic.error.assertion };
  }

  // Projection-only probes also create errors with the real production assert.
  function project(context, mutateError = () => {}) {
    const f = fixture();
    let failure;
    try { f.methods.assert(false, "PRIVATE_MESSAGE_SENTINEL", context); } catch (error) { failure = error; }
    assert.equal(failure.code, "A135_ASSERTION_FAILED");
    mutateError(failure);
    const text = f.methods.errorText(failure);
    return { text, value: JSON.parse(text) };
  }

  check("source block has one final fingerprint read and no request or Redis operations", () => {
    assert.equal((sourceBlock.match(/\bpasswordResetFingerprint\s*\(/g) ?? []).length, 1);
    assert(!/\b(?:redisSnapshot|redisReadCommand|redisCommand|postPasswordReset|postPublicPasswordResetRequest|fetch|sqlJson|sqlScalar|clearRedisPrefix)\s*\(/.test(sourceBlock));
    const f = fixture();
    for (const name of ["process", "require", "fetch", "redisSnapshot", "sqlJson", "setTimeout"]) {
      assert.equal(new vm.Script(`typeof ${name}`).runInContext(f.context), "undefined");
    }
  });
  check("actual source assertions accept all three inclusive TTL maxima and read fingerprint once", () => {
    const f = fixture();
    f.run();
    assert.equal(f.fingerprintCalls, 1);
    assert.equal(f.context.passwordResetCheckpoint, "source-assertions");
  });
  check("actual source assertions accept the inclusive TTL minimum", () => {
    const f = fixture();
    for (const key of f.after.keys) f.after.ttlMs[key] = 1;
    f.run();
    assert.equal(f.fingerprintCalls, 1);
  });
  check("source counter-before failure has fixed ID and bounded observations", () => {
    const f = fixture();
    f.before.values[f.globalKey] = 9;
    const { assertion: a } = failureOf(f, "A135_SOURCE_COUNTERS_BEFORE");
    assert.equal(a.globalPresent, true); assert.equal(a.sourcePresent, true);
    assert.equal(a.globalCount, 9); assert.equal(a.sourceCount, 10); assert.equal(a.expectedCount, 10);
  });
  check("counter comparison retains the complete values-map equality condition", () => {
    const f = fixture();
    f.after.values[f.accountKeys[0]] = 2;
    const { assertion: a } = failureOf(f, "A135_SOURCE_COUNTERS_UNCHANGED");
    assert.equal(a.beforeGlobalCount, 10); assert.equal(a.afterGlobalCount, 10);
    assert.equal(a.beforeSourceCount, 10); assert.equal(a.afterSourceCount, 10);
    assert.equal(a.beforeEntryCount, 12); assert.equal(a.afterEntryCount, 12);
    assert.equal(a.addedCount, 0); assert.equal(a.removedCount, 0); assert.equal(a.changedCount, 1);
  });
  check("counter diagnostics count added and removed entries without exposing keys", () => {
    const f = fixture();
    delete f.after.values[f.accountKeys[0]];
    f.after.values[f.rejectedKey] = 1;
    const { assertion: a } = failureOf(f, "A135_SOURCE_COUNTERS_UNCHANGED");
    assert.equal(a.addedCount, 1); assert.equal(a.removedCount, 1); assert.equal(a.changedCount, 0);
  });
  check("rejected account key assertion keeps its original precedence", () => {
    const f = fixture();
    f.after.keys[f.after.keys.indexOf(f.accountKeys[0])] = f.rejectedKey;
    const { assertion: a } = failureOf(f, "A135_SOURCE_REJECTED_ACCOUNT_ABSENT");
    assert.equal(a.rejectedAccountPresent, true); assert.equal(a.afterKeyCount, 12);
  });
  check("exact key-set assertion reports only membership counts", () => {
    const f = fixture();
    f.after.keys[f.after.keys.indexOf(f.accountKeys[0])] = "PRIVATE_UNEXPECTED_KEY_SENTINEL";
    const { assertion: a, diagnostic } = failureOf(f, "A135_SOURCE_KEY_SET");
    assert.equal(a.expectedKeyCount, 12); assert.equal(a.actualKeyCount, 12);
    assert.equal(a.acceptedAccountCount, 9); assert.equal(a.missingCount, 1); assert.equal(a.unexpectedCount, 1);
    assert.equal(a.globalPresent, true); assert.equal(a.sourcePresent, true); assert.equal(a.rejectedAccountPresent, false);
    assert(!JSON.stringify(diagnostic).includes("PRIVATE_UNEXPECTED_KEY_SENTINEL"));
  });
  check("exact key-list equality remains sensitive to order", () => {
    const f = fixture(); f.after.keys.reverse();
    const { assertion: a } = failureOf(f, "A135_SOURCE_KEY_SET");
    assert.equal(a.missingCount, 0); assert.equal(a.unexpectedCount, 0);
  });

  for (const [kind, id, maximum] of [["global", "A135_SOURCE_GLOBAL_TTL", 60_000], ["source", "A135_SOURCE_ADDRESS_TTL", 600_000], ["account", "A135_SOURCE_ACCOUNT_TTL", 900_000]]) {
    for (const [label, value, expectedKind] of [["zero", 0, "non-positive"], ["over maximum", maximum + 1, "out-of-range"], ["missing", undefined, "missing"]]) {
      check(`${kind} TTL ${label} identifies the actual assertion without changing its limit`, () => {
        const f = fixture();
        const key = kind === "global" ? f.globalKey : kind === "source" ? f.sourceKey : f.accountKeys[9];
        if (value === undefined) delete f.after.ttlMs[key]; else f.after.ttlMs[key] = value;
        const { assertion: a } = failureOf(f, id);
        assert.equal(a.actualTtlMs, value === undefined ? null : value);
        assert.equal(a.valueKind, expectedKind); assert.equal(a.maximumTtlMs, maximum);
        if (kind === "account") assert.equal(a.accountIndex, 9);
      });
    }
  }
  check("first account TTL failure retains index zero", () => {
    const f = fixture(); f.after.ttlMs[f.accountKeys[0]] = 0;
    assert.equal(failureOf(f, "A135_SOURCE_ACCOUNT_TTL").assertion.accountIndex, 0);
  });
  check("plaintext helper is reached through the real source block and emits only counts", () => {
    const f = fixture({ plaintextProbe: true });
    const { assertion: a } = failureOf(f, "A135_SOURCE_NO_PLAINTEXT");
    assert.equal(a.keyCount, 12); assert.equal(a.checkedPlaintextCount, 25);
  });
  for (const field of ["requests", "requestLogs", "resetOutbox"]) {
    check(`database ${field} mismatch reuses the one original fingerprint read`, () => {
      const f = fixture(); f.fingerprint[field] = "PRIVATE_DATABASE_FINGERPRINT_SENTINEL";
      const { assertion: a, diagnostic } = failureOf(f, "A135_SOURCE_DATABASE_UNCHANGED", 1);
      for (const key of ["requests", "requestLogs", "resetOutbox"]) assert.equal(a[`${key}Unchanged`], key !== field);
      assert(!JSON.stringify(diagnostic).includes("PRIVATE_DATABASE_FINGERPRINT_SENTINEL"));
    });
  }
  check("database assertion still compares the full fingerprint object", () => {
    const f = fixture(); f.fingerprint.extra = "PRIVATE_EXTRA_FINGERPRINT_SENTINEL";
    const { assertion: a } = failureOf(f, "A135_SOURCE_DATABASE_UNCHANGED", 1);
    assert.equal(a.requestsUnchanged, true); assert.equal(a.requestLogsUnchanged, true); assert.equal(a.resetOutboxUnchanged, true);
  });
  check("fingerprint read errors remain runtime errors rather than assertion failures", () => {
    const f = fixture(); f.fingerprintError = Object.assign(new Error("PRIVATE_DATABASE_ERROR_SENTINEL"), { code: "ECONNRESET" });
    assert.throws(f.run, error => error === f.fingerprintError);
    assert.equal(f.fingerprintCalls, 1);
    const text = f.methods.errorText(f.fingerprintError), diagnostic = JSON.parse(text);
    assert.equal(diagnostic.error.code, "ECONNRESET"); assert.equal(Object.hasOwn(diagnostic.error, "assertion"), false);
    assert(!text.includes("PRIVATE_DATABASE_ERROR_SENTINEL"));
  });

  check("per-ID field allowlists and fixed expectations reject sensitive caller properties", () => {
    const sentinel = "PRIVATE_KEY_IP_USERNAME_CONTACT_COOKIE_TOKEN_SQL_FINGERPRINT_SENTINEL";
    const probes = [
      ["A135_SOURCE_COUNTERS_BEFORE", ["globalPresent", "sourcePresent", "globalCount", "sourceCount", "expectedCount"]],
      ["A135_SOURCE_COUNTERS_UNCHANGED", ["beforeGlobalCount", "afterGlobalCount", "beforeSourceCount", "afterSourceCount", "beforeEntryCount", "afterEntryCount", "addedCount", "removedCount", "changedCount"]],
      ["A135_SOURCE_REJECTED_ACCOUNT_ABSENT", ["rejectedAccountPresent", "afterKeyCount"]],
      ["A135_SOURCE_KEY_SET", ["actualKeyCount", "globalPresent", "sourcePresent", "acceptedAccountCount", "rejectedAccountPresent", "missingCount", "unexpectedCount", "expectedKeyCount"]],
      ["A135_SOURCE_GLOBAL_TTL", ["actualTtlMs", "maximumTtlMs", "valueKind"]],
      ["A135_SOURCE_ADDRESS_TTL", ["actualTtlMs", "maximumTtlMs", "valueKind"]],
      ["A135_SOURCE_ACCOUNT_TTL", ["accountIndex", "actualTtlMs", "maximumTtlMs", "valueKind"]],
      ["A135_SOURCE_NO_PLAINTEXT", ["keyCount", "checkedPlaintextCount"]],
      ["A135_SOURCE_DATABASE_UNCHANGED", ["requestsUnchanged", "requestLogsUnchanged", "resetOutboxUnchanged"]]
    ];
    for (const [id, fields] of probes) {
      const context = { id, beforeSnapshotElapsedMs: 0, afterSnapshotElapsedMs: 3_600_000,
        message: sentinel, stack: sentinel, key: sentinel, username: sentinel, contact: sentinel, cookie: sentinel, token: sentinel, sql: sentinel, fingerprint: sentinel,
        expectedCount: 999, expectedKeyCount: 999, maximumTtlMs: 999, valueKind: sentinel, unrelatedBoolean: true, unrelatedNumber: 7 };
      const { text, value } = project(context, error => { error.message = sentinel; error.stack = sentinel; });
      assert(!text.includes(sentinel));
      assert.deepEqual(Object.keys(value.error.assertion).sort(), ["id", ...fields, "beforeSnapshotElapsedMs", "afterSnapshotElapsedMs"].sort());
      if (id === "A135_SOURCE_COUNTERS_BEFORE") assert.equal(value.error.assertion.expectedCount, 10);
      if (id === "A135_SOURCE_KEY_SET") assert.equal(value.error.assertion.expectedKeyCount, 12);
      if (id.endsWith("_TTL")) assert.equal(value.error.assertion.maximumTtlMs, id === "A135_SOURCE_GLOBAL_TTL" ? 60_000 : id === "A135_SOURCE_ADDRESS_TTL" ? 600_000 : 900_000);
    }
  });
  check("diagnostic numbers are bounded without coercion or clamping", () => {
    const bounds = [
      ["A135_SOURCE_COUNTERS_BEFORE", "globalCount", 0, 1000],
      ["A135_SOURCE_COUNTERS_UNCHANGED", "beforeEntryCount", 0, 12],
      ["A135_SOURCE_COUNTERS_UNCHANGED", "changedCount", 0, 24],
      ["A135_SOURCE_KEY_SET", "acceptedAccountCount", 0, 10],
      ["A135_SOURCE_ACCOUNT_TTL", "accountIndex", 0, 9],
      ["A135_SOURCE_ACCOUNT_TTL", "actualTtlMs", -2, 86_400_000],
      ["A135_SOURCE_NO_PLAINTEXT", "checkedPlaintextCount", 0, 25],
      ["A135_SOURCE_COUNTERS_BEFORE", "beforeSnapshotElapsedMs", 0, 3_600_000]
    ];
    for (const [id, field, minimum, maximum] of bounds) {
      for (const value of [minimum, maximum]) assert.equal(project({ id, [field]: value }).value.error.assertion[field], value);
      for (const value of [minimum - 1, maximum + 1, 0.5, "1", true, null, undefined, NaN, Infinity, {}, []]) {
        assert.equal(project({ id, [field]: value }).value.error.assertion[field], null);
      }
    }
  });
  check("boolean evidence accepts only actual booleans", () => {
    for (const value of [true, false, "true", 1, 0, null, undefined, {}]) {
      const a = project({ id: "A135_SOURCE_DATABASE_UNCHANGED", requestsUnchanged: value }).value.error.assertion;
      assert.equal(a.requestsUnchanged, typeof value === "boolean" ? value : null);
    }
  });
  check("TTL valueKind is derived safely and cannot be supplied by the caller", () => {
    for (const [value, expectedKind] of [[undefined, "missing"], ["1", "non-integer"], [1.5, "non-integer"], [-2, "non-positive"], [0, "non-positive"], [1, "valid"], [60_000, "valid"], [60_001, "out-of-range"], [86_400_001, "out-of-range"]]) {
      const a = project({ id: "A135_SOURCE_GLOBAL_TTL", actualTtlMs: value, valueKind: "PRIVATE_OVERRIDE_SENTINEL" }).value.error.assertion;
      assert.equal(a.valueKind, expectedKind);
    }
  });
  check("unknown IDs and malformed assertion payloads add no error fields", () => {
    for (const context of [undefined, null, [], "PRIVATE_STRING_SENTINEL", { id: "PRIVATE_UNKNOWN_SENTINEL" }, { id: "__proto__" }, { id: "constructor" }, { id: 1 }, { id: "x".repeat(100_000) }]) {
      const { value, text } = project(context);
      assert.equal(Object.hasOwn(value.error, "assertion"), false);
      assert(!text.includes("PRIVATE_")); assert(text.length < 1000);
    }
    const { value } = project({ id: "A135_SOURCE_COUNTERS_BEFORE" }, error => { error.code = "ECONNRESET"; });
    assert.equal(Object.hasOwn(value.error, "assertion"), false);
  });
  check("stateful ID and boolean getters cannot replace validated observations", () => {
    let idReads = 0, booleanReads = 0;
    const context = {
      get id() { idReads += 1; return idReads === 1 ? "A135_SOURCE_COUNTERS_BEFORE" : "PRIVATE_ID_GETTER_SENTINEL"; },
      get globalPresent() { booleanReads += 1; return booleanReads === 1 ? true : "PRIVATE_BOOLEAN_GETTER_SENTINEL"; }
    };
    const { value, text } = project(context);
    assert.equal(idReads, 1); assert.equal(booleanReads, 1);
    assert.equal(value.error.assertion.id, "A135_SOURCE_COUNTERS_BEFORE");
    assert.equal(value.error.assertion.globalPresent, true);
    assert(!text.includes("PRIVATE_"));
  });
  check("an unknown first ID is rejected without rereading it or accessing fields", () => {
    let idReads = 0, fieldReads = 0;
    const context = {
      get id() { idReads += 1; return idReads === 1 ? "PRIVATE_UNKNOWN_GETTER_SENTINEL" : "A135_SOURCE_COUNTERS_BEFORE"; },
      get globalPresent() { fieldReads += 1; return "PRIVATE_FIELD_GETTER_SENTINEL"; }
    };
    const { value, text } = project(context);
    assert.equal(idReads, 1); assert.equal(fieldReads, 0);
    assert.equal(Object.hasOwn(value.error, "assertion"), false);
    assert(!text.includes("PRIVATE_"));
  });
  check("TTL and elapsed getters each supply one consistent observation", () => {
    let ttlReads = 0, elapsedReads = 0;
    const context = {
      id: "A135_SOURCE_GLOBAL_TTL",
      get actualTtlMs() { ttlReads += 1; return ttlReads === 1 ? 60_001 : "PRIVATE_TTL_GETTER_SENTINEL"; },
      get beforeSnapshotElapsedMs() { elapsedReads += 1; return elapsedReads === 1 ? 120 : "PRIVATE_ELAPSED_GETTER_SENTINEL"; }
    };
    const { value, text } = project(context);
    assert.equal(ttlReads, 1); assert.equal(elapsedReads, 1);
    assert.equal(value.error.assertion.actualTtlMs, 60_001);
    assert.equal(value.error.assertion.valueKind, "out-of-range");
    assert.equal(value.error.assertion.beforeSnapshotElapsedMs, 120);
    assert(!text.includes("PRIVATE_"));
  });
  check("untagged assertions and legacy helper callers retain the old error shape", () => {
    const f = fixture();
    for (const action of [() => f.methods.assert(false, "PRIVATE_MESSAGE_SENTINEL"), () => f.methods.assertTtl(0, 60_000, "PRIVATE_LABEL_SENTINEL"),
      () => f.methods.assertRedisKeysContainNoPlaintext(["PRIVATE_KEY_SENTINEL"], ["PRIVATE"], "PRIVATE_LABEL_SENTINEL")]) {
      let failure; try { action(); } catch (error) { failure = error; }
      assert.equal(failure.code, "A135_ASSERTION_FAILED");
      const text = f.methods.errorText(failure), diagnostic = JSON.parse(text);
      assert(!text.includes("PRIVATE_"));
      assert.deepEqual(Object.keys(diagnostic.error).sort(), ["name", "code", "errno", "syscall", "redisValueKind", "redisField", "redisKeyKind", "cause", "errors"].sort());
    }
  });
  check("AggregateError and cyclic causes retain bounded safe diagnostics", () => {
    const f = fixture();
    let tagged; try { f.methods.assert(false, "PRIVATE_MESSAGE_SENTINEL", { id: "A135_SOURCE_GLOBAL_TTL", actualTtlMs: 0 }); } catch (error) { tagged = error; }
    const aggregate = new AggregateError([tagged], "PRIVATE_AGGREGATE_SENTINEL", { cause: tagged });
    tagged.cause = aggregate;
    const diagnostic = JSON.parse(f.methods.errorText(aggregate));
    assert.equal(diagnostic.error.cause.assertion.id, "A135_SOURCE_GLOBAL_TTL");
    assert.equal(diagnostic.error.cause.cause, null); assert.equal(diagnostic.error.errors.length, 0);
    assert(!JSON.stringify(diagnostic).includes("PRIVATE_"));
    const root = new AggregateError([], "PRIVATE_ROOT_SENTINEL");
    let cursor = root;
    for (let index = 0; index < 10; index += 1) { cursor.cause = new Error("PRIVATE_DEEP_SENTINEL"); cursor = cursor.cause; }
    root.errors = Array.from({ length: 20 }, () => new AggregateError([new Error("PRIVATE_LEAF_SENTINEL")], "PRIVATE_CHILD_SENTINEL"));
    const bounded = JSON.parse(f.methods.errorText(root));
    let count = 0, depthMaximum = 0;
    const visit = (node, depth) => { if (!node) return; count += 1; depthMaximum = Math.max(depthMaximum, depth); assert(node.errors.length <= 8); visit(node.cause, depth + 1); node.errors.forEach(child => visit(child, depth + 1)); };
    visit(bounded.error, 0);
    assert(count <= 12); assert(depthMaximum <= 4); assert(!JSON.stringify(bounded).includes("PRIVATE_"));
    const broad = plain(f.methods.safeTransportDiagnostic("isolation", 0, new AggregateError(Array.from({ length: 20 }, () => new Error("PRIVATE_WIDTH_SENTINEL"))), 0));
    assert.equal(broad.error.errors.length, 8);
  });
  report.ok = true;
} catch (error) {
  // Never publish raw model errors, whose messages may deliberately contain sentinels.
  report.failure = { code: "A214_R4_CONTRACT_FAILED", completedCases: cases.length };
  throw error;
} finally {
  report.count = cases.length;
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
}

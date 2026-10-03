#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";

// Offline control-flow contract. Extract the real script functions and final
// cleanup block; never import a migration script or expose real child-process,
// filesystem-write, network, database, Redis or signal APIs to the VM.
const root = path.resolve(import.meta.dirname, "..");
const scripts = [
  [141, "a141-settlement-migration-regression.mjs"],
  [142, "a142-sales-return-migration-regression.mjs"],
  [146, "a146-numbering-rule-migration-regression.mjs"],
  [147, "a147-inventory-source-trace-migration-regression.mjs"],
  [151, "a151-material-scrap-migration-regression.mjs"],
  [167, "a167-production-plan-multi-line-migration-regression.mjs"]
];
const functionNames = [
  "safeDatabase", "ensureRunning", "errorText", "sqlLiteral", "literal",
  "psql", "sqlJson", "createDatabase", "dropDatabase", "persistResult",
  "processGroupIsAlive", "waitForProcessGroupExit", "stopBackend",
  "redisNamespaceKeys", "redisKeys", "clearRedisNamespace", "clearRedisKeys",
  "recordCleanupError", "observeOwnedProcesses", "requireClosedOwnedProcesses",
  "exitLastResort", "cleanup", "removeLifecycleHandlers"
];
const requiredFunctions = [
  "createDatabase", "dropDatabase", "persistResult", "processGroupIsAlive",
  "stopBackend", "exitLastResort", "cleanup",
  "removeLifecycleHandlers"
];
const cases = [];
const sources = [];

function extractFunctions(source, filename) {
  const extracted = new Map();
  for (const name of functionNames) {
    // These scripts keep module-level function closing braces at column zero.
    // Refuse ambiguous/missing declarations instead of substituting test logic.
    const pattern = new RegExp(`^(?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}$`, "gm");
    const matches = [...source.matchAll(pattern)];
    assert(matches.length <= 1, `${filename}: ambiguous ${name}`);
    if (matches.length) extracted.set(name, matches[0][0]);
  }
  for (const name of requiredFunctions) {
    assert(extracted.has(name), `${filename}: missing actual ${name} function`);
  }
  return [...extracted.values()].join("\n\n");
}

function extractFinalization(source, id, filename) {
  const pattern = id === 151
    ? /^try \{\n  await cleanup\(\);[\s\S]*?^\}$/gm
    : /^\} finally \{[\s\S]*?^\}$/gm;
  const matches = [...source.matchAll(pattern)];
  assert.equal(matches.length, 1, `${filename}: actual main cleanup block must be unique`);
  const block = matches[0][0];
  assert.match(block, /await cleanup\(\)/, `${filename}: main must await cleanup`);
  assert.match(block, /await persistResult\(\)/, `${filename}: main must persist after cleanup`);
  // Supply an empty try body only to make the extracted finally syntactically
  // standalone. Its cleanup/error/result/persistence statements stay unchanged.
  return id === 151 ? block : `try {} finally {${block.slice("} finally {".length)}`;
}

function makeHarness(id, filename, functions, finalization, mode) {
  const token = "012345abcdef";
  const upgradeDatabase = `jdy_a${id}_mig_${token}`;
  const freshDatabase = `jdy_a${id}_fresh_${token}`;
  const invalidDatabase = `jdy_a${id}_invalid_${token}`;
  const ownedDatabases = id === 146
    ? [upgradeDatabase, freshDatabase, invalidDatabase]
    : [upgradeDatabase, freshDatabase];
  const redisNamespace = `jdy:a${id}:migration:${token}`;
  const passwordResetPrefix = `jdy:a${id}:{migration-${token}}:password-reset`;
  const existingDatabases = new Set(mode === "create-rejected" ? [upgradeDatabase] : []);
  const redis = new Set([`${redisNamespace}:sessions:mock`]);
  const writes = [];
  const dropped = [];
  const redisDeleted = [];
  const signals = [];
  let processQueries = 0;
  let clock = Date.UTC(2026, 9, 3);
  let processAlive = mode === "stoppable" || mode === "running";
  const processInfo = {
    name: `a${id}-mock-backend`, child: { pid: 41001 },
    logPath: `/mock/a${id}-backend.log`, stopped: false, forcedKill: false
  };
  const hasProcess = ["stoppable", "identity-error", "running"].includes(mode);
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const context = {
    assert, Error, path, Date: MockDate,
    root: "/mock", rootDir: "/mock", container: "mock-postgres", redisContainer: "mock-redis",
    user: "mock-user", databaseUser: "mock-user", databasePassword: "mock-password",
    upgradeDatabase, freshDatabase, invalidDatabase, ownedDatabases,
    redisNamespace, passwordResetPrefix, passwordResetRedisPrefix: passwordResetPrefix,
    createdDatabases: new Set(), processes: hasProcess ? [processInfo] : [],
    cleanupPromise: null, primaryError: null, signalBeingHandled: null,
    resultWritePromise: Promise.resolve(), signalHandlers: new Map(),
    signalExitCodes: new Map([["SIGTERM", 143]]),
    runResultPath: "/mock/run-result.json", resultPath: "/mock/convenience-result.json",
    process: { exitCode: undefined, removeListener() {} },
    result: {
      ok: true, runtime: {}, restoreApi: { exactSemanticRestore: true },
      cleanup: {
        errors: [], databases: {}, residue: [], processResidue: [],
        forcedProcessKills: [], redisKeysDeleted: 0, redisKeys: []
      }
    },
    sleep: async (milliseconds) => {
      assert(milliseconds > 0 && milliseconds <= 1000, "only bounded virtual polling is allowed");
      clock += milliseconds;
    },
    regressionProcessTreeIsAlive: () => {
      assert(++processQueries < 1000, "mock process polling exceeded its bound");
      if (mode === "identity-error") {
        throw Object.assign(new Error("mock identity proof unavailable"), {
          code: "REGRESSION_PROCESS_IDENTITY_UNPROVEN"
        });
      }
      return processAlive;
    },
    signalRegressionProcessTree: (_processInfo, signal) => {
      assert.notEqual(mode, "identity-error", "unproven identity must not be signalled");
      assert(["SIGTERM", "SIGKILL"].includes(signal));
      signals.push(signal);
      if (mode === "stoppable") processAlive = false;
      return [];
    },
    writeFile: async (file, data) => {
      assert(["/mock/run-result.json", "/mock/convenience-result.json"].includes(file));
      writes.push({ file, result: JSON.parse(data) });
    },
    execFileSync: (executable, args) => {
      assert.equal(executable, "docker", "VM may only invoke the mocked Docker boundary");
      assert.equal(args[0], "exec");
      const tool = args[2];
      if (tool === "createdb") {
        const database = args.at(-1);
        assert(ownedDatabases.includes(database));
        if (existingDatabases.has(database)) throw new Error("mock createdb: database already exists");
        existingDatabases.add(database);
        return "";
      }
      if (tool === "dropdb") {
        const database = args.at(-1);
        assert(ownedDatabases.includes(database));
        dropped.push(database);
        existingDatabases.delete(database);
        return "";
      }
      if (tool === "redis-cli") {
        if (args.includes("--scan")) {
          const pattern = args[args.indexOf("--pattern") + 1];
          assert(pattern.endsWith("*"));
          return [...redis].filter((key) => key.startsWith(pattern.slice(0, -1))).join("\n");
        }
        assert.equal(args[3], "DEL", "unexpected mocked Redis mutation");
        const key = args[4];
        redisDeleted.push(key);
        redis.delete(key);
        return "1";
      }
      assert.equal(tool, "psql", "unexpected mocked child command");
      assert.equal(args[args.indexOf("-d") + 1], "postgres", "only residue observation is expected");
      const statement = args[args.indexOf("-c") + 1];
      assert.match(statement, /FROM pg_database/);
      const residue = ownedDatabases.filter((database) => existingDatabases.has(database)).sort();
      return /string_agg\(datname/.test(statement) ? residue.join(",") : JSON.stringify(residue);
    }
  };
  const api = runInNewContext(`${functions}\n({
    createDatabase, dropDatabase, cleanup,
    finish: async function () { ${finalization}\n }
  })`, context, { filename, timeout: 1000 });
  return {
    context, api, writes, dropped, redisDeleted, signals, existingDatabases, redis,
    upgradeDatabase, processQueries: () => processQueries
  };
}

function assertPersisted(harness, expectedOk, label) {
  assert.equal(harness.writes.length, 2, `${label}: main finalization must write both evidence paths`);
  assert.equal(harness.writes[0].file, "/mock/run-result.json");
  assert.equal(harness.writes[1].file, "/mock/convenience-result.json");
  assert.deepEqual(harness.writes[0].result, harness.writes[1].result);
  const saved = harness.writes[0].result;
  assert.equal(saved.ok, expectedOk, `${label}: persisted outcome`);
  if (!expectedOk) assert(saved.cleanup.errors.length > 0, `${label}: failure evidence must explain cleanup`);
  const recorded = saved.cleanup.createdDatabases ?? saved.runtime.createdDatabases;
  assert.deepEqual(recorded, [...harness.context.createdDatabases], `${label}: successful creation evidence`);
  return saved;
}

for (const [id, filename] of scripts) {
  const source = await readFile(path.join(root, "scripts", filename), "utf8");
  const functions = extractFunctions(source, filename);
  const finalization = extractFinalization(source, id, filename);
  sources.push({ script: filename, sha256: createHash("sha256").update(source).digest("hex") });
  for (const mode of ["create-rejected", "stoppable", "identity-error", "running", "cleanup-rejected"]) {
    const label = `${filename}: ${mode}`;
    const harness = makeHarness(id, filename, functions, finalization, mode);
    const { api, context, upgradeDatabase } = harness;
    if (mode === "create-rejected") {
      assert.throws(() => api.createDatabase(upgradeDatabase), /database already exists/, label);
      assert.equal(context.createdDatabases.size, 0, `${label}: failed creation cannot acquire ownership`);
      assert.throws(() => api.dropDatabase(upgradeDatabase), /successful|successfully/, label);
      context.primaryError = new Error("mock create failed");
    } else if (mode === "cleanup-rejected") {
      // Only this case replaces cleanup: exercise the extracted main finally
      // against an unexpected rejection, including its real persistence function.
      context.cleanup = async () => { throw new Error("mock unexpected cleanup rejection"); };
    } else {
      api.createDatabase(upgradeDatabase);
      assert(context.createdDatabases.has(upgradeDatabase), `${label}: successful creation owns its database`);
    }
    await api.finish();
    const success = mode === "stoppable";
    const saved = assertPersisted(harness, success, label);
    if (success) {
      assert.deepEqual(harness.dropped, [upgradeDatabase], `${label}: only the successfully created database is dropped`);
      assert.equal(harness.redis.size, 0, `${label}: stopped backend permits Redis cleanup`);
      assert.equal(harness.redisDeleted.length, 1);
      assert.equal(saved.cleanup.processesClosed, true);
      assert(harness.signals.includes("SIGTERM"), `${label}: actual stopBackend must request shutdown`);
      assert.equal(saved.cleanup.errors.length, 0);
    } else {
      assert.deepEqual(harness.dropped, [], `${label}: no database deletion is authorized`);
      if (mode === "create-rejected") {
        assert(harness.existingDatabases.has(upgradeDatabase), `${label}: pre-existing candidate must survive`);
      } else if (mode === "cleanup-rejected") {
        assert(saved.cleanup.errors.some((entry) => entry.includes("mock unexpected cleanup rejection")));
      } else {
        assert(harness.existingDatabases.has(upgradeDatabase), `${label}: retain the created database`);
        assert.equal(harness.redis.size, 1, `${label}: retain Redis while closure is unproven`);
        assert.deepEqual(harness.redisDeleted, []);
        assert.equal(saved.cleanup.processesClosed, false);
        assert(harness.processQueries() > 0, `${label}: actual cleanup must query process identity`);
        if (mode === "identity-error") assert.deepEqual(harness.signals, []);
      }
    }
    cases.push({ script: filename, scenario: mode, ok: true });
  }
}

console.log(JSON.stringify({
  ok: true, scripts: scripts.length, cases: cases.length,
  coverage: "extracted create/drop/stop/cleanup/persist functions and actual main finalization",
  limitations: [
    "Docker, PostgreSQL, Redis, process identity, signals, file writes and polling time are mocked.",
    "Does not prove OS process ownership, real migration behavior, signal delivery or filesystem durability.",
    "Does not execute the complete migration scripts or their signal-handler callbacks."
  ],
  sources, results: cases
}, null, 2));

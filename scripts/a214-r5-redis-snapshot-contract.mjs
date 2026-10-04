#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import {
  regressionRedisDeleteOwnedPrimaryLua, regressionRedisPrimaryOwnerBatchLua,
  regressionRedisRateSnapshotLua, regressionRedisValueDigestLua
} from "./helpers/regression-redis-lua.mjs";

// Only the data-only Lua constants are imported. A135 and the guard are read as
// source; their actual functions run with an explicit in-memory child model.
const source = await readFile(new URL("./a135-public-security-boundary-regression.mjs", import.meta.url), "utf8");
const guardSource = await readFile(new URL("./helpers/regression-child-process-guard.mjs", import.meta.url), "utf8");
const luaSource = await readFile(new URL("./helpers/regression-redis-lua.mjs", import.meta.url), "utf8");
const output = new URL("../verification/a214-r5/snapshot-contract.json", import.meta.url);
const digest = value => createHash("sha256").update(value).digest("hex");
const plain = value => JSON.parse(JSON.stringify(value));
const cases = [], unhandled = [];
const onUnhandled = error => unhandled.push(error);
process.on("unhandledRejection", onUnhandled);
const report = {
  ok: false, count: 0, cases, sourceSha256: digest(source), guardSha256: digest(guardSource), luaSourceSha256: digest(luaSource),
  rateSnapshotLuaSha256: digest(regressionRedisRateSnapshotLua),
  limits: [
    "Actual A135 JavaScript and guard classifiers execute with in-memory children; no guard installation, Docker, Redis, database or HTTP access occurs.",
    "Lua is checked as fixed source; the model returns its documented JSON shape and does not execute Lua or claim real Redis negative cases.",
    "The cost model counts serialized Docker reads using a supplied per-call cost; it is not a measured runtime or proof of every historical failure cause.",
    "SCAN and multiple batches are not a single atomic snapshot. Live Lua execution, full business assertions and resource/parent closure require the authorized A135 suite."
  ]
};
function extract(text, name) {
  const matches = [...text.matchAll(new RegExp(`^(?:export )?(?:async )?function ${name}\\([\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1, `actual function must be unique: ${name}`);
  const declaration = matches[0][0].replace(/^export /, "");
  new vm.Script(declaration, { filename: `a214-r5-${name}.vm` });
  return declaration;
}
async function check(name, action) { await action(); cases.push(name); }
function deferred() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }

try {
  const luaBindings = { regressionRedisDeleteOwnedPrimaryLua, regressionRedisPrimaryOwnerBatchLua, regressionRedisRateSnapshotLua, regressionRedisValueDigestLua };
  const allowedCommands = guardSource.match(/^const allowedRedisCommands = new Set\([\s\S]*?^\]\);/m)?.[0];
  assert(allowedCommands, "guard command allowlist must remain explicit");
  const guardFunctions = ["normalizedRedisArguments", "normalizedDockerInvocation"].map(name => extract(guardSource, name)).join("\n");
  const guardContext = vm.createContext({
    ...luaBindings,
    trustedArraySlice: Function.call.bind(Array.prototype.slice),
    trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
    trustedRegExpExec: Function.call.bind(RegExp.prototype.exec),
    trustedStringSlice: Function.call.bind(String.prototype.slice),
    trustedSetHas: Function.call.bind(Set.prototype.has), trustedNumber: Number, trustedString: String,
    regressionDockerPostgresContainer: "jdy-erp-postgres", regressionDockerRedisContainer: "jdy-erp-redis",
    regressionDockerToolPaths: { "redis-cli": "/usr/local/bin/redis-cli" },
    normalizedPsqlArguments: () => null, normalizedPgDumpArguments: () => null,
    normalizedCreateDatabaseArguments: () => null, normalizedDropDatabaseArguments: () => null
  });
  const classifiers = new vm.Script(`${allowedCommands}\n${guardFunctions}\n({redis: normalizedRedisArguments, docker: normalizedDockerInvocation})`)
    .runInContext(guardContext, { timeout: 1000 });
  const names = ["assert", "errorText", "safeTransportDiagnostic", "transportFailure", "sorted", "sha256", "redisRateKeys",
    "registerRedisPrefixContracts", "validateRedisKeys", "redisReadCommand", "redisInteger", "redisSnapshot"];
  const selected = names.map(name => extract(source, name)).join("\n");
  const compiled = new vm.Script(`${selected}\n({${names.join(",")}})`, { filename: "a214-r5-actual-readers.vm" });
  report.extractedFunctions = names;
  report.extractedFunctionsSha256 = digest(selected);
  report.guardClassifiersSha256 = digest(guardFunctions);

  const token = "012345abcdef", prefix = `jdy:a135:{${token}-source}`;
  const usernames = Array.from({ length: 102 }, (_value, index) => `offline-rate-user-${index}`);
  const globalKey = `${prefix}:global`, sourceKey = `${prefix}:source:${digest("127.0.0.1")}`;
  const accountKeys = usernames.map(username => `${prefix}:account:${digest(username)}`);
  const allKeys = [globalKey, sourceKey, ...accountKeys];
  const batchArgv = keys => ["EVAL", regressionRedisRateSnapshotLua, String(keys.length), ...keys];

  function model(count = 12, options = {}) {
    const state = { calls: [], batches: [], scans: 0, active: 0, maximumActive: 0, children: [], killCalls: 0, clock: 0, timers: new Map(), timerId: 0,
      keys: allKeys.slice(0, count), delivered: deferred(), ticks: 0 };
    state.records = new Map(state.keys.map((key, index) => [key, {
      counter: String(key === globalKey || key === sourceKey ? 10 : index % 7 + 1),
      ttlMs: key === globalKey ? 60_000 : key === sourceKey ? 600_000 : 900_000 - index
    }]));
    const modeFor = callNumber => options.failCall == null || options.failCall === callNumber ? options.mode ?? "success" : "success";
    const spawn = (command, args, spawnOptions) => {
      assert.equal(command, "docker");
      const normalized = classifiers.docker(Array.from(args));
      assert(normalized, "every modeled transport must pass the actual guard classifier");
      assert.equal(normalized.container, "jdy-erp-redis");
      assert.equal(normalized.tool, "redis-cli");
      assert.equal(spawnOptions.timeout, 10_000); assert.equal(spawnOptions.killSignal, "SIGKILL");
      assert.deepEqual(Array.from(spawnOptions.stdio), ["ignore", "pipe", "pipe"]);
      const argv = Array.from(args).slice(6), commandName = argv[0];
      state.calls.push(argv);
      const mode = modeFor(state.calls.length);
      if (mode === "throw") throw Object.assign(new Error("PRIVATE_SPAWN_SENTINEL"), { code: "ECONNRESET" });
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      let closed = false;
      state.active += 1; state.maximumActive = Math.max(state.maximumActive, state.active); state.children.push(child);
      const close = (code = 0, signal = null) => {
        if (closed) return;
        closed = true; state.active -= 1; child.emit("close", code, signal);
      };
      state.close = close;
      child.kill = signal => {
        assert.equal(signal, "SIGKILL"); state.killCalls += 1;
        if (mode === "kill-throws") throw Object.assign(new Error("PRIVATE_KILL_SENTINEL"), { code: "EPIPE" });
        if (!options.deferClose) setImmediate(() => close(null, signal));
        return true;
      };
      setImmediate(() => {
        state.ticks += 1;
        state.clock += options.costMs ?? 2;
        if (mode === "timeout") {
          state.clock += 10_000;
          const timer = [...state.timers.values()][0]; assert(timer, "deadline must be registered"); timer();
        } else if (mode === "error") child.emit("error", Object.assign(new Error("PRIVATE_CHILD_SENTINEL"), { code: "ECONNRESET" }));
        else if (mode === "stdout-error" || mode === "stderr-error" || mode === "kill-throws") {
          (mode === "stderr-error" ? child.stderr : child.stdout).emit("error", Object.assign(new Error("PRIVATE_STREAM_SENTINEL"), { code: "EPIPE" }));
        } else if (mode === "overflow" || mode === "stderr-overflow") {
          (mode === "overflow" ? child.stdout : child.stderr).emit("data", Buffer.alloc(32_769, 65));
        } else if (mode === "combined-overflow") {
          child.stdout.emit("data", Buffer.alloc(20_000, 65)); child.stderr.emit("data", Buffer.alloc(12_769, 66));
        } else if (mode === "nonzero") child.stderr.emit("data", Buffer.from("PRIVATE_SERVER_ERROR_SENTINEL"));
        else if (mode !== "signal") {
          let response;
          if (commandName === "--scan") {
            state.scans += 1;
            response = options.scan ?? [...state.keys].reverse().join("\n");
          } else if (commandName === "EVAL") {
            assert.equal(argv[1], regressionRedisRateSnapshotLua);
            const keys = argv.slice(3); assert.equal(Number(argv[2]), keys.length);
            state.batches.push(keys);
            const rows = keys.map(key => {
              const row = state.records.get(key);
              if (!row || (options.expireGlobal && key === globalKey && state.clock >= 60_000)) return { counter: null, ttlMs: -2 };
              return { ...row, ttlMs: options.expireGlobal ? row.ttlMs - state.clock : row.ttlMs };
            });
            response = options.respond ? options.respond(rows, keys, state) : JSON.stringify(rows);
          } else {
            assert(["GET", "PTTL"].includes(commandName));
            const row = state.records.get(argv[1]);
            response = commandName === "GET" ? row?.counter ?? "" : String(row?.ttlMs ?? -2);
          }
          child.stdout.emit("data", Buffer.from(`${response}\n`));
        }
        state.delivered.resolve();
        if (!options.deferClose && !["timeout", "stdout-error", "stderr-error", "kill-throws", "overflow", "stderr-overflow", "combined-overflow"].includes(mode)) {
          close(mode === "nonzero" ? 7 : mode === "error" ? 1 : 0, mode === "signal" ? "SIGTERM" : null);
        }
      });
      return child;
    };
    const context = vm.createContext({
      ...luaBindings, Buffer, createHash, spawn, performance: { now: () => state.clock },
      redisPrefixContracts: new Map(), transportDiagnostics: [], transportFailureDiagnostics: new WeakMap(), passwordResetCheckpoint: "source-before-snapshot",
      setTimeout: (callback, milliseconds) => { assert.equal(milliseconds, 10_000); const id = ++state.timerId; state.timers.set(id, callback); return id; },
      clearTimeout: id => state.timers.delete(id)
    });
    const methods = compiled.runInContext(context, { timeout: 1000 });
    methods.registerRedisPrefixContracts(token, [["source", usernames], ["main", usernames], ["bad", []],
      ["guard-default", []], ["guard-production", []], ["guard-local-production", []]]);
    return { state, context, methods };
  }
  function assertClosed(h) { assert.equal(h.state.active, 0); assert.equal(h.state.timers.size, 0); }
  function errorNodes(node) { return node ? [node, ...errorNodes(node.cause), ...(node.errors ?? []).flatMap(errorNodes)] : []; }
  async function rejectedSnapshot(h, code) {
    let failure;
    try { await h.methods.redisSnapshot(prefix, 104); } catch (error) { failure = error; }
    assert(failure, "malformed snapshot must fail without a partial result");
    const text = h.methods.errorText(failure), diagnostic = JSON.parse(text);
    assert(!text.includes(prefix)); assert(!text.includes("PRIVATE_"));
    assert.equal(diagnostic.stage, "redis-read");
    if (code) assert(errorNodes(diagnostic.error).some(node => node.code === code));
    assertClosed(h);
    return diagnostic;
  }

  await check("fixed Lua is bounded GET/PTTL only and preserves the prior three scripts", () => {
    assert.deepEqual([...regressionRedisRateSnapshotLua.matchAll(/redis\.call\('([^']+)'/g)].map(match => match[1]), ["GET", "PTTL"]);
    assert.doesNotMatch(regressionRedisRateSnapshotLua, /redis\.(?:pcall|replicate_commands|set_repl)|\b(?:loadstring|dofile|require)\b/);
    assert.match(regressionRedisRateSnapshotLua, /#KEYS < 1 or #KEYS > 64 or #ARGV ~= 0/);
    assert.match(regressionRedisRateSnapshotLua, /counter or cjson\.null/);
    assert.match(regressionRedisRateSnapshotLua, /string\.len\(counter\) > 32/);
    assert.match(regressionRedisRateSnapshotLua, /return redis\.error_reply\('invalid regression Redis counter size'\)/);
    assert.doesNotMatch(regressionRedisRateSnapshotLua, /string\.sub/);
    const original = luaSource.slice(0, luaSource.indexOf("\nexport const regressionRedisRateSnapshotLua ="));
    assert.equal(digest(original), "435dae12be38ae2c53ebeddaa87ed08cc787d73b607c7f01048971898076864b");
    assert.match(guardSource, /^const maximumDockerIntents = 1_024;$/m);
  });
  await check("guard accepts only the fixed bounded rate script on Redis DB zero", () => {
    for (const count of [1, 12, 64]) {
      const args = batchArgv(allKeys.slice(0, count));
      for (const flags of [[], ["--raw"], ["-n", "0"], ["-n", "0", "--raw"]]) {
        assert.deepEqual(Array.from(classifiers.redis([...flags, ...args])), ["-n", "0", "--raw", ...args]);
      }
      assert(classifiers.docker(["exec", "jdy-erp-redis", "redis-cli", ...args]));
    }
    for (const suffix of ["source", "main", "bad", "guard-default", "guard-production", "guard-local-production"]) {
      assert(classifiers.redis(batchArgv([`jdy:a135:{${token}-${suffix}}:global`])));
    }
    assert.equal(classifiers.redis(["-n", "1", ...batchArgv([globalKey])]), null);
    for (const container of ["other-redis", "jdy-erp-postgres"]) assert.equal(classifiers.docker(["exec", container, "redis-cli", ...batchArgv([globalKey])]), null);
  });
  await check("guard rejects malformed counts, mixed prefixes, duplicate keys and arbitrary Lua", () => {
    for (const count of ["0", "65", "01", "+1", "1.0", "1e0", "1\n", "1\0", "1 ", "-1", ""]) {
      const args = batchArgv([globalKey]); args[2] = count; assert.equal(classifiers.redis(args), null);
    }
    for (const keys of [[], allKeys.slice(0, 65), [globalKey, globalKey], [globalKey, globalKey.replace(token, "abcdef012345")],
      [globalKey, globalKey.replace("-source}", "-main}")]]) assert.equal(classifiers.redis(batchArgv(keys)), null);
    const invalidKeys = ["", "*", "jdy:a135:*", `${prefix}:unknown`, `${prefix}:account:${"f".repeat(63)}`, `${prefix}:account:${"F".repeat(64)}`,
      `${prefix}:source:${"g".repeat(64)}`, globalKey.replace("-source}", "-unknown}"), globalKey.replace(token, token.toUpperCase()),
      ...["\n", "\r", "\0", " ", "\t", "\u2028", "*"].map(suffix => globalKey + suffix), globalKey.replace(":global", ":global:extra")];
    for (const key of invalidKeys) assert.equal(classifiers.redis(batchArgv([key])), null);
    assert.equal(classifiers.redis(batchArgv([globalKey]).slice(0, -1)), null);
    assert.equal(classifiers.redis([...batchArgv([globalKey]), "extra-ARGV"]), null);
    for (const script of [`${regressionRedisRateSnapshotLua}\n`, "return 1", "redis.call('DEL', KEYS[1])"]) {
      const args = batchArgv([globalKey]); args[1] = script; assert.equal(classifiers.redis(args), null);
    }
  });
  await check("new guard branch uses captured intrinsics despite mutable realm methods", () => {
    new vm.Script("RegExp.prototype.exec = () => ['forged']; RegExp.prototype.test = () => true; globalThis.Number = () => 1;")
      .runInContext(guardContext);
    try {
      assert(classifiers.redis(batchArgv([globalKey])));
      assert.equal(classifiers.redis(batchArgv([`${globalKey}\n`])), null);
      const args = batchArgv([globalKey]); args[2] = "01"; assert.equal(classifiers.redis(args), null);
    } finally {
      // Subsequent old-branch checks use a fresh realm's original prototypes.
      const pristine = vm.runInNewContext("({ exec: RegExp.prototype.exec, test: RegExp.prototype.test, Number })");
      guardContext.pristine = pristine;
      new vm.Script("RegExp.prototype.exec = pristine.exec; RegExp.prototype.test = pristine.test; globalThis.Number = pristine.Number; delete globalThis.pristine;")
        .runInContext(guardContext);
    }
  });
  await check("old three Lua contracts and single GET/PTTL remain accepted without broader EVAL", () => {
    const key = "jdy:r5:sessions:owned", hashes = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
    for (const args of [["EVAL", regressionRedisPrimaryOwnerBatchLua, "1", key, ...hashes], ["EVAL", regressionRedisDeleteOwnedPrimaryLua, "1", key, ...hashes],
      ["EVAL", regressionRedisValueDigestLua, "1", key], ["GET", globalKey], ["PTTL", globalKey]]) assert(classifiers.redis(args));
    assert.equal(classifiers.redis(["EVAL", "return 1", "1", key]), null);
    assert.equal(classifiers.redis(["EVAL", regressionRedisRateSnapshotLua, "1", key]), null);
  });

  for (const count of [0, 1, 12, 53, 64, 65, 102, 104]) {
    await check(`actual snapshot preserves all ${count} keys using one scan and bounded sequential batches`, async () => {
      const h = model(count);
      const snapshot = plain(await h.methods.redisSnapshot(prefix, count));
      assert.equal(h.state.scans, 1); assert.equal(h.state.batches.length, Math.ceil(count / 64));
      assert.equal(h.state.calls.length, 1 + Math.ceil(count / 64)); assert.equal(h.state.maximumActive, 1);
      assert(h.state.ticks > 0); assertClosed(h);
      assert.deepEqual(snapshot.keys, [...h.state.keys].sort((a, b) => a.localeCompare(b)));
      assert.equal(Object.keys(snapshot.values).length, count); assert.equal(Object.keys(snapshot.ttlMs).length, count);
      for (const key of h.state.keys) { assert.equal(snapshot.values[key], Number(h.state.records.get(key).counter)); assert.equal(snapshot.ttlMs[key], h.state.records.get(key).ttlMs); }
      assert.deepEqual([...h.state.batches.flat()].sort(), [...h.state.keys].sort());
      assert(h.state.batches.every(keys => keys.length >= 1 && keys.length <= 64));
      if (count >= 1) assert.equal(h.state.batches[0][0], globalKey);
      if (count >= 2) assert.equal(h.state.batches[0][1], sourceKey);
      assert.equal(snapshot.elapsedMs, h.state.calls.length * 2);
    });
  }
  await check("bounded cost model removes the per-key transport delay without extending TTL", async () => {
    const h = model(12, { costMs: 2500, expireGlobal: true });
    const snapshot = await h.methods.redisSnapshot(prefix, 12);
    assert.equal(snapshot.elapsedMs, 5000); assert.equal(snapshot.ttlMs[globalKey], 55_000);
    assert((1 + 2 * 12) * 2500 > 60_000); assert(snapshot.elapsedMs < 60_000);
    assertClosed(h);
  });
  await check("decoder retains inclusive counter and TTL limits", async () => {
    for (const [counter, ttlMs] of [["1", 1], ["1000", 900_000]]) {
      const h = model(1); h.state.records.set(globalKey, { counter, ttlMs });
      const snapshot = await h.methods.redisSnapshot(prefix, 1);
      assert.equal(snapshot.values[globalKey], Number(counter)); assert.equal(snapshot.ttlMs[globalKey], ttlMs); assertClosed(h);
    }
  });
  await check("caller rejects unregistered, sparse, repeated, mixed and oversized batches before spawn", async () => {
    const invalid = [null, {}, [], Array(1), [undefined], [null], [1], [globalKey, globalKey], allKeys.slice(0, 65),
      [`${prefix}:account:${digest("unregistered-user")}`], [globalKey.replace("-source}", "-main}")], [globalKey, globalKey.replace(token, "abcdef012345")]];
    for (const keys of invalid) {
      const h = model(); await assert.rejects(h.methods.redisReadCommand(prefix, "EVAL", keys)); assert.equal(h.state.calls.length, 0);
    }
    for (const [p, command, key] of [["unregistered", "EVAL", [globalKey]], [prefix, "SET", globalKey], [prefix, "--scan", globalKey], [prefix, "GET", "unknown-key"]]) {
      const h = model(); await assert.rejects(h.methods.redisReadCommand(p, command, key)); assert.equal(h.state.calls.length, 0);
    }
  });
  await check("caller snapshots each batch position before transport", async () => {
    const h = model(); let reads = 0;
    const keys = [globalKey]; Object.defineProperty(keys, "0", { get() { reads += 1; return reads === 1 ? globalKey : "PRIVATE_SWAPPED_KEY_SENTINEL"; } });
    await h.methods.redisReadCommand(prefix, "EVAL", keys);
    assert.equal(reads, 1); assert.deepEqual(h.state.batches, [[globalKey]]); assertClosed(h);
  });
  await check("scan uniqueness, registered membership and maximum remain mandatory", async () => {
    for (const raw of [`${globalKey}\n${globalKey}`, `${globalKey}\nPRIVATE_SCAN_KEY_SENTINEL`, allKeys.join("\n")]) {
      const h = model(12, { scan: raw });
      await assert.rejects(h.methods.redisSnapshot(prefix, 12)); assert.equal(h.state.calls.length, 1); assert.equal(h.state.batches.length, 0); assertClosed(h);
    }
  });

  const invalidResponses = [
    ["invalid JSON", () => "PRIVATE_INVALID_JSON_SENTINEL"], ["server wrong type", () => "WRONGTYPE PRIVATE_SERVER_SENTINEL"],
    ["null root", () => "null"], ["object root", () => "{}"], ["short rows", rows => JSON.stringify(rows.slice(1))],
    ["extra rows", rows => JSON.stringify([...rows, rows[0]])], ["null row", rows => JSON.stringify([null, ...rows.slice(1)])],
    ["array row", rows => JSON.stringify([["1", 1], ...rows.slice(1)])],
    ["extra field", rows => JSON.stringify([{ ...rows[0], extra: "PRIVATE_EXTRA_SENTINEL" }, ...rows.slice(1)])],
    ["missing counter", rows => JSON.stringify([{ ttlMs: rows[0].ttlMs }, ...rows.slice(1)])],
    ["missing TTL", rows => JSON.stringify([{ counter: rows[0].counter }, ...rows.slice(1)])],
    ["numeric counter", rows => JSON.stringify([{ ...rows[0], counter: 1 }, ...rows.slice(1)])],
    ["object counter", rows => JSON.stringify([{ ...rows[0], counter: {} }, ...rows.slice(1)])],
    ["string TTL", rows => JSON.stringify([{ ...rows[0], ttlMs: "1" }, ...rows.slice(1)])],
    ["null TTL", rows => JSON.stringify([{ ...rows[0], ttlMs: null }, ...rows.slice(1)])],
    ["fraction TTL", rows => JSON.stringify([{ ...rows[0], ttlMs: 1.5 }, ...rows.slice(1)])],
    ["unsafe TTL", rows => JSON.stringify([{ ...rows[0], ttlMs: Number.MAX_SAFE_INTEGER + 1 }, ...rows.slice(1)])]
  ];
  for (const [label, respond] of invalidResponses) await check(`decoder rejects ${label} without a partial snapshot`, async () => { await rejectedSnapshot(model(12, { respond })); });
  for (const counter of [null, "", "0", "-1", "01", "1.5", "1 ", "1001", "9".repeat(33)]) {
    await check(`counter lexical rejection ${counter === null ? "missing" : JSON.stringify(counter)}`, async () => {
      const h = model(12, { respond: rows => JSON.stringify([{ ...rows[0], counter }, ...rows.slice(1)]) });
      const diagnostic = await rejectedSnapshot(h, "A135_REDIS_VALUE_INVALID");
      assert(errorNodes(diagnostic.error).some(node => node.redisKeyKind === "global" && node.redisField === "counter"));
    });
  }
  for (const ttlMs of [-2, -1, 0, 900_001]) {
    await check(`TTL rejection ${ttlMs} preserves the original bounds`, async () => {
      const h = model(12, { respond: rows => JSON.stringify([{ ...rows[0], ttlMs }, ...rows.slice(1)]) });
      const diagnostic = await rejectedSnapshot(h, "A135_REDIS_VALUE_INVALID");
      assert(errorNodes(diagnostic.error).some(node => node.redisKeyKind === "global" && node.redisField === "TTL"));
    });
  }
  await check("a key that disappears after SCAN is rejected rather than filtered", async () => {
    const h = model(12, { respond: rows => JSON.stringify([{ counter: null, ttlMs: -2 }, ...rows.slice(1)]) });
    await rejectedSnapshot(h, "A135_REDIS_VALUE_INVALID"); assert.equal(h.state.scans, 1); assert.equal(h.state.batches.length, 1);
  });
  await check("value failures retain source and account classification without revealing keys", async () => {
    for (const [index, kind] of [[1, "source"], [2, "account"]]) {
      const h = model(12, { respond: rows => JSON.stringify(rows.map((row, position) => position === index ? { ...row, counter: null } : row)) });
      const diagnostic = await rejectedSnapshot(h, "A135_REDIS_VALUE_INVALID");
      assert(errorNodes(diagnostic.error).some(node => node.redisKeyKind === kind && node.redisField === "counter"));
    }
  });
  await check("second-batch failure never returns an earlier partial mapping", async () => {
    const h = model(65, { respond: (rows, _keys, state) => state.batches.length === 2 ? "PRIVATE_SECOND_BATCH_SENTINEL" : JSON.stringify(rows) });
    await rejectedSnapshot(h); assert.equal(h.state.batches.length, 2); assert.equal(h.state.maximumActive, 1);
  });

  await check("spawn throw fails without an active child or deadline", async () => {
    const h = model(12, { mode: "throw" });
    await assert.rejects(h.methods.redisReadCommand(prefix, "EVAL", [globalKey]), error => {
      const text = h.methods.errorText(error); assert(!text.includes("PRIVATE_")); return error.code === "A135_TRANSPORT_FAILED";
    });
    assertClosed(h);
  });
  for (const mode of ["error", "stdout-error", "stderr-error", "nonzero", "signal", "timeout", "overflow", "stderr-overflow", "combined-overflow", "kill-throws"]) {
    await check(`${mode} keeps the original async closure and settles only after close`, async () => {
      const h = model(12, { mode, deferClose: true });
      let settled = false;
      const pending = h.methods.redisReadCommand(prefix, "EVAL", [globalKey]);
      pending.then(() => { settled = true; }, () => { settled = true; });
      await h.state.delivered.promise; await Promise.resolve();
      assert.equal(settled, false); assert.equal(h.state.active, 1);
      assert(h.state.killCalls <= 1);
      if (["timeout", "overflow", "stderr-overflow", "combined-overflow", "stdout-error", "stderr-error", "kill-throws"].includes(mode)) assert.equal(h.state.killCalls, 1);
      h.state.close(mode === "nonzero" ? 7 : 1, mode === "signal" ? "SIGTERM" : null);
      await assert.rejects(pending, error => {
        const text = h.methods.errorText(error), diagnostic = JSON.parse(text);
        assert(!text.includes("PRIVATE_")); assert(!text.includes(prefix));
        const nodes = errorNodes(diagnostic.error);
        const expected = mode === "error" ? "ECONNRESET" : ["stdout-error", "stderr-error"].includes(mode) ? "EPIPE"
          : mode === "kill-throws" ? "A135_REDIS_STOP_FAILED" : mode === "timeout" ? "A135_REDIS_TIMEOUT"
            : mode.includes("overflow") ? "A135_REDIS_OUTPUT_LIMIT" : "A135_REDIS_EXIT";
        assert(nodes.some(node => node.code === expected));
        if (mode === "kill-throws") assert(nodes.some(node => node.code === "EPIPE"));
        return error.code === "A135_TRANSPORT_FAILED";
      });
      assertClosed(h);
    });
  }
  await check("successful output also waits for close and leaves no deadline", async () => {
    const h = model(1, { deferClose: true }); let settled = false;
    const pending = h.methods.redisReadCommand(prefix, "EVAL", [globalKey]); pending.then(() => { settled = true; });
    await h.state.delivered.promise; await Promise.resolve(); assert.equal(settled, false);
    h.state.close(0); assert.equal(JSON.parse(await pending)[0].counter, "10"); assertClosed(h);
  });
  await check("original individual GET and PTTL remain available for capped proof", async () => {
    const h = model(); assert.equal(await h.methods.redisReadCommand(prefix, "GET", globalKey), "10");
    assert.equal(await h.methods.redisReadCommand(prefix, "PTTL", globalKey), "60000"); assertClosed(h);
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
  report.unhandledRejections = 0;
  report.ok = true;
} catch (error) {
  report.failure = { code: "A214_R5_CONTRACT_FAILED", completedCases: cases.length };
  throw error;
} finally {
  process.removeListener("unhandledRejection", onUnhandled);
  report.count = cases.length;
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
}

#!/usr/bin/env node

// Offline only: run production JavaScript with a simulated Redis transport.
// The real Lua/Redis cases remain in regression-redis-primary-ownership-contract.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  regressionRedisDeleteOwnedPrimaryLua,
  regressionRedisPrimaryOwnerBatchLua,
  regressionRedisRateSnapshotLua,
  regressionRedisValueDigestLua
} from "./helpers/regression-redis-lua.mjs";

const authSource = readFileSync(new URL("./helpers/regression-auth.mjs", import.meta.url), "utf8");
const guardSource = readFileSync(new URL("./helpers/regression-child-process-guard.mjs", import.meta.url), "utf8");
const cases = [];
function test(name, check) {
  check();
  cases.push(name);
}
function extract(source, name) {
  const matches = [...source.matchAll(new RegExp(`^(?:export )?function ${name}\\([\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1, `one production ${name} function must be present`);
  return matches[0][0].replace(/^export /, "");
}
const luaBindings = {
  regressionRedisDeleteOwnedPrimaryLua,
  regressionRedisPrimaryOwnerBatchLua,
  regressionRedisRateSnapshotLua,
  regressionRedisValueDigestLua
};
const allowedCommands = guardSource.match(/^const allowedRedisCommands = new Set\([\s\S]*?^\]\);/m)?.[0];
assert(allowedCommands, "the production Redis command allowlist must remain explicit");
const classifiers = runInNewContext(`${allowedCommands}\n${[
  "normalizedRedisArguments", "normalizedDockerInvocation"
].map(name => extract(guardSource, name)).join("\n")}\n({
  redis: normalizedRedisArguments, docker: normalizedDockerInvocation
})`, {
  ...luaBindings,
  trustedArraySlice: Function.call.bind(Array.prototype.slice),
  trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
  trustedRegExpExec: Function.call.bind(RegExp.prototype.exec),
  trustedStringSlice: Function.call.bind(String.prototype.slice),
  trustedSetHas: Function.call.bind(Set.prototype.has),
  trustedNumber: Number,
  trustedString: String,
  regressionDockerPostgresContainer: "jdy-erp-postgres",
  regressionDockerRedisContainer: "jdy-erp-redis",
  regressionDockerToolPaths: { "redis-cli": "/usr/local/bin/redis-cli" },
  normalizedPsqlArguments: () => null,
  normalizedPgDumpArguments: () => null,
  normalizedCreateDatabaseArguments: () => null,
  normalizedDropDatabaseArguments: () => null
}, { timeout: 1_000 });
const key = index => `jdy:a214-r2-contract:sessions:session-${String(index).padStart(4, "0")}`;
const username = "A214-owner-归属";
const rawUsername = Buffer.from(username, "utf8");
const serializedOwners = [
  rawUsername,
  Buffer.from(JSON.stringify(username), "utf8"),
  Buffer.concat([Buffer.from([0xac, 0xed, 0x00, 0x05, 0x74, 0, rawUsername.length]), rawUsername])
];
const digest = value => createHash("sha1").update(value).digest("hex");
const ownerDigests = serializedOwners.map(digest);
const argv = keys => ["EVAL", regressionRedisPrimaryOwnerBatchLua, String(keys.length), ...keys, ...ownerDigests];
const invalidKeys = [
  "", "sessions:abc", "jdy:sessions:", "jdy:sessions:expires:abc", "jdy:sessions:ab c",
  "jdy:sessions:abc\n", "jdy:sessions:abc\r", "jdy:sessions:abc\0", "jdy:sessions:abc\u2028",
  `${"x".repeat(1025)}:sessions:abc`, `jdy:sessions:${"x".repeat(1025)}`
];

test("guard accepts only the exact bounded owner script on Redis DB 0", () => {
  for (const count of [1, 64]) {
    const args = argv(Array.from({ length: count }, (_, index) => key(index)));
    for (const prefix of [[], ["--raw"], ["-n", "0"], ["-n", "0", "--raw"]]) {
      assert.deepEqual(Array.from(classifiers.redis([...prefix, ...args])), ["-n", "0", "--raw", ...args]);
    }
    const invocation = classifiers.docker(["exec", "jdy-erp-redis", "redis-cli", ...args]);
    assert.equal(invocation.container, "jdy-erp-redis");
    assert.equal(invocation.tool, "redis-cli");
    assert.deepEqual(Array.from(invocation.toolArguments), ["-n", "0", "--raw", ...args]);
  }
  assert.equal(classifiers.redis(["-n", "1", ...argv([key(0)])]), null);
  assert.equal(classifiers.docker(["exec", "other-redis", "redis-cli", ...argv([key(0)])]), null);
  assert.equal(classifiers.docker(["exec", "jdy-erp-postgres", "redis-cli", ...argv([key(0)])]), null);
});

test("guard rejects malformed counts, primary keys, digests and arbitrary Lua", () => {
  for (const count of ["0", "65", "-1", "01", "1.0", "1e0", "+1", "1\n", "1 "]) {
    const args = argv([key(0)]);
    args[2] = count;
    assert.equal(classifiers.redis(args), null, `count ${JSON.stringify(count)}`);
  }
  assert.equal(classifiers.redis(argv([])), null);
  assert.equal(classifiers.redis(argv(Array.from({ length: 65 }, (_, index) => key(index)))), null);
  for (const invalid of invalidKeys) assert.equal(classifiers.redis(argv([invalid])), null);
  for (const invalid of ["", "f".repeat(39), "f".repeat(41), "F".repeat(40), "z".repeat(40), `${ownerDigests[0]}\n`]) {
    const args = argv([key(0)]);
    args[4] = invalid;
    assert.equal(classifiers.redis(args), null);
  }
  assert.equal(classifiers.redis(argv([key(0)]).slice(0, -1)), null);
  assert.equal(classifiers.redis([...argv([key(0)]), ownerDigests[0]]), null);
  for (const script of [`${regressionRedisPrimaryOwnerBatchLua}\n`, "return 1", "while true do end"]) {
    const args = argv([key(0)]);
    args[1] = script;
    assert.equal(classifiers.redis(args), null);
  }
});

test("prior single-key Lua contracts and the 1024 intent cap remain", () => {
  for (const args of [
    ["EVAL", regressionRedisDeleteOwnedPrimaryLua, "1", key(0), ...ownerDigests],
    ["EVAL", regressionRedisValueDigestLua, "1", key(0)]
  ]) {
    assert(classifiers.redis(args));
    const multiple = [...args];
    multiple[2] = "2";
    multiple.splice(4, 0, key(1));
    assert.equal(classifiers.redis(multiple), null);
  }
  assert.match(guardSource, /^const maximumDockerIntents = 1_024;$/m);
  assert.deepEqual([...regressionRedisPrimaryOwnerBatchLua.matchAll(/redis\.call\('([^']+)'/g)].map(match => match[1]), ["HGET"]);
  assert.doesNotMatch(regressionRedisPrimaryOwnerBatchLua, /redis\.(?:pcall|replicate_commands|set_repl)/);
  assert.match(regressionRedisPrimaryOwnerBatchLua, /#KEYS < 1 or #KEYS > 64 or #ARGV ~= 3/);
});

const productionFunctions = [
  "serializedUsernameCandidates", "redisCommandBuffer", "readRedisPrimaryOwnerMask",
  "redisPrimarySessionKeys", "redisOwnedByUsername", "deleteProvenRedisPrimary"
].map(name => extract(authSource, name)).join("\n");
function model() {
  const state = { keys: [], owners: new Map(), scans: 0, batches: [], commands: [], response: null, failure: null };
  const api = runInNewContext(`${productionFunctions}\n({
    read: readRedisPrimaryOwnerMask, capture: redisOwnedByUsername, remove: deleteProvenRedisPrimary
  })`, {
    ...luaBindings, Buffer, createHash,
    assert: (condition, message) => assert(condition, message),
    resolveRegressionRedisTarget: () => ({ container: "jdy-erp-redis", database: 0 }),
    commandCleanupFailure: (_message, error) => error,
    redisScan: pattern => {
      assert.equal(pattern, "*:sessions:*");
      state.scans += 1;
      return [...state.keys];
    },
    redisExpirationMembers: () => [],
    redisCommand: (...args) => {
      state.commands.push(args);
      if (args[0] === "EXISTS") return "0";
      assert.deepEqual(args.slice(0, 3), ["EVAL", regressionRedisDeleteOwnedPrimaryLua, "1"]);
      const current = state.owners.get(args[3]);
      if (current === undefined) return "0";
      if (!args.slice(4).includes(digest(current))) return "-1";
      state.owners.delete(args[3]);
      return "1";
    },
    execFileSync: (executable, args, options) => {
      assert.equal(executable, "docker");
      assert.deepEqual(Array.from(args.slice(0, 7)), ["exec", "jdy-erp-redis", "redis-cli", "-n", "0", "--raw", "EVAL"]);
      assert.equal(options.stdio[0], "ignore");
      assert.equal(args[7], regressionRedisPrimaryOwnerBatchLua);
      const count = Number(args[8]);
      assert(count >= 1 && count <= 64);
      assert.equal(args.length, count + 12);
      assert.deepEqual(Array.from(args.slice(-3)), ownerDigests);
      const keys = Array.from(args.slice(9, 9 + count));
      state.batches.push(keys);
      if (state.failure) throw state.failure;
      const mask = state.response ?? keys.map(k => {
        const owner = state.owners.get(k);
        return owner !== undefined && ownerDigests.includes(digest(owner)) ? "1" : "0";
      }).join("");
      return Buffer.concat([Buffer.from(mask), Buffer.from("\n")]);
    }
  }, { timeout: 1_000 });
  return { api, state };
}

test("owner digests preserve all three binary encodings and the submitted key order", () => {
  const { api, state } = model();
  const keys = Array.from({ length: 6 }, (_, index) => key(index));
  serializedOwners.forEach((value, index) => state.owners.set(keys[index], value));
  state.owners.set(keys[3], Buffer.from("another-user"));
  // Missing fields and naturally vanished keys both produce Redis nil/non-match.
  assert.equal(api.read(keys, username), "111000");
  assert.deepEqual(state.batches, [keys]);
});

test("invalid batches are rejected before transport and malformed masks fail closed", () => {
  for (const keys of [[], Array.from({ length: 65 }, (_, index) => key(index)), [null], [1], Array(1), ...invalidKeys.map(value => [value])]) {
    const { api, state } = model();
    assert.throws(() => api.read(keys, username), /explicit primary session keys/);
    assert.equal(state.batches.length, 0);
  }
  for (const response of ["", "1", "000", "0x", "0\n", "00\n", " 0", "00 ", "ERR WRONGTYPE", Buffer.from([0xff, 0x30])]) {
    const { api, state } = model();
    state.response = response;
    assert.throws(() => api.read([key(0), key(1)], username), /invalid ownership mask/);
  }
  const { api, state } = model();
  state.failure = Object.assign(new Error("simulated guarded transport failure"), { code: "REGRESSION_DOCKER_INTENT_LIMIT_REACHED" });
  assert.throws(() => api.read([key(0)], username), error => error === state.failure);
});

test("unrelated sessions cost one batch per 64 keys, with a fresh scan each time", () => {
  for (const count of [0, 1, 64, 65, 1025]) {
    const { api, state } = model();
    state.keys = Array.from({ length: count }, (_, index) => key(index));
    const indices = [...new Set([0, 63, 64, count - 1])].filter(index => index >= 0 && index < count).sort((a, b) => a - b);
    for (const index of indices) state.owners.set(key(index), rawUsername);
    const snapshot = api.capture(username);
    assert.deepEqual(Array.from(snapshot.primaryHashes, row => row.key), indices.map(key));
    assert.equal(state.scans, 1);
    assert.equal(state.batches.length, Math.ceil(count / 64));
    assert.equal(state.commands.length, indices.length, "only owned expires keys need individual EXISTS");
    state.owners.clear();
    assert.equal(api.capture(username).primaryHashes.length, 0, "a prior owner observation must never be cached");
    assert.equal(state.scans, 2);
    assert.equal(state.batches.length, 2 * Math.ceil(count / 64));
  }
});

test("an ownership read does not replace the atomic deletion owner check", () => {
  const { api, state } = model();
  state.owners.set(key(0), rawUsername);
  assert.equal(api.read([key(0)], username), "1");
  state.owners.set(key(0), Buffer.from("changed-after-read"));
  assert.throws(() => api.remove(key(0), username), /ownership changed/);
  assert.equal(state.owners.get(key(0)).toString(), "changed-after-read");
  state.owners.set(key(0), rawUsername);
  assert.equal(api.remove(key(0), username), 1);
  assert.equal(api.remove(key(0), username), 0);
  assert(state.commands.every(args => args[1] === regressionRedisDeleteOwnedPrimaryLua));
});

console.log(JSON.stringify({ ok: true, offlineOnly: true, realRedisExecuted: false, cases: cases.length, checks: cases }, null, 2));

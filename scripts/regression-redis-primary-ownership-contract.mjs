#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import {
  assertMainRegressionRedisTarget,
  deleteProvenRedisPrimary,
  readRedisPrimaryOwnerMask
} from "./helpers/regression-auth.mjs";

const target = assertMainRegressionRedisTarget();
const token = randomUUID();
const keys = Array.from({ length: 64 }, (_, index) => `jdy:a174-contract:sessions:${token}-${index}`);
const [key] = keys;
const redisArguments = [target.container, "redis-cli", "-n", String(target.database), "--raw"];
const redis = (...args) => execFileSync("docker", [
  "exec", ...redisArguments, ...args
], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
// Fixture setup uses stdin so Java-serialized bytes survive without UTF-8 argv conversion.
const setOwnerBytes = (sessionKey, value) => execFileSync("docker", [
  "exec", "-i", ...redisArguments, "-x", "HSET", sessionKey, "sessionAttr:bld.username"
], { input: value, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

try {
  redis("HSET", key, "unrelated", "repurposed");
  assert.throws(
    () => deleteProvenRedisPrimary(key, "admin"),
    /ownership changed/,
    "a key that survived without its proven username field must fail closed"
  );
  assert.equal(redis("EXISTS", key), "1", "ownership drift must never delete the repurposed key");

  redis("HSET", key, "sessionAttr:bld.username", "other-user");
  assert.throws(
    () => deleteProvenRedisPrimary(key, "admin"),
    /ownership changed/,
    "a changed username owner must fail closed"
  );
  assert.equal(redis("EXISTS", key), "1", "a differently owned key must remain intact");

  redis("HSET", key, "sessionAttr:bld.username", "admin");
  assert.equal(deleteProvenRedisPrimary(key, "admin"), 1, "the exact proven owner may be deleted atomically");
  assert.equal(redis("EXISTS", key), "0");
  assert.equal(deleteProvenRedisPrimary(key, "admin"), 0, "natural expiry before deletion is safe");

  const username = "A214-owner-归属";
  const raw = Buffer.from(username, "utf8");
  const encodings = [
    raw,
    Buffer.from(JSON.stringify(username), "utf8"),
    Buffer.concat([Buffer.from([0xac, 0xed, 0x00, 0x05, 0x74, raw.length >> 8, raw.length & 0xff]), raw])
  ];
  encodings.forEach((value, index) => setOwnerBytes(keys[index], value));
  redis("HSET", keys[3], "unrelated", "missing-owner");
  redis("HSET", keys[5], "sessionAttr:bld.username", "another-user");
  assert.equal(readRedisPrimaryOwnerMask(keys.slice(0, 6), username), "111000",
    "raw, JSON and Java username bytes must match in order; missing/expired/different owners must not");
  setOwnerBytes(keys[63], raw);
  assert.equal(readRedisPrimaryOwnerMask(keys, username), `111${"0".repeat(60)}1`,
    "a full 64-key batch must preserve every submitted position");

  redis("HSET", key, "sessionAttr:bld.username", "changed-after-batch-read");
  assert.throws(() => deleteProvenRedisPrimary(key, username), /ownership changed/,
    "a successful batch read cannot authorize deletion after the owner changes");
  assert.equal(redis("HGET", key, "sessionAttr:bld.username"), "changed-after-batch-read");
  for (const index of [1, 2, 63]) {
    assert.equal(deleteProvenRedisPrimary(keys[index], username), 1,
      "each supported serialized owner must still pass the atomic deletion check");
  }
  redis("SET", keys[6], "repurposed-string");
  assert.throws(() => readRedisPrimaryOwnerMask([keys[6]], username), /invalid ownership mask/,
    "a Lua wrong-type response must not be interpreted as a non-owner");
  assert.equal(redis("GET", keys[6]), "repurposed-string");

  console.log(JSON.stringify({
    ok: true, missingOwnerFailClosed: true, changedOwnerFailClosed: true,
    ownerBatchEncodings: 3, ownerBatchKeys: 64, batchReadOwnerDriftFailClosed: true, wrongTypeFailClosed: true
  }));
} finally {
  redis("DEL", ...keys);
}

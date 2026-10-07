#!/usr/bin/env node

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync,
  mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import {
  initializeRegressionDetachedSpawnLedger,
  readRegressionDetachedSpawnLedger,
  removeRegressionDetachedSpawnLedger
} from "./helpers/regression-detached-spawn-ledger.mjs";
import {
  readRegressionDockerWatchdogAck,
  regressionDockerPostgresContainer,
  regressionDockerRedisContainer,
  regressionDockerToolPaths
} from "./helpers/regression-docker-lease.mjs";
import {
  captureRegressionExecutionBaselineSync,
  createRegressionExecutionBaselineCapability
} from "./helpers/regression-execution-integrity.mjs";

import { RegressionSecretFrameCollector } from "./helpers/regression-secret-channel.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");
const guardPath = path.join(rootDir, "scripts/helpers/regression-child-process-guard.mjs");
const probePath = path.join(rootDir, "scripts/helpers/regression-child-guard-probe.mjs");
const regressionAuthPath = path.join(rootDir, "scripts/helpers/regression-auth.mjs");
const guardSource = readFileSync(guardPath, "utf8");
const regressionAuthSource = readFileSync(regressionAuthPath, "utf8");
// Execute the real admission check and signed append with only external I/O
// modeled. No Docker invocation (or 1024-call loop) is needed for this boundary.
const limitFunctions = ["fail", "canonicalSignedPayload", "canonicalRecord", "appendDetachedSpawnLedgerRecord", "prepareRegressionDockerInvocation"].map(name => {
  const matches = [...guardSource.matchAll(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}$`, "gm"))];
  assert.equal(matches.length, 1); return matches[0][0];
}).join("\n");
const limitIO = { writes: 0, endpoint: 0 };
const limitVM = runInNewContext(`${limitFunctions}\n({ prepare: prepareRegressionDockerInvocation })`, {
  TrustedError: Error, maximumDockerIntents: 1024,
  regressionDockerOwnership: { containers: { "jdy-erp-postgres": { id: "1".repeat(64) } }, runId: "2".repeat(32), guardToken: "private-limit-contract" },
  regressionDockerPostgresContainer: "jdy-erp-postgres", regressionDockerExecutable: "/private/docker",
  regressionDockerHostArgument: "unix:///private/socket", dockerTargetWrapperScript: "private-wrapper",
  assertCanonicalRegressionDockerEndpointSync: () => { limitIO.endpoint++; }, assertControlDescriptorProof: () => {},
  trustedRandomBytes: n => Buffer.alloc(n, 1), trustedBufferToString: (b, encoding) => b.toString(encoding),
  trustedObjectEntries: Object.entries, trustedObjectFromEntries: Object.fromEntries,
  trustedArrayPush: (a, v) => a.push(v), trustedArraySort: Array.prototype.sort,
  trustedBufferFrom: Buffer.from, trustedJsonStringify: JSON.stringify, trustedCreateHash: createHash,
  trustedSign: sign, trustedLedgerWriteSync: (_fd, _payload, _offset, length) => { limitIO.writes++; return length; },
  trustedLedgerFsyncSync: () => {}
});
const limitSigner = { dockerIntentCount: 1023, sequence: 0, previousHash: "0".repeat(64), privateKey: generateKeyPairSync("ed25519").privateKey };
const limitPolicy = { container: "jdy-erp-postgres", tool: "psql", toolPath: "/usr/bin/psql", toolArguments: [] };
limitVM.prepare(limitPolicy, {}, limitSigner);
assert.equal(limitSigner.dockerIntentCount, 1024); assert.equal(limitIO.writes, 1); assert.equal(limitIO.endpoint, 1);
for (const signer of [limitSigner, { ...limitSigner, dockerIntentCount: 1024 }]) {
  const before = { ...limitIO }, sequence = signer.sequence;
  assert.throws(() => limitVM.prepare(limitPolicy, {}, signer), error => {
    assert(error instanceof Error); assert.equal(error.code, "REGRESSION_DOCKER_INTENT_LIMIT_REACHED");
    assert.equal(error.admittedCount, 1024); assert.equal(error.limit, 1024); assert.equal(error.beforeLaunch, true); return true;
  });
  assert.deepEqual(limitIO, before); assert.equal(signer.sequence, sequence);
}
assert.doesNotMatch(guardSource, /\btrustedProcessKill\b/,
  "watchdog initialization cleanup must not call a removed signal primitive");
assert.match(guardSource,
  /catch \(error\) \{[\s\S]{0,300}?trustedProcessRawKill\(-child\.pid, trustedSignalNumberByName\.SIGKILL\)/,
  "watchdog initialization failure must close its detached process group through the captured raw primitive");
assert.match(guardSource,
  /const identity = detachedProcessIdentity\([\s\S]{0,500}?type: "spawned"[\s\S]{0,500}?assertDockerWatchdogReady/,
  "the detached watchdog identity must be durable before readiness can fail");
assert.match(guardSource,
  /if \(!child\?\.pid\) \{[\s\S]{0,220}?type: "failed"/,
  "a spawned watchdog must retain signed ownership evidence on initialization failure");
assert.match(guardSource, /const maximumDockerIntents = 1_024;/,
  "the guarded Docker lease cap must cover the bounded A43 cleanup envelope");
const redisPrimarySessionKeysSource = regressionAuthSource.match(
  /function redisPrimarySessionKeys\(\) \{[\s\S]*?\n\}/
)?.[0] ?? "";
assert.notEqual(redisPrimarySessionKeysSource, "",
  "the Redis primary-session enumerator must remain explicit");
assert.doesNotMatch(redisPrimarySessionKeysSource, /redisCommand\("TYPE"/,
  "session enumeration must not spend one guarded Docker intent per unrelated Redis key");
assert.match(regressionAuthSource,
  /export function deleteProvenRedisPrimary[\s\S]{0,700}?regressionRedisDeleteOwnedPrimaryLua/,
  "removing the TYPE amplification must retain atomic proven-owner deletion");
assert.match(regressionAuthSource,
  /export function deleteProvenRedisPrimary[\s\S]{0,420}?redisCommand\(\s*"EVAL",\s*regressionRedisDeleteOwnedPrimaryLua,\s*"1",\s*key,\s*\.\.\.ownerDigests\s*\)[\s\S]{0,160}?assert\(result >= 0/,
  "atomic Redis cleanup must keep EVAL ownership digests and fail closed on owner drift");

// Exercise the production argument classifiers without loading installGuard or
// issuing Docker commands. No process, filesystem or network API enters this VM.
const dockerNormalizerNames = [
  "safeRegressionDatabaseName", "normalizedPsqlArguments", "normalizedPgDumpArguments",
  "normalizedCreateDatabaseArguments", "normalizedDropDatabaseArguments", "normalizedDockerInvocation"
];
const dockerNormalizerSource = dockerNormalizerNames.map((name) => {
  const matches = [...guardSource.matchAll(new RegExp(`^function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}`, "gm"))];
  assert.equal(matches.length, 1, `the production ${name} classifier must remain explicit and unique`);
  return matches[0][0];
}).join("\n");
const classifyDockerArguments = runInNewContext(`${dockerNormalizerSource}\nnormalizedDockerInvocation`, {
  trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
  trustedArrayIncludes: Function.call.bind(Array.prototype.includes),
  trustedArraySlice: Function.call.bind(Array.prototype.slice),
  trustedStringSlice: Function.call.bind(String.prototype.slice),
  regressionDockerPostgresContainer,
  regressionDockerRedisContainer,
  regressionDockerToolPaths
}, { timeout: 1_000 });
const a208DockerArguments = (tool, database) => [
  "exec", regressionDockerPostgresContainer, tool,
  ...({
    createdb: ["-U", "jdy", "-O", "jdy", database],
    psql: ["-U", "jdy", "-d", database, "-c", "SELECT 1"],
    dropdb: ["-U", "jdy", "--if-exists", "--force", database]
  })[tool]
];
let a208DockerPolicyCases = 0;
for (const database of ["jdy_a208_fresh_012345abcdef", "jdy_a208_fresh_000000000000", "jdy_a208_fresh_ffffffffffff"]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    const invocation = classifyDockerArguments(a208DockerArguments(tool, database));
    assert(invocation, `${tool} must accept the exact A208 fresh database shape`);
    assert.equal(invocation.kind, "docker");
    assert.equal(invocation.container, regressionDockerPostgresContainer);
    assert.equal(invocation.tool, tool);
    assert.equal(invocation.toolPath, regressionDockerToolPaths[tool]);
    const expectedArguments = a208DockerArguments(tool, database).slice(3);
    if (tool === "psql") expectedArguments.unshift("-X", "-v", "ON_ERROR_STOP=1");
    assert.deepEqual(Array.from(invocation.toolArguments), expectedArguments,
      "A208 must retain the existing user, database, error-stop and cleanup argument normalization");
    a208DockerPolicyCases += 1;
  }
}
for (const database of [
  "jdy_a208_mig_012345abcdef", "jdy_a208_invalid_012345abcdef",
  "jdy_a208_fresh_012345abcde", "jdy_a208_fresh_012345abcdef0",
  "jdy_a208_fresh_012345ABCDEf", "jdy_a208_fresh_012345abcdeg",
  "jdy_a208_fresh_", "jdy_a208_fresh", "jdy_a209_fresh_012345abcdef",
  "jdy_a0208_fresh_012345abcdef", "jdy_a208_other_012345abcdef",
  "prefix_jdy_a208_fresh_012345abcdef", "jdy_a208_fresh_012345abcdef_suffix",
  "jdy_a208_fresh_012345abcdef\n", "jdy_a208_fresh_012345abcdef ",
  "jdy_a208_fresh_012345abcdef/other",
  "customer_database", "--maintenance-db=jdy_a208_fresh_012345abcdef"
]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    assert.equal(classifyDockerArguments(a208DockerArguments(tool, database)), null,
      `${tool} must reject the unapproved database ${database}`);
    a208DockerPolicyCases += 1;
  }
}
for (const kind of ["mig", "fresh", "invalid"]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    assert(classifyDockerArguments(a208DockerArguments(tool, `jdy_a151_${kind}_012345abcdef`)),
      "the narrow A208 addition must retain the prior A151 database contract");
    a208DockerPolicyCases += 1;
  }
}
const a208FreshDatabase = "jdy_a208_fresh_012345abcdef";
for (const tool of ["createdb", "psql", "dropdb"]) {
  const wrongContainer = a208DockerArguments(tool, a208FreshDatabase);
  wrongContainer[1] = "other-postgres";
  assert.equal(classifyDockerArguments(wrongContainer), null, "A208 cannot select another container");
  const wrongUser = a208DockerArguments(tool, a208FreshDatabase);
  wrongUser[4] = "other-user";
  assert.equal(classifyDockerArguments(wrongUser), null, "A208 cannot select another PostgreSQL user");
  a208DockerPolicyCases += 2;
}
for (const executable of ["sh", "bash", "curl", "/usr/bin/psql", "/usr/bin/createdb", "/usr/bin/dropdb"]) {
  assert.equal(classifyDockerArguments([
    "exec", regressionDockerPostgresContainer, executable, "-d", a208FreshDatabase
  ]), null, "an A208 database name cannot authorize another container executable");
  a208DockerPolicyCases += 1;
}
for (const argv of [
  ["run", regressionDockerPostgresContainer, "psql", "-U", "jdy", "-d", a208FreshDatabase, "-c", "SELECT 1"],
  ["exec", regressionDockerPostgresContainer, "createdb", "-U", "jdy", "-O", "other-owner", a208FreshDatabase],
  ["exec", regressionDockerPostgresContainer, "dropdb", "-U", "jdy", "--if-exists", a208FreshDatabase],
  [...a208DockerArguments("psql", a208FreshDatabase), "-d", "jdy_erp"],
  [...a208DockerArguments("psql", a208FreshDatabase), "-h", "other-host"],
  ["exec", regressionDockerPostgresContainer, "pg_dump", "-U", "jdy", "-d", a208FreshDatabase,
    "--schema=public", "--schema-only", "--no-owner", "--no-privileges"]
]) {
  assert.equal(classifyDockerArguments(argv), null, "A208 must not widen command, ownership, target or tool arguments");
  a208DockerPolicyCases += 1;
}

// A136 gets exactly one migration database family, using the real classifiers.
// These cases never execute Docker or Flyway.
let a136DockerPolicyCases = 0;
for (const database of ["jdy_a136_mig_012345abcdef", "jdy_a136_mig_000000000000", "jdy_a136_mig_ffffffffffff"]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    const invocation = classifyDockerArguments(a208DockerArguments(tool, database));
    assert(invocation, `${tool} must accept the exact A136 migration database`);
    assert.equal(invocation.container, regressionDockerPostgresContainer);
    assert.equal(invocation.toolPath, regressionDockerToolPaths[tool]);
    const expectedArguments = a208DockerArguments(tool, database).slice(3);
    if (tool === "psql") expectedArguments.unshift("-X", "-v", "ON_ERROR_STOP=1");
    assert.deepEqual(Array.from(invocation.toolArguments), expectedArguments);
    a136DockerPolicyCases += 1;
  }
}
for (const database of [
  "jdy_a136_fresh_012345abcdef", "jdy_a136_invalid_012345abcdef",
  "jdy_a136_mig_012345abcde", "jdy_a136_mig_012345abcdef0",
  "jdy_a136_mig_012345ABCDEf", "jdy_a136_mig_012345abcdeg",
  "jdy_a136_mig_", "jdy_a0136_mig_012345abcdef", "jdy_a135_mig_012345abcdef",
  "prefix_jdy_a136_mig_012345abcdef", "jdy_a136_mig_012345abcdef_suffix",
  "jdy_a136_mig_012345abcdef\n", "jdy_a136_mig_012345abcdef ",
  "jdy_a136_mig_012345abcdef/other", "--maintenance-db=jdy_a136_mig_012345abcdef",
  null, undefined, 136, ["jdy_a136_mig_012345abcdef"],
  { toString() { throw new Error("database objects must not be coerced"); } }
]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    assert.equal(classifyDockerArguments(a208DockerArguments(tool, database)), null,
      `${tool} must reject unapproved or non-string A136 database arguments`);
    a136DockerPolicyCases += 1;
  }
}
const a136Database = "jdy_a136_mig_012345abcdef";
for (const tool of ["createdb", "psql", "dropdb"]) {
  const wrongContainer = a208DockerArguments(tool, a136Database);
  wrongContainer[1] = "other-postgres";
  const wrongUser = a208DockerArguments(tool, a136Database);
  wrongUser[4] = "other-user";
  for (const argv of [wrongContainer, wrongUser,
    [...a208DockerArguments(tool, a136Database), "-U", "jdy"],
    [...a208DockerArguments(tool, a136Database), "--maintenance-db=jdy_erp"]]) {
    assert.equal(classifyDockerArguments(argv), null, "A136 cannot broaden container, identity or argv");
    a136DockerPolicyCases += 1;
  }
}
for (const argv of [
  [...a208DockerArguments("psql", a136Database), "-d", "jdy_erp"],
  [...a208DockerArguments("psql", a136Database), "-c", "SELECT 2"],
  ["exec", regressionDockerPostgresContainer, "createdb", "-U", "jdy", "-O", "other-owner", a136Database],
  ["exec", regressionDockerPostgresContainer, "dropdb", "-U", "jdy", "--if-exists", a136Database],
  ["exec", regressionDockerPostgresContainer, "pg_dump", "-U", "jdy", "-d", a136Database,
    "--schema=public", "--schema-only", "--no-owner", "--no-privileges"]
]) {
  assert.equal(classifyDockerArguments(argv), null, "A136 keeps exact ownership, tool and parameter boundaries");
  a136DockerPolicyCases += 1;
}
const flywayClassifierSource = guardSource.match(/^function flywayInvocationIsAllowed\([^\n]*\) \{[\s\S]*?^\}/m)?.[0];
assert(flywayClassifierSource, "the real historical Flyway classifier must be available");
const classifyHistoricalFlyway = runInNewContext(`${flywayClassifierSource}\nflywayInvocationIsAllowed`, {
  trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
  trustedStringStartsWith: Function.call.bind(String.prototype.startsWith),
  trustedPathJoin: path.join,
  workspaceRoot: rootDir
}, { timeout: 1_000 });
const a136FlywayArguments = [
  "org.flywaydb:flyway-maven-plugin:11.7.2:migrate",
  `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${a136Database}`,
  "-Dflyway.user=jdy", "-Dflyway.password=contract-only",
  `-Dflyway.locations=filesystem:${path.join(rootDir, "backend/src/main/resources/db/migration")}`
];
let a136FlywayPolicyCases = 0;
for (const target of [96, 97]) {
  assert.equal(classifyHistoricalFlyway([...a136FlywayArguments, `-Dflyway.target=${target}`]), true);
  a136FlywayPolicyCases += 1;
}
for (const argv of [
  ["compile", ...a136FlywayArguments],
  ["org.flywaydb:flyway-maven-plugin:11.7.2:migrate", ...a136FlywayArguments.slice(1, 4), "-Dflyway.locations=classpath:db/migration"],
  [...a136FlywayArguments, "-Dflyway.target=$(touch /tmp/forbidden)"],
  [...a136FlywayArguments, "-Dflyway.target=96", "-Dflyway.target=97"],
  [...a136FlywayArguments.slice(0, 4), "-Dflyway.locations=filesystem:/tmp/other-migrations"],
  ["exec:java", ...a136FlywayArguments.slice(1)]
]) {
  assert.equal(classifyHistoricalFlyway(argv), false, "A136 uses the existing fixed historical CLI shape");
  a136FlywayPolicyCases += 1;
}

// A196 receives only its fresh 12-hex family. Existing argv normalization,
// ownership and Flyway grammar continue to apply through the actual classifiers.
let a196DockerPolicyCases = 0;
for (const database of ["jdy_a196_fresh_012345abcdef", "jdy_a196_fresh_000000000000", "jdy_a196_fresh_ffffffffffff"]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    const invocation = classifyDockerArguments(a208DockerArguments(tool, database));
    assert(invocation, `${tool} must accept only the reviewed A196 fresh database family`);
    assert.equal(invocation.container, regressionDockerPostgresContainer);
    assert.equal(invocation.toolPath, regressionDockerToolPaths[tool]);
    const expected = a208DockerArguments(tool, database).slice(3);
    if (tool === "psql") expected.unshift("-X", "-v", "ON_ERROR_STOP=1");
    assert.deepEqual(Array.from(invocation.toolArguments), expected);
    a196DockerPolicyCases += 1;
  }
}
for (const database of [
  "jdy_a196_cli_0123456789abcdef", "jdy_a196_mig_012345abcdef", "jdy_a196_invalid_012345abcdef",
  "jdy_a196_other_012345abcdef", "jdy_a196_fresh_012345abcde", "jdy_a196_fresh_012345abcdef0",
  "jdy_a196_fresh_0123456789abcdef", "jdy_a196_fresh_012345ABCDEf", "jdy_a196_fresh_012345abcdeg",
  "jdy_a196_fresh_", "jdy_a0196_fresh_012345abcdef", "jdy_a197_fresh_012345abcdef",
  "prefix_jdy_a196_fresh_012345abcdef", "jdy_a196_fresh_012345abcdef_suffix",
  "jdy_a196_fresh_012345abcdef\n", "jdy_a196_fresh_012345abcdef ", " jdy_a196_fresh_012345abcdef",
  "jdy_a196_fresh_012345abcdef/other", "--maintenance-db=jdy_a196_fresh_012345abcdef",
  null, undefined, 196, ["jdy_a196_fresh_012345abcdef"],
  { toString() { throw new Error("A196 database objects must not be coerced"); } }
]) {
  for (const tool of ["createdb", "psql", "dropdb"]) {
    assert.equal(classifyDockerArguments(a208DockerArguments(tool, database)), null,
      `${tool} must reject unapproved or non-string A196 database names`);
    a196DockerPolicyCases += 1;
  }
}
const a196Database = "jdy_a196_fresh_012345abcdef";
for (const tool of ["createdb", "psql", "dropdb"]) {
  const wrongContainer = a208DockerArguments(tool, a196Database); wrongContainer[1] = "other-postgres";
  const wrongUser = a208DockerArguments(tool, a196Database); wrongUser[4] = "other-user";
  for (const argv of [wrongContainer, wrongUser,
    [...a208DockerArguments(tool, a196Database), "-U", "jdy"],
    [...a208DockerArguments(tool, a196Database), "--maintenance-db=jdy_erp"]]) {
    assert.equal(classifyDockerArguments(argv), null, "A196 keeps container, user and parameter boundaries");
    a196DockerPolicyCases += 1;
  }
}
for (const argv of [
  [...a208DockerArguments("psql", a196Database), "-d", "jdy_erp"],
  [...a208DockerArguments("psql", a196Database), "-c", "SELECT 2"],
  ["exec", regressionDockerPostgresContainer, "createdb", "-U", "jdy", "-O", "other-owner", a196Database],
  ["exec", regressionDockerPostgresContainer, "dropdb", "-U", "jdy", "--if-exists", a196Database],
  ["exec", regressionDockerPostgresContainer, "pg_dump", "-U", "jdy", "-d", a196Database,
    "--schema=public", "--schema-only", "--no-owner", "--no-privileges"]
]) {
  assert.equal(classifyDockerArguments(argv), null, "A196 cannot broaden ownership, SQL or dump capabilities");
  a196DockerPolicyCases += 1;
}
let a196FlywayPolicyCases = 0;
const a196FlywayArguments = [...a136FlywayArguments];
a196FlywayArguments[1] = `-Dflyway.url=jdbc:postgresql://127.0.0.1:5432/${a196Database}`;
for (const argv of [
  ["-o", "compile", "org.flywaydb:flyway-maven-plugin:11.7.2:migrate", "-Dflyway.locations=classpath:db/migration"],
  ["compile", ...a196FlywayArguments],
  ["org.flywaydb:flyway-maven-plugin:11.7.2:migrate", ...a196FlywayArguments.slice(1, 4), "-Dflyway.locations=classpath:db/migration"],
  ["exec:java", ...a196FlywayArguments.slice(1)],
  ["dependency:build-classpath"],
  [...a196FlywayArguments, "-Dflyway.target=96", "-Dflyway.target=97"]
]) {
  assert.equal(classifyHistoricalFlyway(argv), false, "A196 name support must not authorize the old or arbitrary classpath CLI");
  a196FlywayPolicyCases += 1;
}

// Exercise the exact private A208 identity implementation without installing a
// guard or starting a process. The only supplied exec primitive is a fixed Git
// response oracle; the runner below separately covers the real guard boundary.
const a208IdentityFunctionNames = [
  "a208PathIsSelected", "a208IdentityHash", "a208SourceJson", "createA208CurrentIdentityCapture",
  "captureA208CurrentExecutionIdentitySync", "gitInvocationIsAllowed", "containsParentPathSegment"
];
const a208IdentitySource = a208IdentityFunctionNames.map((name) => {
  const matches = [...guardSource.matchAll(new RegExp(`^(?:export )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}`, "gm"))];
  assert.equal(matches.length, 1, `the production ${name} identity boundary must remain explicit and unique`);
  return matches[0][0].replace(/^export /, "");
}).join("\n");
const a208IdentityConstants = [
  "a208SourceSelectors", "a208BackendSelectors", "a208RunnerPaths", "a208GitEnvironment", "a208GitSafetyArguments"
].map((name) => {
  const matches = [...guardSource.matchAll(new RegExp(`^const ${name} = trustedObjectFreeze\\([\\s\\S]*?^[\\]\\}]\\);`, "gm"))];
  assert.equal(matches.length, 1, `the production ${name} constant must remain unique`);
  return matches[0][0];
}).join("\n");
const a208Hash = (value) => createHash("sha256").update(value).digest("hex");
const a208VmStateSymbol = Symbol("contract-a208-guard");
const a208VmScope = {
  workspaceRoot: rootDir,
  a208BootstrapPath: path.join(rootDir, "scripts/helpers/regression-child-bootstrap.mjs"),
  a208EntryPath: path.join(rootDir, "scripts/a153-6e-closure-regression.mjs"),
  guardStateSymbol: a208VmStateSymbol,
  activeA208CurrentIdentityCapture: null,
  trustedObjectFreeze: Object.freeze.bind(Object),
  trustedStringStartsWith: Function.call.bind(String.prototype.startsWith),
  trustedStringSplit: Function.call.bind(String.prototype.split),
  trustedStringTrim: Function.call.bind(String.prototype.trim),
  trustedArrayPush: Function.call.bind(Array.prototype.push),
  trustedArrayIncludes: Function.call.bind(Array.prototype.includes),
  trustedArraySlice: Function.call.bind(Array.prototype.slice),
  trustedArraySort: Array.prototype.sort,
  trustedReflectApply: Reflect.apply.bind(Reflect),
  trustedBufferCompare: Buffer.compare.bind(Buffer),
  trustedBufferFrom: Buffer.from.bind(Buffer),
  trustedCreateHash: createHash,
  trustedHashUpdate: Function.call.bind(createHash("sha256").update),
  trustedHashDigest: Function.call.bind(createHash("sha256").digest),
  trustedJsonStringify: JSON.stringify.bind(JSON),
  trustedPathJoin: path.join.bind(path),
  trustedPathIsAbsolute: path.isAbsolute.bind(path),
  trustedRealpathSync: (value) => value,
  trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
  assertControlDescriptorProof: () => {},
  fail: (message) => { throw new Error(message); }
};
const a208Vm = runInNewContext(`${a208IdentityConstants}\n${a208IdentitySource}\n({
  create: createA208CurrentIdentityCapture, capture: captureA208CurrentExecutionIdentitySync,
  gitAllowed: gitInvocationIsAllowed, runners: a208RunnerPaths, selectors: a208SourceSelectors,
  backendSelectors: a208BackendSelectors, safety: a208GitSafetyArguments, gitEnvironment: a208GitEnvironment,
  install(state) { globalThis[guardStateSymbol] = state; }
})`, a208VmScope, { timeout: 1_000 });
const a208IdentityProof = {
  bootstrapPath: a208VmScope.a208BootstrapPath, entryPath: a208VmScope.a208EntryPath, isolatedBackend: true
};
const a208IdentityNames = [
  "backend/pom.xml", "backend/mvnw", "backend/mvnw.cmd", "backend/.mvn/wrapper/maven-wrapper.properties",
  ...Array.from({ length: 101 }, (_, index) => `backend/src/main/java/Identity${index}.java`),
  ...a208Vm.runners, "frontend/src/main.ts", "frontend/package.json", "frontend/package-lock.json",
  "frontend/vite.config.ts", "config/regression-manifest.json", "docs/ignored.md", "backend-other/ignored.java"
];
const a208IdentityBaseline = { head: "a".repeat(40), entries: a208IdentityNames.map((name) => ({ path: name, sha256: a208Hash(name) })) };
let a208IdentityPolicyCases = 0;
function a208IdentityFixture({ proof = a208IdentityProof, baseline = a208IdentityBaseline, statuses = ["", ""],
  integrityFailureAt = 0, controlFailureAt = 0, blob = "e".repeat(40) } = {}) {
  const calls = [];
  let integrityChecks = 0, controlChecks = 0, statusChecks = 0;
  const capture = a208Vm.create({
    proof, baseline,
    assertIntegrity: () => { if (++integrityChecks === integrityFailureAt) throw new Error("source/index drift"); },
    assertControl: () => { if (++controlChecks === controlFailureAt) throw new Error("control descriptor drift"); },
    execFileSync: (command, args, options) => {
      assert.equal(command, "/usr/bin/git");
      assert.deepEqual(Array.from(args.slice(0, a208Vm.safety.length)), Array.from(a208Vm.safety));
      assert.deepEqual(Array.from(args.slice(a208Vm.safety.length, a208Vm.safety.length + 2)), ["-C", rootDir]);
      assert.equal(options.env, a208Vm.gitEnvironment);
      assert.equal(Object.getPrototypeOf(options.env), null);
      assert.equal(Object.getPrototypeOf(options), null);
      assert.equal(options.shell, false);
      assert.equal(options.env.GIT_CONFIG_GLOBAL, "/dev/null");
      assert.equal(options.env.GIT_CONFIG_NOSYSTEM, "1");
      assert.equal(options.encoding, "utf8");
      const argv = Array.from(args.slice(a208Vm.safety.length + 2));
      calls.push(argv);
      if (argv[0] === "status") {
        assert.deepEqual(argv, ["status", "--porcelain=v1", "--untracked-files=all", "--", ...a208Vm.selectors]);
        return statuses[statusChecks++] ?? "";
      }
      assert.equal(argv.length, 3);
      assert.equal(argv[0], "hash-object");
      assert.equal(argv[1], "--");
      const relative = path.relative(rootDir, argv[2]);
      assert(baseline.entries.some((entry) => entry.path === relative));
      assert(a208Vm.backendSelectors.some((selector) => relative === selector || relative.startsWith(`${selector}/`)));
      return blob;
    }
  });
  return { capture, calls, checks: () => ({ integrityChecks, controlChecks, statusChecks }) };
}
const a208Happy = a208IdentityFixture();
const a208Captured = a208Happy.capture();
const a208ExpectedSource = a208IdentityBaseline.entries.filter((entry) =>
  a208Vm.selectors.some((selector) => entry.path === selector || entry.path.startsWith(`${selector}/`)))
  .map((entry) => ({ name: entry.path, sha256: entry.sha256 })).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
const a208ExpectedBackend = a208IdentityNames.filter((name) =>
  a208Vm.backendSelectors.some((selector) => name === selector || name.startsWith(`${selector}/`)))
  .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
const a208ExpectedBackendInput = `identity-format\tjdy-dev-build-v1\nworkspace-root\t${rootDir}\nbackend-root\t${path.join(rootDir, "backend")}\n`
  + a208ExpectedBackend.map((name) => `${name}\t${"e".repeat(40)}\n`).join("");
assert.deepEqual(JSON.parse(JSON.stringify(a208Captured)), {
  gitHead: a208IdentityBaseline.head, sourceSha256: a208Hash(JSON.stringify(a208ExpectedSource)), sourceFileCount: a208ExpectedSource.length,
  backendFingerprint: a208Hash(a208ExpectedBackendInput),
  runnerSha256: a208Hash(JSON.stringify(a208ExpectedSource.filter((entry) => a208Vm.runners.includes(entry.name))))
});
assert.deepEqual(a208Happy.checks(), { integrityChecks: 2, controlChecks: 2, statusChecks: 2 });
assert(Object.isFrozen(a208Captured));
assert.throws(() => { a208Captured.gitHead = "f".repeat(40); }, TypeError);
assert.equal(a208Happy.calls.filter((call) => call[0] === "hash-object").length, a208ExpectedBackend.length);
a208IdentityPolicyCases += 1;
for (const proof of [
  { ...a208IdentityProof, isolatedBackend: false }, { ...a208IdentityProof, entryPath: path.join(rootDir, "scripts/a10-entry-efficiency-regression.mjs") },
  { ...a208IdentityProof, bootstrapPath: a208VmScope.a208EntryPath }, { ...a208IdentityProof, entryPath: `${a208VmScope.a208EntryPath}?forged` }
]) {
  const fixture = a208IdentityFixture({ proof });
  assert.equal(fixture.capture, null);
  assert.equal(fixture.calls.length, 0);
  a208IdentityPolicyCases += 1;
}
for (const options of [
  { statuses: ["?? backend/src/main/java/Untracked.java\n", ""] },
  { statuses: ["", "?? frontend/src/untracked.ts\n"] },
  { integrityFailureAt: 1 }, { integrityFailureAt: 2 }, { controlFailureAt: 1 }, { controlFailureAt: 2 },
  { blob: "not-a-git-blob" }, { blob: "e".repeat(64) },
  { baseline: { ...a208IdentityBaseline, entries: a208IdentityBaseline.entries.filter((entry) => entry.path !== a208Vm.runners[0]) } }
]) {
  assert.throws(() => a208IdentityFixture(options).capture(), /tracked|drift|blob/);
  a208IdentityPolicyCases += 1;
}
const a208DirtyTracked = a208IdentityFixture({ statuses: [" M backend/pom.xml\n", " M backend/pom.xml\n"] });
assert.equal(a208DirtyTracked.capture().sourceSha256, a208Captured.sourceSha256,
  "the attested current baseline, not index cleanliness, defines tracked source bytes");
a208IdentityPolicyCases += 1;
const a208OriginalRealpath = a208VmScope.trustedRealpathSync;
try {
  a208VmScope.trustedRealpathSync = () => "/different-workspace";
  assert.throws(() => a208IdentityFixture().capture(), /canonical directories/);
} finally {
  a208VmScope.trustedRealpathSync = a208OriginalRealpath;
}
a208IdentityPolicyCases += 1;
const a208JsonPoison = runInNewContext(`${a208IdentityConstants}\n${a208IdentitySource}\n(() => {
  Object.prototype.toJSON = () => 'forged';
  return a208SourceJson([{ name: 'source', sha256: 'digest' }]);
})()`, { ...a208VmScope }, { timeout: 1_000 });
assert.equal(a208JsonPoison, '[{"name":"source","sha256":"digest"}]');
a208IdentityPolicyCases += 1;
a208VmScope.activeA208CurrentIdentityCapture = a208Happy.capture;
assert.throws(() => a208Vm.capture(), /installed isolated A153/);
a208Vm.install({ installed: true, descriptorProof: {} });
a208VmScope.activeA208CurrentIdentityCapture = null;
assert.throws(() => a208Vm.capture(), /installed isolated A153/);
a208VmScope.activeA208CurrentIdentityCapture = a208Happy.capture;
assert.throws(() => a208Vm.capture({ path: "backend/pom.xml" }), /without caller arguments/);
assert.equal(a208Vm.capture().sourceSha256, a208Captured.sourceSha256);
a208IdentityPolicyCases += 4;
for (const argv of [
  ["hash-object", "--", "backend/pom.xml"], ["ls-files", "--cached", "--", "backend"],
  ["ls-files", "--cached", "--others", "--exclude-standard", "--", "backend/src"]
]) {
  assert.equal(a208Vm.gitAllowed(argv), false, "the private A208 getter must not widen the public Git whitelist");
  a208IdentityPolicyCases += 1;
}
// A220 adds one full Chromium entry in strict headless mode. Exercise the real import-time proof, registry,
// argv, executable-identity and environment functions with virtual external I/O.
// This does not launch a browser or give the real contract process an A220 entry;
// the unchanged signed-lease/headless fixture below still verifies installation.
function a220GuardSource(pattern, label) {
  const matches = [...guardSource.matchAll(new RegExp(pattern.source, "gm"))];
  assert.equal(matches.length, 1, `the production ${label} must remain unique`);
  return matches[0][0];
}
const a220BrowserFunctions = [
  "fail", "resolveExpectedPlaywrightExecutable", "stableTrustedExecutableIdentity",
  "assertTrustedExecutableIdentity", "playwrightArgumentsAreAllowed",
  "playwrightBrowserLaunchIsAllowed", "guardedEnvironment"
].map(name => a220GuardSource(new RegExp(`^function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?^\\}`), name)).join("\n");
const a220BrowserConstants = [
  [/^const a208InvocationProof = trustedObjectFreeze\(\{[\s\S]*?^\}\);/, "import proof"],
  [/^const a220FullChromiumIsProven = [\s\S]*?;/, "full Chromium entry proof"],
  [/^const playwrightDefaultChromiumArguments = Object.freeze\(\[[\s\S]*?^\]\);/, "headless argv"],
  [/^const playwrightA220FullChromiumArguments = Object.freeze\([\s\S]*?^\);/, "full headless argv"],
  [/^const expectedPlaywrightExecutable = [^\n]+/, "headless executable"],
  [/^const expectedA220FullPlaywrightExecutable = [\s\S]*?;/, "full Chromium executable"],
  [/^const trustedExecutableIdentities = trustedObjectFreeze\(\{[\s\S]*?^\}\);/, "executable identities"],
  [/^const controlEnvironmentNames = \[[\s\S]*?^\];/, "control environment"],
  [/^const injectionEnvironmentNames = \[[\s\S]*?^\];/, "injection environment"]
].map(([pattern, label]) => a220GuardSource(pattern, label)).join("\n");
const a220EnvironmentConstants = [...guardSource.matchAll(/^export const regression(?:ChildGuardToken|DetachedSpawnLedgerFd|DetachedSpawnSigningKeyFd|ExecutionBaselineFd|DockerWatchdogOwnerFd)Environment = [^\n]+/gm)]
  .map(match => match[0].replace(/^export /, "")).join("\n");
assert.equal(a220EnvironmentConstants.split("\n").length, 5);
// Independent fixed launch protocol, not an expectation derived from guardSource.
const a220ExpectedHeadedArguments = [
  "--disable-field-trial-config", "--disable-background-networking", "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows", "--disable-back-forward-cache", "--disable-breakpad",
  "--disable-client-side-phishing-detection", "--disable-component-extensions-with-background-pages",
  "--disable-component-update", "--no-default-browser-check", "--disable-default-apps", "--disable-dev-shm-usage",
  "--disable-edgeupdater", "--disable-extensions",
  "--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,BoundaryEventDispatchTracksNodeRemoval,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion",
  "--enable-features=CDPScreenshotNewSurface", "--allow-pre-commit-input", "--disable-hang-monitor",
  "--disable-ipc-flooding-protection", "--disable-popup-blocking", "--disable-prompt-on-repost",
  "--disable-renderer-backgrounding", "--disable-updater-scheduler", "--force-color-profile=srgb",
  "--metrics-recording-only", "--no-first-run", "--password-store=basic", "--use-mock-keychain",
  "--no-service-autorun", "--export-tagged-pdf", "--disable-search-engine-choice-screen",
  "--unsafely-disable-devtools-self-xss-warnings", "--edge-skip-compat-layer-relaunch", "--disable-infobars",
  "--disable-search-engine-choice-screen", "--disable-sync", "--enable-unsafe-swiftshader", "--no-sandbox"
];
const a220ExpectedHeadlessArguments = [...a220ExpectedHeadedArguments.slice(0, -1),
  "--headless", "--hide-scrollbars", "--mute-audio",
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4", "--no-sandbox"];
const a220Entry = path.join(rootDir, "scripts/a220-document-role-regression.mjs");
const a220Bootstrap = path.join(rootDir, "scripts/helpers/regression-child-bootstrap.mjs");
let a220FullPolicyCases = 0;
function a220BrowserFixture({ entry = a220Entry, bootstrap = a220Bootstrap, regularInstalled = true,
  platform = "darwin", arch = "arm64", registryRevision = "1234", environment = {} } = {}) {
  const home = "/fixture/home", temporary = "/fixture/tmp", packageRoot = "/fixture/playwright-core";
  const regular = platform === "darwin"
    ? `${home}/Library/Caches/ms-playwright/chromium-1234/chrome-mac-${arch}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
    : `${home}/.cache/ms-playwright/chromium-1234/${arch === "arm64" ? "chrome-linux" : "chrome-linux64"}/chrome`;
  const headless = platform === "darwin"
    ? `${home}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-${arch}/chrome-headless-shell`
    : `${home}/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux-${arch}/chrome-headless-shell`;
  const profile = `${temporary}/playwright_chromiumdev_profile-A220ok`;
  const fakeProcess = { argv: ["/fixture/node", bootstrap, entry], env: { ...environment }, platform, arch, getuid: () => 501 };
  const files = new Map(), descriptors = new Map(), realpaths = new Map();
  let descriptor = 10, identityReads = 0;
  for (const [index, executable] of ["/fixture/node", "/fixture/java", "/fixture/javac", headless, ...(regularInstalled ? [regular] : [])].entries()) {
    const bytes = Buffer.from(`owned-executable-${index}`);
    files.set(executable, { bytes, dev: 1n, ino: BigInt(index + 1), mode: 0o100700n,
      nlink: 1n, uid: 501n, mtimeNs: 100n, ctimeNs: 100n, file: true, symlink: false });
  }
  const profileState = { mode: 0o700, uid: 501, directory: true, symlink: false, missing: false };
  const stat = executable => {
    const file = files.get(executable);
    assert(file, `virtual executable unavailable: ${executable}`);
    return { ...file, size: BigInt(file.bytes.length), isFile: () => file.file, isSymbolicLink: () => file.symlink };
  };
  const lstat = executable => {
    if (executable === profile) {
      if (profileState.missing) throw new Error("missing profile");
      return { ...profileState, isDirectory: () => profileState.directory, isSymbolicLink: () => profileState.symlink };
    }
    return stat(executable);
  };
  const scope = {
    process: fakeProcess, workspaceRoot: rootDir, a208BootstrapPath: a220Bootstrap,
    regressionIsolatedBackendOnly: () => fakeProcess.env.JDY_REGRESSION_ISOLATED_BACKEND_ONLY === "1",
    trustedNodeExecutable: "/fixture/node", trustedJavaExecutable: "/fixture/java", trustedJavacExecutable: "/fixture/javac",
    homedir: () => home, tmpdir: () => temporary,
    require: { resolve: name => { assert.equal(name, "playwright-core/package.json"); return `${packageRoot}/package.json`; } },
    readFileSync: file => { assert.equal(file, `${packageRoot}/browsers.json`); return JSON.stringify({ browsers: [
      { name: "chromium", revision: registryRevision }, { name: "chromium-headless-shell", revision: "1234" }
    ] }); },
    lstatSync: lstat, trustedLstatSync: stat,
    trustedRealpathSync: value => realpaths.get(value) ?? value,
    trustedOpenSync: (file, flags) => { assert.equal(flags, 256); stat(file); descriptors.set(++descriptor, file); return descriptor; },
    trustedFstatSync: fd => stat(descriptors.get(fd)),
    trustedReadFileSync: fd => { identityReads++; return files.get(descriptors.get(fd)).bytes; },
    trustedCloseSync: fd => { assert(descriptors.delete(fd)); },
    fsConstants: { O_RDONLY: 0, O_NOFOLLOW: 256 },
    trustedStatsIsFile: value => value.isFile(), trustedStatsIsSymbolicLink: value => value.isSymbolicLink(),
    trustedUid: 501, TrustedError: Error, trustedString: String, trustedNumber: Number, trustedBigInt: BigInt,
    trustedObjectFreeze: Object.freeze, trustedObjectHasOwn: Object.hasOwn, trustedObjectEntries: Object.entries,
    trustedJsonParse: JSON.parse, trustedJsonStringify: JSON.stringify,
    trustedPathJoin: path.join, trustedPathDirname: path.dirname, trustedPathBasename: path.basename,
    trustedPathResolve: path.resolve, trustedPathIsAbsolute: path.isAbsolute, trustedProcessCwd: () => rootDir,
    trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
    trustedStringStartsWith: Function.call.bind(String.prototype.startsWith),
    trustedStringSlice: Function.call.bind(String.prototype.slice),
    trustedArrayAt: Function.call.bind(Array.prototype.at), trustedArraySlice: Function.call.bind(Array.prototype.slice),
    trustedArrayIsArray: Array.isArray, trustedCreateHash: createHash,
    trustedHashUpdate: Function.call.bind(createHash("sha256").update),
    trustedHashDigest: Function.call.bind(createHash("sha256").digest),
    regressionDockerPostgresContainer, regressionDockerRedisContainer,
    trustedPath: "/fixture/bin", trustedJavaHome: "/fixture/java-home"
  };
  const vm = runInNewContext(`${a220EnvironmentConstants}\n${a220BrowserFunctions}\n${a220BrowserConstants}\n({
    allowed: playwrightBrowserLaunchIsAllowed, environment: guardedEnvironment,
    proof: a208InvocationProof, proven: a220FullChromiumIsProven,
    regular: expectedA220FullPlaywrightExecutable, headless: expectedPlaywrightExecutable
  })`, scope, { timeout: 1_000 });
  const options = { cwd: rootDir, detached: true, stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] };
  const argv = (headed = false, extra = []) => [...(headed ? a220ExpectedHeadedArguments : a220ExpectedHeadlessArguments),
    ...extra, `--user-data-dir=${profile}`, "--remote-debugging-pipe", "--no-startup-window"];
  return { vm, fakeProcess, files, descriptors, realpaths, profile, profileState, regular, headless, argv, options,
    identityReads: () => identityReads };
}
function a220BrowserCase(label, exercise) { exercise(); a220FullPolicyCases++; }
for (const [platform, arch] of [["darwin", "arm64"], ["darwin", "x64"], ["linux", "x64"], ["linux", "arm64"]]) {
  a220BrowserCase(`canonical ${platform}/${arch}`, () => {
    const f = a220BrowserFixture({ platform, arch });
    assert.equal(f.vm.proven, true); assert(Object.isFrozen(f.vm.proof));
    assert.equal(f.vm.regular, f.regular); assert.equal(f.vm.headless, f.headless);
    const before = f.identityReads();
    assert.equal(f.vm.allowed(f.regular, f.argv(), f.options), true);
    assert.equal(f.identityReads(), before + 1, "full headless admission must rehash the pinned executable");
    assert.equal(f.vm.allowed(f.headless, f.argv(false), f.options), true);
    assert.equal(f.vm.allowed(f.headless, f.argv(false, ["--disable-gpu"]), f.options), true,
      "the existing A140/headless disable-GPU allowance remains");
    assert.equal(f.descriptors.size, 0);
  });
}
for (const proof of [
  { entry: path.join(rootDir, "scripts/a140-formal-account-opening-regression.mjs") },
  { entry: path.join(rootDir, "scripts/a219-purchase-return-replenishment-regression.mjs") },
  { entry: `${a220Entry}.copy` }, { entry: `${a220Entry}?forged` },
  { entry: "scripts/a220-document-role-regression.mjs" },
  { bootstrap: a220Entry }, { bootstrap: `${a220Bootstrap}.copy` },
  { bootstrap: "scripts/helpers/regression-child-bootstrap.mjs" }
]) a220BrowserCase("entry cannot be forged after import", () => {
  const f = a220BrowserFixture({ ...proof, regularInstalled: false, environment: {
    JDY_REGRESSION_ENTRY: a220Entry, JDY_REGRESSION_CHILD_SCRIPT: a220Entry, JDY_REGRESSION_ISOLATED_BACKEND_ONLY: "1"
  } });
  assert.equal(f.vm.proven, false); assert.equal(f.vm.regular, null, "other entries do not require regular Chromium installed");
  f.fakeProcess.argv[1] = a220Bootstrap; f.fakeProcess.argv[2] = a220Entry;
  f.fakeProcess.env.JDY_REGRESSION_ENTRY = a220Entry; f.fakeProcess.env.JDY_REGRESSION_CHILD_SCRIPT = a220Entry;
  assert.equal(f.vm.allowed(f.regular, f.argv(), { ...f.options, env: f.fakeProcess.env }), false);
  assert.equal(f.vm.allowed(f.headless, f.argv(false), f.options), true);
});
a220BrowserCase("captured proof does not consult later argv/env", () => {
  const f = a220BrowserFixture();
  f.fakeProcess.argv[2] = "/forged/later-entry"; f.fakeProcess.env.JDY_REGRESSION_ENTRY = "/forged/later-entry";
  assert.equal(f.vm.allowed(f.regular, f.argv(), f.options), true);
});
for (const registryRevision of ["", "../../1234", "12", "1234567", "1234\n", "not-a-revision"])
  a220BrowserCase("invalid regular registry revision", () => assert.throws(() => a220BrowserFixture({ registryRevision }), /revision|unavailable/));
a220BrowserCase("missing approved regular executable", () => assert.throws(() => a220BrowserFixture({ regularInstalled: false }), /canonical Playwright Chromium executable/));
for (const missing of ["--headless", "--hide-scrollbars", "--mute-audio",
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"])
  a220BrowserCase("full Chromium requires every headless flag", () => {
    const f = a220BrowserFixture();
    assert.equal(f.vm.allowed(f.regular, f.argv().filter(argument => argument !== missing), f.options), false);
  });
for (const extra of [["--disable-gpu"], ["--headless"], ["--remote-debugging-port=9222"], ["--load-extension=/foreign"], ["--no-sandbox"]])
  a220BrowserCase("full headless exact argv rejects appended option", () => {
    const f = a220BrowserFixture(), before = f.identityReads();
    assert.equal(f.vm.allowed(f.regular, f.argv(false, extra), f.options), false); assert.equal(f.identityReads(), before);
  });
for (const mutate of [
  argv => argv.slice(1), argv => { [argv[0], argv[1]] = [argv[1], argv[0]]; return argv; },
  argv => [...argv, "https://example.invalid"], argv => [...argv.slice(0, -2), "--remote-debugging-port=0", "--no-startup-window"],
  argv => [...argv.slice(0, -1), "about:blank"], argv => [...argv.slice(0, -3), "--user-data-dir=/foreign/profile", ...argv.slice(-2)],
  argv => [...argv.slice(0, -3), "--user-data-dir=/fixture/tmp/playwright_chromiumdev_profile-A", ...argv.slice(-2)]
]) a220BrowserCase("full headless exact tail/order/profile", () => {
  const f = a220BrowserFixture(); assert.equal(f.vm.allowed(f.regular, mutate(f.argv()), f.options), false);
});
for (const patch of [{ mode: 0o755 }, { uid: 502 }, { directory: false }, { symlink: true }, { missing: true }])
  a220BrowserCase("full headless private profile identity", () => {
    const f = a220BrowserFixture(); Object.assign(f.profileState, patch); assert.equal(f.vm.allowed(f.regular, f.argv(), f.options), false);
  });
a220BrowserCase("profile cannot resolve outside temp", () => {
  const f = a220BrowserFixture(); f.realpaths.set(f.profile, "/foreign/profile"); assert.equal(f.vm.allowed(f.regular, f.argv(), f.options), false);
});
for (const options of [{ cwd: "/foreign" }, { detached: false }, { stdio: ["ignore", "pipe", "pipe"] }])
  a220BrowserCase("full headless existing process envelope", () => {
    const f = a220BrowserFixture(); assert.equal(f.vm.allowed(f.regular, f.argv(), { ...f.options, ...options }), false);
  });
for (const kind of ["alias", "realpath", "different-revision", "headed-argv", "shell-headed-argv"])
  a220BrowserCase("cannot substitute browser path or mode", () => {
    const f = a220BrowserFixture(); let executable = f.regular, argv = f.argv();
    if (kind === "alias") { executable = "/foreign/chromium"; f.realpaths.set(executable, f.regular); }
    if (kind === "realpath") f.realpaths.set(executable, "/foreign/replaced-chromium");
    if (kind === "different-revision") executable = executable.replace("chromium-1234/", "chromium-1235/");
    if (kind === "headed-argv") argv = f.argv(true);
    if (kind === "shell-headed-argv") { executable = f.headless; argv = f.argv(true); }
    assert.equal(f.vm.allowed(executable, argv, f.options), false);
  });
for (const mutate of [
  file => { file.ino += 1n; }, file => { file.bytes = Buffer.alloc(file.bytes.length, 0); },
  file => { file.mtimeNs += 1n; }, file => { file.ctimeNs += 1n; },
  file => { file.nlink = 2n; }, file => { file.uid = 502n; },
  file => { file.mode = 0o100600n; }, file => { file.symlink = true; }
]) a220BrowserCase("regular executable identity drift", () => {
  const f = a220BrowserFixture(); mutate(f.files.get(f.regular));
  assert.throws(() => f.vm.allowed(f.regular, f.argv(), f.options), /identity drifted|owned canonical executable/);
  assert.equal(f.descriptors.size, 0, "identity failure must close the descriptor");
});
a220BrowserCase("dangerous env is stripped without inventing blanket env rejection", () => {
  const f = a220BrowserFixture({ entry: "/foreign/entry" });
  const env = f.vm.environment({ JDY_REGRESSION_ENTRY: a220Entry, JDY_REGRESSION_CHILD_SCRIPT: a220Entry,
    JDY_REGRESSION_CHILD_GUARD_TOKEN: "forged", NODE_OPTIONS: "--import=/foreign/loader.mjs", NODE_PATH: "/foreign",
    PLAYWRIGHT_BROWSERS_PATH: "/foreign", DYLD_INSERT_LIBRARIES: "/foreign/lib", LD_PRELOAD: "/foreign/lib",
    DOCKER_HOST: "tcp://foreign", FOO: "inherited-safe-value" });
  for (const key of ["JDY_REGRESSION_CHILD_GUARD_TOKEN", "NODE_OPTIONS", "NODE_PATH", "PLAYWRIGHT_BROWSERS_PATH", "DYLD_INSERT_LIBRARIES", "LD_PRELOAD", "DOCKER_HOST"])
    assert.equal(Object.hasOwn(env, key), false, `${key} must not reach a browser child`);
  assert.equal(env.FOO, "inherited-safe-value");
  assert.equal(f.vm.allowed(f.regular, f.argv(), { ...f.options, env }), false);
});

const token = "a".repeat(32);
const runId = "b".repeat(32);
const secretDir = mkdtempSync(path.join(tmpdir(), "jdy-child-guard-contract-"));
chmodSync(secretDir, 0o700);
writeFileSync(path.join(secretDir, "owner.json"), "{}\n", { mode: 0o600 });
// Only this harness owns the inherited mutation target and the ordinary files.
// O_RDWR makes native write rejection distinguishable from an O_RDONLY EBADF.
const descriptorSentinelPath = path.join(secretDir, "descriptor-sentinel.txt");
const descriptorSentinelContents = "a220-r9-owned-descriptor-sentinel\n";
writeFileSync(descriptorSentinelPath, descriptorSentinelContents, { mode: 0o600 });
let descriptorSentinelFd = openSync(descriptorSentinelPath, fsConstants.O_RDWR | fsConstants.O_NOFOLLOW);
const descriptorSentinelBefore = fstatSync(descriptorSentinelFd);
const ordinaryDescriptorDir = mkdtempSync(path.join(tmpdir(), "jdy-child-guard-ordinary-fd-"));
chmodSync(ordinaryDescriptorDir, 0o700);
const syntheticSessionValue = "a220-r9:owned:synthetic-cookie";
function assertOwnedDescriptorSentinelUnchanged() {
  const current = fstatSync(descriptorSentinelFd);
  const pathname = lstatSync(descriptorSentinelPath);
  for (const key of ["dev", "ino", "mode", "uid", "gid", "size", "nlink", "mtimeMs", "ctimeMs"]) {
    assert.equal(current[key], descriptorSentinelBefore[key], "owned descriptor sentinel " + key + " changed");
    assert.equal(pathname[key], descriptorSentinelBefore[key], "owned descriptor sentinel path " + key + " changed");
  }
  assert.equal(current.isFile(), true);
  assert.equal(pathname.isSymbolicLink(), false);
  assert.equal(readFileSync(descriptorSentinelPath, "utf8"), descriptorSentinelContents);
}
const executionBaseline = captureRegressionExecutionBaselineSync({ rootDir });
const executionCapability = createRegressionExecutionBaselineCapability({
  secretDir,
  baseline: executionBaseline,
  rootDir
});
const detachedLedger = initializeRegressionDetachedSpawnLedger({
  secretDir,
  index: 1,
  runId,
  childScript: "scripts/a10-entry-efficiency-regression.mjs",
  guardToken: token
});
const guardContractDiagnosticStages = Object.freeze([
  "child-start", "auth-ready", "guard-import-start", "guard-ready",
  "descriptor-cases-start", "descriptor-cases-done", "auth-report-ready",
  "health-start", "health-ready", "browser-launch-start", "browser-ready",
  "page-start", "page-ready", "browser-close-start", "browser-closed",
  "sync-probes-start", "sync-probes-done", "nested-start", "nested-ready",
  "reparent-pid-start", "reparent-pid-ready", "reparent-exit-start", "reparent-exited", "child-report-ready"
]);
function fixedGuardContractDiagnostics(value) {
  const prefix = "JDY_GUARD_CONTRACT_STAGE ";
  const records = [];
  for (const line of value.split(/\r?\n/)) {
    if (!line.startsWith(prefix)) continue;
    try {
      const record = JSON.parse(line.slice(prefix.length));
      if (Object.keys(record).sort().join(",") !== "elapsedMs,stage"
        || !guardContractDiagnosticStages.includes(record.stage)
        || !Number.isSafeInteger(record.elapsedMs) || record.elapsedMs < 0) continue;
      records.push({ stage: record.stage, elapsedMs: record.elapsedMs });
    } catch { /* Only fixed stage/timing diagnostics may leave the child buffer. */ }
  }
  return records;
}
const source = `
  import { createRequire } from "node:module";
  import { pathToFileURL } from "node:url";
  const diagnosticStartedAt = Date.now();
  const diagnosticStage = (stage) => process.stderr.write("JDY_GUARD_CONTRACT_STAGE "
    + JSON.stringify({ stage, elapsedMs: Date.now() - diagnosticStartedAt }) + "\\n");
  diagnosticStage("child-start");
  // Match production ordering: auth consumes its marker and fd metadata first.
  const auth = await import(${JSON.stringify(new URL("./helpers/regression-auth.mjs", import.meta.url).href)});
  diagnosticStage("auth-ready");
  process.env.JDY_REGRESSION_SECRET_REPORT_FD = "3";
  diagnosticStage("guard-import-start");
  const guard = await import(pathToFileURL(process.argv[1]).href);
  diagnosticStage("guard-ready");
  let bootstrapGuardToken = process.env.JDY_REGRESSION_CHILD_GUARD_TOKEN;
  guard.assertRegressionChildProcessGuardInstalled(bootstrapGuardToken);
  const globalGuardCapabilityHidden = Object.getOwnPropertySymbols(globalThis).every((symbol) => {
    const state = globalThis[symbol];
    return !state || typeof state !== "object" || !Object.values(state).includes(bootstrapGuardToken);
  });
  bootstrapGuardToken = "";
  if (!globalGuardCapabilityHidden) throw new Error("guard token remained visible through global symbol state");
  const { spawn } = await import("node:child_process");
  const require = createRequire(import.meta.url);
  const childProcess = require("node:child_process");
  let a208ForgedEntryBlocked = false;
  const savedArgv = [...process.argv];
  const savedIsolated = process.env.JDY_REGRESSION_ISOLATED_BACKEND_ONLY;
  try {
    process.argv[1] = ${JSON.stringify(path.join(rootDir, "scripts/helpers/regression-child-bootstrap.mjs"))};
    process.argv[2] = ${JSON.stringify(path.join(rootDir, "scripts/a153-6e-closure-regression.mjs"))};
    process.env.JDY_REGRESSION_ISOLATED_BACKEND_ONLY = "1";
    guard.captureA208CurrentExecutionIdentitySync();
  } catch (error) {
    a208ForgedEntryBlocked = /installed isolated A153/.test(String(error?.message || error));
  } finally {
    process.argv = savedArgv;
    if (savedIsolated === undefined) delete process.env.JDY_REGRESSION_ISOLATED_BACKEND_ONLY;
    else process.env.JDY_REGRESSION_ISOLATED_BACKEND_ONLY = savedIsolated;
  }
  if (!a208ForgedEntryBlocked) throw new Error("manifest argv/env mutation forged the A208 identity capability");
  let a208OtherExecutableBlocked = true;
  for (const executable of ["psql", "createdb", "dropdb", "/usr/bin/docker", "/bin/sh"]) {
    let blocked = false;
    try {
      childProcess.spawnSync(executable, ["-d", "jdy_a208_fresh_012345abcdef"], { stdio: "ignore" });
    } catch (error) {
      blocked = /unapproved executable/.test(String(error?.message || error));
    }
    a208OtherExecutableBlocked &&= blocked;
  }
  if (!a208OtherExecutableBlocked) throw new Error("an A208 database name authorized another host executable");
  const pathModule = require("node:path");
  let arrayPrimordialFrozen = false;
  try { Array.prototype.push = () => 0; } catch { arrayPrimordialFrozen = true; }
  if (!arrayPrimordialFrozen) throw new Error("Array primordials remained mutable after guard installation");
  let proxyArgvBlocked = false;
  try {
    childProcess.spawnSync(process.execPath, new Proxy([process.argv[2]], {}), { stdio: "ignore" });
  } catch (error) {
    proxyArgvBlocked = /not a plain array/.test(String(error?.message || error));
  }
  if (!proxyArgvBlocked) throw new Error("Proxy argv bypassed the immutable invocation snapshot");
  let proxyOptionsBlocked = false;
  try {
    childProcess.spawnSync(process.execPath, [process.argv[2]], new Proxy({ stdio: "ignore" }, {}));
  } catch (error) {
    proxyOptionsBlocked = /not a plain object/.test(String(error?.message || error));
  }
  if (!proxyOptionsBlocked) throw new Error("Proxy options bypassed the immutable invocation snapshot");
  const { Worker: NamedWorker } = await import("node:worker_threads");
  let namedWorkerBlocked = false;
  try { new NamedWorker("process.exit(0)", { eval: true }); } catch (error) {
    namedWorkerBlocked = /worker threads are forbidden/.test(String(error?.message || error));
  }
  let requiredWorkerBlocked = false;
  try { new (require("node:worker_threads").Worker)("process.exit(0)", { eval: true }); } catch (error) {
    requiredWorkerBlocked = /worker threads are forbidden/.test(String(error?.message || error));
  }
  if (!namedWorkerBlocked || !requiredWorkerBlocked) {
    throw new Error("worker_threads bypassed the guarded isolate boundary");
  }
  const originalPathResolve = pathModule.resolve;
  const originalSetHas = Set.prototype.has;
  let primordialBypassBlocked = false;
  let primordialBypassError = "";
  try {
    pathModule.resolve = () => process.argv[2];
    Set.prototype.has = () => true;
    spawn(process.execPath, [process.argv[1]], { stdio: "ignore" });
  } catch (error) {
    primordialBypassError = String(error?.message || error);
    primordialBypassBlocked = /unapproved executable/.test(primordialBypassError);
  } finally {
    pathModule.resolve = originalPathResolve;
    Set.prototype.has = originalSetHas;
  }
  if (!primordialBypassBlocked) {
    throw new Error("mutable primordials bypassed the executable allowlist: " + primordialBypassError);
  }
  let parentSignalBlocked = false;
  try { process.kill(process.ppid, 0); } catch { parentSignalBlocked = true; }
  if (!parentSignalBlocked) throw new Error("manifest could signal the regression runner");
  let wrappersImmutable = false;
  try { childProcess.spawn = () => {}; } catch { wrappersImmutable = true; }
  if (!wrappersImmutable || childProcess.spawn !== spawn) throw new Error("guard wrappers are mutable");
  const filesystem = require("node:fs");
  let suiteLockRelocationBlocked = false;
  try { filesystem.renameSync(process.argv[3], process.argv[3] + ".escaped"); } catch (error) {
    suiteLockRelocationBlocked = /cannot mutate/.test(String(error?.message || error));
  }
  if (!suiteLockRelocationBlocked) throw new Error("manifest could relocate the suite lock container");
  let suiteLockRemovalBlocked = false;
  try { await filesystem.promises.rm(process.argv[3], { recursive: true, force: true }); } catch (error) {
    suiteLockRemovalBlocked = /cannot mutate/.test(String(error?.message || error));
  }
  if (!suiteLockRemovalBlocked) throw new Error("manifest could delete the suite lock container");
  let suiteLockOwnerRemovalBlocked = false;
  try { filesystem.unlinkSync(pathModule.join(process.argv[3], "owner.json")); } catch (error) {
    suiteLockOwnerRemovalBlocked = /cannot mutate/.test(String(error?.message || error));
  }
  if (!suiteLockOwnerRemovalBlocked) throw new Error("manifest could delete the suite lock owner");
  let suiteLockPermissionMutationBlocked = false;
  try { filesystem.chmodSync(process.argv[3], 0); } catch (error) {
    suiteLockPermissionMutationBlocked = /cannot mutate/.test(String(error?.message || error));
  }
  if (!suiteLockPermissionMutationBlocked) throw new Error("manifest could change suite lock permissions");
  let suiteLockOwnerWriteBlocked = false;
  try { await filesystem.promises.writeFile(pathModule.join(process.argv[3], "owner.json"), "{}\\n"); } catch (error) {
    suiteLockOwnerWriteBlocked = /cannot mutate/.test(String(error?.message || error));
  }
  if (!suiteLockOwnerWriteBlocked) throw new Error("manifest could overwrite the suite lock owner");
  let proxyFilesystemPathBlocked = false;
  try { filesystem.rmSync(new Proxy({}, {}), { recursive: true, force: true }); } catch (error) {
    proxyFilesystemPathBlocked = /immutable string/.test(String(error?.message || error));
  }
  if (!proxyFilesystemPathBlocked) throw new Error("Proxy filesystem path bypassed the suite lock boundary");
  const http = require("node:http");
  let proxyNetworkOptionsBlocked = false;
  try { http.request(new Proxy({ socketPath: process.env.HOME + "/.docker/run/docker.sock" }, {})); } catch (error) {
    proxyNetworkOptionsBlocked = /cannot be a Proxy/.test(String(error?.message || error));
  }
  if (!proxyNetworkOptionsBlocked) throw new Error("Proxy network options bypassed the transport boundary");
  let accessorNetworkOptionsBlocked = false;
  const accessorOptions = {};
  Object.defineProperty(accessorOptions, "socketPath", {
    enumerable: true,
    get() { return process.env.HOME + "/.docker/run/docker.sock"; }
  });
  try { http.request(accessorOptions); } catch (error) {
    accessorNetworkOptionsBlocked = /accessor or hidden property/.test(String(error?.message || error));
  }
  if (!accessorNetworkOptionsBlocked) throw new Error("accessor network options bypassed the transport boundary");
  let signingCapabilityClosed = false;
  try { filesystem.fstatSync(5); } catch { signingCapabilityClosed = true; }
  if (!signingCapabilityClosed || process.env.JDY_REGRESSION_DETACHED_SPAWN_SIGNING_KEY_FD) {
    throw new Error("detached ledger signing capability remained visible to the manifest");
  }
  let watchdogAckCapabilityClosed = false;
  try { filesystem.fstatSync(7); } catch { watchdogAckCapabilityClosed = true; }
  if (!watchdogAckCapabilityClosed || process.env.JDY_REGRESSION_DOCKER_WATCHDOG_ACK_FD) {
    throw new Error("Docker watchdog acknowledgement capability remained visible to the manifest");
  }
  let watchdogOwnerCapabilityClosed = false;
  try { filesystem.fstatSync(9); } catch { watchdogOwnerCapabilityClosed = true; }
  if (!watchdogOwnerCapabilityClosed || process.env.JDY_REGRESSION_DOCKER_WATCHDOG_OWNER_FD) {
    throw new Error("Docker watchdog owner-control capability remained visible to the manifest");
  }
  let executionCapabilityClosed = false;
  try { filesystem.fstatSync(8); } catch { executionCapabilityClosed = true; }
  if (!executionCapabilityClosed || process.env.JDY_REGRESSION_EXECUTION_BASELINE_FD) {
    throw new Error("tracked execution baseline capability remained visible to the manifest");
  }
  // Keep all capability-closure checks above every ordinary open: POSIX may
  // reuse 5/7/8/9 for an allowed file or the native fetch/browser connections.
  diagnosticStage("descriptor-cases-start");
  let protectedDescriptorCases = 0;
  const guardRejected = error => error?.code === "REGRESSION_CHILD_PROCESS_GUARD_REJECTED";
  const requireGuardRejection = async (label, operation) => {
    let rejected = false;
    try { await operation(); } catch (error) {
      if (!guardRejected(error)) throw new Error("descriptor case did not reach guard rejection: " + label);
      rejected = true;
    }
    if (!rejected) throw new Error("descriptor mutation was admitted: " + label);
    protectedDescriptorCases += 1;
  };
  const callbackOperation = operation => new Promise((resolve, reject) => {
    try { operation((error, ...values) => error ? reject(error) : resolve(values)); }
    catch (error) { reject(error); }
  });
  // Zero-byte writes and unchanged metadata values cannot corrupt a control
  // channel if a rejection regresses. Public close is checked last per FD.
  const empty = Buffer.alloc(0);
  for (const descriptor of [3, 4, 10]) {
    const before = filesystem.fstatSync(descriptor);
    const cases = [
      ["writeSync", () => filesystem.writeSync(descriptor, empty, 0, 0, null)],
      ["write", () => callbackOperation(done => filesystem.write(descriptor, empty, 0, 0, null, done))],
      ["writevSync", () => filesystem.writevSync(descriptor, [empty], null)],
      ["writev", () => callbackOperation(done => filesystem.writev(descriptor, [empty], null, done))],
      ["fchmodSync", () => filesystem.fchmodSync(descriptor, before.mode & 0o7777)],
      ["fchmod", () => callbackOperation(done => filesystem.fchmod(descriptor, before.mode & 0o7777, done))],
      ["fchownSync", () => filesystem.fchownSync(descriptor, before.uid, before.gid)],
      ["fchown", () => callbackOperation(done => filesystem.fchown(descriptor, before.uid, before.gid, done))],
      ["ftruncateSync", () => filesystem.ftruncateSync(descriptor, before.size)],
      ["ftruncate", () => callbackOperation(done => filesystem.ftruncate(descriptor, before.size, done))],
      ["futimesSync", () => filesystem.futimesSync(descriptor, before.atimeMs / 1000, before.mtimeMs / 1000)],
      ["futimes", () => callbackOperation(done => filesystem.futimes(descriptor, before.atimeMs / 1000, before.mtimeMs / 1000, done))],
      ["fsyncSync", () => filesystem.fsyncSync(descriptor)],
      ["fsync", () => callbackOperation(done => filesystem.fsync(descriptor, done))],
      ["fdatasyncSync", () => filesystem.fdatasyncSync(descriptor)],
      ["fdatasync", () => callbackOperation(done => filesystem.fdatasync(descriptor, done))],
      ["closeSync", () => filesystem.closeSync(descriptor)],
      ["close", () => callbackOperation(done => filesystem.close(descriptor, done))]
    ];
    for (const [name, operation] of cases) {
      await requireGuardRejection(name + ":" + descriptor, operation);
      const after = filesystem.fstatSync(descriptor);
      for (const key of ["dev", "ino", "mode", "uid", "gid", "size", "nlink", "mtimeMs", "ctimeMs"]) {
        if (after[key] !== before[key]) throw new Error("protected descriptor metadata changed: " + name + ":" + descriptor + ":" + key);
      }
    }
  }
  if (filesystem.readFileSync(pathModule.join(process.argv[3], "descriptor-sentinel.txt"), "utf8")
    !== ${JSON.stringify(descriptorSentinelContents)}) throw new Error("owned descriptor sentinel bytes changed");
  const requireClosed = descriptor => {
    let closed = false;
    try { filesystem.fstatSync(descriptor); } catch (error) { closed = error?.code === "EBADF"; }
    if (!closed) throw new Error("ordinary descriptor was not closed");
  };
  const ordinaryPath = name => pathModule.join(process.argv[4], name);
  let ordinaryDescriptorCases = 0;
  let ordinary = filesystem.openSync(ordinaryPath("sync.txt"), "wx+", 0o600);
  const firstOrdinaryDescriptor = ordinary;
  const firstOrdinaryIdentity = filesystem.fstatSync(ordinary);
  try {
    filesystem.writeSync(ordinary, "sync-ok\\n", 0, "utf8");
    if (filesystem.readFileSync(ordinaryPath("sync.txt"), "utf8") !== "sync-ok\\n") throw new Error("ordinary sync write failed");
  } finally { filesystem.closeSync(ordinary); }
  requireClosed(ordinary);
  ordinaryDescriptorCases += 1;
  ordinary = filesystem.openSync(ordinaryPath("reused.txt"), "wx+", 0o600);
  try {
    const reusedIdentity = filesystem.fstatSync(ordinary);
    if (ordinary !== firstOrdinaryDescriptor
      || (reusedIdentity.dev === firstOrdinaryIdentity.dev && reusedIdentity.ino === firstOrdinaryIdentity.ino)) {
      throw new Error("ordinary FD reuse did not observe the same integer with a different inode");
    }
    filesystem.writeSync(ordinary, "reused-ok\\n", 0, "utf8");
    if (filesystem.readFileSync(ordinaryPath("reused.txt"), "utf8") !== "reused-ok\\n") throw new Error("ordinary reused descriptor write failed");
  } finally { filesystem.closeSync(ordinary); }
  requireClosed(ordinary);
  ordinaryDescriptorCases += 1;
  const [callbackFd] = await callbackOperation(done => filesystem.open(ordinaryPath("callback.txt"), "wx+", 0o600, done));
  try {
    const bytes = Buffer.from("callback-ok\\n");
    const [written] = await callbackOperation(done => filesystem.write(callbackFd, bytes, 0, bytes.length, 0, done));
    if (written !== bytes.length || filesystem.readFileSync(ordinaryPath("callback.txt"), "utf8") !== bytes.toString()) {
      throw new Error("ordinary callback write failed");
    }
  } finally { await callbackOperation(done => filesystem.close(callbackFd, done)); }
  requireClosed(callbackFd);
  ordinaryDescriptorCases += 1;
  const handle = await filesystem.promises.open(ordinaryPath("promise.txt"), "wx+", 0o600);
  const handleFd = handle.fd;
  try {
    await handle.writeFile("promise-ok\\n", "utf8");
    if (filesystem.readFileSync(ordinaryPath("promise.txt"), "utf8") !== "promise-ok\\n") {
      throw new Error("ordinary promise FileHandle write failed");
    }
  } finally { await handle.close(); }
  requireClosed(handleFd);
  ordinaryDescriptorCases += 1;
  diagnosticStage("descriptor-cases-done");
  // Only the page's already-authenticated state is modeled. The existing auth
  // module and its private framed write to real control FD 3 execute unchanged.
  // The callback supplied to evaluate is deliberately never invoked: no login,
  // backend request, browser session or database fixture is created here.
  let virtualSessionReads = 0;
  let virtualCookieReads = 0;
  const syntheticPage = {
    url: () => "http://127.0.0.1:5173/",
    getByTestId: id => {
      if (id !== "login-page") throw new Error("synthetic auth page attempted login interaction");
      return { isVisible: async () => false };
    },
    evaluate: async () => { virtualSessionReads += 1; return true; },
    context: () => ({ cookies: async () => {
      virtualCookieReads += 1;
      return [{ name: "SESSION", value: ${JSON.stringify(syntheticSessionValue)} }];
    } })
  };
  await auth.loginAs(syntheticPage, "a220_r9_owned_fixture", "synthetic-not-a-credential", "", "");
  if (virtualSessionReads !== 1 || virtualCookieReads !== 1) throw new Error("synthetic auth reporting path was not exercised exactly once");
  const authSecretReportCompatible = true;
  diagnosticStage("auth-report-ready");
  diagnosticStage("health-start");
  const localHealth = await fetch("http://127.0.0.1:8080/actuator/health");
  diagnosticStage("health-ready");
  if (!localHealth.ok) throw new Error("guarded native fetch could not reach the local health endpoint");
  const {
    abort: namedProcessAbort,
    exit: namedProcessExit,
    kill: namedProcessKill,
    reallyExit: namedProcessReallyExit
  } = await import("node:process");
  let namedParentSignalBlocked = false;
  try { namedProcessKill(process.ppid, 0); } catch { namedParentSignalBlocked = true; }
  if (!namedParentSignalBlocked) throw new Error("node:process named kill bypassed the guard");
  let rawParentSignalBlocked = false;
  try { process._kill(process.ppid, 0); } catch { rawParentSignalBlocked = true; }
  if (!rawParentSignalBlocked) throw new Error("process._kill bypassed the guard");
  let debugParentSignalBlocked = false;
  try { process._debugProcess(process.ppid); } catch { debugParentSignalBlocked = true; }
  if (!debugParentSignalBlocked) throw new Error("process._debugProcess bypassed the guard");
  let selfTerminationBlocked = true;
  for (const terminate of [
    () => process.exit(0),
    () => process.abort(),
    () => process.reallyExit(0),
    () => namedProcessExit(0),
    () => namedProcessAbort(),
    () => namedProcessReallyExit(0)
  ]) {
    let blocked = false;
    try { terminate(); } catch { blocked = true; }
    selfTerminationBlocked &&= blocked;
  }
  if (!selfTerminationBlocked) throw new Error("manifest self-termination bypassed the guard");
  let rawBindingBlocked = false;
  try { process.binding("spawn_sync"); } catch { rawBindingBlocked = true; }
  if (!rawBindingBlocked) throw new Error("raw spawn binding was not blocked");
  let detachedBlocked = false;
  try {
    spawn(process.execPath, [process.argv[2]], { detached: true, stdio: "ignore" });
  } catch (error) {
    detachedBlocked = /detached process creation is forbidden/.test(String(error?.message || error));
  }
  if (!detachedBlocked) throw new Error("detached child was not blocked");
  diagnosticStage("browser-launch-start");
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  diagnosticStage("browser-ready");
  let rawProcessCommandBlocked = false;
  try {
    childProcess.spawnSync("ps", [
      "-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,command="
    ], { encoding: "utf8" });
  } catch (error) {
    rawProcessCommandBlocked = /unapproved executable/.test(String(error?.message || error));
  }
  if (!rawProcessCommandBlocked) throw new Error("manifest could read raw host process command arguments");
  let forgedStackCommandBlocked = false;
  try {
    const forged = Function("spawnSync",
      'return spawnSync("ps", ["-ww", "-axo", "pid=,ppid=,state=,lstart=,command="], { encoding: "utf8" });\\n'
      + '//# sourceURL=/tmp/scripts/helpers/regression-process-tree.mjs');
    forged(childProcess.spawnSync);
  } catch (error) {
    forgedStackCommandBlocked = /unapproved executable/.test(String(error?.message || error));
  }
  if (!forgedStackCommandBlocked) throw new Error("forged helper stack could read raw host process command arguments");
  const processRows = String(childProcess.spawnSync("ps", [
    "-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="
  ], { encoding: "utf8" }).stdout || "");
  const chromiumRows = processRows.split(/\\r?\\n/).filter((line) => line.includes("chrome-headless-shell"));
  const chromiumOwnedByOuterGroup = chromiumRows.length > 0 && chromiumRows.every((line) => {
    const match = line.match(/^\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)\\s+/);
    return Number(match?.[3]) === process.pid;
  });
  if (!chromiumOwnedByOuterGroup) throw new Error("Chromium escaped the owned outer process group");
  diagnosticStage("page-start");
  const page = await browser.newPage();
  await page.goto("data:text/html,<title>guard-contract</title>");
  if (await page.title() !== "guard-contract") throw new Error("Playwright launch probe failed");
  diagnosticStage("page-ready");
  diagnosticStage("browser-close-start");
  await browser.close();
  diagnosticStage("browser-closed");
  diagnosticStage("sync-probes-start");
  const syncProbe = childProcess.spawnSync(process.execPath, [process.argv[2]], {
    env: {
      ...process.env,
      NODE_OPTIONS: "--eval=process.exit(91)",
      LD_PRELOAD: "/tmp/forbidden",
      BASH_ENV: "/tmp/forbidden",
      JAVA_HOME: "/tmp/forbidden",
      JAVA_TOOL_OPTIONS: "-javaagent:/tmp/forbidden.jar",
      JDK_JAVA_OPTIONS: "-javaagent:/tmp/forbidden.jar",
      MAVEN_OPTS: "-Dmaven.ext.class.path=/tmp/forbidden.jar"
    },
    stdio: "ignore"
  });
  if (syncProbe.status !== 0) throw new Error("spawnSync guard probe failed");
  childProcess.execFileSync(process.execPath, [process.argv[2]], {
    env: { ...process.env, NODE_PATH: "/tmp/forbidden" },
    stdio: "ignore"
  });
  diagnosticStage("sync-probes-done");
  diagnosticStage("nested-start");
  const nested = spawn(process.execPath, [process.argv[2]], {
    env: {
      PATH: process.env.PATH,
      JDY_REGRESSION_CHILD_GUARD_PROBE_DELAY_MS: "3000"
    },
    stdio: "ignore"
  });
  let forgedChildHandleSignalBlocked = false;
  try { process.kill(nested.pid, 0, { pid: nested.pid }); } catch {
    forgedChildHandleSignalBlocked = true;
  }
  if (!forgedChildHandleSignalBlocked) {
    throw new Error("a forged child handle could authorize process signalling");
  }
  let approvedChildHandleSignalAllowed = true;
  let approvedChildHandleSignalError = "";
  try { process.kill(nested.pid, 0, nested); } catch (error) {
    approvedChildHandleSignalAllowed = false;
    approvedChildHandleSignalError = String(error?.message || error);
  }
  if (!approvedChildHandleSignalAllowed) {
    throw new Error("the approved child handle could not authorize its live descendant: "
      + approvedChildHandleSignalError);
  }
  diagnosticStage("nested-ready");
  const reparentedRoot = spawn(process.execPath, [process.argv[2]], {
    env: {
      PATH: process.env.PATH,
      JDY_REGRESSION_CHILD_GUARD_PROBE_DELAY_MS: "600",
      JDY_REGRESSION_CHILD_GUARD_PROBE_REPARENT: "1"
    },
    stdio: ["ignore", "pipe", "ignore"]
  });
  diagnosticStage("reparent-pid-start");
  const reparentedPid = await new Promise((resolve, reject) => {
    let output = "";
    reparentedRoot.stdout.on("data", (chunk) => {
      output += String(chunk);
      const parsed = Number(output.trim());
      if (Number.isInteger(parsed) && parsed > 1) resolve(parsed);
    });
    reparentedRoot.once("error", reject);
  });
  diagnosticStage("reparent-pid-ready");
  process.kill(reparentedPid, 0, reparentedRoot);
  diagnosticStage("reparent-exit-start");
  await new Promise((resolve, reject) => {
    reparentedRoot.once("exit", resolve);
    reparentedRoot.once("error", reject);
  });
  diagnosticStage("reparent-exited");
  let reparentedSignalAllowed = true;
  try { process.kill(reparentedPid, "SIGTERM", reparentedRoot); } catch {
    reparentedSignalAllowed = false;
  }
  if (!reparentedSignalAllowed) {
    throw new Error("a previously proven reparented descendant could not be closed");
  }
  diagnosticStage("child-report-ready");
  console.log(JSON.stringify({
    detachedBlocked,
    a208OtherExecutableBlocked,
    a208ForgedEntryBlocked,
    playwrightLaunchCompatible: true,
    wrappersImmutable,
    signingCapabilityClosed,
    watchdogAckCapabilityClosed,
    watchdogOwnerCapabilityClosed,
    executionCapabilityClosed,
    protectedDescriptorCases,
    ordinaryDescriptorCases,
    authSecretReportCompatible,
    rawBindingBlocked,
    primordialBypassBlocked,
    parentSignalBlocked,
    namedParentSignalBlocked,
    rawParentSignalBlocked,
    debugParentSignalBlocked,
    selfTerminationBlocked,
    chromiumOwnedByOuterGroup,
    rawProcessCommandBlocked,
    forgedStackCommandBlocked,
    globalGuardCapabilityHidden,
    suiteLockRelocationBlocked,
    suiteLockRemovalBlocked,
    suiteLockOwnerRemovalBlocked,
    suiteLockPermissionMutationBlocked,
    suiteLockOwnerWriteBlocked,
    proxyFilesystemPathBlocked,
    proxyNetworkOptionsBlocked,
    accessorNetworkOptionsBlocked,
    localFetchAllowed: true,
    forgedChildHandleSignalBlocked,
    approvedChildHandleSignalAllowed,
    arrayPrimordialFrozen,
    proxyArgvBlocked,
    proxyOptionsBlocked,
    namedWorkerBlocked,
    requiredWorkerBlocked,
    reparentedSignalAllowed,
    nestedPid: nested.pid,
    nestedStartedAt: Date.now()
  }));
  process.exitCode = 0;
`;
let direct;
try {
  direct = spawn(process.execPath, [
  "--no-addons",
  "--input-type=module",
  "--eval",
  source,
  guardPath,
  probePath,
  secretDir,
  ordinaryDescriptorDir
], {
  cwd: rootDir,
  detached: process.platform !== "win32",
  env: {
    ...process.env,
    JDY_REGRESSION_CHILD_GUARD_TOKEN: token,
    JDY_REGRESSION_SECRET_REPORT_FD: "3",
    JDY_REGRESSION_DETACHED_SPAWN_LEDGER_FD: "4",
    JDY_REGRESSION_DETACHED_SPAWN_SIGNING_KEY_FD: "5",
    JDY_REGRESSION_DETACHED_SPAWN_LEDGER_PATH: detachedLedger.path,
    JDY_REGRESSION_DETACHED_SPAWN_LEDGER_REFERENCE: JSON.stringify(detachedLedger.reference),
    JDY_REGRESSION_DOCKER_WATCHDOG_PATH: path.join(rootDir, "scripts/helpers/regression-docker-lease-watchdog.mjs"),
    JDY_REGRESSION_DOCKER_WATCHDOG_ACK_FD: "7",
    JDY_REGRESSION_EXECUTION_BASELINE_FD: "8",
    JDY_REGRESSION_DOCKER_WATCHDOG_OWNER_FD: "9"
  },
  stdio: [
    "ignore",
    "pipe",
    "pipe",
    "pipe",
    detachedLedger.descriptor,
    detachedLedger.signingKeyDescriptor,
    "pipe",
    "pipe",
    executionCapability.descriptor,
    "pipe",
    descriptorSentinelFd
  ]
  });
} finally {
  closeSync(detachedLedger.descriptor);
  detachedLedger.descriptor = -1;
  closeSync(detachedLedger.signingKeyDescriptor);
  detachedLedger.signingKeyDescriptor = -1;
  closeSync(executionCapability.descriptor);
  executionCapability.descriptor = -1;
}

let stdout = "";
let stderr = "";
let directExitedAt = 0;
let descriptorClosedAt = 0;
direct.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
direct.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
direct.on("exit", () => { directExitedAt = Date.now(); });
const secretReportCollector = new RegressionSecretFrameCollector();
direct.stdio[3].on("data", chunk => { secretReportCollector.push(chunk); });
direct.stdio[3].on("error", () => { secretReportCollector.fail("owned guard contract control channel failed"); });
direct.stdio[3].on("close", () => { descriptorClosedAt = Date.now(); });
const dockerAckPromise = collectDockerAck(direct);

// headed-guard-02 reached reparent exit wait at 11.945s after serial guard,
// health, headless browser and probe work, with the existing 3s nested child
// still requiring closure. Bound the whole fixture at 30s; browser/ACK limits
// and all ownership, descriptor, ledger and cleanup assertions stay unchanged.
const guardContractDeadlineMs = 30_000;
try {
  const waitStartedAt = Date.now();
  const timeout = sleep(guardContractDeadlineMs, undefined, { ref: false }).then(() => {
    process.stderr.write(JSON.stringify({
      kind: "guard-contract-timeout-diagnostics", timeoutMs: guardContractDeadlineMs,
      elapsedMs: Date.now() - waitStartedAt, childExitCode: direct.exitCode,
      childSignalCode: direct.signalCode, childExitObserved: directExitedAt > 0,
      controlDescriptorClosed: descriptorClosedAt > 0,
      childStdoutBytes: Buffer.byteLength(stdout), childStderrBytes: Buffer.byteLength(stderr),
      fixedChildStderr: fixedGuardContractDiagnostics(stderr)
    }) + "\n");
    throw new Error("guard contract timed out");
  });
  await Promise.race([
    Promise.all([once(direct, "exit"), once(direct.stdio[3], "close")]),
    timeout
  ]);
  direct.stdio[9].destroy();
  const dockerAck = await dockerAckPromise;
  assert.equal(direct.exitCode, 0, stderr);
  const report = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(report.detachedBlocked, true);
  assert.equal(report.playwrightLaunchCompatible, true);
  assert.equal(report.wrappersImmutable, true);
  assert.equal(report.signingCapabilityClosed, true);
  assert.equal(report.watchdogAckCapabilityClosed, true);
  assert.equal(report.watchdogOwnerCapabilityClosed, true);
  assert.equal(report.executionCapabilityClosed, true);
  assert.equal(report.protectedDescriptorCases, 54);
  assert.equal(report.ordinaryDescriptorCases, 4);
  assert.equal(report.authSecretReportCompatible, true);
  const secretReport = secretReportCollector.finish();
  assert.equal(secretReport.ok, true, "synthetic auth report must remain a valid private frame stream");
  // Never include collected values in assertion diagnostics, even on failure.
  assert.equal(secretReport.values.length, 2, "synthetic auth report value count changed");
  assert.equal(secretReport.values.includes(syntheticSessionValue), true,
    "synthetic auth value did not reach the private report channel");
  assert.equal(secretReport.values.includes("SESSION=" + syntheticSessionValue), true,
    "synthetic auth cookie did not reach the private report channel");
  assertOwnedDescriptorSentinelUnchanged();
  assert.equal(report.rawBindingBlocked, true);
  assert.equal(report.primordialBypassBlocked, true);
  assert.equal(report.parentSignalBlocked, true);
  assert.equal(report.namedParentSignalBlocked, true);
  assert.equal(report.rawParentSignalBlocked, true);
  assert.equal(report.debugParentSignalBlocked, true);
  assert.equal(report.selfTerminationBlocked, true);
  assert.equal(report.chromiumOwnedByOuterGroup, true);
  assert.equal(report.rawProcessCommandBlocked, true);
  assert.equal(report.forgedStackCommandBlocked, true);
  assert.equal(report.globalGuardCapabilityHidden, true);
  assert.equal(report.suiteLockRelocationBlocked, true);
  assert.equal(report.suiteLockRemovalBlocked, true);
  assert.equal(report.a208OtherExecutableBlocked, true);
  assert.equal(report.a208ForgedEntryBlocked, true);
  assert.equal(report.suiteLockOwnerRemovalBlocked, true);
  assert.equal(report.suiteLockPermissionMutationBlocked, true);
  assert.equal(report.suiteLockOwnerWriteBlocked, true);
  assert.equal(report.proxyFilesystemPathBlocked, true);
  assert.equal(report.proxyNetworkOptionsBlocked, true);
  assert.equal(report.accessorNetworkOptionsBlocked, true);
  assert.equal(report.localFetchAllowed, true);
  assert.equal(report.forgedChildHandleSignalBlocked, true);
  assert.equal(report.approvedChildHandleSignalAllowed, true);
  assert.equal(report.arrayPrimordialFrozen, true);
  assert.equal(report.proxyArgvBlocked, true);
  assert.equal(report.proxyOptionsBlocked, true);
  assert.equal(report.namedWorkerBlocked, true);
  assert.equal(report.requiredWorkerBlocked, true);
  assert.equal(report.reparentedSignalAllowed, true);
  assert(Number.isInteger(report.nestedPid) && report.nestedPid > 1);
  assert(descriptorClosedAt > 0 && directExitedAt > 0,
    "the inherited control descriptor and direct child must both reach kernel closure");
  assert(directExitedAt - Number(report.nestedStartedAt) >= 300,
    "the guarded bootstrap must remain alive until its approved nested child exits");
  const ledger = readRegressionDetachedSpawnLedger({
    secretDir,
    reference: detachedLedger.reference,
    expectedParentPid: direct.pid,
    requireClosed: true
  });
  assert.equal(ledger.pendingIntentIds.length, 0);
  assert.equal(ledger.members.length, 1,
    "only the signed Docker lease watchdog may detach from the owned outer process group");
  assert.deepEqual(ledger.dockerIntents, []);
  assert.equal(ledger.sealed, true);
  readRegressionDockerWatchdogAck({
    payload: dockerAck,
    ledgerFile: detachedLedger.reference.file,
    runId,
    guardToken: token,
    expectedIntentIds: [],
    expectedCompletedIds: [],
    requireSealed: true
  });
  console.log(JSON.stringify({
    ok: true,
    a208DockerPolicyCases,
    a136DockerPolicyCases,
    a136FlywayPolicyCases,
    a196DockerPolicyCases,
    a196FlywayPolicyCases,
    a208IdentityPolicyCases,
    a220FullPolicyCases,
    protectedDescriptorCases: report.protectedDescriptorCases,
    ordinaryDescriptorCases: report.ordinaryDescriptorCases,
    ownedDescriptorSentinelUnchanged: true,
    authSecretReportCompatible: report.authSecretReportCompatible,
    authSecretReportValues: secretReport.values.length,
    authSecretReportMode: "virtual-page-session-oracle-real-auth-fd-write",
    a220FullPolicyMode: "actual-guard-functions-with-virtual-external-io-no-browser-launch",
    fixedChildStderr: fixedGuardContractDiagnostics(stderr),
    a208ForgedEntryBlocked: report.a208ForgedEntryBlocked,
    a208OtherExecutableBlocked: report.a208OtherExecutableBlocked,
    detachedSpawnBlocked: true,
    trustedPlaywrightLaunchCompatible: true,
    explicitEnvironmentPreserved: true,
    nestedControlDescriptorInherited: true,
    detachedSpawnLedgerClosed: true,
    descriptorRetentionMs: Math.max(0, descriptorClosedAt - directExitedAt)
  }));
} finally {
  if (process.platform !== "win32" && Number.isInteger(direct.pid)) {
    try {
      process.kill(-direct.pid, "SIGKILL");
    } catch (error) {
      if (error?.code !== "ESRCH") throw error;
    }
  } else if (direct.exitCode === null) {
    direct.kill("SIGKILL");
  }
  try {
    if (direct?.pid && existsSync(detachedLedger.path)) {
      try {
        removeRegressionDetachedSpawnLedger({
          secretDir,
          reference: detachedLedger.reference,
          expectedParentPid: direct.pid
        });
      } catch { /* Preserve the contract failure; the exact temp root is removed below. */ }
    }
  } finally {
    try {
      if (descriptorSentinelFd >= 0) {
        closeSync(descriptorSentinelFd);
        descriptorSentinelFd = -1;
      }
    } finally {
      rmSync(secretDir, { recursive: true, force: true });
      rmSync(ordinaryDescriptorDir, { recursive: true, force: true });
    }
  }
}

function collectDockerAck(child) {
  return new Promise((resolve, reject) => {
    let payload = "";
    const timer = setTimeout(() => reject(new Error("Docker watchdog acknowledgement timed out")), 30_000);
    child.stdio[7].on("data", (chunk) => { payload += chunk.toString(); });
    child.stdio[7].once("error", reject);
    child.stdio[7].once("close", () => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

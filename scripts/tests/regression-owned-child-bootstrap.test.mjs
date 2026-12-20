import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { types } from "node:util";
import { createContext, runInContext, SourceTextModule, SyntheticModule } from "node:vm";
import test from "node:test";

// Production bootstrap and guard code executes in isolated VMs. Process,
// descriptor, network and filesystem calls are memory doubles. In particular,
// these contracts do not establish real OS EOF timing or parent/child death.
const bootstrapSource = readFileSync(new URL("../helpers/regression-child-bootstrap.mjs", import.meta.url), "utf8");
const guardSource = readFileSync(new URL("../helpers/regression-child-process-guard.mjs", import.meta.url), "utf8");
const repo = "/memory/JDY 推理补完", helpers = `${repo}/scripts/helpers`;
const failOwned = () => { throw Object.assign(new Error("OWNED_AUTH_CONTEXT_UNPROVEN"), { code: "OWNED_AUTH_CONTEXT_UNPROVEN" }); };
const unproven = error => error?.code === "OWNED_AUTH_CONTEXT_UNPROVEN";
function synthetic(context, name, values, onEvaluate = () => {}) {
  return new SyntheticModule(Object.keys(values), function () {
    onEvaluate();
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context, identifier: name });
}
const turn = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };

async function bootstrapFixture({ owned = true, marker = "8", prepareFailure = false, revokeAt = null, failAt = null } = {}) {
  const events = [], errors = [], control = { valid: true, authorized: false, started: false };
  const stdin = new EventEmitter();
  stdin.resume = () => { events.push("stdin-resume"); return stdin; };
  let finishInput;
  const inputUnreferenced = new Promise(resolve => { finishInput = resolve; });
  stdin.unref = () => { events.push("stdin-unref"); finishInput(); return stdin; };
  const filenames = { manifest: `${repo}/scripts/a86-other-stock-in-regression.mjs`, auth: `${helpers}/regression-auth.mjs`,
    guard: `${helpers}/regression-child-process-guard.mjs`, watchdog: `${helpers}/regression-parent-watchdog.mjs`,
    fixture: `${helpers}/regression-fixture-ledger.mjs` };
  const process = { argv: ["/memory/node", `${helpers}/regression-child-bootstrap.mjs`,
    filenames.manifest, filenames.auth, filenames.guard, filenames.watchdog, filenames.fixture],
    execPath: "/memory/node", pid: 502, ppid: 401, platform: "darwin", cwd: () => repo, stdin,
    env: { JDY_REGRESSION_PARENT_WATCHDOG_FD: "6", JDY_REGRESSION_CHILD_GUARD_TOKEN: "c".repeat(32) },
    kill: (...args) => events.push(["kill", ...args]) };
  if (marker !== null) process.env.JDY_REGRESSION_EXECUTION_BASELINE_FD = marker;
  let resolveStart, rejectStart;
  const context = createContext({ Buffer, process, console: { error: value => errors.push(String(value)) } });
  const api = {
    async prepareOwnedAuthBootstrap() {
      events.push("prepare"); if (prepareFailure) failOwned();
      if (!owned) return false;
      events.push("private-fd6-unref"); return true;
    },
    waitForOwnedAuthStart() {
      events.push("wait");
      return new Promise((resolve, reject) => { resolveStart = resolve; rejectStart = reject; });
    },
    authorizeOwnedAuthChild() {
      events.push("authorize"); if (!control.valid || !control.started) failOwned(); control.authorized = true;
    },
    assertOwnedAuthLifetime() {
      events.push("lifetime"); if (owned && (!control.valid || !control.authorized)) failOwned(); return owned ? true : null;
    }
  };
  const modules = new Map([
    ["node:url", synthetic(context, "url", { pathToFileURL })],
    ["node:fs", synthetic(context, "fs", { closeSync: fd => events.push(["close", fd]) })],
    ["node:child_process", synthetic(context, "process", { spawn(executable, argv, options) {
      events.push(["spawn", executable, [...argv], JSON.parse(JSON.stringify(options))]);
      return { unref() { events.push("watchdog-unref"); } };
    } })],
    ["./regression-owned-auth-context.mjs", synthetic(context, "owned-context", api)]
  ]);
  for (const [name, filename] of Object.entries(filenames)) {
    if (name === "watchdog") continue;
    const exports = name === "fixture" ? { sealRegressionFixtureLedgerPrivilegedPathApi() { events.push("fixture-seal"); } }
      : name === "guard" ? {
        assertRegressionChildProcessGuardInstalled(token) { events.push("guard-assert"); assert.equal(token, "c".repeat(32)); },
        sealRegressionDetachedSpawnLedger() { events.push("spawn-seal"); }
      } : {};
    modules.set(pathToFileURL(filename).href, synthetic(context, name, exports, () => {
      events.push(`import-${name}`); if (name === revokeAt) control.valid = false;
      if (name === failAt) throw new Error("MEMORY_IMPORT_FAILED");
    }));
  }
  const obtain = name => { assert(modules.has(name), `unexpected bootstrap import ${name}`); return modules.get(name); };
  const module = new SourceTextModule(bootstrapSource, { context, identifier: `${helpers}/regression-child-bootstrap.mjs`,
    initializeImportMeta(meta) { meta.url = pathToFileURL(`${helpers}/regression-child-bootstrap.mjs`).href; },
    importModuleDynamically: async name => {
      const dependency = obtain(name);
      if (dependency.status === "unlinked") await dependency.link(obtain);
      if (dependency.status === "linked") await dependency.evaluate();
      return dependency;
    } });
  await module.link(obtain);
  const evaluated = module.evaluate();
  const outcome = evaluated.then(() => null, error => error);
  await turn();
  return { events, errors, control, stdin, process, outcome,
    start() {
      control.started = true;
      if (owned && resolveStart) resolveStart(); else stdin.emit("data", Buffer.from("start\n"));
    },
    revoke() { control.valid = false; if (rejectStart) { try { failOwned(); } catch (error) { rejectStart(error); } } },
    async finish() {
      await turn(); const error = await outcome;
      if (!error && !owned && control.started) await inputUnreferenced;
      await turn();
    } };
}

test("owned bootstrap preserves absent marker and v1 watchdog dispatch without owned authorization", async () => {
  for (const options of [{ owned: false, marker: null }, { owned: false, marker: "8" }]) {
    const f = await bootstrapFixture(options);
    assert.equal(f.events.filter(event => Array.isArray(event) && event[0] === "spawn").length, 1);
    if (options.marker === null) assert(!f.events.includes("prepare"), "unmarked legacy dispatch must not peek at FD8");
    assert(!f.events.some(event => typeof event === "string" && event.startsWith("import-")));
    f.start(); await f.finish();
    assert.deepEqual(f.events.filter(event => typeof event === "string" && event.startsWith("import-")),
      ["import-fixture", "import-auth", "import-guard", "import-manifest"]);
    assert(!f.events.includes("authorize"));
    assert.deepEqual(f.events.filter(event => Array.isArray(event) && event[0] === "close"), [["close", 6]]);
    f.stdin.emit("end");
    assert(f.events.some(event => Array.isArray(event) && event[0] === "kill" && event[1] === -502 && event[2] === "SIGKILL"));
  }
});

test("owned bootstrap malformed v2 never falls back to watchdog or manifest imports", async () => {
  const f = await bootstrapFixture({ prepareFailure: true }); await f.finish();
  assert(f.events.includes("prepare"));
  assert(!f.events.some(event => Array.isArray(event) && ["spawn", "kill"].includes(event[0])));
  assert(!f.events.some(event => typeof event === "string" && event.startsWith("import-")));
  assert(f.process.exitCode === 1 || unproven(await f.outcome));
});

test("owned bootstrap waits before every import and keeps stdin referenced until manifest completion", async () => {
  const f = await bootstrapFixture();
  assert(f.events.includes("prepare") && f.events.includes("wait"));
  assert(!f.events.includes("stdin-unref"), "a pending Promise cannot keep a real Node child alive");
  assert(!f.events.includes("authorize") && !f.events.includes("import-fixture"));
  f.start(); await f.finish();
  const selected = f.events.filter(event => ["prepare", "wait", "authorize", "import-fixture", "import-auth",
    "import-guard", "guard-assert", "fixture-seal", "import-manifest", "spawn-seal", "stdin-unref"].includes(event));
  assert.deepEqual(selected, ["prepare", "wait", "authorize", "import-fixture", "import-auth", "import-guard",
    "guard-assert", "fixture-seal", "import-manifest", "spawn-seal", "stdin-unref"]);
  assert(!f.events.some(event => Array.isArray(event) && ["spawn", "close", "kill"].includes(event[0])),
    "owned dispatch retains the private FD6 monitor after top-level import returns");
  f.control.valid = false;
  assert.equal(f.process.exitCode, undefined);
});

test("owned bootstrap revocation while waiting rejects without loading credentials or issuing a kill", async () => {
  const f = await bootstrapFixture(); f.revoke(); await f.finish();
  assert.equal(f.process.exitCode, 1);
  assert(!f.events.includes("authorize") && !f.events.includes("import-fixture"));
  assert(!f.events.some(event => Array.isArray(event) && ["spawn", "kill", "close"].includes(event[0])));
});

test("owned bootstrap checks revocation between imports and after manifest resolution while retaining guard seal", async () => {
  const order = ["fixture", "auth", "guard", "manifest"];
  for (const revokeAt of order) {
    const f = await bootstrapFixture({ revokeAt }); f.start(); await f.finish();
    const expected = order.slice(0, order.indexOf(revokeAt) + 1).map(name => `import-${name}`);
    assert.deepEqual(f.events.filter(event => typeof event === "string" && event.startsWith("import-")), expected);
    assert.equal(f.process.exitCode, 1);
    assert.equal(f.events.includes("spawn-seal"), ["guard", "manifest"].includes(revokeAt));
    assert(f.events.includes("stdin-unref"));
  }
});

test("owned bootstrap manifest import failure seals its installed guard and releases only stdin keepalive", async () => {
  const f = await bootstrapFixture({ failAt: "manifest" }); f.start(); await f.finish();
  assert.equal(f.process.exitCode, 1); assert(f.events.includes("spawn-seal"));
  assert(f.events.indexOf("spawn-seal") < f.events.indexOf("stdin-unref"));
  assert(!f.events.some(event => Array.isArray(event) && ["close", "kill", "spawn"].includes(event[0])));
});

function productionFunction(name) {
  const matches = [...guardSource.matchAll(new RegExp(`^(?:export )?function ${name}\\([\\s\\S]*?^\\}`, "gm"))];
  assert.equal(matches.length, 1, `production function ${name} must remain unique`);
  return matches[0][0].replace(/^export /, "");
}
function productionFragment(start, end) {
  const first = guardSource.indexOf(start), last = guardSource.indexOf(end, first + start.length);
  assert(first >= 0 && last > first && guardSource.indexOf(start, first + 1) < 0);
  return guardSource.slice(first, last);
}
function guardFixture(extra = {}) {
  const calls = [], control = { valid: true }, lifetime = () => { calls.push("lifetime"); if (!control.valid) failOwned(); return true; };
  const context = createContext({ Buffer, URL, Request, Headers, TrustedError: Error, TrustedURL: URL,
    regressionDockerOwnership: null,
    trustedString: String, trustedNumber: Number, trustedNumberIsInteger: Number.isInteger,
    trustedReflectApply: Reflect.apply, objectDefineProperty: Object.defineProperty,
    trustedObjectFreeze: Object.freeze, trustedObjectGetPrototypeOf: Object.getPrototypeOf,
    trustedObjectGetOwnPropertyDescriptor: Object.getOwnPropertyDescriptor, trustedObjectEntries: Object.entries,
    trustedObjectFromEntries: Object.fromEntries, trustedObjectHasOwn: Object.hasOwn,
    trustedObjectCreate: Object.create, trustedObjectGetOwnPropertyNames: Object.getOwnPropertyNames,
    trustedObjectGetOwnPropertySymbols: Object.getOwnPropertySymbols, trustedArrayIsArray: Array.isArray,
    trustedArraySlice: Function.call.bind(Array.prototype.slice), trustedArrayPush: Function.call.bind(Array.prototype.push),
    trustedArraySort: Array.prototype.sort, trustedIsProxy: types.isProxy,
    trustedWeakMapGet: Function.call.bind(WeakMap.prototype.get), trustedWeakMapSet: Function.call.bind(WeakMap.prototype.set),
    trustedBufferFrom: Buffer.from, trustedBufferIsBuffer: Buffer.isBuffer,
    trustedBufferToString: Function.call.bind(Buffer.prototype.toString), trustedJsonStringify: JSON.stringify,
    trustedCreateHash: createHash, trustedSign: sign, trustedPathIsAbsolute: path.isAbsolute,
    trustedPathResolve: path.resolve, trustedFileURLToPath: value => new URL(value).pathname,
    trustedUrlHrefGetter: Object.getOwnPropertyDescriptor(URL.prototype, "href").get,
    assertOwnedAuthLifetime: lifetime, syncBuiltinESMExports: () => calls.push("sync-builtins"),
    ...extra });
  runInContext(productionFunction("fail"), context);
  return { calls, control, context, run: source => runInContext(source, context) };
}

function dockerGuardFixture(owned = true) {
  const runtimeRunId = "01234567-89ab-4cde-8fab-0123456789ab", pg = "a".repeat(64), redis = "b".repeat(64);
  const ownership = { targetKind: "a227-03", runtimeRunId, runId: runtimeRunId.replaceAll("-", ""), guardToken: "c".repeat(32),
    daemonId: "12345678-1234-1234-1234-123456789abc", endpointFingerprint: "d".repeat(64), endpoint: {},
    containers: Object.fromEntries([[pg, "postgres", 15432], [redis, "redis", 16379]].map(([id, role, port]) => [id,
      { id, role, port, imageId: `sha256:${"e".repeat(64)}`, startedAt: "2026-10-26T00:00:00Z", serviceShapeSha256: "f".repeat(64) }])) };
  const f = guardFixture({ regressionDockerOwnership: owned ? ownership : null,
    trustedStringTrim: Function.call.bind(String.prototype.trim),
    regressionDockerExecutable: "/Applications/Docker.app/Contents/Resources/bin/docker", regressionDockerHostArgument: "unix:///memory/docker.sock",
    regressionDockerPostgresContainer: "jdy-erp-postgres", regressionDockerRedisContainer: "jdy-erp-redis",
    regressionDockerToolPaths: { psql: "/usr/bin/psql", pg_dump: "/usr/bin/pg_dump", createdb: "/usr/bin/createdb", dropdb: "/usr/bin/dropdb", "redis-cli": "/usr/local/bin/redis-cli" },
    trustedRegExpTest: Function.call.bind(RegExp.prototype.test), trustedRegExpExec: Function.call.bind(RegExp.prototype.exec),
    trustedStringSlice: Function.call.bind(String.prototype.slice), trustedStringReplace: Function.call.bind(String.prototype.replace),
    trustedStringStartsWith: Function.call.bind(String.prototype.startsWith), trustedSetHas: Function.call.bind(Set.prototype.has),
    trustedArrayIncludes: Function.call.bind(Array.prototype.includes), trustedProcessCwd: () => repo,
    playwrightBrowserLaunchIsAllowed: () => false, trustedNodeExecutable: "/memory/node", memoryHelperDirectory: helpers,
    workspaceRoot: repo, trustedPathJoin: path.join, trustedPath: "/usr/bin:/bin", trustedJavaHome: "/memory/java",
    process: { env: { JDY_DATABASE_PASSWORD: "OLD_PRIVATE_PASSWORD", JDY_DB_PASSWORD: "OTHER_PRIVATE_PASSWORD", DOCKER_HOST: "tcp://foreign.invalid" } },
    controlEnvironmentNames: [], injectionEnvironmentNames: [], regressionChildGuardTokenEnvironment: "GUARD_TOKEN",
    regressionDetachedSpawnLedgerFdEnvironment: "LEDGER_FD" });
  f.run(productionFragment("const allowedRedisCommands =", "function normalizedRedisArguments"));
  f.run(["snapshotPlainArray", "normalizedInvocation", "safeRegressionDatabaseName", "normalizedPsqlArguments", "normalizedPgDumpArguments",
    "normalizedCreateDatabaseArguments", "normalizedDropDatabaseArguments", "normalizedRedisArguments", "normalizedDockerInvocation", "invocationPolicy",
    "guardedEnvironment"].map(name => productionFunction(name).replaceAll("import.meta.dirname", "memoryHelperDirectory")).join("\n"));
  return { ...f, ownership, pg, redis };
}

test("owned integration guard accepts exact canonical Docker targets and retains original SQL Redis syntax", () => {
  const sql = ["-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-U", "jdy", "-d", "jdy_erp", "-c", "SELECT 1"];
  const f = dockerGuardFixture(), cli = f.context.regressionDockerExecutable, host = f.context.regressionDockerHostArgument;
  const invoke = (command, args) => f.context.invocationPolicy(command, args, {});
  assert.equal(invoke(cli, ["--host", host, "exec", f.pg, "psql", ...sql]).allowed, true);
  assert.equal(invoke(cli, ["--host", host, "exec", f.redis, "redis-cli", "-n", "0", "--raw", "GET", "memory-key"]).allowed, true);
  for (const [command, args] of [["docker", ["exec", f.pg, "psql", ...sql]], [cli, ["exec", f.pg, "psql", ...sql]],
    [cli, ["--host", "unix:///foreign.sock", "exec", f.pg, "psql", ...sql]], [cli, ["--host", host, "exec", "jdy-erp-postgres", "psql", ...sql]],
    [cli, ["--host", host, "exec", f.redis, "psql", ...sql]], [cli, ["--host", host, "exec", f.pg, "redis-cli", "GET", "key"]],
    [cli, ["--host", host, "exec", f.pg, "psql", ...sql.slice(0, -1), "COPY memory TO PROGRAM 'forbidden'"]],
    [cli, ["--host", host, "exec", f.redis, "redis-cli", "-n", "1", "GET", "key"]],
    [cli, ["--host", host, "exec", f.redis, "redis-cli", "FLUSHALL"]]]) assert.equal(invoke(command, args).allowed, false);
  const legacy = dockerGuardFixture(false);
  assert.equal(legacy.context.invocationPolicy("docker", ["exec", "jdy-erp-postgres", "psql", ...sql], {}).allowed, true);
  assert.equal(legacy.context.invocationPolicy(cli, ["--host", host, "exec", f.pg, "psql", ...sql], {}).allowed, false);
});

test("owned integration guard overwrites inherited service targets and removes old passwords", () => {
  const f = dockerGuardFixture(), env = f.context.guardedEnvironment({ JDY_POSTGRES_CONTAINER: "jdy-erp-postgres", JDY_REDIS_CONTAINER: "jdy-erp-redis", DOCKER_CONTEXT: "foreign" });
  assert.equal(env.JDY_POSTGRES_CONTAINER, f.pg); assert.equal(env.JDY_REDIS_CONTAINER, f.redis);
  assert.equal(env.JDY_DB_URL, "jdbc:postgresql://127.0.0.1:15432/jdy_erp"); assert.equal(env.JDY_REDIS_PORT, "16379");
  assert.equal(env.JDY_POSTGRES_USER, "jdy"); assert.equal(env.JDY_POSTGRES_DATABASE, "jdy_erp"); assert.equal(env.JDY_REDIS_DB, "0");
  for (const key of ["JDY_DATABASE_PASSWORD", "JDY_DB_PASSWORD", "DOCKER_HOST", "DOCKER_CONTEXT"]) assert(!Object.hasOwn(env, key));
  assert.equal(dockerGuardFixture(false).context.guardedEnvironment({}).JDY_DATABASE_PASSWORD, "OTHER_PRIVATE_PASSWORD");
});

test("owned integration guard blocks direct dynamic database TCP ports while allowing owned HTTP", () => {
  for (const owned of [false, true]) {
    const native = [], f = dockerGuardFixture(owned), call = () => { native.push("native-connect"); return {}; };
    class MemorySocket { connect() { return call(); } }
    const netModule = { Socket: MemorySocket, connect: call, createConnection: call }, tlsModule = { connect: call };
    Object.assign(f.context, { netModule, tlsModule, httpModule: { request: call, get: call }, httpsModule: { request: call, get: call }, fetch: call });
    f.run(productionFunction("snapshotPlainRecord") + "\n" + productionFunction("installNetworkBoundary"));
    f.context.installNetworkBoundary();
    netModule.connect(18081, "127.0.0.1"); assert.equal(native.length, 1);
    for (const port of [15432, 16379]) {
      const before = native.length;
      const actions = [() => netModule.connect(port, "127.0.0.1"), () => netModule.createConnection({ port, host: "127.0.0.1" }),
        () => new MemorySocket().connect({ port, host: "127.0.0.1" }), () => tlsModule.connect({ port, host: "127.0.0.1" })];
      for (const action of actions) { if (owned) assert.throws(action, /direct database and Redis TCP/); else action(); }
      assert.equal(native.length - before, owned ? 0 : actions.length);
    }
  }
});

test("owned integration guard reserves signed ledger closure space before a Docker launch", () => {
  const f = dockerGuardFixture(), key = generateKeyPairSync("ed25519"), bytes = [];
  const signer = { sequence: 0, previousHash: "0".repeat(64), privateKey: key.privateKey,
    intentCount: 0, dockerIntentCount: 0, dockerCompletedCount: 0, dockerAbortedCount: 0, spawnedCount: 0, failedCount: 0, sealed: false };
  Object.assign(f.context, { assertControlDescriptorProof() {}, trustedFstatSync: () => ({ size: 1024 * 1024 - 1024 }),
    trustedLedgerWriteSync(fd, payload, offset, length) { bytes.push(Buffer.from(payload.subarray(offset, offset + length))); return length; },
    trustedLedgerFsyncSync() {}, assertCanonicalRegressionDockerEndpointSync() {}, trustedRandomBytes: () => Buffer.alloc(16, 1),
    maximumDockerIntents: 1024, dockerTargetWrapperScript: "reviewed-memory-wrapper" });
  f.run(["canonicalSignedPayload", "canonicalRecord", "appendDetachedSpawnLedgerRecord", "prepareRegressionDockerInvocation"].map(productionFunction).join("\n"));
  const policy = { container: f.pg, tool: "psql", toolPath: "/usr/bin/psql", toolArguments: ["-c", "SELECT 1"], applicationName: "" };
  assert.throws(() => f.context.prepareRegressionDockerInvocation(policy, {}, signer));
  assert.equal(signer.sequence, 0); assert.equal(signer.dockerIntentCount, 0); assert.equal(bytes.length, 0);
  f.context.trustedFstatSync = () => ({ size: 512 });
  const invocation = f.context.prepareRegressionDockerInvocation(policy, {}, signer), record = JSON.parse(Buffer.concat(bytes).toString());
  assert.equal(record.targetKind, "a227-03"); assert.equal(record.runtimeRunId, f.ownership.runtimeRunId);
  assert.equal(record.container, f.pg); assert.equal(record.role, "postgres"); assert.equal(record.port, 15432);
  assert.equal(record.serviceShapeSha256, f.ownership.containers[f.pg].serviceShapeSha256);
  assert.equal(record.applicationName, `jdy_regression_${"01".repeat(16)}`);
  assert.deepEqual(JSON.parse(JSON.stringify(invocation.argv.slice(0, 4))), ["--host", f.context.regressionDockerHostArgument, "exec", f.pg]);
  assert.equal(signer.sequence, 1); assert.equal(signer.dockerIntentCount, 1);
  const tailStart = bytes.length;
  f.context.trustedFstatSync = () => ({ size: 1024 * 1024 - 1400 + bytes.slice(tailStart).reduce((sum, value) => sum + value.length, 0) });
  assert.throws(() => f.context.prepareRegressionDockerInvocation(policy, {}, signer));
  assert.equal(signer.sequence, 1); assert.equal(signer.dockerIntentCount, 1); assert.equal(bytes.length, tailStart);
  f.context.appendDetachedSpawnLedgerRecord({}, signer, { type: "docker-completed", id: record.id });
  f.run(productionFunction("sealDetachedSpawnLedger")); f.context.sealDetachedSpawnLedger({}, signer);
  const tail = Buffer.concat(bytes.slice(tailStart)).toString().trim().split("\n").map(JSON.parse);
  assert.deepEqual(tail.map(value => value.type), ["docker-completed", "seal"]);
  assert.equal(signer.sequence, 3); assert.equal(signer.dockerCompletedCount, 1); assert.equal(signer.sealed, true);
});

test("owned integration watchdog initialization failure preserves pending evidence without a raw owned group kill", () => {
  for (const owned of [true, false]) for (const failAt of ["identity", "ready"]) {
    const ledger = [], killed = [], closed = [], error = new Error(`memory-${failAt}-failure`);
    const ledgerPath = `${repo}/verification/suite/private/001.detached-processes.jsonl`, watchdogPath = `${helpers}/regression-docker-lease-watchdog.mjs`;
    const reference = { device: "7", inode: "8", guardToken: "c".repeat(32), runId: "d".repeat(32), file: "001.detached-processes.jsonl" };
    let descriptor = 10;
    const f = guardFixture({ process: { pid: 502, platform: "darwin", env: {
      JDY_REGRESSION_DETACHED_SPAWN_LEDGER_PATH: ledgerPath, JDY_REGRESSION_DETACHED_SPAWN_LEDGER_REFERENCE: JSON.stringify(reference),
      JDY_REGRESSION_DOCKER_WATCHDOG_PATH: watchdogPath, JDY_REGRESSION_DOCKER_WATCHDOG_ACK_FD: "7", OWNER_FD: "9", GUARD_TOKEN: reference.guardToken } },
      regressionChildGuardTokenEnvironment: "GUARD_TOKEN", regressionDockerWatchdogOwnerFdEnvironment: "OWNER_FD",
      expectedDockerWatchdogPath: watchdogPath, trustedJsonParse: JSON.parse,
      trustedRegExpTest: Function.call.bind(RegExp.prototype.test), trustedPathBasename: path.basename, trustedPathDirname: path.dirname,
      trustedPathJoin: path.join, trustedRealpathSync: value => value, regressionProtectedSuiteLockDir: null,
      fstatSync: () => ({ isSocket: () => true, isFIFO: () => false }),
      captureRegressionDockerOwnershipSync: () => owned ? { version: 2, targetKind: "a227-03" } : { version: 1 },
      trustedRandomBytes: () => Buffer.alloc(16, 1), appendDetachedSpawnLedgerRecord: (proof, signer, record) => ledger.push(record),
      createPrivateUnlinkedDescriptor: () => ++descriptor, trustedNodeExecutable: "/memory/node", workspaceRoot: repo,
      homedir: () => "/memory/home", trustedPath: "/usr/bin:/bin",
      detachedProcessIdentity() { if (failAt === "identity") throw error; return { pid: 700, parentPid: 502, pgid: 700, lstart: "memory", commandFingerprint: "a".repeat(64) }; },
      assertDockerWatchdogReady() { if (failAt === "ready") throw error; },
      trustedProcessRawKill: (...args) => killed.push(args), trustedSignalNumberByName: { SIGKILL: 9 }, closeSync: fd => closed.push(fd) });
    f.run(productionFragment("function startRegressionDockerLeaseWatchdog({", "function normalizedFilesystemPath("));
    assert.throws(() => f.context.startRegressionDockerLeaseWatchdog({ descriptorProof: { detachedLedger: { device: "7", inode: "8" } }, signer: {},
      originalSpawn: () => ({ pid: 700, unref() {} }), originalExecFileSync() { assert.fail("capture mock should not execute"); } }), caught => caught === error);
    assert.deepEqual(killed, owned ? [] : [[-700, 9]]);
    assert.deepEqual(ledger.map(row => row.type), failAt === "identity" ? ["intent"] : ["intent", "spawned"]);
    assert.equal(f.context.regressionDockerOwnership, null, "failed initialization must not publish reusable ownership");
    assert.deepEqual(closed.sort((a, b) => a - b), [7, 9, 11, 12]);
  }
});

test("owned integration guarded spawn failure and manifest signaling never introduce owned SIGKILL", () => {
  for (const owned of [false, true]) {
    const killed = [], raw = [], error = new Error("memory-child-identity-failed"), child = { pid: 700, exitCode: null, kill: signal => killed.push(signal) };
    const f = guardFixture({ regressionDockerOwnership: owned ? { targetKind: "a227-03" } : null,
      descriptorProof: {}, detachedSpawnSigner: {}, approvedPrototypeSpawnDepth: 0, process: { pid: 502 },
      assertControlDescriptorProof() {}, assertExecutionIntegrity() {},
      snapshotSpawnInvocation: (executable, argv, options) => ({ executable, argv, options }),
      invocationPolicy: () => ({ allowed: true, kind: "memory" }), guardedOptions: options => options,
      invocationNeedsSecretReportDescriptor: () => false, originalSpawn: () => child, originalExecFileSync() {},
      guardedChildHandle() { throw error; }, approvedChildOwnsSignalTarget: () => true,
      trustedSignalNumberByName: { SIGTERM: 15, SIGKILL: 9 }, trustedProcessRawKill: (pid, signal) => raw.push([pid, signal]) });
    f.run(productionFragment("  const guardedSpawn = (", "  const guardedSpawnSync = (") + "\nglobalThis.spawnUnderTest = guardedSpawn;");
    assert.throws(() => f.context.spawnUnderTest("/memory/approved", [], {}), observed => observed === error);
    assert.deepEqual(killed, owned ? [] : ["SIGKILL"]); assert.equal(f.context.approvedPrototypeSpawnDepth, 0);
    f.run(productionFragment('  objectDefineProperty(process, "kill", {', '  for (const name of ["_kill", "_debugProcess", "_debugEnd"])'));
    f.context.process.kill(700, "SIGTERM", child); assert.deepEqual(raw, [[700, 15]]);
    if (owned) assert.throws(() => f.context.process.kill(700, "SIGKILL", child), /manifest process signaling is forbidden/);
    else f.context.process.kill(700, "SIGKILL", child);
    assert.deepEqual(raw, owned ? [[700, 15]] : [[700, 15], [700, 9]]);
    f.context.approvedChildOwnsSignalTarget = () => false;
    assert.throws(() => f.context.process.kill(700, "SIGTERM", child), /manifest process signaling is forbidden/);
    assert.equal(raw.length, owned ? 1 : 2);
  }
});

test("owned guard takes sealed baseline once without reading or closing FD8 again and keeps legacy fallback", () => {
  for (const owned of [true, false]) {
    let takes = 0, reads = 0, closes = 0;
    const sealed = Object.freeze({ memoryBaseline: true });
    const f = guardFixture({ process: { env: { JDY_REGRESSION_EXECUTION_BASELINE_FD: "8" } },
      regressionExecutionBaselineFdEnvironment: "JDY_REGRESSION_EXECUTION_BASELINE_FD", workspaceRoot: repo,
      takeExecutionBaselineForGuard() { if (++takes > 1 && owned) failOwned(); return owned ? sealed : null; },
      consumeRegressionExecutionBaselineCapabilitySync(fd, root) { reads++; assert.equal(fd, 8); assert.equal(root, repo); return sealed; },
      closeSync(fd) { assert.equal(fd, 8); closes++; } });
    f.run(productionFunction("captureExecutionBaseline"));
    assert.equal(f.context.captureExecutionBaseline(), sealed);
    assert.equal(takes, 1); assert.equal(reads, owned ? 0 : 1); assert.equal(closes, owned ? 0 : 1);
    if (owned) {
      assert.throws(() => f.context.captureExecutionBaseline());
      assert.equal(reads, 0); assert.equal(closes, 0);
    }
  }
});

test("owned bootstrap rejects nonfixed descriptor markers before preparing or starting legacy dispatch", async () => {
  for (const marker of ["08", "9", "", "8\n"]) {
    const f = await bootstrapFixture({ marker }); await f.finish();
    assert(await f.outcome);
    assert(!f.events.includes("prepare"));
    assert(!f.events.some(event => Array.isArray(event) && event[0] === "spawn"));
    assert(!f.events.some(event => typeof event === "string" && event.startsWith("import-")));
  }
});

test("owned guard rejects new HTTP and fetch requests over reused connections plus every TCP entry", async () => {
  const native = [];
  const record = name => (...args) => { native.push({ name, args }); return { memoryConnection: "already-open" }; };
  class MemorySocket { connect(...args) { return record("socket")(...args); } }
  const httpModule = { request: record("http-request"), get: record("http-get") };
  const httpsModule = { request: record("https-request"), get: record("https-get") };
  const netModule = { Socket: MemorySocket, connect: record("net-connect"), createConnection: record("net-create") };
  const tlsModule = { connect: record("tls") };
  const f = guardFixture({ httpModule, httpsModule, netModule, tlsModule, fetch: record("fetch") });
  f.run(productionFunction("snapshotPlainRecord") + "\n" + productionFunction("installNetworkBoundary"));
  f.context.installNetworkBoundary();
  const heldFetch = f.context.fetch, heldRequest = httpModule.request, agent = { keepAlive: true };
  heldRequest("http://127.0.0.1:18081/api/ping", { agent });
  heldRequest("http://127.0.0.1:18081/api/ping", { agent });
  await heldFetch("http://127.0.0.1:18081/api/ping");
  await heldFetch("http://127.0.0.1:18081/api/ping");
  assert.equal(native.length, 4);
  assert(native.every(row => ["http-request", "fetch"].includes(row.name)), "logical requests need not reconnect");
  // Auth installs its session wrapper after the guard. Its new public function
  // must retain the same latch even if it never reaches Socket.connect.
  f.context.fetch = record("session-fetch");
  const heldSessionFetch = f.context.fetch;
  await heldSessionFetch("http://127.0.0.1:18081/api/ping");
  assert.equal(native.at(-1).name, "session-fetch");
  assert.equal(Object.getOwnPropertyDescriptor(f.context, "fetch").configurable, false);
  f.control.valid = false;
  const before = native.length;
  for (const action of [
    () => heldRequest("http://127.0.0.1:18081/api/ping", { agent }),
    () => httpModule.get("http://127.0.0.1:18081/api/ping", { agent }),
    () => httpsModule.request("https://127.0.0.1:18081/api/ping", { agent }),
    () => httpsModule.get("https://127.0.0.1:18081/api/ping", { agent }),
    () => heldFetch("http://127.0.0.1:18081/api/ping"),
    () => heldSessionFetch("http://127.0.0.1:18081/api/ping"),
    () => f.context.fetch("http://127.0.0.1:18081/api/ping"),
    () => netModule.connect(18081, "127.0.0.1"),
    () => netModule.createConnection({ port: 18081, host: "127.0.0.1" }),
    () => new MemorySocket().connect(18081, "127.0.0.1"),
    () => tlsModule.connect({ port: 18081, host: "127.0.0.1" })
  ]) await assert.rejects(async () => action(), unproven);
  assert.equal(native.length, before, "revoked logical requests cannot reuse a live native connection");
});

test("owned guard network installation leaves legacy fetch identity and reassignment unchanged", () => {
  const originalFetch = () => "legacy", replacementFetch = () => "legacy-session";
  class MemorySocket { connect() {} }
  const f = guardFixture({ assertOwnedAuthLifetime: () => null, fetch: originalFetch,
    httpModule: { request() {}, get() {} }, httpsModule: { request() {}, get() {} },
    netModule: { Socket: MemorySocket, connect() {}, createConnection() {} }, tlsModule: { connect() {} } });
  f.run(productionFunction("installNetworkBoundary")); f.context.installNetworkBoundary();
  assert.equal(f.context.fetch, originalFetch);
  f.context.fetch = replacementFetch; assert.equal(f.context.fetch, replacementFetch);
});

test("owned guard rejects all approved new process entry forms before integrity probes or native launch", () => {
  const native = [], checked = [];
  class MemoryChild { spawn() { native.push("prototype-spawn"); } }
  const childProcess = { ChildProcess: MemoryChild,
    spawn: () => { native.push("spawn"); return { pid: 900, exitCode: null }; },
    spawnSync: () => { native.push("spawnSync"); return { status: 0, signal: null }; },
    execFileSync: () => { native.push("execFileSync"); return Buffer.from("memory"); } };
  const f = guardFixture({ childProcess, process: { env: { JDY_REGRESSION_CHILD_GUARD_TOKEN: "c".repeat(32) } },
    regressionChildGuardTokenEnvironment: "JDY_REGRESSION_CHILD_GUARD_TOKEN", guardStateSymbol: Symbol("memory-guard"),
    captureControlDescriptorProof: () => ({}), captureDetachedSpawnSigner: () => ({}), regressionExecutionBaseline: null,
    captureExecutionBaseline: () => { checked.push("baseline-capture"); return {}; },
    activeDetachedSpawnSeal: null, sealDetachedSpawnLedger() {}, trustedProcessOnce() {},
    assertControlDescriptorProof: () => checked.push("descriptor"),
    assertRegressionExecutionBaselineSync: () => checked.push("integrity"), workspaceRoot: repo,
    activeA208CurrentIdentityCapture: null, createA208CurrentIdentityCapture: () => ({}), a208InvocationProof: {},
    assertTrustedExecutableIdentity() {}, trustedNodeExecutable: "/memory/node", trustedExecutableIdentities: { node: {} },
    startRegressionDockerLeaseWatchdog() {},
    installSuiteLockFilesystemBoundary: () => checked.push("filesystem-install"),
    installNetworkBoundary: () => checked.push("network-install"),
    snapshotSpawnInvocation: (executable, argv, options) => { checked.push("arguments"); return { executable, argv, options }; },
    invocationPolicy: () => ({ allowed: true, kind: "memory" }), guardedOptions: options => options,
    invocationNeedsSecretReportDescriptor: () => false, guardedChildHandle() {}, completeRegressionDockerInvocation() {}
  });
  // Execute the real installation prefix through its public method assignment
  // and network installation. The omitted suffix only seals raw process APIs.
  const fragment = productionFragment("function installGuard() {", "  defineGuardedMethod(workerThreadsModule,");
  f.run(`${productionFunction("defineGuardedMethod")}\n${fragment}\n}\ninstallGuard();`);
  assert.equal(checked.filter(value => value === "baseline-capture").length, 1);
  assert.equal(checked.filter(value => value === "filesystem-install").length, 1);
  assert.equal(checked.filter(value => value === "network-install").length, 1);
  const methods = [childProcess.spawn, childProcess.spawnSync, childProcess.execFileSync];
  for (const method of methods) method("/memory/approved-node", [], {});
  assert.deepEqual(native, ["spawn", "spawnSync", "execFileSync"]);
  f.control.valid = false; const before = checked.length;
  for (const method of methods) assert.throws(() => method("/memory/approved-node", [], {}), unproven);
  assert.throws(() => new childProcess.ChildProcess().spawn({}), unproven);
  assert.equal(native.length, 3); assert.equal(checked.length, before);
});

function filesystemFixture() {
  const native = [];
  class MemoryFileHandle {
    get fd() { return 12; }
    writeFile(...args) { native.push(["handle-write", ...args]); return Promise.resolve(); }
    createWriteStream(...args) { native.push(["handle-stream", ...args]); return {}; }
    close = async () => { native.push(["handle-close"]); };
  }
  const fsModule = Object.fromEntries(["writeFileSync", "unlinkSync", "writeSync", "closeSync", "createWriteStream"]
    .map(name => [name, (...args) => { native.push([name, ...args]); return {}; }]));
  const fsPromisesModule = { async writeFile(...args) { native.push(["promise-write", ...args]); } };
  const f = guardFixture({ fsModule, fsPromisesModule, regressionProtectedSuiteLockDir: `${repo}/verification/suite.lock`,
    protectedFilesystemDescriptorProofs: [], approvedFilesystemFileHandles: new WeakMap(), guardedFileHandlePrototype: null,
    filesystemDescriptorThreatensProtectedState: () => false, filesystemPathUsesDescriptorAlias: () => false,
    filesystemMutationThreatensSuiteLock: () => false, filesystemMutationThreatensTrustedRuntime: () => false,
    normalizedFilesystemPath: value => value });
  f.run(["snapshotPlainRecord", "snapshotFilesystemPath", "assertFilesystemDescriptorAllowed",
    "protectFilesystemFileHandle", "installSuiteLockFilesystemBoundary"].map(productionFunction).join("\n"));
  f.context.installSuiteLockFilesystemBoundary();
  return { ...f, native, fsModule, fsPromisesModule, MemoryFileHandle };
}

test("owned guard refuses external filesystem path descriptor stream and promise operations after revocation", async () => {
  const f = filesystemFixture();
  f.fsModule.writeFileSync("/memory/ordinary-file", "before");
  f.fsModule.writeSync(12, "before");
  await f.fsPromisesModule.writeFile("/memory/ordinary-file", "before");
  const heldWrite = f.fsModule.writeFileSync;
  f.control.valid = false; const before = f.native.length;
  for (const action of [
    () => heldWrite("/memory/ordinary-file", "after"),
    () => f.fsModule.unlinkSync("/memory/ordinary-file"),
    () => f.fsModule.writeSync(12, "after"),
    () => f.fsModule.closeSync(12),
    () => f.fsModule.createWriteStream("/memory/ordinary-file"),
    () => f.fsPromisesModule.writeFile("/memory/ordinary-file", "after")
  ]) await assert.rejects(async () => action(), unproven);
  assert.equal(f.native.length, before);
});

test("owned guard revokes previously opened FileHandle mutations streams and public close", async () => {
  const f = filesystemFixture(), handle = f.context.protectFilesystemFileHandle(new f.MemoryFileHandle());
  await handle.writeFile("before"); handle.createWriteStream();
  const heldWrite = handle.writeFile;
  f.control.valid = false; const before = f.native.length;
  for (const action of [() => handle.writeFile("after"), () => heldWrite.call(handle, "after"),
    () => handle.createWriteStream(), () => handle.close()]) await assert.rejects(async () => action(), unproven);
  assert.equal(f.native.length, before);
});

test("owned guard internal signed seal remains valid and idempotent after public operations are revoked", () => {
  const key = generateKeyPairSync("ed25519"), bytes = [], checked = [];
  const signer = { sequence: 0, previousHash: "0".repeat(64), privateKey: key.privateKey,
    intentCount: 0, dockerIntentCount: 0, dockerCompletedCount: 0, dockerAbortedCount: 0, spawnedCount: 0, failedCount: 0, sealed: false };
  const f = guardFixture({ assertControlDescriptorProof: proof => { assert.equal(proof.memoryProof, true); checked.push("identity"); },
    trustedLedgerWriteSync(fd, payload, offset, length) { assert.equal(fd, 4); bytes.push(Buffer.from(payload.subarray(offset, offset + length))); return length; },
    trustedLedgerFsyncSync(fd) { assert.equal(fd, 4); checked.push("fsync"); }, activeDetachedSpawnSeal: null });
  f.run(["canonicalSignedPayload", "canonicalRecord", "appendDetachedSpawnLedgerRecord", "sealDetachedSpawnLedger",
    "sealRegressionDetachedSpawnLedger"].map(productionFunction).join("\n"));
  const proof = { memoryProof: true };
  f.context.appendDetachedSpawnLedgerRecord(proof, signer, { type: "intent", id: "memory-intent" });
  f.context.activeDetachedSpawnSeal = () => f.context.sealDetachedSpawnLedger(proof, signer);
  f.control.valid = false;
  assert.throws(() => f.context.assertOwnedAuthLifetime(), unproven);
  f.context.sealRegressionDetachedSpawnLedger();
  const count = bytes.length;
  f.context.sealRegressionDetachedSpawnLedger(); assert.equal(bytes.length, count);
  const rows = Buffer.concat(bytes).toString().trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 2); assert.equal(rows[1].type, "seal");
  assert.equal(rows[1].recordCount, 1); assert.equal(rows[1].intentCount, 1); assert.equal(signer.sealed, true);
  const canonical = (row, omitSignature = false) => Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(row)
    .filter(([name]) => !omitSignature || name !== "signature").sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))));
  assert.equal(rows[1].previousHash, createHash("sha256").update(canonical(rows[0])).digest("hex"));
  for (const row of rows) assert(verify(null, canonical(row, true), key.publicKey, Buffer.from(row.signature, "base64")));
  assert.equal(checked.filter(item => item === "fsync").length, 2);
});

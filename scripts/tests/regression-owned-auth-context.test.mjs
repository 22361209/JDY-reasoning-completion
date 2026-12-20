import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import * as crypto from "node:crypto";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { types } from "node:util";
import { createContext, runInContext, SourceTextModule, SyntheticModule } from "node:vm";

// Production modules run in fresh VMs. Only their sources are read from disk;
// every credential, owner receipt, OS observation and HTTP request is doubled.
const authSource = readFileSync(new URL("../helpers/regression-auth.mjs", import.meta.url), "utf8");
const contextSource = readFileSync(new URL("../helpers/regression-owned-auth-context.mjs", import.meta.url), "utf8");
const descriptorSource = readFileSync(new URL("../helpers/regression-owned-runtime-context.mjs", import.meta.url), "utf8");
const integritySource = readFileSync(new URL("../helpers/regression-execution-integrity.mjs", import.meta.url), "utf8");
const processTreeSource = readFileSync(new URL("../helpers/regression-process-tree.mjs", import.meta.url), "utf8");
const bootstrapSource = readFileSync(new URL("../helpers/regression-child-bootstrap.mjs", import.meta.url), "utf8");
const repo = "/memory/JDY 推理补完", runId = "01234567-89ab-4cde-8fab-0123456789ab", suiteId = runId.replaceAll("-", "");
const root = `${repo}/verification/runs/A227-03/${runId}`, scope = "A227-03", script = "scripts/a86-other-stock-in-regression.mjs";
const dockerExecutable = "/Applications/Docker.app/Contents/Resources/bin/docker", dockerHost = "unix:///memory/home/.docker/run/docker.sock";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const copy = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });
const targets = () => ({ runId, suiteRunId: suiteId,
  paths: { runRoot: root, tmpDir: `${root}/tmp`, privateDir: `${root}/private`, artifactsDir: `${root}/artifacts`, suiteLockDir: `${root}/private/suite.lock` },
  apiBase: "http://127.0.0.1:18081", frontendBase: "http://127.0.0.1:15174",
  postgres: { container: "a".repeat(64), host: "127.0.0.1", port: 15432, database: "jdy_erp", user: "jdy", jdbcUrl: "jdbc:postgresql://127.0.0.1:15432/jdy_erp" },
  redis: { container: "b".repeat(64), host: "127.0.0.1", port: 16379, database: 0 } });
function synthetic(context, name, values) {
  return new SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context, identifier: name });
}

async function authFixture({ owned = false, credentials = false, environment = {}, bootstrap = false, suite = true, beforeEvaluate, observe } = {}) {
  const env = { ...environment }, calls = [], control = { valid: true, owned, suite }, fds = new Map(), files = new Map();
  const credentialPath = `${root}/private/suite.lock/private/001.json`;
  const credential = { runId: suiteId, userId: "abababab-abab-4bab-8bab-abababababab", username: "r_full_0123456789abcdef",
    password: "PRIVATE_PASSWORD_FOR_MEMORY_FIXTURE", requestFenceControlToken: "c".repeat(32),
    apiBase: owned ? targets().apiBase : "http://127.0.0.1:8080",
    frontendBase: owned ? targets().frontendBase : "http://127.0.0.1:5173",
    fixtureLedgerReference: { runId: suiteId, file: "001.fixtures.jsonl" },
    fixtureLedgerSigningPrivateKey: "PRIVATE_SIGNING_KEY_MEMORY_FIXTURE_".repeat(3) };
  if (credentials) {
    files.set(credentialPath, { bytes: Buffer.from(JSON.stringify(credential)), dev: 7, ino: 99, uid: 501, mode: 0o100600, nlink: 1 });
    Object.assign(env, { JDY_REGRESSION_RUN_ID: suiteId, JDY_REGRESSION_ADMIN_CREDENTIAL_FILE: credentialPath,
      JDY_REGRESSION_ADMIN_CREDENTIAL_IDENTITY: "7:99" });
  }
  const stat = value => ({ ...value, size: value.bytes.length, isFile: () => true, isSymbolicLink: () => false });
  const fs = { constants, openSync(file, flags) { assert.equal(file, credentialPath); assert(flags & constants.O_NOFOLLOW); fds.set(12, files.get(file)); return 12; },
    lstatSync(file) { if (!files.has(file)) throw failure("ENOENT"); return stat(files.get(file)); },
    fstatSync(fd) { assert(fds.has(fd)); return stat(fds.get(fd)); },
    readFileSync(fd, encoding) { const bytes = fds.get(fd).bytes; return encoding ? bytes.toString() : Buffer.from(bytes); },
    unlinkSync(file) { assert(files.has(file)); files.get(file).nlink--; files.delete(file); },
    closeSync(fd) { assert(fds.has(fd)); fds.delete(fd); calls.push({ op: "credential-close" }); },
    ftruncateSync(fd, size) { fds.get(fd).bytes = Buffer.alloc(size); }, fsyncSync() {},
    writeSync() { throw failure("UNEXPECTED_SECRET_WRITE"); } };
  const context = createContext({ Buffer, URL, Request, Headers, process: { env,
    argv: ["node", bootstrap ? `${repo}/scripts/helpers/regression-child-bootstrap.mjs` : `${repo}/${script}`],
    pid: 502, ppid: 401, getuid: () => 501 },
    AbortSignal: { timeout: () => ({ memoryTimeout: true }) },
    fetch: async (url, options) => { calls.push({ op: "fetch", url, options });
      const status = control.statusFor?.(String(url), options) ?? 200;
      return { ok: status >= 200 && status < 300, status,
      headers: { get: name => name === "set-cookie" ? "SESSION=memory-session; Path=/" : null },
      text: async () => "", json: async () => ({ authenticated: false }) }; } });
  const parse = runInContext("JSON.parse", context), value = parse(JSON.stringify(targets()));
  const getOwned = () => { if (!control.owned) return null; if (!control.valid) throw failure("OWNED_AUTH_CONTEXT_UNPROVEN"); return value; };
  const assertBinding = () => { const value = getOwned(); if (value && !control.suite) throw failure("OWNED_AUTH_SUITE_UNPROVEN"); return value; };
  const modules = new Map([
    ["node:fs", synthetic(context, "fs", fs)], ["node:path", synthetic(context, "path", { default: path })],
    ["node:os", synthetic(context, "os", { homedir: () => "/memory/home" })],
    ["node:crypto", synthetic(context, "crypto", { createHash: crypto.createHash, randomBytes: crypto.randomBytes, randomUUID: crypto.randomUUID })],
    ["node:child_process", synthetic(context, "exec", { execFileSync(command, args, options) {
      calls.push({ op: "exec", command, args: copy(args) }); assert.equal(command, owned ? dockerExecutable : "docker");
      if (owned) assert.deepEqual(copy(args.slice(0, 2)), ["--host", dockerHost]);
      return args.includes("redis-cli") ? (options.encoding ? "0" : Buffer.from("0")) : "null";
    } })],
    ["node:http", synthetic(context, "http", { request() { calls.push({ op: "http" }); throw failure("UNEXPECTED_HTTP_REQUEST"); } })],
    ["./password-hash.mjs", synthetic(context, "password", { encodePassword: () => "memory-password-hash", disabledPasswordHash: "disabled-memory-hash" })],
    ["./regression-secret-channel.mjs", synthetic(context, "secret", { encodeRegressionSecretFrame: () => Buffer.from("memory-frame") })],
    ["./regression-redis-lua.mjs", synthetic(context, "lua", { regressionRedisDeleteOwnedPrimaryLua: "memory-delete", regressionRedisPrimaryOwnerBatchLua: "memory-owner", regressionRedisValueDigestLua: "memory-digest" })],
    ["./regression-fixture-ledger.mjs", synthetic(context, "ledger", { appendRegressionFixturePrepared() {}, appendRegressionFixtureState() {},
      openRegressionFixtureLedgerWriter() { calls.push({ op: "credential-ledger-open" }); return {}; }, readRegressionFixtureLedger() { return {}; } })],
    ["./regression-owned-auth-context.mjs", synthetic(context, "owned-auth", { ownedAuthTargets: getOwned, assertOwnedAuthBinding: assertBinding })],
    ["./regression-docker-lease.mjs", synthetic(context, "docker-constants", {
      regressionDockerExecutable: dockerExecutable, regressionDockerHostArgument: dockerHost })],
  ]);
  const module = new SourceTextModule(authSource, { context, identifier: `${repo}/scripts/helpers/regression-auth.mjs`,
    initializeImportMeta(meta) { meta.dirname = `${repo}/scripts/helpers`; meta.filename = `${repo}/scripts/helpers/regression-auth.mjs`; } });
  await module.link(name => { assert(modules.has(name), `unexpected auth import ${name}`); return modules.get(name); });
  beforeEvaluate?.({ env, files, fds, calls }); observe?.({ env, files, fds, calls });
  await module.evaluate();
  return { api: module.namespace, calls, env, control, credential, files, fds, targets: value,
    fetch: (...args) => context.fetch(...args), evaluate: code => runInContext(code, context) };
}

test("real auth requires standalone credentials and consumes the unchanged legacy private credential schema", async () => {
  const ordinary = await authFixture();
  assert.equal(ordinary.calls.length, 0, "standalone import performs no credential, process or HTTP operation");
  assert.throws(() => ordinary.api.regressionAdminCredentials(), /JDY_REGRESSION_ADMIN_PASSWORD/);
  ordinary.env.JDY_REGRESSION_ADMIN_PASSWORD = "memory-only-test";
  assert.deepEqual(copy(ordinary.api.regressionAdminCredentials()), { username: "admin", password: "memory-only-test" });
  assert.deepEqual(copy(ordinary.api.resolveRegressionRedisTarget()), { container: "jdy-erp-redis", database: 0 });
  await ordinary.api.loginApi("http://127.0.0.1:8080");
  assert.equal(ordinary.calls.at(-1).url, "http://127.0.0.1:8080/api/system/login");
  const suite = await authFixture({ credentials: true });
  assert.deepEqual(copy(suite.api.regressionAdminCredentials()), { username: suite.credential.username, password: suite.credential.password });
  assert.equal(suite.files.size, 0); assert.equal(suite.fds.size, 0);
  for (const name of ["JDY_REGRESSION_RUN_ID", "JDY_REGRESSION_ADMIN_CREDENTIAL_FILE", "JDY_REGRESSION_ADMIN_CREDENTIAL_IDENTITY"]) assert(!Object.hasOwn(suite.env, name));
});

test("real auth requires the owned API origin for every actor including A86's own identity", async () => {
  for (const actor of ["admin", "r_full_0123456789abcdef", "a86_MEMORY_admin", "warehouse-user"]) {
    const f = await authFixture({ owned: true });
    for (const origin of ["http://127.0.0.1:8080", "http://127.0.0.1:15174", "http://localhost:18081", "http://127.0.0.1:18082"]) {
      await assert.rejects(f.api.loginApi(origin, actor, "private-memory-password"));
    }
    assert.equal(f.calls.length, 0);
    await f.api.loginApi(f.targets.apiBase, actor, "private-memory-password");
    assert.equal(f.calls.length, 1); assert.equal(f.calls[0].url, `${f.targets.apiBase}/api/system/login`);
    assert.equal(JSON.parse(f.calls[0].options.body).username, actor);
    assert.equal(f.calls[0].options.redirect, "error");
  }
});

test("real auth rejects foreign browser origins before selectors or logout actions", async () => {
  for (const action of ["login", "logout"]) {
    const f = await authFixture({ owned: true }); let uiCalls = 0;
    f.evaluate('globalThis.URL = class { constructor() { this.origin = "http://127.0.0.1:15174"; } }');
    const page = { url: () => "http://127.0.0.1:5173/", getByTestId() { uiCalls++; throw failure("UI_REACHED"); } };
    const operation = action === "login" ? f.api.loginAs(page, "a86_MEMORY_admin", "private-memory-password") : f.api.logout(page);
    await assert.rejects(operation, error => !String(error).includes("UI_REACHED"));
    assert.equal(uiCalls, 0); assert.equal(f.calls.length, 0);
  }
});

test("real auth fences logout confirmation and public reset cannot target old or foreign origins", async () => {
  const f = await authFixture({ owned: true });
  const identity = { username: "r_fixture_0123456789abcdef", userId: "abababab-abab-4bab-8bab-abababababab", generation: 1 };
  await assert.rejects(f.api.manageRegressionRequestFence("http://127.0.0.1:8080", identity, "OPEN", "c".repeat(32)));
  await assert.rejects(f.api.logoutApiSession("http://127.0.0.1:8080", "SESSION=memory"));
  await assert.rejects(f.api.requestWithRegressionAdminConfirmation("http://127.0.0.1:8080", "/api/document-lifecycle/other-stock-in/void"));
  await assert.rejects(f.api.postPublicPasswordResetRequest("http://127.0.0.1:8080", { username: "a86_MEMORY_admin" }));
  assert.equal(f.calls.length, 0);
});

test("real auth uses exact owned PostgreSQL and Redis targets with fixed database and user", async () => {
  const f = await authFixture({ owned: true });
  assert.deepEqual(copy(f.api.resolveRegressionRedisTarget()), { container: f.targets.redis.container, database: 0 });
  assert.throws(() => f.api.captureUserSessionInvariant("a86_MEMORY_admin"), /requires one persisted user/);
  const pg = f.calls.find(call => call.op === "exec");
  assert.equal(pg.args[3], f.targets.postgres.container); assert.equal(pg.args[4], "psql");
  assert.equal(pg.args[pg.args.indexOf("-U") + 1], "jdy"); assert.equal(pg.args[pg.args.indexOf("-d") + 1], "jdy_erp");
  assert.equal(f.api.readRedisPrimaryOwnerMask(["spring:session:sessions:memory"], "a86_MEMORY_admin"), "0");
  const redis = f.calls.filter(call => call.op === "exec").at(-1);
  assert.deepEqual(redis.args.slice(2, 8), ["exec", f.targets.redis.container, "redis-cli", "-n", "0", "--raw"]);
});

test("real auth rejects PG and Redis environment mixing before a command can run", async () => {
  for (const [key, value, kind] of [["JDY_POSTGRES_CONTAINER", "jdy-erp-postgres", "pg"], ["JDY_POSTGRES_USER", "foreign", "pg"],
    ["JDY_DATABASE_USER", "foreign", "pg"], ["JDY_POSTGRES_DATABASE", "foreign", "pg"],
    ["JDY_DATABASE_PASSWORD", "PRIVATE_SENTINEL", "pg"], ["JDY_DB_PASSWORD", "PRIVATE_SENTINEL", "pg"],
    ["JDY_REDIS_CONTAINER", "jdy-erp-redis", "redis"], ["JDY_REDIS_DB", "1", "redis"]]) {
    const f = await authFixture({ owned: true }); f.env[key] = value;
    assert.throws(() => kind === "pg" ? f.api.captureUserSessionInvariant("a86_MEMORY_admin") : f.api.resolveRegressionRedisTarget());
    assert.equal(f.calls.filter(call => call.op === "exec").length, 0, key);
  }
});

test("real auth cannot fallback to default credentials or origins after owned proof is lost", async () => {
  const f = await authFixture({ owned: true, credentials: true });
  assert.deepEqual(copy(f.api.regressionAdminCredentials()), { username: f.credential.username, password: f.credential.password });
  f.control.valid = false;
  await assert.rejects(f.api.loginApi(f.targets.apiBase, "a86_MEMORY_admin", "private-memory-password"));
  assert.throws(() => f.api.resolveRegressionRedisTarget());
  assert.throws(() => f.api.captureUserSessionInvariant("a86_MEMORY_admin"));
  assert.equal(f.calls.filter(call => ["exec", "fetch", "http"].includes(call.op)).length, 0);
});

test("owned auth refuses foreign credential tuples before opening or unlinking their file", async () => {
  for (const [key, value] of [["JDY_REGRESSION_RUN_ID", "f".repeat(32)],
    ["JDY_REGRESSION_ADMIN_CREDENTIAL_FILE", "/foreign/001.json"],
    ["JDY_REGRESSION_ADMIN_CREDENTIAL_FILE", `${root}/private/suite.lock/private/parent.json`]]) {
    let observed;
    await assert.rejects(authFixture({ owned: true, credentials: true, bootstrap: true,
      beforeEvaluate: ({ env }) => { env[key] = value; }, observe: state => { observed = state; } }));
    assert.equal(observed.files.size, 1); assert.equal(observed.fds.size, 0);
    assert.equal(observed.calls.length, 0, key);
  }
  await assert.rejects(authFixture({ owned: true, bootstrap: true }));
});

test("owned auth explicitly rejects legacy A105 and isolated backend markers", async () => {
  for (const environment of [{ JDY_REGRESSION_OWNED_SMOKE_RUN_ID: "a".repeat(32) }, { JDY_REGRESSION_ISOLATED_BACKEND_ONLY: "1" }]) {
    await assert.rejects(authFixture({ owned: true, environment }));
  }
});

test("installed owned session fetch refuses cross-origin without a request or cookie replay", async () => {
  const f = await authFixture({ owned: true });
  await f.api.installApiSession(f.targets.apiBase, "a86_MEMORY_admin", "private-memory-password");
  const before = f.calls.length;
  for (const target of ["http://127.0.0.1:8080/api/system/session", "http://localhost:18081/api/system/session",
    "https://example.invalid/session"]) {
    await assert.rejects(f.fetch(target));
  }
  assert.equal(f.calls.length, before);
  // Replace only the VM global, never a shared native prototype.
  f.evaluate('globalThis.URL = class { constructor() { this.origin = "http://127.0.0.1:18081"; } }');
  await assert.rejects(f.fetch("http://127.0.0.1:8080/api/system/session"));
  const disguised = new Request("https://example.invalid/session");
  Object.defineProperty(disguised, "url", { value: `${f.targets.apiBase}/api/system/session` });
  await assert.rejects(f.fetch(disguised));
  await assert.rejects(f.fetch({ url: `${f.targets.apiBase}/api/system/session` }));
  assert.equal(f.calls.length, before);
  await f.fetch(`${f.targets.apiBase}/api/system/session`);
  assert.equal(f.calls.length, before + 1); assert.equal(f.calls.at(-1).options.redirect, "error");
});

test("owned session retries one 401 only without a caller cookie and overrides redirect following", async () => {
  const f = await authFixture({ owned: true });
  await f.api.installApiSession(f.targets.apiBase, "a86_MEMORY_admin", "private-memory-password");
  f.control.statusFor = url => url.endsWith("/api/system/login") ? 200 : 401;
  let before = f.calls.length;
  const response = await f.fetch(`${f.targets.apiBase}/api/system/session`, { redirect: "follow" });
  assert.equal(response.status, 401); assert.equal(f.calls.length - before, 3);
  assert.deepEqual(f.calls.slice(before).map(call => new URL(call.url).pathname),
    ["/api/system/session", "/api/system/login", "/api/system/session"]);
  assert(f.calls.slice(before).every(call => call.options.redirect === "error"));
  before = f.calls.length;
  await f.fetch(`${f.targets.apiBase}/api/system/session`, { headers: { Cookie: "SESSION=caller-owned" } });
  assert.equal(f.calls.length - before, 1); assert.equal(f.calls.at(-1).options.headers.get("Cookie"), "SESSION=caller-owned");
  f.control.valid = false; before = f.calls.length;
  await assert.rejects(f.fetch(`${f.targets.apiBase}/api/system/session`)); assert.equal(f.calls.length, before);
  const pinned = await authFixture({ owned: true });
  await pinned.api.installApiSession(pinned.targets.apiBase, "a86_MEMORY_admin", "private-memory-password");
  const mutableUrl = new URL(`${pinned.targets.apiBase}/api/system/session`);
  pinned.control.statusFor = url => {
    if (url.endsWith("/api/system/login")) { mutableUrl.href = "https://example.invalid/session"; return 200; }
    return 401;
  };
  before = pinned.calls.length;
  await pinned.fetch(mutableUrl);
  assert.equal(mutableUrl.origin, "https://example.invalid");
  assert.deepEqual(pinned.calls.slice(before).map(call => call.url), [
    `${pinned.targets.apiBase}/api/system/session`, `${pinned.targets.apiBase}/api/system/login`,
    `${pinned.targets.apiBase}/api/system/session`
  ], "the URL object is pinned to its captured native href before the first request");
});

test("parent core allows auth import before suite publication but cannot authorize its first IO", async () => {
  const f = await authFixture({ owned: true, suite: false });
  await assert.rejects(f.api.loginApi(f.targets.apiBase, "a86_MEMORY_admin", "private-memory-password"));
  assert.throws(() => f.api.resolveRegressionRedisTarget()); assert.equal(f.calls.length, 0);
});

test("owned integration auth exposes only frozen target metadata before suite publication", async () => {
  for (const owned of [false, true]) {
    const f = await authFixture({ owned, suite: false });
    const metadata = f.api.regressionExecutionTargets();
    assert.deepEqual(Object.keys(metadata).sort(), ["apiBase", "artifactsDir", "frontendBase", "owned", "privateDir"]);
    assert.equal(Object.isFrozen(metadata), true);
    assert.equal(metadata.owned, owned);
    assert.equal(metadata.apiBase, owned ? f.targets.apiBase : "http://127.0.0.1:8080");
    assert.equal(metadata.frontendBase, owned ? f.targets.frontendBase : "http://127.0.0.1:5173");
    assert.equal(metadata.artifactsDir, owned ? `${root}/artifacts` : `${repo}/verification`);
    assert.equal(metadata.privateDir, owned ? `${root}/private` : null);
    assert.throws(() => f.api.regressionExecutionTargets({ apiBase: "http://foreign.invalid" }));
    assert.equal(f.calls.length, 0, "metadata performs no SQL, file credential read, or HTTP operation");
    if (owned) {
      assert.throws(() => f.api.executeRegressionSql("SELECT 1"));
      assert.equal(f.calls.length, 0, "SQL must wait for independently published suite ownership");
      f.control.valid = false;
      assert.throws(() => f.api.regressionExecutionTargets());
    }
  }
});

test("owned integration auth SQL bridge accepts one primitive string and uses fixed exact target", async () => {
  const f = await authFixture({ owned: true });
  for (const arguments_ of [[], ["SELECT 1", "extra"], [null], [42], [new String("SELECT 1")], [{ toString() { throw new Error("untrusted conversion"); } }]]) {
    assert.throws(() => f.api.executeRegressionSql(...arguments_));
  }
  assert.equal(f.calls.length, 0);
  f.api.executeRegressionSql("SELECT 1");
  const call = f.calls.at(-1);
  assert.equal(call.command, dockerExecutable);
  assert.deepEqual(call.args.slice(0, 2), ["--host", dockerHost]);
  assert(call.args.includes(f.targets.postgres.container));
  assert(!call.args.includes("jdy-erp-postgres"));
  assert.equal(call.args[call.args.indexOf("-U") + 1], "jdy");
  assert.equal(call.args[call.args.indexOf("-d") + 1], "jdy_erp");
  const count = f.calls.length; f.control.valid = false;
  assert.throws(() => f.api.executeRegressionSql("SELECT 1"));
  assert.equal(f.calls.length, count, "proof loss cannot reach the captured executor");
});

const appSources = [
  "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
  "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
  "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js"
];
const authSources = [
  "scripts/helpers/regression-owned-auth-context.mjs", "scripts/helpers/regression-auth.mjs",
  "scripts/helpers/regression-execution-integrity.mjs", "scripts/helpers/regression-child-bootstrap.mjs",
  "scripts/helpers/regression-child-process-guard.mjs", "scripts/helpers/regression-detached-spawn-ledger.mjs",
  "scripts/helpers/regression-suite-lock.mjs", script
];
const childArguments = ["/memory/node", ...["scripts/helpers/regression-child-bootstrap.mjs", script,
  "scripts/helpers/regression-auth.mjs", "scripts/helpers/regression-child-process-guard.mjs",
  "scripts/helpers/regression-parent-watchdog.mjs", "scripts/helpers/regression-fixture-ledger.mjs"].map(item => `${repo}/${item}`)];

// One shared memory world, two independent module realms: the real parent
// creates the binding that the real child proves after reading the actual v2 FD.
async function contextFixture({ suitePublished = true } = {}) {
  const files = new Map(), calls = [], scopeRoot = `${repo}/verification/runs/${scope}`;
  const suiteRoot = `${root}/private/suite.lock`, ownerPath = `${suiteRoot}/owner.json`;
  let nextInode = 1000, nextFd = 100;
  const control = { rootValid: true, servicesValid: true, runtimeValid: true, onRead: null, onSnapshot: null, snapshots: 0, onProbe: null,
    commandOutput: null, listenerOutput: null, cwdOutput: null };
  function node(bytes = "", patch = {}) {
    return { bytes: Buffer.from(bytes), dev: 7, ino: nextInode++, uid: 501, kind: "file", mode: 0o100600,
      nlink: 1, mtimeMs: 1, ctimeMs: 1, ...patch };
  }
  function put(file, value, patch = {}) {
    const existing = files.get(file);
    if (existing) Object.assign(existing, { bytes: Buffer.from(value) }, patch);
    else files.set(file, node(value, patch));
    return files.get(file);
  }
  function directories(file) {
    let at = "/";
    for (const part of file.slice(1).split("/")) {
      at = path.join(at, part);
      if (!files.has(at)) put(at, "", { kind: "directory", mode: 0o40700 });
    }
  }
  const identity = file => { const value = files.get(file); return { device: value.dev, inode: value.ino, uid: value.uid,
    kind: value.kind === "directory" ? "directory" : "file" }; };
  const writeJson = (file, value) => put(file, JSON.stringify(value) + "\n");
  const readJson = file => JSON.parse(files.get(file).bytes.toString());
  for (const name of ["private", "tmp", "build", "vite-cache"]) directories(`${root}/${name}`);
  for (const relative of new Set([...appSources, ...authSources])) {
    directories(path.dirname(`${repo}/${relative}`));
    const actual = new Map([["scripts/helpers/regression-owned-auth-context.mjs", contextSource],
      ["scripts/helpers/regression-auth.mjs", authSource], ["scripts/helpers/regression-execution-integrity.mjs", integritySource],
      ["scripts/helpers/regression-owned-runtime-context.mjs", descriptorSource],
      ["scripts/helpers/regression-process-tree.mjs", processTreeSource],
      ["scripts/helpers/regression-child-bootstrap.mjs", bootstrapSource]]).get(relative);
    put(`${repo}/${relative}`, actual ?? `memory source for ${relative}\n`, { mode: 0o100644 });
  }
  const lstart = "Mon Oct 26 10:00:00 2026";
  const parentObservation = { pid: 401, parentPid: 100, pgid: 401, lstart, state: "S", comm: "/memory/node",
    command: `/memory/node ${repo}/scripts/run-regression-tier.mjs smoke --only A86`, cwd: repo };
  const childObservation = { pid: 502, parentPid: 401, pgid: 502, lstart, state: "S", comm: "/memory/node",
    command: [childArguments[0], "--no-addons", ...childArguments.slice(1)].join(" "), cwd: repo };
  const observations = new Map([[401, parentObservation], [502, childObservation]]);
  const listeners = new Map();
  for (const [index, role] of ["backend", "frontend"].entries()) {
    const groupId = 601 + index, listenerPid = 701 + index, nonce = String(index + 1).repeat(32);
    observations.set(groupId, { pid: groupId, parentPid: 401, pgid: groupId, lstart, state: "S", comm: "/memory/python3",
      command: `/memory/python3 -B ${repo}/scripts/isolated-app-process.py _owned-supervise ${role} ${runId} ${nonce}`, cwd: `${repo}/${role}` });
    observations.set(listenerPid, { pid: listenerPid, parentPid: groupId, pgid: groupId, lstart, state: "S",
      comm: role === "backend" ? "/memory/java" : "/memory/node", command: `memory ${role} application`, cwd: `${repo}/${role}` });
    const port = role === "backend" ? 18081 : 15174;
    listeners.set(port, [{ pid: listenerPid, address: `127.0.0.1:${port}` }]);
  }
  const processLedgerRow = processId => {
    const row = observations.get(processId);
    return { pid: row.pid, parentPidAtProof: row.parentPid, pgidAtProof: row.pgid, lstart: row.lstart,
      commandFingerprint: hash(row.comm), proof: row.pid === row.pgid ? "root" : "descendant" };
  };
  const parentProof = { pid: 401, parentPid: 100, pgid: 401, lstart, commandFingerprint: hash(parentObservation.comm) };
  put(`${scopeRoot}/run-intents.ndjson`, ""); put(`${scopeRoot}/active-run.json`, "");
  const lease = { status: "CREATED", token: "fedcba98-7654-4abc-8def-fedcba987654", runId, scope,
    owner: parentProof, identity: identity(`${scopeRoot}/active-run.json`), rootIdentity: identity(scopeRoot),
    journalIdentity: identity(`${scopeRoot}/run-intents.ndjson`) };
  const descriptor = { version: 1, kind: "jdy-regression-owned-http-ui", taskId: scope, runId,
    ports: { api: 18081, frontend: 15174, postgres: 15432, redis: 16379 },
    containers: { postgres: "a".repeat(64), redis: "b".repeat(64) } };
  const state = { version: 1, scope, owner: scope, runId, root, rootIdentity: identity(root), parent: parentProof, lease,
    ownedApplications: { version: 1, scope, runId, descriptor, backendFingerprint: "d".repeat(64),
      sourceBinding: appSources.map(relative => ({ path: relative, sha256: hash(files.get(`${repo}/${relative}`).bytes) })) },
    ownedRuntimeServices: { version: 1, scope, runId, phase: "READY", docker: {
      daemonId: "12345678-1234-1234-1234-123456789abc",
      endpoint: { executable: { device: "7", inode: "22", size: 100, sha256: "a".repeat(64) }, socket: { device: "7", inode: "23" } }
    } },
    resources: [
      ...["private", "tmp", "build", "vite-cache"].map(relative => ({ kind: "tree", relative, scope, owner: runId,
        status: "CREATED", identity: identity(`${root}/${relative}`) })),
      ...["backend", "frontend"].map((role, index) => ({ kind: "process", relative: `application-${role}`, role, scope,
        owner: runId, status: "CREATED", launchIntent: true, nonce: String(index + 1).repeat(32),
        launchPayloadSha256: String(index + 1).repeat(64), groupId: 601 + index,
        supervisorIdentity: { cwd: `${repo}/${role}`, commandFingerprint: hash(observations.get(601 + index).command) },
        ledger: [processLedgerRow(601 + index), processLedgerRow(701 + index)] })),
      ...["postgres", "redis"].map((role, index) => {
        const image = `sha256:${String(index + 1).repeat(64)}`, name = `jdy-a22703-${runId}-${role}`;
        const environmentSha256 = String(index + 3).repeat(64);
        return { kind: "container", role, scope, owner: runId, relative: `runtime-${role}`, name,
          imageReference: `docker.io/library/${role === "postgres" ? "postgres:16" : "redis:7"}`, image,
          startedAt: "2026-10-26T00:01:00Z", environmentSha256,
          status: "CREATED", pending: null, id: descriptor.containers[role], port: descriptor.ports[role],
          createdSnapshot: { id: descriptor.containers[role], name: `/${name}`, created: "2026-10-26T00:00:00Z", image,
            config: { image, environmentSha256, labels: { "jdy.regression.scope": scope, "jdy.regression.run": runId, "jdy.regression.role": role } },
            host: { NetworkMode: "bridge", Privileged: false }, mounts: [] } };
      })
    ] };
  const journal = [{ event: "created", runId, scope, rootIdentity: state.rootIdentity },
    { event: "lease-created", ...lease }];
  const live = { token: lease.token, runId, owner: parentProof, scope, journalIdentity: lease.journalIdentity };
  writeJson(`${root}/resources.json`, state); writeJson(`${scopeRoot}/active-run.json`, live);
  const writeJournal = rows => put(`${scopeRoot}/run-intents.ndjson`, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  writeJournal(journal);
  const keyPair = crypto.generateKeyPairSync("ed25519"), publicKey = keyPair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const header = { type: "header", version: 1, runId: suiteId, childScript: script, guardToken: "c".repeat(32), signingPublicKey: publicKey };
  function signedHeader(value = header) {
    const payload = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "signature").sort(([a], [b]) => a.localeCompare(b)));
    return { ...payload, signature: crypto.sign(null, Buffer.from(JSON.stringify(payload)), keyPair.privateKey).toString("base64") };
  }
  const ledgerPath = `${suiteRoot}/private/001.detached-processes.jsonl`;
  const owner = { acquiredAt: "2026-10-26T10:00:00.000Z", artifactBaseline: null, childDetachedSpawnLedger: null,
    childPid: 502, childProcessFingerprint: hash(`${lstart} ${childObservation.command}`), childProcessGuardToken: header.guardToken,
    childProcessLedger: [{ pid: 502, parentPidAtProof: 401, pgidAtProof: 502, lstart,
      commandFingerprint: hash(childObservation.command), proof: "root" }], diagnosticError: "", childScript: script,
    executionBaseline: null, latestPublication: null, ownerRevision: 1,
    parentProcessFingerprint: hash(`${lstart} ${parentObservation.command}`), pid: 401,
    requestFenceControlDigest: "e".repeat(64), requestFenceGeneration: 0, runId: suiteId,
    secretDir: `${suiteRoot}/private`, state: "running-child", tier: "smoke", updatedAt: "2026-10-26T10:00:01.000Z",
    userId: "abababab-abab-4bab-8bab-abababababab", username: "r_full_0123456789abcdef" };
  function publishSuite() {
    directories(`${suiteRoot}/private`); put(ledgerPath, JSON.stringify(signedHeader()) + "\n");
    const info = identity(ledgerPath);
    owner.childDetachedSpawnLedger = { childScript: script, device: String(info.device), file: path.basename(ledgerPath),
      guardToken: header.guardToken, inode: String(info.inode), runId: suiteId, signingPublicKey: publicKey };
    writeJson(ownerPath, owner);
  }
  if (suitePublished) publishSuite();
  const brands = new WeakSet();
  class RunResources {
    constructor() { this.scope = scope; this.state = state; brands.add(this); }
    assertRoot() { calls.push({ op: "root" }); if (!brands.has(this) || !control.rootValid) throw failure("UNBRANDED_ROOT"); }
    static load() { throw failure("CHILD_MUST_NOT_LOAD_OR_RECOVER"); }
  }
  const run = new RunResources();
  function executionBaseline() {
    const entries = authSources.map(relative => {
      const value = files.get(`${repo}/${relative}`);
      return { path: relative, gitMode: "100644", gitObject: "1".repeat(40), device: String(value.dev), inode: String(value.ino),
        mode: value.mode & 0o777, size: value.bytes.length, sha256: hash(value.bytes) };
    }).sort((a, b) => a.path.localeCompare(b.path));
    const head = "2".repeat(40), rosterSha256 = "3".repeat(64);
    return { version: 1, head, strictClean: false, rosterSha256, totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0),
      entries, rootDigest: hash(JSON.stringify({ head, rosterSha256, entries })) };
  }
  class Stats {
    constructor(value) { Object.assign(this, value, { size: value.bytes.length }); }
    isFile() { return this.kind === "file"; }
    isDirectory() { return this.kind === "directory"; }
    isSymbolicLink() { return this.kind === "symlink"; }
    isFIFO() { return this.kind === "pipe"; }
    isSocket() { return this.kind === "socket"; }
  }
  async function realm(side, frame = null, processPatch = {}) {
    const fds = new Map(), streams = new Map(), processId = side === "parent" ? 401 : 502;
    class MemorySocket extends Readable {
      constructor(options) {
        super(); this.fd = options.fd; streams.set(this.fd, this);
        calls.push({ op: "control-stream", side, options: copy(options) });
      }
      _read() {}
      unref() { calls.push({ op: "control-unref", side, fd: this.fd }); return this; }
    }
    // Real Readable state/getters and EventEmitter listener operations, with no
    // kernel handle. This proves observed-event behavior, not real OS EOF.
    const stdin = new MemorySocket({ fd: 0, readable: true, writable: false });
    calls.pop();
    if (side === "child") {
      for (const fd of [0, 6]) fds.set(fd, { node: node("", { kind: "pipe", mode: 0o10600 }), offset: 0, closed: false });
      fds.set(4, { node: files.get(ledgerPath), offset: 0, closed: false, writeOnly: true });
      fds.set(8, { node: node(JSON.stringify(frame) + "\n", { nlink: 0 }), offset: 0, closed: false });
    }
    const fileNode = file => { if (!files.has(file)) throw failure("ENOENT"); return files.get(file); };
    const fdNode = fd => { const value = fds.get(fd); if (!value || value.closed) throw failure("EBADF"); return value; };
    const fs = { constants, Stats,
      lstatSync(file) { calls.push({ op: "lstat", side, file }); return new Stats(fileNode(file)); },
      fstatSync(fd) { calls.push({ op: "fstat", side, fd }); return new Stats(fdNode(fd).node); },
      openSync(file, flags) { assert(flags & constants.O_NOFOLLOW); const fd = nextFd++;
        fds.set(fd, { node: fileNode(file), offset: 0, closed: false }); calls.push({ op: "open", side, file, fd }); return fd; },
      closeSync(fd) { fdNode(fd).closed = true; calls.push({ op: "close", side, fd }); },
      readSync(fd, buffer, offset, length, position) {
        const value = fdNode(fd); assert(!value.writeOnly, "FD4 must never be read");
        const start = position == null ? value.offset : position;
        const count = Math.max(0, Math.min(length, value.node.bytes.length - start));
        value.node.bytes.copy(buffer, offset, start, start + count);
        if (position == null) value.offset += count;
        calls.push({ op: "read", side, fd, position }); control.onRead?.(value.node, fd, side); return count;
      },
      readFileSync(file, encoding) { const value = typeof file === "number" ? fdNode(file) : { node: fileNode(file), offset: 0 };
        const bytes = value.node.bytes.subarray(value.offset); value.offset = value.node.bytes.length;
        return encoding ? bytes.toString() : Buffer.from(bytes); },
      fsyncSync() { throw failure("UNEXPECTED_MUTATION"); }, readdirSync() { throw failure("UNEXPECTED_DIRECTORY_SCAN"); },
      renameSync() { throw failure("UNEXPECTED_MUTATION"); }, unlinkSync() { throw failure("UNEXPECTED_MUTATION"); },
      writeFileSync() { throw failure("UNEXPECTED_MUTATION"); }
    };
    const execFileSync = (executable, args, options) => {
      calls.push({ op: "probe", side, executable, args: copy(args) });
      control.onProbe?.(executable, side);
      assert.equal(options.env.LANG, "en_US.UTF-8"); assert.equal(options.env.LC_ALL, "en_US.UTF-8");
      if (executable === "/bin/ps" && args.includes("-axo")) {
        assert.deepEqual(copy(args), ["-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="]);
        control.onSnapshot?.(++control.snapshots);
        return [...observations.values()].map(row => `${row.pid} ${row.parentPid} ${row.pgid} ${row.state} ${row.lstart} ${row.comm}`).join("\n") + "\n";
      }
      if (executable === "/bin/ps" && args.at(-1) === "pid=,command=") {
        assert.deepEqual(copy(args), ["-ww", "-p", "601,602", "-o", "pid=,command="]);
        return control.commandOutput ?? [601, 602].filter(processId => observations.has(processId))
          .map(processId => `${processId} ${observations.get(processId).command}\n`).join("");
      }
      if (executable === "/usr/sbin/lsof" && args[0] === "-nP") {
        assert.deepEqual(copy(args), ["-nP", "-iTCP:18081", "-iTCP:15174", "-sTCP:LISTEN", "-Fpfn"]);
        const grouped = new Map(); let descriptorNumber = 20;
        for (const port of [18081, 15174]) for (const row of listeners.get(port) ?? []) {
          if (!grouped.has(row.pid)) grouped.set(row.pid, []);
          grouped.get(row.pid).push(`f${descriptorNumber++}\nn${row.address}\n`);
        }
        return control.listenerOutput ?? [...grouped].map(([processId, records]) => `p${processId}\n${records.join("")}`).join("");
      }
      if (executable === "/usr/sbin/lsof" && args.at(-1) === "-Fpfn") {
        const processes = args[2].split(",").map(Number);
        assert.deepEqual(copy(args), ["-a", "-p", [...new Set(processes)].sort((a, b) => a - b).join(","), "-d", "cwd", "-Fpfn"]);
        return control.cwdOutput ?? processes.filter(processId => observations.has(processId))
          .map(processId => `p${processId}\nfcwd\nn${observations.get(processId).cwd}\n`).join("");
      }
      const observed = observations.get(Number(args[args.indexOf("-p") + 1]));
      if (!observed) throw failure("PROCESS_ABSENT");
      if (executable === "/usr/sbin/lsof") {
        assert.deepEqual(copy(args), ["-a", "-p", String(observed.pid), "-d", "cwd", "-Fn"]);
        return `p${observed.pid}\nn${observed.cwd}\n`;
      }
      assert.equal(executable, "/bin/ps");
      if (args.includes("lstart=")) {
        assert.deepEqual(copy(args), ["-p", String(observed.pid), "-o", "lstart=", "-o", "command="]);
        return `${observed.lstart} ${observed.command}\n`;
      }
      const format = args.at(-1); assert(["pid=,ppid=,pgid=,state=,lstart=,comm=", "pid=,ppid=,pgid=,state=,lstart=,command="].includes(format));
      return `${observed.pid} ${observed.parentPid} ${observed.pgid} ${observed.state} ${observed.lstart} ${format.endsWith("comm=") ? observed.comm : observed.command}\n`;
    };
    const process = { pid: processId, ppid: side === "parent" ? 100 : 401, getuid: () => 501, platform: "darwin",
      kill: (...args) => calls.push({ op: "unexpected-kill", side, args }),
      execPath: "/memory/node", execArgv: side === "parent" ? [] : ["--no-addons"],
      argv: side === "parent" ? ["/memory/node", `${repo}/scripts/run-regression-tier.mjs`] : [...childArguments],
      cwd: () => repo, stdin, env: side === "child" ? {
        JDY_REGRESSION_EXECUTION_BASELINE_FD: "8", JDY_REGRESSION_PARENT_WATCHDOG_FD: "6"
      } : {}, ...processPatch };
    const clock = { now: 0, error: null };
    const context = createContext({ Buffer, process,
      performance: { now() { if (clock.error) throw clock.error; return clock.now++; } },
      console: { error: error => calls.push({ op: "bootstrap-error", side, error: String(error) }) } });
    const builtins = new Map([
      ["node:fs", synthetic(context, "fs", fs)], ["node:child_process", synthetic(context, "process", { execFileSync,
        spawn: () => { throw failure("UNEXPECTED_REAL_BOOTSTRAP_WATCHDOG"); } })],
      ["node:net", synthetic(context, "net", { Socket: MemorySocket })],
      ["node:stream", synthetic(context, "stream", { Readable })],
      ["node:events", synthetic(context, "events", { EventEmitter })],
      ["node:path", synthetic(context, "path", { default: path })], ["node:url", synthetic(context, "url", { fileURLToPath, pathToFileURL })],
      ["node:util", synthetic(context, "util", { types })], ["node:os", synthetic(context, "os", { homedir: () => "/memory/home" })],
      ["node:crypto", synthetic(context, "crypto", { createHash: crypto.createHash, randomBytes: crypto.randomBytes,
        createPublicKey: crypto.createPublicKey, verify: crypto.verify })],
      ["./layered-regression-resources.mjs", synthetic(context, "resources", { RunResources, repoRoot: repo })],
      ["./layered-regression-postgres.mjs", synthetic(context, "services", { assertOwnedServiceCaller(value) {
        calls.push({ op: "services", side }); assert.equal(value, run); if (!control.servicesValid) throw failure("SERVICES_UNPROVEN");
      } })],
      ["./regression-owned-runtime.mjs", synthetic(context, "runtime", { async verifyOwnedRuntime(value) {
        calls.push({ op: "runtime", side }); assert.equal(value, run); if (!control.runtimeValid) throw failure("RUNTIME_UNPROVEN");
      } })]
    ]);
    const modules = new Map(), sourceByName = new Map([
      ["./regression-owned-auth-context.mjs", contextSource], ["./regression-owned-runtime-context.mjs", descriptorSource],
      ["./regression-execution-integrity.mjs", integritySource], ["./regression-process-tree.mjs", processTreeSource],
      ["./regression-child-bootstrap.mjs", bootstrapSource]
    ]);
    for (const [relative, exports] of [
      ["scripts/helpers/regression-fixture-ledger.mjs", { sealRegressionFixtureLedgerPrivilegedPathApi() {} }],
      ["scripts/helpers/regression-auth.mjs", {}],
      ["scripts/helpers/regression-child-process-guard.mjs", {
        assertRegressionChildProcessGuardInstalled() {},
        sealRegressionDetachedSpawnLedger: () => calls.push({ op: "bootstrap-seal", side })
      }], [script, {}]
    ]) {
      const url = pathToFileURL(`${repo}/${relative}`).href;
      builtins.set(url, new SyntheticModule(Object.keys(exports), function () {
        calls.push({ op: "bootstrap-import", side, relative });
        for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
      }, { context, identifier: url }));
    }
    const obtain = name => {
      if (builtins.has(name)) return builtins.get(name);
      if (modules.has(name)) return modules.get(name);
      assert(sourceByName.has(name), `unexpected context import ${name}`);
      const filename = `${repo}/scripts/helpers/${name.slice(2)}`;
      const module = new SourceTextModule(sourceByName.get(name), { context, identifier: filename,
        initializeImportMeta(meta) { meta.filename = filename; meta.dirname = path.dirname(filename); meta.url = pathToFileURL(filename).href; },
        importModuleDynamically: async dependency => {
          const imported = obtain(dependency);
          if (imported.status === "unlinked") await imported.link(obtain);
          if (imported.status === "linked") await imported.evaluate();
          return imported;
        } });
      modules.set(name, module); return module;
    };
    const module = obtain("./regression-owned-auth-context.mjs");
    await module.link(obtain); await module.evaluate();
    return { api: module.namespace, fds, stdin, streams, process, clock, evaluate: text => runInContext(text, context),
      async runBootstrap() { const bootstrap = obtain("./regression-child-bootstrap.mjs"); await bootstrap.link(obtain); await bootstrap.evaluate(); } };
  }
  const parent = await realm("parent");
  async function prepareChild({ framePatch, processPatch, prepare = true, start = true, authorize = true } = {}) {
    await parent.api.initializeOwnedAuthParent(run);
    const binding = copy(parent.api.createOwnedAuthChildBinding());
    const frame = { version: 2, rootDir: repo, baseline: executionBaseline(), owned: binding };
    framePatch?.(frame);
    const child = await realm("child", frame, processPatch);
    if (!prepare) return child;
    assert.equal(await child.api.prepareOwnedAuthBootstrap(), true);
    if (start) child.stdin.emit("data", Buffer.from("start\n"));
    if (authorize) child.api.authorizeOwnedAuthChild();
    return child;
  }
  return { parent, run, realm, prepareChild, files, calls, control, state, owner, observations, header, ledgerPath,
    ownerPath, scopeRoot, suiteRoot, executionBaseline, publishSuite, identity, signedHeader, writeJson, readJson, writeJournal,
    journal, live, put, listeners, processLedgerRow,
    commitState: () => writeJson(`${root}/resources.json`, state), commitOwner: () => writeJson(ownerPath, owner) };
}

const unproven = error => error?.code === "OWNED_AUTH_CONTEXT_UNPROVEN" && error.message === error.code;

test("owned integration context binds immutable Docker service proof into parent and child authority", async () => {
  const changes = [
    f => { f.state.ownedRuntimeServices.docker.daemonId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"; },
    f => { f.state.ownedRuntimeServices.docker.endpoint.socket.inode = "999"; },
    f => { f.state.ownedRuntimeServices.docker.endpoint.executable.sha256 = "f".repeat(64); },
    f => { f.state.resources.find(row => row.role === "postgres").startedAt = "2026-10-26T00:02:00Z"; },
    f => { f.state.resources.find(row => row.role === "redis").createdSnapshot.host.Privileged = true; },
    f => { f.state.resources.find(row => row.role === "redis").environmentSha256 = "9".repeat(64); },
    f => { delete f.state.resources.find(row => row.role === "postgres").createdSnapshot; }
  ];
  for (const mutate of changes) {
    const f = await contextFixture(), child = await f.prepareChild();
    assert.equal(f.parent.api.assertOwnedAuthBinding().runId, runId);
    assert.equal(child.api.assertOwnedAuthBinding().runId, runId);
    mutate(f); f.commitState();
    assert.throws(() => f.parent.api.assertOwnedAuthBinding(), unproven);
    assert.throws(() => child.api.assertOwnedAuthBinding(), unproven);
  }
});

test("owned integration context accepts lifecycle metadata without weakening pinned service fields", async () => {
  const f = await contextFixture(), child = await f.prepareChild();
  f.state.ownedRuntimeServices.lastObservedAt = "2026-10-26T00:10:00Z";
  f.state.resources.find(row => row.role === "postgres").diagnostic = { observation: "still-owned" };
  f.commitState();
  assert.equal(f.parent.api.assertOwnedAuthBinding().runId, runId);
  assert.equal(child.api.assertOwnedAuthBinding().runId, runId);
  assert.deepEqual(Object.keys(child.api.ownedAuthTargets()).sort(), ["apiBase", "frontendBase", "paths", "postgres", "redis", "runId", "suiteRunId"]);
});

test("real context legacy import and plain descriptor data grant no authority or filesystem access", async () => {
  const f = await contextFixture();
  assert.equal(f.parent.api.ownedAuthTargets(), null); assert.equal(f.parent.api.assertOwnedAuthBinding(), null);
  assert.equal(f.parent.api.takeExecutionBaselineForGuard(), null); assert.equal(f.calls.length, 0);
  f.parent.process.env.JDY_REGRESSION_OWNED_DESCRIPTOR = JSON.stringify(f.state.ownedApplications.descriptor);
  assert.equal(f.parent.api.ownedAuthTargets(), null); assert.equal(f.calls.length, 0);
});

test("real context parent first proves a branded runtime then requires the separately published suite", async () => {
  const f = await contextFixture({ suitePublished: false });
  assert.deepEqual(copy(await f.parent.api.initializeOwnedAuthParent(f.run)), targets());
  assert.deepEqual(copy(f.parent.api.ownedAuthTargets()), targets());
  assert.equal(f.calls.filter(call => call.op === "runtime").length, 1);
  f.publishSuite();
  const binding = f.parent.api.createOwnedAuthChildBinding();
  assert(Object.isFrozen(binding)); assert.equal(binding.runtimeRunId, runId); assert.match(binding.bindingSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(copy(f.parent.api.assertOwnedAuthBinding()), targets());
  const missing = await contextFixture({ suitePublished: false });
  await missing.parent.api.initializeOwnedAuthParent(missing.run);
  assert.throws(() => missing.parent.api.assertOwnedAuthBinding(), unproven);
});

test("real context parent timing observes success and failure with isolated numeric copies and unchanged authentication errors", async () => {
  const empty = { recheck: { callCount: 0, failedCount: 0, durationMs: 0 },
    ps: { callCount: 0, failedCount: 0, durationMs: 0 }, lsof: { callCount: 0, failedCount: 0, durationMs: 0 } };
  const f = await contextFixture(), api = f.parent.api;
  assert.deepEqual(copy(api.readOwnedAuthTimingObservation()), empty);
  assert.equal(f.calls.length, 0, "reading counters performs no filesystem, process or authentication operation");
  assert.throws(() => api.readOwnedAuthTimingObservation({ target: "/foreign" }), unproven);
  assert.equal(f.calls.length, 0);
  await api.initializeOwnedAuthParent(f.run);
  const initialized = copy(api.readOwnedAuthTimingObservation());
  assert.equal(initialized.recheck.callCount, 0);
  for (const name of ["ps", "lsof"]) {
    const executable = name === "ps" ? "/bin/ps" : "/usr/sbin/lsof";
    assert.equal(initialized[name].callCount, f.calls.filter(call => call.op === "probe" && call.side === "parent"
      && call.executable === executable).length, "initialization probes are included");
    assert(initialized[name].callCount > 0); assert.equal(initialized[name].failedCount, 0);
    assert.equal(initialized[name].durationMs, initialized[name].callCount, "controlled clock measures each completed probe");
  }
  assert.deepEqual(copy(api.assertOwnedAuthBinding()), targets());
  const measured = copy(api.readOwnedAuthTimingObservation()), copyOne = api.readOwnedAuthTimingObservation();
  assert.equal(measured.recheck.callCount, 1); assert.equal(measured.recheck.failedCount, 0);
  assert(measured.recheck.durationMs >= measured.ps.durationMs - initialized.ps.durationMs
    + measured.lsof.durationMs - initialized.lsof.durationMs, "recheck includes its nested process probes");
  copyOne.recheck.callCount = -1; copyOne.ps.durationMs = Infinity; copyOne.lsof = { target: "/foreign" };
  const callsBeforeRead = f.calls.length;
  assert.deepEqual(copy(api.readOwnedAuthTimingObservation()), measured);
  assert.equal(f.calls.length, callsBeforeRead);
  assert.deepEqual(Object.keys(measured).sort(), ["lsof", "ps", "recheck"]);
  for (const row of Object.values(measured)) {
    assert.deepEqual(Object.keys(row).sort(), ["callCount", "durationMs", "failedCount"]);
    assert(Object.values(row).every(value => typeof value === "number" && Number.isFinite(value) && value >= 0));
  }
  for (const [name, executable] of [["ps", "/bin/ps"], ["lsof", "/usr/sbin/lsof"]]) {
    const rejected = await contextFixture(); await rejected.parent.api.initializeOwnedAuthParent(rejected.run);
    const before = copy(rejected.parent.api.readOwnedAuthTimingObservation());
    const original = failure("PRIVATE_PROBE_FAILURE"), clockError = failure("PRIVATE_CLOCK_FAILURE");
    rejected.control.onProbe = command => {
      if (command === executable) { rejected.parent.clock.error = clockError; throw original; }
    };
    assert.throws(() => rejected.parent.api.assertOwnedAuthBinding(), unproven,
      "the existing public authentication error survives probe and finalization clock failures");
    const after = copy(rejected.parent.api.readOwnedAuthTimingObservation());
    assert.equal(after.recheck.callCount, before.recheck.callCount + 1);
    assert.equal(after.recheck.failedCount, before.recheck.failedCount + 1);
    assert.equal(after[name].callCount, before[name].callCount + 1);
    assert.equal(after[name].failedCount, before[name].failedCount + 1);
    assert(Object.values(after).flatMap(Object.values).every(value => typeof value === "number" && Number.isFinite(value) && value >= 0));
    assert(!JSON.stringify(after).includes("PRIVATE_"));
    assert.throws(() => rejected.parent.api.ownedAuthTargets(), unproven, "the original failure latch still denies authority");
  }
  const childWorld = await contextFixture(), child = await childWorld.prepareChild();
  assert.equal(child.api.assertOwnedAuthBinding().runId, runId);
  assert.deepEqual(copy(child.api.readOwnedAuthTimingObservation()), empty, "child authorization does not issue timing observations");
});

test("real context refuses forged parent roots and runtime verification failures without trusting caller methods", async () => {
  for (const kind of ["plain", "proxy", "root", "services", "runtime", "scope"]) {
    const f = await contextFixture(); let candidate = f.run, traps = 0;
    if (kind === "plain") candidate = { scope, state: f.state, assertRoot() { traps++; } };
    if (kind === "proxy") candidate = new Proxy(f.run, { get() { traps++; throw failure("PRIVATE_SENTINEL"); } });
    if (kind === "root") f.control.rootValid = false;
    if (kind === "services") f.control.servicesValid = false;
    if (kind === "runtime") f.control.runtimeValid = false;
    if (kind === "scope") f.run.scope = "A226";
    await assert.rejects(f.parent.api.initializeOwnedAuthParent(candidate), unproven);
    assert.equal(traps, 0); assert.throws(() => f.parent.api.ownedAuthTargets(), unproven);
  }
});

test("real context recognizes legacy FD8 without consuming its offset or closing it", async () => {
  const f = await contextFixture();
  const child = await f.realm("child", { version: 1, rootDir: repo, baseline: f.executionBaseline() });
  child.fds.get(8).offset = 13;
  assert.equal(await child.api.prepareOwnedAuthBootstrap(), false);
  assert.equal(child.fds.get(8).offset, 13); assert.equal(child.fds.get(8).closed, false);
  assert.equal(child.api.ownedAuthTargets(), null); assert.equal(child.stdin.listenerCount("data"), 0);
  assert.equal(f.calls.filter(call => call.op === "probe").length, 0);
});

test("real child preparation seals FD8 but has no authority before the exact private start gate", async () => {
  for (const operation of ["targets", "assert", "authorize", "baseline"]) {
    const f = await contextFixture(), child = await f.prepareChild({ start: false, authorize: false });
    assert.equal(child.fds.get(8).closed, true); assert.equal(child.fds.get(8).offset, 0);
    const functions = { targets: "ownedAuthTargets", assert: "assertOwnedAuthBinding", authorize: "authorizeOwnedAuthChild", baseline: "takeExecutionBaselineForGuard" };
    assert.throws(() => child.api[functions[operation]](), unproven);
    child.stdin.emit("data", Buffer.from("start\n"));
    assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven, "a failed attempt cannot later gain authority");
  }
});

test("real child authorizes exact owner FD4 signature and distinct fingerprints then lends baseline only once", async () => {
  const f = await contextFixture(), child = await f.prepareChild();
  assert.deepEqual(copy(child.api.ownedAuthTargets()), targets());
  assert.deepEqual(copy(child.api.assertOwnedAuthBinding()), targets());
  assert.notEqual(f.state.parent.commandFingerprint, f.owner.parentProcessFingerprint);
  assert.notEqual(f.owner.childProcessLedger[0].commandFingerprint, hash(f.observations.get(502).comm));
  const baseline = child.api.takeExecutionBaselineForGuard();
  assert.deepEqual(copy(baseline), f.executionBaseline());
  assert(Object.isFrozen(baseline)); assert(Object.isFrozen(baseline.entries)); assert(Object.isFrozen(baseline.entries[0]));
  assert.equal(child.fds.get(4).closed, false); assert.equal(child.fds.get(4).offset, 0);
  assert(!f.calls.some(call => call.op === "read" && call.side === "child" && call.fd === 4));
  assert.throws(() => child.api.takeExecutionBaselineForGuard(), unproven);
});

test("real child refuses wrong fragmented or closed start gates without ordinary stdin data granting authority", async () => {
  const good = await contextFixture(), child = await good.prepareChild({ start: false, authorize: false });
  child.stdin.emit("data", Buffer.from("sta")); child.stdin.emit("data", Buffer.from("rt\n"));
  assert.deepEqual(copy(child.api.authorizeOwnedAuthChild()), targets());
  for (const event of ["wrong", "string", "extra", "end", "error"]) {
    const f = await contextFixture(), denied = await f.prepareChild({ start: false, authorize: false });
    if (event === "wrong") denied.stdin.emit("data", Buffer.from("go\n"));
    if (event === "string") denied.stdin.emit("data", "start\n");
    if (event === "extra") denied.stdin.emit("data", Buffer.from("start\n\n"));
    if (event === "end") denied.stdin.emit("end");
    if (event === "error") denied.stdin.emit("error", failure("PRIVATE_SENTINEL"));
    assert.throws(() => denied.api.authorizeOwnedAuthChild(), unproven);
  }
});

test("real owned parent loses authority on source root lease journal service or application proof drift", async () => {
  const mutations = [
    f => { f.state.scope = "A226"; f.commitState(); },
    f => { f.state.root = "/foreign/root"; f.commitState(); },
    f => { f.files.get(root).ino++; },
    f => { f.files.get(`${root}/private`).mode = 0o40755; },
    f => { f.files.get(`${root}/tmp`).kind = "symlink"; },
    f => { f.state.lease.status = "RELEASED"; f.commitState(); },
    f => { f.live.runId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"; f.writeJson(`${f.scopeRoot}/active-run.json`, f.live); },
    f => { f.files.get(`${f.scopeRoot}/run-intents.ndjson`).ino++; },
    f => { f.journal.push({ event: "lease-released", token: f.state.lease.token }); f.writeJournal(f.journal); },
    f => { f.journal[1].owner = { ...f.state.parent, pid: 799 }; f.writeJournal(f.journal); },
    f => { f.state.ownedApplications.descriptor.ports.api = 8080; f.commitState(); },
    f => { f.state.resources.find(row => row.role === "postgres").id = "f".repeat(64); f.commitState(); },
    f => { f.state.ownedRuntimeServices.phase = "CLOSED"; f.commitState(); },
    f => { f.state.resources.find(row => row.relative === "application-frontend").nonce = "f".repeat(32); f.commitState(); },
    f => { f.files.get(`${repo}/${appSources[0]}`).bytes = Buffer.from("PRIVATE_SOURCE_SENTINEL"); },
    f => { f.files.get(`${repo}/${authSources[0]}`).bytes = Buffer.from("PRIVATE_SOURCE_SENTINEL"); },
    f => { f.observations.get(401).lstart = "Mon Oct 26 10:00:01 2026"; }
  ];
  for (const mutate of mutations) {
    const f = await contextFixture(); await f.parent.api.initializeOwnedAuthParent(f.run); f.parent.api.createOwnedAuthChildBinding();
    mutate(f); assert.throws(() => f.parent.api.assertOwnedAuthBinding(), unproven);
    assert.throws(() => f.parent.api.ownedAuthTargets(), unproven);
  }
});

test("real child rejects cross-run frames and baseline source identity substitutions before authorization", async () => {
  for (const field of ["run", "binding", "source", "inode", "missing"]) {
    const f = await contextFixture();
    await assert.rejects(f.prepareChild({ framePatch(frame) {
      if (field === "run") frame.owned.runtimeRunId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
      if (field === "binding") frame.owned.bindingSha256 = "f".repeat(64);
      if (field === "source") frame.baseline.entries[0].sha256 = "f".repeat(64);
      if (field === "inode") frame.baseline.entries[0].inode = "999999";
      if (field === "missing") frame.baseline.entries.shift();
      const { head, rosterSha256, entries } = frame.baseline;
      frame.baseline.totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
      frame.baseline.rootDigest = hash(JSON.stringify({ head, rosterSha256, entries }));
    } }), unproven);
  }
});

test("real child rejects owner PID start full command argv cwd and suite fingerprint mixing", async () => {
  const changes = [
    f => { f.owner.childPid = 503; }, f => { f.owner.pid = 402; },
    f => { f.owner.state = "running"; }, f => { f.owner.childScript = "scripts/a87-foreign.mjs"; },
    f => { f.owner.parentProcessFingerprint = f.state.parent.commandFingerprint; },
    f => { f.owner.childProcessLedger[0].commandFingerprint = hash(f.observations.get(502).comm); },
    f => { f.owner.childProcessFingerprint = f.owner.childProcessLedger[0].commandFingerprint; },
    f => { f.observations.get(401).command += " foreign"; },
    f => { f.observations.get(502).command += " foreign"; },
    f => { f.observations.get(502).lstart = "Mon Oct 26 10:00:01 2026"; },
    f => { f.observations.get(502).parentPid = 402; }, f => { f.observations.get(502).pgid = 401; },
    f => { f.observations.get(502).state = "Z"; }, f => { f.observations.get(502).cwd = "/foreign"; }
  ];
  for (const change of changes) {
    const f = await contextFixture(), child = await f.prepareChild({ authorize: false });
    change(f); f.commitOwner(); assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven);
  }
  for (const processPatch of [{ argv: ["/memory/node", `${repo}/${script}`] }, { execArgv: [] }, { cwd: () => "/foreign" }, { pid: 503 }]) {
    const f = await contextFixture(); await assert.rejects(f.prepareChild({ processPatch }), unproven);
  }
});

test("real child signed FD4 header refuses wrong tokens signatures identities modes and source swaps", async () => {
  const mutations = [
    (f, child) => { child.fds.get(4).node = { ...child.fds.get(4).node, ino: 999999 }; },
    (f, child) => { child.fds.get(4).node.mode = 0o100644; },
    (f, child) => { child.fds.get(4).node.uid = 502; },
    (f, child) => { child.fds.get(4).node.nlink = 2; },
    f => { f.owner.childProcessGuardToken = "d".repeat(32); f.commitOwner(); },
    f => { f.owner.childDetachedSpawnLedger.file = "../001.detached-processes.jsonl"; f.commitOwner(); },
    f => { f.owner.childDetachedSpawnLedger.runId = "f".repeat(32); f.commitOwner(); },
    f => { const value = f.signedHeader(); value.signature = Buffer.alloc(64).toString("base64"); f.put(f.ledgerPath, JSON.stringify(value) + "\n"); },
    f => { f.put(f.ledgerPath, JSON.stringify(f.signedHeader({ ...f.header, guardToken: "d".repeat(32) })) + "\n"); },
    f => { f.put(f.ledgerPath, JSON.stringify({ ...f.signedHeader(), extra: "PRIVATE_SENTINEL" }) + "\n"); },
    f => { f.files.get(`${repo}/${authSources[1]}`).bytes = Buffer.from("PRIVATE_SOURCE_SENTINEL"); }
  ];
  for (const change of mutations) {
    const f = await contextFixture(), child = await f.prepareChild({ authorize: false });
    change(f, child); assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven);
    assert.equal(child.fds.get(4).closed, false);
  }
});

test("real child rechecks proof after authorization and never falls back after a repaired loss", async () => {
  const f = await contextFixture(), child = await f.prepareChild();
  const original = f.owner.childProcessGuardToken; f.owner.childProcessGuardToken = "d".repeat(32); f.commitOwner();
  assert.throws(() => child.api.ownedAuthTargets(), unproven);
  f.owner.childProcessGuardToken = original; f.commitOwner();
  assert.throws(() => child.api.assertOwnedAuthBinding(), unproven);
  assert.throws(() => child.api.takeExecutionBaselineForGuard(), unproven);
});

test("real parent suite pin excludes ordinary mutable publication fields but preserves immutable ownership", async () => {
  const f = await contextFixture(); await f.parent.api.initializeOwnedAuthParent(f.run);
  const before = copy(f.parent.api.createOwnedAuthChildBinding());
  f.owner.ownerRevision++; f.owner.requestFenceGeneration++; f.owner.state = "cleanup";
  f.owner.userId = "changed-memory-id";
  f.owner.childProcessLedger.push({ pid: 900, commandFingerprint: "a".repeat(64) }); f.commitOwner();
  assert.deepEqual(copy(f.parent.api.createOwnedAuthChildBinding()), before);
  for (const [field, value] of [["acquiredAt", "2026-10-26T10:00:01.000Z"],
    ["username", "r_other_abcdef0123456789"], ["tier", "full"], ["requestFenceControlDigest", "f".repeat(64)]]) {
    const changed = await contextFixture(); await changed.parent.api.initializeOwnedAuthParent(changed.run);
    changed.parent.api.createOwnedAuthChildBinding(); changed.owner[field] = value; changed.commitOwner();
    assert.throws(() => changed.parent.api.assertOwnedAuthBinding(), unproven, field);
  }
});

test("real context rejects unstable private reads and unsafe owner files without leaking source text", async () => {
  for (const change of ["read", "mode", "uid", "link", "symlink", "extra"]) {
    const f = await contextFixture(); await f.parent.api.initializeOwnedAuthParent(f.run);
    if (change === "read") f.control.onRead = value => { if (value === f.files.get(f.ownerPath)) value.ctimeMs++; };
    if (change === "mode") f.files.get(f.ownerPath).mode = 0o100644;
    if (change === "uid") f.files.get(f.ownerPath).uid = 502;
    if (change === "link") f.files.get(f.ownerPath).nlink = 2;
    if (change === "symlink") f.files.get(f.ownerPath).kind = "symlink";
    if (change === "extra") { f.owner.PRIVATE_SENTINEL = "PRIVATE_SENTINEL"; f.commitOwner(); }
    assert.throws(() => f.parent.api.createOwnedAuthChildBinding(), unproven);
  }
});

test("real context continually rejects dead applications stolen listeners changed process identities and snapshot races", async () => {
  const mutations = [
    ["supervisor died", f => f.observations.delete(601)],
    ["listener process died", f => f.observations.delete(701)],
    ["port is no longer listening", f => f.listeners.set(18081, [])],
    ["frontend port is no longer listening", f => f.listeners.set(15174, [])],
    ["foreign process stole the port", f => {
      f.observations.set(801, { ...f.observations.get(701), pid: 801, parentPid: 100, pgid: 801 });
      f.listeners.set(18081, [{ pid: 801, address: "127.0.0.1:18081" }]);
    }],
    ["foreign listener coexists with the proved listener", f => {
      f.observations.set(801, { ...f.observations.get(701), pid: 801, parentPid: 100, pgid: 801 });
      f.listeners.get(18081).push({ pid: 801, address: "127.0.0.1:18081" });
    }],
    ["backend port belongs to the frontend process", f => {
      f.listeners.set(18081, [{ pid: 702, address: "127.0.0.1:18081" }]);
    }],
    ["listener escaped loopback", f => f.listeners.set(18081, [{ pid: 701, address: "*:18081" }])],
    ["supervisor full command changed", f => { f.observations.get(601).command += " foreign"; }],
    ["supervisor changed working directory", f => { f.observations.get(601).cwd = `${repo}/frontend`; }],
    ["listener changed working directory", f => { f.observations.get(701).cwd = `${repo}/frontend`; }],
    ["listener executable changed", f => { f.observations.get(701).comm = "/memory/foreign"; }],
    ["listener PID was reused", f => { f.observations.get(701).lstart = "Mon Oct 26 10:00:02 2026"; }],
    ["listener lost its supervisor parent chain", f => { f.observations.get(701).parentPid = 100; }],
    ["listener moved to another process group", f => { f.observations.get(701).pgid = 801; }],
    ["registered listener fingerprint changed", f => {
      f.state.resources.find(row => row.role === "backend").ledger[1].commandFingerprint = "f".repeat(64); f.commitState();
    }],
    ["registered supervisor was removed", f => {
      f.state.resources.find(row => row.role === "backend").ledger.shift(); f.commitState();
    }],
    ["an unknown descendant appeared", f => {
      f.observations.set(801, { ...f.observations.get(701), pid: 801, parentPid: 701 });
    }],
    ["application receipt was released", f => {
      f.state.resources.find(row => row.role === "backend").status = "RELEASED"; f.commitState();
    }],
    ["application monitor previously lost ownership", f => {
      f.state.resources.find(row => row.role === "backend").monitorError = "OWNED_APPLICATION_MONITOR_FAILED"; f.commitState();
    }],
    ["application monitor failed to publish its receipt", f => {
      f.state.resources.find(row => row.role === "backend").monitorReceiptError = "OWNED_APPLICATION_RECEIPT_FAILED"; f.commitState();
    }],
    ["listener died between snapshots", f => {
      let reads = 0; f.control.onSnapshot = () => { if (++reads === 2) f.observations.delete(701); };
    }],
    ["parent working directory changed", f => { f.observations.get(401).cwd = "/foreign"; }]
  ];
  for (const mode of ["parent", "child"]) for (const [label, mutate] of mutations) {
    const f = await contextFixture(); let api;
    if (mode === "child") api = (await f.prepareChild()).api;
    else { api = f.parent.api; await api.initializeOwnedAuthParent(f.run); api.createOwnedAuthChildBinding(); }
    mutate(f); assert.throws(() => api.assertOwnedAuthBinding(), unproven, `${mode}: ${label}`);
    assert.throws(() => api.ownedAuthTargets(), unproven, `${mode}: lost proof remains terminal`);
  }
  for (const field of ["monitorError", "monitorReceiptError"]) {
    const f = await contextFixture(); await f.parent.api.initializeOwnedAuthParent(f.run);
    f.parent.api.createOwnedAuthChildBinding();
    f.state.resources.find(row => row.role === "backend")[field] = "OWNED_APPLICATION_RECEIPT_FAILED";
    assert(!Object.hasOwn(f.readJson(`${root}/resources.json`).resources.find(row => row.role === "backend"), field),
      "the failed receipt is deliberately absent from the disk double");
    assert.throws(() => f.parent.api.assertOwnedAuthBinding(), unproven, `parent observes unpublished ${field}`);
  }
});

test("real context batched application observations keep fresh bounded probes and reject malformed records", async () => {
  const commandOutput = (f, pids = [601, 602]) => pids.map(processId => `${processId} ${f.observations.get(processId).command}\n`).join("");
  const cwdOutput = (f, pids = [601, 602, 701, 702]) => pids.map(processId => `p${processId}\nfcwd\nn${f.observations.get(processId).cwd}\n`).join("");
  const backendListener = "p701\nf20\nn127.0.0.1:18081\n", frontendListener = "p702\nf21\nn127.0.0.1:15174\n";
  const listenerOutput = backendListener + frontendListener;
  for (const mode of ["parent", "child"]) {
    const f = await contextFixture(); let api;
    f.control.onSnapshot = () => {};
    if (mode === "child") api = (await f.prepareChild()).api;
    else { api = f.parent.api; await api.initializeOwnedAuthParent(f.run); api.createOwnedAuthChildBinding(); }
    for (let observation = 0; observation < 2; observation++) {
      if (observation === 1) {
        f.control.commandOutput = commandOutput(f, [602, 601]);
        f.control.listenerOutput = frontendListener + backendListener;
        f.control.cwdOutput = cwdOutput(f, [702, 701, 602, 601]);
      }
      const before = f.calls.length, snapshotsBefore = f.control.snapshots;
      assert.deepEqual(copy(api.assertOwnedAuthBinding()), targets(), `${mode}: fresh observation ${observation}`);
      const probes = f.calls.slice(before).filter(call => call.op === "probe" && call.side === mode);
      const snapshots = probes.flatMap((call, index) => call.executable === "/bin/ps" && call.args.includes("-axo") ? [index] : []);
      assert.equal(snapshots.length, 2); assert.equal(f.control.snapshots, snapshotsBefore + 2);
      // Only the inclusive applicationOwnership span: core's separate parent
      // identity probes and the child's private authority checks stay outside.
      const applicationProbes = probes.slice(snapshots[0], snapshots[1] + 1);
      assert.deepEqual(applicationProbes.map(call => call.executable),
        ["/bin/ps", "/bin/ps", "/usr/sbin/lsof", "/usr/sbin/lsof", "/bin/ps"]);
      assert.deepEqual(applicationProbes[1].args, ["-ww", "-p", "601,602", "-o", "pid=,command="]);
      assert.deepEqual(applicationProbes[2].args,
        ["-nP", "-iTCP:18081", "-iTCP:15174", "-sTCP:LISTEN", "-Fpfn"], "listener observation has no PID filter");
      assert.deepEqual(applicationProbes[3].args, ["-a", "-p", "601,602,701,702", "-d", "cwd", "-Fpfn"]);
    }
  }
  const malformed = [
    ...[601, 602].map(processId => [`command PID ${processId} missing`, f => {
      f.control.commandOutput = commandOutput(f, [601, 602].filter(value => value !== processId));
    }]),
    ["duplicate command PID", f => { f.control.commandOutput = commandOutput(f, [601, 602, 601]); }],
    ["foreign command PID", f => { f.control.commandOutput = commandOutput(f) + "801 foreign command\n"; }],
    ...[601, 602, 701, 702].flatMap(processId => [
      [`cwd PID ${processId} missing`, f => { f.control.cwdOutput = cwdOutput(f, [601, 602, 701, 702].filter(value => value !== processId)); }],
      [`cwd PID ${processId} repeated`, f => { f.control.cwdOutput = cwdOutput(f, [601, 602, 701, 702, processId]); }]
    ]),
    ["listener FD before PID", f => { f.control.listenerOutput = "f20\n" + listenerOutput; }],
    ["listener name before FD", f => { f.control.listenerOutput = listenerOutput.replace("p701\nf20\n", "p701\n"); }],
    ["listener PID repeated", f => { f.control.listenerOutput = listenerOutput + backendListener; }],
    ["listener FD repeated", f => { f.control.listenerOutput = backendListener + "f20\nn127.0.0.1:18081\n" + frontendListener; }],
    ["listener name repeated", f => { f.control.listenerOutput = backendListener + "n127.0.0.1:18081\n" + frontendListener; }],
    ["listener PID interrupts pending FD", f => { f.control.listenerOutput = "p701\nf20\n" + frontendListener; }],
    ["listener final FD has no name", f => { f.control.listenerOutput = backendListener + "p702\nf21\n"; }],
    ["listener port is outside both targets", f => { f.control.listenerOutput = listenerOutput.replace(":15174", ":15175"); }],
    ["cwd FD before PID", f => { f.control.cwdOutput = "fcwd\n" + cwdOutput(f); }],
    ["cwd name before FD", f => { f.control.cwdOutput = cwdOutput(f).replace("p601\nfcwd\n", "p601\n"); }],
    ["cwd FD repeated", f => { f.control.cwdOutput = cwdOutput(f).replace("p601\nfcwd\n", "p601\nfcwd\nfcwd\n"); }],
    ["cwd name repeated", f => { f.control.cwdOutput = cwdOutput(f).replace("p601\nfcwd\n", `p601\nfcwd\nn${repo}/backend\n`); }],
    ["cwd PID interrupts missing name", f => { f.control.cwdOutput = "p601\nfcwd\n" + cwdOutput(f, [602, 701, 702]); }],
    ["foreign cwd PID", f => { f.control.cwdOutput = cwdOutput(f) + "p801\nfcwd\nn/foreign\n"; }]
  ];
  for (const mode of ["parent", "child"]) for (const [label, mutate] of malformed) {
    const f = await contextFixture(); let api;
    if (mode === "child") api = (await f.prepareChild()).api;
    else { api = f.parent.api; await api.initializeOwnedAuthParent(f.run); api.createOwnedAuthChildBinding(); }
    mutate(f);
    assert.throws(() => api.assertOwnedAuthBinding(), unproven, `${mode}: ${label}`);
    f.control.commandOutput = null; f.control.listenerOutput = null; f.control.cwdOutput = null;
    assert.throws(() => api.ownedAuthTargets(), unproven, `${mode}: repairing batch output cannot restore authority`);
  }
});

test("real context permits proven unrelated descendants but refuses replacing the bound listener through a rewritten ledger", async () => {
  for (const mode of ["parent", "child"]) {
    const f = await contextFixture(); let api;
    if (mode === "child") api = (await f.prepareChild()).api;
    else { api = f.parent.api; await api.initializeOwnedAuthParent(f.run); api.createOwnedAuthChildBinding(); }
    const backend = f.state.resources.find(row => row.role === "backend");
    f.observations.set(801, { ...f.observations.get(701), pid: 801, parentPid: 701, command: "memory proven helper" });
    backend.ledger.push(f.processLedgerRow(801)); f.commitState();
    assert.deepEqual(copy(api.assertOwnedAuthBinding()), targets(), "growing a proved non-listening descendant is permitted");
    f.listeners.set(18081, [{ pid: 801, address: "127.0.0.1:18081" }]);
    assert.throws(() => api.assertOwnedAuthBinding(), unproven,
      "rewriting a valid process ledger cannot replace the already-bound port owner");
  }
});

test("owned lifetime context malformed candidate v2 cannot downgrade or reuse its marker", async () => {
  for (const bytes of ['{"version":2,', '{"version":2,"rootDir":"/foreign"}\n', '{"version":2,"owned":null}\n']) {
    const f = await contextFixture(), child = await f.realm("child", null);
    child.fds.get(8).node.bytes = Buffer.from(bytes);
    await assert.rejects(child.api.prepareOwnedAuthBootstrap(), unproven);
    child.fds.get(8).node.bytes = Buffer.from(JSON.stringify({ version: 1, rootDir: repo, baseline: f.executionBaseline() }) + "\n");
    await assert.rejects(child.api.prepareOwnedAuthBootstrap(), unproven);
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
  }
});

test("owned lifetime context waits for every strict start byte and exposes only zero argument APIs", async () => {
  const f = await contextFixture(), child = await f.prepareChild({ start: false, authorize: false });
  let settled = false;
  const wait = child.api.waitForOwnedAuthStart().then(value => { settled = true; assert.equal(value, undefined); });
  for (const chunk of ["s", "ta", "rt"]) {
    child.stdin.emit("data", Buffer.from(chunk)); await Promise.resolve(); assert.equal(settled, false);
  }
  child.stdin.emit("data", Buffer.from("\n")); await wait;
  assert.deepEqual(copy(child.api.authorizeOwnedAuthChild()), targets());
  assert.equal(child.api.assertOwnedAuthLifetime(), true);
  for (const method of ["waitForOwnedAuthStart", "assertOwnedAuthLifetime"]) {
    const other = await contextFixture(), denied = await other.prepareChild({ start: false, authorize: false });
    await assert.rejects(async () => denied.api[method]("unexpected"), unproven);
  }
});

test("owned lifetime context rejects malformed start and never grants a repaired gate", async () => {
  for (const chunks of [["start\n"], [Buffer.from("start\r\n")], [Buffer.from("start\nextra")],
    [Buffer.from("sta"), Buffer.from([0xff])], [Buffer.from("start\n"), Buffer.from("x")]]) {
    const f = await contextFixture(), child = await f.prepareChild({ start: false, authorize: false });
    const wait = child.api.waitForOwnedAuthStart();
    // Observe rejection immediately so the double itself cannot create an unhandled rejection.
    const observed = wait.then(() => "opened", error => { assert(unproven(error)); return "denied"; });
    for (const chunk of chunks) child.stdin.emit("data", chunk);
    const result = await observed;
    assert.equal(result, "denied", "a resolved private gate cannot survive revocation before its waiter resumes");
    assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven);
    child.stdin.emit("data", Buffer.from("start\n"));
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
  }
});

test("owned lifetime context both private pipes revoke during preparation waiting and authorization", async () => {
  for (const fd of [0, 6]) for (const event of ["end", "error", "close"]) for (const phase of ["preparing", "waiting", "authorized"]) {
    const f = await contextFixture(), child = await f.prepareChild({ prepare: false });
    const emit = () => child.streams.get(fd).emit(event, ...(event === "error" ? [failure("PRIVATE_CONTROL_SENTINEL")] : []));
    if (phase === "preparing") {
      let injected = false;
      f.control.onRead = (_node, descriptor, side) => {
        if (!injected && side === "child" && descriptor === 8 && child.streams.has(6)) { injected = true; emit(); }
      };
      await assert.rejects(child.api.prepareOwnedAuthBootstrap(), unproven);
      assert.equal(injected, true);
    } else {
      assert.equal(await child.api.prepareOwnedAuthBootstrap(), true);
      if (phase === "authorized") { child.stdin.emit("data", Buffer.from("start\n")); child.api.authorizeOwnedAuthChild(); emit(); }
      else { const rejected = assert.rejects(child.api.waitForOwnedAuthStart(), unproven); emit(); await rejected; }
    }
    child.stdin.emit("data", Buffer.from("start\n"));
    assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven, `${fd}/${event}/${phase}`);
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
    assert.throws(() => child.api.ownedAuthTargets(), unproven);
    emit(); assert.throws(() => child.api.assertOwnedAuthBinding(), unproven, "duplicate events cannot reauthorize");
  }
});

test("owned lifetime context detects removed listeners pause encoding replacement and descriptor drift", async () => {
  const mutations = [
    child => child.stdin.removeListener("data", child.stdin.rawListeners("data")[0]),
    child => child.stdin.removeAllListeners("end"),
    child => child.stdin.removeAllListeners("error"),
    child => child.stdin.removeAllListeners("close"),
    child => child.stdin.pause(),
    child => child.stdin.setEncoding("utf8"),
    child => { child.process.stdin = new Readable({ read() {} }); },
    child => { child.fds.get(0).node.ino++; },
    child => { child.fds.get(6).node.ino++; },
    child => { child.fds.get(6).node.kind = "file"; child.fds.get(6).node.mode = 0o100600; }
  ];
  for (const mutate of mutations) {
    const f = await contextFixture(), child = await f.prepareChild(); mutate(child);
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
    child.process.stdin = child.stdin; child.stdin.resume();
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven, "repairing public stream state does not issue new authority");
  }
});

test("owned lifetime context keeps FD6 private unreferenced and FD0 referenced through baseline handoff", async () => {
  const f = await contextFixture(), child = await f.prepareChild();
  child.api.takeExecutionBaselineForGuard();
  const constructed = f.calls.filter(call => call.op === "control-stream" && call.side === "child");
  assert.deepEqual(constructed.map(call => call.options), [{ fd: 6, readable: true, writable: false }]);
  assert(f.calls.some(call => call.op === "control-unref" && call.side === "child" && call.fd === 6));
  assert(!f.calls.some(call => call.op === "control-unref" && call.side === "child" && call.fd === 0),
    "a pending start Promise does not itself keep the child alive");
  assert.equal(child.fds.get(6).closed, false);
  assert(!Object.values(child.api).includes(child.streams.get(6)), "the private watcher is never exported");
  const before = f.calls.length;
  assert.equal(child.api.assertOwnedAuthLifetime(), true);
  assert(!f.calls.slice(before).some(call => ["open", "read", "probe", "lstat"].includes(call.op)),
    "the entry-point check does not rescan the whole source/runtime proof");
  child.streams.get(6).emit("data", Buffer.from("unexpected-control-data"));
  assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
  assert.equal(child.fds.get(6).closed, false, "revocation does not invent a cleanup close");
});

test("owned lifetime context revokes in the prepare-to-wait and start-to-authorize windows", async () => {
  for (const phase of ["before-wait", "before-authorize"]) for (const fd of [0, 6]) {
    const f = await contextFixture(), child = await f.prepareChild({ start: false, authorize: false });
    if (phase === "before-authorize") {
      const wait = child.api.waitForOwnedAuthStart(); child.stdin.emit("data", Buffer.from("start\n")); await wait;
    }
    child.streams.get(fd).emit("close");
    if (phase === "before-wait") await assert.rejects(child.api.waitForOwnedAuthStart(), unproven);
    assert.throws(() => child.api.authorizeOwnedAuthChild(), unproven);
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
  }
});

test("owned lifetime context real bootstrap retains both monitors after manifest top level resolves", async () => {
  for (const fd of [0, 6]) for (const event of ["end", "error", "close"]) {
    const f = await contextFixture(), child = await f.prepareChild({ prepare: false });
    const outcome = child.runBootstrap().then(() => null, error => error);
    for (let i = 0; i < 32 && !child.streams.has(6); i++) await Promise.resolve();
    assert(child.streams.has(6), "real bootstrap installed the real context's private watcher before start");
    assert(!f.calls.some(call => call.op === "bootstrap-import"));
    assert(!f.calls.some(call => call.op === "control-unref" && call.side === "child" && call.fd === 0));
    child.stdin.emit("data", Buffer.from("st")); child.stdin.emit("data", Buffer.from("art\n"));
    assert.equal(await outcome, null); assert.equal(child.process.exitCode, undefined);
    assert.equal(f.calls.filter(call => call.op === "bootstrap-import").length, 4);
    assert(f.calls.some(call => call.op === "bootstrap-import" && call.relative === script));
    assert(f.calls.some(call => call.op === "control-unref" && call.side === "child" && call.fd === 0));
    assert.equal(child.api.assertOwnedAuthLifetime(), true); assert.equal(child.fds.get(6).closed, false);
    child.streams.get(fd).emit(event, ...(event === "error" ? [failure("PRIVATE_AFTER_IMPORT_SENTINEL")] : []));
    assert.throws(() => child.api.assertOwnedAuthLifetime(), unproven);
    assert.throws(() => child.api.assertOwnedAuthBinding(), unproven);
    assert(!f.calls.some(call => call.op === "unexpected-kill"));
    assert.equal(child.fds.get(6).closed, false);
  }
});

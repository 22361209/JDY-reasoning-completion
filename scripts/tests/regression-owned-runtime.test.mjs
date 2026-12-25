import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import { types } from "node:util";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

// Production runtime, source-tree hashing, descriptor and outer-contract code
// execute unchanged. Only these source reads touch the host; every resource,
// port, request, timer, tool probe and process below is an in-memory double.
const readSource = relative => readFileSync(new URL(relative, import.meta.url), "utf8");
const runtimeSource = readSource("../helpers/regression-owned-runtime.mjs");
const inputsSource = readSource("../helpers/layered-regression-inputs.mjs");
const descriptorSource = readSource("../helpers/regression-owned-runtime-context.mjs");
const outerSource = readSource("../regression-owned-apps-contract.mjs");
const timingSource = readSource("../helpers/test-stage-timing.mjs");
const repo = "/memory/JDY 推理补完", scope = "A227-03", runId = "01234567-89ab-4cde-8fab-0123456789ab";
const digest = value => createHash("sha256").update(value).digest("hex");
const copy = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });
const requireThat = (value, code) => { if (!value) throw failure(code); };
const controls = [
  "scripts/regression-owned-apps-contract.mjs", "scripts/isolated-app-process.py", "scripts/dev-process-identity.sh", "scripts/java-env.sh",
  "scripts/helpers/regression-owned-runtime.mjs", "scripts/helpers/regression-owned-app-processes.mjs", "scripts/helpers/regression-owned-vite.mjs",
  "scripts/helpers/regression-owned-runtime-context.mjs", "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/layered-regression-postgres.mjs",
  "scripts/helpers/layered-regression-inputs.mjs", "scripts/helpers/regression-process-tree.mjs", "scripts/helpers/regression-docker-lease.mjs",
  "scripts/helpers/regression-safe-unlink.py", "scripts/helpers/layered-regression-unlink.py", "scripts/helpers/test-stage-timing.mjs",
  "backend/pom.xml", "backend/mvnw", "frontend/package.json", "frontend/package-lock.json", "frontend/vite.config.ts", "frontend/index.html"
];

async function fixture(options = {}) {
  const nodes = new Map(), order = [], releases = [], launches = [], requests = [], servers = [], timers = new Map(), handlers = new Map();
  const failureHooks = new Map();
  const approved = new WeakSet(), activeApps = new Set();
  const control = { ports: [18081, 15174], sourceBeforeRelease: null, postHttp: null, saves: 0, ...options };
  let inode = 1, now = 0, nextTimer = 1, output;
  function put(file, bytes = "", kind = "file") {
    const parent = path.dirname(file);
    if (parent !== file && !nodes.has(parent)) put(parent, "", "directory");
    const node = { bytes: Buffer.from(bytes), kind, dev: 7, ino: inode++, uid: 501, size: Buffer.byteLength(bytes), mtimeMs: 1, ctimeMs: 1 };
    nodes.set(file, node); return node;
  }
  for (const relative of [...controls, "backend/src/main/App.java", "backend/.mvn/wrapper/maven-wrapper.properties", "frontend/src/main.ts"]) put(`${repo}/${relative}`, `source:${relative}`);
  put("/memory/jdk/release", 'JAVA_VERSION="21.0.11"\n');
  const at = file => { if (!nodes.has(file)) throw failure("ENOENT"); return nodes.get(file); };
  const fs = {
    constants, accessSync() {}, existsSync: file => nodes.has(file), realpathSync: file => file,
    readFileSync(file, encoding) { const bytes = at(file).bytes; return encoding ? bytes.toString(encoding) : Buffer.from(bytes); },
    lstatSync(file) { const node = at(file); return { ...node, isFile: () => node.kind === "file", isDirectory: () => node.kind === "directory", isSymbolicLink: () => node.kind === "symlink" }; },
    readdirSync(file) { assert.equal(at(file).kind, "directory"); return [...nodes.keys()].filter(name => name !== file && path.dirname(name) === file).map(name => path.basename(name)); }
  };
  class RunResources {
    constructor() {
      this.root = `${repo}/verification/runs/${scope}/${runId}`; this.scope = scope;
      this.state = { runId, owner: scope, resources: [], recoveryErrors: [], firstError: null, cleanup: "CLEANUP_PENDING", business: "NOT_RUN", lease: { status: "CREATED" } };
      approved.add(this);
    }
    static create() { order.push("run-create"); return run; }
    assertRoot() { requireThat(approved.has(this) && this.scope === scope && this.state.owner === scope, "OWNER_UNPROVEN"); }
    save() {
      this.assertRoot();
      control.saves++;
      const last = this.state.resources.at(-1);
      if (control.directorySaveFailure && last?.kind === "tree" && last.relative === control.directorySaveFailure && last.status === "CREATED") {
        control.directorySaveFailure = null; throw failure("DIRECTORY_FINAL_SAVE_FAILED");
      }
      if (control.inClose && control.closeSavesFail) throw failure("CLOSE_RECEIPT_FAILED");
    }
    intent(kind, relative) {
      this.assertRoot(); order.push(`intent:${relative}`);
      const resource = { kind, relative, scope, owner: runId, status: "INTENT" }; this.state.resources.push(resource); this.save(); return resource;
    }
    directory(relative) {
      const resource = this.intent("tree", relative), node = put(`${this.root}/${relative}`, "", "directory");
      resource.identity = { device: node.dev, inode: node.ino, uid: node.uid, kind: "directory" };
      resource.status = "CREATED"; this.save(); return resource;
    }
    seal(resource) {
      assert(this.state.resources.includes(resource)); assert.equal(resource.kind, "tree"); order.push(`seal:${resource.relative}`);
      requireThat(activeApps.size === 0, "PROCESS_STILL_ACTIVE");
      if (control.sealFailure === resource.relative) throw failure("SEAL_FAILED");
      resource.status = "SEALED"; this.save();
    }
    processesClosed() { return activeApps.size === 0; }
    firstError(code) { this.state.firstError ??= { code }; this.state.business = "FAIL"; this.save(); }
    cleanupFiles() {
      order.push("files"); if (control.filesFail) throw failure("FILES_FAILED");
      for (const row of this.state.resources.filter(item => item.kind === "tree" && item.status === "SEALED")) row.status = "RELEASED";
      this.state.cleanup = !this.state.recoveryErrors.length && this.state.resources.every(item => item.status === "RELEASED") ? "PASS" : "CLEANUP_PENDING";
      this.save();
    }
    report(extra) { return copy({ ...this.state, ...extra, ok: this.state.business === "PASS" && this.state.cleanup === "PASS" }); }
  }
  const run = new RunResources();
  const services = {
    assertOwnedServiceCaller(value) { RunResources.prototype.assertRoot.call(value); },
    async startOwnedRuntimeServices(value, check) {
      order.push("services-start"); check();
      const targets = {};
      for (const [role, port, id] of [["postgres", 15432, "a".repeat(64)], ["redis", 16379, "b".repeat(64)]]) {
        const resource = value.intent("container", `runtime-${role}`); Object.assign(resource, { id, status: "CREATED" }); targets[role] = { resource, port };
      }
      value.state.ownedRuntimeServices = { phase: "READY" }; return { ...targets, env: { BLD_DB_PASSWORD: "PRIVATE_DB_PASSWORD" } };
    },
    verifyOwnedRuntimeServices() { order.push("services-verify"); requireThat(!control.serviceDrift, "SERVICES_DRIFTED"); },
    closeOwnedRuntimeServices(value) {
      order.push("services-close");
      for (const row of value.state.resources.filter(item => item.kind === "container")) row.status = "RELEASED";
      if (control.servicesFail) throw failure("SERVICES_CLOSE_FAILED");
    }
  };
  const processes = {
    async startOwnedApplication(value, role, input, hooks) {
      launches.push({ role, input: copy(input), hasFinalCheck: typeof hooks.checkCancellation === "function" }); order.push(`application-start:${role}`);
      failureHooks.set(role, hooks.onFailure);
      value.state.ownedApplications ??= {};
      const resource = value.intent("process", `application-${role}`); resource.role = role; resource.status = "CREATED";
      if (control.sourceBeforeRelease === role) put(`${repo}/frontend/src/added-at-launch.ts`, "new source after parent precheck");
      hooks.checkCancellation(); releases.push(role); activeApps.add(role);
      if (control.failureAtLaunch === role) hooks.onFailure(Object.freeze({ role, runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" }));
    },
    verifyOwnedApplicationProcess(_run, role) { order.push(`application-verify:${role}`); return { ready: control.notReady !== role }; },
    async closeOwnedApplicationProcesses(value) {
      control.inClose = true;
      for (const role of ["frontend", "backend"]) {
        order.push(`application-close:${role}`); activeApps.delete(role);
        for (const row of value.state.resources.filter(item => item.kind === "process" && item.role === role)) row.status = "RELEASED";
      }
      if (control.applicationsFail) throw failure("APPLICATIONS_CLOSE_FAILED");
    }
  };
  const net = {
    createServer() {
      const server = new EventEmitter(); server.listening = false; server.closeCalls = 0; server.port = control.ports[servers.length]; servers.push(server);
      server.listen = (address, callback) => { assert.deepEqual(copy(address), { host: "127.0.0.1", port: 0, exclusive: true }); server.listening = true; queueMicrotask(callback); return server; };
      server.address = () => ({ address: control.badPortAddress ? "0.0.0.0" : "127.0.0.1", port: server.port });
      server.close = callback => { server.closeCalls++; server.listening = false; queueMicrotask(() => callback(null)); };
      return server;
    }
  };
  function triggerPostHttp() {
    if (control.postHttp === "source") put(`${repo}/backend/src/main/AfterHealth.java`, "source changed during HTTP");
    if (["backend", "frontend"].includes(control.postHttp)) control.notReady = control.postHttp;
    if (control.postHttp === "services") control.serviceDrift = true;
    if (control.postHttp === "cancel") control.cancelled = true;
  }
  const http = {
    get(url, options, callback) {
      assert.equal(options.agent, false); assert.equal(options.headers.Connection, "close");
      const request = new EventEmitter(); request.url = String(url); request.destroyCalls = 0; request.drips = 0;
      request.destroy = () => { request.destroyCalls++; };
      request.setTimeout = () => { throw failure("IDLE_TIMEOUT_IS_NOT_AN_ABSOLUTE_DEADLINE"); };
      requests.push(request); const index = requests.length;
      queueMicrotask(() => {
        const response = new EventEmitter(); response.statusCode = 200; callback(response);
        if (control.dripHttp) {
          for (let chunk = 0; chunk < 8; chunk++) { request.drips++; response.emit("data", Buffer.from(" ")); }
          assert.equal(timers.size, 1); const [timer] = timers.values(); assert.equal(timer.delay, 2000); now += 2000; timer.callback(); return;
        }
        const body = index === 3 ? '<div id="app"></div><script type="module" src="/src/main.ts"></script>'
          : JSON.stringify({ status: "UP", service: "bld-erp", devBuildFingerprint: "f".repeat(64), testInventoryAdjustmentApi: true });
        response.emit("data", Buffer.from(body)); if (index === 3) triggerPostHttp(); response.emit("end");
      });
      return request;
    }
  };
  const processDouble = { execPath: "/memory/node", argv: ["node", `${repo}/scripts/regression-owned-apps-contract.mjs`], platform: "darwin", arch: "arm64",
    on: (name, callback) => handlers.set(name, callback), removeListener: name => handlers.delete(name) };
  const context = createContext({ Buffer, URL, process: processDouble,
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }, console: { log: value => { output = JSON.parse(value); } } });
  const synthetic = (name, exports) => new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context, identifier: name });
  const resources = { RunResources, repoRoot: repo, digest, requireThat,
    acquireLayerLease(id, selected) {
      assert.equal(id, runId); assert.equal(selected, scope); order.push("lease-acquire");
      return { release() { order.push("lease-release"); if (control.sourceOnRelease) put(`${repo}/scripts/helpers/regression-owned-runtime.mjs`, "changed after runtime close"); } };
    } };
  const modules = new Map([
    ["node:fs", synthetic("fs", fs)], ["node:path", synthetic("path", { default: path })], ["node:util", synthetic("util", { types })],
    ["node:child_process", synthetic("child", { execFileSync(command, args, options) {
      assert.equal(command, "/bin/bash"); assert.equal(args[0], "-c"); assert.equal(options.cwd, repo);
      assert.equal(options.env.PATH, "/usr/bin:/bin:/usr/sbin:/sbin"); order.push(`probe:${args[2]}`);
      return args[2] === "owned-java" ? "/memory/jdk\n" : "f".repeat(64) + "\n";
    } })],
    ["node:http", synthetic("http", { default: http })], ["node:net", synthetic("net", { default: net })],
    ["node:os", synthetic("os", { homedir: () => "/memory/home", availableParallelism: () => 4, totalmem: () => 16 * 1024 ** 3 })],
    ["node:perf_hooks", synthetic("clock", { performance: { now: () => ++now } })],
    ["node:timers/promises", synthetic("sleep", { setTimeout: async duration => { now += duration; } })],
    ["node:crypto", synthetic("crypto", { randomUUID: () => runId })], ["node:assert/strict", synthetic("assert", { default: assert })],
    ["./layered-regression-resources.mjs", synthetic("resources", resources)],
    ["./layered-regression-postgres.mjs", synthetic("services", services)], ["./regression-owned-app-processes.mjs", synthetic("processes", processes)]
  ]);
  const link = specifier => {
    const key = specifier.startsWith("./helpers/") ? `./${specifier.slice(10)}` : specifier;
    const imported = modules.get(key); assert(imported, `unexpected dependency ${specifier}`); return imported;
  };
  const realInputs = new SourceTextModule(inputsSource, { context }); await realInputs.link(link); await realInputs.evaluate();
  modules.set("./layered-regression-inputs.mjs", synthetic("inputs", {
    sourceTreeDigest: realInputs.namespace.sourceTreeDigest,
    resolveCachedMaven() { if (control.mavenMissing) throw failure("MAVEN_DISTRIBUTION_NOT_CACHED"); return { executable: "/memory/mvn" }; }
  }));
  modules.set("./regression-owned-runtime-context.mjs", new SourceTextModule(descriptorSource, { context }));
  const module = new SourceTextModule(runtimeSource, { context, identifier: `${repo}/scripts/helpers/regression-owned-runtime.mjs` });
  modules.set("./regression-owned-runtime.mjs", module); await module.link(link); await module.evaluate();
  const api = module.namespace;
  const check = () => {
    if (control.cancelOnPort && run.state.resources.some(item => item.kind === "port-selection" && item.status === "CREATED")) throw failure("CANCELLED_AFTER_PORT_BIND");
    if (control.cancelled) throw failure("CANCELLED_AFTER_HTTP");
  };
  return { api, run, control, nodes, put, order, releases, launches, requests, servers, timers, check, failureHooks,
    async start(runtimeOptions) { const capability = api.prepareOwnedRuntimeInputs(); return api.startOwnedRuntime(run, capability, check, runtimeOptions); },
    async outer() {
      const timing = new SourceTextModule(timingSource, { context }); modules.set("./test-stage-timing.mjs", timing);
      const outer = new SourceTextModule(outerSource, { context }); await outer.link(link); await outer.evaluate();
      assert.equal(handlers.size, 0); return { output, exitCode: processDouble.exitCode };
    } };
}

test("a forged preparation capability, invalid owner or missing offline Maven cannot allocate resources", async () => {
  const h = await fixture(), capability = h.api.prepareOwnedRuntimeInputs();
  for (const fake of [{}, { ...capability }, Object.freeze({})]) {
    await assert.rejects(() => h.api.startOwnedRuntime(h.run, fake)); assert.equal(h.run.state.resources.length, 0);
  }
  h.run.state.owner = "A226"; await assert.rejects(() => h.api.startOwnedRuntime(h.run, capability));
  assert.equal(h.servers.length, 0); assert.equal(h.releases.length, 0);
  const missing = await fixture({ mavenMissing: true });
  assert.throws(() => missing.api.prepareOwnedRuntimeInputs(), error => error.code === "MAVEN_DISTRIBUTION_NOT_CACHED");
  assert.equal(missing.run.state.resources.length, 0);
});

test("normal runtime closes port probes, validates direct and proxied health, then closes apps, services and four trees", async () => {
  const h = await fixture(); const targets = await h.start();
  assert.equal(targets.apiBase, "http://127.0.0.1:18081"); assert.equal(targets.frontendBase, "http://127.0.0.1:15174");
  assert.deepEqual(h.releases, ["backend", "frontend"]); assert(h.launches.every(call => call.hasFinalCheck));
  assert.equal(h.launches[0].input.password, "PRIVATE_DB_PASSWORD"); assert(!Object.hasOwn(h.launches[1].input, "password"));
  assert(!JSON.stringify(h.run.state).includes("PRIVATE_DB_PASSWORD"));
  assert(h.servers.every(server => !server.listening && server.closeCalls === 1));
  const result = await h.api.verifyOwnedRuntime(h.run, h.check); assert.equal(result.sourceUnchanged, true);
  assert.equal(h.requests.length, 3); assert(h.requests.every(request => request.destroyCalls === 1)); assert.equal(h.timers.size, 0);
  const closed = await h.api.closeOwnedRuntime(h.run); assert.equal(closed.stopped, true);
  assert.deepEqual(h.order.filter(event => event.startsWith("application-close") || event === "services-close" || event.startsWith("seal:")),
    ["application-close:frontend", "application-close:backend", "services-close", "seal:tmp", "seal:private", "seal:build", "seal:vite-cache"]);
});

test("directory final-save failure still seals the exact CREATED tree that never returned to the caller", async () => {
  const h = await fixture({ directorySaveFailure: "vite-cache" });
  await assert.rejects(() => h.start(), error => error.code === "DIRECTORY_FINAL_SAVE_FAILED");
  assert.equal(h.run.state.resources.find(item => item.relative === "vite-cache").status, "CREATED");
  assert(!h.order.includes("services-start")); await h.api.closeOwnedRuntime(h.run);
  assert.deepEqual(h.order.filter(event => event.startsWith("seal:")), ["seal:tmp", "seal:private", "seal:build", "seal:vite-cache"]);
  assert(h.run.state.resources.every(item => item.status === "SEALED"));
});

test("port cancellation, unsafe address and duplicate targets close probes before any application release", async () => {
  for (const options of [{ cancelOnPort: true }, { badPortAddress: true }, { ports: [18081, 18081] }]) {
    const h = await fixture(options); await assert.rejects(() => h.start());
    assert(h.servers.length > 0); assert(h.servers.every(server => !server.listening && server.closeCalls === 1));
    assert(h.run.state.resources.filter(item => item.kind === "port-selection").every(item => item.status === "RELEASED"));
    assert.deepEqual(h.releases, []); await h.api.closeOwnedRuntime(h.run);
  }
});

test("each role receives the full-source final release check, including newly added source files", async () => {
  for (const role of ["backend", "frontend"]) {
    const h = await fixture({ sourceBeforeRelease: role });
    await assert.rejects(() => h.start(), error => error.code === "OWNED_APPLICATION_SOURCE_CHANGED");
    assert(!h.releases.includes(role)); assert.deepEqual(h.releases, role === "backend" ? [] : ["backend"]);
    const closed = await h.api.closeOwnedRuntime(h.run); assert.equal(closed.stopped, false);
    assert(closed.errors.some(error => error.operation === "application-source-verification"));
  }
});

test("after all HTTP responses, changed listener, service, source or cancellation prevents a health pass", async () => {
  for (const postHttp of ["backend", "frontend", "services", "source", "cancel"]) {
    const h = await fixture({ postHttp }); await h.start();
    await assert.rejects(() => h.api.verifyOwnedRuntime(h.run, h.check));
    assert.equal(h.requests.length, 3); assert(h.requests.every(request => request.destroyCalls === 1)); assert.equal(h.timers.size, 0);
    await h.api.closeOwnedRuntime(h.run);
  }
});

test("a continuously dripping HTTP response is destroyed by the independent absolute two-second timer", async () => {
  const h = await fixture({ dripHttp: true }); await h.start();
  await assert.rejects(() => h.api.verifyOwnedRuntime(h.run, h.check), error => error.code === "OWNED_HTTP_TIMEOUT");
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].drips, 8); assert.equal(h.requests[0].destroyCalls, 1);
  assert.equal(h.timers.size, 0); await h.api.closeOwnedRuntime(h.run);
});

test("close attempts services and every tree after application or seal failure and detects escaped output", async () => {
  const h = await fixture({ applicationsFail: true, servicesFail: true, sealFailure: "private" }); await h.start();
  h.put(`${repo}/frontend/node_modules/.vite/unowned-cache`, "unexpected producer output");
  const closed = await h.api.closeOwnedRuntime(h.run); assert.equal(closed.stopped, false);
  assert.deepEqual(h.order.filter(event => event.startsWith("seal:")), ["seal:tmp", "seal:private", "seal:build", "seal:vite-cache"]);
  assert(closed.errors.some(error => error.operation === "applications-close")); assert(closed.errors.some(error => error.operation === "services-close"));
  assert(closed.errors.some(error => error.code === "APPLICATION_OUTPUT_ESCAPED_TASK_ROOT"));
  assert.equal(h.run.state.cleanup, "CLEANUP_PENDING");
});

test("the real outer contract keeps its first failure and attempts files and lease after all close receipts fail", async () => {
  const h = await fixture({ sourceBeforeRelease: "frontend", applicationsFail: true, servicesFail: true, closeSavesFail: true, filesFail: true });
  const result = await h.outer();
  assert.equal(result.output.ok, false); assert.equal(result.output.business, "FAIL");
  assert.equal(result.output.firstError.code, "OWNED_APPLICATION_SOURCE_CHANGED");
  const expected = ["application-close:frontend", "application-close:backend", "services-close", "seal:tmp", "seal:private", "seal:build", "seal:vite-cache", "files", "lease-release"];
  assert.deepEqual(h.order.filter(event => expected.includes(event)), expected);
  assert.equal(h.run.state.lease.status, "RELEASED"); assert.equal(result.exitCode, 2);
});

test("the real outer contract rejects final source drift after an otherwise successful health and close", async () => {
  const h = await fixture({ sourceOnRelease: true }); const result = await h.outer();
  assert.equal(result.output.ok, false); assert.equal(result.output.business, "FAIL"); assert.equal(result.output.sourceUnchanged, false);
  assert.equal(result.output.firstError.code, "EXECUTION_SOURCE_CHANGED"); assert.equal(result.exitCode, 1);
  assert(h.order.includes("files")); assert(h.order.includes("lease-release"));
});

test("runtime rejects unsupported failure callbacks before state, services, ports or applications are allocated", async () => {
  for (const onFailure of [null, false, "callback", {}, async () => {}, function* () {}, new Proxy(() => {}, {})]) {
    const h = await fixture(), capability = h.api.prepareOwnedRuntimeInputs();
    const orderBefore = [...h.order];
    await assert.rejects(() => h.api.startOwnedRuntime(h.run, capability, h.check, { onFailure }),
      error => error.code === "OWNED_APPLICATION_FAILURE_NOTIFY_INVALID");
    assert.equal(h.run.state.resources.length, 0); assert.equal(h.run.state.applicationSourceBinding, undefined);
    assert.equal(h.control.saves, 0);
    assert.deepEqual(h.order, orderBefore); assert.equal(h.servers.length, 0); assert.equal(h.launches.length, 0);
    assert.equal(h.failureHooks.size, 0);
  }
});

test("runtime shares one failure latch across both roles and notifies the parent once before cleanup", async () => {
  const h = await fixture(), notices = [], parentResult = new Promise(() => {});
  await h.start({ onFailure(notice) { notices.push(notice); return parentResult; } });
  const backend = h.failureHooks.get("backend"), frontend = h.failureHooks.get("frontend");
  assert.equal(typeof backend, "function"); assert.equal(frontend, backend);
  const first = Object.freeze({ role: "backend", runId, code: "OWNED_APPLICATION_SUPERVISOR_CHANGED" });
  assert.equal(backend(first), parentResult, "the app helper must receive the result to enforce its synchronous callback contract");
  frontend(Object.freeze({ role: "frontend", runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" }));
  backend(first);
  assert.deepEqual(notices, [first]); assert.equal(notices[0], first);
  assert.equal(h.order.filter(event => event.startsWith("application-close:")).length, 0);
  assert.equal((await h.api.closeOwnedRuntime(h.run)).stopped, true);
  assert.deepEqual(h.order.filter(event => event.startsWith("application-close:") || event === "services-close"),
    ["application-close:frontend", "application-close:backend", "services-close"]);
  assert.equal(notices.length, 1);
});

test("runtime latches before parent reentry or throw and leaves exact cleanup available", async () => {
  const h = await fixture(), notices = [], thrown = failure("PARENT_NOTIFY_FAILED");
  const first = Object.freeze({ role: "backend", runId, code: "OWNED_APPLICATION_SUPERVISOR_CHANGED" });
  const later = Object.freeze({ role: "frontend", runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" });
  await h.start({ onFailure(notice) {
    notices.push(notice); h.failureHooks.get("frontend")(later); throw thrown;
  } });
  assert.throws(() => h.failureHooks.get("backend")(first), error => error === thrown);
  assert.doesNotThrow(() => h.failureHooks.get("frontend")(later));
  assert.doesNotThrow(() => h.failureHooks.get("backend")(first));
  assert.deepEqual(notices, [first]); assert.equal((await h.api.closeOwnedRuntime(h.run)).stopped, true);
});

test("a launch-time role failure blocks later publication with or without a parent callback and preserves cleanup", async () => {
  for (const failureAtLaunch of ["backend", "frontend"]) {
    for (const withCallback of [false, true]) {
      const h = await fixture({ failureAtLaunch }), notices = [];
      const runtimeOptions = withCallback ? { onFailure(notice) { notices.push(notice); } } : undefined;
      await assert.rejects(() => h.start(runtimeOptions), error => error.code === "OWNED_APPLICATION_INPUT_WRITE_FAILED");
      const launched = failureAtLaunch === "backend" ? ["backend"] : ["backend", "frontend"];
      assert.deepEqual(h.releases, launched); assert.deepEqual(h.launches.map(row => row.role), launched);
      assert.equal(h.run.state.resources.some(row => row.relative === "application-frontend"), failureAtLaunch === "frontend");
      assert.equal(h.failureHooks.has("frontend"), failureAtLaunch === "frontend");
      assert.equal(notices.length, withCallback ? 1 : 0);
      if (withCallback) assert.deepEqual(copy(notices[0]), { role: failureAtLaunch, runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" });
      assert(h.servers.every(server => !server.listening && server.closeCalls === 1));
      assert.equal((await h.api.closeOwnedRuntime(h.run)).stopped, true);
      assert.deepEqual(h.order.filter(event => event.startsWith("seal:")), ["seal:tmp", "seal:private", "seal:build", "seal:vite-cache"]);
    }
  }
});

test("omitting the runtime failure callback retains the third cancellation argument and normal closure", async () => {
  const h = await fixture(), capability = h.api.prepareOwnedRuntimeInputs(); let checks = 0;
  await h.api.startOwnedRuntime(h.run, capability, () => { checks++; h.check(); });
  assert(checks > 0); assert.equal(typeof h.failureHooks.get("backend"), "function");
  assert.equal(h.failureHooks.get("backend"), h.failureHooks.get("frontend"));
  assert.doesNotThrow(() => h.failureHooks.get("backend")(Object.freeze({ role: "backend", runId, code: "OWNED_APPLICATION_INPUT_WRITE_FAILED" })));
  assert.doesNotThrow(() => h.failureHooks.get("frontend")(Object.freeze({ role: "frontend", runId, code: "OWNED_APPLICATION_SUPERVISOR_CHANGED" })));
  assert.equal((await h.api.closeOwnedRuntime(h.run)).stopped, true);
});

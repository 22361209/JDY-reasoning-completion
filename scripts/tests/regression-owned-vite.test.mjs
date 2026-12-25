import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import test from "node:test";
import { createContext, runInContext, SourceTextModule, SyntheticModule } from "node:vm";

// Only source text is read from the host. Every file, process observation,
// stdin byte and Vite lifecycle below belongs to the in-memory VM fixture.
const source = readFileSync(new URL("../helpers/regression-owned-vite.mjs", import.meta.url), "utf8");
const descriptorSource = readFileSync(new URL("../helpers/regression-owned-runtime-context.mjs", import.meta.url), "utf8");
const repo = "/memory/JDY 推理补完", scope = "A227-03", runId = "01234567-89ab-4cde-8fab-0123456789ab";
const filename = `${repo}/scripts/helpers/regression-owned-vite.mjs`, root = `${repo}/verification/runs/${scope}/${runId}`;
const sourcePaths = [
  "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
  "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
  "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js"
];
const hash = value => createHash("sha256").update(value).digest("hex");
const clone = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });

async function fixture({ changeInput, changeState, changeEnvironment, changeFiles, changeRows, rawInput,
  configDrift, duringCreate, listenFails = false, closeFails = false, stdinPipe = true, platform = "darwin" } = {}) {
  const files = new Map(), handlers = new Map(), calls = [], errors = [], reads = [];
  let inode = 10, loadCalls = 0, nodeVersion = 1;
  const put = (file, bytes, kind = "file") => {
    const node = { bytes: Buffer.from(bytes), kind, dev: 7, ino: inode++, uid: 501, nlink: kind === "file" ? 1 : 2,
      mode: kind === "file" ? 0o100600 : 0o40700, mtimeMs: nodeVersion, ctimeMs: nodeVersion };
    files.set(file, node); return node;
  };
  const identity = node => ({ device: node.dev, inode: node.ino, uid: node.uid, nlink: node.nlink,
    size: node.bytes.length, mtimeMs: node.mtimeMs, ctimeMs: node.ctimeMs, kind: node.kind,
    ...(node.kind === "file" ? { sha256: hash(node.bytes) } : {}) });
  for (const relative of sourcePaths) put(`${repo}/${relative}`, `source:${relative}`);
  const payload = { version: 1, taskId: scope, runId, role: "frontend", nonce: "a".repeat(32),
    descriptor: { version: 1, kind: "jdy-regression-owned-http-ui", taskId: scope, runId,
      ports: { api: 18081, frontend: 15174, postgres: 15432, redis: 16379 },
      containers: { postgres: "b".repeat(64), redis: "c".repeat(64) } },
    toolchain: { home: "/memory/home", javaHome: "/memory/jdk", cachedMaven: "/memory/mvn", nodeExecutable: "/memory/node" },
    backendFingerprint: "d".repeat(64) };
  const owner = { pid: 401, parentPid: 1, pgid: 401, lstart: "Mon Oct 26 10:00:00 2026", commandFingerprint: "1".repeat(64) };
  const supervisor = { pid: 501, parentPid: 401, pgid: 501, lstart: "Mon Oct 26 10:01:00 2026", commandFingerprint: "2".repeat(64) };
  const rows = [owner, supervisor, { pid: 502, parentPid: 501, pgid: 501, lstart: "Mon Oct 26 10:01:01 2026", commandFingerprint: "3".repeat(64) }];
  const live = { scope, runId, token: "lease-token", owner: clone(owner), journalIdentity: { device: 7, inode: 8, uid: 501, kind: "file" } };
  const liveNode = put(`${repo}/verification/runs/${scope}/active-run.json`, JSON.stringify(live) + "\n");
  const state = { version: 1, owner: scope, scope, runId, root, parent: clone(owner),
    lease: { ...clone(live), status: "CREATED", identity: identity(liveNode) },
    ownedApplications: { version: 1, scope, runId, descriptor: clone(payload.descriptor), toolchain: clone(payload.toolchain),
      backendFingerprint: payload.backendFingerprint,
      sourceBinding: sourcePaths.map(relative => ({ path: relative, sha256: hash(files.get(`${repo}/${relative}`).bytes) })) },
    resources: [{ kind: "process", relative: "application-frontend", role: "frontend", nonce: payload.nonce,
      groupId: 501, owner: runId, scope, status: "CREATED", launchIntent: true, launchPayloadSha256: hash(JSON.stringify(payload)),
      ledger: [{ pid: 501, parentPidAtProof: 401, pgidAtProof: 501, lstart: supervisor.lstart,
        commandFingerprint: supervisor.commandFingerprint, proof: "root" }] }] };
  for (const relative of ["tmp", "private", "vite-cache"]) {
    const node = put(`${root}/${relative}`, "", "directory");
    state.resources.push({ kind: "tree", relative, scope, owner: runId, status: "CREATED", identity: identity(node) });
  }
  const environment = { HOME: "/memory/home", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8",
    TMPDIR: `${root}/tmp`, BLD_WEB_PORT: "15174", BLD_API_BASE: "http://127.0.0.1:18081",
    ...(platform === "darwin" ? { __CF_USER_TEXT_ENCODING: "0x1F5:0x19:0x34" } : {}) };
  changeInput?.(payload); changeState?.(state); changeRows?.(rows); changeEnvironment?.(environment);
  put(`${root}/resources.json`, JSON.stringify(state) + "\n");
  changeFiles?.(files);
  const input = rawInput === undefined ? Buffer.from(JSON.stringify(payload) + "\n") : Buffer.from(rawInput);
  const processDouble = { argv: ["node", filename], pid: 502, ppid: 501, execPath: "/memory/node", env: environment, platform,
    getuid: () => 501, cwd: () => `${repo}/frontend`, exitCode: 0,
    stdin: { async *[Symbol.asyncIterator]() { yield input.subarray(0, 9); yield input.subarray(9); } },
    stderr: { write: value => errors.push(value) },
    on(name, callback) { handlers.set(name, callback); }, removeListener(name, callback) { assert.equal(handlers.get(name), callback); handlers.delete(name); } };
  const context = createContext({ process: processDouble, Buffer });
  const parseInVm = runInContext("JSON.parse", context);
  const stat = node => ({ ...node, size: node.bytes.length, isFile: () => node.kind === "file",
    isDirectory: () => node.kind === "directory", isSymbolicLink: () => node.kind === "symlink" });
  const at = file => { if (!files.has(file)) throw failure("ENOENT"); return files.get(file); };
  const fs = {
    lstatSync: file => stat(at(file)), fstatSync: fd => { assert.equal(fd, 0); return { isFIFO: () => stdinPipe }; },
    readFileSync(file) { reads.push(file); return Buffer.from(at(file).bytes); }, realpathSync: file => file
  };
  class RunResources {
    static load(id, selected) {
      loadCalls++; assert.equal(id, runId); assert.equal(selected, scope);
      return Object.assign(new RunResources(), { state: parseInVm(at(`${root}/resources.json`).bytes.toString()) });
    }
    assertRoot() { assert.equal(this.state.owner, scope); assert.equal(this.state.root, root); }
    path(resource) { assert(this.state.resources.includes(resource)); assert.equal(resource.owner, runId); assert.equal(resource.scope, scope); return `${root}/${resource.relative}`; }
  }
  const stop = signal => { assert(handlers.has(signal)); handlers.get(signal)(); };
  const vite = {
    async createServer(options) {
      calls.push({ event: "create", options: clone(options) });
      environment.NODE_ENV = "development"; // Actual Vite's resolveConfig does this.
      const config = { ...clone(options), inlineConfig: clone(options), plugins: ["existing-vue", "product-pdf-local-resources"] };
      delete config.configLoader; // Vite 7.3.5 retains this only in inlineConfig.
      configDrift?.(config); duringCreate?.({ stop, files, state, payload });
      return { config,
        async listen() {
          calls.push({ event: "listen" });
          if (listenFails) throw failure("PRIVATE_LISTEN_FAILURE_SENTINEL");
          stop("SIGTERM"); stop("SIGINT"); stop("SIGTERM");
        },
        async close() { calls.push({ event: "close" }); if (closeFails) throw failure("PRIVATE_CLOSE_FAILURE_SENTINEL"); }
      };
    }
  };
  const moduleFor = (name, exports) => new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context, identifier: name });
  const dependencies = new Map([
    ["node:fs", moduleFor("node:fs", fs)], ["node:path", moduleFor("node:path", { default: path })],
    ["node:url", moduleFor("node:url", { fileURLToPath })], ["node:util", moduleFor("node:util", { types })],
    ["./layered-regression-resources.mjs", moduleFor("resources", { RunResources, repoRoot: repo, digest: hash, processSnapshot: () => rows })],
    ["./regression-owned-app-processes.mjs", moduleFor("applications", { ownedApplicationSourcePaths: Object.freeze(sourcePaths) })]
  ]);
  const descriptor = new SourceTextModule(descriptorSource, { context });
  dependencies.set("./regression-owned-runtime-context.mjs", descriptor);
  const viteModule = moduleFor("vite", vite); await viteModule.link(() => { throw failure("UNEXPECTED_IMPORT"); }); await viteModule.evaluate();
  const module = new SourceTextModule(source, { context, identifier: filename,
    initializeImportMeta: meta => { meta.url = `file://${filename}`; },
    importModuleDynamically: async specifier => { assert.equal(specifier, "../../frontend/node_modules/vite/dist/node/index.js"); return viteModule; } });
  await module.link(specifier => { const imported = dependencies.get(specifier); assert(imported, `unexpected dependency ${specifier}`); return imported; });
  await module.evaluate();
  return { calls, errors, exitCode: processDouble.exitCode, loadCalls, reads, files, handlers,
    code: errors.length ? JSON.parse(errors.at(-1)).code : null };
}

const events = result => result.calls.map(call => call.event);

test("the authorized frontend reuses existing config and plugins with exact owned cache, proxy and graceful close", async () => {
  const result = await fixture(); assert.equal(result.exitCode, 0); assert.equal(result.errors.length, 0);
  assert.deepEqual(events(result), ["create", "listen", "close"]); assert.equal(result.handlers.size, 0);
  const options = result.calls[0].options;
  assert.equal(options.root, `${repo}/frontend`); assert.equal(options.configFile, `${repo}/frontend/vite.config.ts`);
  assert.equal(options.configLoader, "runner"); assert.equal(options.cacheDir, `${root}/vite-cache`);
  assert.equal(Object.hasOwn(options, "plugins"), false, "the entry must reuse config plugins rather than replace them");
  assert.deepEqual(options.server, { host: "127.0.0.1", port: 15174, strictPort: true, open: false, proxy: { "/api": "http://127.0.0.1:18081" } });
  assert.equal(result.loadCalls, 2);
});

test("secrets, extra fields, another role/run, wrong nonce and standard ports cannot reach Vite", async () => {
  const changes = [input => { input.password = "SECRET_SENTINEL"; }, input => { input.options = { cacheDir: "/foreign" }; },
    input => { input.role = "backend"; }, input => { input.runId = "11234567-89ab-4cde-8fab-0123456789ab"; },
    input => { input.nonce = "f".repeat(32); }, input => { input.descriptor.ports.api = 8080; },
    input => { input.toolchain.nodeExecutable = "/memory/../foreign"; }];
  for (const changeInput of changes) {
    const result = await fixture({ changeInput }); assert.notEqual(result.exitCode, 0); assert.deepEqual(events(result), []);
    assert(!result.errors.join("").includes("SECRET_SENTINEL")); assert(!result.errors.join("").includes("/foreign"));
  }
});

test("stdin must be a bounded private pipe containing exactly one complete JSON line", async () => {
  for (const options of [{ stdinPipe: false }, { rawInput: "" }, { rawInput: "{}\n{}\n" }, { rawInput: "x".repeat(16385) },
    { rawInput: Buffer.from([0xff, 0x0a]) }]) {
    const result = await fixture(options); assert.notEqual(result.exitCode, 0); assert.deepEqual(events(result), []); assert.equal(result.loadCalls, 0);
  }
});

test("environment injection and changed supervisor ancestry or ledger proof reject before creation", async () => {
  for (const options of [
    { changeEnvironment: env => { env.NODE_OPTIONS = "--import=SECRET_SENTINEL"; } },
    { changeEnvironment: env => { env.PATH = "/foreign"; } },
    { changeEnvironment: env => { env.TMPDIR = "/foreign"; } },
    { changeEnvironment: env => { env.BLD_API_BASE = "http://127.0.0.1:8080"; } },
    { changeRows: rows => { rows[1].parentPid = 999; } }, { changeRows: rows => { rows[1].lstart = "reused PID"; } },
    { changeRows: rows => { rows[2].pgid = 999; } }, { changeRows: rows => { rows.splice(0, 1); } },
    { changeState: state => { state.resources[0].launchPayloadSha256 = "0".repeat(64); } },
    { changeState: state => { state.resources[0].launchIntent = false; } }
  ]) {
    const result = await fixture(options); assert.notEqual(result.exitCode, 0); assert.deepEqual(events(result), []);
    assert(!result.errors.join("").includes("SECRET_SENTINEL"));
  }
});

test("macOS system text encoding is bounded to the current UID and rechecked before listening", async () => {
  const lowercase = await fixture({ changeEnvironment: env => { env.__CF_USER_TEXT_ENCODING = "0x1f5:0x19:0x34"; } });
  assert.equal(lowercase.exitCode, 0); assert.deepEqual(events(lowercase), ["create", "listen", "close"]);
  const otherPlatform = await fixture({ platform: "linux" }); assert.equal(otherPlatform.exitCode, 0);
  for (const value of ["0x1F6:0x19:0x34", "0x01F5:0x19:0x34", "0x1F5:0x19:0x34\n", "0x1F5:0x123456789:0x34", "SECRET_SENTINEL"]) {
    const result = await fixture({ changeEnvironment: env => { env.__CF_USER_TEXT_ENCODING = value; } });
    assert.equal(result.code, "OWNED_VITE_ENVIRONMENT_UNPROVEN"); assert.deepEqual(events(result), []);
    assert(!result.errors.join("").includes("SECRET_SENTINEL"));
  }
  const foreignPlatform = await fixture({ platform: "linux", changeEnvironment: env => { env.__CF_USER_TEXT_ENCODING = "0x1F5:0x19:0x34"; } });
  assert.equal(foreignPlatform.code, "OWNED_VITE_ENVIRONMENT_UNPROVEN"); assert.deepEqual(events(foreignPlatform), []);
  const extra = await fixture({ changeEnvironment: env => { env.UNREGISTERED_ENV = "SECRET_SENTINEL"; } });
  assert.equal(extra.code, "OWNED_VITE_ENVIRONMENT_UNPROVEN"); assert.deepEqual(events(extra), []);
  let environment;
  const changed = await fixture({ changeEnvironment: env => { environment = env; }, duringCreate: () => { environment.__CF_USER_TEXT_ENCODING = "0x1F6:0x19:0x34"; } });
  assert.equal(changed.code, "OWNED_VITE_ENVIRONMENT_UNPROVEN"); assert.deepEqual(events(changed), ["create", "close"]);
});

test("missing or unsafe existing state never invokes resource recovery, and lease/directory drift grants no writes", async () => {
  for (const changeFiles of [files => files.delete(`${root}/resources.json`), files => { files.get(`${root}/resources.json`).kind = "symlink"; },
    files => { files.get(`${root}/resources.json`).nlink = 2; }]) {
    const result = await fixture({ changeFiles }); assert.notEqual(result.exitCode, 0); assert.equal(result.loadCalls, 0); assert.deepEqual(events(result), []);
  }
  for (const options of [
    { changeState: state => { state.lease.status = "RELEASED"; } },
    { changeFiles: files => { files.get(`${repo}/verification/runs/${scope}/active-run.json`).bytes = Buffer.from("{}\n"); } },
    { changeFiles: files => { files.get(`${root}/vite-cache`).ino++; } },
    { changeFiles: files => { files.get(`${root}/tmp`).mode = 0o40777; } },
    { changeState: state => { state.resources.find(item => item.relative === "private").status = "RELEASED"; } }
  ]) {
    const result = await fixture(options); assert.notEqual(result.exitCode, 0); assert.deepEqual(events(result), []);
  }
});

test("source bindings cannot authorize arbitrary paths and are checked again before listening", async () => {
  for (const options of [
    { changeState: state => { state.ownedApplications.sourceBinding[0].path = "/foreign/SECRET_SENTINEL"; } },
    { changeFiles: files => { files.get(`${repo}/frontend/vite.config.ts`).bytes = Buffer.from("changed"); } }
  ]) {
    const result = await fixture(options); assert.notEqual(result.exitCode, 0); assert.deepEqual(events(result), []);
    assert(!result.reads.some(file => file.startsWith("/foreign")));
  }
  const drift = await fixture({ duringCreate: ({ files }) => { files.get(filename).bytes = Buffer.from("changed after create"); } });
  assert.deepEqual(events(drift), ["create", "close"]); assert.equal(drift.code, "OWNED_VITE_SOURCE_UNPROVEN");
});

test("resolved cache, origin, port or loader drift closes the server without listening", async () => {
  for (const configDrift of [config => { config.cacheDir = `${repo}/frontend/node_modules/.vite`; },
    config => { config.server.proxy["/api"] = "http://127.0.0.1:8080"; }, config => { config.server.port++; },
    config => { config.inlineConfig.configLoader = "bundle"; }, config => { config.server.host = "0.0.0.0"; }]) {
    const result = await fixture({ configDrift });
    assert.equal(result.code, "OWNED_VITE_CONFIG_CHANGED"); assert.deepEqual(events(result), ["create", "close"]); assert.equal(result.handlers.size, 0);
  }
});

test("cancellation during creation skips listen; listen/close failures close exactly once and stay redacted", async () => {
  const cancelled = await fixture({ duringCreate: ({ stop }) => { stop("SIGTERM"); stop("SIGINT"); } });
  assert.equal(cancelled.exitCode, 0); assert.deepEqual(events(cancelled), ["create", "close"]);
  for (const options of [{ listenFails: true }, { closeFails: true }, { listenFails: true, closeFails: true }]) {
    const result = await fixture(options);
    assert.equal(result.code, "OWNED_VITE_START_FAILED"); assert.deepEqual(events(result), ["create", "listen", "close"]);
    assert(!result.errors.join("").includes("SENTINEL")); assert.equal(result.handlers.size, 0);
  }
});

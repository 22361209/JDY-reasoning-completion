import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

// Load the production modules against an in-memory filesystem, Docker engine,
// and already-authorized context. These tests never create files or services.
const helper = new URL("../helpers/", import.meta.url);
const source = name => readFileSync(new URL(name, helper), "utf8");
const copy = value => JSON.parse(JSON.stringify(value));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const runId = "01234567-89ab-4cde-8fab-0123456789ab", suiteId = runId.replaceAll("-", "");
const guardToken = "c".repeat(32), root = `/memory/verification/runs/A227-03/${runId}`;
const executable = "/Applications/Docker.app/Contents/Resources/bin/docker", socket = "/memory/home/.docker/run/docker.sock";
const daemonId = "12345678-1234-1234-1234-123456789abc";
const synthetic = (context, name, values) => new SyntheticModule(Object.keys(values), function () {
  for (const [key, value] of Object.entries(values)) this.setExport(key, value);
}, { context, identifier: name });

function service(role, index) {
  const id = (index ? "b" : "a").repeat(64), image = `sha256:${(index ? "e" : "d").repeat(64)}`;
  const port = index ? 16379 : 15432, containerPort = index ? 6379 : 5432;
  const environment = index ? ["PATH=/usr/bin:/bin"] : ["POSTGRES_USER=jdy", "POSTGRES_DB=jdy_erp", "POSTGRES_PASSWORD=PRIVATE_MEMORY_SENTINEL"];
  const item = { Id: id, Name: `/jdy-a22703-${runId}-${role}`, Created: "2026-10-26T00:00:00Z", Image: image,
    RestartCount: 0, State: { Status: "running", Running: true, Paused: false, Restarting: false, Dead: false, StartedAt: "2026-10-26T00:01:00Z", Health: { Status: "healthy" } },
    Mounts: [], Config: { Image: image, Labels: { "jdy.regression.scope": "A227-03", "jdy.regression.run": runId, "jdy.regression.role": role },
      Cmd: index ? ["redis-server", "--save", "", "--appendonly", "no"] : ["postgres"], Entrypoint: ["docker-entrypoint.sh"], User: "", Env: environment,
      Healthcheck: { Test: ["CMD-SHELL", index ? "redis-cli -n 0 ping" : "pg_isready -U jdy -d jdy_erp"], Interval: 1_000_000_000, Timeout: 3_000_000_000, Retries: 30 } },
    HostConfig: { Binds: null, Tmpfs: index ? { "/data": "rw,nosuid,size=64m" } : { "/var/lib/postgresql/data": "rw,nosuid,size=768m" },
      PortBindings: { [`${containerPort}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: "" }] }, NetworkMode: "bridge", Privileged: false,
      PidMode: "", AutoRemove: false, ReadonlyRootfs: false, CapAdd: null, SecurityOpt: null, RestartPolicy: { Name: "no", MaximumRetryCount: 0 } },
    NetworkSettings: { Ports: { [`${containerPort}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: String(port) }] }, Networks: { bridge: {} } } };
  const environmentSha256 = hash(JSON.stringify([...environment].sort()));
  const createdSnapshot = { id, name: item.Name, created: item.Created, image,
    config: { image, labels: copy(item.Config.Labels), command: copy(item.Config.Cmd), entrypoint: copy(item.Config.Entrypoint), user: "", environmentSha256,
      healthcheck: copy(item.Config.Healthcheck) }, host: copy(item.HostConfig), mounts: [] };
  return { item, resource: { kind: "container", relative: `runtime-${role}`, scope: "A227-03", owner: runId,
    role, status: "CREATED", pending: null, name: item.Name.slice(1), id, image,
    imageReference: `docker.io/library/${index ? "redis:7" : "postgres:16"}`, startedAt: item.State.StartedAt,
    port, environmentSha256, createdSnapshot } };
}

async function dockerFixture({ owned = true } = {}) {
  const calls = [], control = { valid: true, onCommand: null, onRequest: null }, services = [service("postgres", 0), service("redis", 1)];
  const targets = { runId, suiteRunId: suiteId, paths: { runRoot: root }, postgres: { container: services[0].item.Id, port: 15432 }, redis: { container: services[1].item.Id, port: 16379 } };
  const endpoint = { executable: { device: "7", inode: "11", size: 10, sha256: hash("docker-cli") }, socket: { device: "7", inode: "12" } };
  const state = { version: 1, scope: "A227-03", owner: "A227-03", runId, root,
    rootIdentity: { device: 7, inode: 14, uid: 501, kind: "directory", nlink: 2, size: 96, mtimeMs: 1, ctimeMs: 1 },
    ownedRuntimeServices: { version: 1, scope: "A227-03", runId, phase: "READY", docker: { endpoint, daemonId } },
    resources: services.map(row => row.resource) };
  const fs = { lstatSync(file) {
    calls.push({ op: "lstat", file });
    const common = { dev: 7, uid: 501, nlink: 1, mode: 0o100600, mtimeMs: 1, ctimeMs: 1, isSymbolicLink: () => false };
    // RunResources records creation metadata; adding registered children may
    // change directory metadata without changing its stable identity.
    if (file === root) return { ...common, ino: 14, mode: 0o40700, nlink: 4, size: 192, mtimeMs: 2, ctimeMs: 3, isDirectory: () => true };
    if (file === executable) return { ...common, ino: 11, size: 10, isFile: () => true, isSocket: () => false };
    if (file === socket) return { ...common, ino: 12, size: 0, isFile: () => false, isSocket: () => true };
    if (file === `${root}/resources.json`) return { ...common, ino: control.resourceInode ?? 13, mode: control.resourceMode ?? common.mode,
      nlink: control.resourceLinks ?? 1, size: Buffer.byteLength(JSON.stringify(state)), isFile: () => true, isSocket: () => false,
      isSymbolicLink: () => control.resourceSymlink === true };
    assert.fail(`unexpected file ${file}`);
  }, readFileSync(file, encoding) {
    calls.push({ op: "read", file });
    const bytes = file === executable ? Buffer.from("docker-cli") : file === `${root}/resources.json` ? Buffer.from(JSON.stringify(state)) : null;
    assert(bytes, `unexpected read ${file}`); return encoding ? bytes.toString() : bytes;
  }, constants, openSync(file) { assert.equal(file, `${root}/resources.json`); return 10; },
    closeSync(fd) { assert.equal(fd, 10); }, fstatSync(fd) { assert.equal(fd, 10); return fs.lstatSync(`${root}/resources.json`); },
    readSync(fd, output, offset, length, position) { assert.equal(fd, 10);
      const count = Buffer.from(JSON.stringify(state)).copy(output, offset, position, position + length); control.onResourceRead?.(); return count; }
  };
  const legacyItems = services.map(({ item }, index) => ({ ...copy(item), Name: index ? "/jdy-erp-redis" : "/jdy-erp-postgres",
    Config: { ...copy(item.Config), Image: index ? "redis:7" : "postgres:16", Labels: { "com.docker.compose.project": "infra", "com.docker.compose.service": index ? "redis" : "postgres", "com.docker.compose.oneoff": "False" } } }));
  const exec = (command, args, options) => {
    calls.push({ op: "exec", command, args: copy(args), options: copy(options) });
    assert.equal(command, executable); assert.deepEqual(copy(args.slice(0, 2)), ["--host", `unix://${socket}`]);
    assert(!Object.hasOwn(options.env, "PGPASSWORD")); assert(!Object.hasOwn(options.env, "DOCKER_HOST"));
    control.onCommand?.(args);
    if (args[2] === "info") return JSON.stringify({ ID: daemonId });
    assert.equal(args[2], "inspect");
    return JSON.stringify(owned ? services.map(row => row.item) : legacyItems);
  };
  const http = { request(options) {
    const request = new EventEmitter(); let body = "";
    request.setTimeout = () => request; request.destroy = error => request.emit("error", error);
    request.write = value => { body += value; }; request.end = () => queueMicrotask(() => {
      const event = { op: "request", ...options, body: body ? JSON.parse(body) : null }; calls.push(event);
      control.onRequest?.(event);
      let value;
      if (options.path === "/info") value = { ID: control.daemonId ?? daemonId };
      else if (/^\/containers\/[0-9a-f]{64}\/json$/.test(options.path)) {
        const id = options.path.split("/")[2]; value = (owned ? services.map(row => row.item) : legacyItems).find(item => item.Id === id);
      } else if (/^\/containers\/[0-9a-f]{64}\/exec$/.test(options.path)) value = { Id: "f".repeat(64) };
      else if (/^\/exec\/[0-9a-f]{64}\/json$/.test(options.path)) value = { Running: false, ExitCode: 0 };
      else if (/^\/exec\/[0-9a-f]{64}\/start$/.test(options.path)) value = {};
      else assert.fail(`unexpected engine endpoint ${options.path}`);
      const response = new EventEmitter(); response.statusCode = 200; request.emit("response", response);
      response.emit("data", Buffer.from(JSON.stringify(value))); response.emit("end");
    }); return request;
  } };
  const context = createContext({ Buffer, URL, process: { getuid: () => 501 } });
  const modules = new Map([
    ["node:crypto", synthetic(context, "crypto", { createHash: crypto.createHash })],
    ["node:fs", synthetic(context, "fs", fs)], ["node:http", synthetic(context, "http", { default: http })],
    ["node:os", synthetic(context, "os", { homedir: () => "/memory/home" })], ["node:path", synthetic(context, "path", { default: path })],
    ["./regression-owned-auth-context.mjs", synthetic(context, "context", { ownedAuthTargets() {
      calls.push({ op: "context" }); if (!control.valid) throw new Error("OWNED_AUTH_CONTEXT_UNPROVEN"); return owned ? targets : null;
    } })]
  ]);
  const module = new SourceTextModule(source("regression-docker-lease.mjs"), { context,
    initializeImportMeta(meta) { meta.dirname = "/memory/scripts/helpers"; } });
  await module.link(name => { assert(modules.has(name), `unexpected Docker import ${name}`); return modules.get(name); });
  await module.evaluate();
  const capture = () => module.namespace.captureRegressionDockerOwnershipSync({ execFileSync: exec });
  const intent = (ownership, role = "postgres") => {
    const container = owned ? services.find(row => row.resource.role === role).item.Id : `jdy-erp-${role}`;
    const value = ownership.containers[container];
    return { id: "1".repeat(32), container, containerId: value.id, containerStartedAt: value.startedAt, daemonId: ownership.daemonId,
      endpointFingerprint: ownership.endpointFingerprint, imageId: value.imageId, tool: role === "postgres" ? "psql" : "redis-cli",
      applicationName: role === "postgres" ? `jdy_regression_${"1".repeat(32)}` : "",
      ...(owned ? { targetKind: "a227-03", runtimeRunId: runId, role, port: value.port, serviceShapeSha256: value.serviceShapeSha256 } : {}) };
  };
  return { api: module.namespace, calls, control, services, state, targets, capture, intent };
}

test("owned integration Docker capture binds exact IDs and canonical endpoint while legacy keeps its names", async () => {
  for (const owned of [false, true]) {
    const f = await dockerFixture({ owned }), ownership = f.capture();
    assert.equal(ownership.version, owned ? 2 : 1);
    const inspect = f.calls.find(row => row.op === "exec" && row.args[2] === "inspect");
    assert.deepEqual(inspect.args.slice(3), owned ? f.services.map(row => row.item.Id) : ["jdy-erp-postgres", "jdy-erp-redis"]);
    assert.equal(Object.isFrozen(ownership), true);
    if (owned) {
      assert.deepEqual(Object.keys(f.state.rootIdentity).sort(), ["ctimeMs", "device", "inode", "kind", "mtimeMs", "nlink", "size", "uid"]);
      assert.equal(ownership.targetKind, "a227-03"); assert.equal(ownership.runtimeRunId, runId);
      assert(!JSON.stringify(ownership).includes("PRIVATE_MEMORY_SENTINEL"));
      assert(f.calls.filter(row => row.op === "context").length >= 2, "capture must bracket observations with live context proof");
    }
    for (const role of ["postgres", "redis"]) assert.deepEqual(copy(f.api.normalizeRegressionDockerLeaseIntent(f.intent(ownership, role))), f.intent(ownership, role));
  }
});

test("owned integration Docker capture rejects rewritten service proof context loss and live shape drift", async () => {
  for (const patch of [{ device: 8 }, { inode: 15 }, { uid: 502 }, { kind: "file" }]) {
    const f = await dockerFixture(); Object.assign(f.state.rootIdentity, patch);
    assert.throws(f.capture, /regression owned Docker resource owner is invalid/);
  }
  for (const key of ["device", "inode", "uid", "kind", "nlink", "size", "mtimeMs", "ctimeMs"]) {
    const f = await dockerFixture(); delete f.state.rootIdentity[key];
    assert.throws(f.capture, /regression owned Docker root metadata is invalid/);
  }
  for (const value of [null, [], "directory", true]) {
    const f = await dockerFixture(); f.state.rootIdentity = value;
    assert.throws(f.capture, /regression owned Docker root metadata is invalid/);
  }
  for (const patch of [{ unexpected: true }, { device: "7" }, { inode: "14" }, { uid: "501" },
    { nlink: "2" }, { nlink: 0 }, { size: "96" }, { size: -1 }, { mtimeMs: "1" }, { ctimeMs: null }]) {
    const f = await dockerFixture(); Object.assign(f.state.rootIdentity, patch);
    assert.throws(f.capture, /regression owned Docker root metadata is invalid/);
  }
  const mutations = [
    f => { f.control.resourceMode = 0o100644; },
    f => { f.control.resourceLinks = 2; },
    f => { f.control.resourceSymlink = true; },
    f => { f.control.onResourceRead = () => { f.control.resourceInode = 99; }; },
    f => { f.state.ownedRuntimeServices.docker.daemonId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"; },
    f => { f.state.resources[0].id = "9".repeat(64); },
    f => { f.services[0].item.State.StartedAt = "2026-10-26T00:02:00Z"; },
    f => { f.services[0].item.Config.Env.push("PRIVATE=CHANGED"); },
    f => { f.services[0].item.NetworkSettings.Ports["5432/tcp"][0].HostIp = "0.0.0.0"; },
    f => { f.services[0].item.HostConfig.Privileged = true; },
    f => { f.control.onCommand = args => { if (args[2] === "inspect") f.control.valid = false; }; }
  ];
  for (const mutate of mutations) { const f = await dockerFixture(); mutate(f); assert.throws(f.capture); }
});

test("owned integration Docker intent refuses mixed legacy fields role tools ports and runtime binding", async () => {
  const f = await dockerFixture(), intent = f.intent(f.capture());
  for (const patch of [{ container: "jdy-erp-postgres" }, { targetKind: "legacy" }, { runtimeRunId: suiteId },
    { role: "redis" }, { tool: "redis-cli" }, { port: 5432 }, { port: "15432" }, { serviceShapeSha256: "" },
    { runtimeRunId: "01234567-89ab-4cde-8fab-0123456789ac" }, { unexpected: true }]) {
    const changed = { ...intent, ...patch };
    if (patch.runtimeRunId?.length === 36) {
      await assert.rejects(f.api.cleanupRegressionDockerLeaseIntents({ intents: [changed], runId: suiteId, guardToken }));
    } else assert.throws(() => f.api.normalizeRegressionDockerLeaseIntent(changed));
  }
  for (const key of ["targetKind", "runtimeRunId", "role", "port", "serviceShapeSha256"]) {
    const changed = { ...intent }; delete changed[key]; assert.throws(() => f.api.normalizeRegressionDockerLeaseIntent(changed));
  }
  const redis = f.intent(f.capture(), "redis"), legacy = await dockerFixture({ owned: false });
  for (const second of [{ ...redis, id: "2".repeat(32), port: intent.port },
    { ...redis, id: "2".repeat(32), container: intent.containerId, containerId: intent.containerId },
    { ...legacy.intent(legacy.capture()), id: "2".repeat(32) }]) {
    await assert.rejects(f.api.cleanupRegressionDockerLeaseIntents({ intents: [intent, second], runId: suiteId, guardToken }));
  }
  assert.equal(f.calls.filter(row => row.op === "request").length, 0, "malformed ownership cannot reach Docker Engine");
});

test("owned integration Docker cleanup verifies before mutation and after terminal exec without stopping services", async () => {
  const f = await dockerFixture(), intent = f.intent(f.capture());
  const result = await f.api.cleanupRegressionDockerLeaseIntents({ intents: [intent], runId: suiteId, guardToken });
  assert.equal(result.ok, true); assert.deepEqual(copy(result.cleaned), [intent]);
  const requests = f.calls.filter(row => row.op === "request");
  assert.deepEqual(requests.map(row => `${row.method} ${row.path}`), ["GET /info", `GET /containers/${intent.containerId}/json`,
    `POST /containers/${intent.containerId}/exec`, `POST /exec/${"f".repeat(64)}/start`, `GET /exec/${"f".repeat(64)}/json`,
    "GET /info", `GET /containers/${intent.containerId}/json`]);
  const command = requests[2].body.Cmd;
  assert.deepEqual(command.slice(4), [suiteId, guardToken, intent.id, "/usr/bin/psql", intent.applicationName]);
  assert(requests.every(row => !/\/(stop|kill|remove|delete)/.test(row.path)));
  const before = await dockerFixture(), beforeIntent = before.intent(before.capture()); before.services[0].item.State.StartedAt = "2026-10-26T00:03:00Z";
  const refused = await before.api.cleanupRegressionDockerLeaseIntents({ intents: [beforeIntent], runId: suiteId, guardToken });
  assert.equal(refused.ok, false); assert.equal(before.calls.filter(row => row.op === "request" && row.method === "POST").length, 0);
  const after = await dockerFixture(), afterIntent = after.intent(after.capture());
  after.control.onRequest = event => { if (event.path.endsWith("/start")) after.services[0].item.HostConfig.Privileged = true; };
  const drifted = await after.api.cleanupRegressionDockerLeaseIntents({ intents: [afterIntent], runId: suiteId, guardToken });
  assert.equal(drifted.ok, false); assert.equal(drifted.cleaned.length, 0);
});

async function signedLedgerFixture(intent, { headerRunId = suiteId, tamper = null } = {}) {
  const pair = crypto.generateKeyPairSync("ed25519"), signingPublicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const canonical = (value, unsigned = false) => Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(value)
    .filter(([key]) => !unsigned || key !== "signature").sort(([a], [b]) => a.localeCompare(b)))));
  const sign = value => ({ ...value, signature: crypto.sign(null, canonical(value, true), pair.privateKey).toString("base64") });
  const header = sign({ type: "header", version: 1, runId: headerRunId, childScript: "scripts/a86-other-stock-in-regression.mjs", guardToken, signingPublicKey });
  const records = [header];
  for (const item of Array.isArray(intent) ? intent : [intent]) {
    const record = sign({ type: "docker-intent", ...item, sequence: records.length, previousHash: hash(canonical(records.at(-1))) });
    if (records.length === 1) tamper?.(record);
    records.push(record);
  }
  const bytes = Buffer.from(records.map(value => JSON.stringify(value)).join("\n") + "\n");
  const metadata = { dev: 7, ino: 19, uid: 501, nlink: 1, mode: 0o100600, size: bytes.length, isFile: () => true, isSymbolicLink: () => false };
  const fs = { constants, lstatSync: () => metadata, fstatSync: () => metadata, openSync: () => 7, closeSync() {},
    readSync(fd, output, offset, length, position) { assert.equal(fd, 7); return bytes.copy(output, offset, position, position + length); },
    fsyncSync() { assert.fail("ledger read cannot mutate"); }, renameSync() { assert.fail("ledger read cannot rename"); },
    unlinkSync() { assert.fail("ledger read cannot unlink"); }, writeSync() { assert.fail("ledger read cannot write"); } };
  const docker = await dockerFixture(), context = createContext({ Buffer, process: { getuid: () => 501 } });
  const modules = new Map([
    ["node:fs", synthetic(context, "fs", fs)], ["node:crypto", synthetic(context, "crypto", crypto)],
    ["node:path", synthetic(context, "path", { default: path })],
    ["./regression-docker-lease.mjs", synthetic(context, "lease", { normalizeRegressionDockerLeaseIntent: docker.api.normalizeRegressionDockerLeaseIntent })]
  ]);
  const module = new SourceTextModule(source("regression-detached-spawn-ledger.mjs"), { context });
  await module.link(name => { assert(modules.has(name), `unexpected ledger import ${name}`); return modules.get(name); }); await module.evaluate();
  const reference = { file: "001.detached-processes.jsonl", device: "7", inode: "19", runId: headerRunId,
    childScript: header.childScript, guardToken, signingPublicKey };
  return () => module.namespace.readRegressionDetachedSpawnLedger({ secretDir: `${root}/private/suite.lock/private`, reference, expectedParentPid: 401 });
}

test("owned integration signed ledger preserves exact owned and legacy intents and rejects validly signed foreign runs", async () => {
  for (const owned of [false, true]) {
    const f = await dockerFixture({ owned }), intent = f.intent(f.capture()), read = await signedLedgerFixture(intent);
    const ledger = read(); assert.deepEqual(copy(ledger.dockerIntents), [intent]);
    assert.deepEqual(copy(ledger.pendingDockerIntents), [intent]); assert.equal(ledger.sealed, false);
    const badSignature = await signedLedgerFixture(intent, { tamper: row => { row.imageId = `sha256:${"9".repeat(64)}`; } });
    assert.throws(badSignature, /signature/);
    if (owned) {
      const foreign = await signedLedgerFixture(intent, { headerRunId: "9".repeat(32) }); assert.throws(foreign);
      for (const patch of [{ role: "redis" }, { port: 5432 }, { targetKind: undefined }, { serviceShapeSha256: "bad" }, { unexpected: true }]) {
        const wrong = await signedLedgerFixture({ ...intent, ...patch }); assert.throws(wrong);
      }
      for (const patch of [{ serviceShapeSha256: "9".repeat(64) }, { container: "9".repeat(64), containerId: "9".repeat(64) }, { port: 15433 }]) {
        const changed = await signedLedgerFixture([intent, { ...intent, ...patch, id: "2".repeat(32) }]); assert.throws(changed);
      }
      const legacyFixture = await dockerFixture({ owned: false });
      const mixed = await signedLedgerFixture([intent, { ...legacyFixture.intent(legacyFixture.capture()), id: "2".repeat(32) }]);
      assert.throws(mixed);
      const redis = f.intent(f.capture(), "redis");
      for (const patch of [{ port: intent.port }, { container: intent.containerId, containerId: intent.containerId }]) {
        const duplicate = await signedLedgerFixture([intent, { ...redis, ...patch, id: "2".repeat(32) }]); assert.throws(duplicate);
      }
    }
  }
});

async function watchdogFixture(ledger) {
  const events = [], stdin = new EventEmitter(), processEvents = new EventEmitter();
  stdin.pause = () => events.push("pause"); stdin.unref = () => events.push("unref"); stdin.resume = () => events.push("resume");
  const reference = { runId: suiteId, guardToken, file: "001.detached-processes.jsonl" };
  const ownership = Buffer.from(JSON.stringify({ version: 1, secretDir: `${root}/private/suite.lock/private`, reference, expectedParentPid: 401 }));
  let resolveCleanup, actualCleanup;
  const cleanupPending = new Promise(resolve => { resolveCleanup = resolve; });
  const process = { getuid: () => 501, stdin, stdout: { end: value => events.push(["pipe", value]) },
    once: (...args) => processEvents.once(...args), exit: code => events.push(["exit", code]), exitCode: undefined };
  const fs = { fstatSync: fd => ({ uid: 501, nlink: 0, mode: 0o100600, size: fd === 3 ? ownership.length : 0,
    isFile: () => true, isSymbolicLink: () => false }), readFileSync: () => Buffer.from(ownership), closeSync: fd => events.push(["close", fd]),
    writeSync(fd, bytes) { assert.equal(fd, 4); events.push(["ready", bytes.toString()]); return bytes.length; },
    writeFileSync(file, bytes, options) { events.push(["durable-ack", file, bytes, copy(options)]); } };
  const context = createContext({ Buffer, process, setImmediate: callback => { events.push("exit-scheduled"); callback(); } });
  const modules = new Map([
    ["node:path", synthetic(context, "path", { default: path })], ["node:fs", synthetic(context, "fs", fs)],
    ["./regression-docker-lease.mjs", synthetic(context, "lease", { regressionDockerLeaseVersion: 2,
      async cleanupRegressionDockerLeaseIntents(options) { actualCleanup = copy(options); events.push("cleanup-start"); return cleanupPending; },
      encodeRegressionDockerWatchdogAck(value) { events.push("encode"); return JSON.stringify(value); } })],
    ["./regression-detached-spawn-ledger.mjs", synthetic(context, "ledger", { readRegressionDetachedSpawnLedger(options) {
      events.push("ledger-read"); assert.equal(options.requireClosed, false); assert.equal(options.expectedParentPid, 401); return ledger;
    } })]
  ]);
  const module = new SourceTextModule(source("regression-docker-lease-watchdog.mjs"), { context });
  await module.link(name => { assert(modules.has(name)); return modules.get(name); }); await module.evaluate();
  return { events, stdin, processEvents, cleanup: () => actualCleanup, finish: resolveCleanup };
}

test("owned integration watchdog waits for pending lease cleanup before durable ACK and emits only one closure", async () => {
  const f = await dockerFixture(), pending = f.intent(f.capture());
  const completed = { ...pending, id: "2".repeat(32) };
  const watchdog = await watchdogFixture({ pendingDockerIntents: [pending], dockerIntents: [pending, completed],
    completedDockerIntentIds: [completed.id], sealed: true, hasPartialRecord: false });
  watchdog.stdin.emit("end"); watchdog.stdin.emit("close"); watchdog.processEvents.emit("SIGTERM");
  assert.deepEqual(watchdog.cleanup(), { intents: [pending], runId: suiteId, guardToken });
  assert.equal(watchdog.events.filter(value => value === "cleanup-start").length, 1);
  assert(!watchdog.events.some(value => Array.isArray(value) && value[0] === "durable-ack"));
  watchdog.finish({ ok: true, cleaned: [pending], errors: [] });
  await new Promise(resolve => setImmediate(resolve));
  const ack = watchdog.events.find(value => Array.isArray(value) && value[0] === "durable-ack");
  assert(ack); assert.deepEqual(ack[3], { encoding: "utf8", mode: 0o600, flag: "wx" });
  const result = JSON.parse(ack[2]); assert.equal(result.ok, true);
  assert.deepEqual(result.cleanedIds, [pending.id, completed.id].sort());
  assert(watchdog.events.indexOf("cleanup-start") < watchdog.events.indexOf(ack));
  assert(watchdog.events.indexOf(ack) < watchdog.events.findIndex(value => Array.isArray(value) && value[0] === "pipe"));
  assert.deepEqual(watchdog.events.at(-1), ["exit", 0]);
  const failed = await watchdogFixture({ pendingDockerIntents: [pending], dockerIntents: [pending], completedDockerIntentIds: [], sealed: false, hasPartialRecord: true });
  failed.stdin.emit("error", new Error("owner pipe closed"));
  failed.finish({ ok: false, cleaned: [], errors: [{ id: pending.id, error: "identity changed" }] });
  await new Promise(resolve => setImmediate(resolve));
  const failureAck = JSON.parse(failed.events.find(value => Array.isArray(value) && value[0] === "durable-ack")[2]);
  assert.equal(failureAck.ok, false); assert.equal(failureAck.partialLedgerRecord, true); assert.deepEqual(failureAck.cleanedIds, []);
  assert.deepEqual(failed.events.at(-1), ["exit", 1]);
});

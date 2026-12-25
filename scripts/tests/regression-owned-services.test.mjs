import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

// Real production modules execute in a VM. Only their source text is read from
// disk; Docker, resources, credentials, clocks and all mutations are in memory.
const source = readFileSync(new URL("../helpers/layered-regression-postgres.mjs", import.meta.url), "utf8");
const contractSource = readFileSync(new URL("../regression-owned-services-contract.mjs", import.meta.url), "utf8");
const timingSource = readFileSync(new URL("../helpers/test-stage-timing.mjs", import.meta.url), "utf8");
const scope = "A227-03", runId = "01234567-89ab-4cde-8fab-0123456789ab";
const repo = "/memory/JDY 推理补完", dockerExecutable = "/memory/Docker.app/bin/docker";
const dockerHost = "unix:///memory/home/.docker/run/docker.sock";
const copy = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });
const requireThat = (value, code) => { if (!value) throw failure(code); };
const unexpected = () => { throw failure("UNEXPECTED_EXTERNAL_OPERATION"); };

function synthetic(context, name, exports) {
  return new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context, identifier: name });
}

async function fixture() {
  const files = new Map(), containers = new Map(), calls = [], saved = [], approved = new WeakSet();
  const control = { endpoint: { executable: { inode: "10", sha256: "e".repeat(64) }, socket: { inode: "20" } },
    daemonId: "11111111-2222-4333-8444-555555555555", onCall: null, openProcesses: false, pid: 401 };
  const images = { postgres: "sha256:" + "a".repeat(64), redis: "sha256:" + "b".repeat(64) };
  const parent = { pid: 401, parentPid: 1, pgid: 401, lstart: "Mon Oct 26 06:00:00 2026", commandFingerprint: "c".repeat(64) };
  control.rows = [copy(parent)];
  const livePath = `${repo}/verification/runs/${scope}/active-run.json`;
  control.live = { token: "22222222-3333-4444-8555-666666666666", runId, owner: copy(parent), scope,
    journalIdentity: { device: 7, inode: 42, uid: 501, kind: "file" } };
  const liveBytes = () => Buffer.from(JSON.stringify(control.live) + "\n");
  const liveIdentity = { device: 7, inode: 41, uid: 501, kind: "file", nlink: 1,
    size: liveBytes().length, mtimeMs: 10, ctimeMs: 10, sha256: createHash("sha256").update(liveBytes()).digest("hex") };
  const imageConfig = role => ({ Env: ["PATH=/usr/local/bin:/usr/bin:/bin", ...(role === "postgres" ? ["PGDATA=/var/lib/postgresql/data"] : [])],
    Cmd: [role === "postgres" ? "postgres" : "redis-server"], Entrypoint: ["docker-entrypoint.sh"], User: "" });
  let nextId = 1;
  class RunResources {
    constructor(selected = scope) {
      this.scope = selected; this.root = `${repo}/verification/runs/${selected}/${runId}`;
      this.state = { owner: selected, scope: selected, runId, root: this.root, resources: [], recoveryErrors: [],
        cleanup: "CLEANUP_PENDING", business: "NOT_RUN", parent: copy(parent),
        lease: { ...copy(control.live), status: "CREATED", identity: copy(liveIdentity), rootIdentity: { device: 7, inode: 40, uid: 501, kind: "directory" } } };
      approved.add(this);
    }
    assertRoot() {
      requireThat(approved.has(this), "RUN_OWNERSHIP_UNPROVEN");
      requireThat(this.state.owner === this.scope && this.state.runId === runId && this.state.root === this.root, "ROOT_IDENTITY_CHANGED");
    }
    save() {
      this.assertRoot();
      if (control.failRecoverySaveOnce && this.state.recoveryErrors.length > 0) {
        control.failRecoverySaveOnce = false; control.receiptFailures = (control.receiptFailures || 0) + 1;
        throw failure("RECEIPT_WRITE_FAILED");
      }
      saved.push(copy(this.state));
    }
    intent(kind, relative, purpose) {
      this.assertRoot(); assert(!this.state.resources.some(item => item.relative === relative));
      const resource = { kind, relative, purpose, owner: runId, scope: this.scope, status: "INTENT" };
      this.state.resources.push(resource); this.save(); return resource;
    }
    path(resource) {
      this.assertRoot(); assert(this.state.resources.includes(resource)); assert.equal(resource.owner, runId);
      assert(!resource.relative.split("/").includes("..")); return `${this.root}/${resource.relative}`;
    }
    fileResource(relative, content, purpose) {
      const resource = this.intent("file", relative, purpose);
      files.set(this.path(resource), content); resource.status = "SEALED"; this.save(); return resource;
    }
    processesClosed() { return !control.openProcesses; }
    assertOrphan() { this.assertRoot(); requireThat(!control.rows.some(row => row.pid === this.state.parent.pid), "PARENT_STILL_PRESENT"); }
    cleanupFiles() {
      for (const resource of this.state.resources.filter(item => item.kind === "file")) {
        files.delete(this.path(resource)); resource.status = "RELEASED";
      }
      this.state.cleanup = this.state.resources.every(item => item.status === "RELEASED") && !this.state.recoveryErrors.length ? "PASS" : "CLEANUP_PENDING";
      this.save(); return this.state.cleanup;
    }
  }
  for (const [index, role] of ["postgres", "redis"].entries()) {
    const id = String(index + 8).repeat(64), port = role === "postgres" ? "5432" : "6379";
    containers.set(id, { Id: id, Name: `/jdy-erp-${role}`, Image: images[role], Created: "2026-10-25T00:00:00.000000000Z",
      Config: { Image: `docker.io/library/${role}:${role === "postgres" ? "16" : "7"}`, Labels: {} },
      State: { Running: false, Restarting: false, StartedAt: "2026-10-25T00:00:01.000000000Z", Status: "exited" }, RestartCount: 0,
      Mounts: [{ Type: "volume", Name: `original-${role}`, Destination: role === "postgres" ? "/var/lib/postgresql/data" : "/data" }],
      HostConfig: { PortBindings: { [`${port}/tcp`]: [{ HostIp: "", HostPort: port }] }, NetworkMode: "bridge" },
      NetworkSettings: { Ports: {} } });
  }
  const originalIds = [...containers.keys()], originalSnapshot = copy([...containers.values()]);
  const absent = selector => Object.assign(failure("DOCKER_NOT_FOUND"), { status: 1, stderr: `Error: No such object: ${selector}\n` });
  const lookup = selector => [...containers.values()].find(item => item.Id === selector || item.Name === `/${selector}`);
  function engineJson(value, formatted) {
    if (!control.sortEngineKeys || !formatted) return JSON.stringify(value);
    control.sortedResponses = (control.sortedResponses || 0) + 1;
    // Match Go's JSON map ordering at the dependency boundary. JSON's array
    // serialization retains element order and scalar types without conversion.
    return JSON.stringify(value, (_key, item) => {
      if (item === null || typeof item !== "object" || Array.isArray(item)) return item;
      return Object.keys(item).sort().reduce((sorted, key) => { sorted[key] = item[key]; return sorted; }, {});
    });
  }
  function execute(command, argv, options = {}) {
    const args = Array.from(argv), ownedMode = command === dockerExecutable;
    if (ownedMode) {
      assert.deepEqual(args.splice(0, 2), ["--host", dockerHost]);
      for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "NODE_OPTIONS", "BASH_ENV"]) assert(!options.env?.[key]);
    } else assert.equal(command, "docker", "only the preserved A226 path uses the legacy CLI");
    calls.push({ ownedMode, args: copy(args) });
    control.onCall?.(args, containers);
    const [operation, selector] = args;
    if (operation === "info") return JSON.stringify(args.includes("{{json .ID}}") ? control.daemonId : { ID: control.daemonId });
    if (operation === "image") {
      assert.equal(selector, "inspect"); const reference = args.at(-1), role = reference.includes("postgres") ? "postgres" : "redis";
      const image = { Id: images[role], Config: imageConfig(role), RepoTags: [reference] };
      if (control.omitImageUser) delete image.Config.User;
      if (control.imageUserOverride !== undefined) image.Config.User = control.imageUserOverride;
      if (control.templateSemantics && args.includes("--format") && !Object.hasOwn(image.Config, "User")) {
        const template = args[args.indexOf("--format") + 1];
        if (template.includes("{{json .Config.User}}")) {
          throw Object.assign(failure("DOCKER_TEMPLATE_MISSING_KEY"), { status: 1, stderr: 'template: :1: map has no entry for key "User"' });
        }
        if (template.includes('{{json (or (index .Config "User") "")}}')) {
          image.Config.User = ""; (control.defaultTemplateReads ??= []).push({ target: reference, parent: "Config", key: "User" });
        }
      }
      return engineJson(args.includes("--format") ? image : [image], args.includes("--format"));
    }
    if (operation === "inspect") {
      const target = args.at(-1), item = lookup(target); if (!item) throw absent(target);
      if (control.templateSemantics && args.includes("--format")) {
        const template = args[args.indexOf("--format") + 1], rendered = copy(item);
        // Only the fields relevant to Docker's missing-map-key regression are
        // modeled: direct selectors fail; index yields null; or supplies the
        // explicitly requested default for omitted User and PidMode only.
        for (const [parent, key] of [["HostConfig", "Tmpfs"], ["HostConfig", "Binds"], ["HostConfig", "CapAdd"],
          ["HostConfig", "SecurityOpt"], ["HostConfig", "PortBindings"], ["Config", "Healthcheck"],
          ["HostConfig", "PidMode"], ["HostConfig", "Privileged"], ["HostConfig", "AutoRemove"], ["HostConfig", "ReadonlyRootfs"],
          ["Config", "User"], ["Config", "Labels"], ["Config", "Env"], ["NetworkSettings", "Ports"], ["NetworkSettings", "Networks"]]) {
          if (Object.hasOwn(item[parent], key)) continue;
          if (template.includes(`{{json .${parent}.${key}}}`)) {
            throw Object.assign(failure("DOCKER_TEMPLATE_MISSING_KEY"), { status: 1,
              stderr: `template: :1: map has no entry for key "${key}"` });
          }
          if (template.includes(`{{json (index .${parent} "${key}")}}`)) {
            rendered[parent][key] = null;
            (control.nullTemplateReads ??= []).push({ target, parent, key });
          }
          if (["User", "PidMode"].includes(key) && template.includes(`{{json (or (index .${parent} "${key}") "")}}`)) {
            rendered[parent][key] = "";
            (control.defaultTemplateReads ??= []).push({ target, parent, key });
          }
        }
        return engineJson(rendered, true);
      }
      return engineJson(args.includes("--format") ? item : [item], args.includes("--format"));
    }
    if (operation === "create") {
      const value = flag => args[args.indexOf(flag) + 1];
      const publish = value("--publish"), port = publish.split(":").at(-1), role = port === "5432" ? "postgres" : "redis";
      assert.equal(publish, `127.0.0.1::${port}`); assert(args.includes("--pull=never"));
      const id = (nextId++).toString(16).padStart(64, "0"), labels = {};
      args.forEach((arg, index) => { if (arg === "--label") { const [key, val] = args[index + 1].split("="); labels[key] = val; } });
      const imageIndex = args.indexOf(images[role]); assert(imageIndex > 0, "create must use cached exact image ID");
      const tmpfs = value("--tmpfs"), split = tmpfs.indexOf(":");
      const env = [...imageConfig(role).Env, ...(args.includes("--env-file") ? files.get(value("--env-file")).trim().split("\n") : [])];
      const item = { Id: id, Name: args.includes("--name") ? `/${value("--name")}` : `/memory-a226-${id}`, Image: images[role],
        Created: "2026-10-26T06:00:00.000000000Z", Config: { Image: images[role], Labels: labels, Env: env, User: "",
          Cmd: args.slice(imageIndex + 1).length ? args.slice(imageIndex + 1) : ["postgres"], Entrypoint: ["docker-entrypoint.sh"],
          WorkingDir: role === "redis" ? "/data" : "",
          Healthcheck: args.includes("--health-cmd") ? { Test: ["CMD-SHELL", value("--health-cmd")], Interval: 1000000000, Timeout: 3000000000, Retries: 30 } : undefined },
        State: { Running: false, Restarting: false, StartedAt: "0001-01-01T00:00:00Z", Status: "created" },
        RestartCount: 0, Mounts: [],
        HostConfig: { Tmpfs: { [tmpfs.slice(0, split)]: tmpfs.slice(split + 1) }, NetworkMode: "bridge", RestartPolicy: { Name: "no", MaximumRetryCount: 0 },
          Binds: null, CapAdd: null, SecurityOpt: null, Privileged: false, AutoRemove: false, ReadonlyRootfs: false, PidMode: "",
          PortBindings: { [`${port}/tcp`]: [{ HostIp: "127.0.0.1", HostPort: "" }] } },
        NetworkSettings: { Ports: { [`${port}/tcp`]: null }, Networks: { bridge: {} } } };
      if (control.omitOwnedOptionalFields) {
        for (const key of ["Binds", "CapAdd", "SecurityOpt", "PidMode", "Privileged", "AutoRemove", "ReadonlyRootfs"]) delete item.HostConfig[key];
        delete item.Config.User;
      }
      containers.set(id, item); return id;
    }
    if (operation === "start") {
      const item = lookup(selector); assert(item); item.State = { Running: true, Restarting: false,
        StartedAt: "2026-10-26T06:00:01.000000000Z", Status: "running", Health: { Status: "healthy" } };
      const port = Object.keys(item.HostConfig.PortBindings)[0];
      item.NetworkSettings.Ports[port] = [{ HostIp: "127.0.0.1", HostPort: port === "5432/tcp" ? "15432" : "16379" }];
      return selector;
    }
    if (operation === "exec") {
      assert(lookup(selector)?.State.Running); return args.includes("redis-cli") ? "PONG\n" : "accepting connections\n";
    }
    if (operation === "stop" || operation === "rm") {
      const id = args.at(-1); assert(!originalIds.includes(id), "original services must never be mutated");
      assert(/^[a-f0-9]{64}$/.test(id), "mutation must select an exact ID, never a name");
      const item = containers.get(id); if (!item) throw absent(id);
      if (operation === "stop") { assert(args.includes("-1")); item.State.Running = false; item.State.Status = "exited"; }
      else { assert(!item.State.Running); containers.delete(id); }
      return id;
    }
    throw failure("UNEXPECTED_DOCKER_COMMAND");
  }
  const context = createContext({ Buffer, process: { env: { HOME: "/memory/home", PATH: "/memory/bin", DOCKER_HOST: "poison", NODE_OPTIONS: "poison" },
    get pid() { return control.pid; }, getuid: () => 501 } });
  const dependencies = new Map([
    ["node:child_process", { execFileSync: execute }],
    ["node:crypto", { randomBytes: size => Buffer.alloc(size, 7) }],
    ["node:timers/promises", { setTimeout: async () => {} }],
    ["node:os", { homedir: () => "/memory/home" }],
    ["node:path", { default: path }],
    ["node:fs", {
      readFileSync(file, encoding) { assert.equal(file, livePath); return encoding ? liveBytes().toString(encoding) : liveBytes(); },
      lstatSync(file) { assert.equal(file, livePath); return { dev: 7, ino: 41, uid: 501, nlink: 1, size: liveBytes().length,
        mode: 0o100600, mtimeMs: 10, ctimeMs: 10, isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false }; }
    }],
    ["./layered-regression-resources.mjs", { RunResources, requireThat,
      digest: bytes => createHash("sha256").update(bytes).digest("hex"),
      processSnapshot: () => copy(control.rows), taskRootFor: selected => `${repo}/verification/runs/${selected}` }],
    ["./regression-docker-lease.mjs", { regressionDockerExecutable: dockerExecutable, regressionDockerHostArgument: dockerHost,
      assertCanonicalRegressionDockerEndpointSync(expected = null) {
        if (expected !== null) requireThat(JSON.stringify(expected) === JSON.stringify(control.endpoint), "ENDPOINT_CHANGED");
        return copy(control.endpoint);
      } }]
  ]);
  const module = new SourceTextModule(source, { context, identifier: `${repo}/scripts/helpers/layered-regression-postgres.mjs` });
  await module.link(specifier => { const exports = dependencies.get(specifier); assert(exports, `unexpected dependency ${specifier}`); return synthetic(context, specifier, exports); });
  await module.evaluate();
  return { api: module.namespace, run: new RunResources(), RunResources, control, containers, calls, saved, files, images, originalIds,
    originalUnchanged() { assert.deepEqual(originalIds.map(id => containers.get(id)), originalSnapshot); },
    mutations() { return calls.filter(call => ["create", "start", "stop", "rm"].includes(call.args[0])); } };
}

const ownedRows = run => run.state.resources.filter(resource => resource.kind === "container");
const removedIds = h => h.calls.filter(call => call.args[0] === "rm").map(call => call.args.at(-1));
function closeMayRefuse(h) {
  try { h.api.closeOwnedRuntimeServices(h.run); } catch (error) { return error; }
  return null;
}
function assertPending(h) {
  assert(ownedRows(h.run).some(resource => resource.status !== "RELEASED"));
  assert.notEqual(h.run.state.cleanup, "PASS");
}

test("A226 keeps its legacy database, labels and command path", async () => {
  const h = await fixture(), run = new h.RunResources("A226");
  const result = await h.api.startPostgres(run);
  assert.equal(result.env.BLD_DB_USERNAME, "a226");
  assert.equal(result.env.BLD_DB_URL, "jdbc:postgresql://127.0.0.1:15432/a226");
  assert(h.calls.every(call => call.ownedMode === false));
  const create = h.calls.find(call => call.args[0] === "create").args;
  assert(create.includes(`jdy.a226.run=${runId}`));
  assert(h.calls.some(call => JSON.stringify(call.args) === JSON.stringify(["exec", result.resource.id, "pg_isready", "-U", "a226", "-d", "a226"])));
  h.api.closePostgres(run); run.cleanupFiles();
  assert.equal(run.state.cleanup, "PASS"); h.originalUnchanged();
});

test("owned services reject another scope, an unapproved prototype and changed owner before allocation", async () => {
  for (const mode of ["old-scope", "forged", "owner-changed"]) {
    const h = await fixture(); let run = h.run;
    if (mode === "old-scope") run = new h.RunResources("A226");
    if (mode === "forged") run = Object.assign(Object.create(h.RunResources.prototype), h.run);
    if (mode === "owner-changed") run.state.owner = "A226";
    await assert.rejects(() => h.api.startOwnedRuntimeServices(run));
    assert.equal(h.mutations().length, 0); assert.equal(h.saved.length, 0); assert.equal(h.files.size, 0);
    h.originalUnchanged();
  }
});

test("invalid daemon identity and altered live lease refuse allocation", async () => {
  for (const mode of ["invalid-daemon", "lease-owner", "lease-token", "released-lease"]) {
    const h = await fixture();
    if (mode === "invalid-daemon") h.control.daemonId = "not-a-daemon-uuid";
    if (mode === "lease-owner") h.control.live.owner.lstart = "different owner";
    if (mode === "lease-token") h.control.live.token = "another-token";
    if (mode === "released-lease") h.run.state.lease.status = "RELEASED";
    await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run));
    assert.equal(h.mutations().length, 0); assert.equal(h.files.size, 0); h.originalUnchanged();
  }
});

test("a second process cannot start or close a live owner's services, and drift is not absence", async () => {
  const fresh = await fixture(); fresh.control.pid = 402;
  fresh.control.rows.push({ ...fresh.control.rows[0], pid: 402 });
  await assert.rejects(() => fresh.api.startOwnedRuntimeServices(fresh.run));
  assert.equal(fresh.mutations().length, 0);
  for (const mode of ["live-other-owner", "owner-drift"]) {
    const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
    h.control.pid = 402;
    h.control.rows.push({ ...h.control.rows[0], pid: 402 });
    if (mode === "owner-drift") h.control.rows[0].lstart = "reused PID";
    const before = h.mutations().length; closeMayRefuse(h);
    assert.equal(h.mutations().length, before); assertPending(h); h.originalUnchanged();
  }
});

test("a positively absent owner allows exact registered service recovery", async () => {
  const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
  const ids = ownedRows(h.run).map(resource => resource.id);
  h.control.pid = 402; h.control.rows = [{ ...h.control.rows[0], pid: 402 }];
  h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
  assert.deepEqual(removedIds(h).sort(), ids.sort()); assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
});

test("owned PostgreSQL and Redis use distinct dynamic loopback targets and close only their exact IDs", async () => {
  const h = await fixture(), result = await h.api.startOwnedRuntimeServices(h.run);
  const targets = h.api.verifyOwnedRuntimeServices(h.run), ids = ownedRows(h.run).map(resource => resource.id);
  assert.equal(targets.postgres.port, 15432); assert.equal(targets.redis.port, 16379);
  assert.equal(ids.length, 2); assert.equal(new Set(ids).size, 2);
  assert(h.calls.every(call => call.ownedMode));
  const creates = h.calls.filter(call => call.args[0] === "create").map(call => call.args);
  assert.equal(creates.length, 2);
  for (const args of creates) {
    assert(args.includes(`jdy.regression.run=${runId}`)); assert(args.includes("jdy.regression.scope=A227-03"));
    assert(args.includes("--pull=never")); assert(args.includes("--restart=no"));
    assert.equal(args[args.indexOf("--network") + 1], "bridge");
  }
  assert(creates[0].includes("/var/lib/postgresql/data:rw,nosuid,size=768m"));
  assert(creates[1].includes("/data:rw,nosuid,size=64m"));
  assert.deepEqual(creates[1].slice(-5), ["redis-server", "--save", "", "--appendonly", "no"]);
  const credentials = [...h.files.values()].join("\n");
  assert(credentials.includes("POSTGRES_USER=jdy\n")); assert(credentials.includes("POSTGRES_DB=jdy_erp\n"));
  const password = credentials.match(/POSTGRES_PASSWORD=([^\n]+)/)?.[1]; assert(password);
  assert(JSON.stringify(result).includes("jdbc:postgresql://127.0.0.1:15432/jdy_erp"));
  assert(!JSON.stringify(h.saved).includes(password), "credentials must not enter durable state snapshots");
  assert(!JSON.stringify(targets).includes(password), "public verification targets must not expose credentials");
  assert(!h.calls.some(call => call.args[0] === "exec"), "health inspection must not execute a business command");
  h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
  assert.deepEqual(removedIds(h).sort(), ids.sort()); assert.equal(h.files.size, 0);
  assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
  const priorRemovals = removedIds(h).length;
  h.api.closeOwnedRuntimeServices(h.run);
  assert.equal(removedIds(h).length, priorRemovals, "repeated close must not reissue removal");
});

test("Docker template missing keys permit original baselines and nullable owned options without weakening required configuration", async () => {
  const h = await fixture();
  h.control.templateSemantics = true; h.control.omitOwnedOptionalFields = true; h.control.omitImageUser = true;
  for (const id of h.originalIds) {
    const original = h.containers.get(id);
    assert.equal(Object.hasOwn(original.HostConfig, "Tmpfs"), false);
    assert.equal(Object.hasOwn(original.Config, "Healthcheck"), false);
  }
  await h.api.startOwnedRuntimeServices(h.run);
  const targets = h.api.verifyOwnedRuntimeServices(h.run), ids = ownedRows(h.run).map(resource => resource.id);
  assert.equal(targets.postgres.port, 15432); assert.equal(targets.redis.port, 16379);
  for (const role of ["postgres:16", "redis:7"]) {
    assert(h.control.defaultTemplateReads.some(read => read.target === `docker.io/library/${role}` && read.key === "User"));
  }
  for (const id of ids) for (const [parent, key] of [["Config", "User"], ["HostConfig", "PidMode"]]) {
    assert.equal(Object.hasOwn(h.containers.get(id)[parent], key), false);
    assert(h.control.defaultTemplateReads.some(read => read.target === id && read.parent === parent && read.key === key));
  }
  for (const id of ids) for (const key of ["Binds", "CapAdd", "SecurityOpt", "Privileged", "AutoRemove", "ReadonlyRootfs"]) {
    assert.equal(Object.hasOwn(h.containers.get(id).HostConfig, key), false);
    assert(h.control.nullTemplateReads.some(read => read.target === id && read.parent === "HostConfig" && read.key === key));
  }
  const postgres = h.containers.get(ids[0]), healthcheck = postgres.Config.Healthcheck;
  delete postgres.Config.Healthcheck;
  assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run), error => error.code === "CONTAINER_IDENTITY_CHANGED");
  postgres.Config.Healthcheck = healthcheck;
  postgres.Config.User = "unexpected-user";
  assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run), error => error.code === "CONTAINER_IDENTITY_CHANGED");
  delete postgres.Config.User;
  h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
  assert.deepEqual(removedIds(h).sort(), ids.sort()); assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
  const poisoned = await fixture(); poisoned.control.templateSemantics = true; poisoned.control.imageUserOverride = "unexpected-user";
  await assert.rejects(() => poisoned.api.startOwnedRuntimeServices(poisoned.run), error => error.code === "OWNED_SERVICE_IMAGE_UNPROVEN");
  assert.equal(poisoned.mutations().length, 0); assert.equal(poisoned.files.size, 0); poisoned.originalUnchanged();
});

test("sorted Docker map keys permit normal close and dead-owner recovery while values, fields and array order remain binding", async () => {
  for (const mode of ["normal", "dead-owner-created"]) {
    const h = await fixture(); h.control.sortEngineKeys = true;
    if (mode === "normal") {
      await h.api.startOwnedRuntimeServices(h.run);
      assert.equal(h.api.verifyOwnedRuntimeServices(h.run).redis.port, 16379);
    } else {
      let interrupted = false;
      h.control.onCall = args => {
        if (!interrupted && args[0] === "inspect" && /^0{50}/.test(args.at(-1))) {
          interrupted = true; throw failure("CREATED_INSPECTION_INTERRUPTED");
        }
      };
      await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run)); assert(interrupted);
      assert.equal(ownedRows(h.run).length, 1); assert.equal(ownedRows(h.run)[0].pending, "CREATE_INSPECT");
      h.control.onCall = null; h.control.pid = 402; h.control.rows = [{ ...h.control.rows[0], pid: 402 }];
    }
    const ids = ownedRows(h.run).map(resource => resource.id); assert(h.control.sortedResponses > 0);
    h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
    assert.deepEqual(removedIds(h).sort(), ids.sort()); assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
  }
  for (const change of ["label-value", "extra-label", "array-order"]) {
    const h = await fixture(); h.control.sortEngineKeys = true;
    await h.api.startOwnedRuntimeServices(h.run);
    const resource = ownedRows(h.run).find(item => item.role === (change === "array-order" ? "redis" : "postgres"));
    const item = h.containers.get(resource.id), before = h.mutations().length;
    if (change === "label-value") item.Config.Labels["jdy.regression.run"] = "another-run";
    if (change === "extra-label") item.Config.Labels["extra-owner"] = "another-owner";
    if (change === "array-order") item.Config.Cmd = ["redis-server", "--appendonly", "no", "--save", ""];
    assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run), error => error.code === "CONTAINER_IDENTITY_CHANGED");
    closeMayRefuse(h);
    assert(!h.mutations().slice(before).some(call => ["stop", "rm"].includes(call.args[0]) && call.args.at(-1) === resource.id));
    assert(h.containers.has(resource.id)); assertPending(h); h.originalUnchanged();
  }
});

test("endpoint or daemon replacement refuses both verification and every container mutation", async () => {
  for (const field of ["endpoint", "daemon"]) {
    const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
    const before = h.mutations().length;
    if (field === "endpoint") h.control.endpoint.socket.inode = "replacement";
    else h.control.daemonId = "other-daemon";
    assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run)); closeMayRefuse(h);
    assert.equal(h.mutations().length, before); assertPending(h); h.originalUnchanged();
  }
});

test("name, label, image, mount, tmpfs, start and exposed-port drift never authorize the changed target", async () => {
  const changes = [
    item => { item.Name = "/another-container"; },
    item => { item.Config.Labels["jdy.regression.run"] = "other-run"; },
    item => { item.Image = "sha256:" + "f".repeat(64); },
    item => { item.Mounts = [{ Type: "bind", Source: "/foreign", Destination: "/var/lib/postgresql/data" }]; },
    item => { item.HostConfig.Tmpfs["/var/lib/postgresql/data"] = "rw"; },
    item => { item.State.StartedAt = "restarted"; },
    item => { item.NetworkSettings.Ports["5432/tcp"][0].HostIp = "0.0.0.0"; },
    item => { item.NetworkSettings.Ports["5432/tcp"][0].HostPort = "5432"; },
    item => { item.NetworkSettings.Ports["5432/tcp"][0].HostPort = "16379"; },
    item => { item.Config.Env.push("POSTGRES_DB=foreign"); }
  ];
  for (const change of changes) {
    const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
    const id = ownedRows(h.run)[0].id, before = h.mutations().length;
    change(h.containers.get(id));
    assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run)); closeMayRefuse(h);
    assert(!h.mutations().slice(before).some(call => ["stop", "rm"].includes(call.args[0]) && call.args.at(-1) === id));
    assert(h.containers.has(id)); assertPending(h); h.originalUnchanged();
  }
});

test("an original-service change is reported while all owned cleanup still avoids the original IDs", async () => {
  const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
  h.containers.get(h.originalIds[0]).State.Running = true;
  assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run)); closeMayRefuse(h);
  assert(h.run.state.recoveryErrors.length > 0);
  assert(!h.mutations().some(call => h.originalIds.includes(call.args.at(-1))));
  assert.notEqual(h.run.cleanupFiles(), "PASS");
});

test("running originals and exactly absent originals are allowed, but an ambiguous baseline is not", async () => {
  for (const mode of ["running", "absent", "unknown"]) {
    const h = await fixture();
    if (mode === "running") for (const id of h.originalIds) {
      const item = h.containers.get(id); item.State.Running = true; item.State.Status = "running";
    }
    else for (const id of h.originalIds) h.containers.delete(id);
    if (mode === "unknown") h.control.onCall = args => {
      if (args[0] === "inspect" && args.at(-1) === "jdy-erp-postgres") {
        throw Object.assign(failure("UNKNOWN_ORIGINAL"), { status: 1, stderr: "daemon inspection failed" });
      }
    };
    if (mode === "unknown") {
      await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run));
      assert.equal(h.mutations().length, 0); continue;
    }
    await h.api.startOwnedRuntimeServices(h.run); h.api.verifyOwnedRuntimeServices(h.run);
    h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
    assert.equal(h.run.state.cleanup, "PASS");
    assert(!h.mutations().some(call => h.originalIds.includes(call.args.at(-1))));
  }
});

test("original runtime port and network drift is detected even when name, ID and start time are unchanged", async () => {
  for (const field of ["port", "NetworkID", "EndpointID", "IPAddress"]) {
    const h = await fixture(), original = h.containers.get(h.originalIds[0]);
    original.State.Running = true; original.State.Status = "running";
    original.NetworkSettings = { Ports: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "5432" }] },
      Networks: { bridge: { NetworkID: "d".repeat(64), EndpointID: "e".repeat(64), IPAddress: "172.17.0.2" } } };
    const identity = [original.Name, original.Id, original.State.StartedAt];
    await h.api.startOwnedRuntimeServices(h.run);
    if (field === "port") original.NetworkSettings.Ports["5432/tcp"][0].HostPort = "25432";
    else original.NetworkSettings.Networks.bridge[field] = field === "IPAddress" ? "172.17.0.9" : "f".repeat(64);
    assert.deepEqual([original.Name, original.Id, original.State.StartedAt], identity);
    assert.throws(() => h.api.verifyOwnedRuntimeServices(h.run), error => error.code === "OWNED_SERVICE_BASELINE_CHANGED");
    h.api.closeOwnedRuntimeServices(h.run);
    assert(h.run.state.recoveryErrors.some(error => error.code === "OWNED_SERVICE_BASELINE_CHANGED"));
    assert(!h.mutations().some(call => h.originalIds.includes(call.args.at(-1))));
    assert.notEqual(h.run.cleanupFiles(), "PASS");
  }
});

test("a returned container ID is durably recorded before inspection can fail", async () => {
  const h = await fixture(); let failedId;
  h.control.onCall = args => {
    const id = args.at(-1);
    if (args[0] === "inspect" && /^0{50}/.test(id) && !failedId) {
      failedId = id;
      assert(h.saved.some(state => state.resources.some(resource => resource.kind === "container" && resource.id === id)));
      throw failure("INSPECTION_TEMPORARILY_UNAVAILABLE");
    }
  };
  await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run)); assert(failedId);
  assert(h.containers.has(failedId)); assert.equal(removedIds(h).length, 0);
  h.control.onCall = null; h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
  assert.deepEqual(removedIds(h), [failedId]); assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
});

test("an unknown create outcome is retained and never adopted or removed by name", async () => {
  const h = await fixture();
  h.control.onCall = args => { if (args[0] === "create") throw failure("CREATE_RESULT_UNKNOWN"); };
  await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run));
  h.control.onCall = null; closeMayRefuse(h); h.run.cleanupFiles();
  assert.equal(removedIds(h).length, 0); assertPending(h);
  assert(h.run.state.recoveryErrors.length > 0); h.originalUnchanged();
});

test("an ambiguous remove remains pending; exact absence may recover only its recorded removal intent", async () => {
  const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
  const id = ownedRows(h.run)[0].id;
  h.control.onCall = (args, containers) => {
    if (args[0] === "rm" && args.at(-1) === id) { containers.delete(id); throw failure("REMOVE_RESULT_UNKNOWN"); }
    if (args[0] === "inspect" && args.at(-1) === id && !containers.has(id)) {
      throw Object.assign(failure("DAEMON_UNAVAILABLE"), { status: 1, stderr: "cannot connect to daemon" });
    }
  };
  closeMayRefuse(h); assertPending(h);
  assert.equal(ownedRows(h.run)[0].status, "REMOVE_INTENT");
  assert(h.run.state.recoveryErrors.length > 0);
  h.control.onCall = null; const removals = removedIds(h).length;
  h.api.closeOwnedRuntimeServices(h.run);
  assert.equal(ownedRows(h.run)[0].status, "RELEASED"); assert.equal(removedIds(h).length, removals);
  assert.notEqual(h.run.cleanupFiles(), "PASS", "the prior unknown outcome remains auditable"); h.originalUnchanged();
});

test("partial Redis failure and cancellation still close every positively owned container", async () => {
  for (const mode of ["redis-start", "cancel"]) {
    const h = await fixture(); let cancelled = false;
    h.control.onCall = args => {
      if (args[0] === "start" && ownedRows(h.run).length === 2 && mode === "redis-start") throw failure("REDIS_START_FAILED");
      if (args[0] === "start" && mode === "cancel") cancelled = true;
    };
    await assert.rejects(() => h.api.startOwnedRuntimeServices(h.run, () => { if (cancelled) throw failure("CANCELLED"); }));
    const ids = ownedRows(h.run).map(resource => resource.id).filter(Boolean); assert(ids.length > 0);
    h.control.onCall = null; h.api.closeOwnedRuntimeServices(h.run); h.run.cleanupFiles();
    assert.deepEqual(removedIds(h).sort(), ids.sort()); assert.equal(h.run.state.cleanup, "PASS"); h.originalUnchanged();
  }
});

test("a failed first close and failed error receipt still allow the second exact container to close", async () => {
  for (const operation of ["stop", "rm"]) {
    const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run);
    const [first, second] = ownedRows(h.run);
    h.run.state.firstError = { code: "FIRST_BUSINESS_ERROR" }; h.run.state.business = "FAIL";
    h.control.onCall = args => {
      if (args[0] === operation && args.at(-1) === first.id) {
        h.control.failRecoverySaveOnce = true;
        throw failure("FIRST_CLOSE_FAILED");
      }
    };
    h.api.closeOwnedRuntimeServices(h.run);
    assert.equal(h.control.receiptFailures, 1);
    assert.equal(h.run.state.firstError.code, "FIRST_BUSINESS_ERROR"); assert.equal(h.run.state.business, "FAIL");
    assert(h.containers.has(first.id)); assert.notEqual(first.status, "RELEASED");
    assert.equal(h.containers.has(second.id), false); assert.equal(second.status, "RELEASED");
    const failureIndex = h.calls.findIndex(call => call.args[0] === operation && call.args.at(-1) === first.id);
    const later = h.calls.slice(failureIndex + 1);
    assert(later.some(call => call.args[0] === "inspect" && call.args.at(-1) === second.id));
    assert(later.some(call => call.args[0] === "rm" && call.args.at(-1) === second.id));
    const errors = h.run.state.recoveryErrors;
    assert(errors.some(error => error.resource === first.id && error.code === "OWNED_SERVICE_DOCKER_COMMAND_FAILED"));
    assert(errors.some(error => error.resource === first.id && error.code === "OWNED_SERVICE_RECEIPT_FAILED" && error.cause === "RECEIPT_WRITE_FAILED"));
    assert.deepEqual(h.saved.at(-1).recoveryErrors, copy(errors));
    assert.equal(h.run.state.ownedRuntimeServices.phase, "CLEANUP_PENDING"); h.originalUnchanged();
  }
});

test("a live owned application prevents service shutdown", async () => {
  const h = await fixture(); await h.api.startOwnedRuntimeServices(h.run); h.control.openProcesses = true;
  const before = h.mutations().length; closeMayRefuse(h);
  assert.equal(h.mutations().length, before); assertPending(h); h.originalUnchanged();
});

async function outerContract({ setupFails = false, closeFails = false, firstErrorFails = false,
  cleanupClockFails = false, cancelDuring = null, finalSource = "stable", reportFails = false } = {}) {
  const root = `${repo}/verification/runs/${scope}/${runId}`, order = [], reports = [], handlers = new Map();
  let output, now = 0, stage;
  const processDouble = { argv: ["node", `${repo}/scripts/regression-owned-services-contract.mjs`], platform: "darwin", arch: "arm64",
    on: (name, callback) => handlers.set(name, callback), removeListener: name => handlers.delete(name) };
  const run = {
    root, state: { business: "NOT_RUN", cleanup: "CLEANUP_PENDING", firstError: null,
      resources: [{ kind: "container" }, { kind: "container" }], recoveryErrors: [], lease: { status: "CREATED" } },
    save() {},
    firstError(code) {
      this.state.firstError ??= { code }; this.state.business = "FAIL";
      if (firstErrorFails) throw failure("ERROR_PUBLICATION_FAILED");
    },
    cleanupFiles() { order.push("files"); this.state.cleanup = this.state.recoveryErrors.length ? "CLEANUP_PENDING" : "PASS"; },
    report(extra) {
      order.push("report");
      if (reportFails) throw failure("REPORT_FAILED");
      const result = copy({ ...this.state, ...extra, ok: this.state.business === "PASS" && this.state.cleanup === "PASS" });
      reports.push(result);
      if (cancelDuring === "report") handlers.get("SIGTERM")();
      return result;
    }
  };
  const context = createContext({ process: processDouble, console: { log: value => { output = JSON.parse(value); } } });
  const clockModule = synthetic(context, "node:perf_hooks", { performance: { now: () => ++now } });
  const timingModule = new SourceTextModule(timingSource, { context, identifier: `${repo}/scripts/helpers/test-stage-timing.mjs` });
  await timingModule.link(specifier => { assert.equal(specifier, "node:perf_hooks"); return clockModule; });
  await timingModule.evaluate();
  const dependencies = new Map([
    ["node:assert/strict", { default: assert }], ["node:crypto", { randomUUID: () => runId }],
    ["node:fs", { readFileSync(file) {
      assert(file.startsWith(`${repo}/scripts/`));
      if (stage === "reporting" && finalSource === "unreadable") throw failure("SOURCE_READ_FAILED");
      return Buffer.from(stage === "reporting" && finalSource === "changed" ? "changed" : `stable:${file}`);
    } }],
    ["node:os", { availableParallelism: () => 4, totalmem: () => 16 * 1024 ** 3 }],
    ["node:path", { default: path }],
    ["./helpers/layered-regression-resources.mjs", {
      repoRoot: repo, requireThat, digest: bytes => createHash("sha256").update(bytes).digest("hex"),
      acquireLayerLease(id, selected) {
        assert.equal(id, runId); assert.equal(selected, scope);
        return { release() { order.push("lease"); } };
      },
      RunResources: { create: () => run }
    }],
    ["./helpers/layered-regression-postgres.mjs", {
      startOwnedRuntimeServices() { if (setupFails) throw failure("SETUP_FIRST_ERROR"); },
      verifyOwnedRuntimeServices: () => ({ postgres: { port: 15432 }, redis: { port: 16379 } }),
      closeOwnedRuntimeServices() {
        order.push("containers");
        if (cancelDuring === "cleanup") handlers.get("SIGINT")();
        if (closeFails) throw failure("CONTAINER_CLOSE_ERROR");
      }
    }],
    ["./helpers/test-stage-timing.mjs", { createTestStageTiming(options) {
      const timing = timingModule.namespace.createTestStageTiming(options);
      return { ...timing, startStage(name) {
        stage = name;
        if (cleanupClockFails && name === "cleanup") throw failure("CLEANUP_CLOCK_FAILED");
        return timing.startStage(name);
      } };
    } }]
  ]);
  const module = new SourceTextModule(contractSource, { context, identifier: `${repo}/scripts/regression-owned-services-contract.mjs` });
  await module.link(specifier => {
    if (specifier === "node:perf_hooks") return clockModule;
    const exports = dependencies.get(specifier); assert(exports, `unexpected contract dependency ${specifier}`);
    return synthetic(context, specifier, exports);
  });
  await module.evaluate();
  assert.equal(handlers.size, 0, "signal handlers must be detached after bounded completion");
  return { output, exitCode: processDouble.exitCode, order, reports, run };
}

test("outer contract preserves the setup failure and closes files and lease after container/publication errors", async () => {
  const h = await outerContract({ setupFails: true, closeFails: true, firstErrorFails: true });
  assert.deepEqual(h.order.slice(0, 3), ["containers", "files", "lease"]);
  assert.equal(h.output.firstError.code, "SETUP_FIRST_ERROR"); assert.equal(h.output.business, "FAIL");
  assert.equal(h.output.ok, false); assert.equal(h.exitCode, 2);
  assert(h.output.secondaryErrors.some(row => row.operation === "container-close"));
  assert(h.output.secondaryErrors.some(row => row.operation === "first-error-publication"));
});

test("cleanup clock failure cannot skip any of the three close operations or produce success", async () => {
  const h = await outerContract({ cleanupClockFails: true });
  assert.deepEqual(h.order.slice(0, 3), ["containers", "files", "lease"]);
  assert.equal(h.output.ok, false); assert.equal(h.exitCode, 2);
  assert(h.output.secondaryErrors.some(row => row.operation === "timing-cleanup"));
});

test("cancellation during cleanup or result publication still closes everything and publishes failure", async () => {
  for (const cancelDuring of ["cleanup", "report"]) {
    const h = await outerContract({ cancelDuring });
    assert.deepEqual(h.order.slice(0, 3), ["containers", "files", "lease"]);
    assert.equal(h.output.ok, false); assert.equal(h.output.business, "FAIL");
    assert.equal(h.output.firstError.code, "OWNED_SERVICES_INTERRUPTED");
    assert.equal(h.reports.at(-1).business, "FAIL"); assert.equal(h.exitCode, 1);
  }
});

test("final source or reporting failure cannot become an ok terminal receipt", async () => {
  for (const options of [{ finalSource: "changed" }, { finalSource: "unreadable" }, { reportFails: true }]) {
    const h = await outerContract(options);
    assert.deepEqual(h.order.slice(0, 3), ["containers", "files", "lease"]);
    assert.equal(h.output.ok, false); assert.notEqual(h.exitCode, 0);
    if (!options.reportFails) { assert.equal(h.output.business, "FAIL"); assert.equal(h.output.sourceUnchanged, false); }
    else assert(h.output.secondaryErrors.some(row => row.operation === "result-publication"));
  }
});

test("the persisted timing remains provisional and only the settled terminal receipt may pass", async () => {
  const h = await outerContract();
  assert.equal(h.reports.length, 1); assert.equal(h.reports[0].timingBeforePublication.status, "INCOMPLETE");
  assert.equal(h.output.timingThroughResultPublication.status, "PASS"); assert.equal(h.output.ok, true);
  assert.equal(h.exitCode, 0);
});

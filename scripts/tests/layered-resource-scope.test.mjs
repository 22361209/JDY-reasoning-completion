import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

// Only production source text is read from disk. All resource paths, descriptors,
// process snapshots and unlink operations below exist solely in this fixture.
const sources = new Map([
  ["layered-regression-resources.mjs", readFileSync(new URL("../helpers/layered-regression-resources.mjs", import.meta.url), "utf8")],
  ["regression-process-tree.mjs", readFileSync(new URL("../helpers/regression-process-tree.mjs", import.meta.url), "utf8")]
]);
const scopeContractSource = readFileSync(new URL("../layered-resource-scope-contract.mjs", import.meta.url), "utf8");
const runId = "01234567-89ab-4cde-8fab-0123456789ab";
const otherRunId = "11234567-89ab-4cde-8fab-0123456789ab";
const scope = "A227-03";
const failure = code => Object.assign(new Error(code), { code });
const unexpected = () => { throw failure("UNEXPECTED_EXTERNAL_OPERATION"); };

async function fixture() {
  const repo = "/memory/jdy", uid = 501;
  const nodes = new Map(), descriptors = new Map(), writes = [], unlinks = [], reads = [];
  let inode = 100, fd = 10, tick = 1, nonce = 0, failAfterUnlink = false;
  const processDouble = { pid: 401, getuid: () => uid, kill: unexpected, on: unexpected, removeListener: unexpected };
  let rows = [{ pid: 401, lstart: "Mon Oct 26 06:00:00 2026" }];
  function put(name, kind, content = "") {
    const node = { kind, dev: 7, ino: inode++, uid, nlink: kind === "directory" ? 2 : 1,
      mode: kind === "directory" ? 0o40700 : 0o100600, bytes: Buffer.from(content), mtimeMs: tick++, ctimeMs: tick++ };
    nodes.set(name, node); return node;
  }
  for (const name of ["/", "/memory", repo]) put(name, "directory");
  const nodeAt = name => { if (!nodes.has(name)) throw failure("ENOENT"); return nodes.get(name); };
  const handle = value => typeof value === "number" ? descriptors.get(value) : { name: value, node: nodeAt(value) };
  function stat(node) {
    return { ...node, size: node.kind === "directory" ? 64 : node.bytes.length,
      isFile: () => node.kind === "file", isDirectory: () => node.kind === "directory", isSymbolicLink: () => node.kind === "symlink" };
  }
  function change(name, node, bytes, append = false) {
    writes.push([append ? "append" : "write", name]);
    node.bytes = append ? Buffer.concat([node.bytes, Buffer.from(bytes)]) : Buffer.from(bytes);
    node.mtimeMs = tick++; node.ctimeMs = tick++;
  }
  const fs = {
    constants,
    existsSync: name => nodes.has(name),
    realpathSync(name) { const node = nodeAt(name); return node.target || name; },
    lstatSync: name => stat(nodeAt(name)),
    mkdirSync(name, options = {}) {
      if (nodes.has(name)) { if (options.recursive && nodeAt(name).kind === "directory") return; throw failure("EEXIST"); }
      const parent = path.dirname(name);
      if (!nodes.has(parent) && options.recursive) fs.mkdirSync(parent, options);
      if (nodeAt(parent).kind !== "directory") throw failure("ENOTDIR");
      writes.push(["mkdir", name]); put(name, "directory");
    },
    openSync(name, flags) {
      const exclusive = typeof flags === "string" && flags.includes("x");
      const creates = typeof flags === "string" ? flags.includes("w") : Boolean(flags & constants.O_CREAT);
      if (exclusive && nodes.has(name)) throw failure("EEXIST");
      if (!nodes.has(name) && creates) {
        nodeAt(path.dirname(name)); writes.push(["create", name]); put(name, "file");
      }
      const node = nodeAt(name);
      if (typeof flags === "number" && flags & constants.O_NOFOLLOW && node.kind === "symlink") throw failure("ELOOP");
      if (typeof flags === "number" && flags & constants.O_DIRECTORY && node.kind !== "directory") throw failure("ENOTDIR");
      const current = fd++; descriptors.set(current, { name, node }); return current;
    },
    closeSync(value) { assert(descriptors.delete(value), "only open memory descriptors may close"); },
    fsyncSync(value) { assert(descriptors.has(value)); },
    readFileSync(value, encoding) {
      const current = handle(value);
      reads.push(current.name);
      const bytes = current.node.bytes;
      return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
    },
    writeFileSync(value, bytes, options = {}) {
      if (typeof value !== "number") {
        if (options.flag === "wx" && nodes.has(value)) throw failure("EEXIST");
        if (!nodes.has(value)) { nodeAt(path.dirname(value)); put(value, "file"); }
      }
      const current = handle(value); change(current.name, current.node, bytes);
    },
    appendFileSync(value, bytes) { const current = handle(value); change(current.name, current.node, bytes, true); },
    renameSync(from, to) {
      const node = nodeAt(from); nodeAt(path.dirname(to));
      writes.push(["rename", from, to]); nodes.delete(from); nodes.set(to, node);
    },
    readdirSync(name) {
      assert.equal(nodeAt(name).kind, "directory");
      return [...nodes.keys()].filter(entry => entry !== name && path.dirname(entry) === name).map(entry => path.basename(entry));
    }
  };
  function unlinkCapability(capability, rootDescriptor) {
    const root = descriptors.get(rootDescriptor);
    assert(root && root.node.kind === "directory");
    for (const [key, field] of [["device", "dev"], ["inode", "ino"], ["uid", "uid"]]) assert.equal(capability.root[key], root.node[field]);
    let parent = root.name;
    for (const ancestor of capability.ancestors) {
      assert.equal(path.basename(ancestor.name), ancestor.name);
      parent = path.join(parent, ancestor.name);
      const node = nodeAt(parent);
      assert.equal(node.kind, "directory");
      for (const [key, field] of [["device", "dev"], ["inode", "ino"], ["uid", "uid"]]) assert.equal(ancestor[key], node[field]);
    }
    assert.equal(path.basename(capability.leaf.name), capability.leaf.name);
    const target = path.join(parent, capability.leaf.name), node = nodeAt(target);
    assert(target.startsWith(root.name + "/"));
    for (const [key, field] of [["device", "dev"], ["inode", "ino"], ["uid", "uid"], ["kind", "kind"], ["nlink", "nlink"]]) assert.equal(capability.leaf[key], node[field]);
    unlinks.push(target); writes.push(["unlink", target]); nodes.delete(target);
    if (failAfterUnlink) { failAfterUnlink = false; throw failure("SIMULATED_AFTER_UNLINK"); }
  }
  const childProcess = {
    spawn: unexpected,
    execFileSync(command, args, options = {}) {
      if (command === "ps") {
        assert.deepEqual(Array.from(args), ["-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="]);
        return rows.map(row => `${row.pid} 1 ${row.pid} S ${row.lstart} /memory/node`).join("\n") + "\n";
      }
      if (command === "/usr/sbin/lsof") {
        assert.equal(args[0], "-nP"); assert.equal(args[1], "+D");
        assert(args[2].startsWith(`${repo}/verification/runs/`));
        throw Object.assign(failure("NO_OPEN_FILES"), { status: 1, stdout: "", stderr: "" });
      }
      assert.equal(command, "/usr/bin/python3");
      assert.equal(args[0], "-I"); assert.equal(args[1], "-S");
      if (path.basename(args[2]) === "regression-safe-unlink.py") unlinkCapability(JSON.parse(args[3]), options.stdio[3]);
      else {
        assert.equal(path.basename(args[2]), "layered-regression-unlink.py");
        for (const entry of JSON.parse(options.input)) {
          const root = descriptors.get(options.stdio[3]);
          assert.equal(path.join(root.name, entry.relative), path.join(root.name, ...entry.capability.ancestors.map(a => a.name), entry.capability.leaf.name));
          unlinkCapability(entry.capability, options.stdio[3]);
          fs.appendFileSync(options.stdio[4], JSON.stringify({ relative: entry.relative, deleted: true }) + "\n");
        }
      }
      return "";
    }
  };
  const context = createContext({ process: processDouble, Buffer, setTimeout: unexpected, setInterval: unexpected,
    clearTimeout: unexpected, clearInterval: unexpected });
  const modules = new Map();
  const synthetic = (name, exports) => new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  }, { context, identifier: name });
  for (const [name, exports] of [
    ["node:fs", fs], ["node:child_process", childProcess], ["node:path", { default: path }],
    ["node:crypto", { createHash, randomUUID: () => `00000000-0000-4000-8000-${String(++nonce).padStart(12, "0")}` }],
    ["node:timers/promises", { setTimeout: unexpected }]
  ]) modules.set(name, synthetic(name, exports));
  for (const [name, source] of sources) modules.set(name, new SourceTextModule(source, {
    context, identifier: `${repo}/scripts/helpers/${name}`,
    initializeImportMeta(meta) { meta.dirname = `${repo}/scripts/helpers`; meta.url = `file://${repo}/scripts/helpers/${name}`; }
  }));
  const module = modules.get("layered-regression-resources.mjs");
  await module.link(specifier => {
    const target = modules.get(specifier.startsWith("./") ? specifier.slice(2) : specifier);
    assert(target, `unexpected production dependency: ${specifier}`); return target;
  });
  await module.evaluate();
  const rootFor = selected => path.join(repo, "verification/runs", selected);
  return { api: module.namespace, nodes, fs, writes, unlinks, reads, descriptors, rootFor,
    journal: selected => path.join(rootFor(selected), "run-intents.ndjson"),
    lock: selected => path.join(rootFor(selected), "active-run.json"),
    json: file => JSON.parse(fs.readFileSync(file, "utf8")),
    records: selected => fs.readFileSync(path.join(rootFor(selected), "run-intents.ndjson"), "utf8").trim().split("\n").map(JSON.parse),
    replaceJson(file, value) { fs.writeFileSync(file, JSON.stringify(value) + "\n"); },
    restart({ priorAlive = false, drift = false } = {}) {
      rows = [{ pid: 402, lstart: "Mon Oct 26 07:00:00 2026" },
        ...(priorAlive || drift ? [{ pid: 401, lstart: drift ? "Mon Oct 26 08:00:00 2026" : "Mon Oct 26 06:00:00 2026" }] : [])];
      processDouble.pid = 402;
    },
    failNextUnlinkAfterDeletion() { failAfterUnlink = true; }
  };
}

function rejectsWithoutWrites(h, operation, code) {
  const before = h.writes.length;
  assert.throws(operation, error => error.code === code, code);
  assert.equal(h.writes.length, before, `${code} must precede resource mutations`);
}

test("default A226 and explicit A227-03 keep the same UUID in separate roots, leases and journals", async () => {
  const h = await fixture(), api = h.api;
  assert.equal(api.taskRoot, h.rootFor("A226"));
  assert.equal(api.taskRootFor(), api.taskRoot);
  const oldLease = api.acquireLayerLease(runId), newLease = api.acquireLayerLease(runId, scope);
  const oldRun = api.RunResources.create("contract", runId, oldLease);
  const newRun = api.RunResources.create("contract", runId, newLease, scope);
  assert.equal(oldRun.root, path.join(h.rootFor("A226"), runId));
  assert.equal(newRun.root, path.join(h.rootFor(scope), runId));
  assert.equal(oldRun.state.owner, "A226"); assert.equal(newRun.state.owner, scope);
  assert.equal(oldRun.state.cleanup, "CLEANUP_PENDING"); assert.equal(newRun.state.cleanup, "CLEANUP_PENDING");
  assert.equal(api.RunResources.load(runId).root, oldRun.root);
  assert.equal(api.RunResources.load(runId, scope).root, newRun.root);
  assert(h.records("A226").some(entry => entry.event === "created"));
  assert(h.records(scope).some(entry => entry.event === "created"));
  const oldFile = oldRun.fileResource("owned.txt", "old-scope"), newFile = newRun.fileResource("owned.txt", "new-scope");
  const oldPath = oldRun.path(oldFile), newPath = newRun.path(newFile);
  assert.throws(() => newRun.path(oldFile), error => error.code === "OWNER_MISMATCH");
  assert.equal(newRun.cleanupFiles(), "PASS");
  assert.equal(h.fs.readFileSync(oldPath, "utf8"), "old-scope");
  assert.equal(h.nodes.has(newPath), false);
  assert.equal(oldRun.cleanupFiles(), "PASS");
  oldLease.release(); newLease.release();
  assert.deepEqual(h.unlinks.sort(), [oldPath, newPath, h.lock("A226"), h.lock(scope)].sort());
  assert.equal(h.descriptors.size, 0);
});

test("unknown scopes and non-v4 new-scope IDs reject before allocating or journaling", async () => {
  const h = await fixture(), api = h.api;
  for (const selected of ["A227", "../A226", "", null]) {
    for (const operation of [() => api.taskRootFor(selected), () => api.acquireLayerLease(runId, selected),
      () => api.RunResources.create("contract", runId, null, selected), () => api.RunResources.load(runId, selected)]) {
      rejectsWithoutWrites(h, operation, "INVALID_RESOURCE_SCOPE");
    }
  }
  for (const id of ["legacy-scope-run", runId.replaceAll("-", ""), runId.replace("4cde", "1cde"), `${runId}\n`]) {
    rejectsWithoutWrites(h, () => api.acquireLayerLease(id, scope), "INVALID_RUN_ID");
    rejectsWithoutWrites(h, () => api.RunResources.create("contract", id, null, scope), "INVALID_RUN_ID");
  }
  const legacy = api.RunResources.create("contract", "legacy-scope-run");
  assert.equal(legacy.state.owner, "A226");
});

test("create accepts only its live acquired lease, rejecting wrong scope, run, forgery and release", async () => {
  const h = await fixture(), api = h.api;
  const lease = api.acquireLayerLease(runId, scope);
  rejectsWithoutWrites(h, () => api.RunResources.create("contract", runId, null, scope), "LEASE_REQUIRED");
  rejectsWithoutWrites(h, () => api.RunResources.create("contract", runId, { ...lease }, scope), "LEASE_UNPROVEN");
  rejectsWithoutWrites(h, () => api.RunResources.create("contract", otherRunId, lease, scope), "LEASE_SCOPE_OR_RUN_MISMATCH");
  rejectsWithoutWrites(h, () => api.RunResources.create("contract", runId, lease), "LEASE_SCOPE_OR_RUN_MISMATCH");
  lease.release();
  rejectsWithoutWrites(h, () => api.RunResources.create("contract", runId, lease, scope), "LEASE_ALREADY_RELEASED");
});

test("release-after-unlink recovery uses only the exact scope journal and never the sibling lock", async () => {
  const h = await fixture(), api = h.api;
  api.acquireLayerLease(runId);
  const lease = api.acquireLayerLease(runId, scope);
  const sibling = h.fs.readFileSync(h.journal("A226"), "utf8");
  h.failNextUnlinkAfterDeletion();
  assert.throws(() => lease.release(), error => error.code === "SIMULATED_AFTER_UNLINK");
  assert.equal(h.nodes.has(h.lock(scope)), false);
  assert(h.records(scope).some(entry => entry.event === "lease-release-intent"));
  lease.release(); lease.release();
  assert.equal(h.fs.readFileSync(h.journal("A226"), "utf8"), sibling);
  assert(h.nodes.has(h.lock("A226")));
  assert.deepEqual(h.unlinks, [h.lock(scope)]);
  assert(h.records(scope).some(entry => entry.event === "lease-released" && entry.disposition === "ABSENT_AFTER_RELEASE_INTENT"));
  assert.equal(h.descriptors.size, 0);
});

test("lease file, journal and task-root identity/link changes block create and release", async () => {
  for (const [tamper, code] of [
    [h => { h.nodes.get(h.lock(scope)).nlink = 2; }, "OWNER_OR_LINK_CHANGED"],
    [h => { h.nodes.get(h.lock(scope)).kind = "symlink"; }, "UNSAFE_ENTRY"],
    [h => { h.nodes.get(h.rootFor(scope)).ino++; }, "LEASE_ROOT_CHANGED"],
    [h => { h.nodes.get(h.rootFor(scope)).kind = "symlink"; }, "UNSAFE_ANCESTOR"]
  ]) {
    const h = await fixture(), lease = h.api.acquireLayerLease(runId, scope);
    tamper(h);
    rejectsWithoutWrites(h, () => h.api.RunResources.create("contract", runId, lease, scope), code);
    rejectsWithoutWrites(h, () => lease.release(), code);
    assert.equal(h.unlinks.length, 0);
  }
  const h = await fixture(), lease = h.api.acquireLayerLease(runId, scope);
  const records = h.records(scope).map(entry => entry.event === "lease-created" ? { ...entry, runId: otherRunId } : entry);
  h.fs.writeFileSync(h.journal(scope), records.map(entry => JSON.stringify(entry)).join("\n") + "\n");
  rejectsWithoutWrites(h, () => h.api.RunResources.create("contract", runId, lease, scope), "LEASE_REGISTRATION_CHANGED");
  rejectsWithoutWrites(h, () => lease.release(), "LEASE_REGISTRATION_CHANGED");
});

test("a replaced or linked new-scope journal cannot authorize creation, release or orphan recovery", async () => {
  for (const tamper of [
    node => { node.ino++; },
    node => { node.kind = "symlink"; },
    node => { node.nlink = 2; }
  ]) {
    const h = await fixture(), api = h.api, lease = api.acquireLayerLease(runId, scope);
    const bytes = h.fs.readFileSync(h.journal(scope), "utf8");
    tamper(h.nodes.get(h.journal(scope)));
    assert.equal(h.fs.readFileSync(h.journal(scope), "utf8"), bytes, "the replacement preserves every journal byte");
    const denied = operation => {
      const before = h.writes.length;
      assert.throws(operation);
      assert.equal(h.writes.length, before);
      assert.equal(h.unlinks.length, 0);
      assert(h.nodes.has(h.lock(scope)));
    };
    denied(() => api.RunResources.create("contract", runId, lease, scope));
    denied(() => lease.release());
    h.restart();
    denied(() => api.RunResources.load(runId, scope));
  }
});

test("approved operations reject a replaced journal without reading its historical contents", async () => {
  for (const tamper of [node => { node.ino++; }, node => { node.kind = "symlink"; }, node => { node.nlink = 2; }]) {
    const h = await fixture(), api = h.api;
    const run = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
    const file = run.fileResource("protected.txt", "owned-content"), filePath = run.path(file);
    const beforeReads = h.reads.filter(name => name === h.journal(scope)).length;
    for (let i = 0; i < 10; i++) { run.assertRoot(); assert.equal(run.path(file), filePath); }
    assert.equal(h.reads.filter(name => name === h.journal(scope)).length, beforeReads);
    tamper(h.nodes.get(h.journal(scope)));
    for (const operation of [() => run.assertRoot(), () => run.path(file), () => run.save(), () => run.cleanupFiles()]) {
      rejectsWithoutWrites(h, operation, "LEASE_JOURNAL_CHANGED");
    }
    assert.equal(h.unlinks.length, 0);
    assert.equal(h.fs.readFileSync(filePath, "utf8"), "owned-content");
  }
});

test("a consumed new-scope run ID cannot acquire an unclosable second lease", async () => {
  const h = await fixture(), api = h.api;
  const lease = api.acquireLayerLease(runId, scope);
  lease.release();
  assert.equal(h.nodes.has(h.lock(scope)), false);
  const beforeWrites = h.writes.length, beforeUnlinks = h.unlinks.length;
  assert.throws(() => api.acquireLayerLease(runId, scope), { code: "RUN_ID_CONSUMED" });
  assert.equal(h.writes.length, beforeWrites);
  assert.equal(h.unlinks.length, beforeUnlinks);
  assert.equal(h.nodes.has(h.lock(scope)), false);
  const fresh = api.acquireLayerLease(otherRunId, scope);
  fresh.release();
  assert.equal(h.nodes.has(h.lock(scope)), false);
});

test("explicit load rejects a sibling-scope state and replaced or linked run root", async () => {
  for (const tamper of [
    (h, oldRun, newRun) => h.replaceJson(newRun.file, h.json(oldRun.file)),
    (h, oldRun, newRun) => { h.nodes.get(newRun.root).ino++; },
    (h, oldRun, newRun) => { h.nodes.get(newRun.root).kind = "symlink"; }
  ]) {
    const h = await fixture(), api = h.api;
    const oldRun = api.RunResources.create("contract", runId, api.acquireLayerLease(runId));
    const newRun = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
    tamper(h, oldRun, newRun);
    const before = h.writes.length;
    assert.throws(() => api.RunResources.load(runId, scope), error => ["OWNER_MISMATCH", "ROOT_IDENTITY_CHANGED", "UNSAFE_ANCESTOR"].includes(error.code));
    assert.equal(h.writes.length, before);
    assert.equal(api.RunResources.load(runId).root, oldRun.root);
  }
});

test("lease-only initialization recovery requires an absent owner and stays within the requested scope", async () => {
  for (const prior of [{ priorAlive: true }, { drift: true }, {}]) {
    const h = await fixture(), api = h.api;
    api.acquireLayerLease(runId); api.acquireLayerLease(runId, scope);
    h.restart(prior);
    const siblingJournal = h.fs.readFileSync(h.journal("A226"), "utf8");
    if (prior.priorAlive || prior.drift) {
      rejectsWithoutWrites(h, () => api.RunResources.load(runId, scope), "INITIALIZATION_OUTCOME_UNKNOWN");
      continue;
    }
    const run = api.RunResources.load(runId, scope);
    assert.equal(run.state.tier, "initialization");
    assert.equal(run.state.firstError.code, "INITIALIZATION_ABORTED");
    assert.equal(run.state.business, "FAIL"); assert.equal(run.state.cleanup, "PASS");
    assert.equal(run.state.parent.pid, 401);
    api.releaseRecoveredLayerLease(run);
    assert.equal(run.state.lease.status, "RELEASED");
    assert.equal(h.fs.readFileSync(h.journal("A226"), "utf8"), siblingJournal);
    assert(h.nodes.has(h.lock("A226")));
    assert.deepEqual(h.unlinks, [h.lock(scope)]);
    assert.equal(h.descriptors.size, 0);
  }
});

test("an empty registered root needs an absent proven owner, never a live or missing lease owner", async () => {
  const h = await fixture(), api = h.api;
  const run = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
  h.nodes.delete(run.file); // Simulate interruption before the first durable state.
  rejectsWithoutWrites(h, () => api.RunResources.load(runId, scope), "INITIALIZATION_OUTCOME_UNKNOWN");
  h.restart();
  const recovered = api.RunResources.load(runId, scope);
  assert.equal(recovered.state.firstError.code, "INITIALIZATION_ABORTED");
  assert.equal(recovered.state.business, "FAIL");
  assert.equal(recovered.state.cleanup, "PASS");
  api.releaseRecoveredLayerLease(recovered);
  assert.deepEqual(h.unlinks, [h.lock(scope)]);
  assert.equal(h.descriptors.size, 0);
  for (const missing of ["lease", "owner"]) {
    const denied = await fixture();
    const candidate = denied.api.RunResources.create("contract", runId, denied.api.acquireLayerLease(runId, scope), scope);
    denied.nodes.delete(candidate.file); denied.restart();
    const journal = denied.records(scope).filter(entry => missing !== "lease" || entry.event !== "lease-created");
    if (missing === "owner") delete journal.find(entry => entry.event === "lease-created").owner;
    denied.fs.writeFileSync(denied.journal(scope), journal.map(entry => JSON.stringify(entry)).join("\n") + "\n");
    rejectsWithoutWrites(denied, () => denied.api.RunResources.load(runId, scope),
      missing === "lease" ? "INITIALIZATION_OUTCOME_UNKNOWN" : "LEASE_UNPROVEN");
  }
});

test("load binds persisted parent and lease fields to the journal before granting file access", async () => {
  for (const tamper of [
    state => { state.parent.pid = 9999; state.lease.owner = { ...state.parent }; },
    state => { state.lease.token = otherRunId; },
    state => { state.lease.identity.inode++; },
    state => { state.lease.rootIdentity.inode++; },
    state => { state.lease.runId = otherRunId; }
  ]) {
    const h = await fixture(), api = h.api;
    const run = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
    const file = run.fileResource("protected.txt", "original-owner-remains-alive");
    const filePath = run.path(file), state = h.json(run.file);
    tamper(state); h.replaceJson(run.file, state);
    rejectsWithoutWrites(h, () => api.RunResources.load(runId, scope), "LEASE_REGISTRATION_CHANGED");
    assert.equal(h.unlinks.length, 0);
    assert.equal(h.fs.readFileSync(filePath, "utf8"), "original-owner-remains-alive");
    assert.equal(h.json(h.lock(scope)).owner.pid, 401);
  }
});

test("an approved loaded run cannot change its in-memory parent and lease owner together", async () => {
  const h = await fixture(), api = h.api;
  const run = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
  const file = run.fileResource("protected.txt", "owned-content"), filePath = run.path(file);
  const loaded = api.RunResources.load(runId, scope), loadedFile = loaded.state.resources[0];
  loaded.state.parent.pid = 9999;
  loaded.state.lease.owner = { ...loaded.state.parent };
  for (const operation of [() => loaded.assertRoot(), () => loaded.path(loadedFile), () => loaded.save(), () => loaded.cleanupFiles()]) {
    rejectsWithoutWrites(h, operation, "LEASE_REGISTRATION_CHANGED");
  }
  assert.equal(h.unlinks.length, 0);
  assert.equal(h.fs.readFileSync(filePath, "utf8"), "owned-content");
  assert.equal(h.json(run.file).parent.pid, 401);
});

test("a direct new-scope constructor with copied valid state gains no save or cleanup capability", async () => {
  const h = await fixture(), api = h.api;
  const run = api.RunResources.create("contract", runId, api.acquireLayerLease(runId, scope), scope);
  const file = run.fileResource("protected.txt", "owned-content"), filePath = run.path(file);
  const forged = new api.RunResources(run.root, scope);
  forged.state = h.json(run.file);
  for (const operation of [() => forged.assertRoot(), () => forged.save(), () => forged.cleanupFiles()]) {
    rejectsWithoutWrites(h, operation, "RUN_OWNERSHIP_UNPROVEN");
  }
  assert.equal(h.unlinks.length, 0);
  assert.equal(h.fs.readFileSync(filePath, "utf8"), "owned-content");
});

test("a normally released run remains read-only loadable while another run owns the scope lease", async () => {
  const h = await fixture(), api = h.api, lease = api.acquireLayerLease(runId, scope);
  const run = api.RunResources.create("contract", runId, lease, scope);
  run.fileResource("owned.txt", "completed-content");
  run.state.business = "PASS";
  assert.equal(run.cleanupFiles(), "PASS");
  lease.release(); run.state.lease.status = "RELEASED"; run.save();
  const currentLease = api.acquireLayerLease(otherRunId, scope);
  api.RunResources.create("contract", otherRunId, currentLease, scope);
  const beforeWrites = h.writes.length, beforeUnlinks = h.unlinks.length;
  const currentLock = h.fs.readFileSync(h.lock(scope), "utf8");
  const loaded = api.RunResources.load(runId, scope);
  assert.equal(loaded.state.runId, runId);
  assert.equal(loaded.state.business, "PASS");
  assert.equal(loaded.state.cleanup, "PASS");
  assert.equal(loaded.state.lease.status, "RELEASED");
  assert.equal(h.writes.length, beforeWrites);
  assert.equal(h.unlinks.length, beforeUnlinks);
  assert.equal(h.fs.readFileSync(h.lock(scope), "utf8"), currentLock);
  assert.equal(h.json(h.lock(scope)).runId, otherRunId);
});

// The outer success-contract script is executed unchanged with narrow operation
// stubs, solely to inject publication/cleanup failures without host resources.
async function outerContractFault({ fixtureFails = false, cleanupFails = false, publicationFails = false, finalSource = "stable" } = {}) {
  const repo = "/memory/jdy", root = `${repo}/verification/runs/${scope}/${runId}`;
  const filename = `${repo}/scripts/layered-resource-scope-contract.mjs`;
  const sourcePaths = new Set([filename, `${repo}/scripts/helpers/layered-regression-resources.mjs`]);
  const reads = new Map(), order = [], processDouble = { argv: ["node", filename], getuid: () => 501 };
  let output, now = 0;
  const run = {
    root,
    state: { business: "NOT_RUN", cleanup: "CLEANUP_PENDING", firstError: null, recoveryErrors: [], lease: { status: "CREATED" } },
    save() {},
    fileResource() { if (fixtureFails) throw failure("FIXTURE_FAILURE"); return { relative: "scope-fixture.txt" }; },
    path: resource => `${root}/${resource.relative}`,
    firstError(code) {
      order.push("first-error"); this.state.firstError ??= { code }; this.state.business = "FAIL";
      if (publicationFails) throw failure("ERROR_PUBLICATION_FAILED");
    },
    cleanupFiles() {
      order.push("cleanup");
      if (cleanupFails) throw failure("CLEANUP_PUBLICATION_FAILED");
      this.state.cleanup = "PASS";
    },
    report(extra) { return { ...this.state, ...extra, ok: this.state.business === "PASS" && this.state.cleanup === "PASS" }; }
  };
  const fs = {
    lstatSync() { throw failure("ENOENT"); },
    readdirSync: unexpected,
    readFileSync(file, encoding) {
      if (file === `${root}/scope-fixture.txt`) {
        assert.equal(encoding, "utf8"); return "A227-03 owned scope fixture\n";
      }
      assert(sourcePaths.has(file), "only the two source-binding paths may be read");
      const count = (reads.get(file) || 0) + 1; reads.set(file, count);
      if (count >= 3 && finalSource === "unreadable") throw failure("SOURCE_READ_FAILED");
      return Buffer.from(count >= 3 && finalSource === "changed" ? "changed-source" : `stable-source:${file}`);
    }
  };
  const resources = {
    repoRoot: repo, taskRoot: `${repo}/verification/runs/A226`,
    taskRootFor(selected) { assert.equal(selected, scope); return `${repo}/verification/runs/${scope}`; },
    digest: bytes => createHash("sha256").update(bytes).digest("hex"),
    acquireLayerLease(id, selected) {
      assert.equal(id, runId); assert.equal(selected, scope);
      return { release() { order.push("lease-release"); } };
    },
    RunResources: { create: () => run, load: () => run }
  };
  const context = createContext({ process: processDouble, console: { log(value) { output = JSON.parse(value); } } });
  const dependencies = new Map([
    ["node:assert/strict", { default: assert }], ["node:crypto", { randomUUID: () => runId }],
    ["node:fs", fs], ["node:path", { default: path }], ["node:perf_hooks", { performance: { now: () => ++now } }],
    ["./helpers/layered-regression-resources.mjs", resources]
  ]);
  const module = new SourceTextModule(scopeContractSource, { context, identifier: filename,
    initializeImportMeta(meta) { meta.filename = filename; } });
  await module.link(specifier => {
    const exports = dependencies.get(specifier); assert(exports, `unexpected outer dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  return { output, exitCode: processDouble.exitCode, order, run, reads };
}

test("outer contract still releases its lease when first-error publication and file cleanup both throw", async () => {
  const result = await outerContractFault({ fixtureFails: true, publicationFails: true, cleanupFails: true });
  assert.deepEqual(result.order.slice(0, 3), ["first-error", "cleanup", "lease-release"]);
  assert.equal(result.run.state.lease.status, "RELEASED");
  assert.equal(result.output.ok, false);
  assert.equal(result.output.business, "FAIL");
  assert.equal(result.output.cleanup, "CLEANUP_PENDING");
  assert.equal(result.output.firstError.code, "FIXTURE_FAILURE");
  assert(result.output.secondaryErrors.some(row => row.operation === "first-error-publication"));
  assert(result.output.secondaryErrors.some(row => row.operation === "file-cleanup"));
  assert.equal(result.exitCode, 2);
});

test("outer contract turns a final source-read failure or changed digest into business failure", async () => {
  for (const finalSource of ["unreadable", "changed"]) {
    const result = await outerContractFault({ finalSource });
    assert(result.order.includes("lease-release"));
    assert([...result.reads.values()].some(count => count === 3), "the fault must occur at the final binding check");
    assert.equal(result.output.contract.sourceUnchanged, false);
    assert.equal(result.output.contract.legacyLedgerUnchanged, true);
    assert.equal(result.output.business, "FAIL");
    assert.equal(result.output.cleanup, "PASS");
    assert.equal(result.output.ok, false);
    assert.equal(result.exitCode, 1);
  }
});

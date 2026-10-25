import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { loadClosedHistoryAdmission } from "../helpers/layered-closed-history.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const encoded = (value) => Buffer.from(JSON.stringify(value) + "\n");
const missing = () => Object.assign(new Error("missing"), { code: "ENOENT" });

// Everything, including open descriptors and stat changes, stays in memory.
function fixture({ business = "PASS", repoRoot = "/fixture/repo", originalRepo = repoRoot } = {}) {
  const uid = 101, device = 22, runId = "historical-run-0001";
  const taskRoot = path.join(repoRoot, "verification/runs/A226");
  const root = path.join(originalRepo, "verification/runs/A226", runId);
  const actualRoot = path.join(taskRoot, runId), manifestPath = path.join(repoRoot, "config/layered-closed-history.json");
  const journalPath = path.join(taskRoot, "run-intents.ndjson");
  const rootIdentity = { device: 11, inode: 900, uid, kind: "directory", nlink: 2, size: 64, mtimeMs: 1, ctimeMs: 1 };
  const state = { version: 1, runId, tier: "contract", owner: "A226", root, rootIdentity,
    parent: { pid: 123, lstart: "historical" }, resources: [
      { kind: "file", relative: "fixture.txt", owner: runId, status: "DELETED" },
      { kind: "tree", relative: "data", owner: runId, status: "DELETED" },
      { kind: "process", relative: "process-0", owner: runId, status: "RELEASED" },
      { kind: "container", relative: "postgres", owner: runId, status: "RELEASED" },
    ], firstError: business === "FAIL" ? { code: "ORIGINAL_FAILURE" } : null,
    business, cleanup: "PASS", cleanupErrors: [], recoveryErrors: [] };
  let result = { ...structuredClone(state), ok: business === "PASS", endedAt: "original-end" };
  const records = [
    { event: "intent", runId, root, owner: "A226" },
    { event: "created", runId, rootIdentity: structuredClone(rootIdentity) },
  ];
  const entry = { runId, root, rootIdentity: structuredClone(rootIdentity), business, files: [], journalSha256: "" };
  const manifest = { schemaVersion: 1, kind: "reviewed-closed-history", entries: [entry] };
  const nodes = new Map(), descriptors = new Map();
  let nextInode = 1000, nextFd = 1;
  const calls = [];
  function put(name, kind, content = "", extra = {}) {
    const bytes = Buffer.from(content);
    nodes.set(name, { kind, bytes, dev: device, ino: nextInode++, uid, mode: kind === "directory" ? 0o40700 : 0o100600,
      nlink: kind === "directory" ? 2 : 1, size: bytes.length, mtimeMs: 10, ctimeMs: 10, ...extra });
  }
  for (const name of [repoRoot, path.join(repoRoot, "config"), path.join(repoRoot, "verification"),
    path.join(repoRoot, "verification/runs"), taskRoot, actualRoot]) put(name, "directory");
  nodes.get(actualRoot).ino = rootIdentity.inode;
  const hooks = {};
  function stat(node) {
    const copy = { ...node };
    return { ...copy, isFile: () => copy.kind === "file", isDirectory: () => copy.kind === "directory", isSymbolicLink: () => copy.kind === "symlink" };
  }
  const fs = {
    realpathSync(name) { calls.push(["realpath", name]); return hooks.realpath?.(name) ?? name; },
    lstatSync(name) {
      calls.push(["lstat", name]);
      const override = hooks.lstat?.(name);
      if (override) return stat(override);
      if (!nodes.has(name)) throw missing();
      return stat(nodes.get(name));
    },
    readdirSync(name) {
      calls.push(["readdir", name]);
      return [...nodes.keys()].filter((file) => path.dirname(file) === name).map((file) => path.basename(file));
    },
    openSync(name, flags) {
      calls.push(["open", name, flags]);
      if (!nodes.has(name)) throw missing();
      const fd = nextFd++; descriptors.set(fd, { name, node: nodes.get(name) }); return fd;
    },
    fstatSync(fd) {
      const handle = descriptors.get(fd);
      hooks.fstat?.(handle);
      return stat(handle.node);
    },
    readSync(fd, buffer, offset, length, position) {
      const handle = descriptors.get(fd);
      hooks.read?.(handle);
      const bytes = handle.node.bytes.subarray(position, position + length);
      bytes.copy(buffer, offset); return bytes.length;
    },
    closeSync(fd) { assert(descriptors.delete(fd)); },
  };
  function freeze({ syncResult = true } = {}) {
    if (syncResult) result = { ...structuredClone(state), ok: state.business === "PASS", endedAt: "original-end" };
    put(path.join(actualRoot, "resources.json"), "file", encoded(state));
    put(path.join(actualRoot, "result.json"), "file", encoded(result));
    put(path.join(actualRoot, "deletion.ndjson"), "file", "");
    entry.files = ["resources.json", "result.json", "deletion.ndjson"].map((name) => {
      const bytes = nodes.get(path.join(actualRoot, name)).bytes;
      return { name, bytes: bytes.length, sha256: sha256(bytes) };
    });
    const journal = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
    put(journalPath, "file", journal);
    entry.journalSha256 = sha256(records.filter((record) => record.runId === runId).map((record) => JSON.stringify(record)).join("\n") + "\n");
    put(manifestPath, "file", encoded(manifest));
  }
  freeze();
  const load = (options = {}) => loadClosedHistoryAdmission({ repoRoot, manifestPath,
    expectedManifestSha256: sha256(nodes.get(manifestPath).bytes), ...options }, { fs, uid });
  const check = () => load().assertClosed(runId);
  return { uid, runId, repoRoot, taskRoot, root: actualRoot, manifestPath, journalPath, state, entry, manifest, records,
    nodes, descriptors, hooks, calls, put, freeze, load, check, get result() { return result; } };
}

test("only reviewed closed history admits device drift and exposes no resource capability", () => {
  const f = fixture(), admission = f.load();
  assert.deepEqual(Object.keys(admission), ["assertClosed"]);
  assert(Object.isFrozen(admission));
  assert.equal(admission.assertClosed(f.runId), true);
  assert.equal(f.descriptors.size, 0);
  assert.equal(f.state.rootIdentity.device, 11);
  assert.equal(f.nodes.get(f.root).dev, 22);
});

test("historical FAIL and NOT_RUN are admitted without promoting business outcome", () => {
  for (const business of ["FAIL", "NOT_RUN"]) {
    const f = fixture({ business });
    assert.equal(f.check(), true); assert.equal(f.state.business, business); assert.equal(f.result.ok, false);
  }
});

test("a new checkout with no historical directories returns false for a nonmember", () => {
  const f = fixture({ repoRoot: "/another/checkout", originalRepo: "/fixture/repo" });
  for (const name of [...f.nodes.keys()]) if (name.startsWith(path.join(f.repoRoot, "verification"))) f.nodes.delete(name);
  const admission = f.load(), count = f.calls.length;
  assert.equal(admission.assertClosed("new-current-run"), false);
  assert.equal(f.calls.length, count);
  assert.throws(() => admission.assertClosed(f.runId), /ROOT_BINDING_CHANGED/);
});

test("a copied historical run in another checkout cannot be admitted", () => {
  const f = fixture({ repoRoot: "/another/checkout", originalRepo: "/fixture/repo" });
  assert.throws(f.check, /ROOT_BINDING_CHANGED/);
});

test("unchanged device is also admissible and current directory timestamps need not equal creation", () => {
  const f = fixture();
  for (const node of f.nodes.values()) node.dev = 11;
  Object.assign(f.nodes.get(f.root), { nlink: 5, size: 256, mtimeMs: 400, ctimeMs: 500 });
  assert.equal(f.check(), true);
});

test("new launcher lease may exist while every historical lease remains released", () => {
  const f = fixture();
  f.state.lease = { token: "historic-token", status: "RELEASED" };
  f.records.push({ event: "lease-created", runId: f.runId, token: "historic-token" });
  f.freeze();
  f.put(path.join(f.taskRoot, "active-run.json"), "file", encoded({ runId: "new-launcher-run", token: "current" }));
  assert.equal(f.check(), true);
});

test("active leases belonging to any frozen historical run are refused", () => {
  const f = fixture();
  f.put(path.join(f.taskRoot, "active-run.json"), "file", encoded({ runId: f.runId }));
  assert.throws(f.check, /ACTIVE_HISTORICAL_RUN/);
});

test("all receipt bytes, byte lengths and complete root entry sets are frozen", () => {
  for (const change of [
    (f) => f.nodes.delete(path.join(f.root, "result.json")),
    (f) => { f.nodes.get(path.join(f.root, "resources.json")).bytes[2] ^= 1; },
    (f) => f.put(path.join(f.root, "deletion.ndjson"), "file", "changed"),
    (f) => f.put(path.join(f.root, "unregistered.txt"), "file", "unknown"),
  ]) { const f = fixture(); change(f); assert.throws(f.check, /UNKNOWN_OR_MISSING_RECEIPT|RECEIPT_CHANGED/); }
});

test("files reject links, nonregular objects, ownership changes and another device", () => {
  for (const name of ["resources.json", "result.json", "deletion.ndjson"]) {
    for (const patch of [{ kind: "symlink" }, { kind: "fifo" }, { nlink: 2 }, { uid: 999 }, { dev: 33 }]) {
      const f = fixture(); Object.assign(f.nodes.get(path.join(f.root, name)), patch);
      assert.throws(f.check, /UNSAFE_FILE|FILE_DEVICE_CHANGED/);
    }
  }
});

test("manifest, journal and lease reads have the same link and owner guards", () => {
  for (const select of [(f) => f.manifestPath, (f) => f.journalPath, (f) => path.join(f.taskRoot, "active-run.json")]) {
    const f = fixture();
    f.put(path.join(f.taskRoot, "active-run.json"), "file", encoded({ runId: "new-launcher-run" }));
    f.nodes.get(select(f)).nlink = 2;
    assert.throws(f.check, /UNSAFE_FILE/);
  }
});

test("root inode, owner, kind and current filesystem identity remain strict", () => {
  for (const patch of [{ ino: 999 }, { uid: 999 }, { kind: "symlink" }, { kind: "file" }, { dev: 33 }]) {
    const f = fixture(); Object.assign(f.nodes.get(f.root), patch);
    assert.throws(f.check, /ROOT_IDENTITY_CHANGED|UNSAFE_ANCESTOR|ANCESTOR_DEVICE_CHANGED/);
  }
});

test("ancestor links, owner changes and repository realpath aliases are rejected", () => {
  for (const patch of [{ kind: "symlink" }, { uid: 999 }, { dev: 33 }]) {
    const f = fixture(); Object.assign(f.nodes.get(f.taskRoot), patch);
    assert.throws(f.check, /UNSAFE_ANCESTOR|ANCESTOR_DEVICE_CHANGED/);
  }
  const f = fixture(); f.hooks.realpath = () => "/aliased/root";
  assert.throws(f.check, /SYMLINK_ROOT/);
});

test("state/result agreement includes all nested state keys", () => {
  const f = fixture(); f.result.resources[0].status = "CREATED"; f.freeze({ syncResult: false });
  assert.throws(f.check, /RESULT_STATE_MISMATCH/);
});

test("even freshly frozen mismatched run, owner, root or old identity is rejected", () => {
  for (const change of [
    (s) => { s.runId = "different-run"; }, (s) => { s.owner = "other-owner"; },
    (s) => { s.root = "/other/root"; }, (s) => { s.rootIdentity = { ...s.rootIdentity, device: 88 }; },
  ]) { const f = fixture(); change(f.state); f.freeze(); assert.throws(f.check, /STATE_BINDING_CHANGED/); }
});

test("pending cleanup, recovery errors, cleanup errors and business promotion fail closed", () => {
  for (const change of [
    (s) => { s.cleanup = "CLEANUP_PENDING"; }, (s) => { s.cleanupErrors = [{ code: "UNKNOWN" }]; },
    (s) => { s.recoveryErrors = [{ code: "UNKNOWN" }]; }, (s) => { s.business = "FAIL"; },
    (s) => { delete s.cleanupErrors; },
  ]) { const f = fixture(); change(f.state); f.freeze(); assert.throws(f.check, /NOT_CLOSED/); }
  const f = fixture(); f.result.ok = false; f.freeze({ syncResult: false }); assert.throws(f.check, /NOT_CLOSED/);
});

test("a historical state with an unreleased lease cannot enter the read-only exception", () => {
  const f = fixture(); f.state.lease = { status: "CREATED" }; f.freeze();
  assert.throws(f.check, /LEASE_NOT_RELEASED/);
});

test("registration hash includes exact matching raw lines, order and every event", () => {
  for (const edit of [
    (text) => text.replace('"event":', '"event": '),
    (text) => text.trim().split("\n").reverse().join("\n") + "\n",
    (text, f) => text + JSON.stringify({ event: "later-event", runId: f.runId }) + "\n",
  ]) {
    const f = fixture(); f.put(f.journalPath, "file", edit(f.nodes.get(f.journalPath).bytes.toString(), f));
    assert.throws(f.check, /REGISTRATION_CHANGED/);
  }
});

test("unrelated launcher records and empty journal lines do not change historical hashes", () => {
  const f = fixture();
  f.put(f.journalPath, "file", "\n" + f.nodes.get(f.journalPath).bytes.toString() + "\n"
    + JSON.stringify({ event: "lease-created", runId: "new-launcher-run" }) + "\n");
  assert.equal(f.check(), true);
});

test("single created and intent records must bind the original identity, owner and root", () => {
  for (const change of [
    (f) => f.records.push(structuredClone(f.records[1])),
    (f) => { f.records[1].rootIdentity.inode++; },
    (f) => { f.records[0].owner = "other-owner"; },
    (f) => { f.records[0].root = "/other/root"; },
    (f) => f.records.splice(0, 1),
  ]) { const f = fixture(); change(f); f.freeze(); assert.throws(f.check, /REGISTRATION_MISMATCH/); }
});

test("each known resource kind must have its matching terminal status", () => {
  for (const [index, status] of [[0, "RELEASED"], [1, "SEALED"], [2, "DELETED"], [3, "CREATED"]]) {
    const f = fixture(); f.state.resources[index].status = status; f.freeze();
    assert.throws(f.check, /RESOURCE_NOT_CLOSED/);
  }
  const f = fixture(); f.state.resources[0].kind = "unrecognized"; f.freeze(); assert.throws(f.check, /UNKNOWN_RESOURCE_KIND/);
});

test("resource ownership, unique paths and traversal constraints remain enforced", () => {
  for (const change of [
    (s) => { s.resources[0].owner = "wrong-run"; },
    (s) => { s.resources[0].relative = "../outside"; },
    (s) => { s.resources[0].relative = "/outside"; },
    (s) => { s.resources[0].relative = "data/./file"; },
    (s) => { s.resources[0].relative = "data"; },
  ]) { const f = fixture(); change(f.state); f.freeze(); assert.throws(f.check, /INVALID_RESOURCE/); }
});

test("deleted resource absence requires explicit ENOENT and rejects a reappeared target", () => {
  for (const behavior of ["present", "EACCES", "ENOTDIR"]) {
    const f = fixture();
    f.hooks.lstat = (name) => {
      if (name !== path.join(f.root, "fixture.txt")) return;
      if (behavior === "present") return { ...f.nodes.get(path.join(f.root, "result.json")) };
      throw Object.assign(new Error(behavior), { code: behavior });
    };
    assert.throws(f.check, /DELETED_RESOURCE_REAPPEARED|EACCES|ENOTDIR/);
  }
});

test("deleted nested resource paths cannot traverse a symbolic-link ancestor", () => {
  const f = fixture(); f.state.resources[0].relative = "nested/file.txt"; f.freeze();
  f.hooks.lstat = (name) => name === path.join(f.root, "nested") ? { ...f.nodes.get(f.root), kind: "symlink" } : undefined;
  assert.throws(f.check, /UNSAFE_ANCESTOR/);
});

test("ordinary large receipts fit the bound while oversized files fail before opening", () => {
  const f = fixture(); f.state.proof = "x".repeat(2304470); f.freeze(); assert.equal(f.check(), true);
  const g = fixture(); g.nodes.get(path.join(g.root, "resources.json")).size = 4 * 1024 * 1024 + 1;
  assert.throws(g.check, /FILE_TOO_LARGE/);
  assert(!g.calls.some(([operation, name]) => operation === "open" && name === path.join(g.root, "resources.json")));
});

test("manifest duplication, malformed records and unsafe receipt names fail closed", () => {
  for (const change of [
    (f) => f.manifest.entries.push(structuredClone(f.entry)),
    (f) => { f.manifest.kind = "arbitrary-history"; },
    (f) => { f.entry.files[0].name = "../resources.json"; },
    (f) => { f.entry.files[0].bytes = 4 * 1024 * 1024 + 1; },
  ]) {
    const f = fixture(); change(f); f.put(f.manifestPath, "file", encoded(f.manifest));
    assert.throws(f.check, /INVALID_ENTRY|INVALID_MANIFEST|INVALID_FILES/);
  }
  const f = fixture(); f.put(f.journalPath, "file", "{bad-json}\n"); assert.throws(f.check, /INVALID_JSON/);
});

test("manifest changes after loading invalidate admission", () => {
  const f = fixture(), admission = f.load();
  f.put(f.manifestPath, "file", Buffer.concat([f.nodes.get(f.manifestPath).bytes, Buffer.from(" ")]));
  assert.throws(() => admission.assertClosed(f.runId), /MANIFEST_CHANGED/);
});

test("manifest requires the exact externally frozen digest", () => {
  const f = fixture();
  assert.throws(() => f.load({ expectedManifestSha256: undefined }), /MANIFEST_DIGEST_MISMATCH/);
  assert.throws(() => f.load({ expectedManifestSha256: "a".repeat(64) }), /MANIFEST_DIGEST_MISMATCH/);
});

test("file replacement between lstat and open and mutation during reading close descriptors", () => {
  for (const phase of ["fstat", "read"]) {
    const f = fixture(); let changed = false;
    f.hooks[phase] = (handle) => {
      if (!changed && handle.name === path.join(f.root, "resources.json")) {
        changed = true; handle.node.ino++;
      }
    };
    assert.throws(f.check, /FILE_CHANGED/); assert.equal(f.descriptors.size, 0);
  }
});

test("root replacement during receipt inspection is rejected", () => {
  const f = fixture(); let changed = false;
  f.hooks.read = (handle) => {
    if (!changed && handle.name === path.join(f.root, "resources.json")) { changed = true; f.nodes.get(f.root).ino++; }
  };
  assert.throws(f.check, /ANCESTOR_CHANGED/); assert.equal(f.descriptors.size, 0);
});

function legacyLeaseRecords() {
  const token = "12345678-1234-1234-1234-123456789abc";
  return [
    { event: "lease-intent", token, owner: { pid: 100, parentPid: 1, pgid: 100, lstart: "historical start", commandFingerprint: "a".repeat(64) }, responsibility: "A226 runner" },
    { event: "lease-created", token, identity: { device: 11, inode: 901, uid: 101, kind: "file", nlink: 1, size: 200, mtimeMs: 1, ctimeMs: 1, sha256: "b".repeat(64) } },
    { event: "lease-released", token },
  ];
}

test("legacy unbound lease metadata is allowed without contributing to a run hash or release proof", () => {
  const f = fixture(), originalHash = f.entry.journalSha256;
  f.records.push(...legacyLeaseRecords()); f.freeze();
  assert.equal(f.entry.journalSha256, originalHash);
  assert.equal(f.check(), true);
  f.state.lease = { status: "CREATED" }; f.freeze();
  assert.throws(f.check, /LEASE_NOT_RELEASED/);
});

test("legacy unbound lease metadata rejects unknown shapes, extra keys and invalid field types", () => {
  const invalid = [
    null, [], { event: "intent", owner: "A226" },
    ...legacyLeaseRecords().map((record) => ({ ...record, unexpected: true })),
    ...legacyLeaseRecords().map((record) => ({ ...record, token: "invalid-token" })),
    ...legacyLeaseRecords().map((record) => ({ ...record, token: [record.token] })),
    ...legacyLeaseRecords().map((record) => ({ ...record, runId: null })),
    { ...legacyLeaseRecords()[0], owner: { ...legacyLeaseRecords()[0].owner, pid: "100" } },
    { ...legacyLeaseRecords()[0], owner: { ...legacyLeaseRecords()[0].owner, commandFingerprint: [legacyLeaseRecords()[0].owner.commandFingerprint] } },
    { ...legacyLeaseRecords()[0], owner: { ...legacyLeaseRecords()[0].owner, extra: true } },
    { ...legacyLeaseRecords()[0], responsibility: 1 },
    { ...legacyLeaseRecords()[1], identity: { ...legacyLeaseRecords()[1].identity, nlink: 2 } },
    { ...legacyLeaseRecords()[1], identity: { ...legacyLeaseRecords()[1].identity, uid: "101" } },
    { ...legacyLeaseRecords()[1], identity: { ...legacyLeaseRecords()[1].identity, sha256: "invalid" } },
    { ...legacyLeaseRecords()[1], identity: { ...legacyLeaseRecords()[1].identity, sha256: [legacyLeaseRecords()[1].identity.sha256] } },
    { ...legacyLeaseRecords()[1], identity: { ...legacyLeaseRecords()[1].identity, extra: true } },
    { event: "lease-released", runId: "../outside", token: legacyLeaseRecords()[0].token },
  ];
  for (const record of invalid) {
    const f = fixture();
    f.put(f.journalPath, "file", f.nodes.get(f.journalPath).bytes.toString() + JSON.stringify(record) + "\n");
    assert.throws(f.check, /INVALID_JOURNAL/);
  }
});

test("late root changes during the second receipt read are rejected", () => {
  for (const change of ["unknown", "resource-reappeared", "timestamp-only"]) {
    const f = fixture(); let reads = 0;
    f.hooks.read = (handle) => {
      // Each bounded read invokes readSync once for bytes and once for EOF.
      if (handle.name !== path.join(f.root, "resources.json") || ++reads !== 3) return;
      if (change === "unknown") f.put(path.join(f.root, "unknown.txt"), "file", "late");
      if (change === "resource-reappeared") f.put(path.join(f.root, "fixture.txt"), "file", "late");
      f.nodes.get(f.root).ctimeMs++;
    };
    assert.throws(f.check, /UNKNOWN_OR_MISSING_RECEIPT|ROOT_CHANGED_DURING_ADMISSION/);
    assert.equal(f.descriptors.size, 0);
  }
});

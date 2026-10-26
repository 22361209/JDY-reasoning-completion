import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { constants, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { types } from "node:util";
import { createContext, runInContext, SourceTextModule, SyntheticModule } from "node:vm";

// Read production source only. Every capability inode, FD and operation is in memory.
const source = readFileSync(new URL("../helpers/regression-execution-integrity.mjs", import.meta.url), "utf8");
const repo = "/memory/JDY 推理补完", filename = `${repo}/scripts/helpers/regression-execution-integrity.mjs`;
const runId = "01234567-89ab-4cde-8fab-0123456789ab", secretDir = `${repo}/verification/runs/A227-03/${runId}/private/suite.lock/private`;
const hash = value => createHash("sha256").update(value).digest("hex");
const copy = value => JSON.parse(JSON.stringify(value));
const failure = code => Object.assign(new Error(code), { code });
function baseline() {
  const entries = [{ path: "scripts/example.mjs", gitMode: "100644", gitObject: "1".repeat(40),
    device: "7", inode: "100", mode: 0o644, size: 3, sha256: hash("abc") }];
  const head = "2".repeat(40), rosterSha256 = "3".repeat(64);
  return { version: 1, head, strictClean: false, rosterSha256, totalBytes: 3, entries,
    rootDigest: hash(JSON.stringify({ head, rosterSha256, entries })) };
}
const owned = () => ({ runtimeRunId: runId, bindingSha256: "a".repeat(64) });
const envelope = (version = 2) => ({ version, rootDir: repo, baseline: baseline(), ...(version === 2 ? { owned: owned() } : {}) });

async function fixture() {
  const files = new Map(), fds = new Map(), calls = [];
  const control = { files, fds, calls, onRead: null, onStat: null };
  let nextFd = 8, nextInode = 100;
  function node(bytes, patch = {}) {
    return { bytes: Buffer.from(bytes), kind: "file", dev: 7, ino: nextInode++, uid: 501,
      mode: 0o100600, nlink: 0, mtimeMs: 1, ctimeMs: 1, ...patch };
  }
  class Stats {
    constructor(value) { Object.assign(this, value, { size: value.sizeOverride ?? value.bytes.length }); }
    isFile() { return this.kind === "file"; }
    isDirectory() { return this.kind === "directory"; }
    isSymbolicLink() { return this.kind === "symlink"; }
  }
  files.set(filename, node(source, { nlink: 1, mode: 0o100644 }));
  const fdAt = fd => { const value = fds.get(fd); if (!value || value.closed) throw failure("EBADF"); return value; };
  const bytesFor = value => Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : JSON.stringify(value) + "\n");
  function install(value = envelope(), patch = {}) {
    const fd = nextFd++;
    fds.set(fd, { node: node(bytesFor(value), patch), offset: 0, closed: false }); return fd;
  }
  const fs = {
    constants,
    lstatSync(file) { const value = files.get(file); if (!value) throw failure("ENOENT"); return new Stats(value); },
    fstatSync(fd) { const value = fdAt(fd); control.onStat?.(value.node, fd); calls.push({ op: "stat", fd }); return new Stats(value.node); },
    readSync(fd, buffer, offset, length, position) {
      const value = fdAt(fd), start = position == null ? value.offset : position;
      const count = Math.min(length, Math.max(0, value.node.bytes.length - start));
      value.node.bytes.copy(buffer, offset, start, start + count);
      if (position == null) value.offset += count;
      calls.push({ op: "read", fd, position, length, count }); control.onRead?.(value.node, fd);
      return count;
    },
    readFileSync(file, encoding) {
      let bytes;
      if (typeof file === "number") {
        const value = fdAt(file); bytes = value.node.bytes.subarray(value.offset); value.offset = value.node.bytes.length;
        control.onRead?.(value.node, file);
      } else { if (!files.has(file)) throw failure("ENOENT"); bytes = files.get(file).bytes; }
      return encoding ? bytes.toString(typeof encoding === "string" ? encoding : encoding.encoding) : Buffer.from(bytes);
    },
    openSync(file, flags) {
      assert(flags & constants.O_NOFOLLOW, "capability open must refuse a symlink");
      const value = files.get(file); if (!value) throw failure("ENOENT");
      const fd = nextFd++; fds.set(fd, { node: value, offset: 0, closed: false }); calls.push({ op: "open", fd }); return fd;
    },
    writeFileSync(file, bytes, options) {
      assert.equal(options.flag, "wx"); assert.equal(options.mode, 0o600); assert(!files.has(file));
      files.set(file, node(bytes, { nlink: 1 })); calls.push({ op: "write", file });
    },
    unlinkSync(file) { const value = files.get(file); if (!value) throw failure("ENOENT"); value.nlink--; files.delete(file); calls.push({ op: "unlink", file }); },
    closeSync(fd) { fdAt(fd).closed = true; calls.push({ op: "close", fd }); },
    fsyncSync() {},
    renameSync() { throw failure("UNEXPECTED_RENAME"); },
    readdirSync() { throw failure("UNEXPECTED_ROSTER_READ"); },
  };
  const context = createContext({ Buffer, process: { pid: 401, getuid: () => 501 } });
  const inRealm = runInContext("JSON.parse", context);
  const synthetic = (name, values) => new SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context, identifier: name });
  const modules = new Map([
    ["node:fs", synthetic("fs", fs)], ["node:crypto", synthetic("crypto", { createHash, randomBytes })],
    ["node:path", synthetic("path", { default: path })], ["node:util", synthetic("util", { types })],
    ["node:child_process", synthetic("process", { execFileSync() { throw failure("UNEXPECTED_EXTERNAL_PROCESS"); } })],
  ]);
  const module = new SourceTextModule(source, { context, identifier: filename,
    initializeImportMeta(meta) { meta.filename = filename; meta.dirname = path.dirname(filename); meta.url = `file://${filename}`; } });
  await module.link(name => { assert(modules.has(name), `unexpected import ${name}`); return modules.get(name); });
  await module.evaluate();
  return { ...control, control, api: module.namespace, install, inRealm: value => inRealm(JSON.stringify(value)),
    evaluate: code => runInContext(code, context) };
}

test("legacy v1 production and consumption keep their format and ordinary FD offset behavior", async () => {
  const f = await fixture();
  const cap = f.api.createRegressionExecutionBaselineCapability(f.inRealm({ secretDir, rootDir: repo, baseline: baseline() }));
  const file = f.fds.get(cap.descriptor);
  assert.equal(JSON.parse(file.node.bytes).version, 1); assert.equal(file.node.nlink, 0);
  assert.equal(f.api.inspectRegressionOwnedExecutionCapabilitySync(cap.descriptor, repo), null);
  assert.equal(file.offset, 0); assert.equal(file.closed, false);
  assert.deepEqual(copy(f.api.consumeRegressionExecutionBaselineCapabilitySync(cap.descriptor, repo)), baseline());
  assert.equal(file.offset, file.node.bytes.length); assert.equal(file.closed, false);
});

test("v2 roundtrip carries only frozen data and neither consumer closes the descriptor", async () => {
  const f = await fixture();
  const cap = f.api.createRegressionOwnedExecutionBaselineCapability(f.inRealm({ secretDir, rootDir: repo, baseline: baseline(), owned: owned() }));
  const row = f.fds.get(cap.descriptor);
  assert.deepEqual(Object.keys(JSON.parse(row.node.bytes)).sort(), ["baseline", "owned", "rootDir", "version"]);
  assert.equal(row.node.nlink, 0); assert.equal(row.node.mode & 0o777, 0o600);
  const peek = f.api.inspectRegressionOwnedExecutionCapabilitySync(cap.descriptor, repo);
  assert.deepEqual(copy(peek), { version: 2 }); assert(Object.isFrozen(peek));
  const result = f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(cap.descriptor, repo);
  assert.deepEqual(copy(result), { baseline: baseline(), owned: owned() });
  for (const value of [result, result.owned, result.baseline, result.baseline.entries, result.baseline.entries[0]]) assert(Object.isFrozen(value));
  assert.equal(row.offset, 0); assert.equal(row.closed, false);
  assert.deepEqual(Object.keys(result).sort(), ["baseline", "owned"], "the frame exposes no authentication or executable authority");
  assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(cap.descriptor, repo), /ALREADY_CONSUMED/);
});

test("v1 and v2 consumers reject the opposite version without admitting a hybrid envelope", async () => {
  for (const version of [1, 2]) {
    const f = await fixture(), fd = f.install(envelope(version));
    const consume = version === 1 ? f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync : f.api.consumeRegressionExecutionBaselineCapabilitySync;
    assert.throws(() => consume(fd, repo));
  }
  for (const patch of [{ version: "2" }, { version: 3 }, { extra: "PRIVATE_SENTINEL" }, { rootDir: "/foreign" }, { owned: null }]) {
    const f = await fixture(), fd = f.install({ ...envelope(), ...patch });
    assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(fd, repo), error => !String(error).includes("PRIVATE_SENTINEL"));
  }
});

test("v2 requires an owned 0600 regular unlinked bounded inode", async () => {
  for (const patch of [{ kind: "directory" }, { kind: "symlink" }, { mode: 0o100644 }, { mode: 0o100400 },
    { uid: 502 }, { nlink: 1 }, { nlink: 2 }, { sizeOverride: 0 }, { sizeOverride: 8 * 1024 * 1024 + 1 }]) {
    const f = await fixture(), fd = f.install(envelope(), patch);
    assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(fd, repo));
    if (!Object.hasOwn(patch, "uid") && patch.mode !== 0o100400) {
      assert.equal(f.calls.filter(call => call.op === "read").length, 0);
    }
  }
});

test("position-only identification leaves a legacy FD offset and ownership untouched", async () => {
  for (const patch of [{}, { uid: 502, mode: 0o100400 }, { uid: 502, mode: 0o100700 }]) {
    const f = await fixture(), fd = f.install(envelope(1), patch);
    f.fds.get(fd).offset = 11;
    assert.equal(f.api.inspectRegressionOwnedExecutionCapabilitySync(fd, repo), null);
    assert.equal(f.fds.get(fd).offset, 11); assert.equal(f.fds.get(fd).closed, false);
    assert(f.calls.filter(call => call.op === "read").every(call => Number.isInteger(call.position)));
    // These metadata values were accepted by v1; new v2 ownership rules must
    // not silently become the legacy consumer's rules.
    f.fds.get(fd).offset = 0;
    assert.deepEqual(copy(f.api.consumeRegressionExecutionBaselineCapabilitySync(fd, repo)), baseline());
  }
});

test("v2 inode metadata changes during a read and truncated payloads are refused", async () => {
  for (const field of ["dev", "ino", "uid", "mode", "nlink", "mtimeMs", "ctimeMs"]) {
    const f = await fixture(), fd = f.install(); let changed = false;
    f.control.onRead = value => { if (!changed) { changed = true; value[field]++; } };
    assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(fd, repo), field);
  }
  const grown = await fixture(), fd = grown.install();
  grown.control.onRead = value => { value.bytes = Buffer.concat([value.bytes, Buffer.from(" ")]); };
  assert.throws(() => grown.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(fd, repo));
  for (const raw of ["", "{", JSON.stringify(envelope()).slice(0, -1), JSON.stringify(envelope()) + " false"]) {
    const f = await fixture(), fd = f.install(raw);
    assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(fd, repo));
  }
});

test("v2 UUID digest and full baseline shape remain exact", async () => {
  const mutations = [
    value => { value.owned.runtimeRunId = runId.replaceAll("-", ""); },
    value => { value.owned.runtimeRunId = runId.toUpperCase(); },
    value => { value.owned.bindingSha256 = "a".repeat(63); },
    value => { value.owned.extra = "PRIVATE_SENTINEL"; },
    value => { value.baseline.totalBytes++; },
    value => { value.baseline.rootDigest = "0".repeat(64); },
    value => { value.baseline.entries[0].path = "../foreign"; },
    value => { value.baseline.entries[0].device = 7;
      value.baseline.rootDigest = hash(JSON.stringify({ head: value.baseline.head, rosterSha256: value.baseline.rosterSha256, entries: value.baseline.entries })); },
    value => { value.baseline.entries[0].inode = 100;
      value.baseline.rootDigest = hash(JSON.stringify({ head: value.baseline.head, rosterSha256: value.baseline.rosterSha256, entries: value.baseline.entries })); },
    value => { value.baseline.entries.push(copy(value.baseline.entries[0])); },
    value => { value.baseline.strictClean = "false"; },
    value => { value.baseline.extra = true; },
  ];
  for (const mutate of mutations) {
    const f = await fixture(), value = envelope(); mutate(value);
    assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(f.install(value), repo), error => !String(error).includes("PRIVATE_SENTINEL"));
  }
});

test("producer rejects proxies accessors symbols non-enumerable or extra keys before any file write", async () => {
  for (const make of [
    "value.extra = 'PRIVATE_SENTINEL'; return value;",
    "Object.defineProperty(value.owned, 'hidden', {value: true}); return value;",
    "value.owned[Symbol('secret')] = true; return value;",
    "Object.defineProperty(value.owned, 'runtimeRunId', {enumerable:true, get(){globalThis.trapCalls++; throw new Error('GETTER_EXECUTED')}}); return value;",
    "return new Proxy(value, {ownKeys(){globalThis.trapCalls++; throw new Error('PROXY_EXECUTED')}});",
  ]) {
    const f = await fixture();
    f.evaluate("globalThis.trapCalls = 0");
    const input = f.evaluate(`(() => { const value = ${JSON.stringify({ secretDir, rootDir: repo, baseline: baseline(), owned: owned() })}; ${make} })()`);
    assert.throws(() => f.api.createRegressionOwnedExecutionBaselineCapability(input), error => !/PRIVATE_SENTINEL|GETTER_EXECUTED|PROXY_EXECUTED/.test(String(error)));
    assert.equal(f.calls.filter(call => call.op === "write").length, 0);
    assert.equal(f.evaluate("globalThis.trapCalls"), 0);
  }
});

test("duplicate FDs for one inode cannot consume v2 twice", async () => {
  const f = await fixture(), first = f.install(), second = first + 1;
  f.fds.set(second, { node: f.fds.get(first).node, offset: 0, closed: false });
  f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(first, repo);
  assert.throws(() => f.api.consumeRegressionOwnedExecutionBaselineCapabilitySync(second, repo), /ALREADY_CONSUMED/);
});

test("v2 rejects duplicate keys invalid bytes and noncanonical framing while legacy formatting remains readable", async () => {
  const canonical = JSON.stringify(envelope()) + "\n";
  const replacement = envelope(); replacement.baseline.entries[0].path = "scripts/exam\ufffdple.mjs";
  replacement.baseline.rootDigest = hash(JSON.stringify({ head: replacement.baseline.head,
    rosterSha256: replacement.baseline.rosterSha256, entries: replacement.baseline.entries }));
  const replacementBytes = Buffer.from(JSON.stringify(replacement) + "\n");
  const invalidAt = replacementBytes.indexOf(Buffer.from("\ufffd"));
  const invalidUtf8 = Buffer.concat([replacementBytes.subarray(0, invalidAt), Buffer.from([0xff]), replacementBytes.subarray(invalidAt + 3)]);
  for (const raw of [canonical.replace('{"version":2,', '{"version":2,"version":2,'),
    ` ${canonical}`, `${canonical}\n`, canonical.slice(0, -1), invalidUtf8,
    Buffer.concat([Buffer.from(canonical.slice(0, -1)), Buffer.from([0xff]), Buffer.from("\n")])]) {
    for (const method of ["inspectRegressionOwnedExecutionCapabilitySync", "consumeRegressionOwnedExecutionBaselineCapabilitySync"]) {
      const f = await fixture(); assert.throws(() => f.api[method](f.install(raw), repo));
    }
  }
  const f = await fixture(), fd = f.install(JSON.stringify(envelope(1), null, 2) + "\n\n");
  assert.equal(f.api.inspectRegressionOwnedExecutionCapabilitySync(fd, repo), null);
  assert.deepEqual(copy(f.api.consumeRegressionExecutionBaselineCapabilitySync(fd, repo)), baseline());
});

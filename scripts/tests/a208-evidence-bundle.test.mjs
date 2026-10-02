import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { publishEvidenceBundle, verifyEvidenceBundle, A208_BUNDLE_PROTOCOL } from "../helpers/a208-evidence-bundle.mjs";

const identity = { gitHead: "a".repeat(40), sourceSha256: "b".repeat(64), sourceFileCount: 7,
  backendFingerprint: "c".repeat(64), runnerSha256: "d".repeat(64) };

function crc(bytes) {
  let result = 0xffffffff;
  for (const byte of bytes) {
    result ^= byte;
    for (let bit = 0; bit < 8; bit++) result = result & 1 ? (result >>> 1) ^ 0xedb88320 : result >>> 1;
  }
  return (result ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(type, 4, "ascii");
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc(bytes.subarray(4, bytes.length - 4)), bytes.length - 4);
  return bytes;
}

function png({ width = 2, height = 1, pixel = 17, filter = 0, compressedTail = Buffer.alloc(0) } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const pixels = Buffer.alloc((width * 4 + 1) * height, pixel);
  for (let i = 0; i < height; i++) pixels[i * (width * 4 + 1)] = filter;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", Buffer.concat([deflateSync(pixels), compressedTail])), chunk("IEND", Buffer.alloc(0))]);
}

function canonical(value) {
  const sorted = (item) => Array.isArray(item) ? item.map(sorted) : item && typeof item === "object"
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, sorted(item[key])])) : item;
  return `${JSON.stringify(sorted(value), null, 2)}\n`;
}

function fixture(t) {
  const rootDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a208-bundle-test-")));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const runId = "1".repeat(32);
  const screenshots = [{ name: "sales-detail-2x1.png", width: 2, height: 1, bytes: png() },
    { name: "numbering-rule-settings-1x2.png", width: 1, height: 2, bytes: png({ width: 1, height: 2 }) }];
  const expectedScreenshots = screenshots.map(({ name, width, height }) => ({ name, width, height }));
  const input = { rootDir, runId, identity, formal: { status: "PASS", rows: [2, 3], cleanup: { remaining: 0 } },
    fault: { status: "EXPECTED_FAILURE", point: "after-fixture", cleanup: { remaining: 0 } }, screenshots };
  const verify = () => verifyEvidenceBundle({ rootDir, runId, expectedIdentity: identity, expectedScreenshots });
  const directory = path.join(rootDir, "verification/a208", runId);
  return { input, verify, rootDir, runId, directory, expectedScreenshots,
    publish: () => publishEvidenceBundle(input), shot: () => path.join(directory, "screenshots", screenshots[0].name) };
}

test("publishes exact current envelopes and consumes every file twice after lock release", (t) => {
  const f = fixture(t);
  const output = f.publish();
  assert.equal(output.mode, "STRICT_CURRENT_BUNDLE");
  assert.equal(output.strict, true);
  assert.deepEqual(output.identity, identity);
  assert.deepEqual(output.formal, f.input.formal);
  assert.deepEqual(output.fault, f.input.fault);
  assert.deepEqual(fs.readdirSync(f.directory).sort(), ["commit.json", "fault.json", "formal.json", "screenshots"]);
  assert.equal(output.screenshots.length, 2);
  assert.match(output.bundleSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(f.verify(), output);
  const envelope = JSON.parse(fs.readFileSync(path.join(f.directory, "formal.json")));
  assert.equal(envelope.publication.protocol, A208_BUNDLE_PROTOCOL);
  assert.equal(envelope.publication.formalJsonAloneConsumable, false);
  assert.equal(fs.statSync(f.shot()).mode & 0o777, 0o600);
});

test("publishes and consumes when the path write guard rejects numeric writeFileSync descriptors", (t) => {
  const f = fixture(t);
  const writeFile = fs.writeFileSync, open = fs.openSync;
  const created = new Set();
  const pathGuard = t.mock.method(fs, "writeFileSync", (file, ...args) => {
    if (typeof file !== "string") throw new Error("filesystem writeFileSync path must be an immutable string");
    return writeFile(file, ...args);
  });
  const openMock = t.mock.method(fs, "openSync", (file, flags, mode) => {
    if (flags & fs.constants.O_WRONLY) {
      assert.equal(flags, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW);
      assert.equal(mode, 0o600);
      assert.equal(created.has(file), false, "each evidence file is opened for writing only once");
      created.add(file);
    }
    return open(file, flags, mode);
  });
  try {
    assert.throws(() => fs.writeFileSync(0, Buffer.from("rejected")), /immutable string/);
    const output = f.publish();
    assert.deepEqual(f.verify(), output);
    assert.deepEqual(output.formal, f.input.formal);
    assert.deepEqual(output.fault, f.input.fault);
    assert.equal(created.size, 6, "lock, two screenshots, two envelopes and marker use exclusive creation");
    assert.equal(pathGuard.mock.callCount(), 1, "publication does not fall back to path-based writing");
  } finally { openMock.mock.restore(); pathGuard.mock.restore(); }
});

test("partial descriptor writes preserve all JSON UTF-8 and PNG bytes through publication", (t) => {
  const f = fixture(t);
  f.input.formal.description = "含税金额：￥123.45；完整证据 🧾";
  const write = fs.writeSync;
  const progress = new Map();
  const mocked = t.mock.method(fs, "writeSync", (descriptor, bytes, offset, length, position) => {
    const previous = progress.get(bytes) ?? { written: 0, calls: 0 };
    assert.equal(typeof descriptor, "number");
    assert.equal(Buffer.isBuffer(bytes), true);
    assert.equal(offset, previous.written);
    assert.equal(position, offset);
    assert.equal(length, bytes.length - offset);
    const written = write(descriptor, bytes, offset, Math.min(length, 7), position);
    progress.set(bytes, { written: previous.written + written, calls: previous.calls + 1 });
    return written;
  });
  try {
    const output = f.publish();
    assert.deepEqual(f.verify(), output);
    assert.deepEqual(output.formal, f.input.formal);
    assert.deepEqual(output.fault, f.input.fault);
    for (const item of f.input.screenshots) {
      assert.deepEqual(fs.readFileSync(path.join(f.directory, "screenshots", item.name)), item.bytes);
    }
    assert.equal(progress.size, 6);
    for (const [bytes, result] of progress) {
      assert.equal(result.written, bytes.length);
      assert.ok(result.calls > 1, "every published file exercised partial writes");
    }
  } finally { mocked.mock.restore(); }
});

for (const target of [".lock", ".stage/commit.json"]) {
  test(`zero-progress descriptor writing at ${target} closes the descriptor and prevents consumption`, (t) => {
    const f = fixture(t);
    const open = fs.openSync, write = fs.writeSync, close = fs.closeSync;
    let targetDescriptor, targetCalls = 0, targetClosed = false;
    const openMock = t.mock.method(fs, "openSync", (file, ...args) => {
      const descriptor = open(file, ...args);
      if (file === path.join(f.directory, target)) targetDescriptor = descriptor;
      return descriptor;
    });
    const writeMock = t.mock.method(fs, "writeSync", (descriptor, bytes, offset, length, position) => {
      if (descriptor === targetDescriptor) {
        targetCalls++;
        if (target === ".lock" || targetCalls > 1) return 0;
        return write(descriptor, bytes, offset, Math.min(length, 5), position);
      }
      return write(descriptor, bytes, offset, length, position);
    });
    const closeMock = t.mock.method(fs, "closeSync", (descriptor) => {
      if (descriptor === targetDescriptor) targetClosed = true;
      return close(descriptor);
    });
    try { assert.throws(f.publish, /no valid forward progress/); }
    finally { closeMock.mock.restore(); writeMock.mock.restore(); openMock.mock.restore(); }
    assert.equal(targetClosed, true);
    assert.equal(targetCalls, target === ".lock" ? 1 : 2, "zero progress fails immediately");
    assert.equal(fs.statSync(path.join(f.directory, target)).size, target === ".lock" ? 0 : 5);
    assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
    assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), false);
    assert.throws(f.verify);
    assert.throws(f.publish, /EEXIST/);
  });
}

test("never reuses existing run directories or touches previous evidence", (t) => {
  const f = fixture(t);
  const output = f.publish();
  const old = fs.readFileSync(path.join(f.directory, "commit.json"));
  assert.throws(f.publish, /EEXIST/);
  assert.deepEqual(fs.readFileSync(path.join(f.directory, "commit.json")), old);
  assert.equal(f.verify().bundleSha256, output.bundleSha256);
});

test("rejects identity drift and unexpected identity fields", (t) => {
  const f = fixture(t);
  f.publish();
  assert.throws(() => verifyEvidenceBundle({ rootDir: f.rootDir, runId: f.runId,
    expectedIdentity: { ...identity, backendFingerprint: "e".repeat(64) }, expectedScreenshots: f.expectedScreenshots }), /identity/i);
  assert.throws(() => publishEvidenceBundle({ ...f.input, identity: { ...identity, extra: true } }), /structure/);
  assert.throws(() => publishEvidenceBundle({ ...f.input, identity: { ...identity, sourceFileCount: 0 } }), /positive/);
});

test("rejects missing extra duplicate and wrong-size screenshot expectations", (t) => {
  const f = fixture(t);
  f.publish();
  for (const expectedScreenshots of [f.expectedScreenshots.slice(1), [...f.expectedScreenshots, f.expectedScreenshots[0]],
    f.expectedScreenshots.map((item) => ({ ...item, height: item.height + 1 }))]) {
    assert.throws(() => verifyEvidenceBundle({ rootDir: f.rootDir, runId: f.runId, expectedIdentity: identity, expectedScreenshots }));
  }
});

test("rejects traversal and non-JSON payloads before creating run directories", (t) => {
  const f = fixture(t);
  const variants = [
    { runId: "../escape" },
    { screenshots: [{ ...f.input.screenshots[0], name: "../outside.png" }] },
    { screenshots: [{ ...f.input.screenshots[0], name: "UPPER.png" }] },
    { screenshots: [{ ...f.input.screenshots[0], bytes: "data:image/png;base64,..." }] },
    { formal: { value: Infinity } }, { formal: { value: undefined } }, { formal: { value: new Date() } },
  ];
  for (const change of variants) assert.throws(() => publishEvidenceBundle({ ...f.input, ...change }));
  assert.equal(fs.existsSync(f.directory), false);
});

test("rejects invalid PNG signature truncation CRC dimensions and scanline data", (t) => {
  const f = fixture(t);
  const badCrc = Buffer.from(png());
  badCrc[badCrc.length - 1] ^= 1;
  const images = [Buffer.from("not a PNG"), png().subarray(0, 40), badCrc, png({ width: 3 }),
    png({ filter: 5 }), png({ compressedTail: Buffer.from([0, 1, 2]) }), Buffer.concat([png(), Buffer.from("tail")])];
  for (const bytes of images) {
    assert.throws(() => publishEvidenceBundle({ ...f.input, screenshots: [{ ...f.input.screenshots[0], bytes }] }), /PNG/);
  }
  assert.equal(fs.existsSync(f.directory), false);
});

test("rejects malformed IDAT even with valid chunk CRC", (t) => {
  const f = fixture(t);
  const bytes = png();
  const invalid = Buffer.concat([bytes.subarray(0, 33), chunk("IDAT", Buffer.from("not zlib")), chunk("IEND", Buffer.alloc(0))]);
  assert.throws(() => publishEvidenceBundle({ ...f.input, screenshots: [{ ...f.input.screenshots[0], bytes: invalid }] }), /decoded/);
});

test("rejects screenshot byte replacement even when the new PNG is valid", (t) => {
  const f = fixture(t);
  f.publish();
  fs.writeFileSync(f.shot(), png({ pixel: 99 }));
  assert.throws(f.verify, /hash mismatch/);
});

test("rejects deleted screenshot and extra nested screenshot files", (t) => {
  const f = fixture(t);
  f.publish();
  const extra = path.join(f.directory, "screenshots/extra.png");
  fs.writeFileSync(extra, png());
  assert.throws(f.verify, /extra screenshot/);
  fs.unlinkSync(extra);
  fs.unlinkSync(f.shot());
  assert.throws(f.verify, /Missing or extra screenshot/);
});

test("rejects malformed noncanonical duplicate-key and extra-envelope JSON", (t) => {
  const f = fixture(t);
  f.publish();
  const file = path.join(f.directory, "formal.json");
  const original = fs.readFileSync(file, "utf8");
  const value = JSON.parse(original);
  for (const replacement of ["{", JSON.stringify(value), `${original}\n`,
    original.replace('"kind": "formal"', '"kind": "formal", "kind": "formal"'), canonical({ ...value, surprise: true })]) {
    fs.writeFileSync(file, replacement);
    assert.throws(f.verify, /JSON|structure/);
  }
});

test("rejects formal or fault payload tampering without matching marker hashes", (t) => {
  const f = fixture(t);
  f.publish();
  for (const name of ["formal.json", "fault.json"]) {
    const file = path.join(f.directory, name);
    const original = fs.readFileSync(file);
    const value = JSON.parse(original);
    value.evidence.added = true;
    fs.writeFileSync(file, canonical(value));
    assert.throws(f.verify, /formal\/fault hash mismatch/);
    fs.writeFileSync(file, original);
  }
});

test("rejects marker hash status closure and screenshot descriptor tampering", (t) => {
  const f = fixture(t);
  f.publish();
  const file = path.join(f.directory, "commit.json");
  const original = JSON.parse(fs.readFileSync(file));
  const changes = [value => { value.bundleSha256 = "e".repeat(64); }, value => { value.state = "PENDING"; },
    value => { value.closure.completeSecondReadRequired = false; }, value => { value.screenshots[0].path = "../elsewhere.png"; },
    value => { value.extra = true; }];
  for (const change of changes) {
    const value = structuredClone(original);
    change(value);
    fs.writeFileSync(file, canonical(value));
    assert.throws(f.verify, /bundle|Marker|marker|descriptor|structure/);
  }
});

test("any lock transaction backup quarantine or unrelated residue rejects consumption", (t) => {
  const f = fixture(t);
  f.publish();
  for (const name of [".lock", ".stage", ".backup", "quarantine.json", "failure.json", "notes.txt"]) {
    const file = path.join(f.directory, name);
    fs.writeFileSync(file, "residue");
    assert.throws(f.verify, /residue/);
    fs.unlinkSync(file);
  }
  fs.unlinkSync(path.join(f.directory, "commit.json"));
  assert.throws(f.verify, /Missing evidence/);
});

test("rejects symlink files and multi-link files for every evidence type", (t) => {
  const f = fixture(t);
  f.publish();
  for (const file of [f.shot(), ...["formal.json", "fault.json", "commit.json"].map(name => path.join(f.directory, name))]) {
    const bytes = fs.readFileSync(file);
    const outside = path.join(f.rootDir, "outside");
    fs.writeFileSync(outside, bytes);
    fs.unlinkSync(file);
    fs.symlinkSync(outside, file);
    assert.throws(f.verify, /non-symlink/);
    fs.unlinkSync(file);
    fs.copyFileSync(outside, file);
    fs.unlinkSync(outside);
    fs.linkSync(file, outside);
    assert.throws(f.verify, /single-link/);
    fs.unlinkSync(outside);
  }
});

test("rejects symlink screenshot directory and symlink verification ancestor", (t) => {
  const f = fixture(t);
  f.publish();
  const images = path.join(f.directory, "screenshots"), outside = path.join(f.rootDir, "images");
  fs.renameSync(images, outside);
  fs.symlinkSync(outside, images);
  assert.throws(f.verify, /symlink/);
  fs.unlinkSync(images);
  fs.renameSync(outside, images);
  const verification = path.join(f.rootDir, "verification"), renamed = path.join(f.rootDir, "original-verification");
  fs.renameSync(verification, renamed);
  fs.symlinkSync(renamed, verification);
  assert.throws(f.verify, /symlink/);
});

test("marker rename occurs under lock and the lock is held until empty stage removal", (t) => {
  const f = fixture(t);
  const rename = fs.renameSync, unlink = fs.unlinkSync, rmdir = fs.rmdirSync;
  const events = [];
  const a = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === path.join(f.directory, "commit.json")) {
      assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
      events.push("marker");
    }
    return rename(from, to);
  });
  const b = t.mock.method(fs, "rmdirSync", (directory) => {
    if (directory === path.join(f.directory, ".stage")) {
      assert.deepEqual(fs.readdirSync(directory), []);
      assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
      assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), true);
      events.push("stage-clean");
    }
    return rmdir(directory);
  });
  const c = t.mock.method(fs, "unlinkSync", (file) => {
    if (file === path.join(f.directory, ".lock")) {
      assert.equal(fs.existsSync(path.join(f.directory, ".stage")), false);
      events.push("release");
    }
    return unlink(file);
  });
  try { f.publish(); } finally { a.mock.restore(); b.mock.restore(); c.mock.restore(); }
  assert.deepEqual(events, ["marker", "stage-clean", "release"]);
});

test("failed promotion invalidates consumption and a failed run is never reused", (t) => {
  const f = fixture(t);
  const rename = fs.renameSync;
  const mocked = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === path.join(f.directory, "formal.json")) throw new Error("injected promotion failure");
    return rename(from, to);
  });
  try { assert.throws(f.publish, /injected promotion/); } finally { mocked.mock.restore(); }
  assert.throws(f.verify);
  assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), false);
  assert.throws(f.publish, /EEXIST/);
});

test("failed transaction cleanup removes the owned commit marker and retains the lock", (t) => {
  const f = fixture(t);
  const rmdir = fs.rmdirSync;
  const mocked = t.mock.method(fs, "rmdirSync", (directory) => {
    if (directory === path.join(f.directory, ".stage")) throw new Error("injected cleanup failure");
    return rmdir(directory);
  });
  try { assert.throws(f.publish, /injected cleanup/); } finally { mocked.mock.restore(); }
  assert.throws(f.verify);
  assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), false);
});

test("failed lock release never leaves a consumable commit marker", (t) => {
  const f = fixture(t);
  const unlink = fs.unlinkSync;
  const mocked = t.mock.method(fs, "unlinkSync", (file) => {
    if (file === path.join(f.directory, ".lock")) throw new Error("injected lock release failure");
    return unlink(file);
  });
  try { assert.throws(f.publish, /injected lock release/); } finally { mocked.mock.restore(); }
  assert.throws(f.verify);
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), false);
});

test("post-release verification detects injected residue and invalidates the marker", (t) => {
  const f = fixture(t);
  const unlink = fs.unlinkSync;
  const mocked = t.mock.method(fs, "unlinkSync", (file) => {
    const result = unlink(file);
    if (file === path.join(f.directory, ".lock")) fs.writeFileSync(path.join(f.directory, "unexpected.tmp"), "injected");
    return result;
  });
  try { assert.throws(f.publish, /residue/); } finally { mocked.mock.restore(); }
  assert.throws(f.verify);
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), false);
});

test("complete second read detects byte and inode changes between passes", (t) => {
  const f = fixture(t);
  f.publish();
  const open = fs.openSync;
  let opens = 0;
  const mocked = t.mock.method(fs, "openSync", (file, ...args) => {
    if (file === path.join(f.directory, "formal.json") && ++opens === 2) {
      const image = f.shot();
      const bytes = fs.readFileSync(image);
      fs.unlinkSync(image);
      fs.writeFileSync(image, bytes);
    }
    return open(file, ...args);
  });
  try { assert.throws(f.verify, /second read differs/); } finally { mocked.mock.restore(); }
  assert.equal(opens, 2);
});

test("failed publication stays non-consumable after same-byte marker replacement following lock release", (t) => {
  const f = fixture(t);
  const unlink = fs.unlinkSync;
  const open = fs.openSync;
  let released = false, markerReads = 0;
  const unlinkMock = t.mock.method(fs, "unlinkSync", (file) => {
    const result = unlink(file);
    if (file === path.join(f.directory, ".lock")) released = true;
    return result;
  });
  const openMock = t.mock.method(fs, "openSync", (file, ...args) => {
    if (released && file === path.join(f.directory, "formal.json") && ++markerReads === 2) {
      const marker = path.join(f.directory, "commit.json");
      const contents = fs.readFileSync(marker);
      fs.renameSync(marker, path.join(f.rootDir, "original-commit.json"));
      fs.writeFileSync(marker, contents, { mode: 0o600 });
    }
    return open(file, ...args);
  });
  try { assert.throws(f.publish, /second read differs/); }
  finally { openMock.mock.restore(); unlinkMock.mock.restore(); }
  assert.equal(markerReads, 2);
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), true, "foreign marker is preserved");
  assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true, "failed publication is locked");
  assert.throws(f.verify, /lock|residue/);
});

test("publication rejects same-byte marker replacement immediately as the lock is released", (t) => {
  const f = fixture(t);
  const unlink = fs.unlinkSync;
  const mocked = t.mock.method(fs, "unlinkSync", (file) => {
    const value = unlink(file);
    if (file === path.join(f.directory, ".lock")) {
      const marker = path.join(f.directory, "commit.json");
      const bytes = fs.readFileSync(marker);
      fs.renameSync(marker, path.join(f.rootDir, "original-marker.json"));
      fs.writeFileSync(marker, bytes, { mode: 0o600 });
    }
    return value;
  });
  try { assert.throws(f.publish, /second read differs/); }
  finally { mocked.mock.restore(); }
  assert.equal(fs.existsSync(path.join(f.directory, "commit.json")), true);
  assert.equal(fs.existsSync(path.join(f.directory, ".lock")), true);
  assert.throws(f.verify, /lock|residue/);
});

test("single-file open rejects a replacement between lstat and open", (t) => {
  const f = fixture(t);
  f.publish();
  const open = fs.openSync;
  let replaced = false;
  const mocked = t.mock.method(fs, "openSync", (file, ...args) => {
    if (file === f.shot() && !replaced) {
      replaced = true;
      const bytes = fs.readFileSync(file);
      fs.renameSync(file, path.join(f.rootDir, "old-image"));
      fs.writeFileSync(file, bytes);
    }
    return open(file, ...args);
  });
  try { assert.throws(f.verify, /changed while opening/); } finally { mocked.mock.restore(); }
});

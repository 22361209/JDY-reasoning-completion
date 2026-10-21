import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

// This module attests to bundle integrity. The caller must separately validate
// the business meaning and real execution provenance of formal/fault evidence.
export const A208_BUNDLE_PROTOCOL = "A208_STAGE_LOCK_MARKER_READBACK_CLEAN_RELEASE_DOUBLE_READ_V1";
const IDENTITY_KEYS = ["gitHead", "sourceSha256", "sourceFileCount", "backendFingerprint", "runnerSha256"];
const ENVELOPE_KEYS = ["version", "taskId", "runId", "kind", "identity", "evidence", "screenshots", "publication"];
const MARKER_KEYS = ["version", "taskId", "runId", "state", "consumable", "identitySha256", "formal", "fault",
  "screenshots", "bundleSha256", "committedAt", "closure"];
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_PNG_BYTES = 32 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const HASH = /^[0-9a-f]{64}$/;
const RUN = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const PNG_NAME = /^[a-z0-9][a-z0-9_-]*\.png$/;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function assert(condition, message) {
  if (!condition) throw new Error(`A208 bundle: ${message}`);
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function exactKeys(value, expected, label) {
  assert(plainObject(value), `${label} must be an object`);
  assert(JSON.stringify(Object.keys(value).sort(compare)) === JSON.stringify([...expected].sort(compare)),
    `${label} has an unexpected structure`);
}

function canonicalBytes(value) {
  const active = new Set();
  let nodes = 0;
  function normalize(item, depth = 0) {
    assert(++nodes <= 300000 && depth <= 100, "JSON complexity exceeds the evidence limit");
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number") {
      assert(Number.isFinite(item) && !Object.is(item, -0), "JSON numbers must be finite and canonical");
      return item;
    }
    assert(Array.isArray(item) || plainObject(item), "Evidence must contain only JSON values");
    assert(!active.has(item), "Evidence must not contain cycles");
    active.add(item);
    let result;
    if (Array.isArray(item)) {
      assert(Object.keys(item).length === item.length && Reflect.ownKeys(item).length === item.length + 1,
        "Sparse or extended arrays are not evidence JSON");
      result = Array.from({ length: item.length }, (_, index) => {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(index));
        assert(descriptor && "value" in descriptor, "Evidence array getters are forbidden");
        return normalize(descriptor.value, depth + 1);
      });
    } else {
      assert(Reflect.ownKeys(item).length === Object.keys(item).length, "Hidden/symbol evidence keys are forbidden");
      result = Object.create(null);
      for (const key of Object.keys(item).sort(compare)) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        assert(descriptor && "value" in descriptor, "Evidence getters are forbidden");
        result[key] = normalize(descriptor.value, depth + 1);
      }
    }
    active.delete(item);
    return result;
  }
  const bytes = Buffer.from(`${JSON.stringify(normalize(value), null, 2)}\n`);
  assert(bytes.length <= MAX_JSON_BYTES, "Evidence JSON exceeds the byte limit");
  return bytes;
}

function cloneJson(value) {
  return JSON.parse(canonicalBytes(value).toString("utf8"));
}

function equalJson(left, right) {
  return canonicalBytes(left).equals(canonicalBytes(right));
}

function identityContract(value) {
  exactKeys(value, IDENTITY_KEYS, "identity");
  assert(/^[0-9a-f]{40}$/.test(value.gitHead), "identity.gitHead must be the complete Git commit");
  for (const key of ["sourceSha256", "backendFingerprint", "runnerSha256"]) {
    assert(HASH.test(value[key]), `identity.${key} must be SHA-256`);
  }
  assert(Number.isSafeInteger(value.sourceFileCount) && value.sourceFileCount > 0, "identity.sourceFileCount must be positive");
  return cloneJson(value);
}

function screenshotContract(items, withBytes = false) {
  assert(Array.isArray(items) && items.length > 0 && items.length <= 200, "An explicit nonempty screenshot set is required");
  const names = new Set();
  const result = items.map((item) => {
    exactKeys(item, withBytes ? ["name", "width", "height", "bytes"] : ["name", "width", "height"], "screenshot input");
    assert(typeof item.name === "string" && PNG_NAME.test(item.name) && item.name.length <= 160,
      "Screenshot name must be a safe lowercase PNG basename");
    assert(!names.has(item.name), "Screenshot names must be unique");
    names.add(item.name);
    assert(Number.isSafeInteger(item.width) && Number.isSafeInteger(item.height)
      && item.width > 0 && item.height > 0 && item.width <= 8192 && item.height <= 8192
      && item.width * item.height <= 25000000, "Screenshot dimensions are invalid");
    if (withBytes) assert(Buffer.isBuffer(item.bytes), "Screenshot input must be actual PNG bytes");
    return { name: item.name, width: item.width, height: item.height, ...(withBytes ? { bytes: Buffer.from(item.bytes) } : {}) };
  });
  return result.sort((a, b) => compare(a.name, b.name));
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function verifyPng(bytes, width, height, label) {
  assert(Buffer.isBuffer(bytes) && bytes.length >= 57 && bytes.length <= MAX_PNG_BYTES, `${label}: invalid PNG byte length`);
  assert(bytes.subarray(0, 8).equals(PNG_SIGNATURE), `${label}: PNG signature mismatch`);
  let offset = 8, chunks = 0, channels = 0, idatEnded = false, sawIdat = false, sawEnd = false, sawPalette = false;
  const imageData = [];
  while (offset < bytes.length) {
    assert(++chunks <= 10000 && offset + 12 <= bytes.length, `${label}: truncated PNG chunk`);
    const size = bytes.readUInt32BE(offset);
    const end = offset + size + 12;
    assert(end <= bytes.length, `${label}: PNG chunk exceeds file bounds`);
    const type = bytes.subarray(offset + 4, offset + 8).toString("latin1");
    assert(/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type), `${label}: invalid PNG chunk type`);
    assert(crc32(bytes.subarray(offset + 4, end - 4)) === bytes.readUInt32BE(end - 4), `${label}: PNG CRC mismatch`);
    const data = bytes.subarray(offset + 8, end - 4);
    if (chunks === 1) {
      assert(type === "IHDR" && size === 13, `${label}: PNG must begin with its unique IHDR`);
      assert(data.readUInt32BE(0) === width && data.readUInt32BE(4) === height, `${label}: PNG dimensions mismatch`);
      // Chromium screenshots use non-interlaced 8-bit RGB/RGBA. Rejecting other
      // encodings makes decompressed byte/filter validation deterministic.
      assert(data[8] === 8 && [2, 6].includes(data[9]) && data[10] === 0 && data[11] === 0 && data[12] === 0,
        `${label}: PNG must use Chromium RGB/RGBA encoding`);
      channels = data[9] === 2 ? 3 : 4;
    } else {
      assert(type !== "IHDR", `${label}: duplicate PNG IHDR`);
      if (type === "IDAT") {
        assert(!idatEnded, `${label}: PNG IDAT chunks must be contiguous`);
        sawIdat = true;
        imageData.push(data);
      } else {
        if (sawIdat) idatEnded = true;
        if (type === "PLTE") {
          assert(!sawIdat && !sawPalette && size > 0 && size <= 768 && size % 3 === 0, `${label}: invalid PNG palette`);
          sawPalette = true;
        } else if (type === "IEND") {
          assert(size === 0 && sawIdat && end === bytes.length, `${label}: PNG must end exactly at IEND`);
          sawEnd = true;
        } else {
          assert(type[0] === type[0].toLowerCase(), `${label}: unrecognized critical PNG chunk`);
        }
      }
    }
    offset = end;
  }
  assert(sawEnd && imageData.some((data) => data.length > 0), `${label}: PNG image data is missing`);
  const rowBytes = width * channels + 1;
  const expectedBytes = rowBytes * height;
  let pixels;
  try {
    const compressed = Buffer.concat(imageData);
    const decoded = inflateSync(compressed, { maxOutputLength: expectedBytes + 1, info: true });
    assert(decoded.engine.bytesWritten === compressed.length, `${label}: trailing PNG compressed data`);
    pixels = decoded.buffer;
  } catch {
    throw new Error(`A208 bundle: ${label}: PNG image data cannot be decoded`);
  }
  assert(pixels.length === expectedBytes, `${label}: decompressed PNG byte count mismatch`);
  for (let row = 0; row < height; row++) assert(pixels[row * rowBytes] <= 4, `${label}: invalid PNG scanline filter`);
}

function metadata(info) {
  return { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs,
    nlink: info.nlink, mode: info.mode, uid: info.uid };
}

function directoryIdentity(directory) {
  const info = fs.lstatSync(directory);
  assert(info.isDirectory() && !info.isSymbolicLink(), "Evidence directory must not be a symlink");
  assert(typeof process.getuid !== "function" || info.uid === process.getuid(), "Evidence directory owner mismatch");
  return { dev: info.dev, ino: info.ino, uid: info.uid };
}

function context(rootDir, runId, createParents = false) {
  assert(typeof rootDir === "string" && path.isAbsolute(rootDir), "rootDir must be an absolute workspace path");
  assert(typeof runId === "string" && RUN.test(runId), "runId must be a complete lowercase run identity");
  const root = path.resolve(rootDir);
  directoryIdentity(root);
  assert(fs.realpathSync(root) === root, "Workspace path must be canonical and not contain symlinks");
  const parents = [root, path.join(root, "verification"), path.join(root, "verification/a208")];
  const identities = [];
  for (const parent of parents) {
    if (createParents && !fs.existsSync(parent)) fs.mkdirSync(parent, { mode: 0o700 });
    identities.push(directoryIdentity(parent));
  }
  return { root, runId, parents, identities, directory: path.join(parents[2], runId), relativeDirectory: `verification/a208/${runId}` };
}

function assertParents(ctx) {
  ctx.parents.forEach((parent, index) => assert(equalJson(directoryIdentity(parent), ctx.identities[index]), "Evidence ancestor identity changed"));
}

function readRegular(file, limit = MAX_JSON_BYTES) {
  const before = fs.lstatSync(file);
  assert(before.isFile() && !before.isSymbolicLink() && before.nlink === 1, "Evidence file must be regular, non-symlink, single-link");
  assert(before.size <= limit && (typeof process.getuid !== "function" || before.uid === process.getuid()), "Evidence file size/owner mismatch");
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    assert(equalJson(metadata(fs.fstatSync(descriptor)), metadata(before)), "Evidence file changed while opening");
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    assert(bytes.length <= limit && equalJson(metadata(before), metadata(after))
      && equalJson(metadata(before), metadata(fs.lstatSync(file))), "Evidence file changed during reading");
    return { bytes, metadata: metadata(after) };
  } finally {
    fs.closeSync(descriptor);
  }
}

function readCanonical(file) {
  const result = readRegular(file);
  let value;
  try { value = JSON.parse(result.bytes.toString("utf8")); } catch { throw new Error("A208 bundle: invalid single JSON document"); }
  assert(result.bytes.equals(canonicalBytes(value)), "Evidence JSON must be canonical, unique-key UTF-8 JSON with one final newline");
  return { ...result, value, sha256: sha256(result.bytes) };
}

function syncDirectory(directory) {
  const descriptor = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

function writeNew(file, bytes) {
  const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    // The regression guard separates path mutations from descriptor writes.
    // Keep the exclusive descriptor and advance only by bytes actually written.
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset, offset);
      assert(Number.isInteger(written) && written > 0 && written <= bytes.length - offset,
        "Evidence descriptor write made no valid forward progress");
      offset += written;
    }
    fs.fsyncSync(descriptor);
    assert(fs.fstatSync(descriptor).nlink === 1, "Written evidence acquired extra links");
  } finally { fs.closeSync(descriptor); }
  return metadata(fs.lstatSync(file));
}

function publication() {
  return { protocol: A208_BUNDLE_PROTOCOL, stateWithoutMarker: "PENDING_NOT_CONSUMABLE",
    formalJsonAloneConsumable: false, commitMarker: "commit.json", consumerRequiresAbsentLock: true, completeSecondReadRequired: true };
}

function closure() {
  return { protocol: A208_BUNDLE_PROTOCOL, markerRenamedAndReadBackUnderLock: true,
    transactionResidueAtRelease: 0, consumerRequiresAbsentLock: true, completeSecondReadRequired: true };
}

function descriptorContract(actual, expected) {
  assert(Array.isArray(actual) && actual.length === expected.length, "Screenshot descriptor count mismatch");
  actual.forEach((item, index) => {
    exactKeys(item, ["name", "path", "width", "height", "sha256"], "screenshot descriptor");
    assert(item.name === expected[index].name && item.path === `screenshots/${item.name}`
      && item.width === expected[index].width && item.height === expected[index].height && HASH.test(item.sha256),
    "Screenshot descriptor identity/shape mismatch");
  });
}

function bundleHash(runId, identitySha256, formalSha256, faultSha256, screenshots) {
  return sha256(canonicalBytes({ version: 1, runId, identitySha256, formalSha256, faultSha256, screenshots }));
}

function fence(ctx, expectedScreenshots, heldLock = null, stagePresent = false) {
  assertParents(ctx);
  assert(equalJson(directoryIdentity(ctx.directory), ctx.runIdentity), "Run directory identity changed");
  const expected = ["formal.json", "fault.json", "commit.json", "screenshots", ...(heldLock ? [".lock"] : []), ...(stagePresent ? [".stage"] : [])];
  assert(equalJson(fs.readdirSync(ctx.directory).sort(compare), expected.sort(compare)), "Missing evidence, publication lock, or unexpected transaction/residue files");
  const screenshotDirectory = path.join(ctx.directory, "screenshots");
  assert(equalJson(directoryIdentity(screenshotDirectory), ctx.screenshotIdentity), "Screenshot directory identity changed");
  assert(equalJson(fs.readdirSync(screenshotDirectory).sort(compare), expectedScreenshots.map((entry) => entry.name)), "Missing or extra screenshot files");
  if (heldLock) {
    const lock = readRegular(path.join(ctx.directory, ".lock"));
    assert(equalJson(lock.metadata, heldLock.metadata) && lock.bytes.equals(heldLock.bytes), "Publication lock ownership changed");
  }
  if (stagePresent) {
    assert(equalJson(directoryIdentity(path.join(ctx.directory, ".stage")), ctx.stageIdentity), "Stage directory identity changed");
    assert(fs.readdirSync(path.join(ctx.directory, ".stage")).length === 0, "Stage transaction residue remains");
  }
}

function readOnce(ctx, expectedIdentity, expectedScreenshots, heldLock = null, stagePresent = false) {
  fence(ctx, expectedScreenshots, heldLock, stagePresent);
  const formal = readCanonical(path.join(ctx.directory, "formal.json"));
  const fault = readCanonical(path.join(ctx.directory, "fault.json"));
  const marker = readCanonical(path.join(ctx.directory, "commit.json"));
  for (const [kind, result] of [["formal", formal], ["fault", fault]]) {
    const value = result.value;
    exactKeys(value, ENVELOPE_KEYS, `${kind} envelope`);
    assert(value.version === 1 && value.taskId === "A208" && value.runId === ctx.runId && value.kind === kind, "Evidence envelope identity mismatch");
    identityContract(value.identity);
    assert(equalJson(value.identity, expectedIdentity), "Formal/fault identity differs from the expected current identity");
    assert(plainObject(value.evidence), "Business evidence payload must be an object");
    assert(equalJson(value.publication, publication()), "Evidence publication protocol mismatch");
  }
  descriptorContract(formal.value.screenshots, expectedScreenshots);
  assert(equalJson(fault.value.screenshots, []), "Fault envelope cannot claim formal screenshots");
  const screenshotHashes = {};
  const fileIdentities = { formal: formal.metadata, fault: fault.metadata, marker: marker.metadata };
  for (const item of formal.value.screenshots) {
    const current = readRegular(path.join(ctx.directory, item.path), MAX_PNG_BYTES);
    verifyPng(current.bytes, item.width, item.height, item.name);
    const actualHash = sha256(current.bytes);
    assert(actualHash === item.sha256, "Screenshot byte hash mismatch");
    screenshotHashes[item.name] = actualHash;
    fileIdentities[item.name] = current.metadata;
  }
  const value = marker.value;
  exactKeys(value, MARKER_KEYS, "commit marker");
  assert(value.version === 1 && value.taskId === "A208" && value.runId === ctx.runId
    && value.state === "COMMITTED" && value.consumable === true, "Marker is not committed for this run");
  const identitySha256 = sha256(canonicalBytes(expectedIdentity));
  assert(value.identitySha256 === identitySha256, "Marker identity hash mismatch");
  assert(equalJson(value.formal, { path: "formal.json", sha256: formal.sha256 })
    && equalJson(value.fault, { path: "fault.json", sha256: fault.sha256 }), "Marker formal/fault hash mismatch");
  descriptorContract(value.screenshots, expectedScreenshots);
  assert(equalJson(value.screenshots, formal.value.screenshots), "Marker screenshot hashes differ from formal evidence");
  const computedBundleHash = bundleHash(ctx.runId, identitySha256, formal.sha256, fault.sha256, formal.value.screenshots);
  assert(value.bundleSha256 === computedBundleHash && equalJson(value.closure, closure()), "Marker bundle hash/closure mismatch");
  assert(typeof value.committedAt === "string" && Number.isFinite(Date.parse(value.committedAt))
    && new Date(value.committedAt).toISOString() === value.committedAt, "Marker commit timestamp is not canonical");
  fence(ctx, expectedScreenshots, heldLock, stagePresent);
  return { formal, fault, marker, screenshotHashes, fileIdentities, bundleSha256: computedBundleHash };
}

function sameRead(first, second) {
  assert(first.formal.sha256 === second.formal.sha256 && first.fault.sha256 === second.fault.sha256
    && first.marker.sha256 === second.marker.sha256 && first.bundleSha256 === second.bundleSha256
    && equalJson(first.screenshotHashes, second.screenshotHashes) && equalJson(first.fileIdentities, second.fileIdentities),
  "Complete second read differs from the first read");
}

function result(ctx, read, identity) {
  return { mode: "STRICT_CURRENT_BUNDLE", strict: true, runId: ctx.runId, directory: ctx.directory,
    relativeDirectory: ctx.relativeDirectory, identity: cloneJson(identity), formal: read.formal.value.evidence,
    fault: read.fault.value.evidence, screenshots: read.formal.value.screenshots,
    formalJsonPath: `${ctx.relativeDirectory}/formal.json`, faultJsonPath: `${ctx.relativeDirectory}/fault.json`,
    markerPath: `${ctx.relativeDirectory}/commit.json`, formalJsonSha256: read.formal.sha256,
    faultJsonSha256: read.fault.sha256, markerSha256: read.marker.sha256, bundleSha256: read.bundleSha256 };
}

/** Consume only a complete unlocked bundle, validating every file twice. */
export function verifyEvidenceBundle({ rootDir, runId, expectedIdentity, expectedScreenshots }) {
  const identity = identityContract(expectedIdentity);
  const screenshots = screenshotContract(expectedScreenshots);
  const ctx = context(rootDir, runId);
  ctx.runIdentity = directoryIdentity(ctx.directory);
  ctx.screenshotIdentity = directoryIdentity(path.join(ctx.directory, "screenshots"));
  const first = readOnce(ctx, identity, screenshots);
  const second = readOnce(ctx, identity, screenshots);
  sameRead(first, second);
  return result(ctx, second, identity);
}

/** Publish to a never-before-used run directory. Failed runs stay unconsumable. */
export function publishEvidenceBundle({ rootDir, runId, identity: suppliedIdentity, formal, fault, screenshots: suppliedScreenshots }) {
  const identity = identityContract(suppliedIdentity);
  assert(plainObject(formal) && plainObject(fault), "Formal/fault business payloads must be objects");
  const formalPayload = cloneJson(formal), faultPayload = cloneJson(fault);
  const screenshots = screenshotContract(suppliedScreenshots, true);
  for (const item of screenshots) verifyPng(item.bytes, item.width, item.height, item.name);
  const expectedScreenshots = screenshots.map(({ name, width, height }) => ({ name, width, height }));
  const descriptors = screenshots.map(({ name, width, height, bytes }) => ({ name, path: `screenshots/${name}`, width, height, sha256: sha256(bytes) }));
  const ctx = context(rootDir, runId, true);
  assertParents(ctx);
  // mkdir without recursive is the unique publication claim. Existing runs,
  // including failed runs and dangling symlinks, are never reused or removed.
  fs.mkdirSync(ctx.directory, { mode: 0o700 });
  ctx.runIdentity = directoryIdentity(ctx.directory);
  syncDirectory(path.dirname(ctx.directory));
  const lockPath = path.join(ctx.directory, ".lock"), stage = path.join(ctx.directory, ".stage");
  let markerMetadata = null;
  try {
    const lockBytes = canonicalBytes({ version: 1, runId, transactionId: randomUUID(), pid: process.pid });
    const heldLock = { bytes: lockBytes, metadata: writeNew(lockPath, lockBytes) };
    fs.mkdirSync(stage, { mode: 0o700 });
    ctx.stageIdentity = directoryIdentity(stage);
    fs.mkdirSync(path.join(stage, "screenshots"), { mode: 0o700 });
    ctx.screenshotIdentity = directoryIdentity(path.join(stage, "screenshots"));
    for (const item of screenshots) writeNew(path.join(stage, "screenshots", item.name), item.bytes);
    syncDirectory(path.join(stage, "screenshots"));
    const envelope = (kind, evidence) => ({ version: 1, taskId: "A208", runId, kind, identity, evidence,
      screenshots: kind === "formal" ? descriptors : [], publication: publication() });
    const formalBytes = canonicalBytes(envelope("formal", formalPayload));
    const faultBytes = canonicalBytes(envelope("fault", faultPayload));
    writeNew(path.join(stage, "formal.json"), formalBytes);
    writeNew(path.join(stage, "fault.json"), faultBytes);
    const identitySha256 = sha256(canonicalBytes(identity));
    const marker = { version: 1, taskId: "A208", runId, state: "COMMITTED", consumable: true, identitySha256,
      formal: { path: "formal.json", sha256: sha256(formalBytes) }, fault: { path: "fault.json", sha256: sha256(faultBytes) },
      screenshots: descriptors, bundleSha256: bundleHash(runId, identitySha256, sha256(formalBytes), sha256(faultBytes), descriptors),
      committedAt: new Date().toISOString(), closure: closure() };
    markerMetadata = writeNew(path.join(stage, "commit.json"), canonicalBytes(marker));
    syncDirectory(stage);
    assertParents(ctx);
    assert(equalJson(directoryIdentity(ctx.directory), ctx.runIdentity), "Run directory changed before promotion");
    for (const name of ["screenshots", "formal.json", "fault.json", "commit.json"]) {
      fs.renameSync(path.join(stage, name), path.join(ctx.directory, name));
    }
    syncDirectory(stage);
    syncDirectory(ctx.directory);
    const committed = readOnce(ctx, identity, expectedScreenshots, heldLock, true);
    fs.rmdirSync(stage);
    syncDirectory(ctx.directory);
    const clean = readOnce(ctx, identity, expectedScreenshots, heldLock, false);
    sameRead(committed, clean);
    // Release only after marker readback and zero transaction residue are proven.
    const finalLock = readRegular(lockPath);
    assert(equalJson(finalLock.metadata, heldLock.metadata) && finalLock.bytes.equals(lockBytes), "Cannot release a replaced lock");
    fs.unlinkSync(lockPath);
    syncDirectory(ctx.directory);
    const firstPublished = readOnce(ctx, identity, expectedScreenshots);
    sameRead(clean, firstPublished);
    const secondPublished = readOnce(ctx, identity, expectedScreenshots);
    sameRead(firstPublished, secondPublished);
    return result(ctx, secondPublished, identity);
  } catch (error) {
    // Do not recursively delete evidence, follow replacement paths, or unlock a
    // failed transaction. Invalidate only the exact marker inode we created.
    try {
      assertParents(ctx);
      assert(equalJson(directoryIdentity(ctx.directory), ctx.runIdentity), "Run directory changed during failure");
      // A failure can happen after releasing .lock. A replaced marker belongs
      // to someone else and must not be deleted, but the failed publication
      // still must remain non-consumable. Reestablish an exclusive failure
      // lock in the proven run directory before inspecting the marker.
      try {
        writeNew(lockPath, canonicalBytes({ version: 1, runId, state: "FAILED", pid: process.pid }));
        syncDirectory(ctx.directory);
      } catch (lockError) {
        if (lockError.code !== "EEXIST") throw lockError;
      }
      const markerPath = path.join(ctx.directory, "commit.json");
      if (markerMetadata && fs.existsSync(markerPath)) {
        const actual = fs.lstatSync(markerPath);
        if (actual.isFile() && !actual.isSymbolicLink() && actual.nlink === 1
          && actual.dev === markerMetadata.dev && actual.ino === markerMetadata.ino) {
          fs.unlinkSync(markerPath);
          syncDirectory(ctx.directory);
        }
      }
    } catch { /* Retained lock/residue or missing marker still fails consumption. */ }
    throw error;
  }
}

import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const MAX_BYTES = 4 * 1024 * 1024;
const RECEIPTS = new Set(["resources.json", "result.json", "deletion.ndjson"]);
const ID_KEYS = ["device", "inode", "uid", "kind"];
const STAT_KEYS = ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeMs", "ctimeMs"];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (value) => typeof value === "string" && /^[a-z0-9-]{8,90}$/.test(value);
function requireThat(condition, reason) {
  if (!condition) throw Object.assign(new Error(`CLOSED_HISTORY_${reason}`), { code: `CLOSED_HISTORY_${reason}` });
}
const sameStat = (a, b) => STAT_KEYS.every((key) => a[key] === b[key]);
const identity = (stat) => ({ device: stat.dev, inode: stat.ino, uid: stat.uid, kind: "directory" });
const sameIdentity = (a, b, keys = ID_KEYS) => object(a) && object(b) && keys.every((key) => a[key] === b[key]);
const exactKeys = (value, keys) => object(value) && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
const nonnegativeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
function validJournalRecord(value) {
  if (!object(value) || typeof value.event !== "string") return false;
  if (Object.hasOwn(value, "runId")) return validId(value.runId);
  // Early lease records had no runId. They are unrelated metadata, never proof
  // of this run's ownership or release, and are excluded from its frozen hash.
  if (typeof value.token !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.token)) return false;
  if (value.event === "lease-released") return exactKeys(value, ["event", "token"]);
  if (value.event === "lease-intent") {
    return exactKeys(value, ["event", "token", "owner", "responsibility"])
      && typeof value.responsibility === "string" && value.responsibility.length > 0
      && exactKeys(value.owner, ["pid", "parentPid", "pgid", "lstart", "commandFingerprint"])
      && Number.isSafeInteger(value.owner.pid) && value.owner.pid > 0
      && nonnegativeInteger(value.owner.parentPid) && Number.isSafeInteger(value.owner.pgid) && value.owner.pgid > 0
      && typeof value.owner.lstart === "string" && value.owner.lstart.length > 0
      && typeof value.owner.commandFingerprint === "string" && /^[a-f0-9]{64}$/.test(value.owner.commandFingerprint);
  }
  if (value.event === "lease-created") {
    return exactKeys(value, ["event", "token", "identity"])
      && exactKeys(value.identity, ["device", "inode", "uid", "kind", "nlink", "size", "mtimeMs", "ctimeMs", "sha256"])
      && ["device", "inode", "uid", "size"].every((key) => nonnegativeInteger(value.identity[key]))
      && value.identity.kind === "file" && value.identity.nlink === 1
      && ["mtimeMs", "ctimeMs"].every((key) => Number.isFinite(value.identity[key]) && value.identity[key] >= 0)
      && typeof value.identity.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.identity.sha256);
  }
  return false;
}

/**
 * Read-only admission for the exact reviewed historical receipts in the manifest.
 * No RunResources instance, recovery operation or deletion capability is exposed.
 * The second argument is a read-only filesystem seam for in-memory contracts.
 */
export function loadClosedHistoryAdmission({ repoRoot, manifestPath = path.join(repoRoot, "config/layered-closed-history.json"), expectedManifestSha256 },
  { fs = nodeFs, uid = process.getuid() } = {}) {
  requireThat(typeof repoRoot === "string" && path.isAbsolute(repoRoot) && path.resolve(repoRoot) === repoRoot, "INVALID_REPO_ROOT");
  const taskRoot = path.join(repoRoot, "verification/runs/A226");

  function directories(directory, allowMissing = false) {
    const relative = path.relative(repoRoot, directory);
    requireThat(!relative.startsWith("..") && !path.isAbsolute(relative), "ROOT_ESCAPE");
    requireThat(fs.realpathSync(repoRoot) === repoRoot, "SYMLINK_ROOT");
    let current = repoRoot;
    const observed = [];
    for (const part of ["", ...relative.split(path.sep).filter(Boolean)]) {
      current = path.join(current, part);
      let stat;
      try { stat = fs.lstatSync(current); }
      catch (error) { if (allowMissing && error.code === "ENOENT") break; throw error; }
      requireThat(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === uid, "UNSAFE_ANCESTOR");
      requireThat(!observed.length || stat.dev === observed[0].stat.dev, "ANCESTOR_DEVICE_CHANGED");
      observed.push({ name: current, stat });
    }
    return observed;
  }
  function unchangedDirectories(before) {
    const after = directories(before.at(-1).name);
    requireThat(before.length === after.length && before.every((entry, index) =>
      entry.name === after[index].name && sameIdentity(identity(entry.stat), identity(after[index].stat))), "ANCESTOR_CHANGED");
  }
  function regular(stat) {
    requireThat(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.uid === uid, "UNSAFE_FILE");
    requireThat(Number.isSafeInteger(stat.size) && stat.size >= 0 && stat.size <= MAX_BYTES, "FILE_TOO_LARGE");
  }
  function read(file) {
    const parents = directories(path.dirname(file));
    const before = fs.lstatSync(file);
    regular(before);
    requireThat(before.dev === parents[0].stat.dev, "FILE_DEVICE_CHANGED");
    const fd = fs.openSync(file, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | nodeFs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(fd);
      regular(opened);
      requireThat(sameStat(before, opened), "FILE_CHANGED");
      // The extra byte detects growth without an unbounded readFile allocation.
      const buffer = Buffer.alloc(opened.size + 1);
      let total = 0;
      while (total < buffer.length) {
        const count = fs.readSync(fd, buffer, total, buffer.length - total, total);
        if (count === 0) break;
        total += count;
      }
      const after = fs.fstatSync(fd), named = fs.lstatSync(file);
      regular(after); regular(named);
      requireThat(total === opened.size && sameStat(opened, after) && sameStat(opened, named), "FILE_CHANGED");
      unchangedDirectories(parents);
      return buffer.subarray(0, total);
    } finally { fs.closeSync(fd); }
  }
  function json(bytes) {
    try { return JSON.parse(bytes.toString("utf8")); }
    catch { throw Object.assign(new Error("CLOSED_HISTORY_INVALID_JSON"), { code: "CLOSED_HISTORY_INVALID_JSON" }); }
  }
  const manifestBytes = read(manifestPath);
  requireThat(typeof expectedManifestSha256 === "string" && /^[a-f0-9]{64}$/.test(expectedManifestSha256)
    && sha256(manifestBytes) === expectedManifestSha256, "MANIFEST_DIGEST_MISMATCH");
  const manifest = json(manifestBytes);
  requireThat(object(manifest) && manifest.schemaVersion === 1 && manifest.kind === "reviewed-closed-history"
    && Array.isArray(manifest.entries), "INVALID_MANIFEST");
  const entries = new Map(), roots = new Set();
  for (const entry of manifest.entries) {
    requireThat(object(entry) && validId(entry.runId) && !entries.has(entry.runId)
      && typeof entry.root === "string" && path.isAbsolute(entry.root) && path.resolve(entry.root) === entry.root
      && path.basename(entry.root) === entry.runId && !roots.has(entry.root), "INVALID_ENTRY");
    requireThat(object(entry.rootIdentity) && entry.rootIdentity.kind === "directory"
      && ["device", "inode", "uid"].every((key) => Number.isSafeInteger(entry.rootIdentity[key]) && entry.rootIdentity[key] >= 0), "INVALID_IDENTITY");
    requireThat(["PASS", "FAIL", "NOT_RUN"].includes(entry.business) && /^[a-f0-9]{64}$/.test(entry.journalSha256), "INVALID_ENTRY");
    requireThat(Array.isArray(entry.files) && [2, 3].includes(entry.files.length), "INVALID_FILES");
    const names = new Set();
    for (const file of entry.files) {
      requireThat(object(file) && RECEIPTS.has(file.name) && !names.has(file.name)
        && /^[a-f0-9]{64}$/.test(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= MAX_BYTES, "INVALID_FILES");
      names.add(file.name);
    }
    requireThat(names.has("resources.json") && names.has("result.json"), "INVALID_FILES");
    entries.set(entry.runId, entry); roots.add(entry.root);
  }

  function assertClosed(runId) {
    const entry = entries.get(runId);
    // A fresh checkout need not have any of these ignored historical run roots.
    if (!entry) return false;
    requireThat(read(manifestPath).equals(manifestBytes), "MANIFEST_CHANGED");
    const root = path.join(taskRoot, runId);
    requireThat(entry.root === root, "ROOT_BINDING_CHANGED");
    const parents = directories(root), currentRoot = parents.at(-1).stat;
    requireThat(sameIdentity(identity(currentRoot), entry.rootIdentity, ["inode", "uid", "kind"]), "ROOT_IDENTITY_CHANGED");
    const names = entry.files.map((file) => file.name).sort();
    requireThat(isDeepStrictEqual(fs.readdirSync(root).sort(), names), "UNKNOWN_OR_MISSING_RECEIPT");
    const receipts = new Map();
    for (const file of entry.files) {
      const bytes = read(path.join(root, file.name));
      requireThat(bytes.length === file.bytes && sha256(bytes) === file.sha256, "RECEIPT_CHANGED");
      receipts.set(file.name, bytes);
    }
    const state = json(receipts.get("resources.json")), result = json(receipts.get("result.json"));
    requireThat(object(state) && object(result) && Object.keys(state).every((key) =>
      Object.hasOwn(result, key) && isDeepStrictEqual(state[key], result[key])), "RESULT_STATE_MISMATCH");
    requireThat(state.version === 1 && state.runId === runId && state.owner === "A226" && state.root === root
      && sameIdentity(state.rootIdentity, entry.rootIdentity), "STATE_BINDING_CHANGED");
    requireThat(state.business === entry.business && state.cleanup === "PASS"
      && Array.isArray(state.cleanupErrors) && state.cleanupErrors.length === 0
      && Array.isArray(state.recoveryErrors) && state.recoveryErrors.length === 0
      && result.ok === (entry.business === "PASS"), "NOT_CLOSED");
    requireThat(!Object.hasOwn(state, "lease") || (object(state.lease) && state.lease.status === "RELEASED"), "LEASE_NOT_RELEASED");

    const journal = read(path.join(taskRoot, "run-intents.ndjson"));
    const records = journal.toString("utf8").split("\n").filter((line) => line.trim()).map((line) => ({ line, value: json(Buffer.from(line)) }));
    requireThat(records.every(({ value }) => validJournalRecord(value)), "INVALID_JOURNAL");
    const matching = records.filter(({ value }) => value.runId === runId);
    requireThat(sha256(matching.map(({ line }) => line).join("\n") + "\n") === entry.journalSha256, "REGISTRATION_CHANGED");
    const created = matching.filter(({ value }) => value.event === "created").map(({ value }) => value);
    const intended = matching.filter(({ value }) => value.event === "intent").map(({ value }) => value);
    requireThat(created.length === 1 && isDeepStrictEqual(created[0].rootIdentity, state.rootIdentity)
      && intended.length === 1 && intended[0].owner === "A226" && intended[0].root === root, "REGISTRATION_MISMATCH");

    function assertNoHistoricalLease() {
      const leasePath = path.join(taskRoot, "active-run.json");
      try { fs.lstatSync(leasePath); }
      catch (error) { if (error.code === "ENOENT") return; throw error; }
      const lease = json(read(leasePath));
      requireThat(object(lease) && validId(lease.runId) && !entries.has(lease.runId), "ACTIVE_HISTORICAL_RUN");
    }
    assertNoHistoricalLease();
    requireThat(Array.isArray(state.resources), "INVALID_RESOURCES");
    const resourceNames = new Set();
    for (const resource of state.resources) {
      requireThat(object(resource) && resource.owner === runId && typeof resource.relative === "string"
        && /^[a-zA-Z0-9._/-]+$/.test(resource.relative) && !path.isAbsolute(resource.relative)
        && !resource.relative.split("/").some((part) => !part || part === "." || part === "..")
        && !resourceNames.has(resource.relative), "INVALID_RESOURCE");
      resourceNames.add(resource.relative);
      if (["file", "tree"].includes(resource.kind)) {
        requireThat(resource.status === "DELETED", "RESOURCE_NOT_CLOSED");
        const target = path.join(root, resource.relative);
        const ancestors = directories(path.dirname(target), true);
        let absent = false;
        try { fs.lstatSync(target); }
        catch (error) { if (error.code === "ENOENT") absent = true; else throw error; }
        requireThat(absent, "DELETED_RESOURCE_REAPPEARED");
        unchangedDirectories(ancestors);
      } else {
        requireThat(["process", "container"].includes(resource.kind), "UNKNOWN_RESOURCE_KIND");
        requireThat(resource.status === "RELEASED", "RESOURCE_NOT_CLOSED");
      }
    }
    // Check again after all observations, including roots and every frozen byte.
    assertNoHistoricalLease();
    requireThat(isDeepStrictEqual(fs.readdirSync(root).sort(), names), "UNKNOWN_OR_MISSING_RECEIPT");
    for (const file of entry.files) {
      requireThat(read(path.join(root, file.name)).equals(receipts.get(file.name)), "RECEIPT_CHANGED");
    }
    requireThat(read(path.join(taskRoot, "run-intents.ndjson")).equals(journal), "JOURNAL_CHANGED");
    unchangedDirectories(parents);
    requireThat(isDeepStrictEqual(fs.readdirSync(root).sort(), names), "UNKNOWN_OR_MISSING_RECEIPT");
    requireThat(sameStat(currentRoot, fs.lstatSync(root)), "ROOT_CHANGED_DURING_ADMISSION");
    return true;
  }
  return Object.freeze({ assertClosed });
}

#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, closeSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import path from "node:path";
import { inspectLegacyBackups, applyLegacyBackupCompatibility } from "./helpers/legacy-backup-material-return-compatibility.mjs";

const usage = `Usage:
  node scripts/legacy-backup-material-return-compatibility.mjs inspect --database NAME --backup-id UUID [--backup-id UUID] --output FILE
  node scripts/legacy-backup-material-return-compatibility.mjs apply --database NAME --manifest FILE --manifest-sha256 SHA256 --proof FILE --proof-sha256 SHA256 [--proof FILE --proof-sha256 SHA256] --pending FILE --receipt FILE --exclusive-maintenance-window [--repeat --receipt-sha256 SHA256]

Inspect only saves review evidence; it never creates an executable allowlist.
Apply requires an independently reviewed manifest file hash and sealed pre-V125 origin proof.
This version accepts only the three reviewed run-owned historical capture paths.
Unknown existing backup provenance stays blocked. Stop all clients to the selected database first.
Pending evidence without a success receipt is not proof of commit or rollback.
`;
const hash = (text) => createHash("sha256").update(text).digest("hex");
const hashPattern = /^[0-9a-f]{64}$/;
function readBoundJson(filename, expectedHash) {
  assert(hashPattern.test(expectedHash), "independently supplied file SHA256 required");
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd);
    assert(before.isFile() && before.nlink === 1 && before.size <= 32 * 1024 * 1024, "input must be a bounded regular single-link file");
    const bytes = readFileSync(fd);
    const after = fstatSync(fd);
    assert(before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs, "input changed while reading");
    assert.equal(hash(bytes), expectedHash, "input differs from the independently reviewed file hash");
    return JSON.parse(bytes.toString("utf8"));
  } finally { closeSync(fd); }
}
function saveReview(filename, document) {
  const resolved = path.resolve(filename);
  mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`);
  const fd = openSync(resolved, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      assert(count > 0 && count <= bytes.length - offset, "review file write stalled");
      offset += count;
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return { filePath: resolved, sha256: hash(bytes) };
}
function options(args, mode) {
  const values = new Map();
  const flags = new Set(["--exclusive-maintenance-window", "--repeat"]);
  const allowed = mode === "inspect" ? new Set(["--database", "--backup-id", "--output"])
    : new Set(["--database", "--manifest", "--manifest-sha256", "--proof", "--proof-sha256", "--pending", "--receipt", "--receipt-sha256", ...flags]);
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index]; assert(allowed.has(name), `unknown option: ${name}`);
    const value = flags.has(name) ? true : args[++index];
    assert(value === true || (typeof value === "string" && value.length > 0 && !value.startsWith("--")), `missing value for ${name}`);
    if (!values.has(name)) values.set(name, []);
    values.get(name).push(value);
  }
  for (const [name, entries] of values) {
    if (!["--backup-id", "--proof", "--proof-sha256"].includes(name)) assert.equal(entries.length, 1, `duplicate option ${name}`);
  }
  return { one: (name) => { const result = values.get(name)?.[0]; assert(result, `required option ${name}`); return result; },
    all: (name) => values.get(name) || [], has: (name) => values.has(name) };
}
try {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "--help" || mode === "help") { process.stdout.write(usage); }
  else {
    assert(["inspect", "apply"].includes(mode), "choose inspect or apply; use --help for the explicit protocol");
    const opts = options(args, mode); const database = opts.one("--database");
    assert(/^[a-z_][a-z0-9_]{0,62}$/.test(database), "invalid database identifier");
    const container = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
    assert(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(container), "invalid explicit PostgreSQL container");
    const sql = (statement) => {
      assert(Buffer.byteLength(statement, "utf8") <= 96 * 1024, "SQL exceeds the bounded command size");
      return execFileSync("docker", ["exec", container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "jdy", "-d", database, "-tAq", "-c", statement],
        { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    };
    if (mode === "inspect") {
      const state = inspectLegacyBackups({ sql, backupIds: opts.all("--backup-id") });
      const saved = saveReview(opts.one("--output"), { format: "jdy-legacy-backup-review-only-v1", executable: false,
        requiresIndependentOriginProof: true, capturedAt: new Date().toISOString(), state });
      process.stdout.write(`${JSON.stringify({ ok: true, mode, ...saved, registeredBackups: state.targets.length, executable: false })}\n`);
    } else {
      assert(opts.has("--exclusive-maintenance-window"), "explicit exclusive maintenance window required");
      const manifest = readBoundJson(opts.one("--manifest"), opts.one("--manifest-sha256"));
      assert.equal(manifest.before?.database?.name, database, "manifest/database mismatch");
      const files = opts.all("--proof"); const hashes = opts.all("--proof-sha256");
      assert(files.length > 0 && files.length === hashes.length, "each proof needs an independent paired SHA256");
      const proofs = files.map((filePath, index) => ({ filePath: path.resolve(filePath), sha256: hashes[index], proof: readBoundJson(filePath, hashes[index]) }));
      assert(opts.has("--repeat") === opts.has("--receipt-sha256"), "receipt SHA256 is required only for an explicit repeat");
      const receiptPath = opts.one("--receipt");
      const receipt = opts.has("--repeat") ? readBoundJson(receiptPath, opts.one("--receipt-sha256")) : null;
      const result = applyLegacyBackupCompatibility({ sql, manifest, proofs, pendingPath: opts.one("--pending"), receiptPath,
        maintenanceWindow: true, receipt });
      process.stdout.write(`${JSON.stringify({ ok: result.ok, changed: result.changed, manifestSha256: result.manifestSha256,
        receiptPath: result.receiptPath, receiptFileSha256: hash(readFileSync(result.receiptPath)), repairedBackups: result.after.length })}\n`);
    }
  }
} catch (error) {
  // No raw SQL, backup payload or child stdout/stderr goes to the terminal.
  const diagnostic = String(error.message || error).split("\n")[0].slice(0, 600);
  process.stderr.write(`${JSON.stringify({ ok: false, error: diagnostic,
    recovery: "Preserve any pending file. Without a verified success receipt, inspect the database before retrying; do not assume rollback." })}\n`);
  process.exitCode = 1;
}

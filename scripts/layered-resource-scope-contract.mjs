#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunResources, acquireLayerLease, digest, repoRoot, taskRoot, taskRootFor } from "./helpers/layered-regression-resources.mjs";

// One owned file and one lease only. No database, application, foreign mutation,
// orphan adoption, fault injection, or directory-prefix cleanup is performed.
const started = performance.now();
assert.equal(process.argv.length, 2, "NO_ARGUMENTS_EXPECTED");
const scope = "A227-03", runId = randomUUID();
const sourceFiles = [import.meta.filename, path.join(repoRoot, "scripts/helpers/layered-regression-resources.mjs")];
const sourceBinding = () => sourceFiles.map(file => digest(readFileSync(file)));
const binding = sourceBinding();

function absent(file) {
  try { lstatSync(file); return false; }
  catch (error) { if (error.code === "ENOENT") return true; throw error; }
}
function legacyLedgerSnapshot() {
  if (absent(taskRoot)) return { exists: false };
  const info = lstatSync(taskRoot);
  assert(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid());
  const files = {};
  for (const name of ["run-intents.ndjson", "active-run.json"]) {
    const file = path.join(taskRoot, name);
    if (absent(file)) { files[name] = null; continue; }
    const st = lstatSync(file);
    assert(st.isFile() && !st.isSymbolicLink() && st.nlink === 1 && st.uid === process.getuid());
    assert(st.size <= 4 * 1024 * 1024, "LEGACY_LEDGER_BOUND_EXCEEDED");
    files[name] = { device: st.dev, inode: st.ino, bytes: st.size, sha256: digest(readFileSync(file)) };
  }
  return { exists: true, device: info.dev, inode: info.ino, uid: info.uid,
    entries: readdirSync(taskRoot).sort(), files };
}

const legacyBefore = legacyLedgerSnapshot();
let lease, run, result, failure = null;
const secondaryErrors = [];
let closeUncertain = false;
const codeFor = (error, fallback) => typeof error?.code === "string" ? error.code : fallback;
function recordFailure(error, fallback) {
  failure ??= error;
  if (!run) return;
  try { run.firstError(codeFor(error, fallback)); }
  catch (persistError) { secondaryErrors.push({ operation: "first-error-publication", code: codeFor(persistError, "ERROR_PUBLICATION_FAILED") }); }
}
function recordCloseFailure(error, operation) {
  failure ??= error;
  closeUncertain = true;
  const row = { operation, code: codeFor(error, "CLOSE_FAILED") };
  secondaryErrors.push(row);
  if (!run) return;
  run.state.cleanup = "CLEANUP_PENDING";
  run.state.recoveryErrors.push(row);
  try { run.save(); }
  catch (persistError) { secondaryErrors.push({ operation: "close-error-publication", code: codeFor(persistError, "ERROR_PUBLICATION_FAILED") }); }
}
try {
  lease = acquireLayerLease(runId, scope);
  run = RunResources.create("contract-scope", runId, lease, scope);
  run.state.binding = { contract: "A227-03_SCOPE_SUCCESS", sourceSha256: binding };
  run.save();
  assert.equal(run.root, path.join(taskRootFor(scope), runId));
  assert.notEqual(run.root, path.join(taskRoot, runId));
  const file = run.fileResource("scope-fixture.txt", "A227-03 owned scope fixture\n", "finite non-secret scope proof");
  assert.equal(readFileSync(run.path(file), "utf8"), "A227-03 owned scope fixture\n");
  const loaded = RunResources.load(runId, scope);
  assert.equal(loaded.root, run.root);
  assert.deepEqual(loaded.state, run.state);
  assert.deepEqual(sourceBinding(), binding, "EXECUTION_SOURCE_CHANGED");
  run.state.business = "PASS";
  run.save();
} catch (error) {
  recordFailure(error, "SCOPE_CONTRACT_ASSERTION_FAILED");
} finally {
  try { if (run) run.cleanupFiles(); }
  catch (error) { recordCloseFailure(error, "file-cleanup"); }
  try {
    if (lease) lease.release();
    if (run?.state.lease) { run.state.lease.status = "RELEASED"; run.save(); }
  } catch (error) {
    recordCloseFailure(error, "lease-close");
  }
  if (run) {
    let legacyUnchanged = false;
    try { assert.deepEqual(legacyLedgerSnapshot(), legacyBefore); legacyUnchanged = true; }
    catch (error) { recordFailure(error, "LEGACY_LEDGER_CHANGED"); }
    let sourceUnchanged = false;
    try { assert.deepEqual(sourceBinding(), binding, "EXECUTION_SOURCE_CHANGED"); sourceUnchanged = true; }
    catch (error) { recordFailure(error, "EXECUTION_SOURCE_CHANGED"); }
    try {
      result = run.report({ contract: { legacyLedgerUnchanged: legacyUnchanged, sourceUnchanged },
        contractBeforePublicationMs: Math.round(performance.now() - started) });
    } catch (error) {
      failure ??= error;
      secondaryErrors.push({ operation: "result-publication", code: codeFor(error, "RESULT_PUBLICATION_FAILED") });
    }
  }
}
console.log(JSON.stringify({ runId, scope, business: result?.business ?? "NOT_RUN",
  cleanup: closeUncertain ? "CLEANUP_PENDING" : result?.cleanup ?? run?.state.cleanup ?? "NOT_RUN", ok: Boolean(result?.ok && !failure),
  firstError: result?.firstError ?? (failure ? { code: typeof failure.code === "string" ? failure.code : "SCOPE_SETUP_FAILED" } : null),
  secondaryErrors, contract: result?.contract, elapsedThroughPublicationMs: Math.round(performance.now() - started),
  result: run ? path.join(run.root, "result.json") : null }, null, 2));
process.exitCode = result?.ok && !failure ? 0 : closeUncertain || result?.cleanup === "CLEANUP_PENDING" ? 2 : 1;

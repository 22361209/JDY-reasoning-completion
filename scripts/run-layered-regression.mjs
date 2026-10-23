#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { RunResources, acquireLayerLease, digest, installRunSignals, releaseRecoveredLayerLease, repoRoot, requireThat, runOwnedProcess, taskRoot } from "./helpers/layered-regression-resources.mjs";
import { closePostgres, startPostgres } from "./helpers/layered-regression-postgres.mjs";
import { loadRegressionManifest } from "./validate-regression-manifest.mjs";
import { regressionArtifactPayloadContainsSecret } from "./helpers/regression-artifact-secret-detection.mjs";

const args = process.argv.slice(2);
const tier = args[0];
if (args.includes("--help") || !tier) {
  console.log("Usage: node scripts/run-regression-tier.mjs fast|db:pilot|db:core [--list]\n       node scripts/run-layered-regression.mjs recover <run-id>\nNo legacy full, browser, shared database or Redis is started by these tiers.");
  process.exit(0);
}
if (tier === "recover") {
  requireThat(args.length === 2, "RECOVERY_REQUIRES_EXACT_RUN_ID");
  const run = RunResources.load(args[1]);
  run.assertOrphan();
  if (run.state.recoveryErrors.length) {
    run.state.recoveryHistory ??= []; run.state.recoveryHistory.push({ at: new Date().toISOString(), errors: run.state.recoveryErrors });
    run.state.recoveryErrors = []; run.save();
  }
  // Conservative recovery never signals an orphan or adopts unsealed output automatically.
  // A live or ambiguous child is surfaced for a deliberate, identity-bound close.
  closePostgres(run);
  run.cleanupFiles();
  try { if (run.state.cleanup === "PASS") releaseRecoveredLayerLease(run); }
  catch (error) { run.state.cleanup = "CLEANUP_PENDING"; run.state.recoveryErrors.push({ code: error.code || "LEASE_CLOSE_FAILED" }); run.save(); }
  const result = run.report({ recoveryOnly: true });
  console.log(JSON.stringify({ runId: result.runId, business: result.business, cleanup: result.cleanup, ok: result.ok, result: path.join(run.root, "result.json") }));
  process.exitCode = result.cleanup === "PASS" ? 0 : 2;
} else {
  requireThat(args.length <= 2 && (!args[1] || args[1] === "--list"), "UNKNOWN_ARGUMENT");
  const { manifest } = await loadRegressionManifest(repoRoot);
  const profile = manifest.layers?.[tier];
  requireThat(profile, "UNKNOWN_LAYER");
  if (args.includes("--list")) { console.log(JSON.stringify({ tier, ...profile }, null, 2)); process.exit(0); }
  const runId = randomUUID();
  const lease = acquireLayerLease(runId);
  try {
  // New work must first surface incomplete runs. Only the small A226 run ledger is inspected.
  let intentions = [];
  try { intentions = readFileSync(path.join(taskRoot, "run-intents.ndjson"), "utf8").trim().split("\n").map(JSON.parse); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const ids = [...new Set(intentions.filter((r) => r.event === "intent").map((r) => r.runId))];
  for (const id of ids) {
    const old = RunResources.load(id);
    requireThat(old.state.cleanup === "PASS", `INCOMPLETE_RUN_${id}`);
  }
  const started = performance.now();
  const run = RunResources.create(tier, runId, lease);
  const cancellation = installRunSignals(run);
  const timing = {};
  let output, privateData, temp, db, processResult;
  let sources, sourceDigest;
  try {
    const manifestBytes = readFileSync(path.join(repoRoot, "config/regression-manifest.json"));
    sources = ["backend/pom.xml", "scripts/backend-test.sh", "scripts/java-env.sh", "scripts/run-layered-regression.mjs", "scripts/run-regression-tier.mjs", "scripts/validate-regression-manifest.mjs", "scripts/helpers/regression-process-tree.mjs", "scripts/helpers/regression-safe-unlink.py",
      "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/layered-regression-postgres.mjs", "scripts/helpers/layered-regression-junit.py", "scripts/helpers/layered-regression-unlink.py",
      ...sourceFiles(path.join(repoRoot, "backend/src"))];
    sourceDigest = () => digest(sources.map((s) => `${s}:${digest(readFileSync(path.join(repoRoot, s)))}`).join("\n"));
    run.state.binding = { head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(),
      manifestSha256: digest(manifestBytes), sourceSha256: sourceDigest(),
      tests: profile.tests };
    run.save();
    output = run.directory("build", "Maven/JUnit outputs; no output in backend/target");
    privateData = run.directory("private", "raw child logs; remove on every known close");
    temp = run.directory("tmp", "Java and native temporary files");
    let databaseEnv = { JDY_DB_URL: "jdbc:postgresql://127.0.0.1:1/a226-no-database", JDY_DB_USERNAME: "unavailable", JDY_DB_PASSWORD: "unavailable" };
    const setupStarted = performance.now();
    if (profile.database) { db = await startPostgres(run, () => cancellation.check()); databaseEnv = db.env; }
    cancellation.check();
    timing.setupMs = Math.round(performance.now() - setupStarted);
    const env = { HOME: process.env.HOME, PATH: process.env.PATH, LANG: "en_US.UTF-8", TMPDIR: run.path(temp),
      ...databaseEnv, JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: "1",
      // Maven's shell launcher word-splits MAVEN_OPTS; this relative path has no spaces.
      MAVEN_OPTS: `-Djava.io.tmpdir=../verification/runs/A226/${run.state.runId}/tmp` };
    const fd = openSync(path.join(run.path(privateData), "maven.log"), "wx", 0o600);
    const executionStarted = performance.now();
    try {
      processResult = await runOwnedProcess(run, "bash", ["scripts/backend-test.sh", "-o", "--no-transfer-progress",
        `-Djdy.build.directory=${run.path(output)}`, `-Djava.io.tmpdir=${run.path(temp)}`,
        "-DtrimStackTrace=false", "-Dsurefire.skipAfterFailureCount=1", `-Dtest=${profile.tests.join(",")}`, "test"],
      { env, timeoutMs: profile.timeoutMs, log: fd });
    } finally { closeSync(fd); }
    timing.executionMs = Math.round(performance.now() - executionStarted);
    run.state.processOutcome = processResult; run.save();
    let receipt;
    try { receipt = JSON.parse(execFileSync("/usr/bin/python3", ["-I", "-S", path.join(repoRoot, "scripts/helpers/layered-regression-junit.py"), path.join(run.path(output), "surefire-reports")], { encoding: "utf8" })); }
    catch (error) { run.firstError("JUNIT_RECEIPT_INVALID", { exitCode: processResult.code, signal: processResult.signal }); throw error; }
    if (processResult.code !== 0) {
      const raw = readFileSync(path.join(run.path(privateData), "maven.log"), "utf8");
      let diagnostic = raw.split(/\r?\n/).find((line) => /Could not find or load main class|^\[ERROR\] Failed to execute goal|^\[ERROR\] .*\.java:\[|^Caused by:/.test(line)) || "No JUnit failure was produced; see process outcome";
      for (const secret of [db?.password].filter(Boolean)) diagnostic = diagnostic.replaceAll(secret, "[REDACTED]");
      diagnostic = diagnostic.replaceAll(repoRoot, "<workspace>").slice(0, 700);
      run.state.diagnostic = regressionArtifactPayloadContainsSecret(diagnostic) ? "DIAGNOSTIC_WITHHELD" : diagnostic;
    }
    run.state.assertions = receipt; run.save();
    if (receipt.firstFailure) run.firstError("JUNIT_FAILURE", receipt.firstFailure);
    requireThat(sourceDigest() === run.state.binding.sourceSha256
      && digest(readFileSync(path.join(repoRoot, "config/regression-manifest.json"))) === run.state.binding.manifestSha256, "EXECUTION_SOURCE_CHANGED");
    run.state.binding.unchangedAfterExecution = true; run.save();
    if (receipt.firstFailure) run.firstError("JUNIT_FAILURE", receipt.firstFailure);
    else if (processResult.timedOut) run.firstError("TIMEOUT");
    else if (processResult.interrupted) run.firstError("INTERRUPTED", { signal: processResult.interrupted });
    else if (processResult.code !== 0 || processResult.monitorError) run.firstError("BUILD_OR_RUNNER_FAILURE", { exitCode: processResult.code });
    else {
      cancellation.check();
      requireThat(receipt.executed > 0 && receipt.passed === receipt.executed, "MISSING_OR_SKIPPED_ASSERTIONS");
      for (const selection of profile.tests) {
        const [cls, method] = selection.split("#");
        requireThat(receipt.tests.some((t) => t.class.endsWith(`.${cls}`) && (!method || t.method === method)), "SELECTED_TEST_NOT_EXECUTED");
      }
      run.state.business = "PASS"; run.save();
    }
  } catch (error) { run.firstError(typeof error.code === "string" ? error.code : "SETUP_OR_RECEIPT_FAILURE"); }
  finally {
    const cleanupStarted = performance.now();
    closePostgres(run);
    for (const r of [output, privateData, temp].filter(Boolean)) {
      try { run.seal(r); }
      catch (error) { run.state.recoveryErrors.push({ code: error.code || "SEAL_FAILED", resource: r.relative }); run.save(); }
    }
    run.cleanupFiles();
    try { lease.release(); run.state.lease.status = "RELEASED"; run.save(); }
    catch (error) { run.state.recoveryErrors.push({ code: error.code || "LEASE_CLOSE_FAILED" }); run.save(); }
    if (run.state.recoveryErrors.length) { run.state.cleanup = "CLEANUP_PENDING"; run.save(); }
    timing.cleanupMs = Math.round(performance.now() - cleanupStarted); timing.totalMs = Math.round(performance.now() - started);
    const result = run.report({ timing });
    cancellation.close();
    console.log(JSON.stringify({ tier, runId: result.runId, business: result.business, cleanup: result.cleanup,
      firstError: result.firstError, recoveryErrors: result.recoveryErrors, cleanupErrors: result.cleanupErrors,
      passed: result.assertions?.passed ?? 0, executed: result.assertions?.executed ?? 0, timing, ok: result.ok,
      result: path.join(run.root, "result.json") }, null, 2));
    process.exitCode = result.ok ? 0 : result.cleanup === "PASS" ? 1 : 2;
  }
  } finally { lease.release(); }
}
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    const file = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(file) : [path.relative(repoRoot, file)];
  });
}

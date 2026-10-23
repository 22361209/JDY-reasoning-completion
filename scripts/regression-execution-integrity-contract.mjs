#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

import {
  assertRegressionExecutionBaselineSync,
  captureRegressionExecutionBaselineSync,
  consumeRegressionExecutionBaselineCapabilitySync,
  createRegressionExecutionBaselineCapability,
  persistRegressionExecutionBaselineSync,
  readPersistedRegressionExecutionBaselineSync
} from "./helpers/regression-execution-integrity.mjs";

import { RunResources, runOwnedProcess, processSnapshot } from "./helpers/layered-regression-resources.mjs";

// The parent owns fixtures, child identities and exact cleanup, even on failure.
if (process.argv.length === 2) {
  const run = RunResources.create("contract-execution-integrity");
  const fixtures = run.directory("fixtures", "small synthetic Git workspaces and baseline capabilities");
  const outputs = run.directory("outputs", "bounded worker output removed after assertions");
  const rootDir = path.resolve(import.meta.dirname, "..");
  const binding = () => Object.fromEntries(["scripts/regression-execution-integrity-contract.mjs",
    "scripts/helpers/regression-execution-integrity.mjs"].map(file => [file,
    createHash("sha256").update(readFileSync(path.join(rootDir, file))).digest("hex")]));
  run.state.binding = binding(); run.save();
  let checks = null, outcome;
  try {
    const log = path.join(run.path(outputs), "worker.log"), fd = openSync(log, "wx", 0o600);
    try { outcome = await runOwnedProcess(run, process.execPath, [import.meta.filename, "--owned-worker", run.state.runId],
      { env: { PATH: "/usr/bin:/bin" }, log: fd, timeoutMs: 60000 }); }
    finally { closeSync(fd); }
    const output = readFileSync(log, "utf8");
    assert.equal(outcome.interrupted, null); assert.equal(outcome.signal, null);
    assert.equal(outcome.monitorError, null); assert.equal(outcome.timedOut, false); assert.notEqual(outcome.spawnError, true);
    assert.equal(outcome.code, 0, output.slice(-6000));
    checks = JSON.parse(output); assert.equal(checks.ok, true); assert.deepEqual(binding(), run.state.binding);
    run.state.business = "PASS";
  } catch (error) { run.firstError("EXECUTION_INTEGRITY_CONTRACT_ASSERTION", { message: error.message }); }
  finally {
    for (const resource of [fixtures, outputs]) {
      try { if (resource.status === "CREATED") run.seal(resource); }
      catch (error) { run.state.cleanupErrors.push({ code: error.code || "SEAL_FAILED" }); run.save(); }
    }
    run.cleanupFiles();
    const result = run.report({ checks, outcome, servicesContacted: 0, testsExecutedInFull: 0 });
    console.log(JSON.stringify({ ok: result.ok, runId: result.runId, business: result.business, cleanup: result.cleanup,
      firstError: result.firstError, cleanupErrors: result.cleanupErrors, checks, result: path.join(run.root, "result.json") }, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
}
assert.equal(process.argv.length, 4); assert.equal(process.argv[2], "--owned-worker");
const ownerRun = RunResources.load(process.argv[3]);
assert.equal(process.ppid, ownerRun.state.parent.pid);
assert(processSnapshot().some(p => p.pid === ownerRun.state.parent.pid && p.lstart === ownerRun.state.parent.lstart));
const fixtures = ownerRun.state.resources.find(r => r.kind === "tree" && r.relative === "fixtures" && r.status === "CREATED");
assert(fixtures);
const contractRoot = ownerRun.path(fixtures);
const workspace = path.join(contractRoot, "workspace");
mkdirSync(workspace, { mode: 0o700 });
const lockDir = path.join(contractRoot, "lock");
const secretDir = path.join(lockDir, "private");
const scriptPath = path.join(workspace, "script.mjs");
const helperPath = path.join(workspace, "helper.mjs");
const fsmonitorHook = path.join(contractRoot, "fsmonitor-hook.sh");
const fsmonitorMarker = path.join(contractRoot, "fsmonitor-invoked");

{
  writeFileSync(scriptPath, "export const value = 1;\n", { mode: 0o644 });
  writeFileSync(helperPath, "export const helper = true;\n", { mode: 0o644 });
  git(["init", "-q"]);
  git(["add", "--", "script.mjs", "helper.mjs"]);
  git([
    "-c", "user.name=A174 Contract",
    "-c", "user.email=a174@example.invalid",
    "commit", "-qm", "baseline"
  ]);
  writeFileSync(fsmonitorHook, `#!/bin/sh\n: > ${JSON.stringify(fsmonitorMarker)}\n`, { mode: 0o700 });
  git(["config", "core.fsmonitor", fsmonitorHook]);
  assert.throws(
    () => captureRegressionExecutionBaselineSync({ rootDir: workspace, strictClean: true }),
    /executable setting: core\.fsmonitor/
  );
  assert.equal(exists(fsmonitorMarker), false,
    "execution integrity must reject local fsmonitor before Git can execute it");
  git(["config", "--unset", "core.fsmonitor"]);

  const worktreeContract = checkWorktreeConfiguration();

  const baseline = captureRegressionExecutionBaselineSync({
    rootDir: workspace,
    strictClean: true
  });
  assert.equal(baseline.entries.length, 2);
  assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline });
  const untrackedScriptsDir = path.join(workspace, "scripts");
  mkdirSync(untrackedScriptsDir, { mode: 0o700 });
  writeFileSync(path.join(untrackedScriptsDir, "untracked-regression.mjs"), "export default true;\n");
  assert.throws(
    () => assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }),
    /execution source is not tracked/
  );
  rmSync(untrackedScriptsDir, { recursive: true, force: true });
  assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline });

  mkdirSync(lockDir, { mode: 0o700 });
  mkdirSync(secretDir, { mode: 0o700 });
  chmodSync(lockDir, 0o700);
  chmodSync(secretDir, 0o700);
  const reference = persistRegressionExecutionBaselineSync({
    lockDir,
    baseline,
    runId: "a".repeat(32),
    rootDir: workspace
  });
  const persisted = readPersistedRegressionExecutionBaselineSync({
    lockDir,
    reference,
    rootDir: workspace,
    expectedRunId: "a".repeat(32)
  });
  assert.equal(persisted.rootDigest, baseline.rootDigest);
  assert.equal(reference.runId, "a".repeat(32));
  assert.throws(
    () => readPersistedRegressionExecutionBaselineSync({
      lockDir,
      reference,
      rootDir: workspace,
      expectedRunId: "b".repeat(32)
    }),
    /reference is invalid/
  );

  const capability = createRegressionExecutionBaselineCapability({
    secretDir,
    baseline,
    rootDir: workspace
  });
  try {
    const consumed = consumeRegressionExecutionBaselineCapabilitySync(
      capability.descriptor,
      workspace
    );
    assert.equal(consumed.rootDigest, baseline.rootDigest);
  } finally {
    closeSync(capability.descriptor);
  }

  writeFileSync(scriptPath, "export const value = 2;\n");
  assert.throws(
    () => assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }),
    /tracked execution file drifted/
  );
  writeFileSync(scriptPath, "export const value = 1;\n");
  assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline });

  const backupPath = path.join(workspace, "script.backup");
  renameSync(scriptPath, backupPath);
  linkSync(backupPath, scriptPath);
  assert.throws(
    () => assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }),
    /not one owned regular inode|drifted/
  );
  unlinkSync(scriptPath);
  renameSync(backupPath, scriptPath);
  assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline });

  const extraPath = path.join(workspace, "extra.mjs");
  writeFileSync(extraPath, "export const extra = true;\n");
  assert.throws(
    () => captureRegressionExecutionBaselineSync({ rootDir: workspace, strictClean: true }),
    /requires one clean/
  );
  git(["add", "--", "extra.mjs"]);
  assert.throws(
    () => assertRegressionExecutionBaselineSync({ rootDir: workspace, baseline }),
    /roster changed/
  );

  console.log(JSON.stringify({
    ok: true,
    strictCleanCaptured: true,
    localFsmonitorRejectedBeforeExecution: true,
    ...worktreeContract,
    untrackedExecutionSourceRejected: true,
    persistedBaselineVerified: true,
    persistedRunOwnershipVerified: true,
    unlinkedCapabilityConsumed: true,
    contentDriftRejected: true,
    hardlinkReplacementRejected: true,
    rosterDriftRejected: true
  }));
} // The registered parent seals and deletes this exact fixture tree.


function git(args, directory = workspace) {
  return execFileSync("/usr/bin/git", ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-C", directory, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
}

function checkWorktreeConfiguration() {
  const linked = path.join(contractRoot, "linked-worktree");
  const verify = (directory) => {
    const baseline = captureRegressionExecutionBaselineSync({ rootDir: directory, strictClean: true });
    assert.equal(baseline.entries.length, 2);
    assertRegressionExecutionBaselineSync({ rootDir: directory, baseline });
    return baseline;
  };
  verify(workspace);
  git(["config", "extensions.worktreeConfig", "false"]);
  verify(workspace);
  git(["config", "extensions.worktreeConfig", "true"]);
  git(["worktree", "add", "-q", "--detach", linked, "HEAD"]);
  git(["config", "--worktree", "codex.localEnvironmentConfigPath", "main-environment"], workspace);
  git(["config", "--worktree", "codex.localEnvironmentConfigPath", "linked-environment"], linked);
  verify(workspace);
  const linkedBaseline = verify(linked);
  const unsafe = [
    ["include.path", path.join(contractRoot, "missing-include")],
    ["includeIf.gitdir:/**.path", path.join(contractRoot, "missing-include")],
    ["core.fsmonitor", fsmonitorHook],
    ["core.hooksPath", contractRoot],
    ["core.worktree", workspace],
    ["filter.fixture.clean", fsmonitorHook],
    ["filter.fixture.smudge", fsmonitorHook],
    ["filter.fixture.process", fsmonitorHook],
    ["filter.fixture.required", "true"],
    ["diff.fixture.command", fsmonitorHook],
    ["diff.fixture.textconv", fsmonitorHook],
    ["submodule.fixture.update", `!${fsmonitorHook}`]
  ];
  let rejectedSettings = 0;
  for (const scope of ["--local", "--worktree"]) {
    // Use a fixed file so a hostile core.worktree value cannot redirect cleanup.
    const configFile = git(["rev-parse", "--path-format=absolute", "--git-path",
      scope === "--local" ? "config" : "config.worktree"], linked).trim();
    for (const [key, value] of unsafe) {
      git(["config", "--file", configFile, key, value]);
      try {
        const expected = scope === "--local" ? /local Git configuration contains an executable setting/
          : /worktree Git configuration contains an executable setting/;
        assert.throws(() => captureRegressionExecutionBaselineSync({ rootDir: linked }), expected);
        assert.throws(() => assertRegressionExecutionBaselineSync({ rootDir: linked, baseline: linkedBaseline }), expected);
        assert.equal(exists(fsmonitorMarker), false, `${scope} ${key} must not execute`);
        rejectedSettings++;
      } finally {
        git(["config", "--file", configFile, "--unset-all", key]);
      }
    }
  }
  for (const scope of ["--local", "--worktree"]) {
    for (const operation of ["capture", "verification"]) {
      let changed = false;
      const changingExec = (file, args, options) => {
        const value = execFileSync(file, args, options);
        if (!changed && args.includes("config") && args.includes(scope)) {
          changed = true;
          git(["config", scope, "codex.driftFixture", operation], linked);
        }
        return value;
      };
      try {
        assert.throws(() => operation === "capture"
          ? captureRegressionExecutionBaselineSync({ rootDir: linked, execFileSync: changingExec })
          : assertRegressionExecutionBaselineSync({ rootDir: linked, baseline: linkedBaseline, execFileSync: changingExec }),
        /local Git configuration changed during baseline/);
        assert.equal(changed, true);
      } finally {
        git(["config", scope, "--unset-all", "codex.driftFixture"], linked);
      }
    }
  }
  verify(linked);
  git(["worktree", "remove", linked]);
  git(["config", "--unset", "extensions.worktreeConfig"]);
  verify(workspace);
  return {
    ordinaryAndDisabledExtensionVerified: true,
    mainAndLinkedWorktreeVerified: true,
    unsafeGitScopeSettingsRejected: rejectedSettings,
    captureAndVerificationScopeDriftRejected: 4
  };
}

function exists(file) {
  try {
    return Boolean(execFileSync("/usr/bin/test", ["-e", file], { stdio: "ignore" }) ?? true);
  } catch {
    return false;
  }
}

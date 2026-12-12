import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

// Exercise the same functions as the budget contracts without writing fixtures to the repository.
const source = await readFile(new URL("../docs-governance-check.mjs", import.meta.url), "utf8");
const start = source.indexOf("function linkDigest(");
const end = source.indexOf("async function checkTopLevelNumbering()");
assert(start > 0 && end > start);
const checks = new vm.Script(source.slice(start, end));
const file = "docs/plans/assets/a224-example/evidence.md";
const digest = createHash("sha256").update(JSON.stringify([JSON.stringify([file, 1, "old.md"])])).digest("hex");

function fixture(files, currentOnly = true) {
  const errors = [];
  const context = vm.createContext({
    path, createHash, errors, currentOnly, knownA224Digest: digest,
    rootDir: "/project", docsDir: "/project/docs",
    console: { error: () => {} },
    readFile: async (name) => files[path.relative("/project", name)],
    access: async (name) => {
      throw Object.assign(new Error(name), { code: name.endsWith("denied.md") ? "EACCES" : "ENOENT" });
    }
  });
  checks.runInContext(context);
  context.markdownFiles = async () => Object.keys(files).map((name) => path.join("/project", name));
  return context;
}

test("only current mode separates the exact historical failure", async () => {
  const files = { [file]: "[old](old.md)" };
  const strict = fixture(files, false);
  await strict.checkCurrentLinks();
  assert.deepEqual(strict.errors, [file + ":1 links to missing old.md"]);
  const current = fixture(files);
  assert.equal((await current.checkCurrentLinks()).historicalMissingLinks, 1);
  assert.deepEqual(current.errors, []);
});

test("changed, moved, additional and duplicate historical links still fail", async () => {
  for (const text of ["[x](new.md)", "\n[x](old.md)", "[x](old.md) [x](new.md)", "[x](old.md) [x](old.md)"]) {
    const c = fixture({ [file]: text });
    await c.checkCurrentLinks();
    assert(c.errors.length > 0, text);
  }
});

test("new evidence, current references to evidence, and the archive index remain checked", async () => {
  for (const name of ["docs/plans/assets/a224-new/example.md", "docs/README.md", "docs/archive/README.md"]) {
    const c = fixture({ [file]: "[old](old.md)", [name]: "[x](plans/assets/missing.md)" });
    await c.checkCurrentLinks();
    assert(c.errors.some((issue) => issue.startsWith(name + ":1 ")), name);
  }
  await assert.rejects(fixture({ [file]: "[x](denied.md)" }).checkCurrentLinks(), { code: "EACCES" });
});

test("zero commits and record-and-return are valid without granting extra authorizations", async () => {
  const coordinate = "taskKind: governance\nroadmapItemIds: []\nroadmapGateId: null";
  const snapshot = `---\n${coordinate}\n---\nREVIEW Test task`;
  for (const [commits, policy, allowed] of [
    ["0", "record-and-return", true], ["1", "record-and-stop", true],
    ["", "record-and-return", false], ["-1", "record-and-return", false],
    ["11", "record-and-return", false], ["0", "record-and-package", false],
    ["1", "unknown", false]
  ]) {
    const task = `---
${coordinate}
taskState: in_progress
taskId: REVIEW
title: Test task
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: ${commits}
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: ${policy}
---
## 目标
JDY
## 允许路径
## 明确不做
## 验收
停止条件`;
    const c = fixture({ "docs/09-交接清单.md": snapshot, "docs/12-当前批次验收清单.md": task });
    assert.equal(await c.checkTaskAndSnapshot(), "active");
    assert.equal(c.errors.length === 0, allowed, JSON.stringify({ commits, policy, errors: c.errors }));
  }
});

test("the retired driver is reported separately only in its exact historical plan", async () => {
  const plan = "docs/plans/a224-full-preparation.md";
  const original = await readFile(new URL("../../" + plan, import.meta.url), "utf8");
  const current = fixture({ [plan]: original });
  assert.equal((await current.checkCurrentLinks()).retiredReferences, 1);
  const isDriver = error => error.endsWith("regression-manual-password-step.mjs");
  assert(!current.errors.some(isDriver));
  for (const check of [fixture({ [plan]: original }, false), fixture({ [plan]: original + "\n" }),
    fixture({ "docs/plans/other.md": original })]) {
    assert.equal((await check.checkCurrentLinks()).retiredReferences, 0);
    assert(check.errors.some(isDriver));
  }
});

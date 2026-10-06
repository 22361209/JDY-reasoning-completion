import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = '/Users/linzhenyue/Projects/JDY 推理补完';
const source = await readFile(path.join(root, "scripts/docs-governance-check.mjs"), "utf8");
const baseline = process.argv.slice(2).join(" ") === "--baseline";
assert(process.argv.length === 2 || baseline, "Only the explicit baseline mode is supported");
const helperStart = source.indexOf("function parseFrontmatter(source, label) {");
const helperEnd = source.indexOf("\nasync function checkCurrentLinks()", helperStart);
const taskStart = source.indexOf("async function checkTaskAndSnapshot() {");
const taskEnd = source.indexOf("\nasync function checkTopLevelNumbering()", taskStart);
assert(helperStart >= 0 && helperEnd > helperStart && taskStart > helperEnd && taskEnd > taskStart);
assert.equal(source.split("async function checkTaskAndSnapshot() {").length, 2);
const actualFunctions = source.slice(helperStart, helperEnd) + "\n" + source.slice(taskStart, taskEnd);
const second = await readFile(path.join(root, "docs/archive/2026-10-07-A220-第二全量前冻结-任务包.md"), "utf8");
const approved = {
  taskId: "A220",
  maxFullGateRuns: "3",
  fullGateAuthorization: "user_authorized_20261007_a220_third_full",
  secondFullGateAuthorization: "user_authorized_20261007_a220_second_full",
  secondFullGateRunId: "5c16e44b2f09466f99f10de69cb26e61",
  secondFullGateExecutedScripts: "98",
  secondFullGateSummarySha256: "8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d",
  thirdFullGateRepairScope: "a220-r12-a112-owned-fixture-and-response",
  thirdFullGateNonRepeat: "no_fourth_full_without_new_authorization",
  fullGateRunsUsedBefore: "2",
  fullGateTotalScripts: "172",
  fullGateCommand: "node scripts/run-regression-tier.mjs full",
};
function setField(document, key, value) {
  const match = document.match(/^---\n([\s\S]*?)\n---\n/);
  assert(match);
  let header = match[1];
  const row = new RegExp(`^${key}:.*$`, "m");
  if (value === null) header = header.replace(row, "");
  else if (row.test(header)) header = header.replace(row, `${key}: ${value}`);
  else header += `\n${key}: ${value}`;
  return document.replace(match[0], `---\n${header}\n---\n`);
}
function thirdFixture() {
  let task = second;
  for (const [key, value] of Object.entries(approved)) task = setField(task, key, value);
  return task + "\n## 本次明确第三轮合同\n\n" + Object.entries(approved).map(([k,v]) => `${k}=${v}`).join("\n") + "\n";
}
async function evaluate(task) {
  const errors = [], reads = [];
  const snapshot = "---\ntaskKind: governance\nroadmapItemIds: []\nroadmapGateId: null\n---\nA220 读取、录单、审核岗位权限\n";
  const context = vm.createContext({
    path, docsDir: "/virtual-docs", errors,
    expect(condition, message) { if (!condition) errors.push(message); },
    async readFile(name, encoding) {
      assert.equal(encoding, "utf8"); reads.push(name);
      if (name === "/virtual-docs/12-当前批次验收清单.md") return task;
      if (name === "/virtual-docs/09-交接清单.md") return snapshot;
      throw new Error("Unexpected document read");
    },
  });
  new vm.Script(actualFunctions + "\nglobalThis.invoke = checkTaskAndSnapshot;").runInContext(context, { timeout: 1000 });
  assert.equal(await context.invoke(), "active");
  assert.equal(reads.length, 2);
  return errors;
}
const checks = [];
async function accept(name, task) {
  assert.deepEqual(await evaluate(task), [], name); checks.push({ name, passed: true });
}
async function refuse(name, task, reason) {
  const errors = await evaluate(task);
  assert(errors.some(e => e.includes(reason)), `${name}: expected ${reason}; actual ${errors.join("; ")}`);
  checks.push({ name, passed: true });
}

const errors = await evaluate(setField(thirdFixture(), "firstFullGateRunId", "a".repeat(32)) + "\n首轮 full 预检未执行脚本\n");
assert.deepEqual(errors, []);
const gap={ok:false,kind:"current R13 initial branch permits old preflight exception with wrong first full binding",actualCheckerAccepted:true,sourceSha256:createHash("sha256").update(source).digest("hex"),businessOrRuntimeCalls:0,standardFullRuns:0};
await writeFile(path.join(root,"verification/a220-r13/first-binding-gap.json"),JSON.stringify(gap,null,2)+"\n",{flag:"wx"});
console.log(JSON.stringify(gap));

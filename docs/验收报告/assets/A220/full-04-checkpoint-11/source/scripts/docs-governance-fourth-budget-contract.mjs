import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
  firstFullGateRunId: "feed1155f5d743b3abf9b5a45310daaa",
  firstFullGateExecutedScripts: "51",
  firstFullGateSummarySha256: "7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038",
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
const approvedFourth = {
  "taskId": "A220",
  "maxFullGateRuns": "4",
  "maxCommits": "11",
  "fullGateAuthorization": "user_authorized_20261007_a220_fourth_full",
  "commitBudgetAuthorization": "user_authorized_20261007_a220_terminal_commit_11",
  "firstFullGateRunId": "feed1155f5d743b3abf9b5a45310daaa",
  "firstFullGateExecutedScripts": "51",
  "firstFullGateSummarySha256": "7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038",
  "secondFullGateAuthorization": "user_authorized_20261007_a220_second_full",
  "secondFullGateRunId": "5c16e44b2f09466f99f10de69cb26e61",
  "secondFullGateExecutedScripts": "98",
  "secondFullGateSummarySha256": "8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d",
  "thirdFullGateAuthorization": "user_authorized_20261007_a220_third_full",
  "thirdFullGateRunId": "fc122319306d4a38a772893b066425ed",
  "thirdFullGateExecutedScripts": "101",
  "thirdFullGateSummarySha256": "e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9",
  "fourthFullGateRepairScope": "a220-r14-a115-owned-column-contract",
  "fourthFullGateRepairCommit": "d510a7b7258c17646e317f6047ab567f2d1af0f3",
  "fourthFullGateRepairSourceSha256": "dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca",
  "fourthFullGateNonRepeat": "no_fifth_full_without_new_authorization",
  "extraTerminalCommitNonRepeat": "no_twelfth_main_commit_without_new_authorization",
  "mainCommitsUsedBefore": "10",
  "mainExtraCommitPurpose": "terminal_acceptance_or_failure_checkpoint_only",
  "fullGateRunsUsedBefore": "3",
  "fullGateTotalScripts": "172",
  "fullGateCommand": "node scripts/run-regression-tier.mjs full"
};
function fourthFixture() {
  let task = thirdFixture();
  for (const [key, value] of Object.entries(approvedFourth)) task = setField(task, key, value);
  return task + "\n## 本次第四轮精确合同\n\n" + Object.entries(approvedFourth).map(([k,v]) => k + "=" + v).join("\n") + "\n";
}
function changeFourthBody(task, transform) {
  const marker = "\n## 本次第四轮精确合同\n";
  assert.equal(task.split(marker).length, 2);
  const at = task.indexOf(marker) + marker.length;
  return task.slice(0, at) + transform(task.slice(at));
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
const resultDir = path.join(root, "verification/a220-r15");
await mkdir(resultDir, { recursive: true });
try {
  await accept("existing second-full contract remains accepted", second);
  if (baseline) {
    await accept("existing exact third full remains accepted before change", thirdFixture());
    await refuse("exact authorized fourth still refused before change", fourthFixture(), "maxFullGateRuns must be an integer in 0..2");
    await refuse("eleventh commit still refused before change", setField(second, "maxCommits", "11"), "maxCommits must be an integer in 1..10");
  } else {
    for (const value of ["0", "1"]) await accept(`existing finite ${value} remains accepted`, setField(second, "maxFullGateRuns", value));
    await accept("exact authorized A220 third full accepted", thirdFixture());
    for (const key of Object.keys(approved)) {
      if (["taskId", "maxFullGateRuns"].includes(key)) continue;
      await refuse(`third contract missing ${key}`, setField(thirdFixture(), key, null), `third full ${key}`);
      const expected = approved[key];
      const withoutBody = thirdFixture().replace(`\n${key}=${expected}\n`, "\n");
      await refuse(`third contract body missing ${key}`, withoutBody, `third full body ${key}`);
    }
    await refuse("another task cannot inherit A220 third authorization", setField(thirdFixture(), "taskId", "A221"), "third full taskId");
    await refuse("second authorization cannot stand in for third", setField(thirdFixture(), "fullGateAuthorization", approved.secondFullGateAuthorization), "third full fullGateAuthorization");
    await refuse("different second run refused", setField(thirdFixture(), "secondFullGateRunId", "a".repeat(32)), "third full secondFullGateRunId");
    await refuse("different executed count refused", setField(thirdFixture(), "secondFullGateExecutedScripts", "97"), "third full secondFullGateExecutedScripts");
    await refuse("different second summary refused", setField(thirdFixture(), "secondFullGateSummarySha256", "a".repeat(64)), "third full secondFullGateSummarySha256");
    await refuse("different repair scope refused", setField(thirdFixture(), "thirdFullGateRepairScope", "unrelated-repair"), "third full thirdFullGateRepairScope");
    await refuse("missing used-two binding refused", setField(thirdFixture(), "fullGateRunsUsedBefore", "1"), "third full fullGateRunsUsedBefore");
    await refuse("partial total refused", setField(thirdFixture(), "fullGateTotalScripts", "98"), "third full fullGateTotalScripts");
    await refuse("selected command refused", setField(thirdFixture(), "fullGateCommand", approved.fullGateCommand + " --only scripts/a112-table-core-scroll-regression.mjs"), "third full fullGateCommand");
    await refuse("automatic continue refused", setField(thirdFixture(), "fullGateCommand", approved.fullGateCommand + " --continue-on-failure"), "third full fullGateCommand");
    await refuse("automatic fourth refused", setField(thirdFixture(), "thirdFullGateNonRepeat", "allow-fourth"), "third full thirdFullGateNonRepeat");
    await refuse("old third fields cannot authorize fourth", setField(thirdFixture(), "maxFullGateRuns", "4"), "fourth full fullGateAuthorization");
    await refuse("noncanonical third budget refused", setField(thirdFixture(), "maxFullGateRuns", "03"), "maxFullGateRuns must be an integer in 0..2");
    await refuse("body suffix cannot substitute exact command", thirdFixture().replace(`\nfullGateCommand=${approved.fullGateCommand}\n`, `\nfullGateCommand=${approved.fullGateCommand} --only fake\n`), "third full body fullGateCommand");
    await refuse("first full binding still required with third", setField(thirdFixture(), "firstFullGateRunId", "a".repeat(32)), "runId/executed/scope/non-repeat contract");
    await refuse("third full cannot reuse first-preflight shortcut", setField(thirdFixture(), "firstFullGateRunId", "a".repeat(32)) + "\n首轮 full 预检未执行脚本\n", "third full firstFullGateRunId");
    await accept("existing second first-preflight exception remains accepted", setField(second, "firstFullGateRunId", "a".repeat(32)) + "\n首轮 full 预检未执行脚本\n");
    await refuse("third body must identify its task", thirdFixture().replace("\ntaskId=A220\n", "\n"), "third full body taskId");
    await refuse("third body must identify its literal budget", thirdFixture().replace("\nmaxFullGateRuns=3\n", "\n"), "third full body maxFullGateRuns");
    await refuse("general task headings remain required with third", thirdFixture().replace(/^## 明确不做.*$/gm, ""), "active task must contain ## 明确不做");
    await refuse("general snapshot identity remains required with third", setField(thirdFixture(), "title", "unrecorded title"), "current snapshot must name the active task");
    await refuse("original second repair scope still required", setField(thirdFixture(), "secondFullGateRepairScope", "wrong-repair"), "structured repair scope");
    await refuse("original second nonrepeat still required", setField(thirdFixture(), "secondFullGateNonRepeat", "allow-third"), "no-third-full contract");
    await refuse("original second authorization required", setField(second, "fullGateAuthorization", null), "explicit recorded user authorization");
    let unlimited = setField(second, "maxFullGateRuns", "unbounded") + "\n自主调整 full 门禁配额\n";
    await accept("existing explicitly recorded unbounded branch unchanged", unlimited);
    await refuse("existing unbounded scope requirement unchanged", unlimited.replace("自主调整 full 门禁配额", ""), "recorded autonomous full-gate scope");
    await refuse("existing unbounded authorization requirement unchanged", setField(unlimited, "fullGateAuthorization", null), "explicit recorded user authorization");
    await accept("exact authorized fourth and eleventh terminal commit accepted", fourthFixture());
    for (const [key, value] of Object.entries(approvedFourth)) {
      await refuse("fourth front missing " + key, setField(fourthFixture(), key, null), "fourth full " + key);
      await refuse("fourth front wrong " + key, setField(fourthFixture(), key, "wrong-value"), "fourth full " + key);
      const withoutBody = changeFourthBody(fourthFixture(), body => body.replace("\n" + key + "=" + value + "\n", "\n"));
      await refuse("fourth body missing " + key, withoutBody, "fourth full body " + key);
    }
    await refuse("different task cannot inherit fourth and eleventh", setField(fourthFixture(), "taskId", "A221"), "fourth full taskId");
    await refuse("fourth without eleventh pair refused", setField(fourthFixture(), "maxCommits", "10"), "fourth full maxCommits");
    await refuse("eleventh without fourth pair refused", setField(fourthFixture(), "maxFullGateRuns", "1"), "fourth full maxFullGateRuns");
    await refuse("unrelated eleventh commit refused", setField(setField(second, "taskId", "A221"), "maxCommits", "11"), "fourth full taskId");
    await refuse("fifth finite budget refused", setField(fourthFixture(), "maxFullGateRuns", "5"), "maxFullGateRuns must be an integer in 0..2");
    await refuse("twelfth commit refused", setField(fourthFixture(), "maxCommits", "12"), "maxCommits must be an integer in 1..10");
    await refuse("noncanonical fourth refused", setField(fourthFixture(), "maxFullGateRuns", "04"), "fourth full maxFullGateRuns");
    await refuse("noncanonical eleventh refused", setField(fourthFixture(), "maxCommits", "011"), "fourth full maxCommits");
    await refuse("selected fourth command refused", setField(fourthFixture(), "fullGateCommand", approvedFourth.fullGateCommand + " --only fake"), "fourth full fullGateCommand");
    await refuse("continuation fourth command refused", setField(fourthFixture(), "fullGateCommand", approvedFourth.fullGateCommand + " --continue-on-failure"), "fourth full fullGateCommand");
    await refuse("fourth cannot reuse first-preflight history shortcut", setField(fourthFixture(), "firstFullGateRunId", "a".repeat(32)) + "\n首轮 full 预检未执行脚本\n", "fourth full firstFullGateRunId");
    await refuse("wrong repair SHA refused", setField(fourthFixture(), "fourthFullGateRepairSourceSha256", "a".repeat(64)), "fourth full fourthFullGateRepairSourceSha256");
    await refuse("wrong final commit purpose refused", setField(fourthFixture(), "mainExtraCommitPurpose", "implementation"), "fourth full mainExtraCommitPurpose");
    await refuse("fourth contract section required", fourthFixture().replace("## 本次第四轮精确合同", "## 无效章节"), "fourth full body section");
    await refuse("fourth contract section unique", fourthFixture() + "\n## 本次第四轮精确合同\n", "fourth full body section");
    await refuse("duplicate active budget line refused", changeFourthBody(fourthFixture(), body => body + "maxFullGateRuns=4\n"), "fourth full body line count");
    await refuse("conflicting active budget line refused", changeFourthBody(fourthFixture(), body => body + "maxFullGateRuns=5\n"), "fourth full body line count");
    await refuse("header-only historical body fields cannot substitute current block", changeFourthBody(fourthFixture(), () => "\n"), "fourth full body taskId");
    await refuse("general headings still required with fourth", fourthFixture().replace(/^## 明确不做.*$/gm, ""), "active task must contain ## 明确不做");
    await refuse("general snapshot identity still required with fourth", setField(fourthFixture(), "title", "wrong-title"), "current snapshot must name the active task");

  }
  const result = { ok: true, baselineOnly: baseline, sourceSha256: createHash("sha256").update(source).digest("hex"), checks, count: checks.length, actualFunctionExercised: "checkTaskAndSnapshot", documentReadStubs: 2, businessOrRuntimeCalls: 0, standardFullRuns: 0 };
  await writeFile(path.join(resultDir, baseline ? "baseline-cap.json" : "fourth-budget-contract.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ ok: true, baselineOnly: baseline, count: checks.length, sourceSha256: result.sourceSha256 }));
} catch (error) {
  await writeFile(path.join(resultDir, baseline ? "baseline-failure.json" : "contract-failure.json"), JSON.stringify({ ok: false, baselineOnly: baseline, checks, error: error.message }, null, 2) + "\n", { flag: "wx" });
  throw error;
}

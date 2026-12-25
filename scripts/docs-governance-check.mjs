import { createHash } from "node:crypto";
import { access, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = path.join(rootDir, "docs");
const errors = [];
// 2026-12-12: exact multiset of [source, line, target] in 29 frozen A224 documents.
// Only --current reports this set separately. Never exempt an entire evidence folder.
const knownA224Digest = "7f67585776c8d4a487d44b1c288885f8e6947b2d3e090c55a7dceacc311ef4d9";

function linkDigest(links) {
  const rows = links.map((link) => JSON.stringify(link)).sort();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

function expect(condition, message) {
  if (!condition) errors.push(message);
}

async function markdownFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await markdownFiles(filePath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      files.push(filePath);
    }
  }
  return files;
}

function parseFrontmatter(source, label) {
  const match = source.match(/^---\n([\s\S]*?)\n---\n/);
  expect(Boolean(match), `${label} must start with YAML frontmatter`);
  if (!match) return {};
  const values = {};
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    values[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return values;
}

function integerInRange(value, key, minimum, maximum) {
  const parsed = Number(value);
  expect(Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum, `${key} must be an integer in ${minimum}..${maximum}`);
}

function integerOrUnbounded(value, key, minimum, maximum) {
  if (value === "unbounded") return;
  integerInRange(value, key, minimum, maximum);
}

function checkAuthorizedThirdFull(task, taskBody) {
  // This exception records the specific A220 approval; other finite budgets keep the existing cap.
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
  for (const [key, value] of Object.entries(approved)) {
    expect(task[key] === value, `third full ${key} must match the specific recorded A220 approval`);
    const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(new RegExp(`^${key}=${escapedValue}$`, "m").test(taskBody),
      `third full body ${key} must bind the exact approved value`);
  }
}

function checkAuthorizedFourthFull(task, taskBody) {
  // Only the recorded fourth full and eleventh terminal commit are paired exceptions.
  const approved = {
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
  const sections = [...taskBody.matchAll(/^## 本次第四轮精确合同\n/gm)];
  expect(sections.length === 1, "fourth full body section must exist exactly once");
  const section = sections[0];
  const block = section ? taskBody.slice(section.index + section[0].length).split(/\n## /, 1)[0] : "";
  const lines = block.split("\n").filter((line) => line !== "");
  expect(lines.length === Object.keys(approved).length, "fourth full body line count must match the exact paired contract");
  for (const [key, value] of Object.entries(approved)) {
    expect(task[key] === value, "fourth full " + key + " must match the specific recorded A220 approval");
    expect(lines.filter((line) => line === key + "=" + value).length === 1,
      "fourth full body " + key + " must uniquely bind the exact approved value");
  }
}

async function checkCurrentLinks() {
  const frozenLinks = [];
  let retiredReferences = 0;
  const currentFiles = (await markdownFiles(docsDir)).filter((filePath) => (
    filePath === path.join(docsDir, "archive", "README.md")
    || (!filePath.includes(`${path.sep}archive${path.sep}`)
      && !filePath.includes(`${path.sep}验收报告${path.sep}`))
  ));
  const markdownLink = /\[[^\]]*\]\(([^)#]+)(?:#[^)]+)?\)/g;
  for (const filePath of currentFiles) {
    const relative = path.relative(rootDir, filePath).split(path.sep).join("/");
    const source = await readFile(filePath, "utf8");
    for (const [index, line] of source.split("\n").entries()) {
      markdownLink.lastIndex = 0;
      let match;
      while ((match = markdownLink.exec(line))) {
        const target = match[1];
        if (/^(https?:|mailto:|\/)/.test(target)) continue;
        try {
          await access(path.resolve(path.dirname(filePath), target));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          // The signed-off review predates the package rename. Verify each moved source exists.
          if (relative === "docs/plans/erp-product-review-20261212.md"
            && target.startsWith("../../backend/src/main/java/com/jdy/erp/")
            && createHash("sha256").update(source).digest("hex") === "20d5d7354514cf26b55c2ecfb6c34df6d80ce521353cf7d146eb8ce7d8205f6f") {
            await access(path.resolve(path.dirname(filePath), target.replace("/com/jdy/erp/", "/com/bld/erp/")));
            continue;
          }
          // Only the original plan can refer to this retired driver in current mode.
          // Strict mode still reports the missing path. A change anywhere in the
          // source invalidates this compatibility record.
          if (currentOnly && relative === "docs/plans/a224-full-preparation.md"
            && index === 6 && target === "../../scripts/helpers/regression-manual-password-step.mjs"
            && createHash("sha256").update(source).digest("hex") === "c48de26e5db3b95d724de485a192f0ab4cb7591aa46a907009f0354ee116404e") {
            retiredReferences += 1;
            console.error(`[retired] ${relative}:7 -> ${target} (ed5d3700)`);
          } else if (relative.startsWith("docs/plans/assets/a224-")) {
            frozenLinks.push([relative, index + 1, target]);
          } else {
            errors.push(`${relative}:${index + 1} links to missing ${target}`);
          }
        }
      }
    }
  }
  const known = frozenLinks.length > 0 && linkDigest(frozenLinks) === knownA224Digest;
  if (known && currentOnly) {
    console.error(`[historical] A224: ${frozenLinks.length} missing links in ${new Set(frozenLinks.map(([file]) => file)).size} files. Run without --current for details.`);
  } else {
    for (const [file, line, target] of frozenLinks) {
      errors.push(`${file}:${line} links to missing ${target}`);
    }
  }
  return { currentDocCount: currentFiles.length, retiredReferences, historicalMissingLinks: known ? frozenLinks.length : 0 };
}

async function checkTaskAndSnapshot() {
  const taskPath = path.join(docsDir, "12-当前批次验收清单.md");
  const snapshotPath = path.join(docsDir, "09-交接清单.md");
  const [taskSource, snapshotSource] = await Promise.all([readFile(taskPath, "utf8"), readFile(snapshotPath, "utf8")]);
  const task = parseFrontmatter(taskSource, "current task");
  const snapshot = parseFrontmatter(snapshotSource, "current snapshot");
  const taskBody = taskSource.replace(/^---\n[\s\S]*?\n---\n/, "");
  for (const key of ["taskKind", "roadmapItemIds", "roadmapGateId"]) {
    expect(task[key] === snapshot[key], `docs/09 and docs/12 must share ${key}`);
  }
  expect(["roadmap", "governance"].includes(task.taskKind), "taskKind must be roadmap or governance");
  if (task.taskKind === "governance") {
    expect(task.roadmapItemIds === "[]" && task.roadmapGateId === "null", "governance task must use an empty roadmap coordinate");
  } else {
    expect((task.roadmapItemIds !== "[]") !== (task.roadmapGateId !== "null"), "roadmap task must declare exactly one roadmap coordinate");
  }

  if (task.taskState === "idle") {
    expect(task.taskId === "null", "idle task must use taskId: null");
    return "idle";
  }

  expect(task.taskState === "in_progress", "active task must use taskState: in_progress");
  expect(task.taskId && task.taskId !== "null", "active task must declare taskId");
  expect(task.title && task.title !== "无活动任务", "active task must declare a title");
  integerOrUnbounded(task.timeBudgetMinutes, "timeBudgetMinutes", 1, Number.MAX_SAFE_INTEGER);
  const authorizedA226Budget = task.taskId === "A226" && task.goalTokenBudget === "100000000"
    && task.goalTokenAuthorization === "user_authorized_20261023_a226_100m_tokens"
    && taskBody.includes("user_authorized_20261023_a226_100m_tokens");
  integerOrUnbounded(task.goalTokenBudget, "goalTokenBudget", 1, authorizedA226Budget ? 100000000 : 15000000);
  if (task.goalTokenBudget === "unbounded") {
    expect(/^user_authorized_[a-z0-9_-]+$/i.test(task.goalTokenAuthorization || ""),
      "an unbounded Goal token budget requires explicit user authorization");
    expect(taskBody.includes(task.goalTokenAuthorization || "__missing_goal_authorization__"),
      "an unbounded Goal token budget requires its authorization token in the task body");
  }
  if (task.maxCommits === "11" || task.maxFullGateRuns === "4") checkAuthorizedFourthFull(task, taskBody);
  if (!["0", "11"].includes(task.maxCommits)) integerInRange(task.maxCommits, "maxCommits", 1, 10);
  integerInRange(task.maxConcurrentSubagents, "maxConcurrentSubagents", 0, 3);
  integerOrUnbounded(task.maxTotalSubagents, "maxTotalSubagents", 0, Number.MAX_SAFE_INTEGER);
  if (task.maxFullGateRuns !== "4") {
    if (task.maxFullGateRuns === "3") checkAuthorizedThirdFull(task, taskBody);
    else integerOrUnbounded(task.maxFullGateRuns, "maxFullGateRuns", 0, 2);
  }
  if (task.maxFullGateRuns === "unbounded") {
    expect(/^user_authorized_[a-z0-9_-]+$/i.test(task.fullGateAuthorization || ""),
      "an unbounded full gate requires an explicit recorded user authorization");
    expect(taskSource.includes("自主调整 full 门禁配额"),
      "an unbounded full gate requires recorded autonomous full-gate scope");
  } else if (Number(task.maxFullGateRuns) > 1) {
    expect(/^user_authorized_[a-z0-9_-]+$/i.test(task.fullGateAuthorization || ""),
      "a second full gate requires an explicit recorded user authorization");
    const firstFullStoppedBeforeScripts = /首轮 full .*预检.*未执行脚本/.test(taskBody);
    const firstFullRunId = String(task.firstFullGateRunId || "");
    const firstFullExecutedScripts = Number(task.firstFullGateExecutedScripts);
    const firstFullSummarySha256 = String(task.firstFullGateSummarySha256 || "");
    const secondFullRepairScope = String(task.secondFullGateRepairScope || "");
    const escapedRunId = firstFullRunId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedSummarySha = firstFullSummarySha256.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedRepairScope = secondFullRepairScope.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const recordedRepairScope = /^[a-z0-9][a-z0-9_-]{1,126}[a-z0-9]$/i.test(secondFullRepairScope)
      && new RegExp(`\\brepairScope=${escapedRepairScope}(?![0-9A-Za-z_-])`).test(taskBody);
    const authorizedExecutedRetry = /^[0-9a-f]{32}$/.test(firstFullRunId)
      && Number.isInteger(firstFullExecutedScripts)
      && firstFullExecutedScripts > 0
      && /^[0-9a-f]{64}$/.test(firstFullSummarySha256)
      && new RegExp(`\\brunId=${escapedRunId}(?![0-9A-Za-z_-])`).test(taskBody)
      && new RegExp(`\\bSHA-256[ =\\x60]*${escapedSummarySha}(?![0-9A-Za-z_-])`).test(taskBody)
      && new RegExp(`\\bexecuted=${firstFullExecutedScripts}(?![0-9A-Za-z_-])`).test(taskBody);
    expect(recordedRepairScope,
      "a second full gate requires its structured repair scope in the task body");
    expect(task.secondFullGateNonRepeat === "no_third_full_without_new_authorization",
      "a second full gate requires a no-third-full contract");
    expect(firstFullStoppedBeforeScripts || authorizedExecutedRetry,
      "a second full gate requires either a pre-script first stop or a user-authorized runId/executed/scope/non-repeat contract");
  }
  expect(task.maxTotalSubagents === "unbounded"
    || Number(task.maxTotalSubagents) >= Number(task.maxConcurrentSubagents),
  "maxTotalSubagents must be unbounded or not smaller than maxConcurrentSubagents");
  if (task.outOfScopePolicy === "record-and-package") {
    expect(/^A(?:20[7-9]|21[0-9]|22[0-4])(?:-R[0-9]+)?$/.test(task.taskId || ""),
      "record-and-package is limited to the authorized ERP remediation tasks");
    expect(task.outOfScopeAuthorization === "user_authorized_20261003_out_of_scope_continuation"
      && taskBody.includes(task.outOfScopeAuthorization),
      "record-and-package requires the recorded ERP continuation authorization");
  } else {
    expect(["record-and-return", "record-and-stop"].includes(task.outOfScopePolicy),
      "active task must declare an authorized out-of-scope policy");
  }
  const releaseBatchKeys = Object.keys(task).filter((key) => key.startsWith("releaseBatch"));
  if (releaseBatchKeys.length > 0) {
    expect(Boolean(task.releaseBatchId), "any releaseBatch field requires releaseBatchId");
    expect(/^RB-[0-9]{8}-[0-9]+$/.test(task.releaseBatchId),
      "releaseBatchId must use RB-YYYYMMDD-N");
    expect(/^user_authorized_[a-z0-9_-]+$/i.test(task.releaseBatchAuthorization || ""),
      "a release batch requires explicit recorded user authorization");
    expect(["member", "closure"].includes(task.releaseBatchRole),
      "releaseBatchRole must be member or closure");
    integerInRange(task.releaseBatchOrdinal, "releaseBatchOrdinal", 1, 99);
    integerInRange(task.releaseBatchMinTasks, "releaseBatchMinTasks", 2, 4);
    integerInRange(task.releaseBatchMaxTasks, "releaseBatchMaxTasks", 2, 4);
    expect(Number(task.releaseBatchMinTasks) <= Number(task.releaseBatchMaxTasks),
      "releaseBatchMinTasks must not exceed releaseBatchMaxTasks");
    integerInRange(task.releaseBatchMaxCommits, "releaseBatchMaxCommits", 10, 20);
    expect(task.releaseBatchPushPolicy === "explicit_user_authorization_only",
      "a release batch must not inherit push authorization");
    const escapedReleaseBatchId = String(task.releaseBatchId || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedReleaseBatchAuthorization = String(task.releaseBatchAuthorization || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(new RegExp(`\\b${escapedReleaseBatchId}(?![0-9A-Za-z_-])`).test(taskBody),
      "the task body must name its releaseBatchId");
    expect(new RegExp(`\\breleaseBatchAuthorization=${escapedReleaseBatchAuthorization}(?![0-9A-Za-z_-])`).test(taskBody),
      "the task body must record its release-batch authorization");
    if (task.releaseBatchRole === "member") {
      expect(Number(task.releaseBatchOrdinal) <= Number(task.releaseBatchMaxTasks),
        "a release-batch member ordinal must not exceed releaseBatchMaxTasks");
      expect(task.releaseBatchFullGateOwner === "closure_task",
        "a release-batch member must assign full to the closure task");
      expect(Number(task.maxFullGateRuns) === 0, "a release-batch member must use maxFullGateRuns: 0");
      expect(taskBody.includes("不运行 full") && taskBody.includes("不 push"),
        "a release-batch member must explicitly forbid its own full and push");
      expect(taskBody.includes("独立 review") && taskBody.includes("本地 commit"),
        "a release-batch member must keep independent review and local commit delivery");
    } else if (task.releaseBatchRole === "closure") {
      expect(task.releaseBatchFullGateOwner === "current_task",
        "a release-batch closure must own its full gate");
      expect(Number(task.maxFullGateRuns) === 1, "a release-batch closure must use maxFullGateRuns: 1");
      expect(/^(?:A[0-9]+)(?:,A[0-9]+)+$/.test(task.releaseBatchMemberTaskIds || ""),
        "a release-batch closure must freeze at least two member task IDs");
      const memberTaskIds = String(task.releaseBatchMemberTaskIds || "").split(",");
      const memberCommitShas = String(task.releaseBatchMemberCommitShas || "").split(",");
      expect(new Set(memberTaskIds).size === memberTaskIds.length,
        "a release-batch closure must freeze unique member task IDs");
      expect(memberCommitShas.length === memberTaskIds.length
        && memberCommitShas.every((sha) => /^[0-9a-f]{40}$/.test(sha)),
      "a release-batch closure must freeze one full commit SHA per member");
      expect(new Set(memberCommitShas).size === memberCommitShas.length,
        "a release-batch closure must freeze unique member commit SHAs");
      expect(memberTaskIds.length >= Number(task.releaseBatchMinTasks)
        && memberTaskIds.length <= Number(task.releaseBatchMaxTasks),
      "a release-batch closure member count must stay within its declared range");
      expect(Number(task.releaseBatchOrdinal) === memberTaskIds.length + 1,
        "a release-batch closure ordinal must immediately follow its members");
      integerInRange(task.releaseBatchCumulativeCommits, "releaseBatchCumulativeCommits", memberTaskIds.length, Number(task.releaseBatchMaxCommits));
      expect(/^[0-9a-f]{40}$/.test(task.releaseBatchTestedHead || ""),
        "a release-batch closure must freeze its tested HEAD");
      expect(task.releaseBatchPushAuthorization === "pending"
        || /^user_authorized_[a-z0-9_-]+$/i.test(task.releaseBatchPushAuthorization || ""),
      "a release-batch closure must record pending or explicit push authorization");
      for (const token of [
        task.releaseBatchMemberTaskIds,
        task.releaseBatchMemberCommitShas,
        task.releaseBatchCumulativeCommits,
        task.releaseBatchTestedHead,
        task.releaseBatchPushAuthorization
      ]) {
        expect(taskBody.includes(String(token)), "a release-batch closure must record every frozen token in its body");
      }
    }
  }
  for (const heading of ["目标", "允许路径", "明确不做", "验收"]) {
    expect(new RegExp(`^## ${heading}`, "m").test(taskSource), `active task must contain ## ${heading}`);
  }
  expect(taskSource.includes("停止条件"), "active task must declare stopping conditions");
  expect(taskSource.includes("JDY"), "active task must declare whether JDY is a reference");
  expect(snapshotSource.includes(task.taskId) && snapshotSource.includes(task.title), "current snapshot must name the active task");
  return "active";
}

async function checkTopLevelNumbering() {
  const seen = new Map();
  for (const entry of await readdir(docsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const match = entry.name.match(/^(\d{2})-/);
    if (!match) continue;
    const prior = seen.get(match[1]);
    expect(!prior, `duplicate top-level document number ${match[1]}: ${prior} and ${entry.name}`);
    seen.set(match[1], entry.name);
  }
}

async function checkHistoricalMarkers() {
  for (const [relativePath, supersededBy] of [
    ["docs/archive/2026-06-A119-0-architecture-inventory.md", "docs/guides/account-set-architecture.md"],
    ["docs/archive/2026-06-A119-2-tenant-context-routing.md", "docs/guides/account-set-architecture.md"],
    ["docs/archive/2026-06-A119-3-account-set-initialization.md", "docs/guides/account-set-architecture.md"],
    ["docs/archive/2026-06-A119-multi-account-migration-plan.md", "docs/guides/account-set-architecture.md"],
    ["docs/archive/2026-06-new-project-migration-blueprint.md", "ADR-015"],
    ["docs/archive/2026-06-bill-metadata-roadmap.md", "ADR-015"],
  ]) {
    const source = await readFile(path.join(rootDir, relativePath), "utf8");
    const frontmatter = parseFrontmatter(source, relativePath);
    expect(frontmatter.status === "historical", `${relativePath} must be marked historical`);
    expect(frontmatter.supersededBy === supersededBy, `${relativePath} must name ${supersededBy} as superseding decision`);
  }
}

async function checkReportIndex() {
  const reportDir = path.join(docsDir, "验收报告");
  const indexPath = path.join(reportDir, "README.md");
  const reportNames = (await readdir(reportDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "README.md")
    .map((entry) => entry.name)
    .sort();
  const indexSource = await readFile(indexPath, "utf8");
  const index = parseFrontmatter(indexSource, "acceptance report index");
  const digest = createHash("sha256").update(reportNames.join("\n")).digest("hex");
  expect(Number(index.reportCount) === reportNames.length, `report index count must equal ${reportNames.length}`);
  expect(index.reportFileListSha256 === digest, "report index filename hash is stale");
  for (const name of [
    "验收报告-A144-6E报表与当前错误入口-20260714.md",
    "验收报告-A155-当前真相源重置-20260716.md",
    "验收报告-A156-文档导航与架构一致性-20260716.md",
  ]) {
    expect(reportNames.includes(name), `required governance report is missing: ${name}`);
    expect(indexSource.includes(name), `report index must link ${name}`);
  }
  return { reportCount: reportNames.length, reportFileListSha256: digest };
}

const args = process.argv.slice(2);
const currentOnly = args.length === 1 && args[0] === "--current";
try {
  if (args.length && !currentOnly) throw new Error("Usage: node scripts/docs-governance-check.mjs [--current]");
  const [{ currentDocCount, historicalMissingLinks, retiredReferences }, taskState, reportIndex] = await Promise.all([
    checkCurrentLinks(),
    checkTaskAndSnapshot(),
    checkReportIndex(),
    checkTopLevelNumbering(),
    checkHistoricalMarkers(),
  ]);
  expect(currentDocCount > 0, "current document set cannot be empty");
  expect(await stat(path.join(docsDir, "README.md")).then(() => true, () => false), "docs/README.md is required");
  if (errors.length > 0) throw new Error(`Documentation governance check failed:\n- ${errors.join("\n- ")}`);
  console.log(JSON.stringify({ ok: true, mode: currentOnly ? "current" : "strict", currentDocCount,
    historicalMissingLinks, retiredReferences, taskState, ...reportIndex }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

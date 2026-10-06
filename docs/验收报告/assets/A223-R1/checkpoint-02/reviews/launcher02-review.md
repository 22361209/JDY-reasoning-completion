# A223-R1 launcher02 增量审查

最终结论：launcher02 与修后 close02 静态 PASS；初审的一处安全汇总阻断已关闭。可按当前 R1 合同启动这一次精确 selected 门禁；尚未运行本次门禁，不能提前确认 formal 结果、业务通过或真实清理。审查者仅阅读两版 launcher、新 close、当前 docs/12 与 Git 状态，未运行 wrapper / suite / 测试 / API / DB / Docker / 进程 / 浏览器，未读取任何 private 原文，未改 repo/verification。

## 来源

当前 HEAD `3ac1c49796315465a22ac6931541a287e2111f48`；只读 git status 无输出，工作区干净。当前 docs/12 taskId A223-R1、full 0/0，明确 launcher01 仅预检拒绝/实际 child0；R2 验收后最多新 launch 一次、无自动重试，主 A220 full 1/1 保持。docs/12 SHA：`ffe3e31e3163dbd7d364d50625aea6a63305b04add8bc921b2a546448965c100`。

| 文件 | 本次审查 SHA-256 |
| --- | --- |
| /tmp/a223-r1-run-targeted-a58.py（已批准基线） | 31e860cb2dcae8cc9daa90ab36366c83f2bb3d6e57d3b91738917d7956811299 |
| /tmp/a223-r1-run-targeted-a58-02.py | fee1ba839a56dba5447a9eb99497b01d4490dc91ce62347b91495ca7e1723e7a |
| /tmp/a223-r1-close-targeted-a58-02.py（初审候选） | 6942d9984b7725a904fe4aeabb05498c47dd35b98852136bb44ad4f2a58c4d9b |

## launcher02 增量结论

与已批准旧 wrapper 的完整文本 diff 只有三处：公开/私有目录 01→02；frozen PLAN 和 intent 增加 `launcherAttempt=2`、`firstActualChildBudget=1`、`priorActualChildCount=0`。命令保持 `node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs`，无 continue / 额外入口；未改 runtime、pins、strictClean、日志边界和等待逻辑。

- 第 40–45 行保持新目录不存在、canonical absent、无 NODE_OPTIONS/NODE_PATH、干净工作区、当前任务 full 0/0、A58 原 manifest 归属和旧精确恢复成功的前置检查。
- 第 46–54 行在 Popen 前保存当前 HEAD/pins/docs 合同、runtime before、旧 latest 身份、wrapper/plan SHA 和精确意图。原运行身份/PID/cwd/fingerprint、Docker 原身份与卷检查保持原代码；本 reviewer 没有执行这些检查或打开它们读取的私有文件。
- 第 56–63 行启动后到 child.wait 终态之间只写私有 P 的 process/identity；取证异常会私有保留且仍 wait，不因 metadata 报错放弃父进程。运行期没有 D/verification 手工写入；第 65 行起公开安全回执只在 wait 返回后产生。
- 第 69–83 行只接收新 runId 和精确 selected latest；diagnostic 仍标 pending-closure，withheld 不带流，redacted-tail 需完整 secret report；不以 child 原始 status 直接验收。
- 第 86–87 行将 wrapper 异常保全为私有 traceback + 公开 stage/childStarted/requiresObservation，不自动重跑。若再次预检拒绝、无新 latest，则保持失败/未知观察状态，不借用旧 canonical/latest 宣称执行过 A58。
- process/terminal 的 `targetedAttemptsUsed=1` 表示本 wrapper 启动一次；总 launcher 序号由 PLAN/intent 的 2 表示，不应把这两个字段解释成全历史共启动一次。

## close02 初审发现（已关闭，保留审查轨迹）

[P1] 第 43 行 `safeToContinue: all(checks.values())` 只汇总父十项。若唯一 child 结果缺失，或 child.cleanup.ok=false / recoveryRequired=true，业务结果会失败，但这里仍可能给出 safeToContinue=true。普通 A58 UI 用户不是父 fixture ledger 可自动证明清零的身份，父闭合不能替代 R1 ordinary user 的精确恢复证据。

最小修复：建立独立 child closure 条件，要求唯一 fresh child 已绑定、cleanup.ok、identityRemoved、negativeCASRefusedWithoutChanges、residue=0、creator.closed、recoveryRequired=false；safeToContinue 同时依赖父十项与该条件。业务 FAIL 但完整清理可保留 allPassed=false/safeToContinue=true；child 缺失、清理冲突或恢复欠项一律 false。无需改 A58 断言、父 runner 或增加门禁。根因/失败事实保留，close 脚本不能自动重试。

其余 close 路径已核：第 6–10 行要求 canonical/父 PID 释放和 private 保全 latest 字节与 SHA 一致；第 12–24 行绑定命令、选择器、新 run、父时间、invocation、diagnostic、冻结来源/HEAD/工作区及 runtime safe；第 25 行保留父十项；第 33–38 行从当前 entry stdout 唯一 observation 绑定当前 child 路径、结果/时间/图片和 DOM SHA；第 39–42 行 PASS 还需 child 业务、4图、普通身份及 creator 清理完整。第 44–46 行保存当前 formal 原字节与 closure 汇总，按真实 passed 决定返回码，不改旧 FAIL。

## 最终增量复核

最终 close SHA：`39f08e8ba21d2d62671f673615bef89963a1a1fd402de176de093ed6bea601d7`。launcher02 SHA 仍为 `fee1ba839a56dba5447a9eb99497b01d4490dc91ce62347b91495ca7e1723e7a`，未改其他启动逻辑。

本次只复核对应修改：修后 close 第 40–42 行新增 `child_cleanup_proven`，以唯一已绑定 child 为前提，逐项要求 cleanup.ok is True、recoveryRequired is False、identityRemoved is True、negativeCASRefusedWithoutChanges is True、residue=0、creator.closed is True；第 46 行公开 `childCleanupProven`，并将 `safeToContinue` 改为父十项全部成立且 child_cleanup_proven。缺 child / 缺字段 / 清理欠项均不能得到 safeToContinue=true；未创建普通用户的早期失败也保守 fail-closed。业务失败但完整清理可保留 allPassed=false/safeToContinue=true，且退出仍依据真实业务 passed，不重写 FAIL、不自动续跑。

初审 P1 已关闭，未发现其余本次增量阻断。当前结果仅为静态审查通过，不是运行许可之外新增额度：launcherAttempt2、此前实际 child0、firstActualChildBudget1；R1 full0/0、主 A220 full1/1 不变。root 的真实运行前身份/来源核验继续由 wrapper 执行；执行中不手工写 tracked/verification，终态后才保存/独立审查新 formal、child、关键页面和普通身份精确收尾。任何新业务/清理失败均保留事实并按当前包边界处理。

# A220 plan05 v5 wrapper 独立只读审查

结论：**最终候选静态 review PASS，未解决阻断项 0**。

| 候选 | 精确 SHA256 |
| --- | --- |
| /tmp/a220-run-remaining-batch-v5.py | `44d82668f38feb17d7ae5a834b582af3db360ff5ed9182b676741f62e6ca3ba6` |
| /tmp/a220-close-remaining-batch-v5.py | `f4fa92552efb18a5b918ad018d0337a91488f7ecb3ea970d978cf9082c2448f0` |

绑定 plan05 SHA `487e576c34d243355e2dcb19ff51322dbc4e9c9b78be707272696924377cbd2f`、HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`。只读解析确认该 plan 是 172 入口 + 868 共享 pins、23 evidence pins；主包42/97、余55，01e仅A202，旧01d FAIL/A200已通过状态保持。

审查仅阅读两wrapper、plan05、当前 runner/selection helper 和版本控制中的 R10/R11 安全前置报告；未运行wrapper/测试/suite、未访问API/DB/Docker/进程、未读取私有runtime/凭据原文、未写repo。本PASS为代码审查，不是新批次运行或验收通过。

## 核对结论

1. **来源与前置准确。** run验证plan精确SHA、新HEAD/干净树、docs12 taskId A220及SHA、manifest、全部pins，并把当前tracked来源集合与plan逐项等值比较，涵盖新R11测试。01e读取的R10 `ok/status/runId`、R11 observation `safeToContinue/a200Passed/runId`、postcheck `ok/parentRunId` 字段已只读核实真实存在。后续批次要求本plan前批安全闭合及allPassed；不要求旧01d通过。argv按冻结batch构造，无full/continue、无已计入credited项。
2. **路径符合标准。** 最终两份使用纯Python的单项 `-only-<basename>` / 多项 `-selected-N-JSON数组sha前16位`，与当前helper一致；当前plan脚本名全为普通.mjs，tier替换冒号的safe路径准确。01e实际为 `verification/regression-tier-area-security-only-a202-backup-location-regression-latest.json`。close同时核tier、带冒号的真实resultTier=tier+suffix、resultPath和selected requested/scripts，而非猜旧结果文件。
3. **执行/取证分界保持。** run一次Popen，OUT和PRIVATE均须不存在；私有目录0700，umask0077，stdout/stderr分别直接写 `/tmp/a220-plan05-batch-ID`。PID先存、fingerprint错误局部捕获，仍等待唯一child。wait后立即保存terminal，先于latest/diagnostics/pins；随后latest-after原字节先私有保全，再解析诊断/核来源。即使之后拒绝，raw logs/terminal/已取得latest副本不依赖close成功。没有自动恢复、重试、第二次suite或业务清理代码。
4. **真实标准结果与本次终态绑定。** close要求私有latest-after SHA与completion一致、字节仍等于标准latest、runId匹配输入expectedRunId且不等于运行前旧runId；终态全部字典字段与completion一致，intent全部字段与terminal一致，terminal parentPid等于记录process PID。正式result时间窗受本次intent.startedAt和completion.endedAt夹住；脚本前缀、expectedTotal、total/skipped、每entry invocationEvidence和runId对应。父PID仍存在/metadata不完整或canonical仍在则拒绝并要求观察，不造安全通过。
5. **诊断归属和状态语义正确。** run只从私有stderr提取精确event/schema、pending-closure、当前tier/batch脚本和4000尾限制，公开不输出tail。close将事件脚本顺序对齐正式entries，严格核runId/tier/diagnosticOnly/pending-closure和事件数；`rawChildStatus`、`formalStatus`、`outputReason`、matches标记分别留存。后续guard把status变1或合法DIAGNOSTIC_UNAVAILABLE给null时，不再把二者差异误判为归属错误，也不修改正式结果或因此造PASS。
6. **闭合条件未被诊断替代。** 保留标准preflight/postflight、auxiliary/process/Docker/execution、suiteLock release、suiteIdentity cleanup、secretScan与每entry共享状态不变量；safeToContinue仍仅在所有检查及前述独立前置成立后写出，allPassed额外要求父exit0/result.ok/badCount0/无skipped/全部entry ok/status0。strictClean开关与实际干净工作树分开报告，符合真实runner字段；没有强制把未开启的strictCleanOption误称开启。
7. **原资源保护。** run前后沿已验收R11模式核固定原runtime SHA、daemon、全部容器/卷、监听PID/cwd、health及dev fingerprint，并写安全摘要；close要求runtime-after ok。原8/11资源内容本代理未读，已审程序对固定baseline的完整比较。标准latest/父正式结果先由run保全，close任何拒绝均不能触发恢复或重跑。

## 首轮发现已关闭

- 原run在NODE_OPTIONS/NODE_PATH拒绝与source pin校验前启动Node导入selection，close也有同类导入：最终版本已改纯Python，无校验前Node执行。
- 原close无条件要求pending诊断childStatus等于正式entry.status，违反runner中后续收尾覆写及合法null fallback语义：最终版本已分别记录观察状态，保留严格身份绑定。
- 同次补齐resultTier与terminal↔completion↔intent/parentPid一致性，真实字段名称和时间窗均已核实。

批准仅覆盖上述两个SHA与本plan05。失败只保留本批真实FAIL/未执行/取证事实；需要后续恢复或改计划时由root按任务包单独处理，不因wrapper/close拒绝自动重跑。不能将本review或单批allPassed当作A220/full验收闭包。

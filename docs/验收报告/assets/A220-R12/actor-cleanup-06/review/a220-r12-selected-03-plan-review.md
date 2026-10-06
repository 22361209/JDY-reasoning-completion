# A220-R12 selected03 具体计划独立只读审查

**A220_R12_SELECTED_03_CONCRETE_PLAN_ACCEPTED**

结论：具体计划与当前干净来源、已审包装器、新直接合同及恢复后运行基线绑定成立，未发现阻断。root 可据此构造冻结 readiness，并沿已审 launcher 完成运行前新鲜守卫后执行计划中唯一 A112 selected03。本报告不声称 selected03 已运行、实际 runtime 已由本代理重新探测、R12已验收或获得第三次 standard full。

## 具体接受对象

- Plan：`verification/a220-r12/selected-plan-03.json`
- **Plan SHA-256：`e1b85c6403f819e1b1aa15df4b7dc9779fb3a4f0e4103f0b34cae17b5253bf20`**
- baseHEAD：`65cd14871162f56402cbe3f7aa6973f335a482df`
- run wrapper：`a78b9bda0b24b9e4acdd8c1cca6772d949f79b2750847e5008d140fdc26950fe`
- close wrapper：`0d5467445203488fb70d28b60f3f852ba4a99bb0bc6a574f0353becc40271af4`
- 已审 wrapper 报告：`5e02b63e0bd869006186e606107d872a78915b01ed27e6ff6f9394b2fbe54a48`

实际只读 `git rev-parse HEAD` 得到上述完整HEAD；`git status --porcelain=v1 --untracked-files=all` 输出为空。用 launcher 同一 tracked selector 从当前文件逐一计算哈希：实际1048项，plan1048项，集合/全部字节完全相等，missing/extra/mismatch均为空。读取结束再次核 planSHA仍为上述值。

当前 `docs/12-当前批次验收清单.md` SHA为 `32be683b7bc80bf5a003363ca594ae008fdfd6b3603ee0c58596aeaed5ef77fb`，等于 plan.currentTaskSha256 及对应 source pin。taskId=A220-R12、state=in_progress、maxFullGateRuns=0、maxCommits=10；当前文字记第5检查点、R12未验收。docs09顶部一致。主9/10/full2/2、原18包12/18保持。

## 关键源码与新证据适用性

| 当前源码 | plan与实际同一 SHA-256 |
| --- | --- |
| main | `2b9efd28cf1c75fb3fd6ca30d142edf8c0ed286fc1e5dbc53da8bf053500e68e` |
| owned helper | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |
| offline contract | `e3fcccd52794e86ce7f7b01889cbc9607c77c33b0008a2ba3e62dc02fefadccb` |
| PG contract | `67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8` |
| standard runner | `4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89` |
| auth helper | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |
| regression manifest | `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e` |

11项 evidencePins 已逐一核实际文件SHA，全部一致：

| 直接引用 | SHA-256 |
| --- | --- |
| pg-9875…/result.json | `7d20f03e72c549cfcfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517` |
| 同run/wrapper-terminal.json | `f252e30736a6bbede5d800a800c26c9689d24a6bc72a900e659c6bc229a7361b` |
| 同run/canonical-release.json | `63fe8d5b45aea8d0808fbf279fa98576a829520b5bade1f518a0bccb83383f31` |
| ui-lock-archive-check.json | `7566ef71c7bdb50a883369307652cf8d267201dd22249380dc975486bab68499` |
| a112-owned-fixture-contract.json | `3802d2ed3c58d5ee079dcbfafc5592f13a18bd35e049d61e64f5c23019e9ba58` |
| implementation-delta-review.md | `85524c48f7eae9b2f34642227b6b482ee82378d35cdb9faf3579a92d5907d031` |
| ui-lock-pg-actual-review.md | `8dcc19c15fc92ddb0aaddc14403ea23b4488d75154301dbb91f988d88a532c8c` |
| selected-03-wrapper-static-review.md | `5e02b63e0bd869006186e606107d872a78915b01ed27e6ff6f9394b2fbe54a48` |
| lock-incident-archive-check.json | `e76cb0d720ee07a621e297ac025c503dfc1e87e4e0ecb85e261deaaf3aa6e9e1` |
| selected-02/recovery-02/recovery-result-safe.json | `6b8cc601c799bc4895e07cc71a06bb21ffe213e9e70d158d32792d221a99b7fa` |
| 同目录/recovery-runtime-after-safe.json | `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` |

以上缩写路径均对应 plan 中 `verification/a220-r12/` 下的完整精确 path，并没有通过目录时间或模糊名称取替代文件。

新 offline 公开结果为63项、ok=true、helper pin=467180…、生成时间2026-10-06T18:58:57.985Z，适用最终 HTTP 精度及 GET-lock 接线来源。引用的是新63项，不是原61项或更早29项。implementation delta review原字节匹配，两个原阻断关闭的范围清楚。

新 PG run `9875bfded28a4ad0b904988d865d72ae` 结果13项、ok=true/removed=true/unknown=false/originalTables105；结果plan的PG/helper SHA与本具体plan逐项相等。wrapper-terminal exit0、physicalChildTerminal=true，核心 main/helper/offline/PG pins与当前一致；canonical-release released=true且说明子终态及PG闭合在先。PG执行当时docs12的旧hash是当时真实冻结记录；当前后续治理提交的task hash不同不被伪称相同，也不改变四个直接源码与合同适用性。

已读另一代理独立实际验收，明确13项/模型9owned行/恢复1原锁/真实public105保持、model schema RESTRICT移除及claim闭合。这只作为新SQL分支前置；不借旧8项、不把模型9/1冒作实际58/37、不给A112业务PASS。ui-lock归档回执记31文件/30来源复制、byteAndShaMatches=true、敏感发现0、63/13、newSelectedExecuted=false；本轮承接该回执，未重新跑归档门禁。

旧selected02只在恢复前置出现：父36e0…、child108b…恢复27.295秒、commit/graph/actor/apps/claim闭合全部true、originalFailedRunPreserved=true。事故归档回执明确 actualSelectedPassed=false、actualRecoveryPassed=true。没有将旧FAIL、原9张图或旧latest借作本次业务成功。

## 运行时来源和新鲜检查

plan.runtimeTransitionPath/SHA精确指向新的 recovery-02/runtime-after-safe 回执，已读字段：applicationStateSha256=`9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7`，isolatedRuntimeStateSha256=`38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`；回执确认原8容器11卷保持、注册应用cwd/health/fingerprint及恢复后完整快照匹配。

plan.runtimeListeners 与新 PG wrapper-terminal.afterListeners 整数组逐项相等，也等于其 beforeListeners：

- 8080/PID4725，cwd本仓库backend，lstart=`Wed Oct  7 02:46:37 2026`。
- 5173/PID5030，cwd本仓库frontend，lstart=`Wed Oct  7 02:46:45 2026`。

数组非空、恰两项、无旧PID；PG wrapper-terminal资源是8/11/unchanged=true。其直接wrapper-intent的runtimeProofSHA也为35ab713…，把这些监听身份与新恢复proof连接起来。

plan.runtimeFingerprint=`1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。只为值比对窄读既有公开 `incident-recovery-01/runtime-after-safe.json`（SHA `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2`）中的fingerprint，确认相同；没有复用该旧回执listener或以它证明当前进程仍存活。新恢复和PG回执已另证明相同fingerprint守卫通过。

本代理未打开实际 application-state、私有原runtime状态、DB/Redis或查询进程。已审 launcher 会在Popen前重新比较上述stateSHA、实际监听PID/cwd/lstart、四HTTP、同fingerprint及原8/11完整身份，任何漂移先拒绝启动；其后验再次执行。计划接受不免除该新鲜检查。

## 唯一执行及最终验收边界

manifest当前仍172项，A112恰出现一次。命令数组严格为 `node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs`；scripts单项、count1、targetedOnly=true、fullUsed=fullAllowed=2、noNewStandardFull=true、runOnce/noContinueOnFailure/noAutomaticReplayOrCleanup均true。这是标准runner的独立selected，不是第三次full。

计划预期58总owned删除＝56业务＋2锁，恢复37原expired行；与已审close的精确receipt一致。closed fence/operations pending0与rejected0、2项ACQUIRED/无未决/unknown=false、两条精确POST完整200、baseline37/hash4c760…、105保护及actor闭合仍必需。原child sealed非partial、UUID/唯一path/身份/时间/真实null runnerRunId、全部来源、十父闭合与9张本次固定截图均保留。

root应将本报告精确SHA和此plan完整SHA纳入readiness，并在启动前完成所有verification写入；运行期间不写tracked或手工verification进度。发生失败只保存实际终态并按原安全合同收束，不自动重跑/清理，不清零full/提交预算。R12当前5/10，主9/10/full2/2，原12/18保持。

本轮仅只读计划、tracked来源的字节与Git元数据及上述公开安全引用；未执行wrapper、tests/gates、DB/API、进程/runtime或清理，未读private，未改repo/verification，只写本 `/tmp` 报告。

# A220 第三 full 实际失败终态与本轮 A58/A112 闭合独立审查

**结论：接受本次真实失败终态、父级收尾，以及本轮 A58/A112 的范围证据，0 个本审查阻断。第三 full 仍 FAIL；A115 业务闭合未知，原 safeToContinue=false 保留；A220 未验收。**

`A220_FULL03_ACTUAL_FAILURE_AND_CHILD_CLOSURE_ACCEPTED`

只读公开安全文件、必要冻结源码和 Git；本次没有运行测试/门禁、API/DB、浏览器、服务、进程或 Docker 操作，没有读取 private 文件或改写原件。唯一写入为本报告。现有进程/canonical 终结依据是已审关闭器实际生成的公开回执，本审未再次探测运行态。

## 1. 精确来源与原件

父 run `fc122319306d4a38a772893b066425ed`；冻结且只读复核时当前 HEAD 为 `e0711b24219dd116cb8b74a8728318693906d6ad`，工作树干净。

以下父文件均位于 `verification/a220/final-full-03/`：

| 文件 | SHA-256 |
|---|---|
| parent-result.json | `e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9` |
| closure-review.json | `c14a67546322dba795d467505d7410328ace428fb1c05761e7d82a13a86f3505` |
| terminal.json | `66e02399ad10d19a9eacc8d8c69744bce81cbdd2c4497366959cd2d63289a238` |
| runner-completion.json | `9a27b2b50ecf861e7e0128f96b64fc588239ac77bc3808b7430b74985c736f94` |
| intent.json | `23c395af08200b9104586cc0680d0d10dc9cfc1cab40b55abf14af16b7e269f1` |
| process.json | `a7d0f4dd7b01ae7f018c68b9bcd8790101b75580bbbbe5f41ef2b4297de0cfcb` |
| frozen-plan.json | `842e52a19d955c0ca76594272ea739becb4e033f0695482c0b892456d8d94c90` |
| frozen-readiness.json | `8c60bfb2d887ef32cabcebc9b9ebbed49e7232dbe6eec655c306a0a25b8416cb` |
| frozen-task.md | `8a4f3bee522604e6f1cb333beb51f5072dd0ebd80041c3782ee84ac9c5534ccd` |
| executed-wrapper.py | `f73b81e283d5f72607a51e3d02d89c8435873ea5d5a4ff9f86d28a548cbb648c` |
| runtime-before-safe.json | `347fbe9028ed2aab751a623449accfd399a95285c1c3e8bae9fa0292e7dfd81b` |
| runtime-after-safe.json | `838937ead90bc03481d2e83e203e776189916fdcd8e31b035a52c406654c84de` |

冻结 plan/ready/task/wrapper 与 intent、readiness 和关闭报告的指向吻合；执行的 run wrapper 为已审最终字节，close 对应已审 `b4e4ab7fbb2472bbe5bf5b1c0a31717e5a20dc54d7cbecb5be68614e787e7416`。本审重算 **1049 个 source pins、221 个 evidence pins、2 个 review pins**，全部相符。标准 `verification/regression-tier-full-latest.json` 当前字节等于父原件及 completion.latestAfter.sha256；before 指向第二 full，runId 不同。

## 2. 真实执行数量、时间、额度

- 命令为原 `node scripts/run-regression-tier.mjs full`，selection.mode=tier、requestedScripts=[]，无 only、continueOnFailure=false。冻结 scripts 与当前 manifest 原有序 172 个唯一入口完全一致。
- 实际 entries **101 项**，逐项等于该 172 的精确前缀；前 100 项均 ok=true/status0，第 101 项且唯一失败是 `scripts/a115-metadata-definition-regression.mjs`，ok=false/status1。
- expectedTotal172、total101、badCount1、scriptBadCount1、skipped71；closure 的 passed/failed/unexecuted 列表与父结果和原序列逐项相等。未执行区间从 `scripts/a116-production-plan-pushdown-regression.mjs` 到 `scripts/a220-document-role-regression.mjs`，71 项不能记 FAIL 或 PASS。
- 父正式窗口 `2026-10-06T23:19:38.246Z`—`23:55:55.679Z` 位于 wrapper intent `23:19:36.259062+00:00` 与原 terminal `23:55:57.223078+00:00` 之间。terminal/completion/closure 同 PID30010、exit1、耗时 **2180.96375 秒**。setup.ok=true/error=null、terminationSignal=null，是执行到 A115 的真实失败，不是预检拒绝。
- completion 有 101 条 diagnostic；关闭报告保留的 raw/formal status 数相同且本次逐条一致。它们仍是辅助观察，正式计数来自父 results。
- fullAttempt3、启动前 used2/allowed3、实际 standardFullRunsUsed3。**累计 3/3 已用尽，无自动第四次。** 本次 100 PASS 是本 full 的前缀，不等于原 necessary97 集合，也不将 71 未执行借旧必要证据补齐。

## 3. 父级十项收尾及限制

本审从父实际字段重新核对：preflight.ok、postflight.ok、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock.releasePrepared/releaseCommitted、suiteIdentity cleanup.ok/runtimeAccessCleaned/closed、secretScan.ok/residueFree，以及全部 entry 无 sharedStateInvariantError，十项均 true。strictClean=true；completion.inputPinsUnchanged/canonicalLockAbsent 与 closure.sourcePinsUnchanged/actualWorkingTreeCleanVerified/parentPIDAbsent/canonicalLockAbsent 均 true。

运行态前后公开回执都为 ok：原 8 容器/11 卷保持、恢复后的注册监听身份/指纹保持、四 health200。它们绑定同一恢复 proof `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`；冻结计划监听为 backend4725、frontend5030，指纹 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。没有用第二 full 的旧应用 PID 代替。

原 closure 精确保留 `parentSafe=true`、`failedEntryBusinessClosureProven=null`、`safeToContinue=false`、`allPassed=false`。本审不诊断或判定 A115 安全；父资源闭合和 A58/A112 自有业务闭合不能证明 A115 或本次所有入口业务零变化。

**A58 ledger 计数限定：**其 signed/sealed invocation 的 Docker 汇总实际为 intent62/completed61/aborted0/pending1，不改写为 pending0。这是 `regression-detached-spawn-ledger.mjs` 计算的原完成事件差数；冻结 runner 随后另行验证 watchdog sealed ACK，要求 cleanedIds 精确覆盖全部 intent、completedIds 匹配原集合、errors=[] 后才置 leaseClosureVerified。此独立 ACK 验证路径与父 dockerLeaseClosure.complete=true 相容；本审未读取 capability-bearing 私有 ACK，也不把事件 pending1 直接推定为仍有活操作。A112 invocation 则实际 Docker intent156/completed156/pending0。

## 4. A58 本轮正式绑定已补齐

本轮独立 child `ee091b6344704095822c46f4c3ee2214`，路径 `verification/a58/ee091b6344704095822c46f4c3ee2214/result.json`，SHA `7af89567c788caa4142d9516e13297d2089edb838247e5b9ff09333087078adc`；父目录 `a58-child-result.json` 字节完全相同。

承接初审 `/tmp/a220-full03-a58-child-preliminary-review.md`，SHA `54d51dce5c7c4126d971e3766f41a413373f6d371c508d79b27736e133f69c5e`。其 13 断言、完整 create/reset200、generation0→1、新密码精确 WAREHOUSE/BLD-TEST/public session、普通 identityRemoved/negativeCAS/residue0、creator 物理删除、known-write/client/originalOperations/adminRedis 和四新图已实际独立核过。本次再次核 child 及全部四 PNG/DOM hash 均未变，无需复做四图视觉。

正式父 A58 entry 唯一，ok=true/status0；其原 stdout 唯一 JSON summary 指向上述 child/path，13/ok/cleanup 与 result 一致。entry `23:37:42.534Z`—`23:38:42.547Z`，child `23:37:43.961Z`—`23:38:39.205Z` 位于其中；分别为 60.013 秒/55.244 秒。invocation runId 精确等于本父、childScript 精确 A58、available/sealed=true、partial=false，摘要 SHA `8a75f4187dfc16295a3f37f0392d0842f982804c0b61bb602a8ce14566f140f4`。源 SHA 与冻结 sourcePins 一致。初审的 **formal parent/time/sealed binding PENDING 现已补齐**；初审原文不倒改。

## 5. A112 本轮真实业务与精确清理

child `69d0a053-7a8b-49ce-8d80-02a215079e3d`，路径 `verification/a112-69d0a053-7a8b-49ce-8d80-02a215079e3d-result.json`，SHA `0cca35e8d8a8bfadf1cd00fde83f9e068d1ed59d45fbea8d2918061034958842`；父目录 `a112-child-result.json` 字节完全相同。

正式 entry 唯一且 ok=true/status0；原 stdout 唯一 summary 与 child run/path、runnerIdentity、quoteCleanup、九图列表和 ok 相同。entry `23:52:31.049Z`—`23:54:43.485Z`（132.436 秒），child `23:52:32.479Z`—`23:54:39.570Z`（127.091 秒）位于其中。invocation 精确绑定本父/脚本、available/sealed=true、partial=false，SHA `772b68a1998be5ddc801ef0461d31b019ac2ec8c10b1dfbfd158d3cce483e50c`。runnerRunId 真实 null；公开 cached runnerIdentity 为 run-scoped，userId 与本父预检 fixtureUserId 相符，不补造环境父 ID。

关闭报告的 **13 项 businessChecks 全 true**，本审逐项对独立 child 核对，并非仅接受汇总：

- child.ok=true，无 error/cleanupError；原 operationClosure 与 finalOperationState 都是 pending0/rejected0；requestFence=CLOSED/activeCount0。
- fixture.runId 精确本 child，自有 actor `f7bb893a-f4ea-4e30-bff1-a598b4b0dc0a`；unknown=false、unresolvedIntents0、acquiredLocks2、unresolvedLocks0、commitAttempted=true、cleaned=true。
- 实际创建 27 个：quote1/order25/notice1；审核 26 个。精确报价 UUID `527c7d24-e62a-4da9-a900-b0158666dc68`、billNo XSBJ000008 的 quoteCleanup.ok/exactOwnedGraphAbsent=true。
- 24 条 browserRequests 均 settled200；唯一两个非 GET 为本 child `salesOrder/XSDD000993/acquire` 与 `deliveryNotice/FHTZD000471/acquire` 的 POST，两者无失败。没有借用旧单号或把任意写入放行为锁请求。
- 实际 fixtureCleanup.ok=true，回执 terminal=COMMIT，**58=56 business+2 owned locks 删除，reservationReleased8，protectedTables105，originalExpiredLocksRestored4**；originalRowsProtected/numberingPreserved/actorLogsPreserved/ownedGraphAbsent=true。
- 原完整 baseline 有 105 表；本 child 原锁 **count33，SHA `e75b3731a6d45ec19b0a866261874cf7335609cb10b20f2d64ef222343db9b74`**。实际恢复4符合启动前规则 0≤4≤33，且原锁归属、完整全行 CAS/精确恢复及最终 protected==baseline 由未变 helper 的真实成功路径共同支持。不是仅凭区间接受，也不是套旧 selected04 的 count37/hash。不能据此断言其余29条均属于某一未读取类型。
- actor.cleaned/runtimeAccessCleaned/closed/principalDeleted=true，retainedDisabled/reusableTombstone=false，forcedRedisSessionCount实际1、operationLogSchemaCount1、errorCount0、diagnostics=[]。
- actor 后独立 originalStateClosure.ok=true/protectedTables105/actorLogResidue0/businessGraphResidue0。现有 helper 先执行一次不可重放 COMMIT及完整读回，再在 actor 清理后再次核 protected/context、余额和编号、日志0/业务图0；余额 metadata 按补偿前进，号码保留已知推进，不伪称恢复成启动前旧 version/time 或 entire-full 零变化。

当前 main `0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff`、helper `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` 与冻结输入相符。旧 offline78/PG13 的已审来源仍适用；本报告没有把 PG 模型9行当成本轮58行实测，也没有重跑门禁。

## 6. A112 九张新图实际视觉与 hash

本审逐张读取九张本 run PNG，均 1366×710、路径唯一且与 child/父原 stdout/closure 列表一致，实际 SHA 全部匹配。共同目录为 `verification/playwright/`，共同文件尾为 `-20261006235232-69d0a053-7a8b-49ce-8d80-02a215079e3d.png`。

| 文件前缀 | SHA-256 |
|---|---|
| a112-quote-tab-own-fixture-isolation | `399da9e724be3d12250ce59a3711a1be0931ea44571abd38b4cfdc0aa830f1e6` |
| a112-a112b-header-sparse-fill | `dd6c69fbfb104b9a6ed7eada3abacc4077fa7ccbeada647727a79fd132d15c64` |
| a112-a112b-header-deterministic-row-scroll | `0e54672dfbebff1a6e4cdac92005e3187c12b43b134cbe1b1fdeb6e510cd4596` |
| a112-a112b-header-independent-column-resize | `04def5b0935277faca4c43d23fa7638461c6a827ce1f2289840534641f13ce0a` |
| a112-a112b-tab-state-preserved | `bee127d9789dacd7583c41b4e8e0c0bebc5532dc13730d74607c80dcedda9fdd` |
| a112-a112b-new-line-blank | `1108a890f0970e01b98e7e2bf564197f6c85942384f621cfec226b76a355f6c1` |
| a112-list-filter-alignment-no-seq | `2a8e3695c82f7cc7ac2ea7fd4013d5e208e9beb7fc877394e112ca5efd92c6d9` |
| a112-entry-stock-columns-horizontal-scroll | `336a522e6bfd6434bdc3b86e2eb3f78dffa6a991504f0a3ce14e0b2fdd337254` |
| a112-entry-filter-alignment-seq-kept | `3e5e429824c87802382f0cc67b3d3dd7196e6950ae0f794935041948fee41b0a` |

视觉范围：报价精确筛选 XSBJ000008 与订单 tab 隔离；一行订单 XSDD000993 的稀疏表体填充；25 条自有订单形成密集行滚动及独立列宽变化；已审核订单 tab 恢复同一单号/CP-001；新增行物料/仓库空、数量/单价0；明细列表无序号与筛选对齐；本通知 FHTZD000471 横向滚动显示库存列，左侧分录序号保留。new-line 图的下拉提示仍处于“正在查询可选资料”，仅按原新增行空值目标接受，不扩称该图证明候选加载完毕。几何/交互结果同时由原 UI 指标支持：isolated1/batch25/requiredOverflowRows13、opened=restored、filterRightGapDelta0。九图不代替事务或身份删除证明。

## 7. 保留失败与下一步边界

首轮父 SHA `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038` 与第二轮 `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d` 本审重算仍完全相同；50PASS/A58FAIL/121未执行、97PASS/A112FAIL/74未执行历史不倒改。本次新增的是原始第三轮 **100PASS/A115FAIL/71未执行** 以及同轮 A58/A112 完整闭合，不能替旧 FAIL 改成 PASS。

原 necessary97 及历史直接证据本次不重验、不重写；它们与本次100项前缀属于不同集合。A115 的实际失败及业务闭合未知保留给独立诊断，不授权清理或运行。主 A220 9/10、full3/3，无自动第四次；不宣称 A220 或全部18包完成，不推进交付计数。本报告接受失败事实和指定闭合范围，不替代失败入口安全认定或新的用户授权。

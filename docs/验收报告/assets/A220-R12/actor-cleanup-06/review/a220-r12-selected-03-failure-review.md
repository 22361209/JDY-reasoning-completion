# A220-R12 selected03 实际失败独立只读诊断

**A220_R12_SELECTED_03_PARENT_CLOSED_CHILD_FINAL_CLOSURE_UNPROVED**

结论：本次真实 FAIL 保持。父运行的十项正式收尾、原 child invocation 全终态和 canonical 释放已有公开证明；业务/编辑锁清理的 COMMIT 收据及紧随其后的 helper 后验成立。失败是 A112 对现有 managed-fence 身份 helper 的调用合同失配：调用 `actor.cleanup()` 时未启用这条路径正常需要的 `allowForcedRedisRelease`。它不是已证明的 Redis 删除失败，也不是新的锁 SQL/UI 失败。

但 child.actorCleanup 与 originalStateClosure 均为 null，wrapper.safeToContinue=false；不能把父 aux.closed、业务 cleanup.ok 或“抛错发生在末尾”替代为该 actor 的具体清理返回值或 actor 清理后的完整105原图后验。当前只能按“父层已闭合；子最终闭合未完整证明”记录，不冒称全部业务/身份安全最终 PASS。

## 原始实际证据绑定

目录 `verification/a220-r12/selected-03/`：

| 文件 | SHA-256 |
| --- | --- |
| parent-result.json | `810cd7a1766d7737db6b8f4d87605077409601dafd81011fecbf4a63b70855ed` |
| child-result.json | `5fdf121ac022fd38526fd38055def8afdbe6d2c9736be33d099c890e953dedf5` |
| closure-review.json | `ed63567f6ed2d51dd73c7a3964e60aa998a2e9f420970b0379c8f330a28ff252` |
| runner-completion.json | `eee7852bfb78236e7711f344b7fee7bf207c38b094e9929b891db21aee096220` |

父 run `be7414a104ce4843bf44ca7e58748488`，原 parent PID27523，launcher实际205.220442秒/exit1；正式 selected expectedTotal1/total1/badCount1/scriptBadCount1/skipped0。唯一 entry 为 A112，19:10:06.766Z—19:12:12.520Z。child `054eecc9-687a-48de-8c76-fbd6e56d249f`，19:10:08.781Z—19:12:09.204Z，位于 entry 内，runnerRunId实际null。唯一原 child `verification/a112-054eecc9-687a-48de-8c76-fbd6e56d249f-result.json` 与保全 child-result 字节完全相等；父 stdout 指向该路径及同一 identity/UUID。closure 中父/子SHA与实际文件一致，没有借用 canonical历史结果。

公开 completed-source/closure 表明 baseHEAD=`65cd14871162f56402cbe3f7aa6973f335a482df`、input/sourcePinsUnchanged=true、strictClean=true、processMetadataComplete=true。实际读取直接来源 SHA：

- main：`2b9efd28cf1c75fb3fd6ca30d142edf8c0ed286fc1e5dbc53da8bf053500e68e`。
- owned helper：`46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a`。
- 既有 auth helper：`7bd3192921e5b2723d2099a4cf60e08fd7e4b48e6e22befc01dc44cfa1de`。

这些与具体计划来源相同；本轮没有改 auth helper，也没有来源漂移证据。

## 已证完成及其层级

child.error=null，15组 checks 字段完整，27CREATE/26AUDIT、两项ACQUIRED/无未决/unknown=false。9个本次UUID截图路径存在，逐文件SHA与closure九项完全相等。本轮只核文件与结构/原源码完成路径，未再逐图看像素，不新增视觉验收结论。

24个公开 browserRequests 中只有两条写入：

- POST `/api/document-locks/salesOrder/XSDD000867/acquire`；
- POST `/api/document-locks/deliveryNotice/FHTZD000427/acquire`。

两者 settled=true/status200、无failed。requestFence=CLOSED/activeCount0。fixtureCleanup.ok=true，精确收据为 COMMIT/总58/业务56/ownedLocks2/原expired恢复37/预留8/protectedTables105；ownedGraphAbsent、originalRowsProtected、numberingPreserved、actorLogsPreserved均true，metadata策略明确补偿并前进、不是回滚未知旧时间/version。

由冻结 helper 控制流，此返回发生在 COMMIT收据及其后capture/保护图比较成功之后，**范围截止 actor.cleanup 之前**。最终 `fixture.verifyAfterActorCleanup()` 没有被调用，不能把这个阶段性后验改名为最终105原图闭合。

父 formal invocation：available=true/sealed=true/partial=false，原run/script匹配，bytes149711、SHA `ba5638348dafef9f98589f1064a161ada5324ed171aba50ac1a28f1eba4b9c48`；Docker intent/active/completed均148、aborted0/pending0（psql139、redis-cli9），spawn intent/spawned均1、failed0/pending0。这里只读公开汇总，没有打开 ledger。

formal十项closure全部true，包括 auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock准备/提交释放、secretScan residueFree。runner-completion与closure均canonicalabsent，closure记parentPIDAbsent=true。父 suiteIdentity 明确是原可复用tombstone：closed/runtimeAccessCleaned=true，principalDeleted=false、retainedDisabled=true；它是 suite 主身份，不是 A112 actor UUID `799e740e-9725-4142-a83a-ca56a2cd2b6a`，两者不能混报。

### operationClosure 的时间范围

child.operationClosure={pending:0,rejected:0} 来自 main:659，在 actor.cleanup 的675行之前保存。随后 `operations.bounded(actor.cleanup())` 实际reject，tracker内部 rejected 会增加，而本字段未刷新。因此公开0/0只证明此前 browser/原请求 drain；不能声称整个 finally 的所有操作没有reject。父真实 invocation终态证明是另一层，不与这个快照混用。

## 确定的报错路径与合同失配

父原 redacted stderr/stdout与child.cleanupError一致：

`isolated regression cleanup required forced Redis release`

栈是 auth `cleanupFixtureClosure:2004` → `Object.cleanup:2628` → main `675`。没有主流程UI error。

1. A112 main:380 创建actor时 `autoManageRequestFence:true`，随后login。auth:2428–2429/2478–2480 打开managed fence并保存requestFenceOpened=true。main:664确认CLOSED0。
2. main:675调用无选项 `actor.cleanup()`。auth:2554只会在已开但未关时再关fence；**2605–2615只在从未打开fence时才自动logout tracked cookies**。当前明确走另一支，没有自动logout。
3. `cleanupFixtureClosure` 的默认 allowForcedRedisRelease=false（1851）；2628–2633把缺省false传入。它先quarantine，再执行既有精确归属的 Redis释放（1873–1894）。forceReleaseRedisSessions:858起基于username归属确证primary/related keys和members，并有精确删除与后续确认；不是本A112新写的任意DEL。
4. 只有当释放过程中确证至少一个 primary hash、且allowForced=false时，1896–1897才记录这条固定错误。它没有立即返回；1899–1907继续两次核Redis残留0，1911–1939继续清日志/删除身份，1982–2005构造完整结果后因已记录错误再throw。
5. main的赋值必须等await正常返回，故throw后 actorCleanup仍null；677行原图后验被同一try中断。最终failure被记录、ok=false，只发布unique child；真实FAIL是正确保留，不能改close脚本把null看作成功。

这是已有helper两种清理模式的显式参数合同与A112新fenced使用方式不一致。浏览器关闭/fence关闭本身不构成正式logout回执；当前初始actor登录会话仍需被这条已审清理路径解除。公开错误能证明primaryHash计数大于0，不能给出精确数量，也不能证明有异常额外会话。没有证据指向生产锁服务、Redis服务故障或时间不足，无需扩展生产/auth/timeout改造。

## actor 当前安全：已证与推断分开

已证：父 auxiliaryFixtures.closed=true。runner:631–645 在child之后调用 `closeAndRecoverRegressionFixtureLedger`，失败即置false；auth:2154–2184逐登记身份恢复并要求closed=true。恢复函数:2011–2054沿精确identity绑定，对仍存在身份显式allowForcedRedisRelease=true，对已不存在身份仍清Redis/日志并核残留。这解释了“子cleanup抛错而父aux仍正常闭合”可以同时成立。

源控制流推断：child仅报这一条forced警告，通常意味着它已做完Redis/日志/身份动作，错误来自默认策略；父又完成了登记身份恢复。这支持没有悬挂父调用者/未终结lease的新证据，也不是继续重复同一业务COMMIT的理由。

仍未证：公开 child 未保存 auth throw对象的 `error.cleanup`；没有本actor逐身份的principalDeleted/runtimeAccessCleaned/forced数量/诊断返回值，父只公开aux总布尔。故本报告不声称本actor的独立具体closure结果或当前DB/Redis全图已重新查询。最终105原图校验没有执行是确定事实，不用上述推断补成PASS。wrapper.businessChecks 的 businessResult/originalRows/ownedActor=false，allPassed=false/safeToContinue=false必须保持。

## 初始最小修复建议及直接复用

仅在A112既有browser物理关闭、drain、无unknown、fence CLOSED0及 business cleanup.ok成立的原位置，复用已提供的显式调用：

`await operations.bounded(actor.cleanup({ allowForcedRedisRelease: true }))`

随后仍要求actorCleanup.closed===true，再执行现有 verifyAfterActorCleanup。该选项只承认这条已知fenced模式所需的确证Redis释放，不跳过精确所有权、Redis零、日志、身份、schema或最终closed错误；不修改auth默认值或父框架、不绕过unknown，不新增HTTP logout/reopen fence，不改业务/锁SQL/原UI断言。

直接同类先例是 `scripts/a58-user-management-regression.mjs:287–311`：browser与caller终结、creator fence关闭、普通自有图恢复成立后，在311行调用 `admin.cleanup({allowForcedRedisRelease:true})` 并要求closed。这只是复用既有调用协议，不承接A58的业务PASS来替代A112。

建议同步做局部安全诊断保全：若actor.cleanup抛错，在继续保留原FAIL的同时只投影 `error.cleanup` 的已审布尔/计数/固定阶段（closed/runtimeAccessCleaned/principalDeleted/retainedDisabled/forcedRedisSessionCount/errorCount等），以及finally末尾tracker状态；不要公开cookie/Redis键/member/原日志/完整私有对象。该诊断不授予清理权，也不得把closed=false改成true。

下一阶段若root确认这项局部修订，针对性直接合同应覆盖实际A112调用传入该选项、先前fence/unknown/business条件未减、其他清理错误仍使child FAIL并不跳过最终原图校验；既有helper未变化不需要无变化重跑其全面门禁。新的实际selected仍须修订来源、预算及独立计划审查，不能把本报告当自动重试或第三full授权。

## root 后续最小安全证据（本代理未执行）

- 如已有保全的安全cleanup对象/父aux逐身份结果，输出仅本run+actor UUID绑定的上述布尔/计数及最终ledger状态；没有则明确没有，不补造返回值。
- 若要宣称事故最终业务安全，需root在既定只读边界核该确切actor的user/role/grant/scope/log/lock和Redis归属计数，以及业务58归零、原37锁与其余保护图的最终匹配；对父suite tombstone正常收尾变化按已证父身份归属单独解释，不能把任意原行差异豁免。无新情况无需重复业务COMMIT或做恢复写入。
- 原FAIL、父/子文件、十项父闭合及wrapper.safeToContinue=false原样保留。新鲜证据若证明最终安全，只能附加新的事故安全结论，不反改这次A112为PASS。

本轮仅读指定公开父子/closure/completion、必要直接源码及9图字节hash；未看私有状态/日志/凭据、未连接DB/API、未操作浏览器/进程/服务、未执行测试或门禁、未修改源码/verification。唯一输出本 `/tmp` 文件。R12仍未验收；主9/10/full2/2、原12/18和既有失败保持。

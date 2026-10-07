# A220-R16 本轮 native 绑定失败与独立终态证据诊断

结论：原完整 native JSON 未在本次已审公开产物中保留；旧 canonical 不能承接。本轮正式 entry 的成功、独立完整终态 recovery、精确匹配的父 stdout 后缀和两张本轮新图，足以另外证明当前合同所需的清理与双视口证据，不需要重跑业务。原 wrapper 的 native 绑定 FAIL 必须原样保留；独立补充应明确它采用不同证据载体，不能声称找回或重建了原完整 native。

限定结论标记：`A220_R16_INDEPENDENT_TERMINAL_RECOVERY_BINDING_SUPPORTED`。

本报告不代替 R16 最终治理、归档和验收保存，不升级 A220/full 或原 18 包完成数。未运行测试、wrapper、DB/API、浏览器或运行态观察；未读取 private 文件；仅检查公开回执、直接源码与两张现存 PNG。

## 1. 正式本轮绑定

- 冻结 HEAD：`8fb1df1736fc4fb9db4a3f76d37cf9a2fd8b41a1`。本报告以冻结 plan、运行完成回执确认该执行来源，未另查 Git 运行态。
- 父 run：`52562aa817bf4906833dfc53c3dfbfb9`，唯一 entry 为 `scripts/a163-cash-transfer-regression.mjs`，status 0 / ok true；entry 时间 `2026-10-07T11:09:48.948Z`—`11:13:02.524Z`。
- terminal：exit 0，279.062963 秒，结束 `2026-10-07T11:13:27.069434+00:00`。这是标准 selected，命令为 `node scripts/run-regression-tier.mjs full --only scripts/a163-cash-transfer-regression.mjs`，不是新增完整 full。
- 正式 parent total/expected=1/1、bad=0、skipped=0；父十项为 true。invocation 的 runId/childScript 精确一致、available/sealed=true、partial=false；Docker intent/active/completed 均232、pending0（psql171、redis61），spawn1、pending0。invocation 摘要 SHA：`d015957d63f4067c769a156f0bd82abb086968405c0be1d99ee3c0e6f5f7f48d`。
- 完成回执记录 inputPinsUnchanged、metadataComplete、canonicalLockAbsent 为 true；正式 secretScan ok/residueFree=true，53 个变化文件，exposed/remediated/classificationErrors/cleanupErrors/residueFiles 均空。此处承接公开实际回执，不新增运行观察。
- 原 `closure-review.json` 的 parentSafe=true，但 allPassed=false、childClosureProven=null、safeToContinue=false、bindingOrClosureErrorType=AssertionError；不能覆盖这些字段。

直接回执 SHA256：

| 相对仓库路径 | SHA256 |
|---|---|
| verification/a220-r16/selected-01/intent.json | 9efa015c09ed81a658fe5bfd1b78c92b8eadf72f17d9d632f72214e67866c5d5 |
| verification/a220-r16/selected-01/terminal.json | 1b23fbb38db3c782cba80b3a3295509b39d7032acf0fd4062f765878293447f2 |
| verification/a220-r16/selected-01/runner-completion.json | 93d218b5710c895b7bb322e74626294eb4fb15d215c121f509f3aa49d96d5dc4 |
| verification/a220-r16/selected-01/parent-result.json | 2e4b2e89d34e797196a6463ae854438ff8668a08734ef52b24a88f06037aa6b0 |
| verification/a220-r16/selected-01/closure-review.json | e9617d6fdefae74c40c0def739c770ed63b8fe6e846ef0b3c3e7ccfb2b3e83ba |
| verification/a220-r16/selected-01/frozen-plan.json | 22844d41294c9dcd3ea662ec3ead5b82d871731b520df9f228e6e6d5d8c39102 |
| verification/a220-r16/selected-01/frozen-readiness.json | 716eea15362c3128214b092b59e1a1ee10a4a3bf8f8d01c59124746adb640644 |

## 2. 原 native 为何不存在于 canonical

A163:18 固定写 `verification/a163-cash-transfer-regression.json`；890—895 行在 finally 完成后写文件、完整 console.log，并在 evidence.ok=false 时设置 exit1。当前 canonical 是 batch `20260809235950-eda884a1`、无 generatedAt，SHA `cb552b53278aceae393f9136346f6301cbf08b959854c5b9105aa3f8053bf835`，不能解释为本轮结果。

runner:299—315 在运行前备份 verification 原文件；928—938 和1030—1037 明确恢复原 baseline。`regression-artifact-safety.mjs:215—241` 从 private baseline-backup 读取运行前 payload，校验后通过临时文件 rename 覆盖 target，并未先保存被覆盖的新 payload。因此这是 artifact-baseline 恢复效果；runner:630—645 的 auxiliary fixture ledger 关闭另负责身份，不是这次文件替换的直接代码路径。

原 close 脚本:51—60 读该固定 canonical，并在54行要求 `stdoutTail == native[-4000:]`；新旧内容不同，绑定拒绝符合实际。close SHA `222cb367a8ba71df76944a8635fdaa8fc0009e163655a7d453a4b0bb70a4908c` 与 frozen-readiness 一致。

runner:716—724 与3497—3541均仅留 redacted tail；3574—3576上限4000字符。已审执行 wrapper 只保存父 stdout/stderr 及该 diagnostic，不在子结果覆盖前复制 native。child guard:1930—1985 拦截/验证文件写入后调用原操作，没有新 payload 归档机制。故现有 baseline-backup 本身不能恢复本轮 native，invocation ledger 也不是完整 child stdout。未读 private，不声称排除了 root 另外制作的独立原始副本；若确有运行时原字节 capture，只能凭其本轮来源另行绑定，不能把旧 baseline 当作它。

## 3. 仍然完整的新终态载体

`verification/a210-r8-recovery/20261007110950-88f3f680/business-recovery/0038-final.json`

- SHA `a6ea6b81e42ee14e315bdf25d90c4ab315a5968cc93e360102ed087a6abdf5c1`；batch `20261007110950-88f3f680`、stage=final、capturedAt `2026-10-07T11:12:53.094Z`，位于 entry 时间内。
- requestsDrained、identitiesClosed、businessRestored、tenantBusinessRestored、sessionsLoggedOut、clientsClosed、roleRemoved、publicBusinessRetained 均 true，phaseErrors=[]；requestOutcomeUncertain/clientClosureFailed/cleanupSqlUncertain 均 false，pendingRequests/pendingBrowserWrites 均0。
- own tenant 恢复事实4行、转账1行、账户2行；fullRowsComparedUnderLock、exactFactSetCompared、unknownDependenciesRejected、independentReadbackEmpty=true，删除顺序为 cash_transfer_fact→cash_transfer→md_financial_account。
- 本run captured own 日志7个，capturedAfterLogout/Drain、exactIdsAbsent、actorRowsAbsent=true，removedCapturedCount=7；角色已移除。
- ownedController attempted/ownershipVerified/ownershipRecheckPassed/clientsClosed/requestsDrained/identitiesClosed/removed/otherAccountsUnchanged/sharedAdminUnchanged/ok 均 true；registered/drained/closedActors=4/4/4，numberedDocuments=1。其最后证据路径为 `verification/a209-r6/a163_main-7e0bd94352ac9edd-009-closed.json`。
- 外部孤立日志 baseline/final=1/1，完整规范集合 SHA 同为 `b5c1775c3ce0bc9b3778b8b6b008f3adc4cd9fd4795599751b31c117aa817891`，originalRowsPreserved=true。不能因此声明外部日志合法、来源已查明，或全部中间瞬时状态被观察。

精确交叉绑定已做，只是读取和内容比较：

1. 父 stdoutTail 长4000字符，SHA `27311db59a95d6dc0e31ed3e18b5ca94b805ee4109ae315bf4ecc47dd5649d51`。其 generatedAt=`2026-10-07T11:12:53.095Z`、failure=null，晚于 final recovery 1毫秒，仍在 entry 内。
2. 尾部完整 ownedAccountSet 与 recovery.ownedController 深度相等，含随机账套/环境中的同一 batch、schema、accountId、schemaOid和最后 closed 路径。
3. stdout 的 cleanup 剩余3012字符，与 recovery.cleanup 的对应序列化后缀精确相等；比较时仅按源码48—59行明确的时序，将内存预期 recoveryPath 由0037推进到0038。实际文件不变：persistRecovery先写数据，后更新cleanupEvidence.recoveryPath，因此该单字段差异是代码合同而非重新创造证据。
4. 此比较没有构造、保存或宣称一个完整 native JSON。特别是尾部出现的 ok=true 属于 ownedAccountSet；不能把它冒认为看到了 native 顶层 ok。顶层成功由正式 entry status0及固定受测源码的退出逻辑支持。

补充已读取 root 在本轮结束后的公开只读 PG 回执 `verification/a220-r16/selected-01/post-selected-readonly-observation.json`，SHA `96d9ec60b8d467dad403f42cec0af395aeef482b1fa33c1f18cf72a3e6202ff0`。其 parentRunId/childBatch 精确相同，checkedAt=`2026-10-07T11:17:31.799983+00:00`、readOnlyTransaction/noOriginalWrites=true、exactActorCount=4；users/rolesLinks/grants/sessionScopes/actorLogs、role/permission/account/accountGrants/namespace 各0。外部1条完整行与10:26只读观察深等，行SHA `b4fffe7c99c53815ed4059799ccbe0f249da16c0e5515faff1c7ebc6a9b10f43`。这补强精确对象事后无残留及外部行保持；该投影明确不证明 Redis-session 全图、全库零业务变化或丢失 native 恢复，亦不证明外部异常起源/合法性。本报告未自行连库，也未读取原私有观察。

其它本轮新文件位置：同 batch 的 business-recovery/0000—0038 共39份；`verification/a209-r6/a163_main-7e0bd94352ac9edd-000-intent.json`—`009-closed.json` 共10份；以下2份 PNG。文件名清单不等于逐份内容审查，本报告只读取必要 final 数据，不复制完整历史行。

## 4. 双视口实际 PNG 与限制

| 文件（verification/playwright/ 下） | 尺寸 | SHA256 |
|---|---|---|
| a163-wide-cash-transfer-20261007110950-88f3f680.png | 1440×900 | d47b714c7d0743f5ab892582be4d374f0341e28488ca7a9d87591e38cda04ffd |
| a163-narrow-cash-transfer-20261007110950-88f3f680.png | 390×844 | e57536555789502df8e228c03c7cebb3bd1b4140ef2a9031df1fb37c261c4ee8 |

两图均已实际打开查看。宽屏显示 ZJZZ000010、当前 batch 的转出/转入账户及备注、CNY/12.5、草稿/v4和“反审核成功，双边资金事实已完整回滚”。窄屏显示资金转账空白录入表单、保存后自动生成、账户占位与草稿/v0；右侧内容有水平裁切，不能声明其响应式布局完整，也不能声称窄屏独立完成宽屏生命周期。

源码535—554精确生成这两个路径并登记 viewport；宽屏在完成保存→审核→反审→审核→反审之后截图，窄屏只做其既定页面/候选集合合同。正式 entry 成功与实际新图支持原脚本这次执行通过；完整原 native 内的 browser.session、selectorHttp、snapshotPaging、permissions、deniedWrites 等明细没有因此恢复，不能伪填这些字段或从旧 canonical 借用。

## 5. 验收处理建议与剩余边界

冻结 docs12/本包计划要求的是本run完整业务/角色/actor/tenant清理、外部完整集合保持、父十项与双视口新图独立审查，并未要求只有固定 canonical 才能承载这些事实。因此可以保存一个明确标为“独立终态 recovery + 原父后缀 + 实际 PNG”的补充回执，绑定上述文件原字节和受测来源，用它承接这些义务；无需恢复数据库或重跑 A163。旧 wrapper 的强制 native-tail 绑定没有通过，原回执应保留 FAIL/null/false，补充回执不得叫 child-result/native 原件。

在保留本报告列明的详细 telemetry 缺失和窄屏裁切限制时，没有发现阻止这一独立清理/截图证明的新增事实。若最终验收额外坚持“本轮完整 native 原字节必须交付”，目前已审证据达不到该项：需 root 既有真实原字节副本才能补齐，不能从 recovery、tail、源码重新拼造，也不能借旧 canonical 或重跑补齐。

公共夹具禁用保留及编号推进是原R8明确允许的行为；businessRestored/publicBusinessRetained 并存不是整库零行或序列回滚。本报告不推断第五full/主第12已授权，不把专项 exit0 自动改写主包119PASS/1FAIL/52未执行及旧四次 full 结论。

## 6. 当前来源 pins（与本轮 frozen-plan 对比一致）

| 路径 | SHA256 |
|---|---|
| scripts/a163-cash-transfer-regression.mjs | ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| scripts/helpers/regression-artifact-safety.mjs | 5a31ec39a06bd9ae59f7fa4beedfad2869729aa0a3877a8ee12226f6b934f6f5 |
| scripts/helpers/regression-child-process-guard.mjs | f7ed04ec1a499e89b32d8cd1bd6619a138807ecf0623e2ba4cc5ac9d8a147c27 |
| docs/12-当前批次验收清单.md | fd50906db74a50b38ce1c8acd75081c0d8e1dd33ecbdf2f8fbd9571a8e82780e |
| docs/plans/erp-remediation-a220-r16.md | e982acd7bedc8f96006bd68f1e50fdcaca2e79405ca00a730a8581f1d42b2a77 |

执行 wrapper 原字节 SHA `3151c38d21e2adf80ffc3e61c94d23b5a228fd6000c9d6bc879a2ca5bf6f0347` 与冻结 readiness/intent 一致；本报告仅静态阅读，未执行。

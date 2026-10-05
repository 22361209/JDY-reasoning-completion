# A220-OUT-01 browser-01 失败只读归因

结论：**本轮标准 suite 为 FAIL，不可验收。首错高度确定是既有 A220 岗位脚本的 signed-zero 期望错误，不是本次 CSV 下载改动引入的产品失败。** 销售 R 的真实单次整单 CSV 下载已通过；岗位矩阵仅完整完成 3/28，RV 的实际反审已发生但核验未完成。子清理未完成，父级安全收尾由 root 独占处理。

父 runId：3aefbca6e17245eb80810a39e2595a5f；子运行关联 ID：c954baed9be1276f。只读来源为 `verification/a220/roles/c954baed9be1276f/result.json`、其精确 lastStage 指向的 `0166-final-diagnostics.json`（SHA 已匹配）、冻结脚本及与检查点 fd985f82 的指定函数比较。raw runner 日志仅筛选脚本堆栈行号，未找到可用堆栈；未复制日志原文或身份/凭据/角色原行。未运行测试、浏览器、API、DB/Redis、服务或仓库写入。

## 首错和因果链

1. 子结果的 primary failure 为 `phase=domain-sales`，AssertionError 内容为 actual `0`、expected `-0`。15 条已记业务断言，matrix 仅 sales/R、RC、RA 三项成功；sales/RV 已截图，尚未写入成功矩阵。
2. 精确私有回执中，真实 browser `POST /api/sales-orders/XSDD000003/reverse` 已有 RECEIPT，HTTP 200，响应 status=DRAFT。同一工作单在脚本 expected 快照中仍是 AUDITED，原行 qty 合计为 1。只摘这些非敏感字段，没有再请求服务或数据库。
3. `scripts/a220-document-role-regression.mjs:616–619` RV 真实按钮调用进入 `confirmDocumentWrite`。第 304 行对 salesOrder 的库存方向选 0，然后计算 `0 * 1 * -1`，结果是 `-0`。第 312 行新增流水为空时 reduce 初值为 `+0`；第 2 行导入 `node:assert/strict`，其 equal 对两个有符号零判不相等。该唯一匹配的计算和真实执行路径，精确解释主错误。
4. `adopt` 第 218–222 行在 validate 成功后才更新 fixture.expected。第 312 行异常使 expected 保持 AUDITED，而实际写入已是 DRAFT；私有 cleanup/release-locks 诊断明确记录同单 status AUDITED→DRAFT、version 2→3 和新增成功 REVERSE 日志。`releaseLocks` 第 680 行的全快照一致性检查因此在释放锁前拒绝。

根因置信度高：实际回执、角色阶段、错误值、快照滞后和唯一数学表达式全部吻合。保留限制：现有结果没有记录原始 JS 堆栈，本报告不伪称拿到了“实际312行”堆栈；结论由源码及本轮实际证据联合定位。

## 与本次下载 diff 的关系

`confirmDocumentWrite`、`releaseLocks`、`cleanupFixture` 三个完整函数与 fd985f82 字节一致，signed-zero 逻辑已在主包检查点存在。当前脚本 SHA `66e53c9087ddb146de6103332d93a57a22674e532d58fe1b4ab8aa8f1ec28885` 与本轮 sourcePins 一致；22 个记录源码的当前 SHA 全部匹配。本包脚本改动为 outputUi 第 528–537 行实际下载次数、文件名、字节和截图证据，没有改写反审、库存或快照收尾逻辑。

这是既有测试正确性 P2。后续最小修正方向是非库存类型直接保留 delta=0，仅对原有 otherStockIn/materialIssue 计算有符号数量；继续保留第 310 行库存总量、第 312 行流水合计与第 313–314 行流水条数严格断言。不能通过放宽 strict 比较或跳过反审后检查解决。此处仅归因，不实施，不把本轮改判通过。

## 本轮已经取得的下载/打印事实

- actual-document-download：downloadCount=1，suggestedFilename=`sales-order-XSDD000001.csv`；实际文件 393 字节，文件 SHA 与记录 SHA/responseSha256 均相等（`10eb88e37a4f75ebc12e7a3a34d37ccfd7e49826274e4b3751afd88967084df9`）。真实列表下载文件也存在且 SHA 匹配。
- 原断言已记录销售 R 整单下载通过，并有 `salesOrder-R-document-download.png` 及 DOM 证据。没有 A220-OUT-01 “下载次数0”失败项。
- actual-print-popup：PDF 3775 字节，真实 HTTP200、PDF 魔数断言和 blobPopup=true 路径已走通。这只覆盖本轮销售 R，不延伸到未执行角色和其他域。
- 本报告未将文档截图视为全岗位/全产品验收，也未将单场景通过替代 suite FAIL。

## 子清理事实与未决边界

子 startedAt 2026-10-05T20:49:11.839Z，endedAt 20:53:11.750Z，239.911 秒。结果记载 clientsClosed=true、unknownWrite=false、recoveryFailed=false。单个夹具 loggedOut=true、drained=true；controller 记录 ownershipVerified/ownershipRecheckPassed=true、registeredActors=6、drainedActors=6、closedActors=0、identitiesClosed=false、removed=false。cleanup.errors 为 release-locks、fixture-preserved，cleanup.ok=false，ownedRolesRemoved=false。

第 786–794 行在 release-locks 失败后仍执行 logout/drain，但有错误即不进入业务删除、身份删除、角色删除和 schema 删除，并保留夹具。`recoveryFailed=false` 只表示私有证据持久化未失败，不代表恢复已完成；`unknownWrite=false` 也不等于业务恢复完成。

protectedChecks 含 final，说明该函数覆盖的原业务表行摘要、原 admin、排除本run自有项的角色/权限、目录已比对通过。随后第 841–844 行完整 public operation log 基线比较失败；本次未清身份等产生的日志仍存在，不能据此宣称原日志全量回基线。报告不对所有日志差异重新分类，不扩大成现场完整数据恢复证明。该异常还使脚本内 sourcePinsUnchanged 字段未落下，但本次只读已独立逐一核对22项当前SHA一致。

父退出、canonical owner cleanup/childPid0 及锁仍在是 root 提供的当前收尾事实；本报告不复审父级状态、不释放锁、不触碰身份/角色/schema。应保留本轮 FAIL 和全部实际证据，先完成 root 的精确安全收尾，再按既有范围治理处理测试 P2；不自动重跑。

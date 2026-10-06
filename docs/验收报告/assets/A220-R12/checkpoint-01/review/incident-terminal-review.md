# A220-R12 旧事故恢复实际终态独立审查

结论：**A220_R12_INCIDENT_RECOVERY_ACTUAL_TERMINAL_REVIEW_PASS**。本批公开回执支持已批准事故专用补偿实际完成、恢复应用并释放独占 claim；本次范围内无阻断。仅接受旧 child `b9cb4447-2668-45e1-abf3-681af58f7c68` 的精确恢复，不等于 R12 新脚本验收、A220 验收或第二 full 全部业务数据零变化。

只读本批公开 safe 文件、归档执行器及两份既有 review，并核对已审生成器哈希；未读 private/raw SQL/原日志，未执行 DB/API/测试/运行控制，也未重新扫描历史。以下实际数据库结论来自精确绑定执行器产生的安全回执和公开读回证明，本代理未另行查询数据库。

## 来源及候选绑定

| 对象 | 实际 SHA-256 |
| --- | --- |
| candidate-safe.json | `1af8d1741a17506232fb49ae419f7fe02c5739f375c8f7f7613e0abe79d6354e` |
| executed-wrapper.py | `2307c85077c477d845ee0c7dcb4e2734fa8f81baa213a4866d5231492227ad9c` |
| concrete-review.md | `1cb775b3dd26e2079fc7d0b93fb83e8873321f50a7418d6f7efc58280c6b82a4` |
| executor-review.md | `5b4dd595e61ee4c8af31095295e006c781d43958a010cfb425aef7f88af0b60f` |
| intent.json | `3e0ee6776c82ce840d3eacf064dc89e2bd9136c3c55a3c680883e2816080221d` |
| result.json | `2590676af62a305177c0a7fa65fc99e466e0362ac952280af7ccf45062e0b799` |

intent 中四项候选/review 哈希与目录实际字节全部相符；两份独立接受 marker 均在，且明确绑定最终版本。generator 仍为已审 `e82c125cde39bf00afe3f62a34ed88b3003513524155c1782639fcfcf2dc826c`。candidate 的 `safeToExecute:false / mutationExecuted:false` 保持历史候选事实，实际执行另由本批回执证明。

冻结来源 HEAD `272d7d47dee4be27319bc0fdba52f38b9a1cd6c2`，intent 保存 1045 source pins；runtime-after 记录执行期间 pins 保持。此次未拿后续可能变化的当前源码反推或覆盖当时证据。

## 实际生命周期

逐项核对 16 个带时刻的事实，顺序一致（以下 UTC）：

- 17:19:54.066219 intent；17:19:54.764383 启动既有 `dev-down.sh --isolated`，17:19:55.337672 exit0。
- 17:19:56.325413 quiescence：已登记旧 PID 95581/95769/96045/96076 全部终结，8080/5173 无 listener，其他 DB client 为 0；停应用后的完整图、context、metadata、105 表保护与计划相等，canonical 独占。creator 另有 DB scope/session 与 Redis primary/related/expiration 全零回执。
- wrong 17:19:56.532647→56.617644，exit3、真实精确 CAS refusal、远端终态确认；随后 fresh 完整 before 不变。其 SQL SHA 对应批准的仅将 expected balance.version 1135 改为 1136 的负向。
- rollback 17:19:56.994966→57.518593，exit0、stderr 空；执行器核对位于 ROLLBACK 后的完整 terminal 回执，随后 fresh 完整 before 不变。未将回滚中的临时删除计成提交。
- commit 17:19:57.893454→58.417530，唯一一次，exit0、stderr 空、remoteTerminal 和 commitTransportTerminalReceived 为 true。固定 SQL SHA 为 `5359a29fb9aa33d30be0fdf333fdcf06827542ed2dc844937608c6bd2d586c97`；执行器强核 terminal=COMMIT、54 行/8 预留/105 表完整回执后再独立读回。
- 17:19:59.056735 recovery-safe 完成；先重新核 source/runtime/原 Docker 与 client0，再于 17:19:59.302724 启动唯一 `dev-up.sh --isolated`，17:20:21.919983 exit0；17:20:22.023299 在 claim 内完成 runtime/source 证明，之后释放 claim，17:20:22.304545 生成最终 result。

记录的恢复计时为 **27.543702709 秒**，最终 result ok=true，与执行器 exit0 终态分支及 root 提供的实际 exit0 相符。intent 到 finishedAt 的墙钟跨度为 28.238326 秒；计时器在前置 runtime-before 采集之后启动，两值不冲突。commitReceiptVerified/completeRecoveryVerified/runtimeVerified/applicationsRestored 全 true；outcomeUnknown/appOperationUnknown/canonicalClaimRetained 全 false。没有第二次 COMMIT 或自动重试路径被实际采用。

## 恢复结果与保护

`recovery-safe.json` SHA `68b134885c45214d671fa10fdf0ded701982be3647e1bacba1c55bce92232973` 支持：25 order + 26 order_line + 1 notice + 1 notice_line + 1 精确 RESERVE，共 54 行归零。105 表其余原行及编号数据保持；事务内前后完整行摘要、context、metadata 相等，异常即拒绝，目标删除数量精确。不是依据单号区间或 prefix 清理。

仅 balance `1acf9f50-1b5c-44d7-9041-8305e07ea0e2` 补偿：onHand 338561 不变、reserved 883→875、available 337678→337686、version 1135→1136；其他整行字段保持，updated_at 在事务 CAS 中严格等于 transaction_timestamp。`oldMetadataRestorationClaimed:false` 正确保留：没有 pre-A112 balance 元数据快照，不能声称恢复原 version/updated_at。

`runtime-after-safe.json` SHA `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2`：新 backend PID 94725 / frontend PID 95049，cwd 对应本项目 backend/frontend，四项 HTTP 均 200，build fingerprint `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505` 与冻结运行身份一致；原 8 容器/11 卷保持，isolated-runtime-state SHA `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d` 与 intent 一致。新 application-state 为真实重启后的新 PID 状态，不冒称旧应用进程仍存活。

`canonical-release-safe.json` SHA `93a046a952976cf67bf4d1199b2cad5a00d61d847693bf77da335ca5e37c7f21` 记录来源/runtime 证明之后释放且 canonical absent，与执行器顺序相符。

root 追加的 `post-runtime-readback-safe.json` SHA `86e04ed40689b15f46741608e280c2e1e3ca19f12dc6f5a2908037408cfcb0dc` 记录应用恢复后完整 graph/context/metadata/protected state 与 COMMIT 后读回完全相等、owned0、105 表保护及精确余额仍成立。它与 recovery-safe 共同绑定私有 after 回执 SHA `83305e05005a454f6f9f089f6c8a67cd171741ffbd290c472920fafba15004ed`，使用的只读 SQL SHA 与候选 after SQL `2b156e26b8f4ecc3f07f9ef639d9706713aec3b595c75bff787d4ec842628ca4` 一致。该补充证明不要求或暗示再执行补偿。

## 保留的边界

原父 `5c16e44b2f09466f99f10de69cb26e61` 的第二 full 仍是 **97 PASS / A112 FAIL / 74 未执行**；本计划继续绑定原 parent/child/closure SHA，执行器不改写该证据。未执行不是 FAIL，事故恢复不能把 A112 改为 PASS，也不补充其未到达的滚动/截图验收。

主 A220 **9/10 提交、full 2/2、未验收**；历史必要 97/97 与本次 full 的 97 PASS 集合不混计，不计 13/18，不增加第三 full。此处“105 表保护保持”仅指本次事故补偿前后，且明确排除 54 owned 行并只对指定 balance 作约定变更；不能外推为第二 full 启动前后全部业务数据零变化。后续新 A112 实现与标准 selected 验收仍是 R12 尚待完成的独立义务。

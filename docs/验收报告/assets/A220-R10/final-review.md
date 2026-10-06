# A220-R10 精确恢复终态独立审查

结论：**本 run 的业务、辅助身份、suite 恢复执行与终态证据通过独立只读审查，未见未解决的恢复阻断项。** 该结论可用于后续新增证据完整性检查、报告归档、文档治理及本地提交；不替代这些尚未提交给本审查的交付步骤。

审查对象仅为父 run `2d2054e2bfc14a0395faa54ab70472ce` / A200 `A200-a19d07c6cf65`。本审查读取安全回执、已有独立审查稿和相关执行器，并核实际文件 SHA；未读取原 private/context/凭据或数据库原行，未执行 DB/API/恢复/回归/进程操作。原 `/tmp/a220-r10-recovery-review.md` 保持冻结 SHA `170240c5c6e65fba1ae229220b1d849ac9b4f0c84e137fc7eb291f748627e0cb`。

## 证据链与精确来源

| 证据 | SHA256 |
| --- | --- |
| business rollback receipt | `143586a488d5ccacd529be1cb750640b606de5e472d39beeea61ffc4aa5474e2` |
| business commit receipt | `5e32daf6c30a48e9e82a470acfff4b9ef2fa41c880475aa054bf7f8700bcfba5` |
| identities close receipt | `844e4516df8159cf099fd60710d847c84a94be774323f66d8106af4a37eb9650` |
| identity static review | `9b932dc561eba18b48ca118919b04d47d908e84eab78e9422822ccdd97bbb85f` |
| suite RECOVERED receipt | `5365e150717fb7beead67559091a1535775be043b31617f2f8b220ad1bcad6f7` |
| suite static review | `cebbadc76c1f2e6789d96a5dd34e161e0ef6d015d2038fbc1013489793bb75b7` |
| independent final-state safe readback | `bf17b14b7ceb75b15c74154a721b26bb131c2de9e275f5891150021ab00a6000` |
| final runtime receipt | `7f8a14544c895bf2f8694ffd73ed4d57daed2de3b6964d1774a5af7139b61c46` |
| controller-stopped safe receipt | `d4154c42968a6c2b96bf7afb892efdff1f1c3c4922640618117fcad6357de9da` |

已核执行器实际 SHA 与回执/独立批准稿一致：业务 `23c5096cb004f2743d6fec41389ffdde49e83540e874b7c727c833f3ee54bd0e`，身份 `2fdd44db56c761aefdcbebd11f4d1cbf8de27e4fcbbbc6e75a00cd71fbfbab86`，suite `9efd9fb6a2a906caea7e7788452e93be99b7611a87b2e00ac26a20d768285df9`。后段分别固定前段 receipt SHA，父 run 一致；suite 终态读回再固定真实 RECOVERED receipt SHA。

## 105 表与 7 序列的分阶段保护口径

这些数字代表每阶段覆盖的表/序列范围，不能误写为各阶段排除同一组 owned 行、或者所有阶段的 protected 摘要原值都应相同。

1. **业务阶段**：只排除本 run 的 12 表 13 行及两把精确编辑锁。两身份及已确认的 role/account/scope/log 引用仍完全留在 protected 范围内。先 rollback 后 commit；SQL 分别 74613/74609 字节，均小于 122880。每表精确行数、完整 before CAS、business 全零、剩余引用恰等原已知身份引用、105 表非 owned count/SHA、metadata 和 7 序列均由事务内检查及事务外独立读回证明。
2. **身份阶段**：以前段真实 commit 的完整 after 快照为起点，受控排除这两身份、其 role/grant/scope 和符合严格 actor provenance 的操作日志；未知/NULL actor 的非 owned 行仍受保护。两 UUID 的 principal/runtime access/fence 均关闭，业务与全局已知引用为 0，非 owned 行保持、7 序列不变。这里允许的变化是该阶段已经批准的自有身份图删除，不是原数据漂移。
3. **suite 与终态阶段**：将当前完整 capture 与身份收束后的 `post.global` 逐值比较，suite 收尾期间无新增 DB 排除范围。RECOVERED 后独立读回再次报告 `entirePostIdentitySnapshotUnchanged:true`、业务与引用 0、105 表/7 序列。原 suite 专属身份不在两辅助 UUID 删除范围，作为非 owned 状态被保留；本审查未额外读取其原行，状态依据沿原 suite 收束证据及完整快照保持合同。

## 两辅助身份闭合

- 管理员 `c790236b-5557-4d4a-9913-94e47b32313f`：实际 generation 2，CLOSED、activeCount 0、principalDeleted/runtimeAccessCleaned/closed 均 true，未保留 disabled 辅助身份，forcedRedisSessionCount 0。
- 辅助财务 `b0593538-7383-4a00-b3e9-1f36adc35290`：实际 generation 0，同样 CLOSED/0、principal/runtime access 均关闭，forcedRedisSessionCount 1，errorCount 0。
- 两份逐身份 safe 结果与合并 receipt 一致，没有从管理员已 disabled 推导财务已 disabled。此前管理员 ledger generation 0 请求发生 409 expired、按明确 claim current generation 2 成功排空的记录继续保留。
- 身份最终回执绑定真实业务 commit，报告 `remainingKnownReferences:0`、`nonOwnedDataPreserved:true`。随后 suite absent 分支再确认两身份不存在、各 forcedRedisSessionCount 0，与先前财务清理一次会话没有矛盾。

## 未密封 ledger、artifact 与 canonical

原 ledger SHA 为 `4d060594672c7d2418809aa4ad33a3b476ee15869127366bc96a9dd21158cba8`，只有原两条注册，原状态未 seal。suite 程序以 `writer:null` 调用现有 closeAndRecover 原语，要求 2 registrations/2 identities 全部 absent/cleaned/closed，且结果身份字段逐一匹配原账本；随后 `removeRegressionFixtureLedger(requireSealed:false)` 在原 SHA、完整 live claim 和 owner CAS 下移除。`originalSealed:false` 是实际事故账本的恢复路径，不是漏写成功 seal，也不能把旧诊断中的概括“ledger密封”照抄成已发生事实。

`ledger-removed.json` 明确 removed true，绑定 ledger-close safe SHA；原账本已另行私有保全。未手改原账本内容或伪造 CLOSED/seal 记录。

artifact intent 与 suite receipt 一致：5 件 A200 原件和 6 件变化文件先按各自 index/bytes/SHA 保全，再沿原 8871 项 artifact baseline 恢复/清理；最终 `artifactChangedFiles:0`、residueFree true、无分类/清理错误。敏感检查范围严格限定为零变化 verification artifacts、generic/仍可用精确 secret 扫描；排除 mutable service logs，没有声称扫描已被销毁的原密码。

suite 程序使用原 owner/完整 live claim 和既有 relocate 原语整体移出 canonical，保留原目录身份、owner、claim、execution/artifact baseline 与 backup；未递归删除 recovered 目录，含 token 的实际恢复路径不公开。真实 RECOVERED receipt 报告 canonicalAbsent/recoveredDirectoryPresent，随后独立读回确认 recovered 目录身份、原 owner 和最高 claim 不变，private 为空、原父进程不存在。

## 资源、运行态与时间顺序

suite 资源检查以固定原 runtime baseline SHA 复用明确 Docker binary/socket，完整比较 daemon、8 个原容器的 ID/name/status/startedAt/image/mounts 及 11 个原卷，并在关键动作前后重复核验。回执为 8 容器/11 卷保持，不包含 DROP、重启或卷删除。

最终 runtime safe 记录四个 HTTP 200：8080 actuator/系统 health、5173 代理 health/首页；两系统 health 为 UP，fingerprint 均为 `2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726`。监听 PID/cwd 为 8080→8707/backend、5173→9005/frontend，记录 `applicationRestarted:false`。本代理只审该安全采集结果，没有自行探测服务或重启。

终态时间顺序一致：

- 04:41:19.878Z：suite RECOVERED 回执，canonical 已移出，controller 仍活着。
- 04:41:46.901Z：独立终态读回，canonical 缺失、原 owner/目录/claim 保持、private 空、完整 post-identity DB 快照未变。
- 04:41:57.942Z：controller PID 20918 已退出，canonical 实际仍不存在。

所以早先回执的 `claimControllerAlive:true` / `controllerAlive:true` 与最后退出没有矛盾。controller 旧 stop 输出的硬编码 canonicalRetained 文案不作为事实依据，以后续实际文件系统观察为准。

## 最终结论与仍保留的事实

R10 的精确恢复执行证据已闭合：自有业务/锁归零，两辅助身份及已知引用归零，原非 owned 状态/资源保持，artifact 回到原基线，原 ledger 通过 absent 恢复路径移除，canonical 安全移出且控制器退出。此结论属于所列 root 安全回执与源码合同的独立审查，private 全量值由已固定程序比较，本代理未直接读取 DB/private 原文。

原父 exit 1、A200 已真实启动、A202 未执行、A200 独立 result/原 before-cleanup/failure 图缺失、首次子失败根因未知继续保留。不得改写为 R9 已证实缺陷、普通业务断言失败或 A200 PASS；没有发布标准 latest，也没有重跑回归或新增 full。主 A220 必要覆盖 **41/97**、full **0/1**、原 18 包完成 **12/18** 全部不变。

R10_RECOVERY_FINAL_EVIDENCE_VERIFIED

# A220-R10 辅助身份精确收尾独立静态审查

IDENTITY_CLOSURE_APPROVED

批准候选：`/tmp/a220-r10-close-identities.mjs`

精确 SHA256：`2fdd44db56c761aefdcbebd11f4d1cbf8de27e4fcbbbc6e75a00cd71fbfbab86`

本次只读核对候选、已读 context 源码、regression-auth/fixture-ledger 相关 helper、源码 plan pins 和安全业务 receipt。未读取任何 private/context.json，未访问 DB/API/进程，未运行候选、回归或恢复动作。本批准仅是该字节版本的恢复前代码 review，不代表运行收尾已完成。

## 审查结论

- 业务前置固定真实 COMMIT receipt SHA `5e32daf6c30a48e9e82a470acfff4b9ef2fa41c880475aa054bf7f8700bcfba5`，我已只读复核此 SHA 和安全字段：本 run、commit、15 行、独立读回一致、105 表/7 sequence。程序执行时继续绑定 queries SHA 和 afterSha，并将当前完整 capture 与 business after snapshot 比较后才进入身份阶段。
- 原 ledger 必须绑定已保全原始 SHA；最终候选已固定 `4d060594672c7d2418809aa4ad33a3b476ee15869127366bc96a9dd21158cba8` 并与 context 当前验签 ledger.contentDigest 比较。这样同时保留事故来源、现存字节、签名链和两身份范围的绑定；仅比较两个可变化副本不够，已修正。
- sourcePins 固定当前 HEAD/干净源码树、plan04 SHA/相关源码字节和 context SHA；每个身份动作前仍 verifyClaim，并由 context 核原 owner SHA、活 claim/fingerprint、同一容器 ownership 和无匹配 writer。
- 两身份按当前 before.identityRows 中实际 generation 与 claim fixtureTargets 一一核对，sentinel/username/displayName 匹配，使用现有 manageRegressionRequestFence 对该 generation 确认 CLOSED/activeCount0，之后才调用 recoverIsolatedAdminSessionFixture。此路径不依赖旧 ledger generation0 的泛化 409 重试，也不创建新身份或改写 ledger。
- 最终窄修已在 auth import 前固定 PG 容器为 ctx 内核实 ID，JDY_POSTGRES_USER/JDY_DATABASE_USER 为 jdy、数据库为 jdy_erp；Redis 固定 ctx ID 和 DB0。只读 capture 与 helper 实际写目标因此使用同一已核实运行资源，原“读固定 ID、写继承别名/环境”缺口关闭。
- helper 沿现有精确 username/userId/displayName 合同隔离身份，撤 role/grant/scope，按 Redis 用户归属和严格 actor provenance 清理，最后删除 disabled identity。候选要求 closed/runtimeAccessCleaned/principalDeleted 且 !retainedDisabled；两身份 retainQuarantinedIdentity:false，父 suite tombstone 不在两 UUID 中。
- protected 摘要只排除本两身份、其 role/grant/scope 和涉及这两 UUID/用户名的操作日志。最终候选使用 NOT(COALESCE((owned filter),FALSE))，所以 NULL operated_by/actor_username 的非 owned 行仍在保护摘要中；该早期缺口关闭。helper 的日志 provenance guard 会拒绝涉及 owned UUID/username 的不一致 actor，不能凭 OR 排除范围扩大删除。
- 后置比较全部 protected 内容/计数和 metadata；要求两身份及各 residualCounts、business、global references 归零，7 sequences 与 business after 不变，再次核 claim/sourcePins 后才写成功回执。helper 中途失败可能留下已隔离/已删除的部分状态，但候选停止并保留私有错误/阶段回执、ledger 和 canonical，没有整体重试循环；未知结果必须由 root 读状态决定后续。
- 无 ledger 删除、seal、owner 改写、canonical 迁移或新 suite；本 review 仅批准此两身份关闭步骤。后续 suite 收尾仍需独立核 artifact/保全/claim 并按既有迁移 helper 完成。

当前无未解决的候选代码阻断项。原 A200 FAIL、缺失原结果证据和主 A220 41/97、full0/1 均保持。root 执行此精确版本后，必须依据新增安全 receipt 和独立终态读回确认完成；任何 SHA/owner/claim/目标资源/身份漂移先停对应动作。

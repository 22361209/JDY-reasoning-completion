# A220-R10 最终 suite 收尾独立静态审查

EXACT_SUITE_CLOSURE_APPROVED

批准候选：`/tmp/a220-r10-close-suite.mjs`

精确 SHA256：`9efd9fb6a2a906caea7e7788452e93be99b7611a87b2e00ac26a20d768285df9`

仅对此字节版本作执行前静态批准。本次只读候选、已读 context/helper 源码、plan04 及安全业务/身份 receipt；未读 context.json、private 原文/私有索引、运行态，未执行候选、API、DB、Docker、回归或恢复。本稿不构成最终恢复完成回执。

## 核对结果

1. **前置证据绑定成立。** 业务 receipt 固定 `5e32daf6c30a48e9e82a470acfff4b9ef2fa41c880475aa054bf7f8700bcfba5`，身份 receipt 固定 `844e4516df8159cf099fd60710d847c84a94be774323f66d8106af4a37eb9650`；我已只读验证二者实际 SHA 与安全字段。程序校验 run、15 行/独立读回、两身份删除/运行访问关闭/fence/非 owned 保持及业务回执关联，再固定 queries SHA、身份 afterSha，以现时完整 capture 对 post.global 逐值比较。
2. **源码与当前树固定。** HEAD `48d4db99a5769b59993c92b68b3cfaa3027e4f39` 与干净工作区是动作前硬检查；plan04 实际 SHA 为 `e0b5c83fffc29e62714729d27857079958375481a8a92b9633c88db808de452e`。只读解析确认其 172 currentScriptPins + 867 sharedSourcePins = 1039；程序逐一验字节，并固定 context SHA `1591403d638cce97373fc76acb21ebe31bcd5c1b71b67e733dc81645050f12e4`，在关键阶段重新检查。
3. **现有资源保持合同复用正确。** 资源函数使用明确 Docker binary/socket，固定原 runtime 文件 SHA，完整比较 daemon、全部容器 ID/name/status/startedAt/image/mounts 与全部 volume inspect 值，并在初段和 ledger 删除前各作核验。它按固定原 baseline 检查本案既有 8 容器/11 卷，而不是复制 R6 的 DROP/lease/detached 操作；回执数量来自固定 baseline。私有 runtime 内容及现场资源未由本代理读取，本审确认的是程序检查合同。
4. **保全先于 artifact 变化。** 程序固定五项 A200 保全 index SHA，逐件验原 bytes/size/SHA；固定 delta index SHA、run、6 文件、无缺失 baseline 文件，并逐件验证副本。原 ledger 私有保全副本与当前验签 ledger 同时绑定 `4d060594672c7d2418809aa4ad33a3b476ee15869127366bc96a9dd21158cba8`。snapshot 当前 verification 后，所有新增/变化普通文件都必须命中已保全 delta 的 path/size/SHA 才允许 restore/purge。私有索引内容未由本代理读取，执行时程序会严格核验其冻结 SHA。
5. **账本来源和 absent 合同成立。** 原两条 PREPARED/generation0/retainQuarantinedIdentity:false 由固定 context 的严格 scope 及当前 digest 验证，额外拒绝 partial/sealed。auth import 前 PG/Redis 均固定到已核实容器 ID，DB/user/Redis0/socket 明确。`writer:null` 下 closeAndRecover 返回必须为 closed、2 registrations/2 identities/2 results，各结果 absent/cleaned/closed/run-unique-admin、forcedRedisSessionCount0，四项 identity 字段与原 entries 一一相等。已删除身份分支不要求不存在的 principalDeleted/runtimeAccessCleaned，也不会调用旧 generation0 fence；调用后再次全 capture 等于 post.global。没有伪造 CLOSED/seal 或新私钥。
6. **artifact 原基线受到保护。** baseline 从原 owner reference 读取并验 digest/dev/ino/entryCount，且必须与 delta baseline SHA 一致、latestPublication 为 null。沿既有 restoreBaselineBackup → purgeChanged → secretScan，要求零 purge error/residue、secret ok/residueFree、零 changedFiles/分类或清理错误。扫描范围准确声明为零变化 verification artifacts 和可用 secret/generic 检查，排除 mutable verification/logs，并不声称扫描已销毁密码。原 baseline/backup 保留在 lock 内，不删除它们。
7. **删除前后 claim/owner 检查切换正确。** 最后完整 verifyClaim 后冻结完整 claim JSON 与 lock dev/ino；private roster 仅允许 001.fixtures.jsonl。claimOnly 验源码、lock dev/ino/private mode/uid、原 owner SHA及完整 snapshot、合法 6 位最高 epoch claim 目录、完整 claim JSON、活 PID/fingerprint、原 parent 不存活。ledger 紧临删除再次固定 digest、验签/无 partial/reference 相等，调用既有 removeRegressionFixtureLedger(requireSealed:false)，fsync private 目录并写有 closure receipt SHA 的删除回执；之后不再调用依赖 ledger 的 verifyClaim，只用 claimOnly。
8. **canonical 迁移保持原资料。** private 必须为空，再由既有 relocateRecoveredRegressionSuiteLock 在原 owner/full snapshot 与 claim 合同下整体 rename。随后验证 canonical 不存在、返回路径精确、原 lock dev/ino/private mode/uid保持、原 owner SHA不变、private空；未递归 rm recovered 目录，因此 owner/claim/execution baseline/artifact baseline/backup 随原目录保留。含 claim token 的 recovered 路径只写私有文件，公开仅给 SHA。
9. **完成表述与失败边界正确。** 最终只写 status RECOVERED，原 parent exitCode 为 1、originalResultsUnchanged，关联业务/身份/program/review SHA并保留原ledger未seal事实；controller 仍存活才写完成回执。不发布标准 PASS/latest，不声称 A220 必要覆盖或 full 增加。各阶段失败保存私有诊断及 stage，公开声明 canonical 状态需观察；没有盲重试恢复或删除 canonical 的分支。最终迁移成功后应先读回该真实回执，再由 root 停 controller；controller 旧 stop 文案不作为现场结论。

当前无未解决的代码阻断项。批准不覆盖后续改动字节，也不替代 root 实际执行后的独立终态核验、证据完整性检查与归档。A200 原 FAIL/缺失原结果、A220 41/97、full0/1 保持。

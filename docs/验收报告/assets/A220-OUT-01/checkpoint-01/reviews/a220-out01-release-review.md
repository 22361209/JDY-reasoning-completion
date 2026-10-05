# A220-OUT-01 release 工具独立只读审查

结论：最新源码未见剩余阻断。审查发现的 finalAuthorization API 包装丢失旧目录/control-state/target 绑定问题已由 root 修复，并已只读核对最终 diff。此结论只覆盖静态源码与保留文件完整性，不代表业务恢复、六身份闭环或最终 release 已成功。

## 固定审查来源

- `/tmp/a220-out01-release-recovered-suite.mjs`
- SHA256：`80010c726f4037792bb6bb316f9034870658d60402dc7e4dde55043187661e33`
- 对照源：`/tmp/a220-release-recovered-suite-v2.mjs`；新/旧 unified diff 已逐项阅读。
- 直接依赖的 final checker 在本次读取时为 `cd9dde70096ecc6f7ae3deaee567562137ef5ec5f6aa953479e0f30f0a9256ce`；业务 base checker 的 Python pin 正按首次 inspect 的 Python 时间解析兼容修复更新。release 不把旧 pin 写死到本地，依靠真实业务/最终 authorization 的来源 SHA 检查，执行时必须使用实际完成的最终证据。
- 保全 manifest：`/tmp/a220-out01-browser-01-retained/manifest.json`，SHA `d83ffed6cd1727aa1fc527fc1c22ced3e433c355453e0fbf2eb23529c81c0dfe`。本代理已只读核对33个唯一文件路径及每个保留文件的SHA全部一致。

## 检查结论

1. **执行前必须真实最终 commit 与身份闭环**：必填四个64hex审核SHA，SELF/checker来源匹配；finalAuthorization要求精确run/child/schema、业务36行+1锁commit、六helper closed/deleted或absent、来源与所有相关proof哈希。最终控制器必须退出。最终commit kind/phase/run/flags/auth/checker SHA、snapshot binding及快照script SHA完全串联；role/grant/92表集合再对原本轮journal和owned证据。没有将inspect、失败receipt或仅授权文件当commit。
2. **旧载入器保护已承接**：auth规范路径必须是realpath(`/tmp`)下`a220-out01-final-recovery-controller-*`目录中的`authorization.json`，目录无旁人权限；control-state精确绑定run、authorization SHA、PID、fingerprint、epoch及checker SHA；originalContext的九targets与最终auth.fixtureTargets完整相等。新API包装不会省略旧目录/控制器归属条件。
3. **原父与六身份现场状态**：originalContext固定原owner、签名ledger、b47e执行基线及业务auth identitySnapshot。其默认identitiesClosed模式要求只剩原禁用parent generation1138，六辅助身份均不存在；release获得独立新epoch claim，随后当前claim及精确父代次CLOSE_AND_DRAIN/activeCount0都需成立。artifact恢复后再次proveClosed会重新runtimeRead全部identity并与仅父快照比较，因此ledger移除前有真实不存在身份的读回条件。
4. **完整数据库与资源读回保留**：105张public表集合与final inspect相同；6role及permission、精确grant、account/schema均0；原protected business/roles/permissions/catalog/admin、public日志、完整账户清单、DB OID/postmaster起时与完整admin含role/grant/scope摘要均回原；恢复后全部public表摘要等于final inspect排除已删目标的outside摘要。原otherTenants基线为空的限制保留，未声称完整核对其他tenant。固定runtime证据SHA `b920d62e6b891071f3c284af2ab7fd91255a192f18319ae946540a52e783998b`实含8容器；每个容器ID/name/status/startedAt/image/mounts均需一致。
5. **先保全再恢复artifact**：manifest固定33条，核路径边界、普通单链接文件及SHA。额外把final/business commit/auth/inspect和identity closure共7份证据复制到新私有release目录并验hash。真实执行时对current artifact与原baseline比较，所有变化内容必须已在33份私有保留内容中；同内容的其他路径也记录在restore-intent中。原snapshot helper拒symlink/hardlink等非规则文件，不会跳过危险条目直接purge。
6. **原helper恢复/移除/迁移**：artifact基线用持久化原引用读入，调用原restoreRegressionArtifactBaselineBackup和purgeChangedRegressionArtifacts；必须residueFree、零cleanupErrors和零residueFiles。随后再次身份/fence、数据库/8容器及执行基线检查。ledger移除前核owner/currentclaim/private仅001.fixtures.jsonl、真实签名ledger引用和entries不变，再调用removeRegressionFixtureLedger(requireSealed:false)，并要求private为空。最后调用原relocateRecoveredRegressionSuiteLock，只保存其真实返回路径、要求canonical锁不存在；没有自行拼结果路径或rm原锁。
7. **原失败保持**：输出和私有receipt均originalRunStatus=FAIL、parentSummaryPublished=false、recoveryOnly=true；没有写父PASS/latestPublication。迁移后的路径含claim token，仅存私有文件。错误保存stage/code/已否迁移并清洗claim token，未知情况失败退出，不自动重试或删锁。

## 已关闭发现

旧loadFinalAuthorization同时检查路径、private目录、control-state与controller归属；新finalAuthorization本身仅返回已验auth/proof，初版release本地包装未承接上述检查。root已补目录形状/权限、control-state的run/authSHA/PID/fingerprint/epoch/checkerSHA全部字段及最终targets完整比较，本代理已只读确认对应行。该修复后的SHA为本说明顶部固定值。

## 明确边界

本代理只读源码、原helper相关函数、manifest/33份保留文件及runtime证据；只新增本说明。未执行release/controller/checker/Python、DB/Redis/API写或查询、artifact恢复、ledger删除、锁迁移或回归门禁，未修改仓库或工具源码。root报告node语法通过，本次不重复执行。首次业务inspect失败及后续修复保留原证据，不是release准入；必须在新业务commit、六身份闭环、最终rollback/commit和真实读回成立后才运行。

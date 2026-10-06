# A220-R12 selected04 包装器增量静态审查

A220_R12_SELECTED_04_WRAPPERS_STATIC_ACCEPTED

结论：本次两包装器相对已接受 selected03 的窄增量无阻断。仅为 STATIC ACCEPTED，不是 READY、真实 selected04 PASS 或 R12 验收；新第6源码检查点的 clean HEAD、具体 plan/readiness、实现独立 review 和新鲜运行前置尚需 root 冻结、审查。未执行包装器、测试、DB、API、浏览器、Docker或进程检查，未读取任何 private 文件；本审查只写此 /tmp 报告。

## 精确字节

| 文件 | SHA-256 |
|---|---|
| /tmp/a220-r12-run-selected-04.py | c4eb71ca75a1bfc0d11d92ddeb93d18b7502e702de3fd21727ee8fa6230302cc |
| /tmp/a220-r12-close-selected-04.py | d3352453331d8816db52bc21e1e478c4748e7a02e9546a08f6c37488bfc75a7b |
| /tmp/a220-r12-run-selected-03.py | a78b9bda0b24b9e4acdd8c1cca6772d949f79b2750847e5008d140fdc26950fe |
| /tmp/a220-r12-close-selected-03.py | 0d5467445203488fb70d28b60f3f852ba4a99bb0bc6a574f0353becc40271af4 |
| /tmp/a220-r12-selected-03-wrapper-static-review.md | 5e02b63e0bd869006186e606107d872a78915b01ed27e6ff6f9394b2fbe54a48 |
| /tmp/a220-r12-inspect-selected-03-02.mjs | 1320d3b4dbbb8dd5d8145d730f2af3f5ae63fb30401014113e28cdf709f839cb |
| /tmp/a220-r12-selected-03-safety-boundary.md | a40ce7a40e2c2e83cee56e3ef4b73b3517c972bfd51f4247ec9dc6b5ed576490 |

当前只为接线核对读取的 main：scripts/a112-table-core-scroll-regression.mjs = 0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff。其实现验收归另一独立 review，本报告不代替该项。未变 helper = 46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a；未变 PG = 67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8。本次未重跑 PG13 或任何模型。

## 包装器增量与未降低的条件

1. run04 仅第3、5、48行改为独占 selected04、private04、plan04/readiness04 及 close04 路径。第51行要求公开/私有目录均不存在；没有循环、重试或选回03。第4、55—60行仍要求唯一 scripts/a112-table-core-scroll-regression.mjs、count1、标准 full --only、当前 task A220-R12/maxFullGateRuns0、standardFullRunsUsed2、targetedOnly；没有 continue-on-failure 或新增标准 full。
2. 源和执行边界未改：run42—49验证完整 pins/evidence/reviews/两包装器 SHA；runtime20—41沿最终 plan 的恢复 proof、监听 PID/cwd/lstart/fingerprint、原容器/卷与健康检查。第67行完成冻结与公开前置后才 Popen；74—82原 child 的 wait 位于 finally；运行期仅私有 metadata，原 terminal 在87行先于88行正式 latest 与后验解析。异常保留失败、不自动发第二次 child。
3. close04 唯一新增验收条件在49行：child.finalOperationState 必须等于 {pending:0,rejected:0}。缺失、非零或多字段均不能通过；该条件同时进入 allPassed 与 safeToContinue。既有 operationClosure 检查仍保留，不能用 actor 调用前的 drain 代替 finally 末态。当前 main706行在 actor/后验处理后记录 finalOperationState，714—724行 stdout 仍提供原唯一 runId、实际 null runnerRunId、runnerIdentity、resultPath；close 不错误要求 stdout 本身携带 finalOperationState，而是从精确绑定的 child 文件读取。
4. close10—46仍绑定本次 latest 原字节、原终态/新父 run、selected selector、sealed且非partial的 entry invocation run/script、唯一 UUIDv4 child 路径、真实 null runnerRunId、公开身份与 entry 时间区间和完整冻结源。不能从03或历史 canonical借用结果。
5. close31及47—59保持父十项、exit0、唯一 entry PASS，58=56业务+2锁、恢复37、解除8、105原行后验、actor.closed、27 CREATE/26 AUDIT、两精确 browser POST settled200、原锁 count37/SHA4c760…、9个固定有序名称/当前 batch+UUID/互异 PNG。新增 finalOperations 没有削弱任何原条件。

## 03 只读观察器的静态范围与证据限制

读取的公开结果 verification/a220-r12/selected-03/fresh-safety-observation-02.json SHA = 202fc15dcf81c40f197c906b6814962feeda27b1879211296f002442651450f7，checkedAt 2026-10-06T19:17:59.783Z。

- inspector10—16绑定确切父/子 run、child 原 SHA、父 auxiliaryFixtures.closed、canonical absent，以及唯一 cleaned journal 的 actor UUID、原 protected baseline 和 cleanup receipt。helper 原字节 SHA 必须吻合；17—21只在内存替换一个明确 initializer，复用原 capture。原 helper 文件没有修改。由于本审查不读 private，journal SHA及私有完整行来源仅按公开观察记录的绑定描述，不冒充本代理逐行复核。
- 26、32行都是 REPEATABLE READ READ ONLY 事务；前者还限制原 capture SQL 的固定首尾并拒绝写语句关键字。27行 persist 一旦被调用就抛错，实际源码仅调用 capture，不调用 cleanup/verifyAfterActorCleanup，不重放业务 COMMIT、actor cleanup 或登录。SQL 的 COMMIT 是只读事务结束，不能误称又执行一次业务清理。32行插值身份已先由 helper constructor 的 UUID/固定 username 正则约束。
- 23—24、34—36分别固定 PG/Redis 容器身份后读取。Redis owner-mask 的 Lua 只 HGET/SHA1 比较，未调用相邻的删除 Lua。成功公开对象只包含 run/hash/计数/布尔/表名，不输出 SQL、行内容、密码、cookie、session键或Redis值；私有派生模块/SQL/完整 snapshot只落0700目录内0600文件。脚本未包裹统一脱敏异常处理，失败的 assert diff/data URL 栈可能携带私有信息，因此其原始 stdout/stderr仍须由 root 私有保全，不能把该源码当成可以公开转发失败日志的通用执行器；本次只读取成功 safe JSON。
- 29—31允许变化的只是四张父身份表名称集合的子集。实际结果变化3张 sys_user/sys_user_role/sys_user_account_set，其余102保护摘要一致；originalLocks37完整一致，业务图与 actor日志0，context/余额/编号与 cleanupAfter一致。parentOwnedPlatformChangeAllowanceOnly=true 不证明那3表所有行变化均属父身份；complete105FinalOriginalChildProofStillAbsent=true必须保留。不同只读事务和 Redis 扫描不是跨 PG/Redis 原子快照。
- 目标绑定补证已读取：verification/a220-r12/selected-03/fresh-safety-target-binding.json，SHA ba7c359644d98e18096f4520ab85aa385cf2fa0e28980a8d9cb9ed698374a58e，checkedAt 2026-10-06T19:23:56.381Z。原 inspector35的SCAN固定host/cid/DB0，而37行readRedisPrimaryOwnerMask经auth的PATH docker与环境target调用；新公开回执绑定原observer SHA及当前auth SHA，并实际确认同一当前观察环境DOCKER_CONTEXT未设置、helper target=jdy-erp-redis/DB0，两CLI的daemon与完整Redis容器身份同原基线。这关闭本次已记录环境的目标一致性缺口，不把观察器源码说成自行硬编码了helper目标。Homebrew Docker29.6.0 SHA7c1371ad997710754e73b97ba7f57c25fd4299eb7a75a8d2e668899cf225b9c0与Desktop CLI SHA f3f8d9217542c530d26070b6a1f498452f717eb61d5839ef38f9a0f5d48c2b05确实不同；首轮要求二进制相同的probe拒绝事实保留，不能改称通过。补证为后续目标核对，不虚构成19:17:59原观察同时冻结的环境快照，未新增SQL/Redis操作。本次可支持可归属primary及username-key未检出，仍不单独证明全部无主opaque expiry/member。已更新的安全边界正文也明确保留此限制及父formal独立层级。

03 原 parent SHA 810cd7a1766d7737db6b8f4d87605077409601dafd81011fecbf4a63b70855ed、child SHA 5fdf121ac022fd38526fd38055def8afdbe6d2c9736be33d099c890e953dedf5、closure SHA ed63567f6ed2d51dd73c7a3964e60aa998a2e9f420970b0379c8f330a28ff252均保持。本次观察不把03的 actorCleanup/originalStateClosure缺失改PASS，不把父十闭合解释为完整105原行证明，不重放03业务或actor清理。

## 具体运行仍待绑定

本次读取 docs12 SHA a004cb310c00f0b3383619f926dcc3a2cdeb8722abdf3a94fb9be9dd734457b5：唯一A220-R12、准备第6/10、main9/10/full2/2、原18包12/18。待第6干净提交后，具体plan需绑定新main/离线合同及独立review、未变helper/PG13与实际证据、两包装器上述SHA、新readiness和新鲜前置，再由root执行既定一次selected04。新child自身必须提供actor.closed及当时完整105后验；本观察限制不得转化为豁免。本报告没有宣称selected04已运行或通过。

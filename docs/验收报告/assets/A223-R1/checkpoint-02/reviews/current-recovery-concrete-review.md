# A223-R1 当前失败身份具体恢复候选复核

A223_R1_CURRENT_RECOVERY_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS

结论：条件性接受本次具体候选，未发现相对已接受旧执行器的窄改阻断。**尚未执行恢复，以下前置须由 root 在运行前全部验证；本报告不是实际恢复成功、A58 PASS 或安全续行结论。** 认可只限下列精确字节、固定三行和一次 COMMIT；任何漂移均拒绝，不增加真实 A58 / full 额度。

本次只读安全 plan/binding、已认可归属 review、当前/旧执行器及纯 SQL 构造器源码；未打开 private SQL、完整行或原日志，未运行生成器、DB/API/进程/应用/浏览器/测试。私有内容相等与实际 metadata validator 已调用的事实承接有摘要链的 root 安全投影，不冒称 reviewer 逐值检查过私有快照。

## 批准对象

| 对象 | SHA-256 |
| --- | --- |
| current-recovery-concrete-plan-safe.json | `567887c190ac9683c1c6c6894e7922345790613507dc7c5e8b4f1c264657dded` |
| current-recovery-plan-binding-safe.json | `f3f38ec768c2b1601120fbcf6636dc278c0e0abcc3f7fb873ebc6b069cf7ad36` |
| execute-current-recovery.py | `54296714448e12d9c8fe8496b95a9b51866619613d5c4badb6ed74a73d32e961` |
| build-current-recovery-plan.mjs | `7fa05f8af1e02dadec894576ad512a6167cdb007bb7da5597679fb66edce0ef3` |
| bind-current-recovery-plan.mjs | `6849d4bb7f0021b187f8b632b69591da3eef499d56598fcfb28324f7d69beb3e` |
| current-ownership-review.md | `eccfeedbf6f21cea1d6fbdba40120f9cbe08f87512720eb7d03565d2bcf4106a` |
| current-ownership-plan-safe.json | `83df4e4bd0ee11aa351b5b3b6a64872693fbdc3c302bc2c6dcf4ef61b4d3c1e5` |
| current-failure-inspection-safe-01.json | `e472d73d841cee03f23917695736303f734bd9a522f3c469ff7c496a96fb9838` |
| 已接受 execute-old-recovery.py | `2f7b7cbc2d09ebc3d19547dd24b3eb56a727974b781d4d46ffcf08caa0f7fc20` |
| 当前普通身份 helper | `23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5` |

表中临时文件均在 `/tmp/a223-r1-` 前缀下；helper 位于 `scripts/helpers/a58-owned-user-fixture.mjs`。实际执行必须保持这些候选字节与报告绑定。private 查询文件的执行前 SHA/bytes 核验由 root / executor 完成，本 reviewer 未打开它们。

## 固定目标与绑定

只接受 UUID `f2bfcd05-f3d6-4bd4-8304-44b7b44cad54`、username `a58_a47b73f9bfdf4bdbafd886dac30bb450` 的 1 sys_user、1 sys_user_role 关联、1 sys_user_account_set grant；grant ID `a68de2c6-c9d1-4f31-98db-6f48202b88b4`、role ID `b0257eb6-2763-4685-a4fe-2267797eb3b7`。logs/scopes 都必须为 0。共享 sys_role 主行及全部非 owned 原行受保护，不做前缀、时间范围或其他身份清扫。

plan 的 originReview/originalPlan 与实际归属文件 SHA 一致；binding 精确绑定具体 plan、inspection、原 helper、metadata 校验派生源码。三份安全投影的 private input 摘要同为 `f01652613e64f36a91fcae83dc20a19b9a1e658228ee122678ecc2bdb014285c`；canonical current 摘要 `abc167a8f9b96dc102c639eeab65adcb4c8d2256bcd3f5da9364aa6d46de5249`、metadata 摘要 `4b5ae2a275b7f36bea9bf0eaf0f4a15c9f7a4338beca58ebdc7be1d58fd15aa9` 相互一致。binding 中 JSON.stringify 与 canonical 的摘要算法不同已明示，前者是绑定生成器现算值，不假称 inspection 本身含有该字段。

原 inspection 的 callersClosed false / currentMatchesBeforeParentClose false 保持；归属 review 以终态请求/物理闭合和“仅父 creator cleanup 移除既有 CREATE_USER 日志”的独立补充解释支持候选。不能抹去中间 closureFailed，也不能允许其他图漂移。此候选不调用 adoptCreation，不伪造 CREATE 回执。

## 窄改与 SQL 保护

两份 derived helper 均与原 helper **仅增加纯函数暴露的文本替换完全一致**，没有修改函数体或执行数据库：SQL 暴露版 SHA `e12666f5e99080d46bf1292d614b9ae444b832181a49cab901c9da7576e84158`，validator 暴露版 SHA `2a733d71e91d552b86296893b50d57a21e1d7a6744c19a05ca4d030467900339`，均匹配安全 plan/binding。生成器中 SQL callback 明确拒绝执行，binding 调用既有 validateMetadata 并比较计划/输入完整 canonical 内容。

与旧构造器的语义差异只有目标、来源/目录和日志 2→0。空日志集合在非 owned 保护查询中变为 `false`，配合 `IS NOT TRUE` 保留所有日志和 NULL 行；原 helper 空 UUID 列表使用 `NULL::uuid`，不产生非法 IN()，对应删除计数必须为 0。105 表保护包含共享角色、全部 scope 和日志；只从保护集合排除固定 user、精确 user/role 关联和 grant ID。

metadata / FK / marker 表锁、完整 user row CAS 与 full graph CAS 均沿原生成器保留。事务内先锁定保护范围并核元数据/图，再取其他原行的排序完整 JSON 摘要与计数；删除后在 COMMIT **之前**比较这些保护值并核固定 UUID/username 的完整图与外部引用全部为零。wrong 只改期望 version；正确 rollback 仅将末尾 COMMIT 改为 ROLLBACK。无历史迁移或生产认证修改。

## 必须实际满足的前置与一次顺序

1. root 保持独占写入，无其他 suite/canonical；原实际失败父/子、归属证据与私有保全均不变。执行前重新核以上具体文件、私有 SQL 六文件 SHA/bytes 和完整 snapshot/metadata 与已绑定内容一致。plan.safeToExecute/deletionExecuted 仍为 false 是执行前事实，不预改成功。
2. executor 必须匹配原 Docker daemon/container/volume baseline、注册 launcher PID 19715/20147 与 listener PID 19870/20178、同 workspace/fingerprint。仅项目 `dev-down.sh --isolated` 一次，四个精确旧 PID 全不存在、8080/5173 无监听且原 8 容器/11 卷不变后，才可进入恢复。
3. down 后 fresh 查询在原锁/metadata CAS 下返回的完整图等于已绑定 snapshot；105 表外部引用 0。精确普通 username 的 DB active session/startedAt/scope 为零或空，Redis primary/related/expiration 均 0。session helper import 前已强制精确 PG/Redis container、jdy 用户/jdy_erp、Redis DB0、原 Docker socket，并清除 DOCKER_CONTEXT。
4. wrong-row 必须是预期 ownership refusal 的 exit 1/3，随后完整图和 105 表其他行保护基线均相同；不把超时或其他错误当负向通过。正确 SQL 先 ROLLBACK，随后同样比较；再仅一次 COMMIT。计划 wrong/commit 各 173064 bytes、rollback 173066 bytes，走 psql stdin，完整行/hash 不进入 ARGV 或公开 stderr。
5. COMMIT exit0 在写回执前立即置 committed，保留已提交事实；后续读回必须证明固定图/引用零且 105 表保护值相同，并先保存 recovery-safe。SQL transport 异常/超时及非预期结果保留 unknown/failure，不能重试 COMMIT；unknown 或 remote terminal 未确认时 finally 不自动 up。只有已知 SQL 终态的路径才恢复同一隔离 build，任何失败不得报告恢复成功。
6. 一次 up 后重新证明原 runtime state 摘要、8 容器/11 卷、应用 cwd/监听/fingerprint/health、来源 pins 与 canonical 边界，保存真实终态，再做独立结果验收。本报告不替代这些实际动作及其结果证明。

旧 executor 的 stdin、负向/ROLLBACK/one-COMMIT、原行保护、终态与 unknown 处理未被此窄改放宽。此次认可仍只是固定候选的前置性认可；当前 child cleanup false / recoveryRequired true、父 closure safeToContinue false 与真实 FAIL 均继续有效。不得据此启动第二个 A58 或标准 full；主 A220 50 PASS / 1 FAIL / 121 未执行与 full1/1 保持。

# A223-R1 reset 失败身份具体恢复候选复核

A223_R1_RESET_RECOVERY_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS

结论：条件性接受本次具体候选，0 个窄改阻断项。**尚未执行恢复，root 必须先验证全部运行前置；本报告不是恢复成功或 A58 PASS。** 仅接受所列字节、固定四行和一次 COMMIT，不增加 targeted / full 额度。

本次只读具体安全 plan/binding、当前与已审执行器 diff、纯生成器/binder diff、helper 来源及安全归属证据；未执行生成器、SQL、API、DB、进程、应用、浏览器或测试，未读取 private 完整行/SQL/原日志。私有内容相等和 metadata validator 实际调用成功承接 root 的摘要绑定安全投影，不冒称独立逐值读取。

## 批准字节

| `/tmp/a223-r1-` 下对象 | SHA-256 |
| --- | --- |
| reset-recovery-concrete-plan-safe.json | `05eda84f7604661e85baa343913884a1050e57437d09baf9a018447cb9d8828b` |
| reset-recovery-plan-binding-safe.json | `fcfae3fbbedf829ec8e021cc16b8abdafffbbc9726f17b0f4bba1e5b0a017c72` |
| execute-reset-recovery.py | `996a75955eec03985c8ee199993e6b6d4782e3298fa245f584e7026dea407e29` |
| build-reset-recovery-plan.mjs | `394112bc49651ddf10fbf824a101be1b0a153885ebcf3bea82ef059a1cfcc1a4` |
| bind-reset-recovery-plan.mjs | `45c6fc934d25784408836ce6fdb60fe17a1bd2271e71aeb6ff688bca9326e199` |
| reset-ownership-review.md | `b009f9dd237926f46e4a9429b17057164f2e9e9d39a64148bc7c4fc3997d3f9e` |
| reset-ownership-plan-safe.json | `facd84ebd8093eaa6bc255e05c3076fa814161ef95e78526e34308cf48491d92` |
| reset-failure-inspection-safe-01.json | `ec7f02bf874061ecb4da9210c638be4a470e8bab65aae0ec3d16f9b29ab9d2c1` |
| 已审 execute-current-recovery.py | `54296714448e12d9c8fe8496b95a9b51866619613d5c4badb6ed74a73d32e961` |

当前 HEAD 为 `82292d3f9813865ad0b71f55593b4b642679cda5`，Git status 空。helper `scripts/helpers/a58-owned-user-fixture.mjs` 当前与该 HEAD 字节相同，SHA `51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d`。原已审 helper SHA `23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5` 的**整个文件字节是新文件前缀**；新增1620 bytes 仅为生命周期函数声明，原 SQL/metadata/CAS 构造器完全未变。

SQL 暴露派生 helper SHA `ef06415758bbb38e785ffe904fe897497fe0ccab415415cdd38807b5b3f62c46` 与 validator 派生 helper SHA `3c6a9eb007b083b8654c9246c729195e1159ca1df97b3f2c16c73a47d8079962` 均已逐字证明仅添加原纯函数暴露。没有调用 adoptCreation 或伪造 reset HTTP 回执。

## 目标、摘要与窄改

唯一目标为 UUID `0ad3a91a-69aa-46f6-bddd-3288ae4b1d9b`、username `a58_fbdc9b03b50e4b069ea414ff6f108c22`：1 user、1 user-role 关联、1 grant、1普通 LOGIN、0 scope。grant ID 固定 `945a8bf2-c8e5-4ea9-8cf5-9b9c7ffca9cb`，role ID `b0257eb6-2763-4685-a4fe-2267797eb3b7`；日志唯一 ID `7d66943e-65aa-457b-af01-0d194e621e0a` 与已认可归属计划一致。不删除共享角色、其他日志或任何额外身份。

具体 plan 的 originReview/originalPlan SHA、binding 的 plan/inspection/helper SHA 均匹配实际安全文件。两者 private input 摘要与归属计划 freshGraph 同为 `2a42de0875141a08a044241a6e3ae26e4815bca4c177564396f1584d934a2ce1`；canonical graph 摘要 `abe3ce221dcbcde013820d11a400cb15e54a921954d9a70aab0664924f49fdbd`，metadata 摘要 `4b5ae2a275b7f36bea9bf0eaf0f4a15c9f7a4338beca58ebdc7be1d58fd15aa9` 相互绑定。JSON.stringify 与 canonical 摘要算法区分保持。

相对 current-recovery，执行器只换本次目标/计数、路径、批准 marker、注册 PID 和明确缺失 reset 回执的文案。生成器只换输入/目标/日志0→1/来源/目录；105表保护、NULL 安全的 `IS NOT TRUE`、锁/metadata/full-row/full-graph CAS、wrong version、正确 ROLLBACK 和 COMMIT 前精确图0/原行保护比较未变。protected 排除只覆盖这四行，所有其他日志、scope、共享角色及其他原行继续受保护。

## 必须实际成立的执行前置

1. root 维持独占，无其他 suite/canonical；固定上述 plan/binding/executor/review 与已认可归属来源，保全原实际父子 FAIL、unknownWrite/closureFailed、私有最后确认图/final图/fresh图。执行前对六份 private SQL 的 SHA/bytes、完整 snapshot 与绑定 graph/metadata 再核，不容忍已解释的父 creator CREATE/RESET 日志删除之外的漂移。
2. 精确旧 listener PID **63349/63655** 与注册 launcher PID **63191/63623** 必须匹配当前记录、workspace 和 fingerprint。只执行一次 `dev-down.sh --isolated`；四个 PID 均不存在、8080/5173 无监听、原 runtime / Docker daemon / 8容器11卷不变后，才进入 mutation。
3. 应用停止后 fresh metadata/full graph 与固定 snapshot 相等，105表外部引用0。精确 ordinary username 的 DB scope/active token/startedAt 为空，Redis primary/related/expiration 全0；session helper import 前仍固定原 PG/Redis container、jdy/jdy_erp、Redis DB0、原 Docker socket并清除 DOCKER_CONTEXT。
4. wrong SQL 必须因精确 ownership refusal exit1/3 拒绝，且读回图/105表非 owned 保护值相同；正确 SQL 先 ROLLBACK 并复核，再只一次 COMMIT。计划 wrong/commit 各174170 bytes，rollback174172 bytes，均走 psql stdin；完整值不进入 ARGV 或公开错误。原 SQL 在 COMMIT 前完成精确图0/外部引用0及105表其他原行保护比较，提交后再次读回确认并保存 recovery-safe。
5. transport异常/超时或非预期 SQL 结果保持 unknown/failure；不重试 COMMIT，unknown 或 remote terminal 未确认不自动 up。commit exit0 在证据写入前设置 committed 的顺序保持。只有已知 SQL 终态路径才恢复应用，任何失败不得写成恢复成功；随后同 build/cwd/fingerprint、原 runtime/容器/卷及 source pins 再核，另做真实结果验收。

以上是已审实现要求的具体运行前置，不能用本 marker 跳过。当前 plan.safeToExecute/deletionExecuted false 保留为执行前事实；此 review 不承诺未来 runtime 检查通过。

## 不变边界

缺失完整 reset HTTP 回执继续缺失；已提交重置的精确状态后果只能支持当前图归属，不把原 PUT status null/failed、unknownWrite true、closureFailed true、child cleanup false/recoveryRequired true、父 safeToContinue false 改为成功。此次候选也不提供重置后登录通过证据。R1/A220 未验收，旧 full 50PASS/1FAIL/121未执行与 full1/1 保持；无额外运行、生产修改或发布授权。

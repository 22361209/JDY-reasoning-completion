# A223-R1 旧 A58 具体恢复候选独立审查

**结论：具体候选静态认可，0 未解决静态阻断；只有 root 在执行时验证全部前置后，才可按本候选一次恢复。当前未执行，不是恢复成功回执。**

`A223_R1_OLD_RECOVERY_CONCRETE_PLAN_ACCEPTED_WITH_PRECONDITIONS`

## 精确候选

| 文件/对象 | SHA-256 |
| --- | --- |
| `/tmp/a223-r1-build-old-recovery-plan.mjs` | `25273979bb2b1f7c23f07b265cfad4f6a98c92bbc6f32c46f759d49a766e2d67` |
| `/tmp/a223-r1-old-recovery-concrete-plan-safe.json` | `60870721c11eef125802eb4a25e7049eefa7861ad4656c79338fed5a2d5d240c` |
| `/tmp/a223-r1-old-user-inspection-safe-03.json` | `41918f0cb3b006f26c0be94b2b3705e8542d140b315d30bd3be7caf594a57138` |
| `/tmp/a223-r1-old-recovery-plan-binding-safe.json` | `bec948238f3e31832db0afcc3cda060c40f7b32ff9cdfead192acc96048fc0cf` |
| `/tmp/a223-r1-bind-old-recovery-plan.mjs` | `d78ebb82a12a8f23d6a65270f19879a20ee0c8cf50059183ffca817d02362248` |
| **最终 `/tmp/a223-r1-execute-old-recovery.py`** | **`2f7b7cbc2d09ebc3d19547dd24b3eb56a727974b781d4d46ffcf08caa0f7fc20`** |
| 现有 helper `a58-owned-user-fixture.mjs` | `23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5` |
| 已认可的来源 review | `fbf5f49cedee0ff6483fcef0b479dad4a7fa6eab7bb339597307106fe5ab6744` |

本次仅静态读取公开候选、safe facts、补充绑定、现有 SQL builder/必要 session helper 和当前任务边界；没有运行生成器、验证器、执行器、测试、DB、API、服务、进程或浏览器，没有读取私有完整行或 SQL。私有 SQL 的实际字节/hash须由 root 执行器复核，本审查不声称独立打开过这些文件。唯一写入为本报告。

## 来源与摘要绑定

承接上一来源 review：仅对精确 UUID `99cc9271-c85d-4e50-9ac5-63c3baaa80e8` / `a58u132028` 认可本次 A58 普通 UI 新身份归属推断；CREATE/RESET 回执缺失及推断性质不变。生成器只向临时 helper 返回对象暴露已有纯 SQL builder，没有调用 adoptCreation 或重造创建 receipt。

公开补充绑定已关闭最初两项疑问：safe-03 的 `a02af842…` 是 SHA256(JSON.stringify(current))，具体计划的 `197301e6…` 是 SHA256(canonical(current))；补充程序逐一比较原输入与计划 snapshot 的 canonical 内容，并重新校验两种摘要。metadata 的 canonical SHA 同为 `4b5ae2a275b7f36bea9bf0eaf0f4a15c9f7a4338beca58ebdc7be1d58fd15aa9`。补充程序纯调用同一 validateMetadata，SQL 回调明确拒绝执行；metadataValidated=true 的来源已明确。两种临时 helper 的文本派生 SHA 已由本审查从公开 source 静态重算匹配。

safe-03 与具体计划的 UUID、username、role_id、grant ID、两个 log ID、105 表图外引用零相符。旧 snapshot 与绑定只作为冻结比较对象，仍须在应用 quiescence 后验证新鲜完整图相等。

## SQL 结构与删除范围

- 只删 1 `sys_user`、1 `sys_user_role` 用户角色关联、1 `sys_user_account_set`、2 精确 `sys_operation_log`，0 scope；不删除 `sys_role` 共享定义，不按前缀/时间范围扩删。每类 DELETE 都检查实际行数。
- 在事务内按固定顺序锁定身份、外键引用、日志 schema 及 105 张 marker 表；先做完整 user 行 CAS、metadata CAS 和完整关系图 CAS。metadata 安全 validator 的对象与 CAS 对象已绑定，不能只拿 metadata 未变替代形状校验。
- 105 表的非 owned 行使用完整 `to_jsonb(r)::text` 排序聚合，记录 count 与摘要；精确 owned 排除采用 `IS NOT TRUE`，不会漏掉 NULL 条件的非 owned 行。共享角色和其他原行仍在保护集合。
- 非 owned 摘要在删除前取得、删除后在 **COMMIT 前** 比较；完整身份图应为空且图外引用保持空，也在 COMMIT 前检查。失败抛异常，不会提交部分删除。
- wrong 候选只改完整 user 预期 version，首先触发精确 `A58_R13_EXPECTED_OWNERSHIP_REFUSAL`；正确 rollback 仅把事务末尾 COMMIT 改为 ROLLBACK。执行器在两者后分别重新验证完整图及受保护原行不变，再进入唯一 commit。

具体 SQL pins 仍以批准的 safe plan 为准：wrong 168345 bytes、rollback 168347 bytes、commit 168345 bytes；commit SHA `7475543ae290a7f88c3b0120122f45d1c79d7a6c46c52af1c23217152d22dde3`。执行器启动时核全部 SQL SHA/bytes，每次执行变更 SQL 前再核 SHA，通过 psql stdin 传送，不将私有完整行/hash放到 argv；原始 stdout/stderr只落私有目录。

## 执行前置与顺序

最终执行器的注册应用状态、listener PID/cwd、原 runtime-state SHA、原 Docker daemon/容器/挂载/卷及健康 fingerprint 检查，均在实际恢复之前。必须依次满足：

1. 只调用既有 `dev-down.sh --isolated`，确认已记录的 launcher/listener PID全部终结、8080/5173端口为空、application marker消失，原 Docker/runtime保持。任一不符不得执行恢复 SQL。
2. quiescence 后重读带锁 metadata/完整身份图，必须与冻结 expected 完全相等；本案 PG 精确容器 ID、用户/库、Redis 精确容器 ID/DB0和同一 Docker socket已在 session helper动态 import前强制绑定，并清除 DOCKER_CONTEXT。实际 `activeSessionTokenDigest`、`activeSessionStartedAtDigest`、scope及Redis各集合均必须为零/空。
3. wrong-row 必须以预期错误拒绝，随后完整图和105表原行保持；正确删除 ROLLBACK 后再证两者保持；仅然后执行一次 COMMIT。
4. 提交后核精确图为空、图外引用零、105表原行不变；再以原 isolated launcher恢复同版本应用，核新监听/健康/fingerprint、原 Docker/runtime和来源 pins保持。

两个执行安全修订已复核：SQL transport/timeout或异常终态会记录 outcomeUnknown，保留停机现场，禁止自动恢复应用或重试 COMMIT；只有已知远端 psql终结且结果可判定时才进入 up。commitAttempted/commitConfirmed分开记录；取得 commit returncode=0立即设置 committed=true，早于任何私有输出或terminal保存，因此取证保存异常不会把已确认提交误记为未提交。

root 执行前必须保持上述精确候选及所有前置成立；此 PASS 不替代实际 quiescence、CAS、负向、rollback、commit或恢复后的结果审查。任何来源、行、引用、metadata或会话变化均拒绝继续，不改为泛化清理或重新生成一个未经审查的新目标。

历史事实保留：来源推断不是补造 CREATE/RESET；本次只处理已确认普通 UI 测试身份，不授权未知原用户修改。A220 full 仍1/1、50 PASS/1 FAIL/121未执行，必要97为此前跨运行覆盖；不新增full、不标A220完成、不push。

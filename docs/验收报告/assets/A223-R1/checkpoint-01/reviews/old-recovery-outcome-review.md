# A223-R1 旧 A58 精确恢复实际结果独立审查

**PASS，0 结果验收阻断。已审具体候选实际完成一次精确恢复，原行保护与应用恢复均通过。**

`A223_R1_OLD_A58_EXACT_RECOVERY_OUTCOME_REVIEW_PASS`

本次仅只读 `verification/a223-r1/old-recovery-01/` 的公开回执、已审执行器及来源/hash；未操作 DB、API、runtime、浏览器或进程，未读取 private 值、私有 SQL/原日志，也未新增运行或重复验证。结论依据已审执行器实际发布的安全回执，不冒称本 reviewer 重新查询了数据库。

## 执行对象与回执

执行器 SHA 精确为 `2f7b7cbc2d09ebc3d19547dd24b3eb56a727974b781d4d46ffcf08caa0f7fc20`，与上次批准相同。intent 绑定 plan SHA `60870721c11eef125802eb4a25e7049eefa7861ad4656c79338fed5a2d5d240c`、review SHA `62548786fdc7c036255f8688a03a132a5ffaa993f0b8a45573e720399a46b2d2`、binding SHA `bec948238f3e31832db0afcc3cda060c40f7b32ff9cdfead192acc96048fc0cf`，实际文件均匹配。

| 实际安全回执 | SHA-256 |
| --- | --- |
| `intent.json` | `7aa83ae94a5b08c7a50bfaee940c6f722fd94c72ab8b616d0012e97a23d12ef3` |
| `quiescence-safe.json` | `40c8d5657bac24428232798d107332912bf15e4b05b63cce800fe34ea384a93b` |
| `wrong-terminal-safe.json` | `f0b9cb85775a9b7f66c7dce2a5c10dae3ac0752f717ad6dcd751ab3cf7a4fedc` |
| `rollback-terminal-safe.json` | `a6bf4fb41e575c740ffab8518fe4bda52b7c70a0332adbc52eaf554d067161cb` |
| `commit-terminal-safe.json` | `7b3171cc4533880f84a05de635fde8247484539f96f5de03cbb196aca5c8b881` |
| `recovery-safe.json` | `119ffed44c0ff629ab8d4f9f49b7b94c74968a66b3ec86d97113cd5c7d60d744` |
| `runtime-after-safe.json` | `746e327038e5b8d69c7f75cb5ac709c26f07b629581ea225ddb3faea43c3f199` |
| `result-safe.json` | `39d730d43536100918d7de3567e86db27ae409dea912a009610c186d1418991e` |

result.ok=true，commitAttempted/commitConfirmed/remotePsqlTerminalConfirmed/runtimeRestored均 true，outcomeUnknown=false；没有 failure/outcome-unknown 回执。root 报告 wrapper exit0，与已审执行器成功退出分支一致。动作阶段耗时 `26.29561362497043` 秒（约26.296秒）；intent至最终结果约27.005秒，前者起算于运行前检查之后，两者口径不同。

## 前置、事务及恢复顺序

1. down 实际 exit0，四个已注册旧 PID `61016/61224/61500/61531` 全部被记录为 absent，8080/5173端口为空。其后才取得 freshCompleteGraphMatches=true，105张引用/保护表、图外引用0，以及DB active session、scope、Redis primary/related/expiration全部零。
2. wrong/rollback/commit 三个 attempt均声明stdin运输，三份terminal SQL SHA逐一等于批准计划。wrong实际exit3且expectedExactOwnershipRefusal=true；正确rollback实际exit0；两阶段后重新核图与受保护原行保持的代码均已执行通过，随后才能发布recovery成功。
3. 唯一commit实际exit0，随后identityGraphAbsent=true、externalReferenceRows=0、protectedOriginalRowsUnchanged=true。精确目标与计划/intent完全相等：1 user、1 `sys_user_role`关联、1 grant、2指定LOGIN日志、0 scope；没有共享角色定义删除。quiescence与recovery的protectedRowsSHA相同，为 `2cfb9f126d098a7564e02fb5a039d91cc64e498decd9612e531ba92cfb110868`。
4. SQL及保护摘要/整图CAS的COMMIT前保障沿用已审执行器/生成器；成功回执确认negativeCASRefusedWithoutChanges、correctDryRunRolledBackWithoutChanges、exactOneCommittedTransaction均true。没有失败后重试COMMIT。
5. recovery成功回执在 `14:06:25.330320Z`，up随后于 `14:06:25.335294Z` 启动，实际exit0。before/down/quiescence/wrong/rollback/commit/recovery/up/runtime-after/result各时点严格按序，未将计划或未来操作计作已完成。

## 原数据与运行环境

before、quiescence、runtime-after均确认原8容器/11卷及daemon/挂载集合保持；原isolated-runtime-state SHA始终 `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`。恢复后backend PID19870/8080、frontend PID20178/5173，cwd各为当前repo的backend/frontend；4个健康请求200，fingerprint仍为 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，canonicalLockAbsent=true。

runtime-after记录sourcePinsUnchanged=true；本次回看9个源码/config pins仍匹配，docs/12已是完成后的新进度版本，不能替换intent中执行时SHA `cd5a06a51891fc85b5da5a60045de1bcfa8d0ca5c19123c158994119211fe074`。本报告验收冻结回执，不要求回写历史任务或因事后文档更新重跑。

边界：本次只验收旧A58精确测试身份恢复。CREATE/RESET历史缺失与原归属推断性质保持，未伪造receipt；原A220唯一full仍50 PASS/A58 FAIL/121未执行、full1/1，必要97仍为跨运行证据。此恢复通过不等于修后A58业务验收、A223-R1整包完成或A220完成，也不增加full额度。

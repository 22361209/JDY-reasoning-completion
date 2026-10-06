# A220 V131 真实 PG 结果独立审查

**PASS，阻断发现 0。** 本次 standalone owned PG 合同的运行绑定、实际 V131、29 个案例和清理证据一致。仅审查指定公开结果/安全回执并核文件 SHA；未读取 sourceProof/manifest 快照、credentials/raw logs，未运行测试、API/DB或进程操作，未修改 repo。

## 精确运行绑定

- intent：`verification/a220/v131-legacy-pg-01/intent.json`，kind=`standalone-owned-pg-contract`，argv=`node scripts/legacy-backup-material-return-pg-contract.mjs`，noAutomaticRetry=true，1041 inputs；记录 wrapper SHA `b0fc547dd43c9b3917f35ab891d3d47e02e6720b39528d9259221603d19f0dce`。
- terminal：父 PID 76311，2026-10-06T06:19:59.406115Z—06:21:52.862236Z，113.456121 秒，exitCode=0。
- 子 run `7b202b9f18ac`，06:19:59.455Z—06:21:52.853Z，在 wrapper 时间范围内；精确路径 `verification/a209-r5/contract-7b202b9f18ac/result.json`。
- completion 的 childResultPath/runId/SHA、29 cases、migrationTargets 123/131、cleanup 与实际子结果一致。input-pins 的 1041 项逐项 `shasum --check --status` exit 0；completion 记录 unchangedFrozenInputs=true、canonicalLockAbsent=true。

| 文件 | 实查 SHA256 |
| --- | --- |
| intent.json | `7cd149f3d5c632bed986983c99b361aae20085846a513caec912d54dfea3dbe4` |
| terminal.json | `59a225d93bdb7a3d7d3c2e5f9c111827950d31d62497caa622b32c51e50831f5` |
| input-pins.json | `8f17976ec9c2d147b1849a67402ba77e0d46f0f58f44557d819bead9a472210f` |
| completion-safe.json | `b962f9d113d467bd69b87efee3ac331d3a051f314bc600fb90892d580d74730c` |
| 子 result.json | `72cb7159904e9e0ddda4bf7e657dc4bcce8cd47fd0b02d31a447bae591e8c46c` |

## 关键实际结果

- 子 ok=true，29 个互异 label 全部 ok=true；failedCases=[]。
- historical filesystem SQL 先到 123；随后 Spring classpath 到 131。实际 history 中 V131：type=SQL、script=`V131__document_action_permissions.sql`、checksum=`-585677237`、success=true、installed_rank=129；不是仅由源码名单推断执行。
- 两个 metadata 正向场景均实际存在且通过：旧 stock_count 无 baseline_registry/当前 nullable JSONB；旧 purchase_return 无 replenishment_basis/当前 nullable JSONB。
- 两个 default 负向场景均 rejected=true，且各自 beforeSha256=afterSha256，证明 V131 下没有跳过 V129/V130 的拒绝和状态保持。
- `second-target-ddl-transaction-rollback` 为 rejected=true/ok=true，前后安全摘要相同；保留真实第二目标故障后的整体回滚证明。
- `two-proven-old-backups-repaired` 使用 actual CLI apply，publicUnchanged/liveTenantUnchanged=true、6 个非目标备份保持、每目标保留旧 90 表且新增 2 张空表。不能要求整个修复前后摘要相同，因为允许的两空表确实新增。
- `receipt-bound-repeat` 使用 actual CLI apply --repeat，changed=false；其 after 与成功修复的 after 精确相同。无回执重放/伪造回执拒绝也均通过。

## 清理、运行环境与证明范围

子及 completion 一致：cleanup.ok=true、errors=[]、databaseResidue=[]、redisKeysRemaining=0；唯一临时 backend PID 76542/端口 61415 的 processState=closed。intent 中 A207 verified=true、phase=ready、pending=null；子记录的两容器 ID 与 intent 一致。

运行前后 safe runtime 回执均 ok=true：原 8 容器/11 卷保持，originalListenersUnchanged/originalFingerprintUnchanged=true，四个原 HTTP 端点均 200。前检 06:19:58.426499Z、后检 06:21:53.113962Z 包围实际执行；root 说明 wrapper 复用 v5 只读 runtime 并作新鲜 A207 verify/端口身份核验。本次没有重新探测运行态。

按 root 的真实执行说明，本轮使用小环境及既有 dev 默认凭据；本次成功连接并完成实际迁移是配置可用的验证事实，不写成运行前已显式注入密码。本报告未读取或输出凭据。

此为独立 owned PG 合同，不存在 standard suite 正式父级十项收尾；不能把上述独立清理/外层 runtime 证据包装成那套父闭包。当前通过可支撑 V131 兼容修复的真实 PG 直接验收；A151 原失败、其后续标准 selected 历史 restore/fresh 验收及 A220 必要覆盖/full 义务继续保持，不因本合同自动记 A151 PASS。

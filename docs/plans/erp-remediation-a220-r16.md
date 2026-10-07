---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R16
title: A163外部审计基线与自有清理不变量
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
commitThresholdPolicy: report-without-stop
commitThresholdAuthorization: user_authorized_20261006_commit_threshold_continuation
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R16 A163外部审计基线与自有清理不变量

## 当前状态

**专项独立验收完成，准备本次第2/10保存并关闭。** 最终review fe1867ae…0阻断，当前治理47/302/新归档检查通过，实际1/1和recovery/父后缀/两图证明承接；完整native缺失、原close FAIL和窄屏裁切保持。主11/11/full4/4与18包12/18仍未验收，等待新的第五full/第12额度，无自动启动。

以下为保存前状态。

R16实际专项1/1 PASS，279.062963秒；父十项及独立完整recovery/原父后缀/两新图清理证明通过，原native绑定复核FAIL保持、完整native缺失及窄屏裁切明确保留。当前治理/新归档及独立终审后第2/10验收保存，主11/11/full4/4与18包12/18仍未验收，无第五full/主第12授权。

以下为真实专项启动前快照。

唯一活动R16恢复。R17实际142离线及独立审查已74e03150验收，原101/R16新增39/依赖2的最终来源承接，不重复门禁；R16仍1/10、full0，真实selected未执行。接下来冻结干净HEAD/全部输入及运行保护，单次A163标准selected。主第11终态/full4/4及18包12/18保持，无自动第五full/主第12。

以下为本包未验收实现检查点。

R16源码与直接合同模型增量已实现，本次第1/10未验收检查点；首次contract-01真实FAIL，尚未到原101及新39通过，未启动selected。独立静态review无新增阻断；下一独立A220-R17处理旧VM的lifecycleIntent及sanitizeOwnedCleanupDiagnostic绑定，原失败保留。

唯一活动A220-R16，激活2026-10-07T10:36:27.792903+00:00。主A220第11失败终态已9a69d929提交并证明干净：119PASS/A163FAIL/52未执行，full4/4、主11/11耗尽；主未验收，原18包12/18。原四FAIL/原close null及false保存；本依赖不重跑full、不借专项升级主验收。[实际失败检查点](../验收报告/验收报告-A220-第四全量失败与A163基线检查点-20261007.md)。

授权标识user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_out_of_scope_continuation、user_authorized_20261003_unbounded_compactions及user_authorized_20261006_commit_threshold_continuation保持。

已授权record-and-package必要独立依赖，用户墙钟/Goal tokens/累计代理/压缩不限，主外最多3槽；提交70%只报告、3范围外失败不停止，但新增业务取舍/原数据破坏/发布仍单独确认。root唯一源码/docs/config/Git/DB/runtime写者；既有代理只读，输出指定/tmp，一次设计与实现review。不另启动新agent。

预计30—60分钟，置信度中；最长不确定为真实A163两视口/权限/owned账套完整收尾。R16开始0/10、full0/0，主累计不转移或清零；A220第五full及主第12未授权。

## 目标与边界

旧A163全局zero环境前提不是本run清理不变量；当前外部孤立记录不得由本入口删除或假称合法。JDY不决定本修复，不新增资金/应收应付功能。本包只改回归测试，让它保护确切既有异常并严格拒绝自己新增异常，历史日志来源问题作为后续独立事项保持。

1. 初始化在任何fixture factory前单次只读SQL查询全部public非空operated_by无sys_user的日志，以id排序返回id/actorId及完整to_jsonb(l)::text。只解析envelope，PG规范完整行文本不经JS Number，校验UUID/唯一id/rowText形状，仅内存保存；失败不得进入setup。
2. cleanup同一过滤集完整比较；新增/删除/同数换ID/任意完整行文本变化/用户重建造成引用分类漂移均FAIL。不写回外部行，不只比较count。
3. 原本run日志ID/actor零残留、角色全行CAS、tenant恢复及RESTRICT、session/fence/客户端/unknown-write、资金/权限/双视口业务断言全部保持。非零旧基线不能遮蔽本run失败。
4. SQL/JSON/形状异常统一固定安全错误，不在public结果/恢复/console复制外部payload；只公开数量、规范SHA、保持bool。不能宣称观察到所有中间瞬时变化或整个full全库零变化。

## 允许路径及唯一负责人

root写scripts/a163-cash-transfer-regression.mjs、scripts/a210-r8-cleanup-contract.mjs及本包当前docs09/12/总表/计划/新archive/report/assets/README；允许ignored verification本包及原脚本新run证据、仅本轮私有/tmp runtime证据。旧报告、旧full/child、config/effective/feature-delivery/manifest、所有生产源码、auth/runner/preflight/shared helpers不改。

## 验收与执行规则

- 一次扩展现有实际源码VM合同，保留原101场景；新增非零原样保持、envelope键序、同数换ID、嵌套字段/数组、大整数/高精度数值、新增/消失、引用状态变化、读/形状失败、原自有日志残留及外部payload无泄漏。SQL模型须校验实际查询完整to_jsonb(l)::text和原过滤/排序，不能复制待测实现。
- 一次独立实现review并处理必要差异；直接合同真实来源冻结。必要实际门禁仅一次标准selected：`node scripts/run-regression-tier.mjs full --only scripts/a163-cash-transfer-regression.mjs`，targetedOnly=true、新完整full次数0，不把其一项通过称full。运行前提交源码检查点并冻结干净HEAD、所有source/evidence pins、运行original8容器11卷/监听/指纹；固定wrapper只起一个父，无自动retry。
- 实际parent十项、精确本run完整业务/角色/actor/tenant清理、基线完整行保持及双视口新图逐项独立审查。原R8允许禁用公共夹具保留及编号推进，不误称整次零业务行或回滚序列。未知写先保全恢复，不重复测试。
- 每阶段一次当前文档治理/新归档字节及敏感检查，独立验收report和本地commit；新失败只修本diff引入部分，其他先证据独立包。R16真实验收后才提出具体第五full/主第12额度申请，未确认不得启动。

## 明确不做与停止条件

不删/重分类/回填历史孤立日志，不重建旧sys_user，不改V97/FK/生产财务规则/认证或共享生命周期，不改manifest，不追加第五full/主第12，不push或上线。不重跑已通过119项/必要97/旧full/旧无变化门禁，不计A221等后包验收。

R16最多10提交、full0；安全未知先收束，新的业务决定或破坏原数据/发布另确认。墙钟/Goal/累计代理/压缩无限，70%提交阈值和3范围外阈值已按既有授权取消；提交/full有限额度保持。收尾报告实际耗时、实际门禁及其边界、预算使用与已知独立历史日志缺口。

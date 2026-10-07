---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: pending
taskId: A213-R1
title: 主数据批次只读核实后可见汇总一致性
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

# A213-R1 主数据批次可见汇总一致性（待激活草案）

此文件仅为/tmp范围草案，当前唯一活动仍A220-R18；不修改当前冻结源码或治理状态，不先激活。

现有真实A213图 lost-response-readonly-confirmed及DOM证明顶部成功0/未确认1与本次明细成功1/未确认0不一致。root实际看图，并只读核源码：DataListPage展示初次提交复制的batchMessage；verifyUnknown更新响应式receipt.message，没有更新该副本。因此不是新的重复提交证据，不否定既有零盲重试/精确HTTP合同。

正式激活前先核任务ID未被使用、直接源码与当前验收范围；来源证据/tmp/a220-r18-new-product-ui-finding-01.json及本轮A213唯一路径必须归档，不重写已关闭A213报告。

目标：活动主数据批次各个执行、只读核实、仅重试确定失败、继续pending、结束结果与切列表阶段，工具栏汇总和保留结果面板来自同一当前批次；不能在切列表/结束后遗留旧批次状态。保留未知结果不可重发、权限/tenant/context guards、真实请求次数及非主数据批量行为。

允许root唯一写DataListPage的主数据结果显示绑定及必要局部处理、直接A213验证、本包新plan/report/assets及当前治理；不在此修分类长文样式、价格、财务、导入backend、安全helper或其它清单逻辑。

验收：一轮独立review、现有主数据批次合同必要断言、本轮A213真实transport/batch相关UI及唯一原生/真实文件/自有清理，实际截图和DOM同时证明汇总一致；仅补直接受影响的必要集成，不重复全172或无变化旧门禁。需根据正式activated来源确认是否能使用现有scenario选择，不自创命令。完整full0，局部提交最多10；墙钟/Goal/累计agents/压缩不限，同时root外最多3。预计20—40分钟，置信中。

不push上线，不覆盖原数据、不清旧历史；新业务取舍仍需人类确认。低风险UI显示修复按已授权必要依赖连续处理，提交/full硬额度保持。实际预算耗时和未知限制按原记录报告，不能提前宣称完成。

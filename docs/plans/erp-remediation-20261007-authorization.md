---
status: current
owner: project-governance
---

# 2026-10-07 ERP 整改后续授权

用户在本会话回复原话“批准”。该回复直接承接已呈现的 A220 额外一次最终标准 full 和 A221 待办口径两项确认；root已向用户确认按两项推荐选项执行。授权记录于2026-10-06T16:18:40Z（北京时间2026-10-07），不把此前提案或等待记录当授权。

1. `user_authorized_20261007_a220_second_full`：A223-R1/R2/R3独立验收完成后，A220追加恰好一次最终标准full，累计上限1→2。全部原有序172入口使用 `node scripts/run-regression-tier.mjs full`，没有选择器、续跑或自动重试；启动父进程即消耗第2次。首轮runId=feed1155f5d743b3abf9b5a45310daaa、executed=51、SHA-256=7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038仍为50PASS/A58FAIL/121未执行。repairScope=a223-r1-r2-r3-a58-owned-user-and-reset-response；secondFullGateNonRepeat=no_third_full_without_new_authorization。主A220仍9/10，最后第10次保存实际最终验收或失败检查点，不能绕过额度。
2. `user_authorized_20261007_a221_actionable_todo`：待采购到货、销售待发、生产未完工只计已审核、未关闭且未冻结的有效剩余行/任务；销售已通知但未出库仍计入待发。实施口径（由上述已批准条件推导，非本轮新增逐字确认）：卡片按单据/任务计数，生产未完工包括尚需领料的任务，跳转列表使用同一查询口径。此前已确认业务规则继续适用：采购新退货恢复可收量，历史退货按已确认复核规则。不扩展原业务。

本次只关闭R1治理交接并恢复唯一A220，A221等待A220验收后激活。R1实际验收已在463a91bbe81a74ddf63b8fd52e92b074f5738963保存（第6/10），本次第7/10仅作治理交接；R3最终提交02b5cf3fb7109f60128074e627fc60f4a2c90672。仍本机验收、不push、不上线、不覆盖原业务数据；不得提前计A220/A221或全18包完成。

治理交接独立终审PASS，SHA-256=be3b19aad76b88aadbd1d2373b168d2d77f3da59ac602ddc5414cbd9e28b9ffb，见[审查原件](../archive/2026-10-07-A223-R1-授权交接独立审查.md)。文档治理293报告PASS，本次无业务测试或源码变更。

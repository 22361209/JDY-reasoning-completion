---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A223-R3
title: 密码重置成功响应完整读取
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

# A223-R3 密码重置成功响应完整读取

## 来源与当前状态

本包是A220/R1验收的必要独立依赖，不增加原18包完成计数。R1第5检查点已本地保存、仍未验收；launcher03实际8断言/3图，RESET数据库已提交/UI完整成功提示，但response.finished观察失败，具体因果未知。固定普通user/user-role/grant/LOGIN四行已精确恢复、105其他行及原运行环境保持。R1安全headers诊断已独立审查并一次直接合同通过。A220唯一标准full仍50PASS/A58FAIL/121未执行、full1/1、9/10提交，不追加标准full。原18包12/18。

## 目标与冻结范围

仅修frontend/src/services/systemApi.ts resetManagedUserPassword成功分支：返回前await response.text，等待完整body，不解析成功文本。保持URL编码、PUT、原password字节、Content-Type、WriteResult、非成功parseErrorMessage和catch失败返回；body失败不得重试写入。JDY仅业务术语参考，本包不新增业务或视觉范围。

相同模块已有logout/changePassword完整读取，可复用既有R15 actual-module合同范式。读取实际整个TypeScript模块并编译/VM执行真实导出，只模型化fetch/text，覆盖延迟完成、200/204/非JSON、body拒绝/同步throw/fetch拒绝、原错误解析和请求字节。不能用复制实现或源码字符串代替行为证明。

## 允许路径与负责人

root唯一写生产systemApi.ts上述一行、新scripts/a223-reset-response-body-contract.mjs、docs12/09/总表/本包报告资产归档、运行和Git。所有其他生产函数、backend/auth/helper/runner/manifest/权限/迁移/catalog/scope保持。两现有代理只读指定候选和实际安全证据，最多主代理外3槽，不新建代理；不同时执行suite/API/DB/browser。完整私有凭据/行/日志0700/0600不入Git。

## 验收与执行

1. 针对实际导出的16项direct合同一次；frontend npm run build一次含类型检查。先独立静态review，原R15/owned10组/artifact合同源码未变承接证据，不重复无变化门禁。
2. 独立review、文档治理和本地源码检查点后，在strictclean新HEAD一次selected A58：node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs。唯一脚本1项、noAutomaticRetry；不是标准full，本包full0/0。精确冻结当前来源、原8容器11卷/匹配应用、真实DB/Redis身份和上次恢复终态，runner启动至cleanup结束不手工写tracked/verification。必要失败按证据精确保全/恢复，不凭前缀清扫。
3. 必须完整创建/普通仓管403与菜单拒绝/退出/管理员reset完整HTTP200/精确新代际与重置后角色账套登录/退出、四张实际PNG/DOM、安全脱敏结果、普通身份独立wrongCAS+精确图0及creator closed、父十项/锁释放/源码保持。toast或数据库已提交不能替代完整HTTP/登录/清理；原FAIL和因果不确定记录保持。
4. 真实一次成功结果按来源适用性可承接R1，避免重复业务run。独立终审/归档精确敏感检查/本地commit后才接受R3，再恢复R1收口；R3不能关闭主A220或A210，也不能重新定义172最终全量合同。

frontend单行不改变backend输入指纹，现有Vite服务读取当前源；构建和新实际launcher核来源/health，不为此后台无故重启。此前精确恢复后的注册listeners和Docker账套身份保持。

## 时间、预算与停止条件

预计15—45分钟，中等置信，最大不确定是此body消费能否解决真实CDP终结观察；不把预估变成停止期限。墙钟无上限，Goal token/累计代理不限沿user_authorized_20261003_unbounded_tokens_agents；上下文压缩不限沿user_authorized_20261003_unbounded_compactions。最多10提交、当前0/10、full0/0，累计子代理不限、并发主代理外最多3且仅复用现有只读者。70%提交按user_authorized_20261006_commit_threshold_continuation报告继续；10提交/安全/full额度保持。必要范围外按user_authorized_20261003_out_of_scope_continuation保留证据拆独立包连续处理，不因3问题停止；新的业务取舍、原数据破坏和push/上线须另有授权。Goal包级token统计当前不可用，不冒称计量。

## 明确不做

不改认证/密码规则/角色账套/会话/共享guard/SQL/清理协议，不扩其他写接口，不强制成功JSON、不加重试/超时或把timeout当成功，不修改原容器/卷/业务数据，不扩应收应付，不push或上线。不重跑已验收无变化门禁或标准full，不提前称本轮ERP可交付。


## 一次门禁采集修正

16项真实模块合同已一次PASS。首次构建有Vite完成输出且无TS错误，但collector错误要求npm回显脚本串，未保存child exit就拒绝；这是采集器FAIL，不推定产品构建FAIL。保留原日志和失败投影，不重跑16项；移除错误回显要求、以工具原生exit回执进行一次必要构建证明补采，关闭缺失终态证据，不重跑业务或扩大范围。


## 源码与直接门禁检查点

批准一行生产和16项合同已原字节应用；16actual-module一次PASS（fetch16/text15/json0、真实延迟1/body故障3含syncthrow/fetch故障1）、新前端构建原生exit0，已独立终审。首次collector错误与两次实际build如实保留；Vite服务当前源码成功body消费已HTTP核验，未重启backend。一次精确selected launcher/close候选静态PASS；保存本包第1/10源码检查点并验证strictclean后，冻结新HEAD启动唯一一次actual，不自动重试、不额外standardfull。

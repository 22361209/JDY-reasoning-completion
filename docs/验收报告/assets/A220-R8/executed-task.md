---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220-R8
title: A196迁移健康检查可靠性
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R8 A196迁移健康检查可靠性

## 当前状态

2026-10-06激活（时间以bdba1f78提交记录为准），唯一活动包。R7已验收提交879775c9及两份既定日志补追踪e27b7487，4/10、full0/0，提交后干净；A153完整导航和收尾通过。主A220仍未验收，主提交2/10、full0/1；必要覆盖35/97，4项既有新PASS及R7的A153待主包承接。原18包12/18；A210待验收、A211—A219完成，A221—A224未激活。

## 目标

JDY仅作产品参考，本包属于当前ERP迁移验收可靠性，不涉及参考页面或扩展业务范围。

原A196 run82bd86548147在migration-1-start的health-fetch发生AbortError：单次1秒计时将启动期间GET中止设为healthUncertain，业务断言0、自动删除自有库被阻断。原日志已应用129项迁移并启动Tomcat，但健康完整身份未确认，不能当成迁移验收通过。遗留库已在R6按精确所有权恢复；本包保留原FAIL。

先检查健康请求及进程闭合的实际合同，复用现有HTTP/进程能力，只修确定的启动等待与请求关闭问题。成功必须确认完整响应、run绑定指纹、service/status及禁用测试API；瞬时未就绪不能伪装成功，未知请求/进程不能绕过安全清理。

## 允许路径与责任

root唯一写仓库、Git、运行与数据库；子代理只读诊断/独立review，只写指定/tmp。允许scripts/a196-password-migration-regression.mjs、直接必要HTTP helper与tests、scripts/a210-r14-password-migration-contract.mjs的真实源码绑定及受影响场景、本任务docs/09、docs/12、总表、archive、验收报告/assets/索引。禁止修改业务迁移/密码算法/权限/guard/manifest；新增共享机制前核对现有复用点。本包不修R9受保护FD缺口。

## 验收与执行顺序

1. 安全投影原FAIL和启动时序，核实际代码与已有HTTP/资源闭合合同；没有新原因不重跑旧业务失败。
2. 明确最小修复与正常/启动超时/响应体中断/错误身份/信号/总截止负路径。保留一切库OID/owner/marker、维护身份、session/Redis归属、实际进程关闭与原数据边界。不是简单增加超时或忽略AbortError。
3. 针对性真实本机HTTP合同及已有离线A210-R14驱动合同各一次，必要直接共享合同按diff选择；独立review。
4. 冻结干净来源后一次标准selected A196迁移完整执行：新空库和二次启动，全部SQL/Java历史及V124哈希/幂等性、两次真实进程健康及停止、sessions/Redis清理、自有库删除、父资源和锁收尾。此为area单项，不计full。
5. 归档一次完整性/敏感信息检查、治理、本地commit。原失败、私有凭据和日志边界保留；主A220仍待验收，再转独立R9。

## 时间策略、预算与停止条件

预计1—2小时，低置信度，取决于请求关闭机制和真实迁移结果。墙钟/Goal tokens/累计子代理/压缩无上限，沿user_authorized_20261003_unbounded_tokens_agents和user_authorized_20261003_unbounded_compactions，root外最多3并发。每约60分钟核实际进展。

提交0/10，full0/0；每阶段一次针对性门禁，不无变化重跑。主A220 full0/1保持。有限预算70%或10提交按规范汇报；必要范围外问题按user_authorized_20261003_out_of_scope_continuation留证独立分包连续处理，不因3次失败停等。未知写入/身份/资源漂移先安全收束。

## 明确不做

不更改历史迁移、现有业务数据、登录密码政策或产品页面；不修R9，不应用A115/A126/A162候选，不扩大回归manifest、不重跑full或已通过无变化业务，不重写历史报告。不push、不上线。局部或A196通过不能替代主A220/18包整体完成。

## 最小实现与合同冻结

沿既有logout独立连接和A208真实close语义新增scripts/helpers/regression-health-request.mjs（仅node:http），A196调用并将其纳入sourceIdentity。GET限本机精确健康路径，不跟重定向；保持单次1秒，完整body/end/complete及request、已有response/socket真实close才返回。关闭另限1秒，未知关闭始终sticky healthUncertain；只允许已关闭的响应头前自有deadline和ECONNREFUSED继续启动等待。64KiB健康响应上限，原状态/JSON/正文故障保守拒绝、身份校验保持。

启动原240次上限保持，增加360000ms总截止（原240×1500ms名义上界）；到期不发下一请求、不把晚到成功认健康，关闭收束仍必须完成。停止信号优先于重试，catch先登记未知关闭；完整body结束后停止操作timer，避免干扰独立关闭阶段。两项边界来自首次独立review并已修正，待合同验证。

旧与新真实readHealth/waitForHealth在同类loopback服务器对照：旧首次1秒AbortError、healthUncertain；新先证明第一次连接关闭、第二次完整响应成功。此对照为真实HTTP加给定process-liveness，不是数据库/真实迁移PASS。新真实helper合同与旧R14完整模型分别验证原生传输和驱动所有权/清理；旧retainedFaults及业务断言保持。允许新增scripts/tests/a220-health-request.test.mjs；没有修改auth、A208或guard。

R7两份既定日志追踪遗漏已独立补交付e27b7487（R7第4/10、full0/0），不修改任何证据字节；49项均已纳入Git。现恢复R8候选。R8激活bdba1f78为1/10，R14完整模型93/93已通过（含75个实际命中故障注入、总截止/晚到健康/信号叠加未知关闭），原业务/所有权/清理断言未删除。真实HTTP及标准迁移验收仍待完成。

## 直接合同与实现保存

真实HTTP合同17/17通过，其中14个原生网络场景、1个真实源码URL验证、2个明确模拟事件/计时场景；客户端close在server teardown前核对，0未处理拒绝。R14模型首轮93/93，review发现240次与360秒同时到期的覆盖歧义，新增即时拒连独立次数上限后94/94通过、75个命中故障注入。此为测试覆盖补全，没有再改生产源码；原93输出保留。独立代码与合同review无剩余发现。

生产A196 SHA443f8c39c5df8e6a0e81655b9941b14993069049ea3ae7c6acc901dd48179da0；HTTP helper SHA99475895e77957e701b78b73ffc95cdc51a2d3f8657bbcd7b42ecb5d2cb8c5ec。保存本次实现后为R8第2/10，full0/0；接下来固定干净HEAD运行一次area:security --only scripts/a196-password-migration-regression.mjs。任何新失败保留并先证明清理，不重复无变化门禁。

## 首次标准入口前检拦截与配套登记

actual-01冻结a391531b，43.879秒exit1，所有pin保持；preflight在分析A196源码时以“local module dependencies must use the audited static regression module set”拒绝新增helper。未执行A196、无新迁移结果；现存latest仍是2026-10-04旧PASS，禁止承接为本次证据。canonical已释放。原前检失败完整保留。

这是本diff引入的遗漏，本包必要路径补充scripts/helpers/regression-preflight.mjs及scripts/regression-admin-credential-contract.mjs：沿现有audited path + restricted importer机制仅登记新helper且仅A196迁移入口可导入，不改运行guard/manifest或其他角色能力。实际helper仍参与递归源码审计；新合同验证完整entry/helper通过、4个错误调用方及reexport拒绝。直接凭据合同及增量独立review后保存为R8第3/10，使用actual-02记录修后第一次真实迁移；不重跑未变化17/94合同、不新增full。

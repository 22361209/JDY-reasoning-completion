---
status: accepted
owner: root
taskId: A220-R9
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

# A220-R9 受保护文件描述符边界（已验收）

来源A220-R7-OUT-01。R7新合同在旧源码2435873f上已经证明：受保护路径写open被拒，但预先打开的受保护临时文件FD可由公开fs.closeSync关闭。R7最小只读性能修复前后此失败相同；旧TAP和原始严格合同必须保留，不把后续R7合同通过说成此项已修。R7历史已验收；R8已验收提交d2ae5fdc。当前唯一活动包为R9，具体冻结边界以docs/12为准。

目标：先确认macOS原生/dev/fd解析及实际可达性，逐项核公开descriptor mutation入口、现有私有控制FD和原始运行文件的保护；最小修复确定可达的缺口，不能用平台豁免、模拟成功或删除失败断言收口。此项在主A220最终验收前处理；A196健康可靠性已在A220-R8独立验收。

允许范围在激活时进一步冻结为scripts/helpers/regression-child-process-guard.mjs、直接descriptor边界合同及必要受控guard/probe；root独占写入，子代理只读。保留完整性/进程/租约/签名合同，不扩通用沙箱或改ERP产品、DB、权限、manifest。激活前不得顺手在R7修改guard。

验收：原生最小复现→修复及相同负合同通过；公开受保护descriptor写/关闭与允许的普通文件行为、异常/FD复用/未知归属边界按实际修改覆盖；必要真实guard与退出签名证据；独立review、报告和本地commit。原失败不改写。具体直接门禁已在docs/12冻结；full0/0，不重跑已用full。

预计1—2小时、低置信度，最大不确定是原生FD身份方法与现有信任加载闭包。墙钟/Goal/累计代理/上下文压缩无上限，root外并发3，提交0/10；有限预算70%及10次依规范汇报。范围外问题留证分包连续执行，不因3项停止；未知写入先安全收束。不上线、不push、不覆盖原业务，原18包计数不因依赖增加。

最终43组件/54保护及4普通/完整guard收尾/172入口21依赖审计通过，来源77f91bb4；本次归档4/10、full0/0。原FAIL均保留，主A220未验收。见[报告](../验收报告/验收报告-A220-R9-受保护文件描述符边界-20261006.md)。

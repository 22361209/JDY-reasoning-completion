---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-04-D1
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261026_a227_unbounded_tokens
maxCommits: 10
maxConcurrentSubagents: 2
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-04-D1 采购退货权限测试夹具同步

状态planned；父包A227-04检查点提交后激活，一次仅此包实施。已有失败run`1926bb0a-f49b-47fb-ac4a-82b55d0c041d`保留：233/234，采购退货权限第46行失败，28类总14.780秒，清理PASS。A220已将生产端改为真实DocumentPermissionPolicy的READ/READ/AUDIT，旧测试却mock整个policy，void校验默认无效；本包只修测试夹具，不改变已确认的业务权限。

Root唯一写测试`backend/src/test/java/com/jdy/erp/purchase/api/PurchaseReturnReplenishmentPermissionTest.java`及该入口登记摘要、任务/验收记录。setup改用真实policy搭配原mock权限服务；两个正例补已有规则必需的read权限，保留audit权限与所有原403、无交互、锁顺序、版本/token/原因绑定断言。增加一项“有read无audit可预览但复核403、无锁与写服务调用”的边界验证。禁止修改生产代码、放宽断言、跳过类、增加外部服务或扩大业务范围。

门禁一次`node scripts/run-regression-tier.mjs fast`，复用父包刚冻结的同一28类批次，验证夹具变更后整批结果及上下文互不污染；不另重复原三类门禁。沿已验收runner的一处A226 UUID根，先登记后创建，准确清理；外层原target前后快照及资源独审保持。登记检查只读。全部原断言与新增边界通过、无新原输出变化、清理及独审PASS后独立commit，并复用该批回执恢复父包，不无改动重跑。

墙钟/Goal token/累计子代理unbounded（授权`user_authorized_20261026_a227_unbounded_tokens`），最多10提交、同时2个子代理、full0；提交70%停等取消，每包10上限保持。子代理仅只读审查。无push/部署/原数据修改/原服务启停/历史清理；原A227-03恢复未证事项不在范围。实际测试时间与完整源码/资源证据记录于本包验收，不把这一依赖修复称为全目标完成。

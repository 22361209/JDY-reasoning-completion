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

状态accepted，以本轮第1/10独立本地提交成功为生效条件；基线父包检查点`b6f9a59e`，提交后恢复A227-04并复用本次同批回执。已有失败run`1926bb0a-f49b-47fb-ac4a-82b55d0c041d`保留：233/234，采购退货权限第46行失败，28类总14.780秒，清理PASS。A220已将生产端改为真实DocumentPermissionPolicy的READ/READ/AUDIT，旧测试却mock整个policy，void校验默认无效；本包只修测试夹具，不改变已确认的业务权限。

Root唯一写测试`backend/src/test/java/com/jdy/erp/purchase/api/PurchaseReturnReplenishmentPermissionTest.java`及该入口登记摘要、任务/验收记录。setup改用真实policy搭配原mock权限服务；两个正例补已有规则必需的read权限，保留audit权限与所有原403、无交互、锁顺序、版本/token/原因绑定断言。增加一项“有read无audit可预览但复核403、无锁与写服务调用”的边界验证。禁止修改生产代码、放宽断言、跳过类、增加外部服务或扩大业务范围。

门禁一次`node scripts/run-regression-tier.mjs fast`，复用父包刚冻结的同一28类批次，验证夹具变更后整批结果及上下文互不污染；不另重复原三类门禁。沿已验收runner的一处A226 UUID根，先登记后创建，准确清理；外层原target前后快照及资源独审保持。登记检查只读。全部原断言与新增边界通过、无新原输出变化、清理及独审PASS后独立commit，并复用该批回执恢复父包，不无改动重跑。

墙钟/Goal token/累计子代理unbounded（授权`user_authorized_20261026_a227_unbounded_tokens`），最多10提交、同时2个子代理、full0；提交70%停等取消，每包10上限保持。子代理仅只读审查。无push/部署/原数据修改/原服务启停/历史清理；原A227-03恢复未证事项不在范围。实际测试时间与完整源码/资源证据记录于本包验收，不把这一依赖修复称为全目标完成。

## 验收结果

一次fast run`32bf098b-e8bd-4981-807f-2e54e95b6199`：28类、134个不同方法、235/235案例PASS、0跳过，首错/恢复/清理错误为空。原234案例逐项保留，只新增`readPermissionAllowsPreviewButCannotAuthorizeReview`。原3项权限测试和断言全部保留，真实policy恢复有效拒绝，生产权限及manifest未改；代码独审PASS，登记摘要`6841905b0b720a460c1e58e12e73bbde63682f2adb403238a111c7c7ab5c7ecf`准确。

外层Node命令至退出13367.309208ms；内部总12901ms、Maven构建/执行11429ms、清理1230ms、DB setup0。依赖缓存已热、build目录新建、无外部服务。构建未与JUnit执行独立计时，外层不包含原target快照及独审尾程，不宣称可信全阶段measurement。原`backend/target`1175项路径/身份/元数据/内容SHA前后相同，快照摘要`01b40091100fffd2216b07310b87611493e4aa016cb3311cc1497b3b29160ced`。

独立资源验收PASS：1084项删除计划/能力/回执逐项身份与路径一致且均缺失，本轮javadoc inode157843764已删除；4个登记PID和2个PGID缺失，活动lease缺失且释放链匹配，最终lsof无句柄，仅留三份普通单链接回执。561来源、manifest及测试登记SHA匹配。独审原target前快照依主执行者证据。resources SHA`31d386cd3e54b899283acf311e4e804be140bc303672a106d65aac5091b37910`，result SHA`5a66ba787a39b9c383d3dd15f7822c38eee2de97db7020323f9aa0b2cbe310d0`，deletion SHA`1616b46859607e4a9e4141c54843650c4f9f5f1aa338c6f04ac069f5d1fc4528`。

1030项登记检查通过；快照检查首次发现09未写完整活动任务名，补准确标题后定向复验通过，不重跑业务。旧失败回执保持。full/push/部署0，无新增范围外业务失败；本包完成仅修复这一既有测试夹具，父包与全Goal继续。

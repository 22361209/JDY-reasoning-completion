# A220 恢复验收：A115 / A126 / A162 候选静态复核

结论：**当前三份候选无阻断性发现，可以由 root 按现有窄增量应用。** 这只是候选与当前源码的适用性及断言强度复核；三条实际标准入口尚未由本复核执行，不能计为 A115/A126/A162 PASS，也不能推进 A220 必要覆盖或 full 计数。

复核基点：HEAD `48ef4b78b79a9e9785591766a81ed7f6f6996b4f`。唯一活动主包 A220，主包 2/10 提交、full 0/1，原 18 包 12/18。已读当前 docs/09、docs/12、CLAUDE.md 和执行政策。只写本 `/tmp` 文件；没有修改仓库、候选、历史报告或配置，没有执行脚本入口、测试、runner、DB/API、浏览器或服务操作。

## 适用性与未漂移证明

三份候选与三份仓库原脚本 SHA256 均与指定归档评审记录一致。当前仓库原脚本不存在未提交修改；本次对比仍只有如下增量：

| 文件 | 当前候选相对原脚本 | 可以应用的精确范围 |
| --- | --- | --- |
| A115 | 22 行新增、8 行删除 | 新增读取 DocumentPermissionPolicy 源码；末尾两报表固定 read 码，以及三盘点列表 listKey→type→group→READ 委托合同 |
| A126 | 6 行新增、2 行删除 | 两个 sales.order 拒绝原因从 audit 改 read；setup 增加 WAREHOUSE 真实会话 permissionCodes 数组及缺 sales.order.read 前提 |
| A162 | 28 行新增、7 行删除 | 三文档固定 read 码及独立 13 方法动作表；FINANCE 真实会话缺三组 read 前提；将旧 RequirePermission 文本合同改为有界 RequireDocumentPermission 精确方法合同 |

`git diff --stat 02ab422b HEAD -- <直接产品与脚本路径>` 无输出：三个原脚本、三个采购 Controller、DocumentPermissionPolicy、ListStubStateGuard、frontend catalog 在 A220 checkpoint-02 至当前 R9 HEAD 之间无改动。A115 三个直接产品输入的 SHA256 也与归档一致。R9 当前 regression-auth 的显式 Cookie 保留路径另作只读核对，见下文。

## A126：固定 read 拒绝原因有真实角色前提

- setup 使用 `warehouseFixture.login("BLD-TEST")` 得到的 warehouseCookie，自身调用 `/api/system/session`，保留原 WAREHOUSE、BLD-TEST/public 路由断言。新增要求 permissionCodes 必须为数组且不含 `sales.order.read`，没有用空数组兜底缺字段。
- 新前提位于 baseline 捕获及后续业务链之前；失败进入原异常/精确清理流程。此处没有修改角色授权，也没有用管理员会话替代仓库员会话。
- 原两次真实 POST 都保留：销售订单 draft，以及已创建真实销售订单的 audit。严格 403 不变，仅把固定业务原因改为 `当前角色无权执行该操作：sales.order.read`；没有接受任意 4xx 或去掉拒绝原因。
- 当前 SalesOrderController 对应方法分别声明 CREATE / AUDIT。DocumentPermissionPolicy.requirePermission 先验证本组 READ，再验证写动作；无 read 时首先拒绝 read，与候选预期一致。
- 其余销售主链、部分数量、来源累计、冻结/关闭/红冲/作废、页面与清理代码均无 diff。新增 evidence 布尔值只在真实前提成立后赋值。

此结论表示候选会在真实执行时验证缺权前提，**没有声称本次已实时读取 WAREHOUSE 的当前授权**。若执行时已有 read，必须以前提失败保留真实结果，不能为通过而撤权或放宽原因。

## A162：真实 FINANCE 会话与独立动作合同

- `loginApi(..., "finance", ..., "BLD-TEST")` 返回的 deniedRoleCookie 被显式传入 `/api/system/session`。候选要求 HTTP 200、authenticated=true、FINANCE、BLD-TEST/public 及 permissionCodes 数组，随后逐项要求缺 purchase.order.read、purchase.in.read、purchase.return.read。
- 当前 `installApiSession` 只有 caller 未提供 Cookie 时才补隔离管理员 Cookie；对于显式 Cookie 的请求，即使 401 也不以管理员身份重试。因此新增 session 检查与原六个拒绝 POST 使用的均是被拒绝角色自身会话。
- 三个 read 码来自候选固定字面常量，不是从 session 或产品反推。session 权限码来源与产品鉴权同属真实角色有效授权查询；候选仅要求缺码，没有改变 DB 或授权。
- 三组 draft/audit 共六个原 POST、严格 HTTP 403 和响应包含对应精确 read 权限码均保留。存在性校验不能替代权限拒绝；缺 read 时后端鉴权先于实际业务方法成立。
- 13 个方法的预期独立固定：采购订单 saveDraft=CREATE、audit=AUDIT；采购入库 saveDraft=CREATE、audit=AUDIT、reverse=REVERSE、delete=DELETE、voidBill=DELETE、redReverse=REVERSE；采购退货 saveDraft=CREATE、audit=AUDIT、reverse=REVERSE、delete=DELETE、voidBill=DELETE。
- 注解提取现在只允许 Mapping 后紧邻的连续非 Mapping 注解及空白，随后立即是目标 public Map 方法声明；不能跨越前一方法声明/函数体借用注解。每个预期方法要求精确匹配一次，并只有一个 RequireDocumentPermission，且精确 type/action；旧 RequirePermission 回退仍被禁止。当前三个 Controller 的对应 13 方法声明与固定表一致。
- 对原两个采购订单方法的覆盖没有被扩大解释为全部采购动作证明；采购订单既有 reverse、退货复核等其它方法没有被伪称新增覆盖。既有订单→入库→退货业务调用、源数量断言、逆向约束、审计日志、宽窄浏览器和原清理代码均无 diff。

本次没有重新运行归档中的负变体测试。当前有界源码与修正评审一致；不能将静态匹配声称为运行时鉴权或真实 403 的替代。

## A115：五键读取委托适配，不由实现生成正确答案

- 两报表固定期待 `purchase-summary-report → purchase.order.read`、`task-track-report → production.task.read`。分别核对真实 frontend catalog 和限定 READ_PERMISSIONS 块；权限码正则的点被转义。
- 三盘点列表固定 tuple：stock-count-form-list→stockCount→inventory.stock_count；stock-count-gain-form-list→stockCountGain→inventory.stock_count_gain；stock-count-loss-form-list→stockCountLoss→inventory.stock_count_loss。预期不是从产品 map 提取后回填自身。
- DOCUMENT_LISTS 与 PERMISSIONS 分别在各自有界 Map 块内核对；并显式要求 listKey 的真实类型委托 `requirePermission(documentType, DocumentAction.READ)`，policy 使用 documentType 查询权限组且 READ 后缀为 `.read`。这保留了原五键精确读权限义务，适配当前共享分权实现。
- 原独立 requiredFormalReportIds、REPORT_OWNER_SPECS、DEFINITIONS_ASSEMBLY、catalog 唯一 owner、显式权限/OR 组合、固定退役入口、F029/F042/F061/F091/F093 固定 catalog 子集、六项 capabilityChecks 必须全 verified，以及共享生命周期动作 helper 合同都未改动。catalog/registry 解析是读取实际值用于比较，没有把菜单集合、权限支持集合和动作能力集合自动合并为相等预期。
- 候选没有给单据增加生命周期、编辑锁、删除或输出能力，没有改实际授权服务、前端菜单或业务代码，也没有将写动作统一降为 READ。

## 历史评审引用限制

已读指定 `a220-followup-contract-candidate-review.md`、`a220-followup-contract-candidate-fix-review.md`、`a220-a115-contract-candidate-review.md`。A162 初审正文记载旧的跨方法懒匹配 P2，但其末尾 A162 SHA256 与修正评审/当前修订候选同为 `e6b7...8808`；所以仅凭初审 hash 不能重建当时有问题的候选文本。该历史记录保持原样。本次以当前实际文本、有界方法结构和后续修正评审确认 P2 已关闭，不把初审 hash 当作旧缺陷输入的独立证明。此限制不影响当前增量适用性，也不新增测试或产品修改要求。

## 指纹与后续边界

| 输入 | SHA256 |
| --- | --- |
| 候选 A115 | `91c0ecdcf5b27875d1fb3fb2e94dcf54d667fd049f13987628f41f06493f7c4a` |
| 候选 A126 | `33343e388796d034298ba0d6e4a075d0c2b5e039c09eae7a74893d4fa498cbec` |
| 候选 A162 | `e6b7dda42b3dbd9dfa9421260cb34cb054ba24400742b8a9b1b95bfe85ae8808` |
| 原 A115 | `2e25b2d82e77d24488c6936e2da8dd36f5cfadde106a3618e6b884a4d379abec` |
| 原 A126 | `1e459a3fe3cbac25cede3275c4f272d6b490b292d3235e1bb1484253210733be` |
| 原 A162 | `a35aefc78dce4e432b563f53b6462e6cb5cd6711e175ce7cb1f1d0d2009f54d0` |
| ListStubStateGuard | `a6baea50bd8b97dc89685415d9edf4a984b36e7bd3fa075764841c5870f1a050` |
| DocumentPermissionPolicy | `55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8` |
| frontend/src/modules/catalog.ts | `1e8352bed85867bb48204c2a5d13e75ecc24531c42e11fb2344e0032bc0ac6b8` |

root 可应用以上三份候选，按当前 A220 冻结计划将 A126/A162 纳入原 sales/purchase 实际入口，将 A115 按既定区域/full 责任执行；manifest 无增删需求。运行前冻结被测输入，遇真实前提不符或失败按当前 fail-fast/清理规则保留证据。此复核未授权激活其它任务包，也未证明区域/full 完成。

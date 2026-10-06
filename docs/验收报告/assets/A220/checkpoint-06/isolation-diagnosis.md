# A220 plan09 批08：两处来源投影断言失败诊断

结论：**两处都是旧集成断言取证位置与 A220 固定用途投影合同不一致；未找到需要扩大生产投影的字段缺失。建议最小修复仅调整两个测试文件，保留并增强原 tenant、库存、来源与精确剩余量保障。** 不应为通过测试将完整生产任务上下文或销售订单库存字段加回录单来源白名单。

本报告是只读诊断，不是修后 PASS；本次失败、95/97 的历史通过及尚未执行 A140 均保持，full 仍未执行。只读两个新 XML 的 suite/testcase/failure 部分，不输出 system-properties/environment/stdout/stderr；没有测试/API/DB/服务/浏览器操作，没有修改 repo，只写本 `/tmp` 文件。

## 本次事实及来源

- `verification/a220/remaining-v9-batch-08/parent-result.json` SHA `d174178031506373e079fb3aeb0002fe0fff197ed07b437a60d27ca0663fce8d`，run `9661f4ec33a443948d990ed06eec8ab7`，07:43:36.369Z—07:47:07.270Z。
- account-set-switch-ui 为 status0；full-isolation 为 status1，区间07:45:54.169Z—07:46:45.958Z；二者 sharedStateInvariantError 均 null。父 total2/bad1/skipped1；不能把被跳过 A140 当失败或通过。
- `TEST-com.jdy.erp.system.tenant.TenantProductionChainIsolationTest.xml` SHA `58cad4133eb141c116c0a1fa916e60dd773b13672a419865e1128a544b76499f`：10 tests、1 failure、0 errors；失败方法 `materialIssueDraftKeepsRequestedQtyAndShowsTaskContext` 第280行实际返回 document 三键 billDate/department/sourceOrderNo，旧断言要求 billNo。
- `TEST-com.jdy.erp.system.tenant.TenantSalesChainIsolationTest.xml` SHA `bb802a4a5136c1fba95702102fe96be93146cd7e6be5465ea0ea8df23028c26f`：2 tests、1 failure、0 errors；第171行调用 assertOrderSelectableStock，第720行组合断言失败，assertDecimal 第812行 actual=null。
- 诊断读取时窄 Git diff 为空。投影 SHA `282d6e7e31908ec6369408c218d261c1ada4b56c95649939e02186459d55aaf3`；生产测试 SHA `fe26f6de2f8a40a232ddd4767fdced8c5e8539e0a19e98fa9f6852186f92f864`；销售测试 SHA `43d3ae736ab9f90ebe6972817a564da04689c1a60a88c39d622e9c1bf44dad5e`。这些是修复前诊断字节，不替代 root 后续最终 diff 审查。

docs12 固定来源投影已明确按实际消费者冻结白名单，不输出无关源单头/累计/人员字段；库存查看有专门用途权限，完整源单详情仍走源读权。以下判断结合真实消费者，不仅根据现有白名单倒推测试答案。

## 生产领料：保留源任务上下文，改从任务详情验证

真实链路：

1. `MaterialIssueAppService.previewFromTask` 第259–342行 SQL 内部确实取了 billNo、planNo、planLineNo、sourceKind、内部ID和状态，用于查找任务、物料、冻结用料和计算候选。
2. 返回 document 时调用 `DocumentSourceProjection.projectRow("material-issue-preview-document", task)`；该 purpose 精确保留 sourceOrderNo/billDate/department。内部 SQL 有字段不等于应将它输出给只有目标录单用途的消费者。
3. `MaterialIssueForm.vue:394–413` 实际只读上述三个 document 字段；产品取独立 productInfo，行取独立 lines。`previewLineToFormLine:419–438` 消费精确 remainingQty/qty 和库存四值，现有对应 product/line purposes 均保留这些字段。
4. `DocumentSourceProjectionTest.previewDocumentDoesNotReturnTheFullSourceTaskHeaderOrInventFields` 已要求 preview document 仅三键；产品入库 remainingProductQty 与 completableQty 的已修复独立合同也保持。
5. `ProductionTaskAppService.taskDetail:1049–1143` 正式详情 document 明确输出 billNo、planNo、planLineNo、sourceKind；该接口正由 `ProductionTaskForm.vue` 的 fetchProductionTaskDetail→applyPreview 消费。共享 TS `MaterialIssuePreview` 类型也被任务详情复用，其中可选的完整头字段不能反证领料录单 preview 应全部暴露。

最小修复建议（仅生产测试）：

- 仍调用同一 `previewFromTask(taskBillNo)`，断言 document 的 sourceOrderNo 精确等于本任务、department 等于既定 `A119-PROD-DEPT`、billDate 有效；可用 containsOnlyKeys 固定三键，明确无 full-header 漏出。
- 在同一 tenant、同一 taskBillNo 下调用既有 `productionTaskAppService.taskDetail(taskBillNo).get("document")`，将原 **billNo=taskBillNo、planNo=planNo、sourceKind=PLAN_ROOT、planLineNo=1** 四项等值断言完整移到该真实详情。不是删除四项，也不写成“有任意值即可”。
- 下游 saveDraft requested qty=3、母件 taskQty/remainingQty=5、子件 remainingQty=10、stockAvailable=30、保存明细 qty=3 等现有断言全部保留；不得将请求数量回退为可领10或把 null 视为0。
- 保持 tenant fixture、同编码隔离及其余9个用例与生命周期/库存 trace 不变。现有投影单测如需补齐负向，仅在原 preview 输入中显式放入 billNo/planNo/planLineNo/sourceKind 并继续要求三键，不需要新增生产接口或扩大 purpose。

因此这里缺失的是旧测试仍把 preview 当完整源任务头的假设，不是 billNo/planNo 等领域事实丢失。

## 销售订单来源：候选剩余量与详情库存分别验证

真实链路：

1. `TenantSalesChainIsolationTest.assertOrderSelectableStock:716–726` 从 `SalesOrderAppService.selectableLines` 的一条来源候选取 stockOnHand/stockReserved/stockAvailable；首次 null 来自投影删除字段，不是 SQL 库存值为 null。
2. `SalesOrderAppService.selectableLines` SQL 对余额使用 inventoryScopeId() 精确 account_set_id，并 COALESCE 四库存值；返回时经 sales-order-source-selector 白名单。新 `SourceSelectorListQueryAdapter.salesOrderSpec` 同样先有库存 SQL/fields，再由 entryProjection 限制外部选择字段。没有证据表明需改 SQL 余额或 tenant 条件。
3. `DeliveryNoticeForm.vue:195–219` 来源候选面板显示销售订单、行号、客户、物料/单位/重量、**remainingQty 剩余可通知**、价格/交期/备注；无库存列。`selectableLineToFormLine:336–364` 回填同类录单必需字段，未读取任何库存四字段。
4. `SelectableSalesOrderLine` 本身无 stockOnHand/stockReserved/stockAvailable/stockInTransit；四库存字段属于其扩展 `SelectableDeliveryNoticeLine`，且 sales-out 消费该后一用途。不能把“订单→发货通知来源”和“发货通知→出库来源”混为一类。
5. 测试内已有 `assertOrderDetailStock:728–738` 从 `salesOrderAppService.detail(orderNo)` 校验库存三值；A账套切回后已经使用它核17/1/16，证明适当的真实读取位置已经存在。

最小修复建议（仅销售测试）：

- 保留两账套各一次真实 selectableLines 查询和 singleElement，保留 billNo 精确等于本账套订单、productName 精确为 A/B 账套名称；继续约束当前客户/仓库，增加或明确 **A remainingQty=6、B remainingQty=2** 的数值断言，维持剩余可通知业务保障。
- 明确候选中无 stockOnHand/stockReserved/stockAvailable/stockInTransit（可连同 ownerName 作负向）；这是当前用途合同，不能为了旧断言再暴露专门库存数据。
- 将原 A 初始20/0/20、B 初始7/0/7 三库存等值验证，完整移到同一时点同一订单的 `assertOrderDetailStock(orderNo, onHand, reserved, available)`。可同时复用已有 assertBalance 做当前账套库存读，但不能只以 mock、SQL常量或“非null”代替这些精确值。
- 原后续发货通知预留、销售出库审核/反审核/重审核、剩余通知1、余额17/1/16、B独立预留2后可用5、回A仍17/1/16以及对方客户/物料不存在的断言全部保持。测试方法或辅助方法可重命名为准确表达候选和详情，不能删除方法调用来避开失败。
- 不改两个来源SQL对通知状态的既有差异，不扩 stock白名单，不改库存归属/余额/预留计算、权限、Vue或TS接口。这些不是此次失败的必要修复范围。

## 95 项承接与最小新证据范围

按冻结 plan09 credited88 加已结束05d/06/07的6项，再加08已通过 account-set-switch-ui 的1项，去重为 **95**；未承接仅：

- `scripts/a119-full-isolation-regression.mjs`：本次真实 FAIL，必须保留原父/新 XML 失败，不由测试编辑改写历史结论。
- `scripts/a140-employee-financial-account-regression.mjs`：原批未执行，仍需真实执行。

若 root 采用上述**只调整两个测试的取证位置**方案，则生产源码、前端、数据库结构、权限和运行行为完全没有实现差异，95项原有业务通过可按原限制继续承接，不能把测试文件 source pin 改变机械解释成95业务入口需要全部重跑。

本次在95入口源码中作直接引用/执行检索：

- 实际执行这两测试类的是 `a119-full-isolation-regression.mjs` 的8类 Maven selector；它本来就在失败差集内，不能提前承接。修后该标准入口需给出真实的新成功证据，再运行未执行 A140；执行安排由 root 按一次针对性门禁策略冻结，本 reviewer 未运行或要求额外完整回归。
- 已承接 `scripts/a147-inventory-source-trace-regression.mjs` 是唯一直接文本依赖：它读取这两个测试文件，检查销售 RESERVE/RELEASE、SALES_OUT_REVERSE/SALES_RETURN_REVERSE 以及生产 PRODUCTION_COMPLETE_REVERSE 等生命周期 marker。建议最终窄 diff 明确保留这些原 marker 和完整断言。只搬动本次两个方法中的来源/库存取证不会改变其检查谓词；A147 可带此适用性说明承接，最终172 full仍执行它。
- 95入口中另出现的 Maven 调用是 spring-boot:run 的应用启动，不是这两测试类的选择器；没有据此新建生产行为重跑要求。本诊断结论限于本次指定两测试改动，若最终 diff 扩到生产投影/SQL/Vue则须重新评估。

原 direct backend/projection5项和 A217新响应补验仍保留原覆盖，不伪称本次已成功重跑完整 tenant suite。root修后提交/新source pins与差集续跑计划需重新冻结；已准备的plan09/full-v3/readiness生成器仍绑定旧测试SHA，不能绕过它们的来源拒绝去启动full。最终仍在实际新干净HEAD上一次无only全172，full额度0/1尚未消耗。旧08安全FAIL和未执行结果单独保留；不新增通用框架、不扩其他范围。

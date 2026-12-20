---
status: proposed
owner: project-governance
createdAt: 2026-12-12
reviewBaseline: ed5d3700
implementationAuthorization: pending
---

# ERP 产品与项目维护审视 · 2026-12-12

> 此为原审视，统计与测试建议仅代表 12 月 12 日。2026-12-13 旧业务测试及验收规则已撤销。下文已删除文件的路径以审视基线 `ed5d3700` 为准，当前进展见[交接](../09-交接清单.md)。

**建议先核对销售出库反复审核后的应收、发货来源和预留，再处理录单丢失与重复提交。** 对摆臂工厂，下一步最有价值的产品能力是查清一个零件用在哪些成品、现有材料能生产多少、这次究竟需要采购多少。

评审基于本地 `main` 的 `ed5d3700` 及当时工作区，包含既有未提交改动。核对了配置、源码、迁移和部分测试断言，未运行真实数据库、API 或浏览器。下列数量来自配置，金额和件数是推演示例。所有风险待复现，所有建议待决定。本记录不改变正式范围、交付等级、路线图或回归归属。

## 一、能确认的现状

按功能 ID 连接[有效范围](../../config/effective-feature-scope.json)与[交付状态](../../config/feature-delivery-status.json)。有效范围共 104 项，含 9 项排除。统计时将实施决定、目标版本和入口状态分开。

| 统计口径 | 项数 | 已达公开入口门槛 | 暂缓公开 | 隐藏 |
|---|---:|---:|---:|---:|
| 跨版本决定实施，含 70 项 build 与 5 项 simple | 75 | 50 | 6 | 19 |
| 上述项目中目标版本为第一版 | 60 | 46 | 5 | 9 |
| 上述第一版实施项中的 P0 | 31 | 29 | 2 | 0 |

**更正初次审视中的“首版 75 项”。** 单看 `targetVersion=第一版` 有 63 项，含后置的 F099、排除的 F054 和 F100。75 项里还有 14 项第二版和 1 项后续。公开入口门槛仅表示 `exposure=published`，不能当作发布验收通过率。

两项暂缓公开的 P0 均涉及 BOM。F011 维护已验证到 A2，目前仅限试用。F062 正向查询与反查仍为 A2、未复核，缺独立浏览器验收。75 项实施决定中其余暂缓公开项为 F004、F058、F066、F101，实际试用权限还须看各自运行时限制。

## 二、优先复现的业务风险

### 1. 销售出库重新审核后，应收可能少记

无收款、无退货的同一张 100 元出库单，依次审核、反审核、再次审核。期末余额应为 **100 → 0 → 100 元**。当前正向应收按单号覆盖，反审另写 −100 元，重审时旧负数可能仍然有效，报表净额因此为 0 元。采购侧已有停用旧冲回记录的处理。

核对[应收和应付过账](https://github.com/22361209/JDY-reasoning-completion/blob/9c135b45b4b8fd24f5331f04347e3518911862de/backend/src/main/java/com/jdy/erp/finance/application/FinancePostingService.java#L37)与[应收报表取数](https://github.com/22361209/JDY-reasoning-completion/blob/9c135b45b4b8fd24f5331f04347e3518911862de/backend/src/main/java/com/jdy/erp/finance/application/FinanceReportQuerySpec.java#L19)。原销售链测试 `TenantSalesChainIsolationTest.java:181` 已走过这三步，相关断言关注库存和通知余量。优先在这条路径补查应收明细、汇总、可核销余额，再测改额重审、红字单及重复操作。历史异常金额须另行核实，不能据此直接修数据。

### 2. 反审核与资金核销须双向约束

- **先核销后反审。** [销售出库](../../backend/src/main/java/com/jdy/erp/sales/application/SalesOutAppService.java#L303)和[采购入库](../../backend/src/main/java/com/jdy/erp/purchase/application/PurchaseInAppService.java#L259)已部分或全部收付款时，原单反审路径未见对原账款已核销金额的完整校验。预期拒绝反审，并保留原库存、资金和来源数量。
- **先反审后核销。** [收付款选源](../../backend/src/main/java/com/jdy/erp/system/application/list/SourceSelectorListQueryAdapter.java#L661)与[审核时的复核](https://github.com/22361209/JDY-reasoning-completion/blob/9c135b45b4b8fd24f5331f04347e3518911862de/backend/src/main/java/com/jdy/erp/finance/application/FinanceSettlementAppService.java#L591)主要依赖正向账款余额及状态。须验证反审后原正向账款不能再被选择，之前创建的收付款草稿也不能绕过检查。覆盖并发操作，区分允许核销的其他业务冲回。
- **账户改币后反审转账。** [账户编辑](../../backend/src/main/java/com/jdy/erp/masterdata/application/MasterDataPatchService.java#L137)允许维护币种，[转账反审](../../backend/src/main/java/com/jdy/erp/finance/application/CashTransferAppService.java#L122)取账户当前币种。复现转账后单边或双边改币。反向流水应逐笔对应原审核的账户、币种和金额，不能用美元抵销人民币。

### 3. 发货通知、销售订单和预留可能错配

- **旧草稿引用变更前的订单行。** 订单第一行 A 件 × 5 下推通知草稿，订单反审后把同一行改成 B 件 × 5 并重审，再审核旧通知并出库。[订单保存](../../backend/src/main/java/com/jdy/erp/sales/application/SalesOrderAppService.java#L113)会重建分录，[通知审核](../../backend/src/main/java/com/jdy/erp/sales/application/DeliveryNoticeAppService.java#L174)按单号、行号和数量复核。须防止发出 A 却给 B 记已发。
- **出库与通知不一致。** 核对[出库分录写入](../../backend/src/main/java/com/jdy/erp/sales/application/SalesOutAppService.java#L510)和[来源查询](../../backend/src/main/java/com/jdy/erp/sales/application/SalesOutAppService.java#L875)。保存和审核均应确认来源分录身份、客户、商品及仓库。来源已变时提示重新选单，草稿仍不占用正式数量。
- **红冲后再次出库。** 同一订单行拆两张同仓同料通知，各预留 5 件。第一张出库、红冲、再次出库后，尝试[反审核红字单](../../backend/src/main/java/com/jdy/erp/sales/application/SalesOutAppService.java#L479)。须核对单张通知的净出库上限，不能使用第二张的预留。并发审核同一来源也要验证。

复现以上问题时应在隔离账套内同时核对单据状态、上下游执行量、库存余额和流水、账款明细和汇总。对拒绝路径核实业务零写入，并保留事务、权限、账套隔离与清理要求。

## 三、日常操作与工厂需求

### 先让录单过程可恢复

以销售订单为样本，其他单据按共享代码的实际使用范围逐项复核。

| 需要验证的操作 | 可能影响 | 建议结果 |
|---|---|---|
| 编辑未保存，从列表[新增](../../frontend/src/app/App.vue#L1869)或[打开另一单](../../frontend/src/app/App.vue#L2653) | 复用同类页签时覆盖输入 | 替换前统一确认，取消后保留全部输入和编辑状态 |
| 低速网络下重复点击[保存](../../frontend/src/modules/documents/useDocumentModule.ts#L645) | 两次空单号提交可能分别取号 | 保存期间防连点，服务端对同一次提交去重 |
| [保存成功](../../frontend/src/modules/documents/useDocumentModule.ts#L708)后[读取详情失败](../../frontend/src/modules/documents/useDocumentModule.ts#L513) | 表体已清空，用户不清楚单据是否保存 | 先显示已保存的编号，保留分录，允许只重试查询 |
| 草稿换货或换仓后尚未保存，点击[更新库存](../../frontend/src/modules/documents/useDocumentModule.ts#L543) | 按旧单号和行号回填库存，可能误判交期 | 清除失效数量，按当前物料和仓库查询，返回时复核行身份 |

### 让生产计划和采购人员看见同一份需求

1. **BOM 维护与正反查。** 从摆臂型号展开下级用料，从球头或衬套反查受影响成品，明确当前版本和历史任务快照。普通计划员[选择母件](../../frontend/src/modules/production/production-plan/ProductionPlanForm.vue#L360)时调用的列表要求[基础资料维护权](../../backend/src/main/java/com/jdy/erp/system/application/list/ListStubStateGuard.java#L64)。建议验证仅有生产录单权的角色，按最小权限提供当前有效 BOM 候选。版本对比、批量用量汇总和变更影响查询另行评估。
2. **齐套与采购建议。** [计划下推](../../backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java#L1958)按 BOM 需求生成可编辑采购申请，[申请至少保留一行](../../backend/src/main/java/com/jdy/erp/purchase/application/PurchaseRequisitionAppService.java#L300)。F066 现有任务净未领与同仓可用库存比较仅限试用。建议在生成前预览总需求、可用、预计按期到货、缺料和建议采购量，允许无缺料时跳过申请。例：需球头 1,000 件，可用 300 件、按期到货 200 件，如无其他占用则建议买 500 件。共用库存如何分配、在途有效性和交期规则待确认。F065、F067 仍未独立验收。
3. **对账与退款。** F090 对账及 F027、F037、F081、F083 四项退款均未验证、未公开。建议按客户或供应商、币种查期初、发生、核销、退货、退款和期末余额，支持回到原单与导出。先明确业务入口与实际资金单据的关系，避免重复建设。退货冲抵或待退款金额不能充当现金退款。
4. **订单跟踪和工作台。** 从一张订单看已发、待发、可用库存、生产进度、预计完工日、应收和已收。先明确备库生产与按单生产的分配规则。保留首页已有授权功能搜索和三类待办，评估业务对象搜索、逾期与缺料提示、个人列表方案。

## 四、资料、规则和回归是否可信

**维护风险主要集中在接手入口和过期描述。** 范围、交付和回归仍有分工明确的配置，部分说明与实际执行已不同步。以下为定点抽查。

| 位置 | 发现 | 接手时如何判断 |
|---|---|---|
| [交接清单](../09-交接清单.md)与[当前验收清单](../12-当前批次验收清单.md) | 记录前分别为 1,040 和 547 行。旧验收清单状态已空闲，标题仍指设备号修复，正文却是 UI 基线。交接中多次出现历史“唯一活动包” | 只看顶部现行状态。建议以后另存历史、保留索引，旧授权和失败保持原结论 |
| 反审核的结果 | [项目铁律](../../CLAUDE.md#L11)和[数据一致性说明](../06-数据一致性与库存原则.md#L96)写“已反审核”，[生命周期协议](../guides/bill-lifecycle-unification-protocol.md#L18)明确新逻辑回草稿 | 区分操作历史和当前状态。新反审回 DRAFT，REVERSED 仅作历史兼容 |
| 生产计划取号 | [业务规则](../guides/business-rules.md#L60)写新增即取号，[页面](../../frontend/src/modules/production/production-plan/ProductionPlanForm.vue#L208)和[后端](../../backend/src/main/java/com/jdy/erp/production/application/ProductionTaskAppService.java#L1462)在首次保存时取号 | 先确认应采用的时点，再同步规范和断言。这里没有证明编号发生故障 |
| 交付缺口 | [F004](../../config/feature-delivery-status.json#L159)仍写搜索框只有外观，实际[首页已有权限过滤的功能搜索](../../frontend/src/app/App.vue#L1250)。[F088](../../config/feature-delivery-status.json#L1935)仍提立即结算接口，[代码已返回 410](https://github.com/22361209/JDY-reasoning-completion/blob/9c135b45b4b8fd24f5331f04347e3518911862de/backend/src/main/java/com/jdy/erp/finance/api/FinanceSettlementController.java#L119) | 后续更新缺口说明，分别验证业务对象搜索与独立手动核销。保留未验证状态 |
| 日常选测 | [根目录说明](../../README.md#L126)仍指向 smoke、area、full。[现行规则](../guides/test-execution-policy.md#L13)按风险选择 | 普通功能做相关构建、直接测试和真实路径。高风险补数据库、零写入、事务、权限与账套负例。完整 smoke 留给发布候选 |
| 轻量层入口 | 原清单登记 5 层，当时的指南列 4 层，缺 db:a86。原命令帮助 `scripts/run-layered-regression.mjs:17` 列 3 层，另缺 db:transactional | 执行器从清单读取。建议帮助与指南的层名称从同一来源核对，列举成功只证明可列举 |

**文档检查的噪声集中在历史证据。** 本轮 [文档检查](../../scripts/docs-governance-check.mjs#L122)失败，2,236 处失效链接全部来自 `docs/plans/assets/` 下的 29 份文件，其中有多份冻结的交接清单副本。计数包含重复引用。检查把这些文件与日常文档一起扫描，新增问题容易淹没在历史报错里。建议区分现行链接和历史快照的报告，保留原文件和历史失败。

**回归可信度须按断言判断。** 原回归清单登记 13 项 smoke、12 个 area、172 项 full 和 5 个轻量层。静态核对显示 172 条 full 脚本路径均存在且无重复，smoke 和各 area 的脚本均包含在 full 中。可先查 A85、A141、A150 的过账、核销和报表断言，A93、A108 的来源与预留，A104、A126 的锁和录单体验。上文应收例子说明，走过一条操作路径仍可能漏查最终余额。A227 已停止，7 项旧事务失败保留历史结论，未复跑，当前结果未知。

## 五、建议的处理顺序

| 顺序 | 候选工作 | 相对工作量 |
|---|---|---|
| 1–3 | 应收应付和转账 → 销售来源、预留和红冲 → 录单保护与库存刷新 | 中 → 中至大 → 中 |
| 4–6 | BOM 维护、正反查及权限 → 齐套与缺料采购建议 → 对账及退款 | 中 → 大 → 大 |
| 7–9 | 订单全过程跟踪 → 工作台与列表效率 → 随业务改动拆分大文件 | 大 → 中 → 持续 |

维护方面建议先统一日常入口和冲突说明，给旧材料补索引，随相关业务改动补跨模块断言。重点拆分工作区、列表、共享单据逻辑和生产任务服务的职责。保留模块化单体，暂缓全面换肤、复杂审批、完整成本核算、微服务改造和全量测试平台重建。

本记录不自动启动任何候选工作。后续实施以当时的[项目约束](../../AGENTS.md)、业务决策和正式任务包为准。

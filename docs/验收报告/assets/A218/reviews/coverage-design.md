# A218 必要 production 覆盖设计

当前清单 40 项：新跑 4 项，承接已有 PASS 36 项。未执行任何门禁。基线 `421d09e90b41e47c4a682b0a415f1b70f87f0c50`。

逐项核对脚本、受控归档SHA和 222 个直接输入绑定；127 个迁移路径集合及SHA均未变。差异见 JSON，未把共享文件的齐套专属变更写成全文件未变。

新跑：A110 共享页面显示、A197 旧 PLAN 真聚合、A198 通用数据库分页、A218 新净需求专项。

已在主代理宣布冻结后复核40脚本、222直接输入及127迁移SHA均未变。变更产品/共享源码未变；新TASK测试因root集中编译发现泛型capture问题有1行授权类型修正，已按前后SHA核对、断言语义不变，详见JSON approvedPostFreezeAmendments。此为执行计划，不能报告本包40项已通过。

| 脚本 | 本包决定 | 适用性依据 |
| --- | --- | --- |
| a59-formal-login-regression.mjs | 承接原PASS | 正式登录会话与账户隔离；auth及登录实现未变，不访问齐套列表。 |
| a90-numbering-regression.mjs | 承接原PASS | 统一编号；编号服务与规则未变，新增只读齐套不分配编号。 |
| a85-finance-posting-regression.mjs | 承接原PASS | 销售采购及财务过账不变；DataListPage仅检查不含旧错误应收/应付文案，该文本断言与kit分支无交集。 |
| a86-other-stock-in-regression.mjs | 承接原PASS | 其他入库草稿/审核/反审及列表；业务和过账未变，列表走非kit原分支。 |
| a87-other-stock-out-regression.mjs | 承接原PASS | 其他出库草稿/审核/反审及列表；业务和过账未变，列表走非kit原分支。 |
| a93-sales-out-source-selection-regression.mjs | 承接原PASS | 销售出库来源选择；销售候选和写入服务未变，不调用kit。 |
| a94-tax-amount-regression.mjs | 承接原PASS | 税额/含税价格与销售采购明细；金额算法与表单未变。 |
| a105-bill-lifecycle-regression.mjs | 承接原PASS | 共享生命周期和销售订单列表；DataListPage直接断言的批量审核/删除/生命周期段未变，新逻辑由isKitAnalysisList隔离。 |
| a108-delivery-notice-reservation-regression.mjs | 承接原PASS | 发货通知预留和下推销售出库；预留/过账服务未变。 |
| a110-table-display-brand-regression.mjs | 新跑待执行 | 共享DataListPage实际显示/品牌/滚动行为必要回归，本包新跑以证明非kit页面未受影响。 |
| a176-uat-defects-regression.mjs | 承接原PASS | 主数据及UAT修复静态契约；原4个直接输入均未变。 |
| a179-warehouse-selector-regression.mjs | 承接原PASS | 真实仓库候选合同；Registry只新增精确kit key，MASTER_SELECTOR_KEYS和warehouse契约原段未变。 |
| a180-warehouse-selector-initial-filter-regression.mjs | 承接原PASS | 仓库首开筛选及通用分录选择器；EntryTable/DocumentModule/SalesOut均未变。 |
| a40-production-document-pdf-regression.mjs | 承接原PASS | 生产单据PDF及正式生产链；生产写入与打印实现未变，不访问kit。 |
| a46-document-print-template-regression.mjs | 承接原PASS | 生产销售打印模板；模板/生产写入/打印服务未变。 |
| a53-production-red-source-print-regression.mjs | 承接原PASS | 生产红字来源打印；红冲生命周期、库存与打印路径未变。 |
| a64-production-red-source-ui-regression.mjs | 承接原PASS | 生产红字来源UI；领料/产品入库表单与来源链未变，非kit列表路径不变。 |
| a114-production-plan-snapshot-regression.mjs | 承接原PASS | 生产计划冻结与任务列表；冻结/计划服务不变，任务列表契约不变。 |
| a116-production-plan-pushdown-regression.mjs | 承接原PASS | 生产计划下推与采购申请；下推/任务/采购来源业务及列表未变。 |
| a116b-production-source-chain-regression.mjs | 承接原PASS | 生产来源链；冻结来源、领料/完工写入与生命周期未变。 |
| a118-outsourcing-chain-regression.mjs | 承接原PASS | 委外来源链；委外服务及库存流水未变。 |
| a147-inventory-source-trace-regression.mjs | 承接原PASS | 库存EXACT来源契约；所有直接生产/库存/共享过账/tenant输入未变。 |
| a147-inventory-source-trace-migration-regression.mjs | 承接原PASS | 库存EXACT来源契约；所有直接生产/库存/共享过账/tenant输入未变。 |
| a151-material-scrap-backend-regression.mjs | 承接原PASS | 材料报废；Registry/ReadGuard仅精确添加kit入口，报废权限/适配器/生命周期原段未变。 |
| a151-material-scrap-migration-regression.mjs | 承接原PASS | 材料报废；Registry/ReadGuard仅精确添加kit入口，报废权限/适配器/生命周期原段未变。 |
| a152-material-scrap-ui-regression.mjs | 承接原PASS | 材料报废UI静态契约；DataListPage报废路由/权限映射及定义文件报废header/detail段未变。 |
| a167-production-plan-multi-line-migration-regression.mjs | 承接原PASS | 多型号生产与动态迁移；生产写入/冻结和127个迁移输入未变，不执行kit分支。 |
| a167-production-multi-model-chain-regression.mjs | 承接原PASS | 多型号生产与动态迁移；生产写入/冻结和127个迁移输入未变，不执行kit分支。 |
| a168-production-plan-entry-ux-regression.mjs | 承接原PASS | 生产计划录入体验；计划表单/快照/候选服务未变。 |
| a170-multilevel-production-procurement-regression.mjs | 承接原PASS | 多层任务与采购关联；任务下推、采购来源及阻断规则未变。 |
| a184-a166-usability-regression.mjs | 承接原PASS | 销售与主数据可用性；列表中非kit分支不变，真实通用列表风险由新跑A110/A198覆盖。 |
| a186-selector-bom-regression.mjs | 承接原PASS | 候选/BOM或产品入库；候选/BOM/完工业务不变，未触达kit。 |
| a186-production-output-regression.mjs | 承接原PASS | 候选/BOM或产品入库；候选/BOM/完工业务不变，未触达kit。 |
| a188-production-line-remark-regression.mjs | 承接原PASS | 生产行备注；备注快照、表单、打印与过账未变。 |
| a197-kit-analysis-regression.mjs | 新跑待执行 | 旧PLAN齐套直接依赖ProductionKitQuery，页面默认TASK需显式切PLAN；脚本已改，必须新跑。 |
| a198-database-pagination-regression.mjs | 新跑待执行 | 共享列表请求/Registry/Controller增加模式参数，必须新跑真实数据库分页与非kit兼容。 |
| a200-material-return-regression.mjs | 承接原PASS | 生产退料正式流程；A217退料服务/表单未变，material-return列表契约未变。 |
| a216-selective-issue-task-quantity-regression.mjs | 承接原PASS | 选择性领料和任务改量保护；业务与页面源码未变，owned fixture仅扩精确a218_main标签，a216分支不变。 |
| a217-partial-completion-material-return-regression.mjs | 承接原PASS | 部分完工退余料；23个原绑定源码中仅owned fixture扩精确a218_main，原a217分支和20表回收不变。 |
| a218-task-net-material-demand-regression.mjs | 新跑待执行 | 新增任务净需求实际页面及API专项，必须新跑；本映射作者编写该脚本，不自审其安全或正确性。 |

## 已变化的直接输入处理

- `frontend/src/components/DataListPage.vue`：新增行为限于isKitAnalysisList；旧财务文案、生命周期/报废映射直接断言段未变；A110/A198新跑覆盖共享非kit路径。
- `frontend/src/components/list/useDataListDefinition.ts`：新增taskKitDefinition仅listKey=kit-analysis-list且TASK取用，报废header/detail与其它定义未变。
- `backend/src/main/java/com/jdy/erp/system/application/list/ListQueryContractRegistry.java`：仅增加精确kit-analysis-list分支；仓库候选及材料报废合同未变。
- `backend/src/main/java/com/jdy/erp/system/application/list/ListStubStateGuard.java`：READ_PERMISSIONS仅增加kit-analysis-list→production.task.audit，既有权限条目未变。
- `scripts/helpers/regression-owned-account-set-fixture.mjs`：仅增加精确a218_main标签及新标签的名称/路径分支；A216/A217布尔条件及回收机制不变。

## 限制

- No test/gate, browser, DB or service executed by reviewer. Only /tmp review outputs were written.
- A218 browser script is listed for scheduling and hash identity only; its author does not self-review it.
- Carry-forward means explicitly applicable prior child PASS, not a new A218 execution and not a single 40/40 suite.
- Original parent FAIL outcomes remain FAIL; successful child reuse never changes historical parent conclusion.
- No migrations, shared posting, shared lifecycle, tenant write rules or existing production write implementation changed.
- Backend/permissions/CSV targeted and frontend build remain required independently of these 40 script rows.

未解决问题：无。

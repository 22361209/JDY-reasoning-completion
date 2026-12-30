# BLD ERP 顶层开发总纲

## 一、永久工程铁律

1. **查库优先**。新功能、新页面先查九套标准件和后端事实源，再核对[范围](../config/effective-feature-scope.json)、[交付记录](../config/feature-delivery-status.json)和[本批约束](12-当前批次验收清单.md)。
2. **严禁手搓**。按表复用入口，业务规则留在服务端。存量例外仅限原用途，不得照搬。
3. **增新必请示**。确无现成方案时，新增标准件、按钮规格、状态色阶或门禁豁免须先请示老板，获明确批准后入库。严禁私扩基线。

## 二、前端九大标准件

点击名称查看源码，点击编号查看门禁。打印建议用 A4 纸、10 磅正文、14 毫米页边距。

| 场景 | 组件与规则 | 使用边界 |
| --- | --- | --- |
| [①][action-bar] 动作条 | [ActionBar.vue][] · [actionRegistry.ts][] · [documentActionRules.ts][] | 登记动作，按单据状态组装。禁自建动作条或另写显隐规则。 |
| [②][global-button] 按钮与底栏 | [AppButton.vue][] · [DialogFooter.vue][] · [PaginationBar.vue][] · [ModalClose.vue][] · [ControlIcon.vue][] | 取消在前，确认在后。禁原生按钮、字符图标、手写关闭与分页。 |
| [③][search-tags] 逐词搜索 | [AppSearchTagInput.vue][] · [searchTerms.ts][] · 后端 [SearchTerms][SearchTerms.java] | 回车成框，框内保留空格。重复传 `terms`，词间 AND，禁自行拆词。 |
| [④][form-controls] 表单与引用 | [AppField.vue][] · [AppInput.vue][] · [AppNumberInput.vue][] · [AppSelect.vue][] · [AppTextarea.vue][] · [AppDateInput.vue][] · [AppReferenceInput.vue][] | 禁裸输入框、手填引用码。用 [ReferencePicker.vue][] 选中回填，类型见 [referenceSearch.ts][]。 |
| [⑤][overlays] 弹层与反馈 | [AppDialog.vue][] · [AppDrawer.vue][] · [useAppFeedback.ts][] · [AppFeedbackHost.vue][] · [AppConfirmHost.vue][] · [AppInlineNotice.vue][] | 提示不引起布局位移，未保存先确认。禁原生 `alert`、`confirm`、`prompt`。 |
| [⑥][table-display] 表格与格式 | [TableCore.vue][] · [formatDecimal][numberFormat.ts] · [formatDateTime][dateFormat.ts] · [AppEmpty.vue][] · [AppLoading.vue][] | 设 `valueType`，数值右对齐，时刻按账套时区。计算只用原值。 |
| [⑦][status-display] 标签与印章 | [statusRegistry.ts][] · [StatusBadge.vue][] · [StatusStamp.vue][] | 按域取词，接口原值不变。禁私写色卡、状态译名与印章。 |
| [⑧][output-pipeline] 打印与导出 | [TradeOutputMenu.vue][] · [useOutputTask.ts][] · [outputPipeline.ts][] | 切账取消。禁裸调 `createObjectURL` 或 `window.print`。 |
| [⑨][permission-ux] 权限 | [permissionCatalog.generated.ts][] · [usePermission.ts][] · [AppNoPermission.vue][] · [useShellSession.ts][] | 禁手写权限码或非响应式求值。禁用须说明原因。403 权限刷新采用并发合并与节流。 |

- **④ 11 类选单**　仓库、供应商、客户、物料分类、单位、车间、物料、子件 BOM、来源单、员工、部门。
- **⑦ 六组语义色**　待办 pending、成功 success、信息 info、警告 warning、危险 danger、中性 neutral。以 `STATUS_REGISTRY` 为准。
- **⑨ 响应式鉴权**　用 `can`、`canDoc` 或 `guardAction`。平台权限用 `canPlatform`，服务端始终复核。

---

## 三、后端单一事实源

[后端](../backend/src/main/java/com/bld/erp)只缓存登录态，按账套查库。跨模块走应用服务或领域事件。

| 业务 | 服务入口与约束 |
| --- | --- |
| 权限 | [DocumentPermissionPolicy][DocumentPermissionPolicy.java] · [CurrentPermissionService][CurrentPermissionService.java]。[平台种子][platform] `sys_permission_catalog` 共 120 项。[生成器](../scripts/sync-permission-catalog.mjs)同步前端，禁止手改。 |
| 单据流转 | [BillLifecycleController][BillLifecycleController.java] · [BillLifecycleService][BillLifecycleService.java] · [BillLifecyclePolicy][BillLifecyclePolicy.java] · [BillStatus][BillStatus.java]。保存为草稿，审核才动账。反审核先查下游，同事务撤销影响并回草稿。 |
| 单据锁与版本 | [DocumentLockService][DocumentLockService.java] 校验单据锁，[BillLifecycleService][BillLifecycleService.java] 校验版本。 |
| 库存过账 | [PostingPipeline][PostingPipeline.java] · [InventoryPostingService][InventoryPostingService.java]。同事务写 `inv_stock_txn` 与 `inv_stock_balance`，扣减校验可用量和版本。 |
| 库存与缺料 | [StockSnapshotQueryService][StockSnapshotQueryService.java] · [ProductionKitQuery][ProductionKitQuery.java] · [Shortage][Shortage.java]。分别查库存快照、生产齐套缺料、开放接口供需明细。 |
| 期间与日期 | [AccountSetManagementService][AccountSetManagementService.java] · [AccountTimeZone][AccountTimeZone.java] · [DocumentDateGuard][DocumentDateGuard.java]。会计、业务期间按年月校验。按账套当天判断是否补录。 |
| 定价与报价 | [PartnerPriceResolver][PartnerPriceResolver.java] · [SalesPriceMemoryService][SalesPriceMemoryService.java] · [SalesQuoteAppService][SalesQuoteAppService.java]。分清往来比价、历史价格建议和销售报价单。 |
| 多词检索 | [SearchTerms][SearchTerms.java] · [ListSqlQuery][ListSqlQuery.java]。每词最多 100 字符，去重后最多 8 词，先筛选再分页。 |
| 编号规则 | [NumberingService][NumberingService.java]。用 `assignBillNo`，禁止前端推算单号。 |
| 打印计次审计 | [PrintRegistry][PrintRegistry.java] · [DocumentHeader][DocumentHeader.java]。`printed` 校验单据身份和状态，按请求 ID 去重后写入 `document_print_event`。 |

## 四、防漂移门禁与发布红线

完整 Git 历史、根目录和 `frontend` 依赖就绪后，在根目录按表序执行（Node 单套目标 `< 1s`）。

```sh
node scripts/tests/action-bar.test.mjs
node scripts/tests/global-button.test.mjs
node scripts/tests/search-tags.test.mjs
node scripts/tests/form-controls.test.mjs
node scripts/tests/overlays.test.mjs
node scripts/tests/table-display.test.mjs
node scripts/tests/status-display.test.mjs
node scripts/tests/output-pipeline.test.mjs
node scripts/tests/permission-ux.test.mjs
```

Python 固定串行门禁读取 [PY_TESTS](../scripts/project-gates.py)（含九项）。要求 `changes=[]`，未归属／未登记 `0/0`。

```sh
python3 -B scripts/sync-test-metadata.py
python3 -B scripts/test_filter.py
python3 -B -c 'import unittest
from scripts.tests.test_project_gates import gates
unittest.main(module=None, argv=["unittest", *gates.PY_TESTS])'
```

- [ ] 冻结 51 份历史迁移（[平台 16][platform]、[账套 35][tenant]）。禁止改旧脚本、放宽基线或跳过门禁。
- [ ] 升级前完成全库冷备，目录 `0700`、文件 `0600`。核验完整性和可恢复性，失败即停。
- [ ] [保卷升级](../infra/docker-compose.prod.yml)只更新并重启 `backend`、`frontend`。绝不执行 `docker compose down -v`。
- [ ] 另验业务。提交、推送、部署分别获授权，升级后核对账套、数据和服务健康。

[ActionBar.vue]: ../frontend/src/components/ActionBar.vue
[actionRegistry.ts]: ../frontend/src/components/actions/actionRegistry.ts
[documentActionRules.ts]: ../frontend/src/components/actions/documentActionRules.ts
[AppButton.vue]: ../frontend/src/components/ui/AppButton.vue
[DialogFooter.vue]: ../frontend/src/components/ui/DialogFooter.vue
[PaginationBar.vue]: ../frontend/src/components/ui/PaginationBar.vue
[ModalClose.vue]: ../frontend/src/components/ui/ModalClose.vue
[ControlIcon.vue]: ../frontend/src/components/ui/ControlIcon.vue
[AppSearchTagInput.vue]: ../frontend/src/components/ui/AppSearchTagInput.vue
[searchTerms.ts]: ../frontend/src/components/ui/searchTerms.ts
[SearchTerms.java]: ../backend/src/main/java/com/bld/erp/shared/application/SearchTerms.java
[AppField.vue]: ../frontend/src/components/ui/AppField.vue
[AppInput.vue]: ../frontend/src/components/ui/AppInput.vue
[AppNumberInput.vue]: ../frontend/src/components/ui/AppNumberInput.vue
[AppSelect.vue]: ../frontend/src/components/ui/AppSelect.vue
[AppTextarea.vue]: ../frontend/src/components/ui/AppTextarea.vue
[AppDateInput.vue]: ../frontend/src/components/ui/AppDateInput.vue
[AppReferenceInput.vue]: ../frontend/src/components/ui/AppReferenceInput.vue
[ReferencePicker.vue]: ../frontend/src/components/fields/ReferencePicker.vue
[referenceSearch.ts]: ../frontend/src/components/ui/referenceSearch.ts
[AppDialog.vue]: ../frontend/src/components/ui/AppDialog.vue
[AppDrawer.vue]: ../frontend/src/components/ui/AppDrawer.vue
[useAppFeedback.ts]: ../frontend/src/components/ui/useAppFeedback.ts
[AppFeedbackHost.vue]: ../frontend/src/components/ui/AppFeedbackHost.vue
[AppConfirmHost.vue]: ../frontend/src/components/ui/AppConfirmHost.vue
[AppInlineNotice.vue]: ../frontend/src/components/ui/AppInlineNotice.vue
[TableCore.vue]: ../frontend/src/components/table/TableCore.vue
[numberFormat.ts]: ../frontend/src/shared/ui-constitution/numberFormat.ts
[dateFormat.ts]: ../frontend/src/shared/ui-constitution/dateFormat.ts
[AppEmpty.vue]: ../frontend/src/components/ui/AppEmpty.vue
[AppLoading.vue]: ../frontend/src/components/ui/AppLoading.vue
[statusRegistry.ts]: ../frontend/src/shared/standards/status/statusRegistry.ts
[StatusBadge.vue]: ../frontend/src/components/ui/StatusBadge.vue
[StatusStamp.vue]: ../frontend/src/components/ui/StatusStamp.vue
[TradeOutputMenu.vue]: ../frontend/src/components/TradeOutputMenu.vue
[useOutputTask.ts]: ../frontend/src/composables/useOutputTask.ts
[outputPipeline.ts]: ../frontend/src/services/outputPipeline.ts
[permissionCatalog.generated.ts]: ../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts
[usePermission.ts]: ../frontend/src/shared/standards/permissions/usePermission.ts
[AppNoPermission.vue]: ../frontend/src/components/ui/AppNoPermission.vue
[useShellSession.ts]: ../frontend/src/modules/shell/useShellSession.ts
[DocumentPermissionPolicy.java]: ../backend/src/main/java/com/bld/erp/shared/application/DocumentPermissionPolicy.java
[CurrentPermissionService.java]: ../backend/src/main/java/com/bld/erp/system/security/CurrentPermissionService.java
[BillLifecycleController.java]: ../backend/src/main/java/com/bld/erp/shared/api/BillLifecycleController.java
[BillLifecycleService.java]: ../backend/src/main/java/com/bld/erp/shared/application/BillLifecycleService.java
[BillLifecyclePolicy.java]: ../backend/src/main/java/com/bld/erp/shared/application/BillLifecyclePolicy.java
[BillStatus.java]: ../backend/src/main/java/com/bld/erp/shared/domain/BillStatus.java
[DocumentLockService.java]: ../backend/src/main/java/com/bld/erp/shared/application/DocumentLockService.java
[PostingPipeline.java]: ../backend/src/main/java/com/bld/erp/shared/application/PostingPipeline.java
[InventoryPostingService.java]: ../backend/src/main/java/com/bld/erp/inventory/application/InventoryPostingService.java
[StockSnapshotQueryService.java]: ../backend/src/main/java/com/bld/erp/shared/application/StockSnapshotQueryService.java
[ProductionKitQuery.java]: ../backend/src/main/java/com/bld/erp/production/application/ProductionKitQuery.java
[Shortage.java]: ../backend/src/main/java/com/bld/erp/open/Shortage.java
[AccountSetManagementService.java]: ../backend/src/main/java/com/bld/erp/system/application/AccountSetManagementService.java
[AccountTimeZone.java]: ../backend/src/main/java/com/bld/erp/shared/application/AccountTimeZone.java
[DocumentDateGuard.java]: ../backend/src/main/java/com/bld/erp/shared/application/DocumentDateGuard.java
[PartnerPriceResolver.java]: ../backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceResolver.java
[SalesPriceMemoryService.java]: ../backend/src/main/java/com/bld/erp/sales/application/SalesPriceMemoryService.java
[SalesQuoteAppService.java]: ../backend/src/main/java/com/bld/erp/sales/application/SalesQuoteAppService.java
[ListSqlQuery.java]: ../backend/src/main/java/com/bld/erp/system/application/list/ListSqlQuery.java
[NumberingService.java]: ../backend/src/main/java/com/bld/erp/shared/application/NumberingService.java
[PrintRegistry.java]: ../backend/src/main/java/com/bld/erp/reports/application/PrintRegistry.java
[DocumentHeader.java]: ../backend/src/main/java/com/bld/erp/shared/application/DocumentHeader.java
[platform]: ../backend/src/main/resources/db/platform/migration
[tenant]: ../backend/src/main/resources/db/tenant/migration
[action-bar]: ../scripts/tests/action-bar.test.mjs
[global-button]: ../scripts/tests/global-button.test.mjs
[search-tags]: ../scripts/tests/search-tags.test.mjs
[form-controls]: ../scripts/tests/form-controls.test.mjs
[overlays]: ../scripts/tests/overlays.test.mjs
[table-display]: ../scripts/tests/table-display.test.mjs
[status-display]: ../scripts/tests/status-display.test.mjs
[output-pipeline]: ../scripts/tests/output-pipeline.test.mjs
[permission-ux]: ../scripts/tests/permission-ux.test.mjs

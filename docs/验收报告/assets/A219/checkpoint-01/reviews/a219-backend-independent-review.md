# A219 后端及迁移兼容独立静态复核

审查时间：2026-10-05T12:43:59.408558+08:00
基线 HEAD：`608a9bf1e5ca3dcec99b51ab8bed6b86fb79fdc6`。审查对象为该基线上的当前未提交源码；本报告末尾逐文件 SHA-256 决定适用性。

## 结论

当前已读范围内未发现未闭合 P0/P1/P2。此前发现的三项 P2 已按最终落盘源码复核闭合：复核预览未绑定完整来源与执行状态、采购入库草稿与原订单反审竞争导致来源身份漂移、详情接口新增复核元数据未受权限保护。

这是源码审查结论。没有运行 build、测试、门禁、DB、浏览器、服务操作，也没有修改仓库文件；只写本 `/tmp` 报告。当前不能据此宣布 A219 验收通过。本代理此前实现的前端文件不在本次独立审查范围，交由另一代理审查。

## 闭合项及依据

1. 复核预览绑定来源与账套。`PurchaseReceiptQuantityQuery.returnFactsSql` 提供来源入库头/行、订单头/行完整 JSON；`PurchaseReceiptQuantityService.preview` 将这些来源、退货自身快照、订单 remaining/effective/invalid/executable 以及 `currentAccountSetId` 一起纳入 token。关闭/冻结来源不允许确认且不给 token；复核持源图锁重新预览，再核对版本/token。10 类来源变动及仅账套身份改变而业务行完全相同的测试均断言 409、业务及日志快照不变。旧 token 无法在已改变的可入库量、来源行或账套身份上执行。
2. 入库草稿与订单反审保护。`PurchaseInAppService.saveDraft` 在写自身头/行前，由 `settlementCurrency` 一次按来源订单 UUID 排序 `FOR SHARE`，并检查全部来源仍为 AUDITED。`PurchaseOrderAppService` 在持有自身订单锁之后，保存及反审均拒绝任何非 VOID 入库引用。新增双向竞争测试实际检查 `pg_blocking_pids`，并在持有方提交后断言等待方 409 与完整状态保持；草稿移除来源/作废后才能解除保护。
3. 权限闭合。`PurchaseReturnController.detail`、preview、review 均要求 `purchase.return.audit`；review 先执行 `DocumentLockService.assertWritable`。新增 MockMvc 配合真实 `PermissionGuardInterceptor`，覆盖持其他采购权限时三端点 403、零 service/lock 调用、允许权限下的 DTO 原值绑定、锁先于业务及锁冲突零业务调用。

## 主要不变量

- 新退货审核仅在真实入库/订单来源可验证后记录 AUTO basis，信用额按原订单行 UUID 分组；订单净履约使用保守有效量，实际净入库另列。100 入库、10 有效退货时可恢复 10；补入后逆向退货会先检查不得超过原订单数量。
- 历史 AUDITED + SQL NULL 保持待复核，不迁移补量、不通过反审/编辑/重审转为 AUTO。LEGACY_PENDING 保留历史处理属性；有效 HISTORICAL_REVIEW 才释放额度；重复同版本/token/原因复核为幂等，不重复记录或库存/财务过账。损坏 JSON、错误文档/行 UUID、数量或来源变化均拒绝给予信用额。
- 真实来源校验检查入库及订单身份、行号、物料、供应商、仓库、币种和状态；真正无订单来源与丢失/不完整来源区分。红字入库及已有未作废红字子单的原入库不进入采购退货候选；红字与退货草稿/正式单互斥。
- 统一锁序为订单头/行、入库头/行、退货头/行，各层按 UUID 排序，锁后重查完整来源快照。持锁后检查并以 CAS 写入订单 received_qty，数量/状态更新与原库存财务路径处于同事务。共享生命周期仅在精确的采购订单至采购入库组合切换至新 guard。
- 订单详情、列表主表/明细、来源候选、采购汇总使用同一查询口径。receivedQty 为净履约，gross/returned/actual net/pending 另列，历史待复核不释放继续入库额度；实际列表适配器测试覆盖自动/待复核/已复核三态。
- V130 仅在 public 和所有注册账套（包括停用、未初始化）追加 nullable JSONB、无默认值；先锁/验证全部目标再变更。缺表、视图、继承/分区、重复/危险 schema、列形状漂移均失败。未注册及备份 schema 不在目标内；SQL 无业务 DML，旧 NULL 不洗白。迁移合同覆盖真实 V129→V130 保留行、元数据/约束与旧 Flyway 历史，异常全事务回滚、新旧 tenant 同步及重复迁移零执行。
- 历史备份 helper 只认可连续且精确的 V126..V130 审核后缀、源 SHA 与 Flyway checksum，不放行缺失/重复/未来 migration。兼容仅允许旧备份缺失受审计的末尾 nullable JSONB 元数据；修复仍只增加两个既有范围的空生产退料表，不写旧采购退货 metadata、不改旧 90 表数据/列/OID。mock/PG 合同新增 V130 精确形状、旧字段缺失保留和漂移拒绝。
- owned fixture 仅新增精确 `a219_main`，继承手动启用和完整收尾证明；相近 label/importer 被拒绝。preflight 只给确切新脚本 importer 放行；manifest 只在 purchase 和 full 增列该脚本，没有扩大其他区域。新增合同覆盖未登记编号、未闭合生命周期禁止删除。

## 必要验收仍待 root 执行并归档

1. 编译和针对性后端测试：数量守恒、补入/退货/红字正逆链、重复来源/多订单、历史 NULL 与损坏 basis、完整精度、真实并发等待、跨账套 token、实际列表适配器、权限与单据锁。
2. V130 真实隔离 PostgreSQL 迁移测试及 legacy backup mock/PG 合同；核对来源 SHA、Flyway checksum、旧行/备份零改写、拒绝时全部回滚、临时资源精确清理。mock 通过不能替代真实 PostgreSQL 事务/锁与迁移验收。
3. owned-account/admin-credential 合同与既定 A219 targeted 浏览器脚本、真实可见页面验收。页面需证明普通100→退10→补10、历史待复核→明确原因确认→10可入库、陈旧预览拒绝并重新预览、错误不显成功、切单/切账套无迟到响应污染。前端/完整浏览器脚本由其他审查者负责，本报告仅核对其 shared helper 与 manifest 增项。
4. 按活动包执行其允许的唯一 full，保留原失败和实际覆盖范围；所有必要证据完成前保持 A219 未验收状态。

## 最终源文件 SHA-256

集合摘要（以下按列出的顺序，以 `sha256  relativePath\n` 连接）：`1f444aed616e1e795db94aae78a49c22981ad8addce273356e0ad159298060c1`。

| 路径 | SHA-256 |
| --- | --- |
| `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReceiptQuantityQuery.java` | `06ec5abd2198066d940e68f510beb44c34c6ba604b44e7d734a6494a0d2a47e2` |
| `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReceiptQuantityService.java` | `a843c00664bdee2e0eeab4b9993de6d50baf845c2d834c1aa7a09815f746dacb` |
| `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseInAppService.java` | `dd8165fe8df5230a886bd359db79bf5ce440fd8257256cf30cddfd8d8e7255a5` |
| `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseReturnAppService.java` | `d34fd73e9fc8d8915546b0776940bc01976de204f7e21df6928bdead032322f8` |
| `backend/src/main/java/com/jdy/erp/purchase/application/PurchaseOrderAppService.java` | `bd7159e33d8656af1b93746e7aa691efcf2b14848dec0696d83cbf1a41527839` |
| `backend/src/main/java/com/jdy/erp/purchase/api/PurchaseReturnController.java` | `0df437ad8669877af2200f8f54e96f03e97498289545208cbc2a3d0d267428f2` |
| `backend/src/main/java/com/jdy/erp/shared/application/BillLifecycleService.java` | `b65c62b8505ac04197f27557b07254f719a534427d7bc013a3b4a670295a2ea0` |
| `backend/src/main/java/com/jdy/erp/system/application/list/SourceSelectorListQueryAdapter.java` | `e159ab40079ce29b14e70d1114200dd6c583a347cea07cf2fdca3218201376ed` |
| `backend/src/main/java/com/jdy/erp/system/application/list/StubListSeedRowsProvider.java` | `acd187fcb575de9c692ba022203543629c9874bf83799db21e30fa0c80cbfd80` |
| `backend/src/main/resources/db/migration/V130__purchase_return_replenishment_basis.sql` | `b1875d75b6bf1f92ab830e2eacec050b7212f7922b001dd4f90303312c7006c2` |
| `backend/src/test/java/com/jdy/erp/purchase/application/A219PurchaseReplenishmentIntegrationTest.java` | `7ebd17f166905d855c184836c9d49d8d6aedfe6ae5843941deea48c1e20145fc` |
| `backend/src/test/java/com/jdy/erp/purchase/application/PurchaseReturnReplenishmentMigrationIntegrationTest.java` | `9ff9189eee80277bf4f9483e82dbb670a94c556ff33240a1b483a88ee04a05fe` |
| `backend/src/test/java/com/jdy/erp/purchase/api/PurchaseReturnReplenishmentPermissionTest.java` | `738f5833ffa95dbc42d47f254405dedfcb4864fbf53e073d4038c2b4de17e92b` |
| `backend/src/test/java/com/jdy/erp/shared/application/RedReverseOperationLogIntegrationTest.java` | `fb78b438e3af628e8076723f9faec0e44008f85d414867a152c654d7ba828a3d` |
| `backend/src/test/java/com/jdy/erp/system/tenant/TenantPurchaseChainIsolationTest.java` | `60b58518df67758b6c96c49e13c928c2def51423dff44876093ffe6d43d97681` |
| `scripts/helpers/legacy-backup-material-return-compatibility.mjs` | `ef982589ad453352d3f9b4379b29b6fb9c3e3c53c1e68ed3128e7182c3cb0881` |
| `scripts/legacy-backup-material-return-contract.mjs` | `5065649c8df3a9143484ac9db52af0db13c381182cdb853b323228e85f2b7bd4` |
| `scripts/legacy-backup-material-return-pg-contract.mjs` | `ee32c0f937c7e4a2e7d6137897256044392a15ca5961c6aeaa0826b1bec22fb4` |
| `scripts/helpers/regression-owned-account-set-fixture.mjs` | `93009e7ae132d4bcb0c2b539ee18d3d7ae1ea07441882cd2469fb0ec1122e0e4` |
| `scripts/helpers/regression-preflight.mjs` | `9e2a579f876288326efcd517437d5df24acf017e5bb404693a5eaef46ed58796` |
| `scripts/regression-admin-credential-contract.mjs` | `d4987abbbadfe92d6a9defa973049e1b77b89f12c7848c9eae0a8c802fee5043` |
| `scripts/regression-owned-account-set-fixture-contract.mjs` | `c7af13833d871e7a884a0a08980e60433801b2709febf03a376aab6f8c908d8f` |
| `config/regression-manifest.json` | `fa0fe16cf090ac91dbb6b92ea324c16e1c8758be504f30b70717980174a84d50` |

# A219 唯一 full 前必要覆盖与来源审查

审查时间：2026-10-05T14:32:25.025766+00:00；审查 HEAD：`8bec2cacdbe791181cf95839ba3f65b0d4d5c816`。

**结论：28/28 必要脚本均有可追溯的实际 PASS，来源适用性成立，未发现阻断。支持 root 保存主包第 3/10 次干净候选后执行唯一一次 171 项标准 full。当前仍是 full 0/1、A219 未验收，不能据此计入原 18 包完成数。**

本次只核对当前合同、manifest、必要覆盖归档和 R2 提交范围；承接已通过的后端/UI及 R2 独立审查，不重审实现、不重跑任何测试/API/DB/Docker/浏览器。仅写 `/tmp`。

## 逐项覆盖

当前 manifest SHA-256：`fa0fe16cf090ac91dbb6b92ea324c16e1c8758be504f30b70717980174a84d50`；smoke 13 + purchase 18，共享 3，按标准 runner 的去重规则得到 28；28 项全部在当前 full 171 项中。每项当前入口 SHA 与其所选 PASS 的冻结入口 SHA 一致。详细时间、来源文件 SHA、原始来源文件 SHA 校验、父收尾和逐脚本 pins 在同目录 `a219-necessary28-coverage.json`。

|序号|当前 manifest 脚本|所选实际 PASS|父 run|
|---:|---|---|---|
|1|`scripts/a59-formal-login-regression.mjs`|recovery-a59|`fd8012e0cbff47f0b433fc38e682af1c`|
|2|`scripts/a90-numbering-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|3|`scripts/a85-finance-posting-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|4|`scripts/a86-other-stock-in-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|5|`scripts/a87-other-stock-out-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|6|`scripts/a93-sales-out-source-selection-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|7|`scripts/a94-tax-amount-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|8|`scripts/a105-bill-lifecycle-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|9|`scripts/a108-delivery-notice-reservation-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|10|`scripts/a110-table-display-brand-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|11|`scripts/a176-uat-defects-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|12|`scripts/a179-warehouse-selector-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|13|`scripts/a180-warehouse-selector-initial-filter-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|14|`scripts/a92-sales-document-fields-regression.mjs`|area-remaining26-01|`2e3fa5742a0a40ea92556127ced8975a`|
|15|`scripts/a100-purchase-direct-push-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|16|`scripts/a116-production-plan-pushdown-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|17|`scripts/a116b-production-source-chain-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|18|`scripts/a129-purchase-requisition-order-lifecycle-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|19|`scripts/a141-formal-settlement-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|20|`scripts/a147-inventory-source-trace-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|21|`scripts/a162-purchase-publication-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|22|`scripts/a167-production-plan-multi-line-migration-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|23|`scripts/a170-multilevel-production-procurement-regression.mjs`|area-followup13-01|`a1353ad93ef44f87a61a2cfec5b33752`|
|24|`scripts/a172-purchase-planning-concurrency-regression.mjs`|R2-targeted-03|`a3e7de6580ef42aeafcee9878ab8d71e`|
|25|`scripts/a176-purchase-plan-order-closure-regression.mjs`|area-remaining3-01|`7600af7542eb4b4589c314124cfc6a61`|
|26|`scripts/a186-selector-bom-regression.mjs`|R2-targeted-03|`a3e7de6580ef42aeafcee9878ab8d71e`|
|27|`scripts/a198-database-pagination-regression.mjs`|area-last1-01|`1ba91f1e965147248e73b998e836b1b0`|
|28|`scripts/a219-purchase-return-replenishment-regression.mjs`|targeted05|`c88e0c7b5940460a91f8bbdb34555006`|

计数是 1 + 1 + 13 + 9 + 1 + 1 + 2 = 28，所选 PASS 无重复、缺项或未执行项。`a176-uat-defects` 与 `a176-purchase-plan-order-closure` 是两个不同入口，分别对应初轮与第三轮，未按编号误合并。四个旧 area 总结果中的 FAIL 保持，计入覆盖的是其中成功子项，并分别核对父八项/身份闭合及 lock release 成功。A59、A219、R2 父收尾同样成立。

## 来源适用性

1. `9faa7f08..8bec2cac` 共 28 文件：A172/A186 两入口、A172 直接测试，以及 25 个 docs 文件（其中 19 件 R2 证据）。产品、manifest、共享 guard/helper/runtime 与其余 26 个入口均未改；独立只读子审查与本次路径比对一致。R2 最终三源码 SHA 与归档全部一致。
2. 主包第五轮原 43 pins 保持原样。当前只有两项 Java pins 不同，且精确等于既有提示修正审查的冻结 SHA；其余 41 项相同。原提示适配 review、runtime-04 与未改 A100 真实 PASS 支持窄复用，不将改动解释为数量、锁序或产品异步逻辑修复。初轮 A100 FAIL 保留。
3. A176 采购计划订单闭环采用第三轮真正 PASS 对应的新入口 SHA，未引用初轮尚未执行的旧断言 pins。A198 使用 last1 父运行的当前成功摘要；通用旧 2026-10-03 FAIL 未当作本轮结果。A186 使用 R2 runUUID 独立结果；历史通用文件未覆盖该关联。
4. R2 两项采用 targeted-03 当前 2/2 PASS：A172 含原 12 并发、正常 2501ms 屏障及预期故障收束；A186 含四值和成功 BOM 图。细节承接已归档 R2 final-review，不在此重复验收或拓宽证据结论。

## 干净候选前提与边界

审查时 HEAD 为 `8bec2cacdbe791181cf95839ba3f65b0d4d5c816`，工作区尚有 A219 恢复合同的文档变更，因此本次没有宣称现工作区已经干净。观察到的路径：

- `M docs/09-交接清单.md`
- ` M docs/12-当前批次验收清单.md`
- ` M docs/plans/erp-delivery-remediation.md`
- `?? docs/archive/A219-R2-验收合同-20261005.md`

root 完成治理、保存主包第 3/10 候选并确认干净后，冻结 HEAD/manifest/执行来源，再按合同运行一次 `node scripts/run-regression-tier.mjs full`（171 项，fail-fast，不加通用 continue）。此次只读审查不执行门禁，不占 full 次数。

候选 02 的 26/28 未验收历史快照不改写；由本映射加 R2 两项形成当前 28/28。主包第四轮 visual FAIL、初轮 A100 FAIL、旧 A172/A186 FAIL、R2 前两轮 FAIL 全部保留。既有后端 86、旧备份 PG29、Vue116 及原专项 34 断言/4图按原独立审查和来源适用性承接，本次未追加宣称新的通过。

A210/R17 继续待验收。A219-OUT-01 的旧五个 RedReverseTransactionIntegrationTest 夹具失败归 A224 前独立处理；A58 历史失败归 A223，旧 full 结论不改、不重跑；OUT-02 共享 lookup Tab/blur 边界保留。

**本次结论止于进入干净候选与唯一 full 的准备条件成立；full 尚未执行，A219 未完成验收，原 18 包仍 11/18，不 push、不上线。**

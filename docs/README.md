# 文档导航

恢复工作时先读[当前交接](09-交接清单.md)和[当前任务](12-当前批次验收清单.md)，再按改动类型查规范。追溯上次决定、失败或验收时，从[历史资料索引](archive/README.md)进入。

## 开工与当前状态

| 需要回答的问题 | 读取位置 |
| --- | --- |
| 当前在做什么、下一步是什么 | [`09-交接清单.md`](09-交接清单.md) |
| 本任务能改什么、如何验收、何时停止 | [`12-当前批次验收清单.md`](12-当前批次验收清单.md) |
| 项目定位与接手顺序 | [`00-项目接手指南.md`](00-项目接手指南.md) |
| 执行预算、最小上下文与提交纪律 | [`../AGENTS.md`](../AGENTS.md)、[`guides/codex-execution-policy.md`](guides/codex-execution-policy.md) |
| 功能是否列入范围、目标版本 | [有效范围](../config/effective-feature-scope.json) |
| 功能已有何交付记录、入口是否可用 | [交付状态与缺口](../config/feature-delivery-status.json) |
| 业务测试现状和可用工程检查 | [工程检查](guides/test-execution-policy.md)、[业务验收撤销说明](11-验收标准与测试门禁.md) |

## 现行产品与工程规则

### 所有实现改动必读

1. [`04-架构决策记录.md`](04-架构决策记录.md)：长期技术与产品决策。
2. [`08-工程规范.md`](08-工程规范.md)：代码分层、生成物与文档边界。
3. [`07-模块契约与边界.md`](07-模块契约与边界.md)：跨模块、tenant、身份、权限和事实域边界。

### 按改动类型追加阅读

| 改动类型 | 必读现行规范 |
| --- | --- |
| 页面、列表、表格、选择器、单据外壳 | [`10-前端体验与视觉规范.md`](10-前端体验与视觉规范.md)、[`guides/bld-page-unification-protocol.md`](guides/bld-page-unification-protocol.md) |
| 保存、审核、反审核、作废、关闭、冻结、红冲 | [`guides/bill-lifecycle-unification-protocol.md`](guides/bill-lifecycle-unification-protocol.md)、[`guides/action-button-rules.md`](guides/action-button-rules.md) |
| 按钮可见、可用、权限或危险确认 | [`guides/action-button-rules.md`](guides/action-button-rules.md) |
| 列表查询、筛选、分页、导出 | [`13-列表API契约.md`](13-列表API契约.md)、[`guides/list-query-unification-protocol.md`](guides/list-query-unification-protocol.md) |
| 报表、合计、CSV、钻取 | [`guides/report-query-protocol.md`](guides/report-query-protocol.md) |
| 基础资料导入 | [`guides/master-data-import-protocol.md`](guides/master-data-import-protocol.md) |
| 跨模块业务口径 | [`guides/business-rules.md`](guides/business-rules.md) |

| 主题 | 文档 |
| --- | --- |
| 架构决策、产品化优先级 | [`04-架构决策记录.md`](04-架构决策记录.md) |
| 当前系统架构与 tenant 边界 | [`05-系统架构说明.md`](05-系统架构说明.md)、[`guides/account-set-architecture.md`](guides/account-set-architecture.md) |
| 数据一致性与库存 | [`06-数据一致性与库存原则.md`](06-数据一致性与库存原则.md) |
| 模块、身份、权限、资金与导入边界 | [`07-模块契约与边界.md`](07-模块契约与边界.md) |
| 工程规范与生成物边界 | [`08-工程规范.md`](08-工程规范.md)、[`guides/repository-map.md`](guides/repository-map.md) |
| 前端体验与视觉规范 | [前端规范](10-前端体验与视觉规范.md) |
| 列表 API 与业务/动作规则 | [`13-列表API契约.md`](13-列表API契约.md)、[`guides/business-rules.md`](guides/business-rules.md)、[`guides/action-button-rules.md`](guides/action-button-rules.md) |
| 本地开发、启动与故障恢复 | [`guides/local-development.md`](guides/local-development.md) |

## 历史、证据与生成物

- [`验收报告/`](验收报告/)：已关闭任务的可追溯验收证据；先读其 [`README.md`](验收报告/README.md)，不将报告当作当前任务或当前完成度。
- [历史资料索引](archive/README.md)指向整理前的交接快照、旧任务合同、历史队列与冻结证据。
- `archive/2026-06-核心流稳定化追踪.md`：已归档的 2026-06 稳定化队列，不维护当前状态。
- `01-审批结果复刻范围.md`、`02-第一版模块边界.md`、`03-开发执行顺序.md`：范围生成物，禁止手改；其中保留的复刻/阶段措辞属于审批时期记录，不覆盖 ADR-015、当前交接快照或当前任务包。
- `archive/2026-06-A119-*`、`archive/2026-06-new-project-migration-blueprint.md` 与 `archive/2026-06-bill-metadata-roadmap.md`：历史迁移过程与路线方案，保留背景但不作为当前默认路线。

JDY 调研资料只在具体任务需要术语、交互或视觉参考时读取；它不替代本目录的现行规则。

## 产品审视

- [2026-12-12 ERP 产品与项目维护审视](plans/erp-product-review-20261212.md)记录业务风险、生产与采购建议、现行规则和回归入口的差异，供后续核对。候选项未启动。

## 早期实施建议

- [ERP 五项改进实施说明](plans/erp-five-task-implementation.md)保留提出密码安全、齐套需求合并、数据库分页、备份恢复和生产退料时的范围草案。后续进度查交付状态和对应验收记录。

## 文档检查

| 用途 | 命令 | 判定 |
| --- | --- | --- |
| 查现行文档，分开显示历史问题 | `node scripts/docs-governance-check.mjs --current` | 单列 A224 已知的 2,236 处历史缺链及下述 1 处退役引用。其他缺链均报错 |
| 修改现行文档或验收报告目录后做严格检查 | `node scripts/docs-governance-check.mjs` | 保留全部缺链明细和失败退出码 |

2026-12-13 删除旧人工确认驱动后，原 A224 准备计划第 7 行保留了一处历史引用。现行检查按原文件完整摘要、行号与目标路径识别，单独报告 `retiredReferences`。严格检查继续列出该项。可用 `git show ed5d3700:scripts/helpers/regression-manual-password-step.mjs` 核对旧版。

两种模式均核对任务、预算、文档编号和验收报告索引。现行检查通过不能将严格检查、历史验收或业务回归记为通过。

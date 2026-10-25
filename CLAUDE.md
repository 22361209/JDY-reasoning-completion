# CLAUDE.md — JDY 推理补完（实现层）

本仓库以 `JDY-复刻-local`（/Users/linzhenyue/Projects/JDY-复刻-local）建立的复刻骨架为基础，现进入**当前 ERP 产品化完善**阶段。
JDY 资料是业务术语、信息架构、常用流程、关键交互和视觉基线的参考；用户已确认的业务决策，以及本仓库的安全、数据一致性、tenant、生命周期和可维护性规范优先。本仓库不复述参考规格，只在任务需要时指向。

## 铁律（不可违反）

1. **参考不替代决策**：页面/组件/交互/文案可参考 复刻-local，但不得仅因 JDY 存在某功能而扩张范围；有意差异必须在当前任务包写明业务价值、原因和验收。
2. **只缓存登录态**：库存/可用量/单据列表/审核状态/应收应付/资金/报表一律不缓存，直查数据库。
3. **库存双写**：`inv_stock_txn` 流水 + `inv_stock_balance` 余额，同一事务写入；扣减用行级约束（`qty_available >= :qty`）+ 乐观锁 `version`，不靠前端提示。
4. **审核才动账**：单据保存只产生草稿；审核才扣/补库存、生成应收应付。第一版**单人单级直接审核**，状态机 `草稿→已审核→已反审核`，不耦合审批流引擎。反审核必须查下游单据。
5. **不跨模块改表**：模块间走应用服务或领域事件；业务规则放 application/domain，不写在 Controller 或前端。
6. **产品前台/深水区可桩**：前台保持 JDY 式产品体验，但不以像素一致替代真实可用性；成本核算、期末关账、网络控制、打印落地等深水区，第一版先做界面/交互/状态/扩展点，真实写入后置。
7. **第一版不上微服务、不上 MQ**：模块化单体 + outbox 本地事件；前端必须产品化，不用后台管理页冒充。

详见 `docs/06`（数据一致性）、`docs/04`（ADR）、`docs/07`（模块契约）。

## 开工协议（廉价起步，省 token）

每个任务自包含，**只读这几样，不要重读全部 docs**：

1. `docs/09-交接清单.md`（当前快照）
2. `docs/12-当前批次验收清单.md`（唯一当前任务包）
3. 当前任务声明的产品目标、相关 JDY 参考截图/组件规格（仅在任务需要时）
4. 本任务相关代码文件

- 新接手、不熟目录、或不确定规则放在哪里时，读 `docs/guides/repository-map.md`；业务规则和动作按钮规则也从该文件跳转。
- 改功能、逻辑、规则、机制或动作前，先扫是否已有复用点：`docs/guides/*`（规则口径）、`scripts/helpers/*`（回归动作）、`frontend/src/components` 与模块 composable（产品范式）。能复用先复用；需要新机制时先沉淀共享层，再改具体入口。
- 执行范围以生成物 `config/effective-feature-scope.json` 为准；它必须且只能由原始审批快照 `config/approved-feature-scope.json` + 手维护 `config/implementation-overrides.json` 推导，别手改生成物或擅自扩范围。
- 阻断整改与 P0 收口的长期顺序只认 `config/remediation-roadmap.json`。它只能保存顺序、边界和硬退出条件，不得复制范围、交付状态或当前完成度；当前任务必须在 `docs/12` frontmatter 中声明 `roadmapItemIds` 或 `roadmapGateId`，且只能读取当前坐标相关内容。
- 验收按实际风险选择业务逻辑门禁（`docs/11`）；页面变化核对关键变化状态，纯后端/文档不机械截图。已有证据经源码适用性核对可复用。
- 收尾覆盖更新 `docs/09` 快照。
- 执行预算、子代理与停止条件以根目录 `AGENTS.md` 和 `docs/guides/codex-execution-policy.md` 为准；不得创建无预算的长目标或携带全部历史的子代理。

## 分层回归门禁（A111 起）

2026-10-25起，全部现有及后续测试适用[全项目测试选择与时间规则](docs/guides/test-execution-policy.md)，授权 `user_authorized_20261025_all_tests_time_governance`。按风险冻结一个去重执行集合，area已含smoke；登记和预算检查用 `node scripts/test-execution-policy.mjs check`，通过不代表性能已测。以下A207—A224授权保留历史适用期，后续新任务以新规则为准；已冻结验收义务和full额度不追溯取消。

A226 新增轻量入口 `node scripts/run-regression-tier.mjs fast|db:pilot|db:core`，选择来自同一 manifest 的 `layers`；详见[分层回归使用说明](docs/guides/layered-regression.md)。它们只覆盖已登记的原 JUnit 规则/代表 DB 主链，不替代下方原 smoke/area/full 或浏览器/迁移/备份合同；是否执行仍按当前任务授权。新层必须同时报告业务和清理结果，`CLEANUP_PENDING` 不得算通过。

回归入口统一用：

```bash
node scripts/run-regression-tier.mjs smoke
node scripts/run-regression-tier.mjs area:sales
node scripts/run-regression-tier.mjs full
```

结果统一写入 `verification/regression-tier-<tier>-latest.json`。smoke / area / full 清单统一来自受版本控制的 `config/regression-manifest.json`；`area:<module>` 会自动包含 smoke。新增、删除或豁免回归脚本必须在同一提交更新 manifest，不得再从 ignored `verification/` 读取清单。

每批按改动性质选档：

本轮 A207—A224 从 A213 起按用户授权 `user_authorized_20261004_risk_based_acceptance` 执行：以下分层是风险基线，低风险小包不机械重复整片区域；每包保留针对性验证、直接受影响的必要集成测试、一次独立 review 和本地提交。同区域相邻低风险包可在总表预先冻结的 2—3 包节点统一区域验收，明确各包实现/专项/区域状态，未覆盖不能计为整体验收完成。迁移、权限、tenant、库存/金额过账及共享生命周期仍及时验证必要区域和强不变量；既定 full 额度和历史失败不重跑规则保持。详细规则见 `docs/guides/codex-execution-policy.md`。

| 改动分类 | 例子 | 必跑 |
| --- | --- | --- |
| 表现改动 | 共享 UI 的 CSS、布局、密度、列宽、图标、文案、品牌 | 变化状态核对与直接验证；共享影响必要 smoke，可按明确低风险节点统一执行 |
| 行为改动 | 列表交互、导入、业务规则、SQL、状态机 | 针对性后端/前端及直接集成；相关 area 按实际风险当包或明确节点执行 |
| 高风险及共享核心逻辑 | migration、权限/tenant、`BillLifecycle`、`PostingPipeline`、库存账、税、预留 | 及时验证必要区域与强不变量；共享核心按任务已约定 full 额度执行，不新增或重跑历史失败 full |

后端快测兜底核心行为：生命周期状态转换、库存/财务过账、税额计算、发货通知预留不变式。后续不要把所有行为校验继续压到慢 Playwright。

## 注意（生成产物会回滚，别手改）

生成链：`xlsx → export-approved-scope.mjs → approved 原始快照`；`approved + implementation-overrides → effective 执行快照 + docs/01/02/03 → generate-frontend-scope.mjs`；退役中的静态工作台仍按需单独运行 `build-app-data.mjs`

| 文件 | 由谁生成 | 规则 |
| --- | --- | --- |
| `outputs/.../JDY复刻功能审批表.xlsx` | `build-jdy-feature-approval.mjs` | ⚠️ **绝不要重跑此脚本**。它只生成「空白审批模板」，会抹掉用户手填的「你的审批」列并静默改范围。脚本已加防覆盖闸（FORCE_REGEN=1 才覆盖）。该脚本视为退役。 |
| `config/approved-feature-scope.json` | `export-approved-scope.mjs`（只读 xlsx 原始审批） | 生成物，别手改；它是原始审批快照，不应用 overrides |
| `config/effective-feature-scope.json` | 共享 scope 推导 helper（读 approved + implementation-overrides） | 生成物，别手改；正式执行范围和前端生成都以此推导结果为准 |
| `docs/01 / 02 / 03` | `export-approved-scope.mjs`（读 approved + implementation-overrides 的有效结果） | 生成物，改要改脚本模板/overrides 再 `node export-approved-scope.mjs` |
| `app/feature-data.js` | `build-app-data.mjs` | 生成物，别手改 |
| `frontend/src/app/featureScope.ts` | `generate-frontend-scope.mjs` | ⚠️ 在 frontend 源码树里但是**生成物**；脚本同时刷新 effective scope，开工后别手改，改 overrides 再重跑 |

- 范围的实施例外（如某功能后置）走 `config/implementation-overrides.json`，然后按顺序重跑：
  1. `node export-approved-scope.mjs`（更新 effective scope 与 `docs/01/02/03`；xlsx 未变时保留原始审批快照时间）
  2. `node generate-frontend-scope.mjs`（按同一共享推导刷新 effective scope 与正式前端 `frontend/src/app/featureScope.ts`）
  3. `node scripts/effective-scope-contract-check.mjs`（确认 effective scope 与两个输入逐字节一致）
  4. 可选：`node build-app-data.mjs`（更新退役中的静态范围工作台 `app/feature-data.js`）
- 绝不重跑 `build-jdy-feature-approval.mjs`，除非明确要用 `FORCE_REGEN=1` 重建空白审批模板。
- 手维护安全文件：`docs/00/04/05/06/07/08/09/10/11`、`README.md`、`CLAUDE.md`、`config/implementation-overrides.json`、`config/feature-delivery-status.json`、`config/remediation-roadmap.json`、`config/regression-manifest.json` 和相关生成/门禁脚本。`config/effective-feature-scope.json` 仍是生成物，不在手维护清单内。

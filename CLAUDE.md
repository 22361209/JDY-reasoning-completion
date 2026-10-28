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

## 现行验收门禁（2026-10-29 起）

按[测试选择与时间规则](docs/guides/test-execution-policy.md)验证本次变化及直接风险。开发前冻结相关测试和一条真实 API/页面路径；开发中只跑相关测试，完成后执行对应构建、相关测试和真实路径。普通任务验收记录半页，分别记录开发、测试、环境及旧脚本处理、验收四类人时。

| 类别 | 范围 | 必要验证 |
| --- | --- | --- |
| 普通功能 | 不触及下行高风险的局部 UI、查询、接口或行为 | 前端或后端构建、直接相关测试、一条真实 API/页面路径；不默认 area/full，不制作完整证据包 |
| 高风险功能 | 仅库存、资金、审核生命周期、权限、tenant、迁移和共享核心 | 普通门禁 + 相关 DB 集成、失败零写入、事务及权限/tenant 负例；迁移/备份按实际风险补足 |
| 发布候选 | 累计变更与未覆盖风险 | 才执行完整 smoke；按累计变更决定 full，事前冻结范围和次数 |

现有轻量入口可复用，不要求每个普通功能都执行全部入口：

```bash
npm --prefix frontend run build
node scripts/run-regression-tier.mjs fast
node scripts/run-regression-tier.mjs db:core
```

A226 层的选择来自 `config/regression-manifest.json` 的 `layers`，详见[分层回归使用说明](docs/guides/layered-regression.md)。按本次风险选择，不能以快测或 mock 冒充真实 API/页面、真实登录/tenant、事务提交/回滚、迁移或备份验证。业务与清理分别报告，`CLEANUP_PENDING` 不算完成。

轻量结果位于终端打印的 `verification/runs/A226/<UUID>/result.json`；原 smoke/area/full 结果仍在 `verification/regression-tier-<tier>-latest.json`。回归归属只认 manifest，不从 ignored `verification/` 推导清单；area 已含 smoke，部分选择不冒称整层。

本 diff 引入的问题当前修；旧夹具不适应本次新代码在当前任务直接修，不另起连续依赖包。明确无关既有失败记录后回到当前任务，真实数据、安全、权限、tenant、事务或清理风险仍阻断。`db:transactional` 的 7 个既有失败本轮不处理，不阻断后续普通功能；后续变更直接触及其风险时仍须相关验证。

2026-10-25 全量时间治理及 A207—A224/A227 特定授权保留历史记录，不作为后续普通功能的全量治理义务或自动续跑依据。当前不改 CI 和 `config/test-execution-policy.json`，不开展全项目盘点；三个真实功能后再按实测讨论 CI。本地 commit 仅用户明确授权后执行。

后端快测继续验证生命周期、库存/财务过账、税额和预留不变量；不删测试或断言，不降低原数据、安全、tenant、事务及清理标准，不为性能重跑成功命令。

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

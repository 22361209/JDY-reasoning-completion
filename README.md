# JDY 推理补完 ERP

本项目以已采集的金蝶云星辰/JDY 调研资料和用户审批后的功能范围为基础，建设面向控制臂/摆臂工厂的可运行 ERP。项目已完成复刻骨架，当前目标转为持续完善本项目的业务闭环、数据正确性、安全性、可用性和可维护性；不追求金蝶云星辰的全量或逐页复制。

> **仓库定位**：本仓库是 `JDY-复刻-local`（/Users/linzhenyue/Projects/JDY-复刻-local）的**落地实现**。
> JDY 资料是业务术语、信息架构、常用流程、关键交互和视觉基线的高优先级参考；用户已确认的业务决策和本仓库的架构、安全、数据一致性规范优先于参考资料。
> 本仓库负责产品实现与演进。新增功能必须说明其对当前 ERP 的业务价值，不能仅以“JDY 存在该功能”为理由扩张范围；有意差异需记录原因并验收。
> 详见 `docs/00-项目接手指南.md`、`docs/04-架构决策记录.md` 与 `AGENTS.md`。

## 当前阶段

- 正式工程已经落地为 `Java 21 + Spring Boot 模块化单体 + Vue 3 + PostgreSQL + Redis`，销售、采购、库存、生产、委外、多账套等已有不同程度实现；实际完成度不能再由菜单或历史批次推断。
- 功能规划见 `config/effective-feature-scope.json`，既有交付与入口状态见 `config/feature-delivery-status.json`。2026-12-13 已清除旧业务测试及验收标准，尚未重建。
- 阻断整改与 P0 收口的长期顺序、边界和历史依据由 `config/remediation-roadmap.json` 保存；它不记录当前完成度，当前位置仍由交接快照和当前任务包表达。
- 当前实时状态、已知失败和唯一下一步以 `docs/09-交接清单.md` 为准；当前任务允许路径、明确不做事项和验收门禁以 `docs/12-当前批次验收清单.md` 为准。

## 快速入口

| 文件 | 用途 |
| --- | --- |
| [项目接手指南](docs/00-项目接手指南.md) | 先看[当前交接](docs/09-交接清单.md)和[当前清单](docs/12-当前批次验收清单.md)，再从[导航](docs/README.md)查资料 |
| `docs/01-审批结果复刻范围.md` | 用户审批后的范围生成物；不替代当前产品优先级 |
| `docs/02-第一版模块边界.md` | 范围生成物中的保留/可选/后置/不做；不替代当前产品优先级 |
| `docs/03-开发执行顺序.md` | 历史生成的开发顺序；当前任务只认交接快照与任务包 |
| `docs/04-架构决策记录.md` | 技术栈、缓存、微服务预留等关键决策 |
| `docs/05-系统架构说明.md` | 后端、前端、数据库、模块关系 |
| `docs/06-数据一致性与库存原则.md` | 库存、单据、资金一致性底线 |
| `docs/07-模块契约与边界.md` | 模块之间如何调用，避免未来拆不动 |
| `docs/08-工程规范.md` | 命名、代码分层、文档规范 |
| `docs/09-交接清单.md` | 每次交接和阶段收尾必须更新的内容 |
| `docs/10-前端体验与视觉规范.md` | 金蝶式产品前台的视觉、交互和手感标准 |
| `docs/11-验收标准与测试门禁.md` | 旧业务验收标准撤销说明 |
| `docs/12-当前批次验收清单.md` | 唯一当前任务包，随批次覆盖更新并在换批时归档 |
| `docs/guides/local-development.md` | 本地启动 PostgreSQL、Redis、后端和前端 |
| `config/approved-feature-scope.json` | Excel 原始审批快照，生成物，不应用实施 override |
| `config/implementation-overrides.json` | 唯一人工范围差异入口 |
| `config/effective-feature-scope.json` | 原始审批与 override 推导出的当前有效范围，生成物 |
| `config/feature-delivery-status.json` | 按 scope ID 记录 A0-A4、能力、证据和已知缺口 |
| `config/remediation-roadmap.json` | 0–6、6A–6E 的长期整改顺序、边界和历史依据 |
| `config/regression-manifest.json` | 已停用，当前没有业务回归归属 |
| `outputs/jdy-feature-approval/JDY复刻功能审批表.xlsx` | 用户填写过的审批 Excel |

## 静态范围工作台

该页面保留早期审批视图。增补后的当前规划请查[有效范围](config/effective-feature-scope.json)。

```bash
cd "/Users/linzhenyue/Projects/JDY 推理补完/app"
python3 -m http.server 5088 --bind 127.0.0.1
```

打开：

```text
http://127.0.0.1:5088/
```

该页面只是范围工作台，不是正式 ERP 前端。

## 核心原则

- 不再按金蝶云星辰全量功能开发，按用户审批范围开发。
- 第一版使用模块化单体，不上微服务，但保留未来拆服务可能。
- 只缓存登录态，不缓存库存、单据、资金等业务结果。
- 库存、资金、单据状态以数据库事务为准。
- UI 不能使用传统后台管理页替代产品前台；正式前端需要做金蝶式多页签、列表、单据、选择器和复杂表格体验。
- 前端设计见 `docs/10-前端体验与视觉规范.md`。
- JDY 是产品参考基线而不是唯一需求来源；安全、数据一致性、tenant 隔离、权限和可维护性可以且应当优先于像素级一致。

## 正式工程骨架

| 目录 | 说明 |
| --- | --- |
| `backend/` | Spring Boot 3.5.15 + Java 21 模块化单体 |
| `frontend/` | Vue 3 + TypeScript 产品前台 |
| `infra/` | PostgreSQL 和 Redis 本地开发依赖 |

## 仓库边界

本仓库定位为落地实现仓库，长期只保留代码、必要脚本、架构文档、验收报告和少量精选证据。金蝶原始采集资料、批量截图、临时 Playwright 产物、大体积对照素材应放在调研/资料仓库或本地资料目录，不和实现代码混提交。

验证运行产物默认写入 `verification/`，该目录按本地临时产物处理，不进入 Git。需要长期保留的验收截图，应随验收报告归档到 `docs/验收报告/` 下的稳定路径。

## 本地一键启动

在仓库根目录用 Bash 启动。首次创建数据卷前，在密码管理器生成并保存独立随机口令。已有卷须输入当前 jdy 数据库角色口令；环境变量只用于初始化新卷，换密请先在受信 psql 会话执行 `\password jdy`，不要删除旧卷。

```bash
read -rs -p 'JDY_DB_PASSWORD: ' JDY_DB_PASSWORD
echo
export JDY_DB_PASSWORD
./scripts/dev-up.sh
unset JDY_DB_PASSWORD
```

普通启动、隔离启动和直接运行 Compose 或后端均需提前导出 `JDY_DB_PASSWORD`。不要提交口令。脚本启动本机 PostgreSQL、Redis、后端及前端，访问 `http://127.0.0.1:5173/`。本地初始账号见 V20，首次登录后换密。独立测试登录请单独提供 `JDY_REGRESSION_ADMIN_PASSWORD` 或显式传入测试口令，勿复用数据库口令。受管测试继续使用运行时凭据。

### 非本地上线前检查

禁止使用 local profile、开发 Compose 或 dev-up 对外提供服务。V124 只转换 V20 口令的存储格式。首次迁移或恢复备份后，保持外部入口关闭，先在隔离环境创建并验证独立具名管理员，迁移必要权限并撤销旧会话。以下检查采取严格禁用策略，即使已换密也不放行这三个启用中的账号。

用有完整可见性的运维角色核对目标库并备份，按变更流程执行以下 SQL，记录操作人和影响行数。请勿重命名账号来绕过检查。

```sql
BEGIN;
UPDATE public.sys_user
SET enabled = FALSE, updated_at = now(), version = version + 1
WHERE enabled AND lower(username) IN ('admin', 'warehouse', 'finance')
RETURNING username;
COMMIT;
```

部署流程在开放流量前执行下列只读检查。使用预先配置的目标库服务和私有凭据，替换服务名。核对输出库名和角色，须无启用账号且退出码为 0，任何错误均停止发布。

```bash
psql -X -d 'service=erp_target' -v ON_ERROR_STOP=1 -f scripts/check-default-accounts.sql || exit 1
```

### 本地辅助命令

```bash
./scripts/dev-status.sh
./scripts/dev-down.sh
```

日志默认写入 `verification/logs/`。

## 可选开发容器

按上文安全导出 `JDY_DB_PASSWORD` 后，在仓库根目录运行 `./scripts/dev-container-up.sh`，停止用 `./scripts/dev-container-down.sh`。两种模式共用开发数据库卷和回环端口，切换前先停止原模式。启动会执行 Flyway，仅可使用允许迁移的开发库。详见[容器开发](docs/guides/local-development.md#容器开发)。

## 工程检查

```bash
node scripts/feature-delivery-status-scan.mjs
node scripts/docs-governance-check.mjs --current
```

[保留的检查](docs/guides/test-execution-policy.md)用于核对工程与记录，不能证明当前业务正确。旧耗时登记工具见[归档索引](docs/archive/README.md#2026-12-12-退出全项目耗时登记)。

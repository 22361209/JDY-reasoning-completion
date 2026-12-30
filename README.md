# 博莱德 BLD ERP
**开发必读 · [BLD ERP 顶层开发总纲](docs/BLD-ERP顶层开发总纲.md)**

面向控制臂和摆臂工厂的生产、采购、销售与库存管理系统。生产环境仅配置 `BLD_*`。本机开发未设置新变量时可读同名 `JDY_*` 旧值。试算密钥为 `BLD_PRODUCTION_PREVIEW_KEY`，打印公开地址为 `BLD_PUBLIC_BASE_URL`，前端使用 `BLD_WEB_PORT`、`BLD_API_BASE`。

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
cd "$(git rev-parse --show-toplevel)"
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
- 安全、数据一致性、tenant 隔离、权限和可维护性可以且应当优先于像素级一致。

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

新环境使用 PostgreSQL 16 独立平台库和账套库。首次启动按[双基线初始化说明](docs/plans/dbpt-s4a.md)准备独立凭据，配置 `BLD_INIT_DB_PASSWORD`、`BLD_MAINTENANCE_DB_PASSWORD`、`BLD_DB_PASSWORD`、`BLD_TENANT_CREDENTIAL_KEY`、`BLD_BOOTSTRAP_ADMIN` 和 `BLD_BOOTSTRAP_PASSWORD`。平台首次启动创建具名管理员和 FIRST。旧库不能直接套用新基线。已有环境必须复用保存的数据库凭据和租户加密密钥。

在仓库根目录执行 `docker compose -f infra/docker-compose.yml --profile apps up -d --build --wait`，访问 `http://127.0.0.1:5173/`。仅用于已完成切换或全新本地环境。

### 非本地上线前检查

禁止使用 local profile、开发 Compose 或 dev-up 对外提供服务。首次迁移或恢复备份后，保持外部入口关闭，先在隔离环境创建并验证独立具名管理员，迁移必要权限并撤销旧会话。以下检查采取严格禁用策略，即使已换密也不放行这三个启用中的账号。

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

按上文安全导出 `BLD_DB_PASSWORD` 后，在仓库根目录运行 `./scripts/dev-container-up.sh`，停止用 `./scripts/dev-container-down.sh`。两种模式共用开发数据库卷和回环端口，切换前先停止原模式。启动会执行 Flyway，仅可使用允许迁移的开发库。详见[容器开发](docs/guides/local-development.md#容器开发)。

## 工程检查

```bash
node scripts/feature-delivery-status-scan.mjs
node scripts/docs-governance-check.mjs --current
```

[保留的检查](docs/guides/test-execution-policy.md)用于核对工程与记录，不能证明当前业务正确。旧耗时登记工具见[归档索引](docs/archive/README.md#2026-12-12-退出全项目耗时登记)。

## Ubuntu 24.04 生产部署

面向 16 核、30 GiB 内存、200 GB 数据盘的单机安装。使用 Docker Engine 和 Compose v2，在仓库根目录运行。确认独立数据盘已经挂载到 `/data`，首次安装使用空目录。已有数据库须复用原凭据和密钥。开发栈和生产栈不能共用数据目录。

```bash
mountpoint /data && df -h /data
# 确认挂载正确后再继续
sudo install -d -m 0700 /data/erp/pgdata
sudo install -d -m 0700 -o 10001 -g 10001 /data/backups/tenant
umask 077
cp -n .env.prod.example .env.prod
chmod 600 .env.prod
```

在受控终端编辑 `.env.prod`。以下命令每个变量单独运行一次，将结果填入对应变量，勿将输出写入日志。

| 变量 | 生成或设置方式 |
| --- | --- |
| `BLD_INIT_DB_PASSWORD`、`BLD_MAINTENANCE_DB_PASSWORD`、`BLD_DB_PASSWORD` | 各用 `openssl rand -hex 32`，分别供 PostgreSQL 初始化、运维、平台运行使用，三者必须互异 |
| `BLD_TENANT_CREDENTIAL_KEY`、`BLD_PRODUCTION_PREVIEW_KEY` | 各用 `openssl rand -base64 32`，均须解码为 32 字节。独立离线保存，租户凭据密钥丢失将影响已有账套连接 |
| `BLD_BOOTSTRAP_ADMIN` | 4 至 64 位，以英文字母开头，仅用英文字母、数字、下划线或短横线，不能使用 admin、warehouse、finance（不区分大小写） |
| `BLD_BOOTSTRAP_PASSWORD` | 用 `openssl rand -hex 32`，至少 20 位且包含 10 个以上不同字符，首次登录后在系统中更换 |
| `BLD_PGDATA_DIR`、`BLD_BACKUP_HOST_DIR` | 默认使用上述宿主机目录。应用以 UID/GID 10001 运行，未手动保存备份设置时使用容器内 `BLD_BACKUP_DEFAULT_DIRECTORY=/data/backups/tenant`，目录必须归该用户且权限为 0700 |
| `BLD_HTTP_BIND`、`BLD_COOKIE_SECURE`、`BLD_PUBLIC_BASE_URL` | 示例仅监听回环地址。HTTPS 上线设 `true` 并填写外部地址，如 `https://erp.example.com`。纯 IP HTTP 调试可暂设 `false`，仅在隔离网络使用 |

```bash
prod_compose() { docker compose --env-file .env.prod -f infra/docker-compose.prod.yml "$@"; }
prod_compose config --quiet
prod_compose build
prod_compose up -d --wait
prod_compose ps
prod_compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d erp_platform < scripts/check-default-accounts.sql
prod_compose exec -T postgres psql -X -U postgres -d erp_platform -c "SELECT code,status FROM sys_account_set WHERE code='FIRST'"
```

确认四个服务健康、默认账号查询返回零行、脚本退出码为 0、FIRST 为 READY 且具名管理员能登录。任一失败保持入口关闭，检查服务日志，禁止为重试删除数据目录。初始化 SQL 只在空盘运行。确认后从 `.env.prod` 移除两项 `BLD_BOOTSTRAP_*`，执行 `prod_compose up -d --force-recreate --wait backend frontend`。登录 FIRST 做一次备份并核对备份列表。另行将备份和平台数据安全复制到独立介质，同盘备份无法防止整盘故障。

只开放宿主机 TLS 反代。示例将前端绑定在 `127.0.0.1:8088`，宿主机 Nginx 的 HTTPS 虚拟主机应限定域名，覆盖转发头并保留原始 Host。容器入口会信任上游协议头，不能让外部绕过宿主机代理。省略绑定变量时仍监听回环地址。HTTPS 默认使用 `BLD_COOKIE_SECURE=true` 和 `SERVER_FORWARD_HEADERS_STRATEGY=native`。临时直接用 IP 调试 HTTP 时，限制来源 IP，并同时设置 `BLD_COOKIE_SECURE=false` 和 `SERVER_FORWARD_HEADERS_STRATEGY=none`。内部 API、PostgreSQL 和 Redis 都不映射主机端口。

```nginx
location / {
    client_max_body_size 15m;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_pass http://127.0.0.1:8088;
}
```

写请求须带同源 Origin，缺失时须有同源 Referer。切换 HTTPS 时同步更新 Cookie 和公开地址并重建后端、前端。默认构建使用官方源，国内 amd64 主机可取消示例文件末尾三行注释后执行 `prod_compose build`。ARM64 主机须选择相应的 ubuntu-ports 源。更新前先验证备份可恢复，再执行构建、启动和上述上线检查。

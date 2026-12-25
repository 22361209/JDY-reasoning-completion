---
status: current
---

# 本地开发启动说明

## 当前依赖状态

当前机器检查结果：

- Node.js/npm 可用。
- Java 21 已通过 Homebrew 安装：`/opt/homebrew/opt/openjdk@21`。
- Maven/Gradle 未全局安装，但后端已带 Maven Wrapper：`backend/mvnw`。
- Docker Desktop 已安装：`/Applications/Docker.app`。
- Docker CLI、Docker Compose plugin 已通过 Homebrew 安装。
- 当前 Docker context：`desktop-linux`。

本机只使用 Docker Desktop 提供 Docker daemon；不要再启动 Colima。

## Java 环境

项目脚本会自动使用 Homebrew OpenJDK 21，不要求把 Java 写进全局 shell 配置：

```bash
source scripts/java-env.sh
ensure_project_java
python3 -B scripts/verify-db-per-tenant-slice3a.py
```

脚本入口：

- `scripts/java-env.sh`：统一解析并导出项目级 `JAVA_HOME/PATH`。
- `scripts/backend-test.sh` 由切片 3A 脚本在专用 PG16 和 Redis 就绪后调用，逐套检查新生成的测试报告。
- `scripts/dev-up.sh`：启动后端时复用同一套项目级 Java 规则。

验证本机 JDK：

```bash
BLD_JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" ./scripts/backend-test.sh -version
```

如需临时覆盖项目默认 JDK，可设置 `BLD_JAVA_HOME=/path/to/jdk`，不建议改系统全局环境。

## Docker Desktop

启动 Docker daemon：

```bash
open -a Docker
```

验证：

```bash
docker context show
docker version
docker compose version
```

期望 `docker context show` 输出 `desktop-linux`。

说明：

- Docker Desktop 是手动从官方 DMG 安装到 `/Applications/Docker.app`，不是 Homebrew cask 托管安装。
- 因为当前环境不能输入 sudo 密码，Docker Desktop 自带的 CLI 没有链接到 `/usr/local/bin`；命令行使用 Homebrew 的 `docker` 和 `docker-compose`。
- 如果 `~/.docker/config.json` 出现 `credsStore: "desktop"` 且命令行提示找不到 `docker-credential-desktop`，删除该配置项即可继续拉取公开镜像。

## 基础设施

### 本轮整改的隔离环境

A207—A224使用`./scripts/dev-up.sh --isolated`，由`python3 scripts/erp-isolated-runtime.py prepare`保全停止的原容器身份，另建专用新卷/网络和标准名测试实例；不复用原业务卷。活动状态记录位于`verification/a207/isolated-runtime-state.json`，`verify`会检查daemon、容器ID、标签、挂载及新卷/网络身份。门禁期间不得重启容器。

**隔离状态未恢复时，不运行普通Compose up/down。** 原容器即使改名仍有Compose标签，全局协调可能重建它。普通`dev-up.sh`检测到活动隔离记录会拒绝启动Compose。仅主执行者操作资源；浏览器入口仍是`http://127.0.0.1:5173/`，使用新库的BLD-TEST资料，不代表原业务账套。

隔离启动拒绝复用8080/5173已有进程，以白名单环境直接启动受监督的独立进程组，排除调用者的Spring/JVM/Node连接覆盖。`application-state.json`先登记恢复阻断标记，监督者的PID/启动时间/进程组/cwd落盘后才允许Maven/npm执行。恢复前用`./scripts/dev-down.sh --isolated`停止登记的整个进程组（含未监听的启动链，不操作Docker），确认退出后再运行`python3 scripts/erp-isolated-runtime.py restore`；未清理的应用标记会阻止恢复。恢复只按记录的精确ID清理本次容器并恢复原名称/状态，默认保留新卷。只有确认本轮测试资料已不再需要，才显式使用`--purge-volumes`删除本次卷。失败或中断时先看`status`，不要手工删原容器/卷来强行恢复；`restore --recover-pending`只在核对记录后恢复未完成操作。

### 普通开发环境

启动 PostgreSQL 和 Redis：

```bash
cd "/Users/linzhenyue/Projects/JDY 推理补完/infra"
# 仅新环境。先按 README 导出全部六项初始化变量，禁止复用单库卷。
docker compose up -d postgres redis
```

默认连接：

```text
PostgreSQL: 127.0.0.1:5432 / erp_platform / erp_platform_runtime / BLD_DB_PASSWORD
Redis: localhost:6379
```

## 容器开发

需要 Docker Compose v2、BuildKit、Git 和 curl。先按 README 在私有环境导出全部初始化变量，已有开发卷需与原口令一致。以下命令在仓库根目录执行，停止前保留环境变量。查看配置只用 `config --quiet`，完整配置会展开口令。

```bash
./scripts/dev-container-up.sh
docker compose -f infra/docker-compose.yml --profile apps ps
./scripts/dev-container-down.sh
unset JDY_DB_PASSWORD JDY_MAINTENANCE_DB_PASSWORD JDY_INIT_DB_PASSWORD JDY_TENANT_CREDENTIAL_KEY JDY_BOOTSTRAP_ADMIN JDY_BOOTSTRAP_PASSWORD JDY_PRODUCTION_PREVIEW_KEY
unset BLD_PRODUCTION_PREVIEW_KEY BLD_DB_PASSWORD BLD_MAINTENANCE_DB_PASSWORD BLD_INIT_DB_PASSWORD BLD_TENANT_CREDENTIAL_KEY BLD_BOOTSTRAP_ADMIN BLD_BOOTSTRAP_PASSWORD
```

- 默认 Compose 只启动 PostgreSQL 和 Redis。应用脚本启用 `apps`，四个端口 5432、6379、8080、5173 均仅发布至 127.0.0.1。访问 http://127.0.0.1:5173/ 。默认账号检查和换密要求见 README。
- 与本机模式共用开发数据库，启动时 Flyway 会迁移。禁止用于正式库。切换前先停止原模式，隔离环境未恢复时不得操作。停止会移除四个容器及项目网络，保留数据库卷。
- 仅挂载前后端 src 目录（只读）。Vite 支持热更新，后端容器用 Java 21 和 Maven 的 `container-dev` 配置启用 DevTools，轮询修改并编译。依赖由镜像和 BuildKit 缓存。删除源码、修改依赖或配置后请停止并重新构建启动。
- 脚本核对启动时的后端构建指纹、仅限 BLD-TEST 的造数能力和前端就绪状态。热更新后指纹仍代表启动时的输入。失败后检查服务状态并用专用停止脚本清理。

## 后端

宿主机启动还须导出 `BLD_MAINTENANCE_DB_USERNAME=erp_maintenance`，Compose 已配置该角色。

运行：

```bash
cd "/Users/linzhenyue/Projects/JDY 推理补完"
./scripts/dev-up.sh
```

健康检查：

```bash
curl http://127.0.0.1:8080/api/system/health
curl http://127.0.0.1:8080/actuator/health
```

说明：

- 后端使用 Spring Boot 3.5.15、Java 21、Maven Wrapper。
- 第一版 Redis 用于登录态/会话和平台级密码找回限流，不缓存库存、单据、资金等业务结果。
- Flyway 会自动执行 `backend/src/main/resources/db/platform/migration`（17 表）和 `backend/src/main/resources/db/tenant/migration`（每账套 88 表）下的迁移。
- `scripts/dev-up.sh` 是本地开发入口，会显式使用 `local` profile，并且只为 `BLD-TEST` 开启受控库存造数能力。启动前脚本对当前 workspace 路径及 backend 构建输入计算确定性 fingerprint，通过 `BLD_DEV_BUILD_FINGERPRINT` 注入后由 `/api/system/health` 的 `devBuildFingerprint` 回传。复用 8080 时 fingerprint 必须与当前工作区及源码完全一致，且 `testInventoryAdjustmentApi` 必须为 `true`；默认或外部启动的 fingerprint 为空，旧构建、跨工作区进程和生产式配置都会被拒绝复用。
- 复用 5173 时，脚本会通过监听进程的 cwd 核对它属于当前 `frontend/`；另一个工作区的 Vite 进程会被拒绝，当前工作区内由 Vite 热更新的进程可继续复用。
- 该库存能力不是生产功能。应用默认配置始终是 `enabled=false`、测试账套 allowlist 为空；生产部署不得设置 local/test/regression profile，也不得开放 `/api/inventory/adjustments`。管理员权限本身不能绕过环境、开关和账套门禁。

## 密码找回配置边界

A135 已验证密码找回 Redis 门禁的生产默认值：

| 维度 | 默认上限 | 窗口 |
| --- | ---: | --- |
| global | 100 次 | 1 分钟 |
| source | 10 次 | 10 分钟 |
| account | 1 次 | 15 分钟 |

- 只有 active profiles 非空且全部属于 `local/test/regression` 时才允许放宽上述上限或缩短窗口。无 profile 的默认启动、`production`、以及 `local,production` 这类混合 profile 只要配置放宽，都必须在 health 可用前拒绝启动。
- `source` 以应用实际连接的 `remoteAddr` 为准；本地反向代理测试不能用伪造 `X-Forwarded-For` 绕过 source 门禁。
- 密码找回限流器使用独立的 raw RESP 客户端，只支持 standalone Redis 的 host/port 连接。当前合同不支持 AUTH、TLS、Sentinel、Cluster、Redis DB select 或连接池；部署需要这些能力时必须先更换实现，不能只改连接参数。
- 该接口发生在登录和账套选择之前，`BLD_PASSWORD_RESET_REDIS_KEY_PREFIX` 必须是带 hash tag 的平台安全前缀，不得使用任一账套的 tenant Redis 前缀。

## 前端

安装依赖：

```bash
cd "/Users/linzhenyue/Projects/JDY 推理补完/frontend"
npm install
```

启动：

```bash
npm run dev
```

默认地址：

```text
http://127.0.0.1:5173/
```

## 生成文件

当 Excel 审批或 override 改变时，按顺序运行：

```bash
node export-approved-scope.mjs
node generate-frontend-scope.mjs
# 可选：只在仍需要同步退役中的 app/ 静态范围工作台时运行
node build-app-data.mjs
```

作用：

- `export-approved-scope.mjs` 生成审批文档和 `config/approved-feature-scope.json`，并消费 `implementation-overrides.json` 生成实施解释文档。
- `generate-frontend-scope.mjs` 生成正式 Vue 前端使用的功能范围数据。
- `build-app-data.mjs` 生成旧静态范围工作台使用的数据。
- 不要重跑 `build-jdy-feature-approval.mjs`，它只生成空白审批模板，已有 xlsx 时会被防覆盖闸拦截。

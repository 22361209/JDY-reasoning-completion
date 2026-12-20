# DEV-CONTAINER-M1

基于 92e40b74 适配 dfe5999f 与 e1f52ce7。墙钟不限，Goal 15,000,000 tokens，本地提交上限 10，计划 1 次，并发 0，累计不限，full 0。本人负责 verification/runs/container-m1/check 下的临时目录及本 worktree 原本不存在的 backend/target，结束精确清理。仅非 DB 工程检查与 Compose 解析，不启动服务、不操作数据库、迁移、前端源码、主分支、原分支或远端，不部署。

## 逐文件复核

| WIP 路径 | 去向与理由 |
|---|---|
| README.md | 适配，追加可选入口，保留 M1 账号检查 |
| backend/.dockerignore | 适配，排除私有配置 |
| backend/Dockerfile | 适配，只复制 Maven 仓库与 wrapper 缓存 |
| backend/container-dev.sh | 适配，拒绝空口令并初始化缓存目录 |
| backend/pom.xml | 保留，DevTools 仅在 container-dev 加载 |
| docs/guides/local-development.md | 适配，删除旧登录示例，说明迁移与模式切换 |
| docs/plans/dev-container-20261029.md | 舍弃，旧验收不适用于 M1，由本文记录本轮 |
| frontend/.dockerignore | 适配，排除私有配置 |
| frontend/Dockerfile | 适配，显式复制构建输入，避免重复 Vite host 参数 |
| infra/docker-compose.yml | 适配，必填口令、回环端口、显式 apps、只读源码，避免旧依赖卷覆盖新镜像 |
| scripts/dev-container-down.sh | 适配，检查环境、启用 apps 并保留数据 |
| scripts/dev-container-up.sh | 适配，检查环境、启用 apps、移除口令及日志回显 |
| scripts/dev-process-identity.sh | 保留，指纹包含容器入口 |
| scripts/dev-up.sh | 适配，仅拉起基础设施，拒绝混用容器应用，保留 cwd 校验 |
| scripts/tests/development-container.test.mjs | 适配，锁定新配置与本机回退 |
| docs/plans/a227-03-independent-http-ui-runtime.md | 适配，标记关闭，保留挂起记录 |
| docs/plans/a227-04-shared-test-throughput.md | 适配，标记关闭，保留失败检查点 |
| docs/plans/a227-all-tests-time-governance.md | 适配，标记总目标关闭未完成，引用现行交接 |

## 非数据库验收

Java 21 离线 test-compile 默认 1.597 秒、容器配置 4.290 秒。Python 39/39（0.262 秒）、Node VM 62/62（2.601 秒）、容器合同 5/5（0.087 秒）。Python/Bash/Node 语法 17/10/94 文件及 Compose 配置、回环与空口令拒绝检查合计 3.874 秒。临时目录、编译产物已清除。未构建镜像或验证运行、热更新及业务流程，后续需隔离开发库实测。估计开发 0.025、测试 0.005、环境与旧脚本 0.005、验收 0.01 人时，Goal 实耗不可见，计划提交 1/10，子代理与 full 均 0。

---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: UI-BASELINE-20261029
title: ERP UI 设计变量与销售订单双页面基线
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 1
maxConcurrentSubagents: 0
maxTotalSubagents: 0
maxFullGateRuns: 0
outOfScopePolicy: record-and-return
---

# UI-BASELINE-20261029

## 目标与冻结变化

将现有前端体验规范落成可复用的 UI 基线，不改变业务功能、权限、单据生命周期、查询语义或数据：

1. 建立颜色、字号、间距、圆角、阴影、控件高度和表格密度设计变量。
2. 新增公共按钮和输入控件，保留现有 class、`data-testid`、禁用及键盘行为；按钮支持 default/primary/danger、常规/紧凑尺寸和 loading 防重复提交语义。
3. 将公共 `ActionBar` 与 `ListQueryBar` 接入新控件，以销售订单列表页和销售订单新建单据页作为两个标杆页面。
4. 统一规范中冲突的按钮和表格尺寸，记录后续旧页面增量迁移规则。

风险分类：普通 UI；虽复用展示组件，但不触及共享业务核心、库存、资金、权限、tenant、审核生命周期或迁移。

## 直接相关测试

开发中及完成后只运行以下集合及其必要受影响项：

```bash
node --test scripts/tests/ui-baseline.test.mjs
node scripts/a128-list-query-contract-scan.mjs
npm --prefix frontend run build
```

新增合同检查设计变量、公共控件状态、既有测试标识和查询回车行为；A128 保留原列表查询断言。

## 必须走通的真实页面路径

正常登录现有本地 ERP → 销售管理 → 销售订单列表 → 查询/重置 → 打开销售订单新建页；核对常规/紧凑按钮、输入框 focus/disabled、单据主按钮与危险按钮、长内容布局，并保留 `1366x768` 和 `1920x1080` 关键截图。只读列表和打开空白表单，不保存、不审核、不写业务数据。

## 允许路径

- `frontend/src/styles/tokens.css`、`frontend/src/styles/base.css`、`frontend/src/main.ts`
- `frontend/src/components/ui/`、`ActionBar.vue`、`list/ListQueryBar.vue`、`DataListPage.vue`
- `scripts/tests/ui-baseline.test.mjs`
- 本任务包、`docs/10-前端体验与视觉规范.md`、当前交接/验收记录
- `verification/runs/UI-BASELINE-20261029/implementation-01/` 本轮日志和最小脱敏截图

## 明确不做

不全站换皮，不引入 UI 框架或新依赖，不重写表格/选择器/弹窗，不批量迁移所有页面，不修改业务 API、数据、测试断言、范围/交付状态、CI 或回归运行器；不运行 area/smoke/full，不 commit/push/部署，不处理历史测试失败或既有未提交文档正文。

## 资源与停止条件

唯一运行根为 `verification/runs/UI-BASELINE-20261029/implementation-01/`，Root 负责登记、关闭本轮浏览器/进程并精确清理一次性文件；保留最小日志、结果和脱敏截图，复核时间 2026-10-30。前端 `dist/` 和 TypeScript 增量缓存属于正常构建输出，按项目现状保留。因启动前前端、后端和 Docker 均未运行，允许通过项目标准 `scripts/dev-up.sh` 恢复普通本地开发环境；不另建隔离测试环境、数据库、账套或业务记录，不删除数据卷。验收后关闭本轮浏览器，使用 `scripts/dev-down.sh` 恢复项目服务停止状态；仅在本轮启动 Docker Desktop 的前提下正常退出该应用。

完成构建、相关测试和真实路径后进行最终 diff 审查。发现本次视觉/交互回归只修受影响集合；明确无关既有失败记录首错后返回。真实数据、安全、权限、tenant、事务或清理风险阻断对应验收。commit 0、full 0，不使用子代理。

## 阶段结果

实现、7 项新增 UI 合同和前端构建已完成；A128 在未改后端 scope 门禁断言处保留既有失败。真实页面路径未执行：标准启动被既有 A207 隔离应用登记和 Docker daemon 身份变化阻断，任务保持 `blocked`，不称视觉验收完成。未启动前后端、容器或浏览器；本轮 Docker 已退出，临时空目录已清理，历史隔离登记未改。最小结果和日志位于 `verification/runs/UI-BASELINE-20261029/implementation-01/`。

## 2026-10-29 用户追加环境恢复授权

用户明确“那应该怎么做，你来搞”，授权为完成本任务真实页面验收而处理 A207 既有运行环境。原预算不变：墙钟 unbounded、Goal 15,000,000 tokens、commit 0、full 0、子代理 0。允许的正常恢复路径仅为：核对登记、进程、端口、daemon 和资源归属；Docker API 无响应时正常重启 Docker Desktop；`./scripts/dev-down.sh --isolated` 停止登记应用；`python3 scripts/erp-isolated-runtime.py status` 复核；`python3 scripts/erp-isolated-runtime.py restore` 按精确登记恢复原容器名称/状态并默认保留新卷；随后标准 `./scripts/dev-up.sh` 启动普通本地开发环境。

不 factory reset Docker，不删除数据卷，不使用 `--purge-volumes`、全局 prune、强杀未知进程或手工删除状态登记；不恢复/清理其他历史任务资源。所有新增日志继续集中在原运行根，验收后只停止本轮启动的浏览器和应用服务，恢复前原容器状态以 A207 登记和实际核对为准。若资源身份不匹配或标准恢复失败，保留现场并报告，不绕过保护。

## 2026-10-29 用户授权重建及后续旧卷删除

用户进一步明确：“允许，完成环境重建，确认没有问题后不用保留 a207 数据卷和原始 postgresql 数据卷，再继续 ui 页面验收”。在原预算和门禁不变的前提下，允许以下两阶段路径：

1. 首轮重建：在本任务运行根创建一次性恢复脚本，只接受 runId `7463523f02fc4b7dbffcb2f2c59a71a4`，先验证 checksum、应用已停止、端口空闲、daemon/可执行文件身份及 A207 容器/网络/卷归属；已确认原始容器缺失后，允许仅刷新同一 daemon 的 socket inode，精确移除两个 A207 容器和专属网络，保留全部卷，将缺失原始容器事实写入恢复状态并转为 `restored`。首次执行在任何容器/网络删除前发现两容器于 2026-10-23 被重新启动、StartedAt 与原登记不同；因本授权本就要求退役这两个精确 ID 的容器，允许记录并刷新该时间戳，其他 ID、标签、镜像、挂载、端口、网络和停止状态校验不放松。随后用标准 `dev-up.sh` 和现有 `infra_jdy_postgres_data` 重建普通环境，验证 PostgreSQL/Redis 容器健康、后端健康/构建指纹和前端可访问。
2. 仅首轮全部通过后：标准 `dev-down.sh` 停止本轮应用和 Compose 服务；使用标准 `erp-isolated-runtime.py restore --purge-volumes` 仅删除两个 A207 专属卷；精确移除本轮重建且已停止的普通 Compose 容器，再删除用户授权的 `infra_jdy_postgres_data`。不删除其他卷。随后再次标准 `dev-up.sh` 创建全新 PostgreSQL 卷和环境，重新验证健康后执行 UI 路径。

禁止全局 prune、factory reset、按前缀模糊删除、操作其他历史容器/卷、手工删除状态文件。任一身份或健康门禁失败即停止，不进入旧卷删除。一次性恢复脚本及命令日志均位于本任务运行根，完成后精确移除脚本和生成的 Python 缓存，保留最小脱敏结果。

## 最终结果

任务完成。UI 合同 7/7、前端构建和真实销售订单双页面路径通过；浏览器 21 项检查及 `1366x768`、`1920x1080` 四张最终截图目视 PASS，业务单据写入 0。首轮旧库迁移及健康检查全部通过后，两个 A207 专属卷和原 PostgreSQL 卷按授权删除；全新环境启动和健康检查通过。A207 完全恢复后的登记未删除，归档为运行根 `a207-isolated-runtime-state.archived.json`；新 PostgreSQL 卷保留。最终标准 `dev-down.sh` 停止应用和容器，Docker Desktop 正常退出，临时脚本、失败截图和缓存清理 PASS。A128 和文档治理的已知失败保持原记录，不扩修；commit 1/1（用户最终明确授权）、full 0、子代理 0，本任务改动由本次本地提交保存，不 push/部署。

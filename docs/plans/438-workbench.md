# 事项 438 · F001 工作台阶段 A

从 687e3de9 开始，由 bonito 独立实施，墙钟不限，Goal 15,000,000 tokens，最多两次本地提交，并发代理 0、累计不限，full 0。仅限桌面工作台、左侧随手钉、租户 V31、访问声明、授权与离线检查。按本次老板决策以 ERP 现有单据口径和个人岗位入口取代 JDY 占位，不做全量选择抽屉。不改销售表单、打印、物料目录、历史迁移、冻结配置或共享交接快照。不启动 Docker、集成测试或 all，不访问活库、不推送部署。

本人登记并负责核销本工作树初始均不存在的 node_modules、frontend/node_modules、frontend/dist、backend/target 和 verification/runs/438/a（测试临时目录与日志）。阶段 B 再验真库与 2× 截图。

## 离线验收

- App.vue 接入独立工作台和个人钉选。最近打开仅留本次登录、当前账套的八项。每种交期、待审各列最多八单。销售额按本月初至账套今日的已审出库减退货、已知本位币不含税金额计算，缺汇率显示待核。仅在途调拨清单权限可看全厂在途数。
- 复核租户事务、路由、菜单与报表口径，排除未开放报价单和仅有差异或签收权的全厂统计。租户当前目标 V31。阶段 B 合并前序后需同步迁移序列、表数与 scripts/verify-db-per-tenant-slice1.py 的实测指纹。
- 最终 Node 1216/1216（3.96 秒，含 Vue 离线渲染），类型检查和构建通过（合计 19.56 秒，Vite 大包提示），UI 静态六文件无命中（0.21 秒），Maven 离线 test-compile 通过（9.71 秒）。Java 测试仅编译，未执行数据库、浏览器和业务验收。
- 已核销登记目录及伴生 tsbuildinfo、Spring Modulith javadoc.json，无 Python 缓存。单人墙钟估算开发约 6 分钟，测试约 1 分钟，环境与清理约 1 分钟，验收约 1 分钟。Goal 精确用量不可见，本地提交 1/2，代理与 full 均未使用。

## 阶段 B · 3699d601

前序合入后以 V30 为准。墙钟不限、Goal 1500 万、最多 6 次本地提交（含变基）、并发代理 0、累计不限、full 0。仅本分支与隔离单槽，禁触及原 5 容器、16 卷、历史迁移、推送和部署。本人负责核销 verification/runs/438/b、门禁自管 verification/runs/dbpt、两处 node_modules、dist、tsbuildinfo、target、Modulith javadoc，以及按 ID 登记的 PG16、Redis、匿名卷、Java 与同源前端进程、Chromium。仅在指定外部 qa438-visual 留两图及收据。

## 三审整改 · 6b806a7b

墙钟不限，Goal 1500 万，本次整改限 1 笔本地提交，并发代理 0，累计不限，full 0。保留更新日志，限定工作台、会话、V30、授权与相应测试和图谱。本人登记并核销 verification/runs/438/c、双端 node_modules、dist、tsbuildinfo、target 与 Modulith javadoc。仅离线静态、类型、构建与 test-compile。禁用 Docker、旧迁移变更、远程推送与部署，单槽真库及复拍留待后序。

## 二轮复审 · 9cc06207

墙钟不限，Goal 1500 万，仅追加一笔本地提交，并发代理 0，累计不限，full 0。收口请求账本、双授权校验、配置面板、交期与待办查询及相关测试。本人登记并核销 verification/runs/438/r2、双端 node_modules、dist、tsbuildinfo、target、Modulith javadoc。仅离线工程检查，禁止 Docker、历史迁移改动、推送与部署，真库与实拍待排期。

## R3 单槽收口 · 5e23d48a

墙钟不限，Goal 1500 万，变基保留原提交，最多 6 次新增本地提交，并发代理 0，累计不限，full 0。仅槽 2，修正 V30 还原表数、PG16 目录指纹与元数据，定向验收并复拍。不改历史迁移，不操作槽 1、正式实例、main、远端及部署。本人登记并核销 verification/runs/438/r3、门禁自管 verification/runs/dbpt、双端依赖、构建产物、同源服务及浏览器，临时 PG16 与 Redis、匿名卷以每组 run 标签及完整 ID 为准。指定 qa438-visual 仅更新三图和本轮收据。

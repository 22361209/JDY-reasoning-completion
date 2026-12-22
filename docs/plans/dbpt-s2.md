# DB-per-tenant 切片 2

墙钟不限，Goal 15000000 tokens，最多一次本地提交，并发 0，累计不限，full 0。限双通道、路由、业务解耦、PG16 隔离验证。保留旧迁移，不动活体、前端、部署、CI、备份工具、原生生命周期，不推送。本 worker 按 ID 回收新容器 erp-dbpt-s2-pg 及切片一验证器自建容器，负责新建 verification/runs/dbpt/s2 和 backend/target 的清理。

## 运行契约

- 维护账号在专用 PG16 迁移双 V1 后执行 scripts/dbpt/grant.sql。应用禁用自动 Flyway，平台 URL 为 jdbc:postgresql://主机:端口/erp_platform，使用 erp_platform_runtime。租户同集群，库名 erp_t_ 加 32 位小写十六进制，账号再加 _rt。环境提供 JDY_DB_PASSWORD 与 JDY_TENANT_CREDENTIAL_KEY，后者为 32 随机字节的标准 Base64。key_version 为 1，密文为 Base64(12 字节随机 IV 加 AES-GCM 密文及 128 位标签)，AAD 为 database_id 标准小写 UUID 的 UTF-8 字节。无密钥轮换编排。
- 绑定前写入 tenant_runtime_state 单例和平台授权、凭据。登录需显式选择 READY 账套。切换、恢复及轮换前排空并递增 route_version。租约和驱逐在单 JVM 内，多个实例需要另行协调。业务初始化和锁以业务库为准，提交后更新平台镜像。员工授权变更先在平台审计并提交，再写业务审计。第二步失败不会回滚第一步，切片 3 需补对账重试。
- 新基线去除 3 行示例余额、6 条模板历史抬头和期间，保留主数据。运行账号仅获清单内表的 TRUNCATE 权限，重置不清编号、主数据或审计。当前建库、备份列表、备份和恢复请求返回 501。

## 切片 3

1. 将 AccountSetModernizationTest、BomHardeningTest、ErpTestRebuildTest、OutsourcingHardeningTest、OutsourcingUpgradeIT、ReportConsistencyTest、SpecConsistencyTest 迁到独立 PG16 数据库夹具、强类型注入和显式授权。旧建 schema 调用暂以测试中止标记，旧往来链及建 schema 故障测试随废弃 API 调整。旧套件仅编译，未作业务通过结论。
2. 前端 DTO 隐去数据库、存储前缀等内部字段，补任务态与按账套分配角色。同步修改 erp-backup.py、Compose 和 CI，安全注入凭据并初始化首位管理员。切片 4 前保留旧迁移。
3. 编排 CREATE DATABASE、迁移、pg_dump、pg_restore、身份复核和故障恢复。恢复后须执行 AccountSetMaintenanceService.reconcileAfterRestore 使暂存导入批次过期并重算采购计划预占，再允许访问。

## 定向验收

Java 21 离线 test-compile 3.830 秒，ArchitectureTest 3 项 1.730 秒。python3 -B scripts/verify-db-per-tenant-slice2.py 13.872 秒，其中 DbPerTenantIsolationTest 1 项 4.149 秒。验证同码取号、库存、BOM、委外、转账、期初和初始化、五处姓名回显（销售四表由 SQL 预置快照）、审计、权限差异与撤权、错库及状态拒绝、排空后连接归零。切片 1 结构与种子对照 19.771 秒通过。无前端、Redis 或全业务回归。隔离容器按 ID 清除，原四容器 ID 不变且健康，构建和临时目录已清理。
单人估算开发 14 分钟、测试 3 分钟、环境与旧脚本 2 分钟、验收 2 分钟。提交 1/1，代理 0，full 0，Goal 实耗不可见。

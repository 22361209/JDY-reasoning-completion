# DB-per-tenant 切片 1

墙钟不限，Goal 15000000 tokens，最多 1 次本地提交，并发代理 0，累计不限，full 0。仅双基线、角色与隔离验收。不改旧迁移、路由、历史数据、活体服务，不推送部署。
本 worker 负责 verification/runs/dbpt/s1、全新 backend/target 和临时 erp-dbpt-s1-pg（55439、tmpfs、随机凭据），按创建 ID 回收并复核。

## 使用与边界

在仓库根目录用 Java 21、离线 Maven wrapper 缓存、Python 3.10+、本机 Docker postgres:16 运行 `python3 scripts/verify-db-per-tenant-slice1.py`。需要空闲 127.0.0.1:55439 和容器名 erp-dbpt-s1-pg。a、b、temp 分别使用重复 32 位 a、b、c，以覆盖正式命名约束。仅在隔离实例由 postgres 克隆 legacy_ref，两个 *-delta.sql 是对照库白名单，严禁用于实际迁移。种子按业务键解析随机 UUID 引用，忽略自动生成的行 ID 和创建更新时间值，核对空值与序列位置。

运维模板位于 scripts/dbpt。仅适用于全新专用 PG16 集群，用 psql -X -v db=目标库 -f 文件执行。通过安全环境注入每次独立随机 DBPT_SECRET，用后清除。使用受保护的连接，禁止记录带口令的 SQL。

1. 集群管理员连 postgres 执行 bootstrap.sql 一次。会撤 postgres、template1 的 PUBLIC 权限，其他既有数据库如存在须独立收回 PUBLIC CONNECT。
2. erp_maintenance 连 postgres 执行 create.sql，指定 erp_platform 或 erp_t_ 加 32 位小写十六进制。新库先禁止连接再撤 PUBLIC。运行角色默认没有目标库权限。
3. 同一维护账号连目标库，用 Flyway 仅加载 db/platform/migration 或 db/tenant/migration，成功后执行 grant.sql。未来由该账号在 public 建表和序列才继承授权。迁移历史禁止运行账号访问。
4. 销毁前确认归档、排空连接。维护账号连 postgres 执行 drop.sql，先禁登录、撤连接，再删账套库和角色。建删库不能事务回滚，失败须按实际阶段核查，禁止盲重试。

## 切片 2 交接

- 旧链 V1 至 V133 缺号 90、91，含 Java V124 共 131 项。双 V1 取自 PG16 catalog 与 pg_dump。平台删默认用户、测试账套、关联及 finance.settle、finance.report.view（4 条授权），保留 finance.cash_transfer.audit、3 角色、78 权限目录、128 授权、12 设置。编号排除清单为空，原库只有 outsourcingMaterialReturn 和 outsourcingPoolScrap。
- 平台保留旧 role_code 和初始化、库存锁字段供过渡。账套授权以 role_id 为准，业务状态以 tenant_runtime_state 为准。建账时写入单例并校验库、账号与登记身份。仅 READY 可路由，删除保留登记行。密文加解密、首次管理员创建和路由尚未接入。
- 业务移除 12 表、11 条外键、旧同步函数。document_number_sequence、inv_stock_balance、inv_stock_opening、inv_stock_txn 全删 account_set_id，去除五个流水索引的账套前缀，编号按类型、余额和期初按产品仓库唯一。导入和审计仍保留账套标识。四销售单及筛选预设加 created_by_name，BOM 和期初加 updated_by_name。
- 按要求保留旧业务种子，含示例主数据、库存余额及测试账套打印文案。正式新账套启用前须决定如何处理示例内容。Java 休眠路径未清理，旧配置继续走原迁移。

## 验收

PG 16.14 最终隔离运行 20.170 秒，345 / 2646 条结构记录与种子一致。非超管建删库、建删角色、迁移授权通过，创建者自动取得 ADMIN，未取得 INHERIT 和 SET，public 属 pg_database_owner。实测错误密码、跨库、DDL、迁移历史写入被拒，未来 DML、序列、身份保护和活动任务互斥符合预期。Java 21 离线 test-compile 2.964 秒。已按 ID 销毁容器并清除构建与临时文件，原有容器 ID 未变且健康。未做应用业务回归。单人约 6 分钟，开发约 3 分钟，测试、环境与旧脚本核查、验收各约 1 分钟。提交 1/1，full 0，代理 0，Goal 实耗不可见。

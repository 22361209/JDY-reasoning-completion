# DBPT 聚焦复审修复

墙钟不限，Goal 15000000 tokens，最多本地提交 1，并发 0，累计不限，full 0。仅处理派工九项及负向回归，不动 main、旧迁移、既有容器和卷，不推送部署。本人登记并回收 verification/runs/dbpt/review770、backend/target、新建 PG16 与 Redis 及验证进程。

## 九项映射

|编号|变更与验证入口|
|---|---|
|P0-1|UserManagementController、AccountGrantRoleService、RolePermissionController 校验平台和目标权限上限，限制自改、管理员角色、已分配角色编辑、重置密码和解锁。DbPerTenantIsolationTest.delegation 校验 403。|
|P0-2|AccountLifecycle 对目标授权，AccountSetController 与 AccountSetManagementService 限制全局列表、建账、任务和备份，CurrentSessionService 过滤代理管理员可切换账套。delegation 包含普通授权但无管理权及无授权目标。保留登录前公开的 READY 编码和名称。|
|P1-1|TenantDataSourceRegistry 单条 SQL 排空、轮换路由、删作用域。授权和角色写事务轮换用户代际并删作用域。CurrentSessionService 核对双令牌、代际、账套和路由，切换时带旧作用域条件更新。expiry 在改角色、撤权重授、停启和旧作用域下重放请求。|
|P1-2|DocumentLockService 写入并核验 holder_generation，恢复核验后 AccountSetMaintenanceService 清锁。expiry 与 AccountSetModernizationTest.nativeLifecycle 核对旧锁和恢复库。|
|P1-3|授权只对 READY 做差异更新，隐藏默认授权占用唯一索引时保留原标记，用户默认指针记录新选择。expiry 对比停用、归档授权整行并复启。|
|P1-4|单实例启动和平台 ADMIN 的 POST /api/system/account-sets/jobs/takeover 跳过本进程已登记任务，遗留任务转 NEEDS_MANUAL_REVIEW 并同事务审计，不重放或删库。interruptedJobsReleaseUniqueSlot 验证活动索引与审计。|
|P1-5|BackupFile 绑定目录身份和权限，Linux 走 SecureDirectoryStream，macOS JDK 缺少该支持，增加 JNA 5.17.0 调用 Darwin openat。MaintenanceChannel 通过管道读写已打开文件并强制落盘，恢复同句柄核摘要。BackupFileTest 覆盖目录替换与符号链接。|
|P2-1|ArchitectureTest 精确列出基础设施类，只有 AccountLifecycle 可以依赖 MaintenanceChannel。|
|P2-2|slice3a 跑测前清除旧测试 XML，按独立 17 套名单逐份验证。|

## 切片 4 退役旧迁移影响清单

- 已核旧目录 130 个 SQL（V1–V133 缺 90、91，124 为 Java）与 backend/src/main/java/db/migration/V124__secure_user_passwords.java，共 131 步。保留原文件与密码转换语义，退役前冻结独立旧链和升级恢复样本。
- scripts/verify-db-per-tenant-slice1.py 依赖 legacy_ref、131/133/JDBC 124 断言、scripts/dbpt/DbptFlyway.java 旧路径和两个 delta 对照。先替换对照源，保留结构、种子、权限和隔离断言。slice2/3a 复用其建库函数。
- OutsourcingUpgradeIT 依赖 Flyway 默认路径和 V131→132→133。替换升级夹具后同步核 scripts/backend-test.sh、slice3a 的 upgrade 库、环境变量、套件清单和 CI。scripts/erp-backup.py 按平台/租户独立清单核验，仍须复演恢复。
- 排查 scripts/a119-architecture-inventory.mjs、helpers/current-migration-head.mjs、helpers/legacy-backup-material-return-compatibility.mjs（V126–131）、helpers/regression-preflight.mjs、helpers/regression-child-process-guard.mjs 和 regression-child-process-guard-contract.mjs 的旧路径与指纹。历史验收和 tools/a224-* 保持冻结。清理构建输出后检查打包产物。双 V1 变更面向全新库，既有 V1 库须另行设计升级和校验和衔接。

## 本地验收

- Java 21，隔离 PG16.14 和 Redis 7。slice1 20.391 秒（345/2647 对象、种子和授权通过）。首轮全量 113.05 秒发现锁 SQL 和 macOS 目录句柄问题，修复后定向 7/7（20.969 秒）。slice3a 调用无参数 backend-test.sh 114.35 秒通过。追加响应过滤、双路径重放及索引冲突断言后，最终 114.42 秒，Maven 105 秒，17 套 XML 149/149，失败、错误、跳过均无。含 ArchitectureTest 3 项、平台初始化和默认账号检查。
- 401/403 为真实数据库、模拟请求上下文调用服务和控制器的状态异常断言。未做浏览器、Linux 备份路径或存量部署验证。无前端改动。新增代码口令和私钥模式静查无命中，运行路径无旧开发口令。双基线空白与 diff 检查按提交树核对。
- 共 9 个临时容器按 ID 删除，docker ps -a 仅余原有 5 个，原四个 ERP 容器 ID 不变且健康。已清任务根、脚本临时文件及 backend/target。开发、测试、环境及旧脚本、验收估计分别 6、6、1、1 分钟，部分并行。Goal 实耗不可见，提交 1/1，代理及旧 full 均无。建议进入切片 4 准备，旧链退役前先替换上述依赖并独立复审。

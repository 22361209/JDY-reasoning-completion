# DBPT 交叉审查修复

时间不限，Goal 15000000 tokens，最多 1 次本地提交，并发子代理 0，累计不限，full 0。仅工作分支，禁止推送、部署和操作活库。当前执行者负责 verification/runs/dbpt-xrev/local 下日志和隔离 PG16、Redis 的登记、销毁和复查。

## 阶段 A · 2026-12-22

基线 97cbdd07，分支 22361209/erp-db-per-tenant。以下按交叉审查编号追踪。

| 项 | 变更及证据入口 |
| --- | --- |
| P0-1 | useShellSession、App、TenantContextInterceptor 为同源业务请求绑定账套，路由使用同一份会话账套快照。浏览器租户写请求缺头或错头拒绝，专用 409 响应头触发刷新。storage、focus 使旧页签失效。 |
| K1 / K2 | MaintenanceChannel、AccountLifecycle 在启动期验证独立运维凭据、迁移及平台运行连接，只有显式 test 可跳过缺账号。project-gates 在 slice3a 前运行 slice1。 |
| T1 / T11 | LoginPage、useAuthForms 空白登录，按可用列表回填。仅缓存账号及账套，读取即清除旧密码。 |
| T2 / T3 | 平台 V1、slice1 种子摘要、审批及生成范围统一资金管理。application.yml 与 ResponseStatusExceptionHandler 脱敏 404、500。 |
| T4 / T5 | App 切换前等待释锁。AccountSetManagementService 排空后、恢复 READY 前核对库身份并清锁，CurrentSessionService 校验锁持有人授权会话范围。SalesOutAppService 红冲保存制单人 ID 与显示名。 |
| T6 | AccountLifecycle 写账套及用户快照，系统执行保留空用户字段。OperationLogListQueryAdapter 纳入有账套 ID 的平台记录，ListStubController 新入口复用原列表权限与查询。 |
| T7 / T8 | SystemShellController、PermissionGuardInterceptor、App、账套设置页分离平台 ADMIN 和当前账套权限。备份必带目标，重试复用请求号，轮询 10 分钟上限、单请求 30 秒。终态和 403/404 清任务，登出及 401 静默清页签和任务。 |
| T9 / T10 | 用户管理禁用旧角色提示、重新勾选使用当前默认角色，拒绝空授权。账套不存在 404，活动任务或非法状态 409。 |
| P2 组 1 / 2 | ArchitectureTest 禁止业务直连。BackupFileTest 在 Darwin 实测独占创建、只读、目录替换、链接、权限、属主比对和关闭后访问。属主反例模拟 Java 用户名不符，不更改系统属主。 |
| P2 组 3 | AccountLifecycle 登记任务临时路径、复核附件清单和摘要、固定目录原子改名、中断清理与异常状态标记。仅清理可核对的本目录任务制品。MaintenanceChannel 限制 stderr 采集并等待传输结束。首次同步建账，单引导用户且仅引导失败时重启用 FIRST_序号 重试，保留旧现场。 |
| P2 组 4 | OpeningStockService 空姓名回退、系统默认值和健康响应去测试编码、迁移失败与正式用途文案、打印制单人、日志副标题、撤除隐藏快捷入口及交付例外。 |

隔离验证使用脚本自管的 verification/runs/dbpt 及其 s3a 子目录，PG16、Redis 均为一次性实例。slice1 双基线平台 364、租户 2647 对象及种子通过。slice3a 115.69 秒，内含 backend-test.sh 18 类 159/159，Spring MockMvc DbPerTenantHttpSecurityTest 8/8、BackupFileTest 2/2。独立恢复演练 11.006 秒，平台 18 表、租户 89 表含 1 附件（含迁移历史表）。Python 88/88 用时 1.092 秒，Node 510/510 用时 3.224 秒，含 UI 基线及模拟会话事件。Compose config 1 正 4 反 0.319 秒。vue-tsc 与 Vite 6.128 秒，有大包提示。范围再生成一致，合同、交付、策略通过。未在真实浏览器多窗口或活库演练，未模拟系统掉电。旧夹具补请求头，B 的平台、租户编码统一为 BB，保留越权及身份拒绝断言。开发约 0.13 人时、测试约 0.05、环境与旧脚本约 0.02、复核约 0.03（估算，部分交叠）。无子代理、full 0，本地提交 1/1，Goal 实耗不可见。现行文档 289 份通过，历史缺链 2236、退役引用 1。任务目录、构建产物及临时依赖已清除，隔离容器销毁，原四容器健康。

## 阶段 B · 待单独授权，当前未执行

1. 确认本地 main 干净且仍在 97cbdd07，核对目标提交及差异，在 main 所在工作树执行 `git merge --ff-only 22361209/erp-db-per-tenant`。如分叉先停止复核。不要推送。
2. 核对现有 Compose 项目、镜像和卷身份，备份平台、各租户及附件并验证可恢复，保留原镜像及安全配置。停止入口和写入，确认任务排空。保留原数据库、卷、运维与运行凭据、租户加密密钥。不得重新初始化。
3. 新空库使用新 V1。已应用本次旧 V1 的平台库不能只改目录行，否则 Flyway 会因校验和变化拒绝启动。先确认连接 erp_platform，只有这一处种子差异且原历史为成功的 V1__platform_baseline.sql。用获授权的迁移身份在事务内锁定并核对以下两行，每项必须恰好一行，否则回滚。校验和按 Flyway 11.7.2 UTF-8 逐行 CRC32 计算，操作前应再对照目标镜像。禁止对未知差异批量 repair。

```sql
BEGIN;
DO $$
DECLARE affected integer;
BEGIN
  IF current_database() <> 'erp_platform' THEN RAISE EXCEPTION '平台库不匹配'; END IF;
  UPDATE public.sys_permission_catalog SET module_name='资金管理'
    WHERE permission_code='finance.cash_transfer.audit' AND module_name='应收应付';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION '目录旧值不匹配'; END IF;
  UPDATE public.flyway_schema_history SET checksum=1140202005
    WHERE version='1' AND script='V1__platform_baseline.sql' AND success AND checksum=-110861492;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION '平台基线不匹配'; END IF;
END; $$;
COMMIT;
```

4. 在原项目按授权重建更新本机后端、前端，保持 PostgreSQL、Redis 与卷不变。核对四容器健康、平台迁移校验、READY 状态、角色目录、审计、双标签页旧写 409 和备份。失败时保持入口关闭，配对回滚镜像与平台元数据，核实后再开放。租户 V1 不变。

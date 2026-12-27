# 云端预发隔离模板

只用于专属 Linux 预发主机和本机默认 daemon。先核实主机身份、空闲端口、卷与网络归属。项目固定 bld-staging，网络 isolated / edge 和 pg、cache、private 卷均带项目名前缀，无外部卷。PG、Redis、PgBouncer、后端都不发布端口。仅前端监听 127.0.0.1:28088，接独立 HTTPS 域名，外层代理清理转发头，禁止生产 Cookie 共享。出站由主机防火墙限制，禁连生产网段。只用合成数据。

## 准备和阻断

1. 在根文件系统建立 /srv/bld-staging/hot 和 /srv/bld-staging/cold 两个普通专用目录，属主 10001:10001、0700，不接受符号链接、绑定挂载和嵌套生产路径。另行检查历史文件、硬链接与宿主挂载归属。不要预建同名卷。已有卷只允许核实为本预发项目后复用。
2. 在干净的进程环境注入 STAGE_DB=erp_staging、STAGE_HOT、STAGE_COLD 和 STAGE_BACKUP 绝对路径。STAGE_BACKUP 固定 /srv/bld-staging/backup，单独挂到 /var/lib/bld/backup，与质量私有卷分离。离线预检允许此目录尚不存在，--up 在全部路径校验通过后创建并复查 10001:10001 和 0700。建议由受信运维提前建立，已有目录权限不符则拒绝启动，不自动接管。Redis 使用 256 MiB 上限和 noeviction，健康检查通过后再启动后端。STAGE_INIT、STAGE_MAINT、STAGE_DB_PASSWORD、STAGE_LOOKUP、STAGE_TENANT_KEY、STAGE_INQUIRY_KEY、STAGE_PREVIEW_KEY 各用独立随机 32 字节标准 Base64，保留末尾等号。首次建账时可额外注入 stage_ 开头的 STAGE_ADMIN 和同标准 STAGE_ADMIN_PASSWORD，首次登录后删除这两项并重建应用。密码由秘密管理系统提供，不入仓、不写进命令历史。
3. 由受信运维端提供只读权限 0600 的 JSON 清单。databases 为生产库名数组，至少包括 erp_platform。roots 为所有生产数据、备份、冷热媒体与私有文件的规范绝对路径数组。sha256 为所有生产密码及密钥原文 UTF-8 无换行的 SHA-256 小写十六进制摘要数组，至少六项，含初始化、运维、运行时、租户和两个预览密钥，若有管理员密码等也须覆盖。清单过期、缺项或来源不明必须停止。脚本无法自行确认外部清单的真实性或发现宿主卷历史。
4. 运行 `./staging-preflight.sh /受控路径/inventory.json` 只做离线校验。未来单独获准后唯一启动入口为同命令追加 `--up`，校验完成后以固定 project、文件、默认本地 context 和清理后的环境启动。直接调用 Compose 会绕过预检。禁止拷贝生产 .env、转接网络或复用密码。首次初始化失败保留现场，核清身份后处理，不能自动清卷。

## 为什么有一个别名

TenantDataSourceRegistry 和 MaintenanceChannel 要求 JDBC 末尾为 /erp_platform，AccountLifecycle 启动时也使用这个逻辑名。预发 PG16 直接创建 erp_staging。仅预发内网 stage-alias:6432 将逻辑名映射到该物理库，postgres 与动态租户库原名透传。沿用应用固定角色名，在完全独立的实例生成新密码。PgBouncer 使用会话池和 SCRAM，查密角色只允许读运维、平台运行及租户运行角色的认证信息。用户文件只在 tmpfs。镜像需支持 auth_dbname。

正式接管前必须在获准的隔离环境核对物理库 current_database()、网段、系统标识、SCRAM 登录、平台与租户 Flyway、创建和删除测试账套、连接释放、备份恢复、Redis 会话、上传与权限。模板未验证真容器，尤其注意会话池保留空闲连接对账套生命周期的影响。任何一项不通过均不得改接生产库。冷热挂载仅预留，当前后端不会自动利用。

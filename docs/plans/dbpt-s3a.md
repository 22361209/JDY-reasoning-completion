# DB-per-tenant 切片 3A
墙钟不限，Goal 15000000 tokens，最多一次本地提交，并发 0，累计不限，full 0。限后端生命周期、脚本和隔离 PG16 验证，不改前端、旧迁移、main，不推送、不操作活体。本人负责登记回收 verification/runs/dbpt/s3a、backend/target、验证器新建隔离容器及 erp-dbpt-s3a-pg（按 ID）。

资源登记补充：本 worker 负责 s3a 内 npm 依赖与日志、演练临时 PG16 目标 erp-dbpt-s3a-restore 和隔离 Redis erp-dbpt-s3a-redis，按创建返回 ID 销毁。仅使用测试实例，不复用开发服务。

## 3B 接口

同源 JSON，携带会话 cookie。除登录、公开选项外需登录。管理及维护要求 `system.account_set.manage`；平台操作校验平台角色，备份、恢复、归档、删除还复核目标账套授权。无权限返回 403，会话失效返回 401，状态或任务冲突返回 409。后台任务失败从任务响应读取，不能仅看 HTTP 200。所有 ID 用字符串 UUID，时间用 ISO 格式，期间用 YYYY-MM。不要提交或展示库名、schema、存储前缀、运行凭据。

- GET `/api/system/account-sets` 未登录返回 `{accountSets:[{code,name}]}`。POST `/api/system/login` 传 `{username,password,accountSetCode}`，必须选 READY。响应同 GET `/api/system/session`，含 authenticated、user（username/name/role/roleCode/permissionCodes）、tenant（id/code/name/environment/initialized）、period（accounting/business）、security。POST `/api/system/logout` 退出。
- 以下相对 `/api/system/account-sets`。登录后 GET 根路径返回 `{current,accountSets}`，仅已授权可用项。GET /manage 同形，包含维护中及停用项。账套字段为 id/code/name/environment/status/accountingPeriod/businessPeriod/enabled/initialized/openingState/canInitialize/cannotInitializeReason，管理列表另有 disabledReason。GET /current 返回 `{current}`。POST /current 传 `{accountSetCode}`，收到 current 后刷新会话、权限和业务数据，丢弃旧导入批次与选中行。
- POST 根路径传 `{requestId,name,code?,environment?,accountingPeriod?,businessPeriod?}`，code 缺省自动生成，显式编码 2–40 位大写字母、数字、下划线或短横线。环境默认正式，期间默认当月。建账状态 PROVISIONING → MIGRATING → READY 或 FAILED。独立库 V1 已含两条委外规则，其他编号由业务按需创建。创建者按平台管理角色授权。用户分配沿用 PUT `/api/system/managed-users/{username}/account-sets` 的 accountSetCodes 数组、defaultAccountSetCode。新授权沿用用户平台角色，当前请求体不支持逐账套指定不同角色。
- PATCH /{code}/enabled 传 `{enabled,reason}`，同步返回 ok/accountSets/message。不能停用当前账套。停用先 DRAINING，撤销持久会话并等租约释放，随后 DISABLED。归档和删除都要求先切到另一账套。POST /maintenance 传 `{requestId,action,expectedAccountSetId,confirmCode}`，action 取 ARCHIVE 或 DELETE，输入目标编码复核。READY 归档前生成并验证备份，只有 ARCHIVED 可删除。保留 DELETED 记录、备份和平台审计。
- GET/PUT `/api/system/backup-location` 读写 `{directory}`，目录须已存在、归服务进程所有、绝对路径、0700、无符号链接。GET /current/backups 返回 `{backups:[{backupName,sizeBytes,sha256,createdAt,restoredAt}]}`。POST /current/backups 传 `{requestId}`。POST /current/backups/{backupName}/restore 传 `{requestId,expectedAccountSetId}`。原库或快照存在期初锁或正式库存时拒绝覆盖。恢复排空后会话失效，重新登录再查任务。校验和切换失败时原库保留，排空后的失败可能保持 DISABLED，需运维核查。
- 以上建账、备份、恢复、归档、删除统一返回任务。每次操作生成一次 crypto.randomUUID() 作为 requestId，重试原样发送。GET /jobs/{jobId} 仅发起人可查，返回 jobId/accountSetId/jobType/phase/status/errorSummary/updatedAt。建议间隔 1–2 秒查询，PENDING/RUNNING/RETRYING 等待，SUCCEEDED 刷新列表，FAILED/CANCELLED 停止。phase 为 COMPENSATED 表示已回收可证明为空的新库，NEEDS_MANUAL_REVIEW 时勿自行重试删除。不显示后台异常、库名或路径。
- POST /current/initialize 传 `{clearBusinessData,expectedAccountSetId}`。GET /current/inventory-activation 读取，POST 同路径传 `{expectedAccountSetId}` 锁期初，响应 accountSetId/accountSetCode/state/lockedAt/lockReason。POST /current/repair-locked-initialization 同参数，保留锁并补齐状态。期初 OPEN 或 LOCKED。初始化和修复成功后刷新 current。

## 3B 双账套真浏览器

仅在新的单机隔离环境运行。以下为仓库根目录 Bash 启动示例，3A 未启动页面。需要 Docker Compose、可构建前后端镜像的依赖缓存或网络。保留同一终端，避免将凭据写入版本库、终端日志或截图。每次使用新项目和新卷，不能直接对已有 infra 项目执行 up/down。

```bash
set -eu
umask 077
export JDY_INIT_DB_PASSWORD="$(openssl rand -hex 32)"
export JDY_MAINTENANCE_DB_PASSWORD="$(openssl rand -hex 32)"
export JDY_DB_PASSWORD="$(openssl rand -hex 32)"
export JDY_TENANT_CREDENTIAL_KEY="$(openssl rand -base64 32)"
export JDY_BOOTSTRAP_ADMIN="owner_$(openssl rand -hex 6)"
export JDY_BOOTSTRAP_PASSWORD="$(openssl rand -hex 32)"
project="dbpt3b-$(openssl rand -hex 6)"
work="$PWD/verification/runs/dbpt/$project"
mkdir -p "$work"
sed -e '/^    container_name:/d' -e 's/127.0.0.1:5432:5432/127.0.0.1:55451:5432/' \
  -e 's/127.0.0.1:6379:6379/127.0.0.1:56451:6379/' \
  -e 's/127.0.0.1:8080:8080/127.0.0.1:58081:8080/' \
  -e 's/127.0.0.1:5173:5173/127.0.0.1:55173:5173/' \
  infra/docker-compose.yml > "$work/compose.yml"
dc=(docker compose --project-directory "$PWD/infra" -p "$project" -f "$work/compose.yml" --profile apps)
"${dc[@]}" config --quiet
"${dc[@]}" up --build -d --wait
"${dc[@]}" ps -q
"${dc[@]}" exec -T backend mkdir -m 700 /workspace/backups
```

在 http://127.0.0.1:55173 登录测试管理员，选 FIRST。自动化直接读环境变量输入。首次建账完成后在管理页创建 SECOND，等任务成功。旧页面尚未适配时，在已登录同源页面控制台运行以下请求。

```js
const root = '/api/system/account-sets'
const task = await fetch(root, {method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({requestId:crypto.randomUUID(),name:'第二账套',code:'SECOND'})}).then(r=>r.json())
await fetch(root+'/jobs/'+task.jobId).then(r=>r.json())
```

切换 FIRST 和 SECOND 核对同一编号互不影响、权限及导入确认刷新。设置备份目录 /workspace/backups，演练只操作新测试数据。验收后记录本项目容器和卷身份，确认一致后仅执行 `"${dc[@]}" down -v`，核实无残留再删除该 compose.yml 和空目录，退出临时终端。临时备份也随容器销毁。

## 运维边界

- 使用独立 PG16 集群、单应用进程，运维账号 erp_maintenance，平台运行账号 erp_platform_runtime。初始化挂载 scripts/dbpt/init.sh；配置缺失不允许使用默认弱口令。非容器后端需在 PATH 安装 PG16 的 pg_dump 和 pg_restore。密钥须是标准 Base64 的 32 个随机字节，正式环境应独立保管，重启复用。管理员初始化只作用于空平台，完成后撤出初始化凭据。平台库迁移到 V2，租户仍用 V1。切片一对照程序固定平台 V1，旧迁移保留。
- 员工关联的审计以平台记录 ID 幂等投递，库存锁以账套为准，每 30 秒逐库补偿。进程被强制中断时须按任务 payload、平台路由和库内身份人工复核未终结任务。切换保留旧库和角色，回滚和退役须另行安排。外部备份只包含单库及内嵌附件，恢复演练要求不同集群和同名新库，集群角色、授权、Redis、凭据密钥与回滚操作需另行管理。
- Java 21 下先 `source scripts/java-env.sh; ensure_project_java`。已有 Maven 依赖时运行 `python3 -B scripts/verify-db-per-tenant-slice3a.py`，内部调用 scripts/backend-test.sh，使用 55441/55442 隔离 PG16 和 Redis。追加 --drill 单独执行平台与账套跨集群备份演练。不得与同端口任务并行。生产应用不依赖 Docker CLI。

## 3A 本机验收

- PG16 与 Redis 隔离运行 113.07 秒，Surefire XML 16 套 147 项，零失败、错误、跳过。包含空白平台管理员初始化及登录脱敏、错库与停用排空、空库注入迁移失败补偿、单库升级隔离、双库物料与库存、锁定恢复拒绝、源状态行未写、切库、审计幂等、归档删除与 Redis 相邻前缀保留。保留旧 V124 与 V1–V133 路径，历史升级在独立 upgrade 库执行，旧 schema 别名与往来链用例改由错库拒绝、跨库与零往来表验证覆盖。
- 修正空库调度抢跑、失败日志缺少原因、旧夹具依赖 RAW 分类及供应商唯一行、恢复请求持有自身租约等问题。切片一 PG16 19.180 秒，平台 345 与账套 2646 个对象及种子对照通过。跨集群演练 13.935 秒，平台 18 表、账套 89 表及 1 个附件通过备份、校验和新库恢复。
- Python 88 项 0.713 秒，Node 505 项 3.236 秒，后者使用临时 typescript、vue、playwright-core 1.62.1 和 --experimental-vm-modules。Compose config 完整环境通过，四个口令或密钥分别置空均拒绝，共 0.367 秒。未运行容器应用镜像构建、远端 CI、浏览器或部署。当前执行路径及新增内容静查未发现旧开发口令或硬编码密钥，docs 和 tools 中 14 份既有历史证据仍含旧口令字面量，未改写。
- 按 ID 清除临时 PG16 和 Redis，原四个 JDY 容器 ID 不变且健康。本轮生成的 target、临时依赖、日志与备份已回收。单人分项估算开发 14 分钟、测试 7 分钟、环境和旧脚本 3 分钟、验收 2 分钟，提交 1/1，代理 0，full 0，Goal 实耗不可见。下一步只在独立环境做 3B 联调。

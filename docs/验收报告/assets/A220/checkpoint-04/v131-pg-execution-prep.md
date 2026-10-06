# A220 V131 真实 PG 合同执行窄准备

结论：复用现有独立入口 `node scripts/legacy-backup-material-return-pg-contract.mjs`，从仓库根目录启动；**不要加进 manifest 或塞进 standard suite，不启动/重建 A207，不重启现有 8080/5173。** 必须先由 root 证明显式 Docker 容器 ID 与固定宿主 5432/6379 对应同一组现有 A207 实例，再用干净、显式环境启动一次。脚本自建的是本轮唯一测试数据库与临时后端，不是新的 PG/Redis 容器环境。

本报告仅读代码、A215/A219 公开旧 intent/result/安全投影；未读或打印 A207 私有状态、凭据或恢复文件，未执行 tests/API/DB/docker/服务、未创建环境、未改 repo。当前源码的独立 review 和 offline 22 组结果由 root/另一审查者处理，本报告不重复其审查。

## 可复用的已执行入口事实

- A215：`verification/a215/legacy-pg-01/intent.json` 与 `docs/验收报告/assets/A215/contracts/legacy-pg.json`。原 run `34ca817fcf2b`，27 项、真实 PG、退出 0、清理成立；wrapper 固定入口/helper/V129 pins，前后相等。旧结果仍在 `verification/a209-r5/contract-34ca817fcf2b/result.json`。这说明沿用 a209-r5 输出目录不代表重用旧执行。
- A219：`verification/a219/legacy-pg-01/intent.json`、`docs/验收报告/assets/A219/checkpoint-01/legacy-backup-summary.json`；原 run `6e29ed82878d`，29 项；原明确时间是 2026-10-05T08:05:30.409Z—08:07:31.120Z。V129/V130 正反向、两备份修复/原 90 表保护/回执重复/回滚全部通过，DB/Redis/进程收尾均闭合。原结果在 `verification/a209-r5/contract-6e29ed82878d/result.json`。
- 两个公开 intent 记录相同历史容器 ID：PG `fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805`；Redis `27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189`。只作身份来源，**不将旧 ID 记录当作当前活体证明**。
- A219 intent 只有 containers/sourceSha/startedAt，A215 intent 只有 containerIds/pins/startedAt；两者没有完整 command/env。因此不能声称已取得可直接重放的原 wrapper 或完整环境。具体入口由当前脚本源码确认；凭据绝不从公开旧结果猜取。

## 代码要求的精确输入与连接路径

| 输入/路径 | 当前合同 |
| --- | --- |
| cwd/argv | 仓库根目录 `/Users/linzhenyue/Projects/JDY 推理补完`，argv `["node", "scripts/legacy-backup-material-return-pg-contract.mjs"]`；`:661` 严格检查 cwd。 |
| 显式 opt-in | `JDY_LEGACY_BACKUP_TEST_ISOLATED=true`，`:662`；这是 root 验证既有 A207 后的声明，不会替 root 验证身份。 |
| Docker 目标 | `JDY_POSTGRES_CONTAINER`、`JDY_REDIS_CONTAINER`，用 freshly verified 完整容器 ID，`:20–21,664–665` 只检查字符串格式。不要依赖同名容器自动等于正确实例。 |
| 数据库角色 | `JDY_DATABASE_USER=jdy`，`:663` 限定；兼容 CLI `scripts/legacy-backup-material-return-compatibility.mjs:75–80` 也固定 jdy。 |
| 数据库凭据 | 由 root 的既有受控机制注入 `JDY_DATABASE_PASSWORD`，不写命令正文、intent、日志或报告；不把脚本 fallback 当作验证过的当前凭据。 |
| 工具环境 | 固定可信 Node/PATH、项目 Java 21/JAVA_HOME、必要 locale/temp/home。`backend-test.sh:7–17` 只选 Java 并执行 Maven，不改写 JDBC 连接。 |
| 历史迁移 | `pg-contract:104–111` 的 Maven `flyway.url` **硬编码宿主 `127.0.0.1:5432/<本run数据库>`**，迁移到123；不能用 container env 改写宿主端口。 |
| 当前迁移启动 | `:136–145` 设 `JDY_DB_URL=127.0.0.1:5432/<本run数据库>`、Redis `127.0.0.1:6379`、本run唯一 session/password-reset 前缀及延期清理。 |
| SQL/清理 | `:76–89,208–249` 通过指定容器的 docker exec 连接；必须与前述宿主网络入口是同实例，否则存在错库/错 Redis 边界。 |

A207 管理器源码 `scripts/erp-isolated-runtime.py:228–253` 的既有身份合同可复用：完整 ID/标准名、owner 标签、image ID、非 privileged/pidMode、**127.0.0.1 固定端口绑定**、记录的专用新 volume/mount。`dev-up.sh:27–35` 明确隔离实例就使用 canonical 5432/6379；这里无需换端口、停原应用或调用 dev-up。

脚本 `:136` 继承全部父环境，只删除 `SPRING_APPLICATION_JSON`、`SPRING_PROFILES_DEFAULT`、`SPRING_PROFILES_INCLUDE`（`:146–148`）。因此 root 的启动 wrapper 应建立显式小环境，不把当前 shell 的未知 Spring/JVM/Node/Maven 注入带入：尤其 `SPRING_DATASOURCE_*`、`SPRING_DATA_REDIS_*`/`SPRING_REDIS_*`、`SPRING_CONFIG_*`、`SPRING_PROFILES_ACTIVE`、`SPRING_BOOT_*`、`SERVER_PORT`、`JAVA_TOOL_OPTIONS`、`_JAVA_OPTIONS`、`JDK_JAVA_OPTIONS`、`NODE_OPTIONS`、`MAVEN_OPTS`/`MAVEN_ARGS` 及旧 `JDY_REGRESSION_*` 能力标记。保持项目确认的默认/必要 profile，不能靠继承环境覆盖脚本明确本run连接。公开 intent 只记获准键名/环境摘要和验证结果，不序列化完整 env。

## root 运行前必须验证（只采安全字段）

1. 另一代理已审当前窄修；offline 22 组有效；无 suite/迁移/PG合同在运行、canonical suite lock 无未闭合 owner，原批05失败已精确安全闭合。保持 root 单写者，运行期冻结 tracked 输入；不与 A151 selected 或下一批重叠。
2. 现有 A207 PG/Redis 完整 ID、image ID、label、专用 mount/volume、running/health 和网络映射与 root 的已保全基线相同。特别核 **宿主 127.0.0.1:5432/6379 → 与 env 指定 ID 相同的两个实例**；容器名、端口“能连上”或旧 intent 本身均不足。若不匹配，停止此执行准备，保留事实；不能通过重建容器/启动原容器/改当前服务连接来凑合同。
3. 原 8 容器/11 卷除数量外，完整原 ID/状态/挂载/镜像/标签/端口身份保持；8080/5173 的 PID/cwd/指纹与 A220 现有基线保持，健康只读证明按 root 已有方法采集。不得 restart/reload/kill 这两个原应用组。
4. Docker 可执行及 context/host 是已核本机目标，可信 Node/Java/Maven 路径正确；无未知环境覆盖。创建/迁移/清理全都连接本run随机库，不能落到主 `jdy_erp`；本合同没有 ERP 登录/业务共享管理员要求。
5. 冻结本次 source pins 和独立执行 intent：当前三文件/V131、实际导入的 current-migration-head/process-tree、CLI/backend-test 及会被 Maven 使用的当前来源按 root 既有记录方式绑定；stdout/stderr/terminal 先私有保全，公开只输出脱敏摘要。旧 A219 的 V130 SHA 不是本次测试 source。

本次只读时三文件 SHA：helper `46cb470511ed1366c220fc7e212da0d8687652abe391380ede5a99d9e213dc30`；PG合同 `b33b8613100f5ddb27da5beaa778bc37601c9b6d501669490cfdf37f4a68e899`；offline合同 `59ac518964ba4f2116fe01b88dd158f785e0e7271cff6a5fb06f55e0d44ee9c9`。V131 仍 `971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013`。如 review 后变动，使用最终新值。

## 串行排它与原服务并存

- `:18–29` 自动生成 12hex token、唯一 `jdy_a209r5_contract_<token>` 数据库和两个 Redis namespace；不接受任意外部数据库覆盖。`:71–89` 只有准确名称、且 create 成功登记后才允许业务 SQL。
- `:119–153` 临时后端使用系统分配的回环空闲 HTTP 端口，明确排除 8080/5173/28080/25173，注册其独立进程树。这是合同自己的短期迁移进程，不能把现有8080后端拿来跑合同。脚本正常会启动它、健康后关闭，然后再进入维护窗口。
- `:681–684` 在补表前停止本run临时 backend、确认进程树关闭、确认**本run数据库**无其他 client backend。`:216–219` 的排它对象是该测试库，不要求停止另一个数据库上的现有8080服务。
- helper 的锁后重读/其他client检查继续成立；root 不并发其他回归，使 Maven/共享 host 资源与操作来源清楚。脚本自身没有 standard suite 的全局 owner/auxiliary/secret/资源闭包，不能因为是既有脚本就宣称已获得 standard suite 十项收尾。

## 唯一执行后的验收点

root 保留真实 terminal 退出码、exact runId/resultPath 和前后 source/runtime pins；读取本轮 `verification/a209-r5/contract-<token>/result.json`，不靠目录 mtime 或旧固定副本。正向和负向案例都应完成，尤其 V131 下保留 V129/V130 两组检查；不要仅看 caseCount。当前修复未新增 PG 场景名称，正常可沿现有29项语义核实，不把29当独立业务覆盖总数。

结果要求 ok=true、cleanup.ok=true、errors=[]、databaseResidue=[]、redisKeysRemaining=0、全部本run processStates closed；临时服务/本run数据库消失、两独有 Redis 前缀空，原8容器/11卷、8080/5173身份及源码保持。`:221–253` 先关准确本run进程，再按创建登记和排它检查清 Redis/删唯一库；未知进程或清理错误会保留资源并使结果失败。失败时按精确本run事实收束，不凭目录或模糊进程名强杀，不自动重试。

这是独立真实 PG 直接合同，通过后再进行一次标准 A151 selected 续验；它不是 manifest 入口，不增加/改写 manifest、区域PASS或 full额度，也不替代 A151 历史restore/fresh验收。

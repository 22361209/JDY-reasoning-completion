---
status: current
owner: system
---

# ERP 完整备份与隔离恢复

页面中的当前账套备份是**同库快照**，用于当前账套数据回退。它随原 PostgreSQL 数据卷一起损坏时无法救援。完整备份由 `scripts/erp-backup.py` 生成可移出的目录，运维人员可将整个目录保存到已指定的独立介质；工具不上传、不安装/启用定时任务、不删除历史备份。A223约定每24小时备份、保留30天并留存匹配应用版本；本轮提供未启用调度样例和只读策略检查，实际启用/清理须另行授权。

## 备份集合与一致性

当前实际部署为一个 PostgreSQL database，public 保存平台身份和部分过渡业务数据，tenant schema 保存账套业务。完整集合包含该 database 全部非系统 schema（包括历史 bk 快照）、表、约束、函数、序列、Flyway 记录、ERP 用户密码哈希、角色、授权、安全设置及审计数据。工具拒绝指向其他 database 的账套；不支持平台多库部署。

图纸与图片实际存放于 `md_product.drawing_file_data/image_file_data`，内容为含文件名、类型、长度和 Data URL 的 JSON。完整数据库归档保留字段原文；同时解码出附件字节，以 SHA256 命名文件，`attachments.json` 记录 schema、物料 UUID、字段、序号、原文件名、字节数和校验值。原文件名不参与路径拼接。只有名字而没有内容、非法 JSON/Base64 或长度不符都会阻止备份。`attachment_prefix` 目前是预留配置，不代表已存在外部文件存储；未来接入外部存储前必须扩展本工具的快照/归档协议。

备份以 PostgreSQL 导出的一致性快照同时读取目录、表数据摘要、附件和 `pg_dump --snapshot`。允许业务事务并发提交；不允许同时部署代码、迁移结构或删除表。应用源内容指纹在备份前后复核。目录最后写入 `manifest.json` 和 `COMPLETE` 后原子改名；失败会移除本轮临时目录，既有完整集合保留。

数据库归档采用 PostgreSQL 自定义格式。完整集合每个文件使用 SHA256；表数据摘要用于恢复后的逐表内容核对，采用按行 MD5 排序聚合的 MD5，并非防恶意篡改签名。快照不涵盖 Redis 登录态、PostgreSQL 集群级角色/口令/表空间、应用环境密钥或临时导入/报表文件。序列允许并发分配产生间隙；业务编号表与业务事务一起进入快照。

## 准备与访问权限

工具需要 Python 3.11+、Docker，以及源/目标容器内的 PostgreSQL 16 客户端；运维连接使用显式容器、数据库及用户，通过容器内本地认证。该用户需要读取完整数据库及 `pg_control_system()`，恢复用户需要建库权限和恢复归档内对象的权限。本项目 PostgreSQL 16 容器的专用运维账号可执行；Docker 访问权本身属于主机管理权限。

目录必须绝对路径、当前用户所有、权限0700；集合中文件0600且不接受符号链接或硬链接。连接口令不通过命令行传入，输出只含状态/耗时/计数。备份内含账号哈希和业务数据，按数据库的访问级别保管；SHA256只能检测意外损坏，**仅恢复来源可信的备份**。恢复数据库归档会执行其中的函数等定义，不能将校验成功等同于安全认证。

```bash
mkdir -m 700 /absolute/private-backups
python3 scripts/erp-backup.py backup \
  --container SOURCE_POSTGRES --database SOURCE_DATABASE --user OPERATOR \
  --directory /absolute/private-backups
python3 scripts/erp-backup.py verify \
  --directory /absolute/private-backups/jdy-TIMESTAMP-UNIQUE_ID
```

保存整个成功目录，包括 COMPLETE；不要只复制 database.dump。复制到已授权独立介质后，在该位置再次运行 verify，并执行下面的独立恢复演练。约定频率每24小时、保留30天。工具当前仍保留全部成功备份，没有自动删除；超过30天只列出待复核，不声称已执行轮转。实际调度与清理启用、源实例/目录/现有运维身份需明确批准。本轮本机目录和另一新卷只能证明与源实例分离，不能应对整台主机损毁。

## 默认保存位置

在“系统→账套管理→完整备份文件”填写服务器上已创建的绝对目录，再点“保存默认位置”。读取和保存均要求`system.account_set.manage`，配置对本数据库的全部账套生效，保存在平台`public.sys_setting`的`backup.default_directory`；保存记录操作员与前后路径。刷新页面或服务重启后仍会回读，加载失败可重新加载。

目录必须由服务用户所有、权限0700、可创建文件，目录及其父路径不能是符号链接，也不能包含`.`或`..`。页面只验证目录并保存设置，不创建整库备份；“备份当前账套”仍创建同库快照。路径指向服务器文件系统，不是浏览器下载目录；运维CLI与服务端必须能够访问同一个绝对路径。

省略`backup --directory`时，工具从明确指定的源数据库读取该默认设置；显式`--directory`优先。未配置或目录不可用会停止，不回退到工作目录。`verify`和`restore`仍要求明确提供某个完整备份集合，不自动选择最新备份或恢复目标。恢复到其他主机后，原路径设置会随数据库恢复，运维须检查并重新配置该主机可用的目录。

```bash
python3 scripts/erp-backup.py backup \
  --container SOURCE_POSTGRES --database SOURCE_DATABASE --user OPERATOR
```

本项目可按用户要求使用根目录`backups/`作为本地测试目的地；该目录权限0700、被Git忽略，成功备份全部保留。它与项目同盘，只是临时本地介质，不能替代物理独立备份。

## 空实例恢复

准备独立 PostgreSQL 16 实例及全新数据卷，使用已有备份生成时的相同应用源码/构建。工具校验应用源指纹和数据库主版本；不接受自行跨版本恢复。源/目标 `system_identifier` 必须不同，目标 database 必须不存在，且必须与源数据库**同名**，从而保留账套路由。不要挂载原数据卷或连接原实例。维护库一般为 postgres；维护用户可以和源账号不同，恢复对象归属目标用户，原 PostgreSQL owner/ACL 不导入；ERP 应用内用户与权限保留。

```bash
python3 scripts/erp-backup.py restore \
  --container EMPTY_TARGET_POSTGRES --database postgres --user TARGET_OPERATOR \
  --target-database SOURCE_DATABASE \
  --directory /absolute/private-backups/jdy-TIMESTAMP-UNIQUE_ID
```

工具先验证完整集合，再创建随机临时库并撤销 PUBLIC CONNECT。`pg_restore --single-transaction --exit-on-error --no-owner --no-acl` 恢复后，逐表核对行数/内容摘要、账套目录、迁移记录和附件。验证通过才原子改名为目标库；失败删除本轮临时库，既有库从不覆盖。目标名在并发创建时会使最后改名失败，不删除抢先存在的库。运行时应独占管理目标实例和备份目录，避免其他管理员中途改文件/连接临时库；进程/主机强杀可留下随机临时库，未成功改名的库不作为可用恢复目标，需要核实所有权后人工清理。

恢复完成后将应用数据库地址指向新实例的同名库，使用**独立空 Redis**，要求所有用户重新登录。应用运行账号须是恢复对象所有者或由运维授予所需权限；不要复用源 Redis 或允许源/恢复应用同时处理同一批业务。先验收账套登录、来源关联、库存余额/流水、附件和编号，再决定业务切换。单据/余额不做修补式重算；这是数据库在快照时刻的原样恢复。现有同库回退入口继续保留历史兼容规则，包括导入暂存过期和采购预留重算，并要求无其他业务写入的维护窗口。

## 时间和允许丢失窗口

manifest 记录 snapshotAt、backupSeconds，恢复输出 restoreSeconds。RPO 是快照之后提交的数据：例如快照内库存10，备份期间又入库3，恢复应为10，丢失的3属于快照后的事务。已约定每日24小时策略，但尚未启用调度，也未配置WAL/PITR；即使启用，停机、睡眠、备份失败也可能扩大窗口，不能把计划周期当作无条件RPO保证。备份/恢复实测时间不包含介质传输、主机准备、应用启动和业务切换，不能直接作为生产 RTO。

A199 定向演练以 `python3 scripts/tests/test_erp_backup.py` 执行，需要显式环境变量 `JDY_BACKUP_TEST_CONTAINER`、`JDY_BACKUP_TEST_DATABASE`、`JDY_BACKUP_TEST_USER`。它只读指定源库，在新建的独有克隆库中放入夹具，创建独有 PostgreSQL 容器与新卷演练，结束清理这些夹具并保留私有备份及结果。规定 smoke/area/full 的状态以各任务报告为准，独立定向演练不能代替发布门禁。

PostgreSQL 官方语义依据：[pg_dump 一致性快照](https://www.postgresql.org/docs/16/app-pgdump.html)、[pg_restore 单事务与恢复权限](https://www.postgresql.org/docs/16/app-pgrestore.html)。

框架内 `scripts/a199-backup-restore-regression.mjs` 仅负责真实页面与备份权限回归。现有框架不允许Python子进程，完整恢复演练必须按上述独立命令执行；不得把框架入口通过称为已重新演练恢复。


## A223：匹配应用留存与恢复证据

新生成集合使用`jdy-erp-database-v2`。`application/`保存精确的backend/src/main、frontend/src、pom/npm锁文件、TypeScript/Vite构建输入、Maven wrapper和同版erp-backup.py；所有文件有SHA256清单，备份前后重验源码及构建输入不变。只收固定白名单，不收`.env`、运行目录、缓存或日志。源码中本来存在的敏感常量也随源码保留，因此这个目录仍须按数据库同级私密保管，不得上传公开仓库或作为普通交付附件。上线前应把密钥从代码中移出，但本包不自动修改凭据。

这保存的是**可重建的匹配源码，不是已证明可离线启动的制品**。manifest明确`readyToRunOffline=false`，需要Java21、兼容Node、Maven/npm依赖访问或预热缓存、PG16与独立空Redis。尚须实际完成匹配版本重建、应用启动和页面验收，才能记录完整恢复完成；单独verify或数据库restore成功不能代替。

旧v1集合仍可在原匹配应用下verify/restore，不能补造其应用版本来源。v2可在原工作区不可用时，只从来源可信、完整校验的备份恢复源码到一个全新私有目录：

```bash
python3 scripts/erp-backup.py materialize-application \
  --directory /absolute/private-backups/jdy-TIMESTAMP-UNIQUE_ID \
  --application-directory /absolute/private-recovery/erp-matching-source
```

目标父目录必须已存在、当前用户所有且0700，目标不能已存在；不会覆盖原项目。该命令只复制文件，不执行其内容、不登录、不建库、不配置凭据。随后从恢复源码在backend工作目录执行`sh mvnw -DskipTests package`构建，前端按锁文件构建，使用已批准的隔离配置启动。不得将云端脱敏源码/V20用于既有业务库；真实演练的应用来源必须是Mac原始源码或由它生成的可信匹配集合。

完整演练必须记录：
1. 开始时间、源/目标PG system_identifier与空目标证明、备份COMPLETE校验值、应用来源指纹
2. 模拟源不可用的方式，只停止本轮自有隔离源，不操作正式源或已有业务库
3. 源码提取/依赖准备/构建、数据库restore、Redis与应用启动、认证及四业务来源关系/可见状态验证的各阶段起止时间
4. snapshotAt到实际业务可用时间的恢复点年龄；人为设置的快照后事务须确认未恢复，不能把缺失数据偷偷重算
5. 完整端到端用时及明确排除的步骤；本机不同卷/实例不称异机灾备

CLI的restoreSeconds仍仅为数据库阶段；新增databaseRestoredAt/recoveryPointAgeSeconds只反映数据库完成时的快照年龄，并明确applicationStarted=false/endToEndRtoMeasured=false。新备份snapshotAt使用快照事务BEGIN时间，保守地不晚于快照获取时间。

## A223：24小时/30天策略与失败日志

`infra/erp-backup.service.example`和`.timer.example`是Linux systemd未安装样例，`infra/com.jdy.erp-backup.plist.example`是Mac launchd未加载样例。所有路径、源容器/库及现有运维身份必须审核替换；本包没有启用定时任务，也没有新增运维身份或持久授权。Linux为每日02:00 UTC，Mac为86400秒间隔；关机/睡眠/任务失败会使实际间隔超过24小时，必须结合运行结果检查。

人工触发仍使用上文backup命令。失败返回非零并输出脱敏JSON；Linux样例写journal，Mac写事先批准的私有日志目录。样例不自动发送外部告警。启用后需实查一次手工成功/失败退出码、日志以及后续计划执行记录，不以配置文件存在认定调度已工作。

只读检查：

```bash
python3 scripts/erp-backup.py policy-status --directory /absolute/private-backups
```

报告最近快照年龄、超过24小时、缺失/损坏完成元数据、残留partial以及每个超过30天的集合。过期、无备份、坏元数据或partial会以非零退出；超过30天的集合仅标记pastRetention，**不删除**。该检查是metadataOnly，不能替代完整verify/实际恢复。清理前需批准具体集合，不能根据名称或超过30天自动删除用户备份；至少保留最近可验证恢复集合及其匹配应用。当前保留期落地仍为待启用/待清理授权，不能记为已自动执行。

## 2026-10-09 补记：策略时间窗口与已完成的独立DR

上文policy-status的“过期会以非零退出”在此明确指**最近完成元数据有效的快照超过24小时**（输出`overdue`），不是“目录内任意旧备份超过30天”。没有有效完整快照、完成元数据无效或存在partial也会使`ok=false`并非零退出。每个集合超过30天只报告`pastRetention=true`，不删除；若最近快照不超过24小时且无坏元数据/partial，旧集合超过30天与新集合并存仍可`ok=true`。这属于metadataOnly检查，仍需内容verify/真实恢复，不据此认定调度或轮转已执行。

会话或fixture身份的“过期”是相应认证/作用域守卫的生命周期判断，与备份24小时新鲜度、30天保留提醒分别处理。本次文档补记不改变、延长或绕过任何会话/fixture身份协议，也不授权删除备份。24小时调度和30天自动删除均未启用/未验。

本机任务 `a223-direct-authorized-20261009` 已完成一次实际独立DR，结论PASS_WITH_LIMITS，经只读独立复核接受，0项阻断。新v2备份/verify成功（105张表、1个合成附件）；仅停止自有隔离源，在不同PG system_identifier、目标同名DB不存在的环境中，从可信备份释放597个精确匹配源码/构建输入，独立Maven及npm锁文件构建、DB恢复、空Redis启动，实际认证、四业务链来源/状态/账实检查和五个业务页面通过。源码排序缺陷的首次失败和后续修复/审批/harness历史记录仍保留，未覆盖为全程无失败。

完整RTO实测368.147秒，从开始停自有源到业务页面可用，包含实际审批/调度与恢复、构建、启动、验收间隔；排除前置机器准备、创建备份和介质传输。DB恢复单独1.209秒，不能代替完整RTO。快照BEGIN时间2026-10-09 09:22:19.017950Z；故障时快照年龄89.465秒、业务页面可用时457.612秒。快照后已提交合法采购/入库使源成品9→12，恢复目标为9且该订单/入库/流水均不存在，证明恢复至快照，没有补算丢失的3。

演练与清理均只针对本轮资源：4容器、4卷、1网络、4进程组和生成明文口令已清理；原8容器/11卷、正式服务与主仓保持，原v0包和首次失败备份保持。私有备份仍保留平台身份/口令哈希及原私有配置，未加密且未外传。此次为同Mac/loopback、预建目标PG/Redis和Maven/npm预热缓存条件，npm依锁文件离线安装；`readyToRunOffline=false`，不能据此认定空白机器冷启动、异机灾备或生产SLA。正式CSRF/cookie配置未部署或验证，计划调度与自动清理仍待另行授权和实查。


## 2026-10-09 本机直接授权后的源码写回回执

本机原用户已直接允许已验收A223共25路径写回，包括开发认证开关默认true→false，并知悉前端可能热更新。25项原候选已实际写入并逐项静态复核通过，12既有文件的原字节/权限和13原不存在状态已保存私有回滚记录；本节为其后的文档回执，最终25摘要以本机 `a223-main-writeback-20261009/WRITEBACK-RESULT.json` 为准。A221/A222既有改动和备份保留，HEAD/暂存区/后端编译守卫保持；未commit/push/build/restart/deploy，未操作数据库、账号、调度或自动删除。前端可能热更，后端尚未通过重建/重启加载本轮源码，不把源码写回称为正式部署完成。

A223源码及约定隔离验收verified，原18包16/18，A210/A224未完成、A225独立另排；risk-selected/未整tier/full新增0、自然TTL/真Jdbc跨schema及正式CSRF/TLS/cookie/异机冷启动等边界保持。上方或旧章节的“主仓未写回／等待直接确认”是写回前检查点，当前主仓状态由本回执与最终静态校验结果替代；原失败与冻结DR报告不覆盖。

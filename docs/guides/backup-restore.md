---
status: current
owner: system
---

# ERP 完整备份与隔离恢复

页面中的当前账套备份是**同库快照**，用于当前账套数据回退。它随原 PostgreSQL 数据卷一起损坏时无法救援。完整备份由 `scripts/erp-backup.py` 生成可移出的目录，运维人员可将整个目录保存到已指定的独立介质；工具不上传、不定时执行、不删除历史备份。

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

保存整个成功目录，包括 COMPLETE；不要只复制 database.dump。复制到已授权独立介质后，在该位置再次运行 verify，并执行下面的独立恢复演练。默认保留全部成功备份，没有自动轮转；生产保留期限、频率及外部介质需由运维确定。本轮本机目录和另一新卷只能证明与源实例分离，不能应对整台主机损毁。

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

manifest 记录 snapshotAt、backupSeconds，恢复输出 restoreSeconds。RPO 是快照之后提交的数据：例如快照内库存10，备份期间又入库3，恢复应为10，丢失的3属于快照后的事务。未配置备份频率或 WAL/PITR，因此不承诺“最多丢失N分钟”。备份/恢复实测时间不包含介质传输、主机准备、应用启动和业务切换，不能直接作为生产 RTO。

A199 定向演练以 `python3 scripts/tests/test_erp_backup.py` 执行，需要显式环境变量 `JDY_BACKUP_TEST_CONTAINER`、`JDY_BACKUP_TEST_DATABASE`、`JDY_BACKUP_TEST_USER`。它只读指定源库，在新建的独有克隆库中放入夹具，创建独有 PostgreSQL 容器与新卷演练，结束清理这些夹具并保留私有备份及结果。规定 smoke/area/full 的状态以各任务报告为准，独立定向演练不能代替发布门禁。

PostgreSQL 官方语义依据：[pg_dump 一致性快照](https://www.postgresql.org/docs/16/app-pgdump.html)、[pg_restore 单事务与恢复权限](https://www.postgresql.org/docs/16/app-pgrestore.html)。

框架内 `scripts/a199-backup-restore-regression.mjs` 仅负责真实页面与备份权限回归。现有框架不允许Python子进程，完整恢复演练必须按上述独立命令执行；不得把框架入口通过称为已重新演练恢复。

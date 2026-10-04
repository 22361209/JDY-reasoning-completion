---
status: current
owner: project-governance
---

# 旧正式备份退料表兼容：来源与执行协议

本工具只给已证明在V125前创建、现已合法演进为完整90表的正式备份补齐两张空退料表。现行92表备份、损坏备份、稀疏测试对象及来源不明的旧备份不会被自动修复。严格恢复检查和既有迁移保持原样。

首版来源采集只接入三个已审核的独占迁移流程：A141的V101/74表、A151的V107/82表、R5真实合同的V123/90表。它们在首次latest/V125前，以创建成功归属、明确backup UUID和完整数据库快照封存来源；封存失败即停止升级。A141随后原V104/82表断言仍保留。普通现有备份没有这种独立来源时只能复核，不得把当前表数、日期、名称或Flyway版本补写成历史证明。接入其他可信历史证据须另行审查其来源方式，不能手造本轮fixture来源。

来源文件包含实例system identifier、数据库OID、schema OID、backup/account UUID、完整登记、真实旧catalog/迁移history以及全表结构和全行摘要。数据摘要保留重复行，时间格式和排序固定；包括恢复时跳过的操作日志。当前授权快照另行生成，不能用旧74/82表摘要直接要求升级后90表完全相同。旧表已有默认值、约束和业务行均保持原样。

当前兼容头仅限已审查的V126、V127、V128。以唯一成功的V126为基准，按真实installed_rank顺序仅接受空后缀、V127或V127→V128；固定校验脚本名、类型、checksum与迁移源码SHA，未知未来版本、重复、缺失或乱序均拒绝，不能按仓库最新版本自动放行。V127导入CHECK和V128平台期初状态不参与两张空表的CTAS；原90表、全账套注册状态及新增期初字段保持原样。此合同只证明已授权补表操作的范围与保持性，不代表全库当前DDL健康审计。

## 先收集复核资料

`node scripts/legacy-backup-material-return-compatibility.mjs --help` 显示完整参数。只读检查示例中的数据库和UUID必须来自已核对的目标：

```sh
node scripts/legacy-backup-material-return-compatibility.mjs inspect \
  --database VERIFIED_DATABASE \
  --backup-id VERIFIED_BACKUP_UUID \
  --output PRIVATE_REVIEW_JSON
```

示例中的大写占位符不能直接执行。默认容器为jdy-erp-postgres，可显式设置JDY_POSTGRES_CONTAINER；连接用户固定jdy。inspect仅保存`executable:false`的600权限复核文件，不能产出可执行名单，更不会扫描自动补壳。复核文件不宜公开，包含账套登记资料及业务摘要。

## 批准明确名单后执行

本轮迁移脚本中的已授权fixture使用helper的prepareLegacyBackupAllowlist，逐个列出自己创建的backup UUID、runId和来源文件摘要。准备函数仅在已证明的旧90表形状上产出manifest，不接受未知来源。命令行不提供自动prepare/自动approve步骤。

执行者应核对来源及manifest，独立记录**manifest文件字节的SHA256**和每个proof文件SHA256；manifest内部的sha256字段是内容合同摘要，不能代替命令行外部文件hash。apply必须显式传入这两个层次的绑定、待执行记录路径、回执路径及exclusive-maintenance-window声明。重复执行还必须独立提供原成功回执文件的SHA256。

维护窗口要求停止目标数据库的所有应用和其他写入者，并禁止在期间创建新连接。工具前置、锁后、补偿后检查其他数据库客户；固定顺序锁登记、账套、catalog、history、两张public模板及目标所有现存表。表锁不等于数据库或schema的全局独占，不能把这些检查声称为抵御超级用户绕过维护窗口的锁定机制。

同一事务先复核所有目标，再执行每目标两条CTAS WITH NO DATA。只新增production_material_return和production_material_return_line，零行、无默认值、identity/generated、PK/FK/CHECK、索引或触发器；原90表、登记和history必须完全保持。任一目标变更、view、单缺、额外缺、live schema重叠或新92表登记损坏即拒绝，不能补空掩盖数据丢失。显式名单最多16个目标，生成SQL上限96KiB；超限须重新拆分审查名单，不能改用未审查的命令传输。

## 回执与异常恢复

执行前独占落盘pending，成功提交后独占落盘receipt，均同步文件；不覆盖已有文件。数据库事务与文件回执不是原子操作。任何有pending但无可核对成功receipt的异常，都应保留现场、停止重试并检查数据库；网络或子进程丢失响应不能证明事务已回滚，92表也不能证明本工具成功。

重复路径只接受原成功回执绑定的精确实例、登记、history、目录和补偿后全量摘要，并返回changed:false。没有回执不能凭空生成一个“已修复”结果。manifest、来源及回执的外部SHA应来自受信执行/复核记录；哈希是内容绑定，不是签名，也不能证明人为伪造JSON的来源。

本轮只在A207专用测试PG内执行，原业务容器和卷不动，不push、不上线。验收事实以本包报告为准，本说明不替代真实正负合同或A141/A151恢复验收。

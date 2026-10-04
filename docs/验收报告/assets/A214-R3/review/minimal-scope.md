# A214-R3 最小范围设计复核（只读，未激活）

结论：可以采用 root 提议的窄合同。将 helper 的 V126 单一头限制扩展为“精确 V126 基准 + 已审查的 V127/V128 有序尾序列”，同时完整保留原快照、CAS、锁、两张空表 CTAS 和 receipt 机制，足以证明这项兼容操作在三个已知头下的范围与保持性。未发现 V126→V127/V128 新引入、必须增加 DDL 元数据采集才能堵住的安全反例。

该结论限定于“对独占、已证明来源的旧备份只补两张空退料表”，不将 Flyway 历史及源文件校验宣称为整个数据库当前 DDL 健康的证明。R3 尚未激活，本报告没有实施、运行或验收授权，也不宣称 V128 的 helper/PG contract 已通过。

## 直接代码依据

- V127 `backend/src/main/resources/db/migration/V127__product_name_import_type.sql:21–43,92–109`：只定位 public 和已注册 tenant 的 md_import_batch，排除备份；替换类型 CHECK，加入 productName。没有修改 catalog、可见列、退料模板或业务行。旧备份的 CHECK 应保持原样，不要求和新 live CHECK 相同。
- V128 `backend/src/main/resources/db/migration/V128__account_set_inventory_activation.sql:42–52,54–72`：只为 public.sys_account_set 增加三项平台状态列、CHECK 并保守回填这些新值。对 inv_stock_txn 仅锁定和读取；不改变备份、catalog 或退料表列。
- helper `scripts/helpers/legacy-backup-material-return-compatibility.mjs:88,90–99`：用 to_jsonb(a) 采集全部账号行和目标账号，新增三列自然包含在 accountRegistryDigest 与目标账号对象中。`231–234` 把全账套摘要纳入批准 guard；`290` 锁 sys_account_set；`296–298` 锁后重读 CAS；`306–314` 写后保持全局对象及目标账号不变。不能为兼容而投影掉三项新增值，也不能重新运行 opening-state 回填。
- helper `235–250` 保留 92 catalog、精确缺少退料二表的旧 90 表集合及可见列形状；`51–79` 采集旧表数据、OID、约束、索引、触发器等原保护；`303–304` 唯一业务 DDL 仍是两条 WITH NO DATA 的 CTAS。它不读取 V127 CHECK 或 V128 平台列来生成对象。`313–323` 保留旧 90 表原样、结果总表数 92、新表为空且不带约束/索引/默认值等合同。
- helper `216–225` 的来源绑定保留数据库/实例、schema 身份、旧注册信息和历史前缀；不要新增“当前完整账号行必须等于 pre-V125 账号行”的比较，这会把合法 V128 回填误判为漂移。正确比较点仍是批准时的当前全量账号状态与 apply/repeat 状态。
- helper `335–342` 的 receipt repeat 比较完整 afterGuard；`344–345` 的非 repeat apply 重验旧状态与批准快照；`350–362` 的 pending/commit-response/receipt 故障语义保持原样。

## 必需的头合同细节

1. V126 必须全历史唯一，成功、SQL、精确文件名/checksum；使用对应已审查源文件的固定 SHA。已有 pre-V125 proof 和全历史 success 检查不变，不把旧历史 101/107/123 捕获阶段改写为新头。
2. 从实际 installed_rank 顺序中的 V126 后方取完整尾序列，只允许 `[]`、`[127]`、`[127,128]`。唯一、正整数且严格递增的 rank；后续行不能夹入重复迁移、非 SQL/失败/空版本/未知行。V127/V128 不得藏在 V126 前，任意 V129 或未知后继均拒绝；不能只过滤目标版本后验证，也不能先按 version 重排来掩盖安装乱序。无需硬编码某个具体绝对 installed_rank。
3. 每条已允许新行校验精确 version/type/script/checksum/source SHA。不要用 `<= currentMigrationHead()`、仅末行版本集合，或 `Number()` 宽松转换代替精确后缀合同。未知格式应拒绝，而不是跳过。
4. 使用同一窄验证器走 prepare 和原非 repeat apply 的 validateCurrentOld 路径；保留 historyDigest 的批准 CAS、锁后 CAS 和 afterGuard。repeat 当前已有 guard 精确绑定历史，因此不会因允许新头而放过 receipt 后追加 V129。源 SHA 固定校验不能被 CLI 或测试开关绕过。

现有运行记录可用于 pin 复核：A167 唯一结果 `verification/a167-migration-isolation/a167-migration-fcc3a99570e3-result.json`（SHA `6dd4ecf143438d13463386f49a560a13b1617ca8a19aaf8ecde2495581fc9992`）的 latestHistory 保存下列成功 SQL 行；本次只读源文件计算 SHA。该 A167 投影不保留 installed_rank，不能用它代替 helper 的实际 `ORDER BY installed_rank` 检查（helper 86）。

| 版本 | 精确 script | 既有运行 checksum | 本次源文件 SHA256 |
|---|---|---:|---|
| 126 | V126__normalize_material_return_status_constraint.sql | -859030951 | 1648bc6f28881d5323530c6cfa0eafd7bccd76b431768a705af44c9c68fa0fc0 |
| 127 | V127__product_name_import_type.sql | 197296285 | 9967fa0c9f6196f1ece73b3bd07623bdce1ca9c7b47c265114b1873814af1f11 |
| 128 | V128__account_set_inventory_activation.sql | 1818653541 | 269380f02f3cacd0e04a859ee134ec7c5e684b00d50d1c60fd07cfcd7a6a8763 |

## 原有局限与本次新增风险的区分

可构造既有局限：某人在批准前删除 public.md_import_batch 的 CHECK，但保留 Flyway 历史与列形状。helper 的 templates（89 行）只采列，不会据此验证该 CHECK 仍为原定义；V126 已存在同类未覆盖元数据问题。类似地，平台表 CHECK 的手工修改、未知全局 event trigger 等不等同于本 helper 已有的完整全库健康证明。V127/V128 没有让 CTAS 依赖这些 CHECK，也没有让本 helper新增写这些对象的权限；用这些原有局限要求本次增加通用 DDL 观测/校验框架，不属于必要修补。

具体新增状态风险已被原机制覆盖：若批准后把任一账号的 inventory_opening_locked、inventory_opening_locked_at 或 inventory_opening_lock_reason 改为另一个合法组合，to_jsonb(a) 的全量摘要改变，345 行或锁后 298 行应拒绝；若 CTAS 期间使账号值变化，308/311 行应回滚。无需另造三字段白名单或专用状态重算。

应修正首份 `/tmp/a214-legacy-backup-head-diagnosis.md` 的范围要求：其“Minimum acceptable extension”第 3/4 点将新增 V127/V128 当前 DDL 元数据校验描述为必需条件，超过此次兼容操作真正依赖的范围。应撤回其作为本包阻断项的地位；该项只适合作为将来单独的数据库结构健康合同。也不需要为 V126/V127 分支额外拒绝所有未解释的 V128 平台 DDL，以免把原先的窄补表合同变成全库结构审计。

## 足够且最小的后续验证范围（本报告未执行）

- 现有离线合同增加 126/127/128 三个接受分支，以及缺 126、缺 127、重复、乱序、失败、非 SQL、错文件名/checksum/source SHA、夹入未知尾行和 129 的拒绝；拒绝仍须零业务 DDL/无成功 receipt。维持所有原授权、来源、90 表/CAS/锁序/receipt 故障用例。
- mock 历史当前使用 `version*17` 的假 checksum（`scripts/legacy-backup-material-return-contract.mjs:47–56`），精确固定检查加入后应仅给被 pin 的当前行填正确固定值；不要为 mock 添加生产旁路或“跳过 checksum”参数。mock 成功不是实际 Flyway/DDL 证明。
- 在既有账号漂移用例（contract 368）中加入或参数化一个新增 opening-state 字段变化即可证明没有误删这些字段的 CAS 覆盖；无需建立新的 metadata 模型。
- `scripts/legacy-backup-material-return-pg-contract.mjs:342–371` 已对 public/live 全表数据、列、约束、索引、触发器做快照；`568–587` 比较 public/live/未选备份不变、旧 90 表原样和两个空表；`591–599` 验证 receipt repeat 原样。V127 CHECK 和 V128 平台列/账号值自然被现有 protectedSnapshot 包含。在已授权的当前 V128 真 PG 合同中继续保留这些实际比较，即可补充操作保持性证据；无需向生产 helper 注入同样的通用元数据框架。
- PG contract 的 629 行仍冻结为 V126，后续仅改为同样的已审查头集合/验证入口；不要降低其 647–651 行真实最新历史与全部源脚本的比较。A141/A151 继续复用原 prepare/apply/repeat，不扩调用授权、备份来源类别或 importer 权限。

本次未执行 helper、离线合同、PG 合同、DB/API/Redis/运行态或门禁；没有改仓库和既有诊断，仅写本临时报告。设计可采纳；具体实现 diff 及实际 V128 验证仍需在 R3 激活后独立 review/验收。

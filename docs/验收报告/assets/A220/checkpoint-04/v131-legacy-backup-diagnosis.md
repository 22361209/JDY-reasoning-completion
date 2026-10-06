# A220 V131 旧备份兼容拒绝只读诊断

结论：**这是当前 A220 新增 V131 直接引入的必要验证兼容遗漏，应作为 A220 当前 diff 的窄修处理，不是独立范围外业务问题。** V131 本身无需修改。最小涉及现有兼容 helper、其离线直接合同、其真实 PG 直接合同；新增支持仅限精确 V131，继续拒绝未知未来版本。不能只在 history 名单追加一个数字：V129/V130 的元数据兼容分支也必须明确继承到 V131。

2026-10-06，只读，HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`，工作区干净。已读当前任务/交接、直接源码及本次安全公开父子结果；未运行测试、DB/API/服务/浏览器，未读 private 或恢复凭据，未改 repo，只写本报告。并行窄审代理尝试因线程额度拒绝，未另开或运行任何操作。

## 本次已证失败位置和收尾

父 `verification/a220/remaining-batch-05/parent-result.json` run `3e10d9ac93144b92ba1d3d2a63905825`，SHA `2285970bb26ef4e1463a2e4b84511b67da6a86ff38d4faac0b4ec940c24dd391`。A151 entry 在 06:05:16.329Z—06:06:29.505Z 返回 status 1/ok=false，栈为：

`assertLegacyBackupReviewedHistory(:67)` → `validateCurrentOld(:304)` → `prepareLegacyBackupAllowlist(:326)` → `a151-material-scrap-migration-regression.mjs:862`。

当前 helper 仅允许 V126 及连续已审 suffix 到 V130；本次已成功迁移到 V131，故在准备 manifest 时拒绝。A151 的实际补表 apply 位于 `:877`，重复回执 `:882`，真正历史备份恢复在 `:908` 之后；这些后续段本次尚未完成。不能称 A151 的历史恢复/fresh 验收通过。

本次公开子 `verification/a151-material-scrap-migration-isolation/a151-migration-304d667dc6a3-result.json` SHA `336f269408a27aad30efa618a65660d1761846ed7426c6416a578e0f830dd9a5`，ok=false；`historicalBackupRestore`/`fresh` 为空，cleanup 数据库 residue 空串、Redis/errors/processResidue 空、processesClosed=true。没有读取其 legacy proof 内容。

父 `closure-review.json` SHA `bf6d044b1c3b6b0ac13e4e312b198cfcb6f3a6578813ca0ff8284b311eceeb04` 与精确 run 相同，十项 closureChecks 全 true、safeToContinue/unchangedFrozenInputs=true、allPassed=false。原失败保留；root 已核 6 PASS、7 未执行、主覆盖可承接 82/97，不把安全闭合写成业务通过。

## 为何归当前 A220 diff

1. 当前任务 `docs/12-当前批次验收清单.md` “迁移与能力边界”明确本包新增且仅新增 V131、旧迁移/checksum 不改，并要求平台权限迁移不影响业务 tenant/备份。其验收包括真实升级/全新库及备份保持。
2. `git show fd985f82` 证明 V131 在 A220 实现检查点 `fd985f8270a1ae8fe774234345fb16f74ceaebdd` 首次新增，49 行。兼容 helper/两直接合同从该提交前到当前无 diff，遗漏正是新增 head 未同步既有严格兼容名单。
3. 当前 AGENTS 的“只修当前 diff 引入失败”直接适用。本次不要求改变旧业务决策、历史数据、既有迁移或支持未知版本；不用把主包引入的精确遗漏说成范围外问题后递归新开依赖。
4. 当前允许路径未逐字列出该 helper 的具体路径，因此 root 在实施前应把下面三文件作为“V131 直接备份兼容＋直接合同”补入当前任务窄允许清单和验收冻结。已有权限整改/必要修复授权足以支持这一步，无需另向用户请求业务决策。仍只 A220 活动，root 唯一写入。

## V131 的已审核语义与精确 pins

文件 `backend/src/main/resources/db/migration/V131__document_action_permissions.sql`：

- `:3–5` 仅设置事务内锁等待/search_path，并锁 public 的 role/permission/catalog 三表。
- `:7–28` 精确 13 文档组 × 4 动作写入 `public.sys_permission_catalog`，冲突不覆盖。
- `:30–49` 只从实际启用旧 audit、启用角色/目录派生同组新增动作到 `public.sys_permission`；冲突不覆盖已有选择。
- 无 CREATE/ALTER/DROP 表或列、无 tenant 遍历、无 `sys_tenant_managed_table` 或备份注册改写。它不会新增历史备份的表/列兼容要求；仍只能补原两张空退料表，并保留 V129/V130 已允许的两个缺失 nullable metadata 列。

| 项目 | 已读值 |
| --- | --- |
| version | `131`（字符串） |
| script | `V131__document_action_permissions.sql` |
| source SHA256 | `971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013` |
| 实际本次 Flyway history checksum | `-585677237`（数字，来自上述公开子 upgrade.history / migrationHistory） |
| 当前 helper SHA | `ef982589ad453352d3f9b4379b29b6fb9c3e3c53c1e68ed3128e7182c3cb0881` |
| 当前离线合同 SHA | `9b4bbaaac94a8bccf364e899a040b7575e08c1ac9e8394956e4885cdb8ca0f2e` |
| 当前 PG 合同 SHA | `ee32c0f937c7e4a2e7d6137897256044392a15ca5961c6aeaa0826b1bec22fb4` |

type 仍必须为 `SQL`；本次 A151 公开 history 投影未保留 type，不能虚构它含有该字段。SQL 文件扩展及既有真实 PG 合同读取 type 的路径可在规定直接验收中一起核定。checksum 来自已有实际结果，不是本次执行算法或查询 DB 得到。

## 最小允许改动

### 1. `scripts/helpers/legacy-backup-material-return-compatibility.mjs`

- `:13–24` 的 frozen reviewedCurrentMigrations 仅追加上述精确 V131 script/checksum/source SHA；`:67–77` 的完整安装顺序、严格类型/成功、精确 script/checksum/source SHA 验证全部保留。错误文案可同步明确支持至 131。
- `:280` stock_count 分支从显式 `[129,130]` 扩为 `[129,130,131]`；`:282` purchase_return 分支从仅 `130` 扩为显式 `[130,131]`。两元数据属性仍要求唯一、末列、JSONB、nullable、无 default/identity/generated，不能变成任意缺列宽容。
- 仅允许显式已审版本集合，不写 `>=129`、`>=130`、`<= currentHead` 或按当前目录自动信任未来版本。
- `:303–315` 的 92 当前表、90 旧表、恰缺退料两表、完整来源/列形状不动；`:347–392` 的维护窗口、锁后重读、CAS、两张空 CTAS、旧表/元数据不变及事务回执不动。
- 不在兼容 SQL 中重放 V131、不创建新权限/目录、不写原备份的 V129/V130 列；V131 的已执行权限 DML 是隔离库升级事实，不是补表动作。

### 2. `scripts/legacy-backup-material-return-contract.mjs`

- `:40,48,56,192` 明确纳入 V131 真实 pin、合成 history 上限和 public helper 正向/回执重复矩阵；依然说明其 SQL/state 是 mock，不冒充 PostgreSQL 证明。
- `:95–98` synthetic template 在 head131 必须同时含 V129 和 V130 的精确当前列，否则新的 head131 正向测试会错误漏测继承字段。
- 原 V126—V130 用例完整保留；扩展 V131 确认两旧 metadata-free 表和全部旧 90 表快照保持、一次 apply、重复 receipt 无变化。
- `:339` 原“future V131”以 V130 后追加未知 V131 script，加入真实131后应改为“错误 V131 script”的精确失败断言；另新增真正未知 V132 仍拒绝。`:305` 在 V129 后直接追加131仍因缺130应拒绝，不能为通过删除这一连续性检查。

### 3. `scripts/legacy-backup-material-return-pg-contract.mjs`

- `:667` 当前迁移头显式名单纳入131。
- `:454/:571` 的 V129 正向/负向列形状检查及 `:467/:577` 的 V130 正向/负向检查同时明确延续到131，避免跑到新head后静默跳过既有直接断言。
- 保留真实 V123 来源捕获→classpath 升级→关闭 backend→维护窗口→实际两目标补表/精确重复、受控第二目标 DDL 回滚、其他客户端/模板/数据/身份漂移拒绝及清理。
- 该合同与 A151 都只操作本次显式拥有的隔离数据库/备份；不调整主运行环境或旧数据。A151 调用片段本身不需改，原迁移/恢复/fresh 断言不删。

## 必须保留并补到 V131 的负向验收

| 负向边界 | 应证明的行为 |
| --- | --- |
| 未知 V132 / suffix 中夹入未知、重复、倒序、缺 V130 / V131 置于 V126 前 | 完整 installed-order 验证拒绝，不先过滤未知行或排序修复历史。 |
| V131 success=false/字符串true、type=JDBC、错误脚本、错误checksum/字符串checksum、source SHA 漂移 | 每一项精确 fail closed；源字节负向只能用测试私有副本/受控读取，不能改历史迁移原文件造试验。 |
| installed_rank 非正/重复/倒退/非整数，version 非规范字符串 | 原拒绝保持；合法递增但有空隙仍可接受，不能误加连续rank要求。 |
| head131 下 V129/V130 metadata 缺失/重复/非末列/错误类型、default、notNull、identity/generated | 与原130同等拒绝，且旧备份已含不应有的列、其他列漂移仍拒绝。 |
| 未知catalog/不完整旧表/正常92表或受损92表冒称旧备份、无来源/错误UUID/不同run | 原来源和恰缺两表约束保持，不能仅因版本/表数放行。 |
| 失败与回放 | 离线拒绝必须发生在 mock transaction/pending/receipt 前；真实 PG 验证锁后漂移与第二目标故障全事务回滚；成功只加两张空 data-only 表，旧90表与注册/历史不变；receipt重复无二次修改。 |

## 最小执行与续跑策略（建议给 root 冻结，不是本代理运行）

先 root 收录失败父子/闭包安全证据并补三文件允许范围；实现后独立源码 review。每阶段仅一次受影响直接验收：离线 helper 合同，再现有隔离真实 PG 合同，随后标准 `area:production --only scripts/a151-material-scrap-migration-regression.mjs` 验证原阻断的真实历史恢复与 fresh 段。不原样重跑已经通过的批05前六项、不修改旧FAIL、不消耗或重跑 full。若 PG/真实A151发现新的具体失败，再按来源和安全责任处理，不预先扩大修复范围。

真实 A151 必须取得本run独立子结果、历史restore/fresh/repeat原断言、精确 DB/Redis/进程清理、全部正式父收尾和精确 source pins；仅 helper 合同通过不能承接 A151 PASS。共享 helper 变动后新续跑计划重新固定 HEAD/docs/源码pins；已通过业务证据按实际受影响来源承接，不把旧整包执行身份称当前 fresh。

主必要 82/97 只是已完成范围，剩 15 仍含 A151、原批05未执行7及06—08的2/2/3；后续按新失败安全闭合和最小差集续跑。最终 A220 full 仍 0/1、全172，A210 待验收和原历史 full1/1 FAIL不变。

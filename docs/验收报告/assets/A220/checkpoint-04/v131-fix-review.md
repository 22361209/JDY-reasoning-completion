# A220 V131 旧备份兼容窄修：独立静态 review

结论：**PASS，未解决阻断发现 0 项。** 当前实现精确纳入 V131，并完整继承 V129/V130 两列的旧备份兼容验证；没有放宽未来版本、来源、表形状或事务约束。此结论仅为指定最终 diff 的源码审查，**不是离线合同、真实 PG 或 A151 实际验收 PASS**。

本审仅读 `/tmp/a220-v131-legacy-backup-diagnosis.md`、docs/12 窄增补、三文件最终 diff 和必要直接上下文，静态计算下列候选 SHA；没有运行测试/语法门禁/API/DB/服务/浏览器，没有读私有凭据、原日志、归属/恢复快照，没有修改 repo。仅写指定 `/tmp` 清单及本报告；工具输出截断处仅补读必要上下文，未轮询实现或重审整包历史。

## 审查绑定

基线 HEAD：`39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`。批准只覆盖以下字节：

| 路径 | SHA256 |
| --- | --- |
| `scripts/helpers/legacy-backup-material-return-compatibility.mjs` | `46cb470511ed1366c220fc7e212da0d8687652abe391380ede5a99d9e213dc30` |
| `scripts/legacy-backup-material-return-contract.mjs` | `59ac518964ba4f2116fe01b88dd158f785e0e7271cff6a5fb06f55e0d44ee9c9` |
| `scripts/legacy-backup-material-return-pg-contract.mjs` | `b33b8613100f5ddb27da5beaa778bc37601c9b6d501669490cfdf37f4a68e899` |
| `docs/12-当前批次验收清单.md` | `7163ea69ef5d6d75f07cf0b27cfed54197e197be364efdf30c752c986d99e895` |

实际 V131 SQL SHA 仍为 `971405c7ec012b28a7f98c59336f075361eb537e66e3bd71f0cf3e021d309013`，与诊断已审核 pin 相同；三文件 diff 不涉及迁移修改或重放。

## 核对结论

1. **精确 V131 身份，拒绝规则保持。** helper 的 reviewedCurrentMigrations 仅追加字符串版本 `131`、脚本 `V131__document_action_permissions.sql`、数字 checksum `-585677237` 与上述 source SHA（:25）。`:51–83` 仍逐行验证正整数递增 rank、规范 version 字符串、布尔 success，检查完整 installed-order suffix，严格核 SQL/type、script、checksum 和真实源码 SHA。不先过滤/排序 history，不按 `>=129` 或当前目录自动信任未来版本。

2. **没有遗漏两项继承元数据。** helper `legacyColumnShape`（:282）明确 stock_count 适用于 `[129,130,131]`，purchase_return 适用于 `[130,131]`。原唯一、末列、JSONB/typeMod/collation、nullable、无 default/identity/generated 条件全部不变；返回的仍是剔除精确末列后的旧列形状，不向旧备份写入新列。92 当前表、90 旧表、恰缺退料两表及独立来源验证未改。

3. **原负向保留，V131 实際覆盖双列。** 离线合同的合成 history/checksum/template 和 public capture→inspect→prepare→apply→receipt repeat 正向均纳入 131。原 V129 后直接接 V131 仍以缺 V130 拒绝（:305）；原 V130 后未知 V131 脚本转为精确 script changed 拒绝而未删除（:347–349），另有真正 V132 的 ordered-suffix 拒绝。`[130,131]` 共用矩阵（:328–372）逐一变异两列的缺失、重复、非末列、旧备份已含列、类型/typeMod/collation/notNull/default/identity/generated，并分别通过 prepare 与 rejectBeforeMutation 验证早拒绝；不是只改测试标题。

4. **新增 history 类型/顺序拒绝准确。** V131 同时覆盖 wrong script/checksum/type、success=false/字符串 true、字符串 checksum、缺130、130/131倒序和131置126前。原 V126—130 正向、原 baseline/suffix/rank/version 负向、合法 rank 空隙、旧来源/manifest/CAS/receipt 负向没有从 diff 删除。真实迁移源码 SHA 校验继续由 helper 同一未变断言承担；本次静态审查没有执行源码漂移注入，也没有修改历史 SQL 制造测试。

5. **真实 PG 合同不跳过旧元数据实证。** :454/:467 两个正向和 :571/:577 两个 default 漂移拒绝分支均显式延伸到131，:667 的已审 head 名单只新增131。:685–690 仍读取真实 history 并调用严格 helper 验证，包含 type/success/checksum；不是从 A151 未包含 type 的旧公开投影虚构 type 证据。V123 来源捕获、classpath 升级、停止 backend、维护窗口、两目标实际补表和 receipt 精确重放仍完整。

6. **操作边界未扩大。** helper `applySql` 的锁后整状态重读/CAS、两张空 CTAS、旧90表及元数据保持、单事务回执未改。PG 的其他客户端/来源/模板/数据/身份漂移拒绝、第二目标 DDL 故障全事务回滚、成功后 public/live/未选备份与旧90表精确不变、两空表形状及 repeat 字节不变（:519–640）保持。新增版本不会重放权限 DML、写原业务库或修改旧备份列。

7. **docs/12 窄范围和计数明确。** 增补只授权三文件给 root，声明精确 pins/两 metadata/未知132拒绝与必要直接合同；仍只 A220 活动，不开新业务包。82/97、余15、批05原FAIL/6PASS/7未执行和4/10/full0/1明确写为当前增量，原42/97保留为历史快照；失败 plan05/回执不改写，不重跑已过前6项。

## 静态批准后的必要边界

按已冻结窄合同由 root 执行一次修后离线直接合同、一次隔离真实 PG 直接合同，再用新来源冻结补标准 only A151。离线 mock 不能证明 PG 锁/回滚；PG helper 正向不能替代 A151 的实际 historical restore/fresh/repeat。A151 必须有本 run 独立结果、完整 DB/Redis/进程和正式父收尾。原批05 FAIL、安全闭合及未执行事实保持，剩余15按新计划差集续跑，最终全172唯一 full 尚未执行，本报告不关闭主 A220/A210或升级整体完成计数。

A220_V131_LEGACY_BACKUP_STATIC_REVIEW_PASSED

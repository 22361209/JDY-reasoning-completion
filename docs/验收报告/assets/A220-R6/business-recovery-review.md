# A220-R6：A200 精确业务恢复程序独立复核

RECOVERY_PROGRAM_APPROVED

结论：未发现阻断本次执行的 P1/P2。批准范围仅为父 run `554e500eaa3b48348f084105176db0b7` 下 A200 `A200-872027363530` 的已绑定 **12 表13行、锁0**，由 root 按既定 live claim 先 rollback、实际独立读回成功后才 commit。不是业务门禁通过，也不批准跳过回滚、扩大行集合、删除日志/身份/角色/账套、A196 DROP 或最终锁释放。本代理未执行任何恢复、DB/API/Docker/信号或门禁，仅只读源码/已保存证据及内存比较、SQL字节计算；唯一新增本报告。

## 精确批准针脚

| 项目 | SHA256 |
| --- | --- |
| `/tmp/a220-r6-restore-business.mjs` | `f6513daab44db8b5707634b644fc20097d4267eb6e3d456abda8a9d1d15c6f0e` |
| `business-inspect-03/snapshot-private.json` | `3e03065cf051125d9bd8dd01f39f2bb482571ebda09494ec310700cc604d0d86` |
| `business-inspect-03/queries-private.json` | `98ff82c17a624aef6d8ae7103f7a8398a07e8f19980c51b1c80c7a6f1b637ac1` |
| `business-inspect-03/metadata-private.json` | `f520673c414d53268b17483c1d168b0a30d0dd30494fdf9540a25dc98c0e5a24` |
| `business-inspect-03/safe-summary.json` | `9cbd4408f39e396b5bca1b8fe9cc91fa5e163c45c1a0d1c76a43aac240ea25ff` |
| `/tmp/a220-r6-business.mjs` | `47b35abcad8b901480311d936f5b1bb97b9fb7a8175b7a7a01a49d019ea0d774` |
| `/tmp/a220-r6-context.mjs` | `8a7679495347905683c06d431d1c54421924289582f546fcfcab73084f5bf881` |
| `business-bind-02/binding.json` | `11f049ef3f2b19e1c5a82ed55cbca42205c29f925087b2ff3d0148c37a252134` |
| `control-01/parent-fence-safe.json` | `e8e6495b13b9a9c71920e519dc8bcf336806b3c91b970a0fcbfcf209c517bfdb` |

上述省略目录均在 `/tmp/a220-r6-` 前缀下。binding 实际记录同一 run、controller PID90606/epoch1、相同 snapshot/query/program SHA。父 fence 文件实际 response 为 CLOSED/activeCount0，针对原 generation1172；禁用1174 tombstone 与 A200 admin absent 是首次实测及后续全表保护中的状态，不重新开门或新建身份。批准不延续到源/针脚变化、新 claim 或新快照；变化须明确重新绑定。

## 13 行与缺日志的限定替代证明

承接 `/tmp/a220-r6-a200-inspection-review.md`（SHA `215db7f5218c4cbfe6cd5509a58d432e3c527d946fba4a2b0b14ab3977d3f2c3`）的原三份保全文件逐 SHA/内容核验。本次03完整 business 与首次实测深度相等：7个随机种子 UUID、领料头/行、退料头/行、2条库存流水，共13个不同UUID；两头 id+billNo 同原成功 HTTP ownership。源链、公共账套库存scope全部匹配。

领料 AUDITED/10、退料 AUDITED/3；流水仅领料AUDIT -10与退料AUDIT +3，余额43、材料净已领7、任务3.5套，符合冻结源码 :129–161。原 validate 在第一条 SAVE 日志缺失处提前抛错；本复核没有把其后流水断言算成已执行，而是对保存的完整行独立核对来源头/分录/物料/仓/单号与scope。

该本run的随机种子、原 `wx` recovery文件、仅成功HTTP之后写出的两份 ownership、当前精确源链与数量关系，足以替代缺SAVE日志用于归属。父实际辅助身份闭包及原helper的精确actor删日志代码提供合理解释；没有逐条原日志差分，**不宣称已证明所有历史日志的具体删除事实，也不恢复/补造历史日志**。例外只适用于这13行；当前全部非owned日志纳入保护，恢复程序没有日志/身份SQL。原A200失败、父130、缺SAVE校验失败保留。

## 03 补采覆盖了先前具体缺口

1. `/tmp/a220-r6-business.mjs:31–33` 的 capture 在同一 REPEATABLE READ READ ONLY 事务、同一 SELECT 中返回完整 business/metadata/references/protected/sequences。前置目录采样用于生成SQL，再要求 capture 内 metadata 深度相等；不是用首次多事务读数冒充一致快照。03 business 与首次全量相同。
2. metadata 实际为105个非系统普通表，全部public；无分区/继承、RLS/forceRLS、rule、event trigger。表清单、列/类型/默认值、约束、非内建trigger及函数、7个序列元数据完整保存。references/protected/query锁表集合与这105表完全一致。12目标均有UUID `PRIMARY KEY(id)`。
3. 我从实际metadata重新枚举出指向12目标的 **98条 FK**，约束定义与首次清单集合相等；全部引用 UUID `id`，全部validated、无初始deferred。故对全表整行JSON中的精确目标UUID扫描，能够覆盖本次98条FK来源；不需要在已经证明覆盖的同一时点再重复98条计数SQL。
4. 保存的 capture 确有105个全文谓词。模式集合独立比对为21个字面量：13不同 owned UUID、5 seed code、2 HTTP billNo、原owner UUID。全部只含字母/数字/连字符，连字符不处于字符类，无未转义regex元字符；`|`仅用于并集。UUID类型的JSON表示规范化，现有FK均以UUID id引用；已列无FK source_bill/source_line/reversal/target/aggregate UUID和精确code/no同样被覆盖。无边界的子串匹配可能保守多报，但不会漏掉这些完整标识。**文本扫描只用于发现引用，不用于扩大删除授权。**
5. references 的13个命中逐行深度相等于 business 中对应 owned 全行，外部0，包括同12表的非owned行；其他表没有本run精确标识。由此也排除报废/完工/请购/BOM行/计划行/其他库存来源等本次外部依赖。若以后换成非UUID键或不同表域，本结论不能自动复用。
6. 本次目标四个trigger实测均为 `trg_fill_product_material_snapshot_attrs`、tgtype23、enabled O，定义为 BEFORE INSERT OR UPDATE OF 四字段，函数与V69用途一致；本次DELETE不触发。全105表实测无自定义DELETE trigger。原内建FK行为仍启用，内部精确拓扑和外部0负责约束，不禁用任何FK/trigger。safe-summary原pending字段不改写，由本报告关闭这项静态审查。
7. 非owned保护逐表全行稳定排序PG canonical SHA+count，**只排除精确13个PK**，12表其他行仍纳入；日志/锁/原身份/角色/权限/账户/号码规则等全保留。7序列实际lastValue/isCalled/logCount同捕获。它们是恢复前实际基线，不声称是A200 seed前完整原库，也不回退已经消耗的号码。

## 一次性程序的交易与证据闭环

- `restore-business.mjs:15–29` 使用固定全新阶段目录，验证私有文件与SHA；snapshot/query均固定，bind另实际读回完整snapshot深度相等并由PG在同一SELECT返回canonical SHA，避免应用端numeric序列化改变CAS。rollback/commit要求同run、同live controller/epoch、同source/program/binding和同当前完整snapshot。
- `:30–35` 将本报告SHA及确切程序/快照/批准标记绑定。commit只能读取固定rollback阶段成功回执，并要求相同binding/review/program、独立读回成功、13行。创建输出目录前已强制bind/rollback/commit的准确argv长度及所有输入SHA为64hex；不能省略参数绕过通用priv的可选hash。root传实际binding/review/rollback文件SHA。
- `:37–50` 写前再核live claim；SERIALIZABLE事务，105实际表全部取得 SHARE ROW EXCLUSIVE，lock_timeout3秒，statement_timeout30秒。锁覆盖目标和本次全部引用来源表，对普通表DML冲突，防止无FK新写入在检查/删除之间穿越；事务开始后完整PG SHA必须等于绑定快照。表/源/容器/活owner漂移或锁冲突应失败，不放宽、不中断其他未知会话。
- `:38–47` 按原内部依赖顺序对12表精确UUID DELETE，每张表立即GET DIAGNOSTICS校验预期行数；库存流水2，其余11表各1，总13。锁0无需DELETE。两次完整capture分别在删除前后；事务内要求business/references全部空、105表outside/metadata/7序列完全相等，禁止因CASCADE/SET NULL静默改到非owned行。
- `:49–56` rollback必须先实际ROLLBACK，再新连接读回完整snapshot+PG SHA都恢复；commit之前再次相同全量验证，提交后新连接实际读回业务/引用空且metadata/outside/序列相同，再verifyClaim并保存私有after和最终receipt。交易中已做完整after验证；没有把期望空对象当实际after。
- 原120KiB guard保持在sql及交易构造入口。已保存capture实际56,201字节；按本次固定query/owned/binding纯文本重建估算rollback **118,910**、commit **118,906**字节，均低于122,880。程序仍以真实最终字节数二次硬检，不以估算替代。没有执行这段SQL或恢复入口。
- 发生任何命令超时/错误或commit后读回失败时保存私有stdout/stderr/message，外部只简码并保留canonical；不能凭exit失败推断未commit，不能无inspect重试。现有固定新输出目录阻止同阶段盲重跑。

## 审批边界与剩余事实

这是本次已冻结具体程序的执行前独立审查，不是 rollback/commit 实测成功。root接下来只能按上述针脚执行；实际演练/提交及恢复后的读回结果要另行保留。既有应用与suite源冻结、无新的DDL/角色/服务操作是当前R6边界；若外部状态变化，程序须拒绝，不据本报告豁免。

inspect-01的trigger零假设拒绝、inspect-02的sequence composite查询失败均为只读失败，保留原记录；03以实际trigger动作和明确sequence字段补齐，未删除旧失败。A196独立库处理、artifact保全/恢复、签名ledger与Docker ACK收束、最终owner迁移/锁释放仍由各自R6步骤负责。只有实际恢复全部完成才可记RECOVERED；不得把原父或A200补记PASS，A220主包仍按原未验收状态继续。

最终针脚补记：本轮仅新增模式对应精确argv/64hex检查、bind输出与读取路径改02；将这三处反变换后源码SHA逐字节等于先审版本73e4d289631be34404669f7c3688dbafa642bbf812677843403a57414f882c2e，交易SQL/删除/CAS/读回均未变。bind02与bind01除programSha/checkedAt外所有字段相同，PGcanonical相同；旧bind01保留，批准仅针对上表新f6513daa程序及bind02。

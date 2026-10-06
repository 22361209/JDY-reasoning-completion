# A220-R6：A200 首次实测快照独立复核

只读结论：**13 行的本 run 归属有足够具体的替代证明，可作为 R6 精确恢复候选；首次 inspect 本身尚不足以执行 DELETE。** 仍须补齐同一事务快照中的实际入向行、无 FK 关系、完整相关元数据与非 owned 摘要，再审已绑定该快照的 rollback/commit 程序。原 SAVE 日志校验失败应原样保留，不修改旧 A200、不补造日志、不把恢复记为 A200 PASS。

本复核只读取文件、源码并在内存比较已保存 JSON；未连接 DB/Redis/API/Docker、未执行恢复/测试/进程操作、未改 tracked。只新增本报告。

## 已绑定证据与实际成立的范围

- `safe-summary.json` SHA256 `36cfcc39e44a05163e9aad3ff1ec30098555b0aec236d9134aafce54617c89f9`。
- `/tmp/a220-r6-inspect-01/inspection-private.json` SHA256 `202386d17e38fb1005530982f61f1587a92cecdc791f210cc92ea5aa89dbe431`；safe 的 recordSha 与实际字节一致。
- 原保全 index SHA `3de8143939085336a6b90dbd56ab3795f6cebde8d9354039f8cd86d116fef20c`。三份原 A200 文件各自 SHA 与 index 一致、内容与本次 inspection 对应字段完全相等：fixture `0e40d4837c679b885b7cebc4417507975b160637073722dfc6608df48fd91c60`；issue `68a6268c4f915c3bc56f770b51df343183512be81ab239434c02d08f33153af6`；return `51ead0100c3bc549f6ca8af61535629c619b5a53095c2c6bb82b1470b76d0d08`。
- 原 A200 源码 SHA `5d912ab3d4569b4eb93d4cb6e21f6d22bba6b9172812ed28f75884d2f42d2b24`；本次 inspect 源码 SHA `50fcccbe6e3eeef785bec593cb9dc36e7086855de8f5b76e253996fb2f3a5b62`。
- 12 张业务表共 13 个不同 UUID：7 个原种子记录、领料头/行、退料头/行、2 条库存流水；编辑锁 0。没有以整张表或前缀代替删除集合。
- 7 个种子 id、5 个 code/单号链与原 fixture 相符；两单 id+billNo 与原 HTTP ownership 文件一致。BOM→物料、计划→BOM/物料/仓、任务→计划、材料快照→任务、领料→任务、退料→领料、两分录→头/物料/仓、退料分录→精确领料分录的全部关系吻合。
- 原校验在源码 :87 第一次缺 SAVE 日志处抛错，不能据此声称其后 :90–91 已通过。我在内存另核两条 txn 的 type/header UUID/billNo/line UUID/product/warehouse，全相符；锁为空。余额和两流水 account_set_id 均等于本次实际 public/BLD-TEST 账户 id，补上旧 validate 未检查的 scope。
- 实测领料 AUDITED、qty=10；退料 AUDITED、qty=3；流水仅 AUDIT：领料 -10 后库存40、退料 +3 后库存43，无 reversal。余额 onHand/available=43、reserved=0；材料 required=10/issued=7；任务 qty=5/issued=3.5/completed=0；与源码 :129–161 唯一种子/领退料路径一致。时间位于本 run 业务窗口。**这是当前数据库状态证明，不替代缺失的浏览器断言回执。**
- 原公开账套仍在；精确 A200 admin 不在已知用户结果中、窗口内两类 A200 identity 候选0；parent 保留禁用 tombstone，active/roles/grants/scopes均0。日志当前查询结果0。检查没有授权再次清身份、删 FINANCE 角色或公共账套。

## SAVE 日志替代证明的判断

原源码 :120 在 seed 前以 `wx` 保存随机 UUID/code 与 owner；:131–135 仅在领料 HTTP 成功后保存 id/no；:154–157 仅在页面保存退料 HTTP 成功后保存 id/no。三份文件的本 run 来源、保全 SHA、当前完整源链和数量关系构成独立于日志的具体归属证明。父原辅助身份闭包加 `regression-auth.mjs:1569–1615` 的精确 actor 日志删除语义，可以解释当前 SAVE 日志缺失。

因此，**本 R6 可以显式采用该证据链作为缺 SAVE 日志的恢复例外，而不需要重造日志或重跑业务**。但没有逐条原日志/父删除行差分，不能宣称已证明每条历史日志的具体删除事实或恢复前完整日志原样相等；本次仅保护实际 inspect 时全部非 owned 日志。替代证明只覆盖归属，不豁免外部依赖、并发静止、CAS 和回滚演练。候选中的任一行或关联变化，必须拒绝；不可接受“只要相同 run 前缀就删除”。

## 恢复前最小必补 SQL / 读项

以下是必须实际读出的事实，不在本报告执行 SQL。变量均来自已验证的原 fixture 和本次完整 snapshot，不从用户文本或宽泛 LIKE 猜测。

1. **一致快照。** 当前 `/tmp/a220-r6-inspect.mjs:13,35–44` 每次 read 单独 `BEGIN READ ONLY`；首尾 business 相等不能证明中间 metadata/outside/依赖来自同一时间点。补采采用同一连接 `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`，以一次事务产出 rows、关系、schema/catalog、保护摘要；各必要表/列缺失须报错。实际写事务之后仍需锁内重验，不直接沿用此读事务的时点。

2. **98 条实际 FK 的引用行。** 初次 `foreignKeys` 只有约束定义，尚未执行引用查询；不能把 foreignKeyCount=98 当 external=0。对每条 conrelid/confrelid 读取有序 conkey/confkey（复合键配对）、namespace/OID、update/delete 动作、deferrable/deferred/validated。按目标精确 owned PK 集合及其被引用列执行 `SELECT to_jsonb(src) FROM source src JOIN target dst ON <每对 FK 列相等> WHERE dst.id=ANY(<该目标精确 owned UUID>)`；源 schema 不限 public。用源实际 PK 与本次集合分类：内部边允许，集合外行必须0，包括 CASCADE/SET NULL。初次 FK 分布为 product38、warehouse38、BOM6、issue5、return1、plan4、task6；补采清单须相同或明确拒绝漂移。BOM行、计划行、完工、报废、请购、其他任务/单据等均不能自动扩入删除集。

3. **最少无 FK 反向查询。**

   | 表/范围 | 精确谓词与接受条件 |
   | --- | --- |
   | production_material_return_line | `source_issue_line_id=:issueLineId`；仅已绑定本 returnLine 全行，集合外0 |
   | production_material_scrap_line | 同谓词；必须0，即使其头 VOID 也不忽略 |
   | inv_stock_txn | 原 product/warehouse 候选与 `source_bill_id IN(:issueId,:returnId) OR source_bill_line_id IN(:issueLineId,:returnLineId) OR source_bill_no IN(:issueNo,:returnNo) OR reversal_of_txn_id=ANY(:twoTxnIds)` 取并集；严格等于本2条全行，不能遗漏异物料/仓或异scope的来源引用 |
   | ar_receivable、ap_payable | `source_bill_no IN(:issueNo,:returnNo)`；均0 |
   | sys_outbox_event | `aggregate_id=ANY(:allOwnedIds)`；0，不自动把 event 归 owned；若其他明确逻辑来源列现场存在，单独精确审查 |
   | sys_operation_log | 每个实际存在日志表按 owner/parent 精确 actor、所有 owned UUID target、原5 code+两单号 target_no 的并集；当前初次仅public且target只覆盖两头，尚不足以排除其他actor操作种子或分录 |
   | doc_edit_lock | 原 holder 精确 UUID 或两单 `(document_type,bill_no)` 精确键；仍须0。锁0就不发任何锁 DELETE |

   按代码/单号发现的额外记录只是阻断证据，不能自动删除；特别不把无FK关系等价成任意 JSON 文本 UUID 搜索删除。若实际 schema 清单存在相关注册租户/跨schema引用，则上述必要表按该实际清单补查并纳入保护；缺表不伪装0。

4. **元数据与 trigger 适用性。** 初次只有105个 public 普通表的 OID/RLS/trigger count/rule count，无列类型/PK/完整约束定义/trigger定义/继承分区等。已见19表各1个非内建 trigger，其中本次目标 `production_plan`、`production_task`、`production_task_material_snapshot`、`production_material_issue_line` 各1。应读取 `pg_get_triggerdef`、tgtype/tgenabled/tgfoid 和函数定义/固定SHA，连同实际列/PK、约束、规则、继承/分区/RLS固定。源码 V69:82–86 定义的是 BEFORE INSERT OR UPDATE 的快照填充 trigger，若现场完全匹配则本次 DELETE 不触发，不应因 count>0误拒；不能仅凭源码假设现场相同。禁止临时禁用 trigger/FK。此恢复仅DELETE，event trigger 对 DDL 无直接触发，不增加不必要 DDL。

5. **非 owned 摘要。** 初次 :41–43 已正确按各表精确 owned id 排除、105个 public 表其余完整行稳定排序后由 PG 计算 SHA，未把12表整个排除；这部分方向可承接。但须与以上rows/metadata同事务重采，补每表count和固定表清单，纳入实际相关跨schema表；锁/日志/共享身份/角色/权限/账户授权当前全保留。号码规则/序列若可能受写操作或trigger影响，单独固定，不重置已消耗单号。PG返回canonical全值+SHA，避免 Python float 重序列化改变numeric scale。敏感身份/会话相关摘要与原行仅留私有，不公开。

6. **身份不重开。** 首次identity候选谓词仅窗口内`r_a200_ui_%/r_a200_denied_%`，是发现补证，非签名ledger替代；已知admin UUID absent、parent tombstone状态及原父auxiliary closure应绑定同run再次核对。若无原低权精确UUID，不从username前缀创建删除授权。此13行清理不需要登录/新身份/更改角色、grant、scope；相关原表全摘要保护即可。并发静止、父/子/签名spawn与Docker lease、live claim与 CLOSED fence由root现有R6上下文证明，不将本报告当成运行时检查。

## 补齐后的最小恢复门槛

只允许按原 cleanBusiness :101 的内部拓扑对这13个精确 UUID 删除；原共享库/schema/账套、主资料既有引用对象和角色保持。写前在活claim及既定静止条件下取得目标/相关引用的有界锁，重读完整rows/metadata/关系/outside匹配；仅行锁不能防无FK新插入的phantom。不存在外部引用后执行一次 ROLLBACK 演练并独立证明13行全量及outside/metadata恢复；commit绑定同一快照、程序SHA、授权与成功rollback回执。120KiB上限、精确行数13、锁0、无日志DELETE保持。提交后同连接真实readback再独立读回清0且outside不变，方可声明该业务恢复完成。

本报告不提前批准尚未完成的补采或恢复程序；root正在补的完整一致snapshot若满足以上具体项，即不再因缺SAVE日志单独阻塞归属。父/子原FAIL、A196独立恢复和最终suite release的责任不随13行业务清理消失。

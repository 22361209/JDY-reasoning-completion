# A220-R12 A112 owned fixture 独立静态审查（最终增量）

结论：HELPER STATIC REVIEW PASS。此前R1—R5具体问题已在当前字节中关闭，本次helper增量未见剩余实现阻断。这里只接受helper静态实现；main接线、受控SQL调用者/进程身份、完整规模SQL实长、真实PG与最终selected仍各按既定合同取证，不代表A112业务PASS或R12验收。

最终文件 `scripts/helpers/a112-owned-fixture.mjs`：SHA-256 `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52`，32721字节、407行。此前初审5300a21e、修订fb689475和ec5a28e/04dc507f/825c4c49均不是当前接受字节。仅只读本helper及直接相关生产源码/当前合同；未运行helper、门禁、SQL、DB、API、浏览器或进程，未读private，未改repo。R12当前第1/10检查点、full0；A220 main9/10/full2/2、原18包12/18及两次full失败保持。

## 发现与关闭

1. 空owned集合/NULL保护：12行空列表现为零行子查询，121–134行各类排除为NOT COALESCE(...,FALSE)或IS DISTINCT FROM。初始无documents时，原头/行/txn保留在protected；非自有NULL来源也不会因SQL三值逻辑被漏掉。原IN(NULL)缺口关闭。
2. actor日志阶段：178–181行冻结一次已确认初始SYSTEM/LOGIN，323–331行保持该完整行并只承认自有单据对应新增AUDIT，清理SQL对全部actorLogs作前后完整CAS，verifyAfterActorCleanup才要求日志归零。与CurrentSessionService:438–441/1060–1073及BillLifecycleService:152–159/822–832对应；不能提前删日志或用宽泛数量代替身份。main应复用一次确认cookie，不得借此默许额外LOGIN/LOGIN_REPLACED。
3. 单次COMMIT/未知失败：cleanup入口拒绝commitAttempted或cleaned对象，SQL构造及UTF-8上限在真实尝试之前，持久化commitAttempted后唯一执行；SQL/JSON/receipt/after异常保持unknown并禁止重放。曾提出的SQL换行疑虑是外层工具转义显示误读，已撤回，不计作缺陷。
4. R4完整恢复证据：115–118行state包含cleanupBefore/cleanupReceipt/cleanupAfter；recordBefore现在紧接capture、早于validateA112CleanupSnapshot；receipt及after均立即私有保存后再断言（392–403行）。原先名称为cleanup-frozen但实际未保存current、成功才保存after的缺口关闭。失败观察不因断言丢失，也不会进入公开evidence。
5. R5外部引用范围：cleanup needle包含actor UUID、username、全部自有头/行UUID与单号、已确证inv_stock_txn UUID。递归JSON字符串等值检查只拒绝非自有行中的引用，不清外部引用行、不扩大owned图。原缺actor.username/流水UUID的问题关闭。

## 本次新增请求与数值约束

- 18–23行响应匹配限本机127.0.0.1:5173/8080，仍只按GET/path/期望query选响应；HTTP状态、total、UUID/单号/行数继续由后续强断言判断，未过滤失败状态制造PASS。
- 26–37行assertA112MutationIntent只允许POST，绑定仍pending的CREATE/AUDIT意图；CREATE精确family/draft路由和完整请求body一致，AUDIT精确已登记返回UUID对应文档的billNo/audit路由且无body。未知/已提交/已清理状态拒绝；没有增加业务路由、重试或宽泛写入权限。此函数定义本身不等于main已正确接线，本轮按约定未重审main。
- 172–175行在CREATE之前拒绝非safe-integer的原种子余额/版本；编号比较也要求safe整数。仅此表格夹具的整数种子要求，不是生产数量规则、四舍五入或对分数量近似。唯一8单位RESERVE及补偿仍完整比较其余余额列，version/time明确前进，不伪称恢复旧metadata。

新增的91–104行metadata还冻结schemaOwner/schemaAcl、relationOwner/ACL/persistence/tablespace及原OID/列/约束/index/trigger。它只增加只读CAS事实，不修改权限；PG通过同一个表达式取得自建schema初值。owner/ACL变化不会被采纳为新的清理授权。

## 保持的清理合同与限制

CREATE完整回执和实际返回UUID/单号在检查前保存；CREATE/AUDIT未完整确认、未完成意图、unknown写、原promise未结、browser未关闭或fence未CLOSED/active0均不得清理。25–89行tracker保留原promise，request同步登记到response.finished/requestfailed，不把10秒观察超时当作取消操作。main还须实际登记Node body读取及真实调用者关闭，不能只传字面true。

capture在repeatable-read事务内读取105表原行保护、完整自有图/摘要、balance/numbers/actorLogs以及DB/schema/context。清理SQL锁定105表，执行前后完整CAS，按txn→通知行/头→订单行/头→报价行/头逆序精确删除并核计数；唯一确认RESERVE补偿reserved−8/available+8、onHand不变、version+1/updated_at=transaction_timestamp。序列只核对并保留已确认合法递增，SQL不回退编号。生产InventoryTraceLifecycleService:40–50的历史拒绝未改，也没有借业务DELETE绕过该guard。

生产NumberingService:82–95允许max(编号当前值,已有单据高水位)+1；本fixture只接受冻结起点后连续分配。真实运行须符合其三类固定编号前置，发现不一致要失败保留，不能改生产编号或回退序列。这里未读实时序列，也不声称存在现场不一致。

SQL按UTF-8严格小于120KiB，继续受控psql -c，不引入stdin、拆事务或放宽守卫。静态上限检查不是完整25订单+通知+报价+27行日志场景的实际长度证明；由原定离线/PG合同与实际入口提供证据。sys_user/role/grant/scope由原actor fixture拥有，helper的业务图/actor日志归零不能单独冒称身份/Redis/进程全部清除；仍须原actor cleanup及标准父十项闭合。

root已告知一次离线28 checks PASS，但本轮未读取该门禁回执，故不把它写成本代理独立实际验收；PG/newselected尚未执行。后续独立wrapper审查与门禁预算不因本静态PASS增加。

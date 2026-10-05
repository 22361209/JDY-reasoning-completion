# A220-OUT-01 本轮业务恢复独立静态审查

最终结论：**三文件静态审查未发现剩余 P1/P2 阻断；首轮三项诊断/范围绑定问题已窄修并复核关闭。** 可以进入 root 独占的 claim + inspect，并在实际快照及回滚结果获核对后按既定三步执行。本结论不是恢复运行 PASS，不能据此声称数据已清理。本审查只读代码与指定证据；未运行恢复、DB/Redis/API/浏览器、测试或仓库写入。

范围固定为父 run 3aefbca6e17245eb80810a39e2595a5f、子 c954baed9be1276f、owned schema tenant_a220_a220_main_f5552a218be7b6be 的36行与1锁。本轮不关闭身份、不删除角色/schema，不处理父锁最终释放。

## 已核证据

- parent-log-delta.json SHA 42d168bebdb1c884d9bccc8f18ae3c901771c438e269986be7cf4abf590c1777。
- ledger-observation.json SHA 54d2c72c0754375df9024146f77beffca41f7891da41eb3db9704f59911f940d。
- readonly-recovery-state-01.json SHA 4d6baee4ad3ce2170d4515c82f0d7d28bd1d19279a9f53d9d83ccbd46b7e1bf1。
- live-business-01.json SHA 2f612545fa9ba18bcf1a75f95d9d467ced5d3ecb662cfe00a43d8efc597f1355。
- 上述四份文件均私有权限。联合原子最后journal的fixture.expected逐行比较，sales_order仅1行的status/updated_at/version变化；sys_operation_log旧22行→15行，即8条缺失和1条新增，其余已存在日志完全相同；其余业务表全行相同。总数36，锁1。
- 成功 browser reverse RECEIPT 唯一、HTTP200；响应ID及DRAFT与该行对应，旧AUDITED，version+1；新增日志actor/target与回执对应、success=true、after_state DRAFT。缺8日志由固定父cleanup证据限定为owned admin。未据此允许任意日志消失。

## 当前 checker/controller 审查

采用原套件owner快照、原验签fixture ledger、原execution baseline；固定父PID已退出、childPid0、子账本空、诊断中收束/完整性/无敏感残留为真。实际源码必须匹配冻结执行baseline b47ec9db3fd0455e60c96c0afe826f535677e78a5202937a47294d808eb1d17f，不允许以新干净提交绕开。

6 ledger身份状态和摘要固定；creator应缺失，自有admin当前gen2，4角色当前gen0，父tombstone当前gen1138；最新claim绑定同owner、存活PID及进程指纹、精确9个generation target。使用原CLOSE_AND_DRAIN并要求CLOSED/activeCount0，不OPEN、不登录。关闭前后再次检查身份元信息与同claim。

controller只从stdin按inspect→rollback→commit推进，commit绑定成功rollback receipt；没有自动业务删除。authorization固定快照、Python/checker/controller SHA、claimepoch/ownerPID/指纹、身份快照、执行baseline及缺日志证据。validator要求Python的父进程是本controller，并复验live claim。macOS checker入口及authorization路径已用realpath兼容/private/tmp；controller输出入口只接受明确/tmp新目录。

## 首轮发现及处理

1. P2：controller原失败分支丢Python stdout/stderr/error.message，且main.catch未关闭stdin，可能失败后仍停留持有claim。root已补0600私有完整进程错误和failure.json，catch/stop关闭readline+pause/destroy输入；静态复核修正成立。
2. P2：原parent generation仅要求>=ledger，可能在授权启动时把新代际自动并入claim；baseline未显式钉到已审b47e。root已固定parent1138、targets9、baseline与retained及固定b47e都相等，静态复核成立。
3. P2：proveClosed原allSettled只保留FENCE_CLOSE_FAILED，丢每个helper实际reason/cleanup。已补每个拒绝的userId/name/message/cleanup至error.cleanup；controller私有failure保留，checker CLI也写授权私有目录validator-failure文件，stderr仅简码。已复核实现及writeFileSync导入，关闭。

## Python 最终审查

`/tmp/a220-out01-recover-owned-business.py` 第80–126行从原journal expected及唯一真实browser reverse200回执构造完整允许状态：只把指定sales_order的status改DRAFT、version加1、updated_at绑定同事务操作日志时间；新增日志必须具有精确完整字段集合、原RV身份、单号/ID、tenant、before/after和success。缺8日志必须是固定admin且原存在行未变。最后要求完整派生rows等于固定live证据，再要求当前DB捕获等于该派生状态（152–153），没有用“现场现状”替代独立预期。

第118–125行编辑锁完整行绑定指定salesOrder单号、同RV、最后一次成功acquire回执、30分钟间隔和响应毫秒精度；snapshot/rollback/commit均带固定lockKey。初始owned证明SHA、schema OID、92表集合、完整schema metadata、数据库身份和启动时间被验证（136–154）；编辑锁表非RLS/触发器/规则/继承，incoming FK为0，活动event trigger为0。业务表原入向FK集合固定，删除涉及的表与引用表均加锁。

第170–175行在只读同一SELECT取得PG原生JSONB value与sha，先将完整value与已核before相等，再用于事务CAS，避免Python往返numeric scale使摘要不一致。第177–189行SERIALIZABLE事务、5秒锁等待、30秒statement timeout，对原表及入向依赖ACCESS EXCLUSIVE、账套表SHARE；写前核整行digest/拓扑/账套/锁完整行/数据库/outside状态。只删完整CAS所绑定锁1行和固定rowIds共36行，逐表检查受影响行数；自引用仅放过同一批准批次ID，外部或批次外引用仍拒绝。结束前要求所有目标表为空、锁为空、outside不变，rollback分支实际ROLLBACK，commit实际COMMIT。

第146–151行outside包括不在业务列表中的owned表（锁单独覆盖）及105张public表完整行摘要；第188–194行事务内和读回均核outside不变。对主包原业务表及原角色/权限/目录的protected摘要也保留，source pins的5个转换/日志/锁相关文件已独立读取核SHA无差异。执行不删身份、角色、账套或schema，不重置序列。

第160–169行完整inspect record与已审snapshot字节SHA绑定；commit必须提供此前严格相等的rollback receipt（含rowIds、lockKey、restoredLockCount=1、outside不变和全部行恢复），不能跳过rollback。第190–196行120KiB按UTF8 byteLength在transaction intent前拒绝；事务前后复核Docker身份和live同run claim；最终全量readback只允许rows/locks出现批准的空变化，然后写唯一wx回执。macOS Python传给checker的authorization.resolve由checker realpath目录校验接受；Python输出snapshot/receipt保留controller传入的/tmp路径，双方路径合同一致。

异常不返回成功回执，私有诊断保留并标UNKNOWN直到独立读回；本次静态审查没有执行SQL生成器或任何恢复分支，因此未宣称实际SQL长度、锁可取得或事务运行已通过。若实际失败，应按现有停止/保留证据处理，不能盲目重试。

## 最终冻结来源

| 文件 | SHA256 |
|---|---|
| /tmp/a220-out01-assert-live-recovery-claim.mjs | 87d7b48b468f789a35ec13d2e356b831b75d1c2bf1416edca84e5b2488315da4 |
| /tmp/a220-out01-recovery-controller.mjs | 04836306b14c4132d3f868dd142b7e10b1b3cf99161d9872fb5b762de9d18722 |
| /tmp/a220-out01-recover-owned-business.py | 5d220a1ee15350308606bfd1aa69807178b7f8de090f32f7cc4723c611166c68 |

checker中的Python SHA已实际替换并匹配。上述source binding/claim与私有evidence只用于本run；最终身份关闭、角色/schema删除及套件release由独立后阶段承担。本报告没有复审那些脚本，也没有宣称36行/1锁已删除或恢复完成。

## timestamp 窄补审（首轮 inspect FAIL 后）

结论：**该兼容修复未发现 P1/P2，可按原边界使用新 claim + 新 inspect 目录继续；不得承接旧 SHA 的授权或快照。** 首轮失败保留，不能改记为通过。

已读 `/tmp/a220-out01-recovery-inspect-root-01/failure.json`：mode=inspect，ValueError 为系统 Python 不接受 `2026-10-05T20:52:51.53786+00:00`。该目录只有 failure.json，没有 transaction-intent；原源码中 derive() 先于container/db/read，故这个异常位于业务恢复脚本任何SQL之前。controller-root-01 保存 running-inspect 失败、子exit1、私有进程诊断和原三文件字节。这里不否认controller此前已获得claim并执行获授权的CLOSE_AND_DRAIN，也不把无业务SQL误写成零运行副作用。

已独立读取旧5d220a1e及新Python，完整AST移除timestamp函数后相等。唯一函数差异为：严格匹配完整ISO字符串与必需时区后缀；小数秒只接受1–6位，右补零到6位而不截断原精度；仅尾部Z转换+00:00；时区小时<24、分钟<60，非法日期时间仍由fromisoformat拒绝。该函数只解析比较值，没有改数据库timestamp字符串、原row/full-row CAS、反审/锁的既有时间约束或恢复范围。此修复能将已见5位53786精确保留为537860微秒。

作者已通过本次直接交接消息报告：使用实际 `/usr/bin/python3` 仅提取require+timestamp纯函数，5位/6位/3位/无fraction/1位Z/微秒Z共6正例及5非法输入拒绝均实际通过；没有import或运行恢复模块，无SQL/API/DB。该纯测试执行归作者，本代理未复跑；截至落盘时未收到独立测试结果文件，故不将其写成本代理独立执行PASS。函数diff、AST边界、失败证据及source SHA为本代理实读核对。

根节点只更新checker的C.pythonSha这一行，已与epoch1保存字节做完整diff确认；controller与保存版逐字节相同。原三文件及旧Python单独副本均保留。

本次有效冻结来源替代上表运行输入（旧表为首次静态审查历史）：

| 文件 | SHA256 |
|---|---|
| /tmp/a220-out01-assert-live-recovery-claim.mjs | ffe64dceedeaef6b92f20fc628c7fb9e058812e04dae69c9c30b082f178797bb |
| /tmp/a220-out01-recovery-controller.mjs | 04836306b14c4132d3f868dd142b7e10b1b3cf99161d9872fb5b762de9d18722 |
| /tmp/a220-out01-recover-owned-business.py | f31d3ff7a411e7542138287a6a908a039872978382814ad2308d79714a76d783 |

仍未执行恢复，尚无本轮inspect/rollback/commit成功结论。新inspect后仍按原完整快照审读及rollback-before-commit条件执行；身份关闭、role/schema及最终release范围不因本修复改变。

### timestamp 纯合同来源补记

作者后续明确：纯合同仅有实际工具输出，无单独结果文件。6正例为同前缀 `2026-10-05T20:52:51` 下 `.53786+00:00`→537860µs、`.537860+00:00`→537860µs、`.537+00:00`→537000µs、无fraction `+00:00`→0、`.5Z`→500000µs、`.000001Z`→1µs。5拒绝为7位fraction、空fraction、时区`+00:60`、日期时间空格代替T、2月30日。该补记仍为作者实际执行来源，不改写成本代理重跑。

## 第二轮 rollback SQL 长度失败的预审

当前新长度适配待作者冻结，本小节尚不是新候选批准。已实读 `/tmp/a220-out01-recovery-rollback-root-02/{inspection.json,failure.json}`：重新捕获仍为36行/1锁；失败是 `SQL exceeds 120KiB before transaction intent; stop for review`。目录仅inspection及failure，没有transaction-intent或receipt。epoch2原源码f31d中第197行守卫先于第198行container/claim调用及transaction-intent，第199行写SQL尚未执行；此前只读capture与canonical摘要读取已经执行，不能误说本轮没有任何SQL。

原第185及196行分别内嵌完整outside查询。已从原owned初始表集合与TABLES核出范围为174项：92 owned中22业务表及1锁表另行保护，其余69 owned，加105 public。作者拟将同一个可信SELECT只放入DO局部字符串一次，写前写后各EXECUTE同一SELECT，保留完整CAS、摘要来源和120KiB上限。最终将以冻结diff与离线生成证据审读，不运行恢复或数据库。

### SQL 长度窄补最终结论

**新冻结三文件未发现 P1/P2；可以使用新claim及新inspect继续原rollback→commit程序，实际写入仍必须通过原全部现场guard。** 保留epoch2真实超限FAIL；离线生成通过不等于PostgreSQL执行或恢复成功。

已实读完整diff：Python仅把原outside摘要SELECT装入DO内`CONSTANT text`一次，使用原lit单引号转义；内容来自原固定outsideq生成，没有客户端自由SQL。写前与写后各`EXECUTE outside_check_sql INTO observed_outside`，两处都以`IS DISTINCT FROM`比较同before摘要，NULL不会默认放行。原174项查询、行排序/JSONB摘要、完整CAS、锁与外部FK、逐ID删除、行数断言、空表检查及rollback/commit分支未删除或放宽。另新增超限私有byteLength/SQLSHA/未写intent及未调用写SQL诊断，守卫仍严格`<120*1024`。

已读作者实际纯AST生成证据 `/tmp/a220-out01-business-sql-generation-review-02.json`，SHA `6c33c77dcf68e649c542068994f55002db6c7c8318f3d2490acfea909ceab5e4`。实际系统Python仅载入纯函数与SQL组装AST，使用本轮inspection和105个精确public表名；rollback从122903降为86407字节，commit从122901降为86405字节，上限仍122880。记录独立解码后SELECT与旧查询相等、174=69+105、只含一个可信literal、同变量前后各执行一次、NULL拒绝、原CAS和rowIds保留；超限guard纯片段亦验证先留私有诊断再拒绝。行/metadata摘要为长度用64字符placeholder；未执行恢复module、PG SQL解析、DB/API/Docker或claim。本代理读证据和diff，没有复跑该生成合同。

最终SHA逐文件核对，checker与epoch2保全版本的完整diff只有C.pythonSha一行：

| 文件 | 本次有效 SHA256 |
|---|---|
| /tmp/a220-out01-assert-live-recovery-claim.mjs | 293acdaf480e075a76f928ba32339c9b3406ca2a4b49e0751c0da7c6c3c8eeb5 |
| /tmp/a220-out01-recovery-controller.mjs | 04836306b14c4132d3f868dd142b7e10b1b3cf99161d9872fb5b762de9d18722 |
| /tmp/a220-out01-recover-owned-business.py | c03eed8df8a8352e143eedf4ab2a9456c072f47014ce9f20547df37f5162b50d |

旧f31完整Python与epoch2原三文件继续保留；旧授权/SHA不得用于本次输入。当前结论仅支持按原范围继续受控恢复，不证明实际删除或最终父锁释放完成。

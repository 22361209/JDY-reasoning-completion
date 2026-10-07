# A220 第四 full：A163 前置孤立审计基线失败诊断

2026-10-07；只读源码、已终态正式父结果、公开安全恢复证据。未运行测试、API、DB、浏览器、服务、进程检查或清理；未读取私有日志/凭据/ledger，未改仓库或 verification。只写本报告。

## 结论

**已证明的直接失败是 A163 在创建自身夹具前，发现 public 操作日志中“非空 operated_by 无对应 sys_user”的全局计数为1，触发原有全局零基线断言。** 不是资金转账业务断言失败，也没有本次权限或页面验收。A163 源码与 A210-R8 当时接受的实测源码完全相同，不能将此直接断言归为 A220 新增源码回归。

公开证据支持本次 A163 **未进入 actor/role/tenant/account/transfer 创建阶段**，其 finally 对空自有集合收束完成；不需要把没有发生的业务创建说成“已精确恢复”。此窄结论不证明全局孤立日志身份、成因、出现时间或全库零变化，也不把全局计数1→1等同完整原行未变。

原 full FAIL 及 close `failedEntryBusinessClosureProven:null / safeToContinue:false` 保留。本报告仅可作为根另存的独立安全补充依据，不能覆盖原 close。A220 仍未验收：第四 full 实际119 PASS/1 FAIL/52未执行，main10/11、full4/4、原18包12/18；没有第五次full或第12次提交授权，本报告不发起重跑。

## 本次正式来源

- 冻结 HEAD：`be77ba297f564a83d191c8c8a0f28c7e551a8325`。
- `verification/a220/fourth-full-plan.json` SHA `3930631e8480cc3c1dc5ae4c3973a0e27fbdc594283f85c9cf2a573932ab840a`，其中 A163 source pin 与当前实际字节均为 `5e06b072d54a248b74ef9b44273e50ab0d7d95aade06158b9f4179703978dcc0`。
- 正式父 `verification/a220/final-full-04/parent-result.json` SHA `0cb9ca7a96030b2b7f47ac3cb0c3bbb12a51d30e2ea81821b693a5c209ee1c17`，run `eafab1a46f3147f5ab80a5b03748f8ea`，原有序172执行到第120项 A163。
- A163：2026-10-07T10:17:25.551Z—10:17:33.391Z，7840ms，status1/okfalse，stderrTail空。stdoutTail为完整可解析JSON，SHA `ba5c6626ead355833c74d39c5bbb7ea45402f122fd6c732994788d911574506c`；batch `20261007101727-7ce9b0d7`，唯一failure `A163 actor orphan baseline must be zero`，browser=[]、permissions=null、ownedAccountSet=null。
- entry调用证明：available=true、sealed=true、partial=false，run/script精确绑定；3616bytes，SHA `910cdfeb6c05782e3a159ab8dbacb76060e5c69d9b38bce516f74dec4703ac5f`。Docker intent2/active2/completed2/aborted0/pending0，工具只有psql2；spawn intent1/spawned1/failed0/pending0。这里active2是账本累计事件计数，不代表仍有两个活动进程。仅使用公开摘要，没有读取私有ledger。
- `closure-review.json` SHA `5c1db0656a290c9bd6043a19d2923c0ea60aea8cc9167585ab3616f7c16f2ba0`：十项父检查均true，parentSafe=true、PID absent/canonical absent、strictClean与真实工作区核验true、sourcePinsUnchanged=true；原failedEntryBusinessClosureProven=null/safeToContinue=false/allPassed=false。
- `runner-completion.json` SHA `51ba4211e696cd5801dc5b23c0a41d7ebd4f6990b1b5b781505294a707a1c750`：真实exit1、4276.801487秒、metadata完整、来源保持、canonical absent。父finishedAt10:18:30.759Z，外层终态10:18:32.443174Z；未使用旧latest或固定历史A163结果。

允许读取的恢复目录 `verification/a210-r8-recovery/20261007101727-7ce9b0d7/business-recovery/`：

| 文件 | capturedAt | SHA-256 |
|---|---|---|
| 0000-before-cleanup.json | 10:17:28.252Z | cf5a73c859ef20ca4c4f8d4f70852fb8360d3685e6dfc2111466138c198f4ba9 |
| 0001-business-normalized.json | 10:17:28.253Z | a48a4398cf316a82730a51cea4d82a585f75bd5245c06be0b6223a363329904c |
| 0002-final.json | 10:17:28.970Z | b6501e6a0b16c85fb6a996c1a23bcc7ecc58b94d5f5514a893544045557b8aaa |

三份均 ownedAccount/ownedController=null、actors={}、roleAttempted=false、roleSnapshot=null、publicAccounts/tenantAccounts/transferIntents=[]、tenantRestoreSnapshot/transferOnlyLogSnapshot=null、ownedNumberRecorded=false；requestOutcomeUncertain/clientClosureFailed/cleanupSqlUncertain均false。预先随机生成的 roleId/permissionId/code 只是内存计划，不能当成已创建记录。最终恢复文件内部的recoveryPath仍指0001，源:59在写出当前文件之后才更新路径，因此正式stdout指0002而0002内部指0001是代码顺序，不是另一次运行或丢失终态。

## SQL和控制流精确解释

`scripts/a163-cash-transfer-regression.mjs:204–206`：

```sql
SELECT count(*)
FROM public.sys_operation_log l
LEFT JOIN public.sys_user u ON u.id=l.operated_by
WHERE l.operated_by IS NOT NULL AND u.id IS NULL
```

此查询统计**日志行数**，不是不同用户数；排除operated_by=NULL行。它没有actor_type、actor_username、账套、时间或本run过滤，对public全表适用；不查各tenant schema独立表。它只能证明引用不存在，不能证明该条日志属于A163、是非法历史保留还是其他来源。`baseline===0`是一项全局环境前提，`final===baseline`只是全局数量不变校验。

本次拒绝发生在line206，早于：line207截图目录创建；208 creator factory；209 controller构造；210 durable before-account-create；211 owned账套创建；214 createTransferRole；215–220其余三个actor及注册；221–223登录；:847的runBusiness调用。文件顶层只是配置、随机本轮标识、空集合和函数定义；相关helper导入的初始化不等于调用fixture创建。公开sealed两次psql与源码可达路径相符：初始化count一次，finally最终count一次。没有本入口可达的业务HTTP/身份创建/role INSERT/账套创建分支。

finally `:792–844` 在这种无创建状态下：

- 关闭浏览器/等待请求面对空集合；没有浏览器、cookie或pending写。recovery先持久化，便于证实状态。
- `normalizeBusiness:618–657` 两个ownership为空且transferIntents空，循环跳过，无逆审/禁用API或业务SQL，最后只保存business-normalized文件。
- `logoutSessions:659–670` actor集合空，sessionsLoggedOut=true是空集合完成，不是本次真实logout HTTP。
- `ownedAccountSet`不存在，drain/cleanupIdentities/controller.cleanup均不调用；所以requestsDrained=false合法地保持“未执行”，不能改成fence CLOSED0。registeredClosed/unregisteredClosed对空集合为true，因此identitiesClosed=true不代表创建后物理删除过身份。
- captureTransferOnlyLogs在:673发现无actor返回[]，verifyTransferOnlyLogs同样早退；cleanupTransferRole:760因roleAttempted=false早退，没有日志/角色删除SQL。
- businessRestored=true来自空集合normalize、无会话、无未知写入、恢复记录存在、ownedAccount不存在、role未尝试。tenantBusinessRestored=false表示无tenant恢复，不是实际tenant清理失败。publicBusinessRetained=true是初始化合同旗标，不能据此断言本次留下了公共业务夹具。
- 最终count1与baseline1相等，phaseErrors=[]；主primaryError仍存在，最终okfalse/status1。脚本没有吞掉前置失败。

因此可独立记录“**本次A163自有业务setup未进入，公开空集合/已终态调用证明相符**”。不能写“已完成资金转账清理”“所有actor orphan已清零”“全库无业务残留”或把父十项作为这些断言的证据。

## 源码归属及旧R8证据适用性

`git blame -L204,209` 将这个全局count/zero断言定位到 `a593e1dd2105e7a38187d334840110000c0b7e55`（A210-R8）；该提交至当前HEAD的A163文件diff为空。旧R8正式报告:25的被测A163 SHA就是当前 `5e06b072...`。报告:31和公开 `assets/A210-R8/current-child-result.json` 记录当时globalActorOrphans 0→0，旧188544ms专项和其清理成功仍为该当时环境的真实事实，不能改为“旧R8未通过”。

相反，旧成功没有验证任意非零外部历史基线。现有 `scripts/a210-r8-cleanup-contract.mjs:327` 对该LEFT JOIN模型**固定return "0"**；101项实际源码VM合同的其他故障覆盖不等于已覆盖本次1→1情形。当前合同SHA `c2e22a6f7196bd4e602d90e82db212818392a8067107d998212c8975e91db04e`。这一模型局限可精确解释为什么旧合同不暴露全局前提的敏感性。

当前auth及owned helper的plan pin均与读到的字节相等：auth `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de`；owned helper `bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8`。这只用于本次初始化/收尾可达性；没有据此重审或重新批准其所有历史路径。

**定性边界：** 已证是旧脚本全局零环境前提在当前非零数据库状态拒绝，本次没有A163新增生产diff。可称该前提对无关全局历史状态敏感；尚不能认定这1行应被容忍，不能断言是full之前遗留或哪个前序入口产生。若它属于本full新增不当残留，应先按真实来源另处理，不能借“夹具脆弱”掩盖责任。

## 最小独立依赖方向与尚缺证据

推荐按record-and-package拆出“A163非自有审计基线与自身清理不变量”窄依赖，full0；本报告不激活、不分配新预算、不实施。允许范围优先限A163及既有R8实际源码VM合同、直接证据/文档；生产资金业务、认证、共享guard、全局日志清理和manifest不在默认范围。

1. 根先只读确认该确切孤立行的稳定ID/完整行摘要、actor字段、账套/目标及时间，并与既有安全基线/前序正式结果作精确关联。没有完整证据就保留来源未知；本报告不要求再次启动任何入口，也不自行连库。只有获得明确恢复归属和CAS计划后才讨论恢复，前缀/时间/日志引用不存在均不授权删除。
2. 若确认这是不应由A163处理的既有外部状态，可设计“冻结外部确切基线并保持不变 + 本run精确actor/log零残留”。必须保护原完整行集合/摘要与引用状态；仅取消`===0`而留下count相等会漏掉等量替换、修改/删除旧行和新增孤立行，不够安全。新出现的自有或外部孤立记录、原行漂移仍拒绝。只保留外部证据，不删全局历史日志，不把未知写入 latch 清零。
3. 新直接合同至少覆盖：非零旧基线原样保持；相同count但换ID/改完整行；新增/消失孤立记录；自身actor/log残留；基线读取失败和cleanup读取失败；前置拒绝时factory/HTTP/business SQL均零且原FAIL保留。复用现有VM真实函数提取及原101故障合同，不复制一套待测实现。模型仍不能冒充真实PG事务/并发证明。
4. 修后仅一次冻结来源下的A163标准selected必要真实门禁，继续原资金/权限/tenant/两视口与本run精确收尾断言，保留原R8“公共业务保留”语义或在正式范围里明确合法新协议；不得借本次问题强行宣称旧公共夹具全删。任何生产原因若由新事实证实，另依赖处理；没有理由重跑旧full或无变化整片区域。

目前尚缺的是**那1条外部记录的精确归属/完整行与时间链**、未来窄修的真实验证，而不是本次A163创建后待恢复的已知自有业务图。原A220主包、第四full失败及52项未执行原样保留。

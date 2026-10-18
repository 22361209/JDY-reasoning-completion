# A224 剩余14项：集中审阅表（不是执行授权）

本表来自只读审计，并由 root 按最终冻结提案更新。当前真实验收、业务HTTP、数据库、测试容器/浏览器启动、秘密读取、full均为 **0**；工具包的94项离线合同另计。已只读检查主机版本、Docker库存和CUA能力，没有启动真实验收。以下数字是各入口的声明预算或固定正常路径计数；未独立证明为运行时强制上限的数字不会标为硬限额，也不合成“全14资源硬总额”。CPU/内存/磁盘峰值未见统一限额。

A142/A220 已由 root 独立接受最小 ADMIN 复用，正常路径登录为 **10/26**；最终 revision、13个工具/测试文件 SHA 和独立 review 已冻结。A126 继续用原 1333 路径。当前计划没有执行批准；NOT_APPROVED/NOT_READY 与旧结清授权均不赋予新运行权限。

| ordinal / 项 | 单次资源：累计与峰值 | 创建身份、账套、custom角色 | 正常登录 / 额外敏感提交 | 凭据、权限及恢复写入 | 当前提案与缺口 |
|---|---|---|---|---|---|---|
| 93 / [A105](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/scripts/assembled-entry.mjs:39) | 1 DB；容器累计/峰值3/3，后端1；卷2/网1；浏览器1，context1/1 | 3 seed+新ADMIN1；BLD-TEST/public；新账套0/custom角色0 | 1 / 3 | DB随机凭据1、新账号口令1；原订单/通知/出库；105表快照、owned完整行CAS恢复；作废401/200/409；库存调整仅original-A105-only，无独立数字上限 | 现有精确提案；库存调整额度为原脚本范围字符串 |
| 105 / [A119 UI](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/scripts/assembled-entry.mjs:49) | 1 DB；容器3/3，后端1；卷2/网1；浏览器累计2/峰1，context2/峰1 | 3 seed+ADMIN2；正常/故障各新账套1（共2）；custom角色0；旧订单头/行各1 | 2 / 0 | DB凭据1、新账号口令2；每case新tenant及创建授权；旧订单完整行CAS，不回退编号；库存能力开供fence，调整请求0 | 现有精确提案；补充表已列2账套正常路径 |
| 106 / [A119 Java](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/java106/PROPOSED-PLAN.json:45) | 1 DB；PG1/Redis1（容器2/2），卷2/网1；Maven1/Surefire fork1；1800秒；浏览器0 | 3 seed+34次fixture分配=37声明值；账套/schema未证明数字硬限额；原8类34方法 | 0 / 0 + 真人TTY1 | 新隔离PG内isolatedrole superuser；DB随机凭据1；原内部密码登录、Mock session/TenantContext、fixture建账号需逐项明确例外；原源码限定的新库业务写入 | 现有精确提案；37仅源码映射，44/46不作为硬限额 |
| 107 / [A126](/private/tmp/jdy-a224-document-adapters-20261018-1333/repository/tools/a224-document-adapters/a126/scripts/document-proposal.mjs:6) | 1 DB；容器3/3，后端1；卷2/网1；浏览器1，context峰2 | 3 seed+ADMIN/WAREHOUSE2；BLD-TEST/public；新账套0/custom角色0 | 2 / 5 | DB凭据1、账号口令2；F021已决定later，F022/23直接订单10组；库存调整7/API256；完整清理含敏感错误确认 | 沿1333原冻结提案；无须重新提F021业务决策 |
| 111 / [A135续验](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/A135-REUSE.json:13) | 1 DB；容器3/3，后端1；卷2/网1；浏览器1，context累计4（未单列独立峰值） | 3 seed+ADMIN/WAREHOUSE/FINANCE3；角色链接3/账套授权3；新账套0/custom角色0 | 4 / 0 | DB凭据1、账号口令3；22位点+2PNG；reset请求/fixture/宿主JVM均0；仅人工续验，复用167响应及3profile guard | 现有精确human-only提案；自然TTL不是原新增断言 |
| 112 / [A136](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/scripts/assembled-entry.mjs:49) | 1 DB；容器累计5/峰3，后端累计3/峰1；卷2/网1；浏览器3/峰1，context11/峰4 | 3 seed+新账号5：ADMIN/WAREHOUSE/FINANCE及tenant ADMIN/WAREHOUSE；新tenant1/custom角色0 | 10 / 4 | DB凭据1、初始账号口令5、人工自改新密码1；9case+7原技术条款；备份恢复及审计完整行；仅私有程序扫描本轮3个测试密码值，模型不读 | 现有精确提案；原V96/V97历史不重跑 |
| 119 / [A141恢复](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/a141/README.md:17) | 1 DB；容器累计4/峰3，后端2/峰1；卷2/网1；浏览器/context1；历史Maven2阶段 | 已有seed3；无第4账号；新增tenant1、ADMIN成员授权1；backup1；custom角色0 | 1 / 0 | DB凭据1、seed ADMIN初始口令1；历史101→104仅重建夹具；原生restore1、7位点；备份缺表按本轮proof/allowlist；复用157数据断言 | 现有精确restore-only提案；可作为首个小项 |
| 121 / [A142单据](/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-document-adapters/a142/scripts/document-proposal.mjs:6) | 1 DB；容器3/3，后端1；卷2/网1；浏览器累计2/峰1，context峰6（基线） | 3 seed+新账号5（ADMIN3/WAREHOUSE1/低权限1）；custom角色1、新tenant1 | 10 / 1 | DB凭据1、账号口令5；20原阶段、非空财务基线、并发/真实锁/完整恢复；库存调整original-A142-only，非数字硬限额 | 复用已独立接受，新revision/hash已冻结 |
| 122 / [A142迁移](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration142143/RESOURCE-SCOPE.json:5) | 1 DB；容器3/3，后端1；卷2/网1；浏览器/context1 | seed3；新增tenant1/backup1/import2；ADMIN授权1；custom角色0 | 1 / 0 | DB凭据1、seed ADMIN口令初始化1、非登录capability1；原生backup1+restore1；退货头/行/分配/来源/导入完整恢复 | 现有精确提案；同端口与其他迁移串行 |
| 124 / [A143迁移](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration142143/RESOURCE-SCOPE.json:42) | 1 DB；容器3/3，后端1；卷2/网1；浏览器/context1 | seed3；新增tenant2/backup1/import7；ADMIN授权1；custom角色0 | 1 / 0 | DB凭据1、seed ADMIN口令初始化1、非登录capability1；initialize(clearBusinessData:false)1、backup1、restore1；6状态恢复且B/public不变 | 现有精确提案；ordinal123静态569不能替代本项 |
| 129 / [A147恢复](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/APPROVAL-RESOURCE-SCOPE.json:8) | 1 DB；容器累计4/峰3，后端2/峰1；卷2/网1；浏览器/context1 | seed3；新增tenant1/backup1；ADMIN授权1；custom角色0 | 1 / 0 | DB凭据1、seed ADMIN初始口令1；历史迁移0，原生backup1/restore1；库存来源/余额/审计反审再审完整行；非资金ledger扩项 | 现有精确restore-only提案 |
| 134 / [A151恢复](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/APPROVAL-RESOURCE-SCOPE.json:86) | 1 DB；容器累计4/峰3，后端2/峰1；卷2/网1；浏览器/context1；V107历史Maven1阶段 | seed3；新增tenant1/历史backup1；ADMIN授权1；custom角色0 | 1 / 0 | DB凭据1、seed ADMIN初始口令1；native backup create0/restore1；82→90→allowlist2表=92；兼容首次apply1+receipt no-op1；F061范围，F058仍limited_trial | 现有精确restore-only提案 |
| 136 / [A153组合](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-specific-gaps-offline-20261014-01/a153/stage/scripts/a153-native-owner.mjs:16) | 新DB累计2；PG/Redis共2，后端累计2/峰1（容器累计4/峰3）；卷2/网1；context累计8/峰3 | 每DB seed3+ADMIN/low2；累计账号实例10/每DB峰5；账号与账套夹具遵循冻结helper，不补造全schema硬限额 | 6 / 0 | DB凭据、seed ADMIN初始化2、新账号口令4；fault→formal；22PNG/28文件；SQL2000/API3000；库存调整能力禁用 | 最终提案须当前来源冻结及13份root接受REAL_RUNTIME回执；当前不可当精确可执行批准项 |
| 172 / [A220权限](/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-document-adapters/a220/scripts/document-proposal.mjs:6) | 1 DB；容器3/3，后端1；卷2/网1；浏览器1，context峰4 | 3 seed+新账号8（ADMIN2+6权限角色）；custom角色6、新tenant1 | 26 / 3 | DB凭据1、账号口令8；4域×7角色28矩阵、正向VOID3；库存能力仅fence，实际调整0；保留context峰4 | 复用已独立接受，新revision/hash已冻结 |

人工正常成功路径合计 **66 次登录 + 16 次敏感提交 + 1 次 Java 真人终端启动**，不是异常、过期、重认证时的最坏次数上限。敏感提交含预期失败的错误密码/越权/相同密码表单。本轮真实人工操作实际均为0。前置13项合计60次登录、16次敏感表单、1次Java启动；A153的6次登录仅在前置合格后计入执行。

**集中批准范围与执行顺序**

1. A142/A220 最终源码、入口、预算和新 proposal 已绑定；A126保留原 `0d7b74d9…` 提案。使用新索引引用 U 的 A105/A119_UI/A136 entry、specific-gaps 的 A153；不改写旧索引/历史报告。
2. 下表和 CURRENT-14-STATUS.json 已逐项列出 source/runId/hash、资源、身份、初始凭据、业务/恢复写入、私有比较例外和一次性额度。Java37只是源映射声明；账套/schema未证明数字硬限额，不能补成44/46。A105/A142库存调整为原源码范围字符串，不能伪称数值封顶。
3. 集中批准只覆盖已冻结、可以完整审阅的具体计划；A153另保留13份当前整项/明确范围 REAL_RUNTIME 回执准入，不能把旧 false proposal 或局部PASS当作最终可执行提案。
4. 人在场后才开始相应批次。assembly、文档及Java要求120秒内runId专属真实READY；旧READY不能覆盖长串行批。B4/迁移已有人工等待期限，按root冻结的等待策略执行。
5. A141 restore-only可先做7位点与新清理；A135只补4登录22位点2图；5迁移共用54280/63280/18280/15280端口，必须串行。每项只接受本轮业务证据与精确cleanup；未知结果保留资源，不自动重试。
6. 收齐13份当前root接受回执后最终冻结并执行A153；full始终0。

**需要纠正的旧索引理解**

- A105 driver、A119 owner、A136 leaf “outside lifecycle model”是离线模型覆盖边界，实际 assembled-entry/native-driver 调用链完整，不是缺链。文档stub亦已撤回错误判断。
- A135已接受167响应、3 profile guard、正值/上限TTL；原断言未要求自然等待到期，不重跑旧段。A141已接受157断言只复用，恢复夹具重建不是重跑该数据段。
- 未发现既不需人工、又不需新资源即可完成的剩余真实整项。Java没有浏览器登录，但仍有真人TTY、原鉴权fixture例外和新隔离资源。来源核查/索引/提案冻结可离线完成。

完整路径、文件SHA与嵌入式planSha（两者可能不同）、行号证据见 [结构化审批表](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-takeover-20261018-1424/evidence/remaining14/APPROVAL-READINESS-TABLE.json)；实际入口及调用链见 [逐项审计](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-takeover-20261018-1424/evidence/remaining14/REMAINING-14-AUDIT.json)；22处非文档绑定、15个唯一文件的SHA核查见 [绑定核查](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-takeover-20261018-1424/evidence/remaining14/BINDING-AND-ASSET-AUDIT.json)。

**提案文件索引（均非当前执行批准）**

| ordinal | runId | 提案与文件SHA前12位 |
|---|---|---|
| 93 | `c105c105c105c105c105c105c105c105` | [A105.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/proposals/A105.json) · `cd53cb08d7ec` |
| 105 | `c119c119c119c119c119c119c119c119` | [A119_UI.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/proposals/A119_UI.json) · `9482f5c4bf72` |
| 106 | `a1191060a1191060a1191060a119106001` | [PROPOSED-PLAN.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/java106/PROPOSED-PLAN.json) · `aa0b37a84452` |
| 107 | `7126ff06e47df70115a406d3c9c183f7` | [A126-PROPOSAL.json](/private/tmp/jdy-a224-document-adapters-20261018-1333/repository/tools/a224-document-adapters/a126/evidence/A126-PROPOSAL.json) · `0d7b74d9aeac` |
| 111 | `c22300122300` | [PROPOSED-PLAN.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-b4-human-only-offline-20261012-01/evidence/PROPOSED-PLAN.json) · `ed730fb82dca` |
| 112 | `c136c136c136c136c136c136c136c136` | [A136.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/proposals/A136.json) · `d5a55893e3c9` |
| 119 | `a14120261014` | [RESTORE-ONLY-PLAN.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/a141/evidence/RESTORE-ONLY-PLAN.json) · `4adaa4a4f023` |
| 121 | `4bf02110c759eaf8cd8b512f387eafd5` | [A142-PROPOSAL.json](/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-document-adapters/a142/evidence/admin-reuse-final-20261018/A142-PROPOSAL.json) · `6b82108c34ab` |
| 122 | `a14220261014` | [A142-PROPOSAL.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration142143/evidence/A142-PROPOSAL.json) · `d61a2de590b9` |
| 124 | `a14320261014` | [A143-PROPOSAL.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration142143/evidence/A143-PROPOSAL.json) · `33aafdf6debd` |
| 129 | `a14720261014` | [A147-PROPOSED-PLAN.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/evidence/A147-PROPOSED-PLAN.json) · `f66dec59b775` |
| 134 | `a15120261014` | [A151-PROPOSED-PLAN.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-runtime-bindings-completion-20261014-01/migration147151/evidence/A151-PROPOSED-PLAN.json) · `c461a922b40c` |
| 136 | `20261014a15300000000000000000004` | [A153-FINAL-PROPOSAL-NOT-APPROVED.json](/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/A153-FINAL-PROPOSAL-NOT-APPROVED.json) · `1e00713a6694` |
| 172 | `fb4b62258ccf0da2e6a1a2dba3e64b9a` | [A220-PROPOSAL.json](/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-document-adapters/a220/evidence/admin-reuse-final-20261018/A220-PROPOSAL.json) · `420496e62f35` |

## 最少人工事项，一次集中说明

1. 审阅并明确是否批准前置13份冻结计划中的新隔离资源、测试身份/角色/账套、初始化凭据与该run自有数据的原定业务/恢复写入。包括A119 Java原测试所必需的内部登录、Mock session/TenantContext和fixture建账号例外；包括A136私有比较程序仅扫描本轮3个测试密码值，模型不读取值。不涉及现有生产数据、不授予全量回归或发布权限。若只批准部分，明确具体项即可。
2. 提供可以在场的执行窗口；密码仅在正常页面/私有终端输入，不发给模型。各身份在其原生会话内保留，66/16/1是当前源码正常路径计数而非全部必须重新输入的保证或最坏上限；必要身份切换、错误密码负例、改密码/作废确认仍需人工。不会关闭鉴权、搬运token或伪造登录来减少次数。
3. 先执行A141的1次登录和7恢复位点，完整核对清理后串行推进其余项。资源范围可一次批准；120秒内runId专属READY仍必须来自当次真实在场状态，不能靠过期回执或自动更新时间替代。没有批准或人未就绪时不分配测试资源。
4. A153目前不在可执行批准范围；前13份真实整项回执齐备后，冻结最终提案及来源，按届时实际要求确认。A224确认完整后才安排A225。

要求确认的依据是本次用户明确的“新资源、凭据、权限及恢复写入按实际要求确认”，以及既有入口的精确proposal与人在场准入合同；不是新增的泛化安全限制。

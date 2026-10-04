---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A214
title: 期初投产锁定与账套重置保护
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 1
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A214 期初投产锁定与账套重置保护

2026-10-04T20:52:48+08:00正式激活，基线`33ff0589cf3cc13539efe49d220ef17102b8d8c6`；A213已验收本地提交，提交后工作区干净。原18包已验收6/18，A214为唯一活动包；实现候选完成/后端跨运行47实例通过、原首轮失败保留/前端构建通过/A184与A214专项通过（15断言/3图/全部收尾）、唯一full执行51/166（50过、A58失败、115未执行），A58未登记身份已由R1精确恢复、两条LOGIN审计保留、整体未完成。Goal起点43,240,905 tokens/113,817秒。预计实现及定向3–5小时，区域/full按真实清单运行，置信度中；关键不确定为首次库存操作与初始化的锁序、平台/tenant连接及旧验证夹具。每60分钟无新增实现或直接证据说明纠偏，不以墙钟停止。

## 目标与业务合同

关闭A204-1及A204-11初始化部分。现有期初保存按绝对数量覆盖余额，必须阻止投产后的100→出20→改备注变100；已发生正式库存事实的账套也受保护。

1. 独立单向状态“期初开放→正式启用/已锁定”，不复用行政enabled或初始化initialized，不提供解锁/撤销投产入口。显式正式启用幂等；首次正式库存操作同事务原子封存，保证未点按钮的旧API也不能绕过。录单不封存，失败过账不封存，明确TEST不作为正式事实。
2. 已锁定时所有期初保存整体拒绝，包括数量不变仅改备注；已有正式库存历史也保护，不按余额/净量为零、反审核或关闭来解除。历史判断排除明确TEST与txn_type/source_bill_type均明确OPENING_STOCK的期初，其余LEGACY/HEADER_ONLY/CONTROLLED/NULL/未知及零量预留均按正式事实保护。
3. 状态、期初、首次正式库存操作和初始化必须有同事务的账套级协调。账套UUID与TenantDataScopeService库存scope UUID严格区分。锁覆盖状态检查及相应业务写入；状态与库存流水/余额同事务回滚，不把platformJdbcTemplate连接的锁当作routed事务锁。
4. 初始化true/false均先拒绝已投产或既有正式事实；检查必须在provisionSchema、编号清理、任何跨连接提交前。public/空schema初始化一律拒绝，因public过渡账套允许共享且原TRUNCATE会清其他账套；仅真实绑定、注册独占且存在的非public受管schema允许初始化。新独立空账套正常，不建设共享public逐表重置。
5. 初始化与审核已锁单据再进库存的反向锁序必须显式处理，锁冲突受控拒绝且无跨连接副作用；不能只新增账户行锁就宣称并发安全。同一行平台UPDATE及返回值改同一routed事务访问限定public表，避免自锁/未提交读回。
6. 页面展示当前期初状态、锁定原因和后续通过正常库存单据调整的提示，锁定后保存禁用；服务端始终执行保护。系统账套页保留当前账套正式启用入口及明确不可逆提示，不扩大审批或会计期末关账。

## 最小接口与数据候选

新增AccountSetInventoryActivationService统一应用服务。当前账套GET/POST `/api/system/account-sets/current/inventory-activation`，响应accountSetId/accountSetCode/state(OPEN|LOCKED)/lockedAt/lockReason；POST必须携带读取时的expectedAccountSetId，缺失400、与事务锁定账套错配409，系统入口复用system.account_set.manage。初始化及期初PUT新增可选expectedAccountSetId兼容旧API，本轮页面必须传已读取的真实账套UUID；所有校验在同routed事务、任何业务写入前，避免顶栏切账套已提交而旧页面仍可点击时误写另一账套。期初GET携带activation沿原inventory.opening_stock.manage读取。内部正式过账不额外要求系统管理权限。不扩登录协议/所有账户查询。

持久字段候选public.sys_account_set.inventory_opening_locked boolean、inventory_opening_locked_at timestamptz、inventory_opening_lock_reason；原因MANUAL/FIRST_FORMAL_STOCK/EXISTING_FORMAL_STOCK。根迁移唯一负责人root，下一V128，既有正式事实保守回填；不改旧迁移或现有业务量、流水、来源关系。lockedAt未锁定时为null，lockReason未锁定时为null；服务返回字段显式支持空值，不使用禁止null的Map.of。后端先冻结新服务与字段/锁接口，并向root报告必要直接路径扩展。

## 允许路径

`/root/a214_backend`为后端唯一writer：新system/application/AccountSetInventoryActivationService.java、system/api/AccountSetController.java、system/application/AccountSetInitializationService.java、inventory/application/OpeningStockService.java、inventory/api/OpeningStockController.java、inventory/application/InventoryPostingService.java；对应system/inventory/tenant集成测试。直接受影响InventoryFormalPostingTraceIntegrationTest等期初用例改独立未投产账套，不解除现有业务保护。

`/root/a214_frontend`为前端唯一writer：frontend/src/services/openingStockApi.ts、services/systemApi.ts、modules/inventory/opening-stock/OpeningStockPage.vue、modules/system/account-set/AccountSetSettingsPage.vue，复用现有页面范式。

root独占migration、docs/config/catalog/权限文件、运行/数据/API/Git；V128及AccountSetInventoryActivationMigrationIntegrationTest.java由root独占。`/root/a214_acceptance_design`已完成只读方案，现为scripts/a214-opening-activation-regression.mjs、scripts/helpers/regression-owned-account-set-fixture.mjs及scripts/regression-owned-account-set-fixture-contract.mjs唯一writer；仅扩A214专属标签、经完整API回执验证的初始化/封存状态登记与其他出库编号，以及固定3条路由的失败审计整集/唯一追加合同，保留原标签合同。两个自有独立账套顺序创建，B先清理后A；写前intent、已知最终整行CAS、排空及精确业务UUID清理，未知状态保留，不接受仅重读即授权漂移。root负责preflight白名单及manifest登记。共享文件不得多人写；所有代理不运行服务、API/DB或业务门禁。上述责任人不得修改其他人的路径。

直接回归兼容由root负责scripts/a184-a166-usability-regression.mjs：原OPEN下的未保存行稳定键/焦点断言保留；已投产账套改验真实LOCKED状态、全部编辑/保存禁用及零期初写请求，不能强行开放旧账套。A214新独立OPEN账套同时执行原2行输入/Tab/添加删除焦点合同，不将旧合同跳过计为通过。已静态核对A140、A143 migration及A208均在新独立账套正式库存前初始化，保留原脚本。

## 验收与收口

- 真实新独立账套：初始化→期初100→启用→正式出库20；页面改备注及直接PUT拒绝，余额80、期初/流水/version及既有日志保持，不产生业务成功日志。真实HTTP拒绝仍遵守项目原ResponseStatusExceptionHandler/OperationLogFailureService规范：逐个确认恰好一条身份/账套/路径/动作/原因匹配的失败审计，其余原日志不变；GET拒绝保持零日志。不能为测试关闭失败审计或忽略整张日志表。
- 启用与期初保存双向竞争；首次正式库存与期初保存竞争，跨物料/仓库亦守账套级保护；失败过账同时回滚状态和库存。
- 初始化clear true/false与正式库存并发，无死锁/部分跨连接副作用；已投产、public、错误tenant/schema、历史零余额/反审核/仅预留均保护；另一独立新账套正常。
- 明确权限、tenant隔离、迁移新旧状态及既有数据保留；相关后端精确方法、最终构建、关键变化页面/接口真实验收及相关area，最终full最多一次。按既有风险分层合同预先冻结必要覆盖，已通过且输入未变证据复用；不机械重跑不相关区域。
- 每份实现一次独立review，报告/证据归档一次完整性及敏感信息检查，本地commit和干净确认后才计7/18。

执行顺序冻结：后端47实例跨运行已通过，原首轮失败及定点补验逐方法保存；前端最终构建通过。浏览器专项将A184直接受影响页与A214新业务链放在一次标准suite（area:inventory的两项--only），确认原合同与清理后进入唯一一次final full。当前manifest库存area含smoke32项、system含smoke40项，去重52项，均完整包含在full166项中；同一份final full逐脚本结果同时映射必要区域，避免先重复52项再整轮重跑。只有对应实际执行通过且收尾闭合的记录才计覆盖；未执行或失败保持缺口，原full结果不改写，补验只选择失败及未执行且输入受影响的具体项，不运行第二次full。full结束仍按有限额度报告，不因覆盖映射自动获得新额度。

专项记录：第一次调用在业务执行前因新script尚未Git跟踪被源码保护拒绝，纳入跟踪后run `0cd8ccc297f64b0a8fef85c2b3cb54e3`实际2项：A184通过，A214在public初始化第一次409后误期待失败审计也为零，0业务断言；原FAIL保留。A214仅创建的main自有schema/身份/零业务事实已全部精确清理，unknown=false，父级收尾通过。只修真实HTTP失败审计期望并补A214，不重跑已通过A184；本轮不改全局日志业务。

补验前修正：已新增35个失败审计正反例，与原75例共110例离线通过；独立定点review PASS。A184真实截图发现新增期初状态区误占共享三行grid的1fr，仅本页改为四行布局，业务逻辑不变，构建及后续A214截图核对。A184已通过行为证据保持，后续标准targeted仅A214。

专项最终：run `7c49e228dd86401cb4b3b1ab8a33644e`仅A214，15断言/3PNG通过，两独立账套与父八项收尾全部通过。原首轮FAIL保留。最终CSS构建/视觉与窄审通过；脚本仅新增同run完整result副本，业务及清理按反向SHA确认不变，复用专项而副本待full实测。[专项检查点报告](../验收报告/验收报告-A214-期初投产保护专项检查点-20261004.md)保存56件证据及一次归档核验。正式包仍未验收，先本地检查点并确认干净HEAD，再执行唯一full166。

唯一full已结束，run `de2fc5747b944e07936e321413418fb5`，50通过/1失败/115未执行；A58新建用户未被父级夹具清理覆盖，先独立A214-R1恢复。原因未知，不宣称所有资源已清理。[全量检查点](../验收报告/验收报告-A214-全量失败与测试身份残留检查点-20261004.md)保留完整结果；full1/1不重跑，必要区域补验待恢复闭合。

## 预算与边界

时间/tokens/累计代理/压缩无限，沿user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_unbounded_compactions；范围外连续分包沿user_authorized_20261003_out_of_scope_continuation，验收节奏沿user_authorized_20261004_risk_based_acceptance；并发子代理3，实现3250d556、全量检查点ede9225e共2/10已提交，full1/1。必要范围外失败登记独立归属，普通断言安全收尾后继续未执行，未知写入/不变量/身份/清理异常先收束。有限提交/full额度达到规定停止条件时报告；唯一full运行结束按既定额度保留失败，不自动重跑。

## 明确不做

JDY仅作为业务术语和交互参考；本包以用户已确认的ERP数据安全、tenant和事务规范为验收依据。

不做期末关账、重新开账、库存成本核算、原业务账套清空或数据迁移、共享public重置引擎、权限重构、应收应付。不push不上线，不覆盖既有业务数据。A210待验收队列保留，不因本包开启默认恢复所有旧验证修复。

## R1完成后恢复验收

2026-10-04 22:55恢复A214；R1已独立验收提交495322a2，工作区干净，三行身份关联删除、两条LOGIN审计保留、105表其他数据保持，现有运行未重启。A214 full1/1原FAIL保持；A58认证原因与脚本后续清理归A223/最终收口，不作为库存实现缺陷。

冻结的库存32/系统40去重52项不缩减。独立只读证据核对确认可复用full中的A42、targeted-02中的A184、targeted-03中的A214（业务/清理不变），剩49项。先在同一次area:inventory --only中串行补30个必要缺口，另增加A214一项用于新增每run result.json留存的首次实际验证（不将此重复业务覆盖计作新缺口）。随后area:system补19个专有项；其中A135/A141已有历史断言/清理失败，先保持缺口并独立准备，其他17项先执行。此为排程，不降低52项验收合同；未执行不能计完成。

当前runner的continue仅能识别已登记guard/共享状态异常，无法确认未登记业务资源；本轮维持fail-fast。失败先核对准确写入和子清理状态，确认安全的普通断言后再共用下一suite执行剩余项；未知或清理异常先收束。full不重跑，预算仍2/10提交、full1/1。SHA及选择清单存verification/a214/remaining-selection.json。

## 库存补验中断检查点

run8c151de375a5431d946a3c8e5ab87d53执行21/31：20脚本通过、A142清理失败、10未执行；postflight也失败，父badCount2。签名摘要证实1024已完成调用（psql268/Redis756）及后续额度拒绝。原业务399断言完成、库存已精确恢复，现5actor均无，但owned账套/授权/role/permission及92表schema残留，不能继续业务门禁。准备第3/10本地检查点后独立A214-R2精确恢复和窄化Redis调用；原full1/1不重跑。[报告](../验收报告/验收报告-A214-库存补验与调用额度失败检查点-20261004.md)。

检查点已本地提交f6ceb864（A214第3/10），原full1/1、整体未验收；下一独立A214-R2。

## R2完成后恢复验收

2026-10-05恢复A214。R2已验收提交1e5d7df3及归档日志d6a1b323，提交后工作区干净；原A142残留精确恢复、Redis7+22离线及真实合同、当前A142标准1/1与八收尾通过。合法并发分支395断言/20覆盖，原collector固定399拒绝保留且只读校正，394次调用完整签名低于1024。

独立承接审查确认原3项+库存20项+A142为24/52。继续同一次area:inventory选择剩9项及A214结果副本首次实际留存（额外项不重复计数），然后system17项；A135/A141按已知原因做必要诊断/采集后补齐，52项合同不缩减。只运行未执行或有真实修正的受影响项，维持fail-fast。A214已3/10提交，唯一full1/1不重跑，原18包6/18、不push。

库存10项：a147-inventory-source-trace、a147-inventory-source-trace-migration、a148-inventory-movement-report、a151-material-scrap-backend、a186-selector-bom、a186-production-output、a187-standard-document-header-remark、a198-database-pagination、a211-product-master-usability、a214-opening-activation。均使用原manifest脚本全路径--only；执行前核对冻结SHA并保全本次A214新result副本。

## 库存必要覆盖完成与执行中断说明

2026-10-05 00:49，库存补验run d23b5b041c6545269eb1f8e874414d4d 实际9/9通过、八项收尾全部true；A214-c340541852b56f96 15断言、两测试账套精确清理、3张页面证据和新run结果副本均通过，副本在父级发布后仍完整保留。既有证据与新增逐项并集33/52，其中库存32/32已覆盖，剩19系统项；额外A214结果留存不重复计数。下一17系统项共用单一fail-fast suite，A135/A141另按已知诊断与采集合同补验，full1/1原FAIL不重跑。

原run 683ab39fc5db4bf8b6720b9662a2a345 保留FAIL且未发布正式父结果：root在运行期间追加docs12说明，触发全tracked文件完整性保护；A147纯源码trace已独立PASS，随后migration实际已运行，两个临时数据库删除被保护阻止。不能将父进程/身份收尾当作子临时库已清理。root私有保全后原位恢复文档15434字节及原inode，完整基线重新核对通过；仅精确删除本run cbc89002aea4创建、零连接的两库（OID962700/971363，不force），Redis专属键实测0/零写，其他数据库完整metadata保持，原子结果仍FAIL。现有runner随后恢复旧锁，补验正常完成。以后suite期间冻结全部tracked文件，进展通过对话报告。

A147 trace经独立只读核对265项脚本/读入源文件与原基线完全相同，复用独立PASS；migration原失败保留，当前实际补验PASS。原证据及根恢复回执已保存在verification/a214/inventory-remaining-02与私有目录，补验在inventory-remaining-03，逐项覆盖在coverage-after-inventory.json，最终归档时一并收录。A214仍3/10提交，原18包仍6/18，整体未验收。

A141临时单项collector已完成并由root独立源码审查，绑定17个coverage、main/fault两controller及最终recovery、两图与八收尾；不固定随机分支断言总数。A135只读诊断确认source-assertions指来源地址限流，旧证据不能定位具体条件；已准备九类安全断言标识方案，未修改A135或运行新诊断。必要修复按独立包处理，不扩大密码/权限业务。

## A119并发测试会话兼容

系统首轮run db6129499f94455cbda4fa959550f4bb：A119切账套UI通过；A119隔离后端34方法中32过/2失败，15项未执行，父八收尾全部通过。两失败为外协并发审核及反审核场景的首个worker latch未达成；withTenant仅用户名的旧模拟会话在A214新增过账范围校验下失效。源码可证明该缺项触发账套不一致，但旧Future原异常未保全，不伪称捕获到409堆栈。JUnit清理无异常，原8类XML/TXT已私有保存。

这是当前A214直接影响的测试兼容，root为唯一writer，仅允许backend/src/test/java/com/jdy/erp/system/tenant/TenantOutsourcingChainIsolationTest.java：从主线程真实登录会话冻结属性并复制给worker，明确核对登录身份与目标账套；不在并发worker重登录同一用户，不改生产安全校验、容量、库存/来源、超时及竞争顺序。独立review后以一次标准system选择补验失败A119及剩15项；已通过A119 UI不重跑，原FAIL保留。其他生产源码不变、无需重启应用。当前已验证覆盖34/52，A119 backend仍保留缺口。

A119窄修已独立review通过，当前测试SHA7acc2e9ad214db69db38aaf35caaa4b7af2e9c289d4f616edc3a5d559007a948；executor提交前不可变会话属性安全发布，原并发合同/清理保持，A147源码trace标记与事实未变可承接。root实查原两失败账套代码已不存在；无需重跑既有UI或先跑重复后端。下一system选择16项，运行期间冻结所有tracked文件。

系统16项首次补验仅到preflight，0业务用例且未发布父结果；运行指纹与当前测试源码不符，退出码1、suite锁已释放。项目指纹包含backend/src/test，前述“无需重启应用”判断不成立。root按现有dev-down/up --isolated刷新已登记应用组，保留原DB/Redis及原失败证据；源码修正不变，随后原16项仍为首次实际补验。运行结果和重建凭证分别保存在system-remaining-02、runtime-session-rebuild。

独立应用已刷新并核对：前后端ready、8080及5173代理指纹52a722a7776bca33bffeabbece24d6f46b214754d58d99b568469d4c1330dee4一致、受控库存能力true；原runtime-state字节及PG/Redis完整ID保持。下一system-remaining-03补16项，所有tracked文件再次冻结至suite终结。

## 系统迁移兼容缺口与受控续跑

系统补验run c13abd6b413b485e85cabf6fb2192700已终结，4项通过（A119后端34/34、A136、A137、A140），A141迁移失败、11未执行；父八收尾与失败子临时库/进程清理全部通过。失败为旧备份兼容helper限定V126而当前V128；同helper的A151迁移暂缓，保留两个必要缺口，先继续其余10未执行项。跨运行覆盖38/52，库存32/32保持；full1/1原FAIL不重跑，整体仍6/18。

legacy-backup-material-return-compatibility仅作只读差异诊断，未获本包实现写权；不得放开任意迁移head。A119并发修正实际34方法全过，原XML/TXT私有保存，安全摘要将归档。下一10项期间所有tracked文件继续冻结。

## A153执行输入登记与继续

系统续跑run374086b83fc34bdb99ec54adfc58b18c：5项PASS（退货迁移、导入功能/迁移、编号功能/迁移），A153在当前身份采集处被未跟踪源码保护拒绝，4未执行，父八收尾全部通过。拒绝发生在fault/formal创建前，Docker调用0；实际未跟踪输入为17:11应用重启生成的scripts/__pycache__/erp-isolated-runtime.cpython-311.pyc。已验证其源文件、时间/大小、单链接归属，仅移入私有证据目录，未改guard/源码；以后运行管理Python使用PYTHONDONTWRITEBYTECODE=1。当前43/52；下一A153加4未执行项，已过5项不重跑。

## 必要覆盖48/52与A141单项接续

系统最后5项run fc194b70d2504bd1bbd32eb7bb29eec1 全部PASS、父八收尾true，耗时17分14秒；跨运行覆盖48/52（库存32/32）。A153新bundle f24c4ddb9d86c8889bd6d84a07bfb0ce 的22图/28报表及正常/故障清理通过，25文件完整私有保全；A167共945断言且两库/进程/Redis清理通过，A186/A200/A202均过。只剩A135、A141业务、A141迁移、A151迁移。

下一A141业务沿原单项collector审查执行；本次仅在已核对重启后刷新APP_SHA，collector SHA c8b30e40559eb904a1a67068a390cfd454e3ad330f7384d9760cf97924fc40b1，原九个源码pin保持，ready已绑定当前runtime/application。A135只读再确认R2批读只影响外层会话归属，不影响其source限流请求/SCAN/GET/PTTL失败路径，仍需独立诊断，不能按R2直接视为已修。两个旧备份head兼容项留待独立包，当前不改helper。A214仍3/10提交、full1/1、原18包6/18；运行A141期间冻结全部tracked文件。

## A141本轮通过与第4检查点

A141业务run be920636ef1541cb9aac6824972798c0 实际1/1、425断言/17覆盖/2图及八收尾通过，必要覆盖49/52（库存32/32）；采集器schema_name映射错误保留原FAIL，只读校正复核原证据，不重跑业务。A167 pending9由九次预期SQL拒绝记账解释，父watchdog独立收束通过，保留无逐ID原ledger的证据限制。A214准备第4/10本地检查点，随后独立R3旧备份head兼容与R4限流诊断；仍6/18、整体未验收、full1/1、不push。


A141 child20261004175647-ca2231e5，主/故障controller分别13/6条连续记录；正常库存恢复与账套/身份删除、两图及516次Docker全部completed、零pending通过。原采集器误用API字段schemaName读取原始数据库行，校正为schema_name后复核所有原合同，不改原completion。A167原439intent/430completed/9pending不归零：9个预期psql拒绝与guard行为吻合，父watchdog按已绑定回执关闭所有意图，原父通过；未保存逐调用ledger/ACK，不能声称逐ID重验。

下一先保存[必要覆盖检查点](../验收报告/验收报告-A214-必要覆盖补验检查点-20261005.md)，本包仅剩A135、A141迁移、A151迁移。R3只明确审查过的V127/V128历史与源码后缀兼容，R4只补来源地址限流安全诊断，各自冻结独立任务包，沿既有连续授权实施。

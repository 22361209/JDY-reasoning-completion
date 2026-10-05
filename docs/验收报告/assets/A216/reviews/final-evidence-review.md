# A216 独立终局证据审查

结论：本次指定范围内未发现阻断。必要 production 覆盖已由 18 项明确承接 + 15 项本轮续跑 PASS + 5 项本轮补验 PASS 完整组成 38/38，和当前 manifest 的 smoke ∪ production 精确一致。原失败父结果保持 FAIL。后端 30/30 与 c664 真实专项证据可承接至当前业务源码；唯一随后变化是 ProductionTaskForm 的关联来源行号展示，build02 已通过，其最终可见状态由 root 的 visual-final-01 收口。本报告不把尚未复核的 visual-final-01、最终归档、提交或工作区清洁状态提前宣称通过。

审查方式：只读仓库/证据/本任务相关源码，未启动服务、门禁、浏览器、数据库/API、未执行 Git 写操作；仅将本报告写入 /tmp。已读 docs/09 当前状态、docs/12 A216 合同、CLAUDE、当前 F056/F057 范围与状态、manifest，以及指定独立审查记录。仅检查当前包及明确引用的 A215 原父，没有泛扫历史。

## 1. 38 项逐组闭合

集合核对结果：18、15、5 三组两两交集均为 0；并集 38，缺漏 0，额外项 0；与 coverage-plan.all38 和当前 config/regression-manifest.json 去重 smoke + areas.production 均相同。

18 项承接的原父、原文件 SHA、归档安全投影 SHA、对应单项 ok=true/status=0、当前脚本 SHA 均已重新读验通过。直接读取输入 69 个 pins、迁移输入 127 个 pins 均与计划基线 SHA 一致。

- 原父 b2ee530abca94183a3aa89ffca2361b3，verification/a215/area-a59-01/parent-result.json：A59，父 PASS。
- 原父 93603076d7584a5b866ea4d28415ddcd，verification/a215/inventory-01/parent-result.json：A90、A85、A86、A87、A93、A94、A105、A108、A110、A176、A179、A180、A147迁移、A184、A186选择器、A198，共16项。本父因 A88 保持 FAIL，只承接明确的 PASS 单项。
- 原父 c20aa5f00129450bb4da8df727aaf85d，verification/a215/direct-system-01/parent-result.json：A151迁移，父 PASS。

15 项本轮 PASS 来自 ecb62332584c40659f67e3f90ec66fab / verification/a216/production-remaining-01/parent-result.json：A40、A46、A53、A64、A114、A116、A116b、A118、A147业务、A151后端、A152、A167迁移、A167生产链、A168、A170。所选19项中执行16，15 PASS，A186生产输出1 FAIL，A188/A197/A200三项未执行；本父 ok=false 保持。15 个已过脚本当前 SHA 均等于该轮 intent.sourcePins。

5 项补验 PASS 来自 a97491564513477ea59c082bbbb03ace / verification/a216/production-supplement-01/parent-result.json：A186生产输出、A188、A197、A200、A216。父 ok=true，5/5、skipped=0；五脚本当前 SHA 均与 intent.sourcePins 一致。A186精确mock只从 material-issue-preview 改为 task detail GET，并补对应详情字段；空仓省略、默认仓库、双击单请求、重试 draftId 及单次刷新断言仍保留。补验 PASS 不改写原 FAIL。

五个被采用的父运行（上述三个 A215 父 + 两个 A216 父）均已核对：auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock.releasePrepared/releaseCommitted、suiteIdentity.cleanup.ok/closed/runtimeAccessCleaned、secretScan.ok/residueFree、postflight.ok 全部为 true，身份 errorCount=0。suite tombstone 保持禁用可复用，这是协议终态，不冒称父 principal 已删除。本报告是读取这些父回执，不宣称另做了一轮当前数据库或锁文件现场检查。

## 2. c664 专项真实断言及图证

verification/a216/c664928fd11d13a8/result.json：ok=true，businessComplete=true，unknownWrite=false，recoveryFailed=false，clientsClosed=true，elapsedSeconds=181.242。补验父的 A216 单项 stdout 明确引用该 token、10条断言与图路径，单项 status=0/ok=true。

10条记录均有脚本中可追溯的真实前置断言，不是只靠 check(true) 文案：

1. 只在自有账套建四个物料；期初 API 建 A100/B0，逐行校验 scope、仓库、余额与流水。
2. 页面下推后 hover 删除B、A改4，保存和关闭后列表重开；真实响应与存储行均仅A4，noOtherChanges约束库存不变。
3. 审核仅新增A的EXACT流水，余额100→96；B完整余额行和快照已领不变；根任务齐套已领仍为0。
4. 后续预览B remainingQty=10。
5. 反审核仅A+4恢复100，明确关联原审核流水；B仍0且已领0。
6. 根任务10→5 API返回409；仅允许追加一条精确失败审计，根/子/采购/冻结快照/库存完整行与注册事实不变，并校验返回真实关联单号。
7. UI数量禁改与真实子任务/申请单号可见；10.0000同数值保存与页面再次保存均保留全量冻结快照，刷新后保护仍在。
8. BOM子任务数量和保存均禁用。
9. 切换到无关联普通草稿时旧保护清除；页面10→5成功，任务和两条新需求均5。
10. 从受限根新建时旧关联清除、数量可改；未保存不产生业务写入。

四张图及配套DOM均存在，实际PNG尺寸均1920×1080，文件SHA和DOM SHA均与同run artifacts匹配；本次已逐张观看：

- selected-A4-reopened：草稿 SOUT000001，单行数量4，库存100。
- A4-audited-B-still-zero：同单已审核，单行数量4，库存96。B未上图，B=0由同run完整行断言证明，不能把截图自身描述为显示B库存。
- root-quantity-guard-after-save：根任务SCRW000002保存后数量10，保护框列真实SCRW000003和CGSQ000001。旧图中的两条申请来源未标行号属于随后显示增补范围。
- ordinary-task-quantity-five：普通任务SCRW000004数量5，两行需求均5，保护框消失。

红字/红字反审核、后续实际领B、非法输入全矩阵、重复物料来源、tenant和并发等待由后端专项承担；c664没有冒充已执行这些额外页面场景。

## 3. 精确清理

c664 清理回执：仅main夹具，documentLocksReleased=true（1把），loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok均true，errors=[]。exactRows登记16表共60行，含39条业务/编号/库存行和21条日志。行数与 businessFacts.exactTableCounts 一致。

已读deleteOwnedBusiness：在已关闭客户端、登出、排空且未知写入为false后，重新读取整行快照与catalog；事务锁定确定表集，完整jsonb行CAS逐表比对，按登记UUID精确删除，拒绝未知外部依赖，删除数与删除后空表复核一致。编辑锁释放先核本人、原acquire回执、单据、有效期、session tenant和完整锁行，精确DELETE API后核其他事实不变。

owned controller最终回执 verification/a216-owned/a216_main-83244563ca33a2fb-010-closed.json 已实际读验，ownershipVerified/clientsClosed/requestsDrained/identitiesClosed/removed/ownershipRecheckPassed/otherAccountsUnchanged/sharedAdminUnchanged/ok均true；登记2个actor全部排空关闭。business-complete与final两次protectedChecks均equal=true。该专项与其父均闭合；本报告未实施清理或另行重跑现场检查。

## 4. 源码适用性与随后唯一显示变化

- 后端专项 result 30/30 PASS、0 FAIL/ERROR/SKIP；7个业务及测试source pins当前全部一致，原私有日志SHA仍匹配。结合 /tmp/a216-independent-review.md 已关闭的静态问题，本次无新证据要求重跑该后端专项。
- c664的13个source pins，12个当前完全一致；仅ProductionTaskForm.vue由f91bd4da188c7feadaf4d4c350834585e88bdd765f9d3aaafdc85cd7c6a9a16a变为a42591559524daff8d20ce7480a505a2befc8819afc72693b15dc5310ed19ab6。
- 已做字节级窄差异验证：从当前模板删除 `<template v-if="blocker.sourceLineNo != null"> 第 {{ blocker.sourceLineNo }} 行</template>` 后，完整文件SHA精确恢复原f91b值。不存在该文件其他随后变化；DTO/脚本/业务源码均保持。
- frontend-build-02/result.json已读：exitCode=0、sourcePinsUnchanged=true，绑定当前a425和未变productionApi SHA；完成时间2026-10-05T01:31:47.506028+00:00。
- 18承接条目的脚本及直接输入/迁移均未改；自A215以来的实际相关路径差异仍局限于本任务声明的生产保存/详情/选择集合、只读采购关联、任务表单/类型、直接测试及精确夹具/脚本合同。A170 R10差异不涉及18承接条目。未发现承接边界外的新共享业务差异。

因此，历史38覆盖及后端30证据可按明示的语义适用性保留，原c664图证对应原f91b视图；不能将它冒充已经显示来源行号的新图。只需root预定的最终A216可见状态补验闭合当前a425显示变化；无需因这一模板文案重跑不受影响的后端或38项。

## 证据身份

- coverage-plan.json SHA256：82e52cbc8263104331fc001a2f627e5f129fe6de01bfff88e1fbfb67f95cb020
- production-remaining-01/parent-result.json：1ed62a6f85abcd66305fbd13be949aca05a3b4b9ba017123d582f61d0a3eaac3
- production-supplement-01/parent-result.json：7dfd029e11ac517c11250ce6bddad03d3ff7d4af4d7d612a4bdae46e6b401e45
- c664928fd11d13a8/result.json：0f370ea3f6e2e86f4353336378e381f0b1a705d1d79e6a1b7af8942711df0af6
- frontend-build-02/result.json：fe753d84237e0d5f19280f248cbd908ffdafd0dc468e417cb0855a732493b597

没有新增阻断发现；唯一尚需当前运行提供的证据是root已计划的行号可见状态终验。此审查不改变旧full失败、不计full通过，不代替最终治理/归档/提交完成度。


## 最终增补：visual-final-01 已独立读验闭合

本节是当前终态，解除前文保留的最终可见状态待验项。未发现阻断；当前 A216 业务与最终显示证据已完整，root 可继续既定归档、治理及本地提交。

- 父 verification/a216/visual-final-01/parent-result.json，run ebad2f8ab3b047268c023aad56d0f09c，2026-10-05T01:32:25.529Z 至 01:36:28.543Z，ok=true，A216单项1/1 PASS、status=0、skipped=0，stdout明确绑定子78d85b00a814827e。
- 父八收尾再次独立读取：auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock.releasePrepared/releaseCommitted、suiteIdentity.cleanup.ok/closed/runtimeAccessCleaned、secretScan.ok/residueFree、postflight.ok全部true，身份errorCount=0。
- 子 verification/a216/78d85b00a814827e/result.json：ok/businessComplete/sourcePinsUnchanged/clientsClosed=true，unknownWrite/recoveryFailed=false，10条断言、4图，179.423秒；13个source pins全部与当前文件SHA匹配，ProductionTaskForm绑定a42591559524daff8d20ce7480a505a2befc8819afc72693b15dc5310ed19ab6。
- 四张图与DOM的SHA均重新核对一致。root已逐张视觉核对；本reviewer读取根任务DOM，确认SCRW000003与CGSQ000001实际出现，采购来源明确“第 1 行”和“第 2 行”。本增补不冒称reviewer又开浏览器执行或重复测试。
- 子清理完整通过：1把自有锁释放，登出/排空/业务删除/身份关闭/schema移除全部true，errors=[]；controller归属复核、其他账套不变、共享管理员不变均true，2个actor全部排空关闭；business-complete/final protectedChecks均equal=true。
- 原38跨运行覆盖及后端30不重复执行；该轮只是对随后展示变化重新取得当前源码绑定的A216真实图证，原失败仍保留。

最终新增证据SHA256：父f2f18b909e3f9e48a9d9b3640ca5450cbeb6f706f373cfa71a58074f1f525f6f；子511dd4b19a41cd8e29125f23f5d59403ca94be07d57a4c11805555f62133214a。

本审查最终结论：无剩余证据阻断。full0保持，不覆盖历史失败；总体完成计数仍须遵循root的归档、文档治理、本地提交和干净确认条件。

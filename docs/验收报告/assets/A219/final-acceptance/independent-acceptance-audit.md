# A219 回主包验收只读核对

审查边界：本次始终只读仓库，不激活主包/A220，不执行测试、API、DB、浏览器、服务或 Git 写入，只在 /tmp 写本报告。审查中 root 通知 R3 实际终结；随后只读核对 targeted-01/safe-summary.json：run98df2f27f7d341ee99922aa084b7551d、4/4 PASS、父八收尾/锁释放均 true。R3 最终证据另由指定代理审查，本报告不重复代验。A219 当前仍待最终承接和验收，原18包11/18。

**可执行结论：A219 当前新增必要门禁集合为空。主包专项/28项可按本文来源适用性承接，不机械重跑；R3四项实际通过补足日志直接受影响场景。风险分层支持完成 R3 独立验收/提交后，回主包以原业务合同、既有实证、本次归属说明和最终独立验收归档提交收口。原 full 始终是35PASS/A43FAIL/135未执行，A219业务接受不代表 full PASS；目前尚不能先计12/18。**

## 引用索引

以下编号用于精确定位；行号均为本轮只读观察值。

- C：[冻结主包合同](</Users/linzhenyue/Projects/JDY 推理补完/docs/archive/A219-全量失败检查点合同-20261005.md:29>)，业务 31–52，验收 60–63，预算 67，已知待办 75，终态 86。
- P：[整改总表](</Users/linzhenyue/Projects/JDY 推理补完/docs/plans/erp-delivery-remediation.md:38>)，失败分流 38–44，A219 202–204，A223 226–228，A224 232–234。
- E：[执行政策](</Users/linzhenyue/Projects/JDY 推理补完/docs/guides/codex-execution-policy.md:44>)，风险分层/来源复用/续跑 46–60。
- F：[full 失败检查点报告](</Users/linzhenyue/Projects/JDY 推理补完/docs/验收报告/验收报告-A219-全量失败与日志筛选检查点-20261005.md:3>)，原结果 7–9，收尾/限制 21–27，回主包边界 31–33。
- V：[页面与必要覆盖报告](</Users/linzhenyue/Projects/JDY 推理补完/docs/验收报告/验收报告-A219-页面与必要覆盖检查点-20261005.md:21>)，真实专项 21–44，区域及补验 50–68。
- N：[候选 28 项独立映射审查](</Users/linzhenyue/Projects/JDY 推理补完/docs/验收报告/assets/A219/candidate-03/a219-prefull-readiness-review.md:11>)，逐项 15–42，来源适用性 48–51，历史边界 64–68。对应 JSON 为同目录 a219-necessary28-coverage.json，覆盖 18–26，逐项 268 起，readiness 959 起是“full 前”的历史快照。
- B：[后端跨运行摘要](</Users/linzhenyue/Projects/JDY 推理补完/docs/验收报告/assets/A219/checkpoint-01/backend-summary.json:663>)，86 个独立已通过实例，其中 A219 48 个（包含关系），具体 acceptedPassedTests 665–1096，OUT-01 1163 起。
- R：[当前 R3 合同](</Users/linzhenyue/Projects/JDY 推理补完/docs/12-当前批次验收清单.md:25>)，五项验收 29–33，执行/回主包 43–45。现已读实际四项 PASS 摘要，不能只据早先“进入四项”文案推断。

## 原业务要求与已有证据

| 冻结要求 | 当前真实证据 | 回主包仍需的判断 |
| --- | --- | --- |
| C:33，订 100、入 100、审核退 10 后净 90/可补 10；补 10 后净 100，超入拒绝；草稿无额度；详情/列表/选源/审核同口径 | V:21–33 真实 34 断言及七态数量表；B 的 autoReturnRestoresOriginalOrderAndAllDirectReads、actualListAdaptersAgreeForNewReturnHistoricalPendingAndReviewed 已通过；数量统一查询 PurchaseReceiptQuantityQuery.java:86–109 | 沿已审来源复用；不能只靠“四张截图”证明事务或拒绝。当前没有新数量逻辑改动证据，不建议重跑已通过业务。 |
| C:34、44–46，历史 NULL 不自动放量，真实来源明确复核、版本/token/reason、日志、幂等、不重过库存/金额；无来源/损坏来源区分 | V:31–33 的待复核/确认后数量、stockFinanceUnchanged/idempotentFullRows；B:777、817、827–872，历史/来源变更/反审重审不洗白；权限 MockMvc 三项 B:667–679 | 保留浏览器历史夹具只模拟旧 basis 的限制；不得把其称迁移证明。真正迁移见下一项。 |
| C:35、42、50、52，UUID 逐行/多订单、关闭冻结保护、草稿引用阻断源行重建；V130 只增 nullable JSONB，旧行/历史/未登记 schema 保护 | A219PurchaseReplenishmentIntegrationTest.java:284、289、317、330、334、339 的对应 PASS；PurchaseReturnReplenishmentMigrationIntegrationTest.java:34、85 两项实测；B:997–1004；真实旧备份 PG29/29，legacy-backup-summary.json:165–180 | 迁移、来源身份、锁不是低风险可延后内容；现有直接证据可承接。旧备份 PG 合同实际还测试既有两空表修复，不能泛称“所有旧备份字节不变”（同摘要:182–186）。 |
| C:36，退货/补货/红字正逆守恒、已补货后退货反审拒绝、红字与退货不能双放量、事务完整 | V:23–33、7 条真实库存链；B 的 replenishmentBlocksReturnReverseUntilSupplementReversed、reverseRedCannotOverfillOrderAfterReplacement、redDraftAndReturnDraftAreMutuallyExclusive；backend-03 的真实 finance 写后全表回滚/再审核守恒 PASS，B:1087 起 | A219 新 owned-tenant 测试通过不消除 OUT-01 旧五方法 FAIL/ERROR；保留既定 A224 前独立归属。若后续显示实际产品事务风险，则立即前置处理，不能依“旧夹具”标签延后。 |
| C:37，统一锁序、锁后重读、并发合法胜者/无半写、tenant/能力/权限/审计 | A219PurchaseReplenishmentIntegrationTest.java:258、262、270、289、330、334 对应真实并发/tenant PASS；B 包含 A210PurchaseCapabilityIntegrationTest 18、权限/编辑锁 3、写端点覆盖及 TenantPurchaseChainIsolationTest；R2 A172 真实 12 并发及锁等待证据 N:51 | 高风险强不变量已存在证据，不因主 full 截断变成“从未测过”；亦不能将其扩称全系统权限或 A210 已验收。 |
| C:38，真实页面 100→退 10→补 10、反向拒绝、历史复核/来源、输入与数据保持、自有完整清理 | V:21–44；targeted05/functional-closure-summary.json:658–659 为 34 断言/43 pins，:889 为独立 4 图 PASS；21 个保护核对、7 条流水及本轮 owned 清理；Vue 六场景 116 断言覆盖实际 composable 的刷新失败/切单/切账套/卸载 | 源码适用性和截图范围须明确：Vue116 非完整浏览器，切单后的迟到 preview 实测不能宣称取消关闭分支也测过。父禁用 tombstone 与原通用结果恢复规则保留。 |

相关源码均位于仓库 backend/src；上述测试方法行号属于 backend/src/test/java/com/jdy/erp/purchase/application，权限三项位于 purchase/api/PurchaseReturnReplenishmentPermissionTest.java:44、53、69。共享生命周期的采购专用分支为 backend/src/main/java/com/jdy/erp/shared/application/BillLifecycleService.java:616–617、670–687；其范围判定须用于决定跨域必要项，不能因共享文件改过便自动宣称所有区域都受影响。

## 原门禁要求与当前证据

| 要求 | 当前事实 | 尚不能宣称 |
| --- | --- | --- |
| P:204 后端 targeted；C:60 原专项/页面 | 跨运行 86 PASS（其中 A219 48），真实 PG29，Vue116，专项 34/4；原失败与修复后特定 PASS 分开留存 | 86/86 一次纯净后端全跑；或 OUT-01 五失败通过。 |
| P:204 area:purchase；C:61 smoke13 + purchase18 去重 28 | N/对应 JSON 逐脚本选择七个实际父 run 的 PASS，28/28；原 area FAIL 保留。独立本轮文件 SHA 比对：28 个入口均仍匹配映射所记当前 SHA | 单次 area 全绿；原 full 已执行过这 28 项。 |
| C:62 唯一标准 full171、fail-fast、固定 HEAD/source；C:63 依实际结果归档 | 实际 run571b08b32eb64b00a91afee52070b361，HEAD0741fcf8，36 执行=35PASS+A43FAIL，135 未执行，full1/1；当前 manifest 的 full171 与原已执行前缀+未执行后缀顺序逐项完全相同 | selected 通过拼成“原 full PASS”，或新增/重跑 A219 full。system 区域新增四项不增加 full 额度。 |
| C:62、69 写入/身份/清理安全后续跑 | F:21–27 父八收尾/锁释放通过；当前 105 表 marker0、可見 Redis 主会话0；原 A43 child 结果缺失 | 从当前 marker0 推断原逐行清理全部成功、删除未知历史会话已完成；R3 新结果不能补造原 child 回执。 |
| C:63 全部本包验收成立、归档/独立审查/本地提交后计完成 | 当前只有第4/10未验收检查点；R3真实门禁已过，独立验收/归档提交另由root完成 | 自动更新 12/18、A210 已验收或最终发布。 |

本轮额外只读来源核算：专项 43 pins 中仅两份 Java 与原 run 不同，仍是候选记录已明确的提示窄修；两项当前 SHA 均精确匹配 guard-copy-applicability.json:11、18 的独立审查 SHA；其余 41 相同。当前 Vue116 的 51 个输入文件均与原 afterSha 相同。R3 改的是共享 DataListPage；它不在这 43 pins 中，因此“41/43 匹配”本身不能替代 R3 影响审查。本次已据源码与前次 UI 独立审查核对 DataListPage 的日志条件分支、相同值提交回调及非日志路径保持，最终报告补充该承接说明即可，无需额外整片门禁（当前源码 :613、:1172–1180、:1272–1289、:1556–1559、:1587–1637、:1748–1751），引用 R3 最终实际验证/源码审查。

## full 未执行集合与风险分层结论

独立解析 full-01/safe-summary.json 的 notExecutedScripts（:368 起）与必要28 JSON、R3四入口得到：

- 原 full 的 135 未执行中，28 项属于已有采购必要覆盖；三项是 R3 的 A44/A45/A49；其余差集 104 项。A43 是已执行失败项，不在 135 中。三个集合无重叠。
- **135 是该次 full 的永恒历史结果，不随后续运行扣减。** R3 四项现已有独立 run 的实际 PASS，可另列四项当前证据；不能把原 full 改写成 39PASS/132未执行，也不能把 104 自动叫作 104 个“新失败”。结论采用实际 run 摘要，未预测通过。
- 104 只代表“未计入上述两组”的文件集合，并不证明它们从未在别包通过、全是 A219 必要或全可延后。本轮按实际改动/调用关系核对，未识别新的 A219 直接必要缺项。归属方法为：本包直接影响及高风险强不变量缺口 → 现包必要证据；已有当前适用证据 → 精确承接；与本包无直接依赖的全局覆盖/旧待办 → 指定后续包/A224，并保持未验收状态。不能仅按 manifest 区域或脚本编号机械决定。
- E:53–60 已授权按实际影响、复用历史适用证据、只补失败/必要受影响项。P:38–44 区分实现/专项/整体；C:62、86 明确失败后再核“必要未执行覆盖”，没有授予免验收，也没有要求因 full1/1 FAIL 永久重跑同一 full。故**原则上可以在必要业务证据和已发现风险闭合后接受 A219 业务包，同时保持原 full FAIL 和全局最终收口待办**。这不是单凭 28/28 或 R3 通过接受；须有逐项说明证明 C:33–52 与全部本包门禁要求成立。
- 若主线程拟略去明确直接必要的高风险证据、删掉业务要求、将真实产品风险转 A224，属于更改验收，现有风险分层授权不支持，应先取得具体用户决策。正常来源适用性/直接影响归类属于实现与验收判断，无须新增业务取舍。

## 必须保持的后续责任

| 项目 | 既定归属与边界 |
| --- | --- |
| A219-OUT-01 旧 RedReverseTransactionIntegrationTest 五项 | C:75、N:66：A224 前独立收口；B:1163 当前仍 OPEN_NOT_PASSED。不能以新 48 项抵消原五失败。 |
| A219-OUT-02 共享 lookup Tab/blur | C:75：最终收口评估；不是 A219 局部补齐 diff 自动吸收的需求。最终必须有明确结论，不得默默丢弃。 |
| A58 原历史失败 | F:33：A223；本次 full 的 A58 未执行，不能报告为本次再次失败，也不能因 R3 通过消除它。 |
| A210/R17及其他未验收项 | C:75、P:38–44：保留独立验收缺口；A219不能代验。只有证据证明直接安全风险时前置；否则安全检查点后可继续满足依赖的业务包。 |
| 四业务端到端及岗位权限贯穿、最终覆盖 | P:232–234：A224 在冻结最终 HEAD 上以新验收账套、真实页面/事实、精确清理和独立 review 收口，并有 A224 自己的 full1 新额度。它不是补写 A219 原 full；A220–A223 自己的必要验证也不能都拖到此时。 |
| 原 A43 证据缺口及历史失败 | 永久保留原 child 缺失限制、原 FAIL/135；R3 独立 run 结果只解决未来可追踪性与本次新验证，不重建原历史回执。 |

## 明确下一步（有序、条件执行）

1. 现 R3 四项已实际结束且摘要 PASS，由已指定独立代理完成其最终证据审查；root完成 R3 归档/治理/本地提交后，才切回主包。不要为本审计再启动测试。
2. 只有 R3 实际验收、归档和本地提交完成后，恢复唯一主包 A219。原 full 1/1、主包既有4个提交和激活起点不重置。
3. 用本文原要求对照和下附104项归属，保存主包最终来源承接说明：28入口SHA均相同，专项41/43相同及两份既审提示差异，Vue116全部51输入相同，R3仅日志保护/非日志提交等价，真实四项PASS。无需再重复这一次风险核对或重建另一套验收框架。
4. 本次结论为无新增必要运行项，不启动补验。仅当 R3 最终证据审查提出实际新缺陷、源码变化或直接证据不适用时，才按该具体缺口决定最小补验；不能因104这个数机械追加门禁。新非本包问题仍独立分包。
5. 证据、强不变量、必要覆盖、安全终态均齐全且无未闭合直接阻断，做一次最终独立验收、归档扫描/治理和主包本地提交，再据实际结论决定12/18。否则保存未验收状态；P:38允许安全且依赖满足后推进下一业务包，不需要伪造 A219 接受来解除顺序阻塞。A220 仍仅已有只读准备。

本审查没有新增业务能力、验收豁免或运行授权；没有发现须在当前只读阶段立即实施的业务修复。剩余为 R3 最终独立验收与提交、A219最终证据承接/验收归档与主包提交；没有据本次只读核对新增运行门禁。

## 104 项差集的具体归属（新增只读核对）

直接影响排除依据：

1. 采购共享 guard 的判定同时匹配四张采购表（BillLifecycleService.java:670–674），其他来源组合继续原通用分支:620–665。新采购正逆、并发、tenant/权限/迁移不变量已有48专项和28必要覆盖；A219没有改变销售、盘点、生产数量算法，也没有改变通用PostingPipeline/DocumentLockService语义。因此 sales/inventory/production/lifecycle 的其他全局入口，不因共享文件名自动成为本包新缺口。
2. V130/旧备份兼容是高风险直接范围，已有真实V129→V130两项、PG29以及必要28中的A167迁移实证承接；没有以“属于system”理由跳过本包迁移。其他历史模块迁移仍属系统最终覆盖，不能将它们报告成已在本次full执行。
3. R3只对 operation-log-list 增加用户输入修订及上下文/代次保护；非日志日期/列筛选最终执行与原相同的page=1/reload。A128等非日志查询/表格不需要为等价回调新增重跑。A50/A51虽未归area，但本次专门核对：A50:228–253校验服务端角色可见与前端正常默认应用，A51:261–286校验服务端个人优先排序与前端正常应用；服务端筛选/排序未改，组件仍用response.data.find(isDefault)首个匹配(:1603)，正常默认应用由真实A49:394–397和实际Vue合同覆盖。故它们保留A224全局预设覆盖，不因相邻编号追加为R3/A219门禁；本报告不宣称A50/A51已PASS。
4. 财务、报表、打印等原能力保持全局最终覆盖；没有把104扩大成104个待开发功能，不扩应收应付。A220/A221/A222/A223只按各自冻结合同选择直接必要区域，下面交叉归属不是自动要求整区重复。

每项保留原full“未执行”。表中归属是后续验收责任，非当下通过结论；当前manifest真实成员逐项保留。全表104条去重，和必要28、R3三未执行项无交集。

### 生产（18项）

责任：A216—A218已验收证据保持；A222受限能力评估及A224生产可见链/全局覆盖。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a46-document-print-template-regression.mjs | print, production |
| a53-production-red-source-print-regression.mjs | print, production |
| a64-production-red-source-ui-regression.mjs | production |
| a114-production-plan-snapshot-regression.mjs | production |
| a118-outsourcing-chain-regression.mjs | production |
| a147-inventory-source-trace-migration-regression.mjs | inventory, system, production |
| a151-material-scrap-backend-regression.mjs | inventory, lifecycle, security, system, production |
| a151-material-scrap-migration-regression.mjs | system, production |
| a152-material-scrap-ui-regression.mjs | lifecycle, table, security, production, reports |
| a167-production-multi-model-chain-regression.mjs | production |
| a168-production-plan-entry-ux-regression.mjs | table, production |
| a186-production-output-regression.mjs | inventory, print, production |
| a188-production-line-remark-regression.mjs | print, production |
| a197-kit-analysis-regression.mjs | production |
| a200-material-return-regression.mjs | security, system, production |
| a216-selective-issue-task-quantity-regression.mjs | production |
| a217-partial-completion-material-return-regression.mjs | production |
| a218-task-net-material-demand-regression.mjs | production |

### 打印（4项）

责任：A220打印读取权限直接覆盖；A224打印/来源全局收口。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a47-print-template-settings-regression.mjs | print |
| a48-print-template-copy-regression.mjs | 仅 full |
| a52-print-template-role-default-regression.mjs | print |
| a63-print-page-settings-regression.mjs | print |

### 日志预设（2项）

责任：A224日志/权限贯穿；A220若实际影响角色可见性再按其合同选取。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a50-operation-log-role-scoped-preset-regression.mjs | 仅 full |
| a51-operation-log-user-preset-override-regression.mjs | 仅 full |

### 认证与安全（25项）

责任：A220动作授权或A223认证恢复按实际影响选择；其余A224安全全局覆盖；A58历史失败明确归A223。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a54-role-permission-matrix-regression.mjs | security |
| a55-permission-driven-ui-regression.mjs | security |
| a57-session-user-switch-regression.mjs | 仅 full |
| a58-user-management-regression.mjs | 仅 full |
| a60-password-session-regression.mjs | security |
| a61-login-lock-audit-regression.mjs | security |
| a62-user-unlock-regression.mjs | security |
| a65-password-reset-request-regression.mjs | 仅 full |
| a67-cross-tab-session-regression.mjs | security |
| a68-single-active-session-regression.mjs | security |
| a69-security-settings-policy-regression.mjs | security |
| a70-session-timeout-settings-regression.mjs | security |
| a71-password-policy-settings-regression.mjs | security |
| a72-security-settings-password-confirm-regression.mjs | 仅 full |
| a73-password-reset-notification-outbox-regression.mjs | 仅 full |
| a74-notification-retry-regression.mjs | 仅 full |
| a75-notification-auto-retry-regression.mjs | 仅 full |
| a76-notification-receipt-regression.mjs | 仅 full |
| a77-notification-provider-settings-regression.mjs | 仅 full |
| a135-public-security-boundary-regression.mjs | security, system |
| a136-operation-log-actor-regression.mjs | security, system |
| a196-password-security-regression.mjs | security |
| a196-password-migration-regression.mjs | security |
| a199-backup-restore-regression.mjs | security |
| a202-backup-location-regression.mjs | security, system |

### 主数据（17项）

责任：A209—A213既有验收/ A210待验收分别保持；A222入口状态核对及A224在用物料贯穿，权限项供A220直接集选择。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a56-backend-permission-guard-regression.mjs | security, master-data |
| a96-master-selector-dialog-regression.mjs | table, master-data |
| a103-price-memory-regression.mjs | sales, master-data |
| a113b-unit-price-bulk-fill-regression.mjs | sales, master-data |
| a115-metadata-definition-regression.mjs | master-data |
| a138-master-data-sparse-patch-regression.mjs | master-data |
| a160-master-data-publication-regression.mjs | master-data |
| a140-employee-financial-account-regression.mjs | finance, table, system, master-data |
| a143-master-data-import-regression.mjs | table, security, system, master-data |
| a143-master-data-import-migration-regression.mjs | system, master-data |
| a184-a166-usability-regression.mjs | inventory, table, production, master-data |
| a186-permission-masterdata-regression.mjs | table, security, system, master-data |
| a209-master-maintenance-regression.mjs | master-data |
| a210-material-capability-regression.mjs | master-data |
| a211-product-master-usability-regression.mjs | inventory, master-data |
| a212-product-attachments-regression.mjs | master-data |
| a213-master-batch-name-import-regression.mjs | master-data |

### 库存（10项）

责任：A214/A215既有验收证据保持；A224库存可见链；权限/物料/隔离交叉项按A220/A222实际影响纳入。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a87-stock-transfer-regression.mjs | inventory |
| a88-stock-count-gain-regression.mjs | inventory |
| a88-stock-count-loss-regression.mjs | inventory |
| a88-stock-count-regression.mjs | inventory |
| a101-stock-alert-regression.mjs | inventory |
| a134-security-boundary-regression.mjs | inventory, finance, lifecycle, security |
| a139-list-fail-closed-regression.mjs | inventory, table, system |
| a187-standard-document-header-remark-regression.mjs | inventory |
| a214-opening-activation-regression.mjs | inventory, system |
| a215-stock-count-baseline-regression.mjs | inventory |

### 销售（4项）

责任：A224销售可见链；A220角色影响时必要覆盖，既有销售退货迁移不改写成当前已验。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a89-sales-order-detail-pushdown-regression.mjs | sales |
| a98-line-level-source-regression.mjs | sales |
| a126-sales-daily-usability-regression.mjs | sales |
| a142-sales-return-regression.mjs | sales, inventory, finance, lifecycle, table, security, system, print |

### 表格与列表（10项）

责任：A221共享查询/合计直接范围及A224全局UI覆盖；非日志提交等价不新增A219补验。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a91-frontend-ux-regression.mjs | table |
| a97-entry-table-ux-regression.mjs | table |
| a99-density-regression.mjs | 仅 full |
| a102-core-flow-ui-regression.mjs | table |
| a106-detail-view-regression.mjs | table |
| a107-table-structure-regression.mjs | table |
| a112-table-core-scroll-regression.mjs | table |
| a128-list-query-unification-regression.mjs | table |
| a146-numbering-rule-closure-regression.mjs | table, security, system |
| a169-list-density-alignment-regression.mjs | table |

### 生命周期（2项）

责任：A224全局生命周期/编辑锁；A220动作权限若影响该路径按其合同覆盖。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a95-lifecycle-workbench-regression.mjs | lifecycle |
| a104-document-lock-regression.mjs | lifecycle |

### 系统与迁移（4项）

责任：A223隔离恢复/认证的直接系统集；其余A224全局tenant/迁移覆盖。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a119-account-set-switch-ui-regression.mjs | system |
| a119-full-isolation-regression.mjs | system |
| a137-tenant-schema-constraint-regression.mjs | system |
| a146-numbering-rule-migration-regression.mjs | system |

### 财务既有链（3项）

责任：A224全局既有过账/迁移兼容覆盖；A223恢复四链涉及原财务事实时验证保持，不新增应收应付范围。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a141-settlement-migration-regression.mjs | finance, system |
| a163-cash-transfer-regression.mjs | finance |
| a142-sales-return-migration-regression.mjs | finance, system |

### 报表（5项）

责任：A224全局报表覆盖；A221只在实际涉及共享查询/合计时选必要项，不扩财务产品。

| 原入口（scripts/） | 当前 manifest 区域 |
| --- | --- |
| a145-report-query-foundation-regression.mjs | reports |
| a148-inventory-movement-report-regression.mjs | inventory, table, security, reports |
| a149-sales-report-regression.mjs | sales, reports |
| a150-finance-report-regression.mjs | finance, reports |
| a153-6e-closure-regression.mjs | security, system, reports |


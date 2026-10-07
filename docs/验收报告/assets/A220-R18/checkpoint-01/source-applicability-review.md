# A220 原未执行52项：来源适用性独立审查

A220_REMAINING52_SOURCE_APPLICABILITY_ACCEPTED

结论：**当前差异下，无技术理由再次完整运行172项，也未发现必须重跑的119个旧PASS入口。** 已失败的A163已由R16同修后来源的唯一真实selected及独立清理/两图证明接受，不重复它；可将下一次验证收敛为一个标准selected父，按原顺序选择第四full未执行的52项。若这52项实际通过并完成各自必需证据/清理和最终岗位审查，可形成**跨运行的原172项来源适用覆盖**；不能把第四full或任何旧full改为PASS，不能称新执行过一整轮full。

本次仅只读公开文件、当前源码、manifest及内容hash；没有测试/门禁/Git/DB/API/浏览器/运行态查询、private读取或repo/verification修改。当前HEAD `6fd92c77` 由root提供，本代理按限制没有独立Git查询；以下来源结论基于实际读到的文件字节。52尚未执行，本报告不是新wrapper/readiness/实际结果接受。

## 1. 当前来源差异与旧119项承接

第四受测HEAD=`be77ba297f564a83d191c8c8a0f28c7e551a8325`。其冻结plan SHA `3930631e8480cc3c1dc5ae4c3973a0e27fbdc594283f85c9cf2a573932ab840a` 的1050输入逐一比较，差异恰为：

| 路径 | 第四full冻结SHA | 当前SHA | 影响 |
| --- | --- | --- | --- |
| docs/12-当前批次验收清单.md | `b19291f5a798054af46af309c246bcfa0c2c784f645591ada98831471d522d04` | `c1c786dc85a6b1a76b2f51ff13a16a0bc28adf90f2c3fdb4fa2e3e9a620ca0ad` | R16关闭治理状态；不改变业务实现 |
| scripts/a163-cash-transfer-regression.mjs | `5e06b072d54a248b74ef9b44273e50ab0d7d95aade06158b9f4179703978dcc0` | `ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f` | 仅失败入口的外部完整PG行文本基线保护，保留本run清理 |
| scripts/a210-r8-cleanup-contract.mjs | `c2e22a6f7196bd4e602d90e82db212818392a8067107d998212c8975e91db04e` | `862625a7ec6052b8593176f3a72f404172f7440074234c8f3a70c629416f4bc7` | R16/R17离线VM及故障模型，不是172项中的运行入口 |

其余1047输入相同，包括全部生产backend/frontend、迁移、权限/config、manifest、auth、runner/preflight及shared helper；119旧PASS入口本身和52剩余入口本身也逐一同字节。A141等与A163共享owned helper的入口并未因A163本地测试修复改变行为。

精确名称依赖搜索显示：R8离线合同读取A163源码；regression-admin-credential-contract读取A163进行静态分类，preflight有既定入口声明；没有119入口导入/调用A163或R8合同。前者不能表述为“所有旧direct输入完全没变”，但不构成119业务入口回归；修后A163已真实标准selected通过当前preflight，且其新行为由142合同和实际run承担。不得因全局sourcePins摘要不同机械重跑全部业务。

## 2. 119+1+52精确覆盖原172

manifest SHA `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e` 与第四plan相同，原有序172无增删/重排。第四父 `eafab1a46f3147f5ab80a5b03748f8ea` 的120条结果恰为该顺序前缀：前119全status0/ok，120为A163 status1；原close.unexecuted与当前原序后缀52逐条相同。

| 来源集合 | 数量 | 接受状态 |
| --- | ---: | --- |
| 第四full原119PASS | 119 | 来源无变化，承接原正式父/指定child及原证据限制 |
| 修后A163 | 1 | R16唯一selected实际通过并独立专项接受 |
| 第四full原未执行后缀 | 52 | 尚未运行，必须由新的实际selected补验 |

三集合各自唯一、两两不相交，联合恰好等于原172。当前可承接的是120项，不是已经172通过。

原第四父 SHA `0cb9ca7a96030b2b7f47ac3cb0c3bbb12a51d30e2ea81821b693a5c209ee1c17`、原close SHA `5c1db0656a290c9bd6043a19d2923c0ea60aea8cc9167585ab3616f7c16f2ba0` 均保持；119PASS/A163FAIL/52未执行及原failedEntryBusinessClosureProven=null/safeToContinue=false不回写。A58/A112不在52项内，其第四轮实际独立child及13新图/精确清理可沿同源已审结果承接，不要求重复创建它们，也不谎称它们在新52父执行过。

R16父 `52562aa817bf4906833dfc53c3dfbfb9`，受测8fb1df17、279.062963秒、1/1PASS、父十项true，父SHA `2e4b2e89d34e797196a6463ae854438ff8668a08734ef52b24a88f06037aa6b0`；独立recovery补充SHA `55878d4b6ec172189e4ee2e01f88bb03e1a7d4a144c835a36ad7976f2ba14f33`、最终独立接受SHA `fe1867aec8730d99aa69b3319299b6adc26c3e73d6f0e9030310bbb960ef6ba0`。当前A163/helper/离线源与这次受测相同，142结果/receipt SHA分别 `02a6c6d74689f15a7e700f23b0f641f6e4b4e5fd2d8458c16471110119d02405` / `76b41957c68191daf5e7ee4d7653b0666b2353b0814d12e7b1a015bbece524ff`，不重复。R16已保存报告当前SHA `adfbad6c00cc112e6232c5092b9fcad46711ee259e490f955c194a736a714034`。

R16原native绑定close FAIL、完整native缺失、窄屏裁切、公共禁用夹具/编号保留和外部日志来源未知全部随证据承接；不得把它称为已追回完整native、完整移动录审或全库零变化。

## 3. 新52项执行合同的最小边界

在正式新任务/计划中记录用户“只跑上次失败和未跑项”的验证方式调整：失败A163已补验，剩余只跑52。当前docs12仍idle且叙述等待第五full，不能直接复用旧第四全量readiness或将其预设成功条件伪装成已满足；由root按新方式冻结唯一当前合同/干净来源及新wrapper/readiness，明确这是selected补验和跨运行验收。该治理记录不自行授予主第12提交。

实际选择应为一个父命令 `node scripts/run-regression-tier.mjs full`，对下方52个manifest路径各添加一次独立的 `--only <script>`。现parser拒绝重复和`--only=`，selector按manifest原序执行，仍使用标准runner的preflight、strictClean、失败停止与全部父清理；不能用直接循环启动node绕过父、不能continue-on-failure、不能自动重试或跳过新的失败。

52有序数组以JSON紧凑编码的SHA：`f787b30fec0af1db405b2f285f9398baf2f48fc66478ba5cb92de30588e72a8c`。当前selection函数对应resultTier=`full-selected-52-f787b30fec0af1db`，latest=`verification/regression-tier-full-selected-52-f787b30fec0af1db-latest.json`；具体新wrapper还须独立核真实字段和字节，不能用普通full-latest或旧结果代替。

新父须保存真实intent/terminal/latest-after原件，正式52有序entry或真实失败前缀、剩余未执行、source/evidence/旧链hash和实际runtime保护；父十项与每个需证明的业务清理独立。任何失败先保存，不把父十项当未知失败入口全库无残留；源码有新变化，重新按真实影响归属，不机械承接本报告已判同源的集合。

## 4. 必要97与最后A220角色义务

原necessary97=旧95+08b2的独立分层证据保持旧HEAD/plan/closure来源，不与新PASS数量相加。其与上述三集合交集分别 **55/0/42**；故A163不是necessary97成员，原97通过也不能当52本次已经执行，更不能重复计数。原来源单字段修复、两测试修复和各direct适用性及A162加载图/A198旧图/A167 pending9等既有限制继续保留，A210/A224义务不被补验自动关闭。

最后第172项 `scripts/a220-document-role-regression.mjs`（当前源SHA `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`）在新52父中是第52项，必须这一次真实完成，父52PASS本身不足以验收它：

- 从本父该entry的唯一原stdout `{ok,run,matrix,failures,cleanup,result}` 绑定本次 `A220-<token>` 与 `verification/a220/roles/<token>/result.json`，用真实startedAt/endedAt、sealed invocation和22个sourcePins核对；不要借旧R5或固定canonical。该脚本本来写唯一目录完整result，须及时保全本次独立原件。
- 四代表×R/RC/RA/RV/RD/EMPTY/ADMIN恰28组合，实际RC保存/RA审核而无create、RV/RD、EMPTY拒绝、撤权生效及生产RC选源等原断言保持。不是其他13组全路由重新实测的替代。
- 恰46组新PNG+DOM：28角色页+4 RA权限矩阵+8 R/ADMIN下载页+4 RC撤权+2生产RC选源；路径、hash、尺寸、actor/角色/账套/scene逐项绑定并独立目视。加载中或裁切如实记录，不能凑图。
- 8列表CSV与8整单CSV须实际浏览器download、字节/hash/当次单号相符；8打印记录须实际PDF完整响应与%PDF签名/blob弹窗。当前打印artifact没有PDF文件path，不能伪造8个保存PDF或纸面版式验收。正常70条artifact只是辅助数，不代替内容证明。
- unknownWrite/recoveryFailed=false、clientsClosed、ownedRolesRemoved、唯一cleanup的errors空、原角色/catalog/业务完整行保护、精确schema RESTRICT、controller ownership重查与四阶段清理、registered/drained/closed人数按本次实际一致、final保护检查完整。不能用新父auxiliaryFixtures.closed替代自有角色/业务/身份闭合，也不称序列倒回。

只有新52全部通过、上述新角色完整业务/输出/图/清理与既有直接证据和历史限定的独立最终审查齐备，才可讨论按修改后的分层/差集合同完成A220。此时仍须真实最终保存所需的主提交授权；当前主11/11和full4/4不增加，不提前13/18，不提前做成功F095更新。未来F095若验收条件成立也只最小追加真实证据、保留A3及未证auditLog/automation，不升A4。

## 5. 冻结的原序52项

以下是静态差集，不是已执行结果：

```text
scripts/a142-sales-return-regression.mjs
scripts/a142-sales-return-migration-regression.mjs
scripts/a143-master-data-import-regression.mjs
scripts/a143-master-data-import-migration-regression.mjs
scripts/a145-report-query-foundation-regression.mjs
scripts/a146-numbering-rule-closure-regression.mjs
scripts/a146-numbering-rule-migration-regression.mjs
scripts/a147-inventory-source-trace-regression.mjs
scripts/a147-inventory-source-trace-migration-regression.mjs
scripts/a148-inventory-movement-report-regression.mjs
scripts/a149-sales-report-regression.mjs
scripts/a150-finance-report-regression.mjs
scripts/a151-material-scrap-backend-regression.mjs
scripts/a151-material-scrap-migration-regression.mjs
scripts/a152-material-scrap-ui-regression.mjs
scripts/a153-6e-closure-regression.mjs
scripts/a162-purchase-publication-regression.mjs
scripts/a167-production-plan-multi-line-migration-regression.mjs
scripts/a167-production-multi-model-chain-regression.mjs
scripts/a168-production-plan-entry-ux-regression.mjs
scripts/a169-list-density-alignment-regression.mjs
scripts/a170-multilevel-production-procurement-regression.mjs
scripts/a172-purchase-planning-concurrency-regression.mjs
scripts/a176-purchase-plan-order-closure-regression.mjs
scripts/a176-uat-defects-regression.mjs
scripts/a179-warehouse-selector-regression.mjs
scripts/a180-warehouse-selector-initial-filter-regression.mjs
scripts/a184-a166-usability-regression.mjs
scripts/a186-selector-bom-regression.mjs
scripts/a186-permission-masterdata-regression.mjs
scripts/a186-production-output-regression.mjs
scripts/a187-standard-document-header-remark-regression.mjs
scripts/a188-production-line-remark-regression.mjs
scripts/a196-password-security-regression.mjs
scripts/a196-password-migration-regression.mjs
scripts/a197-kit-analysis-regression.mjs
scripts/a198-database-pagination-regression.mjs
scripts/a199-backup-restore-regression.mjs
scripts/a200-material-return-regression.mjs
scripts/a202-backup-location-regression.mjs
scripts/a209-master-maintenance-regression.mjs
scripts/a210-material-capability-regression.mjs
scripts/a211-product-master-usability-regression.mjs
scripts/a212-product-attachments-regression.mjs
scripts/a213-master-batch-name-import-regression.mjs
scripts/a214-opening-activation-regression.mjs
scripts/a215-stock-count-baseline-regression.mjs
scripts/a216-selective-issue-task-quantity-regression.mjs
scripts/a217-partial-completion-material-return-regression.mjs
scripts/a218-task-net-material-demand-regression.mjs
scripts/a219-purchase-return-replenishment-regression.mjs
scripts/a220-document-role-regression.mjs
```

接受的是当前来源适用性与差集方案，不是执行批准的替代物，也不发第五full/主12预算。原四full各自仍FAIL，主A220及后续包仍未验收。

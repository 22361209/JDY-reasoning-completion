# A220 plan07 / 05b 实际结果独立审查

结论：**PASS（证据一致性、五项信用承接与安全闭合审查），无阻断发现。05b 批次本身仍为 FAIL：5 PASS / A217 FAIL / A218 未执行。** 正式父 run `54f527e6123248b59787db6ec8baaea4` 的十项安全收尾全部成立，`safeToContinue=true / allPassed=false` 与原 exit1 一致。可承接 A167、A168、A188、A197、A216 五个实际入口；结合原82及已闭合05a2的A151，去重后 **88/97，余9**。这不是生产区域全过、full ready、A220/A210验收或再次 full 授权。A217根因由另一代理诊断，本报告未重复。

`A220_PLAN07_05B_EVIDENCE_REVIEW_PASS_5_CREDITS_SAFE_TO_CONTINUE`

## 正式来源与时间

计划 `verification/a220/resume-area-plan-07.json` SHA `0df035fbba918b320a40d0ad4b598b3df37fe2ae37a7440b62db4baeff1ad896`，HEAD `4030eeec3a5e56f8f2e6e252bb3c4bbaa907994d`。run wrapper SHA `724eaa51b7fc1006436596543702ab15078f734498156fd4872fb95bbae8b659`。本次从回执和已冻结计划核来源，不新跑 Git/全源扫描或运行態探测。

以下文件均在 `verification/a220/remaining-v7-batch-05b/`：

| 文件 | SHA-256 |
| --- | --- |
| parent-result.json | `1915912f22772a83d359f76b521c31c4bd43e3731db9a88bf9a156de97dc8f9a` |
| closure-review.json | `8e2ffc150e3e0b306d24b8e287aa59784564028495e463a7b98581985250f64a` |
| runner-completion.json | `e5ab2e89c70cab504600618cf6e3e7fc760b503e196e232d5845791f28cf1b1a` |
| intent.json | `8e4ffb8504890c339c65059ad3b7ba3e2bf22a653d50bf92aa61b25f46d88d70` |
| terminal.json | `4589e13a624a6f2de210f1c43898275d4c61b24c2a9bab969bc94d8ee7913c18` |
| runtime-before-safe.json | `195108959cee147c8f87834a61468ec7a768267421f11f9e12c2430eeff7d3b3` |
| runtime-after-safe.json | `b12ad4571aaffcf02e8758534544cca771c8ad7866401c08a960f2c927909837` |

wrapper `2026-10-06T06:45:17.285354Z` 至 `06:51:52.611709Z`，395.325888秒（6分35.326秒）；父 `06:45:18.498Z` 至 `06:51:51.651Z` 完全在此窗内。中国时间分别为14:45:17至14:51:52。原PID48090、exit1、终态和intent字段逐项等于completion相应字段。closure于 `06:59:23.375432Z` 落盘。

完整7项 selection/argv/order 精确等于 plan07 05b：mode selected、default fail-fast、resultTier `area:production-selected-7-a22949ce73c362af`，正式路径 `verification/regression-tier-area-production-selected-7-a22949ce73c362af-latest.json`。latestBefore不存在，latestAfter为本次新run；其SHA、closure.parentResultSHA与已保存parent实际字节SHA相等。没有消费旧latest。没有访问private中的原始双流，completion已保留其哈希。

父实际 total6/expected7、badCount1/scriptBadCount1/skipped1、setup.ok=true/error=null、terminationSignal=null。六个entry逐项为冻结清单前缀，时间位于父窗内，invocationEvidence均同父run/正确childScript、available=true、sealed=true、partial=false；sharedStateInvariantError全null。六项诊断均与正式项对应，原status为0/0/0/0/0/1，invalidEvents0。A218是唯一未执行后缀，不能算失败或通过。

## 五项 PASS 的实际覆盖与结果载体

固定 `verification/a167-…json`、`a168-…json`、`a188-…json`、`a197-…json`、`a216-…json` 当前均已恢复为运行前历史字节，时间/内容不是本次。runner既有artifact恢复合同会在secret扫描前恢复这些旧文件；不能用它们归档新结果，也不能因文件mtime较新而改写其历史身份。

| 正式入口 / entry UTC时间 | 当前证据与实际覆盖 | 限制 |
| --- | --- | --- |
| A167 production-multi-model-chain；06:46:07.265–06:46:11.893 | 父stdoutTail可完整解析为本次JSON，batch `20261006064609`；2计划行/2任务、稳定产品/计划行ID、重复下推拒绝、两领料量6/6、已领套数3/2、完工3/2、混母件拒绝、入库后反审领料拒绝、可完工2。 | 本次完整结果载体是固定父文件的该entry，不是当前历史child JSON；无本次截图，也无独立业务删除回执。不得补造本入口“全部业务零残留”。 |
| A168 production-plan-entry-ux；06:46:12.168–06:46:22.606 | 父stdoutTail为完整本次JSON，batch `20261006064613`、generatedAt06:46:21.404；行号内操作、单行禁止删除、输入框尺寸、Esc/Enter/Tab、完整选择器回退、插删行、保存后两产品稳定ID检查。 | 不具备顶层ok字段是原脚本合同，正式entry ok/status0与完整checks共同成立；两图的可见限制见下。父内结果不能冒称独立新文件。 |
| A188 production-line-remark；06:46:22.883–06:46:32.049 | 本父新摘要run `c5dbb1eb-abca-490c-b448-bf3e57b2ed2c`；来源保存/重开、冻结任务备注、目标覆盖/显式清空、来源变化不回写、第二批快照、目标详情/列表/CSV/PDF和锁顺序；3 PDF blob、4来源保存、4目标草稿、8目标详情、unexpectedWrite0。 | 当前源码page.route拦截API，是前端带固定响应的合同；不升级成真实后端业务链或真实PDF服务验证。新完整requests/scenarios独立JSON已被旧基线恢复，本父只保存摘要，不能拿旧canonical完整result冒充本run。 |
| A197 kit-analysis；06:46:32.323–06:47:10.568 | 独立 `verification/a197/3f0fbdf18cd3/result.json` SHA `96cb6d849b68475779288987df3a9afc822de6e5bbc06e02a1d2634e79b93978`，完整JSON与父stdoutTail相等；子时间06:46:33.645–06:47:08.001。12断言、两个型号聚合一物料/仓行、detail/list均16需求/10库存/6缺口、稳定聚合ID与双来源、只读库存不变。 | 本次真实页面只证明计划总需求估算的这组聚合事实，不以此替代A218任务净未领。 |
| A216 selective-issue-task-quantity；06:47:10.849–06:49:26.717 | 独立 `verification/a216/a13443cb07c069e7/result.json` SHA `88665e49dabb6742be272ced9a927c71ee0efc9c527e042ccd71131cc86c4988`，run `A216-a13443cb07c069e7`，子时间06:47:12.172–06:49:21.814。10断言：A100/B0，真实UI只选A4并保存重开、审核A96/B0、B后续可领10、反审恢复A100；根10改5 API409与完整不变、UI保护/同值保存、子任务只读、普通任务10改5、新建清除旧保护。 | 完整无效输入/重复来源/红冲/tenant/锁等待矩阵由既有后端专项承担，独立result明确此coverageDependencies；不能从本10断言泛化全矩阵。 |

A167/A168父内完整JSON文本（`stdoutTail` UTF-8精确字节）的SHA分别为 `de7150849348e6124dbb257b7af1eed5596331c446900b501e4ea4baf4b14c33`、`bff9bc950fc22fbf3779f44cbcd031bb60bdf73ad2fba84335dc5ea54e6745a2`。后续若root派生安全子结果，应记录来自固定parent SHA与script的派生关系，不谎称原程序保留的独立文件。本次未复制或派生资产。

## 清理和安全继续

父十项：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock prepared+committed、suiteIdentity cleanup/runtimeAccessCleaned/closed、secretScan ok+residueFree、per-entry原状态全部true。suite身份按合同保留禁用墓碑：principalDeleted=false、retainedDisabled/reusableTombstone=true、runtimeAccessCleaned/closed=true，不能写成物理删除。secret扫描记录56个变更文件，exposed/remediated/classificationErrors/cleanupErrors/residue均为空；本审查没有再做敏感扫描。

completion/closure证明inputPinsUnchanged、parentPIDAbsent、canonicalLockAbsent及实际工作区干净。此selected run的strictCleanOptionEnabled=false是原语义，不是full；executionIntegrity.complete=true。前后runtime安全投影均ok，原8容器/11卷、监听、fingerprint、四HTTP保持；本审查只读安全回执，没有再次探测运行态。

A197本次独立结果的cleanup=true、businessComplete=true、baselineEmpty=true、cleanupFailures空、recoveryRequired=false；会话logout、requestsDrained、businessRestored、completeSetsCompared、identityClosed均true，request/seed/cleanupSQL不确定、clientClosureFailed/recoveryFailed均false。

A216本次独立结果businessComplete/sourcePinsUnchanged/clientsClosed=true、unknownWrite/recoveryFailed=false；唯一main cleanup ok、errors空，锁释放、logout、drain、精确业务删除、身份关闭、schemaRemoved成立。controller的ownership/recheck、clients、requests、identities、removed、otherAccounts/sharedAdmin unchanged全部true，2注册/2排空/2关闭actor。全部protectedChecks为equal=true；这些是该run的结果证明，不读取其恢复/归属快照。A167/A168没有上述逐业务精确删除回执，本报告只承认各自正式PASS与父既有共享安全合同，不扩成所有legacy业务夹具已删除的证明。

因此本批可按既有规则安全进入后续最小差集安排；不意味着原v7前批allPassed门禁可以直接绕过，更不授权自动重跑05b或其五项PASS。A217保留FAIL，A218保留未执行；后续计划由root按故障审查结论明确绑定。

## 九张新PNG与可见边界

已逐张只读查看9张新图；A197及A216共5张PNG/5份DOM均与独立result声明SHA/子run/capturedAt匹配，捕获时间位于对应child窗内。A168/A188各2张由本父新摘要直接引用，文件名含本次batch或runShort，已读文件计算SHA，不使用固定旧图。未做浏览器操作。

| 当前新文件 | SHA-256 |
| --- | --- |
| verification/playwright/a168-production-plan-lookup-20261006064613.png | `75b8d4f42ff6975199d4adc29cae31a378d6f70d7dbdd6ed9cb0a75f04ce5c07` |
| verification/playwright/a168-production-plan-two-models-20261006064613.png | `37b492c26a6559257a70f89b52166d2ac773fa769be58af408c57212caa5a638` |
| verification/playwright/a188-task-snapshots-C5DBB1EBABCA.png | `2b8efc2d5f01db406e914c3b60f711366a4d896e607c8f3b3565543764050f9b` |
| verification/playwright/a188-target-detail-lists-C5DBB1EBABCA.png | `d0a2f8ba923c9dce72a2d212fd2b1e763686f7d3e922af5457f4cff557ff7dd8` |
| verification/a197/3f0fbdf18cd3/kit-analysis.png | `a7e5b18bcc960427605382a16ddbe9c4e3db0af82049b109e8cb42d0c713fe6a` |
| verification/a216/a13443cb07c069e7/selected-A4-reopened.png | `814deced110c37444ce2d5799c5521247d2d9877c5f8ea313df6b4e02ce8c877` |
| verification/a216/a13443cb07c069e7/A4-audited-B-still-zero.png | `46acb458715ec885939640a65d3c201b28c9928fb53e13c458080e1b185082d4` |
| verification/a216/a13443cb07c069e7/root-quantity-guard-after-save.png | `bfe35d72b2ee52acee56ac15c4b67bc137e952fe72776ba5990169a7ae743e26` |
| verification/a216/a13443cb07c069e7/ordinary-task-quantity-five.png | `c3317eae75a83a6e2030e211a8393ff6c8e241c99d8c1ef164f0d7cec71389f9` |

- A168 lookup图的搜索输入为前缀，屏幕显示“没有匹配的可自制母件”；只能证明该捕获时点的输入/空候选状态，不能说图中已有候选成功选择。双型号图显示本次两行产品和仓库/车间，但仍草稿、无单号、有未保存改动；保存成功依据后续API读取的checks，不从该图声称已保存终态。
- A188任务图显示本次runShort的母件/材料备注快照；右侧行备注有横向裁切。列表图显示产品入库单一行和导出菜单，但当前视口看不到完整行备注列。两图都是上述前端固定响应合同产物，不提升真实后端/全部输出内容证明。
- A197图清楚显示本次检索码、单一合并行、需求16/可用10/缺料6及缺料状态；页面选中“计划总需求估算”，保留其模式边界。
- A216四图清楚显示：重开草稿仅一行A数量4/库存100；已审核仍一行A数量4/库存96；根任务数量10与具体下级任务/采购申请保护说明；普通手工任务数量5与两物料需求各5。第二图没有把B库存单独列出，B仍0由独立结果中的完整行/API断言证明，不从截图文件名代替证据。

DOM：A197 `kit-analysis-dom.txt` SHA `c149540b9b3fe7cc549e820ae029c2672ad79498976a0f24387721ff6f0c22a6`；A216同目录四份 `*-dom.txt` 按PNG表顺序SHA为 `1a28aae1fc721d1443a5801db791c3505a532453b22344b455c5d4ba6ca043e0`、`d8907f4d814b6fb08793df44d95f1e0a7ffc7faef94fb071f5136e2f99f5a35f`、`a46cbb4c121b0bf3558ef9d0423819bf009140e2a11ff9c3770378438fc053c1`、`b97849c08012ff453cdc21f00a87351e18a0e6662cb345239361f1ca4311b612`。此处只核原字节/声明，截图已另行目视。

## 88/97 与剩余边界

精确读取05a2 closure SHA `7848ef67d054951954b71b3816069923f723cdfc4163eda9e7056d5b21ebd67a`，run `e3e4bec320bb443dbaa67d8ce03f7856`，同plan/HEAD、allPassed/safeToContinue=true、唯一passed为A151迁移。其业务专项审查归另一报告，本次仅核信用集合前置。原82、该1项和本5项互不重复，并集为necessary97子集88。

剩余精确9项：A217 partial-completion-material-return、A218 task-net-material-demand、A95 lifecycle-workbench、A104 document-lock、A38 document-pdf-output、A39 core-document-pdf、A119 account-set-switch-ui、A119 full-isolation、A140 employee-financial-account。仍需按实际故障/续跑计划及来源适用性验收；不改原plan07准备时点82/15，不洗旧05、05a或A217失败，不将A218标PASS。

本次仅只读现有正式JSON/必要源码、精确子结果/PNG/DOM并写本报告；没有测试、suite、API、DB、服务、进程或浏览器操作，没有读private、凭据、归属/恢复快照或原始日志，没有改repo/verification，没有复制资产或新增完整性/敏感扫描。

# A219 full 失败检查点独立审查

结论：**通过本次失败检查点审查；阻断发现 0。** 这是归档真实性及范围审查，不是 A219 业务验收通过。A219 保持未验收，原18包11/18，full 1/1 已用且结果 FAIL，135 项未执行；第4/10检查点尚待 root 本地保存，之后独立 R3，不重跑 full。

审查仅读取现成 JSON、报告、直接源码及只读 Git 状态/HEAD；未运行测试、DB/API/Docker/Redis/浏览器或服务命令，未写仓库。额外文件只在 `/tmp`。未重新验任何业务。

## 核对结果

| 项目 | 独立证据及结论 |
|---|---|
| 被测源与运行身份 | intent/result/parent-result 的 SHA256 与 safe-summary.sourceFiles 完全一致。run 均为 `571b08b32eb64b00a91afee52070b361`；intent/result/testedHead 及当前只读 HEAD 均为 `0741fcf8754829e1d29cffee5904cb7e9fe8b2bc`。当前 manifest SHA 与 intent/safe-summary 相同。parent preflight/postflight cleanWorktree 都为 true，executionIntegrity.strictClean=true |
| 171 选择与真实执行前缀 | intent.expectedScripts 与 parent.scriptSelection.scripts 逐项完全相同，171 项无重复；36 个结果的脚本顺序恰为前36项，35 PASS、第36项A43 FAIL；safe-summary 的135项 notExecutedScripts恰为余下后缀，未把未执行记通过 |
| 失败模式与 full 额度 | intent.fullAllowance=1，safe-summary.fullUsed/fullMaximum=1/1；intent/parent continueOnFailure=false，result code=1、ok=false、publishedCurrent=true、staleLatest=false。主包文档与总表保持full失败、整体未验收、A220未激活，不借28/28定向证据改写full |
| 八项父收尾 | safe-summary.closure 与 parent 的 auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteIdentity.cleanup.ok、secretScan.ok/residueFree、postflight.ok 逐项相同且全true；suiteLock releasePrepared/releaseCommitted均true，后续现成检查摘要记录锁不存在 |
| 身份语义 | safe identityCleanup 精确对应 parent 字段：runtimeAccessCleaned/closed/retainedDisabled=true，principalDeleted=false；报告如实写保留禁用墓碑，未称全部身份物理删除 |
| A43 失败事实 | 失败摘要绑定parent SHA、原stderr SHA及当前脚本SHA，child开始/结束/705189ms/status1/invocation字段均与原parent末项一致。独立解析原stderr：5请求、5响应均200、0网络失败，5请求keyword均空。因此“未收到精确筛选响应”成立，“无任何响应”或“导出接口失败”不成立；报告表述准确 |
| 外部调用闭合 | 原invocation为available/sealed=true、partial=false；Docker intent/completed=655/655、pending0，psql85+Redis570；spawn intent/spawned=1/1、pending0。报告正确限制为调用已收束，未用它替代业务清理证明 |
| 默认预设竞态 | 直接源码存在异步默认预设返回后覆盖query：DataListPage.vue:1565-1604。现有网络形状与该候选相容，但没有原run预设响应/DOM时序；报告明确“需独立复现、未证实根因”，未越过证据边界 |
| 原child结果缺失 | 当前通用 `verification/a43-operation-log-export-regression.json` 的安全元数据确为2026-07-16旧PASS，精确匹配 excludedGenericResult；不属于本轮。父run最终基线恢复见run-regression-tier.mjs:1023-1032；A43 finally中cleanup附加失败仅写结果、末尾只重抛primaryError见a43脚本:2438-2464。报告排除旧cleanup且不从stderr缺字推断本轮清理全过，正确 |
| 105表现态只读检查 | 读取已存在的私有metadata-receipt、marker-counts-receipt和summary；两SQL exitCode0，metadata恰105表，counts恰同105表、全部0，private summary与verification摘要一致。按已读脚本重建两个SQL文本，SHA与两原回执完全一致；未执行SQL。归档摘要的tableCount105/knownMarkerRowCount0/nonzero={}成立 |
| 只读脚本判断 | `/tmp/a219-a43-inspect-readonly.py` 的外部行为仅固定容器ID的inspect、PG READ ONLY事务内SELECT/SET LOCAL/ROLLBACK、Redis SCAN/TYPE/HGET；无DB或Redis写入。其写入仅为私有本地回执及verification摘要。此次审查没有运行此脚本 |
| 现态检查局限 | 回执显示Redis可见primary键0、ownedPrimarySessionCount0、marker键0。缺原UUID/session集合意味着不能证明没有未知孤儿或重建逐行旧清理回执；报告明确这一点。105表marker0仅是该时点未见唯一标识匹配行，不能替换原child cleanup证据 |
| 脱敏复制 | 归档safe-summary与a43-failure-safe-summary与verification版本字段完全一致；a43-current-readonly-inspection只去掉privateDirectory，其余字段完全相同。无将旧PASS或猜测根因混入本轮脱敏结论 |
| 修改边界 | 当前只读Git状态：4个既有文档修改（docs09/12、总表、验收README），本次报告及assets/A219/full-01新增；没有产品、测试、config改动。docs09/12/总表/验收README已链接本检查点；R3仅声明为保存后独立处理，未混修当前采购diff |

## 时间与预算

- 包装器开始/结束来自intent/result：`2026-10-05T14:34:00.919Z` → `14:52:36.105Z`，独立计算 **1,115,186ms = 18分35.186秒**。
- A43来自parent：`14:40:22.560Z` → `14:52:07.749Z`，独立计算 **705,189ms = 11分45.189秒**。精确响应30秒超时没有被误写成整个子脚本时长。
- 原激活`2026-10-05T12:07:00.360575+08:00`至本次full结束为38,735.744425秒，约**10小时45分36秒**，报告正确；未把依赖期间归零。
- 报告的Goal累计`69,373,603 tokens / 198,314秒`来自主线程本轮实际 `get_goal` 工具观察（主线程确认 updatedAt=1791212099），**没有原始文件回执，本审查未独立读取该时点Goal状态**。仅独立核算：减激活`62,017,131 / 168,318`后为**7,356,472 tokens / 29,996秒**，与报告完全一致；不能把Goal计时与上面的完整墙钟时长混同。
- 当前任务包明确墙钟/Goal/累计代理/压缩无上限、并发主外3槽、提交最多10、主包已3且准备第4、full最多1且已用1。报告未声称新预算、未提前把未提交检查点计为已提交。

## 非阻断文案

`docs/12-当前批次验收清单.md`“已知待办保持”段仍有“这里不预判本次full成败”旧准备态语句；可改为“本次full失败事实保持”。当前状态/终态/报告已明确失败，此处不构成结果失实的阻断项。候选准备段已标为“已执行的历史准备”，无需改写其中旧0/1准备记录。

## 审查产物

`/tmp/a219-full-independent-evidence-checks.json` 保存本次离线逐项比较、SHA/计数/算术结果；它不包含原始凭据、私有业务行或新运行结果。本审查通过只允许将上述真实失败事实作为本地主包检查点归档，不关闭A219/A210，不替代独立R3复现、修复和后续必要覆盖。

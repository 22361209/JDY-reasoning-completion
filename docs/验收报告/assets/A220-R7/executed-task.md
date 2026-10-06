---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A220-R7
title: A153页面导航可靠性
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R7 A153页面导航可靠性

## 当前状态

2026-10-06 10:27激活，唯一活动包。A220-R6已验收提交`0fee6500`（2/10、full0/0），工作区干净；原测试资源已恢复，无活跃suite，canonical已释放。主A220保持未验收、2/10提交、full0/1；必要覆盖确认35/97、4新PASS待主包承接。原18包12/18，A210待验收、A211—A219完成、A221—A224未激活。

## 目标

本包解决必要入口A153当前浏览器首个页面20秒DOMContentLoaded超时。原run25177a38fdb979ce8a711596536b47b0的HTML响应10.343秒、总22.731秒且12个前端资源pending，未进入业务断言；根因尚未知。优先量测同Node同步进程监控及完整性扫描、代理I/O与Vite/浏览器之间关系，再仅修有实测支持的原因。JDY参考不改变本项可靠性或安全合同。

## 允许路径与责任

root为唯一源码、docs/config、Git与运行写入人，子代理只读诊断、独立review，报告写指定/tmp。允许路径：本任务docs/09、docs/12、总表、archive/报告/assets与索引；scripts/a153-6e-closure-regression.mjs、scripts/helpers/a208-current-browser.mjs、scripts/helpers/regression-process-tree.mjs及直接相关局部tests。测量程序先放/tmp，不作为标准业务PASS。若实测需要其他共享保护/执行机制变更，先冻结具体扩展和必要合同，不混入本包猜测性优化。

已有候选源码：进程树每1000ms同步ps，guard在调用前后逐字节核全部tracked来源，同一Node还处理代理和Playwright消息。不将旧失败时CPU观察当成确诊。复用现成baseline、进程树、代理和导航helper；不复制全套回归框架。

## 验收与执行顺序

1. 保全原FAIL，核无活跃suite/残留；冻结当前来源。一次有界只读计时：源码扫描/ps耗时、事件循环延迟、匿名前端资源或页面导航。分开报告真实guard与等价组件诊断的证据边界；不触碰现有账号/业务，不预热作为修复。
2. 依据测量选择最小实现。保留每次完整性校验、进程PID/lstart/指纹、领头退出后的已证明后代、未知归属拒绝和每次发信号前复核。不得以缓存、跳过守卫、放宽pollInterval或导航20秒掩盖问题。
3. 一次受影响局部合同：现有process-tree身份/后代及浏览器导航/传输合同；新增只覆盖确定的失败机制和负路径。独立review后执行标准selected A153一次完整fault+formal，保留全部22图、28报表、权限/tenant和清理断言。原历史22图缺失不重写，必须形成当前新证据。
4. 实际新问题先保留证据、确认安全收尾，必要时独立分包；不无变化重试。真实执行期间冻结全部tracked来源。结束核父收尾、资源与锁，归档一次完整性/敏感信息检查、文档治理和独立本地commit。

## 时间策略、预算与停止条件

预计1—3小时，置信度低，主要不确定为性能根因与涉及的最小共享边界。墙钟、Goal tokens、累计子代理和上下文压缩不设上限，沿用户授权user_authorized_20261003_unbounded_tokens_agents与user_authorized_20261003_unbounded_compactions；同时root外最多3槽。每约60分钟核对新增实测或实现进展。

提交1/10（激活2435873f）；full0/0，本包不跑full、不重跑旧full。每阶段一次针对性门禁，只有代码变化或新失败理由才补受影响验证。主A220 full0/1保持。有限提交70%及10次按规范汇报；必要范围外问题沿user_authorized_20261003_out_of_scope_continuation先留证、独立分包连续处理，不因数量停止。身份/数据/原资源漂移或未知写入立即先安全收束，不能以性能理由放松。

## 明确不做

不改ERP产品业务、不修A196迁移健康1秒超时、不改A115/A126/A162权限合同候选、不调整回归manifest或扩大功能；不重放旧事故，不批改历史报告，不造父PASS。不push、不上线、不覆盖原业务数据。A220及18包整体未完成，不以导航诊断或局部通过替代业务验收。

## 10:39 实测结论与最小源码范围补充

真实guard诊断e3f553fde33492e34525f7121c2a7d23在原来源2435873f下完成：三次原样ps调用含全部守卫耗时944.816/946.820/948.655ms，50ms定时回调迟895—899ms；child、描述符、已签名watchdog/ACK均闭合，Docker intent为0。前置对照在未安装FS boundary下465—514ms，同源生产FS组件安装后1007.716ms。源码证明openSync/closeSync的ESM活绑定被公开写保护包装更新，导致每次4187文件/140MB完整扫描重复执行路径保护。此为已实测的额外同步成本；不声称它是旧导航失败的唯一原因。

必要源码扩展仅scripts/helpers/regression-execution-integrity.mjs与scripts/tests/a220-readonly-integrity.test.mjs：模块初始化捕获两个私有文件打开/关闭函数及固定O_RDONLY|O_NOFOLLOW标志，仅stableFileBytes用它们读取自己打开的描述符。原逐文件完整读、前后stat/路径/inode/字节/SHA、Git/来源全校验保持；persist/capability、公开fs守卫、process-tree的1000ms及浏览器20秒均不改。不导出原始函数或FD，不缓存任何校验。

先旧实现运行新合同证明具体失败，再最小修复，运行既有execution-integrity合同和新合同；完整guard前后计时验证外部边界与闭合。独立diff review后进入一次A153标准selected fault+formal。原旧源码诊断与故障记录保留；未修改的process-tree/browser合同以源码SHA适用性引用，若后续改变这些文件再补直接验证。

## 10:43 实施与独立范围外发现

最小修复仅增加三个私有常量并替换stableFileBytes的open/close两处；完整校验及其他写路径不动。旧实现新合同在逐文件重复边界处42!=0失败，修复后该项通过；既有execution-integrity合同通过，新R7准确合同9/9通过。另原生protected FD close断言在修改前后都失败，保留两次FAIL输出及原严格测试；独立登记[A220-R9](plans/a220-r9-protected-descriptor-boundary.md)，在主A220最终验收前处理，不改本包guard。R7最终合同改为验证私有读取完整打开/关闭每个自有FD且原有sentinel FD一直有效，公开wrapper身份和保护路径写拒绝保持；不将已发现的FD保护缺口写成PASS。主A220仍未验收。

独立最终diff review已通过（/tmp/a220-r7-final-code-review.md），未发现新增问题。待保存实现为2/10后，依次运行同一真实guard诊断修后计时、一次scripts/regression-child-process-guard-contract.mjs直接合同（不是full tier），之后一次A153 selected。一次--list在新测试未加入Git index前被untracked-source保护拒绝，尚未创建suite/夹具；保存tracked来源后再列举，不计业务入口执行或FAIL。

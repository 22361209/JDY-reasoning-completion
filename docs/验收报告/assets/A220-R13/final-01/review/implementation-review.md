# A220-R13 治理校验器最终实现及直接合同独立审查

A220_R13_IMPLEMENTATION_ACCEPTED

结论：当前最终两文件及v2直接合同接受，0个剩余阻断。第三轮首轮绑定捷径已修复并有对应实际反例；本结论只绑定最终453172/4971源码与57项结果，初版45不是当前完整验收证明。不是未来第三full或未来提交PASS；当前文档治理、新增归档完整性/敏感检查、最终报告及独立本地保存仍须root按本包合同完成。

本次仅只读源码diff、当前任务、公开结果及文件哈希/Git元数据；未执行任何门禁、业务、DB/API、浏览器、进程或运行态操作，未读private，未改repo；仅写本/tmp报告。

## 精确最终来源

本轮读取HEAD为376371e30aa0356f383192827d54d881972e69cc。当前实现范围是修改checker并新增直接合同，另有明确的R13激活/历史冻结治理文档；不是干净工作区或已提交的新来源。backend/frontend/config/manifest无本次diff，新增合同不进入172 manifest。

| 对象 | SHA-256 |
|---|---|
| scripts/docs-governance-check.mjs（最终） | 45317202b7fee62068cb3362c6e999c2eafa57a3ab4da922e5a516c434377242 |
| scripts/docs-governance-full-budget-contract.mjs（最终） | 4971e7c7686e267fbdc0beb608e04d6cda956c0bcb6d1a4a264b2984f0e7e05a |
| verification/a220-r13/docs-governance-full-budget-contract-v2.json | e00f956f7b793d09dde191b42016f7be72d3ac3cd07a0964eec786b6eb0be989 |
| verification/a220-r13/baseline-numeric-cap.json | 29b318acc50ded70234dfa45f1922fc0893a6133ebdee3d6bc4e59a1325c16a3 |
| HEAD中的旧checker | 7a6b7a3f3412b529f4cd2d0fadaf195d38a87d7721ca899272b0380e26189deb |
| verification/a220-r13/initial/source/docs-governance-check.mjs | 5d6eef0cf72cbba63491bffd6d63f2c55207389fdeb17cc2f1b5960f0141ce55 |
| verification/a220-r13/initial/source/docs-governance-full-budget-contract.mjs | 39264d7225201a7793b4a2730f47cd6382a1ee0be4cbebf035a3d51277af0cb6 |
| verification/a220-r13/docs-governance-full-budget-contract.json（初版45） | e31a2fd6e5a1e35e44911351842dabda4a1e41eb10c3f5d4c880c6aa61ab189b |
| verification/a220-r13/first-binding-gap.json | 378dfe6a14397e2d2c3c27638206d6082200bca6edb8c7a1bbdbe38bfddc8f03 |

读取时docs12与docs/plans/a220-r13-third-full-governance.md同SHA b69d3531f701e980b978b376b3bb0d3d4347501a226e4af099b5e8364003db36，唯一活动R13/full0，允许两源码及必要治理保存；最终文档仍由root后续收口。

## 最终源码判断

1. checker:50开始的checkAuthorizedThirdFull现绑定15个固定字符串及正文完整行：A220/字面3、新第三授权、首轮feed1155f5d743b3abf9b5a45310daaa/51/SHA7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038、旧第二授权、第二轮5c16e44b2f09466f99f10de69cb26e61/98/SHA8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d、精确R12scope、no-fourth、fullGateRunsUsedBefore2、完整172及唯一标准full命令。值经正则转义，^key=value$逐行匹配，正确命令后追加参数不能充当合法正文。
2. 仅task.maxFullGateRuns原字符串严格为"3"时走专用分支，它自身严格要求taskId=A220；其余仍为原integerOrUnbounded(...,0,2)。4、03/3.0/3e0不能借新分支通过，其他任务3留下明确错误。不是普遍放宽各包默认配额。
3. 原unbounded和Number(maxFullGateRuns)>1第二轮分支保持，3仍继续核原first结构、second scope及no-third合同；没有early return、删除错误或跳过后续通用/发布批次/heading校验。最终新增first三项在专用分支独立留下错误，因此即使旧firstFullStoppedBeforeScripts=true也无法清除或绕过。本次实际首轮已经执行51，必须保留这项新约束；旧2自己的合法预检例外未被改变。
4. maxCommits1..10、其他预算、record-and-package/releaseBatch、链接/历史标记/报告索引和全checker启动逻辑未改。未改runner/auth/业务/manifest，未用unbounded表示本次额度。
5. fullGateRunsUsedBefore清楚表示批准第三轮前冻结的已用2，不要求未来终态伪写仍用2；第三轮实际启动后应如实记录已用3。checker只验证治理结构，不负责证明真实聊天授权或原子消耗额度；后续计划/包装器仍必须保证一次新父、完整172和无第四次，不能拿本次文档校验PASS替代全部运行前置。

## 初版实际缺口与v2关闭

原baseline内嵌旧checker SHA与实读HEAD旧文件一致，2项实际检查为原第二合同接受、精确第三合同被旧0..2数值cap拒绝。

初版45结果与initial/source两个文件字节一致，但first-binding-gap.json明确ok=false/actualCheckerAccepted=true：旧5d6e分支没有固定first三字段，错误first run加“首轮 full 预检未执行脚本”会借旧例外放行。该缺口证明、45结果及原源码均保留，没有把它们改写成完整安全结论。此前本报告处于待最终源状态，最终接受只从当前v2开始。

从初版到最终，checker仅在专用approved对象增加first run/executed51/SHA三项；直接合同同步增加这些输入/缺失反例、shortcut拒绝/旧2例外保留、正文task/budget和通用heading/snapshot反例，并把新结果写入独立-v2路径。未放宽原断言，未修改初版结果。

当前v2 JSON：ok=true/baselineOnly=false/count57，57条名称唯一且passed全true，sourceSha256精确等于最终checker453172…。源码字段缺失会按原循环分别产生frontmatter/body拒绝；最终额外实际证明错误first+旧预检文案被专用绑定拒绝，旧2仍允许其既有预检例外。45与57是不同阶段/不同来源的记录，不能累计成102项独立覆盖。

结果本身只内嵌checker SHA，不内嵌contract自身SHA；本报告已固定实际contract4971…字节，不虚构JSON具有不存在的字段，也未重复运行补造取证。

## 合同执行真实代码的依据与范围

contract:9、12—18直接读取当前checker，提取parseFrontmatter至checkCurrentLinks之前的实际helper段（包含新增函数），以及唯一checkTaskAndSnapshot段；没有复制校验逻辑。测试approved常量是输入夹具，不是替代实现；expect只以生产相同语义收集错误。

evaluate用VM执行这些实际函数，readFile仅接受虚拟docs09/12两个路径且utf8，额外读取拒绝，实际调用必须返回active且恰两次读取。没有import整个checker、真实业务/child_process/API调用；仅真实读源码/旧冻结文档和以wx保存公开结果。负例须出现对应错误理由，不能仅因其他无关错误就记通过；正例errors必须严格为空。

57项范围包括旧0/1/2和精确3正例、授权/两轮来源及正文/第三scope/used2/172/命令的独立缺失或错误拒绝、其他任务/4/03、选择器/continue/正文尾参数、first预检shortcut、旧second guard及unbounded正负例、通用heading和snapshot约束。未宣称执行全治理链接/归档扫描或任何ERP业务/full。

## 当前包及剩余交付条件

当前R13正式合同与09/master一致：R12第7验收已保存376371e3，第8纯治理交接暂挂；A220仍9/10、full已用2/获准上限3，第三未运行，原18包12/18。R13计划1次独立保存/maxCommits10/full0；必要连续分包已有授权，不需要重复向用户申请本次窄修。

root尚须完成R13最终报告/索引、正常当前docs治理、一次新归档完整性与敏感检查、独立本地提交及干净证明。实际正常治理对象应是当时R13/full0，不能提前称恢复后的真实A220/full3合同已经通过。R13收口后恢复R12，只做已确认的第8授权/纯治理交接；checker源码成本留R13。A220恢复后再冻结完整172计划/readiness及新鲜守卫，主包承担第三full和最终验收成本。

本接受不改历史full/selected FAIL，不预写未来门禁、交接或提交PASS，不表示第三full已经运行。

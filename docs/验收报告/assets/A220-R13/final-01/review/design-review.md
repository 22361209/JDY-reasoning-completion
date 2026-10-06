# A220-R13 full 配额治理校验器最小设计审查

结论：存在真实治理兼容缺口，适合拆为独立A220-R13。用户本次“确认”已由root明确关联第三次完整172 full及R12第8纯治理交接，不需要为这一必要依赖重复申请许可；但源码修复必须由R13独立review/验收/提交，不能混入R12纯治理提交。本报告只接受以下设计边界，未实施、未运行任何门禁、DB/API/运行态或private读取。

## 直接根因与不改项

scripts/docs-governance-check.mjs:111调用integerOrUnbounded(...,0,2)，数值3在校验授权前已报错；117—142只有second-full结构（firstFullGateRunId/executed/SHA、second修复scope、no-third条件）。一般执行policy允许用户明确提高配额，但现有checker无法表达已经直接批准的精确第三轮。不能写maxFullGateRuns2或unbounded绕过。

本次读取checker SHA7a6b7a3f3412b529f4cd2d0fadaf195d38a87d7721ca899272b0380e26189deb；policy SHAa19065cda36579f60a21983a5798f68583e21be37178150bdf2314ebff25d257；已呈现的申请/tmp/a220-third-full-approval-ready.md SHAe436bc5495eb7cd0294e8bc512b27da107aa26ddfa27811998accbf530707c10。申请文件的“未批准”是原呈现时点，不可用其旧文本否定用户随后直接确认；root应另追加实际授权来源/时间，不回改原申请或旧失败。

不改maxCommits1..10、其他预算、0/1/原2分支、既有unbounded授权条件、record-and-package适用范围、releaseBatch及报告索引/历史标记/链接校验。4仍拒绝；不泛化所有任务的默认上限为3，不发明第4次权限。

## 最小源码形态

优先保留现有函数/入口，在现有full预算段局部增加分支即可，不新建通用授权框架或I/O模块：

- 仅当taskId严格为A220且maxFullGateRuns原字符串严格为"3"时，允许数值范围上限3；其余仍调用原0..2范围。这样4、其他任务3、03/3.0/3e0等非规范特殊写法均不能绕过专用分支。
- 现有unbounded分支原样；原Number(maxFullGateRuns)>1的第二轮合同继续校验。对3再加完整的本次专用校验。不能使3借“首轮预检未执行脚本”例外跳过真实两轮历史；额外严格绑定以下已知事实。
- 新分支不通过任何一项就调用原expect收集错误并最终非零退出；不提前return跳过checkTaskAndSnapshot后续通用/发布批次校验。

建议第三轮任务使用下列结构（字段名可由root统一确定，但语义及精确值不可减少）：

| 字段 | 本次精确要求 |
|---|---|
| taskId / maxFullGateRuns | A220 / 3 |
| fullGateAuthorization | user_authorized_20261007_a220_third_full（建议作为本次已确认授权记录token，须与实际记录一致） |
| firstFullGateRunId | feed1155f5d743b3abf9b5a45310daaa |
| firstFullGateExecutedScripts | 51 |
| firstFullGateSummarySha256 | 7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038 |
| secondFullGateRepairScope | 保留a223-r1-r2-r3-a58-owned-user-and-reset-response |
| secondFullGateNonRepeat | 保留no_third_full_without_new_authorization，表示已被本次新授权满足的原条件，不抹历史 |
| secondFullGateRunId | 5c16e44b2f09466f99f10de69cb26e61 |
| secondFullGateExecutedScripts | 98 |
| secondFullGateSummarySha256 | 8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d |
| thirdFullGateRepairScope | a220-r12-a112-owned-fixture-and-response（仅本次已验收窄依赖，精确token） |
| thirdFullGateNonRepeat | no_fourth_full_without_new_authorization |
| fullGateRunsUsed | 2 |
| fullGateScriptCount | 172 |
| fullGateCommand | node scripts/run-regression-tier.mjs full |

新授权token、第二轮run/executed/SHA、第三scope、no-fourth、used2/count172/command都必须同时在正文有明确结构化记录，不能只在frontmatter、旧历史段或不相关片段出现一个数字即算通过。建议固定第三轮记录块逐行key=value，使用转义后、行首行尾锚定的精确匹配，防止正确值后追加其他参数或仅以相似前缀蒙混。首轮/第二scope按原格式和原校验保留，再核第三分支精确常量。

fullGateCommand整串相等能拒绝--only、continue-on-failure及额外命令字节；正文另明确从第一项开始、启动父进程即消耗第3次、一次性、无自动重试。这里验证的是治理合同，不伪称该checker能验证未来runtime/真实父执行次数。实际plan/wrapper仍负责172选择、额度消费、唯一新父、来源/运行态和完整收尾。已用2是第三次启动前状态；未来第三次实际终态应如实记录已用3并保存最终报告，不能为了继续通过该启动合同伪写2。若最终活动合同仍需要验证数值3，应由root在本包实现时明确“启动前冻结used2字段”与“终态实际已用3正文”的各自语义，不能让used3获得再次启动权限。

## 最小直接合同

未发现已有独立docs-governance测试文件。建议新增scripts/docs-governance-full-quota-contract.mjs（独立直接合同，不加入manifest），提取当前实际checkTaskAndSnapshot及其expect/parseFrontmatter/integer校验到VM，严格唯一函数边界；仅把readFile替换为两份内存docs09/12，并提供path.join。执行实际生产校验逻辑，不复制布尔判定、不修改真实docs、不得导入整个checker触发全仓库I/O，也不需要起ERP或DB。

建议覆盖以下必要正负类，批量逐字段变异即可，无需扩展新测试框架：

1. 旧0、1正常任务，原2执行过首轮合同、原2合法“预检未执行”合同，既有合法/不合法unbounded权限条件；结果与旧逻辑一致。
2. 完整本次A220第三轮合同通过；A220-R12/A220-R13/其他taskId即使复制全部授权字段也拒绝3；4、3.5、03/3.0/3e0拒绝。
3. 新授权缺失、仅沿用second token、正文未记录/错误token均拒绝。checker不能替代真实用户授权核实，但必须防旧token自动扩大。
4. 第二轮runId/executed98/SHA任一缺失、格式相同但值不同、仅正文错值或仅frontmatter正确均拒绝；第三轮不能使用“预检未执行”替代实际98。
5. 首轮确切历史或旧secondScope/nonrepeat被删除/改写仍拒绝；既有second分支不可因新增3而被绕过。
6. 第三scope、no-fourth、used2、count172分别缺失/篡改或body不匹配拒绝；used0/1/3拒绝启动前合同，no-third不能替代no-fourth。
7. full命令带--only、continue-on-failure、附加shell字节/第二命令、少入口或正文追加参数拒绝；完整命令只接受一次启动的合同语义。
8. 对一个完整第三合同再删除原通用heading/停止条件/JDY或错snapshot坐标，仍由现有通用检查拒绝，证明新分支未early-return；releaseBatch原限制不放松。

实际直接合同一次通过后，再按R13当前taskId/full0及新增报告索引执行一次正常docs治理作为集成。未来R12第8交接形成真正A220第三轮合同后，正常docs治理将首次校验该真实当前文档；此处不能预先声称运行过它。无需重复78离线、PG13、A112 selected或任何业务build/suite。

## policy与任务归属

policy当前第25/28行已要求用户明确授权才能提高额度，第49行及末尾具体记录仍描述第二轮。只增本次明确第三授权例外说明：指向用户确认、前两轮run/执行数/SHA、R12验收和第三窄scope；全部172/已用2/一次新父、无第四次，主9/10最后10真实终态、R12第8纯治理交接。保留原第二轮段作为历史事实，不把默认策略改成三次或任意重试。

R13自己的允许路径仅checker、新直接合同、相应policy/自身任务/报告归档与必要当前治理状态；maxFullGateRuns0、maxCommits仍10、预期很小的独立保存。必须先在docs12明确激活R13和预算，再由root唯一实现；本报告不自行激活。R12第7实际验收376371e30aa0356f383192827d54d881972e69cc保持，暂挂纯治理交接；R13独立源码验收commit完成后恢复R12，只执行已确认的第8授权交接，不把checker源码计入那次纯治理。A220仍9/10/full已用2、原18包12/18；第三full仅在新干净交接/计划/readiness/守卫均完成后由root单次启动。

本次为独立设计建议，不是源码实现review或实际门禁PASS。无需再向用户索取本次必要依赖修复许可，也不扩展其已确认的第三full范围。

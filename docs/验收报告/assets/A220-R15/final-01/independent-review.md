# A220-R15 第四 full 与第11终态保存：独立源码审查

A220_R15_FOURTH_AND_TERMINAL_BUDGET_SOURCE_ACCEPTED

结论：当前两文件实现及公开直接合同结果零阻断。接受此次精确成对预算例外；不代表第四 full 已执行、主包已验收或后续治理/归档门禁通过。本次仅静态读取仓库、Git 差异和指定公开结果，没有运行项目门禁、测试、API、DB、浏览器、业务或运行态检查；唯一写入为本报告。

## 审查字节

| 路径 | SHA-256 |
| --- | --- |
| scripts/docs-governance-check.mjs | 2b2a60ac0a25ddb854f4a4c656dc82bd2cee5d1b5be7a9204bea4644d6fc3618 |
| scripts/docs-governance-fourth-budget-contract.mjs | bac64be5b470b74c2cd7e05c4e882521f1c4139cfd9e08b8031e1446021326b7 |
| scripts/docs-governance-full-budget-contract.mjs（原 R13，未修改） | 4971e7c7686e267fbdc0beb608e04d6cda956c0bcb6d1a4a264b2984f0e7e05a |
| docs/12-当前批次验收清单.md | 993b98616cd472eeb4eaf6c72558936981c7b0c099f83eb05072ab136152f755 |
| docs/plans/erp-remediation-20261007-fourth-full-authorization.md | 4adc6923c6877fdfbc06a7bf3b0319952d5d8c879cbe0725010ea58cd7e6c5ff |
| verification/a220-r15/baseline-cap.json | 8a0e8a4afd6fb5d3a9f19b6908ea29ec942797151e090f8886b12cec2301b902 |
| verification/a220-r15/fourth-budget-contract.json | be2d32fbd11e97023150a0f0fcf810928d0d5ffb9c0df0a558384b78bfc5f5b7 |
| verification/a220-r15/approved-fourth-fields.json | 1b279b48c3e6e218b8aa55c7c4520f68bf4762c0d94e68082f81d1880a63b37e |

读取时 HEAD 为 d510a7b7258c17646e317f6047ab567f2d1af0f3。源码范围实际只有 checker 修改和新增第四预算合同；backend/frontend/config 及其他 scripts 没有差异。当前 A115 仍 dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca。另已读取 docs/09 当前活动顶部，和 checker 未改动的通用校验上下文。

## 关键结论

1. checker:178 以 maxCommits === "11" 或 maxFullGateRuns === "4" 任一触发 checkAuthorizedFourthFull，后者要求两者同时为字面 "11"/"4"。只追加一边、另一任务、另一授权、旧第三字段、04/011、5/12 都不能得到本次例外。普通提交1..10、full0..2、精确第三及既有明确授权 unbounded 分支保持原路径；没有全局扩大默认 cap。
2. checker:77—119 将本次 26 字段固定在源码：A220 身份、第四与第11授权、三个历史 run/executed/SHA、R14 精确 commit/source/scope、已用3 full/10提交、完整172条原命令、终态保存唯一用途及不得自动第五/第12。三个 approved 对象（checker、直接合同、公开 approved-fourth-fields）完全相等；授权文档中每一条 key=value 均精确且唯一存在。
3. checker:107—117 只接受唯一“## 本次第四轮精确合同”区块，截止下一同级标题。忽略空行后必须恰好26行，各精确 key=value 恰好一次；旧历史正文、缺行、重复、冲突或额外参数不能代替本区块。frontmatter 的每个对应值另独立与常量比较。
4. 原 checkAuthorizedThirdFull 函数未改。第四分支之后仍进入 Number(maxFullGateRuns)>1 的原首轮/第二轮记录检查及后续任务/标题/snapshot/权限范围等通用规则，没有 early return 绕过。第三/第四专用精确首轮常量使旧“首轮预检未执行脚本”文字无法替代实际首轮来源；旧第二轮允许该历史例外的行为保留。旧 secondFullGateRepairScope 和 no-third 合同仍由原通用分支检查。
5. 新直接合同:9—18 从当前真实 checker 源提取 parseFrontmatter 起的原 helpers 和完整 checkTaskAndSnapshot，VM 调用实际函数；只将 docs09/docs12 读取替换为明确两路径输入，意外读取会抛错，并要求实际 reads.length===2。expect 继续累积错误；accept 要求零错误，refuse 要求实际指定守卫错误。没有复制预算实现来冒充检测目标，没有调用完整 checker 主流程或业务/运行函数。
6. 原57语义在新合同保留。逐字比较原对应检测段，唯一调整是旧“4仍被全局cap拒绝”改为“仅第三字段不能授权4”，并检查新的第四授权拒绝原因；原 R13 源/历史结果不修改。新增99项为本次配对正例1、26字段各缺失/错误值/正文缺失78、额外20条边界。实际156项名称互异。
7. 新合同只读 checker/历史第二合同、在 VM 处理内存文本并写本包公开结果，结果用 wx 防覆盖。它没有启动 full、HTTP/DB/浏览器或子进程；其直接结果统计与已读调用面一致。VM 是本次离线合同的实现方式，不是把生产模块执行或真实业务验证纳入范围。

## 实际结果与证据边界

baseline-cap.json 记录旧 checker SHA 45317202b7fee62068cb3362c6e999c2eafa57a3ab4da922e5a516c434377242，与 HEAD 中旧文件一致：4项通过，包括原第二/第三接受以及精确第四与第11被旧 cap 拒绝。这是“拒绝符合预期”的 baseline PASS，不是第四授权曾获旧代码接受。

fourth-budget-contract.json 记录 ok=true、baselineOnly=false、count=156；156项均 passed=true，名称无重复，sourceSha256 与当前 checker 精确一致。覆盖0/1/旧2/精确3、原unbounded授权要求、旧57语义、本次26字段缺失/错误/正文缺失、4/11配对、其他包、5/12、选择器/continue、历史shortcut、修复SHA/用途及正文唯一性和通用标题/snapshot。记录 actualFunctionExercised=checkTaskAndSnapshot、documentReadStubs=2、businessOrRuntimeCalls=0、standardFullRuns=0。此文件未记进程时间/exit字段，本报告不自行补造它们，也没有重新运行合同。

授权文档明确用户“确认追加”针对完整第四172项和主第11真实终态保存；记录时间只是观察记录，不冒称用户消息精确发送时刻。原三 full FAIL、历史执行前缀与未执行项保持，R14两次实现FAIL及最终专项PASS不改。主仍10/11、已用3/4，第四未运行，原18包12/18；R15独立full0/0，不将本次治理提交计为主第11。

## 后续条件

root 仍须完成本依赖当前文档治理、新归档完整性/敏感检查、最终报告及独立本地提交；本报告不预写这些结果。R14随后纯治理交接恢复 A220，第四 full 还需绑定干净来源、实际计划、独立审查及运行身份；该额外一次授权不包含自动第五、主第12、push、上线或原数据破坏。主第11仅用于第四 full 的真实验收或失败检查点，不用于额外功能实现。

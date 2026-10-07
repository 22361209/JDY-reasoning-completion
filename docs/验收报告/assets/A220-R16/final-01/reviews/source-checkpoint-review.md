# A220-R16 实现检查点只读审查

2026-10-07。结论：**当前两文件R16增量未见阻止保存未验收源码检查点的具体实现缺陷；直接合同仍为FAIL，R16未验收、尚未实际selected。** 既有VM抽取上下文缺失交下一独立A220-R17处理，本包不顺手修改shared helper/生产auth/运行守卫。此结论不是门禁PASS或运行readiness。

本次只读源码diff、contract-01正式回执/输出、根的旧源诊断程序与直接shared drain定义；未执行模块、测试、DB/API、浏览器或运行态操作，未读取private，未修改仓库。主A220第四fullFAIL及其close不改；当前docs12记录主11/11、full4/4耗尽、原18包12/18，R16full0。

## 当前来源和真实FAIL

| 来源 | SHA-256 |
|---|---|
| scripts/a163-cash-transfer-regression.mjs | ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f |
| scripts/a210-r8-cleanup-contract.mjs | 9e4284e2be81ee3cfa64343ffc2e792cc4715663407176f655097a705fc4a330 |
| 未改shared owned-account helper | bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8 |
| verification/a220-r16/contract-01-receipt.json | 96e881f3c1ca81374a3f32aed387e20445fa2204a95a6d66640a3e0262b29855 |
| verification/a220-r16/contract-01.json（0字节stdout） | e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| verification/a220-r16/contract-01.stderr.txt | e50c673541ff3e9b88f5efbdc2a583c08751f579fadadf6de32af83e0792880a |

回执的两源码SHA与当前实际字节一致；真实elapsedSeconds=0.061619、exitCode=1。stderr在当前合同:495报告`false !== true`，属于:492开始的原首个正常case `assert.equal(h.result.ok,true)`。尚未完成该case，更未到新增非零基线反例，不能说“原101或新增39已过”。空stdout的.json后缀不使它成为成功JSON。

## R16增量核验

1. A163:204–234新增capture函数，用单次只读SQL同时绑定同一l行的id/actorId/`to_jsonb(l)::text`，原public orphan过滤与ORDER BY l.id保持。解析外层envelope，完整PG rowText不经Number；数组、精确3字段、UUID、rowText基本形状、严格递增ID均有检查。递增同时拒绝重复。基线在任何fixture factory前捕获，捕获失败不赋值，更不进入setup。
2. 捕获SQL、解析或结构异常统一抛固定`A163 external actor-log snapshot read failed`，不继承message/cause/SQL输出。完整外部行只存在内存baseline/final局部变量；`persistRecovery`没有增加这些变量。公开`cleanupEvidence.globalActorOrphans`只有数量、摘要与保持状态。
3. `canonicalJson`只是把原sameJson内部相同递归函数提出复用；其它角色/业务CAS比较语义未改变。摘要与sameJson使用同一键规范化，rowText始终字符串，可区分PG大整数/高精度小数的不同文本。数组不任意重排，SQL和校验确定id顺序。
4. cleanup:870–877重读同一外部过滤集，先记录baseline/final计数、规范摘要及originalRowsPreserved，再assert完整集合相等；新增、消失、同数替换、任意rowText变化会使本run失败。读取失败时保留final/null与原始未证明状态，经phaseErrors→最终FAIL，不伪造empty/true，不写回或修复外部记录。
5. 没有删除或缩减原资金/权限/双视口断言，也未修改actor精确日志、角色CAS、tenant恢复/RESTRICT、unknown-write、客户端或fence清理。非零外部记录仅作为受保护异常，不声明合法，也不授权删日志或补旧用户。

**rowText形状检查的证明范围：** 当前只校非空对象外观及id/operated_by标记，完整性主要由固定实际SQL `to_jsonb(l)::text`保证；它不是任意不可信rowText的通用JSON解析器。此处不再JSON.parse rowText，是保留PG数值精度的有意设计。新合同校固定SQL来源，不能将I/O模型结果冒充数据库曾运行。

## 合同改动与原覆盖

当前VM仍直接抽取实际A163状态、函数和顶层catch/finally；新增capture/digest/canonical函数进入required names及自动抽取，没有复制待测逻辑。createHash在context已有注入。

本次将HEAD原首个case到末个原case的文本与当前新增反例前同一段逐字节比较：完全相同；两段SHA均为 `9b1910eee3705f1457749ed98139a3120d72b63ca9555d630fefacc22b50ed9e`。因此原101的测试主体保留；不代表新环境实际执行通过。原外部I/O模型新增独立orphanRows，既有本run7条日志仍单独处理；principalRemoved标记把用户已清而日志残留纳入模拟最终orphan集合，没有把全局查询永久stub为旧0。

新增静态可见39场景（2正向、7外部变化、2数值精度、13坏响应×初/终2阶段、2自有残留/未知写入）。覆盖原样非零、envelope键序、同数换ID、actor/任意列/嵌套JSON/数组、新增消失、用户重建导致过滤集合减少、SQL/解析/坏结构、初始零factory与零HTTP、自有日志新增orphan及unknown-write。泄漏反例将外部sentinel放入payload/错误，检查result/recovery/console，而非加入本run秘密表遮蔽；公开摘要先落下再拒绝可被检查。所有这些本轮仍未到执行阶段。

## contract-01阻断归属：既有VM闭包未随shared源演进

`regression-owned-account-set-fixture.mjs:118` 在真实helper作用域声明`lifecycleIntent=null`。当前真实`drain:369–390`在已attempted、clientsClosed、requestsDrained时，于:383访问`lifecycleIntent`；读取异常被:385收成固定`R6 creation ownership recheck failed; retain recovery records`，随后throw。

R8合同只抽取registerActor/drain/cleanupIdentities/evidence到VM，`makeController`的context没有lifecycleIntent；该context在R16 diff中未改。故正常模型执行实际drain会产生未绑定标识符的ReferenceError并被转换为ownership拒绝，足以解释首个h.result.ok=false。真实helper在自身作用域有此变量，不能把模型缺绑定误称生产helper缺变量或此次R16 rowText导致失败。

根提供的旧源诊断程序 `/tmp/a220-r16-old-source-diagnostic/diagnostic.mjs` SHA `892c8900d5d4fcbd91758fdf2e01c1a9274361f696013e7457e47b6d14ec6776`，读取旧A163 `5e06b072d54a248b74ef9b44273e50ab0d7d95aade06158b9f4179703978dcc0`和当前shared helper。其:482在首个模型结果后只打印diagnosticOnly/failure/phaseErrors并主动process.exit(0)，跳过正常PASS断言及后续cases。这是根报告的旧源同因离线诊断，**诊断进程exit0不能当原101门禁PASS**；本审查只读其source，未重执行，也没有读取未授权私有材料。

下一独立A220-R17应窄核抽取函数实际自由变量/函数绑定，不改shared行为来迎合VM：已证lifecycleIntent缺失；另当前cleanupIdentities:413在closure.diagnostics为数组时调用`sanitizeOwnedCleanupDiagnostic`，VM也未提供该自由函数。后者是特定诊断路径的同类潜在模型缺口，不宣称它触发本次正常caseFAIL。应在同一小依赖中以真实函数与明确model context处理，不在R16顺手补一行后盲跑完整合同。

## 检查点保存条件

可保存当前R16两源码及新文档为**未验收实现检查点**，同时保全contract-01回执、0字节stdout、stderr和受测两源码原字节；不得预写140 PASS或actualselected。当前docs12列的是计划验收流程，检查点文档还应明确本次首次FAIL、旧源诊断性质、R17直接依赖与R16挂起状态，不能仍给人“只待正常执行”的印象。

R17独立收口后，恢复R16以实际最终源验证一次直接合同；只有该门禁及独立审查通过后，才按本包原单次selected冻结计划推进真实A163业务。所有原FAIL保留，不加full，不把R17成本或模型PASS转成A220业务验收。R16当前实现静态无新增阻断；**实际合同阻断尚在，当前不可接受R16整包或启动真实selected。**

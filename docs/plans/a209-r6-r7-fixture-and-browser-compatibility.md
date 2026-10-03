---
status: current
owner: project-governance
---

# A209 已确认追加：独立测试账套与页面验收代理

用户本轮明确“确认追加”，记user_authorized_20261003_a209_r6_r7，一并批准两包；R6已独立验收提交4ae85aee，现激活R7连续执行，无需重复确认。R4/R5已按前次确认完成并分别提交b1e702ad、87d553f9；R3恢复覆盖得到35/38通过，剩余3个范围外失败触发停止。原18包仍2/18，不能宣称交付完成。失败和来源见[第二检查点](../archive/2026-10-03-A209-R3-覆盖收口第二检查点.md)与[38项覆盖表](../验收报告/assets/A209-R3-closure/coverage-map.json)。

## A209-R6：A141/A142 独立测试账套与失败恢复

**问题与归属。** A141-formal和A142-sales-return分别在setupFixtures要求已有启用的A119账套时失败，均在业务夹具首次写入前中止。两个入口相对68365df7和87d553f9未变。旧A119曾长期保留固定夹具，R3改为本轮自建自清理后，不再向其他脚本隐式供应持久账套；未删除其他运行的历史A119。应消除跨脚本隐式依赖，不重建一个所有回归共用的固定A119UI。

**实现与允许文件。** 仅修改scripts/a141-formal-settlement-regression.mjs、scripts/a142-sales-return-regression.mjs；新增scripts/helpers/regression-owned-account-set-fixture.mjs及scripts/regression-owned-account-set-fixture-contract.mjs；scripts/helpers/regression-preflight.mjs和scripts/regression-admin-credential-contract.mjs仅精确登记此helper以及前述两个importer、对应负向合同。复用现行isolated session/role fixture和request fence，不改共享认证、runner、manifest、child guard、生产代码、迁移或A119入口。root独占共享文件、docs、所有DB/运行时/门禁/提交；可指定代理单独写两个不重叠入口，默认只读。

每个脚本创建本轮唯一code/schema/UUID的第二账套，创建前用独占方式写入0600私有恢复清单，创建后绑定响应UUID、schema OID、actor审计和初始化快照形成归属证明；不得借用旧A119或以编码前缀取得删除权。完成原API反审核/回滚与库存恢复后，关闭全部客户端并排空创建者和业务/replay身份的请求，回收本轮身份，再验证账套仅余初始化默认数据及明确归属的辅助记录，精确清理本轮schema/登记/授权，不使用无条件CASCADE。不能把A119空夹具的固定默认行数直接当作有业务后的完整清理证明。未知行、外部依赖、来源不明或排空失败都保留恢复资料并失败；不清空其他账套，不改append-only库存历史规则。

**业务验收不缩减。** 两入口原完整执行链、全部coverage位及现有故障接口均保留，以下仅列关键oracle。A141保留核销金额、并发、生命周期、UI、库存链、同号双账套隔离、每账套各核销30且反审核后各自回零、actor/account日志断言；A142保留public CNY0.25与tenant USD0.5同号隔离、金额/库存、未收款/全额收款/部分收款、并发、LIFO、下游反审核、UI及权限。应收应付仅保留既有回归，不新增业务能力。

**最小验收。** helper真实函数离线正负合同一次；登记接线的认证合同一次，真实源码正例及未登记入口/转导出拒绝。两个原入口各一次标准targeted完整路径，至少一个同次target包含独立创建后故障恢复case。验证创建碰撞不取得删除权、归属/清理前状态漂移拒绝、未知依赖/请求未排空/清理异常保留资料、正常及故障共享管理员与其他账套不变、本轮零残留。mock不替代真实PG/API，未修改已通过项不重跑area/full。

## A209-R7：A153 页面验收代理诊断与连接清理

**已知事实与未知原因。** run a5b71e6dcde4473e9242233952f218e8中，formal已完成11入口×2视口、28次金额报表及50项API/24项浏览器权限数量检查；console/page/request错误为空，库存调整和代理拒绝为0。helper第729行因upstreamErrors=2拒绝发布完整bundle；故障/正式两阶段和suite清理全通过。A153及A208 helper未被R2—R5修改，后台已成功V126，尚无证据把错误归为迁移回归或无害取消。现有HTTP和HMR error分支仅累加次数，无法确认两次异常的通道、错误码和请求阶段。

**允许实现。** scripts/helpers/a208-current-browser.mjs、scripts/tests/a208-current-browser.test.mjs；如要把新脱敏诊断纳入phase结果，可在scripts/a153-6e-closure-regression.mjs的失败诊断投影中新增明确字段，原oracle、bundle验证和发布路径保持不变。只补有界、脱敏的HTTP/HMR诊断与经实证必要的代理连接清理；字段限错误码、无query路径、方法、传输阶段、本地主动关闭标志及顺序，不保存Cookie、Authorization、请求/响应体或原始URL query。root独占helper/入口及共享文档，代理只读复核。

先根据记录和确定性合同区分正常本地关闭、浏览器取消、握手失败、上游断连/超时；不能直接放过ECONNRESET、所有HMR错误、允许最多2次错误或删除零错误断言。只有有序事件证明的本地主动取消才可单独计数，真正上游错误和未知情况必须继续失败。API请求不能因客户端中止就被判定业务已回滚；原请求排空、无越界网络、零调整调用及清理合同不放宽。

**最小验收。** 扩展现有代理合同，涵盖HTTP/HMR正常关闭、真正断连/拒绝/超时、未证明取消、重入/晚到事件及脱敏边界。首次有实质诊断变更后允许一个A153标准targeted诊断运行；如仍失败且确认本包代理问题，修复后只针对实际变更再验，未修改不得碰运气重跑。最终必须生成并完整发布消费当前源码的22张真实截图、28报表、权限/tenant/故障恢复全合同及清理结果；新增诊断不能降低原验收标准。如果证据指向生产业务、迁移或其他范围，停止登记，不借代理修复扩大业务。历史A153/A194缺图及本次失败原样保留，旧A208成功不被改写。

## 共同预算、停止条件与恢复顺序

每包时间、Goal tokens、累计子代理、上下文压缩次数unbounded，沿用user_authorized_20261003_unbounded_tokens_agents和user_authorized_20261003_unbounded_compactions；maxCommits10（预计1—3），maxConcurrentSubagents3、maxFullGateRuns0、outOfScopePolicy record-and-package，outOfScopeAuthorization user_authorized_20261003_out_of_scope_continuation。root独占DB/runtime/门禁/提交，门禁期间冻结源码与index；所有子代理使用最小上下文。有限提交70%或10提交停止报告；用户已取消本轮3个范围外失败停等条件，必要依赖按独立包连续处理。

两包确认后仍只激活一个正式包，R6→R7分别独立review、验收、归档、本地commit。再按源码/版本适用性补齐R3的38项覆盖，依次关闭R2/R1/A209，继续A210—A224；不将跨运行targeted拼成一次完整area通过。不得重跑已通过且未改动项，不新增full，不push、不上线、不覆盖原业务容器/卷或未授权账套。本确认不修改原采购、物料、生产、备份业务决策，除用户已取消的3个范围外失败停等条件外，其他停止条件不变。

R7最终验收完成：39合同与A153标准targeted1/1通过，22图/28报表/完整权限与恢复、排空4/4和4469对象关闭，源码/截图/证据独立复核通过；见[报告](../验收报告/验收报告-A209-R7-页面验收代理诊断与连接清理-20261003.md)。本地提交后继续已授权R3→R2→R1→A209，无需重复确认。

# A224 A143导入迁移正常认证与真实验收

唯一活动：ordinal124。基线1bbcbdb2，A224已接纳A141/A142迁移共2/14。只新增tools/a224-real-a143；复用冻结A141原生运行链和A142 r2的正常注销/未知结果守卫，旧包及原主仓保持。原A143业务夹具、21原断言位置和历史569静态证据不改，不把本包当A143全域或full。

预算：墙钟unbounded、Goal15000000、maxCommits10、并发子代理3/累计unbounded、full0、真实run最多1；离线变化范围门禁一次，修复后只复验受影响项。Goal70%停止报告；提交70%按既有授权报告继续，上限10；必要范围外依赖按user_authorized_20261003_out_of_scope_continuation另包。禁止全量回归、push、合并、部署、A225和提前A153。

新精确runId a14310190022；资源3容器/2卷1网、1新库、seed用户3/ADMIN初始化1/grant1、tenant2/importRows7；1浏览器/context/正常UI登录、初始化POST1(clearBusinessData严格false)、备份POST1、恢复POST1、正常注销POST1，均不重试。端口54280/63280/18280/15280。使用既有明确隔离资源及密码操作授权，Codex正常页面填密码，凭据只在0600本轮私有文件和限定闭包，不导出token或复制会话。

原断言按initialize保留A/B/public数据→backup→受控变更→restore执行：A六种导入状态，B/public隔离，全列及digest比较，未提交恢复为EXPIRED并清payload/version+1，COMMITTED和原EXPIRED保持，恢复actor/time。新增provider仅放行初始化的自有无getter JSON body {clearBusinessData:false}，发送前固定快照；initialize与backup/restore共享排他/次数/unknown守卫，未证实初始化完成不得备份。正常注销须200完整响应/匿名session/关闭完成及独立回执，任何未知/取消/收尾失败不得通过或盲目清理。

root独占plan/build/entry/docs/清单，provider专人仅写新provider及初始化合同；helper专人仅写新helper及范围合同；第三人独立只读review。提案从旧A143-PROPOSAL.json实际文件SHA33aafdf6…重建，旧RESOURCE-SCOPE摘要不一致作为历史说明保留，不改旧文件。先检查全部pins/环境/接口/参数/资源，再独立代码review、单次真实运行、独立结果review、精确清理和本地提交。

验收：真实版本/原断言/正常登录注销/必要清理同时成立；14项总表及A153前置回执逐项更新。原6343文件和既有8容器11卷6网络必须保持。无法自主处理的步骤集中记录，不虚构人工ready或整项通过。

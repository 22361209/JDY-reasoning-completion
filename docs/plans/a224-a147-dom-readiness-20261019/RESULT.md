# A224 A147登录就绪修复及第二次真实验收检查点

状态：ordinal129业务未接纳，认证与清理接受。A224保持3/14、剩余11项，累计新增真实run6次。本包真实run1/1已用并封存；A153最后、A225未启动。

保留全部严格DOM/身份/文件/单次提交守卫，在读取凭据前增加有界就绪等待和固定非敏感阶段回执。新增12个DOM合同与3个接线合同首次通过；原38个合同及历史业务不机械重跑。540个源码文件冻结、1046运行pin；独立代码复核无开放P1/P2。

唯一真实run a14710190057用时54.842234秒，退出1。五个DOM阶段均READY，Codex正常登录1次/人工0；backup1及restore1均完整200。恢复后ERR_ASSERTION，原入口仅保存错误码，未保留精确失败行及中间业务快照，因此不能确认trace/fullrows/actorTime通过，也不把接口成功当业务验收。r1原因仍未知，本次登录成功不能反推r1根因。

正常注销200、完整响应和匿名session均验证；严格close全部完成，无cancel/error/pending/unknown。精确清理完成、retainData=false，私有runDir消失、4端口释放；原6343文件/HEAD/status、既有8容器11卷6网络和1046pin保持。独立实际复核开放P2为1：业务断言位置未确定。

只读诊断确认静态合同移植错误：当前leaf在完整迁移后新建tenant，却沿用历史tenant固定索引名；原A147脚本对新tenant明确使用定义检查分支。该事实不等于本次失败行已经定位。下一独立包按原合同修正并补安全位置/阶段证据，保留完整行、trace、actor/time标准。未发现产品修改需要。

预算：墙钟unbounded、Goal15000000、提交1/10、并发子代理峰3/累计3、full0/0、真实run1/1。Goal跨包累计2623192，激活记录2143477，观察区间479715 tokens；实际交付耗时见DELIVERY-RECEIPT。无full/push/合并/部署。

- [失败根复核](A147-ROOT-ATTEMPT-REVIEW.json)
- [14项状态](CURRENT-14-STATUS.json)

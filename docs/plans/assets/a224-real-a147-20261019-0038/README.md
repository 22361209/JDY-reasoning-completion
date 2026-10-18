# A224 A147首次真实验收失败检查点

状态：ordinal129未接纳，A224保持3/14、剩余11项，累计新增真实run5次。本包单次真实run已耗尽并归档；下一单包诊断并修复正常登录页DOM就绪。A153仍等待13个前置，A225未启动。

新增独立tools/a224-real-a147，保留原A147业务叶子和历史断言、native与compat语义；正常UI认证范围重绑，补齐启动前检查、完整外部依赖、严格正常注销和未知结果保留。537个源码文件冻结，1045个运行依赖pin，其中533当前源和512外部；38个不同离线合同通过。provider首轮VM跨realm装置导致9失败、entry首轮测试语法错误均保留，修装置后只复验受影响文件；旧stage/tests未运行。代码独立review无开放P1/P2，不计业务通过。

唯一真实run a14710190038用时44.948078秒、退出1。启动前依赖/JDK/镜像与PG身份检查通过，执行进入正常登录helper后AGENT_LOGIN_DOM_BINDING停止；没有业务结果，backup/restore各0，成功登录0、正常注销0。按冻结代码路径可证明唯一submit.click尚未达到，但公共证据无法确定哪次dom检查、是否已读取或填写密码；不能把helper进入次数当登录成功，也不能将根因定为race。

手动会话适配器close已完成且无错误/取消/pending，本轮原生资源精确清理完成、retainData=false。私有runDir消失，4端口释放；原6343文件/HEAD/status、既有8容器11卷6网络保持；1045pin未漂移。独立实际review接受清理、拒绝业务整项，开放P2为1：实际登录DOM绑定阻塞，原因待查。不会在当前单次预算内重试或改历史结果。

预算：墙钟unbounded、Goal15000000、提交1/10、并发子代理峰3/累计3、full0/0、真实run1/1。Goal最近跨包累计2143477 tokens；本包精确独立起点未记录，不编造差值。总耗时与提交见DELIVERY-RECEIPT.json。无full/push/合并/部署。下一包基于已清理状态修复，有界等待和非敏感DOM阶段诊断必须保持现有身份、文件、密码及单次提交守卫。

- [失败根复核](A147-ROOT-ATTEMPT-REVIEW.json)
- [14项状态](CURRENT-14-STATUS.json)
- 持久目录：/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a147-20261019-0038

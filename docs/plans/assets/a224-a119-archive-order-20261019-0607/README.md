# A224 A119归档比较与真实登录检查点

A224仍已接纳5/14、待验9项。ordinal105未通过：本次真实运行45.045194秒，Node exit1，子进程完整关闭，无取消或自动重试。累计业务环境尝试17次，另有目录诊断2次、backend inspect诊断1次。

四份真实inspect、三次比较均仅5个Mounts排列不同，其他完整字段一致。只读诊断0.455938秒、8命令全部关闭/exit0/无stderr。独立review后仅局部用完整无损Mounts排序比较替换raw顺序比较，并新增删除前与已归档完整对象再比较；未知字段及其他数组顺序仍严格。旧失败原始差异未恢复，不改写历史结论。

本次再次通过129迁移、完整seed及3个真实PBKDF2校验；数据库/Redis基线在业务前验证通过。完整旧backend归档和精确移除实际完成，原失败证据保留。新backend/代理启动，normal身份通过原生UI表单真实登录200，再正常注销200并确认匿名、关闭context。

normal业务在CREATE_OLD_ORDER收到400（响应已完成），创建账套/切换及原8快照、2截图未进入。HTTP400正文未留在公开证据，不能凭静态分析宣称其实际错误内容。只读源契约核对另发现种子物料销售资格与创建订单要求不匹配，下一独立依赖修正数据准备而不放宽业务标准。

本次closeout已关闭backend与代理；postflight全局12容器15卷8网络，仅保留UI PG/Redis两容器及两卷/网络，旧、新backend均不在清单。原10容器基线以及6343原文件、HEAD/status、1242引用保持。数据库/actor/日志实际残留尚须新只读投影；不能把预期残留说成已实测。单case客户端关闭成功，但最终clientUnknown/retainRequired仍为true，substrate cleanup未运行，所有旧/新private及凭据保留。

16个不同新增定向合同通过，3个受影响复验另列；比较器首轮测试substring误报已保留，只修测试断言。源修改限制在本包工具和文档；没有full/push/合并/部署。A153等前置，A225等A224。

时间、Goal、提交与尝试停等限制按用户续行授权取消；实际耗时、预算观察与本地commit/bundle恢复核验见DELIVERY-RECEIPT。

- [失败根回执](A119-ARCHIVE-ORDER-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [续行授权](CONTINUATION-AUTHORIZATION.json)

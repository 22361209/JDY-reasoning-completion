# A224 A147库存来源恢复真实验收

状态：ordinal129已真实接纳，A224完成4/14、剩余10项，累计新增真实run7次。本包归档，下一A151尚未激活；A153最后，A225未启动。

修正测试合同移植差异：完整迁移后新建tenant按原A147脚本已有定义分支核对索引，四种定义、exact索引非唯一及旧unique禁止不变；所有完整行、trace和actor/time业务断言保留。新增27个固定阶段的非敏感摘要及许可源码位置，12个leaf/诊断合同与3个驱动接线合同首次通过，原suite不重跑。543源冻结、1047声明运行输入pin均验证。产品代码未修改。

真实run a14710190116用时57.197971秒，退出0。92表/32行备份；3条AUDIT/REVERSE/AUDIT流水及header1/line1/balance1全部列在备份、清空后恢复前后逐字一致，数量7/-7/7及余额7/7/0、回指关系、11字段追溯符合原标准。新tenant索引定义断言及恢复actor/time通过；27stage与24个count/SHA经独立重算一致。Codex正常UI登录1次、人工0，backup1/restore1/logout1完整已知响应，匿名session验证通过。

严格close完成且无error/cancel/pending/unknown；精确清理完成、retainData=false。私有runDir消失、4端口释放；原6343文件/HEAD/status、既有8容器11卷6网络保持，全部1047pin无漂移。独立代码/实际review均无开放P1/P2，已形成A153可引用的ordinal129真实前置回执。

历史r1登录拒绝、r2恢复后ERR_ASSERTION及两次原始结论完整保留。r3通过不重建r2精确失败行，也不推定r1根因。阶段数不是断言数量；索引/history/actor SQL行未单独公共持久化，结论绑定冻结强断言的完成；actor UUID来源OWNER_SQL_PIN。历史date/TEMP/repeat/fresh套件未重跑，未运行full。

预算：墙钟unbounded、Goal15000000、提交1/10、同时子代理峰3/累计3、full0/0、真实run1/1。Goal跨包观察3110972，激活2623192，观察区间487780 tokens；本包实际耗时与最终提交见DELIVERY-RECEIPT。未push、合并、部署。

- [整项根验收](A147-ROOT-ACCEPTANCE.json)
- [14项结果](CURRENT-14-STATUS.json)

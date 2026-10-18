# A224 A142正常注销修复与真实迁移验收

状态：A142 ordinal122整项接纳，A224完成2/14、剩余12项；累计新真实运行3次（A141一次、A142两次）。原r1业务通过但注销未证实的检查点保持。

仅新增tools/a224-real-a142-r2：正常注销单次发送并保留失败状态，只有完整200响应、匿名session验证及context关闭后发布NORMAL_LOGOUT；closeAll错误、取消和未完成收尾均阻止通过。原26业务断言、A141/r1及产品鉴权没有改动。

文档治理初次因当前清单的两处相对链接失配失败，修正链接后通过；两次日志保留。

34个新增或受影响离线合同首次通过（provider22、入口9、提案3），代码独立review无开放P1/P2。唯一新run a14210190004真实执行82次assert调用，覆盖26原业务位置及1 Redis前置替代，含重复守卫；不是82个不同业务位置。备份/恢复各1次HTTP200，92表35行；USD退货70、抵扣60/待退款10及完整行恢复一致，未提交导入失效并清payload/version+1，已提交保持，actor及时间范围通过。

Codex正常页面登录1次、人工0；NORMAL_LOGOUT恰好1条，200/完整body/session200且authenticated=false。closeOutcome已完成、clients/frontend/drained全true、cancelled=false、errors为空、pending0；HTTP/SQL未知均false。独立真实证据review无开放P1/P2，父回执接纳整项。

精确清理完成、retainData=false；本轮资源和私有目录消失，4端口释放。904依赖pins和原6343文件/HEAD/status保持，既有8容器11卷6网络完全一致。公开证据限制继续保留：用户UUID来自OWNER_SQL_PIN；完整行和恢复时间下界通过冻结断言，未外存全部原始行；backend CID未单列公开回执，使用原生收尾与完整资源库存复核。无full、push、合并或部署，A153仍等待其余前置，A225未启动。

预算：墙钟unbounded、Goal15000000、提交1/10、并发子代理峰3/累计4、full0/0、真实run1/1。Goal最近观测累计1198888 tokens（跨包总量，不能当作本包精确用量），本包独立token起点未记录，不编造差值。实际耗时及提交见持久DELIVERY-RECEIPT.json。下一单包A143尚未激活；只读准备已保全。

- [根验收回执](A142-ROOT-ACCEPTANCE.json)
- [14项状态](CURRENT-14-STATUS.json)
- 持久目录：/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a142-logout-20261019-0004

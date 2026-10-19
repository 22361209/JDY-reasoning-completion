# A224 A119 Java新隔离验收失败检查点

A119 Java（ordinal106）本次真实执行失败，A224仍为6/14已接纳、8项待验，累计真实尝试23次。新run 1e70b110ef0647d08584a0a24a46facd用时34.91034529195167秒，外层与子进程均exit1并关闭，无外层超时或取消。本项共3次尝试、其中Maven实际调用2次；当前调用1次，不重放已消耗claim。

普通bridge与实际loopback 54273/63273已验证；单独JVM的正确数据库密码连接、独立错误密码SQLSTATE28P01、数据库system ID/OID/name/user一致性及Redis PONG均通过，helper进程组和输出关闭。这些只证明宿主连接与认证，不替代原8类34方法。20个新增离线合同（native8、JDBC6、launcher6）及受影响项修正记录均保留，原断言未改。

Maven以退出码1失败，有限诊断分类JUNIT_FAILURE。已确认报告8/8，34项计数：passed=0、failed=0、errors=34、skipped=0、notReported=0；notReported仅表示执行未建立。固定类别标记为{"applicationContextFailure": true, "configurationBindingFailure": true, "connectionRefused": false, "passwordResetPropertiesMentioned": true}。诊断只输出固定类、计数和有限类别，不含原XML/日志/配置值；原始首因尚未证明。诊断6组合同、runner3组合同及受影响复验通过后仅执行一次，业务没有重跑。原ACTUAL-REVIEW保持原样，新增诊断与独立结果审查单独保存，不能把诊断成功计为业务通过。

严格原报告PASS投影、predelete及native-cleanup均未产生，资源清理未调用。新PG/Redis两容器、两卷、一网络及三个0600凭据文件保留，54273/63273仍监听。旧18容器/21卷/11网络精确保持，当前总计20/23/12。原6343文件、HEAD/status及19冻结生产文件保护通过；旧未知状态不清除。本包未改原脏工作树或产品源码。

准入期间两项既有离线依赖为iCloud占位内容：先保留空读失败，再调用系统正常下载接口补齐原文件；两点稳定读取及原SHA匹配后才签最终准入，不修改期待内容或源码。第一次Swift编译入口错误及第二次成功均保留，业务尝试未因此重复。其他634项首次metadata变化仅确认复核稳定，不推定相同根因。

后续单独核验Java运行配置契约。公开Java代码已确认密码重置17键独立于JDBC/Redis探针，历史UI工具存在12默认值加5绑定项的修复；仅复用适用规则，不能照搬容器端点或旧run。先经受限投影核对实际参数，再按证据决定保留状态是否可续用。失败现场和原34断言保持；A105编号问题、A126及A119浏览器仍各自待验。A153须13项前置全部接纳，A225仍待A224完成。

时间、Goal token、提交停止阈值及累计子代理按用户授权不设限；本包计划1本地提交、最多3并发子代理，full/push/合并/部署均0。实际总耗时、提交与bundle恢复核验见DELIVERY-RECEIPT；Goal服务旧计数不代表本包使用量。

- [根失败回执](A119-JAVA-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [冻结执行源码](SOURCE-FREEZE.json)
- [任务及预算](TASK.md)

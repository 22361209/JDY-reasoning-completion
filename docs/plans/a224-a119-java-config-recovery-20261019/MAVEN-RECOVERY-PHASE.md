# A119 共同启动故障最小复验

本阶段承接当前配置与保留状态诊断，遵循用户最新执行节奏；原 TASK、授权、首失败证据及各已消费 claim 保持。无需为本次小修单独 bundle 或恢复演练，阶段交付时统一执行；原 34 方法中的备份恢复验收完整保留。

共同首因已由固定失败报告投影确认：8 报告 34 error 中，2 项直接包含原 PasswordResetRequestProperties 的 Redis hash-tag 前缀构造器错误，32 项为 Spring context failure threshold 连带错误，无其他 error 类别。原482字节配置缺17必需项；候选已补齐17项并保留所有非目标原字节。真实 Binder 已完成原构造器及 strict 空 profile 回调；这不替代完整 Spring 上下文启动。

保留 owner 1e70b110ef0647d08584a0a24a46facd 的数据库/Redis不重建、不换凭据。迁移129/种子3用户/83业务表0行、正确密码与错误密码边界及Redis曾实测；真实复验前以新增单用观测记录验证变化状态，不重放旧STATE claim。新私有工作目录与报告、日志隔离，原后端target/XML/日志不写。复用原构建缓存及固定依赖，原测试源与断言不改。

执行次序：固定运行参数及真实Surefire专用tmp约束、源码review、新单用授权；先一个原方法 publicTransitionAccountSetMaintenanceKeepsTheAccountSetScope，成功且状态干净后再原8类34方法。最多Maven2次（最小1+整项1）、每次fork1、并行关、自动复跑0；新增状态观测最多3次（最小前、最小后/整项前、整项后）。新容器/卷/网络/数据库凭据0。任何失败保留现场并先最小诊断，连续两次无实质进展转独立诊断、推进已就绪独立项。

原内置fixture账号创建、内部正常密码调用、MockHttpServletRequest/TenantContext测试例外仅限原方法，明确继承；不能伪装浏览器登录或人工READY。原方法内清理保留，wrapper本阶段不删除native资源；最终精确清理证据仍为整项验收条件。

墙钟/Goal/提交停止阈值/累计子代理不设限，计划阶段交付1提交、并发子代理最多3，full/push/合并/部署0。不扩业务范围、不降标准；A224仍6/14。

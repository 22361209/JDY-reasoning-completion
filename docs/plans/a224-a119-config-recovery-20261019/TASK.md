# A224 A119 UI 必需配置与保留基础资源续接

唯一活动：ordinal105依赖修复。上包真实失败bba24ec5已本地提交、bundle恢复验证、clean；5/14已接纳、9项待完成。原A119生成器遗漏12项密码找回必需参数，真实后端日志已确认redisConnectTimeout构造拒绝，登录/业务尚未进入。旧失败、两次Java失败和原工作树均不可改写。

预算：墙钟unbounded；Goal15000000，70%停报；每包提交最多10（70%报告继续），并发子代理3/累计unbounded；full0，真实新run最多1，自动重试0。每阶段仅一次新增针对门禁，只有新增缺陷或变更才复验受影响部分。root唯一docs/config/entry/最终验收负责人；子代理限定独立源码所有权。无push/合并/部署/正式数据写入/权限绕过/A153提前/A225启动。

目标：仅补齐与已接纳A151和同一冻结JAR相同的12个保守参数，并在资源或秘密分配前检查17个password-reset必需字段完整、类型/范围有效。源JAR相同SHA daa37ae4174339d7ea0caed281cb0b835712a68726e289554aab8499007e65f1。其余配置/原normal-fault两case/8快照SQL/2PNG/延迟旧读取隔离/完整行CAS断言不变。

采用独立新run/claim/private/journal与两名新ADMIN，资源owner明确沿用旧02a626...，不改旧label、不冒充旧provision或旧内存基线。固定helper在既有正常认证授权内私下检查旧30journal及其公示SHA、claim、owner来源和必要DB配置；校验daemon/full IDs/images/startedAt/network/volumes/mounts/ports，绑定原PG OID/system identifier。核验DB为严格EMPTY_PRE_FLYWAY（无应用对象，允许新backend按原流程正常迁移）或COMPLETE_SEED_ONLY（Flyway完整成功集合与冻结JAR一致）；仅冻结迁移种子（包括3笔库存样例、2笔安全库存，逐值匹配）/旧及新fixture不存在/无新增业务和会话/无其他客户端/Redis所有库为空，partial/failed/unknown均拒绝，并各做一次正确密码和错误密码明确拒绝。只输出白名单投影，密码不进入模型/公开材料。

只有上述证据充分，才允许以新TAKEOVER_TIME_SNAPSHOT接管PG、Redis、两卷及非internal网络；保留旧failed outcome。先归档旧已退出backend的完整受限证据并核验终态，再仅删除其精确ID；新建一个backend使用补全配置。基础资源新建预算PG0/Redis0/volumes0/network0；backend新建1、峰1（旧exited移除后）；前端代理1；新fixture2、既有migration seed3；Codex正常UI登录2/注销2、浏览器/context2峰1；owned旧订单1/行1。DB密码沿用，不重置；不重建未知或污染状态，核验不通过则保留并记录独立阻塞。

端口保持54276/63276/18276/15276。原Java两容器/两卷/internal网络保持。当前环境基线13容器15卷8网络包含此次接管范围；与原正式/历史资源和Java资源严格区分。一次真实run内完成接管、旧backend替换、运行原业务和关闭。首次fixture cleanup与最终native清理继续受shared unknown/pending/cancel保护。只有原业务/两次正常注销/独立关闭完整，才能删除明确接管的资源并逐项证明缺席、固定端口关闭；原失败不因后来的清理被改判。

私有秘密继续由经过review的本机helper处理，不假造人类READY，不导出复制session/cookie/token。旧秘密文件及原私有失败证据默认保留，最终明确报告其状态；本包新秘密文件按精确身份摘要清理。整项验收是否需进一步收口由root按原要求核验，不以目录仍存/只删两文件冒充全部秘密已擦除。

本包先在新工具副本内实现并独立review/冻结，再记录已有用户授权对应的具体资源接管提案；不请求重复登录/密码。验收结果需真实版本/业务断言/正常认证与清理证据；失败不自动重试。A153只能在13项前置真实接纳后运行，A225继续等待A224。

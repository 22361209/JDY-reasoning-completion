# A224 A119只读SQL语法与安全探针证据修复

唯一活动ordinal105依赖修复。前包c3177818已本地提交、bundle恢复校验且clean；真实3.186秒失败保留，A224仍5/14、9项待验。静态已确认metadata unsafeTables多一个右括号；原9个纯DB合同未验SQL语法。具体真实SQLSTATE和探针序号未记录，不能据静态发现回写旧失败。

预算：墙钟unbounded，Goal15000000且70%停报；每包commit最多10，70%仅报告继续；并发子代理3、累计unbounded；full0，真实新run最多1、自动重试0。root唯一docs/config/entry/最终验收负责人。无push、合并、部署、正式写入、鉴权绕过、标准降低、A153提前或A225启动。

只修已确认的多余括号，并对metadata及complete两份展开SQL增加真实PostgreSQL语法解析的离线验证（优先现有解析器；必要时只在本任务局部下载官方来源/固定版本/摘要的解析器；无可用二进制时可局部编译固定PG16官方源码，仅parser库/CLI，不改全局环境、不启动新DB/服务）。新增固定probe标签/序号/语句SHA/closed-code-timeout/字节数/SQLSTATE/JSON解析阶段投影；原始stderr、SQL行结果、凭据只在受限helper内处理，不进入模型或公开证据。所有SQL保持READ ONLY，禁止修复/迁移/写业务作为探测。

新run/claim/private/journal/两个actor；资源owner继续旧02a626...，原30journal/claim/owner/config强身份来源不变。前包新claim和原SQL pending/unknown保留，不复用其已耗尽run，不声称旧unknown已清除。新run必须重新核验精确资源、正确/错误DB密码、无其他客户端、完整无污染DB状态及Redis所有库为空；采用明确TAKEOVER_TIME_SNAPSHOT。只允许EMPTY_PRE_FLYWAY或COMPLETE_SEED_ONLY（128冻结迁移、105表、21种子表/83零业务表/7序列，含3库存样例2安全库存逐值一致）。partial/failed/unknown即停止并保留；不得放宽种子或清理保护。空库才允许原后端正常Flyway初始化。

基础资源新建PG0/Redis0/卷0/网络0，接管旧PG1/Redis1/卷2/非internal网络1；旧exited backend精确归档/身份核验后删除，再新backend1峰1。frontend1，两名新ADMIN、正常Codex UI登录2/注销2、browser/context2峰1、owned旧订单1/行1。端口54276/63276/18276/15276。DB密码沿用、不重置；旧秘密和失败资料保留，新秘密仅在业务和清理完整成功后按精确文件身份摘要移除。13/15/8既有资源基线含被接管UI3/2/1，Java旧2/2/1保持。

原业务两case、8快照SQL、2PNG、旧读取隔离、完整行CAS、登录与正常注销、首次fixture清理和最终native清理的sticky unknown/pending/cancel门不变。先新增定向离线门禁/独立review/冻结，再按已有用户正常认证和必要隔离依赖授权执行一次。失败保留，不把离线数量或一次登录当通过。A153仅在前置接纳后，A225等待A224。


## 2026-10-19 续行授权

用户直接授权：“我准备睡了，你继续跑，可以把关于次数、范围等限制都解开，只要完成最终目标即可。”

从本授权起，历史 Goal 百分比、提交数、尝试次数、时间和任务实现范围上限不再构成停等条件；A224 完成后继续 A225。必要依赖仍逐包形成可审查结果。已冻结的本次具体 proposal/claim 仍只使用一次；后续实际尝试使用新的版本与 run，保留旧失败，不复写证据。鉴权、原工作树/原数据保护、真实业务验收与发布授权边界仍有效。证据见 CONTINUATION-AUTHORIZATION.json。

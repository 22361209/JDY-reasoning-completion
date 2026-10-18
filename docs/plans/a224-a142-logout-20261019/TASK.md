# A224 A142正常注销证据与失败传播依赖修复

唯一活动：修复首次真实A142验收的注销证据P2，并定向验证收尾。首轮业务82次调用与资源清理接受，但正常注销未证实，原result/源码/397622b0检查点保持。本包只改新tools/a224-real-a142-r2，A141及A142 r1不动；不改原26业务断言与Redis前置标准。

预算：墙钟unbounded、Goal15000000、maxCommits10、并发子代理3/累计unbounded、full0；离线针对性门禁一次（修复后仅受影响复验），代码review完成后最多1次新runId的A142定向真实验证。原owned环境已独立确认不存在，不能续跑或复用claim；原验证缺口保留。70%Goal停止报告，提交70%按user_authorized_20261006_commit_threshold_continuation报告继续，上限10保持；范围外依赖按user_authorized_20261003_out_of_scope_continuation另包，不在当前diff清仓。

新单次隔离范围保持：3容器（PG/Redis/后端）、2卷1网、1新库、seed用户3/ADMIN初始化1/新增grant1、账套1/备份1/导入批次2、浏览器/context/正常UI登录各1；Codex操作密码，1备份POST+1恢复POST+1正常注销POST，无自动重试。端口54280/63280/18280/15280；旧8/11/6资源与原6343文件保护。新runId a14210190004，精确提案与授权记录运行前重建绑定。

实现：provider拦截原opaque runtime logout完成，只在200/完整body/匿名session校验/context关闭完成后写非秘密NORMAL_LOGOUT。每owned handle只发一次，失败sticky不重试。closeAll.errors非空不得被clientsClosed覆盖；保留完整安全close outcome，entry归档并据此拒绝整项通过。先锁closePromise再触发abort副作用，避免重入。未知结果、取消、清理失败均保留并区分。

root独占新plan/run/builder及docs/报告，provider专人只写新provider与logout测试，第三路独立只读review；只读A143准备不激活。新离线测试必须贯通真实manual-api-sessions与冻结manual-browser-runtime，HTTP/浏览器为明确替身，覆盖成功、失败、取消、重复close/显式logout及receipt写失败。不要重跑已接受65离线合同；只补受影响行为。

不做：改产品鉴权/密码/业务断言，导出复制token，改旧已接受源码/结果，正式数据或未知资源写入，full/push/合并/部署、A225或提前A153。验收要求对应版本真实业务断言、正常注销和精确资源清理同时满足；不能用新离线测试冒充A142业务通过。

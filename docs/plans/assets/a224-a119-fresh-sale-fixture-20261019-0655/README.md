# A224 A119新隔离环境与销售夹具失败检查点

A224仍5/14已接纳、9项待验；A119 UI本次未通过，不能将数据库与账号准备成功计为业务验收。

一次真实运行52.933906秒。新隔离环境完成迁移、129迁移/105表/4函数/21种子表/83空业务表/7序列检查，3个种子密码真实验证，绑定bridge地址的正常密码成功、错误密码明确拒绝，Redis为空。迁移后端精确关闭并移除，随后同JAR/config的业务后端启动；两名actor的UUID intent、原bootstrap COMMIT和精确读回均持久化。

业务在AGENT_LOGIN_ORIGIN失败：新计划使用15277/18277，继承的登录helper仍固定15276/18276及旧PG/Redis端口。源码守卫在浏览器创建和凭据读取前拒绝，真实登录0、业务HTTP写请求0、快照0、截图0，fault case未执行。此前静态复核遗漏这处跨模块端口契约，首轮实际失败如实保留。

业务后端与代理已关闭。原客户端汇总关闭失败、clientUnknown/retainRequired保持，不因静态定位而改写为clean；没有尝试数据或原生资源清理。保留本次PG/Redis/2卷/网络及private证据。原6343文件、HEAD/status及旧12容器15卷8网络全部保持，当前全局14容器17卷9网络。保护检查通过不等于清理通过。

本包28个不同新增离线合同，12次受影响合同复验；首次初始化重复常量与actor测试AST断言失败记录均保留。执行前已修Docker Name投影、取消时创建屏障、计划数量标注、商品非外键引用清理保护和密码认证bridge路径。SQL parser仅语法检查，不冒充真实业务或PLpgSQL执行。

下一独立包修正登录端口契约，先核验现有环境、持久化账号归属和实际数据状态后再选择安全续跑；不自动重建，不复用已消耗claim，不洗白历史unknown。没有full/push/合并/部署；A153等全部前置，A225等A224。实际耗时及本地提交/bundle证明见DELIVERY-RECEIPT；Goal服务观察停滞，不冒充实际token消耗。

- [失败根回执](A119-FRESH-SALE-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [续行授权](CONTINUATION-AUTHORIZATION.json)

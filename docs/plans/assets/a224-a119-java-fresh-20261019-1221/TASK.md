# A224 A119 Java 34方法真实验收

唯一活动包 ordinal106，基线 c220a3d78e18a26775e63f7d0117418e6df52cbb。A105 r2 已失败封存，A224仍6/14。旧internal网络两次失败资源保持，不改其网络、权限、密码或未知状态。本包以新run 1e70b110ef0647d08584a0a24a46facd、新claim、普通bridge（Internal=false）、固定127.0.0.1:54273/63273建立独立环境。先验证旧资源清单和原工作树不变，再准入新资源；不是删除旧失败重建。

预算：墙钟、Goal token、提交停止阈值和累计子代理按 user_authorized_20261018_unbounded_continuation 不设限；计划1本地提交、同时子代理3、一次新业务尝试、自动重试0、full0。旧依赖分包授权 user_authorized_20261003_out_of_scope_continuation 保持。新PG1、Redis1、卷2、网络1、数据库1、新实例bootstrap superuser isolatedrole；仅新实例原测试所需extension/control/cross-tenant能力。凭据文件3、原seed用户3及fixture至多34（含失败残留总37）。JDBC证明JVM1、正确连接1、独立错误密码连接1必须SQLSTATE28P01、Redis宿主PING socket1；native内部就绪/身份SQL另计且有界。Maven1、Surefire fork1、浏览器0。

## 目标

保留原13源、406后端、1392离线依赖、8类34方法、三项原认证fixture例外及严格validator。正常内部密码调用由Codex执行，不伪称真人TTY或UI登录。先编译并冻结JDK21/JDBC helper/source/class/JAR；新PG实际发布loopback端口、普通bridge、容器身份以及JDBC数据库system ID/OID/name/user对应。正确与错误密码均实际校验，密码只在新0600文件/内存/有界stdin，不上argv/公开结果。

## 允许路径

新 tools/a224-a119-java-fresh、对应任务文档及输出；root独占共享docs/config/准入/归档。fixture只写fresh_native及专属测试；operator只写JDBC helper及专属测试；native只写launcher集成测试和独立审查。其它文件只读。

## 明确不做

不改原脏工作树、历史失败/源码/断言，不接管或清理旧资源，不改鉴权或导出会话；不读原始秘密、POM、日志、XML或SQL快照；不联网下载依赖、不运行full、不push/合并/部署。A153/A225未激活。任何未知/失败粘性保留，已消耗claim不再启动。没有以测试数替代业务结论。

## 验收

新资源工具针对合同与一次独立审查后冻结。宿主JDBC正/负和Redis协议通过、helper/JVM进程组/输出描述符闭合、源/身份/私有输入最后复验后才启动Maven。默认target/surefire-reports，不用无效覆盖参数；离线、fork1、并行关、rerun0。Maven与后代退出和输出关闭后，由不变严格validator投影exact8类34方法，零skip/error/failure；不公开原XML。删除前证据须文件与父目录fsync，然后只清理精确新owner资源及3个凭据文件，旧资源保持。最后独立后验、实际接纳、归档、本地commit及bundle恢复核验。缺一保持未接纳。

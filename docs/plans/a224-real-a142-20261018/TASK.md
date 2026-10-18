# A224 A142迁移真实验收

唯一活动ordinal122，前置运行器依赖已独立验收并提交dac90304。源proposal planSHA242ff6661e1cce82bf582b943d19ce158e4d695879ffa443aa18bbc34aa3763c、runId a14210181550；正常UI登录与密码由Codex执行，用户继续完成A224的授权覆盖已列隔离单次范围。不冒充人工在场。

预算：墙钟unbounded、Goal15000000、最多10本地提交、并发子代理3/累计unbounded、full0；只执行本项一次针对性真实门禁，失败先留证诊断，不机械重建。达到70%Goal报告停止实现；提交70%按user_authorized_20261006_commit_threshold_continuation报告后继续，上限10保持。范围外依赖先独立包并按user_authorized_20261003_out_of_scope_continuation继续，当前不顺手改产品。

资源：隔离PG/Redis/后端各1容器、2卷1网络、1新数据库jdy_a142_current_a14210181550、现有seed3用户、一次seed ADMIN初始化与1 ADMIN账套grant、1账套/1备份/2导入批次、1浏览器/context/正常登录、一次创建备份及一次自有恢复；端口54280/63280/18280/15280。只操作本轮owner，unknown保留现场，已存在8/11/6资源及原6343文件保护。

验收保持原26业务断言位置及1 owned Redis前置替代，并记录实际调用数、完整业务行与语义恢复、未提交导入失效/已提交保持、恢复actor与时段、身份/tenant绑定、正常注销和精确资源清理。不能用离线65项替代业务，A153仍最后。root独占docs/config与公开交付，子代理只读真实证据review；不更改已冻结代码，必要失败修复另包。

不做：full/push/合并/部署，正式数据/未知资源写入，导出复制session token，放宽鉴权/密码/断言，重跑已接受A141，启动A225或提前A153。秘密仅私有进程读并填正常表单，不进入模型、日志或截图。

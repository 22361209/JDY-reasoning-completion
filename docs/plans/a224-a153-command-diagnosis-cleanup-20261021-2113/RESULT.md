# A153 command定点诊断修复与清理延期

A224保持13/14，A119方案C接纳、历史失败和三个UNKNOWN均保持。本轮完整验收0、短流程0、新资源/运行启动0；只修现有command及必要的登录准备接线，完成只读诊断与16项纯正负例及独审。清理准入因真实开放句柄被拒，删除执行0、清理未完成；没有把修复或清理准备算作整项通过。

## 已确认与仍未知

固定原PG容器、原运行纳秒窗口内，PID193在2026-10-21 12:40:31.531UTC的ERROR与紧邻STATEMENT同时间、同PID、完整语句摘要7cffa66fef50feaa4b044a9415a6c8f1d61741e36956b21a728247c5fca6f34c精确匹配。仅此一组匹配，证明原登录actor身份只读SELECT已经到达服务器，并返回SQL_UNDEFINED_TABLE类别。没有重放原SELECT、登录或业务；原日志/SQL只在有界进程内匹配，不输出原文或凭据，不读取私有stdout/stderr。

原客户端是否因非零退出、超时等抛错的具体异常元数据没有追回，继续UNKNOWN；不补造退出码、信号或SQLSTATE，不改写F17失败回执。原BOOTSTRAP_AUTH/fault/A153_NATIVE_OUTCOME_UNKNOWN及恢复/清理两项次错保持。此次服务端关联是后续补充诊断证据，不替换历史首错；不能把CLI闭合当作服务端请求结束证明。

登录准备查询引用public.sys_role_permission。已复用源码V5迁移及当前CurrentSessionService定义/使用的实际权限表是public.sys_permission，并过滤enabled。这是驱动接线不匹配；本候选只纠正这一处查询，保留ADMIN权限数＞0、LOW＝0及全部user/role/generation/activeSession/账套/默认账套身份断言，没有降低权限或绕过密码。现库表目录布尔核验仍列入后续准入，不宣称已经做过该探针。

## 修复及针对性验证

独立P18候选保留原P16及全部历史。仅3个stage文件变化：a153-native-owner、a153-failure、a153-ui-login。原完整组合业务runner和fixture逐字一致，产品源码未修改，不新建通用包装器或框架。

原command边界现在分别记录CONTAINER_IDENTITY、DAEMON_PROBE、DAEMON_IDENTITY、EXECUTE，使用固定SQL步骤、phase/role/sequence，并锁存最后成功点及上次完成命令。区分TIMEOUT、NONZERO_EXIT、OUTPUT_LIMIT、IDENTITY_MISMATCH、SIGNALLED、SPAWN_FAILED、IO_FAILED与有具体步骤的UNCLASSIFIED；保留实际观测的exitCode/signal/errno。psql显式VERBOSITY=sqlstate，只有明确且唯一的有限格式SQLSTATE才公开；不公开message、argv、SQL、stdout/stderr。首次命令诊断经原atomic journal尽力持久化及有限失败DTO接收，写回执失败另记，不替换首错。UI只透传结构化command首错，emit失败另记次错。

16项检查通过，执行实际command闭包的纯IO替身、各类错误负例、阻止错误身份进入exec、最后成功点/首错与次错分离、脱敏注入、真实UI helper在密码读取之前的透传及emit故障、V5表名正负例。未调用真实Docker/SQL/浏览器，不能替代业务验收。独审接纳这3处修复与诊断，未留P1/P2；没有批准完整验收或清理草案。

## 归属核对与清理缺口

已用2/4个有界只读数据库探针：PG显式READ ONLY及statement/lock timeout核原cluster、数据库OID/owner/comment；其他客户端、预备事务、目标库会话均为0。Redis CLIENT LIST仅当前探针自身。资源只读复核确认精确2容器/2卷/1网络owner与引用保持，旧backend仍不存在，全体容器无绑定这两个私有根目录的引用。活动证据是时点快照，删除前仍需新鲜复核。

清理prepare在生成snapshot、消费cleanup attempt以及stop/rm/unlink之前，因A153_CLEANUP_PRIVATE_FDS_BUSY拒绝。Apple Virtualization进程PID39129仍持有本run根目录、fault.properties及control/tmp/Java工作目录共10个文件描述符。后续独立只读核对仍观察到10条；原后端已移除并不能证明这些句柄已经释放，不能仅凭lsof exit1或旧活动快照放行。

因此本轮未stop/rm容器或卷/网络，未删除输入或未知现场；2容器、2卷、1网络、故障库及4份私有输入仍保留，当前67C61V31N，旧65C59V30N/原6343/HEAD/status保持。22份journal和两个原失败日志也原地保留。原业务恢复失败仍未通过，不把只读失败SELECT当恢复通过。

解除清理延期至少要求：两个根目录完整枚举无未分类错误且零开放句柄；重新核精确资源身份和引用、无其他PG/Redis客户端/预备事务；四份输入按原持久SHA/dev/ino及同FD-CAS检查，其他文件逐项来源及并发保护成立；再完成完整清理准入独审。目前没有批准的可运行cleanup入口；被拒草案仅在外部阶段证据中保全，不能使用它绕过旧unknown保护。若文件共享层持续不释放，需单独决定受影响的Docker维护范围，不在本包重启承载旧65资源的虚拟机。

## 下一次完整复验（提案未授权、未就绪）

先满足句柄释放、精确清理及独立实际审查，再由用户新增一次授权；新run，不复用未知现场。新鲜13份合格回执、HEAD/源码与JAR/375资产绑定、实际权限表目录及5空闲端口准入独审通过后，最多一次原故障→恢复→独立fresh正常完整调用。原22路由、28下载、24权限、22PNG，业务/鉴权/身份/完整恢复/精确清理/发布读回均保持。上限1800秒（业务等待1680、关闭预留120），失败即收束无重试，不另跑短流程/前置/ERP full，不启动A225/A226。

下一次正常异常路径会保留固定步骤、operation、分类及实际status/signal/errno/明确SQLSTATE/last-success，经UI及cleanup仍不会被泛化码替换；日志持久化失败单独报告。真实元数据缺失或进程被杀等情况仍可能UNKNOWN，不能保证所有底层异常都可还原，更不能猜测或标记通过。提案ready=false，外部句柄条件不满足时不执行。

本轮从2026-10-21T13:12:35Z开始，预算提交上限3、独审复用1槽、正式/full/新构建0、只读DB探针2/4、实际清理0/1。总耗时、本地提交及仅本阶段源码/公开证据小归档见DELIVERY-RECEIPT；不重复完整项目bundle，不把归档当数据库恢复。整体、Goal和小时汇报继续暂停，未push/合并/部署。继承文档治理问题另记，不扩大修复。

- [任务及预算](TASK.json)
- [只读诊断准入](READONLY-DIAGNOSIS-ADMISSION.json)
- [服务端关联及归属/活动诊断](READONLY-DIAGNOSIS.json)
- [资源归属与引用复核](RESOURCE-OWNERSHIP-PRECHECK.json)
- [3处源码差异](DRIVER-SOURCE-DELTA.json)
- [16项针对性验证](TARGETED-COMMAND-GATE.json)
- [独审结论](INDEPENDENT-REVIEW.json)
- [清理准备拒绝](CLEANUP-PREPARATION-REFUSAL.json)
- [具体开放句柄证据](CLEANUP-FD-REFUSAL-DIAGNOSIS.json)
- [清理延期回执](ROOT-DEFERRED-CLEANUP-RECEIPT.json)
- [冻结输入](SOURCE-FREEZE.json)
- [最终冻结独审](FINAL-REVIEW.json)
- [14项账本增量](CURRENT-14-STATUS.json)
- [一次完整复验提案](SINGLE-RETEST-PROPOSAL.json)

完整阶段证据：`/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a153-command-diagnosis-cleanup-20261021-2113/`。

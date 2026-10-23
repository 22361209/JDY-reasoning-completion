# 易运行的分层回归（A226）

在仓库根运行。先查看选择不会创建资源：

```bash
node scripts/run-regression-tier.mjs fast --list
node scripts/run-regression-tier.mjs db:pilot --list
node scripts/run-regression-tier.mjs db:core --list
```

| 入口 | 适用改动及真实检查 | 外部资源 |
| --- | --- | --- |
| `node scripts/run-regression-tier.mjs fast` | 原有 PostingPipeline、TaxAmountCalculator、BillLifecyclePermission 测试；过账分派、金额和权限映射/拒绝/允许 | 无数据库/Redis/浏览器 |
| `node scripts/run-regression-tier.mjs db:pilot` | 原库存五类单据审核/反审核、来源流水及余额原断言 | 一个本轮 PostgreSQL 容器，loopback 随机端口、tmpfs 数据 |
| `node scripts/run-regression-tier.mjs db:core` | 原库存/采购/销售/生产四个 tenant 主链方法，同码隔离及业务事实 | 同上；四项串行共用一次准备 |
| 原 `smoke` / `area:<module>` / `full` | 原有浏览器、安全、迁移、备份等完整合同 | 仍按原驱动、任务授权及守卫执行 |

选择和复用关系只认 `config/regression-manifest.json` 的 `layers`。新层没有新增产品断言，也没有删除原有断言。快速层不是完整 smoke；DB 层是现有应用服务集成测试，部分会话使用原测试 mock，不能计为真实 HTTP 登录或浏览器通过。四个代表方法不是全部 area 或 release。A225 完成后按实际 diff 增量补充；不预设新业务规则。

## 运行准备

需要 Node、Python 3、项目 Java 21（沿用 `scripts/java-env.sh`）、已缓存的 Maven/依赖。DB 层还需要可访问的 Docker 和已有本地 `postgres:16` 镜像；使用镜像完整 ID，不 pull、不创建卷/网络，不启动/重启原服务。若依赖未缓存，离线构建会明确失败，不自行联网安装。保留现有认证、安全和 session 测试配置，不新增 dev-open-api 或测试库存调整权限。

资源身份检查需要宿主允许 `ps` 和本轮目录的 `lsof`。沙箱拒绝时应按环境的权限机制执行；不能跳过身份和占用检查来换取通过。

## 回执与故障

一次命令会生成唯一 `verification/runs/A226/<UUID>/`，终端最后打印准确回执位置。`resources.json` 记录资源意图、准确身份、归属/责任与释放状态；`result.json` 记录源码/manifest/HEAD 绑定、原测试方法与结果、首个业务错误、恢复错误、清理错误以及分阶段耗时。两者均不记录口令或令牌；原始 Maven 日志仅存放在该 run 的受限 private 目录，结束后移除。

退出码：`0` 为业务与清理均通过；`1` 为业务失败且本轮清理通过；`2` 为清理未核清。`CLEANUP_PENDING` 无论业务是否通过都不算整项完成。构建错误给出脱敏诊断；JUnit 错误给出原 class/method、异常类型和源码栈位置，避免把后续恢复/清理问题当成首因。`--list` 的退出码仅表示选择/清单校验，不表示业务运行通过。

SIGINT、SIGTERM 和超时进入有界正常关闭；只向核实身份的本轮进程发送 SIGTERM，不强杀。无法关闭或异常断电不能保证即时清理。后续普通运行先检查 A226 任务清单，未核清运行会阻断新环境创建；不得以新建环境掩盖故障。

只在原所有者已退出、准确资源身份和占用条件满足时恢复指定 run：

```bash
node scripts/run-layered-regression.mjs recover <准确UUID>
```

恢复只核这一个 run，不扫描/清理旧 A224 或系统临时文件。存活/身份变化的所有者或子进程、未知资源、未封存输出、根/祖先/叶身份变化、symlink/hardlink、并发写入或开放句柄均保留为未核清，不按前缀删除、不自动接纳未知成员或强杀。恢复清理成功不能把原业务失败或 `NOT_RUN` 改成业务通过。

成功保留最小清单/脱敏回执，临时数据、private 日志/口令及 build/tmp 精确移除。失败现场集中于本 run，责任为 A226 runner、次日复核；复核时间到达也不能跳过身份守卫。长期验收结论存入受版本控制的报告；本地 ignored 回执不单独构成交付。

资源合同的合成测试入口是 `node scripts/layered-regression-contract.mjs`；它不运行 ERP full 或共享数据库。测试会在自己的登记 run 下模拟失败及误删保护，然后由测试所有者核清其主动制造的资源。

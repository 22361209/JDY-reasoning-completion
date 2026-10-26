# 易运行的分层回归（A226）

在仓库根运行。先查看选择不会创建资源：

```bash
node scripts/run-regression-tier.mjs fast --list
node scripts/run-regression-tier.mjs db:pilot --list
node scripts/run-regression-tier.mjs db:core --list
node scripts/run-regression-tier.mjs db:transactional --list
```

| 入口 | 适用改动及真实检查 | 外部资源 |
| --- | --- | --- |
| `node scripts/run-regression-tier.mjs fast` | 39个现有JUnit类；过账/金额、权限/会话、列表/报表、附件/导入、架构、导出清理、备份目录、密码及回归控制规则，准确集合用`fast --list`查看 | 无外部数据库/Redis/HTTP服务或浏览器；任务tmp内文件/链接、有界线程，以及密码格式测试的Node子进程 |
| `node scripts/run-regression-tier.mjs db:pilot` | 原库存五类单据审核/反审核、来源流水及余额原断言 | 一个本轮 PostgreSQL 容器，loopback 随机端口、tmpfs 数据 |
| `node scripts/run-regression-tier.mjs db:core` | 原库存/采购/销售/生产四个 tenant 主链方法，同码隔离及业务事实 | 同上；四项串行共用一次准备 |
| `node scripts/run-regression-tier.mjs db:transactional` | 10个现有事务集成测试类；核心业务、采购销售能力、筛选方案创建人、退货财务、基础资料、备注、候选分页和tenant上下文 | 同上；一次专属PG/构建，保留原事务及session mock边界，无真实Redis |
| 原 `smoke` / `area:<module>` / `full` | 原有浏览器、安全、迁移、备份等完整合同 | 仍按原驱动、任务授权及守卫执行 |

选择和复用关系只认 `config/regression-manifest.json` 的 `layers`。新层没有新增产品断言，也没有删除原有断言。快速层不是完整 smoke；DB 层是现有应用服务集成测试，部分会话使用原测试 mock，不能计为真实 HTTP 登录或浏览器通过。四个代表方法不是全部 area 或 release。A225 完成后按实际 diff 增量补充；不预设新业务规则。

A227-04将fast按批扩到39类，原测试方法和参数化案例保持；`reuses`表示相关领域的部分覆盖，不表示替代对应full脚本。密码跨语言格式测试保留Node执行并绑定准确helper来源；文件/链接由本轮tmp与现有清理守卫承接，未知残留不算通过。全程观察目标为60秒；现有runner对Maven子进程应用180秒受控关闭截止，准备/清理/落盘仍须单独报告，不冒称已有全程硬截止。新增无外部服务的JUnit应先核资源/上下文清理边界，再纳入同一manifest选择并实测该批次；不要为每个测试单独重建运行器。所有入口仍适用全项目时间登记和准入规则。

事务批次的总耗时观察目标为180秒，Maven子进程受控关闭截止600秒；准确类集合用`db:transactional --list`查看。事务内测试不证明真实提交、并发或恢复成功；真实Redis、固定旧数据库地址、迁移/备份及逐例创建账套的测试须按自身资源边界安排，不混入这一批来冒称全量通过。

## 运行准备

需要 Node、Python 3、项目 Java 21（沿用 `scripts/java-env.sh`）、已缓存的 Maven/依赖。启动先按当前 wrapper 配置核对准确缓存路径、可执行文件和发行版标记，缺失报 `MAVEN_DISTRIBUTION_NOT_CACHED`，不调用下载分支；随后通过 `backend-test.sh` 直接执行已核缓存并关闭用户 Maven shell rc，仍使用 `-o`。运行器启用现有`owned-regression-runtime` profile，将注解处理生成物一并放入登记build树，保留注解处理。DB 层还需要可访问的 Docker 和已有本地 `postgres:16` 镜像；使用镜像完整 ID，不 pull、不创建卷/网络，不启动/重启原服务。保留现有认证、安全和 session 测试配置，不新增 dev-open-api 或测试库存调整权限。

旧准备矩阵保留原字节，准确的 A226 清单增量通过有限兼容投影；172 成员、次序、来源和执行守卫继续校验。A143 已接纳的共享导航断言版本通过准确序号、路径及新旧摘要的有限兼容校验；准备报告分别给出当前`sourceSha256`、历史`inventorySourceSha256`及兼容依据，旧资源行号仍是历史位置。`full --prepare-only`可加载全部172项，这不授予真实执行资格。旧`--list`和`--help`/`-h`现已在完整manifest及172项来源校验后直接返回，超过512MiB且有未提交改动也可列举；`--prepare-only`优先于帮助，帮助优先于列表。列表保持smoke、area、full和`--only`的原字段及顺序，area仍合并smoke去重；area单选仅属于smoke而不在area原数组的脚本仍按既有准备边界拒绝。真实执行完整性基线现以每次最多1MiB分块计算全部跟踪文件哈希，整仓预算2GiB、单文件512MiB、文件数20,000及基线元数据8MiB分别限制；读取块上限不代表进程总内存上限。HEAD/index/配置/来源/身份及人工密码、独占目标、干净工作区守卫保持。列举和执行基线探针通过均不算smoke/area/full业务通过，详见[真实执行体量修复验收](../验收报告/验收报告-A226真实执行基线体量修复-20261024.md)。见[A143来源修复验收](../验收报告/验收报告-A226-A143来源绑定修复-20261023.md)及[旧列表入口修复验收](../验收报告/验收报告-A226旧列表只读入口修复-20261024.md)。

资源身份检查需要宿主允许 `ps` 和本轮目录的 `lsof`。沙箱拒绝时应按环境的权限机制执行；不能跳过身份和占用检查来换取通过。

已经授权完整 smoke，并完成本轮 A207 专属运行时、同源应用、夹具和原环境恢复登记后，可在该 checkout 使用 `node scripts/run-regression-tier.mjs smoke --owned-smoke --continue-on-failure`。该入口会逐项复核专属运行时身份，只适配精确来源的 A105 浏览器密码确认；普通 smoke 的人工分类保持，实际执行不能用于 full、area 或 list。`--only` 保留原 smoke 成员选择语义，部分选择不算完整 smoke；`--prepare-only` 仍优先只读生成准备报告，不授予执行资格。外层若精简环境，须保留已核实的宿主 TMPDIR，使 Node 与后端 Java 使用同一协调锁。此命令不自动准备或恢复原环境；套件通过后仍须独立验收应用退出、专属资源删除、原数据恢复及宿主临时目录。见[真实 smoke 与清理验收](../验收报告/验收报告-A226真实smoke与清理验收-20261024.md)。

## 回执与故障

一次命令会生成唯一 `verification/runs/A226/<UUID>/`，终端最后打印准确回执位置。`resources.json` 记录资源意图、准确身份、归属/责任与释放状态；`result.json` 记录源码/manifest/HEAD 绑定、原测试方法与结果、首个业务错误、恢复错误、清理错误以及分阶段耗时。两者均不记录口令或令牌；原始 Maven 日志仅存放在该 run 的受限 private 目录，结束后移除。

退出码：`0` 为业务与清理均通过；`1` 为业务失败且本轮清理通过；`2` 为清理未核清。`CLEANUP_PENDING` 无论业务是否通过都不算整项完成。构建错误给出脱敏诊断；JUnit 错误给出原 class/method、异常类型和源码栈位置，避免把后续恢复/清理问题当成首因。`--list` 的退出码仅表示选择/清单校验，不表示业务运行通过。

SIGINT、SIGTERM 和超时进入有界正常关闭；只向核实身份的本轮进程发送 SIGTERM，不强杀。无法关闭或异常断电不能保证即时清理。后续普通运行先检查 A226 任务清单，未核清运行会阻断新环境创建；不得以新建环境掩盖故障。

进程追踪同时检查登记 PID、移组和父子链。信号发出前的身份漂移始终阻断；成功发出信号后的命令名过渡只允许等待已登记进程全部消失，不能据此追加信号或提前通过。源码绑定在前后分别枚举路径和内容（含 Maven wrapper/config），新增、删除及修改均可见。

已登记为删除的路径若同名重现（包括悬空链接），恢复会保留新对象并报告未核清。租约删除前持久记录准确释放意图；仅当原所有者已退出、租约准确缺失且登记/释放证明一致时，才补齐释放状态。

只在原所有者已退出、准确资源身份和占用条件满足时恢复指定 run：

```bash
node scripts/run-layered-regression.mjs recover <准确UUID>
```

恢复只核这一个 run，不扫描/清理旧 A224 或系统临时文件。存活/身份变化的所有者或子进程、未知资源、未封存输出、根/祖先/叶身份变化、symlink/hardlink、并发写入或开放句柄均保留为未核清，不按前缀删除、不自动接纳未知成员或强杀。恢复清理成功不能把原业务失败或 `NOT_RUN` 改成业务通过。

成功保留最小清单/脱敏回执，临时数据、private 日志/口令及本轮target/tmp精确移除。A227-04起本轮构建树采用target名称，保留Maven的`target/test-classes`后缀，让ArchUnit正确区分生产类与测试类；它位于UUID任务根内，原`backend/target`保持。旧run的build名称和证据不追溯改写。失败现场集中于本 run，责任为 A226 runner、次日复核；复核时间到达也不能跳过身份守卫。长期验收结论存入受版本控制的报告；本地 ignored 回执不单独构成交付。

资源合同的合成测试入口是 `node scripts/layered-regression-contract.mjs`；它不运行 ERP full 或共享数据库。测试会在自己的登记 run 下模拟失败及误删保护，然后由测试所有者核清其主动制造的资源。

六项复核缺陷另有定向入口 `node scripts/layered-regression-six-fixes-contract.mjs`，覆盖旧准备矩阵兼容、离组进程、删除后重现、租约释放窗口、源码集合变化和Maven缓存缺失拒绝。修复后只需续验受影响组时可用 `--only 5,7,8,9`；编号必须是1–9且无重复，报告精确执行集合，不将部分执行标为全量。

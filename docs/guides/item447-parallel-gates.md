# 事项 447 二期并发门禁

## 预算与预测

时间样本取自一期 5e23d48a 双槽收据。类数和项数按事项 438 合入后 71 类 627 项核对。表内仅累计一期 Surefire XML 秒数，尚不含两个工作台类及 V30 的额外开销，四片同起且片内顺序执行。禁止将预测写作全量实测。

| 片 | 类 / 项 | XML 秒 | 平台库 | Spring Redis DB |
|---|---:|---:|---|---:|
| 0 | 38 / 233 | 174.563 | erp_platform | 1 |
| 1 | 11 / 169 | 172.484 | bld_platform_运行号_1 | 2 |
| 2 | 9 / 126 | 171.940 | bld_platform_运行号_2 | 3 |
| 3 | 13 / 99 | 171.297 | bld_platform_运行号_3 | 4 |

一期 slice3a 除分组外约 48.6 秒，加最长片约 174.6 秒，静态推算约 223 秒，尚未包含四 JVM 竞争和新上下文成本。若开头两路约 71 秒、结尾两路约 34 秒，沿用此前约 29 秒预检及未归入子阶段的开销，整轮约 357 秒，距 480 秒有约 123 秒余量。实际需复核 PG 写盘、模板锁排队、连接峰值、内存和逐片耗时。全量预检至少要求宿主可用 6016 MiB、Docker 可用 1664 MiB，四片各限 Maven 堆 256 MiB、Surefire 堆 1024 MiB，单片仍限 600 秒。

## 分片隔离证据

下表是源码审计，物理隔离仍须真库复核。Java 路径相对 `backend/src/test/java/com/bld/erp/`，类名对应同名文件。各行同时适用以下约束。

- `scripts/test_catalog.py` 显式列出四个类集合，校验无重复、无缺失且每个方法展开数一致。未知类不得自动并入并行组。四个进程组独立 target、报告、0700 工作目录、媒体根、TMPDIR 和 JVM 临时目录。组 0 保留 Maven test，其他组复制预编译类后运行 surefire:test。所有 XML 逐项验签运行号、HEAD、类、方法、参数索引和结果，再核对并集。
- `FixtureDriver.install/begin` 同时覆盖 Hikari 和 DriverManager 的平台连接，每方法实查 current_database、Lettuce 库号和限流前缀。直连 Redis 的密码重置走 DB 0，前缀按运行号和片号区分。Spring 会话命名空间也分开。固定库凭据及委外 URL 仅交付片 0。
- `NativeFixture.create` 用独立请求，生产 `AccountLifecycle` 第 55、229–232 行按随机 database UUID 构造物理库，运行角色随库名。固定业务编码限于各片平台。清扫仍走 OwnedTenantCleanup。各片共享一次性 PG 实例、只读封板模板和连接预算，模板复制仍在 postgres 库同会话持有 (447,1) 锁。仅一期原 33 类可对指定 CREATE 请求克隆。FIRST、恢复、升级及下表标为真迁移的类不启用克隆。
- `verify-db-per-tenant-slice3a.py` 在 Spring 前准备平台，完成后逐库运行 check-default-accounts.sql 和 FIRST READY 检查。任何进程、XML、超时、信号或清理失败均阻断通过。

| 片 | 测试类 | 独立状态证据与共享风险处理 |
|---|---|---|
| 0 | ImportHttpTest | 17、68、123 行建不同业务账套，797 行按当前库查锁，真迁移 |
| 0 | AccountSetModernizationTest | 39–41 行随机账套，211、246、277–305 行媒体、备份和 Redis 邻键仅在片内，真迁移 |
| 0 | ImportDrainRaceTest | 27–29、95–96 行分别创建被排空和健康库，真迁移 |
| 0 | ProductionPreviewTest | 61–64 行仅连返回的库，1068、1111 行按阻塞者 PID，80731/678 仅本类使用 |
| 0 | DbPerTenantIsolationTest | 297–305 行固定 A/B 专用库，其他片没有 DBPT_A、DBPT_B |
| 0 | OutsourcingBaselineIT | 16–25 行独占 outsourcing_baseline，空库逐项核对 30 次迁移与重跑 |
| 0 | workbench.WorkbenchTest | 16–53 行使用 Mockito 模拟权限及 TenantJdbc，纯内存校验，无物理库和文件写入 |
| 0 | ArchitectureTest | 104、207、231 行只读源码、迁移和冻结文件 |
| 0 | BldErpApplicationTests | 11–24 行检查片内平台连接池，不创建共用租户 |
| 0 | ArapCutTest | 29–31 行随机 actor 和账套 |
| 0 | ProductionHttpTest | 12 行 S1FIX 经生命周期建库 |
| 0 | ControlArmKitHttpTest | 30 行 KIT 随机码建库 |
| 1 | BomPhase2QueryDiffTest | 17 行继承 BomTestFixture，基类 65–66 行随机账套 |
| 1 | BomWorkbookTest | 14 行同一 BOM 基类，186 行随机角色 |
| 1 | ProductPresetGovernanceTest | 21 行同一 BOM 基类，49 行起固定单位码只写本租户 |
| 1 | Item401And405HttpTest | 35 行 S405DEL 经生命周期建库，537 行订单附件按片内根与账套 ID 定位 |
| 1 | TransferLifecycleTest | 26 行继承 RebuildFixture，基类 83–84 行随机账套，资金账户在本租户 |
| 2 | SalesLeanThreeDocTest | 21 行继承 RebuildFixture，基类 83–84 行随机账套，真迁移 |
| 2 | OutsourcingHardeningTest | 24 行继承 OutsourcingFixture，基类 58–59 行随机账套 |
| 2 | ExportDocHttpTest | 24 行 EXP 随机码建库 |
| 3 | SalesCatalogAndInquiryTest | 27–28 行 CAT 随机码，472–490 行文件按账套、库和文件 UUID 隔离，真迁移 |
| 3 | QualityPhase7aTest | 25–26 行 Q 随机码，68 行渲染锁位于片内媒体根 |
| 3 | TradeHttpTest | 19 行 FXTEST 经生命周期建库 |
| 3 | PurchaseHttpTest | 15 行 S3FIX 经生命周期建库，82–83 行按当前库查锁 |
| 3 | BusinessParamsTest | 25–26 行 BP 随机码，367 行按当前库查锁 |
| 3 | MultiPlantTransferAndRelayTest | 23–24 行 PT 随机码，703–706 行按当前库及 PID 查锁 |
| 3 | Item411SecurityAndInventoryHardeningTest | 30–31、333 行分别建本地和远端账套 |
| 3 | DbPerTenantHttpSecurityTest | 13–14 行按随机码创建，40 行用户写本片平台，真迁移 |
| 3 | CollaborationTest | 21–22 行 TASK 随机码，960 行按当前库查锁 |
| 3 | WeldingSopHttpTest | 23 行 SOP 随机码，146 行渲染锁与质检同片顺序执行 |
| 3 | ShipmentPhotoHttpTest | 26 行 PH 随机码，132 行按媒体根、账套、库及文件 ID 定位 |
| 3 | WorkbenchHttpTest | 12–23 行按 NativeFixture.create 返回的独立物理库直连，真迁移至 V30。86–103 行的固定角色仅在片内平台创建及删除，134 行并发编辑同一测试账套 |
| 3 | CostHttpTest | 23–24 行 COST 随机码建库 |

一期已并行的 BOM 四类沿用 BomTestFixture，ReportConsistencyTest 第 61 行和 SpecConsistencyTest 第 70 行分别建库。委外三类沿用 OutsourcingFixture，ErpTestRebuildTest、ProductionPostingTest、WeldLossTest 沿用 RebuildFixture。其余纯单元类保留在片 0。

## 阶段与续跑

1. 全量预检和工作树锁不变。前端及 Python 和 slice1 分进程组运行。slice1 复制后端源码到独立工作目录，前端生成在隔离副本完成。Python 仅拆分每项自建临时源码树的图谱变异模块，由 unittest 发现全部 ID 后轮流分到三路，各自核对执行数。其余六个模块同路，所有路均拒绝零项、跳过和非零退出。
2. 两侧均通过、临时进程回收、构建摘要及输入复核后，才将 frontend 和 slice1 一起计入连续前缀。失败仍在清理及最终复核后才保存签名。半份前缀不复用。slice3a 成功后再起灾备和 Chrome。续跑重新构建并核对摘要，Chrome 永不跳过。
3. 灾备源库与恢复库仍先销毁再创建。Chrome 使用独立 PG、Redis、端口、工作区和只读 dist，灾备改用独立 drill-target，不访问 dist。两组均独立 TMPDIR 和日志。任一侧失败，优先通知持有容器的进程执行精确清理，再回收进程组。尾组失败不新签收灾备。seconds.backend 为三段后端子计时之和，不能与前端及 Chrome 直接相加。

## 双审后的执行与回收

- `preflight` 与 `all` 共用 6016 MiB 宿主、1664 MiB Docker 下限。后端及模块为 6016/896，独立 Chrome 为 3968/896。Node 和 Java 同时绑定命令路径、解析后真实路径和完整版本。阶段边界重新采样，补丁版变化也使旧前缀失效。
- 前端、slice1、slice3a、灾备和 Chrome 的上限依次为 480、360、1200、360、360 秒。Python 每路 240 秒，按文件发现用例，核对每路通过的完整 ID、次数与总并集。Java 每片 600 秒不变。各路失败先向全部未退出组发送 TERM，再共享两秒 KILL 窗口。Java 分片 TERM 共等一秒。Python 外层共等 15 秒，覆盖负测中间层 8 秒和最内层 1 秒的 TERM 等待、强制清理和核销。
- 外层取消先通知各持有者，给全部进程共计 60 秒执行容器清理，再回收进程组。父层通过专用匿名文件核销嵌套进程组、容器和匿名卷，复查完整 ID 的缺席。应用和测试进程不继承此文件描述符。Python 负测另用匿名文件登记独立会话，仅允许进程组登记和核销，不触发容器查询。外层补收未核销的组，清理未知阻断续跑。信号窗口覆盖启动到登记，嵌套清理到最外层结束后才兑现首个信号，进程组权限异常仍检查容器和卷。收到不完整记录、持有者失联或核销失败时，不保存任何前缀。摘要的 cleanup 按阶段保留脱敏身份，出现 clean=false 须按精确身份复核；不得靠前缀批量清理。
- 两侧清理均可证实时，若恢复已通过而 Chrome 失败，可复用前缀最多到 slice3a。成功门禁仍不保存可复用前缀。离线进程故障测试不构成容器清理实测。

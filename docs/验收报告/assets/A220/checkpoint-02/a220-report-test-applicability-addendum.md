# A220 报表测试权限期望更新：直接证据适用性增量

结论：这两处测试类更新有精确差异及新实际 3+1 PostgreSQL 测试支撑；原指定直接专项按其实际执行范围仍可承接。**不再沿用原报告中旧 backend-report/http-02 等“整份输入清单当前全部相同”的时点描述。** 本稿未运行测试、服务、DB、浏览器或 runner，未改 tracked，也未重复 A151/A141 审查。

原 `/tmp/a220-main-direct-evidence-applicability.md` 保持原文及 SHA256 `da470807835a7279ddd989d3f3375e71e66eaaecc821db749ffb83b68417fec3`；本附注只补其后新增的两个 Java 测试差异。

## 1. 更新只有三个 permission 字串

| 测试类 | 当前实际差异 | 当前 SHA256 | 反变换后的旧 SHA256 |
| --- | --- | --- | --- |
| SalesReportQueryIntegrationTest | :113 的 requiredPermission 预期 sales.order.audit → sales.order.read，1处 | `f69d383c3dcc8c5b4fa39c34c6a4908317f7c784a9eb367a281d8f92a871d00c` | `aac4cb03e0d4414e05da4ecda97f4cab40f157bcb2cf8e949bd1536171b82671` |
| MaterialScrapReportQueryIntegrationTest | :133、:139 拒绝桩与 verify 的 production.document.audit → production.document.read，2处 | `da6bc878678584c30ced5f00e744ad7cd8af552d13ea4ae60ecbeec9f5c98bfd` | `aa3ffd3752153417a2211ed7e63c6ede2a9b61ed44d640ddfec2e7f6fcfbecc9` |

只读 git diff HEAD 与上述一致；将三个字串在内存中精确反变换，**每个整文件 SHA 均等于六份旧后端输入清单中的对应 pin**。未删 SQL/聚合/币种单位/精度/来源/tenant/分页/CSV/清理断言，未改夹具或业务生产代码；没有简单移除原拒绝验证。

## 2. 原直接证据执行范围与新的 pin 差异

已读取原 XML 的 suite/testcase 元数据，未传播 XML 环境属性。原 backend-core-01 的11类共131实例中，没有上述两个报表类；backend-report-01 实际执行的是独立 `DocumentReportReadPermissionTest` 24实例。迁移、注册、HTTP也分别执行各自专用类，未执行这两个报表类。不能因“编译输入清单收录测试文件”而将其误算进旧131或旧24的实跑覆盖。

| 原证据 | 当前针脚差异（重新逐文件计算） | 承接结论 |
| --- | --- | --- |
| backend-core-01 / 131 | 532中4项不同：原已审两份 QuerySpec audit→read，再加本次2测试；其余528相同 | 原11类131范围不变；原两份 QuerySpec 由报表24覆盖，本次两测试由新3+1覆盖。不是当前整树重新跑131。 |
| backend-report-01 / 24 | 533中仅本次2测试不同，其余531相同 | 实际24实例的测试本体与399生产输入相同，原读取鉴权合同可承接；不再写533/533相同。 |
| migration-01 / 6 | 534中本次2测试及原临时执行包装不同，其余531相同 | 实际迁移类、V131和399生产输入保持；沿原完整Flyway/隔离清理证据承接6，不重跑。临时包装差异仍保留。 |
| routes-01 / 注册180 | 同上，534中3项不同 | 独立路由期望类/生产声明未变，原实际1实例核180注册路由可承接，不称180次HTTP。 |
| http-01 + http-02 / 5+14 | 首轮535中4项：本次2测试、此前HTTP测试本体修正和临时包装；补验535中仅本次2测试不同，其余533相同 | 原5与后14的精确并集19及原三处测试修正适用性不变；本次新增变化不影响它们的实际测试类、共用setup/cleanup或生产代码。不能再写http-02全部535同源。 |

上述六份都包含399个生产文件。除 backend-core-01 原先已分层说明的两份 QuerySpec 外，本次没有新增生产文件差异。两个类也不属于原 Vue 合同实际加载源码，因此不会使原前端138/16/27/224/壳层跨轮136的限定承接失效；其已有模板/下载/默认runId限制继续按原说明，不借本附注扩大豁免。A124等宽输入清单亦不能照抄旧“全树差异数量”，本附注只证明这三个测试权限字串变化，不重新出具全树同源声明。

## 3. 新实际 3+1 覆盖与清理

两目录的 inputs.json 逐字节相同，SHA256 `538856ae3e54c9b72c3a9d3bd94e61e04eb5cfc12e5a349aedc125d18563a183`；每份535项（399生产、133测试及构建/包装项）当前重算全相同。此处535是声明输入数量，不是执行535测试。

| 新证据 | 实际执行与XML读回 | 结果 SHA256 |
| --- | --- | --- |
| verification/a220/sales-report-02 | 2026-10-06T00:59:47.519631Z→00:59:58.691370Z，11.172秒，SalesReportQueryIntegrationTest 3/3，失败/错误/跳过0 | `c90e4bcb547dcac2d8ead29449ae21f9e82a05e30a09fbad0272dcd351ace16a` |
| verification/a220/scrap-report-02 | 01:00:37.240714Z→01:00:40.516573Z，3.276秒，MaterialScrapReportQueryIntegrationTest 1/1，失败/错误/跳过0 | `b372c4d605fbc9352e06d1c26248d03ef2ff552f1e8ee8d2389c422fb7db1c2e` |

均 exit0/status PASS、freshReports=true、inputChanges=[]、platformTableChanges=[]、ownedMigrationDatabasesRemain=[]、ownedHttpFixturesRemain=[]、originalResourcesUnchanged=true。XML数量与结果一致：

- 销售3方法：`signedDetailAndBothSummaryDimensionsKeepCurrencyUnitAndDecimalContractsExact`、`unqualifiedDefinitionReadsOnlySelectedSchemaAndDoesNotLeakSameNumberDecoy`、`orderTrackingUsesNODRFormulasCurrentDownstreamFactsAndNeverShippedCounterGuessing`。
- 报废1方法：`routedPostgresKeepsAuditedTenantGroupingFiltersPaginationTotalsAndCsvExact`。
- XML SHA分别 `92b1986649cf237d91b08a9d3d200d1666d505e4531d6999edd9fbba4f87458f`、`ece4eb5979551c260a88389dda7d0d27ead2ba751cc267bfa1bbe442758eaaf9`。

`verification/a220/report-runtime-cleanup-02.json` SHA256 `45b4e5195fcaf5dfe4af1effa8cc77bbf45a074f7adec1a23e012e7a05d6b0d3`，实际记录 phase=removed、originalResourcesUnchanged=true，原8容器/11卷基线保持。此为本次已保存清理证据，本审查未连接运行环境重新检查。

边界：销售类使用真实 Spring/JDBC 报表执行；报废类创建独有PG库并使用实际 tenant routing/SQL/CSV，同时 `CurrentPermissionService` 是 mock（:102），新read拒绝桩确实被验证。**3+1是实际PG报表集成与当前权限声明适配证据，不是新的真实角色登录/HTTP浏览器矩阵，也不取代原24的先鉴权合同或HTTP跨轮19。** 原失败轮次不改写。

## 4. 固定 ignored 结果路径的来源限制

`run-regression-tier.mjs:923–933,1022–1033` 明确在运行末尾恢复运行前已存在 ignored artifact 的原始字节，并在所有writer关闭后再次恢复/扫描。因此 `verification/aNNN-…-regression.json` 固定路径在 runner 结束后可能重新是历史结果；mtime、新近子PASS或路径名称都不能使其中旧内容变成本轮证据。

本轮应按 **父实际 runId + 对应子 stdout/状态记录 + 唯一本轮 runId 结果文件/明确保全的结果** 绑定。stdout tail 可能截断，只能支持其实际保留字段；没有保存的覆盖/清理字段不能从旧固定结果补写。若结果确被恢复而未独立保全，记为该字段证据缺口，不拼接旧PASS。此处新3+1依赖两个独立02目录的 intent、输入pin、明确起止时间、新鲜XML和结果/清理链，不仅凭目录名或固定旧报告。

本增量已闭合这两个报表测试字串更新的来源与执行覆盖；没有发现需要重跑旧131/24/6/注册180/HTTP19的窄缺口。A220必要区域、主包验收及full仍沿各自真实进度，本稿不预记完成。

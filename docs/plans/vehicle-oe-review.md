# F010 盲审修复
墙钟不限，Goal 15000000 tokens，本地最多10提交，并发代理0，累计不限，full 0。仅五项修复及指定隔离验证，禁止改迁移、main、其他树、活库、推送或部署。本人负责 verification/runs/oe-review/r1 下临时配置日志、隔离 PG16/Redis 和新增 frontend/node_modules、dist、backend/target 的登记与清理。
隔离脚本自管 verification/runs/dbpt、erp-dbpt-s3a-pg、erp-dbpt-s3a-redis、erp-dbpt-s1-pg，按脚本记录 ID 清理。

## 复核结论
- 延续本项目的独立适配授权。列表、CSV 与单据选料共用 product-master-list，保留原用途、已审核及启用条件，主 oeNo 保持原公开口径。额外匹配车型中英文、别名、规范化副码须 master.fitment.read 或 master.fitment.manage，撞码巡检仅管理。前端权限隐藏外再过滤请求参数。
- 同租户适配写入先取事务咨询锁 (71010, 1)，再取需要的字典行和按 UUID 升序的物料行。导入先锁自有批次，超时保持批次可重试。所有物料 PATCH（含无 oeNo）、创建、删除、字典写、适配保存、导入确认均协调，取代切片三的显式表锁。代价是同账套这些写操作串行，单次锁等待上限 5 秒，超时报 409。未压测吞吐量。
- 详情页接入 dirty，主档原有修改阻止进入适配页。返回资料、打开或切到其他工作页签需确认，关闭沿用工作台确认框，刷新沿用脏页保护。

## 交接索引

以下 Java 文件位于 backend/src/main/java/com/jdy/erp 内，前端文件位于 frontend/src 内。完整文件清单可用本次提交的 git show --name-only 查看。

| 发现 | 代码和验证位置 |
| --- | --- |
| P1-1 | masterdata/application/ProductFitmentQueryService.java:45；modules/master-data/fitment/ProductFitmentPage.vue:18、22、66 和 useFitment.ts:34–37。仅查看可读总表，分组与撞码条件均 403。 |
| P1-2 | system/application/list/StubListSeedRowsProvider.java:44–46、ListSqlQuery.java:38–60，FitmentReads.allowed 取当前权限。services/masterCandidateApi.ts:19–55 各用途选料仍使用相同查询，不凭用途参数绕开权限。仅授权者可匹配隐藏字段；公开字段仍可查。 |
| P1-3 | masterdata/application/FitmentWriteLock.java:9、FitmentImportService.java:44–51、MasterDataImportService.java:335、367、385、ProductFitmentService.java:43、VehicleModelService.java:70、109、116、143、MasterDataPatchService.java:191、MasterDataCreateService.java:73，masterdata/api/MasterDataController.java:396。system/tenant/TenantJdbc.java:15 将 55P03 映射为锁获取失败，shared/api/ResponseStatusExceptionHandler.java:41 返回 409。 |
| P2-1 | modules/master-data/MasterDataRecordPage.vue:4–10、196–218，app/App.vue:517、1005、1349 和 stores/tabs.ts:23–63。scripts/tests/material-navigation.test.mjs:565、608 覆盖离开与撞码控件。 |
| P2-2 | config/feature-delivery-status.json:269、279，引用本次 F010 验收记录；生成器重算入口策略无差异。 |

backend/src/test/java/com/jdy/erp/DbPerTenantHttpSecurityTest.java:510–523、562–630 在现有迁移后 HTTP 用例内增加断言。用独立事务先持锁，观察 pg_locks 确认两个业务连接均在排队，放行后比对状态、版本、实际字段、主码投影和数据库死锁计数。三组覆盖确认对适配保存、显式 oeNo PATCH、无 oeNo PATCH。

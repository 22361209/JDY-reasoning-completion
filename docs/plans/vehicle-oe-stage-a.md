# F010 阶段 A 双盲审修复

墙钟不限，Goal 15000000 tokens，最多 3 次本地提交，并发代理 0，累计不限，full 0。仅修八项及指定隔离验证，不改迁移、main、其他树或活体，不推送部署。本人独占并负责清理 verification/runs/stage-a/r1 内脚本、日志、临时配置、Chrome、Java、Vite、脚本自管 dbpt 与 PG16、Redis（按容器 ID），以及新增 frontend/node_modules、dist、backend/target。

## 修复索引

Java 路径相对 backend/src/main/java/com/jdy/erp，Vue 路径相对 frontend/src/modules/master-data。

- P0-1 masterdata/api/MasterDataController.java:441 限定物料从属表。PG16 查询 pg_constraint 得到 44 条物料外键，只有 md_product_vehicle_product_id_fkey 和 md_product_oe_product_id_fkey 为 c。其余 42 条含 prod_bom、prod_bom_line、销售、采购、库存、委外均为 a。
- P1-1 fitment/VehicleDictionary.vue:8–10、82–116 禁用输入、写入与刷新互斥，分开处理异常并忽略中止。P1-2 system/application/list/StubListSeedRowsProvider.java:47–55 先补生命周期列再合并授权摘要。
- P2-1 masterdata/application/FitmentReads.java:40–42 忽略空详情，FitmentImportService.java:190–196 写库时空选填项转 NULL。P2-2 MasterDataRecordPage.vue:208 已激活直接返回。P2-3 fitment/FitmentEditor.vue:148 预检前清错。
- P2-4 masterdata/application/MasterDataImportService.java:369 按持久化方式校验，400 经第 338 行直接抛出。P2-5 fitment/useFitment.ts:23–50 独立取消查询，切账套由 App.vue:220 的 key 触发卸载。
- backend/src/test/java/com/jdy/erp/DbPerTenantHttpSecurityTest.java:250、309、407、533、550、601 覆盖 V3 回填、反审删除、销售订单与 BOM 冲突、列表、空字段及错传后重试。scripts/tests/material-navigation.test.mjs:634–707 覆盖四项前端行为。

## 隔离验收

2026-12-23 PG16 双账套及 Redis，backend-test.sh 204/204（162 秒），Node 549/549（3.23 秒），均无失败、错误或跳过。首次 Node 缺依赖，在任务目录补齐 playwright-core 1.62.1 后通过。slice1 18.29 秒通过，vue-tsc 和 Vite 8.07 秒通过，有大块提示。交付扫描通过。

真实无头 Chrome 用隔离登录态实测适配总表悬浮、字典回车两次单写、物料列表响应生命周期列及摘要、重复点页签、取消撞码清错和反审核。首次脚本未展开更多菜单，修正定位后继续删除同一草稿成功。两段均无 console error 和异常 HTTP 响应，库核对物料及两类子行均已清空。临时容器、进程、构建、依赖、脚本与日志已清，四个活体 ID 不变且健康。开发、测试、环境及旧脚本处理、验收人时和 Goal 实耗未独立计量。提交 1/3，代理和 full 均未使用。

# A220 HTTP 覆盖并集只读复核

结论：PASS（覆盖合并与来源适用性）。http-01 的 5 个通过实例可承接，http-02 的 14 个通过实例补齐原 19 个实例。保留首轮 FAIL；这不是最终源码一次 19/19 重跑，也不是 TCP/浏览器/Redis session 或 A220 全包验收。

## 两轮实际证据

|轮次|实际 XML|进程/result|冻结期间输入变化|运行时间|
|---|---|---|---|---|
|http-01|19：5 PASS / 14 FAIL / 0 error / 0 skip|exit 1 / FAIL|inputChanges=[]|33.991 秒|
|http-02|14：14 PASS / 0 FAIL / 0 error / 0 skip|exit 0 / PASS|inputChanges=[]|33.271 秒|

两份 intent 的 expectedTests 分别为 19、14；freshReports 均 true，result 计数与 XML 一致。http-02 的 -Dtest 只选择 thirteenGroupsRequireReadAndOnlyTheSelectedWriteAction 与 legacyOutputsCsvHtmlPdfAndReportsUseReadWithoutAudit 两方法，原 5 项未重跑。13 个参数实例的名称 [1]–[13] 与首轮一致；两轮 PASS 名称集合交集为空、并集为 19，等于首轮完整 19 实例集合。

## 来源与原 5 项适用性

两轮 inputs.json 均 535 项：399 项 backend/src/main 生产代码/资源、133 项 backend/src/test、pom/标准 backend-test.sh/执行包装脚本 3 项。399 项生产代码和资源全部同 SHA；pom、backend-test.sh 与其余 132 个测试文件也相同。仅两项变化：

- 新 HTTP 测试类：8fe5860d62e8869671614edc512f7bf8b4aa6ff8f71dae25e4f270fb09d7f799 → a994f73785abafcff8532227e396623ccc10eb1f7e061e0a88b7b81dd39353ab。
- /tmp/a220-backend-test-runtime.py：3e73cb11e027bb3528d80e170567e14e0518e386bbf818614eabba85f5dfb215 → 3e81fb16f970e2b3d6586df140f77a5727514cf94c19713eec2b3c3b06f273f5。包装脚本属于执行输入，不能写成“所有输入完全一致”。本次实际方法选择、真实报告新鲜度/计数以及非零退出码校验由 intent/XML/result 相互验证。

只读反变换最终测试源码中的三处修正（含新增精确 UUID 错误断言），得到的完整旧文件 SHA 精确等于 http-01 输入 pin 8fe5860d...，证实没有隐藏源变更。五个承接方法逐方法内容完全一致；变更 helper invalidDraft 只被已补验的 13 组方法调用，承接五项均不调用它。setup、cleanup、HTTP dispatch/login、fixture、grant、snapshot 和其他共用 helper 未变。当前 399 项后端生产输入及最终测试类也仍与 http-02 pin 匹配。

承接方法：
- revocationIsImmediateAndSameBillNumberDoesNotCrossTenantOrRevokedAccountGrant
- sourceSelectorRequiresTargetReadCreateAndReturnsFixedProjectionWithoutSourceRead
- newlyCreatedRoleHasNoImplicitRightsAndOldAuditNeverActsAsWildcard
- realCreateAuditReverseDeleteAndLifecycleUseIndependentActions
- lockOwnershipRevocationOverrideAndNewTypeCapabilityBoundariesAreReal

修正定位保持独立业务事实：正式列表 sales-order-form-list；BillLifecycleService.voidBill→downstreamImpact 缺号返回404；三个盘点DTO改为可构造的非空分录，在真实service checkMutation抛直接ResponseStatusException，仍精确断言“单据身份必须是完整 UUID”。此前14 FAIL没有改写或删除。

## 清理与原资源

两轮 result 均 ownedHttpFixturesRemain=[]、ownedMigrationDatabasesRemain=[]、platformTableChanges=[]、originalResourcesUnchanged=true。分别直接比较 platform-before/after 的 105 个 public 表 count+完整行摘要，字典完全相同。

XML 中首轮19条、补验14条 A220_HTTP_CLEANUP 均 failures=0；首轮20个自有schema/20身份/20个MockHttpSession，补验14/14/14，schema created/removed运行关联逐个完全配对。两轮合计34个自有schema已删除、34个MockHttpSession已失效；Redis session keys=0来自明确排除SessionAutoConfiguration的测试结构，不代表真实Redis会话运输验收。平台scope/角色/用户残留另由105表摘要及测试独立断言支撑。

两份 runtime 保存的原8容器基线和11卷元信息完全一致；包装脚本 unchanged 会核 daemon、逐容器公开元信息、全部卷和容器集合，并在测试后调用，两个result均确认通过。本复核只读这些证据，没有执行 Docker/数据库命令；这说明两轮测试边界内原资源保持，不替代 root 随后的临时 PG/Redis 容器销毁证明。

证据范围限已 pin 的后端输入；这两份输入清单未包含前端，不借此单独证明前端构建/浏览器范围。完整 Spring MockMvc 的真实登录、权限 SQL、tenant路由和业务流程可按上述19实例并集采信；180注册路由、其他投影与后续真实角色脚本仍使用各自证据。

本复核只写 /tmp/a220-http-coverage-review.md，未改仓库、未重跑测试或访问服务/数据库/容器。

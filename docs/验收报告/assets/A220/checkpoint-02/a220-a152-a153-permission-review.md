# A220：A152 / A153 权限合同只读复核

结论：确认 A220 将读取与动作分权后，有 **A152 当前静态合同、两类真实后端报表测试、当前报表协议、A208 当前浏览器入口元数据**需要精确适配。**A153:902–907/949–957 属历史分支，不应改写。** 本报告仅静态审查；未执行脚本、PG、门禁、服务、DB/API 或浏览器，不宣称尚未运行的 A152/A153 通过。A220 首批 33 PASS / A151 FAIL / 8 未执行、父收尾通过事实保持。

依据：当前 docs/12 权限合同；`git diff 1f39d8c7 -- <直接相关文件>`。A219 基线至当前，后端两个 QuerySpec、前端报表定义/catalog、DataListPage/helper 已改变；本报告下列两个旧 Java 测试、A152、A153、A208 browser helper 与当前报表 guide 尚无对应 diff。根因是当前 A220 改动未同步消费者合同，不是另开旧业务能力。

## 1. A152：五处读权预期与一处动作接线

| 当前脚本位置 | 当前直接源码事实 | 最小适配 |
|---|---|---|
| `scripts/a152-material-scrap-ui-regression.mjs:75` | `MaterialScrapReportQuerySpec.java:15` 从 `production.document.audit` 改为 `.read`；真实 `ReportQueryService.java:244` 调用 spec.requiredPermission。 | 正则改为精确 `.read`，文案限定“F061 报表查询/输出读取权限”，不能称所有单据动作共用 read。 |
| 同脚本 `:105` | `MaterialScrapReportQueryIntegrationTest.java:132–138` 仍对旧 `.audit` 做 doThrow/verify，当前产品查询 `.read`。当前 A152 这条仍能匹配旧测试，但真实测试不会按其预期拒绝。 | **先同步真实 Java 测试的两处 mock/verify 到 `.read`**，再同步本条正则；保留真实 FORBIDDEN 异常、验证调用及导出目录清空检查。不能仅改静态正则。 |
| 同脚本 `:202` | `DataListPage.vue:699` 的旧 audit map 仍存在，所以此条目前不一定失败；但实际新授权来自 `documentPermissionTypeByListKey:710–746`、读权 `:753–759`、审核/录单 `:804–811`、反审/删除 `:873–891`。 | 旧 audit map 可继续验证其准确组码，但不能再把它当所有列表动作的授权证明。补/改为有界检查：material-scrap-form-list→materialScrap；hasListDocumentAction 调真实 session.hasPermission 的统一 helper；read/create/audit/reverse/delete 计算分别接对应动作，仍与原状态/持锁/能力条件相交。**不要把 map 的 `.audit` 改 `.read`。** |
| 同脚本 `:248` | `frontend/src/modules/reports/materialScrapReport.ts:13` 已 `.read`。 | 精确改为 `.read`；entryId、reportKey、单位分组、数量 totals、无金额/成本检查不变。 |
| 同脚本 `:257,259` | `frontend/src/modules/catalog.ts:84,91` 材料报废单和统计入口均已 `.read`。 | 两处只换权限字符串及相应文案；真实 form/report、dirty、queryable、唯一发布及退役入口排除全部保留。 |

统一 helper 的实际语义在 `frontend/src/app/documentPermissions.ts:18,43–49`：materialScrap 归 production.document；未知拒绝，先需 R，读只需 R，写再需该动作码。若静态脚本要覆盖这层，可新增该**一个现有源文件**作为输入，检查映射/读依赖与真实调用接线；不复制权限算法、造新测试框架或从产品实现生成预期。

材料报废 composable 的既有 A220 改动 `useMaterialScrapDocument.ts:155–190` 已分别使用 read/create/audit/reverse/delete；审核依 draftActionable 而非 editable，故不要求 C；stockIn 使用 A、reverseStockIn 使用 V。这是本条适配的业务依据，不允许把审核回改为 C 或恢复 audit 通配。

**保留 A152 所有非权限检查**：已审事实过滤、来源/数量/单位、币种排除、tenant 同单号隔离、20+1 分页、CSV 同谓词/临时文件清理、隔离 PG 销毁、保存/审核/风险确认、共享 busy/dirty、换账套/换单/卸载、锁与下推补偿、专用表格/列功能、registry/import graph、退役入口均不删不降。当前没有证据支持为本次权限适配修改这些业务预期；未执行，亦不保证它们全部运行通过。

## 2. 两类真实报表测试与当前 guide

- **材料报废真实 PG 类**：`backend/src/test/java/com/jdy/erp/production/application/MaterialScrapReportQueryIntegrationTest.java:133,138` 两个精确字符串 `.audit`→`.read`，原因见上。禁止去掉 doThrow、assertThatThrownBy 或 verify 以通过。产品 `ReportQueryService.java:244` 已先按 spec 权限校验，业务 SQL/CSV/tenant 不应改。
- **销售真实 PG 类同类冲突存在**：`backend/src/test/java/com/jdy/erp/sales/application/SalesReportQueryIntegrationTest.java:107–113` 的同一测试要求销售明细/汇总/跟踪三个 spec.requiredPermission 都等于 `sales.order.audit`；产品 `SalesReportQuerySpec.java:21` 已 `.read`。仅将该固定预期改 `.read`，三个 registry 身份与后续符号、金额、单位、精度、来源/退货计算保持。该类未发现同类 audit 的 doThrow/verify 配置。
- **当前协议（非历史报告）**：`docs/guides/report-query-protocol.md:20–22,28` 的销售三个报表→`sales.order.read`，材料报废统计→`production.document.read`，恰好四行。表事实范围/分币种/纯数量/无跨单位合计不变。库存 `inventory.stock.view`、应收应付 `finance.report.view` 及编号管理码不动。

两类 Java 修改后需要由 root 按既有受控方式执行对应真实 PG 测试，保存实际结果；不能拿 A152 文本匹配或先前未含该类的 24 项报表测试替代。是否与已有计划同批由 root 冻结，不在此启动或扩大门禁范围。

## 3. A153 必须区分当前与历史

### 不改历史函数

`scripts/a153-6e-closure-regression.mjs:21–1192` 整体为 `runHistoricalClosure()`。发现的 catalog 权限常量 `:902–907` 与协议权限表 `:949–957` 均在其中；底部 `:1586–1587` 仅 `--historical` 执行它，标准入口执行 `runCurrentClosure()`。manifest 登记的是不带该参数的脚本路径。

因此，不能据 grep 的历史 audit 字符串预断标准 A153 会因此 FAIL；不建议改这九处，也不重跑历史模式或修改历史报告/截图/结果。当前 guide 变化不意味着应把历史合同“刷成当前”。

### 应改当前 helper 五处元数据

当前标准 A153 `:1301` 调 `runCurrentBrowser`，在 `:1567–1584` 校验并发布 A208 新 bundle。直接 helper `scripts/helpers/a208-current-browser.mjs:11–24` 的 **A208_ENTRIES** 仍保留五个旧码：

- `:12–14` sales-detail / sales-summary / sales-order-tracking → `sales.order.read`；
- `:16–17` material-scrap-form / material-scrap-summary → `production.document.read`。

这些字段在 helper `:753` 进入当前 `evidence.catalog.expectedEntries`，并随 entry 生成路由记录；它们不应继续声称审核权限。该陈旧元数据未必单独导致 HTTP/UI 失败，但会使当前产物对权限归属的描述不实。只改五个固定独立预期，不能从实际 catalog 反读生成“正确答案”；A153 历史函数保持不变。

当前 low fixture `helpers/a208-current-fixture.mjs:492–496` 精确空权限，仍应保持空；不要通过给它增加 read 来适配。helper `:638–654` 原 admin 200、low 403、anonymous 401 的 50 API 查询/导出/详情边界仍有效，22 路由、28 报表、24 浏览器拒绝、tenant、CSV、截图/发布、故障注入和清理全部保留。此入口的 admin/空角色覆盖不等同于新 R-only/RA/RC 行为矩阵；后者沿 A220 已有真实岗位及直接合同归属，不能夸大 A153 覆盖。

## 4. 建议冻结的最小修订集合与后续

由 root 独占适配这五个当前文件：

1. `scripts/a152-material-scrap-ui-regression.mjs`：五个读权预期与列表动作真实 helper 接线；
2. `backend/src/test/java/com/jdy/erp/production/application/MaterialScrapReportQueryIntegrationTest.java`：两处；
3. `backend/src/test/java/com/jdy/erp/sales/application/SalesReportQueryIntegrationTest.java`：一处；
4. `docs/guides/report-query-protocol.md`：四行；
5. `scripts/helpers/a208-current-browser.mjs`：五处。

**无需修改 A153 本体、产品权限实现或历史证据。** A151 属 root 当前独立窄修，未在此扩审。A152 新增读取 helper 的路径属于其现有静态合同输入，不是产品改动。

静态 review 冻结上述 diff 后，由 root 执行已计划的 A151 与八个未执行入口补批（A152/A153 在其中）及两类直接 PG 验证。每项只根据真实结果记账；首批 FAIL/未执行保持，不改分母、不据本报告预记后续 PASS。无需新的业务决定或开工审批。

## 5. 本次读取指纹

根目录 `/Users/linzhenyue/Projects/JDY 推理补完`。以下为本报告观察时的文件 SHA256，root 后续窄修会正常改变对应源码。

- `scripts/a152-material-scrap-ui-regression.mjs`：`3d938a539e09207047ea9a6546c475390270b4650fa280595aa56a682abeb566`
- `scripts/a153-6e-closure-regression.mjs`：`e456263d2aa157806bfd73af2273d946dd8265b162515833492b624f65347580`
- `scripts/helpers/a208-current-browser.mjs`：`c66c783e216784bafacefc032655b3fe447653f3606ea70bbddc87a0960e5180`
- `backend/src/test/java/com/jdy/erp/production/application/MaterialScrapReportQueryIntegrationTest.java`：`da6bc878678584c30ced5f00e744ad7cd8af552d13ea4ae60ecbeec9f5c98bfd`
- `backend/src/test/java/com/jdy/erp/sales/application/SalesReportQueryIntegrationTest.java`：`f69d383c3dcc8c5b4fa39c34c6a4908317f7c784a9eb367a281d8f92a871d00c`
- `docs/guides/report-query-protocol.md`：`acf209c1d05d4d3f4db9b489dbb2a25cb9accf03c22b8fbea7fcb5abbf47618e`
- `frontend/src/components/DataListPage.vue`：`76c361841e90b996ce701a45f89e766abbba6508e72a310dc44807168da361da`
- `frontend/src/app/documentPermissions.ts`：`3e62967abe6975b504472512950b7629f37c5e6572683addb8d3156b8c3e5414`
- `backend/src/main/java/com/jdy/erp/production/application/MaterialScrapReportQuerySpec.java`：`ab9f6a5781f1509f13f8f6dee401f102898ba926d987c31eb9612f1de2a2de35`
- `backend/src/main/java/com/jdy/erp/sales/application/SalesReportQuerySpec.java`：`0814db0889b433594da8d2c3f77f47405d0602848f12506dd7a9ff75cbd2891d`

## 6. Root 已落地窄 diff 的最终静态复核（后续记录）

**静态 review 通过，当前这组适配无剩余 P1/P2；不等于任何新门禁 PASS。** 本节以 root 落地后的实际工作区 diff 为准，承接并关闭上文建议中已实施部分；上文“尚无对应 diff”描述的是首轮观察，不是此刻状态。

- A152：五处读权字符串准确；原列表单一 audit 映射检查换为三个真实接线检查（类型映射、session callback 的统一 helper、create 优先）。新增两条净断言，没有删除数量、来源、tenant、生命周期、并发/dirty、锁、图表列、CSV、隔离 PG 清理等非权限检查。此次三条属于静态接线证明；完整 R/C/A/V/D 行为仍由已有 A220 直接/真实岗位合同承担，不将 A152 文本检查夸大为运行时矩阵。
- 两类 Java：实际 diff 仅材料报废两字符串、销售一字符串，均精确改 read。doThrow/403/verify、销售三个 spec 同一性及全部业务事实、清理均原样保留。应继续真实执行这两类，不能仅凭静态匹配关闭。
- 当前 guide：恰好四行权限更新，事实来源/数量与金额/其他域权限不变。
- A208 browser helper：恰好五个 A208_ENTRIES 权限字符串更新，source/oracle、50 API/24浏览器权限、22图/28报表、空角色、故障注入、清理/发布未改。`a153-6e-closure-regression.mjs` 工作区 diff 为空，其历史函数及原证据未改。
- Root 补充的 `scripts/a149-sales-report-regression.mjs:45,123–125` 两处当前 Spec/catalog 静态合同同属本次直接产品 diff：仅 audit→read 及文案，原销售 signed/退货/单位/币种/金额精度和其它断言不变。它位于既定后续 02 批，不给本轮首批新增 PASS，也无需为本次 review 提前单跑。

### 首批已过 33 项适用性

根据 `/tmp/a220-main-next-gates.json` 的既定首批顺序，前 33 项至 A148；root 已给实际 33 PASS/A151 FAIL 终态，本审查没有重读或轮询 runner。对这 33 个入口逐文件做了只读静态引用查询：没有命中本次改动的 A208 browser helper、报表 guide、两类 Java 测试、A149/A152/A151 脚本目标；`git diff --name-only -- <这33项>` 为空。最邻近 A148 的输入列表在其 `:29–41`，含库存专用 PG 类及未改变的共享产品/registry/catalog，不读此次两个 PG 类或报表 guide；其库存权限仍 inventory.stock.view。

本次窄修没有产品、shared auth、runner/guard 或这 33 个入口执行逻辑变化，未发现必须重跑这些已过项的实际语义依赖。**旧结果只保留为原来源下的通过，并附此适用性核对；不能说原整个输入 hash 与当前相同。** 两类 Java 测试、helper 与脚本的改动会改变新运行输入指纹，按既有来源/运行指纹合同重新冻结和校验；不能绕过来源守卫。计划仍为补失败 A151+未执行八项、既定后续批次，以及对应两类真实 PG 直接验证。A151 自身的详细动态路由合同由 root 当前独立 review 负责，本节不重复扩审。

### 最终观察 pins

- `scripts/a149-sales-report-regression.mjs`：`08a895f5004bc4267262ae0c58701276bffc83cee73f5cfda2652be5c2fa8b2b`
- `scripts/a152-material-scrap-ui-regression.mjs`：`3d938a539e09207047ea9a6546c475390270b4650fa280595aa56a682abeb566`
- `scripts/a153-6e-closure-regression.mjs`：`e456263d2aa157806bfd73af2273d946dd8265b162515833492b624f65347580`
- `scripts/helpers/a208-current-browser.mjs`：`c66c783e216784bafacefc032655b3fe447653f3606ea70bbddc87a0960e5180`
- `backend/src/test/java/com/jdy/erp/production/application/MaterialScrapReportQueryIntegrationTest.java`：`da6bc878678584c30ced5f00e744ad7cd8af552d13ea4ae60ecbeec9f5c98bfd`
- `backend/src/test/java/com/jdy/erp/sales/application/SalesReportQueryIntegrationTest.java`：`f69d383c3dcc8c5b4fa39c34c6a4908317f7c784a9eb367a281d8f92a871d00c`
- `docs/guides/report-query-protocol.md`：`acf209c1d05d4d3f4db9b489dbb2a25cb9accf03c22b8fbea7fcb5abbf47618e`

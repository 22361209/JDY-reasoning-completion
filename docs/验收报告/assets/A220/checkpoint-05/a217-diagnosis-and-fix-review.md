# A220 plan07 A217 失败根因、最小修复及承接适用性

结论：已证为当前 A220 新来源投影漏字段引入的回归，属于当前 diff 必要修复；不是既有 A217 断言失效，也不是权限不足、数量算法或环境故障。root 实际两文件窄修静态 review PASS、0 发现；一次直接单测公开回执 5/5 PASS。真实 A217 补验尚未发生，旧 FAIL 保留。

## 本次失败精确绑定

- 父 runId `54f527e6123248b59787db6ec8baaea4`，plan07，HEAD `4030eeec3a5e56f8f2e6e252bb3c4bbaa907994d`。
- `verification/a220/remaining-v7-batch-05b/parent-result.json` SHA `1915912f22772a83d359f76b521c31c4bd43e3731db9a88bf9a156de97dc8f9a`；`closure-review.json` SHA `8e2ffc150e3e0b306d24b8e287aa59784564028495e463a7b98581985250f64a`。5 PASS / A217 FAIL / A218 未执行，十项父闭合 true、safe true/allPassed false、父/canonical 消失、来源保持。
- 唯一对应子结果 `verification/a217/31f89390f01f9df6/result.json`，SHA `92d8665458ffbc23a1991fc95433e431db919ef5cdc3b00e1f3088c220f97784`。子开始 06:49:28.396Z、结束 06:51:26.533Z，完整落在父 entry 06:49:27.000Z–06:51:31.442Z；父 stdout JSON 与此子结果的最终摘要完全一致，status1、9断言、2图。
- 固定 `verification/a217-partial-completion-material-return-regression.json` 已恢复为 10/05 的旧 PASS，不是当前子结果，本审查未以它充当当前结果。
- 根因安全投影 `verification/a220/remaining-v7-batch-05b/a217-failure-projection-safe.json` SHA `4b6bda3cae40cda70c4225adc88bc80661ffd1e4e84464477a618bb6574a1197`，精确绑定父 runId 和上述 child SHA。root 从私有恢复证据抽取；本审查仅阅读此公开最小投影，未读敏感原文件。

安全投影与公开结果共同确认：phase=`remaining-completion-ui`，AssertionError 为 `NaN !== 6`；两次 `/api/lists/product-in-task-source-selector` 查询均 status200、total1，taskQty10/issuedSets8/completedQty4/completableQty4，`hasOwn(remainingProductQty)=false`。投影中的 null 是安全表示缺字段，不能误读成响应真实返回 null。

## 根因调用链与归属

1. `scripts/a217-partial-completion-material-return-regression.mjs:859–873` 的产品入库候选场景，在 865–866 行验证一行和本任务，在 867 行依次断言 10/8/4/4/**6**。缺少 remainingProductQty 时 `Number(undefined)` 得 NaN，精确产生本次 `NaN !== 6`。之后的候选页面截图、任务详情剩余量6、关闭/反关闭/退料反审场景均未执行；不能由前9项通过推出后3项通过。
2. `SourceSelectorListQueryAdapter.java:741–790` 的原 SQL 仍正确计算 `GREATEST(t.qty - t.completed_qty, 0)` 为 remainingProductQty（759），将“任务尚未完成量”与 completableQty（760，净领可支持的可完工量）分开；sourceFields 790 行仍声明该字段。
3. A220 新增 `DocumentSourceProjection` 的 product-in purpose（45–47 行）漏列 remainingProductQty。adapter 36、58–60、101–109 行新建字段交集并仅 SELECT 投影字段，因而 SQL 内层虽计算6，外层查询不返回此键。
4. 该投影类及 adapter 收窄调用链由 A220 提交 `fd985f8270a1ae8fe774234345fb16f74ceaebdd` 引入；此前 adapter 为 `sourceSpec` + `SELECT *`。A217 脚本最后改动仍是 A217 提交 `8b9de2bddaa459e70e08dc0af091d97d7c1ff1f2`，本次未改。
5. 查询成功且四个其余事实正确，前置已完成期初100/领料10/完工4/退料2并重开读取，支持排除“角色被拒绝”或本场景数量/数据漂移作为这次具体失败原因。缺字段是新固定投影与已有业务合同不一致，不能删除旧断言造通过。

当前 A220 文档目标明确要求必要来源投影并保持来源真实性及剩余量；补回这个由已准许 taskQty/completedQty 可得的必要数量字段不授予完整源单读取，不扩权限组或业务能力。此修复在 root 既有共享策略/来源投影责任范围内，无需另拆范围外产品任务。

## root 实际两文件改动审查

- `backend/src/main/java/com/jdy/erp/shared/application/DocumentSourceProjection.java`：仅在 `product-in-task-source-selector` 的原 Set 中添加 `remainingProductQty`；新 SHA `282d6e7e31908ec6369408c218d261c1ada4b56c95649939e02186459d55aaf3`，修前 SHA `318585b1b38066da9c23f6e9674dac81a5f7061528c53fc1e2300a72fb7e9adf`。
- `backend/src/test/java/com/jdy/erp/shared/application/DocumentSourceProjectionTest.java`：仅新增 `productInKeepsRemainingProductsDistinctFromMaterialLimitedCompletion`；新 SHA `7f76f794fbe83597f0dad80b53d93171c19f98111e35b1c86f053e94ce405ad3`。独立输入 task10.0001/completed4.0000/issued8.0000/remaining6.0001/completable4.0000，以精确 entry 对比保持 BigDecimal 值/精度及两种剩余量区别；ownerName/requiredQty/issuedQty/privateExtraField 不进入输出，输入9键保持，material-issue-preview-document 不因新字段扩大。
- A217 脚本 SHA 仍为 `774318384eefd5038f0297fcf0ee5d121eb784c4821a18d5e0071c22f96f7ffb`，断言未变。没有放松其他用途 whitelist、改 SQL 数量公式、鉴权/角色、旧迁移或清理。
- 追加字段同时进入本 purpose 的现有可查询字段集，按原机制可参与该 purpose 的合法排序/筛选；不会放开其他 purpose 或 export。既有 R+C 依赖、无R/仅R/仅audit拒绝、禁止整表导出和不能借目标录单权读完整源单等合同保持。

单测公开回执 `verification/a220/product-in-projection-unit-01/result.json` SHA `50aac70757a29a145dddec800c8d0dd819b1868976ed9fb4e6f0363f0017168e`：`DocumentSourceProjectionTest` 5 tests/0 failures/0 errors/0 skipped，exit0，6.249秒，freshReport true，inputChanges空。本审查没有重跑测试。

## 88 个已过入口的适用性

按 plan07 原82 + 05a2 A151 1 + 05b 前5，当前88个不同正式入口。此次仅 product-in purpose 多返回一个字段；所有其他 purpose、route、数量/过账、权限判定与前端代码保持。对88个脚本及其本地 scripts 导入链做窄范围 selector literal 扫描，仅两项命中：

| 已过入口 | 与追加字段的实际关系 | 承接判断 |
| --- | --- | --- |
| `a167-production-multi-model-chain-regression.mjs` | 280–283 行真实读该 selector，只取 billNo/productId/completableQty 并断言可完工2；315–324 行使用这些既有字段建入库草稿，没有整行精确键集或 remainingProductQty 缺省断言。 | 是88项中查明的真实后端同-purpose消费者；新响应增一键，但其已验字段和规则均不变，原业务 PASS 可带来源适用性说明承接，不因这个追加字段重跑整链。新字段正确性由新增直接合同与 A217 补验负责。 |
| `a188-production-line-remark-regression.mjs` | 571–579 行浏览器路由 fulfill 自有 selector row；316–334 行 fixture 已含 remainingProductQty5，UI 814–835 行验行备注快照。 | 后端新投影不参与它的该响应；原前端合同 PASS 可承接，但不得把它说成新后端投影实测。 |

其余86个入口在本次限定静态扫描中没有该 selector literal 或剩余/可完工字段消费命中；这不是声称穷尽浏览器内部间接请求。行为适用性的根本依据是改动仅对单一 purpose 增一字段、旧输出值和权限/算法不变，且产品入库现有前端只消费原 completableQty/其他原字段（ProductInForm.vue:192–204、287–306）。无理由重跑无变化的其他领域。

所有88项仍是旧源码运行证据的逐项承接，**不能称新整体源码/运行身份已重新执行过**。后续构建/运行来源应由 root 依既定流程刷新绑定；最终全量门禁责任仍保留。

## 保持的断言与下一最小验收

保持 A217 现有 10/8/4/4/6 候选断言、任务详情未完成6、页面可完工4与任务未完成6的语义区别；并继续完整执行尚未到达的关闭后409、反关闭后反审、库存/净领/完工守恒、EXACT来源流水、失败审计、只读事实不入payload、完整行/编号/身份/账套闭合。不得把字段6改成4、删字段检查、在脚本补默认值或放宽 HTTP/业务断言。

当前失败已安全收束：child unknownWrite/recoveryFailed false、clientsClosed true、sourcePinsUnchanged true；唯一自有文档锁释放，业务/身份/自有账套删除完成且 errors空，父十闭合通过，无额外业务恢复理由。保留本次父/子/安全投影 FAIL 及 A218未执行。现88/97、剩9为 A217、A218、life2、print2、system3；新源码和环境绑定完成后，按标准 selected 单独补 A217，再续未执行差集，不重复前5或旧88。此处只提出所需验收，未执行或预判 A217 新结果。

本报告由只读相关源码/具体 run 公开证据、窄 Git 来源差异和 root 已保存的最小安全投影形成；未读取私有恢复/凭据/原始日志、未运行 suite/tests/DB/API/服务，未修改仓库，仅写本 `/tmp` 报告。

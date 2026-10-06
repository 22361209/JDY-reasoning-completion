# A220 plan05 / 04 库存批次只读增量证据审查

结论：PASS_WITH_SCOPE_LIMITS。正式父 run `da76343aefdd4974a5b235781faf4379` 的 13 个 entry 可按本报告真实范围承接。A211/A214/A215 本轮独立结果、13 张 PNG/DOM 以及 A211 三份 CSV 已精确绑定；未发现阻断按既有安全闭合继续 05 的问题。不能把 mock 合同、截断输出或固定旧文件扩写为真实后端/本轮完整结果。

只读审查既成安全父回执、相关源码、独立安全结果与图；未执行 API、SQL、门禁、浏览器或进程操作，未读取 private 原设置、恢复、归属、凭据或原始日志，未改仓库。其余十项另由只读子审补充实际范围，本报告及重点三项绑定由本审直接核验。唯一写入为本报告。

## 正式父运行

- 标准 area:inventory 精确 13 个 --only，continueOnFailure=false；13/13，bad/skipped/unexecuted=0；13 条 raw child 与正式 status 全 0 且一致。结论来自正式父终态，不预支子诊断。
- wrapper：2026-10-06 05:43:51.562807Z–06:00:50.586549Z，1019.023218 秒，exit 0。正式父 05:43:52.771Z–06:00:49.688Z。旧 latest 执行前不存在，新 latest 与归档 parent-result 同 SHA。
- plan05 SHA256 `487e576c34d243355e2dcb19ff51322dbc4e9c9b78be707272696924377cbd2f`，HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`。completion/closure 证明 1041 冻结来源保持；本审另核 13 源 SHA 等于 plan 且均在 manifest inventory。
- 十项 closure 全 true：preflight/postflight/auxiliaryFixtures/processOwnership/dockerLeaseClosure/executionIntegrity/suiteLock/suiteIdentity/secretScan/perEntryOriginalState；各 sharedStateInvariantError=null，parentPIDAbsent/canonicalLockAbsent=true。全批 1104 Docker intent 全 completed，pending/aborted=0。
- runtime-after：四 HTTP=200、原 8 容器/11 卷/listeners/fingerprint 保持。actualWorkingTreeCleanVerified=true；strictCleanOptionEnabled=false 是 selected 模式，不是脏树。suite 身份 retainedDisabled/reusableTombstone=true，closed/runtimeAccessCleaned=true；forcedRedisSessionCount=9 是收尾删除量，不是残留。
- 仅承接本批区域 entry；不运行 full、不改额度、不等同 A220 主包或原 18 包完成，不覆盖旧失败/反推旧根因。

| 父证据（目录 verification/a220/remaining-batch-04/） | SHA256 |
| --- | --- |
| `intent.json` | `c96f1c14d72f9e062a8ae11a8327a88bce5934431cf83bd61caeab778d1d88c8` |
| `terminal.json` | `64f59b0ee8493653e96b4c6a4e7afbc7a2ae26d4b952c9d5d83bbf68220e3d8e` |
| `runner-completion.json` | `045c26f02789b338fa34b2ea462273fed01ae53958038877afc76d1e134eeebb` |
| `parent-result.json` | `cf36853a71893dd489e1e36a5d1e779f1d457fd6b469a3770fc5a29da1e425ff` |
| `closure-review.json` | `ed35ff5145fd5259772b5a46b14e2d6cbcbcedaa74d0441397592d3cbd0fe715` |
| `runtime-after-safe.json` | `f5d8491c34f52c971dc73209046eee9901cad8f2426b2e2adee5fdd3d21ab059` |

## 重点子结果精确归属

A211 当前 `process.stdout.write(JSON.stringify(result,null,2)+换行)`；本轮独立 result 同格式末 4000 字符与父 stdoutTail 逐字相等，父后缀仍不是完整 JSON。A214/A215 当前 console 的 ok/assertion-count/screenshots/cleanup-summary/resultPath/durableResultPath 投影加换行与父完整 stdout 逐字相等。三份独立 result 的 startedAt、endedAt/generatedAt 均在正式 entry 内。

初次核验时，三份独立 result 及 PNG/CSV 文件 mtime 均位于本轮对应 entry；PNG/DOM 的 capturedAt、token、SHA 与独立 result 一致。报告落盘前再核时，这些证据文件 mtime 已变至 06:06:45–46Z，而全部字节 SHA 保持。故不以当前 mtime 冒充原生成时间；本轮绑定依据初读时间、内嵌 run/token/capturedAt、正式 console/tail 和固定 SHA 共同成立。后续保护/恢复可能触及 mtime，此处只记录观察，不自行断言具体操作根因。

| Entry | 独立 result 路径 | SHA256 | 子结果起止 UTC | 正式 entry 起止 UTC |
| --- | --- | --- | --- | --- |
| A211 | `verification/a211/0041353018201dbe/result.json` | `90a1b175a0d956832d71af10f53ba7f7a0ae4d404eadd3bd16154af30fdf14a4` | 2026-10-06T05:50:20.795Z–2026-10-06T05:52:09.054Z | 2026-10-06T05:50:19.475Z–2026-10-06T05:52:16.668Z |
| A214 | `verification/a214/138b6a127a8da9a1/result.json` | `0d73916691ccd67d70b2505f5a0bb4ecd7958784423b634086b8efa2bf2f752a` | 2026-10-06T05:52:18.745Z–2026-10-06T05:56:48.996Z | 2026-10-06T05:52:16.949Z–2026-10-06T05:56:59.738Z |
| A215 | `verification/a215/67c47334145b765b/result.json` | `66fa96496eacd388750ae2fc692e56f3ecdae71879c59786d372cf952e5d2b95` | 2026-10-06T05:57:01.905Z–2026-10-06T06:00:18.169Z | 2026-10-06T05:57:00.015Z–2026-10-06T06:00:25.520Z |

父 stdout SHA256：A211 `46f130e9038c0953e007471d79d878f5b1055d1c6c1650e729278bdac46d9a16`（4000 字符）；A214 `87cbee02d25882dcb42d95e602f1037755360f3a8c3885759385195095957b42`（654 字符）；A215 `2dc2130f4febf90c1f4fdb5c53b1bdb3d73553e9d31886b84923f57fb3707c43`（586 字符）。

固定旧结果明确排除：
- `verification/a211-product-master-usability-regression.json`：旧 token `043476d6d266cf7b`，startedAt=2026-10-04T05:11:14.718Z，SHA256 `abc588ee9c6dec29e4d3b6217b41fe881d449f00bc14e1f13320f80bf870b165`。
- `verification/a214-opening-activation-regression.json`：旧 token `9aaf7e45e7f645a0`，startedAt=2026-10-04T13:29:33.838Z，SHA256 `92d2e6a6f6ca598f537d6acd683015f20efbc2b458ce772ce3b092d8ddafe225`。
- `verification/a215-stock-count-baseline-regression.json`：旧 token `2b00bc53e3b4083e`，startedAt=2026-10-04T21:22:19.931Z，SHA256 `b4ef505ee51a98a3dd2da3628ac7d0f4a9e6ae29c5925bcd23694cbf701b0c3d`。

## A211 产品基础资料

本轮 A211-0041353018201dbe 有 21 条成功断言，ok/cleanup/businessRemoved/roleRemoved=true，cleanupFailures=[]、unknownOutcome=false、recovery.failed=false；父 120 Docker invocation 全 completed。成功清理路径要求请求收敛/登出/fence CLOSED0 后精确 business CAS，再清理自有身份与角色；只移除本 run UUID/code 夹具，不倒退共享序列。清理结论据既成结果及源码成功路径，不冒充本审实时查询 DB。

真实 UI/API/数据库链：三项参考价 0.123456 与 999999999999.999999 精确字符串 POST/PATCH/列表/数据库/刷新重开；默认供应商 selector 维护不覆盖大价；旧 version 409、引用身份保护、精度/整数边界/指数拒绝、低权 403 且原行不变；旧 JSON number 1e-6 兼容后恢复大价。旧阈值从详情/列偏好退役，历史兼容行及已审采购/BOM历史和未授权关联保持。

真实按仓预警：显式选仓，available=50、阈值20无预警，改100后差量50；另仓/其他tenant摘要保持。只读角色 GET 可查看、PUT/DELETE 403；只读图的“保存”虽蓝色，对应 DOM 明确 disabled，输入/编辑/删除也 disabled，不能仅凭颜色误判可写。

七图逐张查看，确为本轮代码/价格、已保存按仓阈值/预警行、只读设置、1009条列表与列设置。价格详情中的车间可选资料/附件仍有加载提示，只承接已断言目标，不称附件或全部selector/整页功能已加载验收。旧产品 dialog 未单独挂载也是公开限制。

三个下载 CSV 实际 SHA 均匹配。独立只读解析确认 UTF-8 BOM/29列，all=1009行、empty=0行、filtered-sorted=1005行，每行列数一致。独立结果另记录前导零、公式控制符、逗号/引号/换行、六位大价及筛选排序忽略分页断言；不称各种电子表格软件自动解析均已验证。

## A214 期初与正式启用

本轮 A214-138b6a127a8da9a1：15 条成功断言、3 图，子业务耗时270.251秒；ok/businessComplete/clientsClosed=true，unknownWrite/recoveryFailed=false。main-complete/isolation-complete/final protectedChecks 全equal=true。isolation/main两个自有schema cleanup 均 loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved=true、errors=[]；原public日志完整行保持，精确移除两条已确认本轮失败审计，不是宽泛清日志。父408 invocation全completed。

实际覆盖 public 初始化true/false拒绝及原事实保护；expectedAccountSetId错配/缺失的期初/启用400或409；A自有OPEN期初100→页面正式启用→正式出库20，旧OPEN页仅改备注仍409，余额80及期初/流水/version保持；直接PUT和两种初始化不能绕过，重复启用幂等。B同编码隔离账套仍OPEN，WAREHOUSE无系统管理入口但沿期初权限读取，首笔正式库存审核原子封存FIRST_FORMAL_STOCK，A事实保持。

本轮实际复验A184/A166 OPEN交互：两未保存行稳定键、连续输入焦点、Tab/删除、零服务器写入。它归A214，不能说本批A184自己执行了OPEN分支。

三图可见期初开放100、手动启用锁定时间、旧页转锁定且备注保存拒绝。精确锁竞争、失败过账回滚、历史零量/反向/预占、TEST排除及实际迁移保持，仍归声明的后端integration，15条UI脚本不能替代。

## A215 盘点基准

本轮 A215-67c47334145b765b：23 条成功断言记录、3图，子业务耗时196.264秒；ok/businessComplete/sourcePinsUnchanged/clientsClosed=true，unknownWrite/recoveryFailed=false。business-complete/final protectedChecks全equal=true；main cleanup释放本run单据锁1个，loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved=true、errors=[]；父295 invocation全completed。

自有四物料由真实期初API各建100。盘点保存100/95后正式出10，备注保存保留基准100/差-5，审核409无半写；未保存备注阻止重盘，预览只读不增版本；真实UI重盘新基准90/实盘85，Count审核只生正确来源草稿不动账，Loss审核精确扣5至85。另有来源生成后库存变化拒绝、数量/商品/行/缺行篡改拒绝、FINANCE403、混合Gain/Loss各自源键、已有子单阻止反审/重盘。五笔过账按原header/line/流水ID精确反向，反向关联原流水、四物料回100且保留历史；数量虽回原值、版本变化仍阻旧源重审。

逐图可见旧基准100/实盘95/差-5与库存已变提示；重盘弹窗现库存90、新实盘输入为空；来源盘亏数量5固定且基准变化阻止审核。完整并发、历史ABSENT/UNKNOWN、预占及原子回滚矩阵仍归targeted integration，23条不外推为全矩阵。

## 本轮 artifact 哈希

下列实际 SHA 全等于独立 result 声明，token/capturedAt均归本轮。13张PNG均已逐图看；A211只读图实际1925×1080，其余12张1920×1080，不把full-page宽度都说成viewport1920。mtime变化口径见前文。

| Artifact（相对仓库） | 实际 SHA256 | DOM SHA256（PNG才有） |
| --- | --- | --- |
| `verification/a211/0041353018201dbe/create-reference-price-boundary.png` | `a862acb43a3a5a7109538a0f2e922a4c6a841b257140cce416acef8dc84dd243` | `7365de43fe3105c8f4f52df141fa6cfe077171bc5d6d99243a379b4abf994b92` |
| `verification/a211/0041353018201dbe/reference-prices-six-decimals.png` | `f96013b470f0099e9debd4064b494682c20ffb13257313cd0aee0ef5cde02162` | `cf0c90e9d52122aa5a963b6b1f75e7dfb06eab8e96047d11427950657ec870f0` |
| `verification/a211/0041353018201dbe/reference-prices-boundary.png` | `255edbe89b14141c092e69b408f49af16951717f7221b17698ca046018101c62` | `66d6f17d46a4d51297d3e1ee6bc78416fa8b81426196cb209ab262b301185058` |
| `verification/a211/0041353018201dbe/warehouse-alert-settings.png` | `7cb48565b3ba0ee25fb5b70b4a474f1922463c16fca088c349136f689f22bf04` | `904597efaebb587ac8937efb75d20e4940fc38d6e89d8763ef89ec99db4e99f8` |
| `verification/a211/0041353018201dbe/warehouse-alert-result.png` | `e33cb7c228b1ce0681ebfda54205a54c7ff5a29b0b919b52c00eeceed04c991d` | `69357c85c6944d99c7786b3a1564a3d4a90f420083e1f9a5c135e2e256184d7e` |
| `verification/a211/0041353018201dbe/warehouse-alert-readonly.png` | `5fe25e390f6df34970aebc831e9228bc55f8315bf36becba0302d2e4cb111a43` | `fd8fcc1b1ce785715bad9f3493fcf02833c73b230587fb4e5b50717e4ae18628` |
| `verification/a211/0041353018201dbe/products-filtered-all.csv` | `d0fa03c7ba9c69e96d0b538cc5e7960d23abfed5d13d5bcaee9b4731c101023f` | — |
| `verification/a211/0041353018201dbe/product-columns-and-csv.png` | `1e4799925695d26872484854cb10a71f2ebdb2f3d494b7a6ed60bc9c76d45ef5` | `6c95d73f961800523cd301b2e6ccf29069446d3c356b8679fc5ab6a2ebab9639` |
| `verification/a211/0041353018201dbe/products-empty.csv` | `371920ad79fecde65d085b7179d94e994c71142560e7929a3326a51dfd204b30` | — |
| `verification/a211/0041353018201dbe/products-filtered-sorted.csv` | `a83699c2a66bb0da636234fb8a056ceff307c21c4cb4686f3e207828f91251cc` | — |
| `verification/a214/138b6a127a8da9a1/opening-open-100.png` | `275354989a30270b6ad808a4f12e8062089f8d0f688faed04133ff3c7e11c554` | `ec8a1957d8d631a810acb2ae67ae9c89d1eec54a77c3f91c5450e14580cd068b` |
| `verification/a214/138b6a127a8da9a1/account-manual-locked.png` | `2bf5093ac92baeee90bf0db692c175573b78d9baf26129e6c4b4cf21c24390dc` | `e41703657f8bde044caa98e5e4fb1efdcaadaa514bb99ed8eb19fe73548f7c56` |
| `verification/a214/138b6a127a8da9a1/stale-opening-remark-rejected.png` | `9d99a07faf7835377a9af5b1d3bab6ab18fb12c18c306420894973410c99e72f` | `682ea567d8ebdd0ceb5a12832236cafa23eef3ceb7c6c6fc6b11ec313905bb2d` |
| `verification/a215/67c47334145b765b/fixed-baseline-conflict.png` | `96719a159fefbb1878b2a2ed11dbb9517558a47d103a2c50d17c6108c0cde0a4` | `ab19ee9c3493f456b8cbeaad8c4adcc6971ece158ddf83722d15997eb79312c6` |
| `verification/a215/67c47334145b765b/recount-empty-new-quantity.png` | `e1a7149f190d2f8c35d73a0d8bce276379755356c40b0576eaec61ba5d8caa55` | `6ec8d18e45f53d65f4cfbb76747d8a42fb3200a9b2ae1ee69fa7270dbabe9445` |
| `verification/a215/67c47334145b765b/source-adjustment-blocked.png` | `bdda87fdb79b805dcd666f398f619bccfcbcd03515e638ac0961eb0048c61921` | `b853381d0b07dc0c40bd41a575d2282d8f44b52fc9dfb4ddefbec2ae778a009c` |

DOM路径为同目录同名 `-dom.txt`，未读取原private快照。

## 其余十项实际范围

| Entry | 实际测试范围 | 清理/证据限制 |
| --- | --- | --- |
| A87 stock-transfer | 真实UI建单/审核/列表、API反审和库存不足409、SQL调出/调入精确来源流水，尾部2图路径 | residue14类全0/error空；4000字符尾部不是完整JSON，仅本次夹具范围。 |
| A88 stock-count | 真实UI保存/审核；盘点不改库存，差+2生成PD000006对应盘盈DRAFT，无盘亏/财务，2图；另route注入查询失败/延迟验竞态和列偏好 | 完整stdout；脚本只关browser，没有业务清理/cleanup，不称child自证零残留；父perEntryOriginalState与整体闭合另列。 |
| A88 stock-count-gain | 真实UI保存/审核、API反审、SQL库存0→2→0/来源/反向流水/无财务，2图路径 | 尾部13类residue0/error空；4000字符截断。 |
| A88 stock-count-loss | 真实UI保存/审核、API反审/库存不足409，SQL减量/恢复/失败无流水无财务，2图路径 | 尾部14类residue0/error空；4000字符截断。 |
| A101 stock-alert | 真实API按仓设置/查询、UI低于安全库存与保存，2图路径 | cleanup.passed/settingPassed/fixturePassed/productPassed=true，7类residue0；4000字符尾部，仅本次坐标/夹具。 |
| A139 list-fail-closed | 真实API/CSV未知或隐藏list404、角色200/403、三类盘点header固定字段/来源，真实UI菜单/key/表头；console168断言/65请求/5图 | console无cleanup细节；源码remainingRows非0即失败，exit0支持三类header清理门禁，不借旧JSON填本轮明细。 |
| A147 migration | 隔离两库V104升级/全新迁移，来源列索引/历史回填/重复保持、隔离后端正式备份恢复合同 | 独立结果与console精确匹配；两库删true，数据库/进程residue/errors/forced kills空，Redis remaining0/processesClosed；非主环境恢复或独立灾备。 |
| A184 A166 usability | 真浏览器配受控响应：工具栏、加载旧响应竞态、名称回填、真实BOM selector读；本轮LOCKED禁新增保存/saved=false | create/audit名称mock、unexpected writes空；OPEN焦点分支本entry未跑，由同批A214实际承接。 |
| A186 production-output | 浏览器合同：API模拟任务双击/重试、五类表头备注重开、盘亏打印错误/blob，3图路径 | 写请求/PDF mock，非真实后端持久化/生产单创建/PDF内容；固定旧结果排除，以本轮完整console承接。 |
| A187 header-remark | 浏览器合同六类：入库/领料/其他入出/盘盈亏；6draft/18detail/24lock/12定向list及序列/fail-closed，6图路径 | detail/draft/lock为route响应，未知写阻断；非真实DB备注或锁服务，固定旧结果排除。 |

A147 本轮独立 `verification/a147-migration-isolation/a147-migration-2b7ccd96d85f-result.json` SHA256 `a12a7fdbd39bc827a4b7c4cf66c5179a0864ea6285d164b23d4d8e7bb1173447`，generatedAt=05:47:40.979Z、初读mtime=05:49:53.931Z，位于entry05:47:39.314Z–05:49:55.998Z；当前 `{ok:true,resultPath,cleanup}` console投影加换行与正式420字符stdout逐字相等。

A139/A186/A187 固定结果分别为2026-07-16/08-16/08-17历史结果，已排除。其余十项本报告不声称逐图查看，表内图数是正式console/tail路径记录，与重点三项逐图检查区分。

## 正式来源 SHA256

| 源码（均等于plan05 pin且属manifest inventory） | SHA256 |
| --- | --- |
| `scripts/a87-stock-transfer-regression.mjs` | `f59fff29892a6a4bc860189c5a31cb959c097ebf01a64a421afb1d55b64016c2` |
| `scripts/a88-stock-count-regression.mjs` | `da8ec71a24211971b344ad32d2dd474239e86beb8a7a28e34725da644521300d` |
| `scripts/a88-stock-count-gain-regression.mjs` | `1fe0b1fd2475a9ed9f78db358d8db15bf89a9b8b2b5fb63f11bb909d3d31b28d` |
| `scripts/a88-stock-count-loss-regression.mjs` | `af27e0be6bbf2d33c3fb0171a8bf41292a4e86c529e6d8b8660b6ff8f6a56ee6` |
| `scripts/a101-stock-alert-regression.mjs` | `962b36637f9aaff17b8b3790d2e94020380f7fbc850cc1a7e8a0e2bae26ff201` |
| `scripts/a139-list-fail-closed-regression.mjs` | `1039ce93e58a0a4677034251026fc4bda86a9089e45e1e8bd33aa42c281788a2` |
| `scripts/a147-inventory-source-trace-migration-regression.mjs` | `9982ca85907d10ea800e62d137781bc90d60a75717cbdb9d1a7ded43c8a6a686` |
| `scripts/a184-a166-usability-regression.mjs` | `eb1746638f8f1334bcd1ac8f6ca50e7ede29444901ba0443e0e564eea13d8f93` |
| `scripts/a186-production-output-regression.mjs` | `15af9f95a56bf4c3fc0b48a4c354c558c66d1540ddaee555f42ad4c93e9af1eb` |
| `scripts/a187-standard-document-header-remark-regression.mjs` | `8ed88df707f446a44243cd2b53e077245957f6519b88d5ec3d1de4724f775b18` |
| `scripts/a211-product-master-usability-regression.mjs` | `3f4e526afafb777ab6dcf87accb7467798c5bc53dc13f1cb9103bfa2e64ca7de` |
| `scripts/a214-opening-activation-regression.mjs` | `a120407c3c56f6f1eb3ec39239de2484996a8640cebbf072f14892cfaf8da241` |
| `scripts/a215-stock-count-baseline-regression.mjs` | `793b1c71426db5d3ca43a3c1ff5fa71cddf7fe6070b3e980b2add99cbfa3848c` |

终态：13项标准entry及父安全闭合可承接；重点三项独立新证据绑定充分。真实/模拟、子清理/父保护、完整独立结果/尾部、旧固定文件、后读mtime变化等边界均保留。未发现需阻断后续05的问题，不新增门禁或扩范围。

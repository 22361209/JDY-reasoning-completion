# A220 主包直接专项证据当前适用性

**结论：所指定直接专项均可按下表分层承接，未发现必须新增补跑的确切直接缺口。** 不是“旧全部输入仍相同”：两处报表权限、六处模板确认接线、整单下载实现、默认 runId 和部分执行包装确有变化，分别有精确反变换或后续专项支撑。原 FAIL 保持。本结论不接受尚在执行的必要区域，不替代主包唯一 full，也不把 A220 计为已验收。

本次仅核对主检查点报告、对应 `assets/A220/checkpoint-01`、`verification/a220` 中下列已声明结果/输入/XML及直接源码；承接已审 R1 112 和构建来源适用性，未重审其 180/14/179 全集，也未重复 R5 28 组审查。未运行测试、runner、DB/API/Docker/浏览器，未改 tracked 文件或查看当前区域 runner，未另派代理。

## 原证据与当前来源

13 类指定结果在稳定 archive 与 verification 中逐字节相同；对应 13 份 inputs.json 也相同。直接读取现有 XML 重算后端数量；原 archive 没有复制这 16 份原 XML，不能声称 XML 也已入稳定包，其计数/新鲜度/结果与 inputs 则已归档。原 XML 仍在具体 verification 目录，本次未传播其中运行环境或原始输出。

所有下述“当前匹配”均为实际读取对应 pin 后逐文件重算 SHA，而非只看 Git 提交名。五份后端生产输入清单均覆盖当前全部 399 个 backend/src/main 文件，没有新增未 pin 的生产文件。

| 直接专项及证据目录 | 原实际结果 | 当前同源/变化 | 可承接范围与缺口判断 |
|---|---|---|---|
| backend-core-01 | 11 类 XML 合计 131，失败/错误/跳过均 0；exit0、inputChanges=[] | 532 pins 中仅 SalesReportQuerySpec、MaterialScrapReportQuerySpec 两文件不同；其余 530 相同。将各自唯一权限常量 `.read` 反变换成 `.audit` 后，整文件 SHA 精确还原原 pin | 131 原范围可承接；变化是两报表实际 R 声明，后续 report24 专门覆盖，不要求重跑全部 131 |
| backend-report-01 | 24，0失败/错误/跳过，PASS | 533/533 声明输入当前完全相同，含上述最终 QuerySpec | 四个实际报表 specification × JSON/CSV × empty/A-only/R-only；先鉴权再访问 tenant。保留其有 mock 协作者的单元合同边界，真实输出由 HTTP/角色等各自证明 |
| migration-01 | 真实隔离 PG/Flyway 6，0失败/错误/跳过，PASS | 534 pins 的 533 个仓库输入当前一致，含全部 399 生产文件、迁移及测试；仅 `/tmp/a220-backend-test-runtime.py` 后续执行包装改变 | 原六个真实迁移实例仍适用；不能写全部 534 未变。实际 result 的 freshReports/运行期 inputChanges=[]、XML 和六库清理/原资源保持证据有效；后续包装变动不改变过去迁移结果或当前 V131 |
| routes-01 | Spring 注册合同 1，独立期望 180 条路由匹配 | 与 migration 同样只有临时执行包装发生后续变化；生产/路由测试当前相同 | 可承接真实注册与声明匹配；不冒称 180 次 HTTP |
| http-01 + http-02 | 首轮 19 中 5 PASS/14 FAIL；两方法补验 14/14 | 复算 PASS 名称集合：交集0，并集19，精确等于原19。首轮仅 HTTP 测试和临时包装后来改；补验 535/535 当前完全相同，399 生产输入跨轮相同 | 承接原 coverage-review 的精确三处测试修正反变换：原5方法及共用 setup/cleanup/dispatch 未改，invalidDraft 只用于补验方法。19是跨轮完整 MockMvc/真实权限与tenant/DB证据，不是一次19全绿，不是TCP/Redis session或浏览器 |
| independent-02 | 138/138，实际14加载源码；cleanup mounted=0 | 14源码中8逐字相同；5独立 SFC只多一行 confirmation-context 模板绑定；salesOut composable仅 R1整单下载变化。合同脚本另仅默认runId随机化，详见下节 | 原七入口实际 setup/动作授权、缓存/迟到读取范围保持。五模板新接线由 StandardDocument shared224 + 七consumer静态审查 + 后续构建支撑；salesOut CSV新副作用由 R1 112直接覆盖，不拿旧stub证明下载 |
| source-selector-02 | 16/16；真实Vue/session/helper/lifecycle，mounted=0 | 实际3加载产品源码当前全部相同；合同仅默认runId及对应randomUUID import变化 | 原16可完整承接；仍不声称 wrapper模板、真实HTTP/DB或浏览器已由此覆盖 |
| scrap-source-wrapper-01 | 27/27；实际6加载源码，mounted/pendingTransport均0 | 5源码逐字相同，MaterialScrapForm只多一行 confirmation-context；合同仅默认runId随机化 | 原完整wrapper setup/composable、parent busy-lock联动、预览与失效27场景保持。新增模板getter接线是单列静态/构建证据，不能谎称旧27渲染了模板 |
| shared-document-01 | 224/224；实际12加载源码，mounted/pendingTransport均0 | 11加载源码及测试脚本当前完全相同；useDocumentModule仅R1下载import/exportCurrent变化 | 原13组动作/脏RA缓存/候选价格/上下文/确认/卸载等未改；整单输出新增副作用、正文/文件名及迟到零下载由R1 112补足。不是一次在当前全部源码上重新跑224 |
| shell-list-01 + shell-list-02 | 原133 PASS/3 FAIL，加精确3补验=136 | 复算PASS集合交集0、并集136等于原全集。第一轮实际109加载pin中仅测试自身与documentApi后改；第二轮52加载pin仅documentApi后改。App/DataListPage/session/helper/矩阵现同源 | 3处原期望仅修既有D能力相交，原FAIL/fullSuitePassed=false保持；documentApi变化只在单据CSV路径，新helper无顶层副作用，本合同调用列表exportCurrentList及原接口、没有调用exportDocument/downloadDocumentCsv。原136范围可承接，整单CSV另由112证明 |
| lifecycle-scan-01 / A124 | PASS、exit0、failures=[]，20个既存警告 | scanner本身与8个核心能力/权限/锁/列表输入全部相同。989 broad pins中8项改变；实际扫描口径旧728文件（含scanner）→729，仅新增R1下载合同 | 核心集合结论可承接，变化行未引入REVERSED/execution_status/显示文案判断等受检机制；新增合同及更改脚本没有新占位业务文案，force:true只命中原已警告guard-contract。以原PASS+当前窄差异审查承接，不伪造当前新一次A124执行或把旧20警告改成清零 |

## 三份合同自身变化的整文件证明

归档任务包 01:38–01:47 说明曾为四合同设置随机默认runId、随后撤销未实际执行的security/full误登记。这里没有只凭该说明豁免，而是只读精确反变换后核整个脚本 SHA：

| 当前合同 | 精确反变换 | 还原出的原 PASS SHA |
|---|---|---|
| independent-form | 将默认 ``independent-${randomUUID()}`` 还原为 `'independent-01'`；其他字节不改 | `e0afe303fd347bfc88482e4f3e805a06d83e264ba01d4ea305fa6ebf6348d750` |
| source-selector | 将默认随机值还原为 `'source-selector-01'`，移除新randomUUID import；其他字节不改 | `2d0241889a87b63531236ea7377454ce40adb03e2be2b15cd6aa2f1fce8812c4` |
| material-scrap-source-wrapper | 将默认随机值还原为 `'material-scrap-source-wrapper-01'`；其他字节不改 | `b389354be05d27bf37c13bcdad38aa164e34d218ed0b7c4750a23efc73c9baa9` |

三份原 gate-result.command 均实际传显式 `--run-id`，分别 independent-02、source-selector-02、scrap-source-wrapper-01；变化的默认分支不参与这些运行，场景、断言、loader和清理主体未改。当前三脚本亦逐字节等于主检查点 fd985f82 的版本，不是依赖包后偷换测试。

## 六处模板与 R1 下载覆盖的严格分界

五个独立 SFC 为 OutsourcingDocumentForm、PurchaseRequisitionForm、PurchasePlanForm、ProductionPlanForm、ProductionTaskForm；另一个是 MaterialScrapForm。逐文件仅去掉 `:confirmation-context` 所在一行，整文件 SHA 就精确等于对应138/27结果的旧源码 pin，确认没有隐藏 setup 改动。

`a220-standard-confirmation-review.md` 已逐一核七 consumer 接线；材料报废原错误 form 引用的 build04 FAIL 保持，最终为 `() => document.state.document.billNo`。实际 shared224已覆盖真实StandardDocument+响应式父getter的会话/权限/单号ABA，后续构建覆盖模板类型接线。该组合支持当前接线，不把源代码审查当作真实页面点击。

原 independent 的 salesOut、shared224 的 useDocumentModule、shell136 的 documentApi 旧加载 SHA，均精确等于 fd985f82 中对应文件。只读 Git diff 显示其后只改：CSV filename解析/返回值、下载Blob-anchor清理、两个exportCurrent的当前权限/已保存/换单/迟到检查及消息。没有修改其他动作、锁状态API、查询/来源生命周期。R1已验收的112专项对此三个实际源码及两个真实composable提供服务/下载/失效直接覆盖；本次引用其 `final-acceptance-01/adoption-review.md` 已确认的180/14/179来源，不重复该整套核对。

因此可以保留138/224/136的原未变行为通过，再用112补新增输出路径；不能把112泛化为任意其他前端变化的豁免，也不能把旧输出mock证明当作当前真实下载证据。

## A124 和执行包装限制

A124核心8输入：documentLifecyclePolicy、BillLifecycleController、BillLifecyclePolicy、DocumentPermissionPolicy、DocumentLockService、DocumentLockController、PermissionGuardInterceptor、DataListPage。逐pin当前一致；未借鉴权注册扩锁/生命周期集合。其其余全树文本检查涉及的已变文件限两composable/documentApi、岗位脚本、child guard/preflight及两个guard合同；直接读变化内容与新增下载合同未发现影响扫描结论的新增模式。现扫描口径无文件删除，新增的只是R1合同。该结论不保证未来修改仍适用。

migration/routes 的临时包装现在SHA不同，不能用当前包装代表当时实际执行版本；本审查依据当时显式命令、freshReports、XML、运行期无输入变化和当前产品/测试同源承接历史实际结果，没有执行当前包装或声称当前wrapper也跑过同六/一实例。HTTP最终包装及全部535输入当前匹配；旧5项承接有既存独立反变换证明。

## 当前明确缺口与最终边界

- **本次指定直接专项没有发现新增必跑缺口。** 旧通过不能统一标成“所有输入相同”；上表标明了当前同源、静态接线、后续112覆盖及临时包装各自边界。
- XML的原件仍在 verification，稳定archive以安全结果与输入/覆盖摘要为主；若最终索引要加入原XML，仍需root沿既定敏感筛选处理，不能直接全量发布环境内容。本项是归档边界，不是假定丢失测试结果或要求重跑。
- 已声明但本次未要求重审的 owned-fixture145、credential/headed合同、runtime以及R1/R5完整证据各沿其已有独立审查，本报告不据此扩大为重验它们。
- 主A220剩余96必要入口及唯一172 full仍由root串行执行；本报告不查看或预测当前42批结果，不抵扣未执行项。主提交1/10、full0/1，整体12/18，A210等其余责任和历史失败保持。

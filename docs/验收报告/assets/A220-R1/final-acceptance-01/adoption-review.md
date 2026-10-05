# A220-R1 最终证据承接准备（未激活、未验收）

**原冻结验收1—5已有当前适用证据，可在R5及相关依赖收口、正式恢复R1后承接；未发现需重跑112合同、构建或真实岗位入口的业务缺口。验收6的R1最终报告/新证据归档检查/治理/本地提交尚待完成，不能现在宣布R1完成。** 当前唯一活动仍为A220-R5。

只读来源为原OUT01检查点报告及assets、两份R1冻结合同、当前文件和已完成R5业务/收尾审查；没有运行合同/构建/DB/API/browser/runner/Docker，没有修改tracked或新增代理。

## 输入适用性实核

- `assets/A220-OUT-01/checkpoint-01/download-contract-01/inputs.json`：180/180当前文件SHA匹配；`document-download-contract.json`的14实际加载sourceHashes同样14/14匹配。合同源码仍为`edd9beb4618c9eda1ddb6631b7f18006e8592270c0e15f2ab04534f53a97e647`。
- 原合同实际112/112 passed=true、failed0/failures[]；gate exit0、0.384秒、inputChanges[]；内部测试240ms，两种计时不混用。mounted/pendingTransport/liveObjectUrls/attachedAnchors全部0。
- `frontend-build-01/inputs.json`：179/179当前文件SHA匹配；原build结果PASS/exit0、5.433秒、inputChanges[]。本轮只重新读文件核对适用性，没有重新构建。
- `implementation-01-pins.json`中产品三文件（documentApi/useDocumentModule/useSalesOutDocument）当前全部与原pin相同。唯一变化是角色回归脚本：原`66e53c90…ec28885`→当前`e4115ee4…28243b`；它不属于上述180/179原门禁输入集合，后续R2—R5的脚本变化由R5独立review及当前22pin的真实完整入口覆盖，不能假称原四pin全部未变。

## 原验收1—6逐条对应

原合同 `docs/archive/2026-10-06-A220-OUT-01-整单下载未验收检查点-任务包.md:41–46`；后续 `2026-10-06-A220-R1-跨域权限配置阻断-任务包.md:41–46` 六条相同。

| 条目 | 当前可承接证据 | 结论/缺口 |
|---|---|---|
| 1 两消费者R/已存正常一次下载、正文/文件名、失败与URL/anchor清理 | 原112由21服务、32两消费者基础、56迟到、3通用类型组成；实际documentApi/真实Vue/session/helper及完整两个消费者运行。中文、逗号、引号、换行与文件名分支、403/404/network/客户端故障及清理均在固定checks中通过，输入全部当前一致 | 可承接原一次合同；受控fetch/DOM/URL的边界不扩大成真实HTTP或真实下载管理器。 |
| 2 撤权/permission/session/accountId及code回退ABA、换单/新建/卸载迟到保护 | 两消费者各14类失效×fetch/body两个阶段，共56项，实际refs与公开入口使旧响应完成；要求创建URL前拒绝且旧响应不改当前message；14实际加载sourcePins未变 | 可承接，不重复运行。accountCode是在ID为空时覆盖既有ID-or-code回退；remove故障为detach后抛错，不能夸为任意DOM remove失败均能detach；原scope限制保留。 |
| 3 一次最终前端构建、无变化合同不重复 | 原frontend-build-01 PASS，179声明输入与当前逐项相同；新增下载副作用由112合同覆盖 | 可承接原构建，当前不存在源码漂移造成的新构建缺口。 |
| 4 四域R及ADMIN真实整单下载，保留缺R/业务不变，销售出库由真实Vue覆盖 | R5父94eab217…6741/child4c91ece72979ab5e完整28/97/46，8份实际document CSV各downloadCount1，文件字节SHA=响应SHA且服务端建议名正确；8 list CSV独立不抵扣；原R/RC/RA/RV/RD/EMPTY/ADMIN、直接handler/来源/库存/撤权都完成。销售出库独立消费者仍由原真实Vue合同直接覆盖 | 原四域八输出缺口已补齐，可承接这一同源标准入口；不要求为R1再跑28组。 |
| 5 自有资源与父八收尾；保留真实headed/PDF | R5子自身自动清理21批172业务行、8actor、6role、自有grant/92表schema；父八收尾PASS，976/1024余48、锁释放，独立收尾review无P1/P2。四域R/ADMIN共8次真实PDF200/%PDF-/blob popup，不只是HTTP200 | 可承接安全收尾及打印传输/弹窗证据。公开未存PDF原件，不声称离线视觉版式验收；原首轮FAIL+人工恢复仍保留，不能用新PASS改写旧FAIL。 |
| 6 独立review、新归档完整性/敏感检查、文档治理与本地commit后恢复A220 | 原源码/合同独立review仍适用；R5新业务与父收尾分别独立审查。原OUT01检查点已有历史归档/治理/commit，但不能冒充R1最终收口的新证据 | **尚待R1正式恢复后**生成最终承接报告，引用固定run与证据SHA，核新的归档/敏感检查、文档治理、独立最终review并按本包预算本地提交；随后才恢复主A220。当前只准备意见，不激活、不提交、不计完成。 |

## 固定证据引用与真实性

- 原下载gate SHA：`8fc17bd04afac6714c79e6a0940b39aac72ca952fed35de30f7ab93edc87d5c2`。
- 原112详细结果 SHA：`2ce5d8e00de44620a8ba9fd5804c917e257d997affc8575aba3f5a6abd072bc5`。
- 原构建结果 SHA：`55300037291ed9b6a01405c5b8cbc4d3895ad90293986d8743ad566ecee06e4a`。
- R5子独立result SHA：`8ee957266d02f79def04b0b7f2e5394b1efc5bf1177b06ccca4bd9618cd4eed8`；业务审查 `/tmp/a220-r5-business-evidence-review.md` SHA `16066153c41aabb45012643c651b7a10b94e9fdb65a2d6cad99e05a1f22c4370`。
- R5父当前文件SHA已重新核为`69092ce55928d56fccae3b639aed0420a844bc405c5b992e98e2ee5aebe3161b`；父/自动清理细项承接 `/tmp/a220-r5-cleanup-evidence-review.md`（SHA `566686ad685e062d234e2cc0966b20e4df1fd5514c9f4de46aeb9cc835611c6a`）的独立实际receipt审查。本报告没有再向运行库读回或重复重审父收尾。

本次没有新的业务验收缺口或新增运行必要性。正式收口前仍须完成依赖层级与第6条治理动作；不得提前把本准备意见变成R1完成。主A220必要97、剩余96前置、唯一full172/full0/1与75差集责任、A210/R17及整体12/18均不降低；R1 full0/0与原两次未验收检查点保持原记录。

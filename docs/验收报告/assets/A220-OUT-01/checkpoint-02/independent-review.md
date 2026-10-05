# A220-R1 browser02 权限勾选框失败只读审查

结论：**高置信度确认既有脚本 P2：对动态`:checked`集合调用`.all()`后逐项uncheck，返回的nth定位器会随集合收缩而失效。不是R1下载或R2负零修正引入。** 本次仅只读指定脚本、既有Git版本、本机Playwright实现和本轮已生成截图；未修改仓库或运行业务、浏览器、API/DB，也不介入清理/恢复。

本轮父2981f62a347249888af82f52fde91291、子17e27dbc3d6e6518。root现场报告销售7组完成、采购matrixRA超时于`:checked.nth(1).uncheck`。本报告读取阶段`verification/a220/roles/17e27dbc3d6e6518/result.json`尚未存在，因此不把清理中状态宣称为最终suite或cleanup结论。

## 根因与证据

- `scripts/a220-document-role-regression.mjs:376–385` 在选中已有RA角色后，第379行使用 `for (const checkbox of await page.locator('[data-testid^="permission-check-"]:checked').all()) await checkbox.uncheck();`。
- 本机实际Playwright的 `playwright-core/lib/coreBundle.js:58224–58225` 中，`all()`实现是读取count，再生成`this.nth(i)`数组；第58121–58122行的nth继续组合原selector及`nth=index`，不是冻结ElementHandle。
- 首个销售matrixRA面对初始空RA角色，没有进入uncheck循环；后续销售阶段RA保持sales.order.read与audit两个权限。进入采购matrixRA后，原checked集合长度2；nth(0)取消第一项后只剩1项，第二个返回的nth(1)在当前集合不再存在，继续等待直到超时。原第392行默认timeout为20秒。
- 已视觉核对本轮 `verification/a220/roles/17e27dbc3d6e6518/failure-page-0.png`：RA角色页面明确显示“已勾选1项权限”，销售audit已取消、销售read仍选中、采购read/audit尚未选中。它与上述收缩轨迹及root报告的nth(1)超时一致，不支持“产品权限没保存”作为首错原因；第384行保存尚未到达。
- 整个matrixRA函数与fd985f82、R1检查点a3df194d及当前HEAD逐字相同。当前脚本SHA为bb56660443390ee4cbdcca95aaab013d334ad75c857013a0ba6fe9044d71a4d1，即R2已审一行负零规范版本。R1仅输出段，R2仅delta；两包均未引入这一勾选遍历错误。

## 最小修复建议

保持同一个checked定位器，以初始count限定循环次数，每次取消当前first，避免递增动态nth。例如：

```js
const checked = page.locator('[data-testid^="permission-check-"]:checked');
for (let remaining = await checked.count(); remaining > 0; remaining -= 1) {
  await checked.first().uncheck();
}
```

这是有界真实UI点击，不直接改DOM或权限payload、不调用额外授权API，也不靠延长timeout掩盖问题。可在清空后断言count=0；原目标R/A勾选、总count=2、C/V/D未勾选、PUT body精确两个码与exactRole必须全部保留。不要通过删掉清空步骤、mock保存或宽松接受已有勾选绕过测试。

必要验证保持极小：0/1/2/多项初始勾选，动态集合每取消一项立即收缩；有界循环应全部清空且不寻址失效nth。再按原R/A设置得到恰好两项、请求body仅目标组R+A；可用提取真实循环的最小纯定位器合同验证迭代语义，并核文件其余部分完全不变。该纯验证不替代真实UI；下一次既定标准岗位入口仍负责实际跨域matrixRA和完整28组/清理，不另造大合同或扩产品范围。

原browser02失败和已有销售局部证据应保留。自动清理终态由root实际结果确认，本审查没有审恢复、发起重跑或把局部7组当整包通过。

## 真实终态补记（仅补证据，不重复设计审查）

已独立读回本轮子结果、精确runId对应的父latest及browser-02/runner-completion.json。原文“result尚未存在/不判断cleanup终态”是早期观察，以下为随后已落盘终态，不覆盖原失败。

- 子 `verification/a220/roles/17e27dbc3d6e6518/result.json`：ok=false，failure phase=domain-purchase，明确`locator.uncheck: Timeout 20000ms`等待动态`:checked.nth(1)`，与前述归因一致。matrix完整7/28，均为销售R/RC/RA/RV/RD/EMPTY/ADMIN；24断言、12图。子自身elapsedSeconds=678.382。
- 子客户端关闭、loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved均true，cleanup.ok=true、errors=[]、ownedRolesRemoved=true；controller注册/排空/关闭8个辅助身份均为8，ownership重验、otherAccountsUnchanged/sharedAdminUnchanged与removed均true。unknownWrite/recoveryFailed均false。sourcePinsUnchanged=true，且本次只读重新核对所有记录源码SHA无差异。
- 父 `verification/regression-tier-area-security-only-a220-document-role-regression-latest.json` 的runId确为2981f62a347249888af82f52fde91291；ok=false、1/1脚本执行且status1，badCount/scriptBadCount均1。suiteIdentity.cleanup.ok/closed、auxiliaryFixtures.closed、processOwnership/dockerLeaseClosure/executionIntegrity.complete、secretScan.ok/residueFree、postflight.ok、suiteLock.releasePrepared/releaseCommitted全部true，terminationSignal=null。
- `verification/a220-out01/browser-02/runner-completion.json` 实际终结exitCode1、elapsedSeconds761.248、canonicalSuiteLockPresentAfter=false。该时长是父runner外层整体耗时，与子内部678.382秒口径不同。只读检查canonical suite lock路径当前也不存在。

结论：**本轮仍是业务FAIL/7组，自动清理及父级收尾均已完成；可保存A220-R1未验收检查点，再独立A220-R3处理checkbox遍历问题。** 不需要把本轮转成业务PASS，不抵扣其余21组或主包验收，不因清理完成删除原失败。未执行恢复、重跑或修改源码。

# A220-R2 岗位库存断言负零规范独立审查

结论：**未发现 P1/P2，当前一行修正符合 R2 合同；可完成既定归档/治理及独立提交，随后回 A220-R1 真实岗位验收。** 本代理仅只读当前docs12、一行diff和实际numeric-check-01结果，并写本报告；未运行合同、业务、浏览器、API/DB或修改仓库。

实核 `scripts/a220-document-role-regression.mjs:305` 唯一新增 `if (Object.is(delta, -0)) delta = 0;`。它位于原完整qty与方向计算之后，只有负零命中；NaN、正负非零数量原样保留，没有使用会把NaN归零的truthy fallback，也未跳过非库存类型的原乘法。原库存总量、流水合计、流水条数、source_bill_id及生产已领量严格断言全部保留。

当前文件SHA `bb56660443390ee4cbdcca95aaab013d334ad75c857013a0ba6fe9044d71a4d1` 与结果sourceSha256一致；HEAD文件SHA `66e53c9087ddb146de6103332d93a57a22674e532d58fe1b4ab8aa8f1ec28885` 与结果baseSourceSha256一致。独立完整字节比较确认：该新增行恰好出现一次，删除这一行后整个文件等于HEAD，因此权限、实际下载/PDF、原数量/来源和cleanup逻辑没有其他变化。

已读实际 `verification/a220-r2/numeric-check-01.json`：status=PASS、28项全部passed，时间2026-10-05T21:30:21.829Z→21:30:21.842Z。覆盖4类型×2动作×positive/zero/nan共24项，以及销售/采购两类型×2动作的非零流水拒绝4项。该证据是直接提取真实数值计算的纯验证，不是完整脚本或真实业务通过；本代理未复跑。

当前docs12明确唯一R2、full0/0、不重复112合同/构建、不抵扣28真实岗位，R1未验收检查点a3df194d和原browser FAIL/3组及后续恢复保持；主A220仍未验收、整体12/18。修复允许销售/采购正确的零库存反审继续受其余严格断言检查，不把历史失败改记成功。剩余实际岗位责任仍由R1/A220承担。

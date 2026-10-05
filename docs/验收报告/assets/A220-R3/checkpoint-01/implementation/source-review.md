# A220-R3 跨域权限矩阵勾选清空源码审查

结论：**未发现 P1/P2，可进入当前合同规定的一次原标准四域28组入口。** 这是运行前源码审查，不是跨域或岗位验收通过。本代理只读当前docs12、源码diff和syntax-01结果，仅写本报告；未运行测试/浏览器/API/DB或修改仓库。

实际变更仅 `scripts/a220-document-role-regression.mjs:379–381`：用同一`:checked` locator取得初始checkedCount，再有限次对当前first().uncheck()。取消首项后选择器集合收缩，下一次first重新定位剩余首项，不再保留已失效的递增nth。初始0项不取消，1项取消一次，2项取消两次；上界由初始count确定，没有无限while、重试或延长timeout。仍调用真实Playwright uncheck，未直接改DOM、权限数据或HTTP body。

独立完整字节比较确认：新增三行恰好出现一次，用它们替回原一行后整个文件等于HEAD。目标read/audit两次check、总勾选数2、create/reverse/delete未勾、精确PUT body与exactRole、其他角色/数量/CSV/PDF和所有清理断言均保留。R2负零修正也原样保留，没有产品或权限能力变化。

当前SHA `3875d594e2ab89fca59c0ced6e630e771cd9909d33f93cef5d39b4b462642ab7`；基线SHA `bb56660443390ee4cbdcca95aaab013d334ad75c857013a0ba6fe9044d71a4d1`。`verification/a220-r3/syntax-01.json`记录实际node --check退出0，sourceSha256与当前一致；仅证明语法，本代理未重复执行。

当前docs12把R3范围限定为这段遍历，full0/0、一次原标准入口及完整收尾；源/文档在suite期间冻结。真实销售→采购、库存、生产matrixRA及完整28组仍须由该运行证明；若后续失败，按实际范围留证，不把本修复当整包通过。R1第二检查点428d8103、browser02 FAIL/7组与清理通过保留；主A220必要97/唯一full172、整体12/18不变。无需新增长期mock合同或共享守卫。

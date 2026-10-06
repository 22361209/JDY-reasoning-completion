# A220 full02 A58 当前四图 root 实际视觉核对

root通过view_image实际看全部4张当前1366×768 PNG，不以R3旧图代替。本轮父5c16e44b2f09466f99f10de69cb26e61，child83703b57628f476194f1b4109671c050；仍为全量运行中的独立子证据，未接受父级终态/全172。

- created-user：当前自有A58回归员工已选中，仓库员/WAREHOUSE、启用、BLD-TEST账套授权可见；密码区域被真实截图mask覆盖，没有明文密码。
- warehouse-management-denied：当前仓库员身份首页，系统设置导航面板为空，没有用户管理入口；直接HTTP403由child断言另证，不能只凭隐藏菜单证明后端拒绝。
- password-reset-confirmed：管理员在同一自有用户页面，WAREHOUSE/BLD-TEST与密码mask保持；成功toast在此截图视口之外，不称PNG证明toast。完整reset200/终态及成功提示由本次child/DOM另证。
- reset-employee-login：重置后同一A58仓库员成功进入已加载首页，顶栏仓库员可见；对应用户名/账号/角色/账套精确匹配由child断言证明，不凭截断顶栏猜身份。

四组PNG/DOM SHA均与当前child artifact字段吻合，child文件SHA-256=e3a4f61f9457f60541bee379fd44d0005e76e45c578bc1975a621564a62fb980。普通精确图0、wrongCAS拒绝、creatorclosed由当前child独立cleanup证明；不推断父suite身份删除，也不将本视觉检查当全量172通过。

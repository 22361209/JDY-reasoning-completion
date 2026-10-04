# A214 / A119 isolation 两失败只读诊断

未修改仓库、未执行脚本/门禁、未访问 API/DB/Redis。依据本轮 parent `db6129499f94455cbda4fa959550f4bb`、当前 Surefire XML/TXT、源码及 A214 提交差异；报告原件已由 root 私有保全。

## 结论

源码可确定当前 worker 会话夹具不能通过 A214 新增的库存过账账套一致性校验。这是 A214 新调用路径暴露的旧测试会话缺项，最窄修法在测试会话绑定，不应删除/放宽业务 guard、账套锁、容量合同或等待时限。

本次 XML 仅保留主线程 latch 超时断言，没有读取 worker Future 的原异常，因此不能声称本轮已直接采集到 worker 409 堆栈。但执行顺序、明确缺项、失败位置和通过的纯 push 分支形成一致的源码因果链；没有证据支持把这两次失败归因于 SQL 锁超时/死锁。

## 证据与因果顺序

1. 当前 parent: total=2 / expectedTotal=17 / badCount=1 / skipped=15。A119 UI PASS；full-isolation 64.509 秒退出1。8个测试类合计34 tests、32 pass、2 failures、0 errors、0 skipped；委外类5测中2fail。
2. `TenantOutsourcingChainIsolationTest.java` 与 A214 提交 3250d556 的父提交内容完全相同，SHA256 `05e21e045b1a1a0e844b44f74e9d10322c75d2acb334fc64fea3f9bc5cfd421f`。A214 新增 `InventoryPostingService.resolveSource()` 204–205 行对 `activationService.beforeStockPosting()` 的调用。
3. `TenantOutsourcingChainIsolationTest.withTenant()` 822–828 行新建 MockHttpServletRequest，只设置 SESSION_USERNAME，然后设置 TenantContext。缺 SESSION_TOKEN、SESSION_GENERATION、SESSION_ACCOUNT_SET_ID、SESSION_ACCOUNT_SET_CODE、SESSION_ACCOUNT_SET_SCOPE_TOKEN。主线程 `useTenant()` 409–414 行则通过真实 login(fixture.username,...,code) 绑定完整会话。
4. `CurrentSessionService.optionalCurrentUsername()` 89–92 行遇到缺 SESSION_TOKEN 会使伪会话失效并返回 null；`currentAccountSetId()` 213–230 行在缺会话账套与有效身份时走 defaultAccountSetId()。后者 996–1007 行选 enabled 最早创建的账套，并不读取 worker TenantContext；这里不可能是刚创建的 A186RACE/A186PUSH tenant。不能仅表述成有认证身份的 resolveAuthorizedDefaultAccountSet：该 worker 连有效认证 token 也没有。
5. `AccountSetInventoryActivationService.currentAccount()` 124–129 行先比对 TenantContext.accountSetId 与 currentSessionService.currentAccountSetId，不同即 409“当前会话与请求账套不一致”。实际 SELECT ... FOR UPDATE 在 133–143 行之后。故该伪会话会在获取 A214 账套 SQL 行锁前被拒绝。
6. 第一失败：测试627行 auditAdjustment 返回后才在628行 winnerLocked.countDown；633行10秒 await=false。竞争worker要到635行才提交，故不是该竞争者与winner争账套锁导致第一个latch不达。AuditReturn/AuditScrap 会进入库存过账路径。
7. 第二失败：测试749行 reverseReceipt 返回后才在750行 reverseApplied.countDown；755行10秒 await=false。push竞争者要到756行才提交。reverseReceipt 在 OutsourcingDocumentAppService 409–410 行进行库存反向过账，触发同一新增校验。
8. 同一测试方法中的同类 push 去重（248–249行）及 push-first/reverse-rejected（251–252行）已越过，最后 reverse-first 才失败。纯 push 不走库存过账；push-first 的反审核因已有下游单据早于过账拒绝。这与新增过账会话校验触发点一致。
9. 两个 worker 经 executor.submit 执行，异常保留在 Future 中；主线程先等latch而失败，没有调用后面的 winner.get/reverse.get，原异常未进入当前 Surefire failure。因此10秒是测试等待成功事件的超时，不是已证实的数据库 lock_timeout。两失败实际用时10.733秒、11.294秒；XML没有 SQLState、lock timeout、deadlock 或额外清理异常。

## 必要且最窄的正确修法（此处未实施）

- 仅在 `TenantOutsourcingChainIsolationTest` 中，把主线程 useTenant() 真实登录得到的完整有效 session 保存为本轮目标账套的会话快照；worker 创建自己的 MockHttpSession，复制该快照全部属性，再设置 request attributes 与相同 TenantContext。
- 已有可复用写法在 `EmployeeAccountLinkServiceIntegrationTest.copySession()` 1041–1046 行：遍历真实 session.getAttributeNames() 并复制每个值。采用真实登录产生的 token/generation/account/scope，不能只补一个伪 SESSION_ACCOUNT_SET_ID 令 guard 恰好通过。
- 不在两个 worker 中对同一 fixture 并发重新 login：当前 SINGLE_ACTIVE 策略会互相替换 active token，制造新的会话失效。也不修改用户会话策略。
- 所有原并发断言保持：双winner顺序、250ms竞争者确实等待、winner AUDITED、contender CONFLICT/DRAFT、共用容量=1、库存流水=1、同类push仅一草稿、push-first保护父审核状态、reverse-first返回DRAFT且push HTTP400。不延长10秒、不跳过分支、不修改库存/委外业务实现。
- 修后必须实际补验受影响测试才可记通过；本诊断不能替代运行结果。若仍失败，应先读取已结束 Future 的 cause，不能把下一次未明异常再次统称锁等待。

## 清理与是否可先继续剩15项

可在 root 已保全报告且父八收尾确认完成的前提下继续其余15个独立项，A119缺口/原FAIL保持；没有当前证据要求因这两个测试断言继续阻断所有独立项。

- `scripts/a119-full-isolation-regression.mjs` 61–76 行只 spawn Maven并等待close；103行随后写结果，没有创建临时独立DB、独立后端或专属Redis namespace。
- 本次 Surefire 明确连接 `jdbc:postgresql://localhost:5432/jdy_erp`（TenantReportingIsolationTest.xml 第92行）；隔离单位是本轮新租户 schema/账套，不存在可按本脚本删除的“临时测试数据库”。绝不能删除 jdy_erp。
- 测试97–113行 @AfterEach：清线程上下文→关闭租户连接池→删除本轮登记schema→删账套授权/账套→移除隔离身份；没有吞异常catch。当前报告仅两业务等待断言失败，0 errors，没有 cleanUp/Suppressed 等清理异常；两失败租户连接池分别有 Shutdown completed（Outsourcing XML 111/127行）。
- executor try-with-resources保证结束后再进入@AfterEach；withTenant的finally清除worker上下文。当前父 processOwnership/dockerLeaseClosure/auxiliaryFixtures/suiteIdentity/secret/postflight/executionIntegrity/suiteLock 均已闭合，与 Maven退出一致。
- 这些是现有清理成功路径及报告证据，不冒充本代理执行的实时DB零残留查询。若root认为需额外核实，只读核对两个精确失败账套code `A186RACE-F02CCB8E`、`A186PUSH-FDFAB61B` 在 sys_account_set 已不存在即可作为补充；不要按未知prefix执行清理，不为诊断重跑业务。

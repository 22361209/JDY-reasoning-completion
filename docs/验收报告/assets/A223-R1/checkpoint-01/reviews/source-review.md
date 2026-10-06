# A223-R1 新 A58 源码独立安全 review

结论：**BLOCKED；以下最新候选仍需关闭六项具体缺口，再冻结源码进入离线合同/增量review。** 本次只读新 A58 与独立 fixture helper，必要对照原 A58/A196 合同和一处 grant 生成代码；未运行测试、SQL、API、浏览器、进程/服务，未读 private，未修改 repo/verification。唯一写入为本报告。没有批准旧用户删除、targeted启动或新增full。

## 最新审查绑定

root在本轮review期间按即时反馈补了候选。本报告已用最终一次读取覆盖旧结论；下面行号和剩余项绑定：

- `scripts/a58-user-management-regression.mjs`：293行，SHA256 `5acfae48e59259c134b4c6667387e45cd4535a5b2ed2bcf7e43889c6f5262d29`。
- `scripts/helpers/a58-owned-user-fixture.mjs`：254行，SHA256 `53189df42f2463eb31b829475d828bfed5c395b93e36768d512f4b48be59b858`。

较早读取的 `972867a8...` / `14210112...` 已被上面候选替代，不应再按较早行号机械修改。

## 已关闭或明显改善的具体问题

- helper:194现在严格期望grant `MEMBER`，同时sys_user_role仍精确对应WAREHOUSE。符合 `UserManagementController.java:698`；原候选把两层角色混淆的问题已关闭。
- helper:184先持久化creation-observed，再验完整身份；A58:206–209先adopt再等toast/list行。原“UI成功等待在创建证据保存之前”的缺口已关闭。
- A58:130–141在HTTP200后获取实际session/cookie及原Redis proof，并在:148 UI错误重抛前保存。原正常200+UI错误路径完全不收cookie的问题已改善。
- A58:53–56/:96–104/:258引入有界drain与browser close；closureFailed/unknownWrite不清零，禁止普通用户删除。原无界settleBodies本身已改，但下述R1还有未受控等待。
- unknown/重复POST/PUT和完整4xx/5xx现在置unknownWrite；helper强制version/generation/失败计数/active状态及成功LOGIN/RESET数量与HTTP证据相符。原无条件将任意mutable字段收为latest已显著收紧，但R2列出的字段/审计关系尚未闭合。
- known-log缺失、完整行及关系metadataCAS、表锁、逐步row count、错version负向probe的精确错误码和回滚不变检查均存在。
- finally已私有保存requests/responses/sessions/unknown与browser状态(:261–264)；正常路径仍ordinary精确cleanup在creator.cleanup之前。
- 登录POST响应已解析authenticated和期望username/tenant匹配(:131–133)，不再只有status。但角色匹配布尔仍未加入；原严格UI角色和最后GET-session角色断言保留，因此不是放宽业务断言，可随R1一起补诊断完整性。

## R1 — P1：仍有先于finally的无界API/body等待，原body任务不进入pending集合

位置：A58:120–151、:161–162、:216、:242–243；observer :87–104。

具体触发：已登录后WAREHOUSE拒绝探测的 `page.evaluate` 内 fetch收到headers但body不结束，:216会无限等待response.arrayBuffer；最终GET session的:242同理。代码尚未走到capture/catch/finally，有界settleBodies及browser close根本得不到执行机会。`await loginAs`和`await logout`也未包有界控制；两个共享函数内部都有await page.evaluate(fetch session/body)，原content-area10秒不覆盖这些内部API等待。

另外bodyTasks目前只跟踪observer的 `response.finished()`；真正的 `response.json()`(:131)、page.evaluate调用及其body读取没有登记原promise。`bounded`超时只结束Promise.race，不取消原操作。当前代码可以在任务尚未实际终结时，只按requests.settled/finished集合说明caller闭合，缺少全部body操作的终态证据。

最小改法：在本A58局部把所有发起的外部API/共享登录注销观察操作统一登记原promise；保留到原操作真正resolve/reject。有界失败标closureFailed/unknown，仍继续物理close并再读原集合终态；动态pending集合在有限预算内循环drain。对上述page.evaluate和共享helper调用设置控制层期限，不修改它们的生产认证、不延长原content-area10秒、不增加重试。不能只把Promise.race包装器放进集合后在超时删掉原任务。

必要负向：拒绝探测/最终session body悬挂、loginAs/logout内部session读悬挂、response.json拒绝或滞后，必须能进入finally/发布固定失败、普通用户不删，并准确记录仍pending/已close状态。

## R2 — P1：审计配对、scope完整形态和逐阶段变化仍可被误收为自有最新快照

位置：helper:205–232；A58:153–160、:58–80。

已加计数/version并不足以补齐以下实际代码接受路径：

- :225–227仍分别检查 `operated_by in [userId,adminId]` 和 `actor_username in [username,adminUsername]`，因此错误的“ordinary UUID + admin username”配对也能通过。未强制actor_type/module/target_type，target_id甚至允许null；未验证RESET before/after generation和locked状态。
- expected.deniedReads已计算但helper不使用；额外WRITE_DENIED日志、符合宽动作名但不符合已完成请求的记录可被加入knownLogs。成功LOGIN/RESET两个数量相等不等于完整日志集合与事件账本一致。
- scopes只核数量(:217)后全收为knownScopeTokens(:231)，没有验证 `scope.user_id`、账户、`scope.session_token === user.active_session_token`、scope完整行与已保存普通session证明的对应。完整行CAS只保护其被采纳之后没有再变。
- 用户last_login_at、updated_at、last_session_replaced_at没有逐阶段允许列/时间关系，新增未知列也不会被immutable固定名单捕获；grant/current user完整初态亦是逐字段检查，没有完整对象shape约束。
- 写观察器没有origin绑定(:72–78)，login/accountSet及body键集合未核，也没有在创建adopt和阶段snapshot入口断言当前不存在unknownWrite；后者虽然最后禁止删除，仍不应把未知写入后的快照标confirmed。

最小改法：按A196:314–397的精确因果原则，在本helper核每类已完成事件的actor-id/name成对匹配、module/type/target/success/状态与完整数量；scope对照数据库active token、精确账户及原会话证明，按前次snapshot验证只变化该动作允许字段。完整snapshot被采纳前应先拒绝unknown/pending请求。正好需要的WRITE_DENIED采用精确已完成403数量，不能扩大allowlist。origin/body/一次动作绑定在本A58的请求分类完成。

## R3 — P1：外部引用只覆盖FK+operation-log，遗漏已知无FK用户归属

位置：helper:55–60、:106–124、:162、:237–249。

当前references由pg_constraint及各schema operation-log生成。项目基线很多created_by/updated_by是无FK UUID，例如V1中的md_product；这些列即使引用此用户，refsEmpty也为true。`doc_edit_lock.holder_username`、找回请求username、notification.recipient_username等“用户名命中但对应UUID不匹配”的异常关系同样不会被现有FK查询抓住。删除user可留下归属悬空，所谓“无外部引用”负向合同无法覆盖这些已知形态。

最小改法限定此helper：发现实际用户语义引用列/用户名关系，加入snapshot、lock/metadataCAS和refsEmpty拒绝；只读schema发现完整范围，未知形态拒绝，不按prefix清任何业务行。无需改A196或业务表。已有FK单列/目标类型/RLS拒绝应保留。

元数据对owned五表的trigger/function/rule/inheritance校验有效；外部FK仅记录relkind/RLS/列宽。若放行带CASCADE/SET NULL/DEFAULT的外部约束，还需拒绝未支持的DML副作用或核其触发表元数据，不能仅以当前关联行0放行。本轮没有访问DB，不声称现场实际有额外触发器。

## R4 — P1：失败DOM/图片仍可能输出普通cookie/hash与编码secret

位置：A58:168–178、:49–51、:74/:285。

DOM只raw replace普通两password及admin secrets，没有普通SESSION/token/快照hash和URI/base64/JSONescaped变体的统一集合。图片在读取/检查DOM之前就直接写verification，且仅mask password输入框；错误提示若回显秘密，图片会先公开。requests还保存原始pathname，而不是固定路由枚举。不能凭result当前主要布尔就认为失败页面输出同样受控。

最小改法：在普通session/fixture快照被观察时私有登记全部实际秘密及变体；safe result固定schema和路由分类。DOM先检查/脱敏；截图前检查可见secret内容，对相应元素mask或拒绝该图并记录incomplete，不先写再期待父scanner发现PNG。secret收集/安全构造失败只能输出最小固定诊断，不回退raw。此前建议的共享payload checker是检测器且不含JSONescape变体，不要当完整redactor。

## R5 — P1：创建后的未知写入失败没有最终完整身份/creator审计保全

位置：A58:261–264，helper:205–232。

caller-terminal保存的是caller/session材料；完整identity inspect仅在`!created`分支调用。若已创建后RESET返回500或body未完成，unknownWrite=true使后续capture/cleanup都跳过，且latest阶段snapshot可能尚不包含实际写入的RESET审计。子脚本跳过creator.cleanup不阻止标准父runner关闭已注册aux fixture，creator所写审计可能随后被删除。已补creation先保存解决了初始问题，但未覆盖此创建后失败路径。

此外helper.capture仍在一切校验通过后才persist；一旦检测到字段/审计漂移，导致拒绝的observed完整事实没有私有保全。这样可以安全拒绝删除，却丢掉后续精确恢复依据。

最小改法：校验前只保全observed事实，永不因此adopt；finally对已有identity也尝试保存最后完整行/关系/creator目标审计和原metadata绑定，失败则固定诊断+禁止删除。不要调用会把metadata重新赋值的inspect来悄悄替换冻结基线；分清“观察的新metadata”与“清理允许的原metadata”。SQL提交结果未知须独立标记，不重试删、不以异常即当回滚。普通用户及creator清理顺序保持。

## R6 — P2：精确401被一律当未知写入，失败cookie/匿名日志未保存完整归属

位置：A58:90、:130–141、:265；helper:225–227。

本候选明确将所有4xx一律unknownWrite，故已完整返回的目标401也只会保留，不会走普通cleanup；这是安全的保守选择，不能再声称失败路径身份均可收尾。401分支未读取响应安全字段或当时真实cookie集合；helper也不支持A196所示精确ANONYMOUS失败LOGIN审计。

最小要求：即使本包决定对401保守留置，也应在browser关闭前私有记录实际cookie变化/response有限投影，明确owner未证时不删除，公开标“401完整但自动恢复未证明”。若要支持已知401的精确cleanup，必须按那一次终结请求单独验证匿名actor/failed-login计数及session不变量，不能放宽所有匿名日志。此项不能通过把401改为PASS/重试/延长等待解决。

## 保持项与验收边界

- GUID新身份、真实UI创建、首次WAREHOUSE登录、403与菜单拒绝、管理员reset及新凭据登录断言全部保持。
- 完整行/关系CAS、metadata CAS、逐行rowcount、negativeCAS拒绝回滚检查是有效末端保障；R2/R3指出的是进入该末端之前的归属和引用缺口。
- 原错误与cleanup错误分别决定FAIL，当前没有提前登记PASS。
- 只需对剩余项修复后的精确diff做一次增量review及相应离线反例，不重查历史，不复跑无关97项。

root另提供旧用户安全读回：初始凭据匹配、reset不匹配、version4/gen0、两个LOGIN日志及11类外部引用0、CREATE/RESET因果记录缺失。这些是本轮收到的root事实，本审查未读取该safe文件、更未访问DB；它们不能替代旧创建归属/请求终结/完整引用与精确CAS证明。本报告不批准删除`99cc9271-c85d-4e50-9ac5-63c3baaa80e8`，也不确认旧A58重置到底命中了何目标。

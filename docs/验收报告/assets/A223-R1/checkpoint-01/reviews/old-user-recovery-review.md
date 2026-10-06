# A223-R1 旧 A58 精确恢复：来源证据独立审查

**结论：可接受为本案普通 UI 新建测试身份的等强来源证据；只通过来源判断，恢复计划仍 NOT_READY，不构成删除执行批准。**

`A223_R1_OLD_A58_EQUIVALENT_ORIGIN_REVIEW_ACCEPTED_RECOVERY_NOT_READY`

这是由冻结执行路径与多项独立安全事实共同支持的归属推断，不是 CREATE/RESET 回执，也不具有不存在的签名或原子创建 receipt。仅适用于本次 full 的精确 UUID `99cc9271-c85d-4e50-9ac5-63c3baaa80e8` / username `a58u132028`，不能推广为“按前缀/时间删除用户”。

## 冻结对象

| 对象 | SHA-256 |
| --- | --- |
| `/tmp/a223-r1-old-user-recovery-plan.json` | `3c6c516f406828e9f194e0f8f7c3e937473e1b17eae83908362a1f3b0e8953b1` |
| `old-user-inspection-safe-02.json` | `e2b2e99b8b0b11f77447ce4e59cfa3d03cbbed6daf2a01165e8aa908881d99eb` |
| `old-user-session-safe-01.json` | `0f06391955b73ed7052178fedc6fabd4fc802e8badbed402c811b99ae45f3dd5` |
| HEAD `34a1e44e` 的 A58 源码 | `3cb73990f8524f5d1ee4cf9fa59ef3349fd00bee483b3985655152a085cae465` |
| full 原父结果 | `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038` |

计划及两份 safe facts 的实际 SHA 均匹配；`git show 34a1e44e523b1f9aabae1fd5e163c089bd8c62f1` 的源码 SHA 与 frozen plan 的 A58 pin 相同。冻结任务 SHA `d13625e506a1aeecbd3184e9e6768ebe90d0dfad4376549f9b5ded0917df7bfd`、plan10 SHA `81dc95bfc7a0c49cf696a2c1694aa05b506490af3ad005741261231a4b3558ec` 均吻合。

## 为什么本案来源链足够

1. 正式父 run `feed1155f5d743b3abf9b5a45310daaa` 的 A58 窗口为 `13:20:27.103Z–13:20:48.638Z`，封存 invocation 绑定此 script；上一 A57 已于 `13:20:26.796Z` 结束。checkpoint-07 正式失败堆栈落在 A58:80 的 sharedLoginAs，而不是创建前或首次登录阶段。
2. 冻结源码为顶层顺序 await，无吞掉前述断言失败而继续到 80 的 catch。能到达 line 80，说明新建 UI 保存提示及精确 username 行、第一次登录后的精确姓名/角色/session、managed-users 403、菜单 detached、后续登出和重置提示等待均已返回。必要 helper 核对显示普通非 admin 用户名不会被自动替换成 suite admin，成功登录后也有用户名/角色/账套 session 核验。这里证明此前控制流成立，不把 toast 当作 RESET 已持久化的证明。
3. username 的时间部分与本次 entry 相容；safe facts 中唯一返回的精确 UUID 创建于 `13:20:31.412353Z`，授权行同一出生时点，均落在本次创建流程窗口。初始凭据按保存盐校验匹配、重置凭据不匹配；只使用布尔证明，不读取或披露盐、密码或 hash 原值。这不是仅凭命名相似认领旧用户。
4. 成功 LOGIN 为 `13:20:34.164512Z`，失败 LOGIN 为 `13:20:37.797980Z`，两条均精确 target 此 UUID；首次日志 actor 也相同。它们与源码第一次登录和 line 80 第二次登录的顺序、最终等待超时一致，和创建/授权/凭据事实相互印证。会话 safe facts 的 userIdDigest 与该 UUID 重新计算结果一致。
5. 冻结任务第 96、100、128 行明确 root 独占实际运行/清理、代理只读、不并发 suite 或其他数据库写入；本案承接已审的隔离串行执行边界，未发现与其相反的事实。规则本身不伪装为独立数据库写者审计，但在该既定独占执行事实下，结合上述控制流与具体数据库事实，足以将此普通 UI 新身份归于本次 A58。若出现相反的并发写入事实，须停止依赖此推断。

因此不再只是 checkpoint-07 的 prefix/time 候选。原 facts 中 ownershipProven=false/deletionAuthorized=false 是当时未作独立来源判断的快照，必须原样保留；本报告提供新的限定判断，不回写或伪造旧事实。

## 仍然缺失与不能推出的结论

CREATE/RESET 审计、创建响应 receipt、创建前完整不存在快照仍然缺失，不能补造；createdBy/updatedBy 为 null，不能宣称数据库直接记录了创建 actor。重置提示已出现不等于重置请求成功持久化，失败原因仍按另案诊断。105 表图外引用计数为 0、scopes=0、DB/Redis session=0 是只读时点的恢复可行性事实，不是来源证明，也不是“用户已删除”或“全图零残留”。本报告信赖已 pin 的公开安全投影，没有独立重读其私有完整快照或连接 DB 验证。

计划中的 **“delete 1 role” 必须精确表示一条 `sys_user_role` 用户角色关联**，即该 UUID 与已记录 role_id 的关联；不是删除 `sys_role` 中共享 WAREHOUSE 角色定义。普通用户角色与 grant 的 MEMBER 字段属于不同关系，不能据此改写共享角色或账套。

## 进入实际恢复前仍必须完成

沿计划已有保护，不增加通用框架：只对注册的精确 app 身份完成 quiescence，证明旧 backend PID 已终结并以匹配版本恢复，保持 Docker/原目标；随后重取完整私有身份图及 105 表 metadata/无 FK 标记、图外引用和会话状态。旧 snapshotSHA/metadataSHA 仅保留为本次检查证据，不能替代 quiescence 后的新鲜全行快照。

恢复事务须锁定相关关系，使用 metadata、完整行与完整关系图 CAS；保护所有非 owned 原行。只允许已确认的 1 user、1 `sys_user_role`、1 grant、2 精确 LOGIN 日志，0 scopes，禁止按 prefix、时间范围、角色名或无界 actor 条件扩大删除。负向 wrong-row CAS 必须真实拒绝并回滚，正确计划先 rollback 验证，再经具体候选独立审查后进行一次实际事务；任何行、引用、会话或 metadata 不符即停止。随后验证精确图消失及保护原行不变。

以上尚未由本审查执行或验收。计划原 `deletionAuthorized=false`、`safeToExecute=false` 保持有效；不得据本报告修改未知原用户、扩大清理范围或增加 full 额度。A220 唯一 full 仍 1/1、50 PASS/1 FAIL/121 未执行，主包未验收。

本次仅只读指定计划/safe facts、checkpoint-07 安全失败/闭合、冻结任务/计划与 git 冻结源码及必要登录 helper；未运行 DB、API、browser、suite、服务或进程动作，未读取 private raw，唯一写入为本报告。

# 第三次标准 full 包装器独立静态审查

结论：**PASS，当前候选 0 个阻断。**

`A220_THIRD_FULL_WRAPPER_STATIC_ACCEPTED`

本结论只接受下列两个候选字节，**不代表具体 plan/readiness 已接受，不代表获准立即启动，也不是第三 full 实际结果**。本次未执行包装器、测试、门禁、API、DB、浏览器或运行态操作，未读取任何 private 文件；只读源码、公开安全结果及 Git，并仅写本报告。

| 对象 | SHA-256 |
|---|---|
| `/tmp/a220-run-third-full-03.py` | `f73b81e283d5f72607a51e3d02d89c8435873ea5d5a4ff9f86d28a548cbb648c` |
| `/tmp/a220-close-third-full-03.py` | `b4e4ab7fbb2472bbe5bf5b1c0a31717e5a20dc54d7cbecb5be68614e787e7416` |
| 既定设计 `/tmp/a220-third-full-wrapper-design.md` | `64312f3819c101a1451c814e1f53a91a26dfced3fc69e7a77689987e876c0807` |

只读时 HEAD 为 `e0711b24219dd116cb8b74a8728318693906d6ad`，`git diff --name-only` 为空。当前 docs12/docs09 记录唯一 A220、主包 9/10、full 已用 2/3，以及 `user_authorized_20261007_a220_third_full` 和无新授权不得第四次；本报告不自行改变这些额度。

## 已解决的具体问题

最初 run 候选误用 `/tmp/a220-final-full-private-02`。这会触发唯一目录拒绝，也不能通过删除旧证据解决。root 已窄改为 `private-03`，当前候选与公开 `final-full-03` 各自要求不存在；第二次目录保持。close 同时增加 `formal['executionIntegrity']['strictClean'] is True` 显式断言。以下判断仅针对表内最终 SHA。

## 必要差异核对

1. **一次原 172 项标准 full。** COMMAND 精确为 `node scripts/run-regression-tier.mjs full`，没有 only/continue-on-failure；PLAN 有序 scripts 必须等于当前 manifest.full，172 个唯一入口。fullAttempt=3、usedBefore=2、allowed=3，readiness 启动前 used=2；实际启动记录累计 3。只有一个 `Popen`，没有重放/恢复/重试分支；固定 Node 路径及 SHA。旧必要 97 仅作为 readiness 前置，不用来填充本轮结果。

2. **原终态和原证据优先。** stdout/stderr 各自私有文件；process 元数据尝试和安全事件输出位于 try 内，异常后仍由 finally 等待同一个原 child。wait 返回后保存原 PID/exit/time 的 terminal，随后才检查 latest/诊断/来源。latest-after 私有原件先于这些断言保全；新 runId 必须不同于 before，不能把旧 latest 当新 full。close 在多数验收断言前保留父原 JSON；拒绝不会自动恢复或再启动。若没有新 formal 或后续取证失败，只能保留真实终态并观察，不构造父 PASS。

3. **来源及运行态接口正确。** run 绑定新 HEAD/干净工作树/实际全 sourcePins、plan/readiness 显式参数 SHA、evidencePins/reviewPins及两个候选自身 SHA。旧 Docker baseline 的固定 SHA 未变；runtime 函数承接 selected04 的真实字段 `applicationStateSha256`、`isolatedRuntimeStateSha256`，监听 PID/cwd/lstart 与 fingerprint 从新 PLAN 取值，并保留原 daemon/8 容器/11 卷和四 health 检查。公开恢复 proof `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` 的字段与调用相容。具体 plan 必须绑定恢复后的监听 4725/5030 及该 proof，不能沿用第二 full 旧 PID；本静态审查没有声称做过新鲜探测。

4. **父结果不放宽。** close 校验 full/tier/空 requestedScripts/原 172 顺序，实际 entries 只能是精确前缀；最多一个失败且位于末尾，未执行为 172−实际 entries。terminal/completion/process 同 PID、exit、耗时，父结果时间在本 wrapper 窗口，latest hash 和私有原件一致。保留实际 PID 不存在、canonical 不存在、strictClean=true、来源/运行态前后、原十项父闭合。诊断仅作本 run/script 的辅助观察，不用 raw status 冒充正式状态。

5. **A58 必须是本轮真实 child。** 从该 entry stdout 提取唯一 summary，绑定本父 sealed/available/nonpartial invocation、精确脚本、子 run 路径及 entry 时间窗口。核独立 result/summary、13 断言、4 PNG 和对应 DOM 原 hash/本子目录，分别核普通身份 exact 删除/negative CAS/residue0 与 creator 完整物理清理；另核 known writes、clients、operations0、admin/Redis、recoveryRequired=false。实际 creator forced count 如实保存。源码中 businessComplete 只在完整 reset、generation、新密码及精确角色/账套 session 断言之后成立；包装器依赖冻结的当前业务脚本，不重写其断言。旧 full02 子结果仅用于本次格式核对，不进入第三 full 的证明。

6. **A112 必须是本轮真实 child。** 同样绑定唯一 stdout summary、invocation、UUIDv4 路径、时间和 cached run-scoped identity；保留 runnerRunId 实际 null，不补造父 ID。核本次 27 CREATE/26 AUDIT、两个精确自有 acquire POST/settled200、未知及 pending/rejected 为零、CLOSED0、COMMIT 58=56业务+2锁/预留8/protected105、actor 完整闭合与最终 105/日志0/图0。九个有序 scene 必须携带本 child batch/UUID，实际 PNG 尺寸及 SHA 从本次文件取得；视觉验收仍由 root 对新图执行，旧 selected04 不是第三 full 子证据。

7. **原锁基线使用本 child 动态事实。** 实际字段是 `fixtureBaseline.protectedBefore.doc_edit_lock` 的 count/SHA，包装器检查其类型和摘要格式，并记录当次值。回执 `originalExpiredLocksRestored` 必须为整数且 0≤恢复数≤本次 baseline.count；不要求全部原锁都消失，也没有硬编码旧 37/4c760…。精确全行/微秒归属、仅恢复缺失原过期锁、事务前后 CAS 由未变 helper 执行，包装器同时要求本次完整 105 后验，不能只凭这个数值区间宣称保护成立。

8. **失败安全边界明确。** parentSafe 单列；A58/A112 各自记录本 child businessPassed/cleanupProven。其他入口失败时 `failedEntryBusinessClosureProven=null`，因此 safeToContinue=false，即使父十项和前述两项均通过。专项未执行记 notExecuted；无法绑定/不完整记 unknown，不借旧 PASS 补齐。allPassed 还必须满足本次真实 172/exit0/零失败零未执行及两项本轮专项全部通过。close 不执行业务恢复，不把父十项解释成整个 full 全部业务零变化。

## 来源边界与后续前置

本次对照的现有字节：A58 main `b2d545cdb828f8b1cc2f5efe48a3343f0eac5edf4ddf644f83c130c2958bbc02`；A112 main `0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff`；A112 helper `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a`。旧 78/PG13 和 selected04 是已审前置适用性，不能代替新 full 运行事实。

还须由 root 完成并独立审查具体 plan/readiness：冻结当前干净 HEAD、原有序 172、必要 97 精确集合及来源适用性、新授权、两次原 formal SHA、候选两 SHA/本报告 pin，以及恢复后实际 runtime proof/监听身份；readiness 从未接受改为接受不能省略该审查。suite 全生命周期禁止人工写 tracked/verification 输入，只能 root 唯一启动一次。

第一 full `feed1155f5d743b3abf9b5a45310daaa` 的 50 PASS/A58 FAIL/121 未执行和第二 full `5c16e44b2f09466f99f10de69cb26e61` 的 97 PASS/A112 FAIL/74 未执行继续保留。候选不会更新旧文件；具体计划须通过 evidence pins 实际绑定旧 SHA，不能仅凭 summary 中的历史标签作为证明。第三次一旦启动累计 3/3，无自动第四次；主 A220 最后第 10 提交仍留给真实终态，未提前认定 A220 或全部 18 包验收。

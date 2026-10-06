# A220-R12 自有编辑锁 PG 实际结果独立验收

A220_R12_UI_LOCK_PG_ACTUAL_REVIEW_PASS

结论：本次直接 PG 合同实际结果与安全闭合证据接受，0 个阻断。run `9875bfded28a4ad0b904988d865d72ae`，公开原 child PID19845 已物理终结、exit0；child-terminal 累计5.032719秒，wrapper成功终态5.318677秒。13项不同检查全部完成，原public105表前后完整行摘要保持，模型schema已RESTRICT移除，canonical在子终态及PG闭合确认后释放。

本代理仅只读本次五件公开安全回执、已审source/review并核SHA/字段一致性；没有执行PG、测试、DB/API、进程、Docker或浏览器，也没有打开private目录或原日志。该结论依据公开执行回执与精确绑定的已审源码控制流，不冒充独立再次读取数据库。

## 实际证据 SHA-256

目录：verification/a220-r12/pg-9875bfded28a4ad0b904988d865d72ae/。

| 文件 | SHA-256 |
| --- | --- |
| result.json | `7d20f03e72c549cfcfc96807f93ad17b0c52c13e0a70ea2da4626ae6c7d62517` |
| wrapper-intent.json | `50af265967011f9305e85b0a612b1dc94b9fb64927ee3df3dcd8f663ff6a28ce` |
| wrapper-child-terminal.json | `17b60a57f4d65ac4e25aca19861e1abace2f6e22e028427dc196e99953190e5b` |
| wrapper-terminal.json | `f252e30736a6bbede5d800a800c26c9689d24a6bc72a900e659c6bc229a7361b` |
| canonical-release.json | `63fe8d5b45aea8d0808fbf279fa98576a829520b5bade1f518a0bccb83383f31` |

五文件run一致，intent/terminal HEAD均为`0aa9411ece373bb2cf6407287d5c6e6882382b91`。child exitCode0/physicalChildTerminal=true；stderr摘要是空文件SHA`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`，只核公开摘要，未打开原流。result为ok=true/created=true/commitAttempted=true/removed=true/unknown=false/originalTables105；release为ok=true/released=true/childTerminalAndPgClosureVerifiedBeforeRelease=true。

## 来源及执行路径绑定

PG源码`67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8`、helper`46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a`，与result.plan及intent/terminal完全一致。wrapper当前字节`282c8ffe2948c1e685b8852b31b3db5174ba171490b6fc09a0b30c3ab1b575d7`匹配已审对象。main/preflight/offline/docs12等全部六个当前文件SHA均与intent冻结及terminal原值一致；未用后来代码重新解释旧执行。

intent的两份review pins已逐字核对：PG静态审查`0c6b2245cad33634c2a5adfa6a1e76fdb7cc3ed8c0fcdf2f89f9575ea69a47d2`，wrapper静态审查`ea1c7c7094f9c2b947aae2df1359ca4456413faffe221a00bd190ede480f4f18`。精确Node/SuiteClaim源和恢复后runtime proof仍由intent固定。已审包装器只创建一个child，冻结PG/helper SHA经argv传入，原child-terminal先保存再assessment；成功路径之后才允许release，无目标SQL重试或自动恢复。

## 13项范围与结果

实际checks数组为13条且无重复，依次为：起始owned-lock空集；精确原过期锁允许恢复；wrong balance version；wrong business row；wrong owned composite lock；原锁新增；原锁同key替换；原未过期锁丢失；外部精确UUID引用；完整ROLLBACK；目标一次COMMIT；public105原行保持；精确schema移除。前三类原锁变动同时经过JS拒绝及实际PG CAS拒绝，负向修改精确还原后完整capture须回到initial。plan.checks九条聚合描述没有被误算成执行计数。

本次实际使用7列复合键doc_edit_lock模型，两个owned锁与原expired/live锁，真实生成SQL的前置/后置路径已走通。精确绑定源码在追加COMMIT通过项之前严格检查回执：runOwnedRowsDeleted9、businessRowsDeleted7、ownedLocksDeleted2、originalExpiredLocksRestored1、reservationReleased8、protectedTables12；随后要求完整owned图为零、protected与originalLocks均等于最初原锁基线。回滚使用同生成器且terminal为ROLLBACK，完整图保持。库存模型onHand100保持，available82→90、reserved18→10、version8→9，更新时间由事务内完整after-image约束；号码与actor日志保持。

9行是随机schema内7业务＋2编辑锁模型，恢复1条模型原过期锁；不是selected02真实58行恢复，也不是新增真实25订单/UI生命周期验收。目标cleanup COMMIT仅一次；setup、负向构造/还原和最终teardown本身另有事务，不把整个合同描述成仅一条COMMIT。

目标COMMIT之后原public105表完整count/digest相等；teardown锁住12模型表，核初始schema OID/owner、完整metadata/ACL和全行摘要后DROP TABLE/SCHEMA RESTRICT，终态再次确认schema不存在、public105摘要相等。public105为只读前后保护，不是这次模型SQL锁住或修改105张真实业务表。

## 资源与闭合边界

公开intent/terminal的监听身份逐项相同：backend4725/8080、frontend5030/5173，cwd分别为本仓库backend/frontend，startedAt分别02:46:37/02:46:45。此前恢复proof SHA`35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`、app-state SHA`9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7`由已审wrapper固定并实际前后检查；成功terminal沿代码意味着注册组、health/fingerprint及原资源守卫完成。资源回执为8容器/11卷/unchanged=true，未重置原Docker基线。canonical-release是沿既有exact owner/devino释放成功后写入的回执，不是仅依据child退出推断锁消失。

本次PASS只收束新锁分支的直接PG合同，不等于新A112 selected或R12最终验收。原首PG失败及其schema收束、旧8项PG、两次selected FAIL和恢复、A220两次full FAIL均保持；R12当前4/10，root可准备第5源码检查点。主A2209/10、full2/2、原18包12/18不变，无新selected/full执行或额度。

# A220-R5 源码独立只读审查

结论：当前冻结源码静态 PASS，未发现剩余 P1/P2 阻断。可以进入 root 已授权的针对性验证及标准入口；本结论不代表运行通过，也不证明实际 Docker 总数必然低于 1024。

- 基准：本地 HEAD 924e0160（R4 未验收检查点）。审查对象：scripts/a220-document-role-regression.mjs，SHA256 e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b。
- 方法：读取当前 docs09/docs12/CLAUDE.md、git diff、直接相关源码与既有 guard 的 psql 参数规范；未执行测试、SQL、DB/API、浏览器或服务操作，未导入被审模块，未修改仓库。

## 已核实的保护

1. **相邻读取合并保持完整对象与断言。** 64–73 行保留固定 docker/psql、-X/-qAt/ON_ERROR_STOP、32MiB 返回限制、UTF8 小于 120KiB 硬检；combinedRead 只把既有只读标量 SELECT 放入同一 jsonb_build_object，没有缓存读回值或新增执行参数。adopt（228–234 行）仍比较未授权表、原日志逐行及完整 registry；deniedWrites（438–467 行）仍有请求前后完整 snapshot、服务端时钟、拒绝日志逐项核验。同一 SELECT 的观察点比原先分开的调用更一致。

2. **原 schema 名单固定，实际名单及所有摘要仍新鲜读取。** 98–117 行首次两次读取间亦严格核对名单；后续从 protectedBefore.business 提取原 schema，仅排除本 run 已登记 fixture 的 schema。当前 sys_account_set 名单在同一个查询中重新读取，并 strict deepEqual 原集合；新增/删除原 schema 不会被固定查询名单掩盖。原 schema 的每张受保护表、admin、原角色/permission/catalog 摘要仍逐次从数据库计算。标识符继续通过 identifier 校验，未知表/删除表会失败。这里固定的是名单，不是业务结果。

3. **锁释放前后和所有权没有缩减。** 702–729 行保留当前 actor/cookie、精确 header 或同 actor 已确认 DELETE receipt、acquire receipt、holder 名称、所有锁未过期、释放 API 的精确响应；合并后仍重新核对完整锁集合，释放后核对剩余锁集合与完整业务 snapshot。服务端 clock 与锁集合现在同次读取；没有免除过期锁或无 header 锁的证明。

4. **角色删除依赖与事务内 CAS 保持。** 746–770 行只把事务前完整 role/permissions、user-role 数量、role-code grant 数量合并；拓扑 metadata 校验、身份先关闭、四表锁、事务内再次核对完整角色/permission/两依赖、实际删除数量与删除后读回均保留。并未用一次合并的预检替代锁内 CAS。

5. **COMMIT 后仍读完整 snapshot，且失败闭合。** 772–816 行保留清理初始 metadata/registry/空锁/全表核对、每批之前完整 snapshot、最多 40 行、完整批行 CAS、同批自引用的精确豁免及其它引用拒绝、事务内无锁/拓扑/registry 校验和实际 DELETE 数量。唯一新读回放在明确 COMMIT 之后；固定 psql -qAt 不生成命令状态标签，最终唯一行结果交 JSON.parse，现有 guard 的 normalizedPsqlArguments（741–801 行）保留并接受同一个 -c 参数，没有增加或绕过能力。SQL 执行或 JSON 解析失败都进入 unknown=true 分支；提交后失败不能被误当成回滚完成。

6. **RECEIPT 顺序窄修已关闭。** 最终 806–814 行先验证 after 与 planned 完全相等；失败置 unknown，追加仅 UNVERIFIED/exact-business-delete-observation 的完整 after 并私有持久化，抛错且不推进 expected。正常分支才写成功 RECEIPT、持久化并推进 expected。persist 自身失败仍置 recoveryFailed，后续 cleanup 不继续。符合 docs12 的“全表 after 比较→RECEIPT”合同。

## 范围和后续责任

完整 diff 未改四域/六角色加管理员的 28 组循环、业务 check、截图/CSV/PDF、登录退出、session/tenant、库存、owned actor、最终角色/schema/保护检查；既有 97 断言、46 图、8 CSV/8 打印对应路径没有删减。产品、shared helper、guard/1024、manifest 不在本轮源码 diff 中。只读容量观察是当时基数，不是外部并发变化的上界。

188+32+21=241 是原路径预期节省口径；其中原未到达角色删除的 12 次不能重复从原已消费 1024 中扣减。本审查确认这些调用合并保留原检查，不把该数字当成本轮实测。root 仍须保存真实标准入口的完整业务与自动收尾、实际 intent 计数及余量。R4 原 parent/child FAIL、人工恢复边界、R4/R1/主 A220 未验收、必要 97/唯一 full172/75 差集、整体 12/18 均保持。

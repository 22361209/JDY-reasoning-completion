# A220-R6 / A196 一次 DROP 程序独立静态审查

首审状态（保留原发现）：**暂不批准，1 项 P2 输入绑定缺口待修；下方修正复核已关闭。** 本次仅阅读源码及已审查的 inspect 证据，没有运行/导入恢复程序，没有任何 DB、Docker、Redis、API或进程操作。

首审程序 `/tmp/a220-r6-drop-owned-database.mjs` SHA256：`43f896a78760caacb76be5a9f5d5794e21d90d59adb9088c7615476491afeac5`。

## P2：A200 实际 commit 回执 SHA 可被空字符串跳过

- 程序20行调用 `priv(fixedReceiptPath, process.argv[2])`，但未验证参数格式。
- `/tmp/a220-r6-context.mjs:17` 的条件为 `!expected || sha(b)===expected`；因此显式空字符串作 argv2 时不做 receipt 字节哈希核对。与此同时 argv3 可以提供正确review哈希，使21行仍通过。receipt仅有 ok/mode/13行/readback/runId字段检查不能代替已批准的实际回执SHA。
- 最小修正：任何 mkdir/verifyClaim 前要求恰好两个CLI参数，两个均匹配 `/^[0-9a-f]{64}$/`；随后保留原字段和哈希检查。不要放宽 priv 或改共享helper，不需重做原136来源审查。

## 其余已核对路径

- 唯一固定库名/OID、原preservation index与0008输入哈希、确认创建/marker/无历史DROP、两个固定namespace均绑定（14、22–24行）。136原source逐项重算；不import A196入口，不跑迁移。
- 维护连接name OR OID查询、完整标记后对象及原maintenance比对，name/oid各1且连接0；目标连接再确认name/OID/owner/marker/postmaster，存在表的active/scopes必须0（15、25–29行）。原inspect两表均存在且0的实证适用；程序仍按原部分迁移合同显式查存在性。
- Redis只scan两个已固定namespace并强制keys.length=0，无Redis写；lsof仅接受无监听，失败不当作空（16–17、29行）。
- verifyClaim使用先前已读context对原owner、真实子ledger/ACK、原容器身份和活controller验证；30行再次verify后维护完整查询必须与before完全相同。DROP紧前零连接成立仍不是原子服务端OID CAS，程序33行如实记录该限制。
- before/intent私有落盘后才attempted=true；只有34行一个固定dropdb调用，无force/if-exists、无循环/重试。任何command异常立即失败并私有保存诊断，原失败不能转成功；需要另行只读观察，不自动再次DROP。
- 成功命令后分别确认name/OID为0、连接0、maintenance与其它pg_database整行不变；Redis0及监听/活claim再次检查。只有全部完成才写receipt；不会释放canonical或改变原A196 FAIL（35–38行）。
- `otherDatabases`覆盖pg_database行，不等于非目标库的全部业务行或共享注释；后者整体保护仍由本包A200/父终态核对负责。本DROP只删除明确新建库，不存在事务内rollback，不声称消除了名称DROP窗口。

修上述P2后可窄复核，绑定最终程序SHA再给正面批准结论。首审版本没有批准标记，不可用作执行输入；最终状态以下方修正复核为准。A200实际commit回执尚未由本agent验收或执行；修后程序仍须收到root固定的真实回执SHA并核对字段。

## 修正后窄复核：P2 已关闭

最终程序 `/tmp/a220-r6-drop-owned-database.mjs` SHA256：`00d14e749c58987fadec4c16326cef84d30568b3d6ba6c5298af3c9728bb8426`。

当前19行在创建out和调用verifyClaim之前明确要求 `process.argv.length===4`，两个参数均通过 `/^[a-f0-9]{64}$/`。空串、缺失、非法格式及额外参数不能进入后续receipt读取；已验证格式的SHA继续传入原priv作实际字节匹配，原A200 commit字段检查、review哈希与程序SHA绑定均保留。读取当前源码确认仍只有一个固定dropdb调用。

**OWNED_DATABASE_DROP_APPROVED**

批准范围仅上述最终SHA的一次性程序静态实现，须由root传入真实且独立读回匹配的A200 commit回执SHA及本最终报告SHA，并通过程序的全部即时身份/活claim/无连接/无会话/Redis空/无监听条件，才可执行一次DROP。该标记不代表已发生删除，不替代实际命令回执和终态review，不授权重试或canonical释放。

本次修正复核没有运行程序、语法门禁或任何环境操作；原inspect与历史FAIL没有改写。未复审root同步修改的A200 business程序，该部分由其独立审查负责。

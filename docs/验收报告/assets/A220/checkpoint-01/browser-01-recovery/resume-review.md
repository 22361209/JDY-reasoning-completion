# A220 final resume 独立静态审查

**结论：静态 PASS，未发现 P1/P2。** 支持 root 使用新claim，显式执行 inspect → rollback → commit；这不是运行通过结论。Release仍须实际V2 commit验收且resume controller退出。原root-01 identities FAIL、root-02 inspect FAIL和原browser FAIL全部保留。

冻结源：

- `/tmp/a220-final-resume-controller.mjs` SHA `97e5044df9c80ab60fb88200e7e5653aaa00bd86687185eb74f83a80081b00dc`。
- `/tmp/a220-assert-final-resume-claim.mjs` SHA `2b0f98e5c33f5c18b424ac51f6ab6987e572dc0c7e3af8374e6861d6b4c3cdec`。
- `/tmp/a220-recover-owned-final-state-v2.py` SHA `8640be6426ac592bd277e45c935c61a7f9100cfda376cccfe6fc4421dba121c4`；其grant差分另见 `/tmp/a220-final-v2-independent-review.md`。

本轮仅只读源码与固定证据，不执行恢复、DB、API、Docker、服务、测试或Git，不修改仓库；仅写/tmp审查报告。

## 接线与恢复范围

1. Checker第18–32行固定prior auth真实路径/SHA、旧controller9baf/旧checker bca9/旧Python aa6来源，并调用旧loadFinalAuthorization验完整business/quarantine/identity proof链。额外要求实际root-02 PID72132/epoch6已退出、精确closure SHA、7 targets、suite fence CLOSED/active0及固定grant诊断。**只读核实实际auth SHA591dfe49…、closure SHA79741f91…、7targets、3actor closed且deleted/absent、residue四项0/suite保持/fence0均与源码所需相同。** 是否进程退出仍由启动时实时校验，本审查未探测进程。
2. Controller第20–23行由prior.proof回到原owner/ledger/baseline上下文，7 targets必须与root-02一致，取得全新holder/fingerprint/epoch claim后实时proveFinalClosure。后者要求三个actor已不存在及关联表0、原suite tombstone完整投影不变并只CLOSE_AND_DRAIN当前suite fence。没有重复identities、login、OPEN、new user或伪造ledger CLOSED；正确绕开已闭合身份无法再满足quarantine.after的旧入口。
3. 第24–30行新authorization保存新controller/checker/V2 Python来源、新claim和精确grantIds；旧identity/business/quarantine八个证据字段逐个原样继承，并固定priorFinalAuthorization和diagnosis来源。Checker第35–44行重新核所有字段、状态文件和源SHA，返回`proof:prior.proof`包含quarantine，可供release-v2继续重建7 targets。不能用旧auth冒充新源码授权，也不要求旧闭合证明的controllerPid等于新holder。
4. V2 Python第11行指向独立resume checker。Controller导入的每个符号均有直接或re-export来源。Checker第34、57行统一realpath后的/tmp路径和CLI main；从controller import不触发main，Python resolve后的authorization可接受。第50行要求当前checker的父Python之父就是授权controller；第51–54行核新snapshot-binding、run/schema/V2 SHA、grantIds和当前holder活跃claim，授权文件结束时SHA再核。返回JSON与Python claim所需phase/run/schema/snapshot/admin集合一致。
5. Controller第37–44、51–60行只允许ready→inspect→rollback→commit；明确人工输入的authorization/snapshot/rollback SHA相交。Inspect必须roles6/grants1/tables92、精确私有路径和V2源；snapshot及receipt都要求唯一批准grantId，roleIds/tableNames互相一致。Python又完整比较同份rollback receipt，不会拿root-02失败inspect产物推进。
6. 第46行spawnSync期间controller保持存活；执行前后重新proveFinalClosure。目标schema成功DROP后旧原始上下文仍只依赖公共身份/owner/ledger及已保存proof，后验不会因schema已不存在而必然失败。新Python的六role/92表/唯一grant/account边界未扩展。
7. 第11–14、47–49、65行保留私有错误message/cleanup/AggregateError和child全部stdout/stderr，脱敏当前claim capability，wx/0600落盘；公开输出仅stage/安全码/私有路径/是否落盘。JSON解析失败也附子输出；未把此前缺失HTTP原文的问题继续掩盖。第12、35、63、65行stop、EOF、异常关闭stdin并保留claim；不自动重试/释放。IO错误仍需独立读回，不能承诺无未知态。

## V2 grant修正承接

V2从固定001-owned只允许唯一批准grant完整行，初始3用户集合为creator/parent suite/原admin。现场与锁内均完整CAS，保留实际adminDigest且排该grant的摘要必须等于创建前baseline；SQL文本SHA比较使用text literal。Public105只额外排这一grant UUID；显式DELETE UUID+account并核1。Rollback完整恢复before；commit grants为空、实际admin摘要回baseline，其余许可变化仍仅六role/92表/本account。以上差分已独立审，未执行。

下一步仅由root真实验收新inspect、rollback、commit及controller退出；待release-v2源码与新receipt接线完成后才具备释放前提。此次静态PASS不会修改任何历史FAIL，也不预先宣称资源全部恢复或canonical lock已释放。


## Needle失败后的单行修正复核

旧V2 `8640be64…` / checker `2b0f98e5…` / controller `97e5044d…` 已完整保存在 `/tmp/a220-final-resume-attempt-01-sources`。Root实际resume第1轮在 `normalized admin grant query missing` 停止，未执行final DB变更。**此前静态PASS没有逐字确认adminq与replace needle一致，所称“替换只影响grants”没有证明替换确实发生，属于审查覆盖遗漏；原失败保留，不以本修正覆盖。**

本次逐字diff核对：Python仅第106行由不存在的 `WHERE g.user_id=u.id)` 改为真实完整段 `FROM public.sys_user_account_set g WHERE user_id=u.id)`，替换后在同段追加精确 `g.id<>批准UUID`。整段只属于grants子查询，不会匹配roles/scopes相同的未限定WHERE；guard仍要求结果不同于原query。新Python SHA `8e63268cecfb08118667dcd4cd4e80b4a467053a4068524f64330f8081a71b4b`；checker只更新F.pythonSha，SHA `30e7237db0af2038827af99860cca204e316056c93dbac91d34fe4c099eb2e9e`；controller保持 `97e5044df9c80ab60fb88200e7e5653aaa00bd86687185eb74f83a80081b00dc` 字节不变。

Root另报告已从实际源码AST提取adminq，证明needle出现一次，并真实只读执行“排唯一grant”摘要等于baseline，actual摘要仍含该grant；这是root执行证据，本审查未发DB查询。

本次只读核到当前真实结果文件：

- `/tmp/a220-final-resume-inspect-root-02/inspection.json` SHA `3bd670b5a080e77f506446233b7f0ed2c271045b06bcbed23be9fe385c413e58`，scriptSha绑定新8e63268c，grantIds精确1、roleIds6、tableNames92。
- `/tmp/a220-final-resume-rollback-root-02/receipt.json` SHA `413ca2fc46443198d7c6c947da92bc1572b582ad56500f477c56652e22a0fd20`，snapshot为上述3bd670、authorization为 `86baf908001ed22456b6226970e1ff551d678ad5344dedd1336b82d7c8c84481`、checker为30e7237d，allRestored/externalUnchanged均true，grant/role/table集合一致。

**该窄修未见commit阻断，支持root沿当前授权新claim执行commit。** 未预先声称commit已成功，release仍需真实commit验收和controller退出。全程未运行测试、恢复、API或DB。

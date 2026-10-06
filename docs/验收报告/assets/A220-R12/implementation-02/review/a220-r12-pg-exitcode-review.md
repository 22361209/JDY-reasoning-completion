# A220-R12 PostgreSQL -c 负向退出码窄审查

结论：同意将本合同`refuse`对受控`psql -c` SQL拒绝的期望退出码由3精确改为1，继续要求signal=null、对应精确CAS marker以及fresh capture与before完整相等。只能用于本脚本固定`-c`调用，不能泛化为所有psql模式、不接受任意非0或同时放行1/3。本轮未改源码、未重跑门禁，也不把原失败改为负向PASS。

## 绑定与实际边界

当前`/Users/linzhenyue/Projects/JDY 推理补完/scripts/a112-owned-fixture-pg-contract.mjs` SHA `b358385340180e2ccb3180d03043b8d70d99f05f8b755d602cf36fd96989b755`。

只读公开`verification/a220-r12/pg-1407385bb11742e485766c83f302fe3d/result.json`，SHA `f0a7560f871f33cfeadd3a80b57165a3985e16d3ecc0227d77cd7d211d4cc87d`：ok=false、created=true、commitAttempted=false、removed=false、unknown=true；checks只含空owned保护一项。没有第一negative的完成检查，没有ROLLBACK/正确COMMIT/schema teardown成功证据。

root保全的额外实际安全事实：本run子进程28755已终结、claim保留；首次negative实际返回status1、signal=null，stderr为A112_CONTEXT_CAS_REFUSAL，脚本因1!=3而退出。本报告未读取该stderr的private原件，明确将这些具体字段归于root提供的安全投影事实，不能称本代理另外连接PG验证。

## 直接代码原因与最小修复

- 33–36行固定调用`docker exec ... psql -X -qAt -v ON_ERROR_STOP=1 ... -c statement`，execFileSync把子命令实际status传递到catch。
- 104行wrong.balance.version+=1，生成同一个完整cleanup SQL；它在context/full balance比较处精确拒绝。本次实际status1与marker组合表明预期CAS拒绝已被报告，但其后完整图不变尚未验收。
- 75行在检查signal/marker之前硬断言status=3，所以首个status1使控制流立刻抛出；77行fresh capture比较和checks.push都没有执行。135–138正确保留unknown并拒绝自动清理。问题是合同对固定-c调用的退出码假设，不是据此修改生产SQL/CAS。
- 最小源差异只改75行`assert.equal(error.status,3)`为`assert.equal(error.status,1)`，可加短注说明此分支验证固定-c模式的受控SQL拒绝。保留signal=null、包含该用例固定完整marker、`assert(rejected)`、fresh capture deepEqual，以及全部后续guard。禁止把`ON_ERROR_STOP`移除、改stdin/-f、取消异常、只凭exit非零计负向PASS，或为通过测试放宽所有SQL错误。

psql对单条-c执行路径与读脚本路径的失败码不能机械等同；这里接受1的直接依据是本次同一调用形态的真实终态及精确拒绝标记。常规本机只读查找`/opt/homebrew`、`/usr/local`、`/usr/share/man/man1`及相关doc/PostgreSQL目录，没有找到可读的独立psql官方手册/客户端源码。依任务边界，没有执行psql --help、Docker或DB，也没有联网/浏览器扩查。因此本报告不声称已独立取得本机官方文档或已核本机客户端版本；若后续需引用其官方-c分支实现，应使用root已有安全文档摘录，不能虚构来源。

## 原现场与新来源验收

原run必须保持FAIL和unknown。`commitAttempted=false`仅指正确cleanup COMMIT尚未尝试，不代表模型schema未创建，也不能替代刚才失败SQL之后的fresh完整图证明。12表schema的恢复必须继续使用其初始schema OID/owner/ACL/列约束index/trigger及全部行摘要，证明无未终结SQL调用者后，由root另审具体全图CAS/RESTRICT收束；本报告不授权按schema前缀清除，不把status1 alone当恢复安全证明。

根在精确收束旧run、修正源码并冻结新SHA及独立wrapper后，才按其连续授权启动新run。新实际门禁应证明3项精确负向都为status1+各自正确marker+完整图不变，然后原ROLLBACK、一次正确cleanup COMMIT、105原表保持和owned schema teardown全部成立。错误marker、signal、连接/transport失败或fresh图不同仍必须FAIL/unknown，不能自动再写。

此前静态review未识别-c退出码假设，现据实际证据纠正该点；不能拿此前static acceptance冒称本次实际成功。未运行任何测试/DB/API/进程、未读取private或修改repo。R12 full0、主A220 9/10/full2/2、原18包12/18及原两次full失败保持。

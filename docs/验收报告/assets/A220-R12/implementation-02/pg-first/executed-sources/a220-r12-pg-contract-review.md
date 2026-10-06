# A220-R12 自有夹具 PostgreSQL 合同独立静态审查

A220_R12_PG_CONTRACT_STATIC_ACCEPTED

结论：当前候选静态PASS，所指出的身份字段、空owned同表保护、完整metadata和owner初值问题均已关闭。该标记仅接受下述两份精确源码；root另行冻结/独立review wrapper并核运行前置后，才可执行既定一次PG合同。本报告不是实际DB/事务PASS，不是A112 selected PASS，不增加full额度。

- `scripts/a112-owned-fixture-pg-contract.mjs` SHA-256 `b358385340180e2ccb3180d03043b8d70d99f05f8b755d602cf36fd96989b755`，15315字节、139行。
- `scripts/helpers/a112-owned-fixture.mjs` SHA-256 `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52`，32721字节、407行。

仅只读这两源码、SuiteClaim/README及当前docs12/plan直接条目，未执行任何合同/测试、DB/API、Docker/浏览器/进程，未读private/实际owner.json，未改repo。原PG候选13782d4b/68cbdede/1f9d781d不是本次接受字节。

## 身份、来源和预算

19–25行默认只输出plan；执行必须显式`--execute-reviewed`并传入与实际脚本/helper相等的SHA，run须32hex。实际owner读取后精确要求operationId=run、kind=A220-R12-PG、workspace=root、pid=process.ppid，与`prepare-isolated-capability-fixtures.py:239–269`的SuiteClaim operationId/nonce/pid/workspace形状一致。wrapper须在acquire前设置该kind、直接启动此Node子进程，并持续拥有原claim；不能使用默认A210-R1 kind，不能将runId冒充实际operationId。本轮不读取私有owner，不能声称实际claim已经存在或通过。

README:13–15和docs/README:9–13将实时范围/预算指向docs09/12；docs12和R12plan:52明确一次必要真实PG事务合同，58行允许本脚本/helper路径。脚本plan预算full0/selected0正确表示本PG不占标准full/selected，也不替代该一次PG授权。R12当前第1/10、full0；主A220 9/10/full2/2，原18包12/18和原失败不变。root报告实际offline28已PASS，但本轮未读其回执、不重跑、不冒称独立验收。

## 隔离范围与生成器复用

26行以randomBytes(8)生成64位随机suffix，固定`a112_contract_<16hex>`schema；80行先确认不存在，82–97在一个事务中创建该精确schema/12个测试表并写入自有模型数据，随后固定schema回执。不是CREATE IF NOT EXISTS后借用旧schema，也不按前缀清历史对象。

62–68直接调用实际`buildA112CleanupSql`，只将固定测试表的`public.%I`及quoted/unquoted qualified引用改到随机schema；保留原CAS、JSON/digest、删除顺序、补偿与terminal生成逻辑。清理器中的public metadata context与public.digest不改。27行另外构造ownMetadataSql，仅替换metadata查询的nspname公共限定，使同一metadata表达式能绑定自建schema；并没有将原清理SQL全部全局改成新search_path。

公共105表只作全行摘要读取，45/49行固定表清单及公共摘要，79行冻结before，119和132行分别在补偿后、schema teardown后对比相同原表完整摘要。实际被锁/清理的模型有12表，生成器回执protectedTables应为12，不能宣传其内部事务锁了公共105表。105原表保持是独立前后读证据，不等于标准suite父十闭包。

## 负向、回滚、一次正确提交

当前预计8组checks（是否实际通过以运行回执为准）：

1. 空owned的doc_edit_lock同表有一条真实protected sentinel，初图0/protected count1；inv_stock_txn另有NULL source sentinel，初图1/protected count1。避免此前“空表+另一表sentinel”无法覆盖空owned漏原行的问题。
2. 改预期完整balance.version，要求真实psql exit3/无signal/精确CONTEXT_CAS拒绝，并fresh capture全图不变。
3. 改预期owned sales_order摘要为错误sha，要求真实EXACT_ROW_CAS拒绝和图不变。该项是错误完整行摘要反例，不声称曾实际改写业务生产行。
4. 向自有测试schema的protected_sentinel放精确owned UUID，重新冻结该含引用图，要求EXTERNAL_REFERENCE拒绝，随后按精确id/值还原模型并与initial比较。
5. 使用同一个完整生成器的ROLLBACK terminal，验证固定回执及完整图/余额/元数据不变。
6. 正确cleanup仅尝试一次COMMIT，先journal意图/attempt，再journal返回receipt和after，精确7个自有模型行归零；onHand100保持、reserved18→10、available82→90、version8→9，updated_at推进，序列/actor日志/protected/context保持。
7. 105公共原表全行摘要保持。
8. 完整schema元数据/行CAS后的RESTRICT teardown，回执与schema不存在、105公共原表保持齐全。

这里“一个正确COMMIT”指清理生成器的单次成功路径；setup、构造/撤销引用反例、teardown另有自己的受控事务，报告不得写成整个合同只出现一次SQL COMMIT。模型只含7个owned行，不是完整25订单+通知+报价、真实业务HTTP或全部FK/lifecycle语义；完整业务调用与全部表格断言仍由后续selected入口证明。

## 自建schema删除授权

61行schemaIdentitySql读取OID/owner/table列表；99行在创建回执后立即冻结initial、ownMetadata、metadata并私有保全。120–121之后只比较该初值，不能用清理后的owner替换初始expected。共享metadata表达式现还含schema owner/ACL、relation owner/ACL/persistence/tablespace、表OID、列类型/默认/identity/generated、约束、索引、trigger定义。

124–128在同一teardown事务中ACCESS EXCLUSIVE锁定已知测试表，CAS初始schemaOID/owner及完整ownMetadata，再核每表完整当前行摘要；只DROP这12表RESTRICT，再DROP精确schema RESTRICT。新对象或依赖不能用CASCADE顺手清除；table换OID、改列/约束/index/trigger/owner等会拒绝。最初owner晚取缺口已关闭，本次不再要求新层或重复门禁。

## 失败闭合与执行前提

71–77只有精确预期SQL拒绝及fresh图不变才计负向成功；其他错误统一进入135–138，unknown=true并私有保全，公开只输出固定失败，不自动重试或DROP清场。遇到创建/提交/teardown回执不明，claim保留和真实远端调用终结必须由尚待审查的wrapper负责；本脚本的unknown/result不等于已证明远端进程终止。没有标准父runner/十项收尾，不能借本静态marker宣称它们通过。

33–36所有SQL走psql -c、ON_ERROR_STOP=1、UTF-8严格小于120KiB，无stdin或凭据读取；生成器另有同等上限。源码采用现有`jdy-erp-postgres`/jdy_erp目标，运行前wrapper仍须核这是批准的原隔离容器/DB来源、原8容器11卷/健康/源码pins、独占claim及真实child终态，不能仅凭容器名或本报告授权写入其他库。

本轮没有执行生成器计算SQL实长，更未执行数据库。root尚未运行PG/newselected，实际PASS及耗时、schema删除/原数据保持、source前后稳定应由唯一后续实际回执另审。所有unknown失败保留原失败事实；不增加A220第三full。

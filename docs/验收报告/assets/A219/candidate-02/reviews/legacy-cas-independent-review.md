# A219 legacy CAS SQL 长度窄修独立审查

结论：本次候选静态审查通过，未发现 P1/P2。候选通过单份完整 before JSONB 变量及三个确定路径的 jsonb_set 表达更新后预期，没有放宽原有完整 CAS 或 SQL 长度上限。此结论仅覆盖候选代码；未执行 SQL、测试、浏览器、数据库或服务操作，不代表本轮专项或恢复已通过。

## 审查对象与 SHA256

| 对象 | SHA256 |
| --- | --- |
| 当前仓库 scripts/a219-purchase-return-replenishment-regression.mjs | 846fc3095727fa587e0eb59b315d5e34913b6b1ac8609a123d34188f5ec4cc66 |
| /tmp/a219-legacy-cas-candidate.mjs | dd2e426b4571293f49b5d97d3989daff31e17ea4fe060e9656f9b2d71ce43ac4 |
| /tmp/a219-legacy-cas.patch | 35dd31186ed0b0a8e9272b2cdd1871bfa5604e807e75e76bbe0dacf58399766e |
| /tmp/a219-legacy-cas-offline-result.json | ac3f87a87cb504699866faf032d5da8492d186e0162b11984ad3e723af4772c4 |

以上哈希已在本次只读审查中重新读取；直接比较仓库文件与候选，变更仅为 fullCas 的可选变量表达及 simulateLegacy 的单份预期变量、三个数组位置检查与三个 jsonb_set。没有产品源码、清理 SQL 或其他路径的变更。

## 约束保留

- 候选 562–575 行：fullCas 仍逐一比较 businessTables 的全部 14 张表，比较对象仍为按 id 排序的完整行 JSONB 数组；simulateLegacy 更新前后各调用一次，共 28 次完整表比较。元数据及 public.sys_account_set 完整 registry 各比较两次；没有截取列、忽略字段或只比较计数。
- fullLocks 保持原样：14 张业务表按固定顺序 ACCESS EXCLUSIVE，目标 registry 行 FOR UPDATE；编辑锁表 SHARE ROW EXCLUSIVE 及其完整快照比较保持原样。元数据保护、客户端 drain、初始 expected 完整比较和目标单据无编辑锁断言均保留。
- 候选 887–892 行三个 UPDATE 仍只修改 replenishment_basis、received_qty、in_status，仍按精确 UUID 定位并各自要求 ROW_COUNT = 1。它们仍处于同一 BEGIN/DO/COMMIT 内，异常无吞掉处理。
- 候选 859–862、900–909 行：独立 structuredClone(before) 的 JS predicted 仍只更新同三个字段；INTENT 仍保存完整 before/predicted、registry、锁及元数据；SQL 后仍完整回读并 deepEqual(next, predicted)，复查 registry 和编辑锁后才 confirm。没有以数据库当前结果反向生成 JS 预期。
- sql 的 UTF-8 长度严格小于 120 × 1024 guard 未改；未知状态、异常保留现场、清理和其他非变量 fullCas 调用均未改。

## SQL 与索引语义

1. rowById 先断言 UUID 匹配恰好一行，返回 before 数组中原对象；indexOf 对该原对象得到正确零基位置，不依赖新对象引用。新增 Object.hasOwn 保证要替换的字段实际存在，index >= 0 后转十进制字符串供 JSONB 数组路径使用。
2. JSON.stringify(before) 保留数组顺序，tableRowsSql 的 ORDER BY id 保证 CAS 比较使用稳定顺序；三个 UPDATE 不改变 id 或行数。因此前置完整 CAS 通过后，三个固定索引仍指向预定记录。
3. DO 的 DECLARE 中未加引号的小写 a219_expected_rows 与 fullCas 生成的双引号小写同名标识符相同；表达式中的该标识符可解析为 PL/pgSQL 变量。引用处不引入新的 FROM 列命名冲突。变量经 identifier 白名单处理，表键仍经 literal 转义。
4. ARRAY['表名','零基索引','字段'] 可作为 jsonb_set 的 text[] 路径。三个路径的中间对象和末级字段由前述断言及 before 结构保证存在，create_if_missing=false 不增加新字段。'null'::jsonb 对应行 JSON 中 SQL NULL；'100'::jsonb 对应数值 100；to_jsonb('ALL_IN'::text) 对应字符串 ALL_IN。
5. 变量在前置完整 CAS 后仅依次变更这三个路径，后置完整 CAS 仍覆盖全部其他行和字段，包括日志、库存、应付、来源、版本及时间。候选中没有动态根据 UPDATE 实际结果放宽预期的逻辑。

以上为源码静态判断，未声称经过 PostgreSQL 解析或事务执行验证。

## 已有离线证据与边界

读取并核对现有离线 JSON 记录与本次对象哈希一致。其历史快照包含全部 14 表、19 条操作日志；记录原 SQL 为 128401 字节，候选为 94734 字节，候选距 122880 严格上限为 28146 字节；模拟增加 10 条完整日志时为 101947 字节。记录还给出 28 次表比较、2 次元数据比较及 2 次 registry 比较，和源码结构一致。

本审查没有重跑该离线构造器，数值属于所提供离线证据。其有限 JSONB 投影检查不等同于 PostgreSQL 运行；冻结历史快照下 deleteOwnedBusiness 的 99515 字节也不能证明未来最终快照清理 SQL 的长度。后续恢复、最终态核对及实际专项结果仍由 root 与指定恢复负责人处理。本次不扩展恢复审查，不改写原失败记录。

# A214 A147 migration 本轮精确收尾候选（未执行）

只供 root 独立 review 后执行。本文仅依据源码和既存文件；没有访问 Docker、DB、Redis、API 或进程现场。原 parent 683ab39fc5db4bf8b6720b9662a2a345、原 migration 失败结论、未发布状态均保持，不补造 parent/PASS，不重跑业务。root 已报告 docs12 原位恢复及完整 execution baseline 校验通过；该事实由 root 持有现场证据。

## 已绑定的本轮证据

- token：`cbc89002aea4`。
- 唯一新结果：`verification/a147-migration-isolation/a147-migration-cbc89002aea4-result.json`，SHA256 `6afba72ad199e2323e881cd318bdf2be033f40b8a4e430b297c51556cb785841`，generatedAt `2026-10-04T16:16:22.344Z`；此文件没有 completedAt。当前 parent 的 artifact-baseline 6207 条中没有该 token，旧的三组 A147 migration 产物均另有基线，不能凭还原后的 mtime 当成本次产物。
- runtime.ownedDatabases 与 runtime.createdDatabases 均精确为下列两库，原 createDatabase 仅在 createdb 成功后登记（脚本 643–647 行）：
  - `jdy_a147_mig_cbc89002aea4`
  - `jdy_a147_fresh_cbc89002aea4`
- 两个且仅两个 Redis 扫描 pattern：
  - `jdy:a147:migration:cbc89002aea4:*`
  - `jdy:a147:{migration-cbc89002aea4}:password-reset:*`
- result.ok=false、failure=null；4 条 cleanup.errors 分别为 Redis 扫描/清理、两个 dropdb、pg_database 残留查询被 docs12 drift 拒绝。databases 两项 false、redisKeysRemaining=null；residue=[] 是未成功查询前的默认值，不能据此判零残留。
- 业务阶段已完成：4 次迁移各 126 条 history 全 success 到 V128、processStopped=true；5 个后端 healthy=true；formalBackupRestoreVerified=true，三份 trace 完全相等。源码 981–985 行表明业务阶段还完成过一次 Redis 两前缀归零，随后 finally 的第二次清理遭阻。现场 Redis 很可能已空，但必须实际只读核实，不能推断代替核实。
- cleanup.processesClosed=true、processResidue=[]、forcedProcessKills=[]。原后端 PID/端口：22920/65127、36903/65172、45048/65220、51875/65255、57084/65270；migration child PID19556。root 仍须以当前现场证据证明对应进程树和端口均退出，不能对旧 PID 发信号（可能复用）。

## 固定容器身份

下列 ID/启动时间来自 `verification/a207/isolated-runtime-state.json`，执行前由 root 对照 Docker 当前只读 inspect，不能只信同名容器。后续 exec 使用完整 ID；不读取/打印 Env。

- PostgreSQL：`fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805`，name `/jdy-erp-postgres`，startedAt `2026-10-02T18:02:34.040313792Z`。
- Redis：`27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189`，name `/jdy-erp-redis`，startedAt `2026-10-02T18:02:36.855574002Z`。

最小只读身份命令（本文没有执行）：

```sh
docker inspect --format '{{.Id}} {{.Name}} {{.State.Running}} {{.State.StartedAt}}' fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805 27264ef79529e92116d8b7129f93b9ca8e181433b1ca528ee9556e4d44dc6189
ps -p 19556,22920,36903,45048,51875,57084 -o pid=,ppid=,lstart=,comm=
lsof -nP -iTCP:65127 -iTCP:65172 -iTCP:65220 -iTCP:65255 -iTCP:65270 -sTCP:LISTEN
```

还要沿父现有 processOwnership 证据确认没有登记子树残留；上面的 PID/端口检查只是补充，不重新构造进程所有权机制。

## 最小只读数据库核对

root 先执行以下精确两库查询；这只读 catalog，不访问业务 API：

```sh
docker exec fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805 psql -X -v ON_ERROR_STOP=1 -U jdy -d postgres -tAq -c "BEGIN READ ONLY; SELECT jsonb_build_object('serverStartedAt',pg_postmaster_start_time(),'databases',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',d.datname,'oid',d.oid,'owner',pg_get_userbyid(d.datdba),'isTemplate',d.datistemplate) ORDER BY d.datname),'[]'::jsonb) FROM pg_database d WHERE d.datname IN ('jdy_a147_mig_cbc89002aea4','jdy_a147_fresh_cbc89002aea4')),'connections',(SELECT COALESCE(jsonb_agg(jsonb_build_object('pid',a.pid,'database',a.datname,'backendStart',a.backend_start,'state',a.state) ORDER BY a.pid),'[]'::jsonb) FROM pg_stat_activity a WHERE a.datname IN ('jdy_a147_mig_cbc89002aea4','jdy_a147_fresh_cbc89002aea4'))); COMMIT;"
```

存在的库必须是上面完整名称、owner=jdy、isTemplate=false，connections=[]。保存 OID/完整只读回执到 root 的本次私有证据。已不存在的库只记“观察到已不存在”，不虚构删除动作。容器身份变化、未知连接或证据归属不一致均停止本次精确删除。

## Redis 只读核对与条件清理

复用原脚本 `redisNamespaceKeys()` / `clearRedisNamespace()` 的范围和顺序（602–620、696–700 行）：对上面两个完整 pattern 分别执行 `redis-cli --raw --scan --pattern <pattern>`，去重、排序；所有返回 key 必须以对应字面前缀开头。root 在内存或 0600 私有文件保留实际 key，公开回执只报每个 pattern 的数量和集合摘要，不打印 key/value。不要 KEYS *、FLUSHDB、FLUSHALL，也不扩大扫描前缀。

读命令参数等同：`docker exec <固定Redis完整ID> redis-cli --raw --scan --pattern <上面一个完整pattern>`。本段不是授权代理执行。

若两个扫描均空：记录实测零，跳过所有 Redis 写入。若存在 key：独立 review 当前 key 的精确前缀归属后，只对本次扫描得到的逐个精确 key 执行原有 DEL 操作，不传通配符、不扩大名称；可用 `redis-cli -x DEL` 的 stdin 传一个 key，避免 key 出现在命令参数或公开输出。之后重新扫描两个完整 pattern，必须都为零。出现新增/无法解释的 key 时停止，不循环追删。

## 唯一数据库清理动作

`cleanup()` 无法通过 import 安全复用：此模块没有 cleanup 导出，且顶层会创建随机新 token、写结果、创建/迁移新库并执行真实业务（747 行起）。原 Node 已退出，其 createdDatabases/进程句柄也不在；禁止重新运行或 import 该脚本来“续清理”。不提取执行顶层、不篡改结果为成功。

最小方案是 root 在上述证据通过、Redis 归零且进程闭合后，复用原 `dropDatabase()` 的两库归属校验和 dropdb 工具（650–652、701–715 行），只执行这两个候选命令。原脚本带 --force；此次候选在已证明无连接后主动不带 --force，使意外新连接只会导致失败，不会强制终止未知连接。无需新恢复框架，不做任何业务行/表删除。

```sh
docker exec fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805 dropdb -U jdy --if-exists jdy_a147_mig_cbc89002aea4
docker exec fe49138667130d145117696b7c76e5acb52471483e780e8324cd3be8c5a5c805 dropdb -U jdy --if-exists jdy_a147_fresh_cbc89002aea4
```

每个已观测存在的库最多尝试一次；执行前再次核对完整容器 ID、该库 OID 与只读回执、无连接。不为删除失败加 --force 重试。若第一库成功、第二失败，保留部分完成事实并停止，不宣称恢复全部完成。

## 收尾证据与边界

两库动作后重复同一个只读 pg_database/pg_stat_activity 查询；databases=[]、connections=[]。再扫描两 Redis 前缀归零；核对原本机应用/原8容器身份未变化，以及本轮相关进程树/端口仍无残留。只另写本次 root 私有 recovery 回执（before/动作退出码/after），保留原失败 result SHA；不改原 result、旧 latest、旧 parent 或历史报告。

suite lock 的修复/释放由 root 另按现有 runner 诊断与恢复合同处理，不由这两库两前缀清理代理解锁；execution baseline 恢复为一致并不追溯改变原运行失败。此处清理闭合也不自动把 A147 migration 计作父门禁 PASS。

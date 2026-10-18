# A224 A119 PG16 OID目录契约修正

唯一活动包ordinal105。前包69da0c1a独立review/验收失败证据已本地提交，bundle恢复核验clean。A224仍5/14、9待验，15次真实环境尝试。官方PG16源码已证实OID/oid[]默认JSON字符串与预期数字不符，但实际字段与所有对象正确性仍未核实。

时间/Goal tokens/累计子代理/提交与尝试停等上限均取消，授权user_authorized_20261019_unbounded_completion；并发子代理最多3。当前计划1提交、1次受限只读目录诊断、1次新版本真实业务尝试、full0；计划并非旧停止阈值。root唯一docs/config/entry负责人，SQL契约和诊断runner分别单人写，冻结后独立review；每个诊断/业务claim一次，不覆盖失败。

阶段1：不改原冻结失败工具，新增固定只读诊断。精确daemon/PG full ID/image/name/owner/start/network/mount前后核对；Docker inspect仅选择所需字段，禁止Config.Env。使用现有jdy角色/Unix正常本地连接，不改变鉴权、不读取private credentials。一个REPEATABLE READ READ ONLY快照SELECT，仅投影OID/oid[]/regproc JSON类型、固定四函数各字段匹配布尔与类型，以及V124函数/列/trigger/check分项计数；trigger直接关联具名函数避免依赖空集合造成误判。禁止原始目录定义/未知名称/异常内容输出；固定安全投影，命令闭合/超时/取消/SQLSTATE如实保留，未知状态不继续。

阶段2：依据真实只读证据，将来源明确的OID字段显式转bigint/bigint[]保留无符号OID全范围。不放宽名字、签名、owner、配置、body、trigger/check或业务条件。129迁移、105表、21种子/83零业务、7序列、3库存/2安全库存、三用户version1、真实PBKDF2及私下两阶段漂移绑定均保持。先完成受影响的定向门禁/PG16 AST、独立审查/冻结和preflight，再以新run 1a0ac9dc2c244acd95130114edc28760续跑；完整seed或任何前置仍不符则保留失败，按证据另包处理。

沿用资源owner02a626b321de4470bc8be14029a14be3的PG/Redis/卷2/普通bridge1，新基础资源0。旧exited backend只能在完整接管证明和私下归档后替换1；前端1、2新ADMIN、2正常Codex UI登录/注销、2browser/context峰1、旧订单1/行1，端口54276/63276/18276/15276。旧秘密与历史unknown保留，新秘密仅完整业务/清理通过后删除。原两case/8快照/2PNG、CAS、清理/取消guard和正常认证不变。

明确不做：原工作树覆盖清理、不明数据破坏、关鉴权/复制token、改验收标准、全量回归、push/合并/部署。A153仅前置满足后最后收口；A225等待A224完成。

追加参数依赖（2026-10-19）：首次只读诊断已消费claim并失败，SQL exit0但stderr55B，未取得接纳projection。按用户取消次数停等授权，新增独立diagnostic-r2（d33d27e25254431297e9b69feead5a1d）冻结/review/claim；只纠正PGPASSFILE对非普通文件的参数设计，不放宽stderr检查，不复用首次claim。当前计划只读诊断2次、真实业务1次、full0；原失败证据保留。

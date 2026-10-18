# A224 A119 SQL探针失败检查点

ordinal105仍未接纳；A224已接纳5/14、待验9项，累计真实环境尝试13次。此次唯一真实尝试3.226769秒、exit1；首个metadata SQL成功执行并解析JSON，随后状态校验拒绝。没有进入初始化、后端替换、浏览器、登录、原业务或清理。

已修复metadata SQL多余括号，并以官方libpg_query 16-5.2.0固定commit的PostgreSQL16.1 raw_parser核验两份完整SQL：旧两份拒绝，新两份接受，AST只读；不能据此推断真实数据符合接管标准。新增安全探针记录命令结束、退出码、字节数、SQLSTATE白名单和解析阶段，consume回执写成功后才允许替换旧backend。18项针对性合同通过（5 parser、11 probe、2 entry，其中1项为受影响旧合同），原17字段配置admission另列，不混算业务验收。

真实METADATA_BEFORE回执：closed=true、exit0、无超时、stdout635字节、stderr0、JSON解析成功；未运行COMPLETE_SEED和后置metadata。公开错误仍为RETAINED_VERIFICATION_UNKNOWN，具体拒绝谓词尚未投影。静态确认DB模块普通Error与外层WeakMap错误来源不匹配，需要下一独立包补固定枚举及安全聚合诊断，不能猜测实际状态或放宽校验。

当前run的sqlUnknown/sqlPending=false、retainRequired=true；不改变旧失败的unknown。13容器/15卷/8网络完全不变，旧UI3容器2卷1非internal网络保留，Java旧资源保留。原6343文件、HEAD/status及1239冻结pins一致；新私有目录未创建、claim已消费；PG/Redis监听、前后端端口空。没有清理通过结论。

用户新授权已记录：次数、提交、范围等限制不再作为停等条件，必要依赖连续推进。已冻结的具体run/claim仍只用一次，旧失败证据保留；原工作树、鉴权、数据和发布授权边界不变。此包full0，无push/合并/部署；总耗时及本地提交见DELIVERY-RECEIPT。A153仍等待前置，A225等待A224完成。

- [失败根回执](A119-SQL-PROBE-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [续行授权](CONTINUATION-AUTHORIZATION.json)

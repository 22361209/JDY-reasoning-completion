# A224 A119 Java迁移基线检查点

ordinal105仍未接纳；A224已接纳5/14、待验9项，累计真实环境尝试15次。本次3.291024秒exit1；首metadata SQL成功返回669字节，随后RETAINED_DB_UNEXPECTEDFUNCTIONS拒绝：4函数全部descriptor不匹配，securityObjectMismatchCount=2。具体实际字段未定位，不能据此断言四函数非法或两个安全对象不存在。

新基线包含128SQL+V124 JDBC共129迁移，精确V124 checksum/type/script/rank、sys_user.version1、四函数签名/V124 body/trigger/check/notnull，完整catalog漂移绑定。凭据与seed由同SELECT一致快照获取，真实PBKDF2验证后才给安全计数，UUID/username/编码凭据仅私下绑定，摘要不公开。完整seed查询未执行，因此上述历史、实际PBKDF2与接管均未验过。

DB8+native13不同合同通过，native FD-close修复后仅2受影响复验+1新增；另2条PG16 parser报告通过，两子进程exit0、完整readonly AST成立。root原收集器误按TAP汇总而失败，原回执与更正保留；Node总退出码未独立捕获，review接受已有子进程与测试摘要，未重复运行。真实V20源解析预检3/3且Buffer清零。21项继承检查（17逐字节、4仅run/path）通过。

进一步官方PG16源码审计定位源级OID JSON类型缺陷：目录OID/oid[]与预期JSON数字可能不符。下一包需明确类型表示并先做受限只读字段投影；当前不推定真实对象已正确，不放宽原标准，不改历史FAIL。

无初始化、backend替换、登录、业务或清理；新private不存在、claim已消费。sqlUnknown/sqlPending=false、retainRequired=true，旧unknown不回写。postflight确认原6343文件、1240pins、HEAD/status及13容器15卷8网络不变，保留UI3容器2卷1网络和Java历史资源。保护通过不是清理通过。

用户授权user_authorized_20261019_unbounded_completion已解除次数、范围与预算停等；必要依赖按新版本连续处理，冻结claim仍一次使用。原工作树/鉴权/数据/发布边界保持。full0，无push/合并/部署；A153等前置，A225等A224。实际耗时/提交见DELIVERY-RECEIPT。

- [失败根回执](A119-JAVA-BASELINE-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [续行授权](CONTINUATION-AUTHORIZATION.json)

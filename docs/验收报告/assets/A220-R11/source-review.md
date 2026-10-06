# A220-R11 候选独立源码审查

结论：**静态review PASS，未发现需要修改的具体缺陷（findings 0）**。本结论仅覆盖下述两份候选源码，不代表测试/真实selected已通过，不确认A200最早根因。未执行任何测试、suite、API/DB或读取private；未修改repo。

两次读取首尾SHA一致：

| 文件 | SHA-256 |
| --- | --- |
| scripts/run-regression-tier.mjs | `4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89` |
| scripts/tests/a220-child-result-diagnostics.test.mjs | `cc54926899276bc396a427b3a9d80c26dd5296dcd967d023b4f05cb87d002432` |

## 安全与收尾判断

1. **调用位置正确。** runner:577原integrity检查、578秘密合并、579–589原通道/强制关闭处理保持；591–595才输出观察事件；596以后仍是原process/Docker/auxiliary收尾。正式entry、results.push、shared-state、release-ready/latest成功条件在diff中没有修改。新call没有创建PASS或正式结果。
2. **不完整通道不读取stream。** runner:3511将完整性严格归一为`=== true`；3517之外没有stdout/stderr/派生secret读取。false/missing/null/'true'只给固定WITHHELD，现有runScript自身清空输出之外另有独立边界。
3. **完整时覆盖当前全部已知run秘密。** runner:3518–3522合并全局childReportedSecrets、suite动态敏感快照、本result敏感值；credentialsPassword作为redact单独参数。全局集合已有控制token、父/子签名key、当前及历史guard/会话来源。先redact后tail再JSON编码（3523–3528）。没有spread结果/fixture/ACK/error进输出。
4. **动态秘密取值位于try内部。** 3520的sensitiveArtifactValues调用/展开在3507 try中；caller实参仅本地引用及已有plain credentials.password（591–595），没有提前读取动态快照。auth现方法为纯闭包Set快照，本候选仍兜住其可能异常。
5. **诊断构造/输出失败不阻断原收尾。** 3507–3543只包诊断，第一次构造或writer抛错退固定DIAGNOSTIC_UNAVAILABLE；第二次输出也失败则停止尝试。未输出原异常message/stack/cause，不修改setupError、result.status或闭包状态；原closure在函数返回后继续，closure自身throw不在该catch内。fallback的false/null表示本条诊断未提供已证数据，不应在报告中另解读成真实secret通道失败。
6. **秘密变体收紧受控。** runner:3546–3561新增JSON内容转义变体，全部secret的去重变体在新数组上全局按长度降序；原参数数组/Set未排序或修改。原始/base64/base64url/URL、8字符边界、SESSION/Redis/token形态正则均保持。既有redact其他调用只得到更充分匹配，未碰执行或清理逻辑。
7. **错误文字纠偏且不扩大schema。** 外层仅改成execution or cleanup，避免声称子脚本未执行；setup字段、错误传播、finally、artifact/secret处理都保持。

## 测试源码适用性

- tests:6–13从生产runner读取并唯一定位诊断helper及从原integrity检查到results.push的真实父收尾片段，使用的是生产代码片段，不是复制测试替身实现。生产helper后的redact/unique/tail一并提取。
- tests:31–58核status0/1/137仍pending-closure，非true完整性用抛错stream/derived getter证明不读取。
- tests:61–107覆盖各secret来源、支持的编码、JSON转义PEM/引号/反斜杠、跨secret前缀长优先、先清洗后4000尾边界、既有SESSION/Redis形态；正常安全错误文本仍保留。
- tests:109–132核额外字段不序列化、前后child不串尾、动态secret/转换/writer一次或持续失败固定抑制且不throw。
- tests:135–188对真实生产父片段注入外部动作桩；aux失败时即使childStatus0也无results且auxiliaryFixturesClosed=false；诊断在monitor/process等之前，secret先并入；writer/secret构造失败仍到fixture cleanup，原fixture异常仍向外传播；成功仅在既有closure与shared检查之后加入正式entry。没有把真实DB/进程闭合伪装为已验证，这些是离线控制流合同。
- tests:190–195还约束正常call仅一处及外层中立文案，补充静态顺序。真实日志可用性、标准suite实际接线、进程/身份/业务无残留仍由root已冻结的一次selected验收提供，离线桩不能替代。

## 范围与后续

diff仅runner的诊断调用/函数、redact变体、文案；新test逐行已读。没有auth/collector/guard/A200/manifest/生命周期/恢复协议变更。两文件落在R11允许范围。

现root执行中的直接tests与suite-lock-contract结果不由本报告代称。若候选SHA改变，需按新增diff再次窄审；若SHA保持，可以进入root既定测试结果核验、固定来源及一次selected A200。新事件无论childStatus为何只作pending-closure证据，01d失败及其最早根因未知保持。

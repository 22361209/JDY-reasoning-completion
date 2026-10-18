# A224 A119 Java迁移完整基线核验

唯一活动包 ordinal105。前包 ad210263 已独立review、本地提交、bundle恢复核验clean；A224仍5/14、9待验，累计14次真实环境尝试。本包修正验收工具遗漏固定JAR中V124 Java迁移的基线；不将历史失败改为通过。

时间/Goal token/累计子代理/提交与尝试停等阈值均不设上限，依据 user_authorized_20261019_unbounded_completion；同时并发子代理最多3。当前计划1提交、1次新版本真实尝试、full0，计划不是达到即停的旧上限。每个冻结claim仍只使用一次；出现新证据则保留旧结果，修复后另存新版本。root唯一docs/config/entry写入人；DB contract与native凭据模块分文件负责。

固定JAR的128 SQL+1 JDBC共129迁移，V90/V91不存在。验证精确V124 type/script/checksum/顺序、4个合法函数及V124函数完整定义/owner/签名/配置、安全trigger/check/notnull，拒绝额外/修改对象。三种子sys_user.version=1；仅在固定源码绑定的私有校验器内读取对应密码材料，真实PBKDF2 SHA256、600000、16字节salt/32字节key验证，公开只给固定计数/布尔。完整seed数据和凭据须来自同一只读一致快照，PREPARE/CONSUME私下绑定精确材料，不能把credential或其摘要放进公开snapshot。105表、21种子表、83零业务表、7序列、3库存/2安全库存种子、会话与未知状态等原严格条件保持。SQL-only旧基线不足已明确更正。

先完成新差异的离线门禁及SQL语法检查、独立review、freeze、精确preflight，再正常真实接管。新run 869ed1a2aa8e460c806f87f20d931f91；资源owner仍02a626b321de4470bc8be14029a14be3。不新建PG/Redis/卷/网络；旧exited backend仅在严格接管通过、私下归档后精确替换1。前端1、2新ADMIN、2正常Codex UI登录/注销、browser/context2峰1、旧订单1/行1；端口54276/63276/18276/15276。沿用DB密码，旧秘密保留，新秘密仅在完整业务与清理成立后删除。

原两case/8快照SQL/2PNG、行CAS、fixture/native清理、正常鉴权/注销不变。失败与unknown保留，污染不接受；其他必要问题另包连续处理。明确不做：原工作树覆盖/清理、不明数据破坏、伪造登录/导出token、放宽业务标准、全量回归、push/合并/部署。A153前置满足后最后收口，A225仅在A224完成后安排。

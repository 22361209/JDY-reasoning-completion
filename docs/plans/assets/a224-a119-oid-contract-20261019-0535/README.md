# A224 A119 OID目录契约检查点

ordinal105仍未接纳；A224已接纳5/14、待验9项。累计真实业务环境尝试16次，另有本包只读目录诊断2次（首失败、R2通过）。本次业务运行24.100520秒exit1，已通过完整数据库基线，随后旧后端归档一致性检查拒绝；业务与登录未进入。

实际PG16.14目录诊断证实：四函数各22字段，88字段转为一致类型后全匹配；原始差异正好10个OID字段。六类型探针覆盖最大OID4294967295、regproc、空/NULL数组；V124函数、列、独立trigger、check精确匹配。仅修四处OID到bigint/bigint[]，没有放宽标准。首次诊断SQL exit0但stderr55B被严格拒绝；R2改显式pgpass路径后七命令closed/exit0/stderr0。原stderr内容未读，不反推其实际内容。

本次PREPARE/CONSUME六查询全部closed/exit0/stderr0/JSON成功。129迁移、105表基线、21种子/83零业务、7序列、3库存/2安全库存和三用户真实PBKDF2校验通过，两阶段绑定一致；Redis空，正密码/错误密码守卫成立。初始化/adopt已返回，但完整接管尚未完成。

失败为RETAINED_BACKEND_ARCHIVE_DRIFT：归档前后rawBackend直接JSON.stringify比较不等。公开证据没有指出实际差异字段，不推定资源被篡改，也不放宽守卫。归档写入、移除意图、旧backend rm、新backend、actor provisioning、UI业务均未到达。clientUnknown/retainRequired保留；native cleanup未尝试。下一独立依赖先精确诊断比较语义。

25个不同新增定向合同通过，4个受影响复验另列；DB首次测试文件语法加载失败已保留，修复后3项合同首次实际执行通过，两条SQL各一次PG16 AST exit0。其余20个继承stage文件17份字节相同、3份仅run/path变化，不重复旧套。

postflight确认原6343文件、HEAD/status、1245pins及13容器15卷8网络保持。新private目录和claim留存，旧私密材料/历史unknown不回写；保护通过不是清理通过，也没有声称全部秘密已擦除。无full/push/合并/部署。A153等前置，A225等A224。

时间/Goal/提交与尝试停等限制按用户续行授权取消，当前独立提交1；实际耗时、最近可见预算观察与bundle恢复核验见DELIVERY-RECEIPT。

- [失败根回执](A119-OID-CONTRACT-ROOT-FAILURE.json)
- [14项状态](CURRENT-14-STATUS.json)
- [续行授权](CONTINUATION-AUTHORIZATION.json)

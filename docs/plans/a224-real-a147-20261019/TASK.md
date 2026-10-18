# A224 A147库存来源原生恢复与正常认证验收

唯一活动ordinal129。基线7a77394c，A224已接纳A141/A142迁移/A143迁移共3/14。本包只新增tools/a224-real-a147，保留旧stage布局及业务叶子/历史断言；原已接受包和主仓保持。A147以当前完整迁移启动后关闭，再建立自有fixture并启动恢复后端；不重跑V104回填/日期/repeat/fresh历史分支，不执行A151或历史Maven。

预算：墙钟unbounded、Goal15000000、maxCommits10、并发子代理3/累计unbounded、full0、真实run最多1。变化范围离线门禁一次，失败修复后仅受影响复验；Goal70%停止报告，提交70%按既有授权报告继续但上限10，必要范围外依赖另包。禁止full/push/合并/部署/A225/提前A153。

新runId a14710190038，固定端口54280/63280/18280/15280。新库1，PG/Redis+串行两后端累计4容器、同时峰3/后端峰1，2卷1网；seed用户3/原seed ADMIN口令初始化1/新增自有grant1，tenant1/备份1，browser/context/正常页面登录各1；备份创建POST1、恢复POST1、正常注销POST1，初始化API0、历史迁移0，不自动重试。沿用已明确隔离资源/恢复及Codex密码操作授权；不改产品鉴权，不导出复制token，密码只在本轮0600私有文件及限定UI闭包。

最小实现：正常UI helper限定A147 restore_only与旧caseScope身份算法；provider承接r2的HTTP未知保留、单次写/动态恢复授权、完整注销回执和严格close；entry明确nativePreflight先于凭据/资源，保留owner.sqlOutcomeUnknown，注册manual owner，要求leaf ok和正常注销/收尾无错才接受。旧native七个模块字节相同可保持，采用已接受manual-browser-runtime；A151专属compat helper不改。补齐实际Chromium/Playwright完整外部pins，不能只依赖入口文件pin。每个source/提案/真实结果必须绑定，旧提案及证据不改。

验收：保留三条AUDIT/REVERSE/AUDIT EXACT身份及反向关联、数量/日期、11字段trace，完整四类非空行和余额，列/索引，完整SQL+Java迁移历史及发布校验，实际备份/恢复、actor/tenant/time、正常注销和精确清理。原6343文件/HEAD/status及8容器11卷6网络保持。按CURRENT-14-INDEX中129当前原生恢复范围逐项接纳，不用离线测试或历史结果代替。

root唯一负责入口/布局/pins/docs/最终执行；provider交付停写后由同一代理单独负责builder及proposal合同，provider专人仅新provider和请求合同，helper专人仅新helper和scope合同，第三路独立只读review。必须独立代码review后单次真实运行，再独立实际review、本地commit和证据归档；任何未知/污染不记为通过。

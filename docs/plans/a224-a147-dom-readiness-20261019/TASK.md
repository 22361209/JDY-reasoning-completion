# A224 A147登录页DOM诊断与就绪修复

唯一活动ordinal129的登录工具依赖及修复后真实验收，基线0cdccb31。原A147首run失败AGENT_LOGIN_DOM_BINDING、submit未达到，具体dom阶段/是否已读或填密码未知；环境已清理，不能推定race。本包保留全部原失败/source/pins和业务断言；不改产品鉴权/业务fixture标准，不抹除失败。A224仍3/14，A153最后、A225不启动。

预算：墙钟unbounded、Goal15000000、提交最多10、同时子代理3/累计unbounded、full0、真实run最多1。变化范围门禁一次，失败修复后仅受影响复验；Goal70%停报，提交70%依既有授权报告继续但10上限。必要依赖单包连续处理，不混改其他包。禁止full/push/合并/部署与旧证据改写。

最小范围：新增tools/a224-real-a147-r2，从冻结A147复制，原38合同仅保留来源不机械重跑。核对固定前端与匿名账套接口/fixture契约；保持原DOM严格谓词，在读取凭据前对实际表单和exact tenant option有界等待，增加非敏感DOM阶段/失败原因回执；不读password.value/storage/token/request，不自动重试登录，不放宽身份、私有文件和单次提交校验。沿用原正常注销、HTTPunknown/SQLunknown保留及启动前检查/精确清理。

新runId a14710190057，固定端口54280/63280/18280/15280。资源及恢复/凭据范围与首轮已批准相同：1库、累计4容器(串行两backend)/峰3、2卷1网、3seed用户/1ADMIN口令初始化/1owned grant、1tenant/1backup、1browser/context/Codex正常UI登录、backup1/restore1/logout1、initializeAPI0/历史Maven0。前轮资源不存在已独立证明；选择新run因原运行已精确清理，不能机械重用旧claim或覆盖证据。

root唯一写entry/builder/provider细接线/docs/配置及执行，helper代理仅新helper/独立DOM模块及新合同；其余只读复核/依赖准备。只在冻结与独立代码复核后真实运行，随后独立实际复核、本地commit及bundle恢复验证。任何未知/污染/清理不充分不记通过。

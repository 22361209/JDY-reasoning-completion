# 对旧 A224 stub 判断的更正

此前 A225 retained-flow-audit-20261018-1258/A224-READONLY-STATUS.md 及相应答复中“runDocumentPlan 仍为 throwing stub，因此没有接通正式业务执行”的说法错误，现明确撤回。旧交付保持原样，本文件作为后续工作的更正依据。

错误来自把归档测试的替身当成真实入口：`a224-unattended-contract-closure-20261014-01/documents/tests/private-cleanup-contract.mjs:34` 为隔离测试显式替换 `run-document-native.mjs`，抛出 `MODEL_NATIVE_OUTCOME_UNKNOWN`。同文件第 61 行报告 `nativeImplementationExecuted:false`，第 65 行明确不宣称 native、业务叶子或恢复验收。该替身不是正式入口。

在本轮来源基线 fc391fb0（修复前）中，三个适配器已经存在以下调用：

1. `scripts/run-approved-document.mjs` 调用 `runDocumentPlan`。
2. `scripts/run-document-native.mjs` 调用 `createDocumentNativeDriver(plan).run()`，finally 调用 cleanup。
3. `scripts/document-native-driver.mjs:49–51` 完成准入、provision、health、frontend、人工会话和 actor owner 后调用业务 leaf。
4. 同文件 `evaluateDocumentLeaf:62–74/75` 对摘要绑定源码执行 `SourceTextModule` link 和 `m.evaluate()`，读取 `preparedResult`。
5. A126、A142、A220 的候选业务文件分别执行十组业务、20 个 coverage 标记、四类单据 × 七角色共 28 组，然后清理并导出结果。

当前精确执行路径见 EXECUTION-PATHS.md。新的 19 项入口合同证明无副作用 linkOnly 能加载真实叶子及其 helper、摘要漂移会拒绝、VM 能力缺失在初始化前拒绝；其中 native run/cleanup 分支使用明确的 driver 替身。**这些结果不证明真实业务、数据库或浏览器已通过。**

本轮修复的是已确认的注销顺序、身份 CAS 字段、公开登录控件准备、VM 前置检查及隔离后构建路径问题。CURRENT-14 的 14 项、6 批仍待真实验收；本轮实际业务运行数为 0。

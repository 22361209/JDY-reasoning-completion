# A219-R3 最终证据独立只读复核

**结论：PASS，无新增阻断。** 已承接最终 A43 源码独立审查，并实读本轮父子结果、核对来源与时间、使用 `view_image` 独立查看实际 PNG。17 项已有证据一致性检查全部通过；这些检查不属于重新运行应用测试。源码/仓库未写入，没有执行测试、服务、API、DB、Docker 或浏览器。

## 来源与运行绑定

- 父 run：`98df2f27f7d341ee99922aa084b7551d`；标准 `area:system` 精确顺序 A43 → A44 → A45 → A49，4/4 PASS、bad/skipped 均 0、退出 0，无终止信号。
- 包装时间：2026-10-05 23:31:44.362–23:36:43.095（+08:00），298.733 秒。父运行 23:31:45.911–23:36:42.250，时间位于包装范围内。
- A43 子 run：`f293f2c6-1d27-4d15-8aa0-111f171c478e`。父记录子阶段 23:32:30.028–23:34:42.221，132.193 秒；子结果生成/完成 23:32:32.034–23:34:40.262，均位于父记录阶段内。
- 实读 `intent.json` 的七个 source pin，与当前七文件 SHA 及 safe-summary 的 tested/current 全部相符。A43 为 `b1612215bb942f7dfa1f4d24d1d81be3b74bde4b6773482f57b0c3acb19beaf8`，承接已关闭三项 P2 的最终审查。
- 父 A43 `stdoutTail` 长度确为 4000 字符，最后一行完整保留 `A43_RUN_RESULT`；其 child runId、`resultSaved:true` 和专属路径均与原生子结果相符。专属路径为 `verification/a43/f293f2c6-1d27-4d15-8aa0-111f171c478e/result.json`。
- 原生专属结果与本轮 `a43-current-result.json` 逐字节 SHA 相同：`e26ec63e369cb20e5b5a97a0f07bc1cc162e70b83967294bd477a52e9821386a`。safe-summary 的 intent/result/parent-result 来源哈希亦经独立重算相符，不依赖可恢复的通用 A43 结果。

## 真实屏障与业务一致性

同一 A43 子 run 的真实预设 GET 仅 1 次，上游/浏览器状态均 200。23:32:59.008 实际 body 完成后仍保持屏障；23:32:59.013 首次关键字回读为 `XSCKD000301`；23:32:59.014 才释放并 fulfill；23:32:59.070 浏览器响应完成；23:32:59.078 一个真实 preset ID 的 option DOM 消费完成；消费后关键字仍为 `XSCKD000301`。`defaultKeywordDiffers=true`，不是无挑战的默认值。最终源码仍仅一次 keyword fill；没有靠第二次输入修补。

上游真实 body SHA 为 `8e6e444bbd2a082b737e5ab682bd902e32c407cf5eaee606514720d7f27665d9`；承接已审代码对浏览器 body 的相等断言及本轮成功完成。结果未单独保存浏览器 body/hash副本，因此本审查没有声称对两个原始响应文件重新逐字节比较。

精确查询为 `XSCKD000301`、SALES、RED_REVERSE、USER、当前账套、操作人 `a43_f293f2c61d27_admin`、对象 `sales_out`、2026-10-05 当日、状态列“等于/成功”。API、页面 list、export 的这些业务条件完全一致；页面 pageSize=200、导出/API pageSize=1000 是原合同的预期分页差异。API/UI 同为日志 `5a5a417f-9177-4e57-a112-53c6b512ef2a` 的唯一一行，错误 targetType 为 0 行；18 个规范字段、16 个表格字段、详情及 CSV 逐字段断言均由最终源码成功路径承接。

浏览器下载文件与其精确匹配 export 响应 SHA 同为 `64c36a5f05590807b10a6ebbc98d94e23c3ec6112aaf93a2b17842848844a293`。API 文本 CSV SHA 为 `41e7101170eb99d4f93faa0cd9f3e76501df82457f8f7d13f209a213cf29f46c`，与前者不同；本结论仅确认 API/详情/UI/CSV 的规范业务字段一致，以及浏览器下载与对应响应字节一致，不声称三份文本原始 SHA 全相同，也不推测未保存原文的编码差异原因。

记录中 list 4 请求/4 个 200、export 1 请求/1 个 200、网络失败均 0。最初打开列表有一次空 keyword 的初始化查询；屏障之后的精确查询都保留本轮单号，这与本次验收合同一致。

## 收尾和证据持久化

- 父八项收尾均在原 `parent-result.json` 中核实 true：辅助夹具、进程归属、Docker租约、执行完整性、suite身份清理、secret scan、secret residue、postflight。
- `suiteLock.releasePrepared/releaseCommitted=true`；safe-summary 记录 23:36:47.186 检查时标准锁不存在。本次未新增运行时锁检查。四份 invocation 均 sealed、非 partial、pending=0，A43 124 个 Docker 调用均记录完成。
- A43 browserClosed、routeRemoved、handlersDrained 均 true；主 failure=null、业务 cleanup.errors=[]、路由 cleanupErrors=[]、persistenceErrors=[]。18 类自有业务/身份残留计数均为 0；自有 Redis key/共享 expiration member 均为 0，logout 后 authenticated=false。4 个取证匹配标识保留；不是 4 个残留键，自有键/共享过期成员均为 0。
- 父 suite 身份采用禁用 tombstone 留存，`runtimeAccessCleaned/closed=true`、`retainedDisabled=true`、`principalDeleted=false`。不能将此描述为父 suite 主体物理删除。A43 自建用户/角色/授权等残留为零。
- 专属 `wx` 结果写入成功，父短 marker 显示 persistenceErrorCount=0，正常截图被保留。失败采集及 IO 写入失败分支本次没有真实触发。

## PNG 独立视觉核对

实图：`verification/playwright/a43-operation-log-export-F293F2C61D27.png`，1366×768、112626 bytes，SHA-256 `d75d0039aa113c01a02bb56610af2dd65b6702e856af7585c3c79b7a74fb14b3`。文件名、子 runToken、结果截图路径及 retainedArtifacts 相符；已通过 `view_image` 直接观察。

可见“操作日志”页、关键字 `XSCKD000301`、2026-10-05 至 2026-10-05、当前账套、SALES、RED_REVERSE、用户、sales_out；表格唯一记录的 BLD-TEST、账套名称及业务单号 `XSCKD000301` 可辨认，底部“共1条”；绿色“引出文件已生成”可见，无错误提示或阻断弹窗。

明确视觉边界：截屏时“更多”菜单仍展开，遮住表格最左侧部分时间/表头；操作人输入框及右上用户名称有文字裁切。关键字、单号、日期、核心筛选和导出成功提示未被遮挡，不阻断本次窄验收。预设下拉框收起并显示“请选择”，单图不证明 option 装载，需用本轮 DOM 消费断言。详情抽屉已关闭，PNG 不替代详情/18字段/CSV及清理断言。

## 保留边界

本次为必要四脚本的真实 PASS 及证据审查，不改变原 A219 full 的 35 PASS/A43 FAIL/135 未执行，也不追补原子结果缺失的 cleanup 结论。失败诊断、持久化 IO 失败未由本次成功运行实触发；相关覆盖只能承接源码审查与现成离线证据。旧 context/browser close 和整体 cleanup 无全局期限的限制仍在。

机器可读核对记录：`/tmp/a219-r3-final-evidence-checks.json`。

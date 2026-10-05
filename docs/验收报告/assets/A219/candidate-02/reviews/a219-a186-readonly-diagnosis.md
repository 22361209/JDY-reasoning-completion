# A219 / A186 失败只读定位

2026-10-05。root只读检查；未重跑A186、未改任何业务代码或A186脚本。

## 当前事实

- area-remaining3-01父run7600af7542eb4b4589c314124cfc6a61，A176 PASS，A186 FAIL，A198当时未执行。父八项收尾、identity CLOSED、postflight与锁提交释放通过。
- A186子run066054cc-3719-4d8a-a6ff-c5e2de4cbdc8，在scripts/a186-selector-bom-regression.mjs:713断言newer paste warehouse must win over older bulk result失败。0截图，mockedBusinessWrites=[]、blockedUnexpectedWrites=[]。未捕获失败时仓库/数量/价格值，不能确认实际最终错误或早读。
- 当前子事实只能取本父结果stdoutTail中绑定runId的JSON；通用verification/a186-selector-bom-regression.json是旧PASS，不属于本轮。
- 第489–497行mock路由只放行GET/HEAD，其余业务写入除两明确mock外全部阻断；失败发生在第719行第一次mock保存之前。第1079–1088行finally关闭browser并写结果；父成功请求排空/进程收束作为服务端与浏览器最后边界。已知本轮无真实业务写请求，不需要删除历史业务seed。

## 已证实的等待合同缺口，未证实本次最终根因

- 第699–710行将newerPaste gate绑定product查询，等待的completed仅在第515–517行route.fulfill结束时置位，不是应用完成信号。
- 第257–258行settleUi仅等待两个requestAnimationFrame；第711行之后立即断言产品、仓库、数量、价格。产品编码在旧行和新粘贴中相同，产品断言通过不证明新粘贴已应用。
- frontend/src/services/masterCandidateApi.ts:142–179的loadEntryPasteCandidates逐行先await物料查询，再await仓库查询；完整候选加载结束后才返回。
- frontend/src/modules/documents/useDocumentModule.ts:1039–1083在await完整候选后验证请求序号与目标行，再解析并替换行。故product响应结束不代表其后的warehouse响应及替换已完成。
- frontend/src/components/EntryTable.vue:1081–1164批量价格绑定原line对象、productId、code、price和手改序号；较早结果结束仅markDirtyPreservingPaste，不直接改仓库。存在真实产品缺陷的可能尚未被当前失败终态排除，不能单凭这些代码宣布业务无误。

## 与本包diff的关系

相对608a9bf1，A186、EntryTable.vue、masterCandidateApi.ts未改。useDocumentModule新增只在purchaseReturn启用响应上下文保护，采购订单增加只读数量字段；销售文档条件值与旧版一致。App.vue仅补purchaseIn来源标题，documentModel/documentApi只增加类型字段；未见本次失败销售结构化粘贴链的直接改动。因此未发现当前diff直接致因，仍不将失败称为已证明的旧问题。

## 建议独立依赖合同

保持原最新编辑优先、行身份及原数值断言不变；补全两路响应及仓库候选的完成边界，在受控等待内观察精确最终DOM状态，并记录失败时实际行值/完成阶段/截图及根因错误。不得删除断言、盲目重试或把双帧延时扩大冒充完成。首次修正后标准A186真实运行一次；若显示产品逻辑缺陷，按真实证据另立实现范围，不在A219主diff混修销售交互。

分页A198于后续area-last1-01父run1ba91f1e965147248e73b998e836b1b0真实1/1通过且八收尾全通过，不受本次A186失败写者影响。A219跨运行必要26/28，A172/A186未通过，full仍0/1。

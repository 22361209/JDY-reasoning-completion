# A220：A152 锁合同增量独立复核

**结论：静态复核通过，无剩余 P1/P2。** 新检查准确承接 A220 把材料报废锁获取/过期补偿委托给共享函数的实现，保留原“关闭页签或请求过期后补偿释放自有新锁”的义务，并检查只读查询、当前权限上下文与较新获取保护。没有修改产品以迎合测试，也没有删除其余非权限检查。

原 runtime02 父 `275c2b685def4948bfcbf1029dc8183f` 的 A151 PASS / A152 FAIL / 7 未执行、全部闭包 PASS 原样保留；这份静态 review 不将 A152 或后续七项预记 PASS。

## 实际源码与新增检查

- `frontend/src/app/App.vue:2821–2824`：材料报废 wrapper 捕获 `captureDocumentAccess("materialScrap")`，把正确 tab/type/billNo 交给 `applyDocumentLock`，回调同时要求 `accessCurrent() && isCurrent()`。新脚本 `:240–241` 在该 wrapper 至下一函数的有界区段检查真实委托，没有以文件远处 acquire/release 字符串冒充本函数行为。
- `App.vue:2790–2797`：请求前 `isCurrent()` 拒绝过期；writable 来源为真实 `hasDocumentPermission(session.hasPermission,type,"lock")`；只读走 `fetchDocumentLockStatus`，有写权限才 `acquireDocumentLock`。新脚本 `:242–243` 在共享函数有界区段核对该分支。
- `App.vue:2793–2807`：获取前捕获 session/account ownerContext，按 owner/type/billNo 记录 acquireSerial；响应后重新找 tab，关闭或不再 current 时，只在 **writable、请求成功、有 data、非 readOnly、仍同登录账套、未被较新 acquire 取代** 的交集中释放，随后 return false，不把旧响应写入 tab。新脚本 `:244` 要求这些精确条件及 `await releaseDocumentLock(type,billNo)`。
- `App.vue:1275–1282,1306–1313`：实际权限上下文以同步 revision 覆盖 session/account/权限变化与卸载；wrapper 的 current 不是常量。此次没有修改这些产品代码。
- 未改变旁边的 `restoreReleasedMaterialScrapLock` 脏标记恢复、打开时共享详情写入、表单卸载保护、切账套互斥、override 资格与 finally 收束等既有断言。`git diff -- scripts/a152-material-scrap-ui-regression.mjs` 仅此一旧检查替换；`git diff -- frontend/src/app/App.vue` 为空。

这不是不分归属地“任何过期响应都 release”：只读 status 从未新建锁，其他登录/账套不能用当前身份释放，较新 acquire 的锁不能被旧响应误释放。上述约束与原自有过期获取补偿目的相符，没有弱化为忽略锁残留。

## 纯内存静态负变体检查

实际仅从当前 A152 读取并提取其原始 `assert/contains/sliceBetween` 等纯文本检查函数及新增锁块，在独立 Node VM 中对 App 源码字符串求值。**没有 import/执行 A152 入口、Vue/App 运行代码、网络、DB、浏览器、runner 或服务；没有写任何 tracked 文件。**

- 当前实际源：新增区段的 2 个提取断言 + 3 个合同断言全部匹配（5 项）。
- 9 个单独源字符串负变体全部被拒绝：删权限上下文；删调用者 current；只读分支也 acquire；删请求过期条件；删 writable 补偿条件；删自有非只读锁条件；删 ownerContext 同一性；删 acquireSerial 同一性；删 release 调用。

结果只证明这组静态断言能命中当前源码并拒绝列出的回退，不冒称真实并发/ABA运行结果或完整 A152 门禁通过。原先权限适配不重复审查。

## 下一步

可按 root 既定计划执行标准 A152 + 七个未执行入口；无需因此重跑已过 A151 或两类 PG 测试。父子清理与实际未执行数量仍由下一次真实结果确认；本审查不增加门禁或业务范围。

## 冻结指纹

- `scripts/a152-material-scrap-ui-regression.mjs` SHA256：`949fc9736ec1eae5836986eb9d0b7348e861e0b6c013349205c665bf9008bf1b`
- `frontend/src/app/App.vue` SHA256：`20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6`

# A220-R12 已确证自有 UI 编辑锁的最小登记与闭合设计

结论：失败来自 A112 观察器把正常 UI acquire 一律置为 unknown，随后严格清理正确拒绝。最小后续修复是在 A112 专用 helper 内登记两项预先声明的自有锁请求，完整验证响应及私有锁行，并在浏览器物理终结后、actor fence 关闭前完成严格的同会话释放；保留 `validateA112CleanupSnapshot` 的最终锁零条件。不能简单跳过全部 document-locks 写入、把200当成功，或清除已置位的 unknown。本文件只提供设计，不批准当前现场恢复/重开fence/清锁/新suite，也不把现有 FAIL 改为 PASS。

本代理仅只读指定公开 child 与相关 main/helper、Controller/Service、Vue/transport及表结构源码；未读private、未执行DB/API/浏览器/进程/测试，未改repo。

## 本次实际证据与来源

公开 child `verification/a112-108b6ed6-8a53-4926-a5ad-37840464459e-result.json` SHA `91a4abc5abe93644bf6aba2db847317935498effe1cad7d3cdeb09a342a6e9ea`：27个已创建文档（quote1/order25/notice1）、26个audited、unresolvedIntents=0；checks完整产生、无主流程error、9张图路径，未作新的视觉复核。仅两条 non-GET/HEAD 浏览器请求：

- POST `/api/document-locks/salesOrder/XSDD000842/acquire`，settled=true/status200。
- POST `/api/document-locks/deliveryNotice/FHTZD000426/acquire`，settled=true/status200。

最终 pending0/rejected0、fence CLOSED/activeCount0，但 fixture.unknown=true/commitAttempted=false/cleaned=false，cleanupError 为 unknown mutation outcome。两条公开请求证据没有完整响应body、session绑定或锁行；不能事后补造它们。原父未发布最新正式结果、canonical保留及actor quarantine按root事实继续保持，不能使用仍旧9aa…的latest当新父结果。

审查来源 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| scripts/a112-table-core-scroll-regression.mjs | `2da87b0730b82f3963ae27daa97d1ae121fc7b4eb74f7e6935d1888cbc52e02d` |
| scripts/helpers/a112-owned-fixture.mjs | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| backend/src/main/java/com/jdy/erp/shared/api/DocumentLockController.java | `644dc0d03b694e493539d2baeb924bb0181e77e63486f5534e5f7b639a175e0d` |
| backend/src/main/java/com/jdy/erp/shared/application/DocumentLockService.java | `b40f6a21b61f41d4842d7d905c033c236d7630ecfd7dcd4868195910b6f4f69f` |
| frontend/src/services/documentApi.ts | `84cf8bb1d2a4f510f00ff485acb9d97d55637bed263ca3acbfa08ecdff03c79b` |
| frontend/src/app/App.vue | `20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6` |
| backend/src/main/resources/db/migration/V48__document_edit_locks.sql | `81d034b2cf00e502c554f84c571ad4ca8fe88ffb61abf841a3475a907fd12a5e` |

## 真实接口合同，不能假设的字段

`DocumentLockController` acquire 为 POST `/{type}/{billNo}/acquire`，release 为 DELETE `/{type}/{billNo}`；override 另有独立权限，本修复不允许它。`DocumentLockService.acquire:45–74` 在无锁或同holderUserId时插入/更新，冲突时仍可能返回 HTTP200 readonly。因此成功必须验证完整body中的 mode=editable、locked=false、readOnly=false、overridden=false、holderUsername 与actor相等，并把 holderName/expiresAt 与真实完整锁行对应；200或response.finished alone不构成归属。

锁表没有id UUID、document_id、session_id或version，主键是 `(document_type,bill_no)`。实际全部列是该复合键、holder_user_id、holder_username、holder_display_name、acquired_at、expires_at。文档UUID必须从已经完成CREATE/AUDIT并冻结的 fixture.documents额外关联；不能伪造锁UUID/session字段。release SQL仅按精确type/bill/当前holder_user_id删除，响应为 `{ok:true,released:boolean}`；它不返回锁行或删除计数，也不具备 acquired_at/expires_at 的原子full-row CAS。

会话证明沿已有一次 actor.login（其本身核用户名/角色/账套/schema）及同cookie addCookies，不再登录。每项浏览器锁请求要绑定同一context及实际发送的受保护session cookie与该初始cookie相等，保全私有证明/公开布尔或摘要；不可把cookie、session值、签名/控制能力写入公开result。服务只按当前用户归属锁，不是按浏览器session字段归属；报告必须保留这个区别。

Vue `applyDocumentLock:2790–2817` 会在打开可写详情时acquire，`tabs.onBeforeClose:1129` 以 `void releaseDocumentLock` 发出异步释放。现有销售“新建”路径 `App.vue:1809` 会清掉lockedObjectId；A112恰好经过该路径。beforeunload只处理dirty提示，没有可靠锁release。故不能依赖切tab、新建或browser.close自动清掉两锁，更不应为释放锁改动原业务Vue/保存单据或减少UI覆盖。

## 最小候选实现

1. 在现有两次 `open-document-${orderNo/noticeNo}` click之前，调用本A112 fixture的窄登记函数保存LOCK_ACQUIRE_INTENT。唯一允许集来自这两次实际计划打开的已完成文档UUID、kind→salesOrder/deliveryNotice、完整billNo和actor；不是所有25订单，更不是所有当前数据库中该actor的锁。保存前以只读SQL核精确目标key无既有锁，冻结完整105保护与已登记文档关系。不得凭单号前缀、同holder或URL形状单独认领。
2. request observer同步登记原request与该待完成intent，精确匹配origin、method POST、无query/hash/额外路径/请求body的完整acquire URL、该context/session。未知路由、其他文档、override、重复未预期acquire、body或session变化仍立即 latch unknown。仅识别的pending锁操作暂不当成“未知业务写入”，但必须保持pending，尚不授予清理权。异步header/response验证要在发起时纳入已有operations tracker，不能用无人等待的async事件处理器。
3. response处理保留同一原request/response；等待真实网络终结并完整读取body、解析JSON、私有落盘，再断言HTTP200与上列实际成功语义。以受控只读SQL读取唯一复合key完整锁行，核文档映射、actor UUID/username、holder显示名及expiresAt与响应一致，时间字段以不丢精度的规范格式对应，并保存原full row。只有响应与行都确证才标ACQUIRED；transport/body/parse/持有者/模式/完整行不符保持unknown或未决，不能在随后成功响应后清除unknown。
4. finally保留原分阶段尽力关闭结构。在browser.close确认物理终结及其后drain完成后、`actor.closeAndDrainRequestFence()`之前，插入已登记锁release阶段。浏览器已停，避免late acquire与释放竞态；Node仍使用原apiCookie，fence必须仍OPEN。释放前逐一比较当前完整锁行与ACQUIRED冻结行；其余actor锁必须不存在，原非owned保护也必须相等。只对已登记且未被确证释放的精确key保存RELEASE_INTENT并发出一次DELETE；采用专用窄release transport/intent，不把现有三draft/两owned-audit的POST接口放宽成任意method/path。
5. 每个DELETE保留原fetch/body promise与私有完整HTTP回执，必须status200、完整JSON `{ok:true,released:true}`，随后只读SQL核该key为零。GET status不能替代SQL行零证明：status还能返回editable且自身有过期清理副作用。`released:false`、404、session更换、response缺失、超时/transport失败均不当成功，不能自动再DELETE。若原UI确实先发了DELETE，也必须经过同等预先登记/完整receipt/row0证明，才能标RELEASED并跳过重复；单纯行已不见不补造API回执。
6. release操作/完整body纳入drain，之后无论前阶段成功或失败仍尽力CLOSE_AND_DRAIN。只有clientsClosed/pending0、锁intent全部终结、fence CLOSED0、unknown=false，才继续既有helper cleanup；保留 `current.graph.doc_edit_lock.length===0`，业务COMMIT→actor.cleanup→105原行/日志/余额/编号后验顺序不变。任何lock失败时继续保全原图和canonical，不为了日志或identity闭合绕过业务保护。

这套API释放是“固定key/holder/user-session + 前后full-row证据 + 唯一已停浏览器writer”，不能宣传成服务端原子full-row CAS。若实际无法排除同actor另一调用者、重复刷新/替换行或前后完整行漂移，应拒绝该release路径。若root改选fence CLOSED后直接SQL删除锁，则需要新的明确登记行、锁内full-row CAS/精确删除数及PG反例，不能直接删除按holder筛出的所有锁，也不能拿当前PG零锁模型PASS覆盖新SQL分支；这不是本稿首选的最小改动。

## 37条原锁与原105保护不得豁免

本次公开 fixtureBaseline.protectedBefore.doc_edit_lock 实际为count37、SHA `4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08`。Service.acquire/release/status/assertWritable都调用 `cleanupExpired():216–218`，执行全表 `DELETE ... WHERE expires_at<=now()`。因此“使用官方release API”不等于“只产生一行副作用”；不应新增status探测、批量扫锁或以过期为理由抹去原基线差异。

新候选必须继续将这些非owned锁计入原保护，不能按过期状态、同单据前缀、actor类型等扩大排除。若原锁已/将跨过期点，正常UI/API可能导致全表清理；原保护出现差异必须明确失败并单独核证，不能偷偷刷新baseline、恢复/删除历史锁或宣称105保持。对新run在写前可用既有只读capture明确检查本路径的过期副作用条件；不改变生产锁超时/cleanupExpired、不加通用auth白名单或将正常业务守卫放宽。当前37行实际是否发生变化必须由root新鲜证据证明，本代理未读DB/private，不能下“原行已保持”的结论。

## 精确验证与当前事故边界

新增本地合同只围绕新锁分支：非owned/type错/route错/override/额外body/重复与session错拒绝；HTTP200但readonly或holder错拒绝；body未终结/丢回执不可清理；fullrow变动/替换者/非owned原锁摘要变化拒绝；两项正确acquire→release完整闭合→既有锁零；released=false或一次DELETE未知不自动重放；失败阶段仍关闭browser/fence但不清业务图。原UI所有断言、9图和既有timeout原样保留，不能通过删正常打开详情、伪造客户端锁响应或拦截掉真实acquire来过门禁。PG生成器未改变时旧8项只沿原已审SQL范围承接，不宣称它覆盖新增浏览器/锁API协议。

对于已经结束的 selected02，原记录只有settled200而没有上述完整锁receipt；actor又已disabled/quarantine、fence CLOSED。不得复用此设计自动登录、重开fence、DELETE、改unknown或补成PASS。先由root在既定事故恢复边界独立核确证图/锁/105原行、实际终态与canonical归属；完成具体恢复review和安全收束前不启动新suite、清canonical或重跑。主A2209/10/full2/2、R12当前第3提交及原FAIL保持，本稿不构成新执行授权。

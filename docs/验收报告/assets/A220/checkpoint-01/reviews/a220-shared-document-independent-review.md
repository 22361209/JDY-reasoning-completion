# A220 共享单据五文件独立复核

结论：对照 `/tmp/a220-shared-document-review.md` 修复前7项阻断与当前 docs/12，本次指定五文件未发现剩余 P1/P2；7项均在源码层关闭。可进入共享 Vue 异步合同及后续真实 HTTP/页面验证。本报告不是运行 PASS，不替代页面、服务端权限、锁或迁移验收。

范围：useDocumentModule.ts、DocumentForm.vue、StandardDocument.vue、documentActionRules.ts、app/documentPermissions.ts。只读当前源码、获准的 git diff，以及两处直接依赖（session key、输出 API 返回形式）；只写本 /tmp 文件，未执行测试、构建、API、数据库、服务、浏览器或 Git 写入。五文件实际 SHA 与修复者冻结表逐项一致。

## 原7项阻断逐项复核

| 原项 | 本次当前源码证据 | 静态结论 |
| --- | --- | --- |
| 1：直接编辑与迟到候选/价格 | useDocumentModule:239–244 定义当前 R/C、草稿与所属session相交；:1008–1024、1035–1213、1229–1452、1460–1603 在编辑、增删复制/拖动、粘贴、候选和价格入口检查 canEdit。:332–343 为session/权限同步watch，:1551–1560 作废三类请求序号并关闭弹层。异步粘贴:1167–1171、候选:1257–1261、价格:1441–1448 均在await后验证权限/上下文和原序号/目标身份。DocumentForm:610–677 头字段及lookup回调在改form/emit前检查 canEdit+锁+原草稿规则，模板:81/144亦收紧。 | 关闭。无C的R/RA不能借公开编辑handler写入表头/行；撤权或session变化后旧回包不再落入当前表单。原固定来源、剩余量、行目标与人工价格序号判断保留。 |
| 2：迟到输出 | useDocumentModule:932–957 在发起前检查canOutput；:937–939、948–952 在await后检查捕获的read权限/代次及当前canOutput，才更新消息/打开PDF。失效blob回收。documentApi:474–479、601–620 经窄只读确认仅返回text/blob URL，没有内部先下载或window.open。 | 关闭。撤R、session/tenant切换、换单或卸载后的旧输出结果不会继续打开或显示成功。 |
| 3：下游目标R | useDocumentModule:280–283 源追溯可用性包含当前R、所属session及源type R；:974–982 再查后导航。:985–1005 下游弹层与目标导航分别检查当前R/所属session、精确目标type R，未知type在helper拒绝。 | 关闭。嵌入来源编号/下游摘要不等同于额外授予目标完整详情读权。 |
| 4：卸载旧handler | useDocumentModule:162 的disposed已响应式；:239–244 能力均相交disposed，:320–329 卸载置true、提高revision、作废候选和确认。save:644–648、audit:723–731、reverse:787–790、delete/生命周期及输出亦先验相应能力。:174 回包也拒绝disposed。 | 关闭。保存/审核/反审/删除等保留handler不会在卸载后新发API；响应守卫仍在。 |
| 5：换上下文清确认 | useDocumentModule:1543–1548 统一清删除、反审/红冲、零值保存、生命周期及下游弹层。该函数由session/权限watch(:332–343)、换单读取开始(:517–519)、详情应用(:398–402)、新建reset(:360–364)、下推草稿(:600–604)、缓存恢复(:1923–1927)、卸载调用。confirmDelete:827–836 检查pending；confirmRisky:773–784检查仍有合法意图；confirmLifecycle:882–890检查意图及当前权限/状态。StandardDocument:149–154/180–193 另在C/锁/可见性失效时取消新建确认，确认必须仍有pending。 | 关闭原报告所指的单据动作旧意图。新单据B不会沿用A的删除/状态/红冲确认。新建操作仍只产生本地空草稿，不引入业务写入。 |
| 6：RA审核脏缓存 | useDocumentModule:220–228 独立本地dirty与runtime dirty相交；:249 的canAudit要求已持久化+单号+草稿+无未保存修改+A，:724–727 发请求前再次拒绝dirty；:742–744 审核期间新改动不被“审核成功”覆盖。:1910–1914 缓存保存dirty，:1939–1940恢复。:536–539/575–579仅实际应用已保存详情时清dirty，未加隐式save。 | 关闭。脏缓存撤C后保留RA不能审核；真正干净、已保存的RA仍可审核，不要求C。 |
| 7：tenant code fallback与ABA | useDocumentModule:157 采用accountSetId || accountSetCode并合并masterDataSessionKey；:170–175捕获revision/session，:332–343以flush sync对变化提高revision，即使A→B→A回到同一字符串，旧revision也不相等。缓存读写:309–325现在所有共享类型均按type+session隔离，并拒绝把旧所属session表单缓存进新session。session.ts:9–12的masterDataSessionKey实际包含username与loginEpoch。 | 关闭。盘点expectedAccountSetId检查:532–534/571–573/650–652保持严格，不把fallback当作服务端tenant身份。 |

## 动作与既有行为交叉检查

- `app/documentPermissions.ts:38–49`：真实hasPermission回调；未知类型/动作拒绝；普通域R为全部写动作前置，再精确C/A/V/D，无旧A通配或A隐式C/V/D。LOCK为R+任一写。receipt/payment保持finance.settle单一专门码；映射本身不新增生命周期或输出能力。
- `useDocumentModule.ts:242,249–271,848–861`：save=C；audit及状态=A；reverse/red=V；delete/void=D。原DRAFT/AUDITED、已保存、来源/红冲/关闭/冻结等业务条件继续相交，RA未被整页“不可编辑”误作禁止审核。
- `StandardDocument.vue:156–176` 分派前检查当前action可见/可用；其props默认表:93–125为buildDocumentActions提供明确布尔值，因此这里不会误把ActionBarItem可选字段的undefined当成某个原有合法action。`documentActionRules.ts:65–82` 原状态/锁逻辑保留并新增独立canCreate。默认true仅承接可选props兼容，具体外围必须显式传权限；本报告不把默认值当成独立授权。
- A215/A219的内容保护保留：`captureStockCountRequest` 默认protectFormContents=true，stockCount/gain/loss与purchaseReturn仍比较完整form(:153–179)；save/audit/reverse/delete/lifecycle仍使用默认保护。只有候选、价格与只读输出显式false，仍保留权限/session/revision；没有为了A220放宽既有生命周期内容保护。盘点快照仍先恢复header再恢复lines(:1928–1936)。

## 证据边界与后续既定验证

本次仅确认源码控制流，未复跑共享Vue或旧A215/A219合同。root应按既定一次门禁实际覆盖：R/RA直接编辑拒绝；RC候选/粘贴/价格在撤权及session/tenant ABA后不落地；迟到PDF不弹窗；下游缺R不导航；卸载handler不请求；A确认换B不执行；脏RA缓存拒绝与干净RA审核成功。已有独立表单138场景不自动覆盖这五文件。

外围App/包装器、EntryTable内部、完整来源API、服务端拒绝与锁取得/释放分别由其负责人的既定审查及真实门禁闭合；本报告没有据此重新扩大实现范围或宣称整个A220完成。原修复前BLOCKED记录保持，只追加本次范围内静态关闭结论。

## 最终来源SHA256

| 文件 | SHA256 |
| --- | --- |
| frontend/src/modules/documents/useDocumentModule.ts | a026cbc7693665abae3d3f977af5b97ddee5a99fa373bb54d5e25771bf957ab2 |
| frontend/src/components/DocumentForm.vue | 8bb8e6b42e554adaea47371b146406a3a7e0cc51d8997d6cb0ba50869e93190c |
| frontend/src/components/StandardDocument.vue | e698561241fd235c52f292675fe832b60b1959f63f33b57d23e86cdc52fb978b |
| frontend/src/components/actions/documentActionRules.ts | e81654a29cd22d18de6e8524f2de82d6fb6ebd52f17a3dd88271cc36f483a366 |
| frontend/src/app/documentPermissions.ts | 3e62967abe6975b504472512950b7629f37c5e6572683addb8d3156b8c3e5414 |

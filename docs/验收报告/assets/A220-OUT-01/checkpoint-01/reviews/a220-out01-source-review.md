# A220-OUT-01 冻结源码独立审查

结论：**未发现 P1/P2，源码审查通过。** 可进入本包既定一次构建和新合同/真实下载验收；该结论不代表真实浏览器下载、headed PDF、28组岗位或主包 A220 已通过。主包未验收检查点 fd985f82 及历史 FAIL 保留。

只读范围：docs/12 当前 A220-OUT-01 合同、以下四文件相对检查点 diff、直接被调用的既有权限/上下文守卫，以及服务端整单 CSV 的内容与命名协议。没有读取正在编写的 a220-out01-document-download-contract.mjs；没有运行测试、浏览器、服务、API、数据库或 Git 写入，没有编辑仓库。既有子代理分担服务层/新脚本断言窄审，也无上述执行。

## 冻结来源

逐文件实读 SHA 与 verification/a220-out01/implementation-01-pins.json 全部一致：

| 文件 | SHA256 |
|---|---|
| frontend/src/services/documentApi.ts | 84cf8bb1d2a4f510f00ff485acb9d97d55637bed263ca3acbfa08ecdff03c79b |
| frontend/src/modules/documents/useDocumentModule.ts | a1ab22053f503cf69c6b9746f60fef0a891c3bfcffb68727e4d68b5b80dcf0c2 |
| frontend/src/modules/sales/sales-out/useSalesOutDocument.ts | 15a664d55b6ab7ab489cd5ab91f00526bd8d7679e87b08744123b147ab1b9627 |
| scripts/a220-document-role-regression.mjs | 66e53c9087ddb146de6103332d93a57a22674e532d58fe1b4ab8aa8f1ec28885 |

## 核对结果

1. **服务层仍无自动下载。** documentApi.ts:474–476 沿原 outputTypeByDocumentType 和原整单 export.csv 路径，返回原 string data/错误协议，新增 filename；:647–655 的 HTTP拒绝、读取或网络异常返回失败。fetch/response迟到不自行生成 URL 或点击 anchor，副作用仍由消费者在当前权限/上下文验证后显式发起。
2. **文件名优先级与安全处理成立。** :621–644 对 filename* 只解码 UTF-8 带语言格式，优先于普通 filename；非法编码回到普通项或 type-billNo.csv。普通 quoted/unquoted 与 quoted escape 被处理。路径分隔符、控制字符和常见非法文件名字元被过滤，前导点与尾点空格去除，服务端候选要求.csv；回退名仍确定。没有把文件名当 HTML、路径或脚本使用，也没有增加其他输出类型。
3. **当前 CSV 字节边界明确。** 直接协议 backend/src/main/java/com/jdy/erp/reports/api/DocumentOutputController.java:48–74 从固定“单据类型,”开始构建无 BOM 的 UTF-8 CSV，文件名为 documentType-billNo.csv，并发送 UTF-8 Content-Disposition。documentApi.ts:653 的 response.text() 与 :480 的 UTF-8 Blob 对当前接口保留中文、逗号、引号和换行内容；Blob 默认 transparent 结尾不会转换行尾。不能把这一判断扩张成任意带 BOM/非法 UTF-8 HTTP 内容的逐字节保证；本包没有改服务器 CSV/BOM 协议，真实脚本将直接比较当前响应原字节。
4. **URL/anchor 释放与错误文案成立。** :479–495 创建 URL 后，createElement、属性赋值、appendChild、click 的异常均进入 finally；remove 与 revoke 使用嵌套 finally，remove 报错也尝试 revoke。createObjectURL 自身失败时尚未得到可清理 URL。两消费者 catch 不写成功文案。没有永久 anchor、storage、副本下载、额外接口或异步下载队列。
5. **通用消费者下载前拒绝失效上下文。** useDocumentModule.ts:274–280 的 canOutput 已要求 R、当前文档所属session、已保存、非空单号及 DRAFT/AUDITED；:934–951 新增下载只在请求捕获的 isCurrent、当前 canOutput 和捕获单号全通过后。:170–183 复验 revision/session/权限/disposed；:321–344 卸载和真实session/账套/permissionCodes 的同步观察使同tick ABA 也递增revision；:361–365、:399–402、:513–520、:1934–1938 的新建、加载/换单、恢复快照先失效旧请求。拒绝均发生在 URL 创建之前，保持已有其他输出与生命周期入口。
6. **销售出库独立消费者边界成立。** useSalesOutDocument.ts:714–735 先要求 R 与已有 hasPersistedDraft、有效状态、非空单号；返回后同时检查 accessEpoch、当前 R/active、hasPersistedDraft、捕获单号和有效状态，之后才下载。:110–115、:130、:155–160 保留真实会话/账套/权限同步代次与卸载保护；:197–222、:278–303、:309–326 的新建/加载/应用详情/下推均使旧代次失效。没有将未保存下推草稿扩大成可输出，没有改变打印、权限策略、库存或来源累计。
7. **真实角色脚本新增的是验收证据。** a220-document-role-regression.mjs:528–537 要求浏览器 download 次数恰好1、suggestedFilename 精确为服务端固定协议名；saveAs 后读取真实文件 Buffer 与当前 response.body() 严格相等，保留双方 hash 并保存关键截图。没有合成下载或在测试中额外点击 anchor。原400ms有界观察窗、零下载 FAIL 分支、角色/fixture/cleanup/PDF断言没有改动；脚本仍需要真实运行，截图和断言当前尚非新运行证据。

## 未决验收边界

本审查只覆盖上述冻结源码。一次新合同应实际验证 R/已保存成功、失败和 filename 各分支、两个消费者的撤权/permission/session/tenant ABA/换单/新建/卸载，以及 DOM/URL 故障清理；实际浏览器需证明当前 Chromium 真正取得一次文件、文件名和字节吻合并完成原标准收尾。立即 revoke 的浏览器实现表现、实际事件时序与 headed PDF 均由真实运行承担，不以源码 review 代验。没有提出新增下载框架或范围外产品修改。

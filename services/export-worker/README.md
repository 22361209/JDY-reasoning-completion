# 导出工作进程契约

从仓库根目录以 services/export-worker/Dockerfile 构建。Python 3.12 标准库，默认监听回环端口 8080，服务名 export。除 GET /healthz 外的请求按部署包 README 签名。由主后端先核对操作人、账套、单据权限和业务快照，轮询及下载时再次鉴权，禁止浏览器直连。

| 方法和路径 | 请求与返回 |
| --- | --- |
| POST /v1/{tenant}/jobs | JSON 必填 kind，成功 202 返回 {id}，随机任务编号。参数错误 400，超预算 413，队列或保留槽已满 429。 |
| GET /v1/{tenant}/jobs/{id} | 空请求体，200 返回 {state, bytes}。状态 queued、running、done、failed 或 timeout。 |
| GET /v1/{tenant}/jobs/{id}/artifact | 空请求体，完成返回 200 二进制流，未就绪或失败 409。 |

tenant 仅 1–80 个 ASCII 字母数字、下划线或短横线。跨账套、未知、已回收均返回 404，签名错误 401。任务内容错误可能在进入运行态后失败。无下载公开链接。

| kind | 输入约定 | 产物与状态 |
| --- | --- | --- |
| photos-zip | files 数组 1–128 项 {name, jpeg}，仅可信媒体服务返回的 JPEG Base64，安全文件名加 .jpg | 已提供 ZIP，调用方设置 application/zip |
| ci-pl | shipmentId、snapshotId、locale、currency、templateVersion | 预留商业发票和装箱单 PDF 包，当前 501 |
| catalog-xlsx | snapshotId、columns、locale、thumbnailObjectIds | 预留带图 Excel，当前 501 |
| photos-pdf | shipmentId、snapshotId、photoObjectIds、pageSize | 预留货照 PDF，当前 501 |

默认并发 2、排队 4，含完成记录最多 16。输入与产物各限 8 MiB，Linux 渲染子进程虚拟地址空间上限 256 MiB，60 秒到时终止进程组并回收，服务关闭时停止接单并取消等待任务，完成后 600 秒过期，最多 5 秒执行一次清扫。容器另限 1 GiB。渲染进程无继承密钥，任务无任意路径或命令入口。当前只在单进程内存暂存，重启丢失，调用方负责幂等和重建。大包须拆批，未来通过受控对象引用和流式渲染扩展。禁止用任务队列替代业务账簿。

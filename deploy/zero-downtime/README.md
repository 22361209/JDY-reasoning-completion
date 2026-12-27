# 事项 343 A · 离线接管包

本包仅新增独立部署工具与无账务写入的外围工作进程。墙钟不限，Goal 15000000 tokens，最多本地提交 1 次，并发 0，累计不限但不派工，full 0。达到 70% 停止实现。禁改存量、Docker、云连接、真实数据、main 写入、推送、部署。针对性验证为 Bash 语法、离线单测、真实临时目录发布回滚和 SQL 正反例。独立自审，收据在指定 scratch 报告。

本 worker 负责新目录 deploy/zero-downtime/.run 下全部临时沙箱与模拟命令。独占创建，登记设备号及 inode，子进程退出后核对身份逐项清理，身份不明保留当日复核。Python 使用 -B，禁止生成缓存。

R1 在 f6ce3c14 上仅追加 1 笔提交，限定本包四项 P1 和离线回归。墙钟不限，Goal 15000000，并发 0，累计不限但不派工，full 0，70% 停止实现。沿用上方禁区与临时目录登记清理规则，含媒体超时子进程。相对 d660b892 只允许新增。

## 接管顺序

下列操作仅供未来独立授权的演练使用。本次没有安装或启动服务。先读 [预发隔离](staging/README.md)，用合成数据走全流程，再决定生产窗口。保留现有网关和备份，独立验证还原，先核对宿主内存、CPU、连接池与卷的容量。约 85% 核心业务仍由同一 ERP 后端负责，外围只处理文件。

### 前端及网关

1. 准备受信、独占、同文件系统、可硬链接和原子改名的 /srv/bld/web，发布账号可写，Nginx 只读。先在独立构建环境完成 Vite 构建。以本目录为工作目录执行下列命令，SHA 用实际提交值，dist 必须是已冻结的完整目录。

```sh
frontend/frontend-atomic-switch.sh --root /srv/bld/web --dist /build/frontend/dist --sha "$SHA" --keep 5
frontend/frontend-atomic-switch.sh --root /srv/bld/web --rollback --keep 5
```

2. 第一条发布，第二条仅在需回退时执行。校验入口引用、非空资源、冲突、链接后写 releases/<sha>-<UTC>。资产在 assets 硬链接池跨版复用，同名异内容拒绝。Linux 以 ln -sfn 创建临时链接并用 GNU mv -Tf 切换，macOS 以 os.replace 替代 mv。回退到上次活跃版本，至少保留两版，仅清理收据内已知旧目录。receipts.jsonl 的 switch_ns 仅含切链时间。保留 assets 以支持旧页面懒加载，另按缓存寿命、引用与访问记录制定清理窗口。禁止原地改写版本。切换前预留旧链接和收据硬链接，再以同目录临时文件、fsync、原子改名与目录 fsync 落盘 .publish.pending。写收据失败自动还原，进程中断留下的待提交记录在下次发布或回退前先撤销。恢复完成后再执行本次命令。遇无记录的漂移、不可写磁盘或未知身份，先核对现场并排除存储故障，禁止手删恢复记录。
3. 宿主 Linux 需 Bash、Python 3.11+、GNU coreutils、iproute2、ps、带 auth_request 的 Nginx。先按下节引导蓝色。把 bluegreen/nginx-bluegreen-upstream.conf 一次性复制至专属 /etc/nginx/bld/active.conf（常规文件），将 frontend/nginx-frontend-atomic.conf 作为 http 上下文配置加载。确认 mime.types、SSH 外的运维访问控制、反代头清理和 TLS。校验 Nginx 配置并在首次接管时平滑加载，核对 127.0.0.1:18089/ready 和 127.0.0.1:18088/index.html，再由外层网关从旧 8088 切至 18088。后续前端发布不重载网关，探针端口严禁对外。验证旧标签页、刷新、询价大文件与协同 SSE。
4. /media/<tenant>/<id>.jpg 等仅映射 /srv/bld/media 内派生图。内部子请求 /internal/media/authorize 必须由主后端根据登录会话、账套、对象归属和读权限校验 X-Media-Key，允许返回 204，拒绝 401/403。当前未实现该端点，未完成拒绝及跨租户验收前保持目录为空。冷数据恢复或对象存储须另接适配器。

### 蓝绿

- 先在预发检查新旧版本同时读写和回退。显式列出基线以来所有新增 Flyway SQL，运行 `python3 -B bluegreen/migration-expand-contract-check.py 路径...`。无文件无需调用。脚本只读，不自动检出版本。ALTER TABLE 仅按最外层逗号分割，新增 NOT NULL 列需要本列显式默认值。字面 NULL 会被拦截，默认表达式是否可能返回空值仍需复核。保守处理注释、引号、删改列、类型、约束、过程和动态执行，可能误报或漏报，必须复核锁表、回填、触发器、默认值、旧调用与会话格式。豁免只能在独立审签后传 `--approved 文件SHA256:DB-编号`，内容变化失效。收缩阶段等旧版下线且回退窗口关闭后另作迁移。禁止据单一检查放行。
- 核心启动会执行 AccountLifecycle 的平台及账套升级和任务恢复，当前代码检查 Flyway 精确版本。优先只切无迁移的兼容发布。若旧版无法共存、无法重启、存在重复调度或跨副本状态分歧，禁止蓝绿接管。数据库变更不会随流量回滚。
- 在 bluegreen 目录以受控环境设置 BLD_DATA_NETWORK（已核实的生产数据网络，含 postgres 和 redis 别名）、BLD_PUBLIC_BASE_URL、BLD_PRIVATE_ROOT_HOST、BLD_BACKUP_HOST_DIR、BLD_DB_PASSWORD、BLD_MAINTENANCE_DB_PASSWORD、BLD_TENANT_CREDENTIAL_KEY、BLD_INQUIRY_PREVIEW_KEY 和 BLD_PRODUCTION_PREVIEW_KEY。两色共享会话、密钥、私有卷与备份目录。验证路径、权限、锁、定时任务互斥和停机预算。首次仅引导 backend-blue，命令为 `docker compose -p bld-bluegreen -f docker-compose.bluegreen.yml up -d --build backend-blue`。确认直连 18081 健康后接入上述网关。
- 执行 `./backend-bluegreen-cutover.sh` 发布，`./backend-bluegreen-cutover.sh --rollback` 回拨。宿主独占 /etc/nginx/bld，禁止并行手改配置或替换容器。脚本将 active.conf 与本机响应头交叉核对，只重建空闲色，检查 18081/18082 健康与容器日志，再验证候选配置、原子替换、全量 nginx -t、平滑 reload 和探针复核。先持久化 cutover.pending 和 previous，再换 active.conf。普通发布失败恢复原 include 并再次验证。紧急回退在 reload 前失败只还原配置和标记，reload 后探针、日志或排空检查失败则保留目标路由，人工核对后用 --rollback 重试，禁止自动反切故障色。新槽位从启动时刻起检查最后 5000 行，温备只检查近 5 分钟末尾 2000 行，允许温备无新日志。两者均识别独立大写 ERROR 级别。若仍有 cutover.pending，禁止继续构建，用 --rollback 重试恢复，发布中断回到原色，回退中断重试原回退目标。已自动恢复的发布再次回退只确认状态。命令异常、信号中断或日志缺失应人工核对 active.conf、previous、实际路由与容器身份。每色 5 GiB 为初始上限，需压测。旧进程保持温备，旧 Nginx worker 自然排空，下次复用前检查连接与 worker，SSE 长连接可能阻止再发布。回退只适用于已记录且健康、日志无 ERROR 的上一色。不得强制停止旧色来绕过排空。
- 可选 docker-compose.workers.yml 与蓝绿文件按此顺序合用，配置独立 MEDIA_HMAC_KEY、EXPORT_HMAC_KEY，单独启动 media-worker、export-worker。后续切换与回退均附加 --workers 保持网络。工作进程不发布端口，无账务数据库访问，内部客户端、密钥注入和业务权限仍需单独接入。预发与生产绝不共用密钥。

## 内部 HTTP 签名

两种工作进程默认绑定 127.0.0.1:8080。仅容器内通过 WORKER_BIND_HOST 覆写为 0.0.0.0，限独立内部网络，不发布端口。GET /healthz 免签，仅返回存活标志，不代表队列或下游就绪。其余请求读取正文前先检查签名字段和时间窗，拒绝 Transfer-Encoding 和重复或非十进制长度。POST 缺长度返回 411，正文总读取期限 15 秒，超时 408。读完后核对正文签名并防重放，处理器内部异常只返回 500 和空对象。

每个服务最多同时处理两个 HTTP 请求。收到 SIGTERM 或 SIGINT 后停止接单，关闭任务执行器。子进程独立会话，双向管道按块传输，输出超过上限一个字节、超时或关闭时终止整组并等待直属进程。容器 init 负责孤儿回收。基础镜像按 [官方多架构索引](https://raw.githubusercontent.com/docker-library/repo-info/master/repos/python/remote/3.12.16-slim-trixie.md) 锁定，升级时重新核对版本和摘要。


[媒体](../../services/media-worker/README.md) 和 [导出](../../services/export-worker/README.md) 仅在私有网络提供。每个进程注入不同的 WORKER_HMAC_KEY，使用至少 32 随机字节生成的 Base64 文本作为 UTF-8 密钥，不二次解码。发送 JSON UTF-8 原始字节，显式 Content-Length，无分块，GET 体为空。以下每行以一个 LF 连接，最后无换行。

```text
media 或 export
大写方法
完整原始路径
X-Time
X-Nonce
请求体 SHA-256 小写十六进制
```

X-Time 为十位 Unix 秒，允许偏差 60 秒。X-Nonce 为 16 随机字节的小写十六进制。X-Signature 为上述内容的 HMAC-SHA256 小写十六进制。验签后在窗口内拒绝重复 nonce。回放表仅本进程有效，重启或扩容前另接共享防重放与业务幂等。内部跨主机流量需要 TLS，签名不加密数据。

## 离线复核

在仓库根使用 Python 3.11+ 和含 WebP 的 Pillow 12.2.0，运行 `python3 -B deploy/zero-downtime/offline.py`。收集三个目录的测试，复用的离线入口不触发 Compose、Nginx 或网络。仅本包新增 shell 脚本执行 bash -n。离线结果不能证明云端时延、真实吞吐与零断线。

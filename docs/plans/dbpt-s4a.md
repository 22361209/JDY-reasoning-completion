# DBPT 切片 4A

墙钟不限，Goal 15000000 tokens，本地提交最多 1，并发 0，累计不限，full 0。仅双基线退役、隔离验证及交接，不改 main、不推送部署、不接触既有容器与数据卷。本人登记并回收 verification/runs/dbpt 下 s4a、切片脚本临时目录、临时 PG16/Redis、构建进程及新建 backend/target、frontend/node_modules 和 dist。

## 退役与终验

基于 c2128538，旧 V1–V133 共 130 SQL 和 1 Java（124），无 90/91。另删除两份 delta 和三份单库兼容脚本，封闭历史 CLI。归档证据不变。经协调者确认，平台 V2 完整折入 V1，原 15 表加 retired_route 和 employee_audit_pending 共 17 表，授权后再次撤销旧路由修改权限。租户 88 表。仅限新库，曾应用任一旧版基线的库都不能直接启动。委外改验新库幂等、历史发料阻断、期初核对和两条编号规则，不再验证旧版本间升级。

- Java 21、PG16.14 和 Redis 7，回环 55439、55441、55442。slice1 首次发现运行授权 SQL 误计入迁移，限定目录后冻结规范化结构与种子摘要，最终 16.444 秒，364/2647 个对象、12 废表和旧同步函数排除、各 7 序列、3/19 触发器、独立账号跨库拒绝及撤权通过。slice3a 调用无参数 backend-test.sh 共 116.50 秒，17 套新 XML 149/149，含 ArchitectureTest 和权限负测，失败、错误、跳过均无。独立恢复演练 10.922 秒，含 Flyway 表为 18/89，含 1 个附件。
- scripts/tests 的 Python 88/88（0.802 秒）。Node 首次缺 VM 模块和匹配浏览器依赖，任务目录离线安装 playwright-core 1.62.1，NODE_PATH 指向其 node_modules，node --experimental-vm-modules --test scripts/tests/*.test.mjs 505/505（3.258 秒，含 UI 9）。Compose config 1 正 4 反 0.278 秒。vue-tsc -b 和 Vite 6.541 秒，有大包提示。范围生成无差异、合同、交付、策略分别 0.045/0.044/0.142/0.045 秒。运行路径旧口令、私钥及明文配置模式未命中，未发现旧迁移引用。现行文档 288 份通过（0.200 秒），历史缺链 2236、退役引用 1。历史 Flyway CLI 的 14 条拒绝用例单独执行通过，未恢复旧治理门禁。双基线 9c135b45 与 main 空白检查及 git diff --check 通过。
- 本轮 7 个临时容器按 ID 删除，原四容器 ID 未变且健康。已回收任务目录、临时依赖、构建输出及 tsbuildinfo。开发、测试、环境及旧脚本、验收估计分别 3、2、1、1 分钟，部分并行。提交 1/1，代理及 full 均无，Goal 实耗不可见。未操作活体、未做旧数据转换或浏览器验收。

## 4B 离线冷备和本机切换（待单独授权）

以下 Bash 仅用于已批准的本机空库重建，不能迁入原业务数据。需要保留线上业务时，先另做逐账套转换和对账。盘点外部附件、备份、凭据与未完成任务，核实原配置及镜像可回滚。关闭入口，排空写入与会话。先在密码管理器生成并保存三份互异的随机数据库口令 JDY_INIT_DB_PASSWORD、JDY_MAINTENANCE_DB_PASSWORD、JDY_DB_PASSWORD（各用 openssl rand -hex 32），JDY_TENANT_CREDENTIAL_KEY（openssl rand -base64 32，永久保存），JDY_BOOTSTRAP_ADMIN（字母开头的独立具名账号，4–64 位，禁用默认名），JDY_BOOTSTRAP_PASSWORD（独立随机，至少 20 位、10 种字符）。安全导出这六项，禁止打印环境。另将 COLD_ROOT 指向仓库外加密本机目录。Compose 配置平台 erp_platform_runtime、维护 erp_maintenance、Redis redis:6379，初始化脚本只对空卷生效。

```bash
set -euo pipefail
umask 077
cd "/Users/linzhenyue/Projects/JDY 推理补完"
test "$(git branch --show-current)" = main
test -z "$(git status --porcelain)"
old=$(git rev-parse HEAD)
new=$(git rev-parse 22361209/erp-db-per-tenant)
git merge-base --is-ancestor "$old" "$new"
: "${COLD_ROOT:?}" "${JDY_BOOTSTRAP_ADMIN:?}" "${JDY_BOOTSTRAP_PASSWORD:?}"
cold="$COLD_ROOT/dbpt-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$cold"
printf '%s\n' "$old" > "$cold/previous-head"
dc=(docker compose -p infra -f infra/docker-compose.yml --profile apps)
git show "$new:infra/docker-compose.yml" | docker compose --project-directory "$PWD/infra" -f - --profile apps config --quiet
vol=infra_jdy_postgres_data
test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' jdy-erp-postgres)" = "$vol"
test -z "$(docker volume ls -q --filter name='^infra_erp_dbpt_postgres_data$')"
docker stop -t 90 jdy-erp-frontend jdy-erp-backend
docker stop -t 90 jdy-erp-redis jdy-erp-postgres
test -z "$(docker ps -q --filter volume="$vol")"
test "$(docker inspect -f '{{.State.ExitCode}}' jdy-erp-postgres)" = 0
docker run --rm --network none --mount "type=volume,src=$vol,dst=/source,readonly" \
  --entrypoint tar postgres:16 -C /source -cf - . > "$cold/pgdata.tar"
(cd "$cold" && tar -tf pgdata.tar > index && grep -qx './PG_VERSION' index &&
  shasum -a 256 pgdata.tar > SHA256 && shasum -a 256 -c SHA256)
```

停止点。另在隔离卷以原镜像验证冷备可启动、库表及附件可读。任何异常保留原卷及容器，禁止继续。确认冷备后在同一 Bash 中执行，禁止 down -v。保留原镜像和私有配置，未开放写入前如需回退，先停新栈，再用旧提交独立工作树、原配置和原卷恢复，禁止将双基线指向原卷。开放写入后先核对增量。

```bash
test "$(git rev-parse HEAD)" = "$old"
test -z "$(git status --porcelain)"
git merge --ff-only "$new"
"${dc[@]}" config --quiet
"${dc[@]}" up -d --wait postgres redis
"${dc[@]}" up -d --build --wait --wait-timeout 300 backend frontend
"${dc[@]}" ps
curl -fsS http://127.0.0.1:8080/actuator/health
curl -fsS http://127.0.0.1:5173/ >/dev/null
pg=(docker exec -i jdy-erp-postgres psql -XqAt -U postgres -v ON_ERROR_STOP=1)
"${pg[@]}" -d erp_platform < scripts/check-default-accounts.sql
tenant=$("${pg[@]}" -d erp_platform -c "select database_name from sys_account_set where code='FIRST' and status='READY'")
[[ "$tenant" =~ ^erp_t_[0-9a-f]{32}$ ]]
for db in erp_platform "$tenant"; do
  expected=88
  if [[ "$db" == erp_platform ]]; then expected=17; fi
  test "$("${pg[@]}" -d "$db" -c "select count(*) from pg_tables where schemaname='public' and tablename <> 'flyway_schema_history'")" = "$expected"
  test "$("${pg[@]}" -d "$db" -c "select version,success from flyway_schema_history")" = '1|t'
done
test "$("${pg[@]}" -d erp_platform -c "select has_database_privilege('erp_platform_runtime','$tenant','CONNECT'),has_database_privilege('${tenant}_rt','erp_platform','CONNECT'),has_database_privilege('${tenant}_rt','$tenant','CONNECT')")" = 'f|f|t'
python3 - <<'PY'
import http.cookiejar, json, os, urllib.request as u
client = u.build_opener(u.ProxyHandler({}), u.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def call(name, body=None):
    req = u.Request('http://127.0.0.1:8080/api/system/'+name,
                    None if body is None else json.dumps(body).encode(),
                    {'Content-Type':'application/json'})
    with client.open(req, timeout=10) as response:
        return json.load(response)
login = call('login', dict(username=os.environ['JDY_BOOTSTRAP_ADMIN'],
                           password=os.environ['JDY_BOOTSTRAP_PASSWORD'], accountSetCode='FIRST'))
try:
    for result in (login, call('session')):
        if not result['authenticated'] or result['tenant']['code'] != 'FIRST':
            raise RuntimeError('Unexpected session')
finally:
    call('logout', {})
PY
unset JDY_BOOTSTRAP_ADMIN JDY_BOOTSTRAP_PASSWORD
"${dc[@]}" up -d --no-deps --force-recreate --wait --wait-timeout 300 backend
curl -fsS http://127.0.0.1:8080/actuator/health
```

FIRST 异步建账未就绪时先查任务状态，失败时不得重复初始化。首次完成后从持久配置移除引导变量，复核四服务健康及登录。多账套业务隔离另用已批准的测试账套验证，不在正式库造数。

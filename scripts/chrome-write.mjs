import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { dirname, resolve, extname, sep } from "node:path";
import { chromium } from "playwright-core";

const env = process.env;
const config = JSON.parse(readFileSync("config/test-runtime.json"));
const sha = execFileSync("git", ["rev-parse", "HEAD"], {encoding:"utf8"}).trim();
const cid = env.DBPT_PG_ID;
assert(sha === env.GATE_SHA && /^[a-f0-9]{64}$/.test(cid));
assert(/^owner_[a-f0-9]{12}$/.test(env.BLD_BOOTSTRAP_ADMIN) && env.BLD_BOOTSTRAP_PASSWORD);
assert(/^[a-f0-9]{32}$/.test(env.DBPT_RUN_ID));
assert(/^[1-9]\d{4}$/.test(env.GATE_PORT) && Number(env.GATE_PORT) <= 65535);
const inspect = JSON.parse(execFileSync("docker", ["inspect", "--type", "container", cid]))[0];
assert(inspect.Id === cid && inspect.Config.Labels["com.bld.dbpt.run"] === env.DBPT_RUN_ID);
assert(inspect.Config.Image === config.pg.image && inspect.State.Running);
assert.equal(inspect.HostConfig.Memory, config.pg.memoryMiB * 1024**2);
assert(!Object.keys(inspect.HostConfig.Tmpfs || {}).length && !inspect.Mounts.some(m => m.Type === "tmpfs"));
const mounts = inspect.Mounts.filter(m => m.Destination === "/var/lib/postgresql/data");
assert(mounts.length === 1 && mounts[0].Type === "volume" && mounts[0].Name === env.DBPT_PG_VOLUME);
assert(/^[a-f0-9]{64}$/.test(env.DBPT_PG_VOLUME));
const executablePath = realpathSync(chromium.executablePath());
assert(executablePath === chromium.executablePath() && executablePath.includes("/chromium-" + config.chromium + "/"));
const work = realpathSync(env.GATE_WORK_DIR);
const root = realpathSync(env.GATE_DIST_DIR);
assert(work === env.GATE_WORK_DIR && dirname(work) === resolve("verification/runs"));
assert(root === env.GATE_DIST_DIR && root === resolve(work, "dist"));
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    const upstream = http.request({host:"127.0.0.1", port:env.GATE_PORT, method:req.method,
      path:req.url, headers:req.headers}, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    // A streaming response can outlive its browser tab. Close that upstream with the client.
    res.once("close", () => upstream.destroy());
    req.pipe(upstream);
    return;
  }
  if (req.url === "/favicon.ico") return res.writeHead(204).end();
  try {
    const file = realpathSync(resolve(root, "." + (req.url === "/" ? "/index.html" : req.url.split("?")[0])));
    assert(file.startsWith(root + sep));
    res.setHeader("Content-Type", ({".html":"text/html", ".js":"text/javascript", ".css":"text/css",
      ".svg":"image/svg+xml", ".mjs":"text/javascript"})[extname(file)] || "application/octet-stream");
    res.end(readFileSync(file));
  } catch { res.writeHead(404).end(); }
});

function sql(db, statement) {
  return execFileSync("docker", ["exec","-i",cid,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres","-d",db],
    {input:statement,encoding:"utf8",stdio:["pipe","pipe","pipe"]}).trim();
}
let browser, launcher, cleaning;
function bounded(promise) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Close timeout")), 4000);
  })]).finally(() => clearTimeout(timer));
}

function cleanup() {
  return cleaning ??= (async () => {
    try {
      await bounded(browser?.close());
      await bounded(launcher?.close());
    } catch {
      process.exitCode ||= 1;
      try { launcher?.process()?.kill("SIGKILL"); } catch { process.exitCode ||= 1; }
    }
    try {
      if (server.listening) {
        const closed = new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
        server.closeAllConnections();
        await bounded(closed);
      }
    } catch { process.exitCode ||= 1; }
  })();
}
for (const [sig, code] of [["SIGINT",130], ["SIGTERM",143]]) {
  process.on(sig, () => {
    process.exitCode ||= code;
    void cleanup().finally(() => process.exit(process.exitCode));
  });
}
let step = "setup";
const counts = {consoleErrors:0, pageErrors:0, serverErrors:0, requestFailed:0};
try {
  const platform = "erp_platform";
  const [account, db] = sql(platform,"select id,database_name from sys_account_set where code='FIRST' and status='READY'").split("|");
  assert(/^[a-f0-9-]{36}$/.test(account) && /^erp_t_[a-f0-9]{32}$/.test(db));
  sql(db, "update tenant_runtime_state set initialized=true; update md_product set enabled=true,is_purchase=true,audit_status='AUDITED' where code='CP-001'; update md_supplier set enabled=true,audit_status='AUDITED' where code='GYS-001'; update md_warehouse set enabled=true,audit_status='AUDITED'");
  sql(platform,"update sys_account_set set initialized=true where code='FIRST'");
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  step = "launch";
  launcher = await chromium.launchServer({handleSIGINT:false,handleSIGTERM:false,headless:true, executablePath, env:{HOME:env.HOME,PATH:env.PATH,TMPDIR:env.TMPDIR || "/tmp"}});
  browser = await chromium.connect(launcher.wsEndpoint());
  const page = await browser.newPage();
  page.on("console", m => { if (m.type() === "error") counts.consoleErrors++; });
  page.on("pageerror", () => counts.pageErrors++);
  page.on("requestfailed", () => counts.requestFailed++);
  page.on("response", r => { if (r.status() >= 500) counts.serverErrors++; });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin,{waitUntil:"networkidle"});
  await page.locator("#app .login-page input[type=password]").waitFor({state:"visible"});
  async function api(path, body, status=200, method=body ? "POST":"GET") {
    const result = await page.evaluate(async ({path, body, method, account}) => {
      const response = await fetch("/api/" + path, {method, headers:{"Content-Type":"application/json",
        "X-Account-Set-Id":account}, body:JSON.stringify(body)});
      return {status:response.status, text:await response.text()};
    }, {path, body, method, account});
    assert.equal(result.status,status);
    return result.text ? JSON.parse(result.text) : null;
  }
  step = "login";
  const login = await api("system/login",{username:env.BLD_BOOTSTRAP_ADMIN,password:env.BLD_BOOTSTRAP_PASSWORD,accountSetCode:"FIRST"});
  assert(login.authenticated === true && login.tenant.code === "FIRST" && login.tenant.id === account);
  assert(login.user.username === env.BLD_BOOTSTRAP_ADMIN);
  const balance = () => Number(sql(db,"select coalesce(sum(qty_on_hand),0) from inv_stock_balance b join md_product p on p.id=b.product_id join md_warehouse w on w.id=b.warehouse_id where p.code='CP-001' and w.code='CK-001'"));
  const initial = balance();
  assert.equal(initial, 0);
  step = "draft";
  const payload = {supplierCode:"GYS-001",billDate:"2026-12-23",currency:"CNY",exchangeRate:1,
    lines:[{productCode:"CP-001",warehouseCode:"CK-001",qty:2,unitPrice:2,taxRate:13}]};
  const draft = await api("purchase-ins/draft",payload,201);
  const no = draft.billNo;
  assert(/^[\w-]+$/.test(no));
  const path = "purchase-ins/" + no;
  step = "reload";
  await page.reload({waitUntil:"networkidle"});
  await page.locator("#app .erp-shell main.workbench .global-bar").waitFor({state:"visible"});
  assert.equal(await page.locator(".login-page").count(), 0);
  const states = [];
  async function check(status, count, delta, record=true) {
    const {document: doc, lines} = await api(path);
    assert(doc.billNo===no && doc.status===status && lines.length===1 && Number(lines[0].qty)===2);
    assert.equal(doc.version, count);
    assert.deepEqual([doc.supplierCode,doc.billDate,doc.currency,Number(doc.totalAmount)],
      ["GYS-001","2026-12-23","CNY",4.52]);
    assert.deepEqual([lines[0].productCode,lines[0].warehouseCode,Number(lines[0].unitPrice),Number(lines[0].taxRate)],
      ["CP-001","CK-001",2,13]);
    assert.equal(sql(db,"select id,status,version from purchase_in where bill_no='"+no+"'"),[doc.id,status,doc.version].join("|"));
    const [txns, net, reversals] = sql(db,"select count(*),coalesce(sum(qty_delta),0),count(reversal_of_txn_id) from inv_stock_txn where source_bill_no='"+no+"'").split("|").map(Number);
    assert.deepEqual([txns,net,reversals,balance()-initial],[count,delta,count===2?1:0,delta]);
    if (record) states.push({status,version:doc.version,txns,net,reversals,balance:balance()});
    return {id:doc.id,expectedVersion:doc.version,reason:"采购验收"};
  }
  const command = await check("DRAFT",0,0);
  assert.equal(command.expectedVersion,draft.version);
  step = "lock";
  const lock = "document-locks/purchaseIn/"+no;
  assert.equal((await api(lock+"/acquire",{})).readOnly,false);
  const held = await api(lock);
  assert(held.readOnly === false && held.holderUsername === env.BLD_BOOTSTRAP_ADMIN);
  const holder = () => sql(db,"select holder_username from doc_edit_lock where document_type='purchaseIn' and bill_no='"+no+"'");
  assert.equal(holder(), env.BLD_BOOTSTRAP_ADMIN);
  assert.equal((await api(lock,undefined,200,"DELETE")).released,true);
  assert.equal(holder(), "");
  assert.equal((await api(lock)).holderUsername, undefined);
  step = "audit";
  await api(path+"/audit",command);
  const audited = await check("AUDITED",1,2);
  step = "stale";
  const post = (action, data) => page.request.post(origin+"/api/"+path+"/"+action,
    {headers:{"X-Account-Set-Id":account},data});
  assert.equal((await post("reverse", command)).status(),409);
  await check("AUDITED",1,2,false);
  step = "reverse";
  await api(path+"/reverse",audited);
  await check("DRAFT",2,0);
  step = "permission";
  const permission = () => page.request.get(origin+"/api/system/backup-location");
  assert.equal((await permission()).status(),200);
  assert.equal(sql(platform,"update sys_user_role set role_id=(select id from sys_role where code='WAREHOUSE') where user_id=(select id from sys_user where username='"+env.BLD_BOOTSTRAP_ADMIN+"') returning 1"),"1");
  assert.equal((await permission()).status(),403);
  assert.equal(sql(platform, "update sys_user_account_set set role_id=(select id from sys_role where code='WAREHOUSE') "+
    "where account_set_id='"+account+"' and user_id=(select id from sys_user where username='"+env.BLD_BOOTSTRAP_ADMIN+"') returning 1"),"1");
  const snapshot = () => sql(db, ["purchase_order","purchase_in","inv_stock_txn","inv_stock_balance"]
    .map(table => "select row_to_json(t)::text from " + table + " t order by 1;").join("\n"));
  const before = snapshot();
  // WAREHOUSE can audit purchase receipts but cannot create purchase orders.
  const denied = await page.request.post(origin+"/api/purchase-orders/draft",
    {headers:{"X-Account-Set-Id":account}, data:payload});
  assert.equal(denied.status(),403);
  assert.equal(snapshot(), before);
  assert.equal(sql(db,"select status,version from purchase_in where bill_no='"+no+"'"),"DRAFT|2");
  assert.equal(balance(),0);
  step = "browser-errors";
  assert(Object.values(counts).every(x=>x===0));
  console.log(JSON.stringify({sha,login:true,account:"FIRST",reload:true,lock:true,states,denied:403,writeDenied:403,stale:409,...counts}));
} catch (e) {
  console.error("Chrome failure",step,e.name,e.code || "",Number.isInteger(e.actual)?e.actual:"",counts);
  process.exitCode ||= 1;
} finally {
  await cleanup();
}

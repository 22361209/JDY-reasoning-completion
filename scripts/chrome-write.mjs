import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { resolve, extname, sep } from "node:path";
import { chromium } from "playwright-core";

const env = process.env;
const config = JSON.parse(readFileSync("config/test-runtime.json"));
const sha = execFileSync("git", ["rev-parse", "HEAD"], {encoding:"utf8"}).trim();
const cid = env.DBPT_PG_ID;
assert(sha === env.GATE_SHA && /^[a-f0-9]{64}$/.test(cid));
assert(env.JDY_BOOTSTRAP_ADMIN && env.JDY_BOOTSTRAP_PASSWORD && env.JDY_PRODUCTION_PREVIEW_KEY);
assert(/^\d{4,5}$/.test(env.GATE_PORT));
const inspect = JSON.parse(execFileSync("docker", ["inspect", cid]))[0];
assert(inspect.Id === cid && inspect.Config.Labels["com.jdy.dbpt.run"] === env.DBPT_RUN_ID);
assert(inspect.Config.Image === config.pg.image && inspect.State.Running);
const executablePath = realpathSync(chromium.executablePath());
assert(executablePath === chromium.executablePath() && executablePath.includes("/chromium-" + config.chromium + "/"));
const root = realpathSync("frontend/dist");
const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    const upstream = http.request({host:"127.0.0.1", port:env.GATE_PORT, method:req.method,
      path:req.url, headers:req.headers}, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => res.writeHead(502).end());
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
let browser;
let step = "setup";
const counts = {consoleErrors:0, pageErrors:0, serverErrors:0};
try {
  const platform = "erp_platform";
  const [account, db] = sql(platform,"select id,database_name from sys_account_set where code='FIRST' and status='READY'").split("|");
  assert(/^[a-f0-9-]{36}$/.test(account) && /^erp_t_[a-f0-9]{32}$/.test(db));
  sql(db, "update tenant_runtime_state set initialized=true; update md_product set enabled=true,is_purchase=true,audit_status='AUDITED' where code='CP-001'; update md_supplier set enabled=true,audit_status='AUDITED' where code='GYS-001'; update md_warehouse set enabled=true,audit_status='AUDITED'");
  sql(platform,"update sys_account_set set initialized=true where code='FIRST'");
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  step = "launch";
  browser = await chromium.launch({headless:true, executablePath, env:{HOME:env.HOME,PATH:env.PATH,TMPDIR:env.TMPDIR || "/tmp"}});
  const page = await browser.newPage();
  page.on("console", m => { if (m.type() === "error") counts.consoleErrors++; });
  page.on("pageerror", () => counts.pageErrors++);
  page.on("response", r => { if (r.status() >= 500) counts.serverErrors++; });
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin,{waitUntil:"networkidle"});
  async function api(path, body, status=200, method=body ? "POST":"GET") {
    const result = await page.evaluate(async ({path, body, method, account}) => {
      const response = await fetch("/api/" + path, {method, headers:{"Content-Type":"application/json",
        "X-Account-Set-Id":account}, body:JSON.stringify(body)});
      return {status:response.status, data:await response.json()};
    }, {path, body, method, account});
    assert.equal(result.status,status);
    return result.data;
  }
  step = "login";
  await api("system/login",{username:env.JDY_BOOTSTRAP_ADMIN,password:env.JDY_BOOTSTRAP_PASSWORD,accountSetCode:"FIRST"});
  const balance = () => Number(sql(db,"select coalesce(sum(qty_on_hand),0) from inv_stock_balance b join md_product p on p.id=b.product_id join md_warehouse w on w.id=b.warehouse_id where p.code='CP-001' and w.code='CK-001'"));
  const initial = balance();
  step = "draft";
  const draft = await api("purchase-ins/draft",{supplierCode:"GYS-001",billDate:"2026-12-23",currency:"CNY",exchangeRate:1,
    lines:[{productCode:"CP-001",warehouseCode:"CK-001",qty:2,unitPrice:2,taxRate:13}]},201);
  const no = draft.billNo;
  assert(/^[\w-]+$/.test(no));
  const path = "purchase-ins/" + no;
  step = "reload";
  await page.reload({waitUntil:"networkidle"});
  const states = [];
  async function check(status, count, delta) {
    const {document: doc, lines} = await api(path);
    assert(doc.billNo===no && doc.status===status && lines.length===1 && Number(lines[0].qty)===2);
    assert(Number.isInteger(doc.version) && (!states.length || doc.version > states.at(-1).version));
    assert.equal(sql(db,"select id,status,version from purchase_in where bill_no='"+no+"'"),[doc.id,status,doc.version].join("|"));
    const [txns, net, reversals] = sql(db,"select count(*),coalesce(sum(qty_delta),0),count(reversal_of_txn_id) from inv_stock_txn where source_bill_no='"+no+"'").split("|").map(Number);
    assert.deepEqual([txns,net,reversals,balance()-initial],[count,delta,count===2?1:0,delta]);
    states.push({status,version:doc.version,txns,net,reversals,balance:balance()});
    return {id:doc.id,expectedVersion:doc.version,reason:"采购验收"};
  }
  const command = await check("DRAFT",0,0);
  assert.equal(command.expectedVersion,draft.version);
  step = "lock";
  const lock = "document-locks/purchaseIn/"+no;
  assert.equal((await api(lock+"/acquire",{})).readOnly,false);
  assert.equal((await api(lock,undefined,200,"DELETE")).released,true);
  step = "audit";
  await api(path+"/audit",command);
  const audited = await check("AUDITED",1,2);
  step = "reverse";
  await api(path+"/reverse",audited);
  await check("DRAFT",2,0);
  step = "permission";
  const permission = () => page.request.get(origin+"/api/system/backup-location");
  assert.equal((await permission()).status(),200);
  assert.equal(sql(platform,"update sys_user_role set role_id=(select id from sys_role where code='WAREHOUSE') returning 1"),"1");
  assert.equal((await permission()).status(),403);
  step = "browser-errors";
  assert(Object.values(counts).every(x=>x===0));
  console.log(JSON.stringify({sha,login:true,account:"FIRST",reload:true,lock:true,states,denied:403,...counts}));
} catch (e) {
  console.error("Chrome failure",step,e.name,e.code || "",Number.isInteger(e.actual)?e.actual:"",counts);
  process.exitCode=1;
} finally {
  server.closeAllConnections();
  server.close();
  await browser?.close();
}

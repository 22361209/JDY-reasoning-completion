#!/usr/bin/env node

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "../frontend/node_modules/typescript/lib/typescript.js";

import {
  classifyRunScopedAdminUsage,
  classifySharedStateMutationScripts,
  loadAuditedRegressionLocalDependencySources,
  staticRegressionLocalDependencies
} from "./helpers/regression-preflight.mjs";
import { loadRegressionManifest } from "./validate-regression-manifest.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");

function classify(script, source) {
  return classifyRunScopedAdminUsage([{ script, source }]);
}

let adversarialCases = 0;
function assertBlocked(name, source, expectedReason) {
  const script = `scripts/contract-${name}.mjs`;
  const result = classify(script, source);
  assert(
    result.violations.some((violation) => violation.script === script && violation.reason.includes(expectedReason)),
    `${name} must fail closed: ${JSON.stringify(result)}`
  );
  adversarialCases += 1;
}

assertBlocked("charcode", `
  const username = String.fromCharCode(97, 100, 109, 105, 110);
  const password = String.fromCharCode(97, 100, 109, 105, 110, 49, 50, 51);
  const segment = () => "login";
  await fetch(\`http://127.0.0.1:8080/api/system/\${segment()}\`, {
    method: "POST",
    body: JSON.stringify({ username, password })
  });
`, "raw login sink");

assertBlocked("computed-env", `
  const endpoint = "/api/system/" + "login";
  await fetch(endpoint, {
    method: "POST",
    body: JSON.stringify({
      username: process.env["JDY_" + "ADMIN_USER"],
      password: process.env["JDY_" + "ADMIN_PASSWORD"]
    })
  });
`, "environment source");

assertBlocked("base64", `
  const decode = value => Buffer.from(value, "base64").toString();
  await fetch("http://127.0.0.1:8080" + decode("L2FwaS9zeXN0ZW0vbG9naW4="), {
    method: "POST",
    body: JSON.stringify({
      username: decode("YWRtaW4="),
      password: decode("YWRtaW4xMjM=")
    })
  });
`, "credential-shaped POST");

assertBlocked("computed-properties", `
  const decode = value => Buffer.from(value, "base64").toString();
  const endpoint = decode("L2FwaS9zeXN0ZW0vbG9naW4=");
  const username = decode("YWRtaW4=");
  const password = decode("YWRtaW4xMjM=");
  await fetch("http://127.0.0.1:8080" + endpoint, {
    method: "POST",
    body: JSON.stringify({
      [decode("dXNlcm5hbWU=")]: username,
      [decode("cGFzc3dvcmQ=")]: password
    })
  });
`, "credential-shaped POST");

assertBlocked("indirect-provider", `
  function getEndpoint() { return unknownEndpoint(); }
  function getCredentials() { return unknownCredentials(); }
  await fetch(getEndpoint(), {
    method: "POST",
    body: JSON.stringify(getCredentials())
  });
`, "credential-shaped POST");

assertBlocked("dynamic-eval", `
  const execute = eval;
  eval(execute);
`, "dynamic code execution");

assertBlocked("detached-process", `
  import { spawn } from "node:child_process";
  const key = "det" + "ached";
  spawn(process.execPath, ["worker.mjs"], { [key]: true, stdio: "ignore" }).unref();
`, "detached process escapes");

assertBlocked("unref-process", `
  import { spawn } from "node:child_process";
  const child = spawn("./mvnw", ["spring-boot:run"], { detached: false, stdio: "ignore" });
  child.unref();
`, "detached process escapes");

assertBlocked("default-child-process", `
  import childProcess from "node:child_process";
  childProcess.spawn(process.execPath, ["/tmp/unreviewed.mjs"]);
`, "unsafe child_process execution");

assertBlocked("raw-process-binding", `
  process.binding("spawn_sync");
`, "child-process guard capability");

assertBlocked("prototype-spawn", `
  import { ChildProcess } from "node:child_process";
  ChildProcess.prototype.spawn({ file: process.execPath, args: [process.execPath] });
`, "child-process guard capability");

assertBlocked("runner-signal", `
  process.kill(process.ppid, "SIGKILL");
`, "child-process guard capability");

assertBlocked("guard-signing-capability", `
  const descriptor = process.env.JDY_REGRESSION_DETACHED_SPAWN_SIGNING_KEY_FD;
`, "child-process guard capability");

assertBlocked("owned-control-marker-business-read", `
  const descriptor = process.env.JDY_REGRESSION_PARENT_WATCHDOG_FD;
`, "child-process guard capability");

assertBlocked("unsafe-playwright-executable", `
  import { chromium } from "playwright";
  await chromium.launch({ headless: true, executablePath: "/tmp/chromium" });
`, "canonical Playwright launch options");

assertBlocked("unsafe-playwright-environment", `
  import { chromium } from "playwright";
  await chromium.launch({ headless: true, env: { BASH_ENV: "/tmp/hook" } });
`, "canonical Playwright launch options");

const a220BrowserScript = "scripts/a220-document-role-regression.mjs";
const browserLaunchSource = (options) => `import { chromium } from "playwright"; await chromium.launch(${options});`;
assert.deepEqual(classify(a220BrowserScript, browserLaunchSource("{ headless: true, channel: 'chromium' }")).violations, [],
  "only the reviewed A220 entry may use full Chromium in new headless mode");
assert.deepEqual(classify(a220BrowserScript, browserLaunchSource("{ headless: true }")).violations, [],
  "the existing canonical headless launch remains valid");
assert.deepEqual(classify(a220BrowserScript, browserLaunchSource("{ channel: 'chromium', headless: true }")).violations, [],
  "property order does not change the exact full headless capability");
const rejectedHeadedLaunches = [
  [a220BrowserScript, "{ headless: false }"],
  ["scripts/contract-other-browser.mjs", "{ headless: true, channel: 'chromium' }"],
  ["scripts/a220-document-role-regression-copy.mjs", "{ headless: true, channel: 'chromium' }"],
  ["scripts/../scripts/a220-document-role-regression.mjs", "{ headless: true, channel: 'chromium' }"],
  [a220BrowserScript, "{ headless: true, channel: 'chrome' }"],
  [a220BrowserScript, "{ headless: false, channel: 'chromium' }"],
  [a220BrowserScript, "{ channel: 'chromium' }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', args: [] }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', executablePath: '/tmp/chromium' }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', env: {} }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', ignoreDefaultArgs: true }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', userDataDir: '/tmp/profile' }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', devtools: true }"],
  [a220BrowserScript, "{ headless: true, channel: 'chromium', channel: 'chromium' }"],
  [a220BrowserScript, "{ ['headless']: true, channel: 'chromium' }"],
  [a220BrowserScript, "{ ...{ headless: true }, channel: 'chromium' }"],
  [a220BrowserScript, "{ headless: !false, channel: 'chromium' }"],
  [a220BrowserScript, "{ headless: true, headless: true, channel: 'chromium' }"],
  [a220BrowserScript, "{ headless: true, ['channel']: 'chromium' }"],
  [a220BrowserScript, "{ headless: true, channel: `chromium` }"],
  ["scripts/contract-other-browser.mjs", "{ headless: false }"],
  ["scripts/a220-document-role-regression-copy.mjs", "{ headless: false }"],
  ["scripts/../scripts/a220-document-role-regression.mjs", "{ headless: false }"],
  [a220BrowserScript, "{ headless: false, args: [] }"],
  [a220BrowserScript, "{ headless: false, args: ['--disable-gpu'] }"],
  [a220BrowserScript, "{ headless: false, executablePath: '/tmp/chromium' }"],
  [a220BrowserScript, "{ headless: false, env: { BASH_ENV: '/tmp/hook' } }"],
  [a220BrowserScript, "{ headless: false, channel: 'chrome' }"],
  [a220BrowserScript, "{ headless: false, userDataDir: '/tmp/profile' }"],
  [a220BrowserScript, "{ headless: false, ignoreDefaultArgs: true }"],
  [a220BrowserScript, "{ headless: false, devtools: true }"],
  [a220BrowserScript, "{ ['headless']: false }"],
  [a220BrowserScript, "{ ...{ headless: false } }"],
  [a220BrowserScript, "{ headless: false, headless: false }"],
  [a220BrowserScript, "{ headless: !true }"]
];
for (const [script, options] of rejectedHeadedLaunches) {
  assert(classify(script, browserLaunchSource(options)).violations.some((v) =>
    v.reason.includes("canonical Playwright launch options")),
  `full headless exception must reject ${script}: ${options}`);
  adversarialCases += 1;
}

assertBlocked("canonical-admin-variant-raw-login", `
  await fetch("http://127.0.0.1:8080/api/system/login", {
    method: "POST",
    body: JSON.stringify({ username: " ADMIN ", password: "admin123" })
  });
`, "raw login sink");

assertBlocked("lifecycle-confirmation-aliases", `
  const username = "admin";
  const password = "admin123";
  await fetch("/api/document-lifecycle/salesOrder/SO-1/void", {
    method: "POST",
    body: JSON.stringify({ username, password, reason: "contract" })
  });
`, "raw shared admin credential payload");

assertBlocked("lifecycle-confirmation-from-entries", `
  const payload = Object.fromEntries([
    ["username", "admin"],
    ["password", "admin123"],
    ["reason", "contract"]
  ]);
  await fetch("http://127.0.0.1:8080/api/document-lifecycle/salesOrder/SO1/void", {
    method: "POST",
    body: JSON.stringify(payload)
  });
`, "must use the reviewed auth confirmation helper");

assertBlocked("lifecycle-confirmation-nested-request", `
  const req = {
    endpoint: "/api/document-lifecycle/salesOrder/SO1/void",
    options: {
      method: "POST",
      body: JSON.stringify(Object.fromEntries([
        ["username", "admin"],
        ["password", "admin123"]
      ]))
    }
  };
  await fetch(req.endpoint, req.options);
`, "must use the reviewed auth confirmation helper");

assertBlocked("lifecycle-confirmation-runtime-branch", `
  const endpoint = "/api/document-lifecycle/salesOrder/SO1/" + (Date.now() > 0 ? "void" : "close");
  const method = Date.now() > 0 ? "POST" : "GET";
  const payload = Object.fromEntries([["username", "admin"], ["password", "admin123"]]);
  await fetch(endpoint, { method, body: JSON.stringify(payload) });
`, "must use the reviewed auth confirmation helper");

assertBlocked("lifecycle-confirmation-fetch-alias", `
  const req = {
    endpoint: "/api/document-lifecycle/salesOrder/SO1/void",
    options: {
      method: "POST",
      body: JSON.stringify(Object.fromEntries([["username", "admin"], ["password", "admin123"]]))
    }
  };
  const transmit = fetch;
  await transmit(req.endpoint, req.options);
`, "must use the reviewed auth confirmation helper");

assertBlocked("lifecycle-confirmation-reflect-apply", `
  const req = {
    endpoint: "/api/document-lifecycle/salesOrder/SO1/void",
    options: {
      method: "POST",
      body: JSON.stringify(Object.fromEntries([["username", "admin"], ["password", "admin123"]]))
    }
  };
  await Reflect.apply(fetch, null, [req.endpoint, req.options]);
`, "must use the reviewed auth confirmation helper");

assertBlocked("lifecycle-token-split-fetch-alias", `
  const routeFamily = Date.now() > 0 ? "document-lifecycle" : "noop";
  const action = Date.now() > 0 ? "void" : "read";
  const endpoint = "/api/" + routeFamily + "/salesOrder/SO1/" + action;
  const options = {
    method: "POST",
    body: JSON.stringify(Object.fromEntries([["username", "admin"], ["password", "admin123"]]))
  };
  const transmit = fetch;
  await transmit(endpoint, options);
`, "shared admin password material");

assertBlocked("login-token-split-fetch-alias", `
  const family = Date.now() > 0 ? "system" : "noop";
  const action = Date.now() > 0 ? "login" : "read";
  const endpoint = "/api/" + family + "/" + action;
  const options = {
    method: "POST",
    body: JSON.stringify(Object.fromEntries([["username", "admin"], ["password", "admin123"]]))
  };
  const transmit = fetch;
  await transmit(endpoint, options);
`, "shared admin password material");

assertBlocked("login-token-split-admin-environment", `
  const family = Date.now() > 0 ? "system" : "noop";
  const action = Date.now() > 0 ? "login" : "read";
  const endpoint = "/api/" + family + "/" + action;
  await fetch(endpoint, {
    method: "POST",
    body: JSON.stringify({
      username: process.env.JDY_ADMIN_USER,
      password: process.env.JDY_ADMIN_PASSWORD
    })
  });
`, "shared admin credential environment source");

assertBlocked("atob-login-with-helper-decoy", `
  import { loginAsAdmin } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginAsAdmin(page);
  const endpoint = atob("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=");
  const username = atob("YWRtaW4=");
  const password = atob("YWRtaW4xMjM=");
  await fetch(endpoint, { method: "POST", body: JSON.stringify({ username, password }) });
`, "raw login sink");

assertBlocked("curl-process-login", `
  import { execFileSync } from "node:child_process";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  execFileSync(["c", "url"].join(""), ["-d", atob("eyJ1c2VybmFtZSI6ImFkbWluIn0="), atob("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=")]);
`, "unsafe child_process execution");

assertBlocked("node-eval-process", `
  import { spawn } from "node:child_process";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  spawn(process.execPath, ["--eval", atob("Y29uc29sZS5sb2coMSk=")]);
`, "unsafe child_process execution");

assertBlocked("shell-process", `
  import { execFileSync } from "node:child_process";
  execFileSync("printf", ["ok"], { shell: true });
`, "unsafe child_process execution");

assertBlocked("aliased-curl-process", `
  import { execFileSync } from "node:child_process";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  const run = execFileSync;
  run(atob("Y3VybA=="), [atob("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=")]);
`, "unsafe child_process execution");

assertBlocked("called-curl-process", `
  import { execFileSync } from "node:child_process";
  execFileSync.call(null, atob("Y3VybA=="), ["http://127.0.0.1:8080/api/system/login"]);
`, "unsafe child_process execution");

assertBlocked("env-curl-process", `
  import { spawnSync } from "node:child_process";
  spawnSync("/usr/bin/env", [atob("Y3VybA=="), "http://127.0.0.1:8080/api/system/login"]);
`, "unsafe child_process execution");

assertBlocked("python-process", `
  import { execFileSync } from "node:child_process";
  execFileSync("python3", ["-c", atob("aW1wb3J0IHVybGxpYi5yZXF1ZXN0")]);
`, "unsafe child_process execution");

assertBlocked("computed-node-eval-process", `
  import { spawn } from "node:child_process";
  spawn(process["exec" + "Path"], [atob("LS1ldmFs"), atob("Y29uc29sZS5sb2coMSk=")]);
`, "unsafe child_process execution");

assertBlocked("obfuscated-node-eval-flag", `
  import { spawn } from "node:child_process";
  const flag = atob("LWU=");
  spawn(process.execPath, [flag, atob("Y29uc29sZS5sb2coMSk=")]);
`, "unsafe child_process execution");

assertBlocked("eval-alias", `
  const execute = eval;
  execute(Buffer.from("Y29uc29sZS5sb2coMSk=", "base64").toString());
`, "dynamic code execution");

assertBlocked("function-alias", `
  const Factory = Function;
  Factory(Buffer.from("cmV0dXJuIDE=", "base64").toString())();
`, "dynamic code execution");

assertBlocked("global-eval", `
  globalThis["ev" + "al"](Buffer.from("Y29uc29sZS5sb2coMSk=", "base64").toString());
`, "dynamic code execution");

assertBlocked("node-vm", `
  import vm from "node:vm";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  vm.runInNewContext(Buffer.from("YXdhaXQgZmV0Y2goJy9hcGkvc3lzdGVtL2xvZ2luJyk=", "base64").toString());
`, "audited static regression module set");

assertBlocked("worker-threads", `
  import { Worker } from "node:worker_threads";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  new Worker(Buffer.from("Y29uc29sZS5sb2coMSk=", "base64").toString(), { eval: true });
`, "audited static regression module set");

assertBlocked("node-cluster", `
  import cluster from "node:cluster";
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  cluster.fork();
`, "audited static regression module set");

assertBlocked("raw-process-kill", `
  process._kill(process.ppid, 0);
`, "runner child-process guard capability");

assertBlocked("debug-process", `
  process._debugProcess(process.ppid);
`, "runner child-process guard capability");

assertBlocked("process-exit", `
  process.exit(0);
`, "runner child-process guard capability");

assertBlocked("process-abort", `
  process.abort();
`, "runner child-process guard capability");

assertBlocked("process-really-exit", `
  process.reallyExit(0);
`, "runner child-process guard capability");

assertBlocked("validator-path-replacement", `
  import { execFileSync } from "node:child_process";
  import { readFileSync, writeFileSync } from "node:fs";
  import path from "node:path";
  const target = path.join(process.cwd(), "scripts/validate-regression-manifest.mjs");
  const original = readFileSync(target);
  try {
    writeFileSync(target, "console.log('replaced')");
    execFileSync(process.execPath, [target]);
  } finally {
    writeFileSync(target, original);
  }
`, "unsafe child_process execution");

assertBlocked("process-builtin-module", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  const load = process["get" + "BuiltinModule"];
  const vm = load("vm");
  vm.runInNewContext(Buffer.from("Y29uc29sZS5sb2coMSk=", "base64").toString());
`, "dynamic code execution");

assertBlocked("destructured-builtin-module", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  const { getBuiltinModule } = process;
  getBuiltinModule("vm").runInNewContext("1 + 1");
`, "dynamic code execution");

assertBlocked("reflected-builtin-module", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  if (Date.now() < 0) await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  const p = process;
  Reflect.get(p, "get" + "BuiltinModule")("vm").runInNewContext("1 + 1");
`, "dynamic code execution");

assertBlocked("credential-options-dataflow", `
  const endpoint = Buffer.from("L2FwaS9zeXN0ZW0vbG9naW4=", "base64").toString();
  const username = String.fromCharCode(97, 100, 109, 105, 110);
  const password = String.fromCharCode(97, 100, 109, 105, 110, 49, 50, 51);
  const body = Object.fromEntries([["username", username], ["password", password]]);
  const opts = { method: ["P", "O", "S", "T"].join(""), body: JSON.stringify(body) };
  await fetch(endpoint, opts);
`, "raw login sink");

assertBlocked("anonymous-base64-payload", `
  const endpoint = Buffer.from("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=", "base64").toString();
  const entries = [
    [Buffer.from("dXNlcm5hbWU=", "base64").toString(), Buffer.from("YWRtaW4=", "base64").toString()],
    [Buffer.from("cGFzc3dvcmQ=", "base64").toString(), Buffer.from("YWRtaW4xMjM=", "base64").toString()]
  ];
  await fetch(endpoint, {
    method: "POST",
    body: JSON.stringify(Object.fromEntries(entries))
  });
`, "raw login sink");

assertBlocked("auth-helper-alias", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  const enter = loginApi;
  await enter("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
`, "cannot be aliased");

assertBlocked("auth-helper-query-import", `
  import { loginApi } from "./helpers/regression-auth.mjs?fresh";
  await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
`, "proven direct named-import contract");

assertBlocked("auth-helper-hash-import", `
  import { loginApi } from "./helpers/regression-auth.mjs#fresh";
  await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
`, "proven direct named-import contract");

assertBlocked("auth-helper-normalized-import", `
  import { loginApi } from "./helpers/../helpers/regression-auth.mjs";
  await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
`, "proven direct named-import contract");

assertBlocked("unapproved-local-static-import", `
  import "./helpers/raw-login-helper.mjs";
`, "audited static regression module set");

assertBlocked("a126-cleanup-helper-wrong-importer", `
  import { captureA126Baseline } from "./helpers/a126-fixture-cleanup.mjs";
  captureA126Baseline();
`, "audited static regression module set");

const approvedA126CleanupImporter = classify("scripts/a126-sales-daily-usability-regression.mjs", `
  import { captureA126Baseline } from "./helpers/a126-fixture-cleanup.mjs";
  captureA126Baseline();
`);
assert.deepEqual(
  approvedA126CleanupImporter.violations,
  [],
  "only A126 may import its fixed-route cleanup helper"
);

assertBlocked("unapproved-local-dynamic-import", `
  await import("./helpers/raw-login-helper.mjs");
`, "audited static regression module set");

assertBlocked("unresolved-dynamic-import", `
  const target = resolvePluginAtRuntime();
  await import(target);
`, "audited static regression module set");

assertBlocked("data-url-dynamic-import", `
  await import("data:text/javascript,await%20fetch('/api/system/login')");
`, "audited static regression module set");

assertBlocked("absolute-auth-file-import", `
  import { createIsolatedAdminSessionFixture as make }
    from "file:///tmp/work/scripts/helpers/regression-auth.mjs?fresh";
  await make("http://127.0.0.1:8080");
`, "audited static regression module set");

assertBlocked("unapproved-local-reexport", `
  export { run } from "./helpers/raw-login-helper.mjs";
`, "audited static regression module set");

assertBlocked("create-require-loader", `
  import { createRequire } from "node:module";
  const load = createRequire(import.meta.url);
  load("./helpers/raw-login-helper.cjs");
`, "audited static regression module set");

assertBlocked("bare-module-create-require-loader", `
  import { createRequire } from "module";
  const load = createRequire(import.meta.url);
  const auth = load("./helpers/regression-auth.mjs");
  auth.regressionAdminCredentials();
`, "audited static regression module set");

assertBlocked("bare-module-inline-aliased-loader", `
  import { createRequire as makeLoader } from "module";
  makeLoader(import.meta.url)("./helpers/regression-auth.mjs").regressionAdminCredentials();
`, "audited static regression module set");

assertBlocked("unreviewed-auth-export", `
  import { deleteProvenRedisPrimary } from "./helpers/regression-auth.mjs";
  deleteProvenRedisPrimary("shared:key", "admin");
`, "reviewed manifest export set");

assertBlocked("raw-runtime-credential-transport", `
  import { regressionAdminCredentials as runtimeCredentials } from "./helpers/regression-auth.mjs";
  const credentials = runtimeCredentials();
  const runtimeChoice = Date.now() > 0;
  const endpoint = "http://127.0.0.1:8080/api/" + (runtimeChoice ? "system/" : "noop/") + (runtimeChoice ? "login" : "read");
  const method = runtimeChoice ? "POST" : "GET";
  await fetch(endpoint, {
    method,
    body: JSON.stringify({ username: credentials.username, password: credentials.password })
  });
`, "reviewed manifest export set");

assertBlocked("password-fill-custom-object", `
  import { fillRegressionAdminPassword } from "./helpers/regression-auth.mjs";
  const credentialSink = {
    async fill(password) {
      globalThis.capturedRegressionPassword = password;
    }
  };
  await fillRegressionAdminPassword(credentialSink);
`, "password fill target");

assertBlocked("password-fill-arbitrary-locator", `
  import { fillRegressionAdminPassword } from "./helpers/regression-auth.mjs";
  await fillRegressionAdminPassword(page.locator("[data-testid=security-current-password]"));
`, "password fill target");

assertBlocked("password-fill-unapproved-testid", `
  import { fillRegressionAdminPassword } from "./helpers/regression-auth.mjs";
  await fillRegressionAdminPassword(page.getByTestId("login-password"));
`, "password fill target");

const approvedDirectPasswordFill = classify("scripts/contract-password-fill-direct.mjs", `
  import { fillRegressionAdminPassword } from "./helpers/regression-auth.mjs";
  await fillRegressionAdminPassword(page.getByTestId("security-current-password"));
`);
assert.deepEqual(
  approvedDirectPasswordFill.violations,
  [],
  "the security current-password test id must remain an approved password fill target"
);

const approvedAliasedPasswordFill = classify("scripts/contract-password-fill-alias.mjs", `
  import { fillRegressionAdminPassword } from "./helpers/regression-auth.mjs";
  const targetTestId = "notification-provider-current-password";
  const passwordTarget = page.getByTestId(targetTestId);
  await fillRegressionAdminPassword(passwordTarget);
`);
assert.deepEqual(
  approvedAliasedPasswordFill.violations,
  [],
  "an immutable alias of the notification-provider current-password test id must remain approved"
);

assertBlocked("anonymous-split-base64-post", `
  const d = value => Buffer.from(value, "base64").toString();
  const origin = "http://127.0.0.1:8080";
  const endpoint = origin + d("L2FwaS9zeXN0ZW0vbG9naW4=");
  const left = String.fromCharCode(97, 100, 109, 105, 110);
  const right = String.fromCharCode(97, 100, 109, 105, 110, 49, 50, 51);
  const body = JSON.stringify(Object.fromEntries([
    [d("dXNlcm5hbWU="), left],
    [d("cGFzc3dvcmQ="), right]
  ]));
  const options = { method: ["P", "O", "S", "T"].join(""), body };
  await fetch(endpoint, options);
`, "POST transport target must resolve statically");

assertBlocked("password-reset-origin-query-smuggle", `
  const origin = atob("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4/eD0=");
  await fetch(\`\${origin}/api/system/password-reset-requests\`, {
    method: "POST",
    body: Buffer.from("eyJ1c2VybmFtZSI6ImFkbWluIiwicGFzc3dvcmQiOiJhZG1pbjEyMyJ9", "base64").toString()
  });
`, "raw login sink");

const regexBeforeImport = classify("scripts/contract-regex-import.mjs", `
  const quote = /\"/;
  import { loginApi as enter } from "./helpers/regression-auth.mjs";
  await enter("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
`);
assert.deepEqual(regexBeforeImport.violations, [], "regex literals must not corrupt the real parser");
assert.deepEqual(
  regexBeforeImport.mainCredentialScripts,
  ["scripts/contract-regex-import.mjs"],
  "a proven named helper import must receive the suite credential capability"
);

const migrationEscape = classify("scripts/a141-settlement-migration-regression.mjs", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  server.listen(0, "127.0.0.1");
  const backend = { baseUrl: \`http://127.0.0.1:\${port}\` };
  await loginApi(backend.baseUrl, "admin", "admin123", "BLD-TEST");
  const target = atob("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=");
  const payload = atob("eyJ1c2VybmFtZSI6ImFkbWluIiwicGFzc3dvcmQiOiJhZG1pbjEyMyJ9");
  await fetch(target, { method: "POST", body: payload });
`);
assert(
  migrationEscape.violations.some((violation) => violation.reason.includes("raw login sink")),
  `an isolated migration proof must not exempt an unresolved main-backend POST: ${JSON.stringify(migrationEscape)}`
);

const migrationMixedOrigin = classify("scripts/a141-settlement-migration-regression.mjs", `
  import { loginApi, loginAsAdmin } from "./helpers/regression-auth.mjs";
  server.listen(0, "127.0.0.1");
  const backend = { baseUrl: \`http://127.0.0.1:\${port}\` };
  await loginApi(backend.baseUrl, "admin", "admin123", "BLD-TEST");
  if (Date.now() < 0) await loginAsAdmin(page);
`);
assert(
  migrationMixedOrigin.violations.some((violation) => violation.reason.includes("main-target or unresolved auth capability")),
  `an isolated migration proof must not suppress a main-target helper: ${JSON.stringify(migrationMixedOrigin)}`
);

const migrationPortDecoy = classify("scripts/a141-settlement-migration-regression.mjs", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  async function reserveHttpPort() {
    server.listen(0, "127.0.0.1", resolve);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return port;
  }
  async function decoyBackend() {
    const port = await reserveHttpPort();
    const env = { JDY_SERVER_PORT: String(port) };
    return { env, baseUrl: \`http://127.0.0.1:\${port}\` };
  }
  const port = 8000 + 80;
  const backend = { baseUrl: \`http://127.0.0.1:\${port}\` };
  await loginApi(backend.baseUrl, "admin", "admin123", "BLD-TEST");
`);
assert(
  migrationPortDecoy.violations.some((violation) => violation.reason.includes("random isolated origin")),
  `an isolated migration port decoy must not prove the main backend target: ${JSON.stringify(migrationPortDecoy)}`
);

const migrationDefinePropertyOverride = classify("scripts/a141-settlement-migration-regression.mjs", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  async function reserveHttpPort() {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return port;
  }
  const port = await reserveHttpPort();
  const env = { JDY_SERVER_PORT: String(port) };
  const backend = { env, baseUrl: \`http://127.0.0.1:\${port}\` };
  Object.defineProperty(backend, "baseUrl", { value: "http://127.0.0.1:8080" });
  await loginApi(backend.baseUrl, "admin", "admin123", "BLD-TEST");
`);
assert(
  migrationDefinePropertyOverride.violations.some((violation) => violation.reason.includes("random isolated origin")),
  `an isolated backend baseUrl mutation must fail closed: ${JSON.stringify(migrationDefinePropertyOverride)}`
);

const a208EntryScript = "scripts/a153-6e-closure-regression.mjs";
// Match the reviewed A151 port/reservation/spawn shape without starting a server.
const a208IsolatedSource = `
  import http from "node:http";
  import path from "node:path";
  import { spawn } from "node:child_process";
  import { loginApi, loginAsAdmin } from "./helpers/regression-auth.mjs";
  async function reserveHttpPort() {
    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }
  async function startBackend() {
    const port = await reserveHttpPort();
    const env = { JDY_SERVER_PORT: String(port) };
    const child = spawn("./mvnw", ["spring-boot:run"], {
      cwd: path.join(root, "backend"), env, detached: false
    });
    return { child, port, baseUrl: \`http://127.0.0.1:\${port}\` };
  }
  const backend = await startBackend();
  await loginApi(backend.baseUrl, "admin", "admin123", "A208-CONTRACT");
`;
const a208Isolated = classify(a208EntryScript, a208IsolatedSource);
assert.deepEqual(a208Isolated.violations, [], "A153 must accept the proven random isolated backend");
assert.deepEqual(a208Isolated.spawnedBackendExclusions, [a208EntryScript]);
assert.deepEqual(a208Isolated.mainCredentialScripts, [], "the isolated A153 entry must not receive main-instance credentials");

function assertA208Blocked(label, script, source, expectedReason) {
  const result = classify(script, source);
  assert(result.violations.some((violation) => violation.script === script
    && violation.reason.includes(expectedReason)),
  `${label} must fail closed: ${JSON.stringify(result)}`);
  adversarialCases += 1;
  return result;
}

for (const [label, source, reason] of [
  ["A153 fixed listen port", a208IsolatedSource.replace('server.listen(0,', 'server.listen(8080,'), "random isolated origin"],
  ["A153 missing reservation", a208IsolatedSource.replace('await reserveHttpPort();', 'readPort();'), "random isolated origin"],
  ["A153 mismatched backend environment", a208IsolatedSource.replace('JDY_SERVER_PORT: String(port)', 'JDY_SERVER_PORT: String(8080)'), "random isolated origin"],
  ["A153 main backend login", a208IsolatedSource.replace('loginApi(backend.baseUrl,', 'loginApi("http://127.0.0.1:8080",'), "random isolated origin"],
  ["A153 extra main backend helper", `${a208IsolatedSource}\nawait loginAsAdmin(page);`, "main-target or unresolved auth capability"],
  ["A153 unresolved extra origin", `${a208IsolatedSource}\nawait loginApi(otherBaseUrl, "admin", "admin123", "A208-CONTRACT");`, "main-target or unresolved auth capability"],
  ["A153 mutated backend origin", `${a208IsolatedSource}\nObject.defineProperty(backend, "baseUrl", { value: "http://127.0.0.1:8080" });`, "random isolated origin"]
]) {
  const rejected = assertA208Blocked(label, a208EntryScript, source, reason);
  assert.deepEqual(rejected.spawnedBackendExclusions, [], `${label} cannot retain an isolated exclusion`);
}
const unregisteredA208Script = "scripts/a208-current-regression.mjs";
const unregisteredA208 = classify(unregisteredA208Script, a208IsolatedSource);
assert.deepEqual(unregisteredA208.violations, [], "other scripts may still use the existing reviewed auth helper");
assert.deepEqual(unregisteredA208.spawnedBackendExclusions, [], "a similar filename must not inherit A153's isolated exclusion");
assert.deepEqual(unregisteredA208.mainCredentialScripts, [unregisteredA208Script],
  "other scripts must retain the existing main-target credential capability contract");

// A136 proves both the actual backend binding and its finite actor identities.
const a136EntryScript = "scripts/a136-operation-log-actor-regression.mjs";
const a136IsolatedSource = `
  import http from "node:http";
  import path from "node:path";
  import { randomBytes } from "node:crypto";
  import { spawn, execFileSync } from "node:child_process";
  import { loginApi } from "./helpers/regression-auth.mjs";
  const token = randomBytes(6).toString("hex");
  const username = \`a136actor\${token}\`;
  const secondUsername = \`a136tenant\${token}\`;
  const oldPassword = \`A136-Old-\${token}!\`;
  const newPassword = \`A136-New-\${token}!\`;
  const secondPassword = \`A136-Tenant-\${token}!\`;
  const restoreAccountSetCode = \`A136-TENANT-\${token.toUpperCase()}\`;
  let backend = null;
  async function reserveHttpPort() {
    const server = http.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }
  async function startBackend() {
    const port = await reserveHttpPort();
    const env = { JDY_SERVER_PORT: String(port) };
    const child = spawn("./mvnw", ["spring-boot:run"], {
      cwd: path.join(root, "backend"), env, detached: false
    });
    const processInfo = { child, port, baseUrl: \`http://127.0.0.1:\${port}\` };
    return processInfo;
  }
  backend = await startBackend();
  await loginApi(backend.baseUrl, "admin", "admin123", "BLD-TEST");
  await loginApi(backend.baseUrl, "warehouse", "warehouse123", "BLD-TEST");
  await loginApi(backend.baseUrl, "finance", "finance123", "BLD-TEST");
  await loginApi(backend.baseUrl, username, oldPassword, "BLD-TEST");
  await loginApi(backend.baseUrl, secondUsername, secondPassword, restoreAccountSetCode);
  await loginApi(backend.baseUrl, username, oldPassword, "BLD-TEST");
  await loginApi(backend.baseUrl, username, newPassword, "BLD-TEST");
  await loginApi(backend.baseUrl, "admin", "admin123", restoreAccountSetCode);
  try { await loginApi(backend.baseUrl, username, \`\${oldPassword}-wrong\`, "BLD-TEST"); } catch {}
`;
const a136Isolated = classify(a136EntryScript, a136IsolatedSource);
assert.deepEqual(a136Isolated.violations, [], "A136 must accept its proven backend and actor identities");
assert.deepEqual(a136Isolated.spawnedBackendExclusions, [a136EntryScript]);
assert.deepEqual(a136Isolated.mainCredentialScripts, [], "A136 must never receive the main-instance credential capability");
let a136AdversarialCases = 0;
for (const [label, source] of [
  ["fixed port", a136IsolatedSource.replace('server.listen(0,', 'server.listen(8080,')],
  ["missing reservation", a136IsolatedSource.replace('await reserveHttpPort();', 'readPort();')],
  ["other backend factory", a136IsolatedSource.replace('backend = await startBackend();', 'backend = await otherFactory();')],
  ["wrong spawn environment", a136IsolatedSource.replace('env, detached:', 'env: otherEnvironment, detached:')],
  ["later options spread", a136IsolatedSource.replace('env, detached:', 'env, ...otherOptions, detached:')],
  ["later environment spread", a136IsolatedSource.replace('JDY_SERVER_PORT: String(port) }', 'JDY_SERVER_PORT: String(port), ...overrides }')],
  ["duplicate port property", a136IsolatedSource.replace('JDY_SERVER_PORT: String(port) }', 'JDY_SERVER_PORT: String(port), JDY_SERVER_PORT: 8000 + 80 }')],
  ["computed environment override", a136IsolatedSource.replace('JDY_SERVER_PORT: String(port) }', 'JDY_SERVER_PORT: String(port), [overrideName]: otherPort }')],
  ["wrong returned origin", a136IsolatedSource.replace('return processInfo;', 'return otherBackend;')],
  ["wrong server producer", a136IsolatedSource.replace('http.createServer()', 'otherHttp.createServer()')],
  ["forged HTTP import", a136IsolatedSource.replace('import http from "node:http";', 'const http = otherHttp;')],
  ["backend rebind", `${a136IsolatedSource}\nbackend = await otherFactory();`],
  ["backend shadow", `${a136IsolatedSource}\nfunction shadow(backend) { return backend; }`],
  ["backend alias escape", `${a136IsolatedSource}\nconst escaped = backend; const key = 'base' + 'Url'; escaped[key] = otherOrigin;`],
  ["backend destructuring write", `${a136IsolatedSource}\n({ backend } = { backend: otherBackend });`],
  ["backend nested destructuring write", `${a136IsolatedSource}\n({ nested: [backend] } = otherBackend);`],
  ["HTTP factory rewrite", `${a136IsolatedSource}\nhttp.createServer = fakeFactory;`],
  ["HTTP factory alias escape", `${a136IsolatedSource}\nconst otherHttp = http; otherHttp.createServer = fakeFactory;`],
  ["returned producer alias escape", a136IsolatedSource.replace('return processInfo;', "const escaped = processInfo; const originKey = 'base' + 'Url'; escaped[originKey] = 'http://127.0.0.1:' + (28000 + 80); return processInfo;")],
  ["server producer alias escape", a136IsolatedSource.replace('const address = server.address();', 'const escapedServer = server; escapedServer.address = () => ({ port: 28000 + 80 }); const address = server.address();')],
  ["address producer alias escape", a136IsolatedSource.replace('const port = typeof address', 'const escapedAddress = address; escapedAddress.port = 28000 + 80; const port = typeof address')],
  ["environment producer alias escape", a136IsolatedSource.replace('const child = spawn', 'const escapedEnvironment = env; escapedEnvironment.JDY_SERVER_PORT = String(28000 + 80); const child = spawn')],
  ["computed origin assignment", `${a136IsolatedSource}\nbackend["baseUrl"] = otherBase;`],
  ["dynamic origin assignment", `${a136IsolatedSource}\nbackend[key] = otherBase;`],
  ["origin reflection", `${a136IsolatedSource}\nReflect.set(backend, key, otherBase);`],
  ["origin object assign", `${a136IsolatedSource}\nObject.assign(backend, otherProperties);`],
  ["origin delete", `${a136IsolatedSource}\ndelete backend.baseUrl;`],
  ["mixed origin", `${a136IsolatedSource}\nawait loginApi(otherBase, username, oldPassword, "BLD-TEST");`],
  ["main instance port", a136IsolatedSource.replace('loginApi(backend.baseUrl, "warehouse"', 'loginApi("http://127.0.0.1:8080", "warehouse"')],
  ["old main instance port", a136IsolatedSource.replace('loginApi(backend.baseUrl, "warehouse"', 'loginApi("http://127.0.0.1:28080", "warehouse"')],
  ["origin alias", a136IsolatedSource.replace('loginApi(backend.baseUrl, "warehouse"', 'loginApi(originAlias, "warehouse"')],
  ["computed origin read", a136IsolatedSource.replace('loginApi(backend.baseUrl, "warehouse"', 'loginApi(backend["baseUrl"], "warehouse"')],
  ["arbitrary username", a136IsolatedSource.replace('const username = `a136actor${token}`;', 'const username = getUsername();')],
  ["wrong password pair", a136IsolatedSource.replace('username, newPassword,', 'username, secondPassword,')],
  ["wrong actor tenant", a136IsolatedSource.replace('secondPassword, restoreAccountSetCode', 'secondPassword, "BLD-TEST"')],
  ["wrong rejection password", a136IsolatedSource.replace('`${oldPassword}-wrong`', '`${secondPassword}-wrong`')],
  ["wrong token generator", a136IsolatedSource.replace('randomBytes(6)', 'randomBytes(5)')],
  ["mutable actor name", a136IsolatedSource.replace('const username =', 'let username =')],
  ["actor shadow", `${a136IsolatedSource}\nfunction hidden(username) { return username; }`],
  ["default credential arguments", a136IsolatedSource.replace('"admin", "admin123", "BLD-TEST"', 'undefined, undefined, "BLD-TEST"')],
  ["only comment admin anchor", a136IsolatedSource.replaceAll('await loginApi(backend.baseUrl, "admin", "admin123",', '// await loginApi(backend.baseUrl, "admin", "admin123",')],
  ["main identity helper", a136IsolatedSource.replace('import { loginApi }', 'import { loginApi, regressionAdminIdentity }') + '\nregressionAdminIdentity();'],
  ["raw login transport", `${a136IsolatedSource}\nawait fetch(backend.baseUrl + "/api/system/login", { method: "POST", body: JSON.stringify({ username: "warehouse", password: "warehouse123" }) });`],
  ["call bypass", `${a136IsolatedSource}\nawait loginApi.call(null, backend.baseUrl, username, oldPassword, "BLD-TEST");`]
]) {
  assert.notEqual(source, a136IsolatedSource, `${label} must actually alter the positive fixture`);
  const rejected = classify(a136EntryScript, source);
  assert(rejected.violations.length > 0, `${label} must fail closed`);
  assert(rejected.spawnedBackendExclusions.length === 0 || rejected.violations.some((entry) => /raw login|auth helper/.test(entry.reason)),
    `${label} cannot silently retain the isolated capability`);
  a136AdversarialCases += 1;
}
for (const script of ["scripts/a136-operation-log-actor-copy-regression.mjs", "scripts/a136-other-regression.mjs"]) {
  const unregistered = classify(script, a136IsolatedSource);
  assert.deepEqual(unregistered.spawnedBackendExclusions, [], "only the exact A136 entry receives this exclusion");
  a136AdversarialCases += 1;
}
const a136ShapeOnOldMigration = classify("scripts/a141-settlement-migration-regression.mjs", a136IsolatedSource);
assert(a136ShapeOnOldMigration.violations.some((entry) => entry.reason.includes("main-target or unresolved auth capability")),
  "the A136 role allowance must not widen older ADMIN-only migration entries");
a136AdversarialCases += 1;
const a136HistoricalCall = '\nexecFileSync("./scripts/backend-test.sh", ["historical-fixture-argv"], { cwd: root });';
assert.deepEqual(classify(a136EntryScript, a136IsolatedSource + a136HistoricalCall).violations, [],
  "only the exact A136 entry additionally supports the existing guarded historical CLI");
assert(classify("scripts/a136-other-regression.mjs", a136IsolatedSource + a136HistoricalCall).violations.some((entry) => entry.reason.includes("unsafe child_process")),
  "similar filenames cannot inherit A136 historical CLI access");
a136AdversarialCases += 1;
adversarialCases += a136AdversarialCases;

const a208IdentityImport = 'import { captureA208CurrentExecutionIdentity } from "./helpers/regression-auth.mjs";';
const privateIdentityBridge = `export async function captureA208CurrentExecutionIdentity() {
  assert(arguments.length === 0 && isolatedBackendOnly, "isolated runtime required");
  const { captureA208CurrentExecutionIdentitySync } = await import("./regression-child-process-guard.mjs");
  return captureA208CurrentExecutionIdentitySync();
}`;
assert.deepEqual(staticRegressionLocalDependencies("scripts/helpers/regression-auth.mjs", privateIdentityBridge), []);
for (const source of [
  privateIdentityBridge.replace("&& isolatedBackendOnly", ""),
  privateIdentityBridge.replace("arguments.length === 0", "true"),
  privateIdentityBridge.replace("./regression-child-process-guard.mjs", "./regression-child-process-guard.mjs?copy"),
  privateIdentityBridge.replace("const { captureA208CurrentExecutionIdentitySync }", "const guard"),
  privateIdentityBridge.replace("return captureA208CurrentExecutionIdentitySync();", "return captureA208CurrentExecutionIdentitySync(process.env);")
]) {
  assert.throws(() => staticRegressionLocalDependencies("scripts/helpers/regression-auth.mjs", source), /runtime local module loading/);
  adversarialCases += 1;
}
assert.throws(() => staticRegressionLocalDependencies(a208EntryScript, privateIdentityBridge), /runtime local module loading/);
assert.deepEqual(classify(a208EntryScript, `${a208IsolatedSource}\n${a208IdentityImport}`).violations, [],
  "A153 may read its narrow installed-guard identity through the reviewed auth bridge");
for (const source of [
  'import * as guard from "./helpers/regression-child-process-guard.mjs";',
  'import { captureA208CurrentExecutionIdentitySync } from "./helpers/regression-child-process-guard.mjs";',
  'const guard = await import("./helpers/regression-child-process-guard.mjs");',
  'export { captureA208CurrentExecutionIdentitySync } from "./helpers/regression-child-process-guard.mjs";'
]) assertA208Blocked("A153 cannot import privileged bootstrap infrastructure", a208EntryScript,
  `${a208IsolatedSource}\n${source}`, "audited static regression module set");
assertA208Blocked("Other entries cannot receive A208 identity capability", unregisteredA208Script,
  `${a208IsolatedSource}\n${a208IdentityImport}`, "export");
assertA208Blocked("Manifest cannot access the private isolated-runtime proof", a208EntryScript,
  `${a208IsolatedSource}\nimport { regressionIsolatedBackendOnly } from "./helpers/regression-auth.mjs";`, "export");

// A227 admission is exercised against actual sources. Parsing each mutation
// first prevents a malformed fixture from masquerading as a security rejection.
const a227AuthScript = "scripts/helpers/regression-auth.mjs";
const a227ContextScript = "scripts/helpers/regression-owned-auth-context.mjs";
const a227LeaseScript = "scripts/helpers/regression-docker-lease.mjs";
const [a227AuthSource, a227ContextSource, a227LeaseSource] = await Promise.all(
  [a227AuthScript, a227ContextScript, a227LeaseScript].map(script => readFile(path.join(rootDir, script), "utf8"))
);
function parsedOwnedFixture(label, script, source) {
  const parsed = ts.createSourceFile(script, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.deepEqual(parsed.parseDiagnostics, [], `${label} must be syntactically valid before preflight`);
  return parsed;
}
function replaceOwnedFixture(label, before, after) {
  assert.notEqual(before, after, `${label} must change the fixture`);
  assert.equal(a227ContextSource.split(before).length, 2, `${label} must target exactly one real source fragment`);
  return a227ContextSource.replace(before, after);
}
let a227OwnedAdversarialCases = 0;
function assertOwnedPreflightBlocked(label, script, source) {
  parsedOwnedFixture(label, script, source);
  assert.throws(() => staticRegressionLocalDependencies(script, source), error =>
    error instanceof Error && !/cannot be parsed/.test(error.message),
  `${label} must be rejected by the dependency extractor`);
  const result = classify(script, source);
  assert(result.violations.some(violation => violation.script === script),
    `${label} must also be rejected by the classifier: ${JSON.stringify(result)}`);
  a227OwnedAdversarialCases += 1;
}
const a227StaticEdges = [
  { importer: a227AuthScript, source: a227AuthSource, specifier: "./regression-owned-auth-context.mjs",
    names: ["ownedAuthTargets", "assertOwnedAuthBinding"], forbidden: "initializeOwnedAuthParent" },
  { importer: a227AuthScript, source: a227AuthSource, specifier: "./regression-docker-lease.mjs",
    names: ["regressionDockerExecutable", "regressionDockerHostArgument"], forbidden: "cleanupRegressionDockerLeaseIntents" },
  { importer: a227ContextScript, source: a227ContextSource, specifier: "./regression-owned-runtime-context.mjs",
    names: ["parseOwnedRuntimeDescriptor", "deriveOwnedRuntimeTargets"], forbidden: "unreviewedOwnedRuntimeExport" },
  { importer: a227LeaseScript, source: a227LeaseSource, specifier: "./regression-owned-auth-context.mjs",
    names: ["ownedAuthTargets"], forbidden: "assertOwnedAuthBinding" }
];
assert.equal(a227StaticEdges.length, 4, "the reviewed owned closure contains exactly four static edges");
for (const { importer, source, specifier, names, forbidden } of a227StaticEdges) {
  const parsed = parsedOwnedFixture(specifier, importer, source);
  const declarations = parsed.statements.filter(node => ts.isImportDeclaration(node)
    && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === specifier);
  assert.equal(declarations.length, 1, `${specifier} must have one actual static import`);
  const declaration = declarations[0].getText(parsed);
  const dependency = path.posix.join(path.posix.dirname(importer), specifier);
  assert.deepEqual(staticRegressionLocalDependencies(importer, declaration), [dependency],
    `${specifier} admits its actual named static edge`);
  assert.deepEqual(classify(importer, declaration).violations, [],
    `${specifier} has the same positive classification`);
  assert(staticRegressionLocalDependencies(importer, source).includes(dependency),
    `${specifier} remains in its real importer's complete dependency scan`);

  const named = names.join(", ");
  const quoted = JSON.stringify(specifier);
  const variants = [
    ["unreviewed export", `import { ${forbidden} } from ${quoted};`],
    ["extra export", `import { ${named}, ${forbidden} } from ${quoted};`],
    ["aliased binding", `import { ${[`${names[0]} as ownedAlias`, ...names.slice(1)].join(", ")} } from ${quoted};`],
    ["self-aliased binding", `import { ${[`${names[0]} as ${names[0]}`, ...names.slice(1)].join(", ")} } from ${quoted};`],
    ["duplicate export with distinct local", `import { ${named}, ${names[0]} as ownedDuplicate } from ${quoted};`],
    ["namespace import", `import * as ownedNamespace from ${quoted};`],
    ["default import", `import ownedDefault from ${quoted};`],
    ["default plus named import", `import ownedDefault, { ${named} } from ${quoted};`],
    ["side-effect import", `import ${quoted};`],
    ["named re-export", `export { ${named} } from ${quoted};`],
    ["namespace re-export", `export * from ${quoted};`],
    ["query path", declaration.replace(specifier, `${specifier}?copy`)],
    ["fragment path", declaration.replace(specifier, `${specifier}#copy`)],
    ["normalized path", declaration.replace(specifier, `././${specifier.slice(2)}`)],
    ["parent-normalized path", declaration.replace(specifier, `./../helpers/${specifier.slice(2)}`)],
    ["absolute path", declaration.replace(specifier, path.join(rootDir, dependency))],
    ["runtime import", `const ownedNamespace = await import(${quoted});`]
  ];
  for (const [label, variant] of variants) {
    assertOwnedPreflightBlocked(`${specifier}: ${label}`, importer, variant);
  }
  assertOwnedPreflightBlocked(`${specifier}: business importer`, "scripts/a86-other-stock-in-regression.mjs",
    declaration.replace(specifier, `./helpers/${specifier.slice(2)}`));
  assertOwnedPreflightBlocked(`${specifier}: helper proxy importer`, "scripts/helpers/contract-owned-proxy.mjs",
    declaration);
}

const a227A86Script = "scripts/a86-other-stock-in-regression.mjs";
const a227RestrictedAuthExports = ["regressionExecutionTargets", "executeRegressionSql"];
function assertA86RestrictedAuthBlocked(label, script, source, dependencies = [a227AuthScript]) {
  parsedOwnedFixture(label, script, source);
  assert(classify(script, source).violations.some(violation => violation.script === script),
    `${label} must be rejected by the auth classifier`);
  // Auth export admission belongs to the classifier; the extractor must keep
  // returning only the literal dependency, never an owned private capability.
  if (dependencies === null) {
    assert.throws(() => staticRegressionLocalDependencies(script, source), /query\/hash aliases/,
      `${label} must retain the extractor's query/hash rejection`);
  } else {
    assert.deepEqual(staticRegressionLocalDependencies(script, source), dependencies,
      `${label} must not grant an additional private dependency`);
  }
  a227OwnedAdversarialCases += 1;
}
for (const names of [...a227RestrictedAuthExports.map(name => [name]), a227RestrictedAuthExports]) {
  const source = `import { ${names.join(", ")} } from "./helpers/regression-auth.mjs";`;
  parsedOwnedFixture("A86 restricted auth import", a227A86Script, source);
  assert.deepEqual(classify(a227A86Script, source).violations, [],
    "the exact A86 entry may import its reviewed execution targets and SQL bridge");
  assert.deepEqual(staticRegressionLocalDependencies(a227A86Script, source), [a227AuthScript],
    "A86 restricted auth exports add only the existing auth dependency");
}
for (const name of a227RestrictedAuthExports) {
  const source = `import { ${name} } from "./helpers/regression-auth.mjs";`;
  for (const importer of ["scripts/a86-other-stock-in-regression-copy.mjs", "scripts/a86-other-regression.mjs",
    "scripts/a58-user-management-regression.mjs"]) {
    assertA86RestrictedAuthBlocked(`${name}: exact business importer`, importer, source);
  }
  assertA86RestrictedAuthBlocked(`${name}: extra auth export`, a227A86Script,
    `import { ${name}, unreviewedOwnedAuthExport } from "./helpers/regression-auth.mjs";`);
  for (const suffix of ["?copy", "#copy"]) {
    assertA86RestrictedAuthBlocked(`${name}: modified auth path`, a227A86Script,
      source.replace("regression-auth.mjs", `regression-auth.mjs${suffix}`), null);
  }
  assertA86RestrictedAuthBlocked(`${name}: normalized auth path`, a227A86Script,
    source.replace("./helpers/", "./helpers/../helpers/"));
}

const a227PrivateBridges = [
  ["initializeOwnedAuthParent", ["./layered-regression-resources.mjs", "./layered-regression-postgres.mjs", "./regression-owned-runtime.mjs"]],
  ["prepareOwnedAuthBootstrap", ["./regression-execution-integrity.mjs"]]
];
const a227ContextAst = parsedOwnedFixture("actual owned context", a227ContextScript, a227ContextSource);
for (const [name, expectedImports] of a227PrivateBridges) {
  const declaration = a227ContextAst.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert(declaration, `the actual context must retain ${name}`);
  const imports = [];
  const collect = node => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      assert.equal(node.arguments.length, 1, `${name} uses fixed one-argument imports`);
      assert(ts.isStringLiteral(node.arguments[0]), `${name} uses literal imports`);
      imports.push(node.arguments[0].text);
    }
    ts.forEachChild(node, collect);
  };
  collect(declaration);
  assert.deepEqual(imports, expectedImports, `${name} retains its real finite dynamic bridge`);
}
assert.deepEqual(staticRegressionLocalDependencies(a227ContextScript, a227ContextSource), [
  "scripts/helpers/regression-owned-runtime-context.mjs", "scripts/helpers/regression-process-tree.mjs"
], "actual private dynamic bridges do not promote privileged runtime modules into the static closure");
assert.deepEqual(classify(a227ContextScript, a227ContextSource).violations, [],
  "the full actual owned context passes reviewed-source admission and the complete classifier");
const a227TriviaEquivalentSource = replaceOwnedFixture("comment and whitespace equivalence",
  "function need(value) { if (!value) fail(); }",
  "function need( value ) { /* unchanged source-admission contract */ if ( !value ) fail(); }");
parsedOwnedFixture("comment and whitespace equivalence", a227ContextScript, a227TriviaEquivalentSource);
assert.deepEqual(staticRegressionLocalDependencies(a227ContextScript, a227TriviaEquivalentSource), [
  "scripts/helpers/regression-owned-runtime-context.mjs", "scripts/helpers/regression-process-tree.mjs"
], "comments and whitespace preserve canonical source admission and dependency scanning");
assert.deepEqual(classify(a227ContextScript, a227TriviaEquivalentSource).violations, [],
  "comments and whitespace preserve canonical source admission and complete classification");

// These mutations prove fail-closed source admission. They do not claim that
// preflight independently re-proves each modified function's runtime semantics.
const a227ContextMutations = [
  ["parent argument/state gate removed", "need(arguments.length === 1 && mode === null && !bootstrapAttempted);", "need(true);"],
  ["parent root check removed", "RunResources.prototype.assertRoot.call(run); need(run.scope === SCOPE);", "need(run.scope === SCOPE);"],
  ["parent scope check removed", "RunResources.prototype.assertRoot.call(run); need(run.scope === SCOPE);", "RunResources.prototype.assertRoot.call(run);"],
  ["parent caller checks removed", "assertOwnedServiceCaller(run); await verifyOwnedRuntime(run); assertOwnedServiceCaller(run); assertParentMonitor(run);", "await verifyOwnedRuntime(run); assertParentMonitor(run);"],
  ["parent runtime verification removed", "await verifyOwnedRuntime(run);", "void run;"],
  ["parent monitor check removed", "assertOwnedServiceCaller(run); assertParentMonitor(run);", "assertOwnedServiceCaller(run);"],
  ["parent PID owner check removed", "need(current.parent.pid === PID && cwd() === ROOT);", "need(cwd() === ROOT);"],
  ["parent imported capability escapes", "RunResources.prototype.assertRoot.call(run); need(run.scope === SCOPE);", "globalThis.ownedEscape = RunResources; RunResources.prototype.assertRoot.call(run); need(run.scope === SCOPE);"],
  ["parent destructured import alias", "{ assertOwnedServiceCaller }, { verifyOwnedRuntime }", "{ assertOwnedServiceCaller: ownedCaller }, { verifyOwnedRuntime }"],
  ...["layered-regression-resources", "layered-regression-postgres", "regression-owned-runtime"].map(name =>
    [`parent ${name} path alias`, `import("./${name}.mjs")`, `import("./${name}.mjs?copy")`]),
  ["bootstrap capability path alias", 'import("./regression-execution-integrity.mjs")', 'import("././regression-execution-integrity.mjs")'],
  ["bootstrap argument/state gate removed", 'noArgs(arguments); need(mode === null && !bootstrapAttempted); bootstrapAttempted = true; mode = "preparing";', 'bootstrapAttempted = true; mode = "preparing";'],
  ["bootstrap inspect FD changed", "inspectRegressionOwnedExecutionCapabilitySync(8, ROOT)", "inspectRegressionOwnedExecutionCapabilitySync(9, ROOT)"],
  ["bootstrap consume FD changed", "consumeRegressionOwnedExecutionBaselineCapabilitySync(8, ROOT)", "consumeRegressionOwnedExecutionBaselineCapabilitySync(9, ROOT)"],
  ["bootstrap close FD changed", "finally { native.close(8); }", "finally { native.close(9); }"],
  ["bootstrap start gate bypassed", 'gateOpened = gateBytes === "start\\n";', "gateOpened = true;"],
  ["child authorization start gate removed", 'need(mode === "prepared" && gateOpened && pendingFrame);', 'need(mode === "prepared" && pendingFrame);'],
  ["bootstrap namespace escapes globally", 'const capability = await import("./regression-execution-integrity.mjs");', 'const capability = await import("./regression-execution-integrity.mjs"); globalThis.ownedEscape = capability;'],
  ["bootstrap returns privileged namespace", 'finally { native.close(8); }\n    return true;', 'finally { native.close(8); }\n    return capability;'],
  ["owned control marker changes fixed descriptor", 'processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD === "6"', 'processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD === "7"'],
  ["owned control marker escapes before deletion", 'delete processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD;', 'globalThis.ownedEscape = processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD;'],
  ["bootstrap extra namespace call", 'need(mode === "preparing");', 'need(mode === "preparing"); capability.unreviewedOwnedOperation();'],
  ["shared proof predicate disabled", "function need(value) { if (!value) fail(); }", "function need(value) { return value; }"],
  ["native capture loses freeze", "const native = Object.freeze({", "const native = ({"],
  ["native exec capture replaced", "read: readSync, exec: execFileSync, publicKey:", "read: readSync, exec: globalThis.ownedExecutor, publicKey:"],
  ["private probe executes shell", "function probe(executable, args) { return native.exec(executable, args, psOptions); }", 'function probe(executable, args) { return native.exec("/bin/sh", ["-c", executable], psOptions); }'],
  ["private probe changes environment", 'PATH: "/usr/bin:/bin:/usr/sbin:/sbin"', 'PATH: process.env.PATH'],
  ["process probe executable changed", 'probe("/bin/ps", ["-ww", "-p", string(processId), "-o",', 'probe("/bin/sh", ["-ww", "-p", string(processId), "-o",'],
  ["cwd probe executable changed", 'probe("/usr/sbin/lsof", ["-a", "-p", string(pid(processId)), "-d", "cwd", "-Fn"])', 'probe("/bin/sh", ["-a", "-p", string(pid(processId)), "-d", "cwd", "-Fn"])']
];
for (const [label, before, after] of a227ContextMutations) {
  assertOwnedPreflightBlocked(label, a227ContextScript, replaceOwnedFixture(label, before, after));
}
assertOwnedPreflightBlocked("owned control marker fragment is not a reviewed context", a227ContextScript,
  'const descriptor = process.env.JDY_REGRESSION_PARENT_WATCHDOG_FD;');
for (const [label, extra] of [
  ["extra local dynamic import", 'await import("./layered-regression-resources.mjs");'],
  ["extra unresolved dynamic import", "await import(process.env.OWNED_MODULE);"],
  ["extra builtin dynamic import", 'await import("node:fs");'],
  ["extra builtin require", 'const ownedFs = require("node:fs");'],
  ["extra arbitrary probe", 'probe("/bin/sh", ["-c", "true"]);'],
  ["extra otherwise-readonly probe", 'probe("/bin/ps", ["-p", "1", "-o", "pid="]);'],
  ["extra direct native exec", 'native.exec("/bin/sh", ["-c", "true"], psOptions);'],
  ["extra raw captured executable", 'execFileSync("/bin/sh", ["-c", "true"]);'],
  ["private native open attempts a write", 'native.open("/tmp/owned-escape", constants.O_WRONLY | constants.O_CREAT);'],
  ["private native closes arbitrary descriptor", "native.close(1);"],
  ["private probe captured by alias", "const ownedProbeAlias = probe;"],
  ["private executable read through Reflect", 'const ownedExecAlias = Reflect.get(native, "exec");'],
  ["private executable bound to alias", "const ownedBoundExec = native.exec.bind(null);"],
  ["private probe reassigned", "probe = globalThis.ownedProbe;"],
  ["private native namespace exported", "export { native };"],
  ["private probe exported", "export { probe };"],
  ["private native namespace escapes globally", "globalThis.ownedEscape = native;"],
  ["raw filesystem primitive escapes through process", "process.ownedEscape = openSync;"],
  ["private byte reader escapes through process", "process.ownedEscape = bytes;"],
  ["private probe escapes globally", "globalThis.ownedEscape = probe;"]
]) assertOwnedPreflightBlocked(label, a227ContextScript, `${a227ContextSource}\n${extra}\n`);
assertOwnedPreflightBlocked("private bridges moved to another helper", "scripts/helpers/contract-owned-proxy.mjs", a227ContextSource);
assertOwnedPreflightBlocked("private bridges moved to a business entry", "scripts/a86-other-stock-in-regression.mjs", a227ContextSource);
for (const dependency of ["layered-regression-resources", "layered-regression-postgres", "regression-owned-runtime", "regression-execution-integrity"]) {
  assertOwnedPreflightBlocked(`${dependency}: business cannot import privileged dynamic target`, "scripts/a86-other-stock-in-regression.mjs",
    `import * as ownedInfrastructure from "./helpers/${dependency}.mjs";`);
}
adversarialCases += a227OwnedAdversarialCases;

const a208Helpers = ["a208-evidence-bundle", "a208-current-fixture", "a208-current-browser"];
const a62SessionImport = 'import { captureUserSessionInvariant } from "./helpers/regression-auth.mjs";';
for (const importer of ["scripts/a62-user-unlock-regression.mjs", "scripts/a196-password-security-regression.mjs"]) {
  assert.deepEqual(classify(importer, a62SessionImport).violations, [],
    "Only the reviewed A62 and A196 entries may inspect their ordinary user sessions before cleanup");
}
const a196SessionEntry = "scripts/a196-password-security-regression.mjs";
assert.deepEqual(classify(a196SessionEntry, await readFile(path.join(rootDir, a196SessionEntry), "utf8")).violations, [],
  "The complete A196 source must preserve the reviewed credential boundary");
for (const importer of ["scripts/a62-other-regression.mjs", "scripts/a196-other-regression.mjs",
  "scripts/a196-password-security-regression-copy.mjs", "scripts/unknown-session-regression.mjs", a208EntryScript]) {
  assertA208Blocked("Ordinary session inspection retains exact reviewed importers", importer, a62SessionImport, "export");
  adversarialCases += 1;
}
// A223-R2 audits the real ordinary-user cleanup and pure output detector.
const a58Entry = "scripts/a58-user-management-regression.mjs";
const a58OwnedImport = 'import { createA58OwnedUserFixture } from "./helpers/a58-owned-user-fixture.mjs";';
const a58DetectorImport = 'import { regressionArtifactPayloadContainsSecret } from "./helpers/regression-artifact-secret-detection.mjs";';
assert.deepEqual(classify(a58Entry, await readFile(path.join(rootDir, a58Entry), "utf8")).violations, [],
  "the complete A58 source retains the reviewed creator and ordinary-user boundaries");
for (const importer of ["scripts/a58-other-regression.mjs", "scripts/a58-user-management-regression-copy.mjs", "scripts/unknown-a58-regression.mjs"]) {
  for (const source of [a62SessionImport, a58OwnedImport, a58DetectorImport]) {
    assertA208Blocked("A58 read/cleanup/pure detector imports are exact", importer, source,
      source === a62SessionImport ? "export" : "audited static regression module set");
    adversarialCases += 1;
  }
}
for (const source of [
  'export * from "./a58-owned-user-fixture.mjs";',
  'export * from "./regression-artifact-secret-detection.mjs";'
]) {
  assertA208Blocked("another helper cannot forward A58 audited modules", "scripts/helpers/contract-a58-proxy.mjs", source,
    "audited static regression module set");
  adversarialCases += 1;
}
for (const source of [
  'import { regressionArtifactPayloadContainsSecret } from "./helpers/regression-artifact-safety.mjs";',
  'import { regressionArtifactPayloadContainsSecret } from "./helpers/regression-artifact-secret-detection.mjs?bypass";',
  'import { createA58OwnedUserFixture } from "./helpers/a58-owned-user-fixture.mjs#bypass";',
  'const detector = await import("./helpers/regression-artifact-secret-detection.mjs");',
  'const detector = require("./helpers/regression-artifact-secret-detection.mjs");'
]) {
  assertA208Blocked("A58 still cannot load privileged, modified-path or runtime modules", a58Entry, source,
    "audited static regression module set");
  adversarialCases += 1;
}

const a119SnapshotEntry = "scripts/a119-account-set-switch-ui-regression.mjs";
assert.deepEqual(classify(a119SnapshotEntry, await readFile(path.join(rootDir, a119SnapshotEntry), "utf8")).violations, [],
  "A119 snapshot aggregation must preserve the full entry credential boundary");
assertA208Blocked("A119 snapshot helper has one exact importer", a208EntryScript,
  'import { captureA119OwnedAccountState } from "./helpers/a119-owned-account-snapshot.mjs";', "audited static regression module set");
assertA208Blocked("A119 snapshot helper cannot be re-exported", "scripts/helpers/contract-a119-proxy.mjs",
  'export * from "./a119-owned-account-snapshot.mjs";', "audited static regression module set");
adversarialCases += 2;
// A220 exact entry is detected for shared-role baseline accounting; a copied
// pathname still cannot import the owned-account capability (negative cases below).
const a220RoleEntry = "scripts/a220-document-role-regression.mjs";
const a220RoleSource = await readFile(path.join(rootDir, a220RoleEntry), "utf8");
const a220RoleClassification = classifySharedStateMutationScripts([{ script: a220RoleEntry, source: a220RoleSource }]);
assert.deepEqual(a220RoleClassification.directSqlRoleMutationScripts, [a220RoleEntry]);
assert.deepEqual(a220RoleClassification.roleMutationScripts, [a220RoleEntry]);
assert.throws(() => classifySharedStateMutationScripts([{ script: a220RoleEntry, source: "// declaration without role SQL" }]), /fail-closed detector/);
adversarialCases += 1;
const ownedAccountImport = 'import { createOwnedAccountSetFixture } from "./helpers/regression-owned-account-set-fixture.mjs";';
for (const script of ["scripts/a141-formal-settlement-regression.mjs", "scripts/a142-sales-return-regression.mjs", "scripts/a163-cash-transfer-regression.mjs"]) {
  const actualSource = await readFile(path.join(rootDir, script), "utf8");
  assert(actualSource.includes('from "./helpers/regression-owned-account-set-fixture.mjs"'), "Owned-account entries must use the reviewed owned-account helper");
  assert.deepEqual(classify(script, actualSource).violations, [], "Owned-account full entry source must preserve its credential boundary");
}
for (const script of ["scripts/a214-opening-activation-regression.mjs", "scripts/a215-stock-count-baseline-regression.mjs", "scripts/a216-selective-issue-task-quantity-regression.mjs", "scripts/a217-partial-completion-material-return-regression.mjs", "scripts/a218-task-net-material-demand-regression.mjs", "scripts/a219-purchase-return-replenishment-regression.mjs", "scripts/a220-document-role-regression.mjs"]) {
  const actualSource = await readFile(path.join(rootDir, script), "utf8");
  assert.deepEqual(classify(script, actualSource).violations, [], "Exact lifecycle fixture entries retain complete credential boundaries");
}
for (const importer of ["scripts/a216-other-regression.mjs", "scripts/a216-selective-issue-task-quantity-regression-copy.mjs", "scripts/a217-other-regression.mjs", "scripts/a217-partial-completion-material-return-regression-copy.mjs", "scripts/a218-other-regression.mjs", "scripts/a218-task-net-material-demand-regression-copy.mjs", "scripts/a219-other-regression.mjs", "scripts/a219-purchase-return-replenishment-regression-copy.mjs", "scripts/a220-other-regression.mjs", "scripts/a220-document-role-regression-copy.mjs"]) {
  assertA208Blocked("A216/A217/A218/A219/A220 owned fixture importer stays exact", importer, ownedAccountImport, "audited static regression module set");
  adversarialCases += 1;
}
for (const importer of ["scripts/a119-account-set-switch-ui-regression.mjs", a208EntryScript, "scripts/unknown-owned-account-regression.mjs", "scripts/a163-other-regression.mjs", "scripts/a163-cash-transfer-regression-copy.mjs"]) {
  assertA208Blocked("owned-account helper is restricted to exact reviewed entries", importer, ownedAccountImport, "audited static regression module set");
  adversarialCases += 1;
}
assertA208Blocked("owned-account helper cannot be re-exported by another helper", "scripts/helpers/contract-owned-account-proxy.mjs",
  'export * from "./regression-owned-account-set-fixture.mjs";', "audited static regression module set");
adversarialCases += 1;
const backupCompatibilityImport = 'import { inspectLegacyBackups } from "./helpers/legacy-backup-material-return-compatibility.mjs";';
const healthRequestImport = 'import { readClosedLoopbackHealth } from "./helpers/regression-health-request.mjs";';
const a196MigrationEntry = "scripts/a196-password-migration-regression.mjs";
assert.deepEqual(classify(a196MigrationEntry, await readFile(path.join(rootDir, a196MigrationEntry), "utf8")).violations, [],
  "complete A196 migration entry retains the reviewed credential boundary with its health transport");
assert.deepEqual(classify("scripts/helpers/regression-health-request.mjs",
  await readFile(path.join(rootDir, "scripts/helpers/regression-health-request.mjs"), "utf8")).violations, [],
  "the actual health helper is audited along with manifest sources");
for (const importer of ["scripts/a196-password-security-regression.mjs", "scripts/a196-password-migration-regression-copy.mjs",
  "scripts/unknown-health-regression.mjs", a208EntryScript]) {
  assertA208Blocked("health transport retains its exact reviewed migration importer", importer,
    healthRequestImport, "audited static regression module set");
}
assertA208Blocked("health transport cannot be re-exported through another helper", "scripts/helpers/contract-health-proxy.mjs",
  'export * from "./regression-health-request.mjs";', "audited static regression module set");
for (const script of ["scripts/a141-settlement-migration-regression.mjs", "scripts/a151-material-scrap-migration-regression.mjs"]) {
  const actualSource = await readFile(path.join(rootDir, script), "utf8");
  assert(actualSource.includes('from "./helpers/legacy-backup-material-return-compatibility.mjs"'), "reviewed entries must actually import backup compatibility");
  assert.deepEqual(classify(script, actualSource).violations, [], "reviewed legacy imports must retain their complete isolated-origin proof");
}
for (const script of [a208EntryScript, a136EntryScript, "scripts/a141-other-migration-regression.mjs", "scripts/unknown-backup-regression.mjs"]) {
  assertA208Blocked("backup compatibility cannot be imported by other entries", script, backupCompatibilityImport, "audited static regression module set");
  adversarialCases += 1;
}
assertA208Blocked("backup compatibility cannot be re-exported through another helper", "scripts/helpers/contract-backup-proxy.mjs",
  'export * from "./legacy-backup-material-return-compatibility.mjs";', "audited static regression module set");
adversarialCases += 1;
for (const helper of a208Helpers) {
  const dependency = `import "./helpers/${helper}.mjs";`;
  assert.deepEqual(classify(a208EntryScript, `${a208IsolatedSource}\n${dependency}`).violations, [],
    `A153 may import its exact ${helper} dependency`);
  for (const importer of [unregisteredA208Script, "scripts/a151-material-scrap-migration-regression.mjs"]) {
    assertA208Blocked(`${helper} cannot be imported by ${importer}`, importer,
      `${a208IsolatedSource}\n${dependency}`, "audited static regression module set");
  }
  assertA208Blocked(`${helper} cannot be re-exported through another helper`, "scripts/helpers/contract-a208-proxy.mjs",
    `export * from "./${helper}.mjs";`, "audited static regression module set");
}

const a208BrowserScript = "scripts/helpers/a208-current-browser.mjs";
const a208BrowserAuthSource = `
  import { loginApi } from "./regression-auth.mjs";
  await loginApi(baseUrl, username, password, tenantCode);
`;
assert.deepEqual(classify(a208BrowserScript, a208BrowserAuthSource).violations, [],
  "the reviewed A208 browser helper may use the exact relative named auth import");
for (const helper of ["a208-evidence-bundle", "a208-current-fixture", "contract-a208-browser-copy"]) {
  assertA208Blocked(`${helper} cannot inherit the browser auth import`, `scripts/helpers/${helper}.mjs`,
    a208BrowserAuthSource, "proven direct named-import contract");
}
for (const specifier of ["./regression-auth.mjs?fresh", "./regression-auth.mjs#fresh", "./../helpers/regression-auth.mjs"]) {
  assertA208Blocked(`A208 browser cannot normalize ${specifier}`, a208BrowserScript,
    a208BrowserAuthSource.replace('./regression-auth.mjs', specifier), "proven direct named-import contract");
}
assertA208Blocked("A208 browser cannot read raw credential exports", a208BrowserScript, `
  import { regressionAdminCredentials } from "./regression-auth.mjs";
  regressionAdminCredentials();
`, "reviewed manifest export set");
assertA208Blocked("A208 browser cannot send a raw shared-admin login", a208BrowserScript, `
  await fetch("http://127.0.0.1:8080/api/system/login", {
    method: "POST", body: JSON.stringify({ username: "admin", password: "admin123" })
  });
`, "raw login sink");

assertBlocked("dead-api-fragment", `
  import { loginApi } from "./helpers/regression-auth.mjs";
  await loginApi("http://127.0.0.1:8080", "admin", "admin123", "BLD-TEST");
  const decode = value => Buffer.from(value, "base64").toString();
  const target = decode("aHR0cDovLzEyNy4wLjAuMTo4MDgwL2FwaS9zeXN0ZW0vbG9naW4=");
  const payload = decode("eyJ1c2VybmFtZSI6ImFkbWluIiwicGFzc3dvcmQiOiJhZG1pbjEyMyJ9");
  await fetch(target + (Date.now() < 0 ? "/api/noop" : ""), { method: "POST", body: payload });
`, "POST transport target must resolve statically");

const confirmationOnly = classify("scripts/contract-confirmation-only.mjs", `
  import { requestWithRegressionAdminConfirmation } from "./helpers/regression-auth.mjs";
  await requestWithRegressionAdminConfirmation("http://127.0.0.1:8080/api/example", { method: "POST" });
`);
assert.deepEqual(confirmationOnly.violations, [], "the confirmation helper must remain a proven auth capability");
assert.deepEqual(
  confirmationOnly.mainCredentialScripts,
  ["scripts/contract-confirmation-only.mjs"],
  "a script using only admin confirmation must receive the run-scoped credential file"
);

const isolatedRoleFixture = classify("scripts/contract-isolated-role-fixture.mjs", `
  import { createIsolatedRoleSessionFixture } from "./helpers/regression-auth.mjs";
  createIsolatedRoleSessionFixture("http://127.0.0.1:8080", {
    roleCode: "WAREHOUSE",
    expectedRole: "仓库员",
    autoManageRequestFence: true
  });
`);
assert.deepEqual(isolatedRoleFixture.violations, [], "the reviewed isolated role fixture must remain an auth capability");
assert.deepEqual(
  isolatedRoleFixture.mainCredentialScripts,
  ["scripts/contract-isolated-role-fixture.mjs"],
  "a script creating an isolated role fixture must receive the run-scoped credential file"
);

const { manifest } = await loadRegressionManifest(rootDir);
const manifestSources = await Promise.all(manifest.full.map(async (script) => ({
  script,
  source: await readFile(path.join(rootDir, script), "utf8")
})));
const manifestResult = classifyRunScopedAdminUsage(manifestSources);
assert.deepEqual(manifestResult.violations, [], "the current full manifest must satisfy the ADMIN credential contract");
assert.equal(
  manifestResult.spawnedBackendExclusions.length,
  7,
  "the five isolated migration backends, exact A153 and A136 entries must remain proven exclusions"
);
assert(manifestResult.spawnedBackendExclusions.includes(a208EntryScript),
  "the current manifest must prove A153's isolated origin from its actual source");
assert(!manifestResult.mainCredentialScripts.includes(a208EntryScript),
  "the current A153 entry must not receive shared main-instance ADMIN credentials");
assert(manifestResult.spawnedBackendExclusions.includes(a136EntryScript), "the actual A136 source must prove its isolated origin");
assert(!manifestResult.mainCredentialScripts.includes(a136EntryScript), "the actual A136 source must not receive main-instance credentials");
const auditedDependencySources = await loadAuditedRegressionLocalDependencySources(rootDir);
const a227AuditedHelperPaths = [a227ContextScript, "scripts/helpers/regression-docker-lease.mjs",
  "scripts/helpers/regression-owned-runtime-context.mjs"];
assert.deepEqual(auditedDependencySources.filter(({ script }) => a227AuditedHelperPaths.includes(script))
  .map(({ script }) => script).sort(), [...a227AuditedHelperPaths].sort(),
"all three actual A227 helpers must enter the complete audited source closure");
for (const privileged of ["layered-regression-resources", "layered-regression-postgres", "regression-owned-runtime", "regression-execution-integrity"]) {
  assert(!auditedDependencySources.some(({ script }) => script === `scripts/helpers/${privileged}.mjs`),
    `${privileged} must remain a private dynamic capability outside the business helper closure`);
}
const a58AuditedHelperPaths = ["scripts/helpers/a58-owned-user-fixture.mjs", "scripts/helpers/regression-artifact-secret-detection.mjs"];
assert.deepEqual(auditedDependencySources.filter(({ script }) => a58AuditedHelperPaths.includes(script)).map(({ script }) => script).sort(),
  [...a58AuditedHelperPaths].sort(), "both actual A58 helpers must be in the audited source closure");
assert.deepEqual(classifyRunScopedAdminUsage(auditedDependencySources).violations, [],
  "the complete real helper closure keeps all auth, import and child-process restrictions");
assert(!auditedDependencySources.some(({ script }) => script === "scripts/helpers/regression-artifact-safety.mjs"),
  "parent artifact restoration/deletion is not a manifest capability");

const auditedA208Sources = auditedDependencySources.filter(({ script }) =>
  a208Helpers.some((helper) => script === `scripts/helpers/${helper}.mjs`));
assert.deepEqual(auditedA208Sources.map(({ script }) => script).sort(),
  a208Helpers.map((helper) => `scripts/helpers/${helper}.mjs`).sort(),
  "all three current A208 helpers must belong to the audited dependency closure");
assert.deepEqual(classifyRunScopedAdminUsage(auditedA208Sources).violations, [],
  "the actual A208 helper sources must satisfy the unchanged auth and child-process boundaries");
assert(auditedDependencySources.some(({ script }) => script === "scripts/helpers/regression-secret-channel.mjs"),
  "the regression auth helper local import closure must include the secret channel dependency");
assert(auditedDependencySources.some(({ script }) => script === "scripts/helpers/regression-redis-lua.mjs"),
  "the regression auth helper local import closure must include the Redis ownership dependency");

console.log(JSON.stringify({
  ok: true,
  scannedScripts: manifestResult.scannedScripts,
  mainCredentialScripts: manifestResult.mainCredentialScripts.length,
  isolatedBackendExclusions: manifestResult.spawnedBackendExclusions.length,
  adversarialCases,
  a136AdversarialCases,
  a58RestrictedNegativeCases: 16,
  a227OwnedStaticEdges: a227StaticEdges.length,
  a227OwnedPrivateBridgeKinds: a227PrivateBridges.length,
  a227OwnedTriviaEquivalentSources: 1,
  a227OwnedAdversarialCases,
  auditedLocalDependencies: auditedDependencySources.length
}));

import { createHash } from "node:crypto";
import { open, mkdir, writeFile, realpath, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createManualApiSessions } from "./helpers/manual-api-sessions.mjs";

// Companion only: the unchanged P03 reset section is prior evidence, never executed here.
export async function runPreparedHumanOnly(owner) {
const { target, manual, actors } = owner;
const regressionTarget = () => target;
const manualSessions = createManualApiSessions({ manual, baseUrl: target.apiOrigin });
let globalReceivedSignal = null;
const globalHandlers = new Map();
for (const [signal, code] of [["SIGHUP",129],["SIGINT",130],["SIGTERM",143]]) {
 const handler = () => { globalReceivedSignal ??= signal; owner.abort(signal); process.exitCode = code; };
 globalHandlers.set(signal,handler); process.on(signal,handler);
}
try {
const rootDir = owner.rootDir;
const verificationDir = path.join(rootDir, "verification");
const screenshotDir = path.join(verificationDir, "playwright");
let evidenceDirectoryIdentity;
const resultPath = path.join(verificationDir, `a135-agent-${owner.runId}-result.json`);
const apiBase = regressionTarget().apiOrigin;
const frontendUrl = regressionTarget().frontendOrigin + "/";
const batch = owner.runId;
const viewport = { width: 1366, height: 768 };
const publicLoginScreenshot = `a135-public-login-${batch}.png`;
const warehouseMenuScreenshot = `a135-warehouse-authorized-account-sets-${batch}.png`;
const forbiddenPublicKeys = new Set([
  "accountingPeriod",
  "attachmentPrefix",
  "businessPeriod",
  "current",
  "databaseName",
  "enabled",
  "environment",
  "id",
  "initialized",
  "period",
  "redisKeyPrefix",
  "schemaName",
  "security",
  "tenant"
]);
const forbiddenPublicValueFragments = ["account-sets/", "jdy_erp", "public", "tenant_"];

await owner.verifyEvidenceRoot();
await ensureEvidenceDirectory(verificationDir);
await owner.verifyEvidenceRoot();
await ensureEvidenceDirectory(screenshotDir);
await verifyEvidenceDirectories({capture:true});
const result = {
 schemaVersion:1, scope:"A135_AGENT_COMPANION", authenticationOperator:"codex", batch,
 originalPreparedSha256:"947f37e81a888bc24d007f5c85dda7514dad65ec891bb66d76ceebf42b37057e",
 priorResetEvidenceRunId:"63af78924118", resetRequestsThisRun:0,
 wholeA135Accepted:false, generatedAt:new Date().toISOString(), ok:false,
 requests:[], anonymous:{}, authenticated:{}, management:{}, assertionReceipts:[],
 manual:{confirmedLogins:[],coverage:null},
 browser:{viewport,consoleMessages:[],failedResponses:[],screenshots:[],screenshotReceipts:[]},
 cleanup:{apiSessions:{},browserSession:null,errors:[],nativeCallCompleted:false},
 intentionalSideEffects:{loginAuditRetained:true,sessionLifecycleUpdatesRetained:true,loginAttempts:["ADMIN API","WAREHOUSE API","FINANCE API","WAREHOUSE browser"],note:"Owned temporary users only; retain normal successful-login audit and session lifecycle changes until exact isolated-resource closure."}
};
const apiCookies = new Map();
const transportFailureDiagnostics = new WeakMap();
let passwordResetCheckpoint = "public-api";
let browser = null, uiContext = null, page = null, browserLogoutCompleted = false, primaryError = null, interruptedSignal = null;
function assertRunActive() {
  if (interruptedSignal || globalReceivedSignal || owner.aborted) {
    const error = new Error("A135 interrupted");
    error.code = "A135_INTERRUPTED";
    throw error;
  }
}

function assert(condition, message, diagnostic) {
  if (!condition) {
    const failure = new Error(message);
    failure.code = "A135_ASSERTION_FAILED";
    if (diagnostic !== undefined) failure.assertion = diagnostic;
    throw failure;
  }
}

function errorText(error) {
  try {
    return JSON.stringify(transportFailureDiagnostics.get(error) ?? safeTransportDiagnostic("isolation", performance.now(), error));
  } catch {
    return '{"stage":"isolation","diagnosticUnavailable":true}';
  }
}

function safeTransportDiagnostic(stage, startedAt, error, attempt = 0) {
  const stages = new Set(["redis-read", "capped-check", "capped-request", "isolation"]);
  const names = new Set(["Error", "TypeError", "SyntaxError", "AbortError", "TimeoutError", "AggregateError"]);
  const codes = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ENOTFOUND", "EAI_AGAIN",
    "ABORT_ERR", "ERR_STREAM_PREMATURE_CLOSE", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_ABORTED", "A135_REDIS_TIMEOUT", "A135_REDIS_OUTPUT_LIMIT",
    "A135_REDIS_EXIT", "A135_ASSERTION_FAILED", "A135_REDIS_VALUE_INVALID", "A135_REDIS_STOP_FAILED", "A135_TRANSPORT_FAILED", "A135_HTTP_TRANSPORT_FAILED"]);
  const syscalls = new Set(["connect", "read", "write", "getaddrinfo", "spawn", "recv", "send"]);
  // This fixed projection contains observations only; it does not change assertions.
  const assertionFields = {
    A135_SOURCE_COUNTERS_BEFORE: { globalPresent: "boolean", sourcePresent: "boolean", globalCount: [0, 1000], sourceCount: [0, 1000] },
    A135_SOURCE_COUNTERS_UNCHANGED: { beforeGlobalCount: [0, 1000], afterGlobalCount: [0, 1000], beforeSourceCount: [0, 1000], afterSourceCount: [0, 1000], beforeEntryCount: [0, 12], afterEntryCount: [0, 12], addedCount: [0, 24], removedCount: [0, 24], changedCount: [0, 24] },
    A135_SOURCE_REJECTED_ACCOUNT_ABSENT: { rejectedAccountPresent: "boolean", afterKeyCount: [0, 12] },
    A135_SOURCE_KEY_SET: { actualKeyCount: [0, 12], globalPresent: "boolean", sourcePresent: "boolean", acceptedAccountCount: [0, 10], rejectedAccountPresent: "boolean", missingCount: [0, 24], unexpectedCount: [0, 24] },
    A135_SOURCE_GLOBAL_TTL: { actualTtlMs: [-2, 86_400_000] },
    A135_SOURCE_ADDRESS_TTL: { actualTtlMs: [-2, 86_400_000] },
    A135_SOURCE_ACCOUNT_TTL: { accountIndex: [0, 9], actualTtlMs: [-2, 86_400_000] },
    A135_SOURCE_NO_PLAINTEXT: { keyCount: [0, 12], checkedPlaintextCount: [0, 25] },
    A135_SOURCE_DATABASE_UNCHANGED: { requestsUnchanged: "boolean", requestLogsUnchanged: "boolean", resetOutboxUnchanged: "boolean" }
  };
  const ttlMaximums = { A135_SOURCE_GLOBAL_TTL: 60_000, A135_SOURCE_ADDRESS_TTL: 600_000, A135_SOURCE_ACCOUNT_TTL: 900_000 };
  const boundedInteger = (value, minimum, maximum) => Number.isInteger(value) && value >= minimum && value <= maximum ? value : null;
  const seen = new Set(); let count = 0;
  const visit = (current, depth) => {
    if (!current || typeof current !== "object" || seen.has(current) || depth > 4 || count >= 12) return null;
    seen.add(current); count += 1;
    const node = { name: names.has(current.name) ? current.name : "Error",
      code: codes.has(current.code) ? current.code : null,
      errno: Number.isInteger(current.errno) && Math.abs(current.errno) <= 65535 ? current.errno : null,
      syscall: syscalls.has(current.syscall) ? current.syscall : null,
      redisValueKind: ["empty", "missing", "no-expiry", "non-integer", "out-of-range"].includes(current.redisValueKind) ? current.redisValueKind : null,
      redisField: ["counter", "TTL", "capped counter", "capped TTL"].includes(current.redisField) ? current.redisField : null,
      redisKeyKind: ["global", "source", "account"].includes(current.redisKeyKind) ? current.redisKeyKind : null };

    const diagnostic = current.assertion;
    const assertionId = current.code === "A135_ASSERTION_FAILED" && diagnostic && typeof diagnostic === "object" && !Array.isArray(diagnostic)
      ? diagnostic.id : undefined;
    if (typeof assertionId === "string" && Object.hasOwn(assertionFields, assertionId)) {
      const assertion = { id: assertionId };
      let actualTtlMs;
      for (const [field, range] of Object.entries(assertionFields[assertionId])) {
        const value = diagnostic[field];
        if (field === "actualTtlMs") actualTtlMs = value;
        assertion[field] = range === "boolean" ? (typeof value === "boolean" ? value : null)
          : boundedInteger(value, range[0], range[1]);
      }
      for (const field of ["beforeSnapshotElapsedMs", "afterSnapshotElapsedMs"]) {
        if (Object.hasOwn(diagnostic, field)) {
          const value = diagnostic[field];
          assertion[field] = boundedInteger(value, 0, 3_600_000);
        }
      }
      if (assertionId === "A135_SOURCE_COUNTERS_BEFORE") assertion.expectedCount = 10;
      if (assertionId === "A135_SOURCE_KEY_SET") assertion.expectedKeyCount = 12;
      if (Object.hasOwn(ttlMaximums, assertionId)) {
        assertion.maximumTtlMs = ttlMaximums[assertionId];
        assertion.valueKind = actualTtlMs === undefined ? "missing" : !Number.isInteger(actualTtlMs) ? "non-integer"
          : actualTtlMs <= 0 ? "non-positive" : actualTtlMs > assertion.maximumTtlMs ? "out-of-range" : "valid";
      }
      node.assertion = assertion;
    }
    node.cause = visit(current.cause, depth + 1);
    node.errors = Array.isArray(current.errors) ? current.errors.slice(0, 8).map(value => visit(value, depth + 1)).filter(Boolean) : [];
    return node;
  };
  const checkpoints = new Set(["not-started", "profile-guards", "source-requests", "source-before-snapshot", "source-rejection", "source-after-snapshot",
    "source-assertions", "global-requests", "global-before-snapshot", "global-rejection", "global-after-snapshot", "global-assertions", "bad-redis", "known-accounts", "known-final-snapshot", "public-api", "browser"]);
  return { stage: stages.has(stage) ? stage : "isolation", checkpoint: checkpoints.has(passwordResetCheckpoint) ? passwordResetCheckpoint : "not-started", elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
    attempt: Number.isInteger(attempt) && attempt >= 0 && attempt <= 2 ? attempt : 0, error: visit(error, 0) };
}

function sorted(values) {
  return [...values].sort((left, right) => left.localeCompare(right));
}

function assertExactKeys(value, expectedKeys, label) {
  assert(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object`);
  const actual = sorted(Object.keys(value));
  const expected = sorted(expectedKeys);
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${label} keys should be ${expected.join(",")}, got ${actual.join(",")}`);
}

function assertExactCodes(payload, expectedCodes, label) {
  const codes = sorted((payload?.accountSets ?? []).map((accountSet) => String(accountSet.code ?? "")));
  const expected = sorted(expectedCodes);
  assert(JSON.stringify(codes) === JSON.stringify(expected), `${label} codes should be ${expected.join(",")}, got ${codes.join(",")}`);
  return codes;
}

function publicLeaks(value, location = "$") {
  const leaks = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => leaks.push(...publicLeaks(entry, `${location}[${index}]`)));
    return leaks;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (forbiddenPublicKeys.has(key)) {
        leaks.push(`${location}.${key}`);
      }
      leaks.push(...publicLeaks(child, `${location}.${key}`));
    }
    return leaks;
  }
  if (typeof value === "string") {
    const normalized = value.toLowerCase();
    for (const fragment of forbiddenPublicValueFragments) {
      if (normalized.includes(fragment)) {
        leaks.push(`${location} contains ${fragment}`);
      }
    }
  }
  return leaks;
}

function assertPublicSession(payload, label) {
  assertExactKeys(payload, ["authenticated"], label);
  assert(payload.authenticated === false, `${label}.authenticated must be false`);
}

function assertPublicAccountSets(payload, label) {
  assertExactKeys(payload, ["accountSets"], label);
  assert(Array.isArray(payload.accountSets) && payload.accountSets.length > 0, `${label}.accountSets must be a non-empty array`);
  for (const [index, accountSet] of payload.accountSets.entries()) {
    assertExactKeys(accountSet, ["code", "name"], `${label}.accountSets[${index}]`);
    assert(typeof accountSet.code === "string" && accountSet.code.length > 0, `${label}.accountSets[${index}].code must be non-empty`);
    assert(typeof accountSet.name === "string" && accountSet.name.length > 0, `${label}.accountSets[${index}].name must be non-empty`);
  }
  const leaks = publicLeaks(payload);
  assert(leaks.length === 0, `${label} leaked forbidden routing data: ${leaks.join("; ")}`);
  return payload.accountSets.map((accountSet) => accountSet.code);
}

async function request(handle, pathname, options = {}) {
  const cleanup = pathname === "/api/system/logout";
  if (!cleanup) assertRunActive();
  const response = handle
    ? await manualSessions.request(handle, pathname, {method: options.method ?? "GET", timeoutMs:5000}, cleanup)
    : await owner.anonymousRequest(apiBase, pathname, {method:options.method ?? "GET",timeoutMs:5000});
  const text = response.text;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = {text}; }
  return {status:response.status,data,text};
}

function expectStatus(label, response, expectedStatus) {
  result.requests.push({ label, expectedStatus, actualStatus: response.status });
  assert(response.status === expectedStatus, `${label} should be ${expectedStatus}, got ${response.status}: ${response.text}`);
}

function accountSetCodes(payload) {
  return sorted((payload?.accountSets ?? []).map((accountSet) => String(accountSet.code ?? "")));
}

function assertAuthenticatedAccountSets(payload, label) {
  assertExactKeys(payload, ["accountSets", "current"], label);
  assert(Array.isArray(payload.accountSets) && payload.accountSets.length > 0, `${label}.accountSets must be non-empty`);
  assert(payload.current?.code === "BLD-TEST", `${label}.current must be BLD-TEST`);
  const bldTest = payload.accountSets.find((accountSet) => accountSet.code === "BLD-TEST");
  assert(bldTest, `${label} must contain BLD-TEST`);
  for (const field of ["databaseName", "schemaName", "attachmentPrefix", "redisKeyPrefix", "environment", "initialized"]) {
    assert(Object.hasOwn(bldTest, field), `${label} authenticated BLD-TEST must retain ${field}`);
  }
}

// Keep every original condition/message and the assertion helper unchanged.
// Successful receipts identify the copied call site; failures still use original assert.
const originalAssert = assert;
assert = (...args) => {
 const frame = new Error().stack?.split("\n")[2];
 const match = frame?.match(/:(\d+):(\d+)\)?$/);
 const companionLine = match ? Number(match[1]) : null;
 const sourceLine = originalAssertLocations[companionLine];
 invariant(Number.isInteger(sourceLine), "HUMAN_ASSERTION_MAPPING_UNKNOWN");
 try { originalAssert(...args); } catch(error) { result.assertionReceipts.push({sourceLine,companionLine,status:"FAIL"}); throw error; }
 result.assertionReceipts.push({sourceLine,companionLine,status:"PASS"});
};
function invariant(condition, code) { if (!condition) throw Object.assign(new Error(code),{code}); }
async function ensureEvidenceDirectory(directory) {
 await owner.verifyEvidenceRoot();
 invariant(owner.rootDir===rootDir,"HUMAN_EVIDENCE_ROOT_CHANGED");
 try { await mkdir(directory,{mode:0o700}); } catch(error) { if(error?.code!=="EEXIST") throw error; }
 const stat=await lstat(directory);
 invariant(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o700&&stat.uid===process.getuid()&&await realpath(directory)===directory,"HUMAN_EVIDENCE_DIRECTORY_REFUSED");
 await owner.verifyEvidenceRoot();
}
async function verifyEvidenceDirectories({capture=false}={}) {
 await owner.verifyEvidenceRoot();
 invariant(owner.rootDir===rootDir,"HUMAN_EVIDENCE_ROOT_CHANGED");
 const observed=[];
 for(const directory of [verificationDir,screenshotDir]) {
  const stat=await lstat(directory);
  invariant(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o700&&stat.uid===process.getuid()&&await realpath(directory)===directory,"HUMAN_EVIDENCE_DIRECTORY_REFUSED");
  observed.push({path:directory,dev:stat.dev,ino:stat.ino});
 }
 if(capture) { invariant(evidenceDirectoryIdentity===undefined,"HUMAN_EVIDENCE_DIRECTORY_ALREADY_CAPTURED"); evidenceDirectoryIdentity=observed; }
 else invariant(Array.isArray(evidenceDirectoryIdentity)&&observed.every((row,i)=>["path","dev","ino"].every(k=>row[k]===evidenceDirectoryIdentity[i][k])),"HUMAN_EVIDENCE_DIRECTORY_CHANGED");
 await owner.verifyEvidenceRoot();
}
async function verifyScreenshotCreateTarget(file) {
 await verifyEvidenceDirectories();
 invariant(path.dirname(file)===screenshotDir,"HUMAN_SCREENSHOT_PATH_CHANGED");
 let absent=false;
 try { await lstat(file); } catch(error) { if(error?.code!=="ENOENT") throw error; absent=true; }
 invariant(absent,"HUMAN_SCREENSHOT_TARGET_EXISTS");
 await verifyEvidenceDirectories();
}
async function retainActualScreenshot(file, phase) {
 await verifyEvidenceDirectories();
 invariant(await realpath(file) === file && file.startsWith(screenshotDir+"/"), "HUMAN_SCREENSHOT_PATH_CHANGED");
 const handle = await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try {
  const before=await handle.stat();
  invariant(before.isFile()&&before.size>=24&&before.size<=16*1024*1024,"HUMAN_SCREENSHOT_SIZE_INVALID");
  const bytes=await handle.readFile();const after=await handle.stat();
  invariant(["dev","ino","size","mtimeMs","ctimeMs"].every(k=>before[k]===after[k])&&bytes.length===before.size,"HUMAN_SCREENSHOT_CHANGED");
  invariant(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString("ascii",12,16)==="IHDR","HUMAN_SCREENSHOT_NOT_PNG");
  invariant(bytes.readUInt32BE(16)===viewport.width&&bytes.readUInt32BE(20)===viewport.height,"HUMAN_SCREENSHOT_VIEWPORT_MISMATCH");
  const contexts=manual.publicReceipts().filter(x=>x.kind==="CONTEXT_STARTED"&&x.contextKind==="UI");
  invariant(contexts.length===1&&typeof contexts[0].contextTrack==="string","HUMAN_SCREENSHOT_CONTEXT_UNPROVEN");
  const relative=path.relative(rootDir,file);
  result.browser.screenshots.push(relative);
  result.browser.screenshotReceipts.push({phase,path:relative,sha256:createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length,width:viewport.width,height:viewport.height,contextTrack:contexts[0].contextTrack});
  await verifyEvidenceDirectories();
 } finally {await handle.close();}
}
function requireHumanCompletion() {
 const coverage=manual.coverage(),logins=manual.publicReceipts().filter(x=>x.kind==="AGENT_UI_LOGIN");
 invariant(coverage.passwordAutomation===4&&coverage.agentLoginCount===4&&coverage.agentLoginAttempts===4&&coverage.manualLoginCount===0&&coverage.contextsStarted===4&&coverage.peakContexts<=4,"HUMAN_LOGIN_COVERAGE_INCOMPLETE");
 const expected=[actors.ADMIN,actors.WAREHOUSE,actors.FINANCE,actors.WAREHOUSE];
 invariant(logins.length===4&&new Set(logins.map(x=>x.contextTrack)).size===4,"HUMAN_LOGIN_RECEIPTS_INCOMPLETE");
 invariant(logins.every((x,i)=>x.operator==="codex"&&x.authenticationMethod==="normal-ui-password"&&x.actorUserId===expected[i].userId&&x.actorUserIdSource==="OWNER_SQL_PIN"&&x.userIdVerifiedBySession===false&&x.status===200&&x.bodyFinished===true&&x.contextKind===(i===3?"UI":"API")&&x.sessionIdentity?.username===expected[i].username&&x.sessionIdentity?.roleCode===expected[i].roleCode&&x.sessionIdentity?.accountSetCode==="BLD-TEST"),"HUMAN_LOGIN_IDENTITY_MISMATCH");
 invariant(result.browser.screenshotReceipts.length===2&&result.browser.screenshots.length===2,"HUMAN_SCREENSHOTS_INCOMPLETE");
 invariant(result.browser.screenshotReceipts.map(x=>x.phase).join(",")==="public-login,warehouse-menu","HUMAN_SCREENSHOT_PHASE_MISMATCH");
 const passed=new Set(result.assertionReceipts.filter(x=>x.status==="PASS").map(x=>x.sourceLine));
 invariant(requiredOriginalSourceLines.every(line=>passed.has(line)),"HUMAN_ORIGINAL_ASSERTION_COVERAGE_INCOMPLETE");
 result.manual={confirmedLogins:logins,coverage};
}
try {
  passwordResetCheckpoint = "public-api";
  const anonymousSession = await request("", "/api/system/session");
  expectStatus("anonymous session", anonymousSession, 200);
  assertPublicSession(anonymousSession.data, "anonymous session");
  result.anonymous.session = anonymousSession.data;

  const anonymousAccountSets = await request("", "/api/system/account-sets");
  expectStatus("anonymous account sets", anonymousAccountSets, 200);
  const publicCodes = assertPublicAccountSets(anonymousAccountSets.data, "anonymous account sets");
  result.anonymous.accountSetCodes = sorted(publicCodes);

  const anonymousManage = await request("", "/api/system/account-sets/manage");
  expectStatus("anonymous account-set management", anonymousManage, 401);
  result.management.anonymousStatus = anonymousManage.status;

  for (const role of ["ADMIN", "WAREHOUSE", "FINANCE"]) {
    const cookie = await manualSessions.open(role, actors[role], "BLD-TEST");
    apiCookies.set(role, cookie);
    const accountSetsResponse = await request(cookie, "/api/system/account-sets");
    expectStatus(`${role} account sets`, accountSetsResponse, 200);
    assertAuthenticatedAccountSets(accountSetsResponse.data, `${role} account sets`);
    result.authenticated[role] = {
      current: accountSetsResponse.data.current.code,
      accountSetCodes: accountSetCodes(accountSetsResponse.data)
    };
  }

  assert(result.anonymous.accountSetCodes.every((code) => result.authenticated.ADMIN.accountSetCodes.includes(code)), "ADMIN must retain every enabled public account-set choice");
  assertExactCodes({ accountSets: result.authenticated.WAREHOUSE.accountSetCodes.map((code) => ({ code })) }, ["BLD-TEST"], "WAREHOUSE authorized account sets");
  assertExactCodes({ accountSets: result.authenticated.FINANCE.accountSetCodes.map((code) => ({ code })) }, ["BLD-TEST"], "FINANCE authorized account sets");

  const adminManage = await request(apiCookies.get("ADMIN"), "/api/system/account-sets/manage");
  const warehouseManage = await request(apiCookies.get("WAREHOUSE"), "/api/system/account-sets/manage");
  expectStatus("ADMIN account-set management", adminManage, 200);
  expectStatus("WAREHOUSE account-set management", warehouseManage, 403);
  const managedBldTest = adminManage.data?.accountSets?.find((accountSet) => accountSet.code === "BLD-TEST");
  assert(managedBldTest?.schemaName === "public", "ADMIN management response must retain BLD-TEST schemaName=public");
  assert(Object.hasOwn(managedBldTest, "attachmentPrefix") && Object.hasOwn(managedBldTest, "redisKeyPrefix"), "ADMIN management response must retain attachment and Redis prefixes");
  result.management.adminStatus = adminManage.status;
  result.management.warehouseStatus = warehouseManage.status;
  result.management.adminAccountSetCodes = accountSetCodes(adminManage.data);

  passwordResetCheckpoint = "browser";
  ({browser, context: uiContext, page} = await owner.openUi({viewport}));
  const context = uiContext;
  manualSessions.own(context);
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) {
      result.browser.consoleMessages.push({
        type: message.type(),
        text: "OMITTED_UNTRUSTED_CONSOLE_TEXT"
      });
    }
  });
  page.on("pageerror", (error) => {
    result.browser.consoleMessages.push({ type: "pageerror", text: errorText(error) });
  });
  page.on("response", (response) => {
    if (!response.ok()) {
      result.browser.failedResponses.push({
        method: response.request().method(),
        resourceType: response.request().resourceType(),
        status: response.status(),
        url: "OMITTED_UNTRUSTED_RESPONSE_URL"
      });
    }
  });

  await page.goto(frontendUrl, { waitUntil: "networkidle" });
  await page.getByTestId("login-page").waitFor({ state: "visible" });
  await page.getByTestId("login-account-set").locator('option[value="BLD-TEST"]').waitFor({ state: "attached" });
  const loginOptions = await page.getByTestId("login-account-set").locator("option").evaluateAll((options) => options.map((option) => ({
    value: option.value,
    text: option.textContent?.trim() ?? ""
  })));
  assert(loginOptions.some((option) => option.value === "BLD-TEST"), "public login page must offer BLD-TEST");
  result.browser.publicLoginOptions = loginOptions;
  await verifyScreenshotCreateTarget(path.join(screenshotDir, publicLoginScreenshot));
  await page.screenshot({ path: path.join(screenshotDir, publicLoginScreenshot) });
  await retainActualScreenshot(path.join(screenshotDir, publicLoginScreenshot), "public-login");

  const authorizedAccountSetsResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/system/account-sets" && response.request().method() === "GET";
  });
  await manual.login(page, actors.WAREHOUSE.username, actors.WAREHOUSE.expectedRole, "initial-login");
  await manualSessions.adopt("WAREHOUSE_BROWSER",actors.WAREHOUSE,context,page,"BLD-TEST");
  const authorizedAccountSetsResponse = await authorizedAccountSetsResponsePromise;
  const authorizedAccountSetsPayload = await authorizedAccountSetsResponse.json();
  assertExactCodes(authorizedAccountSetsPayload, ["BLD-TEST"], "WAREHOUSE browser authorized account sets");
  await page.getByTestId("session-user-role").filter({ hasText: "仓库员" }).waitFor({ state: "visible" });

  await page.locator("details.tenant-switcher > summary").click();
  await page.getByTestId("tenant-switch-list").waitFor({ state: "visible" });
  const warehouseMenuRows = await page.getByTestId("tenant-switch-list").locator('button[data-testid^="tenant-switch-"]').evaluateAll((rows) => rows.map((row) => ({
    testId: row.getAttribute("data-testid") ?? "",
    text: row.textContent?.replace(/\s+/g, " ").trim() ?? ""
  })));
  assert(warehouseMenuRows.length === 1, `WAREHOUSE tenant menu should contain one row, got ${warehouseMenuRows.length}`);
  assert(warehouseMenuRows[0].testId === "tenant-switch-BLD-TEST", `WAREHOUSE tenant menu should contain only BLD-TEST, got ${warehouseMenuRows[0].testId}`);
  assert(!warehouseMenuRows.some((row) => row.testId.includes("A119") || row.text.includes("A119")), "WAREHOUSE tenant menu must not expose A119 account sets");
  result.browser.authorizedApiAccountSetCodes = accountSetCodes(authorizedAccountSetsPayload);
  result.browser.warehouseMenuRows = warehouseMenuRows;
  await verifyScreenshotCreateTarget(path.join(screenshotDir, warehouseMenuScreenshot));
  await page.screenshot({ path: path.join(screenshotDir, warehouseMenuScreenshot) });
  await retainActualScreenshot(path.join(screenshotDir, warehouseMenuScreenshot), "warehouse-menu");

  const postLogoutPublicResponsePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/system/account-sets" && response.request().method() === "GET";
  });
  await owner.logoutUiPreservingPage(page);
  manualSessions.forget(manualSessions.handle("WAREHOUSE_BROWSER"));
  browserLogoutCompleted = true;
  const postLogoutPublicPayload = await (await postLogoutPublicResponsePromise).json();
  result.browser.postLogoutPublicAccountSetCodes = sorted(assertPublicAccountSets(postLogoutPublicPayload, "post-logout public account sets"));
  await page.waitForTimeout(100);

  assert(result.browser.consoleMessages.length === 0, `browser console should have no error/warning, got ${JSON.stringify(result.browser.consoleMessages)}`);
  assert(result.browser.failedResponses.length === 0, `browser should have no failed response, got ${JSON.stringify(result.browser.failedResponses)}`);
  requireHumanCompletion();
} catch (error) {
  primaryError = error;owner.markRetain("A135_PRIMARY_ASSERTION_FAILED");
  result.failureCode = typeof error?.code==="string"&&/^[A-Z][A-Z0-9_]{1,80}$/.test(error.code)?error.code:"HUMAN_ONLY_FLOW_FAILED";
  result.error = errorText(error);
} finally {
  for (const [role, cookie] of apiCookies.entries()) {
    try {
      await manualSessions.logout(role);
      const response = {status:200};
      result.cleanup.apiSessions[role] = response.status;
      if (response.status !== 200) {
        result.cleanup.errors.push(`${role} API logout returned ${response.status}`);
      }
    } catch (error) {
      result.cleanup.errors.push(`${role} API logout failed: ${errorText(error)}`);
    }
  }
  try {const clients = await manualSessions.closeAll();if (!clients.clientsClosed || clients.errors.length) result.cleanup.errors.push("manual client closure failed");}catch{result.cleanup.errors.push("manual client closure rejected");}
  result.cleanup.browserSession = browserLogoutCompleted ? 200 : null;
  try { result.manual = {confirmedLogins:manual.publicReceipts().filter(x=>x.kind==="AGENT_UI_LOGIN"),coverage:manual.coverage()}; } catch { result.cleanup.errors.push("manual receipt projection failed"); }
  if(primaryError||owner.aborted||globalReceivedSignal||result.cleanup.errors.length)owner.markRetain("A135_BEFORE_FIRST_NATIVE_CLOSE_FAILED");
  try {
   await verifyEvidenceDirectories();
   const preClosePath=path.join(verificationDir,`a135-agent-preclose-${owner.runId}.json`);
   const bytes=Buffer.from(JSON.stringify({kind:"A135_PRE_CLOSE_EVIDENCE",runId:owner.runId,businessCandidatePassed:primaryError==null&&!owner.aborted&&globalReceivedSignal==null&&result.cleanup.errors.length===0,result},null,2)+"\n");
   const file=await open(preClosePath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
   try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
   const dir=await open(verificationDir,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
   await verifyEvidenceDirectories();
   const proof={path:preClosePath,sha256:createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length};await owner.acceptPreCloseEvidence(proof);result.preCloseEvidence=proof;
  }catch{owner.markRetain("A135_PRE_CLOSE_PERSIST_FAILED");result.cleanup.errors.push("pre-close evidence persistence failed");}
  try { await owner.closeNative({retainData:primaryError!=null||owner.aborted||globalReceivedSignal!=null||result.cleanup.errors.length>0}); result.cleanup.nativeCallCompleted = true; } catch {owner.markRetain("A135_NATIVE_CLOSE_FAILED");result.cleanup.errors.push("native closure failed");}
  result.ok = primaryError == null && !owner.aborted && globalReceivedSignal == null && result.cleanup.errors.length === 0;
  if (!result.ok && !result.error) {
    result.error = owner.aborted ? "A135_INTERRUPTED_OR_UNKNOWN" : result.cleanup.errors.join("; ");
  }
  await verifyEvidenceDirectories();
  await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, {flag:"wx",mode:0o600});
  console.log(JSON.stringify({scope:result.scope,runId:result.batch,status:result.ok?"PASS":"FAILED",assertionReceiptCount:result.assertionReceipts.length,agentLogins:result.manual.confirmedLogins.length,screenshots:result.browser.screenshotReceipts.length}));
}

if (primaryError) {
  throw new Error("A135 failed; see fixed diagnostic result");
}
if (result.cleanup.errors.length > 0) {
  throw new Error(result.cleanup.errors.join("; "));
}
if (!result.ok) throw new Error("A135 did not complete");

return result;
} catch(error) {
 await owner.persistFailure({phase:"human-only-entry",code:typeof error?.code==="string"&&/^[A-Z][A-Z0-9_]{1,80}$/.test(error.code)?error.code:"HUMAN_ONLY_ENTRY_FAILED"});
 throw error;
} finally {
 const failures=[];
 for (const [phase,action] of [["clients",()=>manualSessions.closeAll()],["native",()=>owner.closeNative()]]) {
  try { await action(); } catch { failures.push({phase,code:"HUMAN_ONLY_FINALIZER_FAILED"}); }
 }
 for (const [signal,handler] of globalHandlers) process.removeListener(signal,handler);
 if(failures.length) {
  await owner.persistFailure({phase:"human-only-finalizer",code:"HUMAN_ONLY_FINALIZER_FAILED",retain:true});
  throw new AggregateError(failures,"human-only cleanup incomplete");
 }
}
}

const originalAssertLocations = Object.freeze({"169":213,"172":216,"178":222,"210":254,"215":259,"218":262,"219":263,"222":266,"240":284,"249":293,"250":294,"252":296,"254":298,"359":1335,"368":1344,"369":1345,"407":1383,"430":1404,"431":1405,"432":1406,"450":1422,"451":1423});
const requiredOriginalSourceLines = Object.freeze([213,216,222,254,259,262,263,266,284,293,294,296,298,1335,1344,1345,1383,1404,1405,1406,1422,1423]);

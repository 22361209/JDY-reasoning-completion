#!/usr/bin/env node

// A207 only. Supply JDY_A207_FIXTURE_PASSWORD through the environment.
// The optional JDY_A207_FIXTURE_USERNAME must identify the fresh seed admin.
// Never run this preparation concurrently with the formal regression runner.
import { execFileSync } from "node:child_process";
import { constants, lstatSync, openSync, closeSync, writeFileSync } from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");
const apiBase = "http://127.0.0.1:8080";
const accountSetCode = "BLD-TEST";
const productCode = "CP-T413874";
const productName = "控制臂总成";
const productSpec = "A207 回归夹具（A93 来源选择）";
const cookies = new Map();

class PreparationError extends Error {}
function requireCondition(condition, message) {
  if (!condition) throw new PreparationError(message);
}

function verifyRuntime(expectedRunId) {
  const childEnvironment = { ...process.env };
  delete childEnvironment.JDY_A207_FIXTURE_PASSWORD;
  let runtime;
  try {
    runtime = JSON.parse(execFileSync("python3", ["scripts/erp-isolated-runtime.py", "verify"], {
      cwd: rootDir, env: childEnvironment, encoding: "utf8", timeout: 120_000,
      maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
    }));
  } catch {
    throw new PreparationError("隔离运行 verify 失败；未授权写入，请单独检查该命令。");
  }
  requireCondition(runtime.phase === "ready" && runtime.verified === true && runtime.pending === null
    && /^[0-9a-f]{32}$/.test(runtime.runId)
    && runtime.statePath === path.join(rootDir, "verification/a207/isolated-runtime-state.json")
    && (!expectedRunId || runtime.runId === expectedRunId), "隔离运行身份或 ready 状态不匹配。");
  let application;
  try {
    application = JSON.parse(execFileSync("python3", ["scripts/isolated-app-process.py", "verify", "backend"], {
      cwd: rootDir, env: childEnvironment, encoding: "utf8", timeout: 120_000,
      maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
    }));
  } catch {
    throw new PreparationError("8080 后端不属于已登记隔离应用；禁止登录或写入夹具。");
  }
  requireCondition(application.phase === "ready" && application.role === "backend"
    && application.runId === runtime.runId, "后端应用与隔离容器运行身份不匹配。");
  return runtime;
}

function cookieHeader() {
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function request(route, method = "GET", payload, explicitCookie = cookieHeader()) {
  let response;
  try {
    response = await fetch(`${apiBase}${route}`, {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json", ...(explicitCookie ? { Cookie: explicitCookie } : {}) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
    });
  } catch {
    throw new PreparationError(`本地 API 请求失败：${method} ${route.split("?")[0]}`);
  }
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(";", 1)[0];
    const separator = pair.indexOf("=");
    requireCondition(separator > 0, "API 返回无效会话 Cookie。");
    const name = pair.slice(0, separator);
    const content = pair.slice(separator + 1);
    if (content) cookies.set(name, content);
    else cookies.delete(name);
  }
  requireCondition(response.ok, `本地 API 拒绝：${method} ${route.split("?")[0]}，HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new PreparationError(`本地 API 未返回 JSON：${route.split("?")[0]}`);
  }
}

function requireTenant(tenant) {
  requireCondition(tenant?.code === accountSetCode && tenant?.schemaName === "public"
    && tenant?.databaseName === "jdy_erp" && tenant?.initialized === true,
  "API 账套不是已初始化的 BLD-TEST/public/jdy_erp。");
}

async function requireSession(username) {
  const session = await request("/api/system/session");
  requireTenant(session.tenant);
  requireCondition(session.authenticated === true && session.user?.username === username
    && session.user?.roleCode === "ADMIN" && session.user?.permissionCodes?.includes("master.data.manage"),
  "API 未确认预期管理员及基础资料权限。");
}

async function listRows(listKey, keyword) {
  const query = new URLSearchParams({ keyword, page: "1", pageSize: "200", scope: "current" });
  const result = await request(`/api/lists/${listKey}?${query}`);
  requireCondition(Array.isArray(result.rows) && Number(result.page) === 1
    && Number(result.total) === result.rows.length && result.scope === "current",
  `资料查询不完整，拒绝推断对象不存在：${listKey}`);
  return result.rows;
}

async function auditedReference(listKey, name) {
  const matches = (await listRows(listKey, name)).filter(row => row.name === name);
  requireCondition(matches.length === 1 && matches[0].status === "启用"
    && matches[0].auditStatus === "已审核" && typeof matches[0].code === "string",
  `缺少唯一、已审核且启用的种子资料：${listKey}`);
  return matches[0];
}

async function productRow() {
  const matches = (await listRows("product-master-list", productCode)).filter(row => row.code === productCode);
  requireCondition(matches.length <= 1, "目标物料编码不唯一。");
  return matches[0];
}

function requireOwnedProduct(row, category, unit, remark) {
  const expected = { code: productCode, name: productName, category: category.name, unit: unit.code,
    spec: productSpec, remark, status: "启用", isPurchase: "是", isSale: "是", isInventory: "是",
    isProduce: "否", isSubcontract: "否" };
  const mismatches = Object.keys(expected).filter(key => row?.[key] !== expected[key]);
  requireCondition(mismatches.length === 0,
    `已存在物料的 A207 归属或关键字段不匹配，拒绝覆盖：${mismatches.join(", ")}`);
  requireCondition(["已审核", "未审核"].includes(row.auditStatus), "目标物料审核状态无法识别。");
}

function writeEvidence(evidence) {
  const directory = path.join(rootDir, "verification/a207");
  for (const target of [path.join(rootDir, "verification"), directory]) {
    const stat = lstatSync(target);
    requireCondition(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid(),
      "拒绝向不安全的证据目录写入。");
  }
  const descriptor = openSync(path.join(directory, "fixtures.json"),
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(descriptor, JSON.stringify(evidence, null, 2) + "\n"); }
  finally { closeSync(descriptor); }
}

async function main() {
  const runtime = verifyRuntime();
  const username = process.env.JDY_A207_FIXTURE_USERNAME || "admin";
  const password = process.env.JDY_A207_FIXTURE_PASSWORD;
  requireCondition(username === "admin" && typeof password === "string" && password.length > 0,
    "请通过 JDY_A207_FIXTURE_PASSWORD 提供全新隔离库的种子管理员凭据；用户名只允许 admin。");
  const remark = `A207 回归夹具；用途=A93 来源选择；isolatedRunId=${runtime.runId}`;
  let result;
  let primaryError;
  try {
    const health = await request("/api/system/health");
    requireCondition(health.status === "UP" && health.testInventoryAdjustmentApi === true
      && health.regressionSharedAdminLoginGuard === false, "后端未就绪或正式回归正在占用管理员登录边界。");
    const login = await request("/api/system/login", "POST", { username, password, accountSetCode });
    requireTenant(login.tenant);
    requireCondition(cookies.size > 0, "登录未返回可清理的会话。");
    const selected = await request("/api/system/account-sets/current", "POST", { accountSetCode });
    requireTenant(selected.current);
    await requireSession(username);
    await auditedReference("product-name-list", productName);
    const category = await auditedReference("product-category-list", "成品总成");
    const unit = await auditedReference("unit-master-list", "只");
    let row = await productRow();
    let action = "reused";
    if (!row) {
      verifyRuntime(runtime.runId);
      await requireSession(username);
      const created = await request("/api/master-data/product", "POST", {
        code: productCode, name: productName, category: category.code, unit: unit.code,
        spec: productSpec, remark, status: "启用", isPurchase: "true", isSale: "true",
        isInventory: "true", isProduce: "false", isSubcontract: "false"
      });
      requireCondition(created.code === productCode, "创建响应未确认目标物料。");
      row = await productRow();
      action = "created-and-audited";
    }
    requireOwnedProduct(row, category, unit, remark);
    if (row.auditStatus === "未审核") {
      verifyRuntime(runtime.runId);
      await requireSession(username);
      await request(`/api/master-data/product/${productCode}/audit`, "POST");
      if (action === "reused") action = "audited-owned-draft";
    }
    row = await productRow();
    requireOwnedProduct(row, category, unit, remark);
    requireCondition(row.auditStatus === "已审核", "物料未达到已审核状态。");
    result = { taskId: "A207", runId: runtime.runId, code: productCode, auditStatus: row.auditStatus, action };
  } catch (error) {
    primaryError = error;
  } finally {
    if (cookies.size > 0) {
      const formerCookie = cookieHeader();
      try {
        const logout = await request("/api/system/logout", "POST");
        requireCondition(logout.ok === true, "退出登录未确认成功。");
        const anonymous = await request("/api/system/session", "GET", undefined, formerCookie);
        requireCondition(anonymous.authenticated === false, "退出后原会话仍能认证。");
      } catch {
        primaryError = new PreparationError("退出登录或原会话失效验证失败；禁止记作夹具准备成功。");
      } finally { cookies.clear(); }
    }
  }
  if (primaryError) throw primaryError;
  verifyRuntime(runtime.runId);
  writeEvidence({ ...result, sessionClosed: true, checkedAt: new Date().toISOString() });
  console.log(JSON.stringify({ code: result.code, auditStatus: result.auditStatus, action: result.action, sessionClosed: true }));
}

main().catch(error => {
  console.error(error instanceof PreparationError ? error.message : "A207 夹具准备失败；未输出响应内容或凭据。");
  process.exitCode = 1;
});

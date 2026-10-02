import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { encodePassword } from "./password-hash.mjs";

const PG = "jdy-erp-postgres";
const REDIS = "jdy-erp-redis";
const DATABASE = /^jdy_a208_fresh_[a-f0-9]{12}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MONETARY_REPORTS = ["sales-detail", "sales-summary", "sales-order-tracking", "receivable-detail", "receivable-summary", "payable-detail", "payable-summary"];
export const A208_SQL_BATCH_MAX_BYTES = 24 * 1024;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const sql = value => value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`;
const identifier = value => {
  assert.match(value, /^[a-z][a-z0-9_]{0,62}$/);
  return `"${value}"`;
};
const jsonArrayText = values => `[${values.map(value => JSON.stringify(value)).join(", ")}]`;
function tenantScope(namespace, database, schema, accountId) {
  if (schema === "public") return accountId;
  // java.util.UUID.nameUUIDFromBytes used by TenantDataScopeService.
  const bytes = createHash("md5").update(`${namespace}:${database}:${schema}`).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const columns = pairs => pairs.map(([title, key]) => ({ key, title }));
const cents = value => {
  assert.match(String(value), /^-?\d+(?:\.\d{1,2})?$/);
  const negative = String(value).startsWith("-");
  const [whole, fraction = ""] = String(value).replace(/^-/, "").split(".");
  return (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))) * (negative ? -1n : 1n);
};
const decimal = value => `${value < 0n ? "-" : ""}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, "0")}`;
const sum = (rows, key) => decimal(rows.reduce((total, row) => total + cents(row[key] ?? "0"), 0n));

const salesColumns = columns([["日期", "billDate"], ["单号", "billNo"], ["类型", "documentType"], ["客户编码", "customerCode"], ["客户", "customerName"], ["商品编码", "productCode"], ["商品", "productName"], ["规格", "specification"], ["仓库编码", "warehouseCode"], ["仓库", "warehouseName"], ["单位", "unit"], ["数量", "qty"], ["单价", "unitPrice"], ["金额", "amount"], ["税额", "taxAmount"], ["含税金额", "priceTaxTotal"], ["币种", "currency"]]);
const summaryColumns = columns([["汇总维度", "dimension"], ["客户编码", "customerCode"], ["客户", "customerName"], ["商品编码", "productCode"], ["商品", "productName"], ["规格", "specification"], ["单位", "unit"], ["数量", "qty"], ["金额", "amount"], ["税额", "taxAmount"], ["含税金额", "priceTaxTotal"], ["币种", "currency"]]);
const trackingColumns = columns([["订单日期", "billDate"], ["订单号", "billNo"], ["行号", "lineNo"], ["客户编码", "customerCode"], ["客户", "customerName"], ["商品编码", "productCode"], ["商品", "productName"], ["规格", "specification"], ["单位", "unit"], ["币种", "currency"], ["订单数量", "orderQty"], ["发货通知数量(N)", "noticeQty"], ["直接出库数量(D)", "directOutQty"], ["已执行数量(N+D)", "executedQty"], ["已出库数量(O)", "shippedQty"], ["已退货数量(R)", "returnedQty"], ["净交付数量(O-R)", "netDeliveredQty"], ["未执行数量", "unexecutedQty"], ["已执行未出库数量", "executedUnshippedQty"], ["预计交期", "planDeliveryDate"], ["剩余发货天数", "remainingDeliveryDays"], ["执行状态", "executionStatus"], ["出库状态", "shipmentStatus"], ["一致性状态", "consistencyStatus"], ["冗余计数对账", "counterReconciliation"]]);
const detailFinanceColumns = columns([["事件日期", "businessDate"], ["事件类型", "eventType"], ["单号", "billNo"], ["来源单号", "sourceBillNo"], ["往来单位编码", "partyCode"], ["往来单位", "partyName"], ["币种", "currency"], ["来源状态", "sourceStatus"], ["发生金额", "occurrenceAmount"], ["核销金额", "settledAmount"]]);
const summaryFinanceColumns = columns([["往来单位编码", "partyCode"], ["往来单位", "partyName"], ["币种", "currency"], ["期初余额", "openingBalance"], ["本期发生", "occurrenceAmount"], ["本期核销", "settledAmount"]]);

/** Pure input plan: no response values or database aggregates enter the oracle. */
export function planA208Facts({ runId, phase, date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }) }) {
  assert.match(runId, /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/);
  assert(["fault", "formal"].includes(phase));
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  const tag = sha256(`${runId}:${phase}`).slice(0, 16);
  const prefix = `A208-${tag}`;
  const scopes = {};
  for (const [scope, marker, offset] of [["public", "PUB", 100], ["tenant", "TEN", 700]]) {
    scopes[scope] = {
      marker,
      warehouse: { code: `${prefix}-${marker}-W`, name: `${prefix}-${marker}-仓库` },
      workshop: { code: `${prefix}-${marker}-D`, name: `${prefix}-${marker}-车间` },
      finishedProduct: { code: `${prefix}-${marker}-FG`, name: `${prefix}-${marker}-成品`, spec: `A208 ${marker} finished`, unit: "只" },
      parties: Array.from({ length: 21 }, (_, index) => {
        const n = String(index + 1).padStart(2, "0");
        return {
          customer: { code: `${prefix}-${marker}-C${n}`, name: `${prefix}-${marker}-客户${n}` },
          supplier: { code: `${prefix}-${marker}-S${n}`, name: `${prefix}-${marker}-供应商${n}` },
          product: { code: `${prefix}-${marker}-P${n}`, name: `${prefix}-${marker}-物料`, spec: `A208 ${marker} ${n}`, unit: "只" },
          amounts: Object.fromEntries(["CNY", "USD"].map((currency, currencyIndex) => {
            const amount = BigInt(offset + currencyIndex * 200 + index + 1) * 100n;
            const tax = amount * 13n / 100n;
            return [currency, { amount: decimal(amount), taxAmount: decimal(tax), priceTaxTotal: decimal(amount + tax), payableAmount: decimal(amount + 3000n), qty: "1", orderQty: "3" }];
          }))
        };
      })
    };
  }
  return { runId, phase, tag, prefix, query: { dateFrom: date, dateTo: date, keyword: prefix }, scopes };
}

/** Build expectations from planned inputs plus captured master/document identities. */
export function buildA208Oracle(plan) {
  const oracle = {};
  for (const [scope, facts] of Object.entries(plan.scopes)) {
    oracle[scope] = Object.fromEntries(MONETARY_REPORTS.map(key => [key, {}]));
    for (const currency of ["CNY", "USD"]) {
      const rows = Object.fromEntries(MONETARY_REPORTS.map(key => [key, []]));
      for (const item of facts.parties) {
        const input = item.amounts[currency];
        const ids = item.documents[currency];
        const shared = { customerId: item.customer.id, customerCode: item.customer.code, customerName: item.customer.name, productId: item.product.id, productCode: item.product.code, productName: item.product.name, specification: item.product.spec, unit: item.product.unit, warehouseId: facts.warehouse.id, warehouseCode: facts.warehouse.code, warehouseName: facts.warehouse.name, currency };
        const monetary = { amount: input.amount, taxAmount: input.taxAmount, priceTaxTotal: input.priceTaxTotal };
        rows["sales-detail"].push({ ...shared, ...monetary, rowKey: `SALES_OUT:${ids.outLine}`, billDate: plan.query.dateFrom, billNo: ids.outNo, lineNo: 1, documentType: "SALES_OUT", sourceTarget: "salesOut", sourceBillNo: ids.outNo, qty: input.qty, unitPrice: input.amount });
        rows["sales-summary"].push({ rowKey: jsonArrayText(["CUSTOMER", item.customer.id, currency]), dimension: "CUSTOMER", customerId: item.customer.id, customerCode: item.customer.code, customerName: item.customer.name, productId: null, productCode: null, productName: null, specification: null, unit: null, qty: null, currency, ...monetary });
        rows["sales-order-tracking"].push({ ...shared, rowKey: `SALES_ORDER:${ids.orderLine}`, billDate: plan.query.dateFrom, billNo: ids.orderNo, lineNo: 1, sourceTarget: "salesOrder", sourceBillNo: ids.orderNo, planDeliveryDate: null, remainingDeliveryDays: null, orderQty: "3", noticeQty: "0", shippedQty: "1", directOutQty: "1", returnedQty: "0", legacyShippedCounter: "1", executedQty: "1", netDeliveredQty: "1", unexecutedQty: "2", executedUnshippedQty: "0", consistencyStatus: "CONSISTENT", executionStatus: "PARTIALLY_EXECUTED", shipmentStatus: "PARTIALLY_SHIPPED", counterReconciliation: "MATCHED" });
        for (const [kind, party, amount, event, billId, billNo, sourceBillNo] of [["receivable", item.customer, input.priceTaxTotal, "AR_FACT", ids.receivable, ids.receivableNo, ids.outNo], ["payable", item.supplier, input.payableAmount, "AP_FACT", ids.payable, ids.payableNo, ids.purchaseNo]]) {
          const extra = kind === "receivable" ? { returnOffsetAmount: "0", pendingRefundAmount: "0" } : {};
          const partyFields = { partyId: party.id, partyCode: party.code, partyName: party.name, currency };
          rows[`${kind}-detail`].push({ ...partyFields, eventKey: `${event}:${billId}`, businessDate: plan.query.dateFrom, eventType: event, billNo, sourceBillNo, sourceStatus: "OPEN", occurrenceAmount: amount, settledAmount: "0", balanceDelta: amount, ...extra });
          rows[`${kind}-summary`].push({ ...partyFields, rowKey: `${party.id}:${currency}`, openingBalance: "0", occurrenceAmount: amount, settledAmount: "0", periodNetAmount: amount, closingBalance: amount, ...extra });
        }
      }
      for (const key of MONETARY_REPORTS) {
        let csvColumns;
        let totals = [];
        if (key === "sales-order-tracking") csvColumns = trackingColumns;
        else if (key.startsWith("sales-")) {
          csvColumns = key === "sales-detail" ? salesColumns : summaryColumns;
          totals = [{ ...(key === "sales-summary" ? { dimension: "CUSTOMER" } : {}), currency, ...Object.fromEntries(["amount", "taxAmount", "priceTaxTotal"].map(field => [field, sum(rows[key], field)])) }];
        } else {
          const isSummary = key.endsWith("summary");
          const isReceivable = key.startsWith("receivable");
          const extra = isReceivable ? columns([["退货冲减", "returnOffsetAmount"], ["待退款金额", "pendingRefundAmount"]]) : [];
          csvColumns = [...(isSummary ? summaryFinanceColumns : detailFinanceColumns), ...extra, ...columns(isSummary ? [["期间净额", "periodNetAmount"], ["期末余额", "closingBalance"]] : [["余额变动", "balanceDelta"]])];
          const fields = isSummary ? ["openingBalance", "occurrenceAmount", "settledAmount", "periodNetAmount", "closingBalance"] : ["occurrenceAmount", "settledAmount", "balanceDelta"];
          if (isReceivable) fields.push("returnOffsetAmount", "pendingRefundAmount");
          totals = [{ currency, ...Object.fromEntries(fields.map(field => [field, sum(rows[key], field)])) }];
        }
        oracle[scope][key][currency] = { rows: rows[key], total: rows[key].length, totals, csvColumns };
      }
    }
  }
  return oracle;
}

export function parseA208NumberingRegistry(source) {
  const block = source.match(/RULE_REGISTRY = List\.of\(([\s\S]*?)\n    \);/);
  assert(block, "current numbering registry is not a literal supported registry");
  const registry = [...block[1].matchAll(/new NumberingRule\("([A-Za-z]+)", "([A-Z]+)", "([a-z_]+)", "([^"\n]+)"\)/g)].map(([, documentType, prefix, table, label]) => ({ documentType, prefix, table, label }));
  assert(registry.length > 0 && registry.length === new Set(registry.map(row => row.documentType)).size);
  assert.equal(registry.length, (block[1].match(/new NumberingRule\(/g) ?? []).length);
  return registry;
}

/** Keep each psql -c argument bounded; statement order and transaction boundaries remain explicit. */
export function batchA208SqlStatements(statements, maximumBytes = A208_SQL_BATCH_MAX_BYTES) {
  assert(Array.isArray(statements), "A208 SQL statements must be an array");
  const prefix = "BEGIN;\n";
  const suffix = "\nCOMMIT;";
  const wrapperBytes = Buffer.byteLength(prefix + suffix, "utf8");
  assert(Number.isSafeInteger(maximumBytes) && maximumBytes > wrapperBytes && maximumBytes <= A208_SQL_BATCH_MAX_BYTES, "A208 SQL batch limit is outside its fixed boundary");
  const batches = [];
  let pending = [];
  let pendingBytes = wrapperBytes;
  for (const statement of statements) {
    assert(typeof statement === "string" && statement.trim().endsWith(";"), "A208 SQL batch requires complete statements");
    const bytes = Buffer.byteLength(statement, "utf8");
    assert(bytes + wrapperBytes <= maximumBytes, `A208 SQL statement exceeds batch limit (sqlBytes=${bytes}, maximumBytes=${maximumBytes})`);
    if (pending.length && pendingBytes + 1 + bytes > maximumBytes) {
      batches.push(prefix + pending.join("\n") + suffix);
      pending = [];
      pendingBytes = wrapperBytes;
    }
    pendingBytes += bytes + (pending.length ? 1 : 0);
    pending.push(statement);
  }
  if (pending.length) batches.push(prefix + pending.join("\n") + suffix);
  return batches;
}

function writeFixtureStatements(db, statements) {
  // Build every batch before writing so a single oversized statement cannot cause a partial write.
  for (const transaction of batchA208SqlStatements(statements)) db(transaction);
}

function postgres(database, statement) {
  assert(database === "postgres" || DATABASE.test(database), "database outside exact A208 boundary");
  try {
    return execFileSync("docker", ["exec", PG, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "jdy", "-d", database, "-tAq", "-c", statement], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (failure) {
    const code = typeof failure?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(failure.code) ? failure.code : null;
    const status = Number.isSafeInteger(failure?.status) ? failure.status : null;
    const rawFailureText = [failure?.message, failure?.stderr].map(value => Buffer.isBuffer(value) ? value.subarray(0, 16_384).toString("utf8") : typeof value === "string" ? value.slice(0, 16_384) : "").join("\n");
    const metadata = { code, status, sqlBytes: Buffer.byteLength(statement, "utf8"), argvLimitHit: code === "E2BIG" || /argument (?:list )?too long|\bE2BIG\b/i.test(rawFailureText) };
    const error = new Error(`A208 owned database operation failed (${JSON.stringify(metadata)}); SQL and process output withheld`);
    error.a208PostgresFailure = metadata;
    throw error;
  }
}
function redis(...args) {
  try {
    return execFileSync("docker", ["exec", REDIS, "redis-cli", "-n", "0", "--raw", ...args], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch { throw new Error("A208 owned Redis operation failed; output withheld"); }
}
function redisKeys(prefix) {
  const keys = redis("--scan", "--pattern", `${prefix}*`).split(/\r?\n/).filter(Boolean);
  assert(keys.every(key => key.startsWith(prefix)), "Redis scan escaped exact A208 namespace");
  return keys.sort();
}
function databaseIdentity(database) {
  const raw = postgres("postgres", `SELECT row_to_json(d) FROM (SELECT oid::text AS oid, datname AS name, pg_get_userbyid(datdba) AS owner, shobj_description(oid,'pg_database') AS comment FROM pg_database WHERE datname=${sql(database)}) d`);
  return raw ? JSON.parse(raw) : null;
}

function dropOwnedDatabase(database) {
  assert(DATABASE.test(database));
  try {
    execFileSync("docker", ["exec", PG, "dropdb", "-U", "jdy", "--if-exists", "--force", database], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch { throw new Error("A208 owned database deletion failed; process output withheld"); }
}

function fixtureFailure(errors, message, evidence) {
  const error = errors.length === 1 ? errors[0] : new AggregateError(errors, message);
  error.a208FixtureEvidence = { ...evidence, failures: errors.map(failure => ({ name: failure.name, message: failure.message })) };
  return error;
}

/** Before a resource is returned, only a captured OID and its unchanged owner/name authorize deletion. */
function rollbackFixtureCreation({ database, created, ownerMarker, redisPrefix }) {
  const errors = [];
  const cleanup = { database: null, redis: null, sessions: null, processes: 0, residue: null, ownershipProven: false, databaseDeletionAttempted: false, observedDatabaseIdentity: null };
  try {
    const observed = databaseIdentity(database);
    cleanup.observedDatabaseIdentity = observed;
    cleanup.database = observed ? 1 : 0;
    if (observed) {
      assert(created, "A208 creation failed before database identity capture; database retained without deletion authority");
      assert.equal(observed.oid, created.oid, "A208 database identity drift during creation rollback");
      assert.equal(observed.name, database, "A208 database name drift during creation rollback");
      assert.equal(observed.owner, created.owner, "A208 database owner drift during creation rollback");
      assert(observed.comment === null || observed.comment === ownerMarker, "A208 database comment drift during creation rollback");
      cleanup.ownershipProven = true;
      cleanup.databaseDeletionAttempted = true;
      cleanup.database = null;
      cleanup.observedDatabaseIdentity = null;
      try { dropOwnedDatabase(database); } catch (error) { errors.push(error); }
      cleanup.observedDatabaseIdentity = databaseIdentity(database);
      cleanup.database = cleanup.observedDatabaseIdentity ? 1 : 0;
      assert.equal(cleanup.database, 0, "A208 creation rollback left the owned database");
    }
  } catch (error) { errors.push(error); }
  // No backend or fixture request has run, so creation recovery has no reason to delete Redis keys.
  try { cleanup.redis = redisKeys(redisPrefix).length; } catch (error) { errors.push(error); }
  cleanup.sessions = cleanup.database === 0 ? 0 : null;
  cleanup.residue = cleanup.database === null || cleanup.redis === null ? null : cleanup.database + cleanup.redis;
  cleanup.ok = errors.length === 0 && cleanup.residue === 0;
  return { cleanup, errors };
}

export function assertA208FixtureRequest(pathname, method) {
  assert(typeof pathname === "string" && pathname.startsWith("/api/") && !/[\\#]/.test(pathname));
  const url = new URL(pathname, "http://127.0.0.1");
  assert.equal(`${url.pathname}${url.search}`, pathname, "non-canonical fixture request path");
  const route = url.pathname;
  const readAllowed = new Set(["/api/system/health", "/api/system/session", "/api/reports/material-scrap-summary"]);
  const writeAllowed = new Set(["/api/system/account-sets", "/api/system/account-sets/current", "/api/system/account-sets/current/initialize", "/api/system/roles", "/api/system/logout", "/api/production/material-scraps/draft"]);
  const master = /^\/api\/master-data\/(?:product|productName|productCategory|unit|customer|supplier|warehouse|productionDepartment)(?:\/[A-Za-z0-9_-]{1,80}\/audit)?$/;
  const scrap = /^\/api\/production\/material-scraps\/[A-Za-z0-9_-]{1,80}\/(?:audit|reverse)$/;
  assert((method === "GET" && readAllowed.has(route)) || (method === "POST" && !url.search && (writeAllowed.has(route) || master.test(route) || scrap.test(route))), "request outside fixed A208 fixture route/method boundary");
}

/** root owns the proven random port, process tree and seed login. This helper never starts a process. */
export async function prepareA208Fixture({ rootDir, runId, phase, sourceIdentity }) {
  assert(path.isAbsolute(rootDir));
  assert(sourceIdentity && /^[a-f0-9]{64}$/.test(sourceIdentity.backendFingerprint));
  const plan = planA208Facts({ runId, phase });
  const token = randomBytes(6).toString("hex");
  const database = `jdy_a208_fresh_${token}`;
  const ownerMarker = `A208:${runId}:${phase}:${token}`;
  const redisPrefix = `jdy:a208:${token}:`;
  const redisNamespace = `${redisPrefix}session`;
  const passwordResetPrefix = `${redisPrefix}{password-reset}`;
  assert.equal(databaseIdentity(database), null, "A208 database already exists; refusing adoption");
  assert.deepEqual(redisKeys(redisPrefix), [], "A208 Redis namespace already exists; refusing adoption");
  let created = null;
  try {
    try {
      execFileSync("docker", ["exec", PG, "createdb", "-U", "jdy", "-O", "jdy", database], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch { throw new Error("A208 create-only database creation failed; no ownership claimed"); }
    const observed = databaseIdentity(database);
    assert(observed && /^\d+$/.test(observed.oid) && observed.name === database && observed.owner === "jdy" && observed.comment === null, "new A208 database identity could not be captured");
    created = { ...observed };
    postgres("postgres", `COMMENT ON DATABASE ${identifier(database)} IS ${sql(ownerMarker)}`);
    assert.deepEqual(databaseIdentity(database), { ...created, comment: ownerMarker }, "A208 database identity drift after ownership marker");
  } catch (error) {
    const rollback = rollbackFixtureCreation({ database, created, ownerMarker, redisPrefix });
    throw fixtureFailure([error, ...rollback.errors], "A208 fixture preparation and owned-resource rollback failed", {
      runId, phase, stage: "prepare", database, databaseOid: created?.oid ?? null, ownerMarker, redisPrefix,
      cleanup: rollback.cleanup
    });
  }
  const ownership = { ...created, comment: ownerMarker };
  let baseUrl = null;
  let bootstrapCookie = null;
  let seeded = false;
  let closed = false;
  let fixture = null;
  let inputHash = null;
  let cleanupResult = null;
  let cleanupFailure = null;
  let databaseRemoved = false;
  const authSessions = [];
  const assertOwned = () => assert.deepEqual(databaseIdentity(database), ownership, "A208 database identity drift; refusing access or cleanup");
  const db = statement => { assertOwned(); return postgres(database, statement); };
  const api = async (pathname, method = "GET", body) => {
    assert(baseUrl);
    assertA208FixtureRequest(pathname, method);
    const response = await fetch(`${baseUrl}${pathname}`, { method, redirect: "error", headers: { Cookie: bootstrapCookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000) });
    assert(response.ok, `A208 API ${method} ${pathname.split("?")[0]} failed (${response.status})`);
    return response.json();
  };
  const closeBootstrap = async () => {
    if (!bootstrapCookie) return;
    await api("/api/system/logout", "POST");
    const session = await api("/api/system/session");
    assert.equal(session.authenticated, false, "A208 bootstrap session remained authenticated");
    authSessions.push({ purpose: "bootstrap", cookieSha256: sha256(bootstrapCookie), authenticatedAfterLogout: false });
    bootstrapCookie = null;
  };
  const resource = {
    database, ownership: { ...ownership, redisPrefix },
    backendEnv: {
      JDY_DB_URL: `jdbc:postgresql://127.0.0.1:5432/${database}`, JDY_DB_USERNAME: "jdy", JDY_DB_PASSWORD: "jdy_dev",
      JDY_DB_POOL_MINIMUM_IDLE: "0", JDY_DB_POOL_MAXIMUM_SIZE: "4", JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: "6379",
      SPRING_SESSION_REDIS_NAMESPACE: redisNamespace, JDY_PASSWORD_RESET_REDIS_KEY_PREFIX: passwordResetPrefix,
      JDY_TEST_INVENTORY_ADJUSTMENT_API_ENABLED: "false", JDY_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS: "",
      JDY_DEV_BUILD_FINGERPRINT: sourceIdentity.backendFingerprint,
      JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS: "3600000", JDY_MASTER_DATA_IMPORT_CLEANUP_INITIAL_DELAY_MS: "3600000"
    },
    async seed({ baseUrl: target, adminCookie }) {
      assert(!seeded && !closed && baseUrl === null, "A208 seed is create-only and single-use");
      const url = new URL(target);
      assert(url.origin === target && url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port && !["8080", "5173"].includes(url.port), "A208 seed requires the proven isolated loopback backend");
      assert(typeof adminCookie === "string" && /^(?:JSESSIONID|SESSION)=[^;\s]+$/.test(adminCookie));
      baseUrl = target;
      bootstrapCookie = adminCookie;
      assertOwned();
      let seedFailure = null;
      try {
        const health = await api("/api/system/health");
        assert.equal(health.status, "UP");
        assert.equal(health.testInventoryAdjustmentApi, false);
        assert.equal(health.devBuildFingerprint, sourceIdentity.backendFingerprint);
        const session = await api("/api/system/session");
        assert.equal(session.authenticated, true);
        assert.equal(session.user.username, "admin");
        assert.equal(session.tenant.code, "BLD-TEST");
        assert.equal(session.tenant.schemaName, "public");
        assert.equal(session.tenant.databaseName, database);
        fixture = await seedFacts({ plan, database, token, api, db, rootDir, sourceIdentity });
        inputHash = sha256(JSON.stringify(plan));
        fixture.evidence = { runId, phase, database, databaseOid: ownership.oid, ownership: ownerMarker, inputSha256: inputHash, oracleSha256: sha256(JSON.stringify(fixture.oracle)), schemaNames: Object.values(fixture.accounts).map(account => account.schema), sourceIdentity, inventoryAdjustmentApi: false, forbiddenInventoryAdjustmentRequests: 0 };
        seeded = true;
        return fixture;
      } catch (error) {
        seedFailure = error;
        throw error;
      } finally {
        try { await closeBootstrap(); }
        catch (error) {
          throw fixtureFailure([...(seedFailure ? [seedFailure] : []), error], "A208 fixture seed and bootstrap logout failed", {
            runId, phase, stage: "seed", database, databaseOid: ownership.oid, ownerMarker, redisPrefix,
            seeded, bootstrapLogoutVerified: false
          });
        }
      }
    },
    evidence() { return { runId, phase, database, databaseOid: ownership.oid, ownerMarker, redisPrefix, seeded, inputSha256: inputHash, bootstrapSessions: [...authSessions], closed, cleanup: cleanupResult }; },
    async cleanup({ backendStopped } = {}) {
      assert.equal(backendStopped, true, "A208 cleanup requires proven backend process termination");
      if (closed) {
        if (cleanupFailure) throw cleanupFailure;
        return cleanupResult;
      }
      const errors = cleanupFailure ? [cleanupFailure] : [];
      const result = { database: databaseRemoved ? 0 : 1, redis: null, sessions: databaseRemoved ? 0 : null, processes: 0, residue: null, deletedOwnedRedisKeys: 0, databaseOid: ownership.oid, sessionsBeforeCleanup: cleanupResult?.sessionsBeforeCleanup ?? null, explicitSessionClosureVerified: cleanupResult?.explicitSessionClosureVerified ?? false, ok: false };
      const failed = () => fixtureFailure(errors, "A208 fixture cleanup or explicit session closure failed", {
        runId, phase, stage: "cleanup", database, databaseOid: ownership.oid, ownerMarker, redisPrefix, cleanup: result
      });
      if (!databaseRemoved) {
        try {
          assertOwned();
          const activeConnections = Number(postgres("postgres", `SELECT count(*) FROM pg_stat_activity WHERE datname=${sql(database)}`));
          assert.equal(activeConnections, 0, "A208 backend still holds database connections");
        } catch (error) {
          errors.push(error);
          cleanupResult = result;
          throw failed();
        }
        // A failed logout remains an acceptance failure, but must not prevent releasing this whole owned database.
        try {
          const sessionTables = postgres(database, "SELECT to_regclass('public.sys_session_account_scope') IS NOT NULL");
          assert(["t", "f"].includes(sessionTables), "A208 session table presence could not be established");
          const remaining = sessionTables === "t"
            ? Number(db("SELECT (SELECT count(*) FROM sys_user WHERE active_session_token IS NOT NULL) + (SELECT count(*) FROM sys_session_account_scope)"))
            : 0;
          assert(Number.isSafeInteger(remaining) && remaining >= 0, "A208 session count could not be established");
          result.sessionsBeforeCleanup = remaining;
          result.sessions = remaining;
          assert.equal(remaining, 0, "A208 sessions were not explicitly closed before cleanup");
          result.explicitSessionClosureVerified = true;
        } catch (error) { errors.push(error); }
      }
      // Each cleanup component is attempted independently; only the exclusively new prefix is deletable.
      try {
        const ownedKeys = redisKeys(redisPrefix);
        for (const key of ownedKeys) {
          try { redis("DEL", key); result.deletedOwnedRedisKeys += 1; }
          catch (error) { errors.push(error); }
        }
      } catch (error) { errors.push(error); }
      try {
        result.redis = redisKeys(redisPrefix).length;
        assert.equal(result.redis, 0, "A208 Redis cleanup left residue");
      } catch (error) { errors.push(error); }
      if (!databaseRemoved) {
        let deletionAuthorized = false;
        try {
          assertOwned();
          deletionAuthorized = true;
        } catch (error) { errors.push(error); }
        if (deletionAuthorized) {
          result.database = null;
          try { dropOwnedDatabase(database); } catch (error) { errors.push(error); }
          try {
            const remaining = databaseIdentity(database);
            result.database = remaining ? 1 : 0;
            assert.equal(remaining, null, "A208 database cleanup left residue");
            databaseRemoved = true;
            result.sessions = 0;
          } catch (error) { errors.push(error); }
        }
      }
      result.residue = result.database === null || result.redis === null ? null : result.database + result.redis + (result.sessions ?? 0);
      result.ok = errors.length === 0 && result.residue === 0 && result.explicitSessionClosureVerified;
      closed = result.database === 0 && result.redis === 0;
      cleanupResult = result;
      if (errors.length) {
        cleanupFailure = failed();
        throw cleanupFailure;
      }
      return result;
    }
  };
  return resource;
}

function insert(schema, table, values) {
  return `INSERT INTO ${identifier(schema)}.${identifier(table)} (${Object.keys(values).map(identifier).join(",")}) VALUES (${Object.values(values).map(sql).join(",")});`;
}

async function seedFacts({ plan, database, token, api, db, rootDir, sourceIdentity }) {
  const tenantCode = `A208-${token.toUpperCase()}`;
  const tenantSchema = `tenant_a208_${token}`;
  const tenantResult = await api("/api/system/account-sets", "POST", {
    code: tenantCode, name: `${plan.prefix}-隔离账套`, schemaName: tenantSchema,
    attachmentPrefix: `a208/${token}`, redisKeyPrefix: `jdy:a208:${token}:tenant`,
    accountingPeriod: plan.query.dateFrom.slice(0, 7), businessPeriod: plan.query.dateFrom.slice(0, 7)
  });
  assert.equal(tenantResult.accountSet?.schemaName, tenantSchema);
  assert.equal(tenantResult.accountSet?.databaseName, database);
  await api("/api/system/account-sets/current", "POST", { accountSetCode: tenantCode });
  await api("/api/system/account-sets/current/initialize", "POST", { clearBusinessData: false });
  const publicAccount = JSON.parse(db("SELECT row_to_json(a) FROM (SELECT id::text,code,schema_name AS schema,database_name AS database FROM sys_account_set WHERE code='BLD-TEST') a"));
  assert.equal(publicAccount.database, database);
  const accounts = {
    public: { id: publicAccount.id, code: "BLD-TEST", schema: "public" },
    tenant: { id: tenantResult.accountSet.id, code: tenantCode, schema: tenantSchema }
  };
  for (const account of Object.values(accounts)) {
    assert.match(account.id, UUID);
    account.inventoryScopeId = tenantScope("inventory", database, account.schema, account.id);
    account.numberingScopeId = tenantScope("numbering", database, account.schema, account.id);
  }
  const createMaster = async (type, input) => {
    const created = await api(`/api/master-data/${type}`, "POST", { status: "启用", ...input });
    assert.equal(created.code, input.code);
    assert.match(created.id, UUID);
    await api(`/api/master-data/${type}/${encodeURIComponent(input.code)}/audit`, "POST");
    return { ...input, id: created.id };
  };
  for (const [scope, account] of Object.entries(accounts)) {
    await api("/api/system/account-sets/current", "POST", { accountSetCode: account.code });
    const facts = plan.scopes[scope];
    const nameCode = `${plan.prefix}-${facts.marker}-NAME`;
    await createMaster("productName", { code: nameCode, name: facts.parties[0].product.name });
    await createMaster("productName", { code: `${plan.prefix}-${facts.marker}-FGNAME`, name: facts.finishedProduct.name });
    const category = await createMaster("productCategory", { code: `${plan.prefix}-${facts.marker}-CAT`, name: `${plan.prefix}-${facts.marker}-类别` });
    const unit = await createMaster("unit", { code: `A208${plan.tag.slice(0, 6)}`, name: `A208${plan.tag.slice(0, 6)}`, decimalPlaces: "4" });
    facts.warehouse = await createMaster("warehouse", facts.warehouse);
    facts.workshop = await createMaster("productionDepartment", facts.workshop);
    facts.finishedProduct = await createMaster("product", { ...facts.finishedProduct, category: category.code, unit: unit.code, remark: `${plan.prefix}: A208 independent finished product`, isPurchase: "false", isSale: "true", isInventory: "true", isProduce: "true", isSubcontract: "false" });
    for (const item of facts.parties) {
      item.customer = await createMaster("customer", item.customer);
      item.supplier = await createMaster("supplier", item.supplier);
      item.product = await createMaster("product", { ...item.product, category: category.code, unit: unit.code, remark: `${plan.prefix}: A208 owned report input`, isPurchase: "true", isSale: "true", isInventory: "true", isProduce: "true", isSubcontract: "false" });
      item.documents = Object.fromEntries(["CNY", "USD"].map(currency => {
        const label = `${item.product.code}-${currency}`;
        return [currency, { order: randomUUID(), orderLine: randomUUID(), orderNo: `${label}-SO`, out: randomUUID(), outLine: randomUUID(), outNo: `${label}-OUT`, receivable: randomUUID(), receivableNo: `${label}-AR`, payable: randomUUID(), payableNo: `${label}-AP`, purchaseNo: `${label}-IN`, purchase: randomUUID(), purchaseLine: randomUUID(), outTxn: randomUUID() }];
      }));
    }
  }
  await api("/api/system/account-sets/current", "POST", { accountSetCode: "BLD-TEST" });
  const lowRoleCode = `A208_LOW_${token.toUpperCase()}`;
  const roles = await api("/api/system/roles", "POST", { code: lowRoleCode, name: `${plan.prefix}-无报表权限`, permissionCodes: [] });
  const lowRole = roles.roles.find(role => role.code === lowRoleCode);
  const adminRole = roles.roles.find(role => role.code === "ADMIN");
  assert(lowRole && adminRole);
  assert.deepEqual(lowRole.permissionCodes, []);
  const credentials = Object.fromEntries(["admin", "low"].map(kind => [kind, { username: `a208_${token}_${kind}`, password: `A208!${randomBytes(18).toString("hex")}`, roleCode: kind === "admin" ? "ADMIN" : lowRoleCode }]));
  const userStatements = [];
  for (const [kind, credential] of Object.entries(credentials)) {
    const id = randomUUID();
    userStatements.push(insert("public", "sys_user", { id, username: credential.username, display_name: `${plan.prefix}-${kind}`, password_hash: encodePassword(credential.password), enabled: true, default_account_set_id: accounts.public.id }));
    userStatements.push(insert("public", "sys_user_role", { user_id: id, role_id: kind === "admin" ? adminRole.id : lowRole.id }));
    for (const [scope, account] of Object.entries(accounts)) userStatements.push(insert("public", "sys_user_account_set", { user_id: id, account_set_id: account.id, role_code: kind === "admin" ? "ADMIN" : "MEMBER", is_default: scope === "public", enabled: true }));
  }
  writeFixtureStatements(db, userStatements);
  const targets = {};
  for (const [scope, account] of Object.entries(accounts)) {
    const built = materializeA208Facts(plan, scope, account);
    writeFixtureStatements(db, built.statements);
    await api("/api/system/account-sets/current", "POST", { accountSetCode: account.code });
    const saved = await api("/api/production/material-scraps/draft", "POST", built.scrapDraft);
    assert(typeof saved.billNo === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(saved.billNo));
    assert.match(saved.id, UUID);
    assert.equal(saved.status, "DRAFT");
    const reportUrl = `/api/reports/material-scrap-summary?${new URLSearchParams({ ...plan.query, page: "1", pageSize: "20" })}`;
    const checkScrapRows = async expected => {
      const response = await api(reportUrl);
      assert.equal(response.total, expected, "formal scrap lifecycle did not change report inclusion");
      if (expected === 21) {
        assert.equal(response.rows.length, 20);
        assert.equal(response.totals.length, 1);
        assert.equal(String(response.totals[0].unit), plan.scopes[scope].parties[0].product.unit);
        assert.equal(Number(response.totals[0].scrapQty), 21);
      } else assert.equal(response.rows.length, 0);
      return expected;
    };
    const draftRows = await checkScrapRows(0);
    const audited = await api(`/api/production/material-scraps/${saved.billNo}/audit`, "POST");
    assert.equal(audited.status, "AUDITED");
    const auditedRows = await checkScrapRows(21);
    const reversed = await api(`/api/production/material-scraps/${saved.billNo}/reverse`, "POST");
    assert.equal(reversed.status, "DRAFT");
    const reversedRows = await checkScrapRows(0);
    const reaudited = await api(`/api/production/material-scraps/${saved.billNo}/audit`, "POST");
    assert.equal(reaudited.status, "AUDITED");
    const reauditedRows = await checkScrapRows(21);
    const stockPostingCount = Number(db(`SELECT count(*) FROM ${identifier(account.schema)}.inv_stock_txn WHERE source_bill_id=${sql(saved.id)}`));
    assert.equal(stockPostingCount, 0, "non-stock-in scrap lifecycle unexpectedly posted inventory");
    built.targets.scrap.sourceBillNo = saved.billNo;
    built.targets.scrap.apiPath = `/api/production/material-scraps/${saved.billNo}`;
    built.targets.scrap.lifecycle = { draftRows, auditedRows, reversedRows, reauditedRows, inputSha256: sha256(JSON.stringify(built.scrapDraft)), inventoryPostingCount: stockPostingCount };
    targets[scope] = built.targets;
  }
  await api("/api/system/account-sets/current", "POST", { accountSetCode: "BLD-TEST" });
  const registry = parseA208NumberingRegistry(readFileSync(path.join(rootDir, "backend/src/main/java/com/jdy/erp/shared/application/NumberingService.java"), "utf8"));
  const updatedAt = `${plan.query.dateFrom} 12:00`;
  const expectedRules = registry.map((rule, index) => ({ documentType: rule.documentType, typeCode: rule.documentType, label: rule.label, prefix: `A208N${String(index).padStart(2, "0")}`, lastNumber: 5, width: 6, enabled: true, version: "0", updatedAt }));
  // These migration-created sequence seeds are inside the exclusively new database.
  // Replace them with explicit inputs so no oracle depends on the rules API's output.
  const numberSql = [];
  for (const account of Object.values(accounts)) {
    numberSql.push(`DELETE FROM ${identifier(account.schema)}.document_number_sequence WHERE account_set_id=${sql(account.numberingScopeId)};`);
    for (const rule of expectedRules) numberSql.push(insert(account.schema, "document_number_sequence", { id: randomUUID(), account_set_id: account.numberingScopeId, document_type: rule.documentType, prefix: rule.prefix, last_number: rule.lastNumber, width: rule.width, enabled: rule.enabled, version: 0, updated_at: `${updatedAt}:00` }));
  }
  writeFixtureStatements(db, numberSql);
  const before = expectedRules[0];
  const after = { ...before, prefix: "A208EDIT", version: "1" };
  delete after.updatedAt;
  const oracle = buildA208Oracle(plan);
  return {
    runId: plan.runId, phase: plan.phase, query: plan.query, accounts, credentials, oracle,
    targets: { inventory: targets.public.inventory, scrap: targets.public.scrap, tenant: targets.tenant, numbering: { expectedRules, mutation: { documentType: before.documentType, before, after }, sourceSha256: sha256(JSON.stringify(registry)) } },
    sourceIdentity,
    inputFacts: plan
  };
}

/** SQL is restricted to the exclusively new database and is recorded by the input hash. */
export function materializeA208Facts(plan, scope, account) {
  const facts = plan.scopes[scope];
  assert(facts && account && /^[a-z][a-z0-9_]{0,62}$/.test(account.schema));
  const schema = account.schema;
  const statements = [];
  const inventoryRows = [];
  const inventoryTotals = [];
  const scrapRows = [];
  const bomId = randomUUID();
  const taskId = randomUUID();
  const issueId = randomUUID();
  const issueNo = `${plan.prefix}-${facts.marker}-ISSUE`;
  const scrapNo = `${plan.prefix}-${facts.marker}-SCRAP`;
  const scrapDraft = { sourceIssueNo: issueNo, billDate: plan.query.dateFrom, businessType: "PRODUCTION_SCRAP", lines: [] };
  assert.match(facts.finishedProduct.id, UUID);
  assert(facts.parties.every(item => item.product.id !== facts.finishedProduct.id), "A208 BOM finished product must differ from every material");
  statements.push(insert(schema, "prod_bom", { id: bomId, code: `${plan.prefix}-${facts.marker}-BOM`, product_id: facts.finishedProduct.id, qty: 1, enabled: true }));
  statements.push(insert(schema, "production_task", { id: taskId, bill_no: `${plan.prefix}-${facts.marker}-TASK`, bom_id: bomId, product_id: facts.finishedProduct.id, warehouse_id: facts.warehouse.id, qty: 1, issued_qty: 1, completed_qty: 0, status: "AUDITED", department_code: facts.workshop.code }));
  statements.push(insert(schema, "production_material_issue", { id: issueId, bill_no: issueNo, task_id: taskId, status: "AUDITED" }));
  for (const [index, item] of facts.parties.entries()) {
    for (const entity of [item.customer, item.supplier, item.product, facts.warehouse, facts.workshop]) assert.match(entity.id, UUID);
    const productSnapshot = { product_code_snapshot: item.product.code, product_name_snapshot: item.product.name, product_spec_snapshot: item.product.spec, product_unit_snapshot: item.product.unit };
    const issueLine = randomUUID();
    statements.push(insert(schema, "prod_bom_line", { bom_id: bomId, line_no: index + 1, material_id: item.product.id, qty: 10 }));
    statements.push(insert(schema, "production_task_material_snapshot", { task_id: taskId, line_no: index + 1, product_id: item.product.id, unit_qty: 10, required_qty: 10, issued_qty: 10 }));
    statements.push(insert(schema, "production_material_issue_line", { id: issueLine, issue_id: issueId, line_no: index + 1, product_id: item.product.id, warehouse_id: facts.warehouse.id, qty: 10, unit_price: 1, amount: 10, ...productSnapshot }));
    scrapDraft.lines.push({ sourceIssueLineId: issueLine, scrapQty: "1", scrapReason: `${plan.prefix}-回归报废事实`, reissueQty: "0", isStockIn: false, targetWarehouseCode: null });
    statements.push(insert(schema, "inv_stock_balance", { account_set_id: account.inventoryScopeId, product_id: item.product.id, warehouse_id: facts.warehouse.id, qty_on_hand: 90, qty_available: 90, qty_reserved: 0 }));
    const stockBase = { account_set_id: account.inventoryScopeId, product_id: item.product.id, warehouse_id: facts.warehouse.id, source_bill_date: plan.query.dateFrom, posting_action: "AUDIT" };
    statements.push(insert(schema, "inv_stock_txn", { ...stockBase, id: randomUUID(), txn_type: "OPENING", qty_delta: 100, source_bill_type: "OPENING_STOCK", source_bill_id: randomUUID(), source_bill_no: `${plan.prefix}-${facts.marker}-OPENING`, trace_quality: "LEGACY", qty_on_hand_after: 100 }));
    statements.push(insert(schema, "inv_stock_txn", { ...stockBase, id: randomUUID(), txn_type: "OUT", qty_delta: -10, source_bill_type: "PRODUCTION_MATERIAL_ISSUE", source_bill_id: issueId, source_bill_line_id: issueLine, source_bill_no: issueNo, trace_quality: "EXACT", qty_on_hand_after: 90 }));
    for (const currency of ["CNY", "USD"]) {
      const input = item.amounts[currency];
      const ids = item.documents[currency];
      const lineMoney = { qty: input.qty, unit_price: input.amount, amount: input.amount, tax_rate: 13, tax_amount: input.taxAmount, price_tax_total: input.priceTaxTotal };
      statements.push(insert(schema, "sales_order", { id: ids.order, bill_no: ids.orderNo, customer_id: item.customer.id, bill_date: plan.query.dateFrom, status: "AUDITED", total_amount: decimal(cents(input.priceTaxTotal) * 3n), currency }));
      statements.push(insert(schema, "sales_order_line", { id: ids.orderLine, order_id: ids.order, line_no: 1, product_id: item.product.id, warehouse_id: facts.warehouse.id, ...lineMoney, qty: 3, amount: decimal(cents(input.amount) * 3n), tax_amount: decimal(cents(input.taxAmount) * 3n), price_tax_total: decimal(cents(input.priceTaxTotal) * 3n), shipped_qty: 1, ...productSnapshot }));
      statements.push(insert(schema, "sales_out", { id: ids.out, bill_no: ids.outNo, source_order_id: ids.order, customer_id: item.customer.id, bill_date: plan.query.dateFrom, status: "AUDITED", total_amount: input.priceTaxTotal, currency }));
      statements.push(insert(schema, "sales_out_line", { id: ids.outLine, bill_id: ids.out, line_no: 1, product_id: item.product.id, warehouse_id: facts.warehouse.id, ...lineMoney, ...productSnapshot, source_order_no: ids.orderNo, source_line_no: 1 }));
      statements.push(insert(schema, "ar_receivable", { id: ids.receivable, bill_no: ids.receivableNo, source_bill_no: ids.outNo, customer_id: item.customer.id, bill_date: plan.query.dateFrom, amount: input.priceTaxTotal, received_amount: 0, return_offset_amount: 0, currency, status: "OPEN" }));
      statements.push(insert(schema, "purchase_in", { id: ids.purchase, bill_no: ids.purchaseNo, supplier_id: item.supplier.id, bill_date: plan.query.dateFrom, status: "AUDITED", total_amount: input.payableAmount, currency }));
      statements.push(insert(schema, "purchase_in_line", { id: ids.purchaseLine, bill_id: ids.purchase, line_no: 1, product_id: item.product.id, warehouse_id: facts.warehouse.id, qty: 1, unit_price: input.payableAmount, amount: input.payableAmount, tax_rate: 0, tax_amount: 0, price_tax_total: input.payableAmount, ...productSnapshot }));
      statements.push(insert(schema, "ap_payable", { id: ids.payable, bill_no: ids.payableNo, source_bill_no: ids.purchaseNo, supplier_id: item.supplier.id, bill_date: plan.query.dateFrom, amount: input.payableAmount, paid_amount: 0, currency, status: "OPEN" }));
      statements.push(insert(schema, "inv_stock_txn", { ...stockBase, id: ids.outTxn, txn_type: "OUT", qty_delta: -1, source_bill_type: "SALES_OUT", source_bill_id: ids.out, source_bill_line_id: ids.outLine, source_bill_no: ids.outNo, trace_quality: "EXACT", qty_on_hand_after: 89 }));
      statements.push(insert(schema, "inv_stock_txn", { ...stockBase, id: randomUUID(), txn_type: "IN", qty_delta: 1, source_bill_type: "PURCHASE_IN", source_bill_id: ids.purchase, source_bill_line_id: ids.purchaseLine, source_bill_no: ids.purchaseNo, trace_quality: "EXACT", qty_on_hand_after: 90 }));
      inventoryRows.push({ id: ids.outTxn, businessDate: plan.query.dateFrom, productId: item.product.id, productCode: item.product.code, productName: item.product.name, productSpec: item.product.spec, unit: item.product.unit, warehouseId: facts.warehouse.id, warehouseCode: facts.warehouse.code, warehouseName: facts.warehouse.name, sourceBillType: "SALES_OUT", sourceBillNo: ids.outNo, postingAction: "AUDIT", traceQuality: "EXACT", inboundQty: "0", outboundQty: "1", qtyOnHandAfter: "89", sourceTarget: "salesOut", sourceLineNo: 1 });
    }
    inventoryTotals.push({ productId: item.product.id, productCode: item.product.code, productName: item.product.name, unit: item.product.unit, inboundQty: "0", outboundQty: "2" });
    scrapRows.push({ rowKey: jsonArrayText([facts.workshop.id, item.product.id, item.product.unit]), businessType: "PRODUCTION_SCRAP", workshopId: facts.workshop.id, workshopCode: facts.workshop.code, workshopName: facts.workshop.name, productId: item.product.id, productCode: item.product.code, productName: item.product.name, productSpec: item.product.spec, unit: item.product.unit, scrapQty: "1" });
  }
  return { statements, scrapDraft, targets: {
    inventory: { reportKey: "inventory-movement-detail", query: { ...plan.query, sourceType: "SALES_OUT" }, rows: inventoryRows, totals: inventoryTotals, total: inventoryRows.length, sourceBillNo: facts.parties[0].documents.CNY.outNo, formTestId: null, formSelector: '.document-page:has([data-testid="sales-out-bill-no"])', billNoTestId: "sales-out-bill-no", apiPath: `/api/sales-outs/${encodeURIComponent(facts.parties[0].documents.CNY.outNo)}` },
    scrap: { reportKey: "material-scrap-summary", query: plan.query, rows: scrapRows, totals: [{ unit: facts.parties[0].product.unit, scrapQty: "21" }], total: 21, sourceBillNo: scrapNo, formTestId: "material-scrap-form", billNoTestId: "material-scrap-bill-no", apiPath: `/api/production/material-scraps/${encodeURIComponent(scrapNo)}`, sourceIssueNo: issueNo }
  } };
}

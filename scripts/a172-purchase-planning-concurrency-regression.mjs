import { execFileSync, spawn } from "node:child_process";
import barrierAssert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { createIsolatedAdminSessionFixture, installApiSession } from "./helpers/regression-auth.mjs";

// A172_LOCK_BARRIER_PURE_BEGIN
const auditLockQuery = 'SELECT id::text AS id, line_no AS "lineNo", qty, COALESCE(planned_qty, 0) AS "plannedQty", line_close_status AS "lineCloseStatus", line_frozen_status AS "lineFrozenStatus" FROM purchase_requisition_line WHERE requisition_id = $1::uuid ORDER BY id FOR UPDATE';
const reverseLockQuery = 'SELECT id::text AS id, bill_no AS "billNo", bill_date AS "billDate", department, owner_name AS "ownerName", status, version FROM purchase_requisition WHERE bill_no = $1 FOR UPDATE';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const barrierLiteral = (value) => `'${String(value).replaceAll("'", "''")}'`;
const normalizeQuery = (value) => value.replace(/\s+/g, " ").trim();

function verifySourceQueries(orderSource, requisitionSource) {
  for (const [source, expected] of [[orderSource, auditLockQuery], [requisitionSource, reverseLockQuery]]) {
    const queries = [...source.matchAll(/"""([\s\S]*?)"""/g)].map((match) => normalizeQuery(match[1]).replace("?", "$1"));
    barrierAssert.equal(queries.filter((query) => query === expected).length, 1, "A172 locked-query source contract changed");
  }
}

function checkPlan(plan) {
  barrierAssert.match(plan.applicationName, /^a172_lock_[0-9]{10}$/);
  barrierAssert.match(plan.marker, /^a172_[0-9a-f]{16}_(?:winner|fault)$/);
  barrierAssert.match(plan.fixtureHash, /^[0-9a-f]{64}$/);
  for (const key of ["requisitionId", "lineId", "orderId"]) barrierAssert.match(plan[key], uuid);
  barrierAssert.match(plan.requisitionNo, /^CGSQ-A172-[WF]-[0-9]{10}$/);
  barrierAssert.equal(plan.database, "jdy_erp");
  barrierAssert.equal(plan.user, "jdy");
}

const identity = (alias) => `jsonb_build_object(
  'pid', ${alias}.pid, 'backendStart', ${alias}.backend_start::text,
  'transactionId', ${alias}.backend_xid::text, 'transactionStart', ${alias}.xact_start::text,
  'queryStart', ${alias}.query_start::text, 'applicationName', ${alias}.application_name,
  'database', ${alias}.datname, 'user', ${alias}.usename,
  'state', ${alias}.state, 'waitEvent', ${alias}.wait_event, 'waitType', ${alias}.wait_event_type,
  'queryHash', md5(${alias}.query))`;
const queryMatches = (alias, query) => `btrim(regexp_replace(${alias}.query, '[[:space:]]+', ' ', 'g')) = ${barrierLiteral(query)}`;
const hardWait = (waiter, blocker) => `${blocker}.backend_xid IS NOT NULL
  AND ${waiter}.state = 'active' AND ${waiter}.wait_event_type = 'Lock'
  AND ${blocker}.pid = ANY(pg_blocking_pids(${waiter}.pid))
  AND EXISTS (SELECT 1 FROM pg_locks pending WHERE pending.pid = ${waiter}.pid
    AND pending.locktype = 'transactionid' AND NOT pending.granted
    AND pending.mode = 'ShareLock' AND pending.transactionid = ${blocker}.backend_xid)`;

// Only two exact JDBC query shapes can form the chain. The holder locks one
// frozen line; the order's single source and Java lock order bind its header.
function activitySnapshotSql(plan) {
  checkPlan(plan);
  const marker = `/*${plan.marker}*/`;
  return `WITH holders AS MATERIALIZED (
    SELECT * FROM pg_stat_activity h WHERE h.application_name = ${barrierLiteral(plan.applicationName)}
      AND h.datname = ${barrierLiteral(plan.database)} AND h.usename = ${barrierLiteral(plan.user)}
      AND left(h.query, ${marker.length}) = ${barrierLiteral(marker)}
  ), audit_waiters AS MATERIALIZED (
    SELECT a.*, h.pid AS blocker_pid, h.backend_xid AS blocker_xid
    FROM pg_stat_activity a CROSS JOIN holders h
    WHERE a.datname = h.datname AND a.usename = h.usename AND a.pid <> h.pid
      AND ${hardWait("a", "h")} AND ${queryMatches("a", auditLockQuery)}
  ), reverse_waiters AS MATERIALIZED (
    SELECT r.*, a.pid AS blocker_pid, a.backend_xid AS blocker_xid
    FROM pg_stat_activity r CROSS JOIN audit_waiters a
    WHERE r.datname = a.datname AND r.usename = a.usename AND r.pid <> a.pid
      AND ${hardWait("r", "a")} AND ${queryMatches("r", reverseLockQuery)}
  ) SELECT jsonb_build_object(
    'observedAt', clock_timestamp()::text,
    'holders', (SELECT COALESCE(jsonb_agg(${identity("h")}), '[]'::jsonb) FROM holders h),
    'audits', (SELECT COALESCE(jsonb_agg(${identity("a")} || jsonb_build_object(
      'blockingPid', a.blocker_pid, 'blockingTransactionId', a.blocker_xid::text)), '[]'::jsonb) FROM audit_waiters a),
    'reverses', (SELECT COALESCE(jsonb_agg(${identity("r")} || jsonb_build_object(
      'blockingPid', r.blocker_pid, 'blockingTransactionId', r.blocker_xid::text)), '[]'::jsonb) FROM reverse_waiters r),
    'otherHolderWaiters', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'pid', a.pid, 'queryHash', md5(a.query), 'waitType', a.wait_event_type)), '[]'::jsonb)
      FROM pg_stat_activity a CROSS JOIN holders h
      WHERE ${hardWait("a", "h")} AND NOT (${queryMatches("a", auditLockQuery)})))`;
}

function holderSql(plan, timeoutMs) {
  checkPlan(plan);
  barrierAssert(Number.isInteger(timeoutMs) && timeoutMs >= 5_000 && timeoutMs <= 30_000);
  return `/*${plan.marker}*/ BEGIN;
    SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '40s';
    SET LOCAL client_min_messages = 'notice';
    DO $a172_barrier$
    DECLARE locked_line uuid; snapshot jsonb := '{}'::jsonb; pinned_audit jsonb;
      receipt jsonb; reason text := 'BARRIER_DEADLINE'; error_state text;
      deadline timestamptz; success boolean := false;
    BEGIN
        SELECT line.id INTO STRICT locked_line
        FROM public.purchase_requisition requisition
        JOIN public.purchase_requisition_line line ON line.requisition_id = requisition.id
        WHERE requisition.id = ${barrierLiteral(plan.requisitionId)}::uuid
          AND requisition.bill_no = ${barrierLiteral(plan.requisitionNo)}
          AND line.id = ${barrierLiteral(plan.lineId)}::uuid AND line.line_no = 1
        FOR UPDATE OF line;
        deadline := clock_timestamp() + ${timeoutMs} * interval '1 millisecond';
      BEGIN
        LOOP
          PERFORM pg_stat_clear_snapshot();
          SELECT (${activitySnapshotSql(plan)}) INTO snapshot;
          IF jsonb_array_length(snapshot->'holders') <> 1 THEN reason := 'HOLDER_IDENTITY_CHANGED'; EXIT; END IF;
          IF jsonb_array_length(snapshot->'audits') > 1 OR jsonb_array_length(snapshot->'reverses') > 1 THEN
            reason := 'AMBIGUOUS_WAITERS'; EXIT;
          END IF;
          IF pinned_audit IS NOT NULL AND (
            jsonb_array_length(snapshot->'audits') <> 1 OR
            (snapshot->'audits'->0) IS DISTINCT FROM pinned_audit
          ) THEN reason := 'AUDIT_IDENTITY_CHANGED'; EXIT; END IF;
          IF jsonb_array_length(snapshot->'audits') = 1 THEN pinned_audit := snapshot->'audits'->0; END IF;
          IF pinned_audit IS NOT NULL AND jsonb_array_length(snapshot->'reverses') = 1 THEN
            success := true; reason := 'CHAIN_CONFIRMED'; EXIT;
          END IF;
          IF clock_timestamp() >= deadline THEN EXIT; END IF;
          PERFORM pg_sleep(0.10);
        END LOOP;
      EXCEPTION WHEN OTHERS THEN
        reason := 'HOLDER_SQL_ERROR'; error_state := SQLSTATE;
      END;
      receipt := jsonb_build_object('version', 1, 'marker', ${barrierLiteral(plan.marker)},
        'fixtureHash', ${barrierLiteral(plan.fixtureHash)}, 'outcome', CASE WHEN success THEN 'PASS' ELSE 'FAIL' END,
        'reason', reason, 'sqlState', error_state, 'snapshot', snapshot,
        'pinnedAudit', pinned_audit, 'finishedAt', clock_timestamp()::text);
      RAISE NOTICE 'A172_BARRIER_RECEIPT:%', receipt::text;
    END $a172_barrier$;
    ROLLBACK;`;
}

function assertIdentity(actual, expected, message = "A172 backend identity changed") {
  for (const key of ["pid", "backendStart", "transactionId", "transactionStart", "applicationName", "database", "user"]) {
    barrierAssert.equal(actual?.[key], expected?.[key], `${message}: ${key}`);
  }
}

function requireHolder(snapshot, plan) {
  barrierAssert.equal(snapshot.holders?.length, 1, "A172 requires exactly one owned holder");
  const holder = snapshot.holders[0];
  barrierAssert.equal(holder.applicationName, plan.applicationName);
  barrierAssert.equal(holder.database, plan.database);
  barrierAssert.equal(holder.user, plan.user);
  barrierAssert(Number.isInteger(holder.pid) && holder.pid > 1);
  barrierAssert(holder.backendStart && holder.transactionStart && /^[0-9]+$/.test(holder.transactionId));
  return holder;
}

function requireAudit(snapshot, holder) {
  barrierAssert.equal(snapshot.audits?.length, 1, "A172 requires exactly one audit waiter");
  const audit = snapshot.audits[0];
  barrierAssert.equal(audit.blockingPid, holder.pid);
  barrierAssert.equal(audit.blockingTransactionId, holder.transactionId);
  barrierAssert(audit.pid !== holder.pid && audit.backendStart && /^[0-9]+$/.test(audit.transactionId));
  barrierAssert.equal(audit.database, holder.database);
  barrierAssert.equal(audit.user, holder.user);
  barrierAssert.equal(audit.state, "active");
  barrierAssert.equal(audit.waitType, "Lock");
  return audit;
}

function parseReceipt(stderr, plan) {
  const frames = stderr.split(/\r?\n/).filter((line) => /^NOTICE:\s+A172_BARRIER_RECEIPT:/.test(line));
  barrierAssert.equal(frames.length, 1, "A172 requires exactly one holder receipt");
  const receipt = JSON.parse(frames[0].replace(/^NOTICE:\s+A172_BARRIER_RECEIPT:/, ""));
  barrierAssert.deepEqual(Object.keys(receipt).sort(), ["version", "marker", "fixtureHash", "outcome", "reason",
    "sqlState", "snapshot", "pinnedAudit", "finishedAt"].sort(), "A172 receipt contains unexpected fields");
  barrierAssert.equal(receipt.version, 1);
  barrierAssert.equal(receipt.marker, plan.marker);
  barrierAssert.equal(receipt.fixtureHash, plan.fixtureHash);
  barrierAssert(["PASS", "FAIL"].includes(receipt.outcome));
  barrierAssert(["CHAIN_CONFIRMED", "BARRIER_DEADLINE", "HOLDER_IDENTITY_CHANGED", "AMBIGUOUS_WAITERS", "AUDIT_IDENTITY_CHANGED", "HOLDER_SQL_ERROR"].includes(receipt.reason));
  barrierAssert.equal(receipt.outcome === "PASS", receipt.reason === "CHAIN_CONFIRMED");
  return receipt;
}

function requireChainReceipt(receipt, plan, observedHolder, observedAudit) {
  barrierAssert.equal(receipt.outcome, "PASS", `A172 barrier failed: ${receipt.reason}`);
  const holder = requireHolder(receipt.snapshot, plan);
  assertIdentity(holder, observedHolder);
  const audit = requireAudit(receipt.snapshot, holder);
  assertIdentity(audit, observedAudit);
  assertIdentity(receipt.pinnedAudit, audit);
  barrierAssert.equal(receipt.snapshot.reverses?.length, 1, "A172 requires exactly one reverse waiter");
  const reverse = receipt.snapshot.reverses[0];
  barrierAssert.equal(reverse.blockingPid, audit.pid);
  barrierAssert.equal(reverse.blockingTransactionId, audit.transactionId);
  barrierAssert(Number.isInteger(reverse.pid) && reverse.pid > 1
    && reverse.pid !== audit.pid && reverse.pid !== holder.pid);
  for (const key of ["backendStart", "transactionStart", "queryStart"]) {
    barrierAssert(typeof reverse[key] === "string" && reverse[key].trim().length > 0,
      `A172 reverse waiter identity is missing: ${key}`);
  }
  // PostgreSQL assigns a permanent XID on first write. A reverse blocked at
  // its first row lock may have none; the hard edge still targets audit's XID.
  barrierAssert(reverse.transactionId === null
    || (typeof reverse.transactionId === "string" && /^[0-9]+$/.test(reverse.transactionId)));
  barrierAssert.equal(reverse.database, holder.database);
  barrierAssert.equal(reverse.user, holder.user);
  barrierAssert.equal(reverse.state, "active");
  barrierAssert.equal(reverse.waitType, "Lock");
  return receipt;
}

// Keep the original rejecting promise, attach its observer immediately, and
// settle every registered operation even when an earlier operation rejects.
function createWorkLedger() {
  const entries = [];
  return {
    entries,
    track(label, promise) {
      const entry = { label, state: "pending", startedAt: Date.now(), promise };
      entries.push(entry);
      promise.then((value) => {
        entry.state = "fulfilled"; entry.finishedAt = Date.now();
        if (Number.isInteger(value?.status)) entry.httpStatus = value.status;
        if (Number.isInteger(value?.code)) entry.exitCode = value.code;
      }, (error) => {
        entry.state = "rejected"; entry.finishedAt = Date.now();
        entry.errorName = /^[A-Za-z]+$/.test(error?.name || "") ? error.name : "Error";
      });
      return promise;
    },
    async settle() {
      await Promise.allSettled(entries.map((entry) => entry.promise));
      return entries.map(({ promise, ...entry }) => entry);
    }
  };
}
// A172_LOCK_BARRIER_PURE_END

const rootDir = path.resolve(import.meta.dirname, "..");
const verificationDir = path.join(rootDir, "verification");
const resultPath = path.join(verificationDir, "a172-purchase-planning-concurrency-regression.json");
const apiBase = process.env.JDY_API_BASE || "http://127.0.0.1:8080";
const postgresContainer = process.env.JDY_POSTGRES_CONTAINER || "jdy-erp-postgres";
const postgresUser = process.env.JDY_POSTGRES_USER || "jdy";
const postgresDatabase = process.env.JDY_POSTGRES_DATABASE || "jdy_erp";
const batch = String(Date.now()).slice(-10);
const billDate = "2026-08-02";

const runToken = randomBytes(8).toString("hex");
const runDirectory = path.join(verificationDir, "a172", runToken);
const allWork = createWorkLedger();
const sensitiveValues = new Set();
const hash = (value) => createHash("sha256").update(value).digest("hex");
function safeError(error) {
  let message = String(error?.message || error);
  for (const value of sensitiveValues) if (value) message = message.split(value).join("[redacted]");
  return { name: String(error?.name || "Error"), message: message.slice(0, 1000) };
}

function assert(condition, message, context = {}) {
  if (!condition) {
    throw new Error(`${message}: ${JSON.stringify(context)}`);
  }
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlText(sql) {
  return execFileSync(
    "docker",
    ["exec", postgresContainer, "psql", "-v", "ON_ERROR_STOP=1", "-U", postgresUser, "-d", postgresDatabase, "-tA", "-c", sql],
    { encoding: "utf8" }
  ).trim();
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function seedRequisition(requisitionNo, quantities) {
  const values = quantities.map((qty, index) => `(${index + 1}, ${Number(qty)})`).join(", ");
  sqlText(`
    WITH supplier AS (
        SELECT id, code, name FROM md_supplier WHERE code = 'GYS-001'
    ),
    product AS (
        SELECT id, code, name, spec, unit, net_weight, gross_weight
        FROM md_product
        WHERE code = 'CP-001'
    ),
    warehouse AS (
        SELECT id FROM md_warehouse WHERE code = 'CK-001'
    ),
    inserted AS (
        INSERT INTO purchase_requisition (
            bill_no, supplier_id, supplier_code_snapshot, supplier_name_snapshot,
            bill_date, department, status, owner_name
        )
        SELECT ${literal(requisitionNo)}, supplier.id, supplier.code, supplier.name,
               DATE ${literal(billDate)}, '采购部', 'AUDITED', 'A172并发回归'
        FROM supplier
        RETURNING id
    )
    INSERT INTO purchase_requisition_line (
        requisition_id, line_no, product_id, product_code_snapshot,
        product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
        net_weight_snapshot, gross_weight_snapshot, warehouse_id,
        supplier_id, supplier_code_snapshot, supplier_name_snapshot,
        qty, ordered_qty, planned_qty, plan_delivery_date
    )
    SELECT inserted.id, requested.line_no, product.id, product.code,
           product.name, product.spec, product.unit, product.net_weight,
           product.gross_weight, warehouse.id, supplier.id, supplier.code,
           supplier.name, requested.qty, 0, 0, DATE ${literal(billDate)}
    FROM inserted, product, warehouse, supplier,
         (VALUES ${values}) AS requested(line_no, qty)
  `);
}

function request(pathname, options = {}) {
  const operation = (async () => {
  const startedAt = Date.now();
  const response = await fetch(`${apiBase}${pathname}`, {
    method: options.method ?? "GET",
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.cookie ? { Cookie: options.cookie } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000)
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { text };
  }
  return { status: response.status, text, data, elapsedMs: Date.now() - startedAt };
  })();
  return allWork.track(`${options.method ?? "GET"} ${pathname}`, operation);
}

async function requireJson(pathname, options = {}) {
  const result = await request(pathname, options);
  assert(result.status >= 200 && result.status < 300, `${options.method ?? "GET"} ${pathname} failed`, result);
  return result.data;
}

function purchaseOrderPayload(requisitionNo, quantities) {
  return {
    supplierCode: "GYS-001",
    billDate,
    department: "采购部",
    ownerName: "A172并发回归",
    lines: quantities.map((qty, index) => ({
      productCode: "CP-001",
      warehouseCode: "CK-001",
      sourceOrderNo: requisitionNo,
      sourceLineNo: index + 1,
      qty,
      unitPrice: 1,
      taxRate: 13,
      lineRemark: "A172采购规划并发回归"
    }))
  };
}

async function createPurchaseOrder(requisitionNo, quantities) {
  return requireJson("/api/purchase-orders/draft", {
    method: "POST",
    body: purchaseOrderPayload(requisitionNo, quantities)
  });
}

function requisitionSnapshot(requisitionNo) {
  const raw = sqlText(`
    SELECT json_build_object(
        'status', requisition.status,
        'orderedQty', COALESCE(SUM(line.ordered_qty), 0),
        'plannedQty', COALESCE(SUM(line.planned_qty), 0),
        'qty', COALESCE(SUM(line.qty), 0)
    )::text
    FROM purchase_requisition requisition
    JOIN purchase_requisition_line line ON line.requisition_id = requisition.id
    WHERE requisition.bill_no = ${literal(requisitionNo)}
    GROUP BY requisition.status
  `);
  return JSON.parse(raw);
}

function purchaseOrderStatus(billNo) {
  return sqlText(`SELECT status FROM purchase_order WHERE bill_no = ${literal(billNo)}`);
}

function purchasePlanStatus(billNo) {
  return sqlText(`SELECT status FROM purchase_plan WHERE bill_no = ${literal(billNo)}`);
}

function authoritativeOrderedQty(requisitionNo) {
  return Number(sqlText(`
    SELECT COALESCE(SUM(order_line.qty), 0)
    FROM purchase_order_line order_line
    JOIN purchase_order purchase_order ON purchase_order.id = order_line.order_id
    WHERE purchase_order.status = 'AUDITED'
      AND order_line.source_requisition_no = ${literal(requisitionNo)}
  `) || "0");
}

async function pinBarrierSources() {
  const paths = [
    "scripts/a172-purchase-planning-concurrency-regression.mjs",
    "backend/src/main/java/com/jdy/erp/purchase/application/PurchaseOrderAppService.java",
    "backend/src/main/java/com/jdy/erp/purchase/application/PurchaseRequisitionAppService.java"
  ];
  const sources = await Promise.all(paths.map((file) => readFile(path.join(rootDir, file), "utf8")));
  verifySourceQueries(sources[1], sources[2]);
  evidence.sourcePins = Object.fromEntries(paths.map((file, index) => [file, hash(sources[index])]));
}

function asyncSql(statement, label, work, applicationName = "") {
  const startedAt = Date.now();
  const operation = new Promise((resolve) => {
    // Both argv shapes stay explicit so preflight can prove the approved
    // Docker/psql command before the runtime guard applies its full policy.
    const child = applicationName
      ? spawn("docker", ["exec", "-e", `PGAPPNAME=${applicationName}`, postgresContainer,
        "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", postgresUser,
        "-d", postgresDatabase, "-qAt", "-c", statement
      ], { stdio: ["ignore", "pipe", "pipe"], timeout: 50_000 })
      : spawn("docker", ["exec", postgresContainer, "psql", "-X", "-v", "ON_ERROR_STOP=1",
        "-U", postgresUser, "-d", postgresDatabase, "-qAt", "-c", statement
      ], { stdio: ["ignore", "pipe", "pipe"], timeout: 50_000 });
    let stdout = "", stderr = "", overflow = false, spawnError = false;
    const append = (current, chunk) => {
      const combined = current + String(chunk);
      if (combined.length > 262_144) overflow = true;
      return combined.slice(0, 262_144);
    };
    child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });
    // Node emits close after an error too; keep the operation pending until its
    // streams/child have actually closed instead of only observing error.
    child.once("error", () => { spawnError = true; });
    child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr, overflow, spawnError,
      elapsedMs: Date.now() - startedAt }));
  });
  return work.track(label, allWork.track(`barrier SQL ${label}`, operation));
}

async function jsonSql(statement, label, work) {
  const result = await asyncSql(`SET statement_timeout = '5s'; ${statement}`, label, work);
  assert(result.code === 0 && !result.signal && !result.overflow && !result.spawnError, "A172 observer SQL failed", {
    label, code: result.code, signal: result.signal, overflow: result.overflow, spawnError: result.spawnError
  });
  try { return JSON.parse(result.stdout.trim()); }
  catch { throw new Error(`A172 observer returned invalid JSON: ${label}`); }
}

async function freezeForcedFixture(requisitionNo, order, work) {
  const fixture = await jsonSql(`SELECT jsonb_build_object(
    'database', current_database(), 'user', current_user, 'schema', current_schema(),
    'requisitionId', r.id::text, 'requisitionNo', r.bill_no, 'lineId', l.id::text,
    'orderId', o.id::text, 'orderNo', o.bill_no, 'requisitionStatus', r.status,
    'orderStatus', o.status, 'lineNo', l.line_no, 'qty', l.qty::text,
    'orderedQty', l.ordered_qty::text, 'plannedQty', l.planned_qty::text,
    'orderQty', ol.qty::text, 'sourceNo', ol.source_requisition_no,
    'sourceLineNo', ol.source_requisition_line_no, 'planSource', ol.source_purchase_plan_id,
    'sourceLineCount', (SELECT count(*) FROM purchase_requisition_line WHERE requisition_id = r.id),
    'orderLineCount', (SELECT count(*) FROM purchase_order_line WHERE order_id = o.id))
    FROM purchase_requisition r JOIN purchase_requisition_line l ON l.requisition_id = r.id
    JOIN purchase_order o ON o.bill_no = ${literal(order.billNo)}
    JOIN purchase_order_line ol ON ol.order_id = o.id
    WHERE r.bill_no = ${literal(requisitionNo)}`, "freeze-fixture", work);
  assert(fixture && fixture.database === postgresDatabase && fixture.user === postgresUser
    && fixture.schema === "public" && fixture.requisitionStatus === "AUDITED" && fixture.orderStatus === "DRAFT"
    && fixture.sourceLineCount === 1 && fixture.orderLineCount === 1 && fixture.lineNo === 1
    && fixture.sourceLineNo === 1 && fixture.sourceNo === requisitionNo && fixture.planSource === null
    && Number(fixture.qty) === 1 && Number(fixture.orderQty) === 1
    && Number(fixture.orderedQty) === 0 && Number(fixture.plannedQty) === 0,
  "A172 forced fixture must have one exact unoccupied source", fixture);
  return fixture;
}

async function runForcedBarrier(requisitionNo, order, mode) {
  const work = createWorkLedger();
  const record = { mode, requisitionNo, orderNo: order.billNo, businessPass: false,
    phase: "prepare", probes: [], cleanup: {}, startedAt: new Date().toISOString() };
  evidence.barrierCases.push(record);
  let actor, plan, holder, observedHolder, observedAudit, auditPromise, reversePromise;
  let audit, reverse, receipt, primaryError;
  const cleanupErrors = [];
  const rememberSecrets = () => actor?.sensitiveArtifactValues().forEach((value) => sensitiveValues.add(value));
  try {
    actor = createIsolatedAdminSessionFixture(apiBase, { label: `a172_${mode}`, allowForcedRedisRelease: true });
    rememberSecrets();
    const cookie = await work.track("actor-login", allWork.track(`barrier ${mode} login`, actor.login()));
    sensitiveValues.add(cookie); rememberSecrets();
    const fixture = await freezeForcedFixture(requisitionNo, order, work);
    plan = { ...fixture, applicationName: `a172_lock_${batch}`, marker: `a172_${runToken}_${mode}`,
      fixtureHash: hash(JSON.stringify(fixture)) };
    record.fixture = fixture;
    record.fixtureHash = plan.fixtureHash;
    record.marker = plan.marker;
    const collisions = await jsonSql(`SELECT count(*)::int FROM pg_stat_activity
      WHERE application_name = ${literal(plan.applicationName)}`, "holder-name-preflight", work);
    assert(collisions === 0, "A172 will not adopt an existing holder", { collisions });
    record.phase = "holder-started";
    holder = asyncSql(holderSql(plan, mode === "fault" ? 20_000 : 30_000), "holder", work, plan.applicationName);
    let holderSettled = false;
    holder.then(() => { holderSettled = true; }, () => { holderSettled = true; });
    async function observe(label, accept, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        assert(!holderSettled, "A172 holder ended before the requested barrier", { label });
        const started = Date.now();
        const snapshot = await jsonSql(activitySnapshotSql(plan), label, work);
        record.lastSnapshot = snapshot;
        record.probes.push({ label, elapsedMs: Date.now() - started, observedAt: snapshot.observedAt,
          holderCount: snapshot.holders.length, auditCount: snapshot.audits.length,
          reverseCount: snapshot.reverses.length });
        assert(snapshot.holders.length <= 1 && snapshot.audits.length <= 1 && snapshot.reverses.length <= 1,
          "A172 ambiguous owned waiting chain", { label });
        if (accept(snapshot)) return snapshot;
        await wait(100);
      }
      throw new Error(`A172_BARRIER_OBSERVATION_TIMEOUT:${label}`);
    }
    const ready = await observe("holder-ready", (snapshot) => snapshot.holders.length === 1
      && snapshot.holders[0].waitEvent === "PgSleep" && snapshot.holders[0].transactionId, 12_000);
    observedHolder = requireHolder(ready, plan);
    record.holderIdentity = observedHolder;
    record.phase = "audit-dispatched";
    auditPromise = work.track("audit", request(`/api/purchase-orders/${encodeURIComponent(order.billNo)}/audit`,
      { method: "POST", cookie, timeoutMs: 60_000 }));
    if (mode === "winner") {
      const delayedAt = Date.now();
      await wait(2_500);
      record.observationDelayMs = Date.now() - delayedAt;
      assert(record.observationDelayMs > 2_000, "A172 must exercise observation beyond the old two-second lock");
    }
    const auditWait = await observe("audit-wait", (snapshot) => {
      assertIdentity(requireHolder(snapshot, plan), observedHolder);
      return snapshot.audits.length === 1;
    }, 12_000);
    observedAudit = requireAudit(auditWait, observedHolder);
    record.auditIdentity = observedAudit;
    record.phase = "audit-wait-confirmed";
    if (mode === "fault") throw new Error("A172_INJECTED_AFTER_AUDIT_WAIT_BEFORE_REVERSE");
    record.phase = "reverse-dispatched";
    reversePromise = work.track("reverse", request(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`,
      { method: "POST", cookie, timeoutMs: 60_000 }));
    const [holderResult, auditResult, reverseResult] = await Promise.all([holder, auditPromise, reversePromise]);
    audit = auditResult; reverse = reverseResult;
    assert(holderResult.code === 0 && !holderResult.signal && !holderResult.overflow && !holderResult.spawnError, "A172 holder did not close normally");
    receipt = parseReceipt(holderResult.stderr, plan);
    requireChainReceipt(receipt, plan, observedHolder, observedAudit);
    assert(audit.status === 200 && reverse.status === 409, "A172 forced winner responses changed", {
      auditStatus: audit.status, reverseStatus: reverse.status
    });
    record.phase = "chain-and-responses-confirmed";
  } catch (error) {
    primaryError = error;
    rememberSecrets();
    record.primaryError = safeError(error);
  } finally {
    record.dispatchedWork = await work.settle();
    record.cleanup.allDispatchedSettled = record.dispatchedWork.every((item) => item.state !== "pending");
    for (const [name, promise] of [["audit", auditPromise], ["reverse", reversePromise]]) {
      if (!promise) continue;
      try {
        const result = await promise;
        record[name] = { status: result.status, elapsedMs: result.elapsedMs };
        if (name === "audit") audit = result; else reverse = result;
      } catch (error) { record[name] = { rejected: safeError(error) }; }
    }
    if (holder) {
      try {
        const result = await holder;
        record.holderExit = { code: result.code, signal: result.signal, overflow: result.overflow,
          spawnError: result.spawnError, elapsedMs: result.elapsedMs };
        assert(result.code === 0 && !result.signal && !result.overflow && !result.spawnError, "A172 holder closure was abnormal");
        receipt = parseReceipt(result.stderr, plan);
        record.receipt = receipt;
      } catch (error) { cleanupErrors.push(safeError(error)); }
    }
    if (actor) {
      try {
        const drain = await work.track("actor-drain", allWork.track(`barrier ${mode} drain`, actor.closeAndDrainRequestFence()));
        assert(drain.state === "CLOSED" && drain.activeCount === 0, "A172 actor requests were not drained");
        record.cleanup.requestFence = drain;
      } catch (error) { rememberSecrets(); cleanupErrors.push(safeError(error)); }
    }
    if (plan) {
      try {
        const remaining = await jsonSql(`SELECT count(*)::int FROM pg_stat_activity
          WHERE application_name = ${literal(plan.applicationName)}`, "holder-absence", work);
        assert(remaining === 0, "A172 holder session remains after child closure", { remaining });
        record.cleanup.holderAbsent = true;
      } catch (error) { cleanupErrors.push(safeError(error)); }
    }
    if (actor) {
      try {
        const cleanup = await work.track("actor-cleanup", allWork.track(`barrier ${mode} cleanup`, actor.cleanup({ allowForcedRedisRelease: true })));
        assert(cleanup.closed === true, "A172 actor cleanup did not close");
        record.cleanup.actorClosed = true;
      } catch (error) { rememberSecrets(); cleanupErrors.push(safeError(error)); }
    }
    record.dispatchedWork = await work.settle();
    record.cleanup.errors = cleanupErrors;
    record.cleanup.ok = cleanupErrors.length === 0 && record.cleanup.allDispatchedSettled
      && record.cleanup.requestFence?.state === "CLOSED" && record.cleanup.holderAbsent && record.cleanup.actorClosed;
    record.finishedAt = new Date().toISOString();
    try { await writeFile(path.join(runDirectory, `${mode}-barrier.json`), JSON.stringify(record, null, 2)); }
    catch (error) {
      cleanupErrors.push(safeError(error));
      record.cleanup.ok = false;
    }
  }
  if (mode === "fault" && primaryError?.message === "A172_INJECTED_AFTER_AUDIT_WAIT_BEFORE_REVERSE"
    && record.cleanup.ok && !reversePromise && audit?.status === 200
    && receipt?.outcome === "FAIL" && receipt.reason === "BARRIER_DEADLINE") {
    assertIdentity(requireHolder(receipt.snapshot, plan), observedHolder);
    assertIdentity(requireAudit(receipt.snapshot, observedHolder), observedAudit);
    assert(receipt.snapshot.reverses.length === 0, "A172 injected fault must not dispatch reverse");
    assertIdentity(receipt.pinnedAudit, observedAudit, "A172 fault holder must retain the observed audit identity");
    record.finalSnapshot = requisitionSnapshot(requisitionNo);
    assert(record.finalSnapshot.status === "AUDITED" && Number(record.finalSnapshot.orderedQty) === 1
      && authoritativeOrderedQty(requisitionNo) === 1 && purchaseOrderStatus(order.billNo) === "AUDITED",
    "A172 fault closure must preserve the completed audit's exact source occupancy", record.finalSnapshot);
    record.expectedFailureVerified = true;
    record.businessPass = false;
    await writeFile(path.join(runDirectory, `${mode}-barrier.json`), JSON.stringify(record, null, 2));
    return { audit, reverse: null };
  }
  if (primaryError || !record.cleanup.ok) throw primaryError || new Error("A172_BARRIER_CLEANUP_FAILED");
  record.chainAndResponsesVerified = true;
  await writeFile(path.join(runDirectory, `${mode}-barrier.json`), JSON.stringify(record, null, 2));
  return { audit, reverse, record };
}

const evidence = {
  batch, runToken, startedAt: new Date().toISOString(), ok: false, barrierCases: [],
  overQuantityAudit: {},
  auditReverseRaces: [],
  forcedAuditWinner: {},
  auditedOrderDraftSaveGuard: {},
  draftPlanCancellation: {},
  multiLineSerialization: {}
};

async function run() {
await mkdir(runDirectory, { recursive: true });
await installApiSession(apiBase);
await pinBarrierSources();
const session = await requireJson("/api/system/session");
assert(session.tenant?.code === "BLD-TEST" && session.tenant?.schemaName === "public",
  "A172 concurrency regression may only write BLD-TEST/public", session.tenant);



const overQuantityRequisitionNo = `CGSQ-A172-O-${batch}`;
seedRequisition(overQuantityRequisitionNo, [10]);
const overOrderOne = await createPurchaseOrder(overQuantityRequisitionNo, [6]);
const overOrderTwo = await createPurchaseOrder(overQuantityRequisitionNo, [6]);
const overResults = await Promise.all([
  request(`/api/purchase-orders/${encodeURIComponent(overOrderOne.billNo)}/audit`, { method: "POST" }),
  request(`/api/purchase-orders/${encodeURIComponent(overOrderTwo.billNo)}/audit`, { method: "POST" })
]);
const overStatuses = overResults.map((result) => result.status).sort((left, right) => left - right);
const overSnapshot = requisitionSnapshot(overQuantityRequisitionNo);
assert(JSON.stringify(overStatuses) === JSON.stringify([200, 409]), "two over-quantity audits must serialize to one success and one conflict", { overResults });
assert(overResults.every((result) => result.elapsedMs < 10_000), "over-quantity audit must not deadlock", { overResults });
assert(Number(overSnapshot.orderedQty) === 6 && authoritativeOrderedQty(overQuantityRequisitionNo) === 6,
  "cached and authoritative ordered quantities must agree after concurrent audit", { overSnapshot });
assert([purchaseOrderStatus(overOrderOne.billNo), purchaseOrderStatus(overOrderTwo.billNo)].sort().join(",") === "AUDITED,DRAFT",
  "failed concurrent order audit must remain draft", { overOrderOne, overOrderTwo });
evidence.overQuantityAudit = {
  requisitionNo: overQuantityRequisitionNo,
  purchaseOrderNos: [overOrderOne.billNo, overOrderTwo.billNo],
  results: overResults.map(({ status, elapsedMs }) => ({ status, elapsedMs })),
  snapshot: overSnapshot
};

for (let index = 1; index <= 12; index += 1) {
  const suffix = String(index).padStart(2, "0");
  const requisitionNo = `CGSQ-A172-R-${batch}-${suffix}`;
  seedRequisition(requisitionNo, [1]);
  const order = await createPurchaseOrder(requisitionNo, [1]);
  const [auditResult, reverseResult] = await Promise.all([
    request(`/api/purchase-orders/${encodeURIComponent(order.billNo)}/audit`, { method: "POST" }),
    request(`/api/purchase-requisitions/${encodeURIComponent(requisitionNo)}/reverse`, { method: "POST" })
  ]);
  const statuses = [auditResult.status, reverseResult.status].sort((left, right) => left - right);
  const snapshot = requisitionSnapshot(requisitionNo);
  const orderStatus = purchaseOrderStatus(order.billNo);
  const authoritativeQty = authoritativeOrderedQty(requisitionNo);
  assert(JSON.stringify(statuses) === JSON.stringify([200, 409]), "order audit and requisition reverse must have exactly one winner", {
    index, auditResult, reverseResult, snapshot, orderStatus
  });
  assert(auditResult.elapsedMs < 10_000 && reverseResult.elapsedMs < 10_000, "audit/reverse race must not deadlock", {
    index, auditResult, reverseResult
  });
  if (auditResult.status === 200) {
    assert(snapshot.status === "AUDITED" && orderStatus === "AUDITED"
      && Number(snapshot.orderedQty) === 1 && authoritativeQty === 1,
    "order audit winner must leave an audited source with matching occupancy", { index, snapshot, orderStatus, authoritativeQty });
  } else {
    assert(snapshot.status === "DRAFT" && orderStatus === "DRAFT"
      && Number(snapshot.orderedQty) === 0 && authoritativeQty === 0,
    "requisition reverse winner must leave the order draft and source unoccupied", { index, snapshot, orderStatus, authoritativeQty });
  }
  evidence.auditReverseRaces.push({
    requisitionNo,
    purchaseOrderNo: order.billNo,
    auditStatus: auditResult.status,
    reverseStatus: reverseResult.status,
    snapshot,
    orderStatus
  });
}

const forcedWinnerRequisitionNo = `CGSQ-A172-W-${batch}`;
seedRequisition(forcedWinnerRequisitionNo, [1]);
const forcedWinnerOrder = await createPurchaseOrder(forcedWinnerRequisitionNo, [1]);
const { audit: forcedWinnerAudit, reverse: forcedWinnerReverse, record: forcedWinnerRecord } = await runForcedBarrier(
  forcedWinnerRequisitionNo, forcedWinnerOrder, "winner");
const forcedWinnerSnapshot = requisitionSnapshot(forcedWinnerRequisitionNo);
assert(forcedWinnerAudit.status === 200 && forcedWinnerReverse.status === 409,
  "a requisition reverse waiting behind an in-flight order audit must observe the committed audited order", {
    forcedWinnerAudit, forcedWinnerReverse, forcedWinnerSnapshot
  });
assert(forcedWinnerSnapshot.status === "AUDITED"
  && purchaseOrderStatus(forcedWinnerOrder.billNo) === "AUDITED"
  && Number(forcedWinnerSnapshot.orderedQty) === 1
  && authoritativeOrderedQty(forcedWinnerRequisitionNo) === 1,
  "forced audit-winner race must leave an audited source with matching authoritative occupancy", forcedWinnerSnapshot);
evidence.forcedAuditWinner = {
  requisitionNo: forcedWinnerRequisitionNo,
  purchaseOrderNo: forcedWinnerOrder.billNo,
  auditStatus: forcedWinnerAudit.status,
  reverseStatus: forcedWinnerReverse.status,
  snapshot: forcedWinnerSnapshot
};
forcedWinnerRecord.businessPass = true;
forcedWinnerRecord.finalSnapshot = forcedWinnerSnapshot;
await writeFile(path.join(runDirectory, "winner-barrier.json"), JSON.stringify(forcedWinnerRecord, null, 2));

// Expected failure is a separate owned fixture, never a replacement for the
// forced-winner business assertions above. It leaves the original fault visible.
const faultRequisitionNo = `CGSQ-A172-F-${batch}`;
seedRequisition(faultRequisitionNo, [1]);
const faultOrder = await createPurchaseOrder(faultRequisitionNo, [1]);
await runForcedBarrier(faultRequisitionNo, faultOrder, "fault");

const auditedOrderDraftSave = await request("/api/purchase-orders/draft", {
  method: "POST",
  body: {
    ...purchaseOrderPayload(forcedWinnerRequisitionNo, [1]),
    billNo: forcedWinnerOrder.billNo
  }
});
const guardedOrderSnapshot = requisitionSnapshot(forcedWinnerRequisitionNo);
assert(auditedOrderDraftSave.status === 409,
  "saving an already audited purchase order must fail instead of reverting it to draft", auditedOrderDraftSave);
assert(purchaseOrderStatus(forcedWinnerOrder.billNo) === "AUDITED"
  && Number(guardedOrderSnapshot.orderedQty) === 1
  && authoritativeOrderedQty(forcedWinnerRequisitionNo) === 1,
  "rejected stale draft save must preserve the audited order and matching source occupancy", guardedOrderSnapshot);
evidence.auditedOrderDraftSaveGuard = {
  requisitionNo: forcedWinnerRequisitionNo,
  purchaseOrderNo: forcedWinnerOrder.billNo,
  saveStatus: auditedOrderDraftSave.status,
  snapshot: guardedOrderSnapshot
};

const cancellationRequisitionNo = `CGSQ-A172-C-${batch}`;
seedRequisition(cancellationRequisitionNo, [10]);
const initialPush = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(cancellationRequisitionNo)}/push-down`, { method: "POST" });
const initialPlanNo = initialPush.purchasePlans?.[0]?.billNo;
assert(initialPlanNo, "initial purchase plan must be generated", initialPush);
const directOrder = await createPurchaseOrder(cancellationRequisitionNo, [1]);
await requireJson(`/api/purchase-orders/${encodeURIComponent(directOrder.billNo)}/audit`, { method: "POST" });
const blockedPlanAudit = await request(`/api/purchase-plans/${encodeURIComponent(initialPlanNo)}/audit`, { method: "POST" });
assert(blockedPlanAudit.status === 409, "full-quantity draft plan must fail after direct order consumption", blockedPlanAudit);
const deletedPlan = await request(`/api/purchase-plans/${encodeURIComponent(initialPlanNo)}`, { method: "DELETE" });
assert([200, 204].includes(deletedPlan.status), "draft purchase plan must support deletion", deletedPlan);
const deleteOperationLogCount = Number(sqlText(`
  SELECT count(*)
  FROM sys_operation_log
  WHERE target_type = 'purchase_plan'
    AND target_no = ${literal(initialPlanNo)}
    AND action_code = 'DELETE_PURCHASE_PLAN_DRAFT'
    AND success = true
`));
assert(deleteOperationLogCount === 1, "draft purchase plan deletion must write exactly one success operation log", {
  initialPlanNo, deleteOperationLogCount
});
const missingDeletedPlan = await request(`/api/purchase-plans/${encodeURIComponent(initialPlanNo)}`);
assert(missingDeletedPlan.status === 404, "deleted draft plan must no longer exist", missingDeletedPlan);
const regenerated = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(cancellationRequisitionNo)}/push-down`, { method: "POST" });
const regeneratedPlanNo = regenerated.purchasePlans?.[0]?.billNo;
assert(regeneratedPlanNo && Number(regenerated.purchasePlans[0].totalQty) === 9,
  "re-push after draft deletion must use the remaining requisition quantity", regenerated);
await requireJson(`/api/purchase-plans/${encodeURIComponent(regeneratedPlanNo)}/audit`, { method: "POST" });
const occupiedAfterPlanAudit = requisitionSnapshot(cancellationRequisitionNo);
assert(Number(occupiedAfterPlanAudit.orderedQty) === 1 && Number(occupiedAfterPlanAudit.plannedQty) === 9,
  "direct order and audited regenerated plan must share the source quantity exactly", occupiedAfterPlanAudit);
await requireJson(`/api/purchase-plans/${encodeURIComponent(regeneratedPlanNo)}/reverse`, { method: "POST" });
const releasedAfterPlanReverse = requisitionSnapshot(cancellationRequisitionNo);
assert(Number(releasedAfterPlanReverse.orderedQty) === 1 && Number(releasedAfterPlanReverse.plannedQty) === 0,
  "plan reversal must release only planned occupancy", releasedAfterPlanReverse);
evidence.draftPlanCancellation = {
  requisitionNo: cancellationRequisitionNo,
  deletedPlanNo: initialPlanNo,
  regeneratedPlanNo,
  directOrderNo: directOrder.billNo,
  blockedAuditStatus: blockedPlanAudit.status,
  deleteOperationLogCount,
  occupiedAfterPlanAudit,
  releasedAfterPlanReverse
};

const multiLineRequisitionNo = `CGSQ-A172-M-${batch}`;
seedRequisition(multiLineRequisitionNo, [5, 5]);
const multiLinePush = await requireJson(`/api/purchase-requisitions/${encodeURIComponent(multiLineRequisitionNo)}/push-down`, { method: "POST" });
const multiLinePlanNo = multiLinePush.purchasePlans?.[0]?.billNo;
assert(multiLinePlanNo && Number(multiLinePush.purchasePlans[0].lineCount) === 2, "multi-line plan fixture must contain two source lines", multiLinePush);
const multiLineOrder = await createPurchaseOrder(multiLineRequisitionNo, [5, 5]);
const [planAuditResult, orderAuditResult] = await Promise.all([
  request(`/api/purchase-plans/${encodeURIComponent(multiLinePlanNo)}/audit`, { method: "POST" }),
  request(`/api/purchase-orders/${encodeURIComponent(multiLineOrder.billNo)}/audit`, { method: "POST" })
]);
const multiLineStatuses = [planAuditResult.status, orderAuditResult.status].sort((left, right) => left - right);
const multiLineSnapshot = requisitionSnapshot(multiLineRequisitionNo);
assert(JSON.stringify(multiLineStatuses) === JSON.stringify([200, 409]), "multi-line plan/order audits must serialize without over-occupation", {
  planAuditResult, orderAuditResult, multiLineSnapshot
});
assert(planAuditResult.elapsedMs < 10_000 && orderAuditResult.elapsedMs < 10_000, "multi-line plan/order race must not deadlock", {
  planAuditResult, orderAuditResult
});
assert(
  (Number(multiLineSnapshot.plannedQty) === 10 && Number(multiLineSnapshot.orderedQty) === 0
    && purchasePlanStatus(multiLinePlanNo) === "AUDITED" && purchaseOrderStatus(multiLineOrder.billNo) === "DRAFT")
  ||
  (Number(multiLineSnapshot.plannedQty) === 0 && Number(multiLineSnapshot.orderedQty) === 10
    && purchasePlanStatus(multiLinePlanNo) === "DRAFT" && purchaseOrderStatus(multiLineOrder.billNo) === "AUDITED"),
  "multi-line serialization must leave one authoritative downstream winner", { multiLineSnapshot }
);
evidence.multiLineSerialization = {
  requisitionNo: multiLineRequisitionNo,
  purchasePlanNo: multiLinePlanNo,
  purchaseOrderNo: multiLineOrder.billNo,
  planAuditStatus: planAuditResult.status,
  orderAuditStatus: orderAuditResult.status,
  snapshot: multiLineSnapshot
};

evidence.ok = true;
}

try {
  await run();
} catch (error) {
  evidence.failure = safeError(error);
  process.exitCode = 1;
} finally {
  evidence.dispatchedWork = await allWork.settle();
  evidence.finishedAt = new Date().toISOString();
  await mkdir(runDirectory, { recursive: true });
  const output = JSON.stringify(evidence, null, 2);
  await writeFile(path.join(runDirectory, "result.json"), output);
  await writeFile(resultPath, output);
  console.log(output);
}

#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, lstat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { currentMigrationHead, assertPublishedMigrationHistory } from "./helpers/current-migration-head.mjs";
import { registerRegressionProcessTree, regressionProcessTreeIsAlive, signalRegressionProcessTree } from "./helpers/regression-process-tree.mjs";
import { readClosedLoopbackHealth } from "./helpers/regression-health-request.mjs";

const root = path.resolve(import.meta.dirname, "..");
const migrationDir = path.join(root, "backend/src/main/resources/db/migration");
const resultPath = path.join(root, "verification/a196-password-migration-regression.json");
const result = { ok: false, token: null, database: null, assertions: [], migrations: [], processes: [], cleanup: false,
  cleanupEvidence: {}, failures: [], recoveryRequired: false, privateArtifacts: [],
  limits: ["dropdb addresses a name after a separate OID/owner/marker readback; this is not an atomic server-side OID CAS. Isolation also relies on the parent exclusive regression lease and random database name.",
    "The launch fingerprint binds the run and source manifest; its health echo alone does not prove arbitrary compiled class equivalence."] };
let plan = null, head = null, sourceIdentity = null, maintenanceIdentity = null, createdIdentity = null;
let creationConfirmed = false, creationDurable = false, markerConfirmed = false, createOutcomeUncertain = false;
let dropOutcomeUncertain = false, dropAttempted = false, databaseRemoved = false, baselineConfirmed = false;
let recoveryFailed = false, processUncertain = false, healthUncertain = false, privateReady = false;
let recoverySequence = 0, phase = "initialize", signalBeingHandled = null, cleanupPromise = null, firstSnapshot = null;
const processes = [];
const pendingHealth = new Map();
const privateFailures = [];
const safeErrorCodes = new Set([
  "A196_R14_ASSERTION_FAILED", "A196_R14_BACKEND_EXITED_BEFORE_HEALTH", "A196_R14_BASELINE_UNPROVEN",
  "A196_R14_CLEANUP_UNSAFE", "A196_R14_CONTAINER_REFUSED", "A196_R14_CREATED_IDENTITY_INVALID",
  "A196_R14_CREDENTIAL_REQUIRED", "A196_R14_DATABASE_ALREADY_EXISTS", "A196_R14_DATABASE_CONNECTIONS_REMAIN",
  "A196_R14_DATABASE_NAME_REFUSED", "A196_R14_DATABASE_OWNERSHIP_UNPROVEN", "A196_R14_DATABASE_PORT_REFUSED",
  "A196_R14_DATABASE_RESIDUE_OR_REPLACEMENT", "A196_R14_DATABASE_STATE_INVALID", "A196_R14_DROP_ALREADY_ATTEMPTED",
  "A196_R14_FAILURE", "A196_R14_HEALTH_IDENTITY_REFUSED", "A196_R14_HEALTH_STATUS_REFUSED",
  "A196_R14_HEALTH_CLOSE_UNPROVEN", "A196_R14_HEALTH_BODY_TOO_LARGE", "A196_R14_HEALTH_REQUEST_TIMEOUT",
  "A196_R14_HEALTH_TIMEOUT", "A196_R14_HISTORY_INVALID", "A196_R14_HTTP_PORT_REFUSED",
  "A196_R14_INHERITED_CONFIGURATION_REFUSED", "A196_R14_INTERRUPTED", "A196_R14_LOG_PROCESS_NOT_CLOSED",
  "A196_R14_MAINTENANCE_IDENTITY_DRIFT", "A196_R14_PREVIOUS_PROCESS_NOT_CLOSED", "A196_R14_PRIVATE_DIRECTORY_REFUSED",
  "A196_R14_PRIVATE_FILE_IDENTITY_REFUSED", "A196_R14_PRIVATE_LOG_REFUSED", "A196_R14_PROCESS_NOT_REGISTERED",
  "A196_R14_PROCESS_STILL_ALIVE", "A196_R14_RECOVERY_UNAVAILABLE", "A196_R14_REDIS_BASELINE_NOT_EMPTY",
  "A196_R14_REDIS_DB_REFUSED", "A196_R14_REDIS_DELETE_REPLY_INVALID", "A196_R14_REDIS_HOST_REFUSED",
  "A196_R14_REDIS_KEY_OUTSIDE_NAMESPACE", "A196_R14_REDIS_NAMESPACE_REFUSED", "A196_R14_REDIS_PORT_REFUSED",
  "A196_R14_REDIS_RESIDUE", "A196_R14_SESSION_RESIDUE", "A196_R14_SQL_DATABASE_REFUSED",
  "A196_R14_SQL_SIZE_REFUSED", "A196_R14_USERS_INVALID", "A196_R14_WAREHOUSE_IDENTITY_INVALID",
  "ABORT_ERR", "E2BIG", "EACCES",
  "ECONNREFUSED", "ECONNRESET", "EEXIST",
  "EIO", "ENOENT", "ENOSPC",
  "EPERM", "ETIMEDOUT", "REGRESSION_PERSISTED_PROCESS_LEDGER_UNPROVEN",
  "REGRESSION_PROCESS_IDENTITY_UNPROVEN", "REGRESSION_PROCESS_OWNERSHIP_DRIFT", "REGRESSION_PROCESS_ROOT_UNPROVEN"
]);

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function literal(value) { return `'${String(value).replaceAll("'", "''")}'`; }
function demand(condition, code) { if (!condition) throw Object.assign(new Error(code), { code }); }
function check(condition, message) { demand(condition, "A196_R14_ASSERTION_FAILED"); result.assertions.push(message); }
function ensureRunning() { demand(!signalBeingHandled, "A196_R14_INTERRUPTED"); }
function safeError(error, at = phase) {
  return { phase: at, code: safeErrorCodes.has(error?.code) ? error.code : "A196_R14_FAILURE",
    status: Number.isSafeInteger(error?.status) ? error.status : null,
    signal: ["SIGTERM", "SIGKILL", "SIGINT"].includes(error?.signal) ? error.signal : null };
}
function privateError(error, depth = 0) {
  if (depth > 3) return { truncated: true };
  return { name: String(error?.name ?? "Error"), message: String(error?.message ?? error), stack: typeof error?.stack === "string" ? error.stack : null,
    stdout: error?.stdout == null ? null : String(error.stdout), stderr: error?.stderr == null ? null : String(error.stderr),
    cause: error?.cause ? privateError(error.cause, depth + 1) : null };
}
function operationError(error, at) {
  privateFailures.push({ phase: at, error: privateError(error) });
  return Object.assign(new Error("A196 R14 operation failed; private details withheld"), safeError(error, at));
}
function recordFailure(error, at = phase) {
  result.ok = false; result.failures.push(safeError(error, at));
  privateFailures.push({ phase: at, error: privateError(error) }); process.exitCode = 1;
}
function sql(databaseName, statement, at = "sql") {
  demand(plan && (databaseName === "postgres" || databaseName === plan.database), "A196_R14_SQL_DATABASE_REFUSED");
  demand(typeof statement === "string" && statement.length > 0 && Buffer.byteLength(statement, "utf8") < 120 * 1024, "A196_R14_SQL_SIZE_REFUSED");
  try {
    return execFileSync("docker", ["exec", plan.container, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", plan.user,
      "-d", databaseName, "-tAq", "-c", statement], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) { throw operationError(error, at); }
}
function redis(args, at) {
  try { return execFileSync("docker", ["exec", plan.redisContainer, "redis-cli", "-n", "0", "--raw", ...args],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { throw operationError(error, at); }
}
function validateEnvironment() {
  demand(process.env.JDY_DATABASE_PASSWORD && process.env.JDY_DATABASE_USER === "jdy", "A196_R14_CREDENTIAL_REQUIRED");
  demand(process.env.JDY_POSTGRES_CONTAINER === "jdy-erp-postgres" && process.env.JDY_REDIS_CONTAINER === "jdy-erp-redis", "A196_R14_CONTAINER_REFUSED");
  demand(!process.env.JDY_DATABASE_PORT || process.env.JDY_DATABASE_PORT === "5432", "A196_R14_DATABASE_PORT_REFUSED");
  demand(!process.env.JDY_REDIS_PORT || process.env.JDY_REDIS_PORT === "6379", "A196_R14_REDIS_PORT_REFUSED");
  demand(!process.env.JDY_REDIS_HOST || process.env.JDY_REDIS_HOST === "127.0.0.1", "A196_R14_REDIS_HOST_REFUSED");
  demand(!process.env.JDY_REDIS_DB || process.env.JDY_REDIS_DB === "0", "A196_R14_REDIS_DB_REFUSED");
  // The guard merges process.env again. Deleting fields in the requested env is insufficient.
  for (const [name, value] of Object.entries(process.env)) if (value) {
    demand(!/^(?:SPRING_|FLYWAY_|SERVER_|JDY_DB_|JDY_PASSWORD_RESET_REDIS_KEY_PREFIX$|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|MAVEN_ARGS$|MAVEN_OPTS$|MAVEN_CONFIG$|CLASSPATH$)/.test(name),
      "A196_R14_INHERITED_CONFIGURATION_REFUSED");
  }
}
async function writePrivateFile(file, contents) {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(contents); await handle.sync();
    const info = await handle.stat();
    demand(info.isFile() && info.uid === process.getuid() && (info.mode & 0o777) === 0o600 && info.nlink === 1, "A196_R14_PRIVATE_FILE_IDENTITY_REFUSED");
  } finally { await handle.close(); }
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  result.privateArtifacts.push({ path: file, sha256: sha256(bytes), bytes: bytes.length });
}
function processSummary(info) {
  return { pass: info.pass, pid: info.child?.pid ?? null, port: info.port, registered: info.registered, stopped: info.stopped,
    forcedKill: info.forcedKill, healthy: info.healthy, logPath: info.logPath, fingerprint: info.fingerprint };
}
async function persistRecovery(stage, extra = {}) {
  if (!privateReady) { recoveryFailed = true; throw Object.assign(new Error("private recovery unavailable"), { code: "A196_R14_RECOVERY_UNAVAILABLE" }); }
  try {
    const file = path.join(plan.privateDirectory, `${String(recoverySequence++).padStart(4, "0")}-${stage}.json`);
    const data = { kind: "A210-R14-private-migration-recovery", stage, generatedAt: new Date().toISOString(),
      token: plan.token, database: plan.database, ownerMarker: plan.ownerMarker, namespaces: plan.namespaces,
      sourceIdentity, maintenanceIdentity, createdIdentity, creationConfirmed, creationDurable, markerConfirmed,
      createOutcomeUncertain, dropAttempted, dropOutcomeUncertain, databaseRemoved, baselineConfirmed,
      recoveryFailed, processUncertain, healthUncertain, signalBeingHandled, processes: processes.map(processSummary), failures: privateFailures, ...extra };
    await writePrivateFile(file, `${JSON.stringify(data, null, 2)}\n`);
  } catch (error) { recoveryFailed = true; throw operationError(error, "persist-recovery"); }
}
async function captureSourceIdentity() {
  const observedHead = await currentMigrationHead(migrationDir);
  const paths = ["scripts/a196-password-migration-regression.mjs", "scripts/helpers/current-migration-head.mjs",
    "scripts/helpers/regression-health-request.mjs",
    "scripts/helpers/regression-process-tree.mjs", "backend/pom.xml", "backend/mvnw",
    "backend/src/main/resources/application.yml", "backend/src/main/resources/application-local.yml",
    ...observedHead.sourceScripts.map(script => script.startsWith("db.migration.")
      ? `backend/src/main/java/db/migration/${script.slice("db.migration.".length)}.java`
      : `backend/src/main/resources/db/migration/${script}`)];
  const files = [];
  for (const file of [...new Set(paths)].sort()) {
    const data = await readFile(path.join(root, file)); files.push({ path: file, bytes: data.length, sha256: sha256(data) });
  }
  return { head: observedHead, files, sha256: sha256(JSON.stringify({ head: observedHead, files })) };
}
function databaseStateSql() {
  const oidClause = createdIdentity ? ` OR d.oid=${literal(createdIdentity.oid)}::oid` : "";
  return `/* a196-r14-database-state */ SELECT jsonb_build_object(
    'maintenance',jsonb_build_object('databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'postmasterStartedAt',pg_postmaster_start_time()::text),
    'databases',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',d.oid::text,'name',d.datname,'owner',pg_get_userbyid(d.datdba),
      'comment',shobj_description(d.oid,'pg_database')) ORDER BY d.oid),'[]'::jsonb) FROM pg_database d WHERE d.datname=${literal(plan.database)}${oidClause}),
    'activeConnections',(SELECT count(*) FROM pg_stat_activity a WHERE a.datname=${literal(plan.database)}
      ${createdIdentity ? `OR a.datid=${literal(createdIdentity.oid)}::oid` : ""}))::text;`;
}
function readDatabaseState() {
  const state = JSON.parse(sql("postgres", databaseStateSql(), "database-state"));
  demand(state?.maintenance && /^\d+$/.test(state.maintenance.databaseOid) && typeof state.maintenance.postmasterStartedAt === "string"
    && Array.isArray(state.databases) && Number.isSafeInteger(state.activeConnections) && state.activeConnections >= 0, "A196_R14_DATABASE_STATE_INVALID");
  if (maintenanceIdentity) demand(JSON.stringify(state.maintenance) === JSON.stringify(maintenanceIdentity), "A196_R14_MAINTENANCE_IDENTITY_DRIFT");
  return state;
}
function assertOwnedDatabase() {
  demand(creationConfirmed && creationDurable && markerConfirmed && !createOutcomeUncertain && createdIdentity, "A196_R14_DATABASE_OWNERSHIP_UNPROVEN");
  const state = readDatabaseState(); assert.deepEqual(state.databases, [{ ...createdIdentity, comment: plan.ownerMarker }]); return state;
}
function scanRedisNamespace(prefix) {
  demand(plan.namespaces.includes(prefix), "A196_R14_REDIS_NAMESPACE_REFUSED");
  const output = redis(["--scan", "--pattern", `${prefix}:*`], "redis-scan");
  // Remove only redis-cli's final line terminator, never whitespace belonging to a key.
  const body = output.endsWith("\n") ? output.slice(0, -1) : output;
  const keys = body ? body.split("\n") : [];
  demand(keys.every(key => key.startsWith(`${prefix}:`) && key.length > prefix.length + 1 && !/[\0\r\n]/.test(key)), "A196_R14_REDIS_KEY_OUTSIDE_NAMESPACE");
  return [...new Set(keys)].sort();
}
async function initializeFixtures() {
  result.startedAt = new Date().toISOString();
  phase = "initialize-environment"; validateEnvironment();
  const token = randomBytes(6).toString("hex");
  plan = { token, database: `jdy_a196_fresh_${token}`, ownerMarker: `A210-R14:${token}:${randomBytes(24).toString("hex")}`,
    container: process.env.JDY_POSTGRES_CONTAINER, redisContainer: process.env.JDY_REDIS_CONTAINER, user: "jdy",
    privateDirectory: path.join(os.tmpdir(), `jdy-a210-r14-${token}`),
    namespaces: [`jdy:a196:migration:${token}:session`, `jdy:a196:{migration-${token}}:password-reset`] };
  demand(/^jdy_a196_fresh_[0-9a-f]{12}$/.test(plan.database), "A196_R14_DATABASE_NAME_REFUSED");
  result.token = token; result.database = plan.database; result.recovery = { privateDirectory: plan.privateDirectory };
  ensureRunning(); await mkdir(plan.privateDirectory, { mode: 0o700 });
  const info = await lstat(plan.privateDirectory);
  demand(info.isDirectory() && !info.isSymbolicLink() && info.uid === process.getuid() && (info.mode & 0o777) === 0o700, "A196_R14_PRIVATE_DIRECTORY_REFUSED");
  privateReady = true; await persistRecovery("intent-before-source"); ensureRunning();
  sourceIdentity = await captureSourceIdentity(); head = sourceIdentity.head;
  result.source = { sha256: sourceIdentity.sha256, files: sourceIdentity.files.length,
    scriptSha256: sourceIdentity.files.find(x => x.path === "scripts/a196-password-migration-regression.mjs").sha256 };
  ensureRunning(); phase = "baseline";
  const state = readDatabaseState(); maintenanceIdentity = state.maintenance;
  demand(state.databases.length === 0 && state.activeConnections === 0, "A196_R14_DATABASE_ALREADY_EXISTS");
  const redisBaseline = plan.namespaces.map(prefix => ({ prefix, keys: scanRedisNamespace(prefix) }));
  demand(redisBaseline.every(row => row.keys.length === 0), "A196_R14_REDIS_BASELINE_NOT_EMPTY");
  baselineConfirmed = true; await persistRecovery("empty-baseline", { redisBaseline }); ensureRunning(); await createDatabase();
}
async function createDatabase() {
  phase = "create-database"; demand(baselineConfirmed && !recoveryFailed, "A196_R14_BASELINE_UNPROVEN");
  await persistRecovery("creation-intent"); ensureRunning(); createOutcomeUncertain = true;
  try { execFileSync("docker", ["exec", plan.container, "createdb", "-U", plan.user, "-O", plan.user, plan.database],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) { throw operationError(error, "createdb"); }
  creationConfirmed = true; createOutcomeUncertain = false;
  const state = readDatabaseState(), observed = state.databases[0];
  demand(state.databases.length === 1 && observed.name === plan.database && observed.owner === plan.user && /^\d+$/.test(observed.oid) && observed.comment === null,
    "A196_R14_CREATED_IDENTITY_INVALID");
  createdIdentity = { ...observed }; await persistRecovery("created-oid-before-marker"); creationDurable = true;
  ensureRunning(); phase = "mark-database";
  assert.deepEqual(readDatabaseState().databases, [createdIdentity]);
  let markerError = null;
  try { sql("postgres", `/* a196-r14-owner-marker */ COMMENT ON DATABASE "${plan.database}" IS ${literal(plan.ownerMarker)};`, "owner-marker"); }
  catch (error) { markerError = error; }
  // Only the already durably captured created OID may resolve a lost marker receipt.
  const marked = readDatabaseState(); assert.deepEqual(marked.databases, [{ ...createdIdentity, comment: plan.ownerMarker }]);
  markerConfirmed = true; await persistRecovery("ownership-confirmed", { markerReceiptLost: markerError !== null });
  if (markerError) throw markerError;
  ensureRunning();
}
async function reserveHttpPort() {
  const server = http.createServer((_request, response) => response.end());
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  demand(port > 0 && port !== 8080 && port !== 5173, "A196_R14_HTTP_PORT_REFUSED");
  return port;
}
function launchEnvironment(port, fingerprint) {
  validateEnvironment();
  return { ...process.env, MAVEN_SKIP_RC: "true", JDY_SERVER_PORT: String(port), SERVER_PORT: String(port), SERVER_ADDRESS: "127.0.0.1",
    JDY_DB_URL: `jdbc:postgresql://127.0.0.1:5432/${plan.database}`, JDY_DB_USERNAME: plan.user, JDY_DB_PASSWORD: process.env.JDY_DATABASE_PASSWORD,
    SPRING_DATASOURCE_URL: `jdbc:postgresql://127.0.0.1:5432/${plan.database}`, SPRING_DATASOURCE_USERNAME: plan.user,
    SPRING_DATASOURCE_PASSWORD: process.env.JDY_DATABASE_PASSWORD,
    JDY_REDIS_HOST: "127.0.0.1", JDY_REDIS_PORT: "6379", SPRING_DATA_REDIS_HOST: "127.0.0.1", SPRING_DATA_REDIS_PORT: "6379",
    SPRING_PROFILES_ACTIVE: "local", SPRING_PROFILES_DEFAULT: "local", SPRING_FLYWAY_LOCATIONS: "classpath:db/migration",
    SPRING_SESSION_REDIS_NAMESPACE: plan.namespaces[0], JDY_PASSWORD_RESET_REDIS_KEY_PREFIX: plan.namespaces[1],
    JDY_PASSWORD_RESET_CLEANUP_FIXED_DELAY_MS: "3600000", JDY_PASSWORD_RESET_CLEANUP_INITIAL_DELAY_MS: "3600000",
    JDY_MASTER_DATA_IMPORT_CLEANUP_INITIAL_DELAY_MS: "3600000", JDY_DEV_BUILD_FINGERPRINT: fingerprint,
    JDY_TEST_INVENTORY_ADJUSTMENT_API_ENABLED: "false", JDY_TEST_INVENTORY_ADJUSTMENT_ALLOWED_ACCOUNT_SETS: "" };
}
async function readHealth(info) {
  const controller = new AbortController(), request = { controller, promise: null };
  pendingHealth.set(info.pass, request);
  request.promise = (async () => {
    let response;
    try { response = await readClosedLoopbackHealth(`${info.baseUrl}/api/system/health`, { signal: controller.signal }); }
    catch (error) {
      if (error?.transportClosed !== true) healthUncertain = true;
      if (signalBeingHandled) throw error;
      // Only a closed pre-header startup probe may retry. Aborting fetch alone
      // did not establish this closure and used to strand the owned database.
      if (error?.transportClosed === true && (error.code === "ECONNREFUSED" || error.healthTimedOutBeforeHeaders === true)) return null;
      healthUncertain = true; throw operationError(error, "health-fetch");
    }
    if (!response.transportClosed || !response.bodyConsumed) {
      healthUncertain = true; demand(false, "A196_R14_HEALTH_CLOSE_UNPROVEN");
    }
    const text = response.text;
    if (response.status !== 200) { healthUncertain = true; demand(false, "A196_R14_HEALTH_STATUS_REFUSED"); }
    let data;
    try { data = JSON.parse(text); } catch (error) { healthUncertain = true; throw operationError(error, "health-json"); }
    demand(data.status === "UP" && data.service === "jdy-erp" && data.devBuildFingerprint === info.fingerprint
      && data.testInventoryAdjustmentApi === false, "A196_R14_HEALTH_IDENTITY_REFUSED");
    return { status: data.status, service: data.service, fingerprint: data.devBuildFingerprint,
      bodyBytes: Buffer.byteLength(text), bodyConsumed: true, transportClosed: true };
  })();
  try { return await request.promise; }
  finally { pendingHealth.delete(info.pass); }
}
async function waitForHealth(info) {
  const deadline = Date.now() + 360_000;
  for (let attempt = 1; attempt <= 240 && Date.now() < deadline; attempt++) {
    ensureRunning();
    demand(!info.spawnError && info.child.exitCode == null, "A196_R14_BACKEND_EXITED_BEFORE_HEALTH");
    const observed = await readHealth(info);
    ensureRunning();
    if (Date.now() >= deadline) break;
    if (observed) { info.healthy = true; info.health = observed; return; }
    await sleep(Math.min(500, Math.max(0, deadline - Date.now())));
  }
  throw Object.assign(new Error("health deadline exceeded"), { code: "A196_R14_HEALTH_TIMEOUT" });
}
async function startBackend(pass) {
  phase = `migration-${pass}-start`;
  ensureRunning(); assertOwnedDatabase();
  demand(!recoveryFailed && !processUncertain && !healthUncertain && processes.every(info => info.stopped), "A196_R14_PREVIOUS_PROCESS_NOT_CLOSED");
  assert.deepEqual(await captureSourceIdentity(), sourceIdentity);
  const port = await reserveHttpPort(), fingerprint = sha256(`${plan.token}:${pass}:${sourceIdentity.sha256}`);
  const logPath = path.join(plan.privateDirectory, `migration-${pass}.log`), logFile = await open(logPath, "wx", 0o600);
  let info = null;
  try {
    const stat = await logFile.stat();
    demand(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600 && stat.nlink === 1, "A196_R14_PRIVATE_LOG_REFUSED");
    await persistRecovery(`migration-${pass}-launch-intent`, { port, fingerprint, logPath });
    ensureRunning(); assertOwnedDatabase();
    let child;
    try { child = spawn("./mvnw", ["spring-boot:run"], { cwd: path.join(root, "backend"), env: launchEnvironment(port, fingerprint),
      detached: false, stdio: ["ignore", logFile.fd, logFile.fd] }); }
    catch (error) { processUncertain = true; throw operationError(error, "spawn"); }
    info = { pass, child, port, baseUrl: `http://127.0.0.1:${port}`, logPath, fingerprint, spawnError: null,
      registered: false, stopped: false, forcedKill: false, healthy: false, stopPromise: null, logEvidence: null };
    processes.push(info); // The local handle survives registration failure.
    child.once("error", error => { info.spawnError = true; privateFailures.push({ phase: "spawn-event", error: privateError(error) }); });
    try { registerRegressionProcessTree(info); info.registered = true; }
    catch (error) { processUncertain = true; throw operationError(error, "process-register"); }
    await persistRecovery(`migration-${pass}-registered`);
  } finally {
    try { await logFile.close(); }
    catch (error) { recoveryFailed = true; throw operationError(error, "private-log-close"); }
  }
  await waitForHealth(info); ensureRunning();
  await persistRecovery(`migration-${pass}-healthy`, { health: info.health });
  return info;
}
async function waitForProcessExit(info, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (regressionProcessTreeIsAlive(info) && Date.now() < deadline) await sleep(100);
  return !regressionProcessTreeIsAlive(info);
}
async function stopBackend(info) {
  if (info.stopped) return;
  if (info.stopPromise) return info.stopPromise;
  info.stopPromise = (async () => {
    demand(info.registered, "A196_R14_PROCESS_NOT_REGISTERED");
    try {
      if (regressionProcessTreeIsAlive(info)) {
        signalRegressionProcessTree(info, "SIGTERM");
        if (!await waitForProcessExit(info, 8000)) {
          info.forcedKill = true; signalRegressionProcessTree(info, "SIGKILL");
          demand(await waitForProcessExit(info, 3000), "A196_R14_PROCESS_STILL_ALIVE");
        }
      }
      demand(!regressionProcessTreeIsAlive(info), "A196_R14_PROCESS_STILL_ALIVE"); info.stopped = true;
    } catch (error) { processUncertain = true; throw operationError(error, "process-stop"); }
  })();
  return info.stopPromise;
}
async function capturePrivateLog(info) {
  if (info.logEvidence) return info.logEvidence;
  try {
    demand(info.stopped, "A196_R14_LOG_PROCESS_NOT_CLOSED");
    const stat = await lstat(info.logPath);
    demand(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600 && stat.nlink === 1, "A196_R14_PRIVATE_LOG_REFUSED");
    const log = await readFile(info.logPath);
    info.logEvidence = { path: info.logPath, bytes: log.length, sha256: sha256(log) };
    result.privateArtifacts.push(info.logEvidence); return info.logEvidence;
  } catch (error) { recoveryFailed = true; throw operationError(error, "private-log-capture"); }
}
function sessionState() {
  assertOwnedDatabase();
  const tables = JSON.parse(sql(plan.database, `/* a196-r14-session-tables */ SELECT jsonb_build_object(
    'users',to_regclass('public.sys_user') IS NOT NULL,'scopes',to_regclass('public.sys_session_account_scope') IS NOT NULL)::text;`, "session-tables"));
  const active = tables.users ? Number(sql(plan.database, "/* a196-r14-active-sessions */ SELECT count(*) FROM public.sys_user WHERE active_session_token IS NOT NULL OR active_session_started_at IS NOT NULL;", "active-sessions")) : 0;
  const scopes = tables.scopes ? Number(sql(plan.database, "/* a196-r14-scope-count */ SELECT count(*) FROM public.sys_session_account_scope;", "scope-count")) : 0;
  demand(Number.isSafeInteger(active) && Number.isSafeInteger(scopes) && active === 0 && scopes === 0, "A196_R14_SESSION_RESIDUE");
  return { active, scopes };
}
function captureMigrationSnapshot() {
  assertOwnedDatabase();
  const observed = JSON.parse(sql(plan.database, `/* a196-r14-migration-snapshot */ SELECT jsonb_build_object(
    'history',(SELECT COALESCE(jsonb_agg(jsonb_build_object('version',version,'script',script,'type',type,'checksum',checksum,'success',success)
      ORDER BY installed_rank),'[]'::jsonb) FROM public.flyway_schema_history),
    'users',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'username',username,'password_hash',password_hash,
      'version',version,'session_generation',session_generation) ORDER BY id),'[]'::jsonb) FROM public.sys_user))::text;`, "migration-snapshot"));
  observed.sessions = sessionState(); return observed;
}
function validateMigrationHistory(history) {
  demand(Array.isArray(history) && history.length > 0, "A196_R14_HISTORY_INVALID");
  assertPublishedMigrationHistory(history, "A196 fresh classpath history");
  check(history.every(row => row.success === true && row.type === (row.script.startsWith("db.migration.") ? "JDBC" : "SQL")), "fresh history contains successful SQL and Java migrations with exact types");
  check(JSON.stringify(history.map(row => row.script)) === JSON.stringify(head.sourceScripts), "fresh SQL and Java history exactly matches all source migrations");
  check(history.at(-1).version === head.version && history.at(-1).script === head.script, "the classpath startup reaches the actual repository migration head");
  check(history.filter(row => row.version === "124" && row.script === "db.migration.V124__secure_user_passwords"
    && row.type === "JDBC" && row.success === true && row.checksum === 124196001).length === 1, "V124 Java credential migration executes with its published checksum");
}
function verifyWarehousePassword(users) {
  demand(Array.isArray(users) && users.length > 0 && new Set(users.map(row => row.id)).size === users.length, "A196_R14_USERS_INVALID");
  const rows = users.filter(row => row.username === "warehouse"); demand(rows.length === 1, "A196_R14_WAREHOUSE_IDENTITY_INVALID");
  const stored = rows[0].password_hash;
  check(typeof stored === "string" && /^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(stored), "historical warehouse seed is stored only as a v1 hash");
  const bytes = Buffer.from(stored.slice("{pbkdf2-sha256-v1}".length), "hex");
  check(timingSafeEqual(pbkdf2Sync("warehouse123", bytes.subarray(0, 16), 600_000, 32, "sha256"), bytes.subarray(16)), "legacy seed password remains usable after classpath migration");
}
async function migrate(pass) {
  const info = await startBackend(pass); phase = `migration-${pass}-stop`;
  await stopBackend(info); ensureRunning(); assertOwnedDatabase();
  const snapshot = captureMigrationSnapshot(); await persistRecovery(`migration-${pass}-snapshot`, { snapshot });
  validateMigrationHistory(snapshot.history); verifyWarehousePassword(snapshot.users);
  const log = await capturePrivateLog(info);
  result.migrations.push({ pass, driver: "spring-boot:run / classpath:db/migration", history: snapshot.history,
    userCount: snapshot.users.length, userSnapshotSha256: sha256(JSON.stringify(snapshot.users)),
    sessions: snapshot.sessions, health: info.health, processStopped: info.stopped, log });
  check(info.healthy && info.stopped && info.health.bodyConsumed, "the repository Maven entrypoint executes classpath migrations and its fresh process closes");
  return snapshot;
}
async function runBusiness() {
  firstSnapshot = await migrate(1); ensureRunning(); const second = await migrate(2);
  check(JSON.stringify(second.history) === JSON.stringify(firstSnapshot.history), "repeat classpath migration leaves complete SQL and Java history unchanged");
  check(JSON.stringify(second.users) === JSON.stringify(firstSnapshot.users), "repeat classpath migration leaves every user identity, hash, generation and version unchanged");
  result.head = { version: head.version, script: head.script, count: firstSnapshot.history.length }; result.ok = true;
}
async function run() { await initializeFixtures(); ensureRunning(); await runBusiness(); }
function cleanupPrerequisites() {
  demand(!recoveryFailed && !processUncertain && !healthUncertain && pendingHealth.size === 0
    && processes.every(info => info.registered && info.stopped), "A196_R14_CLEANUP_UNSAFE");
  assertOwnedDatabase();
}
async function cleanupRedisNamespaces() {
  const evidence = [];
  for (const prefix of plan.namespaces) {
    const item = { prefix, observed: null, deleted: 0, remaining: null, failures: [] }; evidence.push(item);
    try {
      cleanupPrerequisites(); const keys = scanRedisNamespace(prefix); item.observed = keys.length;
      await persistRecovery("redis-delete-intent", { prefix, keys }); cleanupPrerequisites();
      for (const key of keys) {
        try {
          const reply = redis(["DEL", key], "redis-delete");
          demand(/^[01]\n?$/.test(reply), "A196_R14_REDIS_DELETE_REPLY_INVALID"); item.deleted += Number(reply);
        } catch (error) { item.failures.push(safeError(error, "redis-delete")); recordFailure(error, "redis-delete"); }
      }
      item.remaining = scanRedisNamespace(prefix).length; demand(item.remaining === 0, "A196_R14_REDIS_RESIDUE");
    } catch (error) { item.failures.push(safeError(error, "redis-cleanup")); recordFailure(error, "redis-cleanup"); }
  }
  return evidence;
}
async function dropOwnedDatabase() {
  cleanupPrerequisites(); const sessions = sessionState();
  demand(assertOwnedDatabase().activeConnections === 0, "A196_R14_DATABASE_CONNECTIONS_REMAIN");
  await persistRecovery("database-drop-intent", { sessions }); cleanupPrerequisites();
  demand(assertOwnedDatabase().activeConnections === 0, "A196_R14_DATABASE_CONNECTIONS_REMAIN");
  demand(!dropAttempted, "A196_R14_DROP_ALREADY_ATTEMPTED"); dropAttempted = true; dropOutcomeUncertain = true;
  let failure = null;
  try {
    execFileSync("docker", ["exec", plan.container, "dropdb", "-U", plan.user, "--if-exists", "--force", plan.database],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); dropOutcomeUncertain = false;
  } catch (error) { failure = operationError(error, "dropdb"); }
  const after = readDatabaseState(); databaseRemoved = after.databases.length === 0 && after.activeConnections === 0;
  await persistRecovery("database-drop-observed", { after });
  demand(databaseRemoved, "A196_R14_DATABASE_RESIDUE_OR_REPLACEMENT");
  if (failure) throw failure; // Absence does not manufacture a successful receipt or permit retry.
}
async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    phase = "cleanup";
    const attempt = async (at, operation) => { try { return await operation(); } catch (error) { recordFailure(error, at); return null; } };
    if (privateReady) await attempt("recovery-before-cleanup", () => persistRecovery("before-cleanup"));
    for (const request of pendingHealth.values()) request.controller.abort();
    for (const info of processes) await attempt("stop-backend", () => stopBackend(info));
    for (const request of [...pendingHealth.values()]) await attempt("settle-health", () => request.promise);
    for (const info of processes) if (info.stopped) await attempt("capture-private-log", () => capturePrivateLog(info));
    let redisEvidence = [];
    if (creationConfirmed && creationDurable && markerConfirmed && !createOutcomeUncertain) {
      try { cleanupPrerequisites(); redisEvidence = await cleanupRedisNamespaces(); await dropOwnedDatabase(); }
      catch (error) { recordFailure(error, "owned-resource-cleanup"); }
    }
    result.processes = processes.map(processSummary);
    result.cleanupEvidence = { creationConfirmed, creationDurable, markerConfirmed, createOutcomeUncertain, dropAttempted,
      dropOutcomeUncertain, databaseRemoved, processUncertain, healthUncertain, pendingHealth: pendingHealth.size,
      allProcessesStopped: processes.every(info => info.registered && info.stopped), redis: redisEvidence, recoveryFailed,
      databaseOid: createdIdentity?.oid ?? null, ownershipMarkerSha256: plan ? sha256(plan.ownerMarker) : null };
    const noCreatedResource = !creationConfirmed && !createOutcomeUncertain && processes.length === 0;
    result.cleanup = !recoveryFailed && !processUncertain && !healthUncertain && pendingHealth.size === 0
      && (noCreatedResource || (databaseRemoved && !dropOutcomeUncertain && redisEvidence.length === 2
        && redisEvidence.every(row => row.remaining === 0 && row.failures.length === 0)));
    result.recoveryRequired = !result.cleanup && (creationConfirmed || createOutcomeUncertain || processes.length > 0);
    if (privateReady) await attempt("recovery-final", () => persistRecovery("final-state", { result }));
    result.cleanupEvidence.recoveryFailed = recoveryFailed;
    if (recoveryFailed) { result.cleanup = false; result.recoveryRequired = creationConfirmed || createOutcomeUncertain || processes.length > 0; }
    if (!result.cleanup || signalBeingHandled || result.failures.length) { result.ok = false; process.exitCode = 1; }
  })();
  return cleanupPromise;
}
function onSignal(signal) {
  signalBeingHandled ||= signal; result.ok = false; process.exitCode = 1;
  for (const request of pendingHealth.values()) request.controller.abort();
}
async function finalizeResult() {
  const runDirectory = plan ? path.join(root, "verification/a196-migration", plan.token) : null;
  const runResultPath = runDirectory ? path.join(runDirectory, "result.json") : null;
  result.artifacts = { result: runResultPath, fixedResult: resultPath };
  try {
    if (runDirectory) await mkdir(runDirectory, { recursive: true });
    await mkdir(path.dirname(resultPath), { recursive: true });
    result.generatedAt = new Date().toISOString(); result.signal = signalBeingHandled;
    const output = `${JSON.stringify(result, null, 2)}\n`;
    if (runResultPath) {
      const file = await open(runResultPath, "wx", 0o600);
      try { await file.writeFile(output); } finally { await file.close(); }
    }
    const file = await open(resultPath, "w", 0o600);
    try { await file.writeFile(output); } finally { await file.close(); }
    process.stdout.write(output);
  } catch (error) {
    recordFailure(error, "result-write"); result.generatedAt = new Date().toISOString(); result.signal = signalBeingHandled;
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
}

// A210-R14 actual driver: initialization, signals, both migrations and cleanup share this boundary.
process.on("SIGINT", () => onSignal("SIGINT"));
process.on("SIGTERM", () => onSignal("SIGTERM"));
try {
  await run();
} catch (error) {
  recordFailure(error);
} finally {
  try { await cleanup(); } catch (error) { recordFailure(error, "cleanup-driver"); }
  await finalizeResult();
}

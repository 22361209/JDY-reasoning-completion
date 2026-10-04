#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture, loginAs, openPasswordChange, logoutApiSession,
  captureRedisSessionForCookie, verifyRedisSessionReleased, captureUserSessionInvariant } from './helpers/regression-auth.mjs';
import { encodePassword } from './helpers/password-hash.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container = process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database = process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const user = process.env.JDY_DATABASE_USER || 'jdy';
const token = randomBytes(8).toString('hex');
const username = `a196_${token}`, displayName = `A196 密码验收 ${token}`;
const oldPassword = ` A196!a${randomBytes(14).toString('hex')}中 `;
const changedPassword = ` A196!b${randomBytes(14).toString('hex')}文 `;
const resetPassword = ` A196!c${randomBytes(14).toString('hex')}新 `;
const startedAt = new Date().toISOString();
const screenshotDir = path.join(root, 'verification/a196', token);
const recoveryDirectory = path.join('/tmp', `jdy-a210-r13-${token}`);
const result = { ok: false, token, username, displayName, startedAt, assertions: [], cleanup: false, viewport: { width: 1440, height: 900 }, artifacts: {}, cleanupEvidence: {} };
const tables = { users: 'sys_user', roles: 'sys_user_role', grants: 'sys_user_account_set', scopes: 'sys_session_account_scope', logs: 'sys_operation_log' };
// This selector inspects only the frozen failed incident, not arbitrary captures.
const inspectionIncident = {
  captureDirectory: '/tmp/a210-r13-preserved-53b8a22b34fe4dc4b4ce9ec04dcc9b49',
  runId: '1109736264e249ec8bea51c6cf5a8bbe', token: '922450c2f473d5c2', userId: '2ba52fa4-df6f-4e91-afbb-4baa9aab8595',
  rootDigest: '40d9fcf8664abc451dd9b978a94a66d8b842fb7379834b6238bf8a7901942d92',
  sourceSha256: '75eaa04dae847ce0f719b1b65c4b1db35ed09986a0230978e20673e24934193e',
  files: {
    'runner.json': '5e6fafb1fb32b6639ace2d9a3a8353be48abcced2195475fd4f6a21a9f7517a9',
    'current-child-result.json': '962256e07baa68b0267aa6664142b0652c35e77b03a6ee88783ed216cffd262e',
    'execution-baseline.json': 'd23a94cc792111d50dda23feeebe0000c08f30969c8bd51b8c88b44293e6e0b6',
    'recovery-inventory.json': 'e8c473a39ead6c1a820da961024c4a160a43fee1ef2ad1b96de4752bd1168314'
  },
  recoveryStages: ['intent-before-actor', 'admin-created', 'creation-intent', 'creation-attempt',
    'creation-readback-observed', 'creation-source-confirmed', 'first-login-observed', 'first-login',
    'first-session-proof', 'failure-before-cleanup', 'before-cleanup', 'final-state']
};
const recoveryIncident = {
  runId: '5336654d59ea4eb1a25a5997d6b522e2', inspectionRunId: '774e731fa89640359bf9100a15f0b71a', inspectionToken: '2c562635b3e6a261',
  inspectionSourceSha256: '90a28452ab5b63340e5604780df773dc8ef90152f8441002ba83eb5e60f73f76',
  changeLogId: '8edfeb55-af6e-4dc6-b483-3f193fc3041a',
  files: {
    inspectionRunner: { path: '/tmp/a210-r13-inspection-preserved-2d8bc43bc612469aa2e4ad791806025c/runner.json', sha256: '1ba168f45e5be2354e53adfa75c172f1c93c3edf8990a57e5dd8bf7afc162299', bytes: 18817 },
    inspectionChild: { path: '/tmp/a210-r13-inspection-preserved-2d8bc43bc612469aa2e4ad791806025c/current-child-result.json', sha256: '665930f53f39290293f57ec49825298e0a86746909f62357f418c2bf8b6cb8f4', bytes: 5659 },
    inspectionSnapshot: { path: '/tmp/jdy-a210-r13-inspect-2c562635b3e6a261/snapshot.json', sha256: '9b26822186e1a1098ad04045fa8289ceeccb2bc1d7427418e5afe9510a11adc7', bytes: 25981 },
    inspectionBinding: { path: '/tmp/a210-r13-inspection-preserved-2d8bc43bc612469aa2e4ad791806025c/review-binding.json', sha256: '38fb872c775de1f3e10e12e28e3ec85f1045ebb146366d5a6dc7d79fcf21c868', bytes: 3679 },
    quiescence: { path: '/tmp/a210-r13-quiescence-868a23cac1864732bb167e0ba1ff5c6c/receipt.json', sha256: '2f475fb63922a6e322e1d269172e3270e5f5b5534b26b7878daf39078b34b61c', bytes: 5419 },
    newApplicationState: { path: '/tmp/a210-r13-quiescence-868a23cac1864732bb167e0ba1ff5c6c/new-application-state.json', sha256: '98e69e1d12379942d09aa889ee32518311764a5dacef2294290e2232eb81f1a4', bytes: 1066 },
    runtimeState: { path: '/tmp/a210-r13-quiescence-868a23cac1864732bb167e0ba1ff5c6c/runtime-state.json', sha256: '38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d', bytes: 21621 }
  }
};
// Exact stored body produced by the frozen V124 Java migration. The sole
// supported application trigger validates INSERT/UPDATE; it never runs on DELETE.
const securePasswordFunctionBody = `
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = '{disabled}' OR
        NEW.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential storage format';
    END IF;
    RETURN NEW;
END;
`;
const secrets = new Set([oldPassword, changedPassword, resetPassword]), hashes = new Set(), cookies = new Map(), adminCookies = new Set();
const pendingRequests = new Set(), browserRequests = new Map(), knownLogs = new Map(), knownScopeTokens = new Set();
const expectedLogs = [], pendingMutations = [];
const browserObservedRequests = new Map(), credentialRequests = [], normalPrivateFailures = [];
const browserDiagnostics = { phase: 'initialization', phases: [], requests: [], observers: [], failures: [], truncated: false, drainFailed: false };
let browserSequence = 0, credentialCursor = 0;
let admin = null, browser = null, context = null, userId = '', adminCookie = '';
let metadata = null, dependencies = null, creationSnapshot = null, latestSnapshot = null, finalSnapshot = null, observedSnapshot = null;
let creationAttempted = false, creationResponseSettled = false, createTransportSettled = false, createOutcomeUncertain = false;
let requestOutcomeUncertain = false, clientClosureFailed = false, recoveryFailed = false, cleanupSqlUncertain = false;
let recoveryIndex = 0, recoveryReady = false, cleanupPromise = null;
let expectedVersion = 0, expectedGeneration = 0, expectedFailedLogins = 0, expectedPassword = oldPassword, expectedActive = false;
const nativeFetch = globalThis.fetch.bind(globalThis);

function requireCondition(value, label) {
  if (!value) { const error = new Error(`A196 ${label}`); error.a196Safe = true; throw error; }
}
function check(value, label) {
  requireCondition(value, label); result.assertions.push(label);
}
function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}
function identifier(value) {
  requireCondition(/^[a-z][a-z0-9_]{0,62}$/.test(value), 'unsafe SQL identifier'); return `"${value}"`;
}
function uuidList(values) {
  requireCondition(values.every(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)), 'invalid source UUID');
  return values.length ? values.map(value => `${literal(value)}::uuid`).join(',') : 'NULL::uuid';
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function same(left, right) {
  return canonical(left) === canonical(right);
}
function sanitized(value) {
  for (const secret of admin?.sensitiveArtifactValues() ?? []) if (secret) secrets.add(secret);
  for (const value of [...cookies.keys(), ...adminCookies]) secrets.add(value);
  let text = String(value);
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) text = text.replaceAll(secret, '[redacted]').replaceAll(JSON.stringify(secret).slice(1, -1), '[redacted]');
  return text;
}
function safeError(error) {
  return { kind: ['TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'Error',
    message: error?.a196Safe === true ? sanitized(error.message).slice(0, 500) : 'A196 operation failed; private recovery evidence retained',
    ...(typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code) ? { code: error.code } : {}),
    ...(Number.isInteger(error?.status) ? { status: error.status } : {}) };
}
function sql(statement, { expectedRefusal = false } = {}) {
  requireCondition(typeof statement === 'string' && Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'controlled SQL exceeds the safe UTF8 argv size');
  try {
    return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', database, '-c', statement],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch (error) {
    const primaryDiagnostic = String(error?.stderr ?? '').split(/\r?\n/).find(line => line.trim().length > 0) ?? '';
    const refusal = expectedRefusal && [1, 3].includes(error?.status) && /^ERROR:[ \t]+A196_R13_EXPECTED_OWNERSHIP_REFUSAL$/.test(primaryDiagnostic);
    const failure = new Error(refusal ? 'A196 database rejected the exact ownership probe' : 'A196 controlled SQL operation failed');
    failure.a196Safe = true;
    if (refusal) failure.code = 'A196_OWNERSHIP_REFUSED';
    else if (typeof error?.code === 'string' && error.code !== 'A196_OWNERSHIP_REFUSED' && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)) failure.code = error.code;
    if (Number.isInteger(error?.status)) failure.status = error.status;
    throw failure;
  }
}
function jsonSql(statement) {
  return JSON.parse(sql(statement));
}
async function persistRecovery(stage) {
  try {
    requireCondition(recoveryReady, 'private recovery directory is unavailable');
    const filename = path.join(recoveryDirectory, `${String(recoveryIndex++).padStart(4, '0')}-${stage}.json`);
    const source = JSON.stringify({ token, stage, capturedAt: new Date().toISOString(), startedAt, username, displayName,
      container, database, schema: 'public', intendedRole: 'WAREHOUSE', intendedAccountSet: 'BLD-TEST',
      // These raw credentials and complete rows remain outside verification/.
      suppliedCredentials: { oldPassword, changedPassword, resetPassword }, metadata, dependencies,
      actor: admin ? { userId: admin.userId, username: admin.username, generation: admin.requestFenceGeneration } : null,
      userId, creationAttempted, creationResponseSettled, createTransportSettled, createOutcomeUncertain,
      requestOutcomeUncertain, clientClosureFailed, cleanupSqlUncertain, creationSnapshot, latestSnapshot, finalSnapshot, observedSnapshot,
      expectedVersion, expectedGeneration, expectedFailedLogins, expectedActive, expectedLogs, pendingMutations,
      sessions: [...cookies].map(([cookie, proof]) => ({ cookie, ...proof })), knownScopeTokens: [...knownScopeTokens], cleanupEvidence: result.cleanupEvidence,
      browserDiagnostics, normalPrivateFailures }, null, 2) + '\n';
    await writeFile(filename, source, { flag: 'wx', mode: 0o600 });
    result.recovery = { privateDirectory: recoveryDirectory, path: filename, sha256: createHash('sha256').update(source).digest('hex') };
  } catch (error) { recoveryFailed = true; throw error; }
}
function metadataSnapshotSql() {
  const targets = Object.values(tables).map(table => `${literal(`public.${table}`)}::regclass`).join(',');
  return `/* A196 metadata */ SELECT jsonb_build_object(
    'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity
      OR EXISTS(SELECT 1 FROM pg_rewrite r WHERE r.ev_class=c.oid)
      OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
      'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',t.oid::text,'name',t.tgname,'definition',pg_get_triggerdef(t.oid),
        'type',t.tgtype,'enabled',t.tgenabled,'columns',ARRAY(SELECT a.attname FROM unnest(t.tgattr) WITH ORDINALITY x(attnum,position)
          JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=x.attnum ORDER BY x.position),
        'args',encode(t.tgargs,'hex'),'when',pg_get_expr(t.tgqual,t.tgrelid),'oldTable',t.tgoldtable,'newTable',t.tgnewtable,
        'constraintOid',t.tgconstraint::text,'deferrable',t.tgdeferrable,'initiallyDeferred',t.tginitdeferred,
        'function',jsonb_build_object('oid',p.oid::text,'schema',n.nspname,'name',p.proname,'owner',pg_get_userbyid(p.proowner),
          'language',l.lanname,'kind',p.prokind,'returns',format_type(p.prorettype,NULL),'securityDefiner',p.prosecdef,
          'leakproof',p.proleakproof,'strict',p.proisstrict,'returnsSet',p.proretset,'volatility',p.provolatile,'parallel',p.proparallel,
          'argumentCount',p.pronargs,'argumentDefaults',p.pronargdefaults,'argumentTypes',p.proargtypes::text,
          'defaultExpression',p.proargdefaults::text,'variadic',p.provariadic::text,'support',p.prosupport::oid::text,
          'config',p.proconfig,'source',p.prosrc,'binary',p.probin,'sqlBody',p.prosqlbody::text,
          'allArgTypes',p.proallargtypes,'argModes',p.proargmodes,'argNames',p.proargnames,'definition',pg_get_functiondef(p.oid))) ORDER BY t.tgname),'[]'::jsonb)
        FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
        WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
      'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)) ORDER BY c.relname) FROM pg_class c WHERE c.oid IN (${targets})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'definition',pg_get_constraintdef(f.oid),'schema',n.nspname,'table',c.relname,
      'column',a.attname,'targetColumn',b.attname,'width',array_length(f.conkey,1),'targetWidth',array_length(f.confkey,1),'unsafe',c.relkind<>'r' OR c.relrowsecurity OR c.relforcerowsecurity) ORDER BY f.oid),'[]'::jsonb)
      FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=f.conkey[1] LEFT JOIN pg_attribute b ON b.attrelid=f.confrelid AND b.attnum=f.confkey[1]
      WHERE f.contype='f' AND f.confrelid IN (${targets})),
    'logSchemas',(SELECT jsonb_agg(schemaname ORDER BY schemaname) FROM pg_tables WHERE tablename='sys_operation_log'))`;
}
function validateMetadata(value) {
  requireCondition(value.tables.length === 5 && value.tables.every(row => Object.values(tables).includes(row.name) && !row.unsafe), 'unsupported identity table or deletion side effect');
  for (const table of value.tables) {
    requireCondition(Array.isArray(table.triggers) && table.triggers.length === (table.name === 'sys_user' ? 1 : 0), 'unknown or missing identity trigger');
    if (table.name !== 'sys_user') continue;
    const trigger = table.triggers[0], implementation = trigger.function;
    requireCondition(/^\d+$/.test(trigger.oid) && trigger.name === 'trg_sys_user_secure_password' && trigger.type === 23 && trigger.enabled === 'O'
      && same(trigger.columns, ['password_hash']) && trigger.args === '' && trigger.when === null
      && trigger.oldTable === null && trigger.newTable === null && trigger.constraintOid === '0'
      && trigger.deferrable === false && trigger.initiallyDeferred === false && typeof trigger.definition === 'string',
    'V124 password trigger shape changed');
    requireCondition(implementation && /^\d+$/.test(implementation.oid)
      && implementation.schema === 'public' && implementation.name === 'jdy_require_secure_user_password' && implementation.owner === user
      && implementation.language === 'plpgsql' && implementation.kind === 'f' && implementation.returns === 'trigger'
      && implementation.securityDefiner === false && implementation.leakproof === false && implementation.strict === false && implementation.returnsSet === false
      && implementation.volatility === 'v' && implementation.parallel === 'u' && implementation.argumentCount === 0 && implementation.argumentDefaults === 0
      && implementation.argumentTypes === '' && implementation.defaultExpression === null && implementation.variadic === '0' && implementation.support === '0'
      && same(implementation.config, ['search_path=pg_catalog']) && implementation.source === securePasswordFunctionBody
      && implementation.binary === null && implementation.sqlBody === null && implementation.allArgTypes === null && implementation.argModes === null && implementation.argNames === null
      && typeof implementation.definition === 'string', 'V124 password trigger function changed');
  }
  requireCondition(value.foreignKeys.every(row => !row.unsafe && row.width === 1 && row.targetWidth === 1 && ['id', 'session_token'].includes(row.targetColumn)), 'unknown composite or masked identity dependency');
  for (const row of value.foreignKeys) { identifier(row.schema); identifier(row.table); identifier(row.column); }
  requireCondition(value.logSchemas.includes('public'), 'public operation log schema missing');
  value.logSchemas.forEach(identifier);
}
function dependencySql() {
  return `/* A196 dependencies */ SELECT jsonb_build_object('role',(SELECT to_jsonb(r) FROM public.sys_role r WHERE code='WAREHOUSE' AND enabled),
    'accountSet',(SELECT to_jsonb(a) FROM public.sys_account_set a WHERE code='BLD-TEST' AND schema_name='public' AND enabled))`;
}
function identitySnapshotSql(targetIdentity = {}) {
  const selectedUsername = targetIdentity.username ?? username, selectedUserId = targetIdentity.userId ?? userId;
  const grantIds = targetIdentity.grantIds ?? creationSnapshot?.grants.map(row => row.id) ?? [];
  const logIds = targetIdentity.logIds ?? [...knownLogs.keys()], scopeTokens = targetIdentity.scopeTokens ?? [...knownScopeTokens];
  const selectedMetadata = targetIdentity.metadata ?? metadata;
  const userFilter = `username=${literal(selectedUsername)}${selectedUserId ? ` OR id=${literal(selectedUserId)}::uuid` : ''}`;
  const userIds = `SELECT id FROM public.sys_user WHERE ${userFilter}`;
  const target = selectedUserId ? `${literal(selectedUserId)}::uuid` : 'NULL::uuid';
  const confirmedIds = [...new Set([...(selectedUserId ? [selectedUserId] : []), ...grantIds, ...logIds, ...scopeTokens])];
  const logFilter = `operated_by IN (${userIds}) OR operated_by=${target} OR actor_username=${literal(selectedUsername)} OR target_id IN (${userIds}) OR target_id=${target} OR target_no=${literal(selectedUsername)}`;
  const filters = {
    users: userFilter,
    roles: `user_id IN (${userIds}) OR user_id=${target}`,
    grants: `user_id IN (${userIds}) OR user_id=${target} OR id IN (${uuidList(grantIds)})`,
    scopes: `user_id IN (${userIds}) OR user_id=${target} OR session_token IN (${uuidList(scopeTokens)})`,
    logs: `${logFilter} OR id IN (${uuidList(logIds)})`
  };
  const fields = Object.entries(tables).map(([key, table]) => `${literal(key)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${identifier(table)} r WHERE ${filters[key]})`);
  const refs = new Map();
  for (const dependency of selectedMetadata?.foreignKeys ?? []) if (!(dependency.schema === 'public' && Object.values(tables).includes(dependency.table))) {
    const name = `${dependency.schema}.${dependency.table}`;
    if (!refs.has(name)) refs.set(name, { schema: dependency.schema, table: dependency.table, predicates: new Set() });
    refs.get(name).predicates.add(`${identifier(dependency.column)} IN (SELECT id FROM a196_owned_ids)`);
  }
  for (const schema of selectedMetadata?.logSchemas ?? []) if (schema !== 'public') refs.set(`${schema}.sys_operation_log`, { schema, table: 'sys_operation_log', predicates: new Set([logFilter]) });
  const entries = [...refs].sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) => `(${literal(name)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM ${identifier(row.schema)}.${identifier(row.table)} r WHERE ${[...row.predicates].join(' OR ')}))`);
  fields.push(`'references',${entries.length ? `(SELECT jsonb_object_agg(d.name,d.data) FROM (VALUES ${entries.join(',')}) d(name,data))` : "'{}'::jsonb"}`);
  return `/* A196 identity snapshot */ WITH a196_owned_ids AS (SELECT id FROM public.sys_user WHERE ${userFilter}
    UNION SELECT id FROM public.sys_user_account_set WHERE ${filters.grants} UNION SELECT id FROM public.sys_operation_log WHERE ${filters.logs}
    UNION SELECT session_token FROM public.sys_session_account_scope WHERE ${filters.scopes}
    UNION SELECT unnest(ARRAY[${uuidList(confirmedIds)}]::uuid[])) SELECT jsonb_build_object(${fields.join(',')})`;
}
function lockTablesSql(expectedMetadata = metadata) {
  const names = new Set(Object.values(tables).map(table => `public.${table}`));
  for (const row of expectedMetadata?.foreignKeys ?? []) names.add(`${row.schema}.${row.table}`);
  for (const schema of expectedMetadata?.logSchemas ?? []) names.add(`${schema}.sys_operation_log`);
  return [...names].sort().map(name => `LOCK TABLE ${name.split('.').map(identifier).join('.')} IN SHARE ROW EXCLUSIVE MODE;`).join('\n');
}
function metadataCasSql(expectedMetadata = metadata) {
  return `IF (${metadataSnapshotSql()}) IS DISTINCT FROM ${literal(JSON.stringify(expectedMetadata))}::jsonb THEN RAISE EXCEPTION 'A196 identity metadata changed'; END IF;`;
}
function lockedSnapshot(targetIdentity = {}) {
  const expectedMetadata = targetIdentity.metadata ?? metadata;
  return jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql(expectedMetadata)}
    DO $a196_read$ BEGIN ${metadataCasSql(expectedMetadata)} END $a196_read$; ${identitySnapshotSql(targetIdentity)}; COMMIT;`);
}
function passwordMatches(password, encoded) {
  if (!/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length), 'hex');
  return timingSafeEqual(pbkdf2Sync(password, bytes.subarray(0, 16), 600_000, 32, 'sha256'), bytes.subarray(16));
}
function expectedReferenceKeys() {
  return [...new Set([...(metadata?.foreignKeys ?? []).filter(row => !(row.schema === 'public' && Object.values(tables).includes(row.table))).map(row => `${row.schema}.${row.table}`),
    ...(metadata?.logSchemas ?? []).filter(schema => schema !== 'public').map(schema => `${schema}.sys_operation_log`)])].sort();
}
function validateReferences(snapshot) {
  requireCondition(same(Object.keys(snapshot).sort(), ['users', 'roles', 'grants', 'scopes', 'logs', 'references'].sort()), 'identity snapshot shape changed');
  requireCondition(snapshot.references && same(Object.keys(snapshot.references).sort(), expectedReferenceKeys())
    && Object.values(snapshot.references).every(rows => Array.isArray(rows) && rows.length === 0), 'unknown identity dependency or external operation log');
}
function emptySnapshot(snapshot) {
  validateReferences(snapshot);
  return Object.keys(tables).every(key => snapshot[key].length === 0);
}
function recordResponse(event, status) {
  if (!event) return;
  requireCondition(['create', 'login', 'change', 'reset', 'logout'].includes(event), 'unexpected credential operation');
  if (event === 'logout' && status === 200 && !expectedActive) return;
  if (event === 'create' && status === 200) {
    requireCondition(expectedVersion === 0, 'create response cannot be replayed');
    expectedVersion = 1; expectedLogs.push({ actor: 'admin', action: 'CREATE_USER', success: true }); return;
  }
  if (event === 'login' && [200, 401].includes(status)) {
    pendingMutations.push(status === 200 ? 'login' : 'failed-login');
    expectedVersion += 1; expectedFailedLogins = status === 200 ? 0 : expectedFailedLogins + 1;
    if (status === 200) expectedActive = true;
    expectedLogs.push({ actor: status === 200 ? 'self' : 'anonymous', action: 'LOGIN', success: status === 200 }); return;
  }
  if (event === 'change' && [200, 400].includes(status)) {
    if (status === 200) { pendingMutations.push('change'); expectedVersion += 1; expectedGeneration += 1; expectedPassword = changedPassword; expectedActive = false; }
    expectedLogs.push({ actor: 'self', action: 'CHANGE_OWN_PASSWORD', success: status === 200 }); return;
  }
  if (event === 'reset' && status === 200) {
    pendingMutations.push('reset');
    expectedVersion += 1; expectedGeneration += 1; expectedPassword = resetPassword; expectedFailedLogins = 0; expectedActive = false;
    expectedLogs.push({ actor: 'admin', action: 'RESET_PASSWORD', success: true }); return;
  }
  requireCondition(false, 'unexpected credential operation status');
}
function validateLogs(rows) {
  const actual = [];
  requireCondition(new Set(rows.map(row => row.id)).size === rows.length, 'duplicate operation log identity');
  requireCondition([...knownLogs.keys()].every(id => rows.some(row => row.id === id)), 'previously confirmed log identity disappeared or was replaced');
  for (const row of rows) {
    uuidList([row.id]);
    requireCondition(row.module_code === 'SYSTEM' && row.target_type === 'sys_user' && row.target_id === userId, 'unknown log target or module');
    let actor;
    if (row.actor_type === 'USER' && row.operated_by === userId && row.actor_username === username) actor = 'self';
    else if (row.actor_type === 'USER' && row.operated_by === admin.userId && row.actor_username === admin.username) actor = 'admin';
    else if (row.actor_type === 'ANONYMOUS' && row.operated_by == null && row.actor_username == null) actor = 'anonymous';
    requireCondition(actor && [username, ''].includes(row.target_no), 'unknown log actor or target number');
    if (knownLogs.has(row.id)) requireCondition(same(row, knownLogs.get(row.id)), 'previously confirmed full log row changed');
    actual.push({ actor, action: row.action_code, success: row.success });
  }
  requireCondition(same(actual.map(canonical).sort(), expectedLogs.map(canonical).sort()), 'complete operation log fact set differs from completed requests');
  const encoded = JSON.stringify(rows);
  for (const secret of secrets) requireCondition(!encoded.includes(secret), 'operation logs disclose a supplied credential');
  requireCondition(!encoded.includes('{pbkdf2-sha256-v1}'), 'operation logs disclose a stored credential');
}
function validateCreation(snapshot) {
  validateReferences(snapshot);
  requireCondition(snapshot.users.length === 1 && snapshot.roles.length === 1 && snapshot.grants.length === 1 && snapshot.scopes.length === 0, 'initial ordinary identity relation set changed');
  const row = snapshot.users[0], grant = snapshot.grants[0];
  const expected = { id: row.id, username, display_name: displayName, password_hash: row.password_hash, enabled: true,
    created_at: row.created_at, created_by: null, updated_at: row.created_at, updated_by: null, version: 1,
    failed_login_count: 0, locked_until: null, last_login_at: null, active_session_token: null, active_session_started_at: null,
    last_session_replaced_at: null, session_generation: 0, default_account_set_id: dependencies.accountSet.id };
  uuidList([row.id, grant.id]);
  requireCondition(same(row, expected) && passwordMatches(oldPassword, row.password_hash), 'ordinary creation full row or initial random credential changed');
  requireCondition(Number.isFinite(Date.parse(row.created_at)) && Date.parse(row.created_at) >= Date.parse(startedAt), 'ordinary creation timestamp predates intent');
  requireCondition(same(snapshot.roles, [{ user_id: row.id, role_id: dependencies.role.id }]), 'ordinary creation role set changed');
  requireCondition(same(grant, { id: grant.id, user_id: row.id, account_set_id: dependencies.accountSet.id, role_code: 'MEMBER', is_default: true, enabled: true,
    created_at: row.created_at, updated_at: row.created_at, version: 0, employee_code: null }), 'ordinary creation account grant changed');
  userId = row.id;
  validateLogs(snapshot.logs);
  hashes.add(row.password_hash); secrets.add(row.password_hash);
}
function validateIdentityOwnership(snapshot) {
  validateReferences(snapshot);
  requireCondition(creationSnapshot && snapshot.users.length === 1, 'confirmed ordinary identity missing');
  const row = snapshot.users[0], initial = creationSnapshot.users[0];
  const mutable = new Set(['password_hash', 'failed_login_count', 'locked_until', 'last_login_at', 'active_session_token', 'active_session_started_at', 'last_session_replaced_at', 'session_generation', 'updated_at', 'version']);
  requireCondition(same(Object.keys(row).sort(), Object.keys(initial).sort())
    && Object.keys(initial).filter(key => !mutable.has(key)).every(key => same(row[key], initial[key])), 'ordinary immutable identity fields changed');
  requireCondition(row.version === expectedVersion && row.session_generation === expectedGeneration && row.failed_login_count === expectedFailedLogins
    && row.locked_until === null && passwordMatches(expectedPassword, row.password_hash), 'ordinary credential generation or mutation count changed');
  if (latestSnapshot) {
    const changes = {
      login: ['failed_login_count', 'locked_until', 'last_login_at', 'active_session_token', 'active_session_started_at', 'updated_at', 'version',
        ...(latestSnapshot.users[0].active_session_token ? ['last_session_replaced_at'] : [])],
      'failed-login': ['failed_login_count', 'updated_at', 'version'],
      change: ['password_hash', 'active_session_token', 'active_session_started_at', 'last_session_replaced_at', 'session_generation', 'updated_at', 'version'],
      reset: ['password_hash', 'failed_login_count', 'locked_until', 'active_session_token', 'active_session_started_at', 'last_session_replaced_at', 'session_generation', 'updated_at', 'version'],
      logout: ['active_session_token', 'active_session_started_at', 'updated_at', 'version']
    };
    const allowed = new Set(pendingMutations.flatMap(kind => changes[kind] ?? []));
    requireCondition(Object.keys(row).filter(key => !allowed.has(key)).every(key => same(row[key], latestSnapshot.users[0][key])), 'user field changed outside the completed mutation');
    requireCondition(row.version - latestSnapshot.users[0].version === pendingMutations.length, 'user version differs from the exact completed mutation count');
  }
  requireCondition(same(snapshot.roles, creationSnapshot.roles) && same(snapshot.grants, creationSnapshot.grants), 'exact role or grant rows changed');
  if (expectedActive) {
    uuidList([row.active_session_token]);
    requireCondition(snapshot.scopes.length === 1, 'active login must own exactly one scope');
    const scope = snapshot.scopes[0];
    uuidList([scope.scope_token]);
    const previousScope = latestSnapshot?.scopes.find(previous => previous.session_token === scope.session_token);
    if (previousScope) requireCondition(same(scope, previousScope), 'previously confirmed full session scope changed');
    else requireCondition(!knownScopeTokens.has(scope.session_token), 'new login reused a previously closed session token');
    requireCondition(same(scope, { session_token: row.active_session_token, user_id: userId, account_set_id: dependencies.accountSet.id,
      scope_token: scope.scope_token, version: 0, created_at: row.active_session_started_at, updated_at: row.active_session_started_at }), 'unknown session scope or account route');
  } else requireCondition(row.active_session_token === null && row.active_session_started_at === null && snapshot.scopes.length === 0, 'inactive credential generation retained scopes');
  validateLogs(snapshot.logs);
}
async function capturePhase(stage) {
  await settleBrowserRequests();
  requireCondition(!requestOutcomeUncertain && !createOutcomeUncertain, 'unknown calls prohibit adopting a new identity snapshot');
  setNormalPhase('snapshot');
  const snapshot = lockedSnapshot();
  observedSnapshot = snapshot; await persistRecovery(`${stage}-observed`);
  validateIdentityOwnership(snapshot);
  for (const row of snapshot.logs) knownLogs.set(row.id, row);
  for (const row of snapshot.scopes) knownScopeTokens.add(row.session_token);
  hashes.add(snapshot.users[0].password_hash); secrets.add(snapshot.users[0].password_hash);
  latestSnapshot = snapshot;
  pendingMutations.length = 0;
  await persistRecovery(stage);
  return snapshot.users[0];
}
async function resolveCreation({ afterDrain = false } = {}) {
  requireCondition(creationAttempted && createTransportSettled && !requestOutcomeUncertain, 'creation source or caller completion is unproven');
  requireCondition(creationResponseSettled || (afterDrain && result.cleanupEvidence.adminDrained), 'lost creation receipt requires creator fence closure');
  const snapshot = lockedSnapshot();
  observedSnapshot = snapshot; await persistRecovery('creation-readback-observed');
  if (emptySnapshot(snapshot)) {
    requireCondition(!creationResponseSettled && afterDrain, 'successful creation unexpectedly absent');
    createOutcomeUncertain = false; result.cleanupEvidence.creationAbsent = true; await persistRecovery('creation-proven-absent'); return;
  }
  if (expectedVersion === 0) recordResponse('create', 200);
  validateCreation(snapshot);
  creationSnapshot = snapshot; latestSnapshot = snapshot;
  pendingMutations.length = 0;
  for (const row of snapshot.logs) knownLogs.set(row.id, row);
  createOutcomeUncertain = false;
  await persistRecovery('creation-source-confirmed');
}
function verifyStored(password, previous = '') {
  const row = latestSnapshot.users[0];
  check(row.id === userId && row.display_name === displayName, 'API-created identity remains the exact owned user');
  check(/^\{pbkdf2-sha256-v1\}[0-9a-f]{96}$/.test(row.password_hash), 'API stores only the versioned random-salt hash');
  check(row.password_hash !== previous, 'credential change replaces the stored hash');
  check(passwordMatches(password, row.password_hash), 'Unicode and surrounding spaces retain their exact password meaning');
  return row;
}
function diagnosticError(code, cause) {
  const messages = {
    A196_NETWORK_TERMINAL_TIMEOUT: 'browser network completion timed out', A196_BODY_DRAIN_TIMEOUT: 'response body completion timed out',
    A196_BROWSER_BODY_FAILED: 'browser response body validation failed', A196_BROWSER_REQUEST_FAILED: 'browser request failed',
    A196_BROWSER_RESPONSE_MISSING: 'browser request completed without response headers', A196_BROWSER_EVENT_INVALID: 'browser event or credential order invalid',
    A196_PASSWORD_HEADERS_FAILED: 'password response header observation failed', A196_LOGOUT_HEADERS_FAILED: 'logout response header observation failed',
    A196_UI_PASSWORD_MESSAGE_FAILED: 'password changed UI confirmation failed', A196_BROWSER_CLOSE_FAILED: 'browser close failed',
    A196_DIAGNOSTICS_OVERFLOW: 'bounded browser diagnostics exceeded', A196_OPERATION_FAILED: 'normal operation failed'
  };
  const selected = Object.hasOwn(messages, code) ? code : 'A196_OPERATION_FAILED';
  const error = new Error(`A196 ${messages[selected]}`, { cause }); error.a196Safe = true; error.code = selected; return error;
}
function privateFailure(error, depth = 0) {
  if (depth > 3) return { truncated: true };
  return { name: String(error?.name ?? 'Error'), message: String(error?.message ?? error), stack: typeof error?.stack === 'string' ? error.stack : null,
    ...(error?.cause ? { cause: privateFailure(error.cause, depth + 1) } : {}),
    ...(Array.isArray(error?.errors) ? { errors: error.errors.slice(0, 8).map(child => privateFailure(child, depth + 1)) } : {}) };
}
function recordNormalFailure(error, code = 'A196_OPERATION_FAILED', requestId = null) {
  const failure = diagnosticError(code, error), capturedAt = new Date().toISOString();
  if (normalPrivateFailures.length < 128) normalPrivateFailures.push({ capturedAt, phase: browserDiagnostics.phase, requestId, error: privateFailure(error) });
  else { browserDiagnostics.truncated = true; recoveryFailed = true; }
  if (browserDiagnostics.failures.length < 128) browserDiagnostics.failures.push({ capturedAt, phase: browserDiagnostics.phase, requestId, code: failure.code });
  return failure;
}
function setNormalPhase(phase) {
  const known = ['initialization', 'create', 'first-login', 'password-dialog', 'password-submit', 'password-headers', 'password-ui-message',
    'password-snapshot', 'old-password-rejected', 'changed-password-login', 'password-reset', 'reset-password-login', 'performance',
    'network-drain', 'body-drain', 'snapshot', 'browser-close', 'post-close-drain', 'cleanup', 'complete'];
  browserDiagnostics.phase = known.includes(phase) ? phase : 'cleanup';
  if (browserDiagnostics.phases.length >= 128) {
    browserDiagnostics.truncated = true; recoveryFailed = true; requestOutcomeUncertain = true; return;
  }
  browserDiagnostics.phases.push({ phase: browserDiagnostics.phase, at: new Date().toISOString() });
}
async function normalStep(phase, operation, code = 'A196_OPERATION_FAILED') {
  setNormalPhase(phase);
  try { return await operation(); } catch (error) {
    if (phase === 'password-submit') requestOutcomeUncertain = true;
    throw recordNormalFailure(error, code);
  }
}
function trackOperation(operation, { creation = false } = {}) {
  pendingRequests.add(operation);
  operation.then(() => pendingRequests.delete(operation), () => { pendingRequests.delete(operation); if (creation) createOutcomeUncertain = true; else requestOutcomeUncertain = true; });
  return operation;
}
async function settlePendingRequests({ timeoutMs = 30000 } = {}) {
  let timer;
  try {
    await Promise.race([(async () => { while (pendingRequests.size) await Promise.allSettled([...pendingRequests]); })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(diagnosticError('A196_BODY_DRAIN_TIMEOUT')), timeoutMs); })]);
  } catch (error) {
    requestOutcomeUncertain = true; browserDiagnostics.drainFailed = true; throw recordNormalFailure(error, 'A196_BODY_DRAIN_TIMEOUT');
  } finally { clearTimeout(timer); }
}
function assertResponseSafe(text) {
  sanitized('');
  for (const secret of secrets) requireCondition(!text.includes(secret), 'API response contains a supplied credential');
  requireCondition(!text.includes('{pbkdf2-sha256-v1}'), 'API response contains a stored credential');
}
async function request(endpoint, { cookie = '', method = 'GET', body, event = null } = {}) {
  return trackOperation((async () => {
    const response = await nativeFetch(`${apiBase}${endpoint}`, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
    const text = await response.text(); assertResponseSafe(text);
    if (response.status >= 500) requireCondition(false, 'API returned an unknown server outcome');
    recordResponse(event, response.status);
    return { status: response.status, text };
  })(), { creation: event === 'create' });
}
function browserEvent(request) {
  const endpoint = new URL(request.url()).pathname;
  if (request.method() === 'POST' && endpoint === '/api/system/login') {
    requireCondition(request.postDataJSON().username === username, 'browser attempted another login identity'); return 'login';
  }
  if (request.method() === 'PUT' && endpoint === '/api/system/password') return 'change';
  if (request.method() === 'POST' && endpoint === '/api/system/logout') return 'logout';
  requireCondition(['GET', 'HEAD', 'OPTIONS'].includes(request.method()), 'unexpected browser write'); return null;
}
function finishBrowserRequest(row, error = null, code = 'A196_BROWSER_EVENT_INVALID') {
  if (error) {
    requestOutcomeUncertain = true; row.failed = true;
    row.diagnostic.failureCode = recordNormalFailure(error, code, row.id).code;
  }
  row.diagnostic.failed = row.failed;
  browserRequests.delete(row.request); row.resolve();
}
function applyBrowserCredentials() {
  while (credentialCursor < credentialRequests.length) {
    const row = credentialRequests[credentialCursor];
    if (!row.ready && !row.failed) return;
    credentialCursor += 1;
    if (row.failed) continue;
    if (requestOutcomeUncertain) {
      finishBrowserRequest(row, diagnosticError('A196_BROWSER_EVENT_INVALID')); continue;
    }
    try {
      recordResponse(row.event, row.status); row.applied = true;
      row.diagnostic.applied = true; row.diagnostic.appliedAt = new Date().toISOString();
      finishBrowserRequest(row);
    } catch (error) { finishBrowserRequest(row, error); }
  }
}
async function completeBrowserResponse(row, response) {
  try {
    await row.terminalPromise;
    requireCondition(row.terminalSeen && !row.terminalFailed && !row.failed, 'browser response lacks successful terminal evidence');
    row.bodyState = 'reading'; row.diagnostic.bodyState = 'reading'; row.diagnostic.bodyStartedAt = new Date().toISOString();
    // Keep the original body operation tracked even when a bounded drain fails.
    // Browser close may later reject it; that never clears the unknown outcome.
    const text = await trackOperation(response.text()); assertResponseSafe(text);
    requireCondition(row.status < 500, 'browser response has unknown server outcome');
    row.bodyState = 'complete'; row.ready = true;
    row.diagnostic.bodyState = 'complete'; row.diagnostic.bodyCompletedAt = new Date().toISOString();
    if (row.event) applyBrowserCredentials();
    else { row.applied = true; row.diagnostic.applied = true; row.diagnostic.appliedAt = new Date().toISOString(); finishBrowserRequest(row); }
  } catch (error) {
    row.bodyState = 'failed'; row.diagnostic.bodyState = 'failed';
    finishBrowserRequest(row, error, 'A196_BROWSER_BODY_FAILED'); applyBrowserCredentials();
    throw error;
  }
}
function trackBrowserContext(value) {
  const origins = new Set([new URL(apiBase).origin, new URL(frontend).origin]);
  const relevant = request => { const url = new URL(request.url()); return origins.has(url.origin) && url.pathname.startsWith('/api/'); };
  value.on('request', request => {
    if (!relevant(request)) return;
    if (browserObservedRequests.size >= 256) {
      requestOutcomeUncertain = true; recoveryFailed = true; browserDiagnostics.truncated = true;
      recordNormalFailure(diagnosticError('A196_DIAGNOSTICS_OVERFLOW'), 'A196_DIAGNOSTICS_OVERFLOW'); return;
    }
    let resolve, resolveTerminal;
    const promise = new Promise(done => { resolve = done; }), terminalPromise = new Promise(done => { resolveTerminal = done; });
    const url = new URL(request.url()), method = request.method();
    const route = { '/api/system/login': 'login', '/api/system/password': 'password', '/api/system/logout': 'logout',
      '/api/system/session': 'session', '/api/system/account-sets': 'account-sets', '/api/system/managed-users': 'managed-users' }[url.pathname] ?? 'other-api';
    const diagnostic = { id: ++browserSequence, origin: url.origin === new URL(apiBase).origin ? 'api' : 'frontend', route,
      method: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : 'OTHER',
      requestedAt: new Date().toISOString(), responseSeen: false, terminalSeen: false, bodyState: 'pending', applied: false, failed: false };
    const row = { id: diagnostic.id, request, diagnostic, promise, resolve, terminalPromise, resolveTerminal,
      event: null, responseSeen: false, terminalSeen: false, terminalFailed: false, bodyState: 'pending', ready: false, applied: false, failed: false };
    browserObservedRequests.set(request, row); browserRequests.set(request, row); browserDiagnostics.requests.push(diagnostic);
    try { row.event = browserEvent(request); if (row.event) credentialRequests.push(row); }
    catch (error) { finishBrowserRequest(row, error); }
  });
  value.on('response', response => {
    const row = browserObservedRequests.get(response.request()); if (!row) return;
    if (row.responseSeen || row.terminalSeen) { finishBrowserRequest(row, diagnosticError('A196_BROWSER_EVENT_INVALID')); return; }
    row.responseSeen = true; row.status = response.status();
    Object.assign(row.diagnostic, { responseSeen: true, status: row.status, headersAt: new Date().toISOString() });
    trackOperation(completeBrowserResponse(row, response)).catch(() => {});
  });
  const finish = (request, failed) => {
    const row = browserObservedRequests.get(request); if (!row) return;
    if (row.terminalSeen) { finishBrowserRequest(row, diagnosticError('A196_BROWSER_EVENT_INVALID')); return; }
    row.terminalSeen = true; row.terminalFailed = failed;
    Object.assign(row.diagnostic, { terminalSeen: true, terminalFailed: failed, terminalAt: new Date().toISOString() }); row.resolveTerminal();
    if (failed || !row.responseSeen) {
      const code = failed ? 'A196_BROWSER_REQUEST_FAILED' : 'A196_BROWSER_RESPONSE_MISSING';
      finishBrowserRequest(row, diagnosticError(code), code); applyBrowserCredentials();
    }
  };
  value.on('requestfinished', request => finish(request, false));
  value.on('requestfailed', request => finish(request, true));
  return value;
}
function observeBrowserResponse(page, event) {
  requireCondition(['change', 'logout'].includes(event), 'only exact password and logout headers may be observed');
  const afterId = browserSequence, pathname = event === 'change' ? '/api/system/password' : '/api/system/logout';
  const method = event === 'change' ? 'PUT' : 'POST', origins = new Set([new URL(apiBase).origin, new URL(frontend).origin]);
  const code = event === 'change' ? 'A196_PASSWORD_HEADERS_FAILED' : 'A196_LOGOUT_HEADERS_FAILED';
  const observation = { event, afterRequestId: afterId, registeredAt: new Date().toISOString(), state: 'waiting' };
  browserDiagnostics.observers.push(observation);
  const operation = page.waitForResponse(response => {
    const url = new URL(response.url()); return origins.has(url.origin) && url.pathname === pathname && response.request().method() === method;
  }, { timeout: 30000 }).then(response => {
    const row = browserObservedRequests.get(response.request());
    requireCondition(row && row.id > afterId && row.event === event && row.responseSeen && response.status() === 200, 'exact password lifecycle response headers invalid');
    Object.assign(observation, { state: 'headers', requestId: row.id, status: row.status, headersAt: new Date().toISOString() });
    return row.id;
  }).catch(error => { observation.state = 'failed'; throw recordNormalFailure(error, code); });
  trackOperation(operation).catch(() => {}); return operation;
}
async function settleBrowserRequests() {
  let timer;
  const deadline = Date.now() + 30000;
  setNormalPhase('network-drain');
  try {
    await Promise.race([(async () => {
      while ([...browserRequests.values()].some(row => !row.terminalSeen))
        await Promise.all([...browserRequests.values()].filter(row => !row.terminalSeen).map(row => row.terminalPromise));
    })(), new Promise((_, reject) => { timer = setTimeout(() => reject(diagnosticError('A196_NETWORK_TERMINAL_TIMEOUT')), 30000); })]);
  } catch (error) {
    requestOutcomeUncertain = true; browserDiagnostics.drainFailed = true; throw recordNormalFailure(error, 'A196_NETWORK_TERMINAL_TIMEOUT');
  } finally { clearTimeout(timer); }
  // The two diagnostic phases share the original 30-second drain budget.
  setNormalPhase('body-drain'); await settlePendingRequests({ timeoutMs: Math.max(1, deadline - Date.now()) }); applyBrowserCredentials();
  requireCondition(browserRequests.size === 0, 'browser lifecycle remains incomplete after response processing');
}
async function rememberBrowserCookies({ capture = false } = {}) {
  if (!context) return;
  for (const item of await context.cookies()) if (item.name === 'SESSION') {
    const value = `${item.name}=${item.value}`; secrets.add(value); secrets.add(item.value);
    if (!cookies.has(value)) cookies.set(value, { token: null, redis: null, released: false });
    if (capture && !cookies.get(value).redis) {
      const proof = captureRedisSessionForCookie(value, username);
      cookies.set(value, { token: latestSnapshot.users[0].active_session_token, redis: proof, released: false });
    }
  }
}
async function initializeFixtures() {
  await mkdir(recoveryDirectory, { mode: 0o700 }); recoveryReady = true;
  await persistRecovery('intent-before-actor');
  await mkdir(screenshotDir, { recursive: true, mode: 0o700 });
  admin = createIsolatedAdminSessionFixture(apiBase, { label: 'a196_password', allowForcedRedisRelease: true });
  await persistRecovery('admin-created');
  adminCookie = await trackOperation(admin.login()); adminCookies.add(adminCookie); secrets.add(adminCookie);
  const fence = await trackOperation(admin.openRequestFence());
  requireCondition(fence.state === 'OPEN' && fence.activeCount === 0, 'admin fence must open before user creation');
  metadata = jsonSql(metadataSnapshotSql()); validateMetadata(metadata);
  dependencies = jsonSql(dependencySql());
  requireCondition(dependencies.role && dependencies.accountSet, 'WAREHOUSE role and exact public account set required');
  requireCondition(emptySnapshot(lockedSnapshot()), 'run-unique ordinary identity or references already exist');
  await persistRecovery('creation-intent');
}
async function createUser() {
  requireCondition(!creationAttempted && !recoveryFailed, 'creation requires a single durable intent');
  creationAttempted = true; await persistRecovery('creation-attempt');
  let response;
  try {
    response = await request('/api/system/managed-users', { cookie: adminCookie, method: 'POST', event: 'create', body: {
      username, displayName, password: oldPassword, roleCode: 'WAREHOUSE', enabled: true, accountSetCodes: ['BLD-TEST'], defaultAccountSetCode: 'BLD-TEST'
    } });
    creationResponseSettled = response.status === 200;
  } finally { createTransportSettled = true; }
  check(response.status === 200, 'ADMIN creates a normal account through the public API');
  if (process.argv.includes('--test-fault-after-create')) requireCondition(false, 'injected client failure after committed create');
  await resolveCreation();
  check(creationSnapshot.users[0].username === username, 'committed create can be recovered before its response identity is consumed');
}
async function saveMaskedScreenshot(page, name) {
  const filename = path.join(screenshotDir, `${name}.png`);
  await page.screenshot({ path: filename, fullPage: true, mask: [page.locator('input[type="password"]')] });
  result.artifacts[name] = { path: path.relative(root, filename), sha256: createHash('sha256').update(await readFile(filename)).digest('hex'),
    capturedAt: new Date().toISOString(), viewport: result.viewport, token, username, passwordInputsMasked: true };
}
function performanceProbe() {
  // Shared fixture crypto implementation, never backend request latency.
  const encodeMs = [], verifyMs = [];
  for (let index = 0; index < 33; index += 1) {
    let started = performance.now(); const encoded = encodePassword(resetPassword); const elapsed = performance.now() - started;
    const bytes = Buffer.from(encoded.slice('{pbkdf2-sha256-v1}'.length), 'hex');
    started = performance.now(); requireCondition(timingSafeEqual(pbkdf2Sync(resetPassword, bytes.subarray(0, 16), 600_000, 32, 'sha256'), bytes.subarray(16)), 'shared performance password verification failed');
    if (index >= 3) { encodeMs.push(elapsed); verifyMs.push(performance.now() - started); }
  }
  const metrics = values => { values.sort((a, b) => a - b); return { count: values.length, p50Ms: Math.round(values[14]), p95Ms: Math.round(values[28]) }; };
  result.performance = { runtime: `Node ${process.version} crypto PBKDF2-HMAC-SHA256 600000, 3 warmups`, encode: metrics(encodeMs), verify: metrics(verifyMs) };
}
async function runBusiness() {
  const first = verifyStored(oldPassword);
  try { browser = await chromium.launch({ headless: true }); } catch (error) { clientClosureFailed = true; throw error; }
  context = trackBrowserContext(await browser.newContext({ viewport: { width: 1440, height: 900 } }));
  const page = await context.newPage();
  await page.goto(frontend, { waitUntil: 'networkidle' });
  await page.getByRole('checkbox', { name: '记住账号密码和账套' }).uncheck();
  setNormalPhase('first-login'); await loginAs(page, username, oldPassword, '仓库员');
  await capturePhase('first-login'); await rememberBrowserCookies({ capture: true }); await persistRecovery('first-session-proof');
  const oldCookie = [...cookies.keys()].at(-1);
  setNormalPhase('password-dialog'); await openPasswordChange(page);
  await page.getByTestId('password-current').fill(oldPassword);
  await page.getByTestId('password-new').fill('weak');
  await page.getByTestId('password-confirm').fill('weak');
  await page.getByTestId('password-submit').click();
  await page.getByTestId('password-message').filter({ hasText: '强度' }).waitFor();
  check(true, 'real password dialog rejects weak new passwords');
  await page.getByTestId('password-new').fill(changedPassword);
  await page.getByTestId('password-confirm').fill(changedPassword);
  await saveMaskedScreenshot(page, 'password-change');
  const changedHeaders = observeBrowserResponse(page, 'change'), logoutHeaders = observeBrowserResponse(page, 'logout');
  await normalStep('password-submit', () => page.getByTestId('password-submit').click());
  setNormalPhase('password-headers'); await Promise.all([changedHeaders, logoutHeaders]);
  await normalStep('password-ui-message', () => page.getByTestId('login-message').filter({ hasText: '密码已修改' }).waitFor(), 'A196_UI_PASSWORD_MESSAGE_FAILED');
  setNormalPhase('password-snapshot');
  await capturePhase('password-changed');
  const changed = verifyStored(changedPassword, first.password_hash);
  check(changed.session_generation === first.session_generation + 1, 'own password change advances exactly one session generation');
  check((await request('/api/system/managed-users', { cookie: oldCookie })).status === 401, 'own password change invalidates the previous browser session');
  setNormalPhase('old-password-rejected');
  const rejected = await request('/api/system/login', { method: 'POST', event: 'login', body: { username, password: oldPassword, accountSetCode: 'BLD-TEST' } });
  check(rejected.status === 401, 'the old password cannot log in after a successful change');
  await capturePhase('old-password-rejected');
  setNormalPhase('changed-password-login'); await loginAs(page, username, changedPassword, '仓库员');
  await capturePhase('changed-password-login'); await rememberBrowserCookies({ capture: true }); await persistRecovery('changed-session-proof');
  const changedCookie = [...cookies.keys()].at(-1);
  setNormalPhase('password-reset');
  const reset = await request(`/api/system/managed-users/${username}/password`, { cookie: adminCookie, method: 'PUT', event: 'reset', body: { password: resetPassword } });
  check(reset.status === 200, 'ADMIN resets the account through the same hashed credential path');
  await capturePhase('password-reset');
  const resetRow = verifyStored(resetPassword, changed.password_hash);
  check(resetRow.session_generation === changed.session_generation + 1, 'ADMIN reset advances exactly one session generation');
  check((await request('/api/system/managed-users', { cookie: changedCookie })).status === 401, 'ADMIN reset invalidates the existing browser session');
  await page.reload({ waitUntil: 'networkidle' });
  setNormalPhase('reset-password-login'); await loginAs(page, username, resetPassword, '仓库员');
  await capturePhase('reset-password-login'); await rememberBrowserCookies({ capture: true }); await persistRecovery('reset-session-proof');
  await saveMaskedScreenshot(page, 'password-relogin');
  check(true, 'real browser logs in with the reset password and correct role/account set');
  check(same(latestSnapshot.roles, creationSnapshot.roles) && same(latestSnapshot.grants, creationSnapshot.grants), 'password changes preserve exact role and account-set grants');
  validateLogs(latestSnapshot.logs);
  check(latestSnapshot.logs.length === 7, 'all seven ordinary password lifecycle operation logs have exact request provenance');
  check(true, 'operation logs contain neither passwords nor hashes');
  setNormalPhase('performance'); performanceProbe();
  result.screenshots = Object.values(result.artifacts).map(value => value.path);
  result.businessComplete = true;
}
async function closeBrowserClients() {
  const errors = [];
  try { await rememberBrowserCookies(); } catch (error) { clientClosureFailed = true; errors.push(error); }
  if (!browserDiagnostics.drainFailed && !requestOutcomeUncertain) {
    try { await settleBrowserRequests(); } catch (error) { errors.push(error); }
  }
  setNormalPhase('browser-close');
  if (browser) {
    try { await browser.close(); browser = null; context = null; }
    catch (error) { clientClosureFailed = true; errors.push(recordNormalFailure(error, 'A196_BROWSER_CLOSE_FAILED')); }
  }
  result.cleanupEvidence.browserPhysicalClosed = !browser;
  if (!browser) {
    setNormalPhase('post-close-drain');
    try { await settleBrowserRequests(); } catch (error) { errors.push(error); }
  }
  result.cleanupEvidence.clientsClosed = !clientClosureFailed && !browser && pendingRequests.size === 0 && browserRequests.size === 0;
  if (errors.length) throw new AggregateError(errors, 'browser closure failed');
}
async function logoutOrdinarySessions() {
  const errors = [];
  for (const [value, proof] of cookies) {
    try {
      // Saved at successful login, before password change/reset can invalidate
      // the cookie. NOT_FOUND at teardown is not substituted for this evidence.
      requireCondition(proof.redis && proof.token, 'ordinary session lacks its original Redis ownership snapshot');
      await trackOperation(logoutApiSession(apiBase, value));
      requireCondition(verifyRedisSessionReleased(proof.redis).total === 0, 'ordinary Redis session or expiration membership remains');
      if (latestSnapshot?.users[0].active_session_token === proof.token && expectedActive) { pendingMutations.push('logout'); expectedVersion += 1; expectedActive = false; }
      proof.released = true;
      if (!requestOutcomeUncertain && !clientClosureFailed && creationSnapshot) await capturePhase('ordinary-logout-confirmed');
    } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'ordinary logout failed');
  result.cleanupEvidence.ordinarySessionsReleased = true;
}
async function logoutAdminSessions() {
  const errors = [];
  for (const value of adminCookies) {
    try { await trackOperation(admin.logout(value)); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'admin logout failed');
  result.cleanupEvidence.adminSessionsReleased = true;
}
function cleanupUserSql(snapshot, targetIdentity = {}) {
  const row = snapshot.users[0];
  const expectedMetadata = targetIdentity.metadata ?? metadata;
  const roleDeletes = snapshot.roles.map(role => `DELETE FROM public.sys_user_role WHERE user_id=${literal(role.user_id)}::uuid AND role_id=${literal(role.role_id)}::uuid;
    GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A196 exact role delete mismatch'; END IF;`).join('\n');
  return `BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql(expectedMetadata)}
    DO $a196_cleanup$ DECLARE deleted_count bigint; BEGIN
      IF (SELECT to_jsonb(u) FROM public.sys_user u WHERE id=${literal(row.id)}::uuid) IS DISTINCT FROM ${literal(JSON.stringify(row))}::jsonb
        THEN RAISE EXCEPTION 'A196_R13_EXPECTED_OWNERSHIP_REFUSAL'; END IF;
      ${metadataCasSql(expectedMetadata)}
      IF (${identitySnapshotSql(targetIdentity)}) IS DISTINCT FROM ${literal(JSON.stringify(snapshot))}::jsonb THEN RAISE EXCEPTION 'A196 complete identity fact set changed'; END IF;
      DELETE FROM public.sys_operation_log WHERE id IN (${uuidList(snapshot.logs.map(log => log.id))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.logs.length} THEN RAISE EXCEPTION 'A196 exact log delete mismatch'; END IF;
      DELETE FROM public.sys_session_account_scope WHERE session_token IN (${uuidList(snapshot.scopes.map(scope => scope.session_token))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.scopes.length} THEN RAISE EXCEPTION 'A196 exact scope delete mismatch'; END IF;
      DELETE FROM public.sys_user_account_set WHERE id IN (${uuidList(snapshot.grants.map(grant => grant.id))});
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${snapshot.grants.length} THEN RAISE EXCEPTION 'A196 exact grant delete mismatch'; END IF;
      ${roleDeletes}
      DELETE FROM public.sys_user WHERE id=${literal(row.id)}::uuid;
      GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>1 THEN RAISE EXCEPTION 'A196 exact user delete mismatch'; END IF;
    END $a196_cleanup$; COMMIT;`;
}
function requireCleanupPrerequisites({ allowCreateRecovery = false } = {}) {
  requireCondition(!browser && !clientClosureFailed && !requestOutcomeUncertain && (allowCreateRecovery || !createOutcomeUncertain) && !cleanupSqlUncertain && !recoveryFailed
    && pendingRequests.size === 0 && browserRequests.size === 0 && result.cleanupEvidence.ordinarySessionsReleased
    && result.cleanupEvidence.adminSessionsReleased && result.cleanupEvidence.adminDrained,
  'ordinary cleanup requires complete callers sessions admin fence and durable source');
}
function verifyOrdinaryRedisEmpty() {
  const invariant = captureUserSessionInvariant(username);
  requireCondition(invariant.database.scopeCount === 0 && invariant.database.activeSessionTokenDigest === null
    && invariant.redis.primarySessions.length === 0 && invariant.redis.relatedKeys.length === 0 && invariant.redis.expirationMembers.length === 0,
  'ordinary Redis or scope residue remains before identity removal');
  result.cleanupEvidence.ordinaryRedisEmpty = true;
}
async function negativeOwnershipProbe() {
  const wrongHash = encodePassword('A196!wrong-ownership-only'); secrets.add(wrongHash);
  const candidate = { ...finalSnapshot, users: [{ ...finalSnapshot.users[0], password_hash: wrongHash }] };
  let rejected = false;
  try { sql(cleanupUserSql(candidate), { expectedRefusal: true }); }
  catch (error) { if (error.code !== 'A196_OWNERSHIP_REFUSED') throw error; rejected = true; }
  check(rejected, 'real SQL rejected the exact wrong-password ownership probe');
  requireCondition(same(lockedSnapshot(), finalSnapshot), 'negative ownership probe changed original user or grants');
  check(true, 'cleanup checks ownership under the table locks before changing any account grants');
  result.cleanupEvidence.negativeOwnershipProbe = true;
}
async function cleanupIdentity() {
  if (!creationAttempted) return;
  requireCleanupPrerequisites({ allowCreateRecovery: !creationSnapshot });
  if (!creationSnapshot) {
    await resolveCreation({ afterDrain: true });
    if (result.cleanupEvidence.creationAbsent) { result.cleanupEvidence.identityRemoved = true; return; }
  }
  requireCleanupPrerequisites();
  await capturePhase('final-identity-state');
  requireCondition(!expectedActive && latestSnapshot.scopes.length === 0, 'ordinary session remains active at deletion boundary');
  verifyOrdinaryRedisEmpty();
  finalSnapshot = latestSnapshot;
  await persistRecovery('before-negative-probe-and-removal');
  if (result.businessComplete) await negativeOwnershipProbe();
  try { sql(cleanupUserSql(finalSnapshot)); } catch (error) { cleanupSqlUncertain = true; throw error; }
  requireCondition(emptySnapshot(lockedSnapshot()), 'ordinary user grants roles scopes logs or dependencies remain');
  for (const proof of cookies.values()) requireCondition(proof.released && verifyRedisSessionReleased(proof.redis).total === 0, 'ordinary Redis residue after removal');
  result.cleanupEvidence.identityRemoved = true;
  result.cleanupEvidence.exactLogIds = finalSnapshot.logs.map(row => row.id);
  result.cleanupEvidence.completeFactSetsCompared = true;
  await persistRecovery('ordinary-identity-removed');
}
async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    const errors = [];
    const attempt = async (phase, action) => {
      setNormalPhase('cleanup');
      try { await action(); } catch (error) {
        recordNormalFailure(error, error?.code);
        errors.push({ phase, ...safeError(error) });
      }
    };
    await attempt('browser closure', closeBrowserClients);
    await attempt('caller completion', settlePendingRequests);
    await attempt('durable recovery', () => persistRecovery('before-cleanup'));
    if (creationSnapshot && !requestOutcomeUncertain && !clientClosureFailed) await attempt('ordinary state before logout', () => capturePhase('before-logout'));
    await attempt('ordinary sequential logout', logoutOrdinarySessions);
    await attempt('admin sequential logout', logoutAdminSessions);
    if (admin) await attempt('admin fence', async () => {
      const drained = await trackOperation(admin.closeAndDrainRequestFence());
      requireCondition(drained.state === 'CLOSED' && drained.activeCount === 0, 'admin fence must prove CLOSED and zero active requests');
      result.cleanupEvidence.adminDrained = true;
    });
    await attempt('ordinary exact identity cleanup', cleanupIdentity);
    if (admin) await attempt('admin fixture cleanup', async () => {
      const closed = await admin.cleanup({ allowForcedRedisRelease: true }); requireCondition(closed.closed === true, 'admin fixture did not close'); result.cleanupEvidence.adminClosed = true;
    });
    result.cleanupFailures = errors;
    result.cleanup = errors.length === 0;
    Object.assign(result.cleanupEvidence, { creationAttempted, creationResponseSettled, createTransportSettled, createOutcomeUncertain,
      requestOutcomeUncertain, clientClosureFailed, cleanupSqlUncertain, recoveryFailed, ordinaryUsesServerFence: false });
    result.recoveryRequired = !result.cleanup;
    if (!result.cleanup) { result.ok = false; process.exitCode = 1; }
    await attempt('final private recovery', () => persistRecovery('final-state'));
    result.cleanupEvidence.recoveryFailed = recoveryFailed;
    if (errors.length) { result.cleanup = false; result.ok = false; result.recoveryRequired = true; process.exitCode = 1; }
  })();
  return cleanupPromise;
}
async function run() {
  result.browserDiagnostics = browserDiagnostics;
  setNormalPhase('initialization');
  await initializeFixtures();
  setNormalPhase('create');
  await createUser();
  await runBusiness();
  setNormalPhase('complete');
}

function inspectionStatIdentity(value) {
  return [value.dev, value.ino, value.size, value.mtimeMs, value.uid, value.mode, value.nlink];
}
async function inspectionDirectory(directory) {
  const value = await lstat(directory);
  requireCondition(value.isDirectory() && !value.isSymbolicLink() && value.uid === process.getuid()
    && (value.mode & 0o7777) === 0o700, 'inspection directory owner or permissions invalid');
  return { dev: value.dev, ino: value.ino };
}
async function readInspectionFile(filename) {
  const before = await lstat(filename);
  requireCondition(before.isFile() && !before.isSymbolicLink() && before.uid === process.getuid()
    && before.nlink === 1 && (before.mode & 0o7777) === 0o600 && before.size <= 2 * 1024 * 1024,
  'inspection file owner permissions or size invalid');
  const handle = await open(filename, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    requireCondition(same(inspectionStatIdentity(before), inspectionStatIdentity(await handle.stat())), 'inspection file changed before read');
    const source = await handle.readFile({ encoding: 'utf8' });
    requireCondition(Buffer.byteLength(source, 'utf8') === before.size
      && same(inspectionStatIdentity(before), inspectionStatIdentity(await handle.stat()))
      && same(inspectionStatIdentity(before), inspectionStatIdentity(await lstat(filename))), 'inspection file changed during read');
    return { source, value: JSON.parse(source), sha256: createHash('sha256').update(source).digest('hex'), bytes: before.size };
  } finally { await handle.close(); }
}
async function loadInspectionEvidence(selection = {}) {
  const captureDirectory = selection.captureDirectory ?? process.env.JDY_A196_INSPECT_CAPTURE_DIR;
  const sourceRunId = selection.sourceRunId ?? process.env.JDY_A196_INSPECT_RUN_ID;
  requireCondition(typeof captureDirectory === 'string' && /^\/tmp\/a210-r13-preserved-[0-9a-f]{32}$/.test(captureDirectory)
    && typeof sourceRunId === 'string' && /^[0-9a-f]{32}$/.test(sourceRunId)
    && captureDirectory === inspectionIncident.captureDirectory && sourceRunId === inspectionIncident.runId, 'explicit frozen inspection capture and run id required');
  const captureStat = await inspectionDirectory(captureDirectory), recoveryPath = path.join(captureDirectory, 'recovery');
  const recoveryStat = await inspectionDirectory(recoveryPath), files = {};
  for (const name of Object.keys(inspectionIncident.files)) {
    files[name] = await readInspectionFile(path.join(captureDirectory, name));
    requireCondition(files[name].sha256 === inspectionIncident.files[name], 'inspection original capture digest changed');
  }
  const parent = files['runner.json'].value, child = files['current-child-result.json'].value;
  const baselineFile = files['execution-baseline.json'].value, baseline = baselineFile.baseline;
  requireCondition(parent.runId === sourceRunId && baselineFile.runId === sourceRunId && parent.total === 1 && parent.expectedTotal === 1
    && parent.results?.length === 1 && parent.ok === false, 'inspection parent run identity mismatch');
  const entry = parent.results[0];
  requireCondition(entry.script === 'scripts/a196-password-security-regression.mjs' && entry.ok === false && entry.status === 1
    && files['current-child-result.json'].source === JSON.stringify(child, null, 2) + '\n'
    && entry.stdoutTail === files['current-child-result.json'].source.slice(-4000), 'inspection source entry or child receipt mismatch');
  requireCondition(parent.postflight?.ok === true && parent.auxiliaryFixtures?.closed === true && parent.processOwnership?.complete === true
    && parent.dockerLeaseClosure?.complete === true && parent.executionIntegrity?.complete === true && parent.secretScan?.ok === true
    && parent.secretScan?.residueFree === true && parent.suiteLock?.releasePrepared === true && parent.suiteLock?.releaseCommitted === true
    && parent.suiteIdentity?.cleanup?.closed === true && parent.suiteIdentity?.cleanup?.runtimeAccessCleaned === true,
  'inspection parent framework closure missing');
  requireCondition(parent.preflight?.ok === true && parent.preflight.workspaceRoot === root && parent.preflight.apiBase === apiBase
    && parent.preflight.frontendBase.replace(/\/$/, '') === frontend.replace(/\/$/, '')
    && same(parent.preflight.tenant, { code: 'BLD-TEST', schemaName: 'public' }), 'inspection runtime provenance mismatch');
  requireCondition(Array.isArray(baseline.entries) && baseline.entries.length > 0
    && new Set(baseline.entries.map(row => row.path)).size === baseline.entries.length
    && baseline.entries.every(row => Number.isSafeInteger(row.size) && row.size >= 0 && /^[0-9a-f]{64}$/.test(row.sha256))
    && baseline.entries.reduce((sum, row) => sum + row.size, 0) === baseline.totalBytes
    && createHash('sha256').update(JSON.stringify({ head: baseline.head, rosterSha256: baseline.rosterSha256, entries: baseline.entries })).digest('hex') === baseline.rootDigest
    && baseline.rootDigest === parent.executionIntegrity.rootDigest && baseline.rootDigest === inspectionIncident.rootDigest, 'inspection execution baseline digest mismatch');
  const sourceEntries = baseline.entries.filter(row => row.path === entry.script);
  requireCondition(sourceEntries.length === 1 && sourceEntries[0].sha256 === inspectionIncident.sourceSha256, 'inspection incident source is not the frozen source');
  requireCondition(child.token === inspectionIncident.token && child.username === `a196_${inspectionIncident.token}` && child.ok === false
    && child.cleanup === false && child.recoveryRequired === true && child.cleanupEvidence?.requestOutcomeUncertain === true,
  'inspection retained child identity or failure state mismatch');
  const bounds = [parent.startedAt, entry.startedAt, child.startedAt, child.generatedAt, entry.finishedAt, parent.finishedAt].map(Date.parse);
  requireCondition(bounds.every(Number.isFinite) && bounds.every((value, index) => index === 0 || value >= bounds[index - 1]), 'inspection receipt timestamps inconsistent');
  const inventory = files['recovery-inventory.json'].value, records = [], sourceDirectory = `/tmp/jdy-a210-r13-${child.token}`;
  requireCondition(Array.isArray(inventory) && inventory.length === inspectionIncident.recoveryStages.length, 'inspection recovery inventory incomplete');
  for (const [index, item] of inventory.entries()) {
    requireCondition(typeof item.stage === 'string' && /^[a-z][a-z-]+$/.test(item.stage)
      && item.stage === inspectionIncident.recoveryStages[index], 'inspection recovery stage invalid');
    const basename = `${String(index).padStart(4, '0')}-${item.stage}.json`;
    requireCondition(item.source === path.join(sourceDirectory, basename) && item.privateCopy === path.join(recoveryPath, basename)
      && /^[0-9a-f]{64}$/.test(item.sha256), 'inspection recovery path binding mismatch');
    const file = await readInspectionFile(item.privateCopy), record = file.value;
    requireCondition(file.sha256 === item.sha256 && file.bytes === item.bytes && record.stage === item.stage && record.capturedAt === item.capturedAt
      && record.token === child.token && record.username === child.username && record.displayName === child.displayName && record.startedAt === child.startedAt
      && record.container === container && record.database === database && record.schema === 'public'
      && record.intendedRole === 'WAREHOUSE' && record.intendedAccountSet === 'BLD-TEST', 'inspection recovery source binding mismatch');
    const capturedAt = Date.parse(record.capturedAt);
    requireCondition(Number.isFinite(capturedAt) && capturedAt >= bounds[2] && capturedAt <= bounds[3]
      && (index === 0 || capturedAt >= Date.parse(records[index - 1].capturedAt)), 'inspection recovery time binding mismatch');
    records.push(record);
  }
  const byStage = new Map(records.map(record => [record.stage, record]));
  const created = byStage.get('creation-source-confirmed'), loggedIn = byStage.get('first-login');
  const session = byStage.get('first-session-proof'), final = byStage.get('final-state');
  const finalEntry = inventory.find(item => item.stage === 'final-state');
  requireCondition(created.stage === 'creation-source-confirmed' && loggedIn.stage === 'first-login' && session.stage === 'first-session-proof'
    && final.stage === 'final-state' && child.recovery?.privateDirectory === sourceDirectory
    && child.recovery.path === finalEntry.source && child.recovery.sha256 === finalEntry.sha256, 'inspection confirmed stage binding mismatch');
  for (const record of [created, loggedIn, session, final]) {
    requireCondition(record.userId === created.userId && same(record.metadata, created.metadata) && same(record.dependencies, created.dependencies)
      && same(record.creationSnapshot, created.creationSnapshot) && same(record.suppliedCredentials, created.suppliedCredentials)
      && same(record.actor, created.actor), 'inspection confirmed source facts drifted');
  }
  validateMetadata(created.metadata);
  const creation = created.creationSnapshot, latest = loggedIn.latestSnapshot;
  requireCondition(created.userId === inspectionIncident.userId && creation?.users.length === 1 && creation.users[0].id === created.userId && creation.users[0].username === child.username
    && creation.roles.length === 1 && creation.grants.length === 1 && creation.scopes.length === 0 && creation.logs.length === 1
    && latest?.users.length === 1 && latest.users[0].id === created.userId && latest.users[0].username === child.username
    && latest.users[0].version === 2 && latest.users[0].session_generation === 0 && latest.scopes.length === 1 && latest.logs.length === 2
    && same(latest.roles, creation.roles) && same(latest.grants, creation.grants)
    && same(session.latestSnapshot, latest) && same(final.latestSnapshot, latest) && same(final.observedSnapshot, latest)
    && final.finalSnapshot === null && final.requestOutcomeUncertain === true, 'inspection reached execution prefix mismatch');
  const credentials = created.suppliedCredentials;
  requireCondition(same(Object.keys(credentials).sort(), ['changedPassword', 'oldPassword', 'resetPassword'])
    && Object.values(credentials).every(value => typeof value === 'string' && value.length >= 20)
    && passwordMatches(credentials.oldPassword, creation.users[0].password_hash)
    && latest.users[0].password_hash === creation.users[0].password_hash, 'inspection credential origin invalid');
  for (const value of Object.values(credentials)) secrets.add(value);
  secrets.add(creation.users[0].password_hash);
  const target = { username: child.username, userId: created.userId, metadata: created.metadata,
    grantIds: creation.grants.map(row => row.id), logIds: latest.logs.map(row => row.id), scopeTokens: session.knownScopeTokens };
  uuidList([target.userId, ...target.grantIds, ...target.logIds, ...target.scopeTokens]);
  requireCondition(target.logIds.length === new Set(target.logIds).size && target.scopeTokens.length === 1
    && target.scopeTokens[0] === latest.scopes[0].session_token && same(final.knownScopeTokens, target.scopeTokens)
    && same(captureStat, await inspectionDirectory(captureDirectory)) && same(recoveryStat, await inspectionDirectory(recoveryPath)),
  'inspection fixed identity anchors or directories changed');
  return { captureDirectory, sourceRunId, child, created, loggedIn, session, final, target,
    provenance: { sourceSha256: sourceEntries[0].sha256, baselineRootDigest: baseline.rootDigest,
      files: Object.fromEntries(Object.entries(files).map(([name, file]) => [name, { sha256: file.sha256, bytes: file.bytes }])),
      recovery: inventory.map(item => ({ stage: item.stage, sha256: item.sha256, bytes: item.bytes, capturedAt: item.capturedAt })) } };
}
function summarizeInspection(snapshot, evidence) {
  requireCondition(snapshot && same(Object.keys(snapshot).sort(), ['users', 'roles', 'grants', 'scopes', 'logs', 'references'].sort())
    && Object.keys(tables).every(key => Array.isArray(snapshot[key])) && snapshot.references && Object.values(snapshot.references).every(Array.isArray),
  'inspection snapshot shape invalid');
  const original = evidence.created.creationSnapshot, confirmed = evidence.loggedIn.latestSnapshot;
  const current = snapshot.users.length === 1 && snapshot.users[0].id === evidence.target.userId && snapshot.users[0].username === evidence.target.username ? snapshot.users[0] : null;
  const credentials = evidence.created.suppliedCredentials;
  const matches = { old: !!current && passwordMatches(credentials.oldPassword, current.password_hash), changed: !!current && passwordMatches(credentials.changedPassword, current.password_hash), reset: !!current && passwordMatches(credentials.resetPassword, current.password_hash) };
  const matched = Object.keys(matches).filter(key => matches[key]);
  const known = new Map(confirmed.logs.map(row => [row.id, row])), present = new Map(snapshot.logs.map(row => [row.id, row]));
  const newLogs = snapshot.logs.filter(row => !known.has(row.id)).map(row => ({
    id: /^[0-9a-f-]{36}$/.test(row.id) ? row.id : null,
    action: ['CREATE_USER', 'RESET_PASSWORD', 'LOGIN', 'CHANGE_OWN_PASSWORD'].includes(row.action_code) ? row.action_code : 'UNKNOWN',
    success: typeof row.success === 'boolean' ? row.success : null,
    actor: row.operated_by === evidence.target.userId ? 'target' : row.operated_by === evidence.created.actor.userId ? 'original-admin' : row.operated_by === null ? 'anonymous' : 'other',
    targetMatches: row.target_id === evidence.target.userId, usernameMatches: row.actor_username === evidence.target.username,
    operatedAt: Number.isFinite(Date.parse(row.operated_at)) ? new Date(row.operated_at).toISOString() : null
  }));
  return { metadataMatchesFrozenSource: true, exactTargetPresent: !!current, userCount: snapshot.users.length,
    version: current && Number.isSafeInteger(current.version) ? current.version : null,
    generation: current && Number.isSafeInteger(current.session_generation) ? current.session_generation : null,
    enabled: current ? current.enabled === true : null, activeSession: current ? current.active_session_token !== null : null,
    passwordOrigin: { ...matches, multiple: matched.length > 1, unknown: matched.length === 0, classification: matched.length > 1 ? 'multiple' : matched[0] ?? 'unknown', exactOriginalHash: !!current && current.password_hash === original.users[0].password_hash },
    roles: { count: snapshot.roles.length, unchanged: same(snapshot.roles, original.roles) }, grants: { count: snapshot.grants.length, unchanged: same(snapshot.grants, original.grants) },
    scopes: { count: snapshot.scopes.length, originalRowsStillExact: confirmed.scopes.every(row => snapshot.scopes.some(currentRow => same(row, currentRow))) },
    logs: { count: snapshot.logs.length, originalIdsPresent: [...known.keys()].every(id => present.has(id)), originalRowsUnchanged: [...known].every(([id, row]) => same(row, present.get(id))), newFacts: newLogs },
    referenceCounts: Object.fromEntries(Object.entries(snapshot.references).map(([name, rows]) => [name, rows.length])),
    currentRedisStateVerified: false, ordinaryServerFenceProven: false, deletionAuthorized: false };
}
async function runRetainedIdentityInspection() {
  const inspectionToken = token, privateDirectory = `/tmp/jdy-a210-r13-inspect-${inspectionToken}`;
  const outputDirectory = path.join(root, 'verification/a196-inspection', inspectionToken);
  const inspection = { mode: 'retained-identity-inspection', inspectionToken, startedAt, ok: false, recoveryRequired: true, identityRemoved: false };
  try {
    const evidence = await loadInspectionEvidence();
    Object.assign(inspection, { sourceToken: evidence.child.token, sourceRunId: evidence.sourceRunId, username: evidence.target.username, provenance: evidence.provenance });
    await mkdir(privateDirectory, { mode: 0o700 });
    await inspectionDirectory(privateDirectory);
    // Logical read-only operation: table locks and SELECT only, with the original
    // metadata CAS. PostgreSQL READ ONLY transactions forbid this lock mode.
    const snapshot = lockedSnapshot(evidence.target);
    const activity = jsonSql(`/* A196 inspection activity diagnostic, not a fence */ SELECT jsonb_build_object('sampledAt',clock_timestamp(),
      'otherActiveConnections',count(*) FILTER (WHERE pid<>pg_backend_pid() AND state='active'),
      'otherWaitingConnections',count(*) FILTER (WHERE pid<>pg_backend_pid() AND wait_event_type IS NOT NULL),
      'otherOpenTransactions',count(*) FILTER (WHERE pid<>pg_backend_pid() AND xact_start IS NOT NULL)) FROM pg_stat_activity WHERE datname=current_database()`);
    const privatePath = path.join(privateDirectory, 'snapshot.json');
    const raw = JSON.stringify({ mode: inspection.mode, inspectionToken, sourceRunId: evidence.sourceRunId, sourceToken: evidence.child.token,
      capturedAt: new Date().toISOString(), target: evidence.target, provenance: evidence.provenance, snapshot, activity }, null, 2) + '\n';
    await writeFile(privatePath, raw, { flag: 'wx', mode: 0o600 });
    const saved = await readInspectionFile(privatePath);
    requireCondition(saved.source === raw, 'inspection private snapshot persistence changed');
    inspection.privateEvidence = { privateDirectory, path: privatePath, sha256: saved.sha256, bytes: saved.bytes };
    inspection.summary = summarizeInspection(snapshot, evidence);
    requireCondition(['otherActiveConnections', 'otherWaitingConnections', 'otherOpenTransactions'].every(key => Number.isSafeInteger(activity[key]) && activity[key] >= 0)
      && Number.isFinite(Date.parse(activity.sampledAt)), 'inspection activity diagnostic shape invalid');
    inspection.activityDiagnostic = { sampledAt: new Date(activity.sampledAt).toISOString(), otherActiveConnections: activity.otherActiveConnections,
      otherWaitingConnections: activity.otherWaitingConnections, otherOpenTransactions: activity.otherOpenTransactions, provesRequestCompletion: false };
    inspection.ok = true;
  } catch (error) { inspection.failure = safeError(error); process.exitCode = 1; }
  inspection.generatedAt = new Date().toISOString();
  const output = JSON.stringify(inspection, null, 2) + '\n';
  try {
    await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(outputDirectory, 'result.json'), output, { flag: 'wx', mode: 0o600 });
    await writeFile(path.join(root, 'verification/a196-password-inspection.json'), output, { mode: 0o600 });
    console.log(output.trimEnd());
  } catch (error) { process.exitCode = 1; console.log(JSON.stringify({ ...inspection, ok: false, outputFailure: safeError(error) }, null, 2)); }
}

async function assertRecoveryRuntime() {
  const application = await readInspectionFile(path.join(root, 'verification/a207/application-state.json'));
  const runtime = await readInspectionFile(path.join(root, 'verification/a207/isolated-runtime-state.json'));
  requireCondition(application.sha256 === recoveryIncident.files.newApplicationState.sha256
    && application.bytes === recoveryIncident.files.newApplicationState.bytes
    && runtime.sha256 === recoveryIncident.files.runtimeState.sha256 && runtime.bytes === recoveryIncident.files.runtimeState.bytes,
  'recovery current application or runtime identity changed');
}
async function loadRecoveryEvidence() {
  requireCondition(recoveryIncident.runId === inspectionIncident.runId, 'recovery authority does not match the current inspection incident');
  requireCondition(process.env.JDY_A196_RECOVER_RUN_ID === recoveryIncident.runId
    && process.env.JDY_A196_INSPECT_CAPTURE_DIR === undefined && process.env.JDY_A196_INSPECT_RUN_ID === undefined,
  'recovery requires the single exact incident selector without inspect selectors');
  const origin = await loadInspectionEvidence({ captureDirectory: inspectionIncident.captureDirectory, sourceRunId: inspectionIncident.runId });
  const files = {}, directories = new Map();
  for (const [name, pin] of Object.entries(recoveryIncident.files)) {
    const directory = path.dirname(pin.path);
    if (!directories.has(directory)) directories.set(directory, await inspectionDirectory(directory));
    const file = await readInspectionFile(pin.path);
    requireCondition(file.sha256 === pin.sha256 && file.bytes === pin.bytes, 'recovery pinned evidence changed');
    files[name] = file;
  }
  const parent = files.inspectionRunner.value, child = files.inspectionChild.value, binding = files.inspectionBinding.value;
  const raw = files.inspectionSnapshot.value, quiet = files.quiescence.value, application = files.newApplicationState.value, runtime = files.runtimeState.value;
  requireCondition(parent.runId === recoveryIncident.inspectionRunId && parent.ok === true && parent.total === 1 && parent.expectedTotal === 1
    && parent.results?.length === 1 && parent.postflight?.ok === true && parent.auxiliaryFixtures?.closed === true
    && parent.processOwnership?.complete === true && parent.dockerLeaseClosure?.complete === true && parent.executionIntegrity?.complete === true
    && parent.secretScan?.ok === true && parent.secretScan?.residueFree === true && parent.suiteLock?.releasePrepared === true
    && parent.suiteLock?.releaseCommitted === true && parent.suiteIdentity?.cleanup?.closed === true && parent.suiteIdentity?.cleanup?.runtimeAccessCleaned === true,
  'recovery inspection parent identity or closure invalid');
  const entry = parent.results[0];
  requireCondition(entry.script === 'scripts/a196-password-security-regression.mjs' && entry.ok === true && entry.status === 0
    && entry.stdoutTail === files.inspectionChild.source.slice(-4000)
    && child.mode === 'retained-identity-inspection' && child.inspectionToken === recoveryIncident.inspectionToken
    && child.sourceRunId === origin.sourceRunId && child.sourceToken === origin.child.token && child.username === origin.target.username
    && child.ok === true && child.identityRemoved === false && child.recoveryRequired === true
    && same(child.provenance, origin.provenance), 'recovery inspection child binding invalid');
  requireCondition(binding.ok === true && binding.runId === parent.runId && binding.script === entry.script
    && binding.scriptSha256 === recoveryIncident.inspectionSourceSha256 && binding.rootDigest === parent.executionIntegrity.rootDigest
    && binding.childOriginalSha256 === files.inspectionChild.sha256 && binding.childToken === child.inspectionToken
    && binding.childUsername === child.username && binding.uniqueResultBytesMatch === true && binding.childOk === true
    && binding.mode === child.mode && binding.identityRemoved === false && binding.recoveryRequired === true
    && binding.ledger?.signatureChainVerified === true && binding.ledger?.ownerReferenceAndCaptureIdentityMatched === true
    && binding.ledger?.sealed === true && binding.ledger?.dockerIntentCount === 2 && binding.ledger?.dockerCompletedCount === 2
    && binding.ledger?.dockerAbortedCount === 0 && same(binding.ledger.tools, { psql: 2 }), 'recovery inspection execution binding invalid');
  requireCondition(raw.mode === child.mode && raw.inspectionToken === child.inspectionToken && raw.sourceRunId === origin.sourceRunId
    && raw.sourceToken === origin.child.token && same(raw.target, origin.target) && same(raw.provenance, origin.provenance)
    && child.privateEvidence.path === recoveryIncident.files.inspectionSnapshot.path && child.privateEvidence.sha256 === files.inspectionSnapshot.sha256
    && child.privateEvidence.bytes === files.inspectionSnapshot.bytes && same(binding.inspectionPrivate, child.privateEvidence), 'recovery reviewed snapshot binding invalid');
  requireCondition(quiet.task === 'A210-R13' && quiet.operation === 'isolated-application-quiescence' && quiet.ok === true
    && quiet.oldProducerExit?.allRegisteredGroupsAbsent === true && quiet.oldProducerExit?.allOriginalPidsAbsent === true
    && quiet.oldProducerExit?.ports8080And5173Free === true && quiet.oldProducerExit?.oldMarkerAbsent === true
    && quiet.runtimeStateBytesUnchanged === true && quiet.runtimeStateSha256 === files.runtimeState.sha256
    && quiet.steps.length === 5 && quiet.steps.every(step => step.exitCode === 0)
    && quiet.health?.backend === 'UP' && quiet.health?.frontendStatus === 200
    && quiet.health?.fingerprint === parent.preflight?.directBuildFingerprint
    && parent.preflight?.ok === true && parent.preflight.workspaceRoot === root
    && application.phase === 'active' && runtime.phase === 'ready' && application.workspace === root && runtime.workspace === root
    && application.runId === runtime.runId && same(application.applications, quiet.newApplications), 'recovery producer quiescence or runtime provenance invalid');
  for (const role of ['backend', 'frontend']) {
    const previous = quiet.oldApplications[role], current = application.applications[role];
    requireCondition(previous.members.length > 0 && previous.members.every(Number.isSafeInteger)
      && previous.pid !== current.identity.pid && previous.pgid !== current.identity.pgid && previous.nonce !== current.nonce
      && current.identity.cwd === path.join(root, role), 'recovery producer identity was not replaced');
  }
  const times = [origin.child.generatedAt, quiet.startedAt, quiet.oldProducerExit.verifiedAt, quiet.finishedAt,
    parent.startedAt, entry.startedAt, child.startedAt, raw.capturedAt, child.generatedAt, entry.finishedAt, parent.finishedAt].map(Date.parse);
  requireCondition(times.every(Number.isFinite) && times.every((value, index) => index === 0 || value >= times[index - 1]), 'recovery evidence chronology invalid');
  for (const [directory, before] of directories) requireCondition(same(before, await inspectionDirectory(directory)), 'recovery evidence directory changed');
  await assertRecoveryRuntime();
  validateRecoverySnapshot(raw.snapshot, origin);
  requireCondition(same(child.summary, summarizeInspection(raw.snapshot, origin)) && same(binding.summary, child.summary), 'recovery reviewed summary changed');
  return { origin, expected: raw.snapshot, target: { ...origin.target, logIds: [...new Set([...origin.target.logIds, recoveryIncident.changeLogId])] },
    provenance: Object.fromEntries(Object.entries(files).map(([name, file]) => [name, { path: recoveryIncident.files[name].path, sha256: file.sha256, bytes: file.bytes }])) };
}
function validateRecoverySnapshot(snapshot, origin) {
  const prior = origin.loggedIn.latestSnapshot, original = origin.created.creationSnapshot;
  requireCondition(snapshot && same(Object.keys(snapshot).sort(), Object.keys(prior).sort())
    && Object.keys(tables).every(key => Array.isArray(snapshot[key])) && snapshot.users.length === 1
    && same(Object.keys(snapshot.references).sort(), Object.keys(prior.references).sort())
    && Object.values(snapshot.references).every(rows => Array.isArray(rows) && rows.length === 0), 'recovery unknown identity fact set');
  const row = snapshot.users[0], before = prior.users[0];
  const changedFields = ['version', 'updated_at', 'password_hash', 'session_generation', 'active_session_token', 'last_session_replaced_at', 'active_session_started_at'];
  requireCondition(same(Object.keys(row).sort(), Object.keys(before).sort())
    && same(Object.keys(row).filter(key => !same(row[key], before[key])).sort(), changedFields.sort())
    && row.id === origin.target.userId && row.username === origin.target.username && row.version === 3 && row.session_generation === 1
    && row.active_session_token === null && row.active_session_started_at === null && row.last_session_replaced_at === row.updated_at
    && Number.isFinite(Date.parse(row.updated_at)) && Date.parse(row.updated_at) >= Date.parse(origin.loggedIn.capturedAt)
    && Date.parse(row.updated_at) <= Date.parse(origin.child.generatedAt), 'recovery identity differs outside the reviewed password transition');
  const passwords = origin.created.suppliedCredentials;
  requireCondition(passwordMatches(passwords.changedPassword, row.password_hash) && !passwordMatches(passwords.oldPassword, row.password_hash)
    && !passwordMatches(passwords.resetPassword, row.password_hash), 'recovery credential source is not uniquely the submitted change');
  secrets.add(row.password_hash);
  requireCondition(same(snapshot.roles, original.roles) && same(snapshot.grants, original.grants) && snapshot.scopes.length === 0, 'recovery role grant or scope facts changed');
  const creation = original.logs[0], login = prior.logs.find(log => log.action_code === 'LOGIN');
  requireCondition(origin.child.cleanupEvidence?.adminClosed === true && origin.final.cleanupEvidence?.adminClosed === true
    && origin.child.cleanupEvidence?.adminDrained === true && origin.child.cleanupEvidence?.adminSessionsReleased === true
    && creation.action_code === 'CREATE_USER' && creation.actor_type === 'USER'
    && creation.operated_by === origin.created.actor.userId && creation.actor_username === origin.created.actor.username
    && creation.target_id === origin.target.userId && same(prior.logs.find(log => log.id === creation.id), creation)
    && login && prior.logs.length === 2 && login.id !== creation.id, 'recovery missing creation log is not attributable to the closed original admin');
  // The frozen helper deleteFixtureOperationLogs deletes exact admin actor rows.
  // Only that single confirmed CREATE_USER row may be absent after adminClosed.
  const expectedChange = { ...login, id: recoveryIncident.changeLogId, action_code: 'CHANGE_OWN_PASSWORD', target_no: origin.target.username,
    before_state: { sessionGeneration: 0 }, after_state: { sessionGeneration: 1 }, operated_at: row.updated_at };
  requireCondition(login.success === true && login.actor_type === 'USER' && login.operated_by === origin.target.userId
    && login.actor_username === origin.target.username && login.target_id === origin.target.userId
    && snapshot.logs.length === 2 && same(snapshot.logs.find(log => log.id === login.id), login)
    && same(snapshot.logs.find(log => log.id === recoveryIncident.changeLogId), expectedChange)
    && !snapshot.logs.some(log => log.id === creation.id), 'recovery exact login change or retired admin log facts differ');
}
function verifyRecoveryRedis(evidence, { afterDelete = false } = {}) {
  const sessions = evidence.origin.session.sessions;
  requireCondition(sessions.length === 1 && sessions[0].token === evidence.origin.loggedIn.latestSnapshot.users[0].active_session_token
    && sessions[0].redis && evidence.origin.final.sessions.some(final => final.cookie === sessions[0].cookie
      && final.token === sessions[0].token && same(final.redis, sessions[0].redis) && final.released === true), 'recovery original session release proof incomplete');
  for (const session of sessions) requireCondition(verifyRedisSessionReleased(session.redis).total === 0, 'recovery original Redis session residue');
  if (afterDelete) return { originalSessionProofsReleased: sessions.length };
  const invariant = captureUserSessionInvariant(evidence.target.username);
  requireCondition(invariant.database.scopeCount === 0 && invariant.database.activeSessionTokenDigest === null
    && invariant.redis.primarySessions.length === 0 && invariant.redis.relatedKeys.length === 0 && invariant.redis.expirationMembers.length === 0,
  'recovery current ordinary identity retains Redis or scope facts');
  return { originalSessionProofsReleased: sessions.length, currentOrdinaryRedisEmpty: true };
}
async function persistIncidentRecovery(directory, index, stage, value) {
  const filename = path.join(directory, `${String(index).padStart(4, '0')}-${stage}.json`);
  const source = JSON.stringify({ recoveryToken: token, stage, capturedAt: new Date().toISOString(), ...value }, null, 2) + '\n';
  await writeFile(filename, source, { flag: 'wx', mode: 0o600 });
  const saved = await readInspectionFile(filename);
  requireCondition(saved.source === source, 'recovery private evidence persistence changed');
  return { path: filename, sha256: saved.sha256, bytes: saved.bytes };
}
function requireEmptyRecoverySnapshot(snapshot, expected) {
  requireCondition(snapshot && same(Object.keys(snapshot).sort(), Object.keys(expected).sort())
    && Object.keys(tables).every(key => Array.isArray(snapshot[key]) && snapshot[key].length === 0)
    && same(Object.keys(snapshot.references).sort(), Object.keys(expected.references).sort())
    && Object.values(snapshot.references).every(rows => Array.isArray(rows) && rows.length === 0), 'recovery anchored identity facts remain after deletion');
}
async function runRetainedIdentityRecovery() {
  const privateDirectory = `/tmp/jdy-a210-r13-recover-${token}`, outputDirectory = path.join(root, 'verification/a196-recovery', token);
  const recovery = { mode: 'retained-identity-recovery', recoveryToken: token, startedAt, ok: false, identityRemoved: false, recoveryRequired: true,
    originalRunRemainsFailed: true, originalUnknownRetained: true, deleteAttempted: false, commitOutcome: 'not-attempted', privateEvidence: { privateDirectory, stages: [] } };
  let evidence = null, observed = null, after = null, privateReady = false, stageIndex = 0;
  const persist = async stage => recovery.privateEvidence.stages.push(await persistIncidentRecovery(privateDirectory, stageIndex++, stage,
    { recovery, provenance: evidence?.provenance, target: evidence?.target, expected: evidence?.expected, observed, after }));
  try {
    evidence = await loadRecoveryEvidence();
    Object.assign(recovery, { sourceRunId: evidence.origin.sourceRunId, sourceToken: evidence.origin.child.token,
      inspectionRunId: recoveryIncident.inspectionRunId, inspectionToken: recoveryIncident.inspectionToken,
      username: evidence.target.username, userId: evidence.target.userId, provenance: evidence.provenance });
    await mkdir(privateDirectory, { mode: 0o700 }); await inspectionDirectory(privateDirectory); privateReady = true;
    await persist('intent');
    observed = lockedSnapshot(evidence.target);
    requireCondition(same(observed, evidence.expected), 'recovery current full snapshot differs from the fixed reviewed snapshot');
    recovery.redisBefore = verifyRecoveryRedis(evidence);
    await assertRecoveryRuntime();
    await persist('before-delete');
    // This is the only mutation attempt. A missing commit acknowledgement stays
    // unknown even if a later independent investigation finds no target rows.
    recovery.deleteAttempted = true; recovery.commitOutcome = 'unknown';
    sql(cleanupUserSql(evidence.expected, evidence.target));
    recovery.commitOutcome = 'acknowledged';
    after = lockedSnapshot(evidence.target); requireEmptyRecoverySnapshot(after, evidence.expected);
    recovery.redisAfter = verifyRecoveryRedis(evidence, { afterDelete: true });
    recovery.identityRemoved = true;
    recovery.deletedFacts = { userIds: [evidence.target.userId], grantIds: evidence.expected.grants.map(row => row.id),
      roles: evidence.expected.roles, logIds: evidence.expected.logs.map(row => row.id), scopeCount: 0 };
    recovery.ok = true; recovery.recoveryRequired = false;
  } catch (error) { recovery.failure = safeError(error); process.exitCode = 1; }
  if (privateReady) {
    try { await persist('final-state'); }
    catch (error) { recovery.ok = false; recovery.recoveryRequired = true; recovery.persistenceFailure = safeError(error); process.exitCode = 1; }
  }
  recovery.generatedAt = new Date().toISOString();
  const output = JSON.stringify(recovery, null, 2) + '\n';
  try {
    await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
    await writeFile(path.join(outputDirectory, 'result.json'), output, { flag: 'wx', mode: 0o600 });
    await writeFile(path.join(root, 'verification/a196-password-recovery.json'), output, { mode: 0o600 });
    console.log(output.trimEnd());
  } catch (error) { process.exitCode = 1; console.log(JSON.stringify({ ...recovery, ok: false, outputFailure: safeError(error) }, null, 2)); }
}

// A196 mode dispatch: an incomplete explicit selector must never start normal business.
if (process.env.JDY_A196_RECOVER_RUN_ID !== undefined) {
  await runRetainedIdentityRecovery();
} else if (process.env.JDY_A196_INSPECT_CAPTURE_DIR !== undefined || process.env.JDY_A196_INSPECT_RUN_ID !== undefined) {
  await runRetainedIdentityInspection();
} else try {
  await run(); result.ok = true;
} catch (error) {
  recordNormalFailure(error, error?.code);
  result.failure = safeError(error); process.exitCode = 1;
  if (recoveryReady) {
    try { await persistRecovery('failure-before-cleanup'); }
    catch (persistenceError) { result.diagnosticPersistenceFailure = safeError(persistenceError); }
  }
} finally {
  try { await cleanup(); } catch (error) { result.ok = false; result.cleanup = false; result.cleanupFailure = safeError(error); process.exitCode = 1; }
  result.generatedAt = new Date().toISOString();
  const output = JSON.stringify(result, null, 2) + '\n';
  try {
    await mkdir(screenshotDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(screenshotDir, 'result.json'), output, { flag: 'wx', mode: 0o600 });
    await writeFile(path.join(root, 'verification/a196-password-security-regression.json'), output, { mode: 0o600 });
    console.log(output.trimEnd());
  } catch (error) {
    process.exitCode = 1; console.log(JSON.stringify({ ...result, ok: false, outputFailure: safeError(error) }, null, 2));
  }
}

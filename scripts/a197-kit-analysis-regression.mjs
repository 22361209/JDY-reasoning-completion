#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { createIsolatedAdminSessionFixture } from './helpers/regression-auth.mjs';

const root = path.resolve(import.meta.dirname, '..');
const apiBase = process.env.JDY_API_BASE || 'http://127.0.0.1:8080';
const frontend = process.env.JDY_FRONTEND_URL || 'http://127.0.0.1:5173/';
const container = process.env.JDY_POSTGRES_CONTAINER || 'jdy-erp-postgres';
const database = process.env.JDY_POSTGRES_DATABASE || 'jdy_erp';
const databaseUser = process.env.JDY_DATABASE_USER || 'jdy';
const token = randomBytes(6).toString('hex');
const code = `A197-${token}`;
const plannedAt = new Date().toISOString();
const ids = Object.fromEntries(['warehouse', 'material', 'parentA', 'parentB', 'bomA', 'bomB', 'bomLineA', 'bomLineB', 'plan', 'planLineA', 'planLineB', 'balance'].map(key => [key, randomUUID()]));
const systemNumbers = Object.fromEntries(['warehouse', 'material', 'parentA', 'parentB'].map(key => [key, 1000000000000000 + Number.parseInt(ids[key].replaceAll('-', '').slice(0, 12), 16)]));
// Exact existing V69 trigger body. It only fills NEW snapshot fields, and is
// never disabled. Unknown trigger code or any DELETE trigger is refused.
const snapshotTriggerBody = `DECLARE
    material_attrs RECORD;
BEGIN
    IF NEW.product_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT unit, net_weight, gross_weight
    INTO material_attrs
    FROM md_product
    WHERE id = NEW.product_id;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' OR NEW.product_id IS DISTINCT FROM OLD.product_id THEN
        NEW.product_unit_snapshot := material_attrs.unit;
        NEW.net_weight_snapshot := material_attrs.net_weight;
        NEW.gross_weight_snapshot := material_attrs.gross_weight;
    ELSE
        NEW.product_unit_snapshot := COALESCE(NULLIF(NEW.product_unit_snapshot, ''), material_attrs.unit);
        NEW.net_weight_snapshot := COALESCE(NEW.net_weight_snapshot, material_attrs.net_weight);
        NEW.gross_weight_snapshot := COALESCE(NEW.gross_weight_snapshot, material_attrs.gross_weight);
    END IF;

    RETURN NEW;
END;`;
const businessTables = { warehouses: 'md_warehouse', products: 'md_product', boms: 'prod_bom', bomLines: 'prod_bom_line', plans: 'production_plan', planLines: 'production_plan_line', balances: 'inv_stock_balance' };
const deletionOrder = ['balances', 'planLines', 'plans', 'bomLines', 'boms', 'products', 'warehouses'];
const artifactDir = path.join(root, 'verification/a197', token);
const recoveryDir = path.join(root, 'verification/a210-r9-recovery', token);
const result = { ok: false, token, code, startedAt: plannedAt, viewport: { width: 1920, height: 1080 }, assertions: [], cleanup: false, artifacts: {}, cleanupEvidence: {} };
const secrets = new Set(), cookies = new Set(), pendingRequests = new Set(), browserRequests = new Map();
let admin = null, browser = null, context = null, cookie = '';
let metadata = null, dependencies = null, plannedRows = null, seedSnapshot = null;
let seedAttempted = false, seedConfirmed = false, seedOutcomeUncertain = false, cleanupSqlUncertain = false;
let requestOutcomeUncertain = false, clientClosureFailed = false, recoveryFailed = false, recoveryIndex = 0;
let cleanupPromise = null;

function requireCondition(condition, label) {
  if (!condition) { const error = new Error(`A197 ${label}`); error.a197Safe = true; throw error; }
}
function check(condition, label) {
  requireCondition(condition, label); result.assertions.push(label);
}
function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}
function identifier(value) {
  requireCondition(/^[a-z][a-z0-9_]{0,62}$/.test(value), 'unsafe SQL identifier'); return `"${value}"`;
}
function uuidList(values) {
  requireCondition(values.every(value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)), 'invalid planned UUID');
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
  for (const secret of cookies) secrets.add(secret);
  let text = String(value);
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.replaceAll(secret, '[redacted]').replaceAll(JSON.stringify(secret).slice(1, -1), '[redacted]');
  }
  return text;
}
function safeError(error) {
  // execFileSync errors embed -c SQL/argv. Never publish native messages/output.
  const name = ['AssertionError', 'TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(error?.name) ? error.name : 'Error';
  return { kind: name, message: error?.a197Safe === true ? sanitized(error.message).slice(0, 500) : 'A197 operation failed; private ownership evidence retained',
    ...(typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,50}$/.test(error.code) ? { code: error.code } : {}),
    ...(Number.isInteger(error?.status) ? { status: error.status } : {}) };
}
function sql(statement) {
  requireCondition(typeof statement === 'string' && Buffer.byteLength(statement, 'utf8') < 120 * 1024, 'controlled SQL exceeds the safe UTF8 argv size');
  try {
    return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', databaseUser, '-d', database, '-c', statement],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trim();
  } catch (error) {
    const failure = new Error('A197 controlled SQL operation failed'); failure.a197Safe = true;
    if (Number.isInteger(error?.status)) failure.status = error.status;
    if (typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,50}$/.test(error.code)) failure.code = error.code;
    throw failure;
  }
}
function jsonSql(statement) {
  return JSON.parse(sql(statement));
}
async function persistRecovery(stage) {
  try {
    await mkdir(recoveryDir, { recursive: true, mode: 0o700 });
    const filename = path.join(recoveryDir, `${String(recoveryIndex++).padStart(4, '0')}-${stage}.json`);
    const source = JSON.stringify({ token, code, plannedAt, capturedAt: new Date().toISOString(), stage, container, database,
      schema: 'public', ids, systemNumbers, metadata, dependencies, plannedRows, seedSnapshot,
      actor: admin ? { userId: admin.userId, username: admin.username, generation: admin.requestFenceGeneration } : null,
      seedAttempted, seedConfirmed, seedOutcomeUncertain, cleanupSqlUncertain, requestOutcomeUncertain, clientClosureFailed,
      cleanupEvidence: result.cleanupEvidence }, null, 2) + '\n';
    await writeFile(filename, source, { flag: 'wx', mode: 0o600 });
    result.recovery = { path: path.relative(root, filename), sha256: createHash('sha256').update(source).digest('hex') };
  } catch (error) { recoveryFailed = true; throw error; }
}
function metadataSnapshotSql() {
  const tables = Object.values(businessTables).map(table => `${literal(`public.${table}`)}::regclass`).join(',');
  return `/* A197 metadata */ SELECT jsonb_build_object(
    'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
    'schemaOid',(SELECT oid::text FROM pg_namespace WHERE nspname='public'),
    'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'oid',c.oid::text,'kind',c.relkind,
      'unsafe',c.relrowsecurity OR c.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_rewrite w WHERE w.ev_class=c.oid) OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid),
      'triggers',(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',t.tgname,'type',t.tgtype,'enabled',t.tgenabled,'args',t.tgnargs,'qualified',t.tgqual IS NOT NULL,
        'constraint',t.tgconstraint::text,'functionSchema',n.nspname,'functionName',p.proname,'body',p.prosrc,'securityDefiner',p.prosecdef,
        'settings',p.proconfig,'language',l.lanname,'argumentCount',p.pronargs,'returnType',p.prorettype::regtype::text,
        'columns',(SELECT jsonb_agg(a.attname ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum=ANY(t.tgattr::smallint[]))) ORDER BY t.tgname),'[]'::jsonb)
        FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
      'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,
        'default',pg_get_expr(d.adbin,d.adrelid),'generated',a.attgenerated,'identity',a.attidentity) ORDER BY a.attnum)
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped)) ORDER BY c.relname)
      FROM pg_class c WHERE c.oid IN (${tables})),
    'foreignKeys',(SELECT COALESCE(jsonb_agg(jsonb_build_object('oid',f.oid::text,'definition',pg_get_constraintdef(f.oid),
      'sourceSchema',n.nspname,'sourceTable',r.relname,'sourceOid',r.oid::text,'sourceColumn',a.attname,'targetColumn',b.attname,
      'sourceUnsafe',r.relkind<>'r' OR r.relrowsecurity OR r.relforcerowsecurity OR EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=r.oid OR i.inhparent=r.oid),
      'sourceWidth',array_length(f.conkey,1),'targetWidth',array_length(f.confkey,1)) ORDER BY f.oid),'[]'::jsonb)
      FROM pg_constraint f JOIN pg_class r ON r.oid=f.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=f.conkey[1]
      LEFT JOIN pg_attribute b ON b.attrelid=f.confrelid AND b.attnum=f.confkey[1] WHERE f.contype='f' AND f.confrelid IN (${tables})))`;
}
function validateMetadata(snapshot) {
  requireCondition(snapshot.tables.length === 7 && snapshot.tables.every(table => Object.values(businessTables).includes(table.name) && table.kind === 'r' && !table.unsafe), 'unsupported business table or deletion side effect');
  for (const table of snapshot.tables) {
    const triggers = table.triggers;
    requireCondition(Array.isArray(triggers) && triggers.length === (table.name === 'production_plan' ? 1 : 0), 'unknown business trigger set');
    for (const trigger of triggers) requireCondition(trigger.name === 'trg_fill_product_material_snapshot_attrs' && trigger.type === 23 && trigger.enabled === 'O'
      && trigger.args === 0 && !trigger.qualified && trigger.constraint === '0' && trigger.functionSchema === 'public'
      && trigger.functionName === 'fill_product_material_snapshot_attrs' && trigger.body.trim() === snapshotTriggerBody
      && !trigger.securityDefiner && trigger.settings === null && trigger.language === 'plpgsql' && trigger.argumentCount === 0 && trigger.returnType === 'trigger'
      && same(trigger.columns, ['gross_weight_snapshot', 'net_weight_snapshot', 'product_id', 'product_unit_snapshot']), 'unknown snapshot trigger behavior');
  }
  requireCondition(snapshot.foreignKeys.every(row => row.sourceSchema === 'public' && row.sourceUnsafe === false && row.sourceWidth === 1 && row.targetWidth === 1 && row.targetColumn === 'id'), 'unknown external composite or masked dependency');
  for (const row of snapshot.foreignKeys) { identifier(row.sourceTable); identifier(row.sourceColumn); }
}
function dependencyBaselineSql() {
  return `/* A197 baseline dependencies */ SELECT jsonb_build_object(
    'unit',(SELECT to_jsonb(u) FROM public.md_unit u WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1),
    'category',(SELECT to_jsonb(c) FROM public.md_product_category c WHERE enabled ORDER BY code LIMIT 1),
    'accountSet',(SELECT to_jsonb(a) FROM public.sys_account_set a WHERE code='BLD-TEST' AND schema_name='public'))`;
}
function plannedOverrides() {
  return {
    warehouses: [{ id: ids.warehouse, system_no: systemNumbers.warehouse, code: `${code}-W`, name: 'A197 齐套发料仓', audit_status: 'AUDITED' }],
    products: [['material', 'M', 'A197 共用材料'], ['parentA', 'A', 'A197 型号甲'], ['parentB', 'B', 'A197 型号乙']].map(([key, suffix, name]) => ({ id: ids[key], code: `${code}-${suffix}`, name,
      system_no: systemNumbers[key], unit: dependencies.unit.name, unit_id: dependencies.unit.id, product_category_id: dependencies.category.id, default_warehouse_id: ids.warehouse, audit_status: 'AUDITED' })),
    boms: ['A', 'B'].map(side => ({ id: ids[`bom${side}`], code: `${code}-B${side}`, product_id: ids[`parent${side}`], audit_status: 'AUDITED' })),
    bomLines: ['A', 'B'].map(side => ({ id: ids[`bomLine${side}`], bom_id: ids[`bom${side}`], line_no: 1, material_id: ids.material, qty: 8, unit_qty: 8, issue_warehouse_id: ids.warehouse })),
    plans: [{ id: ids.plan, bill_no: code, bom_id: ids.bomA, product_id: ids.parentA, warehouse_id: ids.warehouse, planned_qty: 2, status: 'AUDITED', product_unit_snapshot: dependencies.unit.name }],
    planLines: ['A', 'B'].map((side, index) => ({ id: ids[`planLine${side}`], plan_id: ids.plan, line_no: index + 1, bom_id: ids[`bom${side}`], product_id: ids[`parent${side}`],
      product_code_snapshot: `${code}-${side}`, product_name_snapshot: side === 'A' ? 'A197 型号甲' : 'A197 型号乙', warehouse_id: ids.warehouse,
      bom_code_snapshot: `${code}-B${side}`, bom_version_no: 1, planned_qty: 1 })),
    balances: [{ id: ids.balance, product_id: ids.material, warehouse_id: ids.warehouse, account_set_id: dependencies.accountSet.id, qty_on_hand: 10, qty_available: 10 }]
  };
}
function plannedValueSql(column, override) {
  requireCondition(/^(?:uuid|text|boolean|bigint|integer|smallint|numeric(?:\(\d+,\d+\))?|character varying(?:\(\d+\))?|timestamp with time zone|timestamp without time zone|date|jsonb)$/.test(column.type), 'unsupported planned column type');
  requireCondition(!column.generated && !column.identity, 'generated business columns are unsupported');
  if (Object.hasOwn(override, column.name)) return `${literal(override[column.name])}::${column.type}`;
  if (column.default == null) {
    requireCondition(!column.notNull, 'required business column lacks a planned value'); return `NULL::${column.type}`;
  }
  if (/^(?:now\(\)|CURRENT_TIMESTAMP)$/i.test(column.default)) return `${literal(plannedAt)}::${column.type}`;
  // Never evaluate sequences, UUID generators or arbitrary functions while planning.
  requireCondition(/^(?:true|false|[-+]?\d+(?:\.\d+)?|'(?:[^']|'')*')(?:\:\:(?:character varying|text|numeric|integer|bigint|boolean|jsonb))?$/.test(column.default), 'unsupported nonconstant business default');
  return `(${column.default})::${column.type}`;
}
function buildPlannedRows() {
  requireCondition(Object.keys(ids).length === 12 && new Set(Object.values(ids)).size === 12, 'twelve unique planned UUIDs required');
  requireCondition(Object.values(systemNumbers).every(Number.isSafeInteger) && new Set(Object.values(systemNumbers)).size === 4, 'four unique planned system numbers required');
  const overrides = plannedOverrides();
  const fields = Object.entries(businessTables).map(([key, table]) => {
    const columns = metadata.tables.find(row => row.name === table).columns;
    const rows = overrides[key].map(override => {
      requireCondition(Object.keys(override).every(name => columns.some(column => column.name === name)), 'planned column missing from live schema');
      return `SELECT ${columns.map(column => `${plannedValueSql(column, override)} AS ${identifier(column.name)}`).join(',')}`;
    });
    return `${literal(key)},(SELECT jsonb_agg(to_jsonb(planned) ORDER BY id) FROM (${rows.join(' UNION ALL ')}) planned)`;
  });
  return jsonSql(`/* A197 full planned rows */ SELECT jsonb_build_object(${fields.join(',')})`);
}
function businessSnapshotSql() {
  const allIds = 'SELECT id FROM a197_owned_ids';
  const filters = {
    warehouses: `id IN (${allIds}) OR code=${literal(`${code}-W`)} OR system_no=${systemNumbers.warehouse}`,
    products: `id IN (${allIds}) OR code IN (${['M', 'A', 'B'].map(suffix => literal(`${code}-${suffix}`)).join(',')}) OR default_warehouse_id=${literal(ids.warehouse)}::uuid OR system_no IN (${['material', 'parentA', 'parentB'].map(key => systemNumbers[key]).join(',')})`,
    boms: `id IN (${allIds}) OR code IN (${literal(`${code}-BA`)},${literal(`${code}-BB`)}) OR product_id IN (${allIds})`,
    bomLines: `id IN (${allIds}) OR bom_id IN (${allIds}) OR material_id IN (${allIds}) OR issue_warehouse_id IN (${allIds})`,
    plans: `id IN (${allIds}) OR bill_no=${literal(code)} OR bom_id IN (${allIds}) OR product_id IN (${allIds}) OR warehouse_id IN (${allIds})`,
    planLines: `id IN (${allIds}) OR plan_id IN (${allIds}) OR bom_id IN (${allIds}) OR product_id IN (${allIds}) OR warehouse_id IN (${allIds})`,
    balances: `id IN (${allIds}) OR product_id IN (${allIds}) OR warehouse_id IN (${allIds})`
  };
  for (const dependency of metadata?.foreignKeys ?? []) {
    const key = Object.keys(businessTables).find(name => businessTables[name] === dependency.sourceTable);
    if (key) filters[key] += ` OR ${identifier(dependency.sourceColumn)} IN (${allIds})`;
  }
  const fields = Object.entries(businessTables).map(([key, table]) => `${literal(key)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id),'[]'::jsonb) FROM public.${identifier(table)} r WHERE ${filters[key]})`);
  const sources = new Map();
  for (const row of metadata?.foreignKeys ?? []) if (!Object.values(businessTables).includes(row.sourceTable)) {
    if (!sources.has(row.sourceTable)) sources.set(row.sourceTable, new Set());
    sources.get(row.sourceTable).add(`${identifier(row.sourceColumn)} IN (${allIds})`);
  }
  if (!sources.has('inv_stock_txn')) sources.set('inv_stock_txn', new Set());
  for (const name of ['id', 'product_id', 'warehouse_id', 'source_bill_id', 'source_bill_line_id']) sources.get('inv_stock_txn').add(`${identifier(name)} IN (${allIds})`);
  sources.set('doc_edit_lock', new Set([`bill_no=${literal(code)}`]));
  sources.set('sys_operation_log', new Set([`target_id IN (${allIds})`]));
  fields.push(`'references',(SELECT jsonb_object_agg(dependency.name,dependency.data) FROM (VALUES ${[...sources].sort(([a], [b]) => a.localeCompare(b)).map(([table, predicates]) => `(${literal(table)},(SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),'[]'::jsonb) FROM public.${identifier(table)} r WHERE ${[...predicates].join(' OR ')}))`).join(',')}) dependency(name,data))`);
  return `/* A197 business snapshot */ WITH a197_owned_ids AS (SELECT unnest(ARRAY[${uuidList(Object.values(ids))}]::uuid[]) AS id) SELECT jsonb_build_object(${fields.join(',')})`;
}
function validateBusinessOwnership(snapshot, { allowEmpty = false } = {}) {
  requireCondition(snapshot && Object.keys(snapshot).sort().join(',') === [...Object.keys(businessTables), 'references'].sort().join(','), 'business snapshot shape changed');
  const expectedReferences = [...new Set([...(metadata?.foreignKeys ?? []).filter(row => !Object.values(businessTables).includes(row.sourceTable)).map(row => row.sourceTable), 'inv_stock_txn', 'doc_edit_lock', 'sys_operation_log'])].sort();
  requireCondition(snapshot.references && same(Object.keys(snapshot.references).sort(), expectedReferences), 'complete dependency table set changed');
  requireCondition(Object.values(snapshot.references).every(rows => Array.isArray(rows) && rows.length === 0), 'unknown business dependency or stock transaction');
  const empty = Object.keys(businessTables).every(key => Array.isArray(snapshot[key]) && snapshot[key].length === 0);
  if (empty && allowEmpty) return false;
  requireCondition(plannedRows && Object.keys(businessTables).every(key => same(snapshot[key], plannedRows[key])), 'complete planned UUID/code/parent/full-row set changed');
  requireCondition(Object.values(plannedRows).reduce((count, rows) => count + rows.length, 0) === 12, 'planned row count changed');
  return true;
}
function lockTablesSql() {
  const tables = new Set([...Object.values(businessTables), ...(metadata?.foreignKeys ?? []).map(row => row.sourceTable), 'inv_stock_txn', 'doc_edit_lock', 'sys_operation_log']);
  return [...tables].sort().map(table => `LOCK TABLE public.${identifier(table)} IN SHARE ROW EXCLUSIVE MODE;`).join('\n');
}
function metadataCasSql() {
  return `IF (${metadataSnapshotSql()}) IS DISTINCT FROM ${literal(JSON.stringify(metadata))}::jsonb THEN RAISE EXCEPTION 'A197 database/schema/dependency metadata changed'; END IF;`;
}
function lockedSnapshot() {
  return jsonSql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql()}
    DO $a197_readback$ BEGIN ${metadataCasSql()} END $a197_readback$;
    ${businessSnapshotSql()}; COMMIT;`);
}
function ownedStock() {
  return sql(`SELECT COALESCE(jsonb_agg(b ORDER BY id),'[]') FROM public.inv_stock_balance b WHERE product_id=${literal(ids.material)}::uuid`);
}
async function initializeFixtures() {
  await mkdir(artifactDir, { recursive: true, mode: 0o700 });
  await persistRecovery('allocated-identities');
  admin = createIsolatedAdminSessionFixture(apiBase, { label: 'a197_kit', allowForcedRedisRelease: true });
  await persistRecovery('admin-created');
  cookie = await trackOperation(admin.login()); rememberCookie(cookie);
  const opened = await trackOperation(admin.openRequestFence());
  requireCondition(opened.state === 'OPEN' && opened.activeCount === 0, 'admin request fence must open before seed');
  metadata = jsonSql(metadataSnapshotSql()); validateMetadata(metadata);
  dependencies = jsonSql(dependencyBaselineSql());
  requireCondition(dependencies.unit && dependencies.category && dependencies.accountSet, 'live unit category and exact public account set required');
  plannedRows = buildPlannedRows();
  const before = lockedSnapshot();
  requireCondition(validateBusinessOwnership(before, { allowEmpty: true }) === false, 'planned identities must be absent before seed');
  result.baselineEmpty = true;
  await persistRecovery('complete-plan-before-seed');
}
async function seed() {
  requireCondition(!seedAttempted && plannedRows && !recoveryFailed && result.baselineEmpty, 'seed requires durable complete ownership plan');
  seedAttempted = true;
  await persistRecovery('seed-attempt');
  try {
    const inserts = Object.entries(businessTables).map(([key, table]) => `INSERT INTO public.${identifier(table)} SELECT * FROM jsonb_populate_recordset(NULL::public.${identifier(table)},${literal(JSON.stringify(plannedRows[key]))}::jsonb);`).join('\n');
    sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql()}
      DO $a197_seed$ DECLARE current_snapshot jsonb; BEGIN ${metadataCasSql()}
        IF (${dependencyBaselineSql()}) IS DISTINCT FROM ${literal(JSON.stringify(dependencies))}::jsonb THEN RAISE EXCEPTION 'A197 original dependency baseline changed'; END IF;
        current_snapshot := (${businessSnapshotSql()});
        IF EXISTS(SELECT 1 FROM jsonb_each(current_snapshot-'references') e WHERE jsonb_array_length(e.value)<>0)
          OR EXISTS(SELECT 1 FROM jsonb_each(current_snapshot->'references') e WHERE jsonb_array_length(e.value)<>0)
          THEN RAISE EXCEPTION 'A197 seed identity collision'; END IF;
      END $a197_seed$;
      ${inserts} COMMIT;`);
  } catch (error) {
    seedOutcomeUncertain = true;
    // The child has settled; conflicting locks also wait for its server transaction.
    // Never retry seed or adopt rows that differ from the complete private plan.
    try {
      const recovered = lockedSnapshot();
      seedConfirmed = validateBusinessOwnership(recovered, { allowEmpty: true });
      seedSnapshot = recovered; seedOutcomeUncertain = false; result.seedReceiptRecovered = true;
      await persistRecovery('seed-receipt-readback');
    } catch { seedOutcomeUncertain = true; }
    throw error;
  }
  seedSnapshot = lockedSnapshot();
  seedConfirmed = validateBusinessOwnership(seedSnapshot);
  await persistRecovery('seed-confirmed');
  if (process.argv.includes('--test-fault-after-seed')) requireCondition(false, 'injected client failure after fixture commit');
}
function rememberCookie(value) {
  if (value) { cookies.add(value); secrets.add(value); }
}
function trackOperation(operation) {
  pendingRequests.add(operation);
  operation.then(() => pendingRequests.delete(operation), () => { pendingRequests.delete(operation); requestOutcomeUncertain = true; });
  return operation;
}
async function settlePendingRequests() {
  let timer;
  try {
    await Promise.race([(async () => { while (pendingRequests.size) await Promise.allSettled([...pendingRequests]); })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('pending requests timeout')), 30000); })]);
  } catch (error) { requestOutcomeUncertain = true; throw error; }
  finally { clearTimeout(timer); }
}
async function get(endpoint) {
  return trackOperation((async () => {
    const response = await fetch(`${apiBase}${endpoint}`, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15000) });
    const body = await response.json();
    requireCondition(response.ok, 'kit API returned unsuccessful status');
    return body;
  })());
}
function trackBrowserContext(browserContext) {
  const origins = new Set([new URL(apiBase).origin, new URL(frontend).origin]);
  const relevant = request => { const url = new URL(request.url()); return origins.has(url.origin) && url.pathname.startsWith('/api/'); };
  browserContext.on('request', request => {
    if (!relevant(request)) return;
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    browserRequests.set(request, { promise, resolve, responseSeen: false });
  });
  browserContext.on('response', response => {
    const row = browserRequests.get(response.request()); if (!row) return;
    row.responseSeen = true;
    if (response.status() >= 500) requestOutcomeUncertain = true;
    trackOperation((async () => { await response.body(); })()).catch(() => {});
  });
  const finish = (request, failed) => {
    const row = browserRequests.get(request); if (!row) return;
    if (failed || !row.responseSeen) requestOutcomeUncertain = true;
    browserRequests.delete(request); row.resolve();
  };
  browserContext.on('requestfinished', request => finish(request, false));
  browserContext.on('requestfailed', request => finish(request, true));
  return browserContext;
}
async function settleBrowserRequests() {
  let timer;
  try {
    await Promise.race([(async () => { while (browserRequests.size) await Promise.all([...browserRequests.values()].map(row => row.promise)); })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('browser requests timeout')), 30000); })]);
    await settlePendingRequests();
  } catch (error) { requestOutcomeUncertain = true; throw error; }
  finally { clearTimeout(timer); }
}
async function rememberBrowserCookies() {
  if (!context) return;
  for (const item of await context.cookies()) if (item.name === 'SESSION') rememberCookie(`${item.name}=${item.value}`);
}
async function runBusiness() {
  const before = ownedStock();
  const detail = await get(`/api/production/plans/${code}/kit-analysis`);
  const list = await get(`/api/lists/kit-analysis-list?keyword=${code}&page=1&pageSize=100`);
  check(detail.rows.length === 1 && list.rows.length === 1, 'two product models share exactly one material/warehouse row in both APIs');
  for (const [label, row] of [['detail', detail.rows[0]], ['list', list.rows[0]]]) {
    check(Number(row.requiredQty) === 16 && Number(row.availableQty) === 10 && Number(row.shortageQty) === 6, `${label}: demand 16, available 10, shortage 6`);
    check(row.status === '缺料' && row.issueWarehouseCode === `${code}-W`, `${label}: shortage and source warehouse are explicit`);
    check(row.productCode.includes(`${code}-A`) && row.productCode.includes(`${code}-B`), `${label}: both source product codes preserved`);
  }
  check(detail.rows[0].id === list.rows[0].id, 'both APIs expose the same stable aggregate row identity');
  try { browser = await chromium.launch({ headless: true }); } catch (error) { clientClosureFailed = true; throw error; }
  context = trackBrowserContext(await browser.newContext({ viewport: { width: 1920, height: 1080 } }));
  rememberCookie(await trackOperation(admin.installInBrowser(context)));
  const page = await context.newPage();
  await page.goto(frontend, { waitUntil: 'networkidle' });
  await page.getByTestId('module-生产管理').click();
  await page.getByTestId('query-kit-analysis-list').click();
  const panel = page.getByTestId('list-page-kit-analysis-list');
  await panel.waitFor();
  await panel.getByTestId('kit-mode-plan').click();
  const search = panel.getByPlaceholder('计划单号、BOM、成品、子件');
  await search.fill(code);
  await search.press('Enter');
  const row = panel.locator('tbody tr').filter({ hasText: code });
  await row.first().waitFor();
  check(await row.count() === 1, 'real list renders one merged row');
  const text = await row.innerText();
  check(text.includes('A197 齐套发料仓') && text.includes('缺料'), 'real row displays source warehouse and shortage state');
  const headers = await panel.locator('thead').innerText();
  check(headers.includes('发料仓库') && headers.includes('需求数量') && headers.includes('缺料数量'), 'real table exposes warehouse, demand and shortage columns');
  const domPath = path.join(artifactDir, 'kit-analysis-dom.txt'), screenshotPath = path.join(artifactDir, 'kit-analysis.png');
  await writeFile(domPath, await panel.ariaSnapshot(), { flag: 'wx', mode: 0o600 });
  await page.screenshot({ path: screenshotPath, fullPage: true });
  for (const [key, filename] of [['dom', domPath], ['screenshot', screenshotPath]]) result.artifacts[key] = {
    path: path.relative(root, filename), sha256: createHash('sha256').update(await readFile(filename)).digest('hex'), capturedAt: new Date().toISOString(), token, code
  };
  await settleBrowserRequests();
  check(ownedStock() === before, 'API and browser reads leave all run-owned stock and reservation columns unchanged');
  result.businessComplete = true;
}
async function closeBrowserClients() {
  const errors = [];
  try { await rememberBrowserCookies(); } catch (error) { errors.push(error); clientClosureFailed = true; }
  try { await settleBrowserRequests(); } catch (error) { errors.push(error); }
  if (browser) {
    try { await browser.close(); browser = null; context = null; }
    catch (error) { clientClosureFailed = true; errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'A197 browser closure failed');
}
async function logoutSessions() {
  const errors = [];
  for (const value of cookies) {
    try { await trackOperation(admin.logout(value)); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, 'A197 sequential logout failed');
  result.cleanupEvidence.sessionsLoggedOut = true;
}
async function cleanupFixture() {
  if (!seedAttempted) return;
  requireCondition(!browser && !clientClosureFailed && !requestOutcomeUncertain && !seedOutcomeUncertain && !cleanupSqlUncertain && !recoveryFailed
    && pendingRequests.size === 0 && browserRequests.size === 0 && result.cleanupEvidence.sessionsLoggedOut && result.cleanupEvidence.requestsDrained,
  'business cleanup requires proven clients responses sessions fence and recovery');
  const current = lockedSnapshot();
  const exists = validateBusinessOwnership(current, { allowEmpty: true });
  requireCondition(exists === seedConfirmed, 'confirmed fixture disappeared or unexpected seed appeared');
  await persistRecovery('before-exact-cleanup');
  if (exists) {
    const deletes = deletionOrder.map(key => {
      const rows = plannedRows[key], table = businessTables[key];
      return `DELETE FROM public.${identifier(table)} WHERE id IN (${uuidList(rows.map(row => row.id))});
        GET DIAGNOSTICS deleted_count=ROW_COUNT; IF deleted_count<>${rows.length} THEN RAISE EXCEPTION 'A197 exact deletion count changed'; END IF;`;
    }).join('\n');
    try {
      sql(`BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; ${lockTablesSql()}
        DO $a197_cleanup$ DECLARE deleted_count bigint; BEGIN ${metadataCasSql()}
          IF (${businessSnapshotSql()}) IS DISTINCT FROM ${literal(JSON.stringify(current))}::jsonb THEN RAISE EXCEPTION 'A197 full row or dependent set changed'; END IF;
          ${deletes}
        END $a197_cleanup$; COMMIT;`);
    } catch (error) { cleanupSqlUncertain = true; throw error; }
  }
  const after = lockedSnapshot();
  requireCondition(validateBusinessOwnership(after, { allowEmpty: true }) === false, 'exact business parent child stock or dependency residue');
  result.cleanupEvidence.businessRestored = true;
  result.cleanupEvidence.exactIds = Object.fromEntries(Object.entries(plannedRows).map(([key, rows]) => [key, rows.map(row => row.id)]));
  result.cleanupEvidence.completeSetsCompared = true;
  await persistRecovery('business-restored');
}
async function cleanup() {
  if (cleanupPromise) return cleanupPromise;
  cleanupPromise = (async () => {
    const errors = [];
    const attempt = async (phase, action) => { try { await action(); } catch (error) { errors.push({ phase, ...safeError(error) }); } };
    await attempt('browser closure', closeBrowserClients);
    await attempt('request completion', settlePendingRequests);
    await attempt('recovery', () => persistRecovery('before-cleanup'));
    await attempt('sequential logout', logoutSessions);
    if (admin) await attempt('admin fence', async () => {
      const drained = await trackOperation(admin.closeAndDrainRequestFence());
      requireCondition(drained.state === 'CLOSED' && drained.activeCount === 0, 'admin fence must prove CLOSED and zero active requests');
      result.cleanupEvidence.requestsDrained = true;
    });
    await attempt('exact business cleanup', cleanupFixture);
    if (admin) await attempt('admin identity cleanup', async () => {
      const closed = await admin.cleanup({ allowForcedRedisRelease: true });
      requireCondition(closed.closed === true, 'admin identity did not close'); result.cleanupEvidence.identityClosed = true;
    });
    result.cleanup = errors.length === 0;
    result.cleanupFailures = errors;
    result.cleanupEvidence.seedAttempted = seedAttempted;
    result.cleanupEvidence.seedConfirmed = seedConfirmed;
    result.cleanupEvidence.requestOutcomeUncertain = requestOutcomeUncertain;
    result.cleanupEvidence.seedOutcomeUncertain = seedOutcomeUncertain;
    result.cleanupEvidence.cleanupSqlUncertain = cleanupSqlUncertain;
    result.cleanupEvidence.clientClosureFailed = clientClosureFailed;
    result.cleanupEvidence.recoveryFailed = recoveryFailed;
    result.recoveryRequired = !result.cleanup;
    if (!result.cleanup) { result.ok = false; process.exitCode = 1; }
    await attempt('final recovery', () => persistRecovery('final-state'));
    result.cleanupEvidence.recoveryFailed = recoveryFailed;
    if (errors.length) { result.cleanup = false; result.ok = false; result.recoveryRequired = true; process.exitCode = 1; }
  })();
  return cleanupPromise;
}
async function run() {
  await initializeFixtures();
  await seed();
  await runBusiness();
}

try {
  await run();
  result.ok = true;
} catch (error) {
  result.failure = safeError(error); process.exitCode = 1;
} finally {
  try { await cleanup(); } catch (error) { result.ok = false; result.cleanup = false; result.cleanupFailure = safeError(error); process.exitCode = 1; }
  result.generatedAt = new Date().toISOString();
  const output = JSON.stringify(result, null, 2) + '\n';
  try {
    await mkdir(artifactDir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(artifactDir, 'result.json'), output, { flag: 'wx', mode: 0o600 });
    await writeFile(path.join(root, 'verification/a197-kit-analysis-regression.json'), output, { mode: 0o600 });
    console.log(output.trimEnd());
  } catch (error) {
    process.exitCode = 1;
    console.log(JSON.stringify({ ...result, ok: false, outputFailure: safeError(error) }, null, 2));
  }
}

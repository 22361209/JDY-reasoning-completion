#!/usr/bin/env node
// This contract loads text, not the live A197 module. All fixture/HTTP/browser/
// SQL effects execute against explicit in-memory adapters in a fresh VM.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const sourceUrl = new URL('./a197-kit-analysis-regression.mjs', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const sourceSha256 = createHash('sha256').update(source).digest('hex');
const sourceDirectory = path.dirname(fileURLToPath(sourceUrl));
const cases = [];
const observations = [];
const clone = value => JSON.parse(JSON.stringify(value));
let activeCase = '';

function uniqueIndex(text, marker) {
  const offset = text.indexOf(marker);
  assert(offset >= 0 && text.indexOf(marker, offset + marker.length) === -1,
    `unique source boundary required: ${marker.trim()}`);
  return offset;
}

function extract(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = [...text.matchAll(new RegExp(`^(?:async )?function ${escaped}\\(`, 'gm'))];
  assert.equal(matches.length, 1, `unique actual function required: ${name}`);
  const tail = text.slice(matches[0].index);
  let declaration = tail.split('\n', 1)[0];
  try { new vm.Script(declaration); }
  catch {
    // Whole-line closing braces do not mistake destructured parameters `}) {`
    // for the end of a declaration. Every resulting declaration is compiled.
    const closing = /^\}$/m.exec(tail);
    assert(closing, `actual closing boundary required: ${name}`);
    declaration = tail.slice(0, closing.index + 1);
  }
  new vm.Script(declaration, { filename: `actual-a197-${name}.vm` });
  return declaration;
}

async function check(name, action) {
  activeCase = name;
  await action();
  cases.push(name);
}

function uuid(index) {
  return `${index.toString(16).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function before(events, earlier, later) {
  const left = events.findIndex(item => item.name === earlier);
  const right = events.findIndex(item => item.name === later);
  assert(left >= 0 && right > left, `expected ${earlier} before ${later}`);
}

function unquoteSql(text) { return text.replaceAll("''", "'"); }

function jsonGuards(statement) {
  return [...statement.matchAll(/IS DISTINCT FROM\s+'((?:[^']|'')*)'::jsonb/g)]
    .map(match => JSON.parse(unquoteSql(match[1])));
}

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

function same(left, right) { return stable(left) === stable(right); }

const limits = [
  'Actual A197 source declarations and its top-level catch/finally are executed in a VM. The live regression, credential helper, Playwright and database drivers are never imported.',
  'External filesystem, actor, HTTP, browser and SQL effects are explicit in-memory models. The actual runBusiness function executes with modeled API/DOM values; this proves no live HTTP result or screenshot pixels.',
  'SQL argument bytes, emitted guards, source snapshots and refusal propagation are checked. No PostgreSQL statement is executed; this does not prove actual row locks, transaction atomicity, FK enforcement, waits or concurrent database behavior.',
  'A modeled committed receipt loss never establishes the state of a real database. Real restoration and the 16/10/6 UI/API assertions still require the standard targeted runner.',
  'Every injected fault must be reached and produce a failed final run. Retained recovery material is not reported as successful cleanup.'
];

const preservedBusinessAssertions = [
  'two product models share exactly one material/warehouse row in both APIs',
  'demand 16, available 10, shortage 6',
  'shortage and source warehouse are explicit',
  'both source product codes preserved',
  'both APIs expose the same stable aggregate row identity',
  'real list renders one merged row',
  'real row displays source warehouse and shortage state',
  'real table exposes warehouse, demand and shortage columns',
  'API and browser reads leave all run-owned stock and reservation columns unchanged'
];

function inspectBusinessSource() {
  const actual = extract(source, 'runBusiness');
  for (const text of preservedBusinessAssertions) assert(actual.includes(text), `retained business assertion: ${text}`);
  assert.match(actual, /requiredQty\)\s*===\s*16/);
  assert.match(actual, /availableQty\)\s*===\s*10/);
  assert.match(actual, /shortageQty\)\s*===\s*6/);
  assert.match(actual, /detail\.rows\[0\]\.id\s*===\s*list\.rows\[0\]\.id/);
  assert.match(actual, /width:\s*1920,\s*height:\s*1080/);
  assert(actual.includes('kit-analysis-dom.txt') && actual.includes('kit-analysis.png'));
  assert.match(extract(source, 'ownedStock'), /jsonb_agg\(b ORDER BY id\)/);
  assert.match(extract(source, 'ownedStock'), /WHERE product_id=/);
  assert(!extract(source, 'ownedStock').includes('AND warehouse_id='), 'all material balances, not just one warehouse');
}

async function sqlTransportContracts() {
  for (const [name, statement] of [
    ['ASCII one byte below 120 KiB', 'x'.repeat(120 * 1024 - 1)],
    ['UTF-8 one byte below 120 KiB', '汉'.repeat(40959) + 'xx']
  ]) {
    await check(`actual sql accepts ${name} through exactly one -c and ignored stdin`, () => {
      const h = fixture({ rawSql: true });
      assert.equal(h.methods.sql(statement), 'modeled-value');
      assert.equal(h.statements.length, 1);
      assert.equal(h.statements[0], statement);
    });
  }
  for (const [name, statement] of [
    ['ASCII exactly 120 KiB', 'x'.repeat(120 * 1024)],
    ['UTF-8 exactly 120 KiB', '汉'.repeat(40960)],
    ['UTF-8 above the boundary', '汉'.repeat(40960) + 'x']
  ]) {
    await check(`actual sql refuses ${name} before invoking its subprocess`, () => {
      const h = fixture({ rawSql: true });
      assert.throws(() => h.methods.sql(statement));
      assert.equal(h.statements.length, 0);
    });
  }
  await check('actual SQL error projection does not expose argv, SQL, stdout or stderr', () => {
    const h = fixture({ rawSql: true, fail: 'sql:raw' });
    let caught;
    try { h.methods.sql('SELECT contract_secret_sql_argv'); } catch (error) { caught = error; }
    assert(caught, 'injected subprocess error must propagate');
    assert(h.injectionHit, 'the actual subprocess adapter must have been reached');
    const publicText = JSON.stringify(h.methods.safeError(caught));
    for (const forbidden of ['contract_secret_sql_argv', 'contract-secret-stdout', 'contract-secret-stderr', 'exec docker']) {
      assert(!publicText.includes(forbidden), `private subprocess data escaped: ${forbidden}`);
    }
  });
}

const modeledTableColumns = {
  md_warehouse: ['id', 'system_no', 'code', 'name', 'audit_status'],
  md_product: ['id', 'system_no', 'code', 'name', 'unit', 'unit_id', 'product_category_id', 'default_warehouse_id', 'audit_status'],
  prod_bom: ['id', 'code', 'product_id', 'audit_status'],
  prod_bom_line: ['id', 'bom_id', 'child_bom_id', 'line_no', 'material_id', 'qty', 'unit_qty', 'issue_warehouse_id'],
  production_plan: ['id', 'bill_no', 'bom_id', 'product_id', 'warehouse_id', 'planned_qty', 'status', 'product_unit_snapshot'],
  production_plan_line: ['id', 'plan_id', 'line_no', 'bom_id', 'product_id', 'product_code_snapshot',
    'product_name_snapshot', 'warehouse_id', 'bom_code_snapshot', 'bom_version_no', 'planned_qty'],
  inv_stock_balance: ['id', 'product_id', 'warehouse_id', 'account_set_id', 'qty_on_hand', 'qty_available']
};

function columnType(name) {
  if (name === 'id' || name.endsWith('_id')) return 'uuid';
  if (name === 'system_no') return 'bigint';
  if (['line_no', 'version', 'bom_version_no'].includes(name)) return 'integer';
  if (name.includes('qty')) return 'numeric(19,4)';
  if (name.endsWith('_at')) return 'timestamp with time zone';
  if (name === 'enabled') return 'boolean';
  return 'text';
}

function modelMetadata() {
  return {
    databaseOid: '91001', schemaOid: '2200',
    tables: Object.entries(modeledTableColumns).map(([name, fields], index) => ({
      name, oid: String(92000 + index), kind: 'r', unsafe: false,
      triggers: name === 'production_plan' ? [{
        name: 'trg_fill_product_material_snapshot_attrs', type: 23, enabled: 'O', args: 0, qualified: false,
        constraint: '0', functionSchema: 'public', functionName: 'fill_product_material_snapshot_attrs',
        body: /const snapshotTriggerBody = `([\s\S]*?)`;/.exec(source)[1], securityDefiner: false,
        settings: null, language: 'plpgsql', argumentCount: 0, returnType: 'trigger',
        columns: ['gross_weight_snapshot', 'net_weight_snapshot', 'product_id', 'product_unit_snapshot']
      }] : [],
      columns: [...new Set([...fields, 'version', 'created_at', 'updated_at', 'nullable_extra'])].map(field => ({
        name: field, type: columnType(field), notNull: !['nullable_extra', 'child_bom_id'].includes(field),
        default: field === 'id' ? 'gen_random_uuid()' : field === 'system_no' ? "nextval('modeled_sequence'::regclass)" : field === 'version' ? '1'
          : field.endsWith('_at') ? 'now()' : null,
        generated: '', identity: ''
      }))
    })), foreignKeys: [
      { oid: '93001', definition: 'FOREIGN KEY (child_bom_id) REFERENCES prod_bom(id)', sourceSchema: 'public',
        sourceTable: 'prod_bom_line', sourceOid: '92003', sourceColumn: 'child_bom_id', targetColumn: 'id',
        sourceWidth: 1, targetWidth: 1, sourceUnsafe: false },
      { oid: '93002', definition: 'FOREIGN KEY (plan_id) REFERENCES production_plan(id)', sourceSchema: 'public',
        sourceTable: 'production_task', sourceOid: '94000', sourceColumn: 'plan_id', targetColumn: 'id',
        sourceWidth: 1, targetWidth: 1, sourceUnsafe: false }
    ]
  };
}

function recorder(options) {
  const events = [], counts = new Map();
  let injectionHit = false;
  return {
    events,
    get injectionHit() { return injectionHit; },
    event(name, detail = {}) {
      const occurrence = (counts.get(name) || 0) + 1;
      counts.set(name, occurrence);
      events.push({ name, occurrence, ...detail });
      if (!injectionHit && name === options.fail && occurrence === (options.occurrence || 1)) {
        injectionHit = true;
        const error = new Error(`modeled failure at ${name}: exec docker contract_secret_sql_argv`);
        error.stdout = 'contract-secret-stdout';
        error.stderr = 'contract-secret-stderr';
        error.status = 1;
        error.code = 'ECONNRESET';
        throw error;
      }
    }
  };
}

const functionNames = [...source.matchAll(/^(?:async )?function ([A-Za-z0-9_]+)\(/gm)].map(match => match[1]);
assert.equal(new Set(functionNames).size, functionNames.length, 'unique actual top-level function names');
for (const name of ['initializeFixtures', 'runBusiness', 'run', 'cleanup', 'seed', 'sql', 'sanitized',
  'buildPlannedRows', 'plannedOverrides', 'plannedValueSql', 'businessSnapshotSql', 'validateBusinessOwnership', 'cleanupFixture']) {
  assert(functionNames.includes(name), `actual implementation function required: ${name}`);
}
const firstFunction = /^(?:async )?function /m.exec(source);
assert(firstFunction, 'actual state/function boundary');
const stateSource = source.slice(uniqueIndex(source, 'const root = '), firstFunction.index)
  .replaceAll('import.meta.dirname', JSON.stringify(sourceDirectory));
const stateNames = ['code', 'ids', 'systemNumbers', 'plannedAt', 'businessTables', 'seedSnapshot', 'result', 'admin', 'browser', 'context', 'seedAttempted', 'seedConfirmed',
  'seedOutcomeUncertain', 'cleanupSqlUncertain', 'requestOutcomeUncertain', 'clientClosureFailed', 'recoveryFailed',
  'pendingRequests', 'cookies', 'browserRequests', 'plannedRows', 'metadata', 'metadataBaseline',
  'dependencies', 'dependenciesBaseline', 'secrets', 'fixtureAttempted', 'cleanupEvidence'];
const stateGetter = `function contractState() { return {${stateNames.map(name =>
  `${name}: typeof ${name} === 'undefined' ? undefined : ${name}`).join(',')}}; }`;
const compiled = new vm.Script(stateSource + '\n' + functionNames.map(name => extract(source, name)).join('\n')
  + '\n' + stateGetter + '\n({' + [...functionNames, 'contractState'].join(',') + '})',
{ filename: 'actual-a197-r9-contract.vm' });
const driverOffset = source.lastIndexOf('\ntry {');
assert(driverOffset > firstFunction.index, 'actual top-level try/catch/finally required');
const driverSource = source.slice(driverOffset);
assert(driverSource.includes('finally') && driverSource.includes('await run()'), 'actual driver calls run and cleanup');
const driver = new vm.Script(`(async () => {${driverSource}\n})()`, { filename: 'actual-a197-driver.vm' });

function kitBody(h) {
  const { code } = h.state();
  return { rows: [{ id: 'modeled-stable-aggregate', requiredQty: 16, availableQty: 10, shortageQty: 6,
    status: '缺料', issueWarehouseCode: `${code}-W`, productCode: `${code}-A,${code}-B` }] };
}

function browserModel(h) {
  const handlers = new Map();
  function on(name, action) {
    if (!handlers.has(name)) handlers.set(name, []);
    handlers.get(name).push(action);
  }
  function emit(name, value) { for (const action of handlers.get(name) || []) action(value); }
  function locator(label) {
    return {
      async click() { h.event(`ui:click:${label}`); },
      async waitFor() { h.event(`ui:wait:${label}`); },
      async fill(value) { h.event('ui:search-fill'); assert.equal(value, h.state().code); },
      async press(key) { h.event('ui:search-enter'); assert.equal(key, 'Enter'); },
      first() { return this; },
      filter() { return this; },
      locator: child => locator(child),
      getByPlaceholder: child => locator(child),
      async count() { h.event('ui:row-count'); return 1; },
      async innerText() {
        h.event(`ui:text:${label}`);
        return label === 'thead' ? '发料仓库 需求数量 可用数量 缺料数量'
          : `${h.state().code}-A ${h.state().code}-B A197 齐套发料仓 16 10 6 缺料`;
      },
      async ariaSnapshot() { h.event('ui:dom'); return 'modeled DOM: 发料仓库 需求数量16 可用数量10 缺料数量6'; }
    };
  }
  const page = {
    on,
    async goto() {
      h.event('browser:goto');
      if (h.options.browserKind) {
        h.browserInjectionHit = true;
        const request = { url: () => (h.options.browserOrigin || 'http://127.0.0.1:8080') + '/api/contract-probe' };
        emit('request', request);
        if (h.options.browserKind === 'pending') return;
        if (h.options.browserKind === 'failed') { emit('requestfailed', request); return; }
        if (h.options.browserKind !== 'missing-response') emit('response', {
          request: () => request,
          status: () => h.options.browserKind === '503' ? 503 : 200,
          async body() {
            h.event('browser:body');
            if (h.options.browserKind === 'body-reject') throw new Error('modeled browser body loss');
            if (h.options.browserKind === 'body-pending') await new Promise(() => {});
            return Buffer.from('{}');
          }
        });
        emit('requestfinished', request);
      }
    },
    getByTestId: label => locator(label),
    setDefaultTimeout() {},
    async screenshot(options) {
      h.event('browser:screenshot'); h.screenshots.push(clone(options));
      h.files.set(options.path, Buffer.from('explicitly modeled PNG bytes; no pixels verified'));
    }
  };
  const context = {
    on, emit,
    async newPage() { h.event('browser:page'); return page; },
    async cookies() { h.event('browser:cookies'); return [{ name: 'SESSION', value: 'modeled-browser-secret' }]; },
    async close() { h.event('browser:context-close'); context.closed = true; },
    async storageState() { return { cookies: [{ name: 'SESSION', value: 'modeled-browser-secret' }], origins: [] }; }
  };
  const browser = {
    async newContext(options) {
      h.event('browser:context');
      assert.deepEqual(clone(options.viewport), { width: 1920, height: 1080 });
      return context;
    },
    async close() { h.event('browser:close'); browser.closed = true; }
  };
  h.browser = browser; h.browserContext = context;
  return { launch: async () => { h.event('browser:launch'); return browser; } };
}

function emptySnapshot(h) {
  const referenceTables = [...new Set(['doc_edit_lock', 'inv_stock_txn', 'sys_operation_log',
    ...h.metadata.foreignKeys.filter(row => !Object.values(h.state().businessTables).includes(row.sourceTable)).map(row => row.sourceTable)])].sort();
  return { ...Object.fromEntries(Object.keys(h.state().businessTables).map(key => [key, []])),
    references: Object.fromEntries(referenceTables.map(table => [table, []])) };
}

function plannedScalar(expression) {
  if (expression.startsWith('NULL::')) return null;
  const quoted = /^'((?:[^']|'')*)'::(.+)$/.exec(expression);
  const constant = /^\((.+)\)::(.+)$/.exec(expression);
  assert(quoted || constant, `unsupported modeled SQL scalar: ${expression}`);
  let value = quoted ? unquoteSql(quoted[1]) : constant[1];
  const type = (quoted || constant)[2];
  if (/^'(?:[^']|'')*'(?:::.+)?$/.test(value)) value = unquoteSql(/^'((?:[^']|'')*)'/.exec(value)[1]);
  if (/^(?:numeric|integer|bigint|smallint)/.test(type)) return Number(value);
  if (type === 'boolean') return value === 'true';
  if (type === 'jsonb') return JSON.parse(value);
  return value;
}

function fixture(options = {}) {
  const record = recorder(options);
  const h = {
    options, caseName: activeCase, event: record.event, events: record.events,
    get injectionHit() { return record.injectionHit; },
    statements: [], recovery: [], screenshots: [], files: new Map(),
    metadata: modelMetadata(), dependencies: {
      unit: { id: uuid(901), code: 'PCS', name: '件', enabled: true, audit_status: 'AUDITED', version: 1 },
      category: { id: uuid(902), code: 'CONTRACT', name: 'modeled category', enabled: true, version: 1 },
      accountSet: { id: uuid(903), code: 'BLD-TEST', schema_name: 'public', enabled: true, version: 1 }
    },
    actors: [], lockedReads: 0, seedCalls: 0, cleanupCalls: 0, activeLogouts: 0, maxLogouts: 0,
    modelRefusalHit: false, mutationHit: false, report: null
  };
  if (options.metadata) { options.metadata(h.metadata); h.mutationHit = true; }
  if (options.dependencies) { options.dependencies(h.dependencies); h.mutationHit = true; }
  let nextId = 1;
  const fakeProcess = { env: {}, argv: ['node', 'a197-kit-analysis-regression.mjs', ...(options.afterSeed ? ['--test-fault-after-seed'] : [])], exitCode: 0 };
  function actorFactory(_base, configuration) {
    h.event('actor:create');
    assert.equal(configuration.label, 'a197_kit');
    const actor = {
      userId: uuid(950), username: 'r_a197_contract_111111111111', requestFenceGeneration: 1,
      secretValues: ['modeled-initial-password'], opened: false, cleanupCalls: 0,
      sensitiveArtifactValues() { return [...actor.secretValues]; },
      async login() { h.event('actor:login'); actor.secretValues.push('SESSION=modeled-api-secret'); return 'SESSION=modeled-api-secret'; },
      async openRequestFence() {
        h.event('actor:open'); actor.opened = true;
        return { state: options.openState || 'OPEN', activeCount: options.openActive || 0 };
      },
      async installInBrowser() {
        h.event('actor:browser-login'); actor.secretValues.push('SESSION=modeled-browser-secret');
        return 'SESSION=modeled-browser-secret';
      },
      async logout(value) {
        h.activeLogouts += 1; h.maxLogouts = Math.max(h.maxLogouts, h.activeLogouts);
        try { h.event('actor:logout'); assert(value.startsWith('SESSION=')); await Promise.resolve(); }
        finally { h.activeLogouts -= 1; }
      },
      async closeAndDrainRequestFence() {
        h.event('actor:drain');
        return { state: options.fenceState || (actor.opened ? 'CLOSED' : 'UNMANAGED'), activeCount: options.fenceActive || 0 };
      },
      async cleanup() {
        actor.cleanupCalls += 1; h.event('actor:cleanup');
        assert.equal(actor.cleanupCalls, 1, 'actual cleanup must not repeat actor ownership');
        return { closed: options.identityClosed !== false };
      }
    };
    h.actors.push(actor); return actor;
  }
  const context = vm.createContext({ Error, AggregateError, TypeError, SyntaxError, URL, Date, Buffer,
    Object, Array, String, Number, Boolean, JSON, Map, Set, Promise, path, createHash,
    randomBytes: length => Buffer.alloc(length, 0x11), randomUUID: () => uuid(nextId++),
    AbortSignal: { timeout: milliseconds => ({ milliseconds }) }, process: fakeProcess,
    console: { log: output => { h.event('console:result'); h.report = JSON.parse(output); } },
    setTimeout: (action, milliseconds) => {
      assert.equal(milliseconds, 30000);
      const handle = { cancelled: false };
      if (options.forceTimeout) queueMicrotask(() => { if (!handle.cancelled) { h.timeoutHit = true; action(); } });
      return handle;
    },
    clearTimeout: handle => { if (handle) handle.cancelled = true; },
    mkdir: async (filename, configuration) => {
      h.event(filename.includes('a210-r9-recovery') ? 'mkdir:recovery' : 'mkdir:artifacts');
      assert.equal(configuration.mode, 0o700);
    },
    writeFile: async (filename, content, configuration) => {
      assert.equal(configuration.mode, 0o600);
      if (filename.includes('a210-r9-recovery')) {
        assert.equal(configuration.flag, 'wx');
        const data = JSON.parse(content); h.event(`persist:${data.stage}`);
        h.recovery.push({ filename, data });
      } else if (filename.endsWith('kit-analysis-dom.txt')) {
        h.event('write:dom'); assert.equal(configuration.flag, 'wx');
      } else {
        h.event(filename.endsWith('/result.json') ? 'write:unique-result' : 'write:fixed-result');
        JSON.parse(content);
      }
      h.files.set(filename, Buffer.from(content));
    },
    readFile: async filename => {
      h.event(filename.endsWith('.png') ? 'read:screenshot' : 'read:dom');
      assert(h.files.has(filename), 'only artifacts created by this modeled run may be read');
      return h.files.get(filename);
    },
    execFileSync: (program, argv, configuration) => {
      assert.equal(program, 'docker');
      assert.equal(argv.filter(value => value === '-c').length, 1);
      assert.equal(argv.at(-2), '-c');
      assert.equal(argv[0], 'exec');
      assert.equal(configuration.input, undefined);
      assert.deepEqual(clone(configuration.stdio), ['ignore', 'pipe', 'pipe']);
      assert.equal(configuration.encoding, 'utf8');
      const statement = argv.at(-1);
      assert(Buffer.byteLength(statement, 'utf8') < 120 * 1024);
      h.statements.push(statement);
      if (options.rawSql) { h.event('sql:raw'); return ' modeled-value \n'; }
      try { return executeSql(h, statement); }
      catch (error) {
        if (error?.code === 'ERR_ASSERTION' || String(error?.message).startsWith('unexpected SQL')) h.modelInvariantError = error.message;
        throw error;
      }
    },
    fetch: async (url, configuration) => {
      h.event('api:request');
      assert(String(url).includes('/kit-analysis'));
      assert.equal(configuration.headers.Cookie, 'SESSION=modeled-api-secret');
      return {
        ok: options.apiStatus ? options.apiStatus < 400 : true,
        status: options.apiStatus || 200,
        async json() {
          h.event('api:body');
          if (h.bodyDeferred) await h.bodyDeferred.promise;
          h.event('api:body-done');
          if (options.apiBadBody) return { rows: [] };
          return kitBody(h);
        }
      };
    },
    createIsolatedAdminSessionFixture: actorFactory,
    chromium: browserModel(h)
  });
  h.context = context; h.process = fakeProcess;
  h.methods = compiled.runInContext(context);
  h.state = () => h.methods.contractState();
  h.database = emptySnapshot(h);
  observations.push(h);
  return h;
}

function executeSql(h, statement) {
  const state = h.state();
  const isSeed = statement.includes('DO $a197_seed$');
  const isCleanup = statement.includes('DO $a197_cleanup$');
  const isReadback = statement.includes('DO $a197_readback$');
  const requireGuards = expected => {
    assert(statement.startsWith('BEGIN;') && /COMMIT;\s*$/.test(statement));
    assert(statement.includes(h.methods.lockTablesSql()), 'actual same lock set surrounds mutation/readback');
    assert(statement.includes("SET LOCAL lock_timeout='5s'") && statement.includes("SET LOCAL statement_timeout='30s'"));
    const guards = jsonGuards(statement);
    for (const value of expected) assert(guards.some(guard => same(guard, value)), 'actual SQL contains the entire expected JSONB CAS operand');
  };
  const modeledRefusal = condition => {
    if (!condition) {
      h.modelRefusalHit = true;
      throw new Error('modeled SQL CAS/dependency refusal; not a PostgreSQL execution');
    }
  };
  if (isSeed) {
    h.seedCalls += 1; h.event('sql:seed-before');
    requireGuards([state.metadata, state.dependencies]);
    assert(h.recovery.some(item => item.data.stage === 'complete-plan-before-seed'));
    assert(h.recovery.some(item => item.data.stage === 'seed-attempt'));
    if (h.options.beforeSeed) { h.options.beforeSeed(h); h.mutationHit = true; }
    modeledRefusal(same(h.metadata, state.metadata) && same(h.dependencies, state.dependencies));
    modeledRefusal(Object.values(h.database).every(value => Array.isArray(value) ? value.length === 0
      : Object.values(value).every(rows => rows.length === 0)));
    const matches = [...statement.matchAll(/INSERT INTO public\."([a-z_]+)" SELECT \* FROM jsonb_populate_recordset\(NULL::public\."([a-z_]+)",'((?:[^']|'')*)'::jsonb\);/g)];
    assert.equal(matches.length, 7, 'seven exact full-row insertion groups');
    for (const match of matches) {
      assert.equal(match[1], match[2]);
      const key = Object.keys(state.businessTables).find(name => state.businessTables[name] === match[1]);
      assert(key, 'only the seven fixed fixture tables are written');
      const rows = JSON.parse(unquoteSql(match[3]));
      assert(same(rows, state.plannedRows[key]), 'INSERT rows must equal the previously durable full plan');
      h.database[key] = clone(rows);
    }
    if (h.options.afterSeedCommit) { h.options.afterSeedCommit(h); h.mutationHit = true; }
    h.event('sql:seed-committed');
    return '';
  }
  if (isCleanup) {
    h.cleanupCalls += 1; h.event('sql:cleanup-before');
    const before = clone(h.database);
    requireGuards([state.metadata, before]);
    if (h.options.beforeDelete) { h.options.beforeDelete(h); h.mutationHit = true; }
    modeledRefusal(same(h.metadata, state.metadata));
    const snapshotGuard = jsonGuards(statement).find(value => value.references !== undefined);
    modeledRefusal(same(h.database, snapshotGuard));
    const deletes = [...statement.matchAll(/DELETE FROM public\."([a-z_]+)" WHERE id IN \(([^)]+)\);/g)];
    assert.equal(deletes.length, 7, 'all seven deletes have the exact UUID predicate shape');
    assert.equal((statement.match(/DELETE FROM/g) || []).length, 7, 'no extra or predicate-free deletion');
    assert.equal((statement.match(/GET DIAGNOSTICS deleted_count=ROW_COUNT/g) || []).length, 7);
    const keys = [];
    for (const match of deletes) {
      const key = Object.keys(state.businessTables).find(name => state.businessTables[name] === match[1]);
      assert(key); keys.push(key);
      const selected = [...match[2].matchAll(/'([0-9a-f-]+)'::uuid/g)].map(value => value[1]);
      assert.deepEqual(selected.sort(), state.plannedRows[key].map(row => row.id).sort());
      assert(statement.includes(`IF deleted_count<>${selected.length} THEN`));
      assert.deepEqual(h.database[key].map(row => row.id).sort(), selected);
    }
    assert.deepEqual(keys, ['balances', 'planLines', 'plans', 'bomLines', 'boms', 'products', 'warehouses']);
    h.database = emptySnapshot(h);
    if (h.options.afterDelete) { h.options.afterDelete(h, before); h.mutationHit = true; }
    h.event('sql:cleanup-committed');
    return '';
  }
  if (isReadback) {
    h.lockedReads += 1; h.event('sql:locked-read', { read: h.lockedReads });
    requireGuards([state.metadata]);
    if (h.options.beforeRead) { h.options.beforeRead(h, h.lockedReads); }
    modeledRefusal(same(h.metadata, state.metadata));
    return JSON.stringify(h.database);
  }
  if (statement.startsWith('/* A197 metadata */')) {
    h.event('sql:metadata'); return JSON.stringify(h.metadata);
  }
  if (statement.startsWith('/* A197 baseline dependencies */')) {
    h.event('sql:dependencies'); return JSON.stringify(h.dependencies);
  }
  if (statement.startsWith('/* A197 full planned rows */')) {
    h.event('sql:plan');
    const overrides = h.methods.plannedOverrides(), planned = {};
    for (const [key, table] of Object.entries(state.businessTables)) {
      const columns = state.metadata.tables.find(item => item.name === table).columns;
      planned[key] = overrides[key].map(row => Object.fromEntries(columns.map(column => {
        const expression = h.methods.plannedValueSql(column, row);
        assert(statement.includes(`${expression} AS "${column.name}"`), 'planning query includes each actual emitted typed scalar');
        return [column.name, plannedScalar(expression)];
      }))).sort((left, right) => left.id.localeCompare(right.id));
    }
    assert.equal(Object.values(planned).flat().length, 12);
    return JSON.stringify(planned);
  }
  if (statement.startsWith('SELECT COALESCE(jsonb_agg(b ORDER BY id)')) {
    h.event('sql:stock');
    if (h.options.stockMutation && h.events.filter(event => event.name === 'sql:stock').length === 2) {
      h.options.stockMutation(h); h.mutationHit = true;
    }
    return JSON.stringify(h.database.balances.filter(row => row.product_id === state.ids.material));
  }
  throw new Error('unexpected SQL outside the explicit A197 memory model');
}

async function runTop(h) {
  let timer;
  try {
    await Promise.race([driver.runInContext(h.context), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`VM contract stalled: ${h.caseName}`)), 3000);
    })]);
  } finally { clearTimeout(timer); }
  assert.equal(h.modelInvariantError, undefined, `explicit I/O model invariant failed: ${h.modelInvariantError}`);
  assert(h.report, 'the actual top-level final reporting path must execute');
  return h.report;
}

function failed(h) {
  assert.equal(h.report.ok, false, 'a reached fault cannot be reported as PASS');
  assert.equal(h.process.exitCode, 1);
  assert(h.report.failure || h.report.outputFailure || h.report.cleanupFailures?.length || h.report.cleanupFailure,
    'failed result keeps a safe primary or cleanup diagnosis');
}

function retained(h) {
  failed(h);
  assert.equal(h.cleanupCalls, 0, 'no cleanup mutation was submitted');
  assert.notEqual(h.report.cleanupEvidence.businessRestored, true);
  assert.equal(h.report.recoveryRequired, true);
}

await check('actual source preserves the twelve original kit business assertions and all-column stock read', inspectBusinessSource);
await sqlTransportContracts();

await check('actual top-level normal path plans twelve rows, proves closure and deletes only their UUIDs', async () => {
  const h = fixture(); await runTop(h);
  assert.equal(h.report.ok, true); assert.equal(h.process.exitCode, 0);
  assert.equal(h.report.businessComplete, true); assert.equal(h.report.assertions.length, 12);
  assert.equal(h.report.cleanup, true); assert.equal(h.report.recoveryRequired, false);
  for (const field of ['sessionsLoggedOut', 'requestsDrained', 'identityClosed', 'businessRestored', 'completeSetsCompared']) {
    assert.equal(h.report.cleanupEvidence[field], true, `normal closure: ${field}`);
  }
  assert.equal(h.seedCalls, 1); assert.equal(h.cleanupCalls, 1); assert.equal(h.lockedReads, 4);
  assert.equal(h.maxLogouts, 1); assert.equal(h.actors[0].cleanupCalls, 1);
  assert.equal(Object.values(h.report.cleanupEvidence.exactIds).flat().length, 12);
  assert.equal(new Set(Object.values(h.report.cleanupEvidence.exactIds).flat()).size, 12);
  assert(same(h.database, emptySnapshot(h)));
  before(h.events, 'persist:complete-plan-before-seed', 'sql:seed-before');
  before(h.events, 'sql:seed-committed', 'persist:seed-confirmed');
  before(h.events, 'api:body-done', 'browser:close');
  before(h.events, 'browser:close', 'actor:logout');
  before(h.events, 'actor:logout', 'actor:drain');
  before(h.events, 'actor:drain', 'sql:cleanup-before');
  before(h.events, 'sql:cleanup-committed', 'actor:cleanup');
  const plan = h.recovery.find(item => item.data.stage === 'complete-plan-before-seed').data;
  assert.equal(Object.keys(plan.ids).length, 12);
  assert(same(plan.plannedRows, h.state().plannedRows));
  for (const rows of Object.values(plan.plannedRows)) for (const row of rows) {
    assert(Object.hasOwn(row, 'nullable_extra') && Object.hasOwn(row, 'created_at') && Object.hasOwn(row, 'version'));
  }
  const count = h.events.length; await h.methods.cleanup();
  assert.equal(h.events.length, count, 'actual cleanup promise is idempotent');
});

const failurePoints = [
  ['mkdir:artifacts', 1], ['mkdir:recovery', 1], ['persist:allocated-identities', 1], ['actor:create', 1],
  ['persist:admin-created', 1], ['actor:login', 1], ['actor:open', 1], ['sql:metadata', 1], ['sql:dependencies', 1],
  ['sql:plan', 1], ['sql:locked-read', 1], ['persist:complete-plan-before-seed', 1], ['persist:seed-attempt', 1],
  ['sql:seed-before', 1], ['sql:seed-committed', 1], ['sql:locked-read', 2], ['persist:seed-confirmed', 1],
  ['api:request', 1], ['api:request', 2], ['api:body', 1], ['api:body', 2], ['api:body-done', 1],
  ['browser:launch', 1], ['browser:context', 1], ['actor:browser-login', 1], ['browser:page', 1],
  ['browser:goto', 1], ['ui:search-enter', 1], ['ui:row-count', 1], ['ui:dom', 1], ['write:dom', 1],
  ['browser:screenshot', 1], ['read:dom', 1], ['read:screenshot', 1], ['browser:cookies', 1],
  ['browser:close', 1], ['persist:before-cleanup', 1], ['actor:logout', 1], ['actor:logout', 2],
  ['actor:drain', 1], ['sql:locked-read', 3], ['persist:before-exact-cleanup', 1],
  ['sql:cleanup-before', 1], ['sql:cleanup-committed', 1], ['sql:locked-read', 4],
  ['persist:business-restored', 1], ['actor:cleanup', 1], ['persist:final-state', 1],
  ['write:unique-result', 1], ['write:fixed-result', 1]
];
for (const [point, occurrence] of failurePoints) {
  await check(`actual driver fails and preserves diagnosis after ${point} occurrence ${occurrence}`, async () => {
    const h = fixture({ fail: point, occurrence }); await runTop(h);
    assert.equal(h.injectionHit, true, `fault must be reached: ${point}/${occurrence}`);
    failed(h); assert(h.seedCalls <= 1 && h.cleanupCalls <= 1, 'no mutation retry');
    for (const actor of h.actors) assert.equal(actor.cleanupCalls, 1, 'best-effort identity closure is still attempted exactly once');
    if (['actor:logout', 'actor:drain', 'browser:close', 'browser:cookies', 'browser:launch'].includes(point)) retained(h);
    if (point === 'actor:logout') assert.equal(h.events.filter(event => event.name === 'actor:logout').length, 2,
      'all known cookies are attempted even after one logout failure');
    if (point === 'sql:seed-committed') {
      assert.equal(h.report.seedReceiptRecovered, true);
      assert.equal(h.report.cleanupEvidence.seedOutcomeUncertain, false);
      assert.equal(h.report.cleanupEvidence.businessRestored, true);
    }
    if (point === 'sql:seed-before') {
      assert.equal(h.report.seedReceiptRecovered, true);
      assert.equal(h.report.cleanupEvidence.seedConfirmed, false);
      assert.equal(h.cleanupCalls, 0, 'proved empty model readback submits no DELETE');
    }
    if (point === 'sql:cleanup-committed') {
      assert.equal(h.report.cleanupEvidence.cleanupSqlUncertain, true);
      assert.notEqual(h.report.cleanupEvidence.businessRestored, true);
      assert.equal(h.cleanupCalls, 1);
    }
    if (point === 'persist:final-state') {
      assert.equal(h.report.cleanup, false);
      assert.equal(h.report.recoveryRequired, true);
      assert.equal(h.report.cleanupEvidence.recoveryFailed, true);
      assert(h.report.cleanupFailures.some(item => item.phase === 'final recovery'));
    }
  });
}

await check('documented fault after confirmed seed is reached and ends FAIL after exact restoration', async () => {
  const h = fixture({ afterSeed: true }); await runTop(h); failed(h);
  assert.match(h.report.failure.message, /injected client failure after fixture commit/);
  assert.equal(h.seedCalls, 1); assert.equal(h.cleanupCalls, 1);
  assert.equal(h.report.cleanupEvidence.businessRestored, true);
  assert.equal(h.events.some(event => event.name === 'api:request'), false);
});

for (const [state, active] of [['OPEN', 0], ['UNMANAGED', 0], ['CLOSED', 1]]) {
  await check(`actual cleanup refuses fence ${state} with active ${active}`, async () => {
    const h = fixture({ fenceState: state, fenceActive: active }); await runTop(h); retained(h);
    assert(h.events.some(event => event.name === 'actor:drain'));
    assert.notEqual(h.report.cleanupEvidence.requestsDrained, true);
    assert.equal(h.actors[0].cleanupCalls, 1);
  });
}
for (const [state, active] of [['CLOSED', 0], ['OPEN', 1], ['UNMANAGED', 0]]) {
  await check(`actual initialization refuses opening receipt ${state} with active ${active}`, async () => {
    const h = fixture({ openState: state, openActive: active }); await runTop(h); failed(h);
    assert.equal(h.seedCalls, 0); assert.equal(h.cleanupCalls, 0);
    assert(h.events.some(event => event.name === 'actor:open'));
    assert.equal(h.actors[0].cleanupCalls, 1);
  });
}
await check('identity cleanup without closed receipt cannot manufacture successful cleanup', async () => {
  const h = fixture({ identityClosed: false }); await runTop(h); failed(h);
  assert.equal(h.report.cleanupEvidence.businessRestored, true);
  assert.notEqual(h.report.cleanupEvidence.identityClosed, true);
});

for (const options of [{ apiStatus: 503 }, { apiBadBody: true }]) {
  await check(`actual API checks fail for ${options.apiStatus ? 'HTTP 503 body' : 'structurally invalid body'}`, async () => {
    const h = fixture(options); await runTop(h); failed(h);
    assert(h.events.some(event => event.name === 'api:body-done'), 'response body was consumed');
    assert.equal(h.events.filter(event => event.name === 'api:request').length, options.apiStatus ? 1 : 2);
    if (options.apiStatus) retained(h);
  });
}

for (const origin of ['http://127.0.0.1:8080', 'http://127.0.0.1:5173']) {
  for (const kind of ['503', 'body-reject', 'failed', 'missing-response', 'pending', 'body-pending']) {
    await check(`actual browser tracker refuses ${kind} at supported origin ${origin}`, async () => {
      const h = fixture({ browserOrigin: origin, browserKind: kind, forceTimeout: kind.includes('pending') });
      await runTop(h); retained(h);
      assert.equal(h.browserInjectionHit, true);
      assert.equal(h.report.cleanupEvidence.requestOutcomeUncertain, true);
      if (kind.includes('pending')) assert.equal(h.timeoutHit, true);
    });
  }
}
await check('actual browser tracker excludes unrelated origin without consuming its response body', async () => {
  const h = fixture({ browserOrigin: 'http://unrelated.invalid', browserKind: '503' }); await runTop(h);
  assert.equal(h.browserInjectionHit, true); assert.equal(h.report.ok, true);
  assert.equal(h.events.some(event => event.name === 'browser:body'), false);
});

await check('actual planned mapping fixes every UUID, code, parent and stock coordinate before mutation', async () => {
  const h = fixture(); await runTop(h); assert.equal(h.report.ok, true);
  const { ids, code, plannedRows, systemNumbers } = h.state();
  assert.equal(Object.keys(ids).length, 12); assert.equal(new Set(Object.values(ids)).size, 12);
  assert.equal(new Set(Object.values(systemNumbers)).size, 4);
  assert(Object.values(systemNumbers).every(Number.isSafeInteger));
  assert.deepEqual(plannedRows.warehouses.map(row => [row.id, row.code]), [[ids.warehouse, `${code}-W`]]);
  for (const [key, suffix] of [['material', 'M'], ['parentA', 'A'], ['parentB', 'B']]) {
    const row = plannedRows.products.find(item => item.id === ids[key]);
    assert.equal(row.code, `${code}-${suffix}`); assert.equal(row.default_warehouse_id, ids.warehouse);
    assert.equal(row.unit_id, h.dependencies.unit.id); assert.equal(row.product_category_id, h.dependencies.category.id);
    assert.equal(row.system_no, systemNumbers[key]);
  }
  for (const [index, side] of ['A', 'B'].entries()) {
    const bom = plannedRows.boms.find(row => row.id === ids[`bom${side}`]);
    const line = plannedRows.bomLines.find(row => row.id === ids[`bomLine${side}`]);
    const planLine = plannedRows.planLines.find(row => row.id === ids[`planLine${side}`]);
    assert.equal(bom.code, `${code}-B${side}`); assert.equal(bom.product_id, ids[`parent${side}`]);
    assert.equal(line.bom_id, bom.id); assert.equal(line.material_id, ids.material);
    assert.equal(line.issue_warehouse_id, ids.warehouse); assert.equal(line.qty, 8); assert.equal(line.unit_qty, 8);
    assert.equal(planLine.plan_id, ids.plan); assert.equal(planLine.line_no, index + 1);
    assert.equal(planLine.bom_id, bom.id); assert.equal(planLine.product_id, ids[`parent${side}`]);
    assert.equal(planLine.planned_qty, 1); assert.equal(planLine.warehouse_id, ids.warehouse);
  }
  assert.equal(plannedRows.plans[0].id, ids.plan); assert.equal(plannedRows.plans[0].bill_no, code);
  assert.equal(plannedRows.plans[0].planned_qty, 2); assert.equal(plannedRows.plans[0].bom_id, ids.bomA);
  assert.equal(plannedRows.balances[0].id, ids.balance);
  assert.equal(plannedRows.balances[0].product_id, ids.material); assert.equal(plannedRows.balances[0].warehouse_id, ids.warehouse);
  assert.equal(plannedRows.balances[0].account_set_id, h.dependencies.accountSet.id);
  assert.equal(plannedRows.balances[0].qty_on_hand, 10); assert.equal(plannedRows.balances[0].qty_available, 10);
  const snapshotSql = h.methods.businessSnapshotSql();
  for (const expected of ['"child_bom_id"', '"production_task"', '"inv_stock_txn"', '"doc_edit_lock"', '"sys_operation_log"']) {
    assert(snapshotSql.includes(expected), `actual snapshot covers ${expected}`);
  }
  assert(!h.statements.some(statement => /setval\s*\(/i.test(statement)), 'no shared sequence restoration');
  assert(!h.statements.find(statement => statement.startsWith('/* A197 full planned rows */')).includes('nextval('),
    'explicit system numbers avoid evaluating the shared default sequence');
});

const drifts = [
  ['product UUID/code swap', h => { [h.database.products[0].code, h.database.products[1].code] = [h.database.products[1].code, h.database.products[0].code]; }],
  ['BOM parent mapping swap', h => { [h.database.boms[0].product_id, h.database.boms[1].product_id] = [h.database.boms[1].product_id, h.database.boms[0].product_id]; }],
  ['BOM child parent swap', h => { [h.database.bomLines[0].bom_id, h.database.bomLines[1].bom_id] = [h.database.bomLines[1].bom_id, h.database.bomLines[0].bom_id]; }],
  ['plan child parent swap', h => { h.database.planLines[0].bom_id = h.state().ids.bomB; }],
  ['plan child line number swap', h => { [h.database.planLines[0].line_no, h.database.planLines[1].line_no] = [h.database.planLines[1].line_no, h.database.planLines[0].line_no]; }],
  ['same-count BOM child replacement', h => { h.database.bomLines[0].id = uuid(991); }],
  ['same-count plan child replacement', h => { h.database.planLines[0].id = uuid(992); }],
  ['new same-parent BOM child', h => { h.database.bomLines.push({ ...h.database.bomLines[0], id: uuid(993), line_no: 2 }); }],
  ['new same-parent plan child', h => { h.database.planLines.push({ ...h.database.planLines[0], id: uuid(994), line_no: 3 }); }],
  ['partial planned set', h => { h.database.products.pop(); }],
  ['complete set unexpectedly absent', h => { h.database = emptySnapshot(h); }],
  ['new material balance in another warehouse', h => { h.database.balances.push({ ...h.database.balances[0], id: uuid(995), warehouse_id: uuid(996) }); }],
  ['balance full-row version drift', h => { h.database.balances[0].version += 1; }],
  ['nonbusiness nullable column drift', h => { h.database.products[0].nullable_extra = 'changed'; }],
  ['unknown stock transaction', h => { h.database.references.inv_stock_txn.push({ id: uuid(997), product_id: h.state().ids.material }); }],
  ['unknown incoming production task', h => { h.database.references.production_task.push({ id: uuid(998), plan_id: h.state().ids.plan }); }],
  ['unknown document lock', h => { h.database.references.doc_edit_lock.push({ bill_no: h.state().code }); }],
  ['unknown operation fact', h => { h.database.references.sys_operation_log.push({ id: uuid(999), target_id: h.state().ids.plan }); }],
  ['missing dependency source in snapshot', h => { delete h.database.references.production_task; }],
  ['unplanned dependency source in snapshot', h => { h.database.references.unplanned_table = []; }]
];
for (const [name, mutate] of drifts) {
  await check(`actual complete ownership check refuses ${name} before DELETE`, async () => {
    const h = fixture({ beforeRead: (model, read) => { if (read === 3) { mutate(model); model.mutationHit = true; } } });
    await runTop(h); retained(h);
    assert.equal(h.mutationHit, true); assert.equal(h.seedCalls, 1);
    assert.equal(h.actors[0].cleanupCalls, 1);
  });
}
for (const [name, mutate] of drifts.slice(0, 18)) {
  await check(`actual locked cleanup SQL binds full rows and rejects modeled concurrent ${name}`, async () => {
    const h = fixture({ beforeDelete: mutate }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.modelRefusalHit, true);
    assert.equal(h.cleanupCalls, 1);
    assert.equal(h.events.some(event => event.name === 'sql:cleanup-committed'), false);
    assert.equal(h.report.cleanupEvidence.cleanupSqlUncertain, true);
    assert.notEqual(h.report.cleanupEvidence.businessRestored, true);
  });
}

for (const [name, mutate] of [
  ['database OID', metadata => { metadata.databaseOid = '99999'; }],
  ['schema OID', metadata => { metadata.schemaOid = '99998'; }],
  ['new external FK', metadata => { metadata.foreignKeys.push({ ...metadata.foreignKeys[1], oid: '99997', sourceSchema: 'foreign_schema' }); }],
  ['new DELETE trigger', metadata => { metadata.tables[0].triggers.push({ name: 'unexpected-delete', type: 9 }); }],
  ['RLS or rule/inheritance unsafe marker', metadata => { metadata.tables[0].unsafe = true; }]
]) {
  await check(`actual cleanup metadata CAS binds ${name} before any deletion`, async () => {
    const h = fixture({ beforeDelete: model => mutate(model.metadata) }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.modelRefusalHit, true);
    assert.equal(h.events.some(event => event.name === 'sql:cleanup-committed'), false);
  });
}

for (const [name, mutate] of [
  ['partial rows', h => { h.database.planLines.pop(); }],
  ['same-count replaced child', h => { h.database.bomLines[0].id = uuid(999); }],
  ['complete rows with unknown fact', h => { h.database.references.inv_stock_txn.push({ id: uuid(999) }); }],
  ['changed nonbusiness column', h => { h.database.products[0].nullable_extra = 'changed'; }],
  ['changed metadata', h => { h.metadata.schemaOid = '99999'; }]
]) {
  await check(`committed seed receipt loss retains unknown for ${name} and never retries INSERT`, async () => {
    const h = fixture({ fail: 'sql:seed-committed', afterSeedCommit: mutate }); await runTop(h); retained(h);
    assert.equal(h.injectionHit, true); assert.equal(h.mutationHit, true);
    assert.equal(h.seedCalls, 1); assert.equal(h.report.cleanupEvidence.seedOutcomeUncertain, true);
    assert.notEqual(h.report.seedReceiptRecovered, true);
    assert.equal(h.events.some(event => event.name === 'api:request'), false);
  });
}
await check('source readback cannot clear an unrelated request uncertainty flag', async () => {
  const h = fixture({ fail: 'sql:seed-committed', afterSeedCommit: model => {
    // Execute actual tracking code; the rejection marks its independent sticky flag.
    model.methods.trackOperation(Promise.reject(new Error('modeled unrelated request failure'))).catch(() => {});
  } });
  await runTop(h); retained(h);
  assert.equal(h.injectionHit, true); assert.equal(h.report.seedReceiptRecovered, true);
  assert.equal(h.report.cleanupEvidence.seedOutcomeUncertain, false);
  assert.equal(h.report.cleanupEvidence.requestOutcomeUncertain, true);
});

await check('initial locked baseline collision fails before seed without adopting existing rows', async () => {
  const h = fixture({ beforeRead: (model, read) => {
    if (read === 1) { model.database.warehouses = clone(model.state().plannedRows.warehouses); model.mutationHit = true; }
  } });
  await runTop(h); failed(h);
  assert.equal(h.mutationHit, true); assert.equal(h.seedCalls, 0); assert.equal(h.cleanupCalls, 0);
  assert.equal(h.database.warehouses.length, 1);
});
await check('seed dependency CAS refuses drift after durable planning and does not retry', async () => {
  const h = fixture({ beforeSeed: model => { model.dependencies.unit.version += 1; } }); await runTop(h); failed(h);
  assert.equal(h.mutationHit, true); assert.equal(h.modelRefusalHit, true);
  assert.equal(h.seedCalls, 1); assert.equal(h.cleanupCalls, 0);
  assert.equal(h.report.seedReceiptRecovered, true);
});
await check('actual post-delete independent snapshot refuses residue despite successful SQL return', async () => {
  const h = fixture({ afterDelete: (model, prior) => { model.database.planLines = prior.planLines.slice(0, 1); } });
  await runTop(h); failed(h);
  assert.equal(h.mutationHit, true); assert.equal(h.cleanupCalls, 1); assert.equal(h.lockedReads, 4);
  assert.notEqual(h.report.cleanupEvidence.businessRestored, true);
});
await check('original all-column ownedStock proof detects a reservation/version change after modeled reads', async () => {
  const h = fixture({ stockMutation: model => { model.database.balances[0].version += 1; } });
  await runTop(h); retained(h); assert.equal(h.mutationHit, true);
  assert.match(h.report.failure.message, /all run-owned stock and reservation columns unchanged/);
});

const metadataRefusals = [
  ['missing owned table', value => { value.tables.pop(); }],
  ['partition/inheritance table kind', value => { value.tables[0].kind = 'p'; }],
  ['RLS/rule/inheritance marker', value => { value.tables[0].unsafe = true; }],
  ['external-schema incoming FK', value => { value.foreignKeys[0].sourceSchema = 'another_tenant'; }],
  ['composite source FK', value => { value.foreignKeys[0].sourceWidth = 2; }],
  ['composite target FK', value => { value.foreignKeys[0].targetWidth = 2; }],
  ['non-ID FK target', value => { value.foreignKeys[0].targetColumn = 'code'; }],
  ['masked referencing table', value => { value.foreignKeys[0].sourceUnsafe = true; }],
  ['unsafe source identifier', value => { value.foreignKeys[0].sourceTable = 'foreign;DELETE'; }],
  ['unknown user trigger', value => { value.tables[0].triggers.push({ name: 'unknown' }); }],
  ['missing required V69 trigger', value => { value.tables.find(row => row.name === 'production_plan').triggers = []; }],
  ['changed V69 body', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].body += '\n-- changed'; }],
  ['V69 disabled', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].enabled = 'D'; }],
  ['V69 DELETE event', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].type = 31; }],
  ['V69 security definer', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].securityDefiner = true; }],
  ['V69 function settings', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].settings = ['search_path=other']; }],
  ['V69 changed columns', value => { value.tables.find(row => row.name === 'production_plan').triggers[0].columns.pop(); }],
  ['generated column', value => { value.tables[0].columns[0].generated = 's'; }],
  ['identity column', value => { value.tables[0].columns[0].identity = 'a'; }],
  ['unplanned nonconstant default', value => { value.tables[0].columns.find(column => column.name === 'nullable_extra').default = 'gen_random_uuid()'; }],
  ['unplanned required column', value => { value.tables[0].columns.find(column => column.name === 'nullable_extra').notNull = true; }],
  ['unsupported typed column', value => { value.tables[0].columns[0].type = 'bytea'; }],
  ['missing planned column', value => { value.tables[0].columns = value.tables[0].columns.filter(column => column.name !== 'code'); }]
];
for (const [name, mutate] of metadataRefusals) {
  await check(`actual metadata/planning boundary rejects ${name} before any fixture INSERT`, async () => {
    const h = fixture({ metadata: mutate }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true);
    assert(h.events.some(event => event.name === 'sql:metadata'));
    assert.equal(h.seedCalls, 0); assert.equal(h.cleanupCalls, 0);
    assert.equal(h.actors[0].cleanupCalls, 1);
  });
}
for (const field of ['unit', 'category', 'accountSet']) {
  await check(`actual initialization refuses absent ${field} dependency before seed`, async () => {
    const h = fixture({ dependencies: value => { value[field] = null; } }); await runTop(h); failed(h);
    assert.equal(h.mutationHit, true); assert.equal(h.seedCalls, 0); assert.equal(h.cleanupCalls, 0);
  });
}

await check('actual secret refresh is longest-first and redacts newly acquired and escaped values', async () => {
  const h = fixture(); await runTop(h); assert.equal(h.report.ok, true);
  const actor = h.actors[0];
  actor.secretValues.push('contract-overlap', 'contract-overlap-with-long-suffix');
  assert.equal(h.methods.sanitized('contract-overlap-with-long-suffix contract-overlap'), '[redacted] [redacted]');
  const fresh = 'contract-fresh-"quoted"-\\path\nline';
  actor.secretValues.push(fresh);
  const escaped = JSON.stringify(fresh).slice(1, -1);
  assert.equal(h.methods.sanitized(fresh + ' ' + escaped), '[redacted] [redacted]');
  h.methods.rememberCookie('SESSION=contract-new-cookie');
  assert.equal(h.methods.sanitized('SESSION=contract-new-cookie'), '[redacted]');
  const privateFailure = new Error('exec docker contract_secret_sql_argv contract-secret-stdout contract-secret-stderr');
  privateFailure.stdout = 'secret-output'; privateFailure.stderr = 'secret-error'; privateFailure.argv = ['private-argument'];
  privateFailure.code = 'ECONNRESET'; privateFailure.status = 1;
  const projected = h.methods.safeError(privateFailure);
  assert.deepEqual(Object.keys(projected).sort(), ['code', 'kind', 'message', 'status']);
  assert(!JSON.stringify(projected).includes('contract_secret_sql_argv'));
  const safeFailure = new Error(fresh + ' contract-overlap-with-long-suffix'); safeFailure.a197Safe = true;
  assert.equal(h.methods.safeError(safeFailure).message, '[redacted] [redacted]');
});

await check('actual pending operation keeps cleanup before logout, fence and deletion until its body settles', async () => {
  const h = fixture();
  await h.methods.initializeFixtures(); await h.methods.seed();
  const body = deferred();
  const pending = h.methods.trackOperation(body.promise);
  const closing = h.methods.cleanup();
  for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
  assert.equal(h.state().pendingRequests.size, 1);
  assert.equal(h.events.some(event => event.name === 'actor:logout'), false);
  assert.equal(h.events.some(event => event.name === 'actor:drain'), false);
  assert.equal(h.cleanupCalls, 0);
  body.resolve(); await pending; await closing;
  assert.equal(h.state().pendingRequests.size, 0);
  assert.equal(h.state().result.cleanup, true); assert.equal(h.cleanupCalls, 1);
});

console.log(JSON.stringify({
  ok: true, contract: 'A210-R9 actual-source kit fixture cleanup', count: cases.length, cases,
  sourceSha256, sourceDigests: { 'scripts/a197-kit-analysis-regression.mjs': sourceSha256 },
  actualFunctions: functionNames, actualTopLevelDriver: true, actualBusinessFunction: true,
  observations: observations.map(h => ({
    case: h.caseName, injectedAt: h.options.fail || null, occurrence: h.options.occurrence || null,
    injectionHit: h.injectionHit, mutationHit: h.mutationHit, modeledCasRefusalHit: h.modelRefusalHit,
    browserInjectionHit: Boolean(h.browserInjectionHit), timeoutHit: Boolean(h.timeoutHit),
    actualFinalOk: h.report?.ok ?? null, actualExitCode: h.process.exitCode,
    seedSubmissions: h.seedCalls, cleanupSubmissions: h.cleanupCalls, lockedReadbacks: h.lockedReads,
    maximumConcurrentLogouts: h.maxLogouts, identityCleanupAttempts: h.actors.map(actor => actor.cleanupCalls),
    recoveryStages: h.recovery.map(item => item.data.stage)
  })), limits
}, null, 2));

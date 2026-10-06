#!/usr/bin/env node
// Load the actual migration regression as text. No live regression module,
// database, Redis, HTTP listener or child process is executed by this contract.
import assert from 'node:assert/strict';
import { createHash, pbkdf2Sync, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { currentMigrationHead, assertPublishedMigrationHistory } from './helpers/current-migration-head.mjs';

const sourceUrl = new URL('./a196-password-migration-regression.mjs', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const sourceSha256 = createHash('sha256').update(source).digest('hex');
assert.equal(sourceSha256, '443f8c39c5df8e6a0e81655b9941b14993069049ea3ae7c6acc901dd48179da0', 'reviewed R14 source binding changed');
const healthHelperSource = await readFile(new URL('./helpers/regression-health-request.mjs', import.meta.url), 'utf8');
const sourceDirectory = path.dirname(fileURLToPath(sourceUrl));
const cases = [];
const observations = [];
const faultProofs = [];
const clone = value => JSON.parse(JSON.stringify(value));
const sha = value => createHash('sha256').update(value).digest('hex');
let activeCase = '';

function uniqueIndex(text, marker) {
  const offset = text.indexOf(marker);
  assert(offset >= 0 && text.indexOf(marker, offset + marker.length) === -1,
    `unique actual source boundary required: ${marker.trim()}`);
  return offset;
}

function extract(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declarations = [...text.matchAll(new RegExp(`^(?:async )?function ${escaped}\\(`, 'gm'))];
  assert.equal(declarations.length, 1, `unique actual function required: ${name}`);
  const tail = text.slice(declarations[0].index);
  let declaration = tail.split('\n', 1)[0];
  try { new vm.Script(declaration); }
  catch {
    const closing = /^\}$/m.exec(tail);
    assert(closing, `whole-line closing brace required: ${name}`);
    declaration = tail.slice(0, closing.index + 1);
  }
  new vm.Script(declaration, { filename: `actual-a196-migration-${name}.vm` });
  return declaration;
}

async function check(name, action) {
  activeCase = name;
  await action();
  cases.push(name);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function before(events, earlier, later) {
  const left = events.findIndex(event => event.name === earlier);
  const right = events.findIndex(event => event.name === later);
  assert(left >= 0 && right > left, `expected ${earlier} before ${later}`);
}

const limits = [
  'Actual migration regression declarations, complete run/finally and signal registration execute in a fresh VM. The live regression is never imported.',
  'Repository source files, currentMigrationHead and its published-history validator are real read-only inputs. The actual regression filesystem operations remain modeled; no migration is executed by reading its source.',
  'External filesystem, child process, process-tree, health response, PostgreSQL and Redis operations use explicit in-memory adapters. Model refusals are not evidence of real PostgreSQL locking, command completion, process ownership or network behavior.',
  'readClosedLoopbackHealth is an explicit external HTTP adapter in this VM. Only complete modeled bodies or explicitly injected closed startup failures carry closure proof; the separate real HTTP contract validates the actual helper and socket close behavior.',
  'SQL argv, UTF-8 bounds, exact namespace selection and returned provenance are checked against actual emitted source operations. The model does not parse or execute PostgreSQL statements.',
  'The name-based dropdb command and preceding OID/marker observation are separate operations. This contract cannot establish atomic server-side OID compare-and-delete or eliminate the final replacement gap.',
  'The real migration and password/idempotence outcomes require the single standard targeted runner. Simulated lost receipts and modeled cleanup do not prove the outcome of a real server transaction.',
  'Each named injected fault must be reached and preserve a failed final result. Model assertion errors are kept separately so the source catch cannot conceal a broken adapter.'
];

// This unchanged helper only reads repository source files. Its actual frozen
// history checks are used by every modeled business run, without a copied
// implementation of the published checksum contract.
const repositoryRoot = path.resolve(sourceDirectory, '..');
const migrationsDirectory = path.join(repositoryRoot, 'backend/src/main/resources/db/migration');
const actualHead = await currentMigrationHead(migrationsDirectory);
const migrationHelperSource = await readFile(new URL('./helpers/current-migration-head.mjs', import.meta.url), 'utf8');
const publishedDeclaration = migrationHelperSource.slice(
  uniqueIndex(migrationHelperSource, 'const PUBLISHED_MIGRATIONS ='),
  uniqueIndex(migrationHelperSource, 'const CRC_TABLE ='));
const publishedRows = new vm.Script(`${publishedDeclaration}\nPUBLISHED_MIGRATIONS;`).runInNewContext();
const historyFixture = actualHead.sourceScripts.map(script => {
  const version = script.startsWith('db.migration.') ? script.match(/\.V(\d+)__/)[1] : script.match(/^V(\d+)__/)[1];
  const published = publishedRows.find(row => row.version === version);
  return { version, script, type: script.startsWith('db.migration.') ? 'JDBC' : 'SQL',
    checksum: published?.checksum ?? (version === '124' ? 124196001 : 123), success: true };
});
const passwordSalt = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const warehouseHash = '{pbkdf2-sha256-v1}' + Buffer.concat([
  passwordSalt, pbkdf2Sync('warehouse123', passwordSalt, 600_000, 32, 'sha256')
]).toString('hex');
const userFixture = [
  { id: '00000000-0000-4000-8000-000000000001', username: 'warehouse', password_hash: warehouseHash,
    version: 1, session_generation: 0 },
  { id: '00000000-0000-4000-8000-000000000002', username: 'sales', password_hash: warehouseHash,
    version: 1, session_generation: 0 }
];

function modelError(label) {
  const error = new Error(`private-model-error ${label} contract-password contract-sql contract-stdout contract-stderr`);
  error.code = 'EIO';
  error.status = 1;
  error.stdout = Buffer.from('contract-stdout');
  error.stderr = Buffer.from('contract-stderr');
  return error;
}

function failureController(options, events) {
  const hits = [];
  const invariantErrors = [];
  let reported = false;
  return {
    hits, invariantErrors,
    is(name) { return options.fault === name; },
    hit(name) {
      if (options.fault !== name) return false;
      hits.push(name);
      events.push({ name: `fault:${name}` });
      return true;
    },
    fail(name) {
      if (this.hit(name)) throw modelError(name);
    },
    invariant(condition, message) {
      if (condition) return;
      const error = new Error(`model invariant: ${message}`);
      invariantErrors.push(error);
      throw error;
    },
    assertValid() {
      assert.equal(invariantErrors.length, 0, invariantErrors.map(error => error.message).join('\n'));
      if (options.fault) assert(hits.includes(options.fault), `named injection was not reached: ${options.fault}`);
      if (options.fault && !reported) {
        faultProofs.push({ fault: options.fault, hitCount: hits.length, boundary: options.rawSql ? 'direct actual SQL' : 'complete actual driver' });
        reported = true;
      }
    }
  };
}

function safePublicOutput(text) {
  for (const value of ['contract-password', 'contract-sql', 'contract-stdout', 'contract-stderr', warehouseHash]) {
    assert(!text.includes(value), 'public result contains a private modeled value');
  }
}

const repositoryFiles = new Map([[fileURLToPath(sourceUrl), Buffer.from(source)]]);
for (const directory of [migrationsDirectory, path.join(repositoryRoot, 'backend/src/main/java/db/migration')]) {
  for (const name of await readdir(directory)) {
    if (!/^V\d+__.+\.(?:sql|java)$/.test(name)) continue;
    const filename = path.join(directory, name);
    repositoryFiles.set(filename, await readFile(filename));
  }
}
for (const relative of ['scripts/helpers/current-migration-head.mjs', 'scripts/helpers/regression-process-tree.mjs',
  'scripts/helpers/regression-health-request.mjs',
  'backend/pom.xml', 'backend/mvnw', 'backend/src/main/resources/application.yml', 'backend/src/main/resources/application-local.yml']) {
  const filename = path.join(repositoryRoot, relative);
  repositoryFiles.set(filename, await readFile(filename));
}

function memoryFilesystem(controller, events, hooks = {}) {
  const files = new Map([...repositoryFiles].map(([filename, bytes]) => [filename, Buffer.from(bytes)]));
  const directories = new Map();
  const modes = new Map();
  const handles = new Map();
  let nextFd = 20;
  const filenameOf = value => value instanceof URL ? fileURLToPath(value) : String(value);
  const statFor = filename => {
    const info = {
    uid: 1000, gid: 1000, dev: 1, ino: 100 + [...files.keys(), ...directories.keys()].indexOf(filename),
    nlink: 1, size: files.get(filename)?.length ?? 0, mtimeMs: 1,
    mode: (directories.has(filename) ? 0o040000 : 0o100000) | (modes.get(filename) ?? 0o600),
    isFile: () => files.has(filename), isDirectory: () => directories.has(filename), isSymbolicLink: () => false
    };
    return hooks.onStat?.(filename, info) ?? info;
  };
  async function write(filename, bytes, options = {}) {
    filename = filenameOf(filename);
    if (typeof options === 'string') options = { encoding: options };
    const buffer = Buffer.isBuffer(bytes) ? Buffer.from(bytes) : Buffer.from(String(bytes));
    await hooks.beforeWrite?.(filename, buffer, options);
    if (options.flag === 'wx') controller.invariant(!files.has(filename), 'exclusive private file was overwritten');
    files.set(filename, buffer);
    if (options.mode !== undefined) modes.set(filename, options.mode);
    events.push({ name: 'file:write', filename, bytes: buffer.length });
    await hooks.afterWrite?.(filename, buffer, options);
  }
  async function read(filename, options) {
    filename = filenameOf(filename);
    const replacement = await hooks.beforeRead?.(filename);
    const bytes = replacement === undefined ? files.get(filename) : replacement;
    controller.invariant(bytes !== undefined, `unmodeled file read: ${filename}`);
    const encoding = typeof options === 'string' ? options : options?.encoding;
    return encoding ? Buffer.from(bytes).toString(encoding) : Buffer.from(bytes);
  }
  const api = {
    async mkdir(filename, options = {}) {
      filename = filenameOf(filename);
      await hooks.beforeMkdir?.(filename, options);
      directories.set(filename, true); modes.set(filename, options.mode ?? 0o700);
      events.push({ name: 'file:mkdir', filename, mode: options.mode });
    },
    writeFile: write, readFile: read,
    async readdir(directory) {
      const prefix = filenameOf(directory) + path.sep;
      return [...files.keys()].filter(filename => filename.startsWith(prefix) && !filename.slice(prefix.length).includes(path.sep))
        .map(filename => filename.slice(prefix.length));
    },
    async stat(filename) { return statFor(filenameOf(filename)); },
    async lstat(filename) { return statFor(filenameOf(filename)); },
    async chmod(filename, mode) { modes.set(filenameOf(filename), mode); },
    async open(filename, flags, mode) {
      filename = filenameOf(filename);
      await hooks.beforeOpen?.(filename, flags, mode);
      if (flags === 'wx') controller.invariant(!files.has(filename), 'exclusive log file was overwritten');
      if (flags !== 'r') { files.set(filename, Buffer.from('modeled private Maven output\n')); modes.set(filename, mode ?? 0o600); }
      const fd = nextFd++;
      const handle = { fd, filename, closed: false,
        async writeFile(bytes, options) { return write(filename, bytes, options); },
        async readFile(options) { return read(filename, options); },
        async stat() { return statFor(filename); },
        async sync() {},
        async close() {
          await hooks.beforeClose?.(filename);
          this.closed = true; events.push({ name: 'file:close', filename });
        }
      };
      handles.set(fd, handle);
      return handle;
    }
  };
  return { api, files, directories, modes, handles };
}

function processBoundary(controller, events, filesystem, options, advanceClock) {
  const children = [];
  const registered = new Set();
  const signalled = [];
  function spawnModel(command, args, settings) {
    controller.invariant(command === './mvnw' && JSON.stringify(args) === '["spring-boot:run"]', 'only the approved Spring entrypoint');
    controller.invariant(settings.cwd === path.join(repositoryRoot, 'backend') && settings.detached === false,
      'backend cwd and non-detached process required');
    controller.invariant(settings.stdio[0] === 'ignore' && settings.stdio[1] === settings.stdio[2]
      && filesystem.handles.has(settings.stdio[1]), 'private log descriptors and ignored stdin required');
    controller.invariant(!children.some(child => child.alive), 'two migration backends must never overlap');
    controller.fail('spawn:before');
    const child = new EventEmitter();
    Object.assign(child, { pid: 41000 + children.length, exitCode: null, signalCode: null, alive: true, settings });
    children.push(child);
    events.push({ name: 'process:spawn', pid: child.pid, env: clone(settings.env) });
    if (controller.hit('register:exited-root')) {
      child.alive = false; child.exitCode = 1;
    }
    return child;
  }
  function register(info) {
    controller.invariant(children.includes(info.child), 'registration must use a returned owned child');
    controller.fail('register:failure');
    if (!info.child.alive) throw Object.assign(modelError('root exited before registration'), { code: 'REGRESSION_PROCESS_IDENTITY_UNPROVEN' });
    registered.add(info);
    events.push({ name: 'process:register', pid: info.child.pid });
    return info;
  }
  function alive(info) {
    controller.invariant(registered.has(info), 'unregistered PID must never be queried as an owned tree');
    controller.fail('process:identity');
    return info.child.alive;
  }
  function signal(info, signalName) {
    controller.invariant(registered.has(info), 'unregistered PID must never be signalled');
    controller.invariant(['SIGTERM', 'SIGKILL'].includes(signalName), 'only bounded TERM/KILL escalation');
    controller.fail('process:signal');
    signalled.push({ pid: info.child.pid, signal: signalName });
    events.push({ name: `process:${signalName}`, pid: info.child.pid });
    if (controller.hit('process:remains')) return [];
    if (options.requireKill && signalName === 'SIGTERM') return [info.child.pid];
    info.child.alive = false; info.child.exitCode = 0; info.child.signalCode = signalName;
    info.child.emit('exit', 0, signalName); info.child.emit('close', 0, signalName);
    events.push({ name: 'process:closed', pid: info.child.pid });
    return [info.child.pid];
  }
  async function sleep(milliseconds) {
    controller.invariant(Number.isFinite(milliseconds) && milliseconds > 0 && milliseconds <= 1000, 'bounded process polling delay');
    advanceClock(milliseconds);
  }
  return { children, registered, signalled, spawn: spawnModel, registerRegressionProcessTree: register,
    regressionProcessTreeIsAlive: alive, signalRegressionProcessTree: signal, sleep };
}

function fixture(options = {}) {
  const events = [], outputs = [], commands = [], sqlStatements = [], redisDeleted = [], dropped = [];
  const controller = failureController(options, events);
  let clock = Date.UTC(2026, 9, 4), randomCounter = 0, headCalls = 0, migrationReads = 0;
  let db = null, markerWritten = false, createCalls = 0, dropCalls = 0, currentContext;
  const maintenance = { databaseOid: '5', postmasterStartedAt: '2026-10-04 00:00:00+00' };
  const redisKeys = new Set();
  const state = () => currentContext.__state();
  const filesystem = memoryFilesystem(controller, events, {
    onStat(filename, info) {
      if (info.isDirectory() && filename.startsWith('/tmp/jdy-a210-r14-') && controller.hit('private:directory-mode')) info.mode = 0o040755;
      if (info.isFile() && filename.endsWith('-intent-before-source.json') && controller.hit('private:file-owner')) info.uid = 2000;
      return info;
    },
    async beforeMkdir(filename) {
      if (filename.startsWith('/tmp/jdy-a210-r14-')) controller.fail('initialize:mkdir');
    },
    async beforeOpen(filename) {
      for (const stage of ['intent-before-source', 'empty-baseline', 'creation-intent', 'created-oid-before-marker', 'ownership-confirmed',
        'migration-1-launch-intent', 'before-cleanup', 'database-drop-intent', 'final-state']) {
        if (filename.endsWith(`-${stage}.json`)) controller.fail(`persist:${stage}`);
      }
      if (filename.endsWith('/a196-password-migration-regression.json')) controller.fail('result:write');
    },
    async beforeRead(filename) {
      if (filename.endsWith('/migration-1.log')) controller.fail('log:read');
      if (filename === fileURLToPath(sourceUrl) && migrationReads > 0 && controller.hit('source:changed')) {
        return Buffer.from(source + '\n// modeled unexpected concurrent source edit\n');
      }
    },
    async beforeClose(filename) {
      if (filename.endsWith('/migration-1.log')) controller.fail('log:close');
    }
  });
  const processModel = processBoundary(controller, events, filesystem, options, value => { clock += value; });
  class ModelDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const env = { JDY_DATABASE_PASSWORD: 'contract-password', JDY_DATABASE_USER: 'jdy',
    JDY_POSTGRES_CONTAINER: 'jdy-erp-postgres', JDY_REDIS_CONTAINER: 'jdy-erp-redis',
    JDY_DATABASE_PORT: '5432', JDY_REDIS_PORT: '6379', JDY_REDIS_HOST: '127.0.0.1', JDY_REDIS_DB: '0' };
  for (const [fault, key, value] of [['initialize:credential', 'JDY_DATABASE_PASSWORD', ''],
    ['initialize:inherited', 'SPRING_APPLICATION_JSON', '{"model":"refused"}']]) {
    if (controller.is(fault)) Object.defineProperty(env, key, { enumerable: true, configurable: true,
      get() { controller.hit(fault); return value; } });
  }
  const signalHandlers = new Map();
  const modelProcess = { env, pid: 40000, exitCode: undefined, getuid: () => 1000,
    stdout: { write(value) { outputs.push(String(value)); } },
    on(event, handler) { signalHandlers.set(event, handler); return this; },
    once(event, handler) { signalHandlers.set(event, handler); return this; },
    removeListener(event, handler) { if (signalHandlers.get(event) === handler) signalHandlers.delete(event); return this; },
    exit(code) { this.exitCode = code; events.push({ name: 'process:exit-request', code }); } };

  function execFileSync(executable, args, settings) {
    controller.invariant(executable === 'docker' && args[0] === 'exec', 'only modeled guarded Docker boundary');
    controller.invariant(settings.stdio[0] === 'ignore' && !Object.hasOwn(settings, 'input'), 'all controlled commands ignore stdin');
    commands.push({ executable, args: [...args], settings });
    const tool = args[2], plan = state().plan;
    if (tool === 'createdb') {
      controller.invariant(args[1] === plan.container && JSON.stringify(args.slice(3)) === JSON.stringify(['-U', 'jdy', '-O', 'jdy', plan.database]), 'exact create argv');
      ++createCalls; events.push({ name: 'db:create' });
      controller.fail('create:rejected');
      controller.invariant(db === null, 'never overwrite a preexisting database');
      db = { oid: '42001', name: plan.database, owner: 'jdy', comment: null };
      controller.fail('create:receipt-lost');
      return '';
    }
    if (tool === 'dropdb') {
      controller.invariant(args[1] === plan.container && JSON.stringify(args.slice(3)) === JSON.stringify(['-U', 'jdy', '--if-exists', '--force', plan.database]), 'exact drop argv');
      ++dropCalls; dropped.push(plan.database); events.push({ name: 'db:drop' });
      controller.invariant(dropCalls === 1, 'a drop outcome must never be retried');
      controller.invariant(!processModel.children.some(child => child.alive), 'no drop while any modeled producer is alive');
      controller.fail('drop:rejected');
      db = null;
      if (controller.hit('drop:replacement')) db = { oid: '42002', name: plan.database, owner: 'replacement-owner', comment: 'replacement-marker' };
      controller.fail('drop:receipt-lost');
      return '';
    }
    if (tool === 'redis-cli') {
      controller.invariant(args[1] === plan.redisContainer && JSON.stringify(args.slice(3, 6)) === '["-n","0","--raw"]', 'Redis database zero raw mode');
      const command = args.slice(6);
      if (command[0] === '--scan') {
        controller.invariant(command.length === 3 && command[1] === '--pattern', 'exact SCAN shape');
        const prefix = command[2].slice(0, -2);
        controller.invariant(plan.namespaces.includes(prefix) && command[2] === `${prefix}:*`, 'exact colon-delimited namespace');
        events.push({ name: 'redis:scan', prefix });
        if (createCalls === 0 && controller.hit(`baseline:redis-${plan.namespaces.indexOf(prefix) + 1}`)) redisKeys.add(`${prefix}:preexisting`);
        if (markerWritten && controller.hit('redis:foreign')) return 'jdy:some-other-run:key';
        const keys = [...redisKeys].filter(key => key.startsWith(`${prefix}:`));
        return keys.length ? keys.join('\n') + '\n' : '';
      }
      controller.invariant(command[0] === 'DEL' && command.length === 2, 'only one exact observed key may be deleted');
      const key = command[1];
      controller.invariant(plan.namespaces.some(prefix => key.startsWith(`${prefix}:`)), 'foreign Redis delete refused');
      controller.invariant(redisKeys.has(key), 'DEL must preserve the exact observed key bytes');
      controller.invariant(!processModel.children.some(child => child.alive), 'no Redis deletion while a producer is alive');
      events.push({ name: 'redis:delete', key }); redisDeleted.push(key);
      controller.fail('redis:delete');
      if (!controller.hit('redis:residue')) redisKeys.delete(key);
      if (controller.hit('redis:reply-empty')) return '';
      return '1';
    }
    controller.invariant(tool === 'psql' && args[1] === plan.container, 'only approved PostgreSQL container');
    controller.invariant(args.filter(item => item === '-c').length === 1, 'exactly one SQL argv operand');
    const database = args[args.indexOf('-d') + 1], statement = args[args.indexOf('-c') + 1];
    controller.invariant(['postgres', plan.database].includes(database) && Buffer.byteLength(statement) < 120 * 1024, 'SQL database and UTF-8 bound');
    sqlStatements.push(statement);
    if (options.rawSql) { controller.fail('sql:raw'); return 'modeled-value'; }
    if (statement.includes('/* a196-r14-database-state */')) {
      events.push({ name: 'db:observe', markerWritten, dropCalls });
      if (createCalls === 0 && controller.hit('baseline:database')) db = { oid: '39999', name: plan.database, owner: 'jdy', comment: null };
      if (createCalls > 0 && !state().createdIdentity) controller.fail('create:identity-read');
      if (dropCalls) controller.fail('drop:postread');
      const observed = db ? clone(db) : null;
      if (markerWritten && observed) {
        for (const field of ['oid', 'name', 'owner', 'comment']) if (controller.hit(`identity:${field}`)) observed[field] = field === 'oid' ? '99999' : `changed-${field}`;
        if (state().phase === 'cleanup' && migrationReads >= 2) for (const field of ['oid', 'owner', 'comment']) {
          if (controller.hit(`cleanup-identity:${field}`)) observed[field] = field === 'oid' ? '99999' : `changed-${field}`;
        }
      }
      const observedMaintenance = clone(maintenance);
      if (markerWritten && controller.hit('identity:maintenance')) observedMaintenance.databaseOid = '99999';
      const activeConnections = migrationReads >= 2 && controller.hit('drop:active-connection') ? 1 : 0;
      return JSON.stringify({ maintenance: observedMaintenance, databases: observed ? [observed] : [], activeConnections });
    }
    if (statement.includes('/* a196-r14-owner-marker */')) {
      events.push({ name: 'db:marker' });
      controller.invariant(state().creationDurable && db?.oid === state().createdIdentity?.oid, 'marker requires durable captured created OID');
      controller.invariant(statement.includes(`COMMENT ON DATABASE "${plan.database}"`) && statement.includes(plan.ownerMarker), 'exact planned database marker');
      controller.fail('marker:rejected'); db.comment = plan.ownerMarker; markerWritten = true;
      controller.fail('marker:receipt-lost');
      return '';
    }
    if (statement.includes('/* a196-r14-session-tables */')) return JSON.stringify({ users: processModel.children.length > 0, scopes: processModel.children.length > 0 });
    if (statement.includes('/* a196-r14-active-sessions */')) return controller.hit('session:active') ? '1' : '0';
    if (statement.includes('/* a196-r14-scope-count */')) return controller.hit('session:scope') ? '1' : '0';
    if (statement.includes('/* a196-r14-migration-snapshot */')) {
      controller.invariant(!processModel.children.some(child => child.alive), 'migration snapshot follows complete process stop');
      ++migrationReads; events.push({ name: 'migration:snapshot', pass: migrationReads });
      controller.fail('migration:read');
      const history = clone(historyFixture), users = clone(userFixture);
      if (controller.hit('history:missing')) history.splice(0, 1);
      if (controller.hit('history:repeatable')) history.push({ version: null, script: 'R__unexpected.sql', type: 'SQL', checksum: 1, success: true });
      if (controller.hit('history:failed')) history[0].success = false;
      if (controller.hit('history:jdbc-type')) history.find(row => row.version === '124').type = 'SQL';
      if (controller.hit('history:jdbc-checksum')) history.find(row => row.version === '124').checksum++;
      if (controller.hit('history:published-checksum')) history.find(row => row.version === '105').checksum++;
      if (controller.hit('password:wrong')) users[0].password_hash = warehouseHash.slice(0, -1) + (warehouseHash.endsWith('0') ? '1' : '0');
      if (migrationReads === 2) {
        if (controller.hit('repeat:replacement')) users[1].id = '00000000-0000-4000-8000-000000000003';
        if (controller.hit('repeat:version')) users[1].version++;
        if (controller.hit('repeat:hash')) users[1].password_hash = warehouseHash.slice(0, -1) + (warehouseHash.endsWith('0') ? '1' : '0');
      }
      return JSON.stringify({ history, users });
    }
    controller.invariant(false, `unmodeled SQL statement shape: ${statement.slice(0, 90)}`);
  }

  return { options, events, outputs, commands, sqlStatements, redisDeleted, dropped, controller, filesystem, processModel,
    env, signalHandlers, modelProcess, execFileSync, ModelDate, state,
    assignContext(value) { currentContext = value; },
    nextRandomBytes(size) { return Buffer.alloc(size, ++randomCounter); },
    async modelHead() {
      ++headCalls; controller.fail('initialize:head');
      if (options.signalAt === 'initialize' && headCalls === 1) { controller.hit('signal:initialize'); signalHandlers.get('SIGTERM')?.(); }
      if (options.signalAt === 'second-start' && headCalls === 3) { controller.hit('signal:second-start'); signalHandlers.get('SIGINT')?.(); }
      return clone(actualHead);
    },
    stats: () => ({ createCalls, dropCalls, migrationReads, headCalls, db: clone(db), markerWritten }),
    addRedisFixtureKeys() {
      for (const prefix of state().plan.namespaces) redisKeys.add(`${prefix}:owned-contract-key${options.keySpace ? ' ' : ''}`);
    },
    advanceClock(value) { clock += value; },
    markMigrationRead() { return ++migrationReads; },
    redisKeys };
}

const driverOffset = uniqueIndex(source, '// A210-R14 actual driver:');
const actualPrelude = source.slice(uniqueIndex(source, 'const root ='), driverOffset);
assert.equal(actualPrelude.split('import.meta.dirname').length - 1, 1, 'only module directory syntax is adapted');
const actualDriver = source.slice(driverOffset);
assert.match(actualDriver, /try\s*\{\s*await run\(\)/);
assert.match(actualDriver, /finally\s*\{[\s\S]*await cleanup\(\)[\s\S]*await finalizeResult\(\)/);
assert.match(actualDriver, /process\.on\("SIGINT"/);
assert.match(actualDriver, /process\.on\("SIGTERM"/);
const actualNames = [...actualPrelude.matchAll(/^(?:async )?function ([A-Za-z]\w*)\(/gm)].map(match => match[1]);
for (const name of actualNames) extract(source, name);
for (const required of ['initializeFixtures', 'runBusiness', 'run', 'cleanup', 'finalizeResult', 'sql',
  'createDatabase', 'dropOwnedDatabase', 'readHealth', 'stopBackend', 'validateMigrationHistory', 'verifyWarehousePassword']) {
  assert(actualNames.includes(required), `required actual function missing: ${required}`);
}

function harness(options = {}) {
  const h = fixture(options), timers = new Map();
  const bodyEntered = deferred(), heldBody = deferred();
  let nextTimer = 1, fetchCount = 0, bodyCount = 0, portCount = 0;
  const assertModel = h.controller.invariant.bind(h.controller);
  const httpModel = {
    createServer() {
      const server = new EventEmitter(), port = 31000 + ++portCount;
      server.listen = (requestedPort, host, callback) => {
        assertModel(requestedPort === 0 && host === '127.0.0.1', 'reserve only an ephemeral loopback port');
        queueMicrotask(callback);
      };
      server.address = () => ({ port, address: '127.0.0.1', family: 'IPv4' });
      server.close = callback => { h.events.push({ name: 'port:closed', port }); queueMicrotask(() => callback(null)); };
      return server;
    }
  };
  function scheduleModelTimer(callback, ms) {
    assertModel(ms === 1000, 'the modeled HTTP adapter keeps one bounded request timer');
    const id = nextTimer++; timers.set(id, { callback, ms, cleared: false }); return id;
  }
  function clearModelTimer(id) { if (timers.has(id)) timers.get(id).cleared = true; }
  function headerTimeout(closed, info) {
    const active = [...timers.values()].filter(timer => !timer.cleared);
    assertModel(active.length === 1 && h.state().pendingHealth.size === 1, 'header timeout has one pending bounded request');
    h.advanceClock(options.headerElapsedMs ?? active[0].ms); active[0].callback();
    h.events.push({ name: 'health:header-timeout', pass: info.pass, transportClosed: closed });
    return Object.assign(modelError('header timeout'), {
      code: 'A196_R14_HEALTH_REQUEST_TIMEOUT', healthTimedOutBeforeHeaders: true,
      ...(closed ? { transportClosed: true } : {})
    });
  }
  function timerBodyFailure(signal) {
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { h.events.push({ name: 'health:body-settled-after-abort' }); reject(modelError('body aborted')); }, { once: true });
      queueMicrotask(() => {
        assertModel(h.state().pendingHealth.size === 1 && bodyCount > 0, 'timeout injection begins inside actual health body read');
        const active = [...timers.values()].filter(timer => !timer.cleared);
        assertModel(active.length === 1, 'one bounded health request timer');
        h.controller.hit('health:body-timeout'); h.advanceClock(active[0].ms); active[0].callback();
      });
    });
  }
  async function fetchModel(url, settings) {
    ++fetchCount;
    const info = h.state().processes.at(-1), parsed = new URL(url);
    assertModel(info && parsed.origin === info.baseUrl && parsed.pathname === '/api/system/health'
      && settings.redirect === 'error' && settings.signal, 'health is limited to the current isolated origin with abort');
    assertModel(h.processModel.children.at(-1).alive, 'health request must belong to a live modeled producer');
    h.events.push({ name: 'health:fetch', pass: info.pass });
    if (options.redisFixture) h.addRedisFixtureKeys();
    h.controller.fail('health:fetch');
    if ((options.connectionRefusedOnce && fetchCount === 1) || options.connectionRefusedAlways) throw Object.assign(new Error('modeled connection refusal'), {
      code: 'ECONNREFUSED', cause: { code: 'ECONNREFUSED' }, transportClosed: true
    });
    if ((options.closedHeaderTimeoutOnce && fetchCount === 1) || options.closedHeaderTimeoutAlways) {
      throw headerTimeout(true, info);
    }
    if (h.controller.hit('health:header-timeout-unproven')) throw headerTimeout(false, info);
    if (options.signalAt === 'health-close-unproven') {
      h.controller.hit('signal:health-close-unproven'); h.signalHandlers.get('SIGTERM')?.();
      throw Object.assign(modelError('health interrupted without close proof'), {
        code: 'A196_R14_HEALTH_CLOSE_UNPROVEN', transportClosed: false, healthTimedOutBeforeHeaders: false
      });
    }
    if (options.signalAt === 'health') {
      h.controller.hit('signal:health'); h.signalHandlers.get('SIGTERM')?.();
      throw modelError('health interrupted');
    }
    const data = { status: 'UP', service: 'jdy-erp', devBuildFingerprint: info.fingerprint, testInventoryAdjustmentApi: false };
    if (h.controller.hit('health:fingerprint')) data.devBuildFingerprint = 'other-producer';
    return { status: h.controller.hit('health:status') ? 503 : 200,
      async text() {
        ++bodyCount; h.events.push({ name: 'health:body', pass: info.pass });
        h.controller.fail('health:body');
        if (h.controller.is('health:body-timeout')) return timerBodyFailure(settings.signal);
        if (options.holdFirstBody && info.pass === 1) {
          bodyEntered.resolve(); await heldBody.promise;
        }
        if (h.controller.hit('health:json')) return '{invalid';
        return JSON.stringify(data);
      }
    };
  }
  // The actual driver's imported HTTP boundary is modeled here. Awaiting the
  // whole body preserves the original pending-body and fault injection points.
  // Never attach closure proof to an arbitrary old fetch/body exception.
  async function readClosedHealthModel(url, { signal } = {}) {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    const timer = scheduleModelTimer(onAbort, 1000);
    try {
      const response = await fetchModel(url, { signal: controller.signal, redirect: 'error' });
      const text = await response.text();
      if (options.responseAfterDeadline) h.advanceClock(360_000);
      return { status: response.status, text, bodyConsumed: true, transportClosed: true };
    } finally {
      clearModelTimer(timer); signal?.removeEventListener('abort', onAbort);
    }
  }
  const context = vm.createContext({ assert, Buffer, URL, Error, AggregateError, AbortController,
    path, os: { tmpdir: () => '/tmp' }, Date: h.ModelDate, createHash, pbkdf2Sync, timingSafeEqual,
    randomBytes: h.nextRandomBytes, __sourceDirectory: sourceDirectory,
    ...h.filesystem.api, ...h.processModel, http: httpModel,
    execFileSync: h.execFileSync, process: h.modelProcess, readClosedLoopbackHealth: readClosedHealthModel,
    currentMigrationHead: h.modelHead, assertPublishedMigrationHistory,
    setTimeout: scheduleModelTimer, clearTimeout: clearModelTimer,
    console: { log(value) { h.outputs.push(String(value) + '\n'); }, error(value) { h.outputs.push(String(value) + '\n'); } }
  });
  const exposure = `\nglobalThis.__methods = { ${actualNames.join(',')} };\n` +
    `globalThis.__state = () => ({result,plan,head,sourceIdentity,maintenanceIdentity,createdIdentity,creationConfirmed,creationDurable,markerConfirmed,createOutcomeUncertain,dropOutcomeUncertain,dropAttempted,databaseRemoved,baselineConfirmed,recoveryFailed,processUncertain,healthUncertain,privateReady,phase,signalBeingHandled,processes,pendingHealth,cleanupPromise});`;
  new vm.Script(actualPrelude.replace('import.meta.dirname', '__sourceDirectory') + exposure,
    { filename: 'actual-a196-r14-declarations.vm' }).runInContext(context);
  h.assignContext(context);
  h.methods = context.__methods;
  h.run = async () => {
    await new vm.Script(`(async () => {\n${actualDriver}\n})()`, { filename: 'actual-a196-r14-driver.vm' }).runInContext(context);
    h.controller.assertValid();
    safePublicOutput(h.outputs.join(''));
    return h.state().result;
  };
  h.prepareSqlOnly = () => new vm.Script(`plan = ${JSON.stringify({ database: 'jdy_a196_fresh_010101010101', container: 'jdy-erp-postgres',
    redisContainer: 'jdy-erp-redis', user: 'jdy', namespaces: [] })};`).runInContext(context);
  h.healthCounts = () => ({ fetchCount, bodyCount, activeTimers: [...timers.values()].filter(timer => !timer.cleared).length });
  h.bodyEntered = bodyEntered.promise; h.releaseBody = heldBody.resolve;
  return h;
}

function failed(h) {
  const result = h.state().result;
  assert.equal(result.ok, false, 'the actual driver must preserve final FAIL');
  assert.equal(h.modelProcess.exitCode, 1, 'failed final exit code');
  assert(result.failures.length > 0 || result.signal, 'the final failure must have a recorded cause');
  assert(h.outputs.length > 0, 'actual finalization emits a safe terminal result');
  h.controller.assertValid(); safePublicOutput(h.outputs.join(''));
}

function noDestructiveCleanup(h) {
  assert.equal(h.stats().dropCalls, 0, 'uncertain resource must never be dropped');
  assert.equal(h.redisDeleted.length, 0, 'uncertain producer/source must not authorize Redis deletion');
}

await check('actual complete driver runs fresh SQL/JDBC history, legacy password and exact second-pass user idempotence', async () => {
  const h = harness(), result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.cleanup, true); assert.equal(result.recoveryRequired, false);
  assert.equal(result.assertions.length, 16);
  assert.deepEqual(clone(result.migrations.map(row => row.pass)), [1, 2]);
  assert(result.migrations.every(row => row.history.length === actualHead.sourceScripts.length && row.processStopped && row.health.bodyConsumed));
  assert.deepEqual(clone(result.migrations[0].history), historyFixture);
  assert.equal(result.migrations[0].userSnapshotSha256, result.migrations[1].userSnapshotSha256);
  assert.equal(h.stats().createCalls, 1); assert.equal(h.stats().dropCalls, 1);
  assert.equal(h.processModel.children.length, 2); assert(h.processModel.children.every(child => !child.alive));
  assert.equal(h.healthCounts().fetchCount, 2); assert.equal(h.healthCounts().bodyCount, 2); assert.equal(h.healthCounts().activeTimers, 0);
  before(h.events, 'db:create', 'db:marker'); before(h.events, 'process:closed', 'migration:snapshot');
  before(h.events, 'migration:snapshot', 'db:drop');
  const creationProof = [...h.filesystem.files].find(([name]) => name.endsWith('-created-oid-before-marker.json'));
  assert(creationProof, 'created OID is durably recorded before marking');
  const proof = JSON.parse(creationProof[1]);
  assert.equal(proof.creationConfirmed, true); assert.equal(proof.creationDurable, false); assert.equal(proof.createdIdentity.oid, '42001');
  assert(!h.outputs.join('').includes(h.state().plan.ownerMarker), 'raw marker remains private');
  const finalOutput = h.outputs.join('');
  assert.equal(h.filesystem.files.get(result.artifacts.result).toString(), finalOutput);
  assert.equal(h.filesystem.files.get(result.artifacts.fixedResult).toString(), finalOutput);
  await h.methods.cleanup(); assert.equal(h.stats().dropCalls, 1, 'idempotent actual cleanup never repeats destructive commands');
  observations.push({ kind: 'complete-driver', assertions: result.assertions.length, migrations: result.migrations.length,
    sourceMigrationCount: actualHead.sourceScripts.length, createCommands: 1, dropCommands: 1,
    healthBodiesConsumed: 2, completeSourceFinallyExecuted: true });
});

await check('actual process stop escalates only from TERM to needed KILL and still closes both passes', async () => {
  const h = harness({ requireKill: true }); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.cleanup, true);
  assert.deepEqual(h.processModel.signalled.map(item => item.signal), ['SIGTERM', 'SIGKILL', 'SIGTERM', 'SIGKILL']);
  assert(result.processes.every(info => info.forcedKill && info.stopped));
});

await check('actual health retries connection refusal before headers without losing its later body-consumption proof', async () => {
  const h = harness({ connectionRefusedOnce: true }); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(h.healthCounts().fetchCount, 3); assert.equal(h.healthCounts().bodyCount, 2);
  assert.equal(result.cleanupEvidence.healthUncertain, false);
});

await check('actual health retries one explicitly closed pre-header timeout and then completes both migrations', async () => {
  const h = harness({ closedHeaderTimeoutOnce: true }); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.cleanup, true);
  assert.equal(result.cleanupEvidence.healthUncertain, false); assert.equal(result.cleanupEvidence.pendingHealth, 0);
  assert.equal(h.healthCounts().fetchCount, 3); assert.equal(h.healthCounts().bodyCount, 2);
  assert.equal(h.healthCounts().activeTimers, 0); assert.equal(result.migrations.length, 2);
  assert(result.migrations.every(row => row.health.bodyConsumed && row.health.transportClosed));
  assert.deepEqual(h.events.filter(event => event.name === 'health:header-timeout'), [
    { name: 'health:header-timeout', pass: 1, transportClosed: true }
  ]);
});

await check('actual 240-probe startup limit preserves FAIL after closed timeouts and independently safe cleanup', async () => {
  const h = harness({ closedHeaderTimeoutAlways: true, redisFixture: true }); await h.run(); failed(h);
  const result = h.state().result;
  assert(result.failures.some(row => row.code === 'A196_R14_HEALTH_TIMEOUT'));
  assert.equal(h.healthCounts().fetchCount, 240); assert.equal(h.healthCounts().bodyCount, 0);
  assert.equal(h.healthCounts().activeTimers, 0);
  assert.equal(h.events.filter(event => event.name === 'health:header-timeout' && event.transportClosed).length, 240);
  assert.equal(result.assertions.length, 0); assert.equal(result.migrations.length, 0);
  assert.equal(h.processModel.children.length, 1); assert(h.processModel.children.every(child => !child.alive));
  assert.equal(result.cleanupEvidence.healthUncertain, false); assert.equal(result.cleanupEvidence.pendingHealth, 0);
  assert.equal(result.cleanup, true); assert.equal(result.recoveryRequired, false);
  assert.equal(h.stats().createCalls, 1); assert.equal(h.stats().dropCalls, 1); assert.equal(h.stats().db, null);
  assert.equal(h.redisDeleted.length, 2); assert.equal(h.redisKeys.size, 0);
});

for (const [label, options, requests, bodies] of [
  ['slow closed probes exhaust the wall-clock deadline before the attempt cap',
    { closedHeaderTimeoutAlways: true, headerElapsedMs: 120_000 }, 3, 0],
  ['a complete healthy response beyond the wall-clock deadline cannot become healthy',
    { responseAfterDeadline: true }, 1, 1]
]) await check(`actual startup deadline: ${label}`, async () => {
  const h = harness(options); await h.run(); failed(h);
  const result = h.state().result;
  assert(result.failures.some(row => row.code === 'A196_R14_HEALTH_TIMEOUT'));
  assert.equal(h.healthCounts().fetchCount, requests); assert.equal(h.healthCounts().bodyCount, bodies);
  assert.equal(h.healthCounts().activeTimers, 0);
  assert.equal(result.migrations.length, 0); assert.equal(result.assertions.length, 0);
  assert.equal(result.processes.length, 1); assert.equal(result.processes[0].healthy, false);
  assert.equal(result.processes[0].stopped, true);
  assert.equal(result.cleanup, true); assert.equal(result.cleanupEvidence.healthUncertain, false);
  assert.equal(h.stats().dropCalls, 1); assert.equal(h.stats().db, null);
});

await check('actual 240-attempt cap stops fast closed connection refusals before the independent time deadline', async () => {
  const h = harness({ connectionRefusedAlways: true }); await h.run(); failed(h);
  const result = h.state().result;
  assert(result.failures.some(row => row.code === 'A196_R14_HEALTH_TIMEOUT'));
  assert.equal(h.healthCounts().fetchCount, 240); assert.equal(h.healthCounts().bodyCount, 0);
  assert.equal(h.events.filter(event => event.name === 'health:header-timeout').length, 0);
  assert.equal(h.healthCounts().activeTimers, 0);
  assert.equal(result.processes.length, 1); assert.equal(result.processes[0].healthy, false);
  assert.equal(result.processes[0].stopped, true);
  assert.equal(result.migrations.length, 0); assert.equal(result.cleanup, true);
  assert.equal(result.cleanupEvidence.healthUncertain, false); assert.equal(h.stats().dropCalls, 1);
});

await check('actual pre-header timeout without closure proof fails closed instead of retrying', async () => {
  const h = harness({ fault: 'health:header-timeout-unproven', redisFixture: true }); await h.run(); failed(h); noDestructiveCleanup(h);
  assert.equal(h.healthCounts().fetchCount, 1); assert.equal(h.healthCounts().bodyCount, 0);
  assert.equal(h.healthCounts().activeTimers, 0); assert.equal(h.processModel.children.length, 1);
  assert.equal(h.state().result.cleanupEvidence.healthUncertain, true);
  assert.equal(h.state().result.cleanup, false); assert.equal(h.state().result.recoveryRequired, true);
  assert(h.stats().db); assert.equal(h.redisKeys.size, 2);
  assert.deepEqual(h.events.filter(event => event.name === 'health:header-timeout'), [
    { name: 'health:header-timeout', pass: 1, transportClosed: false }
  ]);
});

await check('actual signal combined with missing health closure proof still forbids database and Redis cleanup', async () => {
  const h = harness({ fault: 'signal:health-close-unproven', signalAt: 'health-close-unproven', redisFixture: true });
  await h.run(); failed(h); noDestructiveCleanup(h);
  assert.equal(h.state().result.signal, 'SIGTERM'); assert.equal(h.healthCounts().fetchCount, 1);
  assert.equal(h.healthCounts().bodyCount, 0); assert.equal(h.healthCounts().activeTimers, 0);
  assert.equal(h.processModel.children.length, 1); assert(h.processModel.children.every(child => !child.alive));
  assert.equal(h.state().result.cleanupEvidence.healthUncertain, true);
  assert.equal(h.state().result.cleanup, false); assert.equal(h.state().result.recoveryRequired, true);
  assert(h.stats().db); assert.equal(h.redisKeys.size, 2);
});

await check('actual cleanup guard refuses an unsettled health body even after its registered process has closed', async () => {
  const h = harness({ holdFirstBody: true }), running = h.run();
  await h.bodyEntered;
  assert.equal(h.state().pendingHealth.size, 1);
  await h.methods.stopBackend(h.state().processes[0]);
  assert.equal(h.state().processes[0].stopped, true);
  assert.throws(() => h.methods.cleanupPrerequisites(), error => error.code === 'A196_R14_CLEANUP_UNSAFE');
  await assert.rejects(h.methods.dropOwnedDatabase(), error => error.code === 'A196_R14_CLEANUP_UNSAFE');
  noDestructiveCleanup(h);
  h.releaseBody(); const result = await running;
  assert.equal(result.ok, true); assert.equal(result.cleanup, true); assert.equal(h.state().pendingHealth.size, 0);
});

await check('both exact namespaces delete only observed owned keys after all producers close', async () => {
  const h = harness({ redisFixture: true }); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.cleanup, true);
  assert.equal(h.redisDeleted.length, 2); assert.equal(h.redisKeys.size, 0);
  assert.equal(result.cleanupEvidence.redis.length, 2);
  assert(result.cleanupEvidence.redis.every(row => row.observed === 1 && row.deleted === 1 && row.remaining === 0));
  for (const prefix of h.state().plan.namespaces) assert(h.redisDeleted.includes(`${prefix}:owned-contract-key`));
  const firstDelete = h.events.findIndex(event => event.name === 'redis:delete');
  assert(h.events.filter((event, index) => event.name === 'process:closed' && index < firstDelete).length === 2);
});

await check('SCAN final-key spaces remain exact bytes through the actual cleanup DEL calls', async () => {
  const h = harness({ redisFixture: true, keySpace: true }); const result = await h.run();
  assert.equal(result.ok, true); assert.equal(result.cleanup, true);
  assert.equal(h.redisDeleted.length, 2); assert(h.redisDeleted.every(key => key.endsWith(' ')));
  assert.equal(h.redisKeys.size, 0);
});

for (const [label, statement] of [
  ['ASCII below 120 KiB', 'x'.repeat(120 * 1024 - 1)],
  ['UTF-8 below 120 KiB', '汉'.repeat(40959) + 'xx']
]) await check(`actual SQL accepts ${label} with one -c and ignored stdin`, () => {
  const h = harness({ rawSql: true }); h.prepareSqlOnly();
  assert.equal(h.methods.sql('postgres', statement), 'modeled-value');
  assert.equal(h.sqlStatements.length, 1); h.controller.assertValid();
});
for (const [label, statement] of [
  ['ASCII equal to 120 KiB', 'x'.repeat(120 * 1024)], ['UTF-8 equal to 120 KiB', '汉'.repeat(40960)],
  ['empty SQL', ''], ['non-string SQL', { query: 'SELECT 1' }]
]) await check(`actual SQL refuses ${label} before process I/O`, () => {
  const h = harness({ rawSql: true }); h.prepareSqlOnly();
  assert.throws(() => h.methods.sql('postgres', statement), error => error.code === 'A196_R14_SQL_SIZE_REFUSED');
  assert.equal(h.commands.length, 0);
});
await check('actual SQL refuses an unrelated database before subprocess invocation', () => {
  const h = harness({ rawSql: true }); h.prepareSqlOnly();
  assert.throws(() => h.methods.sql('jdy', 'SELECT 1'), error => error.code === 'A196_R14_SQL_DATABASE_REFUSED');
  assert.equal(h.commands.length, 0);
});
await check('actual SQL exception retains only safe classification publicly and private child details separately', () => {
  const h = harness({ rawSql: true, fault: 'sql:raw' }); h.prepareSqlOnly();
  let error;
  try { h.methods.sql('postgres', 'SELECT contract-sql'); } catch (caught) { error = caught; }
  assert(error); h.controller.assertValid();
  assert.deepEqual(clone(h.methods.safeError(error)), { phase: 'initialize', code: 'EIO', status: 1, signal: null });
  safePublicOutput(JSON.stringify(h.methods.safeError(error)));
});

await check('actual safe-error projection rejects an arbitrary uppercase secret disguised as error.code', () => {
  const h = harness();
  const projection = h.methods.safeError({ code: 'PRIVATE_PASSWORD_VALUE', message: 'contract-password', status: 1 });
  assert.equal(projection.code, 'A196_R14_FAILURE'); assert(!JSON.stringify(projection).includes('PRIVATE_PASSWORD_VALUE'));
  safePublicOutput(JSON.stringify(projection));
});

const retainedFaults = [
  'initialize:mkdir', 'initialize:head', 'private:directory-mode', 'private:file-owner',
  'persist:intent-before-source', 'persist:empty-baseline', 'persist:creation-intent',
  'baseline:database', 'baseline:redis-1', 'baseline:redis-2', 'create:rejected', 'create:receipt-lost',
  'create:identity-read', 'persist:created-oid-before-marker', 'marker:rejected', 'persist:ownership-confirmed',
  'identity:oid', 'identity:name', 'identity:owner', 'identity:comment', 'identity:maintenance',
  'persist:migration-1-launch-intent', 'spawn:before', 'register:failure', 'register:exited-root', 'log:close', 'log:read',
  'process:identity', 'process:signal', 'process:remains', 'health:fetch', 'health:body', 'health:body-timeout',
  'health:status', 'health:json', 'persist:before-cleanup', 'persist:database-drop-intent'
];
for (const fault of retainedFaults) await check(`actual driver fails closed at ${fault}`, async () => {
  const h = harness({ fault }); await h.run(); failed(h); noDestructiveCleanup(h);
  if (fault.startsWith('create:') || fault.startsWith('marker:') || fault.startsWith('identity:')
      || fault.startsWith('process:') || fault.startsWith('register:') || fault.startsWith('health:') || fault === 'spawn:before') {
    assert.equal(h.state().result.cleanup, false, 'unconfirmed ownership or completion is never reported as cleaned');
  }
  if (!['persist:before-cleanup', 'persist:database-drop-intent'].includes(fault)) {
    assert(h.processModel.children.length <= 1, 'no second migration after an early failure');
  }
  if (fault === 'create:receipt-lost') {
    assert(h.stats().db, 'modeled committed creation survives the lost receipt');
    assert.equal(h.state().result.cleanupEvidence.createOutcomeUncertain, true); assert.equal(h.stats().createCalls, 1);
  }
  if (fault === 'health:body-timeout') {
    before(h.events, 'health:body', 'fault:health:body-timeout');
    assert(h.events.some(event => event.name === 'health:body-settled-after-abort'));
    assert.equal(h.state().result.cleanupEvidence.healthUncertain, true);
  }
});

for (const [fault, code] of [['initialize:credential', 'A196_R14_CREDENTIAL_REQUIRED'],
  ['initialize:inherited', 'A196_R14_INHERITED_CONFIGURATION_REFUSED']]) {
  await check(`actual initialization refuses ${fault} inside finalization coverage`, async () => {
    const h = harness({ fault }); await h.run(); failed(h); noDestructiveCleanup(h);
    assert(h.state().result.failures.some(row => row.code === code)); assert.equal(h.stats().createCalls, 0);
    assert.equal(h.state().plan, null); assert.equal(h.processModel.children.length, 0);
  });
}

await check('lost marker receipt resolves only from the durable created OID and exact planned marker while preserving FAIL', async () => {
  const h = harness({ fault: 'marker:receipt-lost' }); await h.run(); failed(h);
  assert.equal(h.stats().createCalls, 1); assert.equal(h.stats().dropCalls, 1); assert.equal(h.stats().db, null);
  assert.equal(h.state().result.cleanupEvidence.markerConfirmed, true);
  assert.equal(h.state().result.cleanup, true); assert.equal(h.processModel.children.length, 0);
  assert.equal(h.events.filter(row => row.name === 'db:marker').length, 1, 'marker write is never retried');
});

for (const fault of ['history:missing', 'history:repeatable', 'history:failed', 'history:jdbc-type', 'history:jdbc-checksum', 'history:published-checksum',
  'password:wrong', 'repeat:replacement', 'repeat:version', 'repeat:hash', 'migration:read', 'health:fingerprint', 'source:changed']) {
  await check(`business failure ${fault} cannot become PASS after independently authorized precise cleanup`, async () => {
    const h = harness({ fault }); await h.run(); failed(h);
    assert.equal(h.stats().dropCalls, 1, 'known owned database is still cleaned after all producer proofs close');
    assert.equal(h.state().result.cleanup, true);
    assert(h.processModel.children.every(child => !child.alive));
    if (!fault.startsWith('repeat:')) assert(h.processModel.children.length <= 1);
  });
}

for (const fault of ['cleanup-identity:oid', 'cleanup-identity:owner', 'cleanup-identity:comment', 'drop:active-connection',
  'session:active', 'session:scope']) await check(`actual pre-delete observation refuses ${fault}`, async () => {
  const h = harness({ fault }); await h.run(); failed(h);
  assert.equal(h.stats().dropCalls, 0); assert(h.stats().db);
  assert.equal(h.state().result.cleanup, false); assert.equal(h.state().result.recoveryRequired, true);
});

for (const fault of ['redis:foreign', 'redis:delete', 'redis:residue', 'redis:reply-empty']) {
  await check(`both namespace outcomes remain explicit after ${fault}`, async () => {
    const h = harness({ fault, redisFixture: true }); await h.run(); failed(h);
    assert.equal(h.state().result.cleanupEvidence.redis.length, 2, 'the independent second namespace is still inspected');
    assert(h.state().result.cleanupEvidence.redis.every(row => row.failures.length > 0));
    assert.equal(h.state().result.cleanup, false);
    if (fault === 'redis:foreign') assert.equal(h.redisDeleted.length, 0);
    else assert.equal(h.redisDeleted.length, 2);
  });
}

for (const fault of ['drop:rejected', 'drop:receipt-lost', 'drop:postread', 'drop:replacement']) {
  await check(`single drop attempt and independent outcome evidence preserve ${fault} as FAIL`, async () => {
    const h = harness({ fault }); await h.run(); failed(h);
    assert.equal(h.stats().dropCalls, 1);
    await h.methods.cleanup(); assert.equal(h.stats().dropCalls, 1);
    assert.equal(h.state().result.cleanup, false);
    if (fault === 'drop:receipt-lost') {
      assert.equal(h.state().result.cleanupEvidence.databaseRemoved, true);
      assert.equal(h.state().result.cleanupEvidence.dropOutcomeUncertain, true);
      assert.equal(h.stats().db, null);
    }
    if (fault === 'drop:replacement') assert.equal(h.stats().db.oid, '42002', 'replacement identity is retained');
  });
}

for (const fault of ['persist:final-state', 'result:write']) await check(`late evidence failure ${fault} cannot manufacture final PASS`, async () => {
  const h = harness({ fault }); await h.run(); failed(h);
  assert.equal(h.stats().dropCalls, 1, 'late evidence failure does not repeat or conceal the completed drop');
  if (fault === 'persist:final-state') {
    assert.equal(h.state().result.cleanupEvidence.recoveryFailed, true); assert.equal(h.state().result.cleanup, false);
  }
});

for (const point of ['initialize', 'health', 'second-start']) await check(`actual registered signal callback interrupts ${point} without starting later work`, async () => {
  const h = harness({ fault: `signal:${point}`, signalAt: point }); await h.run(); failed(h);
  assert(h.state().result.signal); assert(h.processModel.children.length <= 1);
  assert(h.stats().createCalls <= 1 && h.stats().dropCalls <= 1);
  if (point === 'initialize') { assert.equal(h.stats().createCalls, 0); noDestructiveCleanup(h); }
});

console.log(JSON.stringify({ ok: true, count: cases.length, cases, observations, faultProofs,
  sourceSha256, helperSourceSha256: sha(migrationHelperSource), healthHelperSourceSha256: sha(healthHelperSource), limits,
  sourceBoundary: { declarationAdaptation: 'one import.meta.dirname replaced by the supplied repository source directory',
    actualDriver: true, actualRunBusiness: true, actualCleanup: true, liveBusinessIO: false } }, null, 2));

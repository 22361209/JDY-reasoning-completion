import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const A147_STAGES = Object.freeze([
  'CREATE_DATABASE', 'CURRENT_MIGRATIONS', 'INITIALIZE_ACTOR', 'SEED_TENANT',
  'CHECK_TRACE_BEFORE', 'CHECK_FULL_BEFORE', 'CHECK_ACTOR_BEFORE', 'LOGIN_SESSION', 'CHECK_SESSION',
  'CREATE_BACKUP', 'CHECK_BACKUP_RESPONSE', 'CHECK_BACKUP_REGISTRATION', 'CHECK_BACKUP_COLUMNS',
  'CHECK_BACKUP_TRACE', 'CHECK_BACKUP_FULL', 'DELETE_OWNED_FIXTURE', 'CHECK_MUTATED_TRACE', 'CHECK_MUTATED_FULL',
  'RESTORE_BACKUP', 'CHECK_RESTORE_RESPONSE', 'CHECK_RESTORED_TRACE', 'CHECK_RESTORED_FULL',
  'CHECK_RESTORED_INDEXES', 'CHECK_RESTORE_METADATA', 'CHECK_ACTOR_AFTER', 'CHECK_ACTOR_TIME', 'COMPLETE'
]);
const fullStages = new Set(['CHECK_FULL_BEFORE', 'CHECK_BACKUP_FULL', 'DELETE_OWNED_FIXTURE', 'CHECK_MUTATED_FULL', 'CHECK_RESTORED_FULL']);
const traceStages = new Set(['CHECK_TRACE_BEFORE', 'CHECK_BACKUP_TRACE', 'CHECK_MUTATED_TRACE', 'CHECK_RESTORED_TRACE']);
const tables = ['trace', 'header', 'lines', 'balance'];
const shaPattern = /^[a-f0-9]{64}$/;
const fail = code => { throw Object.assign(new Error(code), {code}); };
const check = condition => { if (!condition) fail('A147_PUBLIC_DIAGNOSTIC_INVALID'); };
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Reflect.ownKeys(value).every(key => typeof key === 'string' && !Object.getOwnPropertyDescriptor(value, key).get && !Object.getOwnPropertyDescriptor(value, key).set)
  && Object.keys(value).sort().join(',') === [...expected].sort().join(',');

export function validateA147Progress(row, runId) {
  check(/^[a-f0-9]{12}$/.test(runId) && keys(row, ['kind', 'task', 'runId', 'sequence', 'stage', 'fixture']));
  check(row.kind === 'A147_BUSINESS_STAGE' && row.task === 'A147' && row.runId === runId);
  check(Number.isInteger(row.sequence) && row.sequence > 0 && row.sequence <= A147_STAGES.length && row.stage === A147_STAGES[row.sequence - 1]);
  const names = fullStages.has(row.stage) ? tables : traceStages.has(row.stage) ? ['traceProjection'] : [];
  check(keys(row.fixture, names));
  const fixture = {};
  for (const name of names) {
    const value = row.fixture[name];
    check(keys(value, ['count', 'sha256']) && Number.isInteger(value.count) && value.count >= 0 && value.count <= 64 && typeof value.sha256 === 'string' && shaPattern.test(value.sha256));
    fixture[name] = {count:value.count, sha256:value.sha256};
  }
  return {kind:'A147_BUSINESS_STAGE', task:'A147', runId, sequence:row.sequence, stage:row.stage, fixture};
}

function digest(rows) {
  check(Array.isArray(rows) && rows.length <= 64 && rows.every(row => typeof row === 'string' && Buffer.byteLength(row) <= 262144));
  return {count:rows.length, sha256:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
}

export function createA147Progress(runId, onProgress) {
  check(onProgress === undefined || typeof onProgress === 'function');
  let sequence = 0;
  return async (stage, {projection, snapshot} = {}) => {
    if (!onProgress) return;
    const fixture = {};
    if (traceStages.has(stage)) fixture.traceProjection = digest(projection);
    if (fullStages.has(stage)) {
      check(keys(snapshot, tables));
      for (const name of tables) fixture[name] = digest(snapshot[name]);
    }
    const row = validateA147Progress({kind:'A147_BUSINESS_STAGE', task:'A147', runId, sequence:++sequence, stage, fixture}, runId);
    let timer;
    try {
      await Promise.race([Promise.resolve().then(() => onProgress(row)), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('A147_PROGRESS_RECEIPT_FAILED')), 1000);
      })]);
    } catch { fail('A147_PROGRESS_RECEIPT_FAILED'); }
    finally { clearTimeout(timer); }
  };
}

const sources = ['scripts/a147-native-case.mjs', 'scripts/migration-case-support.mjs'].map(file => ({
  file, path:fileURLToPath(new URL('../../' + file, import.meta.url))
}));
const operators = new Set(['strictEqual', 'deepStrictEqual', '==', 'match', 'throws', 'rejects', 'fail']);
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function sanitizeA147Assertion(error, inputPins) {
  const empty = {operator:null, location:null};
  try {
    if (Object.getOwnPropertyDescriptor(error, 'code')?.value !== 'ERR_ASSERTION') return empty;
    const operator = Object.getOwnPropertyDescriptor(error, 'operator')?.value;
    const result = {operator:operators.has(operator) ? operator : null, location:null};
    const stack = error.stack;
    if (typeof stack !== 'string' || stack.length > 32768 || !Array.isArray(inputPins)) return result;
    for (const frame of stack.split('\n').slice(1, 33)) {
      for (const source of sources) {
        const pins = inputPins.filter(pin => pin?.path === source.path && pin.realpath === source.path && typeof pin.sha256 === 'string' && shaPattern.test(pin.sha256));
        if (pins.length !== 1) continue;
        const match = frame.match(new RegExp('^\\s*at (?:[^()]* \\()?((?:file://)?' + escapeRegExp(source.path) + '):(\\d+):(\\d+)\\)?$'));
        if (!match) continue;
        const line = Number(match[2]), column = Number(match[3]);
        if (!Number.isSafeInteger(line) || line < 1 || line > 100000 || !Number.isSafeInteger(column) || column < 1 || column > 100000) continue;
        result.location = {file:source.file, line, column, sourceSha256:pins[0].sha256};
        return result;
      }
    }
    return result;
  } catch { return empty; }
}

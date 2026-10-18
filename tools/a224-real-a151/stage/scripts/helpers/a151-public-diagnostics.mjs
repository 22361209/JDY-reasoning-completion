import {fileURLToPath} from 'node:url';
const shaPattern = /^[a-f0-9]{64}$/;
const sources = ['scripts/a151-native-case.mjs', 'scripts/migration-case-support.mjs', 'scripts/helpers/legacy-backup-material-return-compatibility.mjs'].map(file => ({
  file, path:fileURLToPath(new URL('../../' + file, import.meta.url))
}));
const operators = new Set(['strictEqual', 'deepStrictEqual', '==', 'match', 'throws', 'rejects', 'fail']);
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function sanitizeA151Assertion(error, inputPins) {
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  archiveEquivalent, compareBackendInspect, projectBackendInspectSamples,
  projectBackendInspectContractFailure, backendInspectComparisonSchema,
  backendInspectSamplesSchema, backendInspectFailureSchema, backendInspectLimits,
} from '../stage/scripts/backend-inspect-contract.mjs';

// All values are synthetic. No actual inspect, resource, credentials, or paths are read.
function fixture(order = [0, 1, 2, 3, 4]) {
  const mounts = Array.from({ length: 5 }, (_, index) => ({
    Type: 'bind', Source: `synthetic-private-source-${index}`, Destination: `synthetic-destination-${index}`,
    Mode: 'ro', RW: false, Propagation: 'rprivate',
    SyntheticUnknownMountField: { nested: [`synthetic-secret-${index}`, 'second'], flag: true },
  }));
  return {
    Id: 'synthetic-container', Created: 'synthetic-created', Path: 'synthetic-command', Args: ['arg-first', 'arg-second'],
    State: { Running: false, ExitCode: 1, FinishedAt: 'synthetic-finished' },
    Config: { Env: ['SYNTHETIC_SECRET=first', 'SYNTHETIC_OTHER=second'], Cmd: ['command', 'argument'], Entrypoint: ['entry', 'point'], Labels: { synthetic: 'fixed' } },
    HostConfig: { ReadonlyRootfs: true, Binds: ['synthetic-bind-first', 'synthetic-bind-second'] },
    Mounts: order.map((index) => mounts[index]),
    NetworkSettings: { Networks: { synthetic: { Aliases: ['alias-first', 'alias-second'] } } },
    SyntheticUnknownTopField: { ordered: ['unknown-first', 'unknown-second'] },
  };
}
function clone(value) { return structuredClone(value); }
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const comparisonKeys = ['contractVersion', 'rawEqual', 'mountPermutationOnlyEqual', 'mountOrderChanged', 'mountCount', 'mountDestinationsUnique', 'allOtherFieldsEqual', 'changedCount', 'unknownChangedCount', 'sectionEqual'];
const sections = ['state', 'config', 'hostConfig', 'network', 'identity', 'mounts', 'other'];
function safeProjection(value) {
  const text = JSON.stringify(value);
  for (const marker of ['synthetic', 'SyntheticUnknown', '"Source":', '"Destination":', '"Env":', '"Cmd":', '"Args":', 'password', 'hash']) assert.equal(text.includes(marker), false, marker);
}
function rejectsTree(value, code = 'BACKEND_INSPECT_INVALID_JSON') {
  let error;
  try { compareBackendInspect(value, fixture()); } catch (caught) { error = caught; }
  assert.ok(error, 'invalid tree must reject');
  assert.deepEqual(projectBackendInspectContractFailure(error), { contractVersion: 1, code });
  assert.equal(archiveEquivalent(value, fixture()), false);
  return error;
}

test('four complete samples with three distinct nonempty permutations produce only safe order evidence without mutation', () => {
  const samples = [fixture(), fixture([4, 3, 2, 1, 0]), fixture([2, 4, 1, 3, 0]), fixture([1, 0, 4, 2, 3])];
  const snapshot = clone(samples);
  freeze(samples);
  const projection = projectBackendInspectSamples(samples);
  assert.equal(projection.status, 'MOUNT_ORDER_ONLY');
  assert.equal(projection.sampleCount, 4);
  assert.equal(projection.comparisonCount, 3);
  assert.equal(projection.allMountPermutationOnlyEqual, true);
  assert.equal(projection.allOtherFieldsEqual, true);
  assert.equal(projection.mountOrderChangeObserved, true);
  assert.equal(projection.unknownChangedCount, 0);
  assert.deepEqual(projection.comparisons.map((entry) => entry.sampleIndex), [2, 3, 4]);
  for (const { comparison } of projection.comparisons) {
    assert.deepEqual(Object.keys(comparison), comparisonKeys);
    assert.deepEqual(Object.keys(comparison.sectionEqual), sections);
    assert.equal(comparison.rawEqual, false);
    assert.equal(comparison.mountPermutationOnlyEqual, true);
    assert.equal(comparison.mountOrderChanged, true);
    assert.deepEqual(comparison.mountCount, { before: 5, after: 5 });
    assert.equal(comparison.mountDestinationsUnique, true);
    assert.equal(comparison.changedCount, 1);
    assert.equal(comparison.unknownChangedCount, 0);
    assert.deepEqual(comparison.sectionEqual, { state: true, config: true, hostConfig: true, network: true, identity: true, mounts: false, other: true });
    assert.ok(Object.isFrozen(comparison.sectionEqual));
  }
  assert.deepEqual(samples, snapshot);
  safeProjection(projection);
  assert.ok(Object.isFrozen(projection.comparisons));
  // Unsorted but identical arrays need no normalization; no observed permutation means no reproduction.
  const identical = projectBackendInspectSamples([snapshot[1], snapshot[1], snapshot[1], snapshot[1]]);
  assert.equal(identical.status, 'NOT_REPRODUCED');
  assert.equal(identical.mountOrderChangeObserved, false);
  assert.equal(identical.comparisons.every(({ comparison }) => comparison.rawEqual), true);
});

test('every three-mount permutation is equivalent but every retained mount field or unknown field drift rejects', () => {
  const baseline = fixture();
  baseline.Mounts = baseline.Mounts.slice(0, 3);
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const order of orders) {
    const candidate = clone(baseline);
    candidate.Mounts = order.map((index) => candidate.Mounts[index]);
    assert.equal(archiveEquivalent(baseline, candidate), true);
    assert.equal(compareBackendInspect(baseline, candidate).rawEqual, order.join() === '0,1,2');
  }
  for (const key of ['Type', 'Source', 'Destination', 'Mode', 'RW', 'Propagation', 'SyntheticUnknownMountField']) {
    const candidate = clone(baseline);
    candidate.Mounts.reverse();
    candidate.Mounts[0][key] = key === 'RW' ? true : `synthetic-drift-${key}`;
    const result = compareBackendInspect(baseline, candidate);
    assert.equal(result.mountPermutationOnlyEqual, false, key);
    assert.equal(result.allOtherFieldsEqual, true, key);
    assert.equal(archiveEquivalent(baseline, candidate), false, key);
    if (key === 'SyntheticUnknownMountField') assert.equal(result.unknownChangedCount, 1);
  }
  for (const mutate of [
    (candidate) => { candidate.Mounts[0].SyntheticUnknownAddition = 'synthetic-new'; },
    (candidate) => { delete candidate.Mounts[0].SyntheticUnknownMountField; },
    (candidate) => { candidate.Mounts[0].SyntheticUnknownMountField.nested.reverse(); },
  ]) {
    const candidate = clone(baseline); mutate(candidate);
    const result = compareBackendInspect(baseline, candidate);
    assert.equal(result.mountPermutationOnlyEqual, false);
    assert.equal(result.unknownChangedCount, 1);
    safeProjection(result);
  }
});

test('all non-Mounts arrays, unknown fields, and object-key order stay strict', () => {
  const paths = [
    ['Args'], ['Config', 'Env'], ['Config', 'Cmd'], ['Config', 'Entrypoint'], ['HostConfig', 'Binds'],
    ['NetworkSettings', 'Networks', 'synthetic', 'Aliases'], ['SyntheticUnknownTopField', 'ordered'],
  ];
  for (const path of paths) {
    const baseline = fixture(); const candidate = clone(baseline);
    let array = candidate;
    for (const part of path) array = array[part];
    array.reverse(); candidate.Mounts.reverse();
    const result = compareBackendInspect(baseline, candidate);
    assert.equal(result.mountPermutationOnlyEqual, false, path.join('.'));
    assert.equal(result.allOtherFieldsEqual, false, path.join('.'));
    assert.equal(archiveEquivalent(baseline, candidate), false);
  }
  const baseline = fixture();
  const newUnknown = clone(baseline); newUnknown.SyntheticNewUnknownField = 'synthetic-added';
  const unknown = compareBackendInspect(baseline, newUnknown);
  assert.equal(unknown.unknownChangedCount, 1);
  assert.equal(unknown.sectionEqual.other, false);
  assert.equal(unknown.mountPermutationOnlyEqual, false);
  const nestedUnknown = clone(baseline); nestedUnknown.Config.SyntheticNewConfigField = { secret: 'synthetic-hidden' };
  assert.equal(compareBackendInspect(baseline, nestedUnknown).sectionEqual.config, false);
  assert.equal(archiveEquivalent(baseline, nestedUnknown), false);
  const rootReordered = Object.fromEntries(Object.entries(baseline).reverse());
  const rootResult = compareBackendInspect(baseline, rootReordered);
  assert.equal(rootResult.mountPermutationOnlyEqual, false);
  assert.equal(rootResult.allOtherFieldsEqual, false);
  assert.equal(rootResult.sectionEqual.other, false);
  const nestedReordered = clone(baseline);
  nestedReordered.Mounts[0] = Object.fromEntries(Object.entries(nestedReordered.Mounts[0]).reverse());
  assert.equal(archiveEquivalent(baseline, nestedReordered), false);
  const negativeZero = clone(baseline); negativeZero.State.TestNumber = -0;
  const positiveZero = clone(negativeZero); positiveZero.State.TestNumber = 0;
  assert.equal(archiveEquivalent(negativeZero, positiveZero), false);
});

test('invalid mount destinations and hostile JSON trees reject without reading getters or proxy traps', () => {
  for (const mutate of [
    (value) => { delete value.Mounts; },
    (value) => { value.Mounts = {}; },
    (value) => { value.Mounts[0] = null; },
    (value) => { delete value.Mounts[0].Destination; },
    (value) => { value.Mounts[0].Destination = ''; },
    (value) => { value.Mounts[0].Destination = 1; },
    (value) => { value.Mounts[1].Destination = value.Mounts[0].Destination; },
  ]) { const value = fixture(); mutate(value); rejectsTree(value, 'BACKEND_INSPECT_INVALID_MOUNTS'); }
  let getterCalls = 0; let proxyCalls = 0;
  const accessor = fixture();
  Object.defineProperty(accessor.Config, 'Dangerous', { enumerable: true, get() { getterCalls += 1; throw new Error('synthetic-private-error'); } });
  rejectsTree(accessor);
  const arrayAccessor = fixture();
  Object.defineProperty(arrayAccessor.Config.Env, '0', { enumerable: true, get() { getterCalls += 1; return 'synthetic'; } });
  rejectsTree(arrayAccessor);
  const proxy = new Proxy({}, { ownKeys() { proxyCalls += 1; throw new Error('synthetic'); }, getPrototypeOf() { proxyCalls += 1; throw new Error('synthetic'); }, get() { proxyCalls += 1; throw new Error('synthetic'); } });
  const proxyTree = fixture(); proxyTree.Config.Dangerous = proxy; rejectsTree(proxyTree);
  const revoked = Proxy.revocable({}, {}); revoked.revoke(); rejectsTree(revoked.proxy);
  assert.equal(getterCalls, 0); assert.equal(proxyCalls, 0);
  for (const mutate of [
    (value) => { value.Config.Test = undefined; },
    (value) => { value.Config.Test = NaN; },
    (value) => { value.Config.Test = Infinity; },
    (value) => { value.Config.Test = -Infinity; },
    (value) => { value.Config.Test = 1n; },
    (value) => { value.Config.Test = Symbol('synthetic'); },
    (value) => { value.Config.toJSON = () => ({}); },
    (value) => { value.Config.Test = new Date(0); },
    (value) => { value.Config.Test = Object.create(null); },
    (value) => { value.Config.Test = Object.create({ inherited: true }); },
    (value) => { value.Config.Test = value; },
    (value) => { value.Config.Test = [1, , 3]; },
    (value) => { value.Config.Env.extra = 'synthetic'; },
    (value) => { value.Config[Symbol('synthetic')] = true; },
    (value) => { Object.defineProperty(value.Config, 'hidden', { value: 'synthetic' }); },
    (value) => { value.Config.Test = JSON.parse('{"__proto__":{"polluted":true}}'); },
    (value) => { value.Config.Test = { constructor: 'synthetic' }; },
    (value) => { value.Config.Test = { prototype: 'synthetic' }; },
  ]) { const value = fixture(); mutate(value); rejectsTree(value); }
  assert.equal(Object.prototype.polluted, undefined);
});

test('fixed depth, node, string, key, object and array bounds fail closed', () => {
  const cases = [];
  const deep = fixture(); let cursor = deep.Config;
  for (let i = 0; i <= backendInspectLimits.maxDepth; i += 1) { cursor.next = {}; cursor = cursor.next; }
  cases.push(deep);
  const longString = fixture(); longString.Config.Test = 'x'.repeat(backendInspectLimits.maxStringCodeUnits + 1); cases.push(longString);
  const totalString = fixture(); totalString.Config.Test = Array(9).fill('x'.repeat(backendInspectLimits.maxStringCodeUnits)); cases.push(totalString);
  const longKey = fixture(); longKey.Config['x'.repeat(backendInspectLimits.maxKeyCodeUnits + 1)] = true; cases.push(longKey);
  const manyKeys = fixture(); manyKeys.Config.Test = Object.fromEntries(Array.from({ length: backendInspectLimits.maxObjectKeys + 1 }, (_, i) => [`k${i}`, true])); cases.push(manyKeys);
  const longArray = fixture(); longArray.Config.Test = Array(backendInspectLimits.maxArrayLength + 1).fill(null); cases.push(longArray);
  const manyNodes = fixture(); manyNodes.Config.Test = Array.from({ length: 7 }, () => Array(32768).fill(null)); cases.push(manyNodes);
  for (const value of cases) rejectsTree(value, 'BACKEND_INSPECT_LIMIT');
});

test('batch outcomes and exported schemas are fixed and unknown changes never qualify as order evidence', () => {
  const samples = [fixture(), fixture([4, 3, 2, 1, 0]), fixture([2, 4, 1, 3, 0]), fixture([1, 0, 4, 2, 3])];
  samples[3].SyntheticUnknownTopField.ordered[0] = 'synthetic-changed';
  const projection = projectBackendInspectSamples(samples);
  assert.equal(projection.status, 'UNEXPLAINED_DRIFT');
  assert.equal(projection.unknownChangedCount, 1);
  assert.equal(projection.allMountPermutationOnlyEqual, false);
  assert.equal(projection.allOtherFieldsEqual, false);
  assert.equal(projection.mountOrderChangeObserved, true);
  safeProjection(projection);
  assert.deepEqual(Object.keys(projection), ['contractVersion', 'sampleCount', 'comparisonCount', 'comparisons', 'allMountPermutationOnlyEqual', 'allOtherFieldsEqual', 'mountOrderChangeObserved', 'unknownChangedCount', 'status']);
  assert.deepEqual(backendInspectComparisonSchema.required, comparisonKeys);
  assert.deepEqual(backendInspectComparisonSchema.properties.sectionEqual.required, sections);
  assert.equal(backendInspectComparisonSchema.additionalProperties, false);
  assert.deepEqual(backendInspectSamplesSchema.required, Object.keys(projection));
  assert.equal(backendInspectSamplesSchema.properties.comparisons.minItems, 3);
  assert.equal(backendInspectSamplesSchema.properties.comparisons.items, false);
  assert.deepEqual(backendInspectSamplesSchema.properties.comparisons.prefixItems.map((entry) => entry.properties.sampleIndex.const), [2, 3, 4]);
  assert.equal(backendInspectFailureSchema.additionalProperties, false);
  assert.ok(Object.isFrozen(backendInspectComparisonSchema.properties));
  for (const value of [[], [fixture()], [fixture(), fixture(), fixture()], [fixture(), fixture(), fixture(), fixture(), fixture()], {}]) {
    assert.throws(() => projectBackendInspectSamples(value), (error) => projectBackendInspectContractFailure(error)?.code === 'BACKEND_INSPECT_INVALID_SAMPLES');
  }
  const empty = fixture(); empty.Mounts = [];
  assert.equal(archiveEquivalent(empty, clone(empty)), true);
  assert.equal(projectBackendInspectSamples([empty, empty, empty, empty]).status, 'NOT_REPRODUCED');
});

test('trusted failure projection rejects forged errors and never reads poisoned error properties', () => {
  const invalid = fixture(); invalid.Mounts[1].Destination = invalid.Mounts[0].Destination;
  const error = rejectsTree(invalid, 'BACKEND_INSPECT_INVALID_MOUNTS');
  let reads = 0;
  for (const key of ['message', 'code', 'stack', 'name']) Object.defineProperty(error, key, { get() { reads += 1; throw new Error('synthetic'); }, configurable: true });
  assert.deepEqual(projectBackendInspectContractFailure(error), { contractVersion: 1, code: 'BACKEND_INSPECT_INVALID_MOUNTS' });
  assert.equal(reads, 0);
  const forged = { contractVersion: 1, code: 'BACKEND_INSPECT_INVALID_MOUNTS' };
  Object.defineProperty(forged, 'message', { get() { reads += 1; throw new Error('synthetic'); } });
  for (const value of [forged, new Error('BACKEND_INSPECT_INVALID_MOUNTS'), null, undefined, false, 0, 'BACKEND_INSPECT_INVALID_MOUNTS']) assert.equal(projectBackendInspectContractFailure(value), null);
  const proxy = new Proxy(error, { get() { reads += 1; throw new Error('synthetic'); } });
  assert.equal(projectBackendInspectContractFailure(proxy), null);
  assert.equal(reads, 0);
});

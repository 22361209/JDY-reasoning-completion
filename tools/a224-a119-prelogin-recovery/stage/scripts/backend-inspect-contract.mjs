import { types } from 'node:util';

// Pure comparison only. Resource identity and lifecycle guards belong to the caller.
// Object key order stays strict. Only the top-level Mounts array is reordered.
export const backendInspectLimits = Object.freeze({
  maxDepth: 64, maxNodes: 200000, maxArrayLength: 32768,
  maxObjectKeys: 32768, maxStringCodeUnits: 1048576,
  maxTotalStringCodeUnits: 8388608, maxKeyCodeUnits: 1024,
});

const errors = new WeakMap();
const failureCodes = Object.freeze([
  'BACKEND_INSPECT_INVALID_JSON', 'BACKEND_INSPECT_LIMIT',
  'BACKEND_INSPECT_INVALID_MOUNTS', 'BACKEND_INSPECT_INVALID_SAMPLES',
]);
function fail(code) {
  const error = new Error(code);
  errors.set(error, code);
  throw error;
}
export function projectBackendInspectContractFailure(error) {
  const code = ((typeof error === 'object' && error !== null) || typeof error === 'function')
    ? errors.get(error) : undefined;
  return code ? Object.freeze({ contractVersion: 1, code }) : null;
}

const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
function copyJson(input) {
  const ancestors = new WeakSet();
  let nodes = 0;
  let stringUnits = 0;
  function string(value, key = false) {
    stringUnits += value.length;
    if (value.length > (key ? backendInspectLimits.maxKeyCodeUnits : backendInspectLimits.maxStringCodeUnits)
      || stringUnits > backendInspectLimits.maxTotalStringCodeUnits) fail('BACKEND_INSPECT_LIMIT');
  }
  function visit(value, depth) {
    if (++nodes > backendInspectLimits.maxNodes || depth > backendInspectLimits.maxDepth) fail('BACKEND_INSPECT_LIMIT');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') { string(value); return value; }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) fail('BACKEND_INSPECT_INVALID_JSON');
      return value;
    }
    if (typeof value !== 'object' || types.isProxy(value)) fail('BACKEND_INSPECT_INVALID_JSON');
    if (ancestors.has(value)) fail('BACKEND_INSPECT_INVALID_JSON');
    const array = Array.isArray(value);
    if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) fail('BACKEND_INSPECT_INVALID_JSON');
    const keys = Reflect.ownKeys(value);
    const result = array ? [] : {};
    ancestors.add(value);
    if (array) {
      const length = Object.getOwnPropertyDescriptor(value, 'length');
      if (!length || !Object.hasOwn(length, 'value') || !Number.isSafeInteger(length.value) || length.value < 0) fail('BACKEND_INSPECT_INVALID_JSON');
      if (length.value > backendInspectLimits.maxArrayLength) fail('BACKEND_INSPECT_LIMIT');
      if (keys.length !== length.value + 1 || keys.at(-1) !== 'length') fail('BACKEND_INSPECT_INVALID_JSON');
      for (let index = 0; index < length.value; index += 1) {
        if (keys[index] !== String(index)) fail('BACKEND_INSPECT_INVALID_JSON');
        const descriptor = Object.getOwnPropertyDescriptor(value, keys[index]);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('BACKEND_INSPECT_INVALID_JSON');
        result.push(visit(descriptor.value, depth + 1));
      }
    } else {
      if (keys.length > backendInspectLimits.maxObjectKeys) fail('BACKEND_INSPECT_LIMIT');
      for (const key of keys) {
        if (typeof key !== 'string' || forbiddenKeys.has(key)) fail('BACKEND_INSPECT_INVALID_JSON');
        string(key, true);
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail('BACKEND_INSPECT_INVALID_JSON');
        Object.defineProperty(result, key, { value: visit(descriptor.value, depth + 1), enumerable: true, writable: true, configurable: true });
      }
    }
    ancestors.delete(value);
    return result;
  }
  try { return visit(input, 0); } catch (error) {
    if (errors.has(error)) throw error;
    fail('BACKEND_INSPECT_INVALID_JSON');
  }
}

function equal(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  const otherKeys = Object.keys(right);
  return keys.length === otherKeys.length && keys.every((key, index) => key === otherKeys[index] && equal(left[key], right[key]));
}
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const sectionKeys = Object.freeze(['state', 'config', 'hostConfig', 'network', 'identity', 'mounts', 'other']);
const identityKeys = new Set([
  'Id', 'Created', 'Path', 'Args', 'Image', 'Name', 'Driver', 'Platform',
  'RestartCount', 'LogPath', 'ResolvConfPath', 'HostnamePath', 'HostsPath',
  'ProcessLabel', 'MountLabel', 'AppArmorProfile', 'ExecIDs', 'GraphDriver',
]);
const sectionByKey = new Map([['State', 'state'], ['Config', 'config'], ['HostConfig', 'hostConfig'], ['NetworkSettings', 'network'], ['Mounts', 'mounts']]);
function section(key) { return sectionByKey.get(key) ?? (identityKeys.has(key) ? 'identity' : 'other'); }
const knownMountKeys = new Set(['Type', 'Name', 'Source', 'Destination', 'Driver', 'Mode', 'RW', 'Propagation']);
function subset(object, predicate) { return Object.fromEntries(Object.entries(object).filter(([key]) => predicate(key))); }
function changedKeys(before, after, predicate = () => true) {
  let count = 0;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (predicate(key) && (!Object.hasOwn(before, key) || !Object.hasOwn(after, key) || !equal(before[key], after[key]))) count += 1;
  }
  return count;
}
function prepare(tree) {
  if (!tree || typeof tree !== 'object' || Array.isArray(tree) || !Object.hasOwn(tree, 'Mounts') || !Array.isArray(tree.Mounts)) fail('BACKEND_INSPECT_INVALID_MOUNTS');
  const destinations = new Set();
  for (const mount of tree.Mounts) {
    if (!mount || typeof mount !== 'object' || Array.isArray(mount) || !Object.hasOwn(mount, 'Destination')
      || typeof mount.Destination !== 'string' || mount.Destination.length === 0 || destinations.has(mount.Destination)) fail('BACKEND_INSPECT_INVALID_MOUNTS');
    destinations.add(mount.Destination);
  }
  const sortedMounts = [...tree.Mounts].sort((left, right) => left.Destination < right.Destination ? -1 : left.Destination > right.Destination ? 1 : 0);
  // Replacing an existing value retains its original root-key position.
  return { tree, normalized: { ...tree, Mounts: sortedMounts }, withoutMounts: { ...tree, Mounts: null } };
}
function comparePrepared(before, after) {
  const left = before.tree;
  const right = after.tree;
  const rootOrderEqual = equal(Object.keys(left), Object.keys(right));
  const sectionEqual = Object.fromEntries(sectionKeys.map((name) => [name,
    equal(subset(left, (key) => section(key) === name), subset(right, (key) => section(key) === name))]));
  // A change of root-key order is a strict structural difference even across sections.
  sectionEqual.other = sectionEqual.other && rootOrderEqual;
  let unknownChangedCount = changedKeys(left, right, (key) => section(key) === 'other');
  const leftMounts = new Map(left.Mounts.map((mount) => [mount.Destination, mount]));
  const rightMounts = new Map(right.Mounts.map((mount) => [mount.Destination, mount]));
  for (const destination of new Set([...leftMounts.keys(), ...rightMounts.keys()])) {
    unknownChangedCount += changedKeys(leftMounts.get(destination) ?? {}, rightMounts.get(destination) ?? {}, (key) => !knownMountKeys.has(key));
  }
  return deepFreeze({
    contractVersion: 1,
    rawEqual: equal(left, right),
    mountPermutationOnlyEqual: equal(before.normalized, after.normalized),
    mountOrderChanged: !equal(left.Mounts.map((mount) => mount.Destination), right.Mounts.map((mount) => mount.Destination)),
    mountCount: { before: left.Mounts.length, after: right.Mounts.length },
    mountDestinationsUnique: true,
    allOtherFieldsEqual: equal(before.withoutMounts, after.withoutMounts),
    changedCount: changedKeys(left, right) + (rootOrderEqual ? 0 : 1),
    unknownChangedCount,
    sectionEqual,
  });
}
export function compareBackendInspect(before, after) {
  return comparePrepared(prepare(copyJson(before)), prepare(copyJson(after)));
}
export function archiveEquivalent(before, after) {
  try { return compareBackendInspect(before, after).mountPermutationOnlyEqual; } catch { return false; }
}
export function projectBackendInspectSamples(rawSamples) {
  const samples = copyJson(rawSamples);
  if (!Array.isArray(samples) || samples.length !== 4) fail('BACKEND_INSPECT_INVALID_SAMPLES');
  const prepared = samples.map(prepare);
  const comparisons = prepared.slice(1).map((sample, index) => ({ sampleIndex: index + 2, comparison: comparePrepared(prepared[0], sample) }));
  const allMountPermutationOnlyEqual = comparisons.every(({ comparison }) => comparison.mountPermutationOnlyEqual);
  const allOtherFieldsEqual = comparisons.every(({ comparison }) => comparison.allOtherFieldsEqual);
  const mountOrderChangeObserved = comparisons.some(({ comparison }) => comparison.mountOrderChanged);
  const unknownChangedCount = comparisons.reduce((sum, { comparison }) => sum + comparison.unknownChangedCount, 0);
  const status = !allMountPermutationOnlyEqual || !allOtherFieldsEqual || unknownChangedCount !== 0
    ? 'UNEXPLAINED_DRIFT' : mountOrderChangeObserved ? 'MOUNT_ORDER_ONLY' : 'NOT_REPRODUCED';
  return deepFreeze({ contractVersion: 1, sampleCount: 4, comparisonCount: 3, comparisons,
    allMountPermutationOnlyEqual, allOtherFieldsEqual, mountOrderChangeObserved, unknownChangedCount, status });
}

const bool = { type: 'boolean' };
const count = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
function objectSchema(properties) { return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties }; }
export const backendInspectComparisonSchema = deepFreeze(objectSchema({
  contractVersion: { const: 1 }, rawEqual: bool, mountPermutationOnlyEqual: bool, mountOrderChanged: bool,
  mountCount: objectSchema({ before: count, after: count }), mountDestinationsUnique: { const: true },
  allOtherFieldsEqual: bool, changedCount: count,
  // Counts changed unknown top-level keys and unknown per-mount keys, including missing/new ones.
  // Nested data inside known sections is still compared completely, with no omission.
  unknownChangedCount: count,
  sectionEqual: objectSchema(Object.fromEntries(sectionKeys.map((key) => [key, bool]))),
}));
export const backendInspectSamplesSchema = deepFreeze(objectSchema({
  contractVersion: { const: 1 }, sampleCount: { const: 4 }, comparisonCount: { const: 3 },
  comparisons: { type: 'array', minItems: 3, maxItems: 3, prefixItems: [2, 3, 4].map((sampleIndex) => objectSchema({ sampleIndex: { const: sampleIndex }, comparison: backendInspectComparisonSchema })), items: false },
  allMountPermutationOnlyEqual: bool, allOtherFieldsEqual: bool, mountOrderChangeObserved: bool,
  unknownChangedCount: count, status: { enum: ['MOUNT_ORDER_ONLY', 'NOT_REPRODUCED', 'UNEXPLAINED_DRIFT'] },
}));
export const backendInspectFailureSchema = deepFreeze(objectSchema({ contractVersion: { const: 1 }, code: { enum: failureCodes } }));

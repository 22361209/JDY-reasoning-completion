import assert from 'node:assert/strict';
import path from 'node:path';
const check = (value, code) => { if (!value) throw Object.assign(new Error(code), { code }); };
const equal = (left, right) => { try { assert.deepEqual(left, right); return true; } catch { return false; } };

// A136 two-phase control only. Actual creation/start/stop belong to the existing owner.
export function createA136FixedProxyPhases({ target, selectedPhaseScope, observeProxy, observeBackend, observeFixedPort, observeClients, observeRequests }) {
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  target = freeze(structuredClone(target)); selectedPhaseScope = freeze(structuredClone(selectedPhaseScope));
  let state = 'UNSELECTED', index = 0, current = null, proxy = null, previous = null, substrate = null, busy = false;
  const identity = value => {
    check(value?.startedAt && ['native','container'].includes(value.kind), 'A136_BACKEND_OWNERSHIP_REQUIRED');
    if (value.kind === 'container') {
      check(value.containerId && value.imageId && value.ownerRunId === target.runId, 'A136_BACKEND_OWNERSHIP_REQUIRED');
      return { kind: value.kind, containerId: value.containerId, startedAt: value.startedAt, imageId: value.imageId, ownerRunId: value.ownerRunId };
    }
    check(Number.isInteger(value.pid) && value.pid > 0 && Number.isInteger(value.ownerPid) && value.ownerPid > 0
      && value.cwd === (target.backendRoot ?? path.join(target.repositoryRoot, 'backend')) && value.executable, 'A136_BACKEND_OWNERSHIP_REQUIRED');
    return { kind: value.kind, pid: value.pid, startedAt: value.startedAt, ownerPid: value.ownerPid, executable: value.executable, cwd: value.cwd };
  };
  const url = new URL(target.apiOrigin);
  const port = Number(url.port);
  const fixedTarget = () => {
    check(url.origin === target.apiOrigin && url.protocol === 'http:' && url.hostname === '127.0.0.1'
      && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
      && Number.isInteger(port) && port > 1024 && port <= 65535, 'A136_FIXED_ORIGIN_INVALID');
    const other = [new URL(target.frontendOrigin).port, target.postgresPort, target.redisPort].map(Number);
    check(other.every(p => Number.isInteger(p) && p > 1024) && new Set([port, ...other]).size === 4,
      'A136_PORT_COLLISION');
    check(![8080, 5173, 5432, 6379, ...(target.protectedPorts ?? [])].includes(port), 'A136_FORMAL_PORT_REFUSED');
  };
  const scope = () => {
    check(selectedPhaseScope?.caseMapId && /^[a-f0-9]{64}$/.test(selectedPhaseScope.caseMapSha256 ?? ''), 'A136_CURRENT_PHASE_SCOPE_REQUIRED');
    const phases = selectedPhaseScope.phases;
    check(Array.isArray(phases) && phases.length === 2 && selectedPhaseScope.phaseOrder?.length === 2
      && phases.every((p, i) => p.id === selectedPhaseScope.phaseOrder[i] && p.caseIds?.length
        && p.caseIds.every(id => typeof id === 'string' && !/V96|V97|migration|password/i.test(id)))
      && new Set(phases.map(p => p.id)).size === 2, 'A136_FROZEN_PHASE_REFUSED');
    return phases;
  };
  const phase = id => { const p = scope()[index]; check(p?.id === id, 'A136_NEXT_PHASE_REQUIRED'); return p; };
  const observeFrozenProxy = async () => {
    const seen = await observeProxy();
    check(seen.runId === target.runId && seen.root === (target.frontendRoot ?? path.join(target.repositoryRoot, 'frontend')) && seen.apiOrigin === target.apiOrigin
      && seen.frontendOrigin === target.frontendOrigin && seen.port === Number(new URL(target.frontendOrigin).port)
      && Number.isInteger(seen.pid) && seen.pid > 0 && seen.startedAt && /^[a-f0-9]{64}$/.test(seen.receiptSha256 ?? ''), 'A136_PROXY_RECEIPT_INVALID');
    if (proxy) check(equal(seen, proxy), 'A136_PROXY_CHANGED');
    else proxy = structuredClone(seen);
  };
  const observeEmptyPort = async () => {
    const seen = await observeFixedPort();
    check(seen.port === port && Array.isArray(seen.listeners) && seen.listeners.length === 0, 'A136_FIXED_PORT_NOT_EMPTY');
  };
  const drained = async id => {
    const clients = await observeClients(), requests = await observeRequests();
    for (const seen of [clients, requests]) check(seen.runId === target.runId && seen.phaseId === id && seen.generation === index + 1, 'A136_STALE_PHASE_OBSERVATION');
    check(['browserIdentities','contextIdentities','pendingContextClosures'].every(key => Array.isArray(clients[key]) && clients[key].length === 0), 'A136_CLIENTS_NOT_CLOSED');
    check(requests.fenceState === 'CLOSED' && requests.activeCount === 0
      && ['pendingRequestIds','uncertainRequestIds'].every(key => Array.isArray(requests[key]) && requests[key].length === 0), 'A136_REQUESTS_NOT_DRAINED');
  };
  const guarded = (fn, allowRetained = false) => async (...args) => {
    check(!busy, 'A136_CONCURRENT_PHASE_OPERATION_REFUSED');
    check(allowRetained || state !== 'RETAINED', 'A136_RETAINED_PHASE_REFUSED'); busy = true;
    try { return await fn(...args); } catch (error) { state = 'RETAINED'; throw error; } finally { busy = false; }
  };
  const observeTerminal = async id => {
    const seen = await observeBackend();
    check(seen.runId === target.runId && seen.phaseId === id && seen.generation === index + 1
      && equal(identity(seen.identity), current) && Array.isArray(seen.listeners) && seen.listeners.length === 0
      && Array.isArray(seen.processMembers) && seen.processMembers.length === 0, 'A136_BACKEND_NOT_PROVEN_CLOSED');
    if (current.kind === 'native') check(seen.terminalState === 'EXITED' && seen.closeReceipt?.event === 'close'
      && seen.closeReceipt.pid === current.pid && seen.closeReceipt.startedAt === current.startedAt, 'A136_CHILD_CLOSE_RECEIPT_REQUIRED');
    else check(['STOPPED','REMOVED'].includes(seen.terminalState) && seen.closeReceipt?.containerId === current.containerId
      && seen.closeReceipt.startedAt === current.startedAt && seen.closeReceipt.finishedAt, 'A136_CONTAINER_TERMINAL_RECEIPT_REQUIRED');
    await observeEmptyPort();
  };
  return {
    assertBeforeCreate() { fixedTarget(); scope(); check(state === 'UNSELECTED', 'A136_ALREADY_PLANNED'); state = 'PLANNED'; },
    beforeStart: guarded(async id => {
      fixedTarget(); phase(id); check(['PLANNED','PHASE_CLOSED'].includes(state), 'A136_PREVIOUS_PHASE_NOT_CLOSED');
      await observeFrozenProxy(); await observeEmptyPort();
      state = 'STARTING'; return { port, apiOrigin: target.apiOrigin, phaseId: id, generation: index + 1 };
    }),
    afterStart: guarded(async id => {
      phase(id); check(state === 'STARTING', 'A136_START_ORDER_INVALID');
      const seen = await observeBackend();
      check(seen.runId === target.runId && seen.phaseId === id && seen.generation === index + 1, 'A136_CURRENT_BACKEND_IDENTITY_REQUIRED');
      current = identity(seen.identity);
      await observeFrozenProxy(); const listener = await observeFixedPort();
      check(seen.runId === target.runId && seen.phaseId === id && seen.generation === index + 1
        && seen.terminalState === 'RUNNING' && seen.identity?.startedAt && ['native','container'].includes(seen.identity.kind), 'A136_CURRENT_BACKEND_IDENTITY_REQUIRED');
      check(seen.database?.name === target.databaseName && seen.database?.user === target.databaseUser
        && seen.database.oid && seen.database.postgresContainerId && seen.database.postgresStartedAt
        && seen.redis?.namespace === target.redisNamespace && seen.redis.passwordResetPrefix === target.passwordResetRedisPrefix
        && seen.redis.containerId && seen.redis.startedAt, 'A136_SUBSTRATE_IDENTITY_REQUIRED');
      const nextSubstrate = { database: seen.database, redis: seen.redis };
      if (substrate) check(equal(substrate, nextSubstrate), 'A136_SUBSTRATE_CHANGED'); else substrate = structuredClone(nextSubstrate);
      check(!previous || !equal(previous, current), 'A136_OLD_BACKEND_IDENTITY_REUSED');
      check(listener.port === port && Array.isArray(listener.listeners) && listener.listeners.length === 1
        && equal(listener.listeners, seen.listeners), 'A136_LISTENER_OWNERSHIP_REQUIRED');
      const binding = listener.listeners[0];
      check(binding.address === '127.0.0.1' && binding.port === port && equal(identity(binding.ownerIdentity), current), 'A136_FOREIGN_LISTENER_REFUSED');
      if (current.kind === 'native') check(binding.pid === current.pid && binding.startedAt === current.startedAt, 'A136_FOREIGN_LISTENER_REFUSED');
      state = 'READY';
    }),
    beforeStop: guarded(async id => { phase(id); check(state === 'READY', 'A136_STOP_ORDER_INVALID'); await observeFrozenProxy(); await drained(id); state = 'CLOSING'; return structuredClone(current); }),
    afterStop: guarded(async id => {
      phase(id); check(state === 'CLOSING', 'A136_CLOSE_ORDER_INVALID');
      await observeFrozenProxy(); await drained(id);
      await observeTerminal(id); previous = current; current = null; index++; state = index === 2 ? 'CLOSED' : 'PHASE_CLOSED';
    }),
    beforeAbort: guarded(async id => {
      phase(id); const seen = await observeBackend();
      check(seen.runId === target.runId && seen.phaseId === id && seen.generation === index + 1, 'A136_ABORT_IDENTITY_UNPROVEN');
      const allocated = identity(seen.identity);
      if (current) check(equal(allocated, current), 'A136_ABORT_IDENTITY_UNPROVEN'); else current = allocated;
      state = 'RETAINED'; return structuredClone(current);
    }, true),
    afterAbort: guarded(async id => { phase(id); await observeTerminal(id); state = 'RETAINED'; return { backendClosed: true, phaseReusable: false }; }, true),
    state() { return { state, index, generation: index + 1, fixedPort: port }; }
  };
}

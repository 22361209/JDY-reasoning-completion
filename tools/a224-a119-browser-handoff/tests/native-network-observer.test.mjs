import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createNativeNetworkObserver, projectNativeNetworkObserverFailure } from '../scripts/native-network-observer.mjs';

const origin = 'http://127.0.0.1:51937';
const url = origin + '/api/lists/sales-order-form-list?view=header';
const flush = async () => { for (let index = 0; index < 30; index++) await Promise.resolve(); };
function fixture({ send, detach, acquire } = {}) {
  const page = new EventEmitter(), context = new EventEmitter(), session = new EventEmitter();
  const frame = { page: () => page }, commands = [];
  let acquisitions = 0, detachCalls = 0, forbiddenReads = 0;
  page.context = () => context;
  page.mainFrame = () => frame;
  context.newCDPSession = async exact => {
    assert.equal(exact, page); acquisitions++;
    return acquire ? acquire(session) : session;
  };
  session.send = async (command, ...args) => {
    assert.equal(args.length, 0);
    assert(['Network.enable', 'Page.getFrameTree', 'Network.disable'].includes(command));
    commands.push(command);
    if (send) return send(command);
    return command === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'fixed-frame-private', loaderId: 'fixed-loader-private' } } } : {};
  };
  session.detach = async () => { detachCalls++; if (detach) await detach(); session.emit('close', session); };
  function request(type = 'fetch', overrides = {}) {
    const value = {
      url: () => url, method: () => 'GET', resourceType: () => type,
      frame: () => frame, redirectedFrom: () => null, redirectedTo: () => null,
      failure: () => ({ errorText: 'net::ERR_ABORTED' }), ...overrides
    };
    for (const name of ['headers', 'allHeaders', 'cookies', 'postData', 'postDataBuffer', 'response'])
      Object.defineProperty(value, name, { get() { forbiddenReads++; throw new Error('SECRET MUST NOT BE READ'); } });
    return value;
  }
  function cdpRequest(type = 'Fetch', overrides = {}) {
    const value = {
      requestId: 'fixed-request-private', frameId: 'fixed-frame-private', loaderId: 'fixed-loader-private', type,
      request: { url, method: 'GET' }, ...overrides
    };
    for (const name of ['headers', 'postData', 'associatedCookies'])
      Object.defineProperty(value.request, name, { get() { forbiddenReads++; throw new Error('SECRET MUST NOT BE READ'); } });
    return value;
  }
  return { page, context, session, frame, commands, request, cdpRequest,
    get acquisitions() { return acquisitions; }, get detachCalls() { return detachCalls; },
    get forbiddenReads() { return forbiddenReads; } };
}
async function ready(f, create = createNativeNetworkObserver, extra = {}) {
  const observer = create(f.page, { origin, ...extra });
  assert.equal(f.acquisitions, 0, 'constructor does not attach CDP');
  const first = observer.ready();
  assert.equal(observer.ready(), first, 'ready is one settled setup promise');
  assert.deepEqual(JSON.parse(JSON.stringify(await first)), { ready: true });
  return observer;
}
function capture(f, observer, { type = 'fetch', cdpType = type === 'fetch' ? 'Fetch' : 'XHR', cdp = true, cdpFirst = false } = {}) {
  const original = f.request(type);
  if (cdp && cdpFirst) f.session.emit('Network.requestWillBeSent', f.cdpRequest(cdpType));
  f.page.emit('request', original);
  if (cdp && !cdpFirst) f.session.emit('Network.requestWillBeSent', f.cdpRequest(cdpType));
  observer.markSwitchStarted();
  return original;
}
function emitAborted(f, original) {
  f.page.emit('requestfailed', original);
  f.context.emit('requestfailed', original);
  f.session.emit('Network.loadingFailed', { requestId: 'fixed-request-private', type: 'Fetch', errorText: 'net::ERR_ABORTED', canceled: true });
}
function assertSafe(snapshot) {
  const text = JSON.stringify(snapshot);
  for (const forbidden of [origin, 'fixed-frame-private', 'fixed-loader-private', 'fixed-request-private', 'net::ERR_ABORTED', 'SECRET'])
    assert.equal(text.includes(forbidden), false);
  const visit = value => {
    if (value && typeof value === 'object') {
      assert.equal(Object.isFrozen(value), true);
      for (const child of Object.values(value)) visit(child);
    } else assert(['string', 'number', 'boolean'].includes(typeof value));
  };
  visit(snapshot);
  assert.deepEqual(Object.keys(snapshot.page), ['failedCount', 'finishedCount', 'terminal', 'failed', 'failureCode', 'proven']);
  assert.deepEqual(Object.keys(snapshot.context), Object.keys(snapshot.page));
}
async function vmObserver() {
  let now = 100;
  const timers = new Map();
  const context = vm.createContext({ URL, performance: { now: () => now }, queueMicrotask,
    setTimeout(fn, ms) { const timer = { unref() {} }; timers.set(timer, { fn, ms }); return timer; },
    clearTimeout(timer) { timers.delete(timer); }
  });
  const source = await readFile(new URL('../scripts/native-network-observer.mjs', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(source, { context });
  await module.link(() => { throw new Error('No imports allowed in observer'); });
  await module.evaluate();
  return {
    create: module.namespace.createNativeNetworkObserver,
    project: module.namespace.projectNativeNetworkObserverFailure,
    advance(ms) { now += ms; },
    fire(ms) {
      const entry = [...timers].find(([, timer]) => timer.ms === ms);
      assert(entry, `fixed ${ms} ms timer exists`); timers.delete(entry[0]); entry[1].fn();
    },
    get activeTimers() { return timers.size; }
  };
}

test('native exact-object Page and Context proof is independent, CDP remains a typed candidate', async () => {
  for (const type of ['fetch', 'xhr']) {
    const f = fixture(), observer = await ready(f);
    const original = capture(f, observer, { type, cdpFirst: type === 'xhr' });
    const forged = f.request(type, { failure() { throw new Error('SECRET copied failure'); } });
    f.context.emit('requestfailed', forged);
    assert.equal(observer.snapshot().context.proven, false, 'same shape is not same object');
    f.page.emit('requestfinished', original);
    assert.equal(observer.snapshot().context.proven, false, 'Page does not fill Context proof');
    f.context.emit('requestfinished', original);
    f.session.emit('Network.loadingFinished', { requestId: 'wrong-private-id' });
    assert.equal(observer.snapshot().cdp.candidateProven, false);
    f.session.emit('Network.loadingFinished', { requestId: 'fixed-request-private' });
    const snapshot = observer.snapshot();
    assert(snapshot.page.proven && snapshot.context.proven && snapshot.cdp.candidateProven);
    assert.equal(snapshot.originalResourceType, type.toUpperCase()); assertSafe(snapshot);
    const first = observer.close(); assert.equal(observer.close(), first); await first;
    assert(observer.snapshot().cdpClosed && observer.snapshot().listenersRemoved);
    assert.deepEqual(f.commands, ['Network.enable', 'Page.getFrameTree', 'Network.disable']);
    assert.equal(f.detachCalls, 1); assert.equal(f.forbiddenReads, 0);
  }
});

test('missing, mismatched and malformed CDP candidates never suppress native Context identity proof', async () => {
  const cases = [
    null,
    f => f.cdpRequest('XHR'),
    f => f.cdpRequest('Fetch', { requestId: '' }),
    f => f.cdpRequest('Fetch', { loaderId: '' }),
    f => f.cdpRequest('Document'),
    f => f.cdpRequest('Fetch', { request: { url: url + '&__a119_hold=nonce-private', method: 'GET' } }),
    f => f.cdpRequest('Fetch', { redirectResponse: {} }),
    f => { const event = f.cdpRequest(); Object.defineProperty(event, 'requestId', { get() { throw new Error('SECRET id'); } }); return event; }
  ];
  for (const make of cases) {
    const f = fixture(), observer = await ready(f), original = f.request();
    f.page.emit('request', original);
    if (make) f.session.emit('Network.requestWillBeSent', make(f));
    assert.doesNotThrow(() => observer.markSwitchStarted());
    f.context.emit('requestfailed', original);
    const snapshot = observer.snapshot();
    assert(snapshot.context.proven); assert.equal(snapshot.page.proven, false); assert.equal(snapshot.cdp.candidateProven, false);
    assert(snapshot.cdp.failed); assertSafe(snapshot); await observer.close();
    assert.equal(f.forbiddenReads, 0);
  }
  const f = fixture(), observer = await ready(f);
  assert.doesNotThrow(() => observer.markSwitchStarted(), 'missing native capture is diagnostic, not a reload blocker');
  assert(observer.snapshot().captureFailed); assert.equal(observer.snapshot().context.proven, false); await observer.close();
});

test('duplicates, redirects, wrong frame and non-abort failures reject only the relevant proof', async () => {
  {
    const f = fixture(), observer = await ready(f), original = capture(f, observer);
    emitAborted(f, original);
    f.page.emit('requestfailed', original);
    assert.equal(observer.snapshot().page.proven, false); assert(observer.snapshot().context.proven);
    f.session.emit('Network.requestWillBeSent', f.cdpRequest('Fetch', { request: { url: origin + '/redirect', method: 'GET' }, redirectResponse: {} }));
    assert.equal(observer.snapshot().cdp.candidateProven, false); assert(observer.snapshot().context.proven);
    await observer.close();
  }
  {
    const f = fixture(), observer = await ready(f), original = capture(f, observer);
    f.session.emit('Network.loadingFinished', { requestId: 'fixed-request-private' });
    f.session.emit('Network.loadingFailed', { requestId: 'fixed-request-private', type: 'Fetch', errorText: 'net::ERR_ABORTED', canceled: true });
    f.context.emit('requestfinished', original);
    assert.equal(observer.snapshot().cdp.candidateProven, false); assert(observer.snapshot().context.proven); await observer.close();
  }
  for (const changes of [{ canceled: false }, { canceled: undefined }, { type: 'XHR' }, { errorText: 'SECRET OTHER FAILURE' }]) {
    const f = fixture(), observer = await ready(f), original = capture(f, observer);
    f.session.emit('Network.loadingFailed', { requestId: 'fixed-request-private', type: 'Fetch', errorText: 'net::ERR_ABORTED', canceled: true, ...changes });
    f.context.emit('requestfailed', original);
    assert.equal(observer.snapshot().cdp.candidateProven, false); assert(observer.snapshot().context.proven);
    assertSafe(observer.snapshot()); await observer.close();
  }
  for (const overrides of [
    { frame: () => ({ page: () => ({}) }) }, { method: () => 'POST' }, { resourceType: () => 'document' },
    { redirectedFrom: () => ({}) }
  ]) {
    const f = fixture(), observer = await ready(f), original = f.request('fetch', overrides);
    f.page.emit('request', original); observer.markSwitchStarted(); f.context.emit('requestfinished', original);
    assert(observer.snapshot().captureFailed); assert.equal(observer.snapshot().context.proven, false); await observer.close();
  }
  {
    const f = fixture(), observer = await ready(f); let read = 0;
    const original = f.request('fetch', { failure: () => Object.defineProperty({}, 'errorText', { get() { read++; return 'net::ERR_ABORTED'; } }) });
    f.page.emit('request', original); observer.markSwitchStarted();
    f.page.emit('requestfailed', original); f.context.emit('requestfinished', original);
    assert.equal(read, 0); assert.equal(observer.snapshot().page.proven, false); assert(observer.snapshot().context.proven); await observer.close();
  }
  {
    const f = fixture(), observer = await ready(f), original = f.request();
    f.page.emit('request', original); f.page.emit('requestfailed', original); observer.markSwitchStarted(); f.context.emit('requestfailed', original);
    assert.equal(observer.snapshot().page.proven, false); assert(observer.snapshot().context.proven); await observer.close();
  }
});

test('switch loader and cleanup or expired-window events cannot supply the original terminal', async () => {
  {
    const f = fixture(), observer = await ready(f), original = capture(f, observer);
    f.page.emit('request', f.request());
    f.session.emit('Network.requestWillBeSent', f.cdpRequest('Fetch', { requestId: 'new-private-id', loaderId: 'new-private-loader' }));
    assert(observer.snapshot().postSwitchRequestIgnored); assert(observer.snapshot().cdp.postSwitchCandidateIgnored);
    observer.sealBeforeCleanup(); observer.sealBeforeCleanup(); emitAborted(f, original);
    const snapshot = observer.snapshot(); assert(snapshot.cleanupEventsIgnored);
    assert.equal(snapshot.page.failedCount + snapshot.context.failedCount + snapshot.cdp.loadingFailedCount, 0);
    assert.equal(snapshot.context.proven, false); await observer.close();
  }
  {
    const time = await vmObserver(), f = fixture(), observer = await ready(f, time.create), original = capture(f, observer);
    time.advance(15000); emitAborted(f, original);
    const snapshot = observer.snapshot(); assert(snapshot.windowExpired && snapshot.eventsAfterWindowIgnored);
    assert.equal(snapshot.context.proven, false); assert.equal(snapshot.cdp.candidateProven, false);
    await observer.close(); assert.equal(time.activeTimers, 0);
  }
});

test('setup failure, early CDP detach and cancellation drain independently without manufacturing success', async () => {
  {
    const f = fixture(), observer = createNativeNetworkObserver(f.page, { origin });
    assert.throws(() => observer.markSwitchStarted(), error => projectNativeNetworkObserverFailure(error)?.code === 'A119_OBSERVER_CALL_ORDER');
    await observer.close(); assert.equal(f.acquisitions, 0); assert(observer.snapshot().cdpClosed);
  }
  {
    const f = fixture({ send(command) { if (command === 'Network.enable') throw Object.defineProperty({}, 'message', { get() { throw new Error('SECRET'); } }); return {}; } });
    const observer = createNativeNetworkObserver(f.page, { origin });
    await assert.rejects(observer.ready(), error => projectNativeNetworkObserverFailure(error)?.code === 'A119_OBSERVER_SETUP');
    await observer.close(); assert(observer.snapshot().setupFailed && observer.snapshot().cdpClosed);
    assert.equal(f.detachCalls, 1); assert.equal(f.page.listenerCount('request'), 0);
  }
  {
    const f = fixture(), observer = await ready(f), original = capture(f, observer);
    f.session.emit('close', f.session); f.context.emit('requestfailed', original);
    assert(observer.snapshot().cdp.failed && observer.snapshot().context.proven); await observer.close();
  }
  {
    const signal = new AbortController(), f = fixture(), observer = await ready(f, createNativeNetworkObserver, { signal: signal.signal });
    const original = capture(f, observer); signal.abort(); emitAborted(f, original); await observer.close();
    assert(observer.snapshot().cancelled && observer.snapshot().failed && observer.snapshot().cdpClosed);
    assert.equal(observer.snapshot().page.proven, false); assert.equal(observer.snapshot().context.proven, false);
  }
});

test('bounded close keeps pending detach unknown and late setup cannot leak a CDP session', async () => {
  {
    const time = await vmObserver(); let resolveDetach;
    const f = fixture({ detach: () => new Promise(resolve => { resolveDetach = resolve; }) });
    const observer = await ready(f, time.create); const closure = observer.close(); let settled = false;
    closure.then(() => { settled = true; }, () => { settled = true; }); await flush();
    assert.equal(settled, false); assert.equal(observer.snapshot().cdpClosed, false);
    resolveDetach(); await closure; assert(observer.snapshot().cdpClosed); assert.equal(time.activeTimers, 0);
  }
  {
    const time = await vmObserver(), f = fixture({ detach: () => new Promise(() => {}) });
    const observer = await ready(f, time.create), closure = observer.close(); closure.catch(() => {}); await flush();
    time.fire(4000); await assert.rejects(closure, error => time.project(error)?.code === 'A119_OBSERVER_DETACH');
    assert.equal(observer.snapshot().cdpClosed, false); assert(observer.snapshot().listenersRemoved && observer.snapshot().failed);
    assert.equal(time.activeTimers, 0);
  }
  {
    const time = await vmObserver(); let resolveAcquire;
    const f = fixture({ acquire: session => new Promise(resolve => { resolveAcquire = () => resolve(session); }) });
    const observer = time.create(f.page, { origin }), setup = observer.ready(); setup.catch(() => {}); await flush();
    time.fire(5000); await assert.rejects(setup); await flush();
    const closure = observer.close(); closure.catch(() => {}); time.fire(5000); await assert.rejects(closure);
    assert.equal(observer.snapshot().cdpClosed, false, 'unsettled acquisition is not a closed session');
    resolveAcquire(); await flush();
    assert.equal(f.detachCalls, 1); assert.equal(f.commands.length, 0);
    assert(observer.snapshot().cdpClosed && observer.snapshot().failed);
    assert.equal(time.activeTimers, 0);
  }
});

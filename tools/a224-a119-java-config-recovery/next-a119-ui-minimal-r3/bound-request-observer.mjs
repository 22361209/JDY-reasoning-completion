// Diagnostic observation only. CDP candidates never substitute for a native
// Playwright Request object or change the original late-read helper's result.
const VERSION = 'A119_MINIMAL_BOUND_URL_OBSERVER_V1';
const WINDOW_MS = 15000;
const CLOSE_MS = 5000;
const LIST = '/api/lists/sales-order-form-list?view=header';
const errors = new WeakMap();
function error(code) {
  const value = new Error(code);
  errors.set(value, Object.freeze({ code }));
  return value;
}
export function projectNativeNetworkObserverFailure(value) {
  return errors.get(value) ?? null;
}
function bounded(promise, ms, code) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(error(code)), ms); })
  ]).finally(() => clearTimeout(timer));
}
function field(value, key) {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}
function id(value) { return typeof value === 'string' && value.length > 0 && value.length <= 512; }
function terminal() { return { failedCount: 0, finishedCount: 0, terminal: 'NONE', failed: false, failureCode: 'NONE' }; }
function rejectGroup(group, code) { group.failed = true; if (group.failureCode === 'NONE') group.failureCode = code; }

export function createNativeNetworkObserver(page, { origin, expectedRequestUrl, signal } = {}) {
  let parsed;
  try { parsed = new URL(origin); } catch { throw error('A119_OBSERVER_INPUT'); }
  if (parsed.origin !== origin || parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1'
      || !parsed.port || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash
      || !page || typeof page.context !== 'function' || typeof page.mainFrame !== 'function'
      || typeof page.on !== 'function' || typeof page.off !== 'function') throw error('A119_OBSERVER_INPUT');
  let context, mainFrame;
  try { context = page.context(); mainFrame = page.mainFrame(); }
  catch { throw error('A119_OBSERVER_INPUT'); }
  if (typeof expectedRequestUrl !== 'string' || !expectedRequestUrl.startsWith(origin + LIST + '&__a119_hold=')
      || !/^[0-9a-f]{48}$/.test(expectedRequestUrl.slice((origin + LIST + '&__a119_hold=').length)))
    throw error('A119_OBSERVER_INPUT');
  const expectedUrl = expectedRequestUrl;
  if (!context || typeof context.newCDPSession !== 'function' || typeof context.on !== 'function'
      || typeof context.off !== 'function' || !mainFrame || typeof mainFrame.page !== 'function'
      || mainFrame.page() !== page) throw error('A119_OBSERVER_INPUT');
  if (signal && (typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function'))
    throw error('A119_OBSERVER_INPUT');

  const pageState = terminal(), contextState = terminal();
  const cdpState = {
    candidateCount: 0, loadingFailedCount: 0, loadingFinishedCount: 0,
    typeMatched: false, frameLoaderMatched: false, redirectObserved: false,
    urlMismatchObserved: false, unmatchedRequestIdObserved: false,
    postSwitchCandidateIgnored: false, candidateTerminal: 'NONE',
    failed: false, failureCode: 'NONE'
  };
  const listeners = [];
  let session, frameId, loaderId, candidate, original, resourceType = 'NONE';
  let ready = false, setupStarted = false, setupSettled = false, setupFailed = false, captureFailed = false;
  let failureCode = 'NONE', switchStarted = false, sealed = false, cancelled = false;
  let windowExpired = false, deadline = 0, windowTimer, cleanupEventsIgnored = false;
  let eventsAfterWindowIgnored = false, beforeReadyIgnored = false, postSwitchRequestIgnored = false;
  let closing = false, closePromise, detachPromise, detached = false, enableAttempted = false;
  let listenersRemoved = false, closeFailed = false, closeFailureCode = 'NONE';

  const note = code => { if (failureCode === 'NONE') failureCode = code; };
  const captureFailure = code => { captureFailed = true; note(code); };
  const cdpFailure = code => { rejectGroup(cdpState, code); note(code); };
  const current = () => {
    if (sealed || closing || cancelled) { cleanupEventsIgnored = true; return false; }
    if (!ready) { beforeReadyIgnored = true; return false; }
    if (windowExpired || performance.now() >= deadline) {
      windowExpired = true; eventsAfterWindowIgnored = true; return false;
    }
    return true;
  };
  function listen(emitter, event, callback) {
    emitter.on(event, callback);
    listeners.push({ emitter, event, callback, removed: false });
  }
  const safeEvent = (callback, onFailure) => (...args) => {
    try { callback(...args); } catch { onFailure(); }
  };
  function removeListeners() {
    for (const row of listeners) {
      if (row.removed) continue;
      try { row.emitter.off(row.event, row.callback); row.removed = true; }
      catch { closeFailed = true; closeFailureCode = 'A119_OBSERVER_LISTENER_CLOSE'; }
    }
    listenersRemoved = listeners.every(row => row.removed);
  }
  function matchTypes() {
    if (!candidate || !original) return;
    cdpState.typeMatched = (candidate.type === 'Fetch' && resourceType === 'FETCH')
      || (candidate.type === 'XHR' && resourceType === 'XHR');
    if (!cdpState.typeMatched) cdpFailure('A119_OBSERVER_CDP_TYPE');
  }
  function onRequest(request) {
    if (!current()) return;
    let url;
    try { url = request.url(); } catch { captureFailure('A119_OBSERVER_REQUEST_SHAPE'); return; }
    if (url !== expectedUrl) return;
    if (switchStarted) { postSwitchRequestIgnored = true; return; }
    if (original) { captureFailure('A119_OBSERVER_REQUEST_DUPLICATE'); return; }
    try {
      const type = request.resourceType();
      if (request.method() !== 'GET' || !['fetch', 'xhr'].includes(type)
          || request.frame() !== mainFrame || request.frame().page() !== page
          || page.context() !== context || page.mainFrame() !== mainFrame
          || request.redirectedFrom() !== null || request.redirectedTo() !== null) {
        captureFailure('A119_OBSERVER_REQUEST_SHAPE'); return;
      }
      original = request;
      resourceType = type.toUpperCase();
      matchTypes();
    } catch { captureFailure('A119_OBSERVER_REQUEST_SHAPE'); }
  }
  function onTerminal(group, kind, request) {
    if (!current() || !original || request !== original) return;
    const key = kind === 'FAILED' ? 'failedCount' : 'finishedCount';
    group[key] = Math.min(2, group[key] + 1);
    if (group.failedCount + group.finishedCount !== 1) {
      rejectGroup(group, 'A119_OBSERVER_TERMINAL_DUPLICATE'); note(group.failureCode); return;
    }
    try {
      if (request.frame() !== mainFrame || request.frame().page() !== page || page.context() !== context
          || request.redirectedFrom() !== null || request.redirectedTo() !== null) {
        rejectGroup(group, 'A119_OBSERVER_TERMINAL_IDENTITY'); note(group.failureCode); return;
      }
      if (kind === 'FAILED') {
        if (!switchStarted || field(request.failure(), 'errorText') !== 'net::ERR_ABORTED') {
          rejectGroup(group, 'A119_OBSERVER_TERMINAL_FAILURE'); note(group.failureCode); return;
        }
        group.terminal = 'FAILED_ABORTED';
      } else group.terminal = 'FINISHED';
    } catch { rejectGroup(group, 'A119_OBSERVER_TERMINAL_SHAPE'); note(group.failureCode); }
  }
  function onCdpRequest(event) {
    if (!current()) return;
    const request = field(event, 'request'), url = field(request, 'url');
    const requestId = field(event, 'requestId');
    // A redirect of the already selected candidate remains invalid even when
    // its new URL no longer matches. No nonce removal or URL normalization.
    if (candidate && requestId === candidate.id && field(event, 'redirectResponse') !== undefined) {
      cdpState.redirectObserved = true; cdpFailure('A119_OBSERVER_CDP_REDIRECT'); return;
    }
    if (url !== expectedUrl) { cdpState.urlMismatchObserved = true; return; }
    const sameFrame = field(event, 'frameId') === frameId && field(event, 'loaderId') === loaderId;
    if (!sameFrame) {
      cdpState.postSwitchCandidateIgnored ||= switchStarted;
      if (!switchStarted) cdpFailure('A119_OBSERVER_CDP_FRAME_LOADER');
      return;
    }
    if (candidate) {
      cdpState.candidateCount = 2;
      cdpFailure('A119_OBSERVER_CDP_DUPLICATE'); return;
    }
    if (switchStarted) { cdpState.postSwitchCandidateIgnored = true; return; }
    if (!id(requestId) || field(request, 'method') !== 'GET'
        || !['Fetch', 'XHR'].includes(field(event, 'type'))) {
      cdpFailure('A119_OBSERVER_CDP_SHAPE'); return;
    }
    if (field(event, 'redirectResponse') !== undefined) {
      cdpState.redirectObserved = true; cdpFailure('A119_OBSERVER_CDP_REDIRECT'); return;
    }
    candidate = { id: requestId, type: field(event, 'type') };
    cdpState.candidateCount = 1; cdpState.frameLoaderMatched = true;
    matchTypes();
  }
  function onCdpTerminal(kind, event) {
    if (!current()) return;
    const requestId = field(event, 'requestId');
    if (!candidate || requestId !== candidate.id) { cdpState.unmatchedRequestIdObserved = true; return; }
    const key = kind === 'FAILED' ? 'loadingFailedCount' : 'loadingFinishedCount';
    cdpState[key] = Math.min(2, cdpState[key] + 1);
    if (cdpState.loadingFailedCount + cdpState.loadingFinishedCount !== 1) {
      cdpFailure('A119_OBSERVER_CDP_TERMINAL_DUPLICATE'); return;
    }
    if (kind === 'FAILED') {
      if (!switchStarted || field(event, 'type') !== candidate.type || field(event, 'canceled') !== true
          || field(event, 'errorText') !== 'net::ERR_ABORTED') {
        cdpFailure('A119_OBSERVER_CDP_TERMINAL_FAILURE'); return;
      }
      cdpState.candidateTerminal = 'FAILED_ABORTED';
    } else cdpState.candidateTerminal = 'FINISHED';
  }
  function sealBeforeCleanup() {
    sealed = true;
    clearTimeout(windowTimer);
    return Object.freeze({ sealed: true });
  }
  function closeSession() {
    if (detachPromise) return detachPromise;
    detachPromise = (async () => {
      // Even a failed/hung Network.disable must not prevent our own detach.
      if (enableAttempted) {
        try { await bounded(session.send('Network.disable'), 1000, 'A119_OBSERVER_DISABLE_TIMEOUT'); }
        catch { closeFailed = true; closeFailureCode = 'A119_OBSERVER_DISABLE'; }
      }
      try { await bounded(session.detach(), 4000, 'A119_OBSERVER_DETACH_TIMEOUT'); detached = true; }
      catch { closeFailed = true; closeFailureCode = 'A119_OBSERVER_DETACH'; }
    })();
    return detachPromise;
  }
  const onAbort = () => {
    cancelled = true; note('A119_OBSERVER_CANCELLED'); sealBeforeCleanup();
    void close().catch(() => {});
  };
  let acquire, setup, acquirePending = false;
  function startSetup() {
    if (setup) return setup;
    if (closing || sealed) return Promise.reject(error('A119_OBSERVER_CALL_ORDER'));
    setupStarted = true;
    setup = bounded((async () => {
    if (signal?.aborted) { cancelled = true; throw error('A119_OBSERVER_CANCELLED'); }
    listen(page, 'request', safeEvent(onRequest, () => captureFailure('A119_OBSERVER_REQUEST_SHAPE')));
    listen(page, 'requestfailed', request => onTerminal(pageState, 'FAILED', request));
    listen(page, 'requestfinished', request => onTerminal(pageState, 'FINISHED', request));
    listen(context, 'requestfailed', request => onTerminal(contextState, 'FAILED', request));
    listen(context, 'requestfinished', request => onTerminal(contextState, 'FINISHED', request));
    acquirePending = true;
    acquire = Promise.resolve().then(() => context.newCDPSession(page)).finally(() => { acquirePending = false; });
    session = await acquire;
    if (!session || typeof session.send !== 'function' || typeof session.detach !== 'function'
        || typeof session.on !== 'function' || typeof session.off !== 'function') throw error('A119_OBSERVER_SETUP');
    if (closing) { await closeSession(); throw error('A119_OBSERVER_CLOSED_BEFORE_READY'); }
    listen(session, 'Network.requestWillBeSent', safeEvent(onCdpRequest, () => cdpFailure('A119_OBSERVER_CDP_SHAPE')));
    listen(session, 'Network.loadingFailed', safeEvent(event => onCdpTerminal('FAILED', event), () => cdpFailure('A119_OBSERVER_CDP_SHAPE')));
    listen(session, 'Network.loadingFinished', safeEvent(event => onCdpTerminal('FINISHED', event), () => cdpFailure('A119_OBSERVER_CDP_SHAPE')));
    listen(session, 'close', () => {
      if (!closing) cdpFailure('A119_OBSERVER_EARLY_DETACH');
    });
    enableAttempted = true;
    await session.send('Network.enable');
    if (closing || cancelled) throw error('A119_OBSERVER_CLOSED_BEFORE_READY');
    const tree = await session.send('Page.getFrameTree');
    const frame = field(field(tree, 'frameTree'), 'frame');
    frameId = field(frame, 'id'); loaderId = field(frame, 'loaderId');
    if (!id(frameId) || !id(loaderId) || page.context() !== context || page.mainFrame() !== mainFrame)
      throw error('A119_OBSERVER_SETUP');
    if (closing || cancelled) throw error('A119_OBSERVER_CLOSED_BEFORE_READY');
    deadline = performance.now() + WINDOW_MS;
    ready = true;
    windowTimer = setTimeout(() => { windowExpired = true; }, WINDOW_MS);
    windowTimer?.unref?.();
    return Object.freeze({ ready: true });
    })(), 5000, 'A119_OBSERVER_SETUP_TIMEOUT').catch(() => {
    setupFailed = true; note(cancelled ? 'A119_OBSERVER_CANCELLED' : 'A119_OBSERVER_SETUP');
    throw error(failureCode);
  }).finally(() => {
    setupSettled = true;
    if (setupFailed) queueMicrotask(() => { void close().catch(() => {}); });
  });
    setup.catch(() => {});
    return setup;
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();

  function close() {
    if (closePromise) return closePromise;
    closing = true; sealBeforeCleanup(); removeListeners();
    signal?.removeEventListener('abort', onAbort);
    closePromise = (async () => {
      try {
        await bounded((async () => {
          if (acquire) try { await acquire; } catch { /* no session allocated */ }
          if (session) await closeSession();
          if (setup) await setup.catch(() => {});
          else setupSettled = true;
          removeListeners();
        })(), CLOSE_MS, 'A119_OBSERVER_CLOSE_TIMEOUT');
      } catch { closeFailed = true; closeFailureCode = 'A119_OBSERVER_CLOSE_TIMEOUT'; }
      if (closeFailed || !listenersRemoved || !setupSettled || acquirePending || (session && !detached))
        throw error(closeFailureCode === 'NONE' ? 'A119_OBSERVER_CLOSE_UNPROVEN' : closeFailureCode);
      return Object.freeze({ closed: true, cdpClosed: true, listenersRemoved: true });
    })();
    return closePromise;
  }
  function snapshot() {
    const common = ready && !setupFailed && !captureFailed && !!original && !cancelled;
    const project = group => Object.freeze({ ...group, proven: common && !group.failed && group.terminal !== 'NONE' });
    return Object.freeze({
      schemaVersion: VERSION, ready, switchStarted, sealed, cancelled,
      failed: cancelled || setupFailed || captureFailed || pageState.failed || contextState.failed || cdpState.failed || closeFailed,
      failureCode: failureCode === 'NONE' ? closeFailureCode : failureCode, setupFailed, captureFailed, windowExpired,
      originalCaptured: !!original, originalResourceType: resourceType,
      page: project(pageState), context: project(contextState),
      cdp: Object.freeze({ ...cdpState, candidateProven: common && !cdpState.failed
        && cdpState.typeMatched && cdpState.frameLoaderMatched && cdpState.candidateTerminal !== 'NONE' }),
      cleanupEventsIgnored, eventsAfterWindowIgnored, beforeReadyIgnored, postSwitchRequestIgnored,
      cdpClosed: (!setupStarted || setupSettled) && !acquirePending && (!session || detached), listenersRemoved
    });
  }
  return Object.freeze({
    ready: startSetup,
    markSwitchStarted() {
      if (!ready || sealed || closing || switchStarted || cancelled) throw error('A119_OBSERVER_CALL_ORDER');
      switchStarted = true;
      if (!original) captureFailure('A119_OBSERVER_CAPTURE_MISSING');
      if (!candidate || !cdpState.typeMatched || !cdpState.frameLoaderMatched)
        cdpFailure('A119_OBSERVER_CDP_AMBIGUOUS');
      if (performance.now() >= deadline) windowExpired = true;
      return Object.freeze({ switchStarted: true });
    },
    sealBeforeCleanup, close, snapshot
  });
}

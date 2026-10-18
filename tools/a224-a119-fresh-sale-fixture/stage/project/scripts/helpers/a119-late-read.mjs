function check(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }
function signal() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

// A119 only: one ordinary list GET, never a password request or request body.
export async function prepareA119LateRead(page, { deadlineMs = 15000, expectedBillNumbers } = {}) {
  check(Array.isArray(expectedBillNumbers)&&expectedBillNumbers.length===1&&typeof expectedBillNumbers[0]==='string','A119_OWNED_OLD_BILL_REQUIRED');
  const ready = signal(), release = signal(), terminal = signal(), deadline = signal();
  let request, upstream, body, rows, failure, expired, activeTask;
  let closed = false, switched = false, releasedAfterSwitch = false, taskDrained = false;
  const timer = setTimeout(() => {
    expired = Object.assign(new Error('A119_LATE_READ_TIMEOUT'), { code: 'A119_LATE_READ_TIMEOUT' });
    release.resolve(); ready.resolve(); deadline.resolve({ error: expired });
  }, deadlineMs);
  const bounded = async promise => {
    if (expired) throw expired;
    const value = await Promise.race([Promise.resolve(promise).then(value => ({ value }), error => ({ error })), deadline.promise]);
    if (expired || value.error) throw expired ?? value.error;
    return value.value;
  };
  const failed = observed => {
    if (observed === request) terminal.resolve({ kind: 'failed', duringSwitch: switched, errorText: observed.failure()?.errorText });
  };
  const finished = observed => { if (observed === request) terminal.resolve({ kind: 'finished' }); };
  page.on('requestfailed', failed); page.on('requestfinished', finished);
  const handler = route => {
    if (closed) return route.fallback();
    activeTask = Promise.resolve().then(async () => {
      try {
        request = route.request();
        check(request.method() === 'GET', 'A119_LATE_READ_NOT_GET');
        upstream = await route.fetch({ timeout: 10000, maxRedirects: 0 });
        body = await upstream.text();
        const data = JSON.parse(body);
        check(upstream.status() === 200 && Array.isArray(data.rows), 'A119_LATE_READ_UPSTREAM_INVALID');
        rows = data.rows;
        check(rows.length===1&&rows[0].billNo===expectedBillNumbers[0],'A119_LATE_READ_NOT_FROM_OWNED_CREATE');
        ready.resolve();
        await release.promise;
        await route.fulfill({ response: upstream, body });
      } catch (error) {
        failure = error; ready.resolve();
        try { await route.abort(); } catch { /* exact terminal event decides cancellation */ }
      }
    }).finally(() => { taskDrained = true; });
    return activeTask;
  };
  try {
    await bounded(page.route(url => url.pathname === '/api/lists/sales-order-form-list'
      && url.searchParams.get('view') === 'header', handler, { times: 1 }));
  } catch (error) {
    closed = true; clearTimeout(timer); page.off('requestfailed', failed); page.off('requestfinished', finished); throw error;
  }
  let outcome;
  return {
    async ready() { check(!closed, 'A119_LATE_READ_CLOSED'); await bounded(ready.promise); if (failure) throw failure; check(upstream, 'A119_LATE_READ_NOT_CAPTURED'); },
    markSwitchStarted() { check(!closed, 'A119_LATE_READ_CLOSED'); switched = true; },
    oldBillNumbers() { return (rows ?? []).map(row => row.billNo).filter(value => typeof value === 'string' && value.length > 0); },
    async releaseAfterSwitch() {
      check(!closed, 'A119_LATE_READ_CLOSED'); check(switched && activeTask, 'A119_LATE_READ_SWITCH_ORDER_INVALID');
      releasedAfterSwitch = true; release.resolve();
      const [, end] = await bounded(Promise.all([activeTask, terminal.promise]));
      const cancelled = end.kind === 'failed' && end.duringSwitch && end.errorText === 'net::ERR_ABORTED';
      if (failure && !cancelled) throw failure;
      check(cancelled || end.kind === 'finished', 'A119_LATE_READ_TERMINAL_INVALID');
      check(releasedAfterSwitch && upstream && rows, 'A119_LATE_READ_INCOMPLETE');
      const observable = rows.some(row => typeof row.billNo === 'string' && row.billNo.length > 0);
      outcome = { status: observable ? 'OBSERVED' : 'INCONCLUSIVE', transport: cancelled ? 'cancelled-on-account-switch' : 'transport-finished', oldBillCount: this.oldBillNumbers().length, frontendConsumptionProven: false, leakOracle: observable ? 'TARGET_LIST_REQUIRED' : null };
      clearTimeout(timer);
      return outcome;
    },
    outcome() { check(outcome, 'A119_LATE_READ_NO_OUTCOME'); return { ...outcome }; },
    async close() {
      closed = true; release.resolve(); ready.resolve();
      deadline.resolve({ error: Object.assign(new Error('A119_LATE_READ_CLOSED'), { code: 'A119_LATE_READ_CLOSED' }) });
      let closeTimer;
      try {
        if (activeTask && !taskDrained) {
          await Promise.race([activeTask, new Promise((_, reject) => {
            closeTimer = setTimeout(() => reject(Object.assign(new Error('A119_LATE_HANDLER_NOT_DRAINED'), { code: 'A119_LATE_HANDLER_NOT_DRAINED' })), deadlineMs);
          })]);
        }
      }
      finally { clearTimeout(closeTimer); clearTimeout(timer); page.off('requestfailed', failed); page.off('requestfinished', finished); }
    }
  };
}

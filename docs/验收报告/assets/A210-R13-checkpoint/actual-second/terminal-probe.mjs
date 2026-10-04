// Standalone synthetic localhost diagnostic. Does not import ERP entrypoints.
// Prepared only; execution belongs to the root-owned diagnostic stage.
import http from 'node:http';
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
const require = createRequire('/Users/linzhenyue/Projects/JDY 推理补完/package.json');
const { chromium } = require('playwright');
const playwrightVersion = require('playwright-core/package.json').version;
const outputPath = '/tmp/a210-r13-terminal-probe.json';
const body = JSON.stringify({ ok: true });
const report = { mode: 'synthetic-localhost-terminal-probe', erpAccessed: false, playwrightVersion,
  startedAt: new Date().toISOString(), bodyBytes: Buffer.byteLength(body), observationBudgetMs: 4000, cases: [] };
let active = null, browser = null, origin = '';
const stamp = () => Date.now() - active.started;
const server = http.createServer((request, response) => {
  const endpoint = new URL(request.url, origin || 'http://127.0.0.1').pathname;
  if (!endpoint.startsWith('/api/')) {
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Synthetic terminal probe</title><body>ready</body>'); return;
  }
  const owner = active;
  const event = (name, more = {}) => owner.serverEvents.push({ event: name, path: endpoint, method: request.method,
    elapsedMs: Date.now() - owner.started, ...more });
  event('request');
  request.on('aborted', () => event('request-aborted'));
  response.on('finish', () => event('response-finish', { writableFinished: response.writableFinished }));
  response.on('close', () => event('response-close', { writableFinished: response.writableFinished }));
  request.resume(); request.on('end', () => {
    event('request-end');
    // The late GET is always a fully consumed JSON control, matching the UI flow.
    const shape = request.method === 'GET' ? 'json11' : owner.shape;
    response.statusCode = shape === '204' ? 204 : 200;
    if (shape !== '204') response.setHeader('Content-Type', 'application/json');
    if (shape === 'json11') { response.setHeader('Content-Length', Buffer.byteLength(body)); response.end(body); }
    else if (shape === 'cl0') { response.setHeader('Content-Length', '0'); response.end(); }
    else if (shape === 'chunk-empty') {
      response.setHeader('Transfer-Encoding', 'chunked'); response.flushHeaders(); response.end();
    } else response.end();
    event('response-end-called', { shape, status: response.statusCode });
  });
});
const safeHeaders = headers => Object.fromEntries(Object.entries(headers)
  .filter(([key]) => ['content-length', 'transfer-encoding', 'content-type', 'content-encoding', 'connection'].includes(key.toLowerCase()))
  .map(([key, value]) => [key.toLowerCase(), String(value)]));
function snapshotRows(rows) {
  return [...rows.values()].map(({ id, path, method, responseSeen, status, terminal, bodyState, bodyBytes }) =>
    ({ id, path, method, responseSeen, status, terminal, bodyState, bodyBytes }));
}
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`; report.origin = origin;
  browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  for (const shape of ['json11', 'cl0', 'chunk-empty', '204']) {
    for (const observer of ['eager-body', 'body-after-terminal']) {
      active = { shape, observer, started: Date.now(), serverEvents: [], playwrightEvents: [], cdpEvents: [] };
      const item = active, rows = new Map(), cdpRequests = new Map(), context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage(), cdp = await context.newCDPSession(page);
      const record = (event, request, more = {}) => item.playwrightEvents.push({ event, path: new URL(request.url()).pathname,
        method: request.method(), elapsedMs: stamp(), ...more });
      const relevant = request => { const url = new URL(request.url()); return url.origin === origin && url.pathname.startsWith('/api/'); };
      const resolveIfComplete = row => { if (row.terminal && ['complete', 'failed'].includes(row.bodyState)) row.resolve(); };
      const readBody = row => {
        if (row.bodyState !== 'pending' || !row.response) return;
        row.bodyState = 'reading'; record('body-start', row.request);
        row.response.text().then(text => {
          row.bodyState = 'complete'; row.bodyBytes = Buffer.byteLength(text);
          record('body-complete', row.request, { bytes: row.bodyBytes }); resolveIfComplete(row);
        }, error => {
          row.bodyState = 'failed'; record('body-failed', row.request, { errorName: error.name }); resolveIfComplete(row);
        });
      };
      context.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== origin) { item.unexpectedOrigin = true; return; }
        if (!relevant(request)) return;
        let resolve; const done = new Promise(complete => { resolve = complete; });
        rows.set(request, { id: rows.size + 1, request, path: url.pathname, method: request.method(), responseSeen: false,
          status: null, terminal: null, bodyState: 'pending', bodyBytes: null, done, resolve });
        record('request', request);
      });
      context.on('response', response => {
        const row = rows.get(response.request()); if (!row) return;
        row.response = response; row.responseSeen = true; row.status = response.status();
        record('response', row.request, { status: row.status, headers: safeHeaders(response.headers()) });
        if (observer === 'eager-body') readBody(row);
      });
      context.on('requestfinished', request => {
        const row = rows.get(request); if (!row) return;
        row.terminal = 'finished'; record('finished', request);
        if (observer === 'body-after-terminal') readBody(row);
        resolveIfComplete(row);
      });
      context.on('requestfailed', request => {
        const row = rows.get(request); if (!row) return;
        row.terminal = 'failed'; record('failed', request);
        if (row.bodyState === 'pending') row.bodyState = 'failed'; resolveIfComplete(row);
      });
      cdp.on('Network.requestWillBeSent', value => {
        const url = new URL(value.request.url);
        if (url.origin !== origin || !url.pathname.startsWith('/api/')) return;
        const info = { path: url.pathname, method: value.request.method }; cdpRequests.set(value.requestId, info);
        item.cdpEvents.push({ event: 'requestWillBeSent', requestId: value.requestId, ...info, elapsedMs: stamp() });
      });
      for (const name of ['responseReceived', 'loadingFinished', 'loadingFailed']) cdp.on(`Network.${name}`, value => {
        const info = cdpRequests.get(value.requestId); if (!info) return;
        item.cdpEvents.push({ event: name, requestId: value.requestId, ...info, elapsedMs: stamp(),
          ...(value.response ? { status: value.response.status, protocol: value.response.protocol, headers: safeHeaders(value.response.headers),
            fromServiceWorker: Boolean(value.response.fromServiceWorker), fromDiskCache: Boolean(value.response.fromDiskCache) } : {}),
          ...(name === 'loadingFinished' ? { encodedDataLength: value.encodedDataLength } : {}),
          ...(name === 'loadingFailed' ? { canceled: Boolean(value.canceled), errorText: value.errorText } : {}) });
      });
      await cdp.send('Network.enable');
      let timer;
      try {
        await page.goto(origin);
        const deadline = Date.now() + report.observationBudgetMs;
        const uiOperation = page.evaluate(async () => {
          const phases = [], start = performance.now();
          const phase = (event, status) => phases.push({ event, status, elapsedMs: Math.round(performance.now() - start) });
          const change = await fetch('/api/system/password', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ synthetic: true }) });
          phase('change-headers', change.status); if (!change.ok) throw new Error('synthetic password headers rejected');
          const logout = await fetch('/api/system/logout', { method: 'POST' });
          phase('logout-headers', logout.status); if (!logout.ok) throw new Error('synthetic logout headers rejected');
          document.body.textContent = 'Password changed; synthetic login page';
          const choices = await fetch('/api/system/account-sets'); await choices.json(); phase('late-get-body', choices.status);
          // Deliberately do not consume change or logout bodies, as in the ERP UI.
          return { phases, pageChanged: true };
        });
        item.ui = await Promise.race([uiOperation, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('synthetic UI headers timeout')), report.observationBudgetMs);
        })]);
        clearTimeout(timer);
        item.completedBeforeClose = await Promise.race([Promise.all([...rows.values()].map(row => row.done)).then(() => true),
          new Promise(resolve => { timer = setTimeout(() => resolve(false), Math.max(1, deadline - Date.now())); })]);
        item.beforeClose = snapshotRows(rows);
      } catch (error) { item.failure = { name: error.name }; item.completedBeforeClose = false; item.beforeClose = snapshotRows(rows); }
      finally {
        clearTimeout(timer); item.closeStartedMs = stamp(); await context.close();
        await Promise.resolve(); item.afterClose = snapshotRows(rows); item.finishedMs = stamp();
      }
      report.cases.push(item);
    }
  }
} catch (error) { report.failure = { name: error.name }; process.exitCode = 1; }
finally {
  if (browser) await browser.close();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
report.finishedAt = new Date().toISOString();
report.allRequestsCompletedBeforeClose = report.cases.length === 8 && report.cases.every(item => item.completedBeforeClose && !item.unexpectedOrigin);
await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ outputPath, erpAccessed: false, cases: report.cases.map(({ shape, observer, completedBeforeClose }) => ({ shape, observer, completedBeforeClose })) }, null, 2));

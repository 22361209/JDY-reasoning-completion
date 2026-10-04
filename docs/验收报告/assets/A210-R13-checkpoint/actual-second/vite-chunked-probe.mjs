// Standalone synthetic localhost diagnostic. Does not import ERP entrypoints.
// Prepared only; execution belongs to the root-owned diagnostic stage.
import http from 'node:http';
import { createRequire } from 'node:module';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const require = createRequire('/Users/linzhenyue/Projects/JDY 推理补完/package.json');
const { chromium } = require('playwright');
const frontendRequire = createRequire('/Users/linzhenyue/Projects/JDY 推理补完/frontend/package.json');
const { createServer } = await import(pathToFileURL(frontendRequire.resolve('vite')).href);
const viteVersion = frontendRequire('vite/package.json').version;
const playwrightVersion = require('playwright-core/package.json').version;
const outputPath = '/tmp/a210-r13-vite-chunked-probe.json';
const body = JSON.stringify({ ok: true });
const report = { mode: 'synthetic-localhost-vite-chunked-probe', erpAccessed: false, playwrightVersion, viteVersion,
  startedAt: new Date().toISOString(), bodyBytes: Buffer.byteLength(body), observationBudgetMs: 4000, cases: [] };
let active = null, browser = null, origin = '', backendOrigin = '', vite = null, appServer = null, temporaryRoot = null;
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
    const shape = 'chunked-json11';
    response.statusCode = 200; response.setHeader('Content-Type', 'application/json');
    response.setHeader('Transfer-Encoding', 'chunked');
    response.flushHeaders(); response.end(body);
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
  backendOrigin = `http://127.0.0.1:${server.address().port}`;
  temporaryRoot = await mkdtemp('/tmp/a210-r13-vite-chunked-probe-');
  // middlewareMode plus ws:false avoids Vite's default5173/24678 listeners.
  // Only the two explicit Node listen(0,127.0.0.1) calls allocate ports.
  vite = await createServer({ root: temporaryRoot, cacheDir: path.join(temporaryRoot, 'cache'),
    configFile: false, envFile: false, publicDir: false, appType: 'custom', logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, entries: [] },
    server: { middlewareMode: true, host: '127.0.0.1', ws: false, hmr: false, watch: null,
      proxy: { '/api': backendOrigin } } });
  appServer = http.createServer((request, response) => {
    const endpoint = new URL(request.url, origin || 'http://127.0.0.1').pathname;
    if (endpoint.startsWith('/api/')) {
      vite.middlewares(request, response, () => { response.statusCode = 404; response.end(); }); return;
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Synthetic Vite terminal probe</title><body>ready</body>');
  });
  await new Promise(resolve => appServer.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${appServer.address().port}`;
  report.origin = origin; report.backendOrigin = backendOrigin;
  report.isolation = { configFileDisabled: true, envFileDisabled: true, middlewareOnly: true,
    websocketDisabled: true, watcherDisabled: true, temporaryRoot, fixedERPPortsUsed: false };
  for (const address of [server.address(), appServer.address()]) {
    if ([8080, 5173, 24678].includes(address.port)) throw new Error('unexpected reserved probe port');
  }
  browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  for (const consumption of ['unconsumed', 'consumed']) {
      const observer = 'body-after-terminal';
      active = { shape: 'chunked-json11', observer, consumption, started: Date.now(), serverEvents: [], playwrightEvents: [], cdpEvents: [] };
      const item = active, rows = new Map(), cdpRequests = new Map(), context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const stamp = () => Date.now() - item.started;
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
        const uiOperation = page.evaluate(async consumption => {
          const phases = [], start = performance.now();
          const phase = (event, status) => phases.push({ event, status, elapsedMs: Math.round(performance.now() - start) });
          const change = await fetch('/api/system/password', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ synthetic: true }) });
          phase('change-headers', change.status); if (!change.ok) throw new Error('synthetic password headers rejected');
          if (consumption === 'consumed') { await change.text(); phase('change-app-body', change.status); }
          const logout = await fetch('/api/system/logout', { method: 'POST' });
          phase('logout-headers', logout.status); if (!logout.ok) throw new Error('synthetic logout headers rejected');
          if (consumption === 'consumed') { await logout.text(); phase('logout-app-body', logout.status); }
          document.body.textContent = 'Password changed; synthetic login page';
          const choices = await fetch('/api/system/account-sets'); await choices.json(); phase('late-get-body', choices.status);
          // Only the consumed control reads these two bodies in page JavaScript.
          return { phases, pageChanged: true };
        }, consumption);
        item.ui = await Promise.race([uiOperation, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('synthetic UI headers timeout')), report.observationBudgetMs);
        })]);
        clearTimeout(timer);
        item.settledBeforeClose = await Promise.race([Promise.all([...rows.values()].map(row => row.done)).then(() => true),
          new Promise(resolve => { timer = setTimeout(() => resolve(false), Math.max(1, deadline - Date.now())); })]);
        item.beforeClose = snapshotRows(rows);
        item.completedBeforeClose = item.settledBeforeClose && item.beforeClose.length === 3
          && item.beforeClose.every(row => row.status === 200 && row.terminal === 'finished' && row.bodyState === 'complete' && row.bodyBytes === 11);
      } catch (error) { item.failure = { name: error.name }; item.completedBeforeClose = false; item.beforeClose = snapshotRows(rows); }
      finally {
        clearTimeout(timer); item.closeStartedMs = stamp(); await context.close();
        await Promise.resolve(); item.afterClose = snapshotRows(rows); item.finishedMs = stamp();
      }
      report.cases.push(item);
  }
} catch (error) { report.failure = { name: error.name }; process.exitCode = 1; }
finally {
  if (browser) await browser.close();
  if (appServer) { appServer.closeAllConnections(); await new Promise(resolve => appServer.close(resolve)); }
  if (vite) await vite.close();
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
}
report.finishedAt = new Date().toISOString();
report.allRequestsCompletedBeforeClose = report.cases.length === 2 && report.cases.every(item => item.completedBeforeClose && !item.unexpectedOrigin);
await writeFile(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ outputPath, erpAccessed: false, cases: report.cases.map(({ shape, consumption, completedBeforeClose }) => ({ shape, consumption, completedBeforeClose })) }, null, 2));

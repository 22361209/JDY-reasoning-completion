import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const root = '/Users/linzhenyue/Projects/JDY 推理补完';
const out = '/tmp/a219-r1-render';
const require = createRequire(path.join(root, 'frontend/package.json'));
const ts = require('typescript');
const { parse } = require('@vue/compiler-sfc');
const { chromium } = require('playwright');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const save = (name, value) => fs.writeFileSync(path.join(out, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
const result = { task: 'A219-R1', startedAt: new Date().toISOString(), status: 'RUNNING',
  scope: 'One real-function source-window render with explicitly synthetic data; not complete Vue routing or ERP business acceptance',
  assertions: [], network: { browserContextOffline: true, allRequestsAbortedIfAttempted: true, attemptedRequests: [], interceptedRequestCount: 0, webSockets: [] },
  cleanup: { pagesClosed: false, contextsClosed: false, browserDisconnected: false, ownedPidsGone: false },
  source: {}, files: [], errors: [], warnings: [] };
const checks = (name, actual, expected) => {
  const record = { name, passed: false, actual, expected }; result.assertions.push(record);
  assert.deepEqual(actual, expected, name); record.passed = true;
};
let browser, context, sourcePage, popup;
let trackedPages = [];
let ownedPids = [];
let sourceBytes;
const sourceFile = path.join(root, 'frontend/src/app/App.vue');
const isAlive = pid => { try { process.kill(pid, 0); return true; } catch(error) { if (error.code === 'ESRCH') return false; throw error; } };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function descendants(browserPid) {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n')
    .map(line => line.trim().split(/\s+/).map(Number)).filter(row => row.length === 2 && row.every(Number.isInteger));
  const found = new Set([browserPid]); let changed = true;
  while(changed) { changed = false; for(const [pid, ppid] of rows) if(found.has(ppid) && !found.has(pid)) { found.add(pid); changed = true; } }
  return [...found].sort((a,b) => a-b);
}
try {
  sourceBytes = fs.readFileSync(sourceFile);
  const sfc = parse(sourceBytes.toString('utf8'), { filename: sourceFile });
  checks('Vue SFC parse errors absent', sfc.errors.length, 0);
  assert(sfc.descriptor.scriptSetup && sfc.descriptor.scriptSetup.lang === 'ts');
  const script = sfc.descriptor.scriptSetup;
  const ast = ts.createSourceFile('App.script-setup.ts', script.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  checks('TypeScript source parse errors absent', ast.parseDiagnostics.length, 0);
  const names = ['sourceTraceTitle', 'escapeTraceHtml', 'openSourceTraceWindow'];
  const extraction = names.map(name => {
    const matches = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    checks(`Exactly one original declaration: ${name}`, matches.length, 1);
    const node = matches[0]; const start = node.getStart(ast); const end = node.end;
    const text = script.content.slice(start, end);
    const fullStart = script.loc.start.offset + start;
    checks(`Exact App.vue byte text slice: ${name}`, sourceBytes.toString('utf8').slice(fullStart, script.loc.start.offset + end), text);
    return { name, originalText: text, sha256: hash(text), scriptStart: start, scriptEnd: end,
      sourceLine: sourceBytes.toString('utf8').slice(0, fullStart).split('\n').length };
  });
  const raw = extraction.map(entry => entry.originalText).join('\n\n') + '\n';
  const compiled = ts.transpileModule(raw, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, newLine: ts.NewLineKind.LineFeed, removeComments: false }, reportDiagnostics: true });
  checks('TypeScript extraction transpile errors absent', (compiled.diagnostics || []).filter(item => item.category === ts.DiagnosticCategory.Error).length, 0);
  result.source = { path: 'frontend/src/app/App.vue', sourceSha256: hash(sourceBytes), scriptSetupSha256: hash(script.content),
    extractionSha256: hash(raw), transpiledSha256: hash(compiled.outputText),
    functions: extraction.map(({ originalText, ...entry }) => entry),
    toolVersions: { node: process.version, typescript: ts.version, vueCompilerSfc: require('@vue/compiler-sfc/package.json').version, playwright: require('playwright/package.json').version } };
  save('extracted-functions.ts', raw); save('extracted-functions.js', compiled.outputText); save('source-extraction.json', result.source);
  const fixture = {
    provenance: 'EXPLICIT_SYNTHETIC_RENDER_SAMPLE_NO_ERP_DATA', type: 'purchaseIn', sourceLineNo: 7,
    detail: { document: { billNo: 'DEMO-A219-R1-IN-0001', billDate: '2026-10-05', status: 'AUDITED', department: '自造样例采购部', supplier: '自造供应商（仅渲染核查）' },
      lines: [
        { lineNo: 1, productCode: 'DEMO-PART-01', productName: '自造物料一', qty: '2.0000', remainingQty: '1.0000', lineRemark: '自造样例：非追踪行' },
        { lineNo: 7, productCode: 'DEMO-PART-07', productName: '自造物料 <A&B>', qty: '10.5000', remainingQty: '0.5000', lineRemark: '自造样例：当前来源行，仅检查展示' },
        { lineNo: 9, productCode: 'DEMO-PART-09', productName: '自造物料九', qty: '3.2500', remainingQty: '3.2500', lineRemark: '自造样例：非追踪行' },
      ] },
  };
  save('synthetic-fixture.json', fixture);
  browser = await chromium.launch({ headless: true, args: ['--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--disable-sync', '--no-first-run', '--no-default-browser-check'] });
  browser.on('disconnected', () => { result.cleanup.browserDisconnected = true; });
  result.browserVersion = browser.version();
  const cdp = await browser.newBrowserCDPSession();
  const info = await cdp.send('SystemInfo.getProcessInfo');
  const browserPid = info.processInfo.find(item => item.type === 'browser')?.id;
  checks('Own browser PID available', Number.isInteger(browserPid) && browserPid > 0, true);
  result.browserPid = browserPid;
  await cdp.detach();
  context = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await context.route('**/*', async route => { result.network.interceptedRequestCount += 1; await route.abort('blockedbyclient'); });
  context.on('request', request => result.network.attemptedRequests.push({ method: request.method(), url: request.url() }));
  context.on('page', page => {
    trackedPages.push(page);
    page.on('websocket', socket => result.network.webSockets.push(socket.url()));
    page.on('pageerror', error => result.errors.push(String(error.message)));
  });
  checks('Fresh isolated browser context has no cookies', (await context.cookies()).length, 0);
  sourcePage = await context.newPage();
  checks('Source page stays on in-memory about:blank', sourcePage.url(), 'about:blank');
  await sourcePage.addScriptTag({ content: compiled.outputText });
  const titles = await sourcePage.evaluate(() => Object.fromEntries(['purchaseIn','salesQuote','purchaseOrder','deliveryNotice','salesOrder'].map(type => [type, sourceTraceTitle(type)])));
  checks('Real sourceTraceTitle purchaseIn mapping', titles.purchaseIn, '采购入库单');
  checks('Existing title mappings unchanged', { salesQuote: titles.salesQuote, purchaseOrder: titles.purchaseOrder, deliveryNotice: titles.deliveryNotice, salesOrder: titles.salesOrder },
    { salesQuote: '销售报价单', purchaseOrder: '采购订单', deliveryNotice: '发货通知单', salesOrder: '销售订单' });
  const popupEvent = context.waitForEvent('page', { timeout: 10000 });
  await sourcePage.evaluate(({ type, detail, sourceLineNo }) => openSourceTraceWindow(type, detail, sourceLineNo), fixture);
  popup = await popupEvent;
  await popup.waitForLoadState('domcontentloaded');
  checks('Original function opens one actual new page', context.pages().length, 2);
  checks('Source window remains local about:blank', popup.url(), 'about:blank');
  const html = await popup.content(); save('source-window.html', html);
  const expectedTitle = '采购入库单 DEMO-A219-R1-IN-0001';
  checks('Window document title is purchase receipt plus sample number', await popup.title(), expectedTitle);
  checks('One h1', await popup.locator('h1').count(), 1);
  checks('h1 is purchase receipt plus sample number', await popup.locator('h1').innerText(), expectedTitle);
  checks('All three synthetic lines rendered', await popup.locator('tbody tr').count(), 3);
  checks('Exactly one active source line', await popup.locator('tbody tr.active').count(), 1);
  const activeCells = await popup.locator('tbody tr.active td').allTextContents();
  checks('Active row preserves source line/product/name/quantity', activeCells, ['7','DEMO-PART-07','自造物料 <A&B>','10.5000','0.5000','自造样例：当前来源行，仅检查展示']);
  checks('Only the requested original line is active', await popup.locator('tbody tr').evaluateAll(rows => rows.map(row => ({ lineNo: row.cells[0].textContent, active: row.classList.contains('active') }))),
    [{lineNo:'1',active:false},{lineNo:'7',active:true},{lineNo:'9',active:false}]);
  checks('Original escape function preserved literal product text', await popup.locator('tbody tr.active td').nth(2).innerHTML(), '自造物料 &lt;A&amp;B&gt;');
  const appearance = await popup.locator('tbody tr.active').evaluate(row => { const style = getComputedStyle(row); return { background: style.backgroundColor, outline: style.outlineWidth + ' ' + style.outlineStyle + ' ' + style.outlineColor }; });
  checks('Active row visible background', appearance.background, 'rgb(255, 247, 237)');
  checks('Active row visible outline', appearance.outline, '2px solid rgb(249, 115, 22)');
  checks('No rendered external resource elements', await popup.locator('img[src],script[src],link[href],iframe[src],audio[src],video[src],source[src]').count(), 0);
  await popup.screenshot({ path: path.join(out,'purchase-in-source-window.png'), fullPage: true, animations: 'disabled' });
  const screenshot = fs.readFileSync(path.join(out,'purchase-in-source-window.png'));
  checks('Screenshot has PNG signature', screenshot.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  result.screenshot = { path:'purchase-in-source-window.png',sha256:hash(screenshot),width:screenshot.readUInt32BE(16),height:screenshot.readUInt32BE(20),fullPage:true };
  checks('Full PNG viewport width', result.screenshot.width, 1440);
  checks('Fresh context retains zero cookies', (await context.cookies()).length, 0);
  checks('Actual browser HTTP request attempts', result.network.attemptedRequests.length, 0);
  checks('No network routes needed aborting', result.network.interceptedRequestCount, 0);
  checks('Actual browser websocket requests', result.network.webSockets.length, 0);
  checks('No page execution errors', result.errors.length, 0);
  ownedPids = descendants(browserPid); result.ownedPidsBeforeClose = ownedPids;
  let sockets = '';
  try { sockets = execFileSync('/usr/sbin/lsof', ['-nP','-a','-p',ownedPids.join(','),'-i'], { encoding:'utf8', stdio:['ignore','pipe','pipe'] }); }
  catch(error) { if(error.status !== 1) throw error; sockets = String(error.stdout || ''); }
  result.network.openNetworkSocketRowsBeforeClose = sockets.trim() ? sockets.trim().split('\n').length - 1 : 0;
  checks('Owned browser process network socket snapshot', result.network.openNetworkSocketRowsBeforeClose, 0);
  result.status = 'PASS';
} catch(error) {
  result.status = 'FAIL'; result.failure = { name:error.name,message:error.message,stack:error.stack };
} finally {
  const cleanupErrors = [];
  if(context) {
    for(const page of context.pages()) {
      try { await page.close({runBeforeUnload:false}); } catch(error) { cleanupErrors.push('page: '+error.message); }
    }
    result.cleanup.pagesClosed = trackedPages.every(page => page.isClosed());
    try { await context.close(); result.cleanup.contextsClosed = browser.contexts().length === 0; } catch(error) { cleanupErrors.push('context: '+error.message); }
  }
  if(browser) {
    if(!ownedPids.length && result.browserPid) ownedPids = descendants(result.browserPid);
    try { await browser.close(); } catch(error) { cleanupErrors.push('browser: '+error.message); }
    result.cleanup.browserDisconnected = !browser.isConnected() && result.cleanup.browserDisconnected;
  }
  let remaining = ownedPids.filter(isAlive);
  for(let attempt=0; remaining.length && attempt<50; attempt++) { await delay(100); remaining=ownedPids.filter(isAlive); }
  result.cleanup.ownedPidsGone = ownedPids.length > 0 && remaining.length === 0;
  result.cleanup.remainingOwnedPids = remaining;
  result.cleanup.pageCountClosed = trackedPages.filter(page => page.isClosed()).length;
  result.cleanup.errors = cleanupErrors;
  result.source.afterSha256 = hash(fs.readFileSync(sourceFile));
  result.source.unchangedDuringRun = result.source.afterSha256 === result.source.sourceSha256;
  const closeChecks = [ ['All own pages closed',result.cleanup.pagesClosed,true], ['All own contexts closed',result.cleanup.contextsClosed,true], ['Own browser disconnected',result.cleanup.browserDisconnected,true], ['All owned browser PIDs read back ended',result.cleanup.ownedPidsGone,true], ['Cleanup completed without errors',cleanupErrors.length,0], ['App.vue unchanged through test and cleanup',result.source.unchangedDuringRun,true] ];
  for(const [name,actual,expected] of closeChecks) { try { checks(name,actual,expected); } catch { result.status='FAIL'; } }
  result.finishedAt = new Date().toISOString(); result.elapsedMs = Date.parse(result.finishedAt) - Date.parse(result.startedAt);
  result.assertionsPassed=result.assertions.filter(entry=>entry.passed).length; result.assertionCount=result.assertions.length;
  result.files = fs.readdirSync(out).filter(name=>name!=='run.log').sort().map(name=>({path:name,sha256:hash(fs.readFileSync(path.join(out,name))),bytes:fs.statSync(path.join(out,name)).size}));
  save('result.json',result);
  console.log(JSON.stringify({status:result.status,assertions:`${result.assertionsPassed}/${result.assertionCount}`,networkRequests:result.network.attemptedRequests.length,cleanup:result.cleanup,sourceSha256:result.source.sourceSha256,screenshot:result.screenshot,elapsedMs:result.elapsedMs},null,2));
  if(result.failure)console.error(result.failure.stack);
  process.exitCode=result.status==='PASS'?0:1;
}

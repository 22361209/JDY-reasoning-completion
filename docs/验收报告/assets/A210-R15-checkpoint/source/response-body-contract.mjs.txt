#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import ts from '../frontend/node_modules/typescript/lib/typescript.js';

const root = path.resolve(import.meta.dirname, '..');
const sourcePath = 'frontend/src/services/systemApi.ts';
const source = readFileSync(path.join(root, sourcePath), 'utf8');
const digest = value => createHash('sha256').update(value).digest('hex');
const compiled = ts.transpileModule(source, {
  fileName: sourcePath, reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
});
const cases = [];
let activeCase = 'compile actual TypeScript module';
const observations = { fetchCalls: 0, textCalls: 0, jsonCalls: 0, deferredBodies: 0, bodyRejections: 0, fetchRejections: 0 };
const payload = { currentPassword: ' 当前 模型!A1 ', newPassword: ' 新值 模型!B2 ' };
const failure = { ok: false, status: 0, message: '密码修改失败。' };
const expectedRequest = method => method === 'logoutSystemUser'
  ? { url: '/api/system/logout', options: { method: 'POST' } }
  : { url: '/api/system/password', options: { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function scenario(name, method, options, expected) {
  activeCase = name;
  const body = deferred(), started = deferred();
  let fetchCalls = 0, textCalls = 0, jsonCalls = 0, bodyFaultHit = false, fetchFaultHit = false;
  let request, settled = false;
  const response = {
    ok: options.status >= 200 && options.status < 300, status: options.status,
    text() {
      textCalls++; observations.textCalls++; started.resolve();
      if (options.bodyFault) {
        bodyFaultHit = true; observations.bodyRejections++;
        return Promise.reject(new Error('modeled response body failure'));
      }
      return options.deferred ? body.promise : Promise.resolve(options.text ?? '');
    },
    json() { jsonCalls++; observations.jsonCalls++; throw new Error('unexpected JSON response reader'); }
  };
  const exports = {};
  const context = vm.createContext({ exports, fetch: async (url, requestOptions) => {
    fetchCalls++; observations.fetchCalls++; request = { url, options: requestOptions };
    if (options.fetchFault) {
      fetchFaultHit = true; observations.fetchRejections++;
      throw new Error('modeled fetch failure');
    }
    return response;
  } });
  // Compile the whole module unchanged: private parseErrorMessage stays real too.
  new vm.Script(compiled.outputText, { filename: sourcePath }).runInContext(context);
  assert.equal(typeof exports[method], 'function', 'actual export is missing');
  const resultPromise = exports[method](...(method === 'changeSystemPassword' ? [payload] : []));
  const outcome = Promise.resolve(resultPromise).then(value => {
    settled = true; return { value };
  }, () => { settled = true; return { rejected: true }; });
  if (options.deferred) {
    observations.deferredBodies++;
    const first = await Promise.race([
      started.promise.then(() => 'body-started'), outcome.then(() => 'method-settled')
    ]);
    assert.equal(first, 'body-started', 'success returned without starting body consumption');
    // One event-loop checkpoint drains queued microtasks, including VM thenables;
    // no fake timer or guessed delay competes with the actual method Promise.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(settled, false, 'successful headers escaped before held body completion');
    assert.equal(textCalls, 1, 'held body must be consumed exactly once');
    body.resolve(options.text ?? '');
  }
  const result = await outcome;
  assert.equal(result.rejected, undefined, 'existing catch fallback must resolve');
  assert(JSON.stringify(result.value) === JSON.stringify(expected), 'existing result contract changed');
  assert.equal(fetchCalls, 1, 'request was retried');
  assert.equal(textCalls, options.fetchFault ? 0 : 1, 'response body consumption count changed');
  assert.equal(jsonCalls, 0, 'success must not require JSON parsing');
  assert.equal(bodyFaultHit, Boolean(options.bodyFault), 'body failure injection did not execute');
  assert.equal(fetchFaultHit, Boolean(options.fetchFault), 'fetch failure injection did not execute');
  // Boolean comparison deliberately prevents an assertion from printing payload bytes.
  assert(JSON.stringify(request) === JSON.stringify(expectedRequest(method)), 'outgoing request bytes or options changed');
  cases.push({ name, ok: true });
}

try {
  assert(!(compiled.diagnostics ?? []).some(item => item.category === ts.DiagnosticCategory.Error), 'TypeScript transpilation failed');
  for (const method of ['logoutSystemUser', 'changeSystemPassword']) {
    const success = status => method === 'logoutSystemUser' ? true : { ok: true, status, message: '' };
    const failed = method === 'logoutSystemUser' ? false : failure;
    await scenario(`${method}: success waits for held body`, method, { status: 200, text: 'not JSON', deferred: true }, success(200));
    await scenario(`${method}: 204 empty body`, method, { status: 204, text: '' }, success(204));
    await scenario(`${method}: empty 200 body`, method, { status: 200, text: '' }, success(200));
    await scenario(`${method}: non-JSON successful body`, method, { status: 202, text: '<accepted>' }, success(202));
    await scenario(`${method}: successful headers then body rejection`, method, { status: 200, bodyFault: true }, failed);
    await scenario(`${method}: error headers then body rejection`, method, { status: 503, bodyFault: true }, failed);
    await scenario(`${method}: fetch rejection`, method, { status: 200, fetchFault: true }, failed);
  }
  for (const [name, status, text] of [
    ['structured', 403, '{"message":"拒绝"}'], ['plain', 500, '不可用'], ['empty', 401, '']
  ]) await scenario(`logoutSystemUser: ${name} error body`, 'logoutSystemUser', { status, text }, false);
  for (const [name, status, text, message] of [
    ['message precedence', 400, '{"message":"消息","detail":"详情","reason":"原因","error":"错误"}', '消息'],
    ['detail', 409, '{"detail":"详情"}', '详情'],
    ['reason', 403, '{"reason":"原因"}', '原因'],
    ['error', 500, '{"error":"错误"}', '错误'],
    ['plain text', 422, ' 原始错误 ', ' 原始错误 '],
    ['malformed JSON', 502, '{broken', '{broken'],
    ['unknown JSON fields', 503, '{"other":true}', '{"other":true}'],
    ['empty fallback', 401, '', '密码修改失败。']
  ]) await scenario(`changeSystemPassword: ${name} error body`, 'changeSystemPassword', { status, text }, { ok: false, status, message });
  assert.equal(cases.length, 25, 'required case roster changed');
  assert.equal(observations.deferredBodies, 2);
  assert.equal(observations.bodyRejections, 4);
  assert.equal(observations.fetchRejections, 2);
} catch (error) {
  // Never emit request options, payloads, response text or assertion actual values.
  console.log(JSON.stringify({ ok: false, sourcePath, sourceSha256: digest(source), activeCase,
    failureType: error instanceof Error ? error.name : 'Error', count: cases.length, cases, observations }, null, 2));
  process.exitCode = 1;
}
if (!process.exitCode) console.log(JSON.stringify({ ok: true, sourcePath, sourceSha256: digest(source),
  contractSha256: digest(readFileSync(new URL(import.meta.url))), compilerVersion: ts.version,
  count: cases.length, cases, observations, limits: [
    'The entire actual TypeScript module is transpiled to CommonJS and evaluated; target functions and parseErrorMessage are not copied or replaced.',
    'Only fetch and response I/O are modeled. Deferred bodies prove Promise completion ordering, not Chromium/CDP transport, authentication, database, Redis or UI behavior.',
    'No network, service, SQL, browser or regression runner is invoked; source transpilation is not frontend project typechecking.'
  ] }, null, 2));

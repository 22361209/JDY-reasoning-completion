import assert from 'node:assert/strict';
import { createA58OperationTracker, createA58OwnedUserFixture, createA58RequestLifecycle } from './helpers/a58-owned-user-fixture.mjs';
const results = [];
async function test(name, work) { await work(); results.push(name); }
await test('deadline keeps the original API/body operation owned until its real completion', async () => {
  const tracker = createA58OperationTracker(); let finish;
  const body = new Promise(resolve => { finish = resolve; });
  await assert.rejects(tracker.bounded(body, 2), { code: 'A58_OBSERVATION_TIMEOUT' });
  assert.equal(tracker.state().pending, 1);
  await assert.rejects(tracker.drain(2), { code: 'A58_OBSERVATION_TIMEOUT' });
  assert(tracker.state().pending >= 1);
  finish(); await tracker.drain(50); assert.equal(tracker.state().pending, 0);
});
await test('body rejection has a terminal record and no orphaned rejection', async () => {
  const tracker = createA58OperationTracker();
  await assert.rejects(tracker.bounded(Promise.reject(new Error('owned body rejected')), 50));
  await tracker.drain(50); assert.equal(tracker.state().pending, 0); assert.equal(tracker.state().rejected, 1);
});
await test('drain includes API work created while an earlier response was settling', async () => {
  const tracker = createA58OperationTracker(); let firstFinish, secondFinish;
  const first = new Promise(resolve => { firstFinish = resolve; });
  tracker.observe(first.then(() => tracker.observe(new Promise(resolve => { secondFinish = resolve; }))));
  const draining = tracker.drain(100); firstFinish();
  await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(tracker.state().pending >= 1, true); secondFinish();
  await draining; assert.equal(tracker.state().pending, 0);
});
await test('unknown caller, request, creator fence or Redis closure refuses before any SQL mutation/read', async () => {
  let queries = 0;
  const fixture = createA58OwnedUserFixture({ sql: () => { queries++; throw new Error('forbidden SQL'); }, username: 'a58_contract' });
  for (const field of ['clientsClosed', 'requestsSettled', 'adminDrained', 'redisEmpty']) {
    await assert.rejects(fixture.cleanup({ clientsClosed: true, requestsSettled: true, adminDrained: true, redisEmpty: true, [field]: false }), /caller\/session closure incomplete/);
  }
  assert.equal(queries, 0);
});
await test('absent, wrong status or wrong target/credential create receipts cannot be adopted', async () => {
  let queries = 0;
  const fixture = createA58OwnedUserFixture({ sql: () => { queries++; throw new Error('forbidden SQL'); }, username: 'a58_contract' });
  for (const receipt of [null, { settled: false }, { settled: true, status: 500 },
    { settled: true, status: 200, usernameMatches: false, passwordMatches: true, roleMatches: true },
    { settled: true, status: 200, usernameMatches: true, passwordMatches: false, roleMatches: true }]) await assert.rejects(fixture.adoptCreation(receipt), /exact complete UI HTTP receipt/);
  assert.equal(queries, 0);
});
await test('request and delayed response body stay owned before creation adoption', async () => {
  const operations = createA58OperationTracker(), requests = new Map();
  const lifecycle = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { throw new Error('GET is not a write'); } });
  const request = {}, event = { method: 'GET', settled: false };
  lifecycle.start(request, event);
  await assert.rejects(operations.drain(2), { code: 'A58_OBSERVATION_TIMEOUT' });
  assert.equal(event.settled, false); assert(operations.state().pending >= 1);
  let finish; const body = new Promise(resolve => { finish = resolve; });
  lifecycle.response(request, 200, () => body);
  await assert.rejects(operations.drain(2), { code: 'A58_OBSERVATION_TIMEOUT' });
  assert.equal(event.settled, false); assert(operations.state().pending >= 2);
  finish(null); await operations.drain(100);
  assert.equal(event.settled, true); assert.equal(event.status, 200); assert.equal(operations.state().pending, 0);
});
await test('requestfailed without a response closes once and preserves unknown writes', async () => {
  for (const method of ['GET', 'POST']) {
    const operations = createA58OperationTracker(), requests = new Map(); let unknown = false;
    const lifecycle = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { unknown = true; } });
    const request = {}, event = { method, settled: false };
    lifecycle.start(request, event); lifecycle.failed(request); lifecycle.failed(request);
    await operations.drain(100);
    assert.equal(event.settled, true); assert.equal(event.failed, true); assert.equal(unknown, method === 'POST'); assert.equal(operations.state().pending, 0);
  }
});
await test('request failure cannot release an original response body still pending', async () => {
  const operations = createA58OperationTracker(), requests = new Map(); let unknown = false, finish;
  const lifecycle = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { unknown = true; } });
  const request = {}, event = { method: 'PUT', settled: false };
  lifecycle.start(request, event); lifecycle.response(request, 200, () => new Promise(resolve => { finish = resolve; })); lifecycle.failed(request);
  await assert.rejects(operations.drain(2), { code: 'A58_OBSERVATION_TIMEOUT' });
  assert.equal(unknown, true); assert.equal(event.failed, true); assert(operations.state().pending >= 1);
  finish(null); await operations.drain(100);
  assert.equal(event.failed, true); assert.equal(unknown, true); assert.equal(operations.state().pending, 0);
});
await test('response transport rejection and HTTP write errors remain unsafe', async () => {
  for (const outcome of ['sync-throw', 'throw', 'transport-error', 'http-error']) {
    const operations = createA58OperationTracker(), requests = new Map(); let unknown = false;
    const lifecycle = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { unknown = true; } });
    const request = {}, event = { method: 'POST', settled: false };
    lifecycle.start(request, event);
    await lifecycle.response(request, outcome === 'http-error' ? 409 : 200, () => {
      if (outcome === 'sync-throw') throw new Error('synchronous response failure');
      return outcome === 'throw' ? Promise.reject(new Error('body rejected')) : Promise.resolve(outcome === 'transport-error' ? new Error('transport error') : null);
    });
    await operations.drain(100); assert.equal(event.settled, true); assert.equal(unknown, true); assert.equal(operations.state().pending, 0);
    if (outcome !== 'http-error') assert.equal(event.failed, true);
  }
});
await test('requests created while draining join the same owned lifecycle', async () => {
  const operations = createA58OperationTracker(), requests = new Map(); let finishFirst;
  const lifecycle = createA58RequestLifecycle({ operations, requests, onUnknownWrite: () => { throw new Error('GET is not a write'); } });
  const first = {}, second = {}, firstEvent = { method: 'GET', settled: false }, secondEvent = { method: 'GET', settled: false };
  lifecycle.start(first, firstEvent);
  const body = new Promise(resolve => { finishFirst = () => { lifecycle.start(second, secondEvent); resolve(null); }; });
  lifecycle.response(first, 200, () => body);
  const draining = operations.drain(1000); let returned = false; draining.then(() => { returned = true; }); finishFirst();
  await new Promise(resolve => setTimeout(resolve, 2)); assert.equal(returned, false); assert.equal(secondEvent.settled, false);
  lifecycle.response(second, 200, () => Promise.resolve(null)); await draining;
  assert([...requests.values()].every(event => event.settled)); assert.equal(operations.state().pending, 0);
});

process.stdout.write(JSON.stringify({ ok: true, count: results.length, assertions: results, boundary: 'Offline request/body ownership and unsafe cleanup/creation rejection; no browser/API/DB or business success mocked.' }, null, 2) + '\n');

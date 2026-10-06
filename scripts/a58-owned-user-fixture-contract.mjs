import assert from 'node:assert/strict';
import { createA58OperationTracker, createA58OwnedUserFixture } from './helpers/a58-owned-user-fixture.mjs';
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
process.stdout.write(JSON.stringify({ ok: true, count: results.length, assertions: results, boundary: 'Offline request/body ownership and unsafe cleanup/creation rejection; no browser/API/DB or business success mocked.' }, null, 2) + '\n');

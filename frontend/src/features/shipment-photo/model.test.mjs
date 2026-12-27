import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contextKey, draftKey, gate, nextStatus, readLane, required, writeLock, groups } from './model.ts'

const doc = { id: 'A', required: true, isNewCustomer: false, slots: [
  { layer: 'ITEM', id: 'front', revision: 1, status: 'REJECTED' },
  { layer: 'LOAD', id: 'lock', revision: 1, status: 'APPROVED' }
] }

test('a retake always returns to review', () => {
  assert.equal(nextStatus('MISSING', 'upload'), 'PENDING_REVIEW')
  assert.equal(nextStatus('PENDING_REVIEW', 'reject'), 'REJECTED')
  assert.equal(nextStatus('REJECTED', 'upload'), 'PENDING_REVIEW')
  assert.equal(nextStatus('PENDING_REVIEW', 'approve'), 'APPROVED')
  assert.throws(() => nextStatus('APPROVED', 'upload'))
  assert.throws(() => nextStatus('REJECTED', 'approve'))
  assert.throws(() => nextStatus('MISSING', 'approve'))
})

test('locked new customer, auditable waiver for existing customers and complete export', () => {
  assert.equal(gate(doc).message, '已拦截 · 缺 1 项')
  assert.equal(groups(doc)[0].count('REJECTED'), 1)
  const old = { ...doc, required: false }
  assert.equal(required(old), false)
  assert.equal(gate(old).allowed, true)
  assert.equal(gate(old).exportable, false)
  const fresh = { ...old, isNewCustomer: true }
  assert.equal(required(fresh), true)
  assert.equal(gate(fresh).allowed, false)
  assert.equal(gate({ ...doc, slots: [] }).allowed, false)
  const ready = gate({ ...doc, slots: doc.slots.map(s => ({ ...s, status: 'APPROVED' })) })
  assert.equal(ready.message, '已放行')
  assert(ready.exportable)
})

test('draft survives an equivalent refresh but not another bill or revision', () => {
  const notes = new Map([[draftKey(doc, doc.slots[0]), '重拍']])
  const refreshed = structuredClone(doc)
  assert.equal(notes.get(draftKey(refreshed, refreshed.slots[0])), '重拍')
  assert.equal(notes.get(draftKey({ ...doc, id: 'B' }, doc.slots[0])), undefined)
  assert.equal(notes.get(draftKey(doc, { ...doc.slots[0], revision: 2 })), undefined)
})

test('account set, role and tab changes invalidate the snapshot', () => {
  const props = { accountSetId: 'a', role: 'review', tab: 'photos' }
  for (const field of Object.keys(props)) {
    assert.notEqual(contextKey(props), contextKey({ ...props, [field]: 'another' }))
  }
})

test('read deadline aborts a stalled adapter without freeing the write lock', async () => {
  const lane = readLane(8)
  const lock = writeLock()
  let release, signal
  const save = lock.run(() => new Promise(resolve => { release = resolve }))
  const read = lane.run(s => { signal = s; return new Promise(() => {}) })
  assert(lane.busy && lock.busy)
  await assert.rejects(read, /超时/)
  assert(signal.aborted && !lane.busy && lock.busy)
  assert.equal(await lock.run(() => assert.fail()), undefined)
  release(3)
  assert.equal(await save, 3)
  assert(!lock.busy)
})

test('superseded reads cannot overwrite current results', async () => {
  const lane = readLane()
  const old = lane.run(() => new Promise(() => {}))
  assert.equal(await lane.run(async () => 'new'), 'new')
  assert.equal(await old, undefined)
})

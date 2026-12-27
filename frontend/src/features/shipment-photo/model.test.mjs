import { compileFunction } from 'node:vm'
import { readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contextKey, dialogDismiss, draftKey, gate, nextStatus, readLane, required, writeKey, writeLock, groups } from './model.ts'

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
  const save = lock.run('A', () => new Promise(resolve => { release = resolve }))
  const read = lane.run(s => { signal = s; return new Promise(() => {}) })
  assert(lane.busy && lock.busy('A'))
  await assert.rejects(read, /超时/)
  assert(signal.aborted && !lane.busy && lock.busy('A'))
  assert.equal(await lock.run('A', () => assert.fail()), undefined)
  release(3)
  assert.equal(await save, 3)
  assert(!lock.busy('A'))
})

test('pending writes block only the same shipment in the same account', async () => {
  const lock = writeLock()
  const props = { accountSetId: 'a', shipmentId: '1', role: 'r', tab: 't' }
  const key = writeKey(props)
  const otherBill = writeKey({ ...props, shipmentId: '2' })
  const otherAccount = writeKey({ ...props, accountSetId: 'b' })
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const old = lock.run(key, () => first.promise)
  assert(lock.busy(key))
  assert(!lock.busy(otherBill) && !lock.busy(otherAccount))
  const current = lock.run(otherBill, () => second.promise)
  assert.equal(await lock.run(otherAccount, async () => 'ok'), 'ok')
  const same = writeKey({ ...props, role: 'changed', tab: 'new' })
  assert.equal(await lock.run(same, () => assert.fail('duplicate write')), undefined)
  first.resolve('late')
  await old
  assert(!lock.busy(key) && lock.busy(otherBill))
  second.reject(new Error('conflict'))
  await assert.rejects(current, /conflict/)
  assert(!lock.busy(otherBill))
})

test('dialog requires a backdrop press and click on the same dialog and respects busy', () => {
  let busy = false, closed = 0
  const events = dialogDismiss(() => { closed++ }, () => busy)
  const box = { getBoundingClientRect: () => ({ left: 50, top: 20, right: 350, bottom: 160 }) }
  const outside = { target: box, currentTarget: box, button: 0, clientX: 10, clientY: 90 }
  const padding = { ...outside, clientX: 51 }
  const gesture = (down, up) => { events.pointerdown(down); events.click(up) }
  events.click(outside)
  gesture(padding, padding)
  gesture(padding, outside)
  gesture(outside, padding)
  gesture({ ...outside, target: {} }, outside)
  events.pointerdown(outside)
  events.pointercancel()
  events.click(outside)
  events.pointerdown(outside)
  busy = true
  events.click(outside)
  events.close()
  gesture(outside, outside)
  events.pointerdown(outside)
  busy = false
  events.click(outside)
  assert.equal(closed, 0)
  gesture(outside, { ...outside, clientX: 200, clientY: 180 })
  assert.equal(closed, 1)
  events.close()
  assert.equal(closed, 2)
})

test('superseded reads cannot overwrite current results', async () => {
  const lane = readLane()
  const old = lane.run(() => new Promise(() => {}))
  assert.equal(await lane.run(async () => 'new'), 'new')
  assert.equal(await old, undefined)
})

test('waiving every slot blocks release and export even after all reviews', () => {
  const waived = { ...doc, slots:doc.slots.map(s => ({ ...s, enabled:false, status:'APPROVED' })) }
  assert.equal(gate(waived).allowed,false)
  assert.equal(gate(waived).exportable,false)
  assert.match(gate(waived).message,/全部关闭/)
  assert(groups(waived).every(g => !g.slots.length))
})

test('preview replacement and teardown revoke only their own object URLs', async t => {
  const vue = createRequire(import.meta.url)('vue')
  const source = readFileSync(new URL('./usePhotoPreview.ts',import.meta.url),'utf8')
  const code = stripTypeScriptTypes(source).replace(/^import .*$/gm,'').replace('export function','function')
  const preview = compileFunction(code+'\nreturn usePhotoPreview',['ref','watch','readLane'])(vue.ref,vue.watch,readLane)
  let seq = 0
  const revoked = []
  t.mock.method(URL,'createObjectURL',()=> 'blob:'+(++seq))
  t.mock.method(URL,'revokeObjectURL',url=>revoked.push(url))
  const scope = vue.effectScope()
  const key = vue.ref('A')
  const vm = scope.run(()=>preview(key,()=>'/private',async()=>new Blob(['image'])))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(vm.image.value,'blob:1')
  key.value = 'B'
  assert.deepEqual(revoked,['blob:1'])
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(vm.image.value,'blob:2')
  scope.stop()
  assert.deepEqual(revoked,['blob:1','blob:2'])
})

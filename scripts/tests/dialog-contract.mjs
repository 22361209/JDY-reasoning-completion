import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const read = file => readFileSync(new URL("../../frontend/src/"+file,import.meta.url),"utf8")
export function assertSharedDialog(wrapper) {
  const shared = read("components/ui/AppDialog.vue")
  assert.match(wrapper,/<AppDialog [^>]*:busy="busy"[^>]*@close=/)
  assert.doesNotMatch(wrapper,/<dialog\b|showModal\(|@keydown\.esc/)
  assert.match(shared,/props.busy[^]*if \(el.open\) return[^]*showLayer\(el, dismiss.close\)[^]*catch \{ emit\("close"\)[^]*cleanup\([^]*release\(\)/)
  assert.match(shared,/flush: "post"/)
  assert.match(shared,/@cancel\.prevent\s/)
  assert.doesNotMatch(shared,/@cancel\.prevent\s*=|@keydown\.esc/)
  assert.match(shared,/<ModalClose inline :disabled="busy" @close="dismiss.close"/)
  assert.match(read("modules/workspace/overlayStack.ts"),/modalLayer\(dialog, close\)[^]*try \{ dialog.showModal\(\); \}[^]*release\(\); throw error;[^]*dialog.close\(\); release\(\)/)
}

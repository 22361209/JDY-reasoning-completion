import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const root = new URL("../../frontend/src/", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const { parse } = createRequire(new URL("../package.json", root))("vue/compiler-sfc");

function* elements(parent) {
  for (const child of parent.children ?? []) {
    if (child.type !== 1) continue;
    yield child;
    yield* elements(child);
  }
}

test("all native dialogs and business modal panels provide a wired SVG close button", () => {
  const popovers = new Set(["components/BillDate.vue", "components/table/ColumnFilterPopover.vue", "modules/shell/QuickHelp.vue"]);
  const missing = [];
  let native = 0;
  for (const path of readdirSync(root, { recursive:true }).filter(p => p.endsWith(".vue"))) {
    const { descriptor, errors } = parse(read(path), { filename:path });
    assert.deepEqual(errors, [], path);
    for (const node of elements(descriptor.template?.ast ?? {})) {
      const location = path + ":" + node.loc.start.line;
      if (node.tag === "dialog") {
        native++;
        assert.ok(node.props.some(p => p.loc.source === "@cancel.prevent"), location + " must defer Escape to the modal layer");
      } else {
        const attrs = Object.fromEntries(node.props.map(p => [p.name, p.value?.content]));
        if (attrs.role !== "dialog" && attrs.role !== "alertdialog" && !attrs.class?.split(/\s+/).includes("modal-mask")) continue;
        if (popovers.has(path)) continue;
      }
      if (![...elements(node)].some(el => el.tag === "ModalClose" && el.props.some(p => p.arg?.content === "close" && p.exp?.content))) missing.push(location);
    }
  }
  assert.ok(native > 0);
  assert.deepEqual(missing, []);
  const close = read("components/ui/ModalClose.vue");
  assert.match(close, /aria-label="关闭"[\s\S]*<svg [^>]*fill="none" stroke="currentColor"/);
  assert.match(close, /background: transparent; border: 0;/);
});

test("preview and inquiry use cancellable reads without locking close during loading", () => {
  const stock = read("modules/inventory/stock-count/useStockCountDocument.ts");
  const inquiry = read("modules/sales/catalog-core/InquiryWorkbenchPage.vue");
  assert.match(stock, /function closeRecount\(\) \{\s*previewRead\.cancel\(\)/);
  assert.match(stock, /previewRead\.run\(signal => previewStockCountRecount/);
  assert.doesNotMatch(stock.slice(stock.indexOf("async function openRecount"),stock.indexOf("function enterRecountQuantities")), /recountBusy\.value = true/);
  assert.match(inquiry, /candidates\.cancel\(\)/);
  assert.match(inquiry, /requestsFor\(signal\)\.api/);
  for (const source of [stock,inquiry]) assert.match(source, /useReadChannel\(15_000\)/);
});

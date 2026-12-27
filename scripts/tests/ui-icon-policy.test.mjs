import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";

const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const ts = frontend("typescript");
const { parse } = frontend("vue/compiler-sfc");
const { NodeTypes } = frontend("@vue/compiler-dom");
const postcss = frontend("postcss");
const root = new URL("../../frontend/src/", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const forbidden = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u20E3↑↓⇅⇵⇧⇩⇑⇓⇕▲▼△▽▴▾▵▿▸◂⛶★ⓘ]/u;

function violations(path, source) {
  const hits = [];
  function inspect(text, line) {
    const decoded = text.replace(/&#(x[\da-f]+|\d+);/gi, (_, n) =>
      String.fromCodePoint(/^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n)));
    const hit = decoded.match(forbidden);
    if (hit) hits.push(path + ":" + line + " " + hit[0]);
  }
  function script(code, start) {
    const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, false,
      path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function visit(node) {
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
        inspect(node.text, start + file.getLineAndCharacterOfPosition(node.getStart(file)).line);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  function template(node) {
    const line = node.loc.start.line;
    if (node.type === NodeTypes.TEXT) inspect(node.content, line);
    if (node.type === NodeTypes.INTERPOLATION) script(node.content.content, line);
    if (node.type === NodeTypes.ATTRIBUTE && node.value) inspect(node.value.content, line);
    if (node.type === NodeTypes.DIRECTIVE && node.exp) script(node.exp.content, line);
    for (const child of node.props ?? []) template(child);
    for (const child of node.children ?? []) template(child);
  }
  function style(css, start) {
    postcss.parse(css).walkDecls(decl => {
      inspect(decl.value.replace(/\\([\da-f]{1,6})\s?/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))),
        start + decl.source.start.line - 1);
    });
  }

  if (path.endsWith(".vue")) {
    const { descriptor, errors } = parse(source, { filename: path });
    assert.deepEqual(errors, [], path);
    if (descriptor.template) template(descriptor.template.ast);
    for (const part of [descriptor.script, descriptor.scriptSetup]) {
      if (part) script(part.content, part.loc.start.line);
    }
    for (const part of descriptor.styles) style(part.content, part.loc.start.line);
  } else if (path.endsWith(".css")) style(source, 1);
  else if (!/(^|\/)__fixtures__\/.*\.ts$/.test(path)) script(source, 1);
  return hits;
}

test("UI icons use SVG across Vue, TS, TSX and CSS", () => {
  const files = readdirSync(root, { recursive: true }).filter(file => /\.(vue|tsx?|css)$/.test(file));
  assert.ok(files.includes("components/table/SortButton.vue"));
  assert.deepEqual(files.flatMap(file => violations(file, read(file))), []);
});

test("the icon guard decodes escapes and entities while ignoring comments and example data", () => {
  for (const symbol of ["↕", "⇅", "↑", "↓", "▲", "▼", "▴", "▾", "⚙", "🔍", "📅", "✅", "❌", "↔", "↗", "⚠", "🔥"]) {
    assert.ok(violations("Header.vue", "<template><button>" + symbol + "</button></template>").length, symbol);
  }
  for (const [path, code] of [
    ["menu.ts", "const icon = `排序 ${field} ↑`"],
    ["menu.ts", String.raw`const icon = "\u2195"`],
    ["menu.tsx", "<button>🔔</button>"],
    ["menu.vue", String.raw`<template><b>{{ '\u{1F512}' }}</b></template>`],
    ["menu.vue", "<template><button title='&#8597;'>&varr;</button></template>"],
    ["menu.vue", String.raw`<script setup>const label = '\uD83D\uDD0D'</script>`],
    ["menu.css", String.raw`button::before { content: "\2195" }`],
    ["menu.vue", "<template><div/></template><style>.sort::after { content: '↕' }</style>"]
  ]) assert.ok(violations(path, code).length, code);
  assert.deepEqual(violations("doc.vue", "<template><!-- ↕ -->原价 → 新价</template><script>// 🔍\n/* ⚠ */</script><style>/* ✅ */</style>"), []);
  assert.deepEqual(violations("__fixtures__/orders.ts", "export const remarks = ['✅']"), []);
});

test("all sortable header slots use the same two-path sort control", () => {
  for (const path of ["components/DataListPage.vue", "components/report/ReportQueryPage.vue", "modules/purchase/OrderTracking.vue"]) {
    assert.match(read(path), /<SortButton\s[^>]*:field=[^>]*:sort=[^>]*@sort=/);
  }
  const sort = read("components/table/SortButton.vue");
  assert.match(sort, /<svg aria-hidden="true" width="14" height="14"[^>]*fill="none"[^>]*stroke-width="1.5"/);
  assert.equal(sort.match(/<path /g)?.length, 2);
  for (const color of ["#94a3b8", "#526579", "#2563eb", "#cbd5e1"]) assert.ok(sort.includes(color));
});

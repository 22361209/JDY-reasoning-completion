import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { discoverTestInventory } from "../helpers/test-inventory.mjs";

// In-memory filesystem only: these contracts create no files, processes,
// services, or database connections and never execute a discovered candidate.
function fixture(files, overrides = {}) {
  const root = "/inventory-fixture";
  const sources = new Map(Object.entries(files).map(([name, source]) => [path.join(root, name), source]));
  const metadata = new Map();
  let nextInode = 1;
  const stat = (type, size = 0) => ({
    dev: 1, ino: nextInode++, size, mtimeMs: 1000, mode: type === "directory" ? 0o40755 : 0o100644,
    isDirectory: () => type === "directory", isFile: () => type === "file", isSymbolicLink: () => type === "symlink",
  });
  metadata.set(root, stat("directory"));
  for (const [absolutePath, source] of sources) {
    const segments = path.relative(root, absolutePath).split(path.sep);
    for (let index = 1; index < segments.length; index += 1) {
      const parent = path.join(root, ...segments.slice(0, index));
      if (!metadata.has(parent)) metadata.set(parent, stat("directory"));
    }
    metadata.set(absolutePath, stat("file", Buffer.byteLength(source)));
  }
  const reads = [];
  const options = {
    root,
    paths: Object.keys(files),
    lstat: async absolutePath => {
      if (!metadata.has(absolutePath)) throw Object.assign(new Error("not found"), { code: "ENOENT" });
      return metadata.get(absolutePath);
    },
    realpath: async absolutePath => absolutePath,
    readFile: async absolutePath => {
      reads.push(path.relative(root, absolutePath));
      return sources.get(absolutePath);
    },
    ...overrides,
  };
  return { root, options, reads, metadata, stat, sources, run: extra => discoverTestInventory({ ...options, ...extra }) };
}

function frozenSource(relativePath, source, reason = "Reviewed immutable execution evidence") {
  return { path: relativePath, sourceSha256: createHash("sha256").update(source).digest("hex"), reason };
}

test("discovers Java, Node, Python, shell and browser entries beyond any regression manifest", async () => {
  const f = fixture({
    "backend/src/test/java/com/example/BillingTest.java": "class BillingTest {}",
    "scripts/tests/amount.test.mjs": "throw new Error('discovery must never execute this');",
    "checks/test_stock.py": "def test_stock(): pass",
    "scripts/backend-test.sh": "#!/bin/sh\nexit 0",
    "frontend/e2e/order.spec.ts": "import { test } from '@playwright/test';",
    "scripts/tenant-contract.mjs": "console.log('contract');",
    "scripts/scope-check.mjs": "console.log('check');",
    "scripts/delivery-scan.mjs": "console.log('scan');",
  });
  const result = await f.run();
  assert.equal(result.entries.length, 8);
  assert.equal(result.unknown.length, 0);
  assert.deepEqual(new Set(result.entries.map(entry => entry.kind)), new Set(["java", "node", "python", "shell"]));
  assert(result.entries.every(entry => entry.id === entry.path && entry.discoveryReason));
});

test("content markers find unconventional names in production and helper locations", async () => {
  const result = await fixture({
    "frontend/src/hidden-proof.ts": "import { test } from 'vitest'; test('value', () => {});",
    "scripts/helpers/hidden-proof.mjs": "import test from 'node:test'; test('value', () => {});",
    "backend/src/main/java/HiddenProof.java": "import org.junit.jupiter.api.Test; class HiddenProof { @Test void works() {} }",
    "odd/location/proof.py": "import unittest\nclass Proof(unittest.TestCase): pass",
    "odd/location/proof.sh": "#!/bin/sh\n. ./shunit2",
  }).run();
  assert.equal(result.entries.length, 5);
  assert.equal(result.unknown.length, 0);
  assert(result.entries.every(entry => /framework|annotation/.test(entry.discoveryReason)));
});

test("global test declarations and standalone assertion suites survive unconventional filenames", async () => {
  const result = await fixture({
    "frontend/src/hidden-proof.ts": "describe('amount', () => {});",
    "frontend/src/another-proof.ts": "import assert from 'node:assert/strict'; assert.equal(2, 2);",
    "scripts/proof.py": "assert 2 == 2",
    "frontend/src/ordinary.ts": "const matched = /test/.test('text');",
  }).run();
  assert.equal(result.entries.length, 3);
  assert.equal(result.stats.nonTest, 1);
});

test("assertion helpers and fixtures remain support while actual test names take priority", async () => {
  const result = await fixture({
    "scripts/helpers/regression-assertions.mjs": "import assert from 'node:assert/strict'; export function check(x) { assert(x); }",
    "scripts/helpers/test_guard.py": "assert True",
    "scripts/helpers/guard-contract.mjs": "import assert from 'node:assert/strict'; assert(true);",
    "tools/reusable/tests/network-fixture.mjs": "import assert from 'node:assert/strict'; assert(true);",
    "tools/reusable/tests/fixture.test.mjs": "import assert from 'node:assert/strict'; assert(true);",
  }).run();
  assert.deepEqual(result.entries.map(entry => entry.path), [
    "scripts/helpers/guard-contract.mjs", "scripts/helpers/test_guard.py", "tools/reusable/tests/fixture.test.mjs",
  ]);
  assert.equal(result.stats.support, 2);
});

test("all package scripts have stable virtual IDs including operational and unfamiliar names", async () => {
  const result = await fixture({
    "frontend/package.json": JSON.stringify({ scripts: {
      "verify:types": "tsc --noEmit", "build": "vite build", "dev": "vite", "z-odd": "node hidden.js",
    } }),
    ".github/workflows/gates.yml": "jobs:\n  gate:\n    steps:\n      - run: npm test",
    "backend/pom.xml": "<project />",
    "Makefile": "check:\n\ttrue\n",
    "frontend/tsconfig.json": "{}",
    "frontend/playwright.config.ts": "export default {};",
  }).run();
  const scripts = result.entries.filter(entry => entry.kind === "package");
  assert.deepEqual(scripts.map(entry => entry.id), [
    "frontend/package.json#scripts:build", "frontend/package.json#scripts:dev",
    "frontend/package.json#scripts:verify:types", "frontend/package.json#scripts:z-odd",
  ]);
  assert(scripts.every(entry => entry.path === "frontend/package.json" && entry.command && entry.scriptName));
  assert(scripts.every(entry => entry.sourceSha256 === result.entries.find(entry => entry.id === "frontend/package.json").sourceSha256));
  assert.equal(result.entries.find(entry => entry.path === ".github/workflows/gates.yml").kind, "ci");
  assert.equal(result.stats.kinds.build, 3);
  assert.equal(result.stats.kinds.static, 2);
});

test("archive/assets/stage/project/candidate/output directory names never exempt source by default", async () => {
  const f = fixture({
    "docs/archive/legacy/test.js": "large historical test",
    "docs/plans/assets/run/contract.mjs": "large historical test",
    "docs/验收报告/assets/run/test.py": "large historical test",
    "tools/old/stage/project/tests/proof.test.mjs": "large historical test",
    "tools/old/project/tests/proof.test.mjs": "large historical test",
    "tools/old/candidate/proof.test.mjs": "large historical test",
    "tools/old/out/proof.test.mjs": "large historical test",
    "tools/reusable/tests/proof.test.mjs": "true;",
    "tools/new/next-experiment/proof.test.mjs": "true;",
    "docs/plans/new-task/test_new.py": "pass",
  });
  const result = await f.run();
  assert.equal(result.stats.historical, 0);
  assert.equal(result.entries.length, 10);
  assert.equal(result.unknown.length, 0);
  assert.equal(f.reads.length, 10);
  assert.equal(result.discovery.frozenSources, 0);
});

test("only exact path and freshly read raw source hash authorize frozen classification", async () => {
  const source = "import test from 'node:test'; test('old', () => {});";
  const f = fixture({
    "tools/old/candidate/old.test.mjs": source,
    "tools/old/candidate/new.test.mjs": source,
    "docs/archive/changed.test.mjs": `${source}\n// changed`,
  });
  const frozenSources = [frozenSource("tools/old/candidate/old.test.mjs", source), frozenSource("docs/archive/changed.test.mjs", source)];
  const result = await f.run({ frozenSources });
  assert.deepEqual(result.entries.map(entry => entry.path), ["docs/archive/changed.test.mjs", "tools/old/candidate/new.test.mjs"]);
  assert.equal(result.exclusions.length, 1);
  assert.equal(result.exclusions[0].path, "tools/old/candidate/old.test.mjs");
  assert.equal(result.exclusions[0].classification, "frozen-evidence");
  assert.equal(result.exclusions[0].sourceSha256, frozenSources[0].sourceSha256);
  assert.equal(result.exclusions[0].reason, frozenSources[0].reason);
  assert.equal(result.stats.historical, 1);
  assert.equal(result.stats.staleFrozenSources, 1);
  assert.equal(f.reads.length, 3, "even frozen source must be read before its hash can match");
  assert.deepEqual(result.staleFrozenSources.map(item => item.path), ["docs/archive/changed.test.mjs"]);
  assert.notEqual(result.staleFrozenSources[0].expectedSourceSha256, result.staleFrozenSources[0].actualSourceSha256);
  assert.equal(Object.values(result.stats.historicalByReason).reduce((sum, count) => sum + count, 0), 1);
});

test("changed frozen helper stays visibly stale even when normal discovery classifies it as support", async () => {
  const relativePath = "tools/old/candidate/helpers/runtime.mjs";
  const result = await fixture({ [relativePath]: "export const now = 2;" }).run({
    frozenSources: [frozenSource(relativePath, "export const now = 1;")],
  });
  assert.equal(result.entries.length, 0);
  assert.equal(result.exclusions[0].classification, "support");
  assert(result.exclusions[0].sourceSha256);
  assert.equal(result.stats.historical, 0);
  assert.equal(result.staleFrozenSources[0].path, relativePath);
});

test("non-source historical assets remain non-test without content reads or directory exemptions", async () => {
  const f = fixture({ "docs/plans/assets/receipt.json": "{}", "tools/old/out/image.png": "opaque image bytes" });
  const result = await f.run({ maxSourceBytes: 1 });
  assert.equal(result.stats.nonTest, 2);
  assert.equal(result.stats.historical, 0);
  assert.equal(f.reads.length, 0);
  assert(result.exclusions.every(item => item.sourceSha256 === undefined));
  await assert.rejects(f.run({ frozenSources: [frozenSource("docs/plans/assets/receipt.json", "{}")] }), { code: "INVENTORY_INVALID_FROZEN_SOURCE" });
});

test("invalid, duplicate and absent frozen baseline records fail explicitly", async () => {
  const relativePath = "tools/old/stage/contract.mjs";
  const f = fixture({ [relativePath]: "true;" });
  const valid = frozenSource(relativePath, "true;");
  for (const frozenSources of [null, {}, [null], [{ ...valid, sourceSha256: "not-a-hash" }], [{ ...valid, reason: " " }], [valid, valid]]) {
    await assert.rejects(f.run({ frozenSources }), { code: "INVENTORY_INVALID_FROZEN_SOURCES" });
  }
  await assert.rejects(f.run({ frozenSources: [{ ...valid, path: "../escape.mjs" }] }), { code: "INVENTORY_UNSAFE_PATH" });
  await assert.rejects(f.run({ frozenSources: [frozenSource("deleted/old-test.mjs", "true;")] }), { code: "INVENTORY_STALE_FROZEN_SOURCE" });
  assert.equal(f.reads.length, 0);
});

test("frozen source requires safe readable identity and exact raw bytes", async () => {
  const relativePath = "docs/archive/old-test.py";
  const rawBytes = Buffer.from([0x23, 0x20, 0xff, 0x0a]);
  const f = fixture({ [relativePath]: rawBytes });
  const frozenSources = [frozenSource(relativePath, rawBytes)];
  const result = await f.run({ frozenSources });
  assert.equal(result.exclusions[0].sourceSha256, frozenSources[0].sourceSha256);
  assert.equal(result.exclusions[0].classification, "frozen-evidence");
  await assert.rejects(f.run({ frozenSources, readFile: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); } }), { code: "INVENTORY_SOURCE_UNREADABLE" });
  await assert.rejects(f.run({ frozenSources, maxSourceBytes: 1 }), { code: "INVENTORY_SOURCE_UNREADABLE" });
  f.metadata.set(path.join(f.root, relativePath), f.stat("directory"));
  await assert.rejects(f.run({ frozenSources }), { code: "INVENTORY_INVALID_FROZEN_SOURCE" });
});

test("current unknown source is visible and cannot silently count as an exemption", async () => {
  const result = await fixture({
    "scripts/new-utility.mjs": "export const answer = 42;",
    "scripts/new-utility.py": "print('hello')",
    "scripts/new-utility.sh": "#!/bin/sh\ntrue",
    "tests/new.custom": "opaque test language",
    "scripts/new-check.rs": "fn main() {}",
  }).run();
  assert.equal(result.entries.length, 0);
  assert.equal(result.exclusions.length, 0);
  assert.equal(result.unknown.length, 5);
  assert(result.unknown.every(item => item.reason && item.code));
});

test("stdout/stderr logs are resources while executable log extensions still require source review", async () => {
  const f = fixture({
    "logs/check.stdout": "historical standard output",
    "logs/gate.stderr": "historical standard error",
    "scripts/check.stdout": "#!/bin/sh\ntrue",
    "scripts/gate.stderr": "#!/bin/sh\ntrue",
  });
  for (const relativePath of ["scripts/check.stdout", "scripts/gate.stderr"]) {
    f.metadata.get(path.join(f.root, relativePath)).mode = 0o100755;
  }
  const result = await f.run();
  assert.deepEqual(result.exclusions.map(item => item.path), ["logs/check.stdout", "logs/gate.stderr"]);
  assert(result.exclusions.every(item => item.classification === "non-test" && item.sourceSha256 === undefined));
  assert.deepEqual(f.reads, ["scripts/check.stdout", "scripts/gate.stderr"]);
  assert.equal(result.unknown.length, 2);
  assert(result.unknown.every(item => item.code === "UNKNOWN_TEST_FORMAT" && /^[a-f0-9]{64}$/.test(item.sourceSha256)));
});

test("production source and non-executable test data have separate visible classifications", async () => {
  const result = await fixture({
    "frontend/src/amount.ts": "export const amount = 2;",
    "backend/src/main/java/Amount.java": "class Amount {}",
    "scripts/tests/expected.json": "{}",
    "backend/src/test/resources/schema.sql": "SELECT 1;",
    "README.md": "# Documentation",
  }).run();
  assert.equal(result.entries.length, 0);
  assert.equal(result.unknown.length, 0);
  assert.equal(result.stats.support, 2);
  assert.equal(result.stats.nonTest, 3);
});

test("duplicate paths and non-ASCII names are returned in stable code-point order", async () => {
  const f = fixture({ "scripts/z-test.mjs": "true;", "scripts/账-test.py": "pass", "scripts/a-test.sh": "true" });
  const first = await f.run({ paths: ["scripts/账-test.py", "scripts/z-test.mjs", "scripts/a-test.sh", "scripts/z-test.mjs"] });
  const second = await f.run({ paths: ["scripts/z-test.mjs", "scripts/a-test.sh", "scripts/账-test.py"] });
  assert.deepEqual(first, second);
  assert.equal(first.stats.files, 3);
  assert.deepEqual(first.entries.map(entry => entry.id), ["scripts/a-test.sh", "scripts/z-test.mjs", "scripts/账-test.py"]);
});

test("absolute, traversal, alternate separator, NUL and noncanonical paths are rejected before reads", async () => {
  for (const unsafe of ["/outside/test.mjs", "../test.mjs", "scripts/../test.mjs", "scripts//test.mjs", "./test.mjs", "C:/test.mjs", "scripts\\test.mjs", "test\0.mjs", ""]) {
    const f = fixture({});
    await assert.rejects(f.run({ paths: [unsafe] }), { code: "INVENTORY_UNSAFE_PATH" });
    assert.equal(f.reads.length, 0);
  }
});

test("symlink leaf, ancestor and historical paths are refused", async () => {
  for (const selected of ["scripts/test.mjs", "scripts", "docs/archive/old/test.mjs"]) {
    const f = fixture({ "scripts/test.mjs": "true;", "docs/archive/old/test.mjs": "true;" });
    f.metadata.set(path.join(f.root, selected), f.stat("symlink"));
    await assert.rejects(f.run(), { code: "INVENTORY_SYMLINK" });
    assert(!f.reads.includes(selected));
  }
});

test("root alias and canonical-source escape are refused", async () => {
  const f = fixture({ "scripts/test.mjs": "true;" });
  await assert.rejects(f.run({ realpath: async value => value === f.root ? "/outside" : value }), { code: "INVENTORY_UNSAFE_ROOT" });
  await assert.rejects(f.run({ realpath: async value => value.endsWith("test.mjs") ? "/outside/test.mjs" : value }), { code: "INVENTORY_ROOT_ESCAPE" });
  assert.equal(f.reads.length, 0);
});

test("source size overflow is unknown and large files are not read", async () => {
  const f = fixture({ "scripts/test.mjs": "too much source", "scripts/small-test.py": "pass" });
  const result = await f.run({ maxSourceBytes: 4 });
  assert.equal(result.entries.length, 1);
  assert.equal(result.unknown[0].code, "SOURCE_TOO_LARGE");
  assert.equal(result.unknown[0].sourceSha256, undefined);
  assert.deepEqual(f.reads, ["scripts/small-test.py"]);
});

test("source reader cannot bypass the byte limit with multibyte text", async () => {
  const f = fixture({ "scripts/test.mjs": "ok" });
  const result = await f.run({ maxSourceBytes: 4, readFile: async () => "库存" });
  assert.equal(result.unknown[0].code, "SOURCE_TOO_LARGE");
});

test("unreadable or missing current source blocks instead of becoming an exemption", async () => {
  const f = fixture({ "scripts/test.mjs": "true;" });
  await assert.rejects(f.run({ paths: ["missing/test.py"] }), { code: "INVENTORY_METADATA_UNAVAILABLE" });
  await assert.rejects(f.run({ readFile: async () => { throw Object.assign(new Error("secret pathname omitted"), { code: "EACCES" }); } }), error => {
    assert.equal(error.code, "INVENTORY_SOURCE_UNREADABLE");
    assert(!error.message.includes("secret pathname"));
    return true;
  });
});

test("nonregular files, opaque executable files and binary sources require review", async () => {
  const f = fixture({ "scripts/test.mjs": "a\0b", "scripts/opaque": "opaque", "submodule": "" });
  f.metadata.get(path.join(f.root, "scripts/opaque")).mode = 0o100755;
  f.metadata.set(path.join(f.root, "submodule"), f.stat("directory"));
  const result = await f.run();
  assert.deepEqual(new Set(result.unknown.map(item => item.code)), new Set(["BINARY_SOURCE", "UNCLASSIFIED_EXECUTABLE", "NON_REGULAR_FILE"]));
});

test("source identity changes are reported without accepting stale discovery", async () => {
  const f = fixture({ "scripts/test.mjs": "true;" });
  await assert.rejects(f.run({ readFile: async absolutePath => {
    f.metadata.set(absolutePath, { ...f.metadata.get(absolutePath), ino: 999 });
    return "true;";
  } }), { code: "INVENTORY_SOURCE_CHANGED" });
});

test("source digest binds successful reads and hints identify explicit external dependencies", async () => {
  const javaSource = "@SpringBootTest class ProofTest { JdbcTemplate jdbc; }";
  const browserSource = "import { chromium } from 'playwright';";
  const unknownBytes = Buffer.from([0x23, 0x20, 0xff, 0x0a]);
  const f = fixture({
    "backend/src/test/java/ProofTest.java": javaSource,
    "scripts/browser-test.mjs": browserSource,
    "scripts/unclassified.py": unknownBytes,
  });
  const result = await f.run();
  const java = result.entries.find(entry => entry.kind === "java");
  const browser = result.entries.find(entry => entry.kind === "node");
  assert.equal(java.sourceSha256, createHash("sha256").update(javaSource).digest("hex"));
  assert.deepEqual(java.sourceHints, { usesDatabase: true, usesBrowser: false });
  assert.deepEqual(browser.sourceHints, { usesDatabase: false, usesBrowser: true });
  assert.equal(result.unknown[0].sourceSha256, createHash("sha256").update(unknownBytes).digest("hex"));
  assert.deepEqual(result.unknown[0].sourceHints, { usesDatabase: false, usesBrowser: false });
  assert(!Object.values(java).includes(javaSource));
});

test("a real file cannot collide with a package script virtual ID", async () => {
  const f = fixture({
    "package.json": JSON.stringify({ scripts: { "test.mjs": "node test.mjs" } }),
    "package.json#scripts:test.mjs": "import test from 'node:test';",
  });
  await assert.rejects(f.run(), { code: "INVENTORY_DUPLICATE_ID" });
});

test("malformed package manifests and non-string commands remain explicit unknowns", async () => {
  const result = await fixture({
    "broken/package.json": "{",
    "wrong/package.json": JSON.stringify({ scripts: [] }),
    "partial/package.json": JSON.stringify({ scripts: { good: "node proof.mjs", bad: 42, empty: " " } }),
  }).run();
  assert.equal(result.unknown.length, 4);
  assert.equal(result.entries.length, 2);
  assert(result.unknown.some(item => item.id === "partial/package.json#scripts:bad"));
});

test("invalid limits and paths input fail before candidate source access", async () => {
  const f = fixture({ "scripts/test.mjs": "true;" });
  for (const maxSourceBytes of [0, -1, Infinity, 1.5]) {
    await assert.rejects(f.run({ maxSourceBytes }), { code: "INVENTORY_INVALID_LIMIT" });
  }
  await assert.rejects(f.run({ paths: "scripts/test.mjs" }), { code: "INVENTORY_INVALID_PATHS" });
  assert.equal(f.reads.length, 0);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  parseRegressionScriptSelection,
  selectRegressionScripts,
  regressionScriptSelectionSuffix
} from "./helpers/regression-script-selection.mjs";

const manifest = JSON.parse(await readFile(new URL("../config/regression-manifest.json", import.meta.url), "utf8"));
const available = [...new Set([...manifest.smoke, ...manifest.areas["master-data"]])];
const first = available[0];
const last = available.at(-1);
let count = 0;
function check(name, run) { run(); count += 1; console.log(`PASS ${name}`); }

check("no selector preserves the entire manifest order", () => {
  assert.deepEqual(selectRegressionScripts(available, [], "area:master-data"), available);
});
check("single selector preserves the established result path", () => {
  const parsed = parseRegressionScriptSelection(["area:master-data", "--only", first]);
  assert.deepEqual(parsed, { onlyScripts: [first], remainingArgs: ["area:master-data"] });
  assert.equal(regressionScriptSelectionSuffix([first]), `-only-${first.split("/").at(-1).replace(/\.mjs$/, "")}`);
});
check("multiple selectors include every requested item once in manifest order", () => {
  const parsed = parseRegressionScriptSelection(["area:master-data", "--only", last, "--list", "--only", first]);
  assert.deepEqual(parsed.remainingArgs, ["area:master-data", "--list"]);
  assert.deepEqual(selectRegressionScripts(available, parsed.onlyScripts, "area:master-data"), [first, last]);
});
check("selector value cannot be mistaken for the tier", () => {
  const parsed = parseRegressionScriptSelection(["--only", first, "area:master-data"]);
  assert.deepEqual(parsed.remainingArgs, ["area:master-data"]);
});
for (const [name, args] of [
  ["missing path", ["--only"]], ["empty path", ["--only", ""]],
  ["whitespace path", ["--only", " "]], ["flag as path", ["--only", "--list"]],
  ["duplicate selection", ["--only", first, "--only", first]],
  ["unsupported equals syntax", [`--only=${first}`]]
]) check(`reject ${name}`, () => assert.throws(() => parseRegressionScriptSelection(args)));
check("reject another tier's or unknown script before executing a subset", () => {
  assert.throws(() => selectRegressionScripts(available, [first, "scripts/not-in-this-tier.mjs"], "area:master-data"), /not part of tier/);
});
check("multi-item evidence is distinct from full area and single-item evidence", () => {
  const suffix = regressionScriptSelectionSuffix([first, last]);
  assert.match(suffix, /^-selected-2-[a-f0-9]{16}$/);
  assert.notEqual(suffix, regressionScriptSelectionSuffix([first]));
  assert.notEqual(suffix, regressionScriptSelectionSuffix([first, available[1]]));
});
console.log(JSON.stringify({ ok: true, assertions: count, manifestScripts: available.length }));

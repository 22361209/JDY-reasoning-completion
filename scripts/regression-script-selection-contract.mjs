import assert from "node:assert/strict";
import {
  parseRegressionScriptSelection,
  selectRegressionScripts,
  regressionScriptSelectionSuffix
} from "./helpers/regression-script-selection.mjs";

const available = ["scripts/first.mjs", "scripts/middle.mjs", "scripts/last.mjs"];
const first = available[0];
const last = available.at(-1);
let count = 0;
function check(name, run) { run(); count += 1; console.log(`PASS ${name}`); }

check("no selector preserves the entire manifest order", () => {
  assert.deepEqual(selectRegressionScripts(available, [], "area:example"), available);
});
check("single selector preserves the established result path", () => {
  const parsed = parseRegressionScriptSelection(["area:example", "--only", first]);
  assert.deepEqual(parsed, { onlyScripts: [first], remainingArgs: ["area:example"] });
  assert.equal(regressionScriptSelectionSuffix([first]), `-only-${first.split("/").at(-1).replace(/\.mjs$/, "")}`);
});
check("multiple selectors include every requested item once in manifest order", () => {
  const parsed = parseRegressionScriptSelection(["area:example", "--only", last, "--list", "--only", first]);
  assert.deepEqual(parsed.remainingArgs, ["area:example", "--list"]);
  assert.deepEqual(selectRegressionScripts(available, parsed.onlyScripts, "area:example"), [first, last]);
});
check("selector value cannot be mistaken for the tier", () => {
  const parsed = parseRegressionScriptSelection(["--only", first, "area:example"]);
  assert.deepEqual(parsed.remainingArgs, ["area:example"]);
});
for (const [name, args] of [
  ["missing path", ["--only"]], ["empty path", ["--only", ""]],
  ["whitespace path", ["--only", " "]], ["flag as path", ["--only", "--list"]],
  ["duplicate selection", ["--only", first, "--only", first]],
  ["unsupported equals syntax", [`--only=${first}`]]
]) check(`reject ${name}`, () => assert.throws(() => parseRegressionScriptSelection(args)));
check("reject another tier's or unknown script before executing a subset", () => {
  assert.throws(() => selectRegressionScripts(available, [first, "scripts/not-in-this-tier.mjs"], "area:example"), /not part of tier/);
});
check("multi-item evidence is distinct from full area and single-item evidence", () => {
  const suffix = regressionScriptSelectionSuffix([first, last]);
  assert.match(suffix, /^-selected-2-[a-f0-9]{16}$/);
  assert.notEqual(suffix, regressionScriptSelectionSuffix([first]));
  assert.notEqual(suffix, regressionScriptSelectionSuffix([first, available[1]]));
});
console.log(JSON.stringify({ ok: true, assertions: count, sampleScripts: available.length }));

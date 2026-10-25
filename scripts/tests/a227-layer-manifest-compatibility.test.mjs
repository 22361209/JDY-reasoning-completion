import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { assertPreparationManifestCompatibility } from "../helpers/regression-full-preparation.mjs";

const digest = "d1b5c8d4886bef6a6d9a91d3bc9ad9e51913e09bd6541a4cdeb86a86e43f3395";
const current = JSON.parse(readFileSync(new URL("../../config/regression-manifest.json", import.meta.url), "utf8"));
const bytes = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

test("exact A227 db:a86, prior A226 and historical manifests remain compatible", () => {
  assertPreparationManifestCompatibility(bytes(current), digest);
  const a226 = structuredClone(current);
  delete a226.layers["db:a86"];
  assertPreparationManifestCompatibility(bytes(a226), digest);
  const historical = structuredClone(a226);
  delete historical.layers;
  historical.exemptions.pop();
  assertPreparationManifestCompatibility(bytes(historical), digest);
});

test("new layer admission cannot authorize unrelated membership, timeout or execution changes", () => {
  for (const change of [
    value => value.full.pop(),
    value => value.smoke.pop(),
    value => value.layers["db:a86"].tests.push("UnreviewedTest"),
    value => value.layers["db:a86"].database = false,
    value => value.layers["db:a86"].timeoutMs++,
    value => value.layers["db:a86"].reuses.pop(),
    value => value.layers.fast.timeoutMs++,
    value => value.layers["db:unreviewed"] = value.layers["db:a86"],
    value => value.exemptions.push(value.exemptions.at(-1)),
    value => value.fullExecutionAllowed = true,
  ]) {
    const modified = structuredClone(current);
    change(modified);
    assert.throws(() => assertPreparationManifestCompatibility(bytes(modified), digest), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
  }
  assert.throws(() => assertPreparationManifestCompatibility(bytes(current), "0".repeat(64)), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
  const duplicate = bytes(current).toString().replace("{", '{"version":1,');
  assert.throws(() => assertPreparationManifestCompatibility(Buffer.from(duplicate), digest), /PREPARATION_MANIFEST_DIGEST_CHANGED/);
});

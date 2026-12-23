import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const front = new URL("frontend/src/modules/master-data/", root);
const back = new URL("backend/src/main/java/com/jdy/erp/masterdata/application/", root);
const read = (base, file) => readFileSync(new URL(file, base), "utf8");
const contract = read(back, "MasterDataFields.java");
const forms = {
  product: ["product", "productMasterFields"],
  productName: ["product-name", "productNameFields"],
  productCategory: ["product-category", "productCategoryFields"],
  unit: ["unit", "unitMasterFields"],
  customer: ["customer", "customerMasterFields"],
  supplier: ["supplier", "supplierMasterFields"]
};

// Resolve the same local TS imports as Vite, without a build or node_modules.
const hook = registerHooks({
  resolve(id, context, next) {
    if (context.parentURL?.startsWith(front.href) && id.startsWith(".") && !id.endsWith(".ts")) {
      return next(id + ".ts", context);
    }
    return next(id, context);
  }
});
for (const [type, [folder, exported]] of Object.entries(forms)) {
  const file = folder + "/fields.ts";
  const fields = (await import(new URL(file, front)))[exported];
  test(type + " form matches the ordered Java write and import contract", () => {
    const block = contract.split('"' + type + '", master(')[1].split("\n        )")[0];
    const specs = new Map([...block.matchAll(/field\("(\w+)", (.+)/g)].map(([, key, spec]) => [key, spec]));
    const names = new Set(fields.map(field => field.name));
    assert.equal(names.size, fields.length);
    for (const [key, spec] of specs) {
      if (/Column\(|partnerCurrency\(/.test(spec) && !["minStockQty", "safetyStockQty", "maxStockQty"].includes(key)) {
        assert.ok(names.has(key), key);
      }
    }
    for (const field of fields) {
      const key = field.name;
      if (key === "systemNo") {
        assert.equal(field.readonly, true);
        continue;
      }
      const spec = specs.get(key);
      assert.ok(spec, key);
      assert.equal(Boolean(field.readonlyWhenEditing), spec.startsWith("createOnlyText"), key);
      assert.equal(Boolean(field.required), !field.hidden && ["code", "name", "unit", "category"].includes(key), key);
      if (field.fileDataName) {
        assert.match(specs.get(field.fileDataName), /^optionalRawText/);
        assert.equal(field.type, "file");
      } else if (spec.includes("integerColumn(")) {
        assert.equal(field.type, "number");
        assert.equal(field.step, "1");
        assert.equal(field.nonNegativeInteger, true);
        assert.equal(field.defaultValue, "0");
        assert.equal(Boolean(field.requiredWhenEditing), !spec.startsWith("resettableInteger"));
      } else if (spec.includes("flagColumn(")) {
        assert.equal(field.type, "checkbox");
        assert.equal(field.defaultValue, spec.match(/flagColumn\((true|false)\)/)[1]);
      } else if (spec.includes("decimalColumn(")) {
        assert.equal(field.type, "number");
        assert.equal(field.defaultValue, spec.match(/decimalColumn\(\d+, \d+, "(\d+)"/)?.[1]);
      } else {
        assert.ok(["text", "textarea"].includes(field.type ?? "text"));
        assert.equal(field.defaultValue, { status: "启用", defaultCurrencyCode: "CNY", unit: "PCS" }[key]);
      }
      if (type === "product" && ["category", "name"].includes(key)) {
        assert.equal(field.lookup.strict, true);
        assert.equal(field.lookup.listKey, "product-" + key + "-list");
      }
    }
    assert.doesNotMatch(read(front, file), /(?:decimalPlaces|sortNo).*defaultValue\s*:/);
  });
}
hook.deregister();

test("integer defaults and null handling stay in the field contract", () => {
  for (const file of ["MasterDataCreateService.java", "MasterDataPatchService.java",
    "MasterDataImportDefinitionRegistry.java", "../api/MasterDataController.java"]) {
    const source = read(back, file);
    assert.match(source, /MasterDataFields/);
    assert.doesNotMatch(source, /"decimalPlaces"[^\n]*,\s*"?0"?\b|productCategory.*sortNo.*(==|isNull|, 0)|sort_no = \?", 0/);
  }
  assert.match(read(back, "MasterDataPatchService.java"), /spec\.resetOnNull\(\).*spec\.integerDefault\(\)/);
  assert.match(read(back, "MasterDataCreateService.java"), /MasterDataFields\.integerValue\("unit", payload, "decimalPlaces"\)/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const front = new URL("frontend/src/modules/master-data/", root);
const back = new URL("backend/src/main/java/com/bld/erp/masterdata/application/", root);
const read = (base, file) => readFileSync(new URL(file, base), "utf8");
const contract = read(back, "MasterDataFields.java");
function javaValue(pattern) {
  const match = contract.match(pattern);
  assert.ok(match, `Missing Java contract value for ${pattern}`);
  return match[1];
}

const integerDefault = javaValue(/int integerDefault\(\)\s*\{[^}]*return (\d+);/);
const enabled = javaValue(/static final String ENABLED = "([^"]+)";/);
const currency = javaValue(/Column partnerCurrency\(\)\s*\{[^}]*, "([^"]+)"\);/);
assert.match(contract, /Column statusColumn\(\)[^}]*, ENABLED\);/);
assert.match(contract, /Column integerColumn\(\)[^}]*spec\.integerDefault\(\)/);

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
const { productDefaults } = await import(new URL("fieldContract.ts", front));
const formFields = new Map();
for (const [type, [folder, exported]] of Object.entries(forms)) {
  const file = folder + "/fields.ts";
  const fields = (await import(new URL(file, front)))[exported];
  formFields.set(type, fields);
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
      assert.equal(Boolean(field.required), !field.hidden && /^(createOnlyText|requiredText|categoryReference|requiredReference|requiredDecimal)\(/.test(spec)
        && !/statusColumn|partnerCurrency/.test(spec) && !(type === "productCategory" && key === "code"), key);
      if (field.fileDataName) {
        assert.match(specs.get(field.fileDataName), /^optionalRawText/);
        assert.equal(field.type, "file");
      } else if (spec.includes("integerColumn(")) {
        assert.equal(field.type, "number");
        assert.equal(field.step, "1");
        assert.equal(field.nonNegativeInteger, true);
        assert.equal(field.defaultValue, integerDefault);
        assert.equal(Boolean(field.requiredWhenEditing), !spec.startsWith("resettableInteger"));
      } else if (key === "isUniversal") {
        assert.equal(field.defaultValue,"true");
        assert.deepEqual(field.options.map(x=>x.value),["true","false"]);
      } else if (key === "catalogVisible") {
        assert.match(spec,/^requiredBoolean\("catalog_visible"/);
        assert.match(spec,/bool\(key,spec.label\(\),false,null\)/);
        assert.equal(field.type,"checkbox");
        assert.equal(field.defaultValue,"false");
      } else if (spec.includes("flagColumn(")) {
        assert.equal(field.type, "checkbox");
        assert.equal(field.defaultValue, spec.match(/flagColumn\((true|false)\)/)[1]);
      } else if (key === "purchaseOverReceiptPctOverride" || key === "productionOverCompletionPctOverride") {
        assert.match(spec, /^optionalDecimal\(/);
        assert.equal(field.type, "number");
        assert.deepEqual([field.min,field.max,field.step,field.defaultValue],[0,100,"0.0001",undefined]);
      } else if (/^(optionalDecimal|optionalReferencePrice)\(/.test(spec) && !spec.includes("decimalColumn(")) {
        assert.equal(field.type, "number");
        assert.equal(field.step, key === "unitVolumeCbm" ? "0.00000001" : "0.000001");
      } else if (spec.includes("decimalColumn(")) {
        assert.equal(field.type, "number");
        assert.equal(field.defaultValue, spec.match(/decimalColumn\(\d+, \d+, "(\d+)"/)?.[1]);
      } else {
        assert.ok(["text", "textarea"].includes(field.type ?? "text"));
        // Unit is a required reference in Java. Only the form supplies an initial selection.
        const fallback = spec.includes("statusColumn(") ? enabled
          : spec.includes("partnerCurrency(") ? currency
          : key === "unit" ? productDefaults.unit : undefined;
        assert.equal(field.defaultValue, fallback, key);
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

test("record save distinguishes create defaults, required edits and automatic category codes", async () => {
  const page = read(front, "MasterDataRecordPage.vue") + read(front, "useMasterLookups.ts");
  function section(start, end) {
    const from = page.indexOf("function " + start + "(");
    const to = page.indexOf("function " + end + "(", from);
    assert.ok(from >= 0 && to > from);
    return stripTypeScriptTypes(page.slice(from, to));
  }
  // Execute the page's actual required and save branches with only the surrounding Vue state stubbed.
  const save = Function("props", "localError", "emit", `
    const canSave = () => true, save = () => emit("save");
    const activeLookupField = { value: "" };
    let saveValidationSeq = 0;
    const clearInactiveFields = () => {}, isFieldDisabled = () => false, isMasterDataFieldEditable = () => true;
    ${section("conditionMatches", "clearInactiveFields")}
    ${section("isStrictLookup", "cancelPendingLookupQueries")}
    return requestSave();
  `);
  async function check(masterType, key, editing, value, expected) {
    const field = formFields.get(masterType).find(item => item.name === key);
    const error = { value: "" }, events = [];
    await save({ masterType, editing, fields: [field], form: { [key]: value } }, error, event => events.push(event));
    assert.deepEqual(events, expected ? [] : ["save"], `${masterType}.${key} = ${value}`);
    assert.equal(error.value, expected ? field.label + expected : "");
  }
  assert.ok(!formFields.get("productCategory").some(field=>field.name==="sortNo"));
  for (const valid of ["","001","1000"]) await check("productCategory","code",false,valid);
  for (const invalid of ["ABC","1e3","12-3"," 123","123 ","１２３","0".repeat(81)])
    await check("productCategory","code",false,invalid,"只能填写 1 至 80 位数字。");
  for (const [type, key] of [["unit", "decimalPlaces"], ["unit", "sortNo"]]) {
    await check(type, key, false, "");
    await check(type, key, true, "", type === "unit" ? "不能为空。" : "");
    for (const valid of ["0", "2", "2147483647"]) await check(type, key, true, valid);
    for (const bad of ["+2", "-1", "1.5", "1e2", "2147483648"]) {
      await check(type, key, true, bad, "必须为非负整数。");
    }
  }
});

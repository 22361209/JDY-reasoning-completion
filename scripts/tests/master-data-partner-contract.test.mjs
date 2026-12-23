import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { currencies } from "../../frontend/src/services/partnerMaterialPriceApi.ts";

const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const root = "backend/src/main/java/com/jdy/erp/";
const domain = root + "masterdata/application/";
const java = name => read(domain + name + ".java").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
const enumeration = (code, name) => code.match(new RegExp("enum\\s+" + name + "\\s*\\{([^}]+)\\}"))[1]
  .split(",").map(value => value.trim());

test("partner currency order and audit labels agree with backend enums", () => {
  const currency = enumeration(read(root + "shared/application/DocumentFxCalculator.java"), "Currency");
  assert.equal(new Set(currency).size, 6);
  assert.deepEqual(currencies, currency);
  const drawer = read("frontend/src/modules/master-data/partner-price/PartnerPriceAuditDrawer.vue");
  const labels = drawer.match(/const labels[^=]*=\s*\{([^}]+)\}/)[1];
  const sources = [...labels.matchAll(/(\w+):\s*"([^"]+)"/g)].map(m => m.slice(1));
  assert.deepEqual(Object.fromEntries(sources), { MANUAL: "手工", BATCH: "批量调价", IMPORT: "Excel 导入" });
  assert.deepEqual(sources.map(([key]) => key).sort(), enumeration(java("PartnerPriceRules"), "AuditSource").sort());
});

test("exact internal codes and database external keys stay separate from OE search", () => {
  const policy = java("MasterCodePolicy");
  assert.match(policy, /code\.trim\(\)/);
  assert.equal(policy.match(/partner_code_norm\(/g)?.length, 2);
  assert.match(policy, /unnest\(.+WITH ORDINALITY.+ORDER BY n/);
  assert.doesNotMatch(policy, /toUpperCase|toLowerCase|NFKC/);
  for (const name of ["MasterCodePolicy","MasterDataCreateService","MasterDataPatchService",
    "PartnerMappingRepository","PartnerPriceImportService","MasterDataImportDefinitionRegistry"]) {
    assert.doesNotMatch(java(name), /oe_key_v1|\.oe\s*\(/i, name);
  }
  assert.match(java("MasterDataCreateService"), /MasterCodePolicy\.internal\(effectivePayload\.get\("code"\)\)/);
  assert.match(java("MasterDataPatchService"), /MasterCodePolicy\.internal\(code\)/);
  assert.match(java("PartnerMappingRepository"), /MasterCodePolicy\.externalKey\(db, code\)\.isEmpty\(\)/);
  const importer = java("PartnerPriceImportService");
  assert.match(importer, /"code", "product" -> MasterCodePolicy\.importInternal\(value\)/);
  assert.match(importer, /MasterCodePolicy\.invalidImportCode\(p\.get\(key\)\)/);
  assert.match(importer, /MasterCodePolicy\.externalKeys\(db, .*p\.get\("external"\)/);
});

test("manual, workbook and adjustment calls share validation and one audit insert", () => {
  const rules = java("PartnerPriceRules");
  assert.match(rules, /Currency\.valueOf\(code\)/);
  assert.match(rules, /OperationReason\.clean\(/);
  const writer = java("PartnerPriceWriter"), adjust = java("PartnerAdjustment");
  const importer = java("PartnerPriceImportService"), audit = java("PartnerPriceAuditQuery");
  for (const code of [writer, importer, adjust]) {
    for (const call of ["priceLiteral", "validPrice", "requiredReason", ...(code === adjust ? [] : ["rateLiteral","validRate"])])
      assert.ok(code.includes("PartnerPriceRules." + call + "("), call);
  }
  assert.equal(importer.match(/PartnerPriceRules\.currency\(/g)?.length, 2);
  assert.match(importer, /PartnerPriceWriter\.put\(db,id,[\s\S]*?actor,username,batch\)/);
  assert.equal(java("PartnerMappingRepository").match(/PartnerPriceWriter\.put\(/g)?.length, 2);
  assert.match(audit, /PartnerPriceRules\.currency\(currency\)/);
  assert.match(audit, /PartnerPriceRules\.AuditSource\.valueOf\(source\)/);
  assert.match(writer, /String reason = validate\(p\)/);
  assert.match(writer, /AuditSource\.MANUAL\.name\(\)/);
  assert.match(writer, /appendAudit\(db, new Audit\(mapping, currency, batch == null \? AuditSource\.MANUAL : AuditSource\.IMPORT/);
  assert.match(adjust, /AuditSource\.BATCH\.name\(\)/);
  assert.match(adjust, /PartnerPriceWriter\.appendAudit\(db, new PartnerPriceWriter\.Audit\([\s\S]*?AuditSource\.BATCH,/);
  assert.doesNotMatch(adjust, /PartnerPriceWriter\.put\(/);
  const files = readdirSync(new URL("../../" + domain, import.meta.url)).filter(f => f.endsWith(".java"));
  const inserts = files.flatMap(f => [...java(f.slice(0,-5)).matchAll(/INSERT\s+INTO\s+md_partner_price_audit\b/gi)].map(() => f));
  assert.deepEqual(inserts, ["PartnerPriceWriter.java"]);
  const sql = writer.match(/static void appendAudit[\s\S]*?INSERT INTO md_partner_price_audit\(([^)]+)\)\s*VALUES\(([^)]+)\)/);
  assert.deepEqual(sql[1].split(",").map(s => s.trim()), [
    "mapping_id","currency_code","source","old_unit_price","old_tax_rate","old_tax_included","old_version",
    "new_unit_price","new_tax_rate","new_tax_included","new_version","reason","request_id","operator_id",
    "operator_name","confirm_zero_price","batch_id"
  ]);
  assert.deepEqual(sql[2].split(","), Array(17).fill("?"));
});

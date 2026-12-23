import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { currencies, priceReason, partnerMaterialPriceApi } from "../../frontend/src/services/partnerMaterialPriceApi.ts";

const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const root = "backend/src/main/java/com/jdy/erp/";
const domain = root + "masterdata/application/";
// Match literals before comments, including Java text blocks and TS templates.
function uncomment(source) {
  const tokens = /"""[\s\S]*?"""|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  return source.replace(tokens, token => token.startsWith("/") ? " " : token);
}
const java = name => uncomment(read(domain + name + ".java"));
const sourceRoot = "backend/src/main/java/";
const production = readdirSync(new URL("../../" + sourceRoot, import.meta.url), { recursive: true })
  .filter(file => file.endsWith(".java")).map(file => {
    const path = sourceRoot + file;
    return [path, uncomment(read(path)).replaceAll('\\"', '"')];
  });
const insert = /\bINSERT\s+INTO\s+(?:(?:"[^"]+"|[\w$]+)\s*\.\s*)?(?:"md_partner_price_audit"|md_partner_price_audit\b)/gi;

test("SQL ownership covers nested packages and quoted identifiers", () => {
  assert.equal(uncomment('/*old*/"https://a/*b*/" //old'), ' "https://a/*b*/"  ');
  assert.match('insert into "tenant"."md_partner_price_audit" (id)', insert);
  const inserts = [];
  for (const [path, code] of production) {
    for (const match of code.matchAll(insert)) inserts.push(path);
    if (path !== domain + "MasterCodePolicy.java")
      assert.doesNotMatch(code, /\bSELECT\s+(?:"?\w+"?\s*\.\s*)?"?partner_code_norm"?\s*\(/i, path);
    if (path.startsWith(root + "masterdata/") &&
        !["FitmentReads", "FitmentNormalizer"].some(name => path === domain + name + ".java"))
      assert.doesNotMatch(code, /\b(?:oe|vehicle)_key_v1\b/i, path);
    if (path.startsWith(root + "masterdata/") && !path.includes("Fitment"))
      assert.doesNotMatch(code, /\.(?:oe|vehicle)\s*\(/, path);
  }
  assert.deepEqual(inserts, [domain + "PartnerPriceWriter.java"]);
});

test("reason validation and 400 responses disclose only known messages", async t => {
  for (const raw of ["\u200b", "\u0085\u200c\ufeff", "\u200d"]) assert.throws(() => priceReason(raw), /调价原因不能为空/);
  assert.equal(priceReason("\u200b\u0085调\u200b价\ufeff"), "调\u200b价");
  assert.equal(priceReason("😀".repeat(500)).length, 1000);
  assert.throws(() => priceReason("😀".repeat(500)+"a"), /1000/);
  let message;
  t.mock.method(globalThis, "fetch", async () => Response.json({message}, {status:400}));
  const send = partnerMaterialPriceApi("customer","test",new AbortController().signal);
  for (const path of ["mappings/1/prices/CNY","adjustments/preview","adjustments/confirm"]) {
    for (message of ["调价原因不能为空","原因不能超过1000字"])
      await assert.rejects(send(path), {message, status:400});
    message = "原因不能超过1000字<script>SQL";
    await assert.rejects(send(path), e => /调价原因.*1000/.test(e.message) && !/script|SQL/.test(e.message));
  }
});

const enumeration = (code, name) => code.match(new RegExp("enum\\s+" + name + "\\s*\\{([^}]+)\\}"))[1]
  .split(",").map(value => value.trim());

test("partner currency order and audit labels agree with backend enums", () => {
  const currency = enumeration(uncomment(read(root + "shared/application/DocumentFxCalculator.java")), "Currency");
  assert.equal(new Set(currency).size, 6);
  assert.deepEqual(currencies, currency);
  const drawer = uncomment(read("frontend/src/modules/master-data/partner-price/PartnerPriceAuditDrawer.vue").match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1]);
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
  const resolver = java("PartnerPriceResolver");
  assert.match(resolver, /MasterCodePolicy\.externalKey\(db, code\)\.isEmpty\(\)/);
  assert.equal(resolver.match(/PartnerPriceRules\.SCALE/g)?.length, 2);
  assert.match(policy, /return stripUnicodeWhitespace\(value\)/);
  assert.match(java("PartnerPriceImportService"), /MasterCodePolicy\.stripUnicodeWhitespace\(value\)/);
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
  assert.doesNotMatch(rules, /DocumentFxCalculator\s*\.\s*currency\b/);
  assert.doesNotMatch(writer, /\bPrice\s*\{/);
  assert.doesNotMatch(adjust, /\b(?:Preview|Confirm)\s*\{/);
  const sql = writer.match(/static void appendAudit[\s\S]*?INSERT INTO md_partner_price_audit\(([^)]+)\)\s*VALUES\(([^)]+)\)/);
  assert.deepEqual(sql[1].split(",").map(s => s.trim()), [
    "mapping_id","currency_code","source","old_unit_price","old_tax_rate","old_tax_included","old_version",
    "new_unit_price","new_tax_rate","new_tax_included","new_version","reason","request_id","operator_id",
    "operator_name","confirm_zero_price","batch_id"
  ]);
  assert.deepEqual(sql[2].split(","), Array(17).fill("?"));
});

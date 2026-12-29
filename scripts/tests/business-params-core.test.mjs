import test from "node:test";
import assert from "node:assert/strict";
import {
  canEdit, canSave, copyParams, DEFAULT_TOLERANCE, isDirty, PERMANENT_RULES,
  previewLimit, receiptProgress, validationError
} from "../../frontend/src/modules/system/business-params/businessParamsModel.ts";

const rule = { enabled: true, ...DEFAULT_TOLERANCE };
const saved = { version: 7, defaultTimeZone: "Asia/Shanghai", purchase: rule, production: { ...rule }, directPurchaseIn: true };

test("fixed allowance, crossover, percentage and disabled switch", () => {
  for (const [original, extra, maximum] of [
    ["100", "10", "110"], ["200", "10", "210"], ["500", "25", "525"],
    ["201", "10.05", "211.05"], ["200.0019", "10", "210.0019"],
    ["200.002", "10.0001", "210.0021"]
  ]) assert.deepEqual(previewLimit(original, rule), { extra, maximum });
  assert.equal(previewLimit("100", { ...rule, enabled: false }, "100").maximum, "100");
  assert.equal(previewLimit("0", rule), null);
  assert.equal(previewLimit("-2", rule), null);
});

test("material overrides distinguish inheritance, strict zero and nonzero percentage", () => {
  for (const inherit of [undefined, null, "", " "]) assert.equal(previewLimit("500", rule, inherit).extra, "25");
  for (const zero of ["0", "0.0000"]) assert.equal(previewLimit("1", rule, zero).extra, "0");
  assert.equal(previewLimit("500", rule, "10").maximum, "550");
  assert.equal(previewLimit("1", rule, "2").maximum, "11");
  assert.equal(previewLimit("100", { ...rule, percent: "0" }).maximum, "110");
  assert.equal(previewLimit("100", { ...rule, percent: "100", pieces: "0" }).maximum, "200");
});

test("reject invalid settings, overrides and versions before save", () => {
  assert.equal(validationError(saved), "");
  for (const bad of ["", "-1", "1e1", "NaN", "Infinity", "100.0001", "0.00001"]) {
    const draft = copyParams(saved);
    draft.production.percent = bad;
    assert.ok(validationError(draft));
    assert.equal(canSave(true, false, draft, saved), false);
    if (bad) assert.equal(previewLimit("5", rule, bad), null);
  }
  for (const pieces of ["", "-1", "0.1", "123456789012345", "abc"]) {
    assert.ok(validationError({ ...saved, purchase: { ...rule, pieces } }));
  }
  for (const version of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) assert.ok(validationError({ ...saved, version }));
});

test("sum remaining quantities after clipping each line and preserve the exact overage", () => {
  const progress = [receiptProgress("100", "110"), receiptProgress("100", "90")];
  assert.equal(progress.reduce((sum, row) => sum + Number(row.remaining), 0), 10);
  assert.deepEqual(progress[0], { remaining: "0", overLabel: "+10" });
  assert.deepEqual(receiptProgress("1", "1.00"), { remaining: "0", overLabel: "" });
  assert.equal(receiptProgress("99999999999999.9998", "99999999999999.9999").overLabel, "+0.0001");
  assert.equal(receiptProgress("5", "-2"), null);
});

test("read-only, in-flight and stale snapshots cannot be edited or submitted", () => {
  const draft = copyParams(saved);
  assert.equal(isDirty(draft, saved), false);
  assert.equal(canSave(true, false, draft, saved), false);
  draft.purchase.enabled = false;
  assert.equal(saved.purchase.enabled, true);
  assert.equal(isDirty(draft, saved), true);
  for (const args of [[false, false, draft, saved], [true, true, draft, saved],
    [true, false, draft, { ...saved, version: 8 }]]) {
    assert.equal(canEdit(...args), false);
    assert.equal(canSave(...args), false);
  }
  assert.equal(canSave(true, false, draft, saved), true);
  draft.purchase.enabled = true;
  draft.purchase.percent = "5.0000";
  assert.equal(isDirty(draft, saved), false);
  draft.directPurchaseIn = false;
  assert.equal(isDirty(draft, saved), true);
});

test("permanent rules are immutable and excluded from changes", () => {
  assert.ok(isDirty({...saved,defaultTimeZone:"Europe/Berlin"},saved));
  assert.deepEqual(PERMANENT_RULES, [
    "全链永久禁止负库存", "委外入库不超在制毛坯池", "各类退货/退料永久严格 ≤ 100%"
  ]);
  assert.throws(() => { PERMANENT_RULES[0] = ""; }, TypeError);
  assert.throws(() => PERMANENT_RULES.pop(), TypeError);
  assert.deepEqual(copyParams({ ...saved, rules: [], purchase: { ...rule, rules: [] } }), saved);
});

import { accountRequest, AccountConflict, VersionConflict } from "../../frontend/src/modules/system/business-params/businessParamsApi.ts";
import { overrideAccess, overrideValue, overrideFields } from "../../frontend/src/modules/master-data/product/overrides.ts";
import { defaultSourceQty, overReceiptLabel } from "../../frontend/src/shared/ui-constitution/numberFormat.ts";

test("parameter writes carry the current account and expected version only", async t => {
  const api = accountRequest("A",new AbortController().signal,()=>"A");
  const fetch = t.mock.method(globalThis,"fetch", async () => Response.json({...saved,version:8}));
  assert.equal((await api.params(saved)).version,8);
  const [url,init]=fetch.mock.calls[0].arguments;
  assert.equal(url,"/api/system/business-params");
  assert.equal(init.headers["X-Account-Set-Id"],"A");
  assert.equal(init.method,"PUT");
  const {version, ...rest}=saved;
  assert.deepEqual(JSON.parse(init.body),{expectedVersion:version,...rest});
  fetch.mock.mockImplementation(async () => new Response(null,{status:409}));
  await assert.rejects(api.params(saved), VersionConflict);
  fetch.mock.mockImplementation(async () => new Response(null,{status:409,headers:{"X-Account-Conflict":"true"}}));
  await assert.rejects(api.params(saved), AccountConflict);
});

test("discard late tenant data during response decoding and cancelled policy reads", async t => {
  let current="A";
  const controller=new AbortController();
  const api=accountRequest(current,controller.signal,()=>current);
  const fetch=t.mock.method(globalThis,"fetch",async()=>({ok:true,json:async()=>{current="B";return saved;}}));
  await assert.rejects(api.params(),{name:"AbortError"});
  current="A";
  fetch.mock.mockImplementation(async()=>{controller.abort();return Response.json({directPurchaseIn:true});});
  await assert.rejects(api.direct(),{name:"AbortError"});
});

test("product overrides require admin access, preserve empty vs zero and enforce four places", () => {
  const fields=overrideFields.map(name=>({name}));
  assert.ok(overrideAccess(fields,false).every(field=>field.readonly));
  assert.equal(overrideAccess(fields,true),fields);
  assert.equal(overrideValue(""),null);
  for (const text of ["0","0.0001","100.0000"]) assert.equal(overrideValue(text),text);
  for (const text of ["-1","1e2","0.00001","100.0001"]) assert.throws(()=>overrideValue(text));
});

test("ordinary defaults exclude tolerance and excess badges retain separate units", () => {
  assert.equal(defaultSourceQty(100,110),"100");
  assert.equal(defaultSourceQty(100,90),"90");
  assert.equal(defaultSourceQty("10.0001","10","10"),"0.0001");
  assert.equal(defaultSourceQty(0,10),"");
  assert.equal(overReceiptLabel("10.0000 件、0 箱"),"+10 件、0 箱");
  assert.equal(overReceiptLabel("0.0001"),"+0.0001");
});

import { readFileSync } from "node:fs";
import { serializeCreateOverrides, maySetOverrides } from "../../frontend/src/modules/master-data/product/overrides.ts";
import { ParameterInputError } from "../../frontend/src/modules/system/business-params/businessParamsModel.ts";
import { validatePurchaseSources, sourceGuide } from "../../frontend/src/modules/system/business-params/businessParamsApi.ts";
import { hasReceivableQuantity } from "../../frontend/src/shared/ui-constitution/numberFormat.ts";

const source = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");

test("quick and full creation omit inherited and unauthorized product overrides", () => {
  const [purchase, production] = overrideFields;
  const create = (role, first, second, platform = false, manage = true) => {
    const payload = { code:"NEW", [purchase]:first, [production]:second };
    serializeCreateOverrides(payload, maySetOverrides({
      userRoleCode:{value:role}, isPlatformAdmin:{value:platform},
      hasPermission: permission => permission === "master.product.write" && manage
    }));
    return payload;
  };
  for (const path of ["app/App.vue","components/MaterialCreate.vue"])
    assert.match(source(path), /serializeCreateOverrides\(payload,/);
  assert.deepEqual(create("MEMBER","0","bad"), {code:"NEW"});
  assert.deepEqual(create("ADMIN","0","9",false,false), {code:"NEW"});
  assert.deepEqual(create("ADMIN",""," "), {code:"NEW"});
  assert.deepEqual(create("ADMIN","0"," 7.25 "), {code:"NEW",[purchase]:"0",[production]:"7.25"});
  assert.deepEqual(create("MEMBER","","0",true), {code:"NEW",[production]:"0"});
  assert.throws(() => create("ADMIN","5","5.00000"), /四位小数/);
});

test("parameter button hover applies only when enabled and all states meet AA", () => {
  const view = source("modules/system/business-params/BusinessParamsView.vue");
  assert.match(view,/<button type="submit" class="erp-settings-button" data-kind="confirm" :disabled="!saveable"/);
  const styles=source("components/settings.css");
  assert.match(styles,/button.erp-settings-button\[data-kind=confirm\]:enabled:hover { background: var\(--erp-color-primary-hover\); color: #fff/);
  assert.match(styles,/button.erp-settings-button\[data-kind=confirm\]:enabled { background: var\(--uc-primary\); color: #fff/);
  assert.match(styles,/button.erp-settings-button:disabled,[^{]+{[^}]*background: var\(--uc-disabled-bg\);[^}]*color: var\(--erp-color-text-disabled/);
  assert.match(source("styles/tokens.css"),/--erp-color-text-disabled: var\(--uc-disabled-text\)/);
  assert.match(source("shared/ui-constitution/constitution.css"),/--uc-primary: #095dbd/);
  assert.doesNotMatch(view,/button(?:\.primary)?:hover/);
  const luminance = hex => hex.match(/../g).reduce((sum, pair, i) => {
    const c = parseInt(pair,16)/255;
    return sum + [0.2126,0.7152,0.0722][i] * (c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
  },0);
  for (const [fg,bg] of [["ffffff","095dbd"],["ffffff","1d4ed8"],["49576a","eff2f6"]]) {
    const [dark,light] = [luminance(fg),luminance(bg)].sort((a,b)=>a-b);
    assert.ok((light+0.05)/(dark+0.05) >= 4.5);
  }
});

test("literal validation rejects invalid drafts locally and normalizes valid strings before PUT", async t => {
  const api=accountRequest("A",new AbortController().signal,()=>"A");
  const fetch=t.mock.method(globalThis,"fetch",async()=>Response.json(saved));
  for (const [field,values] of [["pieces",["10.0","10.",".0","0".repeat(15)," 10 "]],
    ["percent",[".5","5.","5.00000","0".repeat(65),"100.0001","1e2"]]]) {
    for (const value of values) {
      const draft=copyParams(saved);
      draft.production[field]=value;
      assert.equal(isDirty(draft,saved),true);
      assert.match(validationError(draft),field==="pieces" ? /生产固定件数/ : /生产比例/);
      await assert.rejects(api.params(draft), ParameterInputError);
    }
  }
  assert.equal(fetch.mock.callCount(),0);
  const draft=copyParams(saved);
  draft.purchase.percent="  "+"0".repeat(58)+"5.1000 ";
  draft.production.pieces="00000000000010";
  await api.params(draft);
  const sent=JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(sent.purchase.percent,"5.1");
  assert.equal(sent.production.pieces,"10");
  assert.equal(draft.production.pieces,"00000000000010");
  fetch.mock.mockImplementation(async()=>new Response(null,{status:400}));
  await assert.rejects(api.params(saved),ParameterInputError);
  assert.match(source("modules/system/business-params/BusinessParamsPage.vue"),/retry.value = !\(error instanceof ParameterInputError\)/);
});

test("purchase order push accepts tolerance-only and mixed-unit availability without prefilling excess", () => {
  assert.match(source("components/DataListPage.vue"),/hasReceivableQuantity\(row\)/);
  for (const value of [10,"0 件、10 箱","0.0001 件、0 箱","1,200 件、0 箱"])
    assert.equal(hasReceivableQuantity({remainingQty:"0",receivableWithTolerance:value}),true);
  for (const value of [0,"0 件、0 箱","-1 件、0 箱"])
    assert.equal(hasReceivableQuantity({remainingQty:5,receivableWithTolerance:value}),false);
  assert.equal(hasReceivableQuantity({remainingQty:"0 件、1 箱"}),true);
  assert.equal(defaultSourceQty(0,10),"");
});

test("failed direct policy read preserves drafts, permits sourced lines and retries mixed saves", async t => {
  const api=accountRequest("A",new AbortController().signal,()=>"A");
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response(null,{status:503}));
  const read=()=>api.direct().catch(()=>undefined);
  const draft={sourceOrderNo:"",lines:[{sourceOrderNo:"PO",sourceLineNo:1,qty:"2"},{qty:"4"}]};
  const before=structuredClone(draft);
  assert.equal(await read(),undefined);
  assert.equal(await validatePurchaseSources(draft,draft.lines.slice(0,1),read),"");
  assert.equal(await validatePurchaseSources({sourceOrderNo:"PO"},[{sourceLineNo:1}],read),"");
  assert.equal(fetch.mock.callCount(),1);
  assert.match(await validatePurchaseSources(draft,draft.lines,read),/重试保存/);
  fetch.mock.mockImplementation(async()=>Response.json({directPurchaseIn:false}));
  assert.equal(await validatePurchaseSources(draft,draft.lines,read),sourceGuide);
  fetch.mock.mockImplementation(async()=>Response.json({directPurchaseIn:true}));
  assert.equal(await validatePurchaseSources(draft,draft.lines,read),"");
  assert.deepEqual(draft,before);
  assert.equal(fetch.mock.callCount(),4);
  assert.match(source("modules/purchase/purchase-in/PurchaseInForm.vue"), /@click="document.refreshPolicy\(\)"/);
  assert.match(source("modules/purchase/purchase-in/usePurchaseInDocument.ts"),/if \(policy.value === undefined\) await refresh\(\)/);
});

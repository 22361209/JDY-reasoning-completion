import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../../frontend/src/services/outsourcingApi.ts";

const form = readFileSync(new URL("../../frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue", import.meta.url), "utf8");

test("missing or nonpositive quantities never request the full balance", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected request"); });
  for (const qty of ["", "  ", 0, -2, null, undefined, Infinity, NaN, 0.00001]) {
    for (const push of [api.pushOutsourcingReceipt, api.pushOutsourcingReturn, api.pushOutsourcingScrap]) {
      assert.equal((await push("W", qty)).status, 400);
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(api.validQuantity("1.0001"), true);
  assert.match(form, /!validQuantity\(lines\[0\]\?\.qty\)/);
});

test("all four pushes reload source and lines including reused drafts", async t => {
  const requests = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    requests.push([url, options?.body]);
    return Response.json(options?.method === "POST" ? { billNo: "B", reused: true }
      : { billNo: "B", version: 0, sourceBillNo: "W", lines: [{ qty: 2.25 }] });
  });
  for (const [kind, path] of [["Issue","issues"], ["Receipt","receipts"], ["Return","returns"], ["Scrap","scraps"]]) {
    const result = await api["pushOutsourcing" + kind]("W", 2.25);
    assert.equal(requests.at(-1)[0], "/api/outsourcing/" + path + "/B");
    assert.deepEqual(JSON.parse(requests.at(-2)[1]), kind === "Issue" ? {} : {qty: 2.25});
    assert.equal(result.data.sourceBillNo, "W");
    assert.equal(result.data.lines[0].qty, 2.25);
    assert.match(result.message, /复用/);
  }
});

test("a summary or failed reload never replaces detail", async t => {
  t.mock.method(globalThis, "fetch", () => Response.json({ billNo: "B" }));
  const result = await api.pushOutsourcingIssue("W");
  assert.equal(result.ok, false);
  assert.equal(result.data, undefined);
  assert.match(result.message, /重新打开/);
  assert.match(form, /applyDetail\(result.data\)/);
});

test("edit and void retain version zero and surface conflicts", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({}, {status:409});
  });
  const edit = await api.saveOutsourcingWorkOrder({ billNo: "W", expectedVersion: 0 });
  const cancel = await api.voidOutsourcingDraft("issues", "B", 0);
  assert.equal(calls[0][1].expectedVersion, 0);
  assert.deepEqual(calls[1], ["/api/outsourcing/issues/B/void", {expectedVersion:0}]);
  for (const result of [edit, cancel]) assert.match(result.message, /重新打开/);
  assert.match(form, /expectedVersion: version.value/);
});

test("only a persisted clean draft with void permission can be confirmed", () => {
  const allowed = [true, "草稿", "B", false, 0];
  assert.equal(api.canVoidDraft(...allowed), true);
  [false, "已审核", "", true, undefined].forEach((value, index) => {
    assert.equal(api.canVoidDraft(...allowed.with(index, value)), false);
  });
  assert.equal(api.canVoidDraft(true, "已作废", "B", false, 1), false);
  assert.match(form, /canVoidDraft\(hasAction\("delete"\)/);
  assert.match(form, /v-if="canVoid"[^>]*@click="voidDraft">作废草稿/);
  assert.match(form, /window.confirm/);
});

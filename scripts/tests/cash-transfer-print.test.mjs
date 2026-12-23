import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const read = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
function execute(source, bindings) {
  const body = stripTypeScriptTypes("(() => {" + source + "\n})()");
  return Function(...Object.keys(bindings), "return " + body)(...Object.values(bindings));
}

test("转账提交已加载版本，409 保留输入且不清除脏状态", async () => {
  const source = read("modules/finance/CashTransferForm.vue").split('<script setup lang="ts">')[1]
    .split("</script>")[0].replace(/^import .*$/gm, "");
  const calls = [], events = [];
  const noop = () => {};
  const state = execute(source + "\nreturn { save, accounts, form, message };", {
    defineProps: () => ({ hasPermission: () => true }), defineEmits: () => event => events.push(event),
    ref: value => ({ value }), reactive: value => value, computed: fn => ({ get value() { return fn(); } }),
    useSessionStore: noop, watch: noop, onMounted: noop, onBeforeUnmount: noop, defineExpose: noop,
    fetch: async (url, init) => {
      calls.push(JSON.parse(init.body));
      return Response.json({}, { status: 409 });
    }
  });
  state.accounts.value = ["a","b"].map(id => ({ id, currency: "CNY" }));
  Object.assign(state.form, { billNo: "Z1", version: 7, sourceAccountId: "a", targetAccountId: "b", amount: "13", remark: "未保存" });
  const before = { ...state.form };
  await state.save();
  assert.deepEqual(calls.map(call => call.expectedVersion), [7]);
  assert.deepEqual(state.form, before);
  assert.deepEqual(events, []);
  assert.match(state.message.value, /冲突.*保留/);
});

test("打印首选当前角色默认，其次公共默认，排除其他角色", () => {
  const source = read("app/App.vue").match(/function preferredPrintTemplate\([\s\S]*?\n}/)[0];
  const pick = execute(source + "\nreturn preferredPrintTemplate;", { session: { userRoleCode: { value: "SALES" } } });
  const [admin, shared, sales] = ["ADMIN", "", "SALES"].map(roleCode => ({ roleCode, isDefault: true }));
  assert.equal(pick([admin, shared, sales]), sales);
  assert.equal(pick([admin, shared, { ...sales, isDefault: false }]), shared);
  assert.equal(pick([admin]), undefined);
});

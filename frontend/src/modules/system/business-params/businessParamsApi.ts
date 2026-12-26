import { copyParams, validationError, type BusinessParams } from "./businessParamsModel.ts";

export class VersionConflict extends Error {}
export class AccountConflict extends Error {}

export function accountRequest(account: string, signal: AbortSignal, current: () => string) {
  function check() {
    if (signal.aborted || !account || current() !== account) throw new DOMException("账套请求已失效", "AbortError");
  }
  async function request(path: string, body?: object) {
    check();
    const response = await fetch(path, {
      method: body ? "PUT" : "GET", signal, cache: "no-store",
      headers: { "X-Account-Set-Id": account, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    check();
    if (response.status === 409 && response.headers.get("X-Account-Conflict") === "true")
      throw new AccountConflict("账套已切换，请刷新工作台后重试。");
    if (response.status === 409 && body) throw new VersionConflict("参数已被修改，请重读最新版本。");
    if (!response.ok) throw new Error(response.status === 403 ? "当前账号没有操作权限。" : "业务参数请求失败，请重试。");
    const result = await response.json();
    check();
    return result;
  }
  return {
    async params(input?: BusinessParams) {
      const {version, ...fields} = input ? copyParams(input) : {version:0};
      const result = await request("/api/system/business-params", input ? {...fields, expectedVersion:version} : undefined);
      check();
      if (!Number.isSafeInteger(result?.version) || result.version < 0 || validationError(result))
        throw new Error("账套参数格式有误，请重读。");
      return copyParams(result);
    },
    async direct() {
      const result = await request("/api/purchase-ins/policy/direct");
      check();
      if (typeof result?.directPurchaseIn !== "boolean") throw new Error("请重新读取采购入库规则。");
      return result.directPurchaseIn as boolean;
    }
  };
}

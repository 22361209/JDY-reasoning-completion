import { normalizedParams, ParameterInputError, copyParams, validationError, type BusinessParams } from "./businessParamsModel.ts";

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
    if (body && response.status === 400) throw new ParameterInputError("请检查参数格式，比例限 0 至 100 且最多四位小数，件数须为 14 位以内的非负整数。");
    if (!response.ok) throw new Error(response.status === 403 ? "当前账号没有操作权限。" : "业务参数请求失败，请重试。");
    const result = await response.json();
    check();
    return result;
  }
  return {
    async params(input?: BusinessParams) {
      const {version, ...fields} = input ? normalizedParams(input) : {version:0};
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

export const policyUnavailable = "无法读取采购入库规则，草稿已保留，请重试保存。";
export const sourceGuide = "本账套须通过「选源单」选择采购订单，每行均需关联订单。";

export async function validatePurchaseSources(
  form: { sourceOrderNo?: string; redSourceBillNo?: string },
  lines: readonly { sourceOrderNo?: string; sourceLineNo?: number }[],
  read: () => Promise<boolean | undefined>
) {
  if (form.redSourceBillNo || lines.every(line =>
    (line.sourceOrderNo?.trim() || form.sourceOrderNo?.trim()) && line.sourceLineNo)) return "";
  const allowed = await read();
  return allowed === undefined ? policyUnavailable : allowed ? "" : sourceGuide;
}

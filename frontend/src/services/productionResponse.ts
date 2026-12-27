/** Only trusted structured business errors may reach the production workspace. */
export async function productionResponse(response: Response, path: string) {
  const status = response.status;
  const failure = (message: string, versionConflict = false) => ({ok:false,status,message,versionConflict,data:undefined});
  if (status === 409 && response.headers.get("X-Account-Conflict") === "true")
    return { ...failure("账套已切换，请重新打开单据。"), accountConflict:true };
  if (status === 401) return failure("登录已失效，请重新登录。");
  if (status === 403) return failure("无权执行此操作。");
  if (status >= 500) return failure("服务暂时不可用，请稍后再试。");
  const invalid = failure("响应格式异常，请核对单据状态。");
  if (!/\bjson\b/i.test(response.headers.get("content-type") ?? "")) return invalid;
  try {
    const data = /\/(?:tasks|material-scraps|material-issues|material-returns|product-ins|material-issue-preview|materialIssue|materialReturn|productIn)(?:\/|\?|$)/.test(path)
      ? JSON.parse(await response.text(), (key, value, context?: {source?: string}) =>
          typeof value === "number" && /^(?:qty|.*Qty|stockAvailable|stockOnHand|stockReserved|stockInTransit|approvedSupplementLimit|unitWithLoss|lossRate)$/.test(key)
            ? context?.source ?? String(value) : value)
      : await response.json() as Record<string, unknown>;
    if (!data || typeof data !== "object" || Array.isArray(data)) return invalid;
    if (response.ok) return {ok:true,status,message:"",versionConflict:false,data};
    if (status === 409 && data.code === "PRODUCTION_VERSION_CONFLICT")
      return failure("版本冲突，已保留当前编辑。请对照新版后决定是否重载。",true);
    const message = data.reason ?? data.message ?? data.detail;
    const httpStatus = /^(?:\d{3}(?:\s+[a-z_]+)?|(?:\d{3}\s+)?(?:Bad Request|Conflict|Forbidden|Unauthorized|Not Found|Service Unavailable|Internal Server Error|Method Not Allowed|Locked|Unprocessable (?:Entity|Content)|Bad Gateway|Gateway Timeout|Request Timeout|Too Many Requests|Unsupported Media Type|Not Acceptable|Gone|Precondition Failed|Payload Too Large|Not Implemented))$/i;
    const safe = typeof message === "string" && message.trim() && !httpStatus.test(message.trim())
      && !/<[^>]*>|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(message) ? message.trim() : "生产单据处理失败。";
    return failure(status === 409 && path.startsWith("/api/production/boms") ? "BOM 操作冲突，请刷新核对。" + safe : safe);
  } catch { return invalid; }
}

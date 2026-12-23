// Retain only the digest of an unacknowledged command. Never replay a write automatically.
const attempts = new Map<string, { digest: string; requestId: string }>();
let epoch = 0;
export function resetProductionDraft(type: string) {
  const resource: Record<string,string> = {
    productionPlan:"plans", productionTask:"tasks", materialIssue:"material-issues",
    materialReturn:"material-returns", materialScrap:"material-scraps", productIn:"product-ins"
  };
  const base = "/api/production/" + resource[type];
  for (const key of attempts.keys()) {
    if (key === base || key.startsWith(base + "/")) attempts.delete(key);
  }
}
export function resetProductionAttempts() {
  epoch++;
  attempts.clear();
}
export async function productionAttempt(path: string, body: Record<string, unknown>) {
  const start = epoch;
  const { requestId: supplied, ...command } = body;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(command)));
  if (start !== epoch) throw new Error("操作上下文已变化");
  const digest = Array.from(new Uint8Array(bytes)).join(".");
  const previous = attempts.get(path);
  const requestId = previous?.digest === digest ? previous.requestId
    : typeof supplied === "string" && supplied ? supplied : crypto.randomUUID();
  attempts.set(path, { digest, requestId });
  return {
    body: { ...command, requestId },
    settle() {
      if (attempts.get(path)?.requestId === requestId) attempts.delete(path);
    }
  };
}

export function productionDraftId(): string {
  return crypto.randomUUID();
}

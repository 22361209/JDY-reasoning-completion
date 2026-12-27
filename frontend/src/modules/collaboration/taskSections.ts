export const taskSections = {
  inbox: "别人发起给我的任务",
  sent: "我发起的任务",
  notices: "我关注的消息"
};
export type TaskSection = keyof typeof taskSections;
type SectionRow = { issuerDisplayName?: string | null; intent: string; createdAt?: string };

// Watch and quality alerts are system-issued TODOs in inbox, not NOTICEs.
// Keep the server's identity and permission filters, including outgoing notices.
export async function sectionPage<T extends SectionRow>(
  section: TaskSection, page: number, status: string, read: (query: URLSearchParams) => Promise<T[]>
) {
  const size = 30;
  const sources: TaskSection[] = section === "notices" ? ["inbox", "notices"] : [section];
  const batches = await Promise.all(sources.map(async box => {
    const query = new URLSearchParams({ box, page: String(page), size: String(size) });
    if (status) query.set("status", status);
    const rows = await read(query);
    return {
      more: rows.length === size,
      rows: box !== "inbox" ? rows : rows.filter(row => {
        const system = !row.issuerDisplayName || row.intent === "READY" || row.intent === "ARRIVAL";
        return system === (section === "notices");
      })
    };
  }));
  // Never infer exhaustion from the filtered length. A whole page can be alerts.
  const rows = batches.flatMap(batch => batch.rows);
  if (section === "notices") {
    const urgent = (row: T) => row.intent === "READY" || row.intent === "ARRIVAL";
    rows.sort((a, b) => Number(urgent(b)) - Number(urgent(a)) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  }
  return { rows, more: page < 200 && batches.some(batch => batch.more) };
}

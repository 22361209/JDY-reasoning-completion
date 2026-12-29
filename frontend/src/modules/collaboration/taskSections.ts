export const taskSections = {
  inbox: "别人发起给我的任务",
  sent: "我发起的任务",
  notices: "我关注的消息"
};
export type TaskSection = keyof typeof taskSections;
export type TaskPage<T> = { rows: T[]; total: number };

export async function sectionPage<T>(
  section: TaskSection, page: number, status: string, read: (query: URLSearchParams) => Promise<TaskPage<T>>
) {
  const size = 30;
  const query = new URLSearchParams({ section: section === "inbox" ? "assigned" : section, page: String(page), size: String(size) });
  if (status) query.set("status", status);
  const { rows, total } = await read(query);
  return { rows, total, more: page < 200 && page * size < total };
}

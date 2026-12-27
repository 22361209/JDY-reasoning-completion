import type { TableColumnFilter } from "../table/useColumnFilters";

export type AuditChoice = "全部" | "待审核" | "已审核";
type Filters = Record<string, TableColumnFilter>;

// BOM status is enablement. A production task's status describes material progress.
function separateAuditField(list: string) {
  return list === "bom-list" || list === "production-task-form-list";
}

function choiceFor(value: string) {
  if (["草稿", "未审核", "DRAFT"].includes(value)) return "待审核";
  if (["已审核", "AUDITED", "APPROVED"].includes(value)) return "已审核";
}

export function activeAuditChoice(list: string, status: string, filters: Filters): AuditChoice | undefined {
  const separate = separateAuditField(list);
  const filter = separate ? filters.auditStatus : filters.status ?? filters.auditStatus;
  if (filter) return filter.operator === "等于" ? choiceFor(filter.value) : undefined;
  if (!separate && status) return choiceFor(status);
  return "全部";
}

export function selectAuditChoice(list: string, choice: AuditChoice, query: { status: string }, filters: Filters) {
  const separate = separateAuditField(list);
  delete filters.auditStatus;
  if (list !== "bom-list") {
    query.status = "";
    delete filters.statusCode;
    // Migrate the old task quick filter without dropping an independent progress filter.
    if (!separate || (filters.status?.operator === "等于" && choiceFor(filters.status.value))) {
      delete filters.status;
    }
  }
  if (choice === "全部") return;
  const value = choice === "已审核" ? "已审核" : separate ? "未审核" : "草稿";
  filters[separate ? "auditStatus" : "status"] = { operator: "等于", value };
}

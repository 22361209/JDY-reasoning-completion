import type { ListQuery } from "../../services/listApi";

export interface PendingTodoContext {
  label: string;
  revision: number;
}

export interface HomePendingTodoDefinition {
  entryId: string;
  listKey: string;
  label: string;
}

export const homePendingTodoDefinitions: readonly HomePendingTodoDefinition[] = [
  { entryId: "purchase-order-form", listKey: "purchase-order-form-list", label: "采购待到货" },
  { entryId: "sales-order-form", listKey: "sales-order-form-list", label: "销售待发货" },
  { entryId: "production-task-form", listKey: "production-task-form-list", label: "生产未完工" }
];

// Counts and the destination list send the same named, server-owned predicate.
export function pendingTodoColumnFilters(): NonNullable<ListQuery["columnFilters"]> {
  return { pendingTodo: { operator: "等于", value: "true" } };
}

export function pendingTodoCountQuery(): ListQuery {
  return { keyword: "", page: 1, pageSize: 1, view: "header", columnFilters: pendingTodoColumnFilters() };
}

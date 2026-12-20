import { useColumnFilters, type TableColumnFilter } from "./useColumnFilters";

export interface ListFilterColumn {
  field: string;
}

export function useListColumnFilters<TColumn extends ListFilterColumn>(afterFilterChange: () => void) {
  const filters = useColumnFilters<TColumn>(() => "", column => column.field);
  const { columnFilters } = filters;
  function applyColumnFilter() {
    filters.applyColumnFilter();
    afterFilterChange();
  }
  function clearColumnFilter() {
    filters.clearColumnFilter();
    afterFilterChange();
  }

  function snapshotColumnFilters() {
    return Object.fromEntries(Object.entries(columnFilters).map(([field, filter]) => [field, { ...filter }]));
  }

  function replaceColumnFilters(nextFilters: Record<string, TableColumnFilter>) {
    Object.keys(columnFilters).forEach((field) => delete columnFilters[field]);
    Object.entries(nextFilters).forEach(([field, filter]) => {
      columnFilters[field] = { ...filter };
    });
  }

  return { ...filters, applyColumnFilter, clearColumnFilter, snapshotColumnFilters, replaceColumnFilters };
}

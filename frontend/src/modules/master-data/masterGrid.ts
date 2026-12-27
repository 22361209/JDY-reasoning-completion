import type { TableCoreColumn } from "../../components/table/TableCore.vue";

type Field = [key: string, title: string, width: number, align?: TableCoreColumn["align"]];

export function masterColumns(...fields: Field[]): TableCoreColumn[] {
  return fields.map(([key, title, width, align]) => ({
    key, title, width, align,
    headerMinWidth: Math.min(width, 44 + Array.from(title).length * 12)
  }));
}

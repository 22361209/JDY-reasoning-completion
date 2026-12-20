import { nextTick } from "vue";
import type TableCore from "../table/TableCore.vue";

const editable = "input:not(:disabled):not([readonly])";

function focusInput(input?: HTMLInputElement | null) {
  if (!input) return false;
  input.focus();
  input.select();
  return true;
}

/** Follow rendered cells, including the current column order and per-line edit locks. */
export function focusNextEntryCell(input: HTMLInputElement) {
  const row = input.closest("tr");
  if (!row) return false;
  const inputs = Array.from(row.querySelectorAll<HTMLInputElement>(editable));
  const index = inputs.indexOf(input);
  return index >= 0 && focusInput(inputs[index + 1]);
}

export function focusAdjacentEntryRow(input: HTMLInputElement, direction: 1 | -1, firstCell = false) {
  const row = input.closest("tr");
  const rows = row?.closest("tbody")?.rows;
  const column = input.closest("td")?.cellIndex;
  if (!row || !rows || column == null) return;
  for (let index = row.sectionRowIndex + direction; index >= 0 && index < rows.length; index += direction) {
    const target = rows[index];
    if (target.style.display === "none") continue;
    const container = firstCell ? target : target.cells[column];
    if (focusInput(container?.querySelector<HTMLInputElement>(editable))) return;
  }
}

export async function focusAfterEntrySelector(selectorId: string) {
  await nextTick();
  const input = document.querySelector<HTMLInputElement>(`input[data-entry-selector="${CSS.escape(selectorId)}"]`);
  if (input && !focusNextEntryCell(input)) focusAdjacentEntryRow(input, 1, true);
}

/** Reveal an insert only after the parent has actually accepted it. */
export async function insertAndFocusEntryRow(
  grid: InstanceType<typeof TableCore> | null,
  lines: object[],
  index: number,
  insert: () => void
) {
  const length = lines.length;
  const previous = lines[index];
  insert();
  const line = lines[index];
  if (!grid || lines.length !== length + 1 || !line || line === previous) return;
  if (!grid.rowVisible(line, index)) grid.clearFilters();
  await nextTick();
  if (lines[index] !== line) return;
  const body = (grid.$el as HTMLElement | null)?.querySelector("tbody");
  focusInput(body?.rows[index]?.querySelector<HTMLInputElement>(editable));
}

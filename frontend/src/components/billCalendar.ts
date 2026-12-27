// Local calendar dates must not shift when converted to or from UTC.
export function formatDateValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4,"0")}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
}

export function parseDateInput(value: string) {
  const match = value.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return year && date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export function normalizeDateInput(value?: string) {
  const date = parseDateInput(value || "");
  return date ? formatDateValue(date) : "";
}

export function monthDays(month: Date) {
  const day = new Date(month);
  day.setDate(1);
  day.setDate(1 - (day.getDay() + 6) % 7);
  return Array.from({ length: 42 }, () => {
    const cell = {
      value: formatDateValue(day), label: day.getDate(),
      inMonth: day.getMonth() === month.getMonth(),
      disabled: day.getFullYear() < 1 || day.getFullYear() > 9999
    };
    day.setDate(day.getDate() + 1);
    return cell;
  });
}

export function calendarPosition(anchor: DOMRect, panel: DOMRect, width: number, height: number) {
  const below = anchor.bottom + 4;
  const above = anchor.top - panel.height - 4;
  const top = below + panel.height <= height - 8 ? below : above;
  return {
    left: Math.max(8, Math.min(anchor.left, width - panel.width - 8)),
    top: Math.max(8, Math.min(top, height - panel.height - 8))
  };
}

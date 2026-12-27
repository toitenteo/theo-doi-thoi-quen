export const DAY_SHORT_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

const WEEKDAYS_VI = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

export function toDateKey(dateObj: Date): string {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayKey(): string {
  return toDateKey(new Date());
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(dateObj: Date, delta: number): Date {
  const copy = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  copy.setDate(copy.getDate() + delta);
  return copy;
}

export function addDaysToKey(dateKey: string, delta: number): string {
  return toDateKey(addDays(parseDateKey(dateKey), delta));
}

export function getMondayOfWeek(dateObj: Date): Date {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const day = d.getDay(); // 0 = CN, 1 = T2...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

/** Returns ISO weekday index 1 (Mon) .. 7 (Sun) */
export function getIsoWeekday(dateObj: Date): number {
  const day = dateObj.getDay();
  return day === 0 ? 7 : day;
}

export function toMonthKey(dateOrKey: Date | string): string {
  if (typeof dateOrKey === 'string') {
    return dateOrKey.slice(0, 7);
  }
  const y = dateOrKey.getFullYear();
  const m = String(dateOrKey.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function toWeekKey(dateOrKey: Date | string): string {
  const d = typeof dateOrKey === 'string' ? parseDateKey(dateOrKey) : dateOrKey;
  const monday = getMondayOfWeek(d);
  // ISO week number
  const target = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const firstMon = getMondayOfWeek(firstThursday);
  const weekNum = 1 + Math.round((monday.getTime() - firstMon.getTime()) / (7 * 86400000));
  return `${target.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

export function formatDateViLong(dateOrKey: Date | string): string {
  const d = typeof dateOrKey === 'string' ? parseDateKey(dateOrKey) : dateOrKey;
  return `${WEEKDAYS_VI[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}/${String(
    d.getMonth() + 1
  ).padStart(2, '0')}/${d.getFullYear()}`;
}

export function formatDateViShort(dateKey: string): string {
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

export function formatDateDayMonth(dateKey: string): string {
  const [, m, d] = dateKey.split('-');
  return `${d}/${m}`;
}

export function formatMonthVi(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  return `Tháng ${Number(m)}/${y}`;
}

export function addMonthsToMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return toMonthKey(d);
}

export function getMonthDateRange(year: number, monthIndex0: number): { start: Date; end: Date } {
  return {
    start: new Date(year, monthIndex0, 1),
    end: new Date(year, monthIndex0 + 1, 0),
  };
}

export function getMonthGridDays(year: number, monthIndex0: number): (Date | null)[] {
  const first = new Date(year, monthIndex0, 1);
  const last = new Date(year, monthIndex0 + 1, 0);
  const leading = getIsoWeekday(first) - 1; // 0 for Mon .. 6 for Sun
  const cells: (Date | null)[] = [];
  for (let i = 0; i < leading; i++) cells.push(null);
  for (let day = 1; day <= last.getDate(); day++) {
    cells.push(new Date(year, monthIndex0, day));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function timeStringToMinutes(timeStr?: string | null): number | null {
  if (!timeStr || !/^\d{2}:\d{2}$/.test(timeStr)) return null;
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTimeString(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function uid(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

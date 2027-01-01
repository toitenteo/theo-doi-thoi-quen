import {
  buildLogLookup,
  computeGoalProgressPct,
  computeKeyResultProgress,
  getDateRangeForGoalPeriod,
  isHabitScheduledOnDate,
  type ComputedKeyResultProgress,
  type LogLookup,
} from '../db/calculations';
import type {
  DiaryEntry,
  EntryStatus,
  EntryType,
  GoalObjective,
  GoalStatus,
  Habit,
  HabitFrequency,
  HabitLog,
  JournalEntry,
  KeyResult,
  MediaBlobRecord,
  PeriodicReview,
} from '../db/schema';
import type { TimeOfDay } from './constants';
import {
  addDays,
  addMonthsToMonthKey,
  DAY_SHORT_VI,
  formatDateViShort,
  formatMonthVi,
  getMondayOfWeek,
  toDateKey,
  toMonthKey,
} from './date';

export type ExportRangePreset = 'this_month' | 'this_quarter' | 'this_year' | 'custom' | 'all';

export interface ExportDateRange {
  preset: ExportRangePreset;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  label: string;
}

export interface BlankPageConfig {
  habitTracker: number;
  dailyLog: number;
  reviewNote: number;
}

export const DEFAULT_BLANK_PAGES: BlankPageConfig = {
  habitTracker: 1,
  dailyLog: 2,
  reviewNote: 1,
};

export interface NotebookExportOptions {
  format: 'a4' | 'a5';
  paperTheme: 'warm' | 'clean';
  includeAiFeedback: boolean;
  includeDiary?: boolean;
  includeBlankPages: boolean;
  blankPages: BlankPageConfig;
  bookTitle: string;
  authorName: string;
}

export interface ExcelExportOptions {
  bookTitle: string;
  authorName: string;
}

export interface ExportPrefs {
  bookTitle: string;
  authorName: string;
}

export const EXPORT_PREFS_STORAGE_KEY = 'bujohabit_export_prefs_v2';

export interface ExportRawSnapshot {
  habits: Habit[];
  habitLogs: HabitLog[];
  entries: JournalEntry[];
  goals: GoalObjective[];
  keyResults: KeyResult[];
  reviews: PeriodicReview[];
  diaryEntries?: DiaryEntry[];
  mediaBlobs?: MediaBlobRecord[];
}

export interface ExportGoalItem {
  goal: GoalObjective;
  progressPct: number;
  keyResults: Array<{
    kr: KeyResult;
    progress: ComputedKeyResultProgress;
  }>;
}

export interface ExportDataset {
  range: ExportDateRange;
  generatedAt: string;
  habits: Habit[];
  activeHabits: Habit[];
  allHabitsById: Map<string, Habit>;
  habitLogs: HabitLog[];
  logLookup: LogLookup;
  dailyEntries: JournalEntry[];
  dailyDates: string[];
  futureEntries: JournalEntry[];
  inboxEntries: JournalEntry[];
  months: string[];
  goals: ExportGoalItem[];
  allKeyResultsById: Map<string, KeyResult>;
  reviews: PeriodicReview[];
  diaryEntries: DiaryEntry[];
  mediaById: Map<string, MediaBlobRecord>;
  allEntriesForStats: JournalEntry[];
  allLogsForStats: HabitLog[];
}

const TIME_ORDER: Record<TimeOfDay, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  anytime: 3,
};

export function loadExportPrefs(): ExportPrefs {
  const fallback: ExportPrefs = { bookTitle: 'Sổ Bullet Journal', authorName: '' };
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(EXPORT_PREFS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ExportPrefs>;
    return {
      bookTitle: typeof parsed.bookTitle === 'string' && parsed.bookTitle.trim()
        ? parsed.bookTitle
        : fallback.bookTitle,
      authorName: typeof parsed.authorName === 'string' ? parsed.authorName : '',
    };
  } catch {
    return fallback;
  }
}

export function saveExportPrefs(prefs: ExportPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(EXPORT_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function getMonthStartEnd(monthKey: string): { startDate: string; endDate: string } {
  const [y, m] = monthKey.split('-').map(Number);
  const start = new Date(y, (m || 1) - 1, 1);
  const end = new Date(y, m || 1, 0);
  return { startDate: toDateKey(start), endDate: toDateKey(end) };
}

export function listMonthsInclusive(startMonth: string, endMonth: string): string[] {
  if (!startMonth || !endMonth || startMonth > endMonth) return [];
  const result: string[] = [];
  let cursor = startMonth;
  for (let i = 0; i < 240; i++) {
    result.push(cursor);
    if (cursor >= endMonth) break;
    cursor = addMonthsToMonthKey(cursor, 1);
  }
  return result;
}

/** Returns ISO week date range (Mon..Sun) for a key like '2026-W52' */
export function getIsoWeekDateRange(weekKey: string): { startDate: string; endDate: string } | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!match) return null;
  const year = Number(match[1]);
  const weekNum = Number(match[2]);
  if (!year || weekNum < 1 || weekNum > 53) return null;
  const jan4 = new Date(year, 0, 4);
  const firstMon = getMondayOfWeek(jan4);
  const mon = addDays(firstMon, (weekNum - 1) * 7);
  const sun = addDays(mon, 6);
  return { startDate: toDateKey(mon), endDate: toDateKey(sun) };
}

export function getReviewDateRange(review: Pick<PeriodicReview, 'periodType' | 'periodKey'>): {
  startDate: string;
  endDate: string;
} | null {
  if (review.periodType === 'month') {
    if (!/^\d{4}-\d{2}$/.test(review.periodKey)) return null;
    return getMonthStartEnd(review.periodKey);
  }
  return getIsoWeekDateRange(review.periodKey);
}

export function getReviewMonthKey(review: Pick<PeriodicReview, 'periodType' | 'periodKey'>): string {
  if (review.periodType === 'month') return review.periodKey;
  const range = getIsoWeekDateRange(review.periodKey);
  return range ? range.endDate.slice(0, 7) : review.periodKey.slice(0, 7);
}

export function resolveDateRange(
  preset: ExportRangePreset,
  customStart: string,
  customEnd: string,
  snapshot: Pick<ExportRawSnapshot, 'entries' | 'habitLogs' | 'diaryEntries'>,
  refDate: Date = new Date()
): ExportDateRange {
  const year = refDate.getFullYear();
  const monthIdx = refDate.getMonth();

  if (preset === 'this_month') {
    const startDate = toDateKey(new Date(year, monthIdx, 1));
    const endDate = toDateKey(new Date(year, monthIdx + 1, 0));
    return {
      preset,
      startDate,
      endDate,
      label: formatMonthVi(toMonthKey(refDate)),
    };
  }

  if (preset === 'this_quarter') {
    const quarter = Math.floor(monthIdx / 3) + 1;
    const startMonth = (quarter - 1) * 3;
    const startDate = toDateKey(new Date(year, startMonth, 1));
    const endDate = toDateKey(new Date(year, startMonth + 3, 0));
    return {
      preset,
      startDate,
      endDate,
      label: `Quý ${quarter}/${year}`,
    };
  }

  if (preset === 'this_year') {
    return {
      preset,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      label: `Năm ${year}`,
    };
  }

  if (preset === 'custom') {
    const fallbackStart = toDateKey(new Date(year, monthIdx, 1));
    const fallbackEnd = toDateKey(new Date(year, monthIdx + 1, 0));
    let s = /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : fallbackStart;
    let e = /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : fallbackEnd;
    if (s > e) {
      [s, e] = [e, s];
    }
    return {
      preset,
      startDate: s,
      endDate: e,
      label: `${formatDateViShort(s)} – ${formatDateViShort(e)}`,
    };
  }

  // 'all'
  let minKey: string | null = null;
  let maxKey: string | null = null;
  const consider = (key?: string | null) => {
    if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
    if (!minKey || key < minKey) minKey = key;
    if (!maxKey || key > maxKey) maxKey = key;
  };

  for (const e of snapshot.entries) {
    if (!e.deletedAt && e.dateKey) consider(e.dateKey);
  }
  for (const l of snapshot.habitLogs) {
    if (!l.deletedAt && l.value > 0) consider(l.dateKey);
  }
  for (const d of snapshot.diaryEntries ?? []) {
    if (!d.deletedAt && d.dateKey) consider(d.dateKey);
  }

  if (!minKey || !maxKey) {
    const startDate = toDateKey(new Date(year, monthIdx, 1));
    const endDate = toDateKey(new Date(year, monthIdx + 1, 0));
    return {
      preset: 'all',
      startDate,
      endDate,
      label: `Toàn bộ (${formatMonthVi(toMonthKey(refDate))})`,
    };
  }

  return {
    preset: 'all',
    startDate: minKey,
    endDate: maxKey,
    label: `Toàn bộ (${formatDateViShort(minKey)} – ${formatDateViShort(maxKey)})`,
  };
}

function compareEntriesWithinDay(a: JournalEntry, b: JournalEntry): number {
  if (a.isMIT !== b.isMIT) return a.isMIT ? -1 : 1;
  const aHasTime = Boolean(a.startTime);
  const bHasTime = Boolean(b.startTime);
  if (aHasTime !== bHasTime) return aHasTime ? -1 : 1;
  if (a.startTime && b.startTime && a.startTime !== b.startTime) {
    return a.startTime.localeCompare(b.startTime);
  }
  const ta = TIME_ORDER[a.timeOfDay] ?? 3;
  const tb = TIME_ORDER[b.timeOfDay] ?? 3;
  if (ta !== tb) return ta - tb;
  return (a.createdAt || '').localeCompare(b.createdAt || '');
}

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && aEnd >= bStart;
}

export function collectExportDataset(
  snapshot: ExportRawSnapshot,
  range: ExportDateRange,
  generatedAt: string = new Date().toISOString()
): ExportDataset {
  const habits = snapshot.habits
    .filter((h) => !h.deletedAt)
    .sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  const activeHabits = habits.filter((h) => !h.archived);
  const allHabitsById = new Map(habits.map((h) => [h.id, h]));

  const allLiveEntries = snapshot.entries.filter((e) => !e.deletedAt);
  const allLiveLogs = snapshot.habitLogs.filter((l) => !l.deletedAt);

  const habitLogs = allLiveLogs
    .filter((l) => l.dateKey >= range.startDate && l.dateKey <= range.endDate)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  const logLookup = buildLogLookup(habitLogs);

  const dailyEntries = allLiveEntries
    .filter((e) => e.dateKey && e.dateKey >= range.startDate && e.dateKey <= range.endDate)
    .sort((a, b) => {
      const cmp = (a.dateKey || '').localeCompare(b.dateKey || '');
      if (cmp !== 0) return cmp;
      return compareEntriesWithinDay(a, b);
    });

  const dailyDates = Array.from(new Set(dailyEntries.map((e) => e.dateKey!).filter(Boolean))).sort();

  const futureEntries = allLiveEntries
    .filter((e) => e.status === 'scheduled' && Boolean(e.futureMonth))
    .sort((a, b) => {
      const cmp = (a.futureMonth || '').localeCompare(b.futureMonth || '');
      if (cmp !== 0) return cmp;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  const inboxEntries = allLiveEntries
    .filter((e) => !e.dateKey && !e.futureMonth)
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

  const months = listMonthsInclusive(range.startDate.slice(0, 7), range.endDate.slice(0, 7));

  const liveGoals = snapshot.goals
    .filter((g) => !g.deletedAt)
    .sort((a, b) => {
      const p = a.periodKey.localeCompare(b.periodKey);
      if (p !== 0) return p;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  const liveKrs = snapshot.keyResults.filter((kr) => !kr.deletedAt);
  const allKeyResultsById = new Map(liveKrs.map((kr) => [kr.id, kr]));

  const filteredGoals = liveGoals.filter((goal) => {
    if (range.preset === 'all') return true;
    if (goal.status === 'active') return true;
    const gr = getDateRangeForGoalPeriod(goal.periodKey);
    return rangesOverlap(gr.startKey, gr.endKey, range.startDate, range.endDate);
  });

  const goals: ExportGoalItem[] = filteredGoals.map((goal) => {
    const goalKrs = liveKrs.filter((kr) => kr.goalId === goal.id);
    return {
      goal,
      progressPct: computeGoalProgressPct(goal, liveKrs, habits, allLiveLogs, allLiveEntries),
      keyResults: goalKrs.map((kr) => ({
        kr,
        progress: computeKeyResultProgress(kr, goal, habits, allLiveLogs, allLiveEntries),
      })),
    };
  });

  const reviews = snapshot.reviews
    .filter((r) => !r.deletedAt)
    .filter((r) => {
      if (range.preset === 'all') return true;
      const rr = getReviewDateRange(r);
      if (!rr) return true;
      return rangesOverlap(rr.startDate, rr.endDate, range.startDate, range.endDate);
    })
    .sort((a, b) => {
      const ar = getReviewDateRange(a);
      const br = getReviewDateRange(b);
      if (ar && br && ar.startDate !== br.startDate) {
        return ar.startDate.localeCompare(br.startDate);
      }
      if (a.periodKey !== b.periodKey) return a.periodKey.localeCompare(b.periodKey);
      return a.periodType.localeCompare(b.periodType);
    });

  const diaryEntries = (snapshot.diaryEntries ?? [])
    .filter((d) => !d.deletedAt && d.dateKey >= range.startDate && d.dateKey <= range.endDate)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const mediaById = new Map<string, MediaBlobRecord>();
  for (const m of snapshot.mediaBlobs ?? []) {
    if (!m.deletedAt) {
      mediaById.set(m.id, m);
    }
  }

  return {
    range,
    generatedAt,
    habits,
    activeHabits,
    allHabitsById,
    habitLogs,
    logLookup,
    dailyEntries,
    dailyDates,
    futureEntries,
    inboxEntries,
    months: months.length > 0 ? months : [toMonthKey(new Date())],
    goals,
    allKeyResultsById,
    reviews,
    diaryEntries,
    mediaById,
    allEntriesForStats: allLiveEntries,
    allLogsForStats: allLiveLogs,
  };
}

export function formatFrequencyVi(freq?: HabitFrequency): string {
  const f = freq ?? { type: 'daily' };
  if (f.type === 'weekly_count') {
    return `${Math.max(1, f.daysPerWeek ?? 3)} ngày/tuần`;
  }
  if (f.type === 'specific_days') {
    const days = (f.weekdays && f.weekdays.length > 0 ? f.weekdays : [1, 2, 3, 4, 5, 6, 7])
      .slice()
      .sort((a, b) => a - b)
      .map((isoDay) => DAY_SHORT_VI[isoDay - 1] ?? '')
      .filter(Boolean);
    return days.join(', ');
  }
  return 'Hàng ngày';
}

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

export function getExpectedDaysInMonth(habit: Habit, year: number, monthIndex0: number): number {
  const daysInMonth = getDaysInMonth(year, monthIndex0);
  const freq = habit.frequency ?? { type: 'daily' };
  if (freq.type === 'weekly_count') {
    const perWeek = Math.max(1, freq.daysPerWeek ?? 3);
    return Math.min(daysInMonth, Math.max(1, Math.round((daysInMonth / 7) * perWeek)));
  }
  if (freq.type === 'specific_days') {
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (isHabitScheduledOnDate(habit, new Date(year, monthIndex0, d))) count++;
    }
    return Math.max(1, count);
  }
  return daysInMonth;
}

export function getEntryTypeLabelVi(type: EntryType): string {
  switch (type) {
    case 'event':
      return 'Sự kiện';
    case 'note':
      return 'Ghi chú';
    default:
      return 'Việc';
  }
}

export function getEntryStatusLabelVi(status: EntryStatus): string {
  switch (status) {
    case 'done':
      return 'Hoàn thành';
    case 'migrated':
      return 'Đã dời';
    case 'scheduled':
      return 'Future Log';
    case 'cancelled':
      return 'Đã hủy';
    default:
      return 'Đang mở';
  }
}

export function getGoalStatusLabelVi(status: GoalStatus): string {
  switch (status) {
    case 'completed':
      return 'Hoàn thành';
    case 'paused':
      return 'Tạm dừng';
    default:
      return 'Đang thực hiện';
  }
}

export function getKrMetricLabelVi(metricType: KeyResult['metricType']): string {
  switch (metricType) {
    case 'habit_sum':
      return 'Cộng dồn thói quen';
    case 'habit_days':
      return 'Số ngày đạt thói quen';
    case 'tasks':
      return 'Số việc hoàn thành';
    default:
      return 'Cập nhật thủ công';
  }
}

export function downloadBinaryFile(
  filename: string,
  data: ArrayBuffer | Uint8Array,
  mimeType: string
): void {
  const copy = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugifyFilenamePart(input: string): string {
  const clean = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'bujohabit';
}

export function buildExportFileSuffix(range: ExportDateRange): string {
  if (range.preset === 'this_month') return range.startDate.slice(0, 7);
  if (range.preset === 'this_year') return range.startDate.slice(0, 4);
  if (range.preset === 'all') return `all-${range.endDate}`;
  return `${range.startDate}_${range.endDate}`;
}

import { COLOR_PALETTES } from '../utils/constants';
import { addDays, getIsoWeekday, getMondayOfWeek, parseDateKey, toDateKey } from '../utils/date';
import type { GoalObjective, Habit, HabitLog, JournalEntry, KeyResult } from './schema';

export type LogLookup = Record<string, Record<string, number>>;

export function buildLogLookup(logs: HabitLog[]): LogLookup {
  const map: LogLookup = {};
  for (const log of logs) {
    if (log.deletedAt) continue;
    if (!map[log.habitId]) map[log.habitId] = {};
    map[log.habitId][log.dateKey] = log.value;
  }
  return map;
}

export function getHabitValue(lookup: LogLookup, habitId: string, dateKey: string): number {
  return Number(lookup[habitId]?.[dateKey] ?? 0);
}

export function getHabitRawRatio(habit: Habit, value: number): number {
  const target = Math.max(1, Number(habit.target) || 1);
  return value / target;
}

export function getHabitRatio(habit: Habit, value: number): number {
  return Math.min(1, getHabitRawRatio(habit, value));
}

export function isHabitDoneOnValue(habit: Habit, value: number): boolean {
  return value >= (Number(habit.target) || 1);
}

export function isHabitScheduledOnDate(habit: Habit, dateObj: Date): boolean {
  const freq = habit.frequency ?? { type: 'daily' };
  if (freq.type === 'specific_days') {
    const allowed = freq.weekdays && freq.weekdays.length > 0 ? freq.weekdays : [1, 2, 3, 4, 5, 6, 7];
    return allowed.includes(getIsoWeekday(dateObj));
  }
  return true;
}

export function getShadeForRatio(colorKey: string, rawRatio: number, isDark: boolean): string {
  const palette = COLOR_PALETTES[colorKey] ?? COLOR_PALETTES.sky;
  const shades = isDark ? palette.darkShades : palette.lightShades;
  if (rawRatio <= 0) return shades[0];
  if (rawRatio < 0.5) return shades[1];
  if (rawRatio < 1) return shades[2];
  if (rawRatio < 1.5) return shades[3];
  if (rawRatio < 2) return shades[4];
  return shades[5];
}

/**
 * Frequency-aware current streak:
 * - daily: consecutive completed days ending today or yesterday
 * - specific_days: consecutive scheduled weekdays completed (skips rest days without breaking)
 * - weekly_count: consecutive weeks meeting the weekly target (counted in completed days across active streak weeks, or days in current/past compliant weeks)
 */
export function getCurrentStreak(habit: Habit, lookup: LogLookup, referenceDate = new Date()): number {
  const freq = habit.frequency ?? { type: 'daily' };
  const ref = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());

  if (freq.type === 'weekly_count') {
    const needed = Math.max(1, freq.daysPerWeek ?? 3);
    let weekMon = getMondayOfWeek(ref);
    let streakWeeks = 0;

    // Count current week if already met; otherwise start checking from last week
    const countWeekDone = (mon: Date): number => {
      let c = 0;
      for (let i = 0; i < 7; i++) {
        const key = toDateKey(addDays(mon, i));
        if (isHabitDoneOnValue(habit, getHabitValue(lookup, habit.id, key))) c++;
      }
      return c;
    };

    const currentWeekDone = countWeekDone(weekMon);
    if (currentWeekDone >= needed) {
      streakWeeks++;
    }
    weekMon = addDays(weekMon, -7);

    for (let w = 0; w < 104; w++) {
      if (countWeekDone(weekMon) >= needed) {
        streakWeeks++;
        weekMon = addDays(weekMon, -7);
      } else {
        break;
      }
    }
    return streakWeeks;
  }

  let streak = 0;
  let cursor = ref;
  const todayDone = isHabitDoneOnValue(habit, getHabitValue(lookup, habit.id, toDateKey(cursor)));
  if (!todayDone) {
    cursor = addDays(cursor, -1);
  }

  for (let i = 0; i < 730; i++) {
    const key = toDateKey(cursor);
    const scheduled = isHabitScheduledOnDate(habit, cursor);
    const done = isHabitDoneOnValue(habit, getHabitValue(lookup, habit.id, key));
    if (done) {
      streak++;
    } else if (scheduled) {
      break;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function getLongestStreak(habit: Habit, lookup: LogLookup): number {
  const freq = habit.frequency ?? { type: 'daily' };
  const habitLogs = lookup[habit.id] ?? {};
  const doneKeys = Object.keys(habitLogs)
    .filter((k) => isHabitDoneOnValue(habit, habitLogs[k]))
    .sort();

  if (doneKeys.length === 0) return 0;

  if (freq.type === 'weekly_count') {
    const needed = Math.max(1, freq.daysPerWeek ?? 3);
    const weekCounts = new Map<string, number>();
    for (const k of doneKeys) {
      const monKey = toDateKey(getMondayOfWeek(parseDateKey(k)));
      weekCounts.set(monKey, (weekCounts.get(monKey) ?? 0) + 1);
    }
    const passedWeeks = Array.from(weekCounts.entries())
      .filter(([, c]) => c >= needed)
      .map(([mon]) => mon)
      .sort();
    let best = 0;
    let run = 0;
    let prevMon: Date | null = null;
    for (const monStr of passedWeeks) {
      const d = parseDateKey(monStr);
      if (prevMon && Math.round((d.getTime() - prevMon.getTime()) / 86400000) === 7) {
        run++;
      } else {
        run = 1;
      }
      best = Math.max(best, run);
      prevMon = d;
    }
    return best;
  }

  // daily or specific_days
  const first = parseDateKey(doneKeys[0]);
  const last = parseDateKey(doneKeys[doneKeys.length - 1]);
  let best = 0;
  let run = 0;
  let cursor = first;
  while (cursor <= last) {
    const key = toDateKey(cursor);
    const done = isHabitDoneOnValue(habit, habitLogs[key] ?? 0);
    if (done) {
      run++;
      best = Math.max(best, run);
    } else if (isHabitScheduledOnDate(habit, cursor)) {
      run = 0;
    }
    cursor = addDays(cursor, 1);
  }
  return best;
}

export function getStreakUnit(habit: Habit): string {
  return habit.frequency?.type === 'weekly_count' ? 'tuần' : 'ngày';
}

export function calcPeriodCompletionPct(
  habit: Habit,
  lookup: LogLookup,
  startDate: Date,
  endDate: Date,
  todayRef = new Date()
): number {
  const today = new Date(todayRef.getFullYear(), todayRef.getMonth(), todayRef.getDate());
  const effectiveEnd = endDate > today ? today : endDate;
  if (effectiveEnd < startDate) return 0;

  const freq = habit.frequency ?? { type: 'daily' };
  let sumRatio = 0;
  let scheduledDays = 0;
  let totalDays = 0;
  let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());

  while (cursor <= effectiveEnd) {
    const val = getHabitValue(lookup, habit.id, toDateKey(cursor));
    const ratio = getHabitRatio(habit, val);
    totalDays++;
    if (freq.type === 'specific_days') {
      if (isHabitScheduledOnDate(habit, cursor)) {
        scheduledDays++;
        sumRatio += ratio;
      } else if (ratio > 0) {
        // Bonus completion on off day
        sumRatio += ratio;
      }
    } else {
      sumRatio += ratio;
    }
    cursor = addDays(cursor, 1);
  }

  if (freq.type === 'weekly_count') {
    const targetPerWeek = Math.max(1, freq.daysPerWeek ?? 3);
    const expectedDays = Math.max(1, (totalDays / 7) * targetPerWeek);
    return Math.min(100, Math.round((sumRatio / expectedDays) * 100));
  }

  const denom = freq.type === 'specific_days' ? Math.max(1, scheduledDays) : Math.max(1, totalDays);
  return Math.min(100, Math.round((sumRatio / denom) * 100));
}

export function getDailyOverallPct(habits: Habit[], lookup: LogLookup, dateKey: string): number {
  const active = habits.filter((h) => !h.archived && !h.deletedAt);
  if (active.length === 0) return 0;
  const dateObj = parseDateKey(dateKey);
  const relevant = active.filter((h) => isHabitScheduledOnDate(h, dateObj));
  const pool = relevant.length > 0 ? relevant : active;
  let total = 0;
  for (const h of pool) {
    total += getHabitRatio(h, getHabitValue(lookup, h.id, dateKey));
  }
  return Math.round((total / pool.length) * 100);
}

export function getDateRangeForGoalPeriod(periodKey: string): { startKey: string; endKey: string } {
  const qMatch = /^(\d{4})-Q([1-4])$/.exec(periodKey);
  if (qMatch) {
    const y = Number(qMatch[1]);
    const q = Number(qMatch[2]);
    const startMonth = (q - 1) * 3;
    const start = new Date(y, startMonth, 1);
    const end = new Date(y, startMonth + 3, 0);
    return { startKey: toDateKey(start), endKey: toDateKey(end) };
  }
  const y = Number(periodKey.slice(0, 4)) || new Date().getFullYear();
  return { startKey: `${y}-01-01`, endKey: `${y}-12-31` };
}

export interface ComputedKeyResultProgress {
  current: number;
  target: number;
  pct: number;
  detailLabel: string;
}

export function computeKeyResultProgress(
  kr: KeyResult,
  goal: GoalObjective,
  habits: Habit[],
  logs: HabitLog[],
  entries: JournalEntry[]
): ComputedKeyResultProgress {
  const { startKey, endKey } = getDateRangeForGoalPeriod(goal.periodKey);
  const target = Math.max(1, Number(kr.targetValue) || 1);

  if ((kr.metricType === 'habit_sum' || kr.metricType === 'habit_days') && kr.linkedHabitId) {
    const habit = habits.find((h) => h.id === kr.linkedHabitId && !h.deletedAt);
    const matchingLogs = logs.filter(
      (l) =>
        !l.deletedAt &&
        l.habitId === kr.linkedHabitId &&
        l.dateKey >= startKey &&
        l.dateKey <= endKey
    );
    if (kr.metricType === 'habit_sum') {
      const sum = matchingLogs.reduce((acc, l) => acc + (Number(l.value) || 0), 0);
      return {
        current: sum,
        target,
        pct: Math.min(100, Math.round((sum / target) * 100)),
        detailLabel: `${sum}/${target} ${kr.unit || habit?.unit || ''}`.trim(),
      };
    }
    const doneDays = matchingLogs.filter((l) =>
      habit ? isHabitDoneOnValue(habit, l.value) : l.value > 0
    ).length;
    return {
      current: doneDays,
      target,
      pct: Math.min(100, Math.round((doneDays / target) * 100)),
      detailLabel: `${doneDays}/${target} ngày đạt`,
    };
  }

  if (kr.metricType === 'tasks') {
    const linked = entries.filter(
      (e) => !e.deletedAt && e.type === 'task' && e.status !== 'cancelled' && e.goalKrId === kr.id
    );
    const done = linked.filter((e) => e.status === 'done').length;
    const denom = linked.length > 0 ? linked.length : target;
    return {
      current: done,
      target: denom,
      pct: linked.length === 0 ? 0 : Math.min(100, Math.round((done / denom) * 100)),
      detailLabel: `${done}/${denom} việc hoàn thành`,
    };
  }

  const current = Math.max(0, Number(kr.currentValue) || 0);
  return {
    current,
    target,
    pct: Math.min(100, Math.round((current / target) * 100)),
    detailLabel: `${current}/${target} ${kr.unit}`.trim(),
  };
}

export function computeGoalProgressPct(
  goal: GoalObjective,
  krs: KeyResult[],
  habits: Habit[],
  logs: HabitLog[],
  entries: JournalEntry[]
): number {
  const activeKrs = krs.filter((kr) => kr.goalId === goal.id && !kr.deletedAt);
  if (activeKrs.length === 0) return goal.status === 'completed' ? 100 : 0;
  const sum = activeKrs.reduce(
    (acc, kr) => acc + computeKeyResultProgress(kr, goal, habits, logs, entries).pct,
    0
  );
  return Math.round(sum / activeKrs.length);
}

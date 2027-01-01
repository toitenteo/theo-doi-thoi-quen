import Dexie, { type EntityTable } from 'dexie';
import type { PriorityLevel, TimeOfDay } from '../utils/constants';

export type HabitType = 'boolean' | 'counter';
export type HabitFrequencyType = 'daily' | 'weekly_count' | 'specific_days';

export interface HabitFrequency {
  type: HabitFrequencyType;
  /** Used when type === 'weekly_count' (e.g. 3 days/week) */
  daysPerWeek?: number;
  /** ISO weekdays 1 (Mon) .. 7 (Sun) when type === 'specific_days' */
  weekdays?: number[];
}

export interface Habit {
  id: string;
  name: string;
  subtitle: string;
  type: HabitType;
  target: number;
  step: number;
  unit: string;
  color: string;
  timeOfDay: TimeOfDay;
  frequency: HabitFrequency;
  goalKrId?: string | null;
  archived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface HabitLog {
  /** Composite key: `${habitId}::${dateKey}` */
  id: string;
  habitId: string;
  dateKey: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM (shard key)
  value: number;
  updatedAt: string;
  deletedAt?: string | null;
}

export type EntryType = 'task' | 'event' | 'note';
export type EntryStatus = 'open' | 'done' | 'migrated' | 'scheduled' | 'cancelled';

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface JournalEntry {
  id: string;
  type: EntryType;
  title: string;
  note: string;
  /** YYYY-MM-DD for Daily Log; null for Inbox / Future Log */
  dateKey: string | null;
  /** YYYY-MM shard key (for Future Log or Inbox uses 'inbox' / futureMonth) */
  monthKey: string;
  /** YYYY-MM when scheduled in Future Log (<) */
  futureMonth?: string | null;
  timeOfDay: TimeOfDay;
  /** HH:mm for vertical timeline 06:00-23:00 */
  startTime?: string | null;
  endTime?: string | null;
  status: EntryStatus;
  priority: PriorityLevel;
  isMIT: boolean;
  tag: string;
  subtasks: Subtask[];
  goalKrId?: string | null;
  migrationCount: number;
  migratedFromId?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type GoalPeriodType = 'year' | 'quarter';
export type GoalStatus = 'active' | 'completed' | 'paused';

export interface GoalObjective {
  id: string;
  title: string;
  description: string;
  area: string;
  periodType: GoalPeriodType;
  /** e.g. '2026' or '2026-Q4' */
  periodKey: string;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type KeyResultMetricType = 'habit_sum' | 'habit_days' | 'tasks' | 'manual';

export interface KeyResult {
  id: string;
  goalId: string;
  title: string;
  metricType: KeyResultMetricType;
  targetValue: number;
  currentValue: number;
  unit: string;
  linkedHabitId?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type ReviewPeriodType = 'week' | 'month';

export interface PeriodicReview {
  /** e.g. 'week::2026-W52' or 'month::2026-12' */
  id: string;
  periodType: ReviewPeriodType;
  periodKey: string;
  yearKey: string; // YYYY for sharding
  wins: string;
  lessons: string;
  nextFocus: string;
  migratedCount: number;
  cancelledCount: number;
  aiFeedback?: string;
  aiFeedbackAt?: string | null;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface AppSettingsRecord {
  id: 'app';
  isDemo: boolean;
  timelineStartHour: number;
  timelineEndHour: number;
  showTimelineDefault: boolean;
  legacyMigrated: boolean;
  updatedAt: string;
}

export interface SyncStateRecord {
  id: 'github';
  lastSyncedAt: string | null;
  lastCommitSha: string | null;
  /** Map of shard file path -> git blob sha */
  fileShas: Record<string, string>;
  /** Set of shard file paths modified locally since last push */
  dirtyFiles: string[];
  lastError: string | null;
}

export interface LegacyV1Habit {
  id: string;
  name: string;
  subtitle?: string;
  type?: 'boolean' | 'counter';
  target?: number;
  step?: number;
  unit?: string;
  color?: string;
  timeOfDay?: TimeOfDay;
  createdAt?: string;
}

export interface LegacyV1Todo {
  id: string;
  title: string;
  dueDate?: string | null;
  timeOfDay?: TimeOfDay;
  priority?: PriorityLevel;
  tag?: string;
  isMIT?: boolean;
  done?: boolean;
  completedAt?: string | null;
  note?: string;
  subtasks?: { id: string; title: string; done: boolean }[];
  createdAt?: string;
}

export interface LegacyV1Data {
  isDemo?: boolean;
  lastUpdated?: string;
  habits: LegacyV1Habit[];
  logs: Record<string, Record<string, number>>;
  todos?: LegacyV1Todo[];
}

export type DiaryBlock =
  | { id: string; kind: 'text'; html: string }
  | { id: string; kind: 'image'; mediaId: string; caption?: string };

export interface DiaryEntry {
  /** 1 page per day: id === dateKey (YYYY-MM-DD) */
  id: string;
  dateKey: string;
  monthKey: string; // YYYY-MM (shard key)
  title: string;
  emojis: string[];
  blocks: DiaryBlock[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface MediaBlobRecord {
  id: string;
  monthKey: string; // YYYY-MM
  mimeType: string;
  /** Raw base64 without data: prefix */
  dataBase64: string;
  byteSize: number;
  width: number;
  height: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export class BuJoDatabase extends Dexie {
  habits!: EntityTable<Habit, 'id'>;
  habitLogs!: EntityTable<HabitLog, 'id'>;
  entries!: EntityTable<JournalEntry, 'id'>;
  goals!: EntityTable<GoalObjective, 'id'>;
  keyResults!: EntityTable<KeyResult, 'id'>;
  reviews!: EntityTable<PeriodicReview, 'id'>;
  diaryEntries!: EntityTable<DiaryEntry, 'id'>;
  mediaBlobs!: EntityTable<MediaBlobRecord, 'id'>;
  settings!: EntityTable<AppSettingsRecord, 'id'>;
  syncState!: EntityTable<SyncStateRecord, 'id'>;

  constructor(name = 'bujohabit_db_v2') {
    super(name);
    this.version(1).stores({
      habits: 'id, archived, goalKrId, sortOrder, updatedAt',
      habitLogs: 'id, [habitId+dateKey], habitId, dateKey, monthKey, updatedAt',
      entries: 'id, dateKey, monthKey, futureMonth, type, status, goalKrId, updatedAt',
      goals: 'id, periodKey, status, area, updatedAt',
      keyResults: 'id, goalId, linkedHabitId, updatedAt',
      reviews: 'id, periodType, periodKey, yearKey, updatedAt',
      settings: 'id',
      syncState: 'id',
    });
    this.version(2).stores({
      habits: 'id, archived, goalKrId, sortOrder, updatedAt',
      habitLogs: 'id, [habitId+dateKey], habitId, dateKey, monthKey, updatedAt',
      entries: 'id, dateKey, monthKey, futureMonth, type, status, goalKrId, updatedAt',
      goals: 'id, periodKey, status, area, updatedAt',
      keyResults: 'id, goalId, linkedHabitId, updatedAt',
      reviews: 'id, periodType, periodKey, yearKey, updatedAt',
      diaryEntries: 'id, dateKey, monthKey, updatedAt',
      mediaBlobs: 'id, monthKey, updatedAt',
      settings: 'id',
      syncState: 'id',
    });
  }
}

export const db = new BuJoDatabase();

/** Helper to mark one or more remote shard files as dirty for debounced GitHub sync */
export async function markShardsDirty(paths: string[], targetDb: BuJoDatabase = db): Promise<void> {
  if (paths.length === 0) return;
  const existing = await targetDb.syncState.get('github');
  const nextDirty = Array.from(new Set([...(existing?.dirtyFiles ?? []), ...paths]));
  await targetDb.syncState.put({
    id: 'github',
    lastSyncedAt: existing?.lastSyncedAt ?? null,
    lastCommitSha: existing?.lastCommitSha ?? null,
    fileShas: existing?.fileShas ?? {},
    dirtyFiles: nextDirty,
    lastError: existing?.lastError ?? null,
  });
}

export function entryShardPath(entry: Pick<JournalEntry, 'dateKey' | 'futureMonth' | 'status'>): string {
  if (entry.status === 'scheduled' && entry.futureMonth) {
    return `plans/future-${entry.futureMonth.slice(0, 4)}.json`;
  }
  if (!entry.dateKey) {
    return 'entries/inbox.json';
  }
  return `entries/${entry.dateKey.slice(0, 7)}.json`;
}

export function habitLogShardPath(dateKey: string): string {
  return `logs/${dateKey.slice(0, 7)}.json`;
}

export function reviewShardPath(yearKey: string): string {
  return `plans/reviews-${yearKey}.json`;
}

export function diaryShardPath(dateKey: string): string {
  return `diary/${dateKey.slice(0, 7)}.json`;
}

export function mediaBlobPath(media: Pick<MediaBlobRecord, 'id' | 'monthKey' | 'mimeType'>): string {
  const ext = media.mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `media/${media.monthKey}/${media.id}.${ext}`;
}

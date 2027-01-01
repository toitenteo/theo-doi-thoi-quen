import { sanitizeDiaryHtml } from '../utils/diaryUtils';
import { nowIso, todayKey, uid } from '../utils/date';
import {
  db,
  diaryShardPath,
  entryShardPath,
  habitLogShardPath,
  markShardsDirty,
  mediaBlobPath,
  reviewShardPath,
  type DiaryBlock,
  type DiaryEntry,
  type EntryStatus,
  type EntryType,
  type GoalObjective,
  type Habit,
  type JournalEntry,
  type KeyResult,
  type MediaBlobRecord,
  type PeriodicReview,
} from './schema';

type SyncListener = () => void;
const listeners = new Set<SyncListener>();

export function subscribeLocalChanges(fn: SyncListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyLocalChange(): void {
  listeners.forEach((fn) => fn());
}

async function markDemoFalseIfNeeded(): Promise<void> {
  const s = await db.settings.get('app');
  if (s?.isDemo) {
    await db.settings.put({ ...s, isDemo: false, updatedAt: nowIso() });
  }
}

/* ========================= HABITS ========================= */

export async function upsertHabit(
  input: Omit<Habit, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'sortOrder'> & {
    id?: string;
    sortOrder?: number;
  }
): Promise<Habit> {
  const existing = input.id ? await db.habits.get(input.id) : undefined;
  const count = await db.habits.count();
  const stamp = nowIso();
  const habit: Habit = {
    id: existing?.id ?? input.id ?? uid('h'),
    name: input.name.trim(),
    subtitle: input.subtitle.trim(),
    type: input.type,
    target: Math.max(1, Number(input.target) || 1),
    step: Math.max(1, Number(input.step) || 1),
    unit: input.unit.trim() || 'lần',
    color: input.color || 'sky',
    timeOfDay: input.timeOfDay || 'anytime',
    frequency: input.frequency ?? { type: 'daily' },
    goalKrId: input.goalKrId ?? null,
    archived: input.archived ?? false,
    sortOrder: existing?.sortOrder ?? input.sortOrder ?? count,
    createdAt: existing?.createdAt ?? todayKey(),
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.habits.put(habit);
  await markDemoFalseIfNeeded();
  await markShardsDirty(['meta/habits.json']);
  notifyLocalChange();
  return habit;
}

export async function archiveHabit(habitId: string, archived: boolean): Promise<void> {
  const existing = await db.habits.get(habitId);
  if (!existing) return;
  await db.habits.put({ ...existing, archived, updatedAt: nowIso() });
  await markShardsDirty(['meta/habits.json']);
  notifyLocalChange();
}

export async function softDeleteHabit(habitId: string): Promise<void> {
  const existing = await db.habits.get(habitId);
  if (!existing) return;
  const stamp = nowIso();
  await db.habits.put({ ...existing, deletedAt: stamp, updatedAt: stamp });
  await markShardsDirty(['meta/habits.json']);
  notifyLocalChange();
}

export async function setHabitLogValue(
  habitId: string,
  dateKey: string,
  value: number
): Promise<void> {
  const id = `${habitId}::${dateKey}`;
  const cleanVal = Math.max(0, Number(value) || 0);
  const stamp = nowIso();
  await db.habitLogs.put({
    id,
    habitId,
    dateKey,
    monthKey: dateKey.slice(0, 7),
    value: cleanVal,
    updatedAt: stamp,
    deletedAt: cleanVal <= 0 ? stamp : null,
  });
  await markDemoFalseIfNeeded();
  await markShardsDirty([habitLogShardPath(dateKey)]);
  notifyLocalChange();
}

/* ========================= ENTRIES (RAPID LOGGING & MIGRATION) ========================= */

/**
 * Parses Ryder Carroll quick prefixes:
 *  ". " -> task
 *  "o " or "O " -> event
 *  "- " -> note
 */
export function parseRapidPrefix(raw: string, fallbackType: EntryType): { type: EntryType; title: string } {
  const trimmed = raw.trim();
  if (/^\.\s+/.test(trimmed)) return { type: 'task', title: trimmed.replace(/^\.\s+/, '').trim() };
  if (/^[oO○]\s+/.test(trimmed)) return { type: 'event', title: trimmed.replace(/^[oO○]\s+/, '').trim() };
  if (/^[-—]\s+/.test(trimmed)) return { type: 'note', title: trimmed.replace(/^[-—]\s+/, '').trim() };
  return { type: fallbackType, title: trimmed };
}

export async function createEntry(input: {
  type: EntryType;
  title: string;
  dateKey: string | null;
  futureMonth?: string | null;
  note?: string;
  timeOfDay?: JournalEntry['timeOfDay'];
  startTime?: string | null;
  endTime?: string | null;
  priority?: JournalEntry['priority'];
  isMIT?: boolean;
  tag?: string;
  subtasks?: JournalEntry['subtasks'];
  goalKrId?: string | null;
  status?: EntryStatus;
}): Promise<JournalEntry> {
  const stamp = nowIso();
  const status: EntryStatus =
    input.status ?? (input.futureMonth && !input.dateKey ? 'scheduled' : 'open');
  const entry: JournalEntry = {
    id: uid('e'),
    type: input.type,
    title: input.title.trim(),
    note: (input.note ?? '').trim(),
    dateKey: input.dateKey,
    monthKey: input.futureMonth ?? (input.dateKey ? input.dateKey.slice(0, 7) : 'inbox'),
    futureMonth: input.futureMonth ?? null,
    timeOfDay: input.timeOfDay ?? 'anytime',
    startTime: input.startTime ?? null,
    endTime: input.endTime ?? null,
    status,
    priority: input.priority ?? 'medium',
    isMIT: Boolean(input.isMIT),
    tag: input.tag ?? 'personal',
    subtasks: input.subtasks ?? [],
    goalKrId: input.goalKrId ?? null,
    migrationCount: 0,
    migratedFromId: null,
    completedAt: status === 'done' ? todayKey() : null,
    createdAt: todayKey(),
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.entries.put(entry);
  await markDemoFalseIfNeeded();
  await markShardsDirty([entryShardPath(entry)]);
  notifyLocalChange();
  return entry;
}

export async function updateEntry(
  id: string,
  patch: Partial<Omit<JournalEntry, 'id' | 'createdAt'>>
): Promise<JournalEntry | undefined> {
  const existing = await db.entries.get(id);
  if (!existing) return undefined;
  const oldShard = entryShardPath(existing);
  const nextDateKey = patch.dateKey !== undefined ? patch.dateKey : existing.dateKey;
  const nextFutureMonth = patch.futureMonth !== undefined ? patch.futureMonth : existing.futureMonth;
  const nextStatus = patch.status ?? existing.status;

  const updated: JournalEntry = {
    ...existing,
    ...patch,
    dateKey: nextDateKey,
    futureMonth: nextFutureMonth,
    monthKey: nextFutureMonth ?? (nextDateKey ? nextDateKey.slice(0, 7) : 'inbox'),
    status: nextStatus,
    completedAt:
      nextStatus === 'done'
        ? existing.completedAt ?? todayKey()
        : patch.status !== undefined
          ? null
          : existing.completedAt,
    updatedAt: nowIso(),
  };

  await db.entries.put(updated);
  await markDemoFalseIfNeeded();
  const newShard = entryShardPath(updated);
  await markShardsDirty(oldShard === newShard ? [newShard] : [oldShard, newShard]);
  notifyLocalChange();
  return updated;
}

export async function toggleEntryDone(id: string): Promise<void> {
  const existing = await db.entries.get(id);
  if (!existing) return;
  const nextStatus: EntryStatus = existing.status === 'done' ? 'open' : 'done';
  await updateEntry(id, { status: nextStatus });
}

export async function toggleEntrySubtask(entryId: string, subtaskId: string): Promise<void> {
  const existing = await db.entries.get(entryId);
  if (!existing) return;
  const nextSubs = existing.subtasks.map((st) =>
    st.id === subtaskId ? { ...st, done: !st.done } : st
  );
  await updateEntry(entryId, { subtasks: nextSubs });
}

export async function toggleEntryMIT(entryId: string): Promise<{ ok: boolean; reason?: string }> {
  const existing = await db.entries.get(entryId);
  if (!existing) return { ok: false };
  if (!existing.isMIT && existing.dateKey) {
    const sameDay = await db.entries.where('dateKey').equals(existing.dateKey).toArray();
    const mitCount = sameDay.filter(
      (e) => !e.deletedAt && e.id !== entryId && e.isMIT && e.status !== 'cancelled' && e.status !== 'migrated'
    ).length;
    if (mitCount >= 3) {
      return { ok: false, reason: 'Mỗi ngày chỉ nên chọn tối đa 3 việc quan trọng nhất (MIT).' };
    }
  }
  await updateEntry(entryId, { isMIT: !existing.isMIT });
  return { ok: true };
}

/**
 * Bullet Journal Migration (>):
 * Marks the original entry on its old day as 'migrated' (preserving historical trail!)
 * and creates a fresh 'open' entry on targetDateKey with migrationCount + 1.
 */
export async function migrateEntryToDate(entryId: string, targetDateKey: string): Promise<JournalEntry | undefined> {
  const existing = await db.entries.get(entryId);
  if (!existing) return undefined;
  const stamp = nowIso();

  // If moving from Future Log / Inbox (no dateKey), simply schedule onto targetDateKey
  if (!existing.dateKey) {
    return updateEntry(entryId, {
      dateKey: targetDateKey,
      futureMonth: null,
      status: 'open',
      migrationCount: existing.migrationCount + 1,
    });
  }

  // Same date -> no-op
  if (existing.dateKey === targetDateKey && existing.status === 'open') {
    return existing;
  }

  const archivedOld: JournalEntry = {
    ...existing,
    status: 'migrated',
    isMIT: false,
    updatedAt: stamp,
  };

  const clonedNew: JournalEntry = {
    ...existing,
    id: uid('e'),
    dateKey: targetDateKey,
    monthKey: targetDateKey.slice(0, 7),
    futureMonth: null,
    status: 'open',
    isMIT: false,
    startTime: null,
    endTime: null,
    migrationCount: (existing.migrationCount || 0) + 1,
    migratedFromId: existing.id,
    completedAt: null,
    createdAt: todayKey(),
    updatedAt: stamp,
    deletedAt: null,
  };

  await db.transaction('rw', [db.entries, db.syncState], async () => {
    await db.entries.put(archivedOld);
    await db.entries.put(clonedNew);
  });

  await markShardsDirty([entryShardPath(archivedOld), entryShardPath(clonedNew)]);
  notifyLocalChange();
  return clonedNew;
}

/**
 * Bullet Journal Schedule to Future Log (<):
 * Moves an open entry into a future month ('YYYY-MM') cleanly.
 */
export async function scheduleEntryToFutureLog(entryId: string, futureMonth: string): Promise<void> {
  const existing = await db.entries.get(entryId);
  if (!existing) return;
  const oldShard = entryShardPath(existing);
  const updated: JournalEntry = {
    ...existing,
    dateKey: null,
    futureMonth,
    monthKey: futureMonth,
    status: 'scheduled',
    isMIT: false,
    startTime: null,
    endTime: null,
    migrationCount: (existing.migrationCount || 0) + 1,
    updatedAt: nowIso(),
  };
  await db.entries.put(updated);
  await markShardsDirty([oldShard, entryShardPath(updated)]);
  notifyLocalChange();
}

/**
 * Bullet Journal Cancel (✕): strikes through an entry instead of deleting so you keep reflection context.
 */
export async function cancelEntry(entryId: string): Promise<void> {
  await updateEntry(entryId, { status: 'cancelled', isMIT: false });
}

export async function softDeleteEntry(entryId: string): Promise<void> {
  const existing = await db.entries.get(entryId);
  if (!existing) return;
  const stamp = nowIso();
  await db.entries.put({ ...existing, deletedAt: stamp, updatedAt: stamp });
  await markShardsDirty([entryShardPath(existing)]);
  notifyLocalChange();
}

/* ========================= GOALS & KEY RESULTS ========================= */

export async function upsertGoal(
  input: Omit<GoalObjective, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> & { id?: string }
): Promise<GoalObjective> {
  const existing = input.id ? await db.goals.get(input.id) : undefined;
  const stamp = nowIso();
  const goal: GoalObjective = {
    id: existing?.id ?? input.id ?? uid('g'),
    title: input.title.trim(),
    description: input.description.trim(),
    area: input.area || 'personal',
    periodType: input.periodType,
    periodKey: input.periodKey,
    status: input.status,
    createdAt: existing?.createdAt ?? todayKey(),
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.goals.put(goal);
  await markDemoFalseIfNeeded();
  await markShardsDirty(['meta/goals.json']);
  notifyLocalChange();
  return goal;
}

export async function softDeleteGoal(goalId: string): Promise<void> {
  const existing = await db.goals.get(goalId);
  if (!existing) return;
  const stamp = nowIso();
  const childKrs = await db.keyResults.where('goalId').equals(goalId).toArray();
  await db.transaction('rw', [db.goals, db.keyResults], async () => {
    await db.goals.put({ ...existing, deletedAt: stamp, updatedAt: stamp });
    for (const kr of childKrs) {
      await db.keyResults.put({ ...kr, deletedAt: stamp, updatedAt: stamp });
    }
  });
  await markShardsDirty(['meta/goals.json']);
  notifyLocalChange();
}

export async function upsertKeyResult(
  input: Omit<KeyResult, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> & { id?: string }
): Promise<KeyResult> {
  const existing = input.id ? await db.keyResults.get(input.id) : undefined;
  const stamp = nowIso();
  const kr: KeyResult = {
    id: existing?.id ?? input.id ?? uid('kr'),
    goalId: input.goalId,
    title: input.title.trim(),
    metricType: input.metricType,
    targetValue: Math.max(1, Number(input.targetValue) || 1),
    currentValue: Math.max(0, Number(input.currentValue) || 0),
    unit: input.unit.trim() || 'mục',
    linkedHabitId: input.linkedHabitId ?? null,
    createdAt: existing?.createdAt ?? todayKey(),
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.keyResults.put(kr);
  await markDemoFalseIfNeeded();
  await markShardsDirty(['meta/goals.json']);
  notifyLocalChange();
  return kr;
}

export async function softDeleteKeyResult(krId: string): Promise<void> {
  const existing = await db.keyResults.get(krId);
  if (!existing) return;
  const stamp = nowIso();
  await db.keyResults.put({ ...existing, deletedAt: stamp, updatedAt: stamp });
  await markShardsDirty(['meta/goals.json']);
  notifyLocalChange();
}

/* ========================= REVIEWS ========================= */

export async function upsertReview(input: {
  periodType: 'week' | 'month';
  periodKey: string;
  wins: string;
  lessons: string;
  nextFocus: string;
  migratedCount?: number;
  cancelledCount?: number;
  aiFeedback?: string;
  aiFeedbackAt?: string | null;
}): Promise<PeriodicReview> {
  const id = `${input.periodType}::${input.periodKey}`;
  const existing = await db.reviews.get(id);
  const yearKey = input.periodKey.slice(0, 4);
  const review: PeriodicReview = {
    id,
    periodType: input.periodType,
    periodKey: input.periodKey,
    yearKey,
    wins: input.wins,
    lessons: input.lessons,
    nextFocus: input.nextFocus,
    migratedCount: input.migratedCount ?? existing?.migratedCount ?? 0,
    cancelledCount: input.cancelledCount ?? existing?.cancelledCount ?? 0,
    aiFeedback: input.aiFeedback !== undefined ? input.aiFeedback : existing?.aiFeedback,
    aiFeedbackAt: input.aiFeedbackAt !== undefined ? input.aiFeedbackAt : existing?.aiFeedbackAt,
    updatedAt: nowIso(),
    deletedAt: null,
  };
  await db.reviews.put(review);
  await markDemoFalseIfNeeded();
  await markShardsDirty([reviewShardPath(yearKey)]);
  notifyLocalChange();
  return review;
}

/* ========================= DIARY & MEDIA ========================= */

export async function upsertDiaryEntry(input: {
  dateKey: string;
  title: string;
  emojis: string[];
  blocks: DiaryBlock[];
}): Promise<DiaryEntry> {
  const id = input.dateKey;
  const existing = await db.diaryEntries.get(id);
  const stamp = nowIso();
  const cleanBlocks: DiaryBlock[] = input.blocks.map((b) =>
    b.kind === 'text'
      ? { id: b.id, kind: 'text', html: sanitizeDiaryHtml(b.html) }
      : { id: b.id, kind: 'image', mediaId: b.mediaId, caption: b.caption?.trim() || undefined }
  );
  const entry: DiaryEntry = {
    id,
    dateKey: input.dateKey,
    monthKey: input.dateKey.slice(0, 7),
    title: input.title.trim(),
    emojis: Array.from(new Set(input.emojis.filter((e) => e.trim().length > 0))),
    blocks: cleanBlocks,
    createdAt: existing?.createdAt ?? stamp,
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.diaryEntries.put(entry);
  await markDemoFalseIfNeeded();
  await markShardsDirty([diaryShardPath(entry.dateKey)]);
  notifyLocalChange();
  return entry;
}

export async function softDeleteDiaryEntry(dateKey: string): Promise<void> {
  const existing = await db.diaryEntries.get(dateKey);
  if (!existing) return;
  const stamp = nowIso();
  await db.diaryEntries.put({ ...existing, deletedAt: stamp, updatedAt: stamp });
  await markShardsDirty([diaryShardPath(dateKey)]);
  notifyLocalChange();
}

export async function saveMediaBlob(
  input: Omit<MediaBlobRecord, 'createdAt' | 'updatedAt' | 'deletedAt'>
): Promise<MediaBlobRecord> {
  const stamp = nowIso();
  const record: MediaBlobRecord = {
    ...input,
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
  };
  await db.mediaBlobs.put(record);
  await markDemoFalseIfNeeded();
  await markShardsDirty([mediaBlobPath(record)]);
  notifyLocalChange();
  return record;
}

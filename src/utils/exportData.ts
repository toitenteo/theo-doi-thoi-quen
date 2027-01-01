import { db, type DiaryEntry, type GoalObjective, type Habit, type HabitLog, type JournalEntry, type KeyResult, type MediaBlobRecord, type PeriodicReview } from '../db/schema';
import { formatDateViShort, nowIso, todayKey } from './date';

function csvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface FullBackupV2 {
  schemaVersion: 2;
  exportedAt: string;
  habits: Habit[];
  habitLogs: HabitLog[];
  entries: JournalEntry[];
  goals: GoalObjective[];
  keyResults: KeyResult[];
  reviews: PeriodicReview[];
  diaryEntries?: DiaryEntry[];
  mediaBlobs?: MediaBlobRecord[];
}

export async function exportFullBackupJSON(): Promise<void> {
  const payload: FullBackupV2 = {
    schemaVersion: 2,
    exportedAt: nowIso(),
    habits: await db.habits.toArray(),
    habitLogs: await db.habitLogs.toArray(),
    entries: await db.entries.toArray(),
    goals: await db.goals.toArray(),
    keyResults: await db.keyResults.toArray(),
    reviews: await db.reviews.toArray(),
    diaryEntries: await db.diaryEntries.toArray(),
    mediaBlobs: await db.mediaBlobs.toArray(),
  };
  downloadTextFile(
    `bujohabit-backup-${todayKey()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8'
  );
}

export async function exportEntriesCSV(): Promise<void> {
  const entries = (await db.entries.toArray()).filter((e) => !e.deletedAt);
  const header = [
    'ID',
    'Loại',
    'Trạng thái',
    'Tiêu đề',
    'Ngày',
    'FutureMonth',
    'Khung giờ',
    'Ưu tiên',
    'MIT',
    'Nhãn',
    'Số lần dời',
    'Ghi chú',
  ];
  const rows = [header.join(',')];
  for (const e of entries) {
    const timeRange = e.startTime ? `${e.startTime}-${e.endTime || ''}` : e.timeOfDay;
    rows.push(
      [
        e.id,
        e.type,
        e.status,
        e.title,
        e.dateKey || '',
        e.futureMonth || '',
        timeRange,
        e.priority,
        e.isMIT ? 'Có' : 'Không',
        e.tag,
        e.migrationCount,
        e.note,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  downloadTextFile(
    `bujohabit-entries-${todayKey()}.csv`,
    '\uFEFF' + rows.join('\n'),
    'text/csv;charset=utf-8'
  );
}

export async function exportHabitsLogCSV(): Promise<void> {
  const habits = await db.habits.toArray();
  const habitById = new Map(habits.map((h) => [h.id, h]));
  const logs = (await db.habitLogs.toArray())
    .filter((l) => !l.deletedAt && l.value > 0)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const rows = [['Ngày', 'Thói quen', 'Đạt được', 'Mục tiêu', 'Đơn vị'].join(',')];
  for (const l of logs) {
    const h = habitById.get(l.habitId);
    if (!h) continue;
    rows.push([l.dateKey, h.name, l.value, h.target, h.unit].map(csvCell).join(','));
  }
  downloadTextFile(
    `bujohabit-habits-${todayKey()}.csv`,
    '\uFEFF' + rows.join('\n'),
    'text/csv;charset=utf-8'
  );
}

export async function exportMarkdownSnapshot(): Promise<void> {
  const [habits, entries, goals, krs] = await Promise.all([
    db.habits.toArray(),
    db.entries.toArray(),
    db.goals.toArray(),
    db.keyResults.toArray(),
  ]);

  const symbolOf = (e: JournalEntry): string => {
    if (e.type === 'event') return e.status === 'cancelled' ? '✕' : '○';
    if (e.type === 'note') return '—';
    switch (e.status) {
      case 'done':
        return '×';
      case 'migrated':
        return '>';
      case 'scheduled':
        return '<';
      case 'cancelled':
        return '✕';
      default:
        return '•';
    }
  };

  const lines: string[] = [
    `# BuJoHabit Snapshot (${formatDateViShort(todayKey())})`,
    '',
    '## Mục tiêu & OKR',
  ];

  for (const g of goals.filter((x) => !x.deletedAt)) {
    lines.push(`- **${g.title}** (${g.periodKey})`);
    for (const kr of krs.filter((x) => !x.deletedAt && x.goalId === g.id)) {
      lines.push(`  - KR: ${kr.title} (Mục tiêu: ${kr.targetValue} ${kr.unit})`);
    }
  }

  lines.push('', '## Thói quen đang theo dõi');
  for (const h of habits.filter((x) => !x.deletedAt && !x.archived)) {
    lines.push(`- ${h.name} — ${h.subtitle || `${h.target} ${h.unit}`}`);
  }

  const byDate = new Map<string, JournalEntry[]>();
  for (const e of entries.filter((x) => !x.deletedAt && x.dateKey)) {
    const list = byDate.get(e.dateKey!) ?? [];
    list.push(e);
    byDate.set(e.dateKey!, list);
  }

  lines.push('', '## Daily Logs');
  const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a)).slice(0, 30);
  for (const d of sortedDates) {
    lines.push('', `### ${formatDateViShort(d)}`);
    for (const e of byDate.get(d) ?? []) {
      const timeStr = e.startTime ? `[${e.startTime}${e.endTime ? `–${e.endTime}` : ''}] ` : '';
      const mit = e.isMIT ? '* ' : '';
      lines.push(`- ${mit}${symbolOf(e)} ${timeStr}${e.title}`);
    }
  }

  downloadTextFile(
    `bujohabit-journal-${todayKey()}.md`,
    lines.join('\n'),
    'text/markdown;charset=utf-8'
  );
}

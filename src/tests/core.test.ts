import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { parseRapidPrefix } from '../db/actions';
import {
  buildLogLookup,
  computeGoalProgressPct,
  computeKeyResultProgress,
  getCurrentStreak,
} from '../db/calculations';
import { importLegacyV1Data } from '../db/legacyImport';
import { BuJoDatabase, type GoalObjective, type Habit, type HabitLog, type JournalEntry, type KeyResult } from '../db/schema';
import { base64ToUtf8, mergeRecordsLWW, utf8ToBase64 } from '../sync/mergeEngine';

describe('Rapid Logging Prefix Parser', () => {
  it('parses task, event, and note prefixes cleanly', () => {
    expect(parseRapidPrefix('. Viết báo cáo', 'note')).toEqual({
      type: 'task',
      title: 'Viết báo cáo',
    });
    expect(parseRapidPrefix('o Họp 10h sáng', 'task')).toEqual({
      type: 'event',
      title: 'Họp 10h sáng',
    });
    expect(parseRapidPrefix('- Ý tưởng mới về BuJo', 'task')).toEqual({
      type: 'note',
      title: 'Ý tưởng mới về BuJo',
    });
    expect(parseRapidPrefix('Ghi chú bình thường', 'note')).toEqual({
      type: 'note',
      title: 'Ghi chú bình thường',
    });
  });
});

describe('Sync Merge Engine & UTF-8 Base64', () => {
  it('merges concurrent edits from 2 devices without data loss and respects tombstones', () => {
    const local = [
      { id: 'a', val: 'local-old', updatedAt: '2026-12-26T08:00:00.000Z', deletedAt: null },
      { id: 'b', val: 'local-only', updatedAt: '2026-12-26T09:00:00.000Z', deletedAt: null },
      { id: 'c', val: 'deleted-on-phone', updatedAt: '2026-12-26T10:00:00.000Z', deletedAt: '2026-12-26T10:00:00.000Z' },
    ];
    const remote = [
      { id: 'a', val: 'remote-newer', updatedAt: '2026-12-26T09:30:00.000Z', deletedAt: null },
      { id: 'c', val: 'stale-alive', updatedAt: '2026-12-26T07:00:00.000Z', deletedAt: null },
      { id: 'd', val: 'remote-only', updatedAt: '2026-12-26T08:30:00.000Z', deletedAt: null },
    ];

    const { merged, changedLocally, changedRemotely } = mergeRecordsLWW(local, remote);
    expect(changedLocally).toBe(true);
    expect(changedRemotely).toBe(true);
    expect(merged.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(merged.find((x) => x.id === 'a')?.val).toBe('remote-newer');
    expect(merged.find((x) => x.id === 'b')?.val).toBe('local-only');
    expect(merged.find((x) => x.id === 'c')?.deletedAt).toBe('2026-12-26T10:00:00.000Z');
    expect(merged.find((x) => x.id === 'd')?.val).toBe('remote-only');
  });

  it('round-trips Vietnamese UTF-8 JSON through Base64 cleanly', () => {
    const sample = '{"title":"Theo dõi thói quen & Nhật ký buổi tối • ○ —"}';
    expect(base64ToUtf8(utf8ToBase64(sample))).toBe(sample);
  });
});

describe('Flexible Frequency Habit Streaks & OKR Calculations', () => {
  it('skips unscheduled weekend days for specific_days habits without breaking streak', () => {
    const habit: Habit = {
      id: 'h_wake',
      name: 'Dậy sớm',
      subtitle: 'T2-T6',
      type: 'boolean',
      target: 1,
      step: 1,
      unit: 'lần',
      color: 'amber',
      timeOfDay: 'morning',
      frequency: { type: 'specific_days', weekdays: [1, 2, 3, 4, 5] },
      archived: false,
      sortOrder: 0,
      createdAt: '2026-12-01',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    // 2026-12-21 is Monday; 2026-12-18 is Friday (Sat 19 & Sun 20 are off-days)
    const logs: HabitLog[] = [
      { id: '1', habitId: 'h_wake', dateKey: '2026-12-18', monthKey: '2026-12', value: 1, updatedAt: '' },
      { id: '2', habitId: 'h_wake', dateKey: '2026-12-21', monthKey: '2026-12', value: 1, updatedAt: '' },
    ];
    const lookup = buildLogLookup(logs);
    const streak = getCurrentStreak(habit, lookup, new Date(2026, 11, 21));
    expect(streak).toBe(2);
  });

  it('computes Goal & KeyResult progress automatically from habits and linked tasks', () => {
    const goal: GoalObjective = {
      id: 'g1',
      title: 'Đọc sách & Học sâu',
      description: '',
      area: 'learning',
      periodType: 'year',
      periodKey: '2026',
      status: 'active',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const krHabit: KeyResult = {
      id: 'kr1',
      goalId: 'g1',
      title: 'Đọc 100 trang',
      metricType: 'habit_sum',
      targetValue: 100,
      currentValue: 0,
      unit: 'trang',
      linkedHabitId: 'h_read',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const krTask: KeyResult = {
      id: 'kr2',
      goalId: 'g1',
      title: 'Hoàn thành 2 bài viết',
      metricType: 'tasks',
      targetValue: 2,
      currentValue: 0,
      unit: 'bài',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const logs: HabitLog[] = [
      { id: 'l1', habitId: 'h_read', dateKey: '2026-05-01', monthKey: '2026-05', value: 40, updatedAt: '' },
      { id: 'l2', habitId: 'h_read', dateKey: '2026-05-02', monthKey: '2026-05', value: 10, updatedAt: '' },
    ];
    const entries: JournalEntry[] = [
      {
        id: 'e1',
        type: 'task',
        title: 'Bài 1',
        note: '',
        dateKey: '2026-05-01',
        monthKey: '2026-05',
        timeOfDay: 'anytime',
        status: 'done',
        priority: 'medium',
        isMIT: false,
        tag: 'study',
        subtasks: [],
        goalKrId: 'kr2',
        migrationCount: 0,
        createdAt: '2026-05-01',
        updatedAt: '2026-05-01T00:00:00Z',
      },
      {
        id: 'e2',
        type: 'task',
        title: 'Bài 2',
        note: '',
        dateKey: '2026-05-02',
        monthKey: '2026-05',
        timeOfDay: 'anytime',
        status: 'open',
        priority: 'medium',
        isMIT: false,
        tag: 'study',
        subtasks: [],
        goalKrId: 'kr2',
        migrationCount: 0,
        createdAt: '2026-05-02',
        updatedAt: '2026-05-02T00:00:00Z',
      },
    ];

    expect(computeKeyResultProgress(krHabit, goal, [], logs, entries).pct).toBe(50);
    expect(computeKeyResultProgress(krTask, goal, [], logs, entries).pct).toBe(50);
    expect(computeGoalProgressPct(goal, [krHabit, krTask], [], logs, entries)).toBe(50);
  });
});

describe('Legacy v1 Data Migration', () => {
  it('migrates habits, logs, and todos from habittrack_local_v1 format into Dexie v2', async () => {
    const testDb = new BuJoDatabase('test_legacy_migration_db');
    const result = await importLegacyV1Data(
      {
        isDemo: false,
        lastUpdated: '2026-12-10T10:00:00.000Z',
        habits: [
          {
            id: 'h_water',
            name: 'Uống nước',
            subtitle: '8 cốc/ngày',
            type: 'counter',
            target: 8,
            step: 1,
            unit: 'cốc',
            color: 'sky',
            timeOfDay: 'anytime',
            createdAt: '2026-01-01',
          },
        ],
        logs: {
          h_water: {
            '2026-12-09': 6,
            '2026-12-10': 8,
          },
        },
        todos: [
          {
            id: 't1',
            title: 'Hoàn thiện kế hoạch tuần',
            dueDate: '2026-12-10',
            priority: 'high',
            tag: 'work',
            isMIT: true,
            done: false,
            subtasks: [{ id: 's1', title: 'Rà soát', done: true }],
          },
        ],
      },
      { replaceExisting: true, targetDb: testDb }
    );

    expect(result).toEqual({ habitsCount: 1, logsCount: 2, entriesCount: 1 });
    const migratedHabit = await testDb.habits.get('h_water');
    expect(migratedHabit?.frequency.type).toBe('daily');
    const migratedEntry = await testDb.entries.get('t1');
    expect(migratedEntry?.type).toBe('task');
    expect(migratedEntry?.isMIT).toBe(true);
    expect(migratedEntry?.subtasks).toHaveLength(1);
    const syncSt = await testDb.syncState.get('github');
    expect(syncSt?.dirtyFiles).toContain('meta/habits.json');
    expect(syncSt?.dirtyFiles).toContain('logs/2026-12.json');
    expect(syncSt?.dirtyFiles).toContain('entries/2026-12.json');

    await testDb.delete();
  });
});

describe('AI Review Coach Prompt Builder', () => {
  it('includes DeepSeek preset and summarizes habits, delayed tasks, goals, and reflection', async () => {
    const { AI_PROVIDER_PRESETS, buildReviewPrompt } = await import('../utils/aiCoach');
    expect(AI_PROVIDER_PRESETS.deepseek.endpoint).toBe('https://api.deepseek.com/chat/completions');
    expect(AI_PROVIDER_PRESETS.deepseek.defaultModel).toBe('deepseek-chat');

    const prompt = buildReviewPrompt({
      periodType: 'week',
      periodKey: '2026-W52',
      referenceDateKey: '2026-12-27',
      habits: [
        {
          id: 'h1',
          name: 'Đọc sách',
          subtitle: '30 trang',
          type: 'counter',
          target: 30,
          step: 10,
          unit: 'trang',
          color: 'coral',
          timeOfDay: 'evening',
          frequency: { type: 'daily' },
          archived: false,
          sortOrder: 0,
          createdAt: '2026-01-01',
          updatedAt: '2026-12-27T00:00:00Z',
        },
      ],
      habitLogs: [],
      logLookup: { h1: { '2026-12-27': 30 } },
      entries: [
        {
          id: 'e1',
          type: 'task',
          title: 'Dọn dẹp tủ sách',
          note: '',
          dateKey: '2026-12-26',
          monthKey: '2026-12',
          timeOfDay: 'anytime',
          status: 'open',
          priority: 'medium',
          isMIT: false,
          tag: 'personal',
          subtasks: [],
          migrationCount: 4,
          createdAt: '2026-12-20',
          updatedAt: '2026-12-26T00:00:00Z',
        },
      ],
      goals: [],
      keyResults: [],
      wins: 'Duy trì đọc sách đều',
      lessons: 'Ngủ hơi muộn cuối tuần',
      nextFocus: 'Ngủ trước 23h',
    });

    expect(prompt).toContain('Tuần 2026-W52');
    expect(prompt).toContain('Đọc sách');
    expect(prompt).toContain('Dọn dẹp tủ sách');
    expect(prompt).toContain('4 lần');
    expect(prompt).toContain('Duy trì đọc sách đều');
  });
});


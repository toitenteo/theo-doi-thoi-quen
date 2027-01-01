import { LEGACY_STORAGE_KEY } from '../utils/constants';
import {
  addDays,
  addMonthsToMonthKey,
  nowIso,
  toDateKey,
  toMonthKey,
  toWeekKey,
} from '../utils/date';
import {
  db,
  entryShardPath,
  habitLogShardPath,
  markShardsDirty,
  reviewShardPath,
  type BuJoDatabase,
  type DiaryEntry,
  type GoalObjective,
  type Habit,
  type HabitLog,
  type JournalEntry,
  type KeyResult,
  type LegacyV1Data,
  type PeriodicReview,
} from './schema';

export function isLegacyV1Payload(input: unknown): input is LegacyV1Data {
  if (!input || typeof input !== 'object') return false;
  const obj = input as Record<string, unknown>;
  return Array.isArray(obj.habits) && typeof obj.logs === 'object' && obj.logs !== null;
}

/**
 * Converts legacy v1 JSON (from index.html localStorage['habittrack_local_v1'] or exported backup)
 * into Dexie v2 records without losing any habit logs, MIT flags, priorities, tags, or subtasks.
 */
export async function importLegacyV1Data(
  payload: LegacyV1Data,
  options: { replaceExisting?: boolean; targetDb?: BuJoDatabase } = {}
): Promise<{ habitsCount: number; logsCount: number; entriesCount: number }> {
  const targetDb = options.targetDb ?? db;
  const stamp = payload.lastUpdated || nowIso();

  const habits: Habit[] = payload.habits.map((h, idx) => ({
    id: h.id,
    name: h.name,
    subtitle: h.subtitle ?? '',
    type: h.type === 'counter' ? 'counter' : 'boolean',
    target: Math.max(1, Number(h.target) || 1),
    step: Math.max(1, Number(h.step) || 1),
    unit: h.unit || 'lần',
    color: h.color || 'sky',
    timeOfDay: h.timeOfDay || 'anytime',
    frequency: { type: 'daily' },
    goalKrId: null,
    archived: false,
    sortOrder: idx,
    createdAt: h.createdAt || toDateKey(new Date()),
    updatedAt: stamp,
    deletedAt: null,
  }));

  const logs: HabitLog[] = [];
  const dirtySet = new Set<string>(['meta/habits.json', 'meta/settings.json']);

  for (const [habitId, byDate] of Object.entries(payload.logs || {})) {
    if (!byDate || typeof byDate !== 'object') continue;
    for (const [dateKey, rawVal] of Object.entries(byDate)) {
      const value = Number(rawVal) || 0;
      if (value <= 0) continue;
      logs.push({
        id: `${habitId}::${dateKey}`,
        habitId,
        dateKey,
        monthKey: dateKey.slice(0, 7),
        value,
        updatedAt: stamp,
        deletedAt: null,
      });
      dirtySet.add(habitLogShardPath(dateKey));
    }
  }

  const entries: JournalEntry[] = (payload.todos || []).map((t) => {
    const dateKey = t.dueDate || null;
    const entry: JournalEntry = {
      id: t.id,
      type: 'task',
      title: t.title,
      note: t.note || '',
      dateKey,
      monthKey: dateKey ? dateKey.slice(0, 7) : 'inbox',
      futureMonth: null,
      timeOfDay: t.timeOfDay || 'anytime',
      startTime: null,
      endTime: null,
      status: t.done ? 'done' : 'open',
      priority: t.priority || 'medium',
      isMIT: Boolean(t.isMIT),
      tag: t.tag || 'personal',
      subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
      goalKrId: null,
      migrationCount: 0,
      migratedFromId: null,
      completedAt: t.completedAt || null,
      createdAt: t.createdAt || toDateKey(new Date()),
      updatedAt: stamp,
      deletedAt: null,
    };
    dirtySet.add(entryShardPath(entry));
    return entry;
  });

  await targetDb.transaction(
    'rw',
    [targetDb.habits, targetDb.habitLogs, targetDb.entries, targetDb.settings, targetDb.syncState],
    async () => {
      if (options.replaceExisting) {
        await targetDb.habits.clear();
        await targetDb.habitLogs.clear();
        await targetDb.entries.clear();
      }
      if (habits.length) await targetDb.habits.bulkPut(habits);
      if (logs.length) await targetDb.habitLogs.bulkPut(logs);
      if (entries.length) await targetDb.entries.bulkPut(entries);

      const existingSettings = await targetDb.settings.get('app');
      await targetDb.settings.put({
        id: 'app',
        isDemo: Boolean(payload.isDemo),
        timelineStartHour: existingSettings?.timelineStartHour ?? 6,
        timelineEndHour: existingSettings?.timelineEndHour ?? 23,
        showTimelineDefault: existingSettings?.showTimelineDefault ?? true,
        legacyMigrated: true,
        updatedAt: nowIso(),
      });
    }
  );

  await markShardsDirty(Array.from(dirtySet), targetDb);

  return {
    habitsCount: habits.length,
    logsCount: logs.length,
    entriesCount: entries.length,
  };
}

/**
 * Generates realistic Bullet Journal + Habit Tracker + OKR demo data
 * for first-time users (easily cleared with 1 click).
 */
export async function seedDemoData(targetDb: BuJoDatabase = db, refDate = new Date()): Promise<void> {
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const todayStr = toDateKey(today);
  const yesterdayStr = toDateKey(addDays(today, -1));
  const twoDaysAgoStr = toDateKey(addDays(today, -2));
  const tomorrowStr = toDateKey(addDays(today, 1));
  const year = today.getFullYear();
  const nextMonthKey = addMonthsToMonthKey(toMonthKey(today), 1);
  const twoMonthsLaterKey = addMonthsToMonthKey(toMonthKey(today), 2);
  const stamp = nowIso();

  const goals: GoalObjective[] = [
    {
      id: 'g_health',
      title: `Nền tảng sức khỏe bền vững ${year}`,
      description: 'Duy trì vận động đều đặn, uống đủ nước và ngủ đúng giờ.',
      area: 'health',
      periodType: 'year',
      periodKey: String(year),
      status: 'active',
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'g_learning',
      title: 'Đọc sâu & nâng cấp tư duy hệ thống',
      description: 'Đọc sách mỗi tối và hoàn thành dự án học tập trọng tâm trong quý.',
      area: 'learning',
      periodType: 'year',
      periodKey: String(year),
      status: 'active',
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
  ];

  const keyResults: KeyResult[] = [
    {
      id: 'kr_read_pages',
      goalId: 'g_learning',
      title: 'Đọc tối thiểu 6.000 trang sách trong năm',
      metricType: 'habit_sum',
      targetValue: 6000,
      currentValue: 0,
      unit: 'trang',
      linkedHabitId: 'h_read',
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'kr_steps_days',
      goalId: 'g_health',
      title: 'Đạt mốc 10.000 bước ít nhất 220 ngày',
      metricType: 'habit_days',
      targetValue: 220,
      currentValue: 0,
      unit: 'ngày',
      linkedHabitId: 'h_steps',
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'kr_bujo_system',
      goalId: 'g_learning',
      title: 'Hoàn thiện hệ thống Bullet Journal & kế hoạch cá nhân',
      metricType: 'tasks',
      targetValue: 3,
      currentValue: 0,
      unit: 'mốc',
      linkedHabitId: null,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
  ];

  const habits: Habit[] = [
    {
      id: 'h_water',
      name: 'Uống nước',
      subtitle: '8 cốc mỗi ngày',
      type: 'counter',
      target: 8,
      step: 1,
      unit: 'cốc',
      color: 'sky',
      timeOfDay: 'anytime',
      frequency: { type: 'daily' },
      goalKrId: null,
      archived: false,
      sortOrder: 0,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'h_read',
      name: 'Đọc sách',
      subtitle: '30 trang mỗi tối',
      type: 'counter',
      target: 30,
      step: 10,
      unit: 'trang',
      color: 'coral',
      timeOfDay: 'evening',
      frequency: { type: 'daily' },
      goalKrId: 'kr_read_pages',
      archived: false,
      sortOrder: 1,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'h_steps',
      name: 'Đi bộ 10k bước',
      subtitle: '10 nghìn bước/ngày',
      type: 'counter',
      target: 10,
      step: 2,
      unit: 'nghìn bước',
      color: 'teal',
      timeOfDay: 'afternoon',
      frequency: { type: 'daily' },
      goalKrId: 'kr_steps_days',
      archived: false,
      sortOrder: 2,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'h_gym',
      name: 'Tập thể lực',
      subtitle: '3 buổi mỗi tuần',
      type: 'boolean',
      target: 1,
      step: 1,
      unit: 'buổi',
      color: 'emerald',
      timeOfDay: 'morning',
      frequency: { type: 'weekly_count', daysPerWeek: 3 },
      goalKrId: null,
      archived: false,
      sortOrder: 3,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'h_wake',
      name: 'Dậy sớm 06:00',
      subtitle: 'Thứ 2 – Thứ 6',
      type: 'boolean',
      target: 1,
      step: 1,
      unit: 'lần',
      color: 'amber',
      timeOfDay: 'morning',
      frequency: { type: 'specific_days', weekdays: [1, 2, 3, 4, 5] },
      goalKrId: null,
      archived: false,
      sortOrder: 4,
      createdAt: `${year}-01-01`,
      updatedAt: stamp,
      deletedAt: null,
    },
  ];

  // Deterministic PRNG for realistic year heatmap
  let seed = 20261227;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const baseRates: Record<string, number> = {
    h_water: 0.86,
    h_read: 0.82,
    h_steps: 0.75,
    h_gym: 0.5,
    h_wake: 0.78,
  };

  const logs: HabitLog[] = [];
  const startOfYear = new Date(year, 0, 1);

  for (const h of habits) {
    const rate = baseRates[h.id] ?? 0.75;
    let cursor = new Date(startOfYear.getTime());
    while (cursor <= today) {
      const dateKey = toDateKey(cursor);
      const r = rand();
      let val = 0;
      if (r < rate * 0.74) {
        val = h.target;
      } else if (r < rate) {
        val =
          h.type === 'boolean'
            ? 1
            : Math.max(h.step, Math.round((h.target * (0.4 + rand() * 0.5)) / h.step) * h.step);
      }
      if (val > 0) {
        logs.push({
          id: `${h.id}::${dateKey}`,
          habitId: h.id,
          dateKey,
          monthKey: dateKey.slice(0, 7),
          value: val,
          updatedAt: stamp,
          deletedAt: null,
        });
      }
      cursor = addDays(cursor, 1);
    }
  }

  const entries: JournalEntry[] = [
    {
      id: 'e_demo_1',
      type: 'task',
      title: 'Chốt 3 mục tiêu trọng tâm tuần này',
      note: 'Rà soát tiến độ OKR và dọn các việc tồn đọng',
      dateKey: todayStr,
      monthKey: toMonthKey(today),
      futureMonth: null,
      timeOfDay: 'morning',
      startTime: '08:30',
      endTime: '09:30',
      status: 'open',
      priority: 'high',
      isMIT: true,
      tag: 'work',
      subtasks: [
        { id: 'st_1', title: 'Xem lại Heatmap thói quen tuần trước', done: true },
        { id: 'st_2', title: 'Sắp xếp khung giờ Deep Work', done: false },
      ],
      goalKrId: 'kr_bujo_system',
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_2',
      type: 'event',
      title: 'Họp đồng bộ kế hoạch sản phẩm',
      note: 'Chuẩn bị danh sách câu hỏi trọng tâm',
      dateKey: todayStr,
      monthKey: toMonthKey(today),
      futureMonth: null,
      timeOfDay: 'morning',
      startTime: '10:00',
      endTime: '11:00',
      status: 'open',
      priority: 'medium',
      isMIT: false,
      tag: 'work',
      subtasks: [],
      goalKrId: null,
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_3',
      type: 'task',
      title: 'Đọc chương 4 sách Atomic Habits & ghi chú 3 ý chính',
      note: '',
      dateKey: todayStr,
      monthKey: toMonthKey(today),
      futureMonth: null,
      timeOfDay: 'evening',
      startTime: '20:30',
      endTime: '21:30',
      status: 'open',
      priority: 'medium',
      isMIT: true,
      tag: 'study',
      subtasks: [],
      goalKrId: 'kr_bujo_system',
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_4',
      type: 'note',
      title: 'Buổi sáng làm việc tập trung tốt nhất khi tắt thông báo điện thoại 90 phút đầu ngày',
      note: '',
      dateKey: todayStr,
      monthKey: toMonthKey(today),
      futureMonth: null,
      timeOfDay: 'morning',
      startTime: null,
      endTime: null,
      status: 'open',
      priority: 'low',
      isMIT: false,
      tag: 'personal',
      subtasks: [],
      goalKrId: null,
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_5',
      type: 'task',
      title: 'Tổng kết chi tiêu cá nhân cuối tháng',
      note: 'Thử các nút Migration > / < / ✕ cho việc tồn từ hôm qua',
      dateKey: yesterdayStr,
      monthKey: yesterdayStr.slice(0, 7),
      futureMonth: null,
      timeOfDay: 'anytime',
      startTime: null,
      endTime: null,
      status: 'open',
      priority: 'medium',
      isMIT: false,
      tag: 'finance',
      subtasks: [],
      goalKrId: null,
      migrationCount: 3,
      migratedFromId: null,
      completedAt: null,
      createdAt: twoDaysAgoStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_6',
      type: 'task',
      title: 'Thiết lập repo Private GitHub để bật đồng bộ đa thiết bị',
      note: 'Tạo Fine-Grained PAT chỉ cấp quyền 1 repo dữ liệu',
      dateKey: tomorrowStr,
      monthKey: tomorrowStr.slice(0, 7),
      futureMonth: null,
      timeOfDay: 'afternoon',
      startTime: '14:00',
      endTime: '14:45',
      status: 'open',
      priority: 'medium',
      isMIT: false,
      tag: 'personal',
      subtasks: [],
      goalKrId: 'kr_bujo_system',
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_7',
      type: 'task',
      title: 'Khám sức khỏe tổng quát định kỳ',
      note: 'Đặt lịch vào tuần thứ 2 của tháng',
      dateKey: null,
      monthKey: nextMonthKey,
      futureMonth: nextMonthKey,
      timeOfDay: 'anytime',
      startTime: null,
      endTime: null,
      status: 'scheduled',
      priority: 'medium',
      isMIT: false,
      tag: 'health',
      subtasks: [],
      goalKrId: null,
      migrationCount: 1,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
    {
      id: 'e_demo_8',
      type: 'event',
      title: 'Gia hạn bảo hiểm & rà soát tài chính quý',
      note: '',
      dateKey: null,
      monthKey: twoMonthsLaterKey,
      futureMonth: twoMonthsLaterKey,
      timeOfDay: 'anytime',
      startTime: null,
      endTime: null,
      status: 'scheduled',
      priority: 'low',
      isMIT: false,
      tag: 'finance',
      subtasks: [],
      goalKrId: null,
      migrationCount: 0,
      migratedFromId: null,
      completedAt: null,
      createdAt: todayStr,
      updatedAt: stamp,
      deletedAt: null,
    },
  ];

  const weekReview: PeriodicReview = {
    id: `week::${toWeekKey(today)}`,
    periodType: 'week',
    periodKey: toWeekKey(today),
    yearKey: String(year),
    wins: 'Duy trì đều thói quen uống nước và đọc sách buổi tối.',
    lessons: 'Cần giới hạn tối đa 3 việc MIT mỗi ngày để tránh dàn trải.',
    nextFocus: 'Ưu tiên khung Deep Work 08:30–10:00 mỗi sáng.',
    migratedCount: 2,
    cancelledCount: 1,
    updatedAt: stamp,
    deletedAt: null,
  };

  // Seed 3 sample diary entries clamped inside the current month so they show on the calendar
  const clampDayInMonth = (offsetDays: number): string => {
    const targetDay = today.getDate() - offsetDays;
    if (targetDay >= 1) {
      return toDateKey(new Date(year, today.getMonth(), targetDay));
    }
    const maxDay = new Date(year, today.getMonth() + 1, 0).getDate();
    return toDateKey(new Date(year, today.getMonth(), Math.min(maxDay, today.getDate() + Math.abs(targetDay) + 1)));
  };
  const diaryDate1 = todayStr;
  const diaryDate2 = clampDayInMonth(2);
  const diaryDate3 = clampDayInMonth(4);
  const diaryDatesUnique = Array.from(new Set([diaryDate1, diaryDate2, diaryDate3]));
  const sampleDiaryTemplates: Omit<DiaryEntry, 'id' | 'dateKey' | 'monthKey' | 'createdAt' | 'updatedAt' | 'deletedAt'>[] = [
    {
      title: 'Khởi đầu năm mới nhẹ nhàng',
      emojis: ['😊', '☕', '✨'],
      blocks: [
        {
          id: 'db_1',
          kind: 'text',
          html: 'Sáng nay ngồi uống cà phê ấm và sắp xếp lại sổ BuJo. Mình muốn giữ nhịp sống <mark data-hl="yellow" style="background-color:#FEF08A;color:#1C1B18">chậm rãi nhưng đều đặn</mark>, không ôm quá nhiều việc cùng lúc.<br/><br/>Điều quan trọng nhất tuần này là <u>ngủ đủ giấc</u> và giữ thói quen <span style="color:#2F7D6C">đọc sách 30 trang mỗi tối</span>.',
        },
      ],
    },
    {
      title: 'Buổi đi dạo chiều mát',
      emojis: ['🚶', '🌤️', '🎵'],
      blocks: [
        {
          id: 'db_2',
          kind: 'text',
          html: 'Cuối buổi chiều ra ngoài đi bộ nghe nhạc khoảng 40 phút. Không khí trong lành giúp đầu óc <span style="color:#3E82B5">tỉnh táo hẳn lên</span> sau cả ngày nhìn màn hình.<br/><br/>Nhớ duy trì thói quen này ít nhất <mark data-hl="mint" style="background-color:#C7EFE0;color:#1C1B18">3 lần mỗi tuần</mark>.',
        },
      ],
    },
    {
      title: 'Bữa tối ấm áp ở nhà',
      emojis: ['🍳', '❤️', '🏠'],
      blocks: [
        {
          id: 'db_3',
          kind: 'text',
          html: 'Tự nấu món canh chua đơn giản mà ngon bất ngờ. Cảm giác <span style="color:#C85D4B">bình yên</span> khi gác lại điện thoại và ăn tối trọn vẹn.<br/><br/>Ghi nhớ nhỏ: <u>bớt kỳ vọng hoàn hảo</u>, chỉ cần mỗi ngày tốt hơn một chút.',
        },
      ],
    },
  ];
  const diaryEntries: DiaryEntry[] = diaryDatesUnique.map((dk, idx) => ({
    id: dk,
    dateKey: dk,
    monthKey: dk.slice(0, 7),
    ...sampleDiaryTemplates[idx % sampleDiaryTemplates.length],
    createdAt: stamp,
    updatedAt: stamp,
    deletedAt: null,
  }));

  await targetDb.transaction(
    'rw',
    [
      targetDb.habits,
      targetDb.habitLogs,
      targetDb.entries,
      targetDb.goals,
      targetDb.keyResults,
      targetDb.reviews,
      targetDb.diaryEntries,
      targetDb.mediaBlobs,
      targetDb.settings,
      targetDb.syncState,
    ],
    async () => {
      await targetDb.habits.clear();
      await targetDb.habitLogs.clear();
      await targetDb.entries.clear();
      await targetDb.goals.clear();
      await targetDb.keyResults.clear();
      await targetDb.reviews.clear();
      await targetDb.diaryEntries.clear();
      await targetDb.mediaBlobs.clear();

      await targetDb.habits.bulkPut(habits);
      await targetDb.habitLogs.bulkPut(logs);
      await targetDb.entries.bulkPut(entries);
      await targetDb.goals.bulkPut(goals);
      await targetDb.keyResults.bulkPut(keyResults);
      await targetDb.reviews.put(weekReview);
      await targetDb.diaryEntries.bulkPut(diaryEntries);

      await targetDb.settings.put({
        id: 'app',
        isDemo: true,
        timelineStartHour: 6,
        timelineEndHour: 23,
        showTimelineDefault: true,
        legacyMigrated: false,
        updatedAt: stamp,
      });
    }
  );
  await markShardsDirty([reviewShardPath(String(year))], targetDb);
}

export async function clearAllDataForFreshStart(targetDb: BuJoDatabase = db): Promise<void> {
  const stamp = nowIso();
  await targetDb.transaction(
    'rw',
    [
      targetDb.habits,
      targetDb.habitLogs,
      targetDb.entries,
      targetDb.goals,
      targetDb.keyResults,
      targetDb.reviews,
      targetDb.diaryEntries,
      targetDb.mediaBlobs,
      targetDb.settings,
    ],
    async () => {
      await targetDb.habits.clear();
      await targetDb.habitLogs.clear();
      await targetDb.entries.clear();
      await targetDb.goals.clear();
      await targetDb.keyResults.clear();
      await targetDb.reviews.clear();
      await targetDb.diaryEntries.clear();
      await targetDb.mediaBlobs.clear();
      await targetDb.settings.put({
        id: 'app',
        isDemo: false,
        timelineStartHour: 6,
        timelineEndHour: 23,
        showTimelineDefault: true,
        legacyMigrated: true,
        updatedAt: stamp,
      });
    }
  );
}

/**
 * Bootstrap database on first launch:
 * 1. If Dexie already has settings, do nothing.
 * 2. Otherwise check localStorage['habittrack_local_v1'] — if user has real v1 data, auto-migrate 100%!
 * 3. Otherwise seed demo Bullet Journal + Habit data.
 */
export async function bootstrapDatabase(targetDb: BuJoDatabase = db): Promise<'existing' | 'migrated_v1' | 'demo'> {
  const existingSettings = await targetDb.settings.get('app');
  if (existingSettings) {
    return 'existing';
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isLegacyV1Payload(parsed) && !parsed.isDemo && parsed.habits.length > 0) {
          await importLegacyV1Data(parsed, { replaceExisting: true, targetDb });
          return 'migrated_v1';
        }
      }
    }
  } catch {
    // Fallback to demo data if localStorage is unavailable or malformed
  }

  await seedDemoData(targetDb);
  return 'demo';
}

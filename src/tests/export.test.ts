import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type {
  GoalObjective,
  Habit,
  HabitLog,
  JournalEntry,
  KeyResult,
  PeriodicReview,
} from '../db/schema';
import {
  collectExportDataset,
  DEFAULT_BLANK_PAGES,
  resolveDateRange,
  type ExportRawSnapshot,
} from '../utils/exportCommon';
import { buildBuJoExcelBuffer } from '../utils/exportExcel';
import { buildNotebookHtml } from '../utils/exportNotebookHtml';

function createFixtureSnapshot(): ExportRawSnapshot {
  const habits: Habit[] = [
    {
      id: 'h_meditate',
      name: 'Thiền buổi sáng',
      subtitle: '10 phút',
      type: 'boolean',
      target: 1,
      step: 1,
      unit: 'lần',
      color: 'teal',
      timeOfDay: 'morning',
      frequency: { type: 'daily' },
      archived: false,
      sortOrder: 0,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
    {
      id: 'h_read',
      name: 'Đọc sách',
      subtitle: '30 trang',
      type: 'counter',
      target: 30,
      step: 5,
      unit: 'trang',
      color: 'indigo',
      timeOfDay: 'evening',
      frequency: { type: 'specific_days', weekdays: [1, 2, 3, 4, 5] },
      archived: false,
      sortOrder: 1,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
    {
      id: 'h_old',
      name: 'Uống trà xanh',
      subtitle: 'Đã ngưng',
      type: 'boolean',
      target: 1,
      step: 1,
      unit: 'ly',
      color: 'emerald',
      timeOfDay: 'afternoon',
      frequency: { type: 'weekly_count', daysPerWeek: 3 },
      archived: true,
      sortOrder: 2,
      createdAt: '2026-09-01T00:00:00Z',
      updatedAt: '2026-11-15T00:00:00Z',
    },
  ];

  const habitLogs: HabitLog[] = [
    { id: 'h_meditate::2026-11-05', habitId: 'h_meditate', dateKey: '2026-11-05', monthKey: '2026-11', value: 1, updatedAt: '' },
    { id: 'h_old::2026-11-05', habitId: 'h_old', dateKey: '2026-11-05', monthKey: '2026-11', value: 1, updatedAt: '' },
    { id: 'h_meditate::2026-12-01', habitId: 'h_meditate', dateKey: '2026-12-01', monthKey: '2026-12', value: 1, updatedAt: '' },
    { id: 'h_read::2026-12-01', habitId: 'h_read', dateKey: '2026-12-01', monthKey: '2026-12', value: 40, updatedAt: '' },
    { id: 'h_read::2026-12-02', habitId: 'h_read', dateKey: '2026-12-02', monthKey: '2026-12', value: 15, updatedAt: '' },
  ];

  const entries: JournalEntry[] = [
    {
      id: 'e_dec_late',
      type: 'task',
      title: 'Gửi báo cáo tổng kết <script>alert(1)</script>',
      note: 'Dòng ghi chú 1\nDòng ghi chú 2 & "trích dẫn"',
      dateKey: '2026-12-10',
      monthKey: '2026-12',
      timeOfDay: 'morning',
      startTime: '09:00',
      endTime: '10:30',
      status: 'done',
      priority: 'high',
      isMIT: true,
      tag: 'work',
      subtasks: [
        { id: 's1', title: 'Tổng hợp số liệu', done: true },
        { id: 's2', title: 'Kiểm tra biểu đồ', done: false },
      ],
      goalKrId: 'kr_tasks',
      migrationCount: 0,
      createdAt: '2026-12-10T01:00:00Z',
      updatedAt: '2026-12-10T02:00:00Z',
    },
    {
      id: 'e_nov_migrated',
      type: 'task',
      title: 'Dọn dẹp ghi chú tháng cũ',
      note: '',
      dateKey: '2026-11-05',
      monthKey: '2026-11',
      timeOfDay: 'afternoon',
      status: 'migrated',
      priority: 'medium',
      isMIT: false,
      tag: 'personal',
      subtasks: [],
      migrationCount: 2,
      createdAt: '2026-11-05T03:00:00Z',
      updatedAt: '2026-11-05T04:00:00Z',
    },
    {
      id: 'e_dec_cancelled',
      type: 'task',
      title: 'Họp không cần thiết',
      note: 'Đã giải quyết qua email',
      dateKey: '2026-12-03',
      monthKey: '2026-12',
      timeOfDay: 'evening',
      status: 'cancelled',
      priority: 'low',
      isMIT: false,
      tag: 'work',
      subtasks: [],
      migrationCount: 0,
      createdAt: '2026-12-03T01:00:00Z',
      updatedAt: '2026-12-03T02:00:00Z',
    },
    {
      id: 'e_dec_event',
      type: 'event',
      title: 'Khám sức khỏe định kỳ',
      note: '',
      dateKey: '2026-12-10',
      monthKey: '2026-12',
      timeOfDay: 'afternoon',
      startTime: '14:00',
      endTime: '15:30',
      status: 'open',
      priority: 'medium',
      isMIT: false,
      tag: 'health',
      subtasks: [],
      migrationCount: 0,
      createdAt: '2026-12-10T01:10:00Z',
      updatedAt: '2026-12-10T01:10:00Z',
    },
    {
      id: 'e_future',
      type: 'task',
      title: 'Đăng ký giải chạy mùa xuân',
      note: 'Đặt mục tiêu 10km',
      dateKey: null,
      monthKey: '2027-03',
      futureMonth: '2027-03',
      timeOfDay: 'anytime',
      status: 'scheduled',
      priority: 'medium',
      isMIT: false,
      tag: 'health',
      subtasks: [],
      migrationCount: 0,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'e_inbox',
      type: 'note',
      title: 'Ý tưởng viết blog về Bullet Journal',
      note: '',
      dateKey: null,
      monthKey: 'inbox',
      futureMonth: null,
      timeOfDay: 'anytime',
      status: 'open',
      priority: 'low',
      isMIT: false,
      tag: 'study',
      subtasks: [],
      migrationCount: 0,
      createdAt: '2026-12-02T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
    },
    {
      id: 'e_deleted',
      type: 'task',
      title: 'Mục đã bị xóa không được xuất',
      note: '',
      dateKey: '2026-12-04',
      monthKey: '2026-12',
      timeOfDay: 'anytime',
      status: 'open',
      priority: 'low',
      isMIT: false,
      tag: 'other',
      subtasks: [],
      migrationCount: 0,
      createdAt: '2026-12-04T00:00:00Z',
      updatedAt: '2026-12-04T00:00:00Z',
      deletedAt: '2026-12-05T00:00:00Z',
    },
  ];

  const goals: GoalObjective[] = [
    {
      id: 'g_2026',
      title: 'Nâng cao sức khỏe & học sâu',
      description: 'Duy trì nhịp sống đều đặn cuối năm',
      area: 'learning',
      periodType: 'quarter',
      periodKey: '2026-Q4',
      status: 'active',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
  ];

  const keyResults: KeyResult[] = [
    {
      id: 'kr_read',
      goalId: 'g_2026',
      title: 'Đọc 100 trang sách trong Q4',
      metricType: 'habit_sum',
      targetValue: 100,
      currentValue: 0,
      unit: 'trang',
      linkedHabitId: 'h_read',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
    {
      id: 'kr_tasks',
      goalId: 'g_2026',
      title: 'Hoàn thành báo cáo trọng tâm',
      metricType: 'tasks',
      targetValue: 2,
      currentValue: 0,
      unit: 'việc',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
  ];

  const reviews: PeriodicReview[] = [
    {
      id: 'month::2026-11',
      periodType: 'month',
      periodKey: '2026-11',
      yearKey: '2026',
      wins: 'Duy trì thiền tốt đầu tháng',
      lessons: 'Cần giảm số việc dời',
      nextFocus: 'Ưu tiên 1 MIT mỗi sáng',
      migratedCount: 2,
      cancelledCount: 0,
      aiFeedback: 'SECRET_AI_COMMENT_NOV',
      updatedAt: '2026-11-30T12:00:00Z',
    },
    {
      id: 'week::2026-W50',
      periodType: 'week',
      periodKey: '2026-W50',
      yearKey: '2026',
      wins: 'Chốt xong báo cáo',
      lessons: 'Cần ngủ sớm hơn',
      nextFocus: 'Lên kế hoạch tuần mới',
      migratedCount: 0,
      cancelledCount: 1,
      aiFeedback: 'SECRET_AI_COMMENT_DEC',
      updatedAt: '2026-12-13T12:00:00Z',
    },
  ];

  return { habits, habitLogs, entries, goals, keyResults, reviews };
}

describe('Export dataset resolution & filtering', () => {
  it('resolves presets, swaps reversed custom range, and sorts entries oldest to newest', () => {
    const snap = createFixtureSnapshot();
    const ref = new Date(2026, 11, 20); // 2026-12-20

    const monthRange = resolveDateRange('this_month', '', '', snap, ref);
    expect(monthRange.startDate).toBe('2026-12-01');
    expect(monthRange.endDate).toBe('2026-12-31');

    const quarterRange = resolveDateRange('this_quarter', '', '', snap, ref);
    expect(quarterRange.startDate).toBe('2026-10-01');
    expect(quarterRange.endDate).toBe('2026-12-31');

    const reversedCustom = resolveDateRange('custom', '2026-12-15', '2026-11-01', snap, ref);
    expect(reversedCustom.startDate).toBe('2026-11-01');
    expect(reversedCustom.endDate).toBe('2026-12-15');

    const allRange = resolveDateRange('all', '', '', snap, ref);
    const dataset = collectExportDataset(snap, allRange, '2026-12-31T08:00:00Z');

    // Oldest -> Newest and deleted entry excluded
    expect(dataset.dailyEntries.map((e) => e.id)).toEqual([
      'e_nov_migrated',
      'e_dec_cancelled',
      'e_dec_late',
      'e_dec_event',
    ]);
    expect(dataset.futureEntries.map((e) => e.id)).toEqual(['e_future']);
    expect(dataset.inboxEntries.map((e) => e.id)).toEqual(['e_inbox']);
    expect(dataset.months).toEqual(['2026-11', '2026-12']);
    expect(dataset.reviews.map((r) => r.id)).toEqual(['month::2026-11', 'week::2026-W50']);

    // Goal progress uses full snapshot (read = 40+15 = 55/100 => 55%, task = 1/1 => 100%, goal = 78%)
    expect(dataset.goals[0].keyResults[0].progress.current).toBe(55);
    expect(dataset.goals[0].keyResults[1].progress.pct).toBe(100);
    expect(dataset.goals[0].progressPct).toBe(78);
  });
});

describe('BuJo Excel 7-tab workbook exporter', () => {
  it('builds a valid .xlsx with 7 sheets, clean formulas, blank rows, archived habits, and unique CF priorities', async () => {
    const snap = createFixtureSnapshot();
    const range = resolveDateRange('all', '', '', snap, new Date(2026, 11, 20));
    const dataset = collectExportDataset(snap, range, '2026-12-31T08:00:00Z');

    const bytes = await buildBuJoExcelBuffer(dataset, {
      bookTitle: 'Nhật ký của Minh',
      authorName: 'Minh Anh',
    });
    expect(bytes.byteLength).toBeGreaterThan(5000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

    // Exact 7 sheet names in order
    expect(wb.worksheets.map((ws) => ws.name)).toEqual([
      'Dashboard',
      'Daily Log',
      'Habit Tracker',
      'Future & Inbox',
      'Goals & OKR',
      'Reviews',
      'Danh mục',
    ]);

    // Check EVERY formula across ALL sheets has no leading '='
    let formulaCount = 0;
    for (const ws of wb.worksheets) {
      ws.eachRow((row) => {
        row.eachCell((cell) => {
          const val = cell.value;
          if (val && typeof val === 'object' && 'formula' in val && typeof val.formula === 'string') {
            formulaCount++;
            expect(val.formula.startsWith('='), `${ws.name}!${cell.address} formula starts with =`).toBe(false);
          }
        });
      });

      // Check conditional formatting priorities are strictly unique positive integers
      const modelCf = (ws as unknown as { conditionalFormattings?: Array<{ rules: Array<{ priority?: number }> }> }).conditionalFormattings ?? [];
      const seenPriorities = new Set<number>();
      for (const cf of modelCf) {
        for (const rule of cf.rules) {
          expect(typeof rule.priority).toBe('number');
          expect((rule.priority ?? 0) > 0).toBe(true);
          expect(seenPriorities.has(rule.priority!)).toBe(false);
          seenPriorities.add(rule.priority!);
        }
      }
    }
    expect(formulaCount).toBeGreaterThan(100);

    // Daily Log checks: oldest -> newest + 60 blank rows with formula & dropdown
    const dailyWs = wb.getWorksheet('Daily Log')!;
    expect(dailyWs.getCell('I5').value).toBe('Dọn dẹp ghi chú tháng cũ');
    expect(dailyWs.getCell('I6').value).toBe('Họp không cần thiết');
    expect(dailyWs.getCell('I7').value).toBe('Gửi báo cáo tổng kết <script>alert(1)</script>');
    expect(dailyWs.getCell('G7').value).toBe('★');
    expect(dailyWs.getCell('I8').value).toBe('Khám sức khỏe định kỳ');

    // Row 9 is first blank row, row 68 is 60th blank row
    const blankFormula = dailyWs.getCell('D68').value as { formula?: string };
    expect(blankFormula.formula).toBeTruthy();
    expect(dailyWs.getCell('E68').dataValidation?.type).toBe('list');
    expect(dailyWs.getCell('I69').value).toBeNull();

    // Habit Tracker checks: ✓ for boolean, number for counter, archived habit present, next month blank block
    const habitWs = wb.getWorksheet('Habit Tracker')!;
    let foundCheck = false;
    let foundNumeric40 = false;
    let foundArchived = false;
    let foundBlankTemplateMonth = false;
    habitWs.eachRow((row) => {
      const aVal = String(row.getCell(1).value ?? '');
      if (aVal.includes('[Lưu trữ]')) foundArchived = true;
      if (aVal.includes('THÁNG 1/2027') && aVal.includes('MẪU TRỐNG')) foundBlankTemplateMonth = true;
      row.eachCell((cell) => {
        if (cell.value === '✓') foundCheck = true;
        if (cell.value === 40) foundNumeric40 = true;
      });
    });
    expect(foundCheck).toBe(true);
    expect(foundNumeric40).toBe(true);
    expect(foundArchived).toBe(true);
    expect(foundBlankTemplateMonth).toBe(true);

    // Reviews backup keeps AI feedback
    const reviewsWs = wb.getWorksheet('Reviews')!;
    expect(reviewsWs.getCell('H5').value).toBe('SECRET_AI_COMMENT_NOV');
    expect(reviewsWs.getCell('H6').value).toBe('SECRET_AI_COMMENT_DEC');
  });
});

describe('HTML/PDF BuJo Notebook exporter', () => {
  it('renders complete A4 notebook with cover, index, key, OKR, habits, timeline, XSS escaping, and hidden AI feedback by default', () => {
    const snap = createFixtureSnapshot();
    const range = resolveDateRange('all', '', '', snap, new Date(2026, 11, 20));
    const dataset = collectExportDataset(snap, range, '2026-12-31T08:00:00Z');

    const html = buildNotebookHtml(dataset, {
      format: 'a4',
      paperTheme: 'warm',
      includeAiFeedback: false,
      includeBlankPages: false,
      blankPages: DEFAULT_BLANK_PAGES,
      bookTitle: 'Sổ <Tay> & "2026"',
      authorName: 'Minh Anh',
    });

    expect(html).toContain('size: A4 portrait');
    expect(html).toContain('data-format="a4"');
    expect(html).toContain('data-paper="warm"');
    expect(html).toContain('Sổ &lt;Tay&gt; &amp; &quot;2026&quot;');
    expect(html).toContain('Tác giả: Minh Anh');
    expect(html).toContain('Mục lục &amp; Bảng ký hiệu BuJo');
    expect(html).toContain('Mục tiêu &amp; OKR');
    expect(html).toContain('Future Log &amp; Inbox');
    expect(html).toContain('Lưới Thói quen — Tháng 11/2026');
    expect(html).toContain('Lưới Thói quen — Tháng 12/2026');
    expect(html).toContain('Uống trà xanh'); // archived habit that had a Nov log
    expect(html).toContain('Mục tiêu 10km'.replace('Mục', 'Đặt mục')); // future note
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('Mục đã bị xóa không được xuất');
    expect(html).toContain('Dòng ghi chú 1<br/>Dòng ghi chú 2 &amp; &quot;trích dẫn&quot;');
    expect(html).toContain('Tổng hợp số liệu');
    expect(html).toContain('st-migrated');
    expect(html).toContain('st-cancelled');
    expect(html).toContain('@media screen and (max-width: 680px)');

    // AI feedback hidden by default
    expect(html).not.toContain('SECRET_AI_COMMENT_NOV');
    expect(html).not.toContain('SECRET_AI_COMMENT_DEC');

    // No blank pages when disabled
    expect(html).not.toContain('class="notebook-sheet blank-page"');

    // Oldest -> Newest order in daily log HTML
    const idxNov = html.indexOf('Dọn dẹp ghi chú tháng cũ');
    const idxDecCancel = html.indexOf('Họp không cần thiết');
    const idxDecLate = html.indexOf('Gửi báo cáo tổng kết');
    expect(idxNov).toBeGreaterThan(-1);
    expect(idxDecCancel).toBeGreaterThan(idxNov);
    expect(idxDecLate).toBeGreaterThan(idxDecCancel);
  });

  it('supports A5 print format, ink-saver clean theme, AI feedback toggle, and configurable blank handwritten pages', () => {
    const snap = createFixtureSnapshot();
    const range = resolveDateRange('all', '', '', snap, new Date(2026, 11, 20));
    const dataset = collectExportDataset(snap, range, '2026-12-31T08:00:00Z');

    const html = buildNotebookHtml(dataset, {
      format: 'a5',
      paperTheme: 'clean',
      includeAiFeedback: true,
      includeBlankPages: true,
      blankPages: { habitTracker: 1, dailyLog: 2, reviewNote: 1 },
      bookTitle: 'Sổ A5 In',
      authorName: '',
    });

    expect(html).toContain('size: A5 portrait');
    expect(html).toContain('data-format="a5"');
    expect(html).toContain('data-paper="clean"');
    expect(html).toContain('data-show-blanks="true"');
    expect(html).toContain('SECRET_AI_COMMENT_NOV');
    expect(html).toContain('SECRET_AI_COMMENT_DEC');

    const blankMatches = html.match(/class="notebook-sheet blank-page(?:\s|")/g) ?? [];
    expect(blankMatches.length).toBe(4);
    expect(html).toContain('HABIT TRACKER TRỐNG');
    expect(html).toContain('Ngày ____ / ____ / 20____');
    expect(html).toContain('bd-open-grid');
    expect(html).not.toContain('★ MIT:');
    expect(html).not.toContain('bd-guide-row');
    expect(html).toContain('REVIEW &amp; GHI CHÚ');

    // Regression: single unified dot-grid layer on .notebook-sheet (no double dots in .dot-canvas)
    const dotGridLayers = html.match(/radial-gradient\(var\(--dot\)/g) ?? [];
    expect(dotGridLayers.length).toBe(1);
    expect(html).toContain('.bt-table { width: 100%; border-collapse: collapse; table-layout: fixed; background: var(--paper-bg); }');
  });
});

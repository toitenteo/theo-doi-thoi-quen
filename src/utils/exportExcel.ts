import type {
  Alignment,
  Border,
  Borders,
  Cell,
  ConditionalFormattingRule,
  Fill,
  Font,
  Worksheet,
} from 'exceljs';
import { getBulletGlyph } from '../components/BulletGlyph';
import { getHabitValue, isHabitDoneOnValue } from '../db/calculations';
import type { JournalEntry } from '../db/schema';
import { ENTRY_TAGS, GOAL_AREAS, PRIORITIES, TIME_LABELS } from './constants';
import {
  addMonthsToMonthKey,
  DAY_SHORT_VI,
  formatDateViShort,
  formatMonthVi,
  getIsoWeekday,
  parseDateKey,
  toDateKey,
} from './date';
import {
  buildExportFileSuffix,
  downloadBinaryFile,
  formatFrequencyVi,
  getDaysInMonth,
  getEntryStatusLabelVi,
  getEntryTypeLabelVi,
  getExpectedDaysInMonth,
  getGoalStatusLabelVi,
  getKrMetricLabelVi,
  slugifyFilenamePart,
  type ExcelExportOptions,
  type ExportDataset,
} from './exportCommon';

// Dynamic loader supporting both Vite browser bundling and Node/Vitest ESM interop
async function loadExcelJS() {
  const mod = await import('exceljs');
  const resolved = (mod as unknown as { default?: typeof import('exceljs') }).default ?? mod;
  return resolved;
}

const FONT_NAME = 'Calibri';

const C = {
  ink: 'FF1C1B18',
  inkSecondary: 'FF58534A',
  inkMuted: 'FF8B857B',
  inverse: 'FFFAF8F5',
  paper: 'FFFCFBF8',
  zebra: 'FFF7F4EE',
  subtle: 'FFF4F0E8',
  weekend: 'FFEFE9DC',
  invalidDay: 'FFE5DFD3',
  border: 'FFD9D1C3',
  borderStrong: 'FFC4BBA9',
  sageText: 'FF1E6050',
  sageBg: 'FFE6F2EE',
  sageStrongBg: 'FFCFE8DC',
  terracottaText: 'FFA34131',
  terracottaBg: 'FFF7EAE6',
  ochreText: 'FF9E6716',
  ochreBg: 'FFF9F0DD',
  mutedBg: 'FFF0ECE4',
} as const;

const THIN_BORDER: Partial<Border> = { style: 'thin', color: { argb: C.border } };
const STRONG_BOTTOM: Partial<Border> = { style: 'medium', color: { argb: C.borderStrong } };

const CELL_BORDERS: Partial<Borders> = {
  top: THIN_BORDER,
  left: THIN_BORDER,
  bottom: THIN_BORDER,
  right: THIN_BORDER,
};

function solidFill(argb: string): Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function cfFill(argb: string): Fill {
  // Always provide both fgColor and bgColor for ExcelJS dxf serialization compatibility
  return { type: 'pattern', pattern: 'solid', fgColor: { argb }, bgColor: { argb } };
}

function makeFont(overrides: Partial<Font> = {}): Partial<Font> {
  return { name: FONT_NAME, size: 10, color: { argb: C.ink }, ...overrides };
}

function colToLetter(col1Based: number): string {
  let n = col1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function toUtcDate(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function styleBanner(
  ws: Worksheet,
  lastCol: number,
  title: string,
  subtitle: string
): void {
  const lastLetter = colToLetter(lastCol);
  ws.mergeCells(`A1:${lastLetter}1`);
  const tCell = ws.getCell('A1');
  tCell.value = title;
  tCell.font = makeFont({ size: 15, bold: true, color: { argb: C.inverse } });
  tCell.fill = solidFill(C.ink);
  tCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(`A2:${lastLetter}2`);
  const sCell = ws.getCell('A2');
  sCell.value = subtitle;
  sCell.font = makeFont({ size: 9.5, italic: true, color: { argb: C.inkSecondary } });
  sCell.fill = solidFill(C.subtle);
  sCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  sCell.border = { bottom: STRONG_BOTTOM };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 8;
}

function styleHeaderRow(ws: Worksheet, rowIdx: number, headers: string[], height = 24): void {
  const row = ws.getRow(rowIdx);
  row.height = height;
  headers.forEach((h, i) => {
    const cell = row.getCell(i + 1);
    cell.value = h;
    cell.font = makeFont({ size: 9.5, bold: true, color: { argb: C.inverse } });
    cell.fill = solidFill(C.ink);
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: C.ink } },
      bottom: STRONG_BOTTOM,
      left: { style: 'thin', color: { argb: 'FF3A3832' } },
      right: { style: 'thin', color: { argb: 'FF3A3832' } },
    };
  });
}

function addListValidation(cell: Cell, formulaRef: string): void {
  cell.dataValidation = {
    type: 'list',
    allowBlank: true,
    showInputMessage: false,
    showErrorMessage: false,
    formulae: [formulaRef],
  };
}

function formatSubtasksText(entry: JournalEntry): string {
  if (!entry.subtasks || entry.subtasks.length === 0) return '';
  return entry.subtasks.map((st) => `${st.done ? '☑' : '☐'} ${st.title}`).join('\n');
}

function formatTimeRange(entry: JournalEntry): string {
  if (entry.startTime) {
    return entry.endTime ? `${entry.startTime}-${entry.endTime}` : entry.startTime;
  }
  return TIME_LABELS[entry.timeOfDay] ?? 'Cả ngày';
}

function estimateRowHeight(texts: string[], charsPerLine: number, minHeight = 20): number {
  let maxLines = 1;
  for (const t of texts) {
    if (!t) continue;
    const parts = t.split('\n');
    let lines = 0;
    for (const p of parts) {
      lines += Math.max(1, Math.ceil(p.length / charsPerLine));
    }
    if (lines > maxLines) maxLines = lines;
  }
  return Math.max(minHeight, Math.min(180, maxLines * 14 + 6));
}

function buildDropdownFormulaForDanhMuc(colLetter: string, count: number): string {
  return `'Danh mục'!$${colLetter}$2:$${colLetter}$${Math.max(2, count + 1)}`;
}

function makeCfRule(
  priority: number,
  type: 'expression' | 'cellIs',
  formulae: string[],
  style: ConditionalFormattingRule['style'],
  operator?: 'greaterThan' | 'lessThan' | 'between' | 'equal'
): ConditionalFormattingRule {
  if (type === 'cellIs') {
    return {
      type: 'cellIs',
      priority,
      operator: operator ?? 'equal',
      formulae,
      style,
    };
  }
  return {
    type: 'expression',
    priority,
    formulae,
    style,
  };
}

function populateCatalogSheet(ws: Worksheet, dataset: ExportDataset) {
  const columns = [
    { header: 'Loại mục', values: ['Việc', 'Sự kiện', 'Ghi chú'], width: 14 },
    {
      header: 'Trạng thái',
      values: ['Đang mở', 'Hoàn thành', 'Đã dời', 'Future Log', 'Đã hủy'],
      width: 15,
    },
    {
      header: 'Ưu tiên',
      values: [PRIORITIES.high.label, PRIORITIES.medium.label, PRIORITIES.low.label],
      width: 12,
    },
    { header: 'Khung giờ', values: Object.values(TIME_LABELS), width: 15 },
    { header: 'Nhãn', values: Object.values(ENTRY_TAGS).map((t) => t.label), width: 15 },
    {
      header: 'Lĩnh vực mục tiêu',
      values: Object.values(GOAL_AREAS).map((a) => a.label),
      width: 18,
    },
    { header: 'Thứ', values: [...DAY_SHORT_VI], width: 8 },
    { header: 'Chấm thói quen', values: ['✓'], width: 15 },
    { header: 'MIT', values: ['★'], width: 8 },
    {
      header: 'Trạng thái mục tiêu',
      values: ['Đang thực hiện', 'Hoàn thành', 'Tạm dừng'],
      width: 19,
    },
    { header: 'Loại Review', values: ['Tuần', 'Tháng'], width: 13 },
    {
      header: 'Danh sách thói quen',
      values: dataset.habits.map((h) => (h.archived ? `${h.name} [Lưu trữ]` : h.name)),
      width: 28,
    },
  ];

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  columns.forEach((col, i) => {
    const wsCol = ws.getColumn(i + 1);
    wsCol.width = col.width;
    const hCell = headerRow.getCell(i + 1);
    hCell.value = col.header;
    hCell.font = makeFont({ size: 9.5, bold: true, color: { argb: C.inverse } });
    hCell.fill = solidFill(C.ink);
    hCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    hCell.border = CELL_BORDERS;

    col.values.forEach((val, rIdx) => {
      const cell = ws.getRow(rIdx + 2).getCell(i + 1);
      cell.value = val;
      cell.font = makeFont({ size: 9.5 });
      cell.fill = solidFill(rIdx % 2 === 0 ? C.paper : C.zebra);
      cell.alignment = { vertical: 'middle', horizontal: i === 6 || i === 7 || i === 8 ? 'center' : 'left' };
      cell.border = CELL_BORDERS;
    });
  });

  return {
    typeRange: buildDropdownFormulaForDanhMuc('A', 3),
    statusRange: buildDropdownFormulaForDanhMuc('B', 5),
    priorityRange: buildDropdownFormulaForDanhMuc('C', 3),
    timeRange: buildDropdownFormulaForDanhMuc('D', 4),
    tagRange: buildDropdownFormulaForDanhMuc('E', Object.keys(ENTRY_TAGS).length),
    areaRange: buildDropdownFormulaForDanhMuc('F', Object.keys(GOAL_AREAS).length),
    weekdayRange: buildDropdownFormulaForDanhMuc('G', 7),
    checkRange: buildDropdownFormulaForDanhMuc('H', 1),
    mitRange: buildDropdownFormulaForDanhMuc('I', 1),
    goalStatusRange: buildDropdownFormulaForDanhMuc('J', 3),
    reviewTypeRange: buildDropdownFormulaForDanhMuc('K', 2),
  };
}

function populateDailyLogSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  refs: ReturnType<typeof populateCatalogSheet>,
  options: ExcelExportOptions
): { startRow: number; endRow: number } {
  const BLANK_ROWS = 60;
  const headers = [
    'Ngày',
    'Thứ',
    'Tháng',
    'Ký hiệu',
    'Loại',
    'Trạng thái',
    'MIT',
    'Khung giờ',
    'Tiêu đề',
    'Việc con (Subtasks)',
    'Ưu tiên',
    'Nhãn',
    'Liên kết OKR',
    'Số lần dời',
    'Ghi chú',
  ];
  const widths = [12.5, 6, 9.5, 8, 10, 13, 6, 13.5, 38, 28, 9.5, 13, 24, 10, 36];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  styleBanner(
    ws,
    headers.length,
    `${options.bookTitle} — DAILY LOG (NHẬT KÝ HÀNG NGÀY)`,
    `Phạm vi: ${dataset.range.label} · Sắp xếp Cũ → Mới · Có sẵn ${BLANK_ROWS} dòng trống định dạng sẵn ở cuối để ghi nối tiếp — Thứ, Tháng & Ký hiệu BuJo tự động tính.`
  );
  styleHeaderRow(ws, 4, headers, 26);

  const startRow = 5;
  const totalRows = dataset.dailyEntries.length + BLANK_ROWS;
  const endRow = startRow + totalRows - 1;

  const weekdayViFromDate = (dateKey: string): string => {
    const iso = getIsoWeekday(parseDateKey(dateKey));
    return DAY_SHORT_VI[iso - 1] ?? '';
  };

  for (let i = 0; i < totalRows; i++) {
    const r = startRow + i;
    const row = ws.getRow(r);
    const entry = i < dataset.dailyEntries.length ? dataset.dailyEntries[i] : null;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    const makeFormulaB = `IF(A${r}="","",INDEX(${refs.weekdayRange},WEEKDAY(A${r},2)))`;
    const makeFormulaC = `IF(A${r}="","",TEXT(A${r},"yyyy-mm"))`;
    const makeFormulaD = `IF(E${r}="","",IF(E${r}="Ghi chú","—",IF(E${r}="Sự kiện",IF(F${r}="Đã hủy","✕",IF(F${r}="Hoàn thành","●","○")),IF(F${r}="Hoàn thành","×",IF(F${r}="Đã dời",">",IF(F${r}="Future Log","<",IF(F${r}="Đã hủy","✕","•")))))))`;

    if (entry && entry.dateKey) {
      const typeLabel = getEntryTypeLabelVi(entry.type);
      const statusLabel = getEntryStatusLabelVi(entry.status);
      const priorityLabel = PRIORITIES[entry.priority]?.label ?? 'Vừa';
      const tagLabel = ENTRY_TAGS[entry.tag]?.label ?? entry.tag ?? '';
      const krTitle = entry.goalKrId ? dataset.allKeyResultsById.get(entry.goalKrId)?.title ?? '' : '';
      const subtasksText = formatSubtasksText(entry);
      const timeText = formatTimeRange(entry);

      row.getCell(1).value = toUtcDate(entry.dateKey);
      row.getCell(2).value = { formula: makeFormulaB, result: weekdayViFromDate(entry.dateKey) };
      row.getCell(3).value = { formula: makeFormulaC, result: entry.dateKey.slice(0, 7) };
      row.getCell(4).value = { formula: makeFormulaD, result: getBulletGlyph(entry.type, entry.status) };
      row.getCell(5).value = typeLabel;
      row.getCell(6).value = statusLabel;
      row.getCell(7).value = entry.isMIT ? '★' : '';
      row.getCell(8).value = timeText;
      row.getCell(9).value = entry.title;
      row.getCell(10).value = subtasksText;
      row.getCell(11).value = priorityLabel;
      row.getCell(12).value = tagLabel;
      row.getCell(13).value = krTitle;
      row.getCell(14).value = entry.migrationCount || 0;
      row.getCell(15).value = entry.note || '';

      row.height = estimateRowHeight([entry.title, subtasksText, entry.note || ''], 36, 21);
    } else {
      row.getCell(2).value = { formula: makeFormulaB };
      row.getCell(3).value = { formula: makeFormulaC };
      row.getCell(4).value = { formula: makeFormulaD };
      row.height = 20;
    }

    row.getCell(1).numFmt = 'dd/mm/yyyy';
    row.getCell(14).numFmt = '0';

    addListValidation(row.getCell(5), refs.typeRange);
    addListValidation(row.getCell(6), refs.statusRange);
    addListValidation(row.getCell(7), refs.mitRange);
    addListValidation(row.getCell(8), refs.timeRange);
    addListValidation(row.getCell(11), refs.priorityRange);
    addListValidation(row.getCell(12), refs.tagRange);

    for (let c = 1; c <= headers.length; c++) {
      const cell = row.getCell(c);
      const isCenter = c === 1 || c === 2 || c === 3 || c === 4 || c === 5 || c === 6 || c === 7 || c === 8 || c === 11 || c === 14;
      const align: Partial<Alignment> = {
        vertical: 'middle',
        horizontal: isCenter ? 'center' : 'left',
        wrapText: c === 9 || c === 10 || c === 13 || c === 15,
      };
      cell.alignment = align;
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({
        size: c === 4 ? 12 : 9.5,
        bold: c === 4 || c === 7,
        color: { argb: c === 2 || c === 3 ? C.inkSecondary : C.ink },
      });
    }
  }

  ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 4 }];
  ws.autoFilter = `A4:O${endRow}`;

  // Conditional Formatting with strictly unique positive integer priorities
  ws.addConditionalFormatting({
    ref: `A${startRow}:O${endRow}`,
    rules: [
      makeCfRule(1, 'expression', [`$F${startRow}="Đã hủy"`], {
        fill: cfFill(C.mutedBg),
        font: { color: { argb: C.inkMuted }, strike: true },
      }),
      makeCfRule(2, 'expression', [`$F${startRow}="Hoàn thành"`], {
        fill: cfFill(C.sageBg),
        font: { color: { argb: C.sageText } },
      }),
      makeCfRule(3, 'expression', [`$F${startRow}="Đã dời"`], {
        fill: cfFill(C.ochreBg),
        font: { color: { argb: C.ochreText } },
      }),
    ],
  });

  ws.addConditionalFormatting({
    ref: `G${startRow}:G${endRow}`,
    rules: [
      makeCfRule(4, 'expression', [`$G${startRow}="★"`], {
        fill: cfFill(C.terracottaBg),
        font: { color: { argb: C.terracottaText }, bold: true },
      }),
    ],
  });

  return { startRow, endRow };
}

interface HabitMonthSummaryRef {
  monthKey: string;
  label: string;
  isBlankTemplate: boolean;
  summaryRow: number;
  pctCellRef: string;
}

function populateHabitTrackerSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  refs: ReturnType<typeof populateCatalogSheet>,
  options: ExcelExportOptions
): HabitMonthSummaryRef[] {
  const TOTAL_COLS = 40; // A..AN
  ws.getColumn(1).width = 26;
  ws.getColumn(2).width = 10;
  ws.getColumn(3).width = 9;
  ws.getColumn(4).width = 8.5;
  ws.getColumn(5).width = 14;
  for (let d = 1; d <= 31; d++) {
    ws.getColumn(5 + d).width = 3.8;
  }
  ws.getColumn(37).width = 9.5; // AK Đạt (ngày)
  ws.getColumn(38).width = 10.5; // AL Mục tiêu tháng
  ws.getColumn(39).width = 10.5; // AM Tổng giá trị
  ws.getColumn(40).width = 9.5; // AN Tỷ lệ %

  styleBanner(
    ws,
    TOTAL_COLS,
    `${options.bookTitle} — HABIT TRACKER (LƯỚI CHẤM THÓI QUEN)`,
    `Thói quen tick chọn "✓" (có dropdown) · Thói quen đếm nhập số thực tế · Có sẵn 1 khối tháng kế tiếp trống ở cuối để chấm tiếp.`
  );

  const summaryRefs: HabitMonthSummaryRef[] = [];
  const lastMonth = dataset.months[dataset.months.length - 1];
  const nextBlankMonth = addMonthsToMonthKey(lastMonth, 1);

  const blocks: Array<{ monthKey: string; isBlankTemplate: boolean }> = [
    ...dataset.months.map((m) => ({ monthKey: m, isBlankTemplate: false })),
    { monthKey: nextBlankMonth, isBlankTemplate: true },
  ];

  let curRow = 4;
  let cfPriority = 1;

  for (const block of blocks) {
    const [year, monthNum] = block.monthKey.split('-').map(Number);
    const monthIndex0 = (monthNum || 1) - 1;
    const daysInMonth = getDaysInMonth(year, monthIndex0);
    const lastDayColLetter = colToLetter(5 + daysInMonth);
    const monthLabel = formatMonthVi(block.monthKey);

    // Block title row
    ws.mergeCells(`A${curRow}:AN${curRow}`);
    const titleCell = ws.getCell(`A${curRow}`);
    titleCell.value = block.isBlankTemplate
      ? `${monthLabel.toUpperCase()} — MẪU TRỐNG GHI TIẾP (ĐÃ CÀI SẴN CÔNG THỨC & DROPDOWN)`
      : monthLabel.toUpperCase();
    titleCell.font = makeFont({
      size: 11,
      bold: true,
      color: { argb: block.isBlankTemplate ? C.terracottaText : C.ink },
    });
    titleCell.fill = solidFill(block.isBlankTemplate ? C.terracottaBg : C.subtle);
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    titleCell.border = {
      top: STRONG_BOTTOM,
      bottom: THIN_BORDER,
      left: THIN_BORDER,
      right: THIN_BORDER,
    };
    ws.getRow(curRow).height = 24;
    curRow++;

    // Weekday row
    const weekdayRowIdx = curRow;
    const wdRow = ws.getRow(weekdayRowIdx);
    wdRow.height = 17;
    ws.mergeCells(`A${weekdayRowIdx}:E${weekdayRowIdx}`);
    const wdLabel = wdRow.getCell(1);
    wdLabel.value = 'Thứ';
    wdLabel.font = makeFont({ size: 8.5, italic: true, color: { argb: C.inkMuted } });
    wdLabel.fill = solidFill(C.zebra);
    wdLabel.alignment = { vertical: 'middle', horizontal: 'right' };
    wdLabel.border = CELL_BORDERS;

    for (let d = 1; d <= 31; d++) {
      const cell = wdRow.getCell(5 + d);
      if (d <= daysInMonth) {
        const dt = new Date(year, monthIndex0, d);
        const iso = getIsoWeekday(dt);
        const isWeekend = iso >= 6;
        cell.value = DAY_SHORT_VI[iso - 1];
        cell.fill = solidFill(isWeekend ? C.weekend : C.zebra);
        cell.font = makeFont({
          size: 8,
          bold: isWeekend,
          color: { argb: isWeekend ? C.terracottaText : C.inkMuted },
        });
      } else {
        cell.value = '';
        cell.fill = solidFill(C.invalidDay);
      }
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = CELL_BORDERS;
    }
    for (let c = 37; c <= 40; c++) {
      const cell = wdRow.getCell(c);
      cell.fill = solidFill(C.zebra);
      cell.border = CELL_BORDERS;
    }
    curRow++;

    // Column headers row
    const hdrRowIdx = curRow;
    const hdrs = [
      'Thói quen',
      'Loại',
      'Mục tiêu',
      'Đơn vị',
      'Lịch lặp',
      ...Array.from({ length: 31 }, (_, i) => String(i + 1)),
      'Đạt (ngày)',
      'MT tháng',
      'Tổng cộng',
      'Tỷ lệ %',
    ];
    styleHeaderRow(ws, hdrRowIdx, hdrs, 23);
    curRow++;

    const dataStartRow = curRow;
    const monthHabits = block.isBlankTemplate ? dataset.activeHabits : dataset.habits;
    const extraBlankRows = block.isBlankTemplate ? 5 : 0;
    const totalHabitRows = Math.max(1, monthHabits.length + extraBlankRows);

    const computedPcts: number[] = [];

    for (let i = 0; i < totalHabitRows; i++) {
      const r = curRow;
      const row = ws.getRow(r);
      row.height = 21;
      const habit = i < monthHabits.length ? monthHabits[i] : null;
      const bg = i % 2 === 0 ? C.paper : C.zebra;

      if (habit) {
        const displayName = habit.archived ? `${habit.name} [Lưu trữ]` : habit.name;
        const expected = getExpectedDaysInMonth(habit, year, monthIndex0);
        const typeLabel = habit.type === 'boolean' ? 'Tick' : 'Đếm';

        row.getCell(1).value = displayName;
        row.getCell(2).value = typeLabel;
        row.getCell(3).value = habit.target;
        row.getCell(4).value = habit.unit || (habit.type === 'boolean' ? 'lần' : '');
        row.getCell(5).value = formatFrequencyVi(habit.frequency);

        let doneDays = 0;
        let sumVal = 0;

        for (let d = 1; d <= 31; d++) {
          const cell = row.getCell(5 + d);
          if (d > daysInMonth) {
            cell.fill = solidFill(C.invalidDay);
            cell.border = CELL_BORDERS;
            continue;
          }
          const dt = new Date(year, monthIndex0, d);
          const isWeekend = getIsoWeekday(dt) >= 6;
          const dateKey = toDateKey(dt);
          const val = block.isBlankTemplate ? 0 : getHabitValue(dataset.logLookup, habit.id, dateKey);

          if (habit.type === 'boolean') {
            addListValidation(cell, refs.checkRange);
            if (!block.isBlankTemplate && isHabitDoneOnValue(habit, val)) {
              cell.value = '✓';
              doneDays++;
              sumVal++;
            }
          } else {
            if (!block.isBlankTemplate && val > 0) {
              cell.value = val;
              sumVal += val;
              if (isHabitDoneOnValue(habit, val)) doneDays++;
            }
            cell.numFmt = '0.##';
          }

          cell.fill = solidFill(isWeekend ? C.weekend : bg);
          cell.font = makeFont({ size: habit.type === 'boolean' ? 10 : 8.5, color: { argb: C.ink } });
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.border = CELL_BORDERS;
        }

        const doneFormula =
          habit.type === 'boolean'
            ? `COUNTIF(F${r}:${lastDayColLetter}${r},"✓")`
            : `IF(C${r}="",0,COUNTIF(F${r}:${lastDayColLetter}${r},">="&C${r}))`;
        const sumFormula =
          habit.type === 'boolean'
            ? `COUNTIF(F${r}:${lastDayColLetter}${r},"✓")`
            : `SUM(F${r}:${lastDayColLetter}${r})`;
        const pctFormula = `IFERROR(MIN(1,AK${r}/AL${r}),0)`;
        const pctVal = expected > 0 ? Math.min(1, doneDays / expected) : 0;
        computedPcts.push(pctVal);

        row.getCell(37).value = { formula: doneFormula, result: block.isBlankTemplate ? 0 : doneDays };
        row.getCell(38).value = expected;
        row.getCell(39).value = { formula: sumFormula, result: block.isBlankTemplate ? 0 : sumVal };
        row.getCell(40).value = { formula: pctFormula, result: block.isBlankTemplate ? 0 : pctVal };
      } else {
        // Extra editable blank habit row (supports both ✓ and numeric entries)
        row.getCell(2).value = 'Tick/Đếm';
        for (let d = 1; d <= 31; d++) {
          const cell = row.getCell(5 + d);
          if (d > daysInMonth) {
            cell.fill = solidFill(C.invalidDay);
          } else {
            const isWeekend = getIsoWeekday(new Date(year, monthIndex0, d)) >= 6;
            cell.fill = solidFill(isWeekend ? C.weekend : bg);
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          }
          cell.font = makeFont({ size: 9 });
          cell.border = CELL_BORDERS;
        }
        row.getCell(37).value = {
          formula: `COUNTIF(F${r}:${lastDayColLetter}${r},"✓")+IF(ISNUMBER(C${r}),COUNTIF(F${r}:${lastDayColLetter}${r},">="&C${r}),COUNTIF(F${r}:${lastDayColLetter}${r},">0"))`,
        };
        row.getCell(38).value = daysInMonth;
        row.getCell(39).value = {
          formula: `COUNTIF(F${r}:${lastDayColLetter}${r},"✓")+SUM(F${r}:${lastDayColLetter}${r})`,
        };
        row.getCell(40).value = { formula: `IFERROR(MIN(1,AK${r}/AL${r}),0)` };
      }

      // Style meta + summary columns
      for (const c of [1, 2, 3, 4, 5, 37, 38, 39, 40]) {
        const cell = row.getCell(c);
        cell.fill = solidFill(c >= 37 ? C.subtle : bg);
        cell.border = CELL_BORDERS;
        cell.font = makeFont({
          size: 9.5,
          bold: c === 1 || c === 40,
          color: { argb: habit?.archived && c === 1 ? C.inkMuted : C.ink },
        });
        cell.alignment = {
          vertical: 'middle',
          horizontal: c === 1 ? 'left' : 'center',
          wrapText: c === 1,
        };
      }
      row.getCell(37).numFmt = '0';
      row.getCell(38).numFmt = '0';
      row.getCell(39).numFmt = '0.##';
      row.getCell(40).numFmt = '0%';

      curRow++;
    }

    const dataEndRow = curRow - 1;

    // Summary row for the month block
    const summaryRowIdx = curRow;
    const sumRow = ws.getRow(summaryRowIdx);
    sumRow.height = 22;
    ws.mergeCells(`A${summaryRowIdx}:E${summaryRowIdx}`);
    const sLabel = sumRow.getCell(1);
    sLabel.value = `Tổng kết ${monthLabel} (lượt hoàn thành / TB %)`;
    sLabel.font = makeFont({ size: 9.5, bold: true, color: { argb: C.ink } });
    sLabel.fill = solidFill(C.subtle);
    sLabel.alignment = { vertical: 'middle', horizontal: 'right' };
    sLabel.border = { top: STRONG_BOTTOM, bottom: STRONG_BOTTOM, left: THIN_BORDER, right: THIN_BORDER };

    for (let d = 1; d <= 31; d++) {
      const colL = colToLetter(5 + d);
      const cell = sumRow.getCell(5 + d);
      if (d <= daysInMonth) {
        cell.value = {
          formula: `COUNTIF(${colL}${dataStartRow}:${colL}${dataEndRow},"✓")+COUNTIF(${colL}${dataStartRow}:${colL}${dataEndRow},">0")`,
        };
        cell.fill = solidFill(C.subtle);
        cell.font = makeFont({ size: 8.5, bold: true, color: { argb: C.sageText } });
      } else {
        cell.fill = solidFill(C.invalidDay);
      }
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: STRONG_BOTTOM, bottom: STRONG_BOTTOM, left: THIN_BORDER, right: THIN_BORDER };
    }

    const avgPctResult =
      !block.isBlankTemplate && computedPcts.length > 0
        ? computedPcts.reduce((a, b) => a + b, 0) / computedPcts.length
        : 0;

    sumRow.getCell(37).value = { formula: `SUM(AK${dataStartRow}:AK${dataEndRow})` };
    sumRow.getCell(38).value = { formula: `SUM(AL${dataStartRow}:AL${dataEndRow})` };
    sumRow.getCell(39).value = '';
    sumRow.getCell(40).value = {
      formula: `IFERROR(AVERAGE(AN${dataStartRow}:AN${dataEndRow}),0)`,
      result: avgPctResult,
    };

    for (let c = 37; c <= 40; c++) {
      const cell = sumRow.getCell(c);
      cell.fill = solidFill(C.subtle);
      cell.font = makeFont({ size: 9.5, bold: true, color: { argb: c === 40 ? C.sageText : C.ink } });
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = { top: STRONG_BOTTOM, bottom: STRONG_BOTTOM, left: THIN_BORDER, right: THIN_BORDER };
    }
    sumRow.getCell(37).numFmt = '0';
    sumRow.getCell(38).numFmt = '0';
    sumRow.getCell(40).numFmt = '0%';

    // Conditional Formatting for day grid (unique priorities across the whole sheet)
    const gridRef = `F${dataStartRow}:${lastDayColLetter}${dataEndRow}`;
    ws.addConditionalFormatting({
      ref: gridRef,
      rules: [
        makeCfRule(cfPriority++, 'expression', [`F${dataStartRow}="✓"`], {
          fill: cfFill(C.sageStrongBg),
          font: { color: { argb: C.sageText }, bold: true },
        }),
        makeCfRule(cfPriority++, 'expression', [`AND(ISNUMBER(F${dataStartRow}),F${dataStartRow}>0)`], {
          fill: cfFill(C.sageBg),
          font: { color: { argb: C.sageText }, bold: true },
        }),
      ],
    });

    const pctRef = `AN${dataStartRow}:AN${dataEndRow}`;
    ws.addConditionalFormatting({
      ref: pctRef,
      rules: [
        makeCfRule(cfPriority++, 'expression', [`AND(ISNUMBER(AN${dataStartRow}),AN${dataStartRow}>=0.8)`], {
          fill: cfFill(C.sageStrongBg),
          font: { color: { argb: C.sageText }, bold: true },
        }),
        makeCfRule(cfPriority++, 'expression', [`AND(ISNUMBER(AN${dataStartRow}),AN${dataStartRow}>=0.5,AN${dataStartRow}<0.8)`], {
          fill: cfFill(C.ochreBg),
          font: { color: { argb: C.ochreText }, bold: true },
        }),
        makeCfRule(cfPriority++, 'expression', [`AND(ISNUMBER(AN${dataStartRow}),AN${dataStartRow}>0,AN${dataStartRow}<0.5)`], {
          fill: cfFill(C.terracottaBg),
          font: { color: { argb: C.terracottaText } },
        }),
      ],
    });

    summaryRefs.push({
      monthKey: block.monthKey,
      label: monthLabel,
      isBlankTemplate: block.isBlankTemplate,
      summaryRow: summaryRowIdx,
      pctCellRef: `'Habit Tracker'!$AN$${summaryRowIdx}`,
    });

    curRow += 2; // spacer row before next month block
  }

  ws.views = [{ state: 'frozen', xSplit: 5, ySplit: 3 }];
  return summaryRefs;
}

function populateFutureInboxSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  refs: ReturnType<typeof populateCatalogSheet>,
  options: ExcelExportOptions
): { futureStart: number; futureEnd: number; inboxStart: number; inboxEnd: number } {
  const widths = [13, 8, 11, 40, 11, 14, 38];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  styleBanner(
    ws,
    7,
    `${options.bookTitle} — FUTURE LOG & INBOX`,
    'Phần 1: Các mục đã hẹn tháng tương lai (<) · Phần 2: Inbox chưa xếp ngày · Có sẵn dòng trống định dạng sẵn để ghi tiếp.'
  );

  // Section 1: Future Log
  ws.mergeCells('A4:G4');
  const fTitle = ws.getCell('A4');
  fTitle.value = 'FUTURE LOG (KẾ HOẠCH CÁC THÁNG TỚI)';
  fTitle.font = makeFont({ size: 11, bold: true, color: { argb: C.terracottaText } });
  fTitle.fill = solidFill(C.terracottaBg);
  fTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  fTitle.border = CELL_BORDERS;
  ws.getRow(4).height = 24;

  styleHeaderRow(ws, 5, ['Tháng dự kiến', 'Ký hiệu', 'Loại', 'Tiêu đề', 'Ưu tiên', 'Nhãn', 'Ghi chú'], 24);

  const FUTURE_BLANKS = 15;
  const futureStart = 6;
  const futureTotal = dataset.futureEntries.length + FUTURE_BLANKS;
  const futureEnd = futureStart + futureTotal - 1;

  for (let i = 0; i < futureTotal; i++) {
    const r = futureStart + i;
    const row = ws.getRow(r);
    const e = i < dataset.futureEntries.length ? dataset.futureEntries[i] : null;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    row.getCell(2).value = { formula: `IF(D${r}="","","<")`, result: e ? '<' : '' };
    if (e) {
      row.getCell(1).value = e.futureMonth || '';
      row.getCell(3).value = getEntryTypeLabelVi(e.type);
      row.getCell(4).value = e.title;
      row.getCell(5).value = PRIORITIES[e.priority]?.label ?? 'Vừa';
      row.getCell(6).value = ENTRY_TAGS[e.tag]?.label ?? e.tag ?? '';
      row.getCell(7).value = e.note || '';
      row.height = estimateRowHeight([e.title, e.note || ''], 36, 20);
    } else {
      row.height = 20;
    }

    addListValidation(row.getCell(3), refs.typeRange);
    addListValidation(row.getCell(5), refs.priorityRange);
    addListValidation(row.getCell(6), refs.tagRange);

    for (let c = 1; c <= 7; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({ size: c === 2 ? 11.5 : 9.5, bold: c === 2 });
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 || c === 2 || c === 3 || c === 5 ? 'center' : 'left',
        wrapText: c === 4 || c === 7,
      };
    }
  }

  const inboxSectionRow = futureEnd + 2;
  ws.mergeCells(`A${inboxSectionRow}:G${inboxSectionRow}`);
  const iTitle = ws.getCell(`A${inboxSectionRow}`);
  iTitle.value = 'INBOX (VIỆC & Ý TƯỞNG CHƯA XẾP NGÀY)';
  iTitle.font = makeFont({ size: 11, bold: true, color: { argb: C.ink } });
  iTitle.fill = solidFill(C.subtle);
  iTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  iTitle.border = CELL_BORDERS;
  ws.getRow(inboxSectionRow).height = 24;

  styleHeaderRow(
    ws,
    inboxSectionRow + 1,
    ['Trạng thái', 'Ký hiệu', 'Loại', 'Tiêu đề', 'Ưu tiên', 'Nhãn', 'Ghi chú'],
    24
  );

  const INBOX_BLANKS = 15;
  const inboxStart = inboxSectionRow + 2;
  const inboxTotal = dataset.inboxEntries.length + INBOX_BLANKS;
  const inboxEnd = inboxStart + inboxTotal - 1;

  for (let i = 0; i < inboxTotal; i++) {
    const r = inboxStart + i;
    const row = ws.getRow(r);
    const e = i < dataset.inboxEntries.length ? dataset.inboxEntries[i] : null;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    row.getCell(2).value = {
      formula: `IF(C${r}="","",IF(C${r}="Ghi chú","—",IF(C${r}="Sự kiện","○",IF(A${r}="Hoàn thành","×",IF(A${r}="Đã hủy","✕","•")))))`,
      result: e ? getBulletGlyph(e.type, e.status) : '',
    };

    if (e) {
      row.getCell(1).value = getEntryStatusLabelVi(e.status);
      row.getCell(3).value = getEntryTypeLabelVi(e.type);
      row.getCell(4).value = e.title;
      row.getCell(5).value = PRIORITIES[e.priority]?.label ?? 'Vừa';
      row.getCell(6).value = ENTRY_TAGS[e.tag]?.label ?? e.tag ?? '';
      row.getCell(7).value = e.note || '';
      row.height = estimateRowHeight([e.title, e.note || ''], 36, 20);
    } else {
      row.height = 20;
    }

    addListValidation(row.getCell(1), refs.statusRange);
    addListValidation(row.getCell(3), refs.typeRange);
    addListValidation(row.getCell(5), refs.priorityRange);
    addListValidation(row.getCell(6), refs.tagRange);

    for (let c = 1; c <= 7; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({ size: c === 2 ? 11.5 : 9.5, bold: c === 2 });
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 || c === 2 || c === 3 || c === 5 ? 'center' : 'left',
        wrapText: c === 4 || c === 7,
      };
    }
  }

  ws.views = [{ state: 'frozen', ySplit: 3 }];
  return { futureStart, futureEnd, inboxStart, inboxEnd };
}

function populateGoalsSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  refs: ReturnType<typeof populateCatalogSheet>,
  options: ExcelExportOptions
): { startRow: number; endRow: number } {
  const headers = [
    'Kỳ',
    'Lĩnh vực',
    'Mục tiêu (Objective)',
    'Trạng thái',
    'Key Result',
    'Loại chỉ số',
    'Hiện tại',
    'Mục tiêu (Target)',
    'Đơn vị',
    '% Hoàn thành',
    'Ghi chú / Thói quen liên kết',
  ];
  const widths = [11, 13, 30, 15, 32, 18, 10, 13, 10, 13, 28];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  styleBanner(
    ws,
    headers.length,
    `${options.bookTitle} — GOALS & OKR`,
    `Tổng hợp mục tiêu Năm/Quý và các chỉ số Key Results · Cột % Hoàn thành tự động tính bằng công thức.`
  );
  styleHeaderRow(ws, 4, headers, 26);

  interface GoalFlatRow {
    periodKey: string;
    areaLabel: string;
    goalTitle: string;
    goalStatus: string;
    krTitle: string;
    metricLabel: string;
    current: number;
    target: number;
    unit: string;
    note: string;
  }

  const flatRows: GoalFlatRow[] = [];
  for (const item of dataset.goals) {
    const areaLabel = GOAL_AREAS[item.goal.area]?.label ?? item.goal.area;
    const statusLabel = getGoalStatusLabelVi(item.goal.status);
    if (item.keyResults.length === 0) {
      flatRows.push({
        periodKey: item.goal.periodKey,
        areaLabel,
        goalTitle: item.goal.title,
        goalStatus: statusLabel,
        krTitle: '(Chưa thêm Key Result)',
        metricLabel: 'Cập nhật thủ công',
        current: item.progressPct,
        target: 100,
        unit: '%',
        note: item.goal.description || '',
      });
      continue;
    }
    for (const krItem of item.keyResults) {
      const linkedHabitName = krItem.kr.linkedHabitId
        ? dataset.allHabitsById.get(krItem.kr.linkedHabitId)?.name ?? ''
        : '';
      const extraNote = [linkedHabitName ? `Thói quen: ${linkedHabitName}` : '', item.goal.description || '']
        .filter(Boolean)
        .join(' · ');
      flatRows.push({
        periodKey: item.goal.periodKey,
        areaLabel,
        goalTitle: item.goal.title,
        goalStatus: statusLabel,
        krTitle: krItem.kr.title,
        metricLabel: getKrMetricLabelVi(krItem.kr.metricType),
        current: krItem.progress.current,
        target: krItem.progress.target,
        unit: krItem.kr.unit || '',
        note: extraNote,
      });
    }
  }

  const BLANK_ROWS = 15;
  const startRow = 5;
  const total = flatRows.length + BLANK_ROWS;
  const endRow = startRow + total - 1;

  for (let i = 0; i < total; i++) {
    const r = startRow + i;
    const row = ws.getRow(r);
    const data = i < flatRows.length ? flatRows[i] : null;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    row.getCell(10).value = {
      formula: `IF(H${r}="","",IFERROR(MIN(1,G${r}/H${r}),0))`,
      result: data && data.target > 0 ? Math.min(1, data.current / data.target) : undefined,
    };

    if (data) {
      row.getCell(1).value = data.periodKey;
      row.getCell(2).value = data.areaLabel;
      row.getCell(3).value = data.goalTitle;
      row.getCell(4).value = data.goalStatus;
      row.getCell(5).value = data.krTitle;
      row.getCell(6).value = data.metricLabel;
      row.getCell(7).value = data.current;
      row.getCell(8).value = data.target;
      row.getCell(9).value = data.unit;
      row.getCell(11).value = data.note;
      row.height = estimateRowHeight([data.goalTitle, data.krTitle, data.note], 28, 22);
    } else {
      row.height = 20;
    }

    addListValidation(row.getCell(2), refs.areaRange);
    addListValidation(row.getCell(4), refs.goalStatusRange);

    for (let c = 1; c <= headers.length; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({ size: 9.5, bold: c === 3 || c === 10 });
      cell.alignment = {
        vertical: 'middle',
        horizontal: c === 1 || c === 2 || c === 4 || c === 7 || c === 8 || c === 9 || c === 10 ? 'center' : 'left',
        wrapText: c === 3 || c === 5 || c === 11,
      };
    }
    row.getCell(7).numFmt = '0.##';
    row.getCell(8).numFmt = '0.##';
    row.getCell(10).numFmt = '0%';
  }

  ws.addConditionalFormatting({
    ref: `J${startRow}:J${endRow}`,
    rules: [
      makeCfRule(1, 'expression', [`AND(ISNUMBER(J${startRow}),J${startRow}>=0.8)`], {
        fill: cfFill(C.sageStrongBg),
        font: { color: { argb: C.sageText }, bold: true },
      }),
      makeCfRule(2, 'expression', [`AND(ISNUMBER(J${startRow}),J${startRow}>=0.4,J${startRow}<0.8)`], {
        fill: cfFill(C.ochreBg),
        font: { color: { argb: C.ochreText }, bold: true },
      }),
      makeCfRule(3, 'expression', [`AND(ISNUMBER(J${startRow}),J${startRow}<0.4)`], {
        fill: cfFill(C.terracottaBg),
        font: { color: { argb: C.terracottaText } },
      }),
    ],
  });

  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.autoFilter = `A4:K${endRow}`;
  return { startRow, endRow };
}

function populateReviewsSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  refs: ReturnType<typeof populateCatalogSheet>,
  options: ExcelExportOptions
): { startRow: number; endRow: number } {
  const headers = [
    'Loại kỳ',
    'Kỳ',
    'Thành tựu (Wins)',
    'Bài học (Lessons)',
    'Trọng tâm tiếp theo',
    'Việc dời (>)',
    'Việc hủy (✕)',
    'Nhận xét AI (Backup)',
    'Cập nhật lúc',
  ];
  const widths = [11, 13, 30, 30, 28, 10, 10, 42, 18];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  styleBanner(
    ws,
    headers.length,
    `${options.bookTitle} — REVIEWS (TỔNG KẾT TUẦN & THÁNG)`,
    'Sắp xếp Cũ → Mới · Bao gồm đầy đủ cột Nhận xét AI để sao lưu 100% dữ liệu.'
  );
  styleHeaderRow(ws, 4, headers, 26);

  const BLANK_ROWS = 10;
  const startRow = 5;
  const total = dataset.reviews.length + BLANK_ROWS;
  const endRow = startRow + total - 1;

  for (let i = 0; i < total; i++) {
    const r = startRow + i;
    const row = ws.getRow(r);
    const rev = i < dataset.reviews.length ? dataset.reviews[i] : null;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    if (rev) {
      row.getCell(1).value = rev.periodType === 'week' ? 'Tuần' : 'Tháng';
      row.getCell(2).value = rev.periodKey;
      row.getCell(3).value = rev.wins || '';
      row.getCell(4).value = rev.lessons || '';
      row.getCell(5).value = rev.nextFocus || '';
      row.getCell(6).value = rev.migratedCount || 0;
      row.getCell(7).value = rev.cancelledCount || 0;
      row.getCell(8).value = rev.aiFeedback || '';
      row.getCell(9).value = rev.updatedAt ? rev.updatedAt.slice(0, 16).replace('T', ' ') : '';
      row.height = estimateRowHeight([rev.wins, rev.lessons, rev.nextFocus, rev.aiFeedback || ''], 32, 24);
    } else {
      row.height = 22;
    }

    addListValidation(row.getCell(1), refs.reviewTypeRange);

    for (let c = 1; c <= headers.length; c++) {
      const cell = row.getCell(c);
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({ size: 9.5, bold: c === 2 });
      cell.alignment = {
        vertical: 'top',
        horizontal: c === 1 || c === 2 || c === 6 || c === 7 || c === 9 ? 'center' : 'left',
        wrapText: c >= 3 && c <= 8,
      };
    }
    row.getCell(6).numFmt = '0';
    row.getCell(7).numFmt = '0';
  }

  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.autoFilter = `A4:I${endRow}`;
  return { startRow, endRow };
}

function populateDashboardSheet(
  ws: Worksheet,
  dataset: ExportDataset,
  options: ExcelExportOptions,
  dailyRef: { startRow: number; endRow: number },
  habitSummaries: HabitMonthSummaryRef[],
  futureRef: { futureStart: number; futureEnd: number; inboxStart: number; inboxEnd: number },
  goalsRef: { startRow: number; endRow: number },
  reviewsRef: { startRow: number; endRow: number }
): void {
  ws.views = [{ showGridLines: false }];
  const widths = [3, 22, 14, 4, 22, 14, 4, 22, 14, 3];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  // Hero Cover Banner
  ws.mergeCells('B2:I2');
  const titleCell = ws.getCell('B2');
  titleCell.value = `• ○ —   ${options.bookTitle.toUpperCase()}`;
  titleCell.font = makeFont({ size: 18, bold: true, color: { argb: C.inverse } });
  titleCell.fill = solidFill(C.ink);
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 38;

  ws.mergeCells('B3:I3');
  const metaCell = ws.getCell('B3');
  const authorPart = options.authorName.trim() ? `Tác giả: ${options.authorName.trim()}  ·  ` : '';
  const exportedDate = formatDateViShort(dataset.generatedAt.slice(0, 10));
  metaCell.value = `${authorPart}Phạm vi: ${dataset.range.label}  ·  Ngày xuất: ${exportedDate}  ·  Phiên bản Excel BuJo 7 tab`;
  metaCell.font = makeFont({ size: 10, italic: true, color: { argb: C.inkSecondary } });
  metaCell.fill = solidFill(C.subtle);
  metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  metaCell.border = { bottom: STRONG_BOTTOM };
  ws.getRow(3).height = 22;

  ws.getRow(4).height = 12;

  // Section 1: KPI Cards from Daily Log
  ws.mergeCells('B5:I5');
  const s1 = ws.getCell('B5');
  s1.value = '1. TỔNG QUAN NHẬT KÝ HÀNG NGÀY (TỰ ĐỘNG TÍNH TỪ TAB "Daily Log")';
  s1.font = makeFont({ size: 11, bold: true, color: { argb: C.ink } });
  s1.border = { bottom: STRONG_BOTTOM };
  ws.getRow(5).height = 22;
  ws.getRow(6).height = 8;

  const dlE = `'Daily Log'!$E$${dailyRef.startRow}:$E$${dailyRef.endRow}`;
  const dlF = `'Daily Log'!$F$${dailyRef.startRow}:$F$${dailyRef.endRow}`;
  const dlG = `'Daily Log'!$G$${dailyRef.startRow}:$G$${dailyRef.endRow}`;
  const dlI = `'Daily Log'!$I$${dailyRef.startRow}:$I$${dailyRef.endRow}`;

  const kpis = [
    {
      row: 7,
      col: 2,
      label: 'Tổng việc (•)',
      formula: `COUNTIFS(${dlE},"Việc",${dlI},"<>")`,
      fmt: '0',
      accent: C.ink,
      bg: C.paper,
    },
    {
      row: 7,
      col: 5,
      label: 'Việc hoàn thành (×)',
      formula: `COUNTIFS(${dlE},"Việc",${dlF},"Hoàn thành",${dlI},"<>")`,
      fmt: '0',
      accent: C.sageText,
      bg: C.sageBg,
    },
    {
      row: 7,
      col: 8,
      label: 'Tỷ lệ xong việc',
      formula: `IFERROR(COUNTIFS(${dlE},"Việc",${dlF},"Hoàn thành",${dlI},"<>")/COUNTIFS(${dlE},"Việc",${dlF},"<>Đã hủy",${dlI},"<>"),0)`,
      fmt: '0%',
      accent: C.sageText,
      bg: C.sageBg,
    },
    {
      row: 9,
      col: 2,
      label: 'Việc đang mở (•)',
      formula: `COUNTIFS(${dlE},"Việc",${dlF},"Đang mở",${dlI},"<>")`,
      fmt: '0',
      accent: C.ink,
      bg: C.paper,
    },
    {
      row: 9,
      col: 5,
      label: 'Việc đã dời (>)',
      formula: `COUNTIFS(${dlE},"Việc",${dlF},"Đã dời",${dlI},"<>")`,
      fmt: '0',
      accent: C.ochreText,
      bg: C.ochreBg,
    },
    {
      row: 9,
      col: 8,
      label: 'Việc đã hủy (✕)',
      formula: `COUNTIFS(${dlE},"Việc",${dlF},"Đã hủy",${dlI},"<>")`,
      fmt: '0',
      accent: C.inkMuted,
      bg: C.mutedBg,
    },
    {
      row: 11,
      col: 2,
      label: 'Sự kiện (○ / ●)',
      formula: `COUNTIFS(${dlE},"Sự kiện",${dlI},"<>")`,
      fmt: '0',
      accent: C.terracottaText,
      bg: C.terracottaBg,
    },
    {
      row: 11,
      col: 5,
      label: 'Ghi chú (—)',
      formula: `COUNTIFS(${dlE},"Ghi chú",${dlI},"<>")`,
      fmt: '0',
      accent: C.inkSecondary,
      bg: C.subtle,
    },
    {
      row: 11,
      col: 8,
      label: 'Trọng tâm MIT (★)',
      formula: `COUNTIFS(${dlG},"★",${dlI},"<>")`,
      fmt: '0',
      accent: C.terracottaText,
      bg: C.terracottaBg,
    },
  ];

  [7, 9, 11].forEach((r) => {
    ws.getRow(r).height = 28;
    ws.getRow(r + 1).height = 7;
  });

  for (const k of kpis) {
    const lblCell = ws.getRow(k.row).getCell(k.col);
    lblCell.value = k.label;
    lblCell.font = makeFont({ size: 10, bold: true, color: { argb: k.accent } });
    lblCell.fill = solidFill(k.bg);
    lblCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    lblCell.border = { top: THIN_BORDER, left: THIN_BORDER, bottom: THIN_BORDER };

    const valCell = ws.getRow(k.row).getCell(k.col + 1);
    valCell.value = { formula: k.formula };
    valCell.numFmt = k.fmt;
    valCell.font = makeFont({ size: 13, bold: true, color: { argb: k.accent } });
    valCell.fill = solidFill(k.bg);
    valCell.alignment = { vertical: 'middle', horizontal: 'center' };
    valCell.border = { top: THIN_BORDER, right: THIN_BORDER, bottom: THIN_BORDER };
  }

  let curRow = 13;

  // Section 2: Habit Summary by Month
  ws.mergeCells(`B${curRow}:E${curRow}`);
  const s2 = ws.getCell(`B${curRow}`);
  s2.value = '2. THÓI QUEN THEO THÁNG';
  s2.font = makeFont({ size: 11, bold: true, color: { argb: C.ink } });
  s2.border = { bottom: STRONG_BOTTOM };

  // Section 3 header alongside Section 2 (OKR & Plans)
  ws.mergeCells(`G${curRow}:I${curRow}`);
  const s3 = ws.getCell(`G${curRow}`);
  s3.value = '3. MỤC TIÊU, KẾ HOẠCH & REVIEW';
  s3.font = makeFont({ size: 11, bold: true, color: { argb: C.ink } });
  s3.border = { bottom: STRONG_BOTTOM };
  ws.getRow(curRow).height = 22;
  curRow++;

  // Left table header
  ws.getRow(curRow).getCell(2).value = 'Tháng';
  ws.getRow(curRow).getCell(3).value = 'Tỷ lệ TB';
  ws.mergeCells(`D${curRow}:E${curRow}`);
  ws.getRow(curRow).getCell(4).value = 'Ghi chú';
  for (const c of [2, 3, 4, 5]) {
    const cell = ws.getRow(curRow).getCell(c);
    cell.font = makeFont({ size: 9.5, bold: true, color: { argb: C.inverse } });
    cell.fill = solidFill(C.ink);
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = CELL_BORDERS;
  }

  // Right table header
  ws.mergeCells(`G${curRow}:H${curRow}`);
  ws.getRow(curRow).getCell(7).value = 'Chỉ số';
  ws.getRow(curRow).getCell(9).value = 'Giá trị';
  for (const c of [7, 8, 9]) {
    const cell = ws.getRow(curRow).getCell(c);
    cell.font = makeFont({ size: 9.5, bold: true, color: { argb: C.inverse } });
    cell.fill = solidFill(C.ink);
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = CELL_BORDERS;
  }
  ws.getRow(curRow).height = 22;
  const tableStartRow = curRow + 1;

  const rightMetrics = [
    {
      label: 'Số mục tiêu đang chạy',
      formula: `COUNTIF('Goals & OKR'!$D$${goalsRef.startRow}:$D$${goalsRef.endRow},"Đang thực hiện")`,
      fmt: '0',
    },
    {
      label: 'TB % hoàn thành Key Result',
      formula: `IFERROR(AVERAGE('Goals & OKR'!$J$${goalsRef.startRow}:$J$${goalsRef.endRow}),0)`,
      fmt: '0%',
    },
    {
      label: 'Số mục Future Log (<)',
      formula: `COUNTA('Future & Inbox'!$D$${futureRef.futureStart}:$D$${futureRef.futureEnd})`,
      fmt: '0',
    },
    {
      label: 'Số mục Inbox chưa xếp ngày',
      formula: `COUNTA('Future & Inbox'!$D$${futureRef.inboxStart}:$D$${futureRef.inboxEnd})`,
      fmt: '0',
    },
    {
      label: 'Số bản Review đã viết',
      formula: `COUNTA('Reviews'!$B$${reviewsRef.startRow}:$B$${reviewsRef.endRow})`,
      fmt: '0',
    },
    {
      label: 'Tổng thói quen (kể cả lưu trữ)',
      formula: `COUNTA('Danh mục'!$L$2:$L$${Math.max(2, dataset.habits.length + 1)})`,
      fmt: '0',
    },
  ];

  const rowsCount = Math.max(habitSummaries.length + 1, rightMetrics.length);
  for (let i = 0; i < rowsCount; i++) {
    const r = tableStartRow + i;
    const row = ws.getRow(r);
    row.height = 21;
    const bg = i % 2 === 0 ? C.paper : C.zebra;

    // Left: habit months + average
    if (i < habitSummaries.length) {
      const hs = habitSummaries[i];
      row.getCell(2).value = hs.label;
      row.getCell(3).value = { formula: hs.pctCellRef };
      row.getCell(3).numFmt = '0%';
      ws.mergeCells(`D${r}:E${r}`);
      row.getCell(4).value = hs.isBlankTemplate ? 'Mẫu trống ghi tiếp' : 'Dữ liệu đã ghi';
      for (const c of [2, 3, 4, 5]) {
        const cell = row.getCell(c);
        cell.fill = solidFill(hs.isBlankTemplate ? C.terracottaBg : bg);
        cell.border = CELL_BORDERS;
        cell.font = makeFont({ size: 9.5, bold: c === 3 });
        cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'center' : 'left', indent: c === 2 ? 1 : 0 };
      }
    } else if (i === habitSummaries.length) {
      const realMonths = habitSummaries.filter((h) => !h.isBlankTemplate);
      const lastRealRow = tableStartRow + Math.max(0, realMonths.length - 1);
      row.getCell(2).value = 'Trung bình các tháng';
      row.getCell(3).value =
        realMonths.length > 0
          ? { formula: `IFERROR(AVERAGE(C${tableStartRow}:C${lastRealRow}),0)` }
          : 0;
      row.getCell(3).numFmt = '0%';
      ws.mergeCells(`D${r}:E${r}`);
      row.getCell(4).value = 'Không tính tháng trống';
      for (const c of [2, 3, 4, 5]) {
        const cell = row.getCell(c);
        cell.fill = solidFill(C.sageBg);
        cell.border = CELL_BORDERS;
        cell.font = makeFont({ size: 9.5, bold: c <= 3, color: { argb: C.sageText } });
        cell.alignment = { vertical: 'middle', horizontal: c === 3 ? 'center' : 'left', indent: c === 2 ? 1 : 0 };
      }
    }

    // Right: OKR / plans / reviews
    if (i < rightMetrics.length) {
      const rm = rightMetrics[i];
      ws.mergeCells(`G${r}:H${r}`);
      row.getCell(7).value = rm.label;
      row.getCell(9).value = { formula: rm.formula };
      row.getCell(9).numFmt = rm.fmt;
      for (const c of [7, 8, 9]) {
        const cell = row.getCell(c);
        cell.fill = solidFill(bg);
        cell.border = CELL_BORDERS;
        cell.font = makeFont({ size: 9.5, bold: c === 9 });
        cell.alignment = { vertical: 'middle', horizontal: c === 9 ? 'center' : 'left', indent: c === 7 ? 1 : 0 };
      }
    }
  }

  curRow = tableStartRow + rowsCount + 1;

  // Section 4: BuJo Key & Guide
  ws.mergeCells(`B${curRow}:I${curRow}`);
  const s4 = ws.getCell(`B${curRow}`);
  s4.value = '4. CHÚ GIẢI KÝ HIỆU BULLET JOURNAL & HƯỚNG DẪN SỬ DỤNG';
  s4.font = makeFont({ size: 11, bold: true, color: { argb: C.ink } });
  s4.border = { bottom: STRONG_BOTTOM };
  ws.getRow(curRow).height = 22;
  curRow++;

  const keyItems = [
    ['•', 'Việc cần làm (Task)', 'Mục đang mở trong ngày'],
    ['×', 'Việc hoàn thành', 'Đã làm xong (tự tô xanh nhạt)'],
    ['>', 'Đã dời (Migrated)', 'Chuyển sang ngày khác'],
    ['<', 'Future Log', 'Hẹn sang tháng tương lai'],
    ['✕', 'Đã hủy (Cancelled)', 'Không còn cần thiết (tự gạch ngang)'],
    ['○ / ●', 'Sự kiện (Event)', 'Lịch hẹn / Sự kiện đã diễn ra'],
    ['—', 'Ghi chú (Note)', 'Ý tưởng, quan sát, suy ngẫm'],
    ['★', 'MIT (Ưu tiên nhất)', 'Việc quan trọng nhất trong ngày'],
  ];

  for (let i = 0; i < keyItems.length; i += 2) {
    const r = curRow++;
    ws.getRow(r).height = 20;
    const bg = (i / 2) % 2 === 0 ? C.paper : C.zebra;
    const left = keyItems[i];
    const right = keyItems[i + 1];

    ws.getRow(r).getCell(2).value = `${left[0]}   ${left[1]}`;
    ws.mergeCells(`C${r}:E${r}`);
    ws.getRow(r).getCell(3).value = left[2];

    for (const c of [2, 3, 4, 5]) {
      const cell = ws.getRow(r).getCell(c);
      cell.fill = solidFill(bg);
      cell.border = CELL_BORDERS;
      cell.font = makeFont({ size: 9.5, bold: c === 2 });
      cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    }

    if (right) {
      ws.mergeCells(`G${r}:G${r}`);
      ws.getRow(r).getCell(7).value = `${right[0]}   ${right[1]}`;
      ws.mergeCells(`H${r}:I${r}`);
      ws.getRow(r).getCell(8).value = right[2];
      for (const c of [7, 8, 9]) {
        const cell = ws.getRow(r).getCell(c);
        cell.fill = solidFill(bg);
        cell.border = CELL_BORDERS;
        cell.font = makeFont({ size: 9.5, bold: c === 7 });
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      }
    }
  }

  curRow++;
  ws.mergeCells(`B${curRow}:I${curRow + 1}`);
  const tipCell = ws.getCell(`B${curRow}`);
  tipCell.value =
    'Mẹo dùng tiếp trên Excel & Google Sheets: Mọi danh sách dropdown lấy nguồn từ tab "Danh mục". ' +
    'Ở tab "Daily Log", nhập từ dòng trống bên dưới (Ngày → Loại → Trạng thái → Tiêu đề) là Thứ/Tháng/Ký hiệu & Dashboard tự cập nhật. ' +
    'Ở tab "Habit Tracker", cuối bảng có sẵn khối tháng mới trống để chấm tiếp ngay.';
  tipCell.font = makeFont({ size: 9.5, italic: true, color: { argb: C.inkSecondary } });
  tipCell.fill = solidFill(C.subtle);
  tipCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
  tipCell.border = CELL_BORDERS;
  ws.getRow(curRow).height = 20;
  ws.getRow(curRow + 1).height = 20;
}

export async function buildBuJoExcelBuffer(
  dataset: ExportDataset,
  options: ExcelExportOptions
): Promise<Uint8Array> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = options.authorName.trim() || 'BuJoHabit v2';
  wb.created = new Date(dataset.generatedAt);
  wb.modified = new Date(dataset.generatedAt);

  // Create the 7 sheets in exact user-facing tab order
  const wsDashboard = wb.addWorksheet('Dashboard');
  const wsDaily = wb.addWorksheet('Daily Log');
  const wsHabits = wb.addWorksheet('Habit Tracker');
  const wsFuture = wb.addWorksheet('Future & Inbox');
  const wsGoals = wb.addWorksheet('Goals & OKR');
  const wsReviews = wb.addWorksheet('Reviews');
  const wsCatalog = wb.addWorksheet('Danh mục');

  const catalogRefs = populateCatalogSheet(wsCatalog, dataset);
  const dailyRef = populateDailyLogSheet(wsDaily, dataset, catalogRefs, options);
  const habitSummaries = populateHabitTrackerSheet(wsHabits, dataset, catalogRefs, options);
  const futureRef = populateFutureInboxSheet(wsFuture, dataset, catalogRefs, options);
  const goalsRef = populateGoalsSheet(wsGoals, dataset, catalogRefs, options);
  const reviewsRef = populateReviewsSheet(wsReviews, dataset, catalogRefs, options);

  populateDashboardSheet(
    wsDashboard,
    dataset,
    options,
    dailyRef,
    habitSummaries,
    futureRef,
    goalsRef,
    reviewsRef
  );

  // Light tab colors for visual orientation
  wsDashboard.properties.tabColor = { argb: C.ink };
  wsDaily.properties.tabColor = { argb: 'FF3E82B5' };
  wsHabits.properties.tabColor = { argb: 'FF2F7D6C' };
  wsFuture.properties.tabColor = { argb: 'FFB84F3C' };
  wsGoals.properties.tabColor = { argb: 'FFB97B1C' };
  wsReviews.properties.tabColor = { argb: 'FF576BA8' };
  wsCatalog.properties.tabColor = { argb: C.inkMuted };

  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

export async function exportBuJoExcelFile(
  dataset: ExportDataset,
  options: ExcelExportOptions
): Promise<string> {
  const bytes = await buildBuJoExcelBuffer(dataset, options);
  const slug = slugifyFilenamePart(options.bookTitle || 'bujohabit');
  const suffix = buildExportFileSuffix(dataset.range);
  const filename = `${slug}-${suffix}.xlsx`;
  downloadBinaryFile(
    filename,
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  return filename;
}

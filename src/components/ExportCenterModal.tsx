import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  FileSpreadsheet,
  Minus,
  Plus,
  Printer,
  X,
} from 'lucide-react';
import type {
  DiaryEntry,
  GoalObjective,
  Habit,
  HabitLog,
  JournalEntry,
  KeyResult,
  MediaBlobRecord,
  PeriodicReview,
} from '../db/schema';
import { toDateKey } from '../utils/date';
import {
  collectExportDataset,
  DEFAULT_BLANK_PAGES,
  loadExportPrefs,
  resolveDateRange,
  saveExportPrefs,
  type BlankPageConfig,
  type ExportRangePreset,
  type NotebookExportOptions,
} from '../utils/exportCommon';
import { exportBuJoExcelFile } from '../utils/exportExcel';
import {
  buildNotebookHtml,
  downloadNotebookHtml,
  getNotebookFilename,
  openNotebookPreview,
} from '../utils/exportNotebookHtml';

interface ExportCenterModalProps {
  open: boolean;
  onClose: () => void;
  habits: Habit[];
  habitLogs: HabitLog[];
  entries: JournalEntry[];
  goals: GoalObjective[];
  keyResults: KeyResult[];
  reviews: PeriodicReview[];
  diaryEntries?: DiaryEntry[];
  mediaBlobs?: MediaBlobRecord[];
  onToast: (msg: string) => void;
}

const RANGE_PRESETS: Array<{ id: ExportRangePreset; label: string }> = [
  { id: 'this_month', label: 'Tháng này' },
  { id: 'this_quarter', label: 'Quý này' },
  { id: 'this_year', label: 'Năm nay' },
  { id: 'custom', label: 'Tùy chọn' },
  { id: 'all', label: 'Toàn bộ' },
];

function clampBlankCount(val: number): number {
  return Math.max(0, Math.min(12, val));
}

export function ExportCenterModal({
  open,
  onClose,
  habits,
  habitLogs,
  entries,
  goals,
  keyResults,
  reviews,
  diaryEntries = [],
  mediaBlobs = [],
  onToast,
}: ExportCenterModalProps) {
  const initialRange = useMemo(() => {
    const now = new Date();
    const start = toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const end = toDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    return { start, end };
  }, []);

  const [preset, setPreset] = useState<ExportRangePreset>('this_month');
  const [customStart, setCustomStart] = useState(initialRange.start);
  const [customEnd, setCustomEnd] = useState(initialRange.end);

  const [bookTitle, setBookTitle] = useState('Sổ Bullet Journal');
  const [authorName, setAuthorName] = useState('');

  const [format, setFormat] = useState<'a4' | 'a5'>('a4');
  const [paperTheme, setPaperTheme] = useState<'warm' | 'clean'>('warm');
  const [includeAiFeedback, setIncludeAiFeedback] = useState(false);
  const [includeDiary, setIncludeDiary] = useState(true);
  const [includeBlankPages, setIncludeBlankPages] = useState(false);
  const [blankPages, setBlankPages] = useState<BlankPageConfig>({ ...DEFAULT_BLANK_PAGES });

  const [excelBusy, setExcelBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prefs = loadExportPrefs();
    setBookTitle(prefs.bookTitle);
    setAuthorName(prefs.authorName);
  }, [open]);

  const rawSnapshot = useMemo(
    () => ({ habits, habitLogs, entries, goals, keyResults, reviews, diaryEntries, mediaBlobs }),
    [habits, habitLogs, entries, goals, keyResults, reviews, diaryEntries, mediaBlobs]
  );

  const resolvedRange = useMemo(
    () => resolveDateRange(preset, customStart, customEnd, rawSnapshot),
    [preset, customStart, customEnd, rawSnapshot]
  );

  const dataset = useMemo(
    () => collectExportDataset(rawSnapshot, resolvedRange),
    [rawSnapshot, resolvedRange]
  );

  if (!open) return null;

  const totalBlankPages =
    blankPages.habitTracker + blankPages.dailyLog + blankPages.reviewNote;

  const persistPrefs = (nextTitle: string, nextAuthor: string) => {
    saveExportPrefs({
      bookTitle: nextTitle.trim() || 'Sổ Bullet Journal',
      authorName: nextAuthor.trim(),
    });
  };

  const getNotebookOptions = (): NotebookExportOptions => ({
    format,
    paperTheme,
    includeAiFeedback,
    includeDiary,
    includeBlankPages: format === 'a5' && includeBlankPages,
    blankPages,
    bookTitle: bookTitle.trim() || 'Sổ Bullet Journal',
    authorName: authorName.trim(),
  });

  const handleExportExcel = async () => {
    if (excelBusy) return;
    setExcelBusy(true);
    persistPrefs(bookTitle, authorName);
    try {
      const filename = await exportBuJoExcelFile(dataset, {
        bookTitle: bookTitle.trim() || 'Sổ Bullet Journal',
        authorName: authorName.trim(),
      });
      onToast(`Đã xuất file Excel: ${filename}`);
    } catch (err) {
      console.error('Excel export failed:', err);
      onToast('Không thể tạo file Excel. Vui lòng thử lại.');
    } finally {
      setExcelBusy(false);
    }
  };

  const handlePreviewNotebook = () => {
    persistPrefs(bookTitle, authorName);
    const opts = getNotebookOptions();
    const html = buildNotebookHtml(dataset, opts);
    const filename = getNotebookFilename(dataset, opts);
    const res = openNotebookPreview(html, filename);
    if (res.opened) {
      onToast('Đã mở trang xem trước — bấm "In / Lưu PDF" để xuất PDF.');
    } else {
      onToast(`Trình duyệt chặn tab mới, đã tự tải file ${filename} về máy.`);
    }
  };

  const handleDownloadNotebook = () => {
    persistPrefs(bookTitle, authorName);
    const filename = downloadNotebookHtml(dataset, getNotebookOptions());
    onToast(`Đã tải Sổ tay HTML offline: ${filename}`);
  };

  const updateBlank = (key: keyof BlankPageConfig, delta: number) => {
    setBlankPages((prev) => ({
      ...prev,
      [key]: clampBlankCount(prev[key] + delta),
    }));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-sheet export-modal-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-center-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="export-center-title" className="modal-title">
              Trung tâm Xuất Sổ
            </h2>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
              Xuất BuJo Excel (backup 7 tab) &amp; Sổ tay HTML/PDF dạng giấy
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <div className="stack-md">
          {/* 1. Date range selection */}
          <div className="stack-sm">
            <label className="field-label" style={{ marginBottom: 0 }}>
              Phạm vi thời gian
            </label>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              {RANGE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-sm ${preset === p.id ? 'btn-primary' : ''}`}
                  onClick={() => setPreset(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="form-grid-2">
                <div>
                  <label className="field-label" htmlFor="export-start-date">
                    Từ ngày
                  </label>
                  <input
                    id="export-start-date"
                    type="date"
                    className="input"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="export-end-date">
                    Đến ngày
                  </label>
                  <input
                    id="export-end-date"
                    type="date"
                    className="input"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="export-stats-bar">
              <span>
                <strong>{resolvedRange.label}</strong>
              </span>
              <span className="mono" style={{ fontSize: 11.5 }}>
                {dataset.months.length} tháng · {dataset.dailyDates.length} ngày ·{' '}
                {dataset.dailyEntries.length} mục · {dataset.diaryEntries.length} nhật ký ·{' '}
                {dataset.habits.length} thói quen · {dataset.goals.length} mục tiêu ·{' '}
                {dataset.reviews.length} review
              </span>
            </div>
          </div>

          {/* 2. Cover Info */}
          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="export-book-title">
                Tiêu đề sổ
              </label>
              <input
                id="export-book-title"
                className="input"
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                onBlur={() => persistPrefs(bookTitle, authorName)}
                placeholder="Sổ Bullet Journal"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="export-author-name">
                Tên tác giả (tùy chọn)
              </label>
              <input
                id="export-author-name"
                className="input"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                onBlur={() => persistPrefs(bookTitle, authorName)}
                placeholder="Ví dụ: Minh Anh"
              />
            </div>
          </div>

          {/* 3. Section: BuJo Excel (.xlsx) */}
          <section className="export-section-card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="row-gap">
                <FileSpreadsheet size={18} color="var(--accent-sage)" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>
                    BuJo Excel (.xlsx) — Backup 100% &amp; ghi tiếp
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    Tương thích Microsoft Excel &amp; Google Sheets
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleExportExcel()}
                disabled={excelBusy}
              >
                <Download size={14} />
                {excelBusy ? 'Đang tạo file Excel...' : 'Tải file BuJo Excel (.xlsx)'}
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
              Gồm 7 tab: <strong>Dashboard</strong> (KPI công thức), <strong>Daily Log</strong> (Cũ → Mới + 60
              dòng trống), <strong>Habit Tracker</strong> (tick <code>✓</code>, số đếm, lưu trữ &amp; 1 tháng
              mới trống), <strong>Future &amp; Inbox</strong>, <strong>Goals &amp; OKR</strong>,{' '}
              <strong>Reviews</strong> (kèm Nhận xét AI), và <strong>Danh mục</strong> (dropdown).
            </p>
          </section>

          {/* 4. Section: Printable HTML / PDF Notebook */}
          <section className="export-section-card stack-sm">
            <div className="row-gap">
              <BookOpen size={18} color="var(--accent-terracotta)" />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  Sổ tay BuJo Giấy (HTML / PDF)
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  Bìa sổ, Mục lục, Key, OKR, Lưới Habit, Review, Nhật ký &amp; Ảnh và Daily Log
                </div>
              </div>
            </div>

            <div className="form-grid-2">
              <div>
                <label className="field-label">Khổ trang</label>
                <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${format === 'a4' ? 'btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setFormat('a4')}
                  >
                    A4 dọc (ĐT &amp; PC)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${format === 'a5' ? 'btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setFormat('a5')}
                  >
                    A5 dọc (In sổ tay)
                  </button>
                </div>
              </div>

              <div>
                <label className="field-label">Kiểu giấy mặc định</label>
                <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${paperTheme === 'warm' ? 'btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setPaperTheme('warm')}
                  >
                    Giấy kem BuJo
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${paperTheme === 'clean' ? 'btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setPaperTheme('clean')}
                  >
                    Trắng tiết kiệm mực
                  </button>
                </div>
              </div>
            </div>

            <label className="row-gap" style={{ fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeDiary}
                onChange={(e) => setIncludeDiary(e.target.checked)}
              />
              <span>Bao gồm trang Nhật ký &amp; Ảnh ({dataset.diaryEntries.length} trang)</span>
            </label>

            <label className="row-gap" style={{ fontSize: 12.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={includeAiFeedback}
                onChange={(e) => setIncludeAiFeedback(e.target.checked)}
              />
              <span>Bao gồm Nhận xét AI trong phần Review</span>
            </label>

            {format === 'a5' && (
              <div className="paper-card-subtle stack-sm" style={{ padding: '10px 12px' }}>
                <label className="row-gap" style={{ fontSize: 12.5, cursor: 'pointer', fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={includeBlankPages}
                    onChange={(e) => setIncludeBlankPages(e.target.checked)}
                  />
                  <span>Thêm trang viết tay trống (giao diện BuJo sẵn sàng viết)</span>
                </label>

                {includeBlankPages && (
                  <div className="stack-sm" style={{ paddingLeft: 20 }}>
                    {(
                      [
                        ['habitTracker', 'Habit Tracker tháng trống'],
                        ['dailyLog', 'Daily Log dot-grid trống (chỉ có ngày/tháng)'],
                        ['reviewNote', 'Review & Ghi chú dot-grid'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="export-stepper-row">
                        <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{label}</span>
                        <div className="row-gap" style={{ gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-icon btn-sm"
                            aria-label={`Giảm ${label}`}
                            onClick={() => updateBlank(key, -1)}
                          >
                            <Minus size={13} />
                          </button>
                          <span className="mono" style={{ minWidth: 22, textAlign: 'center', fontWeight: 600 }}>
                            {blankPages[key]}
                          </span>
                          <button
                            type="button"
                            className="btn btn-icon btn-sm"
                            aria-label={`Tăng ${label}`}
                            onClick={() => updateBlank(key, 1)}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      Tổng cộng thêm <strong>{totalBlankPages} trang</strong> viết tay ở cuối sổ.
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="row-gap" style={{ flexWrap: 'wrap', paddingTop: 2 }}>
              <button type="button" className="btn btn-primary" onClick={handlePreviewNotebook}>
                <Printer size={14} /> Xem trước &amp; In / Lưu PDF
              </button>
              <button type="button" className="btn" onClick={handleDownloadNotebook}>
                <Download size={14} /> Tải file .html offline
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

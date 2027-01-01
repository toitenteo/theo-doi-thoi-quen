import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon, PenLine, X } from 'lucide-react';
import type { DiaryEntry } from '../../db/schema';
import {
  addMonthsToMonthKey,
  DAY_SHORT_VI,
  formatDateViLong,
  formatMonthVi,
  getMonthGridDays,
  parseDateKey,
  toDateKey,
  todayKey,
  toMonthKey,
} from '../../utils/date';
import {
  getDiaryCalendarEmojis,
  getDiaryExcerpt,
  getDiaryMediaIds,
  getDiaryPreviewTitle,
  isSingleEmojiToken,
  sanitizeDiaryHtml,
} from '../../utils/diaryUtils';
import { DiaryImage } from './DiaryImage';

interface DiaryViewProps {
  diaryEntries: DiaryEntry[];
  selectedDateKey: string;
  onSelectDateKey: (dateKey: string) => void;
  onOpenEditor: (dateKey: string) => void;
}

export function DiaryView({
  diaryEntries,
  selectedDateKey,
  onSelectDateKey,
  onOpenEditor,
}: DiaryViewProps) {
  const today = todayKey();
  const [monthKey, setMonthKey] = useState(() => selectedDateKey.slice(0, 7));
  const [expanded, setExpanded] = useState(false);
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);

  useEffect(() => {
    const selMonth = selectedDateKey.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(selMonth)) {
      setMonthKey(selMonth);
    }
  }, [selectedDateKey]);

  const entryByDate = useMemo(() => {
    const map = new Map<string, DiaryEntry>();
    for (const entry of diaryEntries) {
      if (!entry.deletedAt) {
        map.set(entry.dateKey, entry);
      }
    }
    return map;
  }, [diaryEntries]);

  const [calYear, calMonthNum] = monthKey.split('-').map(Number);
  const monthGrid = useMemo(() => getMonthGridDays(calYear, calMonthNum - 1), [calYear, calMonthNum]);

  const selectedEntry = entryByDate.get(selectedDateKey) ?? null;
  const selectedMediaIds = selectedEntry ? getDiaryMediaIds(selectedEntry) : [];
  const selectedDateObj = parseDateKey(selectedDateKey);

  const handleTapDay = (key: string) => {
    if (key === selectedDateKey) {
      onOpenEditor(key);
    } else {
      onSelectDateKey(key);
    }
  };

  const handleJumpToday = () => {
    setMonthKey(toMonthKey(new Date()));
    onSelectDateKey(today);
  };

  return (
    <div className="stack-md">
      {/* 1. Single Airy Monthly Calendar */}
      <section className="diary-cal-card" aria-label="Lịch nhật ký tháng">
        <div className="row-between" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Tháng trước"
            onClick={() => setMonthKey((m) => addMonthsToMonthKey(m, -1))}
          >
            <ChevronLeft size={17} />
          </button>

          <div className="row-gap">
            <h2 className="diary-cal-heading">{formatMonthVi(monthKey)}</h2>
            {monthKey !== today.slice(0, 7) && (
              <button type="button" className="btn btn-sm" onClick={handleJumpToday}>
                Hôm nay
              </button>
            )}
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Tháng sau"
            onClick={() => setMonthKey((m) => addMonthsToMonthKey(m, 1))}
          >
            <ChevronRight size={17} />
          </button>
        </div>

        <div className="diary-calendar-weekdays">
          {DAY_SHORT_VI.map((d, idx) => (
            <div
              key={d}
              className={`diary-weekday ${idx === 6 ? 'is-sunday' : ''}`}
            >
              {d}
            </div>
          ))}
        </div>

        <div className="diary-calendar-grid">
          {monthGrid.map((d, idx) => {
            if (!d) return <div key={`empty_${idx}`} className="diary-day-empty" />;
            const key = toDateKey(d);
            const entry = entryByDate.get(key);
            const isSelected = key === selectedDateKey;
            const isToday = key === today;
            const isSunday = idx % 7 === 6;
            const previewTitle = entry ? getDiaryPreviewTitle(entry) : '';
            const shownEmojis = getDiaryCalendarEmojis(entry?.emojis, 2);
            const hasImages = entry ? getDiaryMediaIds(entry).length > 0 : false;

            return (
              <button
                key={key}
                type="button"
                className={`diary-day-cell ${isSelected ? 'selected' : ''} ${isToday ? 'is-today' : ''} ${isSunday ? 'is-sunday' : ''}`}
                onClick={() => handleTapDay(key)}
                title={entry ? `${previewTitle} (chạm lại để sửa)` : 'Chạm để chọn, chạm lại để viết'}
              >
                <span className="diary-day-num mono">{d.getDate()}</span>

                {entry && (
                  <>
                    <span className="diary-cell-title">{previewTitle}</span>
                    <span className="diary-cell-emojis">
                      {shownEmojis.length > 0 ? (
                        shownEmojis.join('')
                      ) : hasImages ? (
                        <ImageIcon size={11} color="var(--ink-muted)" />
                      ) : null}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>

        <div className="diary-cal-hint">
          Chạm ngày để xem trước · chạm lại ngày đang chọn để mở trình viết
        </div>
      </section>

      {/* 2. Bottom Selected-Day Preview Card with Expand Toggle */}
      <section className="diary-preview-card" aria-label="Xem trước nhật ký ngày đang chọn">
        <div className="diary-preview-header">
          <div className="diary-preview-date-group">
            <div className="diary-date-badge">
              <span className="diary-date-badge-num mono">{selectedDateObj.getDate()}</span>
              <span className="diary-date-badge-mon">Th {selectedDateObj.getMonth() + 1}</span>
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="diary-preview-fulldate">{formatDateViLong(selectedDateKey)}</div>
              {selectedEntry && selectedEntry.emojis.length > 0 && (
                <div className="diary-preview-emojis">
                  {selectedEntry.emojis.map((em) =>
                    isSingleEmojiToken(em) ? (
                      <span key={em}>{em}</span>
                    ) : (
                      <span key={em} className="diary-preview-tag-pill">
                        {em}
                      </span>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="row-gap" style={{ flexShrink: 0 }}>
            {selectedEntry && (
              <label className="toggle-switch-wrap">
                <span className="toggle-switch-label">Mở rộng</span>
                <input
                  type="checkbox"
                  checked={expanded}
                  onChange={(e) => setExpanded(e.target.checked)}
                />
                <span className="toggle-switch-track" aria-hidden="true">
                  <span className="toggle-switch-thumb" />
                </span>
              </label>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onOpenEditor(selectedDateKey)}
            >
              <PenLine size={13} />
              <span>{selectedEntry ? 'Sửa' : 'Viết'}</span>
            </button>
          </div>
        </div>

        {!selectedEntry ? (
          <div className="diary-preview-empty">
            <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--ink-muted)' }}>
              Chưa có trang nhật ký cho ngày này. Ghi lại vài dòng cảm xúc hoặc một tấm ảnh kỷ niệm nhé.
            </p>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenEditor(selectedDateKey)}
            >
              <PenLine size={13} /> Viết nhật ký ngày này
            </button>
          </div>
        ) : !expanded ? (
          <div
            className="diary-preview-compact"
            onClick={() => onOpenEditor(selectedDateKey)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onOpenEditor(selectedDateKey);
            }}
          >
            <h3 className="diary-preview-title">{getDiaryPreviewTitle(selectedEntry)}</h3>
            {getDiaryExcerpt(selectedEntry) && (
              <p className="diary-preview-excerpt">{getDiaryExcerpt(selectedEntry, 180)}</p>
            )}
            {selectedMediaIds.length > 0 && (
              <div className="diary-preview-thumbs">
                {selectedMediaIds.slice(0, 4).map((mediaId) => (
                  <DiaryImage
                    key={mediaId}
                    mediaId={mediaId}
                    className="diary-preview-thumb"
                    alt="Ảnh thu nhỏ nhật ký"
                  />
                ))}
                {selectedMediaIds.length > 4 && (
                  <span className="diary-thumb-more mono">+{selectedMediaIds.length - 4}</span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="diary-preview-expanded">
            {selectedEntry.title.trim() && (
              <h3 className="diary-preview-title-lg">{selectedEntry.title.trim()}</h3>
            )}
            <div className="diary-blocks-readonly">
              {selectedEntry.blocks.map((block) =>
                block.kind === 'text' ? (
                  sanitizeDiaryHtml(block.html) ? (
                    <div
                      key={block.id}
                      className="diary-richtext-readonly"
                      dangerouslySetInnerHTML={{ __html: sanitizeDiaryHtml(block.html) }}
                    />
                  ) : null
                ) : (
                  <figure key={block.id} className="diary-readonly-figure">
                    <DiaryImage
                      mediaId={block.mediaId}
                      alt={selectedEntry.title || 'Ảnh nhật ký'}
                      className="diary-image-img"
                      onClick={() => setLightboxMediaId(block.mediaId)}
                    />
                  </figure>
                )
              )}
            </div>
          </div>
        )}
      </section>

      {lightboxMediaId && (
        <div
          className="diary-lightbox"
          onClick={() => setLightboxMediaId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
        >
          <button
            type="button"
            className="diary-lightbox-close"
            onClick={() => setLightboxMediaId(null)}
            aria-label="Đóng ảnh"
          >
            <X size={20} />
          </button>
          <div onClick={(e) => e.stopPropagation()}>
            <DiaryImage mediaId={lightboxMediaId} className="diary-lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}

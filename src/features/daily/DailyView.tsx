import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookHeart,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Minus,
  MoreHorizontal,
  PenLine,
  Plus,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { getBulletColor, getBulletGlyph } from '../../components/BulletGlyph';
import {
  cancelEntry,
  createEntry,
  migrateEntryToDate,
  parseRapidPrefix,
  scheduleEntryToFutureLog,
  setHabitLogValue,
  toggleEntryDone,
  toggleEntryMIT,
  toggleEntrySubtask,
} from '../../db/actions';
import {
  getCurrentStreak,
  getDailyOverallPct,
  getHabitRatio,
  getHabitValue,
  getStreakUnit,
  isHabitDoneOnValue,
  isHabitScheduledOnDate,
  type LogLookup,
} from '../../db/calculations';
import type { DiaryEntry, EntryType, Habit, JournalEntry, KeyResult } from '../../db/schema';
import { COLOR_PALETTES, ENTRY_TAGS, TIME_LABELS, type TimeOfDay } from '../../utils/constants';
import {
  addDays,
  addDaysToKey,
  addMonthsToMonthKey,
  DAY_SHORT_VI,
  formatDateDayMonth,
  getMondayOfWeek,
  parseDateKey,
  toDateKey,
  todayKey,
  toMonthKey,
} from '../../utils/date';
import { getDiaryCalendarEmojis, getDiaryPreviewTitle } from '../../utils/diaryUtils';
import { DailyTimeline } from './DailyTimeline';

interface DailyViewProps {
  selectedDateKey: string;
  onSelectDateKey: (dateKey: string) => void;
  habits: Habit[];
  logLookup: LogLookup;
  entries: JournalEntry[];
  keyResults: KeyResult[];
  diaryEntries: DiaryEntry[];
  showTimeline: boolean;
  onToggleTimeline: () => void;
  onOpenEntryModal: (
    entry: JournalEntry | null,
    defaults?: {
      type?: EntryType;
      dateKey?: string | null;
      startTime?: string | null;
      endTime?: string | null;
    }
  ) => void;
  onOpenHabitModal: (habit: Habit | null) => void;
  onOpenDiaryEditor: (dateKey: string) => void;
  onToast: (msg: string) => void;
}

const RAPID_CYCLE: EntryType[] = ['task', 'event', 'note'];
const RAPID_GLYPH: Record<EntryType, string> = { task: '•', event: '○', note: '—' };
const RAPID_LABEL: Record<EntryType, string> = { task: 'Việc', event: 'Sự kiện', note: 'Ghi chú' };

export function DailyView({
  selectedDateKey,
  onSelectDateKey,
  habits,
  logLookup,
  entries,
  keyResults,
  diaryEntries,
  showTimeline,
  onToggleTimeline,
  onOpenEntryModal,
  onOpenHabitModal,
  onOpenDiaryEditor,
  onToast,
}: DailyViewProps) {
  const [timeFilter, setTimeFilter] = useState<'all' | TimeOfDay>('all');
  const [rapidType, setRapidType] = useState<EntryType>('task');
  const [rapidText, setRapidText] = useState('');
  const [showOverdueList, setShowOverdueList] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = () => setOpenMenuId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  const today = todayKey();
  const selectedDate = parseDateKey(selectedDateKey);
  const monday = getMondayOfWeek(selectedDate);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday]);

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.archived && !h.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder),
    [habits]
  );

  const filteredHabits = useMemo(
    () =>
      timeFilter === 'all'
        ? activeHabits
        : activeHabits.filter((h) => h.timeOfDay === timeFilter),
    [activeHabits, timeFilter]
  );

  const dayHabitPct = getDailyOverallPct(activeHabits, logLookup, selectedDateKey);
  const doneHabitsCount = activeHabits.filter((h) =>
    isHabitDoneOnValue(h, getHabitValue(logLookup, h.id, selectedDateKey))
  ).length;
  const bestStreak = useMemo(
    () => activeHabits.reduce((max, h) => Math.max(max, getCurrentStreak(h, logLookup)), 0),
    [activeHabits, logLookup]
  );

  const dayDiary = useMemo(
    () => diaryEntries.find((d) => !d.deletedAt && d.dateKey === selectedDateKey) ?? null,
    [diaryEntries, selectedDateKey]
  );

  const dayEntries = useMemo(() => {
    const list = entries.filter((e) => !e.deletedAt && e.dateKey === selectedDateKey);
    const statusOrder: Record<string, number> = {
      open: 0,
      done: 1,
      migrated: 2,
      scheduled: 2,
      cancelled: 3,
    };
    return list.sort((a, b) => {
      if (statusOrder[a.status] !== statusOrder[b.status]) {
        return statusOrder[a.status] - statusOrder[b.status];
      }
      if (a.isMIT !== b.isMIT) return a.isMIT ? -1 : 1;
      if (a.startTime && b.startTime) return a.startTime.localeCompare(b.startTime);
      if (a.startTime) return -1;
      if (b.startTime) return 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }, [entries, selectedDateKey]);

  const overdueEntries = useMemo(() => {
    if (selectedDateKey !== today) return [];
    return entries
      .filter((e) => !e.deletedAt && e.type === 'task' && e.status === 'open' && e.dateKey && e.dateKey < today)
      .sort((a, b) => (a.dateKey || '').localeCompare(b.dateKey || ''));
  }, [entries, selectedDateKey, today]);

  const dayTaskTotal = dayEntries.filter((e) => e.type === 'task' && e.status !== 'cancelled' && e.status !== 'migrated').length;
  const dayTaskDone = dayEntries.filter((e) => e.type === 'task' && e.status === 'done').length;

  const krTitleMap = useMemo(
    () => new Map(keyResults.filter((k) => !k.deletedAt).map((k) => [k.id, k.title])),
    [keyResults]
  );

  const nextMonthKey = addMonthsToMonthKey(toMonthKey(selectedDate), 1);

  const handleRapidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rapidText.trim()) return;
    const { type, title } = parseRapidPrefix(rapidText, rapidType);
    if (!title) return;
    await createEntry({
      type,
      title,
      dateKey: selectedDateKey,
      timeOfDay: timeFilter === 'all' ? 'anytime' : timeFilter,
    });
    setRapidText('');
    onToast(
      type === 'task' ? 'Đã thêm việc (•)' : type === 'event' ? 'Đã thêm sự kiện (○)' : 'Đã lưu ghi chú (—)'
    );
  };

  const cycleRapidType = () => {
    setRapidType((cur) => RAPID_CYCLE[(RAPID_CYCLE.indexOf(cur) + 1) % RAPID_CYCLE.length]);
  };

  return (
    <div className={`daily-grid ${showTimeline ? 'with-timeline' : ''}`}>
      <div className="daily-main-col">
        {/* 1. Compact Week Strip + Integrated 1-line Summary */}
        <section className="week-strip-card">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              aria-label="Tuần trước"
              onClick={() => onSelectDateKey(addDaysToKey(selectedDateKey, -7))}
            >
              <ChevronLeft size={16} />
            </button>
            <div className="row-gap">
              {selectedDateKey !== today && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSelectDateKey(today)}
                >
                  Về hôm nay
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${showTimeline ? 'btn-primary' : ''}`}
                onClick={onToggleTimeline}
                title="Bật hoặc ẩn lịch khung giờ 06:00–23:00"
              >
                <Clock size={13} />
                <span>{showTimeline ? 'Ẩn lịch giờ' : 'Timeline'}</span>
              </button>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              aria-label="Tuần sau"
              onClick={() => onSelectDateKey(addDaysToKey(selectedDateKey, 7))}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="week-strip-grid">
            {weekDays.map((d, idx) => {
              const key = toDateKey(d);
              const pct = getDailyOverallPct(activeHabits, logLookup, key);
              const isSelected = key === selectedDateKey;
              const isToday = key === today;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelectDateKey(key)}
                  className={`week-day-btn ${isSelected ? 'selected' : ''} ${isToday ? 'is-today' : ''}`}
                >
                  <span style={{ fontSize: 10.5, opacity: isSelected ? 0.85 : 0.65 }}>
                    {DAY_SHORT_VI[idx]}
                  </span>
                  <span className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
                    {d.getDate()}
                  </span>
                  <span
                    className="week-day-dot"
                    style={{
                      background:
                        pct >= 80
                          ? 'var(--accent-sage)'
                          : pct > 0
                            ? 'var(--accent-ochre)'
                            : 'transparent',
                    }}
                  />
                </button>
              );
            })}
          </div>

          {/* Integrated slim 1-line progress summary */}
          <div className="daily-inline-summary">
            <div className="daily-inline-summary-row">
              <span>
                Thói quen <strong className="mono">{doneHabitsCount}/{activeHabits.length}</strong> ({dayHabitPct}%)
                <span className="summary-sep">·</span>
                Việc <strong className="mono">{dayTaskDone}/{dayTaskTotal}</strong>
              </span>
              <span className="mono" style={{ color: 'var(--accent-ochre)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <Flame size={12} /> {bestStreak}
              </span>
            </div>
            <div className="progress-track" style={{ height: 4 }}>
              <div className="progress-fill" style={{ width: `${dayHabitPct}%` }} />
            </div>
          </div>
        </section>

        {/* 2. Overdue Migration Banner (compact, only when needed) */}
        {overdueEntries.length > 0 && (
          <div className="overdue-strip">
            <div className="row-between">
              <div className="row-gap" style={{ minWidth: 0 }}>
                <AlertTriangle size={14} color="var(--accent-ochre)" style={{ flexShrink: 0 }} />
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {overdueEntries.length} việc tồn từ ngày trước
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowOverdueList((v) => !v)}
              >
                {showOverdueList ? 'Thu gọn' : 'Xử lý'}
              </button>
            </div>

            {showOverdueList && (
              <div className="paper-list" style={{ marginTop: 8, background: 'var(--bg-elevated)', borderRadius: 10 }}>
                {overdueEntries.map((item) => (
                  <div key={item.id} className="paper-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{item.title}</div>
                      <div className="row-gap" style={{ marginTop: 2, fontSize: 11, color: 'var(--ink-muted)' }}>
                        <span className="mono">Từ {formatDateDayMonth(item.dateKey!)}</span>
                        {item.migrationCount >= 3 && (
                          <span style={{ color: 'var(--accent-terracotta)', fontWeight: 600 }}>
                            · Dời {item.migrationCount} lần
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="row-gap" style={{ flexShrink: 0, gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Dời sang hôm nay (>)"
                        onClick={async () => {
                          await migrateEntryToDate(item.id, today);
                          onToast('Đã dời (>) sang hôm nay');
                        }}
                      >
                        &gt; Nay
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Đẩy vào Future Log tháng sau (<)"
                        onClick={async () => {
                          await scheduleEntryToFutureLog(item.id, nextMonthKey);
                          onToast('Đã chuyển (<) về Future Log');
                        }}
                      >
                        &lt; TL
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        title="Hủy bỏ (✕)"
                        onClick={async () => {
                          await cancelEntry(item.id);
                          onToast('Đã gạch hủy (✕)');
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. One-line Diary Shortcut */}
        <button
          type="button"
          className="diary-shortcut"
          onClick={() => onOpenDiaryEditor(selectedDateKey)}
        >
          <span className="diary-shortcut-left">
            {dayDiary && getDiaryCalendarEmojis(dayDiary.emojis, 2).length > 0 ? (
              <span className="diary-shortcut-emoji">
                {getDiaryCalendarEmojis(dayDiary.emojis, 2).join('')}
              </span>
            ) : (
              <BookHeart size={16} color="var(--accent-terracotta)" style={{ flexShrink: 0 }} />
            )}
            <span className={`diary-shortcut-text ${dayDiary ? 'has-entry' : ''}`}>
              {dayDiary ? getDiaryPreviewTitle(dayDiary) : 'Viết nhật ký ngày này…'}
            </span>
          </span>
          <span className="diary-shortcut-cta">
            <PenLine size={12} />
            <span>{dayDiary ? 'Mở' : 'Viết'}</span>
          </span>
        </button>

        {/* 4. Rapid Log (Flat paper-ruled list + consolidated ⋯ menu) */}
        <section>
          <div className="section-heading">
            <h2 className="section-title">
              <span className="mono" style={{ color: 'var(--accent-terracotta)' }}>•</span>
              Rapid Log
            </h2>
            <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {dayEntries.length} mục
            </span>
          </div>

          <form onSubmit={handleRapidSubmit} className="rapid-input-compact" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className="rapid-glyph-toggle mono"
              onClick={cycleRapidType}
              title={`Đang chọn: ${RAPID_LABEL[rapidType]} (chạm để đổi • / ○ / —)`}
              aria-label={`Loại: ${RAPID_LABEL[rapidType]}`}
            >
              {RAPID_GLYPH[rapidType]}
            </button>
            <input
              className="rapid-compact-field"
              value={rapidText}
              onChange={(e) => setRapidText(e.target.value)}
              placeholder={`Ghi nhanh ${RAPID_LABEL[rapidType].toLowerCase()} (. việc, o sự kiện, - ghi chú)`}
            />
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              title="Thêm chi tiết (Giờ, Nhãn, MIT, OKR, Việc con)"
              aria-label="Thêm chi tiết"
              onClick={() => onOpenEntryModal(null, { type: rapidType, dateKey: selectedDateKey })}
            >
              <SlidersHorizontal size={15} />
            </button>
            <button type="submit" className="btn btn-primary btn-sm" style={{ flexShrink: 0, padding: '6px 10px' }}>
              <Plus size={14} />
            </button>
          </form>

          {dayEntries.length === 0 ? (
            <div className="empty-state">
              Trang ngày này còn trống. Gõ nhanh phía trên bằng <strong>•</strong> (Việc),{' '}
              <strong>○</strong> (Sự kiện) hoặc <strong>—</strong> (Ghi chú).
            </div>
          ) : (
            <div className="paper-list">
              {dayEntries.map((entry) => {
                const glyph = getBulletGlyph(entry.type, entry.status);
                const glyphColor = getBulletColor(entry.type, entry.status);
                const isMuted =
                  entry.status === 'done' ||
                  entry.status === 'migrated' ||
                  entry.status === 'cancelled';
                const isStrike = entry.status === 'done' || entry.status === 'cancelled';
                const tagMeta = ENTRY_TAGS[entry.tag];
                const metaParts: React.ReactNode[] = [];

                if (entry.startTime) {
                  metaParts.push(
                    <span key="time" className="mono">
                      {entry.startTime}
                      {entry.endTime ? `–${entry.endTime}` : ''}
                    </span>
                  );
                }
                if (tagMeta && entry.tag !== 'personal') {
                  metaParts.push(
                    <span key="tag" className="meta-dot-item">
                      <span className="meta-dot" style={{ background: tagMeta.color }} />
                      {tagMeta.label}
                    </span>
                  );
                }
                if (entry.goalKrId && krTitleMap.get(entry.goalKrId)) {
                  metaParts.push(
                    <span key="kr" style={{ color: 'var(--accent-sage)' }}>
                      KR: {krTitleMap.get(entry.goalKrId)}
                    </span>
                  );
                }
                if (entry.status === 'migrated') {
                  metaParts.push(<span key="mig" style={{ color: 'var(--accent-ochre)' }}>Đã dời &gt;</span>);
                } else if (entry.status === 'cancelled') {
                  metaParts.push(<span key="can">Đã hủy</span>);
                } else if (entry.status === 'open' && entry.migrationCount >= 3) {
                  metaParts.push(
                    <span key="warn" style={{ color: 'var(--accent-terracotta)', fontWeight: 600 }}>
                      Dời {entry.migrationCount} lần
                    </span>
                  );
                }

                const isMenuOpen = openMenuId === entry.id;

                return (
                  <div key={entry.id} className={`paper-entry ${isMuted ? 'is-muted' : ''}`}>
                    <div className="bujo-entry-row">
                      <button
                        type="button"
                        className="bujo-glyph-btn"
                        style={{ color: glyphColor }}
                        title={entry.type === 'note' ? 'Ghi chú' : 'Chạm để đánh dấu hoàn thành'}
                        onClick={async () => {
                          if (entry.type === 'note') {
                            onOpenEntryModal(entry);
                            return;
                          }
                          await toggleEntryDone(entry.id);
                        }}
                      >
                        {glyph}
                      </button>

                      <div
                        style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                        onClick={() => onOpenEntryModal(entry)}
                      >
                        <p className={`bujo-entry-title ${isStrike ? 'strike' : ''}`}>
                          {entry.isMIT && (
                            <span
                              className="mono"
                              style={{ color: 'var(--accent-terracotta)', fontWeight: 700, marginRight: 5 }}
                              title="Top 3 MIT"
                            >
                              ★
                            </span>
                          )}
                          {entry.title}
                        </p>

                        {metaParts.length > 0 && (
                          <div className="bujo-meta-inline">
                            {metaParts.map((part, i) => (
                              <span key={i} className="bujo-meta-seg">
                                {i > 0 && <span className="summary-sep">·</span>}
                                {part}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Consolidated ⋯ Action Menu */}
                      <div className="action-menu-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="mini-action-btn"
                          aria-label="Tùy chọn"
                          aria-expanded={isMenuOpen}
                          onClick={() => setOpenMenuId(isMenuOpen ? null : entry.id)}
                        >
                          <MoreHorizontal size={16} />
                        </button>

                        {isMenuOpen && (
                          <div className="action-popover" role="menu">
                            {entry.status === 'open' && entry.type === 'task' && (
                              <>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="action-popover-item"
                                  onClick={async () => {
                                    setOpenMenuId(null);
                                    const res = await toggleEntryMIT(entry.id);
                                    if (!res.ok && res.reason) onToast(res.reason);
                                  }}
                                >
                                  <Star size={14} fill={entry.isMIT ? 'currentColor' : 'none'} color="var(--accent-terracotta)" />
                                  <span>{entry.isMIT ? 'Bỏ ghim MIT' : 'Ghim Top 3 MIT'}</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="action-popover-item"
                                  onClick={async () => {
                                    setOpenMenuId(null);
                                    await migrateEntryToDate(entry.id, addDaysToKey(selectedDateKey, 1));
                                    onToast('Đã dời (>) sang ngày mai');
                                  }}
                                >
                                  <span className="mono action-glyph">&gt;</span>
                                  <span>Dời sang ngày mai</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="action-popover-item"
                                  onClick={async () => {
                                    setOpenMenuId(null);
                                    await scheduleEntryToFutureLog(entry.id, nextMonthKey);
                                    onToast('Đã chuyển (<) về Future Log');
                                  }}
                                >
                                  <span className="mono action-glyph">&lt;</span>
                                  <span>Đẩy vào Future Log</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="action-popover-item is-danger"
                                  onClick={async () => {
                                    setOpenMenuId(null);
                                    await cancelEntry(entry.id);
                                    onToast('Đã gạch hủy (✕)');
                                  }}
                                >
                                  <span className="mono action-glyph">✕</span>
                                  <span>Hủy bỏ</span>
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              className="action-popover-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                onOpenEntryModal(entry);
                              }}
                            >
                              <PenLine size={14} />
                              <span>Chỉnh sửa chi tiết</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Inline Subtasks */}
                    {entry.subtasks.length > 0 && (
                      <div style={{ paddingLeft: 32, display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                        {entry.subtasks.map((st) => (
                          <label
                            key={st.id}
                            className="row-gap"
                            style={{ fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}
                          >
                            <input
                              type="checkbox"
                              checked={st.done}
                              onChange={() => void toggleEntrySubtask(entry.id, st.id)}
                            />
                            <span style={{ textDecoration: st.done ? 'line-through' : 'none' }}>
                              {st.title}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 5. Daily Habit Check-in (Flat paper-ruled list) */}
        <section>
          <div className="section-heading">
            <h2 className="section-title">Thói quen</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenHabitModal(null)}>
              <Plus size={13} /> Thêm
            </button>
          </div>

          <div className="chip-row" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className={`chip ${timeFilter === 'all' ? 'active' : ''}`}
              onClick={() => setTimeFilter('all')}
            >
              Tất cả
            </button>
            {(Object.entries(TIME_LABELS) as [TimeOfDay, string][]).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`chip ${timeFilter === k ? 'active' : ''}`}
                onClick={() => setTimeFilter(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredHabits.length === 0 ? (
            <div className="empty-state">
              Chưa có thói quen nào ở khung buổi này. Nhấn <strong>+ Thêm</strong> để bắt đầu.
            </div>
          ) : (
            <div className="paper-list">
              {filteredHabits.map((h) => {
                const val = getHabitValue(logLookup, h.id, selectedDateKey);
                const done = isHabitDoneOnValue(h, val);
                const ratio = getHabitRatio(h, val);
                const pal = COLOR_PALETTES[h.color] ?? COLOR_PALETTES.sky;
                const streak = getCurrentStreak(h, logLookup);
                const scheduled = isHabitScheduledOnDate(h, selectedDate);

                return (
                  <div
                    key={h.id}
                    className="paper-habit-row"
                    style={{ opacity: scheduled ? 1 : 0.6 }}
                  >
                    <div className="habit-row-top">
                      <button
                        type="button"
                        className="habit-check-circle"
                        aria-label={`Điểm danh ${h.name}`}
                        style={{
                          background: done ? pal.hex : 'transparent',
                          borderColor: done ? pal.hex : 'var(--border-strong)',
                          color: '#fff',
                        }}
                        onClick={async () => {
                          await setHabitLogValue(h.id, selectedDateKey, done ? 0 : h.target);
                        }}
                      >
                        {done && <Check size={14} strokeWidth={2.8} />}
                      </button>

                      <div
                        style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                        onClick={() => onOpenHabitModal(h)}
                      >
                        <div className="row-gap" style={{ flexWrap: 'wrap', gap: 6 }}>
                          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{h.name}</span>
                          {!scheduled && (
                            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>· Ngày nghỉ</span>
                          )}
                          {streak > 0 && (
                            <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                              🔥 {streak} {getStreakUnit(h)}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {h.type === 'counter'
                            ? `${val}/${h.target} ${h.unit}`
                            : h.subtitle || TIME_LABELS[h.timeOfDay]}
                        </div>
                      </div>

                      {h.type === 'counter' && (
                        <div className="habit-counter-group">
                          <button
                            type="button"
                            className="counter-btn"
                            aria-label="Giảm"
                            onClick={() =>
                              void setHabitLogValue(h.id, selectedDateKey, Math.max(0, val - h.step))
                            }
                          >
                            <Minus size={13} />
                          </button>
                          <span
                            className="mono"
                            style={{ minWidth: 28, textAlign: 'center', fontSize: 12.5, fontWeight: 600 }}
                          >
                            {val}
                          </span>
                          <button
                            type="button"
                            className="counter-btn"
                            aria-label="Tăng"
                            onClick={() => void setHabitLogValue(h.id, selectedDateKey, val + h.step)}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      )}
                    </div>

                    {h.type === 'counter' && (
                      <div className="progress-track" style={{ height: 3, marginTop: 6, marginLeft: 40, width: 'auto' }}>
                        <div
                          className="progress-fill"
                          style={{ width: `${Math.round(ratio * 100)}%`, background: pal.hex }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Right Column (Desktop) / Collapsible Panel (Mobile): Time-blocking Timeline 06:00-23:00 */}
      {showTimeline && (
        <DailyTimeline
          dateKey={selectedDateKey}
          entries={dayEntries}
          onSelectEntry={(entry) => onOpenEntryModal(entry)}
          onQuickAddAtHour={(startTime, endTime) =>
            onOpenEntryModal(null, {
              type: 'task',
              dateKey: selectedDateKey,
              startTime,
              endTime,
            })
          }
        />
      )}
    </div>
  );
}

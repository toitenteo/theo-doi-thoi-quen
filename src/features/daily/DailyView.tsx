import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Minus,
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
import type { EntryType, Habit, JournalEntry, KeyResult } from '../../db/schema';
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
import { DailyTimeline } from './DailyTimeline';

interface DailyViewProps {
  selectedDateKey: string;
  onSelectDateKey: (dateKey: string) => void;
  habits: Habit[];
  logLookup: LogLookup;
  entries: JournalEntry[];
  keyResults: KeyResult[];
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
  onToast: (msg: string) => void;
}

export function DailyView({
  selectedDateKey,
  onSelectDateKey,
  habits,
  logLookup,
  entries,
  keyResults,
  showTimeline,
  onToggleTimeline,
  onOpenEntryModal,
  onOpenHabitModal,
  onToast,
}: DailyViewProps) {
  const [timeFilter, setTimeFilter] = useState<'all' | TimeOfDay>('all');
  const [rapidType, setRapidType] = useState<EntryType>('task');
  const [rapidText, setRapidText] = useState('');
  const [showOverdueList, setShowOverdueList] = useState(false);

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

  return (
    <div className={`daily-grid ${showTimeline ? 'with-timeline' : ''}`}>
      <div className="daily-main-col">
        {/* 1. 7-day Week Strip */}
        <div className="paper-card-subtle">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Tuần trước"
              onClick={() => onSelectDateKey(addDaysToKey(selectedDateKey, -7))}
            >
              <ChevronLeft size={15} />
            </button>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onSelectDateKey(today)}
              >
                Hôm nay
              </button>
              <button
                type="button"
                className={`btn btn-sm ${showTimeline ? 'btn-primary' : ''}`}
                onClick={onToggleTimeline}
                title="Bật hoặc ẩn lịch khung giờ 06:00–23:00"
              >
                <Clock size={13} />
                <span>{showTimeline ? 'Ẩn Timeline' : 'Timeline'}</span>
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              aria-label="Tuần sau"
              onClick={() => onSelectDateKey(addDaysToKey(selectedDateKey, 7))}
            >
              <ChevronRight size={15} />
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
                  <span style={{ fontSize: 10.5, opacity: isSelected ? 0.8 : 0.7 }}>
                    {DAY_SHORT_VI[idx]}
                  </span>
                  <span className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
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
        </div>

        {/* 2. Daily Progress Summary */}
        <div className="daily-summary-card">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="row-between" style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 600 }}>
                Tiến độ thói quen
              </span>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-sage)' }}>
                {doneHabitsCount}/{activeHabits.length} · {dayHabitPct}%
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${dayHabitPct}%` }} />
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 6 }}>
              Việc cần làm trong ngày: <strong className="mono">{dayTaskDone}/{dayTaskTotal}</strong>
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <span className="pill pill-warn mono" style={{ padding: '4px 10px', fontSize: 12 }}>
              <Flame size={13} /> {bestStreak}
            </span>
            <div style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginTop: 4 }}>Chuỗi cao nhất</div>
          </div>
        </div>

        {/* 3. Overdue Deliberate Migration Banner */}
        {overdueEntries.length > 0 && (
          <div className="paper-card" style={{ background: 'var(--bg-amber-soft)', padding: 12 }}>
            <div className="row-between">
              <div className="row-gap" style={{ minWidth: 0 }}>
                <AlertTriangle size={15} color="var(--accent-ochre)" style={{ flexShrink: 0 }} />
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                  Có {overdueEntries.length} việc tồn đọng từ ngày trước cần quyết định Migration
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowOverdueList((v) => !v)}
              >
                {showOverdueList ? 'Thu gọn' : 'Xử lý ngay'}
              </button>
            </div>

            {showOverdueList && (
              <div className="stack-sm" style={{ marginTop: 10 }}>
                {overdueEntries.map((item) => (
                  <div
                    key={item.id}
                    className="row-between"
                    style={{
                      background: 'var(--bg-elevated)',
                      padding: '8px 10px',
                      borderRadius: 9,
                      border: '1px solid var(--border-hairline)',
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{item.title}</div>
                      <div className="row-gap" style={{ marginTop: 2, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          Từ {formatDateDayMonth(item.dateKey!)}
                        </span>
                        {item.migrationCount >= 3 && (
                          <span className="pill pill-terracotta">
                            Đã dời {item.migrationCount} lần — cân nhắc chia nhỏ hoặc hủy
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="row-gap" style={{ flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Dời sang hôm nay (>)"
                        onClick={async () => {
                          await migrateEntryToDate(item.id, today);
                          onToast('Đã dời (>) sang hôm nay');
                        }}
                      >
                        &gt; Hôm nay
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
                        &lt; Future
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

        {/* 4. Rapid Logging (Bullet Journal Daily Log) */}
        <section>
          <div className="section-heading">
            <h2 className="section-title">
              <span className="mono" style={{ color: 'var(--accent-terracotta)' }}>•</span>
              Rapid Log trong ngày
            </h2>
            <span className="pill mono">{dayEntries.length} mục</span>
          </div>

          <form onSubmit={handleRapidSubmit} className="rapid-input-box" style={{ marginBottom: 10 }}>
            <div className="rapid-type-bar">
              <div className="rapid-type-pills">
                {(
                  [
                    ['task', '•', 'Việc'],
                    ['event', '○', 'Sự kiện'],
                    ['note', '—', 'Ghi chú'],
                  ] as const
                ).map(([k, glyph, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={`rapid-type-btn ${rapidType === k ? 'active' : ''}`}
                    onClick={() => setRapidType(k)}
                  >
                    <span className="mono">{glyph}</span> {label}
                  </button>
                ))}
              </div>
              <span style={{ fontSize: 11, color: 'var(--ink-muted)' }} className="mono">
                Gõ nhanh: &quot;. &quot; / &quot;o &quot; / &quot;- &quot;
              </span>
            </div>
            <div className="rapid-input-row">
              <input
                className="input"
                value={rapidText}
                onChange={(e) => setRapidText(e.target.value)}
                placeholder="Ghi nhanh việc cần làm, sự kiện hoặc ghi chú..."
              />
              <button type="submit" className="btn btn-primary" style={{ flexShrink: 0 }}>
                <Plus size={14} /> Thêm
              </button>
              <button
                type="button"
                className="btn"
                title="Thêm chi tiết (Time-block, MIT, Subtasks, OKR)"
                onClick={() => onOpenEntryModal(null, { type: rapidType, dateKey: selectedDateKey })}
                style={{ flexShrink: 0 }}
              >
                <SlidersHorizontal size={14} />
              </button>
            </div>
          </form>

          {dayEntries.length === 0 ? (
            <div className="empty-state">
              Trang sổ ngày này còn trống. Gõ nhanh phía trên bằng ký hiệu <strong>•</strong> (Việc),{' '}
              <strong>○</strong> (Sự kiện) hoặc <strong>—</strong> (Ghi chú).
            </div>
          ) : (
            <div className="bujo-list">
              {dayEntries.map((entry) => {
                const glyph = getBulletGlyph(entry.type, entry.status);
                const glyphColor = getBulletColor(entry.type, entry.status);
                const isMuted =
                  entry.status === 'done' ||
                  entry.status === 'migrated' ||
                  entry.status === 'cancelled';
                const isStrike = entry.status === 'done' || entry.status === 'cancelled';
                const tagMeta = ENTRY_TAGS[entry.tag];

                return (
                  <div key={entry.id} className={`bujo-entry ${isMuted ? 'is-muted' : ''}`}>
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

                        <div className="bujo-entry-meta">
                          {entry.startTime && (
                            <span className="pill mono">
                              <Clock size={10} />
                              {entry.startTime}
                              {entry.endTime ? `–${entry.endTime}` : ''}
                            </span>
                          )}
                          {tagMeta && (
                            <span className="pill" style={{ color: tagMeta.color }}>
                              {tagMeta.label}
                            </span>
                          )}
                          {entry.goalKrId && krTitleMap.get(entry.goalKrId) && (
                            <span className="pill pill-sage">
                              KR: {krTitleMap.get(entry.goalKrId)}
                            </span>
                          )}
                          {entry.status === 'migrated' && (
                            <span className="pill pill-warn">Đã dời &gt;</span>
                          )}
                          {entry.status === 'cancelled' && <span className="pill">Đã hủy</span>}
                          {entry.status === 'open' && entry.migrationCount >= 3 && (
                            <span className="pill pill-terracotta">
                              Dời {entry.migrationCount} lần
                            </span>
                          )}
                        </div>
                      </div>

                      {entry.status === 'open' && entry.type === 'task' && (
                        <div className="bujo-quick-actions">
                          <button
                            type="button"
                            className="mini-action-btn"
                            title="Ghim Top 3 MIT"
                            style={{ color: entry.isMIT ? 'var(--accent-terracotta)' : undefined }}
                            onClick={async () => {
                              const res = await toggleEntryMIT(entry.id);
                              if (!res.ok && res.reason) onToast(res.reason);
                            }}
                          >
                            <Star size={14} fill={entry.isMIT ? 'currentColor' : 'none'} />
                          </button>
                          <button
                            type="button"
                            className="mini-action-btn"
                            title="Dời sang ngày mai (>)"
                            onClick={async () => {
                              await migrateEntryToDate(entry.id, addDaysToKey(selectedDateKey, 1));
                              onToast('Đã dời (>) sang ngày mai');
                            }}
                          >
                            &gt;
                          </button>
                          <button
                            type="button"
                            className="mini-action-btn"
                            title="Đẩy vào Future Log (<)"
                            onClick={async () => {
                              await scheduleEntryToFutureLog(entry.id, nextMonthKey);
                              onToast('Đã chuyển (<) về Future Log');
                            }}
                          >
                            &lt;
                          </button>
                          <button
                            type="button"
                            className="mini-action-btn"
                            title="Hủy gạch ngang (✕)"
                            onClick={async () => {
                              await cancelEntry(entry.id);
                              onToast('Đã gạch hủy (✕)');
                            }}
                          >
                            ✕
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Inline Subtasks */}
                    {entry.subtasks.length > 0 && (
                      <div style={{ paddingLeft: 32, display: 'flex', flexDirection: 'column', gap: 4 }}>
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

        {/* 5. Daily Habit Check-in */}
        <section>
          <div className="section-heading">
            <h2 className="section-title">Thói quen trong ngày</h2>
            <button type="button" className="btn btn-sm" onClick={() => onOpenHabitModal(null)}>
              <Plus size={13} /> Thói quen
            </button>
          </div>

          <div className="chip-row" style={{ marginBottom: 10 }}>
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
              Chưa có thói quen nào ở khung buổi này. Nhấn <strong>+ Thói quen</strong> để bắt đầu.
            </div>
          ) : (
            <div className="stack-sm">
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
                    className="habit-row"
                    style={{ opacity: scheduled ? 1 : 0.65 }}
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
                        {done && <Check size={15} strokeWidth={2.8} />}
                      </button>

                      <div
                        style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                        onClick={() => onOpenHabitModal(h)}
                      >
                        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 13.5, fontWeight: 600 }}>{h.name}</span>
                          {!scheduled && <span className="pill">Ngày nghỉ</span>}
                          {streak > 0 && (
                            <span className="pill mono" style={{ fontSize: 10.5 }}>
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
                            style={{ minWidth: 34, textAlign: 'center', fontSize: 12.5, fontWeight: 600 }}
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
                      <div className="progress-track" style={{ height: 4 }}>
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

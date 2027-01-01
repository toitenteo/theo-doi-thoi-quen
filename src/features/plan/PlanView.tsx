import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Copy,
  Inbox,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { getBulletColor, getBulletGlyph } from '../../components/BulletGlyph';
import {
  cancelEntry,
  migrateEntryToDate,
  scheduleEntryToFutureLog,
  toggleEntryDone,
  upsertReview,
} from '../../db/actions';
import { getDailyOverallPct, type LogLookup } from '../../db/calculations';
import type {
  EntryType,
  GoalObjective,
  Habit,
  HabitLog,
  JournalEntry,
  KeyResult,
  PeriodicReview,
} from '../../db/schema';
import {
  AI_PROVIDER_PRESETS,
  buildReviewPrompt,
  loadAiConfig,
  requestAiReview,
} from '../../utils/aiCoach';
import {
  addDays,
  addDaysToKey,
  addMonthsToMonthKey,
  DAY_SHORT_VI,
  formatDateDayMonth,
  formatDateViShort,
  formatMonthVi,
  getMondayOfWeek,
  getMonthGridDays,
  nowIso,
  parseDateKey,
  toDateKey,
  todayKey,
  toMonthKey,
  toWeekKey,
} from '../../utils/date';
import { GoalsView } from '../goals/GoalsView';

type PlanSubTab = 'weekly' | 'monthly' | 'goals_future' | 'review';

interface PlanViewProps {
  habits: Habit[];
  habitLogs: HabitLog[];
  logLookup: LogLookup;
  entries: JournalEntry[];
  goals: GoalObjective[];
  keyResults: KeyResult[];
  reviews: PeriodicReview[];
  onJumpToDaily: (dateKey: string) => void;
  onOpenSettings: () => void;
  onOpenEntryModal: (
    entry: JournalEntry | null,
    defaults?: {
      type?: EntryType;
      dateKey?: string | null;
      futureMonth?: string | null;
      goalKrId?: string | null;
    }
  ) => void;
  onToast: (msg: string) => void;
}

export function PlanView({
  habits,
  habitLogs,
  logLookup,
  entries,
  goals,
  keyResults,
  reviews,
  onJumpToDaily,
  onOpenSettings,
  onOpenEntryModal,
  onToast,
}: PlanViewProps) {
  const [subTab, setSubTab] = useState<PlanSubTab>('weekly');
  const [anchorDateKey, setAnchorDateKey] = useState(todayKey());
  const [monthKey, setMonthKey] = useState(toMonthKey(new Date()));
  const [selectedCalDay, setSelectedCalDay] = useState(todayKey());
  const [reviewPeriodType, setReviewPeriodType] = useState<'week' | 'month'>('week');

  const today = todayKey();
  const activeEntries = useMemo(() => entries.filter((e) => !e.deletedAt), [entries]);
  const activeHabits = useMemo(() => habits.filter((h) => !h.archived && !h.deletedAt), [habits]);

  // Weekly calculations
  const weekMonday = useMemo(() => getMondayOfWeek(parseDateKey(anchorDateKey)), [anchorDateKey]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekMonday, i)), [weekMonday]);
  const inboxEntries = useMemo(
    () =>
      activeEntries.filter(
        (e) => !e.dateKey && !e.futureMonth && e.status === 'open'
      ),
    [activeEntries]
  );

  // Monthly calculations
  const [calYear, calMonthNum] = monthKey.split('-').map(Number);
  const monthGrid = useMemo(() => getMonthGridDays(calYear, calMonthNum - 1), [calYear, calMonthNum]);

  // Future Log (next 6 months from current month)
  const futureMonths = useMemo(() => {
    const start = toMonthKey(new Date());
    return Array.from({ length: 6 }, (_, i) => addMonthsToMonthKey(start, i + 1));
  }, []);

  // Review state
  const currentReviewKey =
    reviewPeriodType === 'week' ? toWeekKey(today) : toMonthKey(new Date());
  const existingReview = useMemo(
    () => reviews.find((r) => !r.deletedAt && r.id === `${reviewPeriodType}::${currentReviewKey}`),
    [reviews, reviewPeriodType, currentReviewKey]
  );

  const [wins, setWins] = useState('');
  const [lessons, setLessons] = useState('');
  const [nextFocus, setNextFocus] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    setWins(existingReview?.wins ?? '');
    setLessons(existingReview?.lessons ?? '');
    setNextFocus(existingReview?.nextFocus ?? '');
    setAiError(null);
  }, [existingReview, reviewPeriodType, currentReviewKey]);

  const migrationCandidates = useMemo(() => {
    return activeEntries
      .filter(
        (e) =>
          e.type === 'task' &&
          e.status === 'open' &&
          e.dateKey &&
          e.dateKey <= today
      )
      .sort((a, b) => (a.dateKey || '').localeCompare(b.dateKey || ''));
  }, [activeEntries, today]);

  const nextMonthKey = addMonthsToMonthKey(toMonthKey(new Date()), 1);

  return (
    <div className="stack-md">
      {/* Sub-navigation bar: 4 crisp segments merging Plan + Goals */}
      <div className="segment-bar segment-bar-full" role="tablist">
        {(
          [
            ['weekly', 'Tuần'],
            ['monthly', 'Tháng'],
            ['goals_future', 'Mục tiêu & TL'],
            ['review', 'Tổng kết'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={subTab === k}
            className={`segment-btn ${subTab === k ? 'active' : ''}`}
            onClick={() => setSubTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ===================== 1. WEEKLY LOG ===================== */}
      {subTab === 'weekly' && (
        <div className="stack-md">
          <div className="paper-card-subtle row-between">
            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setAnchorDateKey(addDaysToKey(anchorDateKey, -7))}
            >
              <ChevronLeft size={15} />
            </button>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                Tuần {toWeekKey(weekMonday).split('-W')[1]} ·{' '}
                {formatDateDayMonth(toDateKey(weekDays[0]))} – {formatDateDayMonth(toDateKey(weekDays[6]))}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setAnchorDateKey(today)}
                style={{ fontSize: 11.5 }}
              >
                Về tuần này
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setAnchorDateKey(addDaysToKey(anchorDateKey, 7))}
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="weekly-columns">
            {weekDays.map((d, idx) => {
              const key = toDateKey(d);
              const items = activeEntries.filter((e) => e.dateKey === key);
              const pct = getDailyOverallPct(activeHabits, logLookup, key);
              const isToday = key === today;

              return (
                <div
                  key={key}
                  className="paper-card"
                  style={{
                    padding: 12,
                    borderColor: isToday ? 'var(--accent-terracotta)' : undefined,
                  }}
                >
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 4px', fontWeight: 700 }}
                      onClick={() => onJumpToDaily(key)}
                    >
                      <span>{DAY_SHORT_VI[idx]}</span>
                      <span className="mono">{formatDateDayMonth(key)}</span>
                      {isToday && <span className="pill pill-terracotta">Hôm nay</span>}
                    </button>
                    <div className="row-gap">
                      <span className="pill mono" style={{ fontSize: 10.5 }}>
                        Habit {pct}%
                      </span>
                      <button
                        type="button"
                        className="mini-action-btn"
                        title="Thêm mục cho ngày này"
                        onClick={() => onOpenEntryModal(null, { type: 'task', dateKey: key })}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>

                  {items.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '6px 2px' }}>
                      Chưa có mục nào
                    </div>
                  ) : (
                    <div className="stack-sm" style={{ gap: 5 }}>
                      {items.map((item) => (
                        <div key={item.id} className="row-between" style={{ gap: 6 }}>
                          <div className="row-gap" style={{ minWidth: 0, flex: 1 }}>
                            <button
                              type="button"
                              className="mini-action-btn"
                              style={{ color: getBulletColor(item.type, item.status), width: 20, height: 20 }}
                              onClick={() => item.type !== 'note' && void toggleEntryDone(item.id)}
                            >
                              {getBulletGlyph(item.type, item.status)}
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenEntryModal(item)}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                padding: 0,
                                textAlign: 'left',
                                fontSize: 12.5,
                                textDecoration:
                                  item.status === 'done' || item.status === 'cancelled'
                                    ? 'line-through'
                                    : 'none',
                                opacity: item.status === 'done' || item.status === 'migrated' ? 0.6 : 1,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {item.startTime && (
                                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)', marginRight: 5 }}>
                                  {item.startTime}
                                </span>
                              )}
                              {item.title}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Inbox / Unscheduled Backlog */}
          <div className="paper-card">
            <div className="section-heading">
              <h3 className="section-title" style={{ fontSize: 14.5 }}>
                <Inbox size={15} /> Hộp chờ (Inbox chưa ấn định ngày)
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenEntryModal(null, { type: 'task', dateKey: null })}
              >
                <Plus size={13} /> Thêm vào Hộp chờ
              </button>
            </div>
            {inboxEntries.length === 0 ? (
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)' }}>
                Hộp chờ trống — mọi việc đã được phân bổ gọn gàng.
              </p>
            ) : (
              <div className="stack-sm">
                {inboxEntries.map((item) => (
                  <div key={item.id} className="row-between" style={{ padding: '6px 8px', background: 'var(--bg-subtle)', borderRadius: 8 }}>
                    <span
                      style={{ fontSize: 13, cursor: 'pointer', flex: 1 }}
                      onClick={() => onOpenEntryModal(item)}
                    >
                      <span className="mono" style={{ marginRight: 6 }}>•</span>
                      {item.title}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        await migrateEntryToDate(item.id, today);
                        onToast('Đã đưa vào Daily hôm nay');
                      }}
                    >
                      &gt; Hôm nay
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================== 2. MONTHLY LOG ===================== */}
      {subTab === 'monthly' && (
        <div className="stack-md">
          <div className="paper-card">
            <div className="row-between" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={() => setMonthKey(addMonthsToMonthKey(monthKey, -1))}
              >
                <ChevronLeft size={15} />
              </button>
              <h3 className="section-title" style={{ margin: 0 }}>
                <Calendar size={15} /> {formatMonthVi(monthKey)}
              </h3>
              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={() => setMonthKey(addMonthsToMonthKey(monthKey, 1))}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <div className="month-calendar-grid" style={{ marginBottom: 6 }}>
              {DAY_SHORT_VI.map((d) => (
                <div
                  key={d}
                  style={{ textAlign: 'center', fontSize: 11, fontWeight: 600, color: 'var(--ink-muted)' }}
                >
                  {d}
                </div>
              ))}
            </div>

            <div className="month-calendar-grid">
              {monthGrid.map((d, idx) => {
                if (!d) return <div key={`empty_${idx}`} />;
                const key = toDateKey(d);
                const pct = getDailyOverallPct(activeHabits, logLookup, key);
                const dayCount = activeEntries.filter((e) => e.dateKey === key && e.status !== 'cancelled').length;
                const isSelected = key === selectedCalDay;
                const isToday = key === today;

                return (
                  <button
                    key={key}
                    type="button"
                    className={`month-cell ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedCalDay(key)}
                    style={{
                      background:
                        pct >= 80
                          ? 'var(--bg-sage-soft)'
                          : pct >= 40
                            ? 'var(--bg-amber-soft)'
                            : undefined,
                    }}
                  >
                    <div className="row-between" style={{ width: '100%' }}>
                      <span
                        className="mono"
                        style={{
                          fontSize: 12,
                          fontWeight: isToday ? 800 : 600,
                          color: isToday ? 'var(--accent-terracotta)' : undefined,
                        }}
                      >
                        {d.getDate()}
                      </span>
                      {dayCount > 0 && (
                        <span className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                          {dayCount}•
                        </span>
                      )}
                    </div>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                      {pct > 0 ? `${pct}%` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Detail */}
          <div className="paper-card">
            <div className="row-between" style={{ marginBottom: 10 }}>
              <div>
                <h3 className="section-title" style={{ fontSize: 14.5 }}>
                  Chi tiết ngày {formatDateViShort(selectedCalDay)}
                </h3>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  Thói quen đạt {getDailyOverallPct(activeHabits, logLookup, selectedCalDay)}%
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onJumpToDaily(selectedCalDay)}
              >
                Mở ở Daily <ArrowRight size={13} />
              </button>
            </div>

            {(() => {
              const items = activeEntries.filter((e) => e.dateKey === selectedCalDay);
              if (items.length === 0) {
                return (
                  <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                    Không có mục Rapid Log nào trong ngày này.
                  </div>
                );
              }
              return (
                <div className="stack-sm">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="row-between"
                      style={{
                        padding: '7px 10px',
                        background: 'var(--bg-subtle)',
                        borderRadius: 8,
                        cursor: 'pointer',
                      }}
                      onClick={() => onOpenEntryModal(item)}
                    >
                      <span style={{ fontSize: 13 }}>
                        <span
                          className="mono"
                          style={{ color: getBulletColor(item.type, item.status), marginRight: 7, fontWeight: 700 }}
                        >
                          {getBulletGlyph(item.type, item.status)}
                        </span>
                        {item.title}
                      </span>
                      {item.startTime && (
                        <span className="pill mono">{item.startTime}</span>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ===================== 3. GOALS & FUTURE LOG ===================== */}
      {subTab === 'goals_future' && (
        <div className="stack-md">
          <GoalsView
            embedded
            goals={goals}
            keyResults={keyResults}
            habits={habits}
            habitLogs={habitLogs}
            entries={entries}
            onOpenEntryModal={(entry, defaults) => onOpenEntryModal(entry, defaults)}
            onToast={onToast}
          />

          <div className="section-divider" />

          <section className="stack-sm">
            <div className="section-heading" style={{ marginBottom: 2 }}>
              <h2 className="section-title">
                <CalendarRange size={16} color="var(--accent-sage)" />
                Future Log (&lt;) — 6 tháng tới
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Lưu các sự kiện và việc dự kiến trong 6 tháng tới. Khi tới kỳ, chạm <strong>&gt; Hôm nay</strong> để kéo về sổ ngày.
            </p>

            <div className="future-months-grid">
              {futureMonths.map((mKey) => {
                const items = activeEntries.filter(
                  (e) => e.futureMonth === mKey && e.status !== 'cancelled'
                );
                return (
                  <div key={mKey} className="paper-card" style={{ padding: 14 }}>
                    <div className="row-between" style={{ marginBottom: 10 }}>
                      <h3 className="section-title" style={{ fontSize: 14.5 }}>
                        {formatMonthVi(mKey)}
                      </h3>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          onOpenEntryModal(null, { type: 'task', dateKey: null, futureMonth: mKey })
                        }
                      >
                        <Plus size={12} /> Thêm
                      </button>
                    </div>

                    {items.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Chưa có dự kiến</div>
                    ) : (
                      <div className="stack-sm">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            style={{
                              padding: '8px 10px',
                              background: 'var(--bg-subtle)',
                              borderRadius: 8,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                            }}
                          >
                            <div
                              style={{ fontSize: 12.5, fontWeight: 500, cursor: 'pointer' }}
                              onClick={() => onOpenEntryModal(item)}
                            >
                              <span
                                className="mono"
                                style={{ color: 'var(--accent-terracotta)', marginRight: 6 }}
                              >
                                &lt;
                              </span>
                              {item.title}
                            </div>
                            <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={async () => {
                                  await migrateEntryToDate(item.id, today);
                                  onToast('Đã kéo từ Future Log vào Hôm nay');
                                }}
                              >
                                &gt; Hôm nay
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ===================== 4. MIGRATION & REVIEW ===================== */}
      {subTab === 'review' && (
        <div className="stack-md">
          <div className="paper-card">
            <div className="section-heading">
              <h3 className="section-title">
                <RefreshCw size={15} /> Bước 1: Dọn việc tồn đọng (Deliberate Migration)
              </h3>
              <span className="pill mono">{migrationCandidates.length} việc đang mở</span>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Tinh thần Bullet Journal: chỉ giữ lại việc thực sự đáng làm. Nếu việc bị dời quá 3 lần, hãy chia nhỏ
              hoặc mạnh dạn gạch hủy (✕).
            </p>

            {migrationCandidates.length === 0 ? (
              <div className="empty-state">
                Không có việc tồn đọng nào cần xử lý — tâm trí thật nhẹ nhàng!
              </div>
            ) : (
              <div className="stack-sm">
                {migrationCandidates.map((item) => (
                  <div
                    key={item.id}
                    className="row-between"
                    style={{
                      padding: '9px 11px',
                      background: 'var(--bg-subtle)',
                      borderRadius: 9,
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 180 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{item.title}</div>
                      <div className="row-gap" style={{ marginTop: 3, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          Ngày {formatDateViShort(item.dateKey!)}
                        </span>
                        {item.migrationCount >= 3 && (
                          <span className="pill pill-terracotta">
                            Đã dời {item.migrationCount} lần!
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="row-gap">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await migrateEntryToDate(item.id, addDaysToKey(today, 1));
                          onToast('Đã dời (>) sang ngày mai');
                        }}
                      >
                        &gt; Ngày mai
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          await scheduleEntryToFutureLog(item.id, nextMonthKey);
                          onToast('Đã chuyển (<) về Future Log');
                        }}
                      >
                        &lt; {formatMonthVi(nextMonthKey)}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          await cancelEntry(item.id);
                          onToast('Đã hủy bỏ (✕)');
                        }}
                      >
                        ✕ Hủy
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="paper-card">
            <div className="row-between" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
              <h3 className="section-title">Bước 2: Phản tư & Chốt trọng tâm</h3>
              <div className="segment-bar">
                <button
                  type="button"
                  className={`segment-btn ${reviewPeriodType === 'week' ? 'active' : ''}`}
                  onClick={() => setReviewPeriodType('week')}
                >
                  Tuần ({toWeekKey(today)})
                </button>
                <button
                  type="button"
                  className={`segment-btn ${reviewPeriodType === 'month' ? 'active' : ''}`}
                  onClick={() => setReviewPeriodType('month')}
                >
                  Tháng ({toMonthKey(new Date())})
                </button>
              </div>
            </div>

            <div className="stack-md">
              <div>
                <label className="field-label" htmlFor="rev-wins">
                  1. Điều làm tốt nhất kỳ này
                </label>
                <textarea
                  id="rev-wins"
                  className="textarea"
                  value={wins}
                  onChange={(e) => setWins(e.target.value)}
                  placeholder="Ghi lại 1–3 thành quả hoặc thói quen giữ vững..."
                />
              </div>
              <div>
                <label className="field-label" htmlFor="rev-lessons">
                  2. Điểm vướng mắc / Bài học rút ra
                </label>
                <textarea
                  id="rev-lessons"
                  className="textarea"
                  value={lessons}
                  onChange={(e) => setLessons(e.target.value)}
                  placeholder="Điều gì khiến bạn mất tập trung hoặc phải dời việc nhiều lần?"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="rev-next">
                  3. Trọng tâm số 1 cho kỳ tới
                </label>
                <textarea
                  id="rev-next"
                  className="textarea"
                  value={nextFocus}
                  onChange={(e) => setNextFocus(e.target.value)}
                  placeholder="Một điều duy nhất nếu hoàn thành sẽ tạo bước tiến lớn..."
                />
              </div>
              <div className="row-between">
                <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  Lưu vào shard <span className="mono">plans/reviews-{currentReviewKey.slice(0, 4)}.json</span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    await upsertReview({
                      periodType: reviewPeriodType,
                      periodKey: currentReviewKey,
                      wins,
                      lessons,
                      nextFocus,
                    });
                    onToast('Đã lưu bản tổng kết định kỳ');
                  }}
                >
                  <Save size={14} /> Lưu tổng kết
                </button>
              </div>
            </div>
          </div>

          {/* Bước 3: AI Nhận xét định kỳ */}
          {(() => {
            const aiCfg = loadAiConfig();
            const promptText = buildReviewPrompt({
              periodType: reviewPeriodType,
              periodKey: currentReviewKey,
              referenceDateKey: today,
              habits,
              habitLogs,
              logLookup,
              entries,
              goals,
              keyResults,
              wins,
              lessons,
              nextFocus,
            });

            const handleRunAiReview = async () => {
              if (!aiCfg) {
                onToast('Vui lòng nhập API Key (DeepSeek / OpenAI / Gemini...) ở tab Cài đặt');
                onOpenSettings();
                return;
              }
              setAiLoading(true);
              setAiError(null);
              try {
                const feedback = await requestAiReview(aiCfg, promptText);
                await upsertReview({
                  periodType: reviewPeriodType,
                  periodKey: currentReviewKey,
                  wins,
                  lessons,
                  nextFocus,
                  aiFeedback: feedback,
                  aiFeedbackAt: nowIso(),
                });
                onToast('AI đã hoàn tất nhận xét và lưu vào tổng kết');
              } catch (err) {
                const msg = err instanceof Error ? err.message : 'Không thể gọi AI nhận xét';
                setAiError(msg);
              } finally {
                setAiLoading(false);
              }
            };

            const handleCopyPrompt = async () => {
              try {
                await navigator.clipboard.writeText(promptText);
                onToast('Đã copy prompt tổng kết kỳ này');
              } catch {
                onToast('Trình duyệt không cho phép copy tự động');
              }
            };

            return (
              <div className="paper-card stack-sm">
                <div className="row-between" style={{ flexWrap: 'wrap' }}>
                  <h3 className="section-title">
                    <Sparkles size={15} color="var(--accent-terracotta)" /> Bước 3: AI Nhận xét &amp; Gợi ý
                  </h3>
                  {aiCfg ? (
                    <span className="pill mono">
                      {AI_PROVIDER_PRESETS[aiCfg.provider].label} · {aiCfg.model}
                    </span>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
                      Cấu hình API Key
                    </button>
                  )}
                </div>

                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  AI sẽ đọc số liệu thói quen, việc hoàn thành / bị dời nhiều lần, tiến độ OKR và 3 dòng phản tư phía
                  trên để đưa ra nhận xét gọn gàng cho kỳ này.
                </p>

                <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={aiLoading}
                    onClick={() => void handleRunAiReview()}
                  >
                    <Sparkles size={14} />
                    {aiLoading
                      ? 'Đang phân tích dữ liệu...'
                      : existingReview?.aiFeedback
                        ? 'Nhờ AI nhận xét lại'
                        : 'Nhờ AI nhận xét kỳ này'}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => void handleCopyPrompt()}>
                    <Copy size={13} /> Copy Prompt
                  </button>
                </div>

                {aiError && (
                  <div
                    className="paper-card-subtle"
                    style={{
                      padding: '8px 10px',
                      fontSize: 12,
                      color: 'var(--accent-danger)',
                      background: 'var(--bg-accent-soft)',
                    }}
                  >
                    {aiError}
                  </div>
                )}

                {existingReview?.aiFeedback && (
                  <div
                    className="paper-card-subtle"
                    style={{
                      padding: 14,
                      fontSize: 13,
                      lineHeight: 1.65,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {existingReview.aiFeedback}
                    {existingReview.aiFeedbackAt && (
                      <div
                        className="mono"
                        style={{ marginTop: 10, fontSize: 11, color: 'var(--ink-muted)' }}
                      >
                        Cập nhật lúc {new Date(existingReview.aiFeedbackAt).toLocaleString('vi-VN')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Plus, SlidersHorizontal } from 'lucide-react';
import {
  calcPeriodCompletionPct,
  getCurrentStreak,
  getDailyOverallPct,
  getHabitRawRatio,
  getHabitValue,
  getLongestStreak,
  getShadeForRatio,
  getStreakUnit,
  type LogLookup,
} from '../../db/calculations';
import type { GoalObjective, Habit, KeyResult } from '../../db/schema';
import { COLOR_PALETTES } from '../../utils/constants';
import {
  addDays,
  DAY_SHORT_VI,
  formatDateDayMonth,
  formatDateViShort,
  formatMonthVi,
  getMondayOfWeek,
  getMonthDateRange,
  getMonthGridDays,
  toDateKey,
  todayKey,
  toMonthKey,
} from '../../utils/date';

type ReportPeriod = 'week' | 'month' | 'year';

interface HabitsViewProps {
  habits: Habit[];
  logLookup: LogLookup;
  goals: GoalObjective[];
  keyResults: KeyResult[];
  isDark: boolean;
  onOpenHabitModal: (habit: Habit | null) => void;
}

export function HabitsView({
  habits,
  logLookup,
  goals,
  keyResults,
  isDark,
  onOpenHabitModal,
}: HabitsViewProps) {
  const [period, setPeriod] = useState<ReportPeriod>('month');
  const [anchorDate, setAnchorDate] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  });
  const [sortByPct, setSortByPct] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [goalFilter, setGoalFilter] = useState('all');
  const [showTrend, setShowTrend] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const today = new Date();
  const todayStr = todayKey();

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.deletedAt && !h.archived),
    [habits]
  );

  // Map krId -> goalId so we can filter habits by linked Goal
  const krToGoal = useMemo(() => {
    const m = new Map<string, string>();
    for (const kr of keyResults) {
      if (!kr.deletedAt) {
        m.set(kr.id, kr.goalId);
      }
    }
    return m;
  }, [keyResults]);

  const habitLinkedGoal = (h: Habit): string | null => {
    if (h.goalKrId && krToGoal.has(h.goalKrId)) return krToGoal.get(h.goalKrId)!;
    const kr = keyResults.find((k) => !k.deletedAt && k.linkedHabitId === h.id);
    return kr?.goalId ?? null;
  };

  // Compute period boundaries
  const { startDate, endDate, periodLabel } = useMemo(() => {
    if (period === 'week') {
      const mon = getMondayOfWeek(anchorDate);
      const sun = addDays(mon, 6);
      return {
        startDate: mon,
        endDate: sun,
        periodLabel: `${formatDateDayMonth(toDateKey(mon))} – ${formatDateDayMonth(toDateKey(sun))}/${sun.getFullYear()}`,
      };
    }
    if (period === 'month') {
      const { start, end } = getMonthDateRange(anchorDate.getFullYear(), anchorDate.getMonth());
      return {
        startDate: start,
        endDate: end,
        periodLabel: formatMonthVi(toMonthKey(anchorDate)),
      };
    }
    const y = anchorDate.getFullYear();
    return {
      startDate: new Date(y, 0, 1),
      endDate: new Date(y, 11, 31),
      periodLabel: `Năm ${y}`,
    };
  }, [period, anchorDate]);

  const navigatePeriod = (dir: -1 | 1) => {
    setAnchorDate((prev) => {
      if (period === 'week') return addDays(prev, dir * 7);
      if (period === 'month') return new Date(prev.getFullYear(), prev.getMonth() + dir, 1);
      return new Date(prev.getFullYear() + dir, 0, 1);
    });
  };

  const visibleHabits = useMemo(() => {
    const base = habits.filter((h) => !h.deletedAt && (showArchived ? true : !h.archived));
    const filtered =
      goalFilter === 'all' ? base : base.filter((h) => habitLinkedGoal(h) === goalFilter);
    const withPct = filtered.map((h) => ({
      habit: h,
      pct: calcPeriodCompletionPct(h, logLookup, startDate, endDate),
      streak: getCurrentStreak(h, logLookup),
      bestStreak: getLongestStreak(h, logLookup),
    }));
    if (sortByPct) {
      withPct.sort((a, b) => b.pct - a.pct);
    } else {
      withPct.sort((a, b) => a.habit.sortOrder - b.habit.sortOrder);
    }
    return withPct;
  }, [habits, showArchived, goalFilter, logLookup, startDate, endDate, sortByPct, keyResults]);

  // 4 KPIs in slim strip
  const todayOverall = getDailyOverallPct(activeHabits, logLookup, todayStr);
  const longestAll = activeHabits.reduce((m, h) => Math.max(m, getLongestStreak(h, logLookup)), 0);
  const avgPeriodPct =
    visibleHabits.length > 0
      ? Math.round(visibleHabits.reduce((s, x) => s + x.pct, 0) / visibleHabits.length)
      : 0;

  // 14-day Trend Data
  const trend14 = useMemo(() => {
    const list: { dateKey: string; label: string; pct: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = addDays(today, -i);
      const key = toDateKey(d);
      list.push({
        dateKey: key,
        label: `${d.getDate()}/${d.getMonth() + 1}`,
        pct: getDailyOverallPct(activeHabits, logLookup, key),
      });
    }
    return list;
  }, [activeHabits, logLookup, todayStr]);

  const frequencyBadge = (h: Habit): string => {
    if (h.frequency?.type === 'weekly_count') return `${h.frequency.daysPerWeek ?? 3} ngày/tuần`;
    if (h.frequency?.type === 'specific_days') {
      const days = (h.frequency.weekdays ?? []).map((i) => DAY_SHORT_VI[i - 1]).join('·');
      return days || 'Cố định';
    }
    return 'Hằng ngày';
  };

  const hasActiveFilter = goalFilter !== 'all' || showArchived || !sortByPct;

  return (
    <div className="stack-md">
      {/* 1. Slim 1-row Stat Strip */}
      <div className="stat-strip">
        <div className="stat-strip-item">
          <span className="stat-strip-val mono" style={{ color: 'var(--accent-sage)' }}>{todayOverall}%</span>
          <span className="stat-strip-lbl">Hôm nay</span>
        </div>
        <div className="stat-strip-item">
          <span className="stat-strip-val mono">{avgPeriodPct}%</span>
          <span className="stat-strip-lbl">TB kỳ</span>
        </div>
        <div className="stat-strip-item">
          <span className="stat-strip-val mono" style={{ color: 'var(--accent-ochre)' }}>{longestAll}</span>
          <span className="stat-strip-lbl">Kỷ lục</span>
        </div>
        <div className="stat-strip-item">
          <span className="stat-strip-val mono">{activeHabits.length}</span>
          <span className="stat-strip-lbl">Đang bật</span>
        </div>
      </div>

      {/* 2. Period Controls + Collapsible Filter Toggle */}
      <div className="stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="segment-bar">
            {(
              [
                ['week', 'Tuần'],
                ['month', 'Tháng'],
                ['year', 'Năm'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`segment-btn ${period === k ? 'active' : ''}`}
                onClick={() => setPeriod(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="row-gap" style={{ gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${showFilters || hasActiveFilter ? 'btn-primary' : ''}`}
              onClick={() => setShowFilters((v) => !v)}
            >
              <SlidersHorizontal size={13} />
              <span>Lọc</span>
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenHabitModal(null)}>
              <Plus size={13} /> Mới
            </button>
          </div>
        </div>

        <div className="row-between">
          <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => navigatePeriod(-1)} aria-label="Kỳ trước">
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm mono"
            style={{ fontWeight: 700 }}
            onClick={() => setAnchorDate(new Date(today.getFullYear(), today.getMonth(), today.getDate()))}
          >
            {periodLabel}
          </button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => navigatePeriod(1)} aria-label="Kỳ sau">
            <ChevronRight size={15} />
          </button>
        </div>

        {showFilters && (
          <div className="paper-card-subtle row-gap" style={{ flexWrap: 'wrap', padding: '10px 12px' }}>
            <button type="button" className="btn btn-sm" onClick={() => setSortByPct((v) => !v)}>
              <ArrowUpDown size={13} /> {sortByPct ? 'Xếp theo % cao' : 'Thứ tự mặc định'}
            </button>

            <select
              className="select"
              style={{ width: 'auto', maxWidth: '100%', minWidth: 0, padding: '5px 8px', fontSize: 12 }}
              value={goalFilter}
              onChange={(e) => setGoalFilter(e.target.value)}
            >
              <option value="all">Tất cả Mục tiêu</option>
              {goals
                .filter((g) => !g.deletedAt)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    Goal: {g.title}
                  </option>
                ))}
            </select>

            <label className="row-gap" style={{ fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              Hiện đã lưu trữ
            </label>
          </div>
        )}
      </div>

      {/* 3. Heatmap Cards (immediately visible on tab open!) */}
      {visibleHabits.length === 0 ? (
        <div className="empty-state">Không có thói quen nào khớp bộ lọc hiện tại.</div>
      ) : (
        <div className="stack-sm">
          {visibleHabits.map(({ habit, pct, streak, bestStreak }) => {
            const pal = COLOR_PALETTES[habit.color] ?? COLOR_PALETTES.sky;
            return (
              <div key={habit.id} className="paper-card" style={{ padding: '12px 14px' }}>
                <div
                  className="row-between"
                  style={{ marginBottom: 10, cursor: 'pointer' }}
                  onClick={() => onOpenHabitModal(habit)}
                >
                  <div className="row-gap" style={{ minWidth: 0 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: pal.hex,
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                        {habit.name}{' '}
                        {habit.archived && (
                          <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--ink-muted)' }}>
                            (Đã lưu trữ)
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {habit.subtitle || `${habit.target} ${habit.unit}`} · {frequencyBadge(habit)}
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="mono" style={{ fontSize: 15.5, fontWeight: 700, color: pal.hex }}>
                      {pct}%
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      🔥 {streak} · Max {bestStreak} {getStreakUnit(habit)}
                    </div>
                  </div>
                </div>

                {period === 'year' && (
                  <YearHeatmap habit={habit} year={anchorDate.getFullYear()} lookup={logLookup} isDark={isDark} />
                )}
                {period === 'month' && (
                  <MonthHeatmap
                    habit={habit}
                    year={anchorDate.getFullYear()}
                    monthIndex0={anchorDate.getMonth()}
                    lookup={logLookup}
                    isDark={isDark}
                  />
                )}
                {period === 'week' && (
                  <WeekHeatmap habit={habit} monday={startDate} lookup={logLookup} isDark={isDark} />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 4. Collapsible 14-day SVG Trend Chart (collapsed by default) */}
      <section className="paper-card-subtle" style={{ padding: '10px 14px' }}>
        <button
          type="button"
          className="collapsible-header-btn"
          aria-expanded={showTrend}
          onClick={() => setShowTrend((v) => !v)}
        >
          <span className="section-title" style={{ fontSize: 13.5 }}>
            Xu hướng 14 ngày gần nhất
          </span>
          {showTrend ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showTrend && (
          <svg viewBox="0 0 560 120" style={{ width: '100%', height: 120, display: 'block', marginTop: 10 }}>
            {[0, 50, 100].map((v) => {
              const y = 96 - (v / 100) * 80;
              return (
                <g key={v}>
                  <line
                    x1="28"
                    x2="552"
                    y1={y}
                    y2={y}
                    stroke="var(--border-hairline)"
                    strokeDasharray="3 3"
                  />
                  <text x="2" y={y + 3} fontSize="9" fill="var(--ink-muted)" fontFamily="var(--font-mono)">
                    {v}%
                  </text>
                </g>
              );
            })}
            {(() => {
              const pts = trend14.map((d, i) => {
                const x = 36 + (i / 13) * 510;
                const y = 96 - (d.pct / 100) * 80;
                return { ...d, x, y };
              });
              const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
              const area = `M ${pts[0].x},96 L ${pts.map((p) => `${p.x},${p.y}`).join(' L ')} L ${pts[pts.length - 1].x},96 Z`;
              return (
                <>
                  <path d={area} fill="var(--accent-sage)" fillOpacity="0.14" />
                  <polyline
                    fill="none"
                    stroke="var(--accent-sage)"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={polyline}
                  />
                  {pts.map((p, idx) => (
                    <g key={p.dateKey}>
                      <circle cx={p.x} cy={p.y} r="3.2" fill="var(--accent-sage)">
                        <title>{`${formatDateViShort(p.dateKey)}: ${p.pct}%`}</title>
                      </circle>
                      {idx % 2 === 1 && (
                        <text
                          x={p.x}
                          y="113"
                          textAnchor="middle"
                          fontSize="9"
                          fill="var(--ink-muted)"
                          fontFamily="var(--font-mono)"
                        >
                          {p.label}
                        </text>
                      )}
                    </g>
                  ))}
                </>
              );
            })()}
          </svg>
        )}
      </section>
    </div>
  );
}

function YearHeatmap({
  habit,
  year,
  lookup,
  isDark,
}: {
  habit: Habit;
  year: number;
  lookup: LogLookup;
  isDark: boolean;
}) {
  const cells = useMemo(() => {
    const first = new Date(year, 0, 1);
    const startMon = getMondayOfWeek(first);
    const end = new Date(year, 11, 31);
    const arr: { key: string; inYear: boolean; value: number; bg: string }[] = [];
    let cursor = new Date(startMon.getTime());
    while (cursor <= end || arr.length % 7 !== 0) {
      const inYear = cursor.getFullYear() === year;
      const key = toDateKey(cursor);
      const val = inYear ? getHabitValue(lookup, habit.id, key) : 0;
      const ratio = inYear ? getHabitRawRatio(habit, val) : 0;
      arr.push({
        key,
        inYear,
        value: val,
        bg: inYear ? getShadeForRatio(habit.color, ratio, isDark) : 'transparent',
      });
      cursor = addDays(cursor, 1);
    }
    return arr;
  }, [habit, year, lookup, isDark]);

  return (
    <div className="year-heatmap-grid">
      {cells.map((c, idx) => (
        <div
          key={`${c.key}_${idx}`}
          className="year-heatmap-cell"
          style={{ background: c.bg, pointerEvents: c.inYear ? 'auto' : 'none' }}
          title={
            c.inYear
              ? `${formatDateViShort(c.key)} — ${c.value}/${habit.target} ${habit.unit}`
              : undefined
          }
        />
      ))}
    </div>
  );
}

function MonthHeatmap({
  habit,
  year,
  monthIndex0,
  lookup,
  isDark,
}: {
  habit: Habit;
  year: number;
  monthIndex0: number;
  lookup: LogLookup;
  isDark: boolean;
}) {
  const days = useMemo(() => getMonthGridDays(year, monthIndex0), [year, monthIndex0]);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 5 }}>
      {DAY_SHORT_VI.map((d) => (
        <div key={d} style={{ textAlign: 'center', fontSize: 10.5, color: 'var(--ink-muted)' }}>
          {d}
        </div>
      ))}
      {days.map((d, idx) => {
        if (!d) return <div key={`m_${idx}`} />;
        const key = toDateKey(d);
        const val = getHabitValue(lookup, habit.id, key);
        const ratio = getHabitRawRatio(habit, val);
        const bg = getShadeForRatio(habit.color, ratio, isDark);
        return (
          <div
            key={key}
            title={`${formatDateViShort(key)} — ${val}/${habit.target} ${habit.unit}`}
            style={{
              height: 30,
              borderRadius: 7,
              background: bg,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 11.5,
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              color: ratio >= 1 ? '#ffffff' : 'var(--ink-secondary)',
            }}
          >
            {d.getDate()}
          </div>
        );
      })}
    </div>
  );
}

function WeekHeatmap({
  habit,
  monday,
  lookup,
  isDark,
}: {
  habit: Habit;
  monday: Date;
  lookup: LogLookup;
  isDark: boolean;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
      {days.map((d, idx) => {
        const key = toDateKey(d);
        const val = getHabitValue(lookup, habit.id, key);
        const ratio = getHabitRawRatio(habit, val);
        const bg = getShadeForRatio(habit.color, ratio, isDark);
        return (
          <div
            key={key}
            style={{
              padding: '8px 4px',
              borderRadius: 9,
              background: bg,
              textAlign: 'center',
              color: ratio >= 1 ? '#ffffff' : 'var(--ink-primary)',
            }}
          >
            <div style={{ fontSize: 10.5, opacity: 0.8 }}>{DAY_SHORT_VI[idx]}</div>
            <div className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
              {val}/{habit.target}
            </div>
          </div>
        );
      })}
    </div>
  );
}

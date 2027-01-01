import { useMemo, useState } from 'react';
import { Minus, Plus, Target, Trash2, X } from 'lucide-react';
import {
  softDeleteGoal,
  softDeleteKeyResult,
  upsertGoal,
  upsertKeyResult,
} from '../../db/actions';
import { computeGoalProgressPct, computeKeyResultProgress } from '../../db/calculations';
import type {
  EntryType,
  GoalObjective,
  GoalPeriodType,
  Habit,
  HabitLog,
  JournalEntry,
  KeyResult,
  KeyResultMetricType,
} from '../../db/schema';
import { GOAL_AREAS } from '../../utils/constants';
import { todayKey } from '../../utils/date';

interface GoalsViewProps {
  goals: GoalObjective[];
  keyResults: KeyResult[];
  habits: Habit[];
  habitLogs: HabitLog[];
  entries: JournalEntry[];
  embedded?: boolean;
  onOpenEntryModal: (
    entry: JournalEntry | null,
    defaults?: { type?: EntryType; dateKey?: string | null; goalKrId?: string | null }
  ) => void;
  onToast: (msg: string) => void;
}

export function GoalsView({
  goals,
  keyResults,
  habits,
  habitLogs,
  entries,
  embedded = false,
  onOpenEntryModal,
  onToast,
}: GoalsViewProps) {
  const [areaFilter, setAreaFilter] = useState<string>('all');
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [editingGoal, setEditingGoal] = useState<GoalObjective | null>(null);

  const [goalTitle, setGoalTitle] = useState('');
  const [goalDesc, setGoalDesc] = useState('');
  const [goalArea, setGoalArea] = useState('personal');
  const [goalPeriodType, setGoalPeriodType] = useState<GoalPeriodType>('year');
  const [goalPeriodKey, setGoalPeriodKey] = useState(String(new Date().getFullYear()));

  // KR Modal state
  const [krModalGoalId, setKrModalGoalId] = useState<string | null>(null);
  const [krTitle, setKrTitle] = useState('');
  const [krMetric, setKrMetric] = useState<KeyResultMetricType>('habit_sum');
  const [krTarget, setKrTarget] = useState(100);
  const [krUnit, setKrUnit] = useState('lần');
  const [krHabitId, setKrHabitId] = useState('');

  const activeGoals = useMemo(
    () =>
      goals
        .filter((g) => !g.deletedAt && (areaFilter === 'all' || g.area === areaFilter))
        .sort((a, b) => b.periodKey.localeCompare(a.periodKey)),
    [goals, areaFilter]
  );

  const activeHabits = useMemo(() => habits.filter((h) => !h.deletedAt && !h.archived), [habits]);
  const habitNameMap = useMemo(() => new Map(activeHabits.map((h) => [h.id, h.name])), [activeHabits]);

  const openCreateGoal = () => {
    setEditingGoal(null);
    setGoalTitle('');
    setGoalDesc('');
    setGoalArea('career');
    setGoalPeriodType('year');
    setGoalPeriodKey(String(new Date().getFullYear()));
    setShowGoalModal(true);
  };

  const openEditGoal = (g: GoalObjective) => {
    setEditingGoal(g);
    setGoalTitle(g.title);
    setGoalDesc(g.description);
    setGoalArea(g.area);
    setGoalPeriodType(g.periodType);
    setGoalPeriodKey(g.periodKey);
    setShowGoalModal(true);
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim()) return;
    await upsertGoal({
      id: editingGoal?.id,
      title: goalTitle,
      description: goalDesc,
      area: goalArea,
      periodType: goalPeriodType,
      periodKey: goalPeriodKey.trim() || String(new Date().getFullYear()),
      status: editingGoal?.status ?? 'active',
    });
    setShowGoalModal(false);
    onToast(editingGoal ? 'Đã cập nhật Mục tiêu' : 'Đã tạo Mục tiêu mới');
  };

  const openCreateKr = (goalId: string) => {
    setKrModalGoalId(goalId);
    setKrTitle('');
    setKrMetric(activeHabits.length > 0 ? 'habit_sum' : 'tasks');
    setKrTarget(100);
    setKrUnit('mốc');
    setKrHabitId(activeHabits[0]?.id ?? '');
  };

  const handleSaveKr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!krModalGoalId || !krTitle.trim()) return;
    await upsertKeyResult({
      goalId: krModalGoalId,
      title: krTitle,
      metricType: krMetric,
      targetValue: Math.max(1, krTarget),
      currentValue: 0,
      unit: krUnit || 'mục',
      linkedHabitId: krMetric === 'habit_sum' || krMetric === 'habit_days' ? krHabitId || null : null,
    });
    setKrModalGoalId(null);
    onToast('Đã thêm Key Result mới');
  };

  return (
    <div className="stack-sm">
      {embedded && (
        <div className="section-heading" style={{ marginBottom: 4 }}>
          <h2 className="section-title">
            <Target size={16} color="var(--accent-terracotta)" />
            Mục tiêu &amp; OKR
          </h2>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreateGoal}>
            <Plus size={13} /> Mục tiêu
          </button>
        </div>
      )}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="chip-row" style={{ flex: '1 1 200px' }}>
          <button
            type="button"
            className={`chip ${areaFilter === 'all' ? 'active' : ''}`}
            onClick={() => setAreaFilter('all')}
          >
            Tất cả
          </button>
          {Object.entries(GOAL_AREAS).map(([k, v]) => (
            <button
              key={k}
              type="button"
              className={`chip ${areaFilter === k ? 'active' : ''}`}
              onClick={() => setAreaFilter(k)}
            >
              {v.label}
            </button>
          ))}
        </div>

        {!embedded && (
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreateGoal}>
            <Plus size={14} /> Thêm Mục tiêu
          </button>
        )}
      </div>

      {activeGoals.length === 0 ? (
        <div className="empty-state">
          Chưa có Mục tiêu nào. Tạo 1 Objective năm/quý và liên kết Key Results xuống Thói quen hoặc Công việc.
        </div>
      ) : (
        <div className="stack-sm">
          {activeGoals.map((goal) => {
            const areaMeta = GOAL_AREAS[goal.area] ?? GOAL_AREAS.personal;
            const krs = keyResults.filter((kr) => !kr.deletedAt && kr.goalId === goal.id);
            const pct = computeGoalProgressPct(goal, keyResults, habits, habitLogs, entries);

            return (
              <div key={goal.id} className="goal-card">
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => openEditGoal(goal)}>
                    <div className="bujo-meta-inline" style={{ marginBottom: 3 }}>
                      <span className="meta-dot-item" style={{ color: areaMeta.color, fontWeight: 600 }}>
                        <span className="meta-dot" style={{ background: areaMeta.color }} />
                        {areaMeta.label}
                      </span>
                      <span className="summary-sep">·</span>
                      <span className="mono">{goal.periodKey}</span>
                    </div>
                    <h3 className="section-title" style={{ fontSize: 15.5 }}>
                      {goal.title}
                    </h3>
                    {goal.description && (
                      <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {goal.description}
                      </p>
                    )}
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent-sage)' }}>
                      {pct}%
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginTop: 4 }}
                      onClick={() => openCreateKr(goal.id)}
                    >
                      <Plus size={12} /> Thêm KR
                    </button>
                  </div>
                </div>

                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${pct}%`, background: areaMeta.color }} />
                </div>

                {krs.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    Chưa có Key Result — thêm KR để tự động đo tiến độ từ Habit hoặc Task.
                  </div>
                ) : (
                  <div className="stack-sm">
                    {krs.map((kr) => {
                      const prog = computeKeyResultProgress(kr, goal, habits, habitLogs, entries);
                      return (
                        <div key={kr.id} className="kr-row">
                          <div className="row-between" style={{ gap: 8 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 600 }}>{kr.title}</div>
                              <div className="row-gap" style={{ marginTop: 3, flexWrap: 'wrap' }}>
                                <span className="pill mono">{prog.detailLabel}</span>
                                {(kr.metricType === 'habit_sum' || kr.metricType === 'habit_days') &&
                                  kr.linkedHabitId && (
                                    <span className="pill pill-sage">
                                      Tự động từ Habit: {habitNameMap.get(kr.linkedHabitId) || 'Đã lưu trữ'}
                                    </span>
                                  )}
                                {kr.metricType === 'tasks' && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{ padding: '2px 7px', fontSize: 11 }}
                                    onClick={() =>
                                      onOpenEntryModal(null, {
                                        type: 'task',
                                        dateKey: todayKey(),
                                        goalKrId: kr.id,
                                      })
                                    }
                                  >
                                    <Plus size={11} /> Thêm việc gắn KR này
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="row-gap" style={{ flexShrink: 0 }}>
                              {kr.metricType === 'manual' && (
                                <div className="habit-counter-group">
                                  <button
                                    type="button"
                                    className="counter-btn"
                                    onClick={() =>
                                      void upsertKeyResult({
                                        ...kr,
                                        currentValue: Math.max(0, kr.currentValue - 1),
                                      })
                                    }
                                  >
                                    <Minus size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    className="counter-btn"
                                    onClick={() =>
                                      void upsertKeyResult({
                                        ...kr,
                                        currentValue: kr.currentValue + 1,
                                      })
                                    }
                                  >
                                    <Plus size={12} />
                                  </button>
                                </div>
                              )}
                              <span className="mono" style={{ fontSize: 13, fontWeight: 700, minWidth: 38, textAlign: 'right' }}>
                                {prog.pct}%
                              </span>
                              <button
                                type="button"
                                className="mini-action-btn"
                                title="Xóa KR"
                                onClick={async () => {
                                  await softDeleteKeyResult(kr.id);
                                  onToast('Đã xóa Key Result');
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>

                          <div className="progress-track" style={{ height: 5 }}>
                            <div
                              className="progress-fill"
                              style={{ width: `${prog.pct}%`, background: areaMeta.color }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Objective Modal */}
      {showGoalModal && (
        <div className="modal-backdrop" onClick={() => setShowGoalModal(false)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <h2 className="modal-title">{editingGoal ? 'Chỉnh sửa Mục tiêu' : 'Tạo Mục tiêu (Objective)'}</h2>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setShowGoalModal(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveGoal} className="stack-md">
              <div>
                <label className="field-label" htmlFor="g-title">Tên Mục tiêu</label>
                <input
                  id="g-title"
                  className="input"
                  required
                  autoFocus
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  placeholder="Ví dụ: Xây dựng nền tảng sức khỏe 2027"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="g-desc">Lý do / Mô tả ngắn</label>
                <textarea
                  id="g-desc"
                  className="textarea"
                  value={goalDesc}
                  onChange={(e) => setGoalDesc(e.target.value)}
                  placeholder="Mục tiêu này mang lại ý nghĩa gì?"
                />
              </div>
              <div className="form-grid-2">
                <div>
                  <label className="field-label" htmlFor="g-area">Lĩnh vực</label>
                  <select id="g-area" className="select" value={goalArea} onChange={(e) => setGoalArea(e.target.value)}>
                    {Object.entries(GOAL_AREAS).map(([k, v]) => (
                      <option key={k} value={k}>{v.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="g-period">Chu kỳ (Năm / Quý)</label>
                  <input
                    id="g-period"
                    className="input mono"
                    value={goalPeriodKey}
                    onChange={(e) => {
                      setGoalPeriodKey(e.target.value);
                      setGoalPeriodType(e.target.value.includes('Q') ? 'quarter' : 'year');
                    }}
                    placeholder="2027 hoặc 2027-Q1"
                  />
                </div>
              </div>
              <div className="row-between">
                {editingGoal ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={async () => {
                      await softDeleteGoal(editingGoal.id);
                      setShowGoalModal(false);
                      onToast('Đã xóa Mục tiêu');
                    }}
                  >
                    <Trash2 size={14} /> Xóa
                  </button>
                ) : (
                  <span />
                )}
                <div className="row-gap">
                  <button type="button" className="btn" onClick={() => setShowGoalModal(false)}>Hủy</button>
                  <button type="submit" className="btn btn-primary">Lưu Mục tiêu</button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create KR Modal */}
      {krModalGoalId && (
        <div className="modal-backdrop" onClick={() => setKrModalGoalId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-header">
              <h2 className="modal-title">Thêm Key Result / Cột mốc</h2>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setKrModalGoalId(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveKr} className="stack-md">
              <div>
                <label className="field-label" htmlFor="kr-title">Tên kết quả then chốt (KR)</label>
                <input
                  id="kr-title"
                  className="input"
                  required
                  autoFocus
                  value={krTitle}
                  onChange={(e) => setKrTitle(e.target.value)}
                  placeholder="Ví dụ: Đọc 6.000 trang sách, Tập gym 120 buổi..."
                />
              </div>

              <div>
                <label className="field-label" htmlFor="kr-metric">Cách đo tiến độ</label>
                <select
                  id="kr-metric"
                  className="select"
                  value={krMetric}
                  onChange={(e) => setKrMetric(e.target.value as KeyResultMetricType)}
                >
                  <option value="habit_sum">Tự động cộng tổng số lượng từ Thói quen (vd: số trang, cốc...)</option>
                  <option value="habit_days">Tự động đếm số ngày hoàn thành Thói quen</option>
                  <option value="tasks">Tự động tính % từ các việc (Task) gắn KR này</option>
                  <option value="manual">Cập nhật thủ công (chỉ số tự nhập)</option>
                </select>
              </div>

              {(krMetric === 'habit_sum' || krMetric === 'habit_days') && (
                <div>
                  <label className="field-label" htmlFor="kr-habit">Chọn Thói quen liên kết</label>
                  <select
                    id="kr-habit"
                    className="select"
                    value={krHabitId}
                    onChange={(e) => setKrHabitId(e.target.value)}
                  >
                    {activeHabits.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({h.unit})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="form-grid-2">
                <div>
                  <label className="field-label" htmlFor="kr-target">Giá trị mục tiêu</label>
                  <input
                    id="kr-target"
                    type="number"
                    min={1}
                    className="input mono"
                    value={krTarget}
                    onChange={(e) => setKrTarget(Number(e.target.value) || 1)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="kr-unit">Đơn vị</label>
                  <input
                    id="kr-unit"
                    className="input"
                    value={krUnit}
                    onChange={(e) => setKrUnit(e.target.value)}
                    placeholder="trang, ngày, cuốn..."
                  />
                </div>
              </div>

              <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setKrModalGoalId(null)}>Hủy</button>
                <button type="submit" className="btn btn-primary">Thêm Key Result</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

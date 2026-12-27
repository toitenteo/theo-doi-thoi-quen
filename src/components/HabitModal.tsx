import { useEffect, useState } from 'react';
import { Archive, Trash2, X } from 'lucide-react';
import { archiveHabit, softDeleteHabit, upsertHabit } from '../db/actions';
import type { GoalObjective, Habit, HabitFrequencyType, HabitType, KeyResult } from '../db/schema';
import { COLOR_PALETTES, TIME_LABELS, type TimeOfDay } from '../utils/constants';
import { DAY_SHORT_VI } from '../utils/date';

interface HabitModalProps {
  open: boolean;
  habit: Habit | null;
  goals: GoalObjective[];
  keyResults: KeyResult[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function HabitModal({ open, habit, goals, keyResults, onClose, onSaved }: HabitModalProps) {
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [type, setType] = useState<HabitType>('boolean');
  const [target, setTarget] = useState(1);
  const [step, setStep] = useState(1);
  const [unit, setUnit] = useState('lần');
  const [color, setColor] = useState('sky');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('anytime');
  const [freqType, setFreqType] = useState<HabitFrequencyType>('daily');
  const [daysPerWeek, setDaysPerWeek] = useState(3);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [goalKrId, setGoalKrId] = useState('');

  useEffect(() => {
    if (!open) return;
    if (habit) {
      setName(habit.name);
      setSubtitle(habit.subtitle);
      setType(habit.type);
      setTarget(habit.target);
      setStep(habit.step);
      setUnit(habit.unit);
      setColor(habit.color || 'sky');
      setTimeOfDay(habit.timeOfDay || 'anytime');
      setFreqType(habit.frequency?.type ?? 'daily');
      setDaysPerWeek(habit.frequency?.daysPerWeek ?? 3);
      setWeekdays(habit.frequency?.weekdays ?? [1, 2, 3, 4, 5]);
      setGoalKrId(habit.goalKrId || '');
    } else {
      setName('');
      setSubtitle('');
      setType('boolean');
      setTarget(1);
      setStep(1);
      setUnit('lần');
      setColor('teal');
      setTimeOfDay('morning');
      setFreqType('daily');
      setDaysPerWeek(3);
      setWeekdays([1, 2, 3, 4, 5]);
      setGoalKrId('');
    }
  }, [open, habit]);

  if (!open) return null;

  const activeKrs = keyResults.filter((kr) => !kr.deletedAt);
  const goalMap = new Map(goals.filter((g) => !g.deletedAt).map((g) => [g.id, g.title]));

  const toggleWeekday = (isoDay: number) => {
    setWeekdays((prev) =>
      prev.includes(isoDay)
        ? prev.length > 1
          ? prev.filter((d) => d !== isoDay)
          : prev
        : [...prev, isoDay].sort((a, b) => a - b)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await upsertHabit({
      id: habit?.id,
      name: name.trim(),
      subtitle: subtitle.trim(),
      type,
      target: type === 'counter' ? Math.max(1, target) : 1,
      step: type === 'counter' ? Math.max(1, step) : 1,
      unit: type === 'counter' ? unit.trim() || 'lần' : 'lần',
      color,
      timeOfDay,
      frequency:
        freqType === 'weekly_count'
          ? { type: 'weekly_count', daysPerWeek }
          : freqType === 'specific_days'
            ? { type: 'specific_days', weekdays }
            : { type: 'daily' },
      goalKrId: goalKrId || null,
      archived: habit?.archived ?? false,
    });
    onSaved(habit ? 'Đã cập nhật thói quen' : 'Đã tạo thói quen mới');
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h2 className="modal-title">{habit ? 'Chỉnh sửa thói quen' : 'Tạo thói quen mới'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack-md">
          <div>
            <label className="field-label" htmlFor="habit-name">
              Tên thói quen
            </label>
            <input
              id="habit-name"
              className="input"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: Đọc sách, Uống nước, Thiền 10 phút..."
            />
          </div>

          <div>
            <label className="field-label" htmlFor="habit-sub">
              Mô tả ngắn / cam kết
            </label>
            <input
              id="habit-sub"
              className="input"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Ví dụ: 30 trang trước khi ngủ"
            />
          </div>

          <div className="form-grid-2">
            <div>
              <label className="field-label" htmlFor="habit-type">
                Kiểu theo dõi
              </label>
              <select
                id="habit-type"
                className="select"
                value={type}
                onChange={(e) => setType(e.target.value as HabitType)}
              >
                <option value="boolean">Hoàn thành (Có / Không)</option>
                <option value="counter">Đếm số lượng (cốc, trang, phút...)</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="habit-tod">
                Khung buổi gợi ý
              </label>
              <select
                id="habit-tod"
                className="select"
                value={timeOfDay}
                onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}
              >
                {Object.entries(TIME_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {type === 'counter' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              <div>
                <label className="field-label" htmlFor="habit-target">
                  Mục tiêu/ngày
                </label>
                <input
                  id="habit-target"
                  type="number"
                  min={1}
                  className="input mono"
                  value={target}
                  onChange={(e) => setTarget(Number(e.target.value) || 1)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="habit-step">
                  Bước tăng
                </label>
                <input
                  id="habit-step"
                  type="number"
                  min={1}
                  className="input mono"
                  value={step}
                  onChange={(e) => setStep(Number(e.target.value) || 1)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="habit-unit">
                  Đơn vị
                </label>
                <input
                  id="habit-unit"
                  className="input"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="cốc, trang..."
                />
              </div>
            </div>
          )}

          {/* Flexible frequency */}
          <div>
            <label className="field-label" htmlFor="habit-freq">
              Tần suất mục tiêu (giữ chuỗi Streak chuẩn xác)
            </label>
            <select
              id="habit-freq"
              className="select"
              value={freqType}
              onChange={(e) => setFreqType(e.target.value as HabitFrequencyType)}
            >
              <option value="daily">Hằng ngày (7 ngày/tuần)</option>
              <option value="weekly_count">Linh hoạt theo số buổi mỗi tuần (vd: 3 buổi/tuần)</option>
              <option value="specific_days">Các thứ cố định trong tuần (vd: T2 – T6)</option>
            </select>

            {freqType === 'weekly_count' && (
              <div className="row-gap" style={{ marginTop: 8 }}>
                <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>Số ngày đạt mỗi tuần:</span>
                <input
                  type="number"
                  min={1}
                  max={7}
                  className="input mono"
                  style={{ width: 72 }}
                  value={daysPerWeek}
                  onChange={(e) => setDaysPerWeek(Math.min(7, Math.max(1, Number(e.target.value) || 1)))}
                />
                <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>/ 7 ngày</span>
              </div>
            )}

            {freqType === 'specific_days' && (
              <div className="row-gap" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                {DAY_SHORT_VI.map((label, idx) => {
                  const iso = idx + 1;
                  const active = weekdays.includes(iso);
                  return (
                    <button
                      key={label}
                      type="button"
                      className={`chip ${active ? 'active' : ''}`}
                      onClick={() => toggleWeekday(iso)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <label className="field-label">Màu sắc Heatmap</label>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              {Object.entries(COLOR_PALETTES).map(([key, pal]) => (
                <button
                  key={key}
                  type="button"
                  title={pal.name}
                  onClick={() => setColor(key)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: pal.hex,
                    border: color === key ? '3px solid var(--ink-primary)' : '2px solid transparent',
                    outline: color === key ? '2px solid var(--bg-paper)' : 'none',
                  }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="habit-kr">
              Liên kết Goal / Key Result (tùy chọn)
            </label>
            <select
              id="habit-kr"
              className="select"
              value={goalKrId}
              onChange={(e) => setGoalKrId(e.target.value)}
            >
              <option value="">Không liên kết</option>
              {activeKrs.map((kr) => (
                <option key={kr.id} value={kr.id}>
                  {goalMap.get(kr.goalId) ? `[${goalMap.get(kr.goalId)}] ` : ''}
                  {kr.title}
                </option>
              ))}
            </select>
          </div>

          <div className="row-between" style={{ paddingTop: 6 }}>
            {habit ? (
              <div className="row-gap">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await archiveHabit(habit.id, !habit.archived);
                    onSaved(habit.archived ? 'Đã khôi phục thói quen' : 'Đã lưu trữ thói quen');
                    onClose();
                  }}
                >
                  <Archive size={13} /> {habit.archived ? 'Khôi phục' : 'Lưu trữ'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={async () => {
                    await softDeleteHabit(habit.id);
                    onSaved('Đã xóa thói quen');
                    onClose();
                  }}
                >
                  <Trash2 size={13} /> Xóa
                </button>
              </div>
            ) : (
              <span />
            )}
            <div className="row-gap">
              <button type="button" className="btn" onClick={onClose}>
                Hủy
              </button>
              <button type="submit" className="btn btn-primary">
                {habit ? 'Lưu' : 'Tạo thói quen'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

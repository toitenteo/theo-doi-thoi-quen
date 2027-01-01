import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2, X } from 'lucide-react';
import { createEntry, softDeleteEntry, updateEntry } from '../db/actions';
import type { EntryStatus, EntryType, GoalObjective, JournalEntry, KeyResult, Subtask } from '../db/schema';
import { ENTRY_TAGS, PRIORITIES, TIME_LABELS, type PriorityLevel, type TimeOfDay } from '../utils/constants';
import { addDaysToKey, todayKey, toMonthKey, uid } from '../utils/date';

interface EntryModalProps {
  open: boolean;
  entry: JournalEntry | null;
  defaults?: {
    type?: EntryType;
    dateKey?: string | null;
    futureMonth?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    goalKrId?: string | null;
  };
  goals: GoalObjective[];
  keyResults: KeyResult[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function EntryModal({
  open,
  entry,
  defaults,
  goals,
  keyResults,
  onClose,
  onSaved,
}: EntryModalProps) {
  const [type, setType] = useState<EntryType>('task');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [dateKey, setDateKey] = useState<string>('');
  const [futureMonth, setFutureMonth] = useState<string>('');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('anytime');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [tag, setTag] = useState('personal');
  const [isMIT, setIsMIT] = useState(false);
  const [status, setStatus] = useState<EntryStatus>('open');
  const [goalKrId, setGoalKrId] = useState('');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (entry) {
      setType(entry.type);
      setTitle(entry.title);
      setNote(entry.note || '');
      setDateKey(entry.dateKey || '');
      setFutureMonth(entry.futureMonth || '');
      setTimeOfDay(entry.timeOfDay || 'anytime');
      setStartTime(entry.startTime || '');
      setEndTime(entry.endTime || '');
      setPriority(entry.priority || 'medium');
      setTag(entry.tag || 'personal');
      setIsMIT(entry.isMIT);
      setStatus(entry.status);
      setGoalKrId(entry.goalKrId || '');
      setSubtasks(entry.subtasks || []);
      const hasAdv = Boolean(
        entry.startTime ||
          entry.futureMonth ||
          entry.isMIT ||
          entry.goalKrId ||
          (entry.subtasks && entry.subtasks.length > 0) ||
          (entry.priority && entry.priority !== 'medium') ||
          (entry.timeOfDay && entry.timeOfDay !== 'anytime') ||
          (entry.tag && entry.tag !== 'personal')
      );
      setShowAdvanced(hasAdv);
    } else {
      setType(defaults?.type ?? 'task');
      setTitle('');
      setNote('');
      setDateKey(defaults?.dateKey === undefined ? todayKey() : defaults.dateKey || '');
      setFutureMonth(defaults?.futureMonth || '');
      setTimeOfDay('anytime');
      setStartTime(defaults?.startTime || '');
      setEndTime(defaults?.endTime || '');
      setPriority('medium');
      setTag('personal');
      setIsMIT(false);
      setStatus(defaults?.futureMonth && !defaults?.dateKey ? 'scheduled' : 'open');
      setGoalKrId(defaults?.goalKrId || '');
      setSubtasks([]);
      const hasDefaultAdv = Boolean(
        defaults?.startTime || defaults?.futureMonth || defaults?.goalKrId
      );
      setShowAdvanced(hasDefaultAdv);
    }
    setNewSubtask('');
  }, [open, entry, defaults]);

  if (!open) return null;

  const activeKrs = keyResults.filter((kr) => !kr.deletedAt);
  const goalTitleMap = new Map(goals.filter((g) => !g.deletedAt).map((g) => [g.id, g.title]));

  const advancedSummaryParts: string[] = [];
  if (futureMonth) advancedSummaryParts.push(`TL ${futureMonth}`);
  if (startTime) advancedSummaryParts.push(endTime ? `${startTime}–${endTime}` : startTime);
  if (tag !== 'personal' && ENTRY_TAGS[tag]) advancedSummaryParts.push(ENTRY_TAGS[tag].label);
  if (timeOfDay !== 'anytime') advancedSummaryParts.push(TIME_LABELS[timeOfDay]);
  if (priority !== 'medium') advancedSummaryParts.push(`Ưu tiên ${PRIORITIES[priority].label}`);
  if (isMIT) advancedSummaryParts.push('★ MIT');
  if (goalKrId) advancedSummaryParts.push('OKR');
  if (subtasks.length > 0) advancedSummaryParts.push(`${subtasks.length} việc con`);

  const handleAddSubtask = () => {
    const clean = newSubtask.trim();
    if (!clean) return;
    setSubtasks((prev) => [...prev, { id: uid('st'), title: clean, done: false }]);
    setNewSubtask('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const cleanDate = dateKey.trim() || null;
    const cleanFuture = !cleanDate && futureMonth.trim() ? futureMonth.trim() : null;
    const finalStatus: EntryStatus = cleanFuture && status === 'open' ? 'scheduled' : status;

    if (entry) {
      await updateEntry(entry.id, {
        type,
        title: title.trim(),
        note: note.trim(),
        dateKey: cleanDate,
        futureMonth: cleanFuture,
        timeOfDay,
        startTime: startTime.trim() || null,
        endTime: endTime.trim() || null,
        priority,
        tag,
        isMIT: type === 'task' ? isMIT : false,
        status: finalStatus,
        goalKrId: goalKrId || null,
        subtasks,
      });
      onSaved('Đã cập nhật mục nhật ký');
    } else {
      await createEntry({
        type,
        title: title.trim(),
        note: note.trim(),
        dateKey: cleanDate,
        futureMonth: cleanFuture,
        timeOfDay,
        startTime: startTime.trim() || null,
        endTime: endTime.trim() || null,
        priority,
        tag,
        isMIT: type === 'task' ? isMIT : false,
        status: finalStatus,
        goalKrId: goalKrId || null,
        subtasks,
      });
      onSaved('Đã thêm mục mới vào sổ');
    }
    onClose();
  };

  const handleDelete = async () => {
    if (!entry) return;
    await softDeleteEntry(entry.id);
    onSaved('Đã xóa mục khỏi sổ');
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h2 className="modal-title">{entry ? 'Chỉnh sửa mục' : 'Thêm mục mới'}</h2>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="stack-md">
          {/* 1. Loại */}
          <div className="rapid-type-pills">
            {(
              [
                ['task', '• Việc'],
                ['event', '○ Sự kiện'],
                ['note', '— Ghi chú'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`rapid-type-btn ${type === k ? 'active' : ''}`}
                onClick={() => setType(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 2. Nội dung */}
          <div>
            <label className="field-label" htmlFor="entry-title">
              Nội dung chính
            </label>
            <input
              id="entry-title"
              className="input"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Hoàn thành báo cáo tuần, Họp nhóm 10h..."
            />
          </div>

          {/* 3. Ngày */}
          <div>
            <label className="field-label" htmlFor="entry-date">
              Ngày thực hiện
            </label>
            <div className="row-gap" style={{ flexWrap: 'wrap' }}>
              <input
                id="entry-date"
                type="date"
                className="input"
                style={{ flex: '1 1 150px' }}
                value={dateKey}
                onChange={(e) => {
                  setDateKey(e.target.value);
                  if (e.target.value) setFutureMonth('');
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDateKey(todayKey());
                  setFutureMonth('');
                }}
              >
                Hôm nay
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDateKey(addDaysToKey(todayKey(), 1));
                  setFutureMonth('');
                }}
              >
                Ngày mai
              </button>
            </div>
          </div>

          {/* 4. Ghi chú */}
          <div>
            <label className="field-label" htmlFor="entry-note">
              Ghi chú chi tiết
            </label>
            <textarea
              id="entry-note"
              className="textarea"
              rows={2}
              style={{ minHeight: 62 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Bối cảnh, tài liệu tham khảo hoặc ý tưởng..."
            />
          </div>

          {/* Progressive Disclosure: Advanced Options */}
          <div className="advanced-section">
            <button
              type="button"
              className="advanced-toggle-btn"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span style={{ minWidth: 0, textAlign: 'left' }}>
                <span style={{ fontWeight: 600 }}>Tùy chọn nâng cao</span>
                {!showAdvanced && (
                  <span className="advanced-summary">
                    {advancedSummaryParts.length > 0
                      ? ` · ${advancedSummaryParts.join(' · ')}`
                      : ' (Giờ, Nhãn, Ưu tiên, OKR, Việc con…)'}
                  </span>
                )}
              </span>
              {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {showAdvanced && (
              <div className="stack-md" style={{ paddingTop: 12 }}>
                <div className="row-gap" style={{ alignItems: 'flex-end' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <label className="field-label" htmlFor="entry-future">
                      Tháng Future Log (&lt;)
                    </label>
                    <input
                      id="entry-future"
                      type="month"
                      className="input"
                      value={futureMonth}
                      onChange={(e) => {
                        setFutureMonth(e.target.value);
                        if (e.target.value) setDateKey('');
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ whiteSpace: 'nowrap', flexShrink: 0, height: 37 }}
                    onClick={() => {
                      setDateKey('');
                      setFutureMonth(toMonthKey(new Date()));
                    }}
                  >
                    &lt; Future Log
                  </button>
                </div>

                {type !== 'note' && (
                  <div className="form-grid-2">
                    <div>
                      <label className="field-label" htmlFor="entry-start">
                        Giờ bắt đầu
                      </label>
                      <input
                        id="entry-start"
                        type="time"
                        className="input mono"
                        value={startTime}
                        onChange={(e) => {
                          setStartTime(e.target.value);
                          if (e.target.value && !endTime) {
                            const [h, m] = e.target.value.split(':').map(Number);
                            const nextH = Math.min(23, h + 1);
                            setEndTime(`${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
                          }
                        }}
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor="entry-end">
                        Giờ kết thúc
                      </label>
                      <input
                        id="entry-end"
                        type="time"
                        className="input mono"
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                <div className="form-grid-2">
                  <div>
                    <label className="field-label" htmlFor="entry-tag">
                      Nhãn (Tag)
                    </label>
                    <select id="entry-tag" className="select" value={tag} onChange={(e) => setTag(e.target.value)}>
                      {Object.entries(ENTRY_TAGS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="entry-tod">
                      Buổi trong ngày
                    </label>
                    <select
                      id="entry-tod"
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

                {type === 'task' && (
                  <>
                    <div className="form-grid-2">
                      <div>
                        <label className="field-label" htmlFor="entry-priority">
                          Mức ưu tiên
                        </label>
                        <select
                          id="entry-priority"
                          className="select"
                          value={priority}
                          onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                        >
                          {Object.entries(PRIORITIES).map(([k, p]) => (
                            <option key={k} value={k}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="field-label" htmlFor="entry-kr">
                          Liên kết OKR / KR
                        </label>
                        <select
                          id="entry-kr"
                          className="select"
                          value={goalKrId}
                          onChange={(e) => setGoalKrId(e.target.value)}
                        >
                          <option value="">Không liên kết</option>
                          {activeKrs.map((kr) => (
                            <option key={kr.id} value={kr.id}>
                              {goalTitleMap.get(kr.goalId) ? `[${goalTitleMap.get(kr.goalId)}] ` : ''}
                              {kr.title}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <label className="row-gap" style={{ fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={isMIT}
                        onChange={(e) => setIsMIT(e.target.checked)}
                      />
                      <span>
                        Ghim vào <strong>Top 3 MIT (*)</strong> — việc quan trọng nhất
                      </span>
                    </label>

                    <div>
                      <label className="field-label">Việc con (Subtasks)</label>
                      <div className="stack-sm">
                        {subtasks.map((st) => (
                          <div
                            key={st.id}
                            className="row-between"
                            style={{ padding: '4px 8px', background: 'var(--bg-subtle)', borderRadius: 8 }}
                          >
                            <label className="row-gap" style={{ flex: 1, fontSize: 12.5 }}>
                              <input
                                type="checkbox"
                                checked={st.done}
                                onChange={() =>
                                  setSubtasks((prev) =>
                                    prev.map((x) => (x.id === st.id ? { ...x, done: !x.done } : x))
                                  )
                                }
                              />
                              <span style={{ textDecoration: st.done ? 'line-through' : 'none' }}>
                                {st.title}
                              </span>
                            </label>
                            <button
                              type="button"
                              className="mini-action-btn"
                              onClick={() => setSubtasks((prev) => prev.filter((x) => x.id !== st.id))}
                              aria-label="Xóa việc con"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                        <div className="row-gap">
                          <input
                            className="input"
                            value={newSubtask}
                            onChange={(e) => setNewSubtask(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddSubtask();
                              }
                            }}
                            placeholder="Thêm bước nhỏ..."
                          />
                          <button type="button" className="btn" onClick={handleAddSubtask}>
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="row-between" style={{ paddingTop: 4 }}>
            {entry ? (
              <button type="button" className="btn btn-danger" onClick={handleDelete}>
                <Trash2 size={14} /> Xóa hẳn
              </button>
            ) : (
              <span />
            )}
            <div className="row-gap">
              <button type="button" className="btn" onClick={onClose}>
                Hủy
              </button>
              <button type="submit" className="btn btn-primary">
                {entry ? 'Lưu thay đổi' : 'Thêm vào sổ'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

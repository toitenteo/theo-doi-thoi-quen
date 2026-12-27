import { Clock, Plus } from 'lucide-react';
import { getBulletGlyph } from '../../components/BulletGlyph';
import type { JournalEntry } from '../../db/schema';
import { ENTRY_TAGS } from '../../utils/constants';
import { timeStringToMinutes, todayKey } from '../../utils/date';

interface DailyTimelineProps {
  dateKey: string;
  entries: JournalEntry[];
  startHour?: number;
  endHour?: number;
  onSelectEntry: (entry: JournalEntry) => void;
  onQuickAddAtHour: (startTime: string, endTime: string) => void;
}

const HOUR_HEIGHT = 44;

export function DailyTimeline({
  dateKey,
  entries,
  startHour = 6,
  endHour = 23,
  onSelectEntry,
  onQuickAddAtHour,
}: DailyTimelineProps) {
  const hours: number[] = [];
  for (let h = startHour; h <= endHour; h++) hours.push(h);

  const scheduledBlocks = entries
    .filter((e) => !e.deletedAt && e.status !== 'migrated' && e.startTime)
    .map((e) => {
      const startMin = timeStringToMinutes(e.startTime) ?? startHour * 60;
      const rawEnd = timeStringToMinutes(e.endTime);
      const endMin = rawEnd && rawEnd > startMin ? rawEnd : startMin + 45;
      return { entry: e, startMin, endMin };
    })
    .filter((b) => b.endMin > startHour * 60 && b.startMin < (endHour + 1) * 60)
    .sort((a, b) => a.startMin - b.startMin);

  const totalScheduledMins = scheduledBlocks.reduce(
    (sum, b) => sum + Math.max(15, b.endMin - b.startMin),
    0
  );
  const totalHoursLabel =
    totalScheduledMins === 0
      ? 'Chưa xếp lịch'
      : `${(totalScheduledMins / 60).toFixed(totalScheduledMins % 60 === 0 ? 0 : 1)} giờ đã xếp`;

  // Current time indicator if viewing today
  const now = new Date();
  const isToday = dateKey === todayKey();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNowLine = isToday && nowMin >= startHour * 60 && nowMin <= (endHour + 1) * 60;
  const nowTopPx = ((nowMin - startHour * 60) / 60) * HOUR_HEIGHT;

  return (
    <aside className="timeline-panel" aria-label="Lịch khung giờ Time-blocking">
      <div className="row-between">
        <h3 className="section-title" style={{ fontSize: 14.5 }}>
          <Clock size={15} />
          Time-blocking
        </h3>
        <span className="pill mono">{totalHoursLabel}</span>
      </div>
      <p style={{ margin: '4px 0 0', fontSize: 11.5, color: 'var(--ink-muted)' }}>
        Chạm vào khung giờ trống để thêm khối làm việc hoặc sự kiện.
      </p>

      <div className="timeline-scroll">
        <div
          className="timeline-canvas"
          style={{ height: hours.length * HOUR_HEIGHT }}
        >
          {hours.map((h) => {
            const label = `${String(h).padStart(2, '0')}:00`;
            const nextLabel = `${String(Math.min(23, h + 1)).padStart(2, '0')}:00`;
            return (
              <div key={h} className="timeline-hour-row">
                <span className="timeline-hour-label">{label}</span>
                <button
                  type="button"
                  className="timeline-hour-slot"
                  onClick={() => onQuickAddAtHour(label, nextLabel)}
                >
                  <Plus size={11} style={{ display: 'inline', verticalAlign: '-1px' }} /> {label}
                </button>
              </div>
            );
          })}

          {showNowLine && <div className="timeline-now-line" style={{ top: nowTopPx }} />}

          {scheduledBlocks.map(({ entry, startMin, endMin }) => {
            const clampedStart = Math.max(startHour * 60, startMin);
            const clampedEnd = Math.min((endHour + 1) * 60, endMin);
            const top = ((clampedStart - startHour * 60) / 60) * HOUR_HEIGHT;
            const height = Math.max(28, ((clampedEnd - clampedStart) / 60) * HOUR_HEIGHT - 2);
            const borderColor =
              entry.type === 'event'
                ? 'var(--accent-terracotta)'
                : ENTRY_TAGS[entry.tag]?.color || 'var(--accent-sage)';
            const isDone = entry.status === 'done' || entry.status === 'cancelled';

            return (
              <button
                key={entry.id}
                type="button"
                className="timeline-block"
                onClick={() => onSelectEntry(entry)}
                style={{
                  top,
                  height,
                  borderLeftColor: borderColor,
                  opacity: isDone ? 0.58 : 1,
                  textAlign: 'left',
                }}
              >
                <div className="row-between" style={{ gap: 6 }}>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      textDecoration: isDone ? 'line-through' : 'none',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span className="mono" style={{ marginRight: 5 }}>
                      {getBulletGlyph(entry.type, entry.status)}
                    </span>
                    {entry.title}
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)', flexShrink: 0 }}>
                    {entry.startTime}
                  </span>
                </div>
                {height >= 42 && entry.endTime && (
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                    {entry.startTime} – {entry.endTime}
                    {entry.isMIT ? ' · ★ MIT' : ''}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

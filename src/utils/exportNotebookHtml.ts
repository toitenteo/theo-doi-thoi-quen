import { getBulletGlyph } from '../components/BulletGlyph';
import { getDailyOverallPct, getHabitValue, isHabitDoneOnValue } from '../db/calculations';
import type { DiaryEntry, Habit, JournalEntry, MediaBlobRecord, PeriodicReview } from '../db/schema';
import { COLOR_PALETTES, ENTRY_TAGS, GOAL_AREAS, PRIORITIES, TIME_LABELS } from './constants';
import {
  DAY_SHORT_VI,
  formatDateViLong,
  formatDateViShort,
  formatMonthVi,
  getIsoWeekday,
} from './date';
import { mediaRecordToDataUrl, sanitizeDiaryHtml } from './diaryUtils';
import {
  buildExportFileSuffix,
  formatFrequencyVi,
  getDaysInMonth,
  getExpectedDaysInMonth,
  getGoalStatusLabelVi,
  getReviewMonthKey,
  slugifyFilenamePart,
  type ExportDataset,
  type NotebookExportOptions,
} from './exportCommon';
import { downloadTextFile } from './exportData';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nl2brEscaped(value: unknown): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, '<br/>');
}

function formatCompactHabitVal(value: number, compactForA5: boolean): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (compactForA5 && value >= 1000) {
    const k = value / 1000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

function getStatusClass(entry: JournalEntry): string {
  if (entry.status === 'cancelled') return 'st-cancelled';
  if (entry.status === 'done') return 'st-done';
  if (entry.status === 'migrated') return 'st-migrated';
  if (entry.status === 'scheduled') return 'st-scheduled';
  if (entry.type === 'event') return 'st-event';
  if (entry.type === 'note') return 'st-note';
  return 'st-open';
}

function renderEntryItem(entry: JournalEntry): string {
  const glyph = getBulletGlyph(entry.type, entry.status);
  const statusCls = getStatusClass(entry);
  const timeText = entry.startTime
    ? `${entry.startTime}${entry.endTime ? `–${entry.endTime}` : ''}`
    : entry.timeOfDay !== 'anytime'
      ? TIME_LABELS[entry.timeOfDay]
      : '';
  const tagInfo = ENTRY_TAGS[entry.tag];
  const mitBadge = entry.isMIT ? `<span class="mit-star" title="Việc quan trọng nhất">★</span>` : '';
  const timeBadge = timeText ? `<span class="entry-time">${escapeHtml(timeText)}</span>` : '';
  const prioBadge =
    entry.priority === 'high' && entry.status === 'open'
      ? `<span class="badge badge-prio">${escapeHtml(PRIORITIES.high.label)}</span>`
      : '';
  const tagBadge = tagInfo
    ? `<span class="badge badge-tag">${escapeHtml(tagInfo.label)}</span>`
    : '';
  const migBadge =
    entry.migrationCount > 0
      ? `<span class="badge badge-mig">dời ×${entry.migrationCount}</span>`
      : '';

  const noteHtml = entry.note?.trim()
    ? `<div class="entry-note">${nl2brEscaped(entry.note.trim())}</div>`
    : '';

  const subtasksHtml =
    entry.subtasks && entry.subtasks.length > 0
      ? `<ul class="subtask-list">${entry.subtasks
          .map(
            (st) =>
              `<li class="${st.done ? 'sub-done' : ''}"><span class="sub-box">${
                st.done ? '☑' : '☐'
              }</span><span>${escapeHtml(st.title)}</span></li>`
          )
          .join('')}</ul>`
      : '';

  return `<div class="entry-row ${statusCls}">
    <div class="entry-glyph">${escapeHtml(glyph)}</div>
    <div class="entry-body">
      <div class="entry-line">
        ${mitBadge}
        ${timeBadge}
        <span class="entry-title">${escapeHtml(entry.title)}</span>
        <span class="entry-badges">${prioBadge}${migBadge}${tagBadge}</span>
      </div>
      ${noteHtml}
      ${subtasksHtml}
    </div>
  </div>`;
}

function renderReviewCard(review: PeriodicReview, includeAiFeedback: boolean): string {
  const periodLabel = review.periodType === 'week' ? `Tuần ${review.periodKey}` : `Tháng ${review.periodKey}`;
  const blocks: string[] = [];
  if (review.wins?.trim()) {
    blocks.push(`<div class="rev-field"><div class="rev-label">Thành tựu (Wins)</div><div>${nl2brEscaped(review.wins.trim())}</div></div>`);
  }
  if (review.lessons?.trim()) {
    blocks.push(`<div class="rev-field"><div class="rev-label">Bài học (Lessons)</div><div>${nl2brEscaped(review.lessons.trim())}</div></div>`);
  }
  if (review.nextFocus?.trim()) {
    blocks.push(`<div class="rev-field"><div class="rev-label">Trọng tâm tiếp theo</div><div>${nl2brEscaped(review.nextFocus.trim())}</div></div>`);
  }
  const aiHtml =
    includeAiFeedback && review.aiFeedback?.trim()
      ? `<div class="rev-ai">
          <div class="rev-label">Nhận xét AI</div>
          <div>${nl2brEscaped(review.aiFeedback.trim())}</div>
        </div>`
      : '';

  return `<article class="review-card">
    <div class="review-head">
      <span class="review-period">${escapeHtml(periodLabel)}</span>
      <span class="review-meta">Dời: ${review.migratedCount || 0} · Hủy: ${review.cancelledCount || 0}</span>
    </div>
    ${blocks.length > 0 ? `<div class="rev-grid">${blocks.join('')}</div>` : '<div class="muted-line">Chưa có ghi chép tổng kết.</div>'}
    ${aiHtml}
  </article>`;
}

function renderDiaryCard(entry: DiaryEntry, mediaById: Map<string, MediaBlobRecord>): string {
  const emojisHtml =
    entry.emojis && entry.emojis.length > 0
      ? `<span class="diary-nb-emojis">${escapeHtml(entry.emojis.join(' '))}</span>`
      : '';
  const blocksHtml = entry.blocks
    .map((b) => {
      if (b.kind === 'text') {
        const clean = sanitizeDiaryHtml(b.html);
        return clean ? `<div class="diary-nb-text">${clean}</div>` : '';
      }
      const media = mediaById.get(b.mediaId);
      if (!media || media.deletedAt) return '';
      return `<figure class="diary-nb-figure"><img class="diary-nb-img" src="${mediaRecordToDataUrl(media)}" alt="${escapeHtml(entry.title || 'Ảnh nhật ký')}" /></figure>`;
    })
    .filter(Boolean)
    .join('');

  return `<article class="diary-nb-card">
    <div class="diary-nb-head">
      <span class="diary-nb-date">${escapeHtml(formatDateViLong(entry.dateKey))}</span>
      ${emojisHtml}
    </div>
    ${entry.title.trim() ? `<h4 class="diary-nb-title">${escapeHtml(entry.title.trim())}</h4>` : ''}
    ${blocksHtml || '<div class="muted-line">Chưa có nội dung.</div>'}
  </article>`;
}

function renderHabitMonthTable(
  monthKey: string,
  monthHabits: Habit[],
  dataset: ExportDataset,
  isA5Default: boolean
): { html: string; avgPct: number } {
  const [year, monthNum] = monthKey.split('-').map(Number);
  const monthIdx = (monthNum || 1) - 1;
  const daysInMonth = getDaysInMonth(year, monthIdx);

  const dayHeaders: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, monthIdx, d);
    const iso = getIsoWeekday(dt);
    const isWknd = iso >= 6;
    dayHeaders.push(
      `<th class="day-col ${isWknd ? 'wknd' : ''}"><div class="dh-d">${d}</div><div class="dh-w">${DAY_SHORT_VI[iso - 1].replace('T', '').replace('CN', 'C')}</div></th>`
    );
  }

  let pctSum = 0;
  const bodyRows: string[] = [];

  for (const h of monthHabits) {
    const palette = COLOR_PALETTES[h.color] ?? COLOR_PALETTES.sky;
    const expected = getExpectedDaysInMonth(h, year, monthIdx);
    let doneDays = 0;
    const cells: string[] = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, monthIdx, d);
      const iso = getIsoWeekday(dt);
      const isWknd = iso >= 6;
      const dateKey = `${monthKey}-${String(d).padStart(2, '0')}`;
      const val = getHabitValue(dataset.logLookup, h.id, dateKey);
      const done = isHabitDoneOnValue(h, val);
      if (done) doneDays++;

      if (h.type === 'boolean') {
        cells.push(
          `<td class="h-cell ${isWknd ? 'wknd' : ''} ${done ? 'is-done' : ''}">${
            done
              ? `<span class="h-dot" style="background:${palette.hex}"></span>`
              : `<span class="h-empty">·</span>`
          }</td>`
        );
      } else {
        const txt = val > 0 ? formatCompactHabitVal(val, isA5Default) : '';
        const titleTxt = val > 0 ? `${val} ${h.unit}` : '';
        cells.push(
          `<td class="h-cell h-num ${isWknd ? 'wknd' : ''} ${done ? 'is-done' : val > 0 ? 'is-part' : ''}" title="${escapeHtml(titleTxt)}">${
            val > 0 ? `<span class="h-val" style="color:${done ? palette.hex : 'inherit'}">${escapeHtml(txt)}</span>` : `<span class="h-empty">·</span>`
          }</td>`
        );
      }
    }

    const pct = Math.min(100, Math.round((doneDays / Math.max(1, expected)) * 100));
    pctSum += pct;
    const archivedTag = h.archived ? ' <span class="archived-pill">lưu trữ</span>' : '';

    bodyRows.push(`<tr>
      <td class="h-name">
        <div class="h-title">${escapeHtml(h.name)}${archivedTag}</div>
        <div class="h-sub">${escapeHtml(formatFrequencyVi(h.frequency))}${h.type === 'counter' ? ` · ${h.target} ${escapeHtml(h.unit)}` : ''}</div>
      </td>
      ${cells.join('')}
      <td class="h-pct">${pct}%</td>
    </tr>`);
  }

  const avgPct = monthHabits.length > 0 ? Math.round(pctSum / monthHabits.length) : 0;

  const html = `<div class="habit-scroll">
    <table class="habit-table">
      <colgroup>
        <col class="col-name" />
        ${Array.from({ length: daysInMonth }, () => `<col class="col-day" />`).join('')}
        <col class="col-pct" />
      </colgroup>
      <thead>
        <tr>
          <th class="h-name-head">Thói quen</th>
          ${dayHeaders.join('')}
          <th class="h-pct-head">%</th>
        </tr>
      </thead>
      <tbody>
        ${bodyRows.join('')}
      </tbody>
    </table>
  </div>`;

  return { html, avgPct };
}

function renderBlankHabitPage(pageNo: number): string {
  const rows = Array.from({ length: 13 }, (_, idx) => {
    const days = Array.from({ length: 31 }, () => `<td class="bt-box"></td>`).join('');
    return `<tr><td class="bt-name">${idx + 1}.</td>${days}<td class="bt-sum"></td></tr>`;
  }).join('');

  const headDays = Array.from({ length: 31 }, (_, i) => `<th>${i + 1}</th>`).join('');

  return `<section class="notebook-sheet blank-page" aria-label="Trang Habit Tracker trống">
    <div class="bp-head">
      <div>
        <div class="bp-kicker">HABIT TRACKER TRỐNG</div>
        <h3 class="bp-title">THÁNG _____ / 20_____</h3>
      </div>
      <div class="bp-pageno">Trang viết tay #${pageNo}</div>
    </div>
    <table class="bt-table">
      <colgroup>
        <col class="bt-col-name" />
        ${Array.from({ length: 31 }, () => `<col class="bt-col-day" />`).join('')}
        <col class="bt-col-sum" />
      </colgroup>
      <thead>
        <tr><th class="bt-th-name">Thói quen</th>${headDays}<th>%</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="bp-note-box">
      <div class="bp-note-label">Ghi chú &amp; phản ánh tháng:</div>
      <div class="dot-canvas bp-canvas-sm"></div>
    </div>
  </section>`;
}

function renderBlankDailyPage(pageNo: number): string {
  return `<section class="notebook-sheet blank-page blank-daily-page" aria-label="Trang Daily Log dot-grid trống">
    <div class="bd-minimal-head">
      <div class="bd-date">Ngày ____ / ____ / 20____</div>
      <div class="bd-meta">Thứ _____ · #${pageNo}</div>
    </div>
    <div class="bd-open-grid" aria-hidden="true"></div>
  </section>`;
}

function renderBlankReviewPage(pageNo: number): string {
  return `<section class="notebook-sheet blank-page" aria-label="Trang Review và ghi chú trống">
    <div class="bp-head">
      <div>
        <div class="bp-kicker">REVIEW &amp; GHI CHÚ</div>
        <h3 class="bp-title">TUẦN / THÁNG: __________</h3>
      </div>
      <div class="bp-pageno">Trang viết tay #${pageNo}</div>
    </div>
    <div class="br-boxes">
      <div class="br-box">
        <div class="bp-note-label">Thành tựu nổi bật (Wins)</div>
        <div class="dot-canvas br-box-area"></div>
      </div>
      <div class="br-box">
        <div class="bp-note-label">Bài học &amp; điều cần chỉnh (Lessons)</div>
        <div class="dot-canvas br-box-area"></div>
      </div>
      <div class="br-box">
        <div class="bp-note-label">Trọng tâm tiếp theo (Next Focus)</div>
        <div class="dot-canvas br-box-area"></div>
      </div>
    </div>
    <div class="bp-note-box br-free">
      <div class="bp-note-label">Ghi chép tự do (Dot-grid)</div>
      <div class="dot-canvas br-free-area"></div>
    </div>
  </section>`;
}

export function buildNotebookHtml(
  dataset: ExportDataset,
  options: NotebookExportOptions
): string {
  const bookTitle = options.bookTitle.trim() || 'Sổ Bullet Journal';
  const authorName = options.authorName.trim();
  const slug = slugifyFilenamePart(bookTitle);
  const suffix = buildExportFileSuffix(dataset.range);
  const suggestedFilename = `${slug}-sotay-${options.format}-${suffix}.html`;

  const totalTasks = dataset.dailyEntries.filter((e) => e.type === 'task').length;
  const doneTasks = dataset.dailyEntries.filter((e) => e.type === 'task' && e.status === 'done').length;
  const taskPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const activeDatesCount = dataset.dailyDates.length;

  // Group daily entries by month and date (Oldest -> Newest)
  const entriesByMonth = new Map<string, Map<string, JournalEntry[]>>();
  for (const e of dataset.dailyEntries) {
    if (!e.dateKey) continue;
    const mk = e.dateKey.slice(0, 7);
    if (!entriesByMonth.has(mk)) entriesByMonth.set(mk, new Map());
    const dateMap = entriesByMonth.get(mk)!;
    if (!dateMap.has(e.dateKey)) dateMap.set(e.dateKey, []);
    dateMap.get(e.dateKey)!.push(e);
  }

  // Group habit logs by month to know which months have activity and which archived habits to show
  const habitLogsByMonthHabit = new Map<string, Set<string>>();
  for (const l of dataset.habitLogs) {
    if (l.value <= 0) continue;
    const mk = l.dateKey.slice(0, 7);
    if (!habitLogsByMonthHabit.has(mk)) habitLogsByMonthHabit.set(mk, new Set());
    habitLogsByMonthHabit.get(mk)!.add(l.habitId);
  }

  // Group reviews by month
  const reviewsByMonth = new Map<string, PeriodicReview[]>();
  for (const r of dataset.reviews) {
    const mk = getReviewMonthKey(r);
    if (!reviewsByMonth.has(mk)) reviewsByMonth.set(mk, []);
    reviewsByMonth.get(mk)!.push(r);
  }

  // Group diary entries by month (when includeDiary enabled)
  const includeDiary = options.includeDiary !== false && dataset.diaryEntries.length > 0;
  const diaryByMonth = new Map<string, DiaryEntry[]>();
  if (includeDiary) {
    for (const d of dataset.diaryEntries) {
      const mk = d.dateKey.slice(0, 7);
      if (!diaryByMonth.has(mk)) diaryByMonth.set(mk, []);
      diaryByMonth.get(mk)!.push(d);
    }
  }

  // Months that actually have entries, habit logs, reviews, or diary pages
  const populatedMonths = dataset.months.filter(
    (mk) =>
      entriesByMonth.has(mk) ||
      (habitLogsByMonthHabit.get(mk)?.size ?? 0) > 0 ||
      reviewsByMonth.has(mk) ||
      diaryByMonth.has(mk)
  );

  // Build Goals section
  const hasGoals = dataset.goals.length > 0;
  const goalsSectionHtml = hasGoals
    ? `<section id="sec-goals" class="notebook-sheet section-sheet">
        <div class="sec-head">
          <div class="sec-kicker">ĐỊNH HƯỚNG</div>
          <h2 class="sec-title">Mục tiêu &amp; OKR</h2>
        </div>
        <div class="goals-grid">
          ${dataset.goals
            .map((item) => {
              const area = GOAL_AREAS[item.goal.area]?.label ?? item.goal.area;
              const krsHtml = item.keyResults
                .map(
                  (k) => `<div class="kr-row">
                    <div class="kr-top">
                      <span class="kr-title">${escapeHtml(k.kr.title)}</span>
                      <span class="kr-pct mono">${k.progress.pct}%</span>
                    </div>
                    <div class="progress-track"><div class="progress-bar" style="width:${k.progress.pct}%"></div></div>
                    <div class="kr-detail">${escapeHtml(k.progress.detailLabel)}</div>
                  </div>`
                )
                .join('');
              return `<article class="goal-card">
                <div class="goal-top">
                  <span class="badge badge-tag">${escapeHtml(area)}</span>
                  <span class="goal-period mono">${escapeHtml(item.goal.periodKey)} · ${escapeHtml(getGoalStatusLabelVi(item.goal.status))}</span>
                </div>
                <div class="goal-title-row">
                  <h3 class="goal-title">${escapeHtml(item.goal.title)}</h3>
                  <span class="goal-pct mono">${item.progressPct}%</span>
                </div>
                ${item.goal.description?.trim() ? `<div class="goal-desc">${nl2brEscaped(item.goal.description.trim())}</div>` : ''}
                ${krsHtml}
              </article>`;
            })
            .join('')}
        </div>
      </section>`
    : '';

  // Build Future Log & Inbox section
  const hasFutureOrInbox = dataset.futureEntries.length > 0 || dataset.inboxEntries.length > 0;
  let futureSectionHtml = '';
  if (hasFutureOrInbox) {
    const byFutureMonth = new Map<string, JournalEntry[]>();
    for (const e of dataset.futureEntries) {
      const fm = e.futureMonth || 'Khác';
      if (!byFutureMonth.has(fm)) byFutureMonth.set(fm, []);
      byFutureMonth.get(fm)!.push(e);
    }
    const futureBlocks = Array.from(byFutureMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([fm, list]) => `<div class="future-block">
          <h3 class="sub-heading">${/^\d{4}-\d{2}$/.test(fm) ? escapeHtml(formatMonthVi(fm)) : escapeHtml(fm)}</h3>
          <div class="entries-list">${list.map(renderEntryItem).join('')}</div>
        </div>`
      )
      .join('');
    const inboxBlock =
      dataset.inboxEntries.length > 0
        ? `<div class="future-block">
            <h3 class="sub-heading">Inbox (Chưa xếp ngày)</h3>
            <div class="entries-list">${dataset.inboxEntries.map(renderEntryItem).join('')}</div>
          </div>`
        : '';

    futureSectionHtml = `<section id="sec-future" class="notebook-sheet section-sheet">
      <div class="sec-head">
        <div class="sec-kicker">LỘ TRÌNH</div>
        <h2 class="sec-title">Future Log &amp; Inbox</h2>
      </div>
      ${futureBlocks}
      ${inboxBlock}
    </section>`;
  }

  // Build Monthly sections
  const indexLinks: string[] = [];
  if (hasGoals) indexLinks.push(`<a href="#sec-goals"><span>Mục tiêu &amp; OKR</span><span class="idx-meta">${dataset.goals.length} mục tiêu</span></a>`);
  if (hasFutureOrInbox) indexLinks.push(`<a href="#sec-future"><span>Future Log &amp; Inbox</span><span class="idx-meta">${dataset.futureEntries.length + dataset.inboxEntries.length} mục</span></a>`);

  const monthSectionsHtml: string[] = [];
  for (const mk of populatedMonths) {
    const label = formatMonthVi(mk);
    const dateMap = entriesByMonth.get(mk) ?? new Map<string, JournalEntry[]>();
    const monthDates = Array.from(dateMap.keys()).sort();
    const monthEntriesCount = Array.from(dateMap.values()).reduce((sum, arr) => sum + arr.length, 0);
    const monthTasks = Array.from(dateMap.values()).flat().filter((e) => e.type === 'task');
    const monthDoneTasks = monthTasks.filter((e) => e.status === 'done').length;

    const usedHabitIds = habitLogsByMonthHabit.get(mk) ?? new Set<string>();
    const monthHabits = dataset.habits.filter((h) => !h.archived || usedHabitIds.has(h.id));
    const hasHabitActivity = usedHabitIds.size > 0;
    const habitResult =
      hasHabitActivity && monthHabits.length > 0
        ? renderHabitMonthTable(mk, monthHabits, dataset, options.format === 'a5')
        : null;

    const monthReviews = reviewsByMonth.get(mk) ?? [];
    const monthDiary = diaryByMonth.get(mk) ?? [];

    indexLinks.push(
      `<a href="#sec-month-${mk}"><span>${escapeHtml(label)}</span><span class="idx-meta">${monthDates.length} ngày · ${monthEntriesCount} mục${monthDiary.length > 0 ? ` · ${monthDiary.length} nhật ký` : ''}${habitResult ? ` · HT ${habitResult.avgPct}%` : ''}</span></a>`
    );

    const dailyHtml = monthDates
      .map((dateKey) => {
        const list = dateMap.get(dateKey) ?? [];
        const dayHabitPct =
          dataset.activeHabits.length > 0
            ? getDailyOverallPct(dataset.activeHabits, dataset.logLookup, dateKey)
            : null;
        return `<article class="day-block">
          <div class="day-head">
            <h4 class="day-title">${escapeHtml(formatDateViLong(dateKey))}</h4>
            ${dayHabitPct !== null ? `<span class="day-habit-badge mono">HT ${dayHabitPct}%</span>` : ''}
          </div>
          <div class="entries-list">${list.map(renderEntryItem).join('')}</div>
        </article>`;
      })
      .join('');

    monthSectionsHtml.push(`<section id="sec-month-${mk}" class="notebook-sheet section-sheet month-section">
      <div class="sec-head month-head">
        <div>
          <div class="sec-kicker">CHƯƠNG THÁNG</div>
          <h2 class="sec-title">${escapeHtml(label)}</h2>
        </div>
        <div class="month-stats mono">
          ${monthTasks.length > 0 ? `Việc: ${monthDoneTasks}/${monthTasks.length}` : `${monthEntriesCount} mục`}
          ${monthDiary.length > 0 ? ` · ${monthDiary.length} nhật ký` : ''}
          ${habitResult ? ` · HT TB: ${habitResult.avgPct}%` : ''}
        </div>
      </div>

      ${
        habitResult
          ? `<div class="sub-section">
              <h3 class="sub-heading">Lưới Thói quen — ${escapeHtml(label)}</h3>
              ${habitResult.html}
            </div>`
          : ''
      }

      ${
        monthReviews.length > 0
          ? `<div class="sub-section">
              <h3 class="sub-heading">Tổng kết Tuần &amp; Tháng</h3>
              <div class="reviews-stack">${monthReviews
                .map((r) => renderReviewCard(r, options.includeAiFeedback))
                .join('')}</div>
            </div>`
          : ''
      }

      ${
        monthDiary.length > 0
          ? `<div class="sub-section">
              <h3 class="sub-heading">Nhật ký &amp; Ảnh</h3>
              <div class="diary-nb-stack">${monthDiary
                .map((d) => renderDiaryCard(d, dataset.mediaById))
                .join('')}</div>
            </div>`
          : ''
      }

      ${
        monthDates.length > 0
          ? `<div class="sub-section">
              <h3 class="sub-heading">Nhật ký hàng ngày (Daily Log)</h3>
              <div class="days-stack">${dailyHtml}</div>
            </div>`
          : ''
      }
    </section>`);
  }

  // Blank handwritten pages (rendered when includeBlankPages is enabled)
  const blankPageCount = options.includeBlankPages
    ? Math.max(0, options.blankPages.habitTracker) +
      Math.max(0, options.blankPages.dailyLog) +
      Math.max(0, options.blankPages.reviewNote)
    : 0;

  let blankPagesHtml = '';
  if (options.includeBlankPages && blankPageCount > 0) {
    const pages: string[] = [];
    let pageNo = 1;
    for (let i = 0; i < Math.max(0, options.blankPages.habitTracker); i++) {
      pages.push(renderBlankHabitPage(pageNo++));
    }
    for (let i = 0; i < Math.max(0, options.blankPages.dailyLog); i++) {
      pages.push(renderBlankDailyPage(pageNo++));
    }
    for (let i = 0; i < Math.max(0, options.blankPages.reviewNote); i++) {
      pages.push(renderBlankReviewPage(pageNo++));
    }
    indexLinks.push(
      `<a href="#sec-blanks"><span>Trang viết tay trống (in A5)</span><span class="idx-meta">${blankPageCount} trang</span></a>`
    );
    blankPagesHtml = `<div id="sec-blanks" class="blank-pages-section">${pages.join('')}</div>`;
  }

  const emptyNoticeHtml =
    populatedMonths.length === 0
      ? `<section class="notebook-sheet section-sheet"><div class="empty-note">Chưa có ghi chép, lượt check-in thói quen hoặc bản review nào trong phạm vi <strong>${escapeHtml(dataset.range.label)}</strong>.</div></section>`
      : '';

  const exportedDateStr = formatDateViShort(dataset.generatedAt.slice(0, 10));
  const initialPageCss =
    options.format === 'a5'
      ? '@page { size: A5 portrait; margin: 8mm 9mm; }'
      : '@page { size: A4 portrait; margin: 12mm; }';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(bookTitle)} — ${escapeHtml(dataset.range.label)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:ital,wght@0,400;0,500;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500;600&family=Lora:ital,wght@0,500;0,600;0,700;1,500&display=swap" rel="stylesheet" />
  <style id="dynamic-page-size">${initialPageCss}</style>
  <style>
    :root {
      --font-sans: 'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      --font-serif: 'Lora', Georgia, 'Times New Roman', serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;

      --canvas-bg: #E8E2D7;
      --paper-bg: #FCFBF8;
      --paper-subtle: #F4F0E8;
      --ink: #1C1B18;
      --ink-2: #58534A;
      --ink-muted: #8B857B;
      --border: #DDD5C7;
      --border-strong: #BFB5A3;
      --dot: rgba(139, 133, 123, 0.22);
      --sage: #2F7D6C;
      --sage-bg: #E6F2EE;
      --terracotta: #B84F3C;
      --terracotta-bg: #F7EAE6;
      --ochre: #B97B1C;
      --ochre-bg: #F9F0DD;
      --wknd-bg: rgba(235, 228, 214, 0.55);
      --sheet-shadow: 0 2px 10px rgba(28, 27, 24, 0.08);
    }

    body[data-paper='clean'] {
      --canvas-bg: #EFEFEF;
      --paper-bg: #FFFFFF;
      --paper-subtle: #F8F8F8;
      --ink: #111111;
      --ink-2: #444444;
      --ink-muted: #777777;
      --border: #D8D8D8;
      --border-strong: #888888;
      --dot: rgba(110, 110, 110, 0.14);
      --sage: #2D5A50;
      --sage-bg: #F0F5F3;
      --terracotta: #6E3328;
      --terracotta-bg: #F7F2F0;
      --ochre: #6B5020;
      --ochre-bg: #F9F6EE;
      --wknd-bg: #F4F4F4;
      --sheet-shadow: 0 1px 6px rgba(0, 0, 0, 0.08);
    }

    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--canvas-bg);
      color: var(--ink);
      font-family: var(--font-sans);
      line-height: 1.48;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .mono { font-family: var(--font-mono); }

    /* Preview Toolbar (hidden when printing) */
    .preview-toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: rgba(28, 27, 24, 0.96);
      color: #FAF8F5;
      padding: 9px 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid rgba(255,255,255,0.12);
      backdrop-filter: blur(8px);
    }
    .tb-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .tb-title { font-family: var(--font-serif); font-size: 13.5px; font-weight: 600; margin-right: 6px; }
    .tb-btn {
      appearance: none;
      border: 1px solid rgba(255,255,255,0.22);
      background: rgba(255,255,255,0.08);
      color: #FAF8F5;
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 500;
      padding: 5px 10px;
      border-radius: 999px;
      cursor: pointer;
    }
    .tb-btn:hover { background: rgba(255,255,255,0.16); }
    .tb-btn.active {
      background: #FAF8F5;
      color: #1C1B18;
      border-color: #FAF8F5;
      font-weight: 600;
    }
    .tb-btn-primary {
      background: #C85D4B;
      border-color: #C85D4B;
      color: #FFFFFF;
      font-weight: 600;
    }
    .tb-btn-primary:hover { background: #B84F3C; }

    /* Notebook Canvas & Sheets */
    .notebook-wrap {
      margin: 18px auto 40px;
      padding: 0 12px;
      display: flex;
      flex-direction: column;
      gap: 18px;
      align-items: center;
    }

    .notebook-sheet {
      width: 100%;
      background-color: var(--paper-bg);
      background-image: radial-gradient(var(--dot) 0.9px, transparent 0.9px);
      background-size: 5mm 5mm;
      border: 1px solid var(--border);
      border-radius: 6px;
      box-shadow: var(--sheet-shadow);
      color: var(--ink);
    }

    /* A4 Format */
    body[data-format='a4'] .notebook-sheet {
      max-width: 210mm;
      padding: 15mm 16mm;
      font-size: 13.5px;
    }
    body[data-format='a4'] .sheet-cover {
      min-height: 230mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }

    /* A5 Format */
    body[data-format='a5'] .notebook-sheet {
      max-width: 148mm;
      padding: 9mm 9mm;
      font-size: 10.6px;
      line-height: 1.4;
    }
    body[data-format='a5'] .sheet-cover {
      min-height: 188mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }

    body[data-show-blanks='false'] .blank-pages-section {
      display: none !important;
    }

    /* Cover Sheet */
    .cover-frame {
      flex: 1;
      border: 1.5px solid var(--border-strong);
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: rgba(255,255,255,0.35);
    }
    body[data-paper='clean'] .cover-frame { background: transparent; }
    .cover-glyphs {
      font-family: var(--font-mono);
      letter-spacing: 8px;
      font-size: 15px;
      color: var(--terracotta);
    }
    .cover-kicker {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      color: var(--ink-muted);
      text-transform: uppercase;
      margin-top: 8px;
    }
    .cover-title {
      font-family: var(--font-serif);
      font-size: 2.3em;
      font-weight: 700;
      line-height: 1.18;
      margin: 12px 0 8px;
      color: var(--ink);
    }
    .cover-range {
      font-size: 1.1em;
      color: var(--ink-2);
      font-weight: 500;
    }
    .cover-author {
      margin-top: 10px;
      font-family: var(--font-serif);
      font-style: italic;
      font-size: 1.05em;
      color: var(--ink-2);
    }
    .cover-stats {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-top: 24px;
      padding-top: 14px;
      border-top: 1px dashed var(--border-strong);
    }
    .c-stat {
      background: var(--paper-subtle);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px;
      text-align: center;
    }
    .c-stat-val { font-family: var(--font-mono); font-size: 1.35em; font-weight: 700; color: var(--ink); }
    .c-stat-lbl { font-size: 0.78em; color: var(--ink-muted); margin-top: 2px; }
    .cover-foot {
      margin-top: 14px;
      display: flex;
      justify-content: space-between;
      font-size: 0.8em;
      color: var(--ink-muted);
    }

    /* Section Headings */
    .sec-head {
      border-bottom: 1.5px solid var(--ink);
      padding-bottom: 6px;
      margin-bottom: 12px;
    }
    .month-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .sec-kicker {
      font-size: 0.72em;
      font-weight: 700;
      letter-spacing: 1.6px;
      color: var(--terracotta);
      text-transform: uppercase;
    }
    .sec-title {
      font-family: var(--font-serif);
      font-size: 1.55em;
      margin: 2px 0 0;
      line-height: 1.2;
    }
    .month-stats { font-size: 0.84em; color: var(--ink-2); }
    .sub-section { margin-top: 14px; }
    .sub-heading {
      font-family: var(--font-serif);
      font-size: 1.08em;
      margin: 0 0 8px;
      padding-bottom: 3px;
      border-bottom: 1px dashed var(--border-strong);
      color: var(--ink);
    }

    /* Index & Key */
    .index-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 16px;
    }
    .index-list a {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 8px;
      text-decoration: none;
      color: var(--ink);
      padding: 5px 6px;
      border-bottom: 1px dotted var(--border-strong);
      font-size: 0.96em;
    }
    .index-list a:hover { background: var(--paper-subtle); }
    .idx-meta { font-family: var(--font-mono); font-size: 0.82em; color: var(--ink-muted); white-space: nowrap; }

    .key-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }
    .key-item {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 6px 8px;
      border: 1px solid var(--border);
      background: var(--paper-subtle);
      border-radius: 5px;
      font-size: 0.86em;
    }
    .key-glyph {
      font-family: var(--font-mono);
      font-weight: 700;
      font-size: 1.2em;
      width: 18px;
      text-align: center;
      flex-shrink: 0;
    }

    /* Goals */
    .goals-grid { display: grid; grid-template-columns: 1fr; gap: 10px; }
    .goal-card {
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
      background: var(--paper-subtle);
      break-inside: avoid;
    }
    .goal-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 4px; }
    .goal-period { font-size: 0.8em; color: var(--ink-muted); }
    .goal-title-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .goal-title { font-family: var(--font-serif); font-size: 1.08em; margin: 0; }
    .goal-pct { font-weight: 700; color: var(--sage); }
    .goal-desc { font-size: 0.88em; color: var(--ink-2); margin: 4px 0 8px; }
    .kr-row { margin-top: 6px; padding-top: 6px; border-top: 1px dotted var(--border); }
    .kr-top { display: flex; justify-content: space-between; gap: 8px; font-size: 0.9em; }
    .kr-pct { font-weight: 600; color: var(--ink-2); }
    .progress-track { height: 5px; border-radius: 99px; background: var(--border); overflow: hidden; margin: 3px 0; }
    .progress-bar { height: 100%; background: var(--sage); border-radius: 99px; }
    .kr-detail { font-size: 0.78em; color: var(--ink-muted); }

    /* Habit Grid */
    .habit-scroll { width: 100%; overflow-x: auto; }
    .habit-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      background: var(--paper-bg);
    }
    .habit-table th, .habit-table td {
      border: 0.6px solid var(--border);
      text-align: center;
      vertical-align: middle;
      overflow: hidden;
    }
    .col-name { width: 23%; }
    .col-pct { width: 7%; }
    body[data-format='a5'] .col-name { width: 21%; }
    body[data-format='a5'] .col-pct { width: 7%; }
    .h-name-head, .h-pct-head {
      background: var(--paper-subtle);
      font-size: 0.74em;
      font-weight: 700;
      padding: 3px 4px;
    }
    .h-name-head { text-align: left !important; padding-left: 5px; }
    .day-col {
      background: var(--paper-subtle);
      padding: 2px 0;
      font-weight: 600;
      line-height: 1.05;
    }
    .dh-d { font-size: 0.66em; font-family: var(--font-mono); }
    .dh-w { font-size: 0.56em; color: var(--ink-muted); }
    .day-col.wknd, .h-cell.wknd { background: var(--wknd-bg); }
    .h-name {
      text-align: left !important;
      padding: 3px 4px 3px 5px;
      line-height: 1.2;
    }
    .h-title {
      font-weight: 600;
      font-size: 0.78em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .h-sub {
      font-size: 0.62em;
      color: var(--ink-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .archived-pill {
      font-size: 0.78em;
      font-weight: 500;
      color: var(--ink-muted);
      border: 0.5px solid var(--border-strong);
      border-radius: 3px;
      padding: 0 2px;
    }
    .h-cell { padding: 2px 0; height: 22px; }
    body[data-format='a5'] .h-cell { height: 17px; }
    .h-dot {
      display: inline-block;
      width: 7px;
      height: 7px;
      border-radius: 50%;
    }
    body[data-format='a5'] .h-dot { width: 5.5px; height: 5.5px; }
    .h-val { font-family: var(--font-mono); font-size: 0.62em; font-weight: 600; }
    body[data-format='a5'] .h-val { font-size: 0.52em; }
    .h-empty { color: var(--border-strong); font-size: 0.72em; }
    .h-pct { font-family: var(--font-mono); font-size: 0.7em; font-weight: 700; color: var(--sage); background: var(--paper-subtle); }
    body[data-format='a5'] .dh-d { font-size: 0.56em; }
    body[data-format='a5'] .dh-w { font-size: 0.48em; }
    body[data-format='a5'] .h-title { font-size: 0.68em; }
    body[data-format='a5'] .h-sub { font-size: 0.54em; }
    body[data-format='a5'] .h-pct { font-size: 0.6em; }

    /* Reviews */
    .reviews-stack { display: flex; flex-direction: column; gap: 8px; }
    .review-card {
      border: 1px solid var(--border);
      border-left: 3px solid var(--sage);
      background: var(--paper-subtle);
      border-radius: 4px;
      padding: 8px 10px;
      break-inside: avoid;
    }
    .review-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; }
    .review-period { font-family: var(--font-serif); font-weight: 700; font-size: 0.98em; }
    .review-meta { font-family: var(--font-mono); font-size: 0.76em; color: var(--ink-muted); }
    .rev-grid { display: grid; grid-template-columns: 1fr; gap: 5px; font-size: 0.9em; }
    .rev-label { font-size: 0.76em; font-weight: 700; color: var(--ink-2); text-transform: uppercase; letter-spacing: 0.5px; }
    .rev-ai {
      margin-top: 7px;
      padding-top: 6px;
      border-top: 1px dashed var(--border-strong);
      font-size: 0.88em;
      color: var(--ink-2);
    }

    /* Daily Log & Entries */
    .days-stack { display: flex; flex-direction: column; gap: 11px; }
    .day-block {
      border-top: 1px solid var(--border-strong);
      padding-top: 6px;
      break-inside: avoid;
    }
    .day-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 5px;
    }
    .day-title {
      font-family: var(--font-serif);
      font-size: 1.04em;
      margin: 0;
      color: var(--ink);
    }
    .day-habit-badge {
      font-size: 0.74em;
      padding: 1px 6px;
      border-radius: 99px;
      background: var(--sage-bg);
      color: var(--sage);
      font-weight: 600;
    }
    .entries-list { display: flex; flex-direction: column; gap: 4px; }
    .entry-row { display: flex; align-items: flex-start; gap: 7px; padding: 2px 0; break-inside: avoid; }
    .entry-glyph {
      font-family: var(--font-mono);
      font-weight: 700;
      font-size: 1.08em;
      width: 15px;
      text-align: center;
      flex-shrink: 0;
      line-height: 1.35;
    }
    .st-done .entry-glyph { color: var(--sage); }
    .st-done .entry-title { color: var(--ink-2); }
    .st-migrated .entry-glyph { color: var(--ochre); }
    .st-scheduled .entry-glyph, .st-event .entry-glyph { color: var(--terracotta); }
    .st-cancelled .entry-glyph, .st-cancelled .entry-title, .st-cancelled .entry-note {
      color: var(--ink-muted);
      text-decoration: line-through;
    }
    .st-note .entry-glyph { color: var(--ink-muted); }
    .st-note .entry-title { font-style: italic; color: var(--ink-2); }

    .entry-body { flex: 1; min-width: 0; }
    .entry-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; }
    .mit-star { color: var(--terracotta); font-weight: 700; }
    .entry-time { font-family: var(--font-mono); font-size: 0.8em; color: var(--ink-2); font-weight: 600; }
    .entry-title { font-weight: 500; word-break: break-word; }
    .entry-badges { display: inline-flex; flex-wrap: wrap; gap: 3px; }
    .badge {
      font-size: 0.7em;
      padding: 0 5px;
      border-radius: 3px;
      border: 0.6px solid var(--border-strong);
      color: var(--ink-2);
      background: var(--paper-subtle);
    }
    .badge-prio { color: var(--terracotta); border-color: var(--terracotta); background: var(--terracotta-bg); }
    .badge-mig { color: var(--ochre); border-color: var(--ochre); background: var(--ochre-bg); }
    .entry-note {
      margin-top: 2px;
      font-size: 0.88em;
      color: var(--ink-2);
      padding-left: 7px;
      border-left: 1.5px solid var(--border-strong);
      word-break: break-word;
    }
    .subtask-list { list-style: none; margin: 3px 0 0; padding: 0 0 0 4px; font-size: 0.88em; }
    .subtask-list li { display: flex; align-items: baseline; gap: 5px; color: var(--ink-2); }
    .subtask-list li.sub-done span:last-child { text-decoration: line-through; color: var(--ink-muted); }
    .sub-box { font-family: var(--font-mono); font-size: 0.92em; }
    .future-block { margin-bottom: 12px; }
    .empty-note { text-align: center; padding: 28px 16px; color: var(--ink-muted); }

    /* Blank Handwritten Pages */
    .blank-pages-section { width: 100%; display: flex; flex-direction: column; gap: 18px; align-items: center; }
    .blank-page { display: flex; flex-direction: column; gap: 10px; }
    body[data-format='a5'] .blank-page { min-height: 188mm; }
    body[data-format='a4'] .blank-page { min-height: 255mm; }
    .bp-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 10px;
      border-bottom: 1.2px solid var(--ink);
      padding-bottom: 4px;
    }
    .bp-kicker { font-size: 0.68em; font-weight: 700; letter-spacing: 1.4px; color: var(--ink-muted); }
    .bp-title { font-family: var(--font-serif); font-size: 1.22em; margin: 2px 0 0; }
    .bp-pageno { font-family: var(--font-mono); font-size: 0.72em; color: var(--ink-muted); white-space: nowrap; flex-shrink: 0; }

    .dot-canvas {
      border: 0.8px solid var(--border);
      border-radius: 4px;
      background: transparent;
    }

    .bt-table { width: 100%; border-collapse: collapse; table-layout: fixed; background: var(--paper-bg); }
    .bt-col-name { width: 22%; }
    .bt-col-sum { width: 6%; }
    .bt-table th, .bt-table td { border: 0.6px solid var(--border-strong); text-align: center; }
    .bt-table th { font-size: 0.56em; background: var(--paper-subtle); padding: 3px 0; font-family: var(--font-mono); }
    .bt-th-name { text-align: left !important; padding-left: 4px !important; }
    .bt-name { text-align: left !important; padding-left: 3px; font-size: 0.72em; color: var(--ink-muted); height: 22px; }
    .bt-box, .bt-sum { height: 22px; }
    body[data-format='a5'] .bt-box, body[data-format='a5'] .bt-sum, body[data-format='a5'] .bt-name { height: 20px; }
    .bp-note-box { flex: 1; display: flex; flex-direction: column; gap: 4px; }
    .bp-note-label { font-size: 0.76em; font-weight: 700; color: var(--ink-2); }
    .bp-canvas-sm { flex: 1; min-height: 55mm; }

    .blank-daily-page { gap: 0; }
    .bd-minimal-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding-bottom: 5px;
      border-bottom: 0.8px solid var(--border-strong);
      font-family: var(--font-serif);
    }
    .bd-date { font-size: 0.95em; font-weight: 600; color: var(--ink); }
    .bd-meta { font-family: var(--font-mono); font-size: 0.74em; color: var(--ink-muted); }
    .bd-open-grid { flex: 1; }

    .br-boxes { display: grid; grid-template-columns: 1fr; gap: 8px; }
    .br-box { display: flex; flex-direction: column; gap: 3px; }
    .br-box-area { height: 26mm; }
    body[data-format='a5'] .br-box-area { height: 24mm; }
    .br-free-area { flex: 1; min-height: 62mm; }

    .diary-nb-stack { display: flex; flex-direction: column; gap: 10px; }
    .diary-nb-card {
      border: 0.8px solid var(--border);
      border-radius: 6px;
      padding: 10px 12px;
      background: var(--paper-bg);
      break-inside: avoid;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .diary-nb-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 0.6px dashed var(--border);
      padding-bottom: 4px;
    }
    .diary-nb-date { font-family: var(--font-mono); font-size: 0.78em; color: var(--ink-muted); font-weight: 600; }
    .diary-nb-emojis { font-size: 1em; letter-spacing: 2px; }
    .diary-nb-title { margin: 0; font-family: var(--font-serif); font-size: 1.05em; font-weight: 600; color: var(--ink); }
    .diary-nb-text { font-size: 0.92em; line-height: 1.62; color: var(--ink); }
    .diary-nb-text mark { padding: 0 2px; border-radius: 3px; }
    .diary-nb-figure { margin: 4px 0; text-align: center; break-inside: avoid; }
    .diary-nb-img { max-width: 100%; max-height: 110mm; border-radius: 5px; object-fit: contain; border: 0.6px solid var(--border); }

    /* Mobile responsive reading for A4 */
    @media screen and (max-width: 680px) {
      .notebook-wrap { padding: 0 6px; margin-top: 10px; }
      body[data-format='a4'] .notebook-sheet,
      body[data-format='a5'] .notebook-sheet {
        max-width: 100%;
        padding: 16px 13px;
        font-size: 14px;
      }
      body[data-format='a4'] .sheet-cover,
      body[data-format='a5'] .sheet-cover { min-height: auto; }
      .cover-stats { grid-template-columns: repeat(2, 1fr); }
      .key-grid { grid-template-columns: repeat(2, 1fr); }
      .habit-table { min-width: 620px; }
      .col-name { width: 130px; }
      .col-pct { width: 42px; }
      .h-title { font-size: 11px; }
      .dh-d { font-size: 10px; }
      .dh-w { font-size: 8.5px; }
      .h-val { font-size: 9.5px; }
      .h-pct { font-size: 10px; }
      .preview-toolbar { padding: 8px 10px; }
      .tb-title { width: 100%; }
    }

    /* Print Rules */
    @media print {
      html, body { background: var(--paper-bg) !important; }
      .preview-toolbar { display: none !important; }
      .notebook-wrap { margin: 0; padding: 0; gap: 0; }
      .notebook-sheet {
        max-width: none !important;
        width: 100% !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        padding: 0 !important;
        margin: 0 !important;
        min-height: auto !important;
        break-after: page;
      }
      .notebook-sheet:last-child { break-after: auto; }
      .blank-page { break-before: page; }
      .habit-scroll { overflow: visible !important; }
      .habit-table { min-width: 0 !important; width: 100% !important; }
      body[data-format='a5'] .notebook-sheet { font-size: 9.2pt; }
      body[data-format='a5'] .sheet-cover,
      body[data-format='a5'] .blank-page { min-height: 190mm !important; }
      body[data-format='a4'] .notebook-sheet { font-size: 10pt; }
      body[data-format='a4'] .sheet-cover { min-height: 265mm !important; }
    }
  </style>
</head>
<body data-format="${options.format}" data-paper="${options.paperTheme}" data-show-blanks="${options.includeBlankPages ? 'true' : 'false'}" data-filename="${escapeHtml(suggestedFilename)}">
  <div class="preview-toolbar" role="toolbar" aria-label="Thanh điều khiển xem trước sổ tay">
    <div class="tb-group">
      <span class="tb-title">•○ ${escapeHtml(bookTitle)}</span>
      <button type="button" class="tb-btn ${options.format === 'a4' ? 'active' : ''}" data-action="format" data-val="a4">A4 (Đọc ĐT/PC)</button>
      <button type="button" class="tb-btn ${options.format === 'a5' ? 'active' : ''}" data-action="format" data-val="a5">A5 (In sổ tay)</button>
    </div>
    <div class="tb-group">
      <button type="button" class="tb-btn ${options.paperTheme === 'warm' ? 'active' : ''}" data-action="paper" data-val="warm">Giấy kem BuJo</button>
      <button type="button" class="tb-btn ${options.paperTheme === 'clean' ? 'active' : ''}" data-action="paper" data-val="clean">Trắng tiết kiệm mực</button>
      ${
        blankPageCount > 0
          ? `<button type="button" class="tb-btn ${options.includeBlankPages ? 'active' : ''}" data-action="blanks">Trang viết tay (${blankPageCount})</button>`
          : ''
      }
      <button type="button" class="tb-btn tb-btn-primary" data-action="print">In / Lưu PDF</button>
      <button type="button" class="tb-btn" data-action="download">Tải .html</button>
    </div>
  </div>

  <main class="notebook-wrap">
    <!-- 1. Cover -->
    <section class="notebook-sheet sheet-cover">
      <div class="cover-frame">
        <div>
          <div class="cover-glyphs">• ○ — × &gt; &lt;</div>
          <div class="cover-kicker">BULLET JOURNAL ARCHIVE · BUJOHABIT</div>
          <h1 class="cover-title">${escapeHtml(bookTitle)}</h1>
          <div class="cover-range">${escapeHtml(dataset.range.label)}</div>
          ${authorName ? `<div class="cover-author">Tác giả: ${escapeHtml(authorName)}</div>` : ''}
        </div>

        <div>
          <div class="cover-stats">
            <div class="c-stat">
              <div class="c-stat-val">${populatedMonths.length}</div>
              <div class="c-stat-lbl">Tháng ghi chép</div>
            </div>
            <div class="c-stat">
              <div class="c-stat-val">${activeDatesCount}</div>
              <div class="c-stat-lbl">Ngày có nhật ký</div>
            </div>
            <div class="c-stat">
              <div class="c-stat-val">${doneTasks}/${totalTasks}</div>
              <div class="c-stat-lbl">Việc xong (${taskPct}%)</div>
            </div>
            <div class="c-stat">
              <div class="c-stat-val">${dataset.activeHabits.length}</div>
              <div class="c-stat-lbl">Thói quen</div>
            </div>
          </div>
          <div class="cover-foot">
            <span>Khổ thiết kế: ${options.format.toUpperCase()} dọc · Cũ → Mới</span>
            <span>Xuất ngày ${escapeHtml(exportedDateStr)}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. Index & Key -->
    <section class="notebook-sheet section-sheet sheet-index">
      <div class="sec-head">
        <div class="sec-kicker">INDEX &amp; KEY</div>
        <h2 class="sec-title">Mục lục &amp; Bảng ký hiệu BuJo</h2>
      </div>

      <h3 class="sub-heading">Mục lục</h3>
      <nav class="index-list">${indexLinks.join('') || '<div class="muted-line">Sổ chưa có dữ liệu.</div>'}</nav>

      <h3 class="sub-heading">Bảng ký hiệu (Key)</h3>
      <div class="key-grid">
        <div class="key-item"><span class="key-glyph">•</span><span>Việc đang mở</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--sage)">×</span><span>Việc hoàn thành</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--ochre)">&gt;</span><span>Đã dời ngày</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--terracotta)">&lt;</span><span>Future Log</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--ink-muted)">✕</span><span>Đã hủy</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--terracotta)">○</span><span>Sự kiện</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--sage)">●</span><span>Sự kiện xong</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--ink-muted)">—</span><span>Ghi chú</span></div>
        <div class="key-item"><span class="key-glyph" style="color:var(--terracotta)">★</span><span>Ưu tiên MIT</span></div>
      </div>
    </section>

    ${goalsSectionHtml}
    ${futureSectionHtml}
    ${emptyNoticeHtml}
    ${monthSectionsHtml.join('\n')}
    ${blankPagesHtml}
  </main>

  <script>
    (function () {
      var pageStyle = document.getElementById('dynamic-page-size');
      function applyFormat(fmt) {
        document.body.setAttribute('data-format', fmt);
        if (pageStyle) {
          pageStyle.textContent = fmt === 'a5'
            ? '@page { size: A5 portrait; margin: 8mm 9mm; }'
            : '@page { size: A4 portrait; margin: 12mm; }';
        }
        document.querySelectorAll('[data-action="format"]').forEach(function (btn) {
          btn.classList.toggle('active', btn.getAttribute('data-val') === fmt);
        });
      }
      function applyPaper(paper) {
        document.body.setAttribute('data-paper', paper);
        document.querySelectorAll('[data-action="paper"]').forEach(function (btn) {
          btn.classList.toggle('active', btn.getAttribute('data-val') === paper);
        });
      }
      document.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('.tb-btn') : null;
        if (!btn) return;
        var action = btn.getAttribute('data-action');
        if (action === 'format') {
          applyFormat(btn.getAttribute('data-val') || 'a4');
        } else if (action === 'paper') {
          applyPaper(btn.getAttribute('data-val') || 'warm');
        } else if (action === 'blanks') {
          var next = document.body.getAttribute('data-show-blanks') !== 'true';
          document.body.setAttribute('data-show-blanks', next ? 'true' : 'false');
          btn.classList.toggle('active', next);
        } else if (action === 'print') {
          window.print();
        } else if (action === 'download') {
          var htmlText = '<!doctype html>\\n' + document.documentElement.outerHTML;
          var blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = document.body.getAttribute('data-filename') || 'bujohabit-sotay.html';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        }
      });
    })();
  </script>
</body>
</html>`;
}

export function getNotebookFilename(
  dataset: ExportDataset,
  options: NotebookExportOptions
): string {
  const slug = slugifyFilenamePart(options.bookTitle || 'bujohabit');
  const suffix = buildExportFileSuffix(dataset.range);
  return `${slug}-sotay-${options.format}-${suffix}.html`;
}

export function openNotebookPreview(html: string, filename: string): { opened: boolean } {
  const win = window.open('', '_blank');
  if (!win) {
    downloadTextFile(filename, html, 'text/html;charset=utf-8');
    return { opened: false };
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  return { opened: true };
}

export function downloadNotebookHtml(
  dataset: ExportDataset,
  options: NotebookExportOptions
): string {
  const html = buildNotebookHtml(dataset, options);
  const filename = getNotebookFilename(dataset, options);
  downloadTextFile(filename, html, 'text/html;charset=utf-8');
  return filename;
}

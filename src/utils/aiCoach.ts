import {
  calcPeriodCompletionPct,
  computeGoalProgressPct,
  getCurrentStreak,
  type LogLookup,
} from '../db/calculations';
import type { GoalObjective, Habit, HabitLog, JournalEntry, KeyResult } from '../db/schema';
import { AI_CONFIG_STORAGE_KEY } from './constants';
import { addDays, getMondayOfWeek, getMonthDateRange, parseDateKey, toDateKey } from './date';

export type AiProviderId = 'deepseek' | 'openai' | 'gemini' | 'openrouter' | 'custom';

export interface AiProviderPreset {
  id: AiProviderId;
  label: string;
  defaultModel: string;
  suggestedModels: string[];
  endpoint: string;
  apiStyle: 'openai' | 'gemini';
  keyPlaceholder: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, AiProviderPreset> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    endpoint: 'https://api.deepseek.com/chat/completions',
    apiStyle: 'openai',
    keyPlaceholder: 'sk-...',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    endpoint: 'https://api.openai.com/v1/chat/completions',
    apiStyle: 'openai',
    keyPlaceholder: 'sk-proj-...',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
    apiStyle: 'gemini',
    keyPlaceholder: 'AIza...',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultModel: 'deepseek/deepseek-chat',
    suggestedModels: ['deepseek/deepseek-chat', 'openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku'],
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    apiStyle: 'openai',
    keyPlaceholder: 'sk-or-...',
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    defaultModel: 'deepseek-chat',
    suggestedModels: [],
    endpoint: '',
    apiStyle: 'openai',
    keyPlaceholder: 'API key...',
  },
};

export interface AiCoachConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  customEndpoint?: string;
}

export function loadAiConfig(): AiCoachConfig | null {
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiCoachConfig>;
    if (!parsed.provider || !parsed.apiKey) return null;
    const preset = AI_PROVIDER_PRESETS[parsed.provider] ?? AI_PROVIDER_PRESETS.deepseek;
    return {
      provider: preset.id,
      apiKey: parsed.apiKey.trim(),
      model: (parsed.model || preset.defaultModel).trim(),
      customEndpoint: parsed.customEndpoint?.trim() || '',
    };
  } catch {
    return null;
  }
}

export function saveAiConfig(cfg: AiCoachConfig | null): void {
  if (!cfg || !cfg.apiKey.trim()) {
    localStorage.removeItem(AI_CONFIG_STORAGE_KEY);
    return;
  }
  localStorage.setItem(
    AI_CONFIG_STORAGE_KEY,
    JSON.stringify({
      provider: cfg.provider,
      apiKey: cfg.apiKey.trim(),
      model: cfg.model.trim() || AI_PROVIDER_PRESETS[cfg.provider].defaultModel,
      customEndpoint: cfg.customEndpoint?.trim() || '',
    })
  );
}

export interface ReviewPromptContext {
  periodType: 'week' | 'month';
  periodKey: string;
  referenceDateKey: string;
  habits: Habit[];
  habitLogs: HabitLog[];
  logLookup: LogLookup;
  entries: JournalEntry[];
  goals: GoalObjective[];
  keyResults: KeyResult[];
  wins: string;
  lessons: string;
  nextFocus: string;
}

export function buildReviewPrompt(ctx: ReviewPromptContext): string {
  const ref = parseDateKey(ctx.referenceDateKey);
  const { startDate, endDate } =
    ctx.periodType === 'week'
      ? { startDate: getMondayOfWeek(ref), endDate: addDays(getMondayOfWeek(ref), 6) }
      : (() => {
          const r = getMonthDateRange(ref.getFullYear(), ref.getMonth());
          return { startDate: r.start, endDate: r.end };
        })();

  const startKey = toDateKey(startDate);
  const endKey = toDateKey(endDate);

  const activeHabits = ctx.habits.filter((h) => !h.deletedAt && !h.archived);
  const habitLines =
    activeHabits.length === 0
      ? ['- Chưa có thói quen nào.']
      : activeHabits.map((h) => {
          const pct = calcPeriodCompletionPct(h, ctx.logLookup, startDate, endDate, ref);
          const streak = getCurrentStreak(h, ctx.logLookup, ref);
          return `- ${h.name}: đạt ${pct}% kỳ này (chuỗi hiện tại: ${streak})`;
        });

  const periodEntries = ctx.entries.filter(
    (e) => !e.deletedAt && e.dateKey && e.dateKey >= startKey && e.dateKey <= endKey
  );
  const periodTasks = periodEntries.filter((e) => e.type === 'task');
  const doneTasks = periodTasks.filter((e) => e.status === 'done');
  const openTasks = periodTasks.filter((e) => e.status === 'open');
  const migratedTasks = periodTasks.filter((e) => e.status === 'migrated');
  const repeatedDelays = ctx.entries.filter(
    (e) => !e.deletedAt && e.type === 'task' && e.status === 'open' && e.migrationCount >= 3
  );

  const activeGoals = ctx.goals.filter((g) => !g.deletedAt && g.status === 'active');
  const goalLines =
    activeGoals.length === 0
      ? ['- Chưa có mục tiêu OKR.']
      : activeGoals.map((g) => {
          const pct = computeGoalProgressPct(g, ctx.keyResults, ctx.habits, ctx.habitLogs, ctx.entries);
          return `- ${g.title} (${g.periodKey}): ${pct}%`;
        });

  const periodLabel = ctx.periodType === 'week' ? `Tuần ${ctx.periodKey}` : `Tháng ${ctx.periodKey}`;

  return [
    `Hãy đóng vai một cố vấn Bullet Journal & xây dựng thói quen ngắn gọn, thực tế, nói tiếng Việt tự nhiên.`,
    `Dưới đây là dữ liệu ${periodLabel} (${startKey} đến ${endKey}) của tôi:`,
    '',
    '1. THÓI QUEN:',
    ...habitLines,
    '',
    '2. CÔNG VIỆC (RAPID LOG):',
    `- Hoàn thành: ${doneTasks.length}/${periodTasks.length} việc | Đang mở: ${openTasks.length} | Đã dời (>): ${migratedTasks.length}`,
    ...(repeatedDelays.length > 0
      ? [
          `- Việc bị dời >= 3 lần (nguy cơ trì hoãn): ${repeatedDelays
            .slice(0, 5)
            .map((t) => `"${t.title}" (${t.migrationCount} lần)`)
            .join(', ')}`,
        ]
      : ['- Không có việc nào bị dời quá 3 lần.']),
    '',
    '3. MỤC TIÊU (GOALS / OKR):',
    ...goalLines,
    '',
    '4. TỰ PHẢN TƯ CỦA TÔI:',
    `- Làm tốt nhất: ${ctx.wins.trim() || '(chưa ghi)'}`,
    `- Bài học / vướng mắc: ${ctx.lessons.trim() || '(chưa ghi)'}`,
    `- Trọng tâm kỳ tới: ${ctx.nextFocus.trim() || '(chưa ghi)'}`,
    '',
    'Hãy nhận xét súc tích (dưới 250 từ) theo đúng 4 mục ngắn gọn, đánh số 1–4:',
    '1) Điểm sáng đáng giữ vững',
    '2) Điểm nghẽn / thói quen hoặc việc dễ trượt',
    '3) Gợi ý điều chỉnh cụ thể (chia nhỏ việc trì hoãn hoặc đổi lịch/tần suất)',
    '4) 1 trọng tâm ưu tiên nhất cho kỳ tới',
  ].join('\n');
}

export async function requestAiReview(
  config: AiCoachConfig,
  prompt: string
): Promise<string> {
  const preset = AI_PROVIDER_PRESETS[config.provider] ?? AI_PROVIDER_PRESETS.deepseek;
  const model = config.model.trim() || preset.defaultModel;

  if (preset.apiStyle === 'gemini') {
    const url = `${preset.endpoint}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(
      config.apiKey.trim()
    )}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.6 },
      }),
    });
    if (!res.ok) {
      throw new Error(await formatApiError(res));
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!text) throw new Error('AI không trả về nội dung nhận xét.');
    return text;
  }

  // OpenAI-compatible API (DeepSeek, OpenAI, OpenRouter, Custom)
  const endpoint =
    config.provider === 'custom'
      ? (config.customEndpoint || '').trim()
      : preset.endpoint;
  if (!endpoint) {
    throw new Error('Vui lòng nhập Endpoint URL cho nhà cung cấp Custom.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${config.apiKey.trim()}`,
  };
  if (config.provider === 'openrouter') {
    headers['HTTP-Referer'] = window.location.origin;
    headers['X-Title'] = 'BuJoHabit';
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'Bạn là cố vấn Bullet Journal & Habit Coach tối giản, sâu sắc, thực tế. Luôn trả lời bằng tiếng Việt súc tích, không lan man.',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.6,
    }),
  });

  if (!res.ok) {
    throw new Error(await formatApiError(res));
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error('AI không trả về nội dung nhận xét.');
  return content;
}

async function formatApiError(res: Response): Promise<string> {
  if (res.status === 401) return 'API Key không hợp lệ hoặc đã hết hạn (HTTP 401).';
  if (res.status === 402) return 'Tài khoản API hết số dư (HTTP 402). Vui lòng kiểm tra balance.';
  if (res.status === 429) return 'Quá giới hạn tần suất gọi API (HTTP 429). Thử lại sau ít phút.';
  try {
    const body = (await res.json()) as { error?: { message?: string }; message?: string };
    const msg = body.error?.message || body.message;
    if (msg) return `Lỗi API (${res.status}): ${msg}`;
  } catch {
    // ignore parse failure
  }
  return `Lỗi kết nối AI (HTTP ${res.status}).`;
}

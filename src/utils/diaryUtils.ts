import type { DiaryBlock, DiaryEntry, MediaBlobRecord } from '../db/schema';

export interface DiaryColorOption {
  id: string;
  label: string;
  hex: string;
}

export const DIARY_TEXT_COLORS: DiaryColorOption[] = [
  { id: 'terracotta', label: 'Đất nung', hex: '#C85D4B' },
  { id: 'sky', label: 'Xanh mực', hex: '#3E82B5' },
  { id: 'sage', label: 'Xanh rêu', hex: '#2F7D6C' },
  { id: 'purple', label: 'Mận nhạt', hex: '#84659E' },
  { id: 'rose', label: 'Hồng gạch', hex: '#B85C7A' },
];

export type DiaryHighlightId = 'yellow' | 'peach' | 'mint' | 'sky';

export const DIARY_HIGHLIGHT_COLORS: Array<{
  id: DiaryHighlightId;
  label: string;
  hex: string;
}> = [
  { id: 'yellow', label: 'Vàng phấn', hex: '#FEF08A' },
  { id: 'peach', label: 'Cam đào', hex: '#FCD5CE' },
  { id: 'mint', label: 'Bạc hà', hex: '#C7EFE0' },
  { id: 'sky', label: 'Xanh mây', hex: '#CBE4FA' },
];

const HIGHLIGHT_BY_ID = new Map<string, string>(
  DIARY_HIGHLIGHT_COLORS.map((c) => [c.id, c.hex])
);

const HIGHLIGHT_ID_BY_HEX = new Map<string, DiaryHighlightId>(
  DIARY_HIGHLIGHT_COLORS.map((c) => [c.hex.toLowerCase(), c.id])
);

export const DIARY_EMOJI_GROUPS: Array<{ label: string; emojis: string[] }> = [
  {
    label: 'Tâm trạng',
    emojis: ['😊', '🥰', '😌', '🤩', '🥳', '🤔', '😴', '😢', '😰', '😤', '🤗', '😅'],
  },
  {
    label: 'Hoạt động',
    emojis: ['☕', '📖', '🚶', '🏃', '🍳', '🍽️', '🎬', '🎵', '💻', '🛒', '✈️', '🏋️'],
  },
  {
    label: 'Khoảnh khắc',
    emojis: ['❤️', '✨', '🌸', '☀️', '🌧️', '🌙', '🎂', '🎁', '📸', '🏠', '👨‍👩‍👧', '🍀'],
  },
];

function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&amp;/gi, '&');
}

export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/.exec(
    trimmed
  );
  if (rgbMatch) {
    const toHex = (s: string) =>
      Math.max(0, Math.min(255, Number(s))).toString(16).padStart(2, '0');
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`.toUpperCase();
  }
  return null;
}

function getAttr(attrStr: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const match = re.exec(attrStr);
  if (!match) return null;
  return decodeBasicEntities(match[1] ?? match[2] ?? match[3] ?? '');
}

function parseStyleProp(styleStr: string, prop: string): string | null {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  const match = re.exec(styleStr);
  return match ? match[1].trim() : null;
}

function findLastIndexMatch(arr: string[], pred: (item: string) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

/**
 * Pure TypeScript sanitizer (no DOMParser dependency, works in both browser and Node/Vitest).
 * Allows ONLY: <u>, <br/>, <span style="color:#RRGGBB">, <mark data-hl="..." style="background-color:#RRGGBB;color:#1C1B18">.
 * Strips script/style/iframe/img/on* attributes/javascript: URLs and unwraps other tags safely.
 */
export function sanitizeDiaryHtml(rawHtml: string): string {
  if (!rawHtml) return '';

  // Remove dangerous container elements completely along with their contents
  let cleaned = rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/\r\n|\r/g, '\n');

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  const openStack: string[] = [];
  const out: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const appendText = (chunk: string) => {
    if (!chunk) return;
    const decoded = decodeBasicEntities(chunk);
    const escaped = escapeText(decoded).replace(/\n/g, '<br/>');
    out.push(escaped);
  };

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      appendText(cleaned.slice(lastIndex, match.index));
    }
    lastIndex = tokenRe.lastIndex;

    const isClose = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrs = match[3] || '';

    if (tag === 'br') {
      if (!isClose) out.push('<br/>');
      continue;
    }

    if (tag === 'u') {
      if (!isClose) {
        out.push('<u>');
        openStack.push('u');
      } else {
        const idx = openStack.lastIndexOf('u');
        if (idx !== -1) {
          while (openStack.length > idx) {
            out.push(`</${openStack.pop()}>`);
          }
        }
      }
      continue;
    }

    if (tag === 'span') {
      if (!isClose) {
        const styleAttr = getAttr(attrs, 'style') || '';
        const rawColor = parseStyleProp(styleAttr, 'color');
        const hex = rawColor ? normalizeHexColor(rawColor) : null;
        if (hex) {
          out.push(`<span style="color:${hex}">`);
          openStack.push('span');
        } else {
          // Track unstyled span as empty marker so closing tag stays balanced
          openStack.push('');
        }
      } else {
        const idx = findLastIndexMatch(openStack, (t) => t === 'span' || t === '');
        if (idx !== -1) {
          while (openStack.length > idx) {
            const popped = openStack.pop();
            if (popped) out.push(`</${popped}>`);
          }
        }
      }
      continue;
    }

    if (tag === 'font') {
      // Some browsers emit <font color="#..."> from execCommand('foreColor')
      if (!isClose) {
        const rawColor = getAttr(attrs, 'color') || '';
        const hex = rawColor ? normalizeHexColor(rawColor) : null;
        if (hex) {
          out.push(`<span style="color:${hex}">`);
          openStack.push('span');
        } else {
          openStack.push('');
        }
      } else {
        const idx = findLastIndexMatch(openStack, (t) => t === 'span' || t === '');
        if (idx !== -1) {
          while (openStack.length > idx) {
            const popped = openStack.pop();
            if (popped) out.push(`</${popped}>`);
          }
        }
      }
      continue;
    }

    if (tag === 'mark') {
      if (!isClose) {
        const rawHl = (getAttr(attrs, 'data-hl') || '').toLowerCase();
        const styleAttr = getAttr(attrs, 'style') || '';
        const rawBg = parseStyleProp(styleAttr, 'background-color') || parseStyleProp(styleAttr, 'background');
        const normalizedBg = rawBg ? normalizeHexColor(rawBg) : null;

        let hlId: DiaryHighlightId | undefined;
        let hlHex: string | undefined;

        if (HIGHLIGHT_BY_ID.has(rawHl)) {
          hlId = rawHl as DiaryHighlightId;
          hlHex = HIGHLIGHT_BY_ID.get(hlId);
        } else if (normalizedBg && HIGHLIGHT_ID_BY_HEX.has(normalizedBg.toLowerCase())) {
          hlId = HIGHLIGHT_ID_BY_HEX.get(normalizedBg.toLowerCase());
          hlHex = hlId ? HIGHLIGHT_BY_ID.get(hlId) : undefined;
        }

        if (hlId && hlHex) {
          out.push(`<mark data-hl="${hlId}" style="background-color:${hlHex};color:#1C1B18">`);
          openStack.push('mark');
        } else {
          openStack.push('');
        }
      } else {
        const idx = findLastIndexMatch(openStack, (t) => t === 'mark' || t === '');
        if (idx !== -1) {
          while (openStack.length > idx) {
            const popped = openStack.pop();
            if (popped) out.push(`</${popped}>`);
          }
        }
      }
      continue;
    }

    if (tag === 'div' || tag === 'p' || tag === 'li') {
      if (isClose) {
        while (openStack.length > 0) {
          const popped = openStack.pop();
          if (popped) out.push(`</${popped}>`);
        }
        out.push('<br/>');
      } else if (out.length > 0 && out[out.length - 1] !== '<br/>') {
        const prev = out[out.length - 1];
        if (!prev.endsWith('<br/>')) {
          while (openStack.length > 0) {
            const popped = openStack.pop();
            if (popped) out.push(`</${popped}>`);
          }
          out.push('<br/>');
        }
      }
      continue;
    }

    // Disallowed tags (img, a, b, i, svg, etc.) are dropped while preserving inner text
  }

  if (lastIndex < cleaned.length) {
    appendText(cleaned.slice(lastIndex));
  }

  // Close any dangling allowed tags
  while (openStack.length > 0) {
    const popped = openStack.pop();
    if (popped) out.push(`</${popped}>`);
  }

  // Collapse stray trailing <br/> introduced by closing div/p wrappers
  return out
    .join('')
    .replace(/^(?:<br\/>)+/i, '')
    .replace(/(?:<br\/>)+$/i, '')
    .replace(/(?:<br\/>){4,}/gi, '<br/><br/><br/>');
}

export function diaryHtmlToPlainText(html: string): string {
  if (!html) return '';
  const withNewlines = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeBasicEntities(withNewlines).replace(/\u00a0/g, ' ').trim();
}

export function diaryBlocksToPlainText(blocks: DiaryBlock[]): string {
  return blocks
    .filter((b): b is { id: string; kind: 'text'; html: string } => b.kind === 'text')
    .map((b) => diaryHtmlToPlainText(b.html))
    .filter(Boolean)
    .join('\n');
}

export function getDiaryPreviewTitle(entry: Pick<DiaryEntry, 'title' | 'blocks'>): string {
  const cleanTitle = entry.title.trim();
  if (cleanTitle) return cleanTitle;
  const plain = diaryBlocksToPlainText(entry.blocks);
  const firstLine = plain.split(/\n+/).find((l) => l.trim().length > 0);
  if (firstLine) return firstLine.trim();
  const hasImage = entry.blocks.some((b) => b.kind === 'image');
  return hasImage ? 'Ảnh kỷ niệm' : 'Nhật ký';
}

export function getDiaryExcerpt(
  entry: Pick<DiaryEntry, 'title' | 'blocks'>,
  maxLen = 140
): string {
  const plain = diaryBlocksToPlainText(entry.blocks).replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  if (plain.length <= maxLen) return plain;
  return plain.slice(0, maxLen).trimEnd() + '…';
}

export function getDiaryMediaIds(entry: Pick<DiaryEntry, 'blocks'>): string[] {
  return entry.blocks
    .filter((b): b is { id: string; kind: 'image'; mediaId: string; caption?: string } => b.kind === 'image')
    .map((b) => b.mediaId);
}

/**
 * Returns true if the string is a pure emoji/pictograph token (no letters or digits).
 */
export function isSingleEmojiToken(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  return /\p{Extended_Pictographic}/u.test(s) && !/[\p{L}\p{N}]/u.test(s);
}

/**
 * Splits a string of pure emojis (e.g. "😊❤️✨") into individual grapheme tokens.
 * If the user typed a short text label (e.g. "Đầu năm bình an"), preserves it as one trimmed pill.
 */
export function parseEmojiTokens(raw: string): string[] {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (!clean) return [];
  if (isSingleEmojiToken(clean)) {
    const Seg = (Intl as unknown as { Segmenter?: new (loc?: string, opts?: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
    if (Seg) {
      const seg = new Seg(undefined, { granularity: 'grapheme' });
      return Array.from(seg.segment(clean), (x) => x.segment.trim()).filter(Boolean);
    }
    return Array.from(clean).filter((ch) => ch.trim().length > 0);
  }
  return [clean.slice(0, 32)];
}

/**
 * Picks compact emoji icons for tight spaces (calendar cells, 1-line daily shortcut),
 * avoiding long text labels overflowing narrow cells.
 */
export function getDiaryCalendarEmojis(emojis: string[] | undefined, maxCount = 2): string[] {
  if (!emojis || emojis.length === 0) return [];
  return emojis.filter((em) => isSingleEmojiToken(em)).slice(0, maxCount);
}

export function isDiaryDraftEmpty(
  title: string,
  emojis: string[],
  blocks: DiaryBlock[]
): boolean {
  if (title.trim().length > 0) return false;
  if (emojis.length > 0) return false;
  for (const b of blocks) {
    if (b.kind === 'image') return false;
    if (diaryHtmlToPlainText(b.html).length > 0) return false;
  }
  return true;
}

export function mediaRecordToDataUrl(media: Pick<MediaBlobRecord, 'mimeType' | 'dataBase64'>): string {
  return `data:${media.mimeType};base64,${media.dataBase64}`;
}

function estimateBase64Bytes(base64: string): number {
  const len = base64.length;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

async function loadImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => bitmap.close(),
    };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc file ảnh'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function compressImageFile(
  file: File,
  options?: { maxDimension?: number; targetBytes?: number }
): Promise<{
  mimeType: string;
  dataBase64: string;
  byteSize: number;
  width: number;
  height: number;
}> {
  const maxDim = options?.maxDimension ?? 1280;
  const targetBytes = options?.targetBytes ?? 200 * 1024;
  const src = await loadImageSource(file);

  try {
    const scale = Math.min(1, maxDim / Math.max(src.width, src.height, 1));
    const width = Math.max(1, Math.round(src.width * scale));
    const height = Math.max(1, Math.round(src.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Không thể khởi tạo canvas nén ảnh');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    src.draw(ctx, width, height);

    const qualities = [0.82, 0.72, 0.62, 0.52];
    const probeWebp = canvas.toDataURL('image/webp', 0.8);
    const mimeType = probeWebp.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';

    let chosenBase64 = '';
    let chosenBytes = 0;

    for (const q of qualities) {
      const dataUrl = canvas.toDataURL(mimeType, q);
      const commaIdx = dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      const bytes = estimateBase64Bytes(b64);
      chosenBase64 = b64;
      chosenBytes = bytes;
      if (bytes <= targetBytes) break;
    }

    return {
      mimeType,
      dataBase64: chosenBase64,
      byteSize: chosenBytes,
      width,
      height,
    };
  } finally {
    src.cleanup();
  }
}

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveMediaBlob, softDeleteDiaryEntry, upsertDiaryEntry } from '../db/actions';
import { db, type DiaryEntry, type MediaBlobRecord } from '../db/schema';
import type { SyncProvider } from '../sync/githubProvider';
import { syncManager } from '../sync/syncManager';
import { SYNC_CONFIG_STORAGE_KEY } from '../utils/constants';
import {
  diaryBlocksToPlainText,
  getDiaryCalendarEmojis,
  getDiaryExcerpt,
  getDiaryPreviewTitle,
  isDiaryDraftEmpty,
  isSingleEmojiToken,
  parseEmojiTokens,
  sanitizeDiaryHtml,
} from '../utils/diaryUtils';
import {
  collectExportDataset,
  DEFAULT_BLANK_PAGES,
  resolveDateRange,
  type ExportRawSnapshot,
} from '../utils/exportCommon';
import { buildNotebookHtml } from '../utils/exportNotebookHtml';

function makeLocalStorageStub() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

describe('Diary Rich-Text Sanitizer & Helpers', () => {
  it('keeps <u>, safe hex colors, allowed highlights, and <br/> while converting rgb()', () => {
    const input =
      'Hôm nay <u>rất vui</u> cùng <span style="color: rgb(200, 93, 75)">Anna</span>!<br>Mình <mark data-hl="yellow" style="background-color:#FEF08A;color:#000">ghi nhớ</mark> mãi.';
    const out = sanitizeDiaryHtml(input);
    expect(out).toContain('<u>rất vui</u>');
    expect(out).toContain('<span style="color:#C85D4B">Anna</span>');
    expect(out).toContain('<br/>');
    expect(out).toContain('<mark data-hl="yellow" style="background-color:#FEF08A;color:#1C1B18">ghi nhớ</mark>');
  });

  it('strips scripts, styles, iframes, img tags, event handlers, javascript: URLs, and unknown tags', () => {
    const malicious =
      '<script>alert(1)</script><style>body{display:none}</style><iframe src="https://evil.test"></iframe>' +
      '<img src="x" onerror="alert(2)">' +
      '<a href="javascript:alert(3)" onclick="hack()">Bấm</a> ' +
      '<span style="color:expression(alert(4))">chữ</span> ' +
      '<mark data-hl="evil" style="background-color:#FF00FF">độc</mark>';
    const out = sanitizeDiaryHtml(malicious);
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toMatch(/<style/i);
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toMatch(/<img/i);
    expect(out).not.toMatch(/onerror/i);
    expect(out).not.toMatch(/onclick/i);
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/expression/i);
    expect(out).toContain('Bấm');
    expect(out).toContain('chữ');
    expect(out).toContain('độc');
  });

  it('handles div/p boundaries, unclosed tags, and computes preview helpers accurately', () => {
    const clean = sanitizeDiaryHtml('<div>Dòng 1</div><p><u>Dòng 2</p>');
    expect(clean).toBe('Dòng 1<br/><u>Dòng 2</u>');

    const entry: DiaryEntry = {
      id: '2027-01-01',
      dateKey: '2027-01-01',
      monthKey: '2027-01',
      title: '',
      emojis: ['😊'],
      blocks: [
        { id: 'b1', kind: 'text', html: 'Buổi sáng <u>ấm áp</u> đầu năm<br/>Uống trà xanh' },
        { id: 'b2', kind: 'image', mediaId: 'img_1' },
      ],
      createdAt: '2027-01-01T00:00:00Z',
      updatedAt: '2027-01-01T00:00:00Z',
    };
    expect(getDiaryPreviewTitle(entry)).toBe('Buổi sáng ấm áp đầu năm');
    expect(diaryBlocksToPlainText(entry.blocks)).toContain('Uống trà xanh');
    expect(getDiaryExcerpt(entry, 20)).toBe('Buổi sáng ấm áp đầu…');
    expect(isDiaryDraftEmpty('', [], [{ id: 't1', kind: 'text', html: '<br/>' }])).toBe(true);
    expect(isDiaryDraftEmpty('', [], [{ id: 'i1', kind: 'image', mediaId: 'm1' }])).toBe(false);
  });

  it('distinguishes pure emojis from text tags and splits multi-emoji input cleanly', () => {
    expect(isSingleEmojiToken('😊')).toBe(true);
    expect(isSingleEmojiToken('👨‍👩‍👧')).toBe(true);
    expect(isSingleEmojiToken('Đầu năm bình an')).toBe(false);
    expect(parseEmojiTokens('😊☕✨')).toEqual(['😊', '☕', '✨']);
    expect(parseEmojiTokens('  Đầu năm   bình an  ')).toEqual(['Đầu năm bình an']);
    expect(getDiaryCalendarEmojis(['😊', 'Đầu năm bình an', '☕', '✨'], 2)).toEqual(['😊', '☕']);
  });
});

describe('Diary & Media Dexie v2 Actions + Sync Manager', () => {
  const storageStub = makeLocalStorageStub();

  beforeEach(async () => {
    vi.stubGlobal('localStorage', storageStub);
    storageStub.clear();
    await db.diaryEntries.clear();
    await db.mediaBlobs.clear();
    await db.syncState.clear();
  });

  it('sanitizes HTML on upsert, marks diary/media shards dirty, and soft-deletes cleanly', async () => {
    const media = await saveMediaBlob({
      id: 'img_test_1',
      monthKey: '2027-01',
      mimeType: 'image/webp',
      dataBase64: 'UklGRg==',
      byteSize: 4,
      width: 100,
      height: 100,
    });
    expect(media.id).toBe('img_test_1');

    const saved = await upsertDiaryEntry({
      dateKey: '2027-01-05',
      title: 'Ngày nắng đẹp',
      emojis: ['☀️', '😊', '😊'],
      blocks: [
        { id: 't1', kind: 'text', html: '<script>x()</script><u>Tuyệt vời</u>' },
        { id: 'i1', kind: 'image', mediaId: 'img_test_1' },
      ],
    });
    expect(saved.emojis).toEqual(['☀️', '😊']);
    expect((saved.blocks[0] as { kind: 'text'; html: string }).html).toBe('<u>Tuyệt vời</u>');

    const st = await db.syncState.get('github');
    expect(st?.dirtyFiles).toContain('media/2027-01/img_test_1.webp');
    expect(st?.dirtyFiles).toContain('diary/2027-01.json');

    await softDeleteDiaryEntry('2027-01-05');
    const deleted = await db.diaryEntries.get('2027-01-05');
    expect(deleted?.deletedAt).toBeTruthy();
  });

  it('merges diary/YYYY-MM.json via LWW, uploads binary media once, respects syncMedia=false, and lazy-loads media', async () => {
    await saveMediaBlob({
      id: 'img_local',
      monthKey: '2027-01',
      mimeType: 'image/webp',
      dataBase64: 'QUJDRA==',
      byteSize: 4,
      width: 80,
      height: 80,
    });
    await upsertDiaryEntry({
      dateKey: '2027-01-02',
      title: 'Bài máy A',
      emojis: ['☕'],
      blocks: [{ id: 't1', kind: 'text', html: 'Nội dung A' }],
    });

    const remoteDiary: DiaryEntry = {
      id: '2027-01-03',
      dateKey: '2027-01-03',
      monthKey: '2027-01',
      title: 'Bài máy B',
      emojis: ['🌸'],
      blocks: [{ id: 't2', kind: 'text', html: 'Nội dung B' }],
      createdAt: '2027-01-03T08:00:00Z',
      updatedAt: '2027-01-03T09:00:00Z',
      deletedAt: null,
    };

    const committedBinaries: Array<Record<string, string> | undefined> = [];
    let remoteFiles: Record<string, string> = { 'diary/2027-01.json': 'sha_diary_b' };

    const mockProvider: SyncProvider = {
      testConnection: async () => ({ ok: true, repoFullName: 'toitenteo/bujo-data', isPrivate: true }),
      getRemoteTree: async () => ({ commitSha: 'c1', treeSha: 't1', files: { ...remoteFiles } }),
      readBlobText: async (sha) => {
        if (sha === 'sha_diary_b') {
          return JSON.stringify({ schemaVersion: 2, monthKey: '2027-01', entries: [remoteDiary] });
        }
        return '{}';
      },
      readBlobBase64: async (sha) => {
        if (sha === 'sha_remote_img') return 'UkVNT1RF';
        return '';
      },
      commitFiles: async (_p, _t, files, _m, binaryFiles) => {
        committedBinaries.push(binaryFiles);
        const fileShas: Record<string, string> = {};
        for (const k of Object.keys(files)) fileShas[k] = `sha_${k}`;
        for (const k of Object.keys(binaryFiles ?? {})) fileShas[k] = `sha_${k}`;
        remoteFiles = { ...remoteFiles, ...fileShas };
        return { commitSha: 'c2', fileShas };
      },
      getRecentCommits: async () => [],
    };

    // 1st sync: merges remote diary + uploads img_local once
    const ok1 = await syncManager.syncNow('pull-and-push', mockProvider);
    expect(ok1).toBe(true);
    expect(committedBinaries[0]).toEqual({ 'media/2027-01/img_local.webp': 'QUJDRA==' });
    const allDiary = await db.diaryEntries.toArray();
    expect(allDiary.map((d) => d.id).sort()).toEqual(['2027-01-02', '2027-01-03']);

    // 2nd sync: img_local is already on remote and not dirty -> NOT re-uploaded
    const ok2 = await syncManager.syncNow('pull-and-push', mockProvider);
    expect(ok2).toBe(true);
    expect(committedBinaries.length).toBe(1);

    // syncMedia = false skips uploading new local media
    storageStub.setItem(
      SYNC_CONFIG_STORAGE_KEY,
      JSON.stringify({ owner: 'a', repo: 'b', branch: 'main', token: 't', autoSync: true, syncMedia: false })
    );
    await saveMediaBlob({
      id: 'img_no_sync',
      monthKey: '2027-01',
      mimeType: 'image/jpeg',
      dataBase64: 'Tk9TWU5D',
      byteSize: 6,
      width: 50,
      height: 50,
    });
    const ok3 = await syncManager.syncNow('pull-and-push', mockProvider);
    expect(ok3).toBe(true);
    expect(committedBinaries[1]).toBeUndefined();

    // ensureMediaLoaded lazily downloads remote image & caches locally without marking dirty
    storageStub.setItem(
      SYNC_CONFIG_STORAGE_KEY,
      JSON.stringify({ owner: 'a', repo: 'b', branch: 'main', token: 't', autoSync: true, syncMedia: true })
    );
    remoteFiles['media/2027-01/img_from_phone.webp'] = 'sha_remote_img';
    const loaded = await syncManager.ensureMediaLoaded('img_from_phone', mockProvider);
    expect(loaded?.dataBase64).toBe('UkVNT1RF');
    expect(loaded?.mimeType).toBe('image/webp');
    const cached = await db.mediaBlobs.get('img_from_phone');
    expect(cached?.dataBase64).toBe('UkVNT1RF');
    const afterLazySt = await db.syncState.get('github');
    expect(afterLazySt?.dirtyFiles).not.toContain('media/2027-01/img_from_phone.webp');
  });
});

describe('Notebook HTML Export with Diary & Photos', () => {
  it('includes sanitized diary rich text and embedded images when includeDiary is true, and omits when false', () => {
    const media: MediaBlobRecord = {
      id: 'img_nb_1',
      monthKey: '2027-01',
      mimeType: 'image/webp',
      dataBase64: 'UklGRg==',
      byteSize: 4,
      width: 100,
      height: 100,
      createdAt: '2027-01-02T00:00:00Z',
      updatedAt: '2027-01-02T00:00:00Z',
    };
    const diary: DiaryEntry = {
      id: '2027-01-02',
      dateKey: '2027-01-02',
      monthKey: '2027-01',
      title: 'Kỷ niệm đầu năm',
      emojis: ['🥳', '📸'],
      blocks: [
        {
          id: 'b1',
          kind: 'text',
          html: '<script>evil()</script>Ngày <mark data-hl="yellow" style="background-color:#FEF08A;color:#1C1B18">đáng nhớ</mark>',
        },
        { id: 'b2', kind: 'image', mediaId: 'img_nb_1' },
      ],
      createdAt: '2027-01-02T00:00:00Z',
      updatedAt: '2027-01-02T00:00:00Z',
    };

    const snap: ExportRawSnapshot = {
      habits: [],
      habitLogs: [],
      entries: [],
      goals: [],
      keyResults: [],
      reviews: [],
      diaryEntries: [diary],
      mediaBlobs: [media],
    };

    const range = resolveDateRange('all', '', '', snap, new Date(2027, 0, 5));
    expect(range.startDate).toBe('2027-01-02');
    const dataset = collectExportDataset(snap, range, '2027-01-05T08:00:00Z');

    const htmlWith = buildNotebookHtml(dataset, {
      format: 'a4',
      paperTheme: 'warm',
      includeAiFeedback: false,
      includeDiary: true,
      includeBlankPages: false,
      blankPages: DEFAULT_BLANK_PAGES,
      bookTitle: 'Sổ 2027',
      authorName: '',
    });
    expect(htmlWith).toContain('Nhật ký &amp; Ảnh');
    expect(htmlWith).toContain('Kỷ niệm đầu năm');
    expect(htmlWith).toContain('data-hl="yellow"');
    expect(htmlWith).toContain('data:image/webp;base64,UklGRg==');
    expect(htmlWith).not.toContain('<script>evil()</script>');

    const htmlWithout = buildNotebookHtml(dataset, {
      format: 'a4',
      paperTheme: 'warm',
      includeAiFeedback: false,
      includeDiary: false,
      includeBlankPages: false,
      blankPages: DEFAULT_BLANK_PAGES,
      bookTitle: 'Sổ 2027',
      authorName: '',
    });
    expect(htmlWithout).not.toContain('Kỷ niệm đầu năm');
    expect(htmlWithout).not.toContain('data:image/webp;base64,UklGRg==');
  });
});

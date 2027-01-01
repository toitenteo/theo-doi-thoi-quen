import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Highlighter,
  ImagePlus,
  Loader2,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import { saveMediaBlob, softDeleteDiaryEntry, upsertDiaryEntry } from '../../db/actions';
import type { DiaryBlock, DiaryEntry } from '../../db/schema';
import { formatDateViLong, uid } from '../../utils/date';
import {
  compressImageFile,
  DIARY_EMOJI_GROUPS,
  DIARY_HIGHLIGHT_COLORS,
  DIARY_TEXT_COLORS,
  isDiaryDraftEmpty,
  isSingleEmojiToken,
  parseEmojiTokens,
  sanitizeDiaryHtml,
  type DiaryHighlightId,
} from '../../utils/diaryUtils';
import { DiaryImage } from './DiaryImage';

interface DiaryEditorModalProps {
  open: boolean;
  dateKey: string;
  existingEntry: DiaryEntry | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function makeTextBlock(html = ''): DiaryBlock {
  return { id: uid('tb'), kind: 'text', html: sanitizeDiaryHtml(html) };
}

/**
 * Ensures blocks always start with a text block and every image block
 * is immediately followed by a text block so the user can always type above and below any photo.
 */
function normalizeDiaryBlocks(raw: DiaryBlock[]): DiaryBlock[] {
  const result: DiaryBlock[] = [];
  for (const b of raw) {
    if (b.kind === 'image') {
      if (result.length === 0 || result[result.length - 1].kind !== 'text') {
        result.push(makeTextBlock(''));
      }
      result.push(b);
    } else {
      result.push({ id: b.id, kind: 'text', html: sanitizeDiaryHtml(b.html) });
    }
  }
  const withTrailing: DiaryBlock[] = [];
  for (let i = 0; i < result.length; i++) {
    const cur = result[i];
    withTrailing.push(cur);
    if (cur.kind === 'image') {
      const next = result[i + 1];
      if (!next || next.kind !== 'text') {
        withTrailing.push(makeTextBlock(''));
      }
    }
  }
  if (withTrailing.length === 0) {
    return [makeTextBlock('')];
  }
  return withTrailing;
}

function rangeFragmentToHtml(range: Range): string {
  const container = document.createElement('div');
  container.appendChild(range.cloneContents());
  return sanitizeDiaryHtml(container.innerHTML);
}

function stripNestedTags(root: ParentNode, tagName: 'span' | 'mark'): void {
  const nodes = Array.from(root.querySelectorAll(tagName));
  for (const node of nodes) {
    const parent = node.parentNode;
    if (!parent) continue;
    while (node.firstChild) {
      parent.insertBefore(node.firstChild, node);
    }
    parent.removeChild(node);
  }
}

interface RichTextBlockProps {
  blockId: string;
  initialHtml: string;
  placeholder: string;
  registerRef: (id: string, el: HTMLDivElement | null) => void;
  onFocusBlock: (id: string) => void;
  onChangeHtml: (id: string, sanitizedHtml: string) => void;
  onSelectionCaptured: (id: string) => void;
  onKeyDownBlock: (id: string, e: React.KeyboardEvent<HTMLDivElement>) => void;
}

function RichTextBlock({
  blockId,
  initialHtml,
  placeholder,
  registerRef,
  onFocusBlock,
  onChangeHtml,
  onSelectionCaptured,
  onKeyDownBlock,
}: RichTextBlockProps) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const initializedForId = useRef<string | null>(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    if (initializedForId.current !== blockId) {
      el.innerHTML = sanitizeDiaryHtml(initialHtml);
      initializedForId.current = blockId;
    }
  }, [blockId, initialHtml]);

  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      elRef.current = node;
      registerRef(blockId, node);
    },
    [blockId, registerRef]
  );

  return (
    <div
      ref={setRef}
      className="diary-richtext-input"
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      role="textbox"
      aria-multiline="true"
      data-placeholder={placeholder}
      data-block-id={blockId}
      onFocus={() => onFocusBlock(blockId)}
      onInput={(e) => {
        const clean = sanitizeDiaryHtml((e.currentTarget as HTMLDivElement).innerHTML);
        onChangeHtml(blockId, clean);
      }}
      onKeyUp={() => onSelectionCaptured(blockId)}
      onMouseUp={() => onSelectionCaptured(blockId)}
      onTouchEnd={() => onSelectionCaptured(blockId)}
      onKeyDown={(e) => onKeyDownBlock(blockId, e)}
      onPaste={(e) => {
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        if (!text) return;
        document.execCommand('insertText', false, text);
        const clean = sanitizeDiaryHtml((e.currentTarget as HTMLDivElement).innerHTML);
        onChangeHtml(blockId, clean);
      }}
    />
  );
}

export function DiaryEditorModal({
  open,
  dateKey,
  existingEntry,
  onClose,
  onToast,
}: DiaryEditorModalProps) {
  const [title, setTitle] = useState('');
  const [emojis, setEmojis] = useState<string[]>([]);
  const [blocks, setBlocks] = useState<DiaryBlock[]>([makeTextBlock('')]);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [compressing, setCompressing] = useState(false);

  const [activePopover, setActivePopover] = useState<'none' | 'color' | 'highlight' | 'emoji'>('none');
  const [emojiMode, setEmojiMode] = useState<'header' | 'text'>('header');
  const [customEmoji, setCustomEmoji] = useState('');
  const [lightboxMediaId, setLightboxMediaId] = useState<string | null>(null);

  const blockElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const activeBlockIdRef = useRef<string | null>(null);
  const lastRangeRef = useRef<{ blockId: string; range: Range } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const dirtyRef = useRef(false);
  const hasPersistedRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef<{ dateKey: string; title: string; emojis: string[]; blocks: DiaryBlock[] }>({
    dateKey,
    title: '',
    emojis: [],
    blocks: [],
  });
  const wasOpenForKeyRef = useRef<string | null>(null);

  useEffect(() => {
    draftRef.current = { dateKey, title, emojis, blocks };
  }, [dateKey, title, emojis, blocks]);

  const flushSaveNow = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const snap = draftRef.current;
    // Do not persist a brand-new completely empty page
    if (!hasPersistedRef.current && isDiaryDraftEmpty(snap.title, snap.emojis, snap.blocks)) {
      dirtyRef.current = false;
      setSaveState('idle');
      return;
    }
    dirtyRef.current = false;
    setSaveState('saving');
    try {
      await upsertDiaryEntry({
        dateKey: snap.dateKey,
        title: snap.title,
        emojis: snap.emojis,
        blocks: snap.blocks,
      });
      hasPersistedRef.current = true;
      setSaveState('saved');
    } catch {
      dirtyRef.current = true;
      setSaveState('idle');
      onToast('Không thể lưu nhật ký. Vui lòng thử lại.');
    }
  }, [onToast]);

  // Initialize editor when opening or switching dateKey
  useEffect(() => {
    if (!open) {
      wasOpenForKeyRef.current = null;
      setActivePopover('none');
      setLightboxMediaId(null);
      return;
    }
    if (wasOpenForKeyRef.current === dateKey) return;
    wasOpenForKeyRef.current = dateKey;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;

    if (existingEntry && !existingEntry.deletedAt) {
      const normalized = normalizeDiaryBlocks(existingEntry.blocks);
      setTitle(existingEntry.title);
      setEmojis(existingEntry.emojis || []);
      setBlocks(normalized);
      hasPersistedRef.current = true;
      setSaveState('saved');
      const firstText = normalized.find((b) => b.kind === 'text');
      activeBlockIdRef.current = firstText?.id ?? null;
    } else {
      const fresh = [makeTextBlock('')];
      setTitle('');
      setEmojis([]);
      setBlocks(fresh);
      hasPersistedRef.current = false;
      setSaveState('idle');
      activeBlockIdRef.current = fresh[0].id;
    }
    lastRangeRef.current = null;
    setActivePopover('none');
    setCustomEmoji('');
  }, [open, dateKey, existingEntry]);

  // Save pending draft on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (dirtyRef.current) {
        const snap = draftRef.current;
        if (hasPersistedRef.current || !isDiaryDraftEmpty(snap.title, snap.emojis, snap.blocks)) {
          void upsertDiaryEntry({
            dateKey: snap.dateKey,
            title: snap.title,
            emojis: snap.emojis,
            blocks: snap.blocks,
          });
        }
      }
    };
  }, []);

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true;
    setSaveState('saving');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void flushSaveNow();
    }, 600);
  }, [flushSaveNow]);

  const registerBlockRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      blockElsRef.current.set(id, el);
    } else {
      blockElsRef.current.delete(id);
    }
  }, []);

  const captureSelection = useCallback((blockId: string) => {
    const el = blockElsRef.current.get(blockId);
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) {
      activeBlockIdRef.current = blockId;
      lastRangeRef.current = { blockId, range: range.cloneRange() };
    }
  }, []);

  // Keep saved selection fresh on mobile/desktop selectionchange
  useEffect(() => {
    if (!open) return;
    const onSelChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      for (const [id, el] of blockElsRef.current.entries()) {
        if (el.contains(range.commonAncestorContainer)) {
          activeBlockIdRef.current = id;
          lastRangeRef.current = { blockId: id, range: range.cloneRange() };
          break;
        }
      }
    };
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
  }, [open]);

  const handleUpdateBlockHtml = useCallback(
    (id: string, sanitizedHtml: string) => {
      setBlocks((prev) => prev.map((b) => (b.id === id && b.kind === 'text' ? { ...b, html: sanitizedHtml } : b)));
      scheduleSave();
    },
    [scheduleSave]
  );

  const restoreSavedRange = (): { blockId: string; el: HTMLDivElement; range: Range } | null => {
    const saved = lastRangeRef.current;
    if (saved) {
      const el = blockElsRef.current.get(saved.blockId);
      if (el) {
        try {
          el.focus({ preventScroll: true });
        } catch {
          el.focus();
        }
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(saved.range);
        }
        return { blockId: saved.blockId, el, range: saved.range };
      }
    }
    const fallbackId = activeBlockIdRef.current;
    if (fallbackId) {
      const el = blockElsRef.current.get(fallbackId);
      const sel = window.getSelection();
      if (el && sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        return { blockId: fallbackId, el, range: sel.getRangeAt(0) };
      }
    }
    return null;
  };

  const applyUnderline = () => {
    const ctx = restoreSavedRange();
    if (!ctx || ctx.range.collapsed) {
      onToast('Hãy bôi đen đoạn chữ trước khi gạch chân');
      return;
    }
    try {
      document.execCommand('underline', false);
    } catch {
      const wrapper = document.createElement('u');
      wrapper.appendChild(ctx.range.extractContents());
      ctx.range.insertNode(wrapper);
    }
    const clean = sanitizeDiaryHtml(ctx.el.innerHTML);
    handleUpdateBlockHtml(ctx.blockId, clean);
    captureSelection(ctx.blockId);
  };

  const applyInlineWrapper = (
    kind: 'color' | 'highlight',
    value: string | null
  ) => {
    const ctx = restoreSavedRange();
    const targetTag = kind === 'color' ? 'span' : 'mark';

    if (value === null && ctx) {
      const startNode = ctx.range.commonAncestorContainer;
      let cur: Node | null =
        startNode.nodeType === Node.ELEMENT_NODE ? startNode : startNode.parentNode;
      let ancestorMatch: HTMLElement | null = null;
      while (cur && cur !== ctx.el) {
        if (
          cur.nodeType === Node.ELEMENT_NODE &&
          (cur as HTMLElement).tagName.toLowerCase() === targetTag &&
          (targetTag === 'mark' || Boolean((cur as HTMLElement).style.color))
        ) {
          ancestorMatch = cur as HTMLElement;
          break;
        }
        cur = cur.parentNode;
      }

      if (ancestorMatch && ancestorMatch.parentNode) {
        if (ctx.range.collapsed || ancestorMatch.textContent === ctx.range.toString()) {
          const parent = ancestorMatch.parentNode;
          const firstMoved = ancestorMatch.firstChild;
          const lastMoved = ancestorMatch.lastChild;
          while (ancestorMatch.firstChild) {
            parent.insertBefore(ancestorMatch.firstChild, ancestorMatch);
          }
          parent.removeChild(ancestorMatch);
          const sel = window.getSelection();
          if (sel && firstMoved && lastMoved) {
            const nextRange = document.createRange();
            nextRange.setStartBefore(firstMoved);
            nextRange.setEndAfter(lastMoved);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            lastRangeRef.current = { blockId: ctx.blockId, range: nextRange.cloneRange() };
          }
          const clean = sanitizeDiaryHtml(ctx.el.innerHTML);
          handleUpdateBlockHtml(ctx.blockId, clean);
          setActivePopover('none');
          return;
        }
      }
    }

    if (!ctx || ctx.range.collapsed) {
      onToast(
        kind === 'color'
          ? 'Hãy bôi đen đoạn chữ trước khi đổi màu'
          : 'Hãy bôi đen đoạn chữ trước khi tô sáng'
      );
      return;
    }

    const fragment = ctx.range.extractContents();
    stripNestedTags(fragment, targetTag);

    let insertedNode: Node = fragment;
    if (value) {
      if (kind === 'color') {
        const span = document.createElement('span');
        span.style.color = value;
        span.appendChild(fragment);
        insertedNode = span;
      } else {
        const hlOption = DIARY_HIGHLIGHT_COLORS.find((c) => c.id === (value as DiaryHighlightId));
        if (hlOption) {
          const mark = document.createElement('mark');
          mark.setAttribute('data-hl', hlOption.id);
          mark.style.backgroundColor = hlOption.hex;
          mark.style.color = '#1C1B18';
          mark.appendChild(fragment);
          insertedNode = mark;
        }
      }
    }

    const tempMarker = document.createElement('span');
    tempMarker.appendChild(insertedNode);
    const parentFrag = document.createDocumentFragment();
    const firstChild = tempMarker.firstChild;
    const lastChild = tempMarker.lastChild;
    while (tempMarker.firstChild) {
      parentFrag.appendChild(tempMarker.firstChild);
    }
    ctx.range.insertNode(parentFrag);

    // If selection sat inside an ancestor matching targetTag and left an empty wrapper, prune only empty ones
    if (value === null) {
      const empties = Array.from(ctx.el.querySelectorAll(targetTag)).filter(
        (node) => (node.textContent || '').length === 0
      );
      empties.forEach((node) => node.parentNode?.removeChild(node));
    }

    const sel = window.getSelection();
    if (sel && firstChild && lastChild) {
      const nextRange = document.createRange();
      nextRange.setStartBefore(firstChild);
      nextRange.setEndAfter(lastChild);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      lastRangeRef.current = { blockId: ctx.blockId, range: nextRange.cloneRange() };
    }

    const clean = sanitizeDiaryHtml(ctx.el.innerHTML);
    handleUpdateBlockHtml(ctx.blockId, clean);
    setActivePopover('none');
  };

  const toggleEmojiInHeader = (emoji: string) => {
    const clean = emoji.trim();
    if (!clean) return;
    setEmojis((prev) =>
      prev.includes(clean) ? prev.filter((e) => e !== clean) : [...prev, clean].slice(0, 8)
    );
    scheduleSave();
  };

  const handleInsertEmojiFromPicker = (emoji: string) => {
    const clean = emoji.trim();
    if (!clean) return;
    if (emojiMode === 'header') {
      toggleEmojiInHeader(clean);
      return;
    }
    const saved = lastRangeRef.current;
    if (saved) {
      const el = blockElsRef.current.get(saved.blockId);
      if (el) {
        const textNode = document.createTextNode(clean);
        saved.range.deleteContents();
        saved.range.insertNode(textNode);
        const sel = window.getSelection();
        if (sel) {
          const nextRange = document.createRange();
          nextRange.setStartAfter(textNode);
          nextRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nextRange);
          lastRangeRef.current = { blockId: saved.blockId, range: nextRange.cloneRange() };
        }
        handleUpdateBlockHtml(saved.blockId, sanitizeDiaryHtml(el.innerHTML));
        return;
      }
    }
    toggleEmojiInHeader(clean);
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (fileArr.length === 0) {
      onToast('Vui lòng chọn tệp hình ảnh hợp lệ');
      return;
    }

    // Snapshot caret split point BEFORE async compression
    const savedSnap = lastRangeRef.current;
    const focusBlockId = savedSnap?.blockId ?? activeBlockIdRef.current;
    let splitBeforeHtml: string | null = null;
    let splitAfterHtml: string | null = null;

    if (savedSnap) {
      const el = blockElsRef.current.get(savedSnap.blockId);
      if (el && el.contains(savedSnap.range.startContainer)) {
        try {
          const beforeRange = document.createRange();
          beforeRange.setStart(el, 0);
          beforeRange.setEnd(savedSnap.range.startContainer, savedSnap.range.startOffset);
          const afterRange = document.createRange();
          afterRange.setStart(savedSnap.range.endContainer, savedSnap.range.endOffset);
          afterRange.setEnd(el, el.childNodes.length);
          splitBeforeHtml = rangeFragmentToHtml(beforeRange);
          splitAfterHtml = rangeFragmentToHtml(afterRange);
        } catch {
          splitBeforeHtml = null;
          splitAfterHtml = null;
        }
      }
    }

    setCompressing(true);
    setActivePopover('none');
    try {
      const newImageBlocks: DiaryBlock[] = [];
      const monthKey = dateKey.slice(0, 7);
      for (const file of fileArr) {
        const compressed = await compressImageFile(file, { maxDimension: 1280, targetBytes: 200 * 1024 });
        const mediaId = uid('img');
        await saveMediaBlob({
          id: mediaId,
          monthKey,
          mimeType: compressed.mimeType,
          dataBase64: compressed.dataBase64,
          byteSize: compressed.byteSize,
          width: compressed.width,
          height: compressed.height,
        });
        newImageBlocks.push({ id: uid('ib'), kind: 'image', mediaId });
      }

      setBlocks((prev) => {
        const next: DiaryBlock[] = [];
        const targetIdx = focusBlockId ? prev.findIndex((b) => b.id === focusBlockId) : -1;

        if (targetIdx === -1) {
          next.push(...prev, ...newImageBlocks, makeTextBlock(''));
        } else {
          for (let i = 0; i < prev.length; i++) {
            if (i !== targetIdx) {
              next.push(prev[i]);
              continue;
            }
            const targetBlock = prev[i];
            if (targetBlock.kind === 'text' && splitBeforeHtml !== null && splitAfterHtml !== null) {
              next.push(makeTextBlock(splitBeforeHtml));
              next.push(...newImageBlocks);
              next.push(makeTextBlock(splitAfterHtml));
            } else {
              next.push(targetBlock);
              next.push(...newImageBlocks);
              next.push(makeTextBlock(''));
            }
          }
        }
        return normalizeDiaryBlocks(next);
      });

      lastRangeRef.current = null;
      scheduleSave();
      onToast(`Đã chèn ${newImageBlocks.length} ảnh (đã nén nhẹ tối ưu)`);
    } catch {
      onToast('Không thể nén hoặc lưu ảnh. Hãy thử ảnh khác.');
    } finally {
      setCompressing(false);
    }
  };

  const handleRemoveImageBlock = (blockId: string) => {
    setBlocks((prev) => {
      const filtered = prev.filter((b) => b.id !== blockId);
      // Merge consecutive text blocks cleanly around where the image was removed
      const merged: DiaryBlock[] = [];
      for (const b of filtered) {
        const last = merged[merged.length - 1];
        if (b.kind === 'text' && last && last.kind === 'text') {
          const left = last.html.trim();
          const right = b.html.trim();
          const combined = left && right ? `${left}<br/>${right}` : left || right;
          merged[merged.length - 1] = makeTextBlock(combined);
        } else {
          merged.push(b);
        }
      }
      return normalizeDiaryBlocks(merged);
    });
    scheduleSave();
  };

  const handleMoveImage = (blockId: string, dir: -1 | 1) => {
    setBlocks((prev) => {
      const idx = prev.findIndex((b) => b.id === blockId);
      if (idx === -1) return prev;
      const targetIdx = idx + dir * 2;
      if (targetIdx < 0 || targetIdx >= prev.length) {
        // Fallback: swap with direct adjacent if out of stride
        const simpleIdx = idx + dir;
        if (simpleIdx < 0 || simpleIdx >= prev.length) return prev;
        const copy = [...prev];
        [copy[idx], copy[simpleIdx]] = [copy[simpleIdx], copy[idx]];
        return normalizeDiaryBlocks(copy);
      }
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      const insertAt = dir === -1 ? Math.max(0, targetIdx) : Math.min(copy.length, targetIdx);
      copy.splice(insertAt, 0, moved);
      return normalizeDiaryBlocks(copy);
    });
    scheduleSave();
  };

  const handleBlockKeyDown = (blockId: string, e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Backspace') return;
    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;
    const el = blockElsRef.current.get(blockId);
    if (!el) return;
    const isEmpty = (el.textContent || '').trim().length === 0;
    if (!isEmpty) return;

    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx > 0 && blocks[idx - 1].kind === 'text') {
      e.preventDefault();
      const prevId = blocks[idx - 1].id;
      setBlocks((prev) => normalizeDiaryBlocks(prev.filter((b) => b.id !== blockId)));
      scheduleSave();
      setTimeout(() => blockElsRef.current.get(prevId)?.focus(), 10);
    }
  };

  const handleDone = async () => {
    await flushSaveNow();
    onClose();
  };

  const handleDelete = async () => {
    if (!window.confirm('Xóa trang nhật ký ngày này?')) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    await softDeleteDiaryEntry(dateKey);
    onToast('Đã xóa trang nhật ký');
    onClose();
  };

  if (!open) return null;

  return (
    <div className="diary-editor-overlay" role="dialog" aria-modal="true" aria-label="Trình soạn thảo nhật ký">
      <div className="diary-editor-sheet">
        {/* Top bar */}
        <header className="diary-editor-topbar">
          <div style={{ minWidth: 0 }}>
            <div className="diary-editor-date">{formatDateViLong(dateKey)}</div>
            <div className="diary-save-status">
              {compressing ? (
                <>
                  <Loader2 size={11} className="spin-icon" /> Đang nén ảnh…
                </>
              ) : saveState === 'saving' ? (
                <>Đang lưu…</>
              ) : saveState === 'saved' ? (
                <>
                  <Check size={11} /> Đã lưu
                </>
              ) : (
                <>Tự động lưu khi viết</>
              )}
            </div>
          </div>

          <div className="row-gap">
            {hasPersistedRef.current && (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                title="Xóa trang nhật ký"
                aria-label="Xóa trang nhật ký"
                onClick={() => void handleDelete()}
              >
                <Trash2 size={16} />
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleDone()}>
              Xong
            </button>
          </div>
        </header>

        {/* Scrollable body */}
        <div className="diary-editor-body">
          {/* Emoji strip */}
          <div className="diary-emoji-bar">
            {emojis.map((em) => {
              const isEmoji = isSingleEmojiToken(em);
              return (
                <button
                  key={em}
                  type="button"
                  className={`diary-emoji-chip ${isEmoji ? '' : 'is-text-chip'}`}
                  title={isEmoji ? 'Chạm để bỏ emoji' : 'Chạm để bỏ nhãn'}
                  onClick={() => toggleEmojiInHeader(em)}
                >
                  {isEmoji ? (
                    em
                  ) : (
                    <>
                      <span className="diary-emoji-chip-text">{em}</span>
                      <X size={12} style={{ flexShrink: 0, opacity: 0.65 }} />
                    </>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              className="diary-add-emoji-btn"
              onClick={() => {
                setEmojiMode('header');
                setActivePopover((p) => (p === 'emoji' && emojiMode === 'header' ? 'none' : 'emoji'));
              }}
            >
              <Smile size={14} />
              <span>{emojis.length === 0 ? 'Thêm emoji tâm trạng' : 'Emoji'}</span>
            </button>
          </div>

          {/* Title input */}
          <input
            type="text"
            className="diary-title-input"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              scheduleSave();
            }}
            placeholder="Tiêu đề ngày hôm nay..."
          />

          {/* Interleaved text + image blocks */}
          <div className="diary-blocks-flow">
            {blocks.map((block, idx) =>
              block.kind === 'text' ? (
                <RichTextBlock
                  key={block.id}
                  blockId={block.id}
                  initialHtml={block.html}
                  placeholder={idx === 0 ? 'Hôm nay của bạn thế nào? Chạm biểu tượng ảnh bên dưới để chèn ảnh giữa các đoạn văn…' : 'Viết tiếp bên dưới…'}
                  registerRef={registerBlockRef}
                  onFocusBlock={(id) => {
                    activeBlockIdRef.current = id;
                  }}
                  onChangeHtml={handleUpdateBlockHtml}
                  onSelectionCaptured={captureSelection}
                  onKeyDownBlock={handleBlockKeyDown}
                />
              ) : (
                <figure key={block.id} className="diary-image-block">
                  <DiaryImage
                    mediaId={block.mediaId}
                    alt={title || 'Ảnh nhật ký'}
                    className="diary-image-img"
                    onClick={() => setLightboxMediaId(block.mediaId)}
                  />
                  <div className="diary-image-controls">
                    {idx > 1 && (
                      <button
                        type="button"
                        className="diary-img-ctrl-btn"
                        aria-label="Đưa ảnh lên"
                        title="Đưa ảnh lên"
                        onClick={() => handleMoveImage(block.id, -1)}
                      >
                        <ArrowUp size={13} />
                      </button>
                    )}
                    {idx < blocks.length - 2 && (
                      <button
                        type="button"
                        className="diary-img-ctrl-btn"
                        aria-label="Đưa ảnh xuống"
                        title="Đưa ảnh xuống"
                        onClick={() => handleMoveImage(block.id, 1)}
                      >
                        <ArrowDown size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="diary-img-ctrl-btn is-danger"
                      aria-label="Xóa ảnh"
                      title="Xóa ảnh"
                      onClick={() => handleRemoveImageBlock(block.id)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </figure>
              )
            )}
          </div>
        </div>

        {/* Contextual Toolbar Popovers */}
        {activePopover === 'color' && (
          <div className="diary-toolbar-popover" onMouseDown={(e) => e.preventDefault()}>
            <span className="diary-pop-label">Màu chữ:</span>
            <button
              type="button"
              className="diary-swatch-reset"
              onClick={() => applyInlineWrapper('color', null)}
            >
              Mặc định
            </button>
            {DIARY_TEXT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="diary-color-swatch"
                style={{ backgroundColor: c.hex }}
                title={c.label}
                aria-label={`Màu ${c.label}`}
                onClick={() => applyInlineWrapper('color', c.hex)}
              />
            ))}
          </div>
        )}

        {activePopover === 'highlight' && (
          <div className="diary-toolbar-popover" onMouseDown={(e) => e.preventDefault()}>
            <span className="diary-pop-label">Tô sáng:</span>
            <button
              type="button"
              className="diary-swatch-reset"
              onClick={() => applyInlineWrapper('highlight', null)}
            >
              Xóa nền
            </button>
            {DIARY_HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="diary-color-swatch"
                style={{ backgroundColor: c.hex }}
                title={c.label}
                aria-label={`Highlight ${c.label}`}
                onClick={() => applyInlineWrapper('highlight', c.id)}
              />
            ))}
          </div>
        )}

        {activePopover === 'emoji' && (
          <div className="diary-emoji-popover">
            <div className="diary-emoji-mode-row">
              <div className="diary-emoji-mode-pills" role="tablist" aria-label="Chế độ chèn emoji">
                <button
                  type="button"
                  role="tab"
                  aria-selected={emojiMode === 'header'}
                  className={`diary-emoji-mode-btn ${emojiMode === 'header' ? 'active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setEmojiMode('header')}
                >
                  Gắn lên lịch ngày
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={emojiMode === 'text'}
                  className={`diary-emoji-mode-btn ${emojiMode === 'text' ? 'active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setEmojiMode('text')}
                >
                  Chèn vào bài
                </button>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                aria-label="Đóng bảng emoji"
                onClick={() => setActivePopover('none')}
              >
                <X size={15} />
              </button>
            </div>
            <div className="diary-emoji-custom-row">
              <input
                type="text"
                className="input"
                value={customEmoji}
                onChange={(e) => setCustomEmoji(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (!customEmoji.trim()) return;
                    if (emojiMode === 'header') {
                      const tokens = parseEmojiTokens(customEmoji);
                      tokens.forEach((tok) => toggleEmojiInHeader(tok));
                    } else {
                      handleInsertEmojiFromPicker(customEmoji.trim());
                    }
                    setCustomEmoji('');
                  }
                }}
                placeholder="Gõ emoji hoặc nhãn ngắn..."
                style={{ padding: '6px 10px', fontSize: 13 }}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (!customEmoji.trim()) return;
                  if (emojiMode === 'header') {
                    const tokens = parseEmojiTokens(customEmoji);
                    tokens.forEach((tok) => toggleEmojiInHeader(tok));
                  } else {
                    handleInsertEmojiFromPicker(customEmoji.trim());
                  }
                  setCustomEmoji('');
                }}
              >
                {emojiMode === 'header' ? 'Gắn' : 'Chèn'}
              </button>
            </div>
            <div className="diary-emoji-groups">
              {DIARY_EMOJI_GROUPS.map((grp) => (
                <div key={grp.label}>
                  <div className="diary-emoji-group-title">{grp.label}</div>
                  <div className="diary-emoji-grid">
                    {grp.emojis.map((em) => {
                      const isSelectedHeader = emojiMode === 'header' && emojis.includes(em);
                      return (
                        <button
                          key={em}
                          type="button"
                          className={`diary-emoji-item ${isSelectedHeader ? 'active' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleInsertEmojiFromPicker(em)}
                        >
                          {em}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Hidden image input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Sticky Ultra-Clean Bottom Toolbar: EXACTLY 5 tools (NO Bold/Italic) */}
        <footer className="diary-toolbar" role="toolbar" aria-label="Công cụ định dạng nhật ký">
          <button
            type="button"
            className="diary-tool-btn"
            title="Gạch chân"
            aria-label="Gạch chân"
            onMouseDown={(e) => e.preventDefault()}
            onClick={applyUnderline}
          >
            <span className="diary-tool-u">U</span>
            <span className="diary-tool-label">Gạch chân</span>
          </button>

          <button
            type="button"
            className={`diary-tool-btn ${activePopover === 'color' ? 'active' : ''}`}
            title="Màu chữ"
            aria-label="Màu chữ"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setActivePopover((p) => (p === 'color' ? 'none' : 'color'))}
          >
            <span className="diary-tool-a">A</span>
            <span className="diary-tool-label">Màu chữ</span>
          </button>

          <button
            type="button"
            className={`diary-tool-btn ${activePopover === 'highlight' ? 'active' : ''}`}
            title="Tô sáng nền"
            aria-label="Tô sáng nền"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setActivePopover((p) => (p === 'highlight' ? 'none' : 'highlight'))}
          >
            <Highlighter size={17} />
            <span className="diary-tool-label">Tô sáng</span>
          </button>

          <button
            type="button"
            className="diary-tool-btn"
            title="Chèn ảnh giữa đoạn văn"
            aria-label="Chèn ảnh"
            disabled={compressing}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={17} />
            <span className="diary-tool-label">Ảnh</span>
          </button>

          <button
            type="button"
            className={`diary-tool-btn ${activePopover === 'emoji' ? 'active' : ''}`}
            title="Chọn Emoji"
            aria-label="Chọn Emoji"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const nextMode = lastRangeRef.current ? 'text' : 'header';
              setEmojiMode(nextMode);
              setActivePopover((p) => (p === 'emoji' && emojiMode === nextMode ? 'none' : 'emoji'));
            }}
          >
            <Smile size={17} />
            <span className="diary-tool-label">Emoji</span>
          </button>
        </footer>
      </div>

      {/* Lightbox for inline images */}
      {lightboxMediaId && (
        <div
          className="diary-lightbox"
          onClick={() => setLightboxMediaId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh phóng to"
        >
          <button
            type="button"
            className="diary-lightbox-close"
            onClick={() => setLightboxMediaId(null)}
            aria-label="Đóng ảnh"
          >
            <X size={20} />
          </button>
          <div onClick={(e) => e.stopPropagation()}>
            <DiaryImage mediaId={lightboxMediaId} className="diary-lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ImageOff, Loader2 } from 'lucide-react';
import { db } from '../../db/schema';
import { syncManager } from '../../sync/syncManager';
import { mediaRecordToDataUrl } from '../../utils/diaryUtils';

interface DiaryImageProps {
  mediaId: string;
  alt?: string;
  className?: string;
  onClick?: () => void;
}

export function DiaryImage({ mediaId, alt = 'Ảnh nhật ký', className = '', onClick }: DiaryImageProps) {
  const media = useLiveQuery(() => db.mediaBlobs.get(mediaId), [mediaId], undefined);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [attemptedRemote, setAttemptedRemote] = useState(false);

  useEffect(() => {
    setAttemptedRemote(false);
  }, [mediaId]);

  useEffect(() => {
    if (media && !media.deletedAt) return;
    if (media === undefined) return; // Still reading IndexedDB
    if (attemptedRemote || loadingRemote) return;

    let cancelled = false;
    setLoadingRemote(true);
    setAttemptedRemote(true);
    void syncManager.ensureMediaLoaded(mediaId).finally(() => {
      if (!cancelled) setLoadingRemote(false);
    });
    return () => {
      cancelled = true;
    };
  }, [media, mediaId, attemptedRemote, loadingRemote]);

  if (media && !media.deletedAt) {
    return (
      <img
        src={mediaRecordToDataUrl(media)}
        alt={alt}
        loading="lazy"
        className={className}
        onClick={onClick}
        style={{ cursor: onClick ? 'zoom-in' : undefined }}
      />
    );
  }

  if (media === undefined || loadingRemote) {
    return (
      <div className={`diary-img-placeholder ${className}`} role="status" aria-label="Đang tải ảnh">
        <Loader2 size={18} className="spin-icon" />
        <span>Đang tải ảnh…</span>
      </div>
    );
  }

  return (
    <div className={`diary-img-placeholder is-missing ${className}`}>
      <ImageOff size={18} />
      <span>Ảnh chưa có trên thiết bị này</span>
    </div>
  );
}
